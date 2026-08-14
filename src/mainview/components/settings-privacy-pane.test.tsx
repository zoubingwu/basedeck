import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsPrivacyPane } from "./SettingsPrivacyPane";

describe("SettingsPrivacyPane", () => {
  it("explains optional usage statistics and exposes disable and reset controls", () => {
    const html = renderToStaticMarkup(
      <SettingsPrivacyPane
        enabled={true}
        isLoading={false}
        pendingAction={null}
        onEnabledChange={() => {}}
        onResetInstallationId={() => {}}
      />,
    );

    expect(html).toContain('data-testid="settings-privacy-pane"');
    expect(html).toContain("Share optional usage statistics");
    expect(html).toContain("attempts to send");
    expect(html).toContain("random installation ID");
    expect(html).toContain("pseudonymous ID");
    expect(html).toContain("Reset random ID");
    expect(html).toContain('data-state="checked"');
  });
});
