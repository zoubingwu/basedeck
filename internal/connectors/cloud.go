package connectors

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/zoubingwu/basedeck/internal/model"
	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
)

var errCloudSize = errors.New("cloud response exceeded 8 MiB")

type cloudAPIError struct {
	status int
	cause  error
}

func (e *cloudAPIError) Error() string {
	return fmt.Sprintf("cloud API %d: %s", e.status, e.cause)
}

func (e *cloudAPIError) Unwrap() error { return e.cause }

func (s *Service) request(ctx context.Context, p model.Connection, method, path string, body any, out any) error {
	var input io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		input = bytes.NewReader(b)
	}
	base := "https://api.cloudflare.com/client/v4"
	token := p.String("apiToken")
	if p.Kind == "bigquery" || p.Kind == "firestore" {
		base = "https://bigquery.googleapis.com/bigquery/v2"
		scope := "bigquery.readonly"
		if p.Kind == "firestore" {
			base = "https://firestore.googleapis.com/v1"
			scope = "datastore"
		}
		t, err := s.googleToken(ctx, p.String("serviceAccountJson"), scope)
		if err != nil {
			return errors.New("Google authentication failed. Check the service account JSON.")
		}
		token = t.AccessToken
	}
	req, err := http.NewRequestWithContext(ctx, method, base+path, input)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.client.Do(req)
	if method == http.MethodGet && body == nil && interruptedConnection(err) && ctx.Err() == nil {
		resp, err = s.client.Do(req.Clone(ctx))
		if interruptedConnection(err) {
			return fmt.Errorf("Connection to %s closed before the API responded. Check your network or HTTPS proxy: %w", req.URL.Hostname(), err)
		}
	}
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20+1))
	if err != nil {
		return err
	}
	if len(b) > 8<<20 {
		return errCloudSize
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var detail struct {
			Error  json.RawMessage `json:"error"`
			Errors json.RawMessage `json:"errors"`
		}
		_ = json.Unmarshal(b, &detail)
		for _, raw := range []json.RawMessage{detail.Error, detail.Errors} {
			if problem := decodeProviderError(raw); problem != nil {
				return &cloudAPIError{status: resp.StatusCode, cause: problem}
			}
		}
		return &cloudAPIError{status: resp.StatusCode, cause: errors.New(http.StatusText(resp.StatusCode))}
	}
	decoder := json.NewDecoder(bytes.NewReader(b))
	decoder.UseNumber()
	return decoder.Decode(out)
}
func (s *Service) googleToken(ctx context.Context, credentials, scope string) (*oauth2.Token, error) {
	key := sha256.Sum256([]byte(scope + "\x00" + credentials))
	s.mu.Lock()
	cached := s.tokens[key]
	s.mu.Unlock()
	if cached.Valid() {
		return cached, nil
	}
	cfg, err := google.JWTConfigFromJSON([]byte(credentials), "https://www.googleapis.com/auth/"+scope)
	if err != nil {
		return nil, errors.New("invalid Google service account JSON")
	}
	cfg.TokenURL = "https://oauth2.googleapis.com/token"
	token, err := cfg.TokenSource(context.WithValue(ctx, oauth2.HTTPClient, s.client)).Token()
	if err == nil {
		s.mu.Lock()
		s.tokens[key] = token
		s.mu.Unlock()
	}
	return token, err
}
func esc(v string) string { return url.PathEscape(v) }

type d1Envelope[T any] struct {
	Success bool            `json:"success"`
	Errors  json.RawMessage `json:"errors"`
	Result  T               `json:"result"`
	Info    struct {
		TotalPages int `json:"total_pages"`
	} `json:"result_info"`
}

func checkD1[T any](env d1Envelope[T]) error {
	if env.Success {
		return nil
	}
	if problem := decodeProviderError(env.Errors); problem != nil {
		return problem
	}
	return errors.New("Cloudflare API request failed")
}
func (s *Service) d1Catalog(ctx context.Context, p model.Connection) ([]model.Node, error) {
	type account struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	accounts := []account{}
	if id := p.String("accountId"); id != "" {
		accounts = append(accounts, account{ID: id, Name: id})
	} else {
		for page := 1; page <= 100; page++ {
			var env d1Envelope[[]account]
			if err := s.request(ctx, p, "GET", fmt.Sprintf("/accounts?per_page=50&page=%d", page), nil, &env); err != nil {
				return nil, err
			}
			if err := checkD1(env); err != nil {
				return nil, err
			}
			accounts = append(accounts, env.Result...)
			if page >= env.Info.TotalPages {
				break
			}
		}
	}
	result := []model.Node{}
	for _, account := range accounts {
		if id := p.String("databaseId"); id != "" {
			var env d1Envelope[struct {
				Name string `json:"name"`
			}]
			if err := s.request(ctx, p, "GET", "/accounts/"+esc(account.ID)+"/d1/database/"+esc(id), nil, &env); err != nil {
				return nil, err
			}
			if err := checkD1(env); err != nil {
				return nil, err
			}
			label := env.Result.Name
			if label == "" {
				label = id
			}
			result = append(result, model.Node{ID: nodeID(account.ID + ":" + id), Label: label, Branch: true})
			continue
		}
		for page := 1; page <= 100; page++ {
			var env d1Envelope[[]struct {
				ID   string `json:"uuid"`
				Name string `json:"name"`
			}]
			if err := s.request(ctx, p, "GET", fmt.Sprintf("/accounts/%s/d1/database?per_page=50&page=%d", esc(account.ID), page), nil, &env); err != nil {
				return nil, err
			}
			if err := checkD1(env); err != nil {
				return nil, err
			}
			for _, db := range env.Result {
				result = append(result, model.Node{ID: nodeID(account.ID + ":" + db.ID), Label: db.Name, Branch: true})
			}
			if page >= env.Info.TotalPages || len(env.Result) < 50 {
				break
			}
		}
	}
	return result, nil
}
func (s *Service) d1Query(ctx context.Context, p model.Connection, query string, args ...any) (model.Page, error) {
	namespace := p.String("_namespace")
	parts := strings.Split(namespace, ":")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return model.Page{}, errors.New("invalid D1 database reference")
	}
	if account := p.String("accountId"); account != "" && parts[0] != account {
		return model.Page{}, errors.New("D1 account is outside this connection")
	}
	if database := p.String("databaseId"); database != "" && parts[1] != database {
		return model.Page{}, errors.New("D1 database is outside this connection")
	}
	if args == nil {
		args = []any{}
	}
	var env d1Envelope[[]struct {
		Success bool   `json:"success"`
		Error   string `json:"error"`
		Results struct {
			Columns []string `json:"columns"`
			Rows    [][]any  `json:"rows"`
		} `json:"results"`
	}]
	if err := s.request(ctx, p, "POST", "/accounts/"+esc(parts[0])+"/d1/database/"+esc(parts[1])+"/raw", map[string]any{"sql": query, "params": args}, &env); err != nil {
		return model.Page{}, err
	}
	if err := checkD1(env); err != nil {
		if len(env.Result) == 1 && env.Result[0].Error != "" && decodeProviderError(env.Errors) == nil {
			return model.Page{}, errors.New(env.Result[0].Error)
		}
		return model.Page{}, err
	}
	if len(env.Result) != 1 {
		return model.Page{}, errors.New("unexpected Cloudflare result")
	}
	r := env.Result[0]
	if !r.Success {
		if r.Error == "" {
			return model.Page{}, errors.New("Cloudflare query failed without an error message")
		}
		return model.Page{}, errors.New(r.Error)
	}
	page := model.Page{Columns: r.Results.Columns, Rows: r.Results.Rows}
	boundPage(&page)
	return page, nil
}

type bqField struct {
	Name        string    `json:"name"`
	Type        string    `json:"type"`
	Mode        string    `json:"mode"`
	Description string    `json:"description"`
	Fields      []bqField `json:"fields"`
}
type bqTable struct {
	Type   string `json:"type"`
	Schema struct {
		Fields []bqField `json:"fields"`
	} `json:"schema"`
}

func bqBase(p model.Connection) string { return "/projects/" + esc(p.String("projectId")) }
func (s *Service) bigQueryCatalog(ctx context.Context, p model.Connection, parent string, end int, search string) ([]model.Node, error) {
	result := []model.Node{}
	token := ""
	namespace := ""
	if parent != "" {
		var err error
		namespace, err = decodeNode(parent)
		if err != nil {
			return nil, err
		}
	}
	for page := 0; page < 100; page++ {
		q := url.Values{"maxResults": {"1000"}}
		if token != "" {
			q.Set("pageToken", token)
		}
		if parent == "" {
			var body struct {
				Datasets []struct {
					Ref struct {
						ID string `json:"datasetId"`
					} `json:"datasetReference"`
				} `json:"datasets"`
				Next string `json:"nextPageToken"`
			}
			if err := s.request(ctx, p, "GET", bqBase(p)+"/datasets?"+q.Encode(), nil, &body); err != nil {
				return nil, err
			}
			for _, d := range body.Datasets {
				result = append(result, model.Node{ID: nodeID(d.Ref.ID), Label: d.Ref.ID, Branch: true})
			}
			token = body.Next
		} else {
			var body struct {
				Tables []struct {
					Ref struct {
						ID string `json:"tableId"`
					} `json:"tableReference"`
					Type string `json:"type"`
				} `json:"tables"`
				Next string `json:"nextPageToken"`
			}
			if err := s.request(ctx, p, "GET", bqBase(p)+"/datasets/"+esc(namespace)+"/tables?"+q.Encode(), nil, &body); err != nil {
				return nil, err
			}
			for _, t := range body.Tables {
				if search != "" && !strings.Contains(strings.ToLower(t.Ref.ID), strings.ToLower(search)) {
					continue
				}
				e := model.Entity{Namespace: namespace, Name: t.Ref.ID, Kind: strings.ToLower(t.Type)}
				result = append(result, model.Node{ID: parent + "/" + nodeID(e.Name), Label: e.Name, Entity: &e})
			}
			token = body.Next
		}
		if token == "" || (parent != "" && len(result) >= end) {
			return result, nil
		}
	}
	return result, errors.New("catalog exceeds 100 pages; narrow the connection scope")
}
func (s *Service) bqTable(ctx context.Context, p model.Connection, e model.Entity) (bqTable, error) {
	var table bqTable
	err := s.request(ctx, p, "GET", bqBase(p)+"/datasets/"+esc(e.Namespace)+"/tables/"+esc(e.Name), nil, &table)
	return table, err
}
func (s *Service) bigQuerySchema(ctx context.Context, p model.Connection, e model.Entity) (model.EntityInfo, error) {
	t, err := s.bqTable(ctx, p, e)
	result := model.EntityInfo{Entity: e, Schema: &model.Schema{Fields: []model.Field{}}}
	if err != nil {
		return result, err
	}
	var add func([]bqField, string)
	add = func(fields []bqField, prefix string) {
		for _, f := range fields {
			kind := f.Type
			if f.Mode == "REPEATED" {
				kind = "ARRAY<" + kind + ">"
			}
			result.Fields = append(result.Fields, model.Field{Name: prefix + f.Name, Type: kind, Nullable: f.Mode != "REQUIRED", Description: f.Description})
			add(f.Fields, prefix+f.Name+".")
		}
	}
	add(t.Schema.Fields, "")
	return result, nil
}
func (s *Service) bigQueryRead(ctx context.Context, p model.Connection, e model.Entity, limit, offset int) (model.Page, error) {
	t, err := s.bqTable(ctx, p, e)
	if err != nil {
		return model.Page{}, err
	}
	switch t.Type {
	case "VIEW", "MATERIALIZED_VIEW", "EXTERNAL":
		return s.bigQueryQuery(ctx, p, e, limit, offset)
	}
	var response struct {
		Rows  []bqRow `json:"rows"`
		Token string  `json:"pageToken"`
	}
	q := url.Values{"maxResults": {fmt.Sprint(limit + 1)}, "startIndex": {fmt.Sprint(offset)}}
	if err := s.request(ctx, p, "GET", bqBase(p)+"/datasets/"+esc(e.Namespace)+"/tables/"+esc(e.Name)+"/data?"+q.Encode(), nil, &response); err != nil {
		return model.Page{}, err
	}
	page := model.Page{Rows: [][]any{}, Offset: offset, HasMore: response.Token != ""}
	for _, f := range t.Schema.Fields {
		page.Columns = append(page.Columns, f.Name)
	}
	for _, row := range response.Rows {
		values, err := decodeBQRow(row, t.Schema.Fields)
		if err != nil {
			return model.Page{}, err
		}
		page.Rows = append(page.Rows, values)
	}
	if len(page.Rows) > limit {
		page.Rows = page.Rows[:limit]
		page.HasMore = true
	}
	boundPage(&page)
	return page, nil
}
func (s *Service) bigQueryQuery(ctx context.Context, p model.Connection, e model.Entity, limit, offset int) (model.Page, error) {
	for _, id := range []string{p.String("projectId"), e.Namespace, e.Name} {
		if strings.ContainsAny(id, "`\\\r\n") {
			return model.Page{}, errors.New("unsupported BigQuery identifier")
		}
	}
	query := fmt.Sprintf("SELECT * FROM `%s.%s.%s` LIMIT %d OFFSET %d", p.String("projectId"), e.Namespace, e.Name, limit+1, offset)
	return s.runBigQuerySelect(ctx, p, bigQuerySelectBody(query, limit), limit, offset)
}

func bigQuerySelectBody(query string, limit int) map[string]any {
	return map[string]any{"query": query, "useLegacySql": false, "maxResults": limit + 1, "timeoutMs": 10000, "maximumBytesBilled": "1000000000"}
}

func (s *Service) bigQueryAnalyticalQuery(ctx context.Context, p model.Connection, query string, limit int) (model.Page, error) {
	body := bigQuerySelectBody(query, limit)
	body["jobTimeoutMs"] = fmt.Sprint(queryTimeout.Milliseconds())
	if ds := p.String("defaultDataset"); ds != "" {
		body["defaultDataset"] = map[string]string{"projectId": p.String("projectId"), "datasetId": ds}
	}
	return s.runBigQuerySelect(ctx, p, body, limit, 0)
}

func (s *Service) runBigQuerySelect(ctx context.Context, p model.Connection, body map[string]any, limit, offset int) (model.Page, error) {
	type response struct {
		Complete bool `json:"jobComplete"`
		Schema   struct {
			Fields []bqField `json:"fields"`
		} `json:"schema"`
		Rows []bqRow `json:"rows"`
		Job  struct {
			ID       string `json:"jobId"`
			Location string `json:"location"`
		} `json:"jobReference"`
		PageToken string          `json:"pageToken"`
		Errors    json.RawMessage `json:"errors"`
	}
	var result response
	if err := s.request(ctx, p, "POST", bqBase(p)+"/queries", body, &result); err != nil {
		return model.Page{}, err
	}
	// A cancelled HTTP request does not stop a BigQuery job already accepted.
	if !result.Complete && result.Job.ID != "" && body["jobTimeoutMs"] != nil {
		defer func() {
			if result.Complete || ctx.Err() == nil {
				return
			}
			cancelCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
			defer cancel()
			path := bqBase(p) + "/jobs/" + esc(result.Job.ID) + "/cancel?" + url.Values{"location": {result.Job.Location}}.Encode()
			var reply struct{}
			_ = s.request(cancelCtx, p, "POST", path, nil, &reply)
		}()
	}
	for !result.Complete {
		if result.Job.ID == "" {
			if problem := decodeProviderError(result.Errors); problem != nil {
				return model.Page{}, problem
			}
			return model.Page{}, errors.New("BigQuery response did not identify its pending job")
		}
		select {
		case <-ctx.Done():
			return model.Page{}, ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
		q := url.Values{"maxResults": {fmt.Sprint(limit + 1)}, "location": {result.Job.Location}}
		result.Rows = nil
		result.PageToken = ""
		result.Errors = nil
		if err := s.request(ctx, p, "GET", bqBase(p)+"/queries/"+esc(result.Job.ID)+"?"+q.Encode(), nil, &result); err != nil {
			return model.Page{}, err
		}
	}
	// A successful SELECT has a schema, even when it returned no rows.
	if len(result.Schema.Fields) == 0 {
		if problem := decodeProviderError(result.Errors); problem != nil {
			return model.Page{}, problem
		}
	}
	page := model.Page{Rows: [][]any{}, Offset: offset, HasMore: result.PageToken != ""}
	for _, f := range result.Schema.Fields {
		page.Columns = append(page.Columns, f.Name)
	}
	for _, row := range result.Rows {
		values, err := decodeBQRow(row, result.Schema.Fields)
		if err != nil {
			return model.Page{}, err
		}
		page.Rows = append(page.Rows, values)
	}
	if len(page.Rows) > limit {
		page.Rows = page.Rows[:limit]
		page.HasMore = true
	}
	boundPage(&page)
	return page, nil
}
func boundPage(page *model.Page) {
	page.NextOffset = page.Offset + len(page.Rows)
	size := 0
	for i, row := range page.Rows {
		b, _ := json.Marshal(row)
		size += len(b)
		if size > MaxBytes || i >= MaxRows {
			page.Rows = page.Rows[:i]
			page.Truncated = true
			page.HasMore = true
			page.NextOffset = page.Offset + max(i, 1)
			return
		}
	}
}
