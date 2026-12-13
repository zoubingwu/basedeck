import { archivedReleases, officialReleaseDownload, officialReleasePage } from "./release-source";

export interface ReleaseAssetRecord {
  name: string;
  downloadUrl: string;
  size: number | null;
  contentType: string | null;
}

export interface AppReleaseRecord {
  tag_name: string;
  version: string;
  channel: string;
  is_prerelease: number;
  published_at: string;
  release_url: string;
  title: string | null;
  notes: string | null;
  assets_json: string;
  source_created_at: string;
  source_updated_at: string;
  last_synced_at: string;
}

export interface StoredRelease {
  tagName: string;
  version: string;
  channel: string;
  isPrerelease: boolean;
  publishedAt: string;
  releaseUrl: string;
  title: string | null;
  notes: string | null;
  assets: ReleaseAssetRecord[];
  sourceCreatedAt: string;
  sourceUpdatedAt: string;
  lastSyncedAt: string;
}

function parseReleaseRecord(row: AppReleaseRecord | null): StoredRelease | null {
  if (!row) {
    return null;
  }

  const root = row.release_url === officialReleasePage(row.tag_name, archivedReleases)
    ? archivedReleases : undefined;
  const releaseUrl = officialReleasePage(row.tag_name, root);
  if (!releaseUrl) {
    return null;
  }

  // Protect downloads and legacy updater manifests even for rows written before validation.
  const assets = (JSON.parse(row.assets_json) as ReleaseAssetRecord[]).filter((asset) => {
    const expected = officialReleaseDownload(row.tag_name, asset.name, root);
    return expected !== null && expected === asset.downloadUrl;
  });

  return {
    tagName: row.tag_name,
    version: row.version,
    channel: row.channel,
    isPrerelease: row.is_prerelease !== 0,
    publishedAt: row.published_at,
    releaseUrl,
    title: row.title,
    notes: row.notes,
    assets,
    sourceCreatedAt: row.source_created_at,
    sourceUpdatedAt: row.source_updated_at,
    lastSyncedAt: row.last_synced_at,
  };
}

export function buildUpsertAppReleaseStatement(
  db: D1Database,
  release: AppReleaseRecord,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO app_releases (
        tag_name,
        version,
        channel,
        is_prerelease,
        published_at,
        release_url,
        title,
        notes,
        assets_json,
        source_created_at,
        source_updated_at,
        last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tag_name) DO UPDATE SET
        version = excluded.version,
        channel = excluded.channel,
        is_prerelease = excluded.is_prerelease,
        published_at = excluded.published_at,
        release_url = excluded.release_url,
        title = excluded.title,
        notes = excluded.notes,
        assets_json = excluded.assets_json,
        source_created_at = excluded.source_created_at,
        source_updated_at = excluded.source_updated_at,
        last_synced_at = excluded.last_synced_at`,
    )
    .bind(
      release.tag_name,
      release.version,
      release.channel,
      release.is_prerelease,
      release.published_at,
      release.release_url,
      release.title,
      release.notes,
      release.assets_json,
      release.source_created_at,
      release.source_updated_at,
      release.last_synced_at,
    );
}

export async function upsertAppReleases(
  db: D1Database,
  releases: AppReleaseRecord[],
): Promise<void> {
  if (releases.length === 0) {
    return;
  }

  await db.batch(
    releases.map((release) => buildUpsertAppReleaseStatement(db, release)),
  );
}

export async function getLatestRelease(
  db: D1Database,
  channel: string,
): Promise<StoredRelease | null> {
  const row =
    (await db
      .prepare(
        `SELECT
          tag_name,
          version,
          channel,
          is_prerelease,
          published_at,
          release_url,
          title,
          notes,
          assets_json,
          source_created_at,
          source_updated_at,
          last_synced_at
        FROM app_releases
        WHERE channel = ?
        ORDER BY published_at DESC
        LIMIT 1`,
      )
      .bind(channel)
      .first<AppReleaseRecord>()) ?? null;

  return parseReleaseRecord(row);
}
