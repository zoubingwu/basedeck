import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import {
  type SecretDeleteInput,
  type SecretGetInput,
  type SecretSetInput,
  type SecretStore,
  SecretStoreError,
} from "./secret-store";

type KeychainNativeBinding = {
  setSecret: (service: string, account: string, value: string) => void;
  getSecret: (service: string, account: string, reason: string) => string;
  deleteSecret: (service: string, account: string) => void;
};

function createUnavailableError(message: string): SecretStoreError {
  return new SecretStoreError("SECRET_STORE_UNAVAILABLE", message);
}

function candidateNativeModulePaths(): string[] {
  const explicit = process.env["VELODECK_KEYCHAIN_NODE_PATH"]?.trim();
  const execDir = dirname(process.execPath);

  const candidates = [
    explicit,
    join(process.cwd(), "native/keychain-macos/build/Release/keychain.node"),
    join(process.cwd(), "native/keychain-macos/build/keychain.node"),
    join(
      execDir,
      "..",
      "Resources",
      "app",
      "native",
      "keychain-macos",
      "build",
      "Release",
      "keychain.node",
    ),
    join(
      import.meta.dir,
      "..",
      "..",
      "..",
      "native",
      "keychain-macos",
      "build",
      "Release",
      "keychain.node",
    ),
    join(
      import.meta.dir,
      "..",
      "..",
      "..",
      "native",
      "keychain-macos",
      "build",
      "keychain.node",
    ),
  ].filter((item): item is string => Boolean(item));

  return Array.from(new Set(candidates.map((item) => resolve(item))));
}

function loadNativeBinding(): KeychainNativeBinding {
  const require = createRequire(import.meta.url);
  const tried: string[] = [];

  for (const candidate of candidateNativeModulePaths()) {
    if (!existsSync(candidate)) {
      continue;
    }

    tried.push(candidate);
    try {
      return require(candidate) as KeychainNativeBinding;
    } catch (error) {
      throw createUnavailableError(
        `failed to load macOS keychain native module (${candidate}): ${String(error)}`,
      );
    }
  }

  throw createUnavailableError(
    `macOS keychain native module not found (checked: ${
      tried.length > 0 ? tried.join(", ") : "no existing candidate files"
    })`,
  );
}

function toSecretStoreError(error: unknown): SecretStoreError {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string"
  ) {
    const code = (error as { code: string }).code;
    const messageValue = (error as { message?: unknown }).message;
    const message = typeof messageValue === "string" ? messageValue : code;

    if (
      code === "SECRET_AUTH_CANCELLED" ||
      code === "SECRET_NOT_FOUND" ||
      code === "SECRET_STORE_UNAVAILABLE" ||
      code === "SECRET_STORE_INTERNAL"
    ) {
      return new SecretStoreError(code, message);
    }
  }

  if (error instanceof SecretStoreError) {
    return error;
  }

  return new SecretStoreError("SECRET_STORE_INTERNAL", String(error));
}

export class MacOSKeychainSecretStore implements SecretStore {
  private readonly binding: KeychainNativeBinding | null;
  private readonly loadError: SecretStoreError | null;

  constructor() {
    if (process.platform !== "darwin") {
      this.binding = null;
      this.loadError = createUnavailableError(
        "macOS keychain store is unavailable on this platform",
      );
      return;
    }

    try {
      this.binding = loadNativeBinding();
      this.loadError = null;
    } catch (error) {
      this.binding = null;
      this.loadError =
        error instanceof SecretStoreError
          ? error
          : createUnavailableError(String(error));
    }
  }

  isSupported(): boolean {
    return this.binding !== null;
  }

  private assertBinding(): KeychainNativeBinding {
    if (!this.binding) {
      throw (
        this.loadError ||
        createUnavailableError("macOS keychain native module is not loaded")
      );
    }
    return this.binding;
  }

  async setSecret(input: SecretSetInput): Promise<void> {
    try {
      this.assertBinding().setSecret(input.service, input.account, input.value);
    } catch (error) {
      throw toSecretStoreError(error);
    }
  }

  async getSecret(input: SecretGetInput): Promise<string> {
    try {
      return this.assertBinding().getSecret(
        input.service,
        input.account,
        input.reason,
      );
    } catch (error) {
      throw toSecretStoreError(error);
    }
  }

  async deleteSecret(input: SecretDeleteInput): Promise<void> {
    try {
      this.assertBinding().deleteSecret(input.service, input.account);
    } catch (error) {
      throw toSecretStoreError(error);
    }
  }
}
