import { describe, expect, it } from "bun:test";
import { queryKeys } from "./query-keys";

describe("queryKeys.agent.latestConversationSnapshot", () => {
  it("includes connection ID so conversation restore cache stays isolated", () => {
    expect(
      queryKeys.agent.latestConversationSnapshot("codex", "conn-a"),
    ).not.toEqual(
      queryKeys.agent.latestConversationSnapshot("codex", "conn-b"),
    );
  });

  it("keeps the same key for the same provider and connection", () => {
    expect(
      queryKeys.agent.latestConversationSnapshot("codex", "conn-a"),
    ).toEqual(queryKeys.agent.latestConversationSnapshot("codex", "conn-a"));
  });
});
