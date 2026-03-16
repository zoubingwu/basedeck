import type { APIRoute } from "astro";
import { z } from "zod";

import { activateLicense } from "../../../lib/server/license-service";
import { errorResponse, jsonResponse } from "../../../lib/server/runtime";

const activateSchema = z.object({
  email: z.string().email(),
  licenseKey: z.string().min(1),
  deviceFingerprint: z.string().min(1),
  deviceName: z.string().trim().min(1).nullable().optional(),
  platform: z.enum(["macos", "windows", "linux"]),
  currentVersion: z.string().trim().min(1).nullable().optional(),
});

export const prerender = false;

export const POST: APIRoute = async (context) => {
  try {
    const input = activateSchema.parse(await context.request.json());
    const result = await activateLicense(context, {
      email: input.email,
      licenseKey: input.licenseKey,
      deviceFingerprint: input.deviceFingerprint,
      deviceName: input.deviceName ?? null,
      platform: input.platform,
      currentVersion: input.currentVersion ?? null,
    });

    return jsonResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
};
