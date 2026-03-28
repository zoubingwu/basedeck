import type {
  ConnectionProfile,
  DataEntityRef,
  EntityDataPage,
  EntityField,
  ExplorerNode,
} from "../../shared/contracts";
import type {
  SQLNamespaceRef,
  SQLTableDataPage,
  SQLTableRef,
  SQLTableSchemaColumn,
} from "./sql-types";

export function normalizeValue(value: unknown): unknown {
  if (Buffer.isBuffer(value)) {
    return value.toString("utf8");
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function normalizeRow(
  row: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = normalizeValue(value);
  }
  return out;
}

export function toNullString(value: unknown): {
  String: string;
  Valid: boolean;
} {
  if (value === null || value === undefined) {
    return { String: "", Valid: false };
  }
  return { String: String(value), Valid: true };
}

export function coerceFiniteNumber(input: unknown): number | null {
  const n = Number(input);
  if (Number.isFinite(n)) {
    return n;
  }
  return null;
}

export function isLikelyReadQuery(
  sql: string,
  extraTokens: string[] = [],
): boolean {
  const firstToken =
    sql
      .trim()
      .match(/^([A-Za-z]+)/)?.[1]
      ?.toUpperCase() || "";
  if (!firstToken) {
    return false;
  }

  const tokens = new Set(["SELECT", "WITH", "EXPLAIN"]);
  for (const token of extraTokens) {
    const normalized = token.trim().toUpperCase();
    if (normalized) {
      tokens.add(normalized);
    }
  }

  return tokens.has(firstToken);
}

export function normalizeLimitOffset(
  limit?: number,
  offset?: number,
  defaultLimit = 100,
): { limit: number; offset: number } {
  return {
    limit: Math.max(1, Math.floor(limit || defaultLimit)),
    offset: Math.max(0, Math.floor(offset || 0)),
  };
}

export function buildSqlNamespaceExplorerNodes(
  namespaces: SQLNamespaceRef[],
  buildNamespaceNodeId: (namespaceName: string) => string,
): ExplorerNode[] {
  return namespaces.map((item) => ({
    nodeId: buildNamespaceNodeId(item.namespaceName),
    parentNodeId: null,
    kind: "namespace",
    label: item.displayName || item.namespaceName,
    expandable: true,
  }));
}

export function buildSqlEntityExplorerNodes(
  tables: SQLTableRef[],
  namespaceName: string,
  parentNodeId: string,
  connectorKind: ConnectionProfile["kind"],
  buildEntityNodeId: (
    namespaceName: string,
    entityType: string,
    entityName: string,
  ) => string,
): ExplorerNode[] {
  return tables.map((table) => ({
    nodeId: buildEntityNodeId(namespaceName, table.tableType, table.tableName),
    parentNodeId,
    kind: "entity",
    label: table.tableName,
    expandable: false,
    description: table.tableType === "external" ? "external" : undefined,
    entityRef: {
      connectorKind,
      entityType: table.tableType,
      namespace: namespaceName,
      name: table.tableName,
    },
  }));
}

export function toSqlEntityDataPage(
  connectorKind: ConnectionProfile["kind"],
  entity: DataEntityRef,
  result: SQLTableDataPage,
  options?: {
    namespaceOverride?: string;
  },
): EntityDataPage {
  return {
    entity: {
      ...entity,
      connectorKind,
      namespace: options?.namespaceOverride ?? entity.namespace,
    },
    fields: result.columns.map((column) => ({
      name: column.name,
      type: column.type,
    })),
    rows: result.rows,
    totalRows: result.totalRows,
  };
}

export function mapSqlEntitySchemaFields(
  columns: SQLTableSchemaColumn[],
  options?: {
    isPrimaryKeyColumn?: (column: SQLTableSchemaColumn) => boolean;
  },
): EntityField[] {
  const isPrimaryKeyColumn = options?.isPrimaryKeyColumn;

  return columns.map((column) => ({
    name: column.column_name,
    type: column.column_type,
    nullable: String(column.is_nullable).toUpperCase() === "YES",
    description: column.column_comment || undefined,
    ...(isPrimaryKeyColumn ? { primaryKey: isPrimaryKeyColumn(column) } : {}),
  }));
}

export function quoteBacktickIdentifier(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("identifier cannot be empty");
  }

  if (!/^[A-Za-z0-9_$-]+$/.test(trimmed)) {
    throw new Error(`unsafe identifier: ${trimmed}`);
  }

  return `\`${trimmed}\``;
}

export function quoteDoubleQuoteIdentifier(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("identifier cannot be empty");
  }

  if (!/^[A-Za-z0-9_]+$/.test(trimmed)) {
    throw new Error(`unsafe identifier: ${trimmed}`);
  }

  return `"${trimmed}"`;
}

export function quoteBigQueryIdentifier(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("identifier cannot be empty");
  }

  if (!/^[A-Za-z0-9_]+$/.test(trimmed)) {
    throw new Error(`unsafe identifier: ${trimmed}`);
  }

  return `\`${trimmed}\``;
}
