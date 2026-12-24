import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { Pool } from 'pg';
import { initBillingSqliteTables, seedBillingDefaults } from './billingSchema.ts';

export type DbEngine = 'postgres' | 'sqlite';

class NetWatchDatabase {
  public readonly engine: DbEngine;
  private pgPool: Pool | null = null;
  private sqliteDb: DatabaseSync | null = null;
  private txChain: Promise<unknown> = Promise.resolve();

  constructor() {
    const usePostgres =
      process.env.DB_CLIENT === 'postgres' ||
      Boolean(process.env.PGHOST && process.env.PGDATABASE && process.env.PGUSER);

    if (usePostgres) {
      this.engine = 'postgres';
      this.pgPool = new Pool({
        host: process.env.PGHOST,
        port: Number(process.env.PGPORT || 5432),
        database: process.env.PGDATABASE,
        user: process.env.PGUSER,
        password: process.env.PGPASSWORD,
        max: 20,
        connectionTimeoutMillis: 10000,
      });
      this.pgPool.on('error', (err) => {
        console.error('[DB] Unexpected PostgreSQL pool error:', err);
      });
    } else {
      this.engine = 'sqlite';
      const dbPath = path.resolve(process.cwd(), process.env.SQLITE_PATH || 'data/netwatch.db');
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      this.sqliteDb = new DatabaseSync(dbPath);
      this.sqliteDb.exec('PRAGMA busy_timeout = 5000;');
      this.sqliteDb.exec('PRAGMA journal_mode = TRUNCATE;');
      this.sqliteDb.exec('PRAGMA foreign_keys = ON;');
      this.sqliteDb.exec('PRAGMA synchronous = FULL;');
    }
  }

  private normalizeParams(params: unknown[]): (string | number | bigint | Uint8Array | null)[] {
    return params.map((p) => {
      if (p === undefined || p === null) return null;
      if (typeof p === 'boolean') return p ? 1 : 0;
      if (p instanceof Date) return p.toISOString();
      if (typeof p === 'string' || typeof p === 'number' || typeof p === 'bigint') return p;
      if (p instanceof Uint8Array) return p;
      return JSON.stringify(p);
    });
  }

  private prepareSqliteQuery(
    sql: string,
    params: unknown[]
  ): { sql: string; params: (string | number | bigint | Uint8Array | null)[] } {
    const normalized = this.normalizeParams(params);
    const expanded: (string | number | bigint | Uint8Array | null)[] = [];
    let hasPositional = false;

    // Parse outside single-quoted string literals so string content is untouched
    let out = '';
    let i = 0;
    while (i < sql.length) {
      const ch = sql[i];
      if (ch === "'") {
        let j = i + 1;
        while (j < sql.length) {
          if (sql[j] === "'" && sql[j + 1] === "'") {
            j += 2;
            continue;
          }
          if (sql[j] === "'") {
            j += 1;
            break;
          }
          j += 1;
        }
        out += sql.slice(i, j);
        i = j;
        continue;
      }

      if (ch === '$') {
        const rest = sql.slice(i);
        const match = /^\$(\d+)/.exec(rest);
        if (match) {
          hasPositional = true;
          const idx = Number(match[1]) - 1;
          expanded.push(idx >= 0 && idx < normalized.length ? normalized[idx] : null);
          out += '?';
          i += match[0].length;
          continue;
        }
      }

      out += ch;
      i += 1;
    }

    out = out.replace(/\bNOW\(\)/gi, 'CURRENT_TIMESTAMP').replace(/\bILIKE\b/gi, 'LIKE');

    return {
      sql: out,
      params: hasPositional ? expanded : normalized,
    };
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (this.engine === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query(sql, params);
      return res.rows as T[];
    }
    if (!this.sqliteDb) throw new Error('SQLite not initialized');
    const prepared = this.prepareSqliteQuery(sql, params);
    const stmt = this.sqliteDb.prepare(prepared.sql);
    const rows = stmt.all(...prepared.params);
    return rows as T[];
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async run(
    sql: string,
    params: unknown[] = []
  ): Promise<{ lastInsertId: number; changes: number }> {
    if (this.engine === 'postgres' && this.pgPool) {
      const hasReturning = /\bRETURNING\b/i.test(sql);
      const isInsert = /^\s*INSERT\b/i.test(sql);
      const finalSql = isInsert && !hasReturning ? `${sql} RETURNING id` : sql;
      const res = await this.pgPool.query(finalSql, params);
      const idVal = res.rows?.[0]?.id;
      return {
        lastInsertId: typeof idVal === 'number' ? idVal : Number(idVal || 0),
        changes: res.rowCount ?? 0,
      };
    }
    if (!this.sqliteDb) throw new Error('SQLite not initialized');
    const withoutReturning = sql.replace(/\s+RETURNING\s+id\s*$/i, '');
    const prepared = this.prepareSqliteQuery(withoutReturning, params);
    const stmt = this.sqliteDb.prepare(prepared.sql);
    const info = stmt.run(...prepared.params);
    return {
      lastInsertId: Number(info.lastInsertRowid || 0),
      changes: Number(info.changes || 0),
    };
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const runTx = async (): Promise<T> => {
      if (this.engine === 'postgres' && this.pgPool) {
        const client = await this.pgPool.connect();
        try {
          await client.query('BEGIN');
          const res = await fn();
          await client.query('COMMIT');
          return res;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      }
      if (!this.sqliteDb) throw new Error('SQLite not initialized');
      this.sqliteDb.exec('BEGIN IMMEDIATE;');
      try {
        const res = await fn();
        this.sqliteDb.exec('COMMIT;');
        return res;
      } catch (err) {
        this.sqliteDb.exec('ROLLBACK;');
        throw err;
      }
    };

    const next = this.txChain.then(runTx, runTx);
    this.txChain = next.catch(() => undefined);
    return next;
  }

  async initSchemaAndSeeds(): Promise<void> {
    if (this.engine === 'postgres' && this.pgPool) {
      const migrationPath = path.resolve(process.cwd(), 'db/migrations/001_init_timescaledb.sql');
      if (fs.existsSync(migrationPath)) {
        const sql = fs.readFileSync(migrationPath, 'utf8');
        await this.pgPool.query(sql);
      }
      const billingMigrationPath = path.resolve(process.cwd(), 'db/migrations/002_khalifa_billing.sql');
      if (fs.existsSync(billingMigrationPath)) {
        const billingSql = fs.readFileSync(billingMigrationPath, 'utf8');
        await this.pgPool.query(billingSql);
      }
      const enhMigrationPath = path.resolve(process.cwd(), 'db/migrations/003_isp_enhancements.sql');
      if (fs.existsSync(enhMigrationPath)) {
        const enhSql = fs.readFileSync(enhMigrationPath, 'utf8');
        await this.pgPool.query(enhSql);
      }
      const genieMigrationPath = path.resolve(process.cwd(), 'db/migrations/004_genieacs_complete.sql');
      if (fs.existsSync(genieMigrationPath)) {
        const genieSql = fs.readFileSync(genieMigrationPath, 'utf8');
        await this.pgPool.query(genieSql);
      }
      const widgetWaMigrationPath = path.resolve(process.cwd(), 'db/migrations/005_widgets_and_wa_compliance.sql');
      if (fs.existsSync(widgetWaMigrationPath)) {
        const widgetWaSql = fs.readFileSync(widgetWaMigrationPath, 'utf8');
        await this.pgPool.query(widgetWaSql);
      }
      const waTplToggleMigrationPath = path.resolve(process.cwd(), 'db/migrations/006_whatsapp_template_toggle.sql');
      if (fs.existsSync(waTplToggleMigrationPath)) {
        const waTplToggleSql = fs.readFileSync(waTplToggleMigrationPath, 'utf8');
        await this.pgPool.query(waTplToggleSql);
      }
      const isolirTrackMigrationPath = path.resolve(process.cwd(), 'db/migrations/007_isolir_profile_tracking.sql');
      if (fs.existsSync(isolirTrackMigrationPath)) {
        const isolirTrackSql = fs.readFileSync(isolirTrackMigrationPath, 'utf8');
        await this.pgPool.query(isolirTrackSql);
      }
      const staticIsolirMigrationPath = path.resolve(process.cwd(), 'db/migrations/008_static_ip_isolir.sql');
      if (fs.existsSync(staticIsolirMigrationPath)) {
        const staticIsolirSql = fs.readFileSync(staticIsolirMigrationPath, 'utf8');
        await this.pgPool.query(staticIsolirSql);
      }
      const hotspotMigrationPath = path.resolve(process.cwd(), 'db/migrations/009_hotspot_mikhmon.sql');
      if (fs.existsSync(hotspotMigrationPath)) {
        const hotspotSql = fs.readFileSync(hotspotMigrationPath, 'utf8');
        await this.pgPool.query(hotspotSql);
      }
      const hotspotSingleCodePath = path.resolve(process.cwd(), 'db/migrations/010_hotspot_single_code_validity.sql');
      if (fs.existsSync(hotspotSingleCodePath)) {
        const hotspotSingleSql = fs.readFileSync(hotspotSingleCodePath, 'utf8');
        await this.pgPool.query(hotspotSingleSql);
      }
      const hotspotDesignColorsPath = path.resolve(process.cwd(), 'db/migrations/011_hotspot_voucher_design_price_colors.sql');
      if (fs.existsSync(hotspotDesignColorsPath)) {
        const hotspotDesignSql = fs.readFileSync(hotspotDesignColorsPath, 'utf8');
        await this.pgPool.query(hotspotDesignSql);
      }
      const multiBranchPath = path.resolve(process.cwd(), 'db/migrations/012_multi_branch.sql');
      if (fs.existsSync(multiBranchPath)) {
        const multiBranchSql = fs.readFileSync(multiBranchPath, 'utf8');
        await this.pgPool.query(multiBranchSql);
      }
      const branchFeeSplitPath = path.resolve(process.cwd(), 'db/migrations/013_branch_fee_split.sql');
      if (fs.existsSync(branchFeeSplitPath)) {
        const branchFeeSplitSql = fs.readFileSync(branchFeeSplitPath, 'utf8');
        await this.pgPool.query(branchFeeSplitSql);
      }
      const branchCashAccPath = path.resolve(process.cwd(), 'db/migrations/014_branch_cash_accounts.sql');
      if (fs.existsSync(branchCashAccPath)) {
        const branchCashAccSql = fs.readFileSync(branchCashAccPath, 'utf8');
        await this.pgPool.query(branchCashAccSql);
      }
      const hotspotOrientationPath = path.resolve(process.cwd(), 'db/migrations/015_hotspot_voucher_orientation.sql');
      if (fs.existsSync(hotspotOrientationPath)) {
        const hotspotOrientationSql = fs.readFileSync(hotspotOrientationPath, 'utf8');
        await this.pgPool.query(hotspotOrientationSql);
      }
      const offlineAlertPath = path.resolve(process.cwd(), 'db/migrations/016_customer_offline_telegram.sql');
      if (fs.existsSync(offlineAlertPath)) {
        const offlineAlertSql = fs.readFileSync(offlineAlertPath, 'utf8');
        await this.pgPool.query(offlineAlertSql);
      }
    } else if (this.sqliteDb) {
      this.sqliteDb.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL DEFAULT '',
          password_hash TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          last_login_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS roles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          description TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS permissions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE,
          description TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS user_roles (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
          PRIMARY KEY (user_id, role_id)
        );

        CREATE TABLE IF NOT EXISTS role_permissions (
          role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
          permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
          PRIMARY KEY (role_id, permission_id)
        );

        CREATE TABLE IF NOT EXISTS device_groups (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          description TEXT NOT NULL DEFAULT '',
          color TEXT NOT NULL DEFAULT '#3B82F6',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS devices (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          group_id INTEGER REFERENCES device_groups(id) ON DELETE SET NULL,
          device_name TEXT NOT NULL,
          hostname TEXT NOT NULL DEFAULT '',
          management_ip TEXT NOT NULL,
          mac_address TEXT NOT NULL DEFAULT '',
          vendor TEXT NOT NULL DEFAULT '',
          model TEXT NOT NULL DEFAULT '',
          operating_system TEXT NOT NULL DEFAULT '',
          device_type TEXT NOT NULL CHECK (device_type IN ('mikrotik_router', 'mikrotik_switch', 'linux_server')),
          topology_role TEXT NOT NULL DEFAULT 'access_router' CHECK (topology_role IN ('core_router', 'distribution_router', 'access_router', 'linux_server')),
          location TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          monitoring_enabled INTEGER NOT NULL DEFAULT 1,
          monitoring_protocol TEXT NOT NULL DEFAULT 'icmp',
          ping_interval_sec INTEGER NOT NULL DEFAULT 15,
          poll_interval_sec INTEGER NOT NULL DEFAULT 30,
          ping_timeout_ms INTEGER NOT NULL DEFAULT 2000,
          ping_retries INTEGER NOT NULL DEFAULT 2,
          failure_threshold INTEGER NOT NULL DEFAULT 3,
          status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (status IN ('UP', 'DEGRADED', 'DOWN', 'UNKNOWN')),
          consecutive_failures INTEGER NOT NULL DEFAULT 0,
          last_seen TEXT,
          uptime_seconds INTEGER NOT NULL DEFAULT 0,
          cpu_cores INTEGER NOT NULL DEFAULT 0,
          total_memory_bytes INTEGER NOT NULL DEFAULT 0,
          cpu_usage REAL,
          ram_usage REAL,
          disk_usage REAL,
          latency_ms REAL,
          packet_loss REAL,
          rx_bps REAL NOT NULL DEFAULT 0,
          tx_bps REAL NOT NULL DEFAULT 0,
          board_name TEXT NOT NULL DEFAULT '',
          serial_number TEXT NOT NULL DEFAULT '',
          kernel_version TEXT NOT NULL DEFAULT '',
          cpu_temp_c REAL,
          pppoe_total INTEGER NOT NULL DEFAULT 0,
          pppoe_active INTEGER NOT NULL DEFAULT 0,
          pppoe_inactive INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_devices_ip ON devices(management_ip);
        CREATE INDEX IF NOT EXISTS idx_devices_type ON devices(device_type);
        CREATE INDEX IF NOT EXISTS idx_devices_status ON devices(status);

        CREATE TABLE IF NOT EXISTS device_credentials (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          device_id INTEGER NOT NULL UNIQUE REFERENCES devices(id) ON DELETE CASCADE,
          protocol TEXT NOT NULL DEFAULT 'icmp',
          port INTEGER NOT NULL DEFAULT 0,
          username TEXT NOT NULL DEFAULT '',
          encrypted_password TEXT NOT NULL DEFAULT '',
          encrypted_private_key TEXT NOT NULL DEFAULT '',
          snmp_version TEXT NOT NULL DEFAULT 'v2c',
          encrypted_snmp_community TEXT NOT NULL DEFAULT '',
          snmp_v3_security_level TEXT NOT NULL DEFAULT 'authPriv',
          snmp_v3_auth_proto TEXT NOT NULL DEFAULT 'SHA',
          encrypted_snmp_v3_auth_pass TEXT NOT NULL DEFAULT '',
          snmp_v3_priv_proto TEXT NOT NULL DEFAULT 'AES',
          encrypted_snmp_v3_priv_pass TEXT NOT NULL DEFAULT '',
          node_exporter_url TEXT NOT NULL DEFAULT '',
          use_tls INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS interfaces (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          if_index INTEGER NOT NULL DEFAULT 0,
          name TEXT NOT NULL,
          if_type TEXT NOT NULL DEFAULT 'ether',
          mac_address TEXT NOT NULL DEFAULT '',
          speed_bps INTEGER NOT NULL DEFAULT 0,
          admin_status TEXT NOT NULL DEFAULT 'up',
          oper_status TEXT NOT NULL DEFAULT 'unknown',
          monitored INTEGER NOT NULL DEFAULT 1,
          last_rx_bytes INTEGER,
          last_tx_bytes INTEGER,
          last_counter_at TEXT,
          rx_bps REAL NOT NULL DEFAULT 0,
          tx_bps REAL NOT NULL DEFAULT 0,
          rx_packets INTEGER NOT NULL DEFAULT 0,
          tx_packets INTEGER NOT NULL DEFAULT 0,
          rx_errors INTEGER NOT NULL DEFAULT 0,
          tx_errors INTEGER NOT NULL DEFAULT 0,
          rx_drops INTEGER NOT NULL DEFAULT 0,
          tx_drops INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(device_id, name)
        );

        CREATE TABLE IF NOT EXISTS device_metrics (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          time TEXT NOT NULL DEFAULT (datetime('now')),
          device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          cpu_usage REAL,
          ram_usage REAL,
          ram_used_bytes INTEGER,
          ram_total_bytes INTEGER,
          swap_usage REAL,
          disk_usage REAL,
          disk_used_bytes INTEGER,
          disk_total_bytes INTEGER,
          load_avg_1m REAL,
          load_avg_5m REAL,
          load_avg_15m REAL,
          cpu_temp_c REAL,
          uptime_seconds INTEGER,
          rx_bps REAL NOT NULL DEFAULT 0,
          tx_bps REAL NOT NULL DEFAULT 0,
          pppoe_total INTEGER,
          pppoe_active INTEGER,
          pppoe_inactive INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_device_metrics_dev_time ON device_metrics(device_id, time DESC);

        CREATE TABLE IF NOT EXISTS interface_metrics (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          time TEXT NOT NULL DEFAULT (datetime('now')),
          device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          interface_id INTEGER NOT NULL REFERENCES interfaces(id) ON DELETE CASCADE,
          rx_bps REAL NOT NULL DEFAULT 0,
          tx_bps REAL NOT NULL DEFAULT 0,
          rx_packets INTEGER NOT NULL DEFAULT 0,
          tx_packets INTEGER NOT NULL DEFAULT 0,
          rx_errors INTEGER NOT NULL DEFAULT 0,
          tx_errors INTEGER NOT NULL DEFAULT 0,
          rx_drops INTEGER NOT NULL DEFAULT 0,
          tx_drops INTEGER NOT NULL DEFAULT 0,
          oper_status TEXT NOT NULL DEFAULT 'up'
        );

        CREATE INDEX IF NOT EXISTS idx_interface_metrics_iface_time ON interface_metrics(interface_id, time DESC);

        CREATE TABLE IF NOT EXISTS ping_metrics (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          time TEXT NOT NULL DEFAULT (datetime('now')),
          device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          status TEXT NOT NULL,
          latency_ms REAL,
          min_latency_ms REAL,
          max_latency_ms REAL,
          packet_loss REAL NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_ping_metrics_dev_time ON ping_metrics(device_id, time DESC);

        CREATE TABLE IF NOT EXISTS network_links (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          target_device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          source_interface TEXT NOT NULL DEFAULT 'ether1',
          target_interface TEXT NOT NULL DEFAULT 'ether1',
          bandwidth_bps INTEGER NOT NULL DEFAULT 1000000000,
          label TEXT NOT NULL DEFAULT '',
          link_status TEXT NOT NULL DEFAULT 'UP' CHECK (link_status IN ('UP', 'DEGRADED', 'DOWN', 'UNKNOWN')),
          discovery_mode TEXT NOT NULL DEFAULT 'manual' CHECK (discovery_mode IN ('manual', 'auto')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS topology_layouts (
          device_id INTEGER PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
          pos_x REAL NOT NULL DEFAULT 0,
          pos_y REAL NOT NULL DEFAULT 0,
          group_label TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS monitoring_jobs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          job_type TEXT NOT NULL,
          status TEXT NOT NULL,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          error_message TEXT NOT NULL DEFAULT '',
          executed_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS monitoring_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          device_id INTEGER REFERENCES devices(id) ON DELETE CASCADE,
          level TEXT NOT NULL CHECK (level IN ('INFO', 'WARN', 'ERROR')),
          collector TEXT NOT NULL,
          message TEXT NOT NULL,
          details TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS alert_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          metric_type TEXT NOT NULL,
          device_type TEXT NOT NULL DEFAULT 'all',
          warning_threshold REAL,
          critical_threshold REAL,
          comparison TEXT NOT NULL DEFAULT 'gt',
          consecutive_breaches INTEGER NOT NULL DEFAULT 2,
          cooldown_seconds INTEGER NOT NULL DEFAULT 300,
          escalation_minutes INTEGER NOT NULL DEFAULT 15,
          enabled INTEGER NOT NULL DEFAULT 1,
          notify_recovery INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS alerts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          rule_id INTEGER REFERENCES alert_rules(id) ON DELETE SET NULL,
          dedup_key TEXT NOT NULL,
          alert_type TEXT NOT NULL,
          severity TEXT NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'INFO')),
          status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ACKNOWLEDGED', 'RESOLVED')),
          title TEXT NOT NULL,
          message TEXT NOT NULL,
          metric_value REAL,
          threshold_value REAL,
          occurrence_count INTEGER NOT NULL DEFAULT 1,
          escalated INTEGER NOT NULL DEFAULT 0,
          acknowledged_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          acknowledged_at TEXT,
          resolved_at TEXT,
          last_notified_at TEXT,
          triggered_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);
        CREATE INDEX IF NOT EXISTS idx_alerts_dedup ON alerts(dedup_key, status);

        CREATE TABLE IF NOT EXISTS notification_channels (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          channel_type TEXT NOT NULL CHECK (channel_type IN ('telegram', 'smtp')),
          enabled INTEGER NOT NULL DEFAULT 1,
          encrypted_config TEXT NOT NULL,
          min_severity TEXT NOT NULL DEFAULT 'MEDIUM',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS notification_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          alert_id INTEGER REFERENCES alerts(id) ON DELETE SET NULL,
          channel_id INTEGER REFERENCES notification_channels(id) ON DELETE SET NULL,
          channel_type TEXT NOT NULL,
          recipient TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL CHECK (status IN ('SENT', 'FAILED', 'QUEUED')),
          error_message TEXT NOT NULL DEFAULT '',
          sent_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          username TEXT NOT NULL DEFAULT 'system',
          action TEXT NOT NULL,
          resource_type TEXT NOT NULL,
          resource_id TEXT NOT NULL DEFAULT '',
          details TEXT NOT NULL DEFAULT '',
          ip_address TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS system_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS latency_targets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          host TEXT NOT NULL UNIQUE,
          category TEXT NOT NULL DEFAULT 'custom' CHECK (category IN ('dns', 'social_media', 'custom')),
          probe_method TEXT NOT NULL DEFAULT 'auto' CHECK (probe_method IN ('auto', 'icmp', 'tcp')),
          port INTEGER NOT NULL DEFAULT 443,
          interval_sec INTEGER NOT NULL DEFAULT 15,
          enabled INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (status IN ('UP', 'DEGRADED', 'DOWN', 'UNKNOWN')),
          latency_ms REAL,
          min_latency_ms REAL,
          max_latency_ms REAL,
          packet_loss REAL NOT NULL DEFAULT 0,
          last_method TEXT NOT NULL DEFAULT '',
          last_error TEXT NOT NULL DEFAULT '',
          last_checked TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS latency_target_metrics (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          time TEXT NOT NULL DEFAULT (datetime('now')),
          target_id INTEGER NOT NULL REFERENCES latency_targets(id) ON DELETE CASCADE,
          status TEXT NOT NULL,
          latency_ms REAL,
          min_latency_ms REAL,
          max_latency_ms REAL,
          packet_loss REAL NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_latency_target_metrics_time ON latency_target_metrics(target_id, time DESC);

        CREATE TABLE IF NOT EXISTS mikrotik_pppoe_users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          username TEXT NOT NULL,
          service TEXT NOT NULL DEFAULT 'pppoe',
          profile TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'inactive')),
          disabled INTEGER NOT NULL DEFAULT 0,
          ip_address TEXT NOT NULL DEFAULT '',
          caller_id TEXT NOT NULL DEFAULT '',
          uptime TEXT NOT NULL DEFAULT '',
          last_logged_out TEXT NOT NULL DEFAULT '',
          comment TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(device_id, username)
        );

        CREATE INDEX IF NOT EXISTS idx_mikrotik_pppoe_dev_status ON mikrotik_pppoe_users(device_id, status);
      `);

      this.ensureSqliteColumn('devices', 'pppoe_total', 'INTEGER NOT NULL DEFAULT 0');
      this.ensureSqliteColumn('devices', 'pppoe_active', 'INTEGER NOT NULL DEFAULT 0');
      this.ensureSqliteColumn('devices', 'pppoe_inactive', 'INTEGER NOT NULL DEFAULT 0');
      this.ensureSqliteColumn('device_metrics', 'pppoe_total', 'INTEGER');
      this.ensureSqliteColumn('device_metrics', 'pppoe_active', 'INTEGER');
      this.ensureSqliteColumn('device_metrics', 'pppoe_inactive', 'INTEGER');

      initBillingSqliteTables(this.sqliteDb);
    }

    await this.seedDefaults();
  }

  private ensureSqliteColumn(table: string, column: string, definition: string): void {
    if (!this.sqliteDb) return;
    const cols = this.sqliteDb.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.sqliteDb.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
  }

  private async seedDefaults(): Promise<void> {
    // 1. Seed Roles & Permissions
    const roleCount = await this.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM roles');
    if (!roleCount || Number(roleCount.cnt) === 0) {
      await this.run('INSERT INTO roles (name, description) VALUES ($1, $2)', [
        'super_admin',
        'Full infrastructure, security, user, and alert administration',
      ]);
      await this.run('INSERT INTO roles (name, description) VALUES ($1, $2)', [
        'operator',
        'Manage devices, topology, and acknowledge/resolve alerts',
      ]);
      await this.run('INSERT INTO roles (name, description) VALUES ($1, $2)', [
        'viewer',
        'Read-only NOC observability access',
      ]);

      const perms = [
        ['devices:read', 'View monitored devices and telemetry'],
        ['devices:write', 'Add, edit, delete, and configure monitored devices'],
        ['topology:write', 'Modify network topology links and layout'],
        ['alerts:ack', 'Acknowledge and resolve active alerts'],
        ['alerts:configure', 'Configure alert rules and notification channels'],
        ['users:manage', 'Create and manage RBAC users and roles'],
        ['settings:manage', 'Modify retention, polling, and system settings'],
      ];
      for (const [code, desc] of perms) {
        await this.run('INSERT INTO permissions (code, description) VALUES ($1, $2)', [code, desc]);
      }

      const adminRole = await this.queryOne<{ id: number }>(
        'SELECT id FROM roles WHERE name = $1',
        ['super_admin']
      );
      const opRole = await this.queryOne<{ id: number }>(
        'SELECT id FROM roles WHERE name = $1',
        ['operator']
      );
      const viewRole = await this.queryOne<{ id: number }>(
        'SELECT id FROM roles WHERE name = $1',
        ['viewer']
      );
      const allPerms = await this.query<{ id: number; code: string }>(
        'SELECT id, code FROM permissions'
      );

      for (const p of allPerms) {
        if (adminRole) {
          await this.run('INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)', [
            adminRole.id,
            p.id,
          ]);
        }
        if (opRole && ['devices:read', 'devices:write', 'topology:write', 'alerts:ack'].includes(p.code)) {
          await this.run('INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)', [
            opRole.id,
            p.id,
          ]);
        }
        if (viewRole && p.code === 'devices:read') {
          await this.run('INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)', [
            viewRole.id,
            p.id,
          ]);
        }
      }
    }

    // 2. Seed Device Groups
    const groupCount = await this.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM device_groups'
    );
    if (!groupCount || Number(groupCount.cnt) === 0) {
      await this.run(
        'INSERT INTO device_groups (name, description, color) VALUES ($1, $2, $3)',
        ['Core Infrastructure', 'Border and core MikroTik routing nodes', '#3B82F6']
      );
      await this.run(
        'INSERT INTO device_groups (name, description, color) VALUES ($1, $2, $3)',
        ['Distribution & Access', 'Floor switches and branch MikroTik routers', '#0EA5E9']
      );
      await this.run(
        'INSERT INTO device_groups (name, description, color) VALUES ($1, $2, $3)',
        ['Linux Servers', 'On-premise compute, storage, and application hosts', '#10B981']
      );
    }

    // 3. Seed Default Alert Rules
    const ruleCount = await this.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM alert_rules'
    );
    if (!ruleCount || Number(ruleCount.cnt) === 0) {
      const defaultRules = [
        ['High CPU Utilization', 'cpu_usage', 'all', 80, 95, 'gt', 2, 300, 15],
        ['High Memory Utilization', 'ram_usage', 'all', 85, 95, 'gt', 2, 300, 15],
        ['High Disk Utilization', 'disk_usage', 'linux_server', 85, 95, 'gt', 2, 600, 30],
        ['High Network Latency', 'latency_ms', 'all', 100, 200, 'gt', 2, 180, 10],
        ['Packet Loss Detected', 'packet_loss', 'all', 2, 10, 'gt', 2, 180, 10],
        ['Device Offline', 'device_offline', 'all', 1, 1, 'eq', 1, 300, 10],
        ['Interface Down', 'interface_down', 'all', 1, 1, 'eq', 1, 300, 15],
        ['High Bandwidth Utilization', 'bandwidth_pct', 'all', 80, 95, 'gt', 2, 300, 15],
      ];
      for (const r of defaultRules) {
        await this.run(
          `INSERT INTO alert_rules
            (name, metric_type, device_type, warning_threshold, critical_threshold, comparison, consecutive_breaches, cooldown_seconds, escalation_minutes, enabled, notify_recovery)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, 1)`,
          r
        );
      }
    }

    // 4. Seed Default System Settings
    const settingsDefaults = [
      ['metrics_retention_days', process.env.METRICS_RETENTION_DAYS || '30', 'Raw metric retention period in days'],
      ['default_ping_interval_sec', '15', 'Default ICMP ping polling interval (seconds)'],
      ['default_poll_interval_sec', '15', 'Default SNMP/RouterOS/Linux metrics polling interval (seconds)'],
      ['alert_cooldown_sec', '300', 'Default alert notification cooldown window (seconds)'],
      ['traffic_anomaly_multiplier', '3.0', 'Traffic spike anomaly multiplier over trailing baseline'],
      ['default_theme', 'light', 'Default UI theme preset'],
    ];
    for (const [k, v, d] of settingsDefaults) {
      const exists = await this.queryOne('SELECT key FROM system_settings WHERE key = $1', [k]);
      if (!exists) {
        await this.run(
          'INSERT INTO system_settings (key, value, description) VALUES ($1, $2, $3)',
          [k, v, d]
        );
      }
    }

    // 5. Register Local Monitoring Host (127.0.0.1) on first run so live OS/network telemetry works immediately
    const deviceCount = await this.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM devices');
    if (!deviceCount || Number(deviceCount.cnt) === 0) {
      const serverGroup = await this.queryOne<{ id: number }>(
        'SELECT id FROM device_groups WHERE name = $1',
        ['Linux Servers']
      );
      const hostname = os.hostname() || 'netwatch-host';
      const totalMem = os.totalmem();
      const cores = os.cpus().length || 1;
      const inserted = await this.run(
        `INSERT INTO devices (
          group_id, device_name, hostname, management_ip, vendor, model, operating_system,
          device_type, topology_role, location, description, monitoring_enabled, monitoring_protocol,
          ping_interval_sec, poll_interval_sec, cpu_cores, total_memory_bytes, kernel_version, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12, $13, $14, $15, $16, $17, 'UNKNOWN')`,
        [
          serverGroup?.id ?? null,
          'NetWatch Local Server',
          hostname,
          '127.0.0.1',
          'Linux',
          `${os.arch()} Host`,
          `${os.type()} ${os.release()}`,
          'linux_server',
          'linux_server',
          'Local NOC Rack',
          'Local NetWatch server monitored directly via /proc, sysfs, and loopback ICMP.',
          'local_host',
          10,
          10,
          cores,
          totalMem,
          os.release(),
        ]
      );
      if (inserted.lastInsertId) {
        await this.run(
          `INSERT INTO device_credentials (device_id, protocol) VALUES ($1, 'local_host')`,
          [inserted.lastInsertId]
        );
        await this.run(
          `INSERT INTO topology_layouts (device_id, pos_x, pos_y, group_label) VALUES ($1, 320, 180, 'NOC Core')`,
          [inserted.lastInsertId]
        );
      }
    }

    // 6. Seed Default DNS & Social Media Latency Targets
    const targetCount = await this.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM latency_targets'
    );
    if (!targetCount || Number(targetCount.cnt) === 0) {
      const defaults: Array<[string, string, string, string, number, number]> = [
        ['Cloudflare DNS', '1.1.1.1', 'dns', 'auto', 53, 15],
        ['Google DNS', '8.8.8.8', 'dns', 'auto', 53, 15],
        ['OpenDNS', '208.67.222.222', 'dns', 'auto', 53, 15],
        ['Facebook', 'facebook.com', 'social_media', 'auto', 443, 15],
        ['WhatsApp', 'web.whatsapp.com', 'social_media', 'auto', 443, 15],
        ['YouTube', 'youtube.com', 'social_media', 'auto', 443, 15],
        ['TikTok', 'tiktok.com', 'social_media', 'auto', 443, 15],
        ['Instagram', 'instagram.com', 'social_media', 'auto', 443, 15],
      ];
      for (const t of defaults) {
        await this.run(
          `INSERT INTO latency_targets (name, host, category, probe_method, port, interval_sec, enabled, status)
           VALUES ($1, $2, $3, $4, $5, $6, 1, 'UNKNOWN')`,
          t
        );
      }
    }

    // 7. Seed Khalifa Billing defaults
    await seedBillingDefaults(this);
  }
}

export const db = new NetWatchDatabase();
