# Unified Secret Crypto Design

## Problem

BaseDeck currently splits sensitive storage into two models:

- connection secrets are stored as individual Keychain items referenced from `config.json`
- schema-context snapshots are encrypted on disk with a separate AES key stored in Keychain

This creates duplicated crypto flow, duplicated migration logic, and inconsistent authentication behavior.

## Options

### Recommended: one app master key, one envelope format

- Store one AES-256-GCM master key in macOS Keychain
- Fix the Keychain account name to `BaseDeck`
- Encrypt all persisted sensitive data before writing it to `config.json` or schema-context files
- Preserve `requireAuthOnConnect` with an explicit auth gate instead of relying on per-secret Keychain reads

Pros:

- one storage model
- one crypto implementation

Cons:

- a single compromised master key exposes all persisted secrets

### Keep two storage models, share only naming

- Leave connection secrets as Keychain items
- Keep schema-context as file encryption
- Unify service and account naming only

Pros:

- smallest behavioral change

Cons:

- duplicated logic remains
- does not solve the architectural split

### Root key plus derived subkeys

- Store one root key in Keychain
- Derive per-purpose keys for connections and schema-context

Pros:

- smaller blast radius than raw root-key reuse

Cons:

- adds complexity without solving a pressing product problem
- increases crypto surface area without enough payoff

## Selected Design

Use one Keychain-backed master key and one AES-256-GCM envelope format for all persisted sensitive data.

### Key decisions

- Keychain service stays `com.zoubingwu.basedeck`
- Keychain account is fixed to `BaseDeck`
- Connection secrets move into `config.json` as encrypted payloads under `encryptedOptions`
- Schema-context files keep the existing encrypted file format, but use the shared master key loader
- `requireAuthOnConnect` is preserved with an explicit auth gate before decrypting saved connection secrets

## Behavior

### Connect flow

- When `requireAuthOnConnect` is enabled and a saved connection needs decrypted secrets, trigger one explicit auth prompt
- After authorization, decrypt all saved secret fields from `encryptedOptions`

### Test connection flow

- If the user leaves a saved secret field blank and BaseDeck must reuse the stored value, trigger one auth prompt on macOS

## Testing

- Add unit coverage for the shared crypto service
- Add unit coverage for connection-secret migration and decryption
- Keep schema-context persistence tests, but route them through the shared crypto service
