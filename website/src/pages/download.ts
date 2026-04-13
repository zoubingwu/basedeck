import type { APIContext } from "astro";
import { releasePageUrl } from "../lib/marketing-content";
import { getLatestRelease } from "../lib/server/billing-db";
import {
  resolvePublicArchiveAsset,
  type PublicDownloadPlatform,
} from "../lib/server/releases";
import { redirectResponse } from "../lib/server/runtime";

export const prerender = false;

function detectDownloadPlatform(context: APIContext): PublicDownloadPlatform {
  const explicitPlatform = context.url.searchParams.get("platform")?.trim().toLowerCase();
  if (explicitPlatform === "windows") {
    return "windows";
  }

  if (explicitPlatform === "macos") {
    return "macos";
  }

  const userAgent = context.request.headers.get("user-agent")?.toLowerCase() || "";
  if (userAgent.includes("windows")) {
    return "windows";
  }

  return "macos";
}

export async function GET(context: APIContext): Promise<Response> {
  const platform = detectDownloadPlatform(context);

  try {
    const db = context.locals.runtime?.env?.BILLING_DB;
    if (db) {
      const latestRelease = await getLatestRelease(db, "stable");
      const archiveAsset = latestRelease
        ? resolvePublicArchiveAsset(latestRelease, platform)
        : null;

      if (archiveAsset) {
        return redirectResponse(archiveAsset.downloadUrl);
      }
    }
  } catch (error) {
    console.error(`failed to resolve latest ${platform} archive`, error);
  }

  return redirectResponse(`${releasePageUrl}/latest`);
}
