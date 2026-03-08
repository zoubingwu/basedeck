import { describe, expect, it } from "bun:test";
import {
  type AgentRunEvent,
  MCP_TOOL_NAMES,
  normalizeMCPToolName,
} from "../../shared/contracts";
import { extractSQLToolCallUpdate } from "./agent-session";

describe("agent session tool normalization", () => {
  it("recognizes canonical MCP tool names", () => {
    expect(normalizeMCPToolName(MCP_TOOL_NAMES.sqlExecute)).toBe(
      MCP_TOOL_NAMES.sqlExecute,
    );
    expect(normalizeMCPToolName(MCP_TOOL_NAMES.catalogBrowse)).toBe(
      MCP_TOOL_NAMES.catalogBrowse,
    );
  });

  it("extracts SQL tool updates from canonical tool names", () => {
    const startedEvent: AgentRunEvent = {
      kind: "tool.started",
      itemId: "call_sql_1",
      toolName: MCP_TOOL_NAMES.sqlExecute,
      input: {
        query: "SELECT COUNT(*) FROM huge_rows",
        description: "Count rows in the current table",
        database: "main",
      },
    };
    const completedEvent: AgentRunEvent = {
      kind: "tool.completed",
      itemId: "call_sql_1",
      toolName: MCP_TOOL_NAMES.sqlExecute,
      status: "completed",
      input: {
        query: "SELECT COUNT(*) FROM huge_rows",
        description: "Count rows in the current table",
        database: "main",
      },
      output: {
        structuredContent: {
          classification: "read",
          result: {
            columns: ["row_count"],
            rows: [{ row_count: 19998 }],
          },
        },
      },
    };

    expect(extractSQLToolCallUpdate(startedEvent)).toEqual({
      itemId: "call_sql_1",
      sql: "SELECT COUNT(*) FROM huge_rows",
      description: "Count rows in the current table",
      scope: "main",
      classification: "read",
      status: "running",
    });
    expect(extractSQLToolCallUpdate(completedEvent)).toEqual({
      itemId: "call_sql_1",
      sql: "SELECT COUNT(*) FROM huge_rows",
      description: "Count rows in the current table",
      scope: "main",
      classification: "read",
      status: "completed",
      result: {
        columns: ["row_count"],
        rows: [{ row_count: 19998 }],
      },
      error: undefined,
    });
  });
});
