import {
  type DataEntityRef,
  hasProAccess,
  type SavedQuerySummary,
} from "@shared/contracts";
import { useMemoizedFn } from "ahooks";
import { Allotment as ReactSplitView } from "allotment";
import { api } from "@/bridge";
import { AIPanel } from "@/components/AIPanel";
import { DatabaseTree } from "@/components/DatabaseTree";
import MainDataStatusBar, {
  STATUS_BAR_HEIGHT,
} from "@/components/MainDataStatusBar";
import { SavedQueryTabPanel } from "@/components/SavedQueryTabPanel";
import { SQLSnapshotTabPanel } from "@/components/SQLSnapshotTabPanel";
import TablePlaceholder from "@/components/TablePlaceHolder";
import { WorkspaceEmptyState } from "@/components/WorkspaceEmptyState";
import { WorkspaceTabStrip } from "@/components/WorkspaceTabStrip";
import { useAgentSessionBridge } from "@/hooks/use-agent-session-bridge";
import { useEntityTableState } from "@/hooks/use-entity-table-state";
import { useExplorerState } from "@/hooks/use-explorer-state";
import { useUpdaterState } from "@/hooks/use-updater-state";
import { buildExplorerMarkdownContext } from "@/lib/agent-ui-context";
import {
  refreshVisibleSchema,
  shouldAutoRefreshSchema,
} from "@/lib/schema-auto-refresh";
import "allotment/dist/style.css";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAppShellStore } from "@/stores/app-shell-store";
import {
  DEFAULT_DB_TREE_WIDTH,
  DEFAULT_PAGE_SIZE,
  MAX_AI_PANEL_WIDTH,
  MIN_AI_PANEL_WIDTH,
  makeEntityTabId,
  makeSavedQueryTabId,
  useActiveEntityTab,
  useActiveSavedQueryTab,
  useActiveWorkspaceTab,
  useWorkspaceStore,
} from "@/stores/workspace-store";
import DataTable from "./DataTable";

const MainDataView = () => {
  useAgentSessionBridge();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [rootHeight, setRootHeight] = useState<number | null>(null);

  const connectionProfile = useAppShellStore(
    (state) => state.connectionProfile,
  );
  const licenseState = useAppShellStore((state) => state.licenseState);
  const openUpgradePrompt = useAppShellStore(
    (state) => state.openUpgradePrompt,
  );
  const proAccess = hasProAccess(licenseState);
  const activeTab = useActiveWorkspaceTab();
  const activeEntityTab = useActiveEntityTab();
  const activeSavedQueryTab = useActiveSavedQueryTab();
  const tabs = useWorkspaceStore((state) => state.tabs);
  const toolCallsById = useWorkspaceStore(
    (state) => state.agentSession.toolCallsById,
  );
  const savedQueryExecutionsById = useWorkspaceStore(
    (state) => state.savedQueryExecutionsById,
  );
  const lastSelectedEntity = useWorkspaceStore(
    (state) => state.lastSelectedEntity,
  );
  const selectedExplorerNodeId = useWorkspaceStore(
    (state) => state.selectedExplorerNodeId,
  );
  const dbTreeWidth = useWorkspaceStore((state) => state.dbTreeWidth);
  const aiPanelWidth = useWorkspaceStore((state) => state.aiPanelWidth);
  const showAIPanel = useWorkspaceStore((state) => state.showAIPanel);
  const updateStatus = useWorkspaceStore((state) => state.updateStatus);
  const openEntityTab = useWorkspaceStore((state) => state.openEntityTab);
  const openSavedQueryTab = useWorkspaceStore(
    (state) => state.openSavedQueryTab,
  );
  const activateTab = useWorkspaceStore((state) => state.activateTab);
  const closeTab = useWorkspaceStore((state) => state.closeTab);
  const updateEntityTabPagination = useWorkspaceStore(
    (state) => state.updateEntityTabPagination,
  );
  const setDbTreeWidth = useWorkspaceStore((state) => state.setDbTreeWidth);
  const setAiPanelWidth = useWorkspaceStore((state) => state.setAiPanelWidth);
  const toggleAIPanel = useWorkspaceStore((state) => state.toggleAIPanel);
  const setTitleBarBusy = useWorkspaceStore((state) => state.setTitleBarBusy);
  const setUpdateStatus = useWorkspaceStore((state) => state.setUpdateStatus);

  const {
    expandNode,
    isLoadingRootNodes,
    isRefreshingExplorer,
    loadError,
    refreshExplorer,
    rootTreeNodes,
  } = useExplorerState({
    connectionId: connectionProfile?.id,
    connectionKind: connectionProfile?.kind,
  });
  const explorerMarkdown = useMemo(
    () =>
      buildExplorerMarkdownContext({
        rootTreeNodes: rootTreeNodes.filter(
          (node) => node.kind !== "saved-root",
        ),
        isLoadingRootNodes,
        loadError,
      }),
    [isLoadingRootNodes, loadError, rootTreeNodes],
  );
  const hasCatalogRootNodes = useMemo(
    () => rootTreeNodes.some((node) => node.kind !== "saved-root"),
    [rootTreeNodes],
  );
  const {
    applyDownloadedUpdate,
    canRetryUpdate,
    hasUpdatePriority,
    retryUpdateCheck,
    showUpdateInstalling,
    showUpdateReady,
    statusBarMessage,
  } = useUpdaterState({ setUpdateStatus, updateStatus });
  const {
    entityDataError,
    isRefreshingCurrentPage,
    refetchCurrentPage,
    table,
    tableViewState,
    totalRowCount,
  } = useEntityTableState({
    connectionId: connectionProfile?.id,
    isInitializing: isLoadingRootNodes,
    pageIndex: activeEntityTab?.pageIndex ?? 0,
    pageSize: activeEntityTab?.pageSize ?? DEFAULT_PAGE_SIZE,
    selectedEntity: activeEntityTab?.entity ?? null,
    setPagination: (pageIndex, pageSize) => {
      if (!activeEntityTab) {
        return;
      }

      updateEntityTabPagination(activeEntityTab.id, pageIndex, pageSize);
    },
  });

  const handleSelectEntity = useMemoizedFn(
    (entity: DataEntityRef, nodeId: string) => {
      const tabId = makeEntityTabId(entity);
      const alreadyOpen = tabs.some((tab) => tab.id === tabId);
      if (!alreadyOpen && !proAccess && tabs.length >= 2) {
        openUpgradePrompt("tabs");
        return;
      }

      openEntityTab(entity, nodeId);
    },
  );
  const handleSelectSavedQuery = useMemoizedFn(
    (savedQuery: SavedQuerySummary, nodeId: string) => {
      const tabId = makeSavedQueryTabId(savedQuery.id);
      const alreadyOpen = tabs.some((tab) => tab.id === tabId);
      if (!alreadyOpen && !proAccess && tabs.length >= 2) {
        openUpgradePrompt("tabs");
        return;
      }

      openSavedQueryTab(savedQuery, nodeId);
    },
  );

  const triggerDisconnect = useMemoizedFn(() => {
    void api.connection.disconnect();
  });

  const handleExecutedSQL = useMemoizedFn(async (sql: string) => {
    if (!shouldAutoRefreshSchema(sql)) {
      return;
    }

    await refreshVisibleSchema({
      refreshExplorer,
      refetchCurrentPage,
      hasActiveEntity: activeTab?.kind === "entity",
    });
  });

  const activeSQLToolCall =
    activeTab?.kind === "sql-snapshot"
      ? toolCallsById[activeTab.toolCallId] || null
      : null;
  const activeSavedQueryExecution = activeSavedQueryTab
    ? savedQueryExecutionsById[activeSavedQueryTab.savedQueryId]
    : null;

  useLayoutEffect(() => {
    const element = rootRef.current;

    if (!element) {
      return;
    }

    const updateHeight = () => {
      const nextHeight = element.getBoundingClientRect().height;
      setRootHeight((currentHeight) =>
        currentHeight === nextHeight ? currentHeight : nextHeight,
      );
    };

    updateHeight();

    const observer = new ResizeObserver(() => {
      updateHeight();
    });

    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    setTitleBarBusy(
      isLoadingRootNodes ||
        isRefreshingExplorer ||
        tableViewState === "loading" ||
        isRefreshingCurrentPage ||
        activeSavedQueryExecution?.status === "running",
    );

    return () => {
      setTitleBarBusy(false);
    };
  }, [
    isLoadingRootNodes,
    isRefreshingCurrentPage,
    isRefreshingExplorer,
    activeSavedQueryExecution?.status,
    setTitleBarBusy,
    tableViewState,
  ]);

  return (
    <div
      ref={rootRef}
      data-testid="main-data-view"
      className="flex min-h-0 h-full flex-col"
    >
      <div
        data-testid="main-data-view-layout"
        style={{
          height:
            rootHeight === null
              ? undefined
              : Math.max(rootHeight - STATUS_BAR_HEIGHT, 0),
        }}
      >
        <ReactSplitView
          key="outer-split"
          defaultSizes={[dbTreeWidth, window.innerWidth - dbTreeWidth]}
          separator={false}
          onChange={(sizes: number[]) => {
            if (sizes.length > 0 && sizes[0] > 50) {
              setDbTreeWidth(sizes[0]);
            }
          }}
        >
          <ReactSplitView.Pane
            minSize={DEFAULT_DB_TREE_WIDTH / 2}
            maxSize={DEFAULT_DB_TREE_WIDTH * 2}
          >
            <DatabaseTree
              connectionId={connectionProfile?.id}
              rootNodes={rootTreeNodes}
              isLoading={isLoadingRootNodes && !hasCatalogRootNodes}
              loadError={loadError}
              onExpandNode={expandNode}
              onSelectEntity={handleSelectEntity}
              onSelectSavedQuery={handleSelectSavedQuery}
              selectedExplorerNodeId={selectedExplorerNodeId}
            />
          </ReactSplitView.Pane>

          <ReactSplitView.Pane className="flex flex-col overflow-hidden">
            <ReactSplitView
              key="inner-split"
              defaultSizes={[
                window.innerWidth - dbTreeWidth - aiPanelWidth,
                aiPanelWidth,
              ]}
              separator={false}
              onChange={(sizes: number[]) => {
                if (showAIPanel && sizes.length === 2 && sizes[1] > 50) {
                  setAiPanelWidth(Math.min(sizes[1], MAX_AI_PANEL_WIDTH));
                }
              }}
            >
              <ReactSplitView.Pane minSize={240} className="min-h-0">
                <div
                  data-testid="main-data-view-center-pane"
                  className="flex h-full min-h-0 flex-col overflow-hidden bg-background"
                >
                  <WorkspaceTabStrip
                    tabs={tabs}
                    activeTabId={activeTab?.id || null}
                    toolCallsById={toolCallsById}
                    onActivateTab={activateTab}
                    onCloseTab={closeTab}
                  />

                  <div
                    data-testid="main-data-view-tab-content"
                    className="flex-1 min-h-0 overflow-hidden"
                  >
                    {activeTab?.kind === "entity" ? (
                      <div
                        data-testid="main-data-view-entity-panel"
                        className="flex h-full min-h-0 flex-col overflow-hidden"
                      >
                        <div
                          data-testid="main-data-view-entity-content"
                          className="relative flex-1 min-h-0"
                        >
                          {tableViewState === "data" ? (
                            <DataTable table={table} />
                          ) : activeEntityTab ? (
                            entityDataError ? (
                              <div
                                data-testid="main-data-view-entity-error"
                                className="flex h-full items-center justify-center px-6 text-center text-sm text-destructive"
                              >
                                {entityDataError.message}
                              </div>
                            ) : (
                              <TablePlaceholder
                                animate={tableViewState === "loading"}
                              />
                            )
                          ) : (
                            <WorkspaceEmptyState />
                          )}
                        </div>
                      </div>
                    ) : activeTab?.kind === "sql-snapshot" ? (
                      <SQLSnapshotTabPanel
                        connectionId={connectionProfile?.id}
                        toolCall={activeSQLToolCall}
                        connectionKind={connectionProfile?.kind}
                      />
                    ) : activeTab?.kind === "saved-query" ? (
                      <SavedQueryTabPanel
                        connectionId={connectionProfile?.id}
                        connectionKind={connectionProfile?.kind}
                        savedQueryId={activeTab.savedQueryId}
                        tabId={activeTab.id}
                        onExecutedSQL={handleExecutedSQL}
                      />
                    ) : (
                      <WorkspaceEmptyState />
                    )}
                  </div>
                </div>
              </ReactSplitView.Pane>

              <ReactSplitView.Pane
                visible={showAIPanel}
                minSize={MIN_AI_PANEL_WIDTH}
                preferredSize={aiPanelWidth}
                maxSize={MAX_AI_PANEL_WIDTH}
              >
                <AIPanel
                  explorerMarkdown={explorerMarkdown}
                  opened={showAIPanel}
                  onCompletedSQLToolCall={(toolCall) => {
                    void handleExecutedSQL(toolCall.sql);
                  }}
                  selectedEntity={lastSelectedEntity}
                />
              </ReactSplitView.Pane>
            </ReactSplitView>
          </ReactSplitView.Pane>
        </ReactSplitView>
      </div>

      <MainDataStatusBar
        canRetryUpdate={canRetryUpdate}
        showUpdateInstalling={showUpdateInstalling}
        hasUpdatePriority={hasUpdatePriority}
        showUpdateReady={showUpdateReady}
        statusBarMessage={statusBarMessage}
        tableViewState={activeTab?.kind === "entity" ? tableViewState : "empty"}
        table={activeTab?.kind === "entity" ? table : null}
        totalRowCount={activeTab?.kind === "entity" ? totalRowCount : undefined}
        showPagination={activeTab?.kind === "entity"}
        isRefreshingCurrentPage={
          activeTab?.kind === "entity" ? isRefreshingCurrentPage : false
        }
        onApplyUpdate={() => {
          void applyDownloadedUpdate();
        }}
        onRetryUpdate={() => {
          void retryUpdateCheck();
        }}
        onRefreshCurrentPage={() => {
          void refetchCurrentPage();
        }}
        onToggleAIPanel={toggleAIPanel}
        onDisconnect={triggerDisconnect}
      />
    </div>
  );
};

export default memo(MainDataView);
