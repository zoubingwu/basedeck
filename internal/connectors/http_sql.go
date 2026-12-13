package connectors

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/zoubingwu/basedeck/internal/model"
)

type sqlAPI struct {
	client http.Client
	base   url.URL
	header http.Header
}

func (s *Service) apiQuery(ctx context.Context, p model.Connection, statement string, limit int) (model.Page, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	result := &pageBuffer{Page: model.Page{Rows: [][]any{}}, limit: limit}
	client := *s.client
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	if p.Kind == "athena" {
		err := athenaQuery(ctx, &client, p, statement, result)
		return result.Page, err
	}
	host := p.String("host")
	if host == "" || strings.ContainsAny(host, " /@?#\\") || databasePort(p) > 65535 {
		return model.Page{}, errors.New("enter a host name and port without a URL or credentials")
	}
	api := sqlAPI{client: client, base: url.URL{Scheme: "http", Host: databaseAddress(p)}, header: make(http.Header)}
	if p.Bool("useTLS") || p.Kind == "snowflake" {
		api.base.Scheme = "https"
	}
	switch p.Kind {
	case "influxdb", "libsql", "snowflake":
		if token := p.String("apiToken"); token != "" {
			api.header.Set("Authorization", "Bearer "+token)
		}
	}
	api.header.Set("Content-Type", "application/json")
	api.header.Set("User-Agent", "BaseDeck/1.0")
	var err error
	switch p.Kind {
	case "clickhouse":
		err = api.clickHouse(ctx, p, statement, result)
	case "influxdb":
		err = api.influx(ctx, p, statement, result)
	case "libsql":
		err = api.libSQL(ctx, statement, result)
	case "trino":
		err = api.trino(ctx, p, statement, result)
	case "snowflake":
		err = api.snowflake(ctx, p, statement, result)
	default:
		err = errors.New("unsupported SQL API")
	}
	return result.Page, err
}

func originPort(u *url.URL) string {
	if port := u.Port(); port != "" {
		return port
	}
	if u.Scheme == "https" {
		return "443"
	}
	return "80"
}

func (a *sqlAPI) request(ctx context.Context, method, path string, body any) ([]byte, int, error) {
	u, err := a.base.Parse(path)
	// A server-provided continuation URL must not receive credentials on
	// another origin, even when the next response would be a redirect.
	if err != nil || u.Scheme != a.base.Scheme || u.User != nil ||
		!strings.EqualFold(u.Hostname(), a.base.Hostname()) || originPort(u) != originPort(&a.base) {
		return nil, 0, errors.New("invalid SQL API continuation URL")
	}
	var input io.Reader
	switch v := body.(type) {
	case nil:
	case string:
		input = strings.NewReader(v)
	default:
		data, err := json.Marshal(v)
		if err != nil {
			return nil, 0, err
		}
		input = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, u.String(), input)
	if err != nil {
		return nil, 0, err
	}
	req.Header = a.header.Clone()
	resp, err := a.client.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, (8<<20)+1))
	if err != nil {
		return nil, 0, err
	}
	if len(data) > 8<<20 {
		return nil, 0, errors.New("SQL API response exceeded 8 MiB; narrow the projection or add a LIMIT")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, resp.StatusCode, fmt.Errorf("SQL API returned HTTP %d (%s)", resp.StatusCode, http.StatusText(resp.StatusCode))
	}
	return data, resp.StatusCode, nil
}

func (a *sqlAPI) fetch(ctx context.Context, method, path string, body, out any) (int, error) {
	data, status, err := a.request(ctx, method, path, body)
	if err != nil {
		return status, err
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	if err = decoder.Decode(out); err != nil {
		return status, err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return status, errors.New("incomplete SQL API response")
	}
	return status, nil
}

func (a *sqlAPI) cancel(ctx context.Context, method, path string) {
	stop, done := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer done()
	_, _, _ = a.request(stop, method, path, nil)
}

func (a *sqlAPI) basicAuth(p model.Connection) {
	if p.String("user") != "" {
		credentials := p.String("user") + ":" + p.String("password")
		a.header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(credentials)))
	}
}

type namedColumn struct{ Name string }

func (b *pageBuffer) columns(cols []namedColumn) {
	if len(b.Columns) == 0 {
		for _, c := range cols {
			b.Columns = append(b.Columns, c.Name)
		}
	}
}

func (a *sqlAPI) clickHouse(ctx context.Context, p model.Connection, statement string, b *pageBuffer) error {
	a.basicAuth(p)
	a.header.Set("Content-Type", "text/plain")
	q := url.Values{"readonly": {"1"}, "max_execution_time": {"30"}, "max_result_rows": {strconv.Itoa(b.limit + 1)}, "result_overflow_mode": {"break"}, "default_format": {"JSONCompact"}}
	if name := p.String("dbName"); name != "" {
		q.Set("database", name)
	}
	var response struct {
		Meta      []namedColumn
		Data      [][]any
		Exception string
	}
	if _, err := a.fetch(ctx, "POST", "/?"+q.Encode(), statement, &response); err != nil {
		return err
	}
	if response.Exception != "" {
		return errors.New(response.Exception)
	}
	b.columns(response.Meta)
	b.add(response.Data)
	return nil
}

func (a *sqlAPI) libSQL(ctx context.Context, statement string, b *pageBuffer) error {
	type value struct {
		Type   string
		Value  any
		Base64 string
	}
	var response struct {
		Results []struct {
			Type     string
			Error    struct{ Message string }
			Response struct {
				Result struct {
					Cols []namedColumn
					Rows [][]value
				}
			}
		}
	}
	input := map[string]any{"requests": []any{
		map[string]any{"type": "execute", "stmt": map[string]any{"sql": statement, "want_rows": true}},
		map[string]string{"type": "close"},
	}}
	if _, err := a.fetch(ctx, "POST", "/v2/pipeline", input, &response); err != nil {
		return err
	}
	if len(response.Results) == 0 {
		return errors.New("missing libSQL statement result")
	}
	first := response.Results[0]
	if first.Type != "ok" {
		return errors.New("libSQL: " + first.Error.Message)
	}
	result := first.Response.Result
	b.columns(result.Cols)
	for _, values := range result.Rows {
		row := make([]any, len(values))
		for i, v := range values {
			row[i] = v.Value
			if v.Type == "blob" {
				row[i] = "base64:" + v.Base64
			}
		}
		if !b.addRow(row) {
			break
		}
	}
	return nil
}

func (a *sqlAPI) influx(ctx context.Context, p model.Connection, statement string, b *pageBuffer) error {
	if p.String("dbName") == "" {
		return errors.New("InfluxDB database is required")
	}
	input := map[string]string{"db": p.String("dbName"), "q": statement, "format": "jsonl"}
	data, _, err := a.request(ctx, "POST", "/api/v3/query_sql", input)
	if err != nil {
		return err
	}
	// InfluxDB omits null fields in JSONL. Preserve field order and align
	// earlier rows when a later record introduces a new column.
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	indices := map[string]int{}
	for decoder.More() {
		if token, err := decoder.Token(); err != nil || token != json.Delim('{') {
			return errors.New("expected InfluxDB rows")
		}
		row := make([]any, len(b.Columns))
		for decoder.More() {
			name, err := decoder.Token()
			if err != nil {
				return err
			}
			key, ok := name.(string)
			if !ok {
				return errors.New("invalid InfluxDB column")
			}
			i, found := indices[key]
			if !found {
				// Account for the null entries that earlier rows will gain.
				b.size += len(b.Rows) * 5
				if b.size > MaxBytes {
					return errors.New("InfluxDB result has too many sparse columns")
				}
				i = len(b.Columns)
				indices[key] = i
				b.Columns = append(b.Columns, key)
				row = append(row, nil)
			}
			if err = decoder.Decode(&row[i]); err != nil {
				return err
			}
		}
		if _, err := decoder.Token(); err != nil {
			return err
		}
		if !b.addRow(row) {
			break
		}
	}
	for i, row := range b.Rows {
		b.Rows[i] = append(row, make([]any, len(b.Columns)-len(row))...)
	}
	return nil
}
