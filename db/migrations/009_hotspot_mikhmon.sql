-- NetWatch & Khalifa GST Billing: Hotspot MikroTik (Mikhmon-class) Schema

CREATE TABLE IF NOT EXISTS hotspot_settings (
  id SERIAL PRIMARY KEY,
  router_id INTEGER NOT NULL UNIQUE REFERENCES routers(id) ON DELETE CASCADE,
  hotspot_login_url TEXT NOT NULL DEFAULT 'http://hotspot.local/login',
  hotspot_dns_name TEXT NOT NULL DEFAULT 'hotspot.local',
  default_server TEXT NOT NULL DEFAULT 'all',
  default_profile TEXT NOT NULL DEFAULT 'default',
  currency TEXT NOT NULL DEFAULT 'Rp',
  polling_interval_sec INTEGER NOT NULL DEFAULT 5,
  qr_mode TEXT NOT NULL DEFAULT 'safe_bridge',
  qr_redirect_dst TEXT NOT NULL DEFAULT '',
  walled_garden_hosts TEXT NOT NULL DEFAULT '',
  auto_sync_interval_sec INTEGER NOT NULL DEFAULT 60,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hotspot_profiles (
  id SERIAL PRIMARY KEY,
  router_id INTEGER NOT NULL REFERENCES routers(id) ON DELETE CASCADE,
  mikrotik_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  rate_limit TEXT NOT NULL DEFAULT '',
  bandwidth_method TEXT NOT NULL DEFAULT 'rate_limit',
  parent_queue TEXT NOT NULL DEFAULT 'none',
  shared_users INTEGER NOT NULL DEFAULT 1,
  session_timeout TEXT NOT NULL DEFAULT '',
  idle_timeout TEXT NOT NULL DEFAULT '',
  keepalive_timeout TEXT NOT NULL DEFAULT '',
  status_autorefresh TEXT NOT NULL DEFAULT '1m',
  transparent_proxy INTEGER NOT NULL DEFAULT 0,
  mac_cookie_timeout TEXT NOT NULL DEFAULT '',
  address_pool TEXT NOT NULL DEFAULT 'none',
  validity TEXT NOT NULL DEFAULT '',
  expired_mode TEXT NOT NULL DEFAULT 'rem',
  selling_price INTEGER NOT NULL DEFAULT 0,
  cost_price INTEGER NOT NULL DEFAULT 0,
  lock_user INTEGER NOT NULL DEFAULT 0,
  on_login_script TEXT NOT NULL DEFAULT '',
  on_logout_script TEXT NOT NULL DEFAULT '',
  last_synced_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(router_id, name)
);

CREATE TABLE IF NOT EXISTS hotspot_voucher_templates (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  preset_key TEXT NOT NULL DEFAULT 'modern',
  is_default INTEGER NOT NULL DEFAULT 0,
  business_name TEXT NOT NULL DEFAULT 'Khalifa Hotspot',
  logo_data_url TEXT NOT NULL DEFAULT '',
  voucher_title TEXT NOT NULL DEFAULT 'VOUCHER WIFI HOTSPOT',
  primary_color TEXT NOT NULL DEFAULT '#9333EA',
  secondary_color TEXT NOT NULL DEFAULT '#EC4899',
  background_color TEXT NOT NULL DEFAULT '#FFFFFF',
  text_color TEXT NOT NULL DEFAULT '#1E1B2E',
  paper_size TEXT NOT NULL DEFAULT 'A4',
  custom_paper_width_mm REAL NOT NULL DEFAULT 210,
  custom_paper_height_mm REAL NOT NULL DEFAULT 297,
  voucher_width_mm REAL NOT NULL DEFAULT 62,
  voucher_height_mm REAL NOT NULL DEFAULT 36,
  columns_count INTEGER NOT NULL DEFAULT 3,
  rows_count INTEGER NOT NULL DEFAULT 7,
  gap_mm REAL NOT NULL DEFAULT 3,
  vouchers_per_page INTEGER NOT NULL DEFAULT 21,
  border_width INTEGER NOT NULL DEFAULT 1,
  border_color TEXT NOT NULL DEFAULT '#D8B4FE',
  border_radius INTEGER NOT NULL DEFAULT 8,
  font_family TEXT NOT NULL DEFAULT 'Plus Jakarta Sans',
  font_size_px INTEGER NOT NULL DEFAULT 11,
  logo_position TEXT NOT NULL DEFAULT 'left',
  qr_position TEXT NOT NULL DEFAULT 'right',
  show_username INTEGER NOT NULL DEFAULT 1,
  show_password INTEGER NOT NULL DEFAULT 1,
  show_profile INTEGER NOT NULL DEFAULT 1,
  show_price INTEGER NOT NULL DEFAULT 1,
  show_validity INTEGER NOT NULL DEFAULT 1,
  show_contact INTEGER NOT NULL DEFAULT 1,
  show_instructions INTEGER NOT NULL DEFAULT 1,
  contact_text TEXT NOT NULL DEFAULT 'CS: 0812-0000-0000',
  instructions_text TEXT NOT NULL DEFAULT 'Hubungkan WiFi, lalu masukkan kode atau scan QR.',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hotspot_voucher_sales (
  id SERIAL PRIMARY KEY,
  sale_number TEXT NOT NULL UNIQUE,
  router_id INTEGER NOT NULL REFERENCES routers(id) ON DELETE CASCADE,
  profile_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price INTEGER NOT NULL DEFAULT 0,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  total_amount INTEGER NOT NULL DEFAULT 0,
  paid_amount INTEGER NOT NULL DEFAULT 0,
  change_amount INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  cash_account_id INTEGER REFERENCES cash_accounts(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sold_by TEXT NOT NULL DEFAULT 'system',
  sold_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hotspot_vouchers (
  id SERIAL PRIMARY KEY,
  router_id INTEGER NOT NULL REFERENCES routers(id) ON DELETE CASCADE,
  profile_id INTEGER REFERENCES hotspot_profiles(id) ON DELETE SET NULL,
  profile_name TEXT NOT NULL DEFAULT 'default',
  mikrotik_id TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'generator',
  server TEXT NOT NULL DEFAULT 'all',
  username TEXT NOT NULL,
  password TEXT NOT NULL DEFAULT '',
  same_user_pass INTEGER NOT NULL DEFAULT 0,
  is_pin INTEGER NOT NULL DEFAULT 0,
  no_password INTEGER NOT NULL DEFAULT 0,
  prefix TEXT NOT NULL DEFAULT '',
  char_mode TEXT NOT NULL DEFAULT 'mixed',
  generation_mode TEXT NOT NULL DEFAULT 'random',
  comment TEXT NOT NULL DEFAULT '',
  limit_uptime TEXT NOT NULL DEFAULT '',
  limit_bytes_total BIGINT NOT NULL DEFAULT 0,
  selling_price INTEGER NOT NULL DEFAULT 0,
  validity_text TEXT NOT NULL DEFAULT '',
  qr_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'available',
  is_disabled INTEGER NOT NULL DEFAULT 0,
  first_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  uptime_used TEXT NOT NULL DEFAULT '0s',
  bytes_in BIGINT NOT NULL DEFAULT 0,
  bytes_out BIGINT NOT NULL DEFAULT 0,
  mac_address TEXT NOT NULL DEFAULT '',
  last_ip TEXT NOT NULL DEFAULT '',
  sale_id INTEGER REFERENCES hotspot_voucher_sales(id) ON DELETE SET NULL,
  batch_code TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(router_id, username)
);

CREATE TABLE IF NOT EXISTS hotspot_voucher_sale_items (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES hotspot_voucher_sales(id) ON DELETE CASCADE,
  voucher_id INTEGER NOT NULL REFERENCES hotspot_vouchers(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  profile_name TEXT NOT NULL,
  unit_price INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS hotspot_history_logs (
  id SERIAL PRIMARY KEY,
  router_id INTEGER REFERENCES routers(id) ON DELETE SET NULL,
  voucher_id INTEGER REFERENCES hotspot_vouchers(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  profile_name TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  mac_address TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  actor_username TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hotspot_api_logs (
  id SERIAL PRIMARY KEY,
  router_id INTEGER REFERENCES routers(id) ON DELETE SET NULL,
  command TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'success',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error_message TEXT NOT NULL DEFAULT '',
  actor_username TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hs_profiles_router ON hotspot_profiles(router_id);
CREATE INDEX IF NOT EXISTS idx_hs_vouchers_router_status ON hotspot_vouchers(router_id, status);
CREATE INDEX IF NOT EXISTS idx_hs_vouchers_profile ON hotspot_vouchers(profile_name);
CREATE INDEX IF NOT EXISTS idx_hs_vouchers_batch ON hotspot_vouchers(batch_code);
CREATE INDEX IF NOT EXISTS idx_hs_vouchers_sale ON hotspot_vouchers(sale_id);
CREATE INDEX IF NOT EXISTS idx_hs_sales_router_date ON hotspot_voucher_sales(router_id, sold_at);
CREATE INDEX IF NOT EXISTS idx_hs_history_router_date ON hotspot_history_logs(router_id, created_at);
CREATE INDEX IF NOT EXISTS idx_hs_api_logs_date ON hotspot_api_logs(created_at);
