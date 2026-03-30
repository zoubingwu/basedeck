# BaseDeck

BaseDeck is a local desktop data workspace for exploring databases, running SQL, and collaborating with local AI agents in one app.

The project is built around an Electrobun desktop shell, Bun backend services, a React + Vite renderer, and an Astro website under `website/`.

## What It Does

- Connects to multiple data backends, including MySQL, TiDB, PostgreSQL, SQLite, BigQuery, and Cloudflare D1
- Lets you browse catalogs, schemas, tables, and views
- Opens paginated data tabs and SQL result tabs inside the desktop app
- Exposes the active connection to local AI agents through an app-managed MCP bridge
- Requires explicit approval before AI-triggered write SQL executes

## Local Development

```bash
bun install
bun run dev
```

Useful commands:

```bash
bun run dev:website
bun run typecheck
bun run lint
bun run build
```

Notes:

- The desktop app is currently macOS-first
- Full local development expects Bun and Node.js on `PATH`
- The AI panel uses locally installed CLI agents such as Codex CLI or Claude Code

## Repository Layout

- `src/bun/` desktop bootstrap, backend services, connectors, and RPC
- `src/mainview/` React renderer
- `src/shared/` shared contracts and cross-runtime types
- `resources/skills/` bundled project skills
- `website/` marketing site and server routes

