# BaseDeck

A free native desktop browser for database structure and bounded data previews, with a local MCP server for external agents.

- MyGo native UI written in Go; no WebView or bundled JavaScript runtime.
- Preserves the existing workspace, connection cards and Preferences layout, with restrained light/dark palettes and automatic system appearance.
- [22 built-in SQL connection types](https://basedeck.app/guides/sql-connections/), including PostgreSQL, MySQL, SQL Server, ClickHouse, BigQuery, Snowflake and Amazon Athena. Local clients add DuckDB and Oracle for a total of 24 SQL types. Compatible servers share drivers and have their own connection settings.
- Read-only MongoDB and Firestore collections with nested JSON previews.
- Read-only Redis and Valkey browsing for standalone servers.
- Lazy catalog navigation, column inspection and keys where available, paginated previews, cell copying and CSV export.
- Run SQL queries and approve each write in your MCP client.
- No built-in AI chat, agent launcher, SQL editor or arbitrary SQL execution.

## Downloads

[Download BaseDeck](https://basedeck.app/download/all) for macOS, Windows or Linux. [GitHub Releases](https://github.com/zoubingwu/basedeck/releases) includes signed update archives, installers and checksums. [Older downloads](https://github.com/zoubingwu/basedeck-releases/releases) remain available.

On Linux, download `install.sh` from the latest release and run `sh install.sh` as your regular user. It uses OpenSSL 3 to verify the download and installs the desktop entry and `~/.local/bin/basedeck`. For a portable installation, extract the matching archive into its own writable directory and run `./basedeck`. Install GTK 3 and libsecret with a Secret Service provider such as GNOME Keyring.

## Optional database clients

BaseDeck checks for local clients when you open **Add Connection**. Reopen the form after installing a client. Removing a client keeps saved connections visible and editable. Opening one explains which client to install. BaseDeck never downloads database clients.

- **DuckDB** uses a local shared library first, then a `duckdb` CLI with safe mode and JSON output. For a custom installation, set `BASEDECK_DUCKDB_LIBRARY` or `BASEDECK_DUCKDB_CLI` to the absolute file path. Setting either variable limits discovery to the supplied paths. Database files open read-only with external access disabled.
- **Oracle** uses Oracle Instant Client Basic or Basic Light. To select a specific installation, set `BASEDECK_ORACLE_LIB_DIR` to the absolute directory containing the client library. On Linux, make the client and its dependencies available to the dynamic linker through `ldconfig` or `LD_LIBRARY_PATH`.

Use libraries built for the app’s architecture. If you customize the environment, set it for both the desktop app and the MCP client that starts BaseDeck.

## Development

Install Go 1.27.3 or newer and a C toolchain for the Oracle adapter. Use Xcode Command Line Tools on macOS, GCC on Linux, or MinGW-w64 UCRT on Windows. Builds use CGO and require neither database client.

```sh
CGO_ENABLED=1 go tool mygo dev
```

Use `--config-dir` or `BASEDECK_CONFIG_DIR` with a plain Go build to isolate development from existing user connections. Do not copy real credentials into fixture files.

```sh
go build -o build/basedeck ./cmd/basedeck
build/basedeck --config-dir .tmp/development
go vet ./...
go run ./cmd/smoke
```

The smoke command uses a disposable directory, a real SQLite file, a legacy Bun-generated encrypted fixture, an in-memory credential store and a real stdio MCP client/server. It exercises the current and legacy approval flows against disposable data. Real SSH handshakes verify the current-account fallback with username environment variables cleared, SSH config users and profile overrides on all three CI platforms; this authentication fixture does not test remote SQL forwarding. It never reads the user's system credentials. The repository does not add unit tests.

The smoke check verifies available types and access to saved profiles when clients are absent. Set `BASEDECK_SMOKE_DUCKDB_CLI` to the absolute path of a DuckDB CLI to create a disposable database and exercise keys, pagination, decimal precision and read-only MCP queries. Set `BASEDECK_DUCKDB_LIBRARY` or `BASEDECK_DUCKDB_CLI` separately to choose the reader.

`go run ./cmd/smoke-credentials` also verifies the old Windows Credential Manager format in an isolated service. On macOS, opt in with `BASEDECK_VERIFY_SYSTEM_KEYCHAIN=1` from an unlocked interactive login session. It verifies legacy decryption, migration to app-owned native Keychain items and reads from a fresh process after removing the disposable legacy items. Ciphertext/config migration runs without Keychain access in the main smoke check.

Run `go run ./cmd/smoke-cloud` to exercise the BigQuery, D1, Snowflake and Athena APIs through a fixture transport. It uses no cloud accounts. The warehouse checks cover authentication, pagination, nulls and result limits. BigQuery fixtures cover stored tables, external tables, views and materialized views, including bounded query pagination, nested values and JSON/CSV serialization with named fields.

Run `python3 scripts/smoke-redis.py build/basedeck` with Docker to verify Redis 7 and Valkey 8 via MCP. The script creates disposable loopback-only containers and checks read-only access, database isolation and pagination.

For a disposable SQL database with at least three fixture rows, check the catalog, schema, two preview pages and the optional bounded SELECT with a local profile.

```sh
go run ./cmd/smoke-database -connection .tmp/postgres.json -namespace public -table orders -query "SELECT * FROM public.orders"
```

`go run -race ./cmd/smoke-ssh -connection <fixture.json>` verifies real SQL forwarding through an isolated SSH server, password/encrypted-key authentication, config aliases, changed-host-key rejection and repeated transport drops with concurrent reconnects. Initialize its disposable database using the matching `fixture/ssh-integration/*-init.sql`; the check reads the two `widgets` rows after reconnecting. CI runs this against disposable PostgreSQL. SSH ProxyJump and ProxyCommand are not supported in this version.

Native UI automation is included only with `-tags e2e`. It is absent from release builds:

```sh
go build -tags e2e -o build/basedeck ./cmd/basedeck
MYGO_AUTOMATION=/tmp/basedeck.sock build/basedeck --config-dir .tmp/development
go tool mygo-automation open --socket /tmp/basedeck.sock
```

When `MYGO_AUTOMATION` is set, an E2E desktop build opens an empty workspace or reads synthetic profiles from the supplied configuration directory. It keeps the encryption key in memory and writes changes to a private temporary directory removed on normal exit. Use fake credentials only. The normal desktop configuration and profiles with encrypted credentials are rejected. Production builds and MCP stdio keep their normal storage behavior.

For the connection-card layout check, copy `fixture/native/connection-layout.json` to an isolated config directory as `config.json`, launch the E2E build with that directory, and attach automation. The fixture contains seven synthetic profiles; no database access is needed. With the window at 1374px wide (four columns), run `python3 scripts/smoke-connection-layout.py --session default --columns 4 --count 7`. The same check covers 800px/two columns, 1024px/three columns and 1600px/five columns. It asserts equal button widths, shared column positions and aligned footer rows, including the incomplete final row.

With an isolated E2E build connected to a static Redis or Valkey fixture containing three scan batches of keys (for example, 225 short keys), expand the database and run `python3 scripts/smoke-key-pages.py --session default` to check incremental loading and tab retention.

From the welcome screen of an isolated E2E build, run `python3 scripts/smoke-connection-form.py --session default` to check distinct editor identities and retained values across the 29 built-in types, TLS/SSH controls and Preferences tabs. Add `--duckdb` and/or `--oracle` to assert that the corresponding client is detected and check its fields. It uses synthetic values without saving connections or starting MCP.

## MCP

In Preferences → MCP, turn on **Enable MCP server** and select **Add server** for your client, or copy the displayed configuration for manual setup. Each client starts the installed BaseDeck executable with `--mcp-stdio`. It can browse saved connections while the desktop app is closed. Closing the client’s pipe ends its server process. Disabling the server blocks subsequent tool calls in every session. **Remove server** unregisters the selected client.

| Client | Default user configuration | BaseDeck entry |
| --- | --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | `~/.codex/config.toml` (honors `CODEX_HOME`) | `mcp_servers.basedeck` |
| [Claude Code](https://code.claude.com/docs/en/mcp#mcp-installation-scopes) | `~/.claude.json`, via the user-scoped CLI | `mcpServers.basedeck` |
| [Cursor](https://cursor.com/docs/context/mcp) | `~/.cursor/mcp.json` | `mcpServers.basedeck` |
| [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/) | `~/.gemini/settings.json` (honors `GEMINI_CLI_HOME`) | `mcpServers.basedeck` |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers) | `~/.copilot/mcp-config.json` (honors `COPILOT_HOME`) | `mcpServers.basedeck` |
| [OpenCode](https://opencode.ai/docs/mcp-servers/) | `~/.config/opencode/opencode.json` or existing `opencode.jsonc` | `mcp.servers.basedeck` |
| [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) | Default editor profile, `Code/User/mcp.json` under the OS user configuration directory | `servers.basedeck` |
| [Windsurf](https://github.com/appcircleio/appcircle-mcp/blob/main/docs/installation_guides/windsurf.md) | `~/.codeium/windsurf/mcp_config.json` | `mcpServers.basedeck` |
| [Zed](https://zed.dev/docs/ai/mcp) | `~/.config/zed/settings.json` or `%APPDATA%/Zed/settings.json` on Windows | `context_servers.basedeck` |

On upgrade, BaseDeck converts matching user registrations in detected clients from loopback HTTP to stdio. Customized entries are preserved. For a manually configured client, replace the old URL and authorization header with the configuration from Preferences. Reload the client to use the updated entry.

Start with `list_connections`. Call `get_connection_info` for connector-specific `guidance` on search, pagination, value encoding and SQL. Each connection has a `kind` (such as SQLite or Redis), a `browseMode` and `capabilities`. Use the explicit connection ID independently of the desktop selection. Reload your client after upgrading. Update saved prompts and tool permissions from `get_entity_schema`, `query` and `execute` to `inspect_entity`, `query_sql` and `execute_sql` respectively. The old names are no longer registered.

| Browse mode | `browse_catalog` | `inspect_entity` | `read_entity` |
| --- | --- | --- | --- |
| `relational` | Namespaces, tables and views | Fields, indexes and relationships where available | Rows |
| `keyValue` | Database and keys | Key properties including type, length and TTL | Value chunks or entries |

For `inspect_entity` and `read_entity`, read the payload at `result[result.browseMode]`. SQL metadata moved to `relational.fields`, `relational.indexes` and `relational.foreignKeys`. Redis key properties moved to `keyValue`. Preview pagination stays at the top level. For example, a SQL row and a Redis hash entry look like this.

```json
[
  {"browseMode":"relational","relational":{"columns":["id"],"rows":[[1]]},"offset":0,"nextOffset":1,"hasMore":false},
  {"browseMode":"keyValue","keyValue":{"fields":["Field","Value"],"entries":[["name","Ada"]]},"offset":0,"nextOffset":0,"hasMore":false}
]
```

Start at the root, then pass a branch ID as `parent`. Pass the entire leaf `entity` to `inspect_entity` for metadata or directly to `read_entity` for values. Neither call requires the other. Check `capabilities.browse`, `inspect` and `read` for these operations. With `capabilities.exactLookup`, pass `exactName` under a parent for a single match or an empty page. Omit search and pagination for exact lookups.

Only use the SQL tools when `capabilities.sqlQuery` or `capabilities.sqlWrite`, respectively, is true. Replace the removed `supportsExecute` flag with `capabilities.sqlWrite`, which requires approval forms. Database permissions still apply.

| Tool | Statement | Result |
| --- | --- | --- |
| `query_sql(connectionId, sql, namespace?, limit?)` | One analytical SELECT | Columns, rows and truncation status |
| `execute_sql(connectionId, sql)` | One INSERT, UPDATE or DELETE with human approval | `rowsAffected` reported by the database |

### Document databases

- **MongoDB** takes a `mongodb://` or `mongodb+srv://` URI and an explicit database name. The URI is stored as an encrypted secret. Use a read-only identity with collection listing, index listing and find permissions. Results use relaxed Extended JSON and page by offset in `_id` order.
- **Firestore** takes a project ID, database ID (defaults to `(default)`) and service account JSON. Grant read and list access. Only top-level collections are listed. Document reads can incur charges. Firestore preserves tagged field values and pages by cursor.

Expand the database and select a collection. Double-click a document for formatted JSON. In MCP, `inspect_entity` returns collection properties under `document`. The `read_entity` result contains a `document` array with `id` and `fields` for each record. Both providers are read-only.

### Amazon S3 and Cloudflare R2

Choose a bucket and an optional literal key prefix. For a folder boundary, include the trailing slash (for example, `reports/`). Use an AWS region for S3 or a Cloudflare account ID for R2. Supply a read-only access key pair and an optional session token. The connection needs list and object read permissions only in the configured scope.

Expand a folder to list its immediate children. Search matches case-sensitive substrings recursively within the selected prefix. Follow catalog cursors even on empty pages. Inspect object size, content type, ETag and last modification time. Previews read up to 256 KiB per request with byte offsets. MCP returns `object.encoding` and `object.content`. Decode base64 chunks before joining bytes. Requests can incur charges.

### Amazon DynamoDB

Enter the AWS region, access key ID, secret access key and optional session token. Set a table name to restrict the connection to one table, or grant `dynamodb:ListTables` to browse a region. Table access requires `dynamodb:DescribeTable` and `dynamodb:Scan`. Scans consume read capacity and have no guaranteed order.

Inspect a table for its partition and optional sort key. Previews show these keys and the complete item in DynamoDB JSON. Double-click the item to inspect nested attributes. MCP returns `keyValue.fields` and `keyValue.entries`. Follow `nextCursor` for additional items. SQL and writes are disabled.

### Redis and Valkey

Choose Redis or Valkey, set the host and port (default 6379), then select a database index (default 0). Each connection stays in that database. Authentication, TLS and SSH tunnels are optional. Import a `redis://` or `rediss://` URL for plain or TLS connections. Cluster and Sentinel discovery are unsupported.

Expand the database to scan keys. Choose **Show more** at the bottom of the tree to append another batch of up to 200 keys. The tree keeps previously loaded names and skips duplicates. Refresh the explorer to restart the scan.

Open a key for a bounded preview, or choose **View structure** to inspect its type, length and TTL at the last refresh. Strings use 256 KiB byte ranges. Lists and sorted sets use offsets. Hashes, sets and streams use cursors. Stream entries retain field order and duplicate names. Binary keys and values use a `base64:` prefix. Literal keys with that prefix are encoded too.

For MCP, pass the database node ID as `parent` and use `exactName` for a known key (for example, `"exactName": "customer:42"`) to avoid scanning. Use `search` for a case-sensitive literal substring. Scans can yield duplicates or empty pages. Follow `hasMore` and pass the returned entity unchanged to `inspect_entity` or `read_entity`. Both SQL capabilities are disabled. BaseDeck exposes no raw Redis commands or mutations. Use an account scoped to the data you intend to browse.

### Approving SQL writes

Check `capabilities.sqlWrite` in `list_connections` or `get_connection_info`. SQLite, PostgreSQL, MySQL and TiDB support `execute_sql` with clients that implement [MCP form elicitation](https://modelcontextprotocol.io/specification/latest/client/elicitation). Database permissions still apply. Other SQL connections support browsing and `query_sql` only. Use a read-only account for those connections, especially on services without read-only transactions.

For example, to update several orders, pass these arguments to `execute_sql`.

```json
{
  "connectionId": "shop",
  "sql": "UPDATE public.orders SET status = 'shipped' WHERE id IN (42, 43)"
}
```

Review the connection and full SQL in your client. A statement can affect many rows. Only use clients you trust to wait for your decision. A client that automatically answers forms could approve writes on your behalf.

Each approval expires after two minutes and applies once to the exact SQL and saved connection. BaseDeck executes accepted SQL unchanged. Use the common SQL syntax supported by the validator. Scripts, comments, placeholders, schema changes and `RETURNING` are unsupported. If the outcome is unclear, check the data before retrying.

### Running queries

Use `query_sql(connectionId, sql, namespace?, limit?)` for joins, aggregates, subqueries, non-recursive CTEs and window functions. The MCP server can access every saved connection. Use the database kind returned by `list_connections` and the schema from `inspect_entity` to write one analytical SELECT. For example:

```sql
SELECT c.id, c.name, SUM(o.amount) AS paid_total
FROM customers AS c
JOIN orders AS o ON o.customer_id = c.id
WHERE o.status = 'paid'
GROUP BY c.id, c.name
ORDER BY paid_total DESC, c.id
LIMIT 10
```

Accepted SQL is sent verbatim, including its literals, quoting, ordering and limits. The validator accepts a common SELECT grammar and vetted built-ins such as `COUNT`, `SUM`, `COALESCE`, and `ROW_NUMBER`. It rejects writes, multiple statements, comments, locking clauses and unsupported syntax or functions before execution. Use single quotes for strings and qualify tables in the query. D1 takes the catalog entity's `accountId:databaseId` namespace when the saved connection spans databases. BigQuery accepts dataset-qualified tables or a fully qualified table path in backticks.

Database execution errors return `isError: true`. For supported native diagnostics the first MCP text block contains the original database or driver message, including line breaks. A second text block carries native diagnostic fields as JSON when available, such as SQLSTATE, the error position or a database hint.

Results contain `columns`, `rows` and `truncated`. The default is 100 rows. A call can return up to 500 rows and 2 MiB of structured JSON. The tool bounds the returned rows independently of the SQL. D1, libSQL and InfluxDB 3 return the entire HTTP response. Include a SQL `LIMIT` on large reads to stay within the 8 MiB response limit. For a truncated result, narrow the projection or page with a deterministic `ORDER BY` and `LIMIT … OFFSET …` where supported. Use `read_entity` for dialect-specific paging on SQL Server, Oracle, Athena and Trino.

Each MCP process runs at most five SQL statements at once, with a 30-second execution deadline. TiDB analytical snapshots may lag writes by up to five seconds. D1 and libSQL check the compiled SQLite plan before execution. BigQuery sets a 1 GB billed-byte ceiling and a 30-second job timeout. Cancellation of an accepted cloud job depends on the provider. Athena and Snowflake queries can incur costs even when few rows are returned. Configure limits in your workgroup or warehouse.

For `browse_catalog` and `read_entity`, follow `hasMore` even on an empty page. Send `nextCursor` back as `cursor` when present, otherwise send `nextOffset` as `offset`. Keep the connection, entity or parent, and search unchanged. Current SQL connectors use offsets and reject cursors.

For `read_entity`, the byte budget may shorten a page; a single row that cannot fit by itself is skipped with `truncated: true` and an advancing `nextOffset`, so later rows remain accessible. The desktop shows a warning for these omissions. The smoke checks cover oversized BLOB/text rows through real SQLite/MCP and D1/BigQuery API fixtures.

## Existing users

The native app reads the existing `~/.basedeck/config.json` and AES-GCM credential format. Before its first configuration write, it saves an exact `config.json.pre-native-<timestamp>` backup. It preserves connection IDs and unknown settings. Windows can read the old Credential Manager target format. Missing encryption keys fail without replacing them.

macOS reads each legacy Keychain item once through the compatibility path, then copies the same value into `com.zoubingwu.basedeck.native`, owned by the native app. Subsequent reads and all new writes use MyGo's native Security.framework API. Original items stay in `com.zoubingwu.basedeck` for rollback. The AES-GCM format stays unchanged; the master key is cached in memory during the app session.

The first legacy read or a locked login keychain may still require macOS authorization. A stable Developer ID signature is required for macOS to recognize updated builds as the same app; an ad-hoc signature changes with the executable and can trigger another prompt after rebuilding. Release builds use a stable Developer ID. Ordinary local builds use ad-hoc signing. This does not bypass Keychain access controls.

Appearance now uses only light and dark palettes, with an optional System selector. Existing light/dark/system preferences carry over; old named themes no longer affect the interface.

Existing saved SQL and agent history are left on disk, but are not part of the native workspace. To roll back, quit BaseDeck, reinstall the previous release and restore the backup if needed. Do not run the old and native app against the same configuration concurrently.

## Releases

`mygo.json` pins the app identity, version and update public key. `package.json` carries the same product version for the website/release metadata. Never replace the update key after shipping without a deliberate key-rotation migration.

```sh
go run ./cmd/package-release -platform darwin/arm64
go run ./cmd/package-release -platform darwin/amd64
go run ./cmd/package-release -platform windows/amd64
go run ./cmd/package-release -platform linux/amd64
go run ./cmd/package-release -platform linux/arm64
```

Set `MYGO_UPDATER_PRIVATE_KEY`, or `BASEDECK_UPDATE_KEY_FILE` pointing at the persistent private key. On the author's Mac, the default file is `~/Library/Application Support/BaseDeck/release-keys/mygo-update.key`. No private key belongs in this repository. The release workflow reads `MYGO_UPDATER_PRIVATE_KEY` from GitHub Actions secrets. Windows installers need NSIS; MyGo downloads it on Windows when absent.

Packaging verifies the native archive signature before producing public artifacts. `artifacts/` contains native signed manifests/archives, versioned public downloads and legacy `stable-<platform>-<arch>-update.json` / `.tar.zst` feeds. Existing Electrobun apps download a full native replacement. The signed Windows update includes `launcher.exe` beside `BaseDeck.exe`. This replaces iconless launchers from earlier migrations and preserves shortcuts targeting `bin/launcher.exe`. Keep shipping the launcher because MyGo removes previously managed files omitted from a later update. macOS preserves the bundle identifier and app name.

Linux ships the signed MyGo archives directly, with one shared `install.sh` and an update manifest per architecture. Run `sh install.sh` beside the matching archive as a regular user to install the desktop entry and `~/.local/bin/basedeck`. The app needs GTK 3 and a Secret Service provider for saved credentials. Linux has no legacy migration feed.

The Windows installer also closes the old stable installation before installing and updates an existing desktop shortcut. Prefer the in-app update path to preserve pinned shortcuts pointing directly at the old launcher.

Native builds use MyGo to check the public GitHub Releases feed and verify signed updates. The website serves public update metadata for older Electrobun clients.

Push a `vX.Y.Z` tag on the master branch to publish from this repository. The Release workflow verifies five builds, publishes a GitHub Release and syncs its metadata to the website. Configure the same `RELEASE_SYNC_SECRET` in GitHub Actions and the Cloudflare Worker. Rerun a failed sync job without rebuilding. Version 0.34.5 is the final update also available from the old release repository.

macOS release builds require the Developer ID Application identity in the login keychain. Set `APPLE_TEAM_ID` if multiple teams are available. Run `xcrun notarytool store-credentials BaseDeck --team-id TEAM_ID --apple-id EMAIL` once and enter an app-specific password at the prompt. The release build signs the app with hardened runtime and a secure timestamp, submits it to Apple, and staples the ticket before MyGo signs the update archive.

The two macOS release jobs import the identity into temporary keychains using Actions secrets `MACOS_CERTIFICATE_P12` (base64-encoded PKCS#12), `MACOS_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_TEAM_ID` and `APPLE_APP_PASSWORD`. Each job submits its signed ZIP once and saves the ZIP and submission receipt as separate workflow artifacts. Only artifacts named `release-*` reach the release.

Configure GitHub environment wait timers before the first release. Use `notary-3m`, `notary-15m`, `notary-90m`, `notary-360m` and `notary-720m` with the matching number of minutes. No runner is allocated during these waits. Each check queries both submissions. Both must be accepted before the workflow staples the saved apps, signs the update archives and checks the extracted apps with Gatekeeper.

If a status check or packaging fails, choose **Re-run failed jobs** while the artifacts are available. If the last check still reports pending, wait for acceptance before retrying. The last check uses the three-minute timer on a retry. A fresh dispatch or a full rerun builds and submits again. For tags predating this workflow, dispatch from master with the original tag to use the current packaging scripts with the tagged app source.

Windows installers remain unsigned. Update archives have separate Ed25519 signatures.

## Website

The Astro + Cloudflare site stays under `website/`, with telemetry and release APIs. Website development and maintenance need Node.js and pnpm. Desktop builds use Go and a native C toolchain.

```sh
fnm install
fnm use
corepack enable
pnpm install --frozen-lockfile
pnpm dev:website
pnpm typecheck
pnpm test:website
pnpm build:website
```

The existing website checks run with Vitest and Node's SQLite API. Run `pnpm telemetry:report --help` for report options. Telemetry reports default to remote D1. Direct script execution uses `node website/scripts/<script>.ts` and defaults to local D1.

## License

BaseDeck is licensed under the [Apache License 2.0](LICENSE). Third-party dependencies and sample datasets retain their respective licenses.
