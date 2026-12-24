-- Telegram offline / disconnect alerts for PPPoE and Static IP customers
CREATE TABLE IF NOT EXISTS customer_offline_alert_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  channel_id INTEGER REFERENCES notification_channels(id) ON DELETE SET NULL,
  monitor_pppoe BOOLEAN NOT NULL DEFAULT TRUE,
  monitor_static_ip BOOLEAN NOT NULL DEFAULT TRUE,
  notify_recovery BOOLEAN NOT NULL DEFAULT TRUE,
  ignore_isolated BOOLEAN NOT NULL DEFAULT TRUE,
  auto_sync_mikrotik BOOLEAN NOT NULL DEFAULT TRUE,
  grace_period_minutes INTEGER NOT NULL DEFAULT 3,
  cooldown_minutes INTEGER NOT NULL DEFAULT 0,
  mass_outage_threshold INTEGER NOT NULL DEFAULT 5,
  check_interval_seconds INTEGER NOT NULL DEFAULT 60,
  last_check_at TIMESTAMPTZ,
  last_error TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customer_offline_alert_state (
  customer_id INTEGER PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  last_status TEXT NOT NULL DEFAULT 'unknown',
  offline_since_at TIMESTAMPTZ,
  alerted_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO customer_offline_alert_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
