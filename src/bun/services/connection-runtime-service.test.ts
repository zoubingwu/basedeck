import { describe, expect, it } from "bun:test";
import type { ConnectionProfile } from "../../shared/contracts";
import { ConnectionRuntimeService } from "./connection-runtime-service";
import type { ResolvedSSHConnectionOptions } from "./ssh-config-service";
import type { TunnelHandle } from "./ssh-tunnel-service";

class StubCredentialService {
  async resolveProfileForTest(
    profile: ConnectionProfile,
  ): Promise<ConnectionProfile> {
    return {
      ...profile,
    };
  }

  async resolveConnectionForConnect(): Promise<ConnectionProfile> {
    throw new Error("not implemented");
  }

  sanitizeConnectedProfile(profile: ConnectionProfile): ConnectionProfile {
    return {
      ...profile,
      options: {
        ...profile.options,
        password: "",
        sshPassword: "",
        sshPassphrase: "",
      },
    };
  }
}

class StubSSHConfigService {
  resolve(): ResolvedSSHConnectionOptions {
    return {
      hostAlias: "bastion",
      host: "bastion.internal",
      port: 22,
      user: "deploy",
      password: "ssh-secret",
      useKey: false,
      privateKeyPath: "",
      passphrase: "",
      dbTargetHost: "db.internal",
      dbTargetPort: 5432,
      knownHostsPath: "/tmp/known_hosts",
      strictHostKeyChecking: "accept-new",
    };
  }
}

class StubSSHTunnelService {
  async openTunnel(): Promise<TunnelHandle> {
    return {
      localHost: "127.0.0.1",
      localPort: 49123,
      close: async () => {},
    };
  }
}

describe("connection runtime service", () => {
  it("keeps display profile stable and rewrites runtime host and port", async () => {
    const service = new ConnectionRuntimeService(
      new StubCredentialService() as never,
      {
        sshConfigService: new StubSSHConfigService() as never,
        sshTunnelService: new StubSSHTunnelService() as never,
      },
    );

    const resolved = await service.resolveProfileForTest({
      id: "conn-1",
      name: "prod",
      kind: "postgres",
      options: {
        host: "db.internal",
        port: "5432",
        user: "app",
        password: "db-secret",
        sshEnabled: true,
        sshHost: "bastion",
        sshUser: "deploy",
        sshPassword: "ssh-secret",
      },
    });

    expect(resolved.displayProfile.options.host).toBe("db.internal");
    expect(resolved.displayProfile.options.port).toBe("5432");
    expect(resolved.displayProfile.options.password).toBe("");
    expect(resolved.displayProfile.options.sshPassword).toBe("");
    expect(resolved.runtimeProfile.options.host).toBe("127.0.0.1");
    expect(resolved.runtimeProfile.options.port).toBe("49123");
    expect(resolved.tunnelHandle?.localPort).toBe(49123);
  });
});
