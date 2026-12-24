import { Router } from 'express';
import { db } from '../db/index.ts';
import { encryptSecret, validateExporterUrl } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  evaluateOltRxQuality,
  getOltDeviceById,
  syncOltDevice,
  testOltConnection,
  type OltAuthMode,
  type OltDeviceRow,
} from '../billing/oltHisfocusClient.ts';

const router = Router();
router.use(requireAuth);

function serializeOltDevice(row: OltDeviceRow) {
  return {
    id: row.id,
    name: row.name,
    vendor: row.vendor,
    model: row.model,
    base_url: row.base_url,
    login_url: row.login_url,
    pon_list_url: row.pon_list_url,
    auth_mode: row.auth_mode,
    username: row.username,
    has_password: Boolean(row.encrypted_password),
    username_field: row.username_field,
    password_field: row.password_field,
    extra_login_fields: row.extra_login_fields,
    enabled: Boolean(row.enabled),
    auto_sync_enabled: Boolean(row.auto_sync_enabled),
    sync_interval_minutes: Number(row.sync_interval_minutes || 10),
    timeout_ms: Number(row.timeout_ms || 15000),
    rx_warn_threshold_dbm: Number(row.rx_warn_threshold_dbm ?? -25.0),
    rx_critical_threshold_dbm: Number(row.rx_critical_threshold_dbm ?? -26.5),
    rx_strong_threshold_dbm: Number(row.rx_strong_threshold_dbm ?? -8.0),
    total_onus: Number(row.total_onus || 0),
    online_onus: Number(row.online_onus || 0),
    offline_onus: Number(row.offline_onus || 0),
    last_test_at: row.last_test_at,
    last_test_status: row.last_test_status,
    last_test_message: row.last_test_message,
    last_sync_at: row.last_sync_at,
    last_sync_status: row.last_sync_status,
    last_sync_duration_ms: Number(row.last_sync_duration_ms || 0),
    last_error: row.last_error,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function sanitizeAuthMode(raw: unknown): OltAuthMode {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'basic' || val === 'none' || val === 'form_cookie') return val;
  return 'form_cookie';
}

function validateOltPayload(body: Record<string, unknown>, isCreate: boolean): { error?: string } {
  if (isCreate && !String(body.name || '').trim()) {
    return { error: 'Nama OLT wajib diisi' };
  }
  const baseUrlRaw = String(body.base_url || '').trim();
  if (isCreate || baseUrlRaw) {
    if (!baseUrlRaw || !validateExporterUrl(baseUrlRaw)) {
      return { error: 'URL dasar OLT tidak valid (gunakan http:// atau https://)' };
    }
  }
  const loginUrlRaw = String(body.login_url || '').trim();
  if (loginUrlRaw && /^https?:\/\//i.test(loginUrlRaw) && !validateExporterUrl(loginUrlRaw)) {
    return { error: 'URL login OLT tidak valid' };
  }
  const ponRaw = String(body.pon_list_url || '').trim();
  if (ponRaw) {
    const entries = ponRaw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    for (const entry of entries) {
      if (/^https?:\/\//i.test(entry) && !validateExporterUrl(entry)) {
        return { error: `URL daftar ONU tidak valid: ${entry}` };
      }
    }
  }
  return {};
}

router.get('/billing/olts', requirePermission('customers:read'), async (_req, res) => {
  const rows = await db.query<OltDeviceRow>('SELECT * FROM olt_devices ORDER BY name ASC, id ASC');
  res.json({ items: rows.map(serializeOltDevice) });
});

router.post('/billing/olts', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const check = validateOltPayload(body, true);
  if (check.error) {
    res.status(400).json({ error: check.error });
    return;
  }

  const name = String(body.name || '').trim().slice(0, 120);
  const model = String(body.model || '2P1G DC Turbo Cooler').trim().slice(0, 120);
  const baseUrl = String(body.base_url || '').trim();
  const loginUrl = String(body.login_url || '').trim();
  const ponListUrl = String(body.pon_list_url || '').trim();
  const authMode = sanitizeAuthMode(body.auth_mode);
  const username = String(body.username || '').trim();
  const plainPass = String(body.password || '');
  const encryptedPassword = plainPass ? encryptSecret(plainPass) : '';
  const usernameField = String(body.username_field || 'username').trim() || 'username';
  const passwordField = String(body.password_field || 'password').trim() || 'password';
  const extraLoginFields = String(body.extra_login_fields || '').trim();
  const enabled = body.enabled === false ? 0 : 1;
  const autoSyncEnabled = body.auto_sync_enabled === false ? 0 : 1;
  const syncIntervalMinutes = Math.min(1440, Math.max(2, Number(body.sync_interval_minutes || 10)));
  const timeoutMs = Math.min(30000, Math.max(3000, Number(body.timeout_ms || 15000)));
  const rxWarn = Number.isFinite(Number(body.rx_warn_threshold_dbm)) ? Number(body.rx_warn_threshold_dbm) : -25.0;
  const rxCrit = Number.isFinite(Number(body.rx_critical_threshold_dbm)) ? Number(body.rx_critical_threshold_dbm) : -26.5;
  const rxStrong = Number.isFinite(Number(body.rx_strong_threshold_dbm)) ? Number(body.rx_strong_threshold_dbm) : -8.0;

  const insertRes = await db.run(
    `INSERT INTO olt_devices (
       name, vendor, model, base_url, login_url, pon_list_url, auth_mode,
       username, encrypted_password, username_field, password_field, extra_login_fields,
       enabled, auto_sync_enabled, sync_interval_minutes, timeout_ms,
       rx_warn_threshold_dbm, rx_critical_threshold_dbm, rx_strong_threshold_dbm
     ) VALUES ($1,'hisfocus',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [
      name,
      model,
      baseUrl,
      loginUrl,
      ponListUrl,
      authMode,
      username,
      encryptedPassword,
      usernameField,
      passwordField,
      extraLoginFields,
      enabled,
      autoSyncEnabled,
      syncIntervalMinutes,
      timeoutMs,
      rxWarn,
      rxCrit,
      rxStrong,
    ]
  );

  const created = insertRes.lastInsertId ? await getOltDeviceById(Number(insertRes.lastInsertId)) : null;
  await writeAuditLog(req, 'olt:create', 'olt_device', created?.id ?? 0, `Menambah konfigurasi OLT ${name}`);
  res.status(201).json({ item: created ? serializeOltDevice(created) : null });
});

router.put('/billing/olts/:id', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await getOltDeviceById(id);
  if (!existing) {
    res.status(404).json({ error: 'OLT tidak ditemukan' });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const check = validateOltPayload(body, false);
  if (check.error) {
    res.status(400).json({ error: check.error });
    return;
  }

  const name = body.name !== undefined ? String(body.name).trim().slice(0, 120) : existing.name;
  const model = body.model !== undefined ? String(body.model).trim().slice(0, 120) : existing.model;
  const baseUrl = body.base_url !== undefined ? String(body.base_url).trim() : existing.base_url;
  const loginUrl = body.login_url !== undefined ? String(body.login_url).trim() : existing.login_url;
  const ponListUrl = body.pon_list_url !== undefined ? String(body.pon_list_url).trim() : existing.pon_list_url;
  const authMode = body.auth_mode !== undefined ? sanitizeAuthMode(body.auth_mode) : existing.auth_mode;
  const username = body.username !== undefined ? String(body.username).trim() : existing.username;
  const encryptedPassword =
    typeof body.password === 'string' && body.password.length > 0
      ? encryptSecret(body.password)
      : body.clear_password === true
        ? ''
        : existing.encrypted_password;
  const usernameField =
    body.username_field !== undefined ? String(body.username_field).trim() || 'username' : existing.username_field;
  const passwordField =
    body.password_field !== undefined ? String(body.password_field).trim() || 'password' : existing.password_field;
  const extraLoginFields =
    body.extra_login_fields !== undefined ? String(body.extra_login_fields).trim() : existing.extra_login_fields;
  const enabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled ? 1 : 0;
  const autoSyncEnabled =
    body.auto_sync_enabled !== undefined ? (body.auto_sync_enabled ? 1 : 0) : existing.auto_sync_enabled ? 1 : 0;
  const syncIntervalMinutes =
    body.sync_interval_minutes !== undefined
      ? Math.min(1440, Math.max(2, Number(body.sync_interval_minutes || 10)))
      : Number(existing.sync_interval_minutes || 10);
  const timeoutMs =
    body.timeout_ms !== undefined
      ? Math.min(30000, Math.max(3000, Number(body.timeout_ms || 15000)))
      : Number(existing.timeout_ms || 15000);
  const rxWarn =
    body.rx_warn_threshold_dbm !== undefined && Number.isFinite(Number(body.rx_warn_threshold_dbm))
      ? Number(body.rx_warn_threshold_dbm)
      : Number(existing.rx_warn_threshold_dbm ?? -25.0);
  const rxCrit =
    body.rx_critical_threshold_dbm !== undefined && Number.isFinite(Number(body.rx_critical_threshold_dbm))
      ? Number(body.rx_critical_threshold_dbm)
      : Number(existing.rx_critical_threshold_dbm ?? -26.5);
  const rxStrong =
    body.rx_strong_threshold_dbm !== undefined && Number.isFinite(Number(body.rx_strong_threshold_dbm))
      ? Number(body.rx_strong_threshold_dbm)
      : Number(existing.rx_strong_threshold_dbm ?? -8.0);

  await db.run(
    `UPDATE olt_devices
     SET name = $1, model = $2, base_url = $3, login_url = $4, pon_list_url = $5,
         auth_mode = $6, username = $7, encrypted_password = $8, username_field = $9,
         password_field = $10, extra_login_fields = $11, enabled = $12,
         auto_sync_enabled = $13, sync_interval_minutes = $14, timeout_ms = $15,
         rx_warn_threshold_dbm = $16, rx_critical_threshold_dbm = $17, rx_strong_threshold_dbm = $18,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $19`,
    [
      name,
      model,
      baseUrl,
      loginUrl,
      ponListUrl,
      authMode,
      username,
      encryptedPassword,
      usernameField,
      passwordField,
      extraLoginFields,
      enabled,
      autoSyncEnabled,
      syncIntervalMinutes,
      timeoutMs,
      rxWarn,
      rxCrit,
      rxStrong,
      id,
    ]
  );

  // Re-evaluate stored RX quality labels when thresholds change
  const storedOnus = await db.query<{
    id: number;
    rx_power_dbm: number | null;
    status: 'online' | 'offline' | 'unknown';
  }>('SELECT id, rx_power_dbm, status FROM olt_onus WHERE olt_id = $1', [id]);
  for (const o of storedOnus) {
    const q = evaluateOltRxQuality(o.rx_power_dbm, o.status, { warn: rxWarn, critical: rxCrit, strong: rxStrong });
    await db.run('UPDATE olt_onus SET rx_quality = $1 WHERE id = $2', [q, o.id]);
  }

  const updated = await getOltDeviceById(id);
  await writeAuditLog(req, 'olt:update', 'olt_device', id, `Memperbarui konfigurasi OLT ${name}`);
  res.json({ item: updated ? serializeOltDevice(updated) : null });
});

router.delete('/billing/olts/:id', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await getOltDeviceById(id);
  if (!existing) {
    res.status(404).json({ error: 'OLT tidak ditemukan' });
    return;
  }
  await db.run('DELETE FROM olt_devices WHERE id = $1', [id]);
  await writeAuditLog(req, 'olt:delete', 'olt_device', id, `Menghapus OLT ${existing.name}`);
  res.json({ ok: true });
});

router.post('/billing/olts/:id/test', requirePermission('settings:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const result = await testOltConnection(id);
  res.status(result.ok ? 200 : 400).json(result);
});

router.post('/billing/olts/:id/sync', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const result = await syncOltDevice(id, { triggerSource: `manual:${req.auth?.username || 'admin'}` });
  res.status(result.ok ? 200 : 400).json(result);
});

router.post(
  '/billing/olts/:id/import-html',
  requirePermission('settings:manage'),
  async (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const rawHtml = String(req.body?.html || '');
    if (!rawHtml.trim()) {
      res.status(400).json({ error: 'Tempelkan HTML atau JSON tabel ONU HiSFocus terlebih dahulu' });
      return;
    }
    const result = await syncOltDevice(id, {
      triggerSource: `import:${req.auth?.username || 'admin'}`,
      rawHtmlOverride: rawHtml,
    });
    res.status(result.ok ? 200 : 400).json(result);
  }
);

router.get('/billing/olts/:id/onus', requirePermission('customers:read'), async (req, res) => {
  const id = Number(req.params.id);
  const olt = await getOltDeviceById(id);
  if (!olt) {
    res.status(404).json({ error: 'OLT tidak ditemukan' });
    return;
  }

  const ponFilter = String(req.query.pon || '').trim();
  const statusFilter = String(req.query.status || '').trim().toLowerCase();
  const qualityFilter = String(req.query.quality || '').trim().toLowerCase();
  const matchedFilter = String(req.query.matched || '').trim().toLowerCase();
  const search = String(req.query.q || '').trim().toLowerCase();

  const allRows = await db.query<{
    id: number;
    olt_id: number;
    onu_id: string;
    pon_port: string;
    onu_name: string;
    mac_address: string;
    status: string;
    status_raw: string;
    version: string;
    chip_id: string;
    port_number: number | null;
    distance_m: number | null;
    temperature_c: number | null;
    tx_power_dbm: number | null;
    rx_power_dbm: number | null;
    rx_quality: string;
    customer_id: number | null;
    customer_code: string | null;
    customer_name: string | null;
    customer_status: string | null;
    match_method: string;
    last_seen_at: string | null;
    updated_at: string;
  }>(
    `SELECT o.*, c.customer_code, c.full_name as customer_name, c.status as customer_status
     FROM olt_onus o
     LEFT JOIN customers c ON c.id = o.customer_id AND c.is_deleted = 0
     WHERE o.olt_id = $1
     ORDER BY o.pon_port ASC, o.onu_id ASC`,
    [id]
  );

  const ponSet = new Set<string>();
  const summary = {
    total: allRows.length,
    online: 0,
    offline: 0,
    good: 0,
    low: 0,
    tooLow: 0,
    tooStrong: 0,
    matched: 0,
  };

  for (const r of allRows) {
    if (r.pon_port) ponSet.add(r.pon_port);
    if (r.status === 'online') summary.online++;
    else if (r.status === 'offline') summary.offline++;
    if (r.rx_quality === 'good') summary.good++;
    else if (r.rx_quality === 'low') summary.low++;
    else if (r.rx_quality === 'too_low') summary.tooLow++;
    else if (r.rx_quality === 'too_strong') summary.tooStrong++;
    if (r.customer_id) summary.matched++;
  }

  const filtered = allRows.filter((r) => {
    if (ponFilter && ponFilter !== 'all' && r.pon_port !== ponFilter) return false;
    if (statusFilter && statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (qualityFilter && qualityFilter !== 'all' && r.rx_quality !== qualityFilter) return false;
    if (matchedFilter === 'matched' && !r.customer_id) return false;
    if (matchedFilter === 'unmatched' && r.customer_id) return false;
    if (search) {
      const hay = `${r.onu_id} ${r.onu_name} ${r.mac_address} ${r.customer_name || ''} ${r.customer_code || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  res.json({
    olt: serializeOltDevice(olt),
    summary,
    ponPorts: Array.from(ponSet).sort(),
    items: filtered,
  });
});

router.get('/billing/olts/:id/logs', requirePermission('customers:read'), async (req, res) => {
  const id = Number(req.params.id);
  const logs = await db.query(
    `SELECT id, olt_id, trigger_source, status, total_parsed, online_count, offline_count, matched_count, duration_ms, message, created_at
     FROM olt_sync_logs
     WHERE olt_id = $1
     ORDER BY id DESC
     LIMIT 30`,
    [id]
  );
  res.json({ items: logs });
});

router.put(
  '/billing/olts/onus/:onuDbId/match',
  requirePermission('settings:manage'),
  async (req: AuthenticatedRequest, res) => {
    const onuDbId = Number(req.params.onuDbId);
    const existing = await db.queryOne<{ id: number; onu_id: string }>('SELECT id, onu_id FROM olt_onus WHERE id = $1', [
      onuDbId,
    ]);
    if (!existing) {
      res.status(404).json({ error: 'Data ONU tidak ditemukan' });
      return;
    }
    const rawCustomerId = req.body?.customer_id;
    const customerId = rawCustomerId === null || rawCustomerId === '' || rawCustomerId === undefined ? null : Number(rawCustomerId);
    if (customerId !== null) {
      const cust = await db.queryOne('SELECT id FROM customers WHERE id = $1 AND is_deleted = 0', [customerId]);
      if (!cust) {
        res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
        return;
      }
    }
    await db.run(
      `UPDATE olt_onus
       SET customer_id = $1, match_method = $2, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [customerId, customerId ? 'manual' : '', onuDbId]
    );
    await writeAuditLog(
      req,
      'olt:match',
      'olt_onu',
      onuDbId,
      `Mengubah tautan pelanggan ONU ${existing.onu_id} -> ${customerId ?? 'lepas'}`
    );
    res.json({ ok: true, customer_id: customerId });
  }
);

export default router;
