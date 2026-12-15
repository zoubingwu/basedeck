package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/storage"
)

func checkOptionalClients(ctx context.Context, store *storage.Store, session *mcp.ClientSession) {
	types := connectors.ConnectionTypes(ctx, "")
	count := len(model.Databases) - 2
	for _, kind := range []string{"duckdb", "oracle"} {
		db := model.Database(kind)
		clientErr := connectors.ClientError(ctx, kind)
		if clientErr == nil {
			count++
			check(slices.Contains(types, db), kind+" missing with client installed")
			continue
		}
		check(!slices.Contains(types, db), kind+" offered without a client")
		check(slices.Contains(connectors.ConnectionTypes(ctx, kind), db), kind+" saved type is no longer editable")
		p := model.Connection{ID: "saved-" + kind, Name: db.Label, Kind: kind, Options: map[string]any{}}
		must(store.SaveConnection(p))
		args := map[string]any{"connectionId": p.ID}
		info, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "get_connection_info", Arguments: args})
		must(err)
		check(!info.IsError, "MCP lost a saved "+kind+" connection")
		res, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "browse_catalog", Arguments: args})
		must(err)
		check(res.IsError && strings.Contains(res.Content[0].(*mcp.TextContent).Text, clientErr.Error()), "missing "+kind+" client guidance")
		must(store.DeleteConnection(p.ID))
	}
	check(len(types) == count, "unexpected number of available connection types")
	fmt.Printf("PASS: %d available connection types and saved profiles\n", count)
}

func checkDuckDB(ctx context.Context, dir string, store *storage.Store, session *mcp.ClientSession) {
	bin := os.Getenv("BASEDECK_SMOKE_DUCKDB_CLI")
	if bin == "" {
		return
	}
	path := filepath.Join(dir, "sales.duckdb")
	cmd := exec.CommandContext(ctx, bin, "-batch", "-bail", "-init", os.DevNull, "-json", path)
	cmd.Stdin = strings.NewReader(`CREATE VIEW client_settings AS SELECT
		current_setting('access_mode') AS mode, current_setting('enable_external_access') AS external_access;
		CREATE TABLE customers (id INTEGER PRIMARY KEY);
		INSERT INTO customers VALUES (12);
		CREATE TABLE orders (id INTEGER PRIMARY KEY, amount DECIMAL(30,2), customer_id INTEGER REFERENCES customers(id));
		INSERT INTO orders VALUES (1,12345678901234567890.75,12),(2,NULL,12),(3,3.25,12)`)
	cmd.Stderr = os.Stderr
	must(cmd.Run())
	p := model.Connection{ID: "sales", Name: "Sales", Kind: "duckdb", Options: map[string]any{"filePath": path}}
	must(store.SaveConnection(p))
	s := connectors.New()
	defer s.Close()
	roots, err := s.OpenCatalog(ctx, p)
	must(err)
	check(len(roots.Items) == 1 && roots.Items[0].Label == "main", "DuckDB main schema missing")
	tablesPage, err := s.Browse(ctx, p, connectors.CatalogRequest{Parent: roots.Items[0].ID})
	must(err)
	tables := tablesPage.Items
	index := slices.IndexFunc(tables, func(node model.Node) bool { return node.Entity != nil && node.Entity.Name == "orders" })
	check(index >= 0, "DuckDB table missing")
	orders := *tables[index].Entity
	schema, err := s.Inspect(ctx, p, orders)
	must(err)
	check(len(schema.Fields) == 3 && schema.Fields[0].PrimaryKey && len(schema.Indexes) == 1, "DuckDB primary key missing")
	check(len(schema.ForeignKeys) == 1 && schema.ForeignKeys[0].Table == "customers" && slices.Equal(schema.ForeignKeys[0].Columns, []string{"customer_id"}), "DuckDB relationship missing")
	page, err := s.Read(ctx, p, connectors.ReadRequest{Entity: orders, Limit: 2})
	must(err)
	var csv strings.Builder
	must(page.WriteCSV(&csv))
	check(page.HasMore && page.NextOffset == 2 && strings.Contains(csv.String(), "12345678901234567890.75"), "DuckDB CSV lost precision or pagination")
	page, err = s.Read(ctx, p, connectors.ReadRequest{Entity: orders, Limit: 2, Position: model.Position{Offset: page.NextOffset}})
	must(err)
	check(!page.HasMore && len(page.Rows) == 1 && page.NextOffset == 3, "DuckDB last page missing")
	settings, err := s.Query(ctx, p, "SELECT * FROM main.client_settings", "", 1)
	must(err)
	check(len(settings.Rows) == 1 && settings.Rows[0][0] == "read_only" && fmt.Sprint(settings.Rows[0][1]) == "false", "DuckDB file or external access is writable")
	empty, err := s.Query(ctx, p, "SELECT id, id FROM main.orders WHERE id = 0", "", 2)
	must(err)
	check(len(empty.Rows) == 0 && slices.Equal(empty.Columns, []string{"id", "id"}), "DuckDB lost empty result columns")
	query := func(statement string) *mcp.CallToolResult {
		result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "query_sql", Arguments: map[string]any{"connectionId": p.ID, "sql": statement, "limit": 2}})
		must(err)
		return result
	}
	result := query("SELECT amount FROM main.orders ORDER BY id")
	encoded, err := json.Marshal(result.StructuredContent)
	must(err)
	var data connectors.QueryResult
	must(json.Unmarshal(encoded, &data))
	check(!result.IsError && data.Truncated && len(data.Rows) == 2 && data.Rows[0][0] == "12345678901234567890.75" && data.Rows[1][0] == nil, "DuckDB query lost precision, NULL or limit")
	check(query("DELETE FROM orders").IsError && !connectors.SupportsExecute(p.Kind), "DuckDB writes enabled")
	must(store.DeleteConnection(p.ID))
	fmt.Println("PASS: DuckDB file, keys, preview, CSV precision and read-only MCP query")
}
