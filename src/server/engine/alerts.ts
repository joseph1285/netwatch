import { Server as SocketIOServer } from 'socket.io';
import { db } from '../db/index.ts';
import { dispatchNotification } from './notifications.ts';

interface AlertRuleRow {
  id: number;
  name: string;
  metric_type: string;
  device_type: string;
  warning_threshold: number | null;
  critical_threshold: number | null;
  comparison: string;
  consecutive_breaches: number;
  cooldown_seconds: number;
  escalation_minutes: number;
  enabled: number | boolean;
  notify_recovery: number | boolean;
}

interface ActiveAlertRow {
  id: number;
  dedup_key: string;
  severity: string;
  status: string;
  occurrence_count: number;
  escalated: number | boolean;
  last_notified_at: string | null;
  triggered_at: string;
}

export interface AlertEvalContext {
  deviceId: number;
  deviceName: string;
  deviceIp: string;
  deviceType: string;
  status: string;
  cpuUsage: number | null;
  ramUsage: number | null;
  diskUsage: number | null;
  latencyMs: number | null;
  packetLoss: number | null;
  downInterfaces: string[];
  maxBandwidthPct: number | null;
  trafficAnomalyRatio: number | null;
}

export interface TrafficAnomalyConfig {
  enabled: boolean;
  multiplier: number;
  recoveryMultiplier: number;
  minBaselineMbps: number;
  windowMinutes: number;
  consecutiveBreaches: number;
  cooldownSeconds: number;
  escalationMinutes: number;
  ignoreLocalServer: boolean;
  includeMikrotik: boolean;
}

export const TRAFFIC_ANOMALY_SETTING_KEY = 'traffic_anomaly_config';

export const DEFAULT_TRAFFIC_ANOMALY_CONFIG: TrafficAnomalyConfig = {
  enabled: true,
  multiplier: 4.0,
  recoveryMultiplier: 2.0,
  minBaselineMbps: 5,
  windowMinutes: 15,
  consecutiveBreaches: 3,
  cooldownSeconds: 1800,
  escalationMinutes: 30,
  ignoreLocalServer: true,
  includeMikrotik: true,
};

export function isLocalDeviceIp(ip: string): boolean {
  const norm = String(ip || '').trim().toLowerCase();
  return norm === '127.0.0.1' || norm === 'localhost' || norm === '::1';
}

export function normalizeTrafficAnomalyConfig(
  raw?: Partial<TrafficAnomalyConfig> | null
): TrafficAnomalyConfig {
  const d = DEFAULT_TRAFFIC_ANOMALY_CONFIG;
  const num = (v: unknown, fallback: number, min: number, max: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const multiplier = Math.round(num(raw?.multiplier, d.multiplier, 1.5, 50) * 10) / 10;
  const rawRecovery = Math.round(num(raw?.recoveryMultiplier, d.recoveryMultiplier, 1.0, 49) * 10) / 10;
  const recoveryMultiplier = Math.min(rawRecovery, Math.max(1.0, Math.round((multiplier - 0.3) * 10) / 10));
  return {
    enabled: raw?.enabled !== undefined ? Boolean(raw.enabled) : d.enabled,
    multiplier,
    recoveryMultiplier,
    minBaselineMbps: Math.round(num(raw?.minBaselineMbps, d.minBaselineMbps, 0.1, 10000) * 10) / 10,
    windowMinutes: Math.round(num(raw?.windowMinutes, d.windowMinutes, 5, 180)),
    consecutiveBreaches: Math.round(num(raw?.consecutiveBreaches, d.consecutiveBreaches, 1, 20)),
    cooldownSeconds: Math.round(num(raw?.cooldownSeconds, d.cooldownSeconds, 60, 86400)),
    escalationMinutes: Math.round(num(raw?.escalationMinutes, d.escalationMinutes, 0, 1440)),
    ignoreLocalServer: raw?.ignoreLocalServer !== undefined ? Boolean(raw.ignoreLocalServer) : d.ignoreLocalServer,
    includeMikrotik: raw?.includeMikrotik !== undefined ? Boolean(raw.includeMikrotik) : d.includeMikrotik,
  };
}

let cachedAnomalyConfig: { value: TrafficAnomalyConfig; expiresAt: number } | null = null;

export function invalidateTrafficAnomalyConfigCache(): void {
  cachedAnomalyConfig = null;
}

export async function getTrafficAnomalyConfig(forceFresh = false): Promise<TrafficAnomalyConfig> {
  if (!forceFresh && cachedAnomalyConfig && cachedAnomalyConfig.expiresAt > Date.now()) {
    return cachedAnomalyConfig.value;
  }
  try {
    const row = await db.queryOne<{ value: string }>(
      'SELECT value FROM system_settings WHERE key = $1',
      [TRAFFIC_ANOMALY_SETTING_KEY]
    );
    let value: TrafficAnomalyConfig;
    if (row?.value) {
      const parsed = JSON.parse(row.value) as Partial<TrafficAnomalyConfig>;
      value = normalizeTrafficAnomalyConfig(parsed);
    } else {
      const legacy = await db.queryOne<{ value: string }>(
        "SELECT value FROM system_settings WHERE key = 'traffic_anomaly_multiplier'"
      );
      const legacyMult = legacy?.value ? Number(legacy.value) : NaN;
      value = normalizeTrafficAnomalyConfig(
        Number.isFinite(legacyMult) && legacyMult >= 1.5 ? { multiplier: legacyMult } : undefined
      );
    }
    cachedAnomalyConfig = { value, expiresAt: Date.now() + 15_000 };
    return value;
  } catch {
    return DEFAULT_TRAFFIC_ANOMALY_CONFIG;
  }
}

export async function saveTrafficAnomalyConfig(
  patch: Partial<TrafficAnomalyConfig>
): Promise<TrafficAnomalyConfig> {
  const current = await getTrafficAnomalyConfig(true);
  const next = normalizeTrafficAnomalyConfig({ ...current, ...patch });
  const payload = JSON.stringify(next);
  const existing = await db.queryOne<{ key: string }>(
    'SELECT key FROM system_settings WHERE key = $1',
    [TRAFFIC_ANOMALY_SETTING_KEY]
  );
  if (existing) {
    await db.run(
      'UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = $2',
      [payload, TRAFFIC_ANOMALY_SETTING_KEY]
    );
  } else {
    await db.run(
      'INSERT INTO system_settings (key, value, description) VALUES ($1, $2, $3)',
      [
        TRAFFIC_ANOMALY_SETTING_KEY,
        payload,
        'Configurable Traffic Anomaly detection settings (thresholds, window, cooldown, exclusions)',
      ]
    );
  }
  const legacyExists = await db.queryOne<{ key: string }>(
    "SELECT key FROM system_settings WHERE key = 'traffic_anomaly_multiplier'"
  );
  if (legacyExists) {
    await db.run(
      "UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = 'traffic_anomaly_multiplier'",
      [String(next.multiplier)]
    );
  }
  invalidateTrafficAnomalyConfigCache();
  return next;
}

// Track consecutive rule breaches in memory per dedupKey
const breachCounters = new Map<string, number>();

export class AlertEngine {
  private io: SocketIOServer | null = null;

  attachSocket(io: SocketIOServer): void {
    this.io = io;
  }

  private async triggerOrUpdateAlert(params: {
    deviceId: number;
    deviceName: string;
    deviceIp: string;
    ruleId: number | null;
    dedupKey: string;
    alertType: string;
    severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'INFO';
    title: string;
    message: string;
    metricValue: number | null;
    thresholdValue: number | null;
    cooldownSeconds: number;
    escalationMinutes: number;
  }): Promise<void> {
    const existing = await db.queryOne<ActiveAlertRow>(
      `SELECT id, dedup_key, severity, status, occurrence_count, escalated, last_notified_at, triggered_at
       FROM alerts WHERE dedup_key = $1 AND status IN ('ACTIVE', 'ACKNOWLEDGED')
       ORDER BY id DESC LIMIT 1`,
      [params.dedupKey]
    );

    const now = Date.now();

    if (existing) {
      const triggeredAtMs = new Date(existing.triggered_at).getTime();
      const shouldEscalate =
        existing.status === 'ACTIVE' &&
        !existing.escalated &&
        params.escalationMinutes > 0 &&
        now - triggeredAtMs >= params.escalationMinutes * 60_000 &&
        existing.severity !== 'CRITICAL';

      const newSeverity = shouldEscalate ? 'CRITICAL' : existing.severity === 'MEDIUM' && params.severity === 'CRITICAL' ? 'CRITICAL' : existing.severity;

      await db.run(
        `UPDATE alerts
         SET severity = $1,
             title = $2,
             message = $3,
             metric_value = $4,
             threshold_value = $5,
             occurrence_count = occurrence_count + 1,
             escalated = $6,
             updated_at = NOW()
         WHERE id = $7`,
        [
          newSeverity,
          shouldEscalate ? `[ESCALATED] ${params.title}` : params.title,
          params.message,
          params.metricValue,
          params.thresholdValue,
          shouldEscalate || Boolean(existing.escalated) ? 1 : 0,
          existing.id,
        ]
      );

      const lastNotifiedMs = existing.last_notified_at ? new Date(existing.last_notified_at).getTime() : 0;
      const cooldownPassed = now - lastNotifiedMs >= params.cooldownSeconds * 1000;

      if ((shouldEscalate || cooldownPassed) && existing.status === 'ACTIVE') {
        await db.run('UPDATE alerts SET last_notified_at = NOW() WHERE id = $1', [existing.id]);
        await dispatchNotification({
          alertId: existing.id,
          severity: newSeverity,
          title: shouldEscalate ? `[ESCALATED] ${params.title}` : params.title,
          message: params.message,
          deviceName: params.deviceName,
          deviceIp: params.deviceIp,
        });
      }
      return;
    }

    const inserted = await db.run(
      `INSERT INTO alerts (
        device_id, rule_id, dedup_key, alert_type, severity, status,
        title, message, metric_value, threshold_value, last_notified_at
      ) VALUES ($1, $2, $3, $4, $5, 'ACTIVE', $6, $7, $8, $9, NOW())`,
      [
        params.deviceId,
        params.ruleId,
        params.dedupKey,
        params.alertType,
        params.severity,
        params.title,
        params.message,
        params.metricValue,
        params.thresholdValue,
      ]
    );

    const alertRecord = await db.queryOne('SELECT * FROM alerts WHERE id = $1', [inserted.lastInsertId]);
    if (this.io && alertRecord) {
      this.io.emit('alert:triggered', alertRecord);
    }

    await dispatchNotification({
      alertId: inserted.lastInsertId,
      severity: params.severity,
      title: params.title,
      message: params.message,
      deviceName: params.deviceName,
      deviceIp: params.deviceIp,
    });
  }

  private async resolveAlertIfActive(params: {
    dedupKey: string;
    deviceName: string;
    deviceIp: string;
    notifyRecovery: boolean;
    recoveryMessage: string;
  }): Promise<void> {
    breachCounters.delete(params.dedupKey);
    const active = await db.queryOne<{ id: number; title: string; severity: string }>(
      `SELECT id, title, severity FROM alerts WHERE dedup_key = $1 AND status IN ('ACTIVE', 'ACKNOWLEDGED')`,
      [params.dedupKey]
    );
    if (!active) return;

    await db.run(
      `UPDATE alerts SET status = 'RESOLVED', resolved_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [active.id]
    );

    if (this.io) {
      this.io.emit('alert:resolved', { id: active.id, dedup_key: params.dedupKey });
    }

    if (params.notifyRecovery) {
      await dispatchNotification({
        alertId: active.id,
        severity: 'INFO',
        title: `Recovered: ${active.title}`,
        message: params.recoveryMessage,
        deviceName: params.deviceName,
        deviceIp: params.deviceIp,
        isRecovery: true,
      });
    }
  }

  async evaluateDevice(ctx: AlertEvalContext): Promise<void> {
    const rules = await db.query<AlertRuleRow>(
      `SELECT * FROM alert_rules WHERE enabled = 1 AND (device_type = 'all' OR device_type = $1)`,
      [ctx.deviceType]
    );

    for (const rule of rules) {
      const dedupKey = `${ctx.deviceId}:${rule.metric_type}`;
      let value: number | null = null;

      if (rule.metric_type === 'cpu_usage') value = ctx.cpuUsage;
      else if (rule.metric_type === 'ram_usage') value = ctx.ramUsage;
      else if (rule.metric_type === 'disk_usage') value = ctx.diskUsage;
      else if (rule.metric_type === 'latency_ms') value = ctx.latencyMs;
      else if (rule.metric_type === 'packet_loss') value = ctx.packetLoss;
      else if (rule.metric_type === 'bandwidth_pct') value = ctx.maxBandwidthPct;
      else if (rule.metric_type === 'device_offline') value = ctx.status === 'DOWN' ? 1 : 0;
      else if (rule.metric_type === 'interface_down') value = ctx.downInterfaces.length > 0 ? ctx.downInterfaces.length : 0;

      if (value === null || !Number.isFinite(value)) continue;

      const warnThresh = rule.warning_threshold;
      const critThresh = rule.critical_threshold;

      let breachedSeverity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | null = null;
      let breachedThreshold: number | null = null;

      if (rule.comparison === 'eq') {
        if (critThresh !== null && value >= critThresh) {
          breachedSeverity = rule.metric_type === 'device_offline' ? 'CRITICAL' : 'HIGH';
          breachedThreshold = critThresh;
        }
      } else {
        if (critThresh !== null && value >= critThresh) {
          breachedSeverity = 'CRITICAL';
          breachedThreshold = critThresh;
        } else if (warnThresh !== null && value >= warnThresh) {
          breachedSeverity = 'MEDIUM';
          breachedThreshold = warnThresh;
        }
      }

      if (breachedSeverity) {
        const count = (breachCounters.get(dedupKey) || 0) + 1;
        breachCounters.set(dedupKey, count);
        if (count >= Math.max(1, rule.consecutive_breaches)) {
          const detail =
            rule.metric_type === 'interface_down'
              ? `Interface(s) down: ${ctx.downInterfaces.join(', ')}`
              : `${rule.name}: measured ${value.toFixed(1)} vs threshold ${breachedThreshold}`;

          await this.triggerOrUpdateAlert({
            deviceId: ctx.deviceId,
            deviceName: ctx.deviceName,
            deviceIp: ctx.deviceIp,
            ruleId: rule.id,
            dedupKey,
            alertType: rule.metric_type,
            severity: breachedSeverity,
            title: `${rule.name} on ${ctx.deviceName}`,
            message: detail,
            metricValue: value,
            thresholdValue: breachedThreshold,
            cooldownSeconds: rule.cooldown_seconds,
            escalationMinutes: rule.escalation_minutes,
          });
        }
      } else {
        await this.resolveAlertIfActive({
          dedupKey,
          deviceName: ctx.deviceName,
          deviceIp: ctx.deviceIp,
          notifyRecovery: Boolean(rule.notify_recovery),
          recoveryMessage: `${rule.name} returned to nominal range (${value.toFixed(1)}).`,
        });
      }
    }

    // Traffic anomaly evaluation (configurable)
    const anomalyCfg = await getTrafficAnomalyConfig();
    const anomalyDedupKey = `${ctx.deviceId}:traffic_anomaly`;
    const isExcluded =
      !anomalyCfg.enabled ||
      (anomalyCfg.ignoreLocalServer && isLocalDeviceIp(ctx.deviceIp)) ||
      (!anomalyCfg.includeMikrotik && ctx.deviceType.startsWith('mikrotik'));

    if (isExcluded) {
      breachCounters.delete(anomalyDedupKey);
      await this.resolveAlertIfActive({
        dedupKey: anomalyDedupKey,
        deviceName: ctx.deviceName,
        deviceIp: ctx.deviceIp,
        notifyRecovery: false,
        recoveryMessage: 'Deteksi Traffic Anomaly dinonaktifkan atau perangkat dikecualikan.',
      });
    } else if (ctx.trafficAnomalyRatio !== null && ctx.trafficAnomalyRatio >= anomalyCfg.multiplier) {
      const nextCount = (breachCounters.get(anomalyDedupKey) || 0) + 1;
      breachCounters.set(anomalyDedupKey, nextCount);
      if (nextCount >= anomalyCfg.consecutiveBreaches) {
        await this.triggerOrUpdateAlert({
          deviceId: ctx.deviceId,
          deviceName: ctx.deviceName,
          deviceIp: ctx.deviceIp,
          ruleId: null,
          dedupKey: anomalyDedupKey,
          alertType: 'traffic_anomaly',
          severity: 'HIGH',
          title: `Traffic Anomaly on ${ctx.deviceName}`,
          message: `Current bandwidth is ${ctx.trafficAnomalyRatio.toFixed(1)}x above trailing ${anomalyCfg.windowMinutes}m baseline (threshold ${anomalyCfg.multiplier.toFixed(1)}x)`,
          metricValue: ctx.trafficAnomalyRatio,
          thresholdValue: anomalyCfg.multiplier,
          cooldownSeconds: anomalyCfg.cooldownSeconds,
          escalationMinutes: anomalyCfg.escalationMinutes,
        });
      }
    } else if (ctx.trafficAnomalyRatio !== null && ctx.trafficAnomalyRatio < anomalyCfg.recoveryMultiplier) {
      breachCounters.delete(anomalyDedupKey);
      await this.resolveAlertIfActive({
        dedupKey: anomalyDedupKey,
        deviceName: ctx.deviceName,
        deviceIp: ctx.deviceIp,
        notifyRecovery: true,
        recoveryMessage: `Traffic bandwidth kembali normal (< ${anomalyCfg.recoveryMultiplier.toFixed(1)}x baseline ${anomalyCfg.windowMinutes}m).`,
      });
    } else if (ctx.trafficAnomalyRatio === null) {
      breachCounters.delete(anomalyDedupKey);
    }
  }
}

export const alertEngine = new AlertEngine();
