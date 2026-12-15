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
	"unicode"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

type executeInput struct {
	ConnectionID string `json:"connectionId" jsonschema:"ID from list_connections"`
	SQL          string `json:"sql" jsonschema:"One INSERT, UPDATE or DELETE. The approved SQL is executed verbatim."`
}

type executeResult struct {
	RowsAffected int64 `json:"rowsAffected"`
}

func supportsApproval(req *mcp.CallToolRequest) bool {
	caps := req.ClientCapabilities()
	if caps == nil || caps.Elicitation == nil {
		return false
	}
	return caps.Elicitation.Form != nil || caps.Elicitation.URL == nil
}

func (s *server) describeConnection(p model.Connection, forms bool) connectionInfo {
	caps := s.data.Capabilities(p)
	caps.SQLWrite = forms && caps.SQLWrite
	return connectionInfo{ID: p.ID, Name: p.Label(), Kind: p.Kind, Capabilities: caps, SupportsExecute: caps.SQLWrite}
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

func (s *server) execute(ctx context.Context, req *mcp.CallToolRequest, in executeInput) (*mcp.CallToolResult, executeResult, error) {
	var result executeResult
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
			return nil, result, errors.New("SQL execution not approved")
		}
	}
	// The SDK re-enters the handler after elicitation for current and legacy clients.
	// Read the profile again so revocation and profile edits take effect before execution.
	p, err := s.connection(in.ConnectionID)
	if err != nil {
		return nil, result, err
	}
	if !supportsApproval(req) {
		return nil, result, errors.New("execute requires an MCP client with form elicitation")
	}
	p.LastUsed = ""
	binding, err := json.Marshal([]any{p, in.SQL})
	if err != nil {
		return nil, result, err
	}
	digest := sha256.Sum256(binding)
	if !retry {
		prompt, err := approvalPrompt(p, in.SQL)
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
		return nil, result, errors.New("connection or SQL differs from the approval request")
	}
	n, err := s.data.Execute(ctx, p, in.SQL)
	if err != nil {
		res, err := sqlFailure(err)
		return res, result, err
	}
	return nil, executeResult{RowsAffected: n}, nil
}

func approvalPrompt(p model.Connection, input string) (*mcp.ElicitParams, error) {
	if err := connectors.ValidateWrite(p.Kind, input); err != nil {
		return nil, err
	}
	// Keep the SQL literal in clients that render Markdown.
	if strings.Contains(input, "```") || strings.ContainsFunc(input, func(r rune) bool {
		return unicode.Is(unicode.Bidi_Control, r) || (unicode.IsControl(r) && r != '\n' && r != '\t' && r != '\r')
	}) {
		return nil, errors.New("SQL contains formatting controls that cannot be reviewed safely")
	}
	message := fmt.Sprintf("Execute this SQL on %q (%s, ID %q)? It may affect multiple rows.\n\n```sql\n%s\n```", p.Label(), p.Kind, p.ID, input)
	return &mcp.ElicitParams{
		Mode: "form", Message: message,
		RequestedSchema: json.RawMessage(`{"type":"object","properties":{"approve":{"type":"boolean","title":"Approve this change once","default":false}},"required":["approve"]}`),
	}, nil
}
