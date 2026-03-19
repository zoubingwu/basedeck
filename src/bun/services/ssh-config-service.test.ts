import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SSHConfigService } from "./ssh-config-service";
import type { SSHOptionSnapshot } from "./ssh-options";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "basedeck-ssh-config-"));
  tempDirs.push(dir);
  return dir;
}

function createSnapshot(
  overrides: Partial<SSHOptionSnapshot> = {},
): SSHOptionSnapshot {
  return {
    enabled: true,
    hostAlias: "prod-bastion",
    port: null,
    user: "",
    password: "ssh-password",
    useKey: false,
    privateKeyPath: "",
    passphrase: "",
    dbTargetHost: "db.internal",
    dbTargetPort: 5432,
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) {
      continue;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("ssh config service", () => {
  it("resolves host aliases from ssh config and include files", () => {
    const homeDir = createTempDir();
    const sshDir = join(homeDir, ".ssh");
    mkdirSync(sshDir, { recursive: true });
    mkdirSync(join(sshDir, "config.d"), { recursive: true });

    writeFileSync(
      join(sshDir, "config"),
      `
Include ~/.ssh/config.d/*
Host *
  User default-user
Host prod-bastion
  HostName bastion.internal
  Port 2201
  User deploy
  UserKnownHostsFile ~/.ssh/known_hosts.custom
  StrictHostKeyChecking accept-new
`,
    );
    writeFileSync(
      join(sshDir, "config.d", "key.conf"),
      `
Host prod-bastion
  IdentityFile ~/.ssh/id_ed25519
`,
    );

    const service = new SSHConfigService({
      homeDir,
      configPath: join(sshDir, "config"),
    });

    const resolved = service.resolve(
      createSnapshot({
        useKey: true,
        password: "",
      }),
    );

    expect(resolved.host).toBe("bastion.internal");
    expect(resolved.port).toBe(2201);
    expect(resolved.user).toBe("default-user");
    expect(resolved.privateKeyPath).toBe(join(sshDir, "id_ed25519"));
    expect(resolved.knownHostsPath).toBe(join(sshDir, "known_hosts.custom"));
    expect(resolved.strictHostKeyChecking).toBe("accept-new");
  });

  it("prefers explicit form values over ssh config defaults", () => {
    const homeDir = createTempDir();
    const sshDir = join(homeDir, ".ssh");
    mkdirSync(sshDir, { recursive: true });

    writeFileSync(
      join(sshDir, "config"),
      `
Host prod-bastion
  HostName bastion.internal
  Port 2201
  User deploy
`,
    );

    const service = new SSHConfigService({
      homeDir,
      configPath: join(sshDir, "config"),
    });

    const resolved = service.resolve(
      createSnapshot({
        port: 2222,
        user: "root",
      }),
    );

    expect(resolved.host).toBe("bastion.internal");
    expect(resolved.port).toBe(2222);
    expect(resolved.user).toBe("root");
  });

  it("falls back to the current home known_hosts when config disables it", () => {
    const homeDir = createTempDir();
    const sshDir = join(homeDir, ".ssh");
    mkdirSync(sshDir, { recursive: true });

    writeFileSync(
      join(sshDir, "config"),
      `
Host prod-bastion
  HostName bastion.internal
  UserKnownHostsFile none
`,
    );

    const service = new SSHConfigService({
      homeDir,
      configPath: join(sshDir, "config"),
    });

    const resolved = service.resolve(createSnapshot());

    expect(resolved.knownHostsPath).toBe(join(sshDir, "known_hosts"));
  });
});
