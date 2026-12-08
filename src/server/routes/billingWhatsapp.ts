import { Router } from 'express';
import { db } from '../db/index.ts';
import { encryptSecret } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  disconnectWhatsAppSession,
  enqueueWhatsAppMessage,
  getWhatsAppSessionInfo,
  renderWaTemplate,
  startWhatsAppQrPairing,
} from '../billing/whatsappGateway.ts';
import { formatPeriodeLabel, formatRupiahServer, formatTanggalIndonesiaServer } from '../billing/billingEngine.ts';

const router = Router();
router.use(requireAuth);

router.get('/billing/whatsapp/session', requirePermission('whatsapp:send'), async (_req, res) => {
  const session = await getWhatsAppSessionInfo();
  const sysRows = await db.query<{ key: string; value: string }>(
    `SELECT key, value FROM system_settings WHERE key IN ('wa_cloud_phone_id', 'wa_baileys_bridge_url', 'wa_cloud_token_enc')`
  );
  const map = new Map(sysRows.map((r) => [r.key, r.value]));
  res.json({
    session,
    config: {
      wa_cloud_phone_id: map.get('wa_cloud_phone_id') || '',
      wa_baileys_bridge_url: map.get('wa_baileys_bridge_url') || '',
      has_cloud_token: Boolean(map.get('wa_cloud_token_enc')),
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
  const session = await startWhatsAppQrPairing();
  await writeAuditLog(req, 'START_WA_PAIRING', 'whatsapp', session.id, 'Memulai pairing QR WhatsApp');
  res.json(session);
});

router.post('/billing/whatsapp/confirm-paired', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const session = await getWhatsAppSessionInfo();
  const phone = String(req.body?.phone_number || session.phone_number || '').trim();
  await db.run(
    `UPDATE whatsapp_sessions SET status = 'connected', phone_number = $1, qr_payload = '', last_connected_at = CURRENT_TIMESTAMP, last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
    [phone, session.id]
  );
  await writeAuditLog(req, 'CONFIRM_WA_CONNECTED', 'whatsapp', session.id, `Sesi WhatsApp terhubung (${phone})`);
  res.json(await getWhatsAppSessionInfo());
});

router.post('/billing/whatsapp/disconnect', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const session = await disconnectWhatsAppSession();
  await writeAuditLog(req, 'DISCONNECT_WA', 'whatsapp', session.id, 'Memutus sesi WhatsApp');
  res.json(session);
});

// --- TEMPLATES ---
router.get('/billing/whatsapp/templates', requirePermission('whatsapp:send'), async (_req, res) => {
  const rows = await db.query('SELECT * FROM whatsapp_templates ORDER BY id ASC');
  res.json(rows);
});

router.put('/billing/whatsapp/templates/:key', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const key = String(req.params.key || '').trim();
  const content = String(req.body?.content || '').trim();
  if (!content) {
    res.status(400).json({ error: 'Isi template tidak boleh kosong' });
    return;
  }
  await db.run(
    `UPDATE whatsapp_templates SET content = $1, title = COALESCE(NULLIF($2, ''), title), updated_at = CURRENT_TIMESTAMP WHERE template_key = $3`,
    [content, String(req.body?.title || '').trim(), key]
  );
  await writeAuditLog(req, 'UPDATE_WA_TEMPLATE', 'whatsapp_template', key, `Update template WA ${key}`);
  res.json({ ok: true });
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
  res.json({
    items: rows,
    stats: {
      queued: Number(stats?.queued || 0),
      sent: Number(stats?.sent || 0),
      failed: Number(stats?.failed || 0),
      cancelled: Number(stats?.cancelled || 0),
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
  const where: string[] = ['c.is_deleted = 0', "c.whatsapp_number != ''"];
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
  if (!templateContent) {
    res.status(400).json({ error: 'Isi pesan / template tidak boleh kosong' });
    return;
  }

  const campaignId = `WA-${Date.now()}`;
  const delayMs = Math.min(15000, Math.max(500, Number(b.delaySec || 3) * 1000));
  const scheduledAt = b.scheduledAt ? String(b.scheduledAt) : null;

  let queuedCount = 0;
  let skippedDuplicate = 0;

  for (const t of targets) {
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
      phone: t.whatsapp_number,
      recipientName: t.full_name,
      templateKey,
      messageBody: body,
      scheduledAt,
      delayMs,
      preventDuplicateToday: Boolean(b.preventDuplicate !== false),
    });
    if (enq.queued) queuedCount++;
    else skippedDuplicate++;
  }

  await writeAuditLog(req, 'SEND_WA_BULK', 'whatsapp', campaignId, `Antrekan ${queuedCount} pesan WA massal (${skippedDuplicate} duplikat dilewati)`);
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
  });
  await writeAuditLog(req, 'SEND_WA_SINGLE', 'whatsapp', enq.messageId || 0, `Kirim WA ke ${phone}`);
  res.json(enq);
});

router.post('/billing/whatsapp/queue/stop', requirePermission('whatsapp:send'), async (req: AuthenticatedRequest, res) => {
  const stoppedQueue = await db.run(
    `UPDATE notification_queue SET status = 'stopped', updated_at = CURRENT_TIMESTAMP WHERE status = 'pending'`
  );
  await db.run(`UPDATE whatsapp_messages SET status = 'cancelled' WHERE status = 'queued'`);
  await writeAuditLog(req, 'STOP_WA_QUEUE', 'whatsapp', 'queue', `Menghentikan ${stoppedQueue.changes} antrean WA`);
  res.json({ stopped: stoppedQueue.changes });
});

router.post('/billing/whatsapp/messages/:id/retry', requirePermission('whatsapp:send'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const msg = await db.queryOne<{ id: number; status: string }>('SELECT id, status FROM whatsapp_messages WHERE id = $1', [id]);
  if (!msg) {
    res.status(404).json({ error: 'Pesan tidak ditemukan' });
    return;
  }
  await db.run(`UPDATE whatsapp_messages SET status = 'queued', error_message = '' WHERE id = $1`, [id]);
  await db.run(
    `INSERT INTO notification_queue (job_type, payload_json, status, delay_ms)
     VALUES ('whatsapp_send', $1, 'pending', 1500)`,
    [JSON.stringify({ messageId: id })]
  );
  await writeAuditLog(req, 'RETRY_WA_MESSAGE', 'whatsapp_message', id, 'Kirim ulang pesan WA gagal');
  res.json({ ok: true });
});

export default router;
