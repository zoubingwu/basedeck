import { randomBytes } from "node:crypto";
import type {
  ConnectionProfile,
  ConnectionSecretRef,
  StoredConnectionProfile,
} from "../../shared/contracts";
import { ConfigService } from "./config-service";
import { ConnectorGatewayService } from "./connector-gateway-service";
import { logger } from "./logger-service";
import { MacOSKeychainSecretStore } from "./macos-keychain-secret-store";
import { PlaintextInlineSecretStore } from "./plaintext-inline-secret-store";
import {
  type SecretStore,
  SecretStoreError,
  type SecretStoreErrorCode,
} from "./secret-store";

const KEYCHAIN_SERVICE_NAME = "com.zoubingwu.velodeck";

type AppError = Error & { code: string };

function createAppError(code: string, message: string): AppError {
  const error = new Error(message) as AppError;
  error.code = code;
  return error;
}

function toSecretStoreErrorCode(code: string): SecretStoreErrorCode {
  if (
    code === "SECRET_AUTH_CANCELLED" ||
    code === "SECRET_NOT_FOUND" ||
    code === "SECRET_STORE_UNAVAILABLE" ||
    code === "SECRET_STORE_INTERNAL"
  ) {
    return code;
  }
  return "SECRET_STORE_INTERNAL";
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function cloneOptions(
  options: Record<string, unknown>,
): Record<string, unknown> {
  return { ...options };
}

export class ConnectionCredentialService {
  private readonly secretStore: SecretStore;

  constructor(
    private readonly configService: ConfigService,
    private readonly connectorService: ConnectorGatewayService,
  ) {
    this.secretStore =
      process.platform === "darwin"
        ? new MacOSKeychainSecretStore()
        : new PlaintextInlineSecretStore();
  }

  private useKeychainStore(): boolean {
    return process.platform === "darwin";
  }

  private ensureKeychainAvailable(): void {
    if (!this.useKeychainStore()) {
      return;
    }
    if (this.secretStore.isSupported()) {
      return;
    }

    throw createAppError(
      "SECRET_STORE_UNAVAILABLE",
      "macOS keychain is unavailable. Build native keychain module first.",
    );
  }

  private shouldRequireAuthOnConnect(): boolean {
    return this.configService.getSecuritySettings().requireAuthOnConnect;
  }

  private getSecretFieldKeys(kind: string): string[] {
    try {
      return this.connectorService.getSecretFieldKeys(kind);
    } catch (error) {
      logger.warn(
        `failed to resolve secret field keys for kind '${kind}': ${String(error)}`,
      );
      return [];
    }
  }

  private buildSecretAccount(connectionId: string, secretKey: string): string {
    return `connection:${connectionId}:${secretKey}`;
  }

  private buildSecretRef(
    connectionId: string,
    secretKey: string,
  ): ConnectionSecretRef {
    return {
      provider: "keychain",
      service: KEYCHAIN_SERVICE_NAME,
      account: this.buildSecretAccount(connectionId, secretKey),
    };
  }

  private ensureConnectionId(): string {
    for (;;) {
      const candidate = randomBytes(4).toString("hex");
      const { found } = this.configService.getConnection(candidate);
      if (!found) {
        return candidate;
      }
    }
  }

  private throwSecretStoreError(error: unknown): never {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      typeof (error as { code: unknown }).code === "string"
    ) {
      const messageValue = (error as { message?: unknown }).message;
      const code = toSecretStoreErrorCode((error as { code: string }).code);
      const message = typeof messageValue === "string" ? messageValue : code;
      throw createAppError(code, message);
    }

    if (error instanceof SecretStoreError) {
      throw createAppError(error.code, error.message);
    }

    throw createAppError("SECRET_STORE_INTERNAL", String(error));
  }

  private sanitizeProfile(
    id: string,
    profile: StoredConnectionProfile | ConnectionProfile,
  ): ConnectionProfile {
    const options = cloneOptions(profile.options || {});
    const secretKeys = this.getSecretFieldKeys(profile.kind);
    for (const key of secretKeys) {
      options[key] = "";
    }

    return {
      ...profile,
      id,
      options,
    };
  }

  private async readSecretByRef(
    ref: ConnectionSecretRef,
    reason: string,
    requestAuthPrompt = true,
  ): Promise<string> {
    try {
      return await this.secretStore.getSecret({
        service: ref.service,
        account: ref.account,
        reason,
        requestAuthPrompt,
      });
    } catch (error) {
      this.throwSecretStoreError(error);
    }
  }

  private async writeSecretByRef(
    ref: ConnectionSecretRef,
    value: string,
  ): Promise<void> {
    try {
      await this.secretStore.setSecret({
        service: ref.service,
        account: ref.account,
        value,
      });
    } catch (error) {
      this.throwSecretStoreError(error);
    }
  }

  private async deleteSecretByRef(ref: ConnectionSecretRef): Promise<void> {
    try {
      await this.secretStore.deleteSecret({
        service: ref.service,
        account: ref.account,
      });
    } catch (error) {
      this.throwSecretStoreError(error);
    }
  }

  async migrateLegacySecrets(): Promise<void> {
    if (!this.useKeychainStore()) {
      return;
    }

    if (!this.secretStore.isSupported()) {
      logger.warn(
        "skip legacy secret migration because macOS keychain store is unavailable",
      );
      return;
    }

    const allConnections = this.configService.getAllConnections();
    for (const [id, stored] of Object.entries(allConnections)) {
      const secretKeys = this.getSecretFieldKeys(stored.kind);
      if (secretKeys.length === 0) {
        continue;
      }

      const nextOptions = cloneOptions(stored.options);
      const nextRefs = { ...(stored.secretRefs || {}) };
      let changed = false;

      for (const secretKey of secretKeys) {
        if (nextRefs[secretKey]) {
          continue;
        }

        const inlineValue = nextOptions[secretKey];
        if (!isNonEmptyString(inlineValue)) {
          continue;
        }

        try {
          const ref = this.buildSecretRef(id, secretKey);
          await this.writeSecretByRef(ref, inlineValue);
          delete nextOptions[secretKey];
          nextRefs[secretKey] = ref;
          changed = true;
        } catch (error) {
          logger.warn(
            `failed to migrate secret '${secretKey}' for connection '${id}': ${String(error)}`,
          );
        }
      }

      if (!changed) {
        continue;
      }

      this.configService.addOrUpdateConnection({
        ...stored,
        id,
        options: nextOptions,
        secretRefs: Object.keys(nextRefs).length > 0 ? nextRefs : undefined,
      });
    }
  }

  getSavedConnectionsForUI(): Record<string, ConnectionProfile> {
    const allConnections = this.configService.getAllConnections();
    const output: Record<string, ConnectionProfile> = {};
    for (const [id, stored] of Object.entries(allConnections)) {
      output[id] = this.sanitizeProfile(id, stored);
    }
    return output;
  }

  async saveConnection(profile: ConnectionProfile): Promise<string> {
    const targetId = profile.id?.trim() || this.ensureConnectionId();
    const previous = this.configService.getConnection(targetId);
    const previousProfile = previous.found ? previous.profile : null;
    const incomingOptions = cloneOptions(profile.options || {});
    const secretKeys = this.getSecretFieldKeys(profile.kind);
    const secretKeySet = new Set(secretKeys);
    const nonSecretOptions: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(incomingOptions)) {
      if (!secretKeySet.has(key)) {
        nonSecretOptions[key] = value;
      }
    }

    if (!this.useKeychainStore()) {
      const nextOptions = { ...nonSecretOptions };
      for (const secretKey of secretKeys) {
        const incoming = incomingOptions[secretKey];
        const previousValue = previousProfile?.options?.[secretKey];

        if (incoming === null) {
          continue;
        }

        if (isNonEmptyString(incoming)) {
          nextOptions[secretKey] = incoming;
          continue;
        }

        if (
          previousProfile &&
          typeof incoming === "string" &&
          incoming.length === 0 &&
          isNonEmptyString(previousValue)
        ) {
          nextOptions[secretKey] = previousValue;
          continue;
        }

        if (incoming === undefined && isNonEmptyString(previousValue)) {
          nextOptions[secretKey] = previousValue;
        }
      }

      this.configService.addOrUpdateConnection({
        ...profile,
        id: targetId,
        options: nextOptions,
        secretRefs: undefined,
      });
      return targetId;
    }

    this.ensureKeychainAvailable();
    const previousRefs = previousProfile?.secretRefs || {};
    const nextRefs: Record<string, ConnectionSecretRef> = {};

    for (const secretKey of secretKeys) {
      const incoming = incomingOptions[secretKey];
      const previousRef = previousRefs[secretKey];

      if (incoming === null) {
        if (previousRef) {
          await this.deleteSecretByRef(previousRef);
        }
        continue;
      }

      if (isNonEmptyString(incoming)) {
        const ref = previousRef || this.buildSecretRef(targetId, secretKey);
        await this.writeSecretByRef(ref, incoming);
        nextRefs[secretKey] = ref;
        continue;
      }

      if (
        previousRef &&
        ((typeof incoming === "string" && incoming.length === 0) ||
          incoming === undefined)
      ) {
        nextRefs[secretKey] = previousRef;
      }
    }

    for (const [staleKey, staleRef] of Object.entries(previousRefs)) {
      if (secretKeySet.has(staleKey)) {
        continue;
      }

      try {
        await this.deleteSecretByRef(staleRef);
      } catch (error) {
        logger.warn(
          `failed to delete stale secret ref '${staleKey}' for connection '${targetId}': ${String(error)}`,
        );
      }
    }

    this.configService.addOrUpdateConnection({
      ...profile,
      id: targetId,
      options: nonSecretOptions,
      secretRefs: Object.keys(nextRefs).length > 0 ? nextRefs : undefined,
    });
    return targetId;
  }

  private async inflateStoredProfile(
    id: string,
    stored: StoredConnectionProfile,
    reason: string,
    requestAuthPrompt = true,
  ): Promise<ConnectionProfile> {
    const options = cloneOptions(stored.options || {});
    const secretKeys = this.getSecretFieldKeys(stored.kind);

    if (!this.useKeychainStore()) {
      return {
        ...stored,
        id,
        options,
      };
    }

    this.ensureKeychainAvailable();
    const refs = stored.secretRefs || {};
    for (const secretKey of secretKeys) {
      const ref = refs[secretKey];
      if (ref) {
        options[secretKey] = await this.readSecretByRef(
          ref,
          reason,
          requestAuthPrompt,
        );
        continue;
      }

      const legacyInlineValue = stored.options[secretKey];
      if (isNonEmptyString(legacyInlineValue)) {
        options[secretKey] = legacyInlineValue;
      }
    }

    return {
      ...stored,
      id,
      options,
    };
  }

  async resolveConnectionForConnect(
    connectionId: string,
  ): Promise<ConnectionProfile> {
    const { profile, found } = this.configService.getConnection(connectionId);
    if (!found) {
      throw createAppError(
        "CONNECT_FAILED",
        `saved connection '${connectionId}' not found`,
      );
    }

    const requireAuthOnConnect = this.shouldRequireAuthOnConnect();

    return this.inflateStoredProfile(
      connectionId,
      profile,
      "authenticate to connect with this database",
      requireAuthOnConnect,
    );
  }

  async resolveProfileForTest(
    profile: ConnectionProfile,
  ): Promise<ConnectionProfile> {
    const connectionId = profile.id?.trim();
    if (!connectionId) {
      return profile;
    }

    const { profile: stored, found } =
      this.configService.getConnection(connectionId);
    if (!found) {
      return profile;
    }

    const options = cloneOptions(profile.options || {});
    const secretKeys = this.getSecretFieldKeys(profile.kind);

    if (!this.useKeychainStore()) {
      for (const secretKey of secretKeys) {
        const incoming = options[secretKey];
        if (incoming === null || isNonEmptyString(incoming)) {
          continue;
        }

        const previousValue = stored.options[secretKey];
        if (isNonEmptyString(previousValue)) {
          options[secretKey] = previousValue;
        }
      }

      return {
        ...profile,
        options,
      };
    }

    this.ensureKeychainAvailable();
    const refs = stored.secretRefs || {};
    for (const secretKey of secretKeys) {
      const incoming = options[secretKey];
      if (incoming === null || isNonEmptyString(incoming)) {
        continue;
      }

      const ref = refs[secretKey];
      if (ref) {
        options[secretKey] = await this.readSecretByRef(
          ref,
          "authenticate to test this database connection",
        );
        continue;
      }

      const legacyInlineValue = stored.options[secretKey];
      if (isNonEmptyString(legacyInlineValue)) {
        options[secretKey] = legacyInlineValue;
      }
    }

    return {
      ...profile,
      options,
    };
  }

  async deleteConnection(connectionId: string): Promise<void> {
    const { profile, found } = this.configService.getConnection(connectionId);
    if (!found) {
      return;
    }

    if (this.useKeychainStore() && this.secretStore.isSupported()) {
      for (const ref of Object.values(profile.secretRefs || {})) {
        try {
          await this.deleteSecretByRef(ref);
        } catch (error) {
          logger.warn(
            `failed to delete keychain secret for connection '${connectionId}': ${String(error)}`,
          );
        }
      }
    }

    this.configService.deleteConnection(connectionId);
  }

  sanitizeConnectedProfile(profile: ConnectionProfile): ConnectionProfile {
    const id = profile.id || "";
    return this.sanitizeProfile(id, profile);
  }
}
