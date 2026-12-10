import { Router } from 'express';
import ExcelJS from 'exceljs';
import { db } from '../db/index.ts';
import { decryptSecret, encryptSecret } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import { syncCustomerToRadius } from '../billing/radiusAdapter.ts';

const router = Router();
router.use(requireAuth);

// --- PACKAGES ---
router.get('/billing/packages', requirePermission('billing:read'), async (req, res) => {
  const includeArchived = req.query.includeArchived === '1' || req.query.includeArchived === 'true';
  const whereClause = includeArchived ? '' : 'WHERE COALESCE(p.is_archived, 0) = 0';
  const rows = await db.query(
    `SELECT p.*,
       (SELECT COUNT(*) FROM customer_services cs JOIN customers c ON c.id = cs.customer_id
        WHERE cs.package_id = p.id AND cs.is_active = 1 AND c.is_deleted = 0) as subscriber_count,
       (SELECT COUNT(*) FROM invoices inv WHERE inv.package_id = p.id AND inv.is_deleted = 0) as invoice_count
     FROM packages p
     ${whereClause}
     ORDER BY COALESCE(p.is_archived, 0) ASC, p.download_mbps ASC, p.id ASC`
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
  const name = String(b.name || '').trim();
  const code = String(b.code || '').trim().toUpperCase();
  if (!name || !code) {
    res.status(400).json({ error: 'Nama dan kode paket wajib diisi' });
    return;
  }
  await db.run(
    `UPDATE packages SET
      name = $1, code = $2, price = $3, download_mbps = $4, upload_mbps = $5,
      validity_days = $6, billing_cycle = $7, installation_fee = $8, extra_fee = $9,
      mikrotik_profile = $10, mikrotik_isolir_profile = $11, radius_group = $12,
      description = $13, is_active = $14, updated_at = CURRENT_TIMESTAMP
     WHERE id = $15`,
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
      String(b.radius_group || '').trim(),
      String(b.description || '').trim(),
      b.is_active === false || b.is_active === 0 ? 0 : 1,
      id,
    ]
  );
  await writeAuditLog(req, 'UPDATE_PACKAGE', 'package', id, `Update paket ${name} (${code})`);
  res.json({ ok: true });
});

router.delete('/billing/packages/:id', requirePermission('packages:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const pkg = await db.queryOne<{ id: number; name: string }>('SELECT id, name FROM packages WHERE id = $1', [id]);
  if (!pkg) {
    res.status(404).json({ error: 'Paket tidak ditemukan' });
    return;
  }

  const svcUsed = await db.queryOne<{ cnt: number }>(
    'SELECT COUNT(*) as cnt FROM customer_services WHERE package_id = $1',
    [id]
  );
  const invUsed = await db.queryOne<{ cnt: number }>(
    'SELECT COUNT(*) as cnt FROM invoices WHERE package_id = $1',
    [id]
  );

  const hasHistory = Number(svcUsed?.cnt || 0) > 0 || Number(invUsed?.cnt || 0) > 0;
  if (hasHistory) {
    await db.run(
      'UPDATE packages SET is_archived = 1, is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
      [id]
    );
    await writeAuditLog(
      req,
      'ARCHIVE_PACKAGE',
      'package',
      id,
      `Mengarsipkan paket ${pkg.name} karena terhubung dengan data pelanggan/invoice`
    );
    res.json({
      ok: true,
      mode: 'archived',
      message: `Paket "${pkg.name}" diarsipkan (soft-delete) agar riwayat invoice & pelanggan lama tetap utuh.`,
    });
    return;
  }

  await db.run('DELETE FROM packages WHERE id = $1', [id]);
  await writeAuditLog(req, 'DELETE_PACKAGE', 'package', id, `Menghapus permanen paket belum terpakai: ${pkg.name}`);
  res.json({
    ok: true,
    mode: 'deleted',
    message: `Paket "${pkg.name}" dihapus permanen.`,
  });
});

router.post('/billing/packages/:id/restore', requirePermission('packages:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  await db.run('UPDATE packages SET is_archived = 0, is_active = 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
  await writeAuditLog(req, 'RESTORE_PACKAGE', 'package', id, 'Mengaktifkan kembali paket dari arsip');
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
            odp.code as odp_code, odp.name as odp_name,
            COALESCE((SELECT SUM(remaining_amount) FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status IN ('unpaid', 'partial', 'overdue')), 0) as total_unpaid
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     LEFT JOIN routers r ON r.id = cs.router_id
     LEFT JOIN fiber_odps odp ON odp.id = c.odp_id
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

router.get('/billing/customers/export-xlsx', requirePermission('customers:read'), async (req, res) => {
  const scope = req.query.scope === 'filtered' ? 'filtered' : 'all';
  const where: string[] = ['c.is_deleted = 0'];
  const params: unknown[] = [];

  if (scope === 'filtered') {
    const search = String(req.query.search || '').trim();
    const area = String(req.query.area || '').trim();
    const packageId = req.query.packageId ? Number(req.query.packageId) : null;
    const paymentStatus = String(req.query.paymentStatus || '').trim();
    const connectionStatus = String(req.query.connectionStatus || '').trim();
    const status = String(req.query.status || '').trim();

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
  }

  const rows = await db.query<{
    customer_code: string;
    full_name: string;
    area: string;
    whatsapp_number: string;
    address: string;
    odp_code: string | null;
    package_name: string;
    package_price: number;
    pppoe_username: string;
    ip_address: string;
    mac_address: string;
    installation_date: string;
    due_day: number;
    status: string;
    payment_status: string;
    connection_status: string;
    total_unpaid: number;
  }>(
    `SELECT c.customer_code, c.full_name, c.area, c.whatsapp_number, c.address,
            odp.code as odp_code,
            COALESCE(p.name, '-') as package_name,
            COALESCE(cs.price_override, p.price, 0) as package_price,
            COALESCE(cs.pppoe_username, '') as pppoe_username,
            COALESCE(cs.ip_address, '') as ip_address,
            COALESCE(cs.mac_address, '') as mac_address,
            c.installation_date, c.due_day,
            c.status, c.payment_status, c.connection_status,
            COALESCE((SELECT SUM(remaining_amount) FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status IN ('unpaid', 'partial', 'overdue')), 0) as total_unpaid
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     LEFT JOIN fiber_odps odp ON odp.id = c.odp_id
     WHERE ${where.join(' AND ')}
     ORDER BY c.id ASC`,
    params
  );

  const statusMap: Record<string, string> = {
    active: 'Aktif',
    isolated: 'Terisolir',
    suspended: 'Ditangguhkan',
    inactive: 'Nonaktif',
  };
  const payMap: Record<string, string> = {
    paid: 'Lunas',
    unpaid: 'Belum Bayar',
    partial: 'Sebagian',
    overdue: 'Terlambat',
  };
  const connMap: Record<string, string> = {
    online: 'Online',
    offline: 'Offline',
    unknown: 'Belum Dicek',
  };

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Khalifa Billing System';
  wb.created = new Date();
  const ws = wb.addWorksheet('Daftar Pelanggan', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  ws.columns = [
    { header: 'ID Pelanggan', key: 'customer_code', width: 16 },
    { header: 'Nama Lengkap', key: 'full_name', width: 26 },
    { header: 'Wilayah / Area', key: 'area', width: 16 },
    { header: 'No. WhatsApp', key: 'whatsapp_number', width: 18 },
    { header: 'Alamat Pemasangan', key: 'address', width: 32 },
    { header: 'Kode ODP', key: 'odp_code', width: 14 },
    { header: 'Paket Internet', key: 'package_name', width: 22 },
    { header: 'Harga Paket (IDR)', key: 'package_price', width: 18 },
    { header: 'Username PPPoE', key: 'pppoe_username', width: 20 },
    { header: 'IP Address', key: 'ip_address', width: 16 },
    { header: 'MAC Address', key: 'mac_address', width: 19 },
    { header: 'Tgl Pasang', key: 'installation_date', width: 15 },
    { header: 'Jatuh Tempo', key: 'due_day', width: 13 },
    { header: 'Status Layanan', key: 'status', width: 15 },
    { header: 'Status Bayar', key: 'payment_status', width: 15 },
    { header: 'Koneksi PPPoE', key: 'connection_status', width: 15 },
    { header: 'Total Tunggakan', key: 'total_unpaid', width: 18 },
  ];

  const headerRow = ws.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B152A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF1E293B' } },
      left: { style: 'thin', color: { argb: 'FF1E293B' } },
      bottom: { style: 'medium', color: { argb: 'FF0284C7' } },
      right: { style: 'thin', color: { argb: 'FF1E293B' } },
    };
  });

  rows.forEach((r, idx) => {
    const row = ws.addRow({
      customer_code: String(r.customer_code || ''),
      full_name: String(r.full_name || ''),
      area: String(r.area || ''),
      whatsapp_number: String(r.whatsapp_number || ''),
      address: String(r.address || ''),
      odp_code: String(r.odp_code || '-'),
      package_name: String(r.package_name || '-'),
      package_price: Number(r.package_price || 0),
      pppoe_username: String(r.pppoe_username || '-'),
      ip_address: String(r.ip_address || '-'),
      mac_address: String(r.mac_address || '-'),
      installation_date: r.installation_date || '-',
      due_day: `Tgl ${r.due_day || 10}`,
      status: statusMap[r.status] || r.status,
      payment_status: payMap[r.payment_status] || r.payment_status,
      connection_status: connMap[r.connection_status] || r.connection_status,
      total_unpaid: Number(r.total_unpaid || 0),
    });

    row.height = 20;
    const isAlt = idx % 2 === 1;
    row.eachCell((cell, colNum) => {
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (isAlt) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      // Preserve leading zeros on IDs, Phone, PPPoE, IP, MAC
      if ([1, 4, 9, 10, 11].includes(colNum)) {
        cell.numFmt = '@';
      }
      if (colNum === 8 || colNum === 17) {
        cell.numFmt = '"Rp "#,##0';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }
    });
  });

  // Auto-fit columns cleanly
  ws.columns.forEach((col) => {
    let maxLen = String(col.header || '').length + 4;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      const len = String(cell.value ?? '').length + 3;
      if (len > maxLen) maxLen = len;
    });
    col.width = Math.min(42, Math.max(12, maxLen));
  });

  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, rows.length + 1), column: ws.columns.length },
  };

  const todayStr = new Date().toISOString().slice(0, 10);
  const fileName = `daftar-pelanggan-${todayStr}.xlsx`;
  const buf = await wb.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(Buffer.from(buf));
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
            r.name as router_name,
            odp.code as odp_code, odp.name as odp_name, odc.code as odc_code, odc.name as odc_name
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     LEFT JOIN routers r ON r.id = cs.router_id
     LEFT JOIN fiber_odps odp ON odp.id = c.odp_id
     LEFT JOIN fiber_odcs odc ON odc.id = odp.odc_id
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

  const parseLatLng = (body: Record<string, unknown>): { lat: number | null; lng: number | null; coordStr: string } => {
    let lat = body.latitude !== undefined && body.latitude !== null && body.latitude !== '' ? Number(body.latitude) : null;
    let lng = body.longitude !== undefined && body.longitude !== null && body.longitude !== '' ? Number(body.longitude) : null;
    const rawCoord = String(body.coordinates || '').trim();
    if ((lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) && rawCoord) {
      const m = rawCoord.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
      if (m) {
        lat = Number(m[1]);
        lng = Number(m[2]);
      }
    }
    const validLat = lat !== null && Number.isFinite(lat) && lat >= -90 && lat <= 90 ? lat : null;
    const validLng = lng !== null && Number.isFinite(lng) && lng >= -180 && lng <= 180 ? lng : null;
    const coordStr = rawCoord || (validLat !== null && validLng !== null ? `${validLat.toFixed(6)}, ${validLng.toFixed(6)}` : '');
    return { lat: validLat, lng: validLng, coordStr };
  };
  const coords = parseLatLng(b);
  const odpId = b.odp_id ? Number(b.odp_id) : null;
  const ontPort = String(b.ont_port || '').trim();
  const ontSerial = String(b.ont_serial || '').trim();

  const whatsappOptIn = b.whatsapp_opt_in === false || b.whatsapp_opt_in === 0 ? 0 : 1;
  const whatsappOptedOutAt = whatsappOptIn === 0 ? new Date().toISOString() : null;

  const customerId = await db.transaction(async () => {
    const ins = await db.run(
      `INSERT INTO customers (
        customer_code, full_name, address, area, whatsapp_number, coordinates, technician_notes,
        installation_date, due_day, status, payment_status, connection_status,
        isolir_exempt, is_free_customer, custom_discount, mikrotik_id, radius_id,
        odp_id, ont_port, ont_serial, latitude, longitude, whatsapp_opt_in, whatsapp_opted_out_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'paid', 'unknown', $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)`,
      [
        code,
        fullName,
        String(b.address || '').trim(),
        String(b.area || 'Umum').trim(),
        String(b.whatsapp_number || '').trim(),
        coords.coordStr,
        String(b.technician_notes || '').trim(),
        String(b.installation_date || new Date().toISOString().slice(0, 10)),
        Math.min(28, Math.max(1, Number(b.due_day || 10))),
        ['active', 'isolated', 'suspended', 'inactive'].includes(b.status) ? b.status : 'active',
        b.isolir_exempt ? 1 : 0,
        b.is_free_customer ? 1 : 0,
        Math.max(0, Math.round(Number(b.custom_discount || 0))),
        String(b.mikrotik_id || '').trim(),
        String(b.radius_id || '').trim(),
        odpId,
        ontPort,
        ontSerial,
        coords.lat,
        coords.lng,
        whatsappOptIn,
        whatsappOptedOutAt,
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

  let lat = b.latitude !== undefined && b.latitude !== null && b.latitude !== '' ? Number(b.latitude) : null;
  let lng = b.longitude !== undefined && b.longitude !== null && b.longitude !== '' ? Number(b.longitude) : null;
  const rawCoord = String(b.coordinates || '').trim();
  if ((lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) && rawCoord) {
    const m = rawCoord.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (m) {
      lat = Number(m[1]);
      lng = Number(m[2]);
    }
  }
  const validLat = lat !== null && Number.isFinite(lat) && lat >= -90 && lat <= 90 ? lat : null;
  const validLng = lng !== null && Number.isFinite(lng) && lng >= -180 && lng <= 180 ? lng : null;
  const coordStr = rawCoord || (validLat !== null && validLng !== null ? `${validLat.toFixed(6)}, ${validLng.toFixed(6)}` : '');

  const hasOptInField = b.whatsapp_opt_in !== undefined;
  const optInVal = hasOptInField ? (b.whatsapp_opt_in === false || b.whatsapp_opt_in === 0 ? 0 : 1) : null;
  const optedOutAtVal =
    hasOptInField ? (optInVal === 0 ? new Date().toISOString() : '') : null;

  await db.transaction(async () => {
    await db.run(
      `UPDATE customers SET
        customer_code = $1, full_name = $2, address = $3, area = $4, whatsapp_number = $5,
        coordinates = $6, technician_notes = $7, installation_date = $8, due_day = $9,
        status = $10, isolir_exempt = $11, is_free_customer = $12, custom_discount = $13,
        mikrotik_id = $14, radius_id = $15, odp_id = $16, ont_port = $17,
        ont_serial = CASE WHEN $18 IS NOT NULL THEN $18 ELSE ont_serial END,
        latitude = $19, longitude = $20,
        whatsapp_opt_in = CASE WHEN $21 IS NOT NULL THEN $21 ELSE COALESCE(whatsapp_opt_in, 1) END,
        whatsapp_opted_out_at = CASE WHEN $22 IS NOT NULL THEN NULLIF($22, '') ELSE whatsapp_opted_out_at END,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = $23`,
      [
        String(b.customer_code || '').trim(),
        String(b.full_name || '').trim(),
        String(b.address || '').trim(),
        String(b.area || 'Umum').trim(),
        String(b.whatsapp_number || '').trim(),
        coordStr,
        String(b.technician_notes || '').trim(),
        String(b.installation_date || '').trim(),
        Math.min(28, Math.max(1, Number(b.due_day || 10))),
        ['active', 'isolated', 'suspended', 'inactive'].includes(b.status) ? b.status : 'active',
        b.isolir_exempt ? 1 : 0,
        b.is_free_customer ? 1 : 0,
        Math.max(0, Math.round(Number(b.custom_discount || 0))),
        String(b.mikrotik_id || '').trim(),
        String(b.radius_id || '').trim(),
        b.odp_id ? Number(b.odp_id) : null,
        String(b.ont_port || '').trim(),
        b.ont_serial !== undefined ? String(b.ont_serial || '').trim() : null,
        validLat,
        validLng,
        optInVal,
        optedOutAtVal,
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

router.patch('/billing/customers/:id/whatsapp-opt-in', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const optIn = req.body?.whatsapp_opt_in === false || req.body?.whatsapp_opt_in === 0 ? 0 : 1;
  const optedOutAt = optIn === 0 ? new Date().toISOString() : null;
  await db.run(
    `UPDATE customers SET whatsapp_opt_in = $1, whatsapp_opted_out_at = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
    [optIn, optedOutAt, id]
  );
  await writeAuditLog(
    req,
    'UPDATE_CUSTOMER_WA_OPT_IN',
    'customer',
    id,
    `Notifikasi WhatsApp pelanggan diubah ke ${optIn === 1 ? 'Opt-In' : 'Opt-Out'}`
  );
  res.json({ ok: true, whatsapp_opt_in: optIn, whatsapp_opted_out_at: optedOutAt });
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
