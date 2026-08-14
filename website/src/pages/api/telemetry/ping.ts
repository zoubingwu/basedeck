import type { APIRoute } from "astro";

import { errorResponse, jsonResponse } from "../../../lib/server/runtime";
import {
  consumeTelemetryRateLimit,
  getTelemetryDb,
  getTelemetryGeo,
  parseTelemetryPingRequest,
  recordTelemetryPing,
} from "../../../lib/server/telemetry";

export const prerender = false;

export const POST: APIRoute = async (context) => {
  try {
    if (!(await consumeTelemetryRateLimit(context, "app-startup"))) {
      return jsonResponse(
        {
          error: {
            code: "rate_limited",
            message: "Too many telemetry requests.",
          },
        },
        {
          status: 429,
          headers: {
            "cache-control": "no-store",
            "retry-after": "60",
          },
        },
      );
    }

    const input = await parseTelemetryPingRequest(context.request);
    await recordTelemetryPing(getTelemetryDb(context), {
      ...input,
      ...getTelemetryGeo(context),
      observedAt: new Date(),
    });

    return new Response(null, {
      status: 204,
      headers: {
        "cache-control": "no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
};
