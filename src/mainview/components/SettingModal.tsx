import { DEFAULT_WEBSITE_URL } from "@shared/app-identity";
import {
  type AgentProvider,
  type DesktopLicenseState,
  hasProAccess,
} from "@shared/contracts";
import { useQueryClient } from "@tanstack/react-query";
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
  DialogFooter,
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

function formatLicenseDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatLicenseSummary(licenseState: DesktopLicenseState): string {
  if (licenseState.devUnlockedPro && licenseState.tier !== "pro") {
    return "Pro limits are unlocked for this dev session.";
  }

  if (hasProAccess(licenseState)) {
    return "Pro is active on this desktop.";
  }

  switch (licenseState.status) {
    case "refunded":
      return "Community mode. This Pro license was refunded.";
    case "disabled":
      return "Community mode. This Pro license is disabled.";
    case "invalid":
      return "Community mode. Re-enter a valid Pro license to unlock more.";
    case "active":
      return "Community mode. This version is outside your saved Pro update window.";
    default:
      return "Community mode. Activate Pro to unlock more.";
  }
}

function SettingsModal({ children }: SettingsModalProps) {
  const { baseTheme, mode, setBaseTheme, setMode } = useTheme();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [agentProvider, setAgentProvider] = useState<AgentProvider>("codex");
  const [isSavingAgent, setIsSavingAgent] = useState(false);
  const [licenseEmail, setLicenseEmail] = useState("");
  const [licenseKey, setLicenseKey] = useState("");
  const [isSavingLicense, setIsSavingLicense] = useState(false);
  const clearAgentSession = useWorkspaceStore(
    (state) => state.clearAgentSession,
  );
  const isAgentRunning = useWorkspaceStore(
    (state) => state.agentSession.isRunning,
  );
  const licenseState = useAppShellStore((state) => state.licenseState);
  const setLicenseState = useAppShellStore((state) => state.setLicenseState);

  const { data: agentSettings } = useAgentSettingsQuery();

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
    setLicenseEmail(licenseState.email);
    setLicenseKey(licenseState.licenseKey);
  }, [licenseState.email, licenseState.licenseKey]);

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
    if (!licenseEmail.trim() || !licenseKey.trim()) {
      toast.error("Missing Pro license details", {
        description: "Enter both your purchase email and license key.",
      });
      return;
    }

    setIsSavingLicense(true);
    try {
      const nextState = await api.license.activate({
        email: licenseEmail.trim(),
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
      setIsSavingLicense(false);
    }
  };

  const handleValidateLicense = async () => {
    setIsSavingLicense(true);
    try {
      const nextState = await api.license.validate();
      setLicenseState(nextState);
      toast.success("License validated", {
        description: hasProAccess(nextState)
          ? "Pro access is active on this desktop."
          : "This install is currently using Community limits.",
      });
    } catch (error) {
      await refreshLocalLicenseState().catch(() => null);
      toast.error("Validation failed", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setIsSavingLicense(false);
    }
  };

  const handleClearLicense = async () => {
    setIsSavingLicense(true);
    try {
      const nextState = await api.license.clear();
      setLicenseState(nextState);
      setLicenseEmail("");
      setLicenseKey("");
      toast.success("Pro activation cleared", {
        description: "This desktop install is back on Community limits.",
      });
    } catch (error) {
      toast.error("Could not clear activation", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setIsSavingLicense(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
      </DialogTrigger>
      <DialogContent data-testid="settings-modal-dialog" className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Preferences</DialogTitle>
        </DialogHeader>

        <fieldset
          data-testid="settings-modal-mode-field"
          className="grid grid-cols-4 items-center gap-4"
        >
          <Label htmlFor="theme-mode" className="text-right col-span-1">
            Mode
          </Label>
          <RadioGroup
            data-testid="settings-modal-mode-group"
            value={mode}
            onValueChange={(value) => handleModeChange(value as ThemeMode)}
            className="col-span-3 flex space-x-2"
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
        </fieldset>

        <fieldset
          data-testid="settings-modal-theme-field"
          className="grid grid-cols-4 items-center gap-4"
        >
          <Label htmlFor="base-theme" className="text-right">
            Theme
          </Label>
          <Select value={baseTheme} onValueChange={handleBaseThemeChange}>
            <SelectTrigger
              data-testid="settings-modal-theme-select"
              className="col-span-3 shadow-none font-medium"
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
        </fieldset>

        <fieldset
          data-testid="settings-modal-agent-field"
          className="grid grid-cols-4 items-start gap-4"
        >
          <Label htmlFor="agent-provider" className="text-right pt-2">
            Agent
          </Label>
          <div className="col-span-3 space-y-2">
            <Select
              value={agentProvider}
              onValueChange={(value) =>
                void handleAgentProviderChange(value as AgentProvider)
              }
              disabled={isSavingAgent || isAgentRunning}
            >
              <SelectTrigger
                data-testid="settings-modal-agent-select"
                className="shadow-none font-medium"
                id="agent-provider"
              >
                <SelectValue placeholder="Select an agent provider" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="codex">Codex CLI</SelectItem>
                <SelectItem value="claude">Claude Code</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Changing the provider starts a fresh AI conversation.
              {isAgentRunning ? " Stop the current run before switching." : ""}
            </p>
          </div>
        </fieldset>

        <fieldset
          data-testid="settings-modal-license-field"
          className="grid grid-cols-4 items-start gap-4"
        >
          <Label htmlFor="license-email" className="text-right pt-2">
            License
          </Label>
          <div className="col-span-3 space-y-3">
            <div
              data-testid="settings-modal-license-status"
              className="rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-sm"
            >
              <div className="font-medium">
                {formatLicenseSummary(licenseState)}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Community includes up to 2 saved connections and 2 open tabs.
              </div>
              {licenseState.updatesUntil ? (
                <div className="mt-1 text-xs text-muted-foreground">
                  Updates until {formatLicenseDate(licenseState.updatesUntil)}
                </div>
              ) : null}
              {licenseState.lastValidatedAt ? (
                <div className="mt-1 text-xs text-muted-foreground">
                  Last validated{" "}
                  {formatLicenseDate(licenseState.lastValidatedAt)}
                </div>
              ) : null}
              {licenseState.status === "active" &&
              licenseState.currentVersionAllowed === false ? (
                <div className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                  This app version is newer than your included Pro update
                  window.
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="license-email"
                className="text-xs uppercase tracking-wide text-muted-foreground"
              >
                Purchase email
              </Label>
              <Input
                id="license-email"
                data-testid="settings-modal-license-email-input"
                value={licenseEmail}
                onChange={(event) => setLicenseEmail(event.target.value)}
                autoComplete="email"
                placeholder="you@example.com"
              />
            </div>

            <div className="space-y-2">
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
                onChange={(event) => setLicenseKey(event.target.value)}
                className="font-mono"
                autoComplete="off"
                placeholder="XXXX-XXXX-XXXX-XXXX"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                onClick={() => void handleActivateLicense()}
                disabled={isSavingLicense}
                data-testid="settings-modal-license-activate-button"
              >
                Activate Pro
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleValidateLicense()}
                disabled={
                  isSavingLicense ||
                  !licenseState.email ||
                  !licenseState.licenseKey
                }
                data-testid="settings-modal-license-validate-button"
              >
                Revalidate
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => void handleClearLicense()}
                disabled={
                  isSavingLicense ||
                  (!licenseState.email && !licenseState.licenseKey)
                }
                data-testid="settings-modal-license-clear-button"
              >
                Clear
              </Button>
            </div>

            <p className="text-xs text-muted-foreground">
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
        </fieldset>

        <DialogFooter className="mt-4 pt-4">
          <DialogClose asChild>
            <Button
              type="button"
              variant="default"
              data-testid="settings-modal-close-button"
            >
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default memo(SettingsModal);
