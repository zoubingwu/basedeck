import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";

function fail(message: string): never {
  console.error(`[post-build-icons] ${message}`);
  process.exit(1);
}

function log(message: string) {
  console.log(`[post-build-icons] ${message}`);
}

if (process.env.ELECTROBUN_OS !== "win") {
  process.exit(0);
}

const buildDir = process.env.ELECTROBUN_BUILD_DIR?.trim();
const appName = process.env.ELECTROBUN_APP_NAME?.trim();

if (!buildDir || !appName) {
  fail("missing ELECTROBUN_BUILD_DIR or ELECTROBUN_APP_NAME");
}

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const iconPath = join(projectRoot, "assets", "icon.ico");
if (!existsSync(iconPath)) {
  fail(`icon file was not found: ${iconPath}`);
}

const rceditCandidates = [
  join(projectRoot, "node_modules", "rcedit", "bin", "rcedit-x64.exe"),
  join(projectRoot, "node_modules", "rcedit", "bin", "rcedit.exe"),
];
const rceditPath = rceditCandidates.find((candidate) => existsSync(candidate));
if (!rceditPath) {
  fail("rcedit executable was not found in node_modules");
}

const binDir = join(resolve(buildDir), appName, "bin");
const targets = ["launcher.exe", "bun.exe"].map((fileName) =>
  join(binDir, fileName),
);

for (const targetPath of targets) {
  if (!existsSync(targetPath)) {
    fail(`target executable was not found: ${targetPath}`);
  }

  log(`embedding icon into ${targetPath}`);
  const result = spawnSync(rceditPath, [targetPath, "--set-icon", iconPath], {
    stdio: "inherit",
  });

  if (result.status !== 0) {
    fail(`rcedit failed for ${targetPath}`);
  }
}
