import type { APIContext } from "astro";
import { ZodError } from "zod";

export interface WebsiteRuntimeEnv {
  APP_URL?: string;
  NODE_ENV?: string;
  BASEDECK_LOCAL_LICENSE_DEV_MODE?: string;
  LEMONSQUEEZY_API_KEY?: string;
  LEMONSQUEEZY_STORE_ID?: string;
  LEMONSQUEEZY_WEBHOOK_SECRET?: string;
  LEMONSQUEEZY_PRODUCT_ID?: string;
  LEMONSQUEEZY_VARIANT_ID?: string;
  LEMONSQUEEZY_WEBHOOK_URL?: string;
  LEMONSQUEEZY_SUCCESS_URL?: string;
  LEMONSQUEEZY_CANCEL_URL?: string;
  BASEDECK_DB?: D1Database;
  TELEMETRY_RATE_LIMITER?: RateLimit;
}

export interface BillingConfig {
  apiKey: string;
  storeId: number;
  webhookSecret: string;
  productId: number;
  variantId: number;
  successUrl: string;
}

const NO_INDEX_HEADER_VALUE = "noindex, nofollow";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

function readRuntimeValue(
  context: APIContext,
  name: keyof WebsiteRuntimeEnv,
): string | undefined {
  const runtimeValue = context.locals.runtime?.env?.[name];
  if (typeof runtimeValue === "string" && runtimeValue.trim()) {
    return runtimeValue.trim();
  }

  const astroValue = (import.meta.env as Record<string, unknown>)[name];
  if (typeof astroValue === "string" && astroValue.trim()) {
    return astroValue.trim();
  }

  const processValue = process.env[name];
  if (typeof processValue === "string" && processValue.trim()) {
    return processValue.trim();
  }

  return undefined;
}

export function readRuntimeFlag(
  context: APIContext,
  name: keyof WebsiteRuntimeEnv,
): boolean {
  const value = readRuntimeValue(context, name);
  return value === "1" || value === "true";
}

function requireString(
  context: APIContext,
  name: keyof WebsiteRuntimeEnv,
): string {
  const value = readRuntimeValue(context, name);
  if (!value) {
    throw new HttpError(
      500,
      "missing_env",
      `Missing required env var ${name}.`,
    );
  }
  return value;
}

function requireNumber(
  context: APIContext,
  name: keyof WebsiteRuntimeEnv,
): number {
  const value = requireString(context, name);
  const parsed = Number.parseInt(value, 10);

  if (!Number.isFinite(parsed)) {
    throw new HttpError(
      500,
      "invalid_env",
      `Env var ${name} must be a valid integer.`,
    );
  }

  return parsed;
}

export function getBillingConfig(context: APIContext): BillingConfig {
  const requestUrl = new URL(context.request.url);
  const appUrl = readRuntimeValue(context, "APP_URL") ?? requestUrl.origin;
  const successUrl =
    readRuntimeValue(context, "LEMONSQUEEZY_SUCCESS_URL") ??
    `${appUrl}/billing/success`;

  return {
    apiKey: requireString(context, "LEMONSQUEEZY_API_KEY"),
    storeId: requireNumber(context, "LEMONSQUEEZY_STORE_ID"),
    webhookSecret: requireString(context, "LEMONSQUEEZY_WEBHOOK_SECRET"),
    productId: requireNumber(context, "LEMONSQUEEZY_PRODUCT_ID"),
    variantId: requireNumber(context, "LEMONSQUEEZY_VARIANT_ID"),
    successUrl,
  };
}

export function getBillingDb(context: APIContext): D1Database {
  const db = context.locals.runtime?.env?.BASEDECK_DB;
  if (!db) {
    throw new HttpError(
      500,
      "missing_billing_db",
      "Cloudflare D1 binding BASEDECK_DB is not configured.",
    );
  }
  return db;
}

export function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("x-robots-tag", NO_INDEX_HEADER_VALUE);

  return new Response(JSON.stringify(body), {
    ...init,
    headers,
  });
}

export function redirectResponse(location: string, status = 302): Response {
  const headers = new Headers();
  headers.set("location", location);
  headers.set("x-robots-tag", NO_INDEX_HEADER_VALUE);

  return new Response(null, {
    status,
    headers,
  });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return jsonResponse(
      {
        error: {
          code: error.code,
          message: error.message,
        },
      },
      { status: error.status },
    );
  }

  if (error instanceof ZodError) {
    return jsonResponse(
      {
        error: {
          code: "invalid_request",
          message: error.issues.map((issue) => issue.message).join("; "),
        },
      },
      { status: 400 },
    );
  }

  console.error(error);
  return jsonResponse(
    {
      error: {
        code: "internal_error",
        message: "Unexpected server error.",
      },
    },
    { status: 500 },
  );
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function toOptionalString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

export function toBoolean(value: unknown): boolean {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    return value !== 0;
  }

  if (typeof value === "string") {
    return value === "true" || value === "1";
  }

  return false;
}

export function toObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

export function toIsoString(value: unknown): string | null {
  const maybeString = toOptionalString(value);
  if (!maybeString) {
    return null;
  }

  const parsed = new Date(maybeString);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString();
}

export function addOneYear(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    throw new HttpError(
      500,
      "invalid_date",
      `Invalid ISO date string: ${isoDate}`,
    );
  }

  parsed.setUTCFullYear(parsed.getUTCFullYear() + 1);
  return parsed.toISOString();
}
