#!/usr/bin/env bun

import { type ChildProcess, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const SCRIPT_DIR = import.meta.dir;
const PROJECT_ROOT = resolve(SCRIPT_DIR, "..");
const WEBSITE_CONFIG_PATH = join(PROJECT_ROOT, "website", "wrangler.jsonc");
const ARTIFACTS_DIR = join(PROJECT_ROOT, "artifacts");
const TMP_ROOT = join(PROJECT_ROOT, ".tmp", "updater-smoke");
const SMOKE_RELEASE_DIR = join(TMP_ROOT, "release");

const WEBSITE_PORT = process.env.BASEDECK_SMOKE_WEBSITE_PORT ?? "8787";
const RELEASE_PORT = process.env.BASEDECK_SMOKE_RELEASE_PORT ?? "8788";
const LICENSE_EMAIL = process.env.BASEDECK_SMOKE_LICENSE_EMAIL ?? "smoke@basedeck.local";
const LICENSE_KEY = process.env.BASEDECK_SMOKE_LICENSE_KEY ?? "smoke-test-license";
const UPDATES_UNTIL =
  process.env.BASEDECK_SMOKE_UPDATES_UNTIL ?? "2099-01-01T00:00:00.000Z";
const SKIP_BUILD = process.env.BASEDECK_SMOKE_SKIP_BUILD ?? "0";
const OLD_APP_PATH = join(TMP_ROOT, "BaseDeck-smoke-old.app");
const WEBSITE_ENV_FILE_PATH = join(TMP_ROOT, "website.dev.env");
const BUN_BIN = process.execPath;
const PYTHON_BIN = resolveCommandPath("python3");
const OLD_HASH = "smoketestold0001";

/* -------------------------------------------------------------------------- */
/* Logging and process failure                                                  */
/* -------------------------------------------------------------------------- */

function log(message: string): void {
  process.stdout.write(`[updater-smoke] ${message}\n`);
}

function fail(message: string): never {
  process.stderr.write(`[updater-smoke] ${message}\n`);
  process.exit(1);
}

function usage(): void {
  process.stdout.write(`Usage:\n  bun run smoke:update\n\nOptional env:\n  BASEDECK_SMOKE_WEBSITE_PORT\n  BASEDECK_SMOKE_RELEASE_PORT\n  BASEDECK_SMOKE_LICENSE_EMAIL\n  BASEDECK_SMOKE_LICENSE_KEY\n  BASEDECK_SMOKE_UPDATES_UNTIL\n  BASEDECK_SMOKE_SKIP_BUILD=1\n`);
}

type SupervisedProcess = {
  child: ChildProcess;
  label: string;
};

type StdioMode = "inherit" | "ignore" | "pipe";

type RunOptions = {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdout?: StdioMode;
  stderr?: StdioMode;
  allowFailure?: boolean;
};

const supervisedProcesses: SupervisedProcess[] = [];
let shuttingDown = false;

/* -------------------------------------------------------------------------- */
/* Process supervision                                                          */
/* -------------------------------------------------------------------------- */

function pipeProcessOutput(child: ChildProcess, label: string): void {
  for (const [stream, target] of [
    [child.stdout, process.stdout],
    [child.stderr, process.stderr],
  ] as const) {
    if (!stream) {
      continue;
    }

    const lines = createInterface({ input: stream });
    lines.on("line", (line) => {
      target.write(`[${label}] ${line}\n`);
    });
  }
}

function startSupervisedProcess(input: {
  label: string;
  command: string;
  args: string[];
  env?: Record<string, string | undefined>;
  cwd?: string;
}): ChildProcess {
  const child = spawn(input.command, input.args, {
    cwd: input.cwd,
    env: {
      ...process.env,
      ...input.env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  pipeProcessOutput(child, input.label);
  supervisedProcesses.push({ child, label: input.label });
  child.once("exit", (code, signal) => {
    if (shuttingDown) {
      return;
    }
    fail(
      `${input.label} exited unexpectedly (${signal ? `signal ${signal}` : `code ${code ?? 1}`})`,
    );
  });

  return child;
}

async function stopSupervisedProcesses(): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  for (let index = supervisedProcesses.length - 1; index >= 0; index -= 1) {
    const { child, label } = supervisedProcesses[index];
    if (child.exitCode !== null || child.killed) {
      continue;
    }
    log(`stopping ${label}`);
    child.kill("SIGTERM");
  }

  await Bun.sleep(200);

  for (let index = supervisedProcesses.length - 1; index >= 0; index -= 1) {
    const { child, label } = supervisedProcesses[index];
    if (child.exitCode !== null || child.killed) {
      continue;
    }
    log(`forcing ${label} to exit`);
    child.kill("SIGKILL");
  }
}

function installSignalHandlers(): void {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void (async () => {
        log(`received ${signal}, shutting down smoke services`);
        await stopSupervisedProcesses();
        process.exit(0);
      })();
    });
  }
}

async function run(
  command: string,
  args: string[],
  options: RunOptions = {},
): Promise<void> {
  const proc = Bun.spawn({
    cmd: [command, ...args],
    cwd: options.cwd,
    env: {
      ...process.env,
      ...options.env,
    },
    stdout: options.stdout ?? "inherit",
    stderr: options.stderr ?? "inherit",
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0 && !options.allowFailure) {
    fail(`command failed (${exitCode}): ${formatCommand(command, args)}`);
  }
}

async function capture(
  command: string,
  args: string[],
  options: Omit<RunOptions, "stdout" | "stderr"> = {},
): Promise<string> {
  const proc = Bun.spawn({
    cmd: [command, ...args],
    cwd: options.cwd,
    env: {
      ...process.env,
      ...options.env,
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  const stdout = await new Response(proc.stdout).text();
  const exitCode = await proc.exited;
  if (exitCode !== 0 && !options.allowFailure) {
    fail(`command failed (${exitCode}): ${formatCommand(command, args)}`);
  }
  return stdout;
}

function formatCommand(command: string, args: string[]): string {
  return [command, ...args]
    .map((part) => (/[\s"']/u.test(part) ? JSON.stringify(part) : part))
    .join(" ");
}

function requireFile(filePath: string): void {
  if (!existsSync(filePath)) {
    fail(`missing required path: ${filePath}`);
  }
}

function resolveCommandPath(command: string): string {
  const path = Bun.which(command);
  if (!path) {
    fail(`missing required command: ${command}`);
  }
  return path;
}

/* -------------------------------------------------------------------------- */
/* Platform and readiness helpers                                               */
/* -------------------------------------------------------------------------- */

function mapArch(): "arm64" | "x64" {
  const machine = Buffer.from(
    Bun.spawnSync({
      cmd: ["uname", "-m"],
      stdout: "pipe",
      stderr: "ignore",
    }).stdout,
  )
    .toString("utf8")
    .trim();

  switch (machine) {
    case "arm64":
    case "aarch64":
      return "arm64";
    case "x86_64":
    case "amd64":
      return "x64";
    default:
      fail(`unsupported macOS architecture: ${machine}`);
  }
}

async function waitForHttp(url: string, label: string): Promise<void> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(url, { method: "GET" });
      if (response.ok) {
        return;
      }
    } catch {}
    await Bun.sleep(500);
  }
  fail(`${label} did not become ready: ${url}`);
}

function startReleaseServer(releaseBaseUrl: string): ChildProcess {
  log(`starting local release feed on ${releaseBaseUrl}`);
  return startSupervisedProcess({
    label: "release",
    command: PYTHON_BIN,
    args: [
      "-m",
      "http.server",
      RELEASE_PORT,
      "--bind",
      "127.0.0.1",
      "--directory",
      SMOKE_RELEASE_DIR,
    ],
    cwd: PROJECT_ROOT,
  });
}

function startWebsiteWorker(websiteUrl: string): ChildProcess {
  log(`starting local website worker on ${websiteUrl}`);
  return startSupervisedProcess({
    label: "website",
    command: BUN_BIN,
    args: [
      "x",
      "wrangler",
      "dev",
      "--local",
      "--config",
      WEBSITE_CONFIG_PATH,
      "--port",
      WEBSITE_PORT,
      "--ip",
      "127.0.0.1",
      "--env-file",
      WEBSITE_ENV_FILE_PATH,
    ],
    cwd: PROJECT_ROOT,
  });
}

async function cleanupStaleDiskImages(): Promise<void> {
  const info = await capture("hdiutil", ["info"]);
  const devices: string[] = [];
  let tracked = false;

  // Match the old shell+awk behavior exactly: once an image-path line is
  // tracked, collect every following /dev/* line until the next image-path.
  for (const rawLine of info.split(/\r?\n/u)) {
    const line = rawLine.trimEnd();
    if (line.startsWith("image-path")) {
      tracked =
        line.includes("basedeck-finalize") ||
        /stable-macos-.*BaseDeck\.dmg/u.test(line);
      continue;
    }

    if (!tracked) {
      continue;
    }

    const match = line.match(/^(\/dev\/\S+)/u);
    if (match) {
      devices.push(match[1]);
    }
  }

  for (let index = devices.length - 1; index >= 0; index -= 1) {
    await run("hdiutil", ["detach", "-force", devices[index]], {
      stdout: "ignore",
      stderr: "ignore",
      allowFailure: true,
    });
  }
}

function deriveOldVersion(version: string): string {
  const parts = version.trim().split(".");
  if (
    parts.length !== 3 ||
    parts.some((part) => !/^\d+$/u.test(part))
  ) {
    return "0.0.1";
  }

  // Preserve the original downgrade rule used to synthesize the old app.
  const [major, minor, patch] = parts.map((part) => Number.parseInt(part, 10));
  if (patch > 0) {
    return `${major}.${minor}.${patch - 1}`;
  }
  if (minor > 0) {
    return `${major}.${minor - 1}.0`;
  }
  if (major > 0) {
    return `${major - 1}.0.0`;
  }
  return "0.0.1";
}

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function buildSeedSql(input: {
  licenseEmail: string;
  licenseKey: string;
  updatesUntil: string;
  currentVersion: string;
  latestVersion: string;
  latestManifestUrl: string;
  platformPrefix: string;
}): string {
  const now = new Date();
  // Keep the seeded release ordering stable: current is ~30 days older.
  const currentPublishedAt = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const latestPublishedAt = now.toISOString();
  const currentTag = `v${input.currentVersion}`;
  const latestTag = `v${input.latestVersion}`;
  const currentReleaseUrl = `https://example.com/releases/${currentTag}`;
  const latestReleaseUrl = `https://example.com/releases/${latestTag}`;
  const manifestAssetName = `${input.platformPrefix}-update.json`;
  const licenseRaw = JSON.stringify({
    devMode: true,
    license_key: input.licenseKey,
    customer_email: input.licenseEmail,
    updates_until: input.updatesUntil,
  });
  const currentAssets = JSON.stringify([]);
  const latestAssets = JSON.stringify([
    {
      name: manifestAssetName,
      downloadUrl: input.latestManifestUrl,
      size: null,
      contentType: "application/json",
    },
  ]);

  return `DELETE FROM license_instances WHERE lemon_license_id = 9001;
INSERT INTO licenses (
  lemon_license_id,
  lemon_order_id,
  lemon_order_item_id,
  lemon_product_id,
  lemon_variant_id,
  customer_email,
  customer_id,
  license_key,
  activation_limit,
  instances_count,
  lemon_status,
  disabled,
  expires_at,
  local_status,
  purchased_at,
  updates_until,
  updated_at,
  raw_json
) VALUES (
  9001,
  NULL,
  NULL,
  896193,
  1410248,
  ${sqlString(input.licenseEmail)},
  NULL,
  ${sqlString(input.licenseKey)},
  1,
  0,
  'active',
  0,
  NULL,
  'active',
  ${sqlString(currentPublishedAt)},
  ${sqlString(input.updatesUntil)},
  ${sqlString(latestPublishedAt)},
  ${sqlString(licenseRaw)}
)
ON CONFLICT(lemon_license_id) DO UPDATE SET
  customer_email = excluded.customer_email,
  license_key = excluded.license_key,
  local_status = excluded.local_status,
  updates_until = excluded.updates_until,
  updated_at = excluded.updated_at,
  raw_json = excluded.raw_json;

INSERT INTO app_releases (
  tag_name,
  version,
  channel,
  is_prerelease,
  published_at,
  release_url,
  title,
  notes,
  assets_json,
  source_created_at,
  source_updated_at,
  last_synced_at
) VALUES (
  ${sqlString(currentTag)},
  ${sqlString(input.currentVersion)},
  'stable',
  0,
  ${sqlString(currentPublishedAt)},
  ${sqlString(currentReleaseUrl)},
  NULL,
  NULL,
  ${sqlString(currentAssets)},
  ${sqlString(currentPublishedAt)},
  ${sqlString(currentPublishedAt)},
  ${sqlString(latestPublishedAt)}
)
ON CONFLICT(tag_name) DO UPDATE SET
  version = excluded.version,
  channel = excluded.channel,
  is_prerelease = excluded.is_prerelease,
  published_at = excluded.published_at,
  release_url = excluded.release_url,
  title = excluded.title,
  notes = excluded.notes,
  assets_json = excluded.assets_json,
  source_created_at = excluded.source_created_at,
  source_updated_at = excluded.source_updated_at,
  last_synced_at = excluded.last_synced_at;

INSERT INTO app_releases (
  tag_name,
  version,
  channel,
  is_prerelease,
  published_at,
  release_url,
  title,
  notes,
  assets_json,
  source_created_at,
  source_updated_at,
  last_synced_at
) VALUES (
  ${sqlString(latestTag)},
  ${sqlString(input.latestVersion)},
  'stable',
  0,
  ${sqlString(latestPublishedAt)},
  ${sqlString(latestReleaseUrl)},
  NULL,
  NULL,
  ${sqlString(latestAssets)},
  ${sqlString(latestPublishedAt)},
  ${sqlString(latestPublishedAt)},
  ${sqlString(latestPublishedAt)}
)
ON CONFLICT(tag_name) DO UPDATE SET
  version = excluded.version,
  channel = excluded.channel,
  is_prerelease = excluded.is_prerelease,
  published_at = excluded.published_at,
  release_url = excluded.release_url,
  title = excluded.title,
  notes = excluded.notes,
  assets_json = excluded.assets_json,
  source_created_at = excluded.source_created_at,
  source_updated_at = excluded.source_updated_at,
  last_synced_at = excluded.last_synced_at;
`;
}

function writeSeedSql(filePath: string, input: Parameters<typeof buildSeedSql>[0]): void {
  writeFileSync(filePath, `${buildSeedSql(input).trim()}\n`, "utf8");
}

async function updateInfoPlist(infoPlistPath: string, oldVersion: string): Promise<void> {
  await run("plutil", [
    "-replace",
    "CFBundleVersion",
    "-string",
    oldVersion,
    infoPlistPath,
  ]);
  await run("plutil", [
    "-replace",
    "CFBundleShortVersionString",
    "-string",
    oldVersion,
    infoPlistPath,
  ]);
}

function writeWebsiteEnvFile(websiteUrl: string): void {
  writeFileSync(
    WEBSITE_ENV_FILE_PATH,
    `BASEDECK_LOCAL_LICENSE_DEV_MODE=1\nAPP_URL=${websiteUrl}\n`,
    "utf8",
  );
}

function buildBundledSmokeConfig(websiteUrl: string): string {
  return `${JSON.stringify(
    {
      websiteUrl,
      license: {
        email: LICENSE_EMAIL,
        licenseKey: LICENSE_KEY,
        status: "active",
        updatesUntil: UPDATES_UNTIL,
        currentVersionAllowed: true,
      },
    },
    null,
    2,
  )}\n`;
}

async function injectSmokeConfigIntoUpdateArchive(
  archivePath: string,
  bundledSmokeConfig: string,
): Promise<void> {
  const updateRoot = join(TMP_ROOT, "latest-update");
  const updateAppPath = join(updateRoot, "BaseDeck.app");
  const resourcesDir = join(updateAppPath, "Contents", "Resources");
  const smokePaths = [
    join(resourcesDir, "basedeck-smoke.json"),
    join(resourcesDir, "app", "Resources", "basedeck-smoke.json"),
  ];

  rmSync(updateRoot, { recursive: true, force: true });
  mkdirSync(updateRoot, { recursive: true });
  await run("tar", ["--zstd", "-xf", archivePath, "-C", updateRoot], {
    stdout: "ignore",
  });
  requireFile(updateAppPath);

  for (const smokePath of smokePaths) {
    mkdirSync(dirname(smokePath), { recursive: true });
    writeFileSync(smokePath, bundledSmokeConfig, "utf8");
  }

  await run("codesign", ["--force", "--deep", "--sign", "-", updateAppPath], {
    stdout: "ignore",
  });
  const stagedArchivePath = `${archivePath}.next`;
  rmSync(stagedArchivePath, { force: true });
  await run(
    "tar",
    ["--zstd", "-cf", stagedArchivePath, "-C", updateRoot, "BaseDeck.app"],
    {
      stdout: "ignore",
    },
  );

  const archiveListing = await capture("tar", [
    "--zstd",
    "-tf",
    stagedArchivePath,
  ]);
  if (
    !archiveListing.includes(
      "BaseDeck.app/Contents/Resources/basedeck-smoke.json",
    )
  ) {
    fail(
      `updated smoke archive is missing basedeck-smoke.json: ${stagedArchivePath}`,
    );
  }
  renameSync(stagedArchivePath, archivePath);
}

async function waitUntilStopped(): Promise<void> {
  process.stdout.write("Smoke services are running. Press Ctrl+C to stop.\n");
  await new Promise<void>(() => {});
}

/* -------------------------------------------------------------------------- */
/* Main smoke pipeline                                                          */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  if (process.platform !== "darwin") {
    fail("this smoke test only supports macOS");
  }

  if (process.argv.slice(2).length !== 0) {
    usage();
    fail("this command no longer accepts an app path; it generates one for you");
  }

  requireFile(WEBSITE_CONFIG_PATH);
  mkdirSync(TMP_ROOT, { recursive: true });
  installSignalHandlers();

  /* Preflight cleanup. */
  await cleanupStaleDiskImages();

  const arch = mapArch();
  const platformPrefix = `stable-macos-${arch}`;
  const manifestFileName = `${platformPrefix}-update.json`;
  const sourceManifestPath = join(ARTIFACTS_DIR, manifestFileName);
  const sourceUpdateArchivePath = join(
    ARTIFACTS_DIR,
    `${platformPrefix}-BaseDeck.app.tar.zst`,
  );
  const manifestPath = join(SMOKE_RELEASE_DIR, manifestFileName);
  const latestUpdateArchivePath = join(
    SMOKE_RELEASE_DIR,
    `${platformPrefix}-BaseDeck.app.tar.zst`,
  );
  const websiteUrl = `http://127.0.0.1:${WEBSITE_PORT}`;
  const releaseBaseUrl = `http://127.0.0.1:${RELEASE_PORT}`;
  const latestManifestUrl = `${releaseBaseUrl}/${manifestFileName}`;
  const bundledSmokeConfig = buildBundledSmokeConfig(websiteUrl);

  writeWebsiteEnvFile(websiteUrl);

  if (SKIP_BUILD === "1") {
    log("skipping stable build");
  } else {
    log("building latest stable app and artifacts");
    await run(BUN_BIN, ["run", "build:mac:stable:raw"], { stdout: "ignore" });
  }

  requireFile(sourceManifestPath);
  requireFile(sourceUpdateArchivePath);
  rmSync(SMOKE_RELEASE_DIR, { recursive: true, force: true });
  mkdirSync(SMOKE_RELEASE_DIR, { recursive: true });
  cpSync(sourceManifestPath, manifestPath);
  cpSync(sourceUpdateArchivePath, latestUpdateArchivePath);

  const latestVersion = String(
    (JSON.parse(readFileSync(manifestPath, "utf8")) as { version?: unknown }).version ?? "",
  ).trim();
  if (!latestVersion) {
    fail(`could not read latest version from ${manifestPath}`);
  }

  const latestAppPath = join(
    PROJECT_ROOT,
    "build",
    platformPrefix,
    "BaseDeck.app",
  );
  requireFile(latestAppPath);

  log("isolating the smoke update archive from production services and config");
  await injectSmokeConfigIntoUpdateArchive(
    latestUpdateArchivePath,
    bundledSmokeConfig,
  );

  const oldVersion = deriveOldVersion(latestVersion);
  const seedSqlPath = join(TMP_ROOT, "seed.sql");

  /* Seed the local website billing/update state. */
  writeSeedSql(seedSqlPath, {
    licenseEmail: LICENSE_EMAIL,
    licenseKey: LICENSE_KEY,
    updatesUntil: UPDATES_UNTIL,
    currentVersion: oldVersion,
    latestVersion,
    latestManifestUrl,
    platformPrefix,
  });

  log("building website worker");
  await run(BUN_BIN, ["run", "build:website"], { stdout: "ignore" });

  log("applying local D1 migrations");
  await run(
    BUN_BIN,
    [
      "x",
      "wrangler",
      "d1",
      "migrations",
      "apply",
      "BASEDECK_DB",
      "--local",
      "--config",
      WEBSITE_CONFIG_PATH,
    ],
    { stdout: "ignore" },
  );

  log("seeding local D1");
  await run(
    BUN_BIN,
    [
      "x",
      "wrangler",
      "d1",
      "execute",
      "BASEDECK_DB",
      "--local",
      "--config",
      WEBSITE_CONFIG_PATH,
      "--file",
      seedSqlPath,
    ],
    { stdout: "ignore" },
  );

  startReleaseServer(releaseBaseUrl);
  startWebsiteWorker(websiteUrl);

  /* Do not mutate the app until both local services are reachable. */
  await waitForHttp(latestManifestUrl, "local release feed");
  await waitForHttp(`${websiteUrl}/`, "local website worker");

  log("creating synthetic old app bundle");
  rmSync(OLD_APP_PATH, { recursive: true, force: true });
  cpSync(latestAppPath, OLD_APP_PATH, { recursive: true });

  /* Patch the self-extracting wrapper plus the inner packaged app so the generated bundle really launches an old build. */
  const resourcesDir = join(OLD_APP_PATH, "Contents", "Resources");
  const metadataPath = join(resourcesDir, "metadata.json");
  const infoPlistPath = join(OLD_APP_PATH, "Contents", "Info.plist");
  const outerSmokePath = join(resourcesDir, "basedeck-smoke.json");
  const innerAppRoot = join(TMP_ROOT, "inner-app");
  const innerAppPath = join(innerAppRoot, "BaseDeck.app");
  const innerResourcesDir = join(innerAppPath, "Contents", "Resources");
  const innerAppResourcesDir = join(innerResourcesDir, "app", "Resources");
  const innerInfoPlistPath = join(innerAppPath, "Contents", "Info.plist");
  const innerVersionPath = join(innerResourcesDir, "version.json");
  const innerSmokePaths = [
    join(innerResourcesDir, "basedeck-smoke.json"),
    join(innerAppResourcesDir, "basedeck-smoke.json"),
  ];

  requireFile(metadataPath);
  const wrapperMetadata = JSON.parse(readFileSync(metadataPath, "utf8")) as Record<string, unknown>;
  const originalBundleHash =
    typeof wrapperMetadata.hash === "string" && wrapperMetadata.hash.trim()
      ? wrapperMetadata.hash.trim()
      : null;
  if (!originalBundleHash) {
    fail(`could not read original bundle hash from ${metadataPath}`);
  }

  const originalBundlePath = join(resourcesDir, `${originalBundleHash}.tar.zst`);
  const oldBundlePath = join(resourcesDir, `${OLD_HASH}.tar.zst`);
  requireFile(originalBundlePath);

  rmSync(innerAppRoot, { recursive: true, force: true });
  mkdirSync(innerAppRoot, { recursive: true });
  await run("tar", ["--zstd", "-xf", originalBundlePath, "-C", innerAppRoot], {
    stdout: "ignore",
  });

  requireFile(innerVersionPath);
  requireFile(innerInfoPlistPath);
  mkdirSync(innerAppResourcesDir, { recursive: true });

  const innerVersion = JSON.parse(readFileSync(innerVersionPath, "utf8")) as Record<string, unknown>;
  const appName =
    typeof innerVersion.name === "string" && innerVersion.name.trim()
      ? innerVersion.name.trim()
      : typeof wrapperMetadata.name === "string" && wrapperMetadata.name.trim()
        ? wrapperMetadata.name.trim()
        : "BaseDeck";
  const appIdentifier =
    typeof innerVersion.identifier === "string" && innerVersion.identifier.trim()
      ? innerVersion.identifier.trim()
      : typeof wrapperMetadata.identifier === "string" && wrapperMetadata.identifier.trim()
        ? wrapperMetadata.identifier.trim()
        : "com.zoubingwu.basedeck";

  writeFileSync(
    innerVersionPath,
    `${JSON.stringify(
      {
        ...innerVersion,
        version: oldVersion,
        hash: OLD_HASH,
        channel: "stable",
        baseUrl: releaseBaseUrl,
        name: appName,
        identifier: appIdentifier,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  writeFileSync(outerSmokePath, bundledSmokeConfig, "utf8");
  for (const smokePath of innerSmokePaths) {
    writeFileSync(smokePath, bundledSmokeConfig, "utf8");
  }

  await updateInfoPlist(infoPlistPath, oldVersion);
  await updateInfoPlist(innerInfoPlistPath, oldVersion);

  writeFileSync(
    metadataPath,
    `${JSON.stringify(
      {
        ...wrapperMetadata,
        hash: OLD_HASH,
        name: appName,
        identifier: appIdentifier,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  rmSync(oldBundlePath, { force: true });
  await run("tar", ["--zstd", "-cf", oldBundlePath, "-C", innerAppRoot, "BaseDeck.app"], {
    stdout: "ignore",
  });

  await run("codesign", ["--force", "--deep", "--sign", "-", innerAppPath], {
    stdout: "ignore",
  });

  await run("codesign", ["--force", "--deep", "--sign", "-", OLD_APP_PATH], {
    stdout: "ignore",
  });

  process.stdout.write("\n");
  log("ready");
  process.stdout.write(`Old app path: ${OLD_APP_PATH}\n`);
  process.stdout.write(`Latest version: ${latestVersion}\n`);
  process.stdout.write(`Synthetic old version: ${oldVersion}\n`);
  process.stdout.write(
    "Open the app above, enter any workspace, and the update flow should trigger.\n",
  );

  await waitUntilStopped();
}

await main().finally(async () => {
  await stopSupervisedProcesses();
});
