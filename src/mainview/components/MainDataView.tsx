import type {
  DataEntityRef,
  EntityDataPage,
  ExplorerNode,
} from "@shared/contracts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type CellContext,
  type ColumnDef,
  getCoreRowModel,
  getPaginationRowModel,
  type PaginationState,
  type Table as ReactTable,
  type Updater,
  useReactTable,
} from "@tanstack/react-table";
import { useMemoizedFn } from "ahooks";
import { Allotment as ReactSplitView } from "allotment";
import { api, onEvent } from "@/bridge";
import { AIPanel } from "@/components/AIPanel";
import { DatabaseTree, type ExplorerTreeNode } from "@/components/DatabaseTree";
import "allotment/dist/style.css";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useImmer } from "use-immer";
import { useAppShellStore } from "@/stores/app-shell-store";
import {
  DEFAULT_AI_PANEL_WIDTH,
  DEFAULT_DB_TREE_WIDTH,
  useWorkspaceStore,
} from "@/stores/workspace-store";
import DataTable from "./DataTable";
import MainDataStatusBar from "./MainDataStatusBar";
import TablePlaceholder from "./TablePlaceHolder";

type TableRowData = Record<string, any>;

const ROOT_PARENT_KEY = "__root__";
const UPDATE_CHECK_INTERVAL_MS = 8 * 60 * 60 * 1000;
const UPDATE_INSTALLING_MESSAGE = "Installing update...";
const UPDATE_READY_MESSAGE = "Click to restart and update";

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error ?? "unknown error");
}

function normalizeExplorerNodes(nodes: ExplorerNode[]): ExplorerNode[] {
  return [...nodes].sort((a, b) => {
    if (a.expandable && !b.expandable) {
      return -1;
    }
    if (!a.expandable && b.expandable) {
      return 1;
    }
    return a.label.localeCompare(b.label);
  });
}

function toTreeNodes(
  parentKey: string,
  childrenByParent: Record<string, ExplorerNode[]>,
  loadingParents: Record<string, boolean>,
  namespaceDisplayName?: string,
): ExplorerTreeNode[] {
  const children = childrenByParent[parentKey] || [];

  return children.map((node) => ({
    nodeId: node.nodeId,
    label: node.label,
    expandable: node.expandable,
    isLoadingChildren: !!loadingParents[node.nodeId],
    entityRef: node.entityRef
      ? {
          ...node.entityRef,
          nodeId: node.nodeId,
          namespaceDisplayName:
            node.entityRef.namespaceDisplayName || namespaceDisplayName,
        }
      : undefined,
    children: node.expandable
      ? toTreeNodes(
          node.nodeId,
          childrenByParent,
          loadingParents,
          node.kind === "namespace" ? node.label : namespaceDisplayName,
        )
      : [],
  }));
}

function entityTitle(entity: DataEntityRef | null): string {
  if (!entity) {
    return "";
  }

  const namespaceTitle = entity.namespaceDisplayName || entity.namespace;
  if (namespaceTitle) {
    return `${namespaceTitle}.${entity.name}`;
  }

  return entity.name;
}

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
  const [childrenByParent, setChildrenByParent] = useImmer<
    Record<string, ExplorerNode[]>
  >({
    [ROOT_PARENT_KEY]: [],
  });
  const [loadingParents, setLoadingParents] = useImmer<Record<string, boolean>>(
    {},
  );
  const [treeLoadError, setTreeLoadError] = useState<Error | null>(null);

  const loadedParentRef = useRef(new Set<string>());
  const updateFlowRunningRef = useRef(false);
  const applyUpdateRunningRef = useRef(false);
  const updateCheckTimerRef = useRef<number | null>(null);

  const runAutoUpdateCheck = useMemoizedFn(async (silent = false) => {
    if (updateFlowRunningRef.current || updateStatus === "ready") {
      return;
    }

    updateFlowRunningRef.current = true;

    try {
      const localInfo = await api.updater.getLocalInfo();
      if (localInfo.channel === "dev" || !localInfo.baseUrl.trim()) {
        return;
      }

      const checkResult = await api.updater.checkForUpdate();
      if (checkResult.error || !checkResult.updateAvailable) {
        return;
      }

      setUpdateStatus("installing");
      const downloadResult = await api.updater.downloadUpdate();

      if (downloadResult.error) {
        setUpdateStatus("idle");
        appendActivityLog(`Update download failed: ${downloadResult.error}`);
        return;
      }

      if (downloadResult.updateReady) {
        setUpdateStatus("ready");
      }
    } catch (error) {
      setUpdateStatus("idle");
      if (!silent) {
        appendActivityLog(`Update check failed: ${toErrorMessage(error)}`);
      }
    } finally {
      updateFlowRunningRef.current = false;
    }
  });

  const applyDownloadedUpdate = useMemoizedFn(async () => {
    if (applyUpdateRunningRef.current || updateStatus !== "ready") {
      return;
    }

    applyUpdateRunningRef.current = true;

    try {
      await api.updater.applyUpdate();
    } catch (error) {
      appendActivityLog(`Update apply failed: ${toErrorMessage(error)}`);
    } finally {
      applyUpdateRunningRef.current = false;
    }
  });

  useEffect(() => {
    void runAutoUpdateCheck();
    updateCheckTimerRef.current = window.setInterval(() => {
      void runAutoUpdateCheck(true);
    }, UPDATE_CHECK_INTERVAL_MS);

    const cleanupUpdateStatus = onEvent("app:update:status", (payload) => {
      if (payload.status === "download-complete") {
        setUpdateStatus("ready");
      }
    });

    return () => {
      cleanupUpdateStatus();
      if (updateCheckTimerRef.current !== null) {
        window.clearInterval(updateCheckTimerRef.current);
        updateCheckTimerRef.current = null;
      }
    };
  }, [runAutoUpdateCheck]);

  const {
    data: rootNodesData,
    isLoading: isLoadingRootNodes,
    error: rootNodesError,
  } = useQuery<ExplorerNode[], Error>({
    queryKey: ["explorer", "root", connectionProfile?.id],
    queryFn: () => api.query.listExplorerNodes({ parentNodeId: null }),
    enabled: Boolean(connectionProfile?.id),
    staleTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const normalizedRootNodes = useMemo(
    () => normalizeExplorerNodes(rootNodesData || []),
    [rootNodesData],
  );
  const rootNodeIdsKey = useMemo(
    () =>
      normalizedRootNodes
        .map(
          (node) => `${node.nodeId}:${node.label}:${node.expandable ? 1 : 0}`,
        )
        .join("|"),
    [normalizedRootNodes],
  );

  const loadChildren = useMemoizedFn(async (parentNodeId: string) => {
    if (loadedParentRef.current.has(parentNodeId)) {
      return;
    }

    setLoadingParents((draft) => {
      draft[parentNodeId] = true;
    });

    try {
      const children = await api.query.listExplorerNodes({ parentNodeId });
      const sorted = normalizeExplorerNodes(children);
      setChildrenByParent((draft) => {
        draft[parentNodeId] = sorted;
      });
      loadedParentRef.current.add(parentNodeId);
      setTreeLoadError(null);
    } catch (error) {
      const normalized =
        error instanceof Error ? error : new Error(String(error ?? "unknown"));
      setTreeLoadError(normalized);
      appendActivityLog(`Explorer load failed: ${normalized.message}`);
    } finally {
      setLoadingParents((draft) => {
        draft[parentNodeId] = false;
      });
    }
  });

  useEffect(() => {
    setChildrenByParent((draft) => {
      draft[ROOT_PARENT_KEY] = normalizedRootNodes;
    });

    loadedParentRef.current.clear();
    loadedParentRef.current.add(ROOT_PARENT_KEY);

    for (const node of normalizedRootNodes) {
      if (node.expandable) {
        void loadChildren(node.nodeId);
      }
    }
  }, [loadChildren, rootNodeIdsKey]);

  const { data: entityData, isFetching: isFetchingEntityData } = useQuery<
    EntityDataPage,
    Error
  >({
    enabled: Boolean(selectedEntity),
    queryKey: ["entityData", selectedEntity, currentPageSize, currentPageIndex],
    queryFn: async () => {
      if (!selectedEntity) {
        throw new Error("entity selection is required");
      }

      const titleTarget = entityTitle(selectedEntity);

      try {
        appendActivityLog(`Fetching data from ${titleTarget}...`);
        const res = await api.query.readEntity({
          entity: selectedEntity,
          limit: currentPageSize,
          offset: currentPageIndex * currentPageSize,
        });
        appendActivityLog(`Fetched data from ${titleTarget}`);
        return res;
      } catch (error: unknown) {
        appendActivityLog(
          `Error fetching ${titleTarget}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        toast.error("Error fetching entity data", {
          description:
            error instanceof Error ? error.message : String(error ?? "unknown"),
        });
        throw error;
      }
    },
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<ColumnDef<TableRowData>[]>(() => {
    const renderCell = (info: CellContext<TableRowData, unknown>) => {
      const value = info.getValue();
      if (value === null || value === undefined) {
        return <span className="text-muted-foreground italic">NULL</span>;
      }
      if (value === "") {
        return <span className="text-muted-foreground italic">EMPTY</span>;
      }
      return String(value).slice(0, 10000);
    };

    if (!entityData?.fields) {
      return [];
    }

    return entityData.fields.map(
      (field): ColumnDef<TableRowData> => ({
        accessorKey: field.name,
        header: field.name,
        cell: renderCell,
      }),
    );
  }, [entityData?.fields]);

  const totalRowCount = entityData?.totalRows;

  const pagination = useMemo(
    () => ({
      pageIndex: currentPageIndex,
      pageSize: currentPageSize,
    }),
    [currentPageIndex, currentPageSize],
  );

  const pageCount = useMemo(() => {
    if (totalRowCount != null && totalRowCount >= 0) {
      return Math.ceil(totalRowCount / currentPageSize);
    }
    return -1;
  }, [totalRowCount, currentPageSize]);

  const tableViewState = (() => {
    if (isLoadingRootNodes) {
      return "init";
    }

    if (isFetchingEntityData) {
      return "loading";
    }

    if (selectedEntity && entityData?.fields?.length) {
      return "data";
    }

    return "empty";
  })();

  const handleSelectEntity = useMemoizedFn((entity: DataEntityRef) => {
    selectEntity(entity);
  });

  const handleExpandNode = useMemoizedFn((nodeId: string) => {
    void loadChildren(nodeId);
  });

  const handlePaginationChange = useMemoizedFn(
    (updaterOrValue: Updater<PaginationState>) => {
      const nextPagination =
        typeof updaterOrValue === "function"
          ? updaterOrValue(pagination)
          : updaterOrValue;

      setPagination(nextPagination.pageIndex, nextPagination.pageSize);
    },
  );

  const data = useMemo(() => entityData?.rows ?? [], [entityData]);

  const table: ReactTable<TableRowData> = useReactTable({
    data,
    columns,
    state: {
      pagination,
    },
    manualPagination: true,
    pageCount,
    onPaginationChange: handlePaginationChange,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    defaultColumn: {
      minSize: 0,
      size: Number.MAX_SAFE_INTEGER,
      maxSize: Number.MAX_SAFE_INTEGER,
    },
  });

  const rootTreeNodes = useMemo(
    () => toTreeNodes(ROOT_PARENT_KEY, childrenByParent, loadingParents),
    [childrenByParent, loadingParents],
  );
  const hasUpdatePriority = updateStatus !== "idle";
  const showUpdateInstalling = updateStatus === "installing";
  const showUpdateReady = updateStatus === "ready";
  const statusBarMessage = hasUpdatePriority
    ? showUpdateReady
      ? UPDATE_READY_MESSAGE
      : UPDATE_INSTALLING_MESSAGE
    : activityLog.length > 0
      ? activityLog[activityLog.length - 1]
      : "Ready";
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
              loadError={rootNodesError || treeLoadError}
              onExpandNode={handleExpandNode}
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
                  <DataTable<TableRowData> table={table} />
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
