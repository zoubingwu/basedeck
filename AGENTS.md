# BaseDeck Architecture

## Runtime

- Desktop shell: Electrobun (`src/bun/index.ts`)
- Backend services: Bun + TypeScript with manifest-driven connector gateway and agent provider adapters (`src/bun/services`)
- Frontend: React + Vite (`src/mainview`)
- Marketing website: Astro + Cloudflare Pages Functions (`website/`)
- Frontend UI state: Zustand app-shell/workspace stores (`src/mainview/stores`)
- Shared app identity: `src/shared/app-identity.ts`
- Shared contracts: `src/shared/contracts.ts`
- Shared app error codes/helpers: `src/shared/app-errors.ts`
- Shared RPC schema: `src/shared/rpc-schema.ts`

## Data Model and Persistence

- Config file (settings, non-sensitive connection fields, and encrypted connection secret payloads): `~/.basedeck/config.json`
- Saved SQL files are stored per connection under `~/.basedeck/saved-sql/<connectionId>/`; nested subdirectories are allowed and mirrored in the Saved tree
- Prepared auto-update state for downloaded-but-not-yet-applied updates: `~/.basedeck/prepared-update.json`
- Global agent provider preference (`codex` or `claude`) is stored in `~/.basedeck/config.json`
- Desktop license activation state (email, license key, instance id, validation timestamps, and update entitlement state) is stored in `~/.basedeck/config.json`
- macOS Keychain stores one shared master encryption key under service `com.zoubingwu.basedeck` and fixed account `BaseDeck`
- Encrypted schema-aware agent context cache: `~/.basedeck/schema-context/<connectionId>.json.enc`, encrypted with the shared app master key
- Website billing/entitlement state (Lemon webhook events, orders, licenses, activations, and GitHub release metadata): Cloudflare D1 binding `BILLING_DB`
- Metadata schema index cache: in-memory per process (rebuilt after reconnect/restart)
- Log file: `~/.basedeck/basedeck.log`
- Codex managed project MCP config: `~/.basedeck/.codex/config.toml`
- Claude MCP config is injected at launch with `--mcp-config`
- AI provider transcript restore reads local Codex sessions from `~/.codex/sessions` and Claude project logs from `~/.claude/projects`

## Release Topology

- Source repository: `zoubingwu/basedeck` (intended private source of truth)
- Public artifact repository: `zoubingwu/basedeck-releases`
- Source release trigger: `.github/workflows/publish.yml` dispatches the public repo on `v*` tags by commit SHA
- Public release build: companion repo workflow `.github/workflows/release.yml` checks out the source repo and publishes GitHub Releases
- Stable macOS release finalization: `scripts/macos-finalize-release.sh` re-signs the inner update tar app bundle and the outer self-extracting wrapper with a single final ad-hoc signing pass, then rebuilds the DMG and patch artifacts from the finalized tarball
- Stable updater URL: `BASEDECK_RELEASE_BASE_URL` should resolve to the public repo `releases/latest/download` endpoint
- Paid-update entitlement metadata is pushed by CI into `BILLING_DB.app_releases` through the website internal release-sync endpoint; do not rely on GitHub `/releases/latest` ordering for billing decisions

## RPC and Events

- Bun RPC handlers: `src/bun/rpc.ts` (typed by `AppRPCSchema`)
- Renderer bridge: `src/mainview/bridge/index.ts` (`api` request facade + `onEvent` listener)
- Event forwarding: `src/bun/events.ts` via `webview.rpc.send[...]`
- `agent:run:event` carries provider-normalized events, not raw CLI JSON lines
- `agent.startRun` accepts structured `uiContext`; the renderer may attach a hidden first-turn explorer summary, while Bun still owns the final agent prompt template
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
- Provider adapters may see provider-specific MCP names such as `mcp__<server>__<tool>`, but every normalized agent event outside `src/bun/services/agent-providers/` must use canonical BaseDeck tool names from `src/shared/contracts.ts` (`MCP_TOOL_NAMES`).
- Renderer/store/tests outside provider adapter coverage must never hardcode provider-specific MCP tool prefixes; use canonical names and shared helpers only.
- Tools:
  - `get_connection_info`: active connection identity + capabilities + version
  - `browse_catalog`: browse catalog structure; without a scope selector returns a two-level scope/entity tree capped at 500 total entities, with a scope selector returns up to 500 entities under that scope
  - `get_entity_schema`: resolve schema/relational traits for one entity reference
  - `execute_sql`: execute one SQL statement (writes require approval; optional `description` and `namespace`, D1 uses `accountId:databaseId`)
- Run-scoped MCP discovery cache:
  - scope list cache TTL: 30 seconds
  - entity list cache TTL: 30 seconds per scope
  - invalidation: successful write SQL execution clears discovery caches for that run

## Directory Map

- `docs/plans/`: approved design docs and implementation plans for upcoming changes
- `src/index.ts`: app entrypoint
- `src/bun/`: desktop bootstrap, window lifecycle, app metadata, event forwarding, and typed RPC entrypoints
- `src/bun/index.ts`: main Electrobun bootstrap, window creation, and lifecycle persistence
- `src/bun/rpc.ts`: Bun-side RPC handlers and service wiring
- `src/bun/services/`: config, sessions, connectors, metadata, updater, logging, provider adapters, and agent/MCP orchestration
- `src/bun/services/prepared-update-state-service.ts`: persists the latest downloaded updater payload metadata so restart can restore the "ready to install" state without re-downloading
- `src/bun/services/agent-history-service.ts`: restores the latest local Codex/Claude conversation snapshot for the AI panel
- `src/bun/services/app-secret-crypto-service.ts`: shared master-key encryption plus the once-per-launch local-auth gate before saved secret reuse
- `src/bun/services/device-id-service.ts`: stable local device-id resolution using Keychain-backed persistence with macOS machine-id fallback for license instance reuse
- `src/bun/services/agent-provider-adapter.ts`: Bun-side provider adapter contract for local CLI agents
- `src/bun/services/agent-providers/`: Codex and Claude CLI launch/parsing adapters that normalize provider event streams
- `src/bun/services/connection-credential-service.ts`: saved connection persistence, stored secret resolution, and decrypt-on-connect/test flow
- `src/bun/services/desktop-license-service.ts`: local Pro license persistence plus website activation/validation/update-authorization bridge for the desktop app
- `src/bun/services/smoke-test-config-service.ts`: reads per-bundle smoke-test overrides from app Resources so generated local test apps can carry their own website and license fixtures
- `src/bun/services/schema-context-cache-service.ts`: encrypted per-connection schema/sample cache used to inject schema-aware Markdown context into agent runs
- `src/bun/services/saved-query-service.ts`: local file-backed Saved SQL list/read/save/delete service under `~/.basedeck/saved-sql`
- `src/bun/connectors/`: manifest-backed connector implementations for supported backends
- `src/bun/utils/`: shared connector and SQL helper utilities
- `src/mainview/`: React renderer app shell
- `src/mainview/main.tsx`: renderer entrypoint
- `src/mainview/bridge/index.ts`: typed Electrobun RPC client (`api`) + typed event subscription (`onEvent`)
- `src/mainview/components/`: renderer UI surfaces for welcome, workspace, title bar, tabs, tables, settings, and AI panel
- `src/mainview/components/MainDataView.tsx`: main workspace shell with explorer, center pane, status bar, and AI sidebar split layout
- `src/mainview/components/AIPanel.tsx`: AI chat panel with SQL approval controls and SQL snapshot links
- `src/mainview/components/SavedQueryTabPanel.tsx`: Saved SQL viewer with explicit Run/Delete actions and write-query confirmation
- `src/mainview/components/SQLResultView.tsx`: shared SQL/result renderer reused by snapshots and Saved SQL tabs
- `src/mainview/components/SettingModal.tsx`: desktop preferences for theme, AI provider, and Pro license activation/validation
- `src/mainview/components/TitleBar.tsx`: custom draggable title bar with double-click maximize toggle
- `src/mainview/hooks/`: renderer data/query composition hooks for explorer, entity data, table state, updater state, and agent session bridging
- `src/mainview/lib/`: renderer-only helpers for explorer tree shaping, agent UI context generation, and agent event/session normalization
- `src/mainview/lib/explorer-tree.ts`: shared renderer tree node shape used by explorer state and prompt-context formatting
- `src/mainview/lib/agent-ui-context.ts`: builds the hidden first-turn explorer Markdown summary injected into agent runs when the current explorer tree is fully loaded
- `src/mainview/stores/`: Zustand stores for app-shell and workspace state
- `src/mainview/stores/workspace-store.ts`: persisted workspace layout plus session-scoped tabs, active routing, and AI/tool-call/chat state
- `src/shared/`: shared contracts, RPC schema, and cross-runtime pure helpers between Bun and renderer
- `src/shared/app-identity.ts`: single source of truth for app branding, config paths, env names, and MCP identity strings
- `src/shared/rpc-schema.ts`: source of truth for the Electrobun RPC contract
- `src/shared/coercion.ts`: shared unknown-to-record/string coercion helpers used by Bun and renderer
- `src/shared/options.ts`: shared pure option-reading helpers for `Record<string, unknown>` payloads, including string/boolean reads
- `src/shared/string-utils.ts`: shared pure string helpers safe across Bun and renderer
- `native/auth-prompt-macos/`: standalone macOS local-auth helper executable and build scripts
- `native/keychain-macos/`: Node-API macOS Keychain addon and build scripts
- `scripts/`: local developer utility scripts, including disposable database bootstrap helpers and the Bun/TypeScript smoke updater runner that keeps local smoke services in the foreground until interrupted
- `scripts/macos-finalize-release.sh`: finalizes stable macOS release artifacts after Electrobun packaging by re-signing inner and outer app bundles, rebuilding the DMG, and regenerating finalized patch assets
- `scripts/sync-release-metadata.mjs`: posts GitHub Release payloads from CI to the website internal release-sync endpoint
- `website/`: Astro marketing website used for the public landing and pricing pages
- `website/migrations/`: Cloudflare D1 SQL migrations for website billing and entitlement state
- `website/src/layouts/MarketingLayout.astro`: shared marketing shell with global nav and footer
- `website/src/lib/marketing-content.ts`: shared landing-page, pricing, and FAQ copy data
- `website/src/lib/server/`: server-only website utilities for runtime env access, D1 billing persistence, Lemon Squeezy API/webhook handling, and CI-driven release metadata sync
- `website/src/styles/marketing.css`: shared marketing-site styles
- `website/src/pages/api/`: Astro API routes for Lemon checkout/webhooks, internal release sync, license activate/validate/deactivate, and update checks
- `website/src/pages/index.astro`: public landing page
- `website/src/pages/download.astro`: download relay page that forwards visitors to the latest packaged release asset
- `website/src/pages/pricing.astro`: pricing page with FAQ
- `website/src/pages/billing/`: purchase success/cancel landing pages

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
