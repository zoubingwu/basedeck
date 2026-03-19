import { createHmac, timingSafeEqual } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { dirname } from "node:path";
import { Client, type ClientChannel, type ConnectConfig, utils } from "ssh2";
import {
  APP_ERROR_CODES,
  createAppError,
  isAppError,
} from "../../shared/app-errors";
import { logger } from "./logger-service";
import type { ResolvedSSHConnectionOptions } from "./ssh-config-service";
import type { SSHStrictHostKeyCheckingMode } from "./ssh-options";

export type TunnelHandle = {
  localHost: "127.0.0.1";
  localPort: number;
  close: () => Promise<void>;
};

type OpenTunnelOptions = {
  onDidClose?: (error?: Error) => void;
};

type KnownHostsEntry = {
  hostPatterns: string[];
  keyType: string;
  keyBody: string;
};

const SSH_TUNNEL_DEBUG = process.env.BASEDECK_DEBUG_SSH_TUNNEL === "1";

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

function matchesPattern(input: string, pattern: string): boolean {
  return globPatternToRegExp(pattern).test(input);
}

function hmacSha1Base64(host: string, saltBase64: string): string {
  const salt = Buffer.from(saltBase64, "base64");
  return createHmac("sha1", salt).update(host).digest("base64");
}

function parseKnownHostsFile(filePath: string): KnownHostsEntry[] {
  if (!existsSync(filePath)) {
    return [];
  }

  const content = readFileSync(filePath, "utf8");
  const entries: KnownHostsEntry[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const parts = line.split(/\s+/);
    if (parts.length < 3) {
      continue;
    }

    const offset = parts[0].startsWith("@") ? 1 : 0;
    const hosts = parts[offset];
    const keyType = parts[offset + 1];
    const keyBody = parts[offset + 2];

    if (!hosts || !keyType || !keyBody) {
      continue;
    }

    entries.push({
      hostPatterns: hosts.split(",").map((item) => item.trim()),
      keyType,
      keyBody,
    });
  }

  return entries;
}

function buildHostCandidates(
  hostAlias: string,
  host: string,
  port: number,
): string[] {
  const values = new Set<string>();
  const seeds = [hostAlias, host].filter(Boolean);

  for (const seed of seeds) {
    values.add(seed);
    if (port !== 22) {
      values.add(`[${seed}]:${port}`);
    }
  }

  return Array.from(values);
}

function matchesKnownHost(pattern: string, candidates: string[]): boolean {
  if (pattern.startsWith("|1|")) {
    const parts = pattern.split("|");
    if (parts.length < 4) {
      return false;
    }

    const saltBase64 = parts[2];
    const hashBase64 = parts[3];
    return candidates.some(
      (candidate) => hmacSha1Base64(candidate, saltBase64) === hashBase64,
    );
  }

  return candidates.some((candidate) => matchesPattern(candidate, pattern));
}

function resolvePublicKeyMaterial(key: Buffer): { type: string; body: string } {
  const parsed = utils.parseKey(key);
  if (parsed instanceof Error) {
    throw createAppError(
      APP_ERROR_CODES.SSH_HOST_KEY_VERIFICATION_FAILED,
      parsed.message,
    );
  }

  const publicKey = parsed.getPublicSSH();
  return {
    type: parsed.type,
    body: publicKey.toString("base64"),
  };
}

function verifyKnownHost(
  input: ResolvedSSHConnectionOptions,
  key: Buffer,
): { accepted: boolean; isKnown: boolean } {
  const strictMode = input.strictHostKeyChecking;
  if (strictMode === "no") {
    return {
      accepted: true,
      isKnown: false,
    };
  }

  const publicKey = resolvePublicKeyMaterial(key);
  const entries = parseKnownHostsFile(input.knownHostsPath);
  const candidates = buildHostCandidates(
    input.hostAlias,
    input.host,
    input.port,
  );

  for (const entry of entries) {
    if (
      !entry.hostPatterns.some((pattern) =>
        matchesKnownHost(pattern, candidates),
      )
    ) {
      continue;
    }

    if (entry.keyType !== publicKey.type) {
      continue;
    }

    const left = Buffer.from(entry.keyBody, "base64");
    const right = Buffer.from(publicKey.body, "base64");
    if (left.length === right.length && timingSafeEqual(left, right)) {
      return {
        accepted: true,
        isKnown: true,
      };
    }

    throw createAppError(
      APP_ERROR_CODES.SSH_HOST_KEY_VERIFICATION_FAILED,
      "SSH host key does not match the known_hosts entry",
    );
  }

  if (strictMode === "accept-new") {
    mkdirSync(dirname(input.knownHostsPath), { recursive: true, mode: 0o700 });
    const hostEntry =
      input.port === 22 ? input.host : `[${input.host}]:${input.port}`;
    appendFileSync(
      input.knownHostsPath,
      `${hostEntry} ${publicKey.type} ${publicKey.body}\n`,
      {
        mode: 0o600,
      },
    );
    return {
      accepted: true,
      isKnown: false,
    };
  }

  throw createAppError(
    APP_ERROR_CODES.SSH_HOST_KEY_VERIFICATION_FAILED,
    "SSH host is not trusted yet. Add it to known_hosts first.",
  );
}

function toSSHAppError(error: unknown): Error {
  if (isAppError(error)) {
    return error;
  }

  const message =
    error instanceof Error ? error.message : String(error ?? "unknown error");
  const lower = message.toLowerCase();

  if (
    lower.includes("all configured authentication methods failed") ||
    lower.includes("authentication failed")
  ) {
    return createAppError(APP_ERROR_CODES.SSH_AUTH_FAILED, message);
  }

  if (
    lower.includes("bad passphrase") ||
    lower.includes("cannot parse privatekey") ||
    lower.includes("unsupported key format") ||
    lower.includes("private key")
  ) {
    return createAppError(APP_ERROR_CODES.SSH_PRIVATE_KEY_INVALID, message);
  }

  if (
    lower.includes("getaddrinfo") ||
    lower.includes("econnrefused") ||
    lower.includes("timed out") ||
    lower.includes("timeout") ||
    lower.includes("enotfound") ||
    lower.includes("ehostunreach") ||
    lower.includes("network is unreachable")
  ) {
    return createAppError(APP_ERROR_CODES.SSH_BASTION_UNREACHABLE, message);
  }

  if (lower.includes("host key")) {
    return createAppError(
      APP_ERROR_CODES.SSH_HOST_KEY_VERIFICATION_FAILED,
      message,
    );
  }

  return createAppError(APP_ERROR_CODES.SSH_TUNNEL_FAILED, message);
}

function toConnectConfig(input: ResolvedSSHConnectionOptions): ConnectConfig {
  const config: ConnectConfig = {
    host: input.host,
    port: input.port,
    username: input.user,
    keepaliveInterval: 15_000,
    keepaliveCountMax: 3,
    readyTimeout: 10_000,
  };

  if (input.useKey) {
    try {
      config.privateKey = readFileSync(input.privateKeyPath, "utf8");
    } catch (error) {
      throw createAppError(
        APP_ERROR_CODES.SSH_PRIVATE_KEY_INVALID,
        error instanceof Error ? error.message : String(error),
      );
    }

    if (input.passphrase) {
      config.passphrase = input.passphrase;
    }
  } else {
    config.password = input.password;
  }

  return config;
}

export class SSHTunnelService {
  async openTunnel(
    input: ResolvedSSHConnectionOptions,
    options: OpenTunnelOptions = {},
  ): Promise<TunnelHandle> {
    const client = new Client();
    const sockets = new Set<Socket>();
    const channels = new Set<ClientChannel>();
    let server: Server | null = null;
    let resolved = false;
    let closed = false;
    let hostVerifierError: Error | null = null;

    const closeResources = async (error?: Error): Promise<void> => {
      if (closed) {
        return;
      }

      closed = true;

      for (const socket of sockets) {
        socket.destroy();
      }
      sockets.clear();

      for (const channel of channels) {
        channel.destroy();
      }
      channels.clear();

      if (server) {
        await new Promise<void>((resolveClose) => {
          server?.close(() => resolveClose());
        });
      }

      client.end();
      client.destroy();

      if (resolved) {
        try {
          options.onDidClose?.(error);
        } catch (callbackError) {
          logger.warn(
            `ssh tunnel close callback failed: ${String(callbackError)}`,
          );
        }
      }
    };

    const connectConfig = toConnectConfig(input);
    connectConfig.hostVerifier = (key: Buffer) => {
      try {
        const verdict = verifyKnownHost(input, key);
        return verdict.accepted;
      } catch (error) {
        hostVerifierError = toSSHAppError(error);
        return false;
      }
    };

    return await new Promise<TunnelHandle>((resolveTunnel, rejectTunnel) => {
      const rejectOnce = (error: unknown) => {
        const appError = toSSHAppError(hostVerifierError || error);
        void closeResources(appError).finally(() => rejectTunnel(appError));
      };

      client.once("error", (error) => {
        if (resolved) {
          void closeResources(toSSHAppError(hostVerifierError || error));
          return;
        }

        rejectOnce(error);
      });

      client.once("ready", () => {
        server = createServer((socket) => {
          sockets.add(socket);
          let tunnelChannel: ClientChannel | null = null;
          const pendingChunks: Buffer[] = [];

          if (SSH_TUNNEL_DEBUG) {
            logger.debug(
              `ssh tunnel accepted local socket remote=${socket.remoteAddress || "unknown"}:${socket.remotePort || 0} target=${input.dbTargetHost}:${input.dbTargetPort}`,
            );
          }

          socket.on("data", (chunk: Buffer) => {
            if (SSH_TUNNEL_DEBUG) {
              logger.debug(
                `ssh tunnel local->remote bytes=${chunk.length} target=${input.dbTargetHost}:${input.dbTargetPort}`,
              );
            }

            if (!tunnelChannel) {
              pendingChunks.push(Buffer.from(chunk));
              return;
            }

            tunnelChannel.write(chunk);
          });

          socket.on("end", () => {
            tunnelChannel?.end();
          });

          socket.on("error", () => {
            tunnelChannel?.destroy();
          });

          client.forwardOut(
            socket.remoteAddress || "127.0.0.1",
            socket.remotePort || 0,
            input.dbTargetHost,
            input.dbTargetPort,
            (error, channel) => {
              if (error || !channel) {
                if (SSH_TUNNEL_DEBUG) {
                  logger.debug(
                    `ssh tunnel forwardOut failed target=${input.dbTargetHost}:${input.dbTargetPort} error=${String(error)}`,
                  );
                }
                socket.destroy(toSSHAppError(error));
                return;
              }

              if (SSH_TUNNEL_DEBUG) {
                logger.debug(
                  `ssh tunnel forwardOut ready target=${input.dbTargetHost}:${input.dbTargetPort}`,
                );
              }

              tunnelChannel = channel;
              channels.add(channel);
              for (const pendingChunk of pendingChunks) {
                channel.write(pendingChunk);
              }
              pendingChunks.length = 0;

              channel.on("data", (chunk: Buffer) => {
                if (SSH_TUNNEL_DEBUG) {
                  logger.debug(
                    `ssh tunnel remote->local bytes=${chunk.length} target=${input.dbTargetHost}:${input.dbTargetPort}`,
                  );
                }
                socket.write(chunk);
              });
              channel.on("end", () => {
                socket.end();
              });

              const cleanup = () => {
                sockets.delete(socket);
                channels.delete(channel);
                if (tunnelChannel === channel) {
                  tunnelChannel = null;
                }
              };

              socket.on("close", cleanup);
              channel.on("close", cleanup);
              channel.on("error", () => {
                socket.destroy();
              });
            },
          );
        });

        server.once("error", (error) => {
          if (resolved) {
            void closeResources(toSSHAppError(error));
            return;
          }

          rejectOnce(error);
        });

        server.listen(0, "127.0.0.1", () => {
          const address = server?.address();
          if (!address || typeof address === "string") {
            rejectOnce(new Error("failed to bind SSH tunnel listener"));
            return;
          }

          resolved = true;
          logger.info(
            `ssh tunnel ready bastion=${input.user}@${input.host}:${input.port} target=${input.dbTargetHost}:${input.dbTargetPort} local=127.0.0.1:${address.port}`,
          );
          resolveTunnel({
            localHost: "127.0.0.1",
            localPort: address.port,
            close: () => closeResources(),
          });
        });
      });

      client.on("close", () => {
        if (!resolved || closed) {
          return;
        }

        const error =
          hostVerifierError ||
          createAppError(
            APP_ERROR_CODES.SSH_TUNNEL_CLOSED,
            "SSH tunnel closed unexpectedly",
          );
        void closeResources(error);
      });

      try {
        client.connect(connectConfig);
      } catch (error) {
        rejectOnce(error);
      }
    });
  }
}
