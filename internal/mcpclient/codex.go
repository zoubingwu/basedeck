package mcpclient

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

func (c Client) withCodex(ctx context.Context, action func(codexRPC) error) error {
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
	return action(rpc)
}

func (c Client) codexRegistration(conn Connection, op registrationOp) (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	var added bool
	err := c.withCodex(ctx, func(rpc codexRPC) error {
		type config struct {
			Servers map[string]json.RawMessage `json:"mcp_servers"`
		}
		var current struct {
			Config config
			Layers []struct {
				Name struct {
					Type    string
					Profile *string
				}
				Config  config
				Version string
			}
		}
		if err := rpc.call(2, "config/read", map[string]any{"includeLayers": true}, &current); err != nil {
			return err
		}
		var version string
		var entry json.RawMessage
		for _, layer := range current.Layers {
			if layer.Name.Type == "user" && layer.Name.Profile == nil {
				version = layer.Version
				entry = layer.Config.Servers["basedeck"]
				break
			}
		}
		if inherited := current.Config.Servers["basedeck"]; inherited != nil && entry == nil {
			return errors.New("Codex configures basedeck outside the user configuration.")
		}
		var err error
		added, err = c.matchesEndpoint(entry, conn.URL)
		if err != nil || op == inspectRegistration || (op == removeRegistration && !added) {
			return err
		}
		params := map[string]any{"keyPath": "mcp_servers.basedeck", "mergeStrategy": "replace", "value": nil}
		if op == addRegistration {
			if added {
				var existing struct {
					Headers map[string]string `json:"http_headers"`
				}
				if json.Unmarshal(entry, &existing) != nil || existing.Headers["Authorization"] != conn.Headers["Authorization"] {
					return errors.New("Codex already has a basedeck entry with different credentials.")
				}
			}
			params["mergeStrategy"] = "upsert"
			params["value"] = map[string]any{"url": conn.URL, "http_headers": conn.Headers}
		}
		if version != "" {
			params["expectedVersion"] = version
		}
		var written struct{ Status string }
		if err := rpc.call(3, "config/value/write", params, &written); err != nil {
			return err
		}
		if written.Status != "ok" {
			return errors.New("A higher-priority Codex configuration overrides this entry.")
		}
		return nil
	})
	return added, err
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
