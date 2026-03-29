import type { APIContext } from "astro";
import { releasePageUrl } from "../lib/marketing-content";
import { getLatestRelease } from "../lib/server/billing-db";
import { resolvePublicMacOSArchiveAsset } from "../lib/server/releases";
import { redirectResponse } from "../lib/server/runtime";

export const prerender = false;

export async function GET(context: APIContext): Promise<Response> {
  try {
    const db = context.locals.runtime?.env?.BILLING_DB;
    if (db) {
      const latestRelease = await getLatestRelease(db, "stable");
      const archiveAsset = latestRelease
        ? resolvePublicMacOSArchiveAsset(latestRelease)
        : null;

      if (archiveAsset) {
        return redirectResponse(archiveAsset.downloadUrl);
      }
    }
  } catch (error) {
    console.error("failed to resolve latest macOS archive", error);
  }

  return redirectResponse(`${releasePageUrl}/latest`);
}
