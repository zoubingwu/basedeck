import { allDownloadsUrl, guideList, guidesUrl, privacyUrl } from "../lib/marketing-content";
import { toAbsoluteUrl } from "../lib/seo";

export const prerender = true;

const paths = ["/", allDownloadsUrl, guidesUrl, ...guideList.map(({ href }) => href), privacyUrl];

export function GET() {
  const entries = paths.map((path) => `  <url><loc>${toAbsoluteUrl(path)}</loc></url>`);
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join("\n")}
</urlset>
`;
  return new Response(body, {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
