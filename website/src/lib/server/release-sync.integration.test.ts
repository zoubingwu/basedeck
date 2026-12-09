import type { APIContext } from "astro";
import { afterEach, describe, expect, it, vi } from "vitest";

import { POST as checkForUpdates } from "../../pages/api/updates/check";
import { GET as download } from "../../pages/download";
import type { AppReleaseRecord } from "./release-db";
import { syncReleasePayloads } from "./releases";

const tag = "v0.34.4";
const publishedAt = "2026-12-08T15:39:00.000Z";
const releaseRoot = "https://github.com/zoubingwu/basedeck-releases/releases";
const installer = "BaseDeck-0.34.4-windows-x64.exe";
const manifest = "stable-win-x64-update.json";
const fields = [
  "tag_name", "version", "channel", "is_prerelease", "published_at",
  "release_url", "title", "notes", "assets_json", "source_created_at",
  "source_updated_at", "last_synced_at",
] as const;

function releaseStore(initial: AppReleaseRecord | null = null) {
  let row = initial;
  const db = {
    prepare(query: string) {
      return {
        bind(...values: unknown[]) {
          if (query.includes("INSERT INTO app_releases")) {
            return Object.fromEntries(fields.map((field, i) => [field, values[i]]));
          }
          return { async first() { return row; } };
        },
      };
    },
    async batch(records: AppReleaseRecord[]) {
      row = records.at(-1) ?? row;
    },
  };
  return { db: db as unknown as D1Database, read: () => row };
}

function context(db: D1Database, request: Request): APIContext {
  return {
    request,
    url: new URL(request.url),
    locals: {
      runtime: {
        env: {
          BASEDECK_DB: db,
          TELEMETRY_RATE_LIMITER: { async limit() { return { success: false }; } },
        },
      },
    },
  } as unknown as APIContext;
}

function downloadContext(db: D1Database) {
  return context(db, new Request("https://basedeck.app/download?platform=windows"));
}

function updateContext(db: D1Database) {
  return context(db, new Request("https://basedeck.app/api/updates/check", {
    method: "POST",
    body: JSON.stringify({ currentVersion: "0.33.0", platform: "windows", arch: "x64" }),
  }));
}

afterEach(() => vi.unstubAllGlobals());

describe("website release sync and downloads", () => {
  it("uses official release metadata for the installer and legacy updater", async () => {
    const store = releaseStore();
    const github = vi.fn(async () => Response.json({
      tag_name: tag,
      name: "Published by BaseDeck",
      draft: false,
      prerelease: false,
      published_at: publishedAt,
      assets: [{ name: installer }, { name: manifest }],
    }));
    vi.stubGlobal("fetch", github);

    await expect(syncReleasePayloads(store.db, [
      { tag_name: tag, name: "Sender-provided title", assets: [] },
    ])).resolves.toBe(1);
    expect(github).toHaveBeenCalledOnce();
    expect(github).toHaveBeenCalledWith(
      `https://api.github.com/repos/zoubingwu/basedeck-releases/releases/tags/${tag}`,
      expect.objectContaining({ redirect: "error" }),
    );
    expect(store.read()?.title).toBe("Published by BaseDeck");

    const response = await download(downloadContext(store.db));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${releaseRoot}/download/${tag}/${installer}`);

    const updater = await checkForUpdates(updateContext(store.db));
    await expect(updater.json()).resolves.toMatchObject({
      latestManifestUrl: `${releaseRoot}/download/${tag}/${manifest}`,
      latestVersion: "0.34.4",
    });
    expect(github).toHaveBeenCalledOnce();
  });

  it("keeps the official releases fallback for unverified legacy destinations", async () => {
    const store = releaseStore({
      tag_name: tag,
      version: "0.34.4",
      channel: "stable",
      is_prerelease: 0,
      published_at: publishedAt,
      release_url: `${releaseRoot}/tag/${tag}`,
      title: null,
      notes: null,
      assets_json: JSON.stringify([installer, manifest].map((name) => ({
        name,
        downloadUrl: `https://downloads.example.invalid/${name}`,
      }))),
      source_created_at: publishedAt,
      source_updated_at: publishedAt,
      last_synced_at: publishedAt,
    });
    const response = await download(downloadContext(store.db));
    expect(response.headers.get("location")).toBe(`${releaseRoot}/latest`);
    const updater = await checkForUpdates(updateContext(store.db));
    await expect(updater.json()).resolves.toMatchObject({ latestManifestUrl: null });
  });

  it("does not persist a release if the official lookup is unavailable", async () => {
    const store = releaseStore();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
    await expect(syncReleasePayloads(store.db, [{ tag_name: tag }])).rejects.toMatchObject({
      status: 502,
      code: "release_lookup_failed",
    });
    expect(store.read()).toBeNull();
  });
});
