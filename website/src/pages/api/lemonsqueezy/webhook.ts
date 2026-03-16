import type { APIRoute } from "astro";

import { processWebhook } from "../../../lib/server/license-service";
import { errorResponse, jsonResponse } from "../../../lib/server/runtime";

export const prerender = false;

export const POST: APIRoute = async (context) => {
  try {
    const rawBody = await context.request.text();
    const result = await processWebhook(
      context,
      rawBody,
      context.request.headers.get("x-signature"),
    );

    return jsonResponse({
      ok: true,
      duplicate: result.duplicate,
      eventName: result.eventName,
    });
  } catch (error) {
    return errorResponse(error);
  }
};
