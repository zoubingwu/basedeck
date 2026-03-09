export const siteName = "BaseDeck";
export const downloadUrl =
  "https://github.com/zoubingwu/basedeck-releases/releases";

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
    title: "Schema-aware by design",
    body: "BaseDeck brings live schema context, explorer state, and cached metadata into the AI workflow so Codex or Claude can reason about your database without prompt copy-paste.",
  },
  {
    title: "One focused desktop flow",
    body: "Browse tables, inspect rows, ask questions, and draft SQL in the same workspace instead of juggling a database tool, a browser tab, and a terminal window.",
  },
  {
    title: "Boundaries stay explicit",
    body: "AI helps with exploration and query work, but BaseDeck is built around controlled execution so the workflow stays fast without becoming reckless.",
  },
] as const;

export const landingProofs = [
  {
    title: "Connect to the systems you already run",
    body: "Work across operational databases and analytics backends from one desktop app.",
    items: supportedDatabases,
  },
  {
    title: "Bring the agent you already trust",
    body: "Use Codex CLI or Claude Code with the same schema-aware workflow instead of learning a separate hosted assistant.",
    items: ["Codex CLI", "Claude Code"],
  },
  {
    title: "Local-first handling",
    body: "BaseDeck runs as a desktop workspace. Saved credentials and schema context stay local, with encrypted persistence on macOS.",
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
    badge: "Start here",
    description:
      "Try the full workflow and see whether BaseDeck belongs in your daily stack.",
    features: [
      "Core database workspace",
      "Schema-aware AI workflow",
      "Limited open tabs",
      "Limited saved connections",
    ],
    ctaLabel: "Download for macOS",
    ctaHref: downloadUrl,
    ctaExternal: true,
    ctaVariant: "secondary" as const,
    helperText: "Best for evaluation and light personal use.",
  },
  {
    name: "Pro License",
    price: "$59",
    badge: "One-time purchase",
    description:
      "Unlock the full workspace for daily use across multiple databases and projects.",
    features: [
      "Everything in Community",
      "Unlimited open tabs and saved connections",
      "Lifetime access to the version you purchased",
      "1 year of updates included",
    ],
    ctaLabel: "Buy Pro License",
    ctaHref: "#",
    ctaExternal: false,
    ctaVariant: "primary" as const,
    helperText:
      "Best for developers and data teams who want BaseDeck in daily rotation.",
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
    community: "Limited",
    pro: "Unlimited",
  },
  {
    label: "Open tabs",
    community: "Limited",
    pro: "Unlimited",
  },
  {
    label: "License term",
    community: "Free tier",
    pro: "Perpetual for the version you buy",
  },
  {
    label: "Updates",
    community: "Community releases",
    pro: "1 year included",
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
      "No. Pro is designed as a one-time license. You keep access to the version you purchased, and one year of updates is included.",
  },
  {
    question: "What happens after one year of updates?",
    answer:
      "Your existing Pro version keeps working. After the included update window ends, you can stay on that version or purchase a newer license when you want the latest releases.",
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
