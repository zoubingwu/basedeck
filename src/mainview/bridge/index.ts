import { APP_ERROR_CODES } from "@shared/app-errors";
import {
  type AgentConversationSnapshot,
  type AgentProviderAvailability,
  type AgentSettings,
  type AgentSQLApprovalPreviewInput,
  type AgentSQLApprovalResolveInput,
  APP_EVENTS,
  type AppEventName,
  type AppEventPayloadMap,
  type AppRpcError,
  type CancelAgentRunInput,
  type ConnectionProfile,
  type DataEntityRef,
  type DesktopLicenseState,
  type ExecuteSQLInput,
  type ExtractMetadataInput,
  type ReadEntityInput,
  type SavedQueryDetail,
  type SavedQuerySummary,
  type SaveSavedQueryInput,
  type StartAgentRunInput,
  type StartAgentRunOutput,
  type TelemetrySettings,
  type ThemeSettings,
  type WindowSettings,
} from "@shared/contracts";
import type { AppRPCSchema } from "@shared/rpc-schema";
import { Electroview } from "electrobun/view";

export { APP_EVENTS };
export type * from "@shared/contracts";

const CONNECTION_METHODS = new Set(["connectUsingSaved", "testConnection"]);

function isTimeoutError(message: string): boolean {
  return (
    message.includes("rpc timeout") ||
    message.includes("timed out") ||
    message.includes("timeout")
  );
}

function toFriendlyErrorByCode(code: string): string | null {
  switch (code) {
    case APP_ERROR_CODES.SECRET_AUTH_CANCELLED:
      return "Authentication was cancelled. Please authenticate to continue.";
    case APP_ERROR_CODES.SECRET_NOT_FOUND:
      return "Saved secret was not found in secure storage. Re-enter credentials and save again.";
    case APP_ERROR_CODES.SECRET_STORE_UNAVAILABLE:
      return "Secure storage is unavailable in the current environment. Ensure the native credential module is built and run inside the desktop app.";
    case APP_ERROR_CODES.SECRET_STORE_INTERNAL:
      return "Failed to access secure storage due to an internal error.";
    case APP_ERROR_CODES.COMMUNITY_CONNECTION_LIMIT_REACHED:
      return "Saved connections are no longer limited in the beta.";
    case APP_ERROR_CODES.CONNECTION_NAME_REQUIRED:
      return "Connection name cannot be empty.";
    case APP_ERROR_CODES.CONNECTION_NAME_ALREADY_EXISTS:
      return "A saved connection with this name already exists. Please use a different name.";
    case APP_ERROR_CODES.CONNECTION_ID_REQUIRED:
      return "Connection ID is required.";
    case APP_ERROR_CODES.ACTIVE_CONNECTION_REQUIRED:
      return "No active database connection. Please connect first.";
    case APP_ERROR_CODES.CONNECTOR_NOT_REGISTERED:
      return "The selected connector is not available.";
    case APP_ERROR_CODES.CONNECTOR_SQL_NOT_SUPPORTED:
      return "This connector does not support SQL execution.";
    case APP_ERROR_CODES.SAVED_QUERY_NOT_FOUND:
      return "Saved SQL was not found. Refresh the Saved list and try again.";
    case APP_ERROR_CODES.LICENSE_NOT_ACTIVATED:
      return "Enter your supporter key to activate this device.";
    case APP_ERROR_CODES.LICENSE_INVALID:
    case APP_ERROR_CODES.LICENSE_NOT_FOUND:
      return "That license key is invalid. Check it and try again.";
    case APP_ERROR_CODES.LICENSE_BLOCKED:
      return "This supporter key is not active. Check its status or contact support.";
    case APP_ERROR_CODES.LICENSE_DEVICE_NOT_ACTIVATED:
      return "This device does not have an active supporter activation to deactivate.";
    case APP_ERROR_CODES.LICENSE_NETWORK_ERROR:
      return "Cannot reach the license server. Check your network and try again.";
    case APP_ERROR_CODES.LICENSE_BAD_RESPONSE:
      return "License server returned an invalid response. Please try again later.";
    case APP_ERROR_CODES.LICENSE_DOWNLOAD_URL_MISSING:
      return "No installer download is available for this release.";
    case APP_ERROR_CODES.LICENSE_DOWNLOAD_OPEN_FAILED:
      return "Could not open the installer download link. Copy the URL and open it manually.";
    case APP_ERROR_CODES.LICENSE_ACTIVATION_REQUEST_FAILED:
      return "Could not activate the supporter key. Check it and try again.";
    case APP_ERROR_CODES.LICENSE_DEACTIVATION_REQUEST_FAILED:
    case APP_ERROR_CODES.DEACTIVATE_LICENSE_FAILED:
      return "Could not deactivate this device right now. Please try again in a moment.";
    case APP_ERROR_CODES.LICENSE_VALIDATION_REQUEST_FAILED:
      return "Could not refresh supporter status. Please try again in a moment.";
    case APP_ERROR_CODES.LICENSE_UPDATE_CHECK_REQUEST_FAILED:
      return "Update check failed. Please try again later.";
    case APP_ERROR_CODES.LICENSE_DOWNLOAD_AUTHORIZE_REQUEST_FAILED:
      return "Could not authorize installer download. Please try again later.";
    case APP_ERROR_CODES.METADATA_CONNECTION_NOT_FOUND:
      return "Connection was not found. Please reconnect or select a valid saved connection.";
    case APP_ERROR_CODES.METADATA_NOT_FOUND_IN_MEMORY:
      return "Metadata is not loaded yet. Please refresh metadata and try again.";
    case APP_ERROR_CODES.SSH_AUTH_FAILED:
      return "SSH authentication failed. Check the SSH user, password, or key settings.";
    case APP_ERROR_CODES.SSH_BASTION_UNREACHABLE:
      return "Cannot reach the SSH server. Check the SSH host, port, and network.";
    case APP_ERROR_CODES.SSH_CONFIG_INVALID:
      return "SSH configuration is invalid. Check the Over SSH settings or ~/.ssh/config.";
    case APP_ERROR_CODES.SSH_HOST_KEY_VERIFICATION_FAILED:
      return "SSH host key verification failed. Check ~/.ssh/known_hosts or the selected SSH host alias.";
    case APP_ERROR_CODES.SSH_PRIVATE_KEY_INVALID:
      return "The SSH private key is invalid or the passphrase is incorrect.";
    case APP_ERROR_CODES.SSH_TUNNEL_CLOSED:
      return "The SSH tunnel closed unexpectedly. Reconnect and try again.";
    case APP_ERROR_CODES.SSH_TUNNEL_FAILED:
      return "Could not establish the SSH tunnel.";
    case APP_ERROR_CODES.PICK_PRIVATE_KEY_FILE_FAILED:
      return "Unable to choose the private key file.";
    case APP_ERROR_CODES.PICK_BIGQUERY_CREDENTIAL_FILE_FAILED:
      return "Unable to choose the BigQuery credential file.";
    default:
      return null;
  }
}

function toFriendlyErrorMessage(rawMessage: string, method?: string): string {
  const message = rawMessage.trim();
  const lower = message.toLowerCase();

  if (isTimeoutError(lower)) {
    if (method === "pickSQLiteFile") {
      return "File picker timed out. Please try again.";
    }

    if (method === "pickPrivateKeyFile") {
      return "Private key picker timed out. Please try again.";
    }

    if (method === "pickBigQueryCredentialFile") {
      return "Credential file picker timed out. Please try again.";
    }

    if (method && CONNECTION_METHODS.has(method)) {
      return "Connection timed out. Check host, port, network, TLS settings, or TiDB Cloud allowlist.";
    }

    return "Request timed out. Please try again.";
  }

  if (
    method &&
    CONNECTION_METHODS.has(method) &&
    (lower.includes("econnrefused") || lower.includes("connection refused"))
  ) {
    return "Connection was refused by the server. Verify host/port and whether the database is reachable.";
  }

  if (
    method &&
    CONNECTION_METHODS.has(method) &&
    (lower.includes("enotfound") ||
      lower.includes("eai_again") ||
      lower.includes("getaddrinfo"))
  ) {
    return "Cannot resolve database host. Check the host name and DNS/network settings.";
  }

  if (
    method &&
    CONNECTION_METHODS.has(method) &&
    lower.includes("access denied")
  ) {
    return "Authentication failed. Check username/password and account permissions.";
  }

  if (
    method &&
    CONNECTION_METHODS.has(method) &&
    (lower.includes("tls") ||
      lower.includes("ssl") ||
      lower.includes("certificate"))
  ) {
    return "TLS/SSL verification failed. Check TLS settings and certificates.";
  }

  return message;
}

function normalizeBridgeError(error: unknown, method?: string): Error {
  if (error && typeof error === "object") {
    const candidate = error as Partial<AppRpcError> & {
      error?: Partial<AppRpcError>;
      message?: string;
      code?: string;
    };

    if (typeof candidate.code === "string" && candidate.code.length > 0) {
      const codeMessage = toFriendlyErrorByCode(candidate.code);
      if (codeMessage) {
        return new Error(codeMessage);
      }
    }

    if (typeof candidate.message === "string" && candidate.message.length > 0) {
      return new Error(toFriendlyErrorMessage(candidate.message, method));
    }

    if (candidate.error) {
      if (
        typeof candidate.error.code === "string" &&
        candidate.error.code.length > 0
      ) {
        const codeMessage = toFriendlyErrorByCode(candidate.error.code);
        if (codeMessage) {
          return new Error(codeMessage);
        }
      }

      if (typeof candidate.error.message === "string") {
        return new Error(
          toFriendlyErrorMessage(candidate.error.message, method),
        );
      }
    }
  }

  if (error instanceof Error) {
    return new Error(toFriendlyErrorMessage(error.message, method));
  }

  return new Error(toFriendlyErrorMessage(String(error), method));
}

const webviewRPC = Electroview.defineRPC<AppRPCSchema>({
  maxRequestTime: Infinity,
  handlers: {
    requests: {},
    messages: {},
  },
});

const electroview = new Electroview({
  rpc: webviewRPC,
});

function getRPC() {
  if (!electroview.rpc) {
    throw new Error("RPC bridge is not initialized");
  }

  return electroview.rpc;
}

async function callRPC<T>(method: string, task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    throw normalizeBridgeError(error, method);
  }
}

export function onEvent<EventName extends AppEventName>(
  eventName: EventName,
  callback: (payload: AppEventPayloadMap[EventName]) => void,
): () => void {
  const rpc = getRPC();
  const listener = (payload: AppEventPayloadMap[EventName]) => {
    callback(payload);
  };

  rpc.addMessageListener(eventName, listener);

  return () => {
    rpc.removeMessageListener(eventName, listener);
  };
}

export const api = {
  connection: {
    connectUsingSaved: (input: { connectionId: string }) =>
      callRPC("connectUsingSaved", () =>
        getRPC().request.connectUsingSaved(input),
      ),
    deleteSavedConnection: (input: { connectionId: string }) =>
      callRPC("deleteSavedConnection", () =>
        getRPC().request.deleteSavedConnection(input),
      ),
    disconnect: () =>
      callRPC("disconnect", () => getRPC().request.disconnect({})),
    getActiveConnection: () =>
      callRPC("getActiveConnection", () =>
        getRPC().request.getActiveConnection({}),
      ),
    listSavedConnections: () =>
      callRPC("listSavedConnections", () =>
        getRPC().request.listSavedConnections({}),
      ),
    saveConnection: (input: { profile: ConnectionProfile }) =>
      callRPC("saveConnection", () => getRPC().request.saveConnection(input)),
    testConnection: (input: { profile: ConnectionProfile }) =>
      callRPC("testConnection", () => getRPC().request.testConnection(input)),
    getConnectionCapabilities: () =>
      callRPC("getConnectionCapabilities", () =>
        getRPC().request.getConnectionCapabilities({}),
      ),
    getVersion: () =>
      callRPC("getVersion", () => getRPC().request.getVersion({})),
  },
  query: {
    executeSQL: (input: ExecuteSQLInput) =>
      callRPC("executeSQL", () => getRPC().request.executeSQL(input)),
    listConnectors: () =>
      callRPC("listConnectors", () => getRPC().request.listConnectors({})),
    listExplorerNodes: (input: { parentNodeId?: string | null }) =>
      callRPC("listExplorerNodes", () =>
        getRPC().request.listExplorerNodes(input),
      ),
    readEntity: (input: ReadEntityInput) =>
      callRPC("readEntity", () => getRPC().request.readEntity(input)),
    listSavedQueries: (): Promise<SavedQuerySummary[]> =>
      callRPC("listSavedQueries", () => getRPC().request.listSavedQueries({})),
    readSavedQuery: (input: {
      savedQueryId: string;
    }): Promise<SavedQueryDetail> =>
      callRPC("readSavedQuery", () => getRPC().request.readSavedQuery(input)),
    saveSavedQuery: (input: SaveSavedQueryInput): Promise<SavedQueryDetail> =>
      callRPC("saveSavedQuery", () => getRPC().request.saveSavedQuery(input)),
    deleteSavedQuery: (input: { savedQueryId: string }) =>
      callRPC("deleteSavedQuery", () =>
        getRPC().request.deleteSavedQuery(input),
      ),
    getEntitySchema: (input: { entity: DataEntityRef }) =>
      callRPC("getEntitySchema", () => getRPC().request.getEntitySchema(input)),
  },
  metadata: {
    getConnectionMetadata: () =>
      callRPC("getConnectionMetadata", () =>
        getRPC().request.getConnectionMetadata({}),
      ),
    extractConnectionMetadata: (input: ExtractMetadataInput) =>
      callRPC("extractConnectionMetadata", () =>
        getRPC().request.extractConnectionMetadata(input),
      ),
  },
  settings: {
    getThemeSettings: () =>
      callRPC("getThemeSettings", () => getRPC().request.getThemeSettings({})),
    saveThemeSettings: (input: { settings: ThemeSettings }) =>
      callRPC("saveThemeSettings", () =>
        getRPC().request.saveThemeSettings(input),
      ),
    getWindowSettings: () =>
      callRPC("getWindowSettings", () =>
        getRPC().request.getWindowSettings({}),
      ),
    saveWindowSettings: (input: { settings: WindowSettings }) =>
      callRPC("saveWindowSettings", () =>
        getRPC().request.saveWindowSettings(input),
      ),
    getAgentSettings: () =>
      callRPC("getAgentSettings", () => getRPC().request.getAgentSettings({})),
    saveAgentSettings: (input: { settings: AgentSettings }) =>
      callRPC("saveAgentSettings", () =>
        getRPC().request.saveAgentSettings(input),
      ),
    getTelemetrySettings: (): Promise<TelemetrySettings> =>
      callRPC("getTelemetrySettings", () =>
        getRPC().request.getTelemetrySettings({}),
      ),
    saveTelemetrySettings: (input: { settings: TelemetrySettings }) =>
      callRPC("saveTelemetrySettings", () =>
        getRPC().request.saveTelemetrySettings(input),
      ),
    resetTelemetryInstallationId: () =>
      callRPC("resetTelemetryInstallationId", () =>
        getRPC().request.resetTelemetryInstallationId({}),
      ),
  },
  license: {
    getState: (): Promise<DesktopLicenseState> =>
      callRPC("getLicenseState", () => getRPC().request.getLicenseState({})),
    activate: (input: { licenseKey: string }) =>
      callRPC("activateDesktopLicense", () =>
        getRPC().request.activateDesktopLicense(input),
      ),
    validate: (): Promise<DesktopLicenseState> =>
      callRPC("validateDesktopLicense", () =>
        getRPC().request.validateDesktopLicense({}),
      ),
    deactivate: (): Promise<DesktopLicenseState> =>
      callRPC("deactivateDesktopLicense", () =>
        getRPC().request.deactivateDesktopLicense({}),
      ),
  },
  updater: {
    getLocalInfo: () =>
      callRPC("getAppUpdateLocalInfo", () =>
        getRPC().request.getAppUpdateLocalInfo({}),
      ),
    checkForUpdate: () =>
      callRPC("checkForAppUpdate", () =>
        getRPC().request.checkForAppUpdate({}),
      ),
    downloadUpdate: () =>
      callRPC("downloadAppUpdate", () =>
        getRPC().request.downloadAppUpdate({}),
      ),
    applyUpdate: () =>
      callRPC("applyAppUpdate", () => getRPC().request.applyAppUpdate({})),
    getStatusHistory: () =>
      callRPC("getAppUpdateStatusHistory", () =>
        getRPC().request.getAppUpdateStatusHistory({}),
      ),
  },
  window: {
    isMaximised: () =>
      callRPC("windowIsMaximised", () =>
        getRPC().request.windowIsMaximised({}),
      ),
    maximise: () =>
      callRPC("windowMaximise", () => getRPC().request.windowMaximise({})),
    unmaximise: () =>
      callRPC("windowUnmaximise", () => getRPC().request.windowUnmaximise({})),
    getRuntimePlatform: () =>
      callRPC("windowGetRuntimePlatform", () =>
        getRPC().request.windowGetRuntimePlatform({}),
      ),
    getClipboardText: () =>
      callRPC("clipboardGetText", () => getRPC().request.clipboardGetText({})),
    pickSQLiteFile: (input: { currentPath?: string }) =>
      callRPC("pickSQLiteFile", () => getRPC().request.pickSQLiteFile(input)),
    pickPrivateKeyFile: (input: { currentPath?: string }) =>
      callRPC("pickPrivateKeyFile", () =>
        getRPC().request.pickPrivateKeyFile(input),
      ),
    pickBigQueryCredentialFile: (input: { currentPath?: string }) =>
      callRPC("pickBigQueryCredentialFile", () =>
        getRPC().request.pickBigQueryCredentialFile(input),
      ),
    openExternalUrl: (input: { url: string }) =>
      callRPC("openExternalUrl", () => getRPC().request.openExternalUrl(input)),
  },
  agent: {
    getProviderAvailability: (): Promise<AgentProviderAvailability> =>
      callRPC("getAgentProviderAvailability", () =>
        getRPC().request.getAgentProviderAvailability({}),
      ),
    startRun: (input: StartAgentRunInput): Promise<StartAgentRunOutput> =>
      callRPC("startAgentRun", () => getRPC().request.startAgentRun(input)),
    getLatestConversationSnapshot: (input: {
      provider: AgentSettings["provider"];
      connectionId: string;
    }): Promise<AgentConversationSnapshot | null> =>
      callRPC("getLatestAgentConversationSnapshot", () =>
        getRPC().request.getLatestAgentConversationSnapshot(input),
      ),
    cancelRun: (input: CancelAgentRunInput) =>
      callRPC("cancelAgentRun", () => getRPC().request.cancelAgentRun(input)),
    previewSqlApproval: (input: AgentSQLApprovalPreviewInput) =>
      callRPC("previewAgentSQLApproval", () =>
        getRPC().request.previewAgentSQLApproval(input),
      ),
    resolveSqlApproval: (input: AgentSQLApprovalResolveInput) =>
      callRPC("resolveAgentSQLApproval", () =>
        getRPC().request.resolveAgentSQLApproval(input),
      ),
  },
};

export type AppAPI = typeof api;
