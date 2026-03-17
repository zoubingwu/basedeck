import type {
  AgentConversationSnapshot,
  AgentProvider,
  AgentSettings,
  ConnectionProfile,
  ConnectorManifest,
  DesktopLicenseState,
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
  options: QueryHookOptions = {},
) {
  return useQuery<AgentConversationSnapshot | null, Error>({
    queryKey: queryKeys.agent.latestConversationSnapshot(provider),
    queryFn: () =>
      api.agent.getLatestConversationSnapshot({
        provider,
      }),
    enabled: options.enabled,
    meta: {
      errorMode: "silent",
    },
  });
}
