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
	"strings"
	"time"

	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

type fixtureTransport struct{}

func (fixtureTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	path := r.URL.Path
	var out string
	switch {
	case r.URL.Host == "oauth2.googleapis.com":
		out = `{"access_token":"fixture-token","token_type":"Bearer","expires_in":3600}`
	case path == "/client/v4/accounts":
		out = `{"success":true,"result":[{"id":"account","name":"Fixture"}],"result_info":{"total_pages":1}}`
	case path == "/client/v4/accounts/account/d1/database":
		out = `{"success":true,"result":[{"uuid":"database","name":"Fixture DB"}],"result_info":{"total_pages":1}}`
	case strings.HasSuffix(path, "/raw"):
		var in struct {
			SQL string `json:"sql"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			return nil, err
		}
		switch {
		case strings.Contains(in.SQL, "sqlite_master"):
			out = `{"success":true,"result":[{"success":true,"results":{"columns":["name","type"],"rows":[["inventory","table"]]}}]}`
		case strings.Contains(in.SQL, "table_info"):
			out = `{"success":true,"result":[{"success":true,"results":{"columns":["cid","name","type","notnull","dflt_value","pk"],"rows":[[0,"id","INTEGER",0,null,1],[1,"title","TEXT",1,null,0]]}}]}`
		case strings.Contains(in.SQL, "index_list") || strings.Contains(in.SQL, "foreign_key_list"):
			out = `{"success":true,"result":[{"success":true,"results":{"columns":[],"rows":[]}}]}`
		case strings.HasPrefix(in.SQL, "SELECT * FROM"):
			out = `{"success":true,"result":[{"success":true,"results":{"columns":["id","title"],"rows":[[9007199254740993,"中文"],[2,"second"],[3,null]]}}]}`
		default:
			return nil, fmt.Errorf("unexpected D1 SQL: %s", in.SQL)
		}
	case path == "/bigquery/v2/projects/project/datasets":
		out = `{"datasets":[{"datasetReference":{"datasetId":"dataset"}}]}`
	case path == "/bigquery/v2/projects/project/datasets/dataset/tables":
		out = `{"tables":[{"tableReference":{"tableId":"inventory"},"type":"TABLE"},{"tableReference":{"tableId":"inventory_view"},"type":"VIEW"}]}`
	case strings.HasSuffix(path, "/data"):
		out = `{"rows":[{"f":[{"v":"9007199254740993"},{"v":"中文"}]},{"f":[{"v":"2"},{"v":null}]},{"f":[{"v":"3"},{"v":"third"}]}]}`
	case strings.HasSuffix(path, "/tables/inventory"):
		out = `{"type":"TABLE","schema":{"fields":[{"name":"id","type":"INTEGER","mode":"REQUIRED"},{"name":"title","type":"STRING","mode":"NULLABLE"}]}}`
	case strings.HasSuffix(path, "/tables/inventory_view"):
		out = `{"type":"VIEW","schema":{"fields":[{"name":"id","type":"INTEGER"},{"name":"title","type":"STRING"}]}}`
	case strings.HasSuffix(path, "/queries"):
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			return nil, err
		}
		if body["query"] != "SELECT * FROM `project.dataset.inventory_view` LIMIT 3 OFFSET 0" {
			return nil, fmt.Errorf("unexpected generated BigQuery query")
		}
		out = `{"jobComplete":true,"schema":{"fields":[{"name":"id","type":"INTEGER"},{"name":"title","type":"STRING"}]},"rows":[{"f":[{"v":"1"},{"v":"first"}]},{"f":[{"v":"2"},{"v":"second"}]},{"f":[{"v":"3"},{"v":"third"}]}]}`
	default:
		return nil, fmt.Errorf("unexpected cloud request %s %s", r.Method, r.URL)
	}
	return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(out)), Request: r}, nil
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
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	must(err)
	der, err := x509.MarshalPKCS8PrivateKey(key)
	must(err)
	account, _ := json.Marshal(map[string]string{"type": "service_account", "client_email": "fixture@project.iam.gserviceaccount.com", "private_key": string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})), "token_uri": "https://oauth2.googleapis.com/token"})
	service := connectors.NewWithClient(&http.Client{Transport: fixtureTransport{}, Timeout: time.Second})
	defer service.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for _, p := range []model.Connection{{Kind: "d1", Options: map[string]any{"apiToken": "fixture-only"}}, {Kind: "bigquery", Options: map[string]any{"projectId": "project", "serviceAccountJson": string(account)}}} {
		roots, err := service.Catalog(ctx, p, "")
		must(err)
		check(len(roots) == 1, "cloud namespaces missing")
		tables, err := service.Catalog(ctx, p, roots[0].ID)
		must(err)
		check(len(tables) > 0, "cloud tables missing")
		for _, table := range tables {
			schema, err := service.Schema(ctx, p, *table.Entity)
			must(err)
			check(len(schema.Fields) == 2, "cloud schema mismatch")
			page, err := service.Read(ctx, p, *table.Entity, 2, 0)
			must(err)
			check(len(page.Rows) == 2 && page.HasMore, "cloud preview pagination mismatch")
			if p.Kind == "d1" {
				check(model.Value(page.Rows[0][0]) == "9007199254740993", "D1 bigint precision lost")
				p.Options["accountId"] = "other-account"
				_, err = service.Read(ctx, p, *table.Entity, 2, 0)
				check(err != nil, "D1 account scope bypass")
			}
		}
		fmt.Println("PASS:", p.Kind, "API contract: catalog, schema, preview, pagination, null/text values")
	}
}
