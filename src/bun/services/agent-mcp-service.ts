import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentSQLApprovalDecision,
  type AgentSQLApprovalResolveInput,
  type AgentSQLClassification,
  APP_EVENTS,
  type ConnectionProfile,
  dataEntityRefSchema,
  makeAgentSQLToolCallId,
  readEntitySchema,
  type SQLResult,
} from "../../shared/contracts";
import { APP_VERSION } from "../app-meta";
import type { EventService } from "../events";
import {
  buildNamespaceNodeId,
  parseNamespaceNodeId,
} from "../utils/connector-node-id";
import {
  asObject,
  type CacheEntry,
  classifySingleSQL,
  type EntityToolItem,
  formatToolError,
  formatToolResult,
  getItemArgKeys,
  getMCPToolDefinitions,
  getScopeArgKeys,
  MCP_TOOL_NAMES,
  type NamespaceToolItem,
  resolveMCPConnectionTerminology,
} from "./agent-mcp-tooling";
import type { ConnectorGatewayService } from "./connector-gateway-service";
import { logger } from "./logger-service";
import type { MetadataService } from "./metadata-service";

export const VELODECK_MCP_SERVER_NAME = "velodeck_sql";
export const VELODECK_MCP_BEARER_ENV = "VELODECK_MCP_BEARER";

const MCP_PATH = "/mcp";
const MCP_PROTOCOL_VERSION = "2025-06-18";
const MANAGED_BLOCK_START = "# VELODECK_MANAGED_MCP_START";
const MANAGED_BLOCK_END = "# VELODECK_MANAGED_MCP_END";
const MANAGED_BLOCK_RE =
  /\n?# VELODECK_MANAGED_MCP_START[\s\S]*?# VELODECK_MANAGED_MCP_END\n?/g;
const MCP_CACHE_TTL_MS = 30_000;
const ENTITY_READ_DEFAULT_LIMIT = 100;
const ENTITY_READ_MAX_LIMIT = 500;

type JSONRPCId = string | number | null;

type JSONRPCRequest = {
  jsonrpc?: string;
  id?: JSONRPCId;
  method?: string;
  params?: unknown;
};

type JSONRPCResponse = {
  jsonrpc: "2.0";
  id: JSONRPCId;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
};

type RunContext = {
  runId: string;
  token: string;
  connectionId: string | null;
  connection: ConnectionProfile | null;
  sqlToolCallCount: number;
  pendingApprovalIds: Set<string>;
  namespaceListCache: CacheEntry<NamespaceToolItem[]> | null;
  entityListCacheByNamespace: Map<string, CacheEntry<EntityToolItem[]>>;
};

type ApprovalResolution = {
  decision: AgentSQLApprovalDecision;
  reason?: string;
};

type PendingApproval = {
  runId: string;
  approvalId: string;
  toolCallId: string;
  query: string;
  resolve: (resolution: ApprovalResolution) => void;
};

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
  });
}

function cloneConnection(
  details: ConnectionProfile | null,
): ConnectionProfile | null {
  if (!details) {
    return null;
  }

  return structuredClone(details);
}

export class AgentMCPService {
  private server: Bun.Server<unknown> | null = null;
  private readonly runs = new Map<string, RunContext>();
  private readonly tokenToRun = new Map<string, string>();
  private readonly pendingApprovals = new Map<string, PendingApproval>();

  constructor(
    private readonly events: EventService,
    private readonly connectorService: ConnectorGatewayService,
    private readonly metadataService: MetadataService,
  ) {}

  getMCPURL(): string {
    this.ensureServer();
    return `${this.getBaseURL()}${MCP_PATH}`;
  }

  getBaseURL(): string {
    this.ensureServer();
    return `http://127.0.0.1:${this.server?.port ?? 0}`;
  }

  registerRun(
    runId: string,
    connectionId: string | null,
    connection: ConnectionProfile | null,
  ): string {
    this.ensureServer();

    const token = randomBytes(24).toString("hex");
    const context: RunContext = {
      runId,
      token,
      connectionId,
      connection: cloneConnection(connection),
      sqlToolCallCount: 0,
      pendingApprovalIds: new Set<string>(),
      namespaceListCache: null,
      entityListCacheByNamespace: new Map(),
    };

    this.runs.set(runId, context);
    this.tokenToRun.set(token, runId);
    return token;
  }

  revokeRun(runId: string): void {
    const context = this.runs.get(runId);
    if (!context) {
      return;
    }

    this.rejectPendingApprovalsForRun(runId, "agent run ended before approval");
    this.runs.delete(runId);
    this.tokenToRun.delete(context.token);
  }

  async resolveApproval(input: AgentSQLApprovalResolveInput): Promise<void> {
    const context = this.runs.get(input.runId);
    if (!context) {
      throw new Error(`agent run '${input.runId}' not found`);
    }

    const pending = this.pendingApprovals.get(input.approvalId);
    if (!pending) {
      throw new Error(`sql approval '${input.approvalId}' not found`);
    }

    if (pending.runId !== input.runId) {
      throw new Error("approval does not belong to the provided run");
    }

    context.pendingApprovalIds.delete(input.approvalId);
    this.pendingApprovals.delete(input.approvalId);

    const reason = input.reason?.trim() || undefined;

    pending.resolve({
      decision: input.decision,
      reason,
    });

    await this.events.emit(APP_EVENTS.agentSQLApprovalResolved, {
      runId: input.runId,
      toolCallId: pending.toolCallId,
      approvalId: input.approvalId,
      decision: input.decision,
      reason,
    });
  }

  upsertManagedProjectConfig(projectDir: string): void {
    const codexDir = join(projectDir, ".codex");
    mkdirSync(codexDir, { recursive: true, mode: 0o750 });

    const configPath = join(codexDir, "config.toml");
    const current = existsSync(configPath)
      ? readFileSync(configPath, "utf8")
      : "";

    const withoutManaged = current.replace(MANAGED_BLOCK_RE, "").trimEnd();
    const managedBlock = this.buildManagedConfigBlock();
    const next = withoutManaged
      ? `${withoutManaged}\n\n${managedBlock}\n`
      : `${managedBlock}\n`;

    if (next === current) {
      return;
    }

    writeFileSync(configPath, next, { mode: 0o600 });
  }

  private buildManagedConfigBlock(): string {
    return [
      MANAGED_BLOCK_START,
      `[mcp_servers.${VELODECK_MCP_SERVER_NAME}]`,
      `url = "${this.getMCPURL()}"`,
      `bearer_token_env_var = "${VELODECK_MCP_BEARER_ENV}"`,
      "required = true",
      "enabled = true",
      MANAGED_BLOCK_END,
    ].join("\n");
  }

  private ensureServer(): void {
    if (this.server) {
      return;
    }

    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => this.handleRequest(request),
    });

    logger.info(`agent MCP bridge listening on ${this.getMCPURL()}`);
  }

  private async handleRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== MCP_PATH) {
      return jsonResponse(404, {
        error: "not found",
      });
    }

    const context = this.getRunContextFromRequest(request);
    if (!context) {
      return jsonResponse(401, {
        error: "unauthorized",
      });
    }

    if (request.method === "GET") {
      return new Response(`event: endpoint\ndata: ${MCP_PATH}\n\n`, {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        },
      });
    }

    if (request.method !== "POST") {
      return jsonResponse(405, {
        error: "method not allowed",
      });
    }

    let rpcRequest: JSONRPCRequest;
    try {
      rpcRequest = (await request.json()) as JSONRPCRequest;
    } catch {
      return jsonResponse(400, {
        error: "invalid json body",
      });
    }

    if (
      !rpcRequest ||
      rpcRequest.jsonrpc !== "2.0" ||
      typeof rpcRequest.method !== "string"
    ) {
      const invalid = this.rpcErrorResponse(
        null,
        -32600,
        "invalid JSON-RPC request",
      );
      return jsonResponse(400, invalid);
    }

    const hasId = Object.prototype.hasOwnProperty.call(rpcRequest, "id");

    try {
      const result = await this.handleRPCMethod(
        context,
        rpcRequest.method,
        rpcRequest.params,
      );

      if (!hasId) {
        return new Response(null, { status: 202 });
      }

      return jsonResponse(200, {
        jsonrpc: "2.0",
        id: rpcRequest.id ?? null,
        result,
      } satisfies JSONRPCResponse);
    } catch (error) {
      if (!hasId) {
        return new Response(null, { status: 202 });
      }

      const response = this.rpcErrorResponse(
        rpcRequest.id ?? null,
        -32000,
        error instanceof Error ? error.message : String(error),
      );
      return jsonResponse(200, response);
    }
  }

  private rpcErrorResponse(
    id: JSONRPCId,
    code: number,
    message: string,
    data?: unknown,
  ): JSONRPCResponse {
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code,
        message,
        data,
      },
    };
  }

  private getRunContextFromRequest(request: Request): RunContext | null {
    const authHeader = request.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : "";

    if (!token) {
      return null;
    }

    const runId = this.tokenToRun.get(token);
    if (!runId) {
      return null;
    }

    return this.runs.get(runId) || null;
  }

  private async handleRPCMethod(
    context: RunContext,
    method: string,
    params: unknown,
  ): Promise<unknown> {
    switch (method) {
      case "initialize": {
        return {
          protocolVersion: MCP_PROTOCOL_VERSION,
          serverInfo: {
            name: "velodeck-agent-sql-mcp",
            version: APP_VERSION,
          },
          capabilities: {
            tools: {
              listChanged: false,
            },
          },
        };
      }
      case "notifications/initialized": {
        return {};
      }
      case "ping": {
        return {};
      }
      case "tools/list": {
        return {
          tools: getMCPToolDefinitions(context.connection?.kind),
        };
      }
      case "tools/call": {
        return this.handleToolCall(context, params);
      }
      case "prompts/list": {
        return {
          prompts: [],
        };
      }
      case "resources/list": {
        return {
          resources: [],
        };
      }
      case "resources/templates/list": {
        return {
          resourceTemplates: [],
        };
      }
      default: {
        throw new Error(`unsupported MCP method '${method}'`);
      }
    }
  }

  private async handleToolCall(
    context: RunContext,
    params: unknown,
  ): Promise<unknown> {
    if (!params || typeof params !== "object") {
      throw new Error("invalid tool call payload");
    }

    const candidate = params as {
      name?: unknown;
      arguments?: unknown;
    };
    const toolName = typeof candidate.name === "string" ? candidate.name : "";
    const args = asObject(candidate.arguments);

    try {
      switch (toolName) {
        case MCP_TOOL_NAMES.connectionInfo: {
          const payload = await this.getConnectionInfoForRun(context);
          return formatToolResult(payload);
        }
        case MCP_TOOL_NAMES.namespaceList: {
          const payload = {
            namespaces: await this.listNamespacesForRun(context),
          };
          return formatToolResult(payload);
        }
        case MCP_TOOL_NAMES.entityList: {
          const namespace = this.readScopeArg(context, args, true);
          if (!namespace) {
            throw new Error("scope is required");
          }
          const terminology = resolveMCPConnectionTerminology(
            context.connection?.kind,
          );
          const payload = {
            namespace,
            [terminology.scope.primaryParam]: namespace,
            entities: await this.listEntitiesForNamespace(context, namespace),
          };
          return formatToolResult(payload);
        }
        case MCP_TOOL_NAMES.entitySchemaGet: {
          const profile = this.requireActiveConnection(context);
          const entity = dataEntityRefSchema.parse(
            this.readEntityArg(context, args),
          );
          const schema = await this.connectorService.getEntitySchema(
            profile,
            entity,
          );
          return formatToolResult(schema);
        }
        case MCP_TOOL_NAMES.entityRead: {
          const profile = this.requireActiveConnection(context);
          const input = this.parseReadEntityInput(
            args,
            this.readEntityArg(context, args),
          );
          const page = await this.connectorService.readEntity(profile, input);
          return formatToolResult(page);
        }
        case MCP_TOOL_NAMES.sqlExecute: {
          const toolCallId = this.reserveSQLToolCallId(context);
          const query = this.readRequiredArg(args, "query");
          const namespace = this.readScopeArg(context, args, false);
          const execution = await this.executeSQLForRun(
            context,
            toolCallId,
            query,
            namespace,
          );
          const payload = {
            classification: execution.classification,
            result: execution.result,
          };
          return formatToolResult(payload);
        }
        default:
          throw new Error(`unsupported tool '${toolName}'`);
      }
    } catch (error) {
      return formatToolError(error);
    }
  }

  private async executeSQLForRun(
    context: RunContext,
    toolCallId: string,
    query: string,
    namespace?: string,
  ): Promise<{ classification: AgentSQLClassification; result: SQLResult }> {
    const profile = this.requireActiveConnection(context);

    const { classification } = classifySingleSQL(query);

    if (classification === "write") {
      const decision = await this.waitForWriteApproval(
        context,
        toolCallId,
        query,
      );
      if (decision.decision !== "approved") {
        throw new Error(decision.reason || "write SQL rejected by user");
      }
    }

    const result = await this.connectorService.executeSQL(profile, query, {
      namespace,
    });

    if (classification === "write") {
      this.invalidateRunDiscoveryCache(context);
      if (context.connectionId) {
        this.metadataService.markDirty(
          context.connectionId,
          "write_invalidated",
        );
      }
    }

    return {
      classification,
      result,
    };
  }

  private requireActiveConnection(context: RunContext): ConnectionProfile {
    if (!context.connection) {
      throw new Error("no active connection snapshot for this agent run");
    }
    return context.connection;
  }

  private readRequiredArg(args: Record<string, unknown>, key: string): string {
    const value = args[key];
    if (typeof value !== "string" || value.length === 0) {
      throw new Error(`${key} is required`);
    }
    return value;
  }

  private reserveSQLToolCallId(context: RunContext): string {
    context.sqlToolCallCount += 1;
    return makeAgentSQLToolCallId(context.runId, context.sqlToolCallCount);
  }

  private readOptionalArgByKeys(
    args: Record<string, unknown>,
    keys: string[],
  ): string | undefined {
    for (const key of keys) {
      const value = args[key];
      if (typeof value === "string" && value.length > 0) {
        return value;
      }
    }
    return undefined;
  }

  private readScopeArg(
    context: RunContext,
    args: Record<string, unknown>,
    required: boolean,
  ): string | undefined {
    const terminology = resolveMCPConnectionTerminology(
      context.connection?.kind,
    );
    const value = this.readOptionalArgByKeys(
      args,
      getScopeArgKeys(terminology),
    );
    if (value) {
      return value;
    }

    if (required) {
      throw new Error(`${terminology.scope.primaryParam} is required`);
    }

    return undefined;
  }

  private readEntityArg(
    context: RunContext,
    args: Record<string, unknown>,
  ): unknown {
    const terminology = resolveMCPConnectionTerminology(
      context.connection?.kind,
    );
    const keys = getItemArgKeys(terminology);

    for (const key of keys) {
      if (args[key] !== undefined) {
        return args[key];
      }
    }

    throw new Error(`${terminology.item.primaryParam} is required`);
  }

  private parseReadEntityInput(args: Record<string, unknown>, entity: unknown) {
    const limitRaw = args.limit;
    const offsetRaw = args.offset;

    const limitValue =
      typeof limitRaw === "number" && Number.isFinite(limitRaw)
        ? Math.max(1, Math.trunc(limitRaw))
        : ENTITY_READ_DEFAULT_LIMIT;
    const offsetValue =
      typeof offsetRaw === "number" && Number.isFinite(offsetRaw)
        ? Math.max(0, Math.trunc(offsetRaw))
        : 0;

    const input = {
      ...args,
      entity,
      limit: Math.min(limitValue, ENTITY_READ_MAX_LIMIT),
      offset: offsetValue,
    };

    return readEntitySchema.parse(input);
  }

  private getValidCache<T>(entry: CacheEntry<T> | null): T | null {
    if (!entry) {
      return null;
    }
    if (entry.expiresAt <= Date.now()) {
      return null;
    }
    return entry.value;
  }

  private cacheEntry<T>(value: T): CacheEntry<T> {
    return {
      value,
      expiresAt: Date.now() + MCP_CACHE_TTL_MS,
    };
  }

  private invalidateRunDiscoveryCache(context: RunContext): void {
    context.namespaceListCache = null;
    context.entityListCacheByNamespace.clear();
  }

  private async getConnectionInfoForRun(context: RunContext): Promise<{
    connection: {
      id: string;
      name: string;
      kind: string;
    };
    capabilities: unknown;
    version: string;
    terminology: unknown;
  }> {
    const profile = this.requireActiveConnection(context);
    const capabilities =
      this.connectorService.getConnectionCapabilities(profile);
    const terminology = resolveMCPConnectionTerminology(profile.kind);

    let version = "";
    try {
      version = await this.connectorService.getVersion(profile);
    } catch (error) {
      logger.warn(
        `failed to read connection version for MCP: ${String(error)}`,
      );
    }

    return {
      connection: {
        id: profile.id || "",
        name: profile.name || "",
        kind: profile.kind,
      },
      capabilities,
      version,
      terminology: {
        scope: {
          ...terminology.scope,
          acceptedParameters: getScopeArgKeys(terminology),
        },
        item: {
          ...terminology.item,
          acceptedParameters: getItemArgKeys(terminology),
        },
      },
    };
  }

  private async listNamespacesForRun(
    context: RunContext,
  ): Promise<NamespaceToolItem[]> {
    const cached = this.getValidCache(context.namespaceListCache);
    if (cached) {
      return cached;
    }

    const profile = this.requireActiveConnection(context);
    const nodes = await this.connectorService.listExplorerNodes(profile, null);
    const namespaces = nodes
      .filter((node) => node.kind === "namespace")
      .map((node) => {
        const namespace = parseNamespaceNodeId(node.nodeId);
        if (!namespace) {
          return null;
        }
        return {
          namespace,
          nodeId: node.nodeId,
          label: node.label || namespace,
          description: node.description || "",
        } satisfies NamespaceToolItem;
      })
      .filter((item): item is NamespaceToolItem => Boolean(item));

    context.namespaceListCache = this.cacheEntry(namespaces);
    return namespaces;
  }

  private async listEntitiesForNamespace(
    context: RunContext,
    namespace: string,
  ): Promise<EntityToolItem[]> {
    const terminology = resolveMCPConnectionTerminology(
      context.connection?.kind,
    );
    const scopeLabel = terminology.scope.singular;
    const namespaceName = namespace;
    if (namespaceName.length === 0) {
      throw new Error(`${scopeLabel} is required`);
    }

    const namespaces = await this.listNamespacesForRun(context);
    const hasNamespace = namespaces.some(
      (item) => item.namespace === namespaceName,
    );
    if (!hasNamespace) {
      const summary = namespaces.length
        ? namespaces
            .slice(0, 20)
            .map((item) => item.namespace)
            .join(", ")
        : "(none)";
      throw new Error(
        `${scopeLabel} '${namespaceName}' not found; available ${terminology.scope.plural}: ${summary}`,
      );
    }

    const cached = this.getValidCache(
      context.entityListCacheByNamespace.get(namespaceName) || null,
    );
    if (cached) {
      return cached;
    }

    const profile = this.requireActiveConnection(context);
    const parentNodeId = buildNamespaceNodeId(namespaceName);
    const nodes = await this.connectorService.listExplorerNodes(
      profile,
      parentNodeId,
    );
    const entities = nodes
      .filter((node) => Boolean(node.entityRef))
      .map((node) => ({
        label: node.label,
        entityRef: dataEntityRefSchema.parse(node.entityRef),
      }));

    context.entityListCacheByNamespace.set(
      namespaceName,
      this.cacheEntry(entities),
    );
    return entities;
  }

  private async waitForWriteApproval(
    context: RunContext,
    toolCallId: string,
    query: string,
  ): Promise<ApprovalResolution> {
    const approvalId = randomBytes(8).toString("hex");

    const resolution = new Promise<ApprovalResolution>((resolve) => {
      this.pendingApprovals.set(approvalId, {
        runId: context.runId,
        approvalId,
        toolCallId,
        query,
        resolve,
      });
      context.pendingApprovalIds.add(approvalId);
    });

    await this.events.emit(APP_EVENTS.agentSQLApprovalRequested, {
      runId: context.runId,
      toolCallId,
      approvalId,
      query,
      classification: "write",
    });

    return resolution;
  }

  private rejectPendingApprovalsForRun(runId: string, reason: string): void {
    const context = this.runs.get(runId);
    const approvalIds = context
      ? Array.from(context.pendingApprovalIds)
      : Array.from(this.pendingApprovals.values())
          .filter((pending) => pending.runId === runId)
          .map((pending) => pending.approvalId);

    for (const approvalId of approvalIds) {
      const pending = this.pendingApprovals.get(approvalId);
      if (!pending) {
        continue;
      }

      this.pendingApprovals.delete(approvalId);
      pending.resolve({
        decision: "rejected",
        reason,
      });

      void this.events.emit(APP_EVENTS.agentSQLApprovalResolved, {
        runId,
        toolCallId: pending.toolCallId,
        approvalId,
        decision: "rejected",
        reason,
      });
    }

    if (context) {
      context.pendingApprovalIds.clear();
    }
  }
}
