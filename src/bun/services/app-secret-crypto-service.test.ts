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
  private readonly values = new Map<string, string>();
  private authorizeCalls = 0;
  private getCalls = 0;

  isSupported(): boolean {
    return true;
  }

  async setSecret(input: SecretSetInput): Promise<void> {
    this.values.set(`${input.service}:${input.account}`, input.value);
  }

  async authorize(_reason: string): Promise<void> {
    this.authorizeCalls += 1;
  }

  async getSecret(input: SecretGetInput): Promise<string> {
    this.getCalls += 1;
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

  hasValue(service: string, account: string): boolean {
    return this.values.has(`${service}:${account}`);
  }

  setValue(service: string, account: string, value: string): void {
    this.values.set(`${service}:${account}`, value);
  }

  readGetCalls(): number {
    return this.getCalls;
  }

  readAuthorizeCalls(): number {
    return this.authorizeCalls;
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

  it("loads the shared BaseDeck master key once per process", async () => {
    const secretStore = new MemorySecretStore();
    secretStore.setValue(
      APP_BUNDLE_IDENTIFIER,
      APP_DISPLAY_NAME,
      Buffer.alloc(32, 7).toString("base64"),
    );

    const service = new AppSecretCryptoService({ secretStore });
    const encrypted = await service.encryptText("hello");
    expect(await service.decryptText(encrypted)).toBe("hello");
    expect(secretStore.readGetCalls()).toBe(1);
  });

  it("authorizes only once per process even if the master key was loaded earlier", async () => {
    const secretStore = new MemorySecretStore();
    const service = new AppSecretCryptoService({ secretStore });

    await service.encryptText("hello");
    await service.authorize(
      "Authenticate to access saved database credentials",
    );
    await service.authorize(
      "Authenticate to access saved database credentials",
    );

    expect(secretStore.readAuthorizeCalls()).toBe(1);
  });
});
