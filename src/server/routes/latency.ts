import { Router } from 'express';
import { db } from '../db/index.ts';
import { isValidTargetHost } from '../crypto.ts';
import {
  requireAuth,
  requirePermission,
  writeAuditLog,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { scheduler } from '../engine/scheduler.ts';

const router = Router();
router.use(requireAuth);

const RANGE_MS: Record<string, number> = {
  '15m': 15 * 60_000,
  '1h': 3600_000,
  '6h': 6 * 3600_000,
  '24h': 24 * 3600_000,
  '7d': 7 * 86400_000,
  '30d': 30 * 86400_000,
};

function bucketTime(isoOrDate: string, bucketSec: number): string {
  const ms = new Date(isoOrDate.includes('T') ? isoOrDate : `${isoOrDate.replace(' ', 'T')}Z`).getTime();
  if (!Number.isFinite(ms)) return isoOrDate;
  return new Date(Math.floor(ms / (bucketSec * 1000)) * bucketSec * 1000).toISOString();
}

router.get('/latency-targets', async (req, res) => {
  try {
    const range = String(req.query.range || '1h');
    const category = String(req.query.category || 'all');
    const windowMs = RANGE_MS[range] || 3600_000;
    const bucketSec = range === '15m' ? 20 : range === '1h' ? 60 : range === '6h' ? 300 : range === '24h' ? 900 : 3600;
    const sinceIso = new Date(Date.now() - windowMs).toISOString();

    const params: unknown[] = [];
    let where = '';
    if (category !== 'all' && ['dns', 'social_media', 'custom'].includes(category)) {
      params.push(category);
      where = 'WHERE category = $1';
    }

    const targets = await db.query<{
      id: number;
      name: string;
      host: string;
      category: string;
      probe_method: string;
      port: number;
      interval_sec: number;
      enabled: number | boolean;
      status: string;
      latency_ms: number | null;
      min_latency_ms: number | null;
      max_latency_ms: number | null;
      packet_loss: number;
      last_method: string;
      last_error: string;
      last_checked: string | null;
    }>(`SELECT * FROM latency_targets ${where} ORDER BY category ASC, name ASC`, params);

    const metrics = await db.query<{
      time: string;
      target_id: number;
      status: string;
      latency_ms: number | null;
      packet_loss: number;
    }>(
      'SELECT time, target_id, status, latency_ms, packet_loss FROM latency_target_metrics WHERE time >= $1 ORDER BY time ASC LIMIT 4000',
      [sinceIso]
    );

    // Aggregate per-target stats over window
    const statsByTarget = new Map<
      number,
      { sum: number; cnt: number; min: number | null; max: number | null; upCnt: number; totalCnt: number }
    >();
    const categoryBuckets = new Map<
      string,
      { dnsSum: number; dnsCnt: number; socialSum: number; socialCnt: number; customSum: number; customCnt: number }
    >();

    const targetCategoryMap = new Map<number, string>();
    targets.forEach((t) => targetCategoryMap.set(t.id, t.category));

    for (const m of metrics) {
      const st = statsByTarget.get(m.target_id) || {
        sum: 0,
        cnt: 0,
        min: null,
        max: null,
        upCnt: 0,
        totalCnt: 0,
      };
      st.totalCnt += 1;
      if (m.status === 'UP' || m.status === 'DEGRADED') st.upCnt += 1;
      if (m.latency_ms !== null && Number.isFinite(m.latency_ms)) {
        const val = Number(m.latency_ms);
        st.sum += val;
        st.cnt += 1;
        st.min = st.min === null ? val : Math.min(st.min, val);
        st.max = st.max === null ? val : Math.max(st.max, val);

        const cat = targetCategoryMap.get(m.target_id);
        if (cat) {
          const bKey = bucketTime(m.time, bucketSec);
          const b = categoryBuckets.get(bKey) || {
            dnsSum: 0,
            dnsCnt: 0,
            socialSum: 0,
            socialCnt: 0,
            customSum: 0,
            customCnt: 0,
          };
          if (cat === 'dns') {
            b.dnsSum += val;
            b.dnsCnt += 1;
          } else if (cat === 'social_media') {
            b.socialSum += val;
            b.socialCnt += 1;
          } else {
            b.customSum += val;
            b.customCnt += 1;
          }
          categoryBuckets.set(bKey, b);
        }
      }
      statsByTarget.set(m.target_id, st);
    }

    const enrichedTargets = targets.map((t) => {
      const st = statsByTarget.get(t.id);
      return {
        ...t,
        avg_latency_ms: st && st.cnt > 0 ? Number((st.sum / st.cnt).toFixed(2)) : t.latency_ms,
        range_min_ms: st?.min ?? t.min_latency_ms,
        range_max_ms: st?.max ?? t.max_latency_ms,
        availability_pct: st && st.totalCnt > 0 ? Number(((st.upCnt / st.totalCnt) * 100).toFixed(1)) : 100,
      };
    });

    const series = Array.from(categoryBuckets.keys())
      .sort()
      .map((time) => {
        const b = categoryBuckets.get(time)!;
        return {
          time,
          dnsAvgMs: b.dnsCnt > 0 ? Number((b.dnsSum / b.dnsCnt).toFixed(2)) : null,
          socialAvgMs: b.socialCnt > 0 ? Number((b.socialSum / b.socialCnt).toFixed(2)) : null,
          customAvgMs: b.customCnt > 0 ? Number((b.customSum / b.customCnt).toFixed(2)) : null,
        };
      });

    res.json({
      range,
      targets: enrichedTargets,
      series,
    });
  } catch (err) {
    console.error('List latency targets error:', err);
    res.status(500).json({ error: 'Failed to load network latency targets' });
  }
});

router.post('/latency-targets', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const host = String(b.host || '').trim().toLowerCase();
    const category = ['dns', 'social_media', 'custom'].includes(String(b.category))
      ? String(b.category)
      : 'custom';
    const probeMethod = ['auto', 'icmp', 'tcp'].includes(String(b.probeMethod))
      ? String(b.probeMethod)
      : 'auto';
    const port = Math.min(65535, Math.max(1, Number(b.port || (category === 'dns' ? 53 : 443))));
    const intervalSec = Math.min(3600, Math.max(5, Number(b.intervalSec || 15)));

    if (!name || !isValidTargetHost(host)) {
      res.status(400).json({ error: 'Valid target name and IP address or domain name are required' });
      return;
    }

    const existing = await db.queryOne('SELECT id FROM latency_targets WHERE host = $1', [host]);
    if (existing) {
      res.status(409).json({ error: `Target host or IP (${host}) is already monitored` });
      return;
    }

    const ins = await db.run(
      `INSERT INTO latency_targets (name, host, category, probe_method, port, interval_sec, enabled, status)
       VALUES ($1, $2, $3, $4, $5, $6, 1, 'UNKNOWN')`,
      [name, host, category, probeMethod, port, intervalSec]
    );

    await writeAuditLog(
      req,
      'ADD_LATENCY_TARGET',
      'latency_target',
      ins.lastInsertId,
      `Added latency target ${name} (${host})`
    );

    // Run immediate initial probe before responding so user sees live latency right away
    await scheduler.pollSingleLatencyTarget(ins.lastInsertId);
    const created = await db.queryOne('SELECT * FROM latency_targets WHERE id = $1', [ins.lastInsertId]);
    res.status(201).json(created);
  } catch (err) {
    console.error('Create latency target error:', err);
    res.status(500).json({ error: 'Failed to add latency target' });
  }
});

router.put('/latency-targets/:id', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const b = req.body || {};
    const existing = await db.queryOne<{ id: number; host: string; name: string }>(
      'SELECT id, host, name FROM latency_targets WHERE id = $1',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Latency target not found' });
      return;
    }

    if (b.host && !isValidTargetHost(String(b.host))) {
      res.status(400).json({ error: 'Invalid IP address or hostname' });
      return;
    }

    await db.run(
      `UPDATE latency_targets
       SET name = COALESCE(NULLIF($1, ''), name),
           host = COALESCE(NULLIF($2, ''), host),
           category = COALESCE(NULLIF($3, ''), category),
           probe_method = COALESCE(NULLIF($4, ''), probe_method),
           port = COALESCE($5, port),
           interval_sec = COALESCE($6, interval_sec),
           enabled = COALESCE($7, enabled)
       WHERE id = $8`,
      [
        b.name ? String(b.name).trim() : '',
        b.host ? String(b.host).trim().toLowerCase() : '',
        b.category ? String(b.category) : '',
        b.probeMethod ? String(b.probeMethod) : '',
        b.port ? Math.min(65535, Math.max(1, Number(b.port))) : null,
        b.intervalSec ? Math.min(3600, Math.max(5, Number(b.intervalSec))) : null,
        b.enabled !== undefined ? (b.enabled ? 1 : 0) : null,
        id,
      ]
    );

    await writeAuditLog(req, 'UPDATE_LATENCY_TARGET', 'latency_target', id, `Updated latency target ${existing.name}`);
    const updated = await db.queryOne('SELECT * FROM latency_targets WHERE id = $1', [id]);
    res.json(updated);
  } catch (err) {
    console.error('Update latency target error:', err);
    res.status(500).json({ error: 'Failed to update latency target' });
  }
});

router.post('/latency-targets/:id/probe', requirePermission('devices:write'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    await scheduler.pollSingleLatencyTarget(id);
    const updated = await db.queryOne('SELECT * FROM latency_targets WHERE id = $1', [id]);
    res.json(updated);
  } catch (err) {
    console.error('Probe latency target error:', err);
    res.status(500).json({ error: 'Failed to probe latency target' });
  }
});

router.post('/latency-targets/probe-all', requirePermission('devices:write'), async (_req, res) => {
  try {
    const rows = await db.query<{ id: number }>('SELECT id FROM latency_targets WHERE enabled = 1');
    await Promise.all(rows.map((r) => scheduler.pollSingleLatencyTarget(r.id)));
    res.json({ ok: true, probed: rows.length });
  } catch (err) {
    console.error('Probe all latency targets error:', err);
    res.status(500).json({ error: 'Failed to probe targets' });
  }
});

router.post('/latency-targets/seed-defaults', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const defaults: Array<{
      name: string;
      host: string;
      category: 'dns' | 'social_media';
      port: number;
    }> = [
      { name: 'Cloudflare DNS', host: '1.1.1.1', category: 'dns', port: 53 },
      { name: 'Google DNS', host: '8.8.8.8', category: 'dns', port: 53 },
      { name: 'OpenDNS', host: '208.67.222.222', category: 'dns', port: 53 },
      { name: 'Facebook', host: 'facebook.com', category: 'social_media', port: 443 },
      { name: 'WhatsApp', host: 'web.whatsapp.com', category: 'social_media', port: 443 },
      { name: 'YouTube', host: 'youtube.com', category: 'social_media', port: 443 },
      { name: 'TikTok', host: 'tiktok.com', category: 'social_media', port: 443 },
      { name: 'Instagram', host: 'instagram.com', category: 'social_media', port: 443 },
    ];

    const addedIds: number[] = [];
    for (const item of defaults) {
      const exists = await db.queryOne<{ id: number }>(
        'SELECT id FROM latency_targets WHERE host = $1',
        [item.host]
      );
      if (!exists) {
        const ins = await db.run(
          `INSERT INTO latency_targets (name, host, category, probe_method, port, interval_sec, enabled, status)
           VALUES ($1, $2, $3, 'auto', $4, 15, 1, 'UNKNOWN')`,
          [item.name, item.host, item.category, item.port]
        );
        if (ins.lastInsertId) addedIds.push(ins.lastInsertId);
      }
    }

    if (addedIds.length > 0) {
      await Promise.all(addedIds.map((id) => scheduler.pollSingleLatencyTarget(id)));
      await writeAuditLog(
        req,
        'SEED_LATENCY_TARGETS',
        'latency_target',
        'defaults',
        `Loaded ${addedIds.length} default DNS & social media targets`
      );
    }

    res.json({ ok: true, added: addedIds.length });
  } catch (err) {
    console.error('Seed default latency targets error:', err);
    res.status(500).json({ error: 'Failed to populate default targets' });
  }
});

router.delete('/latency-targets/:id', requirePermission('devices:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const existing = await db.queryOne<{ name: string; host: string }>(
      'SELECT name, host FROM latency_targets WHERE id = $1',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Latency target not found' });
      return;
    }
    await db.run('DELETE FROM latency_targets WHERE id = $1', [id]);
    await writeAuditLog(
      req,
      'DELETE_LATENCY_TARGET',
      'latency_target',
      id,
      `Removed latency target ${existing.name} (${existing.host})`
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete latency target error:', err);
    res.status(500).json({ error: 'Failed to remove latency target' });
  }
});

export default router;
