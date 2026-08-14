import { describe, expect, it } from "bun:test";
import {
  buildFeedbackMailtoUrl,
  FEEDBACK_EMAIL_ADDRESS,
  formatFeedbackOsInfo,
} from "./feedback-link";

describe("feedback link helpers", () => {
  it("builds a feedback email with diagnostics", () => {
    const url = buildFeedbackMailtoUrl({
      appVersion: "0.32.0",
      buildChannel: "stable",
      osInfo: "macOS 15.4 arm64",
    });

    expect(url.startsWith(`mailto:${FEEDBACK_EMAIL_ADDRESS}?`)).toBe(true);
    const parsed = new URL(url);
    expect(parsed.searchParams.get("subject")).toBe("BaseDeck feedback");
    expect(parsed.searchParams.get("body")).toBe(
      [
        "",
        "",
        "---",
        "BaseDeck diagnostics",
        "Version: 0.32.0",
        "Channel: stable",
        "OS: macOS 15.4 arm64",
      ].join("\r\n"),
    );
    expect(url).toContain("BaseDeck%20feedback");
    expect(url).toContain("%0D%0A");
    expect(url).not.toContain("+");
  });

  it("normalizes empty feedback values to unknown", () => {
    const url = buildFeedbackMailtoUrl({
      appVersion: "",
      buildChannel: " ",
      osInfo: "",
    });

    const parsed = new URL(url);
    expect(parsed.searchParams.get("body")).toContain(
      "Version: unknown\r\nChannel: unknown\r\nOS: unknown",
    );
  });

  it("percent-encodes reserved characters in diagnostics", () => {
    const url = buildFeedbackMailtoUrl({
      appVersion: "0.32.0-beta+1",
      buildChannel: "preview & test",
      osInfo: "Windows 11? x64",
    });

    expect(url).toContain("0.32.0-beta%2B1");
    expect(url).toContain("preview%20%26%20test");
    expect(url).toContain("Windows%2011%3F%20x64");
  });

  it("formats macOS OS info consistently", () => {
    expect(formatFeedbackOsInfo("darwin", "15.4", "arm64")).toBe(
      "macOS 15.4 arm64",
    );
  });

  it("fills missing OS metadata parts with unknown", () => {
    expect(formatFeedbackOsInfo("linux", "", "")).toBe("Linux unknown unknown");
  });
});
