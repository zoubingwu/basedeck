import { siteOrigin } from "../lib/marketing-content";

export const prerender = true;

export function GET() {
  return new Response(
    `User-agent: *\nAllow: /\nSitemap: ${new URL("/sitemap.xml", siteOrigin).toString()}\n`,
    {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
      },
    },
  );
}
