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
