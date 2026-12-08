import net from 'node:net';
import { db } from '../db/index.ts';

export interface RadiusConfigStatus {
  enabled: boolean;
  host: string;
  authPort: number;
  acctPort: number;
  nasIdentifier: string;
  reachable: boolean;
  totalAccounts: number;
  onlineAccounts: number;
}

function checkTcpPort(host: string, port: number, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port, timeout: timeoutMs });
    sock.once('connect', () => {
      sock.destroy();
      resolve(true);
    });
    sock.once('timeout', () => {
      sock.destroy();
      resolve(false);
    });
    sock.once('error', () => {
      sock.destroy();
      resolve(false);
    });
  });
}

export async function getRadiusStatus(): Promise<RadiusConfigStatus> {
  const rows = await db.query<{ key: string; value: string }>(
    `SELECT key, value FROM system_settings WHERE key IN ('radius_enabled', 'radius_host', 'radius_port', 'radius_acct_port', 'radius_nas_identifier')`
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const enabled = map.get('radius_enabled') === '1';
  const host = map.get('radius_host') || '127.0.0.1';
  const authPort = Number(map.get('radius_port') || 1812);
  const acctPort = Number(map.get('radius_acct_port') || 1813);
  const nasIdentifier = map.get('radius_nas_identifier') || 'khalifa-nas';

  const counts = await db.queryOne<{ total: number; online: number }>(
    `SELECT COUNT(*) as total, SUM(CASE WHEN session_status = 'online' THEN 1 ELSE 0 END) as online FROM radius_accounts`
  );

  let reachable = false;
  if (enabled && host) {
    reachable = await checkTcpPort(host, authPort, 1500);
  }

  return {
    enabled,
    host,
    authPort,
    acctPort,
    nasIdentifier,
    reachable,
    totalAccounts: Number(counts?.total || 0),
    onlineAccounts: Number(counts?.online || 0),
  };
}

export async function syncCustomerToRadius(params: {
  customerId: number;
  username: string;
  groupName: string;
  ipAddress?: string;
  isolated?: boolean;
}): Promise<void> {
  if (!params.username) return;
  const targetGroup = params.isolated ? 'ISOLIR' : params.groupName || 'default';
  const existing = await db.queryOne<{ id: number }>(
    'SELECT id FROM radius_accounts WHERE username = $1',
    [params.username]
  );

  if (existing) {
    await db.run(
      `UPDATE radius_accounts
       SET customer_id = $1, group_name = $2, framed_ip = COALESCE(NULLIF($3, ''), framed_ip), last_sync_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $4`,
      [params.customerId, targetGroup, params.ipAddress || '', existing.id]
    );
  } else {
    await db.run(
      `INSERT INTO radius_accounts (customer_id, username, group_name, framed_ip, session_status, last_sync_at)
       VALUES ($1, $2, $3, $4, 'offline', CURRENT_TIMESTAMP)`,
      [params.customerId, params.username, targetGroup, params.ipAddress || '']
    );
  }
}

export async function syncAllCustomersToRadius(): Promise<{ synced: number }> {
  const rows = await db.query<{
    customer_id: number;
    status: string;
    pppoe_username: string;
    ip_address: string;
    radius_group: string | null;
    mikrotik_profile: string | null;
  }>(
    `SELECT c.id as customer_id, c.status, cs.pppoe_username, cs.ip_address, p.radius_group, p.mikrotik_profile
     FROM customers c
     JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE c.is_deleted = 0 AND cs.pppoe_username != ''`
  );

  let synced = 0;
  for (const r of rows) {
    await syncCustomerToRadius({
      customerId: r.customer_id,
      username: r.pppoe_username,
      groupName: r.radius_group || r.mikrotik_profile || 'default',
      ipAddress: r.ip_address,
      isolated: r.status === 'isolated',
    });
    synced++;
  }
  return { synced };
}
