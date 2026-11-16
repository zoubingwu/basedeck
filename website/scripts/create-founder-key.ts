import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";

/* =========================
 * Founder key issuer
 * =========================
 *
 * Creates one founder key and inserts it into Cloudflare D1.
 *
 * Examples:
 *   node website/scripts/create-founder-key.ts
 *   node website/scripts/create-founder-key.ts --granted-to "Alice"
 *   node website/scripts/create-founder-key.ts --remote --granted-to "Alice" --notes "gift"
 *
 * Notes:
 * - Default target is local D1 (`--local` behavior).
 * - Pass `--remote` to write to the production D1 database.
 * - The full key is printed once after a successful insert.
 */

function printUsage(): void {
  console.log(`
Usage:
  node website/scripts/create-founder-key.ts [--remote] [--granted-to "<name>"] [--notes "<text>"]

Examples:
  node website/scripts/create-founder-key.ts
  node website/scripts/create-founder-key.ts --granted-to "Alice"
  node website/scripts/create-founder-key.ts --remote --granted-to "Alice" --notes "gift"

Options:
  --remote              Write to the remote Cloudflare D1 database.
  --granted-to <value>  Optional owner or recipient label.
  --notes <value>       Optional internal note.
  --help                Show this help text.
`.trim());
}

function readFlag(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  if (index < 0) {
    return null;
  }

  return args[index + 1] ?? null;
}

function escapeSql(value: string): string {
  return value.replaceAll("'", "''");
}

function toSqlString(value: string | null): string {
  return value ? `'${escapeSql(value)}'` : "NULL";
}

const require = createRequire(import.meta.url);
const WRANGLER_PATH = require.resolve("wrangler/bin/wrangler.js");

const WEBSITE_CONFIG_PATH = resolve("website", "wrangler.jsonc");
const DATABASE_BINDING = "BASEDECK_DB";

const args = process.argv.slice(2);
if (args.includes("--help")) {
  printUsage();
  process.exit(0);
}

const grantedTo = readFlag(args, "--granted-to");
const notes = readFlag(args, "--notes");
const isRemote = args.includes("--remote");
const modeFlag = isRemote ? "--remote" : "--local";

const founderKey = crypto.randomUUID();
const founderKeyId = crypto.randomUUID();
const now = new Date().toISOString();

/* =========================
 * Build one explicit INSERT.
 * Keep it simple and easy to inspect when debugging.
 * ========================= */
const sql = `
INSERT INTO founder_keys (
  id,
  license_key,
  status,
  activation_limit,
  granted_to,
  notes,
  created_at,
  updated_at,
  revoked_at
) VALUES (
  '${founderKeyId}',
  '${escapeSql(founderKey)}',
  'active',
  1,
  ${toSqlString(grantedTo)},
  ${toSqlString(notes)},
  '${now}',
  '${now}',
  NULL
);
`.trim();

/* =========================
 * Delegate the actual write to Wrangler so the script can target
 * either local or remote D1 with the same code path.
 * ========================= */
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
    sql,
  ],
  {
    stdio: "inherit",
  },
);

if (result.error) throw result.error;
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

console.log(
  `Created founder key in ${isRemote ? "remote" : "local"} D1 successfully.`,
);
console.log(`Founder key: ${founderKey}`);
