import { describe, expect, it, mock } from "bun:test";
import type {
  ConnectionMetadata,
  ConnectionProfile,
} from "../../shared/contracts";
import { SchemaRefreshService } from "./schema-refresh-service";

describe("SchemaRefreshService", () => {
  it("forces metadata rebuild and re-seeds schema context", async () => {
    const profile: ConnectionProfile = {
      id: "conn-1",
      name: "Demo DB",
      kind: "sqlite",
      options: {},
    };
    const metadata: ConnectionMetadata = {
      connectionId: "conn-1",
      connectionName: "Demo DB",
      lastExtracted: "2026-04-03T00:00:00.000Z",
      indexStatus: {
        storage: "memory",
        state: "ready",
        entityCap: 500,
        indexedEntityCount: 1,
        discoveredEntityCount: 1,
      },
      explorer: [],
      entities: {},
    };

    const metadataService = {
      ensureMetadata: mock(async () => metadata),
    } as any;
    const schemaContextCacheService = {
      ensureSeededFromMetadata: mock(async () => true),
      flushNow: mock(async () => {}),
    } as any;

    const service = new SchemaRefreshService(
      metadataService,
      schemaContextCacheService,
    );

    await service.refreshConnectionSchema("conn-1", profile);

    expect(metadataService.ensureMetadata).toHaveBeenCalledWith("conn-1", {
      force: true,
      reason: "manual_force",
      profileOverride: profile,
    });
    expect(
      schemaContextCacheService.ensureSeededFromMetadata,
    ).toHaveBeenCalledWith("conn-1", metadata);
    expect(schemaContextCacheService.flushNow).toHaveBeenCalledTimes(1);
  });

  it("flushes schema context even when nothing new is seeded", async () => {
    const metadataService = {
      ensureMetadata: mock(async () => ({
        connectionId: "conn-2",
        connectionName: "Demo DB",
        lastExtracted: "2026-04-03T00:00:00.000Z",
        indexStatus: {
          storage: "memory",
          state: "ready",
          entityCap: 500,
          indexedEntityCount: 0,
          discoveredEntityCount: 0,
        },
        explorer: [],
        entities: {},
      })),
    } as any;
    const schemaContextCacheService = {
      ensureSeededFromMetadata: mock(async () => false),
      flushNow: mock(async () => {}),
    } as any;

    const service = new SchemaRefreshService(
      metadataService,
      schemaContextCacheService,
    );

    await service.refreshConnectionSchema("conn-2");

    expect(schemaContextCacheService.flushNow).toHaveBeenCalledTimes(1);
  });
});
