import type {
  AgentConversationHandle,
  AgentRunEvent,
  AgentSQLClassification,
  AgentToolOutput,
  SQLResult,
} from "@shared/contracts";
import { MCP_TOOL_NAMES, normalizeMCPToolName } from "@shared/contracts";

type RecordValue = Record<string, unknown>;

type SQLToolCallUpdate = {
  itemId: string;
  sql: string;
  description?: string;
  scope?: string;
  classification?: AgentSQLClassification;
  status: "running" | "completed" | "failed";
  result?: SQLResult;
  error?: string;
};

function asRecord(input: unknown): RecordValue | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  return input as RecordValue;
}

function asString(input: unknown): string {
  return typeof input === "string" ? input.trim() : "";
}

function extractStructuredResult(output?: AgentToolOutput): {
  classification?: AgentSQLClassification;
  result?: SQLResult;
  error?: string;
} {
  const structured = asRecord(output?.structuredContent);
  if (structured) {
    const classification = asString(structured.classification);
    const sqlResult = asRecord(structured.result);
    return {
      classification:
        classification === "read" || classification === "write"
          ? classification
          : undefined,
      result: sqlResult ? (sqlResult as SQLResult) : undefined,
    };
  }

  const text = output?.contentText?.trim() || "";
  if (!text) {
    return {};
  }

  try {
    const parsed = JSON.parse(text) as {
      classification?: AgentSQLClassification;
      result?: SQLResult;
    };

    return {
      classification: parsed.classification,
      result: parsed.result,
    };
  } catch {
    return {
      error: text,
    };
  }
}

function findScope(
  argumentsRecord?: Record<string, unknown>,
): string | undefined {
  if (!argumentsRecord) {
    return undefined;
  }

  const keys = ["namespace", "database", "schema"];
  for (const key of keys) {
    const value = asString(argumentsRecord[key]);
    if (value) {
      return value;
    }
  }

  return undefined;
}

export function extractConversationHandle(
  event: AgentRunEvent,
): AgentConversationHandle | null {
  if (event.kind !== "conversation.started") {
    return null;
  }

  return event.conversation;
}

export function extractAssistantMessage(event: AgentRunEvent): {
  itemId: string;
  content: string;
} | null {
  if (event.kind !== "message.completed" || event.role !== "assistant") {
    return null;
  }

  if (!event.itemId || !event.text.trim()) {
    return null;
  }

  return {
    itemId: event.itemId,
    content: event.text,
  };
}

export function extractUserFacingLog(event: AgentRunEvent): string {
  if (event.kind !== "log" || !event.userFacing) {
    return "";
  }

  return event.text.trim();
}

export function inferSQLClassification(sql: string): AgentSQLClassification {
  const normalized = sql.trim().toUpperCase();
  const readPrefixes = [
    "SELECT",
    "WITH",
    "SHOW",
    "DESCRIBE",
    "EXPLAIN",
    "PRAGMA",
  ];

  if (readPrefixes.some((prefix) => normalized.startsWith(prefix))) {
    return "read";
  }

  return "write";
}

export function extractSQLToolCallUpdate(
  event: AgentRunEvent,
): SQLToolCallUpdate | null {
  const toolName = normalizeMCPToolName(
    event.kind === "tool.started" || event.kind === "tool.completed"
      ? event.toolName
      : "",
  );
  if (
    (event.kind !== "tool.started" && event.kind !== "tool.completed") ||
    toolName !== MCP_TOOL_NAMES.sqlExecute
  ) {
    return null;
  }

  const sql = asString(event.input?.query);
  if (!event.itemId || !sql) {
    return null;
  }

  if (event.kind === "tool.started") {
    return {
      itemId: event.itemId,
      sql,
      description: asString(event.input?.description) || undefined,
      scope: findScope(event.input),
      classification: inferSQLClassification(sql),
      status: "running",
    };
  }

  const outcome = extractStructuredResult(event.output);

  return {
    itemId: event.itemId,
    sql,
    description: asString(event.input?.description) || undefined,
    scope: findScope(event.input),
    classification: outcome.classification || inferSQLClassification(sql),
    status: event.status,
    result: outcome.result,
    error: event.error || outcome.error,
  };
}
