import { db } from '../db/index.ts';
import { decryptSecret } from '../crypto.ts';

export type OltAuthMode = 'auto' | 'basic' | 'form' | 'none';
export type OltSignalQuality = 'good' | 'low' | 'too_low' | 'too_strong' | 'offline' | 'unknown';

export interface OltDeviceRow {
  id: number;
  name: string;
  vendor: string;
  host: string;
  auth_mode: OltAuthMode;
  username: string;
  password_enc: string;
  pon_ports: string;
  onu_list_path: string;
  pon_list_path: string;
  login_path: string;
  enabled: number;
  auto_sync_enabled: number;
  sync_interval_minutes: number;
  timeout_ms: number;
  rx_low_threshold: number;
  rx_too_low_threshold: number;
  rx_too_strong_threshold: number;
  last_sync_at: string | null;
  last_sync_status: string;
  last_sync_message: string;
  last_sync_duration_ms: number;
  total_onus: number;
  online_onus: number;
  offline_onus: number;
  created_at: string;
  updated_at: string;
}

export interface ParsedOnuRow {
  pon_port: string;
  onu_id: string;
  name: string;
  mac_address: string;
  status: 'online' | 'offline' | 'unknown';
  status_raw: string;
  version: string;
  chip_id: string;
  port_number: string;
  distance_m: number | null;
  temperature_c: number | null;
  tx_power_dbm: number | null;
  rx_power_dbm: number | null;
}

export interface OltPonFetchResult {
  ponPort: string;
  url: string;
  httpStatus: number;
  ok: boolean;
  onus: ParsedOnuRow[];
  onlineCount: number;
  offlineCount: number;
  summaryReported?: { total?: number; online?: number; offline?: number };
  authFailed?: boolean;
  error?: string;
  snippet?: string;
}

export interface OltTestResult {
  ok: boolean;
  httpStatus: number | null;
  authUsed: string;
  durationMs: number;
  discoveredPonPorts: string[];
  ponResults: Array<{
    ponPort: string;
    ok: boolean;
    httpStatus: number;
    onuCount: number;
    onlineCount: number;
    offlineCount: number;
    error?: string;
    snippet?: string;
  }>;
  totalOnus: number;
  onlineOnus: number;
  offlineOnus: number;
  message: string;
}

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
let oltSyncInFlight = false;

export function normalizeOltBaseUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) throw new Error('Alamat OLT wajib diisi (contoh: http://10.5.50.254)');
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Format alamat OLT tidak valid (contoh: http://10.5.50.254)');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Protokol OLT harus http atau https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Jangan masukkan username/password di dalam URL OLT');
  }
  const hostLower = parsed.hostname.toLowerCase();
  // Allow private ISP management LAN IPs (e.g. 10.5.50.254, 192.168.x.x) while blocking cloud metadata & loopback
  if (
    hostLower === '169.254.169.254' ||
    hostLower === 'metadata.google.internal' ||
    hostLower === 'localhost' ||
    hostLower === '127.0.0.1' ||
    hostLower === '::1' ||
    hostLower === '0.0.0.0'
  ) {
    throw new Error('Alamat host tersebut tidak diizinkan untuk perangkat OLT');
  }
  return `${parsed.protocol}//${parsed.host}`;
}

export function sanitizeOltPath(raw: string | undefined, fallback: string): string {
  const val = String(raw || '').trim() || fallback;
  if (!val.startsWith('/')) return `/${val.replace(/^\/+/, '')}`;
  if (val.includes('://') || val.startsWith('//')) return fallback;
  return val;
}

export function parsePonPortList(raw: string | undefined): string[] {
  const parts = String(raw || '')
    .split(/[,;\s]+/)
    .map((p) => p.trim())
    .filter((p) => /^\d{1,2}\/\d{1,2}\/\d{1,2}$/.test(p));
  return Array.from(new Set(parts));
}

export function normalizeMacAddress(raw: string | undefined): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^0-9a-f]/g, '');
  if (cleaned.length !== 12) return String(raw || '').trim().toLowerCase();
  return cleaned.match(/.{1,2}/g)?.join(':') || cleaned;
}

export function classifyRxSignal(
  status: string,
  rxPowerDbm: number | null,
  thresholds: { rx_low_threshold: number; rx_too_low_threshold: number; rx_too_strong_threshold: number }
): OltSignalQuality {
  if (status !== 'online' && status !== 'up') return 'offline';
  if (rxPowerDbm === null || !Number.isFinite(rxPowerDbm)) return 'unknown';
  if (rxPowerDbm > thresholds.rx_too_strong_threshold) return 'too_strong';
  if (rxPowerDbm < thresholds.rx_too_low_threshold) return 'too_low';
  if (rxPowerDbm < thresholds.rx_low_threshold) return 'low';
  return 'good';
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 127 ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) && code > 0 && code < 127 ? String.fromCharCode(code) : ' ';
    });
}

function stripTagsToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function parseOptionalNumber(raw: string | undefined): number | null {
  const s = String(raw || '').trim();
  if (!s || /^(-+|n\/a|na|null|none|-?inf|--)$/i.test(s)) return null;
  const m = s.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function looksLikeLoginPage(html: string): boolean {
  const lower = html.toLowerCase();
  const hasPasswordInput = /type\s*=\s*["']?password["']?/i.test(html);
  const hasOnuData = /\b\d+\/\d+\/\d+:\d+\b/.test(html);
  if (hasOnuData) return false;
  if (hasPasswordInput) return true;
  if (lower.includes('please login') || lower.includes('login failed') || lower.includes('unauthorized')) {
    return true;
  }
  return false;
}

export function extractPonPortsFromHtml(html: string): string[] {
  const found = new Set<string>();
  const qRe = /oltponno\s*=\s*(\d{1,2}\/\d{1,2}\/\d{1,2})/gi;
  let m: RegExpExecArray | null;
  while ((m = qRe.exec(html)) !== null) {
    found.add(m[1]);
  }
  if (found.size === 0) {
    const portRe = /\bPON\s*(\d{1,2}\/\d{1,2}\/\d{1,2})\b/gi;
    while ((m = portRe.exec(html)) !== null) {
      found.add(m[1]);
    }
  }
  return Array.from(found).sort();
}

function normalizeStatusValue(statusRaw: string): 'online' | 'offline' | 'unknown' {
  const s = String(statusRaw || '').trim().toLowerCase();
  if (!s) return 'unknown';
  if (s === 'up' || s === 'online' || s === 'active' || s === '1' || s === 'linkup' || s === 'true') return 'online';
  if (
    s.includes('down') ||
    s.includes('off') ||
    s.includes('los') ||
    s.includes('dereg') ||
    s.includes('power') ||
    s === '0' ||
    s === 'false'
  ) {
    return 'offline';
  }
  return 'unknown';
}

function isMacLike(val: string): boolean {
  const s = String(val || '').trim();
  return (
    /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/i.test(s) ||
    /^[0-9a-f]{2}(?:-[0-9a-f]{2}){5}$/i.test(s) ||
    /^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(s)
  );
}

function tokenizeJsValues(raw: string): string[] {
  const tokens: string[] = [];
  const re = /'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|(-?\d+(?:\.\d+)?)|(\bnull\b|\bundefined\b)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (m[1] !== undefined) {
      tokens.push(m[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\').trim());
    } else if (m[2] !== undefined) {
      tokens.push(m[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim());
    } else if (m[3] !== undefined) {
      tokens.push(m[3].trim());
    } else {
      tokens.push('');
    }
  }
  return tokens;
}

interface DistanceTransform {
  mul: number;
  sub: number;
}

function extractDistanceTransform(html: string): DistanceTransform | null {
  // Matches HISFOCUS firmware:
  // var distance=(ponOnuTable[i*13+12]*1.6393);
  // distance = (distance>157)?(distance-157):1;
  const mulMatch = html.match(/ponOnuTable\s*\[\s*i\s*\*\s*\d+\s*\+\s*\d+\s*\]\s*\*\s*([\d.]+)/i);
  if (!mulMatch) return null;
  const mul = Number(mulMatch[1]);
  if (!Number.isFinite(mul) || mul <= 0 || mul > 100) return null;
  const subMatch = html.match(/distance\s*>\s*[\d.]+\s*\)\s*\?\s*\(\s*distance\s*-\s*([\d.]+)\s*\)/i);
  const sub = subMatch ? Number(subMatch[1]) : 0;
  if (!Number.isFinite(sub) || sub < 0 || sub > 10000) return { mul, sub: 0 };
  return { mul, sub };
}

function applyDistanceTransform(raw: number | null, transform?: DistanceTransform | null): number | null {
  if (raw === null || !Number.isFinite(raw)) return null;
  if (!transform) return raw;
  const scaled = raw * transform.mul;
  const adjusted = transform.sub > 0 ? (scaled > transform.sub ? scaled - transform.sub : 1) : scaled;
  return Math.round(adjusted);
}

function buildOnuFromSlice(
  slice: string[],
  fallbackPonPort: string,
  distTransform?: DistanceTransform | null
): ParsedOnuRow | null {
  if (slice.length < 4) return null;
  const onuIdMatch = String(slice[0] || '').trim().match(/^(\d{1,2}\/\d{1,2}\/\d{1,2}):(\d{1,4})$/);
  if (!onuIdMatch) return null;
  const onuId = `${onuIdMatch[1]}:${onuIdMatch[2]}`;
  const ponPort = onuIdMatch[1] || fallbackPonPort;

  // Find MAC index (normally index 2: [onuId, name, mac, status, ...])
  let macIdx = slice.findIndex((c, idx) => idx >= 1 && idx <= 4 && isMacLike(c));
  if (macIdx < 0) macIdx = 2;

  const name = (macIdx >= 2 ? slice[macIdx - 1] : slice[1] || '').slice(0, 120);
  const mac = normalizeMacAddress(slice[macIdx] || '');

  // Status right after MAC (or find status keyword near macIdx)
  let statusIdx = macIdx + 1;
  if (
    statusIdx < slice.length &&
    normalizeStatusValue(slice[statusIdx]) === 'unknown' &&
    statusIdx + 1 < slice.length &&
    normalizeStatusValue(slice[statusIdx + 1]) !== 'unknown'
  ) {
    statusIdx += 1;
  }
  const statusRaw = slice[statusIdx] || '';
  const status = normalizeStatusValue(statusRaw);

  const afterStatus = statusIdx + 1;
  const version = (slice[afterStatus] || '').slice(0, 40);
  const chipId = (slice[afterStatus + 1] || '').slice(0, 40);
  const portNumber = (slice[afterStatus + 2] || '').slice(0, 20);

  // HISFOCUS 13-element ponOnuTable format:
  // [0]=OnuId, [1]=Name, [2]=MacAddress, [3]=Status, [4]=Version, [5]=ChipId, [6]=PortNumber,
  // [7]=Temperature, [8]=Voltage, [9]=BiasCurrent, [10]=TxPower, [11]=RxPower, [12]=RawDistance
  const remainingCount = slice.length - (afterStatus + 3);
  if (remainingCount >= 6) {
    const tempVal = parseOptionalNumber(slice[afterStatus + 3]);
    const txVal = parseOptionalNumber(slice[afterStatus + 6]);
    const rxVal = parseOptionalNumber(slice[afterStatus + 7]);
    const rawDist = parseOptionalNumber(slice[afterStatus + 8]);
    return {
      pon_port: ponPort,
      onu_id: onuId,
      name,
      mac_address: mac,
      status,
      status_raw: statusRaw.slice(0, 40),
      version,
      chip_id: chipId,
      port_number: portNumber,
      distance_m: applyDistanceTransform(rawDist, distTransform),
      temperature_c: tempVal,
      tx_power_dbm: txVal,
      rx_power_dbm: rxVal,
    };
  }

  // Fallback classic 11-column order:
  // [0]=OnuId, [1]=Name, [2]=MacAddress, [3]=Status, [4]=Version, [5]=ChipId, [6]=PortNumber,
  // [7]=Distance, [8]=Temperature, [9]=TxPower, [10]=RxPower
  return {
    pon_port: ponPort,
    onu_id: onuId,
    name,
    mac_address: mac,
    status,
    status_raw: statusRaw.slice(0, 40),
    version,
    chip_id: chipId,
    port_number: portNumber,
    distance_m: parseOptionalNumber(slice[afterStatus + 3]),
    temperature_c: parseOptionalNumber(slice[afterStatus + 4]),
    tx_power_dbm: parseOptionalNumber(slice[afterStatus + 5]),
    rx_power_dbm: parseOptionalNumber(slice[afterStatus + 6]),
  };
}

function parseOnusFromStaticHtmlTables(html: string, fallbackPonPort: string): ParsedOnuRow[] {
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  const cellRe = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;

  type ColKey =
    | 'onu_id'
    | 'name'
    | 'mac_address'
    | 'status'
    | 'version'
    | 'chip_id'
    | 'port_number'
    | 'distance_m'
    | 'temperature_c'
    | 'tx_power_dbm'
    | 'rx_power_dbm';

  let colMap: Partial<Record<ColKey, number>> | null = null;
  const onus: ParsedOnuRow[] = [];
  const seen = new Set<string>();

  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(html)) !== null) {
    const rowHtml = rowMatch[1];
    const cells: string[] = [];
    cellRe.lastIndex = 0;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = cellRe.exec(rowHtml)) !== null) {
      cells.push(stripTagsToText(cMatch[1]));
    }
    if (cells.length < 4) continue;

    // Detect header row automatically
    const normCells = cells.map((c) => c.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const idxOnuId = normCells.findIndex((c) => c === 'onuid' || c === 'llid' || c === 'id');
    const idxMac = normCells.findIndex((c) => c.includes('macaddress') || c === 'mac');
    if (idxOnuId >= 0 && (idxMac >= 0 || normCells.some((c) => c.includes('rxpower')))) {
      colMap = {
        onu_id: idxOnuId,
        name: normCells.findIndex((c) => c === 'name' || c === 'onuname' || c === 'description' || c === 'desc'),
        mac_address: idxMac,
        status: normCells.findIndex((c) => c === 'status' || c === 'state'),
        version: normCells.findIndex((c) => c === 'version' || c === 'ver'),
        chip_id: normCells.findIndex((c) => c === 'chipid' || c === 'chip'),
        port_number: normCells.findIndex((c) => c === 'portnumber' || c === 'ports' || c === 'port'),
        distance_m: normCells.findIndex((c) => c.startsWith('distance') || c === 'dist'),
        temperature_c: normCells.findIndex((c) => c.startsWith('temperature') || c === 'temp'),
        tx_power_dbm: normCells.findIndex((c) => c.includes('txpower') || c === 'tx'),
        rx_power_dbm: normCells.findIndex((c) => c.includes('rxpower') || c === 'rx'),
      };
      continue;
    }

    // Check if this is an ONU data row (first cell matches 0/1/1:1 or colMap.onu_id matches)
    const onuIdx = colMap?.onu_id !== undefined && colMap.onu_id >= 0 ? colMap.onu_id : 0;
    const rawOnuId = String(cells[onuIdx] || '').trim();
    const onuIdMatch = rawOnuId.match(/^(\d{1,2}\/\d{1,2}\/\d{1,2}):(\d{1,4})$/);
    if (!onuIdMatch) continue;

    const onuId = `${onuIdMatch[1]}:${onuIdMatch[2]}`;
    if (seen.has(onuId)) continue;
    seen.add(onuId);

    const getCell = (key: ColKey, fallbackIdx: number): string => {
      const idx = colMap?.[key] !== undefined && colMap[key]! >= 0 ? colMap[key]! : fallbackIdx;
      return idx >= 0 && idx < cells.length ? cells[idx] : '';
    };

    const statusRaw = getCell('status', 3);
    onus.push({
      pon_port: onuIdMatch[1] || fallbackPonPort,
      onu_id: onuId,
      name: getCell('name', 1).slice(0, 120),
      mac_address: normalizeMacAddress(getCell('mac_address', 2)),
      status: normalizeStatusValue(statusRaw),
      status_raw: statusRaw.slice(0, 40),
      version: getCell('version', 4).slice(0, 40),
      chip_id: getCell('chip_id', 5).slice(0, 40),
      port_number: getCell('port_number', 6).slice(0, 20),
      distance_m: parseOptionalNumber(getCell('distance_m', 7)),
      temperature_c: parseOptionalNumber(getCell('temperature_c', 8)),
      tx_power_dbm: parseOptionalNumber(getCell('tx_power_dbm', 9)),
      rx_power_dbm: parseOptionalNumber(getCell('rx_power_dbm', 10)),
    });
  }

  return onus;
}

function parseOnusFromScripts(html: string, fallbackPonPort: string): ParsedOnuRow[] {
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  const scripts: string[] = [];
  let sm: RegExpExecArray | null;
  while ((sm = scriptRe.exec(html)) !== null) {
    if (sm[1] && sm[1].trim()) scripts.push(sm[1]);
  }
  const combined = scripts.join('\n');
  if (!combined) return [];

  const distTransform = extractDistanceTransform(combined);

  // Strategy B: HTML strings embedded inside JS (e.g. document.write("<tr><td>0/1/1:1..."))
  if (/<td\b/i.test(combined)) {
    const unescaped = combined.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\//g, '/');
    const fromHtml = parseOnusFromStaticHtmlTables(unescaped, fallbackPonPort);
    if (fromHtml.length > 0) return fromHtml;
  }

  const onuIdRe = /^(\d{1,2}\/\d{1,2}\/\d{1,2}):(\d{1,4})$/;

  // Strategy C: Nested JS arrays e.g. var list = [['0/1/1:1','Name',...], ...]
  const nestedRe = /\[\s*['"]\d{1,2}\/\d{1,2}\/\d{1,2}:\d{1,4}['"][^\[\]]*\]/g;
  const nestedMatches = combined.match(nestedRe);
  if (nestedMatches && nestedMatches.length > 0) {
    const onus: ParsedOnuRow[] = [];
    const seen = new Set<string>();
    for (const chunk of nestedMatches) {
      const tokens = tokenizeJsValues(chunk);
      const parsed = buildOnuFromSlice(tokens, fallbackPonPort, distTransform);
      if (parsed && !seen.has(parsed.onu_id)) {
        seen.add(parsed.onu_id);
        onus.push(parsed);
      }
    }
    if (onus.length > 0) return onus;
  }

  // Strategy D: Flat JS array (most common HISFOCUS/HiOSO format: ponOnuTable = new Array('0/1/1:1','Name','mac','Up',...))
  const arrayBlocks: string[] = [];
  const newArrayRe = /(?:new\s+Array\s*\(|=\s*\[)([\s\S]*?)(?:\)\s*;|\])/gi;
  let am: RegExpExecArray | null;
  while ((am = newArrayRe.exec(combined)) !== null) {
    if (/\d{1,2}\/\d{1,2}\/\d{1,2}:\d{1,4}/.test(am[1])) {
      arrayBlocks.push(am[1]);
    }
  }
  const sourceBlocks = arrayBlocks.length > 0 ? arrayBlocks : [combined];

  for (const block of sourceBlocks) {
    const tokens = tokenizeJsValues(block);
    const idIndices: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      if (onuIdRe.test(tokens[i])) {
        idIndices.push(i);
      }
    }
    if (idIndices.length === 0) continue;

    // Infer typical stride between consecutive ONU IDs (13 for HISFOCUS 2P1G ponOnuTable, 11 for older variants)
    const diffs: number[] = [];
    for (let k = 1; k < idIndices.length; k++) {
      const d = idIndices[k] - idIndices[k - 1];
      if (d >= 4 && d <= 25) diffs.push(d);
    }
    const avgStride =
      diffs.length > 0
        ? Math.round(diffs.sort((a, b) => a - b)[Math.floor(diffs.length / 2)])
        : 13;

    const onus: ParsedOnuRow[] = [];
    const seen = new Set<string>();
    for (let k = 0; k < idIndices.length; k++) {
      const start = idIndices[k];
      const next = k + 1 < idIndices.length ? idIndices[k + 1] : Math.min(tokens.length, start + avgStride);
      const end = Math.min(next, start + Math.max(avgStride, 13));
      const parsed = buildOnuFromSlice(tokens.slice(start, end), fallbackPonPort, distTransform);
      if (parsed && !seen.has(parsed.onu_id)) {
        seen.add(parsed.onu_id);
        onus.push(parsed);
      }
    }
    if (onus.length > 0) return onus;
  }

  return [];
}

function buildDiagnosticSnippet(html: string): string {
  const scriptMatches = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)).map((m) => m[1] || '');
  const withOnu = scriptMatches.find((s) => /\d{1,2}\/\d{1,2}\/\d{1,2}:\d{1,4}/.test(s));
  if (withOnu) {
    const idx = withOnu.search(/\d{1,2}\/\d{1,2}\/\d{1,2}:\d{1,4}/);
    const start = Math.max(0, idx - 60);
    return `[script] ${withOnu.slice(start, start + 260).replace(/\s+/g, ' ').trim()}`;
  }
  const withArray = scriptMatches.find((s) => /array|onu|pon|write\s*\(/i.test(s) && s.trim().length > 20);
  if (withArray) {
    const idx = withArray.search(/array|onu|pon|write\s*\(/i);
    const start = Math.max(0, idx - 30);
    return `[script] ${withArray.slice(start, start + 240).replace(/\s+/g, ' ').trim()}`;
  }
  const plain = stripTagsToText(html).slice(0, 220);
  return `${plain}${scriptMatches.length > 0 ? ` (scripts: ${scriptMatches.length})` : ''}`;
}

export function parseHisfocusOnuListHtml(
  html: string,
  fallbackPonPort: string
): { onus: ParsedOnuRow[]; summaryReported?: { total?: number; online?: number; offline?: number } } {
  const summaryMatch =
    html.match(/Total\s*:\s*(\d+)[\s\S]{0,80}?OnLine\s*:\s*(\d+)[\s\S]{0,80}?OffLine\s*:\s*(\d+)/i) ||
    html.match(/var\s+total\s*=\s*(\d+)[\s\S]{0,120}?online\s*=\s*(\d+)[\s\S]{0,120}?offline\s*=\s*(\d+)/i);
  const summaryReported = summaryMatch
    ? {
        total: Number(summaryMatch[1]),
        online: Number(summaryMatch[2]),
        offline: Number(summaryMatch[3]),
      }
    : undefined;

  // 1. Classic static HTML table rows
  const fromTable = parseOnusFromStaticHtmlTables(html, fallbackPonPort);
  if (fromTable.length > 0) {
    return { onus: fromTable, summaryReported };
  }

  // 2. JavaScript-rendered table rows (very common on HISFOCUS / HiOSO EPON firmware)
  const fromScripts = parseOnusFromScripts(html, fallbackPonPort);
  if (fromScripts.length > 0) {
    return { onus: fromScripts, summaryReported };
  }

  return { onus: [], summaryReported };
}

async function readResponseTextLimited(resp: Response): Promise<string> {
  const buf = await resp.arrayBuffer();
  if (buf.byteLength > MAX_RESPONSE_BYTES) {
    throw new Error('Respons halaman OLT terlalu besar (>2 MB)');
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(buf);
}

interface HttpSessionState {
  authHeader: string | null;
  cookieHeader: string | null;
  authUsed: string;
}

function extractCookiePairs(resp: Response, existing: Map<string, string>): void {
  const headersObj = resp.headers as unknown as { getSetCookie?: () => string[] };
  const setCookies =
    typeof headersObj.getSetCookie === 'function'
      ? headersObj.getSetCookie()
      : resp.headers.get('set-cookie')
        ? [resp.headers.get('set-cookie') as string]
        : [];
  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0]?.trim();
    const eqIdx = firstPart?.indexOf('=') ?? -1;
    if (eqIdx > 0) {
      const k = firstPart.slice(0, eqIdx).trim();
      const v = firstPart.slice(eqIdx + 1).trim();
      if (k) existing.set(k, v);
    }
  }
}

async function attemptFormLogin(
  baseUrl: string,
  username: string,
  password: string,
  customLoginPath: string,
  timeoutMs: number
): Promise<{ ok: boolean; cookieHeader: string | null; status: number }> {
  const candidates = Array.from(
    new Set(
      [
        customLoginPath ? sanitizeOltPath(customLoginPath, '/goform/auth') : '',
        '/goform/auth',
        '/goform/login',
        '/boafrm/formLogin',
        '/login.asp',
      ].filter(Boolean)
    )
  );

  const payloads = [
    new URLSearchParams({ name: username, password }).toString(),
    new URLSearchParams({ username, password }).toString(),
    new URLSearchParams({ user: username, pass: password }).toString(),
  ];

  for (const loginPath of candidates) {
    const cookieJar = new Map<string, string>();
    for (const body of payloads) {
      try {
        const resp = await fetch(`${baseUrl}${loginPath}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: `${baseUrl}/`,
          },
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(Math.min(8000, timeoutMs)),
        });
        extractCookiePairs(resp, cookieJar);
        if (cookieJar.size > 0 && (resp.status === 200 || resp.status === 302 || resp.status === 301)) {
          const cookieHeader = Array.from(cookieJar.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
          return { ok: true, cookieHeader, status: resp.status };
        }
        if (resp.status === 404) break; // Try next endpoint path
      } catch {
        // Try next candidate
      }
    }
  }

  return { ok: false, cookieHeader: null, status: 0 };
}

async function fetchOltPage(
  url: string,
  session: HttpSessionState,
  timeoutMs: number
): Promise<{ status: number; text: string; finalAuthHeader: boolean }> {
  const headers: Record<string, string> = {
    Accept: 'text/html,application/xhtml+xml,*/*',
  };
  if (session.authHeader) headers.Authorization = session.authHeader;
  if (session.cookieHeader) headers.Cookie = session.cookieHeader;

  const resp = await fetch(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await readResponseTextLimited(resp);
  return { status: resp.status, text, finalAuthHeader: Boolean(session.authHeader) };
}

export async function fetchAllPonOnusFromOlt(olt: OltDeviceRow): Promise<{
  ok: boolean;
  httpStatus: number | null;
  authUsed: string;
  durationMs: number;
  discoveredPonPorts: string[];
  ponResults: OltPonFetchResult[];
  allOnus: ParsedOnuRow[];
  message: string;
}> {
  const startedAt = Date.now();
  const baseUrl = normalizeOltBaseUrl(olt.host);
  const timeoutMs = Math.max(3000, Math.min(30000, Number(olt.timeout_ms || 12000)));
  const onuListPath = sanitizeOltPath(olt.onu_list_path, '/onuConfigOnuList.asp');
  const ponListPath = sanitizeOltPath(olt.pon_list_path, '/onuConfigPonList.asp');
  const username = String(olt.username || '').trim();
  const password = olt.password_enc ? decryptSecret(olt.password_enc) : '';

  const configuredPorts = parsePonPortList(olt.pon_ports);
  const session: HttpSessionState = {
    authHeader:
      (olt.auth_mode === 'basic' || olt.auth_mode === 'auto') && username
        ? `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
        : null,
    cookieHeader: null,
    authUsed:
      olt.auth_mode === 'none'
        ? 'none'
        : olt.auth_mode === 'form'
          ? 'form'
          : 'basic',
  };

  if (olt.auth_mode === 'form' && username) {
    const loginRes = await attemptFormLogin(baseUrl, username, password, olt.login_path, timeoutMs);
    if (loginRes.ok && loginRes.cookieHeader) {
      session.cookieHeader = loginRes.cookieHeader;
      session.authHeader = null;
      session.authUsed = 'form';
    } else {
      return {
        ok: false,
        httpStatus: loginRes.status || null,
        authUsed: 'form',
        durationMs: Date.now() - startedAt,
        discoveredPonPorts: configuredPorts,
        ponResults: [],
        allOnus: [],
        message: 'Login form OLT gagal. Periksa username, password, atau path login OLT.',
      };
    }
  }

  // Try discovering PON ports from onuConfigPonList.asp
  let discoveredPorts: string[] = [];
  let lastHttpStatus: number | null = null;
  try {
    let ponPage = await fetchOltPage(`${baseUrl}${ponListPath}`, session, timeoutMs);
    lastHttpStatus = ponPage.status;

    if (
      olt.auth_mode === 'auto' &&
      (ponPage.status === 401 || ponPage.status === 403 || looksLikeLoginPage(ponPage.text)) &&
      username
    ) {
      const loginRes = await attemptFormLogin(baseUrl, username, password, olt.login_path, timeoutMs);
      if (loginRes.ok && loginRes.cookieHeader) {
        session.cookieHeader = loginRes.cookieHeader;
        session.authHeader = null;
        session.authUsed = 'form';
        ponPage = await fetchOltPage(`${baseUrl}${ponListPath}`, session, timeoutMs);
        lastHttpStatus = ponPage.status;
      }
    }

    if (ponPage.status === 200 && !looksLikeLoginPage(ponPage.text)) {
      discoveredPorts = extractPonPortsFromHtml(ponPage.text);
    }
  } catch {
    // Fall back to configured PON ports
  }

  const targetPorts = Array.from(
    new Set([...(configuredPorts.length > 0 ? configuredPorts : []), ...discoveredPorts])
  );
  if (targetPorts.length === 0) {
    targetPorts.push('0/1/1', '0/1/2');
  }

  const ponResults: OltPonFetchResult[] = [];
  const allOnus: ParsedOnuRow[] = [];
  const seenGlobal = new Set<string>();
  let anySuccess = false;
  let anyAuthFailed = false;

  for (const ponPort of targetPorts) {
    const url = `${baseUrl}${onuListPath}?oltponno=${encodeURIComponent(ponPort)}`;
    try {
      let page = await fetchOltPage(url, session, timeoutMs);
      lastHttpStatus = page.status;

      // In auto mode, retry via form login if Basic auth returned login page / 401
      if (
        olt.auth_mode === 'auto' &&
        session.authUsed !== 'form' &&
        (page.status === 401 || page.status === 403 || looksLikeLoginPage(page.text)) &&
        username
      ) {
        const loginRes = await attemptFormLogin(baseUrl, username, password, olt.login_path, timeoutMs);
        if (loginRes.ok && loginRes.cookieHeader) {
          session.cookieHeader = loginRes.cookieHeader;
          session.authHeader = null;
          session.authUsed = 'form';
          page = await fetchOltPage(url, session, timeoutMs);
          lastHttpStatus = page.status;
        }
      }

      if (page.status === 401 || page.status === 403) {
        anyAuthFailed = true;
        ponResults.push({
          ponPort,
          url,
          httpStatus: page.status,
          ok: false,
          onus: [],
          onlineCount: 0,
          offlineCount: 0,
          authFailed: true,
          error: `Akses ditolak (HTTP ${page.status}). Periksa username/password atau mode login OLT.`,
        });
        continue;
      }

      if (page.status < 200 || page.status >= 300) {
        ponResults.push({
          ponPort,
          url,
          httpStatus: page.status,
          ok: false,
          onus: [],
          onlineCount: 0,
          offlineCount: 0,
          error: `HTTP ${page.status} dari OLT`,
        });
        continue;
      }

      if (looksLikeLoginPage(page.text)) {
        anyAuthFailed = true;
        ponResults.push({
          ponPort,
          url,
          httpStatus: page.status,
          ok: false,
          onus: [],
          onlineCount: 0,
          offlineCount: 0,
          authFailed: true,
          error: 'OLT mengembalikan halaman login. Pastikan username/password benar atau pilih mode Form Cookie + path login.',
          snippet: stripTagsToText(page.text).slice(0, 220),
        });
        continue;
      }

      const parsed = parseHisfocusOnuListHtml(page.text, ponPort);
      const onlineCount = parsed.onus.filter((o) => o.status === 'online').length;
      const offlineCount = parsed.onus.length - onlineCount;

      if (parsed.onus.length > 0) anySuccess = true;
      for (const onu of parsed.onus) {
        if (seenGlobal.has(onu.onu_id)) continue;
        seenGlobal.add(onu.onu_id);
        allOnus.push(onu);
      }

      ponResults.push({
        ponPort,
        url,
        httpStatus: page.status,
        ok: parsed.onus.length > 0 || (parsed.summaryReported?.total === 0),
        onus: parsed.onus,
        onlineCount,
        offlineCount,
        summaryReported: parsed.summaryReported,
        error:
          parsed.onus.length === 0
            ? 'Halaman terbuka tetapi tidak ada baris ONU (format 0/1/1:1) yang terdeteksi.'
            : undefined,
        snippet: parsed.onus.length === 0 ? buildDiagnosticSnippet(page.text) : undefined,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal terhubung ke OLT';
      ponResults.push({
        ponPort,
        url,
        httpStatus: 0,
        ok: false,
        onus: [],
        onlineCount: 0,
        offlineCount: 0,
        error: msg,
      });
    }
  }

  const durationMs = Date.now() - startedAt;
  const totalOnus = allOnus.length;
  const onlineOnus = allOnus.filter((o) => o.status === 'online').length;
  const offlineOnus = totalOnus - onlineOnus;

  if (anySuccess) {
    return {
      ok: true,
      httpStatus: lastHttpStatus,
      authUsed: session.authUsed,
      durationMs,
      discoveredPonPorts: discoveredPorts,
      ponResults,
      allOnus,
      message: `Berhasil membaca ${totalOnus} ONU (${onlineOnus} online, ${offlineOnus} offline) dari ${ponResults.filter((p) => p.ok).length}/${targetPorts.length} port PON.`,
    };
  }

  if (anyAuthFailed) {
    return {
      ok: false,
      httpStatus: lastHttpStatus,
      authUsed: session.authUsed,
      durationMs,
      discoveredPonPorts: discoveredPorts,
      ponResults,
      allOnus: [],
      message: 'Autentikasi OLT gagal (401/403 atau halaman login). Periksa username, password, dan mode login.',
    };
  }

  const firstErr = ponResults.find((p) => p.error)?.error || 'Tidak dapat mengambil daftar ONU dari OLT.';
  return {
    ok: false,
    httpStatus: lastHttpStatus,
    authUsed: session.authUsed,
    durationMs,
    discoveredPonPorts: discoveredPorts,
    ponResults,
    allOnus: [],
    message: firstErr,
  };
}

export async function testOltConnection(
  oltId: number,
  override?: Partial<OltDeviceRow>
): Promise<OltTestResult> {
  const saved = await db.queryOne<OltDeviceRow>('SELECT * FROM olt_devices WHERE id = $1', [oltId]);
  if (!saved) throw new Error('Perangkat OLT tidak ditemukan');

  const olt: OltDeviceRow = {
    ...saved,
    host: override?.host !== undefined && override.host !== '' ? override.host : saved.host,
    auth_mode: override?.auth_mode !== undefined ? override.auth_mode : saved.auth_mode,
    username: override?.username !== undefined && override.username !== '' ? override.username : saved.username,
    password_enc:
      override?.password_enc !== undefined && override.password_enc !== ''
        ? override.password_enc
        : saved.password_enc,
    pon_ports: override?.pon_ports !== undefined && override.pon_ports !== '' ? override.pon_ports : saved.pon_ports,
    onu_list_path:
      override?.onu_list_path !== undefined && override.onu_list_path !== ''
        ? override.onu_list_path
        : saved.onu_list_path,
    pon_list_path:
      override?.pon_list_path !== undefined && override.pon_list_path !== ''
        ? override.pon_list_path
        : saved.pon_list_path,
    login_path: override?.login_path !== undefined ? override.login_path : saved.login_path,
    timeout_ms: override?.timeout_ms !== undefined ? override.timeout_ms : saved.timeout_ms,
  };

  const res = await fetchAllPonOnusFromOlt(olt);
  const totalOnus = res.allOnus.length;
  const onlineOnus = res.allOnus.filter((o) => o.status === 'online').length;
  const offlineOnus = totalOnus - onlineOnus;

  await db.run(
    `UPDATE olt_devices SET
       last_sync_status = $1,
       last_sync_message = $2,
       last_sync_duration_ms = $3,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = $4`,
    [
      res.ok ? 'ok' : res.message.toLowerCase().includes('autentikasi') ? 'auth_failed' : 'error',
      res.message.slice(0, 400),
      res.durationMs,
      saved.id,
    ]
  );

  return {
    ok: res.ok,
    httpStatus: res.httpStatus,
    authUsed: res.authUsed,
    durationMs: res.durationMs,
    discoveredPonPorts: res.discoveredPonPorts,
    ponResults: res.ponResults.map((p) => ({
      ponPort: p.ponPort,
      ok: p.ok,
      httpStatus: p.httpStatus,
      onuCount: p.onus.length,
      onlineCount: p.onlineCount,
      offlineCount: p.offlineCount,
      error: p.error,
      snippet: p.snippet,
    })),
    totalOnus,
    onlineOnus,
    offlineOnus,
    message: res.message,
  };
}

export async function syncOltOnusNow(oltId: number): Promise<{
  ok: boolean;
  totalOnus: number;
  onlineOnus: number;
  offlineOnus: number;
  durationMs: number;
  message: string;
}> {
  const olt = await db.queryOne<OltDeviceRow>('SELECT * FROM olt_devices WHERE id = $1', [oltId]);
  if (!olt) throw new Error('Perangkat OLT tidak ditemukan');

  const res = await fetchAllPonOnusFromOlt(olt);
  const nowIso = new Date().toISOString();

  if (!res.ok) {
    await db.run(
      `UPDATE olt_devices SET
         last_sync_at = $1,
         last_sync_status = $2,
         last_sync_message = $3,
         last_sync_duration_ms = $4,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $5`,
      [
        nowIso,
        res.message.toLowerCase().includes('autentikasi') ? 'auth_failed' : 'error',
        res.message.slice(0, 400),
        res.durationMs,
        olt.id,
      ]
    );
    return {
      ok: false,
      totalOnus: olt.total_onus,
      onlineOnus: olt.online_onus,
      offlineOnus: olt.offline_onus,
      durationMs: res.durationMs,
      message: res.message,
    };
  }

  // Build customer auto-match maps (name/pppoe -> customer_id, genieacs/service mac -> customer_id)
  const customers = await db.query<{ id: number; full_name: string }>(
    `SELECT id, full_name FROM customers WHERE COALESCE(is_deleted, 0) = 0`
  );
  const customerByName = new Map<string, number>();
  for (const c of customers) {
    if (c.full_name?.trim()) customerByName.set(c.full_name.trim().toLowerCase(), c.id);
  }
  const customerByMac = new Map<string, number>();
  const serviceRows = await db.query<{ customer_id: number; pppoe_username: string; mac_address: string }>(
    `SELECT customer_id, COALESCE(pppoe_username, '') as pppoe_username, COALESCE(mac_address, '') as mac_address
     FROM customer_services
     WHERE customer_id IS NOT NULL`
  );
  for (const s of serviceRows) {
    if (s.pppoe_username?.trim()) customerByName.set(s.pppoe_username.trim().toLowerCase(), s.customer_id);
    const sm = normalizeMacAddress(s.mac_address);
    if (sm) customerByMac.set(sm, s.customer_id);
  }
  const genieMacRows = await db.query<{ mac_address: string; customer_id: number }>(
    `SELECT mac_address, customer_id FROM genieacs_devices WHERE customer_id IS NOT NULL AND mac_address != ''`
  );
  for (const g of genieMacRows) {
    const nm = normalizeMacAddress(g.mac_address);
    if (nm) customerByMac.set(nm, g.customer_id);
  }

  const thresholds = {
    rx_low_threshold: Number(olt.rx_low_threshold ?? -24),
    rx_too_low_threshold: Number(olt.rx_too_low_threshold ?? -26),
    rx_too_strong_threshold: Number(olt.rx_too_strong_threshold ?? -8),
  };

  await db.transaction(async () => {
    for (const onu of res.allOnus) {
      const quality = classifyRxSignal(onu.status, onu.rx_power_dbm, thresholds);
      const matchedCustId =
        (onu.mac_address ? customerByMac.get(onu.mac_address) : undefined) ??
        (onu.name ? customerByName.get(onu.name.trim().toLowerCase()) : undefined) ??
        null;

      await db.run(
        `INSERT INTO olt_onus (
          olt_id, pon_port, onu_id, name, mac_address, status, status_raw,
          version, chip_id, port_number, distance_m, temperature_c,
          tx_power_dbm, rx_power_dbm, signal_quality, customer_id,
          last_seen_at, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,
          $8,$9,$10,$11,$12,
          $13,$14,$15,$16,
          $17,CURRENT_TIMESTAMP
        )
        ON CONFLICT(olt_id, onu_id) DO UPDATE SET
          pon_port = excluded.pon_port,
          name = excluded.name,
          mac_address = excluded.mac_address,
          status = excluded.status,
          status_raw = excluded.status_raw,
          version = excluded.version,
          chip_id = excluded.chip_id,
          port_number = excluded.port_number,
          distance_m = excluded.distance_m,
          temperature_c = excluded.temperature_c,
          tx_power_dbm = excluded.tx_power_dbm,
          rx_power_dbm = excluded.rx_power_dbm,
          signal_quality = excluded.signal_quality,
          customer_id = COALESCE(olt_onus.customer_id, excluded.customer_id),
          last_seen_at = CASE WHEN excluded.status = 'online' THEN excluded.last_seen_at ELSE olt_onus.last_seen_at END,
          updated_at = CURRENT_TIMESTAMP`,
        [
          olt.id,
          onu.pon_port,
          onu.onu_id,
          onu.name,
          onu.mac_address,
          onu.status,
          onu.status_raw,
          onu.version,
          onu.chip_id,
          onu.port_number,
          onu.distance_m,
          onu.temperature_c,
          onu.tx_power_dbm,
          onu.rx_power_dbm,
          quality,
          matchedCustId,
          onu.status === 'online' ? nowIso : null,
        ]
      );
    }

    // Remove ONUs from successfully fetched PON ports that are no longer reported on the OLT
    const succeededPorts = res.ponResults.filter((p) => p.ok && p.onus.length > 0).map((p) => p.ponPort);
    for (const ponPort of succeededPorts) {
      const keepIds = res.allOnus.filter((o) => o.pon_port === ponPort).map((o) => o.onu_id);
      if (keepIds.length > 0) {
        const placeholders = keepIds.map((_, i) => `$${i + 3}`).join(',');
        await db.run(
          `DELETE FROM olt_onus WHERE olt_id = $1 AND pon_port = $2 AND onu_id NOT IN (${placeholders})`,
          [olt.id, ponPort, ...keepIds]
        );
      }
    }
  });

  const stats = await db.queryOne<{ total: number; online: number }>(
    `SELECT COUNT(*) as total, SUM(CASE WHEN status = 'online' THEN 1 ELSE 0 END) as online
     FROM olt_onus WHERE olt_id = $1`,
    [olt.id]
  );
  const totalOnus = Number(stats?.total || 0);
  const onlineOnus = Number(stats?.online || 0);
  const offlineOnus = Math.max(0, totalOnus - onlineOnus);

  await db.run(
    `UPDATE olt_devices SET
       last_sync_at = $1,
       last_sync_status = 'ok',
       last_sync_message = $2,
       last_sync_duration_ms = $3,
       total_onus = $4,
       online_onus = $5,
       offline_onus = $6,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = $7`,
    [nowIso, res.message.slice(0, 400), res.durationMs, totalOnus, onlineOnus, offlineOnus, olt.id]
  );

  return {
    ok: true,
    totalOnus,
    onlineOnus,
    offlineOnus,
    durationMs: res.durationMs,
    message: res.message,
  };
}

export type OnuConfigOperation = 'nonOp' | 'rebootOp' | 'activeOp' | 'noactiveOp' | 'restoreOp';

export interface OnuDetailResult {
  ok: boolean;
  fetchedLive: boolean;
  onuId: string;
  ponPort: string;
  macAddress: string;
  name: string;
  status: 'online' | 'offline' | 'unknown';
  statusRaw: string;
  version: string;
  chipId: string;
  portNumber: string;
  temperatureC: number | null;
  voltageV: number | null;
  currentMa: number | null;
  txPowerDbm: number | null;
  rxPowerDbm: number | null;
  error?: string;
}

const VALID_ONU_ID_RE = /^\d{1,2}\/\d{1,2}\/\d{1,2}:\d{1,4}$/;
const VALID_PON_PORT_RE = /^\d{1,2}\/\d{1,2}\/\d{1,2}$/;

async function createOltSession(olt: OltDeviceRow): Promise<{
  baseUrl: string;
  timeoutMs: number;
  session: HttpSessionState;
  error?: string;
}> {
  const baseUrl = normalizeOltBaseUrl(olt.host);
  const timeoutMs = Math.max(3000, Math.min(30000, Number(olt.timeout_ms || 12000)));
  const username = String(olt.username || '').trim();
  const password = olt.password_enc ? decryptSecret(olt.password_enc) : '';

  const session: HttpSessionState = {
    authHeader:
      (olt.auth_mode === 'basic' || olt.auth_mode === 'auto') && username
        ? `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
        : null,
    cookieHeader: null,
    authUsed:
      olt.auth_mode === 'none'
        ? 'none'
        : olt.auth_mode === 'form'
          ? 'form'
          : 'basic',
  };

  if (olt.auth_mode === 'form' && username) {
    const loginRes = await attemptFormLogin(baseUrl, username, password, olt.login_path, timeoutMs);
    if (loginRes.ok && loginRes.cookieHeader) {
      session.cookieHeader = loginRes.cookieHeader;
      session.authHeader = null;
      session.authUsed = 'form';
    } else {
      return {
        baseUrl,
        timeoutMs,
        session,
        error: 'Login form OLT gagal. Periksa username, password, atau path login OLT.',
      };
    }
  }

  return { baseUrl, timeoutMs, session };
}

function parseJsNamedArray(html: string, varName: string): string[] {
  const re = new RegExp(`var\\s+${varName}\\s*=\\s*(?:new\\s+Array\\s*\\(|\\[)([\\s\\S]*?)(?:\\)\\s*;|\\])`, 'i');
  const m = html.match(re);
  if (!m) return [];
  return tokenizeJsValues(m[1]);
}

export async function fetchOnuDetailFromOlt(
  olt: OltDeviceRow,
  ponPort: string,
  onuId: string
): Promise<OnuDetailResult> {
  const empty: OnuDetailResult = {
    ok: false,
    fetchedLive: false,
    onuId,
    ponPort,
    macAddress: '',
    name: '',
    status: 'unknown',
    statusRaw: '',
    version: '',
    chipId: '',
    portNumber: '',
    temperatureC: null,
    voltageV: null,
    currentMa: null,
    txPowerDbm: null,
    rxPowerDbm: null,
  };

  if (!VALID_ONU_ID_RE.test(onuId) || !VALID_PON_PORT_RE.test(ponPort)) {
    return { ...empty, error: 'Format ONU ID atau PON port tidak valid' };
  }

  try {
    const { baseUrl, timeoutMs, session, error } = await createOltSession(olt);
    if (error) return { ...empty, error };

    const username = String(olt.username || '').trim();
    const password = olt.password_enc ? decryptSecret(olt.password_enc) : '';
    const url = `${baseUrl}/onuConfig.asp?onuno=${encodeURIComponent(onuId)}&oltponno=${encodeURIComponent(ponPort)}`;
    let page = await fetchOltPage(url, session, timeoutMs);

    if (
      olt.auth_mode === 'auto' &&
      session.authUsed !== 'form' &&
      (page.status === 401 || page.status === 403 || looksLikeLoginPage(page.text)) &&
      username
    ) {
      const loginRes = await attemptFormLogin(baseUrl, username, password, olt.login_path, timeoutMs);
      if (loginRes.ok && loginRes.cookieHeader) {
        session.cookieHeader = loginRes.cookieHeader;
        session.authHeader = null;
        session.authUsed = 'form';
        page = await fetchOltPage(url, session, timeoutMs);
      }
    }

    if (page.status < 200 || page.status >= 300) {
      return { ...empty, error: `OLT merespons HTTP ${page.status}` };
    }
    if (looksLikeLoginPage(page.text)) {
      return { ...empty, error: 'Autentikasi OLT gagal saat membuka detail ONU' };
    }

    const onuinfo = parseJsNamedArray(page.text, 'onuinfo');
    const opm = parseJsNamedArray(page.text, 'onuOpmInfo');
    if (onuinfo.length < 4 && opm.length < 6) {
      return { ...empty, error: 'Format halaman detail ONU tidak dikenali' };
    }

    const statusRaw = String(onuinfo[3] || '').trim();
    return {
      ok: true,
      fetchedLive: true,
      onuId,
      ponPort,
      macAddress: normalizeMacAddress(onuinfo[2] || ''),
      name: String(onuinfo[1] || '').trim().slice(0, 120),
      status: normalizeStatusValue(statusRaw),
      statusRaw: statusRaw.slice(0, 40),
      version: String(onuinfo[4] || '').trim().slice(0, 40),
      chipId: String(onuinfo[5] || '').trim().slice(0, 40),
      portNumber: String(onuinfo[6] || '').trim().slice(0, 20),
      temperatureC: opm.length >= 2 ? parseOptionalNumber(opm[1]) : null,
      voltageV: opm.length >= 3 ? parseOptionalNumber(opm[2]) : null,
      currentMa: opm.length >= 4 ? parseOptionalNumber(opm[3]) : null,
      txPowerDbm: opm.length >= 5 ? parseOptionalNumber(opm[4]) : null,
      rxPowerDbm: opm.length >= 6 ? parseOptionalNumber(opm[5]) : null,
    };
  } catch (err) {
    return { ...empty, error: err instanceof Error ? err.message : 'Gagal membaca detail ONU dari OLT' };
  }
}

export async function applyOnuConfigToOlt(
  olt: OltDeviceRow,
  onuId: string,
  onuName: string,
  operation: OnuConfigOperation
): Promise<{ ok: boolean; httpStatus: number; message: string }> {
  if (!VALID_ONU_ID_RE.test(onuId)) {
    return { ok: false, httpStatus: 0, message: 'Format ONU ID tidak valid' };
  }
  const cleanName = String(onuName || '').trim().slice(0, 30);
  if (!cleanName) {
    return { ok: false, httpStatus: 0, message: 'Nama ONU tidak boleh kosong' };
  }
  if (/[^a-zA-Z0-9 _.\-()/@#:]/.test(cleanName)) {
    return { ok: false, httpStatus: 0, message: 'Nama ONU mengandung karakter yang tidak diizinkan oleh OLT' };
  }
  const allowedOps: OnuConfigOperation[] = ['nonOp', 'rebootOp', 'activeOp', 'noactiveOp', 'restoreOp'];
  if (!allowedOps.includes(operation)) {
    return { ok: false, httpStatus: 0, message: 'Operasi ONU tidak valid' };
  }

  const { baseUrl, timeoutMs, session, error } = await createOltSession(olt);
  if (error) return { ok: false, httpStatus: 0, message: error };

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Referer: `${baseUrl}/onuConfig.asp?onuno=${encodeURIComponent(onuId)}&oltponno=${encodeURIComponent(onuId.split(':')[0])}`,
  };
  if (session.authHeader) headers.Authorization = session.authHeader;
  if (session.cookieHeader) headers.Cookie = session.cookieHeader;

  const body = new URLSearchParams({
    onuId,
    onuName: cleanName,
    onuOperation: operation,
  }).toString();

  const resp = await fetch(`${baseUrl}/goform/setOnu`, {
    method: 'POST',
    headers,
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(Math.min(15000, timeoutMs)),
  });

  if (resp.status === 401 || resp.status === 403) {
    return { ok: false, httpStatus: resp.status, message: `Autentikasi OLT ditolak (HTTP ${resp.status})` };
  }
  if (resp.status >= 400) {
    return { ok: false, httpStatus: resp.status, message: `OLT menolak perintah (HTTP ${resp.status})` };
  }

  const opLabel: Record<OnuConfigOperation, string> = {
    nonOp: 'Nama ONU diperbarui',
    rebootOp: 'Perintah Reboot dikirim',
    activeOp: 'Perintah Enable dikirim',
    noactiveOp: 'Perintah Disable dikirim',
    restoreOp: 'Perintah Restore dikirim',
  };
  return {
    ok: true,
    httpStatus: resp.status,
    message: `${opLabel[operation]} untuk ONU ${onuId}.`,
  };
}

function normalizeMatchKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export async function autoLinkOltOnusToCustomers(): Promise<{
  ok: boolean;
  linkedCount: number;
  remainingUnlinked: number;
}> {
  const customers = await db.query<{ id: number; full_name: string }>(
    `SELECT id, full_name FROM customers WHERE COALESCE(is_deleted, 0) = 0`
  );
  const byExactName = new Map<string, number>();
  const byNormName = new Map<string, number | 'ambiguous'>();
  for (const c of customers) {
    const exact = String(c.full_name || '').trim().toLowerCase();
    if (exact && !byExactName.has(exact)) byExactName.set(exact, c.id);
    const norm = normalizeMatchKey(exact);
    if (norm.length >= 4) {
      byNormName.set(norm, byNormName.has(norm) ? 'ambiguous' : c.id);
    }
  }

  const byMac = new Map<string, number>();
  const byPppoe = new Map<string, number>();
  const services = await db.query<{ customer_id: number; pppoe_username: string; mac_address: string }>(
    `SELECT customer_id, COALESCE(pppoe_username, '') as pppoe_username, COALESCE(mac_address, '') as mac_address
     FROM customer_services WHERE customer_id IS NOT NULL`
  );
  for (const s of services) {
    const pp = String(s.pppoe_username || '').trim().toLowerCase();
    if (pp) byPppoe.set(pp, s.customer_id);
    const mac = normalizeMacAddress(s.mac_address);
    if (mac) byMac.set(mac, s.customer_id);
  }
  const genieRows = await db.query<{ mac_address: string; customer_id: number }>(
    `SELECT mac_address, customer_id FROM genieacs_devices WHERE customer_id IS NOT NULL AND mac_address != ''`
  );
  for (const g of genieRows) {
    const mac = normalizeMacAddress(g.mac_address);
    if (mac) byMac.set(mac, g.customer_id);
  }

  const unlinked = await db.query<{ id: number; name: string; mac_address: string }>(
    `SELECT id, name, mac_address FROM olt_onus WHERE customer_id IS NULL`
  );

  let linkedCount = 0;
  for (const onu of unlinked) {
    const macKey = normalizeMacAddress(onu.mac_address);
    const exactName = String(onu.name || '').trim().toLowerCase();
    const normName = normalizeMatchKey(exactName);

    let matchedId: number | undefined;
    if (macKey && byMac.has(macKey)) {
      matchedId = byMac.get(macKey);
    } else if (exactName && byPppoe.has(exactName)) {
      matchedId = byPppoe.get(exactName);
    } else if (exactName && byExactName.has(exactName)) {
      matchedId = byExactName.get(exactName);
    } else if (normName.length >= 4) {
      const candidate = byNormName.get(normName);
      if (typeof candidate === 'number') matchedId = candidate;
    }

    if (matchedId) {
      await db.run('UPDATE olt_onus SET customer_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [
        matchedId,
        onu.id,
      ]);
      linkedCount += 1;
    }
  }

  return {
    ok: true,
    linkedCount,
    remainingUnlinked: Math.max(0, unlinked.length - linkedCount),
  };
}

export async function runOltAutoSyncTick(): Promise<void> {
  if (oltSyncInFlight) return;
  oltSyncInFlight = true;
  try {
    const olts = await db.query<OltDeviceRow>(
      `SELECT * FROM olt_devices WHERE enabled = 1 AND auto_sync_enabled = 1`
    );
    const nowMs = Date.now();
    for (const olt of olts) {
      const intervalMs = Math.max(1, Number(olt.sync_interval_minutes || 5)) * 60000;
      const lastMs = olt.last_sync_at ? Date.parse(olt.last_sync_at) : 0;
      if (!lastMs || nowMs - lastMs >= intervalMs) {
        await syncOltOnusNow(olt.id).catch((err) => {
          console.warn(`[OLT Sync] Error syncing OLT #${olt.id}:`, err instanceof Error ? err.message : err);
        });
      }
    }
  } finally {
    oltSyncInFlight = false;
  }
}
