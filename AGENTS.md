# BaseDeck Architecture

## Runtime

- Desktop shell: Electrobun (`src/bun/index.ts`)
- Backend services: Bun + TypeScript (`src/bun/services`, `src/bun/connectors`)
- Frontend: React + Vite (`src/mainview`)
- Marketing website: Astro + Cloudflare Workers (`website/`)
- Shared cross-runtime contracts: `src/shared/`

## Key Boundaries

- Bun-side RPC handlers live in `src/bun/rpc.ts`, typed by `src/shared/rpc-schema.ts`
- Renderer talks through `src/mainview/bridge/index.ts`
- Shared app identity, contracts, and error helpers live under `src/shared/`
- Workspace UI state is centered in `src/mainview/stores/workspace-store.ts`
- Provider adapters are isolated under `src/bun/services/agent-providers/`

## Persistence and External State

- App config: `~/.basedeck/config.json`
- Saved SQL files: `~/.basedeck/saved-sql/<connectionId>/`
- Prepared update state: `~/.basedeck/prepared-update.json`
- Encrypted schema context cache: `~/.basedeck/schema-context/<connectionId>.json.enc`
- Log file: `~/.basedeck/basedeck.log`
- Codex managed MCP config: `~/.basedeck/.codex/config.toml`
- Bundled project skills install to `~/.basedeck/.agents/skills/`
- Claude-compatible skill symlinks install to `~/.basedeck/.claude/skills/`
- Claude MCP config is injected at launch with `--mcp-config`
- macOS Keychain stores the shared master key under service `com.zoubingwu.basedeck` and account `BaseDeck`
- Windows Credential Manager stores the same shared master key identity for Windows builds through a bundled PowerShell bridge
- Website application data lives in Cloudflare D1 binding `BASEDECK_DB`
- Public telemetry writes are protected by Cloudflare binding `TELEMETRY_RATE_LIMITER`
- AI transcript restore reads local Codex sessions from `~/.codex/sessions` and Claude project logs from `~/.claude/projects`

## Agent and MCP Rules

- MCP transport endpoint: `src/bun/services/agent-mcp-service.ts` (`/mcp`)
- Normalized tool names outside provider adapters must use canonical BaseDeck names from `src/shared/contracts.ts` (`MCP_TOOL_NAMES`)
- Renderer, stores, and tests must never hardcode provider-specific MCP prefixes like `mcp__<server>__<tool>`
- Supported canonical tools:
  - `get_connection_info`
  - `browse_catalog`
  - `get_entity_schema`
  - `execute_sql`
  - `present_infographic`
- `execute_sql` write operations require approval
- Successful write SQL invalidates the run-scoped MCP discovery cache

## Important Events

- `connection:established`
- `connection:disconnected`
- `app:settings:requested`
- `agent:run:event`
- `agent:run:status`
- `agent:sql:approval:requested`
- `agent:sql:approval:resolved`
- `app:update:status`

## High-Value Files

- `src/bun/index.ts`: desktop bootstrap and window lifecycle
- `src/bun/rpc.ts`: Bun-side RPC entrypoints and service wiring
- `src/bun/services/`: config, sessions, connectors, metadata, updater, agent orchestration
- `src/bun/services/telemetry-service.ts`: pseudonymous installation and daily active reporting
- `src/bun/services/bundled-skill-service.ts`: bundled project skill install and Claude symlink sync
- `src/mainview/components/MainDataView.tsx`: main workspace shell
- `src/mainview/components/AIPanel.tsx`: AI chat panel and SQL approval UI
- `src/mainview/components/InfographicToolCallCard.tsx`: infographic tool-call rendering inside the AI panel
- `src/mainview/bridge/index.ts`: typed renderer bridge
- `src/mainview/stores/workspace-store.ts`: persisted workspace layout and AI/session state
- `src/mainview/lib/agent-ui-context.ts`: hidden first-turn explorer context generation
- `resources/skills/`: bundled project-level agent skills shipped with the app, including the `infographic` skill used by `present_infographic`
- `src/shared/contracts.ts`: shared contracts and MCP tool names
- `src/shared/rpc-schema.ts`: RPC source of truth
- `website/src/pages/api/`: billing, licensing, release sync, and update routes
- `scripts/package-macos-release.sh`: public macOS release packaging

## Release Topology

- Source repository: `zoubingwu/basedeck`
- Public artifact repository: `zoubingwu/basedeck-releases`
- Source release trigger: `.github/workflows/publish.yml`
- Public release build: companion repo workflow `.github/workflows/release.yml`
- Public macOS downloads should publish a versioned `BaseDeck-<version>-macos-<arch>.tar.gz` archive plus the stable updater artifacts used by in-app updates
- Public Windows downloads should publish a versioned `BaseDeck-<version>-windows-<arch>.exe` installer plus the stable updater artifacts used by in-app updates
- Paid-update entitlement metadata is synced into `BASEDECK_DB.app_releases`; do not rely on GitHub `/releases/latest` ordering for billing decisions

## Frontend Testing Convention

- Add `data-testid` to every user-facing UI component's top-level DOM node
- Tag key DOM structures such as scroll containers, resize handles, virtualized lists, and primary actions
- Use static literal kebab-case test ids prefixed by component name; do not build `data-testid` values with dynamic concatenation or interpolation
- For repeated items, reuse one generic `data-testid` and attach stable `data-*` attributes such as `data-tab-id`, `data-node-id`, `data-message-id`, or `data-connection-id`

## Repo Conventions

- `docs/` is for writing plans and specs, it is gitignored and SHOULD NOT be committed

## Quality Gates

- `bun run typecheck` for src/
- `bun run lint`
