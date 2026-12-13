import { Router } from 'express';
import crypto from 'node:crypto';
import { db } from '../db/index.ts';
import { hashPassword, signSessionToken, verifyPassword } from '../crypto.ts';
import { requireAuth, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';

const router = Router();

async function getUserRbac(userId: number): Promise<{ roles: string[]; permissions: string[] }> {
  const roleRows = await db.query<{ id: number; name: string }>(
    `SELECT r.id, r.name FROM roles r
     INNER JOIN user_roles ur ON ur.role_id = r.id
     WHERE ur.user_id = $1`,
    [userId]
  );
  const permRows = await db.query<{ code: string }>(
    `SELECT DISTINCT p.code FROM permissions p
     INNER JOIN role_permissions rp ON rp.permission_id = p.id
     INNER JOIN user_roles ur ON ur.role_id = rp.role_id
     WHERE ur.user_id = $1`,
    [userId]
  );
  return {
    roles: roleRows.map((r) => r.name),
    permissions: permRows.map((p) => p.code),
  };
}

router.get('/status', async (_req, res) => {
  try {
    const countRow = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM users');
    const envConfigured = Boolean(process.env.NETWATCH_ADMIN_PASSWORD?.trim());
    const hasUsers = Number(countRow?.cnt || 0) > 0;
    res.json({
      needsSetup: !hasUsers && !envConfigured,
      envPasswordConfigured: envConfigured,
    });
  } catch (err) {
    console.error('Auth status error:', err);
    res.status(500).json({ error: 'Failed to inspect authentication state' });
  }
});

const VALID_THEME_PRESETS = new Set([
  'light',
  'soft-pro',
  'sage-breeze',
  'ocean-calm',
  'warm-sand',
  'dark',
  'nordic-night',
]);

router.get('/branding', async (_req, res) => {
  try {
    const row = await db.queryOne<{
      isp_name: string;
      billing_title: string;
      isp_logo_data_url: string;
      footer_text: string;
    }>('SELECT isp_name, billing_title, isp_logo_data_url, footer_text FROM billing_settings WHERE id = 1');
    const themeRow = await db.queryOne<{ value: string }>(
      "SELECT value FROM system_settings WHERE key = 'default_theme'"
    );
    const defaultTheme =
      themeRow?.value && VALID_THEME_PRESETS.has(themeRow.value) ? themeRow.value : 'light';
    res.json({
      isp_name: row?.isp_name || 'Khalifa Network',
      billing_title: row?.billing_title || 'Khalifa Billing',
      isp_logo_data_url: row?.isp_logo_data_url || '',
      footer_text: row?.footer_text || 'Khalifa Network · Sistem Billing & Monitoring Jaringan',
      default_theme: defaultTheme,
    });
  } catch {
    res.json({
      isp_name: 'Khalifa Network',
      billing_title: 'Khalifa Billing',
      isp_logo_data_url: '',
      footer_text: 'Khalifa Network · Sistem Billing & Monitoring Jaringan',
      default_theme: 'light',
    });
  }
});

router.post('/setup', async (req: AuthenticatedRequest, res) => {
  try {
    const envPass = process.env.NETWATCH_ADMIN_PASSWORD?.trim();
    if (envPass) {
      res.status(403).json({ error: 'Initial setup disabled because NETWATCH_ADMIN_PASSWORD is configured' });
      return;
    }

    const countRow = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM users');
    if (Number(countRow?.cnt || 0) > 0) {
      res.status(409).json({ error: 'Administrator account already claimed' });
      return;
    }

    const username = String(req.body?.username || 'admin').trim();
    const email = String(req.body?.email || 'admin@netwatch.local').trim();
    const fullName = String(req.body?.fullName || 'NOC Administrator').trim();
    const password = String(req.body?.password || '');

    if (!username || username.length < 3 || password.length < 8) {
      res.status(400).json({ error: 'Username (min 3 chars) and password (min 8 chars) are required' });
      return;
    }

    const passwordHash = hashPassword(password);
    const ins = await db.run(
      `INSERT INTO users (username, email, full_name, password_hash, is_active)
       VALUES ($1, $2, $3, $4, 1)`,
      [username, email, fullName, passwordHash]
    );
    const adminRole = await db.queryOne<{ id: number }>("SELECT id FROM roles WHERE name = 'super_admin'");
    if (adminRole) {
      await db.run('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [
        ins.lastInsertId,
        adminRole.id,
      ]);
    }

    const rbac = await getUserRbac(ins.lastInsertId);
    const token = signSessionToken({
      userId: ins.lastInsertId,
      username,
      roles: rbac.roles,
      permissions: rbac.permissions,
    });

    await db.run(
      `INSERT INTO audit_logs (user_id, username, action, resource_type, resource_id, details, ip_address)
       VALUES ($1, $2, 'ADMIN_CLAIMED', 'user', $3, 'Initial super_admin account claimed', $4)`,
      [ins.lastInsertId, username, String(ins.lastInsertId), req.ip || '']
    );

    res.status(201).json({
      token,
      user: {
        id: ins.lastInsertId,
        username,
        email,
        fullName,
        roles: rbac.roles,
        permissions: rbac.permissions,
      },
    });
  } catch (err) {
    console.error('Setup error:', err);
    res.status(500).json({ error: 'Failed to complete administrator setup' });
  }
});

router.post('/login', async (req: AuthenticatedRequest, res) => {
  try {
    const identifier = String(req.body?.username || req.body?.email || '').trim();
    const password = String(req.body?.password || '');

    if (!identifier || !password) {
      res.status(400).json({ error: 'Username/email and password are required' });
      return;
    }

    // Check env override passcode if set
    const envAdminPass = process.env.NETWATCH_ADMIN_PASSWORD?.trim();
    if (envAdminPass && (identifier === 'admin' || identifier === 'admin@netwatch.local')) {
      const a = Buffer.from(password);
      const b = Buffer.from(envAdminPass);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        let user = await db.queryOne<{ id: number; username: string; email: string; full_name: string }>(
          "SELECT id, username, email, full_name FROM users WHERE username = 'admin'"
        );
        if (!user) {
          const ins = await db.run(
            `INSERT INTO users (username, email, full_name, password_hash, is_active)
             VALUES ('admin', 'admin@netwatch.local', 'NOC Administrator', $1, 1)`,
            [hashPassword(envAdminPass)]
          );
          const adminRole = await db.queryOne<{ id: number }>("SELECT id FROM roles WHERE name = 'super_admin'");
          if (adminRole) {
            await db.run('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [
              ins.lastInsertId,
              adminRole.id,
            ]);
          }
          user = {
            id: ins.lastInsertId,
            username: 'admin',
            email: 'admin@netwatch.local',
            full_name: 'NOC Administrator',
          };
        }
        const rbac = await getUserRbac(user.id);
        const token = signSessionToken({
          userId: user.id,
          username: user.username,
          roles: rbac.roles,
          permissions: rbac.permissions,
        });
        await db.run('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
        res.json({
          token,
          user: {
            id: user.id,
            username: user.username,
            email: user.email,
            fullName: user.full_name,
            roles: rbac.roles,
            permissions: rbac.permissions,
          },
        });
        return;
      }
    }

    const user = await db.queryOne<{
      id: number;
      username: string;
      email: string;
      full_name: string;
      password_hash: string;
      is_active: number | boolean;
    }>(
      'SELECT id, username, email, full_name, password_hash, is_active FROM users WHERE username = $1 OR email = $1',
      [identifier]
    );

    if (!user || !user.is_active || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const rbac = await getUserRbac(user.id);
    const token = signSessionToken({
      userId: user.id,
      username: user.username,
      roles: rbac.roles,
      permissions: rbac.permissions,
    });

    await db.run('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
    await db.run(
      `INSERT INTO audit_logs (user_id, username, action, resource_type, resource_id, details, ip_address)
       VALUES ($1, $2, 'LOGIN', 'session', $3, 'User authenticated', $4)`,
      [user.id, user.username, String(user.id), req.ip || '']
    );

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.full_name,
        roles: rbac.roles,
        permissions: rbac.permissions,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Authentication failed' });
  }
});

router.post('/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
  await writeAuditLog(req, 'LOGOUT', 'session', req.auth?.userId || '', 'User signed out');
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = await db.queryOne<{
      id: number;
      username: string;
      email: string;
      full_name: string;
      last_login_at: string | null;
    }>('SELECT id, username, email, full_name, last_login_at FROM users WHERE id = $1', [
      req.auth!.userId,
    ]);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const rbac = await getUserRbac(user.id);
    res.json({
      id: user.id,
      username: user.username,
      email: user.email,
      fullName: user.full_name,
      lastLoginAt: user.last_login_at,
      roles: rbac.roles,
      permissions: rbac.permissions,
    });
  } catch (err) {
    console.error('Me error:', err);
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

export default router;
