package connectors

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"database/sql/driver"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/go-sql-driver/mysql"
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
	catalogs   metadataCache[CatalogPage]
	schemas    metadataCache[model.EntityInfo]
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
	if p.Kind == "oracle" && oracleDirectory() == "" {
		return nil, errOracle
	}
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
	switch p.Driver() {
	case "sqlite":
		db, err = openSQLite(p, false)
	default:
		connector, err = sqlConnector(p, originalHost)
		if err == nil {
			db = sql.OpenDB(connector)
		}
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
	if p.Driver() == "mysql" && interruptedMySQL(err) && ctx.Err() == nil {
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
func (s *Service) Test(ctx context.Context, p model.Connection) error {
	_, err := s.OpenCatalog(ctx, p)
	return err
}

func nodeID(namespace string) string { return base64.RawURLEncoding.EncodeToString([]byte(namespace)) }
func decodeNode(id string) (string, error) {
	b, err := base64.RawURLEncoding.DecodeString(id)
	return string(b), err
}
func (s *Service) query(ctx context.Context, p model.Connection, query string, args ...any) (model.Page, error) {
	switch p.Kind {
	case "vertica":
		return verticaQuery(ctx, p, query, 10000, args...)
	case "d1":
		return s.d1Query(ctx, p, query, args...)
	case "duckdb", "libsql", "clickhouse", "trino", "influxdb", "snowflake", "athena":
		statement, err := metadataSQL(p.Kind, query, args)
		if err != nil {
			return model.Page{}, err
		}
		if p.Kind == "duckdb" {
			return duckQuery(ctx, p, statement, 10000)
		}
		return s.apiQuery(ctx, p, statement, 10000)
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
	page := pageBuffer{Page: model.Page{Columns: columns, Rows: [][]any{}}, limit: limit}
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
			return page.Page, err
		}
		for i, v := range values {
			typ := ""
			if i < len(types) {
				typ = types[i].DatabaseTypeName()
			}
			values[i] = sqlValue(v, typ)
		}
		if !page.addRow(values) {
			break
		}
	}
	return page.Page, rows.Err()
}

func cell(row []any, i int) string {
	if i >= len(row) || row[i] == nil {
		return ""
	}
	return fmt.Sprint(row[i])
}

func rootNodes(kind string, page model.Page, err error) ([]model.Node, error) {
	if err != nil {
		return nil, err
	}
	if page.HasMore || page.Truncated {
		return nil, errors.New("catalog exceeds the safe response limit; narrow the connection scope")
	}
	if kind == "sqlite" || kind == "libsql" {
		return []model.Node{{ID: nodeID("main"), Label: "main", Branch: true}}, nil
	}
	items := make([]model.Node, 0, len(page.Rows))
	for _, r := range page.Rows {
		name := cell(r, 0)
		items = append(items, model.Node{ID: nodeID(name), Label: name, Branch: true})
	}
	return items, nil
}

const CatalogSize = 200

func offsetPage(nodes []model.Node, offset int) CatalogPage {
	end := min(len(nodes), CatalogSize)
	return CatalogPage{Items: nodes[:end], HasMore: end < len(nodes), NextOffset: offset + end}
}

func (c sqlBackend) Browse(ctx context.Context, r CatalogRequest) (CatalogPage, error) {
	if r.Cursor != "" {
		return CatalogPage{}, errors.New("SQL catalogs require offset pagination")
	}
	if r.Offset > int(^uint(0)>>1)-CatalogSize-1 {
		return CatalogPage{}, errors.New("invalid catalog offset")
	}
	if r.Search != "" && (r.Parent == "" || !validName(r.Search)) {
		return CatalogPage{}, errors.New("table search requires a parent and a valid search string")
	}
	s, p := c.service, c.profile
	return s.catalogs.get(ctx, p, r, func(ctx context.Context) (CatalogPage, error) {
		nodes, err := s.catalogWindow(ctx, p, r)
		if err != nil {
			return CatalogPage{}, err
		}
		if p.Kind == "bigquery" || (r.Parent == "" && (p.Kind == "d1" || p.Kind == "sqlite" || p.Kind == "libsql")) {
			nodes = nodes[min(len(nodes), r.Offset):]
		}
		return offsetPage(nodes, r.Offset), nil
	})
}

func (s *Service) catalogWindow(ctx context.Context, p model.Connection, r CatalogRequest) ([]model.Node, error) {
	parent, offset := r.Parent, r.Offset
	if p.Kind == "bigquery" {
		return s.bigQueryCatalog(ctx, p, parent, offset+CatalogSize+1, r.Search)
	}
	if p.Kind == "d1" && parent == "" {
		return s.d1Catalog(ctx, p)
	}
	if parent == "" {
		page, err := s.query(ctx, p, catalogSQL(p.Kind, rootSQL(p.Kind), offset))
		return rootNodes(p.Kind, page, err)
	}
	namespace, err := decodeNode(parent)
	if err != nil {
		return nil, err
	}
	if err := checkNamespace(p.Kind, namespace); err != nil {
		return nil, err
	}
	if p.Kind == "d1" {
		p.Options = cloneOptions(p.Options)
		p.Options["_namespace"] = namespace
	}
	query, args := tableWindow(p.Kind, namespace, r)
	page, err := s.query(ctx, p, query, args...)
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

func (c sqlBackend) Inspect(ctx context.Context, e model.Entity) (model.EntityInfo, error) {
	s, p := c.service, c.profile
	return s.schemas.get(ctx, p, e, func(ctx context.Context) (model.EntityInfo, error) { return s.schema(ctx, p, e) })
}
func (s *Service) schema(ctx context.Context, p model.Connection, e model.Entity) (model.EntityInfo, error) {
	if !validName(e.Name) || !validName(e.Namespace) {
		return model.EntityInfo{}, errors.New("namespace and entity name are required")
	}
	if p.Kind == "bigquery" {
		return s.bigQuerySchema(ctx, p, e)
	}
	result := model.EntityInfo{Entity: e, Schema: &model.Schema{Fields: []model.Field{}}}
	if err := checkNamespace(p.Kind, e.Namespace); err != nil {
		return result, err
	}
	switch p.Kind {
	case "sqlite", "d1", "libsql":
		if p.Kind == "d1" {
			p.Options = cloneOptions(p.Options)
			p.Options["_namespace"] = e.Namespace
		}
		page, err := s.query(ctx, p, "PRAGMA table_info("+quote("sqlite", e.Name)+")")
		if err != nil {
			return result, err
		}
		if page.HasMore || page.Truncated {
			return result, errors.New("schema exceeds the safe response limit")
		}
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
	page, err := s.columns(ctx, p, e)
	if err != nil {
		return result, err
	}
	if page.HasMore || page.Truncated {
		return result, errors.New("schema exceeds the safe response limit")
	}
	for _, r := range page.Rows {
		f := model.Field{Name: cell(r, 0), Type: cell(r, 1), Nullable: nullable(cell(r, 2)), PrimaryKey: cell(r, 4) == "PRI", Description: cell(r, 5)}
		if len(r) > 3 && r[3] != nil {
			v := cell(r, 3)
			f.Default = &v
		}
		result.Fields = append(result.Fields, f)
	}
	return s.finishSchema(ctx, p, result)
}

func (c sqlBackend) Read(ctx context.Context, r ReadRequest) (model.Page, error) {
	if r.Cursor != "" {
		return model.Page{}, errors.New("SQL reads require offset pagination")
	}
	s, p := c.service, c.profile
	e, limit, offset := r.Entity, r.Limit, r.Offset
	if offset > 1_000_000 {
		return model.Page{}, errors.New("limit must be 1–500 and offset 0–1000000")
	}
	if !validName(e.Name) || !validName(e.Namespace) {
		return model.Page{}, errors.New("namespace and entity name are required")
	}
	if p.Kind == "bigquery" {
		return s.bigQueryRead(ctx, p, e, limit, offset)
	}
	if err := checkNamespace(p.Kind, e.Namespace); err != nil {
		return model.Page{}, err
	}
	if p.Kind == "d1" {
		p.Options = cloneOptions(p.Options)
		p.Options["_namespace"] = e.Namespace
	}
	query := previewSQL(p.Kind, e, limit+1, offset)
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
