export type SecretStoreErrorCode =
  | "SECRET_AUTH_CANCELLED"
  | "SECRET_NOT_FOUND"
  | "SECRET_STORE_UNAVAILABLE"
  | "SECRET_STORE_INTERNAL";

export interface SecretSetInput {
  service: string;
  account: string;
  value: string;
}

export interface SecretGetInput {
  service: string;
  account: string;
  reason: string;
  requestAuthPrompt?: boolean;
}

export interface SecretDeleteInput {
  service: string;
  account: string;
}

export interface SecretStore {
  isSupported(): boolean;
  setSecret(input: SecretSetInput): Promise<void>;
  getSecret(input: SecretGetInput): Promise<string>;
  deleteSecret(input: SecretDeleteInput): Promise<void>;
}

export class SecretStoreError extends Error {
  readonly code: SecretStoreErrorCode;

  constructor(code: SecretStoreErrorCode, message: string) {
    super(message);
    this.name = "SecretStoreError";
    this.code = code;
  }
}
