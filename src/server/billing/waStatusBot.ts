import { db } from '../db/index.ts';
import { formatRupiahServer, formatTanggalIndonesiaServer } from './billingEngine.ts';
import { syncCustomersMikrotikStatus } from './mikrotikBillingAdapter.ts';

export interface WaStatusBotConfig {
  enabled: boolean;
  whitelist_phones: string[];
  allow_sync_command: boolean;
  list_limit: number;
  cooldown_seconds: number;
}

export const DEFAULT_WA_STATUS_BOT_CONFIG: WaStatusBotConfig = {
  enabled: false,
  whitelist_phones: [],
  allow_sync_command: true,
  list_limit: 15,
  cooldown_seconds: 2,
};

const SETTINGS_KEY = 'whatsapp_status_bot_config';
let isSyncCommandRunning = false;

function normalizePhone(raw: string): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

export function parseWhitelistPhones(input: unknown): string[] {
  const rawItems: string[] = Array.isArray(input)
    ? input.map((v) => String(v ?? ''))
    : typeof input === 'string'
      ? input.split(/[\n,;]+/)
      : [];

  const unique = new Set<string>();
  for (const item of rawItems) {
    const cleaned = normalizePhone(item.trim());
    if (cleaned.length >= 8 && cleaned.length <= 16) {
      unique.add(cleaned);
    }
  }
  return Array.from(unique);
}

export async function getWaStatusBotConfig(): Promise<WaStatusBotConfig> {
  const row = await db.queryOne<{ value: string }>(
    'SELECT value FROM system_settings WHERE key = $1',
    [SETTINGS_KEY]
  );
  if (!row?.value) {
    return { ...DEFAULT_WA_STATUS_BOT_CONFIG, whitelist_phones: [] };
  }
  try {
    const parsed = JSON.parse(row.value) as Partial<WaStatusBotConfig>;
    const limitRaw = Number(parsed.list_limit);
    const cooldownRaw = Number(parsed.cooldown_seconds);
    return {
      enabled: Boolean(parsed.enabled),
      whitelist_phones: parseWhitelistPhones(parsed.whitelist_phones),
      allow_sync_command:
        parsed.allow_sync_command !== undefined
          ? Boolean(parsed.allow_sync_command)
          : DEFAULT_WA_STATUS_BOT_CONFIG.allow_sync_command,
      list_limit: Number.isFinite(limitRaw)
        ? Math.min(40, Math.max(5, Math.round(limitRaw)))
        : DEFAULT_WA_STATUS_BOT_CONFIG.list_limit,
      cooldown_seconds: Number.isFinite(cooldownRaw)
        ? Math.min(30, Math.max(0, Math.round(cooldownRaw)))
        : DEFAULT_WA_STATUS_BOT_CONFIG.cooldown_seconds,
    };
  } catch {
    return { ...DEFAULT_WA_STATUS_BOT_CONFIG, whitelist_phones: [] };
  }
}

export async function updateWaStatusBotConfig(
  patch: Partial<WaStatusBotConfig> & { whitelist_phones?: unknown }
): Promise<WaStatusBotConfig> {
  const current = await getWaStatusBotConfig();
  const next: WaStatusBotConfig = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
    whitelist_phones:
      patch.whitelist_phones !== undefined
        ? parseWhitelistPhones(patch.whitelist_phones)
        : current.whitelist_phones,
    allow_sync_command:
      patch.allow_sync_command !== undefined
        ? Boolean(patch.allow_sync_command)
        : current.allow_sync_command,
    list_limit:
      patch.list_limit !== undefined
        ? Math.min(40, Math.max(5, Math.round(Number(patch.list_limit) || current.list_limit)))
        : current.list_limit,
    cooldown_seconds:
      patch.cooldown_seconds !== undefined
        ? Math.min(30, Math.max(0, Math.round(Number(patch.cooldown_seconds) || 0)))
        : current.cooldown_seconds,
  };

  const serialized = JSON.stringify(next);
  const existing = await db.queryOne<{ key: string }>(
    'SELECT key FROM system_settings WHERE key = $1',
    [SETTINGS_KEY]
  );
  if (existing) {
    await db.run(
      'UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = $2',
      [serialized, SETTINGS_KEY]
    );
  } else {
    await db.run(
      "INSERT INTO system_settings (key, value, description) VALUES ($1, $2, 'Konfigurasi bot cek status pelanggan via chat WhatsApp khusus whitelist Admin/Teknisi')",
      [SETTINGS_KEY, serialized]
    );
  }
  return next;
}

export function isWhitelistedWaSender(candidates: string[], whitelist: string[]): boolean {
  if (!whitelist.length || !candidates.length) return false;
  const whitelistSet = new Set(whitelist.map((p) => normalizePhone(p)).filter(Boolean));
  for (const raw of candidates) {
    const norm = normalizePhone(raw);
    if (norm && whitelistSet.has(norm)) return true;
  }
  return false;
}

export function extractIncomingWaText(rawMessage: Record<string, unknown> | null | undefined): string {
  if (!rawMessage || typeof rawMessage !== 'object') return '';
  let msg: Record<string, unknown> = rawMessage;

  // Unwrap ephemeral / viewOnce wrappers from Baileys
  for (let i = 0; i < 3; i++) {
    const ephemeral = msg.ephemeralMessage as { message?: Record<string, unknown> } | undefined;
    const viewOnce = msg.viewOnceMessage as { message?: Record<string, unknown> } | undefined;
    const viewOnceV2 = msg.viewOnceMessageV2 as { message?: Record<string, unknown> } | undefined;
    const docCaption = msg.documentWithCaptionMessage as { message?: Record<string, unknown> } | undefined;
    const inner = ephemeral?.message || viewOnce?.message || viewOnceV2?.message || docCaption?.message;
    if (inner && typeof inner === 'object') {
      msg = inner;
    } else {
      break;
    }
  }

  if (typeof msg.conversation === 'string' && msg.conversation.trim()) {
    return msg.conversation.trim();
  }
  const ext = msg.extendedTextMessage as { text?: string } | undefined;
  if (typeof ext?.text === 'string' && ext.text.trim()) {
    return ext.text.trim();
  }
  const img = msg.imageMessage as { caption?: string } | undefined;
  if (typeof img?.caption === 'string' && img.caption.trim()) {
    return img.caption.trim();
  }
  const vid = msg.videoMessage as { caption?: string } | undefined;
  if (typeof vid?.caption === 'string' && vid.caption.trim()) {
    return vid.caption.trim();
  }
  const btn = msg.buttonsResponseMessage as { selectedDisplayText?: string } | undefined;
  if (typeof btn?.selectedDisplayText === 'string' && btn.selectedDisplayText.trim()) {
    return btn.selectedDisplayText.trim();
  }
  const list = msg.listResponseMessage as { title?: string } | undefined;
  if (typeof list?.title === 'string' && list.title.trim()) {
    return list.title.trim();
  }
  const tplBtn = msg.templateButtonReplyMessage as { selectedDisplayText?: string } | undefined;
  if (typeof tplBtn?.selectedDisplayText === 'string' && tplBtn.selectedDisplayText.trim()) {
    return tplBtn.selectedDisplayText.trim();
  }
  return '';
}

function getTimeZone(): string {
  return process.env.BILLING_TZ || process.env.TZ || 'Asia/Jakarta';
}

function formatLocalDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return (
      new Intl.DateTimeFormat('id-ID', {
        timeZone: getTimeZone(),
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(d) + ' WIB'
    );
  } catch {
    return d.toLocaleString('id-ID');
  }
}

function formatNowTimestamp(): string {
  try {
    return (
      new Intl.DateTimeFormat('id-ID', {
        timeZone: getTimeZone(),
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date()) + ' WIB'
    );
  } catch {
    return new Date().toLocaleString('id-ID');
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case 'active':
      return 'Aktif';
    case 'isolated':
      return 'Terisolir';
    case 'suspended':
      return 'Ditangguhkan';
    case 'inactive':
      return 'Nonaktif';
    default:
      return status || '-';
  }
}

function connLabel(conn: string): string {
  switch (conn) {
    case 'online':
      return 'Online';
    case 'offline':
      return 'Offline';
    default:
      return 'Belum Tersinkron';
  }
}

function serviceLabel(type: string | null | undefined): string {
  switch (type) {
    case 'pppoe':
      return 'PPPoE';
    case 'static_ip':
      return 'IP Static';
    case 'hotspot':
      return 'Hotspot';
    default:
      return '-';
  }
}

function getHelpMessage(allowSync: boolean): string {
  const lines = [
    '*Bot Cek Status Pelanggan (Admin/Teknisi)*',
    '',
    'Daftar perintah yang tersedia:',
    '• *CEK* / *RINGKASAN* — ringkasan total online, offline & isolir',
    '• *OFFLINE* _[cabang/area]_ — daftar pelanggan offline',
    '• *ONLINE* _[cabang/area]_ — daftar pelanggan online',
    '• *ISOLIR* _[cabang/area]_ — daftar pelanggan terisolir',
    '• *CARI* `<nama/kode/pppoe/ip>` — detail 1 pelanggan & tagihan',
    '• *CABANG* `<nama cabang>` — ringkasan khusus 1 cabang',
  ];
  if (allowSync) {
    lines.push('• *SINKRON* — tarik ulang status live dari MikroTik');
  }
  lines.push('• *HELP* — tampilkan panduan perintah ini');
  lines.push('');
  lines.push('_Contoh: OFFLINE Mitra Land  |  CARI budi_');
  return lines.join('\n');
}

export interface ParsedWaBotCommand {
  command: 'summary' | 'offline' | 'online' | 'isolated' | 'search' | 'branch' | 'sync' | 'help';
  arg: string;
}

export function parseWaBotCommand(rawText: string): ParsedWaBotCommand | null {
  const cleaned = String(rawText || '').trim().replace(/^[/!#]+/, '').trim();
  if (!cleaned) return null;

  const firstSpace = cleaned.search(/\s/);
  const head = (firstSpace === -1 ? cleaned : cleaned.slice(0, firstSpace)).toLowerCase();
  const arg = firstSpace === -1 ? '' : cleaned.slice(firstSpace + 1).trim();

  if (head === 'cek' || head === 'status') {
    if (arg) return { command: 'search', arg };
    return { command: 'summary', arg: '' };
  }
  if (head === 'ringkasan' || head === 'summary' || head === 'rekap') {
    return { command: 'summary', arg: '' };
  }
  if (head === 'offline' || head === 'off') {
    return { command: 'offline', arg };
  }
  if (head === 'online' || head === 'on') {
    return { command: 'online', arg };
  }
  if (head === 'isolir' || head === 'isolated' || head === 'terisolir') {
    return { command: 'isolated', arg };
  }
  if (head === 'cari' || head === 'find' || head === 'detail') {
    return { command: 'search', arg };
  }
  if (head === 'cabang' || head === 'branch') {
    return { command: 'branch', arg };
  }
  if (head === 'sinkron' || head === 'sync' || head === 'refresh') {
    return { command: 'sync', arg: '' };
  }
  if (head === 'help' || head === 'menu' || head === 'bantuan' || head === 'cmd' || head === 'perintah') {
    return { command: 'help', arg: '' };
  }
  return null;
}

async function buildSummaryReply(branchFilter?: { id: number; name: string }): Promise<string> {
  const where: string[] = ['c.is_deleted = 0'];
  const params: unknown[] = [];
  if (branchFilter) {
    params.push(branchFilter.id);
    where.push(`c.branch_id = $${params.length}`);
  }
  const whereSql = where.join(' AND ');

  const stats = await db.queryOne<{
    total: number;
    online: number;
    offline: number;
    unknown: number;
    active: number;
    isolated: number;
    inactive: number;
    pppoe: number;
    static_ip: number;
    hotspot: number;
    unpaid_customers: number;
  }>(
    `SELECT
       COUNT(*) as total,
       SUM(CASE WHEN c.connection_status = 'online' THEN 1 ELSE 0 END) as online,
       SUM(CASE WHEN c.connection_status = 'offline' THEN 1 ELSE 0 END) as offline,
       SUM(CASE WHEN c.connection_status = 'unknown' OR c.connection_status IS NULL THEN 1 ELSE 0 END) as unknown,
       SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) as active,
       SUM(CASE WHEN c.status = 'isolated' THEN 1 ELSE 0 END) as isolated,
       SUM(CASE WHEN c.status IN ('inactive', 'suspended') THEN 1 ELSE 0 END) as inactive,
       SUM(CASE WHEN cs.service_type = 'pppoe' THEN 1 ELSE 0 END) as pppoe,
       SUM(CASE WHEN cs.service_type = 'static_ip' THEN 1 ELSE 0 END) as static_ip,
       SUM(CASE WHEN cs.service_type = 'hotspot' THEN 1 ELSE 0 END) as hotspot,
       SUM(CASE WHEN c.payment_status IN ('unpaid', 'partial', 'overdue') THEN 1 ELSE 0 END) as unpaid_customers
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     WHERE ${whereSql}`,
    params
  );

  const title = branchFilter
    ? `*Ringkasan Cabang: ${branchFilter.name}*`
    : '*Ringkasan Status Pelanggan*';

  const lines = [
    title,
    `Total Pelanggan: *${Number(stats?.total || 0)}*`,
    '',
    '*Status Koneksi:*',
    `• Online: *${Number(stats?.online || 0)}*`,
    `• Offline: *${Number(stats?.offline || 0)}*`,
  ];
  const unknownCount = Number(stats?.unknown || 0);
  if (unknownCount > 0) {
    lines.push(`• Belum Tersinkron: *${unknownCount}*`);
  }

  lines.push(
    '',
    '*Status Akun:*',
    `• Aktif: *${Number(stats?.active || 0)}*`,
    `• Terisolir: *${Number(stats?.isolated || 0)}*`,
    `• Nonaktif/Suspend: *${Number(stats?.inactive || 0)}*`,
    `• Belum Lunas: *${Number(stats?.unpaid_customers || 0)}*`,
    '',
    '*Jenis Layanan:*',
    `• PPPoE: ${Number(stats?.pppoe || 0)} | IP Static: ${Number(stats?.static_ip || 0)} | Hotspot: ${Number(stats?.hotspot || 0)}`
  );

  if (branchFilter && Number(stats?.offline || 0) > 0) {
    const offlinePreview = await db.query<{ full_name: string; customer_code: string }>(
      `SELECT c.full_name, c.customer_code
       FROM customers c
       WHERE c.is_deleted = 0 AND c.branch_id = $1 AND c.connection_status = 'offline'
       ORDER BY c.full_name ASC
       LIMIT 5`,
      [branchFilter.id]
    );
    if (offlinePreview.length > 0) {
      lines.push('', '*Contoh Offline:*');
      for (const p of offlinePreview) {
        lines.push(`• ${p.full_name} (${p.customer_code})`);
      }
    }
  }

  lines.push('', `_Per ${formatNowTimestamp()} · Ketik HELP untuk daftar perintah_`);
  return lines.join('\n');
}

async function buildListReply(
  mode: 'offline' | 'online' | 'isolated',
  areaOrBranch: string,
  limit: number
): Promise<string> {
  const where: string[] = ['c.is_deleted = 0'];
  const params: unknown[] = [];

  if (mode === 'offline') {
    where.push("c.connection_status = 'offline'");
    where.push("c.status != 'inactive'");
  } else if (mode === 'online') {
    where.push("c.connection_status = 'online'");
  } else {
    where.push("c.status = 'isolated'");
  }

  const trimmedFilter = areaOrBranch.trim();
  if (trimmedFilter) {
    const pattern = `%${trimmedFilter}%`;
    params.push(pattern, pattern, pattern);
    where.push(
      `(LOWER(COALESCE(b.name, '')) LIKE LOWER($${params.length - 2}) OR LOWER(COALESCE(b.branch_code, '')) LIKE LOWER($${params.length - 1}) OR LOWER(COALESCE(c.area, '')) LIKE LOWER($${params.length}))`
    );
  }

  const whereSql = where.join(' AND ');
  const countRow = await db.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) as cnt
     FROM customers c
     LEFT JOIN branches b ON b.id = c.branch_id
     WHERE ${whereSql}`,
    params
  );
  const totalCount = Number(countRow?.cnt || 0);

  const label =
    mode === 'offline'
      ? 'Pelanggan Offline'
      : mode === 'online'
        ? 'Pelanggan Online'
        : 'Pelanggan Terisolir';
  const filterSuffix = trimmedFilter ? ` (${trimmedFilter})` : '';

  if (totalCount === 0) {
    return `*${label}${filterSuffix}*\nTidak ada data yang cocok saat ini.\n_${formatNowTimestamp()}_`;
  }

  params.push(limit);
  const rows = await db.query<{
    customer_code: string;
    full_name: string;
    area: string;
    branch_name: string | null;
    status: string;
    connection_status: string;
    service_type: string | null;
    pppoe_username: string | null;
    ip_address: string | null;
    last_online_at: string | null;
    unpaid_total: number;
  }>(
    `SELECT c.customer_code, c.full_name, c.area, b.name as branch_name,
            c.status, c.connection_status,
            cs.service_type, cs.pppoe_username, cs.ip_address, cs.last_online_at,
            COALESCE((
              SELECT SUM(i.remaining_amount)
              FROM invoices i
              WHERE i.customer_id = c.id
                AND i.is_deleted = 0
                AND i.status IN ('unpaid', 'partial', 'overdue')
                AND i.remaining_amount > 0
            ), 0) as unpaid_total
     FROM customers c
     LEFT JOIN branches b ON b.id = c.branch_id
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     WHERE ${whereSql}
     ORDER BY COALESCE(b.name, c.area, '') ASC, c.full_name ASC
     LIMIT $${params.length}`,
    params
  );

  const lines: string[] = [`*${label}${filterSuffix}* (${totalCount} pelanggan)`, ''];
  rows.forEach((r, idx) => {
    const loc = r.branch_name || r.area || '-';
    const cred = r.service_type === 'static_ip' ? r.ip_address || '-' : r.pppoe_username || r.ip_address || '-';
    if (mode === 'isolated') {
      const unpaidStr = Number(r.unpaid_total || 0) > 0 ? ` · Tagihan ${formatRupiahServer(r.unpaid_total)}` : '';
      lines.push(`${idx + 1}. *${r.full_name}* (${r.customer_code})`);
      lines.push(`   ${loc} · ${connLabel(r.connection_status)}${unpaidStr}`);
    } else if (mode === 'offline') {
      const isoTag = r.status === 'isolated' ? ' [ISOLIR]' : '';
      const lastStr = r.last_online_at ? ` · Last: ${formatLocalDateTime(r.last_online_at)}` : '';
      lines.push(`${idx + 1}. *${r.full_name}* (${r.customer_code})${isoTag}`);
      lines.push(`   ${loc} · ${cred}${lastStr}`);
    } else {
      lines.push(`${idx + 1}. *${r.full_name}* (${r.customer_code}) — ${loc} · ${cred}`);
    }
  });

  const remaining = totalCount - rows.length;
  if (remaining > 0) {
    lines.push('', `_...dan ${remaining} pelanggan lainnya. Filter per cabang: ${mode.toUpperCase()} <nama cabang>_`);
  }
  lines.push('', `_Per ${formatNowTimestamp()}_`);
  return lines.join('\n');
}

async function buildSearchReply(query: string): Promise<string> {
  const q = query.trim();
  if (!q) {
    return 'Mohon isi kata kunci pencarian.\n_Contoh: CARI budi  atau  CARI PLG-0012_';
  }
  const pattern = `%${q}%`;
  const rows = await db.query<{
    id: number;
    customer_code: string;
    full_name: string;
    area: string;
    whatsapp_number: string;
    branch_name: string | null;
    package_name: string | null;
    status: string;
    connection_status: string;
    payment_status: string;
    service_type: string | null;
    pppoe_username: string | null;
    ip_address: string | null;
    last_online_at: string | null;
    unpaid_total: number;
    unpaid_count: number;
    nearest_due_date: string | null;
  }>(
    `SELECT c.id, c.customer_code, c.full_name, c.area, c.whatsapp_number,
            b.name as branch_name, p.name as package_name,
            c.status, c.connection_status, c.payment_status,
            cs.service_type, cs.pppoe_username, cs.ip_address, cs.last_online_at,
            COALESCE((
              SELECT SUM(i.remaining_amount)
              FROM invoices i
              WHERE i.customer_id = c.id
                AND i.is_deleted = 0
                AND i.status IN ('unpaid', 'partial', 'overdue')
                AND i.remaining_amount > 0
            ), 0) as unpaid_total,
            COALESCE((
              SELECT COUNT(*)
              FROM invoices i
              WHERE i.customer_id = c.id
                AND i.is_deleted = 0
                AND i.status IN ('unpaid', 'partial', 'overdue')
                AND i.remaining_amount > 0
            ), 0) as unpaid_count,
            (
              SELECT i.due_date
              FROM invoices i
              WHERE i.customer_id = c.id
                AND i.is_deleted = 0
                AND i.status IN ('unpaid', 'partial', 'overdue')
                AND i.remaining_amount > 0
              ORDER BY i.due_date ASC
              LIMIT 1
            ) as nearest_due_date
     FROM customers c
     LEFT JOIN branches b ON b.id = c.branch_id
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE c.is_deleted = 0
       AND (
         LOWER(c.full_name) LIKE LOWER($1)
         OR LOWER(c.customer_code) LIKE LOWER($2)
         OR LOWER(COALESCE(cs.pppoe_username, '')) LIKE LOWER($3)
         OR LOWER(COALESCE(cs.ip_address, '')) LIKE LOWER($4)
         OR LOWER(COALESCE(c.whatsapp_number, '')) LIKE LOWER($5)
       )
     ORDER BY c.full_name ASC
     LIMIT 8`,
    [pattern, pattern, pattern, pattern, pattern]
  );

  if (rows.length === 0) {
    return `Pelanggan dengan kata kunci *"${q}"* tidak ditemukan.`;
  }

  if (rows.length === 1) {
    const r = rows[0];
    const credLabel = r.service_type === 'static_ip' ? 'IP Static' : r.service_type === 'hotspot' ? 'User Hotspot' : 'PPPoE';
    const credVal = r.service_type === 'static_ip' ? r.ip_address || '-' : r.pppoe_username || '-';
    const unpaidTotal = Number(r.unpaid_total || 0);
    const unpaidCount = Number(r.unpaid_count || 0);

    const lines = [
      '*Detail Pelanggan*',
      `Nama: *${r.full_name}*`,
      `Kode: ${r.customer_code}`,
      `Cabang/Area: ${r.branch_name || r.area || '-'}`,
      `WA: ${r.whatsapp_number || '-'}`,
      `Paket: ${r.package_name || '-'}`,
      `Layanan: ${serviceLabel(r.service_type)} (${credLabel}: ${credVal})`,
    ];
    if (r.ip_address && r.service_type !== 'static_ip') {
      lines.push(`IP: ${r.ip_address}`);
    }
    lines.push(
      `Status Akun: *${statusLabel(r.status)}*`,
      `Koneksi: *${connLabel(r.connection_status)}*`,
      `Terakhir Online: ${formatLocalDateTime(r.last_online_at)}`,
      unpaidTotal > 0
        ? `Tagihan Belum Lunas: *${formatRupiahServer(unpaidTotal)}* (${unpaidCount} inv)`
        : 'Tagihan Belum Lunas: *Lunas*'
    );
    if (unpaidTotal > 0 && r.nearest_due_date) {
      lines.push(`Jatuh Tempo Terdekat: ${formatTanggalIndonesiaServer(r.nearest_due_date)}`);
    }
    lines.push('', `_Per ${formatNowTimestamp()}_`);
    return lines.join('\n');
  }

  const lines = [`*Ditemukan ${rows.length} pelanggan untuk "${q}":*`, ''];
  rows.forEach((r, idx) => {
    const loc = r.branch_name || r.area || '-';
    const unpaidStr = Number(r.unpaid_total || 0) > 0 ? ` · ${formatRupiahServer(r.unpaid_total)}` : ' · Lunas';
    lines.push(`${idx + 1}. *${r.full_name}* (${r.customer_code})`);
    lines.push(`   ${loc} · ${connLabel(r.connection_status)} · ${statusLabel(r.status)}${unpaidStr}`);
  });
  lines.push('', `_Ketik kode pelanggan untuk detail lengkap, mis: CARI ${rows[0].customer_code}_`);
  return lines.join('\n');
}

async function buildBranchReply(query: string): Promise<string> {
  const q = query.trim();
  if (!q) {
    const branches = await db.query<{ name: string; branch_code: string }>(
      'SELECT name, branch_code FROM branches WHERE is_active = 1 ORDER BY name ASC LIMIT 20'
    );
    if (branches.length === 0) {
      return 'Belum ada data cabang aktif. Gunakan *CEK* untuk ringkasan semua pelanggan.';
    }
    const list = branches.map((b) => `• ${b.name} (${b.branch_code})`).join('\n');
    return `*Daftar Cabang Aktif*\n${list}\n\n_Ketik: CABANG <nama cabang>_`;
  }

  const pattern = `%${q}%`;
  const branch = await db.queryOne<{ id: number; name: string }>(
    `SELECT id, name FROM branches
     WHERE LOWER(name) LIKE LOWER($1) OR LOWER(branch_code) LIKE LOWER($2)
     ORDER BY is_active DESC, name ASC
     LIMIT 1`,
    [pattern, pattern]
  );
  if (!branch) {
    return `Cabang *"${q}"* tidak ditemukan. Ketik *CABANG* tanpa kata kunci untuk melihat daftar cabang.`;
  }
  return buildSummaryReply(branch);
}

export async function processWaStatusBotCommand(
  rawText: string,
  config: WaStatusBotConfig,
  options?: {
    previewOnly?: boolean;
    onProgress?: (msg: string) => Promise<void>;
  }
): Promise<string | null> {
  const parsed = parseWaBotCommand(rawText);
  if (!parsed) return null;

  switch (parsed.command) {
    case 'help':
      return getHelpMessage(config.allow_sync_command);
    case 'summary':
      return buildSummaryReply();
    case 'offline':
      return buildListReply('offline', parsed.arg, config.list_limit);
    case 'online':
      return buildListReply('online', parsed.arg, config.list_limit);
    case 'isolated':
      return buildListReply('isolated', parsed.arg, config.list_limit);
    case 'search':
      return buildSearchReply(parsed.arg);
    case 'branch':
      return buildBranchReply(parsed.arg);
    case 'sync': {
      if (!config.allow_sync_command) {
        return 'Perintah *SINKRON* sedang dinonaktifkan di Pengaturan WhatsApp.';
      }
      if (options?.previewOnly) {
        return '*Pratinjau Perintah SINKRON*\nSaat dikirim via WhatsApp, perintah ini akan menarik ulang status koneksi live dari router MikroTik lalu mengirim ringkasan online/offline terbaru.';
      }
      if (isSyncCommandRunning) {
        return 'Proses sinkronisasi MikroTik sedang berjalan, mohon tunggu beberapa detik lalu ketik *CEK*.';
      }
      isSyncCommandRunning = true;
      try {
        if (options?.onProgress) {
          await options.onProgress('⏳ Sedang menyinkronkan status live pelanggan dari MikroTik...');
        }
        const res = await syncCustomersMikrotikStatus({});
        const summary = await buildSummaryReply();
        const totalOffline = res.pppoeOffline + res.hotspotOffline + res.staticOffline;
        const errLine = res.errors?.length ? `\nCatatan error: ${res.errors.length} router gagal dijangkau.` : '';
        return (
          `*Sinkronisasi MikroTik Selesai*\n` +
          `Dicek: ${res.checkedCount} · PPPoE On: ${res.pppoeOnline} · Hotspot On: ${res.hotspotOnline} · Static On: ${res.staticOnline} · Offline: ${totalOffline}${errLine}\n\n` +
          summary
        );
      } catch (err) {
        return `Gagal melakukan sinkronisasi MikroTik: ${err instanceof Error ? err.message : 'kesalahan tidak diketahui'}`;
      } finally {
        isSyncCommandRunning = false;
      }
    }
  }
}
