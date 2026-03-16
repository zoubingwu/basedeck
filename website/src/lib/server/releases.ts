import {
  getLatestAllowedRelease,
  getLatestRelease,
  getLatestReleaseSyncAt,
  getReleaseByVersion,
  type AppReleaseRecord,
  type ReleaseAssetRecord,
  type StoredRelease,
  upsertAppRelease,
} from "./billing-db";

const RELEASES_API_URL =
  "https://api.github.com/repos/zoubingwu/basedeck-releases/releases?per_page=100";

export type ReleaseAssetKind = "installer" | "update-manifest";

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
  content_type?: string;
}

interface GitHubRelease {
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
  assetKind: ReleaseAssetKind;
  name: string;
  downloadUrl: string;
}

export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

function isStale(lastSyncedAt: string | null, staleAfterMs: number): boolean {
  if (!lastSyncedAt) {
    return true;
  }

  const lastSyncedTime = new Date(lastSyncedAt).getTime();
  if (Number.isNaN(lastSyncedTime)) {
    return true;
  }

  return Date.now() - lastSyncedTime >= staleAfterMs;
}

function toStoredReleaseRecord(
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

export async function ensureReleasesSynced(
  db: D1Database,
  staleAfterMs: number,
): Promise<void> {
  const lastSyncedAt = await getLatestReleaseSyncAt(db);
  if (!isStale(lastSyncedAt, staleAfterMs)) {
    return;
  }

  const response = await fetch(RELEASES_API_URL, {
    headers: {
      accept: "application/vnd.github+json",
      "user-agent": "basedeck-website",
    },
  });

  if (!response.ok) {
    throw new Error(`GitHub releases sync failed with ${response.status}.`);
  }

  const payload = (await response.json()) as GitHubRelease[];
  const syncedAt = new Date().toISOString();

  for (const release of payload) {
    const record = toStoredReleaseRecord(release, syncedAt);
    if (!record) {
      continue;
    }
    await upsertAppRelease(db, record);
  }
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

export function resolveReleaseAsset(
  release: StoredRelease,
  options: {
    assetKind: ReleaseAssetKind;
    channel: string;
    platform: string;
    arch: string;
  },
): ResolvedReleaseAsset | null {
  const normalizedPlatform = options.platform.trim().toLowerCase();
  const normalizedArch = options.arch.trim().toLowerCase();
  const prefix = `${options.channel}-${normalizedPlatform}-${normalizedArch}-`;

  if (options.assetKind === "update-manifest") {
    const manifestName = `${prefix}update.json`;
    const asset = release.assets.find((item) => item.name === manifestName);
    return asset
      ? {
          assetKind: options.assetKind,
          name: asset.name,
          downloadUrl: asset.downloadUrl,
        }
      : null;
  }

  const installer = release.assets.find((item) => {
    if (!item.name.startsWith(prefix)) {
      return false;
    }

    if (normalizedPlatform === "macos") {
      return item.name.endsWith(".dmg");
    }

    if (normalizedPlatform === "windows") {
      return item.name.endsWith(".exe") || item.name.endsWith(".msi");
    }

    return item.name.endsWith(".AppImage") || item.name.endsWith(".tar.gz");
  });

  return installer
    ? {
        assetKind: options.assetKind,
        name: installer.name,
        downloadUrl: installer.downloadUrl,
      }
    : null;
}
