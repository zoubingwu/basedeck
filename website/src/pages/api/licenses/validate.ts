import type { APIRoute } from "astro";
import { z } from "zod";

import { validateLicense } from "../../../lib/server/license-service";
import { errorResponse, jsonResponse } from "../../../lib/server/runtime";

const validateSchema = z.object({
  licenseKey: z.string().min(1),
  instanceId: z.string().trim().min(1).nullable().optional(),
  email: z.string().email().nullable().optional(),
  currentVersion: z.string().trim().min(1).nullable().optional(),
});

export const prerender = false;

export const POST: APIRoute = async (context) => {
  try {
    const input = validateSchema.parse(await context.request.json());
    const result = await validateLicense(context, {
      licenseKey: input.licenseKey,
      instanceId: input.instanceId ?? null,
      email: input.email ?? null,
      currentVersion: input.currentVersion ?? null,
    });

    return jsonResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
};
