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
      isolir_address_list TEXT NOT NULL DEFAULT 'ISOLIR_PELANGGAN',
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
      payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'bank_transfer', 'qris', 'va', 'manual')),
      amount INTEGER NOT NULL DEFAULT 0,
      admin_fee INTEGER NOT NULL DEFAULT 0,
      total_paid INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'verified' CHECK (status IN ('pending', 'verified', 'cancelled', 'refunded')),
      proof_file_name TEXT NOT NULL DEFAULT '',
      proof_data_url TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      paid_at TEXT NOT NULL DEFAULT '',
      verified_by TEXT NOT NULL DEFAULT '',
      verified_at TEXT,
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
  `);

  const cols = sqliteDb.prepare('PRAGMA table_info(billing_settings)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'billing_title')) {
    sqliteDb.exec("ALTER TABLE billing_settings ADD COLUMN billing_title TEXT NOT NULL DEFAULT 'Khalifa Billing';");
  }
  if (!cols.some((c) => c.name === 'footer_text')) {
    sqliteDb.exec("ALTER TABLE billing_settings ADD COLUMN footer_text TEXT NOT NULL DEFAULT 'Khalifa Network · Sistem Billing & Monitoring Jaringan';");
  }
}

export async function seedBillingDefaults(db: DbAdapter): Promise<void> {
  // 1. Ensure all 6 ISP Billing Roles & Granular Permissions exist
  const extraRoles: Array<[string, string]> = [
    ['admin', 'Administrator operasional billing, pelanggan, invoice, dan MikroTik'],
    ['keuangan', 'Manajemen pembayaran, verifikasi transfer, kas masuk/keluar, dan laporan keuangan'],
    ['customer_service', 'Pelayanan pelanggan, kirim WA tagihan, dan cek status invoice'],
    ['teknisi', 'Manajemen jaringan, router MikroTik, instalasi pelanggan, dan isolir'],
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
    ],
    keuangan: [
      'billing:read', 'billing:write', 'customers:read', 'payments:read', 'payments:write', 'whatsapp:send',
    ],
    customer_service: [
      'billing:read', 'customers:read', 'customers:write', 'payments:read', 'whatsapp:send',
    ],
    teknisi: [
      'devices:read', 'devices:write', 'customers:read', 'customers:write',
      'customers:reveal_password', 'isolir:execute',
    ],
    viewer: ['devices:read', 'billing:read', 'customers:read', 'payments:read'],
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
      `Halo {{nama_pelanggan}},

Pembayaran internet Anda telah berhasil kami terima.

Nomor invoice: {{nomor_invoice}}
Periode: {{periode}}
Jumlah pembayaran: {{jumlah_pembayaran}}
Sisa tagihan: {{sisa_tagihan}}

Terima kasih atas pembayaran Anda.`,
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

  for (const [key, title, content] of templates) {
    const exists = await db.queryOne('SELECT id FROM whatsapp_templates WHERE template_key = $1', [key]);
    if (!exists) {
      await db.run(
        'INSERT INTO whatsapp_templates (template_key, title, content) VALUES ($1, $2, $3)',
        [key, title, content]
      );
    }
  }

  // 6. Seed default RADIUS & Backup system settings keys if missing
  const sysExtra: Array<[string, string, string]> = [
    ['radius_enabled', '0', 'Aktifkan sinkronisasi eksternal FreeRADIUS'],
    ['radius_host', '127.0.0.1', 'Host server FreeRADIUS / SQL'],
    ['radius_port', '1812', 'Port auth FreeRADIUS'],
    ['radius_acct_port', '1813', 'Port accounting FreeRADIUS'],
    ['radius_nas_identifier', 'khalifa-nas', 'NAS Identifier FreeRADIUS'],
    ['wa_cloud_phone_id', '', 'WhatsApp Business Cloud API Phone Number ID'],
    ['wa_cloud_token_enc', '', 'Encrypted WhatsApp Business Cloud API Access Token'],
    ['wa_baileys_bridge_url', '', 'Opsional HTTP bridge eksternal Baileys'],
  ];
  for (const [k, v, d] of sysExtra) {
    const exists = await db.queryOne('SELECT key FROM system_settings WHERE key = $1', [k]);
    if (!exists) {
      await db.run('INSERT INTO system_settings (key, value, description) VALUES ($1, $2, $3)', [k, v, d]);
    }
  }
}
