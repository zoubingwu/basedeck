# BaseDeck

BaseDeck is a local desktop data workspace built with Electrobun, Bun, React, and Vite. It combines a schema explorer, paginated data tabs, SQL execution, and an AI side panel powered by local CLI agents.

Today it supports MySQL, TiDB, PostgreSQL, SQLite, BigQuery, and Cloudflare D1. The AI provider is selectable at runtime and currently supports Codex CLI and Claude Code.

## What It Does

- Browse namespaces, datasets, schemas, tables, and views from one desktop shell.
- Open entity tabs and inspect paginated row data without leaving the app.
- Run SQL directly against the active connection.
- Hand SQL and exploration tasks to a local AI agent through a BaseDeck-managed MCP bridge.
- Require explicit UI approval before write SQL executes from the AI panel.
- Persist connection profiles, window state, theme, and preferred agent provider.
- Warm metadata in the background after connect and reuse encrypted schema-aware prompt context across sessions.

## Supported Connectors

| Connector | Category | Configuration | Notes |
| --- | --- | --- | --- |
| MySQL | SQL | `host`, `port`, `user`, `password`, `dbName`, `useTLS` | Connection URL import supported. |
| TiDB | SQL | `host`, `port`, `user`, `password`, `dbName`, `useTLS` | Defaults to port `4000` and TLS enabled. Connection URL import supported. |
| PostgreSQL | SQL | `host`, `port`, `user`, `password`, `dbName`, `useTLS` | Connection URL import supported. |
| SQLite | File | `filePath` | Uses a native file picker in the desktop shell. |
| BigQuery | Analytics | `projectId`, `location`, `authType`, optional service account material | Supports ADC, inline service account JSON, or a service account key file path. |
| Cloudflare D1 | SQL | `apiToken`, optional `accountId`, optional `databaseId` | Can auto-discover accessible accounts and databases when IDs are omitted. |

All current connectors expose SQL execution, schema inspection, pagination, and metadata extraction through the shared connector gateway.

## AI Model Integration

BaseDeck does not ship its own hosted agent backend. It launches a local CLI agent and exposes the active database through a run-scoped MCP server.

### Providers

- Codex CLI
- Claude Code

### MCP tools exposed to the agent

- `get_connection_info`
- `browse_catalog`
- `get_entity_schema`
- `execute_sql`

### Important behavior

- The MCP bridge listens on `127.0.0.1` with an ephemeral bearer token per run.
- Codex is configured through a BaseDeck-managed block in `~/.basedeck/.codex/config.toml`.
- Claude receives strict MCP configuration inline through `--mcp-config`.
- Write SQL from the AI panel pauses for explicit approval before execution.
- The agent prompt includes connection summary, focused entity, database version, explorer context, and encrypted schema-context memory when available.
- Explorer context is injected only when the renderer tree is fully loaded.

## Download

Latest packaged releases are published from the public artifact repository:

- [zoubingwu/basedeck-releases](https://github.com/zoubingwu/basedeck-releases/releases)

Current release automation is macOS-first.

## Runtime Requirements

### End users

- macOS is the first-class target in the current build and release pipeline.
- Install either Codex CLI or Claude Code if you want to use the AI panel.
- BigQuery ADC mode expects one of:
  - `GOOGLE_OAUTH_ACCESS_TOKEN`
  - `GOOGLE_APPLICATION_CREDENTIALS`
  - `gcloud auth application-default print-access-token`
- Cloudflare D1 requires an API token with D1 permissions.

### Developers

- Bun `1.3.10+`
- Node.js available on `PATH`
- macOS with Xcode Command Line Tools for native helper builds

Node is required because the macOS Keychain addon locates Node-API headers from the installed `node` binary during `build:native:keychain`.

## Using The App

### Connections

- Create and save named connection profiles from the welcome screen.
- Test a connection before saving it.
- Import MySQL, TiDB, and PostgreSQL profiles from a connection URL such as `mysql://user:password@host:3306/dbname?tls=true`.
- Edit saved connections without retyping unchanged secrets.
- On macOS, secret fields are stored in Keychain and blanked from the UI payload after save.

### Preferences

- Theme mode: `light`, `dark`, or `system`
- Base theme: selectable renderer theme pack
- Agent provider: `codex` or `claude`

Changing the agent provider clears the current AI conversation by design.

### Workspace

- Left pane: explorer tree
- Center pane: entity data tabs and SQL result snapshot tabs
- Right pane: AI panel
- Bottom status bar: activity log, update state, AI toggle, preferences, disconnect

## Storage And Security

### Files and system storage

| Location | Purpose |
| --- | --- |
| `~/.basedeck/config.json` | Settings, non-sensitive connection fields, and encrypted connection secret payloads |
| macOS Keychain service `com.zoubingwu.basedeck` | Shared master encryption key under fixed account `BaseDeck` |
| `~/.basedeck/schema-context/<connectionId>.json.enc` | Encrypted schema-aware prompt context cache |
| `~/.basedeck/basedeck.log` | Application log output |
| `~/.basedeck/.codex/config.toml` | Codex MCP configuration managed by BaseDeck |

### Security model

- On macOS, BaseDeck stores one master AES-256-GCM key in the macOS Keychain and encrypts all persisted sensitive data before writing it to disk.
- Saved connection secrets are encrypted into `config.json`; schema-context snapshots are encrypted on disk with the same master key.
- The first time a saved connection needs stored secrets after app launch, BaseDeck asks macOS to verify the user with Touch ID or device password, then reuses the in-memory master key for later reconnects in that app session.
- Write SQL initiated by the AI panel requires explicit approval.

For non-macOS development environments, secret storage falls back to inline plaintext because the native keychain path is macOS-specific.

## Development

### Install dependencies

```bash
bun install
```

### Run the desktop app

```bash
bun run dev
```

This performs a full local build first:

- `bun run build:native:keychain`
- `vite build`
- `electrobun build`

Then it starts `electrobun dev` against bundled `views://` assets.

### Run with renderer HMR

```bash
bun run dev:hmr
```

This starts:

- Vite on `http://127.0.0.1:5173`
- Electrobun in dev mode

At runtime, the Bun shell probes the Vite server first. If it is not reachable, it falls back to bundled views.

### Useful scripts

```bash
bun run build:web
bun run build:native:auth-prompt
bun run build:native:keychain
bun run build
bun run build:mac
bun run build:mac:stable:raw
bun run finalize:mac:stable
bun run build:mac:stable
bun run typecheck
bun run lint
```

## Build And Packaging

### Generic build

```bash
bun run build
```

### macOS package

```bash
bun run build:mac
```

### Stable macOS build for auto-update

```bash
BASEDECK_RELEASE_BASE_URL="https://github.com/zoubingwu/basedeck-releases/releases/latest/download" \
bun run build:mac:stable
```

`electrobun.config.ts` reads `BASEDECK_RELEASE_BASE_URL` when present so packaged builds can point at the public release repository for updater metadata.
`build:mac:stable` runs the raw Electrobun build first, then `scripts/macos-finalize-release.sh` finalizes the release by ad-hoc signing the inner update app bundle and the outer self-extracting wrapper, regenerating the DMG from that finalized wrapper, and rebuilding any delta patch against the finalized tarball.

### Packaging notes

- App identifier: `com.zoubingwu.basedeck`
- App version comes from `package.json`
- Packaging icon source: `assets/icon.iconset`
- Native outputs copied into the app bundle:
  - `native/keychain-macos/build/Release/keychain.node`
  - `native/auth-prompt-macos/build/Release/BaseDeck`
- Stable macOS releases are finalized from the generated wrapper app in `build/stable-macos-<arch>/` and then republished into `artifacts/`

## Repository Map

- `src/index.ts`: app entrypoint
- `src/bun/`: desktop bootstrap, RPC handlers, events, updater wiring, services
- `src/bun/connectors/`: connector implementations and manifests
- `src/bun/services/agent-providers/`: Codex and Claude CLI adapters
- `src/mainview/`: React renderer app shell
- `src/mainview/components/`: explorer, tables, tabs, settings, AI panel, status UI
- `src/mainview/stores/`: Zustand state for shell and workspace
- `src/shared/`: contracts, RPC schema, and cross-runtime helpers
- `native/`: macOS Keychain addon and local-auth helper build scripts
- `docs/plans/`: design and implementation plans

## Architecture Notes

- Desktop shell: Electrobun
- Backend services: Bun + TypeScript
- Frontend: React + Vite
- UI state: Zustand
- Typed bridge contract: `src/shared/rpc-schema.ts`
- Typed Bun-side handlers: `src/bun/rpc.ts`

### Runtime flow

1. Electrobun boots the Bun process and creates the main window.
2. The renderer talks to Bun through the typed RPC bridge.
3. Connector implementations provide schema browsing, entity reads, and SQL execution.
4. After connect, metadata extraction warms explorer and schema context in the background.
5. The AI service launches Codex CLI or Claude Code and exposes the active connection over MCP.
6. Provider-specific event streams are normalized before they reach renderer state.

### Update behavior

- Auto-update checks run only for non-dev channels with a configured updater base URL.
- The renderer checks on startup and then every 8 hours.
- A downloaded update transitions the status bar into a restart-to-install state.

## Release Topology

- Source repository: `zoubingwu/basedeck`
- Public artifact repository: `zoubingwu/basedeck-releases`
- Source tags matching `v*` trigger `.github/workflows/publish.yml`
- The workflow resolves the tagged commit SHA and dispatches the public release workflow by commit
- Stable updater builds should point `release.baseUrl` at the public repo `releases/latest/download` endpoint

### Release automation inputs

- Required secret: `BASEDECK_PUBLIC_RELEASE_REPO_TOKEN`
- Optional repo variable: `BASEDECK_PUBLIC_RELEASE_REPOSITORY`

## Environment Variable Overrides

These are useful when developing locally or debugging packaged builds.

| Variable | Purpose |
| --- | --- |
| `BASEDECK_CODEX_PATH` | Override the `codex` executable path |
| `BASEDECK_CLAUDE_PATH` | Override the `claude` executable path |
| `BASEDECK_KEYCHAIN_NODE_PATH` | Override the native macOS keychain addon path |
| `BASEDECK_AUTH_PROMPT_PATH` | Override the local-auth helper path |
| `BASEDECK_RELEASE_BASE_URL` | Override Electrobun updater base URL |
| `GOOGLE_OAUTH_ACCESS_TOKEN` | Supply a BigQuery ADC token directly |
| `GOOGLE_APPLICATION_CREDENTIALS` | Point BigQuery ADC at a service account JSON file |

## Quality Gates

Every code change should pass both commands before commit:

```bash
bun run typecheck
bun run lint
```

`bun run lint` currently runs `biome check src/ --fix`, so it may rewrite files.
