// @ts-check
import cloudflare from "@astrojs/cloudflare";
import { defineConfig } from "astro/config";
import { guideMarkdown } from "./scripts/guide-markdown.ts";
import { siteOrigin } from "./src/lib/marketing-content.ts";

export default defineConfig({
  site: siteOrigin,
  integrations: [guideMarkdown],
  adapter: cloudflare(),
});
