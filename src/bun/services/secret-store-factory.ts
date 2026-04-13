import { MacOSKeychainSecretStore } from "./macos-keychain-secret-store";
import type { SecretStore } from "./secret-store";
import { WindowsCredentialSecretStore } from "./windows-credential-secret-store";

export function supportsSystemSecretStore(
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "darwin" || platform === "win32";
}

export function createSecretStore(
  platform: NodeJS.Platform = process.platform,
): SecretStore | null {
  if (platform === "darwin") {
    return new MacOSKeychainSecretStore();
  }

  if (platform === "win32") {
    return new WindowsCredentialSecretStore();
  }

  return null;
}
