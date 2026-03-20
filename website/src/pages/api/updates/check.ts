import type { APIRoute } from "astro";
import { z } from "zod";

import { checkForUpdates } from "../../../lib/server/license-service";
import { errorResponse, jsonResponse } from "../../../lib/server/runtime";

const updateCheckSchema = z.object({
  licenseKey: z.string().min(1),
  instanceId: z.string().trim().min(1).nullable().optional(),
  email: z.string().email().nullable().optional(),
  currentVersion: z.string().min(1),
  platform: z.enum(["macos", "windows", "linux"]),
  arch: z.string().trim().min(1).default("arm64"),
  channel: z.string().trim().min(1).default("stable"),
});

export const prerender = false;

export const POST: APIRoute = async (context) => {
  try {
    const body = await context.request.json();
    const input = updateCheckSchema.parse(body);
    const result = await checkForUpdates(context, {
      licenseKey: input.licenseKey,
      instanceId: input.instanceId ?? null,
      email: input.email ?? null,
      currentVersion: input.currentVersion,
      platform: input.platform,
      arch: input.arch,
      channel: input.channel,
    });

    return jsonResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
};
