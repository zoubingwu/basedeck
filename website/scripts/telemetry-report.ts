import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const WRANGLER_PATH = require.resolve("wrangler/bin/wrangler.js");

const WEBSITE_CONFIG_PATH = resolve("website", "wrangler.jsonc");
const DATABASE_BINDING = "BASEDECK_DB";

function printUsage(): void {
  console.log(
    `
Usage:
  node website/scripts/telemetry-report.ts [--remote] [--days <1-365>]

Examples:
  node website/scripts/telemetry-report.ts
  node website/scripts/telemetry-report.ts --remote --days 30

Options:
  --remote       Read from the production Cloudflare D1 database.
  --days <n>     Number of UTC calendar days to include (default: 30).
  --help         Show this help text.
`.trim(),
  );
}

function readDays(args: string[]): number {
  const index = args.indexOf("--days");
  if (index < 0) {
    return 30;
  }

  const value = args[index + 1];
  if (!value || !/^\d+$/.test(value)) {
    throw new Error("--days must be an integer between 1 and 365.");
  }

  const days = Number(value);
  if (days < 1 || days > 365) {
    throw new Error("--days must be an integer between 1 and 365.");
  }
  return days;
}

const args = process.argv.slice(2);
if (args.includes("--help")) {
  printUsage();
  process.exit(0);
}

const allowedFlags = new Set(["--remote", "--days"]);
for (let index = 0; index < args.length; index += 1) {
  const argument = args[index];
  if (!allowedFlags.has(argument)) {
    throw new Error(`Unknown argument: ${argument}`);
  }
  if (argument === "--days") {
    index += 1;
  }
}

const days = readDays(args);
const isRemote = args.includes("--remote");
const modeFlag = isRemote ? "--remote" : "--local";
const firstDayOffset = days - 1;

const reports = [
  {
    title: "Installation overview",
    sql: `SELECT
      COUNT(*) AS total_installations,
      COALESCE(SUM(CASE WHEN julianday(last_seen_at) >= julianday('now', '-1 day') THEN 1 ELSE 0 END), 0) AS active_1d,
      COALESCE(SUM(CASE WHEN julianday(last_seen_at) >= julianday('now', '-7 days') THEN 1 ELSE 0 END), 0) AS active_7d,
      COALESCE(SUM(CASE WHEN julianday(last_seen_at) >= julianday('now', '-30 days') THEN 1 ELSE 0 END), 0) AS active_30d
    FROM telemetry_installations`,
  },
  {
    title: `Download intent by day (${days} days)`,
    sql: `SELECT
      day,
      platform,
      SUM(download_count) AS download_intents
    FROM telemetry_download_daily
    WHERE day >= date('now', '-${firstDayOffset} days')
    GROUP BY day, platform
    ORDER BY day DESC, platform`,
  },
  {
    title: `Download intent country and region distribution (${days} days)`,
    sql: `SELECT
      country,
      region_code,
      SUM(download_count) AS download_intents
    FROM telemetry_download_daily
    WHERE day >= date('now', '-${firstDayOffset} days')
    GROUP BY country, region_code
    ORDER BY download_intents DESC, country, region_code
    LIMIT 100`,
  },
  {
    title: `Daily active installations (${days} days)`,
    sql: `SELECT
      day,
      platform,
      COUNT(*) AS active_installations
    FROM telemetry_daily_active
    WHERE day >= date('now', '-${firstDayOffset} days')
    GROUP BY day, platform
    ORDER BY day DESC, platform`,
  },
  {
    title: "Current version and platform distribution",
    sql: `SELECT
      current_version,
      platform,
      arch,
      COUNT(*) AS installations
    FROM telemetry_installations
    GROUP BY current_version, platform, arch
    ORDER BY installations DESC, current_version DESC`,
  },
  {
    title: "Current country and region distribution",
    sql: `SELECT
      country,
      region_code,
      COUNT(*) AS installations
    FROM telemetry_installations
    GROUP BY country, region_code
    ORDER BY installations DESC, country, region_code
    LIMIT 100`,
  },
] as const;

for (const report of reports) {
  console.log(`\n${report.title}`);
  const result = spawnSync(
    process.execPath,
    [
      WRANGLER_PATH,
      "d1",
      "execute",
      DATABASE_BINDING,
      modeFlag,
      "--config",
      WEBSITE_CONFIG_PATH,
      "--command",
      report.sql,
    ],
    {
      stdio: "inherit",
    },
  );

  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
