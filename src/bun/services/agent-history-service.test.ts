import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type ConnectionProfile, MCP_TOOL_NAMES } from "../../shared/contracts";
import { AgentHistoryService } from "./agent-history-service";

function encodeClaudeProjectDir(path: string): string {
  return path.replaceAll("/", "-").replaceAll(".", "");
}

function writeFileWithMtime(
  filePath: string,
  content: string,
  timestampMs: number,
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
  utimesSync(filePath, timestampMs / 1000, timestampMs / 1000);
}

function buildConnectionSummary(filePath: string): string {
  return `sqlite file=${filePath}`;
}

function buildBaseDeckPrompt(
  connectionSummary: string,
  userPrompt: string,
  connectionId?: string,
): string {
  return [
    "You are running inside the BaseDeck desktop app.",
    "",
    "Runtime context:",
    `- Connection: ${connectionSummary}`,
    ...(connectionId ? [`- Connection ID: ${connectionId}`] : []),
    "",
    "User request:",
    userPrompt,
  ].join("\n");
}

function buildAGENTSPrelude(configDir: string): string {
  return `# AGENTS.md instructions for ${configDir}`;
}

function buildEnvironmentContext(lines: string[]): string {
  return [
    "<environment_context>",
    ...lines.map((line) => `  ${line}`),
    "</environment_context>",
  ].join("\n");
}

describe("agent history service", () => {
  let homeDir = "";
  let appConfigDir = "";
  let sqliteFilePath = "";
  let otherSqliteFilePath = "";
  let workspaceDir = "";
  let sqliteConnection: ConnectionProfile;

  beforeEach(() => {
    homeDir = mkdtempSync(join(tmpdir(), "basedeck-agent-history-"));
    appConfigDir = join(homeDir, ".basedeck");
    sqliteFilePath = join(
      homeDir,
      "workspace",
      "shushan",
      "data",
      "runtime",
      "shushan.db",
    );
    otherSqliteFilePath = join(
      homeDir,
      "workspace",
      "other",
      "data",
      "runtime",
      "other.db",
    );
    workspaceDir = join(homeDir, "workspace", "velodeck");
    sqliteConnection = {
      id: "sqlite-conn",
      kind: "sqlite",
      options: {
        filePath: sqliteFilePath,
      },
    };
  });

  afterEach(() => {
    rmSync(homeDir, { recursive: true, force: true });
  });

  it("restores the latest Codex app session and strips injected prompt context", () => {
    const service = new AgentHistoryService({ homeDir });
    const latestWrongConnectionPath = join(
      homeDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "17",
      "rollout-wrong-connection.jsonl",
    );
    const appSessionPath = join(
      homeDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "17",
      "rollout-app.jsonl",
    );

    writeFileWithMtime(
      latestWrongConnectionPath,
      [
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: "wrong-connection-session",
            cwd: appConfigDir,
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-17T12:04:59.000Z",
          type: "response_item",
          payload: {
            id: "user-wrong-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildBaseDeckPrompt(
                  buildConnectionSummary(otherSqliteFilePath),
                  "wrong db",
                ),
              },
            ],
          },
        }),
      ].join("\n"),
      Date.parse("2026-03-17T12:05:00.000Z"),
    );

    writeFileWithMtime(
      appSessionPath,
      [
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: "codex-session",
            cwd: appConfigDir,
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-17T11:59:59.000Z",
          type: "response_item",
          payload: {
            id: "prelude-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildAGENTSPrelude(appConfigDir),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-17T12:00:00.000Z",
          type: "response_item",
          payload: {
            id: "user-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildBaseDeckPrompt(
                  buildConnectionSummary(sqliteFilePath),
                  "hi",
                ),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-17T12:00:01.000Z",
          type: "response_item",
          payload: {
            id: "assistant-1",
            type: "message",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: "Hello from Codex",
              },
            ],
          },
        }),
      ].join("\n"),
      Date.parse("2026-03-17T12:00:02.000Z"),
    );

    expect(
      service.getLatestConversationSnapshot("codex", sqliteConnection),
    ).toEqual({
      conversation: {
        provider: "codex",
        sessionId: "codex-session",
      },
      items: [
        {
          id: "user-1",
          kind: "user",
          content: "hi",
          createdAt: Date.parse("2026-03-17T12:00:00.000Z"),
        },
        {
          id: "assistant-1",
          kind: "assistant",
          content: "Hello from Codex",
          createdAt: Date.parse("2026-03-17T12:00:01.000Z"),
        },
      ],
    });
  });

  it("prefers connection ID over summary when restoring Codex sessions", () => {
    const service = new AgentHistoryService({ homeDir });
    const sharedSummary = buildConnectionSummary(sqliteFilePath);
    const latestWrongConnectionPath = join(
      homeDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "17",
      "rollout-wrong-id.jsonl",
    );
    const correctConnectionPath = join(
      homeDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "17",
      "rollout-correct-id.jsonl",
    );

    writeFileWithMtime(
      latestWrongConnectionPath,
      [
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: "wrong-connection-id-session",
            cwd: appConfigDir,
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-17T12:04:59.000Z",
          type: "response_item",
          payload: {
            id: "user-wrong-id-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildBaseDeckPrompt(
                  sharedSummary,
                  "wrong id",
                  "other-conn",
                ),
              },
            ],
          },
        }),
      ].join("\n"),
      Date.parse("2026-03-17T12:05:00.000Z"),
    );

    writeFileWithMtime(
      correctConnectionPath,
      [
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: "correct-connection-id-session",
            cwd: appConfigDir,
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-17T12:00:00.000Z",
          type: "response_item",
          payload: {
            id: "user-correct-id-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildBaseDeckPrompt(
                  sharedSummary,
                  "right id",
                  sqliteConnection.id,
                ),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-17T12:00:01.000Z",
          type: "response_item",
          payload: {
            id: "assistant-correct-id-1",
            type: "message",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: "Matched by ID",
              },
            ],
          },
        }),
      ].join("\n"),
      Date.parse("2026-03-17T12:00:02.000Z"),
    );

    expect(
      service.getLatestConversationSnapshot("codex", sqliteConnection),
    ).toEqual({
      conversation: {
        provider: "codex",
        sessionId: "correct-connection-id-session",
      },
      items: [
        {
          id: "user-correct-id-1",
          kind: "user",
          content: "right id",
          createdAt: Date.parse("2026-03-17T12:00:00.000Z"),
        },
        {
          id: "assistant-correct-id-1",
          kind: "assistant",
          content: "Matched by ID",
          createdAt: Date.parse("2026-03-17T12:00:01.000Z"),
        },
      ],
    });
  });

  it("restores Claude sessions from the current app config directory", () => {
    const service = new AgentHistoryService({ homeDir });
    const projectDir = join(
      homeDir,
      ".claude",
      "projects",
      encodeClaudeProjectDir(appConfigDir),
    );
    const sessionPath = join(projectDir, "claude-session.jsonl");

    writeFileWithMtime(
      sessionPath,
      [
        JSON.stringify({
          type: "queue-operation",
          operation: "enqueue",
          timestamp: "2026-03-07T16:52:05.662Z",
        }),
        JSON.stringify({
          cwd: appConfigDir,
          sessionId: "claude-session",
          timestamp: "2026-03-07T16:52:05.668Z",
          type: "user",
          message: {
            role: "user",
            content: buildBaseDeckPrompt(
              buildConnectionSummary(sqliteFilePath),
              "show me the last run",
            ),
          },
          uuid: "user-1",
        }),
        JSON.stringify({
          cwd: appConfigDir,
          sessionId: "claude-session",
          timestamp: "2026-03-07T16:52:11.434Z",
          type: "assistant",
          message: {
            id: "assistant-1",
            role: "assistant",
            content: [
              {
                type: "text",
                text: "Latest Claude answer",
              },
            ],
          },
          uuid: "assistant-line-1",
        }),
        JSON.stringify({
          cwd: appConfigDir,
          sessionId: "claude-session",
          timestamp: "2026-03-07T16:52:12.434Z",
          type: "user",
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                content: "ignored",
              },
            ],
          },
          uuid: "tool-result-1",
        }),
      ].join("\n"),
      Date.parse("2026-03-07T16:52:13.000Z"),
    );

    expect(
      service.getLatestConversationSnapshot("claude", sqliteConnection),
    ).toEqual({
      conversation: {
        provider: "claude",
        sessionId: "claude-session",
      },
      items: [
        {
          id: "user-1",
          kind: "user",
          content: "show me the last run",
          createdAt: Date.parse("2026-03-07T16:52:05.668Z"),
        },
        {
          id: "assistant-line-1",
          kind: "assistant",
          content: "Latest Claude answer",
          createdAt: Date.parse("2026-03-07T16:52:11.434Z"),
        },
      ],
    });
  });

  it("skips Codex platform-injected user messages during restore", () => {
    const service = new AgentHistoryService({ homeDir });
    const appSessionPath = join(
      homeDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "19",
      "rollout-app-with-injected-user-messages.jsonl",
    );

    writeFileWithMtime(
      appSessionPath,
      [
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: "codex-injected-session",
            cwd: appConfigDir,
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:00.000Z",
          type: "response_item",
          payload: {
            id: "prelude-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildAGENTSPrelude(appConfigDir),
              },
              {
                type: "input_text",
                text: buildEnvironmentContext([
                  `<cwd>${appConfigDir}</cwd>`,
                  "<shell>zsh</shell>",
                ]),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:00.001Z",
          type: "turn_context",
          payload: {
            turn_id: "turn-0",
            cwd: appConfigDir,
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:01.000Z",
          type: "response_item",
          payload: {
            id: "user-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildBaseDeckPrompt(
                  buildConnectionSummary(sqliteFilePath),
                  "hi",
                ),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:01.001Z",
          type: "event_msg",
          payload: {
            type: "user_message",
            message: buildBaseDeckPrompt(
              buildConnectionSummary(sqliteFilePath),
              "hi",
            ),
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:02.000Z",
          type: "response_item",
          payload: {
            id: "assistant-1",
            type: "message",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: "First answer",
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:03.000Z",
          type: "response_item",
          payload: {
            id: "user-injected-env",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildEnvironmentContext([
                  "<shell>zsh</shell>",
                  "<current_date>2026-03-19</current_date>",
                  "<timezone>Asia/Shanghai</timezone>",
                ]),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:03.001Z",
          type: "turn_context",
          payload: {
            turn_id: "turn-1",
            cwd: workspaceDir,
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:04.000Z",
          type: "response_item",
          payload: {
            id: "user-aborted-turn",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: "<turn_aborted>\nThe user interrupted the previous turn on purpose.\n</turn_aborted>",
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:04.001Z",
          type: "event_msg",
          payload: {
            type: "turn_aborted",
            turn_id: "turn-1",
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:05.000Z",
          type: "response_item",
          payload: {
            id: "user-2",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: "next real message",
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-19T12:00:05.001Z",
          type: "event_msg",
          payload: {
            type: "user_message",
            message: "next real message",
          },
        }),
      ].join("\n"),
      Date.parse("2026-03-19T12:00:06.000Z"),
    );

    expect(
      service.getLatestConversationSnapshot("codex", sqliteConnection),
    ).toEqual({
      conversation: {
        provider: "codex",
        sessionId: "codex-injected-session",
      },
      items: [
        {
          id: "user-1",
          kind: "user",
          content: "hi",
          createdAt: Date.parse("2026-03-19T12:00:01.000Z"),
        },
        {
          id: "assistant-1",
          kind: "assistant",
          content: "First answer",
          createdAt: Date.parse("2026-03-19T12:00:02.000Z"),
        },
        {
          id: "user-2",
          kind: "user",
          content: "next real message",
          createdAt: Date.parse("2026-03-19T12:00:05.000Z"),
        },
      ],
    });
  });

  it("restores Codex MCP tool calls from transcript items", () => {
    const service = new AgentHistoryService({ homeDir });
    const appSessionPath = join(
      homeDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "18",
      "rollout-app-with-tools.jsonl",
    );

    writeFileWithMtime(
      appSessionPath,
      [
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: "codex-tools-session",
            cwd: appConfigDir,
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:00:00.000Z",
          type: "response_item",
          payload: {
            id: "prelude-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildAGENTSPrelude(appConfigDir),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:00:01.000Z",
          type: "response_item",
          payload: {
            id: "user-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildBaseDeckPrompt(
                  buildConnectionSummary(sqliteFilePath),
                  "inspect schema",
                ),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:00:02.000Z",
          type: "response_item",
          payload: {
            type: "function_call",
            name: "mcp__basedeck_sql__browse_catalog",
            arguments: JSON.stringify({ database: "main" }),
            call_id: "call-browse-1",
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:00:03.000Z",
          type: "response_item",
          payload: {
            type: "function_call_output",
            call_id: "call-browse-1",
            output: JSON.stringify({
              mode: "scope",
              label: "main",
              truncated: false,
              entityCount: 2,
              entities: [{ label: "players" }, { label: "items" }],
            }),
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:00:04.000Z",
          type: "response_item",
          payload: {
            type: "function_call",
            name: "mcp__basedeck_sql__execute_sql",
            arguments: JSON.stringify({
              namespace: "main",
              description: "Count players",
              query: "SELECT COUNT(*) AS player_count FROM players;",
            }),
            call_id: "call-sql-1",
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:00:05.000Z",
          type: "response_item",
          payload: {
            type: "function_call_output",
            call_id: "call-sql-1",
            output: JSON.stringify({
              classification: "read",
              result: {
                columns: ["player_count"],
                rows: [{ player_count: 42 }],
              },
            }),
          },
        }),
      ].join("\n"),
      Date.parse("2026-03-18T10:00:06.000Z"),
    );

    expect(
      service.getLatestConversationSnapshot("codex", sqliteConnection),
    ).toEqual({
      conversation: {
        provider: "codex",
        sessionId: "codex-tools-session",
      },
      items: [
        {
          id: "user-1",
          kind: "user",
          content: "inspect schema",
          createdAt: Date.parse("2026-03-18T10:00:01.000Z"),
        },
        {
          id: "call-browse-1",
          kind: "mcp-tool-call",
          itemId: "call-browse-1",
          toolName: MCP_TOOL_NAMES.catalogBrowse,
          input: {
            database: "main",
          },
          status: "completed",
          startedAt: Date.parse("2026-03-18T10:00:02.000Z"),
          completedAt: Date.parse("2026-03-18T10:00:03.000Z"),
          outputText: JSON.stringify({
            mode: "scope",
            label: "main",
            truncated: false,
            entityCount: 2,
            entities: [{ label: "players" }, { label: "items" }],
          }),
        },
        {
          id: "call-sql-1",
          kind: "sql-tool-call",
          itemId: "call-sql-1",
          toolName: MCP_TOOL_NAMES.sqlExecute,
          sql: "SELECT COUNT(*) AS player_count FROM players;",
          description: "Count players",
          scope: "main",
          classification: "read",
          status: "completed",
          startedAt: Date.parse("2026-03-18T10:00:04.000Z"),
          completedAt: Date.parse("2026-03-18T10:00:05.000Z"),
          result: {
            columns: ["player_count"],
            rows: [{ player_count: 42 }],
          },
        },
      ],
    });
  });

  it("restores Codex MCP tool call failures from transcript outputs", () => {
    const service = new AgentHistoryService({ homeDir });
    const sessionPath = join(
      homeDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "18",
      "rollout-tools-failed-output.jsonl",
    );

    writeFileWithMtime(
      sessionPath,
      [
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: "codex-tools-failed-output-session",
            cwd: appConfigDir,
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:10:00.000Z",
          type: "response_item",
          payload: {
            id: "prelude-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildAGENTSPrelude(appConfigDir),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:10:01.000Z",
          type: "response_item",
          payload: {
            id: "user-1",
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildBaseDeckPrompt(
                  buildConnectionSummary(sqliteFilePath),
                  "check schema",
                ),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:10:02.000Z",
          type: "response_item",
          payload: {
            type: "function_call",
            name: "mcp__basedeck_sql__get_entity_schema",
            arguments: JSON.stringify({
              table: {
                connectorKind: "sqlite",
                entityType: "table",
                namespace: "main",
                name: "players",
              },
            }),
            call_id: "call-schema-1",
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:10:03.000Z",
          type: "response_item",
          payload: {
            type: "function_call_output",
            call_id: "call-schema-1",
            output: JSON.stringify([
              {
                type: "text",
                text: "user cancelled MCP tool call",
              },
            ]),
          },
        }),
      ].join("\n"),
      Date.parse("2026-03-18T10:10:04.000Z"),
    );

    expect(
      service.getLatestConversationSnapshot("codex", sqliteConnection),
    ).toEqual({
      conversation: {
        provider: "codex",
        sessionId: "codex-tools-failed-output-session",
      },
      items: [
        {
          id: "user-1",
          kind: "user",
          content: "check schema",
          createdAt: Date.parse("2026-03-18T10:10:01.000Z"),
        },
        {
          id: "call-schema-1",
          kind: "mcp-tool-call",
          itemId: "call-schema-1",
          toolName: MCP_TOOL_NAMES.entitySchemaGet,
          input: {
            table: {
              connectorKind: "sqlite",
              entityType: "table",
              namespace: "main",
              name: "players",
            },
          },
          status: "failed",
          startedAt: Date.parse("2026-03-18T10:10:02.000Z"),
          completedAt: Date.parse("2026-03-18T10:10:03.000Z"),
          outputText: "user cancelled MCP tool call",
          error: "MCP tool call failed.",
        },
      ],
    });
  });

  it("restores Codex MCP tool call failures from event messages", () => {
    const service = new AgentHistoryService({ homeDir });
    const sessionPath = join(
      homeDir,
      ".codex",
      "sessions",
      "2026",
      "03",
      "18",
      "rollout-codex-event-tools.jsonl",
    );

    writeFileWithMtime(
      sessionPath,
      [
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: "codex-event-tools-session",
            cwd: appConfigDir,
          },
          timestamp: "2026-03-18T10:20:00.000Z",
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:20:01.000Z",
          type: "response_item",
          payload: {
            type: "message",
            role: "user",
            id: "user-1",
            content: [
              {
                type: "input_text",
                text: buildBaseDeckPrompt(
                  buildConnectionSummary(sqliteFilePath),
                  "check schema",
                ),
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:20:02.000Z",
          type: "event_msg",
          payload: {
            type: "item.started",
            item: {
              id: "item-schema-1",
              type: "mcp_tool_call",
              tool: "get_entity_schema",
              arguments: {
                table: {
                  connectorKind: "sqlite",
                  entityType: "table",
                  namespace: "main",
                  name: "players",
                },
              },
              status: "in_progress",
            },
          },
        }),
        JSON.stringify({
          timestamp: "2026-03-18T10:20:03.000Z",
          type: "event_msg",
          payload: {
            type: "item.completed",
            item: {
              id: "item-schema-1",
              type: "mcp_tool_call",
              tool: "get_entity_schema",
              arguments: {
                table: {
                  connectorKind: "sqlite",
                  entityType: "table",
                  namespace: "main",
                  name: "players",
                },
              },
              status: "failed",
              result: null,
              error: {
                message: "user cancelled MCP tool call",
              },
            },
          },
        }),
      ].join("\n"),
      Date.parse("2026-03-18T10:20:04.000Z"),
    );

    expect(
      service.getLatestConversationSnapshot("codex", sqliteConnection),
    ).toEqual({
      conversation: {
        provider: "codex",
        sessionId: "codex-event-tools-session",
      },
      items: [
        {
          id: "user-1",
          kind: "user",
          content: "check schema",
          createdAt: Date.parse("2026-03-18T10:20:01.000Z"),
        },
        {
          id: "item-schema-1",
          kind: "mcp-tool-call",
          itemId: "item-schema-1",
          toolName: MCP_TOOL_NAMES.entitySchemaGet,
          input: {
            table: {
              connectorKind: "sqlite",
              entityType: "table",
              namespace: "main",
              name: "players",
            },
          },
          status: "failed",
          startedAt: Date.parse("2026-03-18T10:20:02.000Z"),
          completedAt: Date.parse("2026-03-18T10:20:03.000Z"),
          error: "MCP tool call failed.",
        },
      ],
    });
  });

  it("restores Claude MCP tool calls from transcript items", () => {
    const service = new AgentHistoryService({ homeDir });
    const projectDir = join(
      homeDir,
      ".claude",
      "projects",
      encodeClaudeProjectDir(appConfigDir),
    );
    const sessionPath = join(projectDir, "claude-tools-session.jsonl");

    writeFileWithMtime(
      sessionPath,
      [
        JSON.stringify({
          type: "queue-operation",
          operation: "enqueue",
          timestamp: "2026-03-18T10:10:00.000Z",
        }),
        JSON.stringify({
          cwd: appConfigDir,
          sessionId: "claude-tools-session",
          timestamp: "2026-03-18T10:10:01.000Z",
          type: "user",
          message: {
            role: "user",
            content: buildBaseDeckPrompt(
              buildConnectionSummary(sqliteFilePath),
              "show me the table shape",
            ),
          },
          uuid: "user-1",
        }),
        JSON.stringify({
          cwd: appConfigDir,
          sessionId: "claude-tools-session",
          timestamp: "2026-03-18T10:10:02.000Z",
          type: "assistant",
          message: {
            id: "assistant-1",
            role: "assistant",
            content: [
              {
                type: "text",
                text: "Checking the players table first.",
              },
              {
                type: "tool_use",
                id: "call-schema-1",
                name: "mcp__basedeck_sql__get_entity_schema",
                input: {
                  table: {
                    connectorKind: "sqlite",
                    entityType: "table",
                    namespace: "main",
                    name: "players",
                  },
                },
              },
            ],
          },
          uuid: "assistant-line-1",
        }),
        JSON.stringify({
          cwd: appConfigDir,
          sessionId: "claude-tools-session",
          timestamp: "2026-03-18T10:10:03.000Z",
          type: "user",
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: "call-schema-1",
                content: "ignored",
                is_error: false,
              },
            ],
          },
          tool_use_result: {
            entity: {
              connectorKind: "sqlite",
              entityType: "table",
              namespace: "main",
              name: "players",
            },
            fields: [
              { name: "player_id", type: "TEXT" },
              { name: "name", type: "TEXT" },
            ],
          },
          uuid: "tool-result-1",
        }),
        JSON.stringify({
          cwd: appConfigDir,
          sessionId: "claude-tools-session",
          timestamp: "2026-03-18T10:10:04.000Z",
          type: "assistant",
          message: {
            id: "assistant-2",
            role: "assistant",
            content: [
              {
                type: "tool_use",
                id: "call-sql-1",
                name: "mcp__basedeck_sql__execute_sql",
                input: {
                  namespace: "main",
                  query: "SELECT COUNT(*) AS player_count FROM players;",
                },
              },
            ],
          },
          uuid: "assistant-line-2",
        }),
        JSON.stringify({
          cwd: appConfigDir,
          sessionId: "claude-tools-session",
          timestamp: "2026-03-18T10:10:05.000Z",
          type: "user",
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: "call-sql-1",
                content: "ignored",
                is_error: false,
              },
            ],
          },
          tool_use_result: {
            classification: "read",
            result: {
              columns: ["player_count"],
              rows: [{ player_count: 42 }],
            },
          },
          uuid: "tool-result-2",
        }),
      ].join("\n"),
      Date.parse("2026-03-18T10:10:06.000Z"),
    );

    expect(
      service.getLatestConversationSnapshot("claude", sqliteConnection),
    ).toEqual({
      conversation: {
        provider: "claude",
        sessionId: "claude-tools-session",
      },
      items: [
        {
          id: "user-1",
          kind: "user",
          content: "show me the table shape",
          createdAt: Date.parse("2026-03-18T10:10:01.000Z"),
        },
        {
          id: "assistant-line-1",
          kind: "assistant",
          content: "Checking the players table first.",
          createdAt: Date.parse("2026-03-18T10:10:02.000Z"),
        },
        {
          id: "call-schema-1",
          kind: "mcp-tool-call",
          itemId: "call-schema-1",
          toolName: MCP_TOOL_NAMES.entitySchemaGet,
          input: {
            table: {
              connectorKind: "sqlite",
              entityType: "table",
              namespace: "main",
              name: "players",
            },
          },
          status: "completed",
          startedAt: Date.parse("2026-03-18T10:10:02.000Z"),
          completedAt: Date.parse("2026-03-18T10:10:03.000Z"),
          outputText: JSON.stringify({
            entity: {
              connectorKind: "sqlite",
              entityType: "table",
              namespace: "main",
              name: "players",
            },
            fields: [
              { name: "player_id", type: "TEXT" },
              { name: "name", type: "TEXT" },
            ],
          }),
        },
        {
          id: "call-sql-1",
          kind: "sql-tool-call",
          itemId: "call-sql-1",
          toolName: MCP_TOOL_NAMES.sqlExecute,
          sql: "SELECT COUNT(*) AS player_count FROM players;",
          scope: "main",
          classification: "read",
          status: "completed",
          startedAt: Date.parse("2026-03-18T10:10:04.000Z"),
          completedAt: Date.parse("2026-03-18T10:10:05.000Z"),
          result: {
            columns: ["player_count"],
            rows: [{ player_count: 42 }],
          },
        },
      ],
    });
  });
});
