import { describe, expect, it } from "bun:test";
import { MCP_TOOL_NAMES } from "@shared/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { InfographicToolCallCard } from "./InfographicToolCallCard";

describe("InfographicToolCallCard", () => {
  it("renders the loading state for running tool calls", () => {
    const html = renderToStaticMarkup(
      <InfographicToolCallCard
        toolCall={{
          id: "mcp:infographic:running",
          itemId: "infographic:running",
          runId: "run-1",
          toolName: MCP_TOOL_NAMES.presentInfographic,
          status: "running",
          startedAt: Date.now(),
        }}
      />,
    );

    expect(html).toContain("Generating infographic");
  });

  it("renders the reason when output is valid", () => {
    const html = renderToStaticMarkup(
      <InfographicToolCallCard
        toolCall={{
          id: "mcp:infographic:done",
          itemId: "infographic:done",
          runId: "run-1",
          toolName: MCP_TOOL_NAMES.presentInfographic,
          status: "completed",
          startedAt: Date.now(),
          outputText:
            '{"ok":true,"syntax":"infographic chart-line-plain-text","reason":"A chart makes the result easier to scan."}',
        }}
      />,
    );

    expect(html).toContain("A chart makes the result easier to scan.");
    expect(html).toContain("infographic-preview");
  });

  it("renders the failure text and raw payload when syntax is missing", () => {
    const html = renderToStaticMarkup(
      <InfographicToolCallCard
        toolCall={{
          id: "mcp:infographic:error",
          itemId: "infographic:error",
          runId: "run-1",
          toolName: MCP_TOOL_NAMES.presentInfographic,
          status: "completed",
          startedAt: Date.now(),
          outputText: '{"ok":true,"reason":"No syntax"}',
        }}
      />,
    );

    expect(html).toContain("Infographic payload is missing syntax.");
    expect(html).toContain("No syntax");
  });
});
