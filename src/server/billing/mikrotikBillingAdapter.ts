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

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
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

        // static_ip via firewall address-list
        if (!params.ipAddress) {
          throw Object.assign(new Error('IP Address statis pelanggan belum diisi.'), { nonRetryable: true });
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
            previousProfile: 'active',
            targetProfile: listName,
            pppoeUsername: params.pppoeUsername || params.ipAddress,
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
            previousProfile: listName,
            targetProfile: 'active',
            pppoeUsername: params.pppoeUsername || params.ipAddress,
            details: `IP ${params.ipAddress} dihapus dari address-list '${listName}' di router ${router.name}.`,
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
      method: params.serviceType === 'static_ip' ? 'static_address_list' : params.serviceType === 'hotspot' ? 'hotspot_disable' : 'pppoe_profile',
      rolledBack,
      previousProfile: capturedPrevProfile,
      targetProfile: desiredProfile,
      pppoeUsername: params.pppoeUsername || '',
      details: err instanceof Error ? err.message : 'Eksekusi isolir MikroTik gagal',
    };
  }
}
