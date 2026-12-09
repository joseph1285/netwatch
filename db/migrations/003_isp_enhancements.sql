-- NetWatch NOC & Khalifa Billing Enhancement Migration (003)
-- Additive & Rollback-Safe PostgreSQL Migration
-- Covers: Package Archive, Non-Destructive PPPoE Sync, Bank Accounts,
-- Fiber ODC/ODP & Map Coordinates, WA Rate Limiting, GenieACS, & Customer Portal Auth

ALTER TABLE packages ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT '';
ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS fiber_odcs (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  splitter_capacity INTEGER NOT NULL DEFAULT 8,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'maintenance', 'inactive')),
  photo_data_url TEXT NOT NULL DEFAULT '',
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fiber_odps (
  id SERIAL PRIMARY KEY,
  odc_id INTEGER REFERENCES fiber_odcs(id) ON DELETE SET NULL,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  port_capacity INTEGER NOT NULL DEFAULT 8,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'full', 'maintenance', 'inactive')),
  photo_data_url TEXT NOT NULL DEFAULT '',
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE customers ADD COLUMN IF NOT EXISTS odp_id INTEGER REFERENCES fiber_odps(id) ON DELETE SET NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS ont_port TEXT NOT NULL DEFAULT '';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS portal_pin_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS portal_failed_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS portal_locked_until TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS mikrotik_sync_runs (
  id SERIAL PRIMARY KEY,
  router_id INTEGER NOT NULL REFERENCES routers(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'partial', 'failed')),
  total_secrets INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  unmatched_count INTEGER NOT NULL DEFAULT 0,
  online_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT NOT NULL DEFAULT '',
  synced_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mikrotik_pppoe_sync_items (
  id SERIAL PRIMARY KEY,
  router_id INTEGER NOT NULL REFERENCES routers(id) ON DELETE CASCADE,
  sync_run_id INTEGER REFERENCES mikrotik_sync_runs(id) ON DELETE SET NULL,
  pppoe_username TEXT NOT NULL,
  secret_id TEXT NOT NULL DEFAULT '',
  connection_status TEXT NOT NULL DEFAULT 'offline' CHECK (connection_status IN ('online', 'offline')),
  ip_address TEXT NOT NULL DEFAULT '',
  mac_address TEXT NOT NULL DEFAULT '',
  uptime TEXT NOT NULL DEFAULT '',
  service_profile TEXT NOT NULL DEFAULT '',
  router_comment TEXT NOT NULL DEFAULT '',
  disabled BOOLEAN NOT NULL DEFAULT FALSE,
  matched_customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  last_seen_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(router_id, pppoe_username)
);

CREATE TABLE IF NOT EXISTS whatsapp_rate_config (
  id INTEGER PRIMARY KEY DEFAULT 1,
  max_per_batch INTEGER NOT NULL DEFAULT 20,
  delay_per_message_ms INTEGER NOT NULL DEFAULT 3500,
  delay_per_batch_ms INTEGER NOT NULL DEFAULT 15000,
  max_per_minute INTEGER NOT NULL DEFAULT 15,
  max_per_hour INTEGER NOT NULL DEFAULT 200,
  daily_cap INTEGER NOT NULL DEFAULT 1000,
  max_retries INTEGER NOT NULL DEFAULT 3,
  retry_delay_sec INTEGER NOT NULL DEFAULT 60,
  send_start_hour TEXT NOT NULL DEFAULT '07:00',
  send_end_hour TEXT NOT NULL DEFAULT '21:00',
  resend_cooldown_minutes INTEGER NOT NULL DEFAULT 30,
  queue_paused BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS batch_id TEXT NOT NULL DEFAULT '';
ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ;
ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_wa_messages_idempotency ON whatsapp_messages(idempotency_key);

CREATE TABLE IF NOT EXISTS genieacs_config (
  id INTEGER PRIMARY KEY DEFAULT 1,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  acs_url TEXT NOT NULL DEFAULT '',
  nbi_url TEXT NOT NULL DEFAULT '',
  connection_request_url TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  encrypted_password TEXT NOT NULL DEFAULT '',
  encrypted_api_token TEXT NOT NULL DEFAULT '',
  connection_req_username TEXT NOT NULL DEFAULT '',
  encrypted_connection_req_password TEXT NOT NULL DEFAULT '',
  sync_interval_minutes INTEGER NOT NULL DEFAULT 30,
  timeout_ms INTEGER NOT NULL DEFAULT 10000,
  max_retries INTEGER NOT NULL DEFAULT 2,
  param_ssid TEXT NOT NULL DEFAULT 'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID',
  param_wifi_password TEXT NOT NULL DEFAULT 'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.KeyPassphrase',
  param_pppoe_username TEXT NOT NULL DEFAULT 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Username',
  last_sync_at TIMESTAMPTZ,
  last_error TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS genieacs_devices (
  id SERIAL PRIMARY KEY,
  device_id TEXT NOT NULL UNIQUE,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  serial_number TEXT NOT NULL DEFAULT '',
  oui TEXT NOT NULL DEFAULT '',
  product_class TEXT NOT NULL DEFAULT '',
  manufacturer TEXT NOT NULL DEFAULT '',
  model_name TEXT NOT NULL DEFAULT '',
  hardware_version TEXT NOT NULL DEFAULT '',
  software_version TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  mac_address TEXT NOT NULL DEFAULT '',
  pppoe_username TEXT NOT NULL DEFAULT '',
  wifi_ssid TEXT NOT NULL DEFAULT '',
  rx_power TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('online', 'offline', 'unknown')),
  last_inform_at TIMESTAMPTZ,
  raw_summary_json TEXT NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_genieacs_devices_cust ON genieacs_devices(customer_id);
CREATE INDEX IF NOT EXISTS idx_genieacs_devices_pppoe ON genieacs_devices(pppoe_username);

CREATE TABLE IF NOT EXISTS genieacs_wifi_logs (
  id SERIAL PRIMARY KEY,
  genieacs_device_id TEXT NOT NULL,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  new_ssid TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('success', 'pending', 'failed')),
  error_message TEXT NOT NULL DEFAULT '',
  requested_by TEXT NOT NULL DEFAULT 'customer',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customer_portal_otps (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  phone_normalized TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
