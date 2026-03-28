import { describe, expect, it } from "bun:test";
import {
  APP_BUNDLE_IDENTIFIER,
  APP_DISPLAY_NAME,
} from "../../shared/app-identity";
import type {
  ConnectionProfile,
  DesktopLicenseState,
  LicenseSettings,
  StoredConnectionProfile,
} from "../../shared/contracts";
import { toDesktopLicenseState } from "../../shared/contracts";
import { AppSecretCryptoService } from "./app-secret-crypto-service";
import { ConnectionCredentialService } from "./connection-credential-service";
import type {
  SecretDeleteInput,
  SecretGetInput,
  SecretSetInput,
  SecretStore,
} from "./secret-store";
import { SecretStoreError } from "./secret-store";

class MemorySecretStore implements SecretStore {
  private readonly values = new Map<string, string>();
  private authorizeCalls = 0;

  isSupported(): boolean {
    return true;
  }

  async setSecret(input: SecretSetInput): Promise<void> {
    this.values.set(`${input.service}:${input.account}`, input.value);
  }

  async authorize(_reason: string): Promise<void> {
    this.authorizeCalls += 1;
  }

  async getSecret(input: SecretGetInput): Promise<string> {
    const key = `${input.service}:${input.account}`;
    const value = this.values.get(key);
    if (!value) {
      throw new SecretStoreError("SECRET_NOT_FOUND", "not found");
    }
    return value;
  }

  async deleteSecret(input: SecretDeleteInput): Promise<void> {
    this.values.delete(`${input.service}:${input.account}`);
  }

  setValue(service: string, account: string, value: string): void {
    this.values.set(`${service}:${account}`, value);
  }

  hasValue(service: string, account: string): boolean {
    return this.values.has(`${service}:${account}`);
  }

  keys(): string[] {
    return Array.from(this.values.keys()).sort();
  }

  readAuthorizeCalls(): number {
    return this.authorizeCalls;
  }
}

class MemoryConfigService {
  private nextId = 1;
  private readonly connections = new Map<string, StoredConnectionProfile>();
  private license: LicenseSettings = {};

  constructor(
    seed?: Record<string, StoredConnectionProfile>,
    options: { license?: LicenseSettings } = {},
  ) {
    for (const [id, profile] of Object.entries(seed || {})) {
      this.connections.set(id, {
        ...profile,
        id: undefined,
      });
    }
    this.license = { ...(options.license || {}) };
  }

  getAllConnections(): Record<string, StoredConnectionProfile> {
    return Object.fromEntries(
      Array.from(this.connections.entries()).map(([id, profile]) => [
        id,
        {
          ...profile,
          id,
        },
      ]),
    );
  }

  getConnection(connectionId: string): StoredConnectionProfile | null {
    const profile = this.connections.get(connectionId);
    return profile
      ? {
          ...profile,
          id: connectionId,
        }
      : null;
  }

  addOrUpdateConnection(profile: StoredConnectionProfile): string {
    const id = profile.id?.trim() || `generated-${this.nextId++}`;
    this.connections.set(id, {
      ...profile,
      id: undefined,
    });
    return id;
  }

  deleteConnection(connectionId: string): void {
    this.connections.delete(connectionId);
  }

  getLicenseSettings(): LicenseSettings {
    return { ...this.license };
  }

  getLicenseState(): DesktopLicenseState {
    return toDesktopLicenseState(this.license);
  }
}

class StubConnectorGatewayService {
  getSecretFieldKeys(kind: string): string[] {
    if (kind === "postgres") {
      return ["password", "token"];
    }

    if (kind === "bigquery") {
      return ["serviceAccountJson"];
    }

    return [];
  }
}

describe("connection credential service", () => {
  it("stores saved secrets as encrypted payloads and restores them on connect", async () => {
    const configService = new MemoryConfigService();
    const connectorService = new StubConnectorGatewayService();
    const secretStore = new MemorySecretStore();
    const cryptoService = new AppSecretCryptoService({ secretStore });
    const service = new ConnectionCredentialService(
      configService as never,
      connectorService as never,
      {
        cryptoService,
        platform: "darwin",
      },
    );

    const connectionId = await service.saveConnection({
      name: "prod",
      kind: "postgres",
      options: {
        host: "db.internal",
        user: "linus",
        password: "secret-1",
      },
    });

    const stored = configService.getConnection(connectionId);
    expect(stored?.options.password).toBeUndefined();
    expect(stored?.encryptedOptions?.password).toBeDefined();
    expect(JSON.stringify(stored?.encryptedOptions)).not.toContain("secret-1");
    expect(secretStore.keys()).toEqual([
      `${APP_BUNDLE_IDENTIFIER}:${APP_DISPLAY_NAME}`,
    ]);

    const connected = await service.resolveConnectionForConnect(connectionId);
    expect(connected.options.password).toBe("secret-1");

    const savedForUi = service.getSavedConnectionsForUI()[connectionId];
    expect(savedForUi.options.password).toBe("");
  });

  it("reuses stored secrets during test-connection", async () => {
    const connectionId = "conn-2";
    const configService = new MemoryConfigService();
    const connectorService = new StubConnectorGatewayService();
    const secretStore = new MemorySecretStore();
    const cryptoService = new AppSecretCryptoService({ secretStore });
    const saveService = new ConnectionCredentialService(
      configService as never,
      connectorService as never,
      {
        cryptoService,
        platform: "darwin",
      },
    );

    await saveService.saveConnection({
      id: connectionId,
      name: "prod",
      kind: "postgres",
      options: {
        host: "db.internal",
        password: "secret-2",
      },
    });

    const resolved = await saveService.resolveProfileForTest({
      id: connectionId,
      name: "prod",
      kind: "postgres",
      options: {
        host: "db.internal",
        password: "",
      },
    } satisfies ConnectionProfile);

    expect(resolved.options.password).toBe("secret-2");
  });

  it("stores imported BigQuery JSON as an encrypted secret", async () => {
    const configService = new MemoryConfigService();
    const connectorService = new StubConnectorGatewayService();
    const secretStore = new MemorySecretStore();
    const cryptoService = new AppSecretCryptoService({ secretStore });
    const service = new ConnectionCredentialService(
      configService as never,
      connectorService as never,
      {
        cryptoService,
        platform: "darwin",
      },
    );

    const connectionId = await service.saveConnection({
      name: "bq",
      kind: "bigquery",
      options: {
        projectId: "analytics-prod",
        serviceAccountJson:
          '{"type":"service_account","client_email":"svc@example.com","private_key":"key"}',
      },
    });

    const stored = configService.getConnection(connectionId);
    expect(stored?.options.serviceAccountJson).toBeUndefined();
    expect(stored?.encryptedOptions?.serviceAccountJson).toBeDefined();
  });

  it("reuses a stored BigQuery credential during test-connection", async () => {
    const connectionId = "bq-conn";
    const configService = new MemoryConfigService();
    const connectorService = new StubConnectorGatewayService();
    const secretStore = new MemorySecretStore();
    const cryptoService = new AppSecretCryptoService({ secretStore });
    const service = new ConnectionCredentialService(
      configService as never,
      connectorService as never,
      {
        cryptoService,
        platform: "darwin",
      },
    );

    await service.saveConnection({
      id: connectionId,
      name: "bq",
      kind: "bigquery",
      options: {
        projectId: "analytics-prod",
        serviceAccountJson:
          '{"type":"service_account","client_email":"svc@example.com","private_key":"key"}',
      },
    });

    const resolved = await service.resolveProfileForTest({
      id: connectionId,
      name: "bq",
      kind: "bigquery",
      options: {
        projectId: "analytics-prod",
        serviceAccountJson: "",
      },
    } satisfies ConnectionProfile);

    expect(String(resolved.options.serviceAccountJson)).toContain(
      "service_account",
    );
  });

  it("authorizes stored secret reuse only once per app launch", async () => {
    const connectionId = "conn-3";
    const configService = new MemoryConfigService();
    const connectorService = new StubConnectorGatewayService();
    const secretStore = new MemorySecretStore();
    const cryptoService = new AppSecretCryptoService({ secretStore });
    const service = new ConnectionCredentialService(
      configService as never,
      connectorService as never,
      {
        cryptoService,
        platform: "darwin",
      },
    );

    await service.saveConnection({
      id: connectionId,
      name: "prod",
      kind: "postgres",
      options: {
        host: "db.internal",
        password: "secret-3",
      },
    });

    const connected = await service.resolveConnectionForConnect(connectionId);
    expect(connected.options.password).toBe("secret-3");

    const resolved = await service.resolveProfileForTest({
      id: connectionId,
      name: "prod",
      kind: "postgres",
      options: {
        host: "db.internal",
        password: "",
      },
    } satisfies ConnectionProfile);

    expect(resolved.options.password).toBe("secret-3");
    expect(secretStore.readAuthorizeCalls()).toBe(1);
  });

  it("blocks a third saved connection for community users", async () => {
    const configService = new MemoryConfigService({
      "conn-1": {
        name: "one",
        kind: "mysql",
        options: {},
      },
      "conn-2": {
        name: "two",
        kind: "mysql",
        options: {},
      },
    });
    const connectorService = new StubConnectorGatewayService();
    const service = new ConnectionCredentialService(
      configService as never,
      connectorService as never,
      {
        platform: "linux",
      },
    );

    await expect(
      service.saveConnection({
        name: "three",
        kind: "mysql",
        options: {},
      }),
    ).rejects.toMatchObject({
      code: "COMMUNITY_CONNECTION_LIMIT_REACHED",
    });
  });

  it("allows more than two saved connections for pro users", async () => {
    const configService = new MemoryConfigService(
      {
        "conn-1": {
          name: "one",
          kind: "mysql",
          options: {},
        },
        "conn-2": {
          name: "two",
          kind: "mysql",
          options: {},
        },
      },
      {
        license: {
          licenseKey: "key",
          status: "active",
          currentVersionAllowed: true,
        },
      },
    );
    const connectorService = new StubConnectorGatewayService();
    const service = new ConnectionCredentialService(
      configService as never,
      connectorService as never,
      {
        platform: "linux",
      },
    );

    const connectionId = await service.saveConnection({
      name: "three",
      kind: "mysql",
      options: {},
    });

    expect(connectionId).toBeTruthy();
  });

  it("allows more than two saved connections when the dev override is enabled", async () => {
    const configService = new MemoryConfigService({
      "conn-1": {
        name: "one",
        kind: "mysql",
        options: {},
      },
      "conn-2": {
        name: "two",
        kind: "mysql",
        options: {},
      },
    });
    const connectorService = new StubConnectorGatewayService();
    const service = new ConnectionCredentialService(
      configService as never,
      connectorService as never,
      {
        platform: "linux",
        isProLimitsUnlocked: () => true,
      },
    );

    const connectionId = await service.saveConnection({
      name: "three",
      kind: "mysql",
      options: {},
    });

    expect(connectionId).toBeTruthy();
  });
});
