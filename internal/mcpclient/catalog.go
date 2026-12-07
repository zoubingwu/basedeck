package mcpclient

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

type clientSpec struct {
	name, exe, macApp, group string
}

var catalog = []clientSpec{
	{name: "Codex", exe: "codex"},
	{name: "Claude Code", exe: "claude"},
	{"Cursor", "cursor", "Cursor", "mcpServers"},
	{"Gemini CLI", "gemini", "", "mcpServers"},
	{"GitHub Copilot CLI", "copilot", "", "mcpServers"},
	{"OpenCode", "opencode", "OpenCode", "mcp/servers"},
	{"VS Code", "code", "Visual Studio Code", "servers"},
	{"Windsurf", "windsurf", "Windsurf", "mcpServers"},
	{"Zed", "zed", "Zed", "context_servers"},
}

func serverKeys(name string) []string {
	for _, spec := range catalog {
		if spec.name == name && spec.group != "" {
			return append(strings.Split(spec.group, "/"), "basedeck")
		}
	}
	return []string{"mcpServers", "basedeck"}
}

func (c Connection) entry(name string) map[string]any {
	entry := map[string]any{"headers": c.Headers}
	switch name {
	case "Gemini CLI":
		entry["httpUrl"] = c.URL
	case "Windsurf":
		entry["serverUrl"] = c.URL
	case "Cursor", "Zed":
		entry["url"] = c.URL
	case "OpenCode":
		entry["type"], entry["url"], entry["oauth"] = "remote", c.URL, false
	default:
		entry["type"], entry["url"] = c.Type, c.URL
		if name == "GitHub Copilot CLI" {
			entry["tools"] = []string{"*"}
		}
	}
	return entry
}

func configObject(keys []string, value map[string]any) map[string]any {
	for i := len(keys) - 1; i >= 0; i-- {
		value = map[string]any{keys[i]: value}
	}
	return value
}

func regularFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func applicationInstalled(spec clientSpec, home string) bool {
	if runtime.GOOS != "darwin" || spec.macApp == "" {
		return false
	}
	for _, dir := range []string{"/Applications", filepath.Join(home, "Applications")} {
		if regularFile(filepath.Join(dir, spec.macApp+".app", "Contents", "Info.plist")) {
			return true
		}
	}
	return false
}

func absoluteEnv(key, fallback string) string {
	if dir := os.Getenv(key); filepath.IsAbs(dir) {
		return dir
	}
	return fallback
}

func configPath(name, home string) string {
	xdg := absoluteEnv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	switch name {
	case "Cursor":
		return filepath.Join(home, ".cursor", "mcp.json")
	case "Gemini CLI":
		return filepath.Join(absoluteEnv("GEMINI_CLI_HOME", home), ".gemini", "settings.json")
	case "GitHub Copilot CLI":
		return filepath.Join(absoluteEnv("COPILOT_HOME", filepath.Join(home, ".copilot")), "mcp-config.json")
	case "OpenCode":
		dir := filepath.Join(xdg, "opencode")
		if path := filepath.Join(dir, "opencode.jsonc"); regularFile(path) {
			return path
		}
		return filepath.Join(dir, "opencode.json")
	case "VS Code":
		dir, err := os.UserConfigDir()
		if err == nil {
			return filepath.Join(dir, "Code", "User", "mcp.json")
		}
	case "Windsurf":
		return filepath.Join(home, ".codeium", "windsurf", "mcp_config.json")
	case "Zed":
		if runtime.GOOS == "windows" {
			dir, err := os.UserConfigDir()
			if err != nil {
				return ""
			}
			return filepath.Join(dir, "Zed", "settings.json")
		}
		return filepath.Join(xdg, "zed", "settings.json")
	}
	return ""
}
