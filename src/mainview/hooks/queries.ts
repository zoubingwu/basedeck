import type {
  AgentConversationSnapshot,
  AgentProvider,
  AgentProviderAvailability,
  AgentSettings,
  ConnectionProfile,
  ConnectorManifest,
  DesktopLicenseState,
  SavedQueryDetail,
  SavedQuerySummary,
  ThemeSettings,
} from "@shared/contracts";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/bridge";
import { queryKeys } from "@/lib/query-keys";

type QueryHookOptions = {
  enabled?: boolean;
};

export function useAgentSettingsQuery() {
  return useQuery<AgentSettings, Error>({
    queryKey: queryKeys.settings.agent(),
    queryFn: () => api.settings.getAgentSettings(),
    meta: {
      errorMode: "silent",
    },
    refetchOnWindowFocus: false,
  });
}

export function useAgentProviderAvailabilityQuery() {
  return useQuery<AgentProviderAvailability, Error>({
    queryKey: queryKeys.agent.providerAvailability(),
    queryFn: () => api.agent.getProviderAvailability(),
    meta: {
      errorMode: "silent",
    },
    refetchOnWindowFocus: false,
  });
}

export function useThemeSettingsQuery() {
  return useQuery<ThemeSettings, Error>({
    queryKey: queryKeys.settings.theme(),
    queryFn: () => api.settings.getThemeSettings(),
    meta: {
      errorMode: "silent",
    },
    refetchOnWindowFocus: false,
  });
}

export function useSavedConnectionsQuery() {
  return useQuery<Record<string, ConnectionProfile>, Error>({
    queryKey: queryKeys.connections.saved(),
    queryFn: async () => {
      const connections = await api.connection.listSavedConnections();
      return connections || {};
    },
    meta: {
      errorMode: "toast",
    },
  });
}

export function useSavedQueriesQuery(
  connectionId?: string | null,
  options: QueryHookOptions = {},
) {
  return useQuery<SavedQuerySummary[], Error>({
    queryKey: queryKeys.savedQueries.list(connectionId),
    queryFn: async () => {
      const queries = await api.query.listSavedQueries();
      return queries || [];
    },
    enabled: Boolean(connectionId) && options.enabled !== false,
    meta: {
      errorMode: "inline",
    },
    refetchOnWindowFocus: false,
  });
}

export function useSavedQueryDetailQuery(
  connectionId?: string | null,
  savedQueryId?: string | null,
  options: QueryHookOptions = {},
) {
  return useQuery<SavedQueryDetail, Error>({
    queryKey: queryKeys.savedQueries.detail(connectionId, savedQueryId),
    queryFn: async () => {
      if (!savedQueryId) {
        throw new Error("saved query ID is required");
      }

      return await api.query.readSavedQuery({
        savedQueryId,
      });
    },
    enabled:
      Boolean(connectionId) &&
      Boolean(savedQueryId) &&
      options.enabled !== false,
    meta: {
      errorMode: "inline",
    },
    refetchOnWindowFocus: false,
  });
}

export function useConnectorManifestsQuery() {
  return useQuery<ConnectorManifest[], Error>({
    queryKey: queryKeys.connectors.manifests(),
    queryFn: async () => {
      const connectors = await api.query.listConnectors();
      return connectors || [];
    },
    meta: {
      errorMode: "toast",
    },
  });
}

export function useLicenseStateQuery() {
  return useQuery<DesktopLicenseState, Error>({
    queryKey: queryKeys.license.state(),
    queryFn: () => api.license.getState(),
    meta: {
      errorMode: "silent",
    },
  });
}

export function useLatestConversationSnapshotQuery(
  provider: AgentProvider,
  connectionId?: string | null,
  options: QueryHookOptions = {},
) {
  return useQuery<AgentConversationSnapshot | null, Error>({
    queryKey: queryKeys.agent.latestConversationSnapshot(
      provider,
      connectionId,
    ),
    queryFn: () => {
      if (!connectionId) {
        return null;
      }

      return api.agent.getLatestConversationSnapshot({
        provider,
        connectionId,
      });
    },
    enabled: Boolean(connectionId) && options.enabled !== false,
    meta: {
      errorMode: "silent",
    },
    refetchOnWindowFocus: false,
  });
}
