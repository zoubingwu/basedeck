import { APP_DISPLAY_NAME } from "@shared/app-identity";
import { useEffect } from "react";
import { api, onEvent } from "@/bridge";
import MainDataView from "@/components/MainDataView";
import TitleBar from "@/components/TitleBar";
import UpgradePromptDialog from "@/components/UpgradePromptDialog";
import WelcomeScreen from "@/components/WelcomeScreen";
import { useAppShellStore } from "@/stores/app-shell-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

function App() {
  const currentView = useAppShellStore((state) => state.currentView);
  const connectionProfile = useAppShellStore(
    (state) => state.connectionProfile,
  );
  const setLicenseState = useAppShellStore((state) => state.setLicenseState);
  const resetToWelcome = useAppShellStore((state) => state.resetToWelcome);
  const resetRuntime = useWorkspaceStore((state) => state.resetRuntime);

  useEffect(() => {
    const cleanupDisconnected = onEvent("connection:disconnected", () => {
      resetToWelcome();
      resetRuntime();
    });

    return () => {
      cleanupDisconnected();
    };
  }, [resetRuntime, resetToWelcome]);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const localState = await api.license.getState();
        if (!cancelled) {
          setLicenseState(localState);
        }
      } catch {
        // Keep the default community state if the local read fails.
      }

      try {
        const validatedState = await api.license.validate();
        if (!cancelled) {
          setLicenseState(validatedState);
        }
      } catch {
        try {
          const latestState = await api.license.getState();
          if (!cancelled) {
            setLicenseState(latestState);
          }
        } catch {
          // Ignore secondary refresh failures during startup.
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [setLicenseState]);

  const connectionName = connectionProfile?.name?.trim() ?? "";
  const title = connectionName
    ? `${APP_DISPLAY_NAME} - ${connectionName}`
    : APP_DISPLAY_NAME;

  const renderView = () => {
    switch (currentView) {
      case "welcome":
        return <WelcomeScreen />;
      case "main":
        return <MainDataView />;
      default:
        return <div data-testid="app-shell-unknown-view">Unknown View</div>;
    }
  };

  return (
    <div
      id="App"
      data-testid="app-shell"
      className="flex h-screen w-screen flex-col overflow-hidden"
    >
      <UpgradePromptDialog />
      <TitleBar title={title} />
      <div
        data-testid="app-shell-content"
        className="flex-1 min-h-0 overflow-auto"
      >
        {renderView()}
      </div>
    </div>
  );
}

export default App;
