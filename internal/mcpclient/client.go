// Package mcpclient registers BaseDeck with installed MCP clients.
package mcpclient

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

type Connection struct {
	Type    string            `json:"type"`
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`
}

func HTTPConnection(address, token string) Connection {
	return Connection{
		Type: "http", URL: "http://" + address + "/mcp",
		Headers: map[string]string{"Authorization": "Bearer " + token},
	}
}

func (c Connection) ConfigText(client string) (string, error) {
	if client == "Codex" {
		return fmt.Sprintf("[mcp_servers.basedeck]\nurl = %q\n\n[mcp_servers.basedeck.http_headers]\nAuthorization = %q", c.URL, c.Headers["Authorization"]), nil
	}
	b, err := json.MarshalIndent(map[string]any{"mcpServers": map[string]Connection{"basedeck": c}}, "", "  ")
	return string(b), err
}

type Client struct {
	Name   string
	path   string
	script string
}

func Installed() []Client {
	home, _ := os.UserHomeDir()
	dirs := filepath.SplitList(os.Getenv("PATH"))
	if home != "" {
		dirs = append(dirs, filepath.Join(home, ".local", "bin"), filepath.Join(home, ".codex", "bin"), filepath.Join(home, ".volta", "bin"),
			filepath.Join(home, ".local", "share", "fnm", "aliases", "default", "bin"))
	}
	if runtime.GOOS == "darwin" {
		dirs = append(dirs, "/opt/homebrew/bin", "/usr/local/bin", "/Applications/Codex.app/Contents/Resources")
	}
	if runtime.GOOS == "windows" && os.Getenv("APPDATA") != "" {
		dirs = append(dirs, filepath.Join(os.Getenv("APPDATA"), "npm"))
	}

	var clients []Client
	for _, name := range []string{"Codex", "Claude Code"} {
		exe := "codex"
		if name == "Claude Code" {
			exe = "claude"
		}
		for _, dir := range dirs {
			if !filepath.IsAbs(dir) {
				continue
			}
			client, ok := findClient(dir, name, exe)
			if ok {
				clients = append(clients, client)
				break
			}
		}
	}
	return clients
}

// Resolve npm shims on Windows without invoking cmd.exe.
func findClient(dir, name, exe string) (Client, bool) {
	client := Client{Name: name}
	if runtime.GOOS == "windows" {
		candidates := []string{filepath.Join(dir, exe+".exe")}
		if exe == "claude" {
			candidates = append(candidates, filepath.Join(dir, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"))
		}
		for _, candidate := range candidates {
			if path, err := exec.LookPath(candidate); err == nil {
				client.path = path
				return client, true
			}
		}
		if exe == "codex" {
			script := filepath.Join(dir, "node_modules", "@openai", "codex", "bin", "codex.js")
			if info, err := os.Stat(script); err == nil && info.Mode().IsRegular() {
				if node, err := exec.LookPath("node.exe"); err == nil {
					client.path, client.script = node, script
					return client, true
				}
			}
		}
		return client, false
	}
	path, err := exec.LookPath(filepath.Join(dir, exe))
	client.path = path
	return client, err == nil
}

func (c Client) Install(conn Connection) error {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if c.Name == "Codex" {
		return c.installCodex(ctx, conn)
	}
	body, err := json.Marshal(conn)
	if err != nil {
		return err
	}
	cmd := c.command(ctx, "mcp", "add-json", "--scope", "user", "basedeck", "-")
	cmd.Stdin = bytes.NewReader(body)
	output, err := cmd.CombinedOutput()
	if err != nil {
		// Client diagnostics can contain headers. Only return our own messages.
		if bytes.Contains(output, []byte("already exists")) {
			if claudeHasConnection(conn) {
				return nil
			}
			return errors.New("Claude Code already has a basedeck entry. To replace it, run claude mcp remove --scope user basedeck first.")
		}
		return errors.New("Claude Code could not add BaseDeck. Check that claude mcp add-json supports reading from stdin.")
	}
	return nil
}

// Claude rejects duplicate names. Treat the same user-scoped entry as success.
func claudeHasConnection(want Connection) bool {
	dir := os.Getenv("CLAUDE_CONFIG_DIR")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return false
		}
		dir = home
	}
	data, err := os.ReadFile(filepath.Join(dir, ".claude.json"))
	if err != nil {
		return false
	}
	var config struct {
		Servers map[string]Connection `json:"mcpServers"`
	}
	if json.Unmarshal(data, &config) != nil {
		return false
	}
	entry := config.Servers["basedeck"]
	return entry.Type == want.Type && entry.URL == want.URL && entry.Headers["Authorization"] == want.Headers["Authorization"]
}

func (c Client) command(ctx context.Context, args ...string) *exec.Cmd {
	if c.script != "" {
		args = append([]string{c.script}, args...)
	}
	cmd := exec.CommandContext(ctx, c.path, args...)
	cmd.Dir, _ = os.UserHomeDir()
	// GUI launches may omit the node runtime next to an npm-installed CLI.
	cmd.Env = append(os.Environ(), "PATH="+filepath.Dir(c.path)+string(os.PathListSeparator)+os.Getenv("PATH"))
	return cmd
}
