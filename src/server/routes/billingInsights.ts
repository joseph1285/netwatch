import { Router } from 'express';
import { db } from '../db/index.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import { getBillingLocalParts, getBillingSettings } from '../billing/billingEngine.ts';
import {
  createAndSendTelegramBackup,
  getTelegramBackupSchedule,
  saveTelegramBackupSchedule,
} from '../billing/telegramBackup.ts';

const router = Router();
router.use(requireAuth);

// =============================================================================
// 1. REKAP & SETORAN RESELLER / CABANG
// =============================================================================
router.get('/billing/reseller-settlements', requirePermission('finance:read'), async (req, res) => {
  const period = /^\d{4}-\d{2}$/.test(String(req.query.period || ''))
    ? String(req.query.period)
    : getBillingLocalParts().period;
  const startDate = `${period}-01`;
  const [yStr, mStr] = period.split('-');
  const lastDay = new Date(Number(yStr), Number(mStr), 0).getDate();
  const endDate = `${period}-${String(lastDay).padStart(2, '0')}`;

  // Per-branch aggregation (verified payments in period)
  const branchRows = await db.query<{
    branch_id: number;
    branch_code: string;
    branch_name: string;
    fee_amount: number;
    customer_count: number;
    tx_count: number;
    gross_amount: number;
    share_amount: number;
    net_hq_amount: number;
    pending_count: number;
    pending_net_amount: number;
    deposited_amount: number;
  }>(
    `SELECT
       b.id as branch_id,
       b.branch_code,
       b.name as branch_name,
       COALESCE(b.fee_amount, 0) as fee_amount,
       (SELECT COUNT(*) FROM customers c WHERE c.branch_id = b.id AND c.is_deleted = 0) as customer_count,
       COALESCE((
         SELECT COUNT(*) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id = b.id AND p.is_deleted = 0 AND p.status = 'verified'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as tx_count,
       COALESCE((
         SELECT SUM(p.total_paid) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id = b.id AND p.is_deleted = 0 AND p.status = 'verified'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as gross_amount,
       COALESCE((
         SELECT SUM(COALESCE(p.branch_share_amount, 0)) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id = b.id AND p.is_deleted = 0 AND p.status = 'verified'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as share_amount,
       COALESCE((
         SELECT SUM(COALESCE(p.hq_net_amount, MAX(0, p.total_paid - COALESCE(p.branch_share_amount, 0)))) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id = b.id AND p.is_deleted = 0 AND p.status = 'verified'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as net_hq_amount,
       COALESCE((
         SELECT COUNT(*) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id = b.id AND p.is_deleted = 0 AND p.status = 'pending'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as pending_count,
       COALESCE((
         SELECT SUM(COALESCE(p.hq_net_amount, MAX(0, p.total_paid - COALESCE(p.branch_share_amount, 0)))) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id = b.id AND p.is_deleted = 0 AND p.status = 'pending'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as pending_net_amount,
       COALESCE((
         SELECT SUM(rs.deposited_amount) FROM reseller_settlements rs
         WHERE rs.scope_type = 'branch' AND rs.branch_id = b.id AND rs.billing_period = $3
       ), 0) as deposited_amount
     FROM branches b
     ORDER BY b.name ASC`,
    [startDate, endDate, period]
  );

  // Standalone reseller customers (not assigned to a branch)
  const standaloneReseller = await db.queryOne<{
    customer_count: number;
    tx_count: number;
    gross_amount: number;
    share_amount: number;
    net_hq_amount: number;
    pending_count: number;
    pending_net_amount: number;
    deposited_amount: number;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM customers c WHERE c.is_deleted = 0 AND c.branch_id IS NULL AND COALESCE(c.customer_category, 'utama') = 'reseller') as customer_count,
       COALESCE((
         SELECT COUNT(*) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id IS NULL AND COALESCE(c.customer_category, 'utama') = 'reseller'
           AND p.is_deleted = 0 AND p.status = 'verified'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as tx_count,
       COALESCE((
         SELECT SUM(p.total_paid) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id IS NULL AND COALESCE(c.customer_category, 'utama') = 'reseller'
           AND p.is_deleted = 0 AND p.status = 'verified'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as gross_amount,
       COALESCE((
         SELECT SUM(COALESCE(p.branch_share_amount, 0)) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id IS NULL AND COALESCE(c.customer_category, 'utama') = 'reseller'
           AND p.is_deleted = 0 AND p.status = 'verified'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as share_amount,
       COALESCE((
         SELECT SUM(COALESCE(p.hq_net_amount, MAX(0, p.total_paid - COALESCE(p.branch_share_amount, 0)))) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id IS NULL AND COALESCE(c.customer_category, 'utama') = 'reseller'
           AND p.is_deleted = 0 AND p.status = 'verified'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as net_hq_amount,
       COALESCE((
         SELECT COUNT(*) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id IS NULL AND COALESCE(c.customer_category, 'utama') = 'reseller'
           AND p.is_deleted = 0 AND p.status = 'pending'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as pending_count,
       COALESCE((
         SELECT SUM(COALESCE(p.hq_net_amount, MAX(0, p.total_paid - COALESCE(p.branch_share_amount, 0)))) FROM payments p
         JOIN customers c ON c.id = p.customer_id
         WHERE c.branch_id IS NULL AND COALESCE(c.customer_category, 'utama') = 'reseller'
           AND p.is_deleted = 0 AND p.status = 'pending'
           AND COALESCE(NULLIF(p.paid_at, ''), substr(p.created_at, 1, 10)) BETWEEN $1 AND $2
       ), 0) as pending_net_amount,
       COALESCE((
         SELECT SUM(rs.deposited_amount) FROM reseller_settlements rs
         WHERE rs.scope_type = 'reseller' AND rs.billing_period = $3
       ), 0) as deposited_amount`,
    [startDate, endDate, period]
  );

  const history = await db.query(
    `SELECT rs.*, b.name as branch_name, b.branch_code
     FROM reseller_settlements rs
     LEFT JOIN branches b ON b.id = rs.branch_id
     WHERE rs.billing_period = $1
     ORDER BY rs.id DESC
     LIMIT 100`,
    [period]
  );

  const recaps: Array<{
    scope_type: 'branch' | 'reseller';
    branch_id: number | null;
    scope_label: string;
    customer_count: number;
    tx_count: number;
    gross_amount: number;
    share_amount: number;
    net_hq_amount: number;
    pending_count: number;
    pending_net_amount: number;
    deposited_amount: number;
    remaining_to_deposit: number;
  }> = [
    ...branchRows.map((b) => ({
      scope_type: 'branch' as const,
      branch_id: b.branch_id,
      scope_label: `${b.branch_name} (${b.branch_code})`,
      customer_count: Number(b.customer_count || 0),
      tx_count: Number(b.tx_count || 0),
      gross_amount: Number(b.gross_amount || 0),
      share_amount: Number(b.share_amount || 0),
      net_hq_amount: Number(b.net_hq_amount || 0),
      pending_count: Number(b.pending_count || 0),
      pending_net_amount: Number(b.pending_net_amount || 0),
      deposited_amount: Number(b.deposited_amount || 0),
      remaining_to_deposit: Math.max(0, Number(b.net_hq_amount || 0) - Number(b.deposited_amount || 0)),
    })),
  ];

  if (standaloneReseller && (Number(standaloneReseller.customer_count) > 0 || Number(standaloneReseller.tx_count) > 0 || Number(standaloneReseller.deposited_amount) > 0)) {
    recaps.push({
      scope_type: 'reseller' as const,
      branch_id: null,
      scope_label: 'Pelanggan Reseller (Non-Cabang)',
      customer_count: Number(standaloneReseller.customer_count || 0),
      tx_count: Number(standaloneReseller.tx_count || 0),
      gross_amount: Number(standaloneReseller.gross_amount || 0),
      share_amount: Number(standaloneReseller.share_amount || 0),
      net_hq_amount: Number(standaloneReseller.net_hq_amount || 0),
      pending_count: Number(standaloneReseller.pending_count || 0),
      pending_net_amount: Number(standaloneReseller.pending_net_amount || 0),
      deposited_amount: Number(standaloneReseller.deposited_amount || 0),
      remaining_to_deposit: Math.max(
        0,
        Number(standaloneReseller.net_hq_amount || 0) - Number(standaloneReseller.deposited_amount || 0)
      ),
    });
  }

  const totals = recaps.reduce(
    (acc, r) => ({
      gross: acc.gross + r.gross_amount,
      share: acc.share + r.share_amount,
      netHq: acc.netHq + r.net_hq_amount,
      deposited: acc.deposited + r.deposited_amount,
      remaining: acc.remaining + r.remaining_to_deposit,
      pendingNet: acc.pendingNet + r.pending_net_amount,
    }),
    { gross: 0, share: 0, netHq: 0, deposited: 0, remaining: 0, pendingNet: 0 }
  );

  res.json({ period, totals, recaps, history });
});

router.post('/billing/reseller-settlements', requirePermission('finance:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const scopeType = b.scope_type === 'reseller' ? 'reseller' : 'branch';
  const branchId = scopeType === 'branch' && Number(b.branch_id) > 0 ? Number(b.branch_id) : null;
  const period = /^\d{4}-\d{2}$/.test(String(b.billing_period || ''))
    ? String(b.billing_period)
    : getBillingLocalParts().period;
  const depositedAmount = Math.max(0, Math.round(Number(b.deposited_amount || 0)));
  if (depositedAmount <= 0) {
    res.status(400).json({ error: 'Nominal setoran harus lebih dari Rp 0' });
    return;
  }
  const paymentMethod = ['cash', 'bank_transfer', 'qris', 'va', 'dana', 'seabank', 'manual'].includes(b.payment_method)
    ? String(b.payment_method)
    : 'bank_transfer';
  const settledAt = /^\d{4}-\d{2}-\d{2}$/.test(String(b.settled_at || ''))
    ? String(b.settled_at)
    : getBillingLocalParts().dateStr;
  const code = `SET-${period.replace('-', '')}-${Date.now().toString(36).toUpperCase().slice(-5)}`;
  const scopeLabel = String(b.scope_label || (scopeType === 'reseller' ? 'Pelanggan Reseller (Non-Cabang)' : 'Cabang')).trim();

  const ins = await db.run(
    `INSERT INTO reseller_settlements (
       settlement_code, scope_type, branch_id, scope_label, billing_period,
       gross_amount, share_amount, net_hq_amount, deposited_amount,
       payment_method, notes, settled_at, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      code,
      scopeType,
      branchId,
      scopeLabel,
      period,
      Math.max(0, Math.round(Number(b.gross_amount || 0))),
      Math.max(0, Math.round(Number(b.share_amount || 0))),
      Math.max(0, Math.round(Number(b.net_hq_amount || 0))),
      depositedAmount,
      paymentMethod,
      String(b.notes || '').trim().slice(0, 400),
      settledAt,
      req.auth?.username || 'admin',
    ]
  );

  await writeAuditLog(
    req,
    'RECORD_RESELLER_SETTLEMENT',
    'reseller_settlement',
    ins.lastInsertId,
    `Catat setoran ${code} (${scopeLabel}) periode ${period} sebesar Rp ${depositedAmount}`
  );
  res.status(201).json({ id: ins.lastInsertId, settlement_code: code });
});

router.delete('/billing/reseller-settlements/:id', requirePermission('finance:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ id: number; settlement_code: string }>(
    'SELECT id, settlement_code FROM reseller_settlements WHERE id = $1',
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'Data setoran tidak ditemukan' });
    return;
  }
  await db.run('DELETE FROM reseller_settlements WHERE id = $1', [id]);
  await writeAuditLog(req, 'DELETE_RESELLER_SETTLEMENT', 'reseller_settlement', id, `Hapus catatan setoran ${existing.settlement_code}`);
  res.json({ ok: true });
});

// =============================================================================
// 2. BACKUP DATABASE OTOMATIS KE TELEGRAM
// =============================================================================
router.get('/billing/backups/telegram-schedule', requirePermission('settings:manage'), async (_req, res) => {
  const [schedule, channels] = await Promise.all([
    getTelegramBackupSchedule(),
    db.query<{ id: number; name: string; enabled: number | boolean }>(
      "SELECT id, name, enabled FROM notification_channels WHERE channel_type = 'telegram' ORDER BY id ASC"
    ),
  ]);
  res.json({ schedule, channels });
});

router.put('/billing/backups/telegram-schedule', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const cur = await getTelegramBackupSchedule();
  const next = await saveTelegramBackupSchedule({
    ...cur,
    enabled: b.enabled !== undefined ? Boolean(b.enabled) : cur.enabled,
    frequency: b.frequency === 'weekly' ? 'weekly' : 'daily',
    hour_hhmm: /^\d{2}:\d{2}$/.test(String(b.hour_hhmm || '')) ? String(b.hour_hhmm) : cur.hour_hhmm,
    weekday:
      b.weekday !== undefined
        ? Math.min(6, Math.max(0, Math.round(Number(b.weekday) || 0)))
        : cur.weekday,
    channel_id:
      b.channel_id === null || b.channel_id === '' || Number(b.channel_id) <= 0
        ? null
        : b.channel_id !== undefined
          ? Number(b.channel_id)
          : cur.channel_id,
    keep_files:
      b.keep_files !== undefined
        ? Math.min(90, Math.max(3, Math.round(Number(b.keep_files) || 14)))
        : cur.keep_files,
  });
  await writeAuditLog(
    req,
    'UPDATE_TELEGRAM_BACKUP_SCHEDULE',
    'backup_schedule',
    1,
    `Update jadwal backup Telegram (${next.enabled ? 'aktif' : 'nonaktif'}, ${next.frequency} ${next.hour_hhmm})`
  );
  res.json({ schedule: next });
});

router.post('/billing/backups/telegram-send-now', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const cfg = await getTelegramBackupSchedule();
  const channelId =
    req.body?.channel_id && Number(req.body.channel_id) > 0
      ? Number(req.body.channel_id)
      : cfg.channel_id;
  const result = await createAndSendTelegramBackup({
    type: 'manual',
    actor: req.auth?.username || 'admin',
    channelId,
    keepFiles: cfg.keep_files,
  });
  await writeAuditLog(
    req,
    'SEND_TELEGRAM_BACKUP',
    'backup',
    result.backupId,
    result.ok
      ? `Kirim backup ${result.backupName} ke Telegram (${result.sentCount} channel)`
      : `Backup ${result.backupName} tersimpan lokal, gagal kirim Telegram: ${result.errors[0] || '-'}`
  );
  if (result.ok) {
    await saveTelegramBackupSchedule({
      ...cfg,
      last_sent_at: new Date().toISOString(),
      last_error: '',
    });
  }
  res.status(result.ok ? 200 : 400).json(result);
});

// =============================================================================
// 3. ANTREAN ISOLIR TERJADWAL + TUNDA ISOLIR (JANJI BAYAR)
// =============================================================================
router.get('/billing/isolir/queue', requirePermission('billing:read'), async (_req, res) => {
  const settings = await getBillingSettings();
  const graceDays = Math.max(0, Number(settings.grace_period_days || 0));
  const todayStr = getBillingLocalParts().dateStr;
  const cutoffDate = getBillingLocalParts(new Date(Date.now() - graceDays * 86_400_000)).dateStr;
  const upcomingDate = getBillingLocalParts(new Date(Date.now() + 3 * 86_400_000)).dateStr;

  const rows = await db.query<{
    customer_id: number;
    customer_code: string;
    full_name: string;
    whatsapp_number: string;
    area: string;
    status: string;
    isolir_exempt: number;
    is_free_customer: number;
    isolir_postponed_until: string;
    isolir_postponed_reason: string;
    service_type: string;
    pppoe_username: string;
    package_name: string;
    router_name: string;
    earliest_due_date: string;
    invoice_count: number;
    total_remaining: number;
  }>(
    `SELECT
       c.id as customer_id,
       c.customer_code,
       c.full_name,
       COALESCE(c.whatsapp_number, '') as whatsapp_number,
       COALESCE(c.area, '') as area,
       c.status,
       COALESCE(c.isolir_exempt, 0) as isolir_exempt,
       COALESCE(c.is_free_customer, 0) as is_free_customer,
       COALESCE(c.isolir_postponed_until, '') as isolir_postponed_until,
       COALESCE(c.isolir_postponed_reason, '') as isolir_postponed_reason,
       COALESCE(cs.service_type, 'pppoe') as service_type,
       COALESCE(cs.pppoe_username, cs.ip_address, '') as pppoe_username,
       COALESCE(p.name, '-') as package_name,
       COALESCE(r.name, '-') as router_name,
       MIN(i.due_date) as earliest_due_date,
       COUNT(i.id) as invoice_count,
       SUM(i.remaining_amount) as total_remaining
     FROM customers c
     JOIN invoices i ON i.customer_id = c.id
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     LEFT JOIN routers r ON r.id = cs.router_id
     WHERE c.is_deleted = 0
       AND c.status = 'active'
       AND c.isolir_exempt = 0
       AND c.is_free_customer = 0
       AND i.is_deleted = 0
       AND i.status IN ('unpaid', 'partial', 'overdue')
       AND i.remaining_amount > 0
       AND i.due_date <= $1
     GROUP BY c.id
     ORDER BY MIN(i.due_date) ASC, c.full_name ASC`,
    [upcomingDate]
  );

  const items = rows.map((r) => {
    const postponedActive = Boolean(r.isolir_postponed_until && r.isolir_postponed_until >= todayStr);
    const dueMs = Date.parse(r.earliest_due_date);
    const todayMs = Date.parse(todayStr);
    const daysOverdue = Number.isFinite(dueMs) ? Math.floor((todayMs - dueMs) / 86_400_000) : 0;
    const willIsolateToday = r.earliest_due_date <= cutoffDate && !postponedActive;
    return {
      ...r,
      invoice_count: Number(r.invoice_count || 0),
      total_remaining: Number(r.total_remaining || 0),
      days_overdue: daysOverdue,
      postponed_active: postponedActive,
      will_isolate_today: willIsolateToday,
      queue_state: postponedActive
        ? ('postponed' as const)
        : willIsolateToday
          ? ('ready' as const)
          : ('upcoming' as const),
    };
  });

  res.json({
    graceDays,
    cutoffDate,
    isolirHour: settings.isolir_hour || '01:00',
    autoIsolirEnabled: Boolean(settings.auto_isolir_enabled),
    summary: {
      total: items.length,
      ready: items.filter((i) => i.queue_state === 'ready').length,
      postponed: items.filter((i) => i.queue_state === 'postponed').length,
      upcoming: items.filter((i) => i.queue_state === 'upcoming').length,
    },
    items,
  });
});

router.post('/billing/isolir/queue/:customerId/postpone', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const customerId = Number(req.params.customerId);
  const cust = await db.queryOne<{ id: number; full_name: string }>(
    'SELECT id, full_name FROM customers WHERE id = $1 AND is_deleted = 0',
    [customerId]
  );
  if (!cust) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
    return;
  }

  const b = req.body || {};
  if (b.clear) {
    await db.run(
      "UPDATE customers SET isolir_postponed_until = '', isolir_postponed_reason = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1",
      [customerId]
    );
    await writeAuditLog(req, 'CLEAR_ISOLIR_POSTPONE', 'customer', customerId, `Batalkan tunda isolir untuk ${cust.full_name}`);
    res.json({ ok: true, isolir_postponed_until: '' });
    return;
  }

  let untilDate = '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(b.until_date || ''))) {
    untilDate = String(b.until_date);
  } else {
    const days = Math.min(30, Math.max(1, Math.round(Number(b.days || 2))));
    untilDate = getBillingLocalParts(new Date(Date.now() + days * 86_400_000)).dateStr;
  }
  const reason = String(b.reason || 'Janji bayar').trim().slice(0, 200);

  await db.run(
    'UPDATE customers SET isolir_postponed_until = $1, isolir_postponed_reason = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3',
    [untilDate, reason, customerId]
  );
  await writeAuditLog(
    req,
    'POSTPONE_ISOLIR',
    'customer',
    customerId,
    `Tunda isolir ${cust.full_name} sampai ${untilDate} (${reason})`
  );
  res.json({ ok: true, isolir_postponed_until: untilDate, isolir_postponed_reason: reason });
});

// =============================================================================
// 4. ANALITIK PELANGGAN SERING OFFLINE / GANGGUAN
// =============================================================================
router.get('/billing/analytics/offline', requirePermission('customers:read'), async (req, res) => {
  const daysRaw = Number(req.query.days || 30);
  const days = [7, 14, 30, 90].includes(daysRaw) ? daysRaw : 30;
  const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();

  const items = await db.query<{
    customer_id: number;
    customer_code: string;
    full_name: string;
    area: string;
    connection_status: string;
    service_type: string;
    account: string;
    router_name: string;
    odp_name: string;
    rx_power_dbm: number | null;
    offline_count: number;
    total_downtime_sec: number;
    last_offline_at: string | null;
  }>(
    `SELECT
       c.id as customer_id,
       c.customer_code,
       c.full_name,
       COALESCE(c.area, '') as area,
       COALESCE(c.connection_status, 'unknown') as connection_status,
       COALESCE(cs.service_type, 'pppoe') as service_type,
       COALESCE(cs.pppoe_username, cs.ip_address, '-') as account,
       COALESCE(r.name, '-') as router_name,
       COALESCE(odp.name, '-') as odp_name,
       gd.rx_power_dbm,
       SUM(CASE WHEN e.event_type = 'offline' THEN 1 ELSE 0 END) as offline_count,
       SUM(CASE WHEN e.event_type = 'online' THEN COALESCE(e.duration_seconds, 0) ELSE 0 END) as total_downtime_sec,
       MAX(CASE WHEN e.event_type = 'offline' THEN e.created_at ELSE NULL END) as last_offline_at
     FROM customer_connection_events e
     JOIN customers c ON c.id = e.customer_id
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN routers r ON r.id = cs.router_id
     LEFT JOIN fiber_odps odp ON odp.id = c.odp_id
     LEFT JOIN genieacs_devices gd ON gd.customer_id = c.id
     WHERE c.is_deleted = 0 AND e.created_at >= $1
     GROUP BY c.id
     HAVING offline_count > 0
     ORDER BY offline_count DESC, total_downtime_sec DESC
     LIMIT 100`,
    [sinceIso]
  );

  // Also fetch currently offline customers with ODP & Rx power so panel is immediately informative even on day 1
  const currentOffline = await db.query<{
    customer_id: number;
    customer_code: string;
    full_name: string;
    area: string;
    service_type: string;
    account: string;
    router_name: string;
    odp_name: string;
    rx_power_dbm: number | null;
    offline_since_at: string | null;
  }>(
    `SELECT
       c.id as customer_id,
       c.customer_code,
       c.full_name,
       COALESCE(c.area, '') as area,
       COALESCE(cs.service_type, 'pppoe') as service_type,
       COALESCE(cs.pppoe_username, cs.ip_address, '-') as account,
       COALESCE(r.name, '-') as router_name,
       COALESCE(odp.name, '-') as odp_name,
       gd.rx_power_dbm,
       st.offline_since_at
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN routers r ON r.id = cs.router_id
     LEFT JOIN fiber_odps odp ON odp.id = c.odp_id
     LEFT JOIN genieacs_devices gd ON gd.customer_id = c.id
     LEFT JOIN customer_offline_alert_state st ON st.customer_id = c.id
     WHERE c.is_deleted = 0 AND c.status = 'active' AND c.connection_status = 'offline'
     ORDER BY c.full_name ASC
     LIMIT 100`
  );

  const totalEvents = items.reduce((acc, r) => acc + Number(r.offline_count || 0), 0);

  res.json({
    days,
    totalEvents,
    uniqueCustomers: items.length,
    currentOfflineCount: currentOffline.length,
    items: items.map((r) => ({
      ...r,
      offline_count: Number(r.offline_count || 0),
      total_downtime_sec: Number(r.total_downtime_sec || 0),
    })),
    currentOffline,
  });
});

export default router;
