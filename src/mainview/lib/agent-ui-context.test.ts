import { describe, expect, it } from "bun:test";
import { buildExplorerMarkdownContext } from "./agent-ui-context";
import type { ExplorerTreeNode } from "./explorer-tree";

function makeTreeNode(overrides: Partial<ExplorerTreeNode>): ExplorerTreeNode {
  return {
    nodeId: "node",
    label: "node",
    kind: "catalog-entity",
    expandable: false,
    children: [],
    ...overrides,
  };
}

describe("agent UI context", () => {
  it("formats a compact explorer markdown tree", () => {
    const markdown = buildExplorerMarkdownContext({
      isLoadingRootNodes: false,
      loadError: null,
      rootTreeNodes: [
        makeTreeNode({
          nodeId: "ns:main",
          label: "main",
          expandable: true,
          childrenLoaded: true,
          children: [
            makeTreeNode({
              nodeId: "entity:main:table:users",
              label: "users",
              description: "customer accounts",
              entityRef: {
                connectorKind: "sqlite",
                entityType: "table",
                namespace: "main",
                name: "users",
              },
            }),
            makeTreeNode({
              nodeId: "entity:main:view:active_orders",
              label: "active_orders",
              entityRef: {
                connectorKind: "sqlite",
                entityType: "view",
                namespace: "main",
                name: "active_orders",
              },
            }),
          ],
        }),
      ],
    });

    expect(markdown).toBe(
      [
        "Available namespaces and entities",
        "",
        "- main",
        "  - users (customer accounts)",
        "  - active_orders (view)",
      ].join("\n"),
    );
  });

  it("drops empty descriptions and incomplete trees", () => {
    expect(
      buildExplorerMarkdownContext({
        isLoadingRootNodes: false,
        loadError: null,
        rootTreeNodes: [
          makeTreeNode({
            nodeId: "ns:main",
            label: "main",
            expandable: true,
            childrenLoaded: true,
            children: [
              makeTreeNode({
                nodeId: "entity:main:table:orders",
                label: "orders",
                description: "   ",
                entityRef: {
                  connectorKind: "sqlite",
                  entityType: "table",
                  namespace: "main",
                  name: "orders",
                },
              }),
            ],
          }),
        ],
      }),
    ).toBe(
      ["Available namespaces and entities", "", "- main", "  - orders"].join(
        "\n",
      ),
    );

    expect(
      buildExplorerMarkdownContext({
        isLoadingRootNodes: false,
        loadError: null,
        rootTreeNodes: [
          makeTreeNode({
            nodeId: "ns:main",
            label: "main",
            expandable: true,
            isLoadingChildren: true,
            childrenLoaded: false,
            children: [],
          }),
        ],
      }),
    ).toBe("");
  });
});
