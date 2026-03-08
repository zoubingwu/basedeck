export { readBooleanOption, readStringOption } from "../../shared/options";

export function ensureRequiredString(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${fieldName} is required`);
  }
  return trimmed;
}
