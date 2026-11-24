import { Router } from 'express';
import { db } from '../db/index.ts';
import {
  requireAuth,
  requirePermission,
  writeAuditLog,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth);

router.get('/topology', async (_req, res) => {
  try {
    const nodes = await db.query(
      `SELECT d.id, d.device_name, d.hostname, d.management_ip, d.device_type, d.topology_role,
              d.status, d.cpu_usage, d.ram_usage, d.latency_ms, d.rx_bps, d.tx_bps, d.location,
              g.name as group_name, g.color as group_color,
              COALESCE(tl.pos_x, 120) as pos_x, COALESCE(tl.pos_y, 120) as pos_y,
              COALESCE(tl.group_label, '') as group_label
       FROM devices d
       LEFT JOIN device_groups g ON g.id = d.group_id
       LEFT JOIN topology_layouts tl ON tl.device_id = d.id
       ORDER BY d.id ASC`
    );

    const links = await db.query(
      `SELECT l.*,
              sd.device_name as source_name, sd.management_ip as source_ip, sd.rx_bps as source_rx_bps, sd.tx_bps as source_tx_bps, sd.status as source_status,
              td.device_name as target_name, td.management_ip as target_ip, td.rx_bps as target_rx_bps, td.tx_bps as target_tx_bps, td.status as target_status
       FROM network_links l
       INNER JOIN devices sd ON sd.id = l.source_device_id
       INNER JOIN devices td ON td.id = l.target_device_id
       ORDER BY l.id ASC`
    );

    const enrichedLinks = links.map((l: Record<string, unknown>) => {
      const bw = Number(l.bandwidth_bps || 1_000_000_000);
      const trafficBps = Math.max(Number(l.source_tx_bps || 0), Number(l.target_rx_bps || 0));
      const utilizationPct = bw > 0 ? Number(Math.min(100, (trafficBps / bw) * 100).toFixed(2)) : 0;
      return {
        ...l,
        traffic_bps: trafficBps,
        utilization_pct: utilizationPct,
      };
    });

    res.json({ nodes, links: enrichedLinks });
  } catch (err) {
    console.error('Get topology error:', err);
    res.status(500).json({ error: 'Failed to load topology' });
  }
});

router.put('/topology/layout', requirePermission('topology:write'), async (req, res) => {
  try {
    const positions = Array.isArray(req.body?.positions) ? req.body.positions : [];
    for (const p of positions) {
      const deviceId = Number(p.deviceId);
      const x = Number(p.x);
      const y = Number(p.y);
      if (!deviceId || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      const exists = await db.queryOne('SELECT device_id FROM topology_layouts WHERE device_id = $1', [
        deviceId,
      ]);
      if (exists) {
        await db.run(
          'UPDATE topology_layouts SET pos_x = $1, pos_y = $2, updated_at = NOW() WHERE device_id = $3',
          [x, y, deviceId]
        );
      } else {
        await db.run(
          'INSERT INTO topology_layouts (device_id, pos_x, pos_y) VALUES ($1, $2, $3)',
          [deviceId, x, y]
        );
      }
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('Save topology layout error:', err);
    res.status(500).json({ error: 'Failed to save topology positions' });
  }
});

router.post('/topology/links', requirePermission('topology:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const sourceDeviceId = Number(req.body?.sourceDeviceId);
    const targetDeviceId = Number(req.body?.targetDeviceId);
    const sourceInterface = String(req.body?.sourceInterface || 'ether1').trim();
    const targetInterface = String(req.body?.targetInterface || 'ether1').trim();
    const bandwidthBps = Number(req.body?.bandwidthBps || 1_000_000_000);
    const label = String(req.body?.label || '').trim();

    if (!sourceDeviceId || !targetDeviceId || sourceDeviceId === targetDeviceId) {
      res.status(400).json({ error: 'Select two distinct devices to connect' });
      return;
    }

    const ins = await db.run(
      `INSERT INTO network_links (
        source_device_id, target_device_id, source_interface, target_interface,
        bandwidth_bps, label, link_status, discovery_mode
      ) VALUES ($1, $2, $3, $4, $5, $6, 'UP', 'manual')`,
      [sourceDeviceId, targetDeviceId, sourceInterface, targetInterface, bandwidthBps, label]
    );

    await writeAuditLog(
      req,
      'CREATE_LINK',
      'network_link',
      ins.lastInsertId,
      `Connected device ${sourceDeviceId} (${sourceInterface}) -> ${targetDeviceId} (${targetInterface})`
    );
    const row = await db.queryOne('SELECT * FROM network_links WHERE id = $1', [ins.lastInsertId]);
    res.status(201).json(row);
  } catch (err) {
    console.error('Create link error:', err);
    res.status(500).json({ error: 'Failed to create topology link' });
  }
});

router.put('/topology/links/:id', requirePermission('topology:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const sourceInterface = String(req.body?.sourceInterface || 'ether1').trim();
    const targetInterface = String(req.body?.targetInterface || 'ether1').trim();
    const bandwidthBps = Number(req.body?.bandwidthBps || 1_000_000_000);
    const label = String(req.body?.label || '').trim();

    await db.run(
      `UPDATE network_links
       SET source_interface = $1, target_interface = $2, bandwidth_bps = $3, label = $4, updated_at = NOW()
       WHERE id = $5`,
      [sourceInterface, targetInterface, bandwidthBps, label, id]
    );
    await writeAuditLog(req, 'UPDATE_LINK', 'network_link', id, 'Updated topology connection metadata');
    const updated = await db.queryOne('SELECT * FROM network_links WHERE id = $1', [id]);
    res.json(updated);
  } catch (err) {
    console.error('Update link error:', err);
    res.status(500).json({ error: 'Failed to update topology link' });
  }
});

router.delete('/topology/links/:id', requirePermission('topology:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db.run('DELETE FROM network_links WHERE id = $1', [id]);
    await writeAuditLog(req, 'DELETE_LINK', 'network_link', id, 'Removed topology link');
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete link error:', err);
    res.status(500).json({ error: 'Failed to delete topology link' });
  }
});

// Optional Auto-Discovery Helper based on topology roles & IP subnets
router.post('/topology/auto-discover', requirePermission('topology:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const devices = await db.query<{
      id: number;
      device_name: string;
      management_ip: string;
      topology_role: string;
    }>('SELECT id, device_name, management_ip, topology_role FROM devices ORDER BY id ASC');

    const existingLinks = await db.query<{ source_device_id: number; target_device_id: number }>(
      'SELECT source_device_id, target_device_id FROM network_links'
    );
    const hasLink = (a: number, b: number) =>
      existingLinks.some(
        (l) =>
          (l.source_device_id === a && l.target_device_id === b) ||
          (l.source_device_id === b && l.target_device_id === a)
      );

    const core = devices.find((d) => d.topology_role === 'core_router') || devices[0];
    if (!core || devices.length < 2) {
      res.json({ created: 0, message: 'Add at least 2 devices to run subnet/role topology discovery' });
      return;
    }

    let created = 0;
    for (const dev of devices) {
      if (dev.id === core.id) continue;
      if (!hasLink(core.id, dev.id)) {
        await db.run(
          `INSERT INTO network_links (
            source_device_id, target_device_id, source_interface, target_interface,
            bandwidth_bps, label, link_status, discovery_mode
          ) VALUES ($1, $2, 'ether1', 'eth0', 1000000000, 'Auto-discovered uplink', 'UP', 'auto')`,
          [core.id, dev.id]
        );
        existingLinks.push({ source_device_id: core.id, target_device_id: dev.id });
        created += 1;
      }
    }

    await writeAuditLog(req, 'AUTO_DISCOVER_TOPOLOGY', 'topology', 'auto', `Auto-mapped ${created} links`);
    res.json({ created });
  } catch (err) {
    console.error('Auto-discover error:', err);
    res.status(500).json({ error: 'Auto-discovery failed' });
  }
});

export default router;
