package connectors

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	ast "github.com/rqlite/sql"
	"github.com/zoubingwu/basedeck/internal/model"
)

func SupportsExecute(kind string) bool {
	switch kind {
	case "sqlite", "postgres", "mysql", "tidb":
		return true
	}
	return false
}

// Validate before elicitation so the reviewer sees only executable statements.
func ValidateWrite(kind, input string) error {
	if !SupportsExecute(kind) {
		return errors.New("execute is unavailable for this connector")
	}
	stmt, err := parseStatement(kind, input)
	if err != nil {
		return err
	}
	switch n := stmt.(type) {
	case *ast.InsertStatement:
		if !n.Insert.IsValid() {
			return errors.New("use INSERT instead of REPLACE")
		}
	case *ast.UpdateStatement, *ast.DeleteStatement:
	default:
		return errors.New("execute requires one INSERT, UPDATE or DELETE")
	}
	return validateSyntax(kind, stmt)
}

func (c writableSQL) Execute(ctx context.Context, input string) (int64, error) {
	s, p := c.service, c.profile
	if err := ValidateWrite(p.Kind, input); err != nil {
		return 0, err
	}
	select {
	case s.querySlots <- struct{}{}:
		defer func() { <-s.querySlots }()
	default:
		return 0, errors.New("too many SQL statements are already running")
	}
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	db, err := s.writeSession(ctx, p)
	if err != nil {
		return 0, errors.New("could not open a write session, check the saved connection")
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return 0, errors.New("could not start the write transaction, check database access")
	}
	defer tx.Rollback()
	// Use the driver's prepared-statement protocol even when there are no arguments.
	stmt, err := tx.PrepareContext(ctx, input)
	if err != nil {
		return 0, err
	}
	defer stmt.Close()
	result, err := stmt.ExecContext(ctx)
	if err != nil {
		return 0, err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit failed, verify the data before retrying: %w", err)
	}
	return n, nil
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
