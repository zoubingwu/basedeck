import { describe, expect, it, mock } from "bun:test";
import { APP_ERROR_CODES } from "@shared/app-errors";

const mockRequests = {
  getAgentProviderAvailability: async () => ({
    codex: true,
    claude: false,
  }),
  getLatestAgentConversationSnapshot: async (_input: {
    provider: string;
    connectionId: string;
  }) => null,
  pickBigQueryCredentialFile: async (_input: { currentPath?: string }) =>
    "" as { content: string; fileName: string } | "",
};

mock.module("electrobun/view", () => ({
  Electroview: class {
    rpc: unknown;

    static defineRPC() {
      return {
        request: mockRequests,
        addMessageListener() {},
        removeMessageListener() {},
      };
    }

    constructor(input: { rpc: unknown }) {
      this.rpc = input.rpc;
    }
  },
}));

const { api } = await import("./index");

describe("bridge BigQuery credential picker", () => {
  it("preserves validation error messages from the RPC layer", async () => {
    mockRequests.pickBigQueryCredentialFile = async () => {
      throw new Error("selected file is not a service account JSON key");
    };

    await expect(api.window.pickBigQueryCredentialFile({})).rejects.toThrow(
      "selected file is not a service account JSON key",
    );
  });

  it("maps picker app errors to the user-facing picker message", async () => {
    mockRequests.pickBigQueryCredentialFile = async () => {
      throw {
        code: APP_ERROR_CODES.PICK_BIGQUERY_CREDENTIAL_FILE_FAILED,
        message: "dialog failed",
      };
    };

    await expect(api.window.pickBigQueryCredentialFile({})).rejects.toThrow(
      "Unable to choose the BigQuery credential file.",
    );
  });
});

describe("bridge agent conversation restore", () => {
  it("reads provider availability from the RPC layer", async () => {
    const availability = await api.agent.getProviderAvailability();

    expect(availability).toEqual({
      codex: true,
      claude: false,
    });
  });

  it("forwards provider and connection ID to the RPC layer", async () => {
    const capturedInputs: Array<{ provider: string; connectionId: string }> =
      [];
    mockRequests.getLatestAgentConversationSnapshot = async (input) => {
      capturedInputs.push(input);
      return null;
    };

    await api.agent.getLatestConversationSnapshot({
      provider: "codex",
      connectionId: "conn-1",
    });

    expect(capturedInputs).toHaveLength(1);
    expect(capturedInputs[0]?.provider).toBe("codex");
    expect(capturedInputs[0]?.connectionId).toBe("conn-1");
  });
});
