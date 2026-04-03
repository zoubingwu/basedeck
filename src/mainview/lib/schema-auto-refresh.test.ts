import { describe, expect, it } from "bun:test";
import {
  refreshVisibleSchema,
  shouldAutoRefreshSchema,
  shouldHandleCompletedSQLToolCall,
} from "./schema-auto-refresh";

describe("schema-auto-refresh", () => {
  it("detects ddl statements and ignores dml statements", () => {
    expect(
      shouldAutoRefreshSchema("ALTER TABLE users ADD COLUMN email text"),
    ).toBe(true);
    expect(
      shouldAutoRefreshSchema("UPDATE users SET disabled = true WHERE id = 42"),
    ).toBe(false);
  });

  it("deduplicates completed sql tool calls", () => {
    const handled = new Set<string>();
    const toolCall = {
      id: "tool-1",
      status: "completed" as const,
      sql: "DROP TABLE users",
    };

    expect(shouldHandleCompletedSQLToolCall(handled, toolCall)).toBe(true);
    expect(shouldHandleCompletedSQLToolCall(handled, toolCall)).toBe(false);
  });

  it("refreshes the explorer first and skips entity refetch when no entity tab is active", async () => {
    const calls: string[] = [];

    await refreshVisibleSchema({
      refreshExplorer: async () => {
        calls.push("explorer");
      },
      refetchCurrentPage: async () => {
        calls.push("entity");
      },
      hasActiveEntity: false,
    });

    expect(calls).toEqual(["explorer"]);
  });
});
