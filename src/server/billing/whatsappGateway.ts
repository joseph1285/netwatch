import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import pino from 'pino';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import { db } from '../db/index.ts';
import { decryptSecret } from '../crypto.ts';
import {
  extractIncomingWaText,
  getWaStatusBotConfig,
  isWhitelistedWaSender,
  parseWaBotCommand,
  processWaStatusBotCommand,
} from './waStatusBot.ts';

export interface WaSessionInfo {
  id: number;
  session_name: string;
  provider: 'baileys' | 'cloud_api';
  status: string;
  phone_number: string;
  display_name: string;
  qr_payload: string;
  qr_data_url: string;
  auto_reconnect: boolean;
  last_connected_at: string | null;
  last_error: string;
  baileys_installed: boolean;
  has_saved_creds: boolean;
}

export interface WaRateConfig {
  id: number;
  max_per_batch: number;
  delay_per_message_ms: number;
  delay_per_batch_ms: number;
  max_per_minute: number;
  max_per_hour: number;
  daily_cap: number;
  max_retries: number;
  retry_delay_sec: number;
  send_start_hour: string;
  send_end_hour: string;
  resend_cooldown_minutes: number;
  queue_paused: boolean;
  rate_limited_types: string[];
}

export const WA_MESSAGE_TYPE_KEYS = [
  'invoice',
  'pre_isolir',
  'outage',
  'payment',
  'isolir',
  'unisolir',
  'issue_report_update',
  'portal_otp',
  'manual',
] as const;

export const DEFAULT_RATE_LIMITED_TYPES: string[] = ['invoice', 'pre_isolir', 'outage'];

const VALID_WA_TYPE_SET = new Set<string>(WA_MESSAGE_TYPE_KEYS);

export function parseRateLimitedTypes(raw: unknown): string[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return [...DEFAULT_RATE_LIMITED_TYPES];
    try {
      arr = JSON.parse(raw);
    } catch {
      return [...DEFAULT_RATE_LIMITED_TYPES];
    }
  }
  if (!Array.isArray(arr)) return [...DEFAULT_RATE_LIMITED_TYPES];
  const unique = new Set<string>();
  for (const item of arr) {
    const key = String(item || '').trim();
    if (VALID_WA_TYPE_SET.has(key)) unique.add(key);
  }
  return Array.from(unique);
}

export interface WaSendResult {
  ok: boolean;
  externalId?: string;
  error?: string;
}

const AUTH_DIR = path.resolve(process.cwd(), 'data/wa_auth_khalifa');
const silentLogger = pino({ level: 'silent' });

let activeBaileysSock: WASocket | null = null;
let isConnecting = false;
let reconnectTimer: NodeJS.Timeout | null = null;
let socketGeneration = 0;

export interface WaAutoReplyConfig {
  enabled: boolean;
  cooldown_hours: number;
  delay_seconds: number;
  template_message: string;
}

export const DEFAULT_WA_AUTO_REPLY_CONFIG: WaAutoReplyConfig = {
  enabled: true,
  cooldown_hours: 12,
  delay_seconds: 3,
  template_message:
    'Mohon maaf, ini adalah nomor bot server otomatis (*{{isp_name}}*) yang tidak menerima pesan masuk.\n\nSilakan hubungi Admin kami melalui WhatsApp:\n📞 {{admin_phone}}\n🔗 https://wa.me/{{admin_wa_link}}\n\nTerima kasih 🙏',
};

const autoReplyLastSentMap = new Map<string, number>();
const statusBotLastSentMap = new Map<string, number>();

function hasSavedBaileysCreds(): boolean {
  try {
    return fs.existsSync(path.join(AUTH_DIR, 'creds.json'));
  } catch {
    return false;
  }
}

function clearSavedBaileysAuth(): void {
  try {
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
  } catch (err) {
    console.warn('[WA Baileys] Gagal menghapus folder kredensial lama:', err);
  }
}

function cleanupActiveSocket(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (activeBaileysSock) {
    try {
      activeBaileysSock.ev.removeAllListeners('connection.update');
      activeBaileysSock.ev.removeAllListeners('creds.update');
      activeBaileysSock.ev.removeAllListeners('messages.upsert');
      activeBaileysSock.end(undefined);
    } catch {
      // ignore cleanup error
    }
    activeBaileysSock = null;
  }
}

export function normalizeWhatsappPhone(raw: string): string {
  const digits = (raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

export function renderWaTemplate(template: string, vars: Record<string, string | number>): string {
  let out = template || '';
  for (const [k, v] of Object.entries(vars)) {
    const val = String(v ?? '');
    out = out.replace(new RegExp(`{{\\s*${k}\\s*}}`, 'g'), val);
  }
  return out;
}

export function buildDedupHash(phone: string, templateKey: string, body: string, dayBucket?: string): string {
  const bucket = dayBucket || new Date().toISOString().slice(0, 10);
  return crypto
    .createHash('sha256')
    .update(`${normalizeWhatsappPhone(phone)}|${templateKey}|${body.trim()}|${bucket}`)
    .digest('hex')
    .slice(0, 32);
}

export async function getWhatsAppRateConfig(): Promise<WaRateConfig> {
  const row = await db.queryOne<{
    id: number;
    max_per_batch: number;
    delay_per_message_ms: number;
    delay_per_batch_ms: number;
    max_per_minute: number;
    max_per_hour: number;
    daily_cap: number;
    max_retries: number;
    retry_delay_sec: number;
    send_start_hour: string;
    send_end_hour: string;
    resend_cooldown_minutes: number;
    queue_paused: number | boolean;
    rate_limited_types_json?: string | null;
  }>('SELECT * FROM whatsapp_rate_config WHERE id = 1');

  return {
    id: 1,
    max_per_batch: Math.max(1, Number(row?.max_per_batch ?? 20)),
    delay_per_message_ms: Math.max(500, Number(row?.delay_per_message_ms ?? 3500)),
    delay_per_batch_ms: Math.max(1000, Number(row?.delay_per_batch_ms ?? 15000)),
    max_per_minute: Math.max(1, Number(row?.max_per_minute ?? 15)),
    max_per_hour: Math.max(1, Number(row?.max_per_hour ?? 200)),
    daily_cap: Math.max(1, Number(row?.daily_cap ?? 1000)),
    max_retries: Math.max(0, Number(row?.max_retries ?? 3)),
    retry_delay_sec: Math.max(5, Number(row?.retry_delay_sec ?? 60)),
    send_start_hour: row?.send_start_hour || '07:00',
    send_end_hour: row?.send_end_hour || '21:00',
    resend_cooldown_minutes: Math.max(0, Number(row?.resend_cooldown_minutes ?? 30)),
    queue_paused: Boolean(row?.queue_paused),
    rate_limited_types: parseRateLimitedTypes(row?.rate_limited_types_json),
  };
}

export async function getWhatsAppAutoReplyConfig(): Promise<WaAutoReplyConfig> {
  const row = await db.queryOne<{ value: string }>(
    "SELECT value FROM system_settings WHERE key = 'whatsapp_auto_reply_config'"
  );
  if (!row?.value) {
    return { ...DEFAULT_WA_AUTO_REPLY_CONFIG };
  }
  try {
    const parsed = JSON.parse(row.value) as Partial<WaAutoReplyConfig>;
    const cooldownRaw = Number(parsed.cooldown_hours);
    const delayRaw = Number(parsed.delay_seconds);
    const tpl =
      typeof parsed.template_message === 'string' && parsed.template_message.trim()
        ? parsed.template_message.trim().slice(0, 1500)
        : DEFAULT_WA_AUTO_REPLY_CONFIG.template_message;
    return {
      enabled:
        parsed.enabled !== undefined
          ? Boolean(parsed.enabled)
          : DEFAULT_WA_AUTO_REPLY_CONFIG.enabled,
      cooldown_hours: Number.isFinite(cooldownRaw)
        ? Math.min(168, Math.max(1, Math.round(cooldownRaw)))
        : DEFAULT_WA_AUTO_REPLY_CONFIG.cooldown_hours,
      delay_seconds: Number.isFinite(delayRaw)
        ? Math.min(30, Math.max(1, Math.round(delayRaw)))
        : DEFAULT_WA_AUTO_REPLY_CONFIG.delay_seconds,
      template_message: tpl,
    };
  } catch {
    return { ...DEFAULT_WA_AUTO_REPLY_CONFIG };
  }
}

export async function updateWhatsAppAutoReplyConfig(
  patch: Partial<WaAutoReplyConfig>
): Promise<WaAutoReplyConfig> {
  const current = await getWhatsAppAutoReplyConfig();
  const next: WaAutoReplyConfig = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
    cooldown_hours:
      patch.cooldown_hours !== undefined
        ? Math.min(168, Math.max(1, Math.round(Number(patch.cooldown_hours) || current.cooldown_hours)))
        : current.cooldown_hours,
    delay_seconds:
      patch.delay_seconds !== undefined
        ? Math.min(30, Math.max(1, Math.round(Number(patch.delay_seconds) || current.delay_seconds)))
        : current.delay_seconds,
    template_message:
      typeof patch.template_message === 'string' && patch.template_message.trim()
        ? patch.template_message.trim().slice(0, 1500)
        : current.template_message,
  };
  const serialized = JSON.stringify(next);
  const existing = await db.queryOne<{ key: string }>(
    "SELECT key FROM system_settings WHERE key = 'whatsapp_auto_reply_config'"
  );
  if (existing) {
    await db.run(
      "UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'whatsapp_auto_reply_config'",
      [serialized]
    );
  } else {
    await db.run(
      "INSERT INTO system_settings (key, value, description) VALUES ('whatsapp_auto_reply_config', $1, 'Konfigurasi balasan otomatis pesan masuk WhatsApp Gateway')",
      [serialized]
    );
  }
  return next;
}

export async function getWhatsAppAutoReplyContext(): Promise<{
  isp_name: string;
  admin_phone: string;
  admin_wa_link: string;
}> {
  const row = await db.queryOne<{ isp_name: string | null; isp_phone: string | null }>(
    'SELECT isp_name, isp_phone FROM billing_settings ORDER BY id ASC LIMIT 1'
  );
  const ispName = String(row?.isp_name || 'Khalifa Network').trim() || 'Khalifa Network';
  const adminPhone = String(row?.isp_phone || '').trim() || '-';
  const adminWaLink = normalizeWhatsappPhone(adminPhone);
  return {
    isp_name: ispName,
    admin_phone: adminPhone,
    admin_wa_link: adminWaLink,
  };
}

export function renderAutoReplyMessage(
  template: string,
  ctx: { isp_name: string; admin_phone: string; admin_wa_link: string }
): string {
  let out = renderWaTemplate(template, {
    isp_name: ctx.isp_name,
    admin_phone: ctx.admin_phone,
    admin_wa_link: ctx.admin_wa_link,
  });
  if (!ctx.admin_wa_link) {
    out = out.replace(/^.*https:\/\/wa\.me\/.*\r?\n?/gm, '');
  }
  return out.trim();
}

function hasReplyableUserContent(message: Record<string, unknown> | null | undefined): boolean {
  if (!message || typeof message !== 'object') return false;
  const contentKeys = [
    'conversation',
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'documentMessage',
    'documentWithCaptionMessage',
    'audioMessage',
    'stickerMessage',
    'locationMessage',
    'liveLocationMessage',
    'contactMessage',
    'contactsArrayMessage',
    'buttonsResponseMessage',
    'listResponseMessage',
    'templateButtonReplyMessage',
  ];
  return contentKeys.some((k) => Boolean(message[k]));
}

async function resolveIncomingSenderCandidates(
  sock: WASocket,
  key: Record<string, unknown>,
  remoteJid: string
): Promise<string[]> {
  const candidates = new Set<string>();
  const addJid = (jid: unknown) => {
    const str = String(jid || '').trim();
    if (!str) return;
    if (str.endsWith('@g.us') || str.endsWith('@broadcast') || str.endsWith('@newsletter')) return;
    const digits = str.split('@')[0].split(':')[0].replace(/\D+/g, '');
    if (digits.length >= 8 && digits.length <= 16) candidates.add(digits);
  };

  addJid(remoteJid);
  addJid(key.remoteJidAlt);
  addJid(key.senderPn);
  addJid(key.participantPn);

  // Baileys v7 @lid → phone JID mapping lookup
  if (remoteJid.endsWith('@lid')) {
    try {
      const lidRepo = (sock as unknown as {
        signalRepository?: { lidMapping?: { getPNForLID?: (lid: string) => Promise<string | null | undefined> } };
      }).signalRepository?.lidMapping;
      if (lidRepo?.getPNForLID) {
        const mappedPn = await lidRepo.getPNForLID(remoteJid);
        if (mappedPn) addJid(mappedPn);
      }
    } catch {
      // ignore lid lookup failures
    }
  }

  return Array.from(candidates);
}

async function handleIncomingAutoReply(
  sock: WASocket,
  currentGen: number,
  upsert: { type?: string; messages?: Array<any> }
): Promise<void> {
  if (currentGen !== socketGeneration || activeBaileysSock !== sock) return;
  if (upsert?.type !== 'notify' || !Array.isArray(upsert.messages) || upsert.messages.length === 0) return;

  const [autoReplyCfg, statusBotCfg] = await Promise.all([
    getWhatsAppAutoReplyConfig(),
    getWaStatusBotConfig(),
  ]);
  if (!autoReplyCfg.enabled && !statusBotCfg.enabled) return;

  const nowMs = Date.now();
  const cooldownMs = Math.max(1, autoReplyCfg.cooldown_hours) * 3_600_000;
  const botCooldownMs = Math.max(0, statusBotCfg.cooldown_seconds) * 1000;
  const maxAgeMs = 120_000; // ignore messages older than 2 minutes
  const ownPhone = (sock.user?.id || '').split(':')[0].split('@')[0].replace(/\D+/g, '');

  // Prune stale cooldown entries occasionally
  if (autoReplyLastSentMap.size > 500) {
    const pruneBefore = nowMs - 7 * 86_400_000;
    for (const [k, ts] of autoReplyLastSentMap.entries()) {
      if (ts < pruneBefore) autoReplyLastSentMap.delete(k);
    }
  }
  if (statusBotLastSentMap.size > 500) {
    const pruneBefore = nowMs - 3_600_000;
    for (const [k, ts] of statusBotLastSentMap.entries()) {
      if (ts < pruneBefore) statusBotLastSentMap.delete(k);
    }
  }

  for (const msg of upsert.messages) {
    const key = msg?.key;
    if (!key || key.fromMe) continue;
    const remoteJid = String(key.remoteJid || '').trim();
    if (!remoteJid) continue;
    // Strictly reply to private chats only (ignore groups, status/broadcast, channels/newsletters)
    if (
      remoteJid.endsWith('@g.us') ||
      remoteJid.endsWith('@broadcast') ||
      remoteJid.endsWith('@newsletter') ||
      remoteJid === 'status@broadcast' ||
      (!remoteJid.endsWith('@s.whatsapp.net') && !remoteJid.endsWith('@lid'))
    ) {
      continue;
    }

    const senderDigits = remoteJid.split('@')[0].split(':')[0].replace(/\D+/g, '');
    if (ownPhone && senderDigits === ownPhone) continue;

    // Ignore old queued messages arriving during reconnect
    const rawTs = Number(msg.messageTimestamp || 0);
    if (Number.isFinite(rawTs) && rawTs > 0) {
      const msgMs = rawTs < 10_000_000_000 ? rawTs * 1000 : rawTs;
      if (nowMs - msgMs > maxAgeMs) continue;
    }

    const incomingMsgObj = msg.message as Record<string, unknown> | undefined;

    // 1. Check Admin/Teknisi Whitelist Status Bot commands first
    if (statusBotCfg.enabled && statusBotCfg.whitelist_phones.length > 0) {
      const text = extractIncomingWaText(incomingMsgObj);
      const parsedCmd = parseWaBotCommand(text);
      if (parsedCmd) {
        const senderCandidates = await resolveIncomingSenderCandidates(
          sock,
          key as Record<string, unknown>,
          remoteJid
        );
        if (ownPhone && senderCandidates.includes(ownPhone) && senderCandidates.length === 1) {
          continue;
        }
        if (isWhitelistedWaSender(senderCandidates, statusBotCfg.whitelist_phones)) {
          const lastBotAt = statusBotLastSentMap.get(remoteJid) || 0;
          if (botCooldownMs > 0 && lastBotAt > 0 && nowMs - lastBotAt < botCooldownMs) {
            continue;
          }
          statusBotLastSentMap.set(remoteJid, nowMs);
          try {
            const replyText = await processWaStatusBotCommand(text, statusBotCfg, {
              onProgress: async (progressMsg) => {
                if (currentGen !== socketGeneration || activeBaileysSock !== sock) return;
                await sock.sendMessage(remoteJid, { text: progressMsg });
              },
            });
            if (replyText && currentGen === socketGeneration && activeBaileysSock === sock) {
              await sock.sendMessage(remoteJid, { text: replyText });
            }
          } catch (err) {
            statusBotLastSentMap.delete(remoteJid);
            console.warn(
              '[WA StatusBot] Gagal memproses perintah status:',
              err instanceof Error ? err.message : err
            );
          }
          continue;
        }
      }
    }

    // 2. Fallback to regular incoming auto-reply (respects autoReplyCfg.enabled & cooldown)
    if (!autoReplyCfg.enabled) continue;
    if (!hasReplyableUserContent(incomingMsgObj)) continue;

    const lastSent = autoReplyLastSentMap.get(remoteJid) || 0;
    if (lastSent > 0 && nowMs - lastSent < cooldownMs) continue;

    // Reserve cooldown slot immediately to prevent burst duplicates
    autoReplyLastSentMap.set(remoteJid, nowMs);

    const delayMs = Math.max(1, autoReplyCfg.delay_seconds) * 1000;
    setTimeout(() => {
      void (async () => {
        if (currentGen !== socketGeneration || activeBaileysSock !== sock) return;
        try {
          const ctx = await getWhatsAppAutoReplyContext();
          const replyText = renderAutoReplyMessage(autoReplyCfg.template_message, ctx);
          if (!replyText) return;
          await sock.sendMessage(remoteJid, { text: replyText });
        } catch (err) {
          // Allow retry on next message if send failed
          autoReplyLastSentMap.delete(remoteJid);
          console.warn('[WA AutoReply] Gagal membalas pesan masuk:', err instanceof Error ? err.message : err);
        }
      })();
    }, delayMs);
  }
}

export async function getWhatsAppSessionInfo(): Promise<WaSessionInfo> {
  const row = await db.queryOne<{
    id: number;
    session_name: string;
    provider: 'baileys' | 'cloud_api';
    status: string;
    phone_number: string;
    display_name: string;
    qr_payload: string;
    auto_reconnect: number | boolean;
    last_connected_at: string | null;
    last_error: string;
  }>('SELECT * FROM whatsapp_sessions ORDER BY id ASC LIMIT 1');

  const qrPayload = row?.qr_payload || '';
  let qrDataUrl = '';
  if (qrPayload && row?.status === 'qr_ready') {
    try {
      qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 300,
        margin: 3,
        errorCorrectionLevel: 'M',
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
      });
    } catch {
      qrDataUrl = '';
    }
  }

  return {
    id: row?.id || 1,
    session_name: row?.session_name || 'khalifa-main',
    provider: row?.provider || 'baileys',
    status: row?.status || 'disconnected',
    phone_number: row?.phone_number || '',
    display_name: row?.display_name || 'Khalifa Network Official',
    qr_payload: qrPayload,
    qr_data_url: qrDataUrl,
    auto_reconnect: Boolean(row?.auto_reconnect ?? true),
    last_connected_at: row?.last_connected_at || null,
    last_error: row?.last_error || '',
    baileys_installed: true,
    has_saved_creds: hasSavedBaileysCreds(),
  };
}

async function launchBaileysSocket(sessionId: number, options: { allowQr: boolean; forceFresh?: boolean }): Promise<void> {
  if (isConnecting && !options.forceFresh) return;
  isConnecting = true;
  const currentGen = ++socketGeneration;

  try {
    cleanupActiveSocket();
    if (options.forceFresh) {
      clearSavedBaileysAuth();
    }
    fs.mkdirSync(AUTH_DIR, { recursive: true });

    await db.run(
      `UPDATE whatsapp_sessions SET status = 'connecting', qr_payload = '', last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [sessionId]
    );

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let waVersion: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      waVersion = latest.version;
    } catch {
      waVersion = undefined;
    }

    const sock = makeWASocket({
      auth: state,
      version: waVersion,
      logger: silentLogger,
      printQRInTerminal: false,
      browser: Browsers.macOS('Desktop'),
      connectTimeoutMs: 30000,
      defaultQueryTimeoutMs: 30000,
      keepAliveIntervalMs: 25000,
      syncFullHistory: false,
      markOnlineOnConnect: false,
    });

    activeBaileysSock = sock;

    sock.ev.on('creds.update', () => {
      if (currentGen !== socketGeneration) return;
      saveCreds().catch((err) => console.error('[WA Baileys] saveCreds error:', err));
    });

    sock.ev.on('messages.upsert', (upsert) => {
      if (currentGen !== socketGeneration) return;
      void handleIncomingAutoReply(sock, currentGen, upsert);
    });

    sock.ev.on('connection.update', async (update) => {
      if (currentGen !== socketGeneration) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        if (!options.allowQr && !hasSavedBaileysCreds()) {
          // Background auto-restore should not spin up unsolicited QR sessions if creds were revoked
          cleanupActiveSocket();
          await db.run(
            `UPDATE whatsapp_sessions SET status = 'disconnected', qr_payload = '', last_error = 'Sesi WhatsApp belum dipairing', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [sessionId]
          );
          return;
        }
        await db.run(
          `UPDATE whatsapp_sessions SET status = 'qr_ready', qr_payload = $1, last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [qr, sessionId]
        );
      }

      if (connection === 'open') {
        const rawUserId = sock.user?.id || '';
        const connectedPhone = rawUserId ? rawUserId.split(':')[0].split('@')[0] : '';
        await db.run(
          `UPDATE whatsapp_sessions
           SET status = 'connected',
               qr_payload = '',
               phone_number = COALESCE(NULLIF($1, ''), phone_number),
               last_connected_at = CURRENT_TIMESTAMP,
               last_error = '',
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $2`,
          [connectedPhone, sessionId]
        );
      } else if (connection === 'close') {
        const boomErr = lastDisconnect?.error as { output?: { statusCode?: number }; message?: string } | undefined;
        const statusCode = boomErr?.output?.statusCode;
        const errMsg = boomErr?.message || '';
        const latestSession = await db.queryOne<{ auto_reconnect: number | boolean; status: string }>(
          'SELECT auto_reconnect, status FROM whatsapp_sessions WHERE id = $1',
          [sessionId]
        );

        const isLoggedOut =
          statusCode === DisconnectReason.loggedOut ||
          statusCode === DisconnectReason.connectionReplaced ||
          statusCode === 401;

        if (isLoggedOut) {
          cleanupActiveSocket();
          clearSavedBaileysAuth();
          await db.run(
            `UPDATE whatsapp_sessions
             SET status = 'disconnected',
                 qr_payload = '',
                 last_error = $1,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $2`,
            [
              statusCode === DisconnectReason.connectionReplaced
                ? 'Sesi WhatsApp dibuka di perangkat lain (connection replaced). Scan QR ulang jika ingin menghubungkan kembali.'
                : 'Perangkat WhatsApp keluar (logged out). Silakan buat QR baru dan scan ulang.',
              sessionId,
            ]
          );
          return;
        }

        const shouldRestartImmediately = statusCode === DisconnectReason.restartRequired;
        const canReconnect =
          shouldRestartImmediately || (Boolean(latestSession?.auto_reconnect) && hasSavedBaileysCreds());

        if (canReconnect) {
          await db.run(
            `UPDATE whatsapp_sessions
             SET status = 'reconnecting',
                 qr_payload = '',
                 last_error = $1,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $2`,
            [errMsg ? `Menyambungkan ulang (${errMsg})` : 'Menyambungkan ulang ke server WhatsApp...', sessionId]
          );
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => {
            void launchBaileysSocket(sessionId, { allowQr: shouldRestartImmediately });
          }, shouldRestartImmediately ? 1000 : 4000);
        } else {
          cleanupActiveSocket();
          await db.run(
            `UPDATE whatsapp_sessions
             SET status = 'disconnected',
                 qr_payload = '',
                 last_error = $1,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $2`,
            [errMsg || 'Koneksi QR WhatsApp berakhir atau belum discan', sessionId]
          );
        }
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal memulai sesi WhatsApp Baileys';
    await db.run(
      `UPDATE whatsapp_sessions SET status = 'disconnected', qr_payload = '', last_error = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [msg, sessionId]
    );
  } finally {
    isConnecting = false;
  }
}

export async function startWhatsAppQrPairing(options: { forceFresh?: boolean } = {}): Promise<WaSessionInfo> {
  const session = await getWhatsAppSessionInfo();
  if (session.provider === 'cloud_api') {
    const tokenRow = await db.queryOne<{ value: string }>(
      "SELECT value FROM system_settings WHERE key = 'wa_cloud_token_enc'"
    );
    const phoneRow = await db.queryOne<{ value: string }>(
      "SELECT value FROM system_settings WHERE key = 'wa_cloud_phone_id'"
    );
    if (!tokenRow?.value || !phoneRow?.value) {
      await db.run(
        `UPDATE whatsapp_sessions SET status = 'disconnected', qr_payload = '', last_error = 'Phone Number ID & Access Token WhatsApp Business API belum diisi', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [session.id]
      );
    } else {
      await db.run(
        `UPDATE whatsapp_sessions SET status = 'connected', qr_payload = '', last_connected_at = CURRENT_TIMESTAMP, last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [session.id]
      );
    }
    return getWhatsAppSessionInfo();
  }

  await launchBaileysSocket(session.id, { allowQr: true, forceFresh: options.forceFresh });

  // Wait briefly (up to 6s) for Baileys to emit the live Noise QR or open an existing session
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 300));
    const current = await db.queryOne<{ status: string; qr_payload: string }>(
      'SELECT status, qr_payload FROM whatsapp_sessions WHERE id = $1',
      [session.id]
    );
    if (current && ((current.status === 'qr_ready' && current.qr_payload) || current.status === 'connected')) {
      break;
    }
  }

  return getWhatsAppSessionInfo();
}

export async function regenerateWhatsAppQr(): Promise<WaSessionInfo> {
  return startWhatsAppQrPairing({ forceFresh: true });
}

export async function disconnectWhatsAppSession(): Promise<WaSessionInfo> {
  const session = await getWhatsAppSessionInfo();
  socketGeneration++;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (activeBaileysSock) {
    try {
      await activeBaileysSock.logout();
    } catch {
      try {
        activeBaileysSock.end(undefined);
      } catch {
        // ignore
      }
    }
    activeBaileysSock = null;
  }
  clearSavedBaileysAuth();
  await db.run(
    `UPDATE whatsapp_sessions SET status = 'disconnected', qr_payload = '', last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
    [session.id]
  );
  return getWhatsAppSessionInfo();
}

export async function initWhatsAppAutoRestore(): Promise<void> {
  try {
    const session = await getWhatsAppSessionInfo();
    if (session.provider === 'baileys' && session.auto_reconnect && hasSavedBaileysCreds()) {
      console.log('[WA Baileys] Restoring persistent WhatsApp session...');
      await launchBaileysSocket(session.id, { allowQr: false });
    } else if (session.status === 'qr_ready' || session.status === 'connecting' || session.status === 'reconnecting') {
      await db.run(
        `UPDATE whatsapp_sessions SET status = 'disconnected', qr_payload = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [session.id]
      );
    }
  } catch (err) {
    console.warn('[WA Baileys] Auto-restore skipped:', err);
  }
}

export async function dispatchViaAdapter(params: {
  phone: string;
  message: string;
  metaTemplateName?: string;
  metaTemplateLanguage?: string;
  metaTemplateParams?: string[];
}): Promise<WaSendResult> {
  const phone = normalizeWhatsappPhone(params.phone);
  if (!phone || phone.length < 9) {
    return { ok: false, error: 'Nomor WhatsApp tidak valid' };
  }

  const session = await getWhatsAppSessionInfo();

  // 1. WhatsApp Business Cloud API Adapter (Official Meta Graph API)
  if (session.provider === 'cloud_api') {
    const phoneIdRow = await db.queryOne<{ value: string }>(
      "SELECT value FROM system_settings WHERE key = 'wa_cloud_phone_id'"
    );
    const tokenRow = await db.queryOne<{ value: string }>(
      "SELECT value FROM system_settings WHERE key = 'wa_cloud_token_enc'"
    );
    const phoneId = phoneIdRow?.value?.trim() || '';
    const token = tokenRow?.value ? decryptSecret(tokenRow.value) : '';
    if (!phoneId || !token) {
      return {
        ok: false,
        error: 'Kredensial WhatsApp Business Cloud API (Phone Number ID / Token) belum dikonfigurasi.',
      };
    }

    const templateName = params.metaTemplateName?.trim() || '';
    const templateLang = params.metaTemplateLanguage?.trim() || 'id';
    const templateParams = Array.isArray(params.metaTemplateParams)
      ? params.metaTemplateParams.map((p) => String(p ?? ''))
      : [];

    const payloadBody = templateName
      ? {
          messaging_product: 'whatsapp',
          to: phone,
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLang },
            components:
              templateParams.length > 0
                ? [
                    {
                      type: 'body',
                      parameters: templateParams.map((textVal) => ({
                        type: 'text',
                        text: textVal,
                      })),
                    },
                  ]
                : [],
          },
        }
      : {
          messaging_product: 'whatsapp',
          to: phone,
          type: 'text',
          text: { body: params.message },
        };

    try {
      const resp = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payloadBody),
        signal: AbortSignal.timeout(20000),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };
      if (!resp.ok) {
        return {
          ok: false,
          error: json.error?.message || `Cloud API HTTP ${resp.status}`,
        };
      }
      return { ok: true, externalId: json.messages?.[0]?.id || `wa-cloud-${Date.now()}` };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menghubungi WhatsApp Cloud API',
      };
    }
  }

  // 2. Active in-process Baileys socket
  if (activeBaileysSock && session.status === 'connected') {
    let timer: NodeJS.Timeout | undefined;
    try {
      const sendPromise = activeBaileysSock.sendMessage(`${phone}@s.whatsapp.net`, {
        text: params.message,
      });
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Timeout mengirim via Baileys socket (25 detik). Periksa koneksi WhatsApp.')),
          25000
        );
      });
      const sent = await Promise.race([sendPromise, timeoutPromise]);
      return { ok: true, externalId: sent?.key?.id || `baileys-${Date.now()}` };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal mengirim via Baileys socket',
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // 3. Optional external Baileys HTTP Bridge (if configured on Ubuntu server)
  const bridgeRow = await db.queryOne<{ value: string }>(
    "SELECT value FROM system_settings WHERE key = 'wa_baileys_bridge_url'"
  );
  const bridgeUrl = bridgeRow?.value?.trim() || '';
  if (bridgeUrl) {
    try {
      const parsed = new URL(bridgeUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'URL Baileys Bridge harus http/https' };
      }
      const resp = await fetch(bridgeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, message: params.message, session: session.session_name }),
        signal: AbortSignal.timeout(20000),
      });
      if (!resp.ok) {
        return { ok: false, error: `Baileys Bridge HTTP ${resp.status}` };
      }
      return { ok: true, externalId: `bridge-${Date.now()}` };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menghubungi Baileys HTTP Bridge',
      };
    }
  }

  return {
    ok: false,
    error: 'Sesi WhatsApp belum terhubung. Scan QR Baileys atau konfigurasi WhatsApp Business API di Pengaturan WhatsApp.',
  };
}

export async function isWhatsappCategoryEnabled(
  templateKey: string
): Promise<{ enabled: boolean; title?: string }> {
  const key = String(templateKey || '').trim();
  if (!key) return { enabled: true };
  const row = await db.queryOne<{ title: string; is_enabled: number | boolean | null }>(
    'SELECT title, COALESCE(is_enabled, 1) as is_enabled FROM whatsapp_templates WHERE template_key = $1',
    [key]
  );
  if (!row) return { enabled: true };
  return {
    enabled: Number(row.is_enabled) !== 0 && row.is_enabled !== false,
    title: row.title,
  };
}

export async function enqueueWhatsAppMessage(params: {
  customerId?: number | null;
  invoiceId?: number | null;
  paymentId?: number | null;
  campaignId?: string;
  batchId?: string;
  idempotencyKey?: string;
  phone: string;
  recipientName: string;
  templateKey: string;
  messageBody: string;
  attachmentType?: 'none' | 'invoice_pdf' | 'receipt_pdf';
  scheduledAt?: string | null;
  delayMs?: number;
  preventDuplicateToday?: boolean;
  respectCooldown?: boolean;
  respectOptIn?: boolean;
  maxAttempts?: number;
  metaTemplateName?: string;
  metaTemplateLanguage?: string;
  metaTemplateParams?: string[];
}): Promise<{ queued: boolean; messageId?: number; skippedReason?: string }> {
  const catStatus = await isWhatsappCategoryEnabled(params.templateKey);
  if (!catStatus.enabled) {
    return {
      queued: false,
      skippedReason: `Kategori notifikasi "${catStatus.title || params.templateKey}" sedang dinonaktifkan (OFF)`,
    };
  }

  const phone = normalizeWhatsappPhone(params.phone);
  if (!phone) {
    return { queued: false, skippedReason: 'Nomor WhatsApp pelanggan kosong' };
  }

  const idemKey = params.idempotencyKey?.trim() || null;
  if (idemKey) {
    const idemExisting = await db.queryOne<{ id: number }>(
      `SELECT id FROM whatsapp_messages WHERE idempotency_key = $1 LIMIT 1`,
      [idemKey]
    );
    if (idemExisting) {
      return { queued: false, messageId: idemExisting.id, skippedReason: 'Idempotency key sudah tercatat' };
    }
  }

  const dedupHash = buildDedupHash(phone, params.templateKey, params.messageBody);

  // Enforce WhatsApp opt-in consent when customerId is provided
  if (params.customerId && params.respectOptIn !== false) {
    const custOpt = await db.queryOne<{ whatsapp_opt_in: number }>(
      'SELECT COALESCE(whatsapp_opt_in, 1) as whatsapp_opt_in FROM customers WHERE id = $1',
      [params.customerId]
    );
    if (custOpt && Number(custOpt.whatsapp_opt_in) === 0) {
      const skipMsg = await db.run(
        `INSERT INTO whatsapp_messages (
          customer_id, invoice_id, payment_id, campaign_id, batch_id, idempotency_key,
          recipient_phone, recipient_name, template_key, message_body, attachment_type,
          status, error_message, dedup_hash, max_attempts, meta_template_name, cancelled_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'cancelled', $12, $13, $14, $15, CURRENT_TIMESTAMP)`,
        [
          params.customerId ?? null,
          params.invoiceId ?? null,
          params.paymentId ?? null,
          params.campaignId || '',
          params.batchId || params.campaignId || '',
          idemKey,
          phone,
          params.recipientName,
          params.templateKey,
          params.messageBody,
          params.attachmentType || 'none',
          'Dilewati: Pelanggan opt-out notifikasi WhatsApp',
          dedupHash,
          Math.max(1, Number(params.maxAttempts ?? 3)),
          params.metaTemplateName || '',
        ]
      );
      return {
        queued: false,
        messageId: skipMsg.lastInsertId,
        skippedReason: 'Pelanggan opt-out dari notifikasi WhatsApp',
      };
    }
  }

  if (params.preventDuplicateToday !== false) {
    const dup = await db.queryOne<{ id: number }>(
      `SELECT id FROM whatsapp_messages
       WHERE dedup_hash = $1 AND status IN ('queued', 'sending', 'sent')
       LIMIT 1`,
      [dedupHash]
    );
    if (dup) {
      return { queued: false, skippedReason: 'Pesan identik sudah masuk antrean / terkirim hari ini' };
    }
  }

  const rateCfg = await getWhatsAppRateConfig();
  if (params.respectCooldown !== false && rateCfg.resend_cooldown_minutes > 0 && params.invoiceId) {
    const cutoffIso = new Date(Date.now() - rateCfg.resend_cooldown_minutes * 60000).toISOString();
    const recent = await db.queryOne<{ id: number }>(
      `SELECT id FROM whatsapp_messages
       WHERE recipient_phone = $1
         AND invoice_id = $2
         AND status IN ('queued', 'sending', 'sent')
         AND (sent_at >= $3 OR created_at >= $3)
       LIMIT 1`,
      [phone, params.invoiceId, cutoffIso]
    );
    if (recent) {
      return {
        queued: false,
        skippedReason: `Cooldown pengiriman ulang invoice (${rateCfg.resend_cooldown_minutes} menit) masih aktif`,
      };
    }
  }

  const effectiveDelay = Math.max(rateCfg.delay_per_message_ms, Number(params.delayMs || rateCfg.delay_per_message_ms));
  const maxAttempts = Math.max(1, Number(params.maxAttempts ?? rateCfg.max_retries ?? 3));
  const msgRes = await db.run(
    `INSERT INTO whatsapp_messages (
      customer_id, invoice_id, payment_id, campaign_id, batch_id, idempotency_key,
      recipient_phone, recipient_name, template_key, message_body, attachment_type,
      status, dedup_hash, scheduled_at, max_attempts, meta_template_name
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'queued', $12, $13, $14, $15)`,
    [
      params.customerId ?? null,
      params.invoiceId ?? null,
      params.paymentId ?? null,
      params.campaignId || '',
      params.batchId || params.campaignId || '',
      idemKey,
      phone,
      params.recipientName,
      params.templateKey,
      params.messageBody,
      params.attachmentType || 'none',
      dedupHash,
      params.scheduledAt || null,
      maxAttempts,
      params.metaTemplateName || '',
    ]
  );

  await db.run(
    `INSERT INTO notification_queue (job_type, payload_json, status, delay_ms, batch_id, scheduled_at)
     VALUES ('whatsapp_send', $1, 'pending', $2, $3, $4)`,
    [
      JSON.stringify({
        messageId: msgRes.lastInsertId,
        metaTemplateName: params.metaTemplateName || '',
        metaTemplateLanguage: params.metaTemplateLanguage || 'id',
        metaTemplateParams: params.metaTemplateParams || [],
      }),
      effectiveDelay,
      params.batchId || params.campaignId || '',
      params.scheduledAt || null,
    ]
  );

  return { queued: true, messageId: msgRes.lastInsertId };
}
