package connectors

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/zoubingwu/basedeck/internal/model"
)

// Keep values as text until the database converts them, including large integer keys.
type RowChange struct {
	Operation string             `json:"operation"`
	Entity    model.Entity       `json:"entity"`
	Key       map[string]string  `json:"key,omitempty"`
	Values    map[string]*string `json:"values,omitempty"`
}

func SupportsRowChanges(kind string) bool {
	switch kind {
	case "sqlite", "postgres", "mysql", "tidb":
		return true
	}
	return false
}

func (c RowChange) Validate(kind string) error {
	if !SupportsRowChanges(kind) {
		return errors.New("this connector only supports read access")
	}
	e := c.Entity
	if e.Kind != "table" || e.Name == "" || e.Namespace == "" || strings.ContainsRune(e.Name+e.Namespace, 0) || (kind == "sqlite" && e.Namespace != "main") {
		return errors.New("use a table entity from browse_catalog")
	}
	switch c.Operation {
	case "insert":
		if len(c.Values) > 0 && len(c.Key) == 0 {
			return nil
		}
	case "update":
		if len(c.Values) > 0 && len(c.Key) > 0 {
			return nil
		}
	case "delete":
		if len(c.Values) == 0 && len(c.Key) > 0 {
			return nil
		}
	}
	return errors.New("insert and update require values, update and delete require a primary key")
}

// ApplyRowChange opens no write session until approval has completed.
func (s *Service) ApplyRowChange(ctx context.Context, p model.Connection, change RowChange) error {
	if err := change.Validate(p.Kind); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	db, err := s.writeSession(ctx, p)
	if err != nil {
		return errors.New("could not open a write session, check the saved connection")
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return errors.New("could not start the write transaction, check database access")
	}
	defer tx.Rollback()
	if err := change.checkColumns(ctx, tx, p.Kind); err != nil {
		return err
	}
	statement, args := change.statement(p.Kind)
	result, err := tx.ExecContext(ctx, statement, args...)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return fmt.Errorf("expected one affected row, got %d, rolling back", n)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit failed, verify the row before retrying: %w", err)
	}
	return nil
}

func (s *Service) writeSession(ctx context.Context, p model.Connection) (*sql.DB, error) {
	if p.Kind == "sqlite" {
		return openSQLite(p, true)
	}
	h, err := s.database(ctx, p)
	if err != nil {
		return nil, err
	}
	return sql.OpenDB(h.connector), nil
}

// Resolve base tables and primary keys from the database inside the write transaction.
// In particular, MySQL COLUMN_KEY can report a unique index as PRI.
func (c RowChange) checkColumns(ctx context.Context, tx *sql.Tx, kind string) error {
	var query string
	switch kind {
	case "sqlite":
		query = `SELECT name, pk > 0 FROM pragma_table_info(?2, ?1)
			WHERE EXISTS (SELECT 1 FROM pragma_table_list WHERE schema=?1 AND name=?2
			AND type='table' AND name NOT GLOB 'sqlite_*')`
	case "postgres":
		query = `SELECT a.attname, EXISTS (SELECT 1 FROM pg_catalog.pg_constraint k
				WHERE k.conrelid=t.oid AND k.contype='p' AND a.attnum=ANY(k.conkey))
			FROM pg_catalog.pg_class t JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
			JOIN pg_catalog.pg_attribute a ON a.attrelid=t.oid
			WHERE n.nspname=$1 AND t.relname=$2 AND t.relkind='r' AND a.attnum>0 AND NOT a.attisdropped`
	case "mysql", "tidb":
		query = `SELECT c.COLUMN_NAME, EXISTS (SELECT 1 FROM information_schema.STATISTICS k
				WHERE k.TABLE_SCHEMA=c.TABLE_SCHEMA AND k.TABLE_NAME=c.TABLE_NAME
				AND k.INDEX_NAME='PRIMARY' AND k.COLUMN_NAME=c.COLUMN_NAME)
			FROM information_schema.COLUMNS c JOIN information_schema.TABLES t
			ON t.TABLE_SCHEMA=c.TABLE_SCHEMA AND t.TABLE_NAME=c.TABLE_NAME
			WHERE c.TABLE_SCHEMA=? AND c.TABLE_NAME=? AND t.TABLE_TYPE='BASE TABLE' AND t.ENGINE='InnoDB'`
	}
	rows, err := tx.QueryContext(ctx, query, c.Entity.Namespace, c.Entity.Name)
	if err != nil {
		return err
	}
	defer rows.Close()
	columns := map[string]bool{}
	keys := 0
	for rows.Next() {
		var name string
		var primary bool
		if err := rows.Scan(&name, &primary); err != nil {
			return err
		}
		columns[name] = primary
		if primary {
			keys++
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return c.validateColumns(columns, keys)
}

func (c RowChange) validateColumns(columns map[string]bool, keys int) error {
	if len(columns) == 0 {
		return errors.New("a writable base table is required")
	}
	for name := range c.Values {
		if _, ok := columns[name]; !ok {
			return fmt.Errorf("unknown column %q", name)
		}
	}
	if c.Operation == "insert" {
		return nil
	}
	if len(c.Key) != keys {
		return errors.New("supply the complete primary key")
	}
	for name := range c.Key {
		if !columns[name] {
			return fmt.Errorf("%q is not a primary key column", name)
		}
	}
	return nil
}

func (c RowChange) statement(kind string) (string, []any) {
	var args []any
	bind := func(value any) string {
		args = append(args, value)
		if kind == "postgres" {
			return fmt.Sprintf("$%d", len(args))
		}
		return "?"
	}
	table := target(kind, c.Entity)
	conflict := ""
	if kind == "sqlite" {
		// Override schema-level ON CONFLICT REPLACE, which can delete other rows.
		conflict = " OR ABORT"
	}
	if c.Operation == "insert" {
		var columns, values []string
		for _, name := range slices.Sorted(maps.Keys(c.Values)) {
			columns = append(columns, quote(kind, name))
			values = append(values, bind(c.Values[name]))
		}
		return "INSERT" + conflict + " INTO " + table + " (" + strings.Join(columns, ", ") + ") VALUES (" + strings.Join(values, ", ") + ")", args
	}
	if kind == "postgres" {
		table = "ONLY " + table
	}
	statement := "DELETE FROM " + table
	if c.Operation == "update" {
		var sets []string
		for _, name := range slices.Sorted(maps.Keys(c.Values)) {
			sets = append(sets, quote(kind, name)+" = "+bind(c.Values[name]))
		}
		statement = "UPDATE" + conflict + " " + table + " SET " + strings.Join(sets, ", ")
	}
	var where []string
	for _, name := range slices.Sorted(maps.Keys(c.Key)) {
		where = append(where, quote(kind, name)+" = "+bind(c.Key[name]))
	}
	return statement + " WHERE " + strings.Join(where, " AND "), args
}
