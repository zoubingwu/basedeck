import type { APIRoute } from "astro";
import { z } from "zod";

import { deactivateLicense } from "../../../lib/server/license-service";
import { errorResponse, jsonResponse } from "../../../lib/server/runtime";

const deactivateSchema = z.object({
  licenseKey: z.string().min(1),
  instanceId: z.string().trim().min(1),
});

export const prerender = false;

export const POST: APIRoute = async (context) => {
  try {
    const input = deactivateSchema.parse(await context.request.json());
    const result = await deactivateLicense(context, input);
    return jsonResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
};
