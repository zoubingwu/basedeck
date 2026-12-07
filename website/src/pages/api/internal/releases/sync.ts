import type { APIRoute } from "astro";
import { z } from "zod";

import {
  errorResponse,
  getReleaseDb,
  jsonResponse,
} from "../../../../lib/server/runtime";
import { syncReleasePayloads } from "../../../../lib/server/releases";

const RELEASE_SYNC_SECRET =
  "17ad4336c46661ac68111173e875187327d9659a13b194bf22bab292a6fec202";

const releaseAssetSchema = z.object({
  name: z.string().min(1),
  browser_download_url: z.string().url(),
  size: z.number().int().nonnegative().optional(),
  content_type: z.string().min(1).optional(),
});

const releaseSchema = z.object({
  tag_name: z.string().min(1),
  name: z.string().nullable().optional(),
  body: z.string().nullable().optional(),
  html_url: z.string().url(),
  draft: z.boolean().optional(),
  prerelease: z.boolean().optional(),
  created_at: z.string().datetime().optional(),
  published_at: z.string().datetime(),
  assets: z.array(releaseAssetSchema).default([]),
});

const syncSchema = z.object({
  releases: z.array(releaseSchema).min(1),
});

function isAuthorized(request: Request, secret: string): boolean {
  const bearer = request.headers.get("authorization");
  if (bearer === `Bearer ${secret}`) {
    return true;
  }

  const headerSecret = request.headers.get("x-release-sync-secret");
  return headerSecret === secret;
}

export const prerender = false;

export const POST: APIRoute = async (context) => {
  try {
    if (!isAuthorized(context.request, RELEASE_SYNC_SECRET)) {
      return jsonResponse(
        {
          error: {
            code: "unauthorized",
            message: "Missing or invalid release sync secret.",
          },
        },
        { status: 401 },
      );
    }

    const payload = syncSchema.parse(await context.request.json());
    const stored = await syncReleasePayloads(
      getReleaseDb(context),
      payload.releases,
    );

    return jsonResponse({
      ok: true,
      received: payload.releases.length,
      stored,
    });
  } catch (error) {
    return errorResponse(error);
  }
};
