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

    // Traffic anomaly evaluation (3x trailing baseline)
    if (ctx.trafficAnomalyRatio !== null && ctx.trafficAnomalyRatio >= 3.0) {
      await this.triggerOrUpdateAlert({
        deviceId: ctx.deviceId,
        deviceName: ctx.deviceName,
        deviceIp: ctx.deviceIp,
        ruleId: null,
        dedupKey: `${ctx.deviceId}:traffic_anomaly`,
        alertType: 'traffic_anomaly',
        severity: 'HIGH',
        title: `Traffic Anomaly on ${ctx.deviceName}`,
        message: `Current bandwidth is ${ctx.trafficAnomalyRatio.toFixed(1)}x above trailing 15m baseline`,
        metricValue: ctx.trafficAnomalyRatio,
        thresholdValue: 3.0,
        cooldownSeconds: 300,
        escalationMinutes: 15,
      });
    } else if (ctx.trafficAnomalyRatio !== null && ctx.trafficAnomalyRatio < 2.0) {
      await this.resolveAlertIfActive({
        dedupKey: `${ctx.deviceId}:traffic_anomaly`,
        deviceName: ctx.deviceName,
        deviceIp: ctx.deviceIp,
        notifyRecovery: true,
        recoveryMessage: 'Traffic bandwidth returned within normal baseline bounds.',
      });
    }
  }
}

export const alertEngine = new AlertEngine();
