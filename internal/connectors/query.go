package connectors

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/zoubingwu/basedeck/internal/model"
)

const (
	queryTimeout         = 30 * time.Second
	maxConcurrentQueries = 5
)

var d1Namespace = regexp.MustCompile(`^[a-zA-Z0-9-]+:[a-zA-Z0-9-]+$`)

type QueryResult struct {
	Columns   []string `json:"columns"`
	Rows      [][]any  `json:"rows"`
	Truncated bool     `json:"truncated"`
}

func (s *Service) Query(ctx context.Context, p model.Connection, input, namespace string, limit int) (QueryResult, error) {
	if limit < 1 || limit > MaxRows {
		return QueryResult{}, fmt.Errorf("limit must be between 1 and %d", MaxRows)
	}
	if namespace != "" && p.Kind != "d1" {
		return QueryResult{}, errors.New("namespace is only used for D1; qualify other tables in SQL")
	}
	select {
	case s.querySlots <- struct{}{}:
		defer func() { <-s.querySlots }()
	default:
		return QueryResult{}, fmt.Errorf("%d SQL statements are already running", maxConcurrentQueries)
	}
	if err := validateSelect(p.Kind, input); err != nil {
		return QueryResult{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	var page model.Page
	var err error
	switch p.Kind {
	case "d1":
		if namespace == "" {
			namespace = p.String("accountId") + ":" + p.String("databaseId")
		}
		if !d1Namespace.MatchString(namespace) {
			return QueryResult{}, errors.New("D1 requires the accountId:databaseId namespace from browse_catalog")
		}
		p.Options = cloneOptions(p.Options)
		p.Options["_namespace"] = namespace
		page, err = s.remoteSQLiteQuery(ctx, p, input, limit)
	case "libsql":
		page, err = s.remoteSQLiteQuery(ctx, p, input, limit)
	case "clickhouse", "trino", "influxdb", "snowflake", "athena":
		page, err = s.apiQuery(ctx, p, input, limit)
	case "bigquery":
		page, err = s.bigQueryAnalyticalQuery(ctx, p, input, limit)
	case "postgres", "mysql", "tidb", "sqlite", "mariadb", "doris", "starrocks", "singlestore",
		"yugabytedb", "cockroachdb", "redshift", "greenplum", "sqlserver", "oracle", "vertica", "duckdb":
		page, err = s.sqlAnalyticalQuery(ctx, p, input, limit)
	default:
		return QueryResult{}, errors.New("unsupported database type")
	}
	if err != nil {
		return QueryResult{}, err
	}
	return boundedQueryResult(page, limit)
}

func boundedQueryResult(page model.Page, limit int) (QueryResult, error) {
	result := QueryResult{Columns: page.Columns, Rows: page.Rows, Truncated: page.HasMore || page.Truncated}
	if len(result.Rows) > limit {
		result.Rows = result.Rows[:limit]
		result.Truncated = true
	}
	// Include column names, JSON punctuation and status in the result budget.
	header, err := json.Marshal(QueryResult{Columns: result.Columns, Rows: [][]any{}})
	if err != nil || len(header) > MaxBytes {
		return QueryResult{}, errors.New("result column metadata exceeds the byte limit")
	}
	size := len(header)
	for i, row := range result.Rows {
		b, err := json.Marshal(row)
		if err != nil {
			return QueryResult{}, err
		}
		size += len(b)
		if i > 0 {
			size++
		}
		if size > MaxBytes {
			result.Rows = result.Rows[:i]
			result.Truncated = true
			break
		}
	}
	return result, nil
}

func (s *Service) sqlAnalyticalQuery(ctx context.Context, p model.Connection, query string, limit int) (model.Page, error) {
	h, err := s.database(ctx, p)
	if err != nil {
		return model.Page{}, err
	}
	switch p.Kind {
	case "mysql", "tidb", "mariadb":
		return mysqlQuery(ctx, h, p, query, limit)
	case "duckdb", "sqlserver", "singlestore", "doris", "starrocks":
		// DuckDB is opened read-only. These network drivers do not expose
		// read-only transactions. Use one validated SELECT and a bounded cursor.
		return queryDBLimit(ctx, h.db, limit, query)
	case "oracle":
		tx, err := h.db.BeginTx(ctx, nil)
		if err != nil {
			return model.Page{}, err
		}
		defer tx.Rollback()
		if _, err = tx.ExecContext(ctx, "SET TRANSACTION READ ONLY"); err != nil {
			return model.Page{}, err
		}
		return queryDBLimit(ctx, tx, limit, query)
	}
	tx, err := h.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return model.Page{}, err
	}
	defer tx.Rollback()
	if p.Driver() == "postgres" && p.Kind != "redshift" {
		if _, err := tx.ExecContext(ctx, fmt.Sprintf("SET LOCAL statement_timeout = %d", queryTimeout.Milliseconds())); err != nil {
			return model.Page{}, err
		}
	}
	return queryDBLimit(ctx, tx, limit, query)
}

func mysqlQuery(ctx context.Context, h *handle, p model.Connection, query string, limit int) (model.Page, error) {
	// A private physical connection confines the session timeout and TiDB
	// snapshot to this query, including after cancellation.
	db := sql.OpenDB(h.connector)
	defer db.Close()
	conn, err := db.Conn(ctx)
	if err != nil {
		return model.Page{}, err
	}
	defer conn.Close()
	timeout := fmt.Sprintf("SET SESSION max_execution_time = %d", queryTimeout.Milliseconds())
	if p.Kind == "mariadb" {
		timeout = fmt.Sprintf("SET SESSION max_statement_time = %d", int(queryTimeout.Seconds()))
	}
	if _, err = conn.ExecContext(ctx, timeout); err != nil {
		return model.Page{}, err
	}
	useSnapshot := p.Kind == "tidb"
	if p.Kind == "mysql" {
		var version string
		if err := conn.QueryRowContext(ctx, "SELECT VERSION()").Scan(&version); err != nil {
			return model.Page{}, err
		}
		useSnapshot = strings.Contains(strings.ToLower(version), "tidb")
	}
	begin := "START TRANSACTION READ ONLY"
	if useSnapshot {
		begin = "START TRANSACTION READ ONLY AS OF TIMESTAMP TIDB_BOUNDED_STALENESS(NOW(3) - INTERVAL 5 SECOND, NOW(3))"
	}
	if _, err := conn.ExecContext(ctx, begin); err != nil {
		return model.Page{}, err
	}
	return queryDBLimit(ctx, conn, limit, query)
}

// Ask the remote SQLite compiler whether this program opens any write transaction.
// EXPLAIN only compiles the statement, including any referenced views.
func (s *Service) remoteSQLiteQuery(ctx context.Context, p model.Connection, query string, limit int) (model.Page, error) {
	plan, err := s.query(ctx, p, "EXPLAIN "+query)
	if err != nil {
		return model.Page{}, err
	}
	if plan.HasMore || len(plan.Rows) == 0 || len(plan.Columns) < 4 || !strings.EqualFold(plan.Columns[1], "opcode") || !strings.EqualFold(plan.Columns[3], "p2") {
		return model.Page{}, errors.New("could not verify the SQLite query plan")
	}
	for _, row := range plan.Rows {
		op := cell(row, 1)
		if op == "" || (op == "Transaction" && cell(row, 3) != "0") || op == "OpenWrite" || op == "VUpdate" {
			return model.Page{}, errors.New("SQLite query plan may write data")
		}
	}
	if p.Kind == "libsql" {
		return s.apiQuery(ctx, p, query, limit)
	}
	return s.d1Query(ctx, p, query)
}
