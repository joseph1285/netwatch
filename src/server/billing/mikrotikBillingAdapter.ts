import { db } from '../db/index.ts';
import { decryptSecret, isValidTargetHost } from '../crypto.ts';
import {
  RouterOsApiClient,
  connectRouterOsApiWithFallback,
  getServerOutboundPublicIp,
} from '../collectors/mikrotik.ts';

export interface RouterConfigRow {
  id: number;
  name: string;
  host: string;
  api_port: number;
  use_tls: number | boolean;
  router_type: string;
  normal_pppoe_profile: string;
  isolir_pppoe_profile: string;
  isolir_hotspot_profile: string;
  isolir_address_list: string;
  isolir_method: string;
  is_default: number | boolean;
  is_active: number | boolean;
  status: string;
  identity: string;
  ros_version: string;
  last_checked: string | null;
  last_error: string;
  username?: string;
  encrypted_password?: string;
}

export interface RouterLiveSession {
  username: string;
  service: 'pppoe' | 'hotspot';
  ipAddress: string;
  callerId: string;
  uptime: string;
  profile: string;
  rxBytes: number;
  txBytes: number;
  disabled: boolean;
}

export interface RouterTestResult {
  ok: boolean;
  identity: string;
  rosVersion: string;
  boardName: string;
  cpuLoad: number | null;
  activePppoeCount: number;
  activeHotspotCount: number;
  latencyMs: number;
  resolvedUseTls?: boolean;
  usedFallback?: boolean;
  serverOutboundIp?: string | null;
  error?: string;
}

export interface IsolationExecResult {
  ok: boolean;
  method: string;
  rolledBack: boolean;
  details: string;
}

async function getRouterWithCreds(routerId: number): Promise<RouterConfigRow | null> {
  return db.queryOne<RouterConfigRow>(
    `SELECT r.*, rc.username, rc.encrypted_password
     FROM routers r
     LEFT JOIN router_credentials rc ON rc.router_id = r.id
     WHERE r.id = $1`,
    [routerId]
  );
}

export async function getDefaultActiveRouter(): Promise<RouterConfigRow | null> {
  const def = await db.queryOne<RouterConfigRow>(
    `SELECT r.*, rc.username, rc.encrypted_password
     FROM routers r
     LEFT JOIN router_credentials rc ON rc.router_id = r.id
     WHERE r.is_active = 1
     ORDER BY r.is_default DESC, r.id ASC
     LIMIT 1`
  );
  return def;
}

async function connectRouterClient(cfg: {
  host: string;
  apiPort: number;
  useTls: boolean;
  username: string;
  password: string;
}): Promise<{ client: RouterOsApiClient; resolvedUseTls: boolean; usedFallback: boolean }> {
  if (!isValidTargetHost(cfg.host)) {
    throw new Error('Alamat IP / hostname router tidak valid.');
  }
  return connectRouterOsApiWithFallback({
    host: cfg.host,
    port: cfg.apiPort,
    useTls: cfg.useTls,
    username: cfg.username || 'admin',
    password: cfg.password || '',
    timeoutMs: 8000,
  });
}

export async function testMikrotikRouterConnection(params: {
  routerId?: number;
  host: string;
  apiPort: number;
  useTls: boolean;
  username: string;
  password?: string;
}): Promise<RouterTestResult> {
  const start = Date.now();
  let resolvedPassword = params.password || '';
  if (!resolvedPassword && params.routerId) {
    const existing = await getRouterWithCreds(params.routerId);
    if (existing?.encrypted_password) {
      resolvedPassword = decryptSecret(existing.encrypted_password);
    }
  }

  let client: RouterOsApiClient | null = null;
  try {
    const conn = await connectRouterClient({
      host: params.host.trim(),
      apiPort: params.apiPort || (params.useTls ? 8729 : 8728),
      useTls: Boolean(params.useTls),
      username: params.username || 'admin',
      password: resolvedPassword,
    });
    client = conn.client;

    const idRows = await client.command(['/system/identity/print']);
    const resRows = await client.command(['/system/resource/print']);
    const pppActive = await client.command(['/ppp/active/print']).catch(() => []);
    const hsActive = await client.command(['/ip/hotspot/active/print']).catch(() => []);

    const identity = idRows[0]?.name || params.host;
    const rosVersion = resRows[0]?.version || '';
    const boardName = resRows[0]?.['board-name'] || '';
    const cpuLoad = resRows[0]?.['cpu-load'] ? Number(resRows[0]['cpu-load']) : null;
    const latencyMs = Date.now() - start;

    if (params.routerId) {
      await db.run(
        `UPDATE routers SET status = 'ONLINE', identity = $1, ros_version = $2, use_tls = $3, last_checked = CURRENT_TIMESTAMP, last_error = '' WHERE id = $4`,
        [identity, rosVersion, conn.resolvedUseTls ? 1 : 0, params.routerId]
      );
    }

    return {
      ok: true,
      identity,
      rosVersion,
      boardName,
      cpuLoad,
      activePppoeCount: pppActive.length,
      activeHotspotCount: hsActive.length,
      latencyMs,
      resolvedUseTls: conn.resolvedUseTls,
      usedFallback: conn.usedFallback,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal terhubung ke MikroTik API';
    const serverOutboundIp = await getServerOutboundPublicIp().catch(() => null);
    if (params.routerId) {
      await db.run(
        `UPDATE routers SET status = 'OFFLINE', last_checked = CURRENT_TIMESTAMP, last_error = $1 WHERE id = $2`,
        [message.slice(0, 300), params.routerId]
      );
    }
    return {
      ok: false,
      identity: '',
      rosVersion: '',
      boardName: '',
      cpuLoad: null,
      activePppoeCount: 0,
      activeHotspotCount: 0,
      latencyMs: Date.now() - start,
      serverOutboundIp,
      error: message,
    };
  } finally {
    client?.close();
  }
}

export async function fetchRouterLiveSessions(routerId: number): Promise<{
  online: boolean;
  identity: string;
  rosVersion: string;
  pppoeActive: RouterLiveSession[];
  hotspotActive: RouterLiveSession[];
  pppoeSecretsCount: number;
  error?: string;
}> {
  const router = await getRouterWithCreds(routerId);
  if (!router) {
    return {
      online: false,
      identity: '',
      rosVersion: '',
      pppoeActive: [],
      hotspotActive: [],
      pppoeSecretsCount: 0,
      error: 'Router tidak ditemukan',
    };
  }

  const password = router.encrypted_password ? decryptSecret(router.encrypted_password) : '';
  let client: RouterOsApiClient | null = null;
  try {
    const conn = await connectRouterClient({
      host: router.host,
      apiPort: router.api_port || (router.use_tls ? 8729 : 8728),
      useTls: Boolean(router.use_tls),
      username: router.username || 'admin',
      password,
    });
    client = conn.client;

    const idRows = await client.command(['/system/identity/print']);
    const resRows = await client.command(['/system/resource/print']);
    const secrets = await client.command(['/ppp/secret/print']).catch(() => []);
    const activePpp = await client.command(['/ppp/active/print']).catch(() => []);
    const activeHs = await client.command(['/ip/hotspot/active/print']).catch(() => []);

    const profileMap = new Map<string, { profile: string; disabled: boolean }>();
    for (const s of secrets) {
      if (s.name) {
        profileMap.set(s.name, {
          profile: s.profile || 'default',
          disabled: s.disabled === 'true' || s.disabled === 'yes',
        });
      }
    }

    const pppoeActive: RouterLiveSession[] = activePpp.map((a) => {
      const meta = profileMap.get(a.name || '');
      return {
        username: a.name || '-',
        service: 'pppoe',
        ipAddress: a.address || '',
        callerId: a['caller-id'] || '',
        uptime: a.uptime || '',
        profile: meta?.profile || a.service || 'pppoe',
        rxBytes: Number(a['rx-byte'] || 0),
        txBytes: Number(a['tx-byte'] || 0),
        disabled: meta?.disabled || false,
      };
    });

    const hotspotActive: RouterLiveSession[] = activeHs.map((h) => ({
      username: h.user || '-',
      service: 'hotspot',
      ipAddress: h.address || '',
      callerId: h['mac-address'] || '',
      uptime: h.uptime || '',
      profile: h.server || 'hotspot',
      rxBytes: Number(h['bytes-in'] || 0),
      txBytes: Number(h['bytes-out'] || 0),
      disabled: false,
    }));

    const identity = idRows[0]?.name || router.name;
    const rosVersion = resRows[0]?.version || '';

    await db.run(
      `UPDATE routers SET status = 'ONLINE', identity = $1, ros_version = $2, last_checked = CURRENT_TIMESTAMP, last_error = '' WHERE id = $3`,
      [identity, rosVersion, router.id]
    );

    return {
      online: true,
      identity,
      rosVersion,
      pppoeActive,
      hotspotActive,
      pppoeSecretsCount: secrets.length,
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Gagal membaca sesi MikroTik';
    await db.run(
      `UPDATE routers SET status = 'OFFLINE', last_checked = CURRENT_TIMESTAMP, last_error = $1 WHERE id = $2`,
      [error.slice(0, 300), router.id]
    );
    return {
      online: false,
      identity: router.identity || router.name,
      rosVersion: router.ros_version || '',
      pppoeActive: [],
      hotspotActive: [],
      pppoeSecretsCount: 0,
      error,
    };
  } finally {
    client?.close();
  }
}

export async function syncPppoeUsersFromRouter(routerId: number, defaultPackageId: number | null): Promise<{
  synced: number;
  created: number;
  updatedOnline: number;
}> {
  const router = await getRouterWithCreds(routerId);
  if (!router) throw new Error('Router MikroTik tidak ditemukan');

  const password = router.encrypted_password ? decryptSecret(router.encrypted_password) : '';
  const { client } = await connectRouterClient({
    host: router.host,
    apiPort: router.api_port || (router.use_tls ? 8729 : 8728),
    useTls: Boolean(router.use_tls),
    username: router.username || 'admin',
    password,
  });

  try {
    const secrets = await client.command(['/ppp/secret/print']);
    const actives = await client.command(['/ppp/active/print']).catch(() => []);
    const activeMap = new Map<string, Record<string, string>>();
    for (const a of actives) {
      if (a.name) activeMap.set(a.name, a);
    }

    const packages = await db.query<{ id: number; mikrotik_profile: string }>('SELECT id, mikrotik_profile FROM packages');
    let synced = 0;
    let created = 0;
    let updatedOnline = 0;

    for (const sec of secrets) {
      const uname = (sec.name || '').trim();
      if (!uname) continue;
      synced++;
      const active = activeMap.get(uname);
      const isOnline = Boolean(active);
      if (isOnline) updatedOnline++;
      const isIsolirProfile = sec.profile === router.isolir_pppoe_profile || sec.disabled === 'true';

      const existingSvc = await db.queryOne<{ id: number; customer_id: number }>(
        'SELECT id, customer_id FROM customer_services WHERE pppoe_username = $1',
        [uname]
      );

      if (existingSvc) {
        await db.run(
          `UPDATE customer_services SET ip_address = COALESCE(NULLIF($1, ''), ip_address), mac_address = COALESCE(NULLIF($2, ''), mac_address), updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [active?.address || sec['remote-address'] || '', active?.['caller-id'] || sec['caller-id'] || '', existingSvc.id]
        );
        await db.run(
          `UPDATE customers SET connection_status = $1, mikrotik_id = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [isOnline ? 'online' : 'offline', sec['.id'] || '', existingSvc.customer_id]
        );
      } else {
        const matchedPkg = packages.find(
          (p) => p.mikrotik_profile.toLowerCase() === (sec.profile || '').toLowerCase()
        );
        const pkgId = matchedPkg?.id ?? defaultPackageId;
        const code = `KHL-${Date.now().toString().slice(-4)}-${Math.floor(100 + Math.random() * 899)}`;
        const custRes = await db.run(
          `INSERT INTO customers (customer_code, full_name, address, area, status, payment_status, connection_status, mikrotik_id, installation_date, due_day)
           VALUES ($1, $2, $3, 'MikroTik Sync', $4, 'paid', $5, $6, date('now'), 10)`,
          [
            code,
            sec.comment ? `${uname} (${sec.comment})` : uname,
            sec.comment || 'Sinkronisasi dari RouterOS',
            isIsolirProfile ? 'isolated' : 'active',
            isOnline ? 'online' : 'offline',
            sec['.id'] || '',
          ]
        );
        if (custRes.lastInsertId) {
          created++;
          await db.run(
            `INSERT INTO customer_services (customer_id, package_id, router_id, service_type, pppoe_username, ip_address, mac_address, is_active)
             VALUES ($1, $2, $3, 'pppoe', $4, $5, $6, 1)`,
            [
              custRes.lastInsertId,
              pkgId,
              router.id,
              uname,
              active?.address || sec['remote-address'] || '',
              active?.['caller-id'] || sec['caller-id'] || '',
            ]
          );
        }
      }
    }

    return { synced, created, updatedOnline };
  } finally {
    client.close();
  }
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw lastErr;
}

export async function executeMikrotikIsolation(params: {
  action: 'isolate' | 'unisolate';
  routerId: number;
  serviceType: 'pppoe' | 'hotspot' | 'static_ip';
  pppoeUsername: string;
  ipAddress: string;
  normalProfileOverride?: string;
  isolirProfileOverride?: string;
}): Promise<IsolationExecResult> {
  const router = await getRouterWithCreds(params.routerId);
  if (!router) {
    return {
      ok: false,
      method: 'pppoe_profile',
      rolledBack: false,
      details: 'Router MikroTik belum dikonfigurasi / tidak ditemukan.',
    };
  }

  const password = router.encrypted_password ? decryptSecret(router.encrypted_password) : '';
  const targetNormalProfile = params.normalProfileOverride || router.normal_pppoe_profile || 'default';
  const targetIsolirProfile = params.isolirProfileOverride || router.isolir_pppoe_profile || 'ISOLIR';

  try {
    return await withRetry(async () => {
      const { client } = await connectRouterClient({
        host: router.host,
        apiPort: router.api_port || (router.use_tls ? 8729 : 8728),
        useTls: Boolean(router.use_tls),
        username: router.username || 'admin',
        password,
      });

      let previousProfileSnapshot: string | null = null;
      let secretIdSnapshot: string | null = null;

      try {
        if (params.serviceType === 'pppoe') {
          if (!params.pppoeUsername) {
            throw new Error('Username PPPoE kosong pada data layanan pelanggan.');
          }
          const secrets = await client.command(['/ppp/secret/print', `?name=${params.pppoeUsername}`]);
          const sec = secrets[0];
          if (!sec || !sec['.id']) {
            throw new Error(`Secret PPPoE '${params.pppoeUsername}' tidak ditemukan di router ${router.name}.`);
          }
          secretIdSnapshot = sec['.id'];
          previousProfileSnapshot = sec.profile || 'default';

          const nextProfile = params.action === 'isolate' ? targetIsolirProfile : targetNormalProfile;
          await client.command(['/ppp/secret/set', `=.id=${secretIdSnapshot}`, `=profile=${nextProfile}`]);

          // Disconnect active session so RouterOS applies new profile immediately
          try {
            const active = await client.command(['/ppp/active/print', `?name=${params.pppoeUsername}`]);
            for (const act of active) {
              if (act['.id']) {
                await client.command(['/ppp/active/remove', `=.id=${act['.id']}`]);
              }
            }
          } catch (kickErr) {
            // Rollback profile change if session reset failed critically? Only rollback if set itself failed; active remove might be empty
            console.warn('[MikroTik Isolir] Warning resetting active PPPoE session:', kickErr);
          }

          return {
            ok: true,
            method: 'pppoe_profile',
            rolledBack: false,
            details: `Profil PPPoE '${params.pppoeUsername}' diubah dari '${previousProfileSnapshot}' ke '${nextProfile}' pada router ${router.name}.`,
          };
        }

        if (params.serviceType === 'hotspot') {
          if (!params.pppoeUsername) {
            throw new Error('Username Hotspot kosong.');
          }
          const users = await client.command(['/ip/hotspot/user/print', `?name=${params.pppoeUsername}`]);
          const usr = users[0];
          if (!usr || !usr['.id']) {
            throw new Error(`Hotspot user '${params.pppoeUsername}' tidak ditemukan di router ${router.name}.`);
          }
          secretIdSnapshot = usr['.id'];
          previousProfileSnapshot = usr.profile || 'default';

          if (params.action === 'isolate') {
            if (router.isolir_hotspot_profile) {
              await client.command(['/ip/hotspot/user/set', `=.id=${secretIdSnapshot}`, `=profile=${router.isolir_hotspot_profile}`]);
            } else {
              await client.command(['/ip/hotspot/user/set', `=.id=${secretIdSnapshot}`, '=disabled=yes']);
            }
            const activeHs = await client.command(['/ip/hotspot/active/print', `?user=${params.pppoeUsername}`]).catch(() => []);
            for (const act of activeHs) {
              if (act['.id']) await client.command(['/ip/hotspot/active/remove', `=.id=${act['.id']}`]).catch(() => {});
            }
            return {
              ok: true,
              method: 'hotspot_disable',
              rolledBack: false,
              details: `Hotspot '${params.pppoeUsername}' diisolir di router ${router.name}.`,
            };
          } else {
            await client.command([
              '/ip/hotspot/user/set',
              `=.id=${secretIdSnapshot}`,
              '=disabled=no',
              `=profile=${targetNormalProfile}`,
            ]);
            return {
              ok: true,
              method: 'hotspot_disable',
              rolledBack: false,
              details: `Hotspot '${params.pppoeUsername}' diaktifkan kembali di router ${router.name}.`,
            };
          }
        }

        // static_ip via firewall address-list
        if (!params.ipAddress) {
          throw new Error('IP Address statis pelanggan belum diisi.');
        }
        const listName = router.isolir_address_list || 'ISOLIR_PELANGGAN';
        if (params.action === 'isolate') {
          const existing = await client
            .command(['/ip/firewall/address-list/print', `?list=${listName}`, `?address=${params.ipAddress}`])
            .catch(() => []);
          if (existing.length === 0) {
            await client.command([
              '/ip/firewall/address-list/add',
              `=list=${listName}`,
              `=address=${params.ipAddress}`,
              `=comment=KHALIFA-ISOLIR:${params.pppoeUsername || params.ipAddress}`,
            ]);
          }
          return {
            ok: true,
            method: 'static_address_list',
            rolledBack: false,
            details: `IP ${params.ipAddress} ditambahkan ke address-list '${listName}' di router ${router.name}.`,
          };
        } else {
          const existing = await client
            .command(['/ip/firewall/address-list/print', `?list=${listName}`, `?address=${params.ipAddress}`])
            .catch(() => []);
          for (const entry of existing) {
            if (entry['.id']) {
              await client.command(['/ip/firewall/address-list/remove', `=.id=${entry['.id']}`]);
            }
          }
          return {
            ok: true,
            method: 'static_address_list',
            rolledBack: false,
            details: `IP ${params.ipAddress} dihapus dari address-list '${listName}' di router ${router.name}.`,
          };
        }
      } catch (innerErr) {
        // Attempt rollback if we already captured snapshot
        let rolledBack = false;
        if (secretIdSnapshot && previousProfileSnapshot && params.serviceType === 'pppoe') {
          try {
            await client.command(['/ppp/secret/set', `=.id=${secretIdSnapshot}`, `=profile=${previousProfileSnapshot}`]);
            rolledBack = true;
          } catch {
            rolledBack = false;
          }
        }
        throw Object.assign(innerErr instanceof Error ? innerErr : new Error(String(innerErr)), { rolledBack });
      } finally {
        client.close();
      }
    }, 2);
  } catch (err: unknown) {
    const rolledBack = Boolean((err as { rolledBack?: boolean })?.rolledBack);
    return {
      ok: false,
      method: params.serviceType === 'static_ip' ? 'static_address_list' : params.serviceType === 'hotspot' ? 'hotspot_disable' : 'pppoe_profile',
      rolledBack,
      details: err instanceof Error ? err.message : 'Eksekusi isolir MikroTik gagal',
    };
  }
}
