# Changelog

## 0.39.1

- Fixed blank desktop and Start menu icons on Windows after upgrading from an older BaseDeck installation. The in-app update restores the icon without requiring you to recreate your shortcuts.

## 0.39.0

- Open **Preferences → About** to see and copy the BaseDeck version, platform and Git revision. On Windows and Linux, you can also choose **Help → About BaseDeck**.
- BaseDeck checks for updates at startup, every eight hours and when you open About. Supported installations download and install signed updates automatically. Follow the download percentage in About, then choose **Relaunch**, click the restart message in the workspace or reopen BaseDeck later.
- **Privacy change.** BaseDeck now sends usage statistics even if you previously opted out. The Privacy tab and installation ID reset are gone. At most once every 24 hours, the app sends a random installation ID, app version, operating system and CPU architecture. See [what BaseDeck collects](https://basedeck.app/privacy/).

## 0.38.0

- Browse MongoDB and Cloud Firestore collections, inspect documents as formatted JSON, and explore Amazon DynamoDB tables and items. All three connections support read-only access in the desktop app and through MCP.
- Browse Amazon S3 and Cloudflare R2 buckets, search by object name, inspect metadata and preview content without downloading the entire object.
- Select a row to open a resizable details drawer. Navigate with the arrow keys, copy individual values or press **Esc** to hide the drawer. The drawer respects the system’s Reduce Motion setting.
- **Breaking MCP changes.** Reload your client and update saved prompts and tool permissions. Replace `get_entity_schema` with `inspect_entity`, `query` with `query_sql`, and `execute` with `execute_sql`.
- MCP connections now report `browseMode` and `capabilities`. For `inspect_entity` and `read_entity`, read the data from `result[result.browseMode]`. Pagination stays at the top level.

## 0.37.0

- Browse standalone Redis and Valkey databases in BaseDeck and through MCP. Inspect key types, sizes and expiration times, and preview values with read-only access.
- Press **⌘P** on macOS or **Ctrl+P** on Windows and Linux to open Quick Access. Search saved connections, jump to tables and keys, or run commands. You can also click the magnifying glass or choose **View → Quick Access**.
- Search for an exact Redis key without expanding the sidebar. For partial matches, use **Show more** to continue scanning and append results. The sidebar and search results load independently.
- On Windows, the menu bar stays hidden until you press **Alt** or **F10**. Keyboard shortcuts remain available.

## 0.36.1

- macOS downloads are signed with Developer ID and notarized by Apple. When upgrading from an earlier build, macOS may ask you to allow Keychain access again.
- Browse large catalogs in pages and reuse table schemas when moving between preview pages.
- Search table and view names with the new `search` option in `browse_catalog`. Use `refresh` in `browse_catalog` or `get_entity_schema` to fetch the latest metadata after a schema change.

## 0.36.0

- Browse schemas, preview rows and run read-only MCP queries on 18 more SQL connection types, including SQL Server, MariaDB, ClickHouse, Snowflake, Amazon Redshift and Amazon Athena. See the [SQL connection guide](https://basedeck.app/guides/sql-connections/) for setup instructions.
- BaseDeck includes 22 connection types. Installing a DuckDB library or CLI and Oracle Instant Client brings the total to 24. Reopen **Add New Connection** after installing a client. Saved connections stay editable if you remove it.
- Vertica stops reading when a result reaches the row or size limit. A stalled login can time out or be canceled without blocking other connections.
- **Update and Restart** is now the first and default action in the update dialog. Press Escape to choose **Later**.

## 0.35.0

- Use `execute` to run an INSERT, UPDATE or DELETE on SQLite, PostgreSQL, MySQL or TiDB. Review the connection and full SQL in your MCP client before approving each statement. One statement can change multiple rows.
- The MCP tool `query_readonly` is now `query`. Refresh your client's tool list and update any prompts or scripts that use the old name.
- Check `supportsExecute` in `list_connections` or `get_connection_info` to see where you can request writes. Only use clients you trust to ask for approval. Clients without MCP form support can still run queries.
- Find **Enable MCP server** in Preferences → MCP.

## 0.34.5

- Download BaseDeck for Linux x64 or ARM64. The Linux installer adds a desktop entry and supports signed updates.
- BaseDeck is now open source under Apache-2.0. Source code, downloads and automatic updates are hosted together at https://github.com/zoubingwu/basedeck.
- Existing macOS and Windows installations can update normally. This release connects the updater to the new repository.

## 0.34.4

- Find Settings and Check for Updates in the BaseDeck menu, and Send Feedback in Help.
- The View menu marks the active table view and disables table commands until a table is open. Right-click a table tab to export the current page as CSV or refresh it.
- Connection tests and other desktop actions show their results in dialogs. Table preview and schema warnings are available from the pager.

## 0.34.3

- MCP clients now start BaseDeck over stdio and can keep using shared connections after the desktop app closes. Existing matching client registrations migrate from the local HTTP server.
- Use `query_readonly` to join tables, aggregate data and run window functions on a shared connection. Accepted SQL runs verbatim. Queries have a 30-second execution deadline, with up to five concurrent calls per MCP process and results capped at 500 rows and 2 MiB.
- Database errors returned to MCP clients preserve the original message and include native diagnostics, such as SQLSTATE, the error position and database hints, when available.

## 0.34.2

- Show update results in a native dialog on the connections screen.
- Show workspace feedback in the bottom-left status bar. When an update is available, click “Click to restart and update” to install it. Hovering over the text shows a hand cursor without opening a tooltip.

## 0.34.1

- Open connection editors, Preferences, URL import, cell inspection, and error details in native windows. Error messages support selection and copying.
- Restore title bar dragging on macOS and show connection progress on the selected card.
- Verify catalog access before opening a saved connection, including the configured BigQuery dataset. Show provider errors when access has been revoked.
- Set up read-only MCP in detected clients directly from Preferences, remove an existing registration, and copy a sample prompt.

## 0.34.0

- Rebuilt the desktop app in Go with MyGo native UI, without a WebView.
- Retained the existing title bar, catalog sidebar, entity tabs, table/status-bar layout, connection cards and Preferences panes.
- Replaced named themes with restrained light/dark palettes and optional system appearance.
- Migrated macOS keys once into app-owned native Keychain items; retain old items for rollback and avoid helper processes on subsequent reads or writes.
- Focused the workspace on browsing catalogs, inspecting table structure and previewing bounded pages of data.
- Added a standalone read-only MCP integration with explicit connection access.
- Removed the built-in AI chat, agent processes, infographic renderer and SQL workbench.
- Load metadata on demand and preview rows without automatically counting entire tables.
- BaseDeck and its updates are now free for everyone.
- Preserve existing connection IDs and encrypted credentials. Back up the original configuration before the first write.
- Publish native signed updates alongside Electrobun-compatible migration feeds. Windows retains a small launcher for existing shortcuts.
