import type { ConnectorKind, ExplorerNode } from "@shared/contracts";
import { useQuery } from "@tanstack/react-query";
import { useMemoizedFn } from "ahooks";
import { useEffect, useMemo, useRef, useState } from "react";
import { useImmer } from "use-immer";
import { api } from "@/bridge";
import { shouldAutoExpandRootExplorerNode } from "@/lib/explorer-default-expansion";
import type { ExplorerTreeNode } from "@/lib/explorer-tree";
import { queryKeys } from "@/lib/query-keys";

const ROOT_PARENT_KEY = "__root__";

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
    description: node.description,
    expandable: node.expandable,
    isLoadingChildren: !!loadingParents[node.nodeId],
    childrenLoaded: Object.prototype.hasOwnProperty.call(
      childrenByParent,
      node.nodeId,
    ),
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

type UseExplorerStateInput = {
  appendActivityLog: (log: string) => void;
  connectionId?: string;
  connectionKind?: ConnectorKind | null;
};

export function useExplorerState({
  appendActivityLog,
  connectionId,
  connectionKind,
}: UseExplorerStateInput) {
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

  const {
    data: rootNodesData,
    isLoading: isLoadingRootNodes,
    error: rootNodesError,
  } = useQuery<ExplorerNode[], Error>({
    queryKey: queryKeys.explorer.root(connectionId),
    queryFn: () => api.query.listExplorerNodes({ parentNodeId: null }),
    enabled: Boolean(connectionId),
    meta: {
      errorMode: "inline",
    },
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
      setChildrenByParent((draft) => {
        draft[parentNodeId] = normalizeExplorerNodes(children);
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
      if (
        node.expandable &&
        shouldAutoExpandRootExplorerNode(connectionKind, node.nodeId)
      ) {
        void loadChildren(node.nodeId);
      }
    }
  }, [connectionKind, loadChildren, rootNodeIdsKey, setChildrenByParent]);

  const rootTreeNodes = useMemo(
    () => toTreeNodes(ROOT_PARENT_KEY, childrenByParent, loadingParents),
    [childrenByParent, loadingParents],
  );

  const expandNode = useMemoizedFn((nodeId: string) => {
    void loadChildren(nodeId);
  });

  return {
    expandNode,
    isLoadingRootNodes,
    loadError: rootNodesError ?? treeLoadError,
    rootTreeNodes,
  };
}
