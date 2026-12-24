-- OLT HiSFocus EPON Web Remote Monitoring schema
CREATE TABLE IF NOT EXISTS olt_devices (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  vendor TEXT NOT NULL DEFAULT 'hisfocus',
  model TEXT NOT NULL DEFAULT '2P1G DC Turbo Cooler',
  base_url TEXT NOT NULL,
  login_url TEXT NOT NULL DEFAULT '',
  pon_list_url TEXT NOT NULL DEFAULT '',
  auth_mode TEXT NOT NULL DEFAULT 'form_cookie' CHECK (auth_mode IN ('form_cookie', 'basic', 'none')),
  username TEXT NOT NULL DEFAULT '',
  encrypted_password TEXT NOT NULL DEFAULT '',
  username_field TEXT NOT NULL DEFAULT 'username',
  password_field TEXT NOT NULL DEFAULT 'password',
  extra_login_fields TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  auto_sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sync_interval_minutes INTEGER NOT NULL DEFAULT 10,
  timeout_ms INTEGER NOT NULL DEFAULT 15000,
  rx_warn_threshold_dbm DOUBLE PRECISION NOT NULL DEFAULT -25.0,
  rx_critical_threshold_dbm DOUBLE PRECISION NOT NULL DEFAULT -26.5,
  rx_strong_threshold_dbm DOUBLE PRECISION NOT NULL DEFAULT -8.0,
  total_onus INTEGER NOT NULL DEFAULT 0,
  online_onus INTEGER NOT NULL DEFAULT 0,
  offline_onus INTEGER NOT NULL DEFAULT 0,
  last_test_at TIMESTAMPTZ,
  last_test_status TEXT NOT NULL DEFAULT '',
  last_test_message TEXT NOT NULL DEFAULT '',
  last_sync_at TIMESTAMPTZ,
  last_sync_status TEXT NOT NULL DEFAULT '',
  last_sync_duration_ms INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS olt_onus (
  id SERIAL PRIMARY KEY,
  olt_id INTEGER NOT NULL REFERENCES olt_devices(id) ON DELETE CASCADE,
  onu_id TEXT NOT NULL,
  pon_port TEXT NOT NULL DEFAULT '',
  onu_name TEXT NOT NULL DEFAULT '',
  mac_address TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('online', 'offline', 'unknown')),
  status_raw TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  chip_id TEXT NOT NULL DEFAULT '',
  port_number INTEGER,
  distance_m INTEGER,
  temperature_c DOUBLE PRECISION,
  tx_power_dbm DOUBLE PRECISION,
  rx_power_dbm DOUBLE PRECISION,
  rx_quality TEXT NOT NULL DEFAULT 'unknown' CHECK (rx_quality IN ('good', 'low', 'too_low', 'too_strong', 'offline', 'unknown')),
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  match_method TEXT NOT NULL DEFAULT '',
  last_seen_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(olt_id, onu_id)
);

CREATE INDEX IF NOT EXISTS idx_olt_onus_olt ON olt_onus(olt_id);
CREATE INDEX IF NOT EXISTS idx_olt_onus_mac ON olt_onus(mac_address);
CREATE INDEX IF NOT EXISTS idx_olt_onus_customer ON olt_onus(customer_id);
CREATE INDEX IF NOT EXISTS idx_olt_onus_pon ON olt_onus(olt_id, pon_port);

CREATE TABLE IF NOT EXISTS olt_sync_logs (
  id SERIAL PRIMARY KEY,
  olt_id INTEGER NOT NULL REFERENCES olt_devices(id) ON DELETE CASCADE,
  trigger_source TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'failed')),
  total_parsed INTEGER NOT NULL DEFAULT 0,
  online_count INTEGER NOT NULL DEFAULT 0,
  offline_count INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_olt_sync_logs_olt ON olt_sync_logs(olt_id);
