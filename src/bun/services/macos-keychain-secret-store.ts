import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { APP_KEYCHAIN_NODE_PATH_ENV } from "../../shared/app-identity";
import {
  type SecretDeleteInput,
  type SecretGetInput,
  type SecretSetInput,
  type SecretStore,
  SecretStoreError,
  type SecretStoreErrorCode,
} from "./secret-store";

type KeychainNativeBinding = {
  setSecret: (service: string, account: string, value: string) => void;
  getSecret: (service: string, account: string) => string;
  deleteSecret: (service: string, account: string) => void;
};

function createUnavailableError(message: string): SecretStoreError {
  return new SecretStoreError("SECRET_STORE_UNAVAILABLE", message);
}

function candidateNativeModulePaths(): string[] {
  const explicit = process.env[APP_KEYCHAIN_NODE_PATH_ENV]?.trim();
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

function isSecretStoreErrorCode(value: unknown): value is SecretStoreErrorCode {
  return (
    value === "SECRET_AUTH_CANCELLED" ||
    value === "SECRET_NOT_FOUND" ||
    value === "SECRET_STORE_UNAVAILABLE" ||
    value === "SECRET_STORE_INTERNAL"
  );
}

function readErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return String(error);
}

export function coerceSecretStoreError(error: unknown): SecretStoreError {
  if (error instanceof SecretStoreError) {
    return error;
  }

  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    isSecretStoreErrorCode(error.code)
  ) {
    return new SecretStoreError(error.code, readErrorMessage(error));
  }

  return new SecretStoreError("SECRET_STORE_INTERNAL", readErrorMessage(error));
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

    let binding: KeychainNativeBinding | null = null;
    let loadError: SecretStoreError | null = null;

    try {
      binding = loadNativeBinding();
    } catch (error) {
      loadError =
        error instanceof SecretStoreError
          ? error
          : createUnavailableError(String(error));
    }

    this.binding = binding;
    this.loadError = loadError;
  }

  isSupported(): boolean {
    return this.binding !== null;
  }

  private assertSupport(): KeychainNativeBinding {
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
      const binding = this.assertSupport();
      binding.setSecret(input.service, input.account, input.value);
    } catch (error) {
      throw coerceSecretStoreError(error);
    }
  }

  async getSecret(input: SecretGetInput): Promise<string> {
    try {
      const binding = this.assertSupport();
      return binding.getSecret(input.service, input.account);
    } catch (error) {
      throw coerceSecretStoreError(error);
    }
  }

  async deleteSecret(input: SecretDeleteInput): Promise<void> {
    try {
      const binding = this.assertSupport();
      binding.deleteSecret(input.service, input.account);
    } catch (error) {
      throw coerceSecretStoreError(error);
    }
  }
}
