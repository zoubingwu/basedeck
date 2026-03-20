import type {
  ConnectorKind,
  DataEntityRef,
  SavedQuerySummary,
} from "@shared/contracts";
import { FileTextIcon, Table2Icon } from "lucide-react";
import { memo } from "react";
import { File, Folder, Tree } from "@/components/ui/file-tree";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { shouldAutoExpandRootExplorerNode } from "@/lib/explorer-default-expansion";
import type { ExplorerTreeNode } from "@/lib/explorer-tree";

type DatabaseTreeProps = {
  connectionKind?: ConnectorKind | null;
  rootNodes: ExplorerTreeNode[];
  isLoading: boolean;
  loadError: Error | null;
  onExpandNode: (nodeId: string) => void;
  onSelectEntity: (entity: DataEntityRef, nodeId: string) => void;
  onSelectSavedQuery: (savedQuery: SavedQuerySummary, nodeId: string) => void;
  selectedExplorerNodeId: string;
};

function renderNode(
  node: ExplorerTreeNode,
  onExpandNode: (nodeId: string) => void,
  onSelectEntity: (entity: DataEntityRef, nodeId: string) => void,
  onSelectSavedQuery: (savedQuery: SavedQuerySummary, nodeId: string) => void,
  selectedExplorerNodeId: string,
) {
  if (!node.expandable) {
    const isSelected = selectedExplorerNodeId === node.nodeId;
    const isSavedQuery = node.kind === "saved-query";

    return (
      <File
        key={node.nodeId}
        data-testid="database-tree-node"
        data-node-id={node.nodeId}
        data-node-kind={isSavedQuery ? "saved-query" : "entity"}
        data-selected={isSelected ? "true" : "false"}
        value={node.nodeId}
        isSelect={isSelected}
        onClick={(event) => {
          event.stopPropagation();
          if (isSavedQuery && node.savedQuery) {
            onSelectSavedQuery(node.savedQuery, node.nodeId);
            return;
          }

          if (node.entityRef) {
            onSelectEntity(node.entityRef, node.nodeId);
          }
        }}
        fileIcon={
          isSavedQuery ? (
            <FileTextIcon className="size-4" />
          ) : (
            <Table2Icon className="size-4" />
          )
        }
      >
        {node.label}
      </File>
    );
  }

  return (
    <Folder
      key={node.nodeId}
      data-testid="database-tree-node"
      data-node-id={node.nodeId}
      data-node-kind={
        node.kind === "saved-root"
          ? "saved-root"
          : node.kind === "saved-folder"
            ? "saved-folder"
            : "namespace"
      }
      element={node.label}
      value={node.nodeId}
      onExpand={onExpandNode}
    >
      {node.isLoadingChildren ? (
        <File
          data-testid="database-tree-node"
          data-node-id={`${node.nodeId}:loading`}
          data-node-kind="placeholder"
          isSelectable={false}
          value={`${node.nodeId}:loading`}
          className="text-muted-foreground italic"
        >
          Loading...
        </File>
      ) : node.children.length > 0 ? (
        node.children.map((child) =>
          renderNode(
            child,
            onExpandNode,
            onSelectEntity,
            onSelectSavedQuery,
            selectedExplorerNodeId,
          ),
        )
      ) : (
        <File
          data-testid="database-tree-node"
          data-node-id={`${node.nodeId}:empty`}
          data-node-kind="placeholder"
          isSelectable={false}
          value={`${node.nodeId}:empty`}
          className="text-muted-foreground italic"
        >
          Empty
        </File>
      )}
    </Folder>
  );
}

export const DatabaseTree = memo(
  ({
    connectionKind,
    rootNodes,
    isLoading,
    loadError,
    onExpandNode,
    onSelectEntity,
    onSelectSavedQuery,
    selectedExplorerNodeId,
  }: DatabaseTreeProps) => {
    const defaultExpandedItems = rootNodes
      .filter((node) =>
        shouldAutoExpandRootExplorerNode(connectionKind, node.nodeId),
      )
      .map((node) => node.nodeId);

    return (
      <ScrollArea
        data-testid="database-tree"
        className="h-full border-r border-border/70 bg-[color-mix(in_srgb,var(--sidebar)_92%,var(--background))]"
      >
        {isLoading ? (
          <div data-testid="database-tree-loading" className="space-y-2 p-3">
            <Skeleton className="h-4 rounded-md" />
            <Skeleton className="h-4 rounded-md" />
            <Skeleton className="h-4 rounded-md" />
            <Skeleton className="h-4 w-3/5 rounded-md" />
          </div>
        ) : loadError ? (
          <div
            data-testid="database-tree-error"
            className="p-3 text-sm text-destructive"
          >
            Error loading explorer: {loadError.message}
          </div>
        ) : (
          <Tree
            key={defaultExpandedItems.join("|")}
            data-testid="database-tree-container"
            className="p-2"
            initialExpandedItems={defaultExpandedItems}
          >
            {rootNodes.map((node) =>
              renderNode(
                node,
                onExpandNode,
                onSelectEntity,
                onSelectSavedQuery,
                selectedExplorerNodeId,
              ),
            )}
          </Tree>
        )}
      </ScrollArea>
    );
  },
);
