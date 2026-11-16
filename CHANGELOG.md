# Changelog

## 0.34.0

- Rebuilt the desktop app in Go with MyGo native UI, without a WebView.
- Retained the existing title bar, catalog sidebar, entity tabs, table/status-bar layout, connection cards and Preferences panes.
- Focused the workspace on browsing catalogs, inspecting table structure and previewing bounded pages of data.
- Added a standalone read-only MCP integration with explicit connection access.
- Removed the built-in AI chat, agent processes, infographic renderer and SQL workbench.
- Load metadata on demand and preview rows without automatically counting entire tables.
- Preserve existing connection IDs, encrypted credentials, license activations and device identities. Back up the original configuration before the first write.
- Publish native signed updates alongside Electrobun-compatible migration feeds. Windows retains a small launcher for existing shortcuts.
