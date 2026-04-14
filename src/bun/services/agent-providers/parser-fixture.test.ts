import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  APP_MCP_BEARER_ENV,
  APP_MCP_SERVER_NAME,
} from "../../../shared/app-identity";
import {
  type AgentRunEvent,
  formatClaudeMCPToolName,
  MCP_TOOL_NAMES,
} from "../../../shared/contracts";
import type { AgentProviderEventParser } from "../agent-provider-adapter";

const testHome = mkdtempSync(join(tmpdir(), "basedeck-agent-parser-"));
const FIXTURE_README_PATH = "/workspace/project/README.md";
process.env.HOME = testHome;
process.env.USERPROFILE = testHome;

function parseFixture(
  parser: AgentProviderEventParser,
  fixturePath: string,
): AgentRunEvent[] {
  const content = readFileSync(new URL(fixturePath, import.meta.url), "utf8");
  const events: AgentRunEvent[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    events.push(...parser.parseLine("stdout", line));
  }

  events.push(...parser.flush());
  return events;
}

async function loadAdapters(): Promise<{
  ClaudeProviderAdapter: typeof import("./claude-provider-adapter").ClaudeProviderAdapter;
  CodexProviderAdapter: typeof import("./codex-provider-adapter").CodexProviderAdapter;
}> {
  const claudeModule = await import("./claude-provider-adapter");
  const codexModule = await import("./codex-provider-adapter");

  return {
    ClaudeProviderAdapter: claudeModule.ClaudeProviderAdapter,
    CodexProviderAdapter: codexModule.CodexProviderAdapter,
  };
}

describe("agent provider parser fixtures", () => {
  it("builds Claude mcp config with the expected wrapper object", async () => {
    const { ClaudeProviderAdapter } = await loadAdapters();
    const launch = new ClaudeProviderAdapter().prepareRun({
      prompt: "say hi",
      conversation: null,
      configDir: testHome,
      mcpURL: "http://127.0.0.1:54159/mcp",
    });
    const configArgIndex = launch.args.indexOf("--mcp-config");

    expect(configArgIndex).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(launch.args[configArgIndex + 1] as string)).toEqual({
      mcpServers: {
        [APP_MCP_SERVER_NAME]: {
          type: "http",
          url: "http://127.0.0.1:54159/mcp",
          headers: {
            Authorization: `Bearer \${${APP_MCP_BEARER_ENV}}`,
          },
        },
      },
    });

    const allowedToolsIndex = launch.args.indexOf("--allowedTools");
    expect(allowedToolsIndex).toBeGreaterThanOrEqual(0);
    expect(launch.args[allowedToolsIndex + 1]).toBe(
      Object.values(MCP_TOOL_NAMES)
        .map((toolName) =>
          formatClaudeMCPToolName(APP_MCP_SERVER_NAME, toolName),
        )
        .join(","),
    );
  });

  it("normalizes the Claude stream-json fixture", async () => {
    const { ClaudeProviderAdapter } = await loadAdapters();
    const events = parseFixture(
      new ClaudeProviderAdapter().createEventParser(),
      "./claude-provider-adapter.fixture.jsonl",
    );

    expect(events).toHaveLength(4);
    expect(events).toEqual([
      {
        kind: "conversation.started",
        conversation: {
          provider: "claude",
          sessionId: "a84dcc99-4360-443d-9adf-5afdc71a2a6e",
        },
      },
      {
        kind: "tool.started",
        itemId: "call_WydkZifFVU6LopOhQj8TXlQ0",
        toolName: "Bash",
        input: {
          command: `wc -l "${FIXTURE_README_PATH}"`,
          description: "Count lines in project README",
          timeout: 120000,
        },
      },
      {
        kind: "tool.completed",
        itemId: "call_WydkZifFVU6LopOhQj8TXlQ0",
        toolName: "Bash",
        status: "completed",
        input: {
          command: `wc -l "${FIXTURE_README_PATH}"`,
          description: "Count lines in project README",
          timeout: 120000,
        },
        output: {
          structuredContent: undefined,
          contentText: `93 ${FIXTURE_README_PATH}`,
        },
        error: undefined,
      },
      {
        kind: "message.completed",
        itemId: "msg_474cc6ca04d4489889105a9c",
        role: "assistant",
        text: "哥，`README.md` 共 **93 行**。",
      },
    ]);
  });

  it("canonicalizes Claude MCP tool names before emitting events", async () => {
    const { ClaudeProviderAdapter } = await loadAdapters();
    const parser = new ClaudeProviderAdapter().createEventParser();
    const events = parser.parseLine(
      "stdout",
      JSON.stringify({
        type: "assistant",
        session_id: "session_test_1",
        message: {
          id: "msg_tool_1",
          type: "message",
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "call_tool_1",
              name: formatClaudeMCPToolName(
                APP_MCP_SERVER_NAME,
                MCP_TOOL_NAMES.sqlExecute,
              ),
              input: {
                query: "SELECT 1",
              },
            },
          ],
        },
      }),
    );

    expect(events).toEqual([
      {
        kind: "tool.started",
        itemId: "call_tool_1",
        toolName: MCP_TOOL_NAMES.sqlExecute,
        input: {
          query: "SELECT 1",
        },
      },
    ]);
  });

  it("normalizes the Codex json fixture", async () => {
    const { CodexProviderAdapter } = await loadAdapters();
    const events = parseFixture(
      new CodexProviderAdapter().createEventParser(),
      "./codex-provider-adapter.fixture.jsonl",
    );

    expect(events).toHaveLength(4);
    expect(events).toEqual([
      {
        kind: "conversation.started",
        conversation: {
          provider: "codex",
          sessionId: "thread_test_123",
        },
      },
      {
        kind: "tool.started",
        itemId: "tool_sql_1",
        toolName: MCP_TOOL_NAMES.sqlExecute,
        input: {
          query: "SELECT 1",
          namespace: "app",
        },
      },
      {
        kind: "tool.completed",
        itemId: "tool_sql_1",
        toolName: MCP_TOOL_NAMES.sqlExecute,
        status: "completed",
        input: {
          query: "SELECT 1",
          namespace: "app",
        },
        output: {
          structuredContent: {
            classification: "read",
            result: {
              columns: ["value"],
              rows: [{ value: 1 }],
            },
          },
          contentText: "SELECT 1 returned one row.",
        },
        error: undefined,
      },
      {
        kind: "message.completed",
        itemId: "msg_test_1",
        role: "assistant",
        text: "SELECT 1 returned one row.",
      },
    ]);
  });

  it("builds Codex exec args with non-interactive danger mode", async () => {
    const { CodexProviderAdapter } = await loadAdapters();
    const launch = new CodexProviderAdapter().prepareRun({
      prompt: "say hi",
      conversation: null,
      configDir: testHome,
      mcpURL: "http://127.0.0.1:54159/mcp",
    });

    expect(launch.args[0]).toBe("exec");
    expect(launch.args).toContain("--dangerously-bypass-approvals-and-sandbox");
    expect(launch.args).toContain("--");
    expect(launch.args.at(-1)).toBe("say hi");
  });

  it("builds Codex resume args with the prompt after the session id", async () => {
    const { CodexProviderAdapter } = await loadAdapters();
    const launch = new CodexProviderAdapter().prepareRun({
      prompt: "continue",
      conversation: {
        provider: "codex",
        sessionId: "session-123",
      },
      configDir: testHome,
      mcpURL: "http://127.0.0.1:54159/mcp",
    });

    const resumeIndex = launch.args.indexOf("resume");
    expect(resumeIndex).toBeGreaterThanOrEqual(0);
    expect(launch.args).toContain("--dangerously-bypass-approvals-and-sandbox");
    expect(launch.args[resumeIndex + 1]).toBe("session-123");
    expect(launch.args[resumeIndex + 2]).toBe("continue");
  });

  it("ignores Codex lifecycle stdout payloads", async () => {
    const { CodexProviderAdapter } = await loadAdapters();
    const parser = new CodexProviderAdapter().createEventParser();

    expect(
      parser.parseLine("stdout", JSON.stringify({ type: "turn.started" })),
    ).toEqual([]);
    expect(
      parser.parseLine("stdout", JSON.stringify({ type: "turn.completed" })),
    ).toEqual([]);
  });

  it("ignores Codex stdin status noise on stderr", async () => {
    const { CodexProviderAdapter } = await loadAdapters();
    const parser = new CodexProviderAdapter().createEventParser();

    expect(
      parser.parseLine("stderr", "Reading additional input from stdin..."),
    ).toEqual([]);
  });
});
