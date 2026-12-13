package connectors

import (
	"context"
	"errors"
	"net/url"
	"strconv"
	"time"

	"github.com/zoubingwu/basedeck/internal/model"
)

func (a *sqlAPI) trino(ctx context.Context, p model.Connection, statement string, b *pageBuffer) error {
	if p.String("user") == "" || p.String("dbName") == "" {
		return errors.New("Trino user and catalog are required")
	}
	a.header.Set("Content-Type", "text/plain")
	a.header.Set("X-Trino-User", p.String("user"))
	a.header.Set("X-Trino-Catalog", p.String("dbName"))
	if schema := p.String("schema"); schema != "" {
		a.header.Set("X-Trino-Schema", schema)
	}
	if p.String("password") != "" {
		if !p.Bool("useTLS") {
			return errors.New("Trino password authentication requires TLS")
		}
		a.basicAuth(p)
	}
	method, path, body := "POST", "/v1/statement", any(statement)
	defer func() {
		if method == "GET" && path != "" {
			a.cancel(ctx, "DELETE", path)
		}
	}()
	for {
		var response struct {
			Columns []namedColumn
			Data    [][]any
			NextURI string
			Error   *struct{ Message string }
		}
		if _, err := a.fetch(ctx, method, path, body, &response); err != nil {
			return err
		}
		method, path, body = "GET", response.NextURI, nil
		if response.Error != nil {
			return errors.New(response.Error.Message)
		}
		b.columns(response.Columns)
		if !b.add(response.Data) || path == "" {
			return nil
		}
	}
}

func (a *sqlAPI) snowflake(ctx context.Context, p model.Connection, statement string, b *pageBuffer) error {
	if p.String("apiToken") == "" || p.String("dbName") == "" {
		return errors.New("Snowflake database and programmatic access token are required")
	}
	a.header.Set("X-Snowflake-Authorization-Token-Type", "PROGRAMMATIC_ACCESS_TOKEN")
	input := map[string]any{"statement": statement, "timeout": 30, "database": p.String("dbName")}
	for _, key := range []string{"warehouse", "role", "schema"} {
		if value := p.String(key); value != "" {
			input[key] = value
		}
	}
	const endpoint = "/api/v2/statements"
	method, path, body := "POST", endpoint, any(input)
	handle := ""
	partition, count := 0, 1
	for {
		var response struct {
			Code, Message, StatementHandle string
			ResultSetMetaData              struct {
				RowType       []namedColumn
				PartitionInfo []struct{}
			}
			Data [][]any
		}
		status, err := a.fetch(ctx, method, path, body, &response)
		if err != nil {
			if handle != "" && ctx.Err() != nil {
				a.cancel(ctx, "POST", endpoint+"/"+url.PathEscape(handle)+"/cancel")
			}
			return err
		}
		if response.StatementHandle != "" {
			handle = response.StatementHandle
		}
		if status == 202 {
			if handle == "" {
				return errors.New("missing pending Snowflake statement handle")
			}
			select {
			case <-ctx.Done():
				a.cancel(ctx, "POST", endpoint+"/"+url.PathEscape(handle)+"/cancel")
				return ctx.Err()
			case <-time.After(250 * time.Millisecond):
			}
		} else {
			if response.Code != "" && response.Code != "090001" && response.Code != "000000" {
				return errors.New("Snowflake: " + response.Message)
			}
			b.columns(response.ResultSetMetaData.RowType)
			count = max(count, len(response.ResultSetMetaData.PartitionInfo))
			partition++
			if !b.add(response.Data) || partition >= count {
				return nil
			}
			if handle == "" {
				return errors.New("missing Snowflake partition handle")
			}
		}
		method, path, body = "GET", endpoint+"/"+url.PathEscape(handle)+"?partition="+strconv.Itoa(partition), nil
	}
}
