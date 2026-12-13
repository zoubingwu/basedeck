package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/storage"
)

func checkDuckDB(ctx context.Context, dir string, store *storage.Store, session *mcp.ClientSession) {
	path := filepath.ToSlash(filepath.Join(dir, "sales.duckdb"))
	db, err := sql.Open("duckdb", path)
	must(err)
	_, err = db.ExecContext(ctx, `CREATE TABLE customers (id INTEGER PRIMARY KEY);
		INSERT INTO customers VALUES (12);
		CREATE TABLE orders (id INTEGER PRIMARY KEY, amount DECIMAL(30,2), customer_id INTEGER REFERENCES customers(id));
		INSERT INTO orders VALUES (1,12345678901234567890.75,12),(2,NULL,12),(3,3.25,12)`)
	must(err)
	must(db.Close())
	p := model.Connection{ID: "sales", Name: "Sales", Kind: "duckdb", Options: map[string]any{"filePath": path}}
	must(store.SaveConnection(p))
	s := connectors.New()
	defer s.Close()
	roots, err := s.OpenCatalog(ctx, p)
	must(err)
	check(len(roots) == 1 && roots[0].Label == "main", "DuckDB main schema missing")
	tables, err := s.Catalog(ctx, p, roots[0].ID)
	must(err)
	index := slices.IndexFunc(tables, func(node model.Node) bool { return node.Entity != nil && node.Entity.Name == "orders" })
	check(index >= 0, "DuckDB table missing")
	orders := *tables[index].Entity
	schema, err := s.Schema(ctx, p, orders)
	must(err)
	check(len(schema.Fields) == 3 && schema.Fields[0].PrimaryKey && len(schema.Indexes) == 1, "DuckDB primary key missing")
	check(len(schema.ForeignKeys) == 1 && schema.ForeignKeys[0].Table == "customers" && slices.Equal(schema.ForeignKeys[0].Columns, []string{"customer_id"}), "DuckDB relationship missing")
	page, err := s.Read(ctx, p, orders, 2, 0)
	must(err)
	var csv strings.Builder
	must(page.WriteCSV(&csv))
	check(page.HasMore && page.NextOffset == 2 && strings.Contains(csv.String(), "12345678901234567890.75"), "DuckDB CSV lost precision or pagination")
	query := func(statement string) *mcp.CallToolResult {
		result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "query", Arguments: map[string]any{"connectionId": p.ID, "sql": statement, "limit": 2}})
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
