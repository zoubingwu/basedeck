import { APP_DISPLAY_NAME } from "@shared/app-identity";
import {
  type ConnectionProfile,
  type ConnectorManifest,
  hasProAccess,
} from "@shared/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { Loader, PlusCircleIcon, SettingsIcon } from "lucide-react";
import { memo, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/bridge";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import {
  useConnectorManifestsQuery,
  useSavedConnectionsQuery,
} from "@/hooks/queries";
import { queryKeys } from "@/lib/query-keys";
import { useAppShellStore } from "@/stores/app-shell-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { ConnectionCard } from "./ConnectionCard";
import { ConnectionFormDialog } from "./ConnectionForm";
import SettingsModal from "./SettingModal";

const WelcomeScreen = () => {
  const queryClient = useQueryClient();
  const enterMain = useAppShellStore((state) => state.enterMain);
  const licenseState = useAppShellStore((state) => state.licenseState);
  const openUpgradePrompt = useAppShellStore(
    (state) => state.openUpgradePrompt,
  );
  const resetRuntime = useWorkspaceStore((state) => state.resetRuntime);
  const { data: savedConnections = {}, isLoading: isLoadingConnections } =
    useSavedConnectionsQuery();
  const { data: connectorManifests = [], isLoading: isLoadingConnectors } =
    useConnectorManifestsQuery();
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const connectInFlightRef = useRef(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editingConnection, setEditingConnection] = useState<{
    id: string;
    name: string;
    profile: ConnectionProfile;
  } | null>(null);
  const proAccess = hasProAccess(licenseState);

  const hasConnections = Object.keys(savedConnections).length > 0;
  const communityConnectionLimitReached =
    !proAccess && Object.keys(savedConnections).length >= 2;

  const manifestByKind = useMemo(() => {
    const map = new Map<string, ConnectorManifest>();
    for (const manifest of connectorManifests) {
      map.set(manifest.kind, manifest);
    }
    return map;
  }, [connectorManifests]);

  const deleteConnectionMutation = useMutation({
    mutationFn: async ({
      connectionId,
      connectionName,
    }: {
      connectionId: string;
      connectionName: string;
    }) => {
      await api.connection.deleteSavedConnection({ connectionId });
      return { connectionName };
    },
    onSuccess: async ({ connectionName }) => {
      toast.success("Connection Deleted", {
        description: `Connection '${connectionName}' was deleted.`,
      });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.connections.saved(),
      });
    },
    onError: (error) => {
      console.error("Delete connection error:", error);
      toast.error("Delete Failed", {
        description:
          error instanceof Error ? error.message : String(error ?? "unknown"),
      });
    },
  });

  const handleConnect = async (connectionId: string) => {
    if (connectInFlightRef.current) {
      return;
    }

    connectInFlightRef.current = true;
    setConnectingId(connectionId);
    try {
      const profile = await api.connection.connectUsingSaved({ connectionId });
      resetRuntime();
      enterMain(profile);
    } catch (error: unknown) {
      console.error(`Connect using ${connectionId} error:`, error);
      toast.error("Connection Failed", {
        description:
          error instanceof Error ? error.message : String(error ?? "unknown"),
      });
    } finally {
      connectInFlightRef.current = false;
      setConnectingId(null);
    }
  };

  const handleDelete = async (connectionId: string) => {
    const connectionName = savedConnections[connectionId]?.name || connectionId;
    deleteConnectionMutation.mutate({
      connectionId,
      connectionName,
    });
  };

  const handleAddNewConnection = () => {
    if (communityConnectionLimitReached) {
      openUpgradePrompt("connections");
      return;
    }

    setIsEditing(false);
    setEditingConnection(null);
    setIsFormOpen(true);
  };

  const handleEdit = (connectionId: string, profile: ConnectionProfile) => {
    setIsEditing(true);
    setEditingConnection({
      id: connectionId,
      name: profile.name || "",
      profile,
    });
    setIsFormOpen(true);
  };

  const sortedConnections = useMemo(() => {
    return Object.entries(savedConnections).sort(([, a], [, b]) => {
      const timeA = a.lastUsed ? new Date(a.lastUsed).getTime() : 0;
      const timeB = b.lastUsed ? new Date(b.lastUsed).getTime() : 0;
      return timeB - timeA;
    });
  }, [savedConnections]);

  const isLoading = isLoadingConnections || isLoadingConnectors;

  return (
    <div
      data-testid="welcome-screen"
      className="w-full min-h-full bg-muted/50 p-6 md:p-10"
    >
      <header
        data-testid="welcome-screen-header"
        className="flex items-center justify-between mb-8"
      >
        <div>
          <h1 className="text-2xl md:text-3xl font-bold">{`Welcome to ${APP_DISPLAY_NAME}`}</h1>
          <p className="text-muted-foreground">
            Connect and browse data across connectors.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            onClick={handleAddNewConnection}
            disabled={isLoadingConnectors}
            data-testid="welcome-screen-header-add-connection-button"
          >
            <PlusCircleIcon className="mr-2 h-4 w-4" /> Add New Connection
          </Button>

          <Tooltip>
            <SettingsModal>
              <Button
                variant="outline"
                className="size-9"
                data-testid="welcome-screen-preferences-button"
              >
                <SettingsIcon className="h-4 w-4" />
                <span className="sr-only">Preferences</span>
              </Button>
            </SettingsModal>
          </Tooltip>
        </div>
      </header>

      <section data-testid="welcome-screen-content">
        {isLoading ? (
          <div
            data-testid="welcome-screen-loading-state"
            className="flex items-center justify-center p-10 text-muted-foreground"
          >
            <Loader className="h-8 w-8 animate-spin mr-3" />
            <span>Loading connections...</span>
          </div>
        ) : hasConnections ? (
          <div
            data-testid="welcome-screen-connection-list"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-6"
          >
            {sortedConnections.map(([connectionId, profile]) => (
              <ConnectionCard
                key={connectionId}
                id={connectionId}
                name={profile.name || "Unnamed Connection"}
                profile={profile}
                connectorLabel={
                  manifestByKind.get(profile.kind)?.label || profile.kind
                }
                onConnect={handleConnect}
                onDelete={handleDelete}
                onEdit={handleEdit}
                isConnecting={connectingId === connectionId}
                lastUsed={
                  profile.lastUsed
                    ? formatDistanceToNow(new Date(profile.lastUsed), {
                        addSuffix: true,
                      })
                    : "Never"
                }
              />
            ))}
          </div>
        ) : (
          <div
            data-testid="welcome-screen-empty-state"
            className="text-center py-10 border border-dashed rounded-lg"
          >
            <h3 className="text-lg font-semibold">No Saved Connections</h3>
            <p className="text-muted-foreground mt-1 mb-4">
              Ready to explore? Add your first connection now.
            </p>
            <Button
              onClick={handleAddNewConnection}
              variant="outline"
              disabled={isLoadingConnectors}
              data-testid="welcome-screen-empty-add-connection-button"
            >
              <PlusCircleIcon className="mr-2 h-4 w-4" />
              Add New Connection
            </Button>
          </div>
        )}
      </section>

      <ConnectionFormDialog
        isOpen={isFormOpen}
        onOpenChange={setIsFormOpen}
        onConnectionSaved={() => {
          void queryClient.invalidateQueries({
            queryKey: queryKeys.connections.saved(),
          });
        }}
        isEditing={isEditing}
        defaultValues={editingConnection}
        savedConnections={savedConnections}
        connectorManifests={connectorManifests}
      />
    </div>
  );
};

export default memo(WelcomeScreen);
