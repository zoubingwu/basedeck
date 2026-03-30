import { describe, expect, it, mock } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DesktopLicenseState } from "../../shared/contracts";
import type { PreparedUpdateState } from "./prepared-update-state-service";

mock.module("electrobun/bun", () => ({
  Updater: {
    onStatusChange() {},
    getStatusHistory() {
      return [];
    },
    localInfo: {
      version: async () => "",
      hash: async () => "",
      channel: async () => "stable",
      baseUrl: async () => "",
    },
    checkForUpdate: async () => ({
      version: "",
      hash: "",
      updateAvailable: false,
      updateReady: false,
      error: "",
    }),
    downloadUpdate: async () => {},
    updateInfo: () => ({
      version: "",
      hash: "",
      updateAvailable: false,
      updateReady: false,
      error: "",
    }),
    applyUpdate: async () => {},
    appDataFolder: async () => "",
  },
}));

const { UpdaterService } = await import("./updater-service");

type FakeUpdaterRuntimeLocalInfo = {
  version: string;
  hash: string;
  channel: string;
  baseUrl: string;
  identifier: string;
  name: string;
};

type FakePreparedUpdateStore = {
  state: PreparedUpdateState | null;
  saved: Array<{ channel: string; version: string; hash: string }>;
  cleared: number;
  get: () => PreparedUpdateState | null;
  save: (input: { channel: string; version: string; hash: string }) => void;
  clear: () => void;
};

function createLicenseState(
  tier: DesktopLicenseState["tier"],
): DesktopLicenseState {
  return {
    tier,
    status: tier === "pro" ? "active" : "none",
    licenseKey: "",
    instanceId: "",
    updatesUntil: null,
    lastValidatedAt: null,
    currentVersionAllowed: tier === "pro" ? true : null,
    licenseSource: null,
    isLifetime: false,
    devUnlockedPro: false,
  };
}

function createPreparedStore(
  state: PreparedUpdateState | null = null,
): FakePreparedUpdateStore {
  return {
    state,
    saved: [],
    cleared: 0,
    get() {
      return this.state;
    },
    save(input) {
      this.saved.push(input);
      this.state = {
        ...input,
        preparedAt: "2026-03-20T00:00:00.000Z",
      };
    },
    clear() {
      this.cleared += 1;
      this.state = null;
    },
  };
}

function createFakeUpdater(input: {
  tempDir: string;
  runtimeLocalInfo?: Partial<FakeUpdaterRuntimeLocalInfo>;
  checkResult?: {
    version: string;
    hash: string;
    updateAvailable: boolean;
    updateReady: boolean;
    error: string;
  };
  downloadResult?: {
    version: string;
    hash: string;
    updateAvailable: boolean;
    updateReady: boolean;
    error: string;
  };
}) {
  const runtimeLocalInfo: FakeUpdaterRuntimeLocalInfo = {
    version: "1.0.0",
    hash: "current-hash",
    channel: "stable",
    baseUrl: "https://default.example.com/releases",
    identifier: "com.zoubingwu.basedeck",
    name: "BaseDeck",
    ...input.runtimeLocalInfo,
  };
  const checkBaseUrls: string[] = [];
  const downloadBaseUrls: string[] = [];
  let updateInfoState = {
    version: "",
    hash: "",
    updateAvailable: false,
    updateReady: false,
    error: "",
  };

  return {
    runtimeLocalInfo,
    checkBaseUrls,
    downloadBaseUrls,
    updater: {
      onStatusChange() {},
      getStatusHistory() {
        return [];
      },
      localInfo: {
        version: async () => runtimeLocalInfo.version,
        hash: async () => runtimeLocalInfo.hash,
        channel: async () => runtimeLocalInfo.channel,
        baseUrl: async () => runtimeLocalInfo.baseUrl,
      },
      checkForUpdate: async () => {
        checkBaseUrls.push(runtimeLocalInfo.baseUrl);
        updateInfoState = {
          ...(input.checkResult ?? {
            version: "1.2.0",
            hash: "next-hash",
            updateAvailable: true,
            updateReady: false,
            error: "",
          }),
        };
        return updateInfoState;
      },
      downloadUpdate: async () => {
        downloadBaseUrls.push(runtimeLocalInfo.baseUrl);
        updateInfoState = {
          ...(input.downloadResult ?? {
            version: "1.2.0",
            hash: "next-hash",
            updateAvailable: true,
            updateReady: true,
            error: "",
          }),
        };
      },
      updateInfo: () => updateInfoState,
      applyUpdate: async () => {},
      appDataFolder: async () => input.tempDir,
      getRuntimeLocalInfo: async () => runtimeLocalInfo,
    },
  };
}

describe("updater service", () => {
  it("uses the authorized manifest base URL for Pro update checks", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "basedeck-updater-"));
    const preparedStore = createPreparedStore();
    const fakeUpdater = createFakeUpdater({ tempDir });
    const service = new UpdaterService(
      { emit: async () => {} },
      {
        getState: () => createLicenseState("pro"),
        checkForUpdates: async () => ({
          updateAvailable: true,
          latestVersion: "1.2.0",
          latestManifestUrl:
            "https://authorized.example.com/releases/download/v1.2.0/stable-macos-arm64-update.json?token=1",
          latestPublicVersion: "1.2.0",
          updatesUntil: "2027-03-20T00:00:00.000Z",
        }),
      },
      preparedStore,
      fakeUpdater.updater,
    );

    const result = await service.checkForUpdate();

    expect(result.updateAvailable).toBe(true);
    expect(result.version).toBe("1.2.0");
    expect(fakeUpdater.checkBaseUrls).toEqual([
      "https://authorized.example.com/releases/download/v1.2.0",
    ]);
    expect(fakeUpdater.runtimeLocalInfo.baseUrl).toBe(
      "https://default.example.com/releases",
    );

    rmSync(tempDir, { recursive: true, force: true });
  });

  it("downloads Pro updates through the authorized updater URL and persists prepared state", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "basedeck-updater-"));
    const preparedStore = createPreparedStore();
    const fakeUpdater = createFakeUpdater({ tempDir });
    const service = new UpdaterService(
      { emit: async () => {} },
      {
        getState: () => createLicenseState("pro"),
        checkForUpdates: async () => ({
          updateAvailable: true,
          latestVersion: "1.2.0",
          latestManifestUrl:
            "https://authorized.example.com/releases/download/v1.2.0/stable-macos-arm64-update.json",
          latestPublicVersion: "1.2.0",
          updatesUntil: "2027-03-20T00:00:00.000Z",
        }),
      },
      preparedStore,
      fakeUpdater.updater,
    );

    const result = await service.downloadUpdate();

    expect(result.updateReady).toBe(true);
    expect(fakeUpdater.downloadBaseUrls).toEqual([
      "https://authorized.example.com/releases/download/v1.2.0",
    ]);
    expect(preparedStore.saved).toEqual([
      {
        channel: "stable",
        version: "1.2.0",
        hash: "next-hash",
      },
    ]);

    rmSync(tempDir, { recursive: true, force: true });
  });

  it("restores ready state when the prepared tar already exists", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "basedeck-updater-"));
    const extractionDir = join(tempDir, "self-extraction");
    mkdirSync(extractionDir, { recursive: true });
    writeFileSync(join(extractionDir, "next-hash.tar"), "tar");
    const preparedStore = createPreparedStore({
      channel: "stable",
      version: "1.2.0",
      hash: "next-hash",
      preparedAt: "2026-03-20T00:00:00.000Z",
    });
    const fakeUpdater = createFakeUpdater({
      tempDir,
      checkResult: {
        version: "1.2.0",
        hash: "next-hash",
        updateAvailable: true,
        updateReady: false,
        error: "",
      },
    });
    const service = new UpdaterService(
      { emit: async () => {} },
      {
        getState: () => createLicenseState("community"),
        checkForUpdates: async () => ({
          updateAvailable: false,
        }),
      },
      preparedStore,
      fakeUpdater.updater,
    );

    const result = await service.checkForUpdate();

    expect(result.updateReady).toBe(true);
    expect(fakeUpdater.updater.updateInfo()).toMatchObject({
      version: "1.2.0",
      hash: "next-hash",
      updateAvailable: true,
      updateReady: true,
      error: "",
    });

    rmSync(tempDir, { recursive: true, force: true });
  });
});
