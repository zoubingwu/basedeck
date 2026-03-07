# VeloDeck Architecture Mirror

## Runtime

- Desktop shell: Electrobun (`src/bun/index.ts`)
- Backend services: Bun + TypeScript with manifest-driven connector gateway (`src/bun/services`)
- Frontend: React + Vite (`src/mainview`)
- Frontend UI state: Zustand app-shell/workspace stores (`src/mainview/stores`)
- Shared contracts: `src/shared/contracts.ts`
- Shared RPC schema: `src/shared/rpc-schema.ts`

## Data Model and Persistence

- Config file (non-sensitive settings and connection fields): `~/.velodeck/config.json`
- macOS Keychain service for sensitive connection fields: `com.zoubingwu.velodeck`
- Metadata schema index cache: in-memory per process (rebuilt after reconnect/restart)
- Log file: `~/.velodeck/velodeck.log`
- Agent project MCP config: `~/.velodeck/.codex/config.toml`

## RPC and Events

- Bun RPC handlers: `src/bun/rpc.ts` (typed by `AppRPCSchema`)
- Renderer bridge: `src/mainview/bridge/index.ts` (`api` request facade + `onEvent` listener)
- Event forwarding: `src/bun/events.ts` via `webview.rpc.send[...]`
- Event names:
  - `connection:established`
  - `connection:disconnected`
  - `app:settings:requested`
  - `agent:run:event`
  - `agent:run:status`
  - `agent:sql:approval:requested`
  - `agent:sql:approval:resolved`
  - `app:update:status`

## MCP Tool Surface

- MCP transport endpoint: `src/bun/services/agent-mcp-service.ts` (`/mcp`)
- Tools:
  - `velodeck_connection_info`: active connection identity + capabilities + version
  - `velodeck_namespace_list`: list namespace/database/schema nodes from connector explorer root
  - `velodeck_entity_list`: list table/view entities under a namespace
  - `velodeck_entity_schema_get`: resolve schema/relational traits for one entity reference
  - `velodeck_entity_read`: read rows from one entity with pagination inputs
  - `velodeck_sql_execute`: execute one SQL statement (writes require approval; optional `namespace`, D1 uses `accountId:databaseId`)
- Run-scoped MCP discovery cache:
  - namespace list cache TTL: 30 seconds
  - entity list cache TTL: 30 seconds per namespace
  - invalidation: successful write SQL execution clears discovery caches for that run

## Directory Map

- `docs/plans/`: approved design docs and implementation plans for upcoming changes
- `src/index.ts`: app entrypoint
- `src/bun/index.ts`: window lifecycle and app bootstrap
- `src/bun/events.ts`: event forwarding to renderer
- `src/bun/app-meta.ts`: app metadata constants sourced from package manifest
- `src/bun/services/config-service.ts`: config and user settings
- `src/bun/services/connection-credential-service.ts`: connection save/connect/test/delete orchestration with secret extraction, keychain resolution, and legacy plaintext migration
- `src/bun/services/connector-gateway-service.ts`: connector routing, capability exposure, explorer/data APIs, and SQL execution dispatch for SQL connectors
- `src/bun/services/connector-types.ts`: connector contracts (`DataConnector`, `SQLConnector`)
- `src/bun/services/connector-registry.ts`: manifest-driven connector registration and lookup
- `src/bun/services/secret-store.ts`: secret store abstraction + normalized secret-store error codes
- `src/bun/services/macos-keychain-secret-store.ts`: macOS Keychain-backed secret store using native module + external biometric auth helper
- `src/bun/services/plaintext-inline-secret-store.ts`: non-macOS placeholder secret-store implementation
- `src/bun/connectors/sql-mysql-family-base.ts`: MySQL-family shared implementation
- `src/bun/connectors/mysql-connector.ts`: MySQL connector
- `src/bun/connectors/tidb-connector.ts`: TiDB connector
- `src/bun/connectors/postgres-connector.ts`: PostgreSQL connector
- `src/bun/connectors/sqlite-connector.ts`: SQLite connector
- `src/bun/connectors/bigquery-connector.ts`: BigQuery connector
- `src/bun/connectors/d1-connector.ts`: Cloudflare D1 connector over HTTP API
- `src/bun/utils/bigquery-support.ts`: BigQuery connector auth/query helper utilities
- `src/bun/utils/d1-support.ts`: Cloudflare D1 API payload and identifier helper utilities
- `src/bun/utils/connector-node-id.ts`: explorer node id encode/decode helpers
- `src/bun/utils/connector-options.ts`: connector option parsing helpers
- `src/bun/utils/sql-types.ts`: SQL connector internal typed connection/table contracts
- `src/bun/utils/sql-utils.ts`: shared SQL quoting/normalization helpers
- `src/bun/services/metadata-service.ts`: metadata extraction + in-memory schema index cache (`entries` + in-flight de-dup + dirty invalidation)
- `src/bun/services/session-service.ts`: active connection state
- `src/bun/services/logger-service.ts`: file + stderr logging
- `src/bun/services/agent-service.ts`: codex exec runner + MCP wiring
- `src/bun/services/agent-mcp-service.ts`: local MCP bridge exposing connection discovery/data/schema/SQL tools + write approval flow
- `src/bun/services/agent-mcp-tooling.ts`: MCP tool catalog + SQL classification helper + shared MCP tool payload types
- `src/bun/services/updater-service.ts`: Electrobun updater orchestration (`check/download/apply`) + updater status event forwarding
- `src/mainview/main.tsx`: renderer entrypoint
- `src/mainview/bridge/index.ts`: typed Electrobun RPC client (`api`) + typed event subscription (`onEvent`)
- `src/mainview/lib/agent-session.ts`: renderer agent event parsing helpers for assistant messages, SQL tool calls, and stderr normalization
- `src/mainview/components/TitleBar.tsx`: renderer custom window title bar with Electrobun drag region and double-click maximize toggle
- `src/mainview/components/MainDataView.tsx`: renderer main workspace shell with explorer, VSCode-like tab strip, tab content router, and AI sidebar split layout
- `src/mainview/components/AIPanel.tsx`: store-backed AI chat panel with inline SQL approval controls and SQL snapshot links
- `src/mainview/components/WorkspaceTabStrip.tsx`: center-pane tab strip for entity tabs and SQL snapshot tabs
- `src/mainview/components/WorkspaceEmptyState.tsx`: empty workspace surface shown when no tabs are open
- `src/mainview/components/SQLSnapshotTabPanel.tsx`: SQL execution snapshot viewer for tool-call tabs
- `src/mainview/hooks/use-explorer-state.ts`: renderer explorer tree query/state hook for root nodes, children loading, and tree projection
- `src/mainview/hooks/use-agent-session-bridge.ts`: renderer bridge that normalizes agent run events into workspace-store chat/tool-call state
- `src/mainview/hooks/use-entity-data-query.ts`: renderer entity data query hook for paginated entity reads and loading state
- `src/mainview/hooks/use-entity-table-model.tsx`: renderer react-table model hook for entity rows, columns, and pagination wiring
- `src/mainview/hooks/use-entity-table-state.tsx`: renderer composition hook that joins entity query state with table-model state
- `src/mainview/hooks/use-updater-state.ts`: renderer updater polling/apply hook for app update status and status-bar messaging
- `src/mainview/stores/app-shell-store.ts`: renderer app shell zustand store (`currentView` + `connectionProfile`)
- `src/mainview/stores/workspace-store.ts`: renderer workspace zustand store for persisted layout plus session-scoped tabs, active tab routing, and AI tool-call/chat state
- `src/shared/rpc-schema.ts`: shared Electrobun RPC contract between Bun and renderer
- `native/keychain-macos/src/keychain.mm`: Node-API native addon for macOS Keychain reads/writes (Security.framework)
- `native/keychain-macos/build.sh`: native addon build script (`keychain.node`)
- `native/auth-prompt-macos/src/main.mm`: standalone macOS biometric auth helper executable (`VeloDeck`)
- `native/auth-prompt-macos/build.sh`: helper build script for macOS biometric auth prompt executable

## Removed Stack

- Wails runtime and generated `wailsjs` bindings
- Go backend (`main.go`, `app.go`, `services/*`, `go.mod`, `go.sum`)

## Frontend Testing Convention

- Add `data-testid` to every user-facing UI component's top-level DOM node.
- Also tag key DOM structures, especially scroll containers, drag/resize handles, virtualized lists, and primary action controls.
- Use kebab-case test ids prefixed with the component name, for example `ai-panel-scroll` and `workspace-tab-strip-tab`.
- For repeated list items, reuse one generic `data-testid` and attach stable `data-*` attributes such as `data-tab-id`, `data-node-id`, `data-message-id`, or `data-connection-id`.
- Prefer stable `data-*` attributes over dynamic test id strings so selectors remain predictable as content changes.
- Every new frontend feature must ship with matching `data-testid` coverage on its main component shell and critical interactive DOM nodes.

## Quality Gates

- For every future code change, both checks must pass before commit:
  - `bun run typecheck`
  - `bun run lint`
