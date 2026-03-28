import type { ExplorerTreeNode } from "@/lib/explorer-tree";

type ExplorerContextInput = {
  rootTreeNodes: ExplorerTreeNode[];
  isLoadingRootNodes: boolean;
  loadError: Error | null;
};

function cleanText(input?: string): string {
  return typeof input === "string" ? input.trim() : "";
}

function isExplorerTreeLoaded(nodes: ExplorerTreeNode[]): boolean {
  return nodes.every((node) => {
    if (!node.expandable) {
      return true;
    }

    if (node.isLoadingChildren || !node.childrenLoaded) {
      return false;
    }

    return isExplorerTreeLoaded(node.children);
  });
}

function formatNodeSuffix(node: ExplorerTreeNode): string {
  const tags: string[] = [];
  if (node.entityRef?.entityType === "view") {
    tags.push("view");
  } else if (node.entityRef?.entityType === "external") {
    tags.push("external");
  }

  const description = cleanText(node.description);
  if (description) {
    tags.push(description);
  }

  return tags.length > 0 ? ` (${tags.join("; ")})` : "";
}

function renderNodeLines(
  node: ExplorerTreeNode,
  depth: number,
  lines: string[],
): void {
  lines.push(`${"  ".repeat(depth)}- ${node.label}${formatNodeSuffix(node)}`);

  for (const child of node.children) {
    renderNodeLines(child, depth + 1, lines);
  }
}

export function buildExplorerMarkdownContext(
  input: ExplorerContextInput,
): string {
  if (
    input.isLoadingRootNodes ||
    input.loadError ||
    input.rootTreeNodes.length === 0 ||
    !isExplorerTreeLoaded(input.rootTreeNodes)
  ) {
    return "";
  }

  const lines = ["Available namespaces and entities", ""];
  for (const node of input.rootTreeNodes) {
    renderNodeLines(node, 0, lines);
  }

  return lines.join("\n");
}
