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

export const pricingPlans = [
  {
    name: "Free Beta",
    price: "Free",
    originalPrice: null,
    priceNote: null,
    badge: "Start here",
    description:
      "Use the full product during the beta and decide whether BaseDeck belongs in your workflow.",
    features: [
      "Core database workspace",
      "Schema-aware AI workflow",
      "Unlimited saved connections",
      "Unlimited open tabs",
      "Public updates",
    ],
    ctaLabel: "Download BaseDeck",
    ctaHref: downloadUrl,
    ctaExternal: false,
    ctaVariant: "secondary" as const,
    helperText: "Free to use during the beta.",
  },
  {
    name: "Founding Supporter",
    price: "$10",
    originalPrice: null,
    priceNote: "Lifetime intro price",
    badge: "Support the product",
    description:
      "Same product access, but you back BaseDeck early and lock in the lowest price.",
    features: [
      "Everything in Free Beta",
      "Supporter status in the app",
      "Early adopter pricing",
      "Helps fund development while the app is still improving",
      "Same public updates",
    ],
    ctaLabel: "Become a Supporter",
    ctaHref: "/api/lemonsqueezy/checkout",
    ctaExternal: false,
    ctaVariant: "primary" as const,
    helperText: "One-time purchase for early supporters.",
  },
] as const;

export const pricingComparison = [
  {
    label: "Full desktop workspace",
    freeBeta: "Included",
    supporter: "Included",
  },
  {
    label: "Schema-aware Codex and Claude workflow",
    freeBeta: "Included",
    supporter: "Included",
  },
  {
    label: "Public updates",
    freeBeta: "Included",
    supporter: "Included",
  },
  {
    label: "Supporter status",
    freeBeta: "Not included",
    supporter: "Included",
  },
  {
    label: "Price",
    freeBeta: "Free",
    supporter: "$10 lifetime",
  },
] as const;

export const pricingFaqs = [
  {
    question: "Can I try BaseDeck before paying?",
    answer:
      "Yes. The Free Beta is fully available, so you can evaluate the desktop workflow, supported databases, and schema-aware AI setup before deciding whether to support the project.",
  },
  {
    question: "Is Founding Supporter a subscription?",
    answer:
      "No. Founding Supporter is a one-time purchase with lifetime intro pricing.",
  },
  {
    question: "What do I get as a supporter?",
    answer:
      "You get supporter status in the app, the lowest intro price, and the satisfaction of backing BaseDeck while it is still early.",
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
    question: "Which desktop platforms does BaseDeck support?",
    answer:
      "BaseDeck supports macOS and Windows today. Linux can follow after that.",
  },
] as const;
