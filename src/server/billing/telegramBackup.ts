import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db/index.ts';
import { escapeTelegramHtml, sendTelegramDocumentToChannels } from '../engine/notifications.ts';

const BACKUP_DIR = path.resolve(process.cwd(), 'data/backups');
const SETTING_KEY = 'telegram_backup_schedule';

export interface TelegramBackupSchedule {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  hour_hhmm: string;
  weekday: number; // 0 = Minggu ... 6 = Sabtu
  channel_id: number | null;
  keep_files: number;
  last_sent_key: string;
  last_sent_at: string | null;
  last_error: string;
}

export const DEFAULT_TELEGRAM_BACKUP_SCHEDULE: TelegramBackupSchedule = {
  enabled: false,
  frequency: 'daily',
  hour_hhmm: '02:00',
  weekday: 0,
  channel_id: null,
  keep_files: 14,
  last_sent_key: '',
  last_sent_at: null,
  last_error: '',
};

let backupInFlight = false;

export async function getTelegramBackupSchedule(): Promise<TelegramBackupSchedule> {
  const row = await db.queryOne<{ value: string }>(
    'SELECT value FROM system_settings WHERE key = $1',
    [SETTING_KEY]
  );
  if (!row?.value) return { ...DEFAULT_TELEGRAM_BACKUP_SCHEDULE };
  try {
    const parsed = JSON.parse(row.value) as Partial<TelegramBackupSchedule>;
    const freq = parsed.frequency === 'weekly' ? 'weekly' : 'daily';
    const hour = /^\d{2}:\d{2}$/.test(String(parsed.hour_hhmm || ''))
      ? String(parsed.hour_hhmm)
      : '02:00';
    const wdRaw = Number(parsed.weekday);
    const keepRaw = Number(parsed.keep_files);
    return {
      enabled: Boolean(parsed.enabled),
      frequency: freq,
      hour_hhmm: hour,
      weekday: Number.isFinite(wdRaw) ? Math.min(6, Math.max(0, Math.round(wdRaw))) : 0,
      channel_id:
        parsed.channel_id && Number(parsed.channel_id) > 0 ? Number(parsed.channel_id) : null,
      keep_files: Number.isFinite(keepRaw) ? Math.min(90, Math.max(3, Math.round(keepRaw))) : 14,
      last_sent_key: String(parsed.last_sent_key || ''),
      last_sent_at: parsed.last_sent_at || null,
      last_error: String(parsed.last_error || ''),
    };
  } catch {
    return { ...DEFAULT_TELEGRAM_BACKUP_SCHEDULE };
  }
}

export async function saveTelegramBackupSchedule(
  next: TelegramBackupSchedule
): Promise<TelegramBackupSchedule> {
  const serialized = JSON.stringify(next);
  const exists = await db.queryOne<{ key: string }>(
    'SELECT key FROM system_settings WHERE key = $1',
    [SETTING_KEY]
  );
  if (exists) {
    await db.run(
      'UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = $2',
      [serialized, SETTING_KEY]
    );
  } else {
    await db.run(
      `INSERT INTO system_settings (key, value, description)
       VALUES ($1, $2, 'Jadwal backup database otomatis ke Telegram')`,
      [SETTING_KEY, serialized]
    );
  }
  return next;
}

export async function createAndSendTelegramBackup(params: {
  type: 'auto' | 'manual';
  actor: string;
  channelId?: number | null;
  keepFiles?: number;
}): Promise<{
  ok: boolean;
  backupId: number;
  backupName: string;
  sizeBytes: number;
  sentCount: number;
  errors: string[];
}> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `khalifa-backup-${params.type}-${stamp}.json`;
  const filePath = path.join(BACKUP_DIR, fileName);

  const payload = {
    createdAt: new Date().toISOString(),
    createdBy: params.actor,
    type: params.type,
    tables: {
      billing_settings: await db.query('SELECT * FROM billing_settings'),
      packages: await db.query('SELECT * FROM packages'),
      branches: await db.query('SELECT id, branch_code, name, phone, address, fee_amount, restrict_cash_accounts, is_active FROM branches'),
      routers: await db.query('SELECT id, name, host, api_port, use_tls, normal_pppoe_profile, isolir_pppoe_profile, isolir_hotspot_profile, isolir_address_list, isolir_method, is_default, is_active FROM routers'),
      customers: await db.query('SELECT * FROM customers'),
      customer_services: await db.query('SELECT id, customer_id, package_id, router_id, service_type, pppoe_username, mac_address, ip_address, price_override, is_active FROM customer_services'),
      invoices: await db.query('SELECT * FROM invoices'),
      invoice_items: await db.query('SELECT * FROM invoice_items'),
      cash_accounts: await db.query('SELECT * FROM cash_accounts'),
      payments: await db.query('SELECT id, payment_number, customer_id, cash_account_id, payment_method, amount, admin_fee, total_paid, status, submitted_by_branch_id, branch_share_amount, hq_net_amount, notes, paid_at, verified_by, is_deleted, created_at FROM payments'),
      payment_allocations: await db.query('SELECT * FROM payment_allocations'),
      expenses: await db.query('SELECT * FROM expenses'),
      reseller_settlements: await db.query('SELECT * FROM reseller_settlements'),
      isolation_logs: await db.query('SELECT * FROM isolation_logs ORDER BY id DESC LIMIT 500'),
      whatsapp_templates: await db.query('SELECT * FROM whatsapp_templates'),
    },
  };

  const json = JSON.stringify(payload, null, 2);
  const buffer = Buffer.from(json, 'utf8');
  fs.writeFileSync(filePath, buffer);
  const sizeBytes = buffer.byteLength;

  const ins = await db.run(
    `INSERT INTO backups (backup_name, backup_type, size_bytes, file_path, created_by)
     VALUES ($1, $2, $3, $4, $5)`,
    [fileName, params.type, sizeBytes, fileName, params.actor]
  );

  // Prune old auto backups from disk to prevent unbounded storage growth
  const keepCount = Math.max(3, Math.min(90, Math.round(params.keepFiles ?? 14)));
  try {
    const autoRows = await db.query<{ id: number; file_path: string }>(
      "SELECT id, file_path FROM backups WHERE backup_type = 'auto' ORDER BY id DESC"
    );
    if (autoRows.length > keepCount) {
      for (const old of autoRows.slice(keepCount)) {
        const oldFull = path.resolve(BACKUP_DIR, path.basename(old.file_path || ''));
        if (oldFull.startsWith(BACKUP_DIR) && fs.existsSync(oldFull)) {
          fs.unlinkSync(oldFull);
        }
        await db.run('DELETE FROM backups WHERE id = $1', [old.id]);
      }
    }
  } catch {
    // non-fatal cleanup error
  }

  const sizeKb = (sizeBytes / 1024).toFixed(1);
  const caption = [
    `🗄️ <b>BACKUP DATABASE (${params.type === 'auto' ? 'OTOMATIS' : 'MANUAL'})</b>`,
    `<b>File:</b> <code>${escapeTelegramHtml(fileName)}</code>`,
    `<b>Ukuran:</b> ${sizeKb} KB`,
    `<b>Pelanggan:</b> ${payload.tables.customers.length} · <b>Invoice:</b> ${payload.tables.invoices.length} · <b>Pembayaran:</b> ${payload.tables.payments.length}`,
    `<b>Waktu:</b> ${escapeTelegramHtml(new Date().toLocaleString('id-ID'))}`,
  ].join('\n');

  const sendRes = await sendTelegramDocumentToChannels({
    channelId: params.channelId ?? null,
    fileName,
    contentBuffer: buffer,
    captionHtml: caption,
  });

  return {
    ok: sendRes.sentCount > 0,
    backupId: ins.lastInsertId,
    backupName: fileName,
    sizeBytes,
    sentCount: sendRes.sentCount,
    errors: sendRes.errors,
  };
}

export async function runScheduledTelegramBackupTick(): Promise<void> {
  if (backupInFlight) return;
  try {
    const cfg = await getTelegramBackupSchedule();
    if (!cfg.enabled) return;

    const now = new Date();
    const timeZone = process.env.BILLING_TZ || process.env.TZ || 'Asia/Jakarta';
    let parts: Intl.DateTimeFormatPart[];
    try {
      parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        hour12: false,
      }).formatToParts(now);
    } catch {
      parts = new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        hour12: false,
      }).formatToParts(now);
    }
    const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value || '';
    const todayStr = `${get('year')}-${get('month')}-${get('day')}`;
    const rawHour = get('hour');
    const hhmm = `${rawHour === '24' ? '00' : rawHour}:${get('minute')}`;
    const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const localWeekday = weekdayMap[get('weekday')] ?? now.getDay();
    if (hhmm < cfg.hour_hhmm) return;
    if (cfg.frequency === 'weekly' && localWeekday !== cfg.weekday) return;

    const runKey = `${cfg.frequency}:${todayStr}:${cfg.hour_hhmm}`;
    if (cfg.last_sent_key === runKey) return;

    backupInFlight = true;
    const res = await createAndSendTelegramBackup({
      type: 'auto',
      actor: 'telegram-backup-scheduler',
      channelId: cfg.channel_id,
      keepFiles: cfg.keep_files,
    });

    await saveTelegramBackupSchedule({
      ...cfg,
      last_sent_key: res.ok ? runKey : cfg.last_sent_key,
      last_sent_at: res.ok ? new Date().toISOString() : cfg.last_sent_at,
      last_error: res.ok ? '' : res.errors.join(' | ').slice(0, 300),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menjalankan backup otomatis Telegram';
    console.error('[TelegramBackup]', msg);
  } finally {
    backupInFlight = false;
  }
}
