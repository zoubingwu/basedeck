import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import {
  APP_BUNDLE_IDENTIFIER,
  APP_DISPLAY_NAME,
} from "../../shared/app-identity";
import { DeviceIdService } from "./device-id-service";
import type {
  SecretDeleteInput,
  SecretGetInput,
  SecretSetInput,
  SecretStore,
} from "./secret-store";
import { SecretStoreError } from "./secret-store";

class MemorySecretStore implements SecretStore {
  private readonly values = new Map<string, string>();

  isSupported(): boolean {
    return true;
  }

  async setSecret(input: SecretSetInput): Promise<void> {
    this.values.set(`${input.service}:${input.account}`, input.value);
  }

  async getSecret(input: SecretGetInput): Promise<string> {
    const key = `${input.service}:${input.account}`;
    const value = this.values.get(key);
    if (!value) {
      throw new SecretStoreError("SECRET_NOT_FOUND", "not found");
    }
    return value;
  }

  async deleteSecret(input: SecretDeleteInput): Promise<void> {
    this.values.delete(`${input.service}:${input.account}`);
  }

  setValue(service: string, account: string, value: string): void {
    this.values.set(`${service}:${account}`, value);
  }
}

describe("device id service", () => {
  it("reuses the device id stored in Keychain", async () => {
    const secretStore = new MemorySecretStore();
    secretStore.setValue(
      APP_BUNDLE_IDENTIFIER,
      `${APP_DISPLAY_NAME} Device ID`,
      "stored-device-id",
    );

    const service = new DeviceIdService({
      secretStore,
      rawMachineIdProvider: () => "ignored-machine-id",
    });

    expect(await service.getDeviceId()).toBe("stored-device-id");
  });

  it("derives and persists an app-scoped device id from the macOS machine id", async () => {
    const secretStore = new MemorySecretStore();
    const rawMachineId = "A23A6B0D-93F4-4A5E-B43D-47A1EAB0A16E";
    const expectedDeviceId = createHash("sha256")
      .update(`${APP_BUNDLE_IDENTIFIER}:${rawMachineId}`)
      .digest("hex");

    const service = new DeviceIdService({
      secretStore,
      rawMachineIdProvider: () => rawMachineId,
    });

    expect(await service.getDeviceId()).toBe(expectedDeviceId);
    expect(
      await secretStore.getSecret({
        service: APP_BUNDLE_IDENTIFIER,
        account: `${APP_DISPLAY_NAME} Device ID`,
      }),
    ).toBe(expectedDeviceId);
  });

  it("falls back to a generated id when no stable machine id is available", async () => {
    const service = new DeviceIdService({
      secretStore: null,
      rawMachineIdProvider: () => null,
      randomIdProvider: () => "generated-device-id",
    });

    expect(await service.getDeviceId()).toBe("generated-device-id");
  });
});
