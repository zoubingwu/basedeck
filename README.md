## About

VeloDeck is a modern lightweight TiDB/MySQL client with an external local CLI agent. It currently supports Codex CLI and Claude Code, with the active provider selected in Preferences.

## Download

You can download the latest release from the [public releases repository](https://github.com/zoubingwu/velodeck-releases/releases).

## Tech Stack

- Desktop runtime: Electrobun
- Backend runtime: Bun + TypeScript
- Frontend: React + Vite
- Storage:
  - Non-sensitive settings/connection fields: `~/.velodeck/config.json`
  - Sensitive connection fields (macOS): Keychain (service: `com.zoubingwu.velodeck`)
  - Metadata schema index cache: in-memory only (rebuilt after app restart)

## Development

### Prerequisites

- Bun v1.3+
- macOS (first-class target in current release workflow)

### Install dependencies

```bash
bun install
```

### Run in dev mode

```bash
bun run dev
```

This builds renderer assets and starts Electrobun against bundled `views://` files.

### Run in HMR mode

```bash
bun run dev:hmr
```

This starts:

- Vite dev server on `http://127.0.0.1:5173`
- Electrobun desktop shell loading the dev server URL

## Build

### Build macOS package

```bash
bun run build:mac
```

### App icon in packaging (macOS)

- `electrobun.config.ts` uses `build.mac.icons = "icon.iconset"` as the packaging icon source.
- During build, Electrobun converts `icon.iconset` to `AppIcon.icns` inside the app bundle.
- Root `icon.icns` can be kept as an exported artifact, but Electrobun's build input is `icon.iconset`.

### Build macOS stable release artifacts (for auto-update)

```bash
VELODECK_RELEASE_BASE_URL="https://github.com/zoubingwu/velodeck-releases/releases/latest/download" \
bun run build:mac:stable
```

`electrobun.config.ts` uses `VELODECK_RELEASE_BASE_URL` when present, so stable builds can target a separate public release repository.

## Release Automation

- Source of truth stays in `zoubingwu/velodeck`.
- Public binaries and updater metadata are published from `zoubingwu/velodeck-releases`.
- Tagging `v*` in the source repo triggers `.github/workflows/publish.yml`, which dispatches the public repo build by commit SHA.
- Required source repo secret: `VELODECK_PUBLIC_RELEASE_REPO_TOKEN` with permission to call `repository_dispatch` on the public repo.
- Optional source repo variable: `VELODECK_PUBLIC_RELEASE_REPOSITORY` if the public repo name changes.

### Generic build

```bash
bun run build
```

## Notes

- Window size/position are persisted on close.
- Connection/session, metadata extraction, and app events are bridged through Electrobun RPC.
- Agent runs are executed through a Bun-side provider adapter layer.
- Codex uses local `codex exec --json`.
- Claude Code uses local `claude -p --output-format stream-json`.
- Agent SQL workflows rely on VeloDeck MCP tools directly (no generated `db-index` skill).
