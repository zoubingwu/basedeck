import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsLicensePane } from "./SettingsLicensePane";

describe("SettingsLicensePane", () => {
  it("renders the founder badge and hides Lost key for founder licenses", () => {
    const html = renderToStaticMarkup(
      <SettingsLicensePane
        licenseState={{
          tier: "pro",
          status: "active",
          licenseKey: "founder-key",
          instanceId: "founder-instance-1",
          updatesUntil: null,
          lastValidatedAt: null,
          currentVersionAllowed: true,
          licenseSource: "founder",
          isLifetime: true,
          devBypassesLicenseChecks: false,
        }}
        licenseKey="founder-key"
        licenseAction={null}
        isOpeningLostKey={false}
        onLicenseKeyChange={() => {}}
        onActivate={() => {}}
        onDeactivate={() => {}}
        onOpenLostKey={() => {}}
      />,
    );

    expect(html).toContain("Early Supporter");
    expect(html).toContain("Supporter key");
    expect(html).toContain("Activate Supporter Key");
    expect(html).not.toContain("Lost key?");
    expect(html).not.toContain("Pro");
  });
});
