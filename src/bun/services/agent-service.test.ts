import { describe, expect, it } from "bun:test";
import { MCP_TOOL_NAMES } from "../../shared/contracts";
import { resolveMCPConnectionTerminology } from "./agent-mcp-tooling";
import { buildAgentPrompt, describeAgentRunEventForLog } from "./agent-service";

describe("agent prompt builder", () => {
  it("adds a focused-entity shortcut when the UI already targets one entity", () => {
    const prompt = buildAgentPrompt({
      userPrompt: "count orders",
      connectionSummary: "sqlite:///tmp/app.db",
      activeEntitySummary: "table main.orders",
      dbVersion: "SQLite 3.45",
      terminology: resolveMCPConnectionTerminology("sqlite"),
    });

    expect(prompt).toContain(
      "If the user's request is clearly about the focused entity in UI (`table main.orders`)",
    );
    expect(prompt).toContain("skip `browse_catalog`");
    expect(prompt).toContain(
      "start with `get_entity_schema`, then use `execute_sql` as needed.",
    );
    expect(prompt).toContain("Use `get_entity_schema` with `database`");
    expect(prompt).toContain("and `table`");
  });

  it("injects explorer markdown between execution rules and user request", () => {
    const prompt = buildAgentPrompt({
      userPrompt: "count orders",
      connectionSummary: "sqlite:///tmp/app.db",
      activeEntitySummary: "table main.orders",
      dbVersion: "SQLite 3.45",
      terminology: resolveMCPConnectionTerminology("sqlite"),
      explorerMarkdown: [
        "Available namespaces and entities",
        "",
        "- main",
        "  - orders",
      ].join("\n"),
    });

    expect(prompt.indexOf("Execution rules:")).toBeGreaterThanOrEqual(0);
    expect(prompt.indexOf("Available namespaces and entities")).toBeGreaterThan(
      prompt.indexOf("Execution rules:"),
    );
    expect(prompt.indexOf("User request:")).toBeGreaterThan(
      prompt.indexOf("Available namespaces and entities"),
    );
    expect(prompt).toContain("`get_connection_info`");
    expect(prompt).toContain("`browse_catalog`");
  });

  it("injects connection ID when one is available", () => {
    const prompt = buildAgentPrompt({
      userPrompt: "count orders",
      connectionSummary: "sqlite:///tmp/app.db",
      connectionId: "conn-1",
      activeEntitySummary: "none",
      dbVersion: "SQLite 3.45",
      terminology: resolveMCPConnectionTerminology("sqlite"),
    });

    expect(prompt).toContain("- Connection ID: conn-1");
  });

  it("injects cached schema context before the user request", () => {
    const prompt = buildAgentPrompt({
      userPrompt: "count orders",
      connectionSummary: "sqlite:///tmp/app.db",
      activeEntitySummary: "table main.orders",
      dbVersion: "SQLite 3.45",
      terminology: resolveMCPConnectionTerminology("sqlite"),
      schemaContextMarkdown: [
        "Cached schema context",
        "",
        "### main.orders",
        "columns: id integer not null pk, status text not null",
        "sample:",
        "id,status",
        "1,open",
      ].join("\n"),
    });

    expect(prompt.indexOf("Cached schema context")).toBeGreaterThan(
      prompt.indexOf("Execution rules:"),
    );
    expect(prompt.indexOf("User request:")).toBeGreaterThan(
      prompt.indexOf("Cached schema context"),
    );
    expect(prompt).toContain("id,status");
  });

  it("omits explorer markdown when ui context is empty", () => {
    const prompt = buildAgentPrompt({
      userPrompt: "count orders",
      connectionSummary: "sqlite:///tmp/app.db",
      activeEntitySummary: "none",
      dbVersion: "SQLite 3.45",
      terminology: resolveMCPConnectionTerminology("sqlite"),
    });

    expect(prompt).not.toContain("Available namespaces and entities");
    expect(prompt).not.toContain(
      "If the user's request is clearly about the focused entity in UI",
    );
    expect(prompt).toContain("User request:\ncount orders");
  });

  it("adds infographic presentation guidance to the agent prompt", () => {
    const prompt = buildAgentPrompt({
      userPrompt: "show the rollout as a chart",
      connectionSummary: "sqlite:///tmp/app.db",
      activeEntitySummary: "none",
      dbVersion: "SQLite 3.45",
      terminology: resolveMCPConnectionTerminology("sqlite"),
    });

    expect(prompt).toContain(
      "When a chart or explanation diagram would communicate better than plain text",
    );
    expect(prompt).toContain("use the `infographic` skill");
    expect(prompt).toContain("call `present_infographic`");
    expect(prompt).toContain(
      "Do not dump raw infographic syntax into the markdown reply",
    );
  });

  it("formats tool.started logs with argument values", () => {
    const summary = describeAgentRunEventForLog({
      kind: "tool.started",
      itemId: "call_1",
      toolName: MCP_TOOL_NAMES.sqlExecute,
      input: {
        query: "select count(*) from users",
        namespace: "main",
      },
    });

    expect(summary).toContain("tool.started item=call_1");
    expect(summary).toContain(`tool=${MCP_TOOL_NAMES.sqlExecute}`);
    expect(summary).toContain('"query":"select count(*) from users"');
    expect(summary).toContain('"namespace":"main"');
  });

  it("formats tool.completed logs with status only", () => {
    const summary = describeAgentRunEventForLog({
      kind: "tool.completed",
      itemId: "call_1",
      toolName: MCP_TOOL_NAMES.sqlExecute,
      status: "completed",
    });

    expect(summary).toBe(
      `tool.completed item=call_1 tool=${MCP_TOOL_NAMES.sqlExecute} status=completed`,
    );
  });
});
