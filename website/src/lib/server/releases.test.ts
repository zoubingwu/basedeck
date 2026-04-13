import { describe, expect, it } from "bun:test";
import type { StoredRelease } from "./billing-db";
import { resolveUpdateManifestAsset } from "./releases";

const release: StoredRelease = {
  tagName: "v0.29.0",
  version: "0.29.0",
  channel: "stable",
  isPrerelease: false,
  publishedAt: "2026-04-14T00:00:00.000Z",
  releaseUrl: "https://example.com/releases/v0.29.0",
  title: "BaseDeck 0.29.0",
  notes: null,
  assets: [
    {
      name: "stable-macos-arm64-update.json",
      downloadUrl: "https://example.com/stable-macos-arm64-update.json",
      size: null,
      contentType: "application/json",
    },
    {
      name: "stable-win-x64-update.json",
      downloadUrl: "https://example.com/stable-win-x64-update.json",
      size: null,
      contentType: "application/json",
    },
  ],
  sourceCreatedAt: "2026-04-14T00:00:00.000Z",
  sourceUpdatedAt: "2026-04-14T00:00:00.000Z",
  lastSyncedAt: "2026-04-14T00:00:00.000Z",
};

describe("resolveUpdateManifestAsset", () => {
  it("resolves Windows manifests from Electrobun win asset names", () => {
    expect(
      resolveUpdateManifestAsset(release, {
        channel: "stable",
        platform: "windows",
        arch: "x64",
      }),
    ).toEqual({
      name: "stable-win-x64-update.json",
      downloadUrl: "https://example.com/stable-win-x64-update.json",
    });
  });

  it("keeps macOS manifest lookup unchanged", () => {
    expect(
      resolveUpdateManifestAsset(release, {
        channel: "stable",
        platform: "macos",
        arch: "arm64",
      }),
    ).toEqual({
      name: "stable-macos-arm64-update.json",
      downloadUrl: "https://example.com/stable-macos-arm64-update.json",
    });
  });
});
