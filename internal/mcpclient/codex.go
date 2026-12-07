package mcpclient

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

func (c Client) installCodex(ctx context.Context, conn Connection) error {
	cmd := c.command(ctx, "app-server")
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	defer stdin.Close()
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err = cmd.Start(); err != nil {
		return fmt.Errorf("start Codex: %w", err)
	}
	defer func() {
		stdin.Close()
		cmd.Process.Kill()
		cmd.Wait()
	}()
	stop := context.AfterFunc(ctx, func() { stdout.Close() })
	defer stop()
	in, out := json.NewEncoder(stdin), json.NewDecoder(stdout)
	rpc := codexRPC{in, out}
	if err := rpc.call(1, "initialize", map[string]any{"clientInfo": map[string]string{"name": "basedeck", "version": "1"}}, nil); err != nil {
		return err
	}
	if err := in.Encode(map[string]string{"method": "initialized"}); err != nil {
		return err
	}
	var current struct {
		Layers []struct {
			Name struct {
				Type    string
				Profile *string
			}
			Version string
		}
		Config struct {
			Servers map[string]json.RawMessage `json:"mcp_servers"`
		}
	}
	if err := rpc.call(2, "config/read", map[string]any{"includeLayers": true}, &current); err != nil {
		return err
	}
	if existing, ok := current.Config.Servers["basedeck"]; ok {
		var entry struct {
			URL     string
			Headers map[string]string `json:"http_headers"`
		}
		if json.Unmarshal(existing, &entry) != nil || !strings.HasPrefix(entry.URL, "http://127.0.0.1:") || entry.Headers["Authorization"] != conn.Headers["Authorization"] {
			return errors.New("Codex already has a different basedeck entry. Rename or remove it before adding BaseDeck.")
		}
	}
	var written struct{ Status string }
	params := map[string]any{
		"keyPath": "mcp_servers.basedeck", "mergeStrategy": "upsert",
		"value": map[string]any{"url": conn.URL, "http_headers": conn.Headers},
	}
	for _, layer := range current.Layers {
		if layer.Name.Type == "user" && layer.Name.Profile == nil {
			params["expectedVersion"] = layer.Version
			break
		}
	}
	err = rpc.call(3, "config/value/write", params, &written)
	if err == nil && written.Status != "ok" {
		return errors.New("Codex saved the entry, but a higher-priority configuration overrides it.")
	}
	return err
}

type codexRPC struct {
	in  *json.Encoder
	out *json.Decoder
}

func (rpc codexRPC) call(id int, method string, params any, result any) error {
	if err := rpc.in.Encode(map[string]any{"id": id, "method": method, "params": params}); err != nil {
		return err
	}
	for {
		var reply struct {
			ID     *int
			Result json.RawMessage
			Error  json.RawMessage
		}
		if err := rpc.out.Decode(&reply); err != nil {
			return fmt.Errorf("Codex did not complete %s", method)
		}
		if reply.ID == nil || *reply.ID != id {
			continue
		}
		if len(reply.Error) > 0 {
			return fmt.Errorf("Codex rejected %s. Check the user configuration and retry.", method)
		}
		if result == nil {
			return nil
		}
		return json.Unmarshal(reply.Result, result)
	}
}
