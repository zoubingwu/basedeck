import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ConnectionProfile } from "../../shared/contracts";
import {
  ConnectionRuntimeService,
  type ResolvedRuntimeConnection,
} from "./connection-runtime-service";
import { ConnectorGatewayService } from "./connector-gateway-service";
import { SSHConfigService } from "./ssh-config-service";

const RUN_DOCKER_TESTS = process.env.BASEDECK_RUN_DOCKER_TESTS === "1";
const describeDocker = RUN_DOCKER_TESTS ? describe : describe.skip;
const ROOT_DIR = resolve(import.meta.dir, "../../..");
const STACK_SCRIPT = join(ROOT_DIR, "scripts", "run-ssh-integration-stack.sh");
const tempDirs: string[] = [];

function logStep(message: string): void {
  console.log(`[ssh-int] ${message}`);
}

function printOutput(command: string, output: string): void {
  const trimmed = output.trim();
  if (!trimmed) {
    return;
  }

  for (const line of trimmed.split(/\r?\n/)) {
    console.log(`[ssh-int:${command}] ${line}`);
  }
}

class PlaintextCredentialService {
  async resolveProfileForTest(
    profile: ConnectionProfile,
  ): Promise<ConnectionProfile> {
    return structuredClone(profile);
  }

  sanitizeConnectedProfile(profile: ConnectionProfile): ConnectionProfile {
    return {
      ...structuredClone(profile),
      options: {
        ...structuredClone(profile.options),
        password: "",
        sshPassword: "",
        sshPassphrase: "",
      },
    };
  }
}

function createSSHHome(): string {
  const homeDir = mkdtempSync(join(tmpdir(), "basedeck-ssh-int-"));
  mkdirSync(join(homeDir, ".ssh"), { recursive: true, mode: 0o700 });
  tempDirs.push(homeDir);
  writeFileSync(
    join(homeDir, ".ssh", "config"),
    [
      "Host basedeck-bastion",
      "  HostName 127.0.0.1",
      "  Port 2222",
      "  User basedeck",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  return homeDir;
}

function runStack(command: "up" | "down" | "logs" | "ps"): void {
  logStep(`stack ${command} start`);
  const result = Bun.spawnSync({
    cmd: ["bash", STACK_SCRIPT, command],
    cwd: ROOT_DIR,
    stdout: "pipe",
    stderr: "pipe",
    env: process.env,
  });
  const stdout = Buffer.from(result.stdout).toString("utf8");
  const stderr = Buffer.from(result.stderr).toString("utf8");
  printOutput(command, stdout);
  printOutput(command, stderr);

  if (result.exitCode === 0) {
    logStep(`stack ${command} done`);
    return;
  }

  throw new Error(
    `ssh integration stack '${command}' failed\nstdout:\n${stdout}\nstderr:\n${stderr}`,
  );
}

async function resolveRuntimeProfile(
  profile: ConnectionProfile,
  homeDir: string,
): Promise<ResolvedRuntimeConnection> {
  const runtimeService = new ConnectionRuntimeService(
    new PlaintextCredentialService() as never,
    {
      sshConfigService: new SSHConfigService({
        homeDir,
        configPath: join(homeDir, ".ssh", "config"),
      }),
    },
  );

  return runtimeService.resolveRuntimeConnection(profile);
}

function logResolvedRuntime(
  caseName: string,
  profile: ConnectionProfile,
  resolved: ResolvedRuntimeConnection,
  homeDir: string,
): void {
  logStep(`${caseName}: ssh home=${homeDir}`);
  logStep(
    `${caseName}: db target=${String(profile.options.host)}:${String(profile.options.port)} ssh alias=${String(profile.options.sshHost)}`,
  );
  logStep(
    `${caseName}: runtime endpoint=${String(resolved.runtimeProfile.options.host)}:${String(resolved.runtimeProfile.options.port)}`,
  );
  logStep(`${caseName}: known_hosts=${join(homeDir, ".ssh", "known_hosts")}`);
}

describeDocker("ssh integration", () => {
  const connectorService = new ConnectorGatewayService();

  beforeAll(() => {
    runStack("up");
  }, 180_000);

  afterAll(() => {
    try {
      runStack("down");
    } finally {
      while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (!dir) {
          continue;
        }
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("connects to postgres over ssh and reuses ssh config aliases", async () => {
    const homeDir = createSSHHome();
    const profile: ConnectionProfile = {
      name: "postgres over ssh",
      kind: "postgres",
      options: {
        host: "postgres-private",
        port: "5432",
        user: "basedeck",
        password: "basedeck",
        dbName: "basedeck",
        sshEnabled: true,
        sshHost: "basedeck-bastion",
        sshPassword: "basedeck",
      },
    };
    logStep("postgres: resolving runtime profile");
    const resolved = await resolveRuntimeProfile(profile, homeDir);
    logResolvedRuntime("postgres", profile, resolved, homeDir);

    try {
      expect(resolved.runtimeProfile.options.host).toBe("127.0.0.1");
      expect(resolved.runtimeProfile.options.port).not.toBe("5432");
      logStep("postgres: testing connector connection");
      await connectorService.testConnection(resolved.runtimeProfile);
      logStep("postgres: connector connection ok");

      const version = await connectorService.getVersion(
        resolved.runtimeProfile,
      );
      logStep(`postgres: version=${version}`);
      expect(version.toLowerCase()).toContain("postgres");

      const result = await connectorService.executeSQL(
        resolved.runtimeProfile,
        "select count(*) as count from public.widgets;",
      );
      logStep(`postgres: widgets count=${String(result.rows?.[0]?.count)}`);
      expect(Number(result.rows?.[0]?.count)).toBe(2);

      const knownHostsPath = join(homeDir, ".ssh", "known_hosts");
      expect(existsSync(knownHostsPath)).toBe(true);
      logStep(`postgres: known_hosts captured at ${knownHostsPath}`);
      expect(readFileSync(knownHostsPath, "utf8")).toContain(
        "[127.0.0.1]:2222",
      );
    } finally {
      logStep("postgres: closing tunnel");
      await resolved.tunnelHandle?.close();
    }
  }, 30_000);

  it("connects to mysql over ssh and executes queries through the tunnel", async () => {
    const homeDir = createSSHHome();
    const profile: ConnectionProfile = {
      name: "mysql over ssh",
      kind: "mysql",
      options: {
        host: "mysql-private",
        port: "3306",
        user: "basedeck",
        password: "basedeck",
        dbName: "basedeck",
        useTLS: false,
        sshEnabled: true,
        sshHost: "basedeck-bastion",
        sshPassword: "basedeck",
      },
    };
    logStep("mysql: resolving runtime profile");
    const resolved = await resolveRuntimeProfile(profile, homeDir);
    logResolvedRuntime("mysql", profile, resolved, homeDir);

    try {
      logStep("mysql: testing connector connection");
      await connectorService.testConnection(resolved.runtimeProfile);
      logStep("mysql: connector connection ok");

      const version = await connectorService.getVersion(
        resolved.runtimeProfile,
      );
      logStep(`mysql: version=${version}`);
      expect(version.length).toBeGreaterThan(0);

      const result = await connectorService.executeSQL(
        resolved.runtimeProfile,
        "select count(*) as count from widgets;",
      );
      logStep(`mysql: widgets count=${String(result.rows?.[0]?.count)}`);
      expect(Number(result.rows?.[0]?.count)).toBe(2);
    } finally {
      logStep("mysql: closing tunnel");
      await resolved.tunnelHandle?.close();
    }
  }, 30_000);
});
