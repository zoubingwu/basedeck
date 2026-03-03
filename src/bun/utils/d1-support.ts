import { normalizeValue } from "./sql-utils";

export const CLOUDFLARE_API_BASE_URL = "https://api.cloudflare.com/client/v4";
export const ACCOUNT_PAGE_SIZE = 50;
export const DATABASE_PAGE_SIZE = 50;

export type D1ParamValue = string | number | boolean | null;

export interface CloudflareErrorEntry {
  code?: number | string;
  message?: string;
}

export interface CloudflareListResultInfo {
  page?: number;
  total_pages?: number;
}

export interface CloudflareEnvelope<T> {
  success?: boolean;
  errors?: CloudflareErrorEntry[];
  messages?: unknown[];
  result?: T;
  result_info?: CloudflareListResultInfo;
}

export interface CloudflareAccountPayload {
  id?: string;
  name?: string;
}

export interface CloudflareDatabasePayload {
  uuid?: string;
  name?: string;
  version?: string;
}

export interface D1RawStatementMeta {
  changes?: unknown;
  last_row_id?: unknown;
  rows_written?: unknown;
}

export interface D1RawStatementResults {
  columns?: unknown;
  rows?: unknown;
}

export interface D1RawStatement {
  success?: boolean;
  error?: string;
  results?: D1RawStatementResults;
  meta?: D1RawStatementMeta;
}

export interface D1AccountRef {
  accountId: string;
  accountName: string;
}

export interface D1DatabaseRef {
  databaseId: string;
  databaseName: string;
  version: string;
}

export interface D1TargetRef {
  accountId: string;
  databaseId: string;
}

export function quoteSQLiteStringLiteral(input: string): string {
  return `'${input.replace(/'/g, "''")}'`;
}

export function quoteSQLiteIdentifier(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("identifier cannot be empty");
  }

  return `"${trimmed.replace(/"/g, '""')}"`;
}

export function encodeNamespaceName(
  accountId: string,
  databaseId: string,
): string {
  return `${accountId}:${databaseId}`;
}

export function decodeNamespaceName(namespaceName: string): D1TargetRef {
  const parts = namespaceName.split(":");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`invalid namespace '${namespaceName}'`);
  }

  return {
    accountId: parts[0],
    databaseId: parts[1],
  };
}

export function isReadQuery(sql: string): boolean {
  return /^(SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(sql.trim());
}

export function toD1Param(value: unknown): D1ParamValue {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === "string" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }

  if (typeof value === "bigint") {
    const asNumber = Number(value);
    return Number.isSafeInteger(asNumber) ? asNumber : value.toString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return String(value);
}

export function parseCloudflareEnvelope<T>(
  rawBody: string,
): CloudflareEnvelope<T> | null {
  const trimmed = rawBody.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object") {
      return parsed as CloudflareEnvelope<T>;
    }
    return null;
  } catch {
    return null;
  }
}

export function extractCloudflareErrorMessage(
  envelope: Pick<CloudflareEnvelope<unknown>, "errors" | "messages"> | null,
): string {
  const errors = Array.isArray(envelope?.errors) ? envelope.errors : [];
  for (const item of errors) {
    if (!item) {
      continue;
    }

    const message = typeof item.message === "string" ? item.message.trim() : "";
    const code = item.code;
    if (!message) {
      continue;
    }
    if (code === undefined || code === null || code === "") {
      return message;
    }
    return `${message} (code ${String(code)})`;
  }

  const messages = Array.isArray(envelope?.messages) ? envelope.messages : [];
  for (const item of messages) {
    if (typeof item === "string" && item.trim()) {
      return item.trim();
    }
    if (item && typeof item === "object") {
      const message = (item as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) {
        return message.trim();
      }
    }
  }

  return "request failed";
}

export function d1StatementColumns(statement: D1RawStatement): string[] {
  if (!Array.isArray(statement.results?.columns)) {
    return [];
  }

  return statement.results.columns.map((column) => String(column || ""));
}

export function d1StatementRowsAsObjects(
  statement: D1RawStatement,
): Record<string, unknown>[] {
  if (!Array.isArray(statement.results?.rows)) {
    return [];
  }

  const columns = d1StatementColumns(statement);
  return statement.results.rows.map((row) => {
    if (Array.isArray(row)) {
      const out: Record<string, unknown> = {};
      for (let i = 0; i < columns.length; i += 1) {
        out[columns[i]] = normalizeValue(row[i]);
      }
      return out;
    }

    if (!row || typeof row !== "object") {
      return {};
    }

    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
      out[key] = normalizeValue(value);
    }
    return out;
  });
}
