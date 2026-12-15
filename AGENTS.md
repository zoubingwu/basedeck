# BaseDeck Architecture

## Runtime

- Desktop: Go + MyGo native `ui`, no WebView.
- Entry point: `cmd/basedeck/`; production builds use `mygo.json`.
- Domain types: `internal/model/`.
- Catalog, schema and bounded previews: `internal/connectors/`.
- Existing config, encrypted credentials and migration: `internal/storage/`.
- External MCP with per-write approval: `internal/mcpserver/`.
- Native interface: `internal/desktop/`.
- Native updates: MyGo signed GitHub Releases feed in `mygo.json`.
- Marketing website and cloud services: Astro + Cloudflare under `website/`.

## Boundaries

- Preserve the pre-native UI layout: 28px macOS title bar, catalog-only sidebar, entity tab strip, edge-to-edge table and 28px bottom status bar. Keep the connection card welcome screen and two-pane Preferences dialog. Do not redesign navigation or introduce a new toolbar during this rewrite.
- Use only restrained light/dark palettes inspired by Linear: neutral surfaces, subtle borders and quieter navigation. System appearance selects between these two palettes; do not restore named themes.
- No built-in AI runtime, SQL workbench or arbitrary SQL tools.
- Support connector-owned metadata SQL, bounded analytical SELECTs and approved INSERT, UPDATE or DELETE statements. Validate SQL for the saved connection kind and pass accepted SQL to the backend verbatim. Enforce execution and output budgets separately.
- Do not add column virtualization in this release. Use MyGo's built-in row-virtualized table.
- Run I/O off the UI thread and apply state changes through `Window.Update`.
- Call `Context.Key` before constructing stateful MyGo widgets.
- Keep MCP connection identity independent of UI selection. Recheck access for every call.
- MCP tools: `list_connections`, `get_connection_info`, `browse_catalog`, `inspect_entity`, `read_entity`, `query_sql`, `execute_sql`. Require fresh MCP form approval for the exact connection and SQL on every `execute_sql` call.
- Never expose decrypted connection options through MCP or logs.
- Use on-demand metadata and bounded previews, without automatic exact row counts or full-catalog indexing.

## Persistence and Migration

- Preserve `~/.basedeck/config.json`, connection IDs and encrypted credentials.
- Back up legacy config before the first write, retaining unknown settings and legacy files.
- Legacy master key: service `com.zoubingwu.basedeck`, account `BaseDeck`.
- macOS copies legacy values once to service `com.zoubingwu.basedeck.native`; native Security.framework reads/writes own those items. Keep original items for rollback. Do not broaden Keychain ACLs or store the master key on disk.
- Read old AES-256-GCM envelopes without changing their format.
- Windows legacy targets are length-prefixed `BaseDeck:…`; MyGo targets use `service/account`. Keep compatibility reads.
- Never create a replacement master key when existing encrypted values cannot be unlocked.

## Release Topology

- Source and releases share `zoubingwu/basedeck`. Preserve `zoubingwu/basedeck-releases` as a read-only archive for clients through v0.34.4.
- Keep `mygo.json`, `package.json` and release notes at the same version.
- `cmd/package-release/` verifies native signed updates and produces old Electrobun migration feeds.
- `cmd/legacy-launcher/` preserves old Windows shortcuts.
- Preserve stable legacy artifact names alongside native manifests; never publish only one updater format.
- Provide free updates to all installations. Preserve the public update API response for older clients.
- Do not publish a release until platform builds and migration artifacts are verified.

## Verification

- Never add unit tests. Use meaningful smoke/integration checks and sparing native E2E.
- `go vet ./...`
- `go run ./cmd/smoke`
- `go build ./cmd/basedeck`
- Use Node.js from `.node-version` (via fnm) and pnpm from `package.json` for the website/toolchain.
- `pnpm typecheck`, `pnpm test:website` and `pnpm build:website` when changing the website/toolchain. Keep existing website checks runnable; do not add unit tests.
- Native UI automation is linked only with the `e2e` tag.
- `docs/` contains ignored plans and specs; do not commit it.
