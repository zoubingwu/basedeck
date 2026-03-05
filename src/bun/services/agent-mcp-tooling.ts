import type { AgentSQLClassification } from "../../shared/contracts";

export const MCP_TOOL_NAMES = {
  connectionInfo: "velodeck_connection_info",
  namespaceList: "velodeck_namespace_list",
  entityList: "velodeck_entity_list",
  entitySchemaGet: "velodeck_entity_schema_get",
  entityRead: "velodeck_entity_read",
  sqlExecute: "velodeck_sql_execute",
} as const;

export const MCP_TOOL_DEFINITIONS = [
  {
    name: MCP_TOOL_NAMES.connectionInfo,
    title: "Get active connection info",
    description:
      "Get active connection identity, connector capabilities, and version.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: MCP_TOOL_NAMES.namespaceList,
    title: "List namespaces",
    description:
      "List all namespaces/databases/schemas visible in the active connection.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: MCP_TOOL_NAMES.entityList,
    title: "List entities in namespace",
    description:
      "List tables/views under one namespace. For Cloudflare D1, namespace is accountId:databaseId.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        namespace: {
          type: "string",
          minLength: 1,
          description: "Namespace/database/schema identifier.",
        },
      },
      required: ["namespace"],
    },
  },
  {
    name: MCP_TOOL_NAMES.entitySchemaGet,
    title: "Get entity schema",
    description: "Get schema and relational traits for one entity reference.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        entity: {
          type: "object",
          description:
            "Entity reference with connectorKind/entityType/name and optional namespace/nodeId.",
        },
      },
      required: ["entity"],
    },
  },
  {
    name: MCP_TOOL_NAMES.entityRead,
    title: "Read entity rows",
    description:
      "Read rows from one entity with pagination and optional filters.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        entity: {
          type: "object",
          description:
            "Entity reference with connectorKind/entityType/name and optional namespace/nodeId.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          description: "Page size. Default 50. Maximum 500 for MCP.",
        },
        offset: {
          type: "integer",
          minimum: 0,
          description: "Row offset. Default 0.",
        },
        cursor: {
          type: "string",
        },
        filters: {
          type: "array",
        },
        sort: {
          type: "array",
        },
      },
      required: ["entity"],
    },
  },
  {
    name: MCP_TOOL_NAMES.sqlExecute,
    title: "Execute SQL against active VeloDeck connection",
    description:
      "Execute one SQL statement. Read queries run immediately. Write queries require explicit user approval.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: {
          type: "string",
          minLength: 1,
          description: "SQL text to execute",
        },
        namespace: {
          type: "string",
          minLength: 1,
          description:
            "Optional namespace/database selector. For Cloudflare D1, use accountId:databaseId.",
        },
      },
      required: ["query"],
    },
  },
] as const;

const READ_PREFIX_RE = /^(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i;
const WRITE_KEYWORD_RE =
  /\b(INSERT|UPDATE|DELETE|UPSERT|MERGE|REPLACE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|COMMIT|ROLLBACK|BEGIN|START\s+TRANSACTION|LOCK|UNLOCK|SET|USE|ANALYZE|OPTIMIZE|REINDEX|VACUUM|CALL|EXEC|EXECUTE|PREPARE|DEALLOCATE|COPY|ATTACH|DETACH)\b/i;

function stripSQLComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--.*$/gm, " ")
    .trim();
}

function splitStatements(sql: string): string[] {
  return sql
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function classifySingleSQL(sql: string): {
  normalized: string;
  classification: AgentSQLClassification;
} {
  const normalized = stripSQLComments(sql);
  if (!normalized) {
    throw new Error("query cannot be empty");
  }

  const statements = splitStatements(normalized);
  if (statements.length !== 1) {
    throw new Error("only single-statement SQL is supported");
  }

  const statement = statements[0];

  if (/^SELECT\b[\s\S]*\bINTO\b/i.test(statement)) {
    return {
      normalized: statement,
      classification: "write",
    };
  }

  if (READ_PREFIX_RE.test(statement)) {
    return {
      normalized: statement,
      classification: "read",
    };
  }

  if (/^WITH\b/i.test(statement)) {
    return {
      normalized: statement,
      classification: WRITE_KEYWORD_RE.test(statement) ? "write" : "read",
    };
  }

  if (WRITE_KEYWORD_RE.test(statement)) {
    return {
      normalized: statement,
      classification: "write",
    };
  }

  return {
    normalized: statement,
    classification: "write",
  };
}

export type CacheEntry<T> = {
  expiresAt: number;
  value: T;
};

export type NamespaceToolItem = {
  namespace: string;
  nodeId: string;
  label: string;
  description: string;
};

export type EntityToolItem = {
  label: string;
  entityRef: {
    connectorKind: string;
    entityType: string;
    namespace?: string;
    name: string;
    nodeId?: string;
  };
};

export type ToolResultEnvelope = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: unknown;
  isError?: boolean;
};

export function asObject(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object") {
    return {};
  }
  return input as Record<string, unknown>;
}

export function formatToolResult(payload: unknown): ToolResultEnvelope {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

export function formatToolError(error: unknown): ToolResultEnvelope {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}
