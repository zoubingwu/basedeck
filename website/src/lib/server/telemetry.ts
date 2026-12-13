import type { APIContext } from "astro";
import { z } from "zod";

import { HttpError } from "./runtime";

export const TELEMETRY_MAX_BODY_BYTES = 2_048;

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+_-]*$/;
const SAFE_ARCH_PATTERN = /^[0-9A-Za-z][0-9A-Za-z_-]*$/;
const COUNTRY_PATTERN = /^[A-Z]{2}$/;
const REGION_CODE_PATTERN = /^[A-Z0-9-]{1,16}$/;

const telemetryPingSchema = z
  .object({
    installationId: z
      .string()
      .trim()
      .regex(UUID_V4_PATTERN, "installationId must be a UUIDv4")
      .transform((value) => value.toLowerCase()),
    appVersion: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(
        SAFE_VERSION_PATTERN,
        "appVersion contains unsupported characters",
      ),
    platform: z.enum(["darwin", "win32", "linux"]),
    arch: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(SAFE_ARCH_PATTERN, "arch contains unsupported characters")
      .transform((value) => value.toLowerCase()),
  })
  .strict();

const geoSchema = z.object({
  country: z.string().regex(COUNTRY_PATTERN),
  regionCode: z
    .string()
    .max(16)
    .refine(
      (value) => value === "" || REGION_CODE_PATTERN.test(value),
      "invalid regionCode",
    ),
});

const downloadIntentSchema = geoSchema.extend({
  observedAt: z.date(),
  version: z.string().trim().min(1).max(64).regex(SAFE_VERSION_PATTERN),
  asset: z.string().trim().min(1).max(255),
  platform: z.enum(["macos", "windows", "linux"]),
});

const storedPingSchema = telemetryPingSchema.extend({
  ...geoSchema.shape,
  observedAt: z.date(),
});

export type TelemetryPingInput = z.infer<typeof telemetryPingSchema>;
export type TelemetryGeo = z.infer<typeof geoSchema>;
export type DownloadIntentInput = z.infer<typeof downloadIntentSchema>;
export type StoredTelemetryPingInput = z.infer<typeof storedPingSchema>;
export type TelemetryRateLimitKey = "app-startup" | "download";

interface TelemetryCfProperties {
  country?: unknown;
  regionCode?: unknown;
}

function payloadTooLarge(): HttpError {
  return new HttpError(
    413,
    "payload_too_large",
    `Telemetry payload must not exceed ${TELEMETRY_MAX_BODY_BYTES} bytes.`,
  );
}

async function readLimitedBody(request: Request): Promise<string> {
  const contentLength = request.headers.get("content-length")?.trim();
  if (contentLength) {
    if (!/^\d+$/.test(contentLength)) {
      throw new HttpError(
        400,
        "invalid_content_length",
        "Content-Length must be a non-negative integer.",
      );
    }
    if (Number(contentLength) > TELEMETRY_MAX_BODY_BYTES) {
      throw payloadTooLarge();
    }
  }

  if (!request.body) {
    throw new HttpError(400, "invalid_json", "A JSON body is required.");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    totalBytes += value.byteLength;
    if (totalBytes > TELEMETRY_MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw payloadTooLarge();
    }
    chunks.push(value);
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    throw new HttpError(
      400,
      "invalid_json",
      "Request body must be UTF-8 JSON.",
    );
  }
}

export async function parseTelemetryPingRequest(
  request: Request,
): Promise<TelemetryPingInput> {
  const mediaType = request.headers
    .get("content-type")
    ?.split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  if (mediaType !== "application/json") {
    throw new HttpError(
      415,
      "unsupported_media_type",
      "Content-Type must be application/json.",
    );
  }

  const rawBody = await readLimitedBody(request);
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new HttpError(
      400,
      "invalid_json",
      "Request body must be valid JSON.",
    );
  }

  return telemetryPingSchema.parse(payload);
}

function normalizeCountry(value: unknown): string {
  if (typeof value !== "string") {
    return "XX";
  }
  const normalized = value.trim().toUpperCase();
  return COUNTRY_PATTERN.test(normalized) ? normalized : "XX";
}

function normalizeRegionCode(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const normalized = value.trim().toUpperCase();
  return REGION_CODE_PATTERN.test(normalized) ? normalized : "";
}

export function getTelemetryGeo(context: APIContext): TelemetryGeo {
  const requestCf = (
    context.request as Request & { readonly cf?: TelemetryCfProperties }
  ).cf;
  const cf = requestCf ?? context.locals.runtime?.cf;
  const country = normalizeCountry(cf?.country);

  return {
    country,
    regionCode: country === "XX" ? "" : normalizeRegionCode(cf?.regionCode),
  };
}

export function getTelemetryDb(context: APIContext): D1Database {
  const db = context.locals.runtime?.env?.BASEDECK_DB;
  if (!db) {
    throw new HttpError(
      500,
      "missing_telemetry_db",
      "Cloudflare D1 binding BASEDECK_DB is not configured.",
    );
  }
  return db;
}

export async function consumeTelemetryRateLimit(
  context: APIContext,
  key: TelemetryRateLimitKey,
): Promise<boolean> {
  const rateLimiter = context.locals.runtime?.env?.TELEMETRY_RATE_LIMITER;
  if (!rateLimiter) {
    throw new HttpError(
      500,
      "missing_telemetry_rate_limiter",
      "Cloudflare rate limiting binding TELEMETRY_RATE_LIMITER is not configured.",
    );
  }

  return (await rateLimiter.limit({ key })).success;
}

export async function hashInstallationId(
  installationId: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(installationId.toLowerCase()),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function recordDownloadIntent(
  db: D1Database,
  rawInput: DownloadIntentInput,
): Promise<void> {
  const input = downloadIntentSchema.parse(rawInput);
  const observedAt = input.observedAt.toISOString();
  const day = observedAt.slice(0, 10);

  await db
    .prepare(
      `INSERT INTO telemetry_download_daily (
        day,
        version,
        asset,
        platform,
        country,
        region_code,
        download_count,
        first_seen_at,
        last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(day, version, asset, platform, country, region_code)
      DO UPDATE SET
        download_count = telemetry_download_daily.download_count + 1,
        last_seen_at = excluded.last_seen_at`,
    )
    .bind(
      day,
      input.version,
      input.asset,
      input.platform,
      input.country,
      input.regionCode,
      observedAt,
      observedAt,
    )
    .run();
}

export async function recordTelemetryPing(
  db: D1Database,
  rawInput: StoredTelemetryPingInput,
): Promise<void> {
  const input = storedPingSchema.parse(rawInput);
  const installationHash = await hashInstallationId(input.installationId);
  const observedAt = input.observedAt.toISOString();
  const day = observedAt.slice(0, 10);

  const installationStatement = db
    .prepare(
      `INSERT INTO telemetry_installations (
        installation_hash,
        first_seen_at,
        last_seen_at,
        first_version,
        current_version,
        platform,
        arch,
        country,
        region_code
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(installation_hash)
      DO UPDATE SET
        last_seen_at = excluded.last_seen_at,
        current_version = excluded.current_version,
        platform = excluded.platform,
        arch = excluded.arch,
        country = excluded.country,
        region_code = excluded.region_code`,
    )
    .bind(
      installationHash,
      observedAt,
      observedAt,
      input.appVersion,
      input.appVersion,
      input.platform,
      input.arch,
      input.country,
      input.regionCode,
    );

  const dailyStatement = db
    .prepare(
      `INSERT INTO telemetry_daily_active (
        day,
        installation_hash,
        app_version,
        platform,
        arch,
        country,
        region_code,
        recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day, installation_hash) DO NOTHING`,
    )
    .bind(
      day,
      installationHash,
      input.appVersion,
      input.platform,
      input.arch,
      input.country,
      input.regionCode,
      observedAt,
    );

  await db.batch([installationStatement, dailyStatement]);
}

export async function scheduleTelemetryWrite(
  context: APIContext,
  write: Promise<void>,
): Promise<void> {
  const handledWrite = write.catch((error: unknown) => {
    const errorName = error instanceof Error ? error.name : "UnknownError";
    console.error(`failed to persist telemetry (${errorName})`);
  });
  const executionContext = context.locals.runtime?.ctx;

  if (executionContext) {
    executionContext.waitUntil(handledWrite);
    return;
  }

  await handledWrite;
}
