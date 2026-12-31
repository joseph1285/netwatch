import nodemailer from 'nodemailer';
import { db } from '../db/index.ts';
import { decryptSecret } from '../crypto.ts';
import { jobQueue } from '../queue/index.ts';

export interface NotificationChannelConfig {
  botToken?: string;
  chatId?: string;
  host?: string;
  port?: number;
  secure?: boolean;
  username?: string;
  password?: string;
  from?: string;
  to?: string;
}

export interface NotificationJobPayload {
  alertId: number | null;
  severity: string;
  title: string;
  message: string;
  deviceName: string;
  deviceIp: string;
  isRecovery?: boolean;
  channelId?: number;
}

const SEVERITY_RANK: Record<string, number> = {
  INFO: 0,
  MEDIUM: 1,
  HIGH: 2,
  CRITICAL: 3,
};

async function sendTelegram(cfg: NotificationChannelConfig, text: string): Promise<void> {
  if (!cfg.botToken || !cfg.chatId) {
    throw new Error('Telegram botToken and chatId are required');
  }
  const url = `https://api.telegram.org/bot${encodeURIComponent(cfg.botToken)}/sendMessage`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: cfg.chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });
  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Telegram API HTTP ${resp.status}: ${body.slice(0, 160)}`);
  }
}

export function escapeTelegramHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function sendTelegramMessageToChannels(params: {
  channelId?: number | null;
  htmlText: string;
}): Promise<{ sentCount: number; failedCount: number; errors: string[] }> {
  const rows = params.channelId
    ? await db.query<{
        id: number;
        channel_type: string;
        enabled: number | boolean;
        encrypted_config: string;
      }>(
        `SELECT id, channel_type, enabled, encrypted_config
         FROM notification_channels
         WHERE id = $1 AND channel_type = 'telegram'`,
        [params.channelId]
      )
    : await db.query<{
        id: number;
        channel_type: string;
        enabled: number | boolean;
        encrypted_config: string;
      }>(
        `SELECT id, channel_type, enabled, encrypted_config
         FROM notification_channels
         WHERE channel_type = 'telegram' AND enabled = 1`
      );

  if (rows.length === 0) {
    return {
      sentCount: 0,
      failedCount: 1,
      errors: ['Belum ada channel Telegram aktif yang dipilih di Alert & Aturan'],
    };
  }

  let sentCount = 0;
  let failedCount = 0;
  const errors: string[] = [];

  for (const ch of rows) {
    let cfg: NotificationChannelConfig = {};
    try {
      const plain = decryptSecret(ch.encrypted_config);
      cfg = plain ? (JSON.parse(plain) as NotificationChannelConfig) : {};
    } catch {
      cfg = {};
    }
    const recipient = cfg.chatId || '';
    try {
      await sendTelegram(cfg, params.htmlText);
      sentCount++;
      await db.run(
        `INSERT INTO notification_logs (alert_id, channel_id, channel_type, recipient, status, error_message)
         VALUES (NULL, $1, 'telegram', $2, 'SENT', '')`,
        [ch.id, recipient]
      );
    } catch (err) {
      failedCount++;
      const msg = err instanceof Error ? err.message : 'Gagal mengirim pesan Telegram';
      errors.push(msg);
      await db.run(
        `INSERT INTO notification_logs (alert_id, channel_id, channel_type, recipient, status, error_message)
         VALUES (NULL, $1, 'telegram', $2, 'FAILED', $3)`,
        [ch.id, recipient, msg]
      );
    }
  }

  return { sentCount, failedCount, errors };
}

export async function sendTelegramDocumentToChannels(params: {
  channelId?: number | null;
  fileName: string;
  contentBuffer: Buffer;
  captionHtml?: string;
}): Promise<{ sentCount: number; failedCount: number; errors: string[] }> {
  const rows = params.channelId
    ? await db.query<{
        id: number;
        channel_type: string;
        enabled: number | boolean;
        encrypted_config: string;
      }>(
        `SELECT id, channel_type, enabled, encrypted_config
         FROM notification_channels
         WHERE id = $1 AND channel_type = 'telegram'`,
        [params.channelId]
      )
    : await db.query<{
        id: number;
        channel_type: string;
        enabled: number | boolean;
        encrypted_config: string;
      }>(
        `SELECT id, channel_type, enabled, encrypted_config
         FROM notification_channels
         WHERE channel_type = 'telegram' AND enabled = 1`
      );

  if (rows.length === 0) {
    return {
      sentCount: 0,
      failedCount: 1,
      errors: ['Belum ada channel Telegram aktif yang dipilih di Alert & Aturan'],
    };
  }

  let sentCount = 0;
  let failedCount = 0;
  const errors: string[] = [];

  for (const ch of rows) {
    let cfg: NotificationChannelConfig = {};
    try {
      const plain = decryptSecret(ch.encrypted_config);
      cfg = plain ? (JSON.parse(plain) as NotificationChannelConfig) : {};
    } catch {
      cfg = {};
    }
    const recipient = cfg.chatId || '';
    try {
      if (!cfg.botToken || !cfg.chatId) {
        throw new Error('Telegram botToken and chatId are required');
      }
      const url = `https://api.telegram.org/bot${encodeURIComponent(cfg.botToken)}/sendDocument`;
      const form = new FormData();
      form.append('chat_id', String(cfg.chatId));
      if (params.captionHtml) {
        form.append('caption', params.captionHtml);
        form.append('parse_mode', 'HTML');
      }
      const blob = new Blob([new Uint8Array(params.contentBuffer)], { type: 'application/json' });
      form.append('document', blob, params.fileName);

      const resp = await fetch(url, { method: 'POST', body: form });
      if (!resp.ok) {
        const body = await resp.text();
        throw new Error(`Telegram sendDocument HTTP ${resp.status}: ${body.slice(0, 160)}`);
      }
      sentCount++;
      await db.run(
        `INSERT INTO notification_logs (alert_id, channel_id, channel_type, recipient, status, error_message)
         VALUES (NULL, $1, 'telegram', $2, 'SENT', '')`,
        [ch.id, recipient]
      );
    } catch (err) {
      failedCount++;
      const msg = err instanceof Error ? err.message : 'Gagal mengirim dokumen ke Telegram';
      errors.push(msg);
      await db.run(
        `INSERT INTO notification_logs (alert_id, channel_id, channel_type, recipient, status, error_message)
         VALUES (NULL, $1, 'telegram', $2, 'FAILED', $3)`,
        [ch.id, recipient, msg]
      );
    }
  }

  return { sentCount, failedCount, errors };
}

async function sendSmtp(cfg: NotificationChannelConfig, subject: string, text: string): Promise<void> {
  if (!cfg.host || !cfg.to) {
    throw new Error('SMTP host and recipient address are required');
  }
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: Number(cfg.port || 587),
    secure: Boolean(cfg.secure),
    auth: cfg.username
      ? {
          user: cfg.username,
          pass: cfg.password || '',
        }
      : undefined,
    connectionTimeout: 8000,
  });

  await transporter.sendMail({
    from: cfg.from || cfg.username || 'netwatch@localhost',
    to: cfg.to,
    subject,
    text,
  });
}

export function initNotificationWorker(): void {
  jobQueue.registerWorker('notifications', async (raw) => {
    const payload = raw as unknown as NotificationJobPayload;
    const channels = payload.channelId
      ? await db.query<{
          id: number;
          name: string;
          channel_type: string;
          enabled: number | boolean;
          encrypted_config: string;
          min_severity: string;
        }>('SELECT * FROM notification_channels WHERE id = $1', [payload.channelId])
      : await db.query<{
          id: number;
          name: string;
          channel_type: string;
          enabled: number | boolean;
          encrypted_config: string;
          min_severity: string;
        }>('SELECT * FROM notification_channels WHERE enabled = 1');

    const incomingRank = SEVERITY_RANK[payload.severity] ?? 1;

    for (const ch of channels) {
      const minRank = SEVERITY_RANK[ch.min_severity] ?? 1;
      if (!payload.channelId && !payload.isRecovery && incomingRank < minRank) {
        continue;
      }

      let cfg: NotificationChannelConfig = {};
      try {
        const plain = decryptSecret(ch.encrypted_config);
        cfg = plain ? (JSON.parse(plain) as NotificationChannelConfig) : {};
      } catch {
        cfg = {};
      }

      const recipient = ch.channel_type === 'telegram' ? cfg.chatId || '' : cfg.to || '';
      const subject = `[NetWatch ${payload.severity}] ${payload.title} (${payload.deviceName})`;
      const bodyText = payload.isRecovery
        ? `RESOLVED: ${payload.title}\nDevice: ${payload.deviceName} (${payload.deviceIp})\nDetails: ${payload.message}\nTime: ${new Date().toISOString()}`
        : `ALERT [${payload.severity}]: ${payload.title}\nDevice: ${payload.deviceName} (${payload.deviceIp})\nDetails: ${payload.message}\nTime: ${new Date().toISOString()}`;

      try {
        if (ch.channel_type === 'telegram') {
          await sendTelegram(cfg, bodyText);
        } else if (ch.channel_type === 'smtp') {
          await sendSmtp(cfg, subject, bodyText);
        }
        await db.run(
          `INSERT INTO notification_logs (alert_id, channel_id, channel_type, recipient, status, error_message)
           VALUES ($1, $2, $3, $4, 'SENT', '')`,
          [payload.alertId, ch.id, ch.channel_type, recipient]
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Notification delivery failed';
        await db.run(
          `INSERT INTO notification_logs (alert_id, channel_id, channel_type, recipient, status, error_message)
           VALUES ($1, $2, $3, $4, 'FAILED', $5)`,
          [payload.alertId, ch.id, ch.channel_type, recipient, msg]
        );
      }
    }
  });
}

export async function dispatchNotification(payload: NotificationJobPayload): Promise<void> {
  await jobQueue.enqueue('notifications', payload as unknown as Record<string, unknown>);
}
