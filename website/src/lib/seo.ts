import {
  allDownloadsUrl,
  guideList,
  guidesUrl,
  licenseUrl,
  productDescription,
  repositoryUrl,
  siteName,
  siteOrigin,
  supportedDatabases,
  type Guide,
} from "./marketing-content";

export type StructuredData = Record<string, unknown>;

export function toAbsoluteUrl(path: string): string {
  return new URL(path, siteOrigin).href;
}

const softwareId = toAbsoluteUrl("/#software");
const websiteId = toAbsoluteUrl("/#website");

export function createWebSiteSchema(): StructuredData {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": websiteId,
    name: siteName,
    url: toAbsoluteUrl("/"),
    inLanguage: "en",
    about: { "@id": softwareId },
  };
}

export function createBreadcrumbList(
  items: Array<{ name: string; path: string }>,
): StructuredData {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: toAbsoluteUrl(item.path),
    })),
  };
}

export function createSoftwareApplicationSchema(): StructuredData {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": softwareId,
    name: siteName,
    url: toAbsoluteUrl("/"),
    sameAs: repositoryUrl,
    license: licenseUrl,
    applicationCategory: "DeveloperApplication",
    applicationSubCategory: "Database browser",
    operatingSystem: "macOS, Windows, Linux",
    description: productDescription,
    downloadUrl: toAbsoluteUrl(allDownloadsUrl),
    image: toAbsoluteUrl("/apple-touch-icon.png"),
    screenshot: toAbsoluteUrl("/workspace.webp"),
    softwareHelp: { "@id": toAbsoluteUrl(guidesUrl) },
    featureList: [
      "Native desktop database browser with schema inspection and CSV export",
      "Local Model Context Protocol (MCP) server over stdio with per-write approval",
      "Encrypted local credential storage",
      "Bounded read-only analytical SQL queries via MCP",
      `Supports ${supportedDatabases.map(({ name }) => name).join(", ")}`,
    ],
    isAccessibleForFree: true,
    offers: {
      "@type": "Offer",
      price: 0,
      priceCurrency: "USD",
      url: toAbsoluteUrl(allDownloadsUrl),
    },
  };
}

export function createGuideSchema(
  guide: Guide,
  steps?: { name: string; text: string }[],
): StructuredData {
  const url = toAbsoluteUrl(guide.href);
  return {
    "@context": "https://schema.org",
    "@type": steps ? "HowTo" : "TechArticle",
    "@id": url,
    url,
    name: guide.title,
    headline: guide.title,
    description: guide.description,
    inLanguage: "en",
    about: { "@id": softwareId, "@type": "SoftwareApplication", name: siteName },
    isPartOf: { "@id": toAbsoluteUrl(guidesUrl) },
    step: steps?.map(({ name, text }, index) => ({
      "@type": "HowToStep",
      position: index + 1,
      name,
      text,
    })),
  };
}

export function createGuidesCollectionSchema(): StructuredData {
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": toAbsoluteUrl(guidesUrl),
    name: `${siteName} Guides`,
    url: toAbsoluteUrl(guidesUrl),
    isPartOf: { "@id": websiteId },
    hasPart: guideList.map((guide) => ({
      "@id": toAbsoluteUrl(guide.href),
      name: guide.title,
      url: toAbsoluteUrl(guide.href),
      description: guide.description,
    })),
  };
}
