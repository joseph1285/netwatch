import { db } from '../db/index.ts';
import { escapeTelegramHtml, sendTelegramMessageToChannels } from '../engine/notifications.ts';
import { syncCustomersMikrotikStatus } from './mikrotikBillingAdapter.ts';

export interface CustomerOfflineAlertSettings {
  id: number;
  enabled: boolean;
  channel_id: number | null;
  monitor_pppoe: boolean;
  monitor_static_ip: boolean;
  notify_recovery: boolean;
  ignore_isolated: boolean;
  auto_sync_mikrotik: boolean;
  grace_period_minutes: number;
  cooldown_minutes: number;
  mass_outage_threshold: number;
  check_interval_seconds: number;
  last_check_at: string | null;
  last_error: string;
  updated_at: string;
}

interface RawSettingsRow {
  id: number;
  enabled: number | boolean;
  channel_id: number | null;
  monitor_pppoe: number | boolean;
  monitor_static_ip: number | boolean;
  notify_recovery: number | boolean;
  ignore_isolated: number | boolean;
  auto_sync_mikrotik: number | boolean;
  grace_period_minutes: number;
  cooldown_minutes: number;
  mass_outage_threshold: number;
  check_interval_seconds: number;
  last_check_at: string | null;
  last_error: string;
  updated_at: string;
}

interface MonitoredCustomerRow {
  customer_id: number;
  customer_code: string;
  full_name: string;
  status: string;
  connection_status: string;
  area: string;
  service_type: string;
  pppoe_username: string;
  ip_address: string;
  router_name: string;
  odp_name: string;
}

interface AlertStateRow {
  customer_id: number;
  last_status: string;
  offline_since_at: string | null;
  alerted_at: string | null;
}

export interface OfflineEvalResult {
  checkedCount: number;
  offlineAlertsSent: number;
  recoveryAlertsSent: number;
  massOutageTriggered: boolean;
  massRecoveryTriggered: boolean;
  errors: string[];
  checkedAt: string;
}

let offlineCheckInFlight = false;
let lastAutoCheckRunMs = 0;

function serializeSettings(row: RawSettingsRow): CustomerOfflineAlertSettings {
  return {
    id: row.id,
    enabled: Boolean(row.enabled),
    channel_id: row.channel_id ? Number(row.channel_id) : null,
    monitor_pppoe: Boolean(row.monitor_pppoe),
    monitor_static_ip: Boolean(row.monitor_static_ip),
    notify_recovery: Boolean(row.notify_recovery),
    ignore_isolated: Boolean(row.ignore_isolated),
    auto_sync_mikrotik: Boolean(row.auto_sync_mikrotik),
    grace_period_minutes: Number(row.grace_period_minutes || 3),
    cooldown_minutes: Number(row.cooldown_minutes || 0),
    mass_outage_threshold: Number(row.mass_outage_threshold || 5),
    check_interval_seconds: Number(row.check_interval_seconds || 60),
    last_check_at: row.last_check_at || null,
    last_error: row.last_error || '',
    updated_at: row.updated_at || '',
  };
}

export async function getCustomerOfflineAlertSettings(): Promise<CustomerOfflineAlertSettings> {
  let row = await db.queryOne<RawSettingsRow>(
    'SELECT * FROM customer_offline_alert_settings WHERE id = 1'
  );
  if (!row) {
    await db.run('INSERT INTO customer_offline_alert_settings (id) VALUES (1)');
    row = await db.queryOne<RawSettingsRow>(
      'SELECT * FROM customer_offline_alert_settings WHERE id = 1'
    );
  }
  if (!row) {
    return {
      id: 1,
      enabled: false,
      channel_id: null,
      monitor_pppoe: true,
      monitor_static_ip: true,
      notify_recovery: true,
      ignore_isolated: true,
      auto_sync_mikrotik: true,
      grace_period_minutes: 3,
      cooldown_minutes: 0,
      mass_outage_threshold: 5,
      check_interval_seconds: 60,
      last_check_at: null,
      last_error: '',
      updated_at: new Date().toISOString(),
    };
  }
  return serializeSettings(row);
}

export async function updateCustomerOfflineAlertSettings(
  patch: Partial<CustomerOfflineAlertSettings>
): Promise<CustomerOfflineAlertSettings> {
  const cur = await getCustomerOfflineAlertSettings();

  const channelId =
    patch.channel_id === undefined
      ? cur.channel_id
      : patch.channel_id === null || Number(patch.channel_id) <= 0
        ? null
        : Number(patch.channel_id);

  if (channelId !== null) {
    const ch = await db.queryOne<{ id: number; channel_type: string }>(
      `SELECT id, channel_type FROM notification_channels WHERE id = $1 AND channel_type = 'telegram'`,
      [channelId]
    );
    if (!ch) {
      throw new Error('Channel Telegram yang dipilih tidak ditemukan');
    }
  }

  const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : cur.enabled ? 1 : 0;
  const monitorPppoe =
    patch.monitor_pppoe !== undefined ? (patch.monitor_pppoe ? 1 : 0) : cur.monitor_pppoe ? 1 : 0;
  const monitorStatic =
    patch.monitor_static_ip !== undefined
      ? patch.monitor_static_ip
        ? 1
        : 0
      : cur.monitor_static_ip
        ? 1
        : 0;
  const notifyRecovery =
    patch.notify_recovery !== undefined ? (patch.notify_recovery ? 1 : 0) : cur.notify_recovery ? 1 : 0;
  const ignoreIsolated =
    patch.ignore_isolated !== undefined ? (patch.ignore_isolated ? 1 : 0) : cur.ignore_isolated ? 1 : 0;
  const autoSync =
    patch.auto_sync_mikrotik !== undefined
      ? patch.auto_sync_mikrotik
        ? 1
        : 0
      : cur.auto_sync_mikrotik
        ? 1
        : 0;
  const graceMin = Math.min(60, Math.max(0, Math.round(Number(patch.grace_period_minutes ?? cur.grace_period_minutes))));
  const cooldownMin = Math.min(1440, Math.max(0, Math.round(Number(patch.cooldown_minutes ?? cur.cooldown_minutes))));
  const massThreshold = Math.min(200, Math.max(2, Math.round(Number(patch.mass_outage_threshold ?? cur.mass_outage_threshold))));
  const intervalSec = Math.min(600, Math.max(30, Math.round(Number(patch.check_interval_seconds ?? cur.check_interval_seconds))));

  await db.run(
    `UPDATE customer_offline_alert_settings
     SET enabled = $1,
         channel_id = $2,
         monitor_pppoe = $3,
         monitor_static_ip = $4,
         notify_recovery = $5,
         ignore_isolated = $6,
         auto_sync_mikrotik = $7,
         grace_period_minutes = $8,
         cooldown_minutes = $9,
         mass_outage_threshold = $10,
         check_interval_seconds = $11,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [
      enabled,
      channelId,
      monitorPppoe,
      monitorStatic,
      notifyRecovery,
      ignoreIsolated,
      autoSync,
      graceMin,
      cooldownMin,
      massThreshold,
      intervalSec,
    ]
  );

  return getCustomerOfflineAlertSettings();
}

function formatDurationIndo(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec} detik`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin} menit`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours < 24) return mins > 0 ? `${hours} jam ${mins} menit` : `${hours} jam`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days} hari ${remHours} jam` : `${days} hari`;
}

function formatTimeIndo(isoOrMs: string | number): string {
  const d = new Date(isoOrMs);
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatServiceLabel(serviceType: string): string {
  if (serviceType === 'static_ip') return 'IP Static';
  if (serviceType === 'pppoe') return 'PPPoE';
  return serviceType;
}

function formatSingleOfflineMessage(c: MonitoredCustomerRow, offlineSinceIso: string): string {
  const lines = [
    `🔴 <b>PELANGGAN OFFLINE</b>`,
    ``,
    `<b>Nama:</b> ${escapeTelegramHtml(c.full_name)} (${escapeTelegramHtml(c.customer_code)})`,
    `<b>Layanan:</b> ${escapeTelegramHtml(formatServiceLabel(c.service_type))}`,
    `<b>Akun / IP:</b> <code>${escapeTelegramHtml(c.service_type === 'static_ip' ? c.ip_address || '-' : c.pppoe_username || c.ip_address || '-')}</code>`,
  ];
  if (c.router_name) lines.push(`<b>Router:</b> ${escapeTelegramHtml(c.router_name)}`);
  if (c.area) lines.push(`<b>Area:</b> ${escapeTelegramHtml(c.area)}`);
  if (c.odp_name) lines.push(`<b>ODP:</b> ${escapeTelegramHtml(c.odp_name)}`);
  lines.push(`<b>Offline sejak:</b> ${escapeTelegramHtml(formatTimeIndo(offlineSinceIso))}`);
  return lines.join('\n');
}

function formatMassOutageMessage(
  items: Array<{ customer: MonitoredCustomerRow; offlineSinceIso: string }>,
  checkedAtIso: string
): string {
  const pppoeCount = items.filter((i) => i.customer.service_type === 'pppoe').length;
  const staticCount = items.filter((i) => i.customer.service_type === 'static_ip').length;
  const maxShow = 25;
  const head = [
    `🚨 <b>GANGGUAN MASSAL: ${items.length} Pelanggan Offline</b>`,
    `<b>Rincian:</b> ${pppoeCount} PPPoE · ${staticCount} IP Static`,
    `<b>Waktu deteksi:</b> ${escapeTelegramHtml(formatTimeIndo(checkedAtIso))}`,
    ``,
    `<b>Daftar pelanggan terdampak:</b>`,
  ];
  const body = items.slice(0, maxShow).map(({ customer: c }, idx) => {
    const idStr = c.service_type === 'static_ip' ? c.ip_address || '-' : c.pppoe_username || '-';
    const loc = c.odp_name || c.area || c.router_name || '';
    return `${idx + 1}. <b>${escapeTelegramHtml(c.full_name)}</b> (${escapeTelegramHtml(formatServiceLabel(c.service_type))} · <code>${escapeTelegramHtml(idStr)}</code>)${loc ? ` — ${escapeTelegramHtml(loc)}` : ''}`;
  });
  if (items.length > maxShow) {
    body.push(`<i>...dan ${items.length - maxShow} pelanggan lainnya.</i>`);
  }
  return [...head, ...body].join('\n');
}

function formatSingleRecoveryMessage(c: MonitoredCustomerRow, durationMs: number, recoveredAtIso: string): string {
  const lines = [
    `🟢 <b>PELANGGAN KEMBALI ONLINE</b>`,
    ``,
    `<b>Nama:</b> ${escapeTelegramHtml(c.full_name)} (${escapeTelegramHtml(c.customer_code)})`,
    `<b>Layanan:</b> ${escapeTelegramHtml(formatServiceLabel(c.service_type))}`,
    `<b>Akun / IP:</b> <code>${escapeTelegramHtml(c.service_type === 'static_ip' ? c.ip_address || '-' : c.pppoe_username || c.ip_address || '-')}</code>`,
  ];
  if (c.router_name) lines.push(`<b>Router:</b> ${escapeTelegramHtml(c.router_name)}`);
  lines.push(`<b>Durasi offline:</b> ${escapeTelegramHtml(formatDurationIndo(durationMs))}`);
  lines.push(`<b>Kembali online:</b> ${escapeTelegramHtml(formatTimeIndo(recoveredAtIso))}`);
  return lines.join('\n');
}

function formatMassRecoveryMessage(
  items: Array<{ customer: MonitoredCustomerRow; durationMs: number }>,
  recoveredAtIso: string
): string {
  const maxShow = 25;
  const head = [
    `🟢 <b>RECOVERY MASSAL: ${items.length} Pelanggan Kembali Online</b>`,
    `<b>Waktu:</b> ${escapeTelegramHtml(formatTimeIndo(recoveredAtIso))}`,
    ``,
  ];
  const body = items.slice(0, maxShow).map(({ customer: c, durationMs }, idx) => {
    return `${idx + 1}. <b>${escapeTelegramHtml(c.full_name)}</b> (${escapeTelegramHtml(formatServiceLabel(c.service_type))}) — down ${escapeTelegramHtml(formatDurationIndo(durationMs))}`;
  });
  if (items.length > maxShow) {
    body.push(`<i>...dan ${items.length - maxShow} pelanggan lainnya.</i>`);
  }
  return [...head, ...body].join('\n');
}

async function upsertState(
  customerId: number,
  lastStatus: string,
  offlineSinceAt: string | null,
  alertedAt: string | null,
  exists: boolean
): Promise<void> {
  if (exists) {
    await db.run(
      `UPDATE customer_offline_alert_state
       SET last_status = $1, offline_since_at = $2, alerted_at = $3, updated_at = CURRENT_TIMESTAMP
       WHERE customer_id = $4`,
      [lastStatus, offlineSinceAt, alertedAt, customerId]
    );
  } else {
    await db.run(
      `INSERT INTO customer_offline_alert_state (customer_id, last_status, offline_since_at, alerted_at)
       VALUES ($1, $2, $3, $4)`,
      [customerId, lastStatus, offlineSinceAt, alertedAt]
    );
  }
}

export async function fetchMonitoredCustomers(
  settings: CustomerOfflineAlertSettings
): Promise<MonitoredCustomerRow[]> {
  const allowedTypes: string[] = [];
  if (settings.monitor_pppoe) allowedTypes.push('pppoe');
  if (settings.monitor_static_ip) allowedTypes.push('static_ip');
  if (allowedTypes.length === 0) return [];

  const placeholders = allowedTypes.map((_, i) => `$${i + 1}`).join(',');
  const ignoredStatuses = settings.ignore_isolated
    ? `AND c.status NOT IN ('isolated', 'inactive', 'terminated', 'suspended')`
    : `AND c.status NOT IN ('inactive', 'terminated', 'suspended')`;

  return db.query<MonitoredCustomerRow>(
    `SELECT c.id as customer_id,
            COALESCE(c.customer_code, '') as customer_code,
            COALESCE(c.full_name, '') as full_name,
            COALESCE(c.status, 'active') as status,
            COALESCE(c.connection_status, 'unknown') as connection_status,
            COALESCE(c.area, '') as area,
            cs.service_type,
            COALESCE(cs.pppoe_username, '') as pppoe_username,
            COALESCE(cs.ip_address, '') as ip_address,
            COALESCE(r.name, '') as router_name,
            COALESCE(odp.name, '') as odp_name
     FROM customers c
     JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN routers r ON r.id = cs.router_id
     LEFT JOIN fiber_odps odp ON odp.id = c.odp_id
     WHERE c.is_deleted = 0
       AND cs.service_type IN (${placeholders})
       ${ignoredStatuses}
     ORDER BY c.id ASC`,
    allowedTypes
  );
}

export async function evaluateCustomerOfflineAlerts(options?: {
  nowMs?: number;
  forceSend?: boolean;
}): Promise<OfflineEvalResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const settings = await getCustomerOfflineAlertSettings();

  const evalResult: OfflineEvalResult = {
    checkedCount: 0,
    offlineAlertsSent: 0,
    recoveryAlertsSent: 0,
    massOutageTriggered: false,
    massRecoveryTriggered: false,
    errors: [],
    checkedAt: nowIso,
  };

  if (!settings.enabled && !options?.forceSend) {
    return evalResult;
  }

  const customers = await fetchMonitoredCustomers(settings);
  evalResult.checkedCount = customers.length;

  const states = await db.query<AlertStateRow>('SELECT * FROM customer_offline_alert_state');
  const stateMap = new Map(states.map((s) => [s.customer_id, s]));
  const activeCustomerIds = new Set(customers.map((c) => c.customer_id));

  // Clear state for customers no longer monitored (e.g. switched to isolated/inactive)
  for (const s of states) {
    if (!activeCustomerIds.has(s.customer_id) && (s.offline_since_at || s.alerted_at)) {
      await upsertState(s.customer_id, s.last_status, null, null, true);
    }
  }

  const graceMs = Math.max(0, Number(settings.grace_period_minutes || 0)) * 60_000;
  const cooldownMs = Math.max(0, Number(settings.cooldown_minutes || 0)) * 60_000;
  const massThreshold = Math.max(2, Number(settings.mass_outage_threshold || 5));

  const dueOffline: Array<{ customer: MonitoredCustomerRow; offlineSinceIso: string; hasRow: boolean }> = [];
  const dueRecoveries: Array<{ customer: MonitoredCustomerRow; durationMs: number; hasRow: boolean }> = [];

  for (const c of customers) {
    const prev = stateMap.get(c.customer_id);
    const hasRow = Boolean(prev);
    const curStatus = String(c.connection_status || 'unknown').toLowerCase();

    // First-time baseline: record current status silently to avoid flooding Telegram on initial enable
    if (!prev) {
      if (curStatus === 'offline') {
        await upsertState(c.customer_id, 'offline', nowIso, nowIso, false);
      } else {
        await upsertState(c.customer_id, curStatus, null, null, false);
      }
      continue;
    }

    if (curStatus === 'online') {
      if (prev.last_status === 'offline') {
        const sinceMs = prev.offline_since_at ? Date.parse(prev.offline_since_at) : nowMs;
        const durationSec = Number.isFinite(sinceMs) ? Math.max(0, Math.floor((nowMs - sinceMs) / 1000)) : 0;
        await db
          .run(
            `INSERT INTO customer_connection_events (customer_id, service_type, event_type, duration_seconds, router_name, created_at)
             VALUES ($1, $2, 'online', $3, $4, $5)`,
            [c.customer_id, c.service_type || 'pppoe', durationSec, c.router_name || '', nowIso]
          )
          .catch(() => {});
      }
      if (prev.alerted_at && settings.notify_recovery) {
        const sinceMs = prev.offline_since_at ? Date.parse(prev.offline_since_at) : Date.parse(prev.alerted_at);
        const durationMs = Number.isFinite(sinceMs) ? Math.max(0, nowMs - sinceMs) : 0;
        dueRecoveries.push({ customer: c, durationMs, hasRow });
      }
      if (prev.last_status !== 'online' || prev.offline_since_at !== null || prev.alerted_at !== null) {
        await upsertState(c.customer_id, 'online', null, null, hasRow);
      }
      continue;
    }

    if (curStatus === 'offline') {
      const offlineSinceIso = prev.offline_since_at || nowIso;
      const offlineSinceMs = Date.parse(offlineSinceIso);
      const elapsedOfflineMs = Number.isFinite(offlineSinceMs) ? nowMs - offlineSinceMs : 0;

      if (!prev.offline_since_at) {
        if (prev.last_status !== 'offline') {
          await db
            .run(
              `INSERT INTO customer_connection_events (customer_id, service_type, event_type, duration_seconds, router_name, created_at)
               VALUES ($1, $2, 'offline', 0, $3, $4)`,
              [c.customer_id, c.service_type || 'pppoe', c.router_name || '', nowIso]
            )
            .catch(() => {});
        }
        await upsertState(c.customer_id, 'offline', offlineSinceIso, prev.alerted_at, hasRow);
        // If grace period is 0, allow immediate alerting on next check or now
        if (graceMs > 0) continue;
      }

      if (!prev.alerted_at) {
        if (elapsedOfflineMs >= graceMs) {
          dueOffline.push({ customer: c, offlineSinceIso, hasRow });
        }
      } else if (cooldownMs > 0) {
        const lastAlertMs = Date.parse(prev.alerted_at);
        if (Number.isFinite(lastAlertMs) && nowMs - lastAlertMs >= cooldownMs) {
          dueOffline.push({ customer: c, offlineSinceIso, hasRow });
        }
      }
      continue;
    }

    if (prev.last_status !== curStatus) {
      await upsertState(c.customer_id, curStatus, prev.offline_since_at, prev.alerted_at, hasRow);
    }
  }

  // Send offline alerts (combined if >= massThreshold)
  if (dueOffline.length > 0) {
    if (dueOffline.length >= massThreshold) {
      evalResult.massOutageTriggered = true;
      const html = formatMassOutageMessage(dueOffline, nowIso);
      const sendRes = await sendTelegramMessageToChannels({
        channelId: settings.channel_id,
        htmlText: html,
      });
      evalResult.offlineAlertsSent += sendRes.sentCount > 0 ? dueOffline.length : 0;
      evalResult.errors.push(...sendRes.errors);
      if (sendRes.sentCount > 0) {
        for (const item of dueOffline) {
          await upsertState(item.customer.customer_id, 'offline', item.offlineSinceIso, nowIso, item.hasRow);
        }
      }
    } else {
      for (const item of dueOffline) {
        const html = formatSingleOfflineMessage(item.customer, item.offlineSinceIso);
        const sendRes = await sendTelegramMessageToChannels({
          channelId: settings.channel_id,
          htmlText: html,
        });
        evalResult.errors.push(...sendRes.errors);
        if (sendRes.sentCount > 0) {
          evalResult.offlineAlertsSent++;
          await upsertState(item.customer.customer_id, 'offline', item.offlineSinceIso, nowIso, item.hasRow);
        }
      }
    }
  }

  // Send recovery alerts (combined if >= massThreshold)
  if (dueRecoveries.length > 0) {
    if (dueRecoveries.length >= massThreshold) {
      evalResult.massRecoveryTriggered = true;
      const html = formatMassRecoveryMessage(dueRecoveries, nowIso);
      const sendRes = await sendTelegramMessageToChannels({
        channelId: settings.channel_id,
        htmlText: html,
      });
      evalResult.recoveryAlertsSent += sendRes.sentCount > 0 ? dueRecoveries.length : 0;
      evalResult.errors.push(...sendRes.errors);
    } else {
      for (const item of dueRecoveries) {
        const html = formatSingleRecoveryMessage(item.customer, item.durationMs, nowIso);
        const sendRes = await sendTelegramMessageToChannels({
          channelId: settings.channel_id,
          htmlText: html,
        });
        evalResult.errors.push(...sendRes.errors);
        if (sendRes.sentCount > 0) {
          evalResult.recoveryAlertsSent++;
        }
      }
    }
  }

  const uniqueErrors = Array.from(new Set(evalResult.errors));
  await db.run(
    `UPDATE customer_offline_alert_settings
     SET last_check_at = $1, last_error = $2, updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [nowIso, uniqueErrors.join(' | ').slice(0, 500)]
  );

  evalResult.errors = uniqueErrors;
  return evalResult;
}

export async function runCustomerOfflineAlertTick(force = false): Promise<OfflineEvalResult | null> {
  if (offlineCheckInFlight) return null;
  const settings = await getCustomerOfflineAlertSettings();
  if (!settings.enabled && !force) return null;

  const nowMs = Date.now();
  const intervalMs = Math.max(30, Number(settings.check_interval_seconds || 60)) * 1000;
  if (!force && lastAutoCheckRunMs && nowMs - lastAutoCheckRunMs < intervalMs) {
    return null;
  }

  offlineCheckInFlight = true;
  lastAutoCheckRunMs = nowMs;
  try {
    if (settings.auto_sync_mikrotik) {
      if (settings.monitor_pppoe && settings.monitor_static_ip) {
        await syncCustomersMikrotikStatus({});
      } else if (settings.monitor_pppoe) {
        await syncCustomersMikrotikStatus({ onlyServiceType: 'pppoe' });
      } else if (settings.monitor_static_ip) {
        await syncCustomersMikrotikStatus({ onlyServiceType: 'static_ip' });
      }
    }
    return await evaluateCustomerOfflineAlerts({ nowMs, forceSend: force });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menjalankan pengecekan pelanggan offline';
    await db
      .run(
        `UPDATE customer_offline_alert_settings SET last_check_at = $1, last_error = $2 WHERE id = 1`,
        [new Date().toISOString(), msg.slice(0, 500)]
      )
      .catch(() => {});
    console.error('[CustomerOfflineAlert]', msg);
    return null;
  } finally {
    offlineCheckInFlight = false;
  }
}

export async function getCustomerOfflineAlertOverview(): Promise<{
  settings: CustomerOfflineAlertSettings;
  counts: { monitored: number; offline: number; inGrace: number; alerted: number };
  items: Array<{
    customer_id: number;
    customer_code: string;
    full_name: string;
    service_type: string;
    account: string;
    router_name: string;
    area: string;
    offline_since_at: string | null;
    alerted_at: string | null;
    state: 'grace' | 'alerted' | 'offline';
  }>;
}> {
  const settings = await getCustomerOfflineAlertSettings();
  const customers = await fetchMonitoredCustomers(settings);
  const states = await db.query<AlertStateRow>('SELECT * FROM customer_offline_alert_state');
  const stateMap = new Map(states.map((s) => [s.customer_id, s]));

  let offline = 0;
  let inGrace = 0;
  let alerted = 0;
  const items: Array<{
    customer_id: number;
    customer_code: string;
    full_name: string;
    service_type: string;
    account: string;
    router_name: string;
    area: string;
    offline_since_at: string | null;
    alerted_at: string | null;
    state: 'grace' | 'alerted' | 'offline';
  }> = [];

  for (const c of customers) {
    if (c.connection_status !== 'offline') continue;
    offline++;
    const st = stateMap.get(c.customer_id);
    const isAlerted = Boolean(st?.alerted_at);
    const isGrace = Boolean(st?.offline_since_at && !st?.alerted_at);
    if (isAlerted) alerted++;
    else if (isGrace) inGrace++;
    items.push({
      customer_id: c.customer_id,
      customer_code: c.customer_code,
      full_name: c.full_name,
      service_type: c.service_type,
      account: c.service_type === 'static_ip' ? c.ip_address || '-' : c.pppoe_username || c.ip_address || '-',
      router_name: c.router_name,
      area: c.area,
      offline_since_at: st?.offline_since_at || null,
      alerted_at: st?.alerted_at || null,
      state: isAlerted ? 'alerted' : isGrace ? 'grace' : 'offline',
    });
  }

  return {
    settings,
    counts: { monitored: customers.length, offline, inGrace, alerted },
    items: items.slice(0, 100),
  };
}

export async function sendCustomerOfflineTestTelegram(channelId?: number | null) {
  const sampleHtml = [
    `🔔 <b>TES NOTIF PELANGGAN OFFLINE (NetWatch)</b>`,
    ``,
    `<b>Nama:</b> Budi Santoso (CUST-DEMO)`,
    `<b>Layanan:</b> PPPoE / IP Static`,
    `<b>Router:</b> Router Utama`,
    `<b>Deteksi Massal:</b> Aktif`,
    `<b>Waktu:</b> ${escapeTelegramHtml(formatTimeIndo(Date.now()))}`,
    ``,
    `<i>Integrasi alert Telegram pelanggan offline sudah terhubung.</i>`,
  ].join('\n');
  return sendTelegramMessageToChannels({ channelId: channelId ?? null, htmlText: sampleHtml });
}
