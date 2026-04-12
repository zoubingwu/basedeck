import { describe, expect, it } from "bun:test";
import {
  connectionProfileSchema,
  createEmptyDesktopLicenseState,
  getSQLFormatterLanguage,
  hasEntitledAccess,
  isConnectorKind,
  toDesktopLicenseState,
} from "./contracts";

describe("isConnectorKind", () => {
  it("accepts built-in connector kinds only", () => {
    expect(isConnectorKind("postgres")).toBe(true);
    expect(isConnectorKind("d1")).toBe(true);
    expect(isConnectorKind("unknown")).toBe(false);
  });
});

describe("getSQLFormatterLanguage", () => {
  it("maps connector kinds to sql-formatter languages", () => {
    expect(getSQLFormatterLanguage("postgres")).toBe("postgresql");
    expect(getSQLFormatterLanguage("d1")).toBe("sqlite");
    expect(getSQLFormatterLanguage("bigquery")).toBe("bigquery");
  });

  it("falls back to generic sql for unknown kinds", () => {
    expect(getSQLFormatterLanguage("unknown")).toBe("sql");
    expect(getSQLFormatterLanguage(undefined)).toBe("sql");
  });
});

describe("connectionProfileSchema", () => {
  it("rejects unknown connector kinds", () => {
    expect(() =>
      connectionProfileSchema.parse({
        kind: "unknown",
        options: {},
      }),
    ).toThrow();
  });
});

describe("desktop license state helpers", () => {
  it("defaults to community", () => {
    expect(createEmptyDesktopLicenseState()).toEqual({
      tier: "community",
      status: "none",
      licenseKey: "",
      instanceId: "",
      updatesUntil: null,
      lastValidatedAt: null,
      currentVersionAllowed: null,
      licenseSource: null,
      isLifetime: false,
      devBypassesLicenseChecks: false,
    });
  });

  it("treats the dev override as entitled access", () => {
    expect(
      hasEntitledAccess({
        tier: "community",
        devBypassesLicenseChecks: true,
      }),
    ).toBe(true);
  });

  it("marks an active and entitled saved license as pro", () => {
    expect(
      toDesktopLicenseState({
        licenseKey: "license-key",
        instanceId: "instance-1",
        status: "active",
        updatesUntil: "2026-03-17T00:00:00.000Z",
        lastValidatedAt: "2026-03-17T00:00:00.000Z",
        currentVersionAllowed: true,
      }),
    ).toMatchObject({
      tier: "pro",
      status: "active",
      licenseKey: "license-key",
      instanceId: "instance-1",
      currentVersionAllowed: true,
    });
  });

  it("falls back to community when the current version is outside the update window", () => {
    expect(
      toDesktopLicenseState({
        licenseKey: "license-key",
        status: "active",
        currentVersionAllowed: false,
      }),
    ).toMatchObject({
      tier: "community",
      status: "active",
      currentVersionAllowed: false,
    });
  });

  it("preserves founder metadata in desktop license state", () => {
    expect(
      toDesktopLicenseState({
        licenseKey: "founder-key",
        instanceId: "founder-instance-1",
        status: "active",
        currentVersionAllowed: true,
        licenseSource: "founder",
        isLifetime: true,
      }),
    ).toMatchObject({
      tier: "pro",
      licenseSource: "founder",
      isLifetime: true,
    });
  });
});
