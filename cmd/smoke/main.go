// Command smoke verifies legacy migration, read-only SQLite and real MCP transport.
package main

import (
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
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

type transport struct{ token string }

func (t transport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+t.token)
	return http.DefaultTransport.RoundTrip(r)
}

func main() {
	dir, err := os.MkdirTemp("", "basedeck-native-smoke-")
	must(err)
	defer os.RemoveAll(dir)
	dbPath := filepath.Join(dir, "preview.sqlite")
	db, err := sql.Open("sqlite", dbPath)
	must(err)
	_, err = db.Exec(`CREATE TABLE inventory(id INTEGER PRIMARY KEY, title TEXT NOT NULL, details TEXT, optional TEXT); INSERT INTO inventory VALUES(1,'中文船舶','{"price":"123.45"}',NULL),(2,'second','',NULL),(3,'third','plain',NULL); CREATE VIEW inventory_view AS SELECT * FROM inventory`)
	must(err)
	must(db.Close())
	must(checkSSHUsers(dbPath))
	// Ciphertext below was generated with the old Bun/node:crypto implementation.
	legacy := map[string]any{"connections": map[string]any{"old-id": map[string]any{"name": "Migration fixture", "kind": "sqlite", "options": map[string]any{"filePath": dbPath}, "encryptedOptions": map[string]any{"password": model.Envelope{Version: 1, IV: "AwMDAwMDAwMDAwMD", Tag: "/e3334eOUsviMZz045NK3g==", Ciphertext: "SJfEcTtcNy0UbSwyhy7Sf4hfkorA"}}}}, "license": map[string]any{"licenseKey": "fixture-license", "instanceId": "existing-device", "status": "active", "updatesUntil": "2030-01-01"}, "customUnknown": map[string]any{"keep": true}}
	legacy["native"] = map[string]any{"mcpConnections": []string{"previous-selection"}}
	legacy["appearance"] = map[string]any{"mode": "dark", "baseTheme": "elegant-luxury"}
	b, err := json.MarshalIndent(legacy, "", "  ")
	must(err)
	must(os.WriteFile(filepath.Join(dir, "config.json"), b, 0600))
	keys := memorySecrets{"BaseDeck": []byte("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")}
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
	nodes, err := data.Catalog(ctx, p, "")
	must(err)
	check(len(nodes) == 1, "SQLite root missing")
	tables, err := data.Catalog(ctx, p, nodes[0].ID)
	must(err)
	check(len(tables) == 2, "table/view catalog mismatch")
	entity := model.Entity{Namespace: "main", Name: "inventory", Kind: "table"}
	schema, err := data.Schema(ctx, p, entity)
	must(err)
	check(len(schema.Fields) == 4 && schema.Fields[0].PrimaryKey, "schema fields/primary key missing")
	page, err := data.Read(ctx, p, entity, 2, 0)
	must(err)
	check(len(page.Rows) == 2 && page.HasMore && page.NextOffset == 2, "preview pagination failed")
	check(page.Rows[0][1] == "中文船舶" && page.Rows[0][3] == nil, "Unicode/NULL changed")
	page, err = data.Read(ctx, p, entity, 2, 2)
	must(err)
	check(len(page.Rows) == 1 && !page.HasMore && page.NextOffset == 3, "last-page pagination failed")
	_, err = data.Read(ctx, p, entity, 501, 0)
	check(err != nil, "row limit not enforced")
	escaped, err := data.Schema(ctx, p, model.Entity{Namespace: "main", Name: `inventory"; DROP TABLE inventory; --`})
	must(err)
	check(len(escaped.Fields) == 0, "identifier escaping failed")
	after, err := data.Schema(ctx, p, entity)
	must(err)
	check(len(after.Fields) == 4, "identifier changed the database")
	checkOversizedPreview(ctx, dbPath, data, p)
	checkCSVExport(ctx, dbPath, data, p)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	must(err)
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	token, err := store.Token(true)
	must(err)
	settings := store.Settings()
	settings.MCPEnabled = true
	settings.MCPPort = port
	must(store.SaveSettings(settings))
	server := &mcpserver.Server{Store: store, Data: data, Version: "smoke"}
	must(server.Start())
	defer server.Stop()
	endpoint := fmt.Sprintf("http://127.0.0.1:%d/mcp", port)
	resp, err := http.Get(endpoint)
	must(err)
	resp.Body.Close()
	check(resp.StatusCode == 401, "MCP accepted missing token")
	req, err := http.NewRequest("POST", endpoint, strings.NewReader("{}"))
	must(err)
	req.Header.Set("Origin", "https://attacker.example")
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err = http.DefaultClient.Do(req)
	must(err)
	resp.Body.Close()
	check(resp.StatusCode == 403, "MCP accepted foreign Origin")
	client := mcp.NewClient(&mcp.Implementation{Name: "smoke", Version: "1"}, nil)
	session, err := client.Connect(ctx, &mcp.StreamableClientTransport{Endpoint: endpoint, HTTPClient: &http.Client{Transport: transport{token: token}}}, nil)
	must(err)
	defer session.Close()
	tools, err := session.ListTools(ctx, nil)
	must(err)
	check(len(tools.Tools) == 5, "unexpected MCP tool surface")
	for _, tool := range tools.Tools {
		check(tool.Name != "execute_sql", "arbitrary SQL exposed")
	}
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
		var next model.Page
		must(json.Unmarshal(encoded, &next))
		check(next.NextOffset > offset, "MCP continuation did not advance")
		if offset < 3 {
			check(len(next.Rows) == 0 && next.Truncated && next.HasMore, "MCP oversized row was not explicitly skipped")
		} else {
			check(len(next.Rows) == 1 && next.Rows[0][0] == "4" && !next.HasMore, "MCP lost the row after oversized values")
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
	result, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "get_entity_schema", Arguments: map[string]any{"connectionId": added.ID, "entity": entity}})
	must(err)
	check(!result.IsError, "new connection missing from running MCP server")
	must(store.DeleteConnection(added.ID))
	result, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "get_entity_schema", Arguments: map[string]any{"connectionId": added.ID, "entity": entity}})
	must(err)
	check(result.IsError, "deleted connection remained accessible")
	settings.MCPEnabled = false
	must(store.SaveSettings(settings))
	result, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "list_connections", Arguments: map[string]any{}})
	check(err != nil || result.IsError, "disabled MCP allowed an existing session to list connections")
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
	fmt.Println("PASS: Bun credential migration, original config backup, legacy settings preservation, SQLite catalog/schema/preview, pagination, Unicode/NULL, CSV text round-trip, identifier quoting, MCP handshake/read/auth/Origin/revocation")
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
	page, err := data.Read(ctx, p, model.Entity{Namespace: "main", Name: "csv_values"}, 10, 0)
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
	page, err := data.Read(ctx, p, entity, 2, 0)
	must(err)
	check(len(page.Rows) == 1 && page.HasMore && page.Truncated && page.NextOffset == 1, "byte-limited page lost its first row")
	for offset := page.NextOffset; offset < 4; {
		page, err = data.Read(ctx, p, entity, 2, offset)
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
