import { existsSync } from "node:fs";
import { join } from "node:path";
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
import { PreparedUpdateStateService } from "./prepared-update-state-service";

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
    private readonly preparedUpdateStateService: PreparedUpdateStateService,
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
    this.clearPreparedStateIfCurrentVersionMatches(localInfo);

    const licenseState = this.desktopLicenseService.getState();
    if (localInfo.channel !== "dev" && licenseState.tier === "pro") {
      this.preparedUpdateStateService.clear();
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

    const updateInfo = normalizeUpdateInfo(await Updater.checkForUpdate());
    return await this.restorePreparedUpdateIfAvailable(localInfo, updateInfo);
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

    if (checkResult.updateReady) {
      return checkResult;
    }

    await Updater.downloadUpdate();
    const localInfo = await this.getLocalInfo();
    const downloadResult = normalizeUpdateInfo(Updater.updateInfo());

    if (downloadResult.updateReady && downloadResult.hash) {
      this.preparedUpdateStateService.save({
        channel: localInfo.channel,
        version: downloadResult.version,
        hash: downloadResult.hash,
      });
    }

    return downloadResult;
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
    if (!normalizeUpdateInfo(Updater.updateInfo()).updateReady) {
      throw new Error("No prepared update is ready to install.");
    }
    await Updater.applyUpdate();
  }

  private clearPreparedStateIfCurrentVersionMatches(
    localInfo: AppUpdateLocalInfo,
  ): void {
    const preparedState = this.preparedUpdateStateService.get();
    if (!preparedState) {
      return;
    }

    if (
      preparedState.channel !== localInfo.channel ||
      preparedState.hash === localInfo.hash
    ) {
      this.preparedUpdateStateService.clear();
    }
  }

  private async restorePreparedUpdateIfAvailable(
    localInfo: AppUpdateLocalInfo,
    updateInfo: AppUpdateInfo,
  ): Promise<AppUpdateInfo> {
    if (updateInfo.error) {
      return updateInfo;
    }

    if (!updateInfo.updateAvailable || !updateInfo.hash) {
      this.preparedUpdateStateService.clear();
      return updateInfo;
    }

    const preparedState = this.preparedUpdateStateService.get();
    if (!preparedState) {
      return updateInfo;
    }

    if (
      preparedState.channel !== localInfo.channel ||
      preparedState.hash !== updateInfo.hash
    ) {
      this.preparedUpdateStateService.clear();
      return updateInfo;
    }

    const preparedTarPath = await this.getPreparedTarPath(preparedState.hash);
    if (!existsSync(preparedTarPath)) {
      this.preparedUpdateStateService.clear();
      return updateInfo;
    }

    const runtimeUpdateInfo = Updater.updateInfo();
    if (!runtimeUpdateInfo) {
      logger.warn(
        "prepared update detected but updater runtime state is unavailable",
      );
      return updateInfo;
    }

    runtimeUpdateInfo.version = updateInfo.version;
    runtimeUpdateInfo.hash = updateInfo.hash;
    runtimeUpdateInfo.updateAvailable = true;
    runtimeUpdateInfo.updateReady = true;
    runtimeUpdateInfo.error = "";

    return {
      ...updateInfo,
      updateReady: true,
    };
  }

  private async getPreparedTarPath(hash: string): Promise<string> {
    const appDataFolder = await Updater.appDataFolder();
    return join(appDataFolder, "self-extraction", `${hash}.tar`);
  }
}

function normalizeVersion(version: string | null | undefined): string {
  return version?.trim().replace(/^v/i, "") || "";
}
