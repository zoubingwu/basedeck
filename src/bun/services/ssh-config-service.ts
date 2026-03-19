import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { APP_ERROR_CODES, createAppError } from "../../shared/app-errors";
import type {
  SSHOptionSnapshot,
  SSHStrictHostKeyCheckingMode,
} from "./ssh-options";
import {
  getDefaultSSHKnownHostsPath,
  getDefaultSSHUser,
  normalizeSSHStrictHostKeyChecking,
} from "./ssh-options";

type SSHConfigStatement = {
  patterns: string[] | null;
  key: string;
  value: string;
};

type ResolvedSSHConfigValues = {
  hostName: string;
  user: string;
  port: number | null;
  identityFiles: string[];
  knownHostsFiles: string[];
  strictHostKeyChecking: SSHStrictHostKeyCheckingMode | null;
};

export type ResolvedSSHConnectionOptions = {
  hostAlias: string;
  host: string;
  port: number;
  user: string;
  password: string;
  useKey: boolean;
  privateKeyPath: string;
  passphrase: string;
  dbTargetHost: string;
  dbTargetPort: number;
  knownHostsPath: string;
  strictHostKeyChecking: SSHStrictHostKeyCheckingMode;
};

type SSHConfigServiceOptions = {
  homeDir?: string;
  configPath?: string;
};

const REPEATABLE_SSH_CONFIG_KEYS = new Set([
  "identityfile",
  "userknownhostsfile",
]);

function stripInlineComment(line: string): string {
  let escaped = false;
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === "\\" && !escaped) {
      escaped = true;
      continue;
    }

    if (char === '"' && !escaped) {
      quoted = !quoted;
    }

    if (char === "#" && !escaped && !quoted) {
      return line.slice(0, i);
    }

    escaped = false;
  }

  return line;
}

function stripWrappingQuotes(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function splitConfigKeyValue(
  line: string,
): { key: string; value: string } | null {
  const trimmed = stripInlineComment(line).trim();
  if (!trimmed) {
    return null;
  }

  const match = /^\s*([^=\s]+)(?:\s+|=)(.+?)\s*$/.exec(trimmed);
  if (!match) {
    return null;
  }

  return {
    key: match[1].trim(),
    value: stripWrappingQuotes(match[2]),
  };
}

function globPatternToRegExp(pattern: string): RegExp {
  let output = "^";
  for (const char of pattern) {
    if (char === "*") {
      output += ".*";
      continue;
    }

    if (char === "?") {
      output += ".";
      continue;
    }

    output += /[\\^$.*+?()[\]{}|]/.test(char) ? `\\${char}` : char;
  }

  return new RegExp(`${output}$`);
}

function matchesPattern(host: string, pattern: string): boolean {
  return globPatternToRegExp(pattern).test(host);
}

function matchesHostPatterns(host: string, patterns: string[] | null): boolean {
  if (!patterns || patterns.length === 0) {
    return true;
  }

  let matched = false;
  for (const rawPattern of patterns) {
    const negated = rawPattern.startsWith("!");
    const pattern = negated ? rawPattern.slice(1) : rawPattern;
    if (!pattern) {
      continue;
    }

    if (!matchesPattern(host, pattern)) {
      continue;
    }

    if (negated) {
      return false;
    }

    matched = true;
  }

  return matched;
}

function containsGlob(input: string): boolean {
  return input.includes("*") || input.includes("?");
}

function expandPathForHome(input: string, homeDir: string): string {
  const trimmed = input.trim();
  if (!trimmed.startsWith("~")) {
    return trimmed;
  }

  if (trimmed === "~") {
    return homeDir;
  }

  if (trimmed.startsWith("~/")) {
    return join(homeDir, trimmed.slice(2));
  }

  return trimmed;
}

function listMatchingFiles(pattern: string, homeDir: string): string[] {
  const expanded = expandPathForHome(pattern, homeDir);
  if (!containsGlob(expanded)) {
    return existsSync(expanded) ? [expanded] : [];
  }

  const folder = dirname(expanded);
  const filePattern = basename(expanded);
  if (!existsSync(folder)) {
    return [];
  }

  const matcher = globPatternToRegExp(filePattern);
  return readdirSync(folder)
    .filter((name) => matcher.test(name))
    .map((name) => join(folder, name))
    .filter((path) => {
      try {
        return statSync(path).isFile();
      } catch {
        return false;
      }
    })
    .sort((left, right) => left.localeCompare(right));
}

function resolveIncludePattern(
  input: string,
  baseDir: string,
  homeDir: string,
): string[] {
  const expanded = expandPathForHome(input, homeDir);
  const absolute = isAbsolute(expanded) ? expanded : resolve(baseDir, expanded);
  return listMatchingFiles(absolute, homeDir);
}

function expandConfigPathValue(
  input: string,
  details: { host: string; port: number; user: string; homeDir: string },
): string {
  let output = expandPathForHome(input, details.homeDir);
  output = output.replaceAll("%d", details.homeDir);
  output = output.replaceAll("%h", details.host);
  output = output.replaceAll("%p", String(details.port));
  output = output.replaceAll("%r", details.user);
  return output;
}

function parseOptionalPort(input: string): number | null {
  const parsed = Number.parseInt(input.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function splitPathList(input: string): string[] {
  return input
    .split(/\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part.toLowerCase() !== "none");
}

export class SSHConfigService {
  private readonly homeDir: string;
  private readonly configPath: string;

  constructor(options: SSHConfigServiceOptions = {}) {
    this.homeDir = options.homeDir || process.env.HOME?.trim() || "";
    this.configPath =
      options.configPath || join(this.homeDir, ".ssh", "config");
  }

  resolve(input: SSHOptionSnapshot): ResolvedSSHConnectionOptions {
    if (!input.hostAlias) {
      throw createAppError(
        APP_ERROR_CODES.SSH_CONFIG_INVALID,
        "SSH server is required when Over SSH is enabled",
      );
    }

    if (!input.dbTargetHost || input.dbTargetPort <= 0) {
      throw createAppError(
        APP_ERROR_CODES.SSH_CONFIG_INVALID,
        "Database host and port are required for SSH tunnel target",
      );
    }

    const matched = this.resolveMatchedConfig(input.hostAlias);
    const host = matched.hostName || input.hostAlias;
    const port = input.port ?? matched.port ?? 22;
    const user = input.user || matched.user || getDefaultSSHUser();
    const identityFiles = matched.identityFiles.map((path) =>
      expandConfigPathValue(path, {
        host,
        port,
        user,
        homeDir: this.homeDir,
      }),
    );
    const privateKeyPath =
      input.privateKeyPath ||
      identityFiles.find((path) => existsSync(path)) ||
      identityFiles[0] ||
      "";
    const defaultKnownHostsPath = this.homeDir
      ? join(this.homeDir, ".ssh", "known_hosts")
      : getDefaultSSHKnownHostsPath();
    const knownHostsFiles = matched.knownHostsFiles.length
      ? matched.knownHostsFiles.map((path) =>
          expandConfigPathValue(path, {
            host,
            port,
            user,
            homeDir: this.homeDir,
          }),
        )
      : [defaultKnownHostsPath];
    const knownHostsPath =
      knownHostsFiles.find((path) => existsSync(path)) || knownHostsFiles[0];
    const strictHostKeyChecking = matched.strictHostKeyChecking || "accept-new";

    if (!host) {
      throw createAppError(
        APP_ERROR_CODES.SSH_CONFIG_INVALID,
        "Could not resolve the SSH host",
      );
    }

    if (!user) {
      throw createAppError(
        APP_ERROR_CODES.SSH_CONFIG_INVALID,
        "Could not resolve the SSH user",
      );
    }

    if (input.useKey && !privateKeyPath) {
      throw createAppError(
        APP_ERROR_CODES.SSH_CONFIG_INVALID,
        "SSH key auth is enabled but no private key path is configured",
      );
    }

    if (!input.useKey && !input.password) {
      throw createAppError(
        APP_ERROR_CODES.SSH_CONFIG_INVALID,
        "SSH password is required when Use SSH key is disabled",
      );
    }

    return {
      hostAlias: input.hostAlias,
      host,
      port,
      user,
      password: input.password,
      useKey: input.useKey,
      privateKeyPath,
      passphrase: input.passphrase,
      dbTargetHost: input.dbTargetHost,
      dbTargetPort: input.dbTargetPort,
      knownHostsPath,
      strictHostKeyChecking,
    };
  }

  private resolveMatchedConfig(hostAlias: string): ResolvedSSHConfigValues {
    const statements = this.readStatements();
    const result: ResolvedSSHConfigValues = {
      hostName: "",
      user: "",
      port: null,
      identityFiles: [],
      knownHostsFiles: [],
      strictHostKeyChecking: null,
    };

    for (const statement of statements) {
      if (!matchesHostPatterns(hostAlias, statement.patterns)) {
        continue;
      }

      if (statement.key === "hostname" && !result.hostName) {
        result.hostName = statement.value;
        continue;
      }

      if (statement.key === "user" && !result.user) {
        result.user = statement.value;
        continue;
      }

      if (statement.key === "port" && result.port === null) {
        result.port = parseOptionalPort(statement.value);
        continue;
      }

      if (statement.key === "stricthostkeychecking") {
        if (result.strictHostKeyChecking === null) {
          result.strictHostKeyChecking = normalizeSSHStrictHostKeyChecking(
            statement.value,
          );
        }
        continue;
      }

      if (statement.key === "identityfile") {
        result.identityFiles.push(statement.value);
        continue;
      }

      if (statement.key === "userknownhostsfile") {
        result.knownHostsFiles.push(...splitPathList(statement.value));
      }
    }

    return result;
  }

  private readStatements(): SSHConfigStatement[] {
    if (!existsSync(this.configPath)) {
      return [];
    }

    return this.parseFile(this.configPath, null, new Set<string>());
  }

  private parseFile(
    filePath: string,
    currentPatterns: string[] | null,
    visited: Set<string>,
  ): SSHConfigStatement[] {
    const resolvedPath = resolve(filePath);
    if (visited.has(resolvedPath) || !existsSync(resolvedPath)) {
      return [];
    }

    visited.add(resolvedPath);
    const output: SSHConfigStatement[] = [];
    const baseDir = dirname(resolvedPath);
    const lines = readFileSync(resolvedPath, "utf8").split(/\r?\n/);
    let nextPatterns = currentPatterns;

    for (const rawLine of lines) {
      const parsed = splitConfigKeyValue(rawLine);
      if (!parsed) {
        continue;
      }

      const key = parsed.key.trim().toLowerCase();
      if (key === "host") {
        const patterns = parsed.value
          .split(/\s+/)
          .map((part) => part.trim())
          .filter(Boolean);
        nextPatterns = patterns.length > 0 ? patterns : currentPatterns;
        continue;
      }

      if (key === "include") {
        const includes = parsed.value
          .split(/\s+/)
          .map((pattern) => pattern.trim())
          .filter(Boolean)
          .flatMap((pattern) =>
            resolveIncludePattern(pattern, baseDir, this.homeDir),
          );
        for (const includePath of includes) {
          output.push(...this.parseFile(includePath, nextPatterns, visited));
        }
        continue;
      }

      if (
        !REPEATABLE_SSH_CONFIG_KEYS.has(key) &&
        key !== "hostname" &&
        key !== "user" &&
        key !== "port" &&
        key !== "stricthostkeychecking"
      ) {
        continue;
      }

      output.push({
        patterns: nextPatterns,
        key,
        value: parsed.value.trim(),
      });
    }

    visited.delete(resolvedPath);
    return output;
  }
}
