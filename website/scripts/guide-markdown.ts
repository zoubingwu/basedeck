import { readFile, writeFile } from "node:fs/promises";
import type { AstroIntegration } from "astro";
import { NodeHtmlMarkdown } from "node-html-markdown";
import { guideList, productDescription, siteOrigin } from "../src/lib/marketing-content";

function guideText(markdown: NodeHtmlMarkdown, html: string) {
  // Preserve word boundaries where an inline element ends at a line break.
  const source = html.replace(/(<\/(?:code|strong|a)>)\n\s*/g, "$1 ");
  return markdown.translate(source)
    .replaceAll("](/", `](${siteOrigin}/`)
    .replace(/[ \t]+$/gm, "")
    .replace(/^(\d+)\n\n### /gm, "### $1. ");
}

export const guideMarkdown: AstroIntegration = {
  name: "basedeck-guide-markdown",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      const markdown = new NodeHtmlMarkdown({ ignore: ["header", "footer", "nav", "svg"] });
      const chapters = await Promise.all(guideList.map(async ({ href }) => {
        const folder = new URL(href.slice(1), dir);
        const html = await readFile(new URL("index.html", folder), "utf8");
        const content = guideText(markdown, html);
        const chapter = `${content}\n\n[Source](${siteOrigin}${href})\n`;
        await writeFile(new URL("index.md", folder), chapter);
        return chapter;
      }));
      await writeFile(
        new URL("llms-full.txt", dir),
        `# BaseDeck guides\n\n${productDescription}\n\n${chapters.join("\n---\n\n")}`,
      );
    },
  },
};
