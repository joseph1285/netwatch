import { Router } from 'express';
import { db } from '../db/index.ts';
import { encryptSecret } from '../crypto.ts';
import {
  requireAuth,
  requirePermission,
  writeAuditLog,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { dispatchNotification } from '../engine/notifications.ts';
import {
  getTrafficAnomalyConfig,
  saveTrafficAnomalyConfig,
} from '../engine/alerts.ts';
import {
  getCustomerOfflineAlertOverview,
  runCustomerOfflineAlertTick,
  sendCustomerOfflineTestTelegram,
  updateCustomerOfflineAlertSettings,
} from '../billing/customerOfflineNotifier.ts';

const router = Router();
router.use(requireAuth);

// Alerts
router.get('/alerts', async (req, res) => {
  try {
    const status = String(req.query.status || 'all');
    const severity = String(req.query.severity || 'all');

    const conds: string[] = [];
    const params: unknown[] = [];

    if (status !== 'all') {
      params.push(status);
      conds.push(`a.status = $${params.length}`);
    }
    if (severity !== 'all') {
      params.push(severity);
      conds.push(`a.severity = $${params.length}`);
    }

    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const rows = await db.query(
      `SELECT a.*, d.device_name, d.management_ip, d.device_type, u.username as acknowledged_by_username
       FROM alerts a
       INNER JOIN devices d ON d.id = a.device_id
       LEFT JOIN users u ON u.id = a.acknowledged_by
       ${where}
       ORDER BY a.id DESC LIMIT 200`,
      params
    );
    res.json(rows);
  } catch (err) {
    console.error('List alerts error:', err);
    res.status(500).json({ error: 'Failed to fetch alerts' });
  }
});

router.post('/alerts/:id/ack', requirePermission('alerts:ack'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db.run(
      `UPDATE alerts SET status = 'ACKNOWLEDGED', acknowledged_by = $1, acknowledged_at = NOW(), updated_at = NOW()
       WHERE id = $2 AND status = 'ACTIVE'`,
      [req.auth!.userId, id]
    );
    await writeAuditLog(req, 'ACK_ALERT', 'alert', id, 'Acknowledged alert');
    res.json({ ok: true });
  } catch (err) {
    console.error('Ack alert error:', err);
    res.status(500).json({ error: 'Failed to acknowledge alert' });
  }
});

router.post('/alerts/:id/resolve', requirePermission('alerts:ack'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db.run(
      `UPDATE alerts SET status = 'RESOLVED', resolved_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [id]
    );
    await writeAuditLog(req, 'RESOLVE_ALERT', 'alert', id, 'Manually resolved alert');
    res.json({ ok: true });
  } catch (err) {
    console.error('Resolve alert error:', err);
    res.status(500).json({ error: 'Failed to resolve alert' });
  }
});

router.post('/alerts/ack-all', requirePermission('alerts:ack'), async (req: AuthenticatedRequest, res) => {
  try {
    await db.run(
      `UPDATE alerts SET status = 'ACKNOWLEDGED', acknowledged_by = $1, acknowledged_at = NOW(), updated_at = NOW()
       WHERE status = 'ACTIVE'`,
      [req.auth!.userId]
    );
    await writeAuditLog(req, 'ACK_ALL_ALERTS', 'alert', 'all', 'Acknowledged all active alerts');
    res.json({ ok: true });
  } catch (err) {
    console.error('Ack all error:', err);
    res.status(500).json({ error: 'Failed to acknowledge alerts' });
  }
});

// Alert Rules
router.get('/alert-rules', async (_req, res) => {
  try {
    const rows = await db.query('SELECT * FROM alert_rules ORDER BY id ASC');
    res.json(rows);
  } catch (err) {
    console.error('List alert rules error:', err);
    res.status(500).json({ error: 'Failed to fetch alert rules' });
  }
});

router.post('/alert-rules', requirePermission('alerts:configure'), async (req: AuthenticatedRequest, res) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const metricType = String(b.metricType || '').trim();
    if (!name || !metricType) {
      res.status(400).json({ error: 'Rule name and metricType are required' });
      return;
    }
    const ins = await db.run(
      `INSERT INTO alert_rules (
        name, metric_type, device_type, warning_threshold, critical_threshold, comparison,
        consecutive_breaches, cooldown_seconds, escalation_minutes, enabled, notify_recovery
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        name,
        metricType,
        String(b.deviceType || 'all'),
        b.warningThreshold !== undefined && b.warningThreshold !== '' ? Number(b.warningThreshold) : null,
        b.criticalThreshold !== undefined && b.criticalThreshold !== '' ? Number(b.criticalThreshold) : null,
        String(b.comparison || 'gt'),
        Math.max(1, Number(b.consecutiveBreaches || 2)),
        Math.max(30, Number(b.cooldownSeconds || 300)),
        Math.max(1, Number(b.escalationMinutes || 15)),
        b.enabled === false ? 0 : 1,
        b.notifyRecovery === false ? 0 : 1,
      ]
    );
    await writeAuditLog(req, 'CREATE_ALERT_RULE', 'alert_rule', ins.lastInsertId, `Created rule ${name}`);
    const row = await db.queryOne('SELECT * FROM alert_rules WHERE id = $1', [ins.lastInsertId]);
    res.status(201).json(row);
  } catch (err) {
    console.error('Create alert rule error:', err);
    res.status(500).json({ error: 'Failed to create alert rule' });
  }
});

router.put('/alert-rules/:id', requirePermission('alerts:configure'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const b = req.body || {};
    await db.run(
      `UPDATE alert_rules
       SET name = COALESCE(NULLIF($1, ''), name),
           warning_threshold = $2,
           critical_threshold = $3,
           consecutive_breaches = COALESCE($4, consecutive_breaches),
           cooldown_seconds = COALESCE($5, cooldown_seconds),
           escalation_minutes = COALESCE($6, escalation_minutes),
           enabled = COALESCE($7, enabled),
           notify_recovery = COALESCE($8, notify_recovery),
           updated_at = NOW()
       WHERE id = $9`,
      [
        b.name ?? '',
        b.warningThreshold !== undefined && b.warningThreshold !== null && b.warningThreshold !== ''
          ? Number(b.warningThreshold)
          : null,
        b.criticalThreshold !== undefined && b.criticalThreshold !== null && b.criticalThreshold !== ''
          ? Number(b.criticalThreshold)
          : null,
        b.consecutiveBreaches ? Math.max(1, Number(b.consecutiveBreaches)) : null,
        b.cooldownSeconds ? Math.max(30, Number(b.cooldownSeconds)) : null,
        b.escalationMinutes ? Math.max(1, Number(b.escalationMinutes)) : null,
        b.enabled !== undefined ? (b.enabled ? 1 : 0) : null,
        b.notifyRecovery !== undefined ? (b.notifyRecovery ? 1 : 0) : null,
        id,
      ]
    );
    await writeAuditLog(req, 'UPDATE_ALERT_RULE', 'alert_rule', id, 'Updated threshold configuration');
    const row = await db.queryOne('SELECT * FROM alert_rules WHERE id = $1', [id]);
    res.json(row);
  } catch (err) {
    console.error('Update alert rule error:', err);
    res.status(500).json({ error: 'Failed to update alert rule' });
  }
});

router.delete('/alert-rules/:id', requirePermission('alerts:configure'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db.run('DELETE FROM alert_rules WHERE id = $1', [id]);
    await writeAuditLog(req, 'DELETE_ALERT_RULE', 'alert_rule', id, 'Deleted alert rule');
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete alert rule error:', err);
    res.status(500).json({ error: 'Failed to delete alert rule' });
  }
});

// Notification Channels (encrypted config)
router.get('/notifications/channels', async (_req, res) => {
  try {
    const rows = await db.query<{
      id: number;
      name: string;
      channel_type: string;
      enabled: number | boolean;
      min_severity: string;
      created_at: string;
    }>('SELECT id, name, channel_type, enabled, min_severity, created_at FROM notification_channels ORDER BY id ASC');
    res.json(rows);
  } catch (err) {
    console.error('List channels error:', err);
    res.status(500).json({ error: 'Failed to list notification channels' });
  }
});

router.post('/notifications/channels', requirePermission('alerts:configure'), async (req: AuthenticatedRequest, res) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const channelType = String(b.channelType || '');
    if (!name || !['telegram', 'smtp'].includes(channelType)) {
      res.status(400).json({ error: 'Valid name and channelType (telegram|smtp) are required' });
      return;
    }

    const encrypted = encryptSecret(JSON.stringify(b.config || {}));
    const ins = await db.run(
      `INSERT INTO notification_channels (name, channel_type, enabled, encrypted_config, min_severity)
       VALUES ($1, $2, $3, $4, $5)`,
      [name, channelType, b.enabled === false ? 0 : 1, encrypted, String(b.minSeverity || 'MEDIUM')]
    );

    await writeAuditLog(req, 'CREATE_CHANNEL', 'notification_channel', ins.lastInsertId, `Configured ${channelType} channel ${name}`);
    const row = await db.queryOne(
      'SELECT id, name, channel_type, enabled, min_severity, created_at FROM notification_channels WHERE id = $1',
      [ins.lastInsertId]
    );
    res.status(201).json(row);
  } catch (err) {
    console.error('Create channel error:', err);
    res.status(500).json({ error: 'Failed to create notification channel' });
  }
});

router.delete('/notifications/channels/:id', requirePermission('alerts:configure'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db.run('DELETE FROM notification_channels WHERE id = $1', [id]);
    await writeAuditLog(req, 'DELETE_CHANNEL', 'notification_channel', id, 'Deleted notification channel');
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete channel error:', err);
    res.status(500).json({ error: 'Failed to delete notification channel' });
  }
});

router.post('/notifications/channels/:id/test', requirePermission('alerts:configure'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    await dispatchNotification({
      alertId: null,
      channelId: id,
      severity: 'INFO',
      title: 'NetWatch Test Notification',
      message: 'Verification message dispatched from NetWatch Notification Engine.',
      deviceName: 'NetWatch Server',
      deviceIp: '127.0.0.1',
    });
    res.json({ ok: true, queued: true });
  } catch (err) {
    console.error('Test channel error:', err);
    res.status(500).json({ error: 'Failed to dispatch test notification' });
  }
});

router.get('/notifications/logs', async (_req, res) => {
  try {
    const rows = await db.query(
      'SELECT * FROM notification_logs ORDER BY id DESC LIMIT 50'
    );
    res.json(rows);
  } catch (err) {
    console.error('Notification logs error:', err);
    res.status(500).json({ error: 'Failed to load notification logs' });
  }
});

// Customer Offline Telegram Alerts (PPPoE + Static IP + Mass Outage)
router.get('/alerts/customer-offline/overview', async (_req, res) => {
  try {
    const data = await getCustomerOfflineAlertOverview();
    res.json(data);
  } catch (err) {
    console.error('Customer offline alert overview error:', err);
    res.status(500).json({ error: 'Gagal memuat data alert pelanggan offline' });
  }
});

router.put(
  '/alerts/customer-offline/settings',
  requirePermission('alerts:configure'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const b = req.body || {};
      const updated = await updateCustomerOfflineAlertSettings({
        enabled: b.enabled !== undefined ? Boolean(b.enabled) : undefined,
        channel_id: b.channel_id !== undefined ? (b.channel_id ? Number(b.channel_id) : null) : undefined,
        monitor_pppoe: b.monitor_pppoe !== undefined ? Boolean(b.monitor_pppoe) : undefined,
        monitor_static_ip: b.monitor_static_ip !== undefined ? Boolean(b.monitor_static_ip) : undefined,
        notify_recovery: b.notify_recovery !== undefined ? Boolean(b.notify_recovery) : undefined,
        ignore_isolated: b.ignore_isolated !== undefined ? Boolean(b.ignore_isolated) : undefined,
        auto_sync_mikrotik: b.auto_sync_mikrotik !== undefined ? Boolean(b.auto_sync_mikrotik) : undefined,
        grace_period_minutes:
          b.grace_period_minutes !== undefined && Number.isFinite(Number(b.grace_period_minutes))
            ? Number(b.grace_period_minutes)
            : undefined,
        cooldown_minutes:
          b.cooldown_minutes !== undefined && Number.isFinite(Number(b.cooldown_minutes))
            ? Number(b.cooldown_minutes)
            : undefined,
        mass_outage_threshold:
          b.mass_outage_threshold !== undefined && Number.isFinite(Number(b.mass_outage_threshold))
            ? Number(b.mass_outage_threshold)
            : undefined,
        check_interval_seconds:
          b.check_interval_seconds !== undefined && Number.isFinite(Number(b.check_interval_seconds))
            ? Number(b.check_interval_seconds)
            : undefined,
      });
      await writeAuditLog(
        req,
        'UPDATE_OFFLINE_ALERT_SETTINGS',
        'customer_offline_alert_settings',
        1,
        `enabled=${updated.enabled}, pppoe=${updated.monitor_pppoe}, static=${updated.monitor_static_ip}, grace=${updated.grace_period_minutes}m, mass=${updated.mass_outage_threshold}`
      );
      res.json(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan alert pelanggan offline';
      res.status(400).json({ error: msg });
    }
  }
);

router.post(
  '/alerts/customer-offline/test',
  requirePermission('alerts:configure'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const rawChannelId = req.body?.channel_id;
      const channelId =
        rawChannelId !== undefined && rawChannelId !== null && rawChannelId !== ''
          ? Number(rawChannelId)
          : null;
      const result = await sendCustomerOfflineTestTelegram(
        channelId && Number.isFinite(channelId) && channelId > 0 ? channelId : null
      );
      if (result.sentCount === 0) {
        res.status(400).json({
          error:
            result.errors[0] ||
            'Tidak ada channel Telegram aktif. Tambahkan channel Telegram di tab Telegram & SMTP terlebih dahulu.',
        });
        return;
      }
      await writeAuditLog(
        req,
        'TEST_OFFLINE_ALERT_TELEGRAM',
        'customer_offline_alert_settings',
        1,
        `Sent test message to ${result.sentCount} Telegram channel(s)`
      );
      res.json({ ok: true, sentCount: result.sentCount, errors: result.errors });
    } catch (err) {
      console.error('Test offline alert telegram error:', err);
      res.status(500).json({ error: 'Gagal mengirim pesan tes Telegram' });
    }
  }
);

router.post(
  '/alerts/customer-offline/run-now',
  requirePermission('alerts:configure'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const result = await runCustomerOfflineAlertTick(true);
      await writeAuditLog(
        req,
        'RUN_OFFLINE_ALERT_CHECK',
        'customer_offline_alert_settings',
        1,
        result
          ? `checked=${result.checkedCount}, offlineSent=${result.offlineAlertsSent}, recoverySent=${result.recoveryAlertsSent}, mass=${result.massOutageTriggered}`
          : 'skipped (in flight)'
      );
      if (!result) {
        res.json({ ok: true, skipped: true, message: 'Pengecekan sedang berjalan, coba beberapa detik lagi.' });
        return;
      }
      res.json({ ok: true, result });
    } catch (err) {
      console.error('Manual offline alert check error:', err);
      res.status(500).json({ error: 'Gagal menjalankan pengecekan pelanggan offline' });
    }
  }
);

// Traffic Anomaly Detection Settings
router.get('/alerts/traffic-anomaly/settings', async (_req, res) => {
  try {
    const config = await getTrafficAnomalyConfig(true);
    const stats = await db.queryOne<{
      active_count: number;
      resolved_count: number;
      total_count: number;
    }>(
      `SELECT
         SUM(CASE WHEN status IN ('ACTIVE', 'ACKNOWLEDGED') THEN 1 ELSE 0 END) as active_count,
         SUM(CASE WHEN status = 'RESOLVED' THEN 1 ELSE 0 END) as resolved_count,
         COUNT(*) as total_count
       FROM alerts
       WHERE alert_type = 'traffic_anomaly'`
    );
    res.json({
      config,
      stats: {
        activeCount: Number(stats?.active_count || 0),
        resolvedCount: Number(stats?.resolved_count || 0),
        totalCount: Number(stats?.total_count || 0),
      },
    });
  } catch (err) {
    console.error('Get traffic anomaly settings error:', err);
    res.status(500).json({ error: 'Gagal memuat pengaturan Traffic Anomaly' });
  }
});

router.put(
  '/alerts/traffic-anomaly/settings',
  requirePermission('alerts:configure'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const b = req.body || {};
      const config = await saveTrafficAnomalyConfig({
        enabled: b.enabled !== undefined ? Boolean(b.enabled) : undefined,
        multiplier: b.multiplier !== undefined ? Number(b.multiplier) : undefined,
        recoveryMultiplier: b.recoveryMultiplier !== undefined ? Number(b.recoveryMultiplier) : undefined,
        minBaselineMbps: b.minBaselineMbps !== undefined ? Number(b.minBaselineMbps) : undefined,
        windowMinutes: b.windowMinutes !== undefined ? Number(b.windowMinutes) : undefined,
        consecutiveBreaches: b.consecutiveBreaches !== undefined ? Number(b.consecutiveBreaches) : undefined,
        cooldownSeconds: b.cooldownSeconds !== undefined ? Number(b.cooldownSeconds) : undefined,
        escalationMinutes: b.escalationMinutes !== undefined ? Number(b.escalationMinutes) : undefined,
        ignoreLocalServer: b.ignoreLocalServer !== undefined ? Boolean(b.ignoreLocalServer) : undefined,
        includeMikrotik: b.includeMikrotik !== undefined ? Boolean(b.includeMikrotik) : undefined,
      });

      // Immediately resolve stale active alerts when excluded/disabled
      if (!config.enabled) {
        await db.run(
          `UPDATE alerts
           SET status = 'RESOLVED', resolved_at = NOW(), updated_at = NOW()
           WHERE alert_type = 'traffic_anomaly' AND status IN ('ACTIVE', 'ACKNOWLEDGED')`
        );
      } else {
        if (config.ignoreLocalServer) {
          await db.run(
            `UPDATE alerts
             SET status = 'RESOLVED', resolved_at = NOW(), updated_at = NOW()
             WHERE alert_type = 'traffic_anomaly'
               AND status IN ('ACTIVE', 'ACKNOWLEDGED')
               AND device_id IN (SELECT id FROM devices WHERE management_ip IN ('127.0.0.1', 'localhost', '::1'))`
          );
        }
        if (!config.includeMikrotik) {
          await db.run(
            `UPDATE alerts
             SET status = 'RESOLVED', resolved_at = NOW(), updated_at = NOW()
             WHERE alert_type = 'traffic_anomaly'
               AND status IN ('ACTIVE', 'ACKNOWLEDGED')
               AND device_id IN (SELECT id FROM devices WHERE device_type IN ('mikrotik_router', 'mikrotik_switch'))`
          );
        }
      }

      await writeAuditLog(
        req,
        'UPDATE_TRAFFIC_ANOMALY_CONFIG',
        'system_settings',
        'traffic_anomaly_config',
        `enabled=${config.enabled}, mult=${config.multiplier}x, minBaseline=${config.minBaselineMbps}Mbps, window=${config.windowMinutes}m, ignoreLocal=${config.ignoreLocalServer}, mikrotik=${config.includeMikrotik}`
      );
      res.json({ ok: true, config });
    } catch (err) {
      console.error('Update traffic anomaly settings error:', err);
      res.status(500).json({ error: 'Gagal menyimpan pengaturan Traffic Anomaly' });
    }
  }
);

router.post(
  '/alerts/traffic-anomaly/clear-resolved',
  requirePermission('alerts:configure'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const del = await db.run(
        `DELETE FROM alerts WHERE alert_type = 'traffic_anomaly' AND status = 'RESOLVED'`
      );
      await writeAuditLog(
        req,
        'CLEAR_TRAFFIC_ANOMALY_ALERTS',
        'alerts',
        'traffic_anomaly',
        `Deleted ${del.changes || 0} resolved traffic_anomaly alerts`
      );
      res.json({ ok: true, deleted: Number(del.changes || 0) });
    } catch (err) {
      console.error('Clear resolved traffic anomaly alerts error:', err);
      res.status(500).json({ error: 'Gagal membersihkan riwayat alert Traffic Anomaly' });
    }
  }
);

export default router;
