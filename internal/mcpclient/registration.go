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
	migrateRegistration
)

// Registered checks the user-scoped entry, independently of whether the server is running.
func (c Client) Registered(conn Connection) (bool, error) {
	if c.Name == "Codex" {
		return c.codexRegistration(conn, inspectRegistration, nil)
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
	_, key, err := c.registeredEntry(data, conn)
	return key != "", err
}

func (c Client) Remove(conn Connection) error {
	if c.Name == "Codex" {
		_, err := c.codexRegistration(conn, removeRegistration, nil)
		return err
	}
	if c.Name == "Claude Code" {
		added, err := c.Registered(conn)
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
		root, key, err := c.registeredEntry(data, conn)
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

func (c Client) registrationKey(root hujson.Value) (string, error) {
	key := "/" + strings.Join(serverKeys(c.Name), "/")
	if c.Name == "OpenCode" && root.Find("/mcp/basedeck") != nil {
		if root.Find(key) != nil {
			return "", errors.New("OpenCode has two basedeck entries. Check its MCP configuration.")
		}
		key = "/mcp/basedeck"
	}
	return key, nil
}

func (c Client) registeredEntry(data []byte, conn Connection) (hujson.Value, string, error) {
	root, err := hujson.Parse(data)
	if err != nil {
		return root, "", fmt.Errorf("%s configuration contains invalid JSON", c.Name)
	}
	key, err := c.registrationKey(root)
	if err != nil {
		return root, "", err
	}
	entry := root.Find(key)
	if entry == nil {
		return root, "", nil
	}
	if !matchesEntry(entry.Pack(), conn.entry(c.Name)) {
		return root, "", fmt.Errorf("%s already uses the name basedeck for a different server", c.Name)
	}
	return root, key, nil
}

func matchesEntry(raw []byte, entry map[string]any) bool {
	root, err := hujson.Parse(raw)
	if err != nil {
		return false
	}
	test, err := json.Marshal([]map[string]any{{"op": "test", "path": "", "value": entry}})
	return err == nil && root.Patch(test) == nil
}

// Migrate replaces a matching user-scoped registration in one write. Missing or
// customized entries are left alone, including entries with extra permissions.
func (c Client) Migrate(conn Connection, url, token string) error {
	old := legacyEntry(c.Name, url, token)
	if c.Name == "Codex" {
		_, err := c.codexRegistration(conn, migrateRegistration, old)
		return err
	}
	if c.Name == "Claude Code" {
		var err error
		c.configFile, err = claudeConfigPath()
		if err != nil {
			return err
		}
	}
	return c.updateFile(func(data []byte) ([]byte, error) {
		if data == nil {
			return nil, nil
		}
		root, err := hujson.Parse(data)
		if err != nil {
			return nil, fmt.Errorf("%s configuration contains invalid JSON", c.Name)
		}
		key, err := c.registrationKey(root)
		if err != nil {
			return nil, err
		}
		entry := root.Find(key)
		if entry == nil || !matchesEntry(entry.Pack(), old) {
			return data, nil
		}
		patch, err := json.Marshal([]map[string]any{{"op": "replace", "path": key, "value": conn.entry(c.Name)}})
		if err != nil {
			return nil, err
		}
		if err := root.Patch(patch); err != nil {
			return nil, err
		}
		return root.Pack(), nil
	})
}
