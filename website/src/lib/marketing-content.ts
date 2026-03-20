export const siteName = "BaseDeck";
export const releasePageUrl =
  "https://github.com/zoubingwu/basedeck-releases/releases";
export const releaseAssetName = "stable-macos-arm64-BaseDeck.dmg";
export const directDownloadUrl = `${releasePageUrl}/latest/download/${releaseAssetName}`;
export const downloadUrl = "/download";

export const supportedDatabases = [
  "MySQL",
  "PostgreSQL",
  "BigQuery",
  "SQLite",
  "TiDB",
  "Cloudflare D1",
] as const;

export const landingFeatures = [
  {
    title: "Real schema context",
    body: "AI sees your schema and workspace context, so you spend less time pasting setup.",
  },
  {
    title: "One focused flow",
    body: "Browse data, ask questions, and draft SQL in one desktop workspace.",
  },
  {
    title: "Clear boundaries",
    body: "Fast AI assistance, with explicit control over what gets executed.",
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
    title: "Local-first",
    body: "Desktop workspace, local credentials, encrypted macOS storage.",
    items: [
      "Desktop workspace",
      "Local credentials",
      "Encrypted macOS storage",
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
