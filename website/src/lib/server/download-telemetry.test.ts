import { describe, expect, it } from "vitest";
import type { APIContext } from "astro";

import { GET } from "../../pages/download";

const RELEASE_ROW = {
  tag_name: "v0.33.0",
  version: "0.33.0",
  channel: "stable",
  is_prerelease: 0,
  published_at: "2026-08-15T00:00:00.000Z",
  release_url:
    "https://github.com/zoubingwu/basedeck-releases/releases/tag/v0.33.0",
  title: "BaseDeck 0.33.0",
  notes: null,
  assets_json: JSON.stringify([
    {
      name: "BaseDeck-0.33.0-windows-x64.exe",
      downloadUrl:
        "https://github.com/zoubingwu/basedeck-releases/releases/download/v0.33.0/BaseDeck-0.33.0-windows-x64.exe",
      size: 123,
      contentType: "application/octet-stream",
    },
  ]),
  source_created_at: "2026-08-15T00:00:00.000Z",
  source_updated_at: "2026-08-15T00:00:00.000Z",
  last_synced_at: "2026-08-15T00:00:00.000Z",
};

describe("GET /download telemetry", () => {
  it("schedules an aggregate write without delaying the redirect", async () => {
    const telemetryBindings: unknown[][] = [];
    const rateLimitKeys: string[] = [];
    const scheduled: Promise<unknown>[] = [];
    let finishWrite: (() => void) | undefined;
    const pendingWrite = new Promise<void>((resolve) => {
      finishWrite = resolve;
    });

    const db = {
      prepare(query: string) {
        const statement = {
          bind(...values: unknown[]) {
            if (query.includes("telemetry_download_daily")) {
              telemetryBindings.push(values);
            }
            return statement;
          },
          async first() {
            return query.includes("FROM app_releases") ? RELEASE_ROW : null;
          },
          async run() {
            if (query.includes("telemetry_download_daily")) {
              return pendingWrite;
            }
            return { success: true };
          },
        };
        return statement;
      },
    };

    const request = new Request(
      "https://basedeck.app/download?platform=windows",
      {
        headers: {
          referer: "https://example.com/private-campaign",
          "user-agent": "Secret Browser/1.0",
        },
      },
    );
    Reflect.set(request, "cf", {
      country: "ca",
      regionCode: "on",
      city: "Toronto",
    });
    const context = {
      request,
      url: new URL(request.url),
      locals: {
        runtime: {
          env: {
            BASEDECK_DB: db as unknown as D1Database,
            TELEMETRY_RATE_LIMITER: {
              async limit({ key }: { key: string }) {
                rateLimitKeys.push(key);
                return { success: true };
              },
            } as RateLimit,
          },
          ctx: {
            waitUntil(promise: Promise<unknown>) {
              scheduled.push(promise);
            },
          },
        },
      },
    } as unknown as APIContext;

    const response = await GET(context);

    expect(response.status).toBe(302);
    expect(
      response.headers.get("location")?.endsWith("/BaseDeck-0.33.0-windows-x64.exe"),
    ).toBe(true);
    expect(scheduled).toHaveLength(1);
    expect(rateLimitKeys).toEqual(["download"]);
    expect(telemetryBindings).toHaveLength(1);
    expect(telemetryBindings[0].slice(1, 6)).toEqual([
      "0.33.0",
      "BaseDeck-0.33.0-windows-x64.exe",
      "windows",
      "CA",
      "ON",
    ]);
    expect(telemetryBindings[0]).not.toContain("Secret Browser/1.0");
    expect(telemetryBindings[0]).not.toContain(
      "https://example.com/private-campaign",
    );

    finishWrite?.();
    await scheduled[0];
  });

  it("keeps the direct installer redirect while skipping the telemetry write when rate limited", async () => {
    let releaseReadCalls = 0;
    let telemetryWriteCalls = 0;
    const db = {
      prepare(query: string) {
        const statement = {
          bind() {
            return statement;
          },
          async first() {
            releaseReadCalls += 1;
            return RELEASE_ROW;
          },
          async run() {
            if (query.includes("telemetry_download_daily")) {
              telemetryWriteCalls += 1;
            }
            return { success: true };
          },
        };
        return statement;
      },
    };
    const context = {
      request: new Request("https://basedeck.app/download?platform=windows"),
      url: new URL("https://basedeck.app/download?platform=windows"),
      locals: {
        runtime: {
          env: {
            BASEDECK_DB: db as unknown as D1Database,
            TELEMETRY_RATE_LIMITER: {
              async limit() {
                return { success: false };
              },
            } as RateLimit,
          },
        },
      },
    } as unknown as APIContext;

    const response = await GET(context);

    expect(response.status).toBe(302);
    expect(
      response.headers.get("location")?.endsWith("/BaseDeck-0.33.0-windows-x64.exe"),
    ).toBe(true);
    expect(releaseReadCalls).toBe(1);
    expect(telemetryWriteCalls).toBe(0);
  });
});
