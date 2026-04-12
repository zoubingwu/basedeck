export class DevFlagsService {
  private bypassLicenseChecks = false;

  isLicenseCheckBypassed(): boolean {
    return this.bypassLicenseChecks;
  }

  toggleLicenseCheckBypass(): boolean {
    this.bypassLicenseChecks = !this.bypassLicenseChecks;
    return this.bypassLicenseChecks;
  }
}
