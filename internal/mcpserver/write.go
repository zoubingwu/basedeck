package mcpserver

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

type insertInput struct {
	entityInput
	Values map[string]*string `json:"values" jsonschema:"Column names to text values or null. Pass numbers as strings."`
}
type deleteInput struct {
	entityInput
	Key map[string]string `json:"key" jsonschema:"All primary key columns with their exact values as strings."`
}
type updateInput struct {
	insertInput
	Key map[string]string `json:"key" jsonschema:"All primary key columns with their current values as strings."`
}
type writeResult struct {
	RowsAffected int `json:"rowsAffected"`
}

func supportsApproval(req *mcp.CallToolRequest) bool {
	caps := req.ClientCapabilities()
	if caps == nil || caps.Elicitation == nil {
		return false
	}
	return caps.Elicitation.Form != nil || caps.Elicitation.URL == nil
}

func describeConnection(p model.Connection, writes bool) connectionInfo {
	enabled := writes && connectors.SupportsRowChanges(p.Kind)
	return connectionInfo{ID: p.ID, Name: p.Label(), Kind: p.Kind, ReadOnly: !enabled, WriteRequiresApproval: enabled}
}

func writeTool(name, description string) *mcp.Tool {
	return &mcp.Tool{
		Name: name, Description: description + " Requires readOnly=false and human approval in the MCP client for each call. Use a table from browse_catalog. Do not pass secrets or retry automatically.",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: new(true)},
	}
}

func (s *server) addWriteTools(server *mcp.Server) {
	mcp.AddTool(server, writeTool("insert_row", "Insert one row with explicit column values."), func(ctx context.Context, req *mcp.CallToolRequest, in insertInput) (*mcp.CallToolResult, writeResult, error) {
		return s.write(ctx, req, in.ConnectionID, connectors.RowChange{Operation: "insert", Entity: in.Entity, Values: in.Values})
	})
	mcp.AddTool(server, writeTool("update_row", "Update one row by complete primary key."), func(ctx context.Context, req *mcp.CallToolRequest, in updateInput) (*mcp.CallToolResult, writeResult, error) {
		return s.write(ctx, req, in.ConnectionID, connectors.RowChange{Operation: "update", Entity: in.Entity, Key: in.Key, Values: in.Values})
	})
	mcp.AddTool(server, writeTool("delete_row", "Delete one row by complete primary key."), func(ctx context.Context, req *mcp.CallToolRequest, in deleteInput) (*mcp.CallToolResult, writeResult, error) {
		return s.write(ctx, req, in.ConnectionID, connectors.RowChange{Operation: "delete", Entity: in.Entity, Key: in.Key})
	})
}

type approval struct {
	digest  [32]byte
	expires time.Time
}

// One stdio process serves one client. Only opaque single-use IDs leave the process.
type approvals struct {
	mu      sync.Mutex
	pending map[string]approval
}

func (a *approvals) issue(digest [32]byte) (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	maps.DeleteFunc(a.pending, func(_ string, p approval) bool { return !now.Before(p.expires) })
	if len(a.pending) >= 32 {
		return "", errors.New("too many pending approvals")
	}
	if a.pending == nil {
		a.pending = make(map[string]approval)
	}
	id := rand.Text()
	a.pending[id] = approval{digest, now.Add(2 * time.Minute)}
	return id, nil
}

func (a *approvals) take(id string) (approval, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	p, ok := a.pending[id]
	delete(a.pending, id)
	return p, ok && time.Now().Before(p.expires)
}

func (s *server) write(ctx context.Context, req *mcp.CallToolRequest, id string, change connectors.RowChange) (*mcp.CallToolResult, writeResult, error) {
	var result writeResult
	params := req.Params
	retry := params.RequestState != "" || params.InputResponses != nil
	var pending approval
	if retry {
		var ok bool
		pending, ok = s.approvals.take(params.RequestState)
		if !ok {
			return nil, result, errors.New("missing, expired or already used write approval")
		}
		response, _ := params.InputResponses["approve"].(*mcp.ElicitResult)
		if len(params.InputResponses) != 1 || response == nil || response.Action != "accept" || response.Content["approve"] != true {
			return nil, result, errors.New("row change not approved")
		}
	}
	// The SDK re-enters the handler after elicitation for current and legacy clients.
	// Read the profile again so revocation and profile edits take effect before execution.
	p, err := s.connection(id)
	if err != nil {
		return nil, result, err
	}
	if !supportsApproval(req) {
		return nil, result, errors.New("row changes require an MCP client with form elicitation")
	}
	if err := change.Validate(p.Kind); err != nil {
		return nil, result, err
	}
	p.LastUsed = ""
	binding, err := json.Marshal([]any{p, change})
	if err != nil {
		return nil, result, err
	}
	digest := sha256.Sum256(binding)
	if !retry {
		prompt, err := approvalPrompt(p, change)
		if err != nil {
			return nil, result, err
		}
		state, err := s.approvals.issue(digest)
		if err != nil {
			return nil, result, err
		}
		return &mcp.CallToolResult{InputRequests: mcp.InputRequestMap{"approve": prompt}, RequestState: state}, result, nil
	}
	if pending.digest != digest {
		return nil, result, errors.New("connection or row change differs from the approval request")
	}
	if err := s.data.ApplyRowChange(ctx, p, change); err != nil {
		return nil, result, err
	}
	return nil, writeResult{RowsAffected: 1}, nil
}

func approvalPrompt(p model.Connection, change connectors.RowChange) (*mcp.ElicitParams, error) {
	details, err := json.MarshalIndent(struct {
		Connection string `json:"connection"`
		ID         string `json:"connectionId"`
		Kind       string `json:"database"`
		connectors.RowChange
	}{p.Label(), p.ID, p.Kind, change}, "", "  ")
	if err != nil {
		return nil, err
	}
	// Keep client-rendered Markdown and bidirectional controls out of the review data.
	data := strings.ReplaceAll(string(details), "`", `\u0060`)
	if strings.ContainsAny(data, "\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069") {
		return nil, errors.New("cannot review bidirectional formatting controls")
	}
	if len(data) > 4096 {
		return nil, errors.New("row change is too large to review (4 KiB maximum)")
	}
	message := fmt.Sprintf("Approve this %s for one row? Triggers and cascades may affect other rows. Review the data below.\n\n```json\n%s\n```", change.Operation, data)
	return &mcp.ElicitParams{
		Mode: "form", Message: message,
		RequestedSchema: json.RawMessage(`{"type":"object","properties":{"approve":{"type":"boolean","title":"Approve this change once","default":false}},"required":["approve"]}`),
	}, nil
}
