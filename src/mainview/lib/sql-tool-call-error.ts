function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function formatSQLToolCallError(error?: string): string | undefined {
  if (!error) {
    return error;
  }

  const compact = collapseWhitespace(error);
  const cause = compact.match(/Caused by:\s*(.+)$/i)?.[1]?.trim();
  const detail = collapseWhitespace(
    cause || compact.replace(/^tool call error:\s*/i, ""),
  );

  if (detail.includes("timed out awaiting tools/call")) {
    const seconds = detail.match(/after\s+(\d+)s/i)?.[1];
    return seconds
      ? `SQL request timed out after ${seconds}s.`
      : "SQL request timed out.";
  }

  if (detail === "agent run ended before approval") {
    return "SQL request expired before approval was completed.";
  }

  return detail;
}
