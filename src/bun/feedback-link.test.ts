import { describe, expect, it } from "bun:test";
import { buildFeedbackIssueUrl, formatFeedbackOsInfo } from "./feedback-link";

describe("feedback link helpers", () => {
  it("builds a GitHub feedback issue URL with expected fields", () => {
    const url = buildFeedbackIssueUrl({
      appVersion: "0.32.0",
      buildChannel: "stable",
      osInfo: "macOS 15.4 arm64",
    });

    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(
      "https://github.com/zoubingwu/basedeck-releases/issues/new",
    );
    expect(parsed.searchParams.get("template")).toBe("feedback.yml");
    expect(parsed.searchParams.get("app_version")).toBe("0.32.0");
    expect(parsed.searchParams.get("build_channel")).toBe("stable");
    expect(parsed.searchParams.get("os_info")).toBe("macOS 15.4 arm64");
  });

  it("normalizes empty feedback values to unknown", () => {
    const url = buildFeedbackIssueUrl({
      appVersion: "",
      buildChannel: " ",
      osInfo: "",
    });

    const parsed = new URL(url);
    expect(parsed.searchParams.get("app_version")).toBe("unknown");
    expect(parsed.searchParams.get("build_channel")).toBe("unknown");
    expect(parsed.searchParams.get("os_info")).toBe("unknown");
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
