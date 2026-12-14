import { Router } from 'express';
import { db } from '../db/index.ts';
import { hashPassword } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth);

function sanitizeUsername(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

// List all branches with customer & payment summary counts
router.get('/billing/branches', requirePermission('customers:read'), async (_req, res) => {
  const rows = await db.query(
    `SELECT b.id, b.branch_code, b.name, b.username, b.phone, b.address, b.notes,
            b.is_active, b.last_login_at, b.created_at, b.updated_at,
            (SELECT COUNT(*) FROM customers c WHERE c.branch_id = b.id AND c.is_deleted = 0) as customer_count,
            (SELECT COUNT(*) FROM customers c WHERE c.branch_id = b.id AND c.is_deleted = 0 AND c.status = 'active') as active_customer_count,
            (SELECT COUNT(*) FROM payments p WHERE p.submitted_by_branch_id = b.id AND p.status = 'pending' AND p.is_deleted = 0) as pending_payments_count,
            COALESCE((SELECT SUM(p.total_paid) FROM payments p WHERE p.submitted_by_branch_id = b.id AND p.status = 'verified' AND p.is_deleted = 0), 0) as verified_payments_total
     FROM branches b
     ORDER BY b.id DESC`
  );
  res.json({ items: rows });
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

  const ins = await db.run(
    `INSERT INTO branches (branch_code, name, username, password_hash, phone, address, notes, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      branchCode,
      name,
      username,
      passwordHash,
      String(b.phone || '').trim(),
      String(b.address || '').trim(),
      String(b.notes || '').trim(),
      isActive,
    ]
  );

  await writeAuditLog(
    req,
    'CREATE_BRANCH',
    'branch',
    ins.lastInsertId,
    `Membuat cabang "${name}" (${branchCode}, user: ${username})`
  );

  res.status(201).json({ id: ins.lastInsertId, branch_code: branchCode });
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
           is_active = COALESCE($8, is_active),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $9`,
      [
        branchCode,
        name,
        username,
        newHash,
        String(b.phone ?? '').trim(),
        String(b.address ?? '').trim(),
        String(b.notes ?? '').trim(),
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
           is_active = COALESCE($7, is_active),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $8`,
      [
        branchCode,
        name,
        username,
        String(b.phone ?? '').trim(),
        String(b.address ?? '').trim(),
        String(b.notes ?? '').trim(),
        isActive ?? null,
        id,
      ]
    );
  }

  await writeAuditLog(
    req,
    'UPDATE_BRANCH',
    'branch',
    id,
    `Memperbarui cabang "${name}" (${branchCode}, user: ${username}${password ? ', password direset' : ''})`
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
