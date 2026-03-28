import { asRecord, asString } from "@shared/coercion";
import {
  type AgentProvider,
  hasProAccess,
  MCP_TOOL_NAMES,
} from "@shared/contracts";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckIcon,
  EraserIcon,
  ExternalLinkIcon,
  SendHorizonal,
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
  useAgentSettingsQuery,
  useLatestConversationSnapshotQuery,
} from "@/hooks/queries";
import {
  AI_PANEL_AGENT_PROVIDER_OPTIONS,
  getAgentProviderLabel,
  requiresNewSessionForProviderChange,
} from "@/lib/agent-provider";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { useAppShellStore } from "@/stores/app-shell-store";
import {
  type AgentMCPToolCall,
  type AgentSQLToolCall,
  makeSQLSnapshotTabId,
  useWorkspaceStore,
  type WorkspaceChatMessage,
} from "@/stores/workspace-store";

type AIPanelProps = {
  explorerMarkdown?: string;
  opened?: boolean;
  selectedEntity?: DataEntityRef | null;
};

function statusBadgeClasses(status: AgentSQLToolCall["status"]): string {
  return sqlToolCallStatusBadgeClasses(status);
}

function resultSummary(toolCall: AgentSQLToolCall): string {
  if (toolCall.error) {
    return toolCall.error;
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

function SQLToolCallCard({
  toolCall,
  resolvingApprovalId,
  onApprove,
  onReject,
  onOpenSnapshot,
}: {
  toolCall: AgentSQLToolCall;
  resolvingApprovalId: string | null;
  onApprove: (toolCall: AgentSQLToolCall) => void;
  onReject: (toolCall: AgentSQLToolCall) => void;
  onOpenSnapshot: (toolCallId: string) => void;
}) {
  const isResolving = resolvingApprovalId === toolCall.approvalId;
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
            variant="default"
            disabled={isResolving}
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
            disabled={isResolving}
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
  const [resolvingApprovalId, setResolvingApprovalId] = useState<string | null>(
    null,
  );
  const isComposingRef = useRef(false);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const connectionId = useAppShellStore((state) => state.connectionProfile?.id);
  const licenseState = useAppShellStore((state) => state.licenseState);
  const openUpgradePrompt = useAppShellStore(
    (state) => state.openUpgradePrompt,
  );
  const proAccess = hasProAccess(licenseState);
  const messages = useWorkspaceStore((state) => state.agentSession.messages);
  const tabs = useWorkspaceStore((state) => state.tabs);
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
  const restoreScopeKey = `${agentProvider}:${connectionId ?? "none"}`;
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
    const tabId = makeSQLSnapshotTabId(toolCallId);
    const alreadyOpen = tabs.some((tab) => tab.id === tabId);
    if (!alreadyOpen && !proAccess && tabs.length >= 2) {
      openUpgradePrompt("tabs");
      return;
    }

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
              onApprove={(entry) => {
                void (async () => {
                  if (!entry.approvalId) {
                    return;
                  }

                  setResolvingApprovalId(entry.approvalId);
                  try {
                    await api.agent.resolveSqlApproval({
                      runId: entry.runId,
                      approvalId: entry.approvalId,
                      decision: "approved",
                      reason: "approved by user",
                    });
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
                })();
              }}
              onReject={(entry) => {
                void (async () => {
                  if (!entry.approvalId) {
                    return;
                  }

                  setResolvingApprovalId(entry.approvalId);
                  try {
                    await api.agent.resolveSqlApproval({
                      runId: entry.runId,
                      approvalId: entry.approvalId,
                      decision: "rejected",
                      reason: "rejected by user",
                    });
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
                })();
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
      proAccess,
      resolvingApprovalId,
      tabs,
      toolCallsById,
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
    if (!inputValue.trim() || isLoading) {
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
              Ask the agent to inspect schema, explain data, or execute SQL.
            </div>
          )}
        </div>

        <div
          data-testid="ai-panel-composer"
          className="mt-2 flex-shrink-0 px-3 pb-3"
        >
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
              placeholder="Ask anything..."
              disabled={isLoading}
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
                  disabled={isLoading || isSavingAgentProvider}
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
                      <SelectItem key={option.value} value={option.value}>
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
                  disabled={!isLoading && !inputValue.trim()}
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
