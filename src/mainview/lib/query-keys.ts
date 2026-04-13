export const queryKeys = {
  agent: {
    providerAvailability: () => ["agent", "providerAvailability"] as const,
    latestConversationSnapshot: (
      provider: string,
      connectionId: string | null | undefined,
    ) =>
      [
        "agent",
        "latestConversationSnapshot",
        provider,
        connectionId ?? null,
      ] as const,
  },
  connections: {
    saved: () => ["connections", "saved"] as const,
  },
  connectors: {
    manifests: () => ["connectors", "manifests"] as const,
  },
  entityData: (
    connectionId: string | null | undefined,
    entityKey: string,
    pageSize: number,
    pageIndex: number,
  ) =>
    [
      "entityData",
      connectionId ?? null,
      entityKey,
      pageSize,
      pageIndex,
    ] as const,
  savedQueries: {
    detail: (
      connectionId: string | null | undefined,
      savedQueryId: string | null | undefined,
    ) =>
      [
        "savedQueries",
        "detail",
        connectionId ?? null,
        savedQueryId ?? null,
      ] as const,
    list: (connectionId: string | null | undefined) =>
      ["savedQueries", "list", connectionId ?? null] as const,
  },
  explorer: {
    root: (connectionId?: string) =>
      ["explorer", "root", connectionId ?? null] as const,
  },
  license: {
    state: () => ["license", "state"] as const,
  },
  settings: {
    agent: () => ["settings", "agent"] as const,
    theme: () => ["settings", "theme"] as const,
  },
} as const;
