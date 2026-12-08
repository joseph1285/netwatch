import { Router } from 'express';
import { db } from '../db/index.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  recordAndVerifyPayment,
  refreshCustomerPaymentStatus,
  tryAutoUnisolateCustomer,
} from '../billing/billingEngine.ts';

const router = Router();
router.use(requireAuth);

// --- CASH ACCOUNTS ---
router.get('/billing/cash-accounts', requirePermission('payments:read'), async (_req, res) => {
  const rows = await db.query('SELECT * FROM cash_accounts ORDER BY id ASC');
  res.json(rows);
});

router.post('/billing/cash-accounts', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Nama akun kas wajib diisi' });
    return;
  }
  const ins = await db.run(
    `INSERT INTO cash_accounts (name, account_type, account_number, holder_name, balance, is_active)
     VALUES ($1, $2, $3, $4, $5, 1)`,
    [
      name,
      ['cash', 'bank', 'qris', 'va'].includes(b.account_type) ? b.account_type : 'cash',
      String(b.account_number || '').trim(),
      String(b.holder_name || '').trim(),
      Math.round(Number(b.balance || 0)),
    ]
  );
  await writeAuditLog(req, 'CREATE_CASH_ACCOUNT', 'cash_account', ins.lastInsertId, `Akun kas ${name}`);
  res.status(201).json({ id: ins.lastInsertId });
});

// --- PAYMENTS ---
router.get('/billing/payments', requirePermission('payments:read'), async (req, res) => {
  const status = String(req.query.status || '').trim();
  const method = String(req.query.method || '').trim();
  const search = String(req.query.search || '').trim();
  const startDate = String(req.query.startDate || '').trim();
  const endDate = String(req.query.endDate || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(200, Math.max(10, Number(req.query.limit || 25)));
  const offset = (page - 1) * limit;

  const where: string[] = ['py.is_deleted = 0'];
  const params: unknown[] = [];

  if (status && status !== 'all') {
    params.push(status);
    where.push(`py.status = $${params.length}`);
  }
  if (method && method !== 'all') {
    params.push(method);
    where.push(`py.payment_method = $${params.length}`);
  }
  if (startDate) {
    params.push(startDate);
    where.push(`py.paid_at >= $${params.length}`);
  }
  if (endDate) {
    params.push(endDate);
    where.push(`py.paid_at <= $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(`(py.payment_number ILIKE $${idx} OR c.full_name ILIKE $${idx} OR c.customer_code ILIKE $${idx})`);
  }

  const whereSql = where.join(' AND ');
  const countRow = await db.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) as cnt FROM payments py JOIN customers c ON c.id = py.customer_id WHERE ${whereSql}`,
    params
  );

  const items = await db.query(
    `SELECT py.*, c.customer_code, c.full_name as customer_name, c.whatsapp_number,
            ca.name as cash_account_name
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     LEFT JOIN cash_accounts ca ON ca.id = py.cash_account_id
     WHERE ${whereSql}
     ORDER BY py.id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );

  res.json({ items, total: Number(countRow?.cnt || 0), page, limit });
});

router.post('/billing/payments', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const customerId = Number(b.customerId || 0);
  const cashAccountId = Number(b.cashAccountId || 1);
  if (!customerId) {
    res.status(400).json({ error: 'Pelanggan wajib dipilih' });
    return;
  }

  const result = await recordAndVerifyPayment({
    customerId,
    invoiceIds: Array.isArray(b.invoiceIds) ? b.invoiceIds.map(Number) : undefined,
    cashAccountId,
    paymentMethod: ['cash', 'bank_transfer', 'qris', 'va', 'manual'].includes(b.paymentMethod)
      ? b.paymentMethod
      : 'cash',
    amount: Number(b.amount || 0),
    adminFee: Number(b.adminFee || 0),
    status: b.status === 'pending' ? 'pending' : 'verified',
    idempotencyKey: b.idempotencyKey ? String(b.idempotencyKey) : undefined,
    proofFileName: b.proofFileName ? String(b.proofFileName) : '',
    proofDataUrl: b.proofDataUrl ? String(b.proofDataUrl) : '',
    notes: b.notes ? String(b.notes) : '',
    paidAt: b.paidAt ? String(b.paidAt) : new Date().toISOString().slice(0, 10),
    actor: req.auth?.username || 'admin',
  });

  await writeAuditLog(
    req,
    'RECORD_PAYMENT',
    'payment',
    result.paymentId,
    `Pembayaran ${result.paymentNumber} sebesar ${b.amount} (metode: ${b.paymentMethod})`
  );
  res.status(201).json(result);
});

router.post('/billing/payments/:id/verify', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const py = await db.queryOne<{
    id: number;
    payment_number: string;
    customer_id: number;
    cash_account_id: number | null;
    amount: number;
    total_paid: number;
    status: string;
  }>('SELECT * FROM payments WHERE id = $1 AND is_deleted = 0', [id]);

  if (!py) {
    res.status(404).json({ error: 'Transaksi pembayaran tidak ditemukan' });
    return;
  }
  if (py.status !== 'pending') {
    res.status(400).json({ error: `Transaksi berstatus ${py.status}, tidak dapat diverifikasi ulang` });
    return;
  }

  await db.transaction(async () => {
    await db.run(
      `UPDATE payments SET status = 'verified', verified_by = $1, verified_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [req.auth?.username || 'admin', id]
    );

    const targetInvoices = await db.query<{
      id: number;
      total_amount: number;
      paid_amount: number;
      remaining_amount: number;
    }>(
      `SELECT id, total_amount, paid_amount, remaining_amount
       FROM invoices
       WHERE customer_id = $1 AND is_deleted = 0 AND status IN ('unpaid', 'partial', 'overdue') AND remaining_amount > 0
       ORDER BY due_date ASC, id ASC`,
      [py.customer_id]
    );

    let budget = Number(py.amount);
    for (const inv of targetInvoices) {
      if (budget <= 0) break;
      const alloc = Math.min(budget, Number(inv.remaining_amount));
      if (alloc <= 0) continue;
      budget -= alloc;
      const nextPaid = Number(inv.paid_amount) + alloc;
      const nextRem = Math.max(0, Number(inv.total_amount) - nextPaid);
      await db.run(
        `INSERT INTO payment_allocations (payment_id, invoice_id, allocated_amount) VALUES ($1, $2, $3)`,
        [id, inv.id, alloc]
      );
      await db.run(
        `UPDATE invoices SET paid_amount = $1, remaining_amount = $2, status = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
        [nextPaid, nextRem, nextRem === 0 ? 'paid' : 'partial', inv.id]
      );
    }

    if (py.cash_account_id) {
      await db.run('UPDATE cash_accounts SET balance = balance + $1 WHERE id = $2', [
        py.total_paid,
        py.cash_account_id,
      ]);
    }
    await refreshCustomerPaymentStatus(py.customer_id);
  });

  const unisolir = await tryAutoUnisolateCustomer(py.customer_id, req.auth?.username || 'admin', 'auto');
  await writeAuditLog(req, 'VERIFY_PAYMENT', 'payment', id, `Verifikasi pembayaran ${py.payment_number}`);
  res.json({ ok: true, unisolir });
});

router.post('/billing/payments/:id/:action', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const action = req.params.action === 'refund' ? 'refunded' : req.params.action === 'cancel' ? 'cancelled' : null;
  if (!action) {
    res.status(400).json({ error: 'Aksi tidak dikenal' });
    return;
  }

  const py = await db.queryOne<{
    id: number;
    payment_number: string;
    customer_id: number;
    cash_account_id: number | null;
    total_paid: number;
    status: string;
  }>('SELECT * FROM payments WHERE id = $1 AND is_deleted = 0', [id]);

  if (!py) {
    res.status(404).json({ error: 'Pembayaran tidak ditemukan' });
    return;
  }
  if (py.status === 'cancelled' || py.status === 'refunded') {
    res.status(400).json({ error: 'Transaksi sudah dibatalkan/direfund sebelumnya' });
    return;
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  await db.transaction(async () => {
    if (py.status === 'verified') {
      const allocs = await db.query<{ invoice_id: number; allocated_amount: number }>(
        'SELECT invoice_id, allocated_amount FROM payment_allocations WHERE payment_id = $1',
        [id]
      );
      for (const a of allocs) {
        const inv = await db.queryOne<{ total_amount: number; paid_amount: number; due_date: string }>(
          'SELECT total_amount, paid_amount, due_date FROM invoices WHERE id = $1',
          [a.invoice_id]
        );
        if (!inv) continue;
        const nextPaid = Math.max(0, Number(inv.paid_amount) - Number(a.allocated_amount));
        const nextRem = Math.max(0, Number(inv.total_amount) - nextPaid);
        let nextStatus = nextPaid > 0 ? 'partial' : 'unpaid';
        if (nextRem > 0 && inv.due_date < todayStr) nextStatus = 'overdue';
        await db.run(
          `UPDATE invoices SET paid_amount = $1, remaining_amount = $2, status = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
          [nextPaid, nextRem, nextStatus, a.invoice_id]
        );
      }

      if (py.cash_account_id) {
        await db.run('UPDATE cash_accounts SET balance = balance - $1 WHERE id = $2', [
          py.total_paid,
          py.cash_account_id,
        ]);
      }
    }

    await db.run(
      `UPDATE payments SET status = $1, notes = CASE WHEN $2 != '' THEN notes || ' | ' || $2 ELSE notes END WHERE id = $3`,
      [action, String(req.body?.reason || ''), id]
    );
    await refreshCustomerPaymentStatus(py.customer_id);
  });

  await writeAuditLog(req, action.toUpperCase(), 'payment', id, `${action} transaksi ${py.payment_number}`);
  res.json({ ok: true });
});

// --- EXPENSES (KAS KELUAR) ---
router.get('/billing/expenses', requirePermission('payments:read'), async (req, res) => {
  const startDate = String(req.query.startDate || '').trim();
  const endDate = String(req.query.endDate || '').trim();
  const where: string[] = ['e.is_deleted = 0'];
  const params: unknown[] = [];

  if (startDate) {
    params.push(startDate);
    where.push(`e.expense_date >= $${params.length}`);
  }
  if (endDate) {
    params.push(endDate);
    where.push(`e.expense_date <= $${params.length}`);
  }

  const rows = await db.query(
    `SELECT e.*, ca.name as cash_account_name
     FROM expenses e
     LEFT JOIN cash_accounts ca ON ca.id = e.cash_account_id
     WHERE ${where.join(' AND ')}
     ORDER BY e.expense_date DESC, e.id DESC`,
    params
  );
  res.json(rows);
});

router.post('/billing/expenses', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const amount = Math.max(0, Math.round(Number(b.amount || 0)));
  const description = String(b.description || '').trim();
  if (amount <= 0 || !description) {
    res.status(400).json({ error: 'Nominal dan keterangan pengeluaran wajib diisi' });
    return;
  }

  const expenseDate = String(b.expenseDate || new Date().toISOString().slice(0, 10));
  const expNumber = `EXP-${expenseDate.replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 8999)}`;
  const cashAccountId = Number(b.cashAccountId || 1);

  const expId = await db.transaction(async () => {
    const ins = await db.run(
      `INSERT INTO expenses (expense_number, cash_account_id, category, description, amount, expense_date, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        expNumber,
        cashAccountId,
        String(b.category || 'Operasional').trim(),
        description,
        amount,
        expenseDate,
        req.auth?.username || 'admin',
      ]
    );
    await db.run('UPDATE cash_accounts SET balance = balance - $1 WHERE id = $2', [amount, cashAccountId]);
    return ins.lastInsertId;
  });

  await writeAuditLog(req, 'CREATE_EXPENSE', 'expense', expId, `Kas keluar ${expNumber}: ${description} (${amount})`);
  res.status(201).json({ id: expId, expense_number: expNumber });
});

router.delete('/billing/expenses/:id', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const exp = await db.queryOne<{ id: number; cash_account_id: number | null; amount: number; expense_number: string }>(
    'SELECT * FROM expenses WHERE id = $1 AND is_deleted = 0',
    [id]
  );
  if (!exp) {
    res.status(404).json({ error: 'Pengeluaran tidak ditemukan' });
    return;
  }

  await db.transaction(async () => {
    await db.run('UPDATE expenses SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
    if (exp.cash_account_id) {
      await db.run('UPDATE cash_accounts SET balance = balance + $1 WHERE id = $2', [
        exp.amount,
        exp.cash_account_id,
      ]);
    }
  });
  await writeAuditLog(req, 'SOFT_DELETE_EXPENSE', 'expense', id, `Membatalkan kas keluar ${exp.expense_number}`);
  res.json({ ok: true });
});

// --- FINANCIAL & OPERATIONAL REPORTS ---
router.get('/billing/reports', requirePermission('payments:read'), async (req, res) => {
  const startDate = String(req.query.startDate || new Date().toISOString().slice(0, 7) + '-01');
  const endDate = String(req.query.endDate || new Date().toISOString().slice(0, 10));

  const dailyRevenue = await db.query<{ date: string; total: number; count: number }>(
    `SELECT paid_at as date, COALESCE(SUM(total_paid), 0) as total, COUNT(*) as count
     FROM payments
     WHERE is_deleted = 0 AND status = 'verified' AND paid_at >= $1 AND paid_at <= $2
     GROUP BY paid_at
     ORDER BY paid_at ASC`,
    [startDate, endDate]
  );

  const monthlyRevenue = await db.query<{ period: string; total: number; count: number }>(
    `SELECT substr(paid_at, 1, 7) as period, COALESCE(SUM(total_paid), 0) as total, COUNT(*) as count
     FROM payments
     WHERE is_deleted = 0 AND status = 'verified' AND paid_at != ''
     GROUP BY substr(paid_at, 1, 7)
     ORDER BY period DESC LIMIT 12`
  );

  const annualRevenue = await db.query<{ year: string; total: number; count: number }>(
    `SELECT substr(paid_at, 1, 4) as year, COALESCE(SUM(total_paid), 0) as total, COUNT(*) as count
     FROM payments
     WHERE is_deleted = 0 AND status = 'verified' AND paid_at != ''
     GROUP BY substr(paid_at, 1, 4)
     ORDER BY year DESC`
  );

  const unpaidInvoices = await db.query(
    `SELECT i.id, i.invoice_number, i.billing_period, i.due_date, i.total_amount, i.paid_amount, i.remaining_amount, i.status,
            c.customer_code, c.full_name as customer_name, c.area, c.whatsapp_number
     FROM invoices i
     JOIN customers c ON c.id = i.customer_id
     WHERE i.is_deleted = 0 AND c.is_deleted = 0 AND i.status IN ('unpaid', 'partial', 'overdue') AND i.remaining_amount > 0
     ORDER BY i.due_date ASC`
  );

  const receivablesByCustomer = await db.query(
    `SELECT c.id as customer_id, c.customer_code, c.full_name, c.area, c.status,
            COUNT(i.id) as unpaid_count, COALESCE(SUM(i.remaining_amount), 0) as total_receivable
     FROM customers c
     JOIN invoices i ON i.customer_id = c.id
     WHERE c.is_deleted = 0 AND i.is_deleted = 0 AND i.status IN ('unpaid', 'partial', 'overdue') AND i.remaining_amount > 0
     GROUP BY c.id
     ORDER BY total_receivable DESC`
  );

  const paymentsReport = await db.query(
    `SELECT py.payment_number, py.paid_at, py.payment_method, py.amount, py.admin_fee, py.total_paid, py.status,
            c.customer_code, c.full_name as customer_name, ca.name as cash_account_name
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     LEFT JOIN cash_accounts ca ON ca.id = py.cash_account_id
     WHERE py.is_deleted = 0 AND py.paid_at >= $1 AND py.paid_at <= $2
     ORDER BY py.paid_at DESC, py.id DESC`,
    [startDate, endDate]
  );

  const expensesReport = await db.query(
    `SELECT e.expense_number, e.expense_date, e.category, e.description, e.amount, ca.name as cash_account_name
     FROM expenses e
     LEFT JOIN cash_accounts ca ON ca.id = e.cash_account_id
     WHERE e.is_deleted = 0 AND e.expense_date >= $1 AND e.expense_date <= $2
     ORDER BY e.expense_date DESC, e.id DESC`,
    [startDate, endDate]
  );

  const isolatedCustomers = await db.query(
    `SELECT c.id, c.customer_code, c.full_name, c.area, c.whatsapp_number, cs.pppoe_username, p.name as package_name
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE c.is_deleted = 0 AND c.status = 'isolated'
     ORDER BY c.full_name ASC`
  );

  const activeInactiveCustomers = await db.query(
    `SELECT c.id, c.customer_code, c.full_name, c.area, c.status, c.payment_status, c.connection_status,
            p.name as package_name, cs.pppoe_username
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE c.is_deleted = 0
     ORDER BY c.status ASC, c.full_name ASC`
  );

  const totalIncome = paymentsReport
    .filter((p) => (p as { status: string }).status === 'verified')
    .reduce((acc, p) => acc + Number((p as { total_paid: number }).total_paid || 0), 0);
  const totalExpenses = expensesReport.reduce((acc, e) => acc + Number((e as { amount: number }).amount || 0), 0);

  res.json({
    range: { startDate, endDate },
    profitAndLoss: {
      totalIncome,
      totalExpenses,
      netProfit: totalIncome - totalExpenses,
    },
    dailyRevenue,
    monthlyRevenue,
    annualRevenue,
    unpaidInvoices,
    receivablesByCustomer,
    paymentsReport,
    expensesReport,
    isolatedCustomers,
    activeInactiveCustomers,
  });
});

export default router;
