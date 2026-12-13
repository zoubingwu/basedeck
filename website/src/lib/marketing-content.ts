export const siteName = "BaseDeck";
export const siteOrigin = "https://basedeck.app";
export const repositoryUrl = "https://github.com/zoubingwu/basedeck";
export const releasePageUrl = `${repositoryUrl}/releases`;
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

export const guides = [
  {
    href: "/guides/mcp-setup",
    title: "Connect an MCP client",
    description:
      "Set up read-only access for your AI tools and check what they can query.",
  },
  {
    href: "/guides/bigquery-json-key",
    title: "Connect to BigQuery",
    description:
      "Create a service account, grant read-only BigQuery access, download a JSON key, and import it into BaseDeck.",
  },
  {
    href: "/guides/cloudflare-d1-api-token",
    title: "Connect to Cloudflare D1",
    description:
      "Create a read-only token and choose which account or database to open.",
  },
] as const;
