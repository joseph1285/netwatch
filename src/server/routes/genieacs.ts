import { Router } from 'express';
import { db } from '../db/index.ts';
import { encryptSecret, validateExporterUrl } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  callGenieAcsNbi,
  changeGenieAcsWifiCredentials,
  evaluateRxQuality,
  extractTelemetryFromGenieDoc,
  fetchLiveGenieAcsDeviceDocument,
  getGenieAcsConfigRow,
  isSensitiveParamName,
  rebootGenieAcsDevice,
  recordGenieActivity,
  refreshGenieAcsDeviceParameters,
  setGenieAcsDeviceParameters,
  syncGenieAcsDevices,
  testGenieAcsConnection,
  type DeviceSummaryPayload,
} from '../billing/genieacsClient.ts';

const router = Router();
router.use(requireAuth);

function flattenSafeGenieParameters(
  node: unknown,
  prefix = '',
  out: Array<{ path: string; value: string; type: string }> = [],
  limit = 260
): Array<{ path: string; value: string; type: string }> {
  if (out.length >= limit || !node || typeof node !== 'object') return out;
  const obj = node as Record<string, unknown>;
  if ('_value' in obj) {
    const masked = isSensitiveParamName(prefix) ? '***' : obj._value === null || obj._value === undefined ? '' : String(obj._value);
    out.push({
      path: prefix,
      value: masked.slice(0, 160),
      type: typeof obj._type === 'string' ? obj._type : 'xsd:string',
    });
    return out;
  }
  // Prioritize VirtualParameters and optical power parameters first so they never get truncated
  const entries = Object.entries(obj);
  if (!prefix) {
    entries.sort(([a], [b]) => {
      const rank = (k: string) =>
        k === 'VirtualParameters' ? 0 : k === 'InternetGatewayDevice' || k === 'Device' ? 1 : 2;
      return rank(a) - rank(b);
    });
  }
  for (const [k, v] of entries) {
    if (out.length >= limit) break;
    if (k.startsWith('_')) continue;
    const nextPath = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') {
      flattenSafeGenieParameters(v, nextPath, out, limit);
    }
  }
  return out;
}

router.get('/billing/genieacs/config', requirePermission('customers:read'), async (_req, res) => {
  const cfg = await getGenieAcsConfigRow();
  res.json({
    id: cfg.id,
    enabled: Boolean(cfg.enabled),
    acs_url: cfg.acs_url,
    nbi_url: cfg.nbi_url,
    connection_request_url: cfg.connection_request_url,
    auth_method: cfg.auth_method,
    username: cfg.username,
    has_password: Boolean(cfg.encrypted_password),
    has_api_token: Boolean(cfg.encrypted_api_token),
    connection_req_username: cfg.connection_req_username,
    has_connection_req_password: Boolean(cfg.encrypted_connection_req_password),
    auto_sync_enabled: Boolean(cfg.auto_sync_enabled),
    sync_interval_minutes: Number(cfg.sync_interval_minutes || 30),
    sync_batch_limit: Number(cfg.sync_batch_limit || 0),
    sync_schedule: cfg.sync_schedule || '',
    timeout_ms: Number(cfg.timeout_ms || 10000),
    max_retries: Number(cfg.max_retries ?? 2),
    param_ssid: cfg.param_ssid,
    param_wifi_password: cfg.param_wifi_password,
    param_pppoe_username: cfg.param_pppoe_username,
    last_test_at: cfg.last_test_at,
    last_test_status: cfg.last_test_status || 'untested',
    last_test_http_status: cfg.last_test_http_status,
    last_test_message: cfg.last_test_message || '',
    last_sync_at: cfg.last_sync_at,
    last_sync_duration_ms: Number(cfg.last_sync_duration_ms || 0),
    last_sync_updated_count: Number(cfg.last_sync_updated_count || 0),
    last_sync_new_count: Number(cfg.last_sync_new_count || 0),
    last_sync_failed_count: Number(cfg.last_sync_failed_count || 0),
    last_sync_not_found_count: Number(cfg.last_sync_not_found_count || 0),
    last_error: cfg.last_error,
    rx_warn_threshold_dbm: Number(cfg.rx_warn_threshold_dbm ?? -25.0),
    rx_critical_threshold_dbm: Number(cfg.rx_critical_threshold_dbm ?? -28.0),
    rx_stale_minutes: Number(cfg.rx_stale_minutes ?? 60),
  });
});

router.put('/billing/genieacs/config', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const acsUrl = String(b.acs_url || '').trim();
  const nbiUrl = String(b.nbi_url || '').trim();
  const connReqUrl = String(b.connection_request_url || '').trim();

  for (const [label, u] of [
    ['ACS CWMP URL', acsUrl],
    ['GenieACS NBI URL', nbiUrl],
    ['Connection Request URL', connReqUrl],
  ] as const) {
    if (u && !validateExporterUrl(u)) {
      res.status(400).json({ error: `${label} tidak valid (gunakan http:// atau https:// yang aman)` });
      return;
    }
  }

  const authMethod = ['none', 'basic', 'bearer'].includes(String(b.auth_method || ''))
    ? (String(b.auth_method) as 'none' | 'basic' | 'bearer')
    : 'none';

  const current = await getGenieAcsConfigRow();
  const encPass = b.clear_password
    ? ''
    : b.password && String(b.password).trim()
      ? encryptSecret(String(b.password).trim())
      : current.encrypted_password;
  const encToken = b.clear_api_token
    ? ''
    : b.api_token && String(b.api_token).trim()
      ? encryptSecret(String(b.api_token).trim())
      : current.encrypted_api_token;
  const encConnPass = b.clear_connection_req_password
    ? ''
    : b.connection_req_password && String(b.connection_req_password).trim()
      ? encryptSecret(String(b.connection_req_password).trim())
      : current.encrypted_connection_req_password;

  const rxWarn = Math.min(0, Math.max(-50, Number(b.rx_warn_threshold_dbm ?? current.rx_warn_threshold_dbm ?? -25)));
  const rxCrit = Math.min(rxWarn, Math.max(-50, Number(b.rx_critical_threshold_dbm ?? current.rx_critical_threshold_dbm ?? -28)));
  const rxStale = Math.min(1440, Math.max(5, Number(b.rx_stale_minutes ?? current.rx_stale_minutes ?? 60)));

  await db.run(
    `UPDATE genieacs_config SET
      enabled = $1,
      acs_url = $2,
      nbi_url = $3,
      connection_request_url = $4,
      auth_method = $5,
      username = $6,
      encrypted_password = $7,
      encrypted_api_token = $8,
      connection_req_username = $9,
      encrypted_connection_req_password = $10,
      auto_sync_enabled = $11,
      sync_interval_minutes = $12,
      sync_batch_limit = $13,
      sync_schedule = $14,
      timeout_ms = $15,
      max_retries = $16,
      param_ssid = $17,
      param_wifi_password = $18,
      param_pppoe_username = $19,
      rx_warn_threshold_dbm = $20,
      rx_critical_threshold_dbm = $21,
      rx_stale_minutes = $22,
      updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [
      b.enabled ? 1 : 0,
      acsUrl,
      nbiUrl,
      connReqUrl,
      authMethod,
      String(b.username || '').trim(),
      encPass,
      encToken,
      String(b.connection_req_username || '').trim(),
      encConnPass,
      b.auto_sync_enabled ? 1 : 0,
      Math.min(1440, Math.max(5, Number(b.sync_interval_minutes || 30))),
      Math.min(5000, Math.max(0, Number(b.sync_batch_limit || 0))),
      String(b.sync_schedule || '').trim().slice(0, 60),
      Math.min(60000, Math.max(2000, Number(b.timeout_ms || 10000))),
      Math.min(5, Math.max(0, Number(b.max_retries ?? 2))),
      String(b.param_ssid || current.param_ssid).trim(),
      String(b.param_wifi_password || current.param_wifi_password).trim(),
      String(b.param_pppoe_username || current.param_pppoe_username).trim(),
      rxWarn,
      rxCrit,
      rxStale,
    ]
  );

  await writeAuditLog(
    req,
    'UPDATE_GENIEACS_CONFIG',
    'genieacs_config',
    1,
    `Update konfigurasi GenieACS (${nbiUrl || acsUrl || 'kosong'}, auth: ${authMethod})`
  );
  res.json({ ok: true });
});

router.post('/billing/genieacs/test', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const result = await testGenieAcsConnection();
  const actor = req.auth?.username || 'admin';
  await recordGenieActivity({
    actionType: 'test_connection',
    summary: result.ok ? 'Tes koneksi GenieACS berhasil' : 'Tes koneksi GenieACS gagal',
    details: { latencyMs: result.latencyMs, sampleCount: result.sampleCount ?? 0 },
    status: result.ok ? 'success' : 'failed',
    httpStatus: result.httpStatus || null,
    errorMessage: result.ok ? '' : result.message,
    actorUsername: actor,
  });
  await writeAuditLog(req, 'TEST_GENIEACS', 'genieacs_config', 1, result.message);
  res.json(result);
});

router.post('/billing/genieacs/sync', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const actor = req.auth?.username || 'admin';
  const result = await syncGenieAcsDevices(actor);
  await writeAuditLog(
    req,
    'SYNC_GENIEACS',
    'genieacs_devices',
    1,
    result.ok
      ? `Sync ${result.totalDevices} ONT (${result.updatedCount} update, ${result.newCount} baru, ${result.matchedCustomers} tertaut)`
      : `Gagal sync GenieACS: ${result.error}`
  );
  res.status(result.ok ? 200 : 400).json(result.ok ? result : { ...result, error: result.error });
});

router.get('/billing/genieacs/devices', requirePermission('customers:read'), async (req, res) => {
  const cfg = await getGenieAcsConfigRow();
  const search = String(req.query.search || '').trim();
  const matched = String(req.query.matched || 'all');
  const status = String(req.query.status || 'all');
  const vendor = String(req.query.vendor || 'all');
  const model = String(req.query.model || 'all');
  const odcId = Number(req.query.odcId || 0);
  const odpId = Number(req.query.odpId || 0);

  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(200, Math.max(5, Number(req.query.limit || 25)));
  const offset = (page - 1) * limit;

  const sortMap: Record<string, string> = {
    updated_at: 'g.updated_at',
    status: 'g.status',
    pppoe_username: 'g.pppoe_username',
    customer_name: 'c.full_name',
    serial_number: 'g.serial_number',
    manufacturer: 'g.manufacturer',
    model_name: 'g.model_name',
    wifi_ssid: 'g.wifi_ssid',
    wifi_clients_count: 'g.wifi_clients_count',
    rx_power_dbm: 'g.rx_power_dbm',
    last_inform_at: 'g.last_inform_at',
  };
  const sortByKey = String(req.query.sortBy || 'updated_at');
  const sortCol = sortMap[sortByKey] || 'g.updated_at';
  const sortDir = String(req.query.sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const where: string[] = [];
  const params: unknown[] = [];

  if (matched === 'matched') where.push('g.customer_id IS NOT NULL');
  else if (matched === 'unmatched') where.push('g.customer_id IS NULL');

  if (status === 'issue') {
    where.push('COALESCE(g.has_issue, 0) = 1');
  } else if (['online', 'offline', 'unknown'].includes(status)) {
    params.push(status);
    where.push(`g.status = $${params.length}`);
  }

  if (vendor && vendor !== 'all') {
    params.push(vendor);
    where.push(`g.manufacturer = $${params.length}`);
  }
  if (model && model !== 'all') {
    params.push(model);
    where.push(`g.model_name = $${params.length}`);
  }
  if (odpId > 0) {
    params.push(odpId);
    where.push(`COALESCE(g.odp_id, c.odp_id) = $${params.length}`);
  } else if (odcId > 0) {
    params.push(odcId);
    where.push(`COALESCE(g.odc_id, d.odc_id) = $${params.length}`);
  }

  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(g.device_id ILIKE $${idx} OR g.serial_number ILIKE $${idx} OR g.pppoe_username ILIKE $${idx} OR g.model_name ILIKE $${idx} OR g.manufacturer ILIKE $${idx} OR g.wifi_ssid ILIKE $${idx} OR g.ip_address ILIKE $${idx} OR COALESCE(c.full_name, '') ILIKE $${idx} OR COALESCE(c.customer_code, '') ILIKE $${idx} OR COALESCE(g.device_tag, '') ILIKE $${idx})`
    );
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const baseJoins = `
    FROM genieacs_devices g
    LEFT JOIN customers c ON c.id = g.customer_id AND c.is_deleted = 0
    LEFT JOIN fiber_odps d ON d.id = COALESCE(g.odp_id, c.odp_id)
    LEFT JOIN fiber_odcs o ON o.id = COALESCE(g.odc_id, d.odc_id)
  `;

  const countRow = await db.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) as cnt ${baseJoins} ${whereSql}`,
    params
  );
  const filteredTotal = Number(countRow?.cnt || 0);

  const listParams = [...params, limit, offset];
  const rows = await db.query<{
    id: number;
    device_id: string;
    customer_id: number | null;
    customer_code: string | null;
    customer_name: string | null;
    whatsapp_number: string | null;
    serial_number: string;
    oui: string;
    product_class: string;
    manufacturer: string;
    model_name: string;
    hardware_version: string;
    software_version: string;
    firmware_version: string;
    ip_address: string;
    mac_address: string;
    pppoe_username: string;
    wan_status: string;
    wifi_ssid: string;
    wifi_security_mode: string;
    wifi_channel: string;
    wifi_band: string;
    wifi_enabled: number | null;
    wifi_clients_count: number | null;
    rx_power: string;
    rx_power_dbm: number | null;
    tx_power_dbm: number | null;
    rx_power_updated_at: string | null;
    status: string;
    last_inform_at: string | null;
    device_tag: string;
    location_note: string;
    odc_id: number | null;
    odp_id: number | null;
    odp_port: string;
    resolved_odp_id: number | null;
    resolved_odp_code: string | null;
    resolved_odp_name: string | null;
    resolved_odc_id: number | null;
    resolved_odc_code: string | null;
    resolved_odc_name: string | null;
    customer_ont_port: string | null;
    last_reboot_at: string | null;
    last_reboot_status: string;
    has_issue: number;
    issue_summary: string;
    updated_at: string;
  }>(
    `SELECT g.id, g.device_id, g.customer_id, g.serial_number, g.oui, g.product_class,
            g.manufacturer, g.model_name, g.hardware_version, g.software_version,
            COALESCE(NULLIF(g.firmware_version, ''), g.software_version) as firmware_version,
            g.ip_address, g.mac_address, g.pppoe_username, g.wan_status,
            g.wifi_ssid, g.wifi_security_mode, g.wifi_channel, g.wifi_band, g.wifi_enabled, g.wifi_clients_count,
            g.rx_power, g.rx_power_dbm, g.tx_power_dbm, g.rx_power_updated_at,
            g.status, g.last_inform_at, g.device_tag, g.location_note,
            g.odc_id, g.odp_id, g.odp_port,
            g.last_reboot_at, g.last_reboot_status, g.has_issue, g.issue_summary, g.updated_at,
            c.customer_code, c.full_name as customer_name, c.whatsapp_number, c.ont_port as customer_ont_port,
            d.id as resolved_odp_id, d.code as resolved_odp_code, d.name as resolved_odp_name,
            o.id as resolved_odc_id, o.code as resolved_odc_code, o.name as resolved_odc_name
     ${baseJoins}
     ${whereSql}
     ORDER BY (${sortCol} IS NULL) ASC, ${sortCol} ${sortDir}, g.id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    listParams
  );

  const items = rows.map((r) => {
    const rxDbm = r.rx_power_dbm !== null && r.rx_power_dbm !== undefined ? Number(r.rx_power_dbm) : null;
    const rxEval = evaluateRxQuality(rxDbm, r.rx_power_updated_at || r.last_inform_at, cfg);
    return {
      ...r,
      rx_power_dbm: rxDbm,
      tx_power_dbm: r.tx_power_dbm !== null && r.tx_power_dbm !== undefined ? Number(r.tx_power_dbm) : null,
      rx_quality: rxEval.quality,
      is_rx_stale: rxEval.stale,
      resolved_odp_port: r.odp_port || r.customer_ont_port || '',
      has_issue: Boolean(r.has_issue),
    };
  });

  const summary = await db.queryOne<{
    total: number;
    online: number;
    offline: number;
    unknown_cnt: number;
    matched_cnt: number;
    issues_cnt: number;
  }>(
    `SELECT
       COUNT(*) as total,
       SUM(CASE WHEN status = 'online' THEN 1 ELSE 0 END) as online,
       SUM(CASE WHEN status = 'offline' THEN 1 ELSE 0 END) as offline,
       SUM(CASE WHEN status = 'unknown' THEN 1 ELSE 0 END) as unknown_cnt,
       SUM(CASE WHEN customer_id IS NOT NULL THEN 1 ELSE 0 END) as matched_cnt,
       SUM(CASE WHEN COALESCE(has_issue, 0) = 1 THEN 1 ELSE 0 END) as issues_cnt
     FROM genieacs_devices`
  );

  const [vendors, models, odcs, odps] = await Promise.all([
    db.query<{ manufacturer: string }>(
      `SELECT DISTINCT manufacturer FROM genieacs_devices WHERE manufacturer != '' ORDER BY manufacturer ASC`
    ),
    db.query<{ model_name: string }>(
      `SELECT DISTINCT model_name FROM genieacs_devices WHERE model_name != '' ORDER BY model_name ASC`
    ),
    db.query<{ id: number; code: string; name: string }>(
      `SELECT id, code, name FROM fiber_odcs WHERE COALESCE(is_archived, 0) = 0 ORDER BY code ASC`
    ),
    db.query<{ id: number; code: string; name: string; odc_id: number | null }>(
      `SELECT id, code, name, odc_id FROM fiber_odps WHERE COALESCE(is_archived, 0) = 0 ORDER BY code ASC`
    ),
  ]);

  res.json({
    items,
    total: filteredTotal,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(filteredTotal / limit)),
    summary: {
      total: Number(summary?.total || 0),
      online: Number(summary?.online || 0),
      offline: Number(summary?.offline || 0),
      unknown: Number(summary?.unknown_cnt || 0),
      matched: Number(summary?.matched_cnt || 0),
      unmatched: Math.max(0, Number(summary?.total || 0) - Number(summary?.matched_cnt || 0)),
      issues: Number(summary?.issues_cnt || 0),
    },
    filterOptions: {
      vendors: vendors.map((v) => v.manufacturer),
      models: models.map((m) => m.model_name),
      odcs,
      odps,
    },
  });
});

router.get('/billing/genieacs/devices/:id/detail', requirePermission('customers:read'), async (req, res) => {
  const id = Number(req.params.id);
  const cfg = await getGenieAcsConfigRow();
  const row = await db.queryOne<Record<string, unknown>>(
    `SELECT g.*,
            c.customer_code, c.full_name as customer_name, c.whatsapp_number, c.address as customer_address,
            c.status as customer_status, c.payment_status, c.latitude as customer_latitude, c.longitude as customer_longitude,
            c.ont_port as customer_ont_port, c.ont_serial as customer_ont_serial,
            d.id as resolved_odp_id, d.code as resolved_odp_code, d.name as resolved_odp_name,
            o.id as resolved_odc_id, o.code as resolved_odc_code, o.name as resolved_odc_name
     FROM genieacs_devices g
     LEFT JOIN customers c ON c.id = g.customer_id AND c.is_deleted = 0
     LEFT JOIN fiber_odps d ON d.id = COALESCE(g.odp_id, c.odp_id)
     LEFT JOIN fiber_odcs o ON o.id = COALESCE(g.odc_id, d.odc_id)
     WHERE g.id = $1`,
    [id]
  );
  if (!row) {
    res.status(404).json({ error: 'Perangkat GenieACS tidak ditemukan' });
    return;
  }

  let telemetry: Partial<DeviceSummaryPayload> = {};
  try {
    if (typeof row.raw_summary_json === 'string' && row.raw_summary_json.trim()) {
      telemetry = JSON.parse(row.raw_summary_json) as Partial<DeviceSummaryPayload>;
    }
  } catch {
    telemetry = {};
  }

  let liveFetched = false;
  let liveError = '';
  let liveParameters: Array<{ path: string; value: string; type: string }> = [];

  if (req.query.live === '1') {
    const live = await fetchLiveGenieAcsDeviceDocument(String(row.device_id));
    if (live.ok && live.doc) {
      liveFetched = true;
      telemetry = extractTelemetryFromGenieDoc(live.doc, cfg);
      liveParameters = flattenSafeGenieParameters(live.doc, '', [], 400);
      if (telemetry.rxPowerDbm !== null || telemetry.rxPowerRaw || telemetry.txPowerDbm !== null) {
        const rxUpdatedAt = telemetry.lastInform || new Date().toISOString();
        await db.run(
          `UPDATE genieacs_devices SET
             rx_power = COALESCE(NULLIF($1, ''), rx_power),
             rx_power_dbm = COALESCE($2, rx_power_dbm),
             tx_power_dbm = COALESCE($3, tx_power_dbm),
             rx_power_updated_at = COALESCE($4, rx_power_updated_at),
             raw_summary_json = $5,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $6`,
          [
            telemetry.rxPowerRaw || '',
            telemetry.rxPowerDbm ?? null,
            telemetry.txPowerDbm ?? null,
            rxUpdatedAt,
            JSON.stringify(telemetry),
            row.id,
          ]
        );
        if (telemetry.rxPowerRaw) row.rx_power = telemetry.rxPowerRaw;
        if (telemetry.rxPowerDbm !== null && telemetry.rxPowerDbm !== undefined) {
          row.rx_power_dbm = telemetry.rxPowerDbm;
          row.rx_power_updated_at = rxUpdatedAt;
        }
        if (telemetry.txPowerDbm !== null && telemetry.txPowerDbm !== undefined) {
          row.tx_power_dbm = telemetry.txPowerDbm;
        }
      }
    } else {
      liveError = live.error || 'Gagal menarik parameter live dari GenieACS';
    }
  }

  if (liveParameters.length === 0) {
    const fallbackParams: Array<{ path: string; value: string; type: string }> = [
      { path: 'Device.SerialNumber', value: String(row.serial_number || '-'), type: 'xsd:string' },
      { path: 'Device.ModelName', value: String(row.model_name || '-'), type: 'xsd:string' },
      { path: 'Device.SoftwareVersion', value: String(row.software_version || '-'), type: 'xsd:string' },
      { path: cfg.param_pppoe_username, value: String(row.pppoe_username || '-'), type: 'xsd:string' },
      { path: cfg.param_ssid, value: String(row.wifi_ssid || '-'), type: 'xsd:string' },
      { path: 'WAN.ExternalIPAddress', value: String(row.ip_address || '-'), type: 'xsd:string' },
      { path: telemetry.rxPowerPath || 'Optical.RXPower', value: String(row.rx_power || '-'), type: 'xsd:string' },
    ];
    liveParameters = fallbackParams;
  }

  const rxDbm = row.rx_power_dbm !== null && row.rx_power_dbm !== undefined ? Number(row.rx_power_dbm) : null;
  const rxEval = evaluateRxQuality(
    rxDbm,
    (row.rx_power_updated_at as string | null) || (row.last_inform_at as string | null),
    cfg
  );

  const activities = await db.query(
    `SELECT * FROM genieacs_activity_logs
     WHERE genieacs_device_id = $1
     ORDER BY id DESC LIMIT 40`,
    [String(row.device_id)]
  );

  const { raw_summary_json: _discard, ...cleanDevice } = row;
  res.json({
    device: {
      ...cleanDevice,
      rx_quality: rxEval.quality,
      is_rx_stale: rxEval.stale,
      resolved_odp_port: String(row.odp_port || row.customer_ont_port || ''),
      has_issue: Boolean(row.has_issue),
    },
    telemetry,
    liveFetched,
    liveError,
    parameters: liveParameters,
    activities,
  });
});

router.post('/billing/genieacs/devices/:id/link-customer', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const customerId = req.body?.customerId ? Number(req.body.customerId) : null;
  const dev = await db.queryOne<{ id: number; device_id: string; serial_number: string }>(
    'SELECT id, device_id, serial_number FROM genieacs_devices WHERE id = $1',
    [id]
  );
  if (!dev) {
    res.status(404).json({ error: 'Perangkat GenieACS tidak ditemukan' });
    return;
  }
  let customerName = '';
  if (customerId) {
    const cust = await db.queryOne<{ id: number; full_name: string }>(
      'SELECT id, full_name FROM customers WHERE id = $1 AND is_deleted = 0',
      [customerId]
    );
    if (!cust) {
      res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
      return;
    }
    customerName = cust.full_name;
  }
  await db.run('UPDATE genieacs_devices SET customer_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [
    customerId,
    id,
  ]);

  await recordGenieActivity({
    deviceId: dev.device_id,
    customerId,
    actionType: 'tag_link',
    summary: customerId ? `Tautkan ONT ke pelanggan ${customerName}` : 'Lepas tautan ONT dari pelanggan',
    status: 'success',
    actorUsername: req.auth?.username || 'admin',
  });
  await writeAuditLog(req, 'LINK_GENIEACS_CUSTOMER', 'genieacs_device', id, `Kaitkan ONT ${dev.device_id} ke pelanggan #${customerId ?? 'unlink'}`);
  res.json({ ok: true });
});

router.post('/billing/genieacs/devices/:id/tag-mapping', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const dev = await db.queryOne<{ id: number; device_id: string; serial_number: string }>(
    'SELECT id, device_id, serial_number FROM genieacs_devices WHERE id = $1',
    [id]
  );
  if (!dev) {
    res.status(404).json({ error: 'Perangkat GenieACS tidak ditemukan' });
    return;
  }

  const customerId = b.customerId ? Number(b.customerId) : null;
  const odcId = b.odcId ? Number(b.odcId) : null;
  const odpId = b.odpId ? Number(b.odpId) : null;
  const odpPort = String(b.odpPort || '').trim().slice(0, 40);
  const deviceTag = String(b.deviceTag || '').trim().slice(0, 80);
  const locationNote = String(b.locationNote || '').trim().slice(0, 250);

  let custName = '';
  if (customerId) {
    const cust = await db.queryOne<{ id: number; full_name: string }>(
      'SELECT id, full_name FROM customers WHERE id = $1 AND is_deleted = 0',
      [customerId]
    );
    if (!cust) {
      res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
      return;
    }
    custName = cust.full_name;
  }

  if (odcId) {
    const odc = await db.queryOne('SELECT id FROM fiber_odcs WHERE id = $1', [odcId]);
    if (!odc) {
      res.status(404).json({ error: 'ODC tidak ditemukan' });
      return;
    }
  }
  if (odpId) {
    const odp = await db.queryOne('SELECT id FROM fiber_odps WHERE id = $1', [odpId]);
    if (!odp) {
      res.status(404).json({ error: 'ODP tidak ditemukan' });
      return;
    }
  }

  await db.run(
    `UPDATE genieacs_devices SET
      customer_id = $1,
      device_tag = $2,
      location_note = $3,
      odc_id = $4,
      odp_id = $5,
      odp_port = $6,
      updated_at = CURRENT_TIMESTAMP
     WHERE id = $7`,
    [customerId, deviceTag, locationNote, odcId, odpId, odpPort, id]
  );

  // Optionally sync ONT serial / ODP technical fields on customer (NEVER touches billing/package/name)
  if (b.syncToCustomer && customerId) {
    await db.run(
      `UPDATE customers SET
        ont_serial = CASE WHEN $1 != '' THEN $1 ELSE ont_serial END,
        odp_id = COALESCE($2, odp_id),
        ont_port = CASE WHEN $3 != '' THEN $3 ELSE ont_port END,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 AND is_deleted = 0`,
      [dev.serial_number || '', odpId, odpPort, customerId]
    );
  }

  let tagSyncNote = '';
  if (b.syncTagToGenieAcs && deviceTag) {
    const cfg = await getGenieAcsConfigRow();
    if (cfg.enabled && cfg.nbi_url) {
      const tagRes = await callGenieAcsNbi(
        cfg,
        `/devices/${encodeURIComponent(dev.device_id)}/tags/${encodeURIComponent(deviceTag)}`,
        { method: 'POST' }
      );
      tagSyncNote = tagRes.ok ? ' + tag dikirim ke GenieACS' : ` (gagal kirim tag ke GenieACS: ${tagRes.error})`;
    }
  }

  const actor = req.auth?.username || 'admin';
  await recordGenieActivity({
    deviceId: dev.device_id,
    customerId,
    actionType: 'tag_link',
    summary: `Pemetaan ONT diperbarui${custName ? ` (${custName})` : ''}${deviceTag ? ` · Tag: ${deviceTag}` : ''}${tagSyncNote}`,
    details: { customerId, deviceTag, locationNote, odcId, odpId, odpPort },
    status: 'success',
    actorUsername: actor,
  });
  await writeAuditLog(req, 'UPDATE_GENIEACS_MAPPING', 'genieacs_device', id, `Update mapping ONT ${dev.device_id}`);
  res.json({ ok: true, message: `Pemetaan pelanggan, ODP, & tag ONT berhasil disimpan${tagSyncNote}.` });
});

router.post('/billing/genieacs/devices/:id/wifi', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const dev = await db.queryOne<{ id: number; device_id: string; customer_id: number | null }>(
    'SELECT id, device_id, customer_id FROM genieacs_devices WHERE id = $1',
    [id]
  );
  if (!dev) {
    res.status(404).json({ error: 'Perangkat ONT tidak ditemukan' });
    return;
  }
  const result = await changeGenieAcsWifiCredentials({
    genieacsDeviceId: dev.device_id,
    customerId: dev.customer_id,
    ssid: String(req.body?.ssid || ''),
    wifiPassword: req.body?.wifiPassword ? String(req.body.wifiPassword) : undefined,
    interfaceIndex: req.body?.interfaceIndex ? Number(req.body.interfaceIndex) : 1,
    securityMode: req.body?.securityMode ? String(req.body.securityMode) : undefined,
    requestedBy: `admin:${req.auth?.username || 'admin'}`,
  });
  await writeAuditLog(
    req,
    'UPDATE_ONT_WIFI_ADMIN',
    'genieacs_device',
    id,
    `Ubah SSID WLAN-${req.body?.interfaceIndex || 1} ONT ${dev.device_id} -> ${req.body?.ssid}`
  );
  res.status(result.ok ? 200 : 400).json(result.ok ? result : { ...result, error: result.message });
});

router.post('/billing/genieacs/devices/:id/reboot', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const dev = await db.queryOne<{ id: number; device_id: string; customer_id: number | null }>(
    'SELECT id, device_id, customer_id FROM genieacs_devices WHERE id = $1',
    [id]
  );
  if (!dev) {
    res.status(404).json({ error: 'Perangkat ONT tidak ditemukan' });
    return;
  }
  const result = await rebootGenieAcsDevice({
    genieacsDeviceId: dev.device_id,
    customerId: dev.customer_id,
    actorUsername: req.auth?.username || 'admin',
    force: Boolean(req.body?.force),
  });
  await writeAuditLog(req, 'REBOOT_GENIEACS_ONT', 'genieacs_device', id, `Reboot ONT ${dev.device_id}: ${result.status}`);
  res.status(result.ok ? 200 : 400).json(result.ok ? result : { ...result, error: result.message });
});

router.post('/billing/genieacs/devices/:id/refresh', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const dev = await db.queryOne<{ id: number; device_id: string; customer_id: number | null }>(
    'SELECT id, device_id, customer_id FROM genieacs_devices WHERE id = $1',
    [id]
  );
  if (!dev) {
    res.status(404).json({ error: 'Perangkat ONT tidak ditemukan' });
    return;
  }
  const result = await refreshGenieAcsDeviceParameters({
    genieacsDeviceId: dev.device_id,
    customerId: dev.customer_id,
    objectName: req.body?.objectName ? String(req.body.objectName) : undefined,
    actorUsername: req.auth?.username || 'admin',
  });
  await writeAuditLog(req, 'REFRESH_GENIEACS_ONT', 'genieacs_device', id, `Refresh parameter ONT ${dev.device_id}`);
  res.status(result.ok ? 200 : 400).json(result.ok ? result : { ...result, error: result.message });
});

router.post('/billing/genieacs/devices/:id/parameters', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const dev = await db.queryOne<{ id: number; device_id: string; customer_id: number | null }>(
    'SELECT id, device_id, customer_id FROM genieacs_devices WHERE id = $1',
    [id]
  );
  if (!dev) {
    res.status(404).json({ error: 'Perangkat ONT tidak ditemukan' });
    return;
  }
  const parameters = Array.isArray(req.body?.parameters) ? req.body.parameters : [];
  const result = await setGenieAcsDeviceParameters({
    genieacsDeviceId: dev.device_id,
    customerId: dev.customer_id,
    parameters,
    actorUsername: req.auth?.username || 'admin',
  });
  await writeAuditLog(
    req,
    'SET_GENIEACS_PARAMS',
    'genieacs_device',
    id,
    `Set ${parameters.length} parameter TR-069 ONT ${dev.device_id}`
  );
  res.status(result.ok ? 200 : 400).json(result.ok ? result : { ...result, error: result.message });
});

router.get('/billing/genieacs/activity-logs', requirePermission('customers:read'), async (req, res) => {
  const actionType = String(req.query.actionType || 'all');
  const deviceId = String(req.query.deviceId || '').trim();
  const search = String(req.query.search || '').trim();
  const limit = Math.min(250, Math.max(20, Number(req.query.limit || 100)));

  const where: string[] = [];
  const params: unknown[] = [];

  if (actionType && actionType !== 'all') {
    params.push(actionType);
    where.push(`a.action_type = $${params.length}`);
  }
  if (deviceId) {
    params.push(deviceId);
    where.push(`a.genieacs_device_id = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(a.genieacs_device_id ILIKE $${idx} OR a.summary ILIKE $${idx} OR a.actor_username ILIKE $${idx} OR COALESCE(c.full_name, '') ILIKE $${idx})`
    );
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  params.push(limit);

  const rows = await db.query(
    `SELECT a.*, c.customer_code, c.full_name as customer_name
     FROM genieacs_activity_logs a
     LEFT JOIN customers c ON c.id = a.customer_id
     ${whereSql}
     ORDER BY a.id DESC
     LIMIT $${params.length}`,
    params
  );
  res.json(rows);
});

router.get('/billing/genieacs/wifi-logs', requirePermission('customers:read'), async (_req, res) => {
  const rows = await db.query(
    `SELECT l.*, c.customer_code, c.full_name as customer_name
     FROM genieacs_wifi_logs l
     LEFT JOIN customers c ON c.id = l.customer_id
     ORDER BY l.id DESC LIMIT 100`
  );
  res.json(rows);
});

export default router;
