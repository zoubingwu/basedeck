import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  AgentRunEvent,
  AgentRunEventSource,
  AgentToolOutput,
} from "../../../shared/contracts";
import {
  formatClaudeMCPToolName,
  normalizeAgentToolName,
} from "../../../shared/contracts";
import {
  VELODECK_MCP_BEARER_ENV,
  VELODECK_MCP_SERVER_NAME,
} from "../agent-mcp-service";
import { MCP_TOOL_NAMES } from "../agent-mcp-tooling";
import type {
  AgentProviderAdapter,
  AgentProviderEventParser,
  AgentProviderLaunchSpec,
  AgentProviderRunInput,
} from "../agent-provider-adapter";

type RecordValue = Record<string, unknown>;

function asRecord(input: unknown): RecordValue | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  return input as RecordValue;
}

function asString(input: unknown): string {
  return typeof input === "string" ? input.trim() : "";
}

function clipText(input: string, limit = 4000): string {
  if (input.length <= limit) {
    return input;
  }

  return `${input.slice(0, limit)}...<truncated>`;
}

function sanitizeToolText(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/^<tool_use_error>([\s\S]*)<\/tool_use_error>$/i);
  return match ? match[1].trim() : trimmed;
}

function readTextFromUnknown(input: unknown): string {
  if (typeof input === "string") {
    return sanitizeToolText(input);
  }

  if (Array.isArray(input)) {
    const parts = input
      .map((entry) => {
        if (typeof entry === "string") {
          return sanitizeToolText(entry);
        }

        const record = asRecord(entry);
        if (!record) {
          return "";
        }

        const text = asString(record.text) || asString(record.content);
        return sanitizeToolText(text);
      })
      .filter(Boolean);

    return parts.join("\n").trim();
  }

  const record = asRecord(input);
  if (!record) {
    return "";
  }

  const stdout = asString(record.stdout);
  if (stdout) {
    return sanitizeToolText(stdout);
  }

  const message = asString(record.message);
  if (message) {
    return sanitizeToolText(message);
  }

  const content = record.content;
  const text = readTextFromUnknown(content);
  if (text) {
    return text;
  }

  const file = asRecord(record.file);
  const fileContent = asString(file?.content);
  if (fileContent) {
    return fileContent;
  }

  return clipText(JSON.stringify(record));
}

function looksStructuredToolOutput(input: unknown): input is RecordValue {
  const record = asRecord(input);
  if (!record) {
    return false;
  }

  return (
    Boolean(asRecord(record.structured_content)) ||
    Boolean(asRecord(record.structuredContent)) ||
    Object.prototype.hasOwnProperty.call(record, "classification") ||
    Object.prototype.hasOwnProperty.call(record, "result")
  );
}

function normalizeClaudeToolOutput(
  input: unknown,
): AgentToolOutput | undefined {
  if (input === undefined || input === null) {
    return undefined;
  }

  const record = asRecord(input);
  if (record) {
    const structuredContent =
      asRecord(record.structured_content) ||
      asRecord(record.structuredContent) ||
      (looksStructuredToolOutput(record) ? record : undefined);
    const contentText = readTextFromUnknown(input);

    if (!structuredContent && !contentText) {
      return undefined;
    }

    return {
      structuredContent,
      contentText: contentText || undefined,
    };
  }

  const contentText = readTextFromUnknown(input);
  if (!contentText) {
    return undefined;
  }

  return {
    contentText,
  };
}

function extractTopLevelToolResult(payload: RecordValue): unknown {
  return payload.tool_use_result ?? payload.toolUseResult;
}

function selectToolResultSource(
  payload: RecordValue,
  block: RecordValue,
): unknown {
  const topLevel = extractTopLevelToolResult(payload);
  if (looksStructuredToolOutput(topLevel)) {
    return topLevel;
  }

  if (topLevel !== undefined && topLevel !== null) {
    const text = readTextFromUnknown(topLevel);
    if (text) {
      return topLevel;
    }
  }

  return block.content;
}

function signatureForOutput(
  itemId: string,
  status: "completed" | "failed",
  output?: AgentToolOutput,
  error?: string,
): string {
  return JSON.stringify({
    itemId,
    status,
    output,
    error,
  });
}

function shouldClearConversation(errorText: string): boolean {
  return (
    /resume|session|conversation/i.test(errorText) &&
    /not found|unknown|invalid|no such/i.test(errorText)
  );
}

function getAllowedMCPTools(): string[] {
  return Object.values(MCP_TOOL_NAMES).map((toolName) =>
    formatClaudeMCPToolName(VELODECK_MCP_SERVER_NAME, toolName),
  );
}

class ClaudeEventParser implements AgentProviderEventParser {
  private lastConversationId = "";
  private readonly seenToolStartIds = new Set<string>();
  private readonly seenToolCompletionSignatures = new Set<string>();
  private readonly toolMetaById = new Map<
    string,
    {
      toolName: string;
      input?: Record<string, unknown>;
    }
  >();
  private pendingMessageId = "";
  private pendingMessageText = "";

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

      const text = line.trim();
      if (!text) {
        return [];
      }

      return [
        {
          kind: "log",
          level: "error",
          text,
          userFacing: true,
        },
      ];
    }

    const payloadType = asString(parsed.type);
    if (payloadType === "system") {
      return this.handleSystemEvent(parsed);
    }

    if (payloadType === "assistant") {
      return this.handleAssistantEvent(parsed);
    }

    if (payloadType === "user") {
      return this.handleUserEvent(parsed);
    }

    if (payloadType === "result") {
      return this.handleResultEvent(parsed);
    }

    return [];
  }

  flush(): AgentRunEvent[] {
    return this.flushPendingAssistantMessage();
  }

  private handleSystemEvent(payload: RecordValue): AgentRunEvent[] {
    const subtype = asString(payload.subtype);
    if (subtype !== "init") {
      return [];
    }

    const sessionId =
      asString(payload.session_id) || asString(payload.sessionId);
    if (!sessionId || sessionId === this.lastConversationId) {
      return [];
    }

    this.lastConversationId = sessionId;
    return [
      {
        kind: "conversation.started",
        conversation: {
          provider: "claude",
          sessionId,
        },
      },
    ];
  }

  private handleAssistantEvent(payload: RecordValue): AgentRunEvent[] {
    const message = asRecord(payload.message);
    if (!message) {
      return [];
    }

    const messageId = asString(message.id) || asString(payload.uuid);
    if (!messageId) {
      return [];
    }

    const content = Array.isArray(message.content) ? message.content : [];
    const toolEvents: AgentRunEvent[] = [];
    const textParts: string[] = [];
    let shouldFlushCurrentMessage = false;

    for (const [index, entry] of content.entries()) {
      const block = asRecord(entry);
      if (!block) {
        continue;
      }

      const blockType = asString(block.type);
      if (blockType === "tool_use") {
        const itemId = asString(block.id) || `${messageId}:${index}`;
        const toolName = normalizeAgentToolName(asString(block.name));
        if (!itemId || !toolName || this.seenToolStartIds.has(itemId)) {
          continue;
        }

        const input = asRecord(block.input) || undefined;
        this.seenToolStartIds.add(itemId);
        this.toolMetaById.set(itemId, {
          toolName,
          input,
        });
        toolEvents.push({
          kind: "tool.started",
          itemId,
          toolName,
          input,
        });
        shouldFlushCurrentMessage = true;
        continue;
      }

      if (blockType === "text") {
        const text = asString(block.text);
        if (text) {
          textParts.push(text);
        }
      }
    }

    const events: AgentRunEvent[] = [];
    if (textParts.length > 0) {
      const text = textParts.join("\n\n").trim();
      events.push(
        ...this.queueAssistantMessage(
          messageId,
          text,
          shouldFlushCurrentMessage,
        ),
      );
    }

    events.push(...toolEvents);
    return events;
  }

  private handleUserEvent(payload: RecordValue): AgentRunEvent[] {
    const message = asRecord(payload.message);
    if (!message) {
      return [];
    }

    const content = Array.isArray(message.content) ? message.content : [];
    const events: AgentRunEvent[] = [];

    for (const entry of content) {
      const block = asRecord(entry);
      if (!block || asString(block.type) !== "tool_result") {
        continue;
      }

      const itemId = asString(block.tool_use_id) || asString(block.toolUseId);
      if (!itemId) {
        continue;
      }

      const meta = this.toolMetaById.get(itemId);
      const status: "completed" | "failed" =
        block.is_error === true || block.isError === true
          ? "failed"
          : "completed";
      const output = normalizeClaudeToolOutput(
        selectToolResultSource(payload, block),
      );
      const error =
        status === "failed"
          ? output?.contentText ||
            readTextFromUnknown(block.content) ||
            "Tool execution failed."
          : undefined;
      const signature = signatureForOutput(itemId, status, output, error);

      if (this.seenToolCompletionSignatures.has(signature)) {
        continue;
      }

      this.seenToolCompletionSignatures.add(signature);
      events.push({
        kind: "tool.completed",
        itemId,
        toolName: meta?.toolName || "",
        status,
        input: meta?.input,
        output,
        error,
      });
    }

    return events;
  }

  private handleResultEvent(payload: RecordValue): AgentRunEvent[] {
    const events = this.flushPendingAssistantMessage();
    const isError = payload.is_error === true || payload.isError === true;
    if (!isError) {
      return events;
    }

    const text = asString(payload.result) || asString(payload.message);
    if (!text) {
      return events;
    }

    return [
      ...events,
      {
        kind: "log",
        level: "error",
        text,
        userFacing: true,
      },
    ];
  }

  private queueAssistantMessage(
    messageId: string,
    text: string,
    flushImmediately: boolean,
  ): AgentRunEvent[] {
    if (!text) {
      return [];
    }

    const events: AgentRunEvent[] = [];
    if (this.pendingMessageId && this.pendingMessageId !== messageId) {
      events.push(...this.flushPendingAssistantMessage());
    }

    this.pendingMessageId = messageId;
    this.pendingMessageText = text;

    if (flushImmediately) {
      events.push(...this.flushPendingAssistantMessage());
    }

    return events;
  }

  private flushPendingAssistantMessage(): AgentRunEvent[] {
    if (!this.pendingMessageId || !this.pendingMessageText) {
      this.pendingMessageId = "";
      this.pendingMessageText = "";
      return [];
    }

    const event: AgentRunEvent = {
      kind: "message.completed",
      itemId: this.pendingMessageId,
      role: "assistant",
      text: this.pendingMessageText,
    };

    this.pendingMessageId = "";
    this.pendingMessageText = "";
    return [event];
  }
}

export class ClaudeProviderAdapter implements AgentProviderAdapter {
  readonly provider = "claude" as const;

  prepareRun(input: AgentProviderRunInput): AgentProviderLaunchSpec {
    const allowedTools = getAllowedMCPTools();
    const args = [
      "-p",
      input.prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--allowedTools",
      allowedTools.join(","),
      "--permission-mode",
      "default",
      "--strict-mcp-config",
      "--mcp-config",
      JSON.stringify({
        mcpServers: {
          [VELODECK_MCP_SERVER_NAME]: {
            type: "http",
            url: input.mcpURL,
            headers: {
              Authorization: `Bearer \${${VELODECK_MCP_BEARER_ENV}}`,
            },
          },
        },
      }),
    ];

    if (input.conversation) {
      args.push("--resume", input.conversation.sessionId);
    }

    return {
      executable: this.resolveExecutable(),
      args,
      cwd: input.configDir,
    };
  }

  createEventParser(): AgentProviderEventParser {
    return new ClaudeEventParser();
  }

  formatExitError(exitCode: number, stderrSummary?: string): string {
    return stderrSummary?.trim() || `claude exited with code ${exitCode}`;
  }

  shouldClearConversation(errorText: string): boolean {
    return shouldClearConversation(errorText);
  }

  private resolveExecutable(): string {
    const overridePath = process.env.VELODECK_CLAUDE_PATH?.trim();
    if (overridePath) {
      return overridePath;
    }

    const detected = Bun.which("claude");
    if (detected) {
      return detected;
    }

    const fallback = join(homedir(), ".local", "bin", "claude");
    if (existsSync(fallback)) {
      return fallback;
    }

    return "claude";
  }
}
