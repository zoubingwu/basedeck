import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import type { APIContext } from "astro";

import {
  getTelemetryGeo,
  hashInstallationId,
  parseTelemetryPingRequest,
  recordDownloadIntent,
  recordTelemetryPing,
  TELEMETRY_MAX_BODY_BYTES,
} from "./telemetry";

interface RecordedStatement {
  query: string;
  values: unknown[];
  runCalls: number;
}

function createRecordingDb(): {
  db: D1Database;
  statements: RecordedStatement[];
  batches: RecordedStatement[][];
} {
  const statements: RecordedStatement[] = [];
  const batches: RecordedStatement[][] = [];

  const db = {
    prepare(query: string) {
      const recorded: RecordedStatement = { query, values: [], runCalls: 0 };
      statements.push(recorded);
      const statement = {
        recorded,
        bind(...values: unknown[]) {
          recorded.values = values;
          return statement;
        },
        async run() {
          recorded.runCalls += 1;
          return { success: true };
        },
      };
      return statement;
    },
    async batch(batch: unknown[]) {
      batches.push(
        batch.map((item) => (item as { recorded: RecordedStatement }).recorded),
      );
      return [];
    },
  };

  return {
    db: db as unknown as D1Database,
    statements,
    batches,
  };
}

function withCf(request: Request, cf: Record<string, unknown>): Request {
  Reflect.set(request, "cf", cf);
  return request;
}

describe("telemetry migration", () => {
  it("creates the three isolated telemetry tables and enforces one active row per day", () => {
    const migration = readFileSync(
      new URL("../../../migrations/0003_telemetry.sql", import.meta.url),
      "utf8",
    );
    const sqlite = new Database(":memory:");

    sqlite.exec(migration);

    const tables = sqlite
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'telemetry_%' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    expect(tables).toEqual([
      "telemetry_daily_active",
      "telemetry_download_daily",
      "telemetry_installations",
    ]);

    const hash = "a".repeat(64);
    const values = [
      "2026-08-15",
      hash,
      "0.33.0",
      "darwin",
      "arm64",
      "CN",
      "SH",
      "2026-08-15T00:00:00.000Z",
    ] as const;
    const insert = sqlite.prepare(
      `INSERT INTO telemetry_daily_active (
        day, installation_hash, app_version, platform, arch,
        country, region_code, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day, installation_hash) DO NOTHING`,
    );
    insert.run(...values);
    insert.run(...values);

    expect(
      sqlite
        .query<{ count: number }, []>(
          "SELECT COUNT(*) AS count FROM telemetry_daily_active",
        )
        .get()?.count,
    ).toBe(1);
    sqlite.close();
  });
});

describe("parseTelemetryPingRequest", () => {
  it("accepts the exact client contract and normalizes safe strings", async () => {
    const request = new Request("https://basedeck.app/api/telemetry/ping", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        installationId: "550E8400-E29B-41D4-A716-446655440000",
        appVersion: " 0.33.0 ",
        platform: "darwin",
        arch: " ARM64 ",
      }),
    });

    await expect(parseTelemetryPingRequest(request)).resolves.toEqual({
      installationId: "550e8400-e29b-41d4-a716-446655440000",
      appVersion: "0.33.0",
      platform: "darwin",
      arch: "arm64",
    });
  });

  it("rejects extra fields and non-v4 UUIDs", async () => {
    const request = new Request("https://basedeck.app/api/telemetry/ping", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        installationId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
        appVersion: "0.33.0",
        platform: "darwin",
        arch: "arm64",
        deviceName: "must-not-be-accepted",
      }),
    });

    await expect(parseTelemetryPingRequest(request)).rejects.toMatchObject({
      name: "ZodError",
    });
  });

  it("requires JSON and enforces the byte limit before parsing", async () => {
    const wrongType = new Request("https://basedeck.app/api/telemetry/ping", {
      method: "POST",
      body: "{}",
    });
    await expect(parseTelemetryPingRequest(wrongType)).rejects.toMatchObject({
      status: 415,
      code: "unsupported_media_type",
    });

    const oversized = new Request("https://basedeck.app/api/telemetry/ping", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "x".repeat(TELEMETRY_MAX_BODY_BYTES + 1),
    });
    await expect(parseTelemetryPingRequest(oversized)).rejects.toMatchObject({
      status: 413,
      code: "payload_too_large",
    });
  });
});

describe("telemetry persistence", () => {
  it("uses only country and regionCode from Cloudflare request metadata", () => {
    const request = withCf(new Request("https://basedeck.app/download"), {
      country: "us",
      region: "California",
      regionCode: "ca",
      city: "San Francisco",
      postalCode: "94105",
    });

    expect(
      getTelemetryGeo({ request, locals: {} } as unknown as APIContext),
    ).toEqual({ country: "US", regionCode: "CA" });
  });

  it("hashes the UUID deterministically before storage", async () => {
    const installationId = "550e8400-e29b-41d4-a716-446655440000";
    const hash = await hashInstallationId(installationId);

    expect(hash).toHaveLength(64);
    expect(hash).not.toContain(installationId);
    expect(await hashInstallationId(installationId)).toBe(hash);
  });

  it("aggregates download intent by UTC day and the allowed dimensions", async () => {
    const { db, statements } = createRecordingDb();

    await recordDownloadIntent(db, {
      observedAt: new Date("2026-08-15T23:59:59.000Z"),
      version: "0.33.0",
      asset: "BaseDeck-0.33.0-macos-arm64.tar.gz",
      platform: "macos",
      country: "US",
      regionCode: "CA",
    });

    expect(statements).toHaveLength(1);
    expect(statements[0].query).toContain("download_count + 1");
    expect(statements[0].values).toEqual([
      "2026-08-15",
      "0.33.0",
      "BaseDeck-0.33.0-macos-arm64.tar.gz",
      "macos",
      "US",
      "CA",
      "2026-08-15T23:59:59.000Z",
      "2026-08-15T23:59:59.000Z",
    ]);
  });

  it("stores only the hash and batches installation plus one daily row", async () => {
    const { db, statements, batches } = createRecordingDb();
    const installationId = "550e8400-e29b-41d4-a716-446655440000";

    await recordTelemetryPing(db, {
      installationId,
      appVersion: "0.33.0",
      platform: "darwin",
      arch: "arm64",
      country: "CN",
      regionCode: "SH",
      observedAt: new Date("2026-08-15T04:05:06.000Z"),
    });

    expect(statements).toHaveLength(2);
    expect(batches).toEqual([statements]);
    expect(statements[1].query).toContain(
      "ON CONFLICT(day, installation_hash) DO NOTHING",
    );
    expect(statements.flatMap((statement) => statement.values)).not.toContain(
      installationId,
    );
    expect(statements[0].values[0]).toBe(
      await hashInstallationId(installationId),
    );
    expect(statements[1].values[0]).toBe("2026-08-15");
  });
});
