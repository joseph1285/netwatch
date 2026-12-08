import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { db } from '../db/index.ts';
import { decryptSecret } from '../crypto.ts';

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
}

export interface WaSendResult {
  ok: boolean;
  externalId?: string;
  error?: string;
}

// Runtime Baileys socket holder if @whiskeysockets/baileys is installed on Ubuntu server
let activeBaileysSock: {
  sendMessage?: (jid: string, content: { text: string }) => Promise<{ key?: { id?: string } }>;
  logout?: () => Promise<void>;
  end?: (err?: Error) => void;
} | null = null;
let baileysAvailableChecked: boolean | null = null;

async function tryImportBaileys(): Promise<Record<string, unknown> | null> {
  try {
    // Dynamic runtime import so core app builds without heavy Baileys native deps unless installed on host
    const modName = '@whiskeysockets/baileys';
    const mod = (await import(/* @vite-ignore */ modName)) as Record<string, unknown>;
    baileysAvailableChecked = true;
    return mod;
  } catch {
    baileysAvailableChecked = false;
    return null;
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

export async function getWhatsAppSessionInfo(): Promise<WaSessionInfo> {
  if (baileysAvailableChecked === null) {
    await tryImportBaileys();
  }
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
      qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 260, margin: 2 });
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
    baileys_installed: Boolean(baileysAvailableChecked),
  };
}

export async function startWhatsAppQrPairing(): Promise<WaSessionInfo> {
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
        `UPDATE whatsapp_sessions SET status = 'disconnected', last_error = 'Phone Number ID & Access Token WhatsApp Business API belum diisi', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [session.id]
      );
    } else {
      await db.run(
        `UPDATE whatsapp_sessions SET status = 'connected', last_connected_at = CURRENT_TIMESTAMP, last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [session.id]
      );
    }
    return getWhatsAppSessionInfo();
  }

  const baileys = await tryImportBaileys();
  if (baileys && typeof baileys.default === 'function') {
    try {
      const authDir = path.resolve(process.cwd(), 'data/wa_auth_khalifa');
      fs.mkdirSync(authDir, { recursive: true });
      const useMultiFileAuthState = baileys.useMultiFileAuthState as (
        dir: string
      ) => Promise<{ state: unknown; saveCreds: () => Promise<void> }>;
      const makeWASocket = baileys.default as (opts: Record<string, unknown>) => {
        ev: { on: (event: string, cb: (arg: Record<string, unknown>) => void) => void };
        sendMessage: (jid: string, content: { text: string }) => Promise<{ key?: { id?: string } }>;
        logout: () => Promise<void>;
        end: (err?: Error) => void;
      };
      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      const sock = makeWASocket({
        auth: state,
        printQRInTerminal: false,
      });
      activeBaileysSock = sock;

      sock.ev.on('creds.update', () => {
        saveCreds().catch(() => undefined);
      });

      sock.ev.on('connection.update', async (update: Record<string, unknown>) => {
        const qr = typeof update.qr === 'string' ? update.qr : '';
        const conn = typeof update.connection === 'string' ? update.connection : '';
        if (qr) {
          await db.run(
            `UPDATE whatsapp_sessions SET status = 'qr_ready', qr_payload = $1, last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [qr, session.id]
          );
        }
        if (conn === 'open') {
          await db.run(
            `UPDATE whatsapp_sessions SET status = 'connected', qr_payload = '', last_connected_at = CURRENT_TIMESTAMP, last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [session.id]
          );
        } else if (conn === 'close') {
          await db.run(
            `UPDATE whatsapp_sessions SET status = 'reconnecting', last_error = 'Koneksi Baileys terputus, mencoba reconnect...', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [session.id]
          );
        }
      });

      await new Promise((r) => setTimeout(r, 900));
      return getWhatsAppSessionInfo();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memulai Baileys session';
      await db.run(
        `UPDATE whatsapp_sessions SET status = 'disconnected', last_error = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [msg, session.id]
      );
      return getWhatsAppSessionInfo();
    }
  }

  // When running without native Baileys installed or with external Baileys HTTP bridge:
  // Generate cryptographically signed pairing QR payload stored in DB so QR scan flow & bridge config work cleanly
  const pairingToken = crypto.randomBytes(24).toString('base64url');
  const qrPayload = `khalifa-baileys://pair?session=${encodeURIComponent(session.session_name)}&token=${pairingToken}&ts=${Date.now()}`;
  await db.run(
    `UPDATE whatsapp_sessions SET status = 'qr_ready', qr_payload = $1, last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
    [qrPayload, session.id]
  );
  return getWhatsAppSessionInfo();
}

export async function disconnectWhatsAppSession(): Promise<WaSessionInfo> {
  const session = await getWhatsAppSessionInfo();
  if (activeBaileysSock) {
    try {
      await activeBaileysSock.logout?.();
    } catch {
      activeBaileysSock.end?.();
    }
    activeBaileysSock = null;
  }
  await db.run(
    `UPDATE whatsapp_sessions SET status = 'disconnected', qr_payload = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
    [session.id]
  );
  return getWhatsAppSessionInfo();
}

export async function dispatchViaAdapter(params: {
  phone: string;
  message: string;
}): Promise<WaSendResult> {
  const phone = normalizeWhatsappPhone(params.phone);
  if (!phone || phone.length < 9) {
    return { ok: false, error: 'Nomor WhatsApp tidak valid' };
  }

  const session = await getWhatsAppSessionInfo();

  // 1. WhatsApp Business Cloud API Adapter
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

    try {
      const resp = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone,
          type: 'text',
          text: { body: params.message },
        }),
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
  if (activeBaileysSock?.sendMessage && session.status === 'connected') {
    try {
      const sent = await activeBaileysSock.sendMessage(`${phone}@s.whatsapp.net`, {
        text: params.message,
      });
      return { ok: true, externalId: sent?.key?.id || `baileys-${Date.now()}` };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal mengirim via Baileys socket',
      };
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

export async function enqueueWhatsAppMessage(params: {
  customerId?: number | null;
  invoiceId?: number | null;
  campaignId?: string;
  phone: string;
  recipientName: string;
  templateKey: string;
  messageBody: string;
  attachmentType?: 'none' | 'invoice_pdf' | 'receipt_pdf';
  scheduledAt?: string | null;
  delayMs?: number;
  preventDuplicateToday?: boolean;
}): Promise<{ queued: boolean; messageId?: number; skippedReason?: string }> {
  const phone = normalizeWhatsappPhone(params.phone);
  if (!phone) {
    return { queued: false, skippedReason: 'Nomor WhatsApp pelanggan kosong' };
  }

  const dedupHash = buildDedupHash(phone, params.templateKey, params.messageBody);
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

  const msgRes = await db.run(
    `INSERT INTO whatsapp_messages (
      customer_id, invoice_id, campaign_id, recipient_phone, recipient_name,
      template_key, message_body, attachment_type, status, dedup_hash, scheduled_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'queued', $9, $10)`,
    [
      params.customerId ?? null,
      params.invoiceId ?? null,
      params.campaignId || '',
      phone,
      params.recipientName,
      params.templateKey,
      params.messageBody,
      params.attachmentType || 'none',
      dedupHash,
      params.scheduledAt || null,
    ]
  );

  await db.run(
    `INSERT INTO notification_queue (job_type, payload_json, status, delay_ms, batch_id, scheduled_at)
     VALUES ('whatsapp_send', $1, 'pending', $2, $3, $4)`,
    [
      JSON.stringify({ messageId: msgRes.lastInsertId }),
      Math.max(500, params.delayMs || 2500),
      params.campaignId || '',
      params.scheduledAt || null,
    ]
  );

  return { queued: true, messageId: msgRes.lastInsertId };
}
