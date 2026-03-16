import { Updater, type UpdateStatusEntry } from "electrobun/bun";
import {
  APP_EVENTS,
  type AppUpdateInfo,
  type AppUpdateLocalInfo,
  type AppUpdateStatusPayload,
} from "../../shared/contracts";
import type { EventService } from "../events";
import { DesktopLicenseService } from "./desktop-license-service";
import { logger } from "./logger-service";

type RawUpdateInfo = Partial<AppUpdateInfo> | null | undefined;

const EMPTY_UPDATE_INFO: AppUpdateInfo = {
  version: "",
  hash: "",
  updateAvailable: false,
  updateReady: false,
  error: "",
  updateMode: "auto",
};

function normalizeUpdateInfo(updateInfo: RawUpdateInfo): AppUpdateInfo {
  if (!updateInfo) {
    return { ...EMPTY_UPDATE_INFO };
  }

  return {
    version: updateInfo.version ?? "",
    hash: updateInfo.hash ?? "",
    updateAvailable: Boolean(updateInfo.updateAvailable),
    updateReady: Boolean(updateInfo.updateReady),
    error: updateInfo.error ?? "",
  };
}

function toStatusPayload(entry: UpdateStatusEntry): AppUpdateStatusPayload {
  return {
    status: entry.status,
    message: entry.message,
    timestamp: entry.timestamp,
    ...(entry.details ? { details: { ...entry.details } } : {}),
  };
}

export class UpdaterService {
  private statusListenerAttached = false;

  constructor(
    private readonly events: EventService,
    private readonly desktopLicenseService: DesktopLicenseService,
  ) {}

  initializeStatusForwarding(): void {
    if (this.statusListenerAttached) {
      return;
    }

    Updater.onStatusChange((entry: UpdateStatusEntry) => {
      void this.events.emit(APP_EVENTS.appUpdateStatus, toStatusPayload(entry));
    });

    this.statusListenerAttached = true;
  }

  async getLocalInfo(): Promise<AppUpdateLocalInfo> {
    this.initializeStatusForwarding();

    const [version, hash, channel, baseUrl] = await Promise.all([
      Updater.localInfo.version(),
      Updater.localInfo.hash(),
      Updater.localInfo.channel(),
      Updater.localInfo.baseUrl(),
    ]);

    return {
      version,
      hash,
      channel,
      baseUrl,
    };
  }

  getStatusHistory(): AppUpdateStatusPayload[] {
    this.initializeStatusForwarding();
    return Updater.getStatusHistory().map(toStatusPayload);
  }

  async checkForUpdate(): Promise<AppUpdateInfo> {
    this.initializeStatusForwarding();
    const localInfo = await this.getLocalInfo();

    const licenseState = this.desktopLicenseService.getState();
    if (localInfo.channel !== "dev" && licenseState.tier === "pro") {
      try {
        const result = await this.desktopLicenseService.checkForUpdates({
          currentVersion: localInfo.version,
          channel: localInfo.channel,
        });
        const latestAllowedVersion = result.latestAllowedVersion ?? "";
        const latestOverallVersion = result.latestOverallVersion ?? null;

        return {
          version: latestAllowedVersion,
          hash: "",
          updateAvailable: result.updateAvailable,
          updateReady: false,
          error: "",
          updateMode: "manual",
          entitlementLimited:
            !result.updateAvailable &&
            Boolean(latestOverallVersion) &&
            normalizeVersion(latestOverallVersion) !==
              normalizeVersion(localInfo.version),
          latestOverallVersion,
          updatesUntil: result.updatesUntil ?? null,
        };
      } catch (error) {
        if (this.desktopLicenseService.getState().tier === "pro") {
          throw error;
        }
      }
    }

    if (localInfo.channel !== "dev" && !localInfo.baseUrl.trim()) {
      const errorMessage =
        "Updater baseUrl is empty. Configure release.baseUrl to enable updates.";
      logger.warn(errorMessage);
      return {
        ...EMPTY_UPDATE_INFO,
        error: errorMessage,
      };
    }

    const updateInfo = await Updater.checkForUpdate();
    return normalizeUpdateInfo(updateInfo);
  }

  async downloadUpdate(): Promise<AppUpdateInfo> {
    this.initializeStatusForwarding();
    const checkResult = await this.checkForUpdate();

    if (checkResult.error || !checkResult.updateAvailable) {
      return checkResult;
    }

    if (checkResult.updateMode === "manual") {
      return {
        ...checkResult,
        error:
          "Use Check for Updates from the app menu to open the Pro download.",
      };
    }

    await Updater.downloadUpdate();
    return normalizeUpdateInfo(Updater.updateInfo());
  }

  async openManualUpdate(version: string): Promise<void> {
    const localInfo = await this.getLocalInfo();
    await this.desktopLicenseService.openAuthorizedInstallerDownload({
      version,
      channel: localInfo.channel,
    });
  }

  async applyUpdate(): Promise<void> {
    this.initializeStatusForwarding();
    await Updater.applyUpdate();
  }
}

function normalizeVersion(version: string | null | undefined): string {
  return version?.trim().replace(/^v/i, "") || "";
}
