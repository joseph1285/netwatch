import { Router } from 'express';
import { db } from '../db/index.ts';
import { encryptSecret } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  applyOnuConfigToOlt,
  autoLinkOltOnusToCustomers,
  classifyRxSignal,
  fetchOnuDetailFromOlt,
  normalizeOltBaseUrl,
  parsePonPortList,
  sanitizeOltPath,
  syncOltOnusNow,
  testOltConnection,
  type OltAuthMode,
  type OltDeviceRow,
  type OnuConfigOperation,
} from '../billing/oltClient.ts';

const router = Router();
router.use(requireAuth);

function serializeOlt(row: OltDeviceRow) {
  return {
    id: row.id,
    name: row.name,
    vendor: row.vendor,
    host: row.host || '',
    auth_mode: row.auth_mode || 'auto',
    username: row.username || 'admin',
    has_password: Boolean(row.password_enc),
    pon_ports: row.pon_ports || '0/1/1,0/1/2',
    onu_list_path: row.onu_list_path || '/onuConfigOnuList.asp',
    pon_list_path: row.pon_list_path || '/onuConfigPonList.asp',
    login_path: row.login_path || '',
    enabled: Boolean(row.enabled ?? 1),
    auto_sync_enabled: Boolean(row.auto_sync_enabled ?? 1),
    sync_interval_minutes: Number(row.sync_interval_minutes || 5),
    timeout_ms: Number(row.timeout_ms || 12000),
    rx_low_threshold: Number(row.rx_low_threshold ?? -24),
    rx_too_low_threshold: Number(row.rx_too_low_threshold ?? -26),
    rx_too_strong_threshold: Number(row.rx_too_strong_threshold ?? -8),
    last_sync_at: row.last_sync_at || null,
    last_sync_status: row.last_sync_status || 'untested',
    last_sync_message: row.last_sync_message || '',
    last_sync_duration_ms: Number(row.last_sync_duration_ms || 0),
    total_onus: Number(row.total_onus || 0),
    online_onus: Number(row.online_onus || 0),
    offline_onus: Number(row.offline_onus || 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function sanitizeAuthMode(raw: unknown): OltAuthMode {
  const s = String(raw || '').toLowerCase();
  if (s === 'basic' || s === 'form' || s === 'none') return s;
  return 'auto';
}

router.get('/billing/olts', requirePermission('customers:read'), async (_req, res) => {
  const rows = await db.query<OltDeviceRow>('SELECT * FROM olt_devices ORDER BY id ASC');
  res.json(rows.map(serializeOlt));
});

router.post('/billing/olts', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Nama OLT wajib diisi' });
    return;
  }
  let host: string;
  try {
    host = normalizeOltBaseUrl(String(b.host || ''));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Alamat OLT tidak valid' });
    return;
  }
  const authMode = sanitizeAuthMode(b.auth_mode);
  const username = String(b.username || 'admin').trim();
  const passwordRaw = String(b.password || '');
  const passwordEnc = passwordRaw ? encryptSecret(passwordRaw) : '';
  const ponPorts = parsePonPortList(b.pon_ports).join(',') || '0/1/1,0/1/2';
  const onuListPath = sanitizeOltPath(b.onu_list_path, '/onuConfigOnuList.asp');
  const ponListPath = sanitizeOltPath(b.pon_list_path, '/onuConfigPonList.asp');
  const loginPath = b.login_path ? sanitizeOltPath(String(b.login_path), '') : '';
  const enabled = b.enabled === false || b.enabled === 0 ? 0 : 1;
  const autoSync = b.auto_sync_enabled === false || b.auto_sync_enabled === 0 ? 0 : 1;
  const syncInterval = Math.max(1, Math.min(120, Number(b.sync_interval_minutes || 5)));
  const timeoutMs = Math.max(3000, Math.min(30000, Number(b.timeout_ms || 12000)));
  const rxLow = Number.isFinite(Number(b.rx_low_threshold)) ? Number(b.rx_low_threshold) : -24;
  const rxTooLow = Number.isFinite(Number(b.rx_too_low_threshold)) ? Number(b.rx_too_low_threshold) : -26;
  const rxTooStrong = Number.isFinite(Number(b.rx_too_strong_threshold)) ? Number(b.rx_too_strong_threshold) : -8;

  const ins = await db.run(
    `INSERT INTO olt_devices (
      name, vendor, host, auth_mode, username, password_enc,
      pon_ports, onu_list_path, pon_list_path, login_path,
      enabled, auto_sync_enabled, sync_interval_minutes, timeout_ms,
      rx_low_threshold, rx_too_low_threshold, rx_too_strong_threshold
    ) VALUES ($1,'hisfocus_epon',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      name,
      host,
      authMode,
      username,
      passwordEnc,
      ponPorts,
      onuListPath,
      ponListPath,
      loginPath,
      enabled,
      autoSync,
      syncInterval,
      timeoutMs,
      rxLow,
      rxTooLow,
      rxTooStrong,
    ]
  );

  await writeAuditLog(req, 'CREATE_OLT', 'olt_device', ins.lastInsertId, `Menambah OLT ${name} (${host})`);
  const created = await db.queryOne<OltDeviceRow>('SELECT * FROM olt_devices WHERE id = $1', [ins.lastInsertId]);
  res.status(201).json(created ? serializeOlt(created) : { id: ins.lastInsertId });
});

router.put('/billing/olts/:id', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<OltDeviceRow>('SELECT * FROM olt_devices WHERE id = $1', [id]);
  if (!existing) {
    res.status(404).json({ error: 'Perangkat OLT tidak ditemukan' });
    return;
  }

  const b = req.body || {};
  const name = b.name !== undefined ? String(b.name).trim() : existing.name;
  if (!name) {
    res.status(400).json({ error: 'Nama OLT wajib diisi' });
    return;
  }

  let host = existing.host;
  if (b.host !== undefined) {
    try {
      host = normalizeOltBaseUrl(String(b.host));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Alamat OLT tidak valid' });
      return;
    }
  }

  const authMode = b.auth_mode !== undefined ? sanitizeAuthMode(b.auth_mode) : existing.auth_mode;
  const username = b.username !== undefined ? String(b.username).trim() : existing.username;
  const passwordEnc =
    b.password && String(b.password).length > 0
      ? encryptSecret(String(b.password))
      : b.clear_password
        ? ''
        : existing.password_enc;
  const ponPorts =
    b.pon_ports !== undefined
      ? parsePonPortList(b.pon_ports).join(',') || existing.pon_ports
      : existing.pon_ports;
  const onuListPath =
    b.onu_list_path !== undefined
      ? sanitizeOltPath(b.onu_list_path, '/onuConfigOnuList.asp')
      : existing.onu_list_path;
  const ponListPath =
    b.pon_list_path !== undefined
      ? sanitizeOltPath(b.pon_list_path, '/onuConfigPonList.asp')
      : existing.pon_list_path;
  const loginPath =
    b.login_path !== undefined
      ? b.login_path
        ? sanitizeOltPath(String(b.login_path), '')
        : ''
      : existing.login_path;
  const enabled = b.enabled !== undefined ? (b.enabled ? 1 : 0) : existing.enabled;
  const autoSync = b.auto_sync_enabled !== undefined ? (b.auto_sync_enabled ? 1 : 0) : existing.auto_sync_enabled;
  const syncInterval =
    b.sync_interval_minutes !== undefined
      ? Math.max(1, Math.min(120, Number(b.sync_interval_minutes || 5)))
      : existing.sync_interval_minutes;
  const timeoutMs =
    b.timeout_ms !== undefined ? Math.max(3000, Math.min(30000, Number(b.timeout_ms || 12000))) : existing.timeout_ms;
  const rxLow =
    b.rx_low_threshold !== undefined && Number.isFinite(Number(b.rx_low_threshold))
      ? Number(b.rx_low_threshold)
      : existing.rx_low_threshold;
  const rxTooLow =
    b.rx_too_low_threshold !== undefined && Number.isFinite(Number(b.rx_too_low_threshold))
      ? Number(b.rx_too_low_threshold)
      : existing.rx_too_low_threshold;
  const rxTooStrong =
    b.rx_too_strong_threshold !== undefined && Number.isFinite(Number(b.rx_too_strong_threshold))
      ? Number(b.rx_too_strong_threshold)
      : existing.rx_too_strong_threshold;

  await db.run(
    `UPDATE olt_devices SET
       name = $1, host = $2, auth_mode = $3, username = $4, password_enc = $5,
       pon_ports = $6, onu_list_path = $7, pon_list_path = $8, login_path = $9,
       enabled = $10, auto_sync_enabled = $11, sync_interval_minutes = $12, timeout_ms = $13,
       rx_low_threshold = $14, rx_too_low_threshold = $15, rx_too_strong_threshold = $16,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = $17`,
    [
      name,
      host,
      authMode,
      username,
      passwordEnc,
      ponPorts,
      onuListPath,
      ponListPath,
      loginPath,
      enabled,
      autoSync,
      syncInterval,
      timeoutMs,
      rxLow,
      rxTooLow,
      rxTooStrong,
      id,
    ]
  );

  await writeAuditLog(req, 'UPDATE_OLT', 'olt_device', id, `Update OLT ${name} (${host})`);
  const updated = await db.queryOne<OltDeviceRow>('SELECT * FROM olt_devices WHERE id = $1', [id]);
  res.json(updated ? serializeOlt(updated) : null);
});

router.delete('/billing/olts/:id', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<OltDeviceRow>('SELECT id, name FROM olt_devices WHERE id = $1', [id]);
  if (!existing) {
    res.status(404).json({ error: 'Perangkat OLT tidak ditemukan' });
    return;
  }
  await db.run('DELETE FROM olt_devices WHERE id = $1', [id]);
  await writeAuditLog(req, 'DELETE_OLT', 'olt_device', id, `Hapus OLT ${existing.name}`);
  res.json({ ok: true });
});

router.post('/billing/olts/:id/test', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const override: Partial<OltDeviceRow> | undefined =
    b && typeof b === 'object' && Object.keys(b).length > 0
      ? {
          host: b.host !== undefined ? String(b.host || '').trim() : undefined,
          auth_mode: b.auth_mode !== undefined ? sanitizeAuthMode(b.auth_mode) : undefined,
          username: b.username !== undefined ? String(b.username || '').trim() : undefined,
          password_enc: b.password && String(b.password).length > 0 ? encryptSecret(String(b.password)) : undefined,
          pon_ports: b.pon_ports !== undefined ? parsePonPortList(b.pon_ports).join(',') : undefined,
          onu_list_path: b.onu_list_path !== undefined ? sanitizeOltPath(b.onu_list_path, '/onuConfigOnuList.asp') : undefined,
          pon_list_path: b.pon_list_path !== undefined ? sanitizeOltPath(b.pon_list_path, '/onuConfigPonList.asp') : undefined,
          login_path: b.login_path !== undefined ? (b.login_path ? sanitizeOltPath(String(b.login_path), '') : '') : undefined,
          timeout_ms: b.timeout_ms !== undefined ? Math.max(3000, Math.min(30000, Number(b.timeout_ms || 12000))) : undefined,
        }
      : undefined;
  const result = await testOltConnection(id, override);
  await writeAuditLog(req, 'TEST_OLT', 'olt_device', id, result.message.slice(0, 200));
  res.json(result);
});

router.post('/billing/olts/:id/sync', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const result = await syncOltOnusNow(id);
  await writeAuditLog(req, 'SYNC_OLT', 'olt_device', id, result.message.slice(0, 200));
  res.json(result);
});

router.get('/billing/olts/onus', requirePermission('customers:read'), async (req, res) => {
  const oltId = req.query.olt_id ? Number(req.query.olt_id) : null;
  const ponPort = String(req.query.pon_port || '').trim();
  const status = String(req.query.status || '').trim().toLowerCase();
  const signal = String(req.query.signal || '').trim().toLowerCase();
  const q = String(req.query.q || '').trim().toLowerCase();

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (oltId && Number.isFinite(oltId)) {
    params.push(oltId);
    conditions.push(`o.olt_id = $${params.length}`);
  }
  if (ponPort && ponPort !== 'all') {
    params.push(ponPort);
    conditions.push(`o.pon_port = $${params.length}`);
  }
  if (status === 'up' || status === 'online') {
    conditions.push(`o.status IN ('online', 'up')`);
  } else if (status === 'down' || status === 'offline') {
    conditions.push(`o.status NOT IN ('online', 'up')`);
  }
  if (['good', 'low', 'too_low', 'too_strong', 'offline'].includes(signal)) {
    params.push(signal);
    conditions.push(`o.signal_quality = $${params.length}`);
  }
  if (q) {
    params.push(`%${q}%`);
    const pIdx = params.length;
    conditions.push(
      `(LOWER(o.onu_id) LIKE $${pIdx} OR LOWER(o.name) LIKE $${pIdx} OR LOWER(o.mac_address) LIKE $${pIdx} OR LOWER(COALESCE(c.full_name, '')) LIKE $${pIdx} OR LOWER(COALESCE(c.customer_code, '')) LIKE $${pIdx})`
    );
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const items = await db.query(
    `SELECT o.*, d.name as olt_name, c.full_name as customer_name, c.customer_code,
       (SELECT cs.pppoe_username FROM customer_services cs WHERE cs.customer_id = c.id ORDER BY cs.is_active DESC, cs.id DESC LIMIT 1) as pppoe_username
     FROM olt_onus o
     JOIN olt_devices d ON d.id = o.olt_id
     LEFT JOIN customers c ON c.id = o.customer_id
     ${whereSql}
     ORDER BY o.olt_id ASC, o.pon_port ASC, CAST(SUBSTR(o.onu_id, INSTR(o.onu_id, ':') + 1) AS INTEGER) ASC, o.onu_id ASC
     LIMIT 1000`,
    params
  );

  // Summary counts scoped by olt_id (and optional pon_port)
  const sumConds: string[] = [];
  const sumParams: unknown[] = [];
  if (oltId && Number.isFinite(oltId)) {
    sumParams.push(oltId);
    sumConds.push(`olt_id = $${sumParams.length}`);
  }
  if (ponPort && ponPort !== 'all') {
    sumParams.push(ponPort);
    sumConds.push(`pon_port = $${sumParams.length}`);
  }
  const sumWhere = sumConds.length > 0 ? `WHERE ${sumConds.join(' AND ')}` : '';
  const summaryRow = await db.queryOne<{
    total: number;
    online: number;
    offline: number;
    good: number;
    low: number;
    too_low: number;
    too_strong: number;
  }>(
    `SELECT
       COUNT(*) as total,
       SUM(CASE WHEN status IN ('online', 'up') THEN 1 ELSE 0 END) as online,
       SUM(CASE WHEN status NOT IN ('online', 'up') THEN 1 ELSE 0 END) as offline,
       SUM(CASE WHEN signal_quality = 'good' THEN 1 ELSE 0 END) as good,
       SUM(CASE WHEN signal_quality = 'low' THEN 1 ELSE 0 END) as low,
       SUM(CASE WHEN signal_quality = 'too_low' THEN 1 ELSE 0 END) as too_low,
       SUM(CASE WHEN signal_quality = 'too_strong' THEN 1 ELSE 0 END) as too_strong
     FROM olt_onus
     ${sumWhere}`,
    sumParams
  );

  const portWhere = oltId && Number.isFinite(oltId) ? 'WHERE olt_id = $1' : '';
  const portRows = await db.query<{ pon_port: string }>(
    `SELECT DISTINCT pon_port FROM olt_onus ${portWhere} ORDER BY pon_port ASC`,
    oltId && Number.isFinite(oltId) ? [oltId] : []
  );

  res.json({
    items,
    ponPorts: portRows.map((p) => p.pon_port),
    summary: {
      total: Number(summaryRow?.total || 0),
      online: Number(summaryRow?.online || 0),
      offline: Number(summaryRow?.offline || 0),
      good: Number(summaryRow?.good || 0),
      low: Number(summaryRow?.low || 0),
      too_low: Number(summaryRow?.too_low || 0),
      too_strong: Number(summaryRow?.too_strong || 0),
    },
  });
});

router.post('/billing/olts/auto-link-customers', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const result = await autoLinkOltOnusToCustomers();
  await writeAuditLog(
    req,
    'AUTO_LINK_OLT_ONUS',
    'olt_onu',
    'batch',
    `Auto-kaitkan ${result.linkedCount} ONU ke daftar pelanggan (sisa belum tertaut: ${result.remainingUnlinked})`
  );
  res.json(result);
});

router.get('/billing/olts/onus/:id/detail', requirePermission('customers:read'), async (req, res) => {
  const id = Number(req.params.id);
  const onu = await db.queryOne<{
    id: number;
    olt_id: number;
    pon_port: string;
    onu_id: string;
    name: string;
    mac_address: string;
    status: string;
    status_raw: string;
    version: string;
    chip_id: string;
    port_number: string;
    distance_m: number | null;
    temperature_c: number | null;
    tx_power_dbm: number | null;
    rx_power_dbm: number | null;
    customer_id: number | null;
    customer_name: string | null;
    customer_code: string | null;
  }>(
    `SELECT o.*, c.full_name as customer_name, c.customer_code
     FROM olt_onus o
     LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.id = $1`,
    [id]
  );
  if (!onu) {
    res.status(404).json({ error: 'ONU tidak ditemukan' });
    return;
  }
  const olt = await db.queryOne<OltDeviceRow>('SELECT * FROM olt_devices WHERE id = $1', [onu.olt_id]);
  if (!olt) {
    res.status(404).json({ error: 'Perangkat OLT tidak ditemukan' });
    return;
  }

  const live = await fetchOnuDetailFromOlt(olt, onu.pon_port, onu.onu_id);
  if (live.ok && live.fetchedLive) {
    const thresholds = {
      rx_low_threshold: Number(olt.rx_low_threshold ?? -24),
      rx_too_low_threshold: Number(olt.rx_too_low_threshold ?? -26),
      rx_too_strong_threshold: Number(olt.rx_too_strong_threshold ?? -8),
    };
    const quality = classifyRxSignal(live.status, live.rxPowerDbm, thresholds);
    await db.run(
      `UPDATE olt_onus SET
         name = CASE WHEN $1 != '' THEN $1 ELSE name END,
         mac_address = CASE WHEN $2 != '' THEN $2 ELSE mac_address END,
         status = $3,
         status_raw = $4,
         temperature_c = COALESCE($5, temperature_c),
         tx_power_dbm = COALESCE($6, tx_power_dbm),
         rx_power_dbm = $7,
         signal_quality = $8,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $9`,
      [
        live.name,
        live.macAddress,
        live.status,
        live.statusRaw,
        live.temperatureC,
        live.txPowerDbm,
        live.rxPowerDbm,
        quality,
        id,
      ]
    );
    res.json({
      id: onu.id,
      oltId: onu.olt_id,
      oltName: olt.name,
      onuId: onu.onu_id,
      ponPort: onu.pon_port,
      fetchedLive: true,
      macAddress: live.macAddress || onu.mac_address,
      name: live.name || onu.name,
      status: live.status,
      statusRaw: live.statusRaw || onu.status_raw,
      distanceM: onu.distance_m,
      temperatureC: live.temperatureC ?? onu.temperature_c,
      voltageV: live.voltageV,
      currentMa: live.currentMa,
      txPowerDbm: live.txPowerDbm ?? onu.tx_power_dbm,
      rxPowerDbm: live.rxPowerDbm,
      customerId: onu.customer_id,
      customerName: onu.customer_name,
      customerCode: onu.customer_code,
      signalQuality: quality,
    });
    return;
  }

  res.json({
    id: onu.id,
    oltId: onu.olt_id,
    oltName: olt.name,
    onuId: onu.onu_id,
    ponPort: onu.pon_port,
    fetchedLive: false,
    error: live.error || 'Tidak dapat menghubungi OLT secara langsung, menampilkan data cache.',
    macAddress: onu.mac_address,
    name: onu.name,
    status: onu.status,
    statusRaw: onu.status_raw,
    distanceM: onu.distance_m,
    temperatureC: onu.temperature_c,
    voltageV: null,
    currentMa: null,
    txPowerDbm: onu.tx_power_dbm,
    rxPowerDbm: onu.rx_power_dbm,
    customerId: onu.customer_id,
    customerName: onu.customer_name,
    customerCode: onu.customer_code,
    signalQuality: classifyRxSignal(onu.status, onu.rx_power_dbm, {
      rx_low_threshold: Number(olt.rx_low_threshold ?? -24),
      rx_too_low_threshold: Number(olt.rx_too_low_threshold ?? -26),
      rx_too_strong_threshold: Number(olt.rx_too_strong_threshold ?? -8),
    }),
  });
});

router.post('/billing/olts/onus/:id/config', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const onu = await db.queryOne<{ id: number; olt_id: number; onu_id: string; name: string }>(
    'SELECT id, olt_id, onu_id, name FROM olt_onus WHERE id = $1',
    [id]
  );
  if (!onu) {
    res.status(404).json({ error: 'ONU tidak ditemukan' });
    return;
  }
  const olt = await db.queryOne<OltDeviceRow>('SELECT * FROM olt_devices WHERE id = $1', [onu.olt_id]);
  if (!olt) {
    res.status(404).json({ error: 'Perangkat OLT tidak ditemukan' });
    return;
  }

  const nextName = String(req.body?.name ?? onu.name).trim();
  const rawOp = String(req.body?.operation || 'nonOp').trim() as OnuConfigOperation;
  const result = await applyOnuConfigToOlt(olt, onu.onu_id, nextName, rawOp);
  if (!result.ok) {
    res.status(400).json({ error: result.message });
    return;
  }

  if (nextName && nextName !== onu.name) {
    await db.run('UPDATE olt_onus SET name = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [
      nextName.slice(0, 120),
      id,
    ]);
  }
  await writeAuditLog(
    req,
    'CONFIG_OLT_ONU',
    'olt_onu',
    id,
    `Konfigurasi ONU ${onu.onu_id}: nama="${nextName}", operasi="${rawOp}"`
  );
  res.json(result);
});

router.post('/billing/olts/onus/:id/link-customer', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const onu = await db.queryOne<{ id: number; onu_id: string }>('SELECT id, onu_id FROM olt_onus WHERE id = $1', [id]);
  if (!onu) {
    res.status(404).json({ error: 'ONU tidak ditemukan' });
    return;
  }
  const customerId = req.body?.customer_id ? Number(req.body.customer_id) : null;
  if (customerId) {
    const cust = await db.queryOne<{ id: number }>('SELECT id FROM customers WHERE id = $1', [customerId]);
    if (!cust) {
      res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
      return;
    }
  }
  await db.run('UPDATE olt_onus SET customer_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [
    customerId,
    id,
  ]);
  await writeAuditLog(
    req,
    'LINK_OLT_ONU_CUSTOMER',
    'olt_onu',
    id,
    `Kaitkan ONU ${onu.onu_id} ke pelanggan #${customerId ?? 'lepas'}`
  );
  res.json({ ok: true, customer_id: customerId });
});

export default router;
