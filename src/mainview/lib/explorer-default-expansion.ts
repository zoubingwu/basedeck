import type { ConnectorKind } from "@shared/contracts";

type SystemNamespaceRules = {
  exact: readonly string[];
  prefixes?: readonly string[];
};

export const SYSTEM_EXPLORER_NAMESPACES_BY_CONNECTOR_KIND: Record<
  ConnectorKind,
  SystemNamespaceRules
> = {
  bigquery: {
    exact: [],
  },
  d1: {
    exact: [],
  },
  mysql: {
    exact: ["information_schema", "mysql", "performance_schema", "sys"],
  },
  postgres: {
    exact: ["information_schema", "pg_catalog"],
    prefixes: ["pg_temp", "pg_toast"],
  },
  sqlite: {
    exact: ["temp"],
  },
  tidb: {
    exact: [
      "information_schema",
      "metrics_schema",
      "mysql",
      "performance_schema",
      "sys",
    ],
  },
};

function parseNamespaceNodeId(nodeId: string): string | null {
  if (!nodeId.startsWith("ns:")) {
    return null;
  }

  try {
    return decodeURIComponent(nodeId.slice(3));
  } catch {
    return null;
  }
}

function normalizeNamespaceKey(value: string): string {
  return value.trim().toLowerCase();
}

export function isSystemExplorerNamespace(
  connectorKind?: ConnectorKind | null,
  namespaceName?: string | null,
): boolean {
  if (!connectorKind || !namespaceName) {
    return false;
  }

  const rules =
    SYSTEM_EXPLORER_NAMESPACES_BY_CONNECTOR_KIND[
      normalizeNamespaceKey(
        connectorKind,
      ) as keyof typeof SYSTEM_EXPLORER_NAMESPACES_BY_CONNECTOR_KIND
    ];
  if (!rules) {
    return false;
  }

  const normalizedNamespace = normalizeNamespaceKey(namespaceName);
  if (rules.exact.includes(normalizedNamespace)) {
    return true;
  }

  return (rules.prefixes || []).some(
    (prefix) =>
      normalizedNamespace === prefix ||
      normalizedNamespace.startsWith(`${prefix}_`),
  );
}

export function shouldAutoExpandRootExplorerNode(
  connectorKind?: ConnectorKind | null,
  nodeId?: string | null,
): boolean {
  if (!nodeId) {
    return true;
  }

  const namespaceName = parseNamespaceNodeId(nodeId);
  if (!namespaceName) {
    return true;
  }

  return !isSystemExplorerNamespace(connectorKind, namespaceName);
}
