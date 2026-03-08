import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import {
  APP_AUTH_PROMPT_PATH_ENV,
  APP_KEYCHAIN_NODE_PATH_ENV,
  AUTH_PROMPT_BINARY_NAME,
} from "../../shared/app-identity";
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
  getSecret: (service: string, account: string, reason: string) => string;
  deleteSecret: (service: string, account: string) => void;
};

const AUTH_PROMPT_EXIT_CANCELLED = 2;
const AUTH_PROMPT_EXIT_UNAVAILABLE = 3;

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

function candidateAuthPromptPaths(): string[] {
  const explicit = process.env[APP_AUTH_PROMPT_PATH_ENV]?.trim();
  const execDir = dirname(process.execPath);

  const candidates = [
    explicit,
    join(
      process.cwd(),
      "native/auth-prompt-macos/build/Release",
      AUTH_PROMPT_BINARY_NAME,
    ),
    join(
      process.cwd(),
      "native/auth-prompt-macos/build",
      AUTH_PROMPT_BINARY_NAME,
    ),
    join(
      execDir,
      "..",
      "Resources",
      "app",
      "native",
      "auth-prompt-macos",
      "build",
      "Release",
      AUTH_PROMPT_BINARY_NAME,
    ),
    join(
      import.meta.dir,
      "..",
      "..",
      "..",
      "native",
      "auth-prompt-macos",
      "build",
      "Release",
      AUTH_PROMPT_BINARY_NAME,
    ),
    join(
      import.meta.dir,
      "..",
      "..",
      "..",
      "native",
      "auth-prompt-macos",
      "build",
      AUTH_PROMPT_BINARY_NAME,
    ),
  ].filter((item): item is string => Boolean(item));

  return Array.from(new Set(candidates.map((item) => resolve(item))));
}

function resolveAuthPromptPath(): string {
  const checked: string[] = [];
  for (const candidate of candidateAuthPromptPaths()) {
    if (!existsSync(candidate)) {
      continue;
    }
    checked.push(candidate);
    return candidate;
  }

  throw createUnavailableError(
    `macOS auth prompt helper not found (checked: ${
      checked.length > 0 ? checked.join(", ") : "no existing candidate files"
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
  private readonly authPromptPath: string | null;
  private readonly loadError: SecretStoreError | null;

  constructor() {
    if (process.platform !== "darwin") {
      this.binding = null;
      this.authPromptPath = null;
      this.loadError = createUnavailableError(
        "macOS keychain store is unavailable on this platform",
      );
      return;
    }

    let binding: KeychainNativeBinding | null = null;
    let authPromptPath: string | null = null;
    let loadError: SecretStoreError | null = null;

    try {
      binding = loadNativeBinding();
    } catch (error) {
      loadError =
        error instanceof SecretStoreError
          ? error
          : createUnavailableError(String(error));
    }

    if (!loadError) {
      try {
        authPromptPath = resolveAuthPromptPath();
      } catch (error) {
        loadError =
          error instanceof SecretStoreError
            ? error
            : createUnavailableError(String(error));
      }
    }

    this.binding = binding;
    this.authPromptPath = authPromptPath;
    this.loadError = loadError;
  }

  isSupported(): boolean {
    return this.binding !== null && this.authPromptPath !== null;
  }

  private assertSupport(): {
    binding: KeychainNativeBinding;
    authPromptPath: string;
  } {
    if (!this.binding || !this.authPromptPath) {
      throw (
        this.loadError ||
        createUnavailableError(
          "macOS keychain native module or auth prompt helper is not loaded",
        )
      );
    }
    return {
      binding: this.binding,
      authPromptPath: this.authPromptPath,
    };
  }

  private runAuthPrompt(reason: string): void {
    const { authPromptPath } = this.assertSupport();
    const result = Bun.spawnSync([authPromptPath, reason], {
      stdout: "ignore",
      stderr: "pipe",
    });

    if (result.exitCode === 0) {
      return;
    }

    const errorText = Buffer.from(result.stderr).toString("utf8").trim();
    if (result.exitCode === AUTH_PROMPT_EXIT_CANCELLED) {
      throw new SecretStoreError(
        "SECRET_AUTH_CANCELLED",
        errorText || "authentication cancelled",
      );
    }

    if (result.exitCode === AUTH_PROMPT_EXIT_UNAVAILABLE) {
      throw new SecretStoreError(
        "SECRET_STORE_UNAVAILABLE",
        errorText || "authentication unavailable",
      );
    }

    throw new SecretStoreError(
      "SECRET_STORE_INTERNAL",
      errorText ||
        `authentication helper failed with exit code ${String(result.exitCode)}`,
    );
  }

  async setSecret(input: SecretSetInput): Promise<void> {
    try {
      const { binding } = this.assertSupport();
      binding.setSecret(input.service, input.account, input.value);
    } catch (error) {
      throw coerceSecretStoreError(error);
    }
  }

  async getSecret(input: SecretGetInput): Promise<string> {
    try {
      const { binding } = this.assertSupport();
      const shouldPrompt = input.requestAuthPrompt !== false;
      const reason =
        input.reason?.trim() || "authenticate to access saved secret";
      if (shouldPrompt) {
        this.runAuthPrompt(reason);
      }
      return binding.getSecret(input.service, input.account, reason);
    } catch (error) {
      throw coerceSecretStoreError(error);
    }
  }

  async deleteSecret(input: SecretDeleteInput): Promise<void> {
    try {
      const { binding } = this.assertSupport();
      binding.deleteSecret(input.service, input.account);
    } catch (error) {
      throw coerceSecretStoreError(error);
    }
  }
}
