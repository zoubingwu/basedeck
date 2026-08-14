import type {
  AgentConversationSnapshot,
  AgentProviderAvailability,
  AgentSettings,
  AgentSQLApprovalPreview,
  AgentSQLApprovalPreviewInput,
  AgentSQLApprovalResolveInput,
  AppEventPayloadMap,
  AppUpdateInfo,
  AppUpdateLocalInfo,
  AppUpdateStatusPayload,
  CancelAgentRunInput,
  ConnectionMetadata,
  ConnectionProfile,
  ConnectorCapabilities,
  ConnectorManifest,
  DataEntityRef,
  DesktopLicenseState,
  EntityDataPage,
  EntitySchema,
  ExecuteSQLInput,
  ExplorerNode,
  ExtractMetadataInput,
  ReadEntityInput,
  SavedQueryDetail,
  SavedQuerySummary,
  SaveSavedQueryInput,
  SQLResult,
  StartAgentRunInput,
  StartAgentRunOutput,
  TelemetrySettings,
  ThemeSettings,
  WindowSettings,
} from "./contracts";

type EmptyParams = Record<never, never>;
type EmptyRequests = Record<never, never>;
type EmptyMessages = Record<never, never>;

type RPCSideSchema<Requests, Messages> = {
  requests: Requests;
  messages: Messages;
};

type BunRequests = {
  testConnection: {
    params: { profile: ConnectionProfile };
    response: boolean;
  };
  connectUsingSaved: {
    params: { connectionId: string };
    response: ConnectionProfile;
  };
  disconnect: {
    params: EmptyParams;
    response: void;
  };
  getActiveConnection: {
    params: EmptyParams;
    response: ConnectionProfile | null;
  };
  listSavedConnections: {
    params: EmptyParams;
    response: Record<string, ConnectionProfile>;
  };
  saveConnection: {
    params: { profile: ConnectionProfile };
    response: string;
  };
  deleteSavedConnection: {
    params: { connectionId: string };
    response: void;
  };
  executeSQL: {
    params: ExecuteSQLInput;
    response: SQLResult;
  };
  getVersion: {
    params: EmptyParams;
    response: string;
  };
  getConnectionCapabilities: {
    params: EmptyParams;
    response: ConnectorCapabilities;
  };
  listConnectors: {
    params: EmptyParams;
    response: ConnectorManifest[];
  };
  listExplorerNodes: {
    params: { parentNodeId?: string | null };
    response: ExplorerNode[];
  };
  readEntity: {
    params: ReadEntityInput;
    response: EntityDataPage;
  };
  listSavedQueries: {
    params: EmptyParams;
    response: SavedQuerySummary[];
  };
  readSavedQuery: {
    params: { savedQueryId: string };
    response: SavedQueryDetail;
  };
  saveSavedQuery: {
    params: SaveSavedQueryInput;
    response: SavedQueryDetail;
  };
  deleteSavedQuery: {
    params: { savedQueryId: string };
    response: void;
  };
  getEntitySchema: {
    params: { entity: DataEntityRef };
    response: EntitySchema;
  };
  getThemeSettings: {
    params: EmptyParams;
    response: ThemeSettings;
  };
  saveThemeSettings: {
    params: { settings: ThemeSettings };
    response: void;
  };
  getWindowSettings: {
    params: EmptyParams;
    response: WindowSettings;
  };
  saveWindowSettings: {
    params: { settings: WindowSettings };
    response: void;
  };
  getAgentSettings: {
    params: EmptyParams;
    response: AgentSettings;
  };
  getAgentProviderAvailability: {
    params: EmptyParams;
    response: AgentProviderAvailability;
  };
  saveAgentSettings: {
    params: { settings: AgentSettings };
    response: void;
  };
  getTelemetrySettings: {
    params: EmptyParams;
    response: TelemetrySettings;
  };
  saveTelemetrySettings: {
    params: { settings: TelemetrySettings };
    response: TelemetrySettings;
  };
  resetTelemetryInstallationId: {
    params: EmptyParams;
    response: TelemetrySettings;
  };
  getLicenseState: {
    params: EmptyParams;
    response: DesktopLicenseState;
  };
  activateDesktopLicense: {
    params: { licenseKey: string };
    response: DesktopLicenseState;
  };
  validateDesktopLicense: {
    params: EmptyParams;
    response: DesktopLicenseState;
  };
  deactivateDesktopLicense: {
    params: EmptyParams;
    response: DesktopLicenseState;
  };
  getAppUpdateLocalInfo: {
    params: EmptyParams;
    response: AppUpdateLocalInfo;
  };
  checkForAppUpdate: {
    params: EmptyParams;
    response: AppUpdateInfo;
  };
  downloadAppUpdate: {
    params: EmptyParams;
    response: AppUpdateInfo;
  };
  applyAppUpdate: {
    params: EmptyParams;
    response: void;
  };
  getAppUpdateStatusHistory: {
    params: EmptyParams;
    response: AppUpdateStatusPayload[];
  };
  getConnectionMetadata: {
    params: EmptyParams;
    response: ConnectionMetadata;
  };
  extractConnectionMetadata: {
    params: ExtractMetadataInput;
    response: ConnectionMetadata;
  };
  startAgentRun: {
    params: StartAgentRunInput;
    response: StartAgentRunOutput;
  };
  getLatestAgentConversationSnapshot: {
    params: {
      provider: AgentSettings["provider"];
      connectionId: string;
    };
    response: AgentConversationSnapshot | null;
  };
  cancelAgentRun: {
    params: CancelAgentRunInput;
    response: void;
  };
  resolveAgentSQLApproval: {
    params: AgentSQLApprovalResolveInput;
    response: void;
  };
  previewAgentSQLApproval: {
    params: AgentSQLApprovalPreviewInput;
    response: AgentSQLApprovalPreview;
  };
  windowIsMaximised: {
    params: EmptyParams;
    response: boolean;
  };
  windowMaximise: {
    params: EmptyParams;
    response: void;
  };
  windowUnmaximise: {
    params: EmptyParams;
    response: void;
  };
  windowGetRuntimePlatform: {
    params: EmptyParams;
    response: "darwin" | "win32" | "linux";
  };
  clipboardGetText: {
    params: EmptyParams;
    response: string;
  };
  pickSQLiteFile: {
    params: { currentPath?: string };
    response: string;
  };
  pickPrivateKeyFile: {
    params: { currentPath?: string };
    response: string;
  };
  pickBigQueryCredentialFile: {
    params: { currentPath?: string };
    response: { content: string; fileName: string } | "";
  };
  openExternalUrl: {
    params: { url: string };
    response: boolean;
  };
};

export type AppRPCSchema = {
  bun: RPCSideSchema<BunRequests, EmptyMessages>;
  webview: RPCSideSchema<EmptyRequests, AppEventPayloadMap>;
};
