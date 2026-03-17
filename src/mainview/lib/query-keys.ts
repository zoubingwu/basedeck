export const queryKeys = {
  agent: {
    latestConversationSnapshot: (provider: string) =>
      ["agent", "latestConversationSnapshot", provider] as const,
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
