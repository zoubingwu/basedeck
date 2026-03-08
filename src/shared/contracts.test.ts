import { describe, expect, it } from "bun:test";
import { getSQLFormatterLanguage } from "./contracts";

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
