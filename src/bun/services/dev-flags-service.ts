export class DevFlagsService {
  private unlockProLimits = false;

  isProLimitsUnlocked(): boolean {
    return this.unlockProLimits;
  }

  toggleProLimits(): boolean {
    this.unlockProLimits = !this.unlockProLimits;
    return this.unlockProLimits;
  }
}
