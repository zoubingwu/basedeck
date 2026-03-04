import { Updater, type UpdateStatusEntry } from "electrobun/bun";
import {
  APP_EVENTS,
  type AppUpdateInfo,
  type AppUpdateLocalInfo,
  type AppUpdateStatusPayload,
} from "../../shared/contracts";
import type { EventService } from "../events";
import { logger } from "./logger-service";

type RawUpdateInfo = Partial<AppUpdateInfo> | null | undefined;

const EMPTY_UPDATE_INFO: AppUpdateInfo = {
  version: "",
  hash: "",
  updateAvailable: false,
  updateReady: false,
  error: "",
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

function toStatusDetails(
  details: UpdateStatusEntry["details"],
): Record<string, unknown> | undefined {
  if (!details) {
    return undefined;
  }

  const cleanedEntries = Object.entries(details).filter(
    ([, value]) => value !== undefined,
  );

  if (cleanedEntries.length === 0) {
    return undefined;
  }

  return Object.fromEntries(cleanedEntries);
}

function toStatusPayload(entry: UpdateStatusEntry): AppUpdateStatusPayload {
  const details = toStatusDetails(entry.details);

  return {
    status: entry.status,
    message: entry.message,
    timestamp: entry.timestamp,
    ...(details ? { details } : {}),
  };
}

export class UpdaterService {
  private statusListenerAttached = false;

  constructor(private readonly events: EventService) {}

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

    await Updater.downloadUpdate();
    return normalizeUpdateInfo(Updater.updateInfo());
  }

  async applyUpdate(): Promise<void> {
    this.initializeStatusForwarding();
    await Updater.applyUpdate();
  }
}
