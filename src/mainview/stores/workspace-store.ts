import {
  type AgentConversationHandle,
  type AgentConversationSnapshot,
  type AgentSQLApprovalRequestPayload,
  type AgentSQLApprovalResolvedPayload,
  type AgentSQLClassification,
  type DataEntityRef,
  MCP_TOOL_NAMES,
  type MCPToolName,
  makeAgentSQLToolCallId,
  type SavedQuerySummary,
  type SQLResult,
} from "@shared/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type UpdateStatusState = "idle" | "installing" | "ready";

export type WorkspaceChatMessage =
  | {
      id: string;
      kind: "user" | "assistant" | "system" | "error";
      content: string;
      createdAt: number;
      runId?: string;
    }
  | {
      id: string;
      kind: "sql-tool-call";
      toolCallId: string;
      createdAt: number;
      runId: string;
    }
  | {
      id: string;
      kind: "mcp-tool-call";
      toolCallId: string;
      createdAt: number;
      runId: string;
    };

export type AgentToolCallStatus =
  | "running"
  | "awaiting_approval"
  | "approved"
  | "rejected"
  | "completed"
  | "failed";

export type AgentSQLToolCall = {
  id: string;
  itemId: string;
  runId: string;
  toolName: typeof MCP_TOOL_NAMES.sqlExecute;
  sql: string;
  description?: string;
  scope?: string;
  classification?: AgentSQLClassification;
  status: AgentToolCallStatus;
  startedAt: number;
  completedAt?: number;
  approvalId?: string;
  result?: SQLResult;
  error?: string;
};

export type AgentMCPToolCallStatus = "running" | "completed" | "failed";

export type AgentMCPToolCall = {
  id: string;
  itemId: string;
  runId: string;
  toolName: Exclude<MCPToolName, typeof MCP_TOOL_NAMES.sqlExecute>;
  input?: Record<string, unknown>;
  status: AgentMCPToolCallStatus;
  startedAt: number;
  completedAt?: number;
  outputText?: string;
  error?: string;
};

export type WorkspaceEntityTab = {
  id: string;
  kind: "entity";
  entity: DataEntityRef;
  nodeId: string;
  pageIndex: number;
  pageSize: number;
};

export type WorkspaceSQLSnapshotTab = {
  id: string;
  kind: "sql-snapshot";
  toolCallId: string;
};

export type WorkspaceSavedQueryTab = {
  id: string;
  kind: "saved-query";
  savedQueryId: string;
  title: string;
  nodeId: string;
};

export type WorkspaceTab =
  | WorkspaceEntityTab
  | WorkspaceSQLSnapshotTab
  | WorkspaceSavedQueryTab;

export type SavedQueryExecutionState = {
  status: "idle" | "running" | "completed" | "failed";
  result?: SQLResult;
  error?: string;
  completedAt?: number;
};

type AgentSessionState = {
  messages: WorkspaceChatMessage[];
  toolCallsById: Record<string, AgentSQLToolCall>;
  mcpToolCallsById: Record<string, AgentMCPToolCall>;
  currentRunId: string | null;
  conversation: AgentConversationHandle | null;
  isRunning: boolean;
  pendingApprovalIds: string[];
};

type WorkspaceStore = {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  selectedExplorerNodeId: string;
  lastSelectedEntity: DataEntityRef | null;
  dbTreeWidth: number;
  aiPanelWidth: number;
  showAIPanel: boolean;
  titleBarBusy: boolean;
  updateStatus: UpdateStatusState;
  agentSession: AgentSessionState;
  savedQueryExecutionsById: Record<string, SavedQueryExecutionState>;
  openEntityTab: (entity: DataEntityRef, nodeId?: string) => void;
  openSQLSnapshotTab: (toolCallId: string) => void;
  openSavedQueryTab: (savedQuery: SavedQuerySummary, nodeId: string) => void;
  activateTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
  updateEntityTabPagination: (
    tabId: string,
    pageIndex: number,
    pageSize: number,
  ) => void;
  setDbTreeWidth: (width: number) => void;
  setAiPanelWidth: (width: number) => void;
  toggleAIPanel: () => void;
  setTitleBarBusy: (busy: boolean) => void;
  setUpdateStatus: (status: UpdateStatusState) => void;
  appendChatMessage: (
    message:
      | {
          id: string;
          kind: "user" | "assistant" | "system" | "error";
          content: string;
          runId?: string;
          createdAt?: number;
        }
      | {
          id: string;
          kind: "sql-tool-call";
          toolCallId: string;
          runId: string;
          createdAt?: number;
        }
      | {
          id: string;
          kind: "mcp-tool-call";
          toolCallId: string;
          runId: string;
          createdAt?: number;
        },
  ) => void;
  clearAgentSession: () => void;
  restoreAgentSessionSnapshot: (snapshot: AgentConversationSnapshot) => void;
  setAgentRunStarting: () => void;
  setAgentCurrentRun: (runId: string) => void;
  setAgentIdle: () => void;
  finishAgentRun: (runId: string) => void;
  setAgentConversation: (conversation: AgentConversationHandle | null) => void;
  setSavedQueryExecutionRunning: (savedQueryId: string) => void;
  setSavedQueryExecutionCompleted: (input: {
    savedQueryId: string;
    result?: SQLResult;
    error?: string;
    status: "completed" | "failed";
  }) => void;
  clearSavedQueryExecution: (savedQueryId: string) => void;
  upsertMCPToolCallStarted: (input: {
    runId: string;
    itemId: string;
    toolName: Exclude<MCPToolName, typeof MCP_TOOL_NAMES.sqlExecute>;
    input?: Record<string, unknown>;
  }) => void;
  upsertMCPToolCallCompleted: (input: {
    runId: string;
    itemId: string;
    toolName: Exclude<MCPToolName, typeof MCP_TOOL_NAMES.sqlExecute>;
    input?: Record<string, unknown>;
    status: "completed" | "failed";
    outputText?: string;
    error?: string;
  }) => void;
  upsertSQLToolCallStarted: (input: {
    runId: string;
    itemId: string;
    sql: string;
    description?: string;
    scope?: string;
    classification?: AgentSQLClassification;
  }) => void;
  upsertSQLToolCallCompleted: (input: {
    runId: string;
    itemId: string;
    sql: string;
    description?: string;
    scope?: string;
    classification?: AgentSQLClassification;
    status: "completed" | "failed";
    result?: SQLResult;
    error?: string;
  }) => void;
  attachApprovalToSQLToolCall: (
    approval: AgentSQLApprovalRequestPayload,
  ) => void;
  resolveSQLToolCallApproval: (
    resolved: AgentSQLApprovalResolvedPayload,
  ) => void;
  resetRuntime: () => void;
};

export const DEFAULT_PAGE_SIZE = 100;
export const DEFAULT_DB_TREE_WIDTH = 240;
export const MIN_AI_PANEL_WIDTH = 320;
export const DEFAULT_AI_PANEL_WIDTH = 440;
export const MAX_AI_PANEL_WIDTH = 880;

const LAYOUT_STORAGE_KEY = "basedeck:workspace-layout";

export function makeEntityTabId(entity: DataEntityRef): string {
  return [
    "entity",
    entity.connectorKind,
    entity.namespace || "",
    entity.entityType,
    entity.name,
  ].join(":");
}

export function makeSQLSnapshotTabId(toolCallId: string): string {
  return `sql:${toolCallId}`;
}

export function makeSavedQueryTabId(savedQueryId: string): string {
  return `saved:${savedQueryId}`;
}

export function formatEntityTabTitle(entity: DataEntityRef): string {
  return entity.name;
}

export function formatEntityTabSubtitle(entity: DataEntityRef): string {
  return entity.namespaceDisplayName || entity.namespace || entity.entityType;
}

function sqlLeadingKeyword(sql: string): string {
  const match = sql.trim().match(/^([a-z]+)/i);
  return match ? match[1].toUpperCase() : "SQL";
}

export function formatSQLToolCallTitle(toolCall: AgentSQLToolCall): string {
  return sqlLeadingKeyword(toolCall.sql);
}

export function formatSQLToolCallSubtitle(toolCall: AgentSQLToolCall): string {
  const startedAt = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(toolCall.startedAt);

  if (toolCall.scope) {
    return `${toolCall.scope} · ${startedAt}`;
  }

  return startedAt;
}

function sanitizePaginationValue(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : fallback;
}

function initialAgentSession(): AgentSessionState {
  return {
    messages: [],
    toolCallsById: {},
    mcpToolCallsById: {},
    currentRunId: null,
    conversation: null,
    isRunning: false,
    pendingApprovalIds: [],
  };
}

function getAgentSessionResetState(state: WorkspaceStore): Pick<
  WorkspaceStore,
  "tabs" | "activeTabId" | "selectedExplorerNodeId" | "lastSelectedEntity"
> & {
  agentSession: AgentSessionState;
} {
  const nextTabs = state.tabs.filter((tab) => tab.kind !== "sql-snapshot");
  const fallbackTab = nextTabs.at(-1) || null;
  const clearedActiveSQL = state.activeTabId?.startsWith("sql:") ?? false;

  return {
    agentSession: initialAgentSession(),
    tabs: nextTabs,
    activeTabId: clearedActiveSQL ? fallbackTab?.id || null : state.activeTabId,
    ...activateDerivedTabState(
      clearedActiveSQL ? fallbackTab : null,
      state.selectedExplorerNodeId,
      state.lastSelectedEntity,
    ),
  };
}

const runtimeDefaults = {
  tabs: [] as WorkspaceTab[],
  activeTabId: null as string | null,
  selectedExplorerNodeId: "",
  lastSelectedEntity: null as DataEntityRef | null,
  titleBarBusy: false,
  updateStatus: "idle" as UpdateStatusState,
  agentSession: initialAgentSession(),
  savedQueryExecutionsById: {} as Record<string, SavedQueryExecutionState>,
};

function appendMessage(
  messages: WorkspaceChatMessage[],
  message: WorkspaceChatMessage,
): WorkspaceChatMessage[] {
  if (messages.some((entry) => entry.id === message.id)) {
    return messages;
  }
  return [...messages, message];
}

function makeRestoredRunId(conversation: AgentConversationHandle): string {
  return `restore:${conversation.provider}:${conversation.sessionId}`;
}

function makeObservedMCPToolCallId(runId: string, itemId: string): string {
  return `${runId}:mcp:${itemId}`;
}

function restoreAgentSessionState(
  snapshot: AgentConversationSnapshot,
): Pick<
  AgentSessionState,
  "conversation" | "messages" | "toolCallsById" | "mcpToolCallsById"
> {
  const runId = makeRestoredRunId(snapshot.conversation);
  const messages: WorkspaceChatMessage[] = [];
  const toolCallsById: Record<string, AgentSQLToolCall> = {};
  const mcpToolCallsById: Record<string, AgentMCPToolCall> = {};

  for (const item of snapshot.items) {
    if (item.kind === "user" || item.kind === "assistant") {
      messages.push({
        id: item.id,
        kind: item.kind,
        content: item.content,
        createdAt: item.createdAt,
      });
      continue;
    }

    if (item.kind === "sql-tool-call") {
      toolCallsById[item.id] = {
        id: item.id,
        itemId: item.itemId,
        runId,
        toolName: item.toolName,
        sql: item.sql,
        description: item.description,
        scope: item.scope,
        classification: item.classification,
        status: item.status,
        startedAt: item.startedAt,
        completedAt: item.completedAt,
        result: item.result,
        error: item.error,
      };
      messages.push({
        id: `sql:${item.id}`,
        kind: "sql-tool-call",
        toolCallId: item.id,
        runId,
        createdAt: item.startedAt,
      });
      continue;
    }

    if (item.kind !== "mcp-tool-call") {
      continue;
    }

    mcpToolCallsById[item.id] = {
      id: item.id,
      itemId: item.itemId,
      runId,
      toolName: item.toolName,
      input: item.input,
      status: item.status,
      startedAt: item.startedAt,
      completedAt: item.completedAt,
      outputText: item.outputText,
      error: item.error,
    };
    messages.push({
      id: `mcp:${item.id}`,
      kind: "mcp-tool-call",
      toolCallId: item.id,
      runId,
      createdAt: item.startedAt,
    });
  }

  return {
    conversation: snapshot.conversation,
    messages,
    toolCallsById,
    mcpToolCallsById,
  };
}

function appendPendingApproval(
  pendingApprovalIds: string[],
  approvalId: string,
): string[] {
  return pendingApprovalIds.includes(approvalId)
    ? pendingApprovalIds
    : [...pendingApprovalIds, approvalId];
}

function dropPendingApproval(
  pendingApprovalIds: string[],
  approvalId: string,
): string[] {
  return pendingApprovalIds.filter((entry) => entry !== approvalId);
}

function nextActiveTabId(
  tabs: WorkspaceTab[],
  closingTabId: string,
  currentActiveTabId: string | null,
): string | null {
  if (currentActiveTabId !== closingTabId) {
    return currentActiveTabId;
  }

  const index = tabs.findIndex((tab) => tab.id === closingTabId);
  if (index < 0) {
    return currentActiveTabId;
  }
  const candidate = tabs[index - 1] || tabs[index + 1] || null;
  return candidate?.id || null;
}

function findTab(
  tabs: WorkspaceTab[],
  tabId: string | null,
): WorkspaceTab | null {
  if (!tabId) {
    return null;
  }
  return tabs.find((tab) => tab.id === tabId) || null;
}

function findToolCallIdByItemId(
  toolCallsById: Record<string, AgentSQLToolCall>,
  runId: string,
  itemId: string,
): string | null {
  for (const toolCall of Object.values(toolCallsById)) {
    if (toolCall.runId === runId && toolCall.itemId === itemId)
      return toolCall.id;
  }
  return null;
}

function findMCPToolCallIdByItemId(
  toolCallsById: Record<string, AgentMCPToolCall>,
  runId: string,
  itemId: string,
): string | null {
  for (const toolCall of Object.values(toolCallsById)) {
    if (toolCall.runId === runId && toolCall.itemId === itemId) {
      return toolCall.id;
    }
  }

  return null;
}

function countStartedSQLToolCalls(
  toolCallsById: Record<string, AgentSQLToolCall>,
  runId: string,
): number {
  return Object.values(toolCallsById).filter((toolCall) => {
    return toolCall.runId === runId && toolCall.itemId;
  }).length;
}

function nextObservedSQLToolCallId(
  toolCallsById: Record<string, AgentSQLToolCall>,
  runId: string,
): string {
  return makeAgentSQLToolCallId(
    runId,
    countStartedSQLToolCalls(toolCallsById, runId) + 1,
  );
}

function activateDerivedTabState(
  tab: WorkspaceTab | null,
  currentSelectedExplorerNodeId: string,
  currentLastSelectedEntity: DataEntityRef | null,
): Pick<WorkspaceStore, "selectedExplorerNodeId" | "lastSelectedEntity"> {
  if (!tab) {
    return {
      selectedExplorerNodeId: currentSelectedExplorerNodeId,
      lastSelectedEntity: currentLastSelectedEntity,
    };
  }

  if (tab.kind === "saved-query") {
    return {
      selectedExplorerNodeId: tab.nodeId || currentSelectedExplorerNodeId,
      lastSelectedEntity: currentLastSelectedEntity,
    };
  }

  if (tab.kind !== "entity") {
    return {
      selectedExplorerNodeId: currentSelectedExplorerNodeId,
      lastSelectedEntity: currentLastSelectedEntity,
    };
  }

  return {
    selectedExplorerNodeId: tab.nodeId || currentSelectedExplorerNodeId,
    lastSelectedEntity: tab.entity,
  };
}

export const useWorkspaceStore = create<WorkspaceStore>()(
  persist(
    (set) => ({
      ...runtimeDefaults,
      dbTreeWidth: DEFAULT_DB_TREE_WIDTH,
      aiPanelWidth: DEFAULT_AI_PANEL_WIDTH,
      showAIPanel: false,
      openEntityTab: (entity, nodeId) =>
        set((state) => {
          const tabId = makeEntityTabId(entity);
          const existingTab = state.tabs.find(
            (tab): tab is WorkspaceEntityTab =>
              tab.kind === "entity" && tab.id === tabId,
          );

          if (existingTab) {
            const nextTabs = state.tabs.map((tab) =>
              tab.id === tabId
                ? {
                    ...tab,
                    nodeId: nodeId || existingTab.nodeId || entity.nodeId || "",
                    entity,
                  }
                : tab,
            );

            return {
              tabs: nextTabs,
              activeTabId: tabId,
              selectedExplorerNodeId:
                nodeId || existingTab.nodeId || entity.nodeId || "",
              lastSelectedEntity: entity,
            };
          }

          const nextTab: WorkspaceEntityTab = {
            id: tabId,
            kind: "entity",
            entity,
            nodeId: nodeId || entity.nodeId || "",
            pageIndex: 0,
            pageSize: DEFAULT_PAGE_SIZE,
          };

          return {
            tabs: [...state.tabs, nextTab],
            activeTabId: nextTab.id,
            selectedExplorerNodeId: nextTab.nodeId,
            lastSelectedEntity: entity,
          };
        }),
      openSQLSnapshotTab: (toolCallId) =>
        set((state) => {
          if (!state.agentSession.toolCallsById[toolCallId]) {
            return {};
          }

          const tabId = makeSQLSnapshotTabId(toolCallId);
          if (state.tabs.some((tab) => tab.id === tabId)) {
            return {
              activeTabId: tabId,
            };
          }

          const nextTab: WorkspaceSQLSnapshotTab = {
            id: tabId,
            kind: "sql-snapshot",
            toolCallId,
          };

          return {
            tabs: [...state.tabs, nextTab],
            activeTabId: tabId,
          };
        }),
      openSavedQueryTab: (savedQuery, nodeId) =>
        set((state) => {
          const tabId = makeSavedQueryTabId(savedQuery.id);
          const existingTab = state.tabs.find(
            (tab): tab is WorkspaceSavedQueryTab =>
              tab.kind === "saved-query" && tab.id === tabId,
          );

          if (existingTab) {
            return {
              tabs: state.tabs.map((tab) =>
                tab.id === tabId
                  ? {
                      ...tab,
                      title: savedQuery.title,
                      nodeId,
                    }
                  : tab,
              ),
              activeTabId: tabId,
              selectedExplorerNodeId: nodeId,
            };
          }

          const nextTab: WorkspaceSavedQueryTab = {
            id: tabId,
            kind: "saved-query",
            savedQueryId: savedQuery.id,
            title: savedQuery.title,
            nodeId,
          };

          return {
            tabs: [...state.tabs, nextTab],
            activeTabId: nextTab.id,
            selectedExplorerNodeId: nodeId,
          };
        }),
      activateTab: (tabId) =>
        set((state) => {
          const tab = findTab(state.tabs, tabId);
          return {
            activeTabId: tabId,
            ...activateDerivedTabState(
              tab,
              state.selectedExplorerNodeId,
              state.lastSelectedEntity,
            ),
          };
        }),
      closeTab: (tabId) =>
        set((state) => {
          const nextActiveId = nextActiveTabId(
            state.tabs,
            tabId,
            state.activeTabId,
          );
          const nextTabs = state.tabs.filter((tab) => tab.id !== tabId);
          const nextActiveTab = findTab(nextTabs, nextActiveId);

          return {
            tabs: nextTabs,
            activeTabId: nextActiveId,
            ...activateDerivedTabState(
              nextActiveTab,
              state.selectedExplorerNodeId,
              state.lastSelectedEntity,
            ),
          };
        }),
      updateEntityTabPagination: (tabId, pageIndex, pageSize) =>
        set((state) => ({
          tabs: state.tabs.map((tab) => {
            if (tab.kind !== "entity" || tab.id !== tabId) {
              return tab;
            }

            return {
              ...tab,
              pageIndex: sanitizePaginationValue(pageIndex, tab.pageIndex),
              pageSize: Math.max(1, Math.trunc(pageSize)),
            };
          }),
        })),
      setDbTreeWidth: (width) => set({ dbTreeWidth: width }),
      setAiPanelWidth: (width) =>
        set({
          aiPanelWidth: Math.max(MIN_AI_PANEL_WIDTH, Math.trunc(width)),
        }),
      toggleAIPanel: () =>
        set((state) => ({
          showAIPanel: !state.showAIPanel,
        })),
      setTitleBarBusy: (titleBarBusy) => set({ titleBarBusy }),
      setUpdateStatus: (status) => set({ updateStatus: status }),
      appendChatMessage: (message) =>
        set((state) => {
          const createdAt = message.createdAt ?? Date.now();
          const nextMessage: WorkspaceChatMessage =
            message.kind === "sql-tool-call" || message.kind === "mcp-tool-call"
              ? {
                  id: message.id,
                  kind: message.kind,
                  toolCallId: message.toolCallId,
                  runId: message.runId,
                  createdAt,
                }
              : {
                  id: message.id,
                  kind: message.kind,
                  content: message.content,
                  createdAt,
                  runId: message.runId,
                };

          return {
            agentSession: {
              ...state.agentSession,
              messages: appendMessage(state.agentSession.messages, nextMessage),
            },
          };
        }),
      clearAgentSession: () => set((state) => getAgentSessionResetState(state)),
      restoreAgentSessionSnapshot: (snapshot) =>
        set((state) => {
          const resetState = getAgentSessionResetState(state);

          return {
            ...resetState,
            agentSession: {
              ...resetState.agentSession,
              ...restoreAgentSessionState(snapshot),
            },
          };
        }),
      setAgentRunStarting: () =>
        set((state) => ({
          agentSession: {
            ...state.agentSession,
            isRunning: true,
          },
        })),
      setAgentCurrentRun: (runId) =>
        set((state) => ({
          agentSession: {
            ...state.agentSession,
            currentRunId: runId,
            isRunning: true,
          },
        })),
      setAgentIdle: () =>
        set((state) => ({
          agentSession: {
            ...state.agentSession,
            currentRunId: null,
            isRunning: false,
          },
        })),
      finishAgentRun: (runId) =>
        set((state) => {
          if (state.agentSession.currentRunId !== runId) {
            return {
              agentSession: {
                ...state.agentSession,
                pendingApprovalIds:
                  state.agentSession.pendingApprovalIds.filter((approvalId) => {
                    const toolCall = Object.values(
                      state.agentSession.toolCallsById,
                    ).find((entry) => entry.approvalId === approvalId);
                    return toolCall?.runId !== runId;
                  }),
              },
            };
          }

          return {
            agentSession: {
              ...state.agentSession,
              currentRunId: null,
              isRunning: false,
              pendingApprovalIds: state.agentSession.pendingApprovalIds.filter(
                (approvalId) => {
                  const toolCall = Object.values(
                    state.agentSession.toolCallsById,
                  ).find((entry) => entry.approvalId === approvalId);
                  return toolCall?.runId !== runId;
                },
              ),
            },
          };
        }),
      setAgentConversation: (conversation) =>
        set((state) => ({
          agentSession: {
            ...state.agentSession,
            conversation,
          },
        })),
      setSavedQueryExecutionRunning: (savedQueryId) =>
        set((state) => ({
          savedQueryExecutionsById: {
            ...state.savedQueryExecutionsById,
            [savedQueryId]: {
              status: "running",
              result: state.savedQueryExecutionsById[savedQueryId]?.result,
            },
          },
        })),
      setSavedQueryExecutionCompleted: (input) =>
        set((state) => ({
          savedQueryExecutionsById: {
            ...state.savedQueryExecutionsById,
            [input.savedQueryId]: {
              status: input.status,
              result: input.result,
              error: input.error,
              completedAt: Date.now(),
            },
          },
        })),
      clearSavedQueryExecution: (savedQueryId) =>
        set((state) => {
          const next = { ...state.savedQueryExecutionsById };
          delete next[savedQueryId];
          return {
            savedQueryExecutionsById: next,
          };
        }),
      upsertMCPToolCallStarted: (input) =>
        set((state) => {
          const toolCallId =
            findMCPToolCallIdByItemId(
              state.agentSession.mcpToolCallsById,
              input.runId,
              input.itemId,
            ) || makeObservedMCPToolCallId(input.runId, input.itemId);
          const previous = state.agentSession.mcpToolCallsById[toolCallId];
          const nextToolCall: AgentMCPToolCall = {
            id: toolCallId,
            itemId: input.itemId,
            runId: input.runId,
            toolName: input.toolName,
            input: input.input || previous?.input,
            status: "running",
            startedAt: previous?.startedAt || Date.now(),
            completedAt: previous?.completedAt,
            outputText: previous?.outputText,
            error: previous?.error,
          };

          return {
            agentSession: {
              ...state.agentSession,
              mcpToolCallsById: {
                ...state.agentSession.mcpToolCallsById,
                [toolCallId]: nextToolCall,
              },
              messages: appendMessage(state.agentSession.messages, {
                id: `mcp:${toolCallId}`,
                kind: "mcp-tool-call",
                toolCallId,
                createdAt: nextToolCall.startedAt,
                runId: input.runId,
              }),
            },
          };
        }),
      upsertMCPToolCallCompleted: (input) =>
        set((state) => {
          const toolCallId =
            findMCPToolCallIdByItemId(
              state.agentSession.mcpToolCallsById,
              input.runId,
              input.itemId,
            ) || makeObservedMCPToolCallId(input.runId, input.itemId);
          const previous = state.agentSession.mcpToolCallsById[toolCallId];
          const nextToolCall: AgentMCPToolCall = {
            id: toolCallId,
            itemId: input.itemId,
            runId: input.runId,
            toolName: input.toolName,
            input: input.input || previous?.input,
            status: input.status,
            startedAt: previous?.startedAt || Date.now(),
            completedAt: Date.now(),
            outputText: input.outputText || previous?.outputText,
            error: input.error || previous?.error,
          };

          return {
            agentSession: {
              ...state.agentSession,
              mcpToolCallsById: {
                ...state.agentSession.mcpToolCallsById,
                [toolCallId]: nextToolCall,
              },
            },
          };
        }),
      upsertSQLToolCallStarted: (input) =>
        set((state) => {
          const toolCallId =
            findToolCallIdByItemId(
              state.agentSession.toolCallsById,
              input.runId,
              input.itemId,
            ) ||
            nextObservedSQLToolCallId(
              state.agentSession.toolCallsById,
              input.runId,
            );
          const previous = state.agentSession.toolCallsById[toolCallId];
          const nextToolCall: AgentSQLToolCall = {
            id: toolCallId,
            itemId: input.itemId,
            runId: input.runId,
            toolName: MCP_TOOL_NAMES.sqlExecute,
            sql: input.sql,
            description: input.description || previous?.description,
            scope: input.scope,
            classification: input.classification || previous?.classification,
            status:
              previous?.status === "awaiting_approval"
                ? "awaiting_approval"
                : "running",
            startedAt: previous?.startedAt || Date.now(),
            completedAt: previous?.completedAt,
            approvalId: previous?.approvalId,
            result: previous?.result,
            error: previous?.error,
          };

          return {
            agentSession: {
              ...state.agentSession,
              toolCallsById: {
                ...state.agentSession.toolCallsById,
                [toolCallId]: nextToolCall,
              },
              messages: appendMessage(state.agentSession.messages, {
                id: `sql:${toolCallId}`,
                kind: "sql-tool-call",
                toolCallId,
                createdAt: nextToolCall.startedAt,
                runId: input.runId,
              }),
            },
          };
        }),
      upsertSQLToolCallCompleted: (input) =>
        set((state) => {
          const toolCallId =
            findToolCallIdByItemId(
              state.agentSession.toolCallsById,
              input.runId,
              input.itemId,
            ) ||
            nextObservedSQLToolCallId(
              state.agentSession.toolCallsById,
              input.runId,
            );
          const previous = state.agentSession.toolCallsById[toolCallId];
          const nextStatus: AgentToolCallStatus =
            input.status === "completed"
              ? "completed"
              : previous?.status === "rejected" ||
                  /rejected by user/i.test(input.error || "")
                ? "rejected"
                : "failed";

          const nextToolCall: AgentSQLToolCall = {
            id: toolCallId,
            itemId: input.itemId,
            runId: input.runId,
            toolName: MCP_TOOL_NAMES.sqlExecute,
            sql: input.sql,
            description: input.description || previous?.description,
            scope: input.scope || previous?.scope,
            classification: input.classification || previous?.classification,
            status: nextStatus,
            startedAt: previous?.startedAt || Date.now(),
            completedAt: Date.now(),
            approvalId: previous?.approvalId,
            result: input.result || previous?.result,
            error: input.error || previous?.error,
          };

          return {
            agentSession: {
              ...state.agentSession,
              toolCallsById: {
                ...state.agentSession.toolCallsById,
                [toolCallId]: nextToolCall,
              },
              pendingApprovalIds: nextToolCall.approvalId
                ? dropPendingApproval(
                    state.agentSession.pendingApprovalIds,
                    nextToolCall.approvalId,
                  )
                : state.agentSession.pendingApprovalIds,
            },
          };
        }),
      attachApprovalToSQLToolCall: (approval) =>
        set((state) => {
          const toolCall =
            state.agentSession.toolCallsById[approval.toolCallId];
          const nextToolCall: AgentSQLToolCall = {
            id: approval.toolCallId,
            itemId: toolCall?.itemId || "",
            runId: approval.runId,
            toolName: MCP_TOOL_NAMES.sqlExecute,
            sql: toolCall?.sql || approval.query,
            description: toolCall?.description || approval.description,
            scope: toolCall?.scope,
            classification: approval.classification,
            status: "awaiting_approval",
            startedAt: toolCall?.startedAt || Date.now(),
            completedAt: toolCall?.completedAt,
            approvalId: approval.approvalId,
            result: toolCall?.result,
            error: undefined,
          };

          return {
            agentSession: {
              ...state.agentSession,
              toolCallsById: {
                ...state.agentSession.toolCallsById,
                [approval.toolCallId]: nextToolCall,
              },
              messages: appendMessage(state.agentSession.messages, {
                id: `sql:${approval.toolCallId}`,
                kind: "sql-tool-call",
                toolCallId: approval.toolCallId,
                createdAt: nextToolCall.startedAt,
                runId: approval.runId,
              }),
              pendingApprovalIds: appendPendingApproval(
                state.agentSession.pendingApprovalIds,
                approval.approvalId,
              ),
            },
          };
        }),
      resolveSQLToolCallApproval: (resolved) =>
        set((state) => {
          const toolCall =
            state.agentSession.toolCallsById[resolved.toolCallId];

          if (!toolCall) {
            return {
              agentSession: {
                ...state.agentSession,
                pendingApprovalIds: dropPendingApproval(
                  state.agentSession.pendingApprovalIds,
                  resolved.approvalId,
                ),
              },
            };
          }

          return {
            agentSession: {
              ...state.agentSession,
              toolCallsById: {
                ...state.agentSession.toolCallsById,
                [toolCall.id]: {
                  ...toolCall,
                  status:
                    resolved.decision === "approved" ? "approved" : "rejected",
                  error:
                    resolved.decision === "rejected"
                      ? resolved.reason || "rejected by user"
                      : toolCall.error,
                  completedAt:
                    resolved.decision === "rejected"
                      ? Date.now()
                      : toolCall.completedAt,
                },
              },
              pendingApprovalIds: dropPendingApproval(
                state.agentSession.pendingApprovalIds,
                resolved.approvalId,
              ),
            },
          };
        }),
      resetRuntime: () =>
        set({
          ...runtimeDefaults,
        }),
    }),
    {
      name: LAYOUT_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        dbTreeWidth: state.dbTreeWidth,
        aiPanelWidth: state.aiPanelWidth,
        showAIPanel: state.showAIPanel,
      }),
    },
  ),
);

export function useActiveWorkspaceTab(): WorkspaceTab | null {
  return useWorkspaceStore(
    (state) => state.tabs.find((tab) => tab.id === state.activeTabId) || null,
  );
}

export function useActiveEntityTab(): WorkspaceEntityTab | null {
  return useWorkspaceStore((state) => {
    const tab = state.tabs.find((entry) => entry.id === state.activeTabId);
    return tab?.kind === "entity" ? tab : null;
  });
}

export function useActiveSavedQueryTab(): WorkspaceSavedQueryTab | null {
  return useWorkspaceStore((state) => {
    const tab = state.tabs.find((entry) => entry.id === state.activeTabId);
    return tab?.kind === "saved-query" ? tab : null;
  });
}
