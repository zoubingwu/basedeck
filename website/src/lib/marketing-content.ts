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
  "BaseDeck is a free, open-source database browser and local MCP server for PostgreSQL, MySQL, SQL Server, Oracle, DuckDB, BigQuery, and more.";

export const guides = {
  mcp: {
    href: "/guides/mcp-setup/",
    title: "Set up database access over MCP",
    description:
      "Connect Claude Code, Codex, Cursor, or another MCP client to the databases you saved in BaseDeck. Learn how to query data, approve SQL writes, and revoke access.",
  },
  queries: {
    href: "/guides/sql-queries/",
    title: "Run SQL queries over MCP",
    description:
      "Use BaseDeck’s query_sql tool to join tables and summarize data. See an example query, database-specific syntax, and how to handle truncated results.",
  },
  sql: {
    href: "/guides/sql-connections/",
    title: "Connect to SQL databases",
    description:
      "Choose your database, open a local file, or connect to a server or cloud warehouse. Find the port, credentials, and catalog settings for each type.",
  },
  sqlite: {
    href: "/guides/sqlite/",
    title: "Browse a SQLite file",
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
    title: "Connect to Cloudflare D1 with an API token",
    description:
      "Create a Cloudflare API token with D1 Read permission, connect BaseDeck to an account or a single D1 database, and check access to your tables.",
  },
} as const;

export type Guide = (typeof guides)[keyof typeof guides];
export const guideList = Object.values(guides);

export const supportedDatabases = [
  { name: "PostgreSQL", href: `${guides.sql.href}#postgresql` },
  { name: "MySQL", href: `${guides.sql.href}#mysql` },
  { name: "SQL Server", href: `${guides.sql.href}#sqlserver` },
  { name: "Oracle", href: `${guides.sql.href}#oracle` },
  { name: "SQLite", href: guides.sqlite.href },
  { name: "DuckDB", href: `${guides.sql.href}#duckdb` },
  { name: "MariaDB", href: `${guides.sql.href}#mysql-compatible` },
  { name: "TiDB", href: `${guides.sql.href}#tidb` },
  { name: "SingleStore", href: `${guides.sql.href}#mysql-compatible` },
  { name: "CockroachDB", href: `${guides.sql.href}#postgres-compatible` },
  { name: "Greenplum", href: `${guides.sql.href}#postgres-compatible` },
  { name: "YugabyteDB", href: `${guides.sql.href}#postgres-compatible` },
  { name: "BigQuery", href: guides.bigquery.href },
  { name: "Snowflake", href: `${guides.sql.href}#snowflake` },
  { name: "Amazon Redshift", href: `${guides.sql.href}#redshift` },
  { name: "Amazon Athena", href: `${guides.sql.href}#athena` },
  { name: "Cloudflare D1", href: guides.d1.href },
  { name: "libSQL / Turso", href: `${guides.sql.href}#libsql` },
  { name: "ClickHouse", href: `${guides.sql.href}#clickhouse` },
  { name: "Trino", href: `${guides.sql.href}#trino` },
  { name: "StarRocks", href: `${guides.sql.href}#mysql-compatible` },
  { name: "Apache Doris", href: `${guides.sql.href}#mysql-compatible` },
  { name: "Vertica", href: `${guides.sql.href}#vertica` },
  { name: "InfluxDB 3", href: `${guides.sql.href}#influxdb` },
] as const;
