import crypto from 'node:crypto';
import { db } from '../db/index.ts';
import { decryptSecret } from '../crypto.ts';
import { parseRouterOsUptime, type RouterOsApiClient } from '../collectors/mikrotik.ts';
import {
  connectRouterClient,
  getDefaultActiveRouter,
  getRouterWithCreds,
  type RouterConfigRow,
  withRetry,
} from './mikrotikBillingAdapter.ts';

export interface HotspotProfilePayload {
  id?: number;
  name: string;
  rate_limit?: string;
  bandwidth_method?: 'rate_limit' | 'parent_queue' | 'script';
  parent_queue?: string;
  shared_users?: number;
  session_timeout?: string;
  idle_timeout?: string;
  keepalive_timeout?: string;
  status_autorefresh?: string;
  transparent_proxy?: boolean | number;
  mac_cookie_timeout?: string;
  address_pool?: string;
  validity?: string;
  validity_mode?: 'first_login' | 'since_created';
  expired_mode?: string;
  selling_price?: number;
  cost_price?: number;
  lock_user?: boolean | number;
  on_login_script?: string;
  on_logout_script?: string;
}

export interface HotspotLiveActiveRow {
  mikrotikId: string;
  username: string;
  address: string;
  macAddress: string;
  server: string;
  profile: string;
  uptime: string;
  sessionTimeLeft: string;
  idleTime: string;
  bytesIn: number;
  bytesOut: number;
  packetsIn: number;
  packetsOut: number;
  loginBy: string;
}

export interface VoucherGenerateUserInput {
  username: string;
  password: string;
  profileName: string;
  profileId?: number | null;
  server: string;
  limitUptime?: string;
  limitBytesTotal?: number;
  comment?: string;
  sameUserPass: boolean;
  isPin: boolean;
  noPassword: boolean;
  prefix: string;
  charMode: string;
  generationMode: string;
  sellingPrice: number;
  validityText: string;
  validityMode?: 'first_login' | 'since_created';
  sessionTimeout?: string;
  sharedUsers?: number;
  batchCode: string;
  source?: 'generator' | 'manual' | 'mikrotik_sync';
}

export async function logHotspotApi(params: {
  routerId: number | null;
  command: string;
  status: 'success' | 'failed';
  durationMs: number;
  errorMessage?: string;
  actor?: string;
}): Promise<void> {
  await db
    .run(
      `INSERT INTO hotspot_api_logs (router_id, command, status, duration_ms, error_message, actor_username)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        params.routerId,
        params.command.slice(0, 180),
        params.status,
        Math.max(0, Math.round(params.durationMs)),
        (params.errorMessage || '').slice(0, 500),
        params.actor || 'system',
      ]
    )
    .catch(() => {});
}

export async function logHotspotHistory(params: {
  routerId: number | null;
  voucherId?: number | null;
  eventType: string;
  username?: string;
  profileName?: string;
  ipAddress?: string;
  macAddress?: string;
  summary: string;
  details?: Record<string, unknown>;
  actor?: string;
}): Promise<void> {
  await db
    .run(
      `INSERT INTO hotspot_history_logs (
         router_id, voucher_id, event_type, username, profile_name,
         ip_address, mac_address, summary, details_json, actor_username
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        params.routerId,
        params.voucherId ?? null,
        params.eventType,
        params.username || '',
        params.profileName || '',
        params.ipAddress || '',
        params.macAddress || '',
        params.summary.slice(0, 500),
        JSON.stringify(params.details || {}),
        params.actor || 'system',
      ]
    )
    .catch(() => {});
}

export async function resolveHotspotRouter(routerId?: number | null): Promise<RouterConfigRow> {
  const router =
    routerId && Number.isFinite(routerId) && routerId > 0
      ? await getRouterWithCreds(routerId)
      : await getDefaultActiveRouter();
  if (!router) {
    throw new Error('Router MikroTik belum dikonfigurasi atau tidak ditemukan. Silakan tambahkan router terlebih dahulu.');
  }
  return router;
}

async function openHotspotClient(router: RouterConfigRow): Promise<RouterOsApiClient> {
  const password = router.encrypted_password ? decryptSecret(router.encrypted_password) : '';
  const conn = await connectRouterClient({
    host: router.host,
    apiPort: router.api_port || (router.use_tls ? 8729 : 8728),
    useTls: Boolean(router.use_tls),
    username: router.username || 'admin',
    password,
  });
  return conn.client;
}

async function runRouterCommand<T>(
  router: RouterConfigRow,
  commandName: string,
  actor: string,
  fn: (client: RouterOsApiClient) => Promise<T>,
  retries = 2
): Promise<T> {
  const started = Date.now();
  try {
    const result = await withRetry(async () => {
      const client = await openHotspotClient(router);
      try {
        return await fn(client);
      } finally {
        client.close();
      }
    }, retries);

    await db
      .run(
        `UPDATE routers SET status = 'ONLINE', last_checked = CURRENT_TIMESTAMP, last_error = '' WHERE id = $1`,
        [router.id]
      )
      .catch(() => {});
    await logHotspotApi({
      routerId: router.id,
      command: commandName,
      status: 'success',
      durationMs: Date.now() - started,
      actor,
    });
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Koneksi ke RouterOS API gagal';
    await db
      .run(
        `UPDATE routers SET status = 'OFFLINE', last_checked = CURRENT_TIMESTAMP, last_error = $1 WHERE id = $2`,
        [msg.slice(0, 300), router.id]
      )
      .catch(() => {});
    await logHotspotApi({
      routerId: router.id,
      command: commandName,
      status: 'failed',
      durationMs: Date.now() - started,
      errorMessage: msg,
      actor,
    });
    throw new Error(`Router ${router.name} (${router.host}): ${msg}`);
  }
}

export function generateQrToken(): string {
  return crypto.randomBytes(12).toString('hex');
}

function computeExpiresAtIso(firstUsedAtIso: string | null, validityText: string): string | null {
  if (!firstUsedAtIso || !validityText) return null;
  const secs = parseRouterOsUptime(validityText.trim());
  if (secs <= 0) return null;
  const baseMs = new Date(firstUsedAtIso).getTime();
  if (!Number.isFinite(baseMs)) return null;
  return new Date(baseMs + secs * 1000).toISOString();
}

export function deriveVoucherStatus(params: {
  isDisabled: boolean;
  isActive: boolean;
  uptimeUsed: string;
  limitUptime: string;
  bytesIn: number;
  bytesOut: number;
  limitBytesTotal: number;
  firstUsedAt: string | null;
  expiresAt: string | null;
  validityText: string;
}): 'available' | 'used' | 'active' | 'expired' | 'disabled' {
  if (params.isDisabled) return 'disabled';

  const nowMs = Date.now();
  const computedExp = params.expiresAt || computeExpiresAtIso(params.firstUsedAt, params.validityText);
  if (computedExp) {
    const expMs = new Date(computedExp).getTime();
    if (Number.isFinite(expMs) && nowMs >= expMs) {
      return 'expired';
    }
  }

  const usedSecs = parseRouterOsUptime(params.uptimeUsed || '');
  const limitSecs = parseRouterOsUptime(params.limitUptime || '');
  if (limitSecs > 0 && usedSecs >= limitSecs) {
    return 'expired';
  }

  const totalBytes = Number(params.bytesIn || 0) + Number(params.bytesOut || 0);
  if (params.limitBytesTotal > 0 && totalBytes >= params.limitBytesTotal) {
    return 'expired';
  }

  if (params.isActive) return 'active';
  if (usedSecs > 0 || totalBytes > 0 || Boolean(params.firstUsedAt)) {
    return 'used';
  }
  return 'available';
}

export async function inspectRouterHotspotAuth(
  routerId: number,
  actor = 'system'
): Promise<{
  routerId: number;
  routerName: string;
  servers: Array<{ name: string; interface: string; addressPool: string; profile: string; disabled: boolean }>;
  hotspotProfiles: Array<{
    name: string;
    hotspotAddress: string;
    dnsName: string;
    htmlDirectory: string;
    loginBy: string[];
    httpCookieLifetime: string;
    useRadius: boolean;
  }>;
}> {
  const router = await resolveHotspotRouter(routerId);
  return runRouterCommand(
    router,
    '/ip/hotspot/print + /ip/hotspot/profile/print (read-only)',
    actor,
    async (client) => {
      const hsRows = await client.command(['/ip/hotspot/print']).catch(() => []);
      const profRows = await client.command(['/ip/hotspot/profile/print']).catch(() => []);

      const servers = hsRows
        .filter((r) => Boolean(r.name))
        .map((r) => ({
          name: r.name,
          interface: r.interface || '',
          addressPool: r['address-pool'] || 'none',
          profile: r.profile || 'default',
          disabled: r.disabled === 'true' || r.disabled === 'yes',
        }));

      const hotspotProfiles = profRows
        .filter((p) => Boolean(p.name))
        .map((p) => ({
          name: p.name,
          hotspotAddress: p['hotspot-address'] || '',
          dnsName: p['dns-name'] || '',
          htmlDirectory: p['html-directory'] || 'hotspot',
          loginBy: String(p['login-by'] || 'http-chap')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          httpCookieLifetime: p['http-cookie-lifetime'] || '',
          useRadius: p['use-radius'] === 'true' || p['use-radius'] === 'yes',
        }));

      return {
        routerId: router.id,
        routerName: router.name,
        servers,
        hotspotProfiles,
      };
    },
    1
  );
}

export async function expireSinceCreatedVouchers(routerId?: number | null): Promise<number> {
  const nowIso = new Date().toISOString();
  const cond = routerId && Number.isFinite(routerId) ? 'AND router_id = $2' : '';
  const params: unknown[] = routerId && Number.isFinite(routerId) ? [nowIso, routerId] : [nowIso];
  const rows = await db.query<{ id: number; expires_at: string }>(
    `SELECT id, expires_at
     FROM hotspot_vouchers
     WHERE validity_mode = 'since_created'
       AND expires_at IS NOT NULL
       AND expires_at != ''
       AND status NOT IN ('expired', 'disabled')
       ${cond}`,
    params
  );

  const nowMs = Date.now();
  let updated = 0;
  for (const r of rows) {
    const expMs = new Date(r.expires_at).getTime();
    if (Number.isFinite(expMs) && expMs <= nowMs) {
      await db.run(
        `UPDATE hotspot_vouchers SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [r.id]
      );
      updated++;
    }
  }
  return updated;
}

export async function fetchHotspotServersAndPools(
  routerId: number,
  actor = 'system'
): Promise<{
  servers: Array<{ name: string; interface: string; addressPool: string; profile: string; disabled: boolean }>;
  pools: Array<{ name: string; ranges: string }>;
  parentQueues: string[];
}> {
  const router = await resolveHotspotRouter(routerId);
  return runRouterCommand(router, '/ip/hotspot/print + /ip/pool/print', actor, async (client) => {
    const hsRows = await client.command(['/ip/hotspot/print']).catch(() => []);
    const poolRows = await client.command(['/ip/pool/print']).catch(() => []);
    const queueRows = await client.command(['/queue/simple/print']).catch(() => []);

    const servers = hsRows
      .filter((r) => Boolean(r.name))
      .map((r) => ({
        name: r.name,
        interface: r.interface || '',
        addressPool: r['address-pool'] || 'none',
        profile: r.profile || 'default',
        disabled: r.disabled === 'true' || r.disabled === 'yes',
      }));

    const pools = poolRows
      .filter((p) => Boolean(p.name))
      .map((p) => ({
        name: p.name,
        ranges: p.ranges || '',
      }));

    const parentQueues = Array.from(
      new Set(queueRows.map((q) => (q.name || '').trim()).filter(Boolean))
    );

    return { servers, pools, parentQueues };
  });
}

export async function syncHotspotProfilesFromRouter(
  routerId: number,
  actor = 'system'
): Promise<{
  synced: number;
  profiles: Array<Record<string, unknown>>;
  pools: Array<{ name: string; ranges: string }>;
  servers: Array<{ name: string; interface: string; addressPool: string; profile: string; disabled: boolean }>;
}> {
  const router = await resolveHotspotRouter(routerId);
  const data = await runRouterCommand(router, '/ip/hotspot/user/profile/print', actor, async (client) => {
    const profileRows = await client.command(['/ip/hotspot/user/profile/print']);
    const poolRows = await client.command(['/ip/pool/print']).catch(() => []);
    const serverRows = await client.command(['/ip/hotspot/print']).catch(() => []);
    return { profileRows, poolRows, serverRows };
  });

  const nowIso = new Date().toISOString();
  let synced = 0;

  for (const row of data.profileRows) {
    const name = (row.name || '').trim();
    if (!name) continue;
    const mikrotikId = row['.id'] || '';
    const rateLimit = row['rate-limit'] || '';
    const sharedUsers = Math.max(1, Number(row['shared-users'] || 1) || 1);
    const sessionTimeout = row['session-timeout'] || '';
    const idleTimeout = row['idle-timeout'] || '';
    const keepaliveTimeout = row['keepalive-timeout'] || '';
    const statusAutorefresh = row['status-autorefresh'] || '1m';
    const transparentProxy = row['transparent-proxy'] === 'yes' || row['transparent-proxy'] === 'true' ? 1 : 0;
    const macCookieTimeout = row['mac-cookie-timeout'] || '';
    const addressPool = row['address-pool'] || 'none';
    const parentQueue = row['parent-queue'] || 'none';
    const onLogin = row['on-login'] || '';
    const onLogout = row['on-logout'] || '';

    const existing = await db.queryOne<{ id: number; selling_price: number; validity: string }>(
      'SELECT id, selling_price, validity FROM hotspot_profiles WHERE router_id = $1 AND name = $2',
      [router.id, name]
    );

    if (existing) {
      await db.run(
        `UPDATE hotspot_profiles SET
          mikrotik_id = $1,
          rate_limit = $2,
          parent_queue = $3,
          shared_users = $4,
          session_timeout = $5,
          idle_timeout = $6,
          keepalive_timeout = $7,
          status_autorefresh = $8,
          transparent_proxy = $9,
          mac_cookie_timeout = $10,
          address_pool = $11,
          on_login_script = $12,
          on_logout_script = $13,
          last_synced_at = $14,
          updated_at = CURRENT_TIMESTAMP
         WHERE id = $15`,
        [
          mikrotikId,
          rateLimit,
          parentQueue,
          sharedUsers,
          sessionTimeout,
          idleTimeout,
          keepaliveTimeout,
          statusAutorefresh,
          transparentProxy,
          macCookieTimeout,
          addressPool,
          onLogin,
          onLogout,
          nowIso,
          existing.id,
        ]
      );
    } else {
      await db.run(
        `INSERT INTO hotspot_profiles (
          router_id, mikrotik_id, name, rate_limit, bandwidth_method, parent_queue,
          shared_users, session_timeout, idle_timeout, keepalive_timeout, status_autorefresh,
          transparent_proxy, mac_cookie_timeout, address_pool, validity, on_login_script, on_logout_script, last_synced_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
        [
          router.id,
          mikrotikId,
          name,
          rateLimit,
          parentQueue && parentQueue !== 'none' ? 'parent_queue' : 'rate_limit',
          parentQueue,
          sharedUsers,
          sessionTimeout,
          idleTimeout,
          keepaliveTimeout,
          statusAutorefresh,
          transparentProxy,
          macCookieTimeout,
          addressPool,
          sessionTimeout,
          onLogin,
          onLogout,
          nowIso,
        ]
      );
    }
    synced++;
  }

  await logHotspotHistory({
    routerId: router.id,
    eventType: 'sync',
    summary: `Sinkronisasi ${synced} profil Hotspot dari MikroTik ${router.name}`,
    actor,
  });

  const profiles = await db.query(
    'SELECT * FROM hotspot_profiles WHERE router_id = $1 ORDER BY name ASC',
    [router.id]
  );

  return {
    synced,
    profiles,
    pools: data.poolRows
      .filter((p) => Boolean(p.name))
      .map((p) => ({ name: p.name, ranges: p.ranges || '' })),
    servers: data.serverRows
      .filter((s) => Boolean(s.name))
      .map((s) => ({
        name: s.name,
        interface: s.interface || '',
        addressPool: s['address-pool'] || 'none',
        profile: s.profile || 'default',
        disabled: s.disabled === 'true' || s.disabled === 'yes',
      })),
  };
}

export const NETWATCH_EXPIRED_MARKER = '# NetWatch Auto Expired';

function sanitizeRosValue(val: unknown): string {
  return String(val ?? '')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/["\\$`]/g, '')
    .trim();
}

export function normalizeMikrotikValidityInterval(raw: string): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === '0' || s === '0s' || s === 'none' || s === 'unlimited') return '';
  if (/^(\d+[wdhms])+$/.test(s)) return s;
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) return s;
  return '';
}

function getSafeSchedulerName(profileName: string): string {
  const slug = String(profileName || 'profile')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `nw-clean-${slug || 'profile'}`;
}

export function buildHotspotExpiredScripts(params: {
  profileName: string;
  expiredMode: string;
  validity: string;
  sellingPrice: number;
  lockUser?: boolean;
}): { onLoginScript: string; cleanerScript: string; schedulerName: string; supported: boolean } {
  const mode = String(params.expiredMode || 'rem').trim().toLowerCase();
  const validModes = new Set(['rem', 'remc', 'ntf', 'ntfc']);
  const schedulerName = getSafeSchedulerName(params.profileName);
  if (!validModes.has(mode)) {
    return { onLoginScript: '', cleanerScript: '', schedulerName, supported: false };
  }

  const safeProfile = sanitizeRosValue(params.profileName) || 'default';
  const safePrice = Math.max(0, Math.round(Number(params.sellingPrice || 0)));
  const interval = normalizeMikrotikValidityInterval(params.validity);
  const lockLabel = params.lockUser ? 'Enable' : 'Disable';
  const shouldRecord = mode === 'remc' || mode === 'ntfc';
  const shouldDisableInstead = mode === 'ntf' || mode === 'ntfc';

  const recordStmt = shouldRecord
    ? `/system script add name=(\\$d . \\"-|-\\" . \\$t . \\"-|-\\" . \\$un . \\"-|-${safePrice}-|-${safeProfile}-|-${interval || 'uptime'}\\") source=\\$d comment=\\"mikhmon\\"; `
    : '';
  const expireActionStmt = shouldDisableInstead
    ? `/ip hotspot active remove [find where user=\\$un]; /ip hotspot user set [find where name=\\$un] disabled=yes comment=(\\"EXPIRED \\" . \\$d . \\" \\" . \\$t); `
    : `/ip hotspot active remove [find where user=\\$un]; /ip hotspot user remove [find where name=\\$un]; `;

  const onLoginLines: string[] = [
    `${NETWATCH_EXPIRED_MARKER} (${mode})`,
    `:put (",${mode},${safePrice},${interval},${safePrice},,${lockLabel},");`,
  ];

  if (interval) {
    onLoginLines.push(
      ':local uname $user;',
      ':local uid [/ip hotspot user find where name=$uname];',
      ':if ([:len $uid] > 0) do={',
      '  :local ucom [/ip hotspot user get $uid comment];',
      '  :local sname ("nw-exp-" . $uname);',
      '  :if ([:len [/system scheduler find where name=$sname]] = 0) do={',
      '    :local d [/system clock get date];',
      '    :local t [/system clock get time];',
      '    :if ([:typeof [:find $ucom "|exp="]] = "nil") do={',
      '      /ip hotspot user set $uid comment=($ucom . " |exp=" . $d . " " . $t);',
      '    }',
      `    :local ev (":local un \\"" . $uname . "\\"; :local d [/system clock get date]; :local t [/system clock get time]; ${recordStmt}${expireActionStmt}/system scheduler remove [find where name=\\"nw-exp-" . $uname . "\\"];");`,
      `    /system scheduler add name=$sname start-date=$d start-time=$t interval=${interval} comment="nw-auto-exp" on-event=$ev;`,
      '  }',
      '}'
    );
  }

  const cleanerRecordStmt = shouldRecord
    ? `        /system script add name=($d . "-|-" . $t . "-|-" . $un . "-|-${safePrice}-|-${safeProfile}-|-uptime") source=$d comment="mikhmon";`
    : '';
  const cleanerActionStmt = shouldDisableInstead
    ? `        /ip hotspot user set $i disabled=yes comment=("EXPIRED " . $d . " " . $t);`
    : `        /ip hotspot user remove $i;`;

  const cleanerLines: string[] = [
    `${NETWATCH_EXPIRED_MARKER} Cleanup (${mode})`,
    `:foreach i in=[/ip hotspot user find where profile="${safeProfile}" disabled=no] do={`,
    '  :local lim [/ip hotspot user get $i limit-uptime];',
    '  :if (([:len $lim] > 0) && ($lim != 0s)) do={',
    '    :local up [/ip hotspot user get $i uptime];',
    '    :if ($up >= $lim) do={',
    '      :local un [/ip hotspot user get $i name];',
    '      :local d [/system clock get date];',
    '      :local t [/system clock get time];',
    ...(cleanerRecordStmt ? [cleanerRecordStmt] : []),
    '      /ip hotspot active remove [find where user=$un];',
    cleanerActionStmt,
    '      /system scheduler remove [find where name=("nw-exp-" . $un)];',
    '    }',
    '  }',
    '}',
  ];

  return {
    onLoginScript: onLoginLines.join('\n'),
    cleanerScript: cleanerLines.join('\n'),
    schedulerName,
    supported: true,
  };
}

export async function saveHotspotProfileOnRouter(
  routerId: number,
  payload: HotspotProfilePayload,
  actor = 'system'
): Promise<Record<string, unknown>> {
  const router = await resolveHotspotRouter(routerId);
  const name = String(payload.name || '').trim();
  if (!name) {
    throw new Error('Nama profil Hotspot wajib diisi.');
  }

  const existingDb = payload.id
    ? await db.queryOne<{ id: number; mikrotik_id: string; name: string }>(
        'SELECT id, mikrotik_id, name FROM hotspot_profiles WHERE id = $1 AND router_id = $2',
        [payload.id, router.id]
      )
    : await db.queryOne<{ id: number; mikrotik_id: string; name: string }>(
        'SELECT id, mikrotik_id, name FROM hotspot_profiles WHERE router_id = $1 AND name = $2',
        [router.id, name]
      );

  const sharedUsers = Math.max(1, Number(payload.shared_users || 1) || 1);
  const rateLimit = String(payload.rate_limit || '').trim();
  const sessionTimeout = String(payload.session_timeout || '').trim();
  const idleTimeout = String(payload.idle_timeout || '').trim();
  const keepaliveTimeout = String(payload.keepalive_timeout || '').trim();
  const statusAutorefresh = String(payload.status_autorefresh || '1m').trim();
  const macCookieTimeout = String(payload.mac_cookie_timeout || '').trim();
  const addressPool = String(payload.address_pool || 'none').trim() || 'none';
  const parentQueue = String(payload.parent_queue || 'none').trim() || 'none';
  const transparentProxy = payload.transparent_proxy ? 'yes' : 'no';
  const validity = String(payload.validity || '').trim();
  const validityMode: 'first_login' | 'since_created' =
    payload.validity_mode === 'since_created' ? 'since_created' : 'first_login';
  const expiredMode = String(payload.expired_mode || 'rem').trim();
  const sellingPrice = Math.max(0, Math.round(Number(payload.selling_price || 0)));
  const costPrice = Math.max(0, Math.round(Number(payload.cost_price || 0)));
  const lockUser = payload.lock_user ? 1 : 0;
  const rawOnLogin = String(payload.on_login_script || '').trim();
  const autoScripts = buildHotspotExpiredScripts({
    profileName: name,
    expiredMode,
    validity,
    sellingPrice,
    lockUser: Boolean(lockUser),
  });
  const isManagedOrEmpty = !rawOnLogin || rawOnLogin.startsWith(NETWATCH_EXPIRED_MARKER);
  const onLogin = autoScripts.supported && isManagedOrEmpty ? autoScripts.onLoginScript : rawOnLogin;
  const onLogout = String(payload.on_logout_script || '').trim();

  const mikrotikId = await runRouterCommand(
    router,
    existingDb ? '/ip/hotspot/user/profile/set' : '/ip/hotspot/user/profile/add',
    actor,
    async (client) => {
      const currentProfiles = await client.command(['/ip/hotspot/user/profile/print']).catch(() => []);
      const targetRow =
        (existingDb?.mikrotik_id ? currentProfiles.find((p) => p['.id'] === existingDb.mikrotik_id) : undefined) ||
        currentProfiles.find((p) => (p.name || '').trim() === (existingDb?.name || name));

      const attrs: string[] = [
        `=name=${name}`,
        `=shared-users=${sharedUsers}`,
        `=transparent-proxy=${transparentProxy}`,
        `=address-pool=${addressPool}`,
      ];
      if (rateLimit) attrs.push(`=rate-limit=${rateLimit}`);
      else if (targetRow) attrs.push('=rate-limit=');
      if (sessionTimeout) attrs.push(`=session-timeout=${sessionTimeout}`);
      else if (targetRow) attrs.push('=session-timeout=');
      if (idleTimeout) attrs.push(`=idle-timeout=${idleTimeout}`);
      else if (targetRow) attrs.push('=idle-timeout=');
      if (keepaliveTimeout) attrs.push(`=keepalive-timeout=${keepaliveTimeout}`);
      else if (targetRow) attrs.push('=keepalive-timeout=');
      if (statusAutorefresh) attrs.push(`=status-autorefresh=${statusAutorefresh}`);
      if (macCookieTimeout) attrs.push(`=mac-cookie-timeout=${macCookieTimeout}`);
      else if (targetRow) attrs.push('=mac-cookie-timeout=');
      if (parentQueue && parentQueue !== 'none') attrs.push(`=parent-queue=${parentQueue}`);
      if (onLogin) attrs.push(`=on-login=${onLogin}`);
      if (onLogout) attrs.push(`=on-logout=${onLogout}`);

      const syncCleanerScheduler = async () => {
        if (!autoScripts.supported || !isManagedOrEmpty) return;
        try {
          const schedRows = await client.command(['/system/scheduler/print']).catch(() => []);
          const existingSched = schedRows.find((s) => (s.name || '').trim() === autoScripts.schedulerName);
          const schedAttrs = [
            `=name=${autoScripts.schedulerName}`,
            '=interval=5m',
            '=comment=nw-auto-exp-cleaner',
            `=on-event=${autoScripts.cleanerScript}`,
          ];
          if (existingSched && existingSched['.id']) {
            await client.command(['/system/scheduler/set', `=.id=${existingSched['.id']}`, ...schedAttrs]);
          } else {
            await client.command(['/system/scheduler/add', ...schedAttrs]);
          }
        } catch {
          // Non-fatal: router user may not have scheduler write permission
        }
      };

      if (targetRow && targetRow['.id']) {
        await client.command(['/ip/hotspot/user/profile/set', `=.id=${targetRow['.id']}`, ...attrs]);
        await syncCleanerScheduler();
        return targetRow['.id'];
      }
      if (!existingDb && currentProfiles.some((p) => (p.name || '').trim() === name)) {
        throw new Error(`Profil '${name}' sudah terdaftar di MikroTik.`);
      }
      const addRes = await client.command(['/ip/hotspot/user/profile/add', ...attrs]);
      await syncCleanerScheduler();
      const retId = addRes[0]?.ret || '';
      if (retId) return retId;
      const refreshed = await client.command(['/ip/hotspot/user/profile/print', `?name=${name}`]).catch(() => []);
      return refreshed[0]?.['.id'] || '';
    }
  );

  const nowIso = new Date().toISOString();
  let profileId = existingDb?.id || 0;
  if (existingDb) {
    await db.run(
      `UPDATE hotspot_profiles SET
        mikrotik_id = $1, name = $2, rate_limit = $3, bandwidth_method = $4, parent_queue = $5,
        shared_users = $6, session_timeout = $7, idle_timeout = $8, keepalive_timeout = $9,
        status_autorefresh = $10, transparent_proxy = $11, mac_cookie_timeout = $12, address_pool = $13,
        validity = $14, validity_mode = $15, expired_mode = $16, selling_price = $17, cost_price = $18, lock_user = $19,
        on_login_script = $20, on_logout_script = $21, last_synced_at = $22, updated_at = CURRENT_TIMESTAMP
       WHERE id = $23`,
      [
        mikrotikId,
        name,
        rateLimit,
        payload.bandwidth_method || 'rate_limit',
        parentQueue,
        sharedUsers,
        sessionTimeout,
        idleTimeout,
        keepaliveTimeout,
        statusAutorefresh,
        payload.transparent_proxy ? 1 : 0,
        macCookieTimeout,
        addressPool,
        validity,
        validityMode,
        expiredMode,
        sellingPrice,
        costPrice,
        lockUser,
        onLogin,
        onLogout,
        nowIso,
        existingDb.id,
      ]
    );
  } else {
    const ins = await db.run(
      `INSERT INTO hotspot_profiles (
        router_id, mikrotik_id, name, rate_limit, bandwidth_method, parent_queue,
        shared_users, session_timeout, idle_timeout, keepalive_timeout, status_autorefresh,
        transparent_proxy, mac_cookie_timeout, address_pool, validity, validity_mode, expired_mode,
        selling_price, cost_price, lock_user, on_login_script, on_logout_script, last_synced_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
      [
        router.id,
        mikrotikId,
        name,
        rateLimit,
        payload.bandwidth_method || 'rate_limit',
        parentQueue,
        sharedUsers,
        sessionTimeout,
        idleTimeout,
        keepaliveTimeout,
        statusAutorefresh,
        payload.transparent_proxy ? 1 : 0,
        macCookieTimeout,
        addressPool,
        validity,
        validityMode,
        expiredMode,
        sellingPrice,
        costPrice,
        lockUser,
        onLogin,
        onLogout,
        nowIso,
      ]
    );
    profileId = ins.lastInsertId;
  }

  await logHotspotHistory({
    routerId: router.id,
    eventType: 'profile_change',
    profileName: name,
    summary: `${existingDb ? 'Memperbarui' : 'Menambahkan'} profil Hotspot '${name}' (Harga: Rp ${sellingPrice}) pada ${router.name}`,
    actor,
  });

  const saved = await db.queryOne('SELECT * FROM hotspot_profiles WHERE id = $1', [profileId]);
  return saved || { id: profileId, name };
}

export async function deleteHotspotProfileOnRouter(
  routerId: number,
  profileId: number,
  actor = 'system'
): Promise<void> {
  const router = await resolveHotspotRouter(routerId);
  const existing = await db.queryOne<{ id: number; mikrotik_id: string; name: string }>(
    'SELECT id, mikrotik_id, name FROM hotspot_profiles WHERE id = $1 AND router_id = $2',
    [profileId, router.id]
  );
  if (!existing) {
    throw new Error('Profil Hotspot tidak ditemukan.');
  }
  if (existing.name.toLowerCase() === 'default') {
    throw new Error('Profil bawaan "default" MikroTik tidak boleh dihapus.');
  }

  await runRouterCommand(router, '/ip/hotspot/user/profile/remove', actor, async (client) => {
    const rows = await client.command(['/ip/hotspot/user/profile/print']).catch(() => []);
    const target =
      (existing.mikrotik_id ? rows.find((r) => r['.id'] === existing.mikrotik_id) : undefined) ||
      rows.find((r) => (r.name || '').trim() === existing.name);
    if (target && target['.id']) {
      await client.command(['/ip/hotspot/user/profile/remove', `=.id=${target['.id']}`]);
    }
    try {
      const schedName = getSafeSchedulerName(existing.name);
      const schedRows = await client.command(['/system/scheduler/print']).catch(() => []);
      const schedTarget = schedRows.find((s) => (s.name || '').trim() === schedName);
      if (schedTarget && schedTarget['.id']) {
        await client.command(['/system/scheduler/remove', `=.id=${schedTarget['.id']}`]);
      }
    } catch {
      // Non-fatal
    }
  });

  await db.run('DELETE FROM hotspot_profiles WHERE id = $1', [existing.id]);
  await logHotspotHistory({
    routerId: router.id,
    eventType: 'profile_change',
    profileName: existing.name,
    summary: `Menghapus profil Hotspot '${existing.name}' dari MikroTik ${router.name}`,
    actor,
  });
}

export async function fetchMikrotikHotspotActiveSessions(
  routerId: number,
  actor = 'system'
): Promise<{
  routerId: number;
  routerName: string;
  sessions: HotspotLiveActiveRow[];
  totalBytesIn: number;
  totalBytesOut: number;
}> {
  const router = await resolveHotspotRouter(routerId);
  const data = await runRouterCommand(router, '/ip/hotspot/active/print', actor, async (client) => {
    const activeRows = await client.command(['/ip/hotspot/active/print']);
    const userRows = await client.command(['/ip/hotspot/user/print']).catch(() => []);
    return { activeRows, userRows };
  }, 1);

  const userProfileMap = new Map<string, string>();
  for (const u of data.userRows) {
    if (u.name) userProfileMap.set(u.name.trim(), u.profile || 'default');
  }

  let totalBytesIn = 0;
  let totalBytesOut = 0;

  const sessions: HotspotLiveActiveRow[] = data.activeRows.map((a) => {
    const username = (a.user || a.name || '').trim();
    const bIn = Number(a['bytes-in'] || 0) || 0;
    const bOut = Number(a['bytes-out'] || 0) || 0;
    totalBytesIn += bIn;
    totalBytesOut += bOut;
    return {
      mikrotikId: a['.id'] || '',
      username,
      address: a.address || '',
      macAddress: a['mac-address'] || '',
      server: a.server || 'all',
      profile: a.profile || userProfileMap.get(username) || 'default',
      uptime: a.uptime || '0s',
      sessionTimeLeft: a['session-time-left'] || '',
      idleTime: a['idle-time'] || '',
      bytesIn: bIn,
      bytesOut: bOut,
      packetsIn: Number(a['packets-in'] || 0) || 0,
      packetsOut: Number(a['packets-out'] || 0) || 0,
      loginBy: a['login-by'] || '',
    };
  });

  // Update active status/traffic snapshot in DB best-effort
  const activeNames = new Set(sessions.map((s) => s.username));
  const nowIso = new Date().toISOString();
  for (const s of sessions) {
    if (!s.username) continue;
    const dbRow = await db.queryOne<{
      id: number;
      first_used_at: string | null;
      expires_at: string | null;
      validity_text: string;
      validity_mode: string;
      status: string;
    }>(
      'SELECT id, first_used_at, expires_at, validity_text, validity_mode, status FROM hotspot_vouchers WHERE router_id = $1 AND username = $2',
      [router.id, s.username]
    );
    if (dbRow) {
      const firstUsed = dbRow.first_used_at || nowIso;
      const expiresAt = dbRow.expires_at || computeExpiresAtIso(firstUsed, dbRow.validity_text);
      const wasActive = dbRow.status === 'active';
      await db.run(
        `UPDATE hotspot_vouchers SET
          status = 'active',
          first_used_at = COALESCE(first_used_at, $1),
          expires_at = COALESCE(expires_at, $2),
          uptime_used = $3,
          bytes_in = CASE WHEN $4 > bytes_in THEN $4 ELSE bytes_in END,
          bytes_out = CASE WHEN $5 > bytes_out THEN $5 ELSE bytes_out END,
          mac_address = CASE WHEN $6 != '' THEN $6 ELSE mac_address END,
          last_ip = CASE WHEN $7 != '' THEN $7 ELSE last_ip END,
          updated_at = CURRENT_TIMESTAMP
         WHERE id = $8`,
        [firstUsed, expiresAt, s.uptime, s.bytesIn, s.bytesOut, s.macAddress, s.address, dbRow.id]
      );
      if (!wasActive) {
        await logHotspotHistory({
          routerId: router.id,
          voucherId: dbRow.id,
          eventType: 'login',
          username: s.username,
          profileName: s.profile,
          ipAddress: s.address,
          macAddress: s.macAddress,
          summary: `User Hotspot '${s.username}' login (${s.address || '-'} / ${s.macAddress || '-'})`,
          actor,
        });
      }
    }
  }

  // Mark previously active rows that are no longer online
  const prevActiveRows = await db.query<{
    id: number;
    username: string;
    profile_name: string;
    is_disabled: number;
    uptime_used: string;
    limit_uptime: string;
    bytes_in: number;
    bytes_out: number;
    limit_bytes_total: number;
    first_used_at: string | null;
    expires_at: string | null;
    validity_text: string;
  }>(
    `SELECT id, username, profile_name, is_disabled, uptime_used, limit_uptime,
            bytes_in, bytes_out, limit_bytes_total, first_used_at, expires_at, validity_text
     FROM hotspot_vouchers
     WHERE router_id = $1 AND status = 'active'`,
    [router.id]
  );

  for (const row of prevActiveRows) {
    if (!activeNames.has(row.username)) {
      const nextStatus = deriveVoucherStatus({
        isDisabled: Boolean(row.is_disabled),
        isActive: false,
        uptimeUsed: row.uptime_used,
        limitUptime: row.limit_uptime,
        bytesIn: Number(row.bytes_in || 0),
        bytesOut: Number(row.bytes_out || 0),
        limitBytesTotal: Number(row.limit_bytes_total || 0),
        firstUsedAt: row.first_used_at,
        expiresAt: row.expires_at,
        validityText: row.validity_text,
      });
      await db.run(
        `UPDATE hotspot_vouchers SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [nextStatus, row.id]
      );
    }
  }

  return {
    routerId: router.id,
    routerName: router.name,
    sessions,
    totalBytesIn,
    totalBytesOut,
  };
}

export async function disconnectHotspotActiveSession(
  routerId: number,
  params: { mikrotikId?: string; username?: string },
  actor = 'system'
): Promise<{ disconnectedCount: number }> {
  const router = await resolveHotspotRouter(routerId);
  const removedUsers = await runRouterCommand(router, '/ip/hotspot/active/remove', actor, async (client) => {
    const activeRows = await client.command(['/ip/hotspot/active/print']);
    const targets = activeRows.filter((a) => {
      if (params.mikrotikId && a['.id'] === params.mikrotikId) return true;
      if (params.username && (a.user || a.name || '').trim() === params.username.trim()) return true;
      return false;
    });
    const removed: Array<{ username: string; ip: string; mac: string }> = [];
    for (const t of targets) {
      if (t['.id']) {
        await client.command(['/ip/hotspot/active/remove', `=.id=${t['.id']}`]);
        removed.push({
          username: (t.user || t.name || '').trim(),
          ip: t.address || '',
          mac: t['mac-address'] || '',
        });
      }
    }
    return removed;
  });

  for (const item of removedUsers) {
    const dbRow = await db.queryOne<{
      id: number;
      profile_name: string;
      is_disabled: number;
      uptime_used: string;
      limit_uptime: string;
      bytes_in: number;
      bytes_out: number;
      limit_bytes_total: number;
      first_used_at: string | null;
      expires_at: string | null;
      validity_text: string;
    }>(
      'SELECT * FROM hotspot_vouchers WHERE router_id = $1 AND username = $2',
      [router.id, item.username]
    );
    if (dbRow) {
      const nextStatus = deriveVoucherStatus({
        isDisabled: Boolean(dbRow.is_disabled),
        isActive: false,
        uptimeUsed: dbRow.uptime_used,
        limitUptime: dbRow.limit_uptime,
        bytesIn: Number(dbRow.bytes_in || 0),
        bytesOut: Number(dbRow.bytes_out || 0),
        limitBytesTotal: Number(dbRow.limit_bytes_total || 0),
        firstUsedAt: dbRow.first_used_at,
        expiresAt: dbRow.expires_at,
        validityText: dbRow.validity_text,
      });
      await db.run('UPDATE hotspot_vouchers SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [
        nextStatus,
        dbRow.id,
      ]);
    }
    await logHotspotHistory({
      routerId: router.id,
      voucherId: dbRow?.id ?? null,
      eventType: 'disconnect',
      username: item.username,
      profileName: dbRow?.profile_name || '',
      ipAddress: item.ip,
      macAddress: item.mac,
      summary: `Memutus sesi Hotspot aktif '${item.username}' (${item.ip || '-'}) di ${router.name}`,
      actor,
    });
  }

  return { disconnectedCount: removedUsers.length };
}

export async function disconnectAllHotspotActiveSessions(
  routerId: number,
  actor = 'system'
): Promise<{ disconnectedCount: number }> {
  const router = await resolveHotspotRouter(routerId);
  const removedUsers = await runRouterCommand(router, '/ip/hotspot/active/remove (all)', actor, async (client) => {
    const activeRows = await client.command(['/ip/hotspot/active/print']);
    const removed: string[] = [];
    for (const t of activeRows) {
      if (t['.id']) {
        await client.command(['/ip/hotspot/active/remove', `=.id=${t['.id']}`]);
        removed.push((t.user || t.name || '').trim());
      }
    }
    return removed;
  });

  if (removedUsers.length > 0) {
    await db.run(
      `UPDATE hotspot_vouchers
       SET status = CASE WHEN is_disabled = 1 THEN 'disabled' WHEN first_used_at IS NOT NULL THEN 'used' ELSE 'available' END,
           updated_at = CURRENT_TIMESTAMP
       WHERE router_id = $1 AND status = 'active'`,
      [router.id]
    );
    await logHotspotHistory({
      routerId: router.id,
      eventType: 'disconnect',
      summary: `Memutus semua (${removedUsers.length}) sesi Hotspot aktif pada router ${router.name}`,
      details: { usernames: removedUsers },
      actor,
    });
  }

  return { disconnectedCount: removedUsers.length };
}

export async function syncHotspotUsersFromRouter(
  routerId: number,
  actor = 'system'
): Promise<{ synced: number; activeCount: number; updated: number; created: number }> {
  const router = await resolveHotspotRouter(routerId);
  const data = await runRouterCommand(router, '/ip/hotspot/user/print + /active/print', actor, async (client) => {
    const userRows = await client.command(['/ip/hotspot/user/print']);
    const activeRows = await client.command(['/ip/hotspot/active/print']).catch(() => []);
    return { userRows, activeRows };
  });

  const activeByUser = new Map<string, Record<string, string>>();
  for (const a of data.activeRows) {
    const uname = (a.user || a.name || '').trim();
    if (uname) activeByUser.set(uname, a);
  }

  const profiles = await db.query<{
    id: number;
    name: string;
    selling_price: number;
    validity: string;
    validity_mode: string;
    session_timeout: string;
    shared_users: number;
  }>(
    'SELECT id, name, selling_price, validity, validity_mode, session_timeout, shared_users FROM hotspot_profiles WHERE router_id = $1',
    [router.id]
  );
  const profileByName = new Map(profiles.map((p) => [p.name, p]));

  const nowIso = new Date().toISOString();
  let synced = 0;
  let created = 0;
  let updated = 0;

  for (const u of data.userRows) {
    const username = (u.name || '').trim();
    if (!username || username === 'default-trial') continue;
    const mikrotikId = u['.id'] || '';
    const profileName = (u.profile || 'default').trim();
    const profMeta = profileByName.get(profileName);
    const server = (u.server || 'all').trim();
    const password = u.password || '';
    const comment = u.comment || '';
    const limitUptime = u['limit-uptime'] || '';
    const limitBytesTotal = Number(u['limit-bytes-total'] || 0) || 0;
    const isDisabled = u.disabled === 'true' || u.disabled === 'yes';
    const activeRec = activeByUser.get(username);
    const isActive = Boolean(activeRec);
    const uptimeUsed = activeRec?.uptime || u.uptime || '0s';
    const bytesIn = Math.max(Number(u['bytes-in'] || 0) || 0, Number(activeRec?.['bytes-in'] || 0) || 0);
    const bytesOut = Math.max(Number(u['bytes-out'] || 0) || 0, Number(activeRec?.['bytes-out'] || 0) || 0);
    const macAddress = activeRec?.['mac-address'] || u['mac-address'] || '';
    const lastIp = activeRec?.address || '';

    const existing = await db.queryOne<{
      id: number;
      first_used_at: string | null;
      expires_at: string | null;
      validity_text: string;
      validity_mode: string;
      selling_price: number;
      created_at: string;
    }>('SELECT id, first_used_at, expires_at, validity_text, validity_mode, selling_price, created_at FROM hotspot_vouchers WHERE router_id = $1 AND username = $2', [
      router.id,
      username,
    ]);

    const usedSecs = parseRouterOsUptime(uptimeUsed);
    const hasUsage = isActive || usedSecs > 0 || bytesIn > 0 || bytesOut > 0;
    const validityMode = (existing?.validity_mode || profMeta?.validity_mode || 'first_login') as 'first_login' | 'since_created';
    const firstUsedAt = existing?.first_used_at || (hasUsage ? nowIso : null);
    const validityText = existing?.validity_text || profMeta?.validity || limitUptime;
    const expiresAt =
      existing?.expires_at ||
      (validityMode === 'since_created'
        ? computeExpiresAtIso(existing?.created_at || nowIso, validityText)
        : computeExpiresAtIso(firstUsedAt, validityText));

    const status = deriveVoucherStatus({
      isDisabled,
      isActive,
      uptimeUsed,
      limitUptime,
      bytesIn,
      bytesOut,
      limitBytesTotal,
      firstUsedAt,
      expiresAt,
      validityText,
    });

    const isSameUserPass = Boolean(password && password === username);

    if (existing) {
      await db.run(
        `UPDATE hotspot_vouchers SET
          mikrotik_id = $1,
          profile_id = COALESCE($2, profile_id),
          profile_name = $3,
          server = $4,
          password = CASE WHEN $5 != '' THEN $5 ELSE password END,
          comment = CASE WHEN $6 != '' THEN $6 ELSE comment END,
          limit_uptime = $7,
          limit_bytes_total = $8,
          is_disabled = $9,
          status = $10,
          first_used_at = COALESCE(first_used_at, $11),
          expires_at = COALESCE(expires_at, $12),
          uptime_used = $13,
          bytes_in = $14,
          bytes_out = $15,
          mac_address = CASE WHEN $16 != '' THEN $16 ELSE mac_address END,
          last_ip = CASE WHEN $17 != '' THEN $17 ELSE last_ip END,
          updated_at = CURRENT_TIMESTAMP
         WHERE id = $18`,
        [
          mikrotikId,
          profMeta?.id ?? null,
          profileName,
          server,
          password,
          comment,
          limitUptime,
          limitBytesTotal,
          isDisabled ? 1 : 0,
          status,
          firstUsedAt,
          expiresAt,
          uptimeUsed,
          bytesIn,
          bytesOut,
          macAddress,
          lastIp,
          existing.id,
        ]
      );
      updated++;
    } else {
      await db.run(
        `INSERT INTO hotspot_vouchers (
          router_id, profile_id, profile_name, mikrotik_id, source, server,
          username, password, same_user_pass, no_password, comment, limit_uptime, limit_bytes_total,
          selling_price, validity_text, validity_mode, session_timeout, shared_users,
          qr_token, status, is_disabled,
          first_used_at, expires_at, uptime_used, bytes_in, bytes_out, mac_address, last_ip, created_by
        ) VALUES ($1,$2,$3,$4,'mikrotik_sync',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
        [
          router.id,
          profMeta?.id ?? null,
          profileName,
          mikrotikId,
          server,
          username,
          password,
          isSameUserPass ? 1 : 0,
          password === '' ? 1 : 0,
          comment,
          limitUptime,
          limitBytesTotal,
          profMeta?.selling_price || 0,
          validityText,
          validityMode,
          profMeta?.session_timeout || limitUptime || '',
          Math.max(1, Number(profMeta?.shared_users || 1)),
          generateQrToken(),
          status,
          isDisabled ? 1 : 0,
          firstUsedAt,
          expiresAt,
          uptimeUsed,
          bytesIn,
          bytesOut,
          macAddress,
          lastIp,
          actor,
        ]
      );
      created++;
    }
    synced++;
  }

  await logHotspotHistory({
    routerId: router.id,
    eventType: 'sync',
    summary: `Sinkronisasi ${synced} user Hotspot dari MikroTik ${router.name} (${created} baru, ${updated} diperbarui)`,
    actor,
  });

  return { synced, activeCount: activeByUser.size, updated, created };
}

export async function createHotspotUsersBatchOnRouter(
  routerId: number,
  users: VoucherGenerateUserInput[],
  actor = 'system'
): Promise<{
  createdVouchers: Array<Record<string, unknown>>;
  skippedUsernames: string[];
}> {
  if (users.length === 0) {
    return { createdVouchers: [], skippedUsernames: [] };
  }

  const router = await resolveHotspotRouter(routerId);

  // 1. Check DB duplicates first
  const existingDbRows = await db.query<{ username: string }>(
    'SELECT username FROM hotspot_vouchers WHERE router_id = $1',
    [router.id]
  );
  const existingSet = new Set(existingDbRows.map((r) => r.username.toLowerCase()));

  const addedEntries = await runRouterCommand(router, '/ip/hotspot/user/add (batch)', actor, async (client) => {
    // 2. Check live MikroTik /ip/hotspot/user for duplicates BEFORE creating
    const liveUsers = await client.command(['/ip/hotspot/user/print']);
    for (const lu of liveUsers) {
      if (lu.name) existingSet.add(lu.name.trim().toLowerCase());
    }

    const toCreate: VoucherGenerateUserInput[] = [];
    const skipped: string[] = [];
    for (const u of users) {
      const lower = u.username.trim().toLowerCase();
      if (!lower || existingSet.has(lower)) {
        skipped.push(u.username);
      } else {
        existingSet.add(lower);
        toCreate.push(u);
      }
    }

    const results: Array<{ input: VoucherGenerateUserInput; mikrotikId: string }> = [];
    for (const item of toCreate) {
      const attrs = [
        '/ip/hotspot/user/add',
        `=name=${item.username}`,
        `=profile=${item.profileName || 'default'}`,
        `=server=${item.server || 'all'}`,
      ];
      if (!item.noPassword && item.password !== '') {
        attrs.push(`=password=${item.password}`);
      } else {
        attrs.push('=password=');
      }
      if (item.comment) attrs.push(`=comment=${item.comment}`);
      if (item.limitUptime) attrs.push(`=limit-uptime=${item.limitUptime}`);
      if (item.limitBytesTotal && item.limitBytesTotal > 0) {
        attrs.push(`=limit-bytes-total=${item.limitBytesTotal}`);
      }

      const addRes = await client.command(attrs);
      let mikrotikId = addRes[0]?.ret || '';
      if (!mikrotikId) {
        const lookup = await client.command(['/ip/hotspot/user/print', `?name=${item.username}`]).catch(() => []);
        mikrotikId = lookup[0]?.['.id'] || '';
      }
      results.push({ input: item, mikrotikId });
    }
    return { results, skipped };
  }, 1);

  const nowIso = new Date().toISOString();
  const createdIds: number[] = [];
  for (const { input, mikrotikId } of addedEntries.results) {
    const validityMode: 'first_login' | 'since_created' =
      input.validityMode === 'since_created' ? 'since_created' : 'first_login';
    const validityText = input.validityText || input.sessionTimeout || input.limitUptime || '';
    const initialExpiresAt =
      validityMode === 'since_created' ? computeExpiresAtIso(nowIso, validityText) : null;
    const sessionTimeout = input.sessionTimeout || input.limitUptime || '';
    const sharedUsers = Math.max(1, Number(input.sharedUsers || 1));

    const ins = await db.run(
      `INSERT INTO hotspot_vouchers (
        router_id, profile_id, profile_name, mikrotik_id, source, server,
        username, password, same_user_pass, is_pin, no_password, prefix, char_mode, generation_mode,
        comment, limit_uptime, limit_bytes_total, selling_price, validity_text,
        validity_mode, session_timeout, shared_users, expires_at,
        qr_token, status, is_disabled, batch_code, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,'available',0,$25,$26)`,
      [
        router.id,
        input.profileId ?? null,
        input.profileName || 'default',
        mikrotikId,
        input.source || 'generator',
        input.server || 'all',
        input.username,
        input.noPassword ? '' : input.password,
        input.sameUserPass ? 1 : 0,
        input.isPin ? 1 : 0,
        input.noPassword ? 1 : 0,
        input.prefix || '',
        input.charMode || 'mixed',
        input.generationMode || 'random',
        input.comment || '',
        input.limitUptime || '',
        Math.max(0, Number(input.limitBytesTotal || 0)),
        Math.max(0, Math.round(Number(input.sellingPrice || 0))),
        validityText,
        validityMode,
        sessionTimeout,
        sharedUsers,
        initialExpiresAt,
        generateQrToken(),
        input.batchCode || '',
        actor,
      ]
    );
    createdIds.push(ins.lastInsertId);
  }

  if (createdIds.length > 0) {
    await logHotspotHistory({
      routerId: router.id,
      eventType: addedEntries.results[0]?.input.source === 'manual' ? 'user_change' : 'generate',
      profileName: addedEntries.results[0]?.input.profileName || '',
      summary: `Membuat ${createdIds.length} user/voucher Hotspot (profil: ${addedEntries.results[0]?.input.profileName || 'default'}, batch: ${addedEntries.results[0]?.input.batchCode || '-'}) di ${router.name}`,
      details: { batchCode: addedEntries.results[0]?.input.batchCode, count: createdIds.length },
      actor,
    });
  }

  const createdVouchers: Array<Record<string, unknown>> = [];
  if (createdIds.length > 0) {
    const placeholders = createdIds.map((_, i) => `$${i + 1}`).join(',');
    const rows = await db.query(
      `SELECT v.*, r.name as router_name
       FROM hotspot_vouchers v
       JOIN routers r ON r.id = v.router_id
       WHERE v.id IN (${placeholders})
       ORDER BY v.id ASC`,
      createdIds
    );
    createdVouchers.push(...rows);
  }

  return {
    createdVouchers,
    skippedUsernames: addedEntries.skipped,
  };
}

export async function updateHotspotUserOnRouter(
  voucherId: number,
  updates: {
    password?: string;
    no_password?: boolean;
    profile_name?: string;
    server?: string;
    comment?: string;
    limit_uptime?: string;
    limit_bytes_total?: number;
    disabled?: boolean;
    selling_price?: number;
  },
  actor = 'system'
): Promise<Record<string, unknown>> {
  const existing = await db.queryOne<{
    id: number;
    router_id: number;
    mikrotik_id: string;
    username: string;
    password: string;
    no_password: number;
    profile_id: number | null;
    profile_name: string;
    server: string;
    comment: string;
    limit_uptime: string;
    limit_bytes_total: number;
    is_disabled: number;
    selling_price: number;
    uptime_used: string;
    bytes_in: number;
    bytes_out: number;
    first_used_at: string | null;
    expires_at: string | null;
    validity_text: string;
    status: string;
  }>('SELECT * FROM hotspot_vouchers WHERE id = $1', [voucherId]);

  if (!existing) {
    throw new Error('Voucher / user Hotspot tidak ditemukan.');
  }
  const router = await resolveHotspotRouter(existing.router_id);

  const nextProfileName = updates.profile_name !== undefined ? String(updates.profile_name).trim() || 'default' : existing.profile_name;
  const profRow = await db.queryOne<{ id: number; selling_price: number; validity: string }>(
    'SELECT id, selling_price, validity FROM hotspot_profiles WHERE router_id = $1 AND name = $2',
    [router.id, nextProfileName]
  );
  const nextServer = updates.server !== undefined ? String(updates.server).trim() || 'all' : existing.server;
  const nextNoPassword = updates.no_password !== undefined ? Boolean(updates.no_password) : Boolean(existing.no_password);
  const nextPassword = nextNoPassword
    ? ''
    : updates.password !== undefined
      ? String(updates.password)
      : existing.password;
  const nextComment = updates.comment !== undefined ? String(updates.comment) : existing.comment;
  const nextLimitUptime = updates.limit_uptime !== undefined ? String(updates.limit_uptime).trim() : existing.limit_uptime;
  const nextLimitBytes =
    updates.limit_bytes_total !== undefined
      ? Math.max(0, Number(updates.limit_bytes_total || 0))
      : Number(existing.limit_bytes_total || 0);
  const nextDisabled = updates.disabled !== undefined ? Boolean(updates.disabled) : Boolean(existing.is_disabled);
  const nextPrice =
    updates.selling_price !== undefined
      ? Math.max(0, Math.round(Number(updates.selling_price)))
      : existing.selling_price;

  await runRouterCommand(router, '/ip/hotspot/user/set', actor, async (client) => {
    const userRows = await client.command(['/ip/hotspot/user/print', `?name=${existing.username}`]);
    const target = userRows.find((u) => (u.name || '').trim() === existing.username);
    if (!target || !target['.id']) {
      throw new Error(`User '${existing.username}' tidak ditemukan di MikroTik ${router.name}.`);
    }

    const attrs = [
      '/ip/hotspot/user/set',
      `=.id=${target['.id']}`,
      `=profile=${nextProfileName}`,
      `=server=${nextServer}`,
      `=password=${nextPassword}`,
      `=comment=${nextComment}`,
      `=disabled=${nextDisabled ? 'yes' : 'no'}`,
    ];
    if (nextLimitUptime) attrs.push(`=limit-uptime=${nextLimitUptime}`);
    else attrs.push('=limit-uptime=');
    if (nextLimitBytes > 0) attrs.push(`=limit-bytes-total=${nextLimitBytes}`);
    else attrs.push('=limit-bytes-total=0');

    await client.command(attrs);

    // Kick active session if disabled
    if (nextDisabled) {
      const actives = await client.command(['/ip/hotspot/active/print']).catch(() => []);
      for (const a of actives) {
        if ((a.user || a.name || '').trim() === existing.username && a['.id']) {
          await client.command(['/ip/hotspot/active/remove', `=.id=${a['.id']}`]).catch(() => {});
        }
      }
    }
  });

  const nextStatus = deriveVoucherStatus({
    isDisabled: nextDisabled,
    isActive: !nextDisabled && existing.status === 'active',
    uptimeUsed: existing.uptime_used,
    limitUptime: nextLimitUptime,
    bytesIn: Number(existing.bytes_in || 0),
    bytesOut: Number(existing.bytes_out || 0),
    limitBytesTotal: nextLimitBytes,
    firstUsedAt: existing.first_used_at,
    expiresAt: existing.expires_at,
    validityText: profRow?.validity || existing.validity_text,
  });

  await db.run(
    `UPDATE hotspot_vouchers SET
      profile_id = $1,
      profile_name = $2,
      server = $3,
      password = $4,
      no_password = $5,
      comment = $6,
      limit_uptime = $7,
      limit_bytes_total = $8,
      is_disabled = $9,
      selling_price = $10,
      status = $11,
      updated_at = CURRENT_TIMESTAMP
     WHERE id = $12`,
    [
      profRow?.id ?? existing.profile_id,
      nextProfileName,
      nextServer,
      nextPassword,
      nextNoPassword ? 1 : 0,
      nextComment,
      nextLimitUptime,
      nextLimitBytes,
      nextDisabled ? 1 : 0,
      nextPrice,
      nextStatus,
      existing.id,
    ]
  );

  await logHotspotHistory({
    routerId: router.id,
    voucherId: existing.id,
    eventType: 'user_change',
    username: existing.username,
    profileName: nextProfileName,
    summary: `Memperbarui user/voucher '${existing.username}' (profil: ${nextProfileName}, status: ${nextDisabled ? 'disabled' : nextStatus})`,
    actor,
  });

  const updatedRow = await db.queryOne('SELECT * FROM hotspot_vouchers WHERE id = $1', [existing.id]);
  return updatedRow || { id: existing.id };
}

export async function resetHotspotUserCountersOnRouter(
  voucherId: number,
  actor = 'system'
): Promise<Record<string, unknown>> {
  const existing = await db.queryOne<{
    id: number;
    router_id: number;
    username: string;
    profile_name: string;
    is_disabled: number;
    validity_mode: string;
    validity_text: string;
    session_timeout: string;
    limit_uptime: string;
  }>(
    'SELECT id, router_id, username, profile_name, is_disabled, validity_mode, validity_text, session_timeout, limit_uptime FROM hotspot_vouchers WHERE id = $1',
    [voucherId]
  );

  if (!existing) {
    throw new Error('Voucher / user Hotspot tidak ditemukan.');
  }
  const router = await resolveHotspotRouter(existing.router_id);

  await runRouterCommand(router, '/ip/hotspot/user/reset-counters', actor, async (client) => {
    const userRows = await client.command(['/ip/hotspot/user/print', `?name=${existing.username}`]);
    const target = userRows.find((u) => (u.name || '').trim() === existing.username);
    if (target && target['.id']) {
      // Kick active session first so counters stay zeroed
      const actives = await client.command(['/ip/hotspot/active/print']).catch(() => []);
      for (const a of actives) {
        if ((a.user || a.name || '').trim() === existing.username && a['.id']) {
          await client.command(['/ip/hotspot/active/remove', `=.id=${a['.id']}`]).catch(() => {});
        }
      }
      await client.command(['/ip/hotspot/user/reset-counters', `=.id=${target['.id']}`]);
    }
  });

  const nextStatus = existing.is_disabled ? 'disabled' : 'available';
  const nextExpiresAt =
    existing.validity_mode === 'since_created'
      ? computeExpiresAtIso(
          new Date().toISOString(),
          existing.validity_text || existing.session_timeout || existing.limit_uptime || ''
        )
      : null;

  await db.run(
    `UPDATE hotspot_vouchers SET
      status = $1,
      first_used_at = NULL,
      expires_at = $2,
      uptime_used = '0s',
      bytes_in = 0,
      bytes_out = 0,
      mac_address = '',
      last_ip = '',
      updated_at = CURRENT_TIMESTAMP
     WHERE id = $3`,
    [nextStatus, nextExpiresAt, existing.id]
  );

  await logHotspotHistory({
    routerId: router.id,
    voucherId: existing.id,
    eventType: 'reset',
    username: existing.username,
    profileName: existing.profile_name,
    summary: `Reset counter & status voucher/user '${existing.username}' menjadi tersedia pada ${router.name}`,
    actor,
  });

  const row = await db.queryOne('SELECT * FROM hotspot_vouchers WHERE id = $1', [existing.id]);
  return row || { id: existing.id };
}

export async function deleteHotspotUserOnRouter(
  voucherId: number,
  actor = 'system'
): Promise<void> {
  const existing = await db.queryOne<{
    id: number;
    router_id: number;
    username: string;
    profile_name: string;
  }>('SELECT id, router_id, username, profile_name FROM hotspot_vouchers WHERE id = $1', [voucherId]);

  if (!existing) {
    throw new Error('Voucher / user Hotspot tidak ditemukan.');
  }
  const router = await resolveHotspotRouter(existing.router_id);

  await runRouterCommand(router, '/ip/hotspot/user/remove', actor, async (client) => {
    const actives = await client.command(['/ip/hotspot/active/print']).catch(() => []);
    for (const a of actives) {
      if ((a.user || a.name || '').trim() === existing.username && a['.id']) {
        await client.command(['/ip/hotspot/active/remove', `=.id=${a['.id']}`]).catch(() => {});
      }
    }
    const userRows = await client.command(['/ip/hotspot/user/print', `?name=${existing.username}`]).catch(() => []);
    const target = userRows.find((u) => (u.name || '').trim() === existing.username);
    if (target && target['.id']) {
      await client.command(['/ip/hotspot/user/remove', `=.id=${target['.id']}`]);
    }
  });

  await db.run('DELETE FROM hotspot_vouchers WHERE id = $1', [existing.id]);
  await logHotspotHistory({
    routerId: router.id,
    eventType: 'delete',
    username: existing.username,
    profileName: existing.profile_name,
    summary: `Menghapus user/voucher Hotspot '${existing.username}' dari MikroTik ${router.name} & database`,
    actor,
  });
}
