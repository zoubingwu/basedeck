import { DEFAULT_WEBSITE_URL } from "@shared/app-identity";
import { type DesktopLicenseState } from "@shared/contracts";
import { Loader } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type LicenseStatusCopy = {
  title: string;
  benefits: string;
  detail?: string;
};

export type SettingsLicensePaneProps = {
  licenseState: DesktopLicenseState;
  licenseKey: string;
  licenseAction: "activate" | "deactivate" | null;
  isOpeningLostKey: boolean;
  onLicenseKeyChange: (value: string) => void;
  onActivate: () => void;
  onDeactivate: () => void;
  onOpenLostKey: () => void;
};

function formatLicenseDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function hasActiveSupporterAccess(licenseState: DesktopLicenseState): boolean {
  return (
    licenseState.devBypassesLicenseChecks ||
    (licenseState.status === "active" && licenseState.licenseKey.trim() !== "")
  );
}

function getLicenseStatusCopy(
  licenseState: DesktopLicenseState,
): LicenseStatusCopy {
  const betaBenefits = "Full beta access and public updates.";
  const supporterBenefits = "This device is activated and ready to use.";

  if (licenseState.devBypassesLicenseChecks) {
    return {
      title: "License checks are bypassed for this dev session.",
      benefits: supporterBenefits,
      detail: "License checks are bypassed in this local dev session.",
    };
  }

  if (hasActiveSupporterAccess(licenseState)) {
    return {
      title:
        licenseState.licenseSource === "founder"
          ? "Early supporter status is active on this device."
          : "Supporter status is active on this device.",
      benefits: betaBenefits,
      detail:
        licenseState.licenseSource === "founder"
          ? "Thanks for backing BaseDeck early."
          : "This device is activated with a supporter key.",
    };
  }

  switch (licenseState.status) {
    case "refunded":
      return {
        title: "This supporter key was refunded.",
        benefits: betaBenefits,
        detail: "The app remains fully usable on the free beta.",
      };
    case "disabled":
      return {
        title: "This supporter key has been disabled.",
        benefits: betaBenefits,
        detail: "The app remains fully usable on the free beta.",
      };
    case "invalid":
      return {
        title: "Enter a valid supporter key to activate this device.",
        benefits: betaBenefits,
        detail: "The free beta is still available without a key.",
      };
    case "active":
      return {
        title: "Supporter status is pending on this device.",
        benefits: betaBenefits,
        detail:
          "The key is present, but this device has not been activated yet.",
      };
    default:
      return {
        title: "You are using the free beta.",
        benefits: betaBenefits,
        detail:
          "Use the full app for free, or activate a supporter key if you want to back BaseDeck.",
      };
  }
}

export function SettingsLicensePane({
  licenseState,
  licenseKey,
  licenseAction,
  isOpeningLostKey,
  onLicenseKeyChange,
  onActivate,
  onDeactivate,
  onOpenLostKey,
}: SettingsLicensePaneProps) {
  const licenseStatusCopy = getLicenseStatusCopy(licenseState);
  const isSavingLicense = licenseAction !== null;
  const showSupporterBadge = hasActiveSupporterAccess(licenseState);
  const supporterBadgeLabel =
    licenseState.licenseSource === "founder"
      ? "Early Supporter"
      : licenseState.devBypassesLicenseChecks
        ? "Dev Supporter"
        : "Supporter";
  const showLostKeyButton = licenseState.licenseSource !== "founder";

  return (
    <div className="space-y-6" data-testid="settings-license-pane">
      <div>
        <h3 className="text-lg font-medium mb-4">License</h3>
        <div className="space-y-4 max-w-lg">
          <div
            data-testid="settings-modal-license-status"
            className="rounded-md border border-border/70 bg-muted/40 px-4 py-3 text-sm"
          >
            <div className="font-medium">{licenseStatusCopy.title}</div>
            <div className="mt-1 text-xs text-muted-foreground">
              {licenseStatusCopy.benefits}
            </div>
            {licenseStatusCopy.detail ? (
              <div className="mt-1 text-xs text-muted-foreground">
                {licenseStatusCopy.detail}
              </div>
            ) : null}
            {licenseState.lastValidatedAt ? (
              <div className="mt-1 text-xs text-muted-foreground">
                Last validated {formatLicenseDate(licenseState.lastValidatedAt)}
              </div>
            ) : null}
            {showSupporterBadge ? (
              <div
                data-testid="settings-license-pane-supporter-badge"
                className="mt-2 inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"
              >
                {supporterBadgeLabel}
              </div>
            ) : null}
          </div>

          <div className="space-y-3 pt-2">
            <div className="space-y-1">
              <Label
                htmlFor="license-key"
                className="text-xs uppercase tracking-wide text-muted-foreground"
              >
                Supporter key
              </Label>
              <Input
                id="license-key"
                data-testid="settings-modal-license-key-input"
                value={licenseKey}
                onChange={(event) => onLicenseKeyChange(event.target.value)}
                className="font-mono"
                autoComplete="off"
                placeholder="XXXX-XXXX-XXXX-XXXX"
                disabled={isSavingLicense}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <Button
                type="button"
                onClick={onActivate}
                disabled={isSavingLicense || isOpeningLostKey}
                data-testid="settings-modal-license-activate-button"
              >
                {licenseAction === "activate" ? (
                  <>
                    <Loader className="h-4 w-4 animate-spin" />
                    Activating...
                  </>
                ) : (
                  "Activate Supporter Key"
                )}
              </Button>
              {licenseState.instanceId ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={onDeactivate}
                  disabled={isSavingLicense || isOpeningLostKey}
                  data-testid="settings-modal-license-deactivate-button"
                >
                  {licenseAction === "deactivate"
                    ? "Deactivating..."
                    : "Deactivate This Device"}
                </Button>
              ) : null}
              {showLostKeyButton ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={onOpenLostKey}
                  disabled={isSavingLicense || isOpeningLostKey}
                  data-testid="settings-modal-license-lost-key-button"
                >
                  {isOpeningLostKey ? "Opening..." : "Lost key?"}
                </Button>
              ) : null}
            </div>

            <p className="text-xs text-muted-foreground pt-2">
              Buy a supporter key at{" "}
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
  );
}
