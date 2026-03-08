export type RecordValue = Record<string, unknown>;

export function asRecord(input: unknown): RecordValue | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  return input as RecordValue;
}

export function asString(input: unknown): string {
  return typeof input === "string" ? input.trim() : "";
}
