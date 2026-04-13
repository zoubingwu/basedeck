import { join } from "node:path";

const projectRoot = join(import.meta.dir, "..");

function run(command: string, args: string[]): void {
  const result = Bun.spawnSync([command, ...args], {
    cwd: projectRoot,
    stdout: "inherit",
    stderr: "inherit",
  });

  if (result.exitCode !== 0) {
    process.exit(result.exitCode ?? 1);
  }
}

if (process.platform === "darwin") {
  run("bash", [join(projectRoot, "native/keychain-macos/build.sh")]);
  process.exit(0);
}

if (process.platform === "win32") {
  run("pwsh", [
    "-NoLogo",
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    join(projectRoot, "native/windows-credential/build.ps1"),
  ]);
  process.exit(0);
}

console.log("skip native secret store build: unsupported platform");
