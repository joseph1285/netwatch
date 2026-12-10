import crypto from 'node:crypto';
import { Router } from 'express';
import { db } from '../db/index.ts';
import { decryptSecret, encryptSecret, validateExporterUrl } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';

const router = Router();
export const fiberTileProxyRouter = Router();

const DEFAULT_MAP_CENTER = {
  lat: -6.348053709394679,
  lng: 106.27596062079027,
  zoom: 16,
};

const PROCESS_TILE_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

function getTileProxySecret(): string {
  return PROCESS_TILE_SECRET;
}

function signTileAccessToken(expUnix: number): string {
  return crypto
    .createHmac('sha256', getTileProxySecret())
    .update(`tile:${expUnix}`)
    .digest('hex')
    .slice(0, 24);
}

// Authenticated / signed satellite tile proxy so Mapbox/Custom API keys stay strictly on server
fiberTileProxyRouter.get('/billing/fiber/tile-proxy/:z/:x/:y', async (req, res) => {
  const z = Number(req.params.z);
  const x = Number(req.params.x);
  const y = Number(req.params.y);
  const exp = Number(req.query.e || 0);
  const sig = String(req.query.s || '');
  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 0 || z > 22) {
    res.status(400).end();
    return;
  }
  if (!exp || exp < Math.floor(Date.now() / 1000) || sig !== signTileAccessToken(exp)) {
    res.status(401).end();
    return;
  }

  const rows = await db.query<{ key: string; value: string }>(
    `SELECT key, value FROM system_settings WHERE key IN ('map_satellite_provider', 'map_satellite_api_key_enc', 'map_custom_tile_url')`
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const provider = map.get('map_satellite_provider') || 'esri';
  const apiKey = map.get('map_satellite_api_key_enc') ? decryptSecret(map.get('map_satellite_api_key_enc')!) : (process.env.MAP_SATELLITE_API_KEY || '');
  const customTpl = map.get('map_custom_tile_url') || '';

  let targetUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  if (provider === 'mapbox' && apiKey) {
    targetUrl = `https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/tiles/256/${z}/${x}/${y}?access_token=${encodeURIComponent(apiKey)}`;
  } else if (provider === 'custom' && customTpl) {
    targetUrl = customTpl
      .replace('{z}', String(z))
      .replace('{x}', String(x))
      .replace('{y}', String(y))
      .replace('{apiKey}', encodeURIComponent(apiKey));
  }

  const parsed = validateExporterUrl(targetUrl);
  if (!parsed) {
    res.status(400).end();
    return;
  }

  try {
    const resp = await fetch(parsed.toString());
    if (!resp.ok) {
      res.status(resp.status).end();
      return;
    }
    const ct = resp.headers.get('content-type') || 'image/jpeg';
    const buf = Buffer.from(await resp.arrayBuffer());
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buf);
  } catch {
    res.status(502).end();
  }
});

router.use(requireAuth);

// --- ODC MANAGEMENT ---
router.get('/billing/fiber/odcs', requirePermission('customers:read'), async (req, res) => {
  const includeArchived = req.query.includeArchived === '1' || req.query.includeArchived === 'true';
  const whereSql = includeArchived ? '' : 'WHERE COALESCE(o.is_archived, 0) = 0';
  const rows = await db.query(
    `SELECT o.*,
            (SELECT COUNT(*) FROM fiber_odps d WHERE d.odc_id = o.id AND COALESCE(d.is_archived, 0) = 0) as odp_count,
            (SELECT COUNT(*) FROM customers c JOIN fiber_odps d2 ON d2.id = c.odp_id WHERE d2.odc_id = o.id AND c.is_deleted = 0) as customer_count
     FROM fiber_odcs o
     ${whereSql}
     ORDER BY o.code ASC, o.id DESC`
  );
  res.json(rows);
});

router.post('/billing/fiber/odcs', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const code = String(b.code || '').trim().toUpperCase();
  const name = String(b.name || '').trim();
  if (!code || !name) {
    res.status(400).json({ error: 'Kode ODC dan Nama ODC wajib diisi' });
    return;
  }
  const dup = await db.queryOne('SELECT id FROM fiber_odcs WHERE code = $1', [code]);
  if (dup) {
    res.status(409).json({ error: `Kode ODC ${code} sudah terdaftar` });
    return;
  }

  const lat = b.latitude !== undefined && b.latitude !== '' && b.latitude !== null ? Number(b.latitude) : null;
  const lng = b.longitude !== undefined && b.longitude !== '' && b.longitude !== null ? Number(b.longitude) : null;

  const ins = await db.run(
    `INSERT INTO fiber_odcs (code, name, address, area, latitude, longitude, splitter_capacity, description, status, photo_data_url, is_archived)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0)`,
    [
      code,
      name,
      String(b.address || '').trim(),
      String(b.area || '').trim(),
      Number.isFinite(lat as number) ? lat : null,
      Number.isFinite(lng as number) ? lng : null,
      Math.max(1, Number(b.splitter_capacity || 8)),
      String(b.description || '').trim(),
      ['active', 'maintenance', 'inactive'].includes(b.status) ? b.status : 'active',
      String(b.photo_data_url || ''),
    ]
  );

  await writeAuditLog(req, 'CREATE_ODC', 'fiber_odc', ins.lastInsertId, `Tambah ODC ${code} - ${name}`);
  res.status(201).json({ id: ins.lastInsertId });
});

router.put('/billing/fiber/odcs/:id', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ id: number; code: string; name: string }>(
    'SELECT id, code, name FROM fiber_odcs WHERE id = $1',
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'ODC tidak ditemukan' });
    return;
  }

  const b = req.body || {};
  const code = String(b.code || existing.code).trim().toUpperCase();
  const name = String(b.name || existing.name).trim();
  const dup = await db.queryOne('SELECT id FROM fiber_odcs WHERE code = $1 AND id != $2', [code, id]);
  if (dup) {
    res.status(409).json({ error: `Kode ODC ${code} sudah dipakai ODC lain` });
    return;
  }

  const lat = b.latitude !== undefined && b.latitude !== '' && b.latitude !== null ? Number(b.latitude) : null;
  const lng = b.longitude !== undefined && b.longitude !== '' && b.longitude !== null ? Number(b.longitude) : null;

  await db.run(
    `UPDATE fiber_odcs SET
      code = $1,
      name = $2,
      address = $3,
      area = $4,
      latitude = $5,
      longitude = $6,
      splitter_capacity = $7,
      description = $8,
      status = $9,
      photo_data_url = COALESCE(NULLIF($10, ''), photo_data_url),
      updated_at = CURRENT_TIMESTAMP
     WHERE id = $11`,
    [
      code,
      name,
      String(b.address || '').trim(),
      String(b.area || '').trim(),
      Number.isFinite(lat as number) ? lat : null,
      Number.isFinite(lng as number) ? lng : null,
      Math.max(1, Number(b.splitter_capacity || 8)),
      String(b.description || '').trim(),
      ['active', 'maintenance', 'inactive'].includes(b.status) ? b.status : 'active',
      String(b.photo_data_url || ''),
      id,
    ]
  );

  await writeAuditLog(req, 'UPDATE_ODC', 'fiber_odc', id, `Update ODC ${code}`);
  res.json({ ok: true });
});

router.post('/billing/fiber/odcs/:id/restore', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  await db.run(`UPDATE fiber_odcs SET is_archived = 0, status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
  await writeAuditLog(req, 'RESTORE_ODC', 'fiber_odc', id, `Pulihkan ODC #${id}`);
  res.json({ ok: true });
});

router.delete('/billing/fiber/odcs/:id', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ id: number; code: string }>('SELECT id, code FROM fiber_odcs WHERE id = $1', [id]);
  if (!existing) {
    res.status(404).json({ error: 'ODC tidak ditemukan' });
    return;
  }
  const ref = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM fiber_odps WHERE odc_id = $1', [id]);
  if (Number(ref?.cnt || 0) > 0) {
    await db.run(`UPDATE fiber_odcs SET is_archived = 1, status = 'inactive', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
    await writeAuditLog(req, 'ARCHIVE_ODC', 'fiber_odc', id, `Arsipkan ODC ${existing.code} (terhubung ke ODP)`);
    res.json({ ok: true, archived: true, message: `ODC ${existing.code} memiliki ODP terhubung sehingga diarsipkan.` });
    return;
  }
  await db.run('DELETE FROM fiber_odcs WHERE id = $1', [id]);
  await writeAuditLog(req, 'DELETE_ODC', 'fiber_odc', id, `Hapus ODC ${existing.code}`);
  res.json({ ok: true, archived: false, message: `ODC ${existing.code} dihapus permanen.` });
});

// --- ODP MANAGEMENT ---
router.get('/billing/fiber/odps', requirePermission('customers:read'), async (req, res) => {
  const includeArchived = req.query.includeArchived === '1' || req.query.includeArchived === 'true';
  const odcId = Number(req.query.odcId || 0);
  const where: string[] = [];
  const params: unknown[] = [];
  if (!includeArchived) {
    where.push('COALESCE(d.is_archived, 0) = 0');
  }
  if (odcId > 0) {
    params.push(odcId);
    where.push(`d.odc_id = $${params.length}`);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const rows = await db.query<{
    id: number;
    odc_id: number | null;
    odc_code: string | null;
    odc_name: string | null;
    code: string;
    name: string;
    address: string;
    area: string;
    latitude: number | null;
    longitude: number | null;
    port_capacity: number;
    description: string;
    status: string;
    is_archived: number;
    used_ports: number;
  }>(
    `SELECT d.*,
            o.code as odc_code,
            o.name as odc_name,
            (SELECT COUNT(*) FROM customers c WHERE c.odp_id = d.id AND c.is_deleted = 0) as used_ports
     FROM fiber_odps d
     LEFT JOIN fiber_odcs o ON o.id = d.odc_id
     ${whereSql}
     ORDER BY d.code ASC, d.id DESC`,
    params
  );

  const enriched = rows.map((r) => ({
    ...r,
    used_ports: Number(r.used_ports || 0),
    available_ports: Math.max(0, Number(r.port_capacity || 0) - Number(r.used_ports || 0)),
  }));
  res.json(enriched);
});

router.get('/billing/fiber/odps/:id', requirePermission('customers:read'), async (req, res) => {
  const id = Number(req.params.id);
  const odp = await db.queryOne<{
    id: number;
    port_capacity: number;
    code: string;
    name: string;
  }>(
    `SELECT d.*, o.code as odc_code, o.name as odc_name
     FROM fiber_odps d
     LEFT JOIN fiber_odcs o ON o.id = d.odc_id
     WHERE d.id = $1`,
    [id]
  );
  if (!odp) {
    res.status(404).json({ error: 'ODP tidak ditemukan' });
    return;
  }

  const customers = await db.query(
    `SELECT c.id, c.customer_code, c.full_name, c.status, c.connection_status, c.ont_port,
            c.address, c.latitude, c.longitude, cs.pppoe_username, p.name as package_name
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE c.odp_id = $1 AND c.is_deleted = 0
     ORDER BY c.ont_port ASC, c.full_name ASC`,
    [id]
  );

  res.json({
    ...odp,
    used_ports: customers.length,
    available_ports: Math.max(0, Number(odp.port_capacity || 0) - customers.length),
    customers,
  });
});

router.post('/billing/fiber/odps', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const code = String(b.code || '').trim().toUpperCase();
  const name = String(b.name || '').trim();
  if (!code || !name) {
    res.status(400).json({ error: 'Kode ODP dan Nama ODP wajib diisi' });
    return;
  }
  const dup = await db.queryOne('SELECT id FROM fiber_odps WHERE code = $1', [code]);
  if (dup) {
    res.status(409).json({ error: `Kode ODP ${code} sudah terdaftar` });
    return;
  }

  const lat = b.latitude !== undefined && b.latitude !== '' && b.latitude !== null ? Number(b.latitude) : null;
  const lng = b.longitude !== undefined && b.longitude !== '' && b.longitude !== null ? Number(b.longitude) : null;

  const ins = await db.run(
    `INSERT INTO fiber_odps (odc_id, code, name, address, area, latitude, longitude, port_capacity, description, status, photo_data_url, is_archived)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0)`,
    [
      b.odc_id ? Number(b.odc_id) : null,
      code,
      name,
      String(b.address || '').trim(),
      String(b.area || '').trim(),
      Number.isFinite(lat as number) ? lat : null,
      Number.isFinite(lng as number) ? lng : null,
      Math.max(1, Number(b.port_capacity || 8)),
      String(b.description || '').trim(),
      ['active', 'full', 'maintenance', 'inactive'].includes(b.status) ? b.status : 'active',
      String(b.photo_data_url || ''),
    ]
  );

  await writeAuditLog(req, 'CREATE_ODP', 'fiber_odp', ins.lastInsertId, `Tambah ODP ${code} - ${name}`);
  res.status(201).json({ id: ins.lastInsertId });
});

router.put('/billing/fiber/odps/:id', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ id: number; code: string; name: string }>(
    'SELECT id, code, name FROM fiber_odps WHERE id = $1',
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'ODP tidak ditemukan' });
    return;
  }

  const b = req.body || {};
  const code = String(b.code || existing.code).trim().toUpperCase();
  const name = String(b.name || existing.name).trim();
  const dup = await db.queryOne('SELECT id FROM fiber_odps WHERE code = $1 AND id != $2', [code, id]);
  if (dup) {
    res.status(409).json({ error: `Kode ODP ${code} sudah dipakai ODP lain` });
    return;
  }

  const lat = b.latitude !== undefined && b.latitude !== '' && b.latitude !== null ? Number(b.latitude) : null;
  const lng = b.longitude !== undefined && b.longitude !== '' && b.longitude !== null ? Number(b.longitude) : null;

  await db.run(
    `UPDATE fiber_odps SET
      odc_id = $1,
      code = $2,
      name = $3,
      address = $4,
      area = $5,
      latitude = $6,
      longitude = $7,
      port_capacity = $8,
      description = $9,
      status = $10,
      photo_data_url = COALESCE(NULLIF($11, ''), photo_data_url),
      updated_at = CURRENT_TIMESTAMP
     WHERE id = $12`,
    [
      b.odc_id ? Number(b.odc_id) : null,
      code,
      name,
      String(b.address || '').trim(),
      String(b.area || '').trim(),
      Number.isFinite(lat as number) ? lat : null,
      Number.isFinite(lng as number) ? lng : null,
      Math.max(1, Number(b.port_capacity || 8)),
      String(b.description || '').trim(),
      ['active', 'full', 'maintenance', 'inactive'].includes(b.status) ? b.status : 'active',
      String(b.photo_data_url || ''),
      id,
    ]
  );

  await writeAuditLog(req, 'UPDATE_ODP', 'fiber_odp', id, `Update ODP ${code}`);
  res.json({ ok: true });
});

router.post('/billing/fiber/odps/:id/restore', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  await db.run(`UPDATE fiber_odps SET is_archived = 0, status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
  await writeAuditLog(req, 'RESTORE_ODP', 'fiber_odp', id, `Pulihkan ODP #${id}`);
  res.json({ ok: true });
});

router.delete('/billing/fiber/odps/:id', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ id: number; code: string }>('SELECT id, code FROM fiber_odps WHERE id = $1', [id]);
  if (!existing) {
    res.status(404).json({ error: 'ODP tidak ditemukan' });
    return;
  }
  const ref = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM customers WHERE odp_id = $1 AND is_deleted = 0', [id]);
  if (Number(ref?.cnt || 0) > 0) {
    await db.run(`UPDATE fiber_odps SET is_archived = 1, status = 'inactive', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
    await writeAuditLog(req, 'ARCHIVE_ODP', 'fiber_odp', id, `Arsipkan ODP ${existing.code} (terhubung ke pelanggan)`);
    res.json({ ok: true, archived: true, message: `ODP ${existing.code} terhubung ke ${ref?.cnt} pelanggan sehingga diarsipkan.` });
    return;
  }
  await db.run('DELETE FROM fiber_odps WHERE id = $1', [id]);
  await writeAuditLog(req, 'DELETE_ODP', 'fiber_odp', id, `Hapus ODP ${existing.code}`);
  res.json({ ok: true, archived: false, message: `ODP ${existing.code} dihapus permanen.` });
});

// --- SATELLITE MAP DATA & TILE SETTINGS ---
router.get('/billing/fiber/map-settings', requirePermission('customers:read'), async (_req, res) => {
  const rows = await db.query<{ key: string; value: string }>(
    `SELECT key, value FROM system_settings WHERE key IN ('map_satellite_provider', 'map_satellite_api_key_enc', 'map_custom_tile_url')`
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  res.json({
    provider: map.get('map_satellite_provider') || 'esri',
    custom_tile_url: map.get('map_custom_tile_url') || '',
    has_api_key: Boolean(map.get('map_satellite_api_key_enc') || process.env.MAP_SATELLITE_API_KEY),
    default_center: DEFAULT_MAP_CENTER,
  });
});

router.put('/billing/fiber/map-settings', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const provider = ['esri', 'mapbox', 'custom'].includes(b.provider) ? b.provider : 'esri';
  const customUrl = String(b.custom_tile_url || '').trim();
  if (customUrl && !customUrl.startsWith('https://') && !customUrl.startsWith('http://')) {
    res.status(400).json({ error: 'Custom Tile URL harus diawali http:// atau https://' });
    return;
  }

  await db.run(
    `UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'map_satellite_provider'`,
    [provider]
  );
  await db.run(
    `UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'map_custom_tile_url'`,
    [customUrl]
  );
  if (b.api_key && String(b.api_key).trim()) {
    await db.run(
      `UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'map_satellite_api_key_enc'`,
      [encryptSecret(String(b.api_key).trim())]
    );
  }
  await writeAuditLog(req, 'UPDATE_MAP_SETTINGS', 'fiber_map', 1, `Ubah provider peta satelit ke ${provider}`);
  res.json({ ok: true });
});

router.get('/billing/fiber/map-data', requirePermission('customers:read'), async (_req, res) => {
  const odcs = await db.query(
    `SELECT o.*,
            (SELECT COUNT(*) FROM fiber_odps d WHERE d.odc_id = o.id AND COALESCE(d.is_archived, 0) = 0) as odp_count
     FROM fiber_odcs o
     WHERE COALESCE(o.is_archived, 0) = 0
     ORDER BY o.code ASC`
  );

  const odps = await db.query<{
    id: number;
    odc_id: number | null;
    port_capacity: number;
    used_ports: number;
  }>(
    `SELECT d.*,
            o.code as odc_code,
            o.latitude as odc_lat,
            o.longitude as odc_lng,
            (SELECT COUNT(*) FROM customers c WHERE c.odp_id = d.id AND c.is_deleted = 0) as used_ports
     FROM fiber_odps d
     LEFT JOIN fiber_odcs o ON o.id = d.odc_id
     WHERE COALESCE(d.is_archived, 0) = 0
     ORDER BY d.code ASC`
  );

  const customers = await db.query(
    `SELECT c.id, c.customer_code, c.full_name, c.address, c.area, c.status, c.payment_status, c.connection_status,
            c.odp_id, c.ont_port, c.latitude, c.longitude,
            d.code as odp_code, d.name as odp_name, d.latitude as odp_lat, d.longitude as odp_lng,
            cs.pppoe_username, p.name as package_name,
            g.device_id as ont_device_id, g.serial_number as ont_serial, g.model_name as ont_model,
            g.status as ont_status, g.rx_power as ont_rx_power, g.rx_power_dbm as ont_rx_power_dbm,
            g.wifi_ssid as ont_wifi_ssid, g.last_inform_at as ont_last_inform
     FROM customers c
     LEFT JOIN fiber_odps d ON d.id = c.odp_id
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     LEFT JOIN genieacs_devices g ON g.id = (
       SELECT g2.id FROM genieacs_devices g2 WHERE g2.customer_id = c.id ORDER BY g2.updated_at DESC LIMIT 1
     )
     WHERE c.is_deleted = 0
     ORDER BY c.full_name ASC`
  );

  const sysRows = await db.query<{ key: string; value: string }>(
    `SELECT key, value FROM system_settings WHERE key IN ('map_satellite_provider', 'map_satellite_api_key_enc', 'map_custom_tile_url')`
  );
  const sysMap = new Map(sysRows.map((r) => [r.key, r.value]));
  const provider = sysMap.get('map_satellite_provider') || 'esri';
  const hasKey = Boolean(sysMap.get('map_satellite_api_key_enc') || process.env.MAP_SATELLITE_API_KEY);
  const exp = Math.floor(Date.now() / 1000) + 3600 * 6;
  const sig = signTileAccessToken(exp);

  const tileUrl =
    provider === 'esri'
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      : `/api/billing/fiber/tile-proxy/{z}/{x}/{y}?e=${exp}&s=${sig}`;

  res.json({
    defaultCenter: DEFAULT_MAP_CENTER,
    mapConfig: {
      provider,
      hasApiKey: hasKey,
      tileUrl,
      attribution:
        provider === 'mapbox'
          ? '© Mapbox Satellite'
          : provider === 'custom'
            ? 'Custom Satellite Imagery'
            : 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics',
    },
    odcs,
    odps: odps.map((o) => ({
      ...o,
      used_ports: Number(o.used_ports || 0),
      available_ports: Math.max(0, Number(o.port_capacity || 0) - Number(o.used_ports || 0)),
    })),
    customers,
  });
});

router.get('/billing/fiber/geocode', requirePermission('customers:read'), async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) {
    res.json({ results: [] });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&addressdetails=1&countrycodes=id&q=${encodeURIComponent(q)}`;
    let resp = await fetch(url, {
      headers: {
        'User-Agent': 'Khalifa-NetWatch-ISP/1.0 (https://github.com/joseph1285/netwatch)',
        'Accept-Language': 'id,en',
      },
      signal: controller.signal,
    });
    let data = resp.ok ? ((await resp.json()) as Array<{ display_name: string; lat: string; lon: string; type?: string }>) : [];
    if (data.length === 0) {
      const globalUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&addressdetails=1&q=${encodeURIComponent(q)}`;
      resp = await fetch(globalUrl, {
        headers: {
          'User-Agent': 'Khalifa-NetWatch-ISP/1.0 (https://github.com/joseph1285/netwatch)',
          'Accept-Language': 'id,en',
        },
        signal: controller.signal,
      });
      if (resp.ok) {
        data = (await resp.json()) as Array<{ display_name: string; lat: string; lon: string; type?: string }>;
      }
    }
    clearTimeout(timer);

    const results = (Array.isArray(data) ? data : [])
      .map((item) => ({
        displayName: String(item.display_name || ''),
        lat: Number(item.lat),
        lng: Number(item.lon),
        type: String(item.type || ''),
      }))
      .filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lng));

    res.json({ results });
  } catch (err) {
    res.status(502).json({
      error: 'Layanan pencarian lokasi tidak merespons saat ini. Silakan geser marker langsung di peta.',
      detail: err instanceof Error ? err.message : undefined,
    });
  }
});

router.get('/billing/fiber/reverse-geocode', requirePermission('customers:read'), async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    res.status(400).json({ error: 'Koordinat tidak valid' });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`;
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Khalifa-NetWatch-ISP/1.0 (https://github.com/joseph1285/netwatch)',
        'Accept-Language': 'id,en',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) {
      res.json({ displayName: '' });
      return;
    }
    const json = (await resp.json()) as { display_name?: string };
    res.json({ displayName: String(json.display_name || '') });
  } catch {
    res.json({ displayName: '' });
  }
});

export default router;
