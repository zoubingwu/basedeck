import { describe, expect, it } from "bun:test";
import {
  APP_BUNDLE_IDENTIFIER,
  APP_DISPLAY_NAME,
} from "../../shared/app-identity";
import { AppSecretCryptoService } from "./app-secret-crypto-service";
import type {
  SecretDeleteInput,
  SecretGetInput,
  SecretSetInput,
  SecretStore,
} from "./secret-store";
import { SecretStoreError } from "./secret-store";

class MemorySecretStore implements SecretStore {
  readonly authPromptReasons: string[] = [];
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
    if (input.requestAuthPrompt) {
      this.authPromptReasons.push(input.reason);
    }
    return value;
  }

  async deleteSecret(input: SecretDeleteInput): Promise<void> {
    this.values.delete(`${input.service}:${input.account}`);
  }

  hasValue(service: string, account: string): boolean {
    return this.values.has(`${service}:${account}`);
  }
}

describe("app secret crypto service", () => {
  it("creates and reuses the shared BaseDeck master key", async () => {
    const secretStore = new MemorySecretStore();
    const service = new AppSecretCryptoService({ secretStore });

    const encrypted = await service.encryptText("hello");
    expect(await service.decryptText(encrypted)).toBe("hello");
    expect(secretStore.hasValue(APP_BUNDLE_IDENTIFIER, APP_DISPLAY_NAME)).toBe(
      true,
    );
  });

  it("keeps auth prompting as an explicit gate even after the master key is cached", async () => {
    const secretStore = new MemorySecretStore();
    const service = new AppSecretCryptoService({ secretStore });

    await service.encryptText("hello");
    expect(secretStore.authPromptReasons).toEqual([]);

    await service.authorize("authenticate to connect with this database");
    expect(secretStore.authPromptReasons).toEqual([
      "authenticate to connect with this database",
    ]);
  });
});
