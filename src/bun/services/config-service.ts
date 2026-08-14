import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { APP_ERROR_CODES, createAppError } from "../../shared/app-errors";
import {
  type AgentSettings,
  CONFIG_DIR_NAME,
  CONFIG_FILE_NAME,
  type ConfigData,
  DEFAULT_AGENT_PROVIDER,
  DEFAULT_BASE_THEME,
  DEFAULT_THEME_MODE,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  DEFAULT_WINDOW_X,
  DEFAULT_WINDOW_Y,
  type DesktopLicenseState,
  type LicenseSettings,
  licenseSettingsSchema,
  type ShellSettings,
  type StoredConnectionProfile,
  storedConnectionProfileSchema,
  type TelemetryState,
  type ThemeSettings,
  telemetrySettingsSchema,
  telemetryStateSchema,
  toDesktopLicenseState,
  type WindowSettings,
} from "../../shared/contracts";
import { readBundledSmokeConfig } from "./smoke-test-config-service";

type ConfigServiceOptions = {
  configPath?: string;
};

function generateConnectionId(): string {
  return randomBytes(4).toString("hex");
}

function getDefaultConfig(): ConfigData {
  return {
    connections: {},
    appearance: {
      mode: DEFAULT_THEME_MODE,
      baseTheme: DEFAULT_BASE_THEME,
    },
    window: {
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      x: DEFAULT_WINDOW_X,
      y: DEFAULT_WINDOW_Y,
      isMaximized: false,
    },
    agent: {
      provider: DEFAULT_AGENT_PROVIDER,
    },
    license: undefined,
  };
}

function omitConnectionId(
  details: StoredConnectionProfile,
): StoredConnectionProfile {
  const { id: _id, ...rest } = details;
  return rest;
}

export class ConfigService {
  private readonly configPath: string;
  private config: ConfigData;
  private readonly bundledSmokeConfig = readBundledSmokeConfig();

  constructor(options: ConfigServiceOptions = {}) {
    this.configPath =
      options.configPath || join(homedir(), CONFIG_DIR_NAME, CONFIG_FILE_NAME);
    this.config = getDefaultConfig();
    this.load();
  }

  private ensureDir(): void {
    mkdirSync(dirname(this.configPath), { recursive: true, mode: 0o750 });
  }

  private load(): void {
    if (!existsSync(this.configPath)) {
      return;
    }

    const raw = readFileSync(this.configPath, "utf8").trim();
    if (!raw) {
      return;
    }

    const loaded = JSON.parse(raw) as ConfigData;

    if (loaded.connections && typeof loaded.connections === "object") {
      const next: Record<string, StoredConnectionProfile> = {};
      for (const [id, value] of Object.entries(loaded.connections)) {
        try {
          const parsed = storedConnectionProfileSchema.parse({
            ...((value as unknown as Record<string, unknown>) || {}),
            id,
          });

          next[id] = {
            ...parsed,
            id: undefined,
          };
        } catch {
          // Break compatibility by design: ignore invalid connection entries.
        }
      }
      this.config.connections = next;
    }

    if (loaded.appearance) {
      this.config.appearance = loaded.appearance;
    }
    if (loaded.window) {
      this.config.window = loaded.window;
    }

    if (
      loaded.agent &&
      typeof loaded.agent === "object" &&
      (loaded.agent.provider === "codex" || loaded.agent.provider === "claude")
    ) {
      this.config.agent = {
        provider: loaded.agent.provider,
      };
    }

    if (loaded.license && typeof loaded.license === "object") {
      try {
        this.config.license = licenseSettingsSchema.parse(loaded.license);
      } catch {
        // Break compatibility by design: ignore invalid license settings.
      }
    }

    if (loaded.shell && typeof loaded.shell === "object") {
      const windowsTrayNoticeShown =
        typeof loaded.shell.windowsTrayNoticeShown === "boolean"
          ? loaded.shell.windowsTrayNoticeShown
          : undefined;
      this.config.shell = {
        windowsTrayNoticeShown,
      };
    }

    if (loaded.telemetry && typeof loaded.telemetry === "object") {
      const settings = telemetrySettingsSchema.safeParse(loaded.telemetry);
      const telemetry = telemetryStateSchema.safeParse(loaded.telemetry);
      if (telemetry.success) {
        this.config.telemetry = telemetry.data;
      } else if (settings.success) {
        this.config.telemetry = settings.data;
      }
    }
  }

  private save(): void {
    this.ensureDir();
    writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), {
      mode: 0o600,
    });
  }

  getAllConnections(): Record<string, StoredConnectionProfile> {
    const copy: Record<string, StoredConnectionProfile> = {};
    for (const [id, details] of Object.entries(this.config.connections)) {
      copy[id] = {
        ...details,
        id,
      };
    }
    return copy;
  }

  addOrUpdateConnection(profile: StoredConnectionProfile): string {
    const name = profile.name?.trim();
    if (!name) {
      throw createAppError(
        APP_ERROR_CODES.CONNECTION_NAME_REQUIRED,
        "connection name cannot be empty",
      );
    }

    const targetId = profile.id?.trim() || generateConnectionId();

    for (const [id, existing] of Object.entries(this.config.connections)) {
      if (id === targetId) {
        continue;
      }
      if (existing.name === name) {
        throw createAppError(
          APP_ERROR_CODES.CONNECTION_NAME_ALREADY_EXISTS,
          `connection name '${name}' already exists`,
        );
      }
    }

    this.config.connections[targetId] = omitConnectionId({
      ...profile,
      id: undefined,
      name,
    });

    this.save();
    return targetId;
  }

  deleteConnection(connectionId: string): void {
    if (!connectionId) {
      throw createAppError(
        APP_ERROR_CODES.CONNECTION_ID_REQUIRED,
        "connection ID cannot be empty",
      );
    }
    delete this.config.connections[connectionId];
    this.save();
  }

  getConnection(connectionId: string): StoredConnectionProfile | null {
    const profile = this.config.connections[connectionId];
    if (!profile) {
      return null;
    }

    return {
      ...profile,
      id: connectionId,
    };
  }

  recordConnectionUsage(connectionId: string): void {
    const profile = this.config.connections[connectionId];
    if (!profile) {
      return;
    }

    this.config.connections[connectionId] = {
      ...profile,
      lastUsed: new Date().toISOString(),
    };
    this.save();
  }

  getThemeSettings(): ThemeSettings {
    return {
      mode: this.config.appearance?.mode || DEFAULT_THEME_MODE,
      baseTheme: this.config.appearance?.baseTheme || DEFAULT_BASE_THEME,
    };
  }

  saveThemeSettings(settings: ThemeSettings): void {
    this.config.appearance = settings;
    this.save();
  }

  getWindowSettings(): WindowSettings {
    return {
      width: this.config.window?.width ?? DEFAULT_WINDOW_WIDTH,
      height: this.config.window?.height ?? DEFAULT_WINDOW_HEIGHT,
      x: this.config.window?.x ?? DEFAULT_WINDOW_X,
      y: this.config.window?.y ?? DEFAULT_WINDOW_Y,
      isMaximized: this.config.window?.isMaximized ?? false,
    };
  }

  saveWindowSettings(settings: WindowSettings): void {
    this.config.window = settings;
    this.save();
  }

  getAgentSettings(): AgentSettings {
    return {
      provider: this.config.agent?.provider || DEFAULT_AGENT_PROVIDER,
    };
  }

  saveAgentSettings(settings: AgentSettings): void {
    this.config.agent = settings;
    this.save();
  }

  getLicenseSettings(): LicenseSettings {
    return {
      ...(this.config.license || {}),
      ...(this.bundledSmokeConfig?.license || {}),
    };
  }

  getShellSettings(): ShellSettings {
    return {
      windowsTrayNoticeShown: this.config.shell?.windowsTrayNoticeShown,
    };
  }

  saveShellSettings(settings: ShellSettings): void {
    this.config.shell = {
      ...this.config.shell,
      ...settings,
    };
    this.save();
  }

  getTelemetryState(): TelemetryState {
    return {
      enabled: this.config.telemetry?.enabled ?? true,
      installationId: this.config.telemetry?.installationId,
      lastReportAttemptAt: this.config.telemetry?.lastReportAttemptAt,
      lastSuccessfulReportAt: this.config.telemetry?.lastSuccessfulReportAt,
    };
  }

  saveTelemetryState(state: TelemetryState): void {
    this.config.telemetry = { ...state };
    this.save();
  }

  getLicenseState(): DesktopLicenseState {
    return toDesktopLicenseState(this.getLicenseSettings());
  }

  saveLicenseSettings(settings: LicenseSettings): void {
    this.config.license = {
      ...settings,
    };
    this.save();
  }

  clearLicenseSettings(): DesktopLicenseState {
    this.config.license = {};
    this.save();
    return toDesktopLicenseState(this.getLicenseSettings());
  }
}
