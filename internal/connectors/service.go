package connectors

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"database/sql"
	"database/sql/driver"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/zoubingwu/basedeck/internal/model"
	"golang.org/x/oauth2"
	_ "modernc.org/sqlite"
)

const MaxRows = 500
const MaxBytes = 2 << 20

type handle struct {
	connector driver.Connector
	db        *sql.DB
	tunnel    *sshTunnel
}
type Service struct {
	querySlots chan struct{}
	mu         sync.Mutex
	pools      map[[32]byte]*handle
	client     *http.Client
	tokens     map[[32]byte]*oauth2.Token
}

func New() *Service {
	return NewWithClient(&http.Client{Timeout: 30 * time.Second})
}
func NewWithClient(client *http.Client) *Service {
	return &Service{querySlots: make(chan struct{}, maxConcurrentQueries), pools: map[[32]byte]*handle{}, client: client, tokens: map[[32]byte]*oauth2.Token{}}
}
func (s *Service) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for key, h := range s.pools {
		h.db.Close()
		if h.tunnel != nil {
			h.tunnel.close()
		}
		delete(s.pools, key)
	}
}

func (s *Service) database(ctx context.Context, p model.Connection) (*handle, error) {
	encoded, _ := json.Marshal(struct {
		Kind    string
		Options map[string]any
	}{Kind: p.Kind, Options: p.Options})
	key := sha256.Sum256(encoded)
	s.mu.Lock()
	defer s.mu.Unlock()
	if h := s.pools[key]; h != nil {
		if h.tunnel == nil {
			return h, nil
		}
		select {
		case <-h.tunnel.done:
			delete(s.pools, key)
		default:
			return h, nil
		}
	}
	var connector driver.Connector
	var db *sql.DB
	var err error
	var forwarding *sshTunnel
	originalHost := p.String("host")
	originalPort := databasePort(p)
	if p.Bool("sshEnabled") {
		forwarding, err = tunnel(ctx, p)
		if err != nil {
			return nil, err
		}
		p.Options = cloneOptions(p.Options)
		p.Options["host"] = "127.0.0.1"
		p.Options["port"] = forwarding.port
	}
	switch p.Kind {
	case "mysql", "tidb":
		cfg := mysql.NewConfig()
		cfg.Net = "tcp"
		cfg.Addr = net.JoinHostPort(p.String("host"), fmt.Sprint(databasePort(p)))
		cfg.User = p.String("user")
		cfg.Passwd = p.String("password")
		cfg.DBName = p.String("dbName")
		cfg.Timeout = 15 * time.Second
		cfg.ReadTimeout = 30 * time.Second
		cfg.WriteTimeout = 15 * time.Second
		cfg.ParseTime = false
		cfg.MultiStatements = false
		if p.Bool("useTLS") {
			cfg.TLS = &tls.Config{ServerName: originalHost, MinVersion: tls.VersionTLS12}
		}
		conn, e := mysql.NewConnector(cfg)
		if e != nil {
			err = e
		} else {
			connector = conn
			db = sql.OpenDB(conn)
		}
	case "postgres":
		name := p.String("dbName")
		if name == "" {
			name = "postgres"
		}
		u := url.URL{Scheme: "postgres", Host: net.JoinHostPort(p.String("host"), fmt.Sprint(p.Int("port", 5432))), Path: "/" + name, User: url.UserPassword(p.String("user"), p.String("password"))}
		q := u.Query()
		q.Set("sslmode", "disable")
		if p.Bool("useTLS") {
			q.Set("sslmode", "verify-full")
		}
		q.Set("connect_timeout", "15")
		u.RawQuery = q.Encode()
		cfg, e := pgx.ParseConfig(u.String())
		if e != nil {
			err = e
		} else {
			if cfg.TLSConfig != nil {
				cfg.TLSConfig.ServerName = originalHost
			}
			connector = stdlib.GetConnector(*cfg)
			db = sql.OpenDB(connector)
		}
	case "sqlite":
		db, err = openSQLite(p, false)
	default:
		err = errors.New("not a SQL connection")
	}
	if err != nil {
		if forwarding != nil {
			forwarding.close()
		}
		return nil, err
	}
	db.SetMaxOpenConns(maxConcurrentQueries)
	db.SetMaxIdleConns(2)
	db.SetConnMaxIdleTime(time.Minute)
	db.SetConnMaxLifetime(10 * time.Minute)
	err = db.PingContext(ctx)
	if (p.Kind == "mysql" || p.Kind == "tidb") && interruptedMySQL(err) && ctx.Err() == nil {
		err = db.PingContext(ctx)
		if interruptedMySQL(err) {
			err = fmt.Errorf("Connection to %s closed during MySQL connection setup. Check network access to this host and port: %w", net.JoinHostPort(originalHost, fmt.Sprint(originalPort)), err)
		}
	}
	if err != nil {
		db.Close()
		if forwarding != nil {
			forwarding.close()
		}
		return nil, err
	}
	h := &handle{connector: connector, db: db, tunnel: forwarding}
	s.pools[key] = h
	if forwarding != nil {
		go s.watchTunnel(key, h)
	}
	return h, nil
}

func openSQLite(p model.Connection, writable bool) (*sql.DB, error) {
	path := p.String("filePath")
	if path == "" {
		return nil, errors.New("SQLite file path is required")
	}
	path, err := filepath.Abs(expandHome(path))
	if err != nil {
		return nil, err
	}
	uriPath := filepath.ToSlash(path)
	if !strings.HasPrefix(uriPath, "/") {
		uriPath = "/" + uriPath
	}
	u := url.URL{Scheme: "file", Path: uriPath}
	q := u.Query()
	if writable {
		q.Set("mode", "rw")
		q.Add("_pragma", "foreign_keys(1)")
	} else {
		q.Set("mode", "ro")
		q.Add("_pragma", "query_only(1)")
	}
	q.Add("_pragma", "busy_timeout(5000)")
	u.RawQuery = q.Encode()
	return sql.Open("sqlite", u.String())
}

func interruptedConnection(err error) bool {
	return errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, syscall.ECONNRESET)
}

func interruptedMySQL(err error) bool {
	return errors.Is(err, mysql.ErrInvalidConn) || interruptedConnection(err)
}

func (s *Service) watchTunnel(key [32]byte, h *handle) {
	<-h.tunnel.done
	s.mu.Lock()
	// A retry may have already cached a replacement for this profile.
	if s.pools[key] == h {
		delete(s.pools, key)
	}
	s.mu.Unlock()
	h.db.Close()
}

func cloneOptions(src map[string]any) map[string]any {
	dst := map[string]any{}
	for k, v := range src {
		dst[k] = v
	}
	return dst
}
func databasePort(p model.Connection) int {
	port := 3306
	if p.Kind == "tidb" {
		port = 4000
	} else if p.Kind == "postgres" {
		port = 5432
	}
	return p.Int("port", port)
}
func (s *Service) Test(ctx context.Context, p model.Connection) error {
	_, err := s.OpenCatalog(ctx, p)
	return err
}

func nodeID(namespace string) string { return base64.RawURLEncoding.EncodeToString([]byte(namespace)) }
func decodeNode(id string) (string, error) {
	b, err := base64.RawURLEncoding.DecodeString(id)
	return string(b), err
}
func quote(kind, name string) string {
	q := "\""
	if kind == "mysql" || kind == "tidb" {
		q = "`"
	}
	return q + strings.ReplaceAll(name, q, q+q) + q
}
func target(kind string, e model.Entity) string {
	if kind == "sqlite" {
		return quote(kind, "main") + "." + quote(kind, e.Name)
	}
	return quote(kind, e.Namespace) + "." + quote(kind, e.Name)
}

func (s *Service) query(ctx context.Context, p model.Connection, query string, args ...any) (model.Page, error) {
	if p.Kind == "d1" {
		return s.d1Query(ctx, p, query, args...)
	}
	h, err := s.database(ctx, p)
	if err != nil {
		return model.Page{}, err
	}
	return queryDB(ctx, h.db, query, args...)
}

type rowQuerier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func queryDB(ctx context.Context, db rowQuerier, query string, args ...any) (model.Page, error) {
	return queryDBLimit(ctx, db, 10000, query, args...)
}

func queryDBLimit(ctx context.Context, db rowQuerier, limit int, query string, args ...any) (model.Page, error) {
	ctx, cancel := context.WithCancel(ctx)
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		cancel()
		return model.Page{}, err
	}
	defer func() {
		// Stop an unfinished query before Close can drain unread result rows.
		cancel()
		rows.Close()
	}()
	columns, err := rows.Columns()
	if err != nil {
		return model.Page{}, err
	}
	types, _ := rows.ColumnTypes()
	page := model.Page{Columns: columns, Rows: [][]any{}}
	size := 0
	for rows.Next() {
		if len(page.Rows) == limit {
			page.HasMore = true
			break
		}
		values := make([]any, len(columns))
		ptrs := make([]any, len(columns))
		for i := range values {
			ptrs[i] = &values[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return page, err
		}
		for i, v := range values {
			switch x := v.(type) {
			case []byte:
				values[i] = string(x)
			case int64, uint64:
				values[i] = fmt.Sprint(x)
			case float64:
				if math.IsNaN(x) || math.IsInf(x, 0) {
					values[i] = fmt.Sprint(x)
				}
			case time.Time:
				values[i] = x.Format(time.RFC3339Nano)
			}
			if i < len(types) && strings.Contains(strings.ToUpper(types[i].DatabaseTypeName()), "BLOB") {
				if x, ok := v.([]byte); ok {
					values[i] = "base64:" + base64.StdEncoding.EncodeToString(x)
				}
			}
		}
		b, _ := json.Marshal(values)
		size += len(b)
		if size > MaxBytes {
			page.Truncated = true
			page.HasMore = true
			if len(page.Rows) == 0 {
				page.NextOffset = 1
			}
			break
		}
		page.Rows = append(page.Rows, values)
		page.NextOffset = len(page.Rows)
	}
	return page, rows.Err()
}
func cell(row []any, i int) string {
	if i >= len(row) || row[i] == nil {
		return ""
	}
	return fmt.Sprint(row[i])
}

func sqlRoots(ctx context.Context, kind string, db *sql.DB) ([]model.Node, error) {
	query := "SHOW DATABASES"
	switch kind {
	case "postgres":
		query = "SELECT schema_name FROM information_schema.schemata ORDER BY schema_name"
	case "sqlite":
		query = "SELECT name FROM main.sqlite_master LIMIT 1"
	}
	page, err := queryDB(ctx, db, query)
	if err != nil {
		return nil, err
	}
	if kind == "sqlite" {
		return []model.Node{{ID: nodeID("main"), Label: "main", Branch: true}}, nil
	}
	items := make([]model.Node, 0, len(page.Rows))
	for _, r := range page.Rows {
		name := cell(r, 0)
		items = append(items, model.Node{ID: nodeID(name), Label: name, Branch: true})
	}
	return items, nil
}

func (s *Service) Catalog(ctx context.Context, p model.Connection, parent string) ([]model.Node, error) {
	if p.Kind == "bigquery" {
		return s.bigQueryCatalog(ctx, p, parent)
	}
	if p.Kind == "d1" && parent == "" {
		return s.d1Catalog(ctx, p)
	}
	if parent == "" {
		h, err := s.database(ctx, p)
		if err != nil {
			return nil, err
		}
		return sqlRoots(ctx, p.Kind, h.db)
	}
	namespace, err := decodeNode(parent)
	if err != nil {
		return nil, err
	}
	var page model.Page
	switch p.Kind {
	case "mysql", "tidb":
		page, err = s.query(ctx, p, "SELECT TABLE_NAME,TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME", namespace)
	case "postgres":
		page, err = s.query(ctx, p, "SELECT table_name,table_type FROM information_schema.tables WHERE table_schema=$1 ORDER BY table_name", namespace)
	case "sqlite", "d1":
		if p.Kind == "sqlite" && namespace != "main" {
			return nil, errors.New("invalid SQLite namespace")
		}
		if p.Kind == "d1" {
			p.Options = cloneOptions(p.Options)
			p.Options["_namespace"] = namespace
		}
		page, err = s.query(ctx, p, "SELECT name,type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
	}
	if err != nil {
		return nil, err
	}
	items := []model.Node{}
	for _, r := range page.Rows {
		kind := "table"
		if strings.Contains(strings.ToLower(cell(r, 1)), "view") {
			kind = "view"
		}
		e := model.Entity{Namespace: namespace, Name: cell(r, 0), Kind: kind}
		items = append(items, model.Node{ID: parent + "/" + nodeID(e.Name), Label: e.Name, Entity: &e})
	}
	if page.HasMore || page.Truncated {
		return items, errors.New("catalog exceeds the safe response limit; narrow the connection scope")
	}
	return items, nil
}

func (s *Service) Schema(ctx context.Context, p model.Connection, e model.Entity) (model.Schema, error) {
	if e.Name == "" || e.Namespace == "" {
		return model.Schema{}, errors.New("namespace and entity name are required")
	}
	if p.Kind == "bigquery" {
		return s.bigQuerySchema(ctx, p, e)
	}
	result := model.Schema{Entity: e, Fields: []model.Field{}}
	var page model.Page
	var err error
	switch p.Kind {
	case "mysql", "tidb":
		page, err = s.query(ctx, p, "SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,COLUMN_KEY,COLUMN_COMMENT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", e.Namespace, e.Name)
	case "postgres":
		page, err = s.query(ctx, p, `SELECT c.column_name,c.udt_name,c.is_nullable,c.column_default,CASE WHEN EXISTS (SELECT 1 FROM information_schema.table_constraints t JOIN information_schema.key_column_usage k ON k.constraint_name=t.constraint_name AND k.constraint_schema=t.constraint_schema AND k.table_name=t.table_name WHERE t.constraint_type='PRIMARY KEY' AND t.table_schema=c.table_schema AND t.table_name=c.table_name AND k.column_name=c.column_name) THEN 'PRI' ELSE '' END,COALESCE(col_description(format('%I.%I',c.table_schema,c.table_name)::regclass,c.ordinal_position),'') FROM information_schema.columns c WHERE c.table_schema=$1 AND c.table_name=$2 ORDER BY c.ordinal_position`, e.Namespace, e.Name)
	case "sqlite", "d1":
		if p.Kind == "sqlite" && e.Namespace != "main" {
			return result, errors.New("invalid SQLite namespace")
		}
		if p.Kind == "d1" {
			p.Options = cloneOptions(p.Options)
			p.Options["_namespace"] = e.Namespace
		}
		page, err = s.query(ctx, p, "PRAGMA table_info("+quote("sqlite", e.Name)+")")
		if err == nil {
			for _, r := range page.Rows {
				f := model.Field{Name: cell(r, 1), Type: cell(r, 2), Nullable: cell(r, 3) != "1", PrimaryKey: cell(r, 5) != "0"}
				if len(r) > 4 && r[4] != nil {
					v := cell(r, 4)
					f.Default = &v
				}
				result.Fields = append(result.Fields, f)
			}
			return s.finishSchema(ctx, p, result)
		}
	default:
		err = errors.New("unsupported connector")
	}
	if err != nil {
		return result, err
	}
	for _, r := range page.Rows {
		f := model.Field{Name: cell(r, 0), Type: cell(r, 1), Nullable: cell(r, 2) == "YES", PrimaryKey: cell(r, 4) == "PRI", Description: cell(r, 5)}
		if len(r) > 3 && r[3] != nil {
			v := cell(r, 3)
			f.Default = &v
		}
		result.Fields = append(result.Fields, f)
	}
	return s.finishSchema(ctx, p, result)
}

func (s *Service) Read(ctx context.Context, p model.Connection, e model.Entity, limit, offset int) (model.Page, error) {
	if limit < 1 || limit > MaxRows || offset < 0 || offset > 1_000_000 {
		return model.Page{}, errors.New("limit must be 1–500 and offset 0–1000000")
	}
	if e.Name == "" || e.Namespace == "" {
		return model.Page{}, errors.New("namespace and entity name are required")
	}
	if p.Kind == "bigquery" {
		return s.bigQueryRead(ctx, p, e, limit, offset)
	}
	if p.Kind == "sqlite" && e.Namespace != "main" {
		return model.Page{}, errors.New("invalid SQLite namespace")
	}
	table := target(p.Kind, e)
	if p.Kind == "d1" {
		p.Options = cloneOptions(p.Options)
		p.Options["_namespace"] = e.Namespace
		table = quote("sqlite", e.Name)
	}
	query := fmt.Sprintf("SELECT * FROM %s LIMIT %d OFFSET %d", table, limit+1, offset)
	page, err := s.query(ctx, p, query)
	if err != nil {
		return page, err
	}
	page.Offset = offset
	page.NextOffset += offset
	if len(page.Rows) > limit {
		page.Rows = page.Rows[:limit]
		page.NextOffset = offset + limit
		page.HasMore = true
	}
	return page, nil
}
