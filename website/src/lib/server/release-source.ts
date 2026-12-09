import { releasePageUrl } from "../marketing-content";

const tagPattern = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;
const assetPattern = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,254}$/;

export function isReleaseTag(tag: unknown): tag is string {
  return typeof tag === "string" && tagPattern.test(tag);
}

export function officialReleasePage(tag: string): string | null {
  return isReleaseTag(tag)
    ? `${releasePageUrl}/tag/${encodeURIComponent(tag)}`
    : null;
}

export function officialReleaseDownload(
  tag: string,
  assetName: unknown,
): string | null {
  if (!isReleaseTag(tag) || typeof assetName !== "string" || !assetPattern.test(assetName)) {
    return null;
  }
  return `${releasePageUrl}/download/${encodeURIComponent(tag)}/${encodeURIComponent(assetName)}`;
}
