// @ts-check
import cloudflare from "@astrojs/cloudflare";
import { defineConfig } from "astro/config";
import { siteOrigin } from "./src/lib/marketing-content.ts";

export default defineConfig({
  site: siteOrigin,
  adapter: cloudflare(),
});
