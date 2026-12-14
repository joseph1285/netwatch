import { Router } from 'express';
import { db } from '../db/index.ts';
import { hashPassword } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth);

function sanitizeUsername(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

function parseCashAccountIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))
  );
}

async function validateActiveCashAccountIds(ids: number[]): Promise<number[]> {
  if (ids.length === 0) return [];
  const placeholders = ids.map((_, idx) => `$${idx + 1}`).join(',');
  const validRows = await db.query<{ id: number }>(
    `SELECT id FROM cash_accounts
     WHERE is_active = 1 AND COALESCE(is_archived, 0) = 0 AND id IN (${placeholders})`,
    ids
  );
  const validSet = new Set(validRows.map((r) => Number(r.id)));
  const missing = ids.filter((id) => !validSet.has(id));
  if (missing.length > 0) {
    throw new Error('Sebagian rekening kas yang dipilih sudah tidak aktif atau tidak ditemukan');
  }
  return ids;
}

// List all branches with customer & payment summary counts
router.get('/billing/branches', requirePermission('customers:read'), async (_req, res) => {
  const rows = await db.query<{
    id: number;
    branch_code: string;
    name: string;
    username: string;
    phone: string;
    address: string;
    notes: string;
    fee_amount: number;
    restrict_cash_accounts: number | boolean;
    is_active: number | boolean;
    last_login_at: string | null;
    created_at: string;
    updated_at: string;
    customer_count: number;
    active_customer_count: number;
    pending_payments_count: number;
    verified_payments_total: number;
    verified_branch_share_total: number;
    verified_hq_net_total: number;
  }>(
    `SELECT b.id, b.branch_code, b.name, b.username, b.phone, b.address, b.notes,
            COALESCE(b.fee_amount, 0) as fee_amount,
            COALESCE(b.restrict_cash_accounts, 0) as restrict_cash_accounts,
            b.is_active, b.last_login_at, b.created_at, b.updated_at,
            (SELECT COUNT(*) FROM customers c WHERE c.branch_id = b.id AND c.is_deleted = 0) as customer_count,
            (SELECT COUNT(*) FROM customers c WHERE c.branch_id = b.id AND c.is_deleted = 0 AND c.status = 'active') as active_customer_count,
            (SELECT COUNT(*) FROM payments p WHERE p.submitted_by_branch_id = b.id AND p.status = 'pending' AND p.is_deleted = 0) as pending_payments_count,
            COALESCE((SELECT SUM(p.total_paid) FROM payments p WHERE p.submitted_by_branch_id = b.id AND p.status = 'verified' AND p.is_deleted = 0), 0) as verified_payments_total,
            COALESCE((SELECT SUM(COALESCE(p.branch_share_amount, 0)) FROM payments p WHERE p.submitted_by_branch_id = b.id AND p.status = 'verified' AND p.is_deleted = 0), 0) as verified_branch_share_total,
            COALESCE((SELECT SUM(COALESCE(p.hq_net_amount, p.total_paid - COALESCE(p.branch_share_amount, 0))) FROM payments p WHERE p.submitted_by_branch_id = b.id AND p.status = 'verified' AND p.is_deleted = 0), 0) as verified_hq_net_total
     FROM branches b
     ORDER BY b.id DESC`
  );

  const cashLinks = await db.query<{
    branch_id: number;
    id: number;
    name: string;
    account_type: string;
    bank_name: string;
    account_number: string;
  }>(
    `SELECT bca.branch_id, ca.id, ca.name, ca.account_type,
            COALESCE(ca.bank_name, '') as bank_name, ca.account_number
     FROM branch_cash_accounts bca
     JOIN cash_accounts ca ON ca.id = bca.cash_account_id
     WHERE ca.is_active = 1 AND COALESCE(ca.is_archived, 0) = 0
     ORDER BY COALESCE(ca.is_default, 0) DESC, ca.id ASC`
  );

  const accountsByBranch = new Map<
    number,
    Array<{ id: number; name: string; account_type: string; bank_name: string; account_number: string }>
  >();
  for (const link of cashLinks) {
    const list = accountsByBranch.get(Number(link.branch_id)) || [];
    list.push({
      id: Number(link.id),
      name: link.name,
      account_type: link.account_type,
      bank_name: link.bank_name,
      account_number: link.account_number,
    });
    accountsByBranch.set(Number(link.branch_id), list);
  }

  const items = rows.map((row) => {
    const allowedAccounts = accountsByBranch.get(Number(row.id)) || [];
    return {
      ...row,
      restrict_cash_accounts: Number(row.restrict_cash_accounts || 0) === 1,
      allowed_cash_account_ids: allowedAccounts.map((a) => a.id),
      allowed_cash_accounts: allowedAccounts,
    };
  });

  res.json({ items });
});

// List active cash accounts for branch payment account restriction checkboxes
router.get('/billing/branches/cash-accounts', requirePermission('customers:read'), async (_req, res) => {
  const items = await db.query(
    `SELECT id, name, COALESCE(bank_name, '') as bank_name, account_type, account_number, holder_name, COALESCE(is_default, 0) as is_default
     FROM cash_accounts
     WHERE is_active = 1 AND COALESCE(is_archived, 0) = 0
     ORDER BY COALESCE(is_default, 0) DESC, id ASC`
  );
  res.json({ items });
});

// List all assignable customers (with current branch info so Admin sees 1-customer-1-branch status)
router.get('/billing/branches/assignable-customers', requirePermission('customers:read'), async (req, res) => {
  const search = String(req.query.search || '').trim();
  const where: string[] = ['c.is_deleted = 0'];
  const params: unknown[] = [];

  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(c.full_name ILIKE $${idx} OR c.customer_code ILIKE $${idx} OR c.area ILIKE $${idx} OR c.whatsapp_number ILIKE $${idx} OR COALESCE(cs.pppoe_username, '') ILIKE $${idx} OR COALESCE(cs.ip_address, '') ILIKE $${idx})`
    );
  }

  const rows = await db.query(
    `SELECT c.id, c.customer_code, c.full_name, c.area, c.address, c.whatsapp_number,
            c.status, c.payment_status, c.connection_status, c.branch_id,
            br.name as branch_name, br.branch_code,
            cs.service_type, cs.pppoe_username, cs.ip_address,
            p.name as package_name
     FROM customers c
     LEFT JOIN branches br ON br.id = c.branch_id
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE ${where.join(' AND ')}
     ORDER BY c.full_name ASC, c.id ASC`,
    params
  );

  res.json({ items: rows });
});

// Create a branch account
router.post('/billing/branches', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const username = sanitizeUsername(b.username);
  const password = String(b.password || '');
  const rawCode = String(b.branchCode || b.branch_code || '').trim().toUpperCase();
  const branchCode = rawCode || `CBG-${Date.now().toString().slice(-5)}`;

  if (!name) {
    res.status(400).json({ error: 'Nama cabang wajib diisi' });
    return;
  }
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    res.status(400).json({ error: 'Username cabang harus 3–40 karakter (huruf kecil, angka, titik, garis bawah, atau strip)' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password cabang minimal 6 karakter' });
    return;
  }

  const dupUser = await db.queryOne<{ id: number }>(
    'SELECT id FROM branches WHERE LOWER(username) = LOWER($1)',
    [username]
  );
  if (dupUser) {
    res.status(409).json({ error: `Username "${username}" sudah digunakan cabang lain` });
    return;
  }

  const dupCode = await db.queryOne<{ id: number }>(
    'SELECT id FROM branches WHERE UPPER(branch_code) = UPPER($1)',
    [branchCode]
  );
  if (dupCode) {
    res.status(409).json({ error: `Kode cabang "${branchCode}" sudah terdaftar` });
    return;
  }

  const passwordHash = hashPassword(password);
  const isActive = b.isActive === false || b.is_active === false || b.is_active === 0 ? 0 : 1;
  const feeAmount = Math.max(0, Math.round(Number(b.feeAmount ?? b.fee_amount ?? 0) || 0));
  const restrictCashAccounts = Boolean(b.restrictCashAccounts ?? b.restrict_cash_accounts);
  const rawCashAccountIds = parseCashAccountIds(b.allowedCashAccountIds ?? b.allowed_cash_account_ids);

  if (restrictCashAccounts && rawCashAccountIds.length === 0) {
    res.status(400).json({ error: 'Pilih minimal 1 rekening kas aktif jika pembatasan rekening cabang diaktifkan' });
    return;
  }

  let validatedCashAccountIds: number[] = [];
  if (restrictCashAccounts) {
    try {
      validatedCashAccountIds = await validateActiveCashAccountIds(rawCashAccountIds);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rekening kas tidak valid' });
      return;
    }
  }

  const branchId = await db.transaction(async () => {
    const ins = await db.run(
      `INSERT INTO branches (branch_code, name, username, password_hash, phone, address, notes, fee_amount, restrict_cash_accounts, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        branchCode,
        name,
        username,
        passwordHash,
        String(b.phone || '').trim(),
        String(b.address || '').trim(),
        String(b.notes || '').trim(),
        feeAmount,
        restrictCashAccounts ? 1 : 0,
        isActive,
      ]
    );
    if (restrictCashAccounts) {
      for (const accId of validatedCashAccountIds) {
        await db.run(
          'INSERT INTO branch_cash_accounts (branch_id, cash_account_id) VALUES ($1, $2)',
          [ins.lastInsertId, accId]
        );
      }
    }
    return ins.lastInsertId;
  });

  await writeAuditLog(
    req,
    'CREATE_BRANCH',
    'branch',
    branchId,
    `Membuat cabang "${name}" (${branchCode}, user: ${username}, fee cabang: Rp ${feeAmount}${restrictCashAccounts ? `, rekening khusus: ${validatedCashAccountIds.length}` : ', semua rekening aktif'})`
  );

  res.status(201).json({ id: branchId, branch_code: branchCode });
});

// Update branch profile / password / active flag
router.put('/billing/branches/:id', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ id: number; name: string; branch_code: string; username: string }>(
    'SELECT id, name, branch_code, username FROM branches WHERE id = $1',
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'Cabang tidak ditemukan' });
    return;
  }

  const b = req.body || {};
  const name = String(b.name ?? existing.name).trim();
  const username = b.username !== undefined ? sanitizeUsername(b.username) : existing.username;
  const branchCode = b.branchCode || b.branch_code
    ? String(b.branchCode || b.branch_code).trim().toUpperCase()
    : existing.branch_code;
  const password = b.password !== undefined ? String(b.password) : '';

  if (!name) {
    res.status(400).json({ error: 'Nama cabang wajib diisi' });
    return;
  }
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    res.status(400).json({ error: 'Username cabang harus 3–40 karakter (huruf kecil, angka, ., _, -)' });
    return;
  }
  if (password && password.length < 6) {
    res.status(400).json({ error: 'Password baru minimal 6 karakter' });
    return;
  }

  const dupUser = await db.queryOne<{ id: number }>(
    'SELECT id FROM branches WHERE LOWER(username) = LOWER($1) AND id != $2',
    [username, id]
  );
  if (dupUser) {
    res.status(409).json({ error: `Username "${username}" sudah dipakai cabang lain` });
    return;
  }

  const dupCode = await db.queryOne<{ id: number }>(
    'SELECT id FROM branches WHERE UPPER(branch_code) = UPPER($1) AND id != $2',
    [branchCode, id]
  );
  if (dupCode) {
    res.status(409).json({ error: `Kode cabang "${branchCode}" sudah dipakai cabang lain` });
    return;
  }

  const isActive =
    b.isActive === undefined && b.is_active === undefined
      ? undefined
      : b.isActive === false || b.is_active === false || b.is_active === 0
        ? 0
        : 1;

  const feeAmount =
    b.feeAmount === undefined && b.fee_amount === undefined
      ? undefined
      : Math.max(0, Math.round(Number(b.feeAmount ?? b.fee_amount ?? 0) || 0));

  const hasCashAccountConfig =
    b.restrictCashAccounts !== undefined ||
    b.restrict_cash_accounts !== undefined ||
    b.allowedCashAccountIds !== undefined ||
    b.allowed_cash_account_ids !== undefined;

  let restrictCashFlag: number | null = null;
  let validatedCashAccountIds: number[] = [];

  if (hasCashAccountConfig) {
    const restrictCash = Boolean(b.restrictCashAccounts ?? b.restrict_cash_accounts);
    const rawIds = parseCashAccountIds(b.allowedCashAccountIds ?? b.allowed_cash_account_ids);
    if (restrictCash && rawIds.length === 0) {
      res.status(400).json({ error: 'Pilih minimal 1 rekening kas aktif jika pembatasan rekening cabang diaktifkan' });
      return;
    }
    if (restrictCash) {
      try {
        validatedCashAccountIds = await validateActiveCashAccountIds(rawIds);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Rekening kas tidak valid' });
        return;
      }
    }
    restrictCashFlag = restrictCash ? 1 : 0;
  }

  await db.transaction(async () => {
    if (password) {
      const newHash = hashPassword(password);
      await db.run(
        `UPDATE branches
         SET branch_code = $1,
             name = $2,
             username = $3,
             password_hash = $4,
             phone = $5,
             address = $6,
             notes = $7,
             fee_amount = COALESCE($8, fee_amount),
             restrict_cash_accounts = COALESCE($9, restrict_cash_accounts),
             is_active = COALESCE($10, is_active),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $11`,
        [
          branchCode,
          name,
          username,
          newHash,
          String(b.phone ?? '').trim(),
          String(b.address ?? '').trim(),
          String(b.notes ?? '').trim(),
          feeAmount ?? null,
          restrictCashFlag,
          isActive ?? null,
          id,
        ]
      );
    } else {
      await db.run(
        `UPDATE branches
         SET branch_code = $1,
             name = $2,
             username = $3,
             phone = $4,
             address = $5,
             notes = $6,
             fee_amount = COALESCE($7, fee_amount),
             restrict_cash_accounts = COALESCE($8, restrict_cash_accounts),
             is_active = COALESCE($9, is_active),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $10`,
        [
          branchCode,
          name,
          username,
          String(b.phone ?? '').trim(),
          String(b.address ?? '').trim(),
          String(b.notes ?? '').trim(),
          feeAmount ?? null,
          restrictCashFlag,
          isActive ?? null,
          id,
        ]
      );
    }

    if (hasCashAccountConfig) {
      await db.run('DELETE FROM branch_cash_accounts WHERE branch_id = $1', [id]);
      if (restrictCashFlag === 1) {
        for (const accId of validatedCashAccountIds) {
          await db.run(
            'INSERT INTO branch_cash_accounts (branch_id, cash_account_id) VALUES ($1, $2)',
            [id, accId]
          );
        }
      }
    }
  });

  await writeAuditLog(
    req,
    'UPDATE_BRANCH',
    'branch',
    id,
    `Memperbarui cabang "${name}" (${branchCode}, user: ${username}${password ? ', password direset' : ''}${
      hasCashAccountConfig
        ? restrictCashFlag === 1
          ? `, rekening khusus: ${validatedCashAccountIds.length}`
          : ', semua rekening aktif'
        : ''
    })`
  );

  res.json({ ok: true });
});

// Delete a branch (unassigns customers back to Admin Utama; historical payments retained via ON DELETE SET NULL)
router.delete('/billing/branches/:id', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ id: number; name: string; branch_code: string }>(
    'SELECT id, name, branch_code FROM branches WHERE id = $1',
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'Cabang tidak ditemukan' });
    return;
  }

  const unassignedCount = await db.transaction(async () => {
    const upd = await db.run(
      'UPDATE customers SET branch_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE branch_id = $1',
      [id]
    );
    await db.run(
      'UPDATE payments SET submitted_by_branch_id = NULL WHERE submitted_by_branch_id = $1',
      [id]
    );
    await db.run('DELETE FROM branches WHERE id = $1', [id]);
    return upd.changes;
  });

  await writeAuditLog(
    req,
    'DELETE_BRANCH',
    'branch',
    id,
    `Menghapus cabang "${existing.name}" (${existing.branch_code}); ${unassignedCount} pelanggan dikembalikan ke Admin Utama`
  );

  res.json({ ok: true, unassignedCount });
});

// Assign / transfer customers to this branch via checkboxes (1 customer = max 1 branch)
router.put('/billing/branches/:id/customers', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const branch = await db.queryOne<{ id: number; name: string; branch_code: string }>(
    'SELECT id, name, branch_code FROM branches WHERE id = $1',
    [id]
  );
  if (!branch) {
    res.status(404).json({ error: 'Cabang tidak ditemukan' });
    return;
  }

  const rawIds: unknown[] = Array.isArray(req.body?.customerIds) ? req.body.customerIds : [];
  const targetIds = Array.from(
    new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))
  );

  const summary = await db.transaction(async () => {
    let removedCount = 0;
    let assignedCount = 0;
    let movedFromOtherCount = 0;

    if (targetIds.length === 0) {
      const rem = await db.run(
        'UPDATE customers SET branch_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE branch_id = $1 AND is_deleted = 0',
        [id]
      );
      removedCount = rem.changes;
    } else {
      const placeholders = targetIds.map((_, idx) => `$${idx + 2}`).join(',');
      const rem = await db.run(
        `UPDATE customers
         SET branch_id = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE branch_id = $1 AND is_deleted = 0 AND id NOT IN (${placeholders})`,
        [id, ...targetIds]
      );
      removedCount = rem.changes;

      const movedRow = await db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) as cnt
         FROM customers
         WHERE is_deleted = 0 AND branch_id IS NOT NULL AND branch_id != $1 AND id IN (${placeholders})`,
        [id, ...targetIds]
      );
      movedFromOtherCount = Number(movedRow?.cnt || 0);

      const assignRes = await db.run(
        `UPDATE customers
         SET branch_id = $1, updated_at = CURRENT_TIMESTAMP
         WHERE is_deleted = 0 AND id IN (${placeholders})`,
        [id, ...targetIds]
      );
      assignedCount = assignRes.changes;
    }

    const totalNow = await db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM customers WHERE branch_id = $1 AND is_deleted = 0',
      [id]
    );
    return {
      assignedCount,
      removedCount,
      movedFromOtherCount,
      totalCustomers: Number(totalNow?.cnt || 0),
    };
  });

  await writeAuditLog(
    req,
    'ASSIGN_BRANCH_CUSTOMERS',
    'branch',
    id,
    `Penugasan pelanggan cabang "${branch.name}" (${branch.branch_code}): total ${summary.totalCustomers} pelanggan (${summary.movedFromOtherCount} dipindahkan dari cabang lain, ${summary.removedCount} dilepas ke Admin Utama)`
  );

  res.json({ ok: true, ...summary });
});

export default router;
