package connectors

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/zoubingwu/basedeck/internal/model"
)

func quote(kind, name string) string {
	if kind == "sqlserver" {
		return "[" + strings.ReplaceAll(name, "]", "]]") + "]"
	}
	mark := `"`
	if model.Database(kind).Driver == "mysql" {
		mark = "\x60"
	}
	if kind == "clickhouse" {
		name = strings.ReplaceAll(name, `\`, `\\`)
	}
	return mark + strings.ReplaceAll(name, mark, mark+mark) + mark
}

func previewSQL(kind string, e model.Entity, limit, offset int) string {
	table := quote(kind, e.Namespace) + "." + quote(kind, e.Name)
	switch kind {
	case "d1":
		table = quote(kind, e.Name)
	case "sqlserver":
		return fmt.Sprintf("SELECT * FROM %s ORDER BY (SELECT NULL) OFFSET %d ROWS FETCH NEXT %d ROWS ONLY", table, offset, limit)
	case "oracle":
		return fmt.Sprintf("SELECT * FROM %s OFFSET %d ROWS FETCH NEXT %d ROWS ONLY", table, offset, limit)
	case "athena", "trino":
		return fmt.Sprintf("SELECT * FROM %s OFFSET %d LIMIT %d", table, offset, limit)
	}
	return fmt.Sprintf("SELECT * FROM %s LIMIT %d OFFSET %d", table, limit, offset)
}

func validName(name string) bool {
	return name != "" && utf8.ValidString(name) && !strings.ContainsRune(name, 0)
}

func checkNamespace(kind, name string) error {
	if !validName(name) {
		return errors.New("invalid namespace")
	}
	if (kind == "sqlite" || kind == "libsql") && name != "main" {
		return errors.New("invalid SQLite namespace")
	}
	return nil
}

func rootSQL(kind string) string {
	switch kind {
	case "sqlite", "libsql":
		return "SELECT 1 FROM (SELECT name FROM main.sqlite_master LIMIT 1) AS probe"
	case "oracle":
		return "SELECT DISTINCT owner FROM all_tables UNION SELECT DISTINCT owner FROM all_views ORDER BY 1"
	case "vertica":
		return "SELECT schema_name FROM v_catalog.schemata ORDER BY schema_name"
	case "duckdb":
		return "SELECT schema_name FROM information_schema.schemata WHERE catalog_name=current_database() ORDER BY schema_name"
	case "clickhouse":
		return "SELECT name FROM system.databases ORDER BY name"
	case "redshift":
		return "SELECT schema_name FROM svv_redshift_schemas WHERE database_name=current_database() ORDER BY schema_name"
	}
	if model.Database(kind).Driver == "mysql" {
		return "SELECT schema_name FROM information_schema.schemata ORDER BY schema_name"
	}
	return "SELECT schema_name FROM information_schema.schemata ORDER BY schema_name"
}

func catalogSQL(kind, query string, offset int) string {

	switch kind {
	case "sqlserver", "oracle":
		return fmt.Sprintf("%s OFFSET %d ROWS FETCH NEXT %d ROWS ONLY", query, offset, CatalogSize+1)
	case "athena", "trino":
		return fmt.Sprintf("%s OFFSET %d LIMIT %d", query, offset, CatalogSize+1)
	}
	return fmt.Sprintf("%s LIMIT %d OFFSET %d", query, CatalogSize+1, offset)
}

func tableWindow(kind, namespace string, r CatalogRequest) (string, []any) {
	query := tableSQL(kind)
	args := []any{namespace}
	switch kind {
	case "sqlite", "d1", "libsql":
		args = nil
	case "vertica":
		args = append(args, namespace)
	}
	if r.Search != "" {
		base, order, _ := strings.Cut(query, " ORDER BY ")
		if kind == "vertica" {
			base = "SELECT * FROM (" + base + ") objects WHERE 1=1"
		}
		query = base + " AND " + tableMatch(kind) + " ORDER BY " + order
		args = append(args, r.Search)
	}
	return catalogSQL(kind, query, r.Offset), args
}

// Substring functions keep percent signs and underscores literal.
func tableMatch(kind string) string {
	switch kind {
	case "sqlite", "d1", "libsql":
		return "instr(lower(name),lower(?))>0"
	case "oracle":
		return "INSTR(LOWER(object_name),LOWER(:2))>0"
	case "clickhouse":
		return "positionCaseInsensitiveUTF8(name,?)>0"
	case "sqlserver":
		return "CHARINDEX(LOWER(@p2),LOWER(table_name))>0"
	case "trino", "athena":
		return "strpos(lower(table_name),lower(?))>0"
	}
	return "POSITION(LOWER(" + parameter(kind, 2) + ") IN LOWER(table_name))>0"
}

func tableSQL(kind string) string {
	switch kind {
	case "sqlite", "d1", "libsql":
		return "SELECT name,type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name"
	case "oracle":
		return `SELECT object_name,object_type FROM all_objects
			WHERE owner=:1 AND object_type IN ('TABLE','VIEW') ORDER BY object_name`
	case "vertica":
		return `SELECT table_name,'TABLE' FROM v_catalog.tables WHERE table_schema=?
			UNION ALL SELECT table_name,'VIEW' FROM v_catalog.views WHERE table_schema=? ORDER BY 1`
	case "clickhouse":
		return "SELECT name,engine FROM system.tables WHERE database=? ORDER BY name"
	case "redshift":
		return "SELECT table_name,table_type FROM svv_redshift_tables WHERE database_name=current_database() AND schema_name=$1 ORDER BY table_name"
	case "duckdb":
		return "SELECT table_name,table_type FROM information_schema.tables WHERE table_catalog=current_database() AND table_schema=? ORDER BY table_name"
	}
	const tables = "SELECT table_name,table_type FROM information_schema.tables WHERE table_schema="
	return tables + parameter(kind, 1) + " ORDER BY table_name"
}

func parameter(kind string, n int) string {
	switch model.Database(kind).Driver {
	case "postgres":
		return fmt.Sprintf("$%d", n)
	case "sqlserver":
		return fmt.Sprintf("@p%d", n)
	}
	return "?"
}

func columnSQL(kind string) string {
	switch kind {
	case "postgres", "yugabytedb", "greenplum", "cockroachdb":
		comment := "''"
		if kind == "postgres" || kind == "yugabytedb" {
			comment = `COALESCE(col_description(format('%I.%I',c.table_schema,c.table_name)::regclass,c.ordinal_position),'')`
		}
		return `SELECT c.column_name,c.udt_name,c.is_nullable,c.column_default,
			CASE WHEN EXISTS (SELECT 1 FROM information_schema.table_constraints t
				JOIN information_schema.key_column_usage k ON k.constraint_name=t.constraint_name AND k.constraint_schema=t.constraint_schema AND k.table_name=t.table_name
				WHERE t.constraint_type='PRIMARY KEY' AND t.table_schema=c.table_schema AND t.table_name=c.table_name AND k.column_name=c.column_name) THEN 'PRI' ELSE '' END,
			` + comment + ` FROM information_schema.columns c WHERE c.table_schema=$1 AND c.table_name=$2 ORDER BY c.ordinal_position`
	case "redshift":
		return `SELECT column_name,data_type,is_nullable,column_default,'',remarks FROM svv_redshift_columns
			WHERE database_name=current_database() AND schema_name=$1 AND table_name=$2 ORDER BY ordinal_position`
	case "oracle":
		return `SELECT c.column_name,c.data_type,c.nullable,c.data_default,
			CASE WHEN EXISTS (SELECT 1 FROM all_constraints t JOIN all_cons_columns k ON t.owner=k.owner AND t.constraint_name=k.constraint_name
				WHERE t.constraint_type='P' AND t.owner=c.owner AND t.table_name=c.table_name AND k.column_name=c.column_name) THEN 'PRI' END,
			d.comments FROM all_tab_columns c LEFT JOIN all_col_comments d ON d.owner=c.owner AND d.table_name=c.table_name AND d.column_name=c.column_name
			WHERE c.owner=:1 AND c.table_name=:2 ORDER BY c.column_id`
	case "vertica":
		return `SELECT column_name,data_type,is_nullable,column_default FROM v_catalog.columns
			WHERE table_schema=? AND table_name=? ORDER BY ordinal_position`
	case "clickhouse":
		return `SELECT name,type,if(startsWith(type,'Nullable('),'YES','NO'),nullIf(default_expression,''),
			if(is_in_primary_key,'PRI',''),comment FROM system.columns WHERE database=? AND table=? ORDER BY position`
	case "sqlserver":
		return `SELECT c.name,TYPE_NAME(c.user_type_id),c.is_nullable,OBJECT_DEFINITION(c.default_object_id),
			CASE WHEN EXISTS (SELECT 1 FROM sys.indexes i JOIN sys.index_columns k ON k.object_id=i.object_id AND k.index_id=i.index_id
				WHERE i.object_id=c.object_id AND i.is_primary_key=1 AND k.column_id=c.column_id) THEN 'PRI' END
			FROM sys.columns c JOIN sys.objects t ON t.object_id=c.object_id
			WHERE SCHEMA_NAME(t.schema_id)=@p1 AND t.name=@p2 ORDER BY c.column_id`
	case "duckdb":
		return `SELECT column_name,data_type,is_nullable,column_default,
			CASE WHEN column_name IN (SELECT unnest(constraint_column_names) FROM duckdb_constraints()
				WHERE database_name=current_database() AND schema_name=? AND table_name=? AND constraint_type='PRIMARY KEY') THEN 'PRI' END
			FROM information_schema.columns WHERE table_catalog=current_database() AND table_schema=? AND table_name=? ORDER BY ordinal_position`
	case "snowflake":
		return "SELECT column_name,data_type,is_nullable,column_default,'',comment FROM information_schema.columns WHERE table_schema=? AND table_name=? ORDER BY ordinal_position"
	}
	if model.Database(kind).Driver == "mysql" {
		return "SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,COLUMN_KEY,COLUMN_COMMENT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? ORDER BY ORDINAL_POSITION"
	}
	return "SELECT column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema=" + parameter(kind, 1) + " AND table_name=" + parameter(kind, 2) + " ORDER BY ordinal_position"
}

// These placeholders only occur in connector-owned metadata SQL for clients
// without a shared binding protocol. User SELECTs bypass substitution.
func metadataSQL(kind, query string, values []any) (string, error) {
	var out strings.Builder
	for _, arg := range values {
		prefix, rest, ok := strings.Cut(query, "?")
		value, valid := arg.(string)
		if !ok || !valid || !validName(value) {
			return "", errors.New("invalid metadata parameter")
		}
		if kind == "clickhouse" || kind == "snowflake" {
			value = strings.ReplaceAll(value, `\`, `\\`)
		}
		out.WriteString(prefix)
		out.WriteString("'" + strings.ReplaceAll(value, "'", "''") + "'")
		query = rest
	}
	return out.String() + query, nil
}

func (s *Service) columns(ctx context.Context, p model.Connection, e model.Entity) (model.Page, error) {
	query := columnSQL(p.Kind)
	if p.Kind == "vertica" && e.Kind == "view" {
		query = "SELECT column_name,data_type,'YES',NULL FROM v_catalog.view_columns WHERE table_schema=? AND table_name=? ORDER BY ordinal_position"
	}
	if p.Kind == "duckdb" {
		return s.query(ctx, p, query, e.Namespace, e.Name, e.Namespace, e.Name)
	}
	return s.query(ctx, p, query, e.Namespace, e.Name)
}

func nullable(v string) bool {
	switch strings.ToLower(v) {
	case "1", "true", "t", "yes", "y":
		return true
	}
	return false
}
