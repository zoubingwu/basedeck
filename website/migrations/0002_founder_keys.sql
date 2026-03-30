CREATE TABLE IF NOT EXISTS founder_keys (
  id TEXT PRIMARY KEY,
  license_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  activation_limit INTEGER NOT NULL DEFAULT 1,
  granted_to TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_founder_keys_license_key
  ON founder_keys(license_key);

CREATE TABLE IF NOT EXISTS founder_key_activations (
  id TEXT PRIMARY KEY,
  founder_key_id TEXT NOT NULL,
  instance_id TEXT NOT NULL UNIQUE,
  device_fingerprint TEXT NOT NULL,
  device_name TEXT,
  platform TEXT NOT NULL,
  activated_at TEXT NOT NULL,
  last_validated_at TEXT,
  deactivated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_founder_key_activations_founder_key_active
  ON founder_key_activations(founder_key_id, deactivated_at);

CREATE INDEX IF NOT EXISTS idx_founder_key_activations_reuse
  ON founder_key_activations(
    founder_key_id,
    device_fingerprint,
    platform,
    deactivated_at
  );

CREATE INDEX IF NOT EXISTS idx_founder_key_activations_instance_id
  ON founder_key_activations(instance_id);
