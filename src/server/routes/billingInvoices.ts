import { Router } from 'express';
import { db } from '../db/index.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import { generateInvoicesForPeriod, getBillingLocalParts, getBillingSettings, refreshCustomerPaymentStatus } from '../billing/billingEngine.ts';
import { getWhatsAppSessionInfo } from '../billing/whatsappGateway.ts';
import { getRadiusStatus } from '../billing/radiusAdapter.ts';
import { getMikrotikLinkedCustomerStats } from '../billing/mikrotikCustomerStats.ts';

const router = Router();
router.use(requireAuth);

router.get('/billing/dashboard', requirePermission('billing:read'), async (req, res) => {
  const localNow = getBillingLocalParts();
  const currentPeriod = String(req.query.period || localNow.period);
  const todayStr = localNow.dateStr;
  const soonStr = getBillingLocalParts(new Date(Date.now() + 5 * 86400000)).dateStr;

  const custSummary = await db.queryOne<{
    total_customers: number;
    active_customers: number;
    isolated_customers: number;
    offline_customers: number;
    unpaid_customers: number;
  }>(
    `SELECT
       COUNT(*) as total_customers,
       SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active_customers,
       SUM(CASE WHEN status = 'isolated' THEN 1 ELSE 0 END) as isolated_customers,
       SUM(CASE WHEN connection_status = 'offline' THEN 1 ELSE 0 END) as offline_customers,
       SUM(CASE WHEN payment_status IN ('unpaid', 'partial', 'overdue') THEN 1 ELSE 0 END) as unpaid_customers
     FROM customers WHERE is_deleted = 0`
  );

  const invSummary = await db.queryOne<{
    invoices_this_month: number;
    billed_this_month: number;
    unpaid_total_all: number;
    unpaid_gross_total_all: number;
    unpaid_reseller_share_all: number;
    paid_invoices_month: number;
    unpaid_invoices_month: number;
    overdue_invoices_month: number;
  }>(
    `SELECT
       SUM(CASE WHEN i.billing_period = $1 AND i.status != 'cancelled' THEN 1 ELSE 0 END) as invoices_this_month,
       COALESCE(SUM(CASE WHEN i.billing_period = $1 AND i.status != 'cancelled' THEN i.total_amount ELSE 0 END), 0) as billed_this_month,
       COALESCE(SUM(CASE
         WHEN i.status IN ('unpaid', 'partial', 'overdue') THEN
           MAX(0, i.remaining_amount - CASE
             WHEN COALESCE(c.customer_category, 'utama') = 'reseller'
               THEN MIN(i.remaining_amount, MAX(0, COALESCE(c.reseller_share_amount, 0)))
             ELSE 0
           END)
         ELSE 0
       END), 0) as unpaid_total_all,
       COALESCE(SUM(CASE WHEN i.status IN ('unpaid', 'partial', 'overdue') THEN i.remaining_amount ELSE 0 END), 0) as unpaid_gross_total_all,
       COALESCE(SUM(CASE
         WHEN i.status IN ('unpaid', 'partial', 'overdue') AND COALESCE(c.customer_category, 'utama') = 'reseller'
           THEN MIN(i.remaining_amount, MAX(0, COALESCE(c.reseller_share_amount, 0)))
         ELSE 0
       END), 0) as unpaid_reseller_share_all,
       SUM(CASE WHEN i.billing_period = $1 AND i.status = 'paid' THEN 1 ELSE 0 END) as paid_invoices_month,
       SUM(CASE WHEN i.billing_period = $1 AND i.status IN ('unpaid', 'partial') THEN 1 ELSE 0 END) as unpaid_invoices_month,
       SUM(CASE WHEN i.billing_period = $1 AND i.status = 'overdue' THEN 1 ELSE 0 END) as overdue_invoices_month
     FROM invoices i
     LEFT JOIN customers c ON c.id = i.customer_id
     WHERE i.is_deleted = 0`,
    [currentPeriod]
  );

  const paySummary = await db.queryOne<{
    payments_count_month: number;
    revenue_month: number;
  }>(
    `SELECT
       COUNT(*) as payments_count_month,
       COALESCE(SUM(COALESCE(hq_net_amount, total_paid - COALESCE(branch_share_amount, 0))), 0) as revenue_month
     FROM payments
     WHERE is_deleted = 0 AND status = 'verified' AND paid_at LIKE $1`,
    [`${currentPeriod}%`]
  );

  const expSummary = await db.queryOne<{ expenses_month: number }>(
    `SELECT COALESCE(SUM(amount), 0) as expenses_month
     FROM expenses WHERE is_deleted = 0 AND expense_date LIKE $1`,
    [`${currentPeriod}%`]
  );

  // Monthly revenue chart (last 6 months) - uses net HQ revenue for branch split transparency
  const monthlyRevenue = await db.query<{ month: string; revenue: number; payments: number }>(
    `SELECT substr(paid_at, 1, 7) as month,
            COALESCE(SUM(COALESCE(hq_net_amount, total_paid - COALESCE(branch_share_amount, 0))), 0) as revenue,
            COUNT(*) as payments
     FROM payments
     WHERE is_deleted = 0 AND status = 'verified' AND paid_at != ''
     GROUP BY substr(paid_at, 1, 7)
     ORDER BY month ASC
     LIMIT 12`
  );

  // Customer growth chart by installation month
  const customerGrowth = await db.query<{ month: string; new_customers: number }>(
    `SELECT substr(COALESCE(NULLIF(installation_date, ''), created_at), 1, 7) as month,
            COUNT(*) as new_customers
     FROM customers
     WHERE is_deleted = 0
     GROUP BY substr(COALESCE(NULLIF(installation_date, ''), created_at), 1, 7)
     ORDER BY month ASC
     LIMIT 12`
  );

  // Recent payments
  const recentPayments = await db.query(
    `SELECT py.id, py.payment_number, py.payment_method, py.total_paid, py.status, py.paid_at,
            COALESCE(py.branch_share_amount, 0) as branch_share_amount,
            COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0)) as hq_net_amount,
            br.name as branch_name,
            c.id as customer_id, c.full_name as customer_name, c.customer_code
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     LEFT JOIN branches br ON br.id = py.submitted_by_branch_id
     WHERE py.is_deleted = 0
     ORDER BY py.id DESC
     LIMIT 8`
  );

  // Approaching due date
  const approachingDue = await db.query(
    `SELECT i.id as invoice_id, i.invoice_number, i.due_date, i.remaining_amount,
            c.id as customer_id, c.full_name, c.whatsapp_number, c.area
     FROM invoices i
     JOIN customers c ON c.id = i.customer_id
     WHERE i.is_deleted = 0 AND c.is_deleted = 0
       AND i.status IN ('unpaid', 'partial') AND i.due_date >= $1 AND i.due_date <= $2
     ORDER BY i.due_date ASC LIMIT 10`,
    [todayStr, soonStr]
  );

  // Overdue customers
  const overdueCustomers = await db.query(
    `SELECT i.id as invoice_id, i.invoice_number, i.due_date, i.remaining_amount, i.billing_period,
            c.id as customer_id, c.full_name, c.whatsapp_number, c.status as customer_status, c.area
     FROM invoices i
     JOIN customers c ON c.id = i.customer_id
     WHERE i.is_deleted = 0 AND c.is_deleted = 0
       AND i.status IN ('unpaid', 'partial', 'overdue') AND i.due_date < $1
     ORDER BY i.due_date ASC LIMIT 10`,
    [todayStr]
  );

  // Router, WhatsApp, RADIUS, and system fault notifications
  const routers = await db.query<{
    id: number;
    name: string;
    host: string;
    api_port: number;
    status: string;
    identity: string;
    last_checked: string | null;
    last_error: string;
  }>('SELECT id, name, host, api_port, status, identity, last_checked, last_error FROM routers WHERE is_active = 1 ORDER BY is_default DESC, id ASC');

  const systemAlerts = await db.query(
    `SELECT a.id, a.title, a.message, a.severity, a.triggered_at, d.device_name
     FROM alerts a
     LEFT JOIN devices d ON d.id = a.device_id
     WHERE a.status = 'ACTIVE'
     ORDER BY a.id DESC LIMIT 6`
  );

  const waSession = await getWhatsAppSessionInfo();
  const radiusStatus = await getRadiusStatus();
  const mikrotikCustomers = await getMikrotikLinkedCustomerStats();

  res.json({
    period: currentPeriod,
    customers: {
      total: Number(custSummary?.total_customers || 0),
      active: Number(custSummary?.active_customers || 0),
      unpaid: Number(custSummary?.unpaid_customers || 0),
      isolated: Number(custSummary?.isolated_customers || 0),
      offline: Number(custSummary?.offline_customers || 0),
    },
    mikrotikCustomers,
    billing: {
      invoicesThisMonth: Number(invSummary?.invoices_this_month || 0),
      billedThisMonth: Number(invSummary?.billed_this_month || 0),
      unpaidTotalAll: Number(invSummary?.unpaid_total_all || 0),
      unpaidGrossTotalAll: Number(invSummary?.unpaid_gross_total_all || 0),
      unpaidResellerShareAll: Number(invSummary?.unpaid_reseller_share_all || 0),
      paidInvoicesMonth: Number(invSummary?.paid_invoices_month || 0),
      unpaidInvoicesMonth: Number(invSummary?.unpaid_invoices_month || 0),
      overdueInvoicesMonth: Number(invSummary?.overdue_invoices_month || 0),
      paymentsCountMonth: Number(paySummary?.payments_count_month || 0),
      revenueMonth: Number(paySummary?.revenue_month || 0),
      expensesMonth: Number(expSummary?.expenses_month || 0),
    },
    charts: {
      monthlyRevenue,
      customerGrowth,
    },
    integrations: {
      mikrotik: {
        totalRouters: routers.length,
        onlineRouters: routers.filter((r) => r.status === 'ONLINE').length,
        routers,
      },
      whatsapp: {
        status: waSession.status,
        provider: waSession.provider,
        phoneNumber: waSession.phone_number,
        displayName: waSession.display_name,
        lastError: waSession.last_error,
      },
      radius: radiusStatus,
    },
    recentPayments,
    approachingDue,
    overdueCustomers,
    systemAlerts,
  });
});

// --- INVOICES ---
router.get('/billing/invoices', requirePermission('billing:read'), async (req, res) => {
  const period = String(req.query.period || '').trim();
  const status = String(req.query.status || '').trim();
  const search = String(req.query.search || '').trim();
  const customerId = req.query.customerId ? Number(req.query.customerId) : null;
  const sortBy = String(req.query.sortBy || 'default').trim();
  const sortDir = String(req.query.sortDir || 'asc').trim().toLowerCase() === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(200, Math.max(10, Number(req.query.limit || 25)));
  const offset = (page - 1) * limit;

  const where: string[] = ['i.is_deleted = 0'];
  const params: unknown[] = [];

  if (period && period !== 'all') {
    params.push(period);
    where.push(`i.billing_period = $${params.length}`);
  }
  if (status && status !== 'all') {
    params.push(status);
    where.push(`i.status = $${params.length}`);
  }
  if (customerId) {
    params.push(customerId);
    where.push(`i.customer_id = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(`(i.invoice_number ILIKE $${idx} OR c.full_name ILIKE $${idx} OR c.customer_code ILIKE $${idx})`);
  }

  let orderBySql = 'i.id DESC';
  if (sortBy === 'status') {
    if (sortDir === 'asc') {
      // Terlambat paling atas -> Belum Dibayar / Sebagian -> Lunas paling bawah -> Dibatalkan terakhir
      orderBySql = `CASE i.status
        WHEN 'overdue' THEN 1
        WHEN 'unpaid' THEN 2
        WHEN 'partial' THEN 3
        WHEN 'paid' THEN 4
        WHEN 'cancelled' THEN 5
        ELSE 6
      END ASC, i.due_date ASC, i.id DESC`;
    } else {
      // Urutan terbalik: Lunas paling atas -> Sebagian / Belum Dibayar -> Terlambat -> Dibatalkan terakhir
      orderBySql = `CASE i.status
        WHEN 'paid' THEN 1
        WHEN 'partial' THEN 2
        WHEN 'unpaid' THEN 3
        WHEN 'overdue' THEN 4
        WHEN 'cancelled' THEN 5
        ELSE 6
      END ASC, i.due_date DESC, i.id DESC`;
    }
  }

  const whereSql = where.join(' AND ');
  const totalRow = await db.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) as cnt FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE ${whereSql}`,
    params
  );

  const rows = await db.query(
    `SELECT i.*, c.customer_code, c.full_name as customer_name, c.whatsapp_number, c.area, c.status as customer_status
     FROM invoices i
     JOIN customers c ON c.id = i.customer_id
     WHERE ${whereSql}
     ORDER BY ${orderBySql}
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );

  res.json({
    items: rows,
    total: Number(totalRow?.cnt || 0),
    page,
    limit,
    sortBy,
    sortDir,
  });
});

router.get('/billing/invoices/:id', requirePermission('billing:read'), async (req, res) => {
  const id = Number(req.params.id);
  const invoice = await db.queryOne<Record<string, unknown>>(
    `SELECT i.*, c.customer_code, c.full_name as customer_name, c.address as customer_address,
            c.area as customer_area, c.whatsapp_number, cs.pppoe_username
     FROM invoices i
     JOIN customers c ON c.id = i.customer_id
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     WHERE i.id = $1 AND i.is_deleted = 0`,
    [id]
  );

  if (!invoice) {
    res.status(404).json({ error: 'Invoice tidak ditemukan' });
    return;
  }

  const items = await db.query('SELECT * FROM invoice_items WHERE invoice_id = $1 ORDER BY id ASC', [id]);
  const allocations = await db.query(
    `SELECT pa.*, py.payment_number, py.payment_method, py.paid_at, py.status as payment_status
     FROM payment_allocations pa
     JOIN payments py ON py.id = pa.payment_id
     WHERE pa.invoice_id = $1
     ORDER BY pa.id DESC`,
    [id]
  );
  const company = await getBillingSettings();

  res.json({ invoice, items, allocations, company });
});

router.post('/billing/invoices/generate', requirePermission('billing:write'), async (req: AuthenticatedRequest, res) => {
  const period = String(req.body?.period || getBillingLocalParts().period);
  const customerId = req.body?.customerId ? Number(req.body.customerId) : undefined;
  const includeInstallationFee = Boolean(req.body?.includeInstallationFee);
  const sendWhatsapp = Boolean(req.body?.sendWhatsapp);

  const result = await generateInvoicesForPeriod({
    period,
    customerId,
    includeInstallationFee,
    sendWhatsapp,
    actor: req.auth?.username || 'admin',
    respectScheduleDay: false,
  });

  await writeAuditLog(
    req,
    'GENERATE_INVOICES',
    'invoice',
    period,
    `Generate ${result.createdCount} invoice periode ${period} (duplikat dilewati: ${result.skippedDuplicate}, pasang bulan ini ditunda: ${result.skippedCurrentMonthInstall}, tunggakan bulan sebelumnya dilewati: ${result.skippedUnpaidPrevious})`
  );
  res.json(result);
});

router.post('/billing/invoices/:id/cancel', requirePermission('billing:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const inv = await db.queryOne<{ id: number; customer_id: number; invoice_number: string; paid_amount: number }>(
    'SELECT id, customer_id, invoice_number, paid_amount FROM invoices WHERE id = $1 AND is_deleted = 0',
    [id]
  );
  if (!inv) {
    res.status(404).json({ error: 'Invoice tidak ditemukan' });
    return;
  }
  if (Number(inv.paid_amount) > 0) {
    res.status(400).json({ error: 'Invoice sudah memiliki pembayaran terverifikasi. Lakukan refund/pembatalan pembayaran terlebih dahulu.' });
    return;
  }

  await db.run(
    `UPDATE invoices SET status = 'cancelled', active_period_key = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
    [id]
  );
  await refreshCustomerPaymentStatus(inv.customer_id);
  await writeAuditLog(req, 'CANCEL_INVOICE', 'invoice', id, `Membatalkan invoice ${inv.invoice_number}`);
  res.json({ ok: true });
});

router.delete('/billing/invoices/:id', requirePermission('billing:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID invoice tidak valid' });
    return;
  }

  const inv = await db.queryOne<{
    id: number;
    customer_id: number;
    invoice_number: string;
    billing_period: string;
    paid_amount: number;
    status: string;
  }>(
    'SELECT id, customer_id, invoice_number, billing_period, paid_amount, status FROM invoices WHERE id = $1 AND is_deleted = 0',
    [id]
  );
  if (!inv) {
    res.status(404).json({ error: 'Invoice tidak ditemukan' });
    return;
  }

  const activeAlloc = await db.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) as cnt
     FROM payment_allocations pa
     JOIN payments py ON py.id = pa.payment_id
     WHERE pa.invoice_id = $1 AND py.is_deleted = 0 AND py.status != 'cancelled'`,
    [id]
  );
  if (Number(inv.paid_amount || 0) > 0 || Number(activeAlloc?.cnt || 0) > 0) {
    res.status(400).json({
      error: 'Invoice sudah memiliki pembayaran aktif/terverifikasi. Batalkan atau refund pembayaran terkait terlebih dahulu di menu Pembayaran sebelum menghapus invoice.',
    });
    return;
  }

  await db.transaction(async () => {
    await db.run(
      `UPDATE invoices
       SET is_deleted = 1,
           deleted_at = CURRENT_TIMESTAMP,
           active_period_key = NULL,
           status = 'cancelled',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [id]
    );
  });

  await refreshCustomerPaymentStatus(inv.customer_id);
  await writeAuditLog(
    req,
    'DELETE_INVOICE',
    'invoice',
    id,
    `Menghapus invoice ${inv.invoice_number} (periode ${inv.billing_period})`
  );
  res.json({ ok: true });
});

export default router;
