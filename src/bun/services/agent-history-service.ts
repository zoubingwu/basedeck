import {
  type Dirent,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { asRecord, asString } from "../../shared/coercion";
import {
  type AgentConversationSnapshot,
  type AgentConversationSnapshotItem,
  type AgentConversationSnapshotMCPToolCall,
  type AgentConversationSnapshotMessage,
  type AgentConversationSnapshotSQLToolCall,
  type AgentProvider,
  type AgentSQLClassification,
  CONFIG_DIR_NAME,
  type ConnectionProfile,
  MCP_TOOL_NAMES,
  normalizeMCPToolName,
  type SQLResult,
} from "../../shared/contracts";
import { readStringOption } from "../utils/connector-options";

const MAX_SESSION_FILES_PER_PROVIDER = 40;

type SessionFile = {
  path: string;
  mtimeMs: number;
};

type AgentHistoryServiceOptions = {
  homeDir?: string;
};

type SQLHistoryOutcome = {
  classification?: AgentSQLClassification;
  result?: SQLResult;
  error?: string;
};

function parseJSONLine(line: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(line));
  } catch {
    return null;
  }
}

function parseJSONValue(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function toTimestamp(value: unknown, fallback: number): number {
  const parsed = Date.parse(asString(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function encodeClaudeProjectDir(path: string): string {
  return path.replaceAll("/", "-").replaceAll(".", "");
}

function readCodexAdjacentEventType(
  record: Record<string, unknown> | null,
): string {
  if (!record) {
    return "";
  }

  const recordType = asString(record.type);
  if (recordType === "turn_context") {
    return "turn_context";
  }

  if (recordType !== "event_msg") {
    return "";
  }

  return asString(asRecord(record.payload)?.type);
}

function extractVisibleUserMessage(
  text: string,
  nextRecord: Record<string, unknown> | null,
): string {
  const trimmed = text.trim();
  if (!trimmed) {
    return "";
  }

  const marker = "User request:";
  const index = trimmed.lastIndexOf(marker);
  if (index < 0) {
    const adjacentEventType = readCodexAdjacentEventType(nextRecord);
    if (
      adjacentEventType === "turn_context" ||
      adjacentEventType === "turn_aborted"
    ) {
      return "";
    }

    return trimmed;
  }

  const extracted = trimmed.slice(index + marker.length).trim();
  return extracted || trimmed;
}

function describeConnection(
  activeConnection: ConnectionProfile | null,
): string {
  if (!activeConnection) {
    return "none";
  }

  const host = readStringOption(activeConnection.options, "host");
  const port = readStringOption(activeConnection.options, "port");
  const user = readStringOption(activeConnection.options, "user");
  const dbName = readStringOption(activeConnection.options, "dbName");
  const filePath = readStringOption(activeConnection.options, "filePath");
  const projectId = readStringOption(activeConnection.options, "projectId");

  if (host || port) {
    return `${activeConnection.kind} ${user}@${host}:${port}/${dbName}`;
  }

  if (filePath) {
    return `${activeConnection.kind} file=${filePath}`;
  }

  if (projectId) {
    return `${activeConnection.kind} project=${projectId}`;
  }

  return activeConnection.kind;
}

function describeConnectionId(
  activeConnection: ConnectionProfile | null,
): string {
  return activeConnection?.id?.trim() || "";
}

function matchesConnectionSummary(
  rawText: string,
  connectionSummary: string,
): boolean {
  return rawText.includes(`- Connection: ${connectionSummary}`);
}

function readPromptContextValue(rawText: string, label: string): string {
  const prefix = `- ${label}: `;
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length).trim();
    }
  }

  return "";
}

function matchesConnectionContext(
  rawText: string,
  connectionId: string,
  connectionSummary: string,
): boolean {
  const recordedConnectionId = readPromptContextValue(rawText, "Connection ID");
  if (recordedConnectionId) {
    if (connectionId) {
      return recordedConnectionId === connectionId;
    }

    return matchesConnectionSummary(rawText, connectionSummary);
  }

  return matchesConnectionSummary(rawText, connectionSummary);
}

function pickNewestFiles(files: SessionFile[]): SessionFile[] {
  return files
    .sort((left, right) => right.mtimeMs - left.mtimeMs)
    .slice(0, MAX_SESSION_FILES_PER_PROVIDER);
}

function collectFilesRecursively(
  root: string,
  predicate: (entry: Dirent) => boolean,
): SessionFile[] {
  if (!existsSync(root)) {
    return [];
  }

  const files: SessionFile[] = [];
  const stack = [root];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }

    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const nextPath = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(nextPath);
        continue;
      }

      if (!entry.isFile() || !predicate(entry)) {
        continue;
      }

      files.push({
        path: nextPath,
        mtimeMs: statSync(nextPath).mtimeMs,
      });
    }
  }

  return files;
}

function parseToolInput(input: unknown): Record<string, unknown> | undefined {
  const parsed = parseJSONValue(input);
  return asRecord(parsed) || undefined;
}

function readTextFromUnknown(input: unknown): string {
  if (typeof input === "string") {
    return input.trim();
  }

  if (Array.isArray(input)) {
    const parts = input
      .map((entry) => {
        if (typeof entry === "string") {
          return entry.trim();
        }

        const record = asRecord(entry);
        if (!record) {
          return "";
        }

        return (
          asString(record.text) ||
          asString(record.content) ||
          asString(record.message)
        ).trim();
      })
      .filter(Boolean);

    if (parts.length > 0) {
      return parts.join("\n").trim();
    }

    try {
      return JSON.stringify(input);
    } catch {
      return "";
    }
  }

  const record = asRecord(input);
  if (!record) {
    return "";
  }

  const stdout = asString(record.stdout);
  if (stdout) {
    return stdout.trim();
  }

  const message = asString(record.message);
  if (message) {
    return message.trim();
  }

  const content = readTextFromUnknown(record.content);
  if (content) {
    return content;
  }

  const file = asRecord(record.file);
  const fileContent = asString(file?.content);
  if (fileContent) {
    return fileContent.trim();
  }

  try {
    return JSON.stringify(record);
  } catch {
    return "";
  }
}

function extractSQLHistoryOutcome(input: unknown): SQLHistoryOutcome {
  const parsed = parseJSONValue(input);
  const record = asRecord(parsed);
  if (record) {
    const structured =
      asRecord(record.structured_content) ||
      asRecord(record.structuredContent) ||
      (Object.prototype.hasOwnProperty.call(record, "classification") ||
      Object.prototype.hasOwnProperty.call(record, "result")
        ? record
        : null);
    if (structured) {
      const classification = asString(structured.classification);
      const result = asRecord(structured.result);
      return {
        classification:
          classification === "read" || classification === "write"
            ? classification
            : undefined,
        result: result ? (result as SQLResult) : undefined,
      };
    }
  }

  const text = readTextFromUnknown(parsed);
  if (!text) {
    return {};
  }

  try {
    const textRecord = asRecord(JSON.parse(text));
    const classification = asString(textRecord?.classification);
    const result = asRecord(textRecord?.result);
    if (!textRecord) {
      return {
        error: text,
      };
    }

    return {
      classification:
        classification === "read" || classification === "write"
          ? classification
          : undefined,
      result: result ? (result as SQLResult) : undefined,
      error:
        !result && classification !== "read" && classification !== "write"
          ? text
          : undefined,
    };
  } catch {
    return {
      error: text,
    };
  }
}

function readCodexMessageText(
  payload: Record<string, unknown>,
  nextRecord: Record<string, unknown> | null,
): {
  kind: AgentConversationSnapshotMessage["kind"];
  content: string;
  rawText: string;
} | null {
  if (asString(payload.type) !== "message") {
    return null;
  }

  const role = asString(payload.role);
  if (role !== "user" && role !== "assistant") {
    return null;
  }

  const content = Array.isArray(payload.content) ? payload.content : [];
  const textParts: string[] = [];

  for (const entry of content) {
    const block = asRecord(entry);
    if (!block) {
      continue;
    }

    const blockType = asString(block.type);
    if (role === "user" && blockType !== "input_text") {
      continue;
    }
    if (role === "assistant" && blockType !== "output_text") {
      continue;
    }

    const text = asString(block.text);
    if (text) {
      textParts.push(text);
    }
  }

  if (textParts.length === 0) {
    return null;
  }

  const rawText = textParts.join("\n\n");
  const contentText =
    role === "user"
      ? extractVisibleUserMessage(rawText, nextRecord)
      : rawText.trim();
  if (!contentText) {
    return null;
  }

  return {
    kind: role,
    content: contentText,
    rawText,
  };
}

function readClaudeAssistantTextBlocks(
  payload: Record<string, unknown>,
): string {
  const message = asRecord(payload.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  const textParts: string[] = [];

  for (const entry of content) {
    const block = asRecord(entry);
    if (!block || asString(block.type) !== "text") {
      continue;
    }

    const text = asString(block.text);
    if (text) {
      textParts.push(text);
    }
  }

  return textParts.join("\n\n").trim();
}

function normalizeCodexToolFailureMessage(
  errorText: string,
  fallback?: string,
): string {
  const trimmed = errorText.trim();
  if (/^user cancelled MCP tool call$/i.test(trimmed)) {
    return fallback?.trim() || "MCP tool call failed.";
  }

  return trimmed || fallback?.trim() || "MCP tool call failed.";
}

function asObjectRecord(input: unknown): Record<string, unknown> | null {
  if (Array.isArray(input)) {
    return null;
  }

  return asRecord(input);
}

function hasStructuredCodexToolOutput(input: unknown): boolean {
  const parsed = parseJSONValue(input);
  if (asObjectRecord(parsed)) {
    return true;
  }

  const text = readTextFromUnknown(parsed);
  if (!text) {
    return false;
  }

  return Boolean(asObjectRecord(parseJSONValue(text)));
}

function normalizeCodexItems(
  items: AgentConversationSnapshotItem[],
): AgentConversationSnapshotItem[] {
  return items.map((item) => {
    if (item.kind === "sql-tool-call" && item.status === "running") {
      return {
        ...item,
        status: "failed",
        completedAt: item.startedAt,
        error: item.error || "Tool execution did not complete.",
      };
    }

    if (item.kind === "mcp-tool-call" && item.status === "running") {
      return {
        ...item,
        status: "failed",
        completedAt: item.startedAt,
        error: item.error || "Tool execution did not complete.",
      };
    }

    return item;
  });
}

export class AgentHistoryService {
  private readonly homeDir: string;
  private readonly allowedConfigDirs: string[];
  private readonly allowedConfigDirSet: Set<string>;
  private readonly codexSessionsDir: string;
  private readonly claudeProjectsDir: string;

  constructor(options: AgentHistoryServiceOptions = {}) {
    this.homeDir = options.homeDir || homedir();
    this.allowedConfigDirs = [join(this.homeDir, CONFIG_DIR_NAME)];
    this.allowedConfigDirSet = new Set(this.allowedConfigDirs);
    this.codexSessionsDir = join(this.homeDir, ".codex", "sessions");
    this.claudeProjectsDir = join(this.homeDir, ".claude", "projects");
  }

  getLatestConversationSnapshot(
    provider: AgentProvider,
    activeConnection: ConnectionProfile | null,
  ): AgentConversationSnapshot | null {
    const connectionId = describeConnectionId(activeConnection);
    const connectionSummary = describeConnection(activeConnection);
    if (connectionSummary === "none") {
      return null;
    }

    if (provider === "codex") {
      return this.getLatestCodexConversationSnapshot(
        connectionId,
        connectionSummary,
      );
    }

    return this.getLatestClaudeConversationSnapshot(
      connectionId,
      connectionSummary,
    );
  }

  private getLatestCodexConversationSnapshot(
    connectionId: string,
    connectionSummary: string,
  ): AgentConversationSnapshot | null {
    const candidates = pickNewestFiles(
      collectFilesRecursively(
        this.codexSessionsDir,
        (entry) =>
          entry.name.startsWith("rollout-") && entry.name.endsWith(".jsonl"),
      ),
    );

    for (const candidate of candidates) {
      const snapshot = this.readCodexSnapshot(
        candidate.path,
        connectionId,
        connectionSummary,
      );
      if (snapshot) {
        return snapshot;
      }
    }

    return null;
  }

  private getLatestClaudeConversationSnapshot(
    connectionId: string,
    connectionSummary: string,
  ): AgentConversationSnapshot | null {
    const files: SessionFile[] = [];

    for (const configDir of this.allowedConfigDirs) {
      const projectDir = join(
        this.claudeProjectsDir,
        encodeClaudeProjectDir(configDir),
      );
      if (!existsSync(projectDir)) {
        continue;
      }

      for (const entry of readdirSync(projectDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) {
          continue;
        }

        const filePath = join(projectDir, entry.name);
        files.push({
          path: filePath,
          mtimeMs: statSync(filePath).mtimeMs,
        });
      }
    }

    for (const candidate of pickNewestFiles(files)) {
      const snapshot = this.readClaudeSnapshot(
        candidate.path,
        connectionId,
        connectionSummary,
      );
      if (snapshot) {
        return snapshot;
      }
    }

    return null;
  }

  private readCodexSnapshot(
    filePath: string,
    connectionId: string,
    connectionSummary: string,
  ): AgentConversationSnapshot | null {
    const lines = readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
    if (lines.length === 0) {
      return null;
    }

    const records = lines.map((line) => parseJSONLine(line));

    const metadata = records[0];
    const payload = asRecord(metadata?.payload);
    const cwd = asString(payload?.cwd);
    if (
      asString(metadata?.type) !== "session_meta" ||
      !payload ||
      !this.allowedConfigDirSet.has(cwd)
    ) {
      return null;
    }

    const sessionId = asString(payload.id) || basename(filePath, ".jsonl");
    const items: AgentConversationSnapshotItem[] = [];
    const toolItemIndexByCallId = new Map<string, number>();
    let matchedConnection = false;

    for (const [index, record] of records.entries()) {
      const recordType = asString(record?.type);
      if (recordType !== "response_item" && recordType !== "event_msg") {
        continue;
      }

      const entryPayload = asRecord(record?.payload);
      if (!entryPayload) {
        continue;
      }

      const createdAt = toTimestamp(record?.timestamp, index);
      const nextRecord = index + 1 < records.length ? records[index + 1] : null;
      const message = readCodexMessageText(entryPayload, nextRecord);
      if (message) {
        const matchesConnection =
          message.kind === "user" &&
          matchesConnectionContext(
            message.rawText,
            connectionId,
            connectionSummary,
          );
        if (matchesConnection) {
          matchedConnection = true;
        }
        if (!matchedConnection) {
          continue;
        }

        items.push({
          id: asString(entryPayload.id) || `${message.kind}:${index}`,
          kind: message.kind,
          content: message.content,
          createdAt,
        });
        continue;
      }

      if (recordType === "event_msg") {
        if (!matchedConnection) {
          continue;
        }

        const eventType = asString(entryPayload.type);
        if (eventType !== "item.started" && eventType !== "item.completed") {
          continue;
        }

        const toolItem = asRecord(entryPayload.item);
        if (!toolItem || asString(toolItem.type) !== "mcp_tool_call") {
          continue;
        }

        const itemId = asString(toolItem.id);
        const toolName = normalizeMCPToolName(asString(toolItem.tool));
        const input = asRecord(toolItem.arguments) || undefined;
        if (!itemId || !toolName) {
          continue;
        }

        if (eventType === "item.started") {
          if (toolItemIndexByCallId.has(itemId)) {
            continue;
          }

          if (toolName === MCP_TOOL_NAMES.sqlExecute) {
            const sql = asString(input?.query);
            if (!sql) {
              continue;
            }

            items.push({
              id: itemId,
              kind: "sql-tool-call",
              itemId,
              toolName,
              sql,
              description: asString(input?.description) || undefined,
              scope:
                asString(input?.namespace) ||
                asString(input?.database) ||
                asString(input?.schema) ||
                undefined,
              status: "running",
              startedAt: createdAt,
            });
          } else {
            items.push({
              id: itemId,
              kind: "mcp-tool-call",
              itemId,
              toolName,
              input,
              status: "running",
              startedAt: createdAt,
            });
          }

          toolItemIndexByCallId.set(itemId, items.length - 1);
          continue;
        }

        const itemIndex = toolItemIndexByCallId.get(itemId);
        if (itemIndex === undefined) {
          continue;
        }

        const status =
          asString(toolItem.status) === "completed" ? "completed" : "failed";
        const result = toolItem.result;
        const toolErrorMessage = asString(asRecord(toolItem.error)?.message);
        const item = items[itemIndex];

        if (item?.kind === "sql-tool-call") {
          const outcome = extractSQLHistoryOutcome(result);
          items[itemIndex] = {
            ...item,
            status,
            completedAt: createdAt,
            classification: outcome.classification || item.classification,
            result: outcome.result,
            error:
              status === "failed"
                ? normalizeCodexToolFailureMessage(
                    toolErrorMessage,
                    outcome.error,
                  )
                : undefined,
          };
          continue;
        }

        if (item?.kind !== "mcp-tool-call") {
          continue;
        }

        const outputText = readTextFromUnknown(result);
        items[itemIndex] = {
          ...item,
          status,
          completedAt: createdAt,
          outputText: outputText || item.outputText,
          error:
            status === "failed"
              ? normalizeCodexToolFailureMessage(toolErrorMessage, outputText)
              : undefined,
        };
        continue;
      }

      if (!matchedConnection) {
        continue;
      }

      if (asString(entryPayload.type) === "function_call") {
        const callId = asString(entryPayload.call_id);
        const toolName = normalizeMCPToolName(asString(entryPayload.name));
        if (!callId || !toolName) {
          continue;
        }

        const input = parseToolInput(entryPayload.arguments);
        if (toolName === MCP_TOOL_NAMES.sqlExecute) {
          const sql = asString(input?.query);
          if (!sql) {
            continue;
          }

          items.push({
            id: callId,
            kind: "sql-tool-call",
            itemId: callId,
            toolName,
            sql,
            description: asString(input?.description) || undefined,
            scope:
              asString(input?.namespace) ||
              asString(input?.database) ||
              asString(input?.schema) ||
              undefined,
            status: "running",
            startedAt: createdAt,
          });
        } else {
          items.push({
            id: callId,
            kind: "mcp-tool-call",
            itemId: callId,
            toolName,
            input,
            status: "running",
            startedAt: createdAt,
          });
        }

        toolItemIndexByCallId.set(callId, items.length - 1);
        continue;
      }

      if (asString(entryPayload.type) !== "function_call_output") {
        continue;
      }

      const callId = asString(entryPayload.call_id);
      const itemIndex = callId ? toolItemIndexByCallId.get(callId) : undefined;
      if (itemIndex === undefined) {
        continue;
      }

      const item = items[itemIndex];
      if (item?.kind === "sql-tool-call") {
        const outcome = extractSQLHistoryOutcome(entryPayload.output);
        const fallbackError = readTextFromUnknown(
          parseJSONValue(entryPayload.output),
        );
        const status =
          !outcome.error && (outcome.result || outcome.classification)
            ? "completed"
            : "failed";
        items[itemIndex] = {
          ...item,
          status,
          completedAt: createdAt,
          classification: outcome.classification || item.classification,
          result: outcome.result,
          error:
            status === "failed"
              ? normalizeCodexToolFailureMessage(
                  outcome.error || "",
                  "Tool execution failed.",
                )
              : undefined,
        };
        continue;
      }

      if (item?.kind !== "mcp-tool-call") {
        continue;
      }

      const parsedOutput = parseJSONValue(entryPayload.output);
      const outputText = readTextFromUnknown(parsedOutput);
      const nextStatus = hasStructuredCodexToolOutput(entryPayload.output)
        ? "completed"
        : "failed";
      items[itemIndex] = {
        ...item,
        status: nextStatus,
        completedAt: createdAt,
        outputText: outputText || item.outputText,
        error:
          nextStatus === "failed"
            ? normalizeCodexToolFailureMessage(
                outputText || item.error || "",
                "MCP tool call failed.",
              )
            : undefined,
      };
    }

    const normalizedItems = normalizeCodexItems(items);
    if (!matchedConnection || normalizedItems.length === 0) {
      return null;
    }

    return {
      conversation: {
        provider: "codex",
        sessionId,
      },
      items: normalizedItems,
    };
  }

  private readClaudeSnapshot(
    filePath: string,
    connectionId: string,
    connectionSummary: string,
  ): AgentConversationSnapshot | null {
    const lines = readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
    if (lines.length === 0) {
      return null;
    }

    const items: AgentConversationSnapshotItem[] = [];
    const toolItemIndexByItemId = new Map<string, number>();
    let matchedAllowedCwd = false;
    let matchedConnection = false;

    for (const [index, line] of lines.entries()) {
      const payload = parseJSONLine(line);
      if (!payload) {
        continue;
      }

      const cwd = asString(payload.cwd);
      if (cwd && this.allowedConfigDirSet.has(cwd)) {
        matchedAllowedCwd = true;
      }

      const createdAt = toTimestamp(payload.timestamp, index);
      const type = asString(payload.type);
      if (type === "user") {
        const message = asRecord(payload.message);
        const content = message?.content;
        if (typeof content === "string") {
          const text = extractVisibleUserMessage(content, null);
          if (!text) {
            continue;
          }

          if (
            matchesConnectionContext(content, connectionId, connectionSummary)
          ) {
            matchedConnection = true;
          }

          items.push({
            id: asString(payload.uuid) || `user:${index}`,
            kind: "user",
            content: text,
            createdAt,
          });
          continue;
        }

        const blocks = Array.isArray(content) ? content : [];
        for (const blockEntry of blocks) {
          const block = asRecord(blockEntry);
          if (!block) {
            continue;
          }

          if (asString(block.type) !== "tool_result") {
            continue;
          }

          const itemId =
            asString(block.tool_use_id) || asString(block.toolUseId);
          const itemIndex = itemId
            ? toolItemIndexByItemId.get(itemId)
            : undefined;
          if (itemIndex === undefined) {
            continue;
          }

          const resultSource =
            payload.tool_use_result ?? payload.toolUseResult ?? block.content;
          const entry = items[itemIndex];
          if (entry?.kind === "sql-tool-call") {
            const outcome = extractSQLHistoryOutcome(resultSource);
            const failed = block.is_error === true || block.isError === true;
            items[itemIndex] = {
              ...entry,
              status: failed ? "failed" : "completed",
              completedAt: createdAt,
              classification: outcome.classification || entry.classification,
              result: outcome.result,
              error: failed
                ? outcome.error ||
                  readTextFromUnknown(resultSource) ||
                  "Tool execution failed."
                : outcome.error,
            };
            continue;
          }

          if (entry?.kind !== "mcp-tool-call") {
            continue;
          }

          const outputText = readTextFromUnknown(resultSource);
          const failed = block.is_error === true || block.isError === true;
          items[itemIndex] = {
            ...entry,
            status: failed ? "failed" : "completed",
            completedAt: createdAt,
            outputText: outputText || entry.outputText,
            error: failed
              ? outputText || entry.error || "Tool execution failed."
              : undefined,
          };
        }
        continue;
      }

      if (type !== "assistant") {
        continue;
      }

      const text = readClaudeAssistantTextBlocks(payload);
      if (text) {
        const message = asRecord(payload.message);
        items.push({
          id:
            asString(payload.uuid) ||
            asString(message?.id) ||
            `assistant:${index}`,
          kind: "assistant",
          content: text,
          createdAt,
        });
      }

      const message = asRecord(payload.message);
      const content = Array.isArray(message?.content) ? message.content : [];
      for (const [blockIndex, blockEntry] of content.entries()) {
        const block = asRecord(blockEntry);
        if (!block || asString(block.type) !== "tool_use") {
          continue;
        }

        const itemId =
          asString(block.id) ||
          asString(message?.id) ||
          `${index}:${blockIndex}`;
        const toolName = normalizeMCPToolName(asString(block.name));
        if (!itemId || !toolName) {
          continue;
        }

        const input = asRecord(block.input) || undefined;
        if (toolName === MCP_TOOL_NAMES.sqlExecute) {
          const sql = asString(input?.query);
          if (!sql) {
            continue;
          }

          items.push({
            id: itemId,
            kind: "sql-tool-call",
            itemId,
            toolName,
            sql,
            description: asString(input?.description) || undefined,
            scope:
              asString(input?.namespace) ||
              asString(input?.database) ||
              asString(input?.schema) ||
              undefined,
            status: "running",
            startedAt: createdAt,
          });
        } else {
          items.push({
            id: itemId,
            kind: "mcp-tool-call",
            itemId,
            toolName,
            input,
            status: "running",
            startedAt: createdAt,
          });
        }

        toolItemIndexByItemId.set(itemId, items.length - 1);
      }
    }

    if (!matchedAllowedCwd || !matchedConnection || items.length === 0) {
      return null;
    }

    return {
      conversation: {
        provider: "claude",
        sessionId: basename(filePath, ".jsonl"),
      },
      items,
    };
  }
}
