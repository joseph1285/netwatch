-- NetWatch NOC & Khalifa Billing — GenieACS Complete ONT Management Migration (004)
-- Safe additive migration: preserves existing genieacs_config, genieacs_devices, customers, and relations.

ALTER TABLE customers ADD COLUMN IF NOT EXISTS ont_serial TEXT NOT NULL DEFAULT '';

ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS auth_method TEXT NOT NULL DEFAULT 'none';
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS auto_sync_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS sync_batch_limit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS sync_schedule TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS last_test_at TIMESTAMPTZ;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS last_test_status TEXT NOT NULL DEFAULT 'untested';
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS last_test_http_status INTEGER;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS last_test_message TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS last_sync_duration_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS last_sync_updated_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS last_sync_new_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS last_sync_failed_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS last_sync_not_found_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS rx_warn_threshold_dbm DOUBLE PRECISION NOT NULL DEFAULT -25.0;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS rx_critical_threshold_dbm DOUBLE PRECISION NOT NULL DEFAULT -28.0;
ALTER TABLE genieacs_config ADD COLUMN IF NOT EXISTS rx_stale_minutes INTEGER NOT NULL DEFAULT 60;

ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS firmware_version TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS wan_status TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS rx_power_dbm DOUBLE PRECISION;
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS tx_power_dbm DOUBLE PRECISION;
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS rx_power_updated_at TIMESTAMPTZ;
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS wifi_security_mode TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS wifi_channel TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS wifi_band TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS wifi_enabled BOOLEAN;
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS wifi_clients_count INTEGER;
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS device_tag TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS location_note TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS odc_id INTEGER REFERENCES fiber_odcs(id) ON DELETE SET NULL;
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS odp_id INTEGER REFERENCES fiber_odps(id) ON DELETE SET NULL;
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS odp_port TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS last_reboot_at TIMESTAMPTZ;
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS last_reboot_status TEXT NOT NULL DEFAULT '';
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS has_issue BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE genieacs_devices ADD COLUMN IF NOT EXISTS issue_summary TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_genieacs_devices_serial ON genieacs_devices(serial_number);
CREATE INDEX IF NOT EXISTS idx_genieacs_devices_odp ON genieacs_devices(odp_id);

CREATE TABLE IF NOT EXISTS genieacs_activity_logs (
  id SERIAL PRIMARY KEY,
  genieacs_device_id TEXT NOT NULL DEFAULT '',
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  action_type TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'pending', 'failed')),
  http_status INTEGER,
  error_message TEXT NOT NULL DEFAULT '',
  actor_username TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_genieacs_activity_device ON genieacs_activity_logs(genieacs_device_id);
CREATE INDEX IF NOT EXISTS idx_genieacs_activity_created ON genieacs_activity_logs(created_at DESC);
