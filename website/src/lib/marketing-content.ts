export const siteName = "BaseDeck";
export const siteOrigin = "https://basedeck.app";
export const releasePageUrl =
  "https://github.com/zoubingwu/basedeck-releases/releases";
export const downloadUrl = "/download";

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
    body: "BaseDeck protects saved credentials with encrypted storage and macOS Keychain-backed access on macOS. Sensitive secrets are not injected into AI prompts, so agents can help without receiving your passwords or keys.",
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

export const pricingPlans = [
  {
    name: "Community",
    price: "Free",
    originalPrice: null,
    priceNote: null,
    badge: "Start here",
    description:
      "Try the full workflow, then upgrade only when the limits get in your way.",
    features: [
      "Core database workspace",
      "Schema-aware AI workflow",
      "Up to 2 open tabs",
      "Up to 2 saved connections",
    ],
    ctaLabel: "Download for macOS",
    ctaHref: downloadUrl,
    ctaExternal: false,
    ctaVariant: "secondary" as const,
    helperText: "Free to use with Community limits.",
  },
  {
    name: "Pro License",
    price: "$39",
    originalPrice: "$59",
    priceNote: "Early bird",
    badge: "One-time purchase",
    description:
      "Unlock the full workspace for daily use across multiple databases and projects.",
    features: [
      "Everything in Community",
      "Unlimited open tabs and saved connections",
      "Keep using the version you activate",
      "1 year of Pro updates included",
    ],
    ctaLabel: "Get Pro Access",
    ctaHref: "/api/lemonsqueezy/checkout",
    ctaExternal: false,
    ctaVariant: "primary" as const,
    helperText: "One-time purchase with one year of Pro updates included.",
  },
] as const;

export const pricingComparison = [
  {
    label: "Schema-aware Codex and Claude workflow",
    community: "Included",
    pro: "Included",
  },
  {
    label: "Saved connections",
    community: "Up to 2",
    pro: "Unlimited",
  },
  {
    label: "Open tabs",
    community: "Up to 2",
    pro: "Unlimited",
  },
  {
    label: "License term",
    community: "Free tier",
    pro: "Perpetual for the version you buy",
  },
  {
    label: "Updates",
    community: "Included",
    pro: "1 year of Pro updates",
  },
] as const;

export const pricingFaqs = [
  {
    question: "Can I try BaseDeck before paying?",
    answer:
      "Yes. The Community tier is free, so you can evaluate the desktop workflow, supported databases, and schema-aware AI setup before deciding whether Pro is worth it for your daily use.",
  },
  {
    question: "Is Pro a subscription?",
    answer:
      "No. Pro is a one-time purchase. You keep using the version you activate, and one year of Pro updates is included.",
  },
  {
    question: "What happens after one year of updates?",
    answer:
      "Your current Pro version keeps working. When the included update window ends, you can stay on that version or renew only when you want newer Pro releases.",
  },
  {
    question: "Do I need my own Codex CLI or Claude Code setup?",
    answer:
      "Yes. BaseDeck integrates with local Codex CLI and Claude Code agents. It does not bundle its own hosted agent service.",
  },
  {
    question: "Does BaseDeck send my database content to your servers?",
    answer:
      "BaseDeck is built as a desktop workspace, not a hosted database proxy. Saved credentials and schema context stay local, with encrypted persistence on macOS. Your exact data exposure still depends on how you configure the agent you choose to run.",
  },
  {
    question: "Which databases are supported today?",
    answer:
      "Today BaseDeck supports MySQL, PostgreSQL, BigQuery, SQLite, TiDB, and Cloudflare D1.",
  },
  {
    question: "Is BaseDeck available outside macOS?",
    answer:
      "Only macOS is supported for now and support for other platforms is coming soon.",
  },
] as const;
