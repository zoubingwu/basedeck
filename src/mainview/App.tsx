import { APP_DISPLAY_NAME } from "@shared/app-identity";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { APP_EVENTS, api, onEvent } from "@/bridge";
import MainDataView from "@/components/MainDataView";
import TitleBar from "@/components/TitleBar";
import UpgradePromptDialog from "@/components/UpgradePromptDialog";
import WelcomeScreen from "@/components/WelcomeScreen";
import { useLicenseStateQuery } from "@/hooks/queries";
import { queryKeys } from "@/lib/query-keys";
import { useAppShellStore } from "@/stores/app-shell-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type RuntimePlatform = "darwin" | "win32" | "linux";

function inferRuntimePlatform(): RuntimePlatform {
  const userAgent = navigator.userAgent.toLowerCase();
  if (userAgent.includes("mac")) {
    return "darwin";
  }
  if (userAgent.includes("win")) {
    return "win32";
  }
  return "linux";
}

function App() {
  const queryClient = useQueryClient();
  const [runtimePlatform, setRuntimePlatform] = useState<RuntimePlatform>(
    inferRuntimePlatform(),
  );
  const currentView = useAppShellStore((state) => state.currentView);
  const connectionProfile = useAppShellStore(
    (state) => state.connectionProfile,
  );
  const setLicenseState = useAppShellStore((state) => state.setLicenseState);
  const resetToWelcome = useAppShellStore((state) => state.resetToWelcome);
  const resetRuntime = useWorkspaceStore((state) => state.resetRuntime);
  const { data: localLicenseState } = useLicenseStateQuery();

  useEffect(() => {
    const cleanupDisconnected = onEvent("connection:disconnected", () => {
      resetToWelcome();
      resetRuntime();
    });
    const cleanupLicenseChanged = onEvent(
      APP_EVENTS.appLicenseStateChanged,
      (licenseState) => {
        queryClient.setQueryData(queryKeys.license.state(), licenseState);
        setLicenseState(licenseState);
      },
    );

    return () => {
      cleanupDisconnected();
      cleanupLicenseChanged();
    };
  }, [queryClient, resetRuntime, resetToWelcome, setLicenseState]);

  useEffect(() => {
    if (!localLicenseState) {
      return;
    }

    setLicenseState(localLicenseState);
  }, [localLicenseState, setLicenseState]);

  useEffect(() => {
    let cancelled = false;

    void api.window
      .getRuntimePlatform()
      .then((platform) => {
        if (!cancelled) {
          setRuntimePlatform(platform);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const validatedState = await api.license.validate();
        if (cancelled) {
          return;
        }

        queryClient.setQueryData(queryKeys.license.state(), validatedState);
        setLicenseState(validatedState);
      } catch {
        try {
          const latestState = await api.license.getState();
          if (cancelled) {
            return;
          }

          queryClient.setQueryData(queryKeys.license.state(), latestState);
          setLicenseState(latestState);
        } catch {
          // Ignore secondary refresh failures during startup.
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [queryClient, setLicenseState]);

  const connectionName = connectionProfile?.name?.trim() ?? "";
  const title = connectionName
    ? `${APP_DISPLAY_NAME} - ${connectionName}`
    : APP_DISPLAY_NAME;
  const usesCustomTitleBar = runtimePlatform === "darwin";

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
      {usesCustomTitleBar ? <TitleBar title={title} /> : null}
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
