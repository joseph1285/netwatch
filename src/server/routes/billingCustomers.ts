import { Router } from 'express';
import { db } from '../db/index.ts';
import { decryptSecret, encryptSecret } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import { syncCustomerToRadius } from '../billing/radiusAdapter.ts';

const router = Router();
router.use(requireAuth);

// --- PACKAGES ---
router.get('/billing/packages', requirePermission('billing:read'), async (_req, res) => {
  const rows = await db.query(
    `SELECT p.*,
       (SELECT COUNT(*) FROM customer_services cs JOIN customers c ON c.id = cs.customer_id
        WHERE cs.package_id = p.id AND cs.is_active = 1 AND c.is_deleted = 0) as subscriber_count
     FROM packages p
     ORDER BY p.download_mbps ASC, p.id ASC`
  );
  res.json(rows);
});

router.post('/billing/packages', requirePermission('packages:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const code = String(b.code || `PKG-${Date.now().toString().slice(-5)}`).trim().toUpperCase();
  if (!name) {
    res.status(400).json({ error: 'Nama paket wajib diisi' });
    return;
  }

  const ins = await db.run(
    `INSERT INTO packages (
      name, code, price, download_mbps, upload_mbps, validity_days, billing_cycle,
      installation_fee, extra_fee, mikrotik_profile, mikrotik_isolir_profile, radius_group,
      description, is_active
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      name,
      code,
      Math.max(0, Math.round(Number(b.price || 0))),
      Math.max(1, Math.round(Number(b.download_mbps || 10))),
      Math.max(1, Math.round(Number(b.upload_mbps || 10))),
      Math.max(1, Math.round(Number(b.validity_days || 30))),
      String(b.billing_cycle || 'monthly'),
      Math.max(0, Math.round(Number(b.installation_fee || 0))),
      Math.max(0, Math.round(Number(b.extra_fee || 0))),
      String(b.mikrotik_profile || 'default').trim(),
      String(b.mikrotik_isolir_profile || 'ISOLIR').trim(),
      String(b.radius_group || b.mikrotik_profile || '').trim(),
      String(b.description || '').trim(),
      b.is_active === false || b.is_active === 0 ? 0 : 1,
    ]
  );

  await writeAuditLog(req, 'CREATE_PACKAGE', 'package', ins.lastInsertId, `Paket ${name} (${code})`);
  res.status(201).json({ id: ins.lastInsertId });
});

router.put('/billing/packages/:id', requirePermission('packages:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  await db.run(
    `UPDATE packages SET
      name = $1, code = $2, price = $3, download_mbps = $4, upload_mbps = $5,
      validity_days = $6, billing_cycle = $7, installation_fee = $8, extra_fee = $9,
      mikrotik_profile = $10, mikrotik_isolir_profile = $11, radius_group = $12,
      description = $13, is_active = $14, updated_at = CURRENT_TIMESTAMP
     WHERE id = $15`,
    [
      String(b.name || '').trim(),
      String(b.code || '').trim(),
      Math.max(0, Math.round(Number(b.price || 0))),
      Math.max(1, Math.round(Number(b.download_mbps || 10))),
      Math.max(1, Math.round(Number(b.upload_mbps || 10))),
      Math.max(1, Math.round(Number(b.validity_days || 30))),
      String(b.billing_cycle || 'monthly'),
      Math.max(0, Math.round(Number(b.installation_fee || 0))),
      Math.max(0, Math.round(Number(b.extra_fee || 0))),
      String(b.mikrotik_profile || 'default').trim(),
      String(b.mikrotik_isolir_profile || 'ISOLIR').trim(),
      String(b.radius_group || '').trim(),
      String(b.description || '').trim(),
      b.is_active === false || b.is_active === 0 ? 0 : 1,
      id,
    ]
  );
  await writeAuditLog(req, 'UPDATE_PACKAGE', 'package', id, `Update paket ${b.name}`);
  res.json({ ok: true });
});

router.delete('/billing/packages/:id', requirePermission('packages:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  await db.run('UPDATE packages SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
  await writeAuditLog(req, 'DEACTIVATE_PACKAGE', 'package', id, 'Menonaktifkan paket internet');
  res.json({ ok: true });
});

// --- CUSTOMERS ---
router.get('/billing/customers', requirePermission('customers:read'), async (req, res) => {
  const search = String(req.query.search || '').trim();
  const area = String(req.query.area || '').trim();
  const packageId = req.query.packageId ? Number(req.query.packageId) : null;
  const paymentStatus = String(req.query.paymentStatus || '').trim();
  const connectionStatus = String(req.query.connectionStatus || '').trim();
  const status = String(req.query.status || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(200, Math.max(10, Number(req.query.limit || 25)));
  const offset = (page - 1) * limit;

  const where: string[] = ['c.is_deleted = 0'];
  const params: unknown[] = [];

  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(c.full_name ILIKE $${idx} OR c.customer_code ILIKE $${idx} OR c.whatsapp_number ILIKE $${idx} OR c.address ILIKE $${idx} OR COALESCE(cs.pppoe_username, '') ILIKE $${idx})`
    );
  }
  if (area && area !== 'all') {
    params.push(area);
    where.push(`c.area = $${params.length}`);
  }
  if (packageId) {
    params.push(packageId);
    where.push(`cs.package_id = $${params.length}`);
  }
  if (paymentStatus && paymentStatus !== 'all') {
    params.push(paymentStatus);
    where.push(`c.payment_status = $${params.length}`);
  }
  if (connectionStatus && connectionStatus !== 'all') {
    params.push(connectionStatus);
    where.push(`c.connection_status = $${params.length}`);
  }
  if (status && status !== 'all') {
    params.push(status);
    where.push(`c.status = $${params.length}`);
  }

  const whereSql = where.join(' AND ');
  const countRow = await db.queryOne<{ cnt: number }>(
    `SELECT COUNT(DISTINCT c.id) as cnt
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     WHERE ${whereSql}`,
    params
  );

  const listParams = [...params, limit, offset];
  const rows = await db.query(
    `SELECT c.*,
            cs.id as service_id, cs.package_id, cs.router_id, cs.service_type,
            cs.pppoe_username, cs.mac_address, cs.ip_address, cs.price_override,
            p.name as package_name, p.price as package_price, p.download_mbps, p.upload_mbps,
            r.name as router_name,
            COALESCE((SELECT SUM(remaining_amount) FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status IN ('unpaid', 'partial', 'overdue')), 0) as total_unpaid
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     LEFT JOIN routers r ON r.id = cs.router_id
     WHERE ${whereSql}
     ORDER BY c.id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    listParams
  );

  const areas = await db.query<{ area: string }>(
    `SELECT DISTINCT area FROM customers WHERE is_deleted = 0 AND area != '' ORDER BY area ASC`
  );

  res.json({
    items: rows,
    total: Number(countRow?.cnt || 0),
    page,
    limit,
    areas: areas.map((a) => a.area),
  });
});

router.get('/billing/customers/export', requirePermission('customers:read'), async (_req, res) => {
  const rows = await db.query<{
    customer_code: string;
    full_name: string;
    area: string;
    whatsapp_number: string;
    address: string;
    package_name: string;
    package_price: number;
    pppoe_username: string;
    ip_address: string;
    mac_address: string;
    installation_date: string;
    due_day: number;
    status: string;
    payment_status: string;
  }>(
    `SELECT c.customer_code, c.full_name, c.area, c.whatsapp_number, c.address,
            COALESCE(p.name, '-') as package_name, COALESCE(cs.price_override, p.price, 0) as package_price,
            COALESCE(cs.pppoe_username, '') as pppoe_username, COALESCE(cs.ip_address, '') as ip_address,
            COALESCE(cs.mac_address, '') as mac_address, c.installation_date, c.due_day,
            c.status, c.payment_status
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE c.is_deleted = 0
     ORDER BY c.id ASC`
  );
  res.json(rows);
});

router.get('/billing/customers/:id', requirePermission('customers:read'), async (req, res) => {
  const id = Number(req.params.id);
  const customer = await db.queryOne<Record<string, unknown>>(
    `SELECT c.*,
            cs.id as service_id, cs.package_id, cs.router_id, cs.service_type,
            cs.pppoe_username, cs.mac_address, cs.ip_address, cs.price_override,
            CASE WHEN cs.encrypted_pppoe_password != '' THEN 1 ELSE 0 END as has_pppoe_password,
            p.name as package_name, p.price as package_price, p.download_mbps, p.upload_mbps, p.mikrotik_profile,
            r.name as router_name
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     LEFT JOIN routers r ON r.id = cs.router_id
     WHERE c.id = $1 AND c.is_deleted = 0`,
    [id]
  );

  if (!customer) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
    return;
  }

  const invoices = await db.query(
    `SELECT * FROM invoices WHERE customer_id = $1 AND is_deleted = 0 ORDER BY billing_period DESC, id DESC`,
    [id]
  );
  const payments = await db.query(
    `SELECT py.*, ca.name as cash_account_name
     FROM payments py
     LEFT JOIN cash_accounts ca ON ca.id = py.cash_account_id
     WHERE py.customer_id = $1 AND py.is_deleted = 0
     ORDER BY py.id DESC`,
    [id]
  );
  const packageChanges = await db.query(
    `SELECT * FROM package_change_logs WHERE customer_id = $1 ORDER BY id DESC`,
    [id]
  );
  const isolationLogs = await db.query(
    `SELECT il.*, r.name as router_name
     FROM isolation_logs il
     LEFT JOIN routers r ON r.id = il.router_id
     WHERE il.customer_id = $1
     ORDER BY il.id DESC LIMIT 50`,
    [id]
  );
  const radiusSessions = await db.query(
    `SELECT * FROM radius_accounts WHERE customer_id = $1 ORDER BY updated_at DESC`,
    [id]
  );
  const whatsappLogs = await db.query(
    `SELECT id, template_key, status, message_body, error_message, sent_at, created_at
     FROM whatsapp_messages WHERE customer_id = $1 ORDER BY id DESC LIMIT 30`,
    [id]
  );

  res.json({
    customer,
    invoices,
    payments,
    packageChanges,
    isolationLogs,
    radiusSessions,
    whatsappLogs,
  });
});

router.post(
  '/billing/customers/:id/reveal-password',
  requirePermission('customers:reveal_password'),
  async (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const svc = await db.queryOne<{ encrypted_pppoe_password: string; pppoe_username: string }>(
      'SELECT encrypted_pppoe_password, pppoe_username FROM customer_services WHERE customer_id = $1 AND is_active = 1 LIMIT 1',
      [id]
    );
    if (!svc) {
      res.status(404).json({ error: 'Layanan pelanggan tidak ditemukan' });
      return;
    }
    const plain = svc.encrypted_pppoe_password ? decryptSecret(svc.encrypted_pppoe_password) : '';
    await writeAuditLog(req, 'REVEAL_PPPOE_PASSWORD', 'customer', id, `Akses password PPPoE (${svc.pppoe_username})`);
    res.json({ password: plain });
  }
);

router.post('/billing/customers', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const fullName = String(b.full_name || '').trim();
  if (!fullName) {
    res.status(400).json({ error: 'Nama pelanggan wajib diisi' });
    return;
  }

  const code = String(b.customer_code || `KHL-${Date.now().toString().slice(-6)}`).trim().toUpperCase();
  const existingCode = await db.queryOne('SELECT id FROM customers WHERE customer_code = $1', [code]);
  if (existingCode) {
    res.status(409).json({ error: `ID/Nomor pelanggan ${code} sudah terdaftar` });
    return;
  }

  const customerId = await db.transaction(async () => {
    const ins = await db.run(
      `INSERT INTO customers (
        customer_code, full_name, address, area, whatsapp_number, coordinates, technician_notes,
        installation_date, due_day, status, payment_status, connection_status,
        isolir_exempt, is_free_customer, custom_discount, mikrotik_id, radius_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'paid', 'unknown', $11, $12, $13, $14, $15)`,
      [
        code,
        fullName,
        String(b.address || '').trim(),
        String(b.area || 'Umum').trim(),
        String(b.whatsapp_number || '').trim(),
        String(b.coordinates || '').trim(),
        String(b.technician_notes || '').trim(),
        String(b.installation_date || new Date().toISOString().slice(0, 10)),
        Math.min(28, Math.max(1, Number(b.due_day || 10))),
        ['active', 'isolated', 'suspended', 'inactive'].includes(b.status) ? b.status : 'active',
        b.isolir_exempt ? 1 : 0,
        b.is_free_customer ? 1 : 0,
        Math.max(0, Math.round(Number(b.custom_discount || 0))),
        String(b.mikrotik_id || '').trim(),
        String(b.radius_id || '').trim(),
      ]
    );

    const cid = ins.lastInsertId;
    const pppoeUsername = String(b.pppoe_username || '').trim();
    const encPass = b.pppoe_password ? encryptSecret(String(b.pppoe_password)) : '';
    const pkgId = b.package_id ? Number(b.package_id) : null;

    await db.run(
      `INSERT INTO customer_services (
        customer_id, package_id, router_id, service_type, pppoe_username,
        encrypted_pppoe_password, mac_address, ip_address, price_override, activated_at, is_active
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP, 1)`,
      [
        cid,
        pkgId,
        b.router_id ? Number(b.router_id) : null,
        ['pppoe', 'hotspot', 'static_ip'].includes(b.service_type) ? b.service_type : 'pppoe',
        pppoeUsername,
        encPass,
        String(b.mac_address || '').trim(),
        String(b.ip_address || '').trim(),
        b.price_override !== undefined && b.price_override !== '' && b.price_override !== null
          ? Math.max(0, Math.round(Number(b.price_override)))
          : null,
      ]
    );

    if (pppoeUsername) {
      const pkg = pkgId ? await db.queryOne<{ radius_group: string; mikrotik_profile: string }>('SELECT radius_group, mikrotik_profile FROM packages WHERE id = $1', [pkgId]) : null;
      await syncCustomerToRadius({
        customerId: cid,
        username: pppoeUsername,
        groupName: pkg?.radius_group || pkg?.mikrotik_profile || 'default',
        ipAddress: String(b.ip_address || '').trim(),
        isolated: b.status === 'isolated',
      });
    }

    return cid;
  });

  await writeAuditLog(req, 'CREATE_CUSTOMER', 'customer', customerId, `Pelanggan baru ${fullName} (${code})`);
  res.status(201).json({ id: customerId, customer_code: code });
});

router.put('/billing/customers/:id', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};

  const existingSvc = await db.queryOne<{
    id: number;
    package_id: number | null;
    price_override: number | null;
    package_name: string | null;
    package_price: number | null;
  }>(
    `SELECT cs.id, cs.package_id, cs.price_override, p.name as package_name, p.price as package_price
     FROM customer_services cs
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE cs.customer_id = $1 AND cs.is_active = 1 LIMIT 1`,
    [id]
  );

  const newPkgId = b.package_id ? Number(b.package_id) : null;
  const newOverride =
    b.price_override !== undefined && b.price_override !== '' && b.price_override !== null
      ? Math.max(0, Math.round(Number(b.price_override)))
      : null;

  await db.transaction(async () => {
    await db.run(
      `UPDATE customers SET
        customer_code = $1, full_name = $2, address = $3, area = $4, whatsapp_number = $5,
        coordinates = $6, technician_notes = $7, installation_date = $8, due_day = $9,
        status = $10, isolir_exempt = $11, is_free_customer = $12, custom_discount = $13,
        mikrotik_id = $14, radius_id = $15, updated_at = CURRENT_TIMESTAMP
       WHERE id = $16`,
      [
        String(b.customer_code || '').trim(),
        String(b.full_name || '').trim(),
        String(b.address || '').trim(),
        String(b.area || 'Umum').trim(),
        String(b.whatsapp_number || '').trim(),
        String(b.coordinates || '').trim(),
        String(b.technician_notes || '').trim(),
        String(b.installation_date || '').trim(),
        Math.min(28, Math.max(1, Number(b.due_day || 10))),
        ['active', 'isolated', 'suspended', 'inactive'].includes(b.status) ? b.status : 'active',
        b.isolir_exempt ? 1 : 0,
        b.is_free_customer ? 1 : 0,
        Math.max(0, Math.round(Number(b.custom_discount || 0))),
        String(b.mikrotik_id || '').trim(),
        String(b.radius_id || '').trim(),
        id,
      ]
    );

    if (existingSvc) {
      await db.run(
        `UPDATE customer_services SET
          package_id = $1, router_id = $2, service_type = $3, pppoe_username = $4,
          mac_address = $5, ip_address = $6, price_override = $7,
          encrypted_pppoe_password = CASE WHEN $8 != '' THEN $8 ELSE encrypted_pppoe_password END,
          updated_at = CURRENT_TIMESTAMP
         WHERE id = $9`,
        [
          newPkgId,
          b.router_id ? Number(b.router_id) : null,
          ['pppoe', 'hotspot', 'static_ip'].includes(b.service_type) ? b.service_type : 'pppoe',
          String(b.pppoe_username || '').trim(),
          String(b.mac_address || '').trim(),
          String(b.ip_address || '').trim(),
          newOverride,
          b.pppoe_password ? encryptSecret(String(b.pppoe_password)) : '',
          existingSvc.id,
        ]
      );

      // Record package/price change log
      const oldEffectivePrice = Number(existingSvc.price_override ?? existingSvc.package_price ?? 0);
      const newPkg = newPkgId
        ? await db.queryOne<{ name: string; price: number }>('SELECT name, price FROM packages WHERE id = $1', [newPkgId])
        : null;
      const newEffectivePrice = Number(newOverride ?? newPkg?.price ?? 0);

      if (existingSvc.package_id !== newPkgId || oldEffectivePrice !== newEffectivePrice) {
        await db.run(
          `INSERT INTO package_change_logs (customer_id, old_package_id, new_package_id, old_package_name, new_package_name, old_price, new_price, reason, changed_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            id,
            existingSvc.package_id,
            newPkgId,
            existingSvc.package_name || '-',
            newPkg?.name || '-',
            oldEffectivePrice,
            newEffectivePrice,
            String(b.package_change_reason || 'Perubahan paket / harga oleh admin'),
            req.auth?.username || 'admin',
          ]
        );
      }
    }
  });

  await writeAuditLog(req, 'UPDATE_CUSTOMER', 'customer', id, `Update data pelanggan ${b.full_name}`);
  res.json({ ok: true });
});

router.delete('/billing/customers/:id', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  await db.run(
    `UPDATE customers SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP, status = 'inactive' WHERE id = $1`,
    [id]
  );
  await writeAuditLog(req, 'SOFT_DELETE_CUSTOMER', 'customer', id, 'Menghapus pelanggan (soft delete)');
  res.json({ ok: true });
});

router.post('/billing/customers/import', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (rows.length === 0 || rows.length > 1000) {
    res.status(400).json({ error: 'Data import harus berisi 1 sampai 1000 baris pelanggan' });
    return;
  }

  const packages = await db.query<{ id: number; name: string; code: string }>('SELECT id, name, code FROM packages');
  let imported = 0;
  let skipped = 0;

  for (const row of rows) {
    const fullName = String(row.full_name || row.nama || '').trim();
    if (!fullName) {
      skipped++;
      continue;
    }
    const code = String(row.customer_code || row.id_pelanggan || `KHL-${Date.now().toString().slice(-4)}-${Math.floor(100 + Math.random() * 899)}`)
      .trim()
      .toUpperCase();
    const exists = await db.queryOne('SELECT id FROM customers WHERE customer_code = $1', [code]);
    if (exists) {
      skipped++;
      continue;
    }

    const pkgMatch = packages.find(
      (p) =>
        p.name.toLowerCase() === String(row.package_name || row.paket || '').trim().toLowerCase() ||
        p.code.toLowerCase() === String(row.package_code || '').trim().toLowerCase()
    );

    const ins = await db.run(
      `INSERT INTO customers (
        customer_code, full_name, address, area, whatsapp_number, installation_date, due_day, status, payment_status, connection_status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', 'paid', 'unknown')`,
      [
        code,
        fullName,
        String(row.address || row.alamat || '').trim(),
        String(row.area || row.wilayah || 'Umum').trim(),
        String(row.whatsapp_number || row.whatsapp || row.no_wa || '').trim(),
        String(row.installation_date || new Date().toISOString().slice(0, 10)),
        Math.min(28, Math.max(1, Number(row.due_day || row.jatuh_tempo || 10))),
      ]
    );
    if (ins.lastInsertId) {
      await db.run(
        `INSERT INTO customer_services (customer_id, package_id, service_type, pppoe_username, encrypted_pppoe_password, ip_address, mac_address, is_active)
         VALUES ($1, $2, 'pppoe', $3, $4, $5, $6, 1)`,
        [
          ins.lastInsertId,
          pkgMatch?.id ?? packages[0]?.id ?? null,
          String(row.pppoe_username || row.username_pppoe || '').trim(),
          row.pppoe_password ? encryptSecret(String(row.pppoe_password)) : '',
          String(row.ip_address || '').trim(),
          String(row.mac_address || '').trim(),
        ]
      );
      imported++;
    }
  }

  await writeAuditLog(req, 'IMPORT_CUSTOMERS', 'customer', 'bulk', `Import ${imported} pelanggan (${skipped} dilewati)`);
  res.json({ imported, skipped });
});

export default router;
