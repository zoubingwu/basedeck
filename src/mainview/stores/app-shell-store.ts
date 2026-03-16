import {
  type ConnectionProfile,
  createEmptyDesktopLicenseState,
  type DesktopLicenseState,
} from "@shared/contracts";
import { create } from "zustand";

export type AppViewState = "welcome" | "main";
export type UpgradePromptKind = "tabs" | "connections";

type AppShellStore = {
  currentView: AppViewState;
  connectionProfile: ConnectionProfile | null;
  licenseState: DesktopLicenseState;
  upgradePromptKind: UpgradePromptKind | null;
  enterMain: (profile: ConnectionProfile) => void;
  setLicenseState: (licenseState: DesktopLicenseState) => void;
  openUpgradePrompt: (kind: UpgradePromptKind) => void;
  closeUpgradePrompt: () => void;
  resetToWelcome: () => void;
};

export const useAppShellStore = create<AppShellStore>((set) => ({
  currentView: "welcome",
  connectionProfile: null,
  licenseState: createEmptyDesktopLicenseState(),
  upgradePromptKind: null,
  enterMain: (profile) =>
    set({
      currentView: "main",
      connectionProfile: profile,
    }),
  setLicenseState: (licenseState) =>
    set({
      licenseState,
    }),
  openUpgradePrompt: (kind) =>
    set({
      upgradePromptKind: kind,
    }),
  closeUpgradePrompt: () =>
    set({
      upgradePromptKind: null,
    }),
  resetToWelcome: () =>
    set({
      currentView: "welcome",
      connectionProfile: null,
    }),
}));
