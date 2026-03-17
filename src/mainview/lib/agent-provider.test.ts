import { describe, expect, it } from "bun:test";
import {
  AI_PANEL_AGENT_PROVIDER_OPTIONS,
  getAgentProviderLabel,
  requiresNewSessionForProviderChange,
} from "./agent-provider";

describe("agent provider UI helpers", () => {
  it("exposes the expected AI panel provider labels", () => {
    expect(AI_PANEL_AGENT_PROVIDER_OPTIONS).toEqual([
      { value: "codex", label: "Codex" },
      { value: "claude", label: "Claude Code" },
    ]);
  });

  it("returns a readable label for a provider", () => {
    expect(getAgentProviderLabel("codex")).toBe("Codex");
    expect(getAgentProviderLabel("claude")).toBe("Claude Code");
  });

  it("requires a new session only when switching away from a conversation with messages", () => {
    expect(
      requiresNewSessionForProviderChange({
        currentProvider: "codex",
        nextProvider: "claude",
        messageCount: 1,
      }),
    ).toBe(true);

    expect(
      requiresNewSessionForProviderChange({
        currentProvider: "codex",
        nextProvider: "codex",
        messageCount: 3,
      }),
    ).toBe(false);

    expect(
      requiresNewSessionForProviderChange({
        currentProvider: "codex",
        nextProvider: "claude",
        messageCount: 0,
      }),
    ).toBe(false);
  });
});
