import type { APIRoute } from "astro";
import { z } from "zod";

import { getLatestRelease } from "../../../lib/server/release-db";
import { resolveUpdateManifestAsset } from "../../../lib/server/releases";
import { errorResponse, getReleaseDb, jsonResponse } from "../../../lib/server/runtime";

const updateCheckSchema = z.object({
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
    const release = await getLatestRelease(getReleaseDb(context), input.channel);
    const manifest = release && resolveUpdateManifestAsset(release, input);

    // Keep the response fields consumed by Electrobun clients.
    return jsonResponse({
      currentVersionAllowed: true,
      latestVersion: manifest ? release?.version : null,
      latestManifestUrl: manifest?.downloadUrl ?? null,
      latestPublicVersion: release?.version ?? null,
    });
  } catch (error) {
    return errorResponse(error);
  }
};
