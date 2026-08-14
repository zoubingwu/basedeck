import { randomUUID } from "node:crypto";
import {
  APP_WEBSITE_URL_ENV,
  DEFAULT_WEBSITE_URL,
} from "../../shared/app-identity";
import type {
  TelemetryPingPayload,
  TelemetryPlatform,
  TelemetrySettings,
  TelemetryState,
} from "../../shared/contracts";
import { telemetryInstallationIdSchema } from "../../shared/contracts";
import { APP_VERSION } from "../app-meta";
import type { ConfigService } from "./config-service";
import { readBundledSmokeConfig } from "./smoke-test-config-service";

const REPORT_INTERVAL_MS = 24 * 60 * 60 * 1_000;
const REQUEST_TIMEOUT_MS = 3_000;

type TelemetryStateStore = Pick<
  ConfigService,
  "getTelemetryState" | "saveTelemetryState"
>;

type Fetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

type TelemetryLogger = {
  warn: (message: string) => void;
};

type TelemetryServiceOptions = {
  appVersion?: string;
  arch?: string;
  endpoint?: string;
  fetch?: Fetch;
  logger?: TelemetryLogger;
  now?: () => Date;
  platform?: string;
  randomUUID?: () => string;
  requestTimeoutMs?: number;
  smokeConfigReader?: typeof readBundledSmokeConfig;
};

export type TelemetryReportOutcome =
  | "disabled"
  | "development"
  | "smoke-test"
  | "unsupported-platform"
  | "throttled"
  | "sent"
  | "failed";

function resolveEndpoint(): string {
  const websiteUrl =
    process.env[APP_WEBSITE_URL_ENV]?.trim() || DEFAULT_WEBSITE_URL;
  return `${websiteUrl.replace(/\/+$/, "")}/api/telemetry/ping`;
}

function isReportDue(state: TelemetryState, now: Date): boolean {
  const reportTimes = [state.lastReportAttemptAt, state.lastSuccessfulReportAt]
    .map((timestamp) => (timestamp ? Date.parse(timestamp) : Number.NaN))
    .filter(Number.isFinite);
  if (reportTimes.length === 0) {
    return true;
  }

  return now.getTime() - Math.max(...reportTimes) >= REPORT_INTERVAL_MS;
}

function toTelemetryPlatform(platform: string): TelemetryPlatform | null {
  switch (platform) {
    case "darwin":
    case "win32":
    case "linux":
      return platform;
    default:
      return null;
  }
}

export class TelemetryService {
  private readonly appVersion: string;
  private readonly arch: string;
  private readonly endpoint: string;
  private readonly fetch: Fetch;
  private readonly logger: TelemetryLogger;
  private readonly now: () => Date;
  private readonly platform: TelemetryPlatform | null;
  private readonly randomUUID: () => string;
  private readonly requestTimeoutMs: number;
  private readonly smokeBuild: boolean;
  private reportInFlight: Promise<TelemetryReportOutcome> | null = null;

  constructor(
    private readonly stateStore: TelemetryStateStore,
    options: TelemetryServiceOptions = {},
  ) {
    this.appVersion = options.appVersion ?? APP_VERSION;
    this.arch = options.arch ?? process.arch;
    this.endpoint = options.endpoint ?? resolveEndpoint();
    this.fetch = options.fetch ?? globalThis.fetch;
    this.logger = options.logger ?? console;
    this.now = options.now ?? (() => new Date());
    this.platform = toTelemetryPlatform(options.platform ?? process.platform);
    this.randomUUID = options.randomUUID ?? randomUUID;
    this.requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    this.smokeBuild =
      (options.smokeConfigReader ?? readBundledSmokeConfig)() !== null;
  }

  getSettings(): TelemetrySettings {
    return { enabled: this.stateStore.getTelemetryState().enabled };
  }

  setEnabled(enabled: boolean): TelemetrySettings {
    this.stateStore.saveTelemetryState({
      ...this.stateStore.getTelemetryState(),
      enabled,
    });
    return { enabled };
  }

  resetInstallationId(): TelemetrySettings {
    const state = this.stateStore.getTelemetryState();
    this.stateStore.saveTelemetryState({
      ...state,
      installationId: this.randomUUID(),
      lastReportAttemptAt: undefined,
      lastSuccessfulReportAt: undefined,
    });
    return { enabled: state.enabled };
  }

  reportStartup(buildChannel = "unknown"): Promise<TelemetryReportOutcome> {
    if (buildChannel === "dev") {
      return Promise.resolve("development");
    }

    if (this.smokeBuild) {
      return Promise.resolve("smoke-test");
    }

    if (this.reportInFlight) {
      return this.reportInFlight;
    }

    const report = this.reportOnce()
      .catch(() => {
        this.warnReportFailure();
        return "failed" as const;
      })
      .finally(() => {
        if (this.reportInFlight === report) {
          this.reportInFlight = null;
        }
      });
    this.reportInFlight = report;
    return report;
  }

  private async reportOnce(): Promise<TelemetryReportOutcome> {
    const state = this.stateStore.getTelemetryState();
    if (!state.enabled) {
      return "disabled";
    }

    if (!this.platform) {
      return "unsupported-platform";
    }

    const now = this.now();
    if (!isReportDue(state, now)) {
      return "throttled";
    }

    const persistedInstallationId = telemetryInstallationIdSchema.safeParse(
      state.installationId,
    );
    const installationId = persistedInstallationId.success
      ? persistedInstallationId.data
      : this.randomUUID();
    this.stateStore.saveTelemetryState({
      ...state,
      installationId,
      lastReportAttemptAt: now.toISOString(),
    });

    const payload: TelemetryPingPayload = {
      installationId,
      appVersion: this.appVersion,
      platform: this.platform,
      arch: this.arch,
    };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    try {
      const response = await this.fetch(this.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error("telemetry endpoint rejected request");
      }

      const latestState = this.stateStore.getTelemetryState();
      if (
        latestState.enabled &&
        latestState.installationId === installationId
      ) {
        this.stateStore.saveTelemetryState({
          ...latestState,
          lastSuccessfulReportAt: now.toISOString(),
        });
      }
      return "sent";
    } catch {
      this.warnReportFailure();
      return "failed";
    } finally {
      clearTimeout(timeout);
    }
  }

  private warnReportFailure(): void {
    try {
      this.logger.warn(
        "usage telemetry report failed; app startup will continue",
      );
    } catch {
      // Telemetry must remain isolated from app startup, including logging.
    }
  }
}
