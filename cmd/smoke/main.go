// Command smoke verifies legacy migration, SQLite and real MCP transport.
package main

import (
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/mcpserver"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/storage"
)

type memorySecrets map[string][]byte

func (m memorySecrets) Get(account string) ([]byte, error) {
	if b, ok := m[account]; ok {
		return b, nil
	}
	return nil, mygo.ErrSecretNotFound
}
func (m memorySecrets) Set(account string, b []byte) error {
	m[account] = append([]byte(nil), b...)
	return nil
}
func must(err error) {
	if err != nil {
		panic(err)
	}
}
func check(ok bool, message string) {
	if !ok {
		panic(message)
	}
}

func main() {
	keys := memorySecrets{"BaseDeck": []byte("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")}
	if len(os.Args) == 3 && os.Args[1] == "--mcp-stdio" {
		store, err := storage.OpenWithSecrets(os.Args[2], keys)
		must(err)
		must(mcpserver.RunStdio(context.Background(), store, "smoke"))
		return
	}
	dir, err := os.MkdirTemp("", "basedeck-native-smoke-")
	must(err)
	defer os.RemoveAll(dir)
	dbPath := filepath.Join(dir, "preview.sqlite")
	db, err := sql.Open("sqlite", dbPath)
	must(err)
	_, err = db.Exec(`CREATE TABLE inventory(id INTEGER PRIMARY KEY, title TEXT NOT NULL, details TEXT, optional TEXT); INSERT INTO inventory VALUES(1,'中文船舶','{"price":"123.45"}',NULL),(2,'second','',NULL),(3,'third','plain',NULL); CREATE VIEW inventory_view AS SELECT * FROM inventory`)
	must(err)
	const invalidSQL = "SELECT missing_column FROM inventory"
	nativeErr := db.QueryRow(invalidSQL).Scan(new(string))
	check(nativeErr != nil, "SQLite fixture unexpectedly accepted a missing column")
	must(db.Close())
	must(checkSSHUsers(dbPath))
	for _, stage := range []string{"login", "TLS", "rows", "bytes"} {
		checkVertica(dbPath, stage)
	}
	fmt.Println("PASS: Vertica login cancellation, independent SQLite access, TLS deadline and bounded reads")
	// Ciphertext below was generated with the old Bun/node:crypto implementation.
	legacy := map[string]any{"connections": map[string]any{"old-id": map[string]any{"name": "Migration fixture", "kind": "sqlite", "options": map[string]any{"filePath": dbPath}, "encryptedOptions": map[string]any{"password": model.Envelope{Version: 1, IV: "AwMDAwMDAwMDAwMD", Tag: "/e3334eOUsviMZz045NK3g==", Ciphertext: "SJfEcTtcNy0UbSwyhy7Sf4hfkorA"}}}}, "license": map[string]any{"licenseKey": "fixture-license", "instanceId": "existing-device", "status": "active", "updatesUntil": "2030-01-01"}, "customUnknown": map[string]any{"keep": true}}
	legacy["native"] = map[string]any{"mcpConnections": []string{"previous-selection"}}
	legacy["appearance"] = map[string]any{"mode": "dark", "baseTheme": "elegant-luxury"}
	b, err := json.MarshalIndent(legacy, "", "  ")
	must(err)
	must(os.WriteFile(filepath.Join(dir, "config.json"), b, 0600))
	store, err := storage.OpenWithSecrets(dir, keys)
	must(err)
	check(store.Settings().Appearance == "Dark", "existing dark appearance was not preserved")
	p, err := store.Connection("old-id")
	must(err)
	check(p.String("password") == "migration-only-secret", "Bun ciphertext did not decrypt")
	data := connectors.New()
	defer data.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	nodesPage, err := data.Browse(ctx, p, connectors.CatalogRequest{})
	must(err)
	nodes := nodesPage.Items
	check(len(nodes) == 1, "SQLite root missing")
	tablesPage, err := data.Browse(ctx, p, connectors.CatalogRequest{Parent: nodes[0].ID})
	must(err)
	tables := tablesPage.Items
	check(len(tables) == 2, "table/view catalog mismatch")
	entity := model.Entity{Namespace: "main", Name: "inventory", Kind: "table"}
	schema, err := data.Inspect(ctx, p, entity)
	must(err)
	check(len(schema.Fields) == 4 && schema.Fields[0].PrimaryKey, "schema fields/primary key missing")
	page, err := data.Read(ctx, p, connectors.ReadRequest{Entity: entity, Limit: 2})
	must(err)
	check(len(page.Rows) == 2 && page.HasMore && page.NextOffset == 2, "preview pagination failed")
	check(page.Rows[0][1] == "中文船舶" && page.Rows[0][3] == nil, "Unicode/NULL changed")
	page, err = data.Read(ctx, p, connectors.ReadRequest{Entity: entity, Limit: 2, Position: model.Position{Offset: 2}})
	must(err)
	check(len(page.Rows) == 1 && !page.HasMore && page.NextOffset == 3, "last-page pagination failed")
	_, err = data.Read(ctx, p, connectors.ReadRequest{Entity: entity, Limit: 501})
	check(err != nil, "row limit not enforced")
	escaped, err := data.Inspect(ctx, p, model.Entity{Namespace: "main", Name: `inventory"; DROP TABLE inventory; --`})
	must(err)
	check(len(escaped.Fields) == 0, "identifier escaping failed")
	after, err := data.Inspect(ctx, p, entity)
	must(err)
	check(len(after.Fields) == 4, "identifier changed the database")
	checkOversizedPreview(ctx, dbPath, data, p)
	checkCSVExport(ctx, dbPath, data, p)
	settings := store.Settings()
	settings.MCPEnabled = true
	must(store.SaveSettings(settings))
	exe, err := os.Executable()
	must(err)
	client := mcp.NewClient(&mcp.Implementation{Name: "smoke", Version: "1"}, nil)
	session, err := client.Connect(ctx, &mcp.CommandTransport{Command: exec.Command(exe, "--mcp-stdio", dir)}, nil)
	must(err)
	defer session.Close()
	tools, err := session.ListTools(ctx, nil)
	must(err)
	var names []string
	for _, tool := range tools.Tools {
		check(tool.Title != "" && tool.Description != "", "missing MCP tool metadata")
		a := tool.Annotations
		external := tool.Name != "list_connections" && tool.Name != "get_connection_info"
		check(a != nil && a.OpenWorldHint != nil && *a.OpenWorldHint == external, "incorrect open world annotation")
		switch tool.Name {
		case "execute_sql":
			check(a != nil && !a.ReadOnlyHint && !a.IdempotentHint && a.DestructiveHint != nil && *a.DestructiveHint, "unsafe write tool annotations")
		default:
			check(a != nil && a.ReadOnlyHint, "missing tool safety annotation")
		}
		names = append(names, tool.Name)
	}
	slices.Sort(names)
	check(slices.Equal(names, []string{"browse_catalog", "execute_sql", "get_connection_info", "inspect_entity", "list_connections", "query_sql", "read_entity"}), "unexpected MCP tool surface")
	unsupported, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "browse_catalog", Arguments: map[string]any{"connectionId": "old-id", "parent": nodes[0].ID, "exactName": "inventory"}})
	must(err)
	check(unsupported.IsError, "SQL catalog silently ignored exact lookup")
	checkCatalogPages(ctx, session, dbPath, nodes[0].ID, entity)
	analytical := func(query string, limit int) *mcp.CallToolResult {
		out, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "query_sql", Arguments: map[string]any{"connectionId": "old-id", "sql": query, "limit": limit}})
		must(err)
		return out
	}
	failed := analytical(invalidSQL, 1)
	check(failed.IsError && failed.StructuredContent == nil && len(failed.Content) == 2, "missing SQLite MCP error")
	check(failed.Content[0].(*mcp.TextContent).Text == nativeErr.Error(), "MCP changed the SQLite error text")
	check(failed.Content[1].(*mcp.TextContent).Text == `{"code":1}`, "missing SQLite error code")
	joined := analytical("WITH pairs AS (SELECT a.id, b.title FROM inventory a JOIN inventory_view b ON b.id = a.id) SELECT title, COUNT(*) AS total, ROW_NUMBER() OVER (ORDER BY title) AS position FROM pairs GROUP BY title ORDER BY title", 2)
	check(!joined.IsError, fmt.Sprintf("analytical join failed: %v", joined.Content))
	var preview connectors.QueryResult
	encoded, err := json.Marshal(joined.StructuredContent)
	must(err)
	must(json.Unmarshal(encoded, &preview))
	check(len(preview.Rows) == 2 && preview.Truncated && preview.Rows[0][0] == "second" && preview.Rows[0][1] == "1", "incorrect analytical result")
	literal := analytical("SELECT 'it''s fine';", 1)
	check(!literal.IsError, "literal query failed")
	encoded, err = json.Marshal(literal.StructuredContent)
	must(err)
	must(json.Unmarshal(encoded, &preview))
	check(slices.Equal(preview.Columns, []string{"'it''s fine'"}) && preview.Rows[0][0] == "it's fine", "SQL expression label or value was changed")
	subquery := analytical("SELECT title FROM inventory WHERE id IN (SELECT id FROM inventory_view) AND id = (SELECT MIN(id) FROM inventory)", 1)
	check(!subquery.IsError, fmt.Sprintf("analytical subquery failed: %v", subquery.Content))
	check(analytical("WITH seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<3) SELECT n FROM seq", 1).IsError, "MCP accepted a recursive CTE")
	oversized := analytical("SELECT payload FROM oversized WHERE id = 2", 1)
	check(!oversized.IsError, "oversized query failed")
	encoded, err = json.Marshal(oversized.StructuredContent)
	must(err)
	must(json.Unmarshal(encoded, &preview))
	check(len(encoded) <= connectors.MaxBytes && len(preview.Rows) == 0 && preview.Truncated, "analytical byte cap failed")
	check(analytical("DELETE FROM inventory WHERE 1 = 0", 1).IsError, "MCP accepted a write statement")
	check(analytical("SELECT 1; SELECT 2", 1).IsError, "MCP accepted multiple statements")
	check(analytical("SELECT custom_report()", 1).IsError, "MCP accepted an unapproved function")
	result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "read_entity", Arguments: map[string]any{"connectionId": "old-id", "entity": entity, "limit": 2}})
	must(err)
	check(!result.IsError, "MCP read failed")
	for offset := 1; offset < 4; {
		result, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "read_entity", Arguments: map[string]any{
			"connectionId": "old-id", "entity": model.Entity{Namespace: "main", Name: "oversized"}, "limit": 2, "offset": offset,
		}})
		must(err)
		check(!result.IsError, "MCP oversized preview failed")
		encoded, err := json.Marshal(result.StructuredContent)
		must(err)
		var next struct {
			Relational         struct{ Rows [][]any }
			NextOffset         int
			Truncated, HasMore bool
		}
		must(json.Unmarshal(encoded, &next))
		check(next.NextOffset > offset, "MCP continuation did not advance")
		if offset < 3 {
			check(len(next.Relational.Rows) == 0 && next.Truncated && next.HasMore, "MCP oversized row was not explicitly skipped")
		} else {
			check(len(next.Relational.Rows) == 1 && next.Relational.Rows[0][0] == "4" && !next.HasMore, "MCP lost the row after oversized values")
		}
		offset = next.NextOffset
	}
	added := model.Connection{ID: "new-id", Name: "New fixture", Kind: "sqlite", Options: map[string]any{"filePath": dbPath}}
	must(store.SaveConnection(added))
	list, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "list_connections", Arguments: map[string]any{}})
	must(err)
	listed, err := json.Marshal(list.StructuredContent)
	must(err)
	check(!list.IsError && strings.Contains(string(listed), `"id":"old-id"`) && strings.Contains(string(listed), `"id":"new-id"`), "MCP did not list all saved connections")
	result, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "inspect_entity", Arguments: map[string]any{"connectionId": added.ID, "entity": entity}})
	must(err)
	check(!result.IsError, "new connection missing from running MCP server")
	must(store.DeleteConnection(added.ID))
	result, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "inspect_entity", Arguments: map[string]any{"connectionId": added.ID, "entity": entity}})
	must(err)
	check(result.IsError, "deleted connection remained accessible")
	checkProviderSecrets(ctx, dir, store, session)
	checkOptionalClients(ctx, store, session)
	checkDuckDB(ctx, dir, store, session)
	checkExecute(ctx, exe, store, session, dbPath)
	settings.MCPEnabled = false
	must(store.SaveSettings(settings))
	result, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "list_connections", Arguments: map[string]any{}})
	must(err)
	check(result.IsError, "disabled MCP allowed an existing session to list connections")
	result, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "read_entity", Arguments: map[string]any{"connectionId": "old-id", "entity": entity}})
	must(err)
	check(result.IsError, "disabled MCP allowed an existing session to read rows")
	check(analytical("SELECT id FROM inventory", 1).IsError, "disabled MCP allowed analytical SQL")
	check(store.JSON("customUnknown")["keep"] == true, "unknown configuration lost")
	check(store.JSON("license")["instanceId"] == "existing-device", "license activation lost")
	backups, err := filepath.Glob(filepath.Join(dir, "config.json.pre-native-*"))
	must(err)
	check(len(backups) == 1, "migration backup missing")
	backup, err := os.ReadFile(backups[0])
	must(err)
	check(string(backup) == string(b), "backup differs from original")
	reopened, err := storage.OpenWithSecrets(dir, keys)
	must(err)
	must(reopened.SaveJSON("another", true))
	backups, _ = filepath.Glob(filepath.Join(dir, "config.json.pre-native-*"))
	check(len(backups) == 1, "migration repeated on next launch")
	missing, err := storage.OpenWithSecrets(dir, memorySecrets{})
	must(err)
	_, err = missing.Connection("old-id")
	check(err != nil && !errors.Is(err, mygo.ErrSecretNotFound), "missing legacy key replaced")
	fmt.Println("PASS: Bun credential migration, original config backup, legacy settings preservation, SQLite catalog/schema/preview, pagination, Unicode/NULL, CSV text round-trip, identifier quoting, MCP stdio handshake/read/analytical queries/limits/revocation")
}

func checkCSVExport(ctx context.Context, path string, data *connectors.Service, p model.Connection) {
	db, err := sql.Open("sqlite", path)
	must(err)
	defer db.Close()
	_, err = db.Exec(`CREATE TABLE csv_values(id INTEGER PRIMARY KEY, value TEXT, optional TEXT)`)
	must(err)
	values := []string{"", `""`, "NULL", "comma,\"quote\"\n中文"}
	for i, value := range values {
		_, err = db.Exec("INSERT INTO csv_values VALUES(?,?,NULL)", i+1, value)
		must(err)
	}
	page, err := data.Read(ctx, p, connectors.ReadRequest{Entity: model.Entity{Namespace: "main", Name: "csv_values"}, Limit: 10})
	must(err)
	var out strings.Builder
	must(page.WriteCSV(&out))
	records, err := csv.NewReader(strings.NewReader(out.String())).ReadAll()
	must(err)
	check(len(records) == len(values)+1 && strings.Join(records[0], ",") == "id,value,optional", "CSV header or row count changed")
	for i, value := range values {
		check(records[i+1][0] == fmt.Sprint(i+1), "CSV row identity changed")
		check(records[i+1][1] == value, fmt.Sprintf("CSV changed SQLite text at row %d: got %q, want %q", i+1, records[i+1][1], value))
		check(records[i+1][2] == "NULL", "CSV NULL marker changed")
	}
}

func checkOversizedPreview(ctx context.Context, path string, data *connectors.Service, p model.Connection) {
	db, err := sql.Open("sqlite", path)
	must(err)
	defer db.Close()
	_, err = db.Exec(`CREATE TABLE oversized(id INTEGER PRIMARY KEY, payload BLOB);
		INSERT INTO oversized VALUES(1,'before'),(2,zeroblob(2097152)),(4,'after')`)
	must(err)
	_, err = db.Exec("INSERT INTO oversized VALUES(3,?)", strings.Repeat("界\"\\\n", connectors.MaxBytes/6))
	must(err)
	entity := model.Entity{Namespace: "main", Name: "oversized", Kind: "table"}
	page, err := data.Read(ctx, p, connectors.ReadRequest{Entity: entity, Limit: 2})
	must(err)
	check(len(page.Rows) == 1 && page.HasMore && page.Truncated && page.NextOffset == 1, "byte-limited page lost its first row")
	for offset := page.NextOffset; offset < 4; {
		page, err = data.Read(ctx, p, connectors.ReadRequest{Entity: entity, Limit: 2, Position: model.Position{Offset: offset}})
		must(err)
		check(page.NextOffset > offset, "oversized row traps pagination on an empty page")
		encoded, err := json.Marshal(page.Rows)
		must(err)
		check(len(encoded) <= connectors.MaxBytes, "preview exceeded the byte limit")
		if offset < 3 {
			check(page.Truncated && page.HasMore && len(page.Rows) == 0, "oversized row not reported as skipped")
		} else {
			check(len(page.Rows) == 1 && page.Rows[0][0] == "4" && !page.HasMore, "row after oversized BLOB/text is inaccessible")
		}
		offset = page.NextOffset
	}
}

func checkProviderSecrets(ctx context.Context, dir string, store *storage.Store, session *mcp.ClientSession) {
	p := model.Connection{ID: "reports", Name: "Reports", Kind: "athena", Options: map[string]any{
		"accessKeyId": "test-only-id", "secretAccessKey": "test-only-key", "sessionToken": "test-only-session",
	}}
	must(store.SaveConnection(p))
	raw, err := os.ReadFile(filepath.Join(dir, "config.json"))
	must(err)
	check(!strings.Contains(string(raw), "test-only-"), "Athena credentials stored in plaintext")
	list, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "list_connections", Arguments: map[string]any{}})
	must(err)
	data, err := json.Marshal(list.StructuredContent)
	must(err)
	check(!list.IsError && strings.Contains(string(data), "reports") && !strings.Contains(string(data), "test-only-"), "MCP exposed Athena credentials")
	p.Options = map[string]any{"region": "us-east-1"}
	must(store.SaveConnection(p))
	saved, err := store.Connection(p.ID)
	must(err)
	check(saved.String("accessKeyId") == "test-only-id" && saved.String("secretAccessKey") == "test-only-key" && saved.String("sessionToken") == "test-only-session", "provider edit lost credentials")
	p.Kind = "snowflake"
	p.Options = map[string]any{"apiToken": "test-only-token"}
	must(store.SaveConnection(p))
	p.Kind = "libsql"
	p.Options = map[string]any{}
	must(store.SaveConnection(p))
	saved, err = store.Connection(p.ID)
	must(err)
	check(len(saved.EncryptedOptions) == 0 && saved.String("apiToken") == "", "token crossed connection types")
	must(store.DeleteConnection(p.ID))
	fmt.Println("PASS: encrypted warehouse credentials, MCP redaction and token isolation across provider changes")
}

func checkCatalogPages(ctx context.Context, session *mcp.ClientSession, path, parent string, entity model.Entity) {
	db, err := sql.Open("sqlite", path)
	must(err)
	defer db.Close()
	tx, err := db.BeginTx(ctx, nil)
	must(err)
	defer tx.Rollback()
	for i := 0; i <= connectors.CatalogSize; i++ {
		_, err = tx.ExecContext(ctx, fmt.Sprintf("CREATE VIEW catalog_%03d AS SELECT id FROM inventory", i))
		must(err)
	}
	must(tx.Commit())
	call := func(name string, args map[string]any) *mcp.CallToolResult {
		args["connectionId"] = "old-id"
		out, err := session.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: args})
		must(err)
		return out
	}
	schema := call("inspect_entity", map[string]any{"entity": entity})
	raw, err := json.Marshal(schema.StructuredContent)
	must(err)
	var metadata struct {
		BrowseMode string
		Relational model.Schema
	}
	must(json.Unmarshal(raw, &metadata))
	check(!schema.IsError && metadata.BrowseMode == "relational" && len(metadata.Relational.Fields) == 4, "missing MCP schema fields")
	for _, offset := range []int{0, connectors.CatalogSize} {
		out := call("browse_catalog", map[string]any{"parent": parent, "search": "catalog_", "offset": offset})
		check(!out.IsError, "catalog page failed")
		var page connectors.CatalogPage
		raw, err := json.Marshal(out.StructuredContent)
		must(err)
		must(json.Unmarshal(raw, &page))
		end := min(offset+connectors.CatalogSize, connectors.CatalogSize+1)
		check(page.HasMore == (offset == 0) && page.NextOffset == end && page.NextCursor == "", "incorrect MCP catalog continuation")
		check(len(page.Items) == end-offset && page.Items[0].Label == fmt.Sprintf("catalog_%03d", offset), "incorrect MCP catalog window")
	}
	for _, name := range []string{"browse_catalog", "read_entity"} {
		args := map[string]any{"cursor": "opaque"}
		if name == "read_entity" {
			args["entity"] = entity
		}
		check(call(name, args).IsError, "SQL accepted a cursor")
		args["offset"] = 1
		check(call(name, args).IsError, "mixed pagination accepted")
	}
	fmt.Println("PASS: MCP relational metadata, catalog search across two pages and SQL cursor rejection")
}
