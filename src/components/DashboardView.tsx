import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowUpRight,
  Bell,
  Clock,
  MessageSquare,
  Package,
  RefreshCw,
  Router,
  Server,
  SlidersHorizontal,
  Users,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  useAppStore,
  type TimeRange,
  type DashboardWidgetKey,
} from '../store/authStore';
import {
  formatBps,
  formatDateTime,
  formatTimeShort,
  formatUptime,
  DEVICE_TYPE_LABELS,
} from '../lib/utils';
import {
  Button,
  ChartCard,
  EmptyState,
  Panel,
  StatCard,
  StatusText,
} from './ui';

interface OverviewResponse {
  range: string;
  deviceSummary: {
    totalDevices: number;
    onlineDevices: number;
    offlineDevices: number;
    warningDevices: number;
    unknownDevices: number;
  };
  networkPerformance: {
    totalDownloadBps: number;
    totalUploadBps: number;
    averageLatencyMs: number;
    averagePacketLoss: number;
    networkAvailability: number;
  };
  serverPerformance: {
    averageCpuUsage: number;
    averageRamUsage: number;
    totalLinuxServers: number;
    serverHealth: string;
  };
  alertSummary: {
    criticalAlerts: number;
    highAlerts: number;
    mediumAlerts: number;
    unacknowledgedAlerts: number;
  };
  pppoeSummary?: {
    totalMikrotikDevices: number;
    totalUsers: number;
    activeUsers: number;
    inactiveUsers: number;
  };
  series: Array<{
    time: string;
    rxBps: number;
    txBps: number;
    totalBps: number;
    cpuUsage: number | null;
    ramUsage: number | null;
    latencyMs: number | null;
    packetLoss: number | null;
    availabilityPct: number | null;
  }>;
  devices: Array<{
    id: number;
    device_name: string;
    management_ip: string;
    device_type: string;
    status: string;
    cpu_usage: number | null;
    ram_usage: number | null;
    latency_ms: number | null;
    packet_loss: number | null;
    rx_bps: number;
    tx_bps: number;
    uptime_seconds?: number;
    last_seen?: string | null;
  }>;
}

interface LatencyOverviewTarget {
  id: number;
  name: string;
  host: string;
  category: string;
  status: string;
  latency_ms: number | null;
  packet_loss: number;
}

interface BillingOverviewSummary {
  totalCustomers: number;
  activeCustomers: number;
  isolatedCustomers: number;
  onlineCustomers: number;
}

interface AlertFeedRow {
  id: number;
  device_name?: string | null;
  title?: string;
  message: string;
  severity: string;
  status: string;
  triggered_at?: string;
  created_at?: string;
}

interface MonitoringLogFeed {
  logs?: Array<{
    id: number;
    device_name?: string | null;
    level: string;
    collector: string;
    message: string;
    created_at: string;
  }>;
}

const TIME_RANGES: Array<{ value: TimeRange; label: string }> = [
  { value: '15m', label: '15m' },
  { value: '1h', label: '1h' },
  { value: '6h', label: '6h' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
];

const WIDGET_GROUPS: Array<{
  title: string;
  items: Array<{ key: DashboardWidgetKey; label: string }>;
}> = [
  {
    title: 'Latensi & Ringkasan',
    items: [
      { key: 'externalLatency', label: 'Latensi DNS & Sosmed' },
      { key: 'deviceSummary', label: 'Ringkasan Perangkat' },
      { key: 'networkPerformance', label: 'Performa Jaringan' },
      { key: 'serverPerformance', label: 'Performa Server Linux' },
      { key: 'alertSummary', label: 'Ringkasan Alert' },
      { key: 'pppoeSummary', label: 'Pengguna PPPoE MikroTik' },
    ],
  },
  {
    title: 'Grafik Jaringan & Bandwidth',
    items: [
      { key: 'bandwidthTraffic', label: 'Traffic Jaringan (Download vs Upload)' },
      { key: 'uploadDownload', label: 'Perbandingan Bar Upload & Download' },
      { key: 'networkLatencyChart', label: 'Grafik Latensi Jaringan (RTT)' },
      { key: 'packetLoss', label: 'Grafik Packet Loss' },
    ],
  },
  {
    title: 'Sistem & Status Perangkat',
    items: [
      { key: 'cpuUtilization', label: 'Utilisasi CPU Fleet' },
      { key: 'ramUtilization', label: 'Utilisasi Memori Fleet' },
      { key: 'deviceAvailability', label: 'Timeline Ketersediaan Perangkat' },
      { key: 'networkHealthOverview', label: 'Tabel Status Jaringan' },
    ],
  },
];

const CATEGORY_SHORT: Record<string, string> = {
  dns: 'DNS',
  social_media: 'Sosmed',
  custom: 'Custom',
};

function getGreetingIndo(): string {
  const h = new Date().getHours();
  if (h < 11) return 'Selamat Pagi';
  if (h < 15) return 'Selamat Siang';
  if (h < 19) return 'Selamat Sore';
  return 'Selamat Malam';
}

const STATUS_SORT_PRIORITY: Record<string, number> = {
  DOWN: 0,
  DEGRADED: 1,
  UNKNOWN: 2,
  UP: 3,
};

export function DashboardView() {
  const user = useAppStore((s) => s.user);
  const wsConnected = useAppStore((s) => s.wsConnected);
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);
  const openDeviceDetail = useAppStore((s) => s.openDeviceDetail);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const theme = useAppStore((s) => s.theme);
  const widgets = useAppStore((s) => s.dashboardWidgets);
  const toggleWidget = useAppStore((s) => s.toggleDashboardWidget);
  const setAllWidgets = useAppStore((s) => s.setAllDashboardWidgets);
  const resetWidgets = useAppStore((s) => s.resetDashboardWidgets);

  const [showCustomize, setShowCustomize] = useState(false);

  const canReadBilling =
    user?.roles.includes('super_admin') || user?.permissions.includes('billing:read');

  const {
    data,
    isLoading,
    error: overviewError,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['overview', timeRange],
    queryFn: () => apiFetch<OverviewResponse>(`/api/monitoring/overview?range=${timeRange}`),
    refetchInterval: 15000,
  });

  const { data: billingSummary } = useQuery({
    queryKey: ['dashboard-billing-summary'],
    queryFn: async () => {
      try {
        return await apiFetch<{ summary: BillingOverviewSummary }>('/api/billing/dashboard');
      } catch {
        return null;
      }
    },
    enabled: Boolean(canReadBilling),
    refetchInterval: 30000,
  });

  const {
    data: latencyData,
    isLoading: isLoadingLatency,
    refetch: refetchLatency,
    isFetching: isFetchingLatency,
  } = useQuery({
    queryKey: ['latency-targets', timeRange, 'all'],
    queryFn: () =>
      apiFetch<{
        targets: LatencyOverviewTarget[];
      }>(`/api/latency-targets?range=${timeRange}&category=all`),
    enabled: widgets.externalLatency,
    refetchInterval: 15000,
  });

  const { data: recentAlerts = [] } = useQuery({
    queryKey: ['dashboard-recent-alerts'],
    queryFn: async () => {
      try {
        return await apiFetch<AlertFeedRow[]>('/api/alerts?status=all&severity=all');
      } catch {
        return [];
      }
    },
    refetchInterval: 20000,
  });

  const { data: monitoringFeed } = useQuery({
    queryKey: ['dashboard-monitoring-logs'],
    queryFn: async () => {
      try {
        return await apiFetch<MonitoringLogFeed>('/api/monitoring');
      } catch {
        return { logs: [] };
      }
    },
    refetchInterval: 25000,
  });

  const gridColor = theme === 'dark' ? '#2B223D' : '#EFEAF6';
  const axisColor = theme === 'dark' ? '#9D8FB5' : '#766B83';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#181226' : '#FFFFFF',
    border: `1px solid ${theme === 'dark' ? '#34294B' : '#E9E2F0'}`,
    borderRadius: '12px',
    fontSize: '12px',
    color: theme === 'dark' ? '#F4EFFA' : '#241B32',
    boxShadow: '0 8px 24px rgba(36,27,50,0.08)',
  };

  const chartData = (data?.series || []).map((p) => ({
    ...p,
    label: formatTimeShort(p.time),
  }));

  const ds = data?.deviceSummary;
  const np = data?.networkPerformance;
  const sp = data?.serverPerformance;
  const al = data?.alertSummary;
  const pp = data?.pppoeSummary;
  const custSummary = billingSummary?.summary;

  const sortedDevices = useMemo(() => {
    const list = [...(data?.devices || [])];
    return list.sort((a, b) => {
      const pa = STATUS_SORT_PRIORITY[a.status] ?? 2;
      const pb = STATUS_SORT_PRIORITY[b.status] ?? 2;
      if (pa !== pb) return pa - pb;
      return a.device_name.localeCompare(b.device_name);
    });
  }, [data?.devices]);

  const activityItems = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      subtitle: string;
      time: string;
      tone: 'danger' | 'warning' | 'info' | 'success';
    }> = [];

    for (const a of recentAlerts.slice(0, 6)) {
      items.push({
        id: `alert-${a.id}`,
        title: a.device_name ? `${a.device_name}: ${a.title || a.severity}` : a.title || 'Alert Jaringan',
        subtitle: a.message,
        time: a.triggered_at || a.created_at || '',
        tone: a.status === 'RESOLVED' ? 'success' : a.severity === 'CRITICAL' ? 'danger' : 'warning',
      });
    }

    for (const l of (monitoringFeed?.logs || []).slice(0, 6)) {
      items.push({
        id: `log-${l.id}`,
        title: `${l.device_name || 'Collector'} · ${l.collector}`,
        subtitle: l.message,
        time: l.created_at,
        tone: l.level === 'ERROR' ? 'danger' : l.level === 'WARN' ? 'warning' : 'info',
      });
    }

    return items
      .sort((a, b) => new Date(b.time || 0).getTime() - new Date(a.time || 0).getTime())
      .slice(0, 8);
  }, [recentAlerts, monitoringFeed]);

  const allKeys = Object.keys(widgets) as DashboardWidgetKey[];
  const enabledCount = allKeys.filter((k) => widgets[k]).length;

  const latencyTargets = latencyData?.targets || [];
  const latencyOnlineCount = latencyTargets.filter((t) => t.status === 'UP').length;
  const latencyMeasured = latencyTargets.filter((t) => t.latency_ms !== null);
  const latencyAvgMs =
    latencyMeasured.length > 0
      ? latencyMeasured.reduce((acc, t) => acc + Number(t.latency_ms || 0), 0) / latencyMeasured.length
      : null;

  const handleRefresh = () => {
    void refetch();
    if (widgets.externalLatency) void refetchLatency();
  };

  const faultCount = (ds?.offlineDevices ?? 0) + (ds?.warningDevices ?? 0);

  return (
    <div className="space-y-6">
      {/* Greeting & Network Overview Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#766B83] dark:text-[#9D8FB5]">
            <span>
              {getGreetingIndo()},{' '}
              <strong className="font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                {user?.fullName || user?.username || 'Operator'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  wsConnected ? 'bg-[#16A34A]' : 'bg-[#F59E0B]'
                }`}
              />
              {wsConnected ? 'Telemetry Real-time Aktif' : 'Menghubungkan Telemetry...'}
            </span>
            {(al?.unacknowledgedAlerts ?? 0) > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setActiveNav('alerts')}
                  className="inline-flex items-center gap-1 font-semibold text-[#DC2626] dark:text-rose-400 hover:underline cursor-pointer"
                >
                  <Bell className="h-3.5 w-3.5" />
                  {al?.unacknowledgedAlerts} alert aktif perlu perhatian
                </button>
              </>
            )}
          </div>
          <h1 className="text-2xl font-display font-bold tracking-tight text-[#241B32] dark:text-[#F4EFFA]">
            Network Overview
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Pantau kesehatan jaringan ISP, pelanggan PPPoE, perangkat MikroTik, trafik download/upload, dan aktivitas terbaru secara langsung.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] p-1">
            {TIME_RANGES.map((r) => (
              <button
                key={r.value}
                type="button"
                onClick={() => setTimeRange(r.value)}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                  timeRange === r.value
                    ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/25 text-[#7E22CE] dark:text-[#E9D5FF]'
                    : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <Button
            variant={showCustomize ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setShowCustomize((v) => !v)}
            aria-expanded={showCustomize}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Widget ({enabledCount}/{allKeys.length})</span>
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            disabled={isFetching || isFetchingLatency}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching || isFetchingLatency ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Collapsible Dashboard Feature Selector */}
      {showCustomize && (
        <Panel className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E9E2F0] dark:border-[#2B223D] pb-3">
            <div>
              <h3 className="text-sm font-semibold">Kustomisasi Widget Dashboard</h3>
              <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
                Pilih kartu ringkasan dan grafik telemetry yang ingin ditampilkan pada halaman Network Overview
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setAllWidgets(true)}>
                Tampilkan Semua
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setAllWidgets(false)}>
                Sembunyikan Semua
              </Button>
              <Button variant="secondary" size="sm" onClick={resetWidgets}>
                Reset Default
              </Button>
              <Button variant="primary" size="sm" onClick={() => setShowCustomize(false)}>
                Selesai
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {WIDGET_GROUPS.map((group) => (
              <div key={group.title} className="space-y-2.5">
                <div className="text-xs font-semibold text-[#766B83] dark:text-[#9D8FB5]">
                  {group.title}
                </div>
                <div className="space-y-2">
                  {group.items.map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center gap-2.5 text-xs text-[#241B32] dark:text-[#E5DDF2] cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={widgets[item.key]}
                        onChange={() => toggleWidget(item.key)}
                        className="h-4 w-4 rounded border-[#E9E2F0] accent-[#9333EA] cursor-pointer shrink-0"
                      />
                      <span className="truncate">{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* 8 Core ISP & Network Statistic Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard
          title="Total Pelanggan"
          value={custSummary ? custSummary.totalCustomers : (pp?.totalUsers ?? 0)}
          subtitle={
            custSummary
              ? `${custSummary.activeCustomers} aktif · ${custSummary.isolatedCustomers} isolir`
              : 'Data billing / PPPoE'
          }
          icon={<Users className="h-5 w-5" />}
          tone="purple"
          onClick={() => setActiveNav('billing-customers')}
        />
        <StatCard
          title="PPPoE Aktif"
          value={pp?.activeUsers ?? 0}
          subtitle={`Dari ${pp?.totalUsers ?? 0} total secret`}
          icon={<Wifi className="h-5 w-5" />}
          tone="success"
          onClick={() => setActiveNav('pppoe')}
        />
        <StatCard
          title="PPPoE Offline"
          value={pp?.inactiveUsers ?? 0}
          subtitle="Sesi tidak aktif / terputus"
          icon={<WifiOff className="h-5 w-5" />}
          tone={(pp?.inactiveUsers ?? 0) > 0 ? 'warning' : 'neutral'}
          onClick={() => setActiveNav('pppoe')}
        />
        <StatCard
          title="Total MikroTik"
          value={pp?.totalMikrotikDevices ?? 0}
          subtitle="Router & Switch terpantau"
          icon={<Router className="h-5 w-5" />}
          tone="pink"
          onClick={() => setActiveNav('devices')}
        />
        <StatCard
          title="Perangkat Online"
          value={ds?.onlineDevices ?? 0}
          subtitle={`Dari ${ds?.totalDevices ?? 0} perangkat`}
          icon={<Server className="h-5 w-5" />}
          tone="success"
          onClick={() => setActiveNav('devices')}
        />
        <StatCard
          title="Perangkat Offline"
          value={ds?.offlineDevices ?? 0}
          subtitle={
            (ds?.warningDevices ?? 0) > 0
              ? `${ds?.warningDevices} status warning`
              : 'Tidak ada gangguan kritis'
          }
          icon={<AlertTriangle className="h-5 w-5" />}
          tone={(ds?.offlineDevices ?? 0) > 0 ? 'danger' : 'neutral'}
          onClick={() => setActiveNav('alerts')}
        />
        <StatCard
          title="Bandwidth Download"
          value={formatBps(np?.totalDownloadBps ?? 0)}
          subtitle={`Ketersediaan ${np?.networkAvailability ?? 100}%`}
          icon={<ArrowDownToLine className="h-5 w-5" />}
          tone="purple"
        />
        <StatCard
          title="Bandwidth Upload"
          value={formatBps(np?.totalUploadBps ?? 0)}
          subtitle={`Avg latency ${np?.averageLatencyMs ?? 0} ms`}
          icon={<ArrowUpFromLine className="h-5 w-5" />}
          tone="pink"
        />
      </div>

      {/* Primary Network Traffic Chart + Quick Access & Recent Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Main Download vs Upload Traffic Chart */}
        {widgets.bandwidthTraffic && (
          <ChartCard
            title="Traffic Jaringan (Download vs Upload)"
            subtitle={`Throughput agregat seluruh interface (${timeRange}) · Download (Ungu) & Upload (Pink)`}
            loading={isLoading}
            error={overviewError ? 'Gagal memuat grafik traffic jaringan.' : null}
            onRetry={() => void refetch()}
            className="xl:col-span-2"
          >
            <div className="h-72">
              {chartData.length === 0 ? (
                <EmptyState
                  title="Belum ada sampel traffic"
                  description="Grafik akan otomatis terisi setelah collector melakukan polling ke perangkat."
                />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData}>
                    <defs>
                      <linearGradient id="nwRxGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#9333EA" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#9333EA" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="nwTxGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#EC4899" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#EC4899" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={24} />
                    <YAxis
                      stroke={axisColor}
                      fontSize={11}
                      tickFormatter={(v) => formatBps(Number(v))}
                      width={76}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(v: unknown, name: unknown) => [
                        formatBps(Number(v)),
                        name === 'rxBps' ? 'Download (RX)' : 'Upload (TX)',
                      ]}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }}
                      formatter={(value) => (value === 'rxBps' ? 'Download (RX)' : 'Upload (TX)')}
                    />
                    <Area
                      type="monotone"
                      dataKey="rxBps"
                      name="rxBps"
                      stroke="#9333EA"
                      fill="url(#nwRxGrad)"
                      strokeWidth={2.2}
                    />
                    <Area
                      type="monotone"
                      dataKey="txBps"
                      name="txBps"
                      stroke="#EC4899"
                      fill="url(#nwTxGrad)"
                      strokeWidth={2.2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </ChartCard>
        )}

        {/* Quick Access Shortcuts */}
        <div className="space-y-5">
          <Panel className="p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Akses Cepat Operasional</h3>
              <span className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">Pintasan</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {[
                {
                  nav: 'devices' as const,
                  label: 'Monitoring MikroTik',
                  desc: `${ds?.totalDevices ?? 0} perangkat`,
                  icon: Router,
                  tint: 'bg-[#F3E8FF] text-[#9333EA] dark:bg-[#9333EA]/20 dark:text-[#D8B4FE]',
                },
                {
                  nav: 'billing-customers' as const,
                  label: 'Pelanggan',
                  desc: 'Kelola & PPPoE',
                  icon: Users,
                  tint: 'bg-[#FCE7F3] text-[#EC4899] dark:bg-[#EC4899]/20 dark:text-[#F472B6]',
                },
                {
                  nav: 'billing-genieacs' as const,
                  label: 'GenieACS',
                  desc: 'ONT & TR-069',
                  icon: Wifi,
                  tint: 'bg-blue-50 text-[#2563EB] dark:bg-blue-500/15 dark:text-blue-400',
                },
                {
                  nav: 'billing-packages' as const,
                  label: 'Manajemen Paket',
                  desc: 'Profil & tarif',
                  icon: Package,
                  tint: 'bg-emerald-50 text-[#16A34A] dark:bg-emerald-500/15 dark:text-emerald-400',
                },
                {
                  nav: 'billing-finance' as const,
                  label: 'Keuangan',
                  desc: 'Kas & laporan',
                  icon: Wallet,
                  tint: 'bg-amber-50 text-[#D97706] dark:bg-amber-500/15 dark:text-amber-400',
                },
                {
                  nav: 'billing-wa-bulk' as const,
                  label: 'WhatsApp',
                  desc: 'Tagihan & siaran',
                  icon: MessageSquare,
                  tint: 'bg-emerald-50 text-[#16A34A] dark:bg-emerald-500/15 dark:text-emerald-400',
                },
              ].map((sc) => {
                const Icon = sc.icon;
                return (
                  <button
                    key={sc.nav}
                    type="button"
                    onClick={() => setActiveNav(sc.nav)}
                    className="flex items-start gap-2.5 p-3 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] hover:border-[#9333EA]/45 hover:bg-white dark:hover:bg-[#201733] transition-all text-left cursor-pointer"
                  >
                    <div className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${sc.tint}`}>
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                        {sc.label}
                      </div>
                      <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] truncate">
                        {sc.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </Panel>

          {/* Recent Activity Feed */}
          <Panel className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Aktivitas &amp; Alert Terbaru</h3>
              <button
                type="button"
                onClick={() => setActiveNav('alerts')}
                className="text-xs font-medium text-[#9333EA] hover:underline cursor-pointer"
              >
                Lihat semua
              </button>
            </div>
            {activityItems.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                Belum ada log aktivitas atau alert terbaru.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-52 overflow-y-auto pr-1">
                {activityItems.map((act) => {
                  const dotCls =
                    act.tone === 'danger'
                      ? 'bg-[#DC2626]'
                      : act.tone === 'warning'
                        ? 'bg-[#F59E0B]'
                        : act.tone === 'success'
                          ? 'bg-[#16A34A]'
                          : 'bg-[#9333EA]';
                  return (
                    <div
                      key={act.id}
                      className="flex items-start gap-2.5 pb-2.5 border-b border-[#F0EBF5] dark:border-[#241B38] last:border-0 last:pb-0 text-xs"
                    >
                      <span className={`h-2 w-2 rounded-full mt-1.5 shrink-0 ${dotCls}`} />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[#241B32] dark:text-[#F4EFFA] truncate">
                          {act.title}
                        </div>
                        <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] line-clamp-1">
                          {act.subtitle}
                        </div>
                      </div>
                      <span className="font-mono text-[10px] text-[#766B83] shrink-0">
                        {act.time ? formatTimeShort(act.time) : '-'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      </div>

      {/* Network Status Table — Sorted with Troubled Devices First */}
      {widgets.networkHealthOverview && (
        <Panel className="overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold">Status Perangkat Jaringan</h3>
                {faultCount > 0 && (
                  <span className="text-xs font-medium text-[#DC2626] dark:text-rose-400">
                    · {faultCount} perangkat bermasalah diprioritaskan di atas
                  </span>
                )}
              </div>
              <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
                Klik baris perangkat untuk membuka detail telemetry, interface, dan sesi PPPoE
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setActiveNav('devices')}>
              Kelola Semua Perangkat
            </Button>
          </div>

          {isLoading ? (
            <div className="p-8 text-center text-xs text-[#766B83]">Memuat status perangkat...</div>
          ) : sortedDevices.length === 0 ? (
            <EmptyState
              title="Belum ada perangkat terdaftar"
              description="Tambahkan router MikroTik, switch, atau server Linux untuk mulai memantau status jaringan."
              action={
                <Button size="sm" onClick={() => setActiveNav('devices')}>
                  Tambah Perangkat
                </Button>
              }
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5]">
                      <th className="py-3 px-4 font-semibold">Perangkat</th>
                      <th className="py-3 px-3 font-semibold">IP Address</th>
                      <th className="py-3 px-3 font-semibold">Status</th>
                      <th className="py-3 px-3 font-semibold text-right">CPU</th>
                      <th className="py-3 px-3 font-semibold text-right">RAM</th>
                      <th className="py-3 px-3 font-semibold text-right">Uptime</th>
                      <th className="py-3 px-4 font-semibold text-right">Terakhir Terpantau</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                    {sortedDevices.map((dev) => (
                      <tr
                        key={dev.id}
                        onClick={() => openDeviceDetail(dev.id)}
                        className={`cursor-pointer transition-colors hover:bg-[#FAF7FD] dark:hover:bg-[#201733] ${
                          dev.status === 'DOWN' ? 'bg-rose-50/40 dark:bg-rose-950/15' : ''
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5 font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                            <span>{dev.device_name}</span>
                            <ArrowUpRight className="h-3.5 w-3.5 text-[#9333EA]" />
                          </div>
                          <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                            {DEVICE_TYPE_LABELS[dev.device_type] || dev.device_type}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums">{dev.management_ip}</td>
                        <td className="py-3 px-3">
                          <StatusText status={dev.status} />
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {dev.cpu_usage !== null ? `${dev.cpu_usage.toFixed(1)}%` : 'N/A'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {dev.ram_usage !== null ? `${dev.ram_usage.toFixed(1)}%` : 'N/A'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatUptime(dev.uptime_seconds || 0)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-[#766B83] dark:text-[#9D8FB5] whitespace-nowrap">
                          {formatDateTime(dev.last_seen || null)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card Stack */}
              <div className="md:hidden divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                {sortedDevices.map((dev) => (
                  <button
                    key={dev.id}
                    type="button"
                    onClick={() => openDeviceDetail(dev.id)}
                    className="w-full p-4 text-left space-y-2 hover:bg-[#FAF7FD] dark:hover:bg-[#201733] cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold">{dev.device_name}</div>
                        <div className="font-mono text-[11px] text-[#766B83]">{dev.management_ip}</div>
                      </div>
                      <StatusText status={dev.status} />
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono text-[#766B83] pt-1">
                      <span>CPU: {dev.cpu_usage !== null ? `${dev.cpu_usage.toFixed(0)}%` : 'N/A'}</span>
                      <span>RAM: {dev.ram_usage !== null ? `${dev.ram_usage.toFixed(0)}%` : 'N/A'}</span>
                      <span className="text-right">{formatUptime(dev.uptime_seconds || 0)}</span>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </Panel>
      )}

      {/* External DNS & Social Media Latency Probes */}
      {widgets.externalLatency && (
        <Panel className="p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Latensi DNS &amp; Platform Populer</h3>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#766B83] dark:text-[#9D8FB5]">
                <span>Probe RTT real-time ke resolver DNS &amp; layanan populer</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {latencyOnlineCount}/{latencyTargets.length} online
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Avg {latencyAvgMs !== null ? `${latencyAvgMs.toFixed(1)} ms` : 'N/A'}
                </span>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setActiveNav('latency')}>
              Kelola Target
            </Button>
          </div>

          {isLoadingLatency ? (
            <div className="py-6 text-center text-xs text-[#766B83]">Mengukur latensi target...</div>
          ) : latencyTargets.length === 0 ? (
            <EmptyState
              title="Belum ada target latensi"
              description="Tambahkan DNS resolver, domain media sosial, atau IP tujuan untuk memantau latensi."
              action={
                <Button size="sm" onClick={() => setActiveNav('latency')}>
                  Tambah Target Latensi
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {latencyTargets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveNav('latency')}
                  className="text-left rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] px-3.5 py-2.5 cursor-pointer hover:border-[#9333EA]/45 hover:bg-white dark:hover:bg-[#201733] transition-all"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                      {t.name}
                    </span>
                    <StatusText status={t.status} />
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span className="font-mono text-[11px] text-[#766B83] dark:text-[#9D8FB5] truncate">
                      {t.host} · {CATEGORY_SHORT[t.category] || 'Target'}
                    </span>
                    <span className="font-mono tabular-nums text-xs font-bold text-[#9333EA] dark:text-[#C084FC] shrink-0">
                      {t.latency_ms !== null ? `${t.latency_ms.toFixed(1)} ms` : 'N/A'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </Panel>
      )}

      {/* Additional Configurable Telemetry Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {widgets.networkLatencyChart && (
          <ChartCard title="Latensi Jaringan (RTT)" subtitle="Rata-rata milidetik (ms)">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={24} />
                  <YAxis stroke={axisColor} fontSize={11} unit=" ms" width={54} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v: unknown) => [`${Number(v).toFixed(2)} ms`, 'Latency']}
                  />
                  <Line
                    type="monotone"
                    dataKey="latencyMs"
                    stroke="#9333EA"
                    strokeWidth={2.2}
                    dot={false}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        )}

        {widgets.packetLoss && (
          <ChartCard title="Tingkat Packet Loss" subtitle="Persentase ICMP loss (%)">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={24} />
                  <YAxis stroke={axisColor} fontSize={11} domain={[0, 100]} unit="%" width={44} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v: unknown) => [`${Number(v).toFixed(2)}%`, 'Packet Loss']}
                  />
                  <Area
                    type="monotone"
                    dataKey="packetLoss"
                    stroke="#DC2626"
                    fill="#DC2626"
                    fillOpacity={0.15}
                    strokeWidth={2}
                    connectNulls
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        )}

        {widgets.uploadDownload && (
          <ChartCard title="Perbandingan Upload & Download" subtitle="Download (Ungu) · Upload (Pink)">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData.slice(-24)}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={20} />
                  <YAxis
                    stroke={axisColor}
                    fontSize={11}
                    tickFormatter={(v) => formatBps(Number(v))}
                    width={74}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v: unknown, name: unknown) => [
                      formatBps(Number(v)),
                      name === 'rxBps' ? 'Download (RX)' : 'Upload (TX)',
                    ]}
                  />
                  <Bar dataKey="rxBps" fill="#9333EA" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="txBps" fill="#EC4899" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        )}

        {widgets.cpuUtilization && (
          <ChartCard title="Utilisasi CPU Fleet" subtitle="Rata-rata % seluruh node">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={24} />
                  <YAxis stroke={axisColor} fontSize={11} domain={[0, 100]} unit="%" width={44} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v: unknown) => [`${Number(v).toFixed(1)}%`, 'CPU Usage']}
                  />
                  <Area
                    type="monotone"
                    dataKey="cpuUsage"
                    stroke="#F59E0B"
                    fill="#F59E0B"
                    fillOpacity={0.16}
                    strokeWidth={2}
                    connectNulls
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        )}

        {widgets.ramUtilization && (
          <ChartCard title="Utilisasi Memori (RAM)" subtitle="Rata-rata RAM % seluruh node">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={24} />
                  <YAxis stroke={axisColor} fontSize={11} domain={[0, 100]} unit="%" width={44} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v: unknown) => [`${Number(v).toFixed(1)}%`, 'RAM Usage']}
                  />
                  <Area
                    type="monotone"
                    dataKey="ramUsage"
                    stroke="#7E22CE"
                    fill="#7E22CE"
                    fillOpacity={0.16}
                    strokeWidth={2}
                    connectNulls
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        )}

        {widgets.deviceAvailability && (
          <ChartCard title="Ketersediaan Perangkat" subtitle="Reachability % pada rentang waktu">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={24} />
                  <YAxis stroke={axisColor} fontSize={11} domain={[0, 100]} unit="%" width={44} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v: unknown) => [`${Number(v).toFixed(1)}%`, 'Availability']}
                  />
                  <Area
                    type="monotone"
                    dataKey="availabilityPct"
                    stroke="#16A34A"
                    fill="#16A34A"
                    fillOpacity={0.16}
                    strokeWidth={2}
                    connectNulls
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        )}
      </div>

      {/* Optional Compact Secondary Telemetry Strip */}
      {(widgets.serverPerformance || widgets.alertSummary) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {widgets.serverPerformance && (
            <Panel className="p-4 flex items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] flex items-center justify-center">
                  <Activity className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-semibold">Performa Server Linux ({sp?.totalLinuxServers ?? 0})</div>
                  <div className="text-[#766B83] dark:text-[#9D8FB5]">{sp?.serverHealth ?? 'Memeriksa'}</div>
                </div>
              </div>
              <div className="flex gap-4 font-mono tabular-nums">
                <div>
                  <div className="text-[10px] text-[#766B83]">Avg CPU</div>
                  <div className="font-bold">{sp?.averageCpuUsage ?? 0}%</div>
                </div>
                <div>
                  <div className="text-[10px] text-[#766B83]">Avg RAM</div>
                  <div className="font-bold">{sp?.averageRamUsage ?? 0}%</div>
                </div>
              </div>
            </Panel>
          )}
          {widgets.alertSummary && (
            <Panel className="p-4 flex items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-[#FCE7F3] dark:bg-[#EC4899]/20 text-[#EC4899] flex items-center justify-center">
                  <Clock className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-semibold">Ringkasan Alert Aktif</div>
                  <div className="text-[#766B83] dark:text-[#9D8FB5]">
                    {al?.unacknowledgedAlerts ?? 0} belum di-acknowledge
                  </div>
                </div>
              </div>
              <div className="flex gap-4 font-mono tabular-nums">
                <div>
                  <div className="text-[10px] text-[#766B83]">Critical</div>
                  <div className="font-bold text-[#DC2626]">{al?.criticalAlerts ?? 0}</div>
                </div>
                <div>
                  <div className="text-[10px] text-[#766B83]">High</div>
                  <div className="font-bold text-orange-600">{al?.highAlerts ?? 0}</div>
                </div>
                <div>
                  <div className="text-[10px] text-[#766B83]">Medium</div>
                  <div className="font-bold text-[#D97706]">{al?.mediumAlerts ?? 0}</div>
                </div>
              </div>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
