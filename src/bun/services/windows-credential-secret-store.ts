import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { APP_WINDOWS_CREDENTIAL_NODE_PATH_ENV } from "../../shared/app-identity";
import {
  type SecretDeleteInput,
  type SecretGetInput,
  type SecretSetInput,
  type SecretStore,
  SecretStoreError,
  type SecretStoreErrorCode,
} from "./secret-store";

type WindowsCredentialNativeBinding = {
  setSecret: (service: string, account: string, value: string) => void;
  getSecret: (service: string, account: string) => string;
  deleteSecret: (service: string, account: string) => void;
};

function createUnavailableError(message: string): SecretStoreError {
  return new SecretStoreError("SECRET_STORE_UNAVAILABLE", message);
}

function candidateNativeModulePaths(): string[] {
  const explicit = process.env[APP_WINDOWS_CREDENTIAL_NODE_PATH_ENV]?.trim();
  const execDir = dirname(process.execPath);

  const candidates = [
    explicit,
    join(
      process.cwd(),
      "native/windows-credential/build/Release/credential.node",
    ),
    join(process.cwd(), "native/windows-credential/build/credential.node"),
    join(
      execDir,
      "..",
      "resources",
      "app",
      "native",
      "windows-credential",
      "build",
      "Release",
      "credential.node",
    ),
    join(
      execDir,
      "..",
      "Resources",
      "app",
      "native",
      "windows-credential",
      "build",
      "Release",
      "credential.node",
    ),
    join(
      import.meta.dir,
      "..",
      "..",
      "..",
      "native",
      "windows-credential",
      "build",
      "Release",
      "credential.node",
    ),
    join(
      import.meta.dir,
      "..",
      "..",
      "..",
      "native",
      "windows-credential",
      "build",
      "credential.node",
    ),
  ].filter((item): item is string => Boolean(item));

  return Array.from(new Set(candidates.map((item) => resolve(item))));
}

function loadNativeBinding(): WindowsCredentialNativeBinding {
  const require = createRequire(import.meta.url);
  const tried: string[] = [];

  for (const candidate of candidateNativeModulePaths()) {
    if (!existsSync(candidate)) {
      continue;
    }

    tried.push(candidate);
    try {
      return require(candidate) as WindowsCredentialNativeBinding;
    } catch (error) {
      throw createUnavailableError(
        `failed to load Windows credential native module (${candidate}): ${String(error)}`,
      );
    }
  }

  throw createUnavailableError(
    `Windows credential native module not found (checked: ${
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

export class WindowsCredentialSecretStore implements SecretStore {
  private readonly binding: WindowsCredentialNativeBinding | null;
  private readonly loadError: SecretStoreError | null;

  constructor() {
    if (process.platform !== "win32") {
      this.binding = null;
      this.loadError = createUnavailableError(
        "Windows credential store is unavailable on this platform",
      );
      return;
    }

    let binding: WindowsCredentialNativeBinding | null = null;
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

  private assertSupport(): WindowsCredentialNativeBinding {
    if (!this.binding) {
      throw (
        this.loadError ||
        createUnavailableError("Windows credential native module is not loaded")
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
