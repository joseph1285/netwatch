-- Khalifa Billing System (ISP Billing, MikroTik Auto-Isolir, RADIUS, WhatsApp & Finance)
-- PostgreSQL Migration (002)

CREATE TABLE IF NOT EXISTS packages (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  price BIGINT NOT NULL DEFAULT 0,
  download_mbps INTEGER NOT NULL DEFAULT 10,
  upload_mbps INTEGER NOT NULL DEFAULT 10,
  validity_days INTEGER NOT NULL DEFAULT 30,
  billing_cycle TEXT NOT NULL DEFAULT 'monthly',
  installation_fee BIGINT NOT NULL DEFAULT 0,
  extra_fee BIGINT NOT NULL DEFAULT 0,
  mikrotik_profile TEXT NOT NULL DEFAULT 'default',
  mikrotik_isolir_profile TEXT NOT NULL DEFAULT 'ISOLIR',
  radius_group TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS routers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  host TEXT NOT NULL,
  api_port INTEGER NOT NULL DEFAULT 8728,
  use_tls BOOLEAN NOT NULL DEFAULT FALSE,
  router_type TEXT NOT NULL DEFAULT 'mikrotik_ros7',
  normal_pppoe_profile TEXT NOT NULL DEFAULT 'default',
  isolir_pppoe_profile TEXT NOT NULL DEFAULT 'ISOLIR',
  isolir_hotspot_profile TEXT NOT NULL DEFAULT 'ISOLIR-HOTSPOT',
  isolir_address_list TEXT NOT NULL DEFAULT 'ISOLIR_PELANGGAN',
  isolir_method TEXT NOT NULL DEFAULT 'pppoe_profile',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'UNKNOWN',
  identity TEXT NOT NULL DEFAULT '',
  ros_version TEXT NOT NULL DEFAULT '',
  last_checked TIMESTAMPTZ,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS router_credentials (
  id SERIAL PRIMARY KEY,
  router_id INTEGER NOT NULL UNIQUE REFERENCES routers(id) ON DELETE CASCADE,
  username TEXT NOT NULL DEFAULT 'admin',
  encrypted_password TEXT NOT NULL DEFAULT '',
  radius_secret_encrypted TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  customer_code TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT 'Umum',
  whatsapp_number TEXT NOT NULL DEFAULT '',
  coordinates TEXT NOT NULL DEFAULT '',
  technician_notes TEXT NOT NULL DEFAULT '',
  installation_date TEXT NOT NULL DEFAULT '',
  due_day INTEGER NOT NULL DEFAULT 10,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'isolated', 'suspended', 'inactive')),
  payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'unpaid', 'partial', 'overdue')),
  connection_status TEXT NOT NULL DEFAULT 'unknown' CHECK (connection_status IN ('online', 'offline', 'unknown')),
  isolir_exempt BOOLEAN NOT NULL DEFAULT FALSE,
  is_free_customer BOOLEAN NOT NULL DEFAULT FALSE,
  custom_discount BIGINT NOT NULL DEFAULT 0,
  mikrotik_id TEXT NOT NULL DEFAULT '',
  radius_id TEXT NOT NULL DEFAULT '',
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_area ON customers(area);
CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status);
CREATE INDEX IF NOT EXISTS idx_customers_payment ON customers(payment_status);

CREATE TABLE IF NOT EXISTS customer_services (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
  router_id INTEGER REFERENCES routers(id) ON DELETE SET NULL,
  service_type TEXT NOT NULL DEFAULT 'pppoe' CHECK (service_type IN ('pppoe', 'hotspot', 'static_ip')),
  pppoe_username TEXT NOT NULL DEFAULT '',
  encrypted_pppoe_password TEXT NOT NULL DEFAULT '',
  mac_address TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  price_override BIGINT,
  activated_at TIMESTAMPTZ,
  last_online_at TIMESTAMPTZ,
  uptime_seconds BIGINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_services_cust ON customer_services(customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_services_pppoe ON customer_services(pppoe_username);

CREATE TABLE IF NOT EXISTS package_change_logs (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  old_package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
  new_package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
  old_package_name TEXT NOT NULL DEFAULT '',
  new_package_name TEXT NOT NULL DEFAULT '',
  old_price BIGINT NOT NULL DEFAULT 0,
  new_price BIGINT NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  changed_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS radius_accounts (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE,
  group_name TEXT NOT NULL DEFAULT '',
  framed_ip TEXT NOT NULL DEFAULT '',
  nas_ip TEXT NOT NULL DEFAULT '',
  session_status TEXT NOT NULL DEFAULT 'offline',
  acct_session_id TEXT NOT NULL DEFAULT '',
  rx_bytes BIGINT NOT NULL DEFAULT 0,
  tx_bytes BIGINT NOT NULL DEFAULT 0,
  last_sync_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoices (
  id SERIAL PRIMARY KEY,
  invoice_number TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
  package_name_snapshot TEXT NOT NULL DEFAULT '',
  billing_period TEXT NOT NULL,
  active_period_key TEXT UNIQUE,
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  package_price BIGINT NOT NULL DEFAULT 0,
  extra_fee BIGINT NOT NULL DEFAULT 0,
  prorata_amount BIGINT NOT NULL DEFAULT 0,
  discount_amount BIGINT NOT NULL DEFAULT 0,
  tax_amount BIGINT NOT NULL DEFAULT 0,
  late_fee BIGINT NOT NULL DEFAULT 0,
  rounding_adjustment BIGINT NOT NULL DEFAULT 0,
  total_amount BIGINT NOT NULL DEFAULT 0,
  paid_amount BIGINT NOT NULL DEFAULT 0,
  remaining_amount BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partial', 'paid', 'overdue', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_period ON invoices(billing_period);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);

CREATE TABLE IF NOT EXISTS invoice_items (
  id SERIAL PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  item_type TEXT NOT NULL DEFAULT 'subscription',
  qty INTEGER NOT NULL DEFAULT 1,
  unit_price BIGINT NOT NULL DEFAULT 0,
  total_price BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS cash_accounts (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  account_type TEXT NOT NULL CHECK (account_type IN ('cash', 'bank', 'qris', 'va')),
  account_number TEXT NOT NULL DEFAULT '',
  holder_name TEXT NOT NULL DEFAULT '',
  balance BIGINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  payment_number TEXT NOT NULL UNIQUE,
  idempotency_key TEXT UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  cash_account_id INTEGER REFERENCES cash_accounts(id) ON DELETE SET NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'bank_transfer', 'qris', 'va', 'manual')),
  amount BIGINT NOT NULL DEFAULT 0,
  admin_fee BIGINT NOT NULL DEFAULT 0,
  total_paid BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'verified' CHECK (status IN ('pending', 'verified', 'cancelled', 'refunded')),
  proof_file_name TEXT NOT NULL DEFAULT '',
  proof_data_url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  paid_at TEXT NOT NULL DEFAULT '',
  verified_by TEXT NOT NULL DEFAULT '',
  verified_at TIMESTAMPTZ,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id SERIAL PRIMARY KEY,
  payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  allocated_amount BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  expense_number TEXT NOT NULL UNIQUE,
  cash_account_id INTEGER REFERENCES cash_accounts(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'Operasional',
  description TEXT NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0,
  expense_date TEXT NOT NULL,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS isolation_logs (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  router_id INTEGER REFERENCES routers(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN ('isolate', 'unisolate')),
  method TEXT NOT NULL DEFAULT 'pppoe_profile',
  trigger_type TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_type IN ('auto', 'manual')),
  status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'rolled_back')),
  reason TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  executed_by TEXT NOT NULL DEFAULT 'system',
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_sessions (
  id SERIAL PRIMARY KEY,
  session_name TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL DEFAULT 'baileys' CHECK (provider IN ('baileys', 'cloud_api')),
  status TEXT NOT NULL DEFAULT 'disconnected',
  phone_number TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT 'Khalifa Network Official',
  qr_payload TEXT NOT NULL DEFAULT '',
  encrypted_credentials TEXT NOT NULL DEFAULT '',
  auto_reconnect BOOLEAN NOT NULL DEFAULT TRUE,
  last_connected_at TIMESTAMPTZ,
  last_error TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_templates (
  id SERIAL PRIMARY KEY,
  template_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  campaign_id TEXT NOT NULL DEFAULT '',
  recipient_phone TEXT NOT NULL,
  recipient_name TEXT NOT NULL DEFAULT '',
  template_key TEXT NOT NULL DEFAULT '',
  message_body TEXT NOT NULL,
  attachment_type TEXT NOT NULL DEFAULT 'none',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  error_message TEXT NOT NULL DEFAULT '',
  retry_count INTEGER NOT NULL DEFAULT 0,
  dedup_hash TEXT NOT NULL DEFAULT '',
  scheduled_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_messages_status ON whatsapp_messages(status);
CREATE INDEX IF NOT EXISTS idx_wa_messages_dedup ON whatsapp_messages(dedup_hash);

CREATE TABLE IF NOT EXISTS notification_queue (
  id SERIAL PRIMARY KEY,
  job_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'failed', 'stopped')),
  delay_ms INTEGER NOT NULL DEFAULT 2500,
  batch_id TEXT NOT NULL DEFAULT '',
  scheduled_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  auto_generate_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  generate_day INTEGER NOT NULL DEFAULT 1,
  due_day INTEGER NOT NULL DEFAULT 10,
  billing_mode TEXT NOT NULL DEFAULT 'start_of_month' CHECK (billing_mode IN ('start_of_month', 'installation_date')),
  grace_period_days INTEGER NOT NULL DEFAULT 2,
  auto_isolir_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  isolir_hour TEXT NOT NULL DEFAULT '01:00',
  auto_unisolir_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  unisolir_schedule TEXT NOT NULL DEFAULT 'realtime',
  holidays_json TEXT NOT NULL DEFAULT '[]',
  prorata_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  installation_fee_default BIGINT NOT NULL DEFAULT 150000,
  late_fee_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  late_fee_amount BIGINT NOT NULL DEFAULT 10000,
  tax_percent DOUBLE PRECISION NOT NULL DEFAULT 0,
  rounding_unit INTEGER NOT NULL DEFAULT 100,
  notify_before_isolir_days INTEGER NOT NULL DEFAULT 2,
  isp_name TEXT NOT NULL DEFAULT 'Khalifa Network',
  isp_address TEXT NOT NULL DEFAULT 'Jl. Telekomunikasi No. 1, Indonesia',
  isp_phone TEXT NOT NULL DEFAULT '0812-0000-0000',
  isp_email TEXT NOT NULL DEFAULT 'billing@khalifanetwork.id',
  isp_logo_data_url TEXT NOT NULL DEFAULT '',
  billing_title TEXT NOT NULL DEFAULT 'Khalifa Billing',
  footer_text TEXT NOT NULL DEFAULT 'Khalifa Network · Sistem Billing & Monitoring Jaringan',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS billing_title TEXT NOT NULL DEFAULT 'Khalifa Billing';
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS footer_text TEXT NOT NULL DEFAULT 'Khalifa Network · Sistem Billing & Monitoring Jaringan';

CREATE TABLE IF NOT EXISTS backups (
  id SERIAL PRIMARY KEY,
  backup_name TEXT NOT NULL,
  backup_type TEXT NOT NULL DEFAULT 'manual',
  size_bytes BIGINT NOT NULL DEFAULT 0,
  file_path TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
