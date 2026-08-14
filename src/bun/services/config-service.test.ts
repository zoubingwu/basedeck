import { afterEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigService } from "./config-service";

const tempPaths: string[] = [];

function createTempConfigPath(): string {
  const tempDir = mkdtempSync(join(tmpdir(), "basedeck-config-service-"));
  tempPaths.push(tempDir);
  return join(tempDir, "config.json");
}

afterEach(() => {
  while (tempPaths.length > 0) {
    const dir = tempPaths.pop();
    if (!dir) {
      continue;
    }
    rmSync(dir, {
      recursive: true,
      force: true,
    });
  }
});

describe("config service", () => {
  it("defaults optional usage statistics to enabled", () => {
    const service = new ConfigService({ configPath: createTempConfigPath() });

    expect(service.getTelemetryState()).toEqual({ enabled: true });
  });

  it("persists usage statistics state", () => {
    const configPath = createTempConfigPath();
    const service = new ConfigService({ configPath });
    service.saveTelemetryState({
      enabled: false,
      installationId: "11111111-1111-4111-8111-111111111111",
      lastReportAttemptAt: "2026-08-15T07:59:00.000Z",
      lastSuccessfulReportAt: "2026-08-15T08:00:00.000Z",
    });

    const reloaded = new ConfigService({ configPath });
    expect(reloaded.getTelemetryState()).toEqual({
      enabled: false,
      installationId: "11111111-1111-4111-8111-111111111111",
      lastReportAttemptAt: "2026-08-15T07:59:00.000Z",
      lastSuccessfulReportAt: "2026-08-15T08:00:00.000Z",
    });
  });

  it("loads telemetry state saved before attempt timestamps were introduced", () => {
    const configPath = createTempConfigPath();
    writeFileSync(
      configPath,
      JSON.stringify({
        connections: {},
        telemetry: {
          enabled: true,
          installationId: "11111111-1111-4111-8111-111111111111",
          lastSuccessfulReportAt: "2026-08-15T08:00:00.000Z",
        },
      }),
    );

    const service = new ConfigService({ configPath });

    expect(service.getTelemetryState()).toEqual({
      enabled: true,
      installationId: "11111111-1111-4111-8111-111111111111",
      lastSuccessfulReportAt: "2026-08-15T08:00:00.000Z",
    });
  });

  it("preserves telemetry disablement while dropping a non-v4 identifier", () => {
    const configPath = createTempConfigPath();
    writeFileSync(
      configPath,
      JSON.stringify({
        connections: {},
        telemetry: {
          enabled: false,
          installationId: "11111111-1111-1111-8111-111111111111",
        },
      }),
    );

    const service = new ConfigService({ configPath });

    expect(service.getTelemetryState()).toEqual({ enabled: false });
  });

  it("persists windowsTrayNoticeShown", () => {
    const configPath = createTempConfigPath();
    const service = new ConfigService({ configPath });
    service.saveShellSettings({
      windowsTrayNoticeShown: true,
    });

    expect(existsSync(configPath)).toBe(true);
    const persisted = JSON.parse(readFileSync(configPath, "utf8")) as {
      shell?: {
        windowsTrayNoticeShown?: boolean;
      };
    };
    expect(persisted.shell?.windowsTrayNoticeShown).toBe(true);

    const reloaded = new ConfigService({ configPath });
    expect(reloaded.getShellSettings().windowsTrayNoticeShown).toBe(true);
  });

  it("persists false value for windowsTrayNoticeShown", () => {
    const configPath = createTempConfigPath();
    const service = new ConfigService({ configPath });
    service.saveShellSettings({
      windowsTrayNoticeShown: false,
    });

    const reloaded = new ConfigService({ configPath });
    expect(reloaded.getShellSettings().windowsTrayNoticeShown).toBe(false);
  });
});
