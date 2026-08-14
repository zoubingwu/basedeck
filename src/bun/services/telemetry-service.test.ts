import { describe, expect, it } from "bun:test";
import type { TelemetryState } from "../../shared/contracts";
import { TelemetryService } from "./telemetry-service";

const FIRST_INSTALLATION_ID = "11111111-1111-4111-8111-111111111111";
const RESET_INSTALLATION_ID = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-08-15T08:00:00.000Z");

function createStateStore(initialState: TelemetryState = { enabled: true }) {
  let state = { ...initialState };

  return {
    getTelemetryState: () => ({ ...state }),
    saveTelemetryState: (nextState: TelemetryState) => {
      state = { ...nextState };
    },
  };
}

describe("TelemetryService", () => {
  it("posts a dedicated installation ID and app metadata, then records success", async () => {
    const store = createStateStore();
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const statesDuringRequest: TelemetryState[] = [];
    const service = new TelemetryService(store, {
      appVersion: "1.2.3",
      arch: "arm64",
      endpoint: "https://basedeck.app/api/telemetry/ping",
      fetch: async (url, init) => {
        statesDuringRequest.push(store.getTelemetryState());
        requests.push({ url: String(url), init });
        return new Response(null, { status: 204 });
      },
      now: () => NOW,
      platform: "darwin",
      randomUUID: () => FIRST_INSTALLATION_ID,
    });

    await expect(service.reportStartup()).resolves.toBe("sent");

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("https://basedeck.app/api/telemetry/ping");
    expect(requests[0]?.init?.method).toBe("POST");
    expect(requests[0]?.init?.headers).toEqual({
      "content-type": "application/json",
    });
    expect(JSON.parse(String(requests[0]?.init?.body))).toEqual({
      installationId: FIRST_INSTALLATION_ID,
      appVersion: "1.2.3",
      platform: "darwin",
      arch: "arm64",
    });
    expect(statesDuringRequest[0]).toEqual({
      enabled: true,
      installationId: FIRST_INSTALLATION_ID,
      lastReportAttemptAt: NOW.toISOString(),
    });
    expect(store.getTelemetryState()).toEqual({
      enabled: true,
      installationId: FIRST_INSTALLATION_ID,
      lastReportAttemptAt: NOW.toISOString(),
      lastSuccessfulReportAt: NOW.toISOString(),
    });
  });

  it("does not report again until 24 hours after the last success", async () => {
    let now = new Date("2026-08-15T07:59:59.999Z");
    let requestCount = 0;
    const store = createStateStore({
      enabled: true,
      installationId: FIRST_INSTALLATION_ID,
      lastSuccessfulReportAt: "2026-08-14T08:00:00.000Z",
    });
    const service = new TelemetryService(store, {
      fetch: async () => {
        requestCount += 1;
        return new Response(null, { status: 204 });
      },
      now: () => now,
    });

    await expect(service.reportStartup()).resolves.toBe("throttled");
    expect(requestCount).toBe(0);

    now = NOW;
    await expect(service.reportStartup()).resolves.toBe("sent");
    expect(requestCount).toBe(1);
  });

  it("throttles a restarted app for 24 hours after a failed report attempt", async () => {
    let requestCount = 0;
    const store = createStateStore();
    const firstRun = new TelemetryService(store, {
      fetch: async () => {
        requestCount += 1;
        throw new Error("response lost");
      },
      logger: { warn: () => {} },
      now: () => NOW,
      randomUUID: () => FIRST_INSTALLATION_ID,
    });

    await expect(firstRun.reportStartup()).resolves.toBe("failed");

    const restarted = new TelemetryService(store, {
      fetch: async () => {
        requestCount += 1;
        return new Response(null, { status: 204 });
      },
      now: () => new Date("2026-08-16T07:59:59.999Z"),
    });

    await expect(restarted.reportStartup()).resolves.toBe("throttled");
    expect(requestCount).toBe(1);
    expect(store.getTelemetryState()).toEqual({
      enabled: true,
      installationId: FIRST_INSTALLATION_ID,
      lastReportAttemptAt: NOW.toISOString(),
    });
  });

  it("persists disablement and sends nothing while disabled", async () => {
    let requestCount = 0;
    const store = createStateStore({
      enabled: true,
      installationId: FIRST_INSTALLATION_ID,
    });
    const service = new TelemetryService(store, {
      fetch: async () => {
        requestCount += 1;
        return new Response(null, { status: 204 });
      },
    });

    expect(service.setEnabled(false)).toEqual({ enabled: false });
    await expect(service.reportStartup()).resolves.toBe("disabled");

    expect(requestCount).toBe(0);
    expect(store.getTelemetryState()).toEqual({
      enabled: false,
      installationId: FIRST_INSTALLATION_ID,
    });
  });

  it("does not report from local development builds", async () => {
    let requestCount = 0;
    const store = createStateStore();
    const service = new TelemetryService(store, {
      fetch: async () => {
        requestCount += 1;
        return new Response(null, { status: 204 });
      },
      randomUUID: () => FIRST_INSTALLATION_ID,
    });

    await expect(service.reportStartup("dev")).resolves.toBe("development");

    expect(requestCount).toBe(0);
    expect(store.getTelemetryState()).toEqual({ enabled: true });
  });

  it("skips bundled updater smoke builds without changing telemetry state", async () => {
    let requestCount = 0;
    let saveCount = 0;
    let state: TelemetryState = {
      enabled: true,
      installationId: FIRST_INSTALLATION_ID,
    };
    const store = {
      getTelemetryState: () => ({ ...state }),
      saveTelemetryState: (nextState: TelemetryState) => {
        saveCount += 1;
        state = { ...nextState };
      },
    };
    const service = new TelemetryService(store, {
      fetch: async () => {
        requestCount += 1;
        return new Response(null, { status: 204 });
      },
      smokeConfigReader: () => ({
        websiteUrl: "http://127.0.0.1:8787",
      }),
    });

    await expect(service.reportStartup("stable")).resolves.toBe("smoke-test");

    expect(requestCount).toBe(0);
    expect(saveCount).toBe(0);
    expect(store.getTelemetryState()).toEqual({
      enabled: true,
      installationId: FIRST_INSTALLATION_ID,
    });
  });

  it("does not report an unsupported runtime platform", async () => {
    let requestCount = 0;
    const store = createStateStore();
    const service = new TelemetryService(store, {
      fetch: async () => {
        requestCount += 1;
        return new Response(null, { status: 204 });
      },
      platform: "aix",
    });

    await expect(service.reportStartup()).resolves.toBe("unsupported-platform");

    expect(requestCount).toBe(0);
    expect(store.getTelemetryState()).toEqual({ enabled: true });
  });

  it("derives the endpoint from the website URL environment override", async () => {
    const previousWebsiteUrl = process.env.BASEDECK_WEBSITE_URL;
    process.env.BASEDECK_WEBSITE_URL = "https://telemetry.test/";
    let requestUrl = "";

    try {
      const service = new TelemetryService(createStateStore(), {
        fetch: async (url) => {
          requestUrl = String(url);
          return new Response(null, { status: 204 });
        },
        randomUUID: () => FIRST_INSTALLATION_ID,
      });

      await expect(service.reportStartup()).resolves.toBe("sent");
    } finally {
      if (previousWebsiteUrl === undefined) {
        delete process.env.BASEDECK_WEBSITE_URL;
      } else {
        process.env.BASEDECK_WEBSITE_URL = previousWebsiteUrl;
      }
    }

    expect(requestUrl).toBe("https://telemetry.test/api/telemetry/ping");
  });

  it("replaces a persisted identifier that is not UUIDv4", async () => {
    const store = createStateStore({
      enabled: true,
      installationId: "11111111-1111-1111-8111-111111111111",
    });
    let reportedInstallationId = "";
    const service = new TelemetryService(store, {
      fetch: async (_url, init) => {
        reportedInstallationId = JSON.parse(String(init?.body)).installationId;
        return new Response(null, { status: 204 });
      },
      randomUUID: () => RESET_INSTALLATION_ID,
    });

    await expect(service.reportStartup()).resolves.toBe("sent");

    expect(reportedInstallationId).toBe(RESET_INSTALLATION_ID);
    expect(store.getTelemetryState().installationId).toBe(
      RESET_INSTALLATION_ID,
    );
  });

  it("replaces the installation ID and clears its report timestamp", () => {
    const store = createStateStore({
      enabled: false,
      installationId: FIRST_INSTALLATION_ID,
      lastSuccessfulReportAt: "2026-08-14T08:00:00.000Z",
    });
    const service = new TelemetryService(store, {
      randomUUID: () => RESET_INSTALLATION_ID,
    });

    expect(service.resetInstallationId()).toEqual({ enabled: false });
    expect(store.getTelemetryState()).toEqual({
      enabled: false,
      installationId: RESET_INSTALLATION_ID,
      lastReportAttemptAt: undefined,
      lastSuccessfulReportAt: undefined,
    });
  });

  it("keeps startup non-failing and never logs the installation ID", async () => {
    const warnings: string[] = [];
    const store = createStateStore();
    const service = new TelemetryService(store, {
      fetch: async () => {
        throw new Error(`network failed for ${FIRST_INSTALLATION_ID}`);
      },
      logger: {
        warn: (message) => warnings.push(message),
      },
      now: () => NOW,
      randomUUID: () => FIRST_INSTALLATION_ID,
    });

    await expect(service.reportStartup()).resolves.toBe("failed");

    expect(store.getTelemetryState()).toEqual({
      enabled: true,
      installationId: FIRST_INSTALLATION_ID,
      lastReportAttemptAt: NOW.toISOString(),
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain(FIRST_INSTALLATION_ID);
  });

  it("aborts a slow report after the configured timeout", async () => {
    let aborted = false;
    const service = new TelemetryService(createStateStore(), {
      fetch: async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              aborted = true;
              reject(new Error("aborted"));
            },
            { once: true },
          );
        }),
      logger: { warn: () => {} },
      randomUUID: () => FIRST_INSTALLATION_ID,
      requestTimeoutMs: 1,
    });

    await expect(service.reportStartup()).resolves.toBe("failed");
    expect(aborted).toBe(true);
  });
});
