import { describe, expect, it } from "bun:test";
import { APP_ERROR_CODES } from "../../shared/app-errors";
import type {
  DesktopLicenseState,
  LicenseSettings,
} from "../../shared/contracts";
import { toDesktopLicenseState } from "../../shared/contracts";
import { DesktopLicenseService } from "./desktop-license-service";

class MemoryConfigService {
  private license: LicenseSettings;

  constructor(seed: LicenseSettings = {}) {
    this.license = { ...seed };
  }

  getLicenseSettings(): LicenseSettings {
    return { ...this.license };
  }

  getLicenseState(): DesktopLicenseState {
    return toDesktopLicenseState(this.license);
  }

  saveLicenseSettings(settings: LicenseSettings): void {
    this.license = { ...settings };
  }

  clearLicenseSettings(): DesktopLicenseState {
    this.license = {};
    return this.getLicenseState();
  }
}

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
    },
  });
}

describe("desktop license service", () => {
  it("activates and stores a pro license", async () => {
    const configService = new MemoryConfigService();
    let requestBody: Record<string, unknown> | null = null;
    const service = new DesktopLicenseService(configService as never, {
      platform: "darwin",
      arch: "arm64",
      hostnameProvider: () => "work-mac",
      deviceIdService: {
        getDeviceId: async () => "device-id-1",
      },
      fetchImpl: async (_input, init) => {
        requestBody = JSON.parse(String(init?.body || "{}")) as Record<
          string,
          unknown
        >;
        return createJsonResponse({
          activated: true,
          currentVersionAllowed: true,
          instance: {
            id: 123,
          },
          license: {
            updatesUntil: "2027-03-17T00:00:00.000Z",
          },
        });
      },
    });

    const state = await service.activateLicense({
      licenseKey: "license-key",
      currentVersion: "1.0.0",
    });

    expect(state).toMatchObject({
      tier: "pro",
      status: "active",
      licenseKey: "license-key",
      instanceId: "123",
      currentVersionAllowed: true,
      updatesUntil: "2027-03-17T00:00:00.000Z",
    });
    expect(requestBody).toMatchObject({
      licenseKey: "license-key",
      deviceFingerprint: "device-id-1",
      deviceName: "work-mac",
      platform: "macos",
      currentVersion: "1.0.0",
    });
  });

  it("marks a blocked license as refunded after validation fails", async () => {
    const configService = new MemoryConfigService({
      licenseKey: "license-key",
      instanceId: "123",
      status: "active",
      currentVersionAllowed: true,
    });
    const service = new DesktopLicenseService(configService as never, {
      fetchImpl: async () =>
        createJsonResponse(
          {
            error: {
              code: APP_ERROR_CODES.LICENSE_BLOCKED,
              message: "License is refunded.",
            },
          },
          403,
        ),
    });

    await expect(
      service.validateSavedLicense({
        currentVersion: "1.0.0",
      }),
    ).rejects.toMatchObject({
      code: APP_ERROR_CODES.LICENSE_BLOCKED,
    });

    expect(service.getState()).toMatchObject({
      tier: "community",
      status: "refunded",
      currentVersionAllowed: false,
    });
  });

  it("deactivates the current device and clears saved license state", async () => {
    const configService = new MemoryConfigService({
      licenseKey: "license-key",
      instanceId: "instance-1",
      status: "active",
      currentVersionAllowed: true,
    });
    let requestBody: Record<string, unknown> | null = null;
    const service = new DesktopLicenseService(configService as never, {
      fetchImpl: async (_input, init) => {
        requestBody = JSON.parse(String(init?.body || "{}")) as Record<
          string,
          unknown
        >;
        return createJsonResponse({
          deactivated: true,
        });
      },
    });

    const state = await service.deactivateSavedLicense();

    if (!requestBody) {
      throw new Error("expected deactivate request body");
    }

    expect(requestBody).toMatchObject({
      licenseKey: "license-key",
      instanceId: "instance-1",
    });
    expect(state).toMatchObject({
      tier: "community",
      licenseKey: "",
      instanceId: "",
    });
  });

  it("detects a newer entitled release for pro updates", async () => {
    const configService = new MemoryConfigService({
      licenseKey: "license-key",
      instanceId: "123",
      status: "active",
      currentVersionAllowed: true,
    });
    const service = new DesktopLicenseService(configService as never, {
      platform: "darwin",
      arch: "arm64",
      fetchImpl: async () =>
        createJsonResponse({
          currentVersionAllowed: true,
          updatesUntil: "2027-03-17T00:00:00.000Z",
          latestVersion: "1.2.0",
          latestManifestUrl:
            "https://example.com/releases/download/v1.2.0/stable-macos-arm64-update.json",
          latestPublicVersion: "1.2.0",
        }),
    });

    const result = await service.checkForUpdates({
      currentVersion: "1.0.0",
      channel: "stable",
    });

    expect(result.updateAvailable).toBe(true);
    expect(result.latestVersion).toBe("1.2.0");
    expect(result.latestManifestUrl).toBe(
      "https://example.com/releases/download/v1.2.0/stable-macos-arm64-update.json",
    );
  });

  it("stores founder metadata and clears stale update windows", async () => {
    const configService = new MemoryConfigService({
      licenseKey: "old-license-key",
      instanceId: "old-instance",
      status: "active",
      updatesUntil: "2027-03-17T00:00:00.000Z",
      currentVersionAllowed: true,
      licenseSource: "lemon",
      isLifetime: false,
    });
    const service = new DesktopLicenseService(configService as never, {
      platform: "darwin",
      arch: "arm64",
      hostnameProvider: () => "work-mac",
      deviceIdService: {
        getDeviceId: async () => "device-id-1",
      },
      fetchImpl: async () =>
        createJsonResponse({
          activated: true,
          currentVersionAllowed: true,
          instance: {
            id: "founder-instance-1",
          },
          license: {
            source: "founder",
            isLifetime: true,
            updatesUntil: null,
          },
        }),
    });

    const state = await service.activateLicense({
      licenseKey: "founder-key",
      currentVersion: "1.0.0",
    });

    expect(state).toMatchObject({
      tier: "pro",
      licenseKey: "founder-key",
      instanceId: "founder-instance-1",
      updatesUntil: null,
      licenseSource: "founder",
      isLifetime: true,
    });
  });
});
