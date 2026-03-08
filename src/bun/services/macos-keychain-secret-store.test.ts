import { describe, expect, it } from "bun:test";
import { coerceSecretStoreError } from "./macos-keychain-secret-store";

describe("macOS keychain secret store", () => {
  it("preserves SECRET_NOT_FOUND from native keychain errors", () => {
    const error = Object.assign(
      new Error(
        "get secret failed (-25300): The specified item could not be found in the keychain.",
      ),
      {
        code: "SECRET_NOT_FOUND",
      },
    );

    const normalized = coerceSecretStoreError(error);
    expect(normalized.code).toBe("SECRET_NOT_FOUND");
    expect(normalized.message).toContain("get secret failed (-25300)");
  });
});
