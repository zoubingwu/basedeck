import { describe, expect, it, mock } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_ERROR_CODES } from "../shared/app-errors";

mock.module("electrobun/bun", () => ({
  BrowserView: {
    defineRPC(config: { handlers: { requests: Record<string, unknown> } }) {
      return config.handlers;
    },
  },
  Utils: {},
  Updater: {
    onStatusChange() {},
    getStatusHistory() {
      return [];
    },
    localInfo: {
      version: async () => "",
      hash: async () => "",
      channel: async () => "stable",
      baseUrl: async () => "",
    },
    checkForUpdate: async () => ({
      version: "",
      hash: "",
      updateAvailable: false,
      updateReady: false,
      error: "",
    }),
    downloadUpdate: async () => {},
    updateInfo: () => ({
      version: "",
      hash: "",
      updateAvailable: false,
      updateReady: false,
      error: "",
    }),
    applyUpdate: async () => {},
    appDataFolder: async () => "",
  },
}));

const { createBunRPC } = await import("./rpc");

type TestRPC = {
  requests: {
    pickBigQueryCredentialFile: (
      payload: unknown,
    ) => Promise<{ content: string; fileName: string } | "">;
  };
};

function createWindowController() {
  return {
    isMaximised: () => false,
    maximise: () => {},
    unmaximise: () => {},
    readClipboardText: () => "",
    pickSQLiteFile: async () => "",
    pickPrivateKeyFile: async () => "",
    pickBigQueryCredentialFile: async () => "",
  };
}

describe("createBunRPC", () => {
  it("preserves BigQuery credential validation errors", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "basedeck-rpc-"));
    const invalidCredentialPath = join(tempDir, "invalid-service-account.json");
    writeFileSync(
      invalidCredentialPath,
      JSON.stringify({
        type: "authorized_user",
        client_email: "svc@example.com",
      }),
    );

    const rpc = createBunRPC({
      ...createWindowController(),
      pickBigQueryCredentialFile: async () => ({
        fileName: "invalid-service-account.json",
        path: invalidCredentialPath,
      }),
    }) as unknown as TestRPC;

    await expect(rpc.requests.pickBigQueryCredentialFile({})).rejects.toThrow(
      "selected file is not a service account JSON key",
    );
  });

  it("wraps BigQuery picker failures with the picker app error code", async () => {
    const rpc = createBunRPC({
      ...createWindowController(),
      pickBigQueryCredentialFile: async () => {
        throw new Error("dialog failed");
      },
    }) as unknown as TestRPC;

    await expect(
      rpc.requests.pickBigQueryCredentialFile({}),
    ).rejects.toMatchObject({
      code: APP_ERROR_CODES.PICK_BIGQUERY_CREDENTIAL_FILE_FAILED,
      message: "dialog failed",
    });
  });
});
