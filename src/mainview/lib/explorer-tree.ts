import type { DataEntityRef, SavedQuerySummary } from "@shared/contracts";

export type ExplorerTreeNodeKind =
  | "catalog-group"
  | "catalog-entity"
  | "saved-folder"
  | "saved-root"
  | "saved-query";

export type ExplorerTreeNode = {
  nodeId: string;
  label: string;
  kind: ExplorerTreeNodeKind;
  description?: string;
  expandable: boolean;
  isLoadingChildren?: boolean;
  childrenLoaded?: boolean;
  entityRef?: DataEntityRef;
  savedQuery?: SavedQuerySummary;
  children: ExplorerTreeNode[];
};
