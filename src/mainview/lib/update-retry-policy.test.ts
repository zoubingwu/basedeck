import { describe, expect, it } from "bun:test";
import {
  getUpdateRetryDelayMs,
  UPDATE_MAX_AUTO_RETRIES,
  UPDATE_RETRY_BASE_DELAY_MS,
  UPDATE_RETRY_FACTOR,
  UPDATE_RETRY_MAX_DELAY_MS,
} from "./update-retry-policy";

describe("getUpdateRetryDelayMs", () => {
  it("uses exponential backoff for retry attempts", () => {
    expect(getUpdateRetryDelayMs(1, 0.5)).toBe(UPDATE_RETRY_BASE_DELAY_MS);
    expect(getUpdateRetryDelayMs(2, 0.5)).toBe(
      UPDATE_RETRY_BASE_DELAY_MS * UPDATE_RETRY_FACTOR,
    );
    expect(getUpdateRetryDelayMs(3, 0.5)).toBe(
      UPDATE_RETRY_BASE_DELAY_MS * UPDATE_RETRY_FACTOR ** 2,
    );
  });

  it("caps the exponential delay before applying jitter", () => {
    expect(getUpdateRetryDelayMs(8, 0.5)).toBe(UPDATE_RETRY_MAX_DELAY_MS);
    expect(getUpdateRetryDelayMs(UPDATE_MAX_AUTO_RETRIES, 0.5)).toBe(
      UPDATE_RETRY_MAX_DELAY_MS,
    );
  });

  it("stops retrying after the configured number of automatic retries", () => {
    expect(getUpdateRetryDelayMs(UPDATE_MAX_AUTO_RETRIES + 1, 0.5)).toBeNull();
  });

  it("applies deterministic jitter when a random value is provided", () => {
    expect(getUpdateRetryDelayMs(1, 0)).toBe(4000);
    expect(getUpdateRetryDelayMs(1, 1)).toBe(6000);
  });
});
