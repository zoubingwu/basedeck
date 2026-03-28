import { describe, expect, it } from "bun:test";
import {
  normalizeImportedServiceAccountJson,
  parseImportedServiceAccountJson,
} from "./bigquery-support";

describe("parseImportedServiceAccountJson", () => {
  it("accepts a valid service account JSON document", () => {
    const input = JSON.stringify({
      type: "service_account",
      client_email: "svc@example.com",
      private_key:
        "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
    });

    const parsed = parseImportedServiceAccountJson(input);
    expect(parsed.client_email).toBe("svc@example.com");
    expect(parsed.private_key).toContain("BEGIN PRIVATE KEY");
  });

  it("rejects non-service-account JSON", () => {
    const input = JSON.stringify({
      type: "authorized_user",
      client_email: "svc@example.com",
      private_key: "abc",
    });

    expect(() => parseImportedServiceAccountJson(input)).toThrow(
      "service account",
    );
  });

  it("rejects missing key material", () => {
    const input = JSON.stringify({
      type: "service_account",
      client_email: "svc@example.com",
    });

    expect(() => parseImportedServiceAccountJson(input)).toThrow("private_key");
  });
});

describe("normalizeImportedServiceAccountJson", () => {
  it("round-trips a valid JSON document", () => {
    const input = JSON.stringify({
      type: "service_account",
      client_email: "svc@example.com",
      private_key: "key",
    });

    const normalized = normalizeImportedServiceAccountJson(input);
    const parsed = JSON.parse(normalized);
    expect(parsed.type).toBe("service_account");
    expect(parsed.client_email).toBe("svc@example.com");
  });
});
