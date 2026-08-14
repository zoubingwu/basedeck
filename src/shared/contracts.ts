import type { SqlLanguage } from "sql-formatter";
import { z } from "zod";
import type { AppErrorCode } from "./app-errors";

export { CONFIG_DIR_NAME } from "./app-identity";
export const CONFIG_FILE_NAME = "config.json";
export const AGENT_DIR_NAME = ".agents";
export const AGENT_SKILLS_DIR_NAME = "skills";

export const DEFAULT_THEME_MODE = "system";
export const DEFAULT_BASE_THEME = "solar-dusk";
export const DEFAULT_WINDOW_WIDTH = 1024;
export const DEFAULT_WINDOW_HEIGHT = 768;
export const DEFAULT_WINDOW_X = -1;
export const DEFAULT_WINDOW_Y = -1;
export const DEFAULT_AGENT_PROVIDER = "codex";

export const DEFAULT_SQL_FORMATTER_LANGUAGE: SqlLanguage = "sql";

export const CONNECTOR_KINDS = [
  "mysql",
  "tidb",
  "postgres",
  "sqlite",
  "bigquery",
  "d1",
] as const;

export type ConnectorKind = (typeof CONNECTOR_KINDS)[number];

const CONNECTOR_KIND_SET = new Set<ConnectorKind>(CONNECTOR_KINDS);

export function isConnectorKind(input: string): input is ConnectorKind {
  return CONNECTOR_KIND_SET.has(input as ConnectorKind);
}

export const SQL_FORMATTER_LANGUAGE_BY_CONNECTOR_KIND = {
  postgres: "postgresql",
  mysql: "mysql",
  tidb: "tidb",
  sqlite: "sqlite",
  d1: "sqlite",
  bigquery: "bigquery",
} as const satisfies Record<ConnectorKind, SqlLanguage>;

export function getSQLFormatterLanguage(
  connectorKind?: string | null,
): SqlLanguage {
  if (!connectorKind) {
    return DEFAULT_SQL_FORMATTER_LANGUAGE;
  }

  const normalized = connectorKind.trim().toLowerCase();
  return isConnectorKind(normalized)
    ? SQL_FORMATTER_LANGUAGE_BY_CONNECTOR_KIND[normalized]
    : DEFAULT_SQL_FORMATTER_LANGUAGE;
}

export type ConnectorCategory = "sql" | "analytics" | "nosql" | "file";
export type ExplorerNodeKind = "root" | "group" | "namespace" | "entity";
export type ConnectorFieldType =
  | "text"
  | "password"
  | "number"
  | "boolean"
  | "select"
  | "file"
  | "textarea";

export interface NullString {
  String: string;
  Valid: boolean;
}

export interface ThemeSettings {
  mode: string;
  baseTheme: string;
}

export interface WindowSettings {
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  isMaximized?: boolean;
}

export interface ShellSettings {
  windowsTrayNoticeShown?: boolean;
}

export interface TelemetrySettings {
  enabled: boolean;
}

export interface TelemetryState extends TelemetrySettings {
  installationId?: string;
  lastReportAttemptAt?: string;
  lastSuccessfulReportAt?: string;
}

export const TELEMETRY_PLATFORMS = ["darwin", "win32", "linux"] as const;
export type TelemetryPlatform = (typeof TELEMETRY_PLATFORMS)[number];

export interface TelemetryPingPayload {
  installationId: string;
  appVersion: string;
  platform: TelemetryPlatform;
  arch: string;
}

export type AgentProvider = "codex" | "claude";
export type AgentProviderAvailability = Record<AgentProvider, boolean>;

export const MCP_TOOL_NAMES = {
  connectionInfo: "get_connection_info",
  catalogBrowse: "browse_catalog",
  entitySchemaGet: "get_entity_schema",
  sqlExecute: "execute_sql",
  presentInfographic: "present_infographic",
} as const;

export type MCPToolName = (typeof MCP_TOOL_NAMES)[keyof typeof MCP_TOOL_NAMES];

const MCP_TOOL_NAME_SET = new Set<MCPToolName>(Object.values(MCP_TOOL_NAMES));

// https://platform.claude.com/docs/en/agent-sdk/custom-tools#tool-name-format
export function formatClaudeMCPToolName(
  serverName: string,
  toolName: MCPToolName,
): string {
  return `mcp__${serverName}__${toolName}`;
}

export function normalizeAgentToolName(toolName: string): string {
  const trimmed = toolName.trim();
  if (!trimmed) {
    return "";
  }

  if (!trimmed.startsWith("mcp__")) {
    return trimmed;
  }

  const parts = trimmed.split("__");
  return parts.at(-1)?.trim() || trimmed;
}

export function normalizeMCPToolName(toolName: string): MCPToolName | "" {
  const normalized = normalizeAgentToolName(toolName);
  return MCP_TOOL_NAME_SET.has(normalized as MCPToolName)
    ? (normalized as MCPToolName)
    : "";
}

export interface AgentSettings {
  provider: AgentProvider;
}

export interface InfographicPresentationInput {
  syntax: string;
  reason?: string;
}

export interface InfographicPresentationOutput {
  ok: true;
  syntax: string;
  reason?: string;
}

export type LicenseTier = "community" | "pro";
export type LicenseSource = "lemon" | "founder";
export type LicenseStatus =
  | "none"
  | "active"
  | "invalid"
  | "disabled"
  | "refunded";

export interface LicenseSettings {
  licenseKey?: string;
  instanceId?: string;
  status?: LicenseStatus;
  updatesUntil?: string;
  lastValidatedAt?: string;
  currentVersionAllowed?: boolean;
  licenseSource?: LicenseSource;
  isLifetime?: boolean;
}

export interface DesktopLicenseState {
  tier: LicenseTier;
  status: LicenseStatus;
  licenseKey: string;
  instanceId: string;
  updatesUntil: string | null;
  lastValidatedAt: string | null;
  currentVersionAllowed: boolean | null;
  licenseSource: LicenseSource | null;
  isLifetime: boolean;
  devBypassesLicenseChecks: boolean;
}

export interface ConnectorFormFieldOption {
  label: string;
  value: string;
}

export interface ConnectorFormField {
  key: string;
  label: string;
  type: ConnectorFieldType;
  required?: boolean;
  placeholder?: string;
  description?: string;
  secret?: boolean;
  defaultValue?: string | number | boolean;
  options?: ConnectorFormFieldOption[];
}

export interface ConnectorCapabilities {
  supportsSqlExecution: boolean;
  supportsSchemaInspection: boolean;
  supportsPagination: boolean;
  supportsMetadataExtraction: boolean;
}

export interface ConnectorManifest {
  kind: ConnectorKind;
  label: string;
  category: ConnectorCategory;
  capabilities: ConnectorCapabilities;
  formFields: ConnectorFormField[];
}

export interface ConnectionProfile {
  id?: string;
  name?: string;
  kind: ConnectorKind;
  options: Record<string, unknown>;
  lastUsed?: string;
}

export interface EncryptedPayload {
  version: number;
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface StoredConnectionProfile extends ConnectionProfile {
  encryptedOptions?: Record<string, EncryptedPayload>;
}

export interface DataEntityRef {
  connectorKind: ConnectorKind;
  entityType: string;
  namespace?: string;
  namespaceDisplayName?: string;
  name: string;
  nodeId?: string;
}

export interface ExplorerNode {
  nodeId: string;
  parentNodeId: string | null;
  kind: ExplorerNodeKind;
  label: string;
  expandable: boolean;
  description?: string;
  entityRef?: DataEntityRef;
}

export interface ForeignKey {
  name: string;
  columnNames: string[];
  refTableName: string;
  refColumnNames: string[];
}

export interface Index {
  name: string;
  columnNames: string[];
  isUnique: boolean;
}

export interface RelationalTraits {
  namespace: string;
  tableType: "table" | "view" | "external";
  primaryKey?: string[];
  foreignKeys?: ForeignKey[];
  indexes?: Index[];
}

export interface EntityField {
  name: string;
  type: string;
  nullable?: boolean;
  primaryKey?: boolean;
  description?: string;
}

export interface EntitySchema {
  entity: DataEntityRef;
  fields: EntityField[];
  relationalTraits?: RelationalTraits;
}

export interface ReadEntityInput {
  entity: DataEntityRef;
  limit: number;
  offset?: number;
  cursor?: string;
}

export interface EntityDataPage {
  entity: DataEntityRef;
  fields: EntityField[];
  rows: Record<string, unknown>[];
  totalRows?: number;
  nextCursor?: string;
}

export interface SQLResult {
  columns?: string[];
  rows?: Record<string, unknown>[];
  rowsAffected?: number;
  lastInsertId?: number;
  message?: string;
}

export interface SavedQuerySummary {
  id: string;
  title: string;
  fileName: string;
  updatedAt: string;
}

export interface SavedQueryDetail extends SavedQuerySummary {
  sql: string;
  classification: AgentSQLClassification;
}

export interface EntityMetadata extends EntitySchema {
  key: string;
  label: string;
  dbComment?: string;
  aiDescription?: string;
}

export type MetadataIndexState = "empty" | "ready" | "partial" | "stale";

export type MetadataDirtyReason = "write_invalidated" | "manual_force";

export interface MetadataIndexStatus {
  storage: "memory";
  state: MetadataIndexState;
  entityCap: number;
  indexedEntityCount: number;
  discoveredEntityCount: number;
  dirtyReason?: MetadataDirtyReason;
}

export interface ConnectionMetadata {
  connectionId: string;
  connectionName: string;
  lastExtracted: string;
  version?: string;
  indexStatus: MetadataIndexStatus;
  explorer: ExplorerNode[];
  entities: Record<string, EntityMetadata>;
}

export interface ConfigData {
  connections: Record<string, StoredConnectionProfile>;
  appearance?: ThemeSettings;
  window?: WindowSettings;
  agent?: AgentSettings;
  license?: LicenseSettings;
  shell?: ShellSettings;
  telemetry?: TelemetryState;
}

export interface DescriptionTarget {
  type: "entity" | "field";
  entityKey: string;
  fieldName?: string;
}

export interface ExtractMetadataInput {
  connectionId?: string;
  force?: boolean;
  scopeNodeId?: string;
}

export interface ExecuteSQLInput {
  query: string;
  namespace?: string;
}

export interface SaveSavedQueryInput {
  sql: string;
  title?: string;
}

export interface AppRpcError {
  code: AppErrorCode | string;
  message: string;
  details?: unknown;
}

export interface AgentRunUIContext {
  explorerMarkdown?: string;
}

export interface StartAgentRunInput {
  prompt: string;
  activeEntity?: DataEntityRef;
  conversation?: AgentConversationHandle;
  uiContext?: AgentRunUIContext;
}

export interface StartAgentRunOutput {
  runId: string;
}

export interface CancelAgentRunInput {
  runId: string;
}

export type AgentSQLClassification = "read" | "write";
export type AgentSQLStatementKind =
  | "read"
  | "write_dml"
  | "write_ddl"
  | "transaction_or_session"
  | "unknown";
export type AgentSQLRiskLevel = "low" | "medium" | "high";

export type AgentSQLApprovalDecision = "approved" | "rejected";

export interface AgentSQLApprovalPreviewInput {
  runId: string;
  approvalId: string;
}

export interface AgentSQLApprovalPreview {
  connectorKind: ConnectorKind;
  classification: AgentSQLClassification;
  statementKind: AgentSQLStatementKind;
  riskLevel: AgentSQLRiskLevel;
  summary: string;
  targets: string[];
  warnings: string[];
  estimatedRows?: number;
  planSummary?: string[];
}

export interface AgentConversationHandle {
  provider: AgentProvider;
  sessionId: string;
}

export interface AgentConversationSnapshotMessage {
  id: string;
  kind: "user" | "assistant";
  content: string;
  createdAt: number;
}

export type AgentConversationSnapshotToolCallStatus =
  | "running"
  | "completed"
  | "failed";

export interface AgentConversationSnapshotSQLToolCall {
  id: string;
  kind: "sql-tool-call";
  itemId: string;
  toolName: typeof MCP_TOOL_NAMES.sqlExecute;
  sql: string;
  description?: string;
  scope?: string;
  classification?: AgentSQLClassification;
  status: AgentConversationSnapshotToolCallStatus;
  startedAt: number;
  completedAt?: number;
  result?: SQLResult;
  error?: string;
}

export interface AgentConversationSnapshotMCPToolCall {
  id: string;
  kind: "mcp-tool-call";
  itemId: string;
  toolName: Exclude<MCPToolName, typeof MCP_TOOL_NAMES.sqlExecute>;
  input?: Record<string, unknown>;
  status: AgentConversationSnapshotToolCallStatus;
  startedAt: number;
  completedAt?: number;
  outputText?: string;
  error?: string;
}

export type AgentConversationSnapshotItem =
  | AgentConversationSnapshotMessage
  | AgentConversationSnapshotSQLToolCall
  | AgentConversationSnapshotMCPToolCall;

export interface AgentConversationSnapshot {
  conversation: AgentConversationHandle;
  items: AgentConversationSnapshotItem[];
}

export interface AgentToolOutput {
  structuredContent?: Record<string, unknown>;
  contentText?: string;
}

export type AgentRunEvent =
  | {
      kind: "conversation.started";
      conversation: AgentConversationHandle;
    }
  | {
      kind: "message.completed";
      itemId: string;
      role: "assistant";
      text: string;
    }
  | {
      kind: "tool.started";
      itemId: string;
      toolName: string;
      input?: Record<string, unknown>;
    }
  | {
      kind: "tool.completed";
      itemId: string;
      toolName: string;
      status: "completed" | "failed";
      input?: Record<string, unknown>;
      output?: AgentToolOutput;
      error?: string;
    }
  | {
      kind: "log";
      level: "info" | "warn" | "error";
      text: string;
      userFacing: boolean;
    };

export function makeAgentSQLToolCallId(
  runId: string,
  sequence: number,
): string {
  return `${runId}:sql:${sequence}`;
}

export interface AgentSQLApprovalRequestPayload {
  runId: string;
  toolCallId: string;
  approvalId: string;
  query: string;
  description?: string;
  classification: AgentSQLClassification;
}

export interface AgentSQLApprovalResolvedPayload {
  runId: string;
  toolCallId: string;
  approvalId: string;
  decision: AgentSQLApprovalDecision;
  reason?: string;
}

export interface AgentSQLApprovalResolveInput {
  runId: string;
  approvalId: string;
  decision: AgentSQLApprovalDecision;
  reason?: string;
}

export type AgentRunEventSource = "stdout" | "stderr";

export interface AgentRunEventPayload {
  runId: string;
  provider: AgentProvider;
  event: AgentRunEvent;
}

export type AgentRunStatus = "started" | "completed" | "failed" | "cancelled";

export interface AgentRunStatusPayload {
  runId: string;
  status: AgentRunStatus;
  exitCode?: number | null;
  signalCode?: number | null;
  error?: string;
  clearConversation?: boolean;
}

export interface AppUpdateInfo {
  version: string;
  hash: string;
  updateAvailable: boolean;
  updateReady: boolean;
  error: string;
  entitlementLimited?: boolean;
  latestPublicVersion?: string | null;
  updatesUntil?: string | null;
}

export interface AppUpdateLocalInfo {
  version: string;
  hash: string;
  channel: string;
  baseUrl: string;
}

export interface AppUpdateStatusPayload {
  status: string;
  message: string;
  timestamp: number;
  details?: Record<string, unknown>;
}

export const APP_EVENTS = {
  connectionEstablished: "connection:established",
  connectionDisconnected: "connection:disconnected",
  appSettingsRequested: "app:settings:requested",
  appLicenseStateChanged: "app:license:state:changed",
  agentRunEvent: "agent:run:event",
  agentRunStatus: "agent:run:status",
  agentSQLApprovalRequested: "agent:sql:approval:requested",
  agentSQLApprovalResolved: "agent:sql:approval:resolved",
  appUpdateStatus: "app:update:status",
} as const;

export type AppEventName = (typeof APP_EVENTS)[keyof typeof APP_EVENTS];

export interface AppEventPayloadMap {
  "connection:established": ConnectionProfile;
  "connection:disconnected": null;
  "app:settings:requested": null;
  "app:license:state:changed": DesktopLicenseState;
  "agent:run:event": AgentRunEventPayload;
  "agent:run:status": AgentRunStatusPayload;
  "agent:sql:approval:requested": AgentSQLApprovalRequestPayload;
  "agent:sql:approval:resolved": AgentSQLApprovalResolvedPayload;
  "app:update:status": AppUpdateStatusPayload;
}

export const themeSettingsSchema = z.object({
  mode: z.string(),
  baseTheme: z.string(),
});

export const windowSettingsSchema = z.object({
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  x: z.number().int().optional(),
  y: z.number().int().optional(),
  isMaximized: z.boolean().optional(),
});

export const telemetrySettingsSchema = z.object({
  enabled: z.boolean(),
});

export const telemetryInstallationIdSchema = z
  .string()
  .uuid()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );

export const telemetryStateSchema = telemetrySettingsSchema.extend({
  installationId: telemetryInstallationIdSchema.optional(),
  lastReportAttemptAt: z.string().datetime().optional(),
  lastSuccessfulReportAt: z.string().datetime().optional(),
});

export const agentProviderSchema = z.enum(["codex", "claude"]);

export const agentSettingsSchema = z.object({
  provider: agentProviderSchema.default(DEFAULT_AGENT_PROVIDER),
});

export const licenseStatusSchema = z.enum([
  "none",
  "active",
  "invalid",
  "disabled",
  "refunded",
]);

export const licenseSettingsSchema = z.object({
  licenseKey: z.string().min(1).optional(),
  instanceId: z.string().min(1).optional(),
  status: licenseStatusSchema.optional(),
  updatesUntil: z.string().datetime().optional(),
  lastValidatedAt: z.string().datetime().optional(),
  currentVersionAllowed: z.boolean().optional(),
  licenseSource: z.enum(["lemon", "founder"]).optional(),
  isLifetime: z.boolean().optional(),
});

const baseConnectionSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  lastUsed: z.string().optional(),
  kind: z.enum(CONNECTOR_KINDS),
  options: z.record(z.unknown()),
});

export const connectionProfileSchema = baseConnectionSchema;

export const encryptedPayloadSchema = z.object({
  version: z.number().int().positive(),
  iv: z.string().min(1),
  tag: z.string().min(1),
  ciphertext: z.string().min(1),
});

export const storedConnectionProfileSchema = baseConnectionSchema.extend({
  encryptedOptions: z.record(encryptedPayloadSchema).optional(),
});

export function createEmptyDesktopLicenseState(): DesktopLicenseState {
  return {
    tier: "community",
    status: "none",
    licenseKey: "",
    instanceId: "",
    updatesUntil: null,
    lastValidatedAt: null,
    currentVersionAllowed: null,
    licenseSource: null,
    isLifetime: false,
    devBypassesLicenseChecks: false,
  };
}

export function hasEntitledAccess(
  state: Pick<DesktopLicenseState, "tier" | "devBypassesLicenseChecks">,
): boolean {
  return state.tier === "pro" || state.devBypassesLicenseChecks;
}

export function toDesktopLicenseState(
  settings?: LicenseSettings | null,
): DesktopLicenseState {
  const state = createEmptyDesktopLicenseState();
  if (!settings) {
    return state;
  }

  const status = settings.status ?? "none";
  const currentVersionAllowed =
    typeof settings.currentVersionAllowed === "boolean"
      ? settings.currentVersionAllowed
      : null;
  const hasSavedLicense = Boolean(settings.licenseKey?.trim());
  const tier =
    hasSavedLicense && status === "active" && currentVersionAllowed !== false
      ? "pro"
      : "community";

  return {
    tier,
    status,
    licenseKey: settings.licenseKey?.trim() ?? "",
    instanceId: settings.instanceId?.trim() ?? "",
    updatesUntil: settings.updatesUntil ?? null,
    lastValidatedAt: settings.lastValidatedAt ?? null,
    currentVersionAllowed,
    licenseSource: settings.licenseSource ?? null,
    isLifetime: settings.isLifetime ?? false,
    devBypassesLicenseChecks: false,
  };
}

export const executeSQLSchema = z.object({
  query: z.string().min(1),
  namespace: z.string().optional(),
});

export const pickSQLiteFileSchema = z.object({
  currentPath: z.string().optional().default(""),
});

export const pickPrivateKeyFileSchema = z.object({
  currentPath: z.string().optional().default(""),
});

export const pickBigQueryCredentialFileSchema = z.object({
  currentPath: z.string().optional().default(""),
});

export const dataEntityRefSchema = z.object({
  connectorKind: z.enum(CONNECTOR_KINDS),
  entityType: z.string().min(1),
  namespace: z.string().optional(),
  namespaceDisplayName: z.string().optional(),
  name: z.string().min(1),
  nodeId: z.string().optional(),
});

export const listExplorerNodesSchema = z.object({
  parentNodeId: z.string().nullable().optional().default(null),
});

export const readEntitySchema = z.object({
  entity: dataEntityRefSchema,
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative().optional(),
  cursor: z.string().optional(),
});

export const savedQueryIdSchema = z.object({
  savedQueryId: z.string().min(1),
});

export const saveSavedQuerySchema = z.object({
  sql: z.string().min(1),
  title: z.string().optional(),
});

export const getEntitySchemaSchema = z.object({
  entity: dataEntityRefSchema,
});

export const extractMetadataSchema = z.object({
  connectionId: z.string().optional(),
  force: z.boolean().optional().default(false),
  scopeNodeId: z.string().optional().default(""),
});

export const startAgentRunSchema = z.object({
  prompt: z.string().min(1),
  activeEntity: dataEntityRefSchema.optional(),
  conversation: z
    .object({
      provider: agentProviderSchema,
      sessionId: z.string().min(1),
    })
    .optional(),
  uiContext: z
    .object({
      explorerMarkdown: z.string().min(1).optional(),
    })
    .optional(),
});

export const cancelAgentRunSchema = z.object({
  runId: z.string().min(1),
});

export const getLatestAgentConversationSnapshotSchema = z.object({
  provider: agentProviderSchema,
  connectionId: z.string().min(1),
});

export const resolveAgentSQLApprovalSchema = z.object({
  runId: z.string().min(1),
  approvalId: z.string().min(1),
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().optional(),
});

export const previewAgentSQLApprovalSchema = z.object({
  runId: z.string().min(1),
  approvalId: z.string().min(1),
});

export const rpcErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

export const appEventEnvelopeSchema = z.object({
  eventName: z.enum([
    APP_EVENTS.connectionEstablished,
    APP_EVENTS.connectionDisconnected,
    APP_EVENTS.appSettingsRequested,
    APP_EVENTS.appLicenseStateChanged,
    APP_EVENTS.agentRunEvent,
    APP_EVENTS.agentRunStatus,
    APP_EVENTS.agentSQLApprovalRequested,
    APP_EVENTS.agentSQLApprovalResolved,
    APP_EVENTS.appUpdateStatus,
  ]),
  payload: z.unknown().optional().nullable(),
});
