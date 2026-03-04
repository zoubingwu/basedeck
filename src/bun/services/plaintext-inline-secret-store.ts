import {
  type SecretDeleteInput,
  type SecretGetInput,
  type SecretSetInput,
  type SecretStore,
  SecretStoreError,
} from "./secret-store";

export class PlaintextInlineSecretStore implements SecretStore {
  isSupported(): boolean {
    return false;
  }

  async setSecret(_input: SecretSetInput): Promise<void> {
    throw new SecretStoreError(
      "SECRET_STORE_UNAVAILABLE",
      "external secret store is not available on this platform",
    );
  }

  async getSecret(_input: SecretGetInput): Promise<string> {
    throw new SecretStoreError(
      "SECRET_STORE_UNAVAILABLE",
      "external secret store is not available on this platform",
    );
  }

  async deleteSecret(_input: SecretDeleteInput): Promise<void> {
    throw new SecretStoreError(
      "SECRET_STORE_UNAVAILABLE",
      "external secret store is not available on this platform",
    );
  }
}
