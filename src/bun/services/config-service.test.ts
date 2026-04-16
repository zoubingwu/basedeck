import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
