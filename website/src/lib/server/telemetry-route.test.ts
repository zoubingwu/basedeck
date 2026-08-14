import { describe, expect, it } from "bun:test";
import type { APIContext } from "astro";

import { POST } from "../../pages/api/telemetry/ping";

function createContext(request: Request): {
  context: APIContext;
  boundValues: unknown[][];
  rateLimitKeys: string[];
} {
  return createContextWithRateLimit(request, true);
}

function createContextWithRateLimit(
  request: Request,
  rateLimitSuccess: boolean,
): {
  context: APIContext;
  boundValues: unknown[][];
  rateLimitKeys: string[];
} {
  const boundValues: unknown[][] = [];
  const rateLimitKeys: string[] = [];
  const db = {
    prepare() {
      const statement = {
        bind(...values: unknown[]) {
          boundValues.push(values);
          return statement;
        },
      };
      return statement;
    },
    async batch() {
      return [];
    },
  };

  Reflect.set(request, "cf", {
    country: "de",
    regionCode: "be",
    city: "Berlin",
  });
  return {
    context: {
      request,
      locals: {
        runtime: {
          env: {
            BASEDECK_DB: db as unknown as D1Database,
            TELEMETRY_RATE_LIMITER: {
              async limit({ key }: { key: string }) {
                rateLimitKeys.push(key);
                return { success: rateLimitSuccess };
              },
            } as RateLimit,
          },
        },
      },
    } as unknown as APIContext,
    boundValues,
    rateLimitKeys,
  };
}

describe("POST /api/telemetry/ping", () => {
  it("persists a valid ping and returns an empty 204", async () => {
    const installationId = "550e8400-e29b-41d4-a716-446655440000";
    const { context, boundValues, rateLimitKeys } = createContext(
      new Request("https://basedeck.app/api/telemetry/ping", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          installationId,
          appVersion: "0.33.0",
          platform: "win32",
          arch: "x64",
        }),
      }),
    );

    const response = await POST(context);

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(rateLimitKeys).toEqual(["app-startup"]);
    expect(boundValues).toHaveLength(2);
    expect(boundValues.flat()).not.toContain(installationId);
    expect(boundValues[0].slice(-2)).toEqual(["DE", "BE"]);
  });

  it("returns a structured client error without touching D1", async () => {
    const { context, boundValues } = createContext(
      new Request("https://basedeck.app/api/telemetry/ping", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "{}",
      }),
    );

    const response = await POST(context);
    const body: unknown = await response.json();

    expect(response.status).toBe(415);
    expect(body).toEqual({
      error: {
        code: "unsupported_media_type",
        message: "Content-Type must be application/json.",
      },
    });
    expect(boundValues).toHaveLength(0);
  });

  it("returns 429 before parsing or writing when the edge limit is exhausted", async () => {
    const { context, boundValues, rateLimitKeys } = createContextWithRateLimit(
      new Request("https://basedeck.app/api/telemetry/ping", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "{}",
      }),
      false,
    );

    const response = await POST(context);

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(rateLimitKeys).toEqual(["app-startup"]);
    expect(boundValues).toHaveLength(0);
  });
});
