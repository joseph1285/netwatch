import { Router } from 'express';
import { db } from '../db/index.ts';
import { hashPassword } from '../crypto.ts';
import {
  requireAuth,
  requirePermission,
  writeAuditLog,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth);

// Users & RBAC
router.get('/users', requirePermission('users:manage'), async (_req, res) => {
  try {
    const users = await db.query<{
      id: number;
      username: string;
      email: string;
      full_name: string;
      is_active: number | boolean;
      last_login_at: string | null;
      created_at: string;
    }>('SELECT id, username, email, full_name, is_active, last_login_at, created_at FROM users ORDER BY id ASC');

    const roleRows = await db.query<{ user_id: number; role_name: string }>(
      `SELECT ur.user_id, r.name as role_name FROM user_roles ur INNER JOIN roles r ON r.id = ur.role_id`
    );

    const enriched = users.map((u) => ({
      ...u,
      roles: roleRows.filter((r) => r.user_id === u.id).map((r) => r.role_name),
    }));
    res.json(enriched);
  } catch (err) {
    console.error('List users error:', err);
    res.status(500).json({ error: 'Failed to list users' });
  }
});

router.get('/roles', async (_req, res) => {
  try {
    const rows = await db.query('SELECT * FROM roles ORDER BY id ASC');
    res.json(rows);
  } catch (err) {
    console.error('List roles error:', err);
    res.status(500).json({ error: 'Failed to list roles' });
  }
});

router.post('/users', requirePermission('users:manage'), async (req: AuthenticatedRequest, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const email = String(req.body?.email || '').trim();
    const fullName = String(req.body?.fullName || '').trim();
    const password = String(req.body?.password || '');
    const roleName = String(req.body?.role || 'operator');

    if (!username || !email || password.length < 8) {
      res.status(400).json({ error: 'Username, email, and password (min 8 chars) are required' });
      return;
    }

    const ins = await db.run(
      `INSERT INTO users (username, email, full_name, password_hash, is_active) VALUES ($1, $2, $3, $4, 1)`,
      [username, email, fullName, hashPassword(password)]
    );

    const role = await db.queryOne<{ id: number }>('SELECT id FROM roles WHERE name = $1', [roleName]);
    if (role) {
      await db.run('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [ins.lastInsertId, role.id]);
    }

    await writeAuditLog(req, 'CREATE_USER', 'user', ins.lastInsertId, `Created user ${username} (${roleName})`);
    res.status(201).json({ id: ins.lastInsertId, username, email, full_name: fullName, roles: [roleName] });
  } catch (err) {
    console.error('Create user error:', err);
    res.status(500).json({ error: 'Failed to create user (username/email may already exist)' });
  }
});

router.delete('/users/:id', requirePermission('users:manage'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (id === req.auth?.userId) {
      res.status(400).json({ error: 'Cannot delete currently signed-in account' });
      return;
    }
    await db.run('DELETE FROM users WHERE id = $1', [id]);
    await writeAuditLog(req, 'DELETE_USER', 'user', id, 'Removed user account');
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete user error:', err);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// System Settings
router.get('/settings', async (_req, res) => {
  try {
    const rows = await db.query('SELECT * FROM system_settings ORDER BY key ASC');
    res.json(rows);
  } catch (err) {
    console.error('List settings error:', err);
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

router.put('/settings', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  try {
    const updates = req.body?.settings && typeof req.body.settings === 'object' ? req.body.settings : {};
    for (const [key, val] of Object.entries(updates)) {
      await db.run('UPDATE system_settings SET value = $1, updated_at = NOW() WHERE key = $2', [
        String(val),
        key,
      ]);
    }
    await writeAuditLog(req, 'UPDATE_SETTINGS', 'system_settings', 'global', 'Updated system configuration');
    const rows = await db.query('SELECT * FROM system_settings ORDER BY key ASC');
    res.json(rows);
  } catch (err) {
    console.error('Update settings error:', err);
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

// Audit Logs
router.get('/audit-logs', async (_req, res) => {
  try {
    const rows = await db.query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150');
    res.json(rows);
  } catch (err) {
    console.error('Audit logs error:', err);
    res.status(500).json({ error: 'Failed to load audit logs' });
  }
});

export default router;
