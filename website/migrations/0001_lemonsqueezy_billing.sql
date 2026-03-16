CREATE TABLE IF NOT EXISTS billing_webhook_events (
  id TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  processing_error TEXT,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS billing_orders (
  lemon_order_id INTEGER PRIMARY KEY,
  order_identifier TEXT NOT NULL UNIQUE,
  store_id INTEGER,
  customer_name TEXT,
  customer_email TEXT NOT NULL,
  customer_id INTEGER,
  product_id INTEGER NOT NULL,
  variant_id INTEGER NOT NULL,
  status TEXT NOT NULL,
  refunded INTEGER NOT NULL DEFAULT 0,
  purchased_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  raw_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_billing_orders_customer_email
  ON billing_orders(customer_email);

CREATE TABLE IF NOT EXISTS licenses (
  lemon_license_id INTEGER PRIMARY KEY,
  lemon_order_id INTEGER,
  lemon_order_item_id INTEGER,
  lemon_product_id INTEGER NOT NULL,
  lemon_variant_id INTEGER NOT NULL,
  customer_email TEXT NOT NULL,
  customer_id INTEGER,
  license_key TEXT NOT NULL UNIQUE,
  activation_limit INTEGER NOT NULL DEFAULT 1,
  instances_count INTEGER NOT NULL DEFAULT 0,
  lemon_status TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  local_status TEXT NOT NULL,
  purchased_at TEXT NOT NULL,
  updates_until TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  raw_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_licenses_customer_email
  ON licenses(customer_email);

CREATE INDEX IF NOT EXISTS idx_licenses_order_id
  ON licenses(lemon_order_id);

CREATE TABLE IF NOT EXISTS license_instances (
  id TEXT PRIMARY KEY,
  lemon_instance_id TEXT NOT NULL UNIQUE,
  lemon_license_id INTEGER NOT NULL,
  instance_name TEXT,
  device_name TEXT,
  device_fingerprint TEXT NOT NULL,
  platform TEXT NOT NULL,
  activated_at TEXT NOT NULL,
  last_validated_at TEXT,
  deactivated_at TEXT,
  raw_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_license_instances_license_id
  ON license_instances(lemon_license_id);

CREATE TABLE IF NOT EXISTS app_releases (
  tag_name TEXT PRIMARY KEY,
  version TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL,
  is_prerelease INTEGER NOT NULL DEFAULT 0,
  published_at TEXT NOT NULL,
  release_url TEXT NOT NULL,
  title TEXT,
  notes TEXT,
  assets_json TEXT NOT NULL,
  source_created_at TEXT NOT NULL,
  source_updated_at TEXT NOT NULL,
  last_synced_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_releases_channel_published_at
  ON app_releases(channel, published_at DESC);
