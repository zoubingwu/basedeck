import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

interface SettingsPrivacyPaneProps {
  enabled: boolean;
  isLoading: boolean;
  pendingAction: "save" | "reset" | null;
  onEnabledChange: (enabled: boolean) => void;
  onResetInstallationId: () => void;
}

export function SettingsPrivacyPane({
  enabled,
  isLoading,
  pendingAction,
  onEnabledChange,
  onResetInstallationId,
}: SettingsPrivacyPaneProps) {
  const isBusy = isLoading || pendingAction !== null;

  return (
    <div data-testid="settings-privacy-pane" className="space-y-6">
      <div>
        <h3 className="text-lg font-medium mb-4">Privacy</h3>
        <div className="space-y-5 max-w-lg">
          <div className="space-y-2">
            <Label
              htmlFor="usage-statistics-enabled"
              className="flex items-center gap-2"
            >
              <Checkbox
                id="usage-statistics-enabled"
                data-testid="settings-privacy-pane-telemetry-checkbox"
                checked={enabled}
                disabled={isBusy}
                onCheckedChange={(checked) => onEnabledChange(checked === true)}
              />
              Share optional usage statistics
            </Label>
            <p className="text-sm text-muted-foreground leading-relaxed">
              BaseDeck attempts to send a random installation ID, app version,
              operating system, and CPU architecture at most once every 24
              hours. This pseudonymous ID is not derived from your hardware. The
              server adds a coarse country and region and does not store your
              raw IP address.
            </p>
          </div>

          <div className="space-y-2 border-t pt-5">
            <Button
              type="button"
              variant="outline"
              data-testid="settings-privacy-pane-reset-button"
              disabled={isBusy}
              onClick={onResetInstallationId}
            >
              {pendingAction === "reset" ? "Resetting..." : "Reset random ID"}
            </Button>
            <p className="text-xs text-muted-foreground">
              A new random ID will be used for the next usage report.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
