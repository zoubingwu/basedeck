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
    const entityList = findTool(MCP_TOOL_NAMES.entityList);
    const entitySchemaGet = findTool(MCP_TOOL_NAMES.entitySchemaGet);
    const entityRead = findTool(MCP_TOOL_NAMES.entityRead);
    const sqlExecute = findTool(MCP_TOOL_NAMES.sqlExecute);

    expect(entityList.inputSchema).toMatchObject({
      type: "object",
      required: ["database"],
    });
    expect(entitySchemaGet.inputSchema).toMatchObject({
      type: "object",
      required: ["table"],
    });
    expect(entityRead.inputSchema).toMatchObject({
      type: "object",
      required: ["table"],
    });

    expect(entityList.inputSchema).not.toHaveProperty("anyOf");
    expect(entitySchemaGet.inputSchema).not.toHaveProperty("anyOf");
    expect(entityRead.inputSchema).not.toHaveProperty("anyOf");
    expect(sqlExecute.inputSchema).toMatchObject({
      type: "object",
      required: ["query"],
      properties: {
        description: {
          type: "string",
        },
      },
    });
    expect(sqlExecute.inputSchema).not.toHaveProperty("anyOf");
  });
});
