import type { APIRoute } from "astro";
import { z } from "zod";

import { authorizeDownload } from "../../../../lib/server/license-service";
import {
  errorResponse,
  jsonResponse,
  toOptionalString,
} from "../../../../lib/server/runtime";

const authorizeSchema = z.object({
  licenseKey: z.string().min(1),
  instanceId: z.string().trim().min(1).nullable().optional(),
  email: z.string().email().nullable().optional(),
  assetKind: z.enum(["installer", "update-manifest"]).default("installer"),
  platform: z.enum(["macos", "windows", "linux"]).default("macos"),
  arch: z.string().trim().min(1).default("arm64"),
  channel: z.string().trim().min(1).default("stable"),
});

export const prerender = false;

export const POST: APIRoute = async (context) => {
  try {
    const version = toOptionalString(context.params.version);
    if (!version) {
      return jsonResponse(
        {
          error: {
            code: "missing_version",
            message: "Missing release version parameter.",
          },
        },
        { status: 400 },
      );
    }

    const input = authorizeSchema.parse(await context.request.json());
    const result = await authorizeDownload(context, {
      version,
      assetKind: input.assetKind,
      licenseKey: input.licenseKey,
      instanceId: input.instanceId ?? null,
      email: input.email ?? null,
      platform: input.platform,
      arch: input.arch,
      channel: input.channel,
    });

    return jsonResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
};
