import { readFileSync } from "node:fs";
import { BrowserView, Utils } from "electrobun/bun";
import {
  APP_ERROR_CODES,
  type AppError,
  type AppErrorCode,
  createAppError,
  isAppError,
} from "../shared/app-errors";
import {
  APP_EVENTS,
  agentSettingsSchema,
  type ConnectionProfile,
  cancelAgentRunSchema,
  connectionProfileSchema,
  type DesktopLicenseState,
  executeSQLSchema,
  extractMetadataSchema,
  getEntitySchemaSchema,
  getLatestAgentConversationSnapshotSchema,
  listExplorerNodesSchema,
  pickBigQueryCredentialFileSchema,
  pickPrivateKeyFileSchema,
  pickSQLiteFileSchema,
  previewAgentSQLApprovalSchema,
  readEntitySchema,
  resolveAgentSQLApprovalSchema,
  savedQueryIdSchema,
  saveSavedQuerySchema,
  startAgentRunSchema,
  telemetrySettingsSchema,
  themeSettingsSchema,
  windowSettingsSchema,
} from "../shared/contracts";
import type { AppRPCSchema } from "../shared/rpc-schema";
import { events } from "./events";
import { AgentHistoryService } from "./services/agent-history-service";
import { AgentMCPService } from "./services/agent-mcp-service";
import { getAgentProviderAvailability } from "./services/agent-provider-availability-service";
import { AgentService } from "./services/agent-service";
import { AppSecretCryptoService } from "./services/app-secret-crypto-service";
import { ConfigService } from "./services/config-service";
import { ConnectionCredentialService } from "./services/connection-credential-service";
import { ConnectionRuntimeService } from "./services/connection-runtime-service";
import { ConnectorGatewayService } from "./services/connector-gateway-service";
import { DesktopLicenseService } from "./services/desktop-license-service";
import { DevFlagsService } from "./services/dev-flags-service";
import { logger } from "./services/logger-service";
import { MetadataService } from "./services/metadata-service";
import { PreparedUpdateStateService } from "./services/prepared-update-state-service";
import { SavedQueryService } from "./services/saved-query-service";
import { SchemaContextCacheService } from "./services/schema-context-cache-service";
import { SchemaRefreshService } from "./services/schema-refresh-service";
import { SessionService } from "./services/session-service";
import { SQLPreflightService } from "./services/sql-preflight-service";
import { applyExecutedSQLWriteEffects } from "./services/sql-write-effects";
import { TelemetryService } from "./services/telemetry-service";
import { UpdaterService } from "./services/updater-service";
import { normalizeImportedServiceAccountJson } from "./utils/bigquery-support";

export const configService = new ConfigService();
export const telemetryService = new TelemetryService(configService, {
  logger,
});
export const connectorService = new ConnectorGatewayService();
export const secretCryptoService = new AppSecretCryptoService();
export const devFlagsService = new DevFlagsService();
export const credentialService = new ConnectionCredentialService(
  configService,
  connectorService,
  {
    cryptoService: secretCryptoService,
  },
);
export const connectionRuntimeService = new ConnectionRuntimeService(
  credentialService,
);
export const metadataService = new MetadataService(
  configService,
  connectorService,
);
export const desktopLicenseService = new DesktopLicenseService(configService);
export const schemaContextCacheService = new SchemaContextCacheService({
  cryptoService: secretCryptoService,
});
export const sessionService = new SessionService();
export const sqlPreflightService = new SQLPreflightService(connectorService);
export const schemaRefreshService = new SchemaRefreshService(
  metadataService,
  schemaContextCacheService,
);
export const agentMCPService = new AgentMCPService(
  events,
  connectorService,
  metadataService,
  schemaContextCacheService,
  schemaRefreshService,
  sqlPreflightService,
);
export const agentHistoryService = new AgentHistoryService();
export const preparedUpdateStateService = new PreparedUpdateStateService();
export const savedQueryService = new SavedQueryService();
export const agentService = new AgentService(
  events,
  agentMCPService,
  sessionService,
  connectorService,
  configService,
  schemaContextCacheService,
);
export const updaterService = new UpdaterService(
  events,
  preparedUpdateStateService,
);
updaterService.initializeStatusForwarding();

export function toEffectiveLicenseState(
  state: DesktopLicenseState = desktopLicenseService.getState(),
): DesktopLicenseState {
  return {
    ...state,
    devBypassesLicenseChecks:
      state.devBypassesLicenseChecks ||
      devFlagsService.isLicenseCheckBypassed(),
  };
}

export type WindowController = {
  isMaximised: () => boolean;
  maximise: () => void;
  unmaximise: () => void;
  readClipboardText: () => string;
  pickSQLiteFile: (currentPath: string) => Promise<string>;
  pickPrivateKeyFile: (currentPath: string) => Promise<string>;
  pickBigQueryCredentialFile: (currentPath: string) => Promise<
    | {
        fileName: string;
        path: string;
      }
    | ""
  >;
};

function toRpcError(
  error: unknown,
  fallbackCode: AppErrorCode = APP_ERROR_CODES.INTERNAL_ERROR,
): AppError {
  if (isAppError(error)) {
    return error;
  }

  if (error instanceof Error) {
    return createAppError(fallbackCode, error.message);
  }

  return createAppError(fallbackCode, String(error));
}

function asRecord(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object") {
    throw new Error("request payload must be an object");
  }

  return payload as Record<string, unknown>;
}

function assertActiveConnection(): {
  connectionId: string;
  profile: ConnectionProfile;
} {
  const { id, profile } = sessionService.ensureActiveConnection();
  return {
    connectionId: id,
    profile,
  };
}

async function getVersionForConnection(
  profile: ConnectionProfile,
): Promise<string> {
  return connectorService.getVersion(profile);
}

async function attachVersion(
  connectionId: string,
  metadata: Awaited<ReturnType<typeof metadataService.getMetadata>>,
): Promise<void> {
  if (sessionService.getActiveConnectionId() !== connectionId) {
    return;
  }

  const activeConnection = sessionService.getActiveConnection();
  if (!activeConnection) {
    return;
  }

  try {
    metadata.version = await getVersionForConnection(activeConnection);
  } catch (error) {
    logger.warn(`failed to get database version: ${String(error)}`);
  }
}

function requireConnectionId(inputConnectionId?: string): string {
  if (inputConnectionId && inputConnectionId.trim()) {
    return inputConnectionId;
  }

  const activeId = sessionService.getActiveConnectionId();
  if (activeId) {
    return activeId;
  }

  throw createAppError(
    APP_ERROR_CODES.CONNECTION_ID_REQUIRED,
    "connection ID is required",
  );
}

export async function disconnectCurrentSession(): Promise<void> {
  agentService.cancelAllRuns("app.shutdown");
  const activeState = sessionService.getActiveState();
  sessionService.clearActiveConnection();
  try {
    await activeState?.tunnelHandle?.close();
  } catch (error) {
    logger.warn(
      `failed to close SSH tunnel during disconnect: ${String(error)}`,
    );
  }
  await events.emit(APP_EVENTS.connectionDisconnected, null);
}

export function createBunRPC(windowController: WindowController) {
  return BrowserView.defineRPC<AppRPCSchema>({
    handlers: {
      requests: {
        async testConnection(payload: unknown): Promise<boolean> {
          try {
            const input = asRecord(payload);
            const rawProfile = connectionProfileSchema.parse(input.profile);
            const resolved =
              await connectionRuntimeService.resolveProfileForTest(rawProfile);
            try {
              return await connectorService.testConnection(
                resolved.runtimeProfile,
              );
            } finally {
              await resolved.tunnelHandle?.close();
            }
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.TEST_CONNECTION_FAILED);
          }
        },

        async connectUsingSaved(payload: unknown): Promise<ConnectionProfile> {
          try {
            const input = asRecord(payload);
            const connectionId = input.connectionId;
            if (typeof connectionId !== "string" || !connectionId.trim()) {
              throw new Error("connection ID cannot be empty");
            }

            const resolved =
              await connectionRuntimeService.resolveSavedConnectionForConnect(
                connectionId,
                {
                  onTunnelDidClose: (error) => {
                    if (
                      sessionService.getActiveConnectionId() !== connectionId
                    ) {
                      return;
                    }

                    if (error) {
                      logger.warn(
                        `active SSH tunnel closed for '${connectionId}': ${error.message}`,
                      );
                    }
                    void disconnectCurrentSession();
                  },
                },
              );

            let connected = false;
            try {
              await connectorService.testConnection(resolved.runtimeProfile);
              sessionService.setActiveConnection({
                connectionId,
                displayProfile: resolved.displayProfile,
                runtimeProfile: resolved.runtimeProfile,
                tunnelHandle: resolved.tunnelHandle,
              });
              connected = true;
            } finally {
              if (!connected) {
                await resolved.tunnelHandle?.close();
              }
            }

            configService.recordConnectionUsage(connectionId);

            void metadataService
              .ensureMetadata(connectionId, {
                force: true,
                profileOverride: resolved.runtimeProfile,
                reason: "manual_force",
              })
              .then(async (metadata) => {
                const seeded =
                  await schemaContextCacheService.ensureSeededFromMetadata(
                    connectionId,
                    metadata,
                  );
                if (seeded) {
                  await schemaContextCacheService.flushNow();
                }
              })
              .catch((metadataError) => {
                logger.warn(
                  `background metadata warmup failed: ${
                    metadataError instanceof Error
                      ? metadataError.message
                      : String(metadataError)
                  }`,
                );
              });

            const activeProfile = sessionService.getActiveDisplayConnection();
            if (!activeProfile) {
              throw new Error("active connection is empty after connect");
            }

            return activeProfile;
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.CONNECT_FAILED);
          }
        },

        async disconnect(_payload: unknown): Promise<void> {
          await disconnectCurrentSession();
        },

        async getActiveConnection(
          _payload: unknown,
        ): Promise<ConnectionProfile | null> {
          const profile = sessionService.getActiveDisplayConnection();
          if (!profile) {
            return null;
          }

          return profile;
        },

        async listSavedConnections(
          _payload: unknown,
        ): Promise<Record<string, ConnectionProfile>> {
          return credentialService.getSavedConnectionsForUI();
        },

        async saveConnection(payload: unknown): Promise<string> {
          try {
            const input = asRecord(payload);
            const profile = connectionProfileSchema.parse(input.profile);
            return await credentialService.saveConnection(profile);
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.SAVE_CONNECTION_FAILED);
          }
        },

        async deleteSavedConnection(payload: unknown): Promise<void> {
          try {
            const input = asRecord(payload);
            const connectionId = input.connectionId;
            if (typeof connectionId !== "string" || !connectionId.trim()) {
              throw new Error("connection ID cannot be empty");
            }

            await credentialService.deleteConnection(connectionId);
            metadataService.deleteConnectionMetadata(connectionId);
            await schemaContextCacheService.deleteConnectionCache(connectionId);

            if (sessionService.getActiveConnectionId() === connectionId) {
              await disconnectCurrentSession();
            }
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.DELETE_CONNECTION_FAILED);
          }
        },

        async executeSQL(payload: unknown) {
          try {
            const input = executeSQLSchema.parse(payload);
            const { connectionId, profile } = assertActiveConnection();
            const result = await connectorService.executeSQL(
              profile,
              input.query,
              {
                namespace: input.namespace,
              },
            );

            await applyExecutedSQLWriteEffects({
              connectionId,
              profileOverride: profile,
              query: input.query,
              metadataService,
              schemaContextCacheService,
              schemaRefreshService,
            });

            return result;
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.EXECUTE_SQL_FAILED);
          }
        },

        async getVersion(_payload: unknown): Promise<string> {
          try {
            const { profile } = assertActiveConnection();
            return await getVersionForConnection(profile);
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.GET_VERSION_FAILED);
          }
        },

        async getConnectionCapabilities(_payload: unknown) {
          try {
            const { profile } = assertActiveConnection();
            return connectorService.getConnectionCapabilities(profile);
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.GET_CAPABILITIES_FAILED);
          }
        },

        async listConnectors(_payload: unknown) {
          try {
            return connectorService.listConnectors();
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.LIST_CONNECTORS_FAILED);
          }
        },

        async listExplorerNodes(payload: unknown) {
          try {
            const input = listExplorerNodesSchema.parse(payload || {});
            const { profile } = assertActiveConnection();
            return await connectorService.listExplorerNodes(
              profile,
              input.parentNodeId ?? null,
            );
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.LIST_EXPLORER_NODES_FAILED);
          }
        },

        async readEntity(payload: unknown) {
          try {
            const input = readEntitySchema.parse(payload);
            const { profile } = assertActiveConnection();
            return await connectorService.readEntity(profile, input);
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.READ_ENTITY_FAILED);
          }
        },

        async listSavedQueries(_payload: unknown) {
          try {
            const { connectionId } = assertActiveConnection();
            return await savedQueryService.list(connectionId);
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.LIST_SAVED_QUERIES_FAILED);
          }
        },

        async readSavedQuery(payload: unknown) {
          try {
            const input = savedQueryIdSchema.parse(payload);
            const { connectionId } = assertActiveConnection();
            return await savedQueryService.read(
              connectionId,
              input.savedQueryId,
            );
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.READ_SAVED_QUERY_FAILED);
          }
        },

        async saveSavedQuery(payload: unknown) {
          try {
            const input = saveSavedQuerySchema.parse(payload);
            const { connectionId } = assertActiveConnection();
            return await savedQueryService.save(connectionId, input);
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.SAVE_SAVED_QUERY_FAILED);
          }
        },

        async deleteSavedQuery(payload: unknown) {
          try {
            const input = savedQueryIdSchema.parse(payload);
            const { connectionId } = assertActiveConnection();
            await savedQueryService.delete(connectionId, input.savedQueryId);
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.DELETE_SAVED_QUERY_FAILED);
          }
        },

        async getEntitySchema(payload: unknown) {
          try {
            const input = getEntitySchemaSchema.parse(payload);
            const { profile } = assertActiveConnection();
            return await connectorService.getEntitySchema(
              profile,
              input.entity,
            );
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.GET_ENTITY_SCHEMA_FAILED);
          }
        },

        async getThemeSettings(_payload: unknown) {
          return configService.getThemeSettings();
        },

        async saveThemeSettings(payload: unknown): Promise<void> {
          try {
            const input = asRecord(payload);
            const settings = themeSettingsSchema.parse(input.settings);
            configService.saveThemeSettings(settings);
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.SAVE_THEME_SETTINGS_FAILED);
          }
        },

        async getWindowSettings(_payload: unknown) {
          return configService.getWindowSettings();
        },

        async saveWindowSettings(payload: unknown): Promise<void> {
          try {
            const input = asRecord(payload);
            const settings = windowSettingsSchema.parse(input.settings);
            configService.saveWindowSettings(settings);
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.SAVE_WINDOW_SETTINGS_FAILED,
            );
          }
        },

        async getAgentSettings(_payload: unknown) {
          return configService.getAgentSettings();
        },

        async getAgentProviderAvailability(_payload: unknown) {
          return getAgentProviderAvailability();
        },

        async saveAgentSettings(payload: unknown): Promise<void> {
          try {
            const input = asRecord(payload);
            const settings = agentSettingsSchema.parse(input.settings);
            configService.saveAgentSettings(settings);
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.SAVE_AGENT_SETTINGS_FAILED);
          }
        },

        async getTelemetrySettings(_payload: unknown) {
          try {
            return telemetryService.getSettings();
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.GET_TELEMETRY_SETTINGS_FAILED,
            );
          }
        },

        async saveTelemetrySettings(payload: unknown) {
          try {
            const input = asRecord(payload);
            const settings = telemetrySettingsSchema.parse(input.settings);
            return telemetryService.setEnabled(settings.enabled);
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.SAVE_TELEMETRY_SETTINGS_FAILED,
            );
          }
        },

        async resetTelemetryInstallationId(_payload: unknown) {
          try {
            return telemetryService.resetInstallationId();
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.RESET_TELEMETRY_INSTALLATION_ID_FAILED,
            );
          }
        },

        async getLicenseState(_payload: unknown) {
          try {
            return toEffectiveLicenseState();
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.GET_LICENSE_STATE_FAILED);
          }
        },

        async activateDesktopLicense(payload: unknown) {
          try {
            const input = asRecord(payload);
            const licenseKey = input.licenseKey;
            if (typeof licenseKey !== "string" || !licenseKey.trim()) {
              throw new Error("license key cannot be empty");
            }

            let currentVersion: string | null = null;
            try {
              const localInfo = await updaterService.getLocalInfo();
              currentVersion = localInfo.version || null;
            } catch {
              currentVersion = null;
            }

            return toEffectiveLicenseState(
              await desktopLicenseService.activateLicense({
                licenseKey,
                currentVersion,
              }),
            );
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.ACTIVATE_LICENSE_FAILED);
          }
        },

        async validateDesktopLicense(_payload: unknown) {
          try {
            let currentVersion: string | null = null;
            try {
              const localInfo = await updaterService.getLocalInfo();
              currentVersion = localInfo.version || null;
            } catch {
              currentVersion = null;
            }

            return toEffectiveLicenseState(
              await desktopLicenseService.validateSavedLicense({
                currentVersion,
              }),
            );
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.VALIDATE_LICENSE_FAILED);
          }
        },

        async deactivateDesktopLicense(_payload: unknown) {
          try {
            return toEffectiveLicenseState(
              await desktopLicenseService.deactivateSavedLicense(),
            );
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.DEACTIVATE_LICENSE_FAILED);
          }
        },

        async getAppUpdateLocalInfo(_payload: unknown) {
          try {
            return await updaterService.getLocalInfo();
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.GET_APP_UPDATE_LOCAL_INFO_FAILED,
            );
          }
        },

        async checkForAppUpdate(_payload: unknown) {
          try {
            return await updaterService.checkForUpdate();
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.CHECK_APP_UPDATE_FAILED);
          }
        },

        async downloadAppUpdate(_payload: unknown) {
          try {
            return await updaterService.downloadUpdate();
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.DOWNLOAD_APP_UPDATE_FAILED);
          }
        },

        async applyAppUpdate(_payload: unknown): Promise<void> {
          try {
            await updaterService.applyUpdate();
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.APPLY_APP_UPDATE_FAILED);
          }
        },

        async getAppUpdateStatusHistory(_payload: unknown) {
          try {
            return updaterService.getStatusHistory();
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.GET_APP_UPDATE_STATUS_HISTORY_FAILED,
            );
          }
        },

        async getConnectionMetadata(_payload: unknown) {
          try {
            const { connectionId } = assertActiveConnection();
            return await metadataService.ensureMetadata(connectionId, {
              profileOverride:
                sessionService.getActiveConnection() || undefined,
            });
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.GET_METADATA_FAILED);
          }
        },

        async extractConnectionMetadata(payload: unknown) {
          try {
            const input = extractMetadataSchema.parse(payload || {});
            const connectionId = requireConnectionId(input.connectionId);

            let metadata;
            let temporaryTunnel = null;
            try {
              if (input.force) {
                const activeConnection = sessionService.getActiveConnection();
                const activeConnectionId =
                  sessionService.getActiveConnectionId();
                const resolved =
                  activeConnection && activeConnectionId === connectionId
                    ? null
                    : await connectionRuntimeService.resolveSavedConnectionForOperation(
                        connectionId,
                      );
                temporaryTunnel = resolved?.tunnelHandle || null;
                const extractionProfile =
                  activeConnection && activeConnectionId === connectionId
                    ? activeConnection
                    : resolved?.runtimeProfile;

                metadata = await metadataService.ensureMetadata(connectionId, {
                  force: true,
                  reason: "manual_force",
                  profileOverride: extractionProfile,
                  scopeNodeId: input.scopeNodeId || "",
                });
              } else {
                const activeConnection = sessionService.getActiveConnection();
                const activeConnectionId =
                  sessionService.getActiveConnectionId();
                const resolved =
                  activeConnection && activeConnectionId === connectionId
                    ? null
                    : await connectionRuntimeService.resolveSavedConnectionForOperation(
                        connectionId,
                      );
                temporaryTunnel = resolved?.tunnelHandle || null;
                metadata = await metadataService.ensureMetadata(connectionId, {
                  scopeNodeId: input.scopeNodeId || "",
                  profileOverride:
                    activeConnection && activeConnectionId === connectionId
                      ? activeConnection
                      : resolved?.runtimeProfile,
                });
              }

              await attachVersion(connectionId, metadata);
              return metadata;
            } finally {
              await temporaryTunnel?.close();
            }
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.EXTRACT_METADATA_FAILED);
          }
        },

        async startAgentRun(payload: unknown): Promise<{ runId: string }> {
          try {
            const input = startAgentRunSchema.parse(payload);
            const activeConnectionId = sessionService.getActiveConnectionId();
            if (
              activeConnectionId &&
              !(await schemaContextCacheService.hasEntityContext(
                activeConnectionId,
              ))
            ) {
              const metadata = await metadataService.ensureMetadata(
                activeConnectionId,
                {
                  profileOverride:
                    sessionService.getActiveConnection() || undefined,
                },
              );
              const seeded =
                await schemaContextCacheService.ensureSeededFromMetadata(
                  activeConnectionId,
                  metadata,
                );
              if (seeded) {
                await schemaContextCacheService.flushNow();
              }
            }
            const runId = await agentService.startRun(
              input.prompt,
              input.activeEntity,
              input.conversation,
              input.uiContext,
            );
            return { runId };
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.START_AGENT_RUN_FAILED);
          }
        },

        async getLatestAgentConversationSnapshot(payload: unknown) {
          try {
            const input =
              getLatestAgentConversationSnapshotSchema.parse(payload);
            const activeConnectionId = sessionService.getActiveConnectionId();
            if (
              !activeConnectionId ||
              activeConnectionId !== input.connectionId
            ) {
              return null;
            }
            return agentHistoryService.getLatestConversationSnapshot(
              input.provider,
              sessionService.getActiveDisplayConnection(),
            );
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.GET_LATEST_AGENT_CONVERSATION_SNAPSHOT_FAILED,
            );
          }
        },

        async cancelAgentRun(payload: unknown): Promise<void> {
          try {
            const input = cancelAgentRunSchema.parse(payload);
            const cancelled = agentService.cancelRun(
              input.runId,
              "rpc.cancelRun",
            );
            if (!cancelled) {
              throw new Error(`agent run '${input.runId}' not found`);
            }
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.CANCEL_AGENT_RUN_FAILED);
          }
        },

        async resolveAgentSQLApproval(payload: unknown): Promise<void> {
          try {
            const input = resolveAgentSQLApprovalSchema.parse(payload);
            await agentService.resolveSQLApproval(input);
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.RESOLVE_AGENT_SQL_APPROVAL_FAILED,
            );
          }
        },

        async previewAgentSQLApproval(payload: unknown) {
          try {
            const input = previewAgentSQLApprovalSchema.parse(payload);
            return await agentService.previewSQLApproval(input);
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.RESOLVE_AGENT_SQL_APPROVAL_FAILED,
            );
          }
        },

        async windowIsMaximised(_payload: unknown): Promise<boolean> {
          return windowController.isMaximised();
        },

        async windowMaximise(_payload: unknown): Promise<void> {
          windowController.maximise();
        },

        async windowUnmaximise(_payload: unknown): Promise<void> {
          windowController.unmaximise();
        },

        async windowGetRuntimePlatform(
          _payload: unknown,
        ): Promise<"darwin" | "win32" | "linux"> {
          if (process.platform === "darwin") {
            return "darwin";
          }

          if (process.platform === "win32") {
            return "win32";
          }

          return "linux";
        },

        async clipboardGetText(_payload: unknown): Promise<string> {
          return windowController.readClipboardText();
        },

        async pickSQLiteFile(payload: unknown): Promise<string> {
          try {
            const input = pickSQLiteFileSchema.parse(payload || {});
            return await windowController.pickSQLiteFile(input.currentPath);
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.PICK_SQLITE_FILE_FAILED);
          }
        },

        async pickPrivateKeyFile(payload: unknown): Promise<string> {
          try {
            const input = pickPrivateKeyFileSchema.parse(payload || {});
            return await windowController.pickPrivateKeyFile(input.currentPath);
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.PICK_PRIVATE_KEY_FILE_FAILED,
            );
          }
        },

        async pickBigQueryCredentialFile(
          payload: unknown,
        ): Promise<{ content: string; fileName: string } | ""> {
          const input = pickBigQueryCredentialFileSchema.parse(payload || {});

          let selectedFile:
            | {
                fileName: string;
                path: string;
              }
            | "" = "";
          try {
            selectedFile = await windowController.pickBigQueryCredentialFile(
              input.currentPath,
            );
          } catch (error) {
            throw toRpcError(
              error,
              APP_ERROR_CODES.PICK_BIGQUERY_CREDENTIAL_FILE_FAILED,
            );
          }

          if (!selectedFile) {
            return "";
          }

          const raw = readFileSync(selectedFile.path, "utf8");
          return {
            content: normalizeImportedServiceAccountJson(raw),
            fileName: selectedFile.fileName,
          };
        },

        async openExternalUrl(payload: unknown): Promise<boolean> {
          try {
            const input = asRecord(payload);
            const url = input.url;
            if (typeof url !== "string" || !url.trim()) {
              throw new Error("url cannot be empty");
            }

            return Utils.openExternal(url.trim());
          } catch (error) {
            throw toRpcError(error, APP_ERROR_CODES.OPEN_EXTERNAL_URL_FAILED);
          }
        },
      },
      messages: {},
    },
  });
}
