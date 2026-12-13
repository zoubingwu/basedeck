import {
  allDownloadsUrl,
  guideList,
  guides,
  guidesUrl,
  privacyUrl,
  productDescription,
  releasePageUrl,
  repositoryUrl,
  siteOrigin,
} from "../lib/marketing-content";

export const prerender = true;

export function GET() {
  const links = guideList.map(({ href, title, description }) =>
    `- [${title}](${siteOrigin}${href}index.md): ${description} [Web page](${siteOrigin}${href})`
  );
  return new Response(`# BaseDeck

> ${productDescription}

BaseDeck runs on macOS, Windows, and Linux. The desktop app browses tables and schemas and exports the current page as CSV. External MCP clients launch the installed executable with \`--mcp-stdio\`. The MCP server can read all saved connections. Row changes require approval in a compatible client. Clients can see query results but do not receive saved credentials.

## Product

- [BaseDeck](${siteOrigin}/): Features, supported databases, and licensing.
- [Download BaseDeck](${siteOrigin}${allDownloadsUrl}): Choose a platform and processor for the latest stable release.
- [Privacy](${siteOrigin}${privacyUrl}): Local storage, optional telemetry, and privacy controls.

## Guides

${links.join("\n")}

## MCP reference

- [Supported clients and configuration paths](${siteOrigin}${guides.mcp.href}#clients)
- [MCP tools](${siteOrigin}${guides.mcp.href}#tools): list_connections, get_connection_info, browse_catalog, get_entity_schema, read_entity, query_readonly.
- [Row changes](${siteOrigin}${guides.mcp.href}#writes): insert_row, update_row, delete_row. Only request changes when readOnly is false. Each call requires human approval in the client.
- [Query limits and read-only safeguards](${siteOrigin}${guides.mcp.href}#limits)

## Optional

- [All guides in one file](${siteOrigin}/llms-full.txt)
- [Guide index](${siteOrigin}${guidesUrl})
- [Source code](${repositoryUrl}): Apache License 2.0.
- [Release notes and checksums](${releasePageUrl})
`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
