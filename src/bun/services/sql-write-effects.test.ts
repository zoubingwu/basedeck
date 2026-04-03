import { describe, expect, it, mock } from "bun:test";
import type { ConnectionProfile } from "../../shared/contracts";
import { applyExecutedSQLWriteEffects } from "./sql-write-effects";

describe("applyExecutedSQLWriteEffects", () => {
  it("marks write_dml dirty without scheduling a schema rebuild", async () => {
    const schemaRefreshService = {
      refreshConnectionSchema: mock(async () => {}),
    } as any;
    const schemaContextCacheService = {
      invalidateForExecutedSQL: mock(async () => {}),
    } as any;
    const metadataService = {
      markDirty: mock(() => {}),
    } as any;

    const analysis = await applyExecutedSQLWriteEffects({
      connectionId: "conn-1",
      profileOverride: null,
      query: "UPDATE users SET disabled = true WHERE id = 42",
      metadataService,
      schemaContextCacheService,
      schemaRefreshService,
    });

    expect(analysis.statementKind).toBe("write_dml");
    expect(
      schemaContextCacheService.invalidateForExecutedSQL,
    ).toHaveBeenCalled();
    expect(metadataService.markDirty).toHaveBeenCalledWith(
      "conn-1",
      "write_invalidated",
    );
    expect(schemaRefreshService.refreshConnectionSchema).not.toHaveBeenCalled();
  });

  it("starts best-effort schema rebuilds for write_ddl without rejecting success", async () => {
    const profile: ConnectionProfile = {
      id: "conn-1",
      name: "Demo DB",
      kind: "sqlite",
      options: {},
    };
    const schemaRefreshService = {
      refreshConnectionSchema: mock(async () => {
        throw new Error("background refresh failed");
      }),
    } as any;
    const schemaContextCacheService = {
      invalidateForExecutedSQL: mock(async () => {}),
    } as any;
    const metadataService = {
      markDirty: mock(() => {}),
    } as any;

    await expect(
      applyExecutedSQLWriteEffects({
        connectionId: "conn-1",
        profileOverride: profile,
        query: "ALTER TABLE users ADD COLUMN email text",
        metadataService,
        schemaContextCacheService,
        schemaRefreshService,
      }),
    ).resolves.toMatchObject({
      classification: "write",
      statementKind: "write_ddl",
    });

    expect(schemaRefreshService.refreshConnectionSchema).toHaveBeenCalledWith(
      "conn-1",
      profile,
    );
  });

  it("swallows post-write cache side-effect failures", async () => {
    const schemaRefreshService = {
      refreshConnectionSchema: mock(async () => {}),
    } as any;
    const schemaContextCacheService = {
      invalidateForExecutedSQL: mock(async () => {
        throw new Error("cache unavailable");
      }),
    } as any;
    const metadataService = {
      markDirty: mock(() => {
        throw new Error("metadata unavailable");
      }),
    } as any;

    await expect(
      applyExecutedSQLWriteEffects({
        connectionId: "conn-1",
        query: "UPDATE users SET disabled = true WHERE id = 42",
        metadataService,
        schemaContextCacheService,
        schemaRefreshService,
      }),
    ).resolves.toMatchObject({
      classification: "write",
      statementKind: "write_dml",
    });
  });
});
