-- Forward-only D1 migration. Any rollback must be a new migration.

CREATE TABLE IF NOT EXISTS telemetry_download_daily (
  day TEXT NOT NULL,
  version TEXT NOT NULL,
  asset TEXT NOT NULL,
  platform TEXT NOT NULL,
  country TEXT NOT NULL,
  region_code TEXT NOT NULL,
  download_count INTEGER NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (day, version, asset, platform, country, region_code)
);

CREATE INDEX IF NOT EXISTS idx_telemetry_download_daily_day_platform
  ON telemetry_download_daily(day DESC, platform);

CREATE INDEX IF NOT EXISTS idx_telemetry_download_daily_day_geo
  ON telemetry_download_daily(day DESC, country, region_code);

CREATE TABLE IF NOT EXISTS telemetry_installations (
  installation_hash TEXT PRIMARY KEY CHECK (length(installation_hash) = 64),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  first_version TEXT NOT NULL,
  current_version TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('darwin', 'win32', 'linux')),
  arch TEXT NOT NULL,
  country TEXT NOT NULL,
  region_code TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_telemetry_installations_last_seen_at
  ON telemetry_installations(last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_telemetry_installations_platform_last_seen_at
  ON telemetry_installations(platform, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_telemetry_installations_geo_last_seen_at
  ON telemetry_installations(country, region_code, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS telemetry_daily_active (
  day TEXT NOT NULL,
  installation_hash TEXT NOT NULL CHECK (length(installation_hash) = 64),
  app_version TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('darwin', 'win32', 'linux')),
  arch TEXT NOT NULL,
  country TEXT NOT NULL,
  region_code TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (day, installation_hash)
);

CREATE INDEX IF NOT EXISTS idx_telemetry_daily_active_day_platform
  ON telemetry_daily_active(day DESC, platform);

CREATE INDEX IF NOT EXISTS idx_telemetry_daily_active_day_geo
  ON telemetry_daily_active(day DESC, country, region_code);
