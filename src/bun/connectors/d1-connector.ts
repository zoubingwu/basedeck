import type {
  ConnectionProfile,
  ConnectorManifest,
  DataEntityRef,
  EntityDataPage,
  EntitySchema,
  ExplorerNode,
  ReadEntityInput,
  SQLResult,
} from "../../shared/contracts";
import type {
  SQLConnector,
  SQLExecutionOptions,
} from "../services/connector-types";
import {
  buildEntityNodeId,
  buildNamespaceNodeId,
  parseNamespaceNodeId,
} from "../utils/connector-node-id";
import {
  ensureRequiredString,
  readStringOption,
} from "../utils/connector-options";
import {
  ACCOUNT_PAGE_SIZE,
  CLOUDFLARE_API_BASE_URL,
  type CloudflareAccountPayload,
  type CloudflareDatabasePayload,
  type CloudflareEnvelope,
  type D1AccountRef,
  type D1DatabaseRef,
  type D1RawStatement,
  type D1TargetRef,
  DATABASE_PAGE_SIZE,
  d1StatementColumns,
  d1StatementRowsAsObjects,
  decodeNamespaceName,
  encodeNamespaceName,
  extractCloudflareErrorMessage,
  parseCloudflareEnvelope,
  quoteSQLiteIdentifier,
  quoteSQLiteStringLiteral,
  toD1Param,
} from "../utils/d1-support";
import type {
  D1ConnectionConfig,
  SQLNamespaceRef,
  SQLReadTableInput,
  SQLTableColumn,
  SQLTableDataPage,
  SQLTableRef,
  SQLTableSchema,
  SQLTableSchemaColumn,
} from "../utils/sql-types";
import {
  buildSqlEntityExplorerNodes,
  buildSqlNamespaceExplorerNodes,
  coerceFiniteNumber,
  isLikelyReadQuery,
  mapSqlEntitySchemaFields,
  normalizeLimitOffset,
  toNullString,
  toSqlEntityDataPage,
} from "../utils/sql-utils";

const D1_MANIFEST: ConnectorManifest = {
  kind: "d1",
  label: "Cloudflare D1",
  category: "sql",
  capabilities: {
    supportsSqlExecution: true,
    supportsSchemaInspection: true,
    supportsPagination: true,
    supportsMetadataExtraction: true,
  },
  formFields: [
    {
      key: "apiToken",
      label: "API Token",
      type: "password",
      required: true,
      secret: true,
      placeholder: "Paste a Cloudflare API token",
      description: "Cloudflare API token with D1 permissions.",
    },
    {
      key: "accountId",
      label: "Account ID (Optional)",
      type: "text",
      placeholder: "Optional account ID",
      description:
        "Pin to one account. If empty, BaseDeck discovers all accessible accounts.",
    },
    {
      key: "databaseId",
      label: "Database ID (Optional)",
      type: "text",
      placeholder: "Optional database UUID",
      description:
        "Pin to one D1 database UUID. If empty, BaseDeck discovers all databases.",
    },
  ],
};

export class D1Connector implements SQLConnector {
  readonly manifest = D1_MANIFEST;

  validateOptions(options: Record<string, unknown>): void {
    ensureRequiredString(readStringOption(options, "apiToken"), "apiToken");
  }

  async testConnection(profile: ConnectionProfile): Promise<void> {
    const details = this.toDetails(profile);
    const namespaces = await this.listNamespaces(details);

    if (!namespaces.length) {
      const accounts = await this.listAccounts(details);
      if (!accounts.length) {
        throw new Error("no Cloudflare accounts found for this API token");
      }
      return;
    }

    const target = decodeNamespaceName(namespaces[0].namespaceName);
    await this.runRawSQL(details, target, "SELECT 1 AS ok;", []);
  }

  async getVersion(profile: ConnectionProfile): Promise<string> {
    void profile;
    // D1 blocks sqlite_version() on some plans/tokens (SQLITE_ERROR 7500).
    // Return a stable product label instead of probing engine internals.
    return "Cloudflare D1";
  }

  async executeSQL(
    profile: ConnectionProfile,
    sql: string,
    options?: SQLExecutionOptions,
  ): Promise<SQLResult> {
    return this.executeSQLWithDetails(
      this.toDetails(profile),
      sql,
      options?.namespace,
    );
  }

  async listExplorerNodes(
    profile: ConnectionProfile,
    parentNodeId: string | null,
  ): Promise<ExplorerNode[]> {
    const details = this.toDetails(profile);

    if (!parentNodeId) {
      const namespaces = await this.listNamespaces(details);
      return buildSqlNamespaceExplorerNodes(namespaces, buildNamespaceNodeId);
    }

    const namespaceName = parseNamespaceNodeId(parentNodeId);
    if (!namespaceName) {
      return [];
    }

    const tables = await this.listTables(details, namespaceName);
    return buildSqlEntityExplorerNodes(
      tables,
      namespaceName,
      parentNodeId,
      profile.kind,
      buildEntityNodeId,
    );
  }

  async readEntity(
    profile: ConnectionProfile,
    input: ReadEntityInput,
  ): Promise<EntityDataPage> {
    const details = this.toDetails(profile);
    const namespaceName = await this.resolveNamespaceName(
      details,
      input.entity.namespace,
    );

    const result = await this.getTableData(details, {
      namespaceName,
      tableName: input.entity.name,
      limit: input.limit,
      offset: input.offset || 0,
    });

    return toSqlEntityDataPage(profile.kind, input.entity, result, {
      namespaceOverride: namespaceName,
    });
  }

  async getEntitySchema(
    profile: ConnectionProfile,
    entity: DataEntityRef,
  ): Promise<EntitySchema> {
    const details = this.toDetails(profile);
    const namespaceName = await this.resolveNamespaceName(
      details,
      entity.namespace,
    );

    const schema = await this.getTableSchema(
      details,
      namespaceName,
      entity.name,
    );
    const fields = mapSqlEntitySchemaFields(schema.columns, {
      isPrimaryKeyColumn: (column) => {
        const extra = String(column.extra || "").toLowerCase();
        return extra.includes("primary") || extra.includes("auto_increment");
      },
    });

    return {
      entity: {
        ...entity,
        connectorKind: profile.kind,
        namespace: namespaceName,
      },
      fields,
      relationalTraits: {
        namespace: namespaceName,
        tableType: entity.entityType === "view" ? "view" : "table",
      },
    };
  }

  private toDetails(profile: ConnectionProfile): D1ConnectionConfig {
    this.validateOptions(profile.options);

    const accountId = readStringOption(profile.options, "accountId").trim();
    const databaseId = readStringOption(profile.options, "databaseId").trim();

    return {
      id: profile.id,
      name: profile.name,
      lastUsed: profile.lastUsed,
      kind: "d1",
      apiToken: readStringOption(profile.options, "apiToken"),
      accountId: accountId || undefined,
      databaseId: databaseId || undefined,
    };
  }

  private async executeSQLWithDetails(
    details: D1ConnectionConfig,
    sql: string,
    namespaceName?: string,
  ): Promise<SQLResult> {
    const trimmedQuery = sql.trim();
    if (!trimmedQuery) {
      throw new Error("query cannot be empty");
    }

    const target = await this.resolveExecutionTarget(details, namespaceName);
    const statement = await this.runRawSQL(details, target, trimmedQuery, []);

    if (isLikelyReadQuery(trimmedQuery, ["PRAGMA"])) {
      return {
        columns: d1StatementColumns(statement),
        rows: d1StatementRowsAsObjects(statement),
      };
    }

    const rowsAffected =
      coerceFiniteNumber(statement.meta?.changes) ??
      coerceFiniteNumber(statement.meta?.rows_written) ??
      undefined;
    const lastInsertId =
      coerceFiniteNumber(statement.meta?.last_row_id) ?? undefined;

    return {
      rowsAffected,
      lastInsertId,
      message: "Command executed successfully.",
    };
  }

  private async resolveNamespaceName(
    details: D1ConnectionConfig,
    namespaceName?: string,
  ): Promise<string> {
    const trimmed = (namespaceName || "").trim();
    if (trimmed) {
      return trimmed;
    }

    const target = await this.resolveDefaultTarget(details);
    return encodeNamespaceName(target.accountId, target.databaseId);
  }

  private async resolveDefaultTarget(
    details: D1ConnectionConfig,
  ): Promise<D1TargetRef> {
    return this.resolveExecutionTarget(details);
  }

  private async resolveExecutionTarget(
    details: D1ConnectionConfig,
    namespaceName?: string,
  ): Promise<D1TargetRef> {
    const normalizedNamespace = (namespaceName || "").trim();
    if (normalizedNamespace) {
      return decodeNamespaceName(normalizedNamespace);
    }

    const namespaces = await this.listNamespaces(details);
    const firstNamespace = namespaces[0]?.namespaceName;
    if (!firstNamespace) {
      throw new Error("no Cloudflare D1 databases found for this API token");
    }

    if (namespaces.length > 1) {
      throw new Error(
        "multiple Cloudflare D1 databases are available; specify namespace 'accountId:databaseId'",
      );
    }

    return decodeNamespaceName(firstNamespace);
  }

  private async listAccounts(
    details: D1ConnectionConfig,
  ): Promise<D1AccountRef[]> {
    const accounts: D1AccountRef[] = [];
    let page = 1;

    while (true) {
      const envelope = await this.request<CloudflareAccountPayload[]>(
        details,
        `/accounts?page=${page}&per_page=${ACCOUNT_PAGE_SIZE}`,
      );

      const rows = Array.isArray(envelope.result) ? envelope.result : [];
      for (const row of rows) {
        const accountId = typeof row.id === "string" ? row.id : "";
        if (!accountId) {
          continue;
        }

        const accountName =
          typeof row.name === "string" && row.name.trim()
            ? row.name.trim()
            : accountId;

        accounts.push({
          accountId,
          accountName,
        });
      }

      const totalPages =
        coerceFiniteNumber(envelope.result_info?.total_pages) ?? page;
      if (page >= totalPages || rows.length === 0) {
        break;
      }
      page += 1;
    }

    return accounts.sort((a, b) =>
      `${a.accountName}:${a.accountId}`.localeCompare(
        `${b.accountName}:${b.accountId}`,
      ),
    );
  }

  private async listDatabases(
    details: D1ConnectionConfig,
    accountId: string,
  ): Promise<D1DatabaseRef[]> {
    const databases: D1DatabaseRef[] = [];
    let page = 1;

    while (true) {
      const envelope = await this.request<CloudflareDatabasePayload[]>(
        details,
        `/accounts/${encodeURIComponent(accountId)}/d1/database?page=${page}&per_page=${DATABASE_PAGE_SIZE}`,
      );

      const rows = Array.isArray(envelope.result) ? envelope.result : [];
      for (const row of rows) {
        const databaseId = typeof row.uuid === "string" ? row.uuid : "";
        if (!databaseId) {
          continue;
        }

        const databaseName =
          typeof row.name === "string" && row.name.trim()
            ? row.name.trim()
            : databaseId;

        databases.push({
          databaseId,
          databaseName,
          version: typeof row.version === "string" ? row.version : "",
        });
      }

      const totalPages =
        coerceFiniteNumber(envelope.result_info?.total_pages) ?? page;
      if (page >= totalPages || rows.length === 0) {
        break;
      }
      page += 1;
    }

    return databases.sort((a, b) =>
      `${a.databaseName}:${a.databaseId}`.localeCompare(
        `${b.databaseName}:${b.databaseId}`,
      ),
    );
  }

  private async listNamespaces(
    details: D1ConnectionConfig,
  ): Promise<SQLNamespaceRef[]> {
    const accounts = await this.listAccounts(details);
    if (!accounts.length) {
      return [];
    }

    const selectedAccounts = this.selectAccounts(accounts, details.accountId);
    const pairs = await Promise.all(
      selectedAccounts.map(async (account) => ({
        account,
        databases: await this.listDatabases(details, account.accountId),
      })),
    );

    const namespaceEntries: Array<{
      namespaceName: string;
      accountName: string;
      databaseName: string;
    }> = [];
    let matchedDatabase = false;

    for (const pair of pairs) {
      const filtered = details.databaseId
        ? pair.databases.filter(
            (database) => database.databaseId === details.databaseId,
          )
        : pair.databases;

      if (details.databaseId && filtered.length > 0) {
        matchedDatabase = true;
      }

      for (const database of filtered) {
        namespaceEntries.push({
          namespaceName: encodeNamespaceName(
            pair.account.accountId,
            database.databaseId,
          ),
          accountName: pair.account.accountName,
          databaseName: database.databaseName,
        });
      }
    }

    if (details.databaseId && !matchedDatabase) {
      throw new Error(
        `database '${details.databaseId}' was not found for this API token`,
      );
    }

    const nameCounts = new Map<string, number>();
    for (const entry of namespaceEntries) {
      nameCounts.set(
        entry.databaseName,
        (nameCounts.get(entry.databaseName) || 0) + 1,
      );
    }

    const namespaces: SQLNamespaceRef[] = namespaceEntries.map((entry) => ({
      namespaceName: entry.namespaceName,
      namespaceKind: "database",
      displayName:
        (nameCounts.get(entry.databaseName) || 0) > 1
          ? `${entry.accountName} / ${entry.databaseName}`
          : entry.databaseName,
    }));

    return namespaces.sort((a, b) =>
      `${a.displayName || a.namespaceName}`.localeCompare(
        `${b.displayName || b.namespaceName}`,
      ),
    );
  }

  private selectAccounts(
    accounts: D1AccountRef[],
    accountId?: string,
  ): D1AccountRef[] {
    if (!accountId) {
      return accounts;
    }

    const matched = accounts.find((account) => account.accountId === accountId);
    if (!matched) {
      throw new Error(
        `account '${accountId}' was not found for this API token`,
      );
    }

    return [matched];
  }

  private async listTables(
    details: D1ConnectionConfig,
    namespaceName: string,
  ): Promise<SQLTableRef[]> {
    const target = decodeNamespaceName(namespaceName);
    const statement = await this.runRawSQL(
      details,
      target,
      `
      SELECT name, type
      FROM sqlite_master
      WHERE type IN ('table', 'view')
        AND name NOT LIKE 'sqlite_%'
        AND name NOT LIKE '_cf_%'
      ORDER BY name ASC;
      `,
      [],
    );

    return d1StatementRowsAsObjects(statement)
      .map((row) => {
        const tableName = typeof row.name === "string" ? row.name : "";
        const type = typeof row.type === "string" ? row.type : "table";
        const tableType: SQLTableRef["tableType"] =
          type.toLowerCase() === "view" ? "view" : "table";

        return {
          namespaceName,
          tableName,
          tableType,
        };
      })
      .filter((item) => item.tableName.length > 0);
  }

  private async getTableSchema(
    details: D1ConnectionConfig,
    namespaceName: string,
    tableName: string,
  ): Promise<SQLTableSchema> {
    const target = decodeNamespaceName(namespaceName);
    return this.getTableSchemaWithTarget(details, target, tableName);
  }

  private async getTableSchemaWithTarget(
    details: D1ConnectionConfig,
    target: D1TargetRef,
    tableName: string,
  ): Promise<SQLTableSchema> {
    const safeTableName = ensureRequiredString(tableName, "table name");

    const existsStatement = await this.runRawSQL(
      details,
      target,
      `
      SELECT 1 AS found
      FROM sqlite_master
      WHERE name = ? AND type IN ('table', 'view')
      LIMIT 1;
      `,
      [safeTableName],
    );

    const existsRows = d1StatementRowsAsObjects(existsStatement);
    if (!existsRows.length) {
      throw new Error(`table '${safeTableName}' not found`);
    }

    const pragmaStatement = await this.runRawSQL(
      details,
      target,
      `PRAGMA table_info(${quoteSQLiteStringLiteral(safeTableName)});`,
      [],
    );

    const columns: SQLTableSchemaColumn[] = d1StatementRowsAsObjects(
      pragmaStatement,
    ).map((row) => {
      const type = typeof row.type === "string" ? row.type : "";
      const notNull = coerceFiniteNumber(row.notnull);
      const nullable = notNull === null ? true : notNull === 0;
      const pk = coerceFiniteNumber(row.pk) ?? 0;

      return {
        column_name: String(row.name || ""),
        column_type: type,
        character_set_name: toNullString(null),
        collation_name: toNullString(null),
        is_nullable: nullable ? "YES" : "NO",
        column_default: toNullString(row.dflt_value),
        extra:
          pk > 0 && type.toUpperCase() === "INTEGER"
            ? "auto_increment"
            : pk > 0
              ? "primary_key"
              : "",
        column_comment: "",
      };
    });

    return {
      name: safeTableName,
      columns,
    };
  }

  private async getTableData(
    details: D1ConnectionConfig,
    input: SQLReadTableInput,
  ): Promise<SQLTableDataPage> {
    const target = decodeNamespaceName(input.namespaceName);
    const safeTableName = ensureRequiredString(input.tableName, "table name");
    const schema = await this.getTableSchemaWithTarget(
      details,
      target,
      safeTableName,
    );

    const columns: SQLTableColumn[] = schema.columns.map((column) => ({
      name: column.column_name,
      type: column.column_type,
    }));

    const { limit, offset } = normalizeLimitOffset(
      input.limit,
      input.offset,
      100,
    );
    const qTable = quoteSQLiteIdentifier(safeTableName);

    const dataStatement = await this.runRawSQL(
      details,
      target,
      `SELECT * FROM ${qTable} LIMIT ? OFFSET ?;`,
      [limit, offset],
    );

    const countStatement = await this.runRawSQL(
      details,
      target,
      `SELECT COUNT(*) AS total FROM ${qTable};`,
      [],
    );

    const countRows = d1StatementRowsAsObjects(countStatement);
    const totalRows = coerceFiniteNumber(countRows[0]?.total) ?? undefined;

    return {
      columns,
      rows: d1StatementRowsAsObjects(dataStatement),
      totalRows,
    };
  }

  private async runRawSQL(
    details: D1ConnectionConfig,
    target: D1TargetRef,
    sql: string,
    params: unknown[],
  ): Promise<D1RawStatement> {
    const envelope = await this.request<D1RawStatement[]>(
      details,
      `/accounts/${encodeURIComponent(target.accountId)}/d1/database/${encodeURIComponent(target.databaseId)}/raw`,
      {
        method: "POST",
        body: JSON.stringify({
          sql,
          params: params.map((item) => toD1Param(item)),
        }),
      },
    );

    const statements = Array.isArray(envelope.result) ? envelope.result : [];
    const statement = statements[0];
    if (!statement) {
      throw new Error("Cloudflare D1 response missing statement result");
    }

    if (statement.success === false) {
      const statementError =
        typeof statement.error === "string" && statement.error.trim()
          ? statement.error.trim()
          : extractCloudflareErrorMessage(envelope);
      throw new Error(statementError);
    }

    return statement;
  }

  private async request<T>(
    details: D1ConnectionConfig,
    path: string,
    init?: RequestInit,
  ): Promise<CloudflareEnvelope<T>> {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const response = await fetch(
      `${CLOUDFLARE_API_BASE_URL}${normalizedPath}`,
      {
        ...init,
        headers: {
          authorization: `Bearer ${details.apiToken}`,
          "content-type": "application/json",
          ...(init?.headers || {}),
        },
      },
    );

    const rawBody = await response.text();
    const payload = parseCloudflareEnvelope<T>(rawBody);

    if (!response.ok) {
      const message =
        extractCloudflareErrorMessage(payload) ||
        rawBody ||
        response.statusText;
      throw new Error(
        `Cloudflare API request failed (${response.status}): ${message}`,
      );
    }

    if (!payload) {
      throw new Error("Cloudflare API returned invalid JSON payload");
    }

    if (payload.success === false) {
      throw new Error(extractCloudflareErrorMessage(payload));
    }

    return payload;
  }
}
