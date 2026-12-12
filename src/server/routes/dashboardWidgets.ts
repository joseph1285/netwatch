import { Router } from 'express';
import { db } from '../db/index.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';

export type DashboardKey = 'network_overview' | 'billing_overview';
export type WidgetSize = 'sm' | 'md' | 'lg' | 'full';

export interface DashboardWidgetConfigItem {
  id: string;
  title: string;
  group: string;
  visible: boolean;
  order: number;
  size: WidgetSize;
  allowedSizes?: WidgetSize[];
}

const NETWORK_OVERVIEW_DEFAULTS: DashboardWidgetConfigItem[] = [
  { id: 'kpiCustomers', title: 'KPI: Total Pelanggan', group: 'KPI Utama', visible: true, order: 0, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiPppoeActive', title: 'KPI: PPPoE Aktif', group: 'KPI Utama', visible: true, order: 1, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiPppoeOffline', title: 'KPI: PPPoE Offline', group: 'KPI Utama', visible: true, order: 2, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiMikrotikTotal', title: 'KPI: Total MikroTik', group: 'KPI Utama', visible: true, order: 3, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiDevicesOnline', title: 'KPI: Perangkat Online', group: 'KPI Utama', visible: true, order: 4, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiDevicesOffline', title: 'KPI: Perangkat Offline', group: 'KPI Utama', visible: true, order: 5, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiBandwidthDownload', title: 'KPI: Bandwidth Download', group: 'KPI Utama', visible: true, order: 6, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiBandwidthUpload', title: 'KPI: Bandwidth Upload', group: 'KPI Utama', visible: true, order: 7, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'bandwidthTraffic', title: 'Traffic Jaringan (Download vs Upload)', group: 'Grafik Jaringan', visible: true, order: 8, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'mikrotikInterfaceTraffic', title: 'Monitor Trafik Interface MikroTik (ether1–ether10)', group: 'Grafik Jaringan', visible: true, order: 9, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'quickAccess', title: 'Akses Cepat Operasional', group: 'Panel Operasional', visible: false, order: 10, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'recentActivity', title: 'Aktivitas & Alert Terbaru', group: 'Panel Operasional', visible: false, order: 11, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'networkHealthOverview', title: 'Status Perangkat Jaringan', group: 'Perangkat & Latensi', visible: true, order: 12, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'externalLatency', title: 'Latensi DNS & Platform Populer', group: 'Perangkat & Latensi', visible: true, order: 13, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'networkLatencyChart', title: 'Grafik Latensi Jaringan (RTT)', group: 'Grafik Jaringan', visible: true, order: 14, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'packetLoss', title: 'Tingkat Packet Loss', group: 'Grafik Jaringan', visible: true, order: 15, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'uploadDownload', title: 'Perbandingan Upload & Download', group: 'Grafik Jaringan', visible: true, order: 16, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'cpuUtilization', title: 'Utilisasi CPU Fleet', group: 'Grafik Sistem', visible: true, order: 17, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'ramUtilization', title: 'Utilisasi Memori (RAM)', group: 'Grafik Sistem', visible: true, order: 18, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'deviceAvailability', title: 'Ketersediaan Perangkat', group: 'Grafik Sistem', visible: true, order: 19, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'serverPerformance', title: 'Performa Server Linux', group: 'Ringkasan Sistem', visible: true, order: 20, size: 'md', allowedSizes: ['md', 'full'] },
  { id: 'alertSummary', title: 'Ringkasan Alert Aktif', group: 'Ringkasan Sistem', visible: true, order: 21, size: 'md', allowedSizes: ['md', 'full'] },
];

const BILLING_OVERVIEW_DEFAULTS: DashboardWidgetConfigItem[] = [
  { id: 'customerPaymentShortcut', title: 'Pintasan Pembayaran Pelanggan', group: 'Operasional Billing', visible: true, order: 0, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'customerKpis', title: 'KPI Status Pelanggan', group: 'Statistik Utama', visible: true, order: 1, size: 'full', allowedSizes: ['full'] },
  { id: 'billingKpis', title: 'KPI Keuangan & Invoice', group: 'Statistik Utama', visible: true, order: 2, size: 'full', allowedSizes: ['full'] },
  { id: 'serviceIntegrations', title: 'Status Integrasi Layanan (MikroTik, WhatsApp, FreeRADIUS)', group: 'Integrasi & Infrastruktur', visible: true, order: 3, size: 'full', allowedSizes: ['full'] },
  { id: 'monthlyRevenueChart', title: 'Grafik Pendapatan Bulanan (IDR)', group: 'Grafik Finansial', visible: true, order: 4, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'customerGrowthChart', title: 'Grafik Pertumbuhan Pelanggan', group: 'Grafik Finansial', visible: true, order: 5, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'recentPayments', title: 'Aktivitas Pembayaran Terbaru', group: 'Daftar & Pemantauan', visible: true, order: 6, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'overdueCustomers', title: 'Pelanggan Terlambat Membayar', group: 'Daftar & Pemantauan', visible: true, order: 7, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'approachingDue', title: 'Pelanggan Akan Jatuh Tempo', group: 'Daftar & Pemantauan', visible: true, order: 8, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'systemAlerts', title: 'Notifikasi Gangguan Sistem', group: 'Daftar & Pemantauan', visible: true, order: 9, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
];

export function getDefaultWidgets(dashboardKey: DashboardKey): DashboardWidgetConfigItem[] {
  const src = dashboardKey === 'billing_overview' ? BILLING_OVERVIEW_DEFAULTS : NETWORK_OVERVIEW_DEFAULTS;
  return src.map((item) => ({ ...item }));
}

function isValidDashboardKey(key: string): key is DashboardKey {
  return key === 'network_overview' || key === 'billing_overview';
}

function normalizeWidgetConfig(
  dashboardKey: DashboardKey,
  rawItems: unknown
): DashboardWidgetConfigItem[] {
  const defaults = getDefaultWidgets(dashboardKey);
  const defaultMap = new Map(defaults.map((d) => [d.id, d]));

  if (!Array.isArray(rawItems)) {
    return defaults;
  }

  const incomingMap = new Map<string, { visible?: boolean; order?: number; size?: WidgetSize }>();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id : '';
    if (!id || !defaultMap.has(id)) continue;
    const def = defaultMap.get(id)!;
    const allowed = def.allowedSizes || ['sm', 'md', 'lg', 'full'];
    const size =
      typeof obj.size === 'string' && allowed.includes(obj.size as WidgetSize)
        ? (obj.size as WidgetSize)
        : def.size;
    incomingMap.set(id, {
      visible: typeof obj.visible === 'boolean' ? obj.visible : def.visible,
      order: typeof obj.order === 'number' && Number.isFinite(obj.order) ? obj.order : def.order,
      size,
    });
  }

  const merged = defaults.map((def) => {
    const saved = incomingMap.get(def.id);
    return {
      ...def,
      visible: saved?.visible ?? def.visible,
      order: saved?.order ?? def.order,
      size: saved?.size ?? def.size,
    };
  });

  merged.sort((a, b) => a.order - b.order);
  return merged.map((item, idx) => ({ ...item, order: idx }));
}

function parseStoredPayload(
  key: DashboardKey,
  rawJson: string | null | undefined
): { widgets: DashboardWidgetConfigItem[]; preferences: Record<string, Record<string, unknown>> } {
  if (!rawJson) {
    return { widgets: getDefaultWidgets(key), preferences: {} };
  }
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (Array.isArray(parsed)) {
      return { widgets: normalizeWidgetConfig(key, parsed), preferences: {} };
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as { widgets?: unknown; preferences?: unknown };
      const prefs =
        obj.preferences && typeof obj.preferences === 'object' && !Array.isArray(obj.preferences)
          ? (obj.preferences as Record<string, Record<string, unknown>>)
          : {};
      return { widgets: normalizeWidgetConfig(key, obj.widgets), preferences: prefs };
    }
  } catch {
    // ignore malformed json
  }
  return { widgets: getDefaultWidgets(key), preferences: {} };
}

function serializePayload(
  widgets: DashboardWidgetConfigItem[],
  preferences: Record<string, Record<string, unknown>>
): string {
  return JSON.stringify({
    widgets: widgets.map(({ id, visible, order, size }) => ({ id, visible, order, size })),
    preferences,
  });
}

const router = Router();
router.use(requireAuth);

router.get('/dashboard/widgets/:dashboardKey', async (req: AuthenticatedRequest, res) => {
  const key = String(req.params.dashboardKey || '').trim();
  if (!isValidDashboardKey(key)) {
    res.status(400).json({ error: 'Dashboard key tidak valid' });
    return;
  }
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Sesi pengguna tidak valid' });
    return;
  }

  const row = await db.queryOne<{ config_json: string; updated_at: string }>(
    'SELECT config_json, updated_at FROM dashboard_widget_preferences WHERE user_id = $1 AND dashboard_key = $2',
    [userId, key]
  );

  const { widgets, preferences } = parseStoredPayload(key, row?.config_json);
  res.json({
    dashboardKey: key,
    widgets,
    preferences,
    updatedAt: row?.updated_at || null,
  });
});

router.put('/dashboard/widgets/:dashboardKey', async (req: AuthenticatedRequest, res) => {
  const key = String(req.params.dashboardKey || '').trim();
  if (!isValidDashboardKey(key)) {
    res.status(400).json({ error: 'Dashboard key tidak valid' });
    return;
  }
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Sesi pengguna tidak valid' });
    return;
  }

  const existing = await db.queryOne<{ id: number; config_json: string }>(
    'SELECT id, config_json FROM dashboard_widget_preferences WHERE user_id = $1 AND dashboard_key = $2',
    [userId, key]
  );
  const current = parseStoredPayload(key, existing?.config_json);
  const widgets = normalizeWidgetConfig(key, req.body?.widgets);
  const jsonStr = serializePayload(widgets, current.preferences);

  if (existing) {
    await db.run(
      'UPDATE dashboard_widget_preferences SET config_json = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      [jsonStr, existing.id]
    );
  } else {
    await db.run(
      'INSERT INTO dashboard_widget_preferences (user_id, dashboard_key, config_json) VALUES ($1, $2, $3)',
      [userId, key, jsonStr]
    );
  }

  res.json({ dashboardKey: key, widgets, preferences: current.preferences });
});

router.put('/dashboard/widgets/:dashboardKey/preferences', async (req: AuthenticatedRequest, res) => {
  const key = String(req.params.dashboardKey || '').trim();
  if (!isValidDashboardKey(key)) {
    res.status(400).json({ error: 'Dashboard key tidak valid' });
    return;
  }
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Sesi pengguna tidak valid' });
    return;
  }

  const widgetId = String(req.body?.widgetId || '').trim();
  const patch = req.body?.settings;
  if (!widgetId || !patch || typeof patch !== 'object' || Array.isArray(patch)) {
    res.status(400).json({ error: 'Parameter widgetId dan settings wajib valid' });
    return;
  }

  const existing = await db.queryOne<{ id: number; config_json: string }>(
    'SELECT id, config_json FROM dashboard_widget_preferences WHERE user_id = $1 AND dashboard_key = $2',
    [userId, key]
  );
  const current = parseStoredPayload(key, existing?.config_json);
  const sanitizedPatch: Record<string, unknown> = {};
  if (typeof patch.routerKey === 'string') sanitizedPatch.routerKey = patch.routerKey.slice(0, 64);
  if (typeof patch.interfaceName === 'string') sanitizedPatch.interfaceName = patch.interfaceName.slice(0, 64);
  if (typeof patch.timeWindow === 'string' && ['1m', '5m', '15m', '1h'].includes(patch.timeWindow)) {
    sanitizedPatch.timeWindow = patch.timeWindow;
  }

  const nextPrefs = {
    ...current.preferences,
    [widgetId]: {
      ...(current.preferences[widgetId] || {}),
      ...sanitizedPatch,
    },
  };
  const jsonStr = serializePayload(current.widgets, nextPrefs);

  if (existing) {
    await db.run(
      'UPDATE dashboard_widget_preferences SET config_json = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      [jsonStr, existing.id]
    );
  } else {
    await db.run(
      'INSERT INTO dashboard_widget_preferences (user_id, dashboard_key, config_json) VALUES ($1, $2, $3)',
      [userId, key, jsonStr]
    );
  }

  res.json({ dashboardKey: key, widgets: current.widgets, preferences: nextPrefs });
});

router.post('/dashboard/widgets/:dashboardKey/reset', async (req: AuthenticatedRequest, res) => {
  const key = String(req.params.dashboardKey || '').trim();
  if (!isValidDashboardKey(key)) {
    res.status(400).json({ error: 'Dashboard key tidak valid' });
    return;
  }
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Sesi pengguna tidak valid' });
    return;
  }

  await db.run(
    'DELETE FROM dashboard_widget_preferences WHERE user_id = $1 AND dashboard_key = $2',
    [userId, key]
  );

  res.json({ dashboardKey: key, widgets: getDefaultWidgets(key), preferences: {} });
});

export default router;
