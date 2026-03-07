import type { AgentProvider } from "@shared/contracts";
import { useQuery } from "@tanstack/react-query";
import { memo, useEffect, useState } from "react";
import { toast } from "sonner";
import { APP_EVENTS, api, onEvent } from "@/bridge";
import {
  availableThemes,
  type ThemeMode,
  useTheme,
} from "@/components/ThemeProvider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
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
import { useWorkspaceStore } from "@/stores/workspace-store";

interface SettingsModalProps {
  children: React.ReactNode;
}

function SettingsModal({ children }: SettingsModalProps) {
  const { baseTheme, mode, setBaseTheme, setMode } = useTheme();
  const [open, setOpen] = useState(false);
  const [agentProvider, setAgentProvider] = useState<AgentProvider>("codex");
  const [requireAuthOnConnect, setRequireAuthOnConnect] = useState(true);
  const [isSavingAgent, setIsSavingAgent] = useState(false);
  const [isSavingSecurity, setIsSavingSecurity] = useState(false);
  const clearAgentSession = useWorkspaceStore(
    (state) => state.clearAgentSession,
  );
  const isAgentRunning = useWorkspaceStore(
    (state) => state.agentSession.isRunning,
  );

  const { data: agentSettings } = useQuery({
    queryKey: ["agentSettings"],
    queryFn: () => api.settings.getAgentSettings(),
    refetchOnWindowFocus: false,
  });

  const { data: securitySettings } = useQuery({
    queryKey: ["securitySettings"],
    queryFn: () => api.settings.getSecuritySettings(),
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    return onEvent(APP_EVENTS.appSettingsRequested, () => {
      setOpen(true);
    });
  }, []);

  useEffect(() => {
    if (!securitySettings) {
      return;
    }
    setRequireAuthOnConnect(securitySettings.requireAuthOnConnect);
  }, [securitySettings]);

  useEffect(() => {
    if (!agentSettings) {
      return;
    }
    setAgentProvider(agentSettings.provider);
  }, [agentSettings]);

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

  const handleRequireAuthOnConnectChange = async (nextValue: boolean) => {
    const previousValue = requireAuthOnConnect;
    setRequireAuthOnConnect(nextValue);
    setIsSavingSecurity(true);
    try {
      await api.settings.saveSecuritySettings({
        settings: { requireAuthOnConnect: nextValue },
      });
    } catch (error) {
      setRequireAuthOnConnect(previousValue);
      toast.error("Failed to save security settings", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setIsSavingSecurity(false);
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
          data-testid="settings-modal-security-field"
          className="grid grid-cols-4 items-start gap-4"
        >
          <Label htmlFor="require-auth-on-connect" className="text-right pt-1">
            Security
          </Label>
          <div className="col-span-3 space-y-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id="require-auth-on-connect"
                data-testid="settings-modal-security-toggle"
                checked={requireAuthOnConnect}
                disabled={isSavingSecurity}
                onCheckedChange={(checked) =>
                  typeof checked === "boolean" &&
                  void handleRequireAuthOnConnectChange(checked)
                }
              />
              <Label htmlFor="require-auth-on-connect" className="font-normal">
                Require authentication before each saved connection
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">
              Turn this off to reconnect without seeing the local auth prompt
              each time.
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
