import { hostname } from "node:os";
import {
  APP_ERROR_CODES,
  createAppError,
  isAppError,
} from "../../shared/app-errors";
import {
  APP_WEBSITE_URL_ENV,
  DEFAULT_WEBSITE_URL,
} from "../../shared/app-identity";
import type {
  DesktopLicenseState,
  LicenseSettings,
  LicenseStatus,
} from "../../shared/contracts";
import { ConfigService } from "./config-service";
import { DeviceIdService } from "./device-id-service";
import { readBundledSmokeConfig } from "./smoke-test-config-service";

type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>;

type DesktopLicenseServiceOptions = {
  fetchImpl?: FetchImpl;
  platform?: NodeJS.Platform;
  arch?: string;
  hostnameProvider?: () => string;
  websiteUrl?: string;
  deviceIdService?: {
    getDeviceId: () => Promise<string>;
  };
};

type LicenseActivateResponse = {
  currentVersionAllowed?: boolean | null;
  instance?: {
    id?: string | number | null;
  } | null;
  license?: LicenseSummaryResponse | null;
};

type LicenseValidateResponse = {
  currentVersionAllowed?: boolean | null;
  license?: LicenseSummaryResponse | null;
};

type LicenseDeactivateResponse = {
  deactivated?: boolean | null;
};

type LicenseSummaryResponse = {
  updatesUntil?: string | null;
  source?: "lemon" | "founder" | null;
  isLifetime?: boolean | null;
};

type UpdateCheckResponse = {
  currentVersionAllowed?: boolean | null;
  updatesUntil?: string | null;
  latestVersion?: string | null;
  latestManifestUrl?: string | null;
  latestPublicVersion?: string | null;
  license?: LicenseSummaryResponse | null;
};

function normalizePlatform(
  platform: NodeJS.Platform,
): "macos" | "windows" | "linux" {
  if (platform === "darwin") {
    return "macos";
  }
  if (platform === "win32") {
    return "windows";
  }
  return "linux";
}

function normalizeArch(arch: string): string {
  if (arch === "x64" || arch === "amd64") {
    return "x64";
  }
  if (arch === "arm64" || arch === "aarch64") {
    return "arm64";
  }
  return arch;
}

function normalizeVersion(version: string | null | undefined): string {
  return version?.trim().replace(/^v/i, "") || "";
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }
  return String(error ?? "unknown error");
}

function mapBlockedLicenseStatus(message: string): LicenseStatus {
  const normalizedMessage = message.toLowerCase();
  if (normalizedMessage.includes("refund")) {
    return "refunded";
  }
  if (normalizedMessage.includes("disable")) {
    return "disabled";
  }
  return "invalid";
}

function shouldPersistLicenseFailure(code: string): boolean {
  return (
    code === APP_ERROR_CODES.LICENSE_NOT_FOUND ||
    code === APP_ERROR_CODES.LICENSE_INVALID ||
    code === APP_ERROR_CODES.LICENSE_BLOCKED ||
    code === APP_ERROR_CODES.LICENSE_ACTIVATION_REQUEST_FAILED
  );
}

function assertSavedLicense(settings: LicenseSettings): {
  licenseKey: string;
} {
  const licenseKey = settings.licenseKey?.trim() || "";
  if (!licenseKey) {
    throw createAppError(
      APP_ERROR_CODES.LICENSE_NOT_ACTIVATED,
      "Enter your supporter key to activate this device.",
    );
  }

  return { licenseKey };
}

async function parseResponseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw createAppError(
      APP_ERROR_CODES.LICENSE_BAD_RESPONSE,
      "The website returned an invalid response.",
    );
  }
}

function readOptionalLicenseSummary(
  payload: { license?: LicenseSummaryResponse | null },
  current: LicenseSettings,
): Pick<LicenseSettings, "updatesUntil" | "licenseSource" | "isLifetime"> {
  const next: Pick<
    LicenseSettings,
    "updatesUntil" | "licenseSource" | "isLifetime"
  > = {
    updatesUntil: current.updatesUntil,
    licenseSource: current.licenseSource,
    isLifetime: current.isLifetime,
  };

  if (!payload.license) {
    return next;
  }

  if (Object.hasOwn(payload.license, "updatesUntil")) {
    next.updatesUntil = payload.license.updatesUntil ?? undefined;
  }

  if (payload.license.source) {
    next.licenseSource = payload.license.source;
  }

  if (typeof payload.license.isLifetime === "boolean") {
    next.isLifetime = payload.license.isLifetime;
  }

  return next;
}

export class DesktopLicenseService {
  private readonly fetchImpl: FetchImpl;
  private readonly platform: "macos" | "windows" | "linux";
  private readonly arch: string;
  private readonly hostnameProvider: () => string;
  private readonly websiteUrl: string;
  private readonly deviceIdService: {
    getDeviceId: () => Promise<string>;
  };

  constructor(
    private readonly configService: ConfigService,
    options: DesktopLicenseServiceOptions = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.platform = normalizePlatform(options.platform ?? process.platform);
    this.arch = normalizeArch(options.arch ?? process.arch);
    this.hostnameProvider = options.hostnameProvider ?? hostname;
    this.deviceIdService = options.deviceIdService ?? new DeviceIdService();
    const bundledSmokeConfig = readBundledSmokeConfig();
    const envWebsiteUrl = process.env[APP_WEBSITE_URL_ENV]?.trim();
    this.websiteUrl = (
      options.websiteUrl ??
      envWebsiteUrl ??
      bundledSmokeConfig?.websiteUrl ??
      DEFAULT_WEBSITE_URL
    ).replace(/\/+$/, "");
  }

  getState(): DesktopLicenseState {
    return this.configService.getLicenseState();
  }

  async activateLicense(input: {
    licenseKey: string;
    currentVersion?: string | null;
  }): Promise<DesktopLicenseState> {
    const current = this.configService.getLicenseSettings();
    const licenseKey = input.licenseKey.trim();
    const deviceId = await this.deviceIdService.getDeviceId();

    const payload = (await this.requestJson("/api/licenses/activate", {
      licenseKey,
      deviceFingerprint: deviceId,
      deviceName: this.hostnameProvider(),
      platform: this.platform,
      currentVersion: normalizeVersion(input.currentVersion),
    })) as LicenseActivateResponse;
    const licenseDetails = readOptionalLicenseSummary(payload, current);

    const next: LicenseSettings = {
      ...current,
      licenseKey,
      instanceId:
        payload.instance?.id !== null && payload.instance?.id !== undefined
          ? String(payload.instance.id)
          : "",
      status: "active",
      ...licenseDetails,
      lastValidatedAt: new Date().toISOString(),
      currentVersionAllowed:
        typeof payload.currentVersionAllowed === "boolean"
          ? payload.currentVersionAllowed
          : undefined,
    };

    this.configService.saveLicenseSettings(next);
    return this.getState();
  }

  async validateSavedLicense(
    input: { currentVersion?: string | null } = {},
  ): Promise<DesktopLicenseState> {
    const current = this.configService.getLicenseSettings();
    const saved = assertSavedLicense(current);

    try {
      const payload = (await this.requestJson("/api/licenses/validate", {
        licenseKey: saved.licenseKey,
        instanceId: current.instanceId?.trim() || null,
        currentVersion: normalizeVersion(input.currentVersion),
      })) as LicenseValidateResponse;
      const licenseDetails = readOptionalLicenseSummary(payload, current);

      this.configService.saveLicenseSettings({
        ...current,
        licenseKey: saved.licenseKey,
        status: "active",
        ...licenseDetails,
        lastValidatedAt: new Date().toISOString(),
        currentVersionAllowed:
          typeof payload.currentVersionAllowed === "boolean"
            ? payload.currentVersionAllowed
            : current.currentVersionAllowed,
      });

      return this.getState();
    } catch (error) {
      this.persistFailureState(current, error);
      throw error;
    }
  }

  async deactivateSavedLicense(): Promise<DesktopLicenseState> {
    const current = this.configService.getLicenseSettings();
    const saved = assertSavedLicense(current);
    const instanceId = current.instanceId?.trim() || "";

    if (!instanceId) {
      throw createAppError(
        APP_ERROR_CODES.LICENSE_DEVICE_NOT_ACTIVATED,
        "This device does not have an active supporter activation to deactivate.",
      );
    }

    try {
      const payload = (await this.requestJson("/api/licenses/deactivate", {
        licenseKey: saved.licenseKey,
        instanceId,
      })) as LicenseDeactivateResponse;

      if (payload.deactivated !== true) {
        throw createAppError(
          APP_ERROR_CODES.LICENSE_DEACTIVATION_REQUEST_FAILED,
          "The license server did not confirm device deactivation.",
        );
      }
    } catch (error) {
      if (
        isAppError(error) &&
        error.code === APP_ERROR_CODES.LICENSE_REQUEST_FAILED
      ) {
        throw createAppError(
          APP_ERROR_CODES.LICENSE_DEACTIVATION_REQUEST_FAILED,
          error.message,
        );
      }

      throw error;
    }

    this.configService.clearLicenseSettings();
    return this.getState();
  }

  async checkForUpdates(input: {
    currentVersion: string;
    channel: string;
  }): Promise<UpdateCheckResponse & { updateAvailable: boolean }> {
    const current = this.configService.getLicenseSettings();
    const saved = assertSavedLicense(current);

    try {
      const payload = (await this.requestJson("/api/updates/check", {
        licenseKey: saved.licenseKey,
        instanceId: current.instanceId?.trim() || null,
        currentVersion: normalizeVersion(input.currentVersion),
        platform: this.platform,
        arch: this.arch,
        channel: input.channel.trim() || "stable",
      })) as UpdateCheckResponse;
      const licenseDetails = readOptionalLicenseSummary(
        {
          license: payload.license ?? {
            updatesUntil: payload.updatesUntil,
          },
        },
        current,
      );

      this.configService.saveLicenseSettings({
        ...current,
        licenseKey: saved.licenseKey,
        status: "active",
        ...licenseDetails,
        lastValidatedAt: new Date().toISOString(),
        currentVersionAllowed:
          typeof payload.currentVersionAllowed === "boolean"
            ? payload.currentVersionAllowed
            : current.currentVersionAllowed,
      });

      return {
        ...payload,
        updateAvailable:
          Boolean(payload.latestVersion) &&
          normalizeVersion(payload.latestVersion) !==
            normalizeVersion(input.currentVersion),
      };
    } catch (error) {
      this.persistFailureState(current, error);
      throw error;
    }
  }

  private persistFailureState(current: LicenseSettings, error: unknown): void {
    if (
      !error ||
      typeof error !== "object" ||
      !("code" in error) ||
      typeof (error as { code: unknown }).code !== "string"
    ) {
      return;
    }

    const code = (error as { code: string }).code;
    if (!shouldPersistLicenseFailure(code)) {
      return;
    }

    this.configService.saveLicenseSettings({
      ...current,
      status:
        code === APP_ERROR_CODES.LICENSE_BLOCKED
          ? mapBlockedLicenseStatus(toErrorMessage(error))
          : "invalid",
      currentVersionAllowed: false,
    });
  }

  private async requestJson(
    path: string,
    body: Record<string, unknown>,
  ): Promise<unknown> {
    let response: Response;

    try {
      response = await this.fetchImpl(`${this.websiteUrl}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw createAppError(
        APP_ERROR_CODES.LICENSE_NETWORK_ERROR,
        `Could not reach ${this.websiteUrl}. ${toErrorMessage(error)}`,
      );
    }

    const payload = await parseResponseJson(response);
    if (response.ok) {
      return payload;
    }

    if (payload && typeof payload === "object" && "error" in payload) {
      const errorPayload = (
        payload as {
          error?: { code?: string; message?: string };
        }
      ).error;
      if (errorPayload?.code && errorPayload.message) {
        if (isAppError(errorPayload)) {
          throw createAppError(errorPayload.code, errorPayload.message);
        }

        throw createAppError(
          APP_ERROR_CODES.LICENSE_REQUEST_FAILED,
          errorPayload.message,
        );
      }
    }

    throw createAppError(
      APP_ERROR_CODES.LICENSE_REQUEST_FAILED,
      `The website rejected the request with HTTP ${response.status}.`,
    );
  }
}
