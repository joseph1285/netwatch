import { Router } from 'express';
import { db } from '../db/index.ts';
import { encryptSecret, isValidTargetHost } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  fetchRouterLiveSessions,
  fetchRouterPppoeProfiles,
  fetchRouterServiceUsernames,
  syncPppoeUsersFromRouter,
  syncRouterStaticIsolirFirewall,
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
        bypass_address_list, static_isolir_method, isolir_billing_hosts,
        isolir_method, is_default, is_active
      ) VALUES ($1, $2, $3, $4, 'mikrotik_ros7', $5, $6, $7, $8, $9, $10, $11, $12, $13, 1)`,
      [
        name,
        host,
        apiPort,
        b.use_tls ? 1 : 0,
        String(b.normal_pppoe_profile || 'default').trim(),
        String(b.isolir_pppoe_profile || 'ISOLIR').trim(),
        String(b.isolir_hotspot_profile || 'ISOLIR-HOTSPOT').trim(),
        String(b.isolir_address_list || 'ISOLIR-STATIC').trim(),
        String(b.bypass_address_list || 'BYPASS-ISOLIR').trim(),
        String(b.static_isolir_method || 'firewall_address_list').trim(),
        String(b.isolir_billing_hosts || '').trim(),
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
        isolir_address_list = $8, bypass_address_list = $9, static_isolir_method = $10,
        isolir_billing_hosts = $11, isolir_method = $12, is_default = $13, is_active = $14,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = $15`,
      [
        String(b.name || '').trim(),
        host,
        apiPort,
        b.use_tls ? 1 : 0,
        String(b.normal_pppoe_profile || 'default').trim(),
        String(b.isolir_pppoe_profile || 'ISOLIR').trim(),
        String(b.isolir_hotspot_profile || 'ISOLIR-HOTSPOT').trim(),
        String(b.isolir_address_list || 'ISOLIR-STATIC').trim(),
        String(b.bypass_address_list || 'BYPASS-ISOLIR').trim(),
        String(b.static_isolir_method || 'firewall_address_list').trim(),
        String(b.isolir_billing_hosts || '').trim(),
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

router.get('/billing/routers/:id/ppp-profiles', requirePermission('devices:read'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ ok: false, profiles: [], error: 'ID router tidak valid' });
      return;
    }
    const result = await fetchRouterPppoeProfiles(id);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      routerId: Number(req.params.id),
      routerName: '',
      host: '',
      identity: '',
      profiles: [],
      error: err instanceof Error ? err.message : 'Gagal mengambil daftar PPP profile dari MikroTik',
    });
  }
});

router.get('/billing/mikrotik/usernames', requirePermission('customers:read'), async (req, res) => {
  const rawServiceType = String(req.query.serviceType || 'pppoe').trim().toLowerCase();
  if (rawServiceType !== 'pppoe' && rawServiceType !== 'hotspot') {
    res.status(400).json({
      ok: false,
      routerId: 0,
      routerName: '',
      host: '',
      serviceType: 'pppoe',
      total: 0,
      items: [],
      error: 'Tipe layanan harus pppoe atau hotspot',
    });
    return;
  }

  const rawRouterId = String(req.query.routerId || '').trim();
  let routerId: number | null = null;
  if (rawRouterId && rawRouterId !== 'default' && rawRouterId !== '0') {
    const parsed = Number(rawRouterId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      res.status(400).json({
        ok: false,
        routerId: 0,
        routerName: '',
        host: '',
        serviceType: rawServiceType,
        total: 0,
        items: [],
        error: 'ID router tidak valid',
      });
      return;
    }
    routerId = parsed;
  }

  const search = String(req.query.search || '').trim().slice(0, 100);
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const limit = Math.min(500, Math.max(10, Number(req.query.limit || 200) || 200));

  try {
    const result = await fetchRouterServiceUsernames({
      routerId,
      serviceType: rawServiceType,
      search,
      forceRefresh,
      limit,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      routerId: routerId || 0,
      routerName: '',
      host: '',
      serviceType: rawServiceType,
      total: 0,
      items: [],
      error: err instanceof Error ? err.message : 'Gagal mengambil daftar username dari MikroTik',
    });
  }
});

router.post('/billing/routers/:id/sync-pppoe', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const result = await syncPppoeUsersFromRouter(id, req.auth?.username || 'admin');
    await writeAuditLog(
      req,
      'SYNC_MIKROTIK_PPPOE',
      'router',
      id,
      `Sinkronisasi teknis ${result.synced} PPPoE (${result.matchedCount} terhubung, ${result.unmatchedCount} belum terkait, ${result.updatedOnline} online)`
    );
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal sinkronisasi PPPoE dari MikroTik';
    res.status(502).json({ error: msg });
  }
});

router.get('/billing/routers/:id/pppoe-sync-state', requirePermission('customers:read'), async (req, res) => {
  const routerId = Number(req.params.id);
  const runs = await db.query(
    `SELECT * FROM mikrotik_sync_runs WHERE router_id = $1 ORDER BY id DESC LIMIT 15`,
    [routerId]
  );
  const items = await db.query(
    `SELECT m.*, c.full_name as customer_name, c.customer_code
     FROM mikrotik_pppoe_sync_items m
     LEFT JOIN customers c ON c.id = m.matched_customer_id AND c.is_deleted = 0
     WHERE m.router_id = $1
     ORDER BY CASE WHEN m.matched_customer_id IS NULL THEN 0 ELSE 1 END, m.pppoe_username ASC`,
    [routerId]
  );
  res.json({ runs, items });
});

router.post('/billing/routers/pppoe-sync-items/:itemId/link', requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const itemId = Number(req.params.itemId);
  const customerId = req.body?.customerId ? Number(req.body.customerId) : null;

  const item = await db.queryOne<{
    id: number;
    router_id: number;
    pppoe_username: string;
    secret_id: string;
    connection_status: string;
    ip_address: string;
    mac_address: string;
  }>('SELECT * FROM mikrotik_pppoe_sync_items WHERE id = $1', [itemId]);

  if (!item) {
    res.status(404).json({ error: 'Data PPPoE sinkronisasi tidak ditemukan' });
    return;
  }

  if (customerId === null) {
    await db.run(
      `UPDATE mikrotik_pppoe_sync_items SET matched_customer_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [itemId]
    );
    await writeAuditLog(req, 'UNLINK_PPPOE_SYNC', 'mikrotik_pppoe', item.pppoe_username, `Melepas kaitan PPPoE ${item.pppoe_username}`);
    res.json({ ok: true });
    return;
  }

  const cust = await db.queryOne<{ id: number; full_name: string }>(
    'SELECT id, full_name FROM customers WHERE id = $1 AND is_deleted = 0',
    [customerId]
  );
  if (!cust) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
    return;
  }

  await db.transaction(async () => {
    const svc = await db.queryOne<{ id: number }>(
      'SELECT id FROM customer_services WHERE customer_id = $1 AND is_active = 1 LIMIT 1',
      [customerId]
    );
    if (svc) {
      await db.run(
        `UPDATE customer_services
         SET router_id = $1,
             pppoe_username = $2,
             ip_address = COALESCE(NULLIF($3, ''), ip_address),
             mac_address = COALESCE(NULLIF($4, ''), mac_address),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $5`,
        [item.router_id, item.pppoe_username, item.ip_address, item.mac_address, svc.id]
      );
    } else {
      await db.run(
        `INSERT INTO customer_services (customer_id, router_id, service_type, pppoe_username, ip_address, mac_address, is_active)
         VALUES ($1, $2, 'pppoe', $3, $4, $5, 1)`,
        [customerId, item.router_id, item.pppoe_username, item.ip_address, item.mac_address]
      );
    }
    await db.run(
      `UPDATE customers
       SET connection_status = $1,
           mikrotik_id = COALESCE(NULLIF($2, ''), mikrotik_id),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [item.connection_status === 'online' ? 'online' : 'offline', item.secret_id, customerId]
    );
    await db.run(
      `UPDATE mikrotik_pppoe_sync_items SET matched_customer_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [customerId, itemId]
    );
  });

  await writeAuditLog(
    req,
    'LINK_PPPOE_CUSTOMER',
    'customer',
    customerId,
    `Mengaitkan PPPoE '${item.pppoe_username}' ke pelanggan ${cust.full_name}`
  );
  res.json({ ok: true });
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

router.put('/billing/isolir/profiles', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const routerId = Number(b.router_id || 0);
  const normalProfile = String(b.normal_pppoe_profile || 'default').trim();
  const isolirProfile = String(b.isolir_pppoe_profile || '').trim();
  const isolirAddressList = String(b.isolir_address_list || 'ISOLIR-STATIC').trim() || 'ISOLIR-STATIC';
  const bypassAddressList = String(b.bypass_address_list || 'BYPASS-ISOLIR').trim() || 'BYPASS-ISOLIR';
  const isolirBillingHosts = String(b.isolir_billing_hosts || '').trim();
  const staticIsolirMethod = String(b.static_isolir_method || 'firewall_address_list').trim() || 'firewall_address_list';

  if (!routerId || !Number.isInteger(routerId)) {
    res.status(400).json({ error: 'Router MikroTik wajib dipilih' });
    return;
  }
  if (!isolirProfile) {
    res.status(400).json({ error: 'Profil PPPoE Isolir wajib dipilih' });
    return;
  }

  const existing = await db.queryOne<{ id: number; name: string }>('SELECT id, name FROM routers WHERE id = $1', [routerId]);
  if (!existing) {
    res.status(404).json({ error: 'Router MikroTik tidak ditemukan' });
    return;
  }

  await db.run(
    `UPDATE routers
     SET normal_pppoe_profile = $1,
         isolir_pppoe_profile = $2,
         isolir_address_list = $3,
         bypass_address_list = $4,
         static_isolir_method = $5,
         isolir_billing_hosts = $6,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $7`,
    [
      normalProfile || 'default',
      isolirProfile,
      isolirAddressList,
      bypassAddressList,
      staticIsolirMethod,
      isolirBillingHosts,
      routerId,
    ]
  );

  await writeAuditLog(
    req,
    'UPDATE_ISOLIR_PROFILES',
    'router',
    routerId,
    `Pengaturan isolir router ${existing.name}: PPPoE(Normal='${normalProfile || 'default'}', Isolir='${isolirProfile}'), Static(List='${isolirAddressList}', Bypass='${bypassAddressList}')`
  );

  res.json({
    ok: true,
    router_id: routerId,
    normal_pppoe_profile: normalProfile || 'default',
    isolir_pppoe_profile: isolirProfile,
    isolir_address_list: isolirAddressList,
    bypass_address_list: bypassAddressList,
    static_isolir_method: staticIsolirMethod,
    isolir_billing_hosts: isolirBillingHosts,
  });
});

router.post('/billing/routers/:id/ensure-static-firewall', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ ok: false, error: 'ID router tidak valid' });
    return;
  }
  const result = await syncRouterStaticIsolirFirewall(id);
  if (result.ok && result.summary) {
    await writeAuditLog(
      req,
      'SYNC_STATIC_ISOLIR_FIREWALL',
      'router',
      id,
      `Terapkan rule firewall isolir IP Static (${result.summary.isolirList} / bypass ${result.summary.bypassList}, IPv4 verified: ${result.summary.ipv4RulesVerified}, IPv6: ${result.summary.ipv6Enabled ? `verified ${result.summary.ipv6RulesVerified}` : 'disabled'})`
    );
  }
  res.json(result);
});

router.get('/billing/isolir/logs', requirePermission('billing:read'), async (req, res) => {
  const limit = Math.min(200, Math.max(20, Number(req.query.limit || 100)));
  const rows = await db.query(
    `SELECT il.*,
            c.customer_code,
            c.full_name as customer_name,
            COALESCE(NULLIF(il.service_type, ''), cs.service_type, 'pppoe') as service_type,
            COALESCE(NULLIF(il.ip_address, ''), cs.ip_address, '') as ip_address,
            COALESCE(NULLIF(il.pppoe_username, ''), cs.pppoe_username, '') as pppoe_username,
            r.name as router_name
     FROM isolation_logs il
     JOIN customers c ON c.id = il.customer_id
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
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
