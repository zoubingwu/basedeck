import { useEffect } from "react";
import { onEvent } from "@/bridge";
import MainDataView from "@/components/MainDataView";
import WelcomeScreen from "@/components/WelcomeScreen";
import { useAppShellStore } from "@/stores/app-shell-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

function App() {
  const currentView = useAppShellStore((state) => state.currentView);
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
      className="h-screen w-screen overflow-hidden"
    >
      {renderView()}
    </div>
  );
}

export default App;
