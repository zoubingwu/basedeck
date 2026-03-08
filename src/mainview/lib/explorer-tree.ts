import type { DataEntityRef } from "@shared/contracts";

export type ExplorerTreeNode = {
  nodeId: string;
  label: string;
  description?: string;
  expandable: boolean;
  isLoadingChildren?: boolean;
  childrenLoaded?: boolean;
  entityRef?: DataEntityRef;
  children: ExplorerTreeNode[];
};
