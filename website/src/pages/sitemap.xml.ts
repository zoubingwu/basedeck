import { guides, siteOrigin } from "../lib/marketing-content";

export const prerender = true;

const urls = [
  "/",
  "/pricing",
  "/privacy",
  "/guides",
  ...guides.map((guide) => guide.href),
];

export function GET() {
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map(
      (path) =>
        `  <url>\n    <loc>${new URL(path, siteOrigin).toString()}</loc>\n  </url>`,
    )
    .join("\n")}\n</urlset>\n`;

  return new Response(body, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
    },
  });
}
