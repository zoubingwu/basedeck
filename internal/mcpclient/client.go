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
	Command string
	Args    []string
}

// Use the installed executable, including its signature and credential-store identity.
func LocalConnection(dir string) (Connection, error) {
	exe, err := os.Executable()
	if err != nil {
		return Connection{}, err
	}
	dir, err = filepath.Abs(dir)
	if err != nil {
		return Connection{}, err
	}
	return Connection{Command: exe, Args: []string{"--mcp-stdio", "--config-dir", dir}}, nil
}

func (c Connection) ConfigText(client string) (string, error) {
	if client == "Codex" {
		command, err := json.Marshal(c.Command)
		if err != nil {
			return "", err
		}
		args, err := json.Marshal(c.Args)
		return fmt.Sprintf("[mcp_servers.basedeck]\ncommand = %s\nargs = %s", command, args), err
	}
	b, err := json.MarshalIndent(configObject(serverKeys(client), c.entry(client)), "", "  ")
	return string(b), err
}

type Client struct {
	Name       string
	path       string
	script     string
	configFile string
	Detected   bool
}

func Discover() []Client {
	home, _ := os.UserHomeDir()
	dirs := filepath.SplitList(os.Getenv("PATH"))
	if home != "" {
		dirs = append(dirs, filepath.Join(home, ".local", "bin"), filepath.Join(home, ".codex", "bin"), filepath.Join(home, ".opencode", "bin"), filepath.Join(home, ".volta", "bin"),
			filepath.Join(home, ".local", "share", "fnm", "aliases", "default", "bin"))
	}
	if runtime.GOOS == "darwin" {
		dirs = append(dirs, "/opt/homebrew/bin", "/usr/local/bin", "/Applications/Codex.app/Contents/Resources")
	}
	if runtime.GOOS == "windows" && os.Getenv("APPDATA") != "" {
		dirs = append(dirs, filepath.Join(os.Getenv("APPDATA"), "npm"))
	}

	var clients []Client
	for _, spec := range catalog {
		client := Client{Name: spec.name}
		if spec.group != "" && home != "" {
			client.configFile = configPath(spec.name, home)
			client.Detected = client.configFile != "" && (regularFile(client.configFile) || applicationInstalled(spec, home))
		}
		for _, dir := range dirs {
			if !filepath.IsAbs(dir) {
				continue
			}
			if spec.group != "" {
				if _, err := exec.LookPath(filepath.Join(dir, spec.exe)); err == nil {
					client.Detected = client.configFile != ""
					break
				}
			} else if cli, ok := findClient(dir, spec.name, spec.exe); ok {
				client = cli
				client.Detected = true
				break
			}
		}
		if client.Detected {
			clients = append(clients, client)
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
	if !c.Detected {
		return fmt.Errorf("%s was not detected", c.Name)
	}
	if c.configFile != "" {
		return c.updateFile(func(data []byte) ([]byte, error) { return c.mergeConfig(data, conn) })
	}
	if c.Name == "Codex" {
		_, err := c.codexRegistration(conn, addRegistration, nil)
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	body, err := json.Marshal(conn.entry(c.Name))
	if err != nil {
		return err
	}
	cmd := c.command(ctx, "mcp", "add-json", "--scope", "user", "basedeck", "-")
	cmd.Stdin = bytes.NewReader(body)
	output, err := cmd.CombinedOutput()
	if err != nil {
		// Client diagnostics can contain headers. Only return our own messages.
		if bytes.Contains(output, []byte("already exists")) {
			if added, _ := c.Registered(conn); added {
				return nil
			}
			return errors.New("Claude Code already has a basedeck entry. To replace it, run claude mcp remove --scope user basedeck first.")
		}
		return errors.New("Claude Code could not add BaseDeck. Check that claude mcp add-json supports reading from stdin.")
	}
	return nil
}

func claudeConfigPath() (string, error) {
	dir := os.Getenv("CLAUDE_CONFIG_DIR")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		dir = home
	}
	return filepath.Join(dir, ".claude.json"), nil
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
