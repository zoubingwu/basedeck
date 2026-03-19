import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import type { ConnectionProfile, ConnectorKind } from "../../shared/contracts";
import {
  readBooleanOption,
  readStringOption,
} from "../utils/connector-options";

const SSH_SUPPORTED_CONNECTOR_KINDS = new Set<ConnectorKind>([
  "mysql",
  "tidb",
  "postgres",
]);

export type SSHStrictHostKeyCheckingMode = "accept-new" | "ask" | "no" | "yes";

export type SSHOptionSnapshot = {
  enabled: boolean;
  hostAlias: string;
  port: number | null;
  user: string;
  password: string;
  useKey: boolean;
  privateKeyPath: string;
  passphrase: string;
  dbTargetHost: string;
  dbTargetPort: number;
};

export function supportsSSHTunnel(kind: ConnectorKind): boolean {
  return SSH_SUPPORTED_CONNECTOR_KINDS.has(kind);
}

export function isSSHTunnelEnabled(profile: ConnectionProfile): boolean {
  return (
    supportsSSHTunnel(profile.kind) &&
    readBooleanOption(profile.options, "sshEnabled", false)
  );
}

export function getDefaultSSHKnownHostsPath(): string {
  return join(homedir(), ".ssh", "known_hosts");
}

export function getDefaultSSHConfigPath(): string {
  return join(homedir(), ".ssh", "config");
}

export function getDefaultSSHUser(): string {
  try {
    return userInfo().username;
  } catch {
    return process.env.USER?.trim() || "";
  }
}

export function expandHomePath(input: string): string {
  const trimmed = input.trim();
  if (!trimmed.startsWith("~")) {
    return trimmed;
  }

  if (trimmed === "~") {
    return homedir();
  }

  if (trimmed.startsWith("~/")) {
    return join(homedir(), trimmed.slice(2));
  }

  return trimmed;
}

export function normalizeSSHStrictHostKeyChecking(
  value: string,
): SSHStrictHostKeyCheckingMode {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "off" ||
    normalized === "false" ||
    normalized === "0" ||
    normalized === "no"
  ) {
    return "no";
  }

  if (normalized === "accept-new" || normalized === "acceptnew") {
    return "accept-new";
  }

  if (normalized === "ask") {
    return "ask";
  }

  return "yes";
}

export function readSSHOptionSnapshot(
  profile: ConnectionProfile,
): SSHOptionSnapshot {
  const sshPortRaw = readStringOption(profile.options, "sshPort").trim();
  const dbTargetHost = readStringOption(profile.options, "host").trim();
  const dbTargetPort = Number.parseInt(
    readStringOption(profile.options, "port", "0"),
    10,
  );
  const sshPort = Number.parseInt(sshPortRaw, 10);

  return {
    enabled: isSSHTunnelEnabled(profile),
    hostAlias: readStringOption(profile.options, "sshHost").trim(),
    port: Number.isFinite(sshPort) && sshPort > 0 ? sshPort : null,
    user: readStringOption(profile.options, "sshUser").trim(),
    password: readStringOption(profile.options, "sshPassword"),
    useKey: readBooleanOption(profile.options, "sshUseKey", false),
    privateKeyPath: readStringOption(
      profile.options,
      "sshPrivateKeyPath",
    ).trim(),
    passphrase: readStringOption(profile.options, "sshPassphrase"),
    dbTargetHost,
    dbTargetPort:
      Number.isFinite(dbTargetPort) && dbTargetPort > 0 ? dbTargetPort : 0,
  };
}
