import { describe, expect, it } from "bun:test";
import { resolveMCPConnectionTerminology } from "./agent-mcp-tooling";
import { buildAgentPrompt } from "./agent-service";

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
    expect(prompt).toContain("skip `list_namespaces` and `list_entities`");
    expect(prompt).toContain(
      "start with `get_entity_schema`, then use `read_entity_rows` or `execute_sql` as needed.",
    );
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
});
