import { asRecord, asString } from "@shared/coercion";
import {
  type AgentProvider,
  type AgentSQLApprovalPreview,
  type AgentSQLRiskLevel,
  type AgentSQLStatementKind,
  MCP_TOOL_NAMES,
} from "@shared/contracts";
import { analyzeSingleSQL } from "@shared/sql-analysis";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckIcon,
  EraserIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  SendHorizonal,
  ShieldAlertIcon,
  ShieldCheckIcon,
  StopCircleIcon,
  XIcon,
} from "lucide-react";
import { KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import TextareaAutosize from "react-textarea-autosize";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { api, type DataEntityRef } from "@/bridge";
import { InfographicToolCallCard } from "@/components/InfographicToolCallCard";
import {
  sqlToolCallStatusBadgeClasses,
  sqlToolCallStatusTextClasses,
} from "@/components/sql-tool-call-status";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useAgentProviderAvailabilityQuery,
  useAgentSettingsQuery,
  useLatestConversationSnapshotQuery,
} from "@/hooks/queries";
import {
  AI_PANEL_AGENT_PROVIDER_OPTIONS,
  getAgentProviderLabel,
  requiresNewSessionForProviderChange,
} from "@/lib/agent-provider";
import { queryKeys } from "@/lib/query-keys";
import { shouldHandleCompletedSQLToolCall } from "@/lib/schema-auto-refresh";
import { formatSQLToolCallError } from "@/lib/sql-tool-call-error";
import { cn } from "@/lib/utils";
import { useAppShellStore } from "@/stores/app-shell-store";
import {
  type AgentMCPToolCall,
  type AgentSQLToolCall,
  useWorkspaceStore,
  type WorkspaceChatMessage,
} from "@/stores/workspace-store";

type AIPanelProps = {
  explorerMarkdown?: string;
  opened?: boolean;
  onCompletedSQLToolCall?: (toolCall: AgentSQLToolCall) => Promise<void> | void;
  selectedEntity?: DataEntityRef | null;
};

function statusBadgeClasses(status: AgentSQLToolCall["status"]): string {
  return sqlToolCallStatusBadgeClasses(status);
}

function statementKindLabel(kind: AgentSQLStatementKind): string {
  switch (kind) {
    case "read":
      return "Read only";
    case "write_dml":
      return "Data change";
    case "write_ddl":
      return "Schema change";
    case "transaction_or_session":
      return "Session or transaction";
    case "unknown":
    default:
      return "Unknown";
  }
}

function riskToneClasses(riskLevel: AgentSQLRiskLevel): string {
  switch (riskLevel) {
    case "low":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    case "medium":
      return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
    case "high":
    default:
      return "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  }
}

function buildApprovalFallback(
  toolCall: AgentSQLToolCall,
  warning?: string,
): {
  summary: string;
  statementKind: AgentSQLStatementKind;
  riskLevel: AgentSQLRiskLevel;
  targets: string[];
  warnings: string[];
} {
  try {
    const analysis = analyzeSingleSQL(toolCall.sql);
    const warnings = warning ? [warning] : [];
    const summary =
      analysis.statementKind === "write_dml"
        ? "This statement modifies existing data."
        : analysis.statementKind === "write_ddl"
          ? "This statement changes database structure or permissions."
          : analysis.statementKind === "transaction_or_session"
            ? "This statement changes transaction or session state."
            : "BaseDeck could not fully inspect the impact before execution.";

    return {
      summary,
      statementKind: analysis.statementKind,
      riskLevel: analysis.statementKind === "write_dml" ? "medium" : "high",
      targets: analysis.targets,
      warnings,
    };
  } catch (error) {
    return {
      summary: "BaseDeck could not inspect the impact before execution.",
      statementKind: "unknown",
      riskLevel: "high",
      targets: [],
      warnings: [
        warning ||
          (error instanceof Error
            ? error.message
            : "preview data is unavailable"),
      ],
    };
  }
}

function resultSummary(toolCall: AgentSQLToolCall): string {
  if (toolCall.error) {
    return formatSQLToolCallError(toolCall.error) || toolCall.error;
  }

  const result = toolCall.result;
  if (!result) {
    if (toolCall.status === "awaiting_approval") {
      return "Awaiting your approval.";
    }

    if (toolCall.status === "running" || toolCall.status === "approved") {
      return "Execution in progress.";
    }

    return "No structured result captured.";
  }

  if (Array.isArray(result.rows)) {
    return `${result.rows.length} row${result.rows.length !== 1 ? "s" : ""} returned`;
  }

  if (typeof result.rowsAffected === "number") {
    return `${result.rowsAffected} row${result.rowsAffected !== 1 ? "s" : ""} affected`;
  }

  if (typeof result.lastInsertId === "number") {
    return `Last insert id ${result.lastInsertId}`;
  }

  return result.message || "Completed";
}

async function resolveSQLApprovalDecision({
  toolCall,
  decision,
  reason,
  appendChatMessage,
  onResolved,
  setResolvingApprovalId,
}: {
  toolCall: AgentSQLToolCall;
  decision: "approved" | "rejected";
  reason: string;
  appendChatMessage: (message: {
    id: string;
    kind: "error";
    content: string;
    runId?: string;
    createdAt?: number;
  }) => void;
  onResolved?: () => void;
  setResolvingApprovalId: (approvalId: string | null) => void;
}) {
  if (!toolCall.approvalId) {
    return;
  }

  setResolvingApprovalId(toolCall.approvalId);

  try {
    await api.agent.resolveSqlApproval({
      runId: toolCall.runId,
      approvalId: toolCall.approvalId,
      decision,
      reason,
    });
    onResolved?.();
  } catch (error) {
    appendChatMessage({
      id: `approval-error:${Date.now()}`,
      kind: "error",
      content:
        error instanceof Error
          ? error.message
          : String(error ?? "failed to resolve approval"),
    });
  } finally {
    setResolvingApprovalId(null);
  }
}

function SQLToolCallCard({
  toolCall,
  resolvingApprovalId,
  reviewingApprovalId,
  onApprove,
  onReview,
  onReject,
  onOpenSnapshot,
}: {
  toolCall: AgentSQLToolCall;
  resolvingApprovalId: string | null;
  reviewingApprovalId: string | null;
  onApprove: (toolCall: AgentSQLToolCall) => void;
  onReview: (toolCall: AgentSQLToolCall) => void;
  onReject: (toolCall: AgentSQLToolCall) => void;
  onOpenSnapshot: (toolCallId: string) => void;
}) {
  const isResolving = resolvingApprovalId === toolCall.approvalId;
  const isReviewing = reviewingApprovalId === toolCall.approvalId;
  const summary = resultSummary(toolCall);

  return (
    <div
      data-testid="ai-panel-sql-tool-call"
      data-tool-call-id={toolCall.id}
      data-tool-call-status={toolCall.status}
      className="overflow-hidden rounded-md border border-border/70 bg-background my-2"
    >
      <pre
        data-testid="ai-panel-sql-tool-call-sql"
        className="force-select-text overflow-auto bg-muted/[0.2] px-3 py-3 font-mono text-[12px] leading-5 whitespace-pre-wrap break-words text-foreground"
      >
        {toolCall.sql}
      </pre>

      <div className="flex justify-between px-2 py-1">
        <div className="flex items-center gap-2">
          <div className={statusBadgeClasses(toolCall.status)}></div>
          <div
            data-testid="ai-panel-sql-tool-call-summary"
            className={cn(
              "force-select-text text-xs whitespace-pre-wrap break-words",
              toolCall.error
                ? sqlToolCallStatusTextClasses(toolCall.status)
                : "text-muted-foreground",
            )}
          >
            {summary}
          </div>
        </div>
        <div className="flex items-center gap-1">
          {toolCall.status === "completed" && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onOpenSnapshot(toolCall.id)}
              className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground"
              data-testid="ai-panel-sql-tool-call-open-snapshot-button"
              data-tool-call-id={toolCall.id}
            >
              <ExternalLinkIcon className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {toolCall.status === "awaiting_approval" && toolCall.approvalId ? (
        <div
          data-testid="ai-panel-sql-tool-call-approval-actions"
          className="px-3 py-2.5 flex flex-wrap items-center gap-2"
        >
          <Button
            size="sm"
            variant="outline"
            disabled={isResolving || isReviewing}
            onClick={() => onReview(toolCall)}
            className="h-7 px-2.5 text-xs"
            data-testid="ai-panel-sql-tool-call-review-button"
            data-tool-call-id={toolCall.id}
          >
            {isReviewing ? (
              <LoaderCircleIcon className="size-3.5 animate-spin" />
            ) : (
              <ShieldCheckIcon className="size-3.5" />
            )}
            Review impact
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={isResolving || isReviewing}
            onClick={() => onApprove(toolCall)}
            className="h-7 px-2.5 text-xs"
            data-testid="ai-panel-sql-tool-call-approve-button"
            data-tool-call-id={toolCall.id}
          >
            <CheckIcon className="size-3.5" />
            Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isResolving || isReviewing}
            onClick={() => onReject(toolCall)}
            className="h-7 px-2.5 text-xs"
            data-testid="ai-panel-sql-tool-call-reject-button"
            data-tool-call-id={toolCall.id}
          >
            <XIcon className="size-3.5" />
            Reject
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function parseToolOutputRecord(
  outputText?: string,
): Record<string, unknown> | null {
  if (!outputText) {
    return null;
  }

  try {
    return asRecord(JSON.parse(outputText));
  } catch {
    return null;
  }
}

function describeEntityInput(input?: Record<string, unknown>): string {
  const entity =
    asRecord(input?.entity) ||
    asRecord(input?.table) ||
    asRecord(input?.entityRef);
  if (!entity) {
    return "";
  }

  const namespace =
    asString(entity.namespace) ||
    asString(entity.database) ||
    asString(entity.schema);
  const name = asString(entity.name);
  if (namespace && name) {
    return `${namespace}.${name}`;
  }

  return name;
}

function describeCatalogScope(input?: Record<string, unknown>): string {
  return (
    asString(input?.database) ||
    asString(input?.namespace) ||
    asString(input?.schema) ||
    ""
  );
}

function mcpToolCallSummary(toolCall: AgentMCPToolCall): string {
  if (toolCall.status === "failed") {
    switch (toolCall.toolName) {
      case MCP_TOOL_NAMES.connectionInfo:
        return "Get connection info failed";
      case MCP_TOOL_NAMES.catalogBrowse:
        return "Browsing catalog failed";
      case MCP_TOOL_NAMES.entitySchemaGet: {
        const entity = describeEntityInput(toolCall.input);
        return entity
          ? `Checking schema for ${entity} failed, ${toolCall.error || "unknown error"}`
          : "Checking schema failed";
      }
      default:
        return "Working...";
    }
  }

  if (toolCall.status === "running") {
    switch (toolCall.toolName) {
      case MCP_TOOL_NAMES.connectionInfo:
        return "Checking connection info...";
      case MCP_TOOL_NAMES.catalogBrowse:
        return "Browsing catalog...";
      case MCP_TOOL_NAMES.entitySchemaGet: {
        const entity = describeEntityInput(toolCall.input);
        return entity
          ? `Checking schema for ${entity}...`
          : "Checking schema...";
      }
      default:
        return "Working...";
    }
  }

  const output = parseToolOutputRecord(toolCall.outputText);

  switch (toolCall.toolName) {
    case MCP_TOOL_NAMES.connectionInfo: {
      const kind = asString(output?.kind) || asString(output?.connectorKind);
      const version = asString(output?.version);
      if (kind && version) {
        return `Checked connection info: ${kind} ${version}`;
      }
      if (kind) {
        return `Checked connection info: ${kind}`;
      }
      return "Checked connection info.";
    }
    case MCP_TOOL_NAMES.catalogBrowse: {
      const scope =
        asString(output?.label) ||
        asString(output?.scope) ||
        describeCatalogScope(toolCall.input);
      const entityCount =
        typeof output?.entityCount === "number"
          ? output.entityCount
          : Array.isArray(output?.entities)
            ? output.entities.length
            : undefined;
      const truncated = output?.truncated === true;
      if (typeof entityCount === "number") {
        return `${entityCount} ${
          entityCount === 1 ? "entity" : "entities"
        }${scope ? ` in ${scope}` : ""}${truncated ? " (truncated)" : ""} found`;
      }
      return truncated ? "Browsed catalog (truncated)." : "Browsed catalog.";
    }
    case MCP_TOOL_NAMES.entitySchemaGet: {
      const fields = Array.isArray(output?.fields) ? output.fields.length : 0;
      const outputEntity = asRecord(output?.entity);
      const entity =
        describeEntityInput(toolCall.input) ||
        describeEntityInput(
          outputEntity ? { entity: outputEntity } : undefined,
        );
      if (fields > 0 && entity) {
        return `Found ${fields} columns in ${entity}`;
      }
      if (fields > 0) {
        return `Found ${fields} columns`;
      }
      return entity ? `Checked schema for ${entity}` : "Checked schema.";
    }
    default:
      return "Completed";
  }
}

function MCPToolCallLine({ toolCall }: { toolCall: AgentMCPToolCall }) {
  if (toolCall.toolName === MCP_TOOL_NAMES.presentInfographic) {
    return <InfographicToolCallCard toolCall={toolCall} />;
  }

  const summary = mcpToolCallSummary(toolCall);

  return (
    <div
      data-testid="ai-panel-mcp-tool-call"
      data-tool-call-id={toolCall.id}
      data-tool-call-status={toolCall.status}
      data-tool-name={toolCall.toolName}
      className="my-2 flex items-center gap-2"
    >
      <div className={statusBadgeClasses(toolCall.status)}></div>
      <div
        data-testid="ai-panel-mcp-tool-call-summary"
        className={cn(
          "min-w-0 flex-1 text-xs whitespace-pre-wrap break-words",
          toolCall.error
            ? sqlToolCallStatusTextClasses(toolCall.status)
            : "text-muted-foreground",
        )}
      >
        {summary}
      </div>
    </div>
  );
}

function renderMarkdownMessage(message: WorkspaceChatMessage) {
  if (
    message.kind !== "assistant" &&
    message.kind !== "user" &&
    message.kind !== "system" &&
    message.kind !== "error"
  ) {
    return null;
  }

  let baseClasses = "my-2 rounded-md break-words text-sm w-full";

  switch (message.kind) {
    case "user":
      return (
        <div
          className={`${baseClasses} select-text! whitespace-pre-wrap border border-border/70 bg-[color-mix(in_srgb,var(--primary)_10%,var(--background))] px-3 py-2.5 text-foreground`}
        >
          {message.content}
        </div>
      );
    case "assistant":
      return (
        <div
          className={`${baseClasses} markdown-body rounded text-sm force-select-text`}
        >
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {message.content}
          </ReactMarkdown>
        </div>
      );
    case "system":
      return (
        <div
          className={`${baseClasses} force-select-text text-center text-xs text-muted-foreground`}
        >
          {message.content}
        </div>
      );
    case "error":
      return (
        <div
          className={`${baseClasses} force-select-text whitespace-pre-wrap text-destructive`}
        >
          {message.content}
        </div>
      );
    default:
      return null;
  }
}

function RunningMessageSkeleton() {
  return (
    <div data-testid="ai-panel-running-skeleton" className="my-2">
      <Skeleton className="mt-2 h-4 w-full rounded-full bg-foreground/30" />
      <Skeleton className="mt-2 h-4 w-3/5 rounded-full bg-foreground/30" />
    </div>
  );
}

export const AIPanel = ({
  explorerMarkdown,
  opened,
  onCompletedSQLToolCall,
  selectedEntity,
}: AIPanelProps) => {
  const queryClient = useQueryClient();
  const [inputValue, setInputValue] = useState("");
  const [maxRows, setMaxRows] = useState(2);
  const [agentProvider, setAgentProvider] = useState<AgentProvider>("codex");
  const [isSavingAgentProvider, setIsSavingAgentProvider] = useState(false);
  const [blockedProvider, setBlockedProvider] = useState<AgentProvider | null>(
    null,
  );
  const [reviewingApprovalId, setReviewingApprovalId] = useState<string | null>(
    null,
  );
  const [resolvingApprovalId, setResolvingApprovalId] = useState<string | null>(
    null,
  );
  const [approvalReviewTarget, setApprovalReviewTarget] =
    useState<AgentSQLToolCall | null>(null);
  const [approvalPreview, setApprovalPreview] =
    useState<AgentSQLApprovalPreview | null>(null);
  const [approvalPreviewError, setApprovalPreviewError] = useState<
    string | null
  >(null);
  const handledCompletedDDLToolCallIdsRef = useRef(new Set<string>());
  const isComposingRef = useRef(false);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const connectionId = useAppShellStore((state) => state.connectionProfile?.id);
  const connectionKind = useAppShellStore(
    (state) => state.connectionProfile?.kind,
  );
  const messages = useWorkspaceStore((state) => state.agentSession.messages);
  const toolCallsById = useWorkspaceStore(
    (state) => state.agentSession.toolCallsById,
  );
  const mcpToolCallsById = useWorkspaceStore(
    (state) => state.agentSession.mcpToolCallsById,
  );
  const conversation = useWorkspaceStore(
    (state) => state.agentSession.conversation,
  );
  const currentRunId = useWorkspaceStore(
    (state) => state.agentSession.currentRunId,
  );
  const isLoading = useWorkspaceStore((state) => state.agentSession.isRunning);
  const appendChatMessage = useWorkspaceStore(
    (state) => state.appendChatMessage,
  );
  const clearAgentSession = useWorkspaceStore(
    (state) => state.clearAgentSession,
  );
  const restoreAgentSessionSnapshot = useWorkspaceStore(
    (state) => state.restoreAgentSessionSnapshot,
  );
  const openSQLSnapshotTab = useWorkspaceStore(
    (state) => state.openSQLSnapshotTab,
  );
  const setAgentRunStarting = useWorkspaceStore(
    (state) => state.setAgentRunStarting,
  );
  const setAgentCurrentRun = useWorkspaceStore(
    (state) => state.setAgentCurrentRun,
  );
  const setAgentIdle = useWorkspaceStore((state) => state.setAgentIdle);
  const attemptedRestoreScopesRef = useRef<Set<string>>(new Set());
  const { data: agentSettings } = useAgentSettingsQuery();
  const { data: agentProviderAvailability } =
    useAgentProviderAvailabilityQuery();
  const restoreScopeKey = `${agentProvider}:${connectionId ?? "none"}`;
  const availableProviderCount = AI_PANEL_AGENT_PROVIDER_OPTIONS.filter(
    (option) => agentProviderAvailability?.[option.value] ?? true,
  ).length;
  const hasAvailableAgentProvider = availableProviderCount > 0;
  const isCurrentProviderAvailable =
    agentProviderAvailability?.[agentProvider] ?? true;
  const canStartAgentRun =
    hasAvailableAgentProvider && isCurrentProviderAvailable;
  const emptyStateText = !hasAvailableAgentProvider
    ? "Install Codex or Claude Code, complete CLI sign-in, then return to use the AI panel."
    : !isCurrentProviderAvailable
      ? `${getAgentProviderLabel(agentProvider)} is not available on this machine. Choose an installed provider to continue.`
      : "Ask the agent to inspect schema, explain data, or execute SQL.";
  const composerHint = !hasAvailableAgentProvider
    ? "Install Codex or Claude Code and complete CLI sign-in on this machine."
    : !isCurrentProviderAvailable
      ? `${getAgentProviderLabel(agentProvider)} is not available on this machine. Choose an installed provider to continue.`
      : "";
  const inputPlaceholder = canStartAgentRun
    ? "Ask anything..."
    : !hasAvailableAgentProvider
      ? "Install Codex or Claude Code to use AI."
      : "Choose an available provider to continue.";
  const shouldRestoreSession =
    Boolean(opened) &&
    Boolean(connectionId) &&
    Boolean(agentSettings) &&
    !isLoading &&
    messages.length === 0 &&
    !attemptedRestoreScopesRef.current.has(restoreScopeKey);
  const { data: latestConversationSnapshot } =
    useLatestConversationSnapshotQuery(agentProvider, connectionId, {
      enabled: shouldRestoreSession,
    });

  useEffect(() => {
    if (!agentSettings) {
      return;
    }

    setAgentProvider(agentSettings.provider);
  }, [agentSettings]);

  const handleOpenSQLSnapshot = (toolCallId: string) => {
    openSQLSnapshotTab(toolCallId);
  };

  const renderedMessages = useMemo(
    () =>
      messages.map((message) => {
        if (message.kind === "mcp-tool-call") {
          const toolCall = mcpToolCallsById[message.toolCallId];
          if (!toolCall) {
            return {
              id: message.id,
              kind: message.kind,
              content: null,
            };
          }

          return {
            id: message.id,
            kind: message.kind,
            content: <MCPToolCallLine toolCall={toolCall} />,
          };
        }

        if (message.kind !== "sql-tool-call") {
          return {
            id: message.id,
            kind: message.kind,
            content: renderMarkdownMessage(message),
          };
        }

        const toolCall = toolCallsById[message.toolCallId];
        if (!toolCall) {
          return {
            id: message.id,
            kind: message.kind,
            content: null,
          };
        }

        return {
          id: message.id,
          kind: message.kind,
          content: (
            <SQLToolCallCard
              toolCall={toolCall}
              resolvingApprovalId={resolvingApprovalId}
              reviewingApprovalId={reviewingApprovalId}
              onApprove={(entry) => {
                void resolveSQLApprovalDecision({
                  toolCall: entry,
                  decision: "approved",
                  reason: "approved by user",
                  appendChatMessage,
                  onResolved: () => {
                    if (approvalReviewTarget?.approvalId === entry.approvalId) {
                      setApprovalReviewTarget(null);
                      setApprovalPreview(null);
                      setApprovalPreviewError(null);
                    }
                  },
                  setResolvingApprovalId,
                });
              }}
              onReview={(entry) => {
                void (async () => {
                  if (!entry.approvalId) {
                    return;
                  }

                  setApprovalReviewTarget(entry);
                  setApprovalPreview(null);
                  setApprovalPreviewError(null);
                  setReviewingApprovalId(entry.approvalId);

                  try {
                    const preview = await api.agent.previewSqlApproval({
                      runId: entry.runId,
                      approvalId: entry.approvalId,
                    });
                    setApprovalPreview(preview);
                  } catch (error) {
                    const message =
                      error instanceof Error
                        ? error.message
                        : String(error ?? "failed to review SQL impact");

                    setApprovalPreviewError(message);
                    if (connectionKind) {
                      const fallback = buildApprovalFallback(entry, message);
                      setApprovalPreview({
                        connectorKind: connectionKind,
                        classification: "write",
                        statementKind: fallback.statementKind,
                        riskLevel: fallback.riskLevel,
                        summary: fallback.summary,
                        targets: fallback.targets,
                        warnings: fallback.warnings,
                      });
                    }
                  } finally {
                    setReviewingApprovalId(null);
                  }
                })();
              }}
              onReject={(entry) => {
                void resolveSQLApprovalDecision({
                  toolCall: entry,
                  decision: "rejected",
                  reason: "rejected by user",
                  appendChatMessage,
                  onResolved: () => {
                    if (approvalReviewTarget?.approvalId === entry.approvalId) {
                      setApprovalReviewTarget(null);
                      setApprovalPreview(null);
                      setApprovalPreviewError(null);
                    }
                  },
                  setResolvingApprovalId,
                });
              }}
              onOpenSnapshot={handleOpenSQLSnapshot}
            />
          ),
        };
      }),
    [
      appendChatMessage,
      handleOpenSQLSnapshot,
      mcpToolCallsById,
      messages,
      reviewingApprovalId,
      resolvingApprovalId,
      toolCallsById,
      connectionKind,
      approvalReviewTarget?.approvalId,
    ],
  );
  const showRunningSkeleton = useMemo(() => {
    if (!isLoading) {
      return false;
    }

    if (!currentRunId) {
      return true;
    }

    return !Object.values(toolCallsById).some(
      (toolCall) =>
        toolCall.runId === currentRunId &&
        toolCall.status === "awaiting_approval",
    );
  }, [currentRunId, isLoading, toolCallsById]);

  useEffect(() => {
    if (!scrollAreaRef.current) {
      return;
    }

    const container = scrollAreaRef.current;
    requestAnimationFrame(() => {
      container.scrollTop = container.scrollHeight;
    });
  }, [renderedMessages, showRunningSkeleton]);

  useEffect(() => {
    requestAnimationFrame(() => {
      setMaxRows(opened ? 10 : 2);
    });
  }, [opened]);

  useEffect(() => {
    if (!latestConversationSnapshot) {
      return;
    }

    attemptedRestoreScopesRef.current.add(restoreScopeKey);
    const session = useWorkspaceStore.getState().agentSession;
    if (session.messages.length > 0 || session.isRunning) {
      return;
    }

    restoreAgentSessionSnapshot(latestConversationSnapshot);
  }, [
    latestConversationSnapshot,
    restoreAgentSessionSnapshot,
    restoreScopeKey,
  ]);

  const closeApprovalReview = () => {
    setApprovalReviewTarget(null);
    setApprovalPreview(null);
    setApprovalPreviewError(null);
  };

  useEffect(() => {
    if (!approvalReviewTarget) {
      return;
    }

    const latest = toolCallsById[approvalReviewTarget.id];
    if (!latest || latest.status !== "awaiting_approval") {
      setApprovalReviewTarget(null);
      setApprovalPreview(null);
      setApprovalPreviewError(null);
    }
  }, [approvalReviewTarget, toolCallsById]);

  useEffect(() => {
    if (!onCompletedSQLToolCall) {
      return;
    }

    for (const toolCall of Object.values(toolCallsById)) {
      if (!currentRunId || toolCall.runId !== currentRunId) {
        continue;
      }

      if (
        shouldHandleCompletedSQLToolCall(
          handledCompletedDDLToolCallIdsRef.current,
          toolCall,
        )
      ) {
        void Promise.resolve(onCompletedSQLToolCall(toolCall)).catch(
          () => null,
        );
      }
    }
  }, [currentRunId, onCompletedSQLToolCall, toolCallsById]);

  const handleExecuteReviewedSQL = async () => {
    if (!approvalReviewTarget) {
      return;
    }

    await resolveSQLApprovalDecision({
      toolCall: approvalReviewTarget,
      decision: "approved",
      reason: "approved by user after impact review",
      appendChatMessage,
      onResolved: closeApprovalReview,
      setResolvingApprovalId,
    });
  };

  const handleAgentProviderChange = async (nextProvider: AgentProvider) => {
    if (nextProvider === agentProvider || isSavingAgentProvider) {
      return;
    }

    if (
      requiresNewSessionForProviderChange({
        currentProvider: agentProvider,
        nextProvider,
        messageCount: messages.length,
      })
    ) {
      setBlockedProvider(nextProvider);
      return;
    }

    const previousProvider = agentProvider;
    setAgentProvider(nextProvider);
    setIsSavingAgentProvider(true);

    try {
      await api.settings.saveAgentSettings({
        settings: { provider: nextProvider },
      });
      queryClient.setQueryData(queryKeys.settings.agent(), {
        provider: nextProvider,
      });
      clearAgentSession();
    } catch (error) {
      setAgentProvider(previousProvider);
      toast.error("Failed to save agent provider", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setIsSavingAgentProvider(false);
    }
  };

  const handleSubmit = async () => {
    if (!inputValue.trim() || isLoading || !canStartAgentRun) {
      return;
    }

    const prompt = inputValue.trim();
    setInputValue("");
    appendChatMessage({
      id: `user:${Date.now()}`,
      kind: "user",
      content: prompt,
    });
    setAgentRunStarting();

    try {
      const { runId } = await api.agent.startRun({
        prompt,
        activeEntity: selectedEntity || undefined,
        conversation: conversation || undefined,
        uiContext:
          !conversation && explorerMarkdown
            ? {
                explorerMarkdown,
              }
            : undefined,
      });
      setAgentCurrentRun(runId);
    } catch (error) {
      setAgentIdle();
      appendChatMessage({
        id: `start-error:${Date.now()}`,
        kind: "error",
        content:
          error instanceof Error
            ? error.message
            : String(error ?? "unknown error"),
      });
    }
  };

  const handleStop = async () => {
    if (!currentRunId) {
      return;
    }

    try {
      await api.agent.cancelRun({ runId: currentRunId });
    } catch (error) {
      appendChatMessage({
        id: `cancel-error:${Date.now()}`,
        kind: "error",
        content:
          error instanceof Error
            ? error.message
            : String(error ?? "unknown error"),
      });
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }

    if (
      isComposingRef.current ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229
    ) {
      return;
    }

    event.preventDefault();
    void handleSubmit();
  };

  const approvalDialogOpen = approvalReviewTarget !== null;
  const approvalDialogBusy =
    Boolean(approvalReviewTarget?.approvalId) &&
    reviewingApprovalId === approvalReviewTarget?.approvalId &&
    approvalPreview === null &&
    !approvalPreviewError;
  const approvalDialogExecuting =
    Boolean(approvalReviewTarget?.approvalId) &&
    resolvingApprovalId === approvalReviewTarget?.approvalId;

  return (
    <>
      <div
        data-testid="ai-panel"
        className="flex h-full flex-col border-l border-border/70 bg-[color-mix(in_srgb,var(--sidebar)_90%,var(--background))]"
      >
        <div
          ref={scrollAreaRef}
          data-testid="ai-panel-scroll"
          className="flex-1 overflow-auto px-3 py-3"
        >
          {renderedMessages.length > 0 || showRunningSkeleton ? (
            <div data-testid="ai-panel-message-list">
              {renderedMessages.map((message) => (
                <div
                  key={message.id}
                  data-testid="ai-panel-message"
                  data-message-id={message.id}
                  data-message-kind={message.kind}
                >
                  {message.content}
                </div>
              ))}
              {showRunningSkeleton ? <RunningMessageSkeleton /> : null}
            </div>
          ) : (
            <div
              data-testid="ai-panel-empty-state"
              className="flex h-full items-center justify-center text-center text-sm text-muted-foreground"
            >
              {emptyStateText}
            </div>
          )}
        </div>

        <div
          data-testid="ai-panel-composer"
          className="mt-2 flex-shrink-0 px-3 pb-3"
        >
          {composerHint ? (
            <div
              data-testid="ai-panel-setup-hint"
              className="mb-2 rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
            >
              {composerHint}
            </div>
          ) : null}
          <div className="overflow-hidden rounded-md border border-border/70 bg-background text-sm">
            <TextareaAutosize
              data-testid="ai-panel-input"
              value={inputValue}
              onChange={(event) => setInputValue(event.target.value)}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              placeholder={inputPlaceholder}
              disabled={isLoading || !canStartAgentRun}
              className="w-full resize-none px-3 py-2.5 outline-0 placeholder:text-neutral-400"
              autoComplete="off"
              autoCorrect="off"
              minRows={2}
              maxRows={maxRows}
              onKeyDown={handleKeyDown}
              autoFocus
            />
            <div className="flex items-center justify-between gap-2 border-t border-border/70 px-2 py-1.5">
              <div className="flex items-center gap-1.5">
                <Select
                  value={agentProvider}
                  onValueChange={(value) => {
                    void handleAgentProviderChange(value as AgentProvider);
                  }}
                  disabled={
                    isLoading ||
                    isSavingAgentProvider ||
                    !hasAvailableAgentProvider
                  }
                >
                  <SelectTrigger
                    size="sm"
                    className="h-6 gap-1.5 rounded-sm border-none px-2 text-xs shadow-none"
                    data-testid="ai-panel-provider-select"
                    aria-label="Agent provider"
                  >
                    <SelectValue placeholder="Agent" />
                  </SelectTrigger>
                  <SelectContent>
                    {AI_PANEL_AGENT_PROVIDER_OPTIONS.map((option) => (
                      <SelectItem
                        key={option.value}
                        value={option.value}
                        disabled={
                          agentProviderAvailability
                            ? !agentProviderAvailability[option.value]
                            : false
                        }
                      >
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={clearAgentSession}
                  aria-label="Clear messages"
                  disabled={isLoading || messages.length === 0}
                  className="size-6 text-muted-foreground hover:text-foreground"
                  data-testid="ai-panel-clear-button"
                >
                  <EraserIcon className="size-3" />
                </Button>

                <Button
                  type="submit"
                  size="icon"
                  variant="ghost"
                  disabled={
                    isLoading ? false : !inputValue.trim() || !canStartAgentRun
                  }
                  aria-label="Send message"
                  data-testid="ai-panel-submit-button"
                  data-action={isLoading ? "stop" : "send"}
                  onClick={() => {
                    if (isLoading) {
                      void handleStop();
                      return;
                    }

                    void handleSubmit();
                  }}
                >
                  {isLoading ? (
                    <StopCircleIcon className="size-3.5" />
                  ) : (
                    <SendHorizonal className="size-3.5" />
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <AlertDialog
        open={approvalDialogOpen}
        onOpenChange={(open) => {
          if (!open && !approvalDialogExecuting) {
            closeApprovalReview();
          }
        }}
      >
        <AlertDialogContent data-testid="ai-panel-sql-approval-review-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Review SQL impact</AlertDialogTitle>
            <AlertDialogDescription>
              {approvalPreview?.summary ||
                "Collecting impact details before execution."}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div
            data-testid="ai-panel-sql-approval-review-content"
            className="space-y-3 text-sm"
          >
            {approvalDialogBusy ? (
              <div className="space-y-2">
                <Skeleton className="h-10 w-full rounded-md" />
                <Skeleton className="h-16 w-full rounded-md" />
                <Skeleton className="h-12 w-full rounded-md" />
              </div>
            ) : approvalPreview ? (
              <>
                <div
                  data-testid="ai-panel-sql-approval-review-risk"
                  className="flex flex-wrap items-center gap-2"
                >
                  <div className="rounded-md border border-border/70 bg-muted/30 px-2 py-1 text-xs text-muted-foreground">
                    {statementKindLabel(approvalPreview.statementKind)}
                  </div>
                  <div
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium",
                      riskToneClasses(approvalPreview.riskLevel),
                    )}
                  >
                    <ShieldAlertIcon className="size-3.5" />
                    {approvalPreview.riskLevel.toUpperCase()} risk
                  </div>
                  {typeof approvalPreview.estimatedRows === "number" ? (
                    <div className="rounded-md border border-border/70 bg-muted/30 px-2 py-1 text-xs text-muted-foreground">
                      ~{approvalPreview.estimatedRows} rows
                    </div>
                  ) : null}
                </div>

                <div
                  data-testid="ai-panel-sql-approval-review-summary"
                  className="rounded-md border border-border/70 bg-muted/20 px-3 py-2.5 text-sm text-foreground"
                >
                  {approvalPreview.summary}
                </div>

                {approvalPreview.targets.length > 0 ? (
                  <div
                    data-testid="ai-panel-sql-approval-review-targets"
                    className="rounded-md border border-border/70 bg-background px-3 py-2.5"
                  >
                    <div className="mb-1 text-xs font-medium text-foreground">
                      Target objects
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {approvalPreview.targets.join(", ")}
                    </div>
                  </div>
                ) : null}

                {approvalPreview.planSummary?.length ? (
                  <div
                    data-testid="ai-panel-sql-approval-review-plan-summary"
                    className="rounded-md border border-border/70 bg-background px-3 py-2.5"
                  >
                    <div className="mb-1 text-xs font-medium text-foreground">
                      Plan summary
                    </div>
                    <div className="space-y-1 text-xs text-muted-foreground">
                      {approvalPreview.planSummary.map((line) => (
                        <div key={line}>{line}</div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {approvalPreview.warnings.length > 0 ? (
                  <div
                    data-testid="ai-panel-sql-approval-review-warnings"
                    className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5"
                  >
                    <div className="mb-1 text-xs font-medium text-amber-800 dark:text-amber-300">
                      Warnings
                    </div>
                    <div className="space-y-1 text-xs text-amber-900/80 dark:text-amber-200/90">
                      {approvalPreview.warnings.map((warning) => (
                        <div key={warning}>{warning}</div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <div
                data-testid="ai-panel-sql-approval-review-error"
                className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-900/80 dark:text-rose-200/90"
              >
                {approvalPreviewError ||
                  "Impact details are unavailable. Exact impact is unknown."}
              </div>
            )}
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={approvalDialogExecuting}
              onClick={() => {
                closeApprovalReview();
              }}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={approvalDialogBusy || approvalDialogExecuting}
              onClick={(event) => {
                event.preventDefault();
                void handleExecuteReviewedSQL();
              }}
              data-testid="ai-panel-sql-approval-review-execute-button"
            >
              {approvalDialogExecuting ? (
                <LoaderCircleIcon className="mr-2 size-3.5 animate-spin" />
              ) : null}
              Approve
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={blockedProvider !== null}
        onOpenChange={(open) => {
          if (!open) {
            setBlockedProvider(null);
          }
        }}
      >
        <AlertDialogContent data-testid="ai-panel-provider-blocked-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Start a new conversation first</AlertDialogTitle>
            <AlertDialogDescription>
              Switch to{" "}
              {blockedProvider
                ? getAgentProviderLabel(blockedProvider)
                : "another provider"}{" "}
              only after clearing the current chat. Existing conversations stay
              on the provider they started with.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              onClick={() => {
                setBlockedProvider(null);
              }}
            >
              Got it
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
