import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  APP_BUNDLE_IDENTIFIER,
  APP_DISPLAY_NAME,
} from "../../shared/app-identity";
import type { EncryptedPayload } from "../../shared/contracts";
import { MacOSKeychainSecretStore } from "./macos-keychain-secret-store";
import type { SecretStore, SecretStoreErrorCode } from "./secret-store";
import { SecretStoreError } from "./secret-store";

const ENCRYPTION_ALGORITHM = "aes-256-gcm";
const ENCRYPTION_IV_BYTES = 12;
const MASTER_KEY_BYTES = 32;
const MASTER_KEY_SERVICE = APP_BUNDLE_IDENTIFIER;
const MASTER_KEY_ACCOUNT = APP_DISPLAY_NAME;
const DEFAULT_AUTH_REASON = "Authenticate to access saved database credentials";
const ENCRYPTED_PAYLOAD_VERSION = 1;

function createUnavailableError(message: string): SecretStoreError {
  return new SecretStoreError("SECRET_STORE_UNAVAILABLE", message);
}

function isSecretStoreErrorCode(value: unknown): value is SecretStoreErrorCode {
  return (
    value === "SECRET_AUTH_CANCELLED" ||
    value === "SECRET_NOT_FOUND" ||
    value === "SECRET_STORE_UNAVAILABLE" ||
    value === "SECRET_STORE_INTERNAL"
  );
}

function toSecretStoreError(error: unknown): SecretStoreError {
  if (error instanceof SecretStoreError) {
    return error;
  }

  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    isSecretStoreErrorCode(error.code)
  ) {
    const message =
      error instanceof Error && error.message ? error.message : String(error);
    return new SecretStoreError(error.code, message);
  }

  return new SecretStoreError(
    "SECRET_STORE_INTERNAL",
    error instanceof Error && error.message ? error.message : String(error),
  );
}

function resolveAuthorizationReason(reason: string): string {
  return reason.trim() || DEFAULT_AUTH_REASON;
}

function decodeStoredKey(value: string): Buffer {
  const decoded = Buffer.from(value, "base64");
  if (decoded.length !== MASTER_KEY_BYTES) {
    throw new Error("invalid master key length");
  }
  return decoded;
}

function encryptPlaintext(plaintext: string, key: Buffer): EncryptedPayload {
  const iv = randomBytes(ENCRYPTION_IV_BYTES);
  const cipher = createCipheriv(ENCRYPTION_ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return {
    version: ENCRYPTED_PAYLOAD_VERSION,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

function decryptPlaintext(envelope: EncryptedPayload, key: Buffer): string {
  if (envelope.version !== ENCRYPTED_PAYLOAD_VERSION) {
    throw new Error("unsupported encrypted payload version");
  }

  const decipher = createDecipheriv(
    ENCRYPTION_ALGORITHM,
    key,
    Buffer.from(envelope.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));

  return Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export function isEncryptedPayload(value: unknown): value is EncryptedPayload {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.version === "number" &&
    typeof candidate.iv === "string" &&
    typeof candidate.tag === "string" &&
    typeof candidate.ciphertext === "string"
  );
}

export class AppSecretCryptoService {
  private readonly secretStore: SecretStore | null;
  private masterKey: Buffer | null | undefined = undefined;
  private masterKeyPromise: Promise<Buffer> | null = null;
  private authorizationGranted = false;
  private authorizationPromise: Promise<void> | null = null;

  constructor(options: { secretStore?: SecretStore | null } = {}) {
    this.secretStore =
      options.secretStore !== undefined
        ? options.secretStore
        : process.platform === "darwin"
          ? new MacOSKeychainSecretStore()
          : null;
  }

  isSupported(): boolean {
    return this.secretStore?.isSupported() === true;
  }

  hasLoadedKey(): boolean {
    return this.masterKey instanceof Buffer;
  }

  async authorize(reason: string): Promise<void> {
    if (this.authorizationGranted) {
      return;
    }

    if (!this.secretStore || !this.secretStore.isSupported()) {
      throw createUnavailableError(
        "macOS keychain is unavailable. Build native keychain module first.",
      );
    }

    if (!this.secretStore.authorize) {
      this.authorizationGranted = true;
      return;
    }

    if (this.authorizationPromise) {
      return this.authorizationPromise;
    }

    const authorize = this.secretStore
      .authorize(resolveAuthorizationReason(reason))
      .then(() => {
        this.authorizationGranted = true;
      });

    this.authorizationPromise = authorize.finally(() => {
      if (this.authorizationPromise === authorize) {
        this.authorizationPromise = null;
      }
    });

    return this.authorizationPromise;
  }

  async encryptText(value: string): Promise<EncryptedPayload> {
    const key = await this.readMasterKey();
    return encryptPlaintext(value, key);
  }

  encryptTextSync(value: string): EncryptedPayload {
    if (!(this.masterKey instanceof Buffer)) {
      throw createUnavailableError("master key is not loaded");
    }

    return encryptPlaintext(value, this.masterKey);
  }

  async decryptText(envelope: EncryptedPayload): Promise<string> {
    const key = await this.readMasterKey();
    return decryptPlaintext(envelope, key);
  }

  async encryptJSON(value: unknown): Promise<EncryptedPayload> {
    return this.encryptText(JSON.stringify(value));
  }

  encryptJSONSync(value: unknown): EncryptedPayload {
    return this.encryptTextSync(JSON.stringify(value));
  }

  async decryptJSON<T>(envelope: EncryptedPayload): Promise<T> {
    return JSON.parse(await this.decryptText(envelope)) as T;
  }

  private async readMasterKey(): Promise<Buffer> {
    if (this.masterKey instanceof Buffer) {
      return this.masterKey;
    }

    if (!this.secretStore || !this.secretStore.isSupported()) {
      throw createUnavailableError(
        "macOS keychain is unavailable. Build native keychain module first.",
      );
    }

    if (this.masterKeyPromise) {
      return this.masterKeyPromise;
    }

    const load = this.resolveMasterKey().finally(() => {
      if (this.masterKeyPromise === load) {
        this.masterKeyPromise = null;
      }
    });
    this.masterKeyPromise = load;
    return load;
  }

  private async resolveMasterKey(): Promise<Buffer> {
    const secretStore = this.secretStore;
    if (!secretStore || !secretStore.isSupported()) {
      throw createUnavailableError(
        "macOS keychain is unavailable. Build native keychain module first.",
      );
    }

    try {
      const stored = await secretStore.getSecret({
        service: MASTER_KEY_SERVICE,
        account: MASTER_KEY_ACCOUNT,
      });
      const decoded = decodeStoredKey(stored);
      this.masterKey = decoded;
      return decoded;
    } catch (error) {
      const secretError = toSecretStoreError(error);
      if (secretError.code !== "SECRET_NOT_FOUND") {
        throw secretError;
      }
    }

    const created = randomBytes(MASTER_KEY_BYTES);
    await secretStore.setSecret({
      service: MASTER_KEY_SERVICE,
      account: MASTER_KEY_ACCOUNT,
      value: created.toString("base64"),
    });
    this.masterKey = created;
    return created;
  }
}
