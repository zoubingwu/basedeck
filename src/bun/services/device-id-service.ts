import { createHash, randomUUID } from "node:crypto";
import {
  APP_BUNDLE_IDENTIFIER,
  APP_DISPLAY_NAME,
} from "../../shared/app-identity";
import { MacOSKeychainSecretStore } from "./macos-keychain-secret-store";
import type { SecretStore } from "./secret-store";

const DEVICE_ID_SERVICE = APP_BUNDLE_IDENTIFIER;
const DEVICE_ID_ACCOUNT = `${APP_DISPLAY_NAME} Device ID`;
const IOREG_PATH = "/usr/sbin/ioreg";
const IOREG_ARGS = ["-rd1", "-c", "IOPlatformExpertDevice"] as const;

function deriveDeviceId(rawMachineId: string): string {
  return createHash("sha256")
    .update(`${APP_BUNDLE_IDENTIFIER}:${rawMachineId.trim()}`)
    .digest("hex");
}

function createRandomDeviceId(): string {
  return randomUUID().replaceAll("-", "");
}

function readMacOSPlatformUuid(): string | null {
  if (process.platform !== "darwin") {
    return null;
  }

  const result = Bun.spawnSync([IOREG_PATH, ...IOREG_ARGS], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    return null;
  }

  const output = Buffer.from(result.stdout).toString("utf8");
  const match = output.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
  return match?.[1]?.trim() || null;
}

export class DeviceIdService {
  private readonly secretStore: SecretStore | null;
  private readonly rawMachineIdProvider: () => string | null;
  private readonly randomIdProvider: () => string;
  private deviceId: string | null = null;
  private deviceIdPromise: Promise<string> | null = null;

  constructor(
    options: {
      secretStore?: SecretStore | null;
      rawMachineIdProvider?: () => string | null;
      randomIdProvider?: () => string;
    } = {},
  ) {
    this.secretStore =
      options.secretStore !== undefined
        ? options.secretStore
        : process.platform === "darwin"
          ? new MacOSKeychainSecretStore()
          : null;
    this.rawMachineIdProvider =
      options.rawMachineIdProvider ?? readMacOSPlatformUuid;
    this.randomIdProvider = options.randomIdProvider ?? createRandomDeviceId;
  }

  async getDeviceId(): Promise<string> {
    if (this.deviceId) {
      return this.deviceId;
    }

    if (this.deviceIdPromise) {
      return this.deviceIdPromise;
    }

    const load = this.resolveDeviceId().finally(() => {
      if (this.deviceIdPromise === load) {
        this.deviceIdPromise = null;
      }
    });
    this.deviceIdPromise = load;
    return load;
  }

  private async resolveDeviceId(): Promise<string> {
    const stored = await this.readStoredDeviceId();
    if (stored) {
      this.deviceId = stored;
      return stored;
    }

    const rawMachineId = this.rawMachineIdProvider()?.trim() || "";
    const deviceId = rawMachineId
      ? deriveDeviceId(rawMachineId)
      : this.randomIdProvider();

    await this.persistDeviceId(deviceId);
    this.deviceId = deviceId;
    return deviceId;
  }

  private async readStoredDeviceId(): Promise<string | null> {
    if (!this.secretStore || !this.secretStore.isSupported()) {
      return null;
    }

    try {
      const stored = await this.secretStore.getSecret({
        service: DEVICE_ID_SERVICE,
        account: DEVICE_ID_ACCOUNT,
      });
      return stored.trim() || null;
    } catch {
      return null;
    }
  }

  private async persistDeviceId(deviceId: string): Promise<void> {
    if (!this.secretStore || !this.secretStore.isSupported()) {
      return;
    }

    try {
      await this.secretStore.setSecret({
        service: DEVICE_ID_SERVICE,
        account: DEVICE_ID_ACCOUNT,
        value: deviceId,
      });
    } catch {
      // Keep activation working even when Keychain persistence is unavailable.
    }
  }
}
