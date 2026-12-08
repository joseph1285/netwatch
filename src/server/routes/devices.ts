import { Router } from 'express';
import net from 'node:net';
import { db } from '../db/index.ts';
import { encryptSecret, decryptSecret, isValidTargetHost } from '../crypto.ts';
import {
  requireAuth,
  requirePermission,
  writeAuditLog,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { runIcmpPing } from '../collectors/icmp.ts';
import { collectMikroTikMetrics, getServerOutboundPublicIp } from '../collectors/mikrotik.ts';
import { collectLinuxMetrics } from '../collectors/linux.ts';
import { scheduler } from '../engine/scheduler.ts';

const router = Router();
router.use(requireAuth);

function normalizeHostAndPort(rawHost: unknown, rawPort: unknown): { host: string; portInput: unknown } {
  let host = String(rawHost || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
  let portInput = rawPort;
  if (net.isIP(host) === 0) {
    const m = host.match(/^([^:\[\]]+):(\d{1,5})$/);
    if (m) {
      host = m[1].trim();
      if (portInput === undefined || portInput === null || portInput === '' || Number(portInput) === 0) {
        portInput = m[2];
      }
    }
  }
  return { host, portInput };
}

function defaultPortForProtocol(protocol: string): number | undefined {
  switch (protocol) {
    case 'routeros_api':
      return 8728;
    case 'routeros_api_ssl':
      return 8729;
    case 'snmp_v2c':
    case 'snmp_v3':
      return 161;
    case 'node_exporter':
      return 9100;
    case 'ssh':
      return 22;
    default:
      return undefined;
  }
}

function parsePortInput(raw: unknown): { ok: true; port: number } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '' || Number(raw) === 0) {
    return { ok: true, port: 0 };
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    return { ok: false, error: 'Port must be an integer between 1 and 65535 (or empty for default)' };
  }
  return { ok: true, port: n };
}

// Device Groups
router.get('/groups', async (_req, res) => {
  try {
    const rows = await db.query(
      `SELECT g.*, COUNT(d.id) as device_count
       FROM device_groups g
       LEFT JOIN devices d ON d.group_id = g.id
       GROUP BY g.id
       ORDER BY g.name ASC`
    );
    res.json(rows);
  } catch (err) {
    console.error('List groups error:', err);
    res.status(500).json({ error: 'Failed to fetch device groups' });
  }
});

router.post('/groups', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const color = String(req.body?.color || '#3B82F6').trim();
    if (!name) {
      res.status(400).json({ error: 'Group name is required' });
      return;
    }
    const ins = await db.run(
      'INSERT INTO device_groups (name, description, color) VALUES ($1, $2, $3)',
      [name, description, color]
    );
    await writeAuditLog(req, 'CREATE_GROUP', 'device_group', ins.lastInsertId, `Created group ${name}`);
    const row = await db.queryOne('SELECT * FROM device_groups WHERE id = $1', [ins.lastInsertId]);
    res.status(201).json(row);
  } catch (err) {
    console.error('Create group error:', err);
    res.status(500).json({ error: 'Failed to create device group' });
  }
});

router.delete('/groups/:id', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db.run('DELETE FROM device_groups WHERE id = $1', [id]);
    await writeAuditLog(req, 'DELETE_GROUP', 'device_group', id, 'Deleted device group');
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete group error:', err);
    res.status(500).json({ error: 'Failed to delete device group' });
  }
});

// List Devices
router.get('/devices', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const deviceType = String(req.query.deviceType || '').trim();
    const status = String(req.query.status || '').trim();
    const groupId = req.query.groupId ? Number(req.query.groupId) : null;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(d.device_name LIKE $${idx} OR d.hostname LIKE $${idx} OR d.management_ip LIKE $${idx} OR d.location LIKE $${idx})`);
    }
    if (deviceType && deviceType !== 'all') {
      params.push(deviceType);
      conditions.push(`d.device_type = $${params.length}`);
    }
    if (status && status !== 'all') {
      params.push(status);
      conditions.push(`d.status = $${params.length}`);
    }
    if (groupId) {
      params.push(groupId);
      conditions.push(`d.group_id = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const devices = await db.query(
      `SELECT d.*, g.name as group_name, g.color as group_color,
              dc.protocol as cred_protocol, dc.port as cred_port, dc.snmp_version, dc.node_exporter_url
       FROM devices d
       LEFT JOIN device_groups g ON g.id = d.group_id
       LEFT JOIN device_credentials dc ON dc.device_id = d.id
       ${whereClause}
       ORDER BY d.id ASC`,
      params
    );
    res.json(devices);
  } catch (err) {
    console.error('List devices error:', err);
    res.status(500).json({ error: 'Failed to list devices' });
  }
});

// Live Connection Test (before or after saving)
router.post('/devices/test-connection', requirePermission('devices:write'), async (req, res) => {
  try {
    const { host, portInput } = normalizeHostAndPort(req.body?.managementIp, req.body?.port);
    const deviceType = String(req.body?.deviceType || 'linux_server');
    const protocol = String(req.body?.monitoringProtocol || 'icmp');
    const deviceId = req.body?.id ? Number(req.body.id) : null;
    const parsedPort = parsePortInput(portInput);
    if (!parsedPort.ok) {
      res.status(400).json({ error: parsedPort.error });
      return;
    }
    const port = parsedPort.port;

    if (!isValidTargetHost(host)) {
      res.status(400).json({ error: 'Invalid IP address or hostname' });
      return;
    }

    // Load stored encrypted secrets if testing an existing device with blank password fields
    let storedCred: Record<string, string> | null = null;
    if (deviceId && Number.isFinite(deviceId)) {
      storedCred = await db.queryOne<Record<string, string>>(
        'SELECT * FROM device_credentials WHERE device_id = $1',
        [deviceId]
      );
    }

    const password =
      req.body?.password ||
      (storedCred?.encrypted_password ? decryptSecret(storedCred.encrypted_password) : undefined);
    const privateKey =
      req.body?.privateKey ||
      (storedCred?.encrypted_private_key ? decryptSecret(storedCred.encrypted_private_key) : undefined);
    const snmpCommunity =
      req.body?.snmpCommunity ||
      (storedCred?.encrypted_snmp_community ? decryptSecret(storedCred.encrypted_snmp_community) : undefined);
    const snmpV3AuthPass =
      req.body?.snmpV3AuthPass ||
      (storedCred?.encrypted_snmp_v3_auth_pass ? decryptSecret(storedCred.encrypted_snmp_v3_auth_pass) : undefined);
    const snmpV3PrivPass =
      req.body?.snmpV3PrivPass ||
      (storedCred?.encrypted_snmp_v3_priv_pass ? decryptSecret(storedCred.encrypted_snmp_v3_priv_pass) : undefined);

    const effectiveFallbackPort = port > 0 ? port : defaultPortForProtocol(protocol);
    const ping = await runIcmpPing(host, {
      count: 2,
      timeoutMs: Number(req.body?.pingTimeoutMs || 2500),
      fallbackPort: effectiveFallbackPort,
      allowTcpFallback: protocol !== 'icmp',
    });

    let collectorOk = ping.reachable;
    let collectorDetails: Record<string, unknown> = {};
    let collectorError = '';

    if (protocol !== 'icmp') {
      try {
        if (deviceType === 'linux_server') {
          const lx = await collectLinuxMetrics({
            host,
            protocol: (protocol === 'node_exporter' || protocol === 'ssh' || protocol === 'local_host'
              ? protocol
              : 'node_exporter'),
            port: port || undefined,
            username: req.body?.username || storedCred?.username || undefined,
            password,
            privateKey,
            nodeExporterUrl: req.body?.nodeExporterUrl || storedCred?.node_exporter_url || undefined,
          });
          collectorOk = true;
          collectorDetails = {
            hostname: lx.hostname,
            osVersion: lx.osVersion,
            cpuCores: lx.cpuCores,
            cpuUsagePct: lx.cpuUsagePct,
            ramUsagePct: lx.ramUsagePct,
            interfacesFound: lx.interfaces.length,
          };
        } else {
          const mt = await collectMikroTikMetrics({
            host,
            protocol: (protocol as 'routeros_api' | 'routeros_api_ssl' | 'snmp_v2c' | 'snmp_v3'),
            port: port || undefined,
            username: req.body?.username || storedCred?.username || undefined,
            password,
            snmpCommunity,
            snmpV3SecurityLevel: req.body?.snmpV3SecurityLevel,
            snmpV3AuthProto: req.body?.snmpV3AuthProto,
            snmpV3AuthPass,
            snmpV3PrivProto: req.body?.snmpV3PrivProto,
            snmpV3PrivPass,
          });
          collectorOk = true;
          collectorDetails = {
            identity: mt.identity,
            model: mt.model,
            routerOsVersion: mt.routerOsVersion,
            cpuLoad: mt.cpuLoad,
            interfacesFound: mt.interfaces.length,
            pppoeTotal: mt.pppoe.totalUsers,
            pppoeActive: mt.pppoe.activeUsers,
            pppoeInactive: mt.pppoe.inactiveUsers,
            warnings: mt.warnings,
          };
        }
      } catch (err: unknown) {
        collectorOk = false;
        collectorError = err instanceof Error ? err.message : 'Protocol handshake failed';
      }
    }

    const serverOutboundIp =
      !collectorOk && deviceType.startsWith('mikrotik')
        ? await getServerOutboundPublicIp().catch(() => null)
        : null;

    res.json({
      ping,
      collectorOk,
      collectorDetails,
      collectorError,
      serverOutboundIp,
    });
  } catch (err) {
    console.error('Test connection error:', err);
    res.status(500).json({ error: 'Connection test failed' });
  }
});

// Create Device
router.post('/devices', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const b = req.body || {};
    const deviceName = String(b.deviceName || '').trim();
    const { host: managementIp, portInput } = normalizeHostAndPort(b.managementIp, b.port);
    const deviceType = String(b.deviceType || 'mikrotik_router');

    if (!deviceName || !isValidTargetHost(managementIp)) {
      res.status(400).json({ error: 'Valid device name and management IP/hostname are required' });
      return;
    }

    const allowedTypes = ['mikrotik_router', 'mikrotik_switch', 'linux_server'];
    if (!allowedTypes.includes(deviceType)) {
      res.status(400).json({ error: 'Unsupported device type' });
      return;
    }

    const defaultRole =
      deviceType === 'linux_server'
        ? 'linux_server'
        : b.topologyRole || 'access_router';

    const protocol = String(b.monitoringProtocol || 'icmp');

    const parsedPort = parsePortInput(portInput);
    if (!parsedPort.ok) {
      res.status(400).json({ error: parsedPort.error });
      return;
    }

    const ins = await db.run(
      `INSERT INTO devices (
        group_id, device_name, hostname, management_ip, mac_address, vendor, model, operating_system,
        device_type, topology_role, location, description, monitoring_enabled, monitoring_protocol,
        ping_interval_sec, poll_interval_sec, ping_timeout_ms, ping_retries, failure_threshold, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, 'UNKNOWN')`,
      [
        b.groupId ? Number(b.groupId) : null,
        deviceName,
        String(b.hostname || deviceName),
        managementIp,
        String(b.macAddress || ''),
        String(b.vendor || (deviceType.startsWith('mikrotik') ? 'MikroTik' : 'Linux')),
        String(b.model || ''),
        String(b.operatingSystem || ''),
        deviceType,
        defaultRole,
        String(b.location || ''),
        String(b.description || ''),
        b.monitoringEnabled === false ? 0 : 1,
        protocol,
        Math.max(5, Number(b.pingIntervalSec || 15)),
        Math.max(5, Number(b.pollIntervalSec || 30)),
        Math.max(500, Number(b.pingTimeoutMs || 2000)),
        Math.max(1, Number(b.pingRetries || 2)),
        Math.max(1, Number(b.failureThreshold || 3)),
      ]
    );

    const deviceId = ins.lastInsertId;

    await db.run(
      `INSERT INTO device_credentials (
        device_id, protocol, port, username, encrypted_password, encrypted_private_key,
        snmp_version, encrypted_snmp_community, snmp_v3_security_level, snmp_v3_auth_proto,
        encrypted_snmp_v3_auth_pass, snmp_v3_priv_proto, encrypted_snmp_v3_priv_pass,
        node_exporter_url, use_tls
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        deviceId,
        protocol,
        parsedPort.port,
        String(b.username || ''),
        encryptSecret(String(b.password || '')),
        encryptSecret(String(b.privateKey || '')),
        protocol === 'snmp_v3' ? 'v3' : 'v2c',
        encryptSecret(String(b.snmpCommunity || '')),
        String(b.snmpV3SecurityLevel || 'authPriv'),
        String(b.snmpV3AuthProto || 'SHA'),
        encryptSecret(String(b.snmpV3AuthPass || '')),
        String(b.snmpV3PrivProto || 'AES'),
        encryptSecret(String(b.snmpV3PrivPass || '')),
        String(b.nodeExporterUrl || ''),
        protocol === 'routeros_api_ssl' ? 1 : 0,
      ]
    );

    // Position on topology canvas cleanly without overlap
    const countRow = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM topology_layouts');
    const idx = Number(countRow?.cnt || 0);
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    await db.run(
      `INSERT INTO topology_layouts (device_id, pos_x, pos_y, group_label) VALUES ($1, $2, $3, $4)`,
      [deviceId, 120 + col * 260, 100 + row * 190, String(b.location || '')]
    );

    await writeAuditLog(req, 'CREATE_DEVICE', 'device', deviceId, `Added ${deviceName} (${managementIp})`);

    // Trigger immediate background poll
    void scheduler.pollSingleDevice(deviceId, true);

    const created = await db.queryOne('SELECT * FROM devices WHERE id = $1', [deviceId]);
    res.status(201).json(created);
  } catch (err) {
    console.error('Create device error:', err);
    res.status(500).json({ error: 'Failed to create device' });
  }
});

// Bulk Import Devices
router.post('/devices/bulk', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const items = Array.isArray(req.body?.devices) ? req.body.devices : [];
    if (items.length === 0 || items.length > 200) {
      res.status(400).json({ error: 'Provide between 1 and 200 devices for bulk import' });
      return;
    }

    const createdIds: number[] = [];
    const errors: Array<{ index: number; error: string }> = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i] || {};
      const name = String(item.deviceName || '').trim();
      const ip = String(item.managementIp || '').trim();
      const dtype = String(item.deviceType || 'mikrotik_router');

      if (!name || !isValidTargetHost(ip)) {
        errors.push({ index: i, error: 'Missing deviceName or invalid managementIp' });
        continue;
      }

      const ins = await db.run(
        `INSERT INTO devices (
          device_name, hostname, management_ip, vendor, device_type, topology_role,
          location, monitoring_enabled, monitoring_protocol, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, 'UNKNOWN')`,
        [
          name,
          String(item.hostname || name),
          ip,
          dtype.startsWith('mikrotik') ? 'MikroTik' : 'Linux',
          ['mikrotik_router', 'mikrotik_switch', 'linux_server'].includes(dtype) ? dtype : 'mikrotik_router',
          dtype === 'linux_server' ? 'linux_server' : 'access_router',
          String(item.location || ''),
          String(item.monitoringProtocol || 'icmp'),
        ]
      );
      const bulkPort = parsePortInput(item.port);
      await db.run(
        `INSERT INTO device_credentials (device_id, protocol, port, username, encrypted_password, encrypted_snmp_community)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          ins.lastInsertId,
          String(item.monitoringProtocol || 'icmp'),
          bulkPort.ok ? bulkPort.port : 0,
          String(item.username || ''),
          encryptSecret(String(item.password || '')),
          encryptSecret(String(item.snmpCommunity || '')),
        ]
      );
      await db.run(
        `INSERT INTO topology_layouts (device_id, pos_x, pos_y) VALUES ($1, $2, $3)`,
        [ins.lastInsertId, 120 + (i % 4) * 260, 120 + Math.floor(i / 4) * 190]
      );
      createdIds.push(ins.lastInsertId);
      void scheduler.pollSingleDevice(ins.lastInsertId, true);
    }

    await writeAuditLog(req, 'BULK_IMPORT_DEVICES', 'device', 'bulk', `Imported ${createdIds.length} devices`);
    res.status(201).json({ imported: createdIds.length, errors });
  } catch (err) {
    console.error('Bulk import error:', err);
    res.status(500).json({ error: 'Bulk import failed' });
  }
});

// Get Device Detail (never exposes plaintext secrets)
router.get('/devices/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const device = await db.queryOne(
      `SELECT d.*, g.name as group_name, g.color as group_color
       FROM devices d
       LEFT JOIN device_groups g ON g.id = d.group_id
       WHERE d.id = $1`,
      [id]
    );
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const cred = await db.queryOne<{
      protocol: string;
      port: number;
      username: string;
      encrypted_password: string;
      encrypted_private_key: string;
      snmp_version: string;
      encrypted_snmp_community: string;
      snmp_v3_security_level: string;
      snmp_v3_auth_proto: string;
      encrypted_snmp_v3_auth_pass: string;
      snmp_v3_priv_proto: string;
      encrypted_snmp_v3_priv_pass: string;
      node_exporter_url: string;
      use_tls: number | boolean;
    }>('SELECT * FROM device_credentials WHERE device_id = $1', [id]);

    const interfaces = await db.query(
      'SELECT * FROM interfaces WHERE device_id = $1 ORDER BY if_index ASC, name ASC',
      [id]
    );

    const logs = await db.query(
      'SELECT * FROM monitoring_logs WHERE device_id = $1 ORDER BY id DESC LIMIT 30',
      [id]
    );

    const pppoeUsers = await db.query(
      `SELECT id, username, service, profile, status, disabled, ip_address, caller_id, uptime, last_logged_out, comment, updated_at
       FROM mikrotik_pppoe_users
       WHERE device_id = $1
       ORDER BY status ASC, username ASC`,
      [id]
    );

    res.json({
      device,
      credentials: cred
        ? {
            protocol: cred.protocol,
            port: cred.port,
            username: cred.username,
            hasPassword: Boolean(cred.encrypted_password),
            hasPrivateKey: Boolean(cred.encrypted_private_key),
            snmpVersion: cred.snmp_version,
            hasSnmpCommunity: Boolean(cred.encrypted_snmp_community),
            snmpV3SecurityLevel: cred.snmp_v3_security_level,
            snmpV3AuthProto: cred.snmp_v3_auth_proto,
            hasSnmpV3AuthPass: Boolean(cred.encrypted_snmp_v3_auth_pass),
            snmpV3PrivProto: cred.snmp_v3_priv_proto,
            hasSnmpV3PrivPass: Boolean(cred.encrypted_snmp_v3_priv_pass),
            nodeExporterUrl: cred.node_exporter_url,
            useTls: Boolean(cred.use_tls),
          }
        : null,
      interfaces,
      pppoeUsers,
      logs,
    });
  } catch (err) {
    console.error('Get device error:', err);
    res.status(500).json({ error: 'Failed to load device details' });
  }
});

// Update Device
router.put('/devices/:id', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const existing = await db.queryOne('SELECT id FROM devices WHERE id = $1', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const b = req.body || {};
    const normalizedUpdate = b.managementIp
      ? normalizeHostAndPort(b.managementIp, b.port)
      : { host: '', portInput: b.port };

    if (b.managementIp && !isValidTargetHost(normalizedUpdate.host)) {
      res.status(400).json({ error: 'Invalid IP address or hostname' });
      return;
    }

    const parsedPort = parsePortInput(normalizedUpdate.portInput);
    if (normalizedUpdate.portInput !== undefined && !parsedPort.ok) {
      res.status(400).json({ error: parsedPort.error });
      return;
    }

    await db.run(
      `UPDATE devices
       SET group_id = $1,
           device_name = COALESCE(NULLIF($2, ''), device_name),
           hostname = COALESCE($3, hostname),
           management_ip = COALESCE(NULLIF($4, ''), management_ip),
           mac_address = COALESCE($5, mac_address),
           vendor = COALESCE($6, vendor),
           model = COALESCE($7, model),
           operating_system = COALESCE($8, operating_system),
           device_type = COALESCE(NULLIF($9, ''), device_type),
           topology_role = COALESCE(NULLIF($10, ''), topology_role),
           location = COALESCE($11, location),
           description = COALESCE($12, description),
           monitoring_enabled = COALESCE($13, monitoring_enabled),
           monitoring_protocol = COALESCE(NULLIF($14, ''), monitoring_protocol),
           ping_interval_sec = COALESCE($15, ping_interval_sec),
           poll_interval_sec = COALESCE($16, poll_interval_sec),
           ping_timeout_ms = COALESCE($17, ping_timeout_ms),
           ping_retries = COALESCE($18, ping_retries),
           failure_threshold = COALESCE($19, failure_threshold),
           updated_at = NOW()
       WHERE id = $20`,
      [
        b.groupId !== undefined ? (b.groupId ? Number(b.groupId) : null) : null,
        b.deviceName ?? '',
        b.hostname ?? '',
        normalizedUpdate.host,
        b.macAddress ?? '',
        b.vendor ?? '',
        b.model ?? '',
        b.operatingSystem ?? '',
        b.deviceType ?? '',
        b.topologyRole ?? '',
        b.location ?? '',
        b.description ?? '',
        b.monitoringEnabled !== undefined ? (b.monitoringEnabled ? 1 : 0) : null,
        b.monitoringProtocol ?? '',
        b.pingIntervalSec ? Math.max(5, Number(b.pingIntervalSec)) : null,
        b.pollIntervalSec ? Math.max(5, Number(b.pollIntervalSec)) : null,
        b.pingTimeoutMs ? Math.max(500, Number(b.pingTimeoutMs)) : null,
        b.pingRetries ? Math.max(1, Number(b.pingRetries)) : null,
        b.failureThreshold ? Math.max(1, Number(b.failureThreshold)) : null,
        id,
      ]
    );

    // Update encrypted credentials selectively (preserve existing secrets if omitted)
    const currCred = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM device_credentials WHERE device_id = $1',
      [id]
    );
    const nextPort = normalizedUpdate.portInput !== undefined && parsedPort.ok ? parsedPort.port : null;
    if (currCred) {
      await db.run(
        `UPDATE device_credentials
         SET protocol = COALESCE(NULLIF($1, ''), protocol),
             port = COALESCE($2, port),
             username = COALESCE($3, username),
             encrypted_password = CASE WHEN $4 <> '' THEN $5 ELSE encrypted_password END,
             encrypted_private_key = CASE WHEN $6 <> '' THEN $7 ELSE encrypted_private_key END,
             snmp_version = COALESCE(NULLIF($8, ''), snmp_version),
             encrypted_snmp_community = CASE WHEN $9 <> '' THEN $10 ELSE encrypted_snmp_community END,
             snmp_v3_security_level = COALESCE(NULLIF($11, ''), snmp_v3_security_level),
             snmp_v3_auth_proto = COALESCE(NULLIF($12, ''), snmp_v3_auth_proto),
             encrypted_snmp_v3_auth_pass = CASE WHEN $13 <> '' THEN $14 ELSE encrypted_snmp_v3_auth_pass END,
             snmp_v3_priv_proto = COALESCE(NULLIF($15, ''), snmp_v3_priv_proto),
             encrypted_snmp_v3_priv_pass = CASE WHEN $16 <> '' THEN $17 ELSE encrypted_snmp_v3_priv_pass END,
             node_exporter_url = COALESCE($18, node_exporter_url),
             use_tls = CASE WHEN $19 <> '' THEN ($19 = 'routeros_api_ssl') ELSE use_tls END,
             updated_at = NOW()
         WHERE device_id = $20`,
        [
          b.monitoringProtocol ?? '',
          nextPort,
          b.username ?? currCred.username ?? '',
          b.password || '',
          b.password ? encryptSecret(String(b.password)) : '',
          b.privateKey || '',
          b.privateKey ? encryptSecret(String(b.privateKey)) : '',
          b.monitoringProtocol === 'snmp_v3' ? 'v3' : b.monitoringProtocol === 'snmp_v2c' ? 'v2c' : '',
          b.snmpCommunity || '',
          b.snmpCommunity ? encryptSecret(String(b.snmpCommunity)) : '',
          b.snmpV3SecurityLevel ?? '',
          b.snmpV3AuthProto ?? '',
          b.snmpV3AuthPass || '',
          b.snmpV3AuthPass ? encryptSecret(String(b.snmpV3AuthPass)) : '',
          b.snmpV3PrivProto ?? '',
          b.snmpV3PrivPass || '',
          b.snmpV3PrivPass ? encryptSecret(String(b.snmpV3PrivPass)) : '',
          b.nodeExporterUrl ?? currCred.node_exporter_url ?? '',
          b.monitoringProtocol ?? '',
          id,
        ]
      );
    } else {
      await db.run(
        `INSERT INTO device_credentials (
          device_id, protocol, port, username, encrypted_password, encrypted_private_key,
          snmp_version, encrypted_snmp_community, snmp_v3_security_level, snmp_v3_auth_proto,
          encrypted_snmp_v3_auth_pass, snmp_v3_priv_proto, encrypted_snmp_v3_priv_pass,
          node_exporter_url, use_tls
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          id,
          String(b.monitoringProtocol || 'icmp'),
          nextPort ?? 0,
          String(b.username || ''),
          encryptSecret(String(b.password || '')),
          encryptSecret(String(b.privateKey || '')),
          b.monitoringProtocol === 'snmp_v3' ? 'v3' : 'v2c',
          encryptSecret(String(b.snmpCommunity || '')),
          String(b.snmpV3SecurityLevel || 'authPriv'),
          String(b.snmpV3AuthProto || 'SHA'),
          encryptSecret(String(b.snmpV3AuthPass || '')),
          String(b.snmpV3PrivProto || 'AES'),
          encryptSecret(String(b.snmpV3PrivPass || '')),
          String(b.nodeExporterUrl || ''),
          b.monitoringProtocol === 'routeros_api_ssl' ? 1 : 0,
        ]
      );
    }

    await writeAuditLog(req, 'UPDATE_DEVICE', 'device', id, `Updated device configuration`);
    void scheduler.pollSingleDevice(id, true);

    const updated = await db.queryOne('SELECT * FROM devices WHERE id = $1', [id]);
    res.json(updated);
  } catch (err) {
    console.error('Update device error:', err);
    res.status(500).json({ error: 'Failed to update device' });
  }
});

// Delete Device
router.delete('/devices/:id', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const dev = await db.queryOne<{ device_name: string }>('SELECT device_name FROM devices WHERE id = $1', [id]);
    if (!dev) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    await db.run('DELETE FROM devices WHERE id = $1', [id]);
    await writeAuditLog(req, 'DELETE_DEVICE', 'device', id, `Deleted device ${dev.device_name}`);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete device error:', err);
    res.status(500).json({ error: 'Failed to delete device' });
  }
});

// Enable/Disable Monitoring
router.post('/devices/:id/toggle', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const dev = await db.queryOne<{ monitoring_enabled: number | boolean; device_name: string }>(
      'SELECT monitoring_enabled, device_name FROM devices WHERE id = $1',
      [id]
    );
    if (!dev) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    const nextVal = dev.monitoring_enabled ? 0 : 1;
    await db.run('UPDATE devices SET monitoring_enabled = $1, updated_at = NOW() WHERE id = $2', [
      nextVal,
      id,
    ]);
    await writeAuditLog(
      req,
      nextVal ? 'ENABLE_MONITORING' : 'DISABLE_MONITORING',
      'device',
      id,
      `${nextVal ? 'Enabled' : 'Paused'} monitoring for ${dev.device_name}`
    );
    if (nextVal) void scheduler.pollSingleDevice(id, true);
    res.json({ monitoringEnabled: Boolean(nextVal) });
  } catch (err) {
    console.error('Toggle monitoring error:', err);
    res.status(500).json({ error: 'Failed to toggle monitoring' });
  }
});

// Trigger On-Demand Poll
router.post('/devices/:id/poll', requirePermission('devices:write'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    await scheduler.pollSingleDevice(id, true);
    const updated = await db.queryOne('SELECT * FROM devices WHERE id = $1', [id]);
    res.json(updated);
  } catch (err) {
    console.error('Manual poll error:', err);
    res.status(500).json({ error: 'Failed to poll device' });
  }
});

// Toggle Interface Monitoring
router.put('/devices/:id/interfaces/:ifaceId', requirePermission('devices:write'), async (req, res) => {
  try {
    const deviceId = Number(req.params.id);
    const ifaceId = Number(req.params.ifaceId);
    const monitored = req.body?.monitored ? 1 : 0;
    await db.run('UPDATE interfaces SET monitored = $1 WHERE id = $2 AND device_id = $3', [
      monitored,
      ifaceId,
      deviceId,
    ]);
    res.json({ ok: true, monitored: Boolean(monitored) });
  } catch (err) {
    console.error('Update interface error:', err);
    res.status(500).json({ error: 'Failed to update interface monitoring' });
  }
});

// Per-Interface Traffic History
router.get('/devices/:id/interfaces/:ifaceId/history', async (req, res) => {
  try {
    const deviceId = Number(req.params.id);
    const ifaceId = Number(req.params.ifaceId);
    const range = String(req.query.range || '1h');
    const rangeMs: Record<string, number> = {
      '15m': 15 * 60_000,
      '1h': 3600_000,
      '6h': 6 * 3600_000,
      '24h': 24 * 3600_000,
      '7d': 7 * 86400_000,
      '30d': 30 * 86400_000,
    };
    const since = new Date(Date.now() - (rangeMs[range] || 3600_000)).toISOString();

    const rows = await db.query(
      `SELECT time, rx_bps, tx_bps, rx_errors, tx_errors, rx_drops, tx_drops, oper_status
       FROM interface_metrics
       WHERE device_id = $1 AND interface_id = $2 AND time >= $3
       ORDER BY time ASC LIMIT 400`,
      [deviceId, ifaceId, since]
    );
    res.json(rows);
  } catch (err) {
    console.error('Interface history error:', err);
    res.status(500).json({ error: 'Failed to load interface history' });
  }
});

export default router;
