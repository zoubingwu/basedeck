import type { APIContext } from "astro";
import { ZodError } from "zod";

export interface WebsiteRuntimeEnv {
  BASEDECK_DB?: D1Database;
  RELEASE_SYNC_SECRET?: string;
  TELEMETRY_RATE_LIMITER?: RateLimit;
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

export function getReleaseDb(context: APIContext): D1Database {
  const db = context.locals.runtime?.env?.BASEDECK_DB;
  if (!db) {
    throw new HttpError(
      500,
      "missing_release_db",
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
