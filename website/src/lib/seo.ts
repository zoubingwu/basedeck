import {
  allDownloadsUrl,
  guides,
  siteName,
  siteOrigin,
  supportedDatabases,
} from "./marketing-content";

export type StructuredData = Record<string, unknown>;

export function toAbsoluteUrl(path: string): string {
  return new URL(path, siteOrigin).toString();
}

export function createWebSiteSchema(): StructuredData {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: siteName,
    url: siteOrigin,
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

export function createSoftwareApplicationSchema(input: {
  description: string;
  path?: string;
}): StructuredData {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: siteName,
    url: toAbsoluteUrl(input.path ?? "/"),
    applicationCategory: "DeveloperApplication",
    applicationSubCategory: "Database Management Software",
    operatingSystem: "macOS, Windows, Linux",
    description: input.description,
    downloadUrl: toAbsoluteUrl(allDownloadsUrl),
    screenshot: toAbsoluteUrl("/workspace.webp"),
    softwareHelp: toAbsoluteUrl("/guides"),
    featureList: [
      "Native desktop database browser for macOS, Windows, and Linux",
      "Built-in read-only stdio MCP server for external AI clients",
      "Encrypted local credential storage never exposed to MCP clients",
      "Bounded read-only analytical SQL queries via MCP",
      `Supports ${supportedDatabases.join(", ")}`,
    ],
    isAccessibleForFree: true,
  };
}

export function createHowToSchema(input: {
  name: string;
  description: string;
  path: string;
  steps: Array<{ name: string; text: string }>;
}): StructuredData {
  return {
    "@context": "https://schema.org",
    "@type": "HowTo",
    name: input.name,
    description: input.description,
    url: toAbsoluteUrl(input.path),
    totalTime: "PT10M",
    step: input.steps.map((step) => ({
      "@type": "HowToStep",
      name: step.name,
      text: step.text,
    })),
  };
}

export function createGuidesCollectionSchema(): StructuredData {
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: `${siteName} Guides`,
    url: toAbsoluteUrl("/guides"),
    hasPart: guides.map((guide) => ({
      "@type": "TechArticle",
      headline: guide.title,
      url: toAbsoluteUrl(guide.href),
      description: guide.description,
    })),
  };
}
