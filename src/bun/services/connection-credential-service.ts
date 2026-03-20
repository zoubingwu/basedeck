import { randomBytes } from "node:crypto";
import { APP_ERROR_CODES, createAppError } from "../../shared/app-errors";
import {
  type ConnectionProfile,
  type EncryptedPayload,
  hasProAccess,
  type StoredConnectionProfile,
} from "../../shared/contracts";
import { AppSecretCryptoService } from "./app-secret-crypto-service";
import { ConfigService } from "./config-service";
import { ConnectorGatewayService } from "./connector-gateway-service";
import { logger } from "./logger-service";
import { SecretStoreError } from "./secret-store";

type ConnectionCredentialServiceOptions = {
  cryptoService?: AppSecretCryptoService;
  platform?: NodeJS.Platform;
  isProLimitsUnlocked?: () => boolean;
};

const SAVED_SECRET_AUTH_REASON =
  "Authenticate to access saved database credentials";
const COMMUNITY_CONNECTION_LIMIT = 2;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isBlankSecretInput(value: unknown): boolean {
  return (
    value === undefined || (typeof value === "string" && value.length === 0)
  );
}

export class ConnectionCredentialService {
  private readonly cryptoService: AppSecretCryptoService;
  private readonly isProLimitsUnlocked: () => boolean;
  private readonly platform: NodeJS.Platform;

  constructor(
    private readonly configService: ConfigService,
    private readonly connectorService: ConnectorGatewayService,
    options: ConnectionCredentialServiceOptions = {},
  ) {
    this.cryptoService = options.cryptoService || new AppSecretCryptoService();
    this.isProLimitsUnlocked = options.isProLimitsUnlocked || (() => false);
    this.platform = options.platform || process.platform;
  }

  private usesExternalSecretStore(): boolean {
    return this.platform === "darwin";
  }

  private ensureCryptoAvailable(): void {
    if (!this.usesExternalSecretStore()) {
      return;
    }
    if (this.cryptoService.isSupported()) {
      return;
    }

    throw createAppError(
      APP_ERROR_CODES.SECRET_STORE_UNAVAILABLE,
      "macOS keychain is unavailable. Build native keychain module first.",
    );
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

  private ensureConnectionId(): string {
    return randomBytes(4).toString("hex");
  }

  private throwSecretStoreError(error: unknown): never {
    if (error instanceof SecretStoreError) {
      throw createAppError(error.code, error.message);
    }

    throw createAppError(APP_ERROR_CODES.SECRET_STORE_INTERNAL, String(error));
  }

  private sanitizeProfile(
    id: string,
    profile: StoredConnectionProfile | ConnectionProfile,
  ): ConnectionProfile {
    const options = { ...(profile.options || {}) };
    const secretKeys = this.getSecretFieldKeys(profile.kind);
    for (const key of secretKeys) {
      options[key] = "";
    }

    return {
      id,
      name: profile.name,
      kind: profile.kind,
      options,
      lastUsed: profile.lastUsed,
    };
  }

  private async authorizeSensitiveAccess(reason: string): Promise<void> {
    try {
      await this.cryptoService.authorize(reason);
    } catch (error) {
      this.throwSecretStoreError(error);
    }
  }

  private async encryptSecretValue(value: string): Promise<EncryptedPayload> {
    try {
      return await this.cryptoService.encryptText(value);
    } catch (error) {
      this.throwSecretStoreError(error);
    }
  }

  private async decryptSecretValue(
    encrypted: EncryptedPayload,
  ): Promise<string> {
    try {
      return await this.cryptoService.decryptText(encrypted);
    } catch (error) {
      this.throwSecretStoreError(error);
    }
  }

  private hasStoredSecretValue(
    stored: StoredConnectionProfile,
    secretKey: string,
  ): boolean {
    return Boolean(stored.encryptedOptions?.[secretKey]);
  }

  private async maybeAuthorizeStoredSecrets(
    stored: StoredConnectionProfile,
    secretKeys: string[],
    reason: string,
  ): Promise<void> {
    if (
      !secretKeys.some((secretKey) =>
        this.hasStoredSecretValue(stored, secretKey),
      )
    ) {
      return;
    }

    await this.authorizeSensitiveAccess(reason);
  }

  private async readStoredSecretValue(
    stored: StoredConnectionProfile,
    secretKey: string,
  ): Promise<string | null> {
    const encrypted = stored.encryptedOptions?.[secretKey];
    if (encrypted) {
      return this.decryptSecretValue(encrypted);
    }
    return null;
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
    const isEditing = Boolean(profile.id?.trim());
    const licenseState = this.configService.getLicenseState();
    const proAccess = hasProAccess({
      tier: licenseState.tier,
      devUnlockedPro: this.isProLimitsUnlocked(),
    });

    if (!isEditing && !proAccess) {
      const savedCount = Object.keys(
        this.configService.getAllConnections(),
      ).length;
      if (savedCount >= COMMUNITY_CONNECTION_LIMIT) {
        throw createAppError(
          APP_ERROR_CODES.COMMUNITY_CONNECTION_LIMIT_REACHED,
          "Community includes up to 2 saved connections. Activate Pro for unlimited saved connections and open tabs.",
        );
      }
    }

    const previousProfile = this.configService.getConnection(targetId);
    const incomingOptions = { ...(profile.options || {}) };
    const secretKeys = this.getSecretFieldKeys(profile.kind);
    const secretKeySet = new Set(secretKeys);
    const nonSecretOptions: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(incomingOptions)) {
      if (!secretKeySet.has(key)) {
        nonSecretOptions[key] = value;
      }
    }

    if (!this.usesExternalSecretStore()) {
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

        if (isBlankSecretInput(incoming) && isNonEmptyString(previousValue)) {
          nextOptions[secretKey] = previousValue;
        }
      }

      this.configService.addOrUpdateConnection({
        ...profile,
        id: targetId,
        options: nextOptions,
        encryptedOptions: undefined,
      });
      return targetId;
    }

    this.ensureCryptoAvailable();
    const nextEncryptedOptions: Record<string, EncryptedPayload> = {};

    for (const secretKey of secretKeys) {
      const incoming = incomingOptions[secretKey];
      if (incoming === null) {
        continue;
      }

      if (isNonEmptyString(incoming)) {
        nextEncryptedOptions[secretKey] =
          await this.encryptSecretValue(incoming);
        continue;
      }

      if (!isBlankSecretInput(incoming) || !previousProfile) {
        continue;
      }

      const previousEncrypted = previousProfile.encryptedOptions?.[secretKey];
      if (previousEncrypted) {
        nextEncryptedOptions[secretKey] = previousEncrypted;
        continue;
      }
    }

    this.configService.addOrUpdateConnection({
      ...profile,
      id: targetId,
      options: nonSecretOptions,
      encryptedOptions:
        Object.keys(nextEncryptedOptions).length > 0
          ? nextEncryptedOptions
          : undefined,
    });
    return targetId;
  }

  private async inflateStoredProfile(
    id: string,
    stored: StoredConnectionProfile,
  ): Promise<ConnectionProfile> {
    const options = { ...(stored.options || {}) };
    const secretKeys = this.getSecretFieldKeys(stored.kind);

    if (!this.usesExternalSecretStore()) {
      return {
        id,
        name: stored.name,
        kind: stored.kind,
        options,
        lastUsed: stored.lastUsed,
      };
    }

    this.ensureCryptoAvailable();
    await this.maybeAuthorizeStoredSecrets(
      stored,
      secretKeys,
      SAVED_SECRET_AUTH_REASON,
    );

    for (const secretKey of secretKeys) {
      const resolved = await this.readStoredSecretValue(stored, secretKey);
      if (resolved !== null) {
        options[secretKey] = resolved;
      }
    }

    return {
      id,
      name: stored.name,
      kind: stored.kind,
      options,
      lastUsed: stored.lastUsed,
    };
  }

  async resolveConnectionForConnect(
    connectionId: string,
  ): Promise<ConnectionProfile> {
    const profile = this.configService.getConnection(connectionId);
    if (!profile) {
      throw createAppError(
        APP_ERROR_CODES.CONNECT_FAILED,
        `saved connection '${connectionId}' not found`,
      );
    }

    return this.inflateStoredProfile(connectionId, profile);
  }

  async resolveProfileForTest(
    profile: ConnectionProfile,
  ): Promise<ConnectionProfile> {
    const connectionId = profile.id?.trim();
    if (!connectionId) {
      return profile;
    }

    const stored = this.configService.getConnection(connectionId);
    if (!stored) {
      return profile;
    }

    const options = { ...(profile.options || {}) };
    const secretKeys = this.getSecretFieldKeys(profile.kind);

    if (!this.usesExternalSecretStore()) {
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

    this.ensureCryptoAvailable();
    const missingStoredSecretKeys = secretKeys.filter((secretKey) => {
      const incoming = options[secretKey];
      return incoming !== null && !isNonEmptyString(incoming);
    });

    await this.maybeAuthorizeStoredSecrets(
      stored,
      missingStoredSecretKeys,
      SAVED_SECRET_AUTH_REASON,
    );

    for (const secretKey of missingStoredSecretKeys) {
      const resolved = await this.readStoredSecretValue(stored, secretKey);
      if (resolved !== null) {
        options[secretKey] = resolved;
      }
    }

    return {
      ...profile,
      options,
    };
  }

  async deleteConnection(connectionId: string): Promise<void> {
    const profile = this.configService.getConnection(connectionId);
    if (!profile) {
      return;
    }

    this.configService.deleteConnection(connectionId);
  }

  sanitizeConnectedProfile(profile: ConnectionProfile): ConnectionProfile {
    return this.sanitizeProfile(profile.id || "", profile);
  }
}
