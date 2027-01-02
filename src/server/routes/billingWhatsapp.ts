import { Router } from 'express';
import { db } from '../db/index.ts';
import { encryptSecret } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  disconnectWhatsAppSession,
  enqueueWhatsAppMessage,
  getWhatsAppAutoReplyConfig,
  getWhatsAppAutoReplyContext,
  getWhatsAppRateConfig,
  getWhatsAppSessionInfo,
  isWhatsappCategoryEnabled,
  parseRateLimitedTypes,
  regenerateWhatsAppQr,
  renderAutoReplyMessage,
  renderWaTemplate,
  startWhatsAppQrPairing,
  updateWhatsAppAutoReplyConfig,
} from '../billing/whatsappGateway.ts';
import {
  formatPeriodeLabel,
  formatRupiahServer,
  formatTanggalIndonesiaServer,
  recoverStuckWhatsAppQueueJobs,
  triggerWhatsAppQueueNow,
} from '../billing/billingEngine.ts';
import {
  getWaStatusBotConfig,
  processWaStatusBotCommand,
  updateWaStatusBotConfig,
} from '../billing/waStatusBot.ts';

const router = Router();
router.use(requireAuth);

router.get('/billing/whatsapp/session', requirePermission('whatsapp:send'), async (_req, res) => {
  const session = await getWhatsAppSessionInfo();
  const sysRows = await db.query<{ key: string; value: string }>(
    `SELECT key, value FROM system_settings WHERE key IN ('wa_cloud_phone_id', 'wa_baileys_bridge_url', 'wa_cloud_token_enc', 'wa_cloud_payment_template_name', 'wa_cloud_template_language')`
  );
  const map = new Map(sysRows.map((r) => [r.key, r.value]));
  res.json({
    session,
    config: {
      wa_cloud_phone_id: map.get('wa_cloud_phone_id') || '',
      wa_baileys_bridge_url: map.get('wa_baileys_bridge_url') || '',
      has_cloud_token: Boolean(map.get('wa_cloud_token_enc')),
      wa_cloud_payment_template_name: map.get('wa_cloud_payment_template_name') || '',
      wa_cloud_template_language: map.get('wa_cloud_template_language') || 'id',
    },
  });
});

router.put('/billing/whatsapp/session', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const provider = b.provider === 'cloud_api' ? 'cloud_api' : 'baileys';
  const session = await getWhatsAppSessionInfo();

  await db.run(
    `UPDATE whatsapp_sessions SET
      provider = $1, display_name = $2, phone_number = $3, auto_reconnect = $4, updated_at = CURRENT_TIMESTAMP
     WHERE id = $5`,
    [
      provider,
      String(b.display_name || 'Khalifa Network Official').trim(),
      String(b.phone_number || '').trim(),
      b.auto_reconnect === false ? 0 : 1,
      session.id,
    ]
  );

  if (b.wa_cloud_phone_id !== undefined) {
    await db.run(
      `UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'wa_cloud_phone_id'`,
      [String(b.wa_cloud_phone_id || '').trim()]
    );
  }
  if (b.wa_baileys_bridge_url !== undefined) {
    await db.run(
      `UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'wa_baileys_bridge_url'`,
      [String(b.wa_baileys_bridge_url || '').trim()]
    );
  }
  if (b.wa_cloud_payment_template_name !== undefined) {
    await db.run(
      `UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'wa_cloud_payment_template_name'`,
      [String(b.wa_cloud_payment_template_name || '').trim()]
    );
  }
  if (b.wa_cloud_template_language !== undefined) {
    await db.run(
      `UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'wa_cloud_template_language'`,
      [String(b.wa_cloud_template_language || 'id').trim() || 'id']
    );
  }
  if (b.wa_cloud_token && String(b.wa_cloud_token).trim()) {
    await db.run(
      `UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'wa_cloud_token_enc'`,
      [encryptSecret(String(b.wa_cloud_token).trim())]
    );
  }

  await writeAuditLog(req, 'UPDATE_WA_SETTINGS', 'whatsapp', session.id, `Ubah provider WhatsApp ke ${provider}`);
  res.json(await getWhatsAppSessionInfo());
});

router.post('/billing/whatsapp/qr', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const session = await startWhatsAppQrPairing({ forceFresh: false });
  await writeAuditLog(req, 'START_WA_PAIRING', 'whatsapp', session.id, 'Memulai pairing QR WhatsApp');
  res.json(session);
});

router.post('/billing/whatsapp/qr/regenerate', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const session = await regenerateWhatsAppQr();
  await writeAuditLog(req, 'REGENERATE_WA_QR', 'whatsapp', session.id, 'Membuat ulang QR pairing WhatsApp baru');
  res.json(session);
});

router.post('/billing/whatsapp/confirm-paired', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const bridgeRow = await db.queryOne<{ value: string }>(
    "SELECT value FROM system_settings WHERE key = 'wa_baileys_bridge_url'"
  );
  if (!bridgeRow?.value?.trim()) {
    res.status(400).json({
      error: 'Konfirmasi manual hanya berlaku untuk external HTTP Bridge. Untuk Baileys bawaan, silakan scan QR langsung dari aplikasi WhatsApp.',
    });
    return;
  }
  const session = await getWhatsAppSessionInfo();
  const phone = String(req.body?.phone_number || session.phone_number || '').trim();
  await db.run(
    `UPDATE whatsapp_sessions SET status = 'connected', phone_number = $1, qr_payload = '', last_connected_at = CURRENT_TIMESTAMP, last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
    [phone, session.id]
  );
  await writeAuditLog(req, 'CONFIRM_WA_CONNECTED', 'whatsapp', session.id, `Sesi WhatsApp bridge terhubung (${phone})`);
  res.json(await getWhatsAppSessionInfo());
});

router.post('/billing/whatsapp/disconnect', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const session = await disconnectWhatsAppSession();
  await writeAuditLog(req, 'DISCONNECT_WA', 'whatsapp', session.id, 'Memutus sesi WhatsApp');
  res.json(session);
});

// --- INCOMING AUTO-REPLY CONFIG ---
router.get('/billing/whatsapp/auto-reply', requirePermission('whatsapp:send'), async (_req, res) => {
  const [config, context] = await Promise.all([
    getWhatsAppAutoReplyConfig(),
    getWhatsAppAutoReplyContext(),
  ]);
  res.json({
    ...config,
    context,
    preview: renderAutoReplyMessage(config.template_message, context),
  });
});

router.put('/billing/whatsapp/auto-reply', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const config = await updateWhatsAppAutoReplyConfig({
    enabled: b.enabled !== undefined ? Boolean(b.enabled) : undefined,
    cooldown_hours: b.cooldown_hours !== undefined ? Number(b.cooldown_hours) : undefined,
    delay_seconds: b.delay_seconds !== undefined ? Number(b.delay_seconds) : undefined,
    template_message: typeof b.template_message === 'string' ? b.template_message : undefined,
  });
  const context = await getWhatsAppAutoReplyContext();
  await writeAuditLog(
    req,
    'UPDATE_WA_AUTO_REPLY',
    'whatsapp_auto_reply',
    1,
    `Update balasan otomatis WA Gateway (${config.enabled ? 'aktif' : 'nonaktif'}, cooldown ${config.cooldown_hours} jam)`
  );
  res.json({
    ...config,
    context,
    preview: renderAutoReplyMessage(config.template_message, context),
  });
});

// --- ADMIN/TEKNISI STATUS BOT CONFIG ---
router.get('/billing/whatsapp/status-bot', requirePermission('whatsapp:send'), async (_req, res) => {
  const [config, session] = await Promise.all([
    getWaStatusBotConfig(),
    getWhatsAppSessionInfo(),
  ]);
  res.json({
    ...config,
    provider: session.provider,
    session_status: session.status,
  });
});

router.put('/billing/whatsapp/status-bot', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const config = await updateWaStatusBotConfig({
    enabled: b.enabled !== undefined ? Boolean(b.enabled) : undefined,
    whitelist_phones: b.whitelist_phones !== undefined ? b.whitelist_phones : undefined,
    allow_sync_command: b.allow_sync_command !== undefined ? Boolean(b.allow_sync_command) : undefined,
    list_limit: b.list_limit !== undefined ? Number(b.list_limit) : undefined,
    cooldown_seconds: b.cooldown_seconds !== undefined ? Number(b.cooldown_seconds) : undefined,
  });
  const session = await getWhatsAppSessionInfo();
  await writeAuditLog(
    req,
    'UPDATE_WA_STATUS_BOT',
    'whatsapp_status_bot',
    1,
    `Update Bot Cek Status WA Admin/Teknisi (${config.enabled ? 'aktif' : 'nonaktif'}, ${config.whitelist_phones.length} nomor whitelist)`
  );
  res.json({
    ...config,
    provider: session.provider,
    session_status: session.status,
  });
});

router.post('/billing/whatsapp/status-bot/preview', requirePermission('whatsapp:send'), async (req, res) => {
  const commandText = String(req.body?.command || '').trim();
  if (!commandText) {
    res.status(400).json({ error: 'Isi perintah terlebih dahulu (contoh: CEK, OFFLINE, ISOLIR, CARI budi).' });
    return;
  }
  const config = await getWaStatusBotConfig();
  const overrideListLimit = Number(req.body?.list_limit);
  const overrideAllowSync = req.body?.allow_sync_command;
  const reply = await processWaStatusBotCommand(
    commandText,
    {
      ...config,
      list_limit: Number.isFinite(overrideListLimit)
        ? Math.min(40, Math.max(5, Math.round(overrideListLimit)))
        : config.list_limit,
      allow_sync_command:
        overrideAllowSync !== undefined ? Boolean(overrideAllowSync) : config.allow_sync_command,
    },
    { previewOnly: true }
  );
  if (!reply) {
    res.json({
      matched: false,
      reply: 'Perintah tidak dikenali. Contoh perintah: CEK, OFFLINE, ONLINE, ISOLIR, CARI <nama/kode>, CABANG <nama>, SINKRON, HELP.',
    });
    return;
  }
  res.json({ matched: true, reply });
});

// --- RATE LIMITING CONFIG ---
router.get('/billing/whatsapp/rate-config', requirePermission('whatsapp:send'), async (_req, res) => {
  res.json(await getWhatsAppRateConfig());
});

router.put('/billing/whatsapp/rate-config', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const current = await getWhatsAppRateConfig();
  const maxPerBatch = Math.min(200, Math.max(1, Number(b.max_per_batch ?? current.max_per_batch)));
  const delayPerMsg = Math.min(60000, Math.max(500, Number(b.delay_per_message_ms ?? current.delay_per_message_ms)));
  const delayPerBatch = Math.min(300000, Math.max(1000, Number(b.delay_per_batch_ms ?? current.delay_per_batch_ms)));
  const maxPerMin = Math.min(60, Math.max(1, Number(b.max_per_minute ?? current.max_per_minute)));
  const maxPerHour = Math.min(2000, Math.max(1, Number(b.max_per_hour ?? current.max_per_hour)));
  const dailyCap = Math.min(20000, Math.max(1, Number(b.daily_cap ?? current.daily_cap)));
  const maxRetries = Math.min(10, Math.max(0, Number(b.max_retries ?? current.max_retries)));
  const retryDelaySec = Math.min(3600, Math.max(5, Number(b.retry_delay_sec ?? current.retry_delay_sec)));
  const startHour = /^\d{2}:\d{2}$/.test(String(b.send_start_hour || '')) ? String(b.send_start_hour) : current.send_start_hour;
  const endHour = /^\d{2}:\d{2}$/.test(String(b.send_end_hour || '')) ? String(b.send_end_hour) : current.send_end_hour;
  const resendCooldown = Math.min(1440, Math.max(0, Number(b.resend_cooldown_minutes ?? current.resend_cooldown_minutes)));
  const paused = b.queue_paused !== undefined ? (b.queue_paused ? 1 : 0) : (current.queue_paused ? 1 : 0);
  const rateLimitedTypes =
    b.rate_limited_types !== undefined
      ? parseRateLimitedTypes(b.rate_limited_types)
      : current.rate_limited_types;

  await db.run(
    `UPDATE whatsapp_rate_config SET
       max_per_batch = $1,
       delay_per_message_ms = $2,
       delay_per_batch_ms = $3,
       max_per_minute = $4,
       max_per_hour = $5,
       daily_cap = $6,
       max_retries = $7,
       retry_delay_sec = $8,
       send_start_hour = $9,
       send_end_hour = $10,
       resend_cooldown_minutes = $11,
       queue_paused = $12,
       rate_limited_types_json = $13,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [
      maxPerBatch,
      delayPerMsg,
      delayPerBatch,
      maxPerMin,
      maxPerHour,
      dailyCap,
      maxRetries,
      retryDelaySec,
      startHour,
      endHour,
      resendCooldown,
      paused,
      JSON.stringify(rateLimitedTypes),
    ]
  );

  await writeAuditLog(
    req,
    'UPDATE_WA_RATE_CONFIG',
    'whatsapp_rate_config',
    1,
    `Update rate limiting WhatsApp (${maxPerMin}/mnt, ${dailyCap}/hari, dibatasi: ${rateLimitedTypes.join(',') || 'none'})`
  );
  res.json(await getWhatsAppRateConfig());
});

router.post('/billing/whatsapp/queue/pause', requirePermission('whatsapp:send'), async (req: AuthenticatedRequest, res) => {
  await db.run('UPDATE whatsapp_rate_config SET queue_paused = 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1');
  await writeAuditLog(req, 'PAUSE_WA_QUEUE', 'whatsapp', 'queue', 'Menjeda antrean pengiriman WhatsApp');
  res.json({ paused: true });
});

router.post('/billing/whatsapp/queue/resume', requirePermission('whatsapp:send'), async (req: AuthenticatedRequest, res) => {
  await db.run('UPDATE whatsapp_rate_config SET queue_paused = 0, updated_at = CURRENT_TIMESTAMP WHERE id = 1');
  const recovered = await recoverStuckWhatsAppQueueJobs();
  triggerWhatsAppQueueNow();
  await writeAuditLog(
    req,
    'RESUME_WA_QUEUE',
    'whatsapp',
    'queue',
    recovered > 0
      ? `Melanjutkan antrean pengiriman WhatsApp (memulihkan ${recovered} job macet)`
      : 'Melanjutkan antrean pengiriman WhatsApp'
  );
  res.json({ paused: false, recovered });
});

// --- TEMPLATES ---
router.get('/billing/whatsapp/templates', requirePermission('whatsapp:send'), async (_req, res) => {
  const rows = await db.query<{
    id: number;
    template_key: string;
    title: string;
    content: string;
    is_enabled: number | boolean;
    updated_at: string;
  }>('SELECT id, template_key, title, content, COALESCE(is_enabled, 1) as is_enabled, updated_at FROM whatsapp_templates ORDER BY id ASC');
  res.json(
    rows.map((r) => ({
      ...r,
      is_enabled: Number(r.is_enabled ?? 1) !== 0 && r.is_enabled !== false,
    }))
  );
});

router.put('/billing/whatsapp/templates/:key', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const key = String(req.params.key || '').trim();
  const existing = await db.queryOne<{ id: number; title: string; is_enabled: number }>(
    'SELECT id, title, COALESCE(is_enabled, 1) as is_enabled FROM whatsapp_templates WHERE template_key = $1',
    [key]
  );
  if (!existing) {
    res.status(404).json({ error: 'Template notifikasi tidak ditemukan' });
    return;
  }

  const content = String(req.body?.content || '').trim();
  if (!content) {
    res.status(400).json({ error: 'Isi template tidak boleh kosong' });
    return;
  }
  const hasEnabled = req.body?.is_enabled !== undefined;
  const nextEnabled = hasEnabled ? (req.body.is_enabled ? 1 : 0) : Number(existing.is_enabled ?? 1);

  await db.run(
    `UPDATE whatsapp_templates SET content = $1, title = COALESCE(NULLIF($2, ''), title), is_enabled = $3, updated_at = CURRENT_TIMESTAMP WHERE template_key = $4`,
    [content, String(req.body?.title || '').trim(), nextEnabled, key]
  );
  await writeAuditLog(
    req,
    'UPDATE_WA_TEMPLATE',
    'whatsapp_template',
    key,
    `Update template WA ${key} (status: ${nextEnabled ? 'ON' : 'OFF'})`
  );
  res.json({ ok: true, template_key: key, is_enabled: Boolean(nextEnabled) });
});

router.patch('/billing/whatsapp/templates/:key/toggle', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const key = String(req.params.key || '').trim();
  const existing = await db.queryOne<{ id: number; title: string; is_enabled: number }>(
    'SELECT id, title, COALESCE(is_enabled, 1) as is_enabled FROM whatsapp_templates WHERE template_key = $1',
    [key]
  );
  if (!existing) {
    res.status(404).json({ error: 'Kategori template WhatsApp tidak ditemukan' });
    return;
  }
  if (req.body?.is_enabled === undefined) {
    res.status(400).json({ error: 'Parameter is_enabled wajib dikirim' });
    return;
  }
  const nextEnabled =
    req.body.is_enabled === true || req.body.is_enabled === 1 || req.body.is_enabled === 'true' ? 1 : 0;

  await db.run(
    `UPDATE whatsapp_templates SET is_enabled = $1, updated_at = CURRENT_TIMESTAMP WHERE template_key = $2`,
    [nextEnabled, key]
  );
  await writeAuditLog(
    req,
    'TOGGLE_WA_CATEGORY',
    'whatsapp_template',
    key,
    `${nextEnabled ? 'Aktifkan' : 'Nonaktifkan'} notifikasi WhatsApp kategori ${existing.title} (${key})`
  );
  res.json({
    ok: true,
    template_key: key,
    title: existing.title,
    is_enabled: Boolean(nextEnabled),
  });
});

// --- MESSAGES & QUEUE ---
router.get('/billing/whatsapp/messages', requirePermission('whatsapp:send'), async (req, res) => {
  const status = String(req.query.status || '').trim();
  const where = status && status !== 'all' ? 'WHERE m.status = $1' : '';
  const params = status && status !== 'all' ? [status] : [];
  const rows = await db.query(
    `SELECT m.*, c.customer_code
     FROM whatsapp_messages m
     LEFT JOIN customers c ON c.id = m.customer_id
     ${where}
     ORDER BY m.id DESC LIMIT 200`,
    params
  );
  const stats = await db.queryOne<{
    queued: number;
    sent: number;
    failed: number;
    cancelled: number;
  }>(
    `SELECT
       SUM(CASE WHEN status IN ('queued', 'sending') THEN 1 ELSE 0 END) as queued,
       SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) as sent,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
       SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
     FROM whatsapp_messages`
  );

  const now = new Date();
  const todayStartIso = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const oneHourAgoIso = new Date(Date.now() - 3600000).toISOString();
  const usageRow = await db.queryOne<{ sent_today: number; sent_hour: number }>(
    `SELECT
       SUM(CASE WHEN sent_at >= $1 THEN 1 ELSE 0 END) as sent_today,
       SUM(CASE WHEN sent_at >= $2 THEN 1 ELSE 0 END) as sent_hour
     FROM whatsapp_messages WHERE status = 'sent' AND sent_at IS NOT NULL`,
    [todayStartIso, oneHourAgoIso]
  );
  const rateConfig = await getWhatsAppRateConfig();

  res.json({
    items: rows,
    stats: {
      queued: Number(stats?.queued || 0),
      sent: Number(stats?.sent || 0),
      failed: Number(stats?.failed || 0),
      cancelled: Number(stats?.cancelled || 0),
    },
    rateConfig,
    usage: {
      sentToday: Number(usageRow?.sent_today || 0),
      sentLastHour: Number(usageRow?.sent_hour || 0),
    },
  });
});

async function queryCustomersForWaFilter(b: {
  filterType?: string;
  area?: string;
  packageId?: number | null;
  customerIds?: number[];
}) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const soonStr = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const where: string[] = ['c.is_deleted = 0', "c.whatsapp_number != ''", 'COALESCE(c.whatsapp_opt_in, 1) = 1'];
  const params: unknown[] = [];

  if (Array.isArray(b.customerIds) && b.customerIds.length > 0) {
    const placeholders = b.customerIds.map((_, i) => `$${params.length + i + 1}`).join(',');
    params.push(...b.customerIds.map(Number));
    where.push(`c.id IN (${placeholders})`);
  }
  if (b.area && b.area !== 'all') {
    params.push(b.area);
    where.push(`c.area = $${params.length}`);
  }
  if (b.packageId) {
    params.push(Number(b.packageId));
    where.push(`cs.package_id = $${params.length}`);
  }

  switch (b.filterType) {
    case 'unpaid':
      where.push("c.payment_status IN ('unpaid', 'partial', 'overdue')");
      break;
    case 'due_soon':
      params.push(todayStr, soonStr);
      where.push(
        `EXISTS (SELECT 1 FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status IN ('unpaid', 'partial') AND i.due_date >= $${params.length - 1} AND i.due_date <= $${params.length})`
      );
      break;
    case 'isolated':
      where.push("c.status = 'isolated'");
      break;
    case 'active':
      where.push("c.status = 'active'");
      break;
    default:
      break;
  }

  return db.query<{
    id: number;
    customer_code: string;
    full_name: string;
    area: string;
    whatsapp_number: string;
    package_name: string | null;
    latest_invoice_id: number | null;
    latest_invoice_number: string | null;
    latest_period: string | null;
    latest_due_date: string | null;
    latest_remaining: number | null;
  }>(
    `SELECT c.id, c.customer_code, c.full_name, c.area, c.whatsapp_number,
            p.name as package_name,
            (SELECT i.id FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status != 'cancelled' ORDER BY i.id DESC LIMIT 1) as latest_invoice_id,
            (SELECT i.invoice_number FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status != 'cancelled' ORDER BY i.id DESC LIMIT 1) as latest_invoice_number,
            (SELECT i.billing_period FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status != 'cancelled' ORDER BY i.id DESC LIMIT 1) as latest_period,
            (SELECT i.due_date FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status != 'cancelled' ORDER BY i.id DESC LIMIT 1) as latest_due_date,
            (SELECT i.remaining_amount FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status != 'cancelled' ORDER BY i.id DESC LIMIT 1) as latest_remaining
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE ${where.join(' AND ')}
     ORDER BY c.full_name ASC`,
    params
  );
}

router.post('/billing/whatsapp/preview-bulk', requirePermission('whatsapp:send'), async (req, res) => {
  const b = req.body || {};
  const targets = await queryCustomersForWaFilter(b);
  const templateKey = String(b.templateKey || 'invoice');
  let templateContent = String(b.customMessage || '').trim();
  if (!templateContent) {
    const tpl = await db.queryOne<{ content: string }>(
      'SELECT content FROM whatsapp_templates WHERE template_key = $1',
      [templateKey]
    );
    templateContent = tpl?.content || '';
  }

  const sample = targets[0];
  const samplePreview = sample
    ? renderWaTemplate(templateContent, {
        nama_pelanggan: sample.full_name,
        periode: sample.latest_period ? formatPeriodeLabel(sample.latest_period) : formatPeriodeLabel(new Date().toISOString().slice(0, 7)),
        nomor_invoice: sample.latest_invoice_number || 'INV-PREVIEW',
        nama_paket: sample.package_name || 'Paket Internet',
        total_tagihan: formatRupiahServer(Number(sample.latest_remaining || 0)),
        tanggal_jatuh_tempo: sample.latest_due_date ? formatTanggalIndonesiaServer(sample.latest_due_date) : '-',
        jumlah_pembayaran: formatRupiahServer(0),
        sisa_tagihan: formatRupiahServer(Number(sample.latest_remaining || 0)),
        wilayah: sample.area || 'Umum',
      })
    : renderWaTemplate(templateContent, {
        nama_pelanggan: 'Pelanggan Khalifa',
        periode: formatPeriodeLabel(new Date().toISOString().slice(0, 7)),
        nomor_invoice: 'INV-CONTOH-001',
        nama_paket: 'Paket Home 10 Mbps',
        total_tagihan: 'Rp 165.000',
        tanggal_jatuh_tempo: '10 Desember 2026',
        jumlah_pembayaran: 'Rp 165.000',
        sisa_tagihan: 'Rp 0',
        wilayah: 'Zona A',
      });

  res.json({
    recipientCount: targets.length,
    recipients: targets.slice(0, 50),
    samplePreview,
  });
});

router.post('/billing/whatsapp/send-bulk', requirePermission('whatsapp:send'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const templateKey = String(b.templateKey || 'invoice');
  const catStatus = await isWhatsappCategoryEnabled(templateKey);
  if (!catStatus.enabled) {
    res.status(400).json({
      error: `Kategori notifikasi "${catStatus.title || templateKey}" sedang dinonaktifkan (OFF) di Editor Template Pesan WhatsApp.`,
    });
    return;
  }

  const targets = await queryCustomersForWaFilter(b);
  let templateContent = String(b.customMessage || '').trim();
  if (!templateContent) {
    const tpl = await db.queryOne<{ content: string }>(
      'SELECT content FROM whatsapp_templates WHERE template_key = $1',
      [templateKey]
    );
    templateContent = tpl?.content || '';
  }
  if (!templateContent) {
    res.status(400).json({ error: 'Isi pesan / template tidak boleh kosong' });
    return;
  }

  const rateCfg = await getWhatsAppRateConfig();
  const campaignId = `WA-${Date.now()}`;
  const delayMs = b.delaySec
    ? Math.min(30000, Math.max(rateCfg.delay_per_message_ms, Number(b.delaySec) * 1000))
    : rateCfg.delay_per_message_ms;
  const scheduledAt = b.scheduledAt ? String(b.scheduledAt) : null;

  let queuedCount = 0;
  let skippedDuplicate = 0;

  for (let idx = 0; idx < targets.length; idx++) {
    const t = targets[idx];
    const batchNum = Math.floor(idx / rateCfg.max_per_batch) + 1;
    const batchId = `${campaignId}-B${batchNum}`;
    const body = renderWaTemplate(templateContent, {
      nama_pelanggan: t.full_name,
      periode: t.latest_period ? formatPeriodeLabel(t.latest_period) : formatPeriodeLabel(new Date().toISOString().slice(0, 7)),
      nomor_invoice: t.latest_invoice_number || '-',
      nama_paket: t.package_name || 'Paket Internet',
      total_tagihan: formatRupiahServer(Number(t.latest_remaining || 0)),
      tanggal_jatuh_tempo: t.latest_due_date ? formatTanggalIndonesiaServer(t.latest_due_date) : '-',
      jumlah_pembayaran: formatRupiahServer(0),
      sisa_tagihan: formatRupiahServer(Number(t.latest_remaining || 0)),
      wilayah: t.area || 'Umum',
    });

    const enq = await enqueueWhatsAppMessage({
      customerId: t.id,
      invoiceId: t.latest_invoice_id,
      campaignId,
      batchId,
      phone: t.whatsapp_number,
      recipientName: t.full_name,
      templateKey,
      messageBody: body,
      scheduledAt,
      delayMs,
      preventDuplicateToday: Boolean(b.preventDuplicate !== false),
      respectCooldown: Boolean(b.respectCooldown !== false),
    });
    if (enq.queued) queuedCount++;
    else skippedDuplicate++;
  }

  await writeAuditLog(req, 'SEND_WA_BULK', 'whatsapp', campaignId, `Antrekan ${queuedCount} pesan WA massal (${skippedDuplicate} duplikat/cooldown dilewati)`);
  res.json({ campaignId, queuedCount, skippedDuplicate, totalMatched: targets.length });
});

router.post('/billing/whatsapp/send-single', requirePermission('whatsapp:send'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const phone = String(b.phone || '').trim();
  const message = String(b.message || '').trim();
  if (!phone || !message) {
    res.status(400).json({ error: 'Nomor WhatsApp dan isi pesan wajib diisi' });
    return;
  }
  const enq = await enqueueWhatsAppMessage({
    customerId: b.customerId ? Number(b.customerId) : null,
    invoiceId: b.invoiceId ? Number(b.invoiceId) : null,
    phone,
    recipientName: String(b.recipientName || phone),
    templateKey: String(b.templateKey || 'manual'),
    messageBody: message,
    preventDuplicateToday: false,
    respectCooldown: false,
  });
  await writeAuditLog(req, 'SEND_WA_SINGLE', 'whatsapp', enq.messageId || 0, `Kirim WA ke ${phone}`);
  res.json(enq);
});

router.post('/billing/whatsapp/queue/stop', requirePermission('whatsapp:send'), async (req: AuthenticatedRequest, res) => {
  const stoppedQueue = await db.run(
    `UPDATE notification_queue SET status = 'stopped', updated_at = CURRENT_TIMESTAMP WHERE status IN ('pending', 'processing')`
  );
  await db.run(
    `UPDATE whatsapp_messages SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE status IN ('queued', 'sending')`
  );
  await writeAuditLog(req, 'STOP_WA_QUEUE', 'whatsapp', 'queue', `Menghentikan ${stoppedQueue.changes} antrean WA`);
  res.json({ stopped: stoppedQueue.changes });
});

router.post('/billing/whatsapp/messages/:id/retry', requirePermission('whatsapp:send'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const msg = await db.queryOne<{ id: number; status: string; template_key: string }>(
    'SELECT id, status, template_key FROM whatsapp_messages WHERE id = $1',
    [id]
  );
  if (!msg) {
    res.status(404).json({ error: 'Pesan tidak ditemukan' });
    return;
  }
  const catStatus = await isWhatsappCategoryEnabled(msg.template_key);
  if (!catStatus.enabled) {
    res.status(400).json({
      error: `Tidak dapat mengirim ulang karena kategori "${catStatus.title || msg.template_key}" sedang dinonaktifkan (OFF).`,
    });
    return;
  }
  // Cancel any stale/waiting queue entries for this messageId to prevent duplicate sends
  const activeJobs = await db.query<{ id: number; payload_json: string }>(
    `SELECT id, payload_json FROM notification_queue WHERE status IN ('pending', 'processing')`
  );
  for (const job of activeJobs) {
    try {
      const parsed = JSON.parse(job.payload_json) as { messageId?: number };
      if (Number(parsed.messageId) === id) {
        await db.run(
          `UPDATE notification_queue SET status = 'stopped', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [job.id]
        );
      }
    } catch {
      // Ignore malformed legacy payload rows
    }
  }
  await db.run(
    `UPDATE whatsapp_messages SET status = 'queued', error_message = '', next_retry_at = NULL WHERE id = $1`,
    [id]
  );
  await db.run(
    `INSERT INTO notification_queue (job_type, payload_json, status, delay_ms, scheduled_at)
     VALUES ('whatsapp_send', $1, 'pending', 500, NULL)`,
    [JSON.stringify({ messageId: id })]
  );
  triggerWhatsAppQueueNow();
  await writeAuditLog(req, 'RETRY_WA_MESSAGE', 'whatsapp_message', id, 'Kirim ulang / dorong pengiriman pesan WA');
  res.json({ ok: true });
});

export default router;
