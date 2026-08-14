import { memo, useEffect, useState } from "react";
import { toast } from "sonner";
import { APP_EVENTS, api, onEvent } from "@/bridge";
import { SettingsLicensePane } from "@/components/SettingsLicensePane";
import { SettingsPrivacyPane } from "@/components/SettingsPrivacyPane";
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
import { capitalize } from "@/lib/utils";
import { useAppShellStore } from "@/stores/app-shell-store";

interface SettingsModalProps {
  children: React.ReactNode;
}

const LEMON_MY_ORDERS_URL = "https://app.lemonsqueezy.com/my-orders";

function SettingsModal({ children }: SettingsModalProps) {
  const { baseTheme, mode, setBaseTheme, setMode } = useTheme();
  const [open, setOpen] = useState(false);
  const [isOpeningLostKey, setIsOpeningLostKey] = useState(false);
  const [licenseKey, setLicenseKey] = useState("");
  const [licenseAction, setLicenseAction] = useState<
    "activate" | "deactivate" | null
  >(null);
  const [telemetryEnabled, setTelemetryEnabled] = useState(true);
  const [telemetryLoading, setTelemetryLoading] = useState(true);
  const [telemetryAction, setTelemetryAction] = useState<
    "save" | "reset" | null
  >(null);
  const licenseState = useAppShellStore((state) => state.licenseState);
  const setLicenseState = useAppShellStore((state) => state.setLicenseState);

  const [activeTab, setActiveTab] = useState<
    "appearance" | "license" | "privacy"
  >("appearance");

  useEffect(() => {
    return onEvent(APP_EVENTS.appSettingsRequested, () => {
      setOpen(true);
    });
  }, []);

  useEffect(() => {
    setLicenseKey(licenseState.licenseKey);
  }, [licenseState.licenseKey]);

  useEffect(() => {
    if (!open) {
      return;
    }

    let cancelled = false;
    setTelemetryLoading(true);
    void api.settings
      .getTelemetrySettings()
      .then((settings) => {
        if (!cancelled) {
          setTelemetryEnabled(settings.enabled);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error("Could not load privacy settings", {
            description:
              error instanceof Error ? error.message : "Please try again.",
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTelemetryLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleBaseThemeChange = (newBaseTheme: string) => {
    setBaseTheme(newBaseTheme);
  };

  const handleModeChange = (newMode: ThemeMode) => {
    setMode(newMode);
  };

  const refreshLocalLicenseState = async () => {
    const nextState = await api.license.getState();
    setLicenseState(nextState);
    return nextState;
  };

  const handleActivateLicense = async () => {
    if (!licenseKey.trim()) {
      toast.error("Missing supporter key", {
        description: "Enter your supporter key.",
      });
      return;
    }

    setLicenseAction("activate");
    try {
      const nextState = await api.license.activate({
        licenseKey: licenseKey.trim(),
      });
      setLicenseState(nextState);
      toast.success("Supporter key activated", {
        description: "Supporter status is now active on this device.",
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
        description: "This device is back on the free beta.",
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

  const handleTelemetryEnabledChange = async (enabled: boolean) => {
    setTelemetryAction("save");
    try {
      const settings = await api.settings.saveTelemetrySettings({
        settings: { enabled },
      });
      setTelemetryEnabled(settings.enabled);
      toast.success(
        settings.enabled
          ? "Usage statistics enabled"
          : "Usage statistics disabled",
      );
    } catch (error) {
      toast.error("Could not save privacy settings", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setTelemetryAction(null);
    }
  };

  const handleResetTelemetryInstallationId = async () => {
    setTelemetryAction("reset");
    try {
      const settings = await api.settings.resetTelemetryInstallationId();
      setTelemetryEnabled(settings.enabled);
      toast.success("Random ID reset", {
        description: "The next report will use a new random installation ID.",
      });
    } catch (error) {
      toast.error("Could not reset random ID", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setTelemetryAction(null);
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
              variant={activeTab === "license" ? "secondary" : "ghost"}
              className="w-full justify-start font-normal"
              onClick={() => setActiveTab("license")}
            >
              License
            </Button>
            <Button
              variant={activeTab === "privacy" ? "secondary" : "ghost"}
              className="w-full justify-start font-normal"
              data-testid="settings-modal-privacy-tab"
              onClick={() => setActiveTab("privacy")}
            >
              Privacy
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

            {activeTab === "license" && (
              <SettingsLicensePane
                licenseState={licenseState}
                licenseKey={licenseKey}
                licenseAction={licenseAction}
                isOpeningLostKey={isOpeningLostKey}
                onLicenseKeyChange={setLicenseKey}
                onActivate={() => void handleActivateLicense()}
                onDeactivate={() => void handleDeactivateLicense()}
                onOpenLostKey={() => void handleOpenLostKey()}
              />
            )}

            {activeTab === "privacy" && (
              <SettingsPrivacyPane
                enabled={telemetryEnabled}
                isLoading={telemetryLoading}
                pendingAction={telemetryAction}
                onEnabledChange={(enabled) =>
                  void handleTelemetryEnabledChange(enabled)
                }
                onResetInstallationId={() =>
                  void handleResetTelemetryInstallationId()
                }
              />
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
