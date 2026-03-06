import type { DataEntityRef } from "@shared/contracts";
import { useMemoizedFn } from "ahooks";
import { Allotment as ReactSplitView } from "allotment";
import { api } from "@/bridge";
import { AIPanel } from "@/components/AIPanel";
import { DatabaseTree } from "@/components/DatabaseTree";
import { useEntityTableState } from "@/hooks/use-entity-table-state";
import { useExplorerState } from "@/hooks/use-explorer-state";
import { useUpdaterState } from "@/hooks/use-updater-state";
import "allotment/dist/style.css";
import { memo } from "react";
import { useAppShellStore } from "@/stores/app-shell-store";
import {
  DEFAULT_AI_PANEL_WIDTH,
  DEFAULT_DB_TREE_WIDTH,
  useWorkspaceStore,
} from "@/stores/workspace-store";
import DataTable from "./DataTable";
import MainDataStatusBar from "./MainDataStatusBar";
import TablePlaceholder from "./TablePlaceHolder";

const MainDataView = () => {
  const connectionProfile = useAppShellStore(
    (state) => state.connectionProfile,
  );
  const activityLog = useWorkspaceStore((state) => state.activityLog);
  const currentPageSize = useWorkspaceStore((state) => state.pageSize);
  const currentPageIndex = useWorkspaceStore((state) => state.pageIndex);
  const selectedEntity = useWorkspaceStore((state) => state.selectedEntity);
  const selectedEntityNodeId = useWorkspaceStore(
    (state) => state.selectedEntityNodeId,
  );
  const dbTreeWidth = useWorkspaceStore((state) => state.dbTreeWidth);
  const aiPanelWidth = useWorkspaceStore((state) => state.aiPanelWidth);
  const showAIPanel = useWorkspaceStore((state) => state.showAIPanel);
  const updateStatus = useWorkspaceStore((state) => state.updateStatus);
  const appendActivityLog = useWorkspaceStore(
    (state) => state.appendActivityLog,
  );
  const selectEntity = useWorkspaceStore((state) => state.selectEntity);
  const setPagination = useWorkspaceStore((state) => state.setPagination);
  const setDbTreeWidth = useWorkspaceStore((state) => state.setDbTreeWidth);
  const setAiPanelWidth = useWorkspaceStore((state) => state.setAiPanelWidth);
  const toggleAIPanel = useWorkspaceStore((state) => state.toggleAIPanel);
  const setUpdateStatus = useWorkspaceStore((state) => state.setUpdateStatus);
  const { expandNode, isLoadingRootNodes, loadError, rootTreeNodes } =
    useExplorerState({
      appendActivityLog,
      connectionId: connectionProfile?.id,
    });
  const {
    applyDownloadedUpdate,
    hasUpdatePriority,
    showUpdateInstalling,
    showUpdateReady,
    statusBarMessage,
  } = useUpdaterState({
    activityLog,
    appendActivityLog,
    setUpdateStatus,
    updateStatus,
  });
  const { table, tableViewState, totalRowCount } = useEntityTableState({
    appendActivityLog,
    isInitializing: isLoadingRootNodes,
    pageIndex: currentPageIndex,
    pageSize: currentPageSize,
    selectedEntity,
    setPagination,
  });

  const handleSelectEntity = useMemoizedFn((entity: DataEntityRef) => {
    selectEntity(entity);
  });

  const triggerDisconnect = useMemoizedFn(() => {
    void api.connection.disconnect();
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-1 min-h-0 overflow-hidden">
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
              rootNodes={rootTreeNodes}
              isLoading={isLoadingRootNodes && rootTreeNodes.length === 0}
              loadError={loadError}
              onExpandNode={expandNode}
              onSelectEntity={handleSelectEntity}
              selectedEntityNodeId={selectedEntityNodeId}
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
                  setAiPanelWidth(sizes[1]);
                }
              }}
            >
              <ReactSplitView.Pane minSize={200} className="min-h-0">
                {tableViewState === "data" ? (
                  <DataTable table={table} />
                ) : (
                  <TablePlaceholder animate={tableViewState === "loading"} />
                )}
              </ReactSplitView.Pane>

              <ReactSplitView.Pane
                visible={showAIPanel}
                minSize={DEFAULT_AI_PANEL_WIDTH / 2}
                preferredSize={aiPanelWidth}
                maxSize={DEFAULT_AI_PANEL_WIDTH * 2}
              >
                <AIPanel opened={showAIPanel} selectedEntity={selectedEntity} />
              </ReactSplitView.Pane>
            </ReactSplitView>
          </ReactSplitView.Pane>
        </ReactSplitView>
      </div>

      <MainDataStatusBar
        showUpdateInstalling={showUpdateInstalling}
        hasUpdatePriority={hasUpdatePriority}
        showUpdateReady={showUpdateReady}
        statusBarMessage={statusBarMessage}
        activityLog={activityLog}
        tableViewState={tableViewState}
        table={table}
        totalRowCount={totalRowCount}
        onApplyUpdate={() => {
          void applyDownloadedUpdate();
        }}
        onToggleAIPanel={toggleAIPanel}
        onDisconnect={triggerDisconnect}
      />
    </div>
  );
};

export default memo(MainDataView);
