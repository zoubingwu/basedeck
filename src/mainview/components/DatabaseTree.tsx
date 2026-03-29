import type { DataEntityRef, SavedQuerySummary } from "@shared/contracts";
import { FileTextIcon, Table2Icon } from "lucide-react";
import { memo } from "react";
import { File, Folder, Tree } from "@/components/ui/file-tree";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import type { ExplorerTreeNode } from "@/lib/explorer-tree";

type DatabaseTreeProps = {
  connectionId?: string;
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
    connectionId,
    rootNodes,
    isLoading,
    loadError,
    onExpandNode,
    onSelectEntity,
    onSelectSavedQuery,
    selectedExplorerNodeId,
  }: DatabaseTreeProps) => {
    const savedRootNode =
      rootNodes.find((node) => node.kind === "saved-root") || null;
    const catalogRootNodes = rootNodes.filter(
      (node) => node.kind !== "saved-root",
    );
    const showSavedDivider =
      savedRootNode !== null && catalogRootNodes.length > 0;
    const treeKey = `${connectionId ?? "disconnected"}:${rootNodes
      .map((node) => node.nodeId)
      .join("|")}`;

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
            key={treeKey}
            data-testid="database-tree-container"
            className="p-2"
          >
            {savedRootNode
              ? renderNode(
                  savedRootNode,
                  onExpandNode,
                  onSelectEntity,
                  onSelectSavedQuery,
                  selectedExplorerNodeId,
                )
              : null}
            {showSavedDivider ? (
              <div
                data-testid="database-tree-saved-divider"
                className="px-1 py-2"
              >
                <Separator />
              </div>
            ) : null}
            {catalogRootNodes.map((node) =>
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
