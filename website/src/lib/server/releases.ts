import {
  getLatestAllowedRelease,
  getLatestRelease,
  getReleaseByVersion,
  type AppReleaseRecord,
  type ReleaseAssetRecord,
  type StoredRelease,
  upsertAppReleases,
} from "./billing-db";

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

export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

export function toStoredReleaseRecord(
  release: GitHubRelease,
  syncedAt: string,
): AppReleaseRecord | null {
  if (release.draft || !release.published_at || !release.tag_name || !release.html_url) {
    return null;
  }

  const assets: ReleaseAssetRecord[] = (release.assets ?? [])
    .map((asset) => ({
      name: asset.name?.trim() ?? "",
      downloadUrl: asset.browser_download_url?.trim() ?? "",
      size: typeof asset.size === "number" ? asset.size : null,
      contentType: asset.content_type?.trim() ?? null,
    }))
    .filter((asset) => asset.name && asset.downloadUrl);

  return {
    tag_name: release.tag_name,
    version: normalizeVersion(release.tag_name),
    channel: release.prerelease ? "beta" : "stable",
    is_prerelease: release.prerelease ? 1 : 0,
    published_at: new Date(release.published_at).toISOString(),
    release_url: release.html_url,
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

export async function syncReleasePayloads(
  db: D1Database,
  releases: GitHubRelease[],
): Promise<number> {
  const syncedAt = new Date().toISOString();
  const records = releases
    .map((release) => toStoredReleaseRecord(release, syncedAt))
    .filter((record): record is AppReleaseRecord => record !== null);

  await upsertAppReleases(db, records);
  return records.length;
}

export async function getReleaseSnapshot(
  db: D1Database,
  channel: string,
  updatesUntil: string,
): Promise<{
  latestOverall: StoredRelease | null;
  latestAllowed: StoredRelease | null;
}> {
  const [latestOverall, latestAllowed] = await Promise.all([
    getLatestRelease(db, channel),
    getLatestAllowedRelease(db, channel, updatesUntil),
  ]);

  return {
    latestOverall,
    latestAllowed,
  };
}

export async function findReleaseByVersion(
  db: D1Database,
  version: string,
): Promise<StoredRelease | null> {
  return getReleaseByVersion(db, normalizeVersion(version));
}

export function resolveUpdateManifestAsset(
  release: StoredRelease,
  options: {
    channel: string;
    platform: string;
    arch: string;
  },
): ResolvedReleaseAsset | null {
  const normalizedPlatform = options.platform.trim().toLowerCase();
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

export function resolvePublicMacOSArchiveAsset(
  release: StoredRelease,
): ResolvedReleaseAsset | null {
  const archivePattern = /^BaseDeck-.*-macos-(arm64|x64)\.tar\.gz$/u;
  const legacyDmgPattern = /^stable-macos-(arm64|x64)-BaseDeck\.dmg$/u;
  const preferredAssets = release.assets
    .filter(
      (asset) =>
        archivePattern.test(asset.name) || legacyDmgPattern.test(asset.name),
    )
    .sort((left, right) => scorePublicMacOSAsset(left.name) - scorePublicMacOSAsset(right.name));

  const asset = preferredAssets[0];
  return asset
    ? {
        name: asset.name,
        downloadUrl: asset.downloadUrl,
      }
    : null;
}

function scorePublicMacOSAsset(name: string): number {
  if (name.includes("-macos-arm64.tar.gz")) {
    return 0;
  }
  if (name.includes("-macos-x64.tar.gz")) {
    return 1;
  }
  if (name === "stable-macos-arm64-BaseDeck.dmg") {
    return 2;
  }
  if (name === "stable-macos-x64-BaseDeck.dmg") {
    return 3;
  }
  return 10;
}
