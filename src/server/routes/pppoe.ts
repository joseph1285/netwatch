import { Router } from 'express';
import { db } from '../db/index.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import { scheduler } from '../engine/scheduler.ts';

const router = Router();
router.use(requireAuth);

router.get('/pppoe', async (req, res) => {
  try {
    const deviceId = req.query.deviceId ? Number(req.query.deviceId) : null;
    const statusFilter = String(req.query.status || 'all').toLowerCase();
    const search = String(req.query.search || '').trim();

    const routers = await db.query<{
      id: number;
      device_name: string;
      management_ip: string;
      device_type: string;
      monitoring_protocol: string;
      cred_port: number | null;
      status: string;
      pppoe_total: number;
      pppoe_active: number;
      pppoe_inactive: number;
      last_seen: string | null;
    }>(
      `SELECT d.id, d.device_name, d.management_ip, d.device_type, d.monitoring_protocol,
              dc.port as cred_port, d.status, d.pppoe_total, d.pppoe_active, d.pppoe_inactive, d.last_seen
       FROM devices d
       LEFT JOIN device_credentials dc ON dc.device_id = d.id
       WHERE d.device_type IN ('mikrotik_router', 'mikrotik_switch')
       ORDER BY d.device_name ASC`
    );

    const scopedRouters =
      deviceId && Number.isFinite(deviceId) ? routers.filter((r) => r.id === deviceId) : routers;

    const totalUsers = scopedRouters.reduce((acc, r) => acc + (Number(r.pppoe_total) || 0), 0);
    const activeUsers = scopedRouters.reduce((acc, r) => acc + (Number(r.pppoe_active) || 0), 0);
    const inactiveUsers = scopedRouters.reduce((acc, r) => acc + (Number(r.pppoe_inactive) || 0), 0);

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (deviceId && Number.isFinite(deviceId)) {
      params.push(deviceId);
      conditions.push(`u.device_id = $${params.length}`);
    }
    if (statusFilter === 'active' || statusFilter === 'inactive') {
      params.push(statusFilter);
      conditions.push(`u.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(
        `(u.username LIKE $${idx} OR u.ip_address LIKE $${idx} OR u.caller_id LIKE $${idx} OR u.profile LIKE $${idx} OR u.comment LIKE $${idx})`
      );
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const users = await db.query(
      `SELECT u.id, u.device_id, d.device_name, d.management_ip,
              u.username, u.service, u.profile, u.status, u.disabled,
              u.ip_address, u.caller_id, u.uptime, u.last_logged_out, u.comment, u.updated_at
       FROM mikrotik_pppoe_users u
       INNER JOIN devices d ON d.id = u.device_id
       ${where}
       ORDER BY u.status ASC, d.device_name ASC, u.username ASC
       LIMIT 1000`,
      params
    );

    res.json({
      summary: {
        totalMikrotikDevices: scopedRouters.length,
        totalUsers,
        activeUsers,
        inactiveUsers,
      },
      routers,
      users,
    });
  } catch (err) {
    console.error('PPPoE overview error:', err);
    res.status(500).json({ error: 'Failed to load MikroTik PPPoE users' });
  }
});

router.post('/pppoe/:deviceId/sync', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const deviceId = Number(req.params.deviceId);
    const dev = await db.queryOne<{ id: number; device_name: string; device_type: string }>(
      'SELECT id, device_name, device_type FROM devices WHERE id = $1',
      [deviceId]
    );
    if (!dev) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    if (!dev.device_type.startsWith('mikrotik')) {
      res.status(400).json({ error: 'PPPoE sync is only supported for MikroTik devices' });
      return;
    }

    await scheduler.pollSingleDevice(deviceId, true);
    await writeAuditLog(req, 'SYNC_PPPOE', 'device', deviceId, `Synced PPPoE users for ${dev.device_name}`);

    const updated = await db.queryOne(
      `SELECT id, device_name, pppoe_total, pppoe_active, pppoe_inactive, last_seen
       FROM devices WHERE id = $1`,
      [deviceId]
    );
    res.json(updated);
  } catch (err) {
    console.error('PPPoE sync error:', err);
    res.status(500).json({ error: 'Failed to sync PPPoE users' });
  }
});

export default router;
