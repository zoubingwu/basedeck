import { DEFAULT_WEBSITE_URL } from "@shared/app-identity";
import { type DesktopLicenseState, hasProAccess } from "@shared/contracts";
import { Loader } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type LicenseStatusCopy = {
  title: string;
  benefits: string;
  detail?: string;
  updatesLabel?: string;
  warning?: string;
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
  const showFounderBadge = licenseState.licenseSource === "founder";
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
            {licenseState.updatesUntil && licenseStatusCopy.updatesLabel ? (
              <div className="mt-1 text-xs text-muted-foreground">
                {licenseStatusCopy.updatesLabel}{" "}
                {formatLicenseDate(licenseState.updatesUntil)}
              </div>
            ) : null}
            {licenseState.lastValidatedAt ? (
              <div className="mt-1 text-xs text-muted-foreground">
                Last validated {formatLicenseDate(licenseState.lastValidatedAt)}
              </div>
            ) : null}
            {licenseStatusCopy.warning ? (
              <div className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                {licenseStatusCopy.warning}
              </div>
            ) : null}
            {showFounderBadge ? (
              <div
                data-testid="settings-license-pane-founder-badge"
                className="mt-2 inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"
              >
                Early Supporter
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
                  "Activate Pro"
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
  );
}
