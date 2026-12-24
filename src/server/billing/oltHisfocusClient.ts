import { db } from '../db/index.ts';
import { decryptSecret, validateExporterUrl } from '../crypto.ts';

export type OltAuthMode = 'form_cookie' | 'basic' | 'none';
export type OltOnuStatus = 'online' | 'offline' | 'unknown';
export type OltRxQuality = 'good' | 'low' | 'too_low' | 'too_strong' | 'offline' | 'unknown';

export interface OltDeviceRow {
  id: number;
  name: string;
  vendor: string;
  model: string;
  base_url: string;
  login_url: string;
  pon_list_url: string;
  auth_mode: OltAuthMode;
  username: string;
  encrypted_password: string;
  username_field: string;
  password_field: string;
  extra_login_fields: string;
  enabled: boolean | number;
  auto_sync_enabled: boolean | number;
  sync_interval_minutes: number;
  timeout_ms: number;
  rx_warn_threshold_dbm: number;
  rx_critical_threshold_dbm: number;
  rx_strong_threshold_dbm: number;
  total_onus: number;
  online_onus: number;
  offline_onus: number;
  last_test_at: string | null;
  last_test_status: string;
  last_test_message: string;
  last_sync_at: string | null;
  last_sync_status: string;
  last_sync_duration_ms: number;
  last_error: string;
  created_at: string;
  updated_at: string;
}

export interface ParsedOltOnu {
  onuId: string;
  ponPort: string;
  name: string;
  macAddress: string;
  status: OltOnuStatus;
  statusRaw: string;
  version: string;
  chipId: string;
  portNumber: number | null;
  distanceM: number | null;
  temperatureC: number | null;
  txPowerDbm: number | null;
  rxPowerDbm: number | null;
}

export interface ParsedOltResult {
  onus: ParsedOltOnu[];
  detectedTotal: number | null;
  detectedOnline: number | null;
  detectedOffline: number | null;
  format: 'json' | 'html' | 'unknown';
}

export interface OltSyncResult {
  ok: boolean;
  totalParsed: number;
  onlineCount: number;
  offlineCount: number;
  matchedCount: number;
  durationMs: number;
  message: string;
  format?: string;
}

const oltSyncInFlight = new Set<number>();

export function normalizeMacAddress(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^0-9a-f]/g, '');
  if (cleaned.length !== 12) return String(raw || '').trim().toLowerCase();
  return cleaned.match(/.{2}/g)?.join(':') || cleaned;
}

export function extractPonPort(onuId: string): string {
  const trimmed = String(onuId || '').trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) return trimmed.slice(0, colonIdx).trim();
  const match = trimmed.match(/^(\d+\/\d+\/\d+)/);
  if (match) return match[1];
  return '';
}

function normalizeOnuStatus(raw: string): OltOnuStatus {
  const val = String(raw || '').trim().toLowerCase();
  if (!val) return 'unknown';
  if (
    val === 'up' ||
    val === 'online' ||
    val === 'on-line' ||
    val === 'working' ||
    val === 'active' ||
    val === 'normal' ||
    val === '1'
  ) {
    return 'online';
  }
  if (
    val === 'down' ||
    val === 'offline' ||
    val === 'off-line' ||
    val === 'los' ||
    val === 'dying gasp' ||
    val === 'dyinggasp' ||
    val === 'power off' ||
    val === 'poweroff' ||
    val === 'linkdown' ||
    val === 'inactive' ||
    val === '0'
  ) {
    return 'offline';
  }
  if (val.includes('up') || val.includes('online')) return 'online';
  if (val.includes('down') || val.includes('off') || val.includes('los') || val.includes('dying')) {
    return 'offline';
  }
  return 'unknown';
}

export function evaluateOltRxQuality(
  rxDbm: number | null,
  status: OltOnuStatus,
  thresholds: { warn: number; critical: number; strong: number }
): OltRxQuality {
  if (status === 'offline') return 'offline';
  if (rxDbm === null || Number.isNaN(rxDbm)) return 'unknown';
  if (rxDbm <= -39.9) return 'too_low';
  if (rxDbm > thresholds.strong) return 'too_strong';
  if (rxDbm < thresholds.critical) return 'too_low';
  if (rxDbm < thresholds.warn) return 'low';
  return 'good';
}

function parseOptionalNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim().replace(/,/g, '.');
  if (!str || str === '-' || str === '--' || str.toLowerCase() === 'n/a' || str.toLowerCase() === 'na') {
    return null;
  }
  const match = str.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : null;
}

function parseOptionalInt(raw: unknown): number | null {
  const num = parseOptionalNumber(raw);
  return num === null ? null : Math.round(num);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n >= 32 && n <= 126 ? String.fromCharCode(n) : ' ';
    });
}

function stripTagsAndClean(html: string): string {
  const noScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const stripped = noScripts.replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(stripped).replace(/\s+/g, ' ').trim();
}

function mapHeaderColumn(headerText: string): keyof ParsedOltOnu | null {
  const h = headerText.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!h) return null;
  if (h === 'onuid' || h === 'id' || h === 'onuno' || h === 'onuindex' || h === 'llid') return 'onuId';
  if (h === 'name' || h === 'onuname' || h === 'desc' || h === 'description' || h === 'alias' || h === 'customer') {
    return 'name';
  }
  if (h === 'mac' || h === 'macaddress' || h === 'macaddr' || h === 'onumac' || h === 'sn') return 'macAddress';
  if (h === 'status' || h === 'state' || h === 'onustatus' || h === 'linkstatus') return 'statusRaw';
  if (h === 'version' || h === 'ver' || h === 'fw' || h === 'firmware' || h === 'hwver') return 'version';
  if (h === 'chipid' || h === 'chip' || h === 'model') return 'chipId';
  if (h === 'portnumber' || h === 'portnum' || h === 'ports' || h === 'ethports') return 'portNumber';
  if (h === 'distance' || h === 'dist' || h === 'distancem') return 'distanceM';
  if (h === 'temperature' || h === 'temp' || h === 'tempc') return 'temperatureC';
  if (h === 'txpower' || h === 'tx' || h === 'txdbm' || h === 'txoptical') return 'txPowerDbm';
  if (h === 'rxpower' || h === 'rx' || h === 'rxdbm' || h === 'rxoptical') return 'rxPowerDbm';
  return null;
}

function tryParseJson(body: string): ParsedOltResult | null {
  const trimmed = body.trim();
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  let rows: unknown[] = [];
  if (Array.isArray(parsed)) {
    rows = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const candidate = obj.onus || obj.data || obj.rows || obj.list || obj.items || obj.result;
    if (Array.isArray(candidate)) {
      rows = candidate;
    } else {
      return null;
    }
  }

  const onus: ParsedOltOnu[] = [];
  const seen = new Set<string>();
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const pick = (...keys: string[]): unknown => {
      for (const k of keys) {
        if (k in rec && rec[k] !== undefined && rec[k] !== null) return rec[k];
        const lowerK = k.toLowerCase();
        for (const rk of Object.keys(rec)) {
          if (rk.toLowerCase() === lowerK && rec[rk] !== undefined && rec[rk] !== null) return rec[rk];
        }
      }
      return undefined;
    };

    const onuId = String(pick('onuId', 'onu_id', 'onuid', 'id', 'index') || '').trim();
    const macRaw = String(pick('macAddress', 'mac_address', 'mac', 'macAddr') || '').trim();
    if (!onuId && !macRaw) continue;
    const key = onuId || macRaw;
    if (seen.has(key)) continue;
    seen.add(key);

    const statusRaw = String(pick('status', 'state', 'linkStatus') || '').trim();
    const ponRaw = String(pick('ponPort', 'pon_port', 'pon') || '').trim();
    onus.push({
      onuId: onuId || macRaw,
      ponPort: ponRaw || extractPonPort(onuId),
      name: String(pick('name', 'onuName', 'onu_name', 'description', 'desc') || '').trim(),
      macAddress: normalizeMacAddress(macRaw),
      status: normalizeOnuStatus(statusRaw),
      statusRaw,
      version: String(pick('version', 'ver', 'firmware') || '').trim(),
      chipId: String(pick('chipId', 'chip_id', 'chip') || '').trim(),
      portNumber: parseOptionalInt(pick('portNumber', 'port_number', 'ports')),
      distanceM: parseOptionalInt(pick('distance', 'distance_m', 'dist')),
      temperatureC: parseOptionalNumber(pick('temperature', 'temperature_c', 'temp')),
      txPowerDbm: parseOptionalNumber(pick('txPower', 'tx_power_dbm', 'tx')),
      rxPowerDbm: parseOptionalNumber(pick('rxPower', 'rx_power_dbm', 'rx')),
    });
  }

  return {
    onus,
    detectedTotal: onus.length,
    detectedOnline: onus.filter((o) => o.status === 'online').length,
    detectedOffline: onus.filter((o) => o.status === 'offline').length,
    format: 'json',
  };
}

const ONU_ID_PATTERN = /^\d+\/\d+\/\d+:\d+$/;
const MAC_PATTERN = /^[0-9a-f]{2}(?:[:-]?[0-9a-f]{2}){5}$|^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i;

export function parseHisfocusHtmlOrJson(rawBody: string, contentType = ''): ParsedOltResult {
  const safeBody = String(rawBody || '').slice(0, 5 * 1024 * 1024);
  if (!safeBody.trim()) {
    return { onus: [], detectedTotal: null, detectedOnline: null, detectedOffline: null, format: 'unknown' };
  }

  if (contentType.toLowerCase().includes('json') || safeBody.trim().startsWith('{') || safeBody.trim().startsWith('[')) {
    const jsonRes = tryParseJson(safeBody);
    if (jsonRes && jsonRes.onus.length > 0) return jsonRes;
  }

  // Extract optional HiSFocus header summary: "Total:75 OnLine:74 OffLine:1"
  const plainTop = stripTagsAndClean(safeBody);
  const totalMatch = plainTop.match(/total\s*[:=]\s*(\d+)/i);
  const onlineMatch = plainTop.match(/on\s*-?\s*line\s*[:=]\s*(\d+)/i);
  const offlineMatch = plainTop.match(/off\s*-?\s*line\s*[:=]\s*(\d+)/i);

  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  const cellRegex = /<t([hd])\b[^>]*>([\s\S]*?)<\/t\1>/gi;

  let columnMap: Map<number, keyof ParsedOltOnu> | null = null;
  const onus: ParsedOltOnu[] = [];
  const seen = new Set<string>();

  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRegex.exec(safeBody)) !== null) {
    const rowHtml = rowMatch[1];
    const cells: string[] = [];
    const cellTags: string[] = [];
    cellRegex.lastIndex = 0;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = cellRegex.exec(rowHtml)) !== null) {
      cellTags.push(cMatch[1].toLowerCase());
      cells.push(stripTagsAndClean(cMatch[2]));
    }
    if (cells.length < 4) continue;

    // Detect header row (either <th> tags or recognizable column names)
    const mappedEntries: Array<[number, keyof ParsedOltOnu]> = [];
    for (let i = 0; i < cells.length; i++) {
      const mapped = mapHeaderColumn(cells[i]);
      if (mapped) mappedEntries.push([i, mapped]);
    }
    const isHeaderRow =
      mappedEntries.length >= 4 &&
      (cellTags.every((t) => t === 'h') ||
        mappedEntries.some(([, k]) => k === 'onuId') &&
          mappedEntries.some(([, k]) => k === 'macAddress' || k === 'rxPowerDbm'));
    if (isHeaderRow) {
      columnMap = new Map(mappedEntries);
      continue;
    }

    // Parse data row using detected header map or HiSFocus 11-column fallback
    const getCell = (key: keyof ParsedOltOnu, fallbackIdx: number): string => {
      if (columnMap) {
        for (const [idx, k] of columnMap.entries()) {
          if (k === key) return cells[idx] ?? '';
        }
      }
      return cells[fallbackIdx] ?? '';
    };

    const looksLikeHisfocusRow =
      ONU_ID_PATTERN.test(cells[0]) ||
      (cells.length >= 10 && MAC_PATTERN.test(cells[2] || ''));

    if (!columnMap && !looksLikeHisfocusRow) continue;

    const onuId = getCell('onuId', 0).trim();
    const macRaw = getCell('macAddress', 2).trim();
    if (!onuId) continue;
    // Skip legend/banner rows
    const lowerId = onuId.toLowerCase();
    if (lowerId === 'onuid' || lowerId.includes('too strong') || lowerId.includes('total:')) continue;
    if (macRaw && !MAC_PATTERN.test(macRaw) && !ONU_ID_PATTERN.test(onuId)) continue;
    if (seen.has(onuId)) continue;
    seen.add(onuId);

    const statusRaw = getCell('statusRaw', 3).trim();
    const parsedOnu: ParsedOltOnu = {
      onuId,
      ponPort: extractPonPort(onuId),
      name: getCell('name', 1).trim(),
      macAddress: macRaw ? normalizeMacAddress(macRaw) : '',
      status: normalizeOnuStatus(statusRaw),
      statusRaw,
      version: getCell('version', 4).trim(),
      chipId: getCell('chipId', 5).trim(),
      portNumber: parseOptionalInt(getCell('portNumber', 6)),
      distanceM: parseOptionalInt(getCell('distanceM', 7)),
      temperatureC: parseOptionalNumber(getCell('temperatureC', 8)),
      txPowerDbm: parseOptionalNumber(getCell('txPowerDbm', 9)),
      rxPowerDbm: parseOptionalNumber(getCell('rxPowerDbm', 10)),
    };
    onus.push(parsedOnu);
  }

  return {
    onus,
    detectedTotal: totalMatch ? Number(totalMatch[1]) : onus.length > 0 ? onus.length : null,
    detectedOnline: onlineMatch ? Number(onlineMatch[1]) : null,
    detectedOffline: offlineMatch ? Number(offlineMatch[1]) : null,
    format: onus.length > 0 ? 'html' : 'unknown',
  };
}

function resolveTargetUrl(baseUrl: string, target: string): URL | null {
  const trimmed = String(target || '').trim();
  if (!trimmed) return null;
  try {
    const resolved = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : new URL(trimmed, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();
    return validateExporterUrl(resolved);
  } catch {
    return null;
  }
}

function extractSetCookies(headers: Headers): Map<string, string> {
  const jar = new Map<string, string>();
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const rawList: string[] =
    typeof getSetCookie === 'function'
      ? getSetCookie.call(headers)
      : headers.get('set-cookie')
        ? [String(headers.get('set-cookie'))]
        : [];
  for (const raw of rawList) {
    const firstPart = String(raw || '').split(';')[0]?.trim();
    if (!firstPart) continue;
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0) {
      jar.set(firstPart.slice(0, eqIdx).trim(), firstPart.slice(eqIdx + 1).trim());
    }
  }
  return jar;
}

function buildCookieHeader(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function fetchWithSession(
  url: URL,
  options: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    cookieJar: Map<string, string>;
    timeoutMs: number;
  }
): Promise<{ status: number; ok: boolean; body: string; contentType: string; finalUrl: string }> {
  let currentUrl = url;
  let method = options.method || 'GET';
  let body = options.body;

  for (let hop = 0; hop <= 5; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(30000, Math.max(3000, options.timeoutMs)));
    try {
      const headers: Record<string, string> = {
        'User-Agent': 'NetWatch-OLT-Monitor/1.0',
        Accept: 'text/html,application/xhtml+xml,application/json,*/*;q=0.8',
        ...(options.headers || {}),
      };
      const cookieHeader = buildCookieHeader(options.cookieJar);
      if (cookieHeader) headers.Cookie = cookieHeader;

      const resp = await fetch(currentUrl.toString(), {
        method,
        headers,
        body: method === 'POST' ? body : undefined,
        redirect: 'manual',
        signal: controller.signal,
      });

      const newCookies = extractSetCookies(resp.headers);
      for (const [k, v] of newCookies.entries()) {
        options.cookieJar.set(k, v);
      }

      if (resp.status >= 300 && resp.status < 400 && hop < 5) {
        const loc = resp.headers.get('location');
        if (loc) {
          const nextUrl = resolveTargetUrl(currentUrl.toString(), loc);
          if (!nextUrl) {
            throw new Error(`Redirect ke URL tidak valid atau diblokir: ${loc}`);
          }
          currentUrl = nextUrl;
          method = 'GET';
          body = undefined;
          continue;
        }
      }

      const contentType = resp.headers.get('content-type') || '';
      const text = await resp.text();
      return {
        status: resp.status,
        ok: resp.ok,
        body: text.slice(0, 5 * 1024 * 1024),
        contentType,
        finalUrl: currentUrl.toString(),
      };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Terlalu banyak redirect dari web remote OLT');
}

export async function getOltDeviceById(oltId: number): Promise<OltDeviceRow | null> {
  return db.queryOne<OltDeviceRow>('SELECT * FROM olt_devices WHERE id = $1', [oltId]);
}

async function fetchOltPages(olt: OltDeviceRow): Promise<{
  pages: Array<{ url: string; status: number; body: string; contentType: string }>;
  loginStatus?: number;
}> {
  const baseValidated = validateExporterUrl(olt.base_url);
  if (!baseValidated) {
    throw new Error('URL dasar OLT tidak valid (harus http:// atau https://)');
  }

  const cookieJar = new Map<string, string>();
  const baseHeaders: Record<string, string> = {};
  const password = olt.encrypted_password ? decryptSecret(olt.encrypted_password) : '';
  const timeoutMs = Math.min(30000, Math.max(3000, Number(olt.timeout_ms || 15000)));

  let loginStatus: number | undefined;

  if (olt.auth_mode === 'basic' && olt.username) {
    const basic = Buffer.from(`${olt.username}:${password}`, 'utf8').toString('base64');
    baseHeaders.Authorization = `Basic ${basic}`;
  } else if (olt.auth_mode === 'form_cookie' && olt.login_url.trim()) {
    const loginUrl = resolveTargetUrl(olt.base_url, olt.login_url);
    if (!loginUrl) {
      throw new Error('URL login OLT tidak valid');
    }
    const form = new URLSearchParams();
    form.set(olt.username_field || 'username', olt.username || '');
    form.set(olt.password_field || 'password', password);
    if (olt.extra_login_fields && olt.extra_login_fields.trim()) {
      const extras = new URLSearchParams(olt.extra_login_fields.trim());
      extras.forEach((v, k) => {
        if (!form.has(k)) form.set(k, v);
      });
    }
    const loginRes = await fetchWithSession(loginUrl, {
      method: 'POST',
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: baseValidated.toString(),
      },
      body: form.toString(),
      cookieJar,
      timeoutMs,
    });
    loginStatus = loginRes.status;
  }

  const targetList = String(olt.pon_list_url || '')
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (targetList.length === 0) {
    targetList.push(baseValidated.toString());
  }

  const pages: Array<{ url: string; status: number; body: string; contentType: string }> = [];
  for (const rawTarget of targetList) {
    const resolved = resolveTargetUrl(olt.base_url, rawTarget);
    if (!resolved) {
      throw new Error(`URL daftar ONU tidak valid: ${rawTarget}`);
    }
    const res = await fetchWithSession(resolved, {
      method: 'GET',
      headers: {
        ...baseHeaders,
        Referer: baseValidated.toString(),
      },
      cookieJar,
      timeoutMs,
    });
    pages.push({
      url: res.finalUrl,
      status: res.status,
      body: res.body,
      contentType: res.contentType,
    });
  }

  return { pages, loginStatus };
}

export async function testOltConnection(oltId: number): Promise<{
  ok: boolean;
  message: string;
  httpStatus?: number;
  parsedCount: number;
  format: string;
}> {
  const olt = await getOltDeviceById(oltId);
  if (!olt) return { ok: false, message: 'Perangkat OLT tidak ditemukan', parsedCount: 0, format: 'unknown' };

  const testedAt = new Date().toISOString();
  try {
    const { pages, loginStatus } = await fetchOltPages(olt);
    let totalParsed = 0;
    let format = 'unknown';
    const firstStatus = pages[0]?.status ?? loginStatus;
    for (const p of pages) {
      const parsed = parseHisfocusHtmlOrJson(p.body, p.contentType);
      totalParsed += parsed.onus.length;
      if (parsed.format !== 'unknown') format = parsed.format;
    }

    const ok = totalParsed > 0 || (firstStatus !== undefined && firstStatus >= 200 && firstStatus < 400);
    const message =
      totalParsed > 0
        ? `Terhubung! Berhasil membaca ${totalParsed} ONU dari ${pages.length} halaman (${format.toUpperCase()}).`
        : `Terhubung ke web remote (HTTP ${firstStatus ?? '-'}), namun tabel ONU belum terdeteksi. Periksa URL Daftar ONU atau coba fitur Import HTML.`;

    await db.run(
      `UPDATE olt_devices
       SET last_test_at = $1, last_test_status = $2, last_test_message = $3, updated_at = CURRENT_TIMESTAMP
       WHERE id = $4`,
      [testedAt, ok ? 'success' : 'failed', message, olt.id]
    );
    return { ok, message, httpStatus: firstStatus, parsedCount: totalParsed, format };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Koneksi ke OLT melebihi batas waktu (timeout)'
          : err.message
        : 'Gagal menghubungi web remote OLT';
    await db.run(
      `UPDATE olt_devices
       SET last_test_at = $1, last_test_status = 'failed', last_test_message = $2, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [testedAt, msg, olt.id]
    );
    return { ok: false, message: msg, parsedCount: 0, format: 'unknown' };
  }
}

export async function syncOltDevice(
  oltId: number,
  options?: { triggerSource?: string; rawHtmlOverride?: string }
): Promise<OltSyncResult> {
  const olt = await getOltDeviceById(oltId);
  if (!olt) {
    return {
      ok: false,
      totalParsed: 0,
      onlineCount: 0,
      offlineCount: 0,
      matchedCount: 0,
      durationMs: 0,
      message: 'Perangkat OLT tidak ditemukan',
    };
  }
  if (oltSyncInFlight.has(oltId)) {
    return {
      ok: false,
      totalParsed: 0,
      onlineCount: 0,
      offlineCount: 0,
      matchedCount: 0,
      durationMs: 0,
      message: 'Sinkronisasi OLT ini sedang berjalan',
    };
  }

  oltSyncInFlight.add(oltId);
  const startMs = Date.now();
  const triggerSource = options?.triggerSource || 'manual';
  const syncedAt = new Date().toISOString();

  try {
    const allOnusMap = new Map<string, ParsedOltOnu>();
    let detectedFormat = 'unknown';

    if (options?.rawHtmlOverride !== undefined) {
      const parsed = parseHisfocusHtmlOrJson(options.rawHtmlOverride);
      detectedFormat = parsed.format;
      for (const onu of parsed.onus) {
        allOnusMap.set(onu.onuId, onu);
      }
    } else {
      const { pages } = await fetchOltPages(olt);
      for (const page of pages) {
        const parsed = parseHisfocusHtmlOrJson(page.body, page.contentType);
        if (parsed.format !== 'unknown') detectedFormat = parsed.format;
        for (const onu of parsed.onus) {
          allOnusMap.set(onu.onuId, onu);
        }
      }
    }

    const parsedOnus = Array.from(allOnusMap.values());
    if (parsedOnus.length === 0) {
      throw new Error(
        options?.rawHtmlOverride !== undefined
          ? 'Tidak ada baris ONU HiSFocus yang dikenali. Pastikan tabel memuat kolom OnuId, Name, MacAddress, Status, dan RxPower.'
          : 'Tidak ada data ONU yang berhasil di-parse dari halaman OLT. Periksa URL login/daftar ONU atau gunakan fitur Import HTML.'
      );
    }

    // Build lookup maps for automatic customer matching
    const macToCustomer = new Map<string, number>();
    const nameToCustomer = new Map<string, number>();
    const ambiguousNames = new Set<string>();

    const serviceRows = await db.query<{
      customer_id: number;
      full_name: string;
      pppoe_username: string;
      mac_address: string;
    }>(
      `SELECT c.id as customer_id, COALESCE(c.full_name, '') as full_name,
              COALESCE(cs.pppoe_username, '') as pppoe_username,
              COALESCE(cs.mac_address, '') as mac_address
       FROM customers c
       LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
       WHERE c.is_deleted = 0`
    );
    for (const row of serviceRows) {
      const normMac = normalizeMacAddress(row.mac_address);
      if (normMac && normMac.length === 17 && !macToCustomer.has(normMac)) {
        macToCustomer.set(normMac, row.customer_id);
      }
      const lowerName = row.full_name.trim().toLowerCase();
      if (lowerName) {
        if (nameToCustomer.has(lowerName) && nameToCustomer.get(lowerName) !== row.customer_id) {
          ambiguousNames.add(lowerName);
        } else {
          nameToCustomer.set(lowerName, row.customer_id);
        }
      }
      const lowerUser = row.pppoe_username.trim().toLowerCase();
      if (lowerUser && !nameToCustomer.has(lowerUser)) {
        nameToCustomer.set(lowerUser, row.customer_id);
      }
    }

    try {
      const genieRows = await db.query<{ customer_id: number | null; mac_address: string }>(
        `SELECT customer_id, COALESCE(mac_address, '') as mac_address
         FROM genieacs_devices
         WHERE customer_id IS NOT NULL AND mac_address != ''`
      );
      for (const g of genieRows) {
        if (!g.customer_id) continue;
        const normMac = normalizeMacAddress(g.mac_address);
        if (normMac && normMac.length === 17 && !macToCustomer.has(normMac)) {
          macToCustomer.set(normMac, g.customer_id);
        }
      }
    } catch {
      // genieacs_devices optional
    }

    // Preserve existing manual matches
    const existingRows = await db.query<{
      onu_id: string;
      customer_id: number | null;
      match_method: string;
    }>('SELECT onu_id, customer_id, match_method FROM olt_onus WHERE olt_id = $1', [olt.id]);
    const existingMap = new Map(existingRows.map((r) => [r.onu_id, r]));

    const thresholds = {
      warn: Number(olt.rx_warn_threshold_dbm ?? -25.0),
      critical: Number(olt.rx_critical_threshold_dbm ?? -26.5),
      strong: Number(olt.rx_strong_threshold_dbm ?? -8.0),
    };

    let onlineCount = 0;
    let offlineCount = 0;
    let matchedCount = 0;

    for (const onu of parsedOnus) {
      if (onu.status === 'online') onlineCount++;
      else if (onu.status === 'offline') offlineCount++;

      const rxQuality = evaluateOltRxQuality(onu.rxPowerDbm, onu.status, thresholds);
      const prev = existingMap.get(onu.onuId);

      let customerId: number | null = null;
      let matchMethod = '';

      if (prev && prev.match_method === 'manual' && prev.customer_id) {
        customerId = prev.customer_id;
        matchMethod = 'manual';
      } else if (onu.macAddress && macToCustomer.has(onu.macAddress)) {
        customerId = macToCustomer.get(onu.macAddress) ?? null;
        matchMethod = 'mac';
      } else {
        const lowerOnuName = onu.name.trim().toLowerCase();
        if (lowerOnuName && !ambiguousNames.has(lowerOnuName) && nameToCustomer.has(lowerOnuName)) {
          customerId = nameToCustomer.get(lowerOnuName) ?? null;
          matchMethod = 'name';
        }
      }
      if (customerId) matchedCount++;

      const lastSeen = onu.status === 'online' ? syncedAt : null;

      if (prev) {
        await db.run(
          `UPDATE olt_onus
           SET pon_port = $1,
               onu_name = $2,
               mac_address = $3,
               status = $4,
               status_raw = $5,
               version = $6,
               chip_id = $7,
               port_number = $8,
               distance_m = $9,
               temperature_c = $10,
               tx_power_dbm = $11,
               rx_power_dbm = $12,
               rx_quality = $13,
               customer_id = $14,
               match_method = $15,
               last_seen_at = COALESCE($16, last_seen_at),
               updated_at = CURRENT_TIMESTAMP
           WHERE olt_id = $17 AND onu_id = $18`,
          [
            onu.ponPort,
            onu.name,
            onu.macAddress,
            onu.status,
            onu.statusRaw,
            onu.version,
            onu.chipId,
            onu.portNumber,
            onu.distanceM,
            onu.temperatureC,
            onu.txPowerDbm,
            onu.rxPowerDbm,
            rxQuality,
            customerId,
            matchMethod,
            lastSeen,
            olt.id,
            onu.onuId,
          ]
        );
      } else {
        await db.run(
          `INSERT INTO olt_onus (
             olt_id, onu_id, pon_port, onu_name, mac_address, status, status_raw,
             version, chip_id, port_number, distance_m, temperature_c, tx_power_dbm,
             rx_power_dbm, rx_quality, customer_id, match_method, last_seen_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
          [
            olt.id,
            onu.onuId,
            onu.ponPort,
            onu.name,
            onu.macAddress,
            onu.status,
            onu.statusRaw,
            onu.version,
            onu.chipId,
            onu.portNumber,
            onu.distanceM,
            onu.temperatureC,
            onu.txPowerDbm,
            onu.rxPowerDbm,
            rxQuality,
            customerId,
            matchMethod,
            lastSeen,
          ]
        );
      }
    }

    const durationMs = Date.now() - startMs;
    const message = `Sinkronisasi berhasil: ${parsedOnus.length} ONU (${onlineCount} online, ${offlineCount} offline, ${matchedCount} terhubung ke pelanggan).`;

    await db.run(
      `UPDATE olt_devices
       SET total_onus = $1,
           online_onus = $2,
           offline_onus = $3,
           last_sync_at = $4,
           last_sync_status = 'success',
           last_sync_duration_ms = $5,
           last_error = '',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $6`,
      [parsedOnus.length, onlineCount, offlineCount, syncedAt, durationMs, olt.id]
    );

    await db.run(
      `INSERT INTO olt_sync_logs (olt_id, trigger_source, status, total_parsed, online_count, offline_count, matched_count, duration_ms, message)
       VALUES ($1, $2, 'success', $3, $4, $5, $6, $7, $8)`,
      [olt.id, triggerSource, parsedOnus.length, onlineCount, offlineCount, matchedCount, durationMs, message]
    );

    return {
      ok: true,
      totalParsed: parsedOnus.length,
      onlineCount,
      offlineCount,
      matchedCount,
      durationMs,
      message,
      format: detectedFormat,
    };
  } catch (err) {
    const durationMs = Date.now() - startMs;
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Koneksi ke OLT melebihi batas waktu (timeout)'
          : err.message
        : 'Gagal menyinkronkan data OLT';

    await db.run(
      `UPDATE olt_devices
       SET last_sync_at = $1,
           last_sync_status = 'failed',
           last_sync_duration_ms = $2,
           last_error = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4`,
      [syncedAt, durationMs, msg, olt.id]
    );

    await db.run(
      `INSERT INTO olt_sync_logs (olt_id, trigger_source, status, total_parsed, online_count, offline_count, matched_count, duration_ms, message)
       VALUES ($1, $2, 'failed', 0, 0, 0, 0, $3, $4)`,
      [olt.id, triggerSource, durationMs, msg]
    );

    return {
      ok: false,
      totalParsed: 0,
      onlineCount: 0,
      offlineCount: 0,
      matchedCount: 0,
      durationMs,
      message: msg,
    };
  } finally {
    oltSyncInFlight.delete(oltId);
  }
}

export async function runOltAutoSyncTick(): Promise<void> {
  try {
    const olts = await db.query<OltDeviceRow>(
      `SELECT * FROM olt_devices WHERE enabled = 1 AND auto_sync_enabled = 1`
    );
    const now = Date.now();
    for (const olt of olts) {
      if (oltSyncInFlight.has(olt.id)) continue;
      if (!olt.base_url || !olt.pon_list_url.trim()) continue;
      const intervalMs = Math.max(2, Number(olt.sync_interval_minutes || 10)) * 60000;
      const lastMs = olt.last_sync_at ? Date.parse(olt.last_sync_at) : 0;
      if (!lastMs || now - lastMs >= intervalMs) {
        await syncOltDevice(olt.id, { triggerSource: 'auto-sync' });
      }
    }
  } catch (err) {
    console.error('[OLT Auto-Sync] Error:', err);
  }
}
