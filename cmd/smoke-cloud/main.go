// Command smoke-cloud checks cloud connector flows against API contract fixtures.
package main

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

const analyticalSQL = "SELECT a.id FROM inventory a JOIN inventory b ON a.id=b.id\nWHERE b.title='fixture';"

const providerMessage = "Unknown column: 名称—check the schema.\n  at [2:7]"

type fixtureTransport struct {
	queryError                             bool
	d1WritePlan                            bool
	oversized, nested                      bool
	emptyRoot, emptyDataset, mixedDatasets bool
	datasetStatus, d1QueryStatus           int
}

func (f fixtureTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	path := r.URL.Path
	var out string
	status := http.StatusOK
	switch {
	case r.URL.Host == "oauth2.googleapis.com":
		out = `{"access_token":"fixture-token","token_type":"Bearer","expires_in":3600}`
	case r.URL.Host == "dynamodb.us-east-1.amazonaws.com":
		if !strings.Contains(r.Header.Get("Authorization"), "Credential=fixture/") || r.Header.Get("X-Amz-Security-Token") != "session" {
			return nil, fmt.Errorf("missing DynamoDB signature")
		}
		switch r.Header.Get("X-Amz-Target") {
		case "DynamoDB_20120810.ListTables":
			out = `{"TableNames":["Orders","Products"]}`
		case "DynamoDB_20120810.DescribeTable":
			out = `{"Table":{"TableName":"Orders","TableStatus":"ACTIVE","KeySchema":[{"AttributeName":"id","KeyType":"HASH"},{"AttributeName":"rev","KeyType":"RANGE"}]}}`
		case "DynamoDB_20120810.Scan":
			data, _ := io.ReadAll(r.Body)
			if strings.Contains(string(data), "ExclusiveStartKey") {
				out = `{"Items":[]}`
			} else {
				out = `{"Items":[{"id":{"S":"order-1"},"rev":{"N":"9007199254740993"},"data":{"M":{"ready":{"BOOL":true}}}}],"LastEvaluatedKey":{"id":{"S":"order-1"},"rev":{"N":"9007199254740993"}}}`
			}
		default:
			return nil, fmt.Errorf("unexpected DynamoDB operation")
		}
	case r.URL.Host == "firestore.googleapis.com":
		if r.Header.Get("Authorization") != "Bearer fixture-token" {
			return nil, fmt.Errorf("missing Firestore token")
		}
		switch path {
		case "/v1/projects/project/databases/(default)/documents:listCollectionIds":
			out = `{"collectionIds":["orders","products"]}`
		case "/v1/projects/project/databases/(default)/documents/orders":
			out = `{"documents":[{"name":"projects/project/databases/(default)/documents/orders/ord-1","fields":{"total":{"integerValue":"9007199254740993"}}}],"nextPageToken":"more+"}`
			if r.URL.Query().Get("pageToken") == "more+" {
				out = `{"documents":[]}`
			}
		default:
			return nil, fmt.Errorf("unexpected Firestore path")
		}
	case path == "/client/v4/accounts":
		out = `{"success":true,"result":[{"id":"account","name":"Fixture"}],"result_info":{"total_pages":1}}`
	case path == "/client/v4/accounts/account/d1/database":
		out = `{"success":true,"result":[{"uuid":"database","name":"Fixture DB"}],"result_info":{"total_pages":1}}`
		if f.emptyRoot {
			out = `{"success":true,"result":[]}`
		}
	case strings.HasSuffix(path, "/raw"):
		if f.d1QueryStatus != 0 {
			status = f.d1QueryStatus
			out = `{"errors":[{"message":"query denied"}]}`
			break
		}
		var in struct {
			SQL    string   `json:"sql"`
			Params []string `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			return nil, err
		}
		if f.queryError && in.SQL == analyticalSQL {
			status = 400
			out = `{"success":false,"errors":[{"code":7500,"message":"Unknown column: 名称—check the schema.\n  at [2:7]"},{"code":7501,"message":"Second diagnostic"}]}`
			break
		}
		switch {
		case strings.HasPrefix(in.SQL, "EXPLAIN "), strings.Contains(in.SQL, " JOIN "):
			if strings.TrimPrefix(in.SQL, "EXPLAIN ") != analyticalSQL || len(in.Params) != 0 {
				return nil, fmt.Errorf("D1 received modified analytical SQL")
			}
			if strings.HasPrefix(in.SQL, "EXPLAIN ") {
				out = `{"success":true,"result":[{"success":true,"results":{"columns":["addr","opcode","p1","p2"],"rows":[[0,"Transaction",0,0]]}}]}`
				if f.d1WritePlan {
					out = strings.Replace(out, `"Transaction",0,0`, `"Transaction",0,1`, 1)
				}

			} else {
				out = `{"success":true,"result":[{"success":true,"results":{"columns":["id"],"rows":[[1],[2],[3]]}}]}`
			}
		case strings.Contains(in.SQL, "sqlite_master"):
			out = `{"success":true,"result":[{"success":true,"results":{"columns":["name","type"],"rows":[["inventory","table"]]}}]}`
		case strings.Contains(in.SQL, "table_info"):
			out = `{"success":true,"result":[{"success":true,"results":{"columns":["cid","name","type","notnull","dflt_value","pk"],"rows":[[0,"id","INTEGER",0,null,1],[1,"title","TEXT",1,null,0]]}}]}`
		case strings.Contains(in.SQL, "index_list") || strings.Contains(in.SQL, "foreign_key_list"):
			out = `{"success":true,"result":[{"success":true,"results":{"columns":[],"rows":[]}}]}`
		case strings.HasPrefix(in.SQL, "SELECT * FROM"):
			if f.oversized {
				rows := oversizedRows(queryOffset(in.SQL))
				b, _ := json.Marshal(map[string]any{"success": true, "result": []any{map[string]any{
					"success": true, "results": map[string]any{"columns": []string{"id", "title"}, "rows": rows},
				}}})
				out = string(b)
				break
			}
			out = `{"success":true,"result":[{"success":true,"results":{"columns":["id","title"],"rows":[[9007199254740993,"中文"],[2,"second"],[3,null]]}}]}`
		default:
			return nil, fmt.Errorf("unexpected D1 SQL: %s", in.SQL)
		}
	case path == "/bigquery/v2/projects/project/datasets":
		out = `{"datasets":[{"datasetReference":{"datasetId":"dataset"}}]}`
		if f.mixedDatasets {
			out = `{"datasets":[{"datasetReference":{"datasetId":"dataset"}},{"datasetReference":{"datasetId":"other"}}]}`
		}
		if f.emptyRoot {
			out = `{}`
		}
	case path == "/bigquery/v2/projects/project/datasets/dataset/tables":
		out = `{"tables":[{"tableReference":{"tableId":"inventory"},"type":"TABLE"},{"tableReference":{"tableId":"inventory_view"},"type":"VIEW"},{"tableReference":{"tableId":"inventory_external"},"type":"EXTERNAL"},{"tableReference":{"tableId":"inventory_materialized"},"type":"MATERIALIZED_VIEW"}]}`
		if f.emptyDataset {
			out = `{"tables":[]}`
		}
		if f.datasetStatus != 0 {
			status = f.datasetStatus
			out = `{"error":{"message":"dataset unavailable"}}`
		}
	case path == "/bigquery/v2/projects/project/datasets/other/tables" && f.mixedDatasets:
		out = `{"tables":[]}`
	case strings.HasSuffix(path, "/data"):
		if strings.Contains(path, "/inventory_external/") || strings.Contains(path, "/inventory_materialized/") {
			return nil, fmt.Errorf("tabledata.list is unavailable for this table type")
		}
		if f.nested {
			out = `{"rows":` + nestedRows + `}`
			break
		}
		if f.oversized {
			offset, _ := strconv.Atoi(r.URL.Query().Get("startIndex"))
			out = oversizedBigQuery(offset)
			break
		}
		out = `{"rows":[{"f":[{"v":"9007199254740993"},{"v":"中文"}]},{"f":[{"v":"2"},{"v":null}]},{"f":[{"v":"3"},{"v":"third"}]}]}`
	case strings.HasSuffix(path, "/tables/inventory"):
		if f.nested {
			out = `{"type":"TABLE","schema":` + nestedSchema + `}`
			break
		}
		out = `{"type":"TABLE","schema":{"fields":[{"name":"id","type":"INTEGER","mode":"REQUIRED"},{"name":"title","type":"STRING","mode":"NULLABLE"}]}}`
	case strings.HasSuffix(path, "/tables/inventory_view"), strings.HasSuffix(path, "/tables/inventory_external"), strings.HasSuffix(path, "/tables/inventory_materialized"):
		kind := "VIEW"
		if strings.HasSuffix(path, "/inventory_external") {
			kind = "EXTERNAL"
		} else if strings.HasSuffix(path, "/inventory_materialized") {
			kind = "MATERIALIZED_VIEW"
		}
		if f.nested {
			out = `{"type":"` + kind + `","schema":` + nestedSchema + `}`
			break
		}
		out = `{"type":"` + kind + `","schema":{"fields":[{"name":"id","type":"INTEGER"},{"name":"title","type":"STRING"}]}}`
	case strings.Contains(path, "/queries/failed-job"):
		status = 400
		out = `{"error":{"code":400,"message":"Unknown column: 名称—check the schema.\n  at [2:7]","errors":[{"reason":"invalidQuery","location":"query"}]}}`
	case strings.HasSuffix(path, "/queries"):
		if f.queryError {
			out = `{"jobComplete":false,"jobReference":{"jobId":"failed-job","location":"US"},"errors":[{"message":"intermediate warning"}]}`
			break
		}
		var body struct {
			Query      string          `json:"query"`
			JobTimeout string          `json:"jobTimeoutMs"`
			Params     json.RawMessage `json:"queryParameters"`
			Legacy     bool            `json:"useLegacySql"`
			MaxResults int             `json:"maxResults"`
			MaxBytes   string          `json:"maximumBytesBilled"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			return nil, err
		}
		offset := queryOffset(body.Query)
		valid := false
		for _, name := range []string{"inventory_view", "inventory_external", "inventory_materialized"} {
			valid = valid || body.Query == fmt.Sprintf("SELECT * FROM `project.dataset.%s` LIMIT 3 OFFSET %d", name, offset)
		}
		if strings.Contains(body.Query, " JOIN ") {
			valid = body.Query == analyticalSQL && body.Params == nil && body.JobTimeout == "30000"
		}
		if !valid || body.Legacy || body.MaxResults != 3 || body.MaxBytes != "1000000000" {
			return nil, fmt.Errorf("unexpected or unbounded generated BigQuery query")
		}
		if f.oversized {
			out = oversizedBigQuery(offset)
			break
		}
		if f.nested {
			out = `{"jobComplete":true,"schema":` + nestedSchema + `,"rows":` + nestedRows + `}`
			break
		}
		out = `{"jobComplete":true,"schema":{"fields":[{"name":"id","type":"INTEGER"},{"name":"title","type":"STRING"}]},"rows":[{"f":[{"v":"1"},{"v":"first"}]},{"f":[{"v":"2"},{"v":"second"}]},{"f":[{"v":"3"},{"v":"third"}]}]}`
		var response map[string]any
		if err := json.Unmarshal([]byte(out), &response); err != nil {
			return nil, err
		}
		response["rows"] = response["rows"].([]any)[offset:]
		encoded, err := json.Marshal(response)
		if err != nil {
			return nil, err
		}
		out = string(encoded)
	default:
		return nil, fmt.Errorf("unexpected cloud request %s %s", r.Method, r.URL)
	}
	return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(out)), Request: r}, nil
}
func queryOffset(query string) int {
	_, value, _ := strings.Cut(query, " OFFSET ")
	offset, _ := strconv.Atoi(value)
	return offset
}
func oversizedRows(offset int) [][]any {
	large := strings.Repeat("x", connectors.MaxBytes+1)
	rows := [][]any{{"1", "before"}, {"2", large}, {"3", large}, {"4", "after"}}
	return rows[offset:min(offset+3, len(rows))]
}
func oversizedBigQuery(offset int) string {
	rows := []any{}
	for _, values := range oversizedRows(offset) {
		rows = append(rows, map[string]any{"f": []any{map[string]any{"v": values[0]}, map[string]any{"v": values[1]}}})
	}
	b, _ := json.Marshal(map[string]any{
		"jobComplete": true, "rows": rows,
		"schema": map[string]any{"fields": []any{map[string]any{"name": "id"}, map[string]any{"name": "title"}}},
	})
	return string(b)
}
func must(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func check(ok bool, message string) {
	if !ok {
		must(fmt.Errorf("%s", message))
	}
}
func main() {
	checkWarehouses(context.Background())
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	must(err)
	der, err := x509.MarshalPKCS8PrivateKey(key)
	must(err)
	account, _ := json.Marshal(map[string]string{"type": "service_account", "client_email": "fixture@project.iam.gserviceaccount.com", "private_key": string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})), "token_uri": "https://oauth2.googleapis.com/token"})
	service := connectors.NewWithClient(&http.Client{Transport: fixtureTransport{}, Timeout: time.Second})
	defer service.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	checkFirestore(ctx, service, string(account))
	checkDynamo(ctx, service)
	checkObjects(ctx, "s3")
	checkObjects(ctx, "r2")
	for _, p := range []model.Connection{{Kind: "d1", Options: map[string]any{"apiToken": "fixture-only"}}, {Kind: "bigquery", Options: map[string]any{"projectId": "project", "serviceAccountJson": string(account)}}} {
		checkCloudAccess(ctx, p)
		roots, err := service.OpenCatalog(ctx, p)
		must(err)
		check(len(roots.Items) == 1, "cloud namespaces missing")
		tablesPage, err := service.Browse(ctx, p, connectors.CatalogRequest{Parent: roots.Items[0].ID})
		must(err)
		tables := tablesPage.Items
		check(len(tables) > 0, "cloud tables missing")
		namespace := ""
		if p.Kind == "d1" {
			namespace = tables[0].Entity.Namespace
		}
		result, err := service.Query(ctx, p, analyticalSQL, namespace, 2)
		must(err)
		check(len(result.Rows) == 2 && result.Truncated, "cloud analytical query did not report truncated rows")
		failure := connectors.NewWithClient(&http.Client{Transport: fixtureTransport{queryError: true}})
		_, err = failure.Query(ctx, p, analyticalSQL, namespace, 2)
		failure.Close()
		check(err != nil, "expected a provider query error")
		message, details := connectors.QueryDiagnostic(err)
		check(message == providerMessage, "changed provider query error message")
		raw, err := json.Marshal(details)
		must(err)
		if p.Kind == "bigquery" {
			check(strings.Contains(string(raw), `"reason":"invalidQuery"`), "lost BigQuery query error reason")
		} else {
			check(strings.Contains(string(raw), `"code":7501`), "lost a D1 query diagnostic")
		}
		if p.Kind == "d1" {
			blocked := connectors.NewWithClient(&http.Client{Transport: fixtureTransport{d1WritePlan: true}})
			_, err := blocked.Query(ctx, p, analyticalSQL, namespace, 2)
			blocked.Close()
			check(err != nil && strings.Contains(err.Error(), "query plan may write data"), "D1 accepted a write-capable query plan")
		}

		for _, table := range tables {
			schema, err := service.Inspect(ctx, p, *table.Entity)
			must(err)
			check(len(schema.Fields) == 2, "cloud schema mismatch")
			page, err := service.Read(ctx, p, connectors.ReadRequest{Entity: *table.Entity, Limit: 2})
			must(err)
			check(len(page.Rows) == 2 && page.HasMore, "cloud preview pagination mismatch")
			if p.Kind == "bigquery" && table.Entity.Kind != "table" {
				check(page.Rows[0][0] == "1" && page.NextOffset == 2, "query-backed BigQuery first page changed")
				last, err := service.Read(ctx, p, connectors.ReadRequest{Entity: *table.Entity, Limit: 2, Position: model.Position{Offset: page.NextOffset}})
				must(err)
				check(len(last.Rows) == 1 && last.Rows[0][0] == "3" && !last.HasMore && last.NextOffset == 3,
					"query-backed BigQuery last page changed")
			}
			if p.Kind == "d1" {
				check(model.Value(page.Rows[0][0]) == "9007199254740993", "D1 bigint precision lost")
				p.Options["accountId"] = "other-account"
				_, err = service.Read(ctx, p, connectors.ReadRequest{Entity: *table.Entity, Limit: 2})
				check(err != nil, "D1 account scope bypass")
				delete(p.Options, "accountId")
			}
		}
		oversized := connectors.NewWithClient(&http.Client{Transport: fixtureTransport{oversized: true}, Timeout: time.Second})
		for _, table := range tables {
			for offset := 0; offset < 4; {
				page, err := oversized.Read(ctx, p, connectors.ReadRequest{Entity: *table.Entity, Limit: 2, Position: model.Position{Offset: offset}})
				must(err)
				check(page.NextOffset == offset+1, "cloud preview did not advance exactly one row")
				if offset == 1 || offset == 2 {
					check(page.Truncated && page.HasMore && len(page.Rows) == 0, "cloud oversized row not explicitly skipped")
				} else {
					check(len(page.Rows) == 1 && page.Rows[0][0] == fmt.Sprint(offset+1), "cloud preview lost a bounded row")
					check(page.HasMore == (offset == 0), "cloud last page has incorrect continuation")
				}
				encoded, err := json.Marshal(page.Rows)
				must(err)
				check(len(encoded) <= connectors.MaxBytes, "cloud preview exceeded byte limit")
				offset = page.NextOffset
			}
		}
		oversized.Close()
		if p.Kind == "bigquery" {
			checkNestedBigQuery(ctx, p)
		}
		fmt.Println("PASS:", p.Kind, "API contract: catalog, schema, preview, pagination, null/text values")
	}
}

func checkCloudAccess(ctx context.Context, p model.Connection) {
	verify := func(f fixtureTransport, want string, count int) {
		service := connectors.NewWithClient(&http.Client{Transport: f})
		defer service.Close()
		roots, err := service.OpenCatalog(ctx, p)
		if want == "" {
			must(err)
			check(len(roots.Items) == count, "unexpected number of accessible cloud roots")
			return
		}
		check(err != nil && strings.Contains(err.Error(), want), fmt.Sprintf("%s: expected %q, got %v", p.Kind, want, err))
	}
	if p.Kind == "d1" {
		verify(fixtureTransport{emptyRoot: true}, "No D1 databases", 0)
		verify(fixtureTransport{d1QueryStatus: 403}, "403", 0)
		return
	}
	verify(fixtureTransport{emptyRoot: true}, "No BigQuery datasets", 0)
	verify(fixtureTransport{emptyDataset: true}, "", 1)
	verify(fixtureTransport{datasetStatus: 403}, "403", 0)
	verify(fixtureTransport{mixedDatasets: true, datasetStatus: 403}, "", 2)
	p.Options["defaultDataset"] = "dataset"
	defer delete(p.Options, "defaultDataset")
	verify(fixtureTransport{emptyRoot: true, emptyDataset: true}, "", 1)
	verify(fixtureTransport{mixedDatasets: true, datasetStatus: 403}, "403", 0)
	verify(fixtureTransport{emptyRoot: true, datasetStatus: 404}, "404", 0)
}

func checkFirestore(ctx context.Context, service *connectors.Service, account string) {
	p := model.Connection{Kind: "firestore", Options: map[string]any{"projectId": "project", "serviceAccountJson": account}}
	roots, err := service.OpenCatalog(ctx, p)
	must(err)
	cols, err := service.Browse(ctx, p, connectors.CatalogRequest{Parent: roots.Items[0].ID, Search: "ORD"})
	must(err)
	check(len(cols.Items) == 1, "Firestore search")
	e := *cols.Items[0].Entity
	info, err := service.Inspect(ctx, p, e)
	must(err)
	check(info.Properties["Collection"] == "orders", "Firestore inspection")
	page, err := service.Read(ctx, p, connectors.ReadRequest{Entity: e, Limit: 1})
	must(err)
	check(page.HasMore && page.Rows[0][0] == "ord-1" && strings.Contains(model.Value(page.Rows[0][1]), "9007199254740993"), "Firestore typed fields")
	next, err := service.Read(ctx, p, connectors.ReadRequest{Entity: e, Limit: 1, Position: model.Position{Cursor: page.NextCursor}})
	must(err)
	check(!next.HasMore && len(next.Rows) == 0, "Firestore cursor")
	e.Namespace = "other"
	_, err = service.Read(ctx, p, connectors.ReadRequest{Entity: e, Limit: 1})
	check(err != nil, "Firestore database scope")
	fmt.Println("PASS: Firestore collection search, typed fields, pagination and database scope")
}

func checkDynamo(ctx context.Context, s *connectors.Service) {
	p := model.Connection{Kind: "dynamodb", Options: map[string]any{"region": "us-east-1", "accessKeyId": "fixture", "secretAccessKey": "fixture", "sessionToken": "session"}}
	roots, err := s.OpenCatalog(ctx, p)
	must(err)
	tables, err := s.Browse(ctx, p, connectors.CatalogRequest{Parent: roots.Items[0].ID, Search: "ord"})
	must(err)
	check(len(tables.Items) == 1, "DynamoDB table filtering")
	e := *tables.Items[0].Entity
	p.Options["dbName"] = "Orders"
	info, err := s.Inspect(ctx, p, e)
	must(err)
	check(info.Properties["Sort key"] == "rev", "DynamoDB key schema")
	page, err := s.Read(ctx, p, connectors.ReadRequest{Entity: e, Limit: 1})
	must(err)
	check(page.HasMore && page.Rows[0][1] == "9007199254740993" && strings.Contains(model.Value(page.Rows[0][2]), "ready"), "DynamoDB key or nested value lost")
	next, err := s.Read(ctx, p, connectors.ReadRequest{Entity: e, Limit: 1, Position: model.Position{Cursor: page.NextCursor}})
	must(err)
	check(!next.HasMore && len(next.Rows) == 0, "DynamoDB continuation")
	e.Name = "Products"
	_, err = s.Read(ctx, p, connectors.ReadRequest{Entity: e, Limit: 1})
	check(err != nil, "DynamoDB pinned table bypass")
	fmt.Println("PASS: DynamoDB signed catalog, composite keys, nested items, pagination and pinned table")
}
