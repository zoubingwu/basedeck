import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  APP_CODEX_PATH_ENV,
  APP_ENV_PREFIX,
  APP_MCP_BEARER_ENV,
  APP_MCP_SERVER_NAME,
} from "../../../shared/app-identity";
import type {
  AgentRunEvent,
  AgentRunEventSource,
  AgentToolOutput,
} from "../../../shared/contracts";
import { normalizeAgentToolName } from "../../../shared/contracts";
import { resolveAgentExecutable } from "../agent-cli-env";
import {
  type AgentProviderAdapter,
  type AgentProviderEventParser,
  type AgentProviderLaunchSpec,
  type AgentProviderRunInput,
  asRecord,
  asString,
  type RecordValue,
} from "../agent-provider-adapter";

const CODEX_EXEC_OPTIONS = [
  "--json",
  "--color",
  "never",
  "--skip-git-repo-check",
  "--dangerously-bypass-approvals-and-sandbox",
] as const;

const MANAGED_BLOCK_START = `# ${APP_ENV_PREFIX}_MANAGED_MCP_START`;
const MANAGED_BLOCK_END = `# ${APP_ENV_PREFIX}_MANAGED_MCP_END`;
const MANAGED_BLOCK_RE = new RegExp(
  `\\n?# ${APP_ENV_PREFIX}_MANAGED_MCP_START[\\s\\S]*?# ${APP_ENV_PREFIX}_MANAGED_MCP_END\\n?`,
  "g",
);

function stripAnsi(input: string): string {
  return input.replace(/\u001b\[[0-9;]*m/g, "").replace(/\r/g, "");
}

function readResultContentText(result: RecordValue | null): string {
  if (!result) {
    return "";
  }

  const content = result.content;
  if (!Array.isArray(content)) {
    return "";
  }

  const parts = content
    .map((entry) => asRecord(entry))
    .filter((entry): entry is RecordValue => Boolean(entry))
    .map((entry) => asString(entry.text))
    .filter(Boolean);

  return parts.join("\n").trim();
}

function normalizeCodexToolOutput(
  result: RecordValue | null,
): AgentToolOutput | undefined {
  if (!result) {
    return undefined;
  }

  const structured = asRecord(result.structured_content);
  const contentText = readResultContentText(result);
  if (!structured && !contentText) {
    return undefined;
  }

  return {
    structuredContent: structured || undefined,
    contentText: contentText || undefined,
  };
}

function extractUserFacingLog(
  raw: string,
  parsed?: RecordValue | null,
): string {
  const errorNode = parsed ? asRecord(parsed.error) : null;
  if (errorNode) {
    const message = asString(errorNode.message);
    if (message) {
      return stripAnsi(message);
    }
  }

  const directMessage = parsed ? asString(parsed.message) : "";
  if (directMessage) {
    return stripAnsi(directMessage);
  }

  const clean = stripAnsi(raw).trim();
  if (!clean) {
    return "";
  }

  if (
    /^Reading additional input from stdin(?:\.\.\.)?$/i.test(clean) ||
    /^Usage:/i.test(clean) ||
    /^For more information/i.test(clean) ||
    /^tip:/i.test(clean)
  ) {
    return "";
  }

  return clean
    .replace(/^\[[^\]]+\]\s*/g, "")
    .replace(/\b(ERROR|WARN|INFO)\b[: ]*/gi, "")
    .trim();
}

function shouldClearConversation(errorText: string): boolean {
  return (
    /resume|session|thread/i.test(errorText) &&
    /not found|unknown|invalid|no such/i.test(errorText)
  );
}

function normalizeMCPToolCallError(
  errorText: string,
  fallback?: string,
): string {
  const trimmed = errorText.trim();
  if (/^user cancelled MCP tool call$/i.test(trimmed)) {
    return fallback?.trim() || "MCP tool call failed.";
  }

  return trimmed || fallback?.trim() || "MCP tool call failed.";
}

function upsertManagedCodexConfig(projectDir: string, mcpURL: string): void {
  const codexDir = join(projectDir, ".codex");
  mkdirSync(codexDir, { recursive: true, mode: 0o750 });

  const configPath = join(codexDir, "config.toml");
  const current = existsSync(configPath)
    ? readFileSync(configPath, "utf8")
    : "";
  const withoutManaged = current.replace(MANAGED_BLOCK_RE, "").trimEnd();
  const managedBlock = [
    MANAGED_BLOCK_START,
    `[mcp_servers.${APP_MCP_SERVER_NAME}]`,
    `url = "${mcpURL}"`,
    `bearer_token_env_var = "${APP_MCP_BEARER_ENV}"`,
    "required = true",
    "enabled = true",
    MANAGED_BLOCK_END,
  ].join("\n");
  const next = withoutManaged
    ? `${withoutManaged}\n\n${managedBlock}\n`
    : `${managedBlock}\n`;

  if (next === current) {
    return;
  }

  writeFileSync(configPath, next, { mode: 0o600 });
}

class CodexEventParser implements AgentProviderEventParser {
  parseLine(source: AgentRunEventSource, line: string): AgentRunEvent[] {
    let parsed: RecordValue | null = null;

    try {
      parsed = JSON.parse(line) as RecordValue;
    } catch {
      parsed = null;
    }

    if (!parsed) {
      if (source !== "stderr") {
        return [];
      }

      const message = extractUserFacingLog(line);
      if (!message) {
        return [];
      }

      return [
        {
          kind: "log",
          level: "error",
          text: message,
          userFacing: true,
        },
      ];
    }

    const payloadType = asString(parsed.type);
    if (payloadType === "thread.started") {
      const sessionId = asString(parsed.thread_id);
      if (!sessionId) {
        return [];
      }

      return [
        {
          kind: "conversation.started",
          conversation: {
            provider: "codex",
            sessionId,
          },
        },
      ];
    }

    if (payloadType === "item.completed") {
      const item = asRecord(parsed.item);
      if (!item) {
        return [];
      }

      if (item.type === "agent_message") {
        const text = asString(item.text);
        const itemId = asString(item.id);
        if (!text || !itemId) {
          return [];
        }

        return [
          {
            kind: "message.completed",
            itemId,
            role: "assistant",
            text,
          },
        ];
      }
    }

    if (payloadType === "item.started" || payloadType === "item.completed") {
      const item = asRecord(parsed.item);
      if (!item || item.type !== "mcp_tool_call") {
        return [];
      }

      const itemId = asString(item.id);
      const toolName = normalizeAgentToolName(asString(item.tool));
      const input = asRecord(item.arguments) || undefined;
      if (!itemId || !toolName) {
        return [];
      }

      if (payloadType === "item.started") {
        return [
          {
            kind: "tool.started",
            itemId,
            toolName,
            input,
          },
        ];
      }

      const result = asRecord(item.result);
      const output = normalizeCodexToolOutput(result);
      const itemError = asRecord(item.error);
      const fallbackError =
        output?.contentText || readResultContentText(result) || "";
      const error =
        asString(item.status) === "completed"
          ? ""
          : normalizeMCPToolCallError(
              asString(itemError?.message),
              fallbackError,
            );

      return [
        {
          kind: "tool.completed",
          itemId,
          toolName,
          status:
            asString(item.status) === "completed" ? "completed" : "failed",
          input,
          output,
          error: error || undefined,
        },
      ];
    }

    // Ignore structured stdout lifecycle payloads we do not surface in the UI.
    if (source === "stdout") {
      return [];
    }

    const message = extractUserFacingLog(line, parsed);
    if (!message) {
      return [];
    }

    return [
      {
        kind: "log",
        level:
          source === "stderr" || payloadType === "error" ? "error" : "warn",
        text: message,
        userFacing: true,
      },
    ];
  }

  flush(): AgentRunEvent[] {
    return [];
  }
}

export function resolveCodexExecutablePath(): string | null {
  const overridePath = process.env[APP_CODEX_PATH_ENV]?.trim();
  if (overridePath) {
    return resolveAgentExecutable(overridePath);
  }

  const fallback = join(homedir(), ".bun", "bin", "codex");
  return resolveAgentExecutable("codex", [fallback]);
}

export class CodexProviderAdapter implements AgentProviderAdapter {
  readonly provider = "codex" as const;

  prepareRun(input: AgentProviderRunInput): AgentProviderLaunchSpec {
    upsertManagedCodexConfig(input.configDir, input.mcpURL);

    const args = input.conversation
      ? [
          "exec",
          ...CODEX_EXEC_OPTIONS,
          "-c",
          `mcp_servers.${APP_MCP_SERVER_NAME}.url="${input.mcpURL}"`,
          "-c",
          `mcp_servers.${APP_MCP_SERVER_NAME}.bearer_token_env_var="${APP_MCP_BEARER_ENV}"`,
          "-c",
          `mcp_servers.${APP_MCP_SERVER_NAME}.required=true`,
          "-c",
          `mcp_servers.${APP_MCP_SERVER_NAME}.enabled=true`,
          "resume",
          input.conversation.sessionId,
          input.prompt,
        ]
      : [
          "exec",
          ...CODEX_EXEC_OPTIONS,
          "-c",
          `mcp_servers.${APP_MCP_SERVER_NAME}.url="${input.mcpURL}"`,
          "-c",
          `mcp_servers.${APP_MCP_SERVER_NAME}.bearer_token_env_var="${APP_MCP_BEARER_ENV}"`,
          "-c",
          `mcp_servers.${APP_MCP_SERVER_NAME}.required=true`,
          "-c",
          `mcp_servers.${APP_MCP_SERVER_NAME}.enabled=true`,
          "--",
          input.prompt,
        ];

    return {
      executable: this.resolveExecutable(),
      args,
      cwd: input.configDir,
    };
  }

  createEventParser(): AgentProviderEventParser {
    return new CodexEventParser();
  }

  formatExitError(exitCode: number, stderrSummary?: string): string {
    return stderrSummary?.trim() || `codex exited with code ${exitCode}`;
  }

  shouldClearConversation(errorText: string): boolean {
    return shouldClearConversation(errorText);
  }

  private resolveExecutable(): string {
    const overridePath = process.env[APP_CODEX_PATH_ENV]?.trim();
    if (overridePath) {
      return resolveAgentExecutable(overridePath) || overridePath;
    }

    return resolveCodexExecutablePath() || "codex";
  }
}
