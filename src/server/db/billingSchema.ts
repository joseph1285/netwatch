import type { DatabaseSync } from 'node:sqlite';

export interface DbAdapter {
  engine: 'postgres' | 'sqlite';
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  run(sql: string, params?: unknown[]): Promise<{ lastInsertId: number; changes: number }>;
}

export function initBillingSqliteTables(sqliteDb: DatabaseSync): void {
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      price INTEGER NOT NULL DEFAULT 0,
      download_mbps INTEGER NOT NULL DEFAULT 10,
      upload_mbps INTEGER NOT NULL DEFAULT 10,
      validity_days INTEGER NOT NULL DEFAULT 30,
      billing_cycle TEXT NOT NULL DEFAULT 'monthly',
      installation_fee INTEGER NOT NULL DEFAULT 0,
      extra_fee INTEGER NOT NULL DEFAULT 0,
      mikrotik_profile TEXT NOT NULL DEFAULT 'default',
      mikrotik_isolir_profile TEXT NOT NULL DEFAULT 'ISOLIR',
      radius_group TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS routers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      host TEXT NOT NULL,
      api_port INTEGER NOT NULL DEFAULT 8728,
      use_tls INTEGER NOT NULL DEFAULT 0,
      router_type TEXT NOT NULL DEFAULT 'mikrotik_ros7',
      normal_pppoe_profile TEXT NOT NULL DEFAULT 'default',
      isolir_pppoe_profile TEXT NOT NULL DEFAULT 'ISOLIR',
      isolir_hotspot_profile TEXT NOT NULL DEFAULT 'ISOLIR-HOTSPOT',
      isolir_address_list TEXT NOT NULL DEFAULT 'ISOLIR-STATIC',
      isolir_method TEXT NOT NULL DEFAULT 'pppoe_profile',
      is_default INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'UNKNOWN',
      identity TEXT NOT NULL DEFAULT '',
      ros_version TEXT NOT NULL DEFAULT '',
      last_checked TEXT,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS router_credentials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      router_id INTEGER NOT NULL UNIQUE REFERENCES routers(id) ON DELETE CASCADE,
      username TEXT NOT NULL DEFAULT 'admin',
      encrypted_password TEXT NOT NULL DEFAULT '',
      radius_secret_encrypted TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      fee_amount INTEGER NOT NULL DEFAULT 0,
      restrict_cash_accounts INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_branches_username ON branches(username);
    CREATE INDEX IF NOT EXISTS idx_branches_active ON branches(is_active);

    CREATE TABLE IF NOT EXISTS branch_cash_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      cash_account_id INTEGER NOT NULL REFERENCES cash_accounts(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(branch_id, cash_account_id)
    );
    CREATE INDEX IF NOT EXISTS idx_branch_cash_accounts_branch ON branch_cash_accounts(branch_id);

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      isolir_exempt INTEGER NOT NULL DEFAULT 0,
      is_free_customer INTEGER NOT NULL DEFAULT 0,
      custom_discount INTEGER NOT NULL DEFAULT 0,
      mikrotik_id TEXT NOT NULL DEFAULT '',
      radius_id TEXT NOT NULL DEFAULT '',
      branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
      customer_category TEXT NOT NULL DEFAULT 'utama' CHECK (customer_category IN ('utama', 'reseller')),
      reseller_share_amount INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_customers_area ON customers(area);
    CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status);
    CREATE INDEX IF NOT EXISTS idx_customers_payment ON customers(payment_status);

    CREATE TABLE IF NOT EXISTS customer_services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
      router_id INTEGER REFERENCES routers(id) ON DELETE SET NULL,
      service_type TEXT NOT NULL DEFAULT 'pppoe' CHECK (service_type IN ('pppoe', 'hotspot', 'static_ip')),
      pppoe_username TEXT NOT NULL DEFAULT '',
      encrypted_pppoe_password TEXT NOT NULL DEFAULT '',
      mac_address TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      price_override INTEGER,
      activated_at TEXT,
      last_online_at TEXT,
      uptime_seconds INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_customer_services_cust ON customer_services(customer_id);
    CREATE INDEX IF NOT EXISTS idx_customer_services_pppoe ON customer_services(pppoe_username);

    CREATE TABLE IF NOT EXISTS package_change_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      old_package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
      new_package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
      old_package_name TEXT NOT NULL DEFAULT '',
      new_package_name TEXT NOT NULL DEFAULT '',
      old_price INTEGER NOT NULL DEFAULT 0,
      new_price INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      changed_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS radius_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
      username TEXT NOT NULL UNIQUE,
      group_name TEXT NOT NULL DEFAULT '',
      framed_ip TEXT NOT NULL DEFAULT '',
      nas_ip TEXT NOT NULL DEFAULT '',
      session_status TEXT NOT NULL DEFAULT 'offline',
      acct_session_id TEXT NOT NULL DEFAULT '',
      rx_bytes INTEGER NOT NULL DEFAULT 0,
      tx_bytes INTEGER NOT NULL DEFAULT 0,
      last_sync_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
      package_name_snapshot TEXT NOT NULL DEFAULT '',
      billing_period TEXT NOT NULL,
      active_period_key TEXT UNIQUE,
      issue_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      package_price INTEGER NOT NULL DEFAULT 0,
      extra_fee INTEGER NOT NULL DEFAULT 0,
      prorata_amount INTEGER NOT NULL DEFAULT 0,
      discount_amount INTEGER NOT NULL DEFAULT 0,
      tax_amount INTEGER NOT NULL DEFAULT 0,
      late_fee INTEGER NOT NULL DEFAULT 0,
      rounding_adjustment INTEGER NOT NULL DEFAULT 0,
      total_amount INTEGER NOT NULL DEFAULT 0,
      paid_amount INTEGER NOT NULL DEFAULT 0,
      remaining_amount INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partial', 'paid', 'overdue', 'cancelled')),
      notes TEXT NOT NULL DEFAULT '',
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_period ON invoices(billing_period);
    CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);

    CREATE TABLE IF NOT EXISTS invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      item_type TEXT NOT NULL DEFAULT 'subscription',
      qty INTEGER NOT NULL DEFAULT 1,
      unit_price INTEGER NOT NULL DEFAULT 0,
      total_price INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS cash_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      account_type TEXT NOT NULL CHECK (account_type IN ('cash', 'bank', 'qris', 'va')),
      account_number TEXT NOT NULL DEFAULT '',
      holder_name TEXT NOT NULL DEFAULT '',
      balance INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_number TEXT NOT NULL UNIQUE,
      idempotency_key TEXT UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      cash_account_id INTEGER REFERENCES cash_accounts(id) ON DELETE SET NULL,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'bank_transfer', 'qris', 'va', 'dana', 'seabank', 'manual')),
      amount INTEGER NOT NULL DEFAULT 0,
      admin_fee INTEGER NOT NULL DEFAULT 0,
      total_paid INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'verified' CHECK (status IN ('pending', 'verified', 'rejected', 'cancelled', 'refunded')),
      proof_file_name TEXT NOT NULL DEFAULT '',
      proof_data_url TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      paid_at TEXT NOT NULL DEFAULT '',
      verified_by TEXT NOT NULL DEFAULT '',
      verified_at TEXT,
      submitted_by_branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
      branch_share_amount INTEGER NOT NULL DEFAULT 0,
      hq_net_amount INTEGER,
      rejection_reason TEXT NOT NULL DEFAULT '',
      rejected_by TEXT NOT NULL DEFAULT '',
      rejected_at TEXT,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id);
    CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);

    CREATE TABLE IF NOT EXISTS payment_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      allocated_amount INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_number TEXT NOT NULL UNIQUE,
      cash_account_id INTEGER REFERENCES cash_accounts(id) ON DELETE SET NULL,
      category TEXT NOT NULL DEFAULT 'Operasional',
      description TEXT NOT NULL,
      amount INTEGER NOT NULL DEFAULT 0,
      expense_date TEXT NOT NULL,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS isolation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      router_id INTEGER REFERENCES routers(id) ON DELETE SET NULL,
      action TEXT NOT NULL CHECK (action IN ('isolate', 'unisolate')),
      method TEXT NOT NULL DEFAULT 'pppoe_profile',
      trigger_type TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_type IN ('auto', 'manual')),
      status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'rolled_back')),
      reason TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      executed_by TEXT NOT NULL DEFAULT 'system',
      executed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whatsapp_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_name TEXT NOT NULL UNIQUE,
      provider TEXT NOT NULL DEFAULT 'baileys' CHECK (provider IN ('baileys', 'cloud_api')),
      status TEXT NOT NULL DEFAULT 'disconnected',
      phone_number TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL DEFAULT 'Khalifa Network Official',
      qr_payload TEXT NOT NULL DEFAULT '',
      encrypted_credentials TEXT NOT NULL DEFAULT '',
      auto_reconnect INTEGER NOT NULL DEFAULT 1,
      last_connected_at TEXT,
      last_error TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whatsapp_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_key TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whatsapp_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      scheduled_at TEXT,
      sent_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_wa_messages_status ON whatsapp_messages(status);
    CREATE INDEX IF NOT EXISTS idx_wa_messages_dedup ON whatsapp_messages(dedup_hash);

    CREATE TABLE IF NOT EXISTS notification_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'failed', 'stopped')),
      delay_ms INTEGER NOT NULL DEFAULT 2500,
      batch_id TEXT NOT NULL DEFAULT '',
      scheduled_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS billing_settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      auto_generate_enabled INTEGER NOT NULL DEFAULT 1,
      generate_day INTEGER NOT NULL DEFAULT 1,
      due_day INTEGER NOT NULL DEFAULT 10,
      billing_mode TEXT NOT NULL DEFAULT 'start_of_month' CHECK (billing_mode IN ('start_of_month', 'installation_date')),
      grace_period_days INTEGER NOT NULL DEFAULT 2,
      auto_isolir_enabled INTEGER NOT NULL DEFAULT 1,
      isolir_hour TEXT NOT NULL DEFAULT '01:00',
      auto_unisolir_enabled INTEGER NOT NULL DEFAULT 1,
      unisolir_schedule TEXT NOT NULL DEFAULT 'realtime',
      holidays_json TEXT NOT NULL DEFAULT '[]',
      prorata_enabled INTEGER NOT NULL DEFAULT 1,
      installation_fee_default INTEGER NOT NULL DEFAULT 150000,
      late_fee_enabled INTEGER NOT NULL DEFAULT 0,
      late_fee_amount INTEGER NOT NULL DEFAULT 10000,
      tax_percent REAL NOT NULL DEFAULT 0,
      rounding_unit INTEGER NOT NULL DEFAULT 100,
      notify_before_isolir_days INTEGER NOT NULL DEFAULT 2,
      isp_name TEXT NOT NULL DEFAULT 'Khalifa Network',
      isp_address TEXT NOT NULL DEFAULT 'Jl. Telekomunikasi No. 1, Indonesia',
      isp_phone TEXT NOT NULL DEFAULT '0812-0000-0000',
      isp_email TEXT NOT NULL DEFAULT 'billing@khalifanetwork.id',
      isp_logo_data_url TEXT NOT NULL DEFAULT '',
      billing_title TEXT NOT NULL DEFAULT 'Khalifa Billing',
      footer_text TEXT NOT NULL DEFAULT 'Khalifa Network · Sistem Billing & Monitoring Jaringan',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_name TEXT NOT NULL,
      backup_type TEXT NOT NULL DEFAULT 'manual',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      file_path TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fiber_odcs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      area TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      splitter_capacity INTEGER NOT NULL DEFAULT 8,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'maintenance', 'inactive')),
      photo_data_url TEXT NOT NULL DEFAULT '',
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fiber_odps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      odc_id INTEGER REFERENCES fiber_odcs(id) ON DELETE SET NULL,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      area TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      port_capacity INTEGER NOT NULL DEFAULT 8,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'full', 'maintenance', 'inactive')),
      photo_data_url TEXT NOT NULL DEFAULT '',
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS mikrotik_sync_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      router_id INTEGER NOT NULL REFERENCES routers(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'partial', 'failed')),
      total_secrets INTEGER NOT NULL DEFAULT 0,
      matched_count INTEGER NOT NULL DEFAULT 0,
      unmatched_count INTEGER NOT NULL DEFAULT 0,
      online_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT NOT NULL DEFAULT '',
      synced_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS mikrotik_pppoe_sync_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      disabled INTEGER NOT NULL DEFAULT 0,
      matched_customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      last_seen_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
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
      queue_paused INTEGER NOT NULL DEFAULT 0,
      rate_limited_types_json TEXT NOT NULL DEFAULT '["invoice","pre_isolir","outage"]',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS genieacs_config (
      id INTEGER PRIMARY KEY DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 0,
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
      last_sync_at TEXT,
      last_error TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS genieacs_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      last_inform_at TEXT,
      raw_summary_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_genieacs_devices_cust ON genieacs_devices(customer_id);
    CREATE INDEX IF NOT EXISTS idx_genieacs_devices_pppoe ON genieacs_devices(pppoe_username);

    CREATE TABLE IF NOT EXISTS genieacs_wifi_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      genieacs_device_id TEXT NOT NULL,
      customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      new_ssid TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('success', 'pending', 'failed')),
      error_message TEXT NOT NULL DEFAULT '',
      requested_by TEXT NOT NULL DEFAULT 'customer',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS genieacs_activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      genieacs_device_id TEXT NOT NULL DEFAULT '',
      customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      action_type TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'pending', 'failed')),
      http_status INTEGER,
      error_message TEXT NOT NULL DEFAULT '',
      actor_username TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_genieacs_activity_device ON genieacs_activity_logs(genieacs_device_id);

    CREATE TABLE IF NOT EXISTS customer_offline_alert_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 0,
      channel_id INTEGER REFERENCES notification_channels(id) ON DELETE SET NULL,
      monitor_pppoe INTEGER NOT NULL DEFAULT 1,
      monitor_static_ip INTEGER NOT NULL DEFAULT 1,
      notify_recovery INTEGER NOT NULL DEFAULT 1,
      ignore_isolated INTEGER NOT NULL DEFAULT 1,
      auto_sync_mikrotik INTEGER NOT NULL DEFAULT 1,
      grace_period_minutes INTEGER NOT NULL DEFAULT 3,
      cooldown_minutes INTEGER NOT NULL DEFAULT 0,
      mass_outage_threshold INTEGER NOT NULL DEFAULT 5,
      check_interval_seconds INTEGER NOT NULL DEFAULT 60,
      last_check_at TEXT,
      last_error TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_offline_alert_state (
      customer_id INTEGER PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
      last_status TEXT NOT NULL DEFAULT 'unknown',
      offline_since_at TEXT,
      alerted_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    INSERT OR IGNORE INTO customer_offline_alert_settings (id) VALUES (1);

    CREATE TABLE IF NOT EXISTS customer_portal_otps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      phone_normalized TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_issue_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      category TEXT NOT NULL DEFAULT 'lainnya',
      description TEXT NOT NULL,
      contact_phone TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
      admin_reply TEXT NOT NULL DEFAULT '',
      resolved_by TEXT NOT NULL DEFAULT '',
      resolved_at TEXT,
      connection_status_snapshot TEXT NOT NULL DEFAULT '',
      ont_status_snapshot TEXT NOT NULL DEFAULT '',
      rx_power_snapshot TEXT NOT NULL DEFAULT '',
      ip_snapshot TEXT NOT NULL DEFAULT '',
      telegram_sent INTEGER NOT NULL DEFAULT 0,
      telegram_error TEXT NOT NULL DEFAULT '',
      wa_notify_status TEXT NOT NULL DEFAULT '',
      wa_notify_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_issue_reports_customer ON customer_issue_reports(customer_id);
    CREATE INDEX IF NOT EXISTS idx_issue_reports_status ON customer_issue_reports(status);
    CREATE INDEX IF NOT EXISTS idx_issue_reports_created ON customer_issue_reports(created_at);

    CREATE TABLE IF NOT EXISTS dashboard_widget_preferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      dashboard_key TEXT NOT NULL,
      config_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, dashboard_key)
    );
    CREATE INDEX IF NOT EXISTS idx_dashboard_widgets_user ON dashboard_widget_preferences(user_id, dashboard_key);

    CREATE TABLE IF NOT EXISTS hotspot_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS hotspot_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      last_synced_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(router_id, name)
    );

    CREATE TABLE IF NOT EXISTS hotspot_voucher_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      paper_orientation TEXT NOT NULL DEFAULT 'portrait',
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
      code_font_size_px INTEGER NOT NULL DEFAULT 0,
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
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS hotspot_voucher_sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      sold_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS hotspot_vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      limit_bytes_total INTEGER NOT NULL DEFAULT 0,
      selling_price INTEGER NOT NULL DEFAULT 0,
      validity_text TEXT NOT NULL DEFAULT '',
      qr_token TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'available',
      is_disabled INTEGER NOT NULL DEFAULT 0,
      first_used_at TEXT,
      expires_at TEXT,
      uptime_used TEXT NOT NULL DEFAULT '0s',
      bytes_in INTEGER NOT NULL DEFAULT 0,
      bytes_out INTEGER NOT NULL DEFAULT 0,
      mac_address TEXT NOT NULL DEFAULT '',
      last_ip TEXT NOT NULL DEFAULT '',
      sale_id INTEGER REFERENCES hotspot_voucher_sales(id) ON DELETE SET NULL,
      batch_code TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(router_id, username)
    );

    CREATE TABLE IF NOT EXISTS hotspot_voucher_sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES hotspot_voucher_sales(id) ON DELETE CASCADE,
      voucher_id INTEGER NOT NULL REFERENCES hotspot_vouchers(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      profile_name TEXT NOT NULL,
      unit_price INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS hotspot_history_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS hotspot_api_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      router_id INTEGER REFERENCES routers(id) ON DELETE SET NULL,
      command TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'success',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      error_message TEXT NOT NULL DEFAULT '',
      actor_username TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_hs_profiles_router ON hotspot_profiles(router_id);
    CREATE INDEX IF NOT EXISTS idx_hs_vouchers_router_status ON hotspot_vouchers(router_id, status);
    CREATE INDEX IF NOT EXISTS idx_hs_vouchers_profile ON hotspot_vouchers(profile_name);
    CREATE INDEX IF NOT EXISTS idx_hs_vouchers_batch ON hotspot_vouchers(batch_code);
    CREATE INDEX IF NOT EXISTS idx_hs_vouchers_sale ON hotspot_vouchers(sale_id);
    CREATE INDEX IF NOT EXISTS idx_hs_sales_router_date ON hotspot_voucher_sales(router_id, sold_at);
    CREATE INDEX IF NOT EXISTS idx_hs_history_router_date ON hotspot_history_logs(router_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_hs_api_logs_date ON hotspot_api_logs(created_at);
  `);

  const ensureCol = (table: string, col: string, def: string) => {
    const tableCols = sqliteDb.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!tableCols.some((c) => c.name === col)) {
      sqliteDb.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
    }
  };

  ensureCol('billing_settings', 'billing_title', "TEXT NOT NULL DEFAULT 'Khalifa Billing'");
  ensureCol('billing_settings', 'footer_text', "TEXT NOT NULL DEFAULT 'Khalifa Network · Sistem Billing & Monitoring Jaringan'");
  ensureCol('packages', 'is_archived', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('cash_accounts', 'bank_name', "TEXT NOT NULL DEFAULT ''");
  ensureCol('cash_accounts', 'is_default', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('cash_accounts', 'is_archived', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('customers', 'odp_id', 'INTEGER REFERENCES fiber_odps(id) ON DELETE SET NULL');
  ensureCol('customers', 'ont_port', "TEXT NOT NULL DEFAULT ''");
  ensureCol('customers', 'ont_serial', "TEXT NOT NULL DEFAULT ''");
  ensureCol('customers', 'latitude', 'REAL');
  ensureCol('customers', 'longitude', 'REAL');
  ensureCol('customers', 'portal_pin_hash', "TEXT NOT NULL DEFAULT ''");
  ensureCol('customers', 'portal_failed_attempts', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('customers', 'portal_locked_until', 'TEXT');
  ensureCol('customers', 'whatsapp_opt_in', 'INTEGER NOT NULL DEFAULT 1');
  ensureCol('customers', 'whatsapp_opted_out_at', 'TEXT');
  ensureCol('whatsapp_messages', 'batch_id', "TEXT NOT NULL DEFAULT ''");
  ensureCol('whatsapp_messages', 'idempotency_key', 'TEXT');
  ensureCol('whatsapp_messages', 'next_retry_at', 'TEXT');
  ensureCol('whatsapp_messages', 'cancelled_at', 'TEXT');
  ensureCol('whatsapp_messages', 'payment_id', 'INTEGER REFERENCES payments(id) ON DELETE SET NULL');
  ensureCol('whatsapp_messages', 'max_attempts', 'INTEGER NOT NULL DEFAULT 3');
  ensureCol('whatsapp_templates', 'is_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureCol('whatsapp_messages', 'meta_template_name', "TEXT NOT NULL DEFAULT ''");
  ensureCol('customer_services', 'pre_isolir_profile', "TEXT NOT NULL DEFAULT ''");
  ensureCol('isolation_logs', 'pppoe_username', "TEXT NOT NULL DEFAULT ''");
  ensureCol('isolation_logs', 'previous_profile', "TEXT NOT NULL DEFAULT ''");
  ensureCol('isolation_logs', 'target_profile', "TEXT NOT NULL DEFAULT ''");
  ensureCol('isolation_logs', 'service_type', "TEXT NOT NULL DEFAULT ''");
  ensureCol('isolation_logs', 'ip_address', "TEXT NOT NULL DEFAULT ''");
  ensureCol('routers', 'bypass_address_list', "TEXT NOT NULL DEFAULT 'BYPASS-ISOLIR'");
  ensureCol('routers', 'static_isolir_method', "TEXT NOT NULL DEFAULT 'firewall_address_list'");
  ensureCol('routers', 'isolir_billing_hosts', "TEXT NOT NULL DEFAULT ''");
  ensureCol('hotspot_profiles', 'validity_mode', "TEXT NOT NULL DEFAULT 'first_login'");
  ensureCol('hotspot_vouchers', 'validity_mode', "TEXT NOT NULL DEFAULT 'first_login'");
  ensureCol('hotspot_vouchers', 'session_timeout', "TEXT NOT NULL DEFAULT ''");
  ensureCol('hotspot_vouchers', 'shared_users', 'INTEGER NOT NULL DEFAULT 1');
  ensureCol('hotspot_voucher_templates', 'logo_url', "TEXT NOT NULL DEFAULT ''");
  ensureCol('hotspot_voucher_templates', 'use_price_colors', 'INTEGER NOT NULL DEFAULT 1');
  ensureCol('hotspot_voucher_templates', 'price_colors_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureCol('hotspot_voucher_templates', 'paper_orientation', "TEXT NOT NULL DEFAULT 'portrait'");
  ensureCol('hotspot_voucher_templates', 'code_font_size_px', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('customer_issue_reports', 'wa_notify_status', "TEXT NOT NULL DEFAULT ''");
  ensureCol('customer_issue_reports', 'wa_notify_message', "TEXT NOT NULL DEFAULT ''");
  ensureCol(
    'whatsapp_rate_config',
    'rate_limited_types_json',
    `TEXT NOT NULL DEFAULT '["invoice","pre_isolir","outage"]'`
  );
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS olt_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      vendor TEXT NOT NULL DEFAULT 'hisfocus_epon',
      host TEXT NOT NULL,
      auth_mode TEXT NOT NULL DEFAULT 'auto',
      username TEXT NOT NULL DEFAULT 'admin',
      password_enc TEXT NOT NULL DEFAULT '',
      pon_ports TEXT NOT NULL DEFAULT '0/1/1,0/1/2',
      onu_list_path TEXT NOT NULL DEFAULT '/onuConfigOnuList.asp',
      pon_list_path TEXT NOT NULL DEFAULT '/onuConfigPonList.asp',
      login_path TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      auto_sync_enabled INTEGER NOT NULL DEFAULT 1,
      sync_interval_minutes INTEGER NOT NULL DEFAULT 5,
      timeout_ms INTEGER NOT NULL DEFAULT 12000,
      rx_low_threshold REAL NOT NULL DEFAULT -24,
      rx_too_low_threshold REAL NOT NULL DEFAULT -26,
      rx_too_strong_threshold REAL NOT NULL DEFAULT -8,
      last_sync_at TEXT,
      last_sync_status TEXT NOT NULL DEFAULT 'untested',
      last_sync_message TEXT NOT NULL DEFAULT '',
      last_sync_duration_ms INTEGER NOT NULL DEFAULT 0,
      total_onus INTEGER NOT NULL DEFAULT 0,
      online_onus INTEGER NOT NULL DEFAULT 0,
      offline_onus INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS olt_onus (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      olt_id INTEGER NOT NULL REFERENCES olt_devices(id) ON DELETE CASCADE,
      pon_port TEXT NOT NULL DEFAULT '',
      onu_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      mac_address TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'unknown',
      status_raw TEXT NOT NULL DEFAULT '',
      version TEXT NOT NULL DEFAULT '',
      chip_id TEXT NOT NULL DEFAULT '',
      port_number TEXT NOT NULL DEFAULT '',
      distance_m REAL,
      temperature_c REAL,
      tx_power_dbm REAL,
      rx_power_dbm REAL,
      signal_quality TEXT NOT NULL DEFAULT 'unknown',
      customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      last_seen_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(olt_id, onu_id)
    );
  `);

  // Safe migrations if an older olt_devices / olt_onus table already existed on the server
  ensureCol('olt_devices', 'vendor', "TEXT NOT NULL DEFAULT 'hisfocus_epon'");
  ensureCol('olt_devices', 'host', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_devices', 'auth_mode', "TEXT NOT NULL DEFAULT 'auto'");
  ensureCol('olt_devices', 'username', "TEXT NOT NULL DEFAULT 'admin'");
  ensureCol('olt_devices', 'password_enc', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_devices', 'pon_ports', "TEXT NOT NULL DEFAULT '0/1/1,0/1/2'");
  ensureCol('olt_devices', 'onu_list_path', "TEXT NOT NULL DEFAULT '/onuConfigOnuList.asp'");
  ensureCol('olt_devices', 'pon_list_path', "TEXT NOT NULL DEFAULT '/onuConfigPonList.asp'");
  ensureCol('olt_devices', 'login_path', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_devices', 'enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureCol('olt_devices', 'auto_sync_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureCol('olt_devices', 'sync_interval_minutes', 'INTEGER NOT NULL DEFAULT 5');
  ensureCol('olt_devices', 'timeout_ms', 'INTEGER NOT NULL DEFAULT 12000');
  ensureCol('olt_devices', 'rx_low_threshold', 'REAL NOT NULL DEFAULT -24');
  ensureCol('olt_devices', 'rx_too_low_threshold', 'REAL NOT NULL DEFAULT -26');
  ensureCol('olt_devices', 'rx_too_strong_threshold', 'REAL NOT NULL DEFAULT -8');
  ensureCol('olt_devices', 'last_sync_at', 'TEXT');
  ensureCol('olt_devices', 'last_sync_status', "TEXT NOT NULL DEFAULT 'untested'");
  ensureCol('olt_devices', 'last_sync_message', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_devices', 'last_sync_duration_ms', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('olt_devices', 'total_onus', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('olt_devices', 'online_onus', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('olt_devices', 'offline_onus', 'INTEGER NOT NULL DEFAULT 0');

  ensureCol('olt_onus', 'pon_port', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_onus', 'name', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_onus', 'mac_address', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_onus', 'status', "TEXT NOT NULL DEFAULT 'unknown'");
  ensureCol('olt_onus', 'status_raw', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_onus', 'version', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_onus', 'chip_id', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_onus', 'port_number', "TEXT NOT NULL DEFAULT ''");
  ensureCol('olt_onus', 'distance_m', 'REAL');
  ensureCol('olt_onus', 'temperature_c', 'REAL');
  ensureCol('olt_onus', 'tx_power_dbm', 'REAL');
  ensureCol('olt_onus', 'rx_power_dbm', 'REAL');
  ensureCol('olt_onus', 'signal_quality', "TEXT NOT NULL DEFAULT 'unknown'");
  ensureCol('olt_onus', 'customer_id', 'INTEGER');
  ensureCol('olt_onus', 'last_seen_at', 'TEXT');

  // Backfill empty host from any legacy column name (ip_address, ip, url, base_url)
  try {
    const legacyOltCols = (sqliteDb.prepare('PRAGMA table_info(olt_devices)').all() as Array<{ name: string }>).map(
      (c) => c.name
    );
    for (const candidate of ['ip_address', 'host_url', 'base_url', 'url', 'ip']) {
      if (legacyOltCols.includes(candidate)) {
        sqliteDb.exec(
          `UPDATE olt_devices SET host = TRIM(${candidate}) WHERE (host IS NULL OR TRIM(host) = '') AND ${candidate} IS NOT NULL AND TRIM(${candidate}) != ''`
        );
      }
    }
  } catch {
    // Ignore legacy backfill failures
  }

  // If an older olt_onus table has legacy CHECK constraints or missing UNIQUE(olt_id, onu_id), recreate cleanly
  try {
    const tableSqlRow = sqliteDb
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'olt_onus'")
      .get() as { sql?: string } | undefined;
    const tableSql = String(tableSqlRow?.sql || '');
    const hasLegacyCheck = /\bCHECK\s*\(/i.test(tableSql);
    const hasUniqueOltOnu = /UNIQUE\s*\(\s*olt_id\s*,\s*onu_id\s*\)/i.test(tableSql);
    if (tableSql && (hasLegacyCheck || !hasUniqueOltOnu)) {
      let savedLinks: Array<{ olt_id: number; onu_id: string; customer_id: number }> = [];
      try {
        savedLinks = sqliteDb
          .prepare('SELECT olt_id, onu_id, customer_id FROM olt_onus WHERE customer_id IS NOT NULL')
          .all() as Array<{ olt_id: number; onu_id: string; customer_id: number }>;
      } catch {
        savedLinks = [];
      }
      sqliteDb.exec(`
        DROP TABLE IF EXISTS olt_onus;
        CREATE TABLE olt_onus (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          olt_id INTEGER NOT NULL REFERENCES olt_devices(id) ON DELETE CASCADE,
          pon_port TEXT NOT NULL DEFAULT '',
          onu_id TEXT NOT NULL,
          name TEXT NOT NULL DEFAULT '',
          mac_address TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'unknown',
          status_raw TEXT NOT NULL DEFAULT '',
          version TEXT NOT NULL DEFAULT '',
          chip_id TEXT NOT NULL DEFAULT '',
          port_number TEXT NOT NULL DEFAULT '',
          distance_m REAL,
          temperature_c REAL,
          tx_power_dbm REAL,
          rx_power_dbm REAL,
          signal_quality TEXT NOT NULL DEFAULT 'unknown',
          customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
          last_seen_at TEXT,
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(olt_id, onu_id)
        );
      `);
      if (savedLinks.length > 0) {
        const insLink = sqliteDb.prepare(
          'INSERT OR IGNORE INTO olt_onus (olt_id, onu_id, customer_id) VALUES (?, ?, ?)'
        );
        for (const l of savedLinks) {
          insLink.run(l.olt_id, l.onu_id, l.customer_id);
        }
      }
    }
  } catch {
    // Ignore legacy rebuild failures
  }

  // Normalize any previously stored 'up'/'down' statuses to 'online'/'offline'
  try {
    sqliteDb.exec(`
      UPDATE olt_onus SET status = 'online' WHERE LOWER(status) = 'up';
      UPDATE olt_onus SET status = 'offline' WHERE LOWER(status) = 'down';
    `);
  } catch {
    // Ignore
  }

  sqliteDb.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_olt_onus_unique_olt_onu ON olt_onus(olt_id, onu_id);
    CREATE INDEX IF NOT EXISTS idx_olt_onus_olt_pon ON olt_onus(olt_id, pon_port);
    CREATE INDEX IF NOT EXISTS idx_olt_onus_mac ON olt_onus(mac_address);
    CREATE INDEX IF NOT EXISTS idx_olt_onus_customer ON olt_onus(customer_id);
  `);

  sqliteDb.exec('CREATE INDEX IF NOT EXISTS idx_wa_messages_idempotency ON whatsapp_messages(idempotency_key);');
  sqliteDb.exec('CREATE INDEX IF NOT EXISTS idx_wa_messages_payment ON whatsapp_messages(payment_id);');

  // Remote ONT Gateway settings (SOCKS5 port 1080 + HTTP/HTTPS modem proxy)
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS ont_gateway_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 0,
      mode TEXT NOT NULL DEFAULT 'socks5',
      socks_host TEXT NOT NULL DEFAULT '',
      socks_port INTEGER NOT NULL DEFAULT 1080,
      socks_username TEXT NOT NULL DEFAULT '',
      socks_password_enc TEXT NOT NULL DEFAULT '',
      allowed_server_ip TEXT NOT NULL DEFAULT '172.16.16.15',
      default_protocol TEXT NOT NULL DEFAULT 'http',
      default_port INTEGER NOT NULL DEFAULT 80,
      default_https_port INTEGER NOT NULL DEFAULT 443,
      allowed_cidrs TEXT NOT NULL DEFAULT '10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10',
      session_ttl_minutes INTEGER NOT NULL DEFAULT 30,
      allow_insecure_tls INTEGER NOT NULL DEFAULT 1,
      timeout_ms INTEGER NOT NULL DEFAULT 12000,
      last_test_at TEXT,
      last_test_status TEXT NOT NULL DEFAULT 'untested',
      last_test_message TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT OR IGNORE INTO ont_gateway_settings (id) VALUES (1);
  `);

  // GenieACS enhanced config, device telemetry, ODC/ODP mapping & activity history
  ensureCol('genieacs_config', 'auth_method', "TEXT NOT NULL DEFAULT 'none'");
  ensureCol('genieacs_config', 'auto_sync_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('genieacs_config', 'sync_batch_limit', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('genieacs_config', 'sync_schedule', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_config', 'last_test_at', 'TEXT');
  ensureCol('genieacs_config', 'last_test_status', "TEXT NOT NULL DEFAULT 'untested'");
  ensureCol('genieacs_config', 'last_test_http_status', 'INTEGER');
  ensureCol('genieacs_config', 'last_test_message', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_config', 'last_sync_duration_ms', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('genieacs_config', 'last_sync_updated_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('genieacs_config', 'last_sync_new_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('genieacs_config', 'last_sync_failed_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('genieacs_config', 'last_sync_not_found_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('genieacs_config', 'rx_warn_threshold_dbm', 'REAL NOT NULL DEFAULT -25.0');
  ensureCol('genieacs_config', 'rx_critical_threshold_dbm', 'REAL NOT NULL DEFAULT -28.0');
  ensureCol('genieacs_config', 'rx_stale_minutes', 'INTEGER NOT NULL DEFAULT 60');

  ensureCol('genieacs_devices', 'firmware_version', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_devices', 'wan_status', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_devices', 'rx_power_dbm', 'REAL');
  ensureCol('genieacs_devices', 'tx_power_dbm', 'REAL');
  ensureCol('genieacs_devices', 'rx_power_updated_at', 'TEXT');
  ensureCol('genieacs_devices', 'wifi_security_mode', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_devices', 'wifi_channel', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_devices', 'wifi_band', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_devices', 'wifi_enabled', 'INTEGER');
  ensureCol('genieacs_devices', 'wifi_clients_count', 'INTEGER');
  ensureCol('genieacs_devices', 'device_tag', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_devices', 'location_note', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_devices', 'odc_id', 'INTEGER REFERENCES fiber_odcs(id) ON DELETE SET NULL');
  ensureCol('genieacs_devices', 'odp_id', 'INTEGER REFERENCES fiber_odps(id) ON DELETE SET NULL');
  ensureCol('genieacs_devices', 'odp_port', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_devices', 'last_reboot_at', 'TEXT');
  ensureCol('genieacs_devices', 'last_reboot_status', "TEXT NOT NULL DEFAULT ''");
  ensureCol('genieacs_devices', 'has_issue', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('genieacs_devices', 'issue_summary', "TEXT NOT NULL DEFAULT ''");
  sqliteDb.exec('CREATE INDEX IF NOT EXISTS idx_genieacs_devices_serial ON genieacs_devices(serial_number);');
  sqliteDb.exec('CREATE INDEX IF NOT EXISTS idx_genieacs_devices_odp ON genieacs_devices(odp_id);');

  // Multi-Branch / Portal Cabang migrations
  ensureCol('branches', 'fee_amount', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('branches', 'restrict_cash_accounts', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('customers', 'branch_id', 'INTEGER REFERENCES branches(id) ON DELETE SET NULL');
  sqliteDb.exec('CREATE INDEX IF NOT EXISTS idx_customers_branch ON customers(branch_id);');

  // Safely upgrade existing SQLite payments table CHECK constraint to allow 'rejected'
  const paySchemaRow = sqliteDb
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payments'`)
    .get() as { sql?: string } | undefined;
  if (paySchemaRow?.sql && (!paySchemaRow.sql.includes("'rejected'") || !paySchemaRow.sql.includes("'seabank'"))) {
    const existingCols = (
      sqliteDb.prepare('PRAGMA table_info(payments)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    const hasBranchCol = existingCols.includes('submitted_by_branch_id');
    const hasBranchShare = existingCols.includes('branch_share_amount');
    const hasHqNet = existingCols.includes('hq_net_amount');
    const hasRejectReason = existingCols.includes('rejection_reason');
    const hasRejectedBy = existingCols.includes('rejected_by');
    const hasRejectedAt = existingCols.includes('rejected_at');

    sqliteDb.exec('PRAGMA foreign_keys = OFF;');
    try {
      sqliteDb.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE payments_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          payment_number TEXT NOT NULL UNIQUE,
          idempotency_key TEXT UNIQUE,
          customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
          cash_account_id INTEGER REFERENCES cash_accounts(id) ON DELETE SET NULL,
          payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'bank_transfer', 'qris', 'va', 'dana', 'seabank', 'manual')),
          amount INTEGER NOT NULL DEFAULT 0,
          admin_fee INTEGER NOT NULL DEFAULT 0,
          total_paid INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'verified' CHECK (status IN ('pending', 'verified', 'rejected', 'cancelled', 'refunded')),
          proof_file_name TEXT NOT NULL DEFAULT '',
          proof_data_url TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          paid_at TEXT NOT NULL DEFAULT '',
          verified_by TEXT NOT NULL DEFAULT '',
          verified_at TEXT,
          submitted_by_branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
          branch_share_amount INTEGER NOT NULL DEFAULT 0,
          hq_net_amount INTEGER,
          rejection_reason TEXT NOT NULL DEFAULT '',
          rejected_by TEXT NOT NULL DEFAULT '',
          rejected_at TEXT,
          is_deleted INTEGER NOT NULL DEFAULT 0,
          deleted_at TEXT,
          created_by TEXT NOT NULL DEFAULT 'system',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO payments_new (
          id, payment_number, idempotency_key, customer_id, cash_account_id, payment_method,
          amount, admin_fee, total_paid, status, proof_file_name, proof_data_url, notes,
          paid_at, verified_by, verified_at, submitted_by_branch_id, branch_share_amount, hq_net_amount,
          rejection_reason, rejected_by, rejected_at, is_deleted, deleted_at, created_by, created_at
        )
        SELECT
          id, payment_number, idempotency_key, customer_id, cash_account_id, payment_method,
          amount, admin_fee, total_paid, status, proof_file_name, proof_data_url, notes,
          paid_at, verified_by, verified_at,
          ${hasBranchCol ? 'submitted_by_branch_id' : 'NULL'},
          ${hasBranchShare ? 'branch_share_amount' : '0'},
          ${hasHqNet ? 'hq_net_amount' : 'MAX(0, total_paid)'},
          ${hasRejectReason ? 'rejection_reason' : "''"},
          ${hasRejectedBy ? 'rejected_by' : "''"},
          ${hasRejectedAt ? 'rejected_at' : 'NULL'},
          is_deleted, deleted_at, created_by, created_at
        FROM payments;
        DROP TABLE payments;
        ALTER TABLE payments_new RENAME TO payments;
        CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id);
        CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
        CREATE INDEX IF NOT EXISTS idx_payments_branch ON payments(submitted_by_branch_id);
        COMMIT;
      `);
    } catch (err) {
      try {
        sqliteDb.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      throw err;
    } finally {
      sqliteDb.exec('PRAGMA foreign_keys = ON;');
    }
  } else {
    ensureCol('payments', 'submitted_by_branch_id', 'INTEGER REFERENCES branches(id) ON DELETE SET NULL');
    ensureCol('payments', 'branch_share_amount', 'INTEGER NOT NULL DEFAULT 0');
    ensureCol('payments', 'hq_net_amount', 'INTEGER');
    ensureCol('payments', 'rejection_reason', "TEXT NOT NULL DEFAULT ''");
    ensureCol('payments', 'rejected_by', "TEXT NOT NULL DEFAULT ''");
    ensureCol('payments', 'rejected_at', 'TEXT');
    sqliteDb.exec('CREATE INDEX IF NOT EXISTS idx_payments_branch ON payments(submitted_by_branch_id);');
  }
  sqliteDb.exec(`
    UPDATE payments
    SET hq_net_amount = MAX(0, total_paid - COALESCE(branch_share_amount, 0))
    WHERE hq_net_amount IS NULL;
  `);

  // Customer category (utama vs reseller) & per-customer reseller share amount
  ensureCol('customers', 'customer_category', "TEXT NOT NULL DEFAULT 'utama'");
  ensureCol('customers', 'reseller_share_amount', 'INTEGER NOT NULL DEFAULT 0');
  ensureCol('customers', 'isolir_postponed_until', "TEXT NOT NULL DEFAULT ''");
  ensureCol('customers', 'isolir_postponed_reason', "TEXT NOT NULL DEFAULT ''");
  sqliteDb.exec(`
    CREATE INDEX IF NOT EXISTS idx_customers_category ON customers(customer_category);
    UPDATE customers SET customer_category = 'utama' WHERE customer_category IS NULL OR TRIM(customer_category) = '';

    CREATE TABLE IF NOT EXISTS reseller_settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      settlement_code TEXT NOT NULL UNIQUE,
      scope_type TEXT NOT NULL DEFAULT 'branch' CHECK (scope_type IN ('branch', 'reseller')),
      branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
      scope_label TEXT NOT NULL DEFAULT '',
      billing_period TEXT NOT NULL DEFAULT '',
      gross_amount INTEGER NOT NULL DEFAULT 0,
      share_amount INTEGER NOT NULL DEFAULT 0,
      net_hq_amount INTEGER NOT NULL DEFAULT 0,
      deposited_amount INTEGER NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
      notes TEXT NOT NULL DEFAULT '',
      settled_at TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT 'admin',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_reseller_settlements_period ON reseller_settlements(billing_period);

    CREATE TABLE IF NOT EXISTS customer_connection_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      service_type TEXT NOT NULL DEFAULT 'pppoe',
      event_type TEXT NOT NULL CHECK (event_type IN ('offline', 'online')),
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      router_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_cust_conn_events_cust ON customer_connection_events(customer_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_cust_conn_events_type ON customer_connection_events(event_type, created_at);
  `);
}

export async function seedBillingDefaults(db: DbAdapter): Promise<void> {
  // 1. Ensure all 6 ISP Billing Roles & Granular Permissions exist
  const extraRoles: Array<[string, string]> = [
    ['admin', 'Administrator operasional billing, pelanggan, invoice, hotspot, dan MikroTik'],
    ['keuangan', 'Manajemen pembayaran, verifikasi transfer, kas masuk/keluar, dan laporan keuangan'],
    ['customer_service', 'Pelayanan pelanggan, kirim WA tagihan, dan cek status invoice'],
    ['teknisi', 'Manajemen jaringan, router MikroTik, instalasi pelanggan, dan isolir'],
    ['operator', 'Operator Hotspot: generate voucher, kelola user, profil, dan penjualan voucher'],
    ['kasir', 'Kasir Hotspot: lihat & cetak voucher serta transaksi penjualan voucher'],
  ];
  for (const [name, desc] of extraRoles) {
    const exists = await db.queryOne('SELECT id FROM roles WHERE name = $1', [name]);
    if (!exists) {
      await db.run('INSERT INTO roles (name, description) VALUES ($1, $2)', [name, desc]);
    }
  }

  const billingPermissions: Array<[string, string]> = [
    ['billing:read', 'Lihat dashboard billing, invoice, dan laporan'],
    ['billing:write', 'Generate invoice dan ubah pengaturan billing'],
    ['customers:read', 'Lihat daftar dan detail pelanggan'],
    ['customers:write', 'Tambah, edit, import, dan nonaktifkan pelanggan'],
    ['customers:reveal_password', 'Akses khusus melihat password PPPoE pelanggan'],
    ['packages:write', 'Kelola paket internet dan mapping profil MikroTik/RADIUS'],
    ['payments:read', 'Lihat transaksi pembayaran dan keuangan'],
    ['payments:write', 'Catat, verifikasi, refund pembayaran dan catat kas keluar'],
    ['isolir:execute', 'Eksekusi isolir dan buka isolir pelanggan'],
    ['whatsapp:send', 'Kirim tagihan dan pengumuman WhatsApp'],
    ['data:delete', 'Hapus data operasional (khusus Super Admin)'],
    ['hotspot:read', 'Lihat dashboard, voucher, user, profil, dan laporan Hotspot'],
    ['hotspot:profiles', 'Kelola profil Hotspot MikroTik (tambah, edit, hapus, sinkron)'],
    ['hotspot:vouchers', 'Generate, edit, disable, reset, hapus, dan kelola user/voucher Hotspot'],
    ['hotspot:sell', 'Transaksi penjualan voucher Hotspot & cetak voucher kasir'],
    ['hotspot:active', 'Monitoring dan putus sesi user Hotspot aktif MikroTik'],
    ['hotspot:design', 'Atur desain & template cetak voucher Hotspot'],
    ['hotspot:settings', 'Atur integrasi login URL, QR mode, dan polling Hotspot'],
  ];

  for (const [code, desc] of billingPermissions) {
    const exists = await db.queryOne('SELECT id FROM permissions WHERE code = $1', [code]);
    if (!exists) {
      await db.run('INSERT INTO permissions (code, description) VALUES ($1, $2)', [code, desc]);
    }
  }

  const roleMap: Record<string, string[]> = {
    admin: [
      'devices:read', 'devices:write', 'topology:write', 'alerts:ack',
      'billing:read', 'billing:write', 'customers:read', 'customers:write',
      'customers:reveal_password', 'packages:write', 'payments:read', 'payments:write',
      'isolir:execute', 'whatsapp:send', 'settings:manage',
      'hotspot:read', 'hotspot:profiles', 'hotspot:vouchers', 'hotspot:sell',
      'hotspot:active', 'hotspot:design', 'hotspot:settings',
    ],
    operator: [
      'devices:read', 'billing:read', 'payments:read',
      'hotspot:read', 'hotspot:profiles', 'hotspot:vouchers', 'hotspot:sell',
      'hotspot:active', 'hotspot:design',
    ],
    kasir: [
      'devices:read', 'billing:read', 'payments:read',
      'hotspot:read', 'hotspot:sell',
    ],
    keuangan: [
      'billing:read', 'billing:write', 'customers:read', 'payments:read', 'payments:write', 'whatsapp:send',
      'hotspot:read', 'hotspot:sell',
    ],
    customer_service: [
      'billing:read', 'customers:read', 'customers:write', 'payments:read', 'whatsapp:send',
      'hotspot:read',
    ],
    teknisi: [
      'devices:read', 'devices:write', 'customers:read', 'customers:write',
      'customers:reveal_password', 'isolir:execute',
      'hotspot:read', 'hotspot:profiles', 'hotspot:vouchers', 'hotspot:active', 'hotspot:settings',
    ],
    viewer: ['devices:read', 'billing:read', 'customers:read', 'payments:read', 'hotspot:read'],
  };

  for (const [roleName, permCodes] of Object.entries(roleMap)) {
    const role = await db.queryOne<{ id: number }>('SELECT id FROM roles WHERE name = $1', [roleName]);
    if (!role) continue;
    for (const code of permCodes) {
      const perm = await db.queryOne<{ id: number }>('SELECT id FROM permissions WHERE code = $1', [code]);
      if (!perm) continue;
      const linked = await db.queryOne(
        'SELECT role_id FROM role_permissions WHERE role_id = $1 AND permission_id = $2',
        [role.id, perm.id]
      );
      if (!linked) {
        await db.run('INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)', [role.id, perm.id]);
      }
    }
  }

  // Ensure super_admin has all permissions
  const superAdmin = await db.queryOne<{ id: number }>('SELECT id FROM roles WHERE name = $1', ['super_admin']);
  if (superAdmin) {
    const allPerms = await db.query<{ id: number }>('SELECT id FROM permissions');
    for (const p of allPerms) {
      const linked = await db.queryOne(
        'SELECT role_id FROM role_permissions WHERE role_id = $1 AND permission_id = $2',
        [superAdmin.id, p.id]
      );
      if (!linked) {
        await db.run('INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)', [superAdmin.id, p.id]);
      }
    }
  }

  // 2. Seed Default Internet Packages (5, 10, 20, 50, 100 Mbps)
  const pkgCount = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM packages');
  if (!pkgCount || Number(pkgCount.cnt) === 0) {
    const defaults: Array<[string, string, number, number, number, number, string, string]> = [
      ['Paket Home 5 Mbps', 'KHL-5M', 125000, 5, 5, 150000, '5Mbps', 'Layanan internet rumahan stabil 5 Mbps unlimited tanpa FUP'],
      ['Paket Home 10 Mbps', 'KHL-10M', 165000, 10, 10, 150000, '10Mbps', 'Paket populer keluarga 10 Mbps download/upload simetris'],
      ['Paket Keluarga 20 Mbps', 'KHL-20M', 225000, 20, 20, 150000, '20Mbps', 'Streaming 4K & WFH lancar 20 Mbps'],
      ['Paket Bisnis 50 Mbps', 'KHL-50M', 375000, 50, 50, 200000, '50Mbps', 'Kecepatan tinggi 50 Mbps untuk UMKM dan kantor'],
      ['Paket Dedicated 100 Mbps', 'KHL-100M', 650000, 100, 100, 250000, '100Mbps', 'Prioritas trafik enterprise 100 Mbps'],
    ];
    for (const [name, code, price, dl, ul, installFee, profile, desc] of defaults) {
      await db.run(
        `INSERT INTO packages (name, code, price, download_mbps, upload_mbps, validity_days, billing_cycle, installation_fee, extra_fee, mikrotik_profile, mikrotik_isolir_profile, radius_group, description, is_active)
         VALUES ($1, $2, $3, $4, $5, 30, 'monthly', $6, 0, $7, 'ISOLIR', $7, $8, 1)`,
        [name, code, price, dl, ul, installFee, profile, desc]
      );
    }
  }

  // 3. Seed Default Cash Accounts
  const cashCount = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM cash_accounts');
  if (!cashCount || Number(cashCount.cnt) === 0) {
    const accounts: Array<[string, string, string, string]> = [
      ['Kas Tunai Loket Khalifa', 'cash', '-', 'Kasir Khalifa Network'],
      ['Bank BCA Khalifa Network', 'bank', '1234567890', 'PT Khalifa Network Indonesia'],
      ['QRIS Khalifa Network', 'qris', 'ID1020304050', 'Khalifa Network Official'],
      ['Virtual Account BRI/Mandiri', 'va', '8899001122', 'Khalifa Billing Auto'],
    ];
    for (const [name, type, num, holder] of accounts) {
      await db.run(
        `INSERT INTO cash_accounts (name, account_type, account_number, holder_name, balance, is_active)
         VALUES ($1, $2, $3, $4, 0, 1)`,
        [name, type, num, holder]
      );
    }
  }

  // 4. Seed Default Billing Settings (id=1)
  const billSettings = await db.queryOne('SELECT id FROM billing_settings WHERE id = 1');
  if (!billSettings) {
    await db.run(
      `INSERT INTO billing_settings (
        id, auto_generate_enabled, generate_day, due_day, billing_mode, grace_period_days,
        auto_isolir_enabled, isolir_hour, auto_unisolir_enabled, unisolir_schedule, holidays_json,
        prorata_enabled, installation_fee_default, late_fee_enabled, late_fee_amount,
        tax_percent, rounding_unit, notify_before_isolir_days, isp_name, isp_address, isp_phone, isp_email, billing_title, footer_text
      ) VALUES (1, 1, 1, 10, 'start_of_month', 2, 1, '01:00', 1, 'realtime', '[]', 1, 150000, 0, 10000, 0, 100, 2, 'Khalifa Network', 'Jl. Telekomunikasi No. 1, Indonesia', '0812-0000-0000', 'billing@khalifanetwork.id', 'Khalifa Billing', 'Khalifa Network · Sistem Billing & Monitoring Jaringan')`,
      []
    );
  }

  // 5. Seed Default WhatsApp Session & Templates
  const waSession = await db.queryOne('SELECT id FROM whatsapp_sessions WHERE session_name = $1', ['khalifa-main']);
  if (!waSession) {
    await db.run(
      `INSERT INTO whatsapp_sessions (session_name, provider, status, display_name, auto_reconnect)
       VALUES ('khalifa-main', 'baileys', 'disconnected', 'Khalifa Network Official', 1)`,
      []
    );
  }

  const templates: Array<[string, string, string]> = [
    [
      'invoice',
      'Notifikasi Penerbitan Invoice',
      `Halo {{nama_pelanggan}},

Tagihan internet Khalifa Network untuk periode {{periode}} telah diterbitkan.

Nomor invoice: {{nomor_invoice}}
Paket: {{nama_paket}}
Total tagihan: {{total_tagihan}}
Jatuh tempo: {{tanggal_jatuh_tempo}}

Silakan melakukan pembayaran sebelum jatuh tempo.

Terima kasih telah menggunakan layanan Khalifa Network.`,
    ],
    [
      'isolir',
      'Notifikasi Isolir Layanan',
      `Halo {{nama_pelanggan}},

Layanan internet Khalifa Network Anda saat ini sedang diisolir karena tagihan periode {{periode}} belum dibayar.

Total tagihan: {{total_tagihan}}
Nomor invoice: {{nomor_invoice}}

Silakan melakukan pembayaran agar layanan dapat diaktifkan kembali secara otomatis.

Jika sudah membayar, abaikan pesan ini atau hubungi admin Khalifa Network.`,
    ],
    [
      'payment',
      'Notifikasi Konfirmasi Pembayaran',
      `Yth. {{nama_pelanggan}},

Terima kasih, pembayaran layanan internet {{nama_bisnis}} Anda telah kami terima dan terverifikasi.

Nomor Invoice: {{nomor_invoice}}
Paket Layanan: {{nama_paket}}
Periode: {{periode}}
Nominal Bayar: {{jumlah_pembayaran}}
Tanggal Bayar: {{tanggal_bayar}}
Metode Bayar: {{metode_bayar}}
Sisa Tagihan: {{sisa_tagihan}}
Status: LUNAS

Layanan Anda tetap aktif. Hubungi {{kontak_bisnis}} jika membutuhkan bantuan.`,
    ],
    [
      'unisolir',
      'Notifikasi Pembukaan Isolir',
      `Halo {{nama_pelanggan}},

Pembayaran Anda telah kami terima dan layanan internet Khalifa Network sudah diaktifkan kembali.

Terima kasih.`,
    ],
    [
      'pre_isolir',
      'Pengingat Sebelum Jatuh Tempo / Isolir',
      `Halo {{nama_pelanggan}},

Mengingatkan bahwa tagihan internet Khalifa Network periode {{periode}} sebesar {{total_tagihan}} (No. {{nomor_invoice}}) akan jatuh tempo pada {{tanggal_jatuh_tempo}}.

Mohon segera melakukan pembayaran agar layanan tidak terisolir otomatis. Terima kasih.`,
    ],
    [
      'outage',
      'Notifikasi Gangguan Jaringan',
      `Halo {{nama_pelanggan}},

Saat ini tim teknisi Khalifa Network sedang menangani gangguan jaringan di wilayah {{wilayah}}. Kami memohon maaf atas ketidaknyamanannya dan mengupayakan pemulihan secepatnya.

Terima kasih atas pengertian Anda.`,
    ],
  ];

  const LEGACY_PAYMENT_TPL = `Halo {{nama_pelanggan}},

Pembayaran internet Anda telah berhasil kami terima.

Nomor invoice: {{nomor_invoice}}
Periode: {{periode}}
Jumlah pembayaran: {{jumlah_pembayaran}}
Sisa tagihan: {{sisa_tagihan}}

Terima kasih atas pembayaran Anda.`;

  for (const [key, title, content] of templates) {
    const exists = await db.queryOne<{ id: number; content: string }>(
      'SELECT id, content FROM whatsapp_templates WHERE template_key = $1',
      [key]
    );
    if (!exists) {
      await db.run(
        'INSERT INTO whatsapp_templates (template_key, title, content, is_enabled) VALUES ($1, $2, $3, 1)',
        [key, title, content]
      );
    } else if (key === 'payment' && exists.content.trim() === LEGACY_PAYMENT_TPL.trim()) {
      await db.run(
        'UPDATE whatsapp_templates SET content = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
        [content, exists.id]
      );
    }
  }

  // 6. Seed default RADIUS, Update Repo, Map, Portal & WhatsApp system settings keys if missing
  const sysExtra: Array<[string, string, string]> = [
    ['radius_enabled', '0', 'Aktifkan sinkronisasi eksternal FreeRADIUS'],
    ['radius_host', '127.0.0.1', 'Host server FreeRADIUS / SQL'],
    ['radius_port', '1812', 'Port auth FreeRADIUS'],
    ['radius_acct_port', '1813', 'Port accounting FreeRADIUS'],
    ['radius_nas_identifier', 'khalifa-nas', 'NAS Identifier FreeRADIUS'],
    ['wa_cloud_phone_id', '', 'WhatsApp Business Cloud API Phone Number ID'],
    ['wa_cloud_token_enc', '', 'Encrypted WhatsApp Business Cloud API Access Token'],
    ['wa_cloud_payment_template_name', '', 'Nama Template Resmi Meta Cloud API untuk konfirmasi pembayaran (opsional)'],
    ['wa_cloud_template_language', 'id', 'Kode bahasa template Meta Cloud API (contoh: id / en_US)'],
    ['wa_baileys_bridge_url', '', 'Opsional HTTP bridge eksternal Baileys'],
    ['app_update_repo_url', process.env.APP_UPDATE_REPO_URL || 'https://github.com/joseph1285/netwatch.git', 'Git repository URL untuk update aplikasi'],
    ['app_update_branch', process.env.APP_UPDATE_BRANCH || 'main', 'Git branch untuk update aplikasi'],
    ['map_satellite_provider', process.env.MAP_SATELLITE_PROVIDER || 'esri', 'Provider tile satelit peta fiber (esri/mapbox/custom)'],
    ['map_satellite_api_key_enc', '', 'Encrypted API Key provider peta satelit (Mapbox/Custom)'],
    ['map_custom_tile_url', '', 'URL template tile satelit custom'],
    ['customer_portal_auth_mode', process.env.CUSTOMER_PORTAL_AUTH_MODE || 'pin_or_otp', 'Mode login portal pelanggan (pin_or_otp/pin_only/otp_only)'],
    ['customer_portal_config', '', 'Konfigurasi tampilan, pengumuman, fitur, dan keamanan Portal Pelanggan (/portal)'],
  ];
  for (const [k, v, d] of sysExtra) {
    const exists = await db.queryOne('SELECT key FROM system_settings WHERE key = $1', [k]);
    if (!exists) {
      await db.run('INSERT INTO system_settings (key, value, description) VALUES ($1, $2, $3)', [k, v, d]);
    }
  }

  const waRate = await db.queryOne('SELECT id FROM whatsapp_rate_config WHERE id = 1');
  if (!waRate) {
    await db.run(
      `INSERT INTO whatsapp_rate_config (id, max_per_batch, delay_per_message_ms, delay_per_batch_ms, max_per_minute, max_per_hour, daily_cap, max_retries, retry_delay_sec, send_start_hour, send_end_hour, resend_cooldown_minutes, queue_paused)
       VALUES (1, 20, 3500, 15000, 15, 200, 1000, 3, 60, '07:00', '21:00', 30, 0)`,
      []
    );
  }

  const genieCfg = await db.queryOne('SELECT id FROM genieacs_config WHERE id = 1');
  if (!genieCfg) {
    await db.run(
      `INSERT INTO genieacs_config (id, enabled, acs_url, nbi_url, sync_interval_minutes, timeout_ms, max_retries)
       VALUES (1, 0, '', $1, 30, 10000, 2)`,
      [process.env.GENIEACS_NBI_URL || '']
    );
  }

  // 7. Seed 6 built-in Hotspot Voucher Design Templates
  const tplCount = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM hotspot_voucher_templates');
  if (!tplCount || Number(tplCount.cnt) === 0) {
    const presetTemplates: Array<{
      name: string;
      preset_key: string;
      is_default: number;
      voucher_title: string;
      primary_color: string;
      secondary_color: string;
      background_color: string;
      text_color: string;
      paper_size: string;
      custom_paper_width_mm: number;
      custom_paper_height_mm: number;
      voucher_width_mm: number;
      voucher_height_mm: number;
      columns_count: number;
      rows_count: number;
      gap_mm: number;
      vouchers_per_page: number;
      border_width: number;
      border_color: string;
      border_radius: number;
      font_family: string;
      font_size_px: number;
      logo_position: string;
      qr_position: string;
    }> = [
      {
        name: 'Modern Gradient',
        preset_key: 'modern',
        is_default: 1,
        voucher_title: 'VOUCHER WIFI HOTSPOT',
        primary_color: '#9333EA',
        secondary_color: '#EC4899',
        background_color: '#FFFFFF',
        text_color: '#1E1B2E',
        paper_size: 'A4',
        custom_paper_width_mm: 210,
        custom_paper_height_mm: 297,
        voucher_width_mm: 62,
        voucher_height_mm: 36,
        columns_count: 3,
        rows_count: 7,
        gap_mm: 3,
        vouchers_per_page: 21,
        border_width: 1,
        border_color: '#D8B4FE',
        border_radius: 8,
        font_family: 'Plus Jakarta Sans',
        font_size_px: 10,
        logo_position: 'left',
        qr_position: 'right',
      },
      {
        name: 'Minimalis Monokrom',
        preset_key: 'minimalis',
        is_default: 0,
        voucher_title: 'AKSES WIFI',
        primary_color: '#18181B',
        secondary_color: '#52525B',
        background_color: '#FFFFFF',
        text_color: '#09090B',
        paper_size: 'A4',
        custom_paper_width_mm: 210,
        custom_paper_height_mm: 297,
        voucher_width_mm: 62,
        voucher_height_mm: 34,
        columns_count: 3,
        rows_count: 8,
        gap_mm: 2.5,
        vouchers_per_page: 24,
        border_width: 1,
        border_color: '#D4D4D8',
        border_radius: 4,
        font_family: 'DM Sans',
        font_size_px: 10,
        logo_position: 'hidden',
        qr_position: 'right',
      },
      {
        name: 'Classic Mikhmon',
        preset_key: 'classic',
        is_default: 0,
        voucher_title: 'HOTSPOT VOUCHER',
        primary_color: '#2563EB',
        secondary_color: '#0EA5E9',
        background_color: '#FFFFFF',
        text_color: '#0F172A',
        paper_size: 'A4',
        custom_paper_width_mm: 210,
        custom_paper_height_mm: 297,
        voucher_width_mm: 48,
        voucher_height_mm: 32,
        columns_count: 4,
        rows_count: 8,
        gap_mm: 2,
        vouchers_per_page: 32,
        border_width: 1,
        border_color: '#93C5FD',
        border_radius: 2,
        font_family: 'JetBrains Mono',
        font_size_px: 9,
        logo_position: 'left',
        qr_position: 'hidden',
      },
      {
        name: 'Premium Gold Dark',
        preset_key: 'premium',
        is_default: 0,
        voucher_title: 'PREMIUM WIFI PASS',
        primary_color: '#D97706',
        secondary_color: '#F59E0B',
        background_color: '#181226',
        text_color: '#F8FAFC',
        paper_size: 'A4',
        custom_paper_width_mm: 210,
        custom_paper_height_mm: 297,
        voucher_width_mm: 64,
        voucher_height_mm: 40,
        columns_count: 3,
        rows_count: 6,
        gap_mm: 3.5,
        vouchers_per_page: 18,
        border_width: 1,
        border_color: '#F59E0B',
        border_radius: 10,
        font_family: 'Outfit',
        font_size_px: 10,
        logo_position: 'left',
        qr_position: 'right',
      },
      {
        name: 'QR Code Express',
        preset_key: 'qr_code',
        is_default: 0,
        voucher_title: 'SCAN QR UNTUK LOGIN',
        primary_color: '#059669',
        secondary_color: '#10B981',
        background_color: '#FFFFFF',
        text_color: '#064E3B',
        paper_size: 'A4',
        custom_paper_width_mm: 210,
        custom_paper_height_mm: 297,
        voucher_width_mm: 62,
        voucher_height_mm: 42,
        columns_count: 3,
        rows_count: 6,
        gap_mm: 3,
        vouchers_per_page: 18,
        border_width: 1,
        border_color: '#6EE7B7',
        border_radius: 8,
        font_family: 'Plus Jakarta Sans',
        font_size_px: 10,
        logo_position: 'center',
        qr_position: 'bottom',
      },
      {
        name: 'Thermal Kecil 58mm',
        preset_key: 'thermal',
        is_default: 0,
        voucher_title: 'STRUK VOUCHER WIFI',
        primary_color: '#000000',
        secondary_color: '#27272A',
        background_color: '#FFFFFF',
        text_color: '#000000',
        paper_size: 'thermal_58',
        custom_paper_width_mm: 58,
        custom_paper_height_mm: 120,
        voucher_width_mm: 52,
        voucher_height_mm: 68,
        columns_count: 1,
        rows_count: 1,
        gap_mm: 2,
        vouchers_per_page: 1,
        border_width: 1,
        border_color: '#18181B',
        border_radius: 0,
        font_family: 'JetBrains Mono',
        font_size_px: 10,
        logo_position: 'center',
        qr_position: 'bottom',
      },
    ];

    for (const tpl of presetTemplates) {
      await db.run(
        `INSERT INTO hotspot_voucher_templates (
          name, preset_key, is_default, business_name, voucher_title,
          primary_color, secondary_color, background_color, text_color,
          paper_size, custom_paper_width_mm, custom_paper_height_mm,
          voucher_width_mm, voucher_height_mm, columns_count, rows_count,
          gap_mm, vouchers_per_page, border_width, border_color, border_radius,
          font_family, font_size_px, logo_position, qr_position
        ) VALUES ($1,$2,$3,'Khalifa Network',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,
        [
          tpl.name,
          tpl.preset_key,
          tpl.is_default,
          tpl.voucher_title,
          tpl.primary_color,
          tpl.secondary_color,
          tpl.background_color,
          tpl.text_color,
          tpl.paper_size,
          tpl.custom_paper_width_mm,
          tpl.custom_paper_height_mm,
          tpl.voucher_width_mm,
          tpl.voucher_height_mm,
          tpl.columns_count,
          tpl.rows_count,
          tpl.gap_mm,
          tpl.vouchers_per_page,
          tpl.border_width,
          tpl.border_color,
          tpl.border_radius,
          tpl.font_family,
          tpl.font_size_px,
          tpl.logo_position,
          tpl.qr_position,
        ]
      );
    }
  }

  // 8. Ensure Mikhmon Klasik (MKS) preset template exists (safe for existing databases)
  const mksExists = await db.queryOne<{ id: number }>(
    "SELECT id FROM hotspot_voucher_templates WHERE preset_key = 'mikhmon_mks' LIMIT 1"
  );
  if (!mksExists) {
    const defaultTpl = await db.queryOne<{ logo_url: string; business_name: string }>(
      'SELECT logo_url, business_name FROM hotspot_voucher_templates ORDER BY is_default DESC, id ASC LIMIT 1'
    );
    const mksPriceColors = [
      { price: 1000, label: '1rb', primary_color: '#FF1493', secondary_color: '#DCDCDC', background_color: '#FFFFFF', border_color: '#000000', text_color: '#000000' },
      { price: 2000, label: '2rb', primary_color: '#8B008B', secondary_color: '#DCDCDC', background_color: '#FFFFFF', border_color: '#000000', text_color: '#000000' },
      { price: 3000, label: '3rb', primary_color: '#666666', secondary_color: '#DCDCDC', background_color: '#FFFFFF', border_color: '#000000', text_color: '#000000' },
      { price: 5000, label: '5rb', primary_color: '#FF4500', secondary_color: '#DCDCDC', background_color: '#FFFFFF', border_color: '#000000', text_color: '#000000' },
      { price: 10000, label: '10rb', primary_color: '#E65100', secondary_color: '#DCDCDC', background_color: '#FFFFFF', border_color: '#000000', text_color: '#000000' },
      { price: 15000, label: '15rb', primary_color: '#228B22', secondary_color: '#DCDCDC', background_color: '#FFFFFF', border_color: '#000000', text_color: '#000000' },
      { price: 20000, label: '20rb', primary_color: '#008000', secondary_color: '#DCDCDC', background_color: '#FFFFFF', border_color: '#000000', text_color: '#000000' },
      { price: 30000, label: '30rb', primary_color: '#FF00FF', secondary_color: '#DCDCDC', background_color: '#FFFFFF', border_color: '#000000', text_color: '#000000' },
      { price: 60000, label: '60rb', primary_color: '#E60C00', secondary_color: '#DCDCDC', background_color: '#FFFFFF', border_color: '#000000', text_color: '#000000' },
      { price: 70000, label: '70rb', primary_color: '#FF0000', secondary_color: '#DCDCDC', background_color: '#FFFFFF', border_color: '#000000', text_color: '#000000' },
    ];
    await db.run(
      `INSERT INTO hotspot_voucher_templates (
        name, preset_key, is_default, business_name, logo_url, voucher_title,
        primary_color, secondary_color, background_color, text_color,
        paper_size, paper_orientation, custom_paper_width_mm, custom_paper_height_mm,
        voucher_width_mm, voucher_height_mm, columns_count, rows_count,
        gap_mm, vouchers_per_page, border_width, border_color, border_radius,
        font_family, font_size_px, logo_position, qr_position,
        show_username, show_password, show_profile, show_price, show_validity,
        show_contact, show_instructions, contact_text, instructions_text,
        use_price_colors, price_colors_json
      ) VALUES (
        $1,$2,$3,$4,$5,$6,
        $7,$8,$9,$10,
        $11,$12,$13,$14,
        $15,$16,$17,$18,
        $19,$20,$21,$22,$23,
        $24,$25,$26,$27,
        1,1,1,1,1,
        1,1,$28,$29,
        1,$30
      )`,
      [
        'Mikhmon Klasik (MKS)',
        'mikhmon_mks',
        0,
        defaultTpl?.business_name || 'Khalifa Network',
        defaultTpl?.logo_url || '',
        'VOUCHER',
        '#BA68C8',
        '#DCDCDC',
        '#FFFFFF',
        '#000000',
        'A4',
        'landscape',
        297,
        210,
        54,
        35,
        5,
        5,
        2.5,
        25,
        1,
        '#000000',
        0,
        'Tahoma',
        10,
        'left',
        'right',
        'CS: 0822 4072 4572',
        'Hubungkan ke WiFi lalu buka browser',
        JSON.stringify(mksPriceColors),
      ]
    );
  }
}
