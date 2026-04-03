import type {
  ConnectorKind,
  ExplorerNode,
  SavedQuerySummary,
} from "@shared/contracts";
import { useQuery } from "@tanstack/react-query";
import { useMemoizedFn } from "ahooks";
import { useEffect, useMemo, useRef, useState } from "react";
import { useImmer } from "use-immer";
import { api } from "@/bridge";
import { useSavedQueriesQuery } from "@/hooks/queries";
import { shouldPreloadRootExplorerNode } from "@/lib/explorer-root-preload";
import type { ExplorerTreeNode } from "@/lib/explorer-tree";
import { queryKeys } from "@/lib/query-keys";

const ROOT_PARENT_KEY = "__root__";
const SAVED_ROOT_NODE_ID = "__saved__";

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
    kind: node.expandable ? "catalog-group" : "catalog-entity",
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

function buildSavedRootNode(
  savedQueries: SavedQuerySummary[],
  isLoading: boolean,
): ExplorerTreeNode {
  const rootNode: ExplorerTreeNode = {
    nodeId: SAVED_ROOT_NODE_ID,
    label: "saved",
    kind: "saved-root",
    expandable: true,
    isLoadingChildren: isLoading,
    childrenLoaded: !isLoading,
    children: [],
  };

  for (const savedQuery of savedQueries) {
    const segments = savedQuery.id.split("/").filter((segment) => segment);
    let currentNode = rootNode;
    let currentPath = "";

    for (const [index, segment] of segments.entries()) {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      const isLeaf = index === segments.length - 1;

      if (isLeaf) {
        currentNode.children.push({
          nodeId: `${SAVED_ROOT_NODE_ID}:${currentPath}`,
          label: savedQuery.title,
          kind: "saved-query",
          expandable: false,
          childrenLoaded: true,
          savedQuery,
          children: [],
        });
        continue;
      }

      const existingFolder = currentNode.children.find(
        (child) =>
          child.kind === "saved-folder" &&
          child.nodeId === `${SAVED_ROOT_NODE_ID}:${currentPath}`,
      );
      if (existingFolder) {
        currentNode = existingFolder;
        continue;
      }

      const nextFolder: ExplorerTreeNode = {
        nodeId: `${SAVED_ROOT_NODE_ID}:${currentPath}`,
        label: segment,
        kind: "saved-folder",
        expandable: true,
        childrenLoaded: true,
        children: [],
      };
      currentNode.children.push(nextFolder);
      currentNode = nextFolder;
    }
  }

  const sortNodes = (nodes: ExplorerTreeNode[]): ExplorerTreeNode[] =>
    [...nodes]
      .sort((a, b) => {
        if (a.expandable && !b.expandable) {
          return -1;
        }
        if (!a.expandable && b.expandable) {
          return 1;
        }
        return a.label.localeCompare(b.label);
      })
      .map((node) =>
        node.expandable
          ? {
              ...node,
              children: sortNodes(node.children),
            }
          : node,
      );

  return {
    ...rootNode,
    children: sortNodes(rootNode.children),
  };
}

type UseExplorerStateInput = {
  connectionId?: string;
  connectionKind?: ConnectorKind | null;
};

export function useExplorerState({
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
  const [isRefreshingExplorer, setIsRefreshingExplorer] = useState(false);
  const [treeLoadError, setTreeLoadError] = useState<Error | null>(null);
  const loadedParentRef = useRef(new Set<string>());
  const treeGenerationRef = useRef(0);
  const {
    data: savedQueriesData,
    isLoading: isLoadingSavedQueries,
    error: savedQueriesError,
  } = useSavedQueriesQuery(connectionId, {
    enabled: Boolean(connectionId),
  });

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

  const loadChildren = useMemoizedFn(
    async (
      parentNodeId: string,
      generation = treeGenerationRef.current,
      options: { force?: boolean } = {},
    ) => {
      if (
        generation !== treeGenerationRef.current ||
        (!options.force && loadedParentRef.current.has(parentNodeId))
      ) {
        return;
      }

      setLoadingParents((draft) => {
        draft[parentNodeId] = true;
      });

      try {
        const children = await api.query.listExplorerNodes({ parentNodeId });
        if (generation !== treeGenerationRef.current) {
          return;
        }

        setChildrenByParent((draft) => {
          draft[parentNodeId] = normalizeExplorerNodes(children);
        });
        loadedParentRef.current.add(parentNodeId);
        setTreeLoadError(null);
      } catch (error) {
        if (generation !== treeGenerationRef.current) {
          return;
        }

        const normalized =
          error instanceof Error
            ? error
            : new Error(String(error ?? "unknown"));
        setTreeLoadError(normalized);
      } finally {
        if (generation !== treeGenerationRef.current) {
          return;
        }

        setLoadingParents((draft) => {
          draft[parentNodeId] = false;
        });
      }
    },
  );

  const refreshExplorer = useMemoizedFn(async () => {
    if (!connectionId) {
      return;
    }

    const parentsToReload = Array.from(loadedParentRef.current).filter(
      (nodeId) => nodeId !== ROOT_PARENT_KEY,
    );

    treeGenerationRef.current += 1;
    const generation = treeGenerationRef.current;

    setIsRefreshingExplorer(true);
    try {
      const freshRootNodes = normalizeExplorerNodes(
        await api.query.listExplorerNodes({ parentNodeId: null }),
      );

      setChildrenByParent({
        [ROOT_PARENT_KEY]: freshRootNodes,
      });
      setLoadingParents({});
      setTreeLoadError(null);

      loadedParentRef.current.clear();
      loadedParentRef.current.add(ROOT_PARENT_KEY);

      for (const parentNodeId of parentsToReload) {
        await loadChildren(parentNodeId, generation, { force: true });
      }
    } finally {
      setIsRefreshingExplorer(false);
    }
  });

  useEffect(() => {
    treeGenerationRef.current += 1;
    const generation = treeGenerationRef.current;

    setChildrenByParent({
      [ROOT_PARENT_KEY]: normalizedRootNodes,
    });
    setLoadingParents({});
    setTreeLoadError(null);

    loadedParentRef.current.clear();
    loadedParentRef.current.add(ROOT_PARENT_KEY);

    for (const node of normalizedRootNodes) {
      if (
        node.expandable &&
        shouldPreloadRootExplorerNode(connectionKind, node.nodeId)
      ) {
        void loadChildren(node.nodeId, generation);
      }
    }
  }, [
    connectionId,
    connectionKind,
    loadChildren,
    rootNodeIdsKey,
    setChildrenByParent,
    setLoadingParents,
  ]);

  const catalogRootTreeNodes = useMemo(
    () => toTreeNodes(ROOT_PARENT_KEY, childrenByParent, loadingParents),
    [childrenByParent, loadingParents],
  );
  const rootTreeNodes = useMemo(
    () => [
      buildSavedRootNode(savedQueriesData || [], isLoadingSavedQueries),
      ...catalogRootTreeNodes,
    ],
    [catalogRootTreeNodes, isLoadingSavedQueries, savedQueriesData],
  );

  const expandNode = useMemoizedFn((nodeId: string) => {
    if (
      nodeId === SAVED_ROOT_NODE_ID ||
      nodeId.startsWith(`${SAVED_ROOT_NODE_ID}:`)
    ) {
      return;
    }

    void loadChildren(nodeId);
  });

  return {
    expandNode,
    isLoadingRootNodes: isLoadingRootNodes || isLoadingSavedQueries,
    isRefreshingExplorer,
    loadError: rootNodesError ?? savedQueriesError ?? treeLoadError,
    refreshExplorer,
    rootTreeNodes,
  };
}
