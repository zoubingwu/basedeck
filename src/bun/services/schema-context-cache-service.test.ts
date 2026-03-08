import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ConnectionMetadata,
  EntityDataPage,
  EntitySchema,
} from "../../shared/contracts";
import { AppSecretCryptoService } from "./app-secret-crypto-service";
import { SchemaContextCacheService } from "./schema-context-cache-service";
import type {
  SecretDeleteInput,
  SecretGetInput,
  SecretSetInput,
  SecretStore,
} from "./secret-store";
import { SecretStoreError } from "./secret-store";

class MemorySecretStore implements SecretStore {
  private readonly values = new Map<string, string>();

  isSupported(): boolean {
    return true;
  }

  async setSecret(input: SecretSetInput): Promise<void> {
    this.values.set(`${input.service}:${input.account}`, input.value);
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
}

describe("schema context cache service", () => {
  let baseDir: string;
  let secretStore: MemorySecretStore;
  let cryptoService: AppSecretCryptoService;

  beforeEach(() => {
    baseDir = mkdtempSync(join(tmpdir(), "basedeck-schema-context-"));
    secretStore = new MemorySecretStore();
    cryptoService = new AppSecretCryptoService({ secretStore });
  });

  afterEach(() => {
    rmSync(baseDir, { recursive: true, force: true });
  });

  it("persists encrypted schema/sample cache and renders markdown", async () => {
    const service = new SchemaContextCacheService({
      baseDir,
      cryptoService,
      registerProcessHandlers: false,
      flushDelayMs: 1,
    });
    const schema: EntitySchema = {
      entity: {
        connectorKind: "postgres",
        entityType: "table",
        namespace: "public",
        name: "users",
      },
      fields: [
        { name: "id", type: "bigint", nullable: false, primaryKey: true },
        { name: "email", type: "text", nullable: false },
        { name: "org_id", type: "bigint", nullable: true },
      ],
      relationalTraits: {
        namespace: "public",
        tableType: "table",
        primaryKey: ["id"],
        foreignKeys: [
          {
            name: "users_org_id_fkey",
            columnNames: ["org_id"],
            refTableName: "orgs",
            refColumnNames: ["id"],
          },
        ],
      },
    };
    const page: EntityDataPage = {
      entity: schema.entity,
      fields: schema.fields,
      rows: [
        { id: 1, email: "alice@example.com", org_id: 10 },
        { id: 2, email: "bob@example.com", org_id: 11 },
      ],
    };

    await service.recordEntitySchema("conn-1", schema);
    await service.recordEntityPage("conn-1", page);
    await service.flushNow();

    const markdown = await service.renderPromptMarkdown("conn-1", {
      activeEntity: schema.entity,
    });
    expect(markdown).toContain("## Cached schema context");
    expect(markdown).toContain("### public.users");
    expect(markdown).toContain(
      "columns: id bigint not null pk, email text not null, org_id bigint",
    );
    expect(markdown).toContain("fks: org_id -> public.orgs.id");
    expect(markdown).toContain("id,email,org_id");
    expect(markdown).toContain("1,***,10");

    const persistedPath = join(baseDir, "schema-context", "conn-1.json.enc");
    expect(existsSync(persistedPath)).toBe(true);
    expect(readFileSync(persistedPath, "utf8")).not.toContain(
      "alice@example.com",
    );

    const reloaded = new SchemaContextCacheService({
      baseDir,
      cryptoService,
      registerProcessHandlers: false,
    });
    const restoredMarkdown = await reloaded.renderPromptMarkdown("conn-1");
    expect(restoredMarkdown).toContain("### public.users");
    expect(restoredMarkdown).toContain("2,***,11");
  });

  it("clears samples for DML and clears schema for DDL", async () => {
    const service = new SchemaContextCacheService({
      baseDir,
      cryptoService,
      registerProcessHandlers: false,
    });
    const schema: EntitySchema = {
      entity: {
        connectorKind: "sqlite",
        entityType: "table",
        namespace: "main",
        name: "orders",
      },
      fields: [
        { name: "id", type: "integer", nullable: false, primaryKey: true },
        { name: "status", type: "text", nullable: false },
      ],
      relationalTraits: {
        namespace: "main",
        tableType: "table",
        primaryKey: ["id"],
      },
    };

    await service.recordEntitySchema("conn-2", schema);
    await service.recordEntityPage("conn-2", {
      entity: schema.entity,
      fields: schema.fields,
      rows: [{ id: 1, status: "open" }],
    });
    await service.invalidateForExecutedSQL(
      "conn-2",
      "UPDATE orders SET status = 'closed' WHERE id = 1",
    );

    const dmlMarkdown = await service.renderPromptMarkdown("conn-2");
    expect(dmlMarkdown).toContain("### main.orders");
    expect(dmlMarkdown).not.toContain("sample:");

    await service.invalidateForExecutedSQL(
      "conn-2",
      "ALTER TABLE orders ADD COLUMN created_at text",
    );

    const ddlMarkdown = await service.renderPromptMarkdown("conn-2");
    expect(ddlMarkdown).toBe("");
  });

  it("seeds schema cache from metadata when no schema context exists yet", async () => {
    const service = new SchemaContextCacheService({
      baseDir,
      cryptoService,
      registerProcessHandlers: false,
    });
    const metadata: ConnectionMetadata = {
      connectionId: "conn-3",
      connectionName: "demo",
      lastExtracted: "2026-03-08T10:00:00.000Z",
      indexStatus: {
        storage: "memory",
        state: "ready",
        entityCap: 500,
        indexedEntityCount: 1,
        discoveredEntityCount: 1,
      },
      explorer: [],
      entities: {
        "sqlite|table|main|players": {
          key: "sqlite|table|main|players",
          label: "players",
          entity: {
            connectorKind: "sqlite",
            entityType: "table",
            namespace: "main",
            name: "players",
          },
          fields: [
            {
              name: "player_id",
              type: "text",
              nullable: false,
              primaryKey: true,
            },
            { name: "player_name", type: "text", nullable: false },
          ],
          relationalTraits: {
            namespace: "main",
            tableType: "table",
            primaryKey: ["player_id"],
          },
        },
      },
    };

    expect(await service.hasEntityContext("conn-3")).toBe(false);
    expect(await service.ensureSeededFromMetadata("conn-3", metadata)).toBe(
      true,
    );
    expect(await service.hasEntityContext("conn-3")).toBe(true);

    const markdown = await service.renderPromptMarkdown("conn-3");
    expect(markdown).toContain("### main.players");
    expect(markdown).toContain(
      "columns: player_id text not null pk, player_name text not null",
    );
  });
});
