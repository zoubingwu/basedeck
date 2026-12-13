import type { APIContext } from "astro";
import { releasePageUrl } from "../lib/marketing-content";
import { getLatestRelease } from "../lib/server/release-db";
import {
  type PublicDownloadPlatform,
  resolvePublicArchiveAsset,
} from "../lib/server/releases";
import { redirectResponse } from "../lib/server/runtime";
import {
  consumeTelemetryRateLimit,
  getTelemetryGeo,
  recordDownloadIntent,
  scheduleTelemetryWrite,
} from "../lib/server/telemetry";

export const prerender = false;

function detectDownloadPlatform(context: APIContext): PublicDownloadPlatform {
  const explicitPlatform = context.url.searchParams
    .get("platform")
    ?.trim()
    .toLowerCase();
  if (
    explicitPlatform === "windows" ||
    explicitPlatform === "macos" ||
    explicitPlatform === "linux"
  ) {
    return explicitPlatform;
  }

  const userAgent =
    context.request.headers.get("user-agent")?.toLowerCase() || "";
  if (userAgent.includes("windows")) {
    return "windows";
  }

  if (userAgent.includes("linux") && !userAgent.includes("android")) {
    return "linux";
  }

  return "macos";
}

export async function GET(context: APIContext): Promise<Response> {
  const platform = detectDownloadPlatform(context);
  const userAgent = context.request.headers.get("user-agent") ?? "";
  const linuxArm = platform === "linux" && /aarch64|arm64/i.test(userAgent);
  const arch = context.url.searchParams.get("arch") ?? (linuxArm ? "arm64" : null);

  try {
    const db = context.locals.runtime?.env?.BASEDECK_DB;
    if (db) {
      const latestRelease = await getLatestRelease(db, "stable");
      const archiveAsset = latestRelease
        ? resolvePublicArchiveAsset(latestRelease, platform, arch)
        : null;

      if (latestRelease && archiveAsset) {
        let shouldRecord = false;
        try {
          shouldRecord = await consumeTelemetryRateLimit(context, "download");
        } catch (error) {
          const errorName =
            error instanceof Error ? error.name : "UnknownError";
          console.error(`failed to limit download telemetry (${errorName})`);
        }

        if (shouldRecord) {
          await scheduleTelemetryWrite(
            context,
            recordDownloadIntent(db, {
              observedAt: new Date(),
              version: latestRelease.version,
              asset: archiveAsset.name,
              platform,
              ...getTelemetryGeo(context),
            }),
          );
        }
        return redirectResponse(archiveAsset.downloadUrl);
      }
    }
  } catch (error) {
    console.error(`failed to resolve latest ${platform} archive`, error);
  }

  return redirectResponse(`${releasePageUrl}/latest`);
}
