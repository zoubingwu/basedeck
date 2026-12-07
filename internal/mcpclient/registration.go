package mcpclient

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/tailscale/hujson"
)

type registrationOp int

const (
	inspectRegistration registrationOp = iota
	addRegistration
	removeRegistration
)

// Registered checks the user-scoped entry, independently of whether the server is running.
func (c Client) Registered(endpoint string) (bool, error) {
	if c.Name == "Codex" {
		return c.codexRegistration(Connection{URL: endpoint}, inspectRegistration)
	}
	path := c.configFile
	if c.Name == "Claude Code" {
		var err error
		path, err = claudeConfigPath()
		if err != nil {
			return false, err
		}
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	_, key, err := c.registeredEntry(data, endpoint)
	return key != "", err
}

func (c Client) Remove(endpoint string) error {
	if c.Name == "Codex" {
		_, err := c.codexRegistration(Connection{URL: endpoint}, removeRegistration)
		return err
	}
	if c.Name == "Claude Code" {
		added, err := c.Registered(endpoint)
		if err != nil || !added {
			return err
		}
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := c.command(ctx, "mcp", "remove", "--scope", "user", "basedeck").Run(); err != nil {
			return errors.New("Claude Code could not remove the user-scoped basedeck entry.")
		}
		return nil
	}
	return c.updateFile(func(data []byte) ([]byte, error) {
		if data == nil {
			return nil, nil
		}
		root, key, err := c.registeredEntry(data, endpoint)
		if err != nil || key == "" {
			return data, err
		}
		patch, err := json.Marshal([]map[string]string{{"op": "remove", "path": key}})
		if err != nil {
			return nil, err
		}
		if err := root.Patch(patch); err != nil {
			return nil, err
		}
		return root.Pack(), nil
	})
}

func (c Client) registeredEntry(data []byte, endpoint string) (hujson.Value, string, error) {
	root, err := hujson.Parse(data)
	if err != nil {
		return root, "", fmt.Errorf("%s configuration contains invalid JSON", c.Name)
	}
	key := "/" + strings.Join(serverKeys(c.Name), "/")
	if c.Name == "OpenCode" && root.Find("/mcp/basedeck") != nil {
		if root.Find(key) != nil {
			return root, "", errors.New("OpenCode has two basedeck entries. Check its MCP configuration.")
		}
		key = "/mcp/basedeck"
	}
	entry := root.Find(key)
	if entry == nil {
		return root, "", nil
	}
	entry.Standardize()
	if _, err := c.matchesEndpoint(entry.Pack(), endpoint); err != nil {
		return root, "", err
	}
	return root, key, nil
}

func (c Client) matchesEndpoint(raw json.RawMessage, endpoint string) (bool, error) {
	if raw == nil {
		return false, nil
	}
	var server map[string]json.RawMessage
	var url string
	if json.Unmarshal(raw, &server) == nil && json.Unmarshal(server[endpointField(c.Name)], &url) == nil && url == endpoint && endpoint != "" {
		return true, nil
	}
	return false, fmt.Errorf("%s already uses the name basedeck for a different server", c.Name)
}
