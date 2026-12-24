import net from 'node:net';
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
  bypass_address_list?: string;
  static_isolir_method?: string;
  isolir_billing_hosts?: string;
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

export interface MikroTikPppProfile {
  name: string;
  localAddress: string;
  remoteAddress: string;
  rateLimit: string;
  onlyOne: string;
}

export interface IsolationExecResult {
  ok: boolean;
  method: string;
  rolledBack: boolean;
  previousProfile: string;
  targetProfile: string;
  pppoeUsername: string;
  details: string;
}

export async function getRouterWithCreds(routerId: number): Promise<RouterConfigRow | null> {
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

export async function connectRouterClient(cfg: {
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

export async function fetchRouterPppoeProfiles(routerId: number): Promise<{
  ok: boolean;
  routerId: number;
  routerName: string;
  host: string;
  identity: string;
  profiles: MikroTikPppProfile[];
  error?: string;
}> {
  const router = await getRouterWithCreds(routerId);
  if (!router) {
    return {
      ok: false,
      routerId,
      routerName: '',
      host: '',
      identity: '',
      profiles: [],
      error: 'Router MikroTik tidak ditemukan',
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

    const idRows = await client.command(['/system/identity/print']).catch(() => []);
    const profileRows = await client.command(['/ppp/profile/print']);
    const identity = idRows[0]?.name || router.identity || router.name;

    const profiles: MikroTikPppProfile[] = profileRows
      .filter((p) => Boolean(p.name && p.name.trim()))
      .map((p) => ({
        name: p.name.trim(),
        localAddress: p['local-address'] || '',
        remoteAddress: p['remote-address'] || '',
        rateLimit: p['rate-limit'] || '',
        onlyOne: p['only-one'] || '',
      }));

    await db.run(
      `UPDATE routers SET status = 'ONLINE', identity = $1, last_checked = CURRENT_TIMESTAMP, last_error = '' WHERE id = $2`,
      [identity, router.id]
    );

    return {
      ok: true,
      routerId: router.id,
      routerName: router.name,
      host: router.host,
      identity,
      profiles,
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Gagal mengambil daftar PPP profile dari MikroTik';
    await db
      .run(`UPDATE routers SET status = 'OFFLINE', last_checked = CURRENT_TIMESTAMP, last_error = $1 WHERE id = $2`, [
        error.slice(0, 300),
        router.id,
      ])
      .catch(() => {});
    return {
      ok: false,
      routerId: router.id,
      routerName: router.name,
      host: router.host,
      identity: router.identity || router.name,
      profiles: [],
      error,
    };
  } finally {
    client?.close();
  }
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

export interface PppoeSyncRunResult {
  synced: number;
  matchedCount: number;
  unmatchedCount: number;
  updatedOnline: number;
  syncedAt: string;
  runId: number;
}

export async function syncPppoeUsersFromRouter(
  routerId: number,
  actor = 'system'
): Promise<PppoeSyncRunResult> {
  const router = await getRouterWithCreds(routerId);
  if (!router) throw new Error('Router MikroTik tidak ditemukan');

  const password = router.encrypted_password ? decryptSecret(router.encrypted_password) : '';
  const syncedAt = new Date().toISOString();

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

    const secrets = await client.command(['/ppp/secret/print']);
    const actives = await client.command(['/ppp/active/print']).catch(() => []);
    const activeMap = new Map<string, Record<string, string>>();
    for (const a of actives) {
      if (a.name) activeMap.set(a.name.trim().toLowerCase(), a);
    }

    // Load active customer services mapped by PPPoE username WITHOUT mutating administrative data
    const services = await db.query<{
      id: number;
      customer_id: number;
      pppoe_username: string;
    }>(
      `SELECT cs.id, cs.customer_id, cs.pppoe_username
       FROM customer_services cs
       JOIN customers c ON c.id = cs.customer_id
       WHERE cs.is_active = 1 AND c.is_deleted = 0 AND cs.pppoe_username != ''`
    );

    const svcByExact = new Map<string, { id: number; customer_id: number }>();
    const svcByLower = new Map<string, { id: number; customer_id: number }>();
    for (const s of services) {
      const uname = s.pppoe_username.trim();
      if (!uname) continue;
      svcByExact.set(uname, { id: s.id, customer_id: s.customer_id });
      const lower = uname.toLowerCase();
      if (!svcByLower.has(lower)) {
        svcByLower.set(lower, { id: s.id, customer_id: s.customer_id });
      }
    }

    const runIns = await db.run(
      `INSERT INTO mikrotik_sync_runs (router_id, status, total_secrets, matched_count, unmatched_count, online_count, error_message, synced_by)
       VALUES ($1, 'success', 0, 0, 0, 0, '', $2)`,
      [routerId, actor]
    );
    const runId = runIns.lastInsertId;

    let synced = 0;
    let matchedCount = 0;
    let unmatchedCount = 0;
    let updatedOnline = 0;

    for (const sec of secrets) {
      const uname = (sec.name || '').trim();
      if (!uname) continue;
      synced++;

      const active = activeMap.get(uname.toLowerCase());
      const isOnline = Boolean(active);
      if (isOnline) updatedOnline++;

      const ipAddr = (active?.address || sec['remote-address'] || '').trim();
      const macAddr = (active?.['caller-id'] || sec['caller-id'] || '').trim();
      const uptime = (active?.uptime || '').trim();
      const profile = (sec.profile || active?.service || 'default').trim();
      const comment = (sec.comment || '').trim();
      const disabled = sec.disabled === 'true' || sec.disabled === 'yes' ? 1 : 0;
      const secretId = (sec['.id'] || '').trim();

      const matchedSvc = svcByExact.get(uname) || svcByLower.get(uname.toLowerCase()) || null;
      const matchedCustId = matchedSvc?.customer_id ?? null;

      if (matchedSvc) {
        matchedCount++;
        // ONLY update technical PPPoE telemetry; NEVER alter customer name, phone, address, package, or bank account
        await db.run(
          `UPDATE customer_services
           SET ip_address = COALESCE(NULLIF($1, ''), ip_address),
               mac_address = COALESCE(NULLIF($2, ''), mac_address),
               last_online_at = CASE WHEN $3 = 1 THEN $4 ELSE last_online_at END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $5`,
          [ipAddr, macAddr, isOnline ? 1 : 0, syncedAt, matchedSvc.id]
        );
        await db.run(
          `UPDATE customers
           SET connection_status = $1,
               mikrotik_id = COALESCE(NULLIF($2, ''), mikrotik_id),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [isOnline ? 'online' : 'offline', secretId, matchedSvc.customer_id]
        );
      } else {
        unmatchedCount++;
      }

      // Stage / upsert technical sync record for admin inspection & manual customer linking
      const existingItem = await db.queryOne<{ id: number }>(
        'SELECT id FROM mikrotik_pppoe_sync_items WHERE router_id = $1 AND pppoe_username = $2',
        [routerId, uname]
      );
      if (existingItem) {
        await db.run(
          `UPDATE mikrotik_pppoe_sync_items SET
             sync_run_id = $1, secret_id = $2, connection_status = $3, ip_address = $4,
             mac_address = $5, uptime = $6, service_profile = $7, router_comment = $8,
             disabled = $9, matched_customer_id = $10,
             last_seen_at = CASE WHEN $3 = 'online' THEN $11 ELSE last_seen_at END,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $12`,
          [
            runId,
            secretId,
            isOnline ? 'online' : 'offline',
            ipAddr,
            macAddr,
            uptime,
            profile,
            comment,
            disabled,
            matchedCustId,
            syncedAt,
            existingItem.id,
          ]
        );
      } else {
        await db.run(
          `INSERT INTO mikrotik_pppoe_sync_items (
             router_id, sync_run_id, pppoe_username, secret_id, connection_status,
             ip_address, mac_address, uptime, service_profile, router_comment,
             disabled, matched_customer_id, last_seen_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            routerId,
            runId,
            uname,
            secretId,
            isOnline ? 'online' : 'offline',
            ipAddr,
            macAddr,
            uptime,
            profile,
            comment,
            disabled,
            matchedCustId,
            isOnline ? syncedAt : null,
          ]
        );
      }
    }

    await db.run(
      `UPDATE mikrotik_sync_runs
       SET total_secrets = $1, matched_count = $2, unmatched_count = $3, online_count = $4,
           status = $5
       WHERE id = $6`,
      [synced, matchedCount, unmatchedCount, updatedOnline, unmatchedCount > 0 ? 'partial' : 'success', runId]
    );

    await db.run(
      `UPDATE routers SET status = 'ONLINE', last_checked = CURRENT_TIMESTAMP, last_error = '' WHERE id = $1`,
      [routerId]
    );

    return { synced, matchedCount, unmatchedCount, updatedOnline, syncedAt, runId };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Gagal sinkronisasi PPPoE dari MikroTik';
    await db
      .run(
        `INSERT INTO mikrotik_sync_runs (router_id, status, error_message, synced_by)
         VALUES ($1, 'failed', $2, $3)`,
        [routerId, errMsg.slice(0, 400), actor]
      )
      .catch(() => {});
    await db
      .run(`UPDATE routers SET status = 'OFFLINE', last_checked = CURRENT_TIMESTAMP, last_error = $1 WHERE id = $2`, [
        errMsg.slice(0, 300),
        routerId,
      ])
      .catch(() => {});
    throw err;
  } finally {
    client?.close();
  }
}

export async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if ((err as { nonRetryable?: boolean })?.nonRetryable) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw lastErr;
}

const MANAGED_FIREWALL_PREFIX = 'NETWATCH-AUTO-ISOLIR:';
const BILLING_ALLOW_LIST_NAME = 'NETWATCH-BILLING-ALLOW';

export function normalizeAndValidateStaticIp(rawIp: string): {
  valid: boolean;
  ip: string;
  family: 'ipv4' | 'ipv6';
  error?: string;
} {
  const trimmed = String(rawIp || '').trim();
  if (!trimmed) {
    return { valid: false, ip: '', family: 'ipv4', error: 'IP Address statis pelanggan belum diisi.' };
  }

  let ipPart = trimmed;
  if (trimmed.includes('/')) {
    const [addr, prefixStr, extra] = trimmed.split('/');
    if (extra !== undefined) {
      return { valid: false, ip: '', family: 'ipv4', error: `Format IP Static '${trimmed}' tidak valid.` };
    }
    const ver = net.isIP(addr);
    const prefix = Number(prefixStr);
    if (ver === 4 && prefix === 32) {
      ipPart = addr;
    } else if (ver === 6 && prefix === 128) {
      ipPart = addr;
    } else {
      return {
        valid: false,
        ip: '',
        family: ver === 6 ? 'ipv6' : 'ipv4',
        error: `IP Static '${trimmed}' harus berupa IP host tunggal (tanpa subnet lebar seperti /24 agar tidak mengisolir pelanggan lain).`,
      };
    }
  }

  const familyNum = net.isIP(ipPart);
  if (familyNum === 0) {
    return { valid: false, ip: '', family: 'ipv4', error: `Format IP Static '${trimmed}' tidak valid.` };
  }

  if (familyNum === 4) {
    const octets = ipPart.split('.').map(Number);
    if (
      ipPart === '0.0.0.0' ||
      ipPart === '255.255.255.255' ||
      octets[0] === 127 ||
      (octets[0] >= 224 && octets[0] <= 239)
    ) {
      return {
        valid: false,
        ip: '',
        family: 'ipv4',
        error: `IP '${ipPart}' adalah IP loopback/broadcast/multicast dan tidak dapat diisolir.`,
      };
    }
    return { valid: true, ip: ipPart, family: 'ipv4' };
  }

  const lower = ipPart.toLowerCase();
  if (lower === '::' || lower === '::1' || lower.startsWith('ff')) {
    return {
      valid: false,
      ip: '',
      family: 'ipv6',
      error: `IP IPv6 '${ipPart}' adalah IP loopback/multicast/unspecified dan tidak dapat diisolir.`,
    };
  }
  return { valid: true, ip: ipPart, family: 'ipv6' };
}

function parseBillingAllowHosts(raw: string): Array<{ entry: string; family: 'ipv4' | 'ipv6' }> {
  const tokens = String(raw || '')
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const out: Array<{ entry: string; family: 'ipv4' | 'ipv6' }> = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (seen.has(token)) continue;
    if (token.includes('/')) {
      const [addr, pfxStr, extra] = token.split('/');
      if (extra !== undefined) continue;
      const ver = net.isIP(addr);
      const pfx = Number(pfxStr);
      if (!Number.isInteger(pfx)) continue;
      if (ver === 4 && pfx >= 8 && pfx <= 32) {
        seen.add(token);
        out.push({ entry: token, family: 'ipv4' });
      } else if (ver === 6 && pfx >= 32 && pfx <= 128) {
        seen.add(token);
        out.push({ entry: token, family: 'ipv6' });
      }
    } else {
      const ver = net.isIP(token);
      if (ver === 4 || ver === 6) {
        seen.add(token);
        out.push({ entry: token, family: ver === 6 ? 'ipv6' : 'ipv4' });
      }
    }
  }
  return out;
}

interface FirewallSyncSummary {
  isolirList: string;
  bypassList: string;
  ipv4RulesCreated: number;
  ipv4RulesVerified: number;
  ipv6Enabled: boolean;
  ipv6RulesVerified: number;
  ipv6ActiveAddresses: number;
  billingHostsSynced: number;
}

async function syncAddressListSet(
  client: RouterOsApiClient,
  basePath: '/ip/firewall/address-list' | '/ipv6/firewall/address-list',
  listName: string,
  desiredEntries: string[],
  commentTag: string
): Promise<void> {
  const existing = await client.command([`${basePath}/print`, `?list=${listName}`]).catch(() => []);
  const managed = existing.filter((e) => (e.comment || '').startsWith(MANAGED_FIREWALL_PREFIX));
  const desiredSet = new Set(desiredEntries);

  for (const row of managed) {
    const addr = (row.address || '').trim();
    if (!desiredSet.has(addr) && row['.id']) {
      await client.command([`${basePath}/remove`, `=.id=${row['.id']}`]).catch(() => {});
    }
  }

  const currentAddrs = new Set(existing.map((e) => (e.address || '').trim()));
  for (const entry of desiredEntries) {
    if (!currentAddrs.has(entry)) {
      await client.command([
        `${basePath}/add`,
        `=list=${listName}`,
        `=address=${entry}`,
        `=comment=${commentTag}`,
      ]);
    }
  }
}

async function ensureFilterRulesForFamily(
  client: RouterOsApiClient,
  family: 'ipv4' | 'ipv6',
  isolirList: string,
  bypassList: string,
  hasBillingAllowEntries: boolean
): Promise<{ created: number; verified: number }> {
  const filterPath = family === 'ipv6' ? '/ipv6/firewall/filter' : '/ip/firewall/filter';
  const tagPrefix = family === 'ipv6' ? `${MANAGED_FIREWALL_PREFIX}V6-` : MANAGED_FIREWALL_PREFIX;

  const desiredSpecs: Array<{
    comment: string;
    attrs: Record<string, string>;
  }> = [
    {
      comment: `${tagPrefix}BYPASS`,
      attrs: {
        chain: 'forward',
        'src-address-list': bypassList,
        action: 'accept',
      },
    },
    {
      comment: `${tagPrefix}DNS-UDP`,
      attrs: {
        chain: 'forward',
        'src-address-list': isolirList,
        protocol: 'udp',
        'dst-port': '53',
        action: 'accept',
      },
    },
    {
      comment: `${tagPrefix}DNS-TCP`,
      attrs: {
        chain: 'forward',
        'src-address-list': isolirList,
        protocol: 'tcp',
        'dst-port': '53',
        action: 'accept',
      },
    },
  ];

  if (hasBillingAllowEntries) {
    desiredSpecs.push({
      comment: `${tagPrefix}BILLING-ALLOW`,
      attrs: {
        chain: 'forward',
        'src-address-list': isolirList,
        'dst-address-list': BILLING_ALLOW_LIST_NAME,
        action: 'accept',
      },
    });
  }

  desiredSpecs.push({
    comment: `${tagPrefix}DROP-FORWARD`,
    attrs: {
      chain: 'forward',
      'src-address-list': isolirList,
      action: 'drop',
    },
  });

  const existingAll = await client.command([`${filterPath}/print`]);
  const desiredComments = new Set(desiredSpecs.map((d) => d.comment));
  const managedRows = existingAll.filter((r) => (r.comment || '').startsWith(tagPrefix));
  const adminForwardRows = existingAll.filter(
    (r) => !(r.comment || '').startsWith(MANAGED_FIREWALL_PREFIX) && (r.chain || '') === 'forward'
  );
  const firstAdminForwardId = adminForwardRows[0]?.['.id'] || '';

  // Remove stale or duplicate app-managed rules ONLY (never touch administrator rules!)
  const seenComment = new Set<string>();
  for (const row of managedRows) {
    const c = row.comment || '';
    if (!row['.id']) continue;
    if (!desiredComments.has(c) || seenComment.has(c)) {
      await client.command([`${filterPath}/remove`, `=.id=${row['.id']}`]);
      continue;
    }
    seenComment.add(c);
  }

  const afterClean = await client.command([`${filterPath}/print`]);
  const byComment = new Map<string, Record<string, string>>();
  for (const r of afterClean) {
    if ((r.comment || '').startsWith(tagPrefix)) {
      byComment.set(r.comment, r);
    }
  }

  let created = 0;
  for (const spec of desiredSpecs) {
    const cur = byComment.get(spec.comment);
    if (!cur) {
      const cmdWords = [
        `${filterPath}/add`,
        ...Object.entries(spec.attrs).map(([k, v]) => `=${k}=${v}`),
        `=comment=${spec.comment}`,
        '=disabled=no',
      ];
      if (firstAdminForwardId) {
        cmdWords.push(`=place-before=${firstAdminForwardId}`);
      }
      await client.command(cmdWords);
      created++;
    } else if (cur['.id']) {
      // Keep list names and enabled state synchronized if admin updated Address List names in settings
      const needsUpdate =
        cur.disabled === 'true' ||
        cur.disabled === 'yes' ||
        Object.entries(spec.attrs).some(([k, v]) => (cur[k] || '') !== v);
      if (needsUpdate) {
        await client.command([
          `${filterPath}/set`,
          `=.id=${cur['.id']}`,
          ...Object.entries(spec.attrs).map(([k, v]) => `=${k}=${v}`),
          '=disabled=no',
        ]);
      }
    }
  }

  const finalRows = await client.command([`${filterPath}/print`]);
  const verified = finalRows.filter(
    (r) => desiredComments.has(r.comment || '') && r.disabled !== 'true' && r.disabled !== 'yes'
  ).length;

  return { created, verified };
}

async function ensureStaticIsolirFirewallRules(
  client: RouterOsApiClient,
  router: RouterConfigRow
): Promise<FirewallSyncSummary> {
  const isolirList = (router.isolir_address_list || 'ISOLIR-STATIC').trim() || 'ISOLIR-STATIC';
  const bypassList = (router.bypass_address_list || 'BYPASS-ISOLIR').trim() || 'BYPASS-ISOLIR';
  const billingHosts = parseBillingAllowHosts(router.isolir_billing_hosts || '');
  const v4Hosts = billingHosts.filter((h) => h.family === 'ipv4').map((h) => h.entry);
  const v6Hosts = billingHosts.filter((h) => h.family === 'ipv6').map((h) => h.entry);

  await syncAddressListSet(
    client,
    '/ip/firewall/address-list',
    BILLING_ALLOW_LIST_NAME,
    v4Hosts,
    `${MANAGED_FIREWALL_PREFIX}BILLING-HOST`
  );

  const v4Res = await ensureFilterRulesForFamily(client, 'ipv4', isolirList, bypassList, v4Hosts.length > 0);

  let ipv6Enabled = false;
  let ipv6RulesVerified = 0;
  let ipv6ActiveAddresses = 0;
  try {
    const v6Addrs = await client.command(['/ipv6/address/print']);
    ipv6Enabled = true;
    ipv6ActiveAddresses = v6Addrs.filter((a) => a.disabled !== 'true' && a.disabled !== 'yes').length;
    await syncAddressListSet(
      client,
      '/ipv6/firewall/address-list',
      BILLING_ALLOW_LIST_NAME,
      v6Hosts,
      `${MANAGED_FIREWALL_PREFIX}BILLING-HOST`
    );
    const v6Res = await ensureFilterRulesForFamily(client, 'ipv6', isolirList, bypassList, v6Hosts.length > 0);
    ipv6RulesVerified = v6Res.verified;
  } catch {
    // RouterOS has IPv6 package disabled or unavailable — IPv6 bypass is not possible
    ipv6Enabled = false;
  }

  return {
    isolirList,
    bypassList,
    ipv4RulesCreated: v4Res.created,
    ipv4RulesVerified: v4Res.verified,
    ipv6Enabled,
    ipv6RulesVerified,
    ipv6ActiveAddresses,
    billingHostsSynced: billingHosts.length,
  };
}

async function clearActiveConnectionsForIp(
  client: RouterOsApiClient,
  ip: string,
  family: 'ipv4' | 'ipv6'
): Promise<number> {
  const connPath = family === 'ipv6' ? '/ipv6/firewall/connection' : '/ip/firewall/connection';
  const matchesIp = (val: string | undefined): boolean => {
    const v = (val || '').trim();
    if (!v) return false;
    if (family === 'ipv6') {
      return v === ip || v.startsWith(`[${ip}]:`) || v.startsWith(`${ip}:`);
    }
    return v === ip || v.startsWith(`${ip}:`);
  };

  let removed = 0;
  try {
    const conns = await client.command([`${connPath}/print`]);
    for (const c of conns) {
      if (c['.id'] && (matchesIp(c['src-address']) || matchesIp(c['dst-address']))) {
        await client.command([`${connPath}/remove`, `=.id=${c['.id']}`]).catch(() => {});
        removed++;
      }
    }
  } catch (err) {
    console.warn('[MikroTik Static Isolir] Warning clearing active connections:', err);
  }
  return removed;
}

export async function syncRouterStaticIsolirFirewall(routerId: number): Promise<{
  ok: boolean;
  routerId: number;
  routerName: string;
  summary?: FirewallSyncSummary;
  error?: string;
}> {
  const router = await getRouterWithCreds(routerId);
  if (!router) {
    return { ok: false, routerId, routerName: '', error: 'Router MikroTik tidak ditemukan' };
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
    const summary = await ensureStaticIsolirFirewallRules(client, router);
    return { ok: true, routerId: router.id, routerName: router.name, summary };
  } catch (err) {
    return {
      ok: false,
      routerId: router.id,
      routerName: router.name,
      error: err instanceof Error ? err.message : 'Gagal menerapkan rule firewall IP Static di MikroTik',
    };
  } finally {
    client?.close();
  }
}

export async function executeMikrotikIsolation(params: {
  action: 'isolate' | 'unisolate';
  routerId: number;
  serviceType: 'pppoe' | 'hotspot' | 'static_ip';
  pppoeUsername: string;
  ipAddress: string;
  customerId?: number;
  normalProfileOverride?: string;
  isolirProfileOverride?: string;
}): Promise<IsolationExecResult> {
  const router = await getRouterWithCreds(params.routerId);
  if (!router) {
    return {
      ok: false,
      method: 'pppoe_profile',
      rolledBack: false,
      previousProfile: '',
      targetProfile: '',
      pppoeUsername: params.pppoeUsername || '',
      details: 'Router MikroTik belum dikonfigurasi / tidak ditemukan.',
    };
  }

  const password = router.encrypted_password ? decryptSecret(router.encrypted_password) : '';
  const targetNormalProfile = (params.normalProfileOverride || router.normal_pppoe_profile || 'default').trim();
  const targetIsolirProfile = (params.isolirProfileOverride || router.isolir_pppoe_profile || '').trim();
  const desiredProfile = params.serviceType === 'pppoe'
    ? (params.action === 'isolate' ? targetIsolirProfile : targetNormalProfile)
    : '';

  let capturedPrevProfile = '';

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
      let hasMutatedSecret = false;

      try {
        if (params.serviceType === 'pppoe') {
          if (!params.pppoeUsername?.trim()) {
            throw Object.assign(new Error('Username PPPoE kosong pada data layanan pelanggan.'), { nonRetryable: true });
          }
          const username = params.pppoeUsername.trim();
          const nextProfile = params.action === 'isolate' ? targetIsolirProfile : targetNormalProfile;
          if (!nextProfile) {
            throw Object.assign(
              new Error(
                params.action === 'isolate'
                  ? `Profil PPPoE isolir belum dikonfigurasi untuk router ${router.name}. Pilih profil isolir di menu Pengaturan Isolir.`
                  : `Profil PPPoE normal tujuan belum dikonfigurasi untuk router ${router.name}.`
              ),
              { nonRetryable: true }
            );
          }

          // Validate target profile exists on MikroTik router BEFORE changing any PPPoE secret
          const routerProfiles = await client.command(['/ppp/profile/print']);
          const availableNames = routerProfiles
            .map((p) => (p.name || '').trim())
            .filter(Boolean);
          if (availableNames.length > 0 && !availableNames.includes(nextProfile)) {
            throw Object.assign(
              new Error(
                `Profil PPPoE '${nextProfile}' tidak ditemukan di MikroTik ${router.name}. Profil tersedia: ${availableNames.join(', ')}. Perbarui pilihan di Pengaturan Isolir.`
              ),
              { nonRetryable: true }
            );
          }

          const secrets = await client.command(['/ppp/secret/print', `?name=${username}`]);
          const sec = secrets[0];
          if (!sec || !sec['.id']) {
            throw Object.assign(
              new Error(`Secret PPPoE '${username}' tidak ditemukan di router ${router.name}.`),
              { nonRetryable: true }
            );
          }
          secretIdSnapshot = sec['.id'];
          previousProfileSnapshot = (sec.profile || 'default').trim() || 'default';
          capturedPrevProfile = previousProfileSnapshot;

          hasMutatedSecret = true;
          await client.command(['/ppp/secret/set', `=.id=${secretIdSnapshot}`, `=profile=${nextProfile}`]);

          // Verify secret profile on MikroTik actually matches target
          const verifiedSecrets = await client.command(['/ppp/secret/print', `?name=${username}`]);
          const verifiedProfile = (verifiedSecrets[0]?.profile || '').trim();
          if (verifiedProfile !== nextProfile) {
            throw new Error(
              `Verifikasi profil PPPoE gagal di MikroTik ${router.name}: diharapkan '${nextProfile}', terbaca '${verifiedProfile || '-'}'.`
            );
          }

          // Disconnect active PPPoE session so RouterOS disconnects client and applies the new profile immediately on reconnect
          let kickedCount = 0;
          try {
            const active = await client.command(['/ppp/active/print', `?name=${username}`]);
            for (const act of active) {
              if (act['.id']) {
                await client.command(['/ppp/active/remove', `=.id=${act['.id']}`]);
                kickedCount++;
              }
            }
          } catch (kickErr) {
            console.warn('[MikroTik Isolir] Warning resetting active PPPoE session:', kickErr);
          }

          const reconnectNote =
            kickedCount > 0
              ? ` Sesi aktif diputus (${kickedCount}) agar router menerapkan profil '${nextProfile}' saat tersambung kembali.`
              : ' Tidak ada sesi PPPoE aktif saat ini; koneksi berikutnya akan langsung menggunakan profil baru.';

          return {
            ok: true,
            method: 'pppoe_profile',
            rolledBack: false,
            previousProfile: previousProfileSnapshot,
            targetProfile: nextProfile,
            pppoeUsername: username,
            details: `Profil PPPoE '${username}' berhasil diubah dari '${previousProfileSnapshot}' ke '${nextProfile}' pada router ${router.name}.${reconnectNote}`,
          };
        }

        if (params.serviceType === 'hotspot') {
          if (!params.pppoeUsername) {
            throw Object.assign(new Error('Username Hotspot kosong.'), { nonRetryable: true });
          }
          const users = await client.command(['/ip/hotspot/user/print', `?name=${params.pppoeUsername}`]);
          const usr = users[0];
          if (!usr || !usr['.id']) {
            throw Object.assign(new Error(`Hotspot user '${params.pppoeUsername}' tidak ditemukan di router ${router.name}.`), {
              nonRetryable: true,
            });
          }
          secretIdSnapshot = usr['.id'];
          previousProfileSnapshot = usr.profile || 'default';
          capturedPrevProfile = previousProfileSnapshot;

          if (params.action === 'isolate') {
            hasMutatedSecret = true;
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
              previousProfile: previousProfileSnapshot,
              targetProfile: router.isolir_hotspot_profile || 'disabled',
              pppoeUsername: params.pppoeUsername,
              details: `Hotspot '${params.pppoeUsername}' diisolir di router ${router.name}.`,
            };
          } else {
            hasMutatedSecret = true;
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
              previousProfile: previousProfileSnapshot,
              targetProfile: targetNormalProfile,
              pppoeUsername: params.pppoeUsername,
              details: `Hotspot '${params.pppoeUsername}' diaktifkan kembali di router ${router.name}.`,
            };
          }
        }

        // static_ip via MikroTik Firewall Address List (IPv4 & IPv6)
        const ipCheck = normalizeAndValidateStaticIp(params.ipAddress);
        if (!ipCheck.valid) {
          throw Object.assign(new Error(ipCheck.error || 'IP Address statis pelanggan tidak valid.'), {
            nonRetryable: true,
          });
        }
        const cleanIp = ipCheck.ip;
        const listName = (router.isolir_address_list || 'ISOLIR-STATIC').trim() || 'ISOLIR-STATIC';
        const addrListPath = ipCheck.family === 'ipv6' ? '/ipv6/firewall/address-list' : '/ip/firewall/address-list';
        const addedAddressIds: string[] = [];

        if (params.action === 'isolate') {
          let fwSummary: FirewallSyncSummary | null = null;
          try {
            fwSummary = await ensureStaticIsolirFirewallRules(client, router);
          } catch (fwErr) {
            throw new Error(
              `Gagal memastikan rule firewall isolir di router ${router.name}: ${
                fwErr instanceof Error ? fwErr.message : String(fwErr)
              }`
            );
          }

          if (ipCheck.family === 'ipv6' && !fwSummary.ipv6Enabled) {
            throw Object.assign(
              new Error(`Router ${router.name} tidak mengaktifkan paket IPv6 untuk mengisolir IP '${cleanIp}'.`),
              { nonRetryable: true }
            );
          }

          const matchesListEntry = (e: Record<string, string>) => {
            const eList = (e.list || '').trim();
            const eAddr = (e.address || '').trim();
            const addrNorm = eAddr.endsWith('/32') ? eAddr.slice(0, -3) : eAddr.endsWith('/128') ? eAddr.slice(0, -4) : eAddr;
            return eList === listName && addrNorm === cleanIp;
          };

          const existingRaw = await client
            .command([`${addrListPath}/print`, `?list=${listName}`, `?address=${cleanIp}`])
            .catch(() => []);
          const existing = existingRaw.filter(matchesListEntry);

          if (existing.length === 0) {
            await client.command([
              `${addrListPath}/add`,
              `=list=${listName}`,
              `=address=${cleanIp}`,
              `=comment=NETWATCH-ISOLIR-STATIC:cust=${params.customerId || 0}:ip=${cleanIp}`,
            ]);
          } else {
            // Idempotent & anti-duplicate: enable first entry and remove any extra duplicates for same list + IP
            const first = existing[0];
            if (first['.id'] && (first.disabled === 'true' || first.disabled === 'yes')) {
              await client.command([`${addrListPath}/set`, `=.id=${first['.id']}`, '=disabled=no']);
            }
            for (const dup of existing.slice(1)) {
              if (dup['.id']) {
                await client.command([`${addrListPath}/remove`, `=.id=${dup['.id']}`]).catch(() => {});
              }
            }
          }

          // Verify entry is present & enabled on MikroTik
          const verifiedRaw = await client.command([
            `${addrListPath}/print`,
            `?list=${listName}`,
            `?address=${cleanIp}`,
          ]);
          const verifiedEntries = verifiedRaw.filter(matchesListEntry);
          const activeVerified = verifiedEntries.filter((e) => e.disabled !== 'true' && e.disabled !== 'yes');
          if (activeVerified.length === 0) {
            for (const entry of verifiedEntries) {
              if (entry['.id']) addedAddressIds.push(entry['.id']);
            }
            if (addedAddressIds.length > 0 && existing.length === 0) {
              for (const aid of addedAddressIds) {
                await client.command([`${addrListPath}/remove`, `=.id=${aid}`]).catch(() => {});
              }
            }
            throw new Error(
              `Verifikasi gagal: IP '${cleanIp}' tidak ditemukan aktif pada Address List '${listName}' di router ${router.name}.`
            );
          }

          // Terminate active tracked connections so isolated customer cannot bypass via existing sessions
          const droppedConns = await clearActiveConnectionsForIp(client, cleanIp, ipCheck.family);
          const ipv6Note =
            ipCheck.family === 'ipv4'
              ? fwSummary.ipv6Enabled
                ? ` IPv6 dievaluasi aktif (${fwSummary.ipv6RulesVerified} rule IPv6 siap, ${fwSummary.ipv6ActiveAddresses} prefix/alamat IPv6 router).`
                : ' IPv6 router nonaktif (tidak ada celah IPv6).'
              : ' Address List IPv6 aktif.';

          return {
            ok: true,
            method: 'firewall_address_list',
            rolledBack: false,
            previousProfile: 'active',
            targetProfile: listName,
            pppoeUsername: params.pppoeUsername || cleanIp,
            details: `IP Static ${cleanIp} (${ipCheck.family.toUpperCase()}) ditambahkan & terverifikasi di Address List '${listName}' (bypass: '${fwSummary.bypassList}', rule firewall terverifikasi: ${fwSummary.ipv4RulesVerified}) pada router ${router.name}. Koneksi aktif diputus: ${droppedConns}.${ipv6Note}`,
          };
        } else {
          const matchesListEntry = (e: Record<string, string>) => {
            const eList = (e.list || '').trim();
            const eAddr = (e.address || '').trim();
            const addrNorm = eAddr.endsWith('/32') ? eAddr.slice(0, -3) : eAddr.endsWith('/128') ? eAddr.slice(0, -4) : eAddr;
            return eList === listName && addrNorm === cleanIp;
          };

          const existingRaw = await client.command([
            `${addrListPath}/print`,
            `?list=${listName}`,
            `?address=${cleanIp}`,
          ]);
          const existing = existingRaw.filter(matchesListEntry);
          let removedCount = 0;
          for (const entry of existing) {
            if (entry['.id']) {
              await client.command([`${addrListPath}/remove`, `=.id=${entry['.id']}`]);
              removedCount++;
            }
          }

          // Verify IP is no longer present in ISOLIR-STATIC
          const remainingRaw = await client.command([
            `${addrListPath}/print`,
            `?list=${listName}`,
            `?address=${cleanIp}`,
          ]);
          const remaining = remainingRaw.filter(matchesListEntry);
          if (remaining.length > 0) {
            throw new Error(
              `Verifikasi gagal: IP '${cleanIp}' masih terdaftar (${remaining.length}) di Address List '${listName}' pada router ${router.name}.`
            );
          }

          const clearedConns = await clearActiveConnectionsForIp(client, cleanIp, ipCheck.family);
          return {
            ok: true,
            method: 'firewall_address_list',
            rolledBack: false,
            previousProfile: listName,
            targetProfile: 'active',
            pppoeUsername: params.pppoeUsername || cleanIp,
            details: `IP Static ${cleanIp} berhasil dihapus (${removedCount} entri) & terverifikasi bersih dari Address List '${listName}' pada router ${router.name}. Sesi koneksi disegarkan (${clearedConns}).`,
          };
        }
      } catch (innerErr) {
        // Attempt rollback ONLY if secret mutation already occurred
        let rolledBack = false;
        if (hasMutatedSecret && secretIdSnapshot && previousProfileSnapshot && params.serviceType === 'pppoe') {
          try {
            await client.command(['/ppp/secret/set', `=.id=${secretIdSnapshot}`, `=profile=${previousProfileSnapshot}`]);
            rolledBack = true;
          } catch {
            rolledBack = false;
          }
        }
        const errObj = innerErr instanceof Error ? innerErr : new Error(String(innerErr));
        throw Object.assign(errObj, {
          rolledBack,
          nonRetryable: hasMutatedSecret || Boolean((innerErr as { nonRetryable?: boolean })?.nonRetryable),
        });
      } finally {
        client.close();
      }
    }, 2);
  } catch (err: unknown) {
    const rolledBack = Boolean((err as { rolledBack?: boolean })?.rolledBack);
    return {
      ok: false,
      method:
        params.serviceType === 'static_ip'
          ? 'firewall_address_list'
          : params.serviceType === 'hotspot'
            ? 'hotspot_disable'
            : 'pppoe_profile',
      rolledBack,
      previousProfile: capturedPrevProfile,
      targetProfile:
        params.serviceType === 'static_ip'
          ? (router.isolir_address_list || 'ISOLIR-STATIC').trim()
          : desiredProfile,
      pppoeUsername: params.pppoeUsername || params.ipAddress || '',
      details: err instanceof Error ? err.message : 'Eksekusi isolir MikroTik gagal',
    };
  }
}

export interface MikroTikServiceUsernameItem {
  username: string;
  profile: string;
  comment: string;
  disabled: boolean;
  service: 'pppoe' | 'hotspot';
  server?: string;
  remoteAddress?: string;
}

export interface FetchRouterUsernamesResult {
  ok: boolean;
  routerId: number;
  routerName: string;
  host: string;
  serviceType: 'pppoe' | 'hotspot';
  total: number;
  items: MikroTikServiceUsernameItem[];
  fromCache?: boolean;
  error?: string;
}

const ROUTER_USERNAMES_CACHE_TTL_MS = 20_000;
const routerUsernamesCache = new Map<
  string,
  {
    fetchedAt: number;
    routerId: number;
    routerName: string;
    host: string;
    serviceType: 'pppoe' | 'hotspot';
    items: MikroTikServiceUsernameItem[];
  }
>();

function withCommandTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout membaca ${label} dari MikroTik (${Math.round(timeoutMs / 1000)} detik)`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function filterAndLimitUsernames(
  allItems: MikroTikServiceUsernameItem[],
  search: string,
  limit: number
): { total: number; items: MikroTikServiceUsernameItem[] } {
  const q = search.trim().toLowerCase();
  const matched = q
    ? allItems.filter(
        (item) =>
          item.username.toLowerCase().includes(q) ||
          item.profile.toLowerCase().includes(q) ||
          item.comment.toLowerCase().includes(q)
      )
    : allItems;
  return {
    total: matched.length,
    items: matched.slice(0, limit),
  };
}

export async function fetchRouterServiceUsernames(params: {
  routerId?: number | null;
  serviceType: 'pppoe' | 'hotspot';
  search?: string;
  forceRefresh?: boolean;
  limit?: number;
}): Promise<FetchRouterUsernamesResult> {
  const serviceType = params.serviceType;
  const search = String(params.search || '').trim();
  const limit = Math.min(500, Math.max(10, Number(params.limit || 200)));

  const router =
    params.routerId && Number.isInteger(params.routerId) && params.routerId > 0
      ? await getRouterWithCreds(params.routerId)
      : await getDefaultActiveRouter();

  if (!router) {
    return {
      ok: false,
      routerId: params.routerId || 0,
      routerName: '',
      host: '',
      serviceType,
      total: 0,
      items: [],
      error: params.routerId
        ? 'Router MikroTik yang dipilih tidak ditemukan'
        : 'Belum ada router MikroTik aktif yang terkonfigurasi',
    };
  }

  const cacheKey = `${router.id}:${serviceType}`;
  const cached = routerUsernamesCache.get(cacheKey);
  if (!params.forceRefresh && cached && Date.now() - cached.fetchedAt < ROUTER_USERNAMES_CACHE_TTL_MS) {
    const filtered = filterAndLimitUsernames(cached.items, search, limit);
    return {
      ok: true,
      routerId: cached.routerId,
      routerName: cached.routerName,
      host: cached.host,
      serviceType,
      total: filtered.total,
      items: filtered.items,
      fromCache: true,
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

    const apiPath = serviceType === 'hotspot' ? '/ip/hotspot/user/print' : '/ppp/secret/print';
    const rawRows = await withCommandTimeout(
      client.command([apiPath]),
      10_000,
      serviceType === 'hotspot' ? 'daftar user Hotspot' : 'daftar secret PPPoE'
    );

    const seen = new Set<string>();
    const normalized: MikroTikServiceUsernameItem[] = [];
    for (const row of rawRows) {
      const username = String(row.name || '').trim();
      if (!username) continue;
      // Untuk PPPoE, izinkan service 'pppoe' atau 'any' atau kosong (standard RouterOS); abaikan entri khusus lain jika diset eksplisit non-pppoe
      if (serviceType === 'pppoe') {
        const svcAttr = String(row.service || '').trim().toLowerCase();
        if (svcAttr && svcAttr !== 'any' && svcAttr !== 'pppoe') {
          continue;
        }
      }
      const dedupeKey = username.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      // STRICT: Jangan pernah mengambil, menyimpan, atau mengembalikan field password dari MikroTik
      normalized.push({
        username,
        profile: String(row.profile || 'default').trim() || 'default',
        comment: String(row.comment || '').trim(),
        disabled: row.disabled === 'true' || row.disabled === 'yes',
        service: serviceType,
        ...(serviceType === 'hotspot' && row.server ? { server: String(row.server).trim() } : {}),
        ...(serviceType === 'pppoe' && row['remote-address']
          ? { remoteAddress: String(row['remote-address']).trim() }
          : {}),
      });
    }

    normalized.sort((a, b) => a.username.localeCompare(b.username, undefined, { sensitivity: 'base' }));

    routerUsernamesCache.set(cacheKey, {
      fetchedAt: Date.now(),
      routerId: router.id,
      routerName: router.name,
      host: router.host,
      serviceType,
      items: normalized,
    });

    await db
      .run(`UPDATE routers SET status = 'ONLINE', last_checked = CURRENT_TIMESTAMP, last_error = '' WHERE id = $1`, [
        router.id,
      ])
      .catch(() => {});

    const filtered = filterAndLimitUsernames(normalized, search, limit);
    return {
      ok: true,
      routerId: router.id,
      routerName: router.name,
      host: router.host,
      serviceType,
      total: filtered.total,
      items: filtered.items,
      fromCache: false,
    };
  } catch (err) {
    const error =
      err instanceof Error
        ? err.message
        : `Gagal mengambil daftar username ${serviceType === 'hotspot' ? 'Hotspot' : 'PPPoE'} dari MikroTik`;
    await db
      .run(`UPDATE routers SET status = 'OFFLINE', last_checked = CURRENT_TIMESTAMP, last_error = $1 WHERE id = $2`, [
        error.slice(0, 300),
        router.id,
      ])
      .catch(() => {});
    return {
      ok: false,
      routerId: router.id,
      routerName: router.name,
      host: router.host,
      serviceType,
      total: 0,
      items: [],
      error,
    };
  } finally {
    client?.close();
  }
}

export interface BranchMikrotikSyncResult {
  checkedCount: number;
  pppoeOnline: number;
  pppoeOffline: number;
  staticOnline: number;
  staticOffline: number;
  hotspotOnline: number;
  hotspotOffline: number;
  errors: string[];
  syncedAt: string;
}

function normalizeIpOnly(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return trimmed.split('/')[0].trim();
}

export async function syncCustomersMikrotikStatus(options: {
  branchId?: number;
  onlyServiceType?: 'pppoe' | 'hotspot' | 'static_ip';
}): Promise<BranchMikrotikSyncResult> {
  const syncedAt = new Date().toISOString();
  const whereClauses: string[] = ['c.is_deleted = 0'];
  const params: unknown[] = [];

  if (options.branchId !== undefined) {
    params.push(options.branchId);
    whereClauses.push(`c.branch_id = $${params.length}`);
  }
  if (options.onlyServiceType) {
    params.push(options.onlyServiceType);
    whereClauses.push(`cs.service_type = $${params.length}`);
  }

  const rows = await db.query<{
    customer_id: number;
    service_id: number;
    router_id: number | null;
    service_type: 'pppoe' | 'hotspot' | 'static_ip';
    pppoe_username: string;
    ip_address: string;
  }>(
    `SELECT c.id as customer_id, cs.id as service_id, cs.router_id, cs.service_type,
            COALESCE(cs.pppoe_username, '') as pppoe_username,
            COALESCE(cs.ip_address, '') as ip_address
     FROM customers c
     JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     WHERE ${whereClauses.join(' AND ')}`,
    params
  );

  const result: BranchMikrotikSyncResult = {
    checkedCount: 0,
    pppoeOnline: 0,
    pppoeOffline: 0,
    staticOnline: 0,
    staticOffline: 0,
    hotspotOnline: 0,
    hotspotOffline: 0,
    errors: [],
    syncedAt,
  };

  if (rows.length === 0) {
    return result;
  }

  const defaultRouter = await getDefaultActiveRouter();
  const grouped = new Map<number, typeof rows>();
  for (const row of rows) {
    const rid = row.router_id || defaultRouter?.id || 0;
    if (!rid) continue;
    const arr = grouped.get(rid) || [];
    arr.push(row);
    grouped.set(rid, arr);
  }

  if (grouped.size === 0) {
    result.errors.push(
      options.branchId !== undefined
        ? 'Belum ada router MikroTik aktif yang terhubung ke pelanggan cabang.'
        : 'Belum ada router MikroTik aktif yang terhubung ke pelanggan.'
    );
    return result;
  }

  for (const [routerId, custServices] of grouped.entries()) {
    const router = await getRouterWithCreds(routerId);
    if (!router) {
      result.errors.push(`Router ID ${routerId} tidak ditemukan.`);
      continue;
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

      const hasPppoe = custServices.some((s) => s.service_type === 'pppoe' && s.pppoe_username.trim());
      const hasHotspot = custServices.some((s) => s.service_type === 'hotspot' && s.pppoe_username.trim());
      const hasStatic = custServices.some((s) => s.service_type === 'static_ip' && normalizeIpOnly(s.ip_address));

      const pppActiveMap = new Map<string, Record<string, string>>();
      if (hasPppoe) {
        const actives = await withCommandTimeout(client.command(['/ppp/active/print']), 10_000, 'sesi aktif PPPoE');
        for (const a of actives) {
          if (a.name) pppActiveMap.set(a.name.trim().toLowerCase(), a);
        }
      }

      const hotspotActiveMap = new Map<string, Record<string, string>>();
      if (hasHotspot) {
        const hActives = await withCommandTimeout(
          client.command(['/ip/hotspot/active/print']),
          10_000,
          'sesi aktif Hotspot'
        ).catch(() => []);
        for (const h of hActives) {
          if (h.user) hotspotActiveMap.set(h.user.trim().toLowerCase(), h);
        }
      }

      const arpOnlineIps = new Set<string>();
      const arpAllEntries = new Map<string, Record<string, string>>();
      const dhcpBoundIps = new Set<string>();
      if (hasStatic) {
        const arpRows = await withCommandTimeout(client.command(['/ip/arp/print']), 10_000, 'tabel ARP MikroTik').catch(
          () => []
        );
        for (const arp of arpRows) {
          const ip = normalizeIpOnly(arp.address || '');
          if (!ip) continue;
          arpAllEntries.set(ip, arp);
          const status = String(arp.status || '').toLowerCase();
          const complete = arp.complete === 'true' || arp.complete === 'yes';
          const invalid = arp.invalid === 'true' || arp.disabled === 'true';
          if (!invalid && (complete || status === 'reachable' || status === 'delay' || status === 'stale')) {
            arpOnlineIps.add(ip);
          }
        }

        const leases = await withCommandTimeout(
          client.command(['/ip/dhcp-server/lease/print']),
          8_000,
          'DHCP lease MikroTik'
        ).catch(() => []);
        for (const lease of leases) {
          const ip = normalizeIpOnly(lease['active-address'] || lease.address || '');
          const st = String(lease.status || '').toLowerCase();
          if (ip && st === 'bound' && lease.disabled !== 'true') {
            dhcpBoundIps.add(ip);
          }
        }
      }

      let pingBudget = 20;
      for (const svc of custServices) {
        result.checkedCount++;
        if (svc.service_type === 'pppoe') {
          const uname = svc.pppoe_username.trim().toLowerCase();
          const active = uname ? pppActiveMap.get(uname) : undefined;
          const online = Boolean(active);
          if (online) result.pppoeOnline++;
          else result.pppoeOffline++;

          const ipAddr = (active?.address || '').trim();
          const macAddr = (active?.['caller-id'] || '').trim();
          await db.run(
            `UPDATE customer_services
             SET ip_address = COALESCE(NULLIF($1, ''), ip_address),
                 mac_address = COALESCE(NULLIF($2, ''), mac_address),
                 last_online_at = CASE WHEN $3 = 1 THEN $4 ELSE last_online_at END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $5`,
            [ipAddr, macAddr, online ? 1 : 0, syncedAt, svc.service_id]
          );
          await db.run(
            `UPDATE customers SET connection_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [online ? 'online' : 'offline', svc.customer_id]
          );
        } else if (svc.service_type === 'hotspot') {
          const uname = svc.pppoe_username.trim().toLowerCase();
          const active = uname ? hotspotActiveMap.get(uname) : undefined;
          const online = Boolean(active);
          if (online) result.hotspotOnline++;
          else result.hotspotOffline++;

          const ipAddr = (active?.address || '').trim();
          const macAddr = (active?.['mac-address'] || '').trim();
          await db.run(
            `UPDATE customer_services
             SET ip_address = COALESCE(NULLIF($1, ''), ip_address),
                 mac_address = COALESCE(NULLIF($2, ''), mac_address),
                 last_online_at = CASE WHEN $3 = 1 THEN $4 ELSE last_online_at END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $5`,
            [ipAddr, macAddr, online ? 1 : 0, syncedAt, svc.service_id]
          );
          await db.run(
            `UPDATE customers SET connection_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [online ? 'online' : 'offline', svc.customer_id]
          );
        } else if (svc.service_type === 'static_ip') {
          const ip = normalizeIpOnly(svc.ip_address);
          let online = false;
          let macAddr = '';
          if (ip) {
            const arpEntry = arpAllEntries.get(ip);
            macAddr = (arpEntry?.['mac-address'] || '').trim();
            if (arpOnlineIps.has(ip) || dhcpBoundIps.has(ip)) {
              online = true;
            } else if (pingBudget > 0 && net.isIP(ip)) {
              pingBudget--;
              const pingRows = await withCommandTimeout(
                client.command(['/tool/ping', `=address=${ip}`, '=count=1']),
                3500,
                `ping IP Static ${ip}`
              ).catch(() => []);
              const received = pingRows.some((r) => Number(r.received || 0) > 0 || Boolean(r.time));
              if (received) online = true;
            }
          }
          if (online) result.staticOnline++;
          else result.staticOffline++;

          await db.run(
            `UPDATE customer_services
             SET mac_address = COALESCE(NULLIF($1, ''), mac_address),
                 last_online_at = CASE WHEN $2 = 1 THEN $3 ELSE last_online_at END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $4`,
            [macAddr, online ? 1 : 0, syncedAt, svc.service_id]
          );
          await db.run(
            `UPDATE customers SET connection_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [online ? 'online' : 'offline', svc.customer_id]
          );
        }
      }

      await db
        .run(`UPDATE routers SET status = 'ONLINE', last_checked = CURRENT_TIMESTAMP, last_error = '' WHERE id = $1`, [
          router.id,
        ])
        .catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Gagal membaca status koneksi dari router ${router.name}`;
      result.errors.push(`${router.name}: ${msg}`);
    } finally {
      client?.close();
    }
  }

  return result;
}

export async function syncBranchCustomersMikrotikStatus(branchId: number): Promise<BranchMikrotikSyncResult> {
  return syncCustomersMikrotikStatus({ branchId });
}

let lastStaticIpSyncAt: string | null = null;
let staticIpAutoSyncInFlight = false;

export function getLastStaticIpSyncAt(): string | null {
  return lastStaticIpSyncAt;
}

export async function syncStaticIpCustomersMikrotikStatus(): Promise<BranchMikrotikSyncResult> {
  const res = await syncCustomersMikrotikStatus({ onlyServiceType: 'static_ip' });
  lastStaticIpSyncAt = res.syncedAt;
  return res;
}

export async function runStaticIpAutoSyncTick(): Promise<boolean> {
  if (staticIpAutoSyncInFlight) return false;
  staticIpAutoSyncInFlight = true;
  try {
    const countRow = await db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) as cnt
       FROM customers c
       JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
       WHERE c.is_deleted = 0 AND cs.service_type = 'static_ip'`
    );
    if (!countRow || Number(countRow.cnt || 0) === 0) {
      return false;
    }
    await syncStaticIpCustomersMikrotikStatus();
    return true;
  } catch (err) {
    console.error('[Static IP Auto-Sync] Error:', err instanceof Error ? err.message : err);
    return false;
  } finally {
    staticIpAutoSyncInFlight = false;
  }
}
