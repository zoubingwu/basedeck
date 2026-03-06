import type { ConnectionProfile } from "@shared/contracts";
import { create } from "zustand";

export type AppViewState = "welcome" | "main";

type AppShellStore = {
  currentView: AppViewState;
  connectionProfile: ConnectionProfile | null;
  enterMain: (profile: ConnectionProfile) => void;
  resetToWelcome: () => void;
};

export const useAppShellStore = create<AppShellStore>((set) => ({
  currentView: "welcome",
  connectionProfile: null,
  enterMain: (profile) =>
    set({
      currentView: "main",
      connectionProfile: profile,
    }),
  resetToWelcome: () =>
    set({
      currentView: "welcome",
      connectionProfile: null,
    }),
}));
