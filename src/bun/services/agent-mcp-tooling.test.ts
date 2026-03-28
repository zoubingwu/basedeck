import { describe, expect, it } from "bun:test";
import { getMCPToolDefinitions, MCP_TOOL_NAMES } from "./agent-mcp-tooling";

function findTool(name: string) {
  const tool = getMCPToolDefinitions("sqlite").find(
    (entry) => entry.name === name,
  );
  expect(tool).toBeDefined();
  return tool!;
}

describe("agent MCP tool definitions", () => {
  it("keeps Claude-compatible top-level object schemas", () => {
    const catalogBrowse = findTool(MCP_TOOL_NAMES.catalogBrowse);
    const entitySchemaGet = findTool(MCP_TOOL_NAMES.entitySchemaGet);
    const presentInfographic = findTool(MCP_TOOL_NAMES.presentInfographic);
    const sqlExecute = findTool(MCP_TOOL_NAMES.sqlExecute);

    expect(catalogBrowse.inputSchema).toMatchObject({
      type: "object",
      properties: {
        database: {
          type: "string",
        },
      },
    });
    expect(entitySchemaGet.inputSchema).toMatchObject({
      type: "object",
      required: ["database", "table"],
      properties: {
        database: {
          type: "string",
        },
        table: {
          type: "string",
        },
      },
    });

    expect(catalogBrowse.inputSchema).not.toHaveProperty("anyOf");
    expect(entitySchemaGet.inputSchema).not.toHaveProperty("anyOf");
    expect(sqlExecute.inputSchema).toMatchObject({
      type: "object",
      required: ["query"],
      properties: {
        description: {
          type: "string",
        },
      },
    });
    expect(presentInfographic.inputSchema).toMatchObject({
      type: "object",
      required: ["syntax"],
      properties: {
        syntax: {
          type: "string",
        },
        reason: {
          type: "string",
        },
      },
    });
    expect(sqlExecute.inputSchema).not.toHaveProperty("anyOf");
    expect(presentInfographic.inputSchema).not.toHaveProperty("anyOf");
  });
});
