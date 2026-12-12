export const siteName = "BaseDeck";
export const siteOrigin = "https://basedeck.app";
export const releasePageUrl =
  "https://github.com/zoubingwu/basedeck-releases/releases";
export const downloadUrl = "/download";
export const allDownloadsUrl = "/download/all";

export const supportedDatabases = [
  "MySQL",
  "PostgreSQL",
  "BigQuery",
  "SQLite",
  "TiDB",
  "Cloudflare D1",
] as const;

export const supportedMcpClients = [
  "Claude Code",
  "Codex",
  "Cursor",
  "VS Code",
  "Windsurf",
  "Zed",
  "Gemini CLI",
  "GitHub Copilot CLI",
  "OpenCode",
] as const;

export const guides = [
  {
    href: "/guides/mcp-setup",
    label: "MCP",
    kicker: "MCP Setup",
    title: "Connect your MCP client to BaseDeck",
    description:
      "Enable read-only MCP sharing in Preferences, register your AI client over local stdio, and review available tools and safety limits.",
  },
  {
    href: "/guides/bigquery-json-key",
    label: "BQ",
    kicker: "BigQuery Setup",
    title: "Create a BigQuery JSON key for BaseDeck",
    description:
      "Create a service account, grant read-only BigQuery access, download a JSON key, and import it into BaseDeck.",
  },
  {
    href: "/guides/cloudflare-d1-api-token",
    label: "D1",
    kicker: "Cloudflare D1 Setup",
    title: "Create a Cloudflare D1 API token for BaseDeck",
    description:
      "Create a read-only Cloudflare API token for D1, copy optional account and database IDs, and paste it into BaseDeck.",
  },
] as const;

export const landingFeatures = [
  {
    kicker: "Read-Only MCP",
    title: "Connect any MCP client without exposing credentials or write access.",
    body: "Enable MCP in Preferences to let Claude Code, Codex, Cursor, VS Code, Zed, and other MCP clients browse catalogs, inspect schemas, preview tables, and run bounded read-only analytical queries over stdio—even when the desktop app is closed. Writes are blocked by design, and one toggle revokes access across every session.",
  },
  {
    kicker: "Credential Security",
    title: "Keep database secrets encrypted and invisible to AI.",
    body: "Saved connections stay encrypted locally with system credential store-backed master-key protection. BaseDeck never exposes passwords, API tokens, or service account keys through MCP or logs.",
  },
  {
    kicker: "Native Workspace",
    title: "Browse schemas and preview data at native speed.",
    body: "Built as a lightweight native desktop app with no WebView overhead. Explore databases, inspect columns and keys, page through bounded table previews, copy cells, and export CSVs on demand—without automatic full-table counts.",
  },
] as const;

export const landingProofs = [
  {
    title: "Databases",
    body: "MySQL, PostgreSQL, BigQuery, SQLite, TiDB, and Cloudflare D1.",
    items: supportedDatabases,
  },
  {
    title: "MCP Clients",
    body: "One-click setup for detected clients, plus manual stdio config for any other MCP client.",
    items: supportedMcpClients,
  },
  {
    title: "Read-only by design",
    body: "Encrypted local credentials, strict read-only query validation, and bounded outputs with one-switch revocation.",
    items: [
      "Credentials never exposed via MCP",
      "Encrypted local storage",
      "Strict read-only enforcement",
      "Works over local stdio",
      "Bounded row & time limits",
    ],
  },
] as const;
