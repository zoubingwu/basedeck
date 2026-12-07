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

export const guides = [
  {
    href: "/guides/bigquery-json-key",
    label: "BQ",
    kicker: "BigQuery Setup",
    title: "Create a BigQuery JSON key for BaseDeck",
    description:
      "Create a service account, grant BigQuery access, download a JSON key, and import it into BaseDeck.",
  },
  {
    href: "/guides/cloudflare-d1-api-token",
    label: "D1",
    kicker: "Cloudflare D1 Setup",
    title: "Create a Cloudflare D1 API token for BaseDeck",
    description:
      "Create a Cloudflare API token with D1 access, copy optional account and database IDs, and paste it into BaseDeck.",
  },
] as const;

export const landingFeatures = [
  {
    kicker: "Credential Security",
    title: "Keep database credentials encrypted and out of AI prompts.",
    body: "BaseDeck protects saved credentials with encrypted storage and system credential store-backed master-key protection on supported desktop platforms. Sensitive secrets are not injected into AI prompts, so agents can help without receiving your passwords or keys.",
  },
  {
    kicker: "Data Exploration",
    title: "See the data clearly before you decide what to do.",
    body: "Browse databases, schemas, and tables in the explorer, then page through rows in the same workspace. It helps you understand unfamiliar data quickly before you write SQL or ask AI to act.",
  },
  {
    kicker: "AI Guardrails",
    title: "Give AI the right context without giving up control.",
    body: "BaseDeck injects relevant schema and workspace context into Codex or Claude runs, so agents start grounded in your database. When an agent moves from reading to writing, execution pauses for explicit approval.",
  },
] as const;

export const landingProofs = [
  {
    title: "Databases",
    body: "MySQL, PostgreSQL, BigQuery, SQLite, TiDB, and Cloudflare D1.",
    items: supportedDatabases,
  },
  {
    title: "Agents",
    body: "Works with local Codex CLI and Claude Code setups.",
    items: ["Codex CLI", "Claude Code"],
  },
  {
    title: "Secure by design",
    body: "Encrypted credential storage, AI access without credential exposure, and explicit approval before writes.",
    items: [
      "AI never receives database credentials",
      "Encrypted credential storage",
      "Explicit approval before writes",
    ],
  },
] as const;
