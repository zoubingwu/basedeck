package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zoubingwu/basedeck/internal/storage"
)

func writeClient(ctx context.Context, exe, dir, version string, automatic bool) *mcp.ClientSession {
	client := mcp.NewClient(&mcp.Implementation{Name: "smoke", Version: "1"}, &mcp.ClientOptions{
		MultiRoundTrip: &mcp.MultiRoundTripOptions{Disabled: !automatic},
		ElicitationHandler: func(_ context.Context, req *mcp.ElicitRequest) (*mcp.ElicitResult, error) {
			if req.Params.Mode != "form" || !strings.Contains(req.Params.Message, "DELETE FROM inventory") {
				return nil, fmt.Errorf("unexpected legacy prompt")
			}
			return &mcp.ElicitResult{Action: "accept", Content: map[string]any{"approve": true}}, nil
		},
	})
	session, err := client.Connect(ctx, &mcp.CommandTransport{Command: exec.Command(exe, "--mcp-stdio", dir)}, &mcp.ClientSessionOptions{ProtocolVersion: version})
	must(err)
	return session
}

func checkExecute(ctx context.Context, exe string, store *storage.Store, noForms *mcp.ClientSession, path string) {
	db, err := sql.Open("sqlite", path)
	must(err)
	defer db.Close()
	session := writeClient(ctx, exe, store.Dir, "", false)
	defer session.Close()
	call := func(session *mcp.ClientSession, params *mcp.CallToolParams) *mcp.CallToolResult {
		out, err := session.CallTool(ctx, params)
		must(err)
		return out
	}
	for _, client := range []*mcp.ClientSession{session, noForms} {
		info := call(client, &mcp.CallToolParams{Name: "get_connection_info", Arguments: map[string]any{"connectionId": "old-id"}})
		raw, err := json.Marshal(info.StructuredContent)
		must(err)
		var access struct {
			BrowseMode   string
			Guidance     string
			Capabilities struct{ Browse, Inspect, Read, ExactLookup, SQLQuery, SQLWrite bool }
		}
		must(json.Unmarshal(raw, &access))
		caps := access.Capabilities
		check(access.BrowseMode == "relational" && !caps.ExactLookup, "incorrect relational capabilities")
		check(caps.Browse && caps.Inspect && caps.Read && caps.SQLQuery, "missing MCP read capabilities")
		check(access.Guidance != "" && caps.SQLWrite == (client == session), "incorrect MCP write capabilities")
	}
	const insert = "INSERT INTO inventory (id, title) VALUES (4, 'O''Brien; 中文'), (5, 'second');"
	args := map[string]string{"connectionId": "old-id", "sql": insert}
	params := &mcp.CallToolParams{Name: "execute_sql", Arguments: args}
	for _, invalid := range []string{
		"SELECT 1", "DROP TABLE inventory", "BEGIN", "DELETE FROM inventory; SELECT 1",
		"UPDATE inventory SET title = ?", "DELETE FROM inventory RETURNING id", "DELETE FROM inventory -- comment",
	} {
		args["sql"] = invalid
		check(call(session, params).IsError, "invalid execute_sql statement reached approval: "+invalid)
	}
	args["sql"] = insert
	settings := store.Settings()
	setEnabled := func(enabled bool) {
		settings.MCPEnabled = enabled
		must(store.SaveSettings(settings))
	}
	check(call(noForms, params).IsError, "client without form elicitation could write")
	request := func() string {
		out := call(session, params)
		check(out.NeedsInput() && out.RequestState != "", fmt.Sprintf("missing approval request: %v", out.Content))
		prompt := out.InputRequests["approve"].(*mcp.ElicitParams)
		check(prompt.Mode == "form" && strings.Contains(prompt.Message, "Migration fixture") &&
			strings.Contains(prompt.Message, args["sql"]), "incorrect approval details")
		check(!strings.Contains(prompt.Message, "migration-only-secret") && !strings.Contains(prompt.Message, path), "approval exposed connection options")
		return out.RequestState
	}
	reply := func(state, action string, approve bool) *mcp.CallToolResult {
		retry := *params
		retry.RequestState = state
		retry.InputResponses = mcp.InputResponseMap{"approve": &mcp.ElicitResult{Action: action, Content: map[string]any{"approve": approve}}}
		return call(session, &retry)
	}
	check(reply("", "accept", true).IsError, "unsolicited approval accepted")
	check(reply(request(), "decline", true).IsError, "declined write accepted")
	check(reply(request(), "cancel", true).IsError, "cancelled write accepted")
	check(reply(request(), "accept", false).IsError, "unchecked write accepted")
	state := request()
	args["sql"] = "DELETE FROM inventory"
	check(reply(state, "accept", true).IsError, "approval reused with changed arguments")
	args["sql"] = insert
	state = request()
	profile, err := store.Connection("old-id")
	must(err)
	name := profile.Name
	profile.Name = "Changed fixture"
	must(store.SaveConnection(profile))
	check(reply(state, "accept", true).IsError, "approval reused with changed profile")
	profile.Name = name
	must(store.SaveConnection(profile))
	state = request()
	setEnabled(false)
	check(reply(state, "accept", true).IsError, "revoked write accepted")
	setEnabled(true)
	state = request()
	var n int
	must(db.QueryRowContext(ctx, "SELECT count(*) FROM inventory").Scan(&n))
	check(n == 3, "data changed before approval")
	checkRows := func(out *mcp.CallToolResult, want int) {
		check(!out.IsError && !out.NeedsInput(), fmt.Sprintf("approved SQL failed: %v", out.Content))
		raw, err := json.Marshal(out.StructuredContent)
		must(err)
		var result struct{ RowsAffected *int }
		must(json.Unmarshal(raw, &result))
		check(result.RowsAffected != nil && *result.RowsAffected == want, "unexpected rowsAffected")
	}
	checkRows(reply(state, "accept", true), 2)
	replay := reply(state, "accept", true)
	check(replay.IsError && strings.Contains(replay.Content[0].(*mcp.TextContent).Text, "already used"), "replayed approval reached database")
	var title string
	must(db.QueryRowContext(ctx, "SELECT title FROM inventory WHERE id=4 AND optional IS NULL").Scan(&title))
	check(title == "O'Brien; 中文", "SQL literal changed")
	duplicate := reply(request(), "accept", true)
	check(duplicate.IsError && len(duplicate.Content) == 2, "missing native execution error")
	args["sql"] = "UPDATE inventory SET title = upper(title) WHERE id IN (4, 5)"
	checkRows(reply(request(), "accept", true), 2)
	must(db.QueryRowContext(ctx, "SELECT title FROM inventory WHERE id=4").Scan(&title))
	check(title == "O'BRIEN; 中文", "update did not persist")
	args["sql"] = "UPDATE inventory SET optional = NULL WHERE id=42"
	checkRows(reply(request(), "accept", true), 0)
	legacy := writeClient(ctx, exe, store.Dir, "2025-11-25", true)
	defer legacy.Close()
	args["sql"] = "DELETE FROM inventory WHERE id >= 4"
	checkRows(call(legacy, params), 2)
	must(db.QueryRowContext(ctx, "SELECT count(*) FROM inventory").Scan(&n))
	check(n == 3, "approved delete did not persist")
	fmt.Println("PASS: MCP execute_sql, multi-row DML, approval binding, decline/cancel, replay, revocation and legacy form elicitation")
}
