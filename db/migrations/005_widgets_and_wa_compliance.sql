-- 005: Dashboard Widget Preferences & WhatsApp Meta Compliance Fields (PostgreSQL)

ALTER TABLE customers ADD COLUMN IF NOT EXISTS whatsapp_opt_in INTEGER NOT NULL DEFAULT 1;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS whatsapp_opted_out_at TEXT;

ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS payment_id INTEGER REFERENCES payments(id) ON DELETE SET NULL;
ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 3;
ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS meta_template_name TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS dashboard_widget_preferences (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dashboard_key TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, dashboard_key)
);

CREATE INDEX IF NOT EXISTS idx_dashboard_widgets_user
  ON dashboard_widget_preferences(user_id, dashboard_key);
