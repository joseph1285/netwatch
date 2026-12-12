import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import { db } from '../db/index.ts';
import { parseRouterOsUptime } from '../collectors/mikrotik.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  createHotspotUsersBatchOnRouter,
  deleteHotspotProfileOnRouter,
  deleteHotspotUserOnRouter,
  disconnectAllHotspotActiveSessions,
  disconnectHotspotActiveSession,
  fetchHotspotServersAndPools,
  fetchMikrotikHotspotActiveSessions,
  logHotspotHistory,
  resetHotspotUserCountersOnRouter,
  resolveHotspotRouter,
  saveHotspotProfileOnRouter,
  syncHotspotProfilesFromRouter,
  syncHotspotUsersFromRouter,
  updateHotspotUserOnRouter,
  type VoucherGenerateUserInput,
} from '../billing/hotspotAdapter.ts';

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSafeHttpUrl(rawUrl: string, fallback = 'http://hotspot.local/login'): string {
  try {
    const u = new URL((rawUrl || '').trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString();
    }
  } catch {
    // ignore
  }
  return fallback;
}

function sanitizeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  const trimmed = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (trimmed.includes(',') || trimmed.includes('"') || trimmed.includes('\n')) {
    return `"${trimmed.replace(/"/g, '""')}"`;
  }
  return trimmed;
}

function formatSecondsDuration(totalSecs: number): string {
  if (!Number.isFinite(totalSecs) || totalSecs <= 0) return '0d';
  const d = Math.floor(totalSecs / 86400);
  const h = Math.floor((totalSecs % 86400) / 3600);
  const m = Math.floor((totalSecs % 3600) / 60);
  const s = Math.floor(totalSecs % 60);
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}h`);
  if (h > 0) parts.push(`${h}j`);
  if (m > 0) parts.push(`${m}m`);
  if (s > 0 && d === 0) parts.push(`${s}d`);
  return parts.join(' ') || '0d';
}

function computeRemainingTime(row: {
  status?: string;
  limit_uptime?: string;
  uptime_used?: string;
  expires_at?: string | null;
  validity_text?: string;
}): string {
  if (row.status === 'expired') return 'Kedaluwarsa';
  if (row.status === 'disabled') return 'Nonaktif';

  if (row.expires_at) {
    const diffSec = Math.floor((new Date(row.expires_at).getTime() - Date.now()) / 1000);
    if (diffSec <= 0) return 'Kedaluwarsa';
    return formatSecondsDuration(diffSec);
  }

  const limitSec = parseRouterOsUptime(row.limit_uptime || '');
  const usedSec = parseRouterOsUptime(row.uptime_used || '');
  if (limitSec > 0) {
    const left = Math.max(0, limitSec - usedSec);
    return left <= 0 ? 'Kedaluwarsa' : formatSecondsDuration(left);
  }

  if (row.validity_text) {
    return `${row.validity_text} (sejak login)`;
  }
  return 'Unlimited';
}

function generateRandomCode(length: number, mode: string): string {
  const digits = '0123456789';
  const lowers = 'abcdefghjkmnpqrstuvwxyz';
  const uppers = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  const hex = '0123456789ABCDEF';
  let alphabet = digits + lowers + uppers;
  if (mode === 'numbers') alphabet = digits;
  else if (mode === 'letters') alphabet = lowers + uppers;
  else if (mode === 'lower') alphabet = lowers;
  else if (mode === 'upper') alphabet = uppers;
  else if (mode === 'hex') alphabet = hex;

  let out = '';
  const bytes = crypto.randomBytes(length * 2);
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

async function getOrCreateRouterHotspotSettings(routerId: number) {
  let row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM hotspot_settings WHERE router_id = $1',
    [routerId]
  );
  if (!row) {
    await db.run(
      `INSERT INTO hotspot_settings (router_id) VALUES ($1)`,
      [routerId]
    );
    row = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM hotspot_settings WHERE router_id = $1',
      [routerId]
    );
  }
  return row;
}

function getPeriodCutoffIso(period: string): string | null {
  const now = new Date();
  if (period === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return start.toISOString();
  }
  if (period === '7d') {
    return new Date(now.getTime() - 7 * 86400_000).toISOString();
  }
  if (period === '30d') {
    return new Date(now.getTime() - 30 * 86400_000).toISOString();
  }
  return null;
}

// =====================================================================
// PUBLIC QR CODE SAFE LOGIN BRIDGE (NO CREDENTIALS IN QR URL)
// =====================================================================
export const hotspotPublicRouter = Router();

hotspotPublicRouter.get('/hotspot-qr/:token', async (req: Request, res: Response) => {
  const token = String(req.params.token || '').trim().toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(token)) {
    res.status(400).type('text/html; charset=utf-8').send('<h3>Token voucher QR tidak valid.</h3>');
    return;
  }

  const voucher = await db.queryOne<{
    id: number;
    router_id: number;
    username: string;
    password: string;
    no_password: number;
    profile_name: string;
    status: string;
    is_disabled: number;
  }>(
    `SELECT id, router_id, username, password, no_password, profile_name, status, is_disabled
     FROM hotspot_vouchers
     WHERE qr_token = $1`,
    [token]
  );

  if (!voucher) {
    res.status(404).type('text/html; charset=utf-8').send('<h3>Voucher Hotspot tidak ditemukan.</h3>');
    return;
  }

  if (voucher.is_disabled || voucher.status === 'disabled' || voucher.status === 'expired') {
    res
      .status(403)
      .type('text/html; charset=utf-8')
      .send(
        `<h3>Voucher tidak aktif (${escapeHtml(voucher.status === 'expired' ? 'Kedaluwarsa' : 'Dinonaktifkan')}).</h3>`
      );
    return;
  }

  const settings = (await getOrCreateRouterHotspotSettings(voucher.router_id)) as {
    hotspot_login_url?: string;
    qr_redirect_dst?: string;
  } | null;
  const billing = await db.queryOne<{ isp_name: string }>('SELECT isp_name FROM billing_settings WHERE id = 1');

  const loginUrl = sanitizeSafeHttpUrl(String(settings?.hotspot_login_url || 'http://hotspot.local/login'));
  const redirectDst = String(settings?.qr_redirect_dst || '');
  const brand = escapeHtml(billing?.isp_name || 'Khalifa Hotspot');
  const escapedUser = escapeHtml(voucher.username);
  const escapedPass = escapeHtml(voucher.no_password ? '' : voucher.password || '');
  const escapedProfile = escapeHtml(voucher.profile_name);
  const escapedAction = escapeHtml(loginUrl);
  const escapedDst = escapeHtml(redirectDst);

  // Auto-submit HTML POST form directly to MikroTik Hotspot login endpoint so password is never placed in QR URL query string
  res.type('text/html; charset=utf-8').send(`<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Login Hotspot - ${brand}</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#0f0b18;color:#f4effa;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px}
    .card{max-width:380px;width:100%;background:#181226;border:1px solid #2b223d;border-radius:16px;padding:24px;text-align:center}
    h1{font-size:18px;margin:0 0 8px}
    p{font-size:13px;color:#b5a8c9;margin:0 0 18px;line-height:1.5}
    .meta{background:#120d1d;border:1px solid #2b223d;border-radius:10px;padding:12px;margin-bottom:18px;font-size:13px}
    button{width:100%;background:#9333ea;color:#fff;border:0;border-radius:10px;padding:12px 16px;font-weight:600;font-size:14px;cursor:pointer}
  </style>
</head>
<body>
  <div class="card">
    <h1>${brand}</h1>
    <p>Menghubungkan perangkat Anda ke jaringan WiFi Hotspot secara otomatis...</p>
    <div class="meta">
      <div>Paket: <strong>${escapedProfile}</strong></div>
      <div>Kode Voucher: <strong>${escapedUser}</strong></div>
    </div>
    <form id="hsLoginForm" method="POST" action="${escapedAction}">
      <input type="hidden" name="username" value="${escapedUser}" />
      <input type="hidden" name="password" value="${escapedPass}" />
      <input type="hidden" name="dst" value="${escapedDst}" />
      <button type="submit">Hubungkan WiFi Sekarang</button>
    </form>
  </div>
  <script>setTimeout(function(){var f=document.getElementById('hsLoginForm');if(f)f.submit();},350);</script>
</body>
</html>`);
});

// =====================================================================
// AUTHENTICATED HOTSPOT API ROUTES
// =====================================================================
const router = Router();
router.use(requireAuth);

// --- 1. DASHBOARD HOTSPOT ---
router.get('/billing/hotspot/dashboard', requirePermission('hotspot:read'), async (req, res) => {
  const routerIdParam = req.query.routerId ? String(req.query.routerId) : 'all';
  const period = String(req.query.period || '30d');
  const includeLive = req.query.live === '1' || req.query.live === 'true';

  const routerIdNum = routerIdParam !== 'all' ? Number(routerIdParam) : null;
  const routerFilterSql = routerIdNum && Number.isFinite(routerIdNum) ? 'WHERE router_id = $1' : '';
  const routerFilterParams = routerIdNum && Number.isFinite(routerIdNum) ? [routerIdNum] : [];

  const cutoffIso = getPeriodCutoffIso(period);

  // Optional live refresh against selected router
  let liveActiveError: string | null = null;
  let liveSessions: Array<Record<string, unknown>> = [];
  let liveBytesIn = 0;
  let liveBytesOut = 0;

  if (includeLive) {
    try {
      const targetRouter = await resolveHotspotRouter(routerIdNum);
      const live = await fetchMikrotikHotspotActiveSessions(targetRouter.id, 'dashboard');
      liveSessions = live.sessions as unknown as Array<Record<string, unknown>>;
      liveBytesIn = live.totalBytesIn;
      liveBytesOut = live.totalBytesOut;
    } catch (err) {
      liveActiveError = err instanceof Error ? err.message : 'Router tidak dapat dihubungi';
    }
  }

  const voucherRows = await db.query<{
    id: number;
    router_id: number;
    profile_name: string;
    status: string;
    selling_price: number;
    bytes_in: number;
    bytes_out: number;
    created_at: string;
    first_used_at: string | null;
    username: string;
    last_ip: string;
    mac_address: string;
    uptime_used: string;
  }>(`SELECT * FROM hotspot_vouchers ${routerFilterSql}`, routerFilterParams);

  const periodVouchers = cutoffIso
    ? voucherRows.filter((v) => new Date(v.created_at).getTime() >= new Date(cutoffIso).getTime())
    : voucherRows;

  let totalCreated = 0;
  let available = 0;
  let used = 0;
  let active = 0;
  let expired = 0;
  let disabled = 0;
  let totalBytesIn = 0;
  let totalBytesOut = 0;

  const profileMap = new Map<
    string,
    {
      profile_name: string;
      total: number;
      available: number;
      used: number;
      active: number;
      expired: number;
      revenue: number;
      sold_qty: number;
    }
  >();

  for (const v of periodVouchers) {
    totalCreated++;
    if (v.status === 'available') available++;
    else if (v.status === 'used') used++;
    else if (v.status === 'active') active++;
    else if (v.status === 'expired') expired++;
    else if (v.status === 'disabled') disabled++;

    totalBytesIn += Number(v.bytes_in || 0);
    totalBytesOut += Number(v.bytes_out || 0);

    const pKey = v.profile_name || 'default';
    const entry = profileMap.get(pKey) || {
      profile_name: pKey,
      total: 0,
      available: 0,
      used: 0,
      active: 0,
      expired: 0,
      revenue: 0,
      sold_qty: 0,
    };
    entry.total++;
    if (v.status === 'available') entry.available++;
    else if (v.status === 'used') entry.used++;
    else if (v.status === 'active') entry.active++;
    else if (v.status === 'expired') entry.expired++;
    profileMap.set(pKey, entry);
  }

  if (liveSessions.length > 0) {
    active = liveSessions.length;
    totalBytesIn = Math.max(totalBytesIn, liveBytesIn);
    totalBytesOut = Math.max(totalBytesOut, liveBytesOut);
  }

  const salesRows = await db.query<{
    id: number;
    profile_name: string;
    quantity: number;
    total_amount: number;
    sold_at: string;
  }>(`SELECT id, profile_name, quantity, total_amount, sold_at FROM hotspot_voucher_sales ${routerFilterSql} ORDER BY sold_at ASC`, routerFilterParams);

  const periodSales = cutoffIso
    ? salesRows.filter((s) => new Date(s.sold_at).getTime() >= new Date(cutoffIso).getTime())
    : salesRows;

  let totalRevenue = 0;
  let totalSoldQty = 0;
  const dailyMap = new Map<string, { label: string; revenue: number; count: number }>();
  const weeklyMap = new Map<string, { label: string; revenue: number; count: number }>();
  const monthlyMap = new Map<string, { label: string; revenue: number; count: number }>();

  for (const s of periodSales) {
    const amt = Number(s.total_amount || 0);
    const qty = Number(s.quantity || 0);
    totalRevenue += amt;
    totalSoldQty += qty;

    const pKey = s.profile_name || 'default';
    const pEntry = profileMap.get(pKey) || {
      profile_name: pKey,
      total: 0,
      available: 0,
      used: 0,
      active: 0,
      expired: 0,
      revenue: 0,
      sold_qty: 0,
    };
    pEntry.revenue += amt;
    pEntry.sold_qty += qty;
    profileMap.set(pKey, pEntry);

    const d = new Date(s.sold_at);
    if (!Number.isFinite(d.getTime())) continue;
    const dayKey = d.toISOString().slice(0, 10);
    const dRec = dailyMap.get(dayKey) || { label: dayKey, revenue: 0, count: 0 };
    dRec.revenue += amt;
    dRec.count += qty;
    dailyMap.set(dayKey, dRec);

    const weekStart = new Date(d);
    weekStart.setDate(d.getDate() - d.getDay());
    const weekKey = weekStart.toISOString().slice(0, 10);
    const wRec = weeklyMap.get(weekKey) || { label: `Mgg ${weekKey}`, revenue: 0, count: 0 };
    wRec.revenue += amt;
    wRec.count += qty;
    weeklyMap.set(weekKey, wRec);

    const monthKey = dayKey.slice(0, 7);
    const mRec = monthlyMap.get(monthKey) || { label: monthKey, revenue: 0, count: 0 };
    mRec.revenue += amt;
    mRec.count += qty;
    monthlyMap.set(monthKey, mRec);
  }

  const onlinePreview =
    liveSessions.length > 0
      ? liveSessions.slice(0, 20)
      : voucherRows
          .filter((v) => v.status === 'active')
          .slice(0, 20)
          .map((v) => ({
            username: v.username,
            address: v.last_ip,
            macAddress: v.mac_address,
            profile: v.profile_name,
            uptime: v.uptime_used,
            bytesIn: Number(v.bytes_in || 0),
            bytesOut: Number(v.bytes_out || 0),
          }));

  res.json({
    kpis: {
      totalCreated,
      available,
      used,
      active,
      expired,
      disabled,
      totalRevenue,
      totalSoldQty,
      totalSalesTransactions: periodSales.length,
      totalBytesIn,
      totalBytesOut,
    },
    charts: {
      daily: Array.from(dailyMap.values()).slice(-30),
      weekly: Array.from(weeklyMap.values()).slice(-12),
      monthly: Array.from(monthlyMap.values()).slice(-12),
    },
    profileStats: Array.from(profileMap.values()).sort((a, b) => b.total - a.total),
    onlineUsers: onlinePreview,
    liveActiveError,
  });
});

// --- 2. HOTSPOT SETTINGS & ROUTER RESOURCES ---
router.get('/billing/hotspot/settings', requirePermission('hotspot:read'), async (req, res) => {
  const routerIdParam = req.query.routerId ? Number(req.query.routerId) : null;
  const target = await resolveHotspotRouter(routerIdParam).catch(() => null);
  if (!target) {
    res.json({ router: null, settings: null });
    return;
  }
  const settings = await getOrCreateRouterHotspotSettings(target.id);
  const proto = req.protocol || 'http';
  const hostHeader = req.get('host') || `localhost:${process.env.ACTIVE_APP_PORT || 3000}`;
  res.json({
    router: {
      id: target.id,
      name: target.name,
      host: target.host,
      status: target.status,
      identity: target.identity,
    },
    settings,
    suggestedBaseUrl: `${proto}://${hostHeader}`,
  });
});

router.put('/billing/hotspot/settings/:routerId', requirePermission('hotspot:settings'), async (req: AuthenticatedRequest, res) => {
  const routerId = Number(req.params.routerId);
  const routerRow = await resolveHotspotRouter(routerId);
  const b = req.body || {};

  await getOrCreateRouterHotspotSettings(routerRow.id);
  const loginUrl = sanitizeSafeHttpUrl(String(b.hotspot_login_url || 'http://hotspot.local/login'));
  const dnsName = String(b.hotspot_dns_name || 'hotspot.local').trim() || 'hotspot.local';
  const defaultServer = String(b.default_server || 'all').trim() || 'all';
  const defaultProfile = String(b.default_profile || 'default').trim() || 'default';
  const currency = String(b.currency || 'Rp').trim() || 'Rp';
  const pollingInterval = Math.max(2, Math.min(120, Number(b.polling_interval_sec || 5)));
  const qrMode = b.qr_mode === 'direct_url' ? 'direct_url' : 'safe_bridge';
  const qrRedirectDst = String(b.qr_redirect_dst || '').trim();
  const walledGarden = String(b.walled_garden_hosts || '').trim();
  const autoSyncSec = Math.max(15, Math.min(3600, Number(b.auto_sync_interval_sec || 60)));

  await db.run(
    `UPDATE hotspot_settings SET
      hotspot_login_url = $1,
      hotspot_dns_name = $2,
      default_server = $3,
      default_profile = $4,
      currency = $5,
      polling_interval_sec = $6,
      qr_mode = $7,
      qr_redirect_dst = $8,
      walled_garden_hosts = $9,
      auto_sync_interval_sec = $10,
      updated_at = CURRENT_TIMESTAMP
     WHERE router_id = $11`,
    [
      loginUrl,
      dnsName,
      defaultServer,
      defaultProfile,
      currency,
      pollingInterval,
      qrMode,
      qrRedirectDst,
      walledGarden,
      autoSyncSec,
      routerRow.id,
    ]
  );

  await writeAuditLog(req, 'UPDATE_HOTSPOT_SETTINGS', 'hotspot_settings', routerRow.id, `Update pengaturan Hotspot router ${routerRow.name}`);
  const updated = await db.queryOne('SELECT * FROM hotspot_settings WHERE router_id = $1', [routerRow.id]);
  res.json(updated);
});

router.get('/billing/hotspot/router-resources', requirePermission('hotspot:read'), async (req, res) => {
  const routerId = req.query.routerId ? Number(req.query.routerId) : null;
  const target = await resolveHotspotRouter(routerId);
  const resources = await fetchHotspotServersAndPools(target.id);
  res.json({ routerId: target.id, routerName: target.name, ...resources });
});

// --- 3. MANAJEMEN PROFIL HOTSPOT ---
router.get('/billing/hotspot/profiles', requirePermission('hotspot:read'), async (req, res) => {
  const routerId = req.query.routerId ? Number(req.query.routerId) : null;
  if (routerId && Number.isFinite(routerId)) {
    const rows = await db.query(
      `SELECT p.*, r.name as router_name,
              (SELECT COUNT(*) FROM hotspot_vouchers v WHERE v.router_id = p.router_id AND v.profile_name = p.name) as total_vouchers,
              (SELECT COUNT(*) FROM hotspot_vouchers v WHERE v.router_id = p.router_id AND v.profile_name = p.name AND v.status = 'available') as available_vouchers
       FROM hotspot_profiles p
       JOIN routers r ON r.id = p.router_id
       WHERE p.router_id = $1
       ORDER BY p.name ASC`,
      [routerId]
    );
    res.json(rows);
    return;
  }
  const rows = await db.query(
    `SELECT p.*, r.name as router_name,
            (SELECT COUNT(*) FROM hotspot_vouchers v WHERE v.router_id = p.router_id AND v.profile_name = p.name) as total_vouchers,
            (SELECT COUNT(*) FROM hotspot_vouchers v WHERE v.router_id = p.router_id AND v.profile_name = p.name AND v.status = 'available') as available_vouchers
     FROM hotspot_profiles p
     JOIN routers r ON r.id = p.router_id
     ORDER BY r.is_default DESC, p.name ASC`
  );
  res.json(rows);
});

router.post('/billing/hotspot/profiles/sync', requirePermission('hotspot:profiles'), async (req: AuthenticatedRequest, res) => {
  const routerId = req.body?.router_id ? Number(req.body.router_id) : null;
  const target = await resolveHotspotRouter(routerId);
  const actor = req.auth?.username || 'admin';
  const result = await syncHotspotProfilesFromRouter(target.id, actor);
  await writeAuditLog(req, 'SYNC_HOTSPOT_PROFILES', 'router', target.id, `Sinkron ${result.synced} profil Hotspot dari ${target.name}`);
  res.json(result);
});

router.post('/billing/hotspot/profiles', requirePermission('hotspot:profiles'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const target = await resolveHotspotRouter(b.router_id ? Number(b.router_id) : null);
  const actor = req.auth?.username || 'admin';
  const saved = await saveHotspotProfileOnRouter(target.id, b, actor);
  await writeAuditLog(req, 'CREATE_HOTSPOT_PROFILE', 'hotspot_profile', Number((saved as { id?: number }).id || 0), `Tambah profil Hotspot ${b.name} pada ${target.name}`);
  res.status(201).json(saved);
});

router.put('/billing/hotspot/profiles/:id', requirePermission('hotspot:profiles'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ router_id: number }>('SELECT router_id FROM hotspot_profiles WHERE id = $1', [id]);
  if (!existing) {
    res.status(404).json({ error: 'Profil Hotspot tidak ditemukan' });
    return;
  }
  const actor = req.auth?.username || 'admin';
  const saved = await saveHotspotProfileOnRouter(existing.router_id, { ...(req.body || {}), id }, actor);
  await writeAuditLog(req, 'UPDATE_HOTSPOT_PROFILE', 'hotspot_profile', id, `Update profil Hotspot ${req.body?.name || id}`);
  res.json(saved);
});

router.delete('/billing/hotspot/profiles/:id', requirePermission('hotspot:profiles'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ router_id: number; name: string }>('SELECT router_id, name FROM hotspot_profiles WHERE id = $1', [id]);
  if (!existing) {
    res.status(404).json({ error: 'Profil Hotspot tidak ditemukan' });
    return;
  }
  const actor = req.auth?.username || 'admin';
  await deleteHotspotProfileOnRouter(existing.router_id, id, actor);
  await writeAuditLog(req, 'DELETE_HOTSPOT_PROFILE', 'hotspot_profile', id, `Hapus profil Hotspot ${existing.name}`);
  res.json({ ok: true });
});

// --- 4. PENGGUNA HOTSPOT AKTIF (/ip/hotspot/active) ---
router.get('/billing/hotspot/active', requirePermission('hotspot:read'), async (req, res) => {
  const routerId = req.query.routerId ? Number(req.query.routerId) : null;
  const target = await resolveHotspotRouter(routerId);
  const live = await fetchMikrotikHotspotActiveSessions(target.id, 'monitor');
  res.json(live);
});

router.post('/billing/hotspot/active/disconnect', requirePermission('hotspot:active'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const target = await resolveHotspotRouter(b.router_id ? Number(b.router_id) : null);
  const actor = req.auth?.username || 'admin';
  const out = await disconnectHotspotActiveSession(
    target.id,
    { mikrotikId: b.mikrotik_id ? String(b.mikrotik_id) : undefined, username: b.username ? String(b.username) : undefined },
    actor
  );
  await writeAuditLog(req, 'DISCONNECT_HOTSPOT_USER', 'router', target.id, `Putus sesi Hotspot ${b.username || b.mikrotik_id}`);
  res.json(out);
});

router.post('/billing/hotspot/active/disconnect-all', requirePermission('hotspot:active'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const target = await resolveHotspotRouter(b.router_id ? Number(b.router_id) : null);
  const actor = req.auth?.username || 'admin';
  const out = await disconnectAllHotspotActiveSessions(target.id, actor);
  await writeAuditLog(req, 'DISCONNECT_ALL_HOTSPOT', 'router', target.id, `Putus semua (${out.disconnectedCount}) sesi Hotspot aktif`);
  res.json(out);
});

// --- 5. USER HOTSPOT MIKROTIK & SYNC ---
router.get('/billing/hotspot/users', requirePermission('hotspot:read'), async (req, res) => {
  const routerId = req.query.routerId ? Number(req.query.routerId) : null;
  const profile = String(req.query.profile || '').trim();
  const status = String(req.query.status || 'all').trim();
  const search = String(req.query.search || '').trim();
  const source = String(req.query.source || 'all').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize || 50)));

  const conds: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (routerId && Number.isFinite(routerId)) {
    conds.push(`v.router_id = $${idx++}`);
    params.push(routerId);
  }
  if (profile && profile !== 'all') {
    conds.push(`v.profile_name = $${idx++}`);
    params.push(profile);
  }
  if (status && status !== 'all') {
    conds.push(`v.status = $${idx++}`);
    params.push(status);
  }
  if (source && source !== 'all') {
    conds.push(`v.source = $${idx++}`);
    params.push(source);
  }
  if (search) {
    conds.push(`(v.username LIKE $${idx} OR v.comment LIKE $${idx} OR v.mac_address LIKE $${idx} OR v.profile_name LIKE $${idx})`);
    params.push(`%${search}%`);
    idx++;
  }

  const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const totalRow = await db.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) as cnt FROM hotspot_vouchers v ${whereSql}`,
    params
  );
  const total = Number(totalRow?.cnt || 0);
  const rows = await db.query<Record<string, unknown>>(
    `SELECT v.*, r.name as router_name
     FROM hotspot_vouchers v
     JOIN routers r ON r.id = v.router_id
     ${whereSql}
     ORDER BY v.id DESC
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    params
  );

  const enriched = rows.map((r) => ({
    ...r,
    remaining_time: computeRemainingTime(r as unknown as {
      status?: string;
      limit_uptime?: string;
      uptime_used?: string;
      expires_at?: string | null;
      validity_text?: string;
    }),
  }));

  res.json({ items: enriched, total, page, pageSize });
});

router.post('/billing/hotspot/users/sync', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const target = await resolveHotspotRouter(req.body?.router_id ? Number(req.body.router_id) : null);
  const actor = req.auth?.username || 'admin';
  const result = await syncHotspotUsersFromRouter(target.id, actor);
  await writeAuditLog(req, 'SYNC_HOTSPOT_USERS', 'router', target.id, `Sinkron ${result.synced} user Hotspot dari ${target.name}`);
  res.json(result);
});

router.post('/billing/hotspot/users', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const username = String(b.username || '').trim();
  if (!username) {
    res.status(400).json({ error: 'Username Hotspot wajib diisi' });
    return;
  }
  const target = await resolveHotspotRouter(b.router_id ? Number(b.router_id) : null);
  const actor = req.auth?.username || 'admin';
  const profileName = String(b.profile_name || 'default').trim() || 'default';
  const profRow = await db.queryOne<{ id: number; selling_price: number; validity: string; session_timeout: string }>(
    'SELECT id, selling_price, validity, session_timeout FROM hotspot_profiles WHERE router_id = $1 AND name = $2',
    [target.id, profileName]
  );

  const input: VoucherGenerateUserInput = {
    username,
    password: b.no_password ? '' : String(b.password || ''),
    profileName,
    profileId: profRow?.id ?? null,
    server: String(b.server || 'all').trim() || 'all',
    limitUptime: String(b.limit_uptime || profRow?.session_timeout || '').trim(),
    limitBytesTotal: Number(b.limit_bytes_mb || 0) > 0 ? Math.round(Number(b.limit_bytes_mb) * 1024 * 1024) : Number(b.limit_bytes_total || 0),
    comment: String(b.comment || '').trim(),
    sameUserPass: false,
    isPin: false,
    noPassword: Boolean(b.no_password),
    prefix: '',
    charMode: 'manual',
    generationMode: 'manual',
    sellingPrice: b.selling_price !== undefined ? Math.max(0, Number(b.selling_price)) : Number(profRow?.selling_price || 0),
    validityText: String(b.validity_text || profRow?.validity || profRow?.session_timeout || '').trim(),
    batchCode: `MAN-${Date.now()}`,
    source: 'manual',
  };

  const out = await createHotspotUsersBatchOnRouter(target.id, [input], actor);
  if (out.createdVouchers.length === 0) {
    res.status(409).json({ error: `Username '${username}' sudah ada di MikroTik atau database.` });
    return;
  }
  await writeAuditLog(req, 'CREATE_HOTSPOT_USER', 'hotspot_voucher', Number((out.createdVouchers[0] as { id?: number })?.id || 0), `Tambah user Hotspot ${username}`);
  res.status(201).json(out.createdVouchers[0]);
});

// --- 6. GENERATOR VOUCHER ---
router.post('/billing/hotspot/vouchers/generate', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const target = await resolveHotspotRouter(b.router_id ? Number(b.router_id) : null);
  const actor = req.auth?.username || 'admin';
  const quantity = Math.min(500, Math.max(1, Math.round(Number(b.quantity || 1))));
  const profileName = String(b.profile_name || 'default').trim() || 'default';
  const server = String(b.server || 'all').trim() || 'all';
  const prefix = String(b.prefix || '').trim();
  const charMode = String(b.char_mode || 'mixed');
  const generationMode = b.generation_mode === 'sequential' ? 'sequential' : 'random';
  const isPin = Boolean(b.is_pin);
  const noPassword = !isPin && Boolean(b.no_password);
  const sameUserPass = isPin ? true : Boolean(b.same_user_pass);
  const usernameLength = Math.min(20, Math.max(3, Math.round(Number(b.username_length || 6))));
  const passwordLength = Math.min(20, Math.max(3, Math.round(Number(b.password_length || 6))));
  const seqStart = Math.max(1, Math.round(Number(b.seq_start || 1)));
  const commentDate = String(b.created_date || new Date().toISOString().slice(0, 10));
  const batchCode = `VCH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const rawComment = String(b.comment || '').trim();
  const comment = rawComment ? `${rawComment} | ${batchCode} (${commentDate})` : `${batchCode} (${commentDate})`;

  const profRow = await db.queryOne<{ id: number; selling_price: number; validity: string; session_timeout: string }>(
    'SELECT id, selling_price, validity, session_timeout FROM hotspot_profiles WHERE router_id = $1 AND name = $2',
    [target.id, profileName]
  );

  const sellingPrice =
    b.selling_price !== undefined && b.selling_price !== ''
      ? Math.max(0, Math.round(Number(b.selling_price)))
      : Number(profRow?.selling_price || 0);
  const limitUptime = String(b.limit_uptime || profRow?.session_timeout || '').trim();
  const limitBytesTotal =
    Number(b.limit_bytes_mb || 0) > 0
      ? Math.round(Number(b.limit_bytes_mb) * 1024 * 1024)
      : Math.max(0, Math.round(Number(b.limit_bytes_total || 0)));
  const validityText = String(b.validity_text || profRow?.validity || limitUptime || '').trim();

  // Preload existing usernames to guarantee zero duplicate creation inside batch
  const existingDb = await db.query<{ username: string }>(
    'SELECT username FROM hotspot_vouchers WHERE router_id = $1',
    [target.id]
  );
  const usedNames = new Set(existingDb.map((r) => r.username.toLowerCase()));

  const candidates: VoucherGenerateUserInput[] = [];
  let seqNum = seqStart;
  let attempts = 0;

  while (candidates.length < quantity && attempts < quantity * 20) {
    attempts++;
    let uname = '';
    if (generationMode === 'sequential') {
      const padded = String(seqNum).padStart(Math.max(2, usernameLength), '0');
      uname = `${prefix}${padded}`;
      seqNum++;
    } else {
      const rnd = generateRandomCode(usernameLength, isPin ? 'numbers' : charMode);
      uname = `${prefix}${rnd}`;
    }

    if (usedNames.has(uname.toLowerCase())) continue;
    usedNames.add(uname.toLowerCase());

    let pwd = '';
    if (!noPassword) {
      pwd = sameUserPass
        ? uname
        : generateRandomCode(passwordLength, isPin ? 'numbers' : charMode);
    }

    candidates.push({
      username: uname,
      password: pwd,
      profileName,
      profileId: profRow?.id ?? null,
      server,
      limitUptime,
      limitBytesTotal,
      comment,
      sameUserPass,
      isPin,
      noPassword,
      prefix,
      charMode: isPin ? 'numbers' : charMode,
      generationMode,
      sellingPrice,
      validityText,
      batchCode,
      source: 'generator',
    });
  }

  const out = await createHotspotUsersBatchOnRouter(target.id, candidates, actor);
  await writeAuditLog(
    req,
    'GENERATE_HOTSPOT_VOUCHERS',
    'router',
    target.id,
    `Generate ${out.createdVouchers.length} voucher Hotspot (profil ${profileName}, batch ${batchCode})`
  );

  res.status(201).json({
    batchCode,
    requested: quantity,
    createdCount: out.createdVouchers.length,
    skippedCount: out.skippedUsernames.length,
    skippedUsernames: out.skippedUsernames,
    vouchers: out.createdVouchers,
  });
});

// --- 7. DAFTAR & KELOLA VOUCHER ---
router.get('/billing/hotspot/vouchers', requirePermission('hotspot:read'), async (req, res) => {
  const routerId = req.query.routerId ? Number(req.query.routerId) : null;
  const status = String(req.query.status || 'all').trim();
  const profile = String(req.query.profile || 'all').trim();
  const batchCode = String(req.query.batchCode || '').trim();
  const search = String(req.query.search || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize || 50)));

  const baseConds: string[] = [];
  const baseParams: unknown[] = [];
  let bIdx = 1;

  if (routerId && Number.isFinite(routerId)) {
    baseConds.push(`v.router_id = $${bIdx++}`);
    baseParams.push(routerId);
  }
  if (profile && profile !== 'all') {
    baseConds.push(`v.profile_name = $${bIdx++}`);
    baseParams.push(profile);
  }
  if (batchCode) {
    baseConds.push(`v.batch_code = $${bIdx++}`);
    baseParams.push(batchCode);
  }
  if (search) {
    baseConds.push(`(v.username LIKE $${bIdx} OR v.comment LIKE $${bIdx} OR v.batch_code LIKE $${bIdx} OR v.profile_name LIKE $${bIdx})`);
    baseParams.push(`%${search}%`);
    bIdx++;
  }

  const baseWhere = baseConds.length > 0 ? `WHERE ${baseConds.join(' AND ')}` : '';
  const tabRows = await db.query<{ status: string; cnt: number }>(
    `SELECT v.status, COUNT(*) as cnt FROM hotspot_vouchers v ${baseWhere} GROUP BY v.status`,
    baseParams
  );
  const counts: Record<string, number> = { all: 0, available: 0, used: 0, active: 0, expired: 0, disabled: 0 };
  for (const r of tabRows) {
    const c = Number(r.cnt || 0);
    counts[r.status] = c;
    counts.all += c;
  }

  const conds = [...baseConds];
  const params = [...baseParams];
  if (status && status !== 'all') {
    conds.push(`v.status = $${bIdx++}`);
    params.push(status);
  }

  const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const totalRow = await db.queryOne<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM hotspot_vouchers v ${whereSql}`, params);
  const total = Number(totalRow?.cnt || 0);

  const items = await db.query<Record<string, unknown>>(
    `SELECT v.*, r.name as router_name, s.sale_number
     FROM hotspot_vouchers v
     JOIN routers r ON r.id = v.router_id
     LEFT JOIN hotspot_voucher_sales s ON s.id = v.sale_id
     ${whereSql}
     ORDER BY v.id DESC
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    params
  );

  const enriched = items.map((r) => ({
    ...r,
    remaining_time: computeRemainingTime(r as unknown as {
      status?: string;
      limit_uptime?: string;
      uptime_used?: string;
      expires_at?: string | null;
      validity_text?: string;
    }),
  }));

  res.json({ items: enriched, total, page, pageSize, counts });
});

router.post('/billing/hotspot/vouchers/bulk-fetch', requirePermission('hotspot:read'), async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  const batchCode = req.body?.batchCode ? String(req.body.batchCode).trim() : '';

  if (ids.length > 0) {
    const placeholders = ids.slice(0, 500).map((_, i) => `$${i + 1}`).join(',');
    const rows = await db.query(
      `SELECT v.*, r.name as router_name
       FROM hotspot_vouchers v
       JOIN routers r ON r.id = v.router_id
       WHERE v.id IN (${placeholders})
       ORDER BY v.id ASC`,
      ids.slice(0, 500)
    );
    res.json(rows);
    return;
  }

  if (batchCode) {
    const rows = await db.query(
      `SELECT v.*, r.name as router_name
       FROM hotspot_vouchers v
       JOIN routers r ON r.id = v.router_id
       WHERE v.batch_code = $1
       ORDER BY v.id ASC
       LIMIT 500`,
      [batchCode]
    );
    res.json(rows);
    return;
  }

  res.json([]);
});

router.get('/billing/hotspot/vouchers/export', requirePermission('hotspot:read'), async (req, res) => {
  const format = String(req.query.format || 'xlsx').toLowerCase();
  const routerId = req.query.routerId ? Number(req.query.routerId) : null;
  const status = String(req.query.status || 'all').trim();
  const profile = String(req.query.profile || 'all').trim();

  const conds: string[] = [];
  const params: unknown[] = [];
  let idx = 1;
  if (routerId && Number.isFinite(routerId)) {
    conds.push(`v.router_id = $${idx++}`);
    params.push(routerId);
  }
  if (status && status !== 'all') {
    conds.push(`v.status = $${idx++}`);
    params.push(status);
  }
  if (profile && profile !== 'all') {
    conds.push(`v.profile_name = $${idx++}`);
    params.push(profile);
  }

  const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = await db.query<{
    username: string;
    password: string;
    profile_name: string;
    selling_price: number;
    status: string;
    validity_text: string;
    uptime_used: string;
    created_at: string;
    first_used_at: string | null;
    router_name: string;
    batch_code: string;
  }>(
    `SELECT v.*, r.name as router_name
     FROM hotspot_vouchers v
     JOIN routers r ON r.id = v.router_id
     ${whereSql}
     ORDER BY v.id DESC
     LIMIT 5000`,
    params
  );

  if (format === 'csv') {
    const header = ['Username', 'Password', 'Profil', 'Harga Jual', 'Masa Berlaku', 'Status', 'Router', 'Batch', 'Dibuat', 'Pertama Digunakan'];
    const lines = [header.map(sanitizeCsvCell).join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.username,
          r.password,
          r.profile_name,
          r.selling_price,
          r.validity_text || '-',
          r.status,
          r.router_name,
          r.batch_code,
          r.created_at,
          r.first_used_at || '',
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="hotspot-vouchers.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
    return;
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Voucher Hotspot');
  ws.columns = [
    { header: 'Username', key: 'username', width: 20 },
    { header: 'Password', key: 'password', width: 18 },
    { header: 'Profil', key: 'profile_name', width: 18 },
    { header: 'Harga Jual', key: 'selling_price', width: 14 },
    { header: 'Masa Berlaku', key: 'validity_text', width: 16 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Router', key: 'router_name', width: 20 },
    { header: 'Batch', key: 'batch_code', width: 22 },
    { header: 'Dibuat', key: 'created_at', width: 22 },
    { header: 'Pertama Digunakan', key: 'first_used_at', width: 22 },
  ];
  rows.forEach((r) => ws.addRow(r));
  ws.getRow(1).font = { bold: true };
  const buf = await wb.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="hotspot-vouchers.xlsx"');
  res.send(Buffer.from(buf));
});

router.put('/billing/hotspot/vouchers/:id', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const actor = req.auth?.username || 'admin';
  const updated = await updateHotspotUserOnRouter(id, req.body || {}, actor);
  await writeAuditLog(req, 'UPDATE_HOTSPOT_VOUCHER', 'hotspot_voucher', id, `Update voucher/user Hotspot #${id}`);
  res.json(updated);
});

router.post('/billing/hotspot/vouchers/:id/toggle', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ is_disabled: number; username: string }>(
    'SELECT is_disabled, username FROM hotspot_vouchers WHERE id = $1',
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'Voucher tidak ditemukan' });
    return;
  }
  const nextDisabled = req.body?.disabled !== undefined ? Boolean(req.body.disabled) : !Boolean(existing.is_disabled);
  const actor = req.auth?.username || 'admin';
  const updated = await updateHotspotUserOnRouter(id, { disabled: nextDisabled }, actor);
  await writeAuditLog(req, 'TOGGLE_HOTSPOT_VOUCHER', 'hotspot_voucher', id, `${nextDisabled ? 'Nonaktifkan' : 'Aktifkan'} voucher ${existing.username}`);
  res.json(updated);
});

router.post('/billing/hotspot/vouchers/:id/reset', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const actor = req.auth?.username || 'admin';
  const updated = await resetHotspotUserCountersOnRouter(id, actor);
  await writeAuditLog(req, 'RESET_HOTSPOT_VOUCHER', 'hotspot_voucher', id, `Reset voucher Hotspot #${id}`);
  res.json(updated);
});

router.delete('/billing/hotspot/vouchers/:id', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const actor = req.auth?.username || 'admin';
  await deleteHotspotUserOnRouter(id, actor);
  await writeAuditLog(req, 'DELETE_HOTSPOT_VOUCHER', 'hotspot_voucher', id, `Hapus voucher Hotspot #${id}`);
  res.json({ ok: true });
});

router.post('/billing/hotspot/vouchers/bulk-delete', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const ids = Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  const actor = req.auth?.username || 'admin';
  let deleted = 0;
  const errors: string[] = [];
  for (const id of ids.slice(0, 100)) {
    try {
      await deleteHotspotUserOnRouter(id, actor);
      deleted++;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  await writeAuditLog(req, 'BULK_DELETE_HOTSPOT_VOUCHER', 'hotspot_voucher', deleted, `Hapus massal ${deleted} voucher Hotspot`);
  res.json({ deleted, errors });
});

// Also alias user endpoints to the same MikroTik handlers for User Hotspot page clarity
router.put('/billing/hotspot/users/:id', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const actor = req.auth?.username || 'admin';
  const updated = await updateHotspotUserOnRouter(id, req.body || {}, actor);
  await writeAuditLog(req, 'UPDATE_HOTSPOT_USER', 'hotspot_voucher', id, `Update user Hotspot #${id}`);
  res.json(updated);
});

router.post('/billing/hotspot/users/:id/toggle', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne<{ is_disabled: number; username: string }>(
    'SELECT is_disabled, username FROM hotspot_vouchers WHERE id = $1',
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'User Hotspot tidak ditemukan' });
    return;
  }
  const nextDisabled = req.body?.disabled !== undefined ? Boolean(req.body.disabled) : !Boolean(existing.is_disabled);
  const actor = req.auth?.username || 'admin';
  const updated = await updateHotspotUserOnRouter(id, { disabled: nextDisabled }, actor);
  res.json(updated);
});

router.post('/billing/hotspot/users/:id/reset-counters', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const actor = req.auth?.username || 'admin';
  const updated = await resetHotspotUserCountersOnRouter(id, actor);
  res.json(updated);
});

router.delete('/billing/hotspot/users/:id', requirePermission('hotspot:vouchers'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const actor = req.auth?.username || 'admin';
  await deleteHotspotUserOnRouter(id, actor);
  res.json({ ok: true });
});

// --- 8. PENGATURAN DESAIN VOUCHER ---
router.get('/billing/hotspot/templates', requirePermission('hotspot:read'), async (_req, res) => {
  const rows = await db.query('SELECT * FROM hotspot_voucher_templates ORDER BY is_default DESC, id ASC');
  res.json(rows);
});

router.post('/billing/hotspot/templates', requirePermission('hotspot:design'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Nama template wajib diisi' });
    return;
  }
  const logoData = String(b.logo_data_url || '');
  if (logoData && !logoData.startsWith('data:image/')) {
    res.status(400).json({ error: 'Format logo harus berupa data URL gambar valid' });
    return;
  }

  const newId = await db.transaction(async () => {
    if (b.is_default) {
      await db.run('UPDATE hotspot_voucher_templates SET is_default = 0');
    }
    const ins = await db.run(
      `INSERT INTO hotspot_voucher_templates (
        name, preset_key, is_default, business_name, logo_data_url, voucher_title,
        primary_color, secondary_color, background_color, text_color,
        paper_size, custom_paper_width_mm, custom_paper_height_mm,
        voucher_width_mm, voucher_height_mm, columns_count, rows_count,
        gap_mm, vouchers_per_page, border_width, border_color, border_radius,
        font_family, font_size_px, logo_position, qr_position,
        show_username, show_password, show_profile, show_price, show_validity,
        show_contact, show_instructions, contact_text, instructions_text
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35)`,
      [
        name,
        String(b.preset_key || 'modern'),
        b.is_default ? 1 : 0,
        String(b.business_name || 'Khalifa Network').trim(),
        logoData,
        String(b.voucher_title || 'VOUCHER WIFI HOTSPOT').trim(),
        String(b.primary_color || '#9333EA'),
        String(b.secondary_color || '#EC4899'),
        String(b.background_color || '#FFFFFF'),
        String(b.text_color || '#1E1B2E'),
        String(b.paper_size || 'A4'),
        Number(b.custom_paper_width_mm || 210),
        Number(b.custom_paper_height_mm || 297),
        Number(b.voucher_width_mm || 62),
        Number(b.voucher_height_mm || 36),
        Math.max(1, Number(b.columns_count || 3)),
        Math.max(1, Number(b.rows_count || 7)),
        Number(b.gap_mm ?? 3),
        Math.max(1, Number(b.vouchers_per_page || 21)),
        Math.max(0, Number(b.border_width ?? 1)),
        String(b.border_color || '#D8B4FE'),
        Math.max(0, Number(b.border_radius ?? 8)),
        String(b.font_family || 'Plus Jakarta Sans'),
        Math.max(7, Math.min(20, Number(b.font_size_px || 10))),
        String(b.logo_position || 'left'),
        String(b.qr_position || 'right'),
        b.show_username === 0 || b.show_username === false ? 0 : 1,
        b.show_password === 0 || b.show_password === false ? 0 : 1,
        b.show_profile === 0 || b.show_profile === false ? 0 : 1,
        b.show_price === 0 || b.show_price === false ? 0 : 1,
        b.show_validity === 0 || b.show_validity === false ? 0 : 1,
        b.show_contact === 0 || b.show_contact === false ? 0 : 1,
        b.show_instructions === 0 || b.show_instructions === false ? 0 : 1,
        String(b.contact_text || 'CS: 0812-0000-0000'),
        String(b.instructions_text || 'Hubungkan WiFi, lalu masukkan kode atau scan QR.'),
      ]
    );
    return ins.lastInsertId;
  });

  await writeAuditLog(req, 'CREATE_VOUCHER_TEMPLATE', 'hotspot_voucher_template', newId, `Simpan template desain voucher ${name}`);
  const row = await db.queryOne('SELECT * FROM hotspot_voucher_templates WHERE id = $1', [newId]);
  res.status(201).json(row);
});

router.put('/billing/hotspot/templates/:id', requirePermission('hotspot:design'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = await db.queryOne('SELECT id FROM hotspot_voucher_templates WHERE id = $1', [id]);
  if (!existing) {
    res.status(404).json({ error: 'Template desain voucher tidak ditemukan' });
    return;
  }
  const b = req.body || {};
  const logoData = String(b.logo_data_url || '');
  if (logoData && !logoData.startsWith('data:image/')) {
    res.status(400).json({ error: 'Format logo harus berupa data URL gambar valid' });
    return;
  }

  await db.transaction(async () => {
    if (b.is_default) {
      await db.run('UPDATE hotspot_voucher_templates SET is_default = 0 WHERE id != $1', [id]);
    }
    await db.run(
      `UPDATE hotspot_voucher_templates SET
        name = $1, preset_key = $2, is_default = $3, business_name = $4, logo_data_url = $5, voucher_title = $6,
        primary_color = $7, secondary_color = $8, background_color = $9, text_color = $10,
        paper_size = $11, custom_paper_width_mm = $12, custom_paper_height_mm = $13,
        voucher_width_mm = $14, voucher_height_mm = $15, columns_count = $16, rows_count = $17,
        gap_mm = $18, vouchers_per_page = $19, border_width = $20, border_color = $21, border_radius = $22,
        font_family = $23, font_size_px = $24, logo_position = $25, qr_position = $26,
        show_username = $27, show_password = $28, show_profile = $29, show_price = $30, show_validity = $31,
        show_contact = $32, show_instructions = $33, contact_text = $34, instructions_text = $35,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = $36`,
      [
        String(b.name || 'Template Voucher').trim(),
        String(b.preset_key || 'modern'),
        b.is_default ? 1 : 0,
        String(b.business_name || 'Khalifa Network').trim(),
        logoData,
        String(b.voucher_title || 'VOUCHER WIFI HOTSPOT').trim(),
        String(b.primary_color || '#9333EA'),
        String(b.secondary_color || '#EC4899'),
        String(b.background_color || '#FFFFFF'),
        String(b.text_color || '#1E1B2E'),
        String(b.paper_size || 'A4'),
        Number(b.custom_paper_width_mm || 210),
        Number(b.custom_paper_height_mm || 297),
        Number(b.voucher_width_mm || 62),
        Number(b.voucher_height_mm || 36),
        Math.max(1, Number(b.columns_count || 3)),
        Math.max(1, Number(b.rows_count || 7)),
        Number(b.gap_mm ?? 3),
        Math.max(1, Number(b.vouchers_per_page || 21)),
        Math.max(0, Number(b.border_width ?? 1)),
        String(b.border_color || '#D8B4FE'),
        Math.max(0, Number(b.border_radius ?? 8)),
        String(b.font_family || 'Plus Jakarta Sans'),
        Math.max(7, Math.min(20, Number(b.font_size_px || 10))),
        String(b.logo_position || 'left'),
        String(b.qr_position || 'right'),
        b.show_username === 0 || b.show_username === false ? 0 : 1,
        b.show_password === 0 || b.show_password === false ? 0 : 1,
        b.show_profile === 0 || b.show_profile === false ? 0 : 1,
        b.show_price === 0 || b.show_price === false ? 0 : 1,
        b.show_validity === 0 || b.show_validity === false ? 0 : 1,
        b.show_contact === 0 || b.show_contact === false ? 0 : 1,
        b.show_instructions === 0 || b.show_instructions === false ? 0 : 1,
        String(b.contact_text || 'CS: 0812-0000-0000'),
        String(b.instructions_text || 'Hubungkan WiFi, lalu masukkan kode atau scan QR.'),
        id,
      ]
    );
  });

  await writeAuditLog(req, 'UPDATE_VOUCHER_TEMPLATE', 'hotspot_voucher_template', id, `Update template desain voucher #${id}`);
  const row = await db.queryOne('SELECT * FROM hotspot_voucher_templates WHERE id = $1', [id]);
  res.json(row);
});

router.delete('/billing/hotspot/templates/:id', requirePermission('hotspot:design'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const cntRow = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM hotspot_voucher_templates');
  if (Number(cntRow?.cnt || 0) <= 1) {
    res.status(400).json({ error: 'Minimal 1 template desain voucher harus tersedia.' });
    return;
  }
  await db.run('DELETE FROM hotspot_voucher_templates WHERE id = $1', [id]);
  await writeAuditLog(req, 'DELETE_VOUCHER_TEMPLATE', 'hotspot_voucher_template', id, `Hapus template desain voucher #${id}`);
  res.json({ ok: true });
});

// --- 9. PENJUALAN VOUCHER (POS TERINTEGRASI GST BILLING, TERPISAH DARI INVOICE BULANAN) ---
router.get('/billing/hotspot/sales', requirePermission('hotspot:read'), async (req, res) => {
  const routerId = req.query.routerId ? Number(req.query.routerId) : null;
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize || 30)));
  const whereSql = routerId && Number.isFinite(routerId) ? 'WHERE s.router_id = $1' : '';
  const params = routerId && Number.isFinite(routerId) ? [routerId] : [];

  const totalRow = await db.queryOne<{ cnt: number; revenue: number }>(
    `SELECT COUNT(*) as cnt, COALESCE(SUM(total_amount), 0) as revenue FROM hotspot_voucher_sales s ${whereSql}`,
    params
  );

  const items = await db.query(
    `SELECT s.*, r.name as router_name, ca.name as cash_account_name
     FROM hotspot_voucher_sales s
     JOIN routers r ON r.id = s.router_id
     LEFT JOIN cash_accounts ca ON ca.id = s.cash_account_id
     ${whereSql}
     ORDER BY s.sold_at DESC, s.id DESC
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    params
  );

  res.json({
    items,
    total: Number(totalRow?.cnt || 0),
    totalRevenue: Number(totalRow?.revenue || 0),
    page,
    pageSize,
  });
});

router.get('/billing/hotspot/sales/:id/vouchers', requirePermission('hotspot:read'), async (req, res) => {
  const id = Number(req.params.id);
  const rows = await db.query(
    `SELECT v.*, r.name as router_name
     FROM hotspot_vouchers v
     JOIN routers r ON r.id = v.router_id
     WHERE v.sale_id = $1
     ORDER BY v.id ASC`,
    [id]
  );
  res.json(rows);
});

router.post('/billing/hotspot/sales', requirePermission('hotspot:sell'), async (req: AuthenticatedRequest, res) => {
  const b = req.body || {};
  const target = await resolveHotspotRouter(b.router_id ? Number(b.router_id) : null);
  const profileName = String(b.profile_name || '').trim();
  if (!profileName) {
    res.status(400).json({ error: 'Profil voucher wajib dipilih.' });
    return;
  }

  const quantity = Math.min(200, Math.max(1, Math.round(Number(b.quantity || 1))));
  const sellMode = String(b.sell_mode || 'auto_or_existing'); // 'existing' | 'auto_generate' | 'auto_or_existing'
  const actor = req.auth?.username || 'kasir';

  const profRow = await db.queryOne<{ id: number; selling_price: number; validity: string; session_timeout: string }>(
    'SELECT id, selling_price, validity, session_timeout FROM hotspot_profiles WHERE router_id = $1 AND name = $2',
    [target.id, profileName]
  );

  const unitPrice =
    b.unit_price !== undefined && b.unit_price !== ''
      ? Math.max(0, Math.round(Number(b.unit_price)))
      : Number(profRow?.selling_price || 0);
  const discountAmount = Math.max(0, Math.round(Number(b.discount_amount || 0)));
  const totalAmount = Math.max(0, quantity * unitPrice - discountAmount);
  const paidAmount = b.paid_amount !== undefined ? Math.max(0, Math.round(Number(b.paid_amount))) : totalAmount;
  if (paidAmount < totalAmount) {
    res.status(400).json({ error: `Jumlah pembayaran (Rp ${paidAmount.toLocaleString('id-ID')}) kurang dari total (Rp ${totalAmount.toLocaleString('id-ID')}).` });
    return;
  }
  const changeAmount = Math.max(0, paidAmount - totalAmount);
  const paymentMethod = String(b.payment_method || 'cash').trim() || 'cash';
  const cashAccountId = b.cash_account_id ? Number(b.cash_account_id) : null;

  // Step 1: pick existing unsold available vouchers if mode allows
  const selectedVouchers: Array<{ id: number; username: string; password: string; profile_name: string }> = [];
  if (sellMode === 'existing' || sellMode === 'auto_or_existing') {
    const avail = await db.query<{ id: number; username: string; password: string; profile_name: string }>(
      `SELECT id, username, password, profile_name
       FROM hotspot_vouchers
       WHERE router_id = $1 AND profile_name = $2 AND status = 'available' AND is_disabled = 0 AND sale_id IS NULL
       ORDER BY id ASC
       LIMIT ${quantity}`,
      [target.id, profileName]
    );
    selectedVouchers.push(...avail);
  }

  if (sellMode === 'existing' && selectedVouchers.length < quantity) {
    res.status(400).json({
      error: `Stok voucher '${profileName}' belum terjual hanya tersedia ${selectedVouchers.length} (dibutuhkan ${quantity}). Pilih mode "Otomatis Buat jika Kurang" atau generate voucher terlebih dahulu.`,
    });
    return;
  }

  // Step 2: generate missing vouchers directly on MikroTik if needed
  const missingQty = quantity - selectedVouchers.length;
  if (missingQty > 0) {
    const batchCode = `POS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const existingDb = await db.query<{ username: string }>(
      'SELECT username FROM hotspot_vouchers WHERE router_id = $1',
      [target.id]
    );
    const usedNames = new Set(existingDb.map((r) => r.username.toLowerCase()));
    const prefix = String(b.prefix || 'V').trim();
    const inputs: VoucherGenerateUserInput[] = [];
    let guard = 0;
    while (inputs.length < missingQty && guard < missingQty * 20) {
      guard++;
      const uname = `${prefix}${generateRandomCode(6, 'mixed')}`;
      if (usedNames.has(uname.toLowerCase())) continue;
      usedNames.add(uname.toLowerCase());
      inputs.push({
        username: uname,
        password: generateRandomCode(5, 'numbers'),
        profileName,
        profileId: profRow?.id ?? null,
        server: String(b.server || 'all'),
        limitUptime: profRow?.session_timeout || '',
        limitBytesTotal: 0,
        comment: `POS ${batchCode}`,
        sameUserPass: false,
        isPin: false,
        noPassword: false,
        prefix,
        charMode: 'mixed',
        generationMode: 'random',
        sellingPrice: unitPrice,
        validityText: profRow?.validity || profRow?.session_timeout || '',
        batchCode,
        source: 'generator',
      });
    }
    const created = await createHotspotUsersBatchOnRouter(target.id, inputs, actor);
    for (const v of created.createdVouchers) {
      selectedVouchers.push({
        id: Number(v.id),
        username: String(v.username),
        password: String(v.password || ''),
        profile_name: String(v.profile_name || profileName),
      });
    }
  }

  if (selectedVouchers.length < quantity) {
    res.status(500).json({ error: 'Gagal menyiapkan seluruh voucher untuk transaksi ini.' });
    return;
  }

  const saleNumber = `HSV-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const saleId = await db.transaction(async () => {
    const ins = await db.run(
      `INSERT INTO hotspot_voucher_sales (
        sale_number, router_id, profile_name, quantity, unit_price,
        discount_amount, total_amount, paid_amount, change_amount,
        payment_method, cash_account_id, customer_name, customer_phone, notes, sold_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        saleNumber,
        target.id,
        profileName,
        quantity,
        unitPrice,
        discountAmount,
        totalAmount,
        paidAmount,
        changeAmount,
        paymentMethod,
        cashAccountId,
        String(b.customer_name || '').trim(),
        String(b.customer_phone || '').trim(),
        String(b.notes || '').trim(),
        actor,
      ]
    );
    const sId = ins.lastInsertId;

    for (const v of selectedVouchers) {
      await db.run(
        `INSERT INTO hotspot_voucher_sale_items (sale_id, voucher_id, username, profile_name, unit_price)
         VALUES ($1, $2, $3, $4, $5)`,
        [sId, v.id, v.username, v.profile_name, unitPrice]
      );
      await db.run(
        `UPDATE hotspot_vouchers SET sale_id = $1, selling_price = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
        [sId, unitPrice, v.id]
      );
    }

    if (cashAccountId && totalAmount > 0) {
      await db.run(`UPDATE cash_accounts SET balance = balance + $1 WHERE id = $2`, [totalAmount, cashAccountId]);
    }

    return sId;
  });

  await logHotspotHistory({
    routerId: target.id,
    eventType: 'sale',
    profileName,
    summary: `Penjualan ${quantity} voucher '${profileName}' (${saleNumber}) senilai Rp ${totalAmount.toLocaleString('id-ID')} via ${paymentMethod}`,
    details: { saleNumber, quantity, unitPrice, discountAmount, totalAmount, paymentMethod },
    actor,
  });

  await writeAuditLog(req, 'HOTSPOT_VOUCHER_SALE', 'hotspot_voucher_sale', saleId, `Penjualan ${quantity} voucher ${profileName} (${saleNumber})`);

  const saleRow = await db.queryOne(
    `SELECT s.*, r.name as router_name, ca.name as cash_account_name
     FROM hotspot_voucher_sales s
     JOIN routers r ON r.id = s.router_id
     LEFT JOIN cash_accounts ca ON ca.id = s.cash_account_id
     WHERE s.id = $1`,
    [saleId]
  );
  const fullVouchers = await db.query(
    `SELECT v.*, r.name as router_name
     FROM hotspot_vouchers v
     JOIN routers r ON r.id = v.router_id
     WHERE v.sale_id = $1
     ORDER BY v.id ASC`,
    [saleId]
  );

  res.status(201).json({ sale: saleRow, vouchers: fullVouchers });
});

// --- 10. LAPORAN & RIWAYAT HOTSPOT ---
router.get('/billing/hotspot/reports', requirePermission('hotspot:read'), async (req, res) => {
  const routerId = req.query.routerId && req.query.routerId !== 'all' ? Number(req.query.routerId) : null;
  const period = String(req.query.period || '30d');
  const eventType = String(req.query.eventType || 'all');
  const cutoffIso = getPeriodCutoffIso(period);

  const routerWhere = routerId && Number.isFinite(routerId) ? 'WHERE router_id = $1' : '';
  const routerParams = routerId && Number.isFinite(routerId) ? [routerId] : [];

  const allVouchers = await db.query<{
    id: number;
    profile_name: string;
    status: string;
    created_at: string;
    sale_id: number | null;
    selling_price: number;
  }>(`SELECT id, profile_name, status, created_at, sale_id, selling_price FROM hotspot_vouchers ${routerWhere}`, routerParams);

  const vouchers = cutoffIso
    ? allVouchers.filter((v) => new Date(v.created_at).getTime() >= new Date(cutoffIso).getTime())
    : allVouchers;

  const allSales = await db.query<{
    id: number;
    sale_number: string;
    profile_name: string;
    quantity: number;
    unit_price: number;
    discount_amount: number;
    total_amount: number;
    payment_method: string;
    sold_by: string;
    sold_at: string;
  }>(`SELECT * FROM hotspot_voucher_sales ${routerWhere} ORDER BY sold_at DESC`, routerParams);

  const sales = cutoffIso
    ? allSales.filter((s) => new Date(s.sold_at).getTime() >= new Date(cutoffIso).getTime())
    : allSales;

  const salesByProfile = new Map<string, { profile_name: string; qty: number; revenue: number; tx_count: number }>();
  const salesByOperator = new Map<string, { operator: string; qty: number; revenue: number; tx_count: number }>();
  const revenueDaily = new Map<string, { date: string; revenue: number; qty: number }>();
  const revenueMonthly = new Map<string, { month: string; revenue: number; qty: number }>();

  let totalRevenue = 0;
  let totalSold = 0;
  for (const s of sales) {
    const rev = Number(s.total_amount || 0);
    const qty = Number(s.quantity || 0);
    totalRevenue += rev;
    totalSold += qty;

    const p = salesByProfile.get(s.profile_name) || { profile_name: s.profile_name, qty: 0, revenue: 0, tx_count: 0 };
    p.qty += qty;
    p.revenue += rev;
    p.tx_count++;
    salesByProfile.set(s.profile_name, p);

    const opKey = s.sold_by || 'system';
    const o = salesByOperator.get(opKey) || { operator: opKey, qty: 0, revenue: 0, tx_count: 0 };
    o.qty += qty;
    o.revenue += rev;
    o.tx_count++;
    salesByOperator.set(opKey, o);

    const dKey = String(s.sold_at).slice(0, 10);
    const dRec = revenueDaily.get(dKey) || { date: dKey, revenue: 0, qty: 0 };
    dRec.revenue += rev;
    dRec.qty += qty;
    revenueDaily.set(dKey, dRec);

    const mKey = String(s.sold_at).slice(0, 7);
    const mRec = revenueMonthly.get(mKey) || { month: mKey, revenue: 0, qty: 0 };
    mRec.revenue += rev;
    mRec.qty += qty;
    revenueMonthly.set(mKey, mRec);
  }

  const histConds: string[] = [];
  const histParams: unknown[] = [];
  let hIdx = 1;
  if (routerId && Number.isFinite(routerId)) {
    histConds.push(`h.router_id = $${hIdx++}`);
    histParams.push(routerId);
  }
  if (eventType && eventType !== 'all') {
    histConds.push(`h.event_type = $${hIdx++}`);
    histParams.push(eventType);
  }
  const histWhere = histConds.length > 0 ? `WHERE ${histConds.join(' AND ')}` : '';
  const history = await db.query(
    `SELECT h.*, r.name as router_name
     FROM hotspot_history_logs h
     LEFT JOIN routers r ON r.id = h.router_id
     ${histWhere}
     ORDER BY h.id DESC
     LIMIT 300`,
    histParams
  );

  res.json({
    summary: {
      vouchersCreated: vouchers.length,
      vouchersSold: totalSold,
      vouchersUsed: vouchers.filter((v) => v.status === 'used' || v.status === 'active').length,
      vouchersExpired: vouchers.filter((v) => v.status === 'expired').length,
      totalRevenue,
      transactionsCount: sales.length,
    },
    salesByProfile: Array.from(salesByProfile.values()).sort((a, b) => b.revenue - a.revenue),
    salesByOperator: Array.from(salesByOperator.values()).sort((a, b) => b.revenue - a.revenue),
    revenueDaily: Array.from(revenueDaily.values()).sort((a, b) => a.date.localeCompare(b.date)),
    revenueMonthly: Array.from(revenueMonthly.values()).sort((a, b) => a.month.localeCompare(b.month)),
    recentSales: sales.slice(0, 100),
    history,
  });
});

router.get('/billing/hotspot/reports/export', requirePermission('hotspot:read'), async (req, res) => {
  const format = String(req.query.format || 'xlsx').toLowerCase();
  const routerId = req.query.routerId && req.query.routerId !== 'all' ? Number(req.query.routerId) : null;
  const whereSql = routerId && Number.isFinite(routerId) ? 'WHERE s.router_id = $1' : '';
  const params = routerId && Number.isFinite(routerId) ? [routerId] : [];

  const sales = await db.query<{
    sale_number: string;
    router_name: string;
    profile_name: string;
    quantity: number;
    unit_price: number;
    discount_amount: number;
    total_amount: number;
    payment_method: string;
    sold_by: string;
    sold_at: string;
  }>(
    `SELECT s.*, r.name as router_name
     FROM hotspot_voucher_sales s
     JOIN routers r ON r.id = s.router_id
     ${whereSql}
     ORDER BY s.sold_at DESC
     LIMIT 5000`,
    params
  );

  if (format === 'pdf') {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFontSize(15);
    doc.text('Laporan Penjualan Voucher Hotspot', 14, 16);
    doc.setFontSize(9);
    doc.text(`Dicetak: ${new Date().toLocaleString('id-ID')}`, 14, 22);

    const totalRev = sales.reduce((acc, s) => acc + Number(s.total_amount || 0), 0);
    const totalQty = sales.reduce((acc, s) => acc + Number(s.quantity || 0), 0);
    doc.setFontSize(10);
    doc.text(`Total Transaksi: ${sales.length}  |  Voucher Terjual: ${totalQty}  |  Total Pendapatan: Rp ${totalRev.toLocaleString('id-ID')}`, 14, 29);

    let y = 38;
    doc.setFontSize(8.5);
    doc.text('No. Nota', 14, y);
    doc.text('Profil', 52, y);
    doc.text('Qty', 88, y);
    doc.text('Total', 102, y);
    doc.text('Metode', 130, y);
    doc.text('Operator', 152, y);
    doc.text('Tanggal', 176, y);
    y += 4;
    doc.line(14, y, 196, y);
    y += 5;

    for (const s of sales) {
      if (y > 278) {
        doc.addPage();
        y = 18;
      }
      doc.text(String(s.sale_number || '').slice(0, 18), 14, y);
      doc.text(String(s.profile_name || '').slice(0, 18), 52, y);
      doc.text(String(s.quantity), 88, y);
      doc.text(`Rp ${Number(s.total_amount || 0).toLocaleString('id-ID')}`, 102, y);
      doc.text(String(s.payment_method || ''), 130, y);
      doc.text(String(s.sold_by || '').slice(0, 12), 152, y);
      doc.text(String(s.sold_at || '').slice(0, 10), 176, y);
      y += 6;
    }

    const pdfBytes = Buffer.from(doc.output('arraybuffer'));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="laporan-hotspot.pdf"');
    res.send(pdfBytes);
    return;
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Penjualan Voucher');
  ws.columns = [
    { header: 'No. Transaksi', key: 'sale_number', width: 22 },
    { header: 'Router', key: 'router_name', width: 18 },
    { header: 'Profil', key: 'profile_name', width: 18 },
    { header: 'Qty', key: 'quantity', width: 10 },
    { header: 'Harga Satuan', key: 'unit_price', width: 14 },
    { header: 'Diskon', key: 'discount_amount', width: 12 },
    { header: 'Total', key: 'total_amount', width: 15 },
    { header: 'Metode', key: 'payment_method', width: 14 },
    { header: 'Operator/Kasir', key: 'sold_by', width: 16 },
    { header: 'Tanggal', key: 'sold_at', width: 22 },
  ];
  sales.forEach((s) => ws.addRow(s));
  ws.getRow(1).font = { bold: true };
  const buf = await wb.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="laporan-hotspot.xlsx"');
  res.send(Buffer.from(buf));
});

router.get('/billing/hotspot/api-logs', requirePermission('hotspot:read'), async (req, res) => {
  const routerId = req.query.routerId && req.query.routerId !== 'all' ? Number(req.query.routerId) : null;
  const whereSql = routerId && Number.isFinite(routerId) ? 'WHERE l.router_id = $1' : '';
  const params = routerId && Number.isFinite(routerId) ? [routerId] : [];
  const rows = await db.query(
    `SELECT l.*, r.name as router_name
     FROM hotspot_api_logs l
     LEFT JOIN routers r ON r.id = l.router_id
     ${whereSql}
     ORDER BY l.id DESC
     LIMIT 200`,
    params
  );
  res.json(rows);
});

export default router;
