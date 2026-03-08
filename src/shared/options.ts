export function readStringOption(
  options: Record<string, unknown>,
  key: string,
  fallback = "",
): string {
  const value = options[key];
  if (typeof value === "string") {
    return value;
  }
  if (value === null || value === undefined) {
    return fallback;
  }
  return String(value);
}

export function readBooleanOption(
  options: Record<string, unknown>,
  key: string,
  fallback = false,
): boolean {
  const value = options[key];
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value !== 0;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return ["1", "true", "yes", "on"].includes(normalized);
  }
  return fallback;
}
