import { existsSync } from "node:fs";
import { join } from "node:path";
import { Updater, type UpdateStatusEntry } from "electrobun/bun";
import {
  APP_EVENTS,
  type AppUpdateInfo,
  type AppUpdateLocalInfo,
  type AppUpdateStatusPayload,
} from "../../shared/contracts";
import { logger } from "./logger-service";
import {
  type PreparedUpdateState,
  PreparedUpdateStateService,
} from "./prepared-update-state-service";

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

function toStatusPayload(entry: UpdateStatusEntry): AppUpdateStatusPayload {
  return {
    status: entry.status,
    message: entry.message,
    timestamp: entry.timestamp,
    ...(entry.details ? { details: { ...entry.details } } : {}),
  };
}

type UpdaterRuntimeLocalInfo = AppUpdateLocalInfo & {
  identifier?: string;
  name?: string;
};

type UpdaterClient = {
  onStatusChange: (callback: (entry: UpdateStatusEntry) => void) => void;
  getStatusHistory: () => UpdateStatusEntry[];
  localInfo: {
    version: () => Promise<string>;
    hash: () => Promise<string>;
    channel: () => Promise<string>;
    baseUrl: () => Promise<string>;
  };
  checkForUpdate: () => Promise<RawUpdateInfo>;
  downloadUpdate: () => Promise<void>;
  updateInfo: () => RawUpdateInfo;
  applyUpdate: () => Promise<void>;
  appDataFolder: () => Promise<string>;
  getRuntimeLocalInfo: () => Promise<UpdaterRuntimeLocalInfo>;
};

type PreparedUpdateStore = {
  get: () => PreparedUpdateState | null;
  save: (input: { channel: string; version: string; hash: string }) => void;
  clear: () => void;
};

type UpdateEventEmitter = {
  emit: (
    eventName: typeof APP_EVENTS.appUpdateStatus,
    payload: AppUpdateStatusPayload,
  ) => Promise<void> | void;
};

const electrobunUpdater: UpdaterClient = {
  onStatusChange: (callback) => {
    Updater.onStatusChange(callback);
  },
  getStatusHistory: () => Updater.getStatusHistory(),
  localInfo: {
    version: () => Updater.localInfo.version(),
    hash: () => Updater.localInfo.hash(),
    channel: () => Updater.localInfo.channel(),
    baseUrl: () => Updater.localInfo.baseUrl(),
  },
  checkForUpdate: () => Updater.checkForUpdate(),
  downloadUpdate: () => Updater.downloadUpdate(),
  updateInfo: () => Updater.updateInfo(),
  applyUpdate: () => Updater.applyUpdate(),
  appDataFolder: () => Updater.appDataFolder(),
  getRuntimeLocalInfo: async () => {
    const runtimeUpdater = Updater as typeof Updater & {
      getLocallocalInfo?: () => Promise<UpdaterRuntimeLocalInfo>;
    };

    if (!runtimeUpdater.getLocallocalInfo) {
      throw new Error("Electrobun updater local runtime info is unavailable.");
    }

    return await runtimeUpdater.getLocallocalInfo();
  },
};

export class UpdaterService {
  private statusListenerAttached = false;

  constructor(
    private readonly events: UpdateEventEmitter,
    private readonly preparedUpdateStateService: PreparedUpdateStore,
    private readonly updater: UpdaterClient = electrobunUpdater,
  ) {}

  initializeStatusForwarding(): void {
    if (this.statusListenerAttached) {
      return;
    }

    this.updater.onStatusChange((entry: UpdateStatusEntry) => {
      void this.events.emit(APP_EVENTS.appUpdateStatus, toStatusPayload(entry));
    });

    this.statusListenerAttached = true;
  }

  async getLocalInfo(): Promise<AppUpdateLocalInfo> {
    this.initializeStatusForwarding();

    const [version, hash, channel, baseUrl] = await Promise.all([
      this.updater.localInfo.version(),
      this.updater.localInfo.hash(),
      this.updater.localInfo.channel(),
      this.updater.localInfo.baseUrl(),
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
    return this.updater.getStatusHistory().map(toStatusPayload);
  }

  async checkForUpdate(): Promise<AppUpdateInfo> {
    this.initializeStatusForwarding();
    const localInfo = await this.getLocalInfo();
    this.clearPreparedStateIfCurrentVersionMatches(localInfo);

    if (localInfo.channel !== "dev" && !localInfo.baseUrl.trim()) {
      const errorMessage =
        "Updater baseUrl is empty. Configure release.baseUrl to enable updates.";
      logger.warn(errorMessage);
      return {
        ...EMPTY_UPDATE_INFO,
        error: errorMessage,
      };
    }

    const updateInfo = normalizeUpdateInfo(await this.updater.checkForUpdate());
    return await this.restorePreparedUpdateIfAvailable(localInfo, updateInfo);
  }

  async downloadUpdate(): Promise<AppUpdateInfo> {
    this.initializeStatusForwarding();
    const checkResult = await this.checkForUpdate();

    if (checkResult.error || !checkResult.updateAvailable) {
      return checkResult;
    }

    if (checkResult.updateReady) {
      return checkResult;
    }

    await this.updater.downloadUpdate();
    const localInfo = await this.getLocalInfo();
    const downloadResult = normalizeUpdateInfo(this.updater.updateInfo());

    if (downloadResult.updateReady && downloadResult.hash) {
      this.preparedUpdateStateService.save({
        channel: localInfo.channel,
        version: downloadResult.version,
        hash: downloadResult.hash,
      });
    }

    return downloadResult;
  }

  async applyUpdate(): Promise<void> {
    this.initializeStatusForwarding();
    if (!normalizeUpdateInfo(this.updater.updateInfo()).updateReady) {
      throw new Error("No prepared update is ready to install.");
    }
    await this.updater.applyUpdate();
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

    const runtimeUpdateInfo = this.updater.updateInfo();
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
    const appDataFolder = await this.updater.appDataFolder();
    return join(appDataFolder, "self-extraction", `${hash}.tar`);
  }
}
