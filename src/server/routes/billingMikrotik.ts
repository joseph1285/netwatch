import { Router } from 'express';
import { db } from '../db/index.ts';
import { encryptSecret, isValidTargetHost } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  fetchRouterLiveSessions,
  syncPppoeUsersFromRouter,
  testMikrotikRouterConnection,
} from '../billing/mikrotikBillingAdapter.ts';
import { isolateCustomerNow, runAutoIsolirCycle, tryAutoUnisolateCustomer } from '../billing/billingEngine.ts';
import { getRadiusStatus, syncAllCustomersToRadius } from '../billing/radiusAdapter.ts';
import { getServerOutboundPublicIp } from '../collectors/mikrotik.ts';

const router = Router();
router.use(requireAuth);

// --- MULTI-ROUTER MIKROTIK ---
router.get('/billing/routers/server-info', requirePermission('devices:read'), async (_req, res) => {
  const outboundIp = await getServerOutboundPublicIp().catch(() => null);
  res.json({
    outboundIp,
    appPort: Number(process.env.ACTIVE_APP_PORT || process.env.PORT || 2999),
  });
});

router.get('/billing/routers', requirePermission('devices:read'), async (_req, res) => {
  const rows = await db.query(
    `SELECT r.*, rc.username,
            CASE WHEN rc.encrypted_password != '' THEN 1 ELSE 0 END as has_password
     FROM routers r
     LEFT JOIN router_credentials rc ON rc.router_id = r.id
     ORDER BY r.is_default DESC, r.id ASC`
  );
  res.json(rows);
});

router.post('/billing/routers', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const host = String(b.host || '').trim();
  const apiPort = Number(b.api_port || (b.use_tls ? 8729 : 8728));

  if (!name || !isValidTargetHost(host)) {
    res.status(400).json({ error: 'Nama router dan IP / hostname valid wajib diisi' });
    return;
  }
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
    res.status(400).json({ error: 'Port API harus antara 1 dan 65535' });
    return;
  }

  const routerId = await db.transaction(async () => {
    if (b.is_default) {
      await db.run('UPDATE routers SET is_default = 0', []);
    }
    const ins = await db.run(
      `INSERT INTO routers (
        name, host, api_port, use_tls, router_type, normal_pppoe_profile,
        isolir_pppoe_profile, isolir_hotspot_profile, isolir_address_list,
        isolir_method, is_default, is_active
      ) VALUES ($1, $2, $3, $4, 'mikrotik_ros7', $5, $6, $7, $8, $9, $10, 1)`,
      [
        name,
        host,
        apiPort,
        b.use_tls ? 1 : 0,
        String(b.normal_pppoe_profile || 'default').trim(),
        String(b.isolir_pppoe_profile || 'ISOLIR').trim(),
        String(b.isolir_hotspot_profile || 'ISOLIR-HOTSPOT').trim(),
        String(b.isolir_address_list || 'ISOLIR_PELANGGAN').trim(),
        String(b.isolir_method || 'pppoe_profile').trim(),
        b.is_default ? 1 : 0,
      ]
    );
    await db.run(
      `INSERT INTO router_credentials (router_id, username, encrypted_password) VALUES ($1, $2, $3)`,
      [
        ins.lastInsertId,
        String(b.username || 'admin').trim(),
        b.password ? encryptSecret(String(b.password)) : '',
      ]
    );
    return ins.lastInsertId;
  });

  await writeAuditLog(req, 'CREATE_ROUTER', 'router', routerId, `Menambahkan router MikroTik ${name} (${host}:${apiPort})`);
  res.status(201).json({ id: routerId });
});

router.put('/billing/routers/:id', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const host = String(b.host || '').trim();
  const apiPort = Number(b.api_port || (b.use_tls ? 8729 : 8728));

  if (!isValidTargetHost(host)) {
    res.status(400).json({ error: 'IP / hostname router tidak valid' });
    return;
  }

  await db.transaction(async () => {
    if (b.is_default) {
      await db.run('UPDATE routers SET is_default = 0 WHERE id != $1', [id]);
    }
    await db.run(
      `UPDATE routers SET
        name = $1, host = $2, api_port = $3, use_tls = $4,
        normal_pppoe_profile = $5, isolir_pppoe_profile = $6, isolir_hotspot_profile = $7,
        isolir_address_list = $8, isolir_method = $9, is_default = $10, is_active = $11,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = $12`,
      [
        String(b.name || '').trim(),
        host,
        apiPort,
        b.use_tls ? 1 : 0,
        String(b.normal_pppoe_profile || 'default').trim(),
        String(b.isolir_pppoe_profile || 'ISOLIR').trim(),
        String(b.isolir_hotspot_profile || 'ISOLIR-HOTSPOT').trim(),
        String(b.isolir_address_list || 'ISOLIR_PELANGGAN').trim(),
        String(b.isolir_method || 'pppoe_profile').trim(),
        b.is_default ? 1 : 0,
        b.is_active === false || b.is_active === 0 ? 0 : 1,
        id,
      ]
    );
    await db.run(
      `UPDATE router_credentials SET
        username = $1,
        encrypted_password = CASE WHEN $2 != '' THEN $2 ELSE encrypted_password END,
        updated_at = CURRENT_TIMESTAMP
       WHERE router_id = $3`,
      [
        String(b.username || 'admin').trim(),
        b.password ? encryptSecret(String(b.password)) : '',
        id,
      ]
    );
  });

  await writeAuditLog(req, 'UPDATE_ROUTER', 'router', id, `Update konfigurasi MikroTik ${b.name}`);
  res.json({ ok: true });
});

router.delete('/billing/routers/:id', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  await db.run('DELETE FROM routers WHERE id = $1', [id]);
  await writeAuditLog(req, 'DELETE_ROUTER', 'router', id, 'Menghapus router MikroTik');
  res.json({ ok: true });
});

router.post('/billing/routers/test', requirePermission('devices:read'), async (req, res) => {
  try {
    const b = req.body || {};
    const host = String(b.host || '').trim();
    if (!host) {
      res.json({ ok: false, error: 'IP / Hostname router wajib diisi sebelum tes koneksi.' });
      return;
    }
    const result = await testMikrotikRouterConnection({
      routerId: b.routerId ? Number(b.routerId) : undefined,
      host,
      apiPort: Number(b.api_port || (b.use_tls ? 8729 : 8728)),
      useTls: Boolean(b.use_tls),
      username: String(b.username || 'admin').trim(),
      password: b.password ? String(b.password) : undefined,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal menguji koneksi MikroTik',
    });
  }
});

router.get('/billing/routers/:id/sessions', requirePermission('devices:read'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const snapshot = await fetchRouterLiveSessions(id);
    res.json(snapshot);
  } catch (err) {
    res.status(500).json({
      online: false,
      identity: '',
      rosVersion: '',
      pppoeActive: [],
      hotspotActive: [],
      pppoeSecretsCount: 0,
      error: err instanceof Error ? err.message : 'Gagal membaca sesi MikroTik',
    });
  }
});

router.post('/billing/routers/:id/sync-pppoe', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const defaultPackageId = req.body?.defaultPackageId ? Number(req.body.defaultPackageId) : null;
    const result = await syncPppoeUsersFromRouter(id, defaultPackageId);
    await writeAuditLog(
      req,
      'SYNC_MIKROTIK_PPPOE',
      'router',
      id,
      `Sinkronisasi ${result.synced} PPPoE (${result.created} pelanggan baru, ${result.updatedOnline} online)`
    );
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal sinkronisasi PPPoE dari MikroTik';
    res.status(502).json({ error: msg });
  }
});

// --- ISOLIR & UNISOLIR ---
router.post('/billing/isolir/customer/:id/isolate', requirePermission('isolir:execute'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const reason = String(req.body?.reason || 'Isolir manual oleh administrator').trim();
  const result = await isolateCustomerNow({
    customerId: id,
    triggerType: 'manual',
    reason,
    actor: req.auth?.username || 'admin',
  });
  await writeAuditLog(req, 'MANUAL_ISOLIR', 'customer', id, `Isolir manual: ${reason} (${result.ok ? 'berhasil' : result.details})`);
  res.json(result);
});

router.post('/billing/isolir/customer/:id/unisolate', requirePermission('isolir:execute'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const result = await tryAutoUnisolateCustomer(id, req.auth?.username || 'admin', 'manual');
  await writeAuditLog(req, 'MANUAL_UNISOLIR', 'customer', id, `Buka isolir manual (${result.unisolated ? 'berhasil' : result.reason})`);
  res.json(result);
});

router.post('/billing/isolir/run', requirePermission('isolir:execute'), async (req: AuthenticatedRequest, res) => {
  const result = await runAutoIsolirCycle({ manual: true, actor: req.auth?.username || 'admin' });
  await writeAuditLog(req, 'RUN_AUTO_ISOLIR', 'system', 'isolir', `Cek ${result.checked} pelanggan, terisolir: ${result.isolatedCount}`);
  res.json(result);
});

router.get('/billing/isolir/logs', requirePermission('billing:read'), async (req, res) => {
  const limit = Math.min(200, Math.max(20, Number(req.query.limit || 100)));
  const rows = await db.query(
    `SELECT il.*, c.customer_code, c.full_name as customer_name, r.name as router_name
     FROM isolation_logs il
     JOIN customers c ON c.id = il.customer_id
     LEFT JOIN routers r ON r.id = il.router_id
     ORDER BY il.id DESC
     LIMIT $1`,
    [limit]
  );
  res.json(rows);
});

// --- RADIUS ---
router.get('/billing/radius', requirePermission('billing:read'), async (_req, res) => {
  const status = await getRadiusStatus();
  const accounts = await db.query(
    `SELECT ra.*, c.customer_code, c.full_name as customer_name, c.status as customer_status
     FROM radius_accounts ra
     LEFT JOIN customers c ON c.id = ra.customer_id
     ORDER BY ra.updated_at DESC LIMIT 200`
  );
  res.json({ status, accounts });
});

router.put('/billing/radius', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const pairs: Array<[string, string]> = [
    ['radius_enabled', b.enabled ? '1' : '0'],
    ['radius_host', String(b.host || '127.0.0.1').trim()],
    ['radius_port', String(Number(b.authPort || 1812))],
    ['radius_acct_port', String(Number(b.acctPort || 1813))],
    ['radius_nas_identifier', String(b.nasIdentifier || 'khalifa-nas').trim()],
  ];
  for (const [k, v] of pairs) {
    await db.run(
      `UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = $2`,
      [v, k]
    );
  }
  await writeAuditLog(req, 'UPDATE_RADIUS_SETTINGS', 'settings', 'radius', `Update FreeRADIUS ${b.host}:${b.authPort}`);
  res.json({ ok: true });
});

router.post('/billing/radius/sync', requirePermission('isolir:execute'), async (req: AuthenticatedRequest, res) => {
  const result = await syncAllCustomersToRadius();
  await writeAuditLog(req, 'SYNC_RADIUS', 'radius', 'all', `Sinkronisasi ${result.synced} akun RADIUS`);
  res.json(result);
});

export default router;
