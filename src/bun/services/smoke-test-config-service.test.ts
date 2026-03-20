import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const modulePath = "./smoke-test-config-service";
const originalExecPath = process.execPath;

async function importFresh() {
  return await import(`${modulePath}?t=${Date.now()}-${Math.random()}`);
}

describe("smoke test config service", () => {
  afterEach(() => {
    Object.defineProperty(process, "execPath", {
      configurable: true,
      value: originalExecPath,
    });
  });

  it("reads bundled smoke config from app resources next to execPath", async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "basedeck-smoke-config-"));
    const execPath = join(
      tempRoot,
      "BaseDeck.app",
      "Contents",
      "MacOS",
      "BaseDeck",
    );
    const resourcesDir = join(
      tempRoot,
      "BaseDeck.app",
      "Contents",
      "Resources",
    );
    const configPath = join(resourcesDir, "basedeck-smoke.json");

    mkdirSync(dirname(execPath), { recursive: true });
    mkdirSync(resourcesDir, { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify({
        websiteUrl: "http://127.0.0.1:8787",
        license: {
          email: "smoke@basedeck.local",
          licenseKey: "smoke-test-license",
          status: "active",
          updatesUntil: "2099-01-01T00:00:00.000Z",
          currentVersionAllowed: true,
        },
      }),
    );

    Object.defineProperty(process, "execPath", {
      configurable: true,
      value: execPath,
    });

    const { readBundledSmokeConfig } = await importFresh();
    expect(readBundledSmokeConfig()).toEqual({
      websiteUrl: "http://127.0.0.1:8787",
      license: {
        email: "smoke@basedeck.local",
        licenseKey: "smoke-test-license",
        status: "active",
        updatesUntil: "2099-01-01T00:00:00.000Z",
        currentVersionAllowed: true,
      },
    });

    rmSync(tempRoot, { recursive: true, force: true });
  });

  it("caches bundled smoke config after first read", async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "basedeck-smoke-config-"));
    const execPath = join(
      tempRoot,
      "BaseDeck.app",
      "Contents",
      "MacOS",
      "BaseDeck",
    );
    const resourcesDir = join(
      tempRoot,
      "BaseDeck.app",
      "Contents",
      "Resources",
    );
    const configPath = join(resourcesDir, "basedeck-smoke.json");

    mkdirSync(dirname(execPath), { recursive: true });
    mkdirSync(resourcesDir, { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify({ websiteUrl: "http://127.0.0.1:8787" }),
    );

    Object.defineProperty(process, "execPath", {
      configurable: true,
      value: execPath,
    });

    const { readBundledSmokeConfig } = await importFresh();
    expect(readBundledSmokeConfig()).toEqual({
      websiteUrl: "http://127.0.0.1:8787",
    });

    writeFileSync(
      configPath,
      JSON.stringify({ websiteUrl: "http://127.0.0.1:9999" }),
    );

    expect(readBundledSmokeConfig()).toEqual({
      websiteUrl: "http://127.0.0.1:8787",
    });

    rmSync(tempRoot, { recursive: true, force: true });
  });
});
