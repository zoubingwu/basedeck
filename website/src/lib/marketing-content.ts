export const siteName = "BaseDeck";
export const siteOrigin = "https://basedeck.app";
export const repositoryUrl = "https://github.com/zoubingwu/basedeck";
export const releasePageUrl = `${repositoryUrl}/releases`;
export const licenseUrl = `${repositoryUrl}/blob/master/LICENSE`;
export const downloadUrl = "/download";
export const allDownloadsUrl = "/download/all";
export const guidesUrl = "/guides/";
export const privacyUrl = "/privacy/";

export const productDescription =
  "BaseDeck is a free, open-source database browser and local MCP server for PostgreSQL, MySQL, SQLite, TiDB, BigQuery, and Cloudflare D1.";

export const guides = {
  mcp: {
    href: "/guides/mcp-setup/",
    title: "Set up database access over MCP",
    description:
      "Connect Claude Code, Codex, Cursor, or another MCP client to the databases you saved in BaseDeck. Learn how to query data, approve row changes, and revoke access.",
  },
  queries: {
    href: "/guides/read-only-sql/",
    title: "Run read-only SQL queries over MCP",
    description:
      "Use BaseDeck’s query_readonly tool to join tables and summarize data. See an example query, database-specific syntax, and how to handle truncated results.",
  },
  sql: {
    href: "/guides/sql-connections/",
    title: "Connect to PostgreSQL, MySQL, or TiDB",
    description:
      "Import a connection URL or enter a host and port in BaseDeck. Configure TLS or an SSH tunnel, test the login, and find your tables.",
  },
  sqlite: {
    href: "/guides/sqlite/",
    title: "Open a SQLite file in read-only mode",
    description:
      "Browse a local SQLite database in BaseDeck, inspect columns and keys, export a page as CSV, and optionally share the file with an MCP client.",
  },
  bigquery: {
    href: "/guides/bigquery-json-key/",
    title: "Connect to BigQuery with a service account JSON key",
    description:
      "Create a Google Cloud service account, grant access to BigQuery datasets, import the JSON key into BaseDeck, and verify which tables you can browse.",
  },
  d1: {
    href: "/guides/cloudflare-d1-api-token/",
    title: "Connect to Cloudflare D1 with a read-only API token",
    description:
      "Create a Cloudflare API token with D1 Read permission, connect BaseDeck to an account or a single D1 database, and check access to your tables.",
  },
} as const;

export type Guide = (typeof guides)[keyof typeof guides];
export const guideList = Object.values(guides);

export const supportedDatabases = [
  { name: "MySQL", href: `${guides.sql.href}#mysql` },
  { name: "PostgreSQL", href: `${guides.sql.href}#postgresql` },
  { name: "BigQuery", href: guides.bigquery.href },
  { name: "SQLite", href: guides.sqlite.href },
  { name: "TiDB", href: `${guides.sql.href}#tidb` },
  { name: "Cloudflare D1", href: guides.d1.href },
] as const;
