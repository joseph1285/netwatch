import { Router } from 'express';
import { db } from '../db/index.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  enqueuePaymentConfirmationWhatsapp,
  getBillingLocalParts,
  recordAndVerifyPayment,
  refreshCustomerPaymentStatus,
  tryAutoUnisolateCustomer,
} from '../billing/billingEngine.ts';

const router = Router();
router.use(requireAuth);

// --- CASH ACCOUNTS & BANK REKENING ---
router.get('/billing/cash-accounts', requirePermission('payments:read'), async (req, res) => {
  const includeArchived = req.query.includeArchived === '1' || req.query.includeArchived === 'true';
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.startDate || '').trim())
    ? String(req.query.startDate).trim()
    : '';
  const endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.endDate || '').trim())
    ? String(req.query.endDate).trim()
    : '';
  const whereSql = includeArchived ? '' : 'WHERE COALESCE(ca.is_archived, 0) = 0';

  const hasRange = Boolean(startDate && endDate);
  const queryParams: unknown[] = hasRange ? [startDate, endDate] : [];
  const payRangeCond = hasRange ? 'AND p.paid_at BETWEEN $1 AND $2' : '';
  const expRangeCond = hasRange ? 'AND e.expense_date BETWEEN $1 AND $2' : '';

  const rows = await db.query(
    `SELECT ca.*,
            (SELECT COUNT(*) FROM payments p WHERE p.cash_account_id = ca.id AND p.is_deleted = 0) as payment_count,
            (SELECT COUNT(*) FROM expenses e WHERE e.cash_account_id = ca.id AND e.is_deleted = 0) as expense_count,
            (SELECT COALESCE(SUM(COALESCE(p.hq_net_amount, MAX(0, p.total_paid - COALESCE(p.branch_share_amount, 0)))), 0)
             FROM payments p WHERE p.cash_account_id = ca.id AND p.is_deleted = 0 AND p.status = 'verified') as verified_income,
            (SELECT COALESCE(SUM(e.amount), 0)
             FROM expenses e WHERE e.cash_account_id = ca.id AND e.is_deleted = 0) as total_expense,
            (SELECT COUNT(*) FROM payments p
             WHERE p.cash_account_id = ca.id AND p.is_deleted = 0 AND p.status = 'verified' ${payRangeCond}) as period_payment_count,
            (SELECT COUNT(*) FROM expenses e
             WHERE e.cash_account_id = ca.id AND e.is_deleted = 0 ${expRangeCond}) as period_expense_count,
            (SELECT COALESCE(SUM(COALESCE(p.hq_net_amount, MAX(0, p.total_paid - COALESCE(p.branch_share_amount, 0)))), 0)
             FROM payments p WHERE p.cash_account_id = ca.id AND p.is_deleted = 0 AND p.status = 'verified' ${payRangeCond}) as period_income,
            (SELECT COALESCE(SUM(e.amount), 0)
             FROM expenses e WHERE e.cash_account_id = ca.id AND e.is_deleted = 0 ${expRangeCond}) as period_expense
     FROM cash_accounts ca
     ${whereSql}
     ORDER BY COALESCE(ca.is_default, 0) DESC, ca.id ASC`,
    queryParams
  );

  const normalized = rows.map((r) => {
    const row = r as Record<string, unknown>;
    const periodIncome = Number(row.period_income || 0);
    const periodExpense = Number(row.period_expense || 0);
    return {
      ...row,
      period_filtered: hasRange,
      period_income: periodIncome,
      period_expense: periodExpense,
      period_balance: periodIncome - periodExpense,
      period_payment_count: Number(row.period_payment_count || 0),
      period_expense_count: Number(row.period_expense_count || 0),
    };
  });

  res.json(normalized);
});

router.post('/billing/cash-accounts', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const bankName = String(b.bank_name || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Nama rekening / akun kas wajib diisi' });
    return;
  }
  const accountType = ['cash', 'bank', 'qris', 'va'].includes(b.account_type) ? b.account_type : 'bank';
  const isDefault = b.is_default ? 1 : 0;
  const isActive = b.is_active === false || b.is_active === 0 ? 0 : 1;

  const newId = await db.transaction(async () => {
    if (isDefault) {
      await db.run('UPDATE cash_accounts SET is_default = 0');
    }
    const ins = await db.run(
      `INSERT INTO cash_accounts (name, bank_name, account_type, account_number, holder_name, balance, is_active, is_default, is_archived)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0)`,
      [
        name,
        bankName,
        accountType,
        String(b.account_number || '').trim(),
        String(b.holder_name || '').trim(),
        Math.round(Number(b.balance || 0)),
        isActive,
        isDefault,
      ]
    );
    return ins.lastInsertId;
  });

  await writeAuditLog(req, 'CREATE_CASH_ACCOUNT', 'cash_account', newId, `Tambah rekening ${name}`);
  res.status(201).json({ id: newId });
});

router.put('/billing/cash-accounts/:id', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ id: number; name: string; is_archived: number; is_active: number; is_default: number }>(
    'SELECT * FROM cash_accounts WHERE id = $1',
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'Rekening tidak ditemukan' });
    return;
  }

  const b = req.body || {};
  const name = String(b.name || existing.name).trim();
  if (!name) {
    res.status(400).json({ error: 'Nama rekening wajib diisi' });
    return;
  }
  const accountType = ['cash', 'bank', 'qris', 'va'].includes(b.account_type) ? b.account_type : 'bank';
  const isArchived = b.is_archived !== undefined ? (b.is_archived ? 1 : 0) : Number(existing.is_archived || 0);
  const isActive = isArchived ? 0 : (b.is_active !== undefined ? (b.is_active ? 1 : 0) : Number(existing.is_active ?? 1));
  const isDefault = isArchived || !isActive ? 0 : (b.is_default !== undefined ? (b.is_default ? 1 : 0) : Number(existing.is_default || 0));

  await db.transaction(async () => {
    if (isDefault) {
      await db.run('UPDATE cash_accounts SET is_default = 0 WHERE id != $1', [id]);
    }
    await db.run(
      `UPDATE cash_accounts SET
        name = $1,
        bank_name = $2,
        account_type = $3,
        account_number = $4,
        holder_name = $5,
        is_active = $6,
        is_default = $7,
        is_archived = $8
       WHERE id = $9`,
      [
        name,
        String(b.bank_name || '').trim(),
        accountType,
        String(b.account_number || '').trim(),
        String(b.holder_name || '').trim(),
        isActive,
        isDefault,
        isArchived,
        id,
      ]
    );
  });

  await writeAuditLog(req, 'UPDATE_CASH_ACCOUNT', 'cash_account', id, `Update rekening ${name}`);
  res.json({ ok: true });
});

router.post('/billing/cash-accounts/:id/default', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ id: number; name: string }>('SELECT id, name FROM cash_accounts WHERE id = $1', [id]);
  if (!existing) {
    res.status(404).json({ error: 'Rekening tidak ditemukan' });
    return;
  }
  await db.transaction(async () => {
    await db.run('UPDATE cash_accounts SET is_default = 0');
    await db.run('UPDATE cash_accounts SET is_default = 1, is_active = 1, is_archived = 0 WHERE id = $1', [id]);
  });
  await writeAuditLog(req, 'SET_DEFAULT_CASH_ACCOUNT', 'cash_account', id, `Jadikan ${existing.name} sebagai rekening default`);
  res.json({ ok: true });
});

router.post('/billing/cash-accounts/:id/restore', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  await db.run('UPDATE cash_accounts SET is_archived = 0, is_active = 1 WHERE id = $1', [id]);
  await writeAuditLog(req, 'RESTORE_CASH_ACCOUNT', 'cash_account', id, `Pulihkan rekening #${id}`);
  res.json({ ok: true });
});

router.delete('/billing/cash-accounts/:id', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const acc = await db.queryOne<{ id: number; name: string }>('SELECT id, name FROM cash_accounts WHERE id = $1', [id]);
  if (!acc) {
    res.status(404).json({ error: 'Rekening tidak ditemukan' });
    return;
  }

  const payRef = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM payments WHERE cash_account_id = $1', [id]);
  const expRef = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM expenses WHERE cash_account_id = $1', [id]);
  const totalRefs = Number(payRef?.cnt || 0) + Number(expRef?.cnt || 0);

  if (totalRefs > 0) {
    await db.run('UPDATE cash_accounts SET is_archived = 1, is_active = 0, is_default = 0 WHERE id = $1', [id]);
    await writeAuditLog(req, 'ARCHIVE_CASH_ACCOUNT', 'cash_account', id, `Arsipkan rekening ${acc.name} (memiliki ${totalRefs} riwayat transaksi)`);
    res.json({
      ok: true,
      archived: true,
      permanentDelete: false,
      message: `Rekening "${acc.name}" memiliki ${totalRefs} riwayat transaksi sehingga diarsipkan dan dinonaktifkan (riwayat tetap aman).`,
    });
    return;
  }

  await db.run('DELETE FROM cash_accounts WHERE id = $1', [id]);
  await writeAuditLog(req, 'DELETE_CASH_ACCOUNT', 'cash_account', id, `Hapus permanen rekening ${acc.name}`);
  res.json({ ok: true, archived: false, permanentDelete: true, message: `Rekening "${acc.name}" dihapus permanen.` });
});

// --- PAYMENTS ---
router.get('/billing/payments', requirePermission('payments:read'), async (req, res) => {
  const status = String(req.query.status || '').trim();
  const method = String(req.query.method || '').trim();
  const cashAccountId = Number(req.query.cashAccountId || 0);
  const branchId = Number(req.query.branchId || 0);
  const search = String(req.query.search || '').trim();
  const monthParam = String(req.query.month || '').trim();
  let startDate = String(req.query.startDate || '').trim();
  let endDate = String(req.query.endDate || '').trim();
  if (/^\d{4}-\d{2}$/.test(monthParam) && !startDate && !endDate) {
    const [yStr, mStr] = monthParam.split('-');
    const lastDay = new Date(Number(yStr), Number(mStr), 0).getDate();
    startDate = `${monthParam}-01`;
    endDate = `${monthParam}-${String(lastDay).padStart(2, '0')}`;
  }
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
  if (cashAccountId > 0) {
    params.push(cashAccountId);
    where.push(`py.cash_account_id = $${params.length}`);
  }
  if (branchId > 0) {
    params.push(branchId);
    where.push(`py.submitted_by_branch_id = $${params.length}`);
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
    where.push(`(py.payment_number ILIKE $${idx} OR c.full_name ILIKE $${idx} OR c.customer_code ILIKE $${idx} OR COALESCE(br.name, '') ILIKE $${idx})`);
  }

  const whereSql = where.join(' AND ');
  const summaryRow = await db.queryOne<{
    cnt: number;
    verified_hq_net_total: number;
    verified_branch_fee_total: number;
    verified_gross_total: number;
    pending_count: number;
  }>(
    `SELECT
       COUNT(*) as cnt,
       COALESCE(SUM(CASE WHEN py.status = 'verified' THEN COALESCE(py.hq_net_amount, MAX(0, py.total_paid - COALESCE(py.branch_share_amount, 0))) ELSE 0 END), 0) as verified_hq_net_total,
       COALESCE(SUM(CASE WHEN py.status = 'verified' THEN COALESCE(py.branch_share_amount, 0) ELSE 0 END), 0) as verified_branch_fee_total,
       COALESCE(SUM(CASE WHEN py.status = 'verified' THEN py.total_paid ELSE 0 END), 0) as verified_gross_total,
       SUM(CASE WHEN py.status = 'pending' THEN 1 ELSE 0 END) as pending_count
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     LEFT JOIN branches br ON br.id = py.submitted_by_branch_id
     WHERE ${whereSql}`,
    params
  );

  const items = await db.query(
    `SELECT py.*, c.customer_code, c.full_name as customer_name, c.whatsapp_number,
            ca.name as cash_account_name, ca.bank_name as cash_account_bank,
            br.name as branch_name, br.branch_code as branch_code,
            COALESCE(py.branch_share_amount, 0) as branch_share_amount,
            COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0)) as hq_net_amount
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     LEFT JOIN cash_accounts ca ON ca.id = py.cash_account_id
     LEFT JOIN branches br ON br.id = py.submitted_by_branch_id
     WHERE ${whereSql}
     ORDER BY py.paid_at DESC, py.id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );

  res.json({
    items,
    total: Number(summaryRow?.cnt || 0),
    page,
    limit,
    summary: {
      totalPayments: Number(summaryRow?.cnt || 0),
      verifiedHqNetTotal: Number(summaryRow?.verified_hq_net_total || 0),
      verifiedBranchFeeTotal: Number(summaryRow?.verified_branch_fee_total || 0),
      verifiedGrossTotal: Number(summaryRow?.verified_gross_total || 0),
      pendingCount: Number(summaryRow?.pending_count || 0),
    },
  });
});

router.post('/billing/payments', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const customerId = Number(b.customerId || 0);
  const cashAccountId = Number(b.cashAccountId ?? b.cash_account_id ?? 1);
  if (!customerId) {
    res.status(400).json({ error: 'Pelanggan wajib dipilih' });
    return;
  }

  const acc = await db.queryOne<{ id: number; is_active: number; is_archived: number }>(
    'SELECT id, is_active, COALESCE(is_archived, 0) as is_archived FROM cash_accounts WHERE id = $1',
    [cashAccountId]
  );
  if (!acc || !acc.is_active || acc.is_archived) {
    res.status(400).json({ error: 'Akun kas / rekening yang dipilih tidak aktif atau sudah diarsipkan' });
    return;
  }

  const cust = await db.queryOne<{
    id: number;
    customer_category: string | null;
    reseller_share_amount: number | null;
  }>(
    'SELECT id, COALESCE(customer_category, \'utama\') as customer_category, COALESCE(reseller_share_amount, 0) as reseller_share_amount FROM customers WHERE id = $1 AND is_deleted = 0',
    [customerId]
  );
  if (!cust) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
    return;
  }

  const amountVal = Math.max(0, Math.round(Number(b.amount || 0)));
  const adminFeeVal = Math.max(0, Math.round(Number(b.adminFee || 0)));
  const autoResellerShare =
    cust.customer_category === 'reseller'
      ? Math.max(0, Math.round(Number(cust.reseller_share_amount || 0)))
      : 0;
  const effectiveShare =
    b.branchShareAmount !== undefined && b.branchShareAmount !== null && b.branchShareAmount !== ''
      ? Math.min(amountVal + adminFeeVal, Math.max(0, Math.round(Number(b.branchShareAmount))))
      : Math.min(amountVal + adminFeeVal, autoResellerShare);

  const sendWhatsapp =
    b.sendWhatsapp === undefined
      ? true
      : b.sendWhatsapp !== false && b.sendWhatsapp !== 'false' && b.sendWhatsapp !== 0;

  const result = await recordAndVerifyPayment({
    customerId,
    invoiceIds: Array.isArray(b.invoiceIds) ? b.invoiceIds.map(Number) : undefined,
    cashAccountId,
    paymentMethod: ['cash', 'bank_transfer', 'qris', 'va', 'dana', 'seabank', 'manual'].includes(b.paymentMethod)
      ? b.paymentMethod
      : 'cash',
    amount: amountVal,
    adminFee: adminFeeVal,
    branchShareAmount: effectiveShare,
    status: b.status === 'pending' ? 'pending' : 'verified',
    idempotencyKey: b.idempotencyKey ? String(b.idempotencyKey) : undefined,
    proofFileName: b.proofFileName ? String(b.proofFileName) : '',
    proofDataUrl: b.proofDataUrl ? String(b.proofDataUrl) : '',
    notes: b.notes ? String(b.notes) : '',
    paidAt: b.paidAt ? String(b.paidAt) : getBillingLocalParts().dateStr,
    sendWhatsapp,
    actor: req.auth?.username || 'admin',
  });

  const splitNote =
    result.branchShareAmount > 0
      ? ` · Bagi hasil reseller: Rp ${result.branchShareAmount} · Masuk kas utama: Rp ${result.hqNetAmount}`
      : '';
  await writeAuditLog(
    req,
    'RECORD_PAYMENT',
    'payment',
    result.paymentId,
    `Pembayaran ${result.paymentNumber} sebesar ${amountVal} (metode: ${b.paymentMethod})${splitNote}`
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
    branch_share_amount: number | null;
    hq_net_amount: number | null;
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

  const branchShareAmount = Math.max(0, Number(py.branch_share_amount || 0));
  const hqNetAmount =
    py.hq_net_amount !== null && py.hq_net_amount !== undefined
      ? Math.max(0, Number(py.hq_net_amount))
      : Math.max(0, Number(py.total_paid || 0) - branchShareAmount);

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
        hqNetAmount,
        py.cash_account_id,
      ]);
    }
    await refreshCustomerPaymentStatus(py.customer_id);
  });

  const sendWhatsapp =
    req.body?.sendWhatsapp === undefined
      ? true
      : req.body.sendWhatsapp !== false && req.body.sendWhatsapp !== 'false' && req.body.sendWhatsapp !== 0;

  const waReceipt = sendWhatsapp
    ? await enqueuePaymentConfirmationWhatsapp({
        paymentId: id,
        actor: req.auth?.username || 'admin',
      })
    : { queued: false, skippedReason: 'Pengiriman WhatsApp dinonaktifkan admin untuk transaksi ini' };
  const unisolir = await tryAutoUnisolateCustomer(py.customer_id, req.auth?.username || 'admin', 'auto');
  const splitDetail =
    branchShareAmount > 0
      ? ` (Bruto: Rp ${py.total_paid}, Fee Cabang: Rp ${branchShareAmount}, Masuk Kas Pusat: Rp ${hqNetAmount})`
      : '';
  await writeAuditLog(req, 'VERIFY_PAYMENT', 'payment', id, `Verifikasi pembayaran ${py.payment_number}${splitDetail}`);
  res.json({ ok: true, unisolir, waReceipt });
});

router.post('/billing/payments/:id/reject', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const reason = String(req.body?.reason || '').trim().slice(0, 500);
  if (!reason) {
    res.status(400).json({ error: 'Alasan penolakan wajib diisi' });
    return;
  }

  const py = await db.queryOne<{
    id: number;
    payment_number: string;
    customer_id: number;
    status: string;
    submitted_by_branch_id: number | null;
  }>('SELECT id, payment_number, customer_id, status, submitted_by_branch_id FROM payments WHERE id = $1 AND is_deleted = 0', [id]);

  if (!py) {
    res.status(404).json({ error: 'Transaksi pembayaran tidak ditemukan' });
    return;
  }
  if (py.status !== 'pending') {
    res.status(400).json({ error: `Hanya pembayaran berstatus Menunggu Verifikasi yang dapat ditolak (status saat ini: ${py.status})` });
    return;
  }

  await db.run(
    `UPDATE payments
     SET status = 'rejected',
         rejection_reason = $1,
         rejected_by = $2,
         rejected_at = CURRENT_TIMESTAMP
     WHERE id = $3`,
    [reason, req.auth?.username || 'admin', id]
  );

  await writeAuditLog(
    req,
    'REJECT_PAYMENT',
    'payment',
    id,
    `Menolak pembayaran ${py.payment_number} (alasan: ${reason})`
  );
  res.json({ ok: true });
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
    branch_share_amount: number | null;
    hq_net_amount: number | null;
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

  const branchShareAmount = Math.max(0, Number(py.branch_share_amount || 0));
  const hqNetAmount =
    py.hq_net_amount !== null && py.hq_net_amount !== undefined
      ? Math.max(0, Number(py.hq_net_amount))
      : Math.max(0, Number(py.total_paid || 0) - branchShareAmount);

  const todayStr = getBillingLocalParts().dateStr;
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
          hqNetAmount,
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
  const cashAccountId = Number(req.query.cashAccountId || 0);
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
  if (cashAccountId > 0) {
    params.push(cashAccountId);
    where.push(`e.cash_account_id = $${params.length}`);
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

  const cashAccountId = Number(b.cashAccountId ?? b.cash_account_id ?? 1);
  const acc = await db.queryOne<{ id: number; is_active: number; is_archived: number }>(
    'SELECT id, is_active, COALESCE(is_archived, 0) as is_archived FROM cash_accounts WHERE id = $1',
    [cashAccountId]
  );
  if (!acc || !acc.is_active || acc.is_archived) {
    res.status(400).json({ error: 'Akun kas / rekening yang dipilih tidak aktif atau sudah diarsipkan' });
    return;
  }

  const expenseDate = String(b.expenseDate || getBillingLocalParts().dateStr);
  const expNumber = `EXP-${expenseDate.replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 8999)}`;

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
  const startDate = String(req.query.startDate || `${getBillingLocalParts().period}-01`);
  const endDate = String(req.query.endDate || getBillingLocalParts().dateStr);
  const cashAccountId = Number(req.query.cashAccountId || 0);
  const accFilterPay = cashAccountId > 0 ? ' AND cash_account_id = $3' : '';
  const accFilterPayAlias = cashAccountId > 0 ? ' AND py.cash_account_id = $3' : '';
  const accFilterExpAlias = cashAccountId > 0 ? ' AND e.cash_account_id = $3' : '';
  const rangeParams = cashAccountId > 0 ? [startDate, endDate, cashAccountId] : [startDate, endDate];

  const dailyRevenue = await db.query<{ date: string; total: number; count: number }>(
    `SELECT paid_at as date,
            COALESCE(SUM(COALESCE(hq_net_amount, total_paid - COALESCE(branch_share_amount, 0))), 0) as total,
            COUNT(*) as count
     FROM payments
     WHERE is_deleted = 0 AND status = 'verified' AND paid_at >= $1 AND paid_at <= $2${accFilterPay}
     GROUP BY paid_at
     ORDER BY paid_at ASC`,
    rangeParams
  );

  const monthlyRevenue = await db.query<{ period: string; total: number; count: number }>(
    `SELECT substr(paid_at, 1, 7) as period,
            COALESCE(SUM(COALESCE(hq_net_amount, total_paid - COALESCE(branch_share_amount, 0))), 0) as total,
            COUNT(*) as count
     FROM payments
     WHERE is_deleted = 0 AND status = 'verified' AND paid_at != ''${cashAccountId > 0 ? ' AND cash_account_id = $1' : ''}
     GROUP BY substr(paid_at, 1, 7)
     ORDER BY period DESC LIMIT 12`,
    cashAccountId > 0 ? [cashAccountId] : []
  );

  const annualRevenue = await db.query<{ year: string; total: number; count: number }>(
    `SELECT substr(paid_at, 1, 4) as year,
            COALESCE(SUM(COALESCE(hq_net_amount, total_paid - COALESCE(branch_share_amount, 0))), 0) as total,
            COUNT(*) as count
     FROM payments
     WHERE is_deleted = 0 AND status = 'verified' AND paid_at != ''${cashAccountId > 0 ? ' AND cash_account_id = $1' : ''}
     GROUP BY substr(paid_at, 1, 4)
     ORDER BY year DESC`,
    cashAccountId > 0 ? [cashAccountId] : []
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
    `SELECT py.payment_number, py.paid_at, py.payment_method, py.amount, py.admin_fee, py.total_paid,
            COALESCE(py.branch_share_amount, 0) as branch_share_amount,
            COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0)) as hq_net_amount,
            py.status, py.cash_account_id, c.customer_code, c.full_name as customer_name,
            ca.name as cash_account_name, br.name as branch_name, br.branch_code as branch_code
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     LEFT JOIN cash_accounts ca ON ca.id = py.cash_account_id
     LEFT JOIN branches br ON br.id = py.submitted_by_branch_id
     WHERE py.is_deleted = 0 AND py.paid_at >= $1 AND py.paid_at <= $2${accFilterPayAlias}
     ORDER BY py.paid_at DESC, py.id DESC`,
    rangeParams
  );

  const expensesReport = await db.query(
    `SELECT e.expense_number, e.expense_date, e.category, e.description, e.amount, e.cash_account_id, ca.name as cash_account_name
     FROM expenses e
     LEFT JOIN cash_accounts ca ON ca.id = e.cash_account_id
     WHERE e.is_deleted = 0 AND e.expense_date >= $1 AND e.expense_date <= $2${accFilterExpAlias}
     ORDER BY e.expense_date DESC, e.id DESC`,
    rangeParams
  );

  const accountSummary = await db.query(
    `SELECT ca.id, ca.name, ca.bank_name, ca.account_type, ca.account_number, ca.balance, ca.is_active, COALESCE(ca.is_archived, 0) as is_archived,
            COALESCE((SELECT SUM(COALESCE(p.hq_net_amount, p.total_paid - COALESCE(p.branch_share_amount, 0))) FROM payments p WHERE p.cash_account_id = ca.id AND p.is_deleted = 0 AND p.status = 'verified' AND p.paid_at >= $1 AND p.paid_at <= $2), 0) as period_income,
            COALESCE((SELECT SUM(ex.amount) FROM expenses ex WHERE ex.cash_account_id = ca.id AND ex.is_deleted = 0 AND ex.expense_date >= $1 AND ex.expense_date <= $2), 0) as period_expense
     FROM cash_accounts ca
     ORDER BY COALESCE(ca.is_default, 0) DESC, ca.id ASC`,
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

  const verifiedRows = paymentsReport.filter((p) => (p as { status: string }).status === 'verified') as Array<{
    total_paid: number;
    branch_share_amount: number;
    hq_net_amount: number;
  }>;
  const totalIncome = verifiedRows.reduce((acc, p) => acc + Number(p.hq_net_amount || 0), 0);
  const grossCustomerPayments = verifiedRows.reduce((acc, p) => acc + Number(p.total_paid || 0), 0);
  const totalBranchShare = verifiedRows.reduce((acc, p) => acc + Number(p.branch_share_amount || 0), 0);
  const totalExpenses = expensesReport.reduce((acc, e) => acc + Number((e as { amount: number }).amount || 0), 0);

  res.json({
    range: { startDate, endDate, cashAccountId: cashAccountId || null },
    profitAndLoss: {
      totalIncome,
      grossCustomerPayments,
      totalBranchShare,
      totalExpenses,
      netProfit: totalIncome - totalExpenses,
    },
    accountSummary,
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
