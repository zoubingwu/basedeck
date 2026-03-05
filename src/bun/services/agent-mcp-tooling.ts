import type { AgentSQLClassification } from "../../shared/contracts";

export const MCP_TOOL_NAMES = {
  connectionInfo: "velodeck_connection_info",
  namespaceList: "velodeck_namespace_list",
  entityList: "velodeck_entity_list",
  entitySchemaGet: "velodeck_entity_schema_get",
  entityRead: "velodeck_entity_read",
  sqlExecute: "velodeck_sql_execute",
} as const;

type TerminologyTerm = {
  singular: string;
  plural: string;
  primaryParam: string;
  aliases: string[];
  hint?: string;
};

export type MCPConnectionTerminology = {
  scope: TerminologyTerm;
  item: TerminologyTerm;
};

type ToolDefinition = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const DEFAULT_TERMINOLOGY: MCPConnectionTerminology = {
  scope: {
    singular: "namespace",
    plural: "namespaces",
    primaryParam: "namespace",
    aliases: ["database", "schema", "dataset"],
  },
  item: {
    singular: "entity",
    plural: "entities",
    primaryParam: "entity",
    aliases: ["table"],
  },
};

const TERMINOLOGY_BY_KIND: Record<string, MCPConnectionTerminology> = {
  mysql: {
    scope: {
      singular: "database",
      plural: "databases",
      primaryParam: "database",
      aliases: ["namespace", "schema"],
    },
    item: {
      singular: "table",
      plural: "tables/views",
      primaryParam: "table",
      aliases: ["entity"],
    },
  },
  tidb: {
    scope: {
      singular: "database",
      plural: "databases",
      primaryParam: "database",
      aliases: ["namespace", "schema"],
    },
    item: {
      singular: "table",
      plural: "tables/views",
      primaryParam: "table",
      aliases: ["entity"],
    },
  },
  postgres: {
    scope: {
      singular: "schema",
      plural: "schemas",
      primaryParam: "schema",
      aliases: ["namespace", "database"],
    },
    item: {
      singular: "table",
      plural: "tables/views",
      primaryParam: "table",
      aliases: ["entity"],
    },
  },
  bigquery: {
    scope: {
      singular: "dataset",
      plural: "datasets",
      primaryParam: "dataset",
      aliases: ["namespace", "database", "schema"],
    },
    item: {
      singular: "table",
      plural: "tables",
      primaryParam: "table",
      aliases: ["entity"],
    },
  },
  sqlite: {
    scope: {
      singular: "database",
      plural: "databases",
      primaryParam: "database",
      aliases: ["namespace"],
      hint: "Use `main` for the default SQLite database.",
    },
    item: {
      singular: "table",
      plural: "tables",
      primaryParam: "table",
      aliases: ["entity"],
    },
  },
  d1: {
    scope: {
      singular: "database",
      plural: "databases",
      primaryParam: "database",
      aliases: ["namespace", "databaseId"],
      hint: "Use `accountId:databaseId` for Cloudflare D1 selectors.",
    },
    item: {
      singular: "table",
      plural: "tables",
      primaryParam: "table",
      aliases: ["entity"],
    },
  },
};

function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of values) {
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    result.push(value);
  }

  return result;
}

function capitalize(input: string): string {
  if (!input) {
    return input;
  }
  return input[0].toUpperCase() + input.slice(1);
}

function normalizeKind(kind?: string): string {
  if (!kind) {
    return "";
  }
  return kind.trim().toLowerCase();
}

export function resolveMCPConnectionTerminology(
  connectionKind?: string,
): MCPConnectionTerminology {
  const normalized = normalizeKind(connectionKind);
  return TERMINOLOGY_BY_KIND[normalized] || DEFAULT_TERMINOLOGY;
}

export function getScopeArgKeys(
  terminology: MCPConnectionTerminology,
): string[] {
  return dedupe([
    terminology.scope.primaryParam,
    ...terminology.scope.aliases,
    "namespace",
  ]);
}

export function getItemArgKeys(
  terminology: MCPConnectionTerminology,
): string[] {
  return dedupe([
    terminology.item.primaryParam,
    ...terminology.item.aliases,
    "entity",
  ]);
}

function buildStringArgProperties(
  keys: string[],
  primaryKey: string,
  primaryDescription: string,
): Record<string, unknown> {
  const entries = keys.map((key) => {
    const description =
      key === primaryKey ? primaryDescription : `Alias of \`${primaryKey}\`.`;
    return [
      key,
      {
        type: "string",
        minLength: 1,
        description,
      },
    ] as const;
  });

  return Object.fromEntries(entries);
}

function buildObjectArgProperties(
  keys: string[],
  primaryKey: string,
  primaryDescription: string,
): Record<string, unknown> {
  const entries = keys.map((key) => {
    const description =
      key === primaryKey ? primaryDescription : `Alias of \`${primaryKey}\`.`;
    return [
      key,
      {
        type: "object",
        description,
      },
    ] as const;
  });

  return Object.fromEntries(entries);
}

function buildRequiredAnyOf(keys: string[]): Array<{ required: string[] }> {
  return keys.map((key) => ({ required: [key] }));
}

function renderScopeHint(terminology: MCPConnectionTerminology): string {
  const hint = terminology.scope.hint;
  return hint ? ` ${hint}` : "";
}

export function getMCPToolDefinitions(
  connectionKind?: string,
): ToolDefinition[] {
  const terminology = resolveMCPConnectionTerminology(connectionKind);
  const scopeKeys = getScopeArgKeys(terminology);
  const itemKeys = getItemArgKeys(terminology);
  const scopeKeysLabel = scopeKeys.map((key) => `\`${key}\``).join(", ");
  const itemKeysLabel = itemKeys.map((key) => `\`${key}\``).join(", ");

  return [
    {
      name: MCP_TOOL_NAMES.connectionInfo,
      title: "Get active connection info",
      description:
        "Get active connection identity, connector capabilities, version, and terminology mapping.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
    },
    {
      name: MCP_TOOL_NAMES.namespaceList,
      title: `List ${terminology.scope.plural}`,
      description: `List all ${terminology.scope.plural} visible in the active connection.${renderScopeHint(
        terminology,
      )}`,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
    },
    {
      name: MCP_TOOL_NAMES.entityList,
      title: `List ${terminology.item.plural} in ${terminology.scope.singular}`,
      description: `List ${terminology.item.plural} under one ${terminology.scope.singular}. Accepts ${scopeKeysLabel}.${renderScopeHint(
        terminology,
      )}`,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: buildStringArgProperties(
          scopeKeys,
          terminology.scope.primaryParam,
          `${capitalize(terminology.scope.singular)} selector.${renderScopeHint(
            terminology,
          )}`,
        ),
        anyOf: buildRequiredAnyOf(scopeKeys),
      },
    },
    {
      name: MCP_TOOL_NAMES.entitySchemaGet,
      title: `Get ${terminology.item.singular} schema`,
      description: `Get schema and relational traits for one ${terminology.item.singular} reference. Accepts ${itemKeysLabel}.`,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: buildObjectArgProperties(
          itemKeys,
          terminology.item.primaryParam,
          `${capitalize(
            terminology.item.singular,
          )} reference object with connectorKind/entityType/name and optional namespace/nodeId.`,
        ),
        anyOf: buildRequiredAnyOf(itemKeys),
      },
    },
    {
      name: MCP_TOOL_NAMES.entityRead,
      title: `Read ${terminology.item.singular} rows`,
      description: `Read rows from one ${terminology.item.singular} with pagination and optional filters. Accepts ${itemKeysLabel}.`,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          ...buildObjectArgProperties(
            itemKeys,
            terminology.item.primaryParam,
            `${capitalize(
              terminology.item.singular,
            )} reference object with connectorKind/entityType/name and optional namespace/nodeId.`,
          ),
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
        anyOf: buildRequiredAnyOf(itemKeys),
      },
    },
    {
      name: MCP_TOOL_NAMES.sqlExecute,
      title: "Execute SQL against active VeloDeck connection",
      description: `Execute one SQL statement. Read queries run immediately. Write queries require explicit user approval. Optional scope selector accepts ${scopeKeysLabel}.${renderScopeHint(
        terminology,
      )}`,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: {
            type: "string",
            minLength: 1,
            description: "SQL text to execute",
          },
          ...buildStringArgProperties(
            scopeKeys,
            terminology.scope.primaryParam,
            `Optional ${terminology.scope.singular} selector.${renderScopeHint(
              terminology,
            )}`,
          ),
        },
        required: ["query"],
      },
    },
  ];
}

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
