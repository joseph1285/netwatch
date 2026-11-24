-- NetWatch Enterprise Network Monitoring
-- PostgreSQL + TimescaleDB On-Premise Schema Migration (001)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. RBAC & Identity
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS permissions (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

-- 2. Device Groups & Inventory
CREATE TABLE IF NOT EXISTS device_groups (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#3B82F6',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS devices (
  id SERIAL PRIMARY KEY,
  group_id INTEGER REFERENCES device_groups(id) ON DELETE SET NULL,
  device_name TEXT NOT NULL,
  hostname TEXT NOT NULL DEFAULT '',
  management_ip TEXT NOT NULL,
  mac_address TEXT NOT NULL DEFAULT '',
  vendor TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  operating_system TEXT NOT NULL DEFAULT '',
  device_type TEXT NOT NULL CHECK (device_type IN ('mikrotik_router', 'mikrotik_switch', 'linux_server')),
  topology_role TEXT NOT NULL DEFAULT 'access_router' CHECK (topology_role IN ('core_router', 'distribution_router', 'access_router', 'linux_server')),
  location TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  monitoring_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  monitoring_protocol TEXT NOT NULL DEFAULT 'icmp',
  ping_interval_sec INTEGER NOT NULL DEFAULT 15,
  poll_interval_sec INTEGER NOT NULL DEFAULT 30,
  ping_timeout_ms INTEGER NOT NULL DEFAULT 2000,
  ping_retries INTEGER NOT NULL DEFAULT 2,
  failure_threshold INTEGER NOT NULL DEFAULT 3,
  status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (status IN ('UP', 'DEGRADED', 'DOWN', 'UNKNOWN')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_seen TIMESTAMPTZ,
  uptime_seconds BIGINT NOT NULL DEFAULT 0,
  cpu_cores INTEGER NOT NULL DEFAULT 0,
  total_memory_bytes BIGINT NOT NULL DEFAULT 0,
  cpu_usage DOUBLE PRECISION,
  ram_usage DOUBLE PRECISION,
  disk_usage DOUBLE PRECISION,
  latency_ms DOUBLE PRECISION,
  packet_loss DOUBLE PRECISION,
  rx_bps DOUBLE PRECISION NOT NULL DEFAULT 0,
  tx_bps DOUBLE PRECISION NOT NULL DEFAULT 0,
  board_name TEXT NOT NULL DEFAULT '',
  serial_number TEXT NOT NULL DEFAULT '',
  kernel_version TEXT NOT NULL DEFAULT '',
  cpu_temp_c DOUBLE PRECISION,
  pppoe_total INTEGER NOT NULL DEFAULT 0,
  pppoe_active INTEGER NOT NULL DEFAULT 0,
  pppoe_inactive INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE devices ADD COLUMN IF NOT EXISTS pppoe_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS pppoe_active INTEGER NOT NULL DEFAULT 0;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS pppoe_inactive INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_devices_ip ON devices(management_ip);
CREATE INDEX IF NOT EXISTS idx_devices_type ON devices(device_type);
CREATE INDEX IF NOT EXISTS idx_devices_status ON devices(status);
CREATE INDEX IF NOT EXISTS idx_devices_group ON devices(group_id);

-- 3. Encrypted Credential Vault (AES-256-GCM encrypted payload)
CREATE TABLE IF NOT EXISTS device_credentials (
  id SERIAL PRIMARY KEY,
  device_id INTEGER NOT NULL UNIQUE REFERENCES devices(id) ON DELETE CASCADE,
  protocol TEXT NOT NULL DEFAULT 'icmp',
  port INTEGER NOT NULL DEFAULT 0,
  username TEXT NOT NULL DEFAULT '',
  encrypted_password TEXT NOT NULL DEFAULT '',
  encrypted_private_key TEXT NOT NULL DEFAULT '',
  snmp_version TEXT NOT NULL DEFAULT 'v2c',
  encrypted_snmp_community TEXT NOT NULL DEFAULT '',
  snmp_v3_security_level TEXT NOT NULL DEFAULT 'authPriv',
  snmp_v3_auth_proto TEXT NOT NULL DEFAULT 'SHA',
  encrypted_snmp_v3_auth_pass TEXT NOT NULL DEFAULT '',
  snmp_v3_priv_proto TEXT NOT NULL DEFAULT 'AES',
  encrypted_snmp_v3_priv_pass TEXT NOT NULL DEFAULT '',
  node_exporter_url TEXT NOT NULL DEFAULT '',
  use_tls BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Device Interfaces
CREATE TABLE IF NOT EXISTS interfaces (
  id SERIAL PRIMARY KEY,
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  if_index INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  if_type TEXT NOT NULL DEFAULT 'ether',
  mac_address TEXT NOT NULL DEFAULT '',
  speed_bps BIGINT NOT NULL DEFAULT 0,
  admin_status TEXT NOT NULL DEFAULT 'up',
  oper_status TEXT NOT NULL DEFAULT 'unknown',
  monitored BOOLEAN NOT NULL DEFAULT TRUE,
  last_rx_bytes BIGINT,
  last_tx_bytes BIGINT,
  last_counter_at TIMESTAMPTZ,
  rx_bps DOUBLE PRECISION NOT NULL DEFAULT 0,
  tx_bps DOUBLE PRECISION NOT NULL DEFAULT 0,
  rx_packets BIGINT NOT NULL DEFAULT 0,
  tx_packets BIGINT NOT NULL DEFAULT 0,
  rx_errors BIGINT NOT NULL DEFAULT 0,
  tx_errors BIGINT NOT NULL DEFAULT 0,
  rx_drops BIGINT NOT NULL DEFAULT 0,
  tx_drops BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(device_id, name)
);

CREATE INDEX IF NOT EXISTS idx_interfaces_device ON interfaces(device_id);

-- 5. Time-Series Metrics Tables
CREATE TABLE IF NOT EXISTS device_metrics (
  time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  cpu_usage DOUBLE PRECISION,
  ram_usage DOUBLE PRECISION,
  ram_used_bytes BIGINT,
  ram_total_bytes BIGINT,
  swap_usage DOUBLE PRECISION,
  disk_usage DOUBLE PRECISION,
  disk_used_bytes BIGINT,
  disk_total_bytes BIGINT,
  load_avg_1m DOUBLE PRECISION,
  load_avg_5m DOUBLE PRECISION,
  load_avg_15m DOUBLE PRECISION,
  cpu_temp_c DOUBLE PRECISION,
  uptime_seconds BIGINT,
  rx_bps DOUBLE PRECISION NOT NULL DEFAULT 0,
  tx_bps DOUBLE PRECISION NOT NULL DEFAULT 0,
  pppoe_total INTEGER,
  pppoe_active INTEGER,
  pppoe_inactive INTEGER
);

ALTER TABLE device_metrics ADD COLUMN IF NOT EXISTS pppoe_total INTEGER;
ALTER TABLE device_metrics ADD COLUMN IF NOT EXISTS pppoe_active INTEGER;
ALTER TABLE device_metrics ADD COLUMN IF NOT EXISTS pppoe_inactive INTEGER;

CREATE INDEX IF NOT EXISTS idx_device_metrics_dev_time ON device_metrics(device_id, time DESC);

CREATE TABLE IF NOT EXISTS interface_metrics (
  time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  interface_id INTEGER NOT NULL REFERENCES interfaces(id) ON DELETE CASCADE,
  rx_bps DOUBLE PRECISION NOT NULL DEFAULT 0,
  tx_bps DOUBLE PRECISION NOT NULL DEFAULT 0,
  rx_packets BIGINT NOT NULL DEFAULT 0,
  tx_packets BIGINT NOT NULL DEFAULT 0,
  rx_errors BIGINT NOT NULL DEFAULT 0,
  tx_errors BIGINT NOT NULL DEFAULT 0,
  rx_drops BIGINT NOT NULL DEFAULT 0,
  tx_drops BIGINT NOT NULL DEFAULT 0,
  oper_status TEXT NOT NULL DEFAULT 'up'
);

CREATE INDEX IF NOT EXISTS idx_interface_metrics_iface_time ON interface_metrics(interface_id, time DESC);

CREATE TABLE IF NOT EXISTS ping_metrics (
  time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  latency_ms DOUBLE PRECISION,
  min_latency_ms DOUBLE PRECISION,
  max_latency_ms DOUBLE PRECISION,
  packet_loss DOUBLE PRECISION NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_ping_metrics_dev_time ON ping_metrics(device_id, time DESC);

-- 6. Network Topology
CREATE TABLE IF NOT EXISTS network_links (
  id SERIAL PRIMARY KEY,
  source_device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  target_device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  source_interface TEXT NOT NULL DEFAULT 'ether1',
  target_interface TEXT NOT NULL DEFAULT 'ether1',
  bandwidth_bps BIGINT NOT NULL DEFAULT 1000000000,
  label TEXT NOT NULL DEFAULT '',
  link_status TEXT NOT NULL DEFAULT 'UP' CHECK (link_status IN ('UP', 'DEGRADED', 'DOWN', 'UNKNOWN')),
  discovery_mode TEXT NOT NULL DEFAULT 'manual' CHECK (discovery_mode IN ('manual', 'auto')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS topology_layouts (
  device_id INTEGER PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  pos_x DOUBLE PRECISION NOT NULL DEFAULT 0,
  pos_y DOUBLE PRECISION NOT NULL DEFAULT 0,
  group_label TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Monitoring Jobs & Logs
CREATE TABLE IF NOT EXISTS monitoring_jobs (
  id SERIAL PRIMARY KEY,
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL,
  status TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error_message TEXT NOT NULL DEFAULT '',
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_monitoring_jobs_dev ON monitoring_jobs(device_id, executed_at DESC);

CREATE TABLE IF NOT EXISTS monitoring_logs (
  id SERIAL PRIMARY KEY,
  device_id INTEGER REFERENCES devices(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('INFO', 'WARN', 'ERROR')),
  collector TEXT NOT NULL,
  message TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_monitoring_logs_created ON monitoring_logs(created_at DESC);

-- 8. Alert Engine & Notifications
CREATE TABLE IF NOT EXISTS alert_rules (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  metric_type TEXT NOT NULL,
  device_type TEXT NOT NULL DEFAULT 'all',
  warning_threshold DOUBLE PRECISION,
  critical_threshold DOUBLE PRECISION,
  comparison TEXT NOT NULL DEFAULT 'gt',
  consecutive_breaches INTEGER NOT NULL DEFAULT 2,
  cooldown_seconds INTEGER NOT NULL DEFAULT 300,
  escalation_minutes INTEGER NOT NULL DEFAULT 15,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  notify_recovery BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS alerts (
  id SERIAL PRIMARY KEY,
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  rule_id INTEGER REFERENCES alert_rules(id) ON DELETE SET NULL,
  dedup_key TEXT NOT NULL,
  alert_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'INFO')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ACKNOWLEDGED', 'RESOLVED')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  metric_value DOUBLE PRECISION,
  threshold_value DOUBLE PRECISION,
  occurrence_count INTEGER NOT NULL DEFAULT 1,
  escalated BOOLEAN NOT NULL DEFAULT FALSE,
  acknowledged_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  last_notified_at TIMESTAMPTZ,
  triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);
CREATE INDEX IF NOT EXISTS idx_alerts_dedup ON alerts(dedup_key, status);

CREATE TABLE IF NOT EXISTS notification_channels (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  channel_type TEXT NOT NULL CHECK (channel_type IN ('telegram', 'smtp')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  encrypted_config TEXT NOT NULL,
  min_severity TEXT NOT NULL DEFAULT 'MEDIUM',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notification_logs (
  id SERIAL PRIMARY KEY,
  alert_id INTEGER REFERENCES alerts(id) ON DELETE SET NULL,
  channel_id INTEGER REFERENCES notification_channels(id) ON DELETE SET NULL,
  channel_type TEXT NOT NULL,
  recipient TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('SENT', 'FAILED', 'QUEUED')),
  error_message TEXT NOT NULL DEFAULT '',
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Audit Logs & System Settings
CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9b. External Network Latency Targets (DNS, Social Media, Custom IPs)
CREATE TABLE IF NOT EXISTS latency_targets (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  host TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'custom' CHECK (category IN ('dns', 'social_media', 'custom')),
  probe_method TEXT NOT NULL DEFAULT 'auto' CHECK (probe_method IN ('auto', 'icmp', 'tcp')),
  port INTEGER NOT NULL DEFAULT 443,
  interval_sec INTEGER NOT NULL DEFAULT 15,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (status IN ('UP', 'DEGRADED', 'DOWN', 'UNKNOWN')),
  latency_ms DOUBLE PRECISION,
  min_latency_ms DOUBLE PRECISION,
  max_latency_ms DOUBLE PRECISION,
  packet_loss DOUBLE PRECISION NOT NULL DEFAULT 0,
  last_method TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  last_checked TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS latency_target_metrics (
  time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  target_id INTEGER NOT NULL REFERENCES latency_targets(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  latency_ms DOUBLE PRECISION,
  min_latency_ms DOUBLE PRECISION,
  max_latency_ms DOUBLE PRECISION,
  packet_loss DOUBLE PRECISION NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_latency_target_metrics_time ON latency_target_metrics(target_id, time DESC);

-- 9c. MikroTik PPPoE User Directory & Live Session State
CREATE TABLE IF NOT EXISTS mikrotik_pppoe_users (
  id SERIAL PRIMARY KEY,
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  service TEXT NOT NULL DEFAULT 'pppoe',
  profile TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'inactive')),
  disabled BOOLEAN NOT NULL DEFAULT FALSE,
  ip_address TEXT NOT NULL DEFAULT '',
  caller_id TEXT NOT NULL DEFAULT '',
  uptime TEXT NOT NULL DEFAULT '',
  last_logged_out TEXT NOT NULL DEFAULT '',
  comment TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(device_id, username)
);

CREATE INDEX IF NOT EXISTS idx_mikrotik_pppoe_dev_status ON mikrotik_pppoe_users(device_id, status);

-- 10. Optional TimescaleDB Hypertables, Compression, Retention & Continuous Aggregates
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') THEN
    CREATE EXTENSION IF NOT EXISTS timescaledb;
    PERFORM create_hypertable('device_metrics', 'time', if_not_exists => TRUE, chunk_time_interval => INTERVAL '1 day');
    PERFORM create_hypertable('interface_metrics', 'time', if_not_exists => TRUE, chunk_time_interval => INTERVAL '1 day');
    PERFORM create_hypertable('ping_metrics', 'time', if_not_exists => TRUE, chunk_time_interval => INTERVAL '1 day');
    PERFORM create_hypertable('latency_target_metrics', 'time', if_not_exists => TRUE, chunk_time_interval => INTERVAL '1 day');

    -- Compression policies
    ALTER TABLE device_metrics SET (timescaledb.compress, timescaledb.compress_segmentby = 'device_id');
    ALTER TABLE interface_metrics SET (timescaledb.compress, timescaledb.compress_segmentby = 'interface_id');
    ALTER TABLE ping_metrics SET (timescaledb.compress, timescaledb.compress_segmentby = 'device_id');
    ALTER TABLE latency_target_metrics SET (timescaledb.compress, timescaledb.compress_segmentby = 'target_id');

    PERFORM add_compression_policy('device_metrics', INTERVAL '7 days', if_not_exists => TRUE);
    PERFORM add_compression_policy('interface_metrics', INTERVAL '7 days', if_not_exists => TRUE);
    PERFORM add_compression_policy('ping_metrics', INTERVAL '7 days', if_not_exists => TRUE);
    PERFORM add_compression_policy('latency_target_metrics', INTERVAL '7 days', if_not_exists => TRUE);

    -- Retention policies (30 days default)
    PERFORM add_retention_policy('device_metrics', INTERVAL '30 days', if_not_exists => TRUE);
    PERFORM add_retention_policy('interface_metrics', INTERVAL '30 days', if_not_exists => TRUE);
    PERFORM add_retention_policy('ping_metrics', INTERVAL '30 days', if_not_exists => TRUE);
    PERFORM add_retention_policy('latency_target_metrics', INTERVAL '30 days', if_not_exists => TRUE);
  END IF;
END $$;
