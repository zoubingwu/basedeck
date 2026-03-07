import type { AgentSQLClassification, SQLResult } from "@shared/contracts";

type RecordValue = Record<string, unknown>;

type SQLToolCallUpdate = {
  itemId: string;
  sql: string;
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

function readContentText(result: RecordValue | null): string {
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

function extractStructuredResult(result: RecordValue | null): {
  classification?: AgentSQLClassification;
  result?: SQLResult;
  error?: string;
} {
  if (!result) {
    return {};
  }

  const structured = asRecord(result.structured_content);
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

  const text = readContentText(result);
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

function findScope(argumentsRecord: RecordValue | null): string | undefined {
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

export function stripAnsi(input: string): string {
  return input.replace(/\u001b\[[0-9;]*m/g, "").replace(/\r/g, "");
}

export function extractThreadId(parsed: unknown): string {
  const payload = asRecord(parsed);
  if (!payload || payload.type !== "thread.started") {
    return "";
  }

  return asString(payload.thread_id);
}

export function extractAssistantMessage(parsed: unknown): {
  itemId: string;
  content: string;
} | null {
  const payload = asRecord(parsed);
  if (!payload || payload.type !== "item.completed") {
    return null;
  }

  const item = asRecord(payload.item);
  if (!item || item.type !== "agent_message") {
    return null;
  }

  const content = asString(item.text);
  const itemId = asString(item.id);

  if (!content || !itemId) {
    return null;
  }

  return {
    itemId,
    content,
  };
}

export function extractUserFacingError(raw: string, parsed: unknown): string {
  const payload = asRecord(parsed);
  const errorNode = payload ? asRecord(payload.error) : null;
  if (errorNode) {
    const message = asString(errorNode.message);
    if (message) {
      return stripAnsi(message);
    }
  }

  const directMessage = payload ? asString(payload.message) : "";
  if (directMessage) {
    return stripAnsi(directMessage);
  }

  const clean = stripAnsi(raw).trim();
  if (!clean) {
    return "";
  }

  if (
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
  parsed: unknown,
): SQLToolCallUpdate | null {
  const payload = asRecord(parsed);
  if (!payload) {
    return null;
  }

  const payloadType = asString(payload.type);
  if (payloadType !== "item.started" && payloadType !== "item.completed") {
    return null;
  }

  const item = asRecord(payload.item);
  if (!item || item.type !== "mcp_tool_call") {
    return null;
  }

  if (asString(item.tool) !== "velodeck_sql_execute") {
    return null;
  }

  const itemId = asString(item.id);
  const args = asRecord(item.arguments);
  const sql = asString(args?.query);
  if (!itemId || !sql) {
    return null;
  }

  if (payloadType === "item.started") {
    return {
      itemId,
      sql,
      scope: findScope(args),
      classification: inferSQLClassification(sql),
      status: "running",
    };
  }

  const resultNode = asRecord(item.result);
  const outcome = extractStructuredResult(resultNode);
  const itemError = asRecord(item.error);
  const errorMessage =
    asString(itemError?.message) ||
    outcome.error ||
    readContentText(resultNode);
  const itemStatus = asString(item.status);

  return {
    itemId,
    sql,
    scope: findScope(args),
    classification: outcome.classification || inferSQLClassification(sql),
    status: itemStatus === "completed" ? "completed" : "failed",
    result: outcome.result,
    error: itemStatus === "completed" ? undefined : errorMessage,
  };
}
