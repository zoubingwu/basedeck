import { describe, expect, it } from "bun:test";
import {
  type AgentRunEvent,
  MCP_TOOL_NAMES,
  normalizeMCPToolName,
} from "../../shared/contracts";
import {
  extractMCPToolCallUpdate,
  extractSQLToolCallUpdate,
} from "./agent-session";

describe("agent session tool normalization", () => {
  it("recognizes canonical MCP tool names", () => {
    expect(normalizeMCPToolName(MCP_TOOL_NAMES.sqlExecute)).toBe(
      MCP_TOOL_NAMES.sqlExecute,
    );
    expect(normalizeMCPToolName(MCP_TOOL_NAMES.catalogBrowse)).toBe(
      MCP_TOOL_NAMES.catalogBrowse,
    );
    expect(normalizeMCPToolName(MCP_TOOL_NAMES.presentInfographic)).toBe(
      MCP_TOOL_NAMES.presentInfographic,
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

  it("does not misclassify WITH ... UPDATE as read while the tool call is running", () => {
    const startedEvent: AgentRunEvent = {
      kind: "tool.started",
      itemId: "call_sql_cte_update",
      toolName: MCP_TOOL_NAMES.sqlExecute,
      input: {
        query: `
          WITH changed AS (
            SELECT id
            FROM users
            WHERE disabled = false
          )
          UPDATE users
          SET disabled = true
          WHERE id IN (SELECT id FROM changed)
        `,
      },
    };

    expect(extractSQLToolCallUpdate(startedEvent)).toMatchObject({
      itemId: "call_sql_cte_update",
      classification: "write",
      status: "running",
    });
  });

  it("extracts non-SQL MCP tool updates from canonical tool names", () => {
    const startedEvent: AgentRunEvent = {
      kind: "tool.started",
      itemId: "call_schema_1",
      toolName: MCP_TOOL_NAMES.entitySchemaGet,
      input: {
        table: {
          namespace: "main",
          name: "players",
        },
      },
    };
    const completedEvent: AgentRunEvent = {
      kind: "tool.completed",
      itemId: "call_schema_1",
      toolName: MCP_TOOL_NAMES.entitySchemaGet,
      status: "completed",
      input: {
        table: {
          namespace: "main",
          name: "players",
        },
      },
      output: {
        contentText: '{"fields":[{"name":"player_id"},{"name":"name"}]}',
      },
    };

    expect(extractMCPToolCallUpdate(startedEvent)).toEqual({
      itemId: "call_schema_1",
      toolName: MCP_TOOL_NAMES.entitySchemaGet,
      input: {
        table: {
          namespace: "main",
          name: "players",
        },
      },
      status: "running",
    });
    expect(extractMCPToolCallUpdate(completedEvent)).toEqual({
      itemId: "call_schema_1",
      toolName: MCP_TOOL_NAMES.entitySchemaGet,
      input: {
        table: {
          namespace: "main",
          name: "players",
        },
      },
      status: "completed",
      outputText: '{"fields":[{"name":"player_id"},{"name":"name"}]}',
      error: undefined,
    });
  });

  it("extracts infographic MCP tool updates from canonical tool names", () => {
    const completedEvent: AgentRunEvent = {
      kind: "tool.completed",
      itemId: "call_infographic_1",
      toolName: MCP_TOOL_NAMES.presentInfographic,
      status: "completed",
      input: {
        syntax: "infographic chart-line-plain-text",
        reason: "A chart makes the change easier to scan.",
      },
      output: {
        contentText:
          '{"ok":true,"syntax":"infographic chart-line-plain-text","reason":"A chart makes the change easier to scan."}',
      },
    };

    expect(extractMCPToolCallUpdate(completedEvent)).toEqual({
      itemId: "call_infographic_1",
      toolName: MCP_TOOL_NAMES.presentInfographic,
      input: {
        syntax: "infographic chart-line-plain-text",
        reason: "A chart makes the change easier to scan.",
      },
      status: "completed",
      outputText:
        '{"ok":true,"syntax":"infographic chart-line-plain-text","reason":"A chart makes the change easier to scan."}',
      error: undefined,
    });
  });
});
