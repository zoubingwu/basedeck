import { DEFAULT_WEBSITE_URL } from "@shared/app-identity";
import {
  type AgentProvider,
  type DesktopLicenseState,
  hasProAccess,
} from "@shared/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { Loader } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { toast } from "sonner";
import { APP_EVENTS, api, onEvent } from "@/bridge";
import {
  availableThemes,
  type ThemeMode,
  useTheme,
} from "@/components/ThemeProvider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TooltipTrigger } from "@/components/ui/tooltip";
import { useAgentSettingsQuery } from "@/hooks/queries";
import { queryKeys } from "@/lib/query-keys";
import { capitalize } from "@/lib/utils";
import { useAppShellStore } from "@/stores/app-shell-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

interface SettingsModalProps {
  children: React.ReactNode;
}

const LEMON_MY_ORDERS_URL = "https://app.lemonsqueezy.com/my-orders";

type LicenseStatusCopy = {
  title: string;
  benefits: string;
  detail?: string;
  updatesLabel?: string;
  warning?: string;
};

function formatLicenseDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function getLicenseStatusCopy(
  licenseState: DesktopLicenseState,
): LicenseStatusCopy {
  const communityBenefits =
    "Includes up to 2 saved connections and 2 open tabs.";
  const proBenefits = "Includes unlimited saved connections and open tabs.";

  if (licenseState.devUnlockedPro && licenseState.tier !== "pro") {
    return {
      title: "Pro is unlocked for this dev session.",
      benefits: proBenefits,
      detail: "License checks are bypassed in this local dev session.",
    };
  }

  if (hasProAccess(licenseState)) {
    return {
      title: "Pro is active on this device.",
      benefits: proBenefits,
      updatesLabel: "Pro updates included until",
    };
  }

  switch (licenseState.status) {
    case "refunded":
      return {
        title: "You're using Community tier.",
        benefits: communityBenefits,
        detail: "This license was refunded.",
      };
    case "disabled":
      return {
        title: "You're using Community tier.",
        benefits: communityBenefits,
        detail: "This license has been disabled.",
      };
    case "invalid":
      return {
        title: "You're using Community tier.",
        benefits: communityBenefits,
        detail: "Enter a valid license key to activate Pro.",
      };
    case "active":
      return {
        title: "You're using Community tier on this version.",
        benefits: communityBenefits,
        detail: "This license includes older Pro releases only.",
        updatesLabel: "This license includes Pro updates through",
        warning: "Renew Pro to unlock this version and newer releases.",
      };
    default:
      return {
        title: "You're using Community tier.",
        benefits: communityBenefits,
        detail: "Activate Pro for unlimited saved connections and open tabs.",
      };
  }
}

function SettingsModal({ children }: SettingsModalProps) {
  const { baseTheme, mode, setBaseTheme, setMode } = useTheme();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [agentProvider, setAgentProvider] = useState<AgentProvider>("codex");
  const [isSavingAgent, setIsSavingAgent] = useState(false);
  const [isOpeningLostKey, setIsOpeningLostKey] = useState(false);
  const [licenseKey, setLicenseKey] = useState("");
  const [licenseAction, setLicenseAction] = useState<
    "activate" | "deactivate" | null
  >(null);
  const clearAgentSession = useWorkspaceStore(
    (state) => state.clearAgentSession,
  );
  const isAgentRunning = useWorkspaceStore(
    (state) => state.agentSession.isRunning,
  );
  const licenseState = useAppShellStore((state) => state.licenseState);
  const setLicenseState = useAppShellStore((state) => state.setLicenseState);
  const licenseStatusCopy = getLicenseStatusCopy(licenseState);
  const isSavingLicense = licenseAction !== null;

  const { data: agentSettings } = useAgentSettingsQuery();

  const [activeTab, setActiveTab] = useState<
    "appearance" | "agent" | "license"
  >("appearance");

  useEffect(() => {
    return onEvent(APP_EVENTS.appSettingsRequested, () => {
      setOpen(true);
    });
  }, []);

  useEffect(() => {
    if (!agentSettings) {
      return;
    }
    setAgentProvider(agentSettings.provider);
  }, [agentSettings]);

  useEffect(() => {
    setLicenseKey(licenseState.licenseKey);
  }, [licenseState.licenseKey]);

  const handleBaseThemeChange = (newBaseTheme: string) => {
    setBaseTheme(newBaseTheme);
  };

  const handleModeChange = (newMode: ThemeMode) => {
    setMode(newMode);
  };

  const handleAgentProviderChange = async (nextValue: AgentProvider) => {
    if (nextValue === agentProvider) {
      return;
    }

    const previousValue = agentProvider;
    setAgentProvider(nextValue);
    setIsSavingAgent(true);
    try {
      await api.settings.saveAgentSettings({
        settings: { provider: nextValue },
      });
      queryClient.setQueryData(queryKeys.settings.agent(), {
        provider: nextValue,
      });
      clearAgentSession();
    } catch (error) {
      setAgentProvider(previousValue);
      toast.error("Failed to save agent settings", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setIsSavingAgent(false);
    }
  };

  const refreshLocalLicenseState = async () => {
    const nextState = await api.license.getState();
    setLicenseState(nextState);
    return nextState;
  };

  const handleActivateLicense = async () => {
    if (!licenseKey.trim()) {
      toast.error("Missing Pro license details", {
        description: "Enter your license key.",
      });
      return;
    }

    setLicenseAction("activate");
    try {
      const nextState = await api.license.activate({
        licenseKey: licenseKey.trim(),
      });
      setLicenseState(nextState);
      toast.success("Pro activated", {
        description: "This desktop install now has Pro access.",
      });
    } catch (error) {
      await refreshLocalLicenseState().catch(() => null);
      toast.error("Activation failed", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setLicenseAction(null);
    }
  };

  const handleDeactivateLicense = async () => {
    setLicenseAction("deactivate");
    try {
      const nextState = await api.license.deactivate();
      setLicenseState(nextState);
      setLicenseKey("");
      toast.success("Device deactivated", {
        description: "This Mac is back on Community limits.",
      });
    } catch (error) {
      toast.error("Could not deactivate this device", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setLicenseAction(null);
    }
  };

  const handleOpenLostKey = async () => {
    setIsOpeningLostKey(true);
    try {
      const opened = await api.window.openExternalUrl({
        url: LEMON_MY_ORDERS_URL,
      });
      if (!opened) {
        toast.error("Could not open My Orders", {
          description: LEMON_MY_ORDERS_URL,
        });
      }
    } catch (error) {
      toast.error("Could not open My Orders", {
        description:
          error instanceof Error ? error.message : LEMON_MY_ORDERS_URL,
      });
    } finally {
      setIsOpeningLostKey(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
      </DialogTrigger>
      <DialogContent
        data-testid="settings-modal-dialog"
        className="w-[720px] p-0 overflow-hidden h-[600px] flex flex-col gap-0 border"
      >
        <DialogHeader className="px-6 py-4 border-b">
          <DialogTitle>Preferences</DialogTitle>
        </DialogHeader>

        <div className="flex flex-1 overflow-hidden">
          {/* Sidebar */}
          <div className="w-56 border-r bg-muted/20 p-4 space-y-1 overflow-y-auto">
            <Button
              variant={activeTab === "appearance" ? "secondary" : "ghost"}
              className="w-full justify-start font-normal"
              onClick={() => setActiveTab("appearance")}
            >
              Appearance
            </Button>
            <Button
              variant={activeTab === "agent" ? "secondary" : "ghost"}
              className="w-full justify-start font-normal"
              onClick={() => setActiveTab("agent")}
            >
              Agent
            </Button>
            <Button
              variant={activeTab === "license" ? "secondary" : "ghost"}
              className="w-full justify-start font-normal"
              onClick={() => setActiveTab("license")}
            >
              License
            </Button>
          </div>

          {/* Main Content Pane */}
          <div className="flex-1 p-6 overflow-y-auto">
            {activeTab === "appearance" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-medium mb-4">Appearance</h3>
                  <div className="space-y-4 max-w-lg">
                    <div className="space-y-2">
                      <Label htmlFor="theme-mode" className="text-sm">
                        Mode
                      </Label>
                      <RadioGroup
                        data-testid="settings-modal-mode-group"
                        value={mode}
                        onValueChange={(value) =>
                          handleModeChange(value as ThemeMode)
                        }
                        className="flex space-x-2"
                        id="theme-mode"
                      >
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem
                            value="light"
                            id="r-light"
                            data-testid="settings-modal-mode-light"
                          />
                          <Label htmlFor="r-light">Light</Label>
                        </div>
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem
                            value="dark"
                            id="r-dark"
                            data-testid="settings-modal-mode-dark"
                          />
                          <Label htmlFor="r-dark">Dark</Label>
                        </div>
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem
                            value="system"
                            id="r-system"
                            data-testid="settings-modal-mode-system"
                          />
                          <Label htmlFor="r-system">System</Label>
                        </div>
                      </RadioGroup>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="base-theme" className="text-sm">
                        Theme Color
                      </Label>
                      <Select
                        value={baseTheme}
                        onValueChange={handleBaseThemeChange}
                      >
                        <SelectTrigger
                          data-testid="settings-modal-theme-select"
                          className="shadow-none font-medium w-full"
                          id="base-theme"
                        >
                          <SelectValue placeholder="Select a theme" />
                        </SelectTrigger>
                        <SelectContent>
                          {availableThemes.map((themeName) => (
                            <SelectItem key={themeName} value={themeName}>
                              {themeName.split("-").map(capitalize).join(" ")}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "agent" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-medium mb-4">
                    AI Agent Settings
                  </h3>
                  <div className="space-y-4 max-w-lg">
                    <div className="space-y-2">
                      <Label htmlFor="agent-provider" className="text-sm">
                        Agent Provider
                      </Label>
                      <Select
                        value={agentProvider}
                        onValueChange={(value) =>
                          void handleAgentProviderChange(value as AgentProvider)
                        }
                        disabled={isSavingAgent || isAgentRunning}
                      >
                        <SelectTrigger
                          data-testid="settings-modal-agent-select"
                          className="shadow-none font-medium w-full"
                          id="agent-provider"
                        >
                          <SelectValue placeholder="Select an agent provider" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="codex">Codex CLI</SelectItem>
                          <SelectItem value="claude">Claude Code</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground mt-2">
                        Changing the provider starts a fresh AI conversation.
                        {isAgentRunning
                          ? " Stop the current run before switching."
                          : ""}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "license" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-medium mb-4">License</h3>
                  <div className="space-y-4 max-w-lg">
                    <div
                      data-testid="settings-modal-license-status"
                      className="rounded-md border border-border/70 bg-muted/40 px-4 py-3 text-sm"
                    >
                      <div className="font-medium">
                        {licenseStatusCopy.title}
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {licenseStatusCopy.benefits}
                      </div>
                      {licenseStatusCopy.detail ? (
                        <div className="mt-1 text-xs text-muted-foreground">
                          {licenseStatusCopy.detail}
                        </div>
                      ) : null}
                      {licenseState.updatesUntil &&
                      licenseStatusCopy.updatesLabel ? (
                        <div className="mt-1 text-xs text-muted-foreground">
                          {licenseStatusCopy.updatesLabel}{" "}
                          {formatLicenseDate(licenseState.updatesUntil)}
                        </div>
                      ) : null}
                      {licenseState.lastValidatedAt ? (
                        <div className="mt-1 text-xs text-muted-foreground">
                          Last validated{" "}
                          {formatLicenseDate(licenseState.lastValidatedAt)}
                        </div>
                      ) : null}
                      {licenseStatusCopy.warning ? (
                        <div className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                          {licenseStatusCopy.warning}
                        </div>
                      ) : null}
                    </div>

                    <div className="space-y-3 pt-2">
                      <div className="space-y-1">
                        <Label
                          htmlFor="license-key"
                          className="text-xs uppercase tracking-wide text-muted-foreground"
                        >
                          License key
                        </Label>
                        <Input
                          id="license-key"
                          data-testid="settings-modal-license-key-input"
                          value={licenseKey}
                          onChange={(event) =>
                            setLicenseKey(event.target.value)
                          }
                          className="font-mono"
                          autoComplete="off"
                          placeholder="XXXX-XXXX-XXXX-XXXX"
                          disabled={isSavingLicense}
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2">
                        <Button
                          type="button"
                          onClick={() => void handleActivateLicense()}
                          disabled={isSavingLicense || isOpeningLostKey}
                          data-testid="settings-modal-license-activate-button"
                        >
                          {licenseAction === "activate" ? (
                            <>
                              <Loader className="h-4 w-4 animate-spin" />
                              Activating...
                            </>
                          ) : (
                            "Activate Pro"
                          )}
                        </Button>
                        {licenseState.instanceId ? (
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => void handleDeactivateLicense()}
                            disabled={isSavingLicense || isOpeningLostKey}
                            data-testid="settings-modal-license-deactivate-button"
                          >
                            {licenseAction === "deactivate"
                              ? "Deactivating..."
                              : "Deactivate This Device"}
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void handleOpenLostKey()}
                          disabled={isSavingLicense || isOpeningLostKey}
                          data-testid="settings-modal-license-lost-key-button"
                        >
                          {isOpeningLostKey ? "Opening..." : "Lost key?"}
                        </Button>
                      </div>

                      <p className="text-xs text-muted-foreground pt-2">
                        Buy or renew Pro at{" "}
                        <a
                          href={`${DEFAULT_WEBSITE_URL}/pricing`}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-2"
                        >
                          basedeck.app/pricing
                        </a>
                        .
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="border-t px-6 py-4 flex justify-end">
          <DialogClose asChild>
            <Button
              type="button"
              variant="default"
              data-testid="settings-modal-close-button"
            >
              Done
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default memo(SettingsModal);
