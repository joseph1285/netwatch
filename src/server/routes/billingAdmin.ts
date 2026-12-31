import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { db } from '../db/index.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  generateInvoicesForPeriod,
  getBillingLocalParts,
  getBillingSettings,
  runAutoIsolirCycle,
} from '../billing/billingEngine.ts';

const router = Router();
router.use(requireAuth);

const BACKUP_DIR = path.resolve(process.cwd(), 'data/backups');

async function createJsonBackupSnapshot(type: 'manual' | 'auto' | 'pre_delete', actor: string) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `khalifa-backup-${type}-${stamp}.json`;
  const filePath = path.join(BACKUP_DIR, fileName);

  const payload = {
    createdAt: new Date().toISOString(),
    createdBy: actor,
    type,
    tables: {
      billing_settings: await db.query('SELECT * FROM billing_settings'),
      packages: await db.query('SELECT * FROM packages'),
      routers: await db.query('SELECT id, name, host, api_port, use_tls, normal_pppoe_profile, isolir_pppoe_profile, isolir_hotspot_profile, isolir_address_list, isolir_method, is_default, is_active FROM routers'),
      customers: await db.query('SELECT * FROM customers'),
      customer_services: await db.query('SELECT id, customer_id, package_id, router_id, service_type, pppoe_username, mac_address, ip_address, price_override, is_active FROM customer_services'),
      invoices: await db.query('SELECT * FROM invoices'),
      invoice_items: await db.query('SELECT * FROM invoice_items'),
      cash_accounts: await db.query('SELECT * FROM cash_accounts'),
      payments: await db.query('SELECT id, payment_number, customer_id, cash_account_id, payment_method, amount, admin_fee, total_paid, status, notes, paid_at, verified_by, is_deleted, created_at FROM payments'),
      payment_allocations: await db.query('SELECT * FROM payment_allocations'),
      expenses: await db.query('SELECT * FROM expenses'),
      isolation_logs: await db.query('SELECT * FROM isolation_logs ORDER BY id DESC LIMIT 500'),
      whatsapp_templates: await db.query('SELECT * FROM whatsapp_templates'),
    },
  };

  const json = JSON.stringify(payload, null, 2);
  fs.writeFileSync(filePath, json, 'utf8');
  const sizeBytes = Buffer.byteLength(json, 'utf8');

  const ins = await db.run(
    `INSERT INTO backups (backup_name, backup_type, size_bytes, file_path, created_by)
     VALUES ($1, $2, $3, $4, $5)`,
    [fileName, type, sizeBytes, fileName, actor]
  );

  return { id: ins.lastInsertId, backup_name: fileName, size_bytes: sizeBytes };
}

const VALID_THEME_PRESETS = new Set([
  'light',
  'soft-pro',
  'sage-breeze',
  'ocean-calm',
  'warm-sand',
  'dark',
  'nordic-night',
]);

async function getStoredDefaultTheme(): Promise<string> {
  const row = await db.queryOne<{ value: string }>(
    "SELECT value FROM system_settings WHERE key = 'default_theme'"
  );
  return row?.value && VALID_THEME_PRESETS.has(row.value) ? row.value : 'light';
}

async function upsertDefaultTheme(themeId: string): Promise<void> {
  const exists = await db.queryOne<{ key: string }>(
    "SELECT key FROM system_settings WHERE key = 'default_theme'"
  );
  if (exists) {
    await db.run(
      "UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'default_theme'",
      [themeId]
    );
  } else {
    await db.run(
      'INSERT INTO system_settings (key, value, description) VALUES ($1, $2, $3)',
      ['default_theme', themeId, 'Default UI theme preset']
    );
  }
}

// --- SETTING BILL & COMPANY PROFILE / BRANDING ---
router.get('/billing/branding', async (_req, res) => {
  const s = await getBillingSettings();
  const defaultTheme = await getStoredDefaultTheme();
  res.json({
    billing_title: s.billing_title || 'Khalifa Billing',
    isp_name: s.isp_name || 'Khalifa Network',
    isp_address: s.isp_address || '',
    isp_phone: s.isp_phone || '',
    isp_email: s.isp_email || '',
    isp_logo_data_url: s.isp_logo_data_url || '',
    footer_text: s.footer_text || '',
    default_theme: defaultTheme,
  });
});

router.put('/billing/branding', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const billingTitle = String(b.billing_title || '').trim() || 'Khalifa Billing';
  const ispName = String(b.isp_name || '').trim() || 'Khalifa Network';
  const ispAddress = String(b.isp_address || '').trim();
  const ispPhone = String(b.isp_phone || '').trim();
  const ispEmail = String(b.isp_email || '').trim();
  const footerText = String(b.footer_text || '').trim();
  const logoDataUrl = String(b.isp_logo_data_url || '').trim();

  if (logoDataUrl && !/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(logoDataUrl)) {
    res.status(400).json({ error: 'Format logo tidak valid. Gunakan file gambar PNG, JPG, WebP, atau SVG.' });
    return;
  }
  if (logoDataUrl.length > 2_800_000) {
    res.status(400).json({ error: 'Ukuran file logo terlalu besar (maksimal 2 MB).' });
    return;
  }

  await db.run(
    `UPDATE billing_settings SET
      billing_title = $1,
      isp_name = $2,
      isp_address = $3,
      isp_phone = $4,
      isp_email = $5,
      isp_logo_data_url = $6,
      footer_text = $7,
      updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [billingTitle, ispName, ispAddress, ispPhone, ispEmail, logoDataUrl, footerText]
  );

  if (typeof b.default_theme === 'string' && VALID_THEME_PRESETS.has(b.default_theme)) {
    await upsertDefaultTheme(b.default_theme);
  }

  await writeAuditLog(
    req,
    'UPDATE_BRANDING',
    'billing_settings',
    1,
    `Memperbarui branding bisnis (${ispName} / ${billingTitle})`
  );

  const s = await getBillingSettings();
  const defaultTheme = await getStoredDefaultTheme();
  res.json({
    billing_title: s.billing_title,
    isp_name: s.isp_name,
    isp_address: s.isp_address,
    isp_phone: s.isp_phone,
    isp_email: s.isp_email,
    isp_logo_data_url: s.isp_logo_data_url,
    footer_text: s.footer_text,
    default_theme: defaultTheme,
  });
});

router.put('/billing/theme-default', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const requestedTheme = String(req.body?.default_theme || '').trim();
  if (!VALID_THEME_PRESETS.has(requestedTheme)) {
    res.status(400).json({ error: 'Pilihan tema default tidak valid.' });
    return;
  }

  await upsertDefaultTheme(requestedTheme);
  await writeAuditLog(
    req,
    'UPDATE_DEFAULT_THEME',
    'system_settings',
    0,
    `Mengubah tema default aplikasi ke "${requestedTheme}"`
  );

  res.json({ ok: true, default_theme: requestedTheme });
});

router.get('/billing/settings', requirePermission('billing:read'), async (_req, res) => {
  res.json(await getBillingSettings());
});

router.put('/billing/settings', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const logoDataUrl = String(b.isp_logo_data_url || '').trim();
  if (logoDataUrl && !/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(logoDataUrl)) {
    res.status(400).json({ error: 'Format logo tidak valid. Gunakan file gambar PNG, JPG, WebP, atau SVG.' });
    return;
  }
  if (logoDataUrl.length > 2_800_000) {
    res.status(400).json({ error: 'Ukuran file logo terlalu besar (maksimal 2 MB).' });
    return;
  }

  await db.run(
    `UPDATE billing_settings SET
      auto_generate_enabled = $1,
      generate_day = $2,
      due_day = $3,
      billing_mode = $4,
      grace_period_days = $5,
      auto_isolir_enabled = $6,
      isolir_hour = $7,
      auto_unisolir_enabled = $8,
      unisolir_schedule = $9,
      holidays_json = $10,
      prorata_enabled = $11,
      installation_fee_default = $12,
      late_fee_enabled = $13,
      late_fee_amount = $14,
      tax_percent = $15,
      rounding_unit = $16,
      notify_before_isolir_days = $17,
      isp_name = $18,
      isp_address = $19,
      isp_phone = $20,
      isp_email = $21,
      isp_logo_data_url = $22,
      billing_title = COALESCE(NULLIF($23, ''), billing_title),
      footer_text = COALESCE($24, footer_text),
      updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [
      b.auto_generate_enabled ? 1 : 0,
      Math.min(28, Math.max(1, Number(b.generate_day || 1))),
      Math.min(28, Math.max(1, Number(b.due_day || 10))),
      b.billing_mode === 'installation_date' ? 'installation_date' : 'start_of_month',
      Math.max(0, Number(b.grace_period_days || 0)),
      b.auto_isolir_enabled ? 1 : 0,
      String(b.isolir_hour || '01:00').trim(),
      b.auto_unisolir_enabled ? 1 : 0,
      String(b.unisolir_schedule || 'realtime').trim(),
      typeof b.holidays_json === 'string' ? b.holidays_json : JSON.stringify(b.holidays || []),
      b.prorata_enabled ? 1 : 0,
      Math.max(0, Math.round(Number(b.installation_fee_default || 0))),
      b.late_fee_enabled ? 1 : 0,
      Math.max(0, Math.round(Number(b.late_fee_amount || 0))),
      Math.max(0, Number(b.tax_percent || 0)),
      Math.max(1, Math.round(Number(b.rounding_unit || 1))),
      Math.max(0, Number(b.notify_before_isolir_days || 2)),
      String(b.isp_name || 'Khalifa Network').trim(),
      String(b.isp_address || '').trim(),
      String(b.isp_phone || '').trim(),
      String(b.isp_email || '').trim(),
      logoDataUrl,
      b.billing_title !== undefined ? String(b.billing_title).trim() : '',
      b.footer_text !== undefined ? String(b.footer_text).trim() : null,
    ]
  );

  await writeAuditLog(req, 'UPDATE_BILLING_SETTINGS', 'billing_settings', 1, 'Memperbarui Setting Bill & Profil ISP');
  res.json(await getBillingSettings());
});

router.post('/billing/run-billing-now', requirePermission('billing:write'), async (req: AuthenticatedRequest, res) => {
  const period = String(req.body?.period || getBillingLocalParts().period);
  const sendWhatsapp = Boolean(req.body?.sendWhatsapp);
  const runIsolir = Boolean(req.body?.runIsolir);

  const invoiceResult = await generateInvoicesForPeriod({
    period,
    sendWhatsapp,
    includeInstallationFee: Boolean(req.body?.includeInstallationFee),
    actor: req.auth?.username || 'admin',
    respectScheduleDay: false,
  });

  const isolirResult = runIsolir
    ? await runAutoIsolirCycle({ manual: true, actor: req.auth?.username || 'admin' })
    : null;

  await writeAuditLog(
    req,
    'RUN_BILLING_MANUAL',
    'billing',
    period,
    `Billing manual ${period}: ${invoiceResult.createdCount} invoice dibuat${invoiceResult.skippedCurrentMonthInstall ? `, ${invoiceResult.skippedCurrentMonthInstall} pasang bulan ini ditunda` : ''}${invoiceResult.skippedUnpaidPrevious ? `, ${invoiceResult.skippedUnpaidPrevious} tunggakan bulan lalu dilewati` : ''}${isolirResult ? `, ${isolirResult.isolatedCount} diisolir` : ''}`
  );
  res.json({ invoiceResult, isolirResult });
});

// --- RBAC ROLES & PERMISSIONS ---
router.get('/billing/rbac/roles', requirePermission('users:manage'), async (_req, res) => {
  const roles = await db.query<{ id: number; name: string; description: string }>('SELECT * FROM roles ORDER BY id ASC');
  const perms = await db.query<{ id: number; code: string; description: string }>('SELECT * FROM permissions ORDER BY code ASC');
  const links = await db.query<{ role_id: number; permission_id: number }>('SELECT * FROM role_permissions');

  res.json({
    roles: roles.map((r) => ({
      ...r,
      permissionIds: links.filter((l) => l.role_id === r.id).map((l) => l.permission_id),
    })),
    permissions: perms,
  });
});

router.put('/billing/rbac/roles/:id/permissions', requirePermission('users:manage'), async (req: AuthenticatedRequest, res) => {
  const roleId = Number(req.params.id);
  const permIds: number[] = Array.isArray(req.body?.permissionIds) ? req.body.permissionIds.map(Number) : [];

  const role = await db.queryOne<{ name: string }>('SELECT name FROM roles WHERE id = $1', [roleId]);
  if (!role) {
    res.status(404).json({ error: 'Role tidak ditemukan' });
    return;
  }
  if (role.name === 'super_admin') {
    res.status(400).json({ error: 'Hak akses Super Admin tidak boleh dikurangi' });
    return;
  }

  await db.transaction(async () => {
    await db.run('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
    for (const pid of permIds) {
      await db.run('INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)', [roleId, pid]);
    }
  });

  await writeAuditLog(req, 'UPDATE_ROLE_PERMISSIONS', 'role', roleId, `Update ${permIds.length} permission pada role ${role.name}`);
  res.json({ ok: true });
});

// --- BACKUP & RESTORE ---
router.get('/billing/backups', requirePermission('settings:manage'), async (_req, res) => {
  const rows = await db.query('SELECT * FROM backups ORDER BY id DESC LIMIT 50');
  res.json(rows);
});

router.post('/billing/backups', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const bkp = await createJsonBackupSnapshot('manual', req.auth?.username || 'admin');
  await writeAuditLog(req, 'CREATE_BACKUP', 'backup', bkp.id, `Backup manual ${bkp.backup_name}`);
  res.status(201).json(bkp);
});

router.get('/billing/backups/:id/download', requirePermission('settings:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.queryOne<{ backup_name: string; file_path: string }>('SELECT backup_name, file_path FROM backups WHERE id = $1', [id]);
  if (!row) {
    res.status(404).json({ error: 'Backup tidak ditemukan' });
    return;
  }
  const resolved = path.resolve(BACKUP_DIR, path.basename(row.file_path));
  if (!resolved.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'File backup tidak tersedia di disk' });
    return;
  }
  res.download(resolved, row.backup_name);
});

router.post('/billing/backups/restore', requirePermission('data:delete'), async (req: AuthenticatedRequest, res) => {
  if (!req.auth?.roles.includes('super_admin')) {
    res.status(403).json({ error: 'Restore database hanya diizinkan untuk Super Admin' });
    return;
  }
  const tables = req.body?.tables;
  if (!tables || typeof tables !== 'object') {
    res.status(400).json({ error: 'Format file backup JSON tidak valid' });
    return;
  }

  // Always save safety snapshot before restoring
  await createJsonBackupSnapshot('pre_delete', req.auth.username);

  let restoredPackages = 0;
  let restoredCustomers = 0;

  await db.transaction(async () => {
    if (Array.isArray(tables.packages)) {
      for (const p of tables.packages) {
        const exists = await db.queryOne('SELECT id FROM packages WHERE code = $1', [p.code]);
        if (!exists && p.name && p.code) {
          await db.run(
            `INSERT INTO packages (name, code, price, download_mbps, upload_mbps, validity_days, billing_cycle, installation_fee, extra_fee, mikrotik_profile, mikrotik_isolir_profile, radius_group, description, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            [
              p.name, p.code, p.price || 0, p.download_mbps || 10, p.upload_mbps || 10,
              p.validity_days || 30, p.billing_cycle || 'monthly', p.installation_fee || 0,
              p.extra_fee || 0, p.mikrotik_profile || 'default', p.mikrotik_isolir_profile || 'ISOLIR',
              p.radius_group || '', p.description || '', p.is_active ? 1 : 0,
            ]
          );
          restoredPackages++;
        }
      }
    }
    if (Array.isArray(tables.customers)) {
      for (const c of tables.customers) {
        const exists = await db.queryOne('SELECT id FROM customers WHERE customer_code = $1', [c.customer_code]);
        if (!exists && c.customer_code && c.full_name) {
          await db.run(
            `INSERT INTO customers (customer_code, full_name, address, area, whatsapp_number, coordinates, technician_notes, installation_date, due_day, status, payment_status, connection_status, isolir_exempt, is_free_customer, custom_discount)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
            [
              c.customer_code, c.full_name, c.address || '', c.area || 'Umum', c.whatsapp_number || '',
              c.coordinates || '', c.technician_notes || '', c.installation_date || '', c.due_day || 10,
              c.status || 'active', c.payment_status || 'paid', c.connection_status || 'unknown',
              c.isolir_exempt ? 1 : 0, c.is_free_customer ? 1 : 0, c.custom_discount || 0,
            ]
          );
          restoredCustomers++;
        }
      }
    }
  });

  await writeAuditLog(req, 'RESTORE_BACKUP', 'backup', 'restore', `Restore backup: ${restoredPackages} paket, ${restoredCustomers} pelanggan dipulihkan`);
  res.json({ ok: true, restoredPackages, restoredCustomers });
});

// --- HAPUS DATA (SUPER ADMIN ONLY WITH IMPACT PREVIEW & AUTO BACKUP) ---
router.post('/billing/hapus-data/preview', requirePermission('data:delete'), async (req: AuthenticatedRequest, res) => {
  if (!req.auth?.roles.includes('super_admin')) {
    res.status(403).json({ error: 'Halaman Hapus Data hanya dapat diakses oleh Super Admin' });
    return;
  }

  const target = String(req.body?.target || '');
  const period = String(req.body?.period || '').trim();
  const specificId = req.body?.specificId ? Number(req.body.specificId) : null;

  let affectedCount = 0;
  let impactNote = '';

  if (target === 'invoices_by_period') {
    if (!period) {
      res.status(400).json({ error: 'Periode invoice (YYYY-MM) wajib dipilih' });
      return;
    }
    const row = await db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM invoices WHERE billing_period = $1 AND is_deleted = 0`,
      [period]
    );
    affectedCount = Number(row?.cnt || 0);
    impactNote = `Menandai ${affectedCount} invoice periode ${period} sebagai terhapus (soft delete) agar histori audit keuangan tetap aman.`;
  } else if (target === 'customer_single') {
    const row = await db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM customers WHERE id = $1 AND is_deleted = 0',
      [specificId]
    );
    affectedCount = Number(row?.cnt || 0);
    impactNote = `Menonaktifkan dan menyembunyikan data pelanggan ID #${specificId} beserta tagihan aktifnya (soft delete).`;
  } else if (target === 'payments_by_period') {
    if (!period) {
      res.status(400).json({ error: 'Periode pembayaran (YYYY-MM) wajib dipilih' });
      return;
    }
    const row = await db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM payments WHERE paid_at LIKE $1 AND is_deleted = 0`,
      [`${period}%`]
    );
    affectedCount = Number(row?.cnt || 0);
    impactNote = `Membatalkan / soft delete ${affectedCount} transaksi pembayaran pada periode ${period}. Saldo kas terkait akan tetap tercatat di audit log.`;
  } else if (target === 'payment_single') {
    const row = await db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM payments WHERE id = $1 AND is_deleted = 0',
      [specificId]
    );
    affectedCount = Number(row?.cnt || 0);
    impactNote = `Melakukan pembatalan & soft delete transaksi pembayaran #${specificId} dengan menjaga jejak audit.`;
  } else if (target === 'whatsapp_history') {
    const row = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM whatsapp_messages');
    affectedCount = Number(row?.cnt || 0);
    impactNote = `Menghapus permanen ${affectedCount} riwayat pesan WhatsApp dan antrean notifikasi lama.`;
  } else {
    res.status(400).json({ error: 'Target penghapusan tidak valid' });
    return;
  }

  res.json({ target, period, specificId, affectedCount, impactNote });
});

router.post('/billing/hapus-data/execute', requirePermission('data:delete'), async (req: AuthenticatedRequest, res) => {
  if (!req.auth?.roles.includes('super_admin')) {
    res.status(403).json({ error: 'Hanya Super Admin yang dapat mengeksekusi penghapusan data' });
    return;
  }

  const target = String(req.body?.target || '');
  const period = String(req.body?.period || '').trim();
  const specificId = req.body?.specificId ? Number(req.body.specificId) : null;
  const confirmText = String(req.body?.confirmText || '').trim();

  if (confirmText !== 'HAPUS') {
    res.status(400).json({ error: 'Ketik kata konfirmasi HAPUS untuk melanjutkan' });
    return;
  }

  // Mandatory automatic backup snapshot before deletion
  const backup = await createJsonBackupSnapshot('pre_delete', req.auth.username);
  let affected = 0;

  await db.transaction(async () => {
    if (target === 'invoices_by_period' && period) {
      const r = await db.run(
        `UPDATE invoices SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP, active_period_key = NULL
         WHERE billing_period = $1 AND is_deleted = 0`,
        [period]
      );
      affected = r.changes;
    } else if (target === 'customer_single' && specificId) {
      const r = await db.run(
        `UPDATE customers SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP, status = 'inactive' WHERE id = $1 AND is_deleted = 0`,
        [specificId]
      );
      affected = r.changes;
    } else if (target === 'payments_by_period' && period) {
      const r = await db.run(
        `UPDATE payments SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP, status = 'cancelled'
         WHERE paid_at LIKE $1 AND is_deleted = 0`,
        [`${period}%`]
      );
      affected = r.changes;
    } else if (target === 'payment_single' && specificId) {
      const r = await db.run(
        `UPDATE payments SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP, status = 'cancelled' WHERE id = $1 AND is_deleted = 0`,
        [specificId]
      );
      affected = r.changes;
    } else if (target === 'whatsapp_history') {
      const r = await db.run('DELETE FROM whatsapp_messages');
      await db.run('DELETE FROM notification_queue');
      affected = r.changes;
    }
  });

  await writeAuditLog(
    req,
    'DELETE_DATA',
    target,
    period || String(specificId || 'all'),
    `Eksekusi Hapus Data (${affected} record), backup otomatis: ${backup.backup_name}`
  );
  res.json({ ok: true, affected, backup });
});

export default router;
