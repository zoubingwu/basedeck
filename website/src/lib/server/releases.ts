import { z } from "zod";

import {
  type AppReleaseRecord,
  type ReleaseAssetRecord,
  type StoredRelease,
  upsertAppReleases,
} from "./release-db";
import {
  isReleaseTag,
  officialReleaseDownload,
  officialReleasePage,
} from "./release-source";
import { HttpError } from "./runtime";

const releaseApiUrl =
  "https://api.github.com/repos/zoubingwu/basedeck/releases/tags";
const publishedReleaseSchema = z.object({
  tag_name: z.string(),
  draft: z.literal(false),
  prerelease: z.boolean(),
  name: z.string().nullable().optional(),
  body: z.string().nullable().optional(),
  created_at: z.string().datetime().optional(),
  published_at: z.string().datetime(),
  assets: z.array(z.object({
    name: z.string(),
    size: z.number().int().nonnegative().optional(),
    content_type: z.string().optional(),
  })),
});

export interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
  content_type?: string;
}

export interface GitHubRelease {
  tag_name?: string;
  name?: string | null;
  body?: string | null;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  created_at?: string;
  published_at?: string | null;
  assets?: GitHubReleaseAsset[];
}

export interface ResolvedReleaseAsset {
  name: string;
  downloadUrl: string;
}

export type PublicDownloadPlatform = "macos" | "windows" | "linux";

export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

function normalizeUpdaterPlatform(platform: string): string {
  const normalizedPlatform = platform.trim().toLowerCase();
  if (normalizedPlatform === "windows" || normalizedPlatform === "win32") {
    return "win";
  }
  if (normalizedPlatform === "darwin" || normalizedPlatform === "mac") {
    return "macos";
  }
  return normalizedPlatform;
}

export function toStoredReleaseRecord(
  release: GitHubRelease,
  syncedAt: string,
): AppReleaseRecord | null {
  if (release.draft || !release.published_at || !isReleaseTag(release.tag_name)) {
    return null;
  }

  const tag = release.tag_name;
  const releaseUrl = officialReleasePage(tag);
  if (!releaseUrl) {
    return null;
  }

  const assets: ReleaseAssetRecord[] = [];
  for (const asset of release.assets ?? []) {
    const downloadUrl = officialReleaseDownload(tag, asset.name);
    if (asset.name && downloadUrl) {
      assets.push({
        name: asset.name,
        downloadUrl,
        size: typeof asset.size === "number" ? asset.size : null,
        contentType: asset.content_type?.trim() ?? null,
      });
    }
  }

  return {
    tag_name: release.tag_name,
    version: normalizeVersion(release.tag_name),
    channel: release.prerelease ? "beta" : "stable",
    is_prerelease: release.prerelease ? 1 : 0,
    published_at: new Date(release.published_at).toISOString(),
    release_url: releaseUrl,
    title: release.name?.trim() || null,
    notes: release.body?.trim() || null,
    assets_json: JSON.stringify(assets),
    source_created_at: release.created_at
      ? new Date(release.created_at).toISOString()
      : new Date(release.published_at).toISOString(),
    source_updated_at: new Date(release.published_at).toISOString(),
    last_synced_at: syncedAt,
  };
}

async function fetchReleaseMetadata(tag: string): Promise<Response> {
  const url = officialReleaseDownload(tag, "release-metadata.json");
  if (!url) throw new Error("Invalid release tag");
  const options = { redirect: "manual", signal: AbortSignal.timeout(8_000) } as const;
  const response = await fetch(url, options);
  if (response.status !== 302) return response;

  const location = new URL(response.headers.get("location") ?? "");
  if (location.origin !== "https://release-assets.githubusercontent.com") {
    throw new Error("Unexpected release asset host");
  }
  return fetch(location, options);
}

async function fetchPublishedRelease(tag: string): Promise<GitHubRelease> {
  try {
    let response = await fetch(`${releaseApiUrl}/${encodeURIComponent(tag)}`, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "BaseDeck-Website",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 429 ||
        (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
      console.info("Using published release metadata after GitHub rate limit", { tag });
      response = await fetchReleaseMetadata(tag);
    }
    if (response.ok) {
      const parsed = publishedReleaseSchema.safeParse(await response.json());
      if (parsed.success && parsed.data.tag_name === tag) {
        return parsed.data;
      }
      console.error("Invalid GitHub release metadata", { tag });
    } else {
      console.error("GitHub release lookup failed", {
        tag,
        status: response.status,
        remaining: response.headers.get("x-ratelimit-remaining"),
        reset: response.headers.get("x-ratelimit-reset"),
      });
    }
  } catch (error) {
    console.error("GitHub release request failed", {
      tag,
      error: error instanceof Error ? error.name : "UnknownError",
    });
  }
  throw new HttpError(
    502,
    "release_lookup_failed",
    "Could not read the published BaseDeck release from GitHub.",
  );
}

export async function syncReleasePayloads(
  db: D1Database,
  releases: GitHubRelease[],
): Promise<number> {
  // The caller may identify releases, but only the official repository supplies metadata.
  const tags = new Set<string>();
  for (const release of releases) {
    if (!isReleaseTag(release.tag_name)) {
      throw new HttpError(400, "invalid_release_tag", "Invalid BaseDeck release tag.");
    }
    tags.add(release.tag_name);
  }

  const syncedAt = new Date().toISOString();
  const records: AppReleaseRecord[] = [];
  for (const tag of tags) {
    const release = await fetchPublishedRelease(tag);
    const record = toStoredReleaseRecord(release, syncedAt);
    if (record) records.push(record);
  }

  // Do not update D1 unless every requested GitHub lookup succeeded.
  await upsertAppReleases(db, records);
  return records.length;
}

export function resolveUpdateManifestAsset(
  release: StoredRelease,
  options: {
    channel: string;
    platform: string;
    arch: string;
  },
): ResolvedReleaseAsset | null {
  const normalizedPlatform = normalizeUpdaterPlatform(options.platform);
  const normalizedArch = options.arch.trim().toLowerCase();
  const prefix = `${options.channel}-${normalizedPlatform}-${normalizedArch}-`;
  const manifestName = `${prefix}update.json`;
  const asset = release.assets.find((item) => item.name === manifestName);
  return asset
    ? {
        name: asset.name,
        downloadUrl: asset.downloadUrl,
      }
    : null;
}

export function resolvePublicArchiveAsset(
  release: StoredRelease,
  platform: PublicDownloadPlatform,
  arch?: string | null,
): ResolvedReleaseAsset | null {
  if (platform === "linux") {
    const target = !arch || arch === "x64" ? "amd64" : arch;
    if (target !== "amd64" && target !== "arm64") return null;
    const name = `basedeck-${release.version}-linux-${target}.tar.gz`;
    return release.assets.find((item) => item.name === name) ?? null;
  }

  const archivePrefix = `BaseDeck-${release.version}-${platform}-`;
  const extensions =
    platform === "windows" ? [".zip", ".exe", ".msi"] : [".tar.gz"];

  const asset = release.assets.find((item) => {
    if (platform === "macos" && (arch === "arm64" || arch === "x64")) {
      return item.name === `${archivePrefix}${arch}.tar.gz`;
    }
    return (
      item.name.startsWith(archivePrefix) &&
      extensions.some((extension) => item.name.endsWith(extension))
    );
  });

  return asset
    ? {
        name: asset.name,
        downloadUrl: asset.downloadUrl,
      }
    : null;
}
