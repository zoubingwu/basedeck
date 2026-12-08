package connectors

import (
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"

	ast "github.com/rqlite/sql"
)

type selectQuery struct {
	text string
	args []any
}

var queryIdentifier = regexp.MustCompile(`^[\pL\pN_.$ -]+$`)

// Parse a common SELECT grammar and serialize only its supported nodes. Client
// SQL never goes directly to a driver, including in a comment or string literal.
func compileSelect(kind, input string, limit int) (selectQuery, error) {
	if len(input) > 16<<10 || strings.IndexByte(input, 0) >= 0 {
		return selectQuery{}, errors.New("SQL must be at most 16 KiB without NUL characters")
	}
	parser := ast.NewParser(strings.NewReader(input))
	stmt, err := parser.ParseStatement()
	if err != nil {
		return selectQuery{}, fmt.Errorf("expected a single SELECT: %w", err)
	}
	query, ok := stmt.(*ast.SelectStatement)
	if !ok {
		return selectQuery{}, errors.New("only SELECT queries are supported")
	}
	if _, err := parser.ParseStatement(); err != io.EOF {
		return selectQuery{}, errors.New("exactly one SQL statement is required")
	}

	nodes := 0
	_, err = ast.Walk(ast.VisitFunc(func(node ast.Node) (ast.Node, error) {
		nodes++
		if nodes > 512 {
			return nil, errors.New("query exceeds 512 syntax nodes")
		}
		switch n := node.(type) {
		case *ast.Ident:
			if !queryIdentifier.MatchString(n.Name) {
				return nil, errors.New("unsupported identifier in analytical query")
			}
			if kind == "postgres" && !n.Quoted {
				n.Name = strings.ToLower(n.Name)
			}
		case *ast.Call:
			if n.Schema != nil || !analyticalFunction(n.Name.Name) {
				return nil, fmt.Errorf("unsupported analytical function %q", n.Name.Name)
			}
			n.Name.Name = strings.ToLower(n.Name.Name)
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
			return nil, fmt.Errorf("unsupported analytical SQL construct %T", node)
		}
		return node, nil
	}), query)
	if err != nil {
		return selectQuery{}, err
	}

	// Keep a smaller user limit and fetch one extra row to detect truncation.
	capRows := limit + 1
	if query.LimitExpr != nil {
		literal, ok := query.LimitExpr.(*ast.NumberLit)
		if !ok {
			return selectQuery{}, errors.New("LIMIT must be a nonnegative integer")
		}
		n, err := strconv.ParseUint(literal.Value, 10, 63)
		if err != nil {
			return selectQuery{}, errors.New("LIMIT must be a nonnegative integer")
		}
		capRows = int(min(n, uint64(capRows)))
	}
	query.LimitExpr = &ast.NumberLit{Value: strconv.Itoa(capRows)}
	return renderSelect(kind, query.String())
}

func analyticalFunction(name string) bool {
	switch strings.ToLower(name) {
	case "count", "sum", "avg", "min", "max", "round", "abs", "coalesce", "nullif",
		"lower", "upper", "length", "trim", "substr", "row_number", "rank", "dense_rank",
		"lag", "lead", "first_value", "last_value", "ntile":
		return true
	}
	return false
}

// The AST formatter emits standard quoted identifiers. Convert those to the
// target dialect and bind string values separately from the statement text.
func renderSelect(kind, canonical string) (selectQuery, error) {
	var out strings.Builder
	var args []any
	scanner := ast.NewScanner(strings.NewReader(canonical))
	depth := 0
	previous := ast.EOF
	addTimeHint := kind == "mysql" || kind == "tidb"
	for {
		_, token, value := scanner.Scan()
		if token == ast.EOF {
			break
		}
		if previous != ast.EOF && !(token == ast.LP && previous == ast.IDENT) {
			out.WriteByte(' ')
		}
		switch token {
		case ast.QIDENT:
			dialect := kind
			if kind == "bigquery" {
				dialect = "mysql"
			}
			out.WriteString(quote(dialect, value))
		case ast.STRING:
			args = append(args, value)
			if kind == "postgres" {
				fmt.Fprintf(&out, "$%d", len(args))
			} else {
				out.WriteByte('?')
			}
		case ast.IDENT:
			if !analyticalFunction(value) {
				return selectQuery{}, errors.New("unexpected unquoted name in analytical query")
			}
			if kind == "postgres" && value != "coalesce" && value != "nullif" {
				out.WriteString("pg_catalog.")
			}
			out.WriteString(value)
		case ast.ILLEGAL, ast.COMMENT, ast.SEMI, ast.BIND:
			return selectQuery{}, errors.New("invalid token in analytical query")
		default:
			out.WriteString(value)
		}
		if token == ast.SELECT && depth == 0 && addTimeHint {
			fmt.Fprintf(&out, " /*+ MAX_EXECUTION_TIME(%d) */", queryTimeout.Milliseconds())
			addTimeHint = false
		}
		if token == ast.LP {
			depth++
		}
		if token == ast.RP {
			depth--
		}
		previous = token
	}
	return selectQuery{text: out.String(), args: args}, nil
}
