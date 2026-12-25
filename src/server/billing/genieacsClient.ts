import { db } from '../db/index.ts';
import { decryptSecret, validateExporterUrl } from '../crypto.ts';

export interface GenieAcsConfigRow {
  id: number;
  enabled: number | boolean;
  acs_url: string;
  nbi_url: string;
  connection_request_url: string;
  username: string;
  encrypted_password: string;
  encrypted_api_token: string;
  auth_method: 'none' | 'basic' | 'bearer';
  connection_req_username: string;
  encrypted_connection_req_password: string;
  auto_sync_enabled: number | boolean;
  sync_interval_minutes: number;
  sync_batch_limit: number;
  sync_schedule: string;
  timeout_ms: number;
  max_retries: number;
  param_ssid: string;
  param_wifi_password: string;
  param_pppoe_username: string;
  last_test_at: string | null;
  last_test_status: string;
  last_test_http_status: number | null;
  last_test_message: string;
  last_sync_at: string | null;
  last_sync_duration_ms: number;
  last_sync_updated_count: number;
  last_sync_new_count: number;
  last_sync_failed_count: number;
  last_sync_not_found_count: number;
  last_error: string;
  rx_warn_threshold_dbm: number;
  rx_critical_threshold_dbm: number;
  rx_stale_minutes: number;
}

export interface WifiInterfaceSummary {
  interfaceIndex: number;
  model: 'tr069' | 'tr181';
  ssid: string;
  enabled: boolean | null;
  channel: string;
  band: string;
  standard: string;
  securityMode: string;
  connectedClientsCount: number | null;
  clients: Array<{ mac: string; ip: string; hostName: string; rssi: string }>;
  ssidPath: string;
  passwordPath: string;
  securityPath: string;
  supportedSecurityModes: string[];
}

export interface DeviceSummaryPayload {
  deviceId: string;
  manufacturer: string;
  modelName: string;
  serial: string;
  oui: string;
  productClass: string;
  hwVer: string;
  swVer: string;
  fwVer: string;
  ipAddr: string;
  macAddr: string;
  pppoeUser: string;
  wanStatus: string;
  wifiSsid: string;
  rxPowerRaw: string;
  rxPowerDbm: number | null;
  rxPowerPath?: string;
  txPowerDbm: number | null;
  txPowerPath?: string;
  lastInform: string;
  treeRoot: 'InternetGatewayDevice' | 'Device';
  wifiInterfaces: WifiInterfaceSummary[];
  wanInterfaces: Array<{
    name: string;
    type: string;
    status: string;
    ip: string;
    mac: string;
    username: string;
  }>;
  lanHosts: Array<{
    hostName: string;
    ip: string;
    mac: string;
    active: boolean;
    interfaceType: string;
  }>;
  supportedParams: {
    pppoe: boolean;
    rxPower: boolean;
    txPower: boolean;
    wifi: boolean;
    wifiClients: boolean;
    wanIp: boolean;
  };
}

let genieSyncInProgress = false;

export async function getGenieAcsConfigRow(): Promise<GenieAcsConfigRow> {
  const row = await db.queryOne<GenieAcsConfigRow>('SELECT * FROM genieacs_config WHERE id = 1');
  if (row) {
    const inferredMethod: 'none' | 'basic' | 'bearer' =
      row.auth_method === 'basic' || row.auth_method === 'bearer' || row.auth_method === 'none'
        ? row.auth_method
        : row.encrypted_api_token
          ? 'bearer'
          : row.username
            ? 'basic'
            : 'none';
    return {
      ...row,
      auth_method: inferredMethod,
      rx_warn_threshold_dbm: Number(row.rx_warn_threshold_dbm ?? -25.0),
      rx_critical_threshold_dbm: Number(row.rx_critical_threshold_dbm ?? -28.0),
      rx_stale_minutes: Math.max(5, Number(row.rx_stale_minutes ?? 60)),
    };
  }
  return {
    id: 1,
    enabled: 0,
    acs_url: '',
    nbi_url: '',
    connection_request_url: '',
    username: '',
    encrypted_password: '',
    encrypted_api_token: '',
    auth_method: 'none',
    connection_req_username: '',
    encrypted_connection_req_password: '',
    auto_sync_enabled: 0,
    sync_interval_minutes: 30,
    sync_batch_limit: 0,
    sync_schedule: '',
    timeout_ms: 10000,
    max_retries: 2,
    param_ssid: 'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID',
    param_wifi_password: 'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.KeyPassphrase',
    param_pppoe_username: 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Username',
    last_test_at: null,
    last_test_status: 'untested',
    last_test_http_status: null,
    last_test_message: '',
    last_sync_at: null,
    last_sync_duration_ms: 0,
    last_sync_updated_count: 0,
    last_sync_new_count: 0,
    last_sync_failed_count: 0,
    last_sync_not_found_count: 0,
    last_error: '',
    rx_warn_threshold_dbm: -25.0,
    rx_critical_threshold_dbm: -28.0,
    rx_stale_minutes: 60,
  };
}

export function isSensitiveParamName(paramPath: string): boolean {
  return /(password|passphrase|psk|secret|token|pin|keymaterial)/i.test(paramPath);
}

export async function recordGenieActivity(params: {
  deviceId?: string;
  customerId?: number | null;
  actionType: 'wifi_change' | 'reboot' | 'tag_link' | 'config_set' | 'refresh_params' | 'sync' | 'test_connection';
  summary: string;
  details?: Record<string, unknown>;
  status: 'success' | 'pending' | 'failed';
  httpStatus?: number | null;
  errorMessage?: string;
  actorUsername: string;
}): Promise<void> {
  const safeDetails: Record<string, unknown> = {};
  if (params.details) {
    for (const [k, v] of Object.entries(params.details)) {
      if (isSensitiveParamName(k)) {
        safeDetails[k] = '***';
      } else {
        safeDetails[k] = v;
      }
    }
  }
  await db.run(
    `INSERT INTO genieacs_activity_logs
      (genieacs_device_id, customer_id, action_type, summary, details_json, status, http_status, error_message, actor_username)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      params.deviceId || '',
      params.customerId ?? null,
      params.actionType,
      params.summary.slice(0, 300),
      JSON.stringify(safeDetails),
      params.status,
      params.httpStatus ?? null,
      (params.errorMessage || '').slice(0, 400),
      params.actorUsername || 'system',
    ]
  );
}

function resolveTr069Node(doc: Record<string, unknown>, dottedPath: string): unknown {
  if (!dottedPath || !doc) return undefined;
  const segments = dottedPath.split('.');
  let cur: unknown = doc;
  for (const seg of segments) {
    if (cur && typeof cur === 'object' && seg in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

function resolveTr069Path(doc: Record<string, unknown>, dottedPath: string): string {
  const cur = resolveTr069Node(doc, dottedPath);
  if (cur && typeof cur === 'object' && '_value' in (cur as Record<string, unknown>)) {
    const val = (cur as { _value?: unknown })._value;
    return val === undefined || val === null ? '' : String(val);
  }
  if (typeof cur === 'string' || typeof cur === 'number' || typeof cur === 'boolean') {
    return String(cur);
  }
  return '';
}

function firstTr069Value(doc: Record<string, unknown>, paths: string[]): { value: string; matchedPath: string } {
  for (const p of paths) {
    if (!p) continue;
    const v = resolveTr069Path(doc, p).trim();
    if (v) return { value: v, matchedPath: p };
  }
  return { value: '', matchedPath: '' };
}

export function parseOpticalPowerDbm(rawValue: string): number | null {
  if (!rawValue) return null;
  const trimmed = String(rawValue).trim();
  if (!trimmed || /^(n\/a|na|null|undefined|los|offline|disabled|unknown|-+|--)$/i.test(trimmed)) {
    return null;
  }

  // Handle explicit linear units first (e.g. "12.5 uW", "0.012 mW")
  const unitMatch = trimmed.match(/([-+]?\d+(?:[.,]\d+)?)\s*(µw|uw|mw|dbm|db)\b/i);
  let numStr = '';
  let explicitUnit = '';
  if (unitMatch) {
    numStr = unitMatch[1];
    explicitUnit = unitMatch[2].toLowerCase();
  } else {
    const anyNum = trimmed.match(/([-+]?\d+(?:[.,]\d+)?)/);
    if (!anyNum) return null;
    // Reject strings that look like dates/MACs/IPs/ratios when no optical unit is present
    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}/.test(trimmed) || trimmed.includes(':') || trimmed.includes('/')) {
      return null;
    }
    numStr = anyNum[1];
  }

  // Support Indonesian comma decimal separator (e.g. "-21,45 dBm")
  const normalizedNumStr =
    numStr.includes(',') && !numStr.includes('.') ? numStr.replace(',', '.') : numStr.replace(/,/g, '');
  const num = Number(normalizedNumStr);
  if (!Number.isFinite(num)) return null;

  if (explicitUnit === 'uw' || explicitUnit === 'µw') {
    if (num <= 0) return null;
    const dbm = 10 * Math.log10(num / 1000);
    return Number.isFinite(dbm) && dbm >= -45 && dbm <= 10 ? Number(dbm.toFixed(2)) : null;
  }
  if (explicitUnit === 'mw') {
    if (num <= 0) return null;
    const dbm = 10 * Math.log10(num);
    return Number.isFinite(dbm) && dbm >= -45 && dbm <= 10 ? Number(dbm.toFixed(2)) : null;
  }

  // Ignore common sentinel/placeholder values (0, -99, -999, -9999, -32768, -65535, 65535, int32 max)
  if (
    num === 0 ||
    num === -99 ||
    num === -999 ||
    num === -9999 ||
    num === -32768 ||
    num === -65535 ||
    num === 65535 ||
    num === -40000 ||
    num < -45000 ||
    num >= 2000000000
  ) {
    return null;
  }

  // Already in realistic dBm range [-45, +10]
  if (num >= -45 && num <= 10) {
    return Number(num.toFixed(2));
  }
  // Common 0.1 dBm scale (e.g. -214 -> -21.4 dBm)
  if (num < -45 && num >= -450) {
    const dbm = num / 10;
    return dbm >= -45 && dbm <= 10 ? Number(dbm.toFixed(2)) : null;
  }
  // Common ZTE/Huawei/FiberHome 0.01 dBm scale (e.g. -2145 -> -21.45 dBm)
  if (num < -450 && num >= -4500) {
    const dbm = num / 100;
    return dbm >= -45 && dbm <= 10 ? Number(dbm.toFixed(2)) : null;
  }
  // TR-181 OpticalSignalLevel & Nokia/ALU/ZTE/FiberHome 0.001 dBm (millidBm) scale (e.g. -21450 -> -21.45 dBm)
  if (num < -4500 && num >= -45000) {
    const dbm = num / 1000;
    return dbm >= -45 && dbm <= 10 ? Number(dbm.toFixed(2)) : null;
  }
  // TR-098 / vendor 0.1 uW linear optical power (e.g. 716 -> 0.0716 mW -> -11.45 dBm)
  if (num > 10 && num <= 100000) {
    const mw = num * 0.0001;
    const dbm = 10 * Math.log10(mw);
    if (Number.isFinite(dbm) && dbm >= -45 && dbm <= 10) {
      return Number(dbm.toFixed(2));
    }
  }
  return null;
}

const OPTICAL_SCAN_SKIP_KEYS = new Set([
  'LANDevice',
  'WLANConfiguration',
  'WiFi',
  'Hosts',
  'AssociatedDevice',
  'Ethernet',
  'USB',
  'DHCP',
  'DHCPv4',
  'DHCPv6',
  'DNS',
  'Routing',
  'Firewall',
  'NAT',
  'Services',
  'Time',
  'UserInterface',
  'ManagementServer',
  'Layer3Forwarding',
  'Capabilities',
  'CaptivePortal',
  'Neighbors',
  'Neighbor',
  'X_HW_Neighbor',
  'DownloadDiagnostics',
  'UploadDiagnostics',
  'IPPingDiagnostics',
  'TraceRouteDiagnostics',
]);

function readGenieLeafValue(node: unknown): string {
  if (node && typeof node === 'object' && '_value' in (node as Record<string, unknown>)) {
    const v = (node as { _value?: unknown })._value;
    return v === undefined || v === null ? '' : String(v).trim();
  }
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    return String(node).trim();
  }
  return '';
}

function isMatchingOpticalKey(key: string, fullPath: string, kind: 'rx' | 'tx', inVirtualParams: boolean): boolean {
  const k = key.toLowerCase();
  const p = fullPath.toLowerCase();
  if (/rssi|wifi|wlan|radio|signalstrength|noise|snr|temp|temperature|volt|bias|current|min|max|high|low|thresh|alarm|warn/.test(k)) {
    return false;
  }
  if (!inVirtualParams && /(wifi|wlan|associated|neighbor|host|ethernet|rssi)/.test(p)) {
    return false;
  }

  if (kind === 'rx') {
    if (/(txpower|tx_power|txoptical|transmit)/.test(k)) return false;
    if (
      /^(rxpower|rx_power|rxopticalpower|rx_optical_power|opticalrxpower|optical_rx_power|opticalsignallevel|optical_signal_level|ponrxpower|pon_rx_power|rxdbm|rx_dbm|redaman|receivepower|receive_power|inputpower|input_power|gponrxpower|eponrxpower|xponrxpower|rxlevel|rx_level)$/.test(
        k
      )
    ) {
      return true;
    }
    if (inVirtualParams && /(redaman|rx.*power|power.*rx|rx.*opti|opti.*rx|rx.*dbm|pon.*rx)/.test(k)) {
      return true;
    }
    return false;
  }

  if (/(rxpower|rx_power|rxoptical|receive)/.test(k)) return false;
  if (
    /^(txpower|tx_power|txopticalpower|tx_optical_power|opticaltxpower|optical_tx_power|pontxpower|pon_tx_power|txdbm|tx_dbm|transmitpower|transmit_power|outputpower|output_power|gpontxpower|epontxpower|xpontxpower|txlevel|tx_level)$/.test(
      k
    )
  ) {
    return true;
  }
  if (inVirtualParams && /(tx.*power|power.*tx|tx.*opti|opti.*tx|tx.*dbm|pon.*tx)/.test(k)) {
    return true;
  }
  return false;
}

function scanOpticalPowerRecursive(
  node: unknown,
  prefix: string,
  kind: 'rx' | 'tx',
  inVirtualParams: boolean,
  depth = 0
): { value: string; dbm: number; matchedPath: string } | null {
  if (!node || typeof node !== 'object' || depth > 8) return null;
  const obj = node as Record<string, unknown>;
  for (const [k, v] of Object.entries(obj)) {
    if (!k || k.startsWith('_')) continue;
    if (!inVirtualParams && OPTICAL_SCAN_SKIP_KEYS.has(k)) continue;
    const nextPath = prefix ? `${prefix}.${k}` : k;
    if (!v || typeof v !== 'object') {
      if (isMatchingOpticalKey(k, nextPath, kind, inVirtualParams)) {
        const str = readGenieLeafValue(v);
        const dbm = parseOpticalPowerDbm(str);
        if (dbm !== null && (kind === 'tx' || dbm <= 5)) {
          return { value: str, dbm, matchedPath: nextPath };
        }
      }
      continue;
    }
    const vObj = v as Record<string, unknown>;
    if ('_value' in vObj) {
      if (isMatchingOpticalKey(k, nextPath, kind, inVirtualParams)) {
        const str = readGenieLeafValue(vObj);
        const dbm = parseOpticalPowerDbm(str);
        if (dbm !== null && (kind === 'tx' || dbm <= 5)) {
          return { value: str, dbm, matchedPath: nextPath };
        }
      }
    } else {
      const found = scanOpticalPowerRecursive(vObj, nextPath, kind, inVirtualParams, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function findOpticalPowerInDoc(
  doc: Record<string, unknown>,
  kind: 'rx' | 'tx',
  explicitPaths: string[]
): { value: string; dbm: number | null; matchedPath: string } {
  let firstRaw: { value: string; matchedPath: string } | null = null;

  // 1. Check explicit known paths (VirtualParameters + TR-069/TR-181 vendor paths)
  for (const p of explicitPaths) {
    if (!p) continue;
    const raw = resolveTr069Path(doc, p).trim();
    if (!raw) continue;
    const dbm = parseOpticalPowerDbm(raw);
    if (dbm !== null && (kind === 'tx' || dbm <= 5)) {
      return { value: raw, dbm, matchedPath: p };
    }
    if (!firstRaw && !/^(0|n\/a|na|null|undefined|-+|--|-99|-999|-9999)$/i.test(raw)) {
      firstRaw = { value: raw, matchedPath: p };
    }
  }

  // 2. Fallback: smart scan inside VirtualParameters first (most common in GenieACS)
  if (doc.VirtualParameters && typeof doc.VirtualParameters === 'object') {
    const vpFound = scanOpticalPowerRecursive(doc.VirtualParameters, 'VirtualParameters', kind, true, 0);
    if (vpFound) return vpFound;
  }

  // 3. Fallback: smart scan inside InternetGatewayDevice / Device tree
  for (const root of ['InternetGatewayDevice', 'Device']) {
    const rootNode = doc[root];
    if (rootNode && typeof rootNode === 'object') {
      const found = scanOpticalPowerRecursive(rootNode, root, kind, false, 0);
      if (found) return found;
    }
  }

  return firstRaw ? { value: firstRaw.value, dbm: null, matchedPath: firstRaw.matchedPath } : { value: '', dbm: null, matchedPath: '' };
}

export function evaluateRxQuality(
  rxDbm: number | null,
  rxUpdatedAt: string | null,
  cfg: Pick<GenieAcsConfigRow, 'rx_warn_threshold_dbm' | 'rx_critical_threshold_dbm' | 'rx_stale_minutes'>
): { quality: 'good' | 'warn' | 'critical' | 'unknown'; stale: boolean } {
  const staleMs = Math.max(5, Number(cfg.rx_stale_minutes || 60)) * 60000;
  const updatedMs = rxUpdatedAt ? Date.parse(rxUpdatedAt) : NaN;
  const stale = Number.isFinite(updatedMs) ? Date.now() - updatedMs > staleMs : false;

  if (rxDbm === null || !Number.isFinite(rxDbm)) {
    return { quality: 'unknown', stale };
  }
  const crit = Number(cfg.rx_critical_threshold_dbm ?? -28);
  const warn = Number(cfg.rx_warn_threshold_dbm ?? -25);
  if (rxDbm <= crit) return { quality: 'critical', stale };
  if (rxDbm <= warn) return { quality: 'warn', stale };
  return { quality: 'good', stale };
}

function buildTroubleshootingHint(status: number, message: string): string {
  if (status === 401 || status === 403) {
    return 'Periksa metode autentikasi, username, password, atau Bearer token GenieACS NBI.';
  }
  if (status === 404) {
    return 'Endpoint NBI tidak ditemukan. Pastikan URL mengarah ke service GenieACS NBI (biasanya port 7557, bukan UI port 3000 atau CWMP 7547).';
  }
  if (/ECONNREFUSED/i.test(message)) {
    return 'Koneksi ditolak oleh host target. Pastikan service genieacs-nbi berjalan dan port 7557 terbuka di firewall.';
  }
  if (/Timeout|AbortError|ETIMEDOUT/i.test(message)) {
    return 'Permintaan timeout. Periksa routing jaringan/VPN ke server GenieACS atau naikkan nilai Timeout.';
  }
  if (/ENOTFOUND|EAI_AGAIN/i.test(message)) {
    return 'Hostname GenieACS tidak dapat di-resolve oleh DNS server ini.';
  }
  return '';
}

export async function callGenieAcsNbi(
  cfg: GenieAcsConfigRow,
  endpointPath: string,
  options: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown } = {}
): Promise<{ ok: boolean; status: number; data?: unknown; error?: string; latencyMs: number }> {
  const baseRaw = cfg.nbi_url?.trim() || cfg.acs_url?.trim() || '';
  if (!baseRaw) {
    return { ok: false, status: 0, error: 'URL NBI GenieACS belum dikonfigurasi', latencyMs: 0 };
  }
  const parsedBase = validateExporterUrl(baseRaw);
  if (!parsedBase) {
    return {
      ok: false,
      status: 0,
      error: 'URL NBI GenieACS tidak valid atau diblokir kebijakan keamanan',
      latencyMs: 0,
    };
  }

  const targetUrl = new URL(
    endpointPath.replace(/^\/+/, ''),
    parsedBase.toString().endsWith('/') ? parsedBase.toString() : `${parsedBase.toString()}/`
  );

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const token = cfg.encrypted_api_token ? decryptSecret(cfg.encrypted_api_token) : '';
  const password = cfg.encrypted_password ? decryptSecret(cfg.encrypted_password) : '';

  if (cfg.auth_method === 'bearer' && token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (cfg.auth_method === 'basic' && cfg.username) {
    headers.Authorization = `Basic ${Buffer.from(`${cfg.username}:${password}`).toString('base64')}`;
  } else if (cfg.auth_method !== 'none') {
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    } else if (cfg.username) {
      headers.Authorization = `Basic ${Buffer.from(`${cfg.username}:${password}`).toString('base64')}`;
    }
  }

  const timeoutMs = Math.min(60000, Math.max(2000, Number(cfg.timeout_ms || 10000)));
  const maxRetries = Math.min(5, Math.max(0, Number(cfg.max_retries ?? 1)));

  let lastErr = '';
  let lastStatus = 0;
  const startedAt = Date.now();

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const resp = await fetch(targetUrl.toString(), {
        method: options.method || 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await resp.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      if (!resp.ok) {
        const hint = buildTroubleshootingHint(resp.status, '');
        return {
          ok: false,
          status: resp.status,
          error: `GenieACS NBI HTTP ${resp.status}${typeof parsed === 'string' && parsed ? `: ${parsed.slice(0, 120)}` : ''}${hint ? `. ${hint}` : ''}`,
          latencyMs: Date.now() - startedAt,
        };
      }
      return { ok: true, status: resp.status, data: parsed, latencyMs: Date.now() - startedAt };
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Gagal menghubungi GenieACS NBI';
      const causeCode = (err as { cause?: { code?: string } })?.cause?.code || '';
      const combined = causeCode ? `${rawMsg} (${causeCode})` : rawMsg;
      const hint = buildTroubleshootingHint(0, combined);
      lastErr = `${combined}${hint ? `. ${hint}` : ''}`;
      lastStatus = 0;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
  }

  return {
    ok: false,
    status: lastStatus,
    error: lastErr || 'Timeout menghubungi GenieACS',
    latencyMs: Date.now() - startedAt,
  };
}

export async function testGenieAcsConnection(): Promise<{
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  checkedAt: string;
  message: string;
  sampleCount?: number;
}> {
  const cfg = await getGenieAcsConfigRow();
  const checkedAt = new Date().toISOString();
  const res = await callGenieAcsNbi(cfg, '/devices/?limit=1&projection=_id');

  if (!res.ok) {
    const msg = res.error || 'Gagal terhubung ke GenieACS NBI';
    await db.run(
      `UPDATE genieacs_config SET
        last_error = $1,
        last_test_at = $2,
        last_test_status = 'failed',
        last_test_http_status = $3,
        last_test_message = $4,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`,
      [msg, checkedAt, res.status || null, msg]
    );
    return {
      ok: false,
      httpStatus: res.status,
      latencyMs: res.latencyMs,
      checkedAt,
      message: msg,
    };
  }

  const arr = Array.isArray(res.data) ? res.data : [];
  const msg = `Berhasil terhubung ke GenieACS NBI (HTTP ${res.status}, ${res.latencyMs} ms, ${arr.length} sampel perangkat).`;
  await db.run(
    `UPDATE genieacs_config SET
      last_error = '',
      last_test_at = $1,
      last_test_status = 'success',
      last_test_http_status = $2,
      last_test_message = $3,
      updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [checkedAt, res.status, msg]
  );

  return {
    ok: true,
    httpStatus: res.status,
    latencyMs: res.latencyMs,
    checkedAt,
    message: msg,
    sampleCount: arr.length,
  };
}

export function extractTelemetryFromGenieDoc(
  doc: Record<string, unknown>,
  cfg: GenieAcsConfigRow
): DeviceSummaryPayload {
  const deviceId = String(doc._id || '').trim();
  const devInfo = (doc._deviceId && typeof doc._deviceId === 'object' ? doc._deviceId : {}) as Record<string, unknown>;
  const treeRoot: 'InternetGatewayDevice' | 'Device' =
    doc.Device && !doc.InternetGatewayDevice ? 'Device' : 'InternetGatewayDevice';

  const serial =
    String(devInfo._SerialNumber || '') ||
    firstTr069Value(doc, [
      'InternetGatewayDevice.DeviceInfo.SerialNumber',
      'Device.DeviceInfo.SerialNumber',
    ]).value;
  const oui = String(devInfo._OUI || '') || firstTr069Value(doc, ['InternetGatewayDevice.DeviceInfo.ManufacturerOUI', 'Device.DeviceInfo.ManufacturerOUI']).value;
  const productClass =
    String(devInfo._ProductClass || '') ||
    firstTr069Value(doc, ['InternetGatewayDevice.DeviceInfo.ProductClass', 'Device.DeviceInfo.ProductClass']).value;
  const manufacturer =
    String(devInfo._Manufacturer || '') ||
    firstTr069Value(doc, ['InternetGatewayDevice.DeviceInfo.Manufacturer', 'Device.DeviceInfo.Manufacturer']).value;
  const modelName =
    firstTr069Value(doc, [
      'InternetGatewayDevice.DeviceInfo.ModelName',
      'Device.DeviceInfo.ModelName',
    ]).value || productClass;
  const hwVer = firstTr069Value(doc, [
    'InternetGatewayDevice.DeviceInfo.HardwareVersion',
    'Device.DeviceInfo.HardwareVersion',
  ]).value;
  const swVer = firstTr069Value(doc, [
    'InternetGatewayDevice.DeviceInfo.SoftwareVersion',
    'Device.DeviceInfo.SoftwareVersion',
  ]).value;
  const fwVer =
    firstTr069Value(doc, [
      'InternetGatewayDevice.DeviceInfo.X_HW_FirmwareVersion',
      'InternetGatewayDevice.DeviceInfo.ModemFirmwareVersion',
      'InternetGatewayDevice.DeviceInfo.SoftwareVersion',
      'Device.DeviceInfo.SoftwareVersion',
    ]).value || swVer;

  const ipRes = firstTr069Value(doc, [
    'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ExternalIPAddress',
    'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.2.ExternalIPAddress',
    'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ExternalIPAddress',
    'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.2.WANIPConnection.1.ExternalIPAddress',
    'Device.IP.Interface.1.IPv4Address.1.IPAddress',
    'Device.IP.Interface.2.IPv4Address.1.IPAddress',
  ]);
  const macAddr = firstTr069Value(doc, [
    'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.MACAddress',
    'InternetGatewayDevice.WANDevice.1.WANEthernetInterfaceConfig.MACAddress',
    'InternetGatewayDevice.LANDevice.1.LANEthernetInterfaceConfig.1.MACAddress',
    'Device.Ethernet.Interface.1.MACAddress',
  ]).value;
  const pppoeRes = firstTr069Value(doc, [
    cfg.param_pppoe_username,
    'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Username',
    'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.2.Username',
    'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.2.WANPPPConnection.1.Username',
    'Device.PPP.Interface.1.Username',
  ]);
  const wanStatus = firstTr069Value(doc, [
    'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ConnectionStatus',
    'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ConnectionStatus',
    'Device.PPP.Interface.1.Status',
  ]).value;

  const rxRes = findOpticalPowerInDoc(doc, 'rx', [
    // GenieACS VirtualParameters (most common in ISP deployments)
    'VirtualParameters.RXPower',
    'VirtualParameters.RxPower',
    'VirtualParameters.rxpower',
    'VirtualParameters.rx_power',
    'VirtualParameters.RX_Power',
    'VirtualParameters.OpticalRXPower',
    'VirtualParameters.OpticalRxPower',
    'VirtualParameters.PonRxPower',
    'VirtualParameters.redaman',
    'VirtualParameters.Redaman',
    // Huawei (GPON / EPON / XPON / Debug)
    'InternetGatewayDevice.WANDevice.1.X_HW_GponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_HW_GponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_HW_EponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_HW_EponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_HW_PonInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_HW_PonInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_HW_DEBUG.AMP.Optic.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_HW_Debug.AMP.Optic.RxPower',
    'InternetGatewayDevice.X_HW_DEBUG.AMP.Optic.RxPower',
    'InternetGatewayDevice.X_HW_Debug.AMP.Optic.RxPower',
    // ZTE (F609 / F660 / F670 / F680 / ZXH)
    'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.OpticalSignalLevel',
    'InternetGatewayDevice.WANDevice.1.X_ZTE_COM_WANPONInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE_COM_WANPONInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE_COM_WANPONInterfaceConfig.OpticalSignalLevel',
    'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_GponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_GponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_EponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_EponInterfaceConfig.RxPower',
    // FiberHome
    'InternetGatewayDevice.WANDevice.1.X_FH_GponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_FH_GponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_FH_EponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_FH_EponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_FH_PonInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_FH_PonInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_FIB_WANPONInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_FIB_WANPONInterfaceConfig.RXPower',
    'InternetGatewayDevice.X_FH_OpticalInfo.RxPower',
    'InternetGatewayDevice.X_FH_OpticalInfo.RXPower',
    // CT-COM / CMCC / CU (common on XPON/EPON/GPON ONTs)
    'InternetGatewayDevice.WANDevice.1.X_CT-COM_GponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_CT-COM_GponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_CT-COM_EponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_CT-COM_EponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_CMCC_GponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_CMCC_GponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_CMCC_EponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_CMCC_EponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_CU_GponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_CU_GponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_CU_EponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_CU_EponInterfaceConfig.RxPower',
    'InternetGatewayDevice.X_CT-COM_GponInterfaceConfig.RXPower',
    'InternetGatewayDevice.X_CT-COM_EponInterfaceConfig.RXPower',
    'InternetGatewayDevice.X_CMCC_GponInterfaceConfig.RXPower',
    // Nokia / Alcatel-Lucent
    'InternetGatewayDevice.X_ALU_OntOpticalInfo.RxPower',
    'InternetGatewayDevice.X_ALU_OntOpticalInfo.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_ALU_OntOpticalInfo.RxPower',
    // Generic / VSOL / Broadcom / BDCOM / TP-Link / TR-181
    'InternetGatewayDevice.WANDevice.1.WANPONInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.WANPONInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.WANPONInterfaceConfig.OpticalSignalLevel',
    'InternetGatewayDevice.WANDevice.1.WANPONInterfaceConfig.RxOpticalPower',
    'InternetGatewayDevice.WANDevice.1.X_GPONInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_GPONInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_EPONInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_EPONInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_PON_InterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_PON_InterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_VSOL_GponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_VSOL_GponInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_BROADCOM_COM_GPONInterfaceConfig.RxPower',
    'InternetGatewayDevice.WANDevice.1.X_BDCOM_GponInterfaceConfig.RXPower',
    'InternetGatewayDevice.WANDevice.1.X_TP_GPON_InterfaceConfig.RXPower',
    'Device.Optical.Interface.1.OpticalSignalLevel',
    'Device.Optical.Interface.1.RxPower',
    'Device.Optical.Interface.1.RXPower',
  ]);
  const txRes = findOpticalPowerInDoc(doc, 'tx', [
    'VirtualParameters.TXPower',
    'VirtualParameters.TxPower',
    'VirtualParameters.txpower',
    'VirtualParameters.tx_power',
    'InternetGatewayDevice.WANDevice.1.X_HW_GponInterfaceConfig.TXPower',
    'InternetGatewayDevice.WANDevice.1.X_HW_GponInterfaceConfig.TxPower',
    'InternetGatewayDevice.WANDevice.1.X_HW_EponInterfaceConfig.TXPower',
    'InternetGatewayDevice.WANDevice.1.X_HW_EponInterfaceConfig.TxPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.TXPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.TxPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE_COM_WANPONInterfaceConfig.TXPower',
    'InternetGatewayDevice.WANDevice.1.X_ZTE_COM_WANPONInterfaceConfig.TxPower',
    'InternetGatewayDevice.WANDevice.1.X_FH_GponInterfaceConfig.TXPower',
    'InternetGatewayDevice.WANDevice.1.X_FH_GponInterfaceConfig.TxPower',
    'InternetGatewayDevice.WANDevice.1.X_FH_EponInterfaceConfig.TXPower',
    'InternetGatewayDevice.WANDevice.1.X_FH_EponInterfaceConfig.TxPower',
    'InternetGatewayDevice.WANDevice.1.X_CT-COM_GponInterfaceConfig.TXPower',
    'InternetGatewayDevice.WANDevice.1.X_CT-COM_EponInterfaceConfig.TXPower',
    'InternetGatewayDevice.WANDevice.1.X_CMCC_GponInterfaceConfig.TXPower',
    'InternetGatewayDevice.WANDevice.1.X_CU_GponInterfaceConfig.TXPower',
    'InternetGatewayDevice.X_ALU_OntOpticalInfo.TxPower',
    'InternetGatewayDevice.X_ALU_OntOpticalInfo.TXPower',
    'InternetGatewayDevice.WANDevice.1.WANPONInterfaceConfig.TXPower',
    'InternetGatewayDevice.WANDevice.1.WANPONInterfaceConfig.TxPower',
    'Device.Optical.Interface.1.TxPower',
    'Device.Optical.Interface.1.TXPower',
  ]);

  const rxPowerDbm = rxRes.dbm;
  const txPowerDbm = txRes.dbm;
  const rxPowerRaw = rxPowerDbm !== null ? `${rxPowerDbm.toFixed(2)} dBm` : rxRes.value;

  // Multi-interface WiFi scanning (TR-069 WLANConfiguration.1..8 & TR-181 WiFi.SSID.1..8)
  const wifiInterfaces: WifiInterfaceSummary[] = [];
  for (let i = 1; i <= 8; i++) {
    const wlanPrefix = `InternetGatewayDevice.LANDevice.1.WLANConfiguration.${i}`;
    const wlanNode = resolveTr069Node(doc, wlanPrefix);
    if (wlanNode && typeof wlanNode === 'object') {
      const ssid = resolveTr069Path(doc, `${wlanPrefix}.SSID`).trim();
      const enableRaw = resolveTr069Path(doc, `${wlanPrefix}.Enable`).trim();
      const channel = resolveTr069Path(doc, `${wlanPrefix}.Channel`).trim();
      const standard = resolveTr069Path(doc, `${wlanPrefix}.Standard`).trim();
      const freqBand = resolveTr069Path(doc, `${wlanPrefix}.OperatingFrequencyBand`).trim();
      const beacon = resolveTr069Path(doc, `${wlanPrefix}.BeaconType`).trim();
      const wpaEnc = resolveTr069Path(doc, `${wlanPrefix}.WPAEncryptionModes`).trim();
      const ieeeEnc = resolveTr069Path(doc, `${wlanPrefix}.IEEE11iEncryptionModes`).trim();
      const totalAssocRaw = firstTr069Value(doc, [
        `${wlanPrefix}.TotalAssociations`,
        `${wlanPrefix}.X_HW_AssociatedDeviceNumberOfEntries`,
        `${wlanPrefix}.AssociatedDeviceNumberOfEntries`,
      ]).value;

      const clients: Array<{ mac: string; ip: string; hostName: string; rssi: string }> = [];
      const assocContainer = resolveTr069Node(doc, `${wlanPrefix}.AssociatedDevice`);
      if (assocContainer && typeof assocContainer === 'object') {
        for (const [key, val] of Object.entries(assocContainer as Record<string, unknown>)) {
          if (!/^\d+$/.test(key) || !val || typeof val !== 'object') continue;
          const baseP = `${wlanPrefix}.AssociatedDevice.${key}`;
          const cmac = resolveTr069Path(doc, `${baseP}.AssociatedDeviceMACAddress`);
          const cip = resolveTr069Path(doc, `${baseP}.AssociatedDeviceIPAddress`);
          const chost = resolveTr069Path(doc, `${baseP}.X_HW_HostName`) || resolveTr069Path(doc, `${baseP}.HostName`);
          const crssi = resolveTr069Path(doc, `${baseP}.X_HW_RSSI`) || resolveTr069Path(doc, `${baseP}.SignalStrength`);
          if (cmac || cip || chost) {
            clients.push({ mac: cmac, ip: cip, hostName: chost, rssi: crssi });
          }
        }
      }

      const clientsCount =
        totalAssocRaw !== '' && Number.isFinite(Number(totalAssocRaw))
          ? Number(totalAssocRaw)
          : clients.length > 0
            ? clients.length
            : null;

      const channelNum = Number(channel);
      const band =
        /5g/i.test(freqBand) || /ac|ax|a/i.test(standard) || (Number.isFinite(channelNum) && channelNum > 14) || i >= 5
          ? '5 GHz'
          : '2.4 GHz';

      const passwordPath =
        resolveTr069Node(doc, `${wlanPrefix}.KeyPassphrase`) !== undefined
          ? `${wlanPrefix}.KeyPassphrase`
          : resolveTr069Node(doc, `${wlanPrefix}.PreSharedKey.1.KeyPassphrase`) !== undefined
            ? `${wlanPrefix}.PreSharedKey.1.KeyPassphrase`
            : resolveTr069Node(doc, `${wlanPrefix}.PreSharedKey.1.PreSharedKey`) !== undefined
              ? `${wlanPrefix}.PreSharedKey.1.PreSharedKey`
              : `${wlanPrefix}.KeyPassphrase`;

      if (ssid || enableRaw || channel) {
        wifiInterfaces.push({
          interfaceIndex: i,
          model: 'tr069',
          ssid,
          enabled: enableRaw === '' ? null : enableRaw === '1' || enableRaw.toLowerCase() === 'true',
          channel,
          band,
          standard,
          securityMode: [beacon, ieeeEnc || wpaEnc].filter(Boolean).join(' / ') || 'Tidak tersedia',
          connectedClientsCount: clientsCount,
          clients,
          ssidPath: `${wlanPrefix}.SSID`,
          passwordPath,
          securityPath: `${wlanPrefix}.BeaconType`,
          supportedSecurityModes: ['WPAand11i', '11i', 'WPA', 'Basic'],
        });
      }
    } else {
      const tr181SsidPath = `Device.WiFi.SSID.${i}`;
      const tr181ApPath = `Device.WiFi.AccessPoint.${i}`;
      const tr181Node = resolveTr069Node(doc, tr181SsidPath);
      if (tr181Node && typeof tr181Node === 'object') {
        const ssid = resolveTr069Path(doc, `${tr181SsidPath}.SSID`).trim();
        const enableRaw = resolveTr069Path(doc, `${tr181SsidPath}.Enable`).trim();
        const secMode = resolveTr069Path(doc, `${tr181ApPath}.Security.ModeEnabled`).trim();
        const assocRaw = resolveTr069Path(doc, `${tr181ApPath}.AssociatedDeviceNumberOfEntries`).trim();
        const tr181Clients: Array<{ mac: string; ip: string; hostName: string; rssi: string }> = [];
        const tr181AssocNode = resolveTr069Node(doc, `${tr181ApPath}.AssociatedDevice`);
        if (tr181AssocNode && typeof tr181AssocNode === 'object') {
          for (const [key, val] of Object.entries(tr181AssocNode as Record<string, unknown>)) {
            if (!/^\d+$/.test(key) || !val || typeof val !== 'object') continue;
            const bp = `${tr181ApPath}.AssociatedDevice.${key}`;
            const cmac = resolveTr069Path(doc, `${bp}.MACAddress`);
            const cip = resolveTr069Path(doc, `${bp}.IPAddress`);
            const chost = resolveTr069Path(doc, `${bp}.HostName`);
            const crssi = resolveTr069Path(doc, `${bp}.SignalStrength`);
            if (cmac || cip || chost) {
              tr181Clients.push({ mac: cmac, ip: cip, hostName: chost, rssi: crssi });
            }
          }
        }
        const band = i >= 5 ? '5 GHz' : '2.4 GHz';
        if (ssid || enableRaw) {
          wifiInterfaces.push({
            interfaceIndex: i,
            model: 'tr181',
            ssid,
            enabled: enableRaw === '' ? null : enableRaw === '1' || enableRaw.toLowerCase() === 'true',
            channel: '',
            band,
            standard: '',
            securityMode: secMode || 'Tidak tersedia',
            connectedClientsCount:
              assocRaw !== '' && Number.isFinite(Number(assocRaw))
                ? Number(assocRaw)
                : tr181Clients.length > 0
                  ? tr181Clients.length
                  : null,
            clients: tr181Clients,
            ssidPath: `${tr181SsidPath}.SSID`,
            passwordPath: `${tr181ApPath}.Security.KeyPassphrase`,
            securityPath: `${tr181ApPath}.Security.ModeEnabled`,
            supportedSecurityModes: ['WPA2-Personal', 'WPA-WPA2-Personal', 'WPA3-Personal', 'None'],
          });
        }
      }
    }
  }

  // Fallback primary SSID if WLANConfiguration wasn't nested cleanly or uses custom param_ssid
  const primaryWifiSsid =
    wifiInterfaces.find((w) => w.ssid)?.ssid ||
    firstTr069Value(doc, [
      cfg.param_ssid,
      'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID',
      'Device.WiFi.SSID.1.SSID',
    ]).value;

  // Extract WAN interfaces summary
  const wanInterfaces: DeviceSummaryPayload['wanInterfaces'] = [];
  for (let wcd = 1; wcd <= 4; wcd++) {
    for (let conn = 1; conn <= 4; conn++) {
      const pppP = `InternetGatewayDevice.WANDevice.1.WANConnectionDevice.${wcd}.WANPPPConnection.${conn}`;
      if (resolveTr069Node(doc, pppP)) {
        const name = resolveTr069Path(doc, `${pppP}.Name`) || `WAN_PPP_${wcd}_${conn}`;
        const status = resolveTr069Path(doc, `${pppP}.ConnectionStatus`);
        const ip = resolveTr069Path(doc, `${pppP}.ExternalIPAddress`);
        const mac = resolveTr069Path(doc, `${pppP}.MACAddress`);
        const username = resolveTr069Path(doc, `${pppP}.Username`);
        if (name || status || ip || username) {
          wanInterfaces.push({ name, type: 'PPPoE', status, ip, mac, username });
        }
      }
      const ipP = `InternetGatewayDevice.WANDevice.1.WANConnectionDevice.${wcd}.WANIPConnection.${conn}`;
      if (resolveTr069Node(doc, ipP)) {
        const name = resolveTr069Path(doc, `${ipP}.Name`) || `WAN_IP_${wcd}_${conn}`;
        const status = resolveTr069Path(doc, `${ipP}.ConnectionStatus`);
        const ip = resolveTr069Path(doc, `${ipP}.ExternalIPAddress`);
        const mac = resolveTr069Path(doc, `${ipP}.MACAddress`);
        if (status || ip) {
          wanInterfaces.push({ name, type: 'IPoE / Bridge', status, ip, mac, username: '' });
        }
      }
    }
  }

  // Extract LAN hosts summary (TR-069 InternetGatewayDevice + TR-181 Device.Hosts fallback)
  const lanHosts: DeviceSummaryPayload['lanHosts'] = [];
  const hostsNode = resolveTr069Node(doc, 'InternetGatewayDevice.LANDevice.1.Hosts.Host');
  if (hostsNode && typeof hostsNode === 'object') {
    for (const [key, val] of Object.entries(hostsNode as Record<string, unknown>)) {
      if (!/^\d+$/.test(key) || !val || typeof val !== 'object') continue;
      const hp = `InternetGatewayDevice.LANDevice.1.Hosts.Host.${key}`;
      const ip = resolveTr069Path(doc, `${hp}.IPAddress`);
      const mac = resolveTr069Path(doc, `${hp}.MACAddress`);
      const hostName = resolveTr069Path(doc, `${hp}.HostName`);
      const activeRaw = resolveTr069Path(doc, `${hp}.Active`);
      const ifType = resolveTr069Path(doc, `${hp}.InterfaceType`);
      if (ip || mac || hostName) {
        lanHosts.push({
          hostName,
          ip,
          mac,
          active: activeRaw === '1' || activeRaw.toLowerCase() === 'true',
          interfaceType: ifType,
        });
      }
    }
  } else {
    const tr181HostsNode = resolveTr069Node(doc, 'Device.Hosts.Host');
    if (tr181HostsNode && typeof tr181HostsNode === 'object') {
      for (const [key, val] of Object.entries(tr181HostsNode as Record<string, unknown>)) {
        if (!/^\d+$/.test(key) || !val || typeof val !== 'object') continue;
        const hp = `Device.Hosts.Host.${key}`;
        const ip = resolveTr069Path(doc, `${hp}.IPAddress`);
        const mac = resolveTr069Path(doc, `${hp}.PhysAddress`);
        const hostName = resolveTr069Path(doc, `${hp}.HostName`);
        const activeRaw = resolveTr069Path(doc, `${hp}.Active`);
        const ifType = resolveTr069Path(doc, `${hp}.Layer1Interface`);
        if (ip || mac || hostName) {
          lanHosts.push({
            hostName,
            ip,
            mac,
            active: activeRaw === '1' || activeRaw.toLowerCase() === 'true',
            interfaceType: ifType,
          });
        }
      }
    }
  }

  return {
    deviceId,
    manufacturer,
    modelName,
    serial,
    oui,
    productClass,
    hwVer,
    swVer,
    fwVer,
    ipAddr: ipRes.value,
    macAddr,
    pppoeUser: pppoeRes.value,
    wanStatus,
    wifiSsid: primaryWifiSsid,
    rxPowerRaw,
    rxPowerDbm,
    rxPowerPath: rxRes.matchedPath,
    txPowerDbm,
    txPowerPath: txRes.matchedPath,
    lastInform: doc._lastInform ? String(doc._lastInform) : '',
    treeRoot,
    wifiInterfaces,
    wanInterfaces,
    lanHosts,
    supportedParams: {
      pppoe: Boolean(pppoeRes.value),
      rxPower: rxPowerDbm !== null || Boolean(rxRes.value),
      txPower: txPowerDbm !== null || Boolean(txRes.value),
      wifi: wifiInterfaces.length > 0 || Boolean(primaryWifiSsid),
      wifiClients: wifiInterfaces.some((w) => w.connectedClientsCount !== null || w.clients.length > 0),
      wanIp: Boolean(ipRes.value),
    },
  };
}

export interface GenieConnectedClient {
  id: string;
  hostName: string;
  ipAddress: string;
  macAddress: string;
  connectionType: string;
  ssid: string;
  rssi: string;
  active: boolean;
}

export function extractConnectedClientsFromGenieSummary(
  summaryOrJson: Partial<DeviceSummaryPayload> | string | null | undefined,
  fallbackClientsCount?: number | null
): { clients: GenieConnectedClient[]; totalCount: number; treeRoot: 'InternetGatewayDevice' | 'Device' } {
  let summary: Partial<DeviceSummaryPayload> | null = null;
  if (typeof summaryOrJson === 'string' && summaryOrJson.trim()) {
    try {
      summary = JSON.parse(summaryOrJson) as Partial<DeviceSummaryPayload>;
    } catch {
      summary = null;
    }
  } else if (summaryOrJson && typeof summaryOrJson === 'object') {
    summary = summaryOrJson;
  }

  const treeRoot: 'InternetGatewayDevice' | 'Device' =
    summary?.treeRoot === 'Device' ? 'Device' : 'InternetGatewayDevice';

  const byKey = new Map<string, GenieConnectedClient>();
  let wifiAssocSum = 0;
  let hasWifiAssoc = false;

  for (const iface of summary?.wifiInterfaces || []) {
    if (typeof iface.connectedClientsCount === 'number' && Number.isFinite(iface.connectedClientsCount)) {
      wifiAssocSum += iface.connectedClientsCount;
      hasWifiAssoc = true;
    }
    const connLabel = iface.band ? `WiFi ${iface.band}` : 'WiFi';
    for (const c of iface.clients || []) {
      const mac = String(c.mac || '').trim();
      const ip = String(c.ip || '').trim();
      const hostName = String(c.hostName || '').trim();
      if (!mac && !ip && !hostName) continue;
      const key = mac ? `mac:${mac.toUpperCase()}` : ip ? `ip:${ip}` : `host:${hostName}`;
      byKey.set(key, {
        id: key,
        hostName: hostName || 'Perangkat WiFi',
        ipAddress: ip,
        macAddress: mac.toUpperCase(),
        connectionType: connLabel,
        ssid: iface.ssid || '',
        rssi: String(c.rssi || '').trim(),
        active: true,
      });
    }
  }

  for (const h of summary?.lanHosts || []) {
    if (!h.active) continue;
    const mac = String(h.mac || '').trim();
    const ip = String(h.ip || '').trim();
    const hostName = String(h.hostName || '').trim();
    if (!mac && !ip && !hostName) continue;
    const key = mac ? `mac:${mac.toUpperCase()}` : ip ? `ip:${ip}` : `host:${hostName}`;
    const existing = byKey.get(key);
    const ifRaw = String(h.interfaceType || '').trim();
    const isWifiIf = /802\.11|wifi|wlan|wireless/i.test(ifRaw);
    if (existing) {
      if (hostName && existing.hostName === 'Perangkat WiFi') existing.hostName = hostName;
      if (ip && !existing.ipAddress) existing.ipAddress = ip;
      if (mac && !existing.macAddress) existing.macAddress = mac.toUpperCase();
    } else {
      byKey.set(key, {
        id: key,
        hostName: hostName || (isWifiIf ? 'Perangkat WiFi' : 'Perangkat LAN'),
        ipAddress: ip,
        macAddress: mac.toUpperCase(),
        connectionType: isWifiIf ? 'WiFi' : ifRaw || 'LAN / Kabel',
        ssid: '',
        rssi: '',
        active: true,
      });
    }
  }

  const clients = Array.from(byKey.values()).sort((a, b) => {
    const aWifi = a.connectionType.startsWith('WiFi') ? 0 : 1;
    const bWifi = b.connectionType.startsWith('WiFi') ? 0 : 1;
    if (aWifi !== bWifi) return aWifi - bWifi;
    return a.hostName.localeCompare(b.hostName);
  });

  const fallbackNum =
    typeof fallbackClientsCount === 'number' && Number.isFinite(fallbackClientsCount) ? fallbackClientsCount : 0;
  const totalCount = Math.max(clients.length, hasWifiAssoc ? wifiAssocSum : 0, fallbackNum);

  return { clients, totalCount, treeRoot };
}

function buildIssueEvaluation(params: {
  status: 'online' | 'offline' | 'unknown';
  rxDbm: number | null;
  lastRebootStatus?: string;
  cfg: GenieAcsConfigRow;
}): { hasIssue: number; issueSummary: string } {
  const issues: string[] = [];
  if (params.status === 'offline') {
    issues.push('Perangkat offline (>15 menit tanpa Inform)');
  }
  if (params.rxDbm !== null) {
    if (params.rxDbm <= Number(params.cfg.rx_critical_threshold_dbm ?? -28)) {
      issues.push(`Sinyal optik kritis (${params.rxDbm.toFixed(2)} dBm)`);
    } else if (params.rxDbm <= Number(params.cfg.rx_warn_threshold_dbm ?? -25)) {
      issues.push(`Sinyal optik lemah (${params.rxDbm.toFixed(2)} dBm)`);
    }
  }
  if (params.lastRebootStatus === 'failed') {
    issues.push('Perintah reboot terakhir gagal');
  }
  return {
    hasIssue: issues.length > 0 ? 1 : 0,
    issueSummary: issues.join('; '),
  };
}

export async function syncGenieAcsDevices(actor = 'system'): Promise<{
  ok: boolean;
  totalDevices: number;
  updatedCount: number;
  newCount: number;
  failedCount: number;
  notFoundCount: number;
  matchedCustomers: number;
  unmatchedDevices: number;
  durationMs: number;
  error?: string;
}> {
  if (genieSyncInProgress) {
    return {
      ok: false,
      totalDevices: 0,
      updatedCount: 0,
      newCount: 0,
      failedCount: 0,
      notFoundCount: 0,
      matchedCustomers: 0,
      unmatchedDevices: 0,
      durationMs: 0,
      error: 'Sinkronisasi GenieACS sedang berjalan. Tunggu hingga selesai.',
    };
  }
  genieSyncInProgress = true;
  const startedAt = Date.now();

  try {
    const cfg = await getGenieAcsConfigRow();
    const limit = Math.max(0, Number(cfg.sync_batch_limit || 0));
    const endpoint = limit > 0 ? `/devices/?limit=${limit}` : '/devices/';
    const res = await callGenieAcsNbi(cfg, endpoint);
    if (!res.ok) {
      const durationMs = Date.now() - startedAt;
      await db.run(
        `UPDATE genieacs_config SET last_error = $1, last_sync_duration_ms = $2, updated_at = CURRENT_TIMESTAMP WHERE id = 1`,
        [res.error || 'Sync gagal', durationMs]
      );
      await recordGenieActivity({
        actionType: 'sync',
        summary: 'Sinkronisasi perangkat GenieACS gagal',
        status: 'failed',
        httpStatus: res.status,
        errorMessage: res.error || 'Sync gagal',
        actorUsername: actor,
      });
      return {
        ok: false,
        totalDevices: 0,
        updatedCount: 0,
        newCount: 0,
        failedCount: 1,
        notFoundCount: 0,
        matchedCustomers: 0,
        unmatchedDevices: 0,
        durationMs,
        error: res.error,
      };
    }

    const rawList = Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : [];

    // Read-only lookup maps from existing customers (NEVER auto-create or overwrite customers!)
    const custRows = await db.query<{
      id: number;
      ont_serial: string;
      odp_id: number | null;
      ont_port: string;
    }>('SELECT id, COALESCE(ont_serial, \'\') as ont_serial, odp_id, COALESCE(ont_port, \'\') as ont_port FROM customers WHERE is_deleted = 0');
    const serialToCustomer = new Map<string, number>();
    const custInfoMap = new Map<number, { odp_id: number | null; ont_port: string }>();
    for (const c of custRows) {
      custInfoMap.set(c.id, { odp_id: c.odp_id, ont_port: c.ont_port });
      if (c.ont_serial.trim()) {
        serialToCustomer.set(c.ont_serial.trim().toLowerCase(), c.id);
      }
    }

    const svcRows = await db.query<{ customer_id: number; pppoe_username: string }>(
      `SELECT cs.customer_id, cs.pppoe_username
       FROM customer_services cs
       JOIN customers c ON c.id = cs.customer_id
       WHERE c.is_deleted = 0 AND cs.is_active = 1 AND cs.pppoe_username != ''`
    );
    const pppoeToCustomer = new Map<string, number>();
    for (const s of svcRows) {
      pppoeToCustomer.set(s.pppoe_username.trim().toLowerCase(), s.customer_id);
    }

    const existingAll = await db.query<{ id: number; device_id: string; customer_id: number | null; odp_id: number | null; odp_port: string; last_reboot_status: string }>(
      'SELECT id, device_id, customer_id, odp_id, COALESCE(odp_port, \'\') as odp_port, COALESCE(last_reboot_status, \'\') as last_reboot_status FROM genieacs_devices'
    );
    const existingById = new Map(existingAll.map((r) => [r.device_id, r]));
    const seenIds = new Set<string>();

    let updatedCount = 0;
    let newCount = 0;
    let failedCount = 0;
    let matchedCustomers = 0;
    let unmatchedDevices = 0;

    for (const doc of rawList) {
      try {
        const parsed = extractTelemetryFromGenieDoc(doc, cfg);
        if (!parsed.deviceId) {
          failedCount++;
          continue;
        }
        seenIds.add(parsed.deviceId);

        const lastInformMs = parsed.lastInform ? Date.parse(parsed.lastInform) : NaN;
        const status: 'online' | 'offline' | 'unknown' =
          Number.isFinite(lastInformMs) && Date.now() - lastInformMs <= 15 * 60000
            ? 'online'
            : Number.isFinite(lastInformMs)
              ? 'offline'
              : 'unknown';

        const existingDevice = existingById.get(parsed.deviceId);
        const matchedBySerial = parsed.serial ? serialToCustomer.get(parsed.serial.trim().toLowerCase()) ?? null : null;
        const matchedByPppoe = parsed.pppoeUser ? pppoeToCustomer.get(parsed.pppoeUser.trim().toLowerCase()) ?? null : null;
        const customerId = existingDevice?.customer_id ?? matchedBySerial ?? matchedByPppoe ?? null;

        if (customerId) matchedCustomers++;
        else unmatchedDevices++;

        const custExtra = customerId ? custInfoMap.get(customerId) : undefined;
        const resolvedOdpId = existingDevice?.odp_id ?? custExtra?.odp_id ?? null;
        const resolvedOdpPort = existingDevice?.odp_port || custExtra?.ont_port || '';

        const primaryWifi = parsed.wifiInterfaces[0];
        const totalWifiClients = parsed.wifiInterfaces.reduce<number | null>((acc, w) => {
          if (w.connectedClientsCount === null) return acc;
          return (acc ?? 0) + w.connectedClientsCount;
        }, null);

        const rxUpdatedAt = parsed.rxPowerDbm !== null || parsed.rxPowerRaw ? (parsed.lastInform || new Date().toISOString()) : null;
        const { hasIssue, issueSummary } = buildIssueEvaluation({
          status,
          rxDbm: parsed.rxPowerDbm,
          lastRebootStatus: existingDevice?.last_reboot_status,
          cfg,
        });

        const safeSummary = JSON.stringify(parsed);

        if (existingDevice) {
          await db.run(
            `UPDATE genieacs_devices SET
              customer_id = COALESCE(customer_id, $1),
              serial_number = $2,
              oui = $3,
              product_class = $4,
              manufacturer = $5,
              model_name = $6,
              hardware_version = $7,
              software_version = $8,
              firmware_version = $9,
              ip_address = $10,
              mac_address = $11,
              pppoe_username = $12,
              wan_status = $13,
              wifi_ssid = $14,
              wifi_security_mode = $15,
              wifi_channel = $16,
              wifi_band = $17,
              wifi_enabled = $18,
              wifi_clients_count = $19,
              rx_power = COALESCE(NULLIF($20, ''), rx_power),
              rx_power_dbm = COALESCE($21, rx_power_dbm),
              tx_power_dbm = COALESCE($22, tx_power_dbm),
              rx_power_updated_at = COALESCE($23, rx_power_updated_at),
              status = $24,
              last_inform_at = $25,
              odp_id = COALESCE(odp_id, $26),
              odp_port = CASE WHEN odp_port != '' THEN odp_port ELSE $27 END,
              has_issue = $28,
              issue_summary = $29,
              raw_summary_json = $30,
              updated_at = CURRENT_TIMESTAMP
             WHERE id = $31`,
            [
              customerId,
              parsed.serial,
              parsed.oui,
              parsed.productClass,
              parsed.manufacturer,
              parsed.modelName,
              parsed.hwVer,
              parsed.swVer,
              parsed.fwVer,
              parsed.ipAddr,
              parsed.macAddr,
              parsed.pppoeUser,
              parsed.wanStatus,
              parsed.wifiSsid,
              primaryWifi?.securityMode || '',
              primaryWifi?.channel || '',
              primaryWifi?.band || '',
              primaryWifi?.enabled === null || primaryWifi?.enabled === undefined ? null : primaryWifi.enabled ? 1 : 0,
              totalWifiClients,
              parsed.rxPowerRaw,
              parsed.rxPowerDbm,
              parsed.txPowerDbm,
              rxUpdatedAt,
              status,
              parsed.lastInform || null,
              resolvedOdpId,
              resolvedOdpPort,
              hasIssue,
              issueSummary,
              safeSummary,
              existingDevice.id,
            ]
          );
          updatedCount++;
        } else {
          await db.run(
            `INSERT INTO genieacs_devices (
              device_id, customer_id, serial_number, oui, product_class, manufacturer, model_name,
              hardware_version, software_version, firmware_version, ip_address, mac_address,
              pppoe_username, wan_status, wifi_ssid, wifi_security_mode, wifi_channel, wifi_band,
              wifi_enabled, wifi_clients_count, rx_power, rx_power_dbm, tx_power_dbm,
              rx_power_updated_at, status, last_inform_at, odp_id, odp_port, has_issue, issue_summary, raw_summary_json
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31)`,
            [
              parsed.deviceId,
              customerId,
              parsed.serial,
              parsed.oui,
              parsed.productClass,
              parsed.manufacturer,
              parsed.modelName,
              parsed.hwVer,
              parsed.swVer,
              parsed.fwVer,
              parsed.ipAddr,
              parsed.macAddr,
              parsed.pppoeUser,
              parsed.wanStatus,
              parsed.wifiSsid,
              primaryWifi?.securityMode || '',
              primaryWifi?.channel || '',
              primaryWifi?.band || '',
              primaryWifi?.enabled === null || primaryWifi?.enabled === undefined ? null : primaryWifi.enabled ? 1 : 0,
              totalWifiClients,
              parsed.rxPowerRaw,
              parsed.rxPowerDbm,
              parsed.txPowerDbm,
              rxUpdatedAt,
              status,
              parsed.lastInform || null,
              resolvedOdpId,
              resolvedOdpPort,
              hasIssue,
              issueSummary,
              safeSummary,
            ]
          );
          newCount++;
        }
      } catch {
        failedCount++;
      }
    }

    const notFoundCount = limit === 0 ? existingAll.filter((e) => !seenIds.has(e.device_id)).length : 0;
    const durationMs = Date.now() - startedAt;

    await db.run(
      `UPDATE genieacs_config SET
        last_sync_at = CURRENT_TIMESTAMP,
        last_sync_duration_ms = $1,
        last_sync_updated_count = $2,
        last_sync_new_count = $3,
        last_sync_failed_count = $4,
        last_sync_not_found_count = $5,
        last_error = '',
        updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`,
      [durationMs, updatedCount, newCount, failedCount, notFoundCount]
    );

    await recordGenieActivity({
      actionType: 'sync',
      summary: `Sinkronisasi ${rawList.length} ONT (${updatedCount} diperbarui, ${newCount} baru, ${matchedCustomers} tertaut pelanggan)`,
      details: {
        totalDevices: rawList.length,
        updatedCount,
        newCount,
        failedCount,
        notFoundCount,
        matchedCustomers,
        unmatchedDevices,
        durationMs,
      },
      status: 'success',
      httpStatus: res.status,
      actorUsername: actor,
    });

    return {
      ok: true,
      totalDevices: rawList.length,
      updatedCount,
      newCount,
      failedCount,
      notFoundCount,
      matchedCustomers,
      unmatchedDevices,
      durationMs,
    };
  } finally {
    genieSyncInProgress = false;
  }
}

export async function runGenieAcsAutoSyncTick(): Promise<void> {
  try {
    const cfg = await getGenieAcsConfigRow();
    if (!cfg.enabled || !cfg.auto_sync_enabled || !cfg.nbi_url) return;
    if (genieSyncInProgress) return;
    const intervalMs = Math.max(5, Number(cfg.sync_interval_minutes || 30)) * 60000;
    const lastMs = cfg.last_sync_at ? Date.parse(cfg.last_sync_at) : 0;
    if (!lastMs || Date.now() - lastMs >= intervalMs) {
      await syncGenieAcsDevices('auto-sync');
    }
  } catch (err) {
    console.error('[GenieACS Auto-Sync] Error:', err);
  }
}

export async function fetchLiveGenieAcsDeviceDocument(
  genieacsDeviceId: string
): Promise<{ ok: boolean; doc?: Record<string, unknown>; error?: string }> {
  const cfg = await getGenieAcsConfigRow();
  if (!cfg.enabled || !cfg.nbi_url) {
    return { ok: false, error: 'Integrasi GenieACS belum diaktifkan' };
  }
  const queryStr = encodeURIComponent(JSON.stringify({ _id: genieacsDeviceId }));
  const res = await callGenieAcsNbi(cfg, `/devices/?query=${queryStr}`);
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const arr = Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : [];
  if (arr.length === 0) {
    return { ok: false, error: 'Perangkat tidak ditemukan di server GenieACS' };
  }
  return { ok: true, doc: arr[0] };
}

export async function changeGenieAcsWifiCredentials(params: {
  genieacsDeviceId: string;
  customerId: number | null;
  ssid: string;
  wifiPassword?: string;
  interfaceIndex?: number;
  securityMode?: string;
  requestedBy: string;
}): Promise<{ ok: boolean; status: 'success' | 'pending' | 'failed'; httpStatus?: number; message: string }> {
  const ssid = String(params.ssid || '').trim();
  const wifiPassword = params.wifiPassword !== undefined ? String(params.wifiPassword) : '';
  const interfaceIndex = Math.min(8, Math.max(1, Number(params.interfaceIndex || 1)));

  if (ssid.length < 1 || ssid.length > 32) {
    return { ok: false, status: 'failed', message: 'Nama WiFi (SSID) harus antara 1 hingga 32 karakter' };
  }
  if (wifiPassword && (wifiPassword.length < 8 || wifiPassword.length > 63 || /[^\x20-\x7e]/.test(wifiPassword))) {
    return {
      ok: false,
      status: 'failed',
      message: 'Password WiFi harus 8 hingga 63 karakter ASCII tanpa emoji',
    };
  }

  const cfg = await getGenieAcsConfigRow();
  if (!cfg.enabled || !cfg.nbi_url) {
    await db.run(
      `INSERT INTO genieacs_wifi_logs (genieacs_device_id, customer_id, new_ssid, status, error_message, requested_by)
       VALUES ($1, $2, $3, 'failed', $4, $5)`,
      [params.genieacsDeviceId, params.customerId, ssid, 'Integrasi GenieACS belum diaktifkan', params.requestedBy]
    );
    await recordGenieActivity({
      deviceId: params.genieacsDeviceId,
      customerId: params.customerId,
      actionType: 'wifi_change',
      summary: `Gagal ubah SSID ke "${ssid}" (GenieACS belum aktif)`,
      status: 'failed',
      errorMessage: 'Integrasi GenieACS belum diaktifkan',
      actorUsername: params.requestedBy,
    });
    return { ok: false, status: 'failed', message: 'Integrasi GenieACS belum diaktifkan oleh admin' };
  }

  // Resolve exact supported TR-069/TR-181 paths for the chosen WiFi interface
  const devRow = await db.queryOne<{ status: string; raw_summary_json: string }>(
    'SELECT status, raw_summary_json FROM genieacs_devices WHERE device_id = $1',
    [params.genieacsDeviceId]
  );

  let ssidPath = cfg.param_ssid;
  let passwordPath = cfg.param_wifi_password;
  let securityPath = '';

  try {
    const parsedSummary = devRow?.raw_summary_json ? (JSON.parse(devRow.raw_summary_json) as Partial<DeviceSummaryPayload>) : null;
    const iface = parsedSummary?.wifiInterfaces?.find((w) => w.interfaceIndex === interfaceIndex);
    if (iface) {
      ssidPath = iface.ssidPath || ssidPath;
      passwordPath = iface.passwordPath || passwordPath;
      securityPath = iface.securityPath || '';
    } else if (interfaceIndex > 1) {
      ssidPath = ssidPath.replace(/\.1\./, `.${interfaceIndex}.`);
      passwordPath = passwordPath.replace(/\.1\./, `.${interfaceIndex}.`);
    }
  } catch {
    // keep configured fallback paths
  }

  if (!ssidPath) {
    return { ok: false, status: 'failed', message: 'Perangkat tidak mendukung parameter TR-069 SSID yang terkonfigurasi.' };
  }

  const parameterValues: Array<[string, string, string]> = [[ssidPath, ssid, 'xsd:string']];
  if (wifiPassword) {
    if (!passwordPath) {
      return { ok: false, status: 'failed', message: 'Perangkat tidak mendukung parameter password WiFi.' };
    }
    parameterValues.push([passwordPath, wifiPassword, 'xsd:string']);
  }
  if (params.securityMode && securityPath) {
    parameterValues.push([securityPath, String(params.securityMode).trim(), 'xsd:string']);
  }

  const taskRes = await callGenieAcsNbi(
    cfg,
    `/devices/${encodeURIComponent(params.genieacsDeviceId)}/tasks?connection_request`,
    {
      method: 'POST',
      body: {
        name: 'setParameterValues',
        parameterValues,
      },
    }
  );

  if (!taskRes.ok) {
    await db.run(
      `INSERT INTO genieacs_wifi_logs (genieacs_device_id, customer_id, new_ssid, status, error_message, requested_by)
       VALUES ($1, $2, $3, 'failed', $4, $5)`,
      [params.genieacsDeviceId, params.customerId, ssid, taskRes.error || 'Gagal mengirim task TR-069', params.requestedBy]
    );
    await recordGenieActivity({
      deviceId: params.genieacsDeviceId,
      customerId: params.customerId,
      actionType: 'wifi_change',
      summary: `Gagal ubah WiFi WLAN-${interfaceIndex} ke "${ssid}"`,
      details: {
        interfaceIndex,
        ssid,
        passwordChanged: Boolean(wifiPassword),
        securityMode: params.securityMode || '',
        ssidPath,
      },
      status: 'failed',
      httpStatus: taskRes.status,
      errorMessage: taskRes.error || 'Gagal mengirim task TR-069',
      actorUsername: params.requestedBy,
    });
    return { ok: false, status: 'failed', httpStatus: taskRes.status, message: taskRes.error || 'Gagal mengirim perintah WiFi ke GenieACS' };
  }

  const appliedStatus: 'success' | 'pending' = taskRes.status === 200 ? 'success' : 'pending';
  if (interfaceIndex === 1 && appliedStatus === 'success') {
    await db.run(
      `UPDATE genieacs_devices SET wifi_ssid = $1, updated_at = CURRENT_TIMESTAMP WHERE device_id = $2`,
      [ssid, params.genieacsDeviceId]
    );
  }
  await db.run(
    `INSERT INTO genieacs_wifi_logs (genieacs_device_id, customer_id, new_ssid, status, error_message, requested_by)
     VALUES ($1, $2, $3, $4, '', $5)`,
    [params.genieacsDeviceId, params.customerId, ssid, appliedStatus, params.requestedBy]
  );
  await recordGenieActivity({
    deviceId: params.genieacsDeviceId,
    customerId: params.customerId,
    actionType: 'wifi_change',
    summary: `Ubah WiFi WLAN-${interfaceIndex} ke "${ssid}"${wifiPassword ? ' + password diperbarui' : ''} (${appliedStatus === 'success' ? 'diterapkan' : 'antrean inform'})`,
    details: {
      interfaceIndex,
      ssid,
      passwordChanged: Boolean(wifiPassword),
      securityMode: params.securityMode || '',
      ssidPath,
    },
    status: appliedStatus,
    httpStatus: taskRes.status,
    actorUsername: params.requestedBy,
  });

  const isOffline = devRow?.status === 'offline';
  return {
    ok: true,
    status: appliedStatus,
    httpStatus: taskRes.status,
    message:
      appliedStatus === 'success'
        ? 'Pengaturan WiFi berhasil dikirim dan diterapkan ke perangkat ONT. Koneksi WiFi dapat terputus sebentar.'
        : isOffline
          ? 'Perangkat saat ini offline — perintah ubah WiFi masuk antrean GenieACS (HTTP 202) dan akan diterapkan saat ONT kembali melakukan Inform.'
          : 'Perintah ubah WiFi masuk antrean GenieACS (HTTP 202) dan akan diterapkan pada siklus Inform berikutnya.',
  };
}

export async function rebootGenieAcsDevice(params: {
  genieacsDeviceId: string;
  customerId: number | null;
  actorUsername: string;
  force?: boolean;
  cooldownSeconds?: number;
}): Promise<{ ok: boolean; status: 'accepted' | 'pending' | 'failed'; httpStatus?: number; sentAt: string; message: string }> {
  const sentAt = new Date().toISOString();
  const cfg = await getGenieAcsConfigRow();
  if (!cfg.enabled || !cfg.nbi_url) {
    await recordGenieActivity({
      deviceId: params.genieacsDeviceId,
      customerId: params.customerId,
      actionType: 'reboot',
      summary: 'Gagal reboot ONT (GenieACS belum diaktifkan)',
      status: 'failed',
      errorMessage: 'Integrasi GenieACS belum diaktifkan',
      actorUsername: params.actorUsername,
    });
    return { ok: false, status: 'failed', sentAt, message: 'Integrasi GenieACS belum diaktifkan oleh admin.' };
  }

  const cooldownMs = Math.min(600, Math.max(30, Number(params.cooldownSeconds || 60))) * 1000;
  const devRow = await db.queryOne<{ last_reboot_at: string | null; status: string }>(
    'SELECT last_reboot_at, status FROM genieacs_devices WHERE device_id = $1',
    [params.genieacsDeviceId]
  );
  if (devRow?.last_reboot_at && !params.force) {
    const diffMs = Date.now() - Date.parse(devRow.last_reboot_at);
    if (Number.isFinite(diffMs) && diffMs >= 0 && diffMs < cooldownMs) {
      const waitSec = Math.ceil((cooldownMs - diffMs) / 1000);
      return {
        ok: false,
        status: 'failed',
        sentAt,
        message: `Perintah reboot baru saja dikirim. Tunggu ${waitSec} detik sebelum mengirim reboot ulang untuk mencegah loop restart.`,
      };
    }
  }

  const taskRes = await callGenieAcsNbi(
    cfg,
    `/devices/${encodeURIComponent(params.genieacsDeviceId)}/tasks?connection_request`,
    {
      method: 'POST',
      body: { name: 'reboot' },
    }
  );

  if (!taskRes.ok) {
    await db.run(
      `UPDATE genieacs_devices SET last_reboot_at = $1, last_reboot_status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE device_id = $2`,
      [sentAt, params.genieacsDeviceId]
    );
    await recordGenieActivity({
      deviceId: params.genieacsDeviceId,
      customerId: params.customerId,
      actionType: 'reboot',
      summary: 'Perintah reboot ONT gagal dikirim ke GenieACS',
      status: 'failed',
      httpStatus: taskRes.status,
      errorMessage: taskRes.error || 'Gagal mengirim reboot task',
      actorUsername: params.actorUsername,
    });
    return {
      ok: false,
      status: 'failed',
      httpStatus: taskRes.status,
      sentAt,
      message: taskRes.error || 'Gagal mengirim perintah reboot ke GenieACS',
    };
  }

  const rebootStatus: 'accepted' | 'pending' = taskRes.status === 200 ? 'accepted' : 'pending';
  await db.run(
    `UPDATE genieacs_devices SET last_reboot_at = $1, last_reboot_status = $2, updated_at = CURRENT_TIMESTAMP WHERE device_id = $3`,
    [sentAt, rebootStatus, params.genieacsDeviceId]
  );
  await recordGenieActivity({
    deviceId: params.genieacsDeviceId,
    customerId: params.customerId,
    actionType: 'reboot',
    summary: `Perintah reboot ONT dikirim ke GenieACS (HTTP ${taskRes.status})`,
    details: { sentAt, rebootStatus },
    status: taskRes.status === 200 ? 'success' : 'pending',
    httpStatus: taskRes.status,
    actorUsername: params.actorUsername,
  });

  return {
    ok: true,
    status: rebootStatus,
    httpStatus: taskRes.status,
    sentAt,
    message:
      taskRes.status === 200
        ? 'Perintah reboot diterima oleh GenieACS (HTTP 200). Perangkat ONT dapat terputus sementara 1-3 menit; verifikasi status kembali setelah Inform berikutnya.'
        : 'Perintah reboot masuk antrean GenieACS (HTTP 202) dan akan dijalankan saat perangkat terhubung / melakukan Inform berikutnya.',
  };
}

export async function refreshGenieAcsDeviceParameters(params: {
  genieacsDeviceId: string;
  customerId: number | null;
  objectName?: string;
  actorUsername: string;
}): Promise<{ ok: boolean; status: 'success' | 'pending' | 'failed'; httpStatus?: number; message: string }> {
  const cfg = await getGenieAcsConfigRow();
  if (!cfg.enabled || !cfg.nbi_url) {
    return { ok: false, status: 'failed', message: 'Integrasi GenieACS belum diaktifkan.' };
  }

  const objectName = String(params.objectName || 'InternetGatewayDevice.').trim();
  const taskRes = await callGenieAcsNbi(
    cfg,
    `/devices/${encodeURIComponent(params.genieacsDeviceId)}/tasks?connection_request`,
    {
      method: 'POST',
      body: {
        name: 'refreshObject',
        objectName,
      },
    }
  );

  if (!taskRes.ok) {
    await recordGenieActivity({
      deviceId: params.genieacsDeviceId,
      customerId: params.customerId,
      actionType: 'refresh_params',
      summary: `Gagal refresh parameter ${objectName}`,
      status: 'failed',
      httpStatus: taskRes.status,
      errorMessage: taskRes.error || 'Gagal refreshObject',
      actorUsername: params.actorUsername,
    });
    return { ok: false, status: 'failed', httpStatus: taskRes.status, message: taskRes.error || 'Gagal refresh parameter' };
  }

  const st: 'success' | 'pending' = taskRes.status === 200 ? 'success' : 'pending';
  await recordGenieActivity({
    deviceId: params.genieacsDeviceId,
    customerId: params.customerId,
    actionType: 'refresh_params',
    summary: `Refresh parameter TR-069 "${objectName}" (${st === 'success' ? 'selesai' : 'antrean inform'})`,
    details: { objectName },
    status: st,
    httpStatus: taskRes.status,
    actorUsername: params.actorUsername,
  });

  // If synchronous 200, pull updated device doc and persist latest fields
  if (taskRes.status === 200) {
    const live = await fetchLiveGenieAcsDeviceDocument(params.genieacsDeviceId);
    if (live.ok && live.doc) {
      const parsed = extractTelemetryFromGenieDoc(live.doc, cfg);
      const primaryWifi = parsed.wifiInterfaces[0];
      const totalWifiClients = parsed.wifiInterfaces.reduce<number | null>(
        (acc, w) => (w.connectedClientsCount === null ? acc : (acc ?? 0) + w.connectedClientsCount),
        null
      );
      await db.run(
        `UPDATE genieacs_devices SET
          ip_address = COALESCE(NULLIF($1, ''), ip_address),
          pppoe_username = COALESCE(NULLIF($2, ''), pppoe_username),
          wifi_ssid = COALESCE(NULLIF($3, ''), wifi_ssid),
          rx_power = COALESCE(NULLIF($4, ''), rx_power),
          rx_power_dbm = COALESCE($5, rx_power_dbm),
          tx_power_dbm = COALESCE($6, tx_power_dbm),
          wifi_clients_count = COALESCE($7, wifi_clients_count),
          wifi_channel = COALESCE(NULLIF($8, ''), wifi_channel),
          raw_summary_json = $9,
          last_inform_at = COALESCE(NULLIF($10, ''), last_inform_at),
          updated_at = CURRENT_TIMESTAMP
         WHERE device_id = $11`,
        [
          parsed.ipAddr,
          parsed.pppoeUser,
          parsed.wifiSsid,
          parsed.rxPowerRaw,
          parsed.rxPowerDbm,
          parsed.txPowerDbm,
          totalWifiClients,
          primaryWifi?.channel || '',
          JSON.stringify(parsed),
          parsed.lastInform || '',
          params.genieacsDeviceId,
        ]
      );
    }
  }

  return {
    ok: true,
    status: st,
    httpStatus: taskRes.status,
    message:
      st === 'success'
        ? `Refresh parameter ${objectName} selesai dan data terbaru disimpan.`
        : `Permintaan refresh ${objectName} masuk antrean GenieACS (HTTP 202) menunggu Inform berikutnya.`,
  };
}

export async function setGenieAcsDeviceParameters(params: {
  genieacsDeviceId: string;
  customerId: number | null;
  parameters: Array<{ path: string; value: string; type?: string }>;
  actorUsername: string;
}): Promise<{ ok: boolean; status: 'success' | 'pending' | 'failed'; httpStatus?: number; message: string }> {
  const cfg = await getGenieAcsConfigRow();
  if (!cfg.enabled || !cfg.nbi_url) {
    return { ok: false, status: 'failed', message: 'Integrasi GenieACS belum diaktifkan.' };
  }

  if (!Array.isArray(params.parameters) || params.parameters.length === 0 || params.parameters.length > 20) {
    return { ok: false, status: 'failed', message: 'Sertakan 1 hingga 20 parameter TR-069 yang valid.' };
  }

  const parameterValues: Array<[string, string | number | boolean, string]> = [];
  const sanitizedLogPaths: string[] = [];

  for (const p of params.parameters) {
    const pathStr = String(p.path || '').trim();
    if (!/^[A-Za-z0-9_.-]{4,220}$/.test(pathStr) || !pathStr.includes('.')) {
      return { ok: false, status: 'failed', message: `Path TR-069 tidak valid: ${pathStr}` };
    }
    const typeStr = ['xsd:string', 'xsd:int', 'xsd:unsignedInt', 'xsd:boolean'].includes(String(p.type || ''))
      ? String(p.type)
      : 'xsd:string';
    let val: string | number | boolean = String(p.value ?? '');
    if (typeStr === 'xsd:boolean') {
      val = val === '1' || val.toLowerCase() === 'true';
    } else if (typeStr === 'xsd:int' || typeStr === 'xsd:unsignedInt') {
      const n = Number(val);
      if (!Number.isInteger(n)) {
        return { ok: false, status: 'failed', message: `Nilai integer tidak valid untuk ${pathStr}` };
      }
      val = n;
    }
    parameterValues.push([pathStr, val, typeStr]);
    sanitizedLogPaths.push(
      isSensitiveParamName(pathStr) ? `${pathStr}=***` : `${pathStr}=${String(val).slice(0, 60)}`
    );
  }

  const taskRes = await callGenieAcsNbi(
    cfg,
    `/devices/${encodeURIComponent(params.genieacsDeviceId)}/tasks?connection_request`,
    {
      method: 'POST',
      body: {
        name: 'setParameterValues',
        parameterValues,
      },
    }
  );

  if (!taskRes.ok) {
    await recordGenieActivity({
      deviceId: params.genieacsDeviceId,
      customerId: params.customerId,
      actionType: 'config_set',
      summary: `Gagal ubah ${parameterValues.length} parameter TR-069`,
      details: { params: sanitizedLogPaths },
      status: 'failed',
      httpStatus: taskRes.status,
      errorMessage: taskRes.error || 'Gagal setParameterValues',
      actorUsername: params.actorUsername,
    });
    return { ok: false, status: 'failed', httpStatus: taskRes.status, message: taskRes.error || 'Gagal mengirim konfigurasi' };
  }

  const st: 'success' | 'pending' = taskRes.status === 200 ? 'success' : 'pending';
  await recordGenieActivity({
    deviceId: params.genieacsDeviceId,
    customerId: params.customerId,
    actionType: 'config_set',
    summary: `Ubah ${parameterValues.length} parameter TR-069 (${sanitizedLogPaths.join(', ').slice(0, 140)})`,
    details: { params: sanitizedLogPaths },
    status: st,
    httpStatus: taskRes.status,
    actorUsername: params.actorUsername,
  });

  return {
    ok: true,
    status: st,
    httpStatus: taskRes.status,
    message:
      st === 'success'
        ? 'Perubahan parameter berhasil diterapkan ke perangkat.'
        : 'Perubahan parameter masuk antrean GenieACS (HTTP 202) menunggu Inform berikutnya.',
  };
}
