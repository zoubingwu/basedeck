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
  type BigQueryFieldSchema,
  type BigQueryQueryResponse,
  type BigQueryServiceAccount,
  buildTableReference,
  createSignedJWT,
  ensureIdentifierSegment,
  parseServiceAccount,
  rowsToObjects,
} from "../utils/bigquery-support";
import {
  buildEntityNodeId,
  buildNamespaceNodeId,
  parseNamespaceNodeId,
} from "../utils/connector-node-id";
import {
  ensureRequiredString,
  readStringOption,
} from "../utils/connector-options";
import type {
  BigQueryConnectionConfig,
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
  mapSqlEntitySchemaFields,
  normalizeLimitOffset,
  toNullString,
  toSqlEntityDataPage,
} from "../utils/sql-utils";

const BIGQUERY_MANIFEST: ConnectorManifest = {
  kind: "bigquery",
  label: "BigQuery",
  category: "analytics",
  capabilities: {
    supportsSqlExecution: true,
    supportsSchemaInspection: true,
    supportsPagination: true,
    supportsMetadataExtraction: true,
  },
  formFields: [
    {
      key: "projectId",
      label: "Project ID",
      type: "text",
      required: true,
      placeholder: "analytics-prod",
    },
    {
      key: "defaultDataset",
      label: "Default Dataset",
      type: "text",
      placeholder: "warehouse",
      description: "Optional. Used as the default query dataset.",
    },
    {
      key: "serviceAccountJson",
      label: "Credential File",
      type: "file",
      secret: true,
      required: true,
      description:
        "Imports a Google service account JSON key and stores it in secure storage.",
    },
  ],
};

export class BigQueryConnector implements SQLConnector {
  readonly manifest = BIGQUERY_MANIFEST;

  validateOptions(options: Record<string, unknown>): void {
    ensureRequiredString(readStringOption(options, "projectId"), "projectId");
    ensureRequiredString(
      readStringOption(options, "serviceAccountJson"),
      "serviceAccountJson",
    );
  }

  async testConnection(profile: ConnectionProfile): Promise<void> {
    const details = this.toDetails(profile);

    if (details.defaultDataset) {
      await this.request(
        details,
        `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(details.projectId)}/datasets/${encodeURIComponent(details.defaultDataset)}`,
      );
    }

    await this.runQuery(details, "SELECT 1 AS ok", {
      maxResults: 1,
    });
  }

  async getVersion(_profile: ConnectionProfile): Promise<string> {
    return "BigQuery";
  }

  async executeSQL(
    profile: ConnectionProfile,
    sql: string,
    _options?: SQLExecutionOptions,
  ): Promise<SQLResult> {
    return this.executeSQLWithDetails(this.toDetails(profile), sql);
  }

  async listExplorerNodes(
    profile: ConnectionProfile,
    parentNodeId: string | null,
  ): Promise<ExplorerNode[]> {
    const details = this.toDetails(profile);

    if (!parentNodeId) {
      const datasets = await this.listNamespaces(details);
      return buildSqlNamespaceExplorerNodes(datasets, buildNamespaceNodeId);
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
    const namespaceName = ensureRequiredString(
      input.entity.namespace || "",
      "dataset",
    );

    const result = await this.getTableData(details, {
      namespaceName,
      tableName: input.entity.name,
      limit: input.limit,
      offset: input.offset || 0,
    });

    return toSqlEntityDataPage(profile.kind, input.entity, result);
  }

  async getEntitySchema(
    profile: ConnectionProfile,
    entity: DataEntityRef,
  ): Promise<EntitySchema> {
    const details = this.toDetails(profile);
    const namespaceName = ensureRequiredString(
      entity.namespace || "",
      "dataset",
    );

    const schema = await this.getTableSchema(
      details,
      namespaceName,
      entity.name,
    );

    const fields = mapSqlEntitySchemaFields(schema.columns);

    return {
      entity: {
        ...entity,
        connectorKind: profile.kind,
      },
      fields,
      relationalTraits: {
        namespace: namespaceName,
        tableType:
          entity.entityType === "view"
            ? "view"
            : entity.entityType === "external"
              ? "external"
              : "table",
      },
    };
  }

  private toDetails(profile: ConnectionProfile): BigQueryConnectionConfig {
    this.validateOptions(profile.options);

    return {
      id: profile.id,
      name: profile.name,
      lastUsed: profile.lastUsed,
      kind: "bigquery",
      projectId: readStringOption(profile.options, "projectId"),
      defaultDataset:
        readStringOption(profile.options, "defaultDataset") || undefined,
      serviceAccountJson:
        readStringOption(profile.options, "serviceAccountJson") || undefined,
    };
  }

  private async executeSQLWithDetails(
    details: BigQueryConnectionConfig,
    sql: string,
  ): Promise<SQLResult> {
    const trimmedQuery = sql.trim();
    if (!trimmedQuery) {
      throw new Error("query cannot be empty");
    }

    const response = await this.runQuery(details, trimmedQuery, {
      maxResults: 1000,
    });

    const fields = response.schema?.fields || [];
    const rows = rowsToObjects(response.rows, fields);
    if (fields.length > 0) {
      return {
        columns: fields.map((field) => field.name),
        rows,
      };
    }

    return {
      rowsAffected:
        coerceFiniteNumber(response.numDmlAffectedRows) ?? undefined,
      message: "Command executed successfully.",
    };
  }

  private async listNamespaces(
    details: BigQueryConnectionConfig,
  ): Promise<SQLNamespaceRef[]> {
    const response = await this.request<{
      datasets?: Array<{
        datasetReference?: { datasetId?: string };
        friendlyName?: string;
      }>;
    }>(
      details,
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(details.projectId)}/datasets`,
    );

    return (response.datasets || [])
      .map((dataset) => ({
        displayName: dataset.friendlyName || undefined,
        namespaceName: dataset.datasetReference?.datasetId || "",
      }))
      .filter(
        (dataset) =>
          dataset.namespaceName.length > 0 &&
          !dataset.namespaceName.startsWith("_"),
      )
      .sort((a, b) => a.namespaceName.localeCompare(b.namespaceName))
      .map((dataset) => ({
        displayName: dataset.displayName,
        namespaceName: dataset.namespaceName,
        namespaceKind: "dataset",
      }));
  }

  private async listTables(
    details: BigQueryConnectionConfig,
    namespaceName: string,
  ): Promise<SQLTableRef[]> {
    const datasetId = ensureIdentifierSegment(namespaceName, "dataset");

    const response = await this.request<{
      tables?: Array<{ tableReference?: { tableId?: string }; type?: string }>;
    }>(
      details,
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(details.projectId)}/datasets/${encodeURIComponent(datasetId)}/tables?maxResults=1000`,
    );

    return (response.tables || [])
      .map((table) => {
        const tableName = table.tableReference?.tableId || "";
        const rawType = String(table.type || "TABLE").toUpperCase();
        const tableType: SQLTableRef["tableType"] = rawType.includes("VIEW")
          ? "view"
          : rawType.includes("EXTERNAL")
            ? "external"
            : "table";
        return {
          namespaceName: datasetId,
          tableName,
          tableType,
        };
      })
      .filter((item) => item.tableName.length > 0)
      .sort((a, b) => a.tableName.localeCompare(b.tableName));
  }

  private async getTableSchema(
    details: BigQueryConnectionConfig,
    namespaceName: string,
    tableName: string,
  ): Promise<SQLTableSchema> {
    const datasetId = ensureIdentifierSegment(namespaceName, "dataset");
    const safeTableName = ensureIdentifierSegment(tableName, "table name");

    const response = await this.request<{
      schema?: { fields?: BigQueryFieldSchema[] };
    }>(
      details,
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(details.projectId)}/datasets/${encodeURIComponent(datasetId)}/tables/${encodeURIComponent(safeTableName)}`,
    );

    const fields = response.schema?.fields || [];
    const columns: SQLTableSchemaColumn[] = fields.map((field) => ({
      column_name: field.name,
      column_type: field.type,
      character_set_name: toNullString(null),
      collation_name: toNullString(null),
      is_nullable: field.mode === "REQUIRED" ? "NO" : "YES",
      column_default: toNullString(null),
      extra: field.mode === "REPEATED" ? "repeated" : "",
      column_comment: field.description || "",
    }));

    return {
      name: safeTableName,
      columns,
    };
  }

  private async getTableData(
    details: BigQueryConnectionConfig,
    input: SQLReadTableInput,
  ): Promise<SQLTableDataPage> {
    const datasetId = ensureIdentifierSegment(input.namespaceName, "dataset");
    const safeTableName = ensureIdentifierSegment(
      input.tableName,
      "table name",
    );

    const { limit, offset } = normalizeLimitOffset(
      input.limit,
      input.offset,
      100,
    );

    const tableRef = buildTableReference(
      details.projectId,
      datasetId,
      safeTableName,
    );

    const dataQuery = `SELECT * FROM ${tableRef} LIMIT ${limit} OFFSET ${offset}`;
    const dataResult = await this.runQuery(details, dataQuery, {
      maxResults: limit,
    });

    const fields = dataResult.schema?.fields || [];
    const rows = rowsToObjects(dataResult.rows, fields);

    const countResult = await this.runQuery(
      details,
      `SELECT COUNT(*) AS total FROM ${tableRef}`,
      { maxResults: 1 },
    );

    const totalRowsData = rowsToObjects(
      countResult.rows,
      countResult.schema?.fields || [],
    );
    const totalRows = coerceFiniteNumber(totalRowsData[0]?.total) ?? undefined;

    const columns: SQLTableColumn[] = fields.map((field) => ({
      name: field.name,
      type: field.type,
    }));

    return {
      columns,
      rows,
      totalRows,
    };
  }

  private async request<T>(
    details: BigQueryConnectionConfig,
    url: string,
    init?: RequestInit,
  ): Promise<T> {
    const accessToken = await this.getAccessToken(details);

    const response = await fetch(url, {
      ...init,
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        ...(init?.headers || {}),
      },
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`BigQuery API ${response.status}: ${text}`);
    }

    return (await response.json()) as T;
  }

  private async getAccessToken(
    details: BigQueryConnectionConfig,
  ): Promise<string> {
    if (!details.serviceAccountJson) {
      throw new Error("serviceAccountJson is required for BigQuery auth");
    }

    const serviceAccount = parseServiceAccount(details.serviceAccountJson);
    return this.exchangeServiceAccountToken(serviceAccount);
  }

  private async exchangeServiceAccountToken(
    serviceAccount: BigQueryServiceAccount,
  ): Promise<string> {
    const assertion = await createSignedJWT(serviceAccount);
    const tokenUri =
      serviceAccount.token_uri || "https://oauth2.googleapis.com/token";

    const body = new URLSearchParams();
    body.set("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer");
    body.set("assertion", assertion);

    const response = await fetch(tokenUri, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`failed to fetch BigQuery access token: ${text}`);
    }

    const tokenPayload = (await response.json()) as {
      access_token?: string;
    };

    if (!tokenPayload.access_token) {
      throw new Error("BigQuery token response missing access_token");
    }

    return tokenPayload.access_token;
  }

  private async runQuery(
    details: BigQueryConnectionConfig,
    query: string,
    options?: {
      maxResults?: number;
    },
  ): Promise<BigQueryQueryResponse> {
    const startPayload: Record<string, unknown> = {
      query,
      useLegacySql: false,
      timeoutMs: 20_000,
      maxResults: options?.maxResults || 1000,
    };

    if (details.defaultDataset) {
      startPayload.defaultDataset = {
        projectId: details.projectId,
        datasetId: details.defaultDataset,
      };
    }

    let response = await this.request<BigQueryQueryResponse>(
      details,
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(details.projectId)}/queries`,
      {
        method: "POST",
        body: JSON.stringify(startPayload),
      },
    );

    if (response.jobComplete) {
      return response;
    }

    const projectId = response.jobReference?.projectId || details.projectId;
    const jobId = response.jobReference?.jobId;
    const location = response.jobReference?.location;

    if (!jobId) {
      return response;
    }

    for (let i = 0; i < 30; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const params = new URLSearchParams({
        maxResults: String(options?.maxResults || 1000),
      });

      if (location) {
        params.set("location", location);
      }

      response = await this.request<BigQueryQueryResponse>(
        details,
        `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/queries/${encodeURIComponent(jobId)}?${params.toString()}`,
      );

      if (response.jobComplete) {
        return response;
      }
    }

    throw new Error("BigQuery query timed out before completion");
  }
}
