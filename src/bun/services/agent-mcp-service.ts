import { randomBytes } from "node:crypto";
import { join } from "node:path";
import {
  APP_MCP_BEARER_ENV,
  APP_MCP_SERVER_INFO_NAME,
  APP_MCP_SERVER_NAME,
} from "../../shared/app-identity";
import {
  type AgentSQLApprovalDecision,
  type AgentSQLApprovalPreview,
  type AgentSQLApprovalPreviewInput,
  type AgentSQLApprovalResolveInput,
  type AgentSQLClassification,
  APP_EVENTS,
  type ConnectionProfile,
  dataEntityRefSchema,
  makeAgentSQLToolCallId,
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
  type CatalogScopeItem,
  type CatalogTreeScopeItem,
  classifySingleSQL,
  type EntityToolItem,
  formatInfographicResult,
  formatToolError,
  formatToolResult,
  getItemArgKeys,
  getMCPToolDefinitions,
  getScopeArgKeys,
  MCP_CATALOG_ENTITY_LIMIT,
  MCP_CATALOG_SCOPE_LIMIT,
  MCP_TOOL_NAMES,
  resolveMCPConnectionTerminology,
} from "./agent-mcp-tooling";
import type { ConnectorGatewayService } from "./connector-gateway-service";
import { logger } from "./logger-service";
import type { MetadataService } from "./metadata-service";
import type { SchemaContextCacheService } from "./schema-context-cache-service";
import type { SchemaRefreshService } from "./schema-refresh-service";
import type { SQLPreflightService } from "./sql-preflight-service";
import { applyExecutedSQLWriteEffects } from "./sql-write-effects";

const MCP_PATH = "/mcp";
const MCP_PROTOCOL_VERSION = "2025-06-18";
const MCP_CACHE_TTL_MS = 30_000;
const MCP_LOG_CLIP_LIMIT = 600;
const MCP_SSE_HEARTBEAT_MS = 15_000;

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
  scopeListCache: CacheEntry<CatalogScopeItem[]> | null;
  entityListCacheByScope: Map<string, CacheEntry<EntityToolItem[]>>;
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
  description?: string;
  namespace?: string;
  preview?: AgentSQLApprovalPreview;
  resolve: (resolution: ApprovalResolution) => void;
};

function buildMCPHeaders(
  extraHeaders: Record<string, string> = {},
): Record<string, string> {
  return {
    "content-type": "application/json; charset=utf-8",
    "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
    ...extraHeaders,
  };
}

function jsonResponse(
  status: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: buildMCPHeaders(extraHeaders),
  });
}

function clipForMCPLog(input: string, limit = MCP_LOG_CLIP_LIMIT): string {
  if (input.length <= limit) {
    return input;
  }

  return `${input.slice(0, limit - 16)}...<truncated>`;
}

function summarizeForMCPLog(value: unknown): string {
  if (value === undefined) {
    return "";
  }

  if (typeof value === "string") {
    return clipForMCPLog(value);
  }

  try {
    return clipForMCPLog(JSON.stringify(value));
  } catch {
    return clipForMCPLog(String(value));
  }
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
    private readonly schemaContextCacheService: SchemaContextCacheService,
    private readonly schemaRefreshService: SchemaRefreshService,
    private readonly sqlPreflightService: SQLPreflightService,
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
      scopeListCache: null,
      entityListCacheByScope: new Map(),
    };

    this.runs.set(runId, context);
    this.tokenToRun.set(token, runId);
    logger.info(
      `[agent:mcp:${runId}] registered connection=${connectionId || "none"} kind=${connection?.kind || "none"}`,
    );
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
    logger.info(
      `[agent:mcp:${runId}] revoked pendingApprovals=${context.pendingApprovalIds.size}`,
    );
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

  async previewApproval(
    input: AgentSQLApprovalPreviewInput,
  ): Promise<AgentSQLApprovalPreview> {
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

    if (pending.preview) {
      return pending.preview;
    }

    const profile = this.requireActiveConnection(context);
    const preview = await this.sqlPreflightService.previewSQLImpact(
      profile,
      pending.query,
      {
        namespace: pending.namespace,
      },
    );

    pending.preview = preview;
    return preview;
  }

  private ensureServer(): void {
    if (this.server) {
      return;
    }

    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      idleTimeout: 0,
      fetch: (request) => this.handleRequest(request),
    });

    logger.info(`agent MCP bridge listening on ${this.getMCPURL()}`);
  }

  private async handleRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const authHeader = request.headers.get("authorization") || "";
    const hasBearer = authHeader.startsWith("Bearer ");
    logger.info(
      `[agent:mcp] http method=${request.method} path=${url.pathname} accept=${request.headers.get("accept") || ""} contentType=${request.headers.get("content-type") || ""} protocol=${request.headers.get("mcp-protocol-version") || ""} session=${request.headers.get("mcp-session-id") ? "present" : "none"} auth=${hasBearer ? "bearer" : "missing"}`,
    );
    if (url.pathname !== MCP_PATH) {
      return jsonResponse(404, {
        error: "not found",
      });
    }

    const auth = this.getRunContextFromRequest(request);
    const context = auth.context;
    if (!context) {
      logger.warn(`[agent:mcp] unauthorized reason=${auth.reason}`);
      return jsonResponse(401, {
        error: "unauthorized",
      });
    }

    if (request.method === "GET") {
      this.server?.timeout(request, 0);
      logger.info(`[agent:mcp:${context.runId}] opening GET SSE stream`);
      return this.createSSEStreamResponse(context, request);
    }

    if (request.method === "DELETE") {
      logger.info(`[agent:mcp:${context.runId}] accepted DELETE session close`);
      return new Response(null, {
        status: 204,
        headers: {
          "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        },
      });
    }

    if (request.method !== "POST") {
      logger.warn(
        `[agent:mcp:${context.runId}] method not allowed method=${request.method}`,
      );
      return jsonResponse(405, {
        error: "method not allowed",
      });
    }

    let rpcRequest: JSONRPCRequest;
    try {
      rpcRequest = (await request.json()) as JSONRPCRequest;
    } catch {
      logger.warn(`[agent:mcp:${context.runId}] invalid JSON body`);
      return jsonResponse(400, {
        error: "invalid json body",
      });
    }

    if (
      !rpcRequest ||
      rpcRequest.jsonrpc !== "2.0" ||
      typeof rpcRequest.method !== "string"
    ) {
      logger.warn(
        `[agent:mcp:${context.runId}] invalid JSON-RPC payload payload=${summarizeForMCPLog(rpcRequest)}`,
      );
      const invalid = this.rpcErrorResponse(
        null,
        -32600,
        "invalid JSON-RPC request",
      );
      return jsonResponse(400, invalid);
    }

    const hasId = Object.prototype.hasOwnProperty.call(rpcRequest, "id");
    const requestId = hasId ? String(rpcRequest.id ?? "null") : "notification";
    logger.info(
      `[agent:mcp:${context.runId}] rpc method=${rpcRequest.method} id=${requestId} params=${summarizeForMCPLog(rpcRequest.params)}`,
    );

    try {
      const result = await this.handleRPCMethod(
        context,
        rpcRequest.method,
        rpcRequest.params,
      );

      if (!hasId) {
        logger.info(
          `[agent:mcp:${context.runId}] rpc completed method=${rpcRequest.method} id=${requestId} status=accepted`,
        );
        return new Response(null, {
          status: 202,
          headers: buildMCPHeaders(),
        });
      }

      logger.info(
        `[agent:mcp:${context.runId}] rpc completed method=${rpcRequest.method} id=${requestId} status=ok`,
      );
      const responseHeaders: Record<string, string> =
        rpcRequest.method === "initialize"
          ? {
              "MCP-Session-Id": context.runId,
            }
          : {};
      return jsonResponse(
        200,
        {
          jsonrpc: "2.0",
          id: rpcRequest.id ?? null,
          result,
        } satisfies JSONRPCResponse,
        responseHeaders,
      );
    } catch (error) {
      const errorText =
        error instanceof Error
          ? error.message
          : String(error ?? "unknown error");
      logger.warn(
        `[agent:mcp:${context.runId}] rpc failed method=${rpcRequest.method} id=${requestId} error=${clipForMCPLog(errorText)}`,
      );
      if (!hasId) {
        return new Response(null, {
          status: 202,
          headers: buildMCPHeaders(),
        });
      }

      const response = this.rpcErrorResponse(
        rpcRequest.id ?? null,
        -32000,
        errorText,
      );
      return jsonResponse(200, response);
    }
  }

  private createSSEStreamResponse(
    context: RunContext,
    request: Request,
  ): Response {
    const encoder = new TextEncoder();
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const send = (chunk: string) => {
          controller.enqueue(encoder.encode(chunk));
        };

        // Prime the stream with a resumable event id and empty payload.
        send(`id: ${Date.now()}\ndata:\n\n`);
        heartbeat = setInterval(() => {
          try {
            send(`: keepalive ${Date.now()}\n\n`);
          } catch {
            if (heartbeat) {
              clearInterval(heartbeat);
              heartbeat = null;
            }
          }
        }, MCP_SSE_HEARTBEAT_MS);

        request.signal.addEventListener(
          "abort",
          () => {
            if (heartbeat) {
              clearInterval(heartbeat);
              heartbeat = null;
            }
            try {
              controller.close();
            } catch {
              // Ignore stream close races.
            }
            logger.info(`[agent:mcp:${context.runId}] GET SSE stream closed`);
          },
          { once: true },
        );
      },
      cancel: () => {
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        ...buildMCPHeaders({
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        }),
      },
    });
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

  private getRunContextFromRequest(request: Request): {
    context: RunContext | null;
    reason: string;
  } {
    const authHeader = request.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : "";

    if (!token) {
      return {
        context: null,
        reason: "missing_bearer_token",
      };
    }

    const runId = this.tokenToRun.get(token);
    if (!runId) {
      return {
        context: null,
        reason: "unknown_bearer_token",
      };
    }

    const context = this.runs.get(runId) || null;
    return {
      context,
      reason: context ? "" : "run_context_missing",
    };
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
            name: APP_MCP_SERVER_INFO_NAME,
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
        const tools = getMCPToolDefinitions(context.connection?.kind);
        logger.info(
          `[agent:mcp:${context.runId}] tools.list kind=${context.connection?.kind || "none"} tools=${tools.map((tool) => tool.name).join(",")}`,
        );
        return {
          tools,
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
    const startedAt = Date.now();
    logger.info(
      `[agent:mcp:${context.runId}] tool.call name=${toolName || "unknown"} connection=${context.connectionId || "none"} kind=${context.connection?.kind || "none"} args=${summarizeForMCPLog(args)}`,
    );

    try {
      let result: unknown;
      switch (toolName) {
        case MCP_TOOL_NAMES.connectionInfo: {
          const payload = await this.getConnectionInfoForRun(context);
          result = formatToolResult(payload);
          break;
        }
        case MCP_TOOL_NAMES.catalogBrowse: {
          const scope = this.readScopeArg(context, args, false);
          const payload = await this.browseCatalogForRun(context, scope);
          result = formatToolResult(payload);
          break;
        }
        case MCP_TOOL_NAMES.entitySchemaGet: {
          const profile = this.requireActiveConnection(context);
          const entity = await this.resolveEntityRefForSchema(context, args);
          const schema = await this.connectorService.getEntitySchema(
            profile,
            entity,
          );
          if (context.connectionId) {
            await this.schemaContextCacheService.recordEntitySchema(
              context.connectionId,
              schema,
            );
          }
          result = formatToolResult(schema);
          break;
        }
        case MCP_TOOL_NAMES.sqlExecute: {
          const toolCallId = this.reserveSQLToolCallId(context);
          const query = this.readRequiredArg(args, "query");
          const description = this.readOptionalArgByKeys(args, ["description"]);
          const namespace = this.readScopeArg(context, args, false);
          const execution = await this.executeSQLForRun(
            context,
            toolCallId,
            query,
            description,
            namespace,
          );
          const payload = {
            classification: execution.classification,
            result: execution.result,
          };
          result = formatToolResult(payload);
          break;
        }
        case MCP_TOOL_NAMES.presentInfographic: {
          const syntax = this.readRequiredArg(args, "syntax").trim();
          const reason = this.readOptionalArgByKeys(args, ["reason"]);
          if (!syntax) {
            throw new Error("syntax is required");
          }
          result = formatInfographicResult({
            ok: true,
            syntax,
            reason,
          });
          break;
        }
        default:
          throw new Error(`unsupported tool '${toolName}'`);
      }
      logger.info(
        `[agent:mcp:${context.runId}] tool.completed name=${toolName} elapsedMs=${Date.now() - startedAt}`,
      );
      return result;
    } catch (error) {
      const errorText =
        error instanceof Error
          ? error.message
          : String(error ?? "unknown error");
      logger.warn(
        `[agent:mcp:${context.runId}] tool.failed name=${toolName || "unknown"} elapsedMs=${Date.now() - startedAt} error=${clipForMCPLog(errorText)}`,
      );
      return formatToolError(error);
    }
  }

  private async executeSQLForRun(
    context: RunContext,
    toolCallId: string,
    query: string,
    description?: string,
    namespace?: string,
  ): Promise<{ classification: AgentSQLClassification; result: SQLResult }> {
    const profile = this.requireActiveConnection(context);

    const analysis = classifySingleSQL(query);
    const { classification } = analysis;

    if (classification === "write") {
      const decision = await this.waitForWriteApproval(
        context,
        toolCallId,
        query,
        description,
        namespace,
      );
      if (decision.decision !== "approved") {
        throw new Error(decision.reason || "write SQL rejected by user");
      }
    }

    const result = await this.connectorService.executeSQL(profile, query, {
      namespace,
    });

    await applyExecutedSQLWriteEffects({
      connectionId: context.connectionId,
      profileOverride: profile,
      query,
      metadataService: this.metadataService,
      schemaContextCacheService: this.schemaContextCacheService,
      schemaRefreshService: this.schemaRefreshService,
      onWrite: () => {
        this.invalidateRunDiscoveryCache(context);
      },
      analysis,
    });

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

  private readItemArg(
    context: RunContext,
    args: Record<string, unknown>,
    required: boolean,
  ): string | undefined {
    const terminology = resolveMCPConnectionTerminology(
      context.connection?.kind,
    );
    const keys = getItemArgKeys(terminology);
    const value = this.readOptionalArgByKeys(args, keys);
    if (value) {
      return value;
    }

    if (required) {
      throw new Error(`${terminology.item.primaryParam} is required`);
    }

    return undefined;
  }

  private async resolveEntityRefForSchema(
    context: RunContext,
    args: Record<string, unknown>,
  ) {
    const profile = this.requireActiveConnection(context);
    const terminology = resolveMCPConnectionTerminology(profile.kind);
    const scope = this.readScopeArg(context, args, true);
    const itemName = this.readItemArg(context, args, true);
    if (!scope || !itemName) {
      throw new Error("scope and table are required");
    }
    const entities = await this.listEntitiesForScope(context, scope, {
      skipValidation: true,
    });
    const matched = entities.find((item) => item.entityRef.name === itemName);

    if (!matched) {
      const summary = entities.length
        ? entities
            .slice(0, 20)
            .map((item) => item.entityRef.name)
            .join(", ")
        : "(none)";
      throw new Error(
        `${terminology.item.singular} '${itemName}' not found in ${terminology.scope.singular} '${scope}'; available ${terminology.item.plural}: ${summary}`,
      );
    }

    return dataEntityRefSchema.parse({
      ...matched.entityRef,
      connectorKind: profile.kind,
      namespace: scope,
      name: itemName,
    });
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
    context.scopeListCache = null;
    context.entityListCacheByScope.clear();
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

  private async listScopesForRun(
    context: RunContext,
  ): Promise<CatalogScopeItem[]> {
    const cached = this.getValidCache(context.scopeListCache);
    if (cached) {
      return cached;
    }

    const profile = this.requireActiveConnection(context);
    const nodes = await this.connectorService.listExplorerNodes(profile, null);
    const scopes = nodes
      .filter((node) => node.kind === "namespace")
      .map((node) => {
        const scope = parseNamespaceNodeId(node.nodeId);
        if (!scope) {
          return null;
        }
        return {
          scope,
          nodeId: node.nodeId,
          label: node.label || scope,
          description: node.description || "",
        } satisfies CatalogScopeItem;
      })
      .filter((item): item is CatalogScopeItem => Boolean(item));

    context.scopeListCache = this.cacheEntry(scopes);
    return scopes;
  }

  private async listEntitiesForScope(
    context: RunContext,
    scope: string,
    options?: {
      skipValidation?: boolean;
    },
  ): Promise<EntityToolItem[]> {
    const terminology = resolveMCPConnectionTerminology(
      context.connection?.kind,
    );
    if (scope.length === 0) {
      throw new Error(`${terminology.scope.singular} is required`);
    }

    if (!options?.skipValidation) {
      const scopes = await this.listScopesForRun(context);
      const hasScope = scopes.some((item) => item.scope === scope);
      if (!hasScope) {
        const summary = scopes.length
          ? scopes
              .slice(0, 20)
              .map((item) => item.scope)
              .join(", ")
          : "(none)";
        throw new Error(
          `${terminology.scope.singular} '${scope}' not found; available ${terminology.scope.plural}: ${summary}`,
        );
      }
    }

    const cached = this.getValidCache(
      context.entityListCacheByScope.get(scope) || null,
    );
    if (cached) {
      return cached;
    }

    const profile = this.requireActiveConnection(context);
    const parentNodeId = buildNamespaceNodeId(scope);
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

    context.entityListCacheByScope.set(scope, this.cacheEntry(entities));
    return entities;
  }

  private async browseCatalogForRun(
    context: RunContext,
    scope?: string,
  ): Promise<
    | {
        mode: "scope";
        scope: string;
        label: string;
        truncated: boolean;
        entityCount: number;
        entities: EntityToolItem[];
      }
    | {
        mode: "tree";
        truncated: boolean;
        scopeCount: number;
        entityCount: number;
        scopes: CatalogTreeScopeItem[];
      }
  > {
    if (scope) {
      const scopes = await this.listScopesForRun(context);
      const scopeItem = scopes.find((item) => item.scope === scope);
      if (!scopeItem) {
        const terminology = resolveMCPConnectionTerminology(
          context.connection?.kind,
        );
        const summary = scopes.length
          ? scopes
              .slice(0, 20)
              .map((item) => item.scope)
              .join(", ")
          : "(none)";
        throw new Error(
          `${terminology.scope.singular} '${scope}' not found; available ${terminology.scope.plural}: ${summary}`,
        );
      }

      const entities = await this.listEntitiesForScope(context, scope, {
        skipValidation: true,
      });
      return {
        mode: "scope",
        scope,
        label: scopeItem.label,
        truncated: entities.length > MCP_CATALOG_ENTITY_LIMIT,
        entityCount: Math.min(entities.length, MCP_CATALOG_ENTITY_LIMIT),
        entities: entities.slice(0, MCP_CATALOG_ENTITY_LIMIT),
      };
    }

    const allScopes = await this.listScopesForRun(context);
    const scopes = allScopes.slice(0, MCP_CATALOG_SCOPE_LIMIT);
    const treeScopes: CatalogTreeScopeItem[] = [];
    let entityCount = 0;
    let remainingEntitySlots = MCP_CATALOG_ENTITY_LIMIT;
    let truncated = allScopes.length > scopes.length;

    for (const scopeItem of scopes) {
      if (remainingEntitySlots <= 0) {
        truncated = true;
        treeScopes.push({
          ...scopeItem,
          entities: [],
          truncated: true,
          entityCount: 0,
        });
        continue;
      }

      const entities = await this.listEntitiesForScope(
        context,
        scopeItem.scope,
        {
          skipValidation: true,
        },
      );
      const visibleEntities = entities.slice(0, remainingEntitySlots);
      const scopeTruncated = visibleEntities.length < entities.length;

      entityCount += visibleEntities.length;
      remainingEntitySlots -= visibleEntities.length;
      truncated = truncated || scopeTruncated;
      treeScopes.push({
        ...scopeItem,
        entities: visibleEntities,
        truncated: scopeTruncated,
        entityCount: visibleEntities.length,
      });
    }

    return {
      mode: "tree",
      truncated,
      scopeCount: scopes.length,
      entityCount,
      scopes: treeScopes,
    };
  }

  private async waitForWriteApproval(
    context: RunContext,
    toolCallId: string,
    query: string,
    description?: string,
    namespace?: string,
  ): Promise<ApprovalResolution> {
    const approvalId = randomBytes(8).toString("hex");

    const resolution = new Promise<ApprovalResolution>((resolve) => {
      this.pendingApprovals.set(approvalId, {
        runId: context.runId,
        approvalId,
        toolCallId,
        query,
        description,
        namespace,
        resolve,
      });
      context.pendingApprovalIds.add(approvalId);
    });

    await this.events.emit(APP_EVENTS.agentSQLApprovalRequested, {
      runId: context.runId,
      toolCallId,
      approvalId,
      query,
      description,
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
