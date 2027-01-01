import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowUpRight,
  Bell,
  Clock,
  MessageSquare,
  Package,
  RefreshCw,
  Router,
  SlidersHorizontal,
  Users,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore, type TimeRange } from '../store/authStore';
import {
  formatDateTime,
  formatUptime,
  DEVICE_TYPE_LABELS,
} from '../lib/utils';
import {
  Button,
  EmptyState,
  Panel,
  StatCard,
  StatusText,
  useToast,
} from './ui';
import {
  WidgetCustomizerModal,
  type DashboardWidgetConfigItem,
  type WidgetSize,
} from './WidgetCustomizerModal';
import {
  MikrotikInterfaceTrafficWidget,
  type MikrotikInterfacePreference,
} from './MikrotikInterfaceTrafficWidget';
import {
  HotspotActiveOverviewWidget,
  type HotspotActiveWidgetPreference,
} from './HotspotActiveOverviewWidget';
import { WidgetIconBadge } from './WidgetIconBadge';
import {
  MikrotikCustomerStatusWidget,
  type MikrotikLinkedCustomerData,
} from './billing/MikrotikCustomerStatusWidget';
import {
  KpiDetailModal,
  type HotspotSessionItem,
  type KpiModalType,
} from './KpiDetailModal';
import { LatencyBrandLogo } from './LatencyBrandLogo';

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
  staticIpSummary?: {
    totalUsers: number;
    onlineUsers: number;
    offlineUsers: number;
    lastSyncedAt?: string | null;
    customers: Array<{
      id: number;
      customer_code: string;
      full_name: string;
      status: string;
      connection_status: string;
      ip_address: string;
      mac_address: string;
      last_online_at: string | null;
      router_name: string;
    }>;
  };
  mikrotikCustomersSummary?: MikrotikLinkedCustomerData;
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

interface BillingOverviewResponse {
  customers: {
    total: number;
    active: number;
    unpaid: number;
    isolated: number;
    offline: number;
  };
  integrations?: {
    whatsapp?: {
      status: string;
      provider: string;
      phoneNumber: string;
      displayName: string;
      lastError: string;
    };
  };
}

const DEFAULT_NETWORK_WIDGETS: DashboardWidgetConfigItem[] = [
  { id: 'kpiCustomers', title: 'KPI: Total Pelanggan', group: 'KPI Utama', visible: true, order: 0, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiPppoeActive', title: 'KPI: PPPoE Aktif', group: 'KPI Utama', visible: true, order: 1, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiPppoeOffline', title: 'KPI: PPPoE Offline', group: 'KPI Utama', visible: true, order: 2, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiHotspotActive', title: 'KPI: Hotspot Aktif', group: 'KPI Utama', visible: true, order: 3, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiMikrotikTotal', title: 'KPI: Total MikroTik', group: 'KPI Utama', visible: true, order: 4, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'kpiStaticIpOnline', title: 'KPI: IP Static Online', group: 'KPI Utama', visible: false, order: 5, size: 'sm', allowedSizes: ['sm', 'md'] },
  { id: 'mikrotikCustomerStatus', title: 'Status Pelanggan', group: 'Perangkat & Latensi', visible: true, order: 6, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'staticIpOverview', title: 'Ringkasan Pelanggan IP Static (MikroTik)', group: 'Perangkat & Latensi', visible: true, order: 7, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'hotspotActiveOverview', title: 'User Hotspot Aktif (MikroTik)', group: 'Perangkat & Latensi', visible: true, order: 8, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'mikrotikInterfaceTraffic', title: 'Monitor Trafik Interface MikroTik (ether1–ether10)', group: 'Grafik Jaringan', visible: true, order: 9, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'networkHealthOverview', title: 'Status Perangkat Jaringan', group: 'Perangkat & Latensi', visible: true, order: 10, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'externalLatency', title: 'Latensi DNS & Platform Populer', group: 'Perangkat & Latensi', visible: true, order: 11, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'serverPerformance', title: 'Performa Server Linux', group: 'Ringkasan Sistem', visible: true, order: 12, size: 'md', allowedSizes: ['md', 'full'] },
  { id: 'alertSummary', title: 'Status Koneksi WhatsApp Gateway', group: 'Ringkasan Sistem', visible: true, order: 13, size: 'md', allowedSizes: ['md', 'full'] },
  { id: 'quickAccess', title: 'Akses Cepat Operasional', group: 'Panel Operasional', visible: false, order: 14, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
];

const TIME_RANGES: Array<{ value: TimeRange; label: string }> = [
  { value: '15m', label: '15m' },
  { value: '1h', label: '1h' },
  { value: '6h', label: '6h' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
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

function getGridSpanClass(size: WidgetSize): string {
  switch (size) {
    case 'sm':
      return 'col-span-12 sm:col-span-6 xl:col-span-3';
    case 'md':
      return 'col-span-12 xl:col-span-6';
    case 'lg':
      return 'col-span-12 xl:col-span-8';
    case 'full':
    default:
      return 'col-span-12';
  }
}

export function DashboardView() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const user = useAppStore((s) => s.user);
  const wsConnected = useAppStore((s) => s.wsConnected);
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);
  const openDeviceDetail = useAppStore((s) => s.openDeviceDetail);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const theme = useAppStore((s) => s.theme);

  const [showCustomize, setShowCustomize] = useState(false);
  const [staticFilter, setStaticFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [activeKpiModal, setActiveKpiModal] = useState<KpiModalType | null>(null);

  const canReadBilling =
    user?.roles.includes('super_admin') || user?.permissions.includes('billing:read');
  const canReadHotspot =
    user?.roles.includes('super_admin') || user?.permissions.includes('hotspot:read');

  const { data: widgetData } = useQuery({
    queryKey: ['dashboard-widgets', 'network_overview'],
    queryFn: () =>
      apiFetch<{
        dashboardKey: string;
        widgets: DashboardWidgetConfigItem[];
        preferences?: Record<string, Record<string, unknown>>;
      }>('/api/dashboard/widgets/network_overview'),
  });

  const saveWidgetPreferenceMutation = useMutation({
    mutationFn: (payload: { widgetId: string; settings: MikrotikInterfacePreference }) =>
      apiFetch<{
        dashboardKey: string;
        widgets: DashboardWidgetConfigItem[];
        preferences?: Record<string, Record<string, unknown>>;
      }>('/api/dashboard/widgets/network_overview/preferences', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(['dashboard-widgets', 'network_overview'], res);
    },
  });

  const saveWidgetsMutation = useMutation({
    mutationFn: (nextWidgets: DashboardWidgetConfigItem[]) =>
      apiFetch<{
        dashboardKey: string;
        widgets: DashboardWidgetConfigItem[];
        preferences?: Record<string, Record<string, unknown>>;
      }>('/api/dashboard/widgets/network_overview', {
        method: 'PUT',
        body: JSON.stringify({ widgets: nextWidgets }),
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(['dashboard-widgets', 'network_overview'], res);
      setShowCustomize(false);
      toast({ title: 'Tata letak widget Network Overview disimpan', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan pengaturan widget',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const resetWidgetsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        dashboardKey: string;
        widgets: DashboardWidgetConfigItem[];
        preferences?: Record<string, Record<string, unknown>>;
      }>('/api/dashboard/widgets/network_overview/reset', { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (res) => {
      queryClient.setQueryData(['dashboard-widgets', 'network_overview'], res);
      setShowCustomize(false);
      toast({ title: 'Widget Network Overview dikembalikan ke default', variant: 'info' });
    },
    onError: (err) => {
      toast({
        title: 'Gagal mereset widget',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const widgetList = useMemo(() => {
    const src = widgetData?.widgets && widgetData.widgets.length > 0 ? widgetData.widgets : DEFAULT_NETWORK_WIDGETS;
    return [...src].sort((a, b) => a.order - b.order);
  }, [widgetData?.widgets]);

  const visibleWidgets = useMemo(() => widgetList.filter((w) => w.visible), [widgetList]);
  const isWidgetVisible = (id: string) => widgetList.some((w) => w.id === id && w.visible);

  const {
    data,
    isLoading,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['overview', timeRange],
    queryFn: () => apiFetch<OverviewResponse>(`/api/monitoring/overview?range=${timeRange}`),
    refetchInterval: 10000,
  });

  const { data: billingSummary } = useQuery({
    queryKey: ['dashboard-billing-summary'],
    queryFn: async () => {
      try {
        return await apiFetch<BillingOverviewResponse>('/api/billing/dashboard');
      } catch {
        return null;
      }
    },
    enabled: Boolean(canReadBilling),
    refetchInterval: 15000,
  });

  const externalLatencyEnabled = isWidgetVisible('externalLatency');
  const kpiHotspotEnabled = isWidgetVisible('kpiHotspotActive');

  const { data: hotspotRouters = [] } = useQuery({
    queryKey: ['billing', 'routers'],
    queryFn: () =>
      apiFetch<Array<{ id: number; name: string; is_default: number | boolean }>>('/api/billing/routers'),
    enabled: Boolean(canReadHotspot && kpiHotspotEnabled),
  });

  const kpiHotspotRouterId = useMemo(() => {
    if (hotspotRouters.length === 0) return 0;
    const savedId = (widgetData?.preferences?.hotspotActiveOverview as HotspotActiveWidgetPreference | undefined)
      ?.routerId;
    if (savedId && hotspotRouters.some((r) => r.id === savedId)) return savedId;
    const def = hotspotRouters.find((r) => r.is_default) || hotspotRouters[0];
    return def.id;
  }, [hotspotRouters, widgetData?.preferences?.hotspotActiveOverview]);

  const { data: hotspotActiveData } = useQuery({
    queryKey: ['overview-hotspot-active', kpiHotspotRouterId],
    queryFn: () =>
      apiFetch<{
        routerId: number;
        routerName: string;
        sessions: HotspotSessionItem[];
      }>(`/api/billing/hotspot/active?routerId=${kpiHotspotRouterId}`),
    enabled: Boolean(canReadHotspot && kpiHotspotEnabled && kpiHotspotRouterId),
    refetchInterval: 10000,
    retry: 1,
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
    enabled: externalLatencyEnabled,
    refetchInterval: 15000,
  });

  const ds = data?.deviceSummary;
  const sp = data?.serverPerformance;
  const al = data?.alertSummary;
  const pp = data?.pppoeSummary;
  const sip = data?.staticIpSummary;
  const custSummary = billingSummary?.customers;

  const syncStaticIpMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        ok: boolean;
        checkedCount: number;
        staticOnline: number;
        staticOffline: number;
        errors: string[];
      }>('/api/monitoring/static-ip/sync', { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (res) => {
      toast({
        title: 'Status IP Static diperbarui dari MikroTik',
        description: `${res.staticOnline} online · ${res.staticOffline} offline (${res.checkedCount} dicek)${
          res.errors.length > 0 ? ` · ${res.errors[0]}` : ''
        }`,
        variant: res.errors.length > 0 ? 'warning' : 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyinkronkan IP Static',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const filteredStaticCustomers = useMemo(() => {
    const list = sip?.customers || [];
    if (staticFilter === 'online') return list.filter((c) => c.connection_status === 'online');
    if (staticFilter === 'offline') return list.filter((c) => c.connection_status !== 'online');
    return list;
  }, [sip?.customers, staticFilter]);

  const sortedDevices = useMemo(() => {
    const list = [...(data?.devices || [])];
    return list.sort((a, b) => {
      const pa = STATUS_SORT_PRIORITY[a.status] ?? 2;
      const pb = STATUS_SORT_PRIORITY[b.status] ?? 2;
      if (pa !== pb) return pa - pb;
      return a.device_name.localeCompare(b.device_name);
    });
  }, [data?.devices]);

  const latencyTargets = latencyData?.targets || [];
  const latencyOnlineCount = latencyTargets.filter((t) => t.status === 'UP').length;
  const latencyMeasured = latencyTargets.filter((t) => t.latency_ms !== null);
  const latencyAvgMs =
    latencyMeasured.length > 0
      ? latencyMeasured.reduce((acc, t) => acc + Number(t.latency_ms || 0), 0) / latencyMeasured.length
      : null;

  const handleRefresh = () => {
    void refetch();
    if (externalLatencyEnabled) void refetchLatency();
  };

  const faultCount = (ds?.offlineDevices ?? 0) + (ds?.warningDevices ?? 0);

  const renderWidget = (w: DashboardWidgetConfigItem) => {
    switch (w.id) {
      case 'kpiCustomers':
        return (
          <StatCard
            title="Total Pelanggan"
            value={custSummary ? custSummary.total : (pp?.totalUsers ?? 0)}
            subtitle={
              custSummary
                ? `${custSummary.active} aktif · ${custSummary.isolated} isolir`
                : 'Data billing / PPPoE'
            }
            icon={<WidgetIconBadge variant="users" size="md" />}
            rawIcon
            tone="purple"
            onClick={() => setActiveNav('billing-customers')}
          />
        );
      case 'kpiPppoeActive':
        return (
          <StatCard
            title="PPPoE Aktif"
            value={pp?.activeUsers ?? 0}
            subtitle={`Dari ${pp?.totalUsers ?? 0} total secret`}
            icon={<WidgetIconBadge variant="pppoe-active" size="md" />}
            rawIcon
            tone="success"
            onClick={() => setActiveKpiModal('pppoe-active')}
          />
        );
      case 'kpiPppoeOffline':
        return (
          <StatCard
            title="PPPoE Offline"
            value={pp?.inactiveUsers ?? 0}
            subtitle="Sesi tidak aktif / terputus"
            icon={<WidgetIconBadge variant="pppoe-offline" size="md" />}
            rawIcon
            tone={(pp?.inactiveUsers ?? 0) > 0 ? 'warning' : 'neutral'}
            onClick={() => setActiveKpiModal('pppoe-offline')}
          />
        );
      case 'kpiHotspotActive':
        return (
          <StatCard
            title="Hotspot Aktif"
            value={hotspotActiveData?.sessions?.length ?? 0}
            subtitle={
              hotspotActiveData?.routerName
                ? `Router: ${hotspotActiveData.routerName}`
                : 'Sesi user Hotspot online'
            }
            icon={<WidgetIconBadge variant="hotspot" size="md" />}
            rawIcon
            tone={(hotspotActiveData?.sessions?.length ?? 0) > 0 ? 'info' : 'neutral'}
            onClick={() => setActiveKpiModal('hotspot-active')}
          />
        );
      case 'kpiMikrotikTotal':
        return (
          <StatCard
            title="Total MikroTik"
            value={pp?.totalMikrotikDevices ?? 0}
            subtitle="Router & Switch terpantau"
            icon={<WidgetIconBadge variant="mikrotik-total" size="md" />}
            rawIcon
            tone="pink"
            onClick={() => setActiveNav('devices')}
          />
        );
      case 'kpiStaticIpOnline':
        return (
          <StatCard
            title="IP Static Online"
            value={sip?.onlineUsers ?? 0}
            subtitle={`Offline: ${sip?.offlineUsers ?? 0} · Total ${sip?.totalUsers ?? 0} IP Static`}
            icon={<WidgetIconBadge variant="ip-static" size="md" />}
            rawIcon
            tone={(sip?.onlineUsers ?? 0) > 0 ? 'success' : 'neutral'}
            onClick={() => setActiveKpiModal('static-ip')}
          />
        );
      case 'mikrotikCustomerStatus':
        return (
          <MikrotikCustomerStatusWidget
            data={data?.mikrotikCustomersSummary}
            loading={isLoading}
          />
        );
      case 'staticIpOverview': {
        const totalStatic = sip?.totalUsers ?? 0;
        const onlineStatic = sip?.onlineUsers ?? 0;
        const offlineStatic = sip?.offlineUsers ?? 0;
        return (
          <Panel className="overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="text-sm font-semibold">Pelanggan IP Static (MikroTik)</h3>
                  <span className="font-mono tabular-nums text-xs text-[#16A34A] dark:text-emerald-400 font-semibold">
                    {onlineStatic} Online
                  </span>
                  <span aria-hidden="true" className="text-[#766B83]">·</span>
                  <span className="font-mono tabular-nums text-xs text-[#766B83] dark:text-[#9D8FB5]">
                    {offlineStatic} Offline · Total {totalStatic}
                  </span>
                </div>
                <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>Status koneksi pelanggan IP Static berdasarkan ARP, DHCP lease, dan ping router MikroTik</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#7E22CE] dark:text-[#C084FC]">
                    <Clock className="h-3 w-3" />
                    Auto-sinkron aktif
                    {sip?.lastSyncedAt
                      ? ` (${new Date(sip.lastSyncedAt).toLocaleTimeString('id-ID', { hour12: false })})`
                      : ''}
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {totalStatic > 0 && (
                  <div className="flex items-center gap-1 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] p-1">
                    {(
                      [
                        { id: 'all', label: `Semua (${totalStatic})` },
                        { id: 'online', label: `Online (${onlineStatic})` },
                        { id: 'offline', label: `Offline (${offlineStatic})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setStaticFilter(tab.id)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-lg transition-all cursor-pointer ${
                          staticFilter === tab.id
                            ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/25 text-[#7E22CE] dark:text-[#E9D5FF]'
                            : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => syncStaticIpMutation.mutate()}
                  disabled={syncStaticIpMutation.isPending || totalStatic === 0}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncStaticIpMutation.isPending ? 'animate-spin' : ''}`} />
                  {syncStaticIpMutation.isPending ? 'Menyinkronkan...' : 'Sinkron MikroTik'}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-customers')}>
                  Data Pelanggan
                </Button>
              </div>
            </div>

            {isLoading ? (
              <div className="p-6 text-center text-xs text-[#766B83]">Memuat data pelanggan IP Static...</div>
            ) : totalStatic === 0 ? (
              <div className="p-6 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                Belum ada pelanggan dengan tipe layanan <span className="font-semibold">IP Static</span>.
              </div>
            ) : filteredStaticCustomers.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                Tidak ada pelanggan IP Static dengan filter ini.
              </div>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto max-h-[320px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10">
                      <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5]">
                        <th className="py-2.5 px-4 font-semibold">Pelanggan</th>
                        <th className="py-2.5 px-3 font-semibold">IP Static</th>
                        <th className="py-2.5 px-3 font-semibold">Router</th>
                        <th className="py-2.5 px-3 font-semibold">Status Koneksi</th>
                        <th className="py-2.5 px-3 font-semibold">Layanan</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Terakhir Online</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                      {filteredStaticCustomers.map((c) => {
                        const connKey =
                          c.connection_status === 'online'
                            ? 'ONLINE'
                            : c.connection_status === 'offline'
                              ? 'OFFLINE'
                              : 'UNKNOWN';
                        const statusLabel =
                          c.status === 'isolated'
                            ? 'Isolir'
                            : c.status === 'active'
                              ? 'Aktif'
                              : c.status;
                        return (
                          <tr
                            key={c.id}
                            className="transition-colors hover:bg-[#FAF7FD] dark:hover:bg-[#201733]"
                          >
                            <td className="py-2.5 px-4">
                              <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA]">{c.full_name}</div>
                              <div className="font-mono text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                                {c.customer_code}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums">
                              <div>{c.ip_address || '-'}</div>
                              {c.mac_address && (
                                <div className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">{c.mac_address}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-[#766B83] dark:text-[#9D8FB5]">
                              {c.router_name || 'Router Default'}
                            </td>
                            <td className="py-2.5 px-3">
                              <StatusText status={connKey} />
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={
                                  c.status === 'isolated'
                                    ? 'text-[#DC2626] dark:text-rose-400 font-medium'
                                    : c.status === 'active'
                                      ? 'text-[#16A34A] dark:text-emerald-400 font-medium'
                                      : 'text-[#766B83] dark:text-[#9D8FB5]'
                                }
                              >
                                {statusLabel}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono text-[#766B83] dark:text-[#9D8FB5] whitespace-nowrap">
                              {c.last_online_at ? formatDateTime(c.last_online_at) : '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-[#F0EBF5] dark:divide-[#241B38] max-h-[360px] overflow-y-auto">
                  {filteredStaticCustomers.map((c) => {
                    const connKey =
                      c.connection_status === 'online'
                        ? 'ONLINE'
                        : c.connection_status === 'offline'
                          ? 'OFFLINE'
                          : 'UNKNOWN';
                    return (
                      <div key={c.id} className="p-3.5 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{c.full_name}</div>
                            <div className="font-mono text-[11px] text-[#766B83]">
                              {c.ip_address || '-'} · {c.customer_code}
                            </div>
                          </div>
                          <StatusText status={connKey} />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                          <span>{c.router_name || 'Router Default'}</span>
                          <span className="font-mono">{c.last_online_at ? formatDateTime(c.last_online_at) : '-'}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </Panel>
        );
      }
      case 'hotspotActiveOverview':
        return (
          <HotspotActiveOverviewWidget
            savedPreference={
              (widgetData?.preferences?.hotspotActiveOverview as
                | HotspotActiveWidgetPreference
                | undefined) || undefined
            }
            onSavePreference={(settings) =>
              saveWidgetPreferenceMutation.mutate({
                widgetId: 'hotspotActiveOverview',
                settings: settings as Record<string, unknown>,
              })
            }
          />
        );
      case 'mikrotikInterfaceTraffic':
        return (
          <MikrotikInterfaceTrafficWidget
            theme={theme}
            savedPreference={
              (widgetData?.preferences?.mikrotikInterfaceTraffic as
                | MikrotikInterfacePreference
                | undefined) || undefined
            }
            onSavePreference={(settings) =>
              saveWidgetPreferenceMutation.mutate({
                widgetId: 'mikrotikInterfaceTraffic',
                settings,
              })
            }
          />
        );
      case 'quickAccess':
        return (
          <Panel className="p-5 space-y-3.5 h-full">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Akses Cepat Operasional</h3>
              <span className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">Pintasan</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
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
        );
      case 'networkHealthOverview':
        return (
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
        );
      case 'externalLatency': {
        const isPairedLatency = w.size !== 'full';
        return (
          <Panel className={`p-5 flex flex-col gap-3.5 ${isPairedLatency ? 'h-full' : ''}`}>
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
              <div
                className={`grid gap-2.5 ${
                  isPairedLatency
                    ? 'grid-cols-2 flex-1 content-stretch'
                    : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
                }`}
              >
                {latencyTargets.map((t) => {
                  const isOnline = t.status === 'ONLINE' || t.status === 'UP';
                  const isDown = t.status === 'OFFLINE' || t.status === 'DOWN';
                  const dotColor = isOnline
                    ? 'bg-[#10B981]'
                    : isDown
                      ? 'bg-[#F43F5E]'
                      : 'bg-amber-400';
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveNav('latency')}
                      title={`${t.name} (${t.host}) · ${t.status}`}
                      className="text-left rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] px-3 py-2.5 flex items-center gap-3 cursor-pointer hover:border-[#9333EA]/50 hover:bg-white dark:hover:bg-[#201733] transition-all"
                    >
                      <LatencyBrandLogo name={t.name} host={t.host} category={t.category} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`h-2 w-2 rounded-full shrink-0 ${dotColor}`} />
                          <span className="text-xs font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                            {t.name}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-baseline justify-between gap-2">
                          <span className="font-mono tabular-nums text-sm font-bold text-[#241B32] dark:text-white shrink-0">
                            {t.latency_ms !== null ? `${t.latency_ms.toFixed(1)} ms` : 'N/A'}
                          </span>
                          <span className="font-mono text-[10px] text-[#766B83] dark:text-[#9D8FB5] truncate hidden sm:inline">
                            {t.host}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>
        );
      }
      case 'serverPerformance':
        return (
          <Panel className="p-4 flex items-center justify-between gap-4 text-xs h-full">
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
        );
      case 'alertSummary': {
        const wa = billingSummary?.integrations?.whatsapp;
        const rawStatus = String(wa?.status || 'disconnected').toLowerCase();
        const isConnected = rawStatus === 'connected' || rawStatus === 'open' || rawStatus === 'ready';
        const isPending = rawStatus === 'connecting' || rawStatus === 'qr_ready' || rawStatus === 'qr' || rawStatus === 'pairing';
        const statusLabel = !canReadBilling
          ? 'Akses Terbatas'
          : !wa
            ? 'Memuat...'
            : isConnected
              ? 'Terhubung'
              : rawStatus === 'qr_ready' || rawStatus === 'qr'
                ? 'Menunggu Scan QR'
                : isPending
                  ? 'Menghubungkan...'
                  : 'Terputus';
        const statusTextClass = !canReadBilling || !wa
          ? 'text-[#766B83] dark:text-[#9D8FB5]'
          : isConnected
            ? 'text-emerald-600 dark:text-emerald-400'
            : isPending
              ? 'text-amber-600 dark:text-amber-400'
              : 'text-rose-600 dark:text-rose-400';
        const dotClass = !canReadBilling || !wa
          ? 'bg-slate-400'
          : isConnected
            ? 'bg-emerald-500'
            : isPending
              ? 'bg-amber-500 animate-pulse'
              : 'bg-rose-500';
        const providerLabel = wa?.provider === 'cloud_api' ? 'WhatsApp Business API' : 'Baileys Web';
        const detailLine = !canReadBilling
          ? 'Hubungi admin untuk akses status gateway'
          : !wa
            ? 'Memeriksa sesi gateway WhatsApp...'
            : isConnected
              ? `${providerLabel}${wa.phoneNumber ? ` · ${wa.phoneNumber}` : ''}${wa.displayName ? ` (${wa.displayName})` : ''}`
              : wa.lastError
                ? wa.lastError
                : `${providerLabel} · Belum terhubung ke perangkat`;

        return (
          <Panel className="p-4 flex items-center justify-between gap-4 text-xs h-full">
            <div className="flex items-center gap-3 min-w-0">
              <WidgetIconBadge variant="whatsapp" size="md" />
              <div className="min-w-0">
                <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                  Status Koneksi WhatsApp Gateway
                </div>
                <div className="text-[#766B83] dark:text-[#9D8FB5] truncate mt-0.5" title={detailLine}>
                  {detailLine}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span className={`inline-flex items-center gap-1.5 font-semibold whitespace-nowrap ${statusTextClass}`}>
                <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                {statusLabel}
              </span>
              {canReadBilling && (
                <button
                  type="button"
                  onClick={() => setActiveNav('billing-set-whatsapp')}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#1E1730] hover:bg-[#F3E8FF] dark:hover:bg-[#9333EA]/20 text-[11px] font-medium text-[#241B32] dark:text-[#F4EFFA] cursor-pointer whitespace-nowrap"
                >
                  Kelola WA
                </button>
              )}
            </div>
          </Panel>
        );
      }
      default:
        return null;
    }
  };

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
            Pantau kesehatan jaringan ISP, pelanggan PPPoE &amp; IP Static, perangkat MikroTik, trafik download/upload, dan widget dashboard yang dapat diatur sesuai kebutuhan.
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
            onClick={() => setShowCustomize(true)}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Atur Widget ({visibleWidgets.length}/{widgetList.length})</span>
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

      {/* Dynamic Widget Grid */}
      {visibleWidgets.length === 0 ? (
        <Panel className="p-8">
          <EmptyState
            title="Semua widget sedang disembunyikan"
            description="Klik tombol Atur Widget untuk menampilkan kembali kartu KPI, grafik traffic, atau panel operasional."
            action={
              <Button size="sm" onClick={() => setShowCustomize(true)}>
                <SlidersHorizontal className="h-4 w-4" />
                Atur Widget
              </Button>
            }
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-12 gap-4 items-stretch">
          {(() => {
            const pairedKpiIds = new Set([
              'kpiPppoeActive',
              'kpiPppoeOffline',
              'kpiStaticIpOnline',
              'kpiHotspotActive',
            ]);
            const trafficWidget = visibleWidgets.find((w) => w.id === 'mikrotikInterfaceTraffic');
            const latencyWidget = visibleWidgets.find((w) => w.id === 'externalLatency');
            const stackedKpiWidgets = visibleWidgets.filter((w) => pairedKpiIds.has(w.id));
            const shouldPairColumns =
              Boolean(trafficWidget && latencyWidget && stackedKpiWidgets.length > 0) &&
              trafficWidget!.size !== 'full' &&
              latencyWidget!.size !== 'full';

            if (!shouldPairColumns || !trafficWidget || !latencyWidget) {
              return visibleWidgets.map((w) => {
                const content = renderWidget(w);
                if (!content) return null;
                return (
                  <div key={w.id} className={getGridSpanClass(w.size)}>
                    {content}
                  </div>
                );
              });
            }

            const trafficIdx = visibleWidgets.indexOf(trafficWidget);
            const latencyIdx = visibleWidgets.indexOf(latencyWidget);
            const trafficFirst = trafficIdx < latencyIdx;
            const anchorId = trafficFirst ? trafficWidget.id : latencyWidget.id;
            const skipIds = new Set<string>([
              trafficFirst ? latencyWidget.id : trafficWidget.id,
              ...stackedKpiWidgets.map((w) => w.id),
            ]);

            const trafficSpan =
              trafficWidget.size === 'lg' ? 'col-span-12 xl:col-span-7' : 'col-span-12 xl:col-span-6';
            const latencySpan =
              trafficWidget.size === 'lg' ? 'col-span-12 xl:col-span-5' : 'col-span-12 xl:col-span-6';

            return visibleWidgets.map((w) => {
              if (skipIds.has(w.id)) return null;
              if (w.id === anchorId) {
                const trafficNode = (
                  <div key={trafficWidget.id} className={`${trafficSpan} h-full`}>
                    {renderWidget(trafficWidget)}
                  </div>
                );
                const latencyWithKpisNode = (
                  <div key={latencyWidget.id} className={`${latencySpan} flex flex-col gap-4 h-full`}>
                    <div className="flex-1 min-h-0">{renderWidget(latencyWidget)}</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 shrink-0">
                      {stackedKpiWidgets.map((kpi) => {
                        const kpiContent = renderWidget(kpi);
                        if (!kpiContent) return null;
                        return <div key={kpi.id}>{kpiContent}</div>;
                      })}
                    </div>
                  </div>
                );
                return (
                  <div key="traffic-latency-paired-row" className="col-span-12 grid grid-cols-12 gap-4 items-stretch">
                    {trafficFirst ? (
                      <>
                        {trafficNode}
                        {latencyWithKpisNode}
                      </>
                    ) : (
                      <>
                        {latencyWithKpisNode}
                        {trafficNode}
                      </>
                    )}
                  </div>
                );
              }
              const content = renderWidget(w);
              if (!content) return null;
              return (
                <div key={w.id} className={getGridSpanClass(w.size)}>
                  {content}
                </div>
              );
            });
          })()}
        </div>
      )}

      <WidgetCustomizerModal
        open={showCustomize}
        onClose={() => setShowCustomize(false)}
        title="Atur Widget Network Overview"
        subtitle="Tampilkan, sembunyikan, ubah ukuran, dan urutkan seluruh kartu & grafik Network Overview"
        widgets={widgetList}
        saving={saveWidgetsMutation.isPending}
        resetting={resetWidgetsMutation.isPending}
        onSave={(next) => saveWidgetsMutation.mutate(next)}
        onReset={() => resetWidgetsMutation.mutate()}
      />

      <KpiDetailModal
        type={activeKpiModal}
        onClose={() => setActiveKpiModal(null)}
        staticIpCustomers={sip?.customers || []}
        hotspotSessions={hotspotActiveData?.sessions || []}
        hotspotRouterName={hotspotActiveData?.routerName || ''}
      />
    </div>
  );
}
