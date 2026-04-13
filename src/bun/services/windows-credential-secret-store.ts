import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { APP_WINDOWS_CREDENTIAL_SCRIPT_PATH_ENV } from "../../shared/app-identity";
import {
  type SecretDeleteInput,
  type SecretGetInput,
  type SecretSetInput,
  type SecretStore,
  SecretStoreError,
  type SecretStoreErrorCode,
} from "./secret-store";

function createUnavailableError(message: string): SecretStoreError {
  return new SecretStoreError("SECRET_STORE_UNAVAILABLE", message);
}

function candidateScriptPaths(): string[] {
  const explicit = process.env[APP_WINDOWS_CREDENTIAL_SCRIPT_PATH_ENV]?.trim();
  const execDir = dirname(process.execPath);

  const candidates = [
    explicit,
    join(process.cwd(), "native/windows-credential/credential-store.ps1"),
    join(
      execDir,
      "..",
      "resources",
      "app",
      "native",
      "windows-credential",
      "credential-store.ps1",
    ),
    join(
      execDir,
      "..",
      "Resources",
      "app",
      "native",
      "windows-credential",
      "credential-store.ps1",
    ),
    join(
      import.meta.dir,
      "..",
      "..",
      "..",
      "native",
      "windows-credential",
      "credential-store.ps1",
    ),
  ].filter((item): item is string => Boolean(item));

  return Array.from(new Set(candidates.map((item) => resolve(item))));
}

function resolveCredentialScriptPath(): string {
  const tried: string[] = [];

  for (const candidate of candidateScriptPaths()) {
    tried.push(candidate);
    if (!existsSync(candidate)) {
      continue;
    }
    return candidate;
  }

  throw createUnavailableError(
    `Windows credential script not found (checked: ${tried.join(", ")})`,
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

function decodeOutput(buffer: Uint8Array<ArrayBufferLike>): string {
  return Buffer.from(buffer).toString("utf8");
}

export class WindowsCredentialSecretStore implements SecretStore {
  private readonly scriptPath: string | null;
  private readonly loadError: SecretStoreError | null;

  constructor() {
    if (process.platform !== "win32") {
      this.scriptPath = null;
      this.loadError = createUnavailableError(
        "Windows credential store is unavailable on this platform",
      );
      return;
    }

    let scriptPath: string | null = null;
    let loadError: SecretStoreError | null = null;

    try {
      scriptPath = resolveCredentialScriptPath();
    } catch (error) {
      loadError =
        error instanceof SecretStoreError
          ? error
          : createUnavailableError(String(error));
    }

    this.scriptPath = scriptPath;
    this.loadError = loadError;
  }

  isSupported(): boolean {
    return this.scriptPath !== null;
  }

  private assertSupport(): string {
    if (!this.scriptPath) {
      throw (
        this.loadError ||
        createUnavailableError("Windows credential script is not loaded")
      );
    }

    return this.scriptPath;
  }

  private runCredentialScript(
    action: "get" | "set" | "delete",
    input: SecretGetInput | SecretDeleteInput | SecretSetInput,
  ): string {
    const scriptPath = this.assertSupport();
    const args = [
      "powershell.exe",
      "-NoLogo",
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      scriptPath,
      action,
      input.service,
      input.account,
    ];

    if ("value" in input) {
      args.push(input.value);
    }

    const result = Bun.spawnSync(args, {
      stdout: "pipe",
      stderr: "pipe",
    });

    if (result.exitCode === 0) {
      return decodeOutput(result.stdout);
    }

    const errorText = decodeOutput(result.stderr).trim();
    const [codeCandidate, ...messageParts] = errorText.split("|");
    const code = codeCandidate?.trim();
    const message = messageParts.join("|").trim() || errorText || "unknown error";

    if (isSecretStoreErrorCode(code)) {
      throw new SecretStoreError(code, message);
    }

    throw new SecretStoreError("SECRET_STORE_INTERNAL", message);
  }

  async setSecret(input: SecretSetInput): Promise<void> {
    try {
      this.runCredentialScript("set", input);
    } catch (error) {
      throw coerceSecretStoreError(error);
    }
  }

  async getSecret(input: SecretGetInput): Promise<string> {
    try {
      return this.runCredentialScript("get", input);
    } catch (error) {
      throw coerceSecretStoreError(error);
    }
  }

  async deleteSecret(input: SecretDeleteInput): Promise<void> {
    try {
      this.runCredentialScript("delete", input);
    } catch (error) {
      throw coerceSecretStoreError(error);
    }
  }
}
