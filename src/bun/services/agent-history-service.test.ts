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
import type { ConnectionProfile } from "../../shared/contracts";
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

describe("agent history service", () => {
  let homeDir = "";
  const sqliteConnection: ConnectionProfile = {
    kind: "sqlite",
    options: {
      filePath: "/Users/zou/workspace/shushan/data/runtime/shushan.db",
    },
  };

  beforeEach(() => {
    homeDir = mkdtempSync(join(tmpdir(), "basedeck-agent-history-"));
  });

  afterEach(() => {
    rmSync(homeDir, { recursive: true, force: true });
  });

  it("restores the latest Codex app session and strips injected prompt context", () => {
    const service = new AgentHistoryService({ homeDir });
    const appConfigDir = join(homeDir, ".basedeck");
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
                text: "You are running inside the BaseDeck desktop app.\n\nRuntime context:\n- Connection: sqlite file=/Users/zou/workspace/other/data/runtime/other.db\n\nUser request:\nwrong db",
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
                text: "# AGENTS.md instructions for /Users/zou/.basedeck",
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
                text: "You are running inside the BaseDeck desktop app.\n\nRuntime context:\n- Connection: sqlite file=/Users/zou/workspace/shushan/data/runtime/shushan.db\n\nUser request:\nhi",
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
      messages: [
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

  it("restores Claude sessions from the current app config directory", () => {
    const service = new AgentHistoryService({ homeDir });
    const appConfigDir = join(homeDir, ".basedeck");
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
            content:
              "You are running inside the BaseDeck desktop app.\n\nRuntime context:\n- Connection: sqlite file=/Users/zou/workspace/shushan/data/runtime/shushan.db\n\nUser request:\nshow me the last run",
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
      messages: [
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
});
