import { describe, expect, it } from "bun:test";
import { formatSQLToolCallError } from "./sql-tool-call-error";

describe("formatSQLToolCallError", () => {
  it("returns undefined when no error is provided", () => {
    expect(formatSQLToolCallError(undefined)).toBeUndefined();
  });

  it("collapses whitespace into a single line", () => {
    expect(formatSQLToolCallError("  Access denied\nfor user  ")).toBe(
      "Access denied for user",
    );
  });

  it("formats Codex tool timeout errors as a short single-line message", () => {
    expect(
      formatSQLToolCallError(
        "tool call error: tool call failed for `basedeck_sql/execute_sql`\n\nCaused by:\n    timed out awaiting tools/call after 120s",
      ),
    ).toBe("SQL request timed out after 120s.");
  });

  it("formats approval expiry errors as a short single-line message", () => {
    expect(formatSQLToolCallError("agent run ended before approval")).toBe(
      "SQL request expired before approval was completed.",
    );
  });

  it("prefers the underlying cause when the tool wrapper includes one", () => {
    expect(
      formatSQLToolCallError(
        "tool call error: tool call failed for `basedeck_sql/execute_sql`\n\nCaused by:\n    Access denied",
      ),
    ).toBe("Access denied");
  });
});
