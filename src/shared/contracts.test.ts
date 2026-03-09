import { describe, expect, it } from "bun:test";
import {
  connectionProfileSchema,
  getSQLFormatterLanguage,
  isConnectorKind,
} from "./contracts";

describe("isConnectorKind", () => {
  it("accepts built-in connector kinds only", () => {
    expect(isConnectorKind("postgres")).toBe(true);
    expect(isConnectorKind("d1")).toBe(true);
    expect(isConnectorKind("unknown")).toBe(false);
  });
});

describe("getSQLFormatterLanguage", () => {
  it("maps connector kinds to sql-formatter languages", () => {
    expect(getSQLFormatterLanguage("postgres")).toBe("postgresql");
    expect(getSQLFormatterLanguage("d1")).toBe("sqlite");
    expect(getSQLFormatterLanguage("bigquery")).toBe("bigquery");
  });

  it("falls back to generic sql for unknown kinds", () => {
    expect(getSQLFormatterLanguage("unknown")).toBe("sql");
    expect(getSQLFormatterLanguage(undefined)).toBe("sql");
  });
});

describe("connectionProfileSchema", () => {
  it("rejects unknown connector kinds", () => {
    expect(() =>
      connectionProfileSchema.parse({
        kind: "unknown",
        options: {},
      }),
    ).toThrow();
  });
});
