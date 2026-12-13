package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

// Exercise the SQL API clients, including the real AWS request signer,
// without a cloud account or billable queries.
type warehouseTransport struct{}

func (warehouseTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	var out string
	status := http.StatusOK
	switch r.URL.Hostname() {
	case "fixture.snowflakecomputing.com":
		check(r.Header.Get("Authorization") == "Bearer test-token" && r.Header.Get("X-Snowflake-Authorization-Token-Type") == "PROGRAMMATIC_ACCESS_TOKEN", "missing Snowflake authorization")
		switch {
		case r.Method == "POST" && r.URL.Path == "/api/v2/statements":
			var input struct{ Statement, Database, Warehouse string }
			must(json.NewDecoder(r.Body).Decode(&input))
			check(input.Statement == analyticalSQL && input.Database == "SALES" && input.Warehouse == "REPORTS", "changed Snowflake SELECT or session")
			status = http.StatusAccepted
			out = `{"statementHandle":"fixture","code":"333334"}`
		case r.Method == "GET" && r.URL.Path == "/api/v2/statements/fixture":
			switch r.URL.Query().Get("partition") {
			case "0":
				out = `{"code":"090001","statementHandle":"fixture","resultSetMetaData":{"rowType":[{"name":"id"}],"partitionInfo":[{},{}]},"data":[["101"]]}`
			case "1":
				out = `{"data":[[null],["103"]]}`
			}
		}
	case "athena.us-east-1.amazonaws.com":
		check(strings.HasPrefix(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 Credential=fixture/") && r.Header.Get("X-Amz-Security-Token") == "test-session", "missing signed Athena request")
		switch r.URL.Path {
		case "/query-executions":
			var input struct{ QueryString, WorkGroup string }
			must(json.NewDecoder(r.Body).Decode(&input))
			check(input.QueryString == analyticalSQL && input.WorkGroup == "reports", "changed Athena SELECT or workgroup")
			out = `{"QueryExecutionId":"fixture"}`
		case "/query-executions/fixture":
			out = `{"QueryExecution":{"Status":{"State":"SUCCEEDED"}}}`
		case "/query-executions/fixture/results":
			token := r.URL.Query().Get("NextToken")
			if token == "" {
				out = `{"ResultSet":{"ResultSetMetadata":{"ColumnInfo":[{"Name":"id","Type":"bigint"}]},"Rows":[{"Data":[{"VarCharValue":"id"}]},{"Data":[{"VarCharValue":"101"}]}]},"NextToken":"more"}`
			} else {
				check(token == "more", "wrong Athena page token")
				out = `{"ResultSet":{"ResultSetMetadata":{"ColumnInfo":[{"Name":"id","Type":"bigint"}]},"Rows":[{"Data":[{}]},{"Data":[{"VarCharValue":"103"}]}]}}`
			}
		}
	}
	if out == "" {
		return nil, fmt.Errorf("unexpected warehouse request %s %s", r.Method, r.URL.Path)
	}
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(out)), Header: http.Header{"Content-Type": {"application/json"}}}, nil
}

func checkWarehouses(ctx context.Context) {
	s := connectors.NewWithClient(&http.Client{Transport: warehouseTransport{}})
	defer s.Close()
	for _, p := range []model.Connection{
		{Kind: "snowflake", Options: map[string]any{"host": "fixture.snowflakecomputing.com", "dbName": "SALES", "warehouse": "REPORTS", "apiToken": "test-token"}},
		{Kind: "athena", Options: map[string]any{"region": "us-east-1", "workgroup": "reports", "accessKeyId": "fixture", "secretAccessKey": "test-secret", "sessionToken": "test-session"}},
	} {
		r, err := s.Query(ctx, p, analyticalSQL, "", 2)
		must(err)
		check(len(r.Columns) == 1 && r.Columns[0] == "id" && len(r.Rows) == 2 && r.Rows[0][0] == "101" && r.Rows[1][0] == nil && r.Truncated, "incorrect warehouse pagination or null value")
		fmt.Printf("PASS: %s API contract: authentication, verbatim SQL, multipart results and truncation\n", p.Kind)
	}
}
