package connectors

import (
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
	"unicode/utf8"

	ast "github.com/rqlite/sql"
	"github.com/zoubingwu/basedeck/internal/model"
)

var queryIdentifier = regexp.MustCompile(`^[\pL\pN_.$ -]+$`)

func validateSelect(kind, input string) error {
	stmt, err := parseStatement(kind, input)
	if err != nil {
		return err
	}
	if _, ok := stmt.(*ast.SelectStatement); !ok {
		return errors.New("query requires a single SELECT")
	}
	return validateSyntax(kind, stmt)
}

// Parse for validation only. Both tools send the original SQL to the driver.
func parseStatement(kind, input string) (ast.Statement, error) {
	if len(input) > 16<<10 || strings.IndexByte(input, 0) >= 0 {
		return nil, errors.New("SQL must be at most 16 KiB without NUL characters")
	}
	if err := validateQueryTokens(kind, input); err != nil {
		return nil, err
	}
	parser := ast.NewParser(strings.NewReader(input))
	stmt, err := parser.ParseStatement()
	if err != nil {
		return nil, fmt.Errorf("expected one SQL statement: %w", err)
	}
	if _, err := parser.ParseStatement(); err != io.EOF {
		return nil, errors.New("exactly one SQL statement is required")
	}
	return stmt, nil
}

func validateSyntax(kind string, stmt ast.Statement) error {
	nodes := 0
	_, err := ast.Walk(ast.VisitFunc(func(node ast.Node) (ast.Node, error) {
		nodes++
		if nodes > 512 {
			return nil, errors.New("query exceeds 512 syntax nodes")
		}
		switch n := node.(type) {
		case *ast.InsertStatement, *ast.UpdateStatement, *ast.DeleteStatement:
			if node != ast.Node(stmt) {
				return nil, errors.New("nested writes are not supported")
			}
		case *ast.Assignment, *ast.UpsertClause, *ast.IndexedColumn:
		case *ast.ReturningClause:
			return nil, errors.New("execute returns rowsAffected, omit RETURNING")
		case *ast.Ident:
			if (kind == "oracle" || kind == "snowflake") && strings.EqualFold(n.Name, "nextval") {
				return nil, errors.New("advancing sequences is not supported")
			}
			if !queryIdentifier.MatchString(n.Name) {
				return nil, errors.New("unsupported identifier in SQL")
			}
		case *ast.Call:
			if n.Schema != nil || n.Name.Quoted || !supportedFunction(kind, n.Name.Name) {
				return nil, fmt.Errorf("unsupported SQL function %q", n.Name.Name)
			}
		case *ast.SelectStatement:
			if !n.Select.IsValid() || n.OffsetComma.IsValid() {
				return nil, errors.New("use SELECT and LIMIT ... OFFSET ...")
			}
		case *ast.QualifiedTableName:
			if n.Index != nil || n.NotIndexed.IsValid() {
				return nil, errors.New("index hints are not supported")
			}
		case *ast.WithClause:
			if n.Recursive.IsValid() {
				return nil, errors.New("recursive CTEs are not supported")
			}
		case *ast.CTE:
			// SQLite can infer recursion even when WITH omits RECURSIVE.
			_, err := ast.Walk(ast.VisitFunc(func(child ast.Node) (ast.Node, error) {
				t, ok := child.(*ast.QualifiedTableName)
				if ok && t.Schema == nil && strings.EqualFold(t.Name.Name, n.TableName.Name) {
					return nil, errors.New("recursive CTEs are not supported")
				}
				return child, nil
			}), n.Select)
			if err != nil {
				return nil, err
			}
		case ast.SelectExpr, *ast.ResultColumn, *ast.QualifiedRef, *ast.JoinClause, *ast.JoinOperator,
			*ast.OnConstraint, *ast.UsingConstraint, *ast.ParenSource, *ast.ParenExpr,
			*ast.StringLit, *ast.NumberLit, *ast.BoolLit, *ast.NullLit, *ast.TimestampLit,
			*ast.BinaryExpr, *ast.UnaryExpr, *ast.ExprList, *ast.Exists, *ast.Range, *ast.Null,
			*ast.CaseExpr, *ast.CaseBlock, *ast.OrderingTerm, *ast.FilterClause, *ast.OverClause,
			*ast.Window, *ast.WindowDefinition, *ast.FrameSpec:
		default:
			return nil, fmt.Errorf("unsupported SQL construct %T", node)
		}
		return node, nil
	}), stmt)
	return err
}

// The AST parser uses SQLite quoting rules. Reject lexically ambiguous input
// before admitting any unmodified statement to a different dialect's driver.
func validateQueryTokens(kind, input string) error {
	if !utf8.ValidString(input) {
		return errors.New("SQL must be valid UTF-8")
	}
	sqlite := kind == "sqlite" || kind == "d1" || kind == "libsql"
	if !sqlite && strings.Contains(input, `\`) {
		return errors.New("backslash escapes are not supported in SQL")
	}
	if kind == "bigquery" && (strings.Contains(input, "'''") || strings.Contains(input, `"""`)) {
		return errors.New("triple-quoted strings are not supported in SQL")
	}
	runes := []rune(input)
	scanner := ast.NewScanner(strings.NewReader(input))
	for {
		pos, token, _ := scanner.Scan()
		switch token {
		case ast.EOF:
			return nil
		case ast.ILLEGAL, ast.COMMENT, ast.BIND:
			return errors.New("invalid token, comment, hint or placeholder in SQL")
		case ast.QIDENT:
			if !sqlite && kind != "sqlserver" && runes[pos.Offset] == '[' {
				return errors.New("bracketed identifiers require SQLite or SQL Server")
			}
		case ast.BIDENT:
			if !sqlite && model.Database(kind).Driver != "mysql" && kind != "bigquery" && kind != "clickhouse" {
				return errors.New("use double quotes for identifiers on this database")
			}
		}
	}
}

func supportedFunction(kind, name string) bool {
	driver := model.Database(kind).Driver
	sqlite := kind == "sqlite" || kind == "d1" || kind == "libsql"
	switch strings.ToLower(name) {
	case "count", "sum", "avg", "min", "max", "round", "abs", "coalesce", "nullif",
		"lower", "upper", "length", "trim", "substr", "row_number", "rank", "dense_rank",
		"lag", "lead", "first_value", "last_value", "ntile":
		return true
	case "string_agg":
		return driver == "postgres" || kind == "bigquery" || kind == "duckdb" || kind == "sqlserver"
	case "ifnull":
		return sqlite || driver == "mysql" || kind == "bigquery" || kind == "duckdb" || kind == "clickhouse" || kind == "snowflake"
	case "countif":
		return kind == "bigquery"
	case "group_concat":
		return driver == "mysql" || sqlite || kind == "duckdb"
	}
	return false
}
