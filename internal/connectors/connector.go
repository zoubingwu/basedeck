package connectors

import (
	"context"
	"errors"

	"github.com/zoubingwu/basedeck/internal/model"
)

// A Connector is bound to one connection snapshot. Service owns the pools.
// OpenCatalog must verify fresh access even when metadata is cached.
type Connector interface {
	OpenCatalog(context.Context) (CatalogPage, error)
	Browse(context.Context, CatalogRequest) (CatalogPage, error)
	Inspect(context.Context, model.Entity) (model.EntityInfo, error)
	Read(context.Context, ReadRequest) (model.Page, error)
}

type SQLQuerier interface {
	Query(ctx context.Context, input, namespace string, limit int) (QueryResult, error)
}

type SQLWriter interface {
	Execute(ctx context.Context, input string) (int64, error)
}

type CatalogRequest struct {
	Parent, Search string
	model.Position
}

type CatalogPage struct {
	Items      []model.Node `json:"items"`
	HasMore    bool         `json:"hasMore"`
	NextOffset int          `json:"nextOffset,omitempty"`
	NextCursor string       `json:"nextCursor,omitempty"`
}

type ReadRequest struct {
	Entity model.Entity
	Limit  int
	model.Position
}

type Capabilities struct {
	Browse   bool `json:"browse"`
	Inspect  bool `json:"inspect"`
	Read     bool `json:"read"`
	SQLQuery bool `json:"sqlQuery"`
	SQLWrite bool `json:"sqlWrite"`
}

type sqlBackend struct {
	service *Service
	profile model.Connection
}

type writableSQL struct{ sqlBackend }

var errUnsupported = errors.New("unsupported database type")

func (s *Service) connector(p model.Connection) Connector {
	switch p.Driver() {
	case "redis":
		return newRedisBackend(p)
	case "athena", "bigquery", "clickhouse", "d1", "duckdb", "influxdb", "libsql", "mysql",
		"oracle", "postgres", "snowflake", "sqlite", "sqlserver", "trino", "vertica":
		c := sqlBackend{s, p}
		if SupportsExecute(p.Kind) {
			return writableSQL{c}
		}
		return c
	default:
		return nil
	}
}

func (s *Service) Capabilities(p model.Connection) Capabilities {
	c := s.connector(p)
	_, query := c.(SQLQuerier)
	_, write := c.(SQLWriter)
	return Capabilities{Browse: c != nil, Inspect: c != nil, Read: c != nil, SQLQuery: query, SQLWrite: write}
}

func (s *Service) OpenCatalog(ctx context.Context, p model.Connection) (CatalogPage, error) {
	c := s.connector(p)
	if c == nil {
		return CatalogPage{}, errUnsupported
	}
	return c.OpenCatalog(ctx)
}

func (s *Service) Browse(ctx context.Context, p model.Connection, r CatalogRequest) (CatalogPage, error) {
	c := s.connector(p)
	if c == nil {
		return CatalogPage{}, errUnsupported
	}
	if err := r.Position.Validate(); err != nil {
		return CatalogPage{}, err
	}
	return c.Browse(ctx, r)
}

func (s *Service) Inspect(ctx context.Context, p model.Connection, e model.Entity) (model.EntityInfo, error) {
	c := s.connector(p)
	if c == nil {
		return model.EntityInfo{}, errUnsupported
	}
	return c.Inspect(ctx, e)
}

func (s *Service) Read(ctx context.Context, p model.Connection, r ReadRequest) (model.Page, error) {
	c := s.connector(p)
	if c == nil {
		return model.Page{}, errUnsupported
	}
	if err := r.Position.Validate(); err != nil {
		return model.Page{}, err
	}
	if r.Limit < 1 || r.Limit > MaxRows {
		return model.Page{}, errors.New("limit must be 1–500")
	}
	page, err := c.Read(ctx, r)
	page.Cursor = r.Cursor
	return page, err
}

func (s *Service) Query(ctx context.Context, p model.Connection, input, namespace string, limit int) (QueryResult, error) {
	c, ok := s.connector(p).(SQLQuerier)
	if !ok {
		return QueryResult{}, errors.New("query is unavailable for this connector")
	}
	return c.Query(ctx, input, namespace, limit)
}

func (s *Service) Execute(ctx context.Context, p model.Connection, input string) (int64, error) {
	c, ok := s.connector(p).(SQLWriter)
	if !ok {
		return 0, errors.New("execute is unavailable for this connector")
	}
	return c.Execute(ctx, input)
}
