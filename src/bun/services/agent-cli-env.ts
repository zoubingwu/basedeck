import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const LOGIN_SHELL_PATH_START = "__BASEDECK_PATH_START__";
const LOGIN_SHELL_PATH_END = "__BASEDECK_PATH_END__";
const DEFAULT_SHELL = "/bin/zsh";
const COMMON_AGENT_PATH_DIRS = [
  join(homedir(), ".bun", "bin"),
  join(homedir(), ".local", "bin"),
  join(homedir(), ".cargo", "bin"),
  join(homedir(), ".deno", "bin"),
  join(homedir(), ".volta", "bin"),
  join(homedir(), ".asdf", "shims"),
  "/opt/homebrew/bin",
  "/opt/homebrew/sbin",
  "/usr/local/bin",
  "/usr/local/sbin",
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
] as const;
const DEFAULT_WINDOWS_PATHEXT = [".COM", ".EXE", ".BAT", ".CMD"] as const;

let cachedLoginShellPath: string | null | undefined;
let cachedAgentPath: string | undefined;

function decodeBuffer(buffer: ArrayBufferLike | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return new TextDecoder().decode(bytes);
}

function splitPath(pathValue?: string | null): string[] {
  if (!pathValue) {
    return [];
  }

  return pathValue
    .split(delimiter)
    .map((part) => part.trim())
    .filter(Boolean);
}

function joinUniquePaths(pathLists: string[][]): string {
  const seen = new Set<string>();
  const merged: string[] = [];

  for (const pathList of pathLists) {
    for (const entry of pathList) {
      if (seen.has(entry)) {
        continue;
      }

      seen.add(entry);
      merged.push(entry);
    }
  }

  return merged.join(delimiter);
}

function isExecutableFile(path: string): boolean {
  try {
    const stat = statSync(path);
    return stat.isFile() && (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function hasPathSeparator(input: string): boolean {
  return input.includes("/") || input.includes("\\");
}

function getWindowsExecutableExtensions(): string[] {
  if (process.platform !== "win32") {
    return [];
  }

  const fromEnv = process.env.PATHEXT?.split(";")
    .map((part) => part.trim())
    .filter(Boolean);

  return fromEnv && fromEnv.length > 0 ? fromEnv : [...DEFAULT_WINDOWS_PATHEXT];
}

function resolveExistingExecutable(
  candidates: readonly string[],
): string | null {
  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }

  return null;
}

function buildExecutableCandidates(command: string): string[] {
  if (process.platform !== "win32") {
    return [command];
  }

  const extensions = getWindowsExecutableExtensions();
  const lower = command.toLowerCase();
  if (extensions.some((ext) => lower.endsWith(ext.toLowerCase()))) {
    return [command];
  }

  return [command, ...extensions.map((ext) => `${command}${ext}`)];
}

function readLoginShellPath(): string | null {
  if (cachedLoginShellPath !== undefined) {
    return cachedLoginShellPath;
  }

  const shellPath = process.env.SHELL?.trim() || DEFAULT_SHELL;
  const resolvedShell = existsSync(shellPath) ? shellPath : DEFAULT_SHELL;
  const result = Bun.spawnSync(
    [
      resolvedShell,
      "-ilc",
      `printf "${LOGIN_SHELL_PATH_START}%s${LOGIN_SHELL_PATH_END}" "$PATH"`,
    ],
    {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    },
  );

  if (result.exitCode !== 0) {
    cachedLoginShellPath = null;
    return cachedLoginShellPath;
  }

  const stdout = decodeBuffer(result.stdout);
  const start = stdout.indexOf(LOGIN_SHELL_PATH_START);
  const end = stdout.indexOf(LOGIN_SHELL_PATH_END, start);
  if (start < 0 || end < 0) {
    cachedLoginShellPath = null;
    return cachedLoginShellPath;
  }

  const extracted = stdout
    .slice(start + LOGIN_SHELL_PATH_START.length, end)
    .trim();
  cachedLoginShellPath = extracted || null;
  return cachedLoginShellPath;
}

function resolveFromPATH(command: string, pathValue: string): string | null {
  for (const dir of splitPath(pathValue)) {
    const resolved = resolveExistingExecutable(
      buildExecutableCandidates(join(dir, command)),
    );
    if (resolved) {
      return resolved;
    }
  }

  return null;
}

export function resolveAgentPATH(): string {
  if (cachedAgentPath !== undefined) {
    return cachedAgentPath;
  }

  cachedAgentPath = joinUniquePaths([
    splitPath(readLoginShellPath()),
    splitPath(process.env.PATH),
    [...COMMON_AGENT_PATH_DIRS],
  ]);
  return cachedAgentPath;
}

export function resolveAgentExecutable(
  executable: string,
  fallbacks: readonly string[] = [],
): string | null {
  const trimmed = executable.trim();
  if (!trimmed) {
    return null;
  }

  if (hasPathSeparator(trimmed)) {
    return resolveExistingExecutable(buildExecutableCandidates(trimmed));
  }

  const resolvedFromPath = resolveFromPATH(trimmed, resolveAgentPATH());
  if (resolvedFromPath) {
    return resolvedFromPath;
  }

  for (const fallback of fallbacks) {
    const resolvedFallback = resolveExistingExecutable(
      buildExecutableCandidates(fallback),
    );
    if (resolvedFallback) {
      return resolvedFallback;
    }
  }

  return null;
}
