package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/storage"
)

func writeClient(ctx context.Context, exe, dir, version string, automatic bool) *mcp.ClientSession {
	client := mcp.NewClient(&mcp.Implementation{Name: "smoke", Version: "1"}, &mcp.ClientOptions{
		MultiRoundTrip: &mcp.MultiRoundTripOptions{Disabled: !automatic},
		ElicitationHandler: func(_ context.Context, req *mcp.ElicitRequest) (*mcp.ElicitResult, error) {
			if req.Params.Mode != "form" || !strings.Contains(req.Params.Message, "delete") {
				return nil, fmt.Errorf("unexpected legacy prompt")
			}
			return &mcp.ElicitResult{Action: "accept", Content: map[string]any{"approve": true}}, nil
		},
	})
	session, err := client.Connect(ctx, &mcp.CommandTransport{Command: exec.Command(exe, "--mcp-stdio", dir)}, &mcp.ClientSessionOptions{ProtocolVersion: version})
	must(err)
	return session
}

func checkMCPWrites(ctx context.Context, exe string, store *storage.Store, readOnly *mcp.ClientSession, entity model.Entity, path string) {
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
	for _, client := range []*mcp.ClientSession{session, readOnly} {
		info := call(client, &mcp.CallToolParams{Name: "get_connection_info", Arguments: map[string]any{"connectionId": "old-id"}})
		raw, err := json.Marshal(info.StructuredContent)
		must(err)
		var access struct{ ReadOnly, WriteRequiresApproval bool }
		must(json.Unmarshal(raw, &access))
		check(access.ReadOnly == (client == readOnly) && access.WriteRequiresApproval == (client == session), "incorrect MCP write capabilities")
	}
	const title = "O'Brien; 中文"
	values := map[string]any{"id": "4", "title": title, "optional": nil}
	args := map[string]any{"connectionId": "old-id", "entity": entity, "values": values}
	params := &mcp.CallToolParams{Name: "insert_row", Arguments: args}
	settings := store.Settings()
	setEnabled := func(enabled bool) {
		settings.MCPEnabled = enabled
		must(store.SaveSettings(settings))
	}
	check(call(readOnly, params).IsError, "client without form elicitation could write")
	request := func() string {
		out := call(session, params)
		check(out.NeedsInput() && out.RequestState != "", fmt.Sprintf("missing approval request: %v", out.Content))
		prompt := out.InputRequests["approve"].(*mcp.ElicitParams)
		check(prompt.Mode == "form" && strings.Contains(prompt.Message, "Migration fixture") &&
			strings.Contains(prompt.Message, entity.Name) && strings.Contains(prompt.Message, title), "incorrect approval details")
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
	values["title"] = "changed"
	check(reply(state, "accept", true).IsError, "approval reused with changed arguments")
	values["title"] = title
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
	out := reply(state, "accept", true)
	check(!out.IsError && !out.NeedsInput(), fmt.Sprintf("approved insert failed: %v", out.Content))
	replay := reply(state, "accept", true)
	check(replay.IsError && strings.Contains(replay.Content[0].(*mcp.TextContent).Text, "already used"), "replayed approval reached database")
	var got string
	must(db.QueryRowContext(ctx, "SELECT title FROM inventory WHERE id=4 AND optional IS NULL").Scan(&got))
	check(got == title, "incorrect inserted values")
	params.Name = "update_row"
	args["key"] = map[string]string{"id": "4"}
	args["values"] = map[string]any{"title": title + " updated"}
	check(!reply(request(), "accept", true).IsError, "approved update failed")
	must(db.QueryRowContext(ctx, "SELECT title FROM inventory WHERE id=4").Scan(&got))
	check(got == title+" updated", "update did not persist")
	params.Name = "delete_row"
	delete(args, "values")
	legacy := writeClient(ctx, exe, store.Dir, "2025-11-25", true)
	defer legacy.Close()
	args["key"] = map[string]string{"title": got}
	check(call(legacy, params).IsError, "delete accepted a non-key column")
	args["key"] = map[string]string{"id": "4"}
	check(!call(legacy, params).IsError, "legacy approved delete failed")
	must(db.QueryRowContext(ctx, "SELECT count(*) FROM inventory WHERE id=4").Scan(&n))
	check(n == 0, "approved delete did not persist")
	fmt.Println("PASS: MCP stdio row changes, approval binding, decline/cancel, replay, revocation and legacy form elicitation")
}
