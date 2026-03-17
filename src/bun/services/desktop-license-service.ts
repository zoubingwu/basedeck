import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import {
  APP_ERROR_CODES,
  createAppError,
  isAppError,
} from "../../shared/app-errors";
import { DEFAULT_WEBSITE_URL } from "../../shared/app-identity";
import type {
  DesktopLicenseState,
  LicenseSettings,
  LicenseStatus,
} from "../../shared/contracts";
import { ConfigService } from "./config-service";

type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>;

type DesktopLicenseServiceOptions = {
  fetchImpl?: FetchImpl;
  platform?: NodeJS.Platform;
  arch?: string;
  hostnameProvider?: () => string;
  openExternal?: (url: string) => boolean;
  websiteUrl?: string;
};

type LicenseActivateResponse = {
  currentVersionAllowed?: boolean | null;
  instance?: {
    id?: string | number | null;
  } | null;
  license?: {
    updatesUntil?: string | null;
  } | null;
};

type LicenseValidateResponse = {
  currentVersionAllowed?: boolean | null;
  license?: {
    updatesUntil?: string | null;
  } | null;
};

type UpdateCheckResponse = {
  currentVersion?: string;
  currentVersionAllowed?: boolean | null;
  updatesUntil?: string | null;
  latestAllowedVersion?: string | null;
  latestAllowedReleaseDate?: string | null;
  latestAllowedInstallerUrl?: string | null;
  latestOverallVersion?: string | null;
  latestOverallReleaseDate?: string | null;
};

type DownloadAuthorizeResponse = {
  version?: string;
  downloadUrl?: string | null;
  updatesUntil?: string | null;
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

function nextDeviceFingerprint(current: string | undefined): string {
  const existing = current?.trim();
  return existing || randomBytes(16).toString("hex");
}

function assertSavedLicense(settings: LicenseSettings): {
  email: string;
  licenseKey: string;
} {
  const email = settings.email?.trim() || "";
  const licenseKey = settings.licenseKey?.trim() || "";
  if (!email || !licenseKey) {
    throw createAppError(
      APP_ERROR_CODES.LICENSE_NOT_ACTIVATED,
      "Activate Pro with your email and license key first.",
    );
  }

  return { email, licenseKey };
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

export class DesktopLicenseService {
  private readonly fetchImpl: FetchImpl;
  private readonly platform: "macos" | "windows" | "linux";
  private readonly arch: string;
  private readonly hostnameProvider: () => string;
  private readonly openExternal: (url: string) => boolean;
  private readonly websiteUrl: string;

  constructor(
    private readonly configService: ConfigService,
    options: DesktopLicenseServiceOptions = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.platform = normalizePlatform(options.platform ?? process.platform);
    this.arch = normalizeArch(options.arch ?? process.arch);
    this.hostnameProvider = options.hostnameProvider ?? hostname;
    this.openExternal = options.openExternal ?? (() => false);
    this.websiteUrl = (options.websiteUrl ?? DEFAULT_WEBSITE_URL).replace(
      /\/+$/,
      "",
    );
  }

  getState(): DesktopLicenseState {
    return this.configService.getLicenseState();
  }

  async activateLicense(input: {
    email: string;
    licenseKey: string;
    currentVersion?: string | null;
  }): Promise<DesktopLicenseState> {
    const current = this.configService.getLicenseSettings();
    const email = input.email.trim();
    const licenseKey = input.licenseKey.trim();
    const deviceFingerprint = nextDeviceFingerprint(current.deviceFingerprint);

    const payload = (await this.requestJson("/api/licenses/activate", {
      email,
      licenseKey,
      deviceFingerprint,
      deviceName: this.hostnameProvider(),
      platform: this.platform,
      currentVersion: normalizeVersion(input.currentVersion),
    })) as LicenseActivateResponse;

    const next: LicenseSettings = {
      email,
      licenseKey,
      instanceId:
        payload.instance?.id !== null && payload.instance?.id !== undefined
          ? String(payload.instance.id)
          : "",
      deviceFingerprint,
      status: "active",
      updatesUntil: payload.license?.updatesUntil ?? undefined,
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
        email: saved.email,
        licenseKey: saved.licenseKey,
        instanceId: current.instanceId?.trim() || null,
        currentVersion: normalizeVersion(input.currentVersion),
      })) as LicenseValidateResponse;

      this.configService.saveLicenseSettings({
        ...current,
        email: saved.email,
        licenseKey: saved.licenseKey,
        status: "active",
        updatesUntil: payload.license?.updatesUntil ?? current.updatesUntil,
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

  clearLicenseState(): DesktopLicenseState {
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
        email: saved.email,
        licenseKey: saved.licenseKey,
        instanceId: current.instanceId?.trim() || null,
        currentVersion: normalizeVersion(input.currentVersion),
        platform: this.platform,
        arch: this.arch,
        channel: input.channel.trim() || "stable",
      })) as UpdateCheckResponse;

      this.configService.saveLicenseSettings({
        ...current,
        email: saved.email,
        licenseKey: saved.licenseKey,
        status: "active",
        updatesUntil: payload.updatesUntil ?? current.updatesUntil,
        lastValidatedAt: new Date().toISOString(),
        currentVersionAllowed:
          typeof payload.currentVersionAllowed === "boolean"
            ? payload.currentVersionAllowed
            : current.currentVersionAllowed,
      });

      return {
        ...payload,
        updateAvailable:
          Boolean(payload.latestAllowedVersion) &&
          normalizeVersion(payload.latestAllowedVersion) !==
            normalizeVersion(input.currentVersion),
      };
    } catch (error) {
      this.persistFailureState(current, error);
      throw error;
    }
  }

  async openAuthorizedInstallerDownload(input: {
    version: string;
    channel: string;
  }): Promise<void> {
    const current = this.configService.getLicenseSettings();
    const saved = assertSavedLicense(current);

    try {
      const payload = (await this.requestJson(
        `/api/releases/${encodeURIComponent(input.version)}/authorize-download`,
        {
          email: saved.email,
          licenseKey: saved.licenseKey,
          instanceId: current.instanceId?.trim() || null,
          assetKind: "installer",
          platform: this.platform,
          arch: this.arch,
          channel: input.channel.trim() || "stable",
        },
      )) as DownloadAuthorizeResponse;

      const downloadUrl = payload.downloadUrl?.trim() || "";
      if (!downloadUrl) {
        throw createAppError(
          APP_ERROR_CODES.LICENSE_DOWNLOAD_URL_MISSING,
          "No installer URL was returned for this release.",
        );
      }

      this.configService.saveLicenseSettings({
        ...current,
        email: saved.email,
        licenseKey: saved.licenseKey,
        updatesUntil: payload.updatesUntil ?? current.updatesUntil,
        lastValidatedAt: new Date().toISOString(),
      });

      if (!this.openExternal(downloadUrl)) {
        throw createAppError(
          APP_ERROR_CODES.LICENSE_DOWNLOAD_OPEN_FAILED,
          "Could not open the download URL.",
        );
      }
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
          throw errorPayload;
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
