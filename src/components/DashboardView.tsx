import React, { useState } from 'react';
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
} from 'recharts';
import { RefreshCw, ArrowUpRight, SlidersHorizontal } from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  useAppStore,
  type TimeRange,
  type DashboardWidgetKey,
} from '../store/authStore';
import { formatBps, formatTimeShort, DEVICE_TYPE_LABELS } from '../lib/utils';
import { Button, Panel, StatusText, EmptyState } from './ui';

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

const TIME_RANGES: Array<{ value: TimeRange; label: string }> = [
  { value: '15m', label: 'Last 15 Minutes' },
  { value: '1h', label: 'Last 1 Hour' },
  { value: '6h', label: 'Last 6 Hours' },
  { value: '24h', label: 'Last 24 Hours' },
  { value: '7d', label: 'Last 7 Days' },
  { value: '30d', label: 'Last 30 Days' },
];

const WIDGET_GROUPS: Array<{
  title: string;
  items: Array<{ key: DashboardWidgetKey; label: string }>;
}> = [
  {
    title: 'Latency & Summary Cards',
    items: [
      { key: 'externalLatency', label: 'Network Latency (DNS & Social Media)' },
      { key: 'deviceSummary', label: 'Device Summary' },
      { key: 'networkPerformance', label: 'Network Performance' },
      { key: 'serverPerformance', label: 'Server Performance' },
      { key: 'alertSummary', label: 'Alert Summary' },
      { key: 'pppoeSummary', label: 'MikroTik PPPoE Users' },
    ],
  },
  {
    title: 'Network & Latency Charts',
    items: [
      { key: 'networkLatencyChart', label: 'Network Latency (RTT) Chart' },
      { key: 'packetLoss', label: 'Packet Loss Rate Chart' },
      { key: 'bandwidthTraffic', label: 'Aggregate Bandwidth Traffic' },
      { key: 'uploadDownload', label: 'Upload vs Download Throughput' },
    ],
  },
  {
    title: 'System & Health Overview',
    items: [
      { key: 'cpuUtilization', label: 'Fleet CPU Utilization' },
      { key: 'ramUtilization', label: 'Fleet Memory Utilization' },
      { key: 'deviceAvailability', label: 'Device Availability Timeline' },
      { key: 'networkHealthOverview', label: 'Network Health Overview Table' },
    ],
  },
];

const CATEGORY_SHORT: Record<string, string> = {
  dns: 'DNS',
  social_media: 'Social',
  custom: 'Custom',
};

export function DashboardView() {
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

  const anyOverviewWidgetVisible =
    widgets.deviceSummary ||
    widgets.networkPerformance ||
    widgets.serverPerformance ||
    widgets.alertSummary ||
    widgets.pppoeSummary ||
    widgets.bandwidthTraffic ||
    widgets.uploadDownload ||
    widgets.networkLatencyChart ||
    widgets.packetLoss ||
    widgets.cpuUtilization ||
    widgets.ramUtilization ||
    widgets.deviceAvailability ||
    widgets.networkHealthOverview;

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['overview', timeRange],
    queryFn: () => apiFetch<OverviewResponse>(`/api/monitoring/overview?range=${timeRange}`),
    enabled: anyOverviewWidgetVisible,
    refetchInterval: 15000,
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

  const gridColor = theme === 'dark' ? '#1E293B' : '#E2E8F0';
  const axisColor = theme === 'dark' ? '#64748B' : '#64748B';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
    border: `1px solid ${theme === 'dark' ? '#1E293B' : '#CBD5E1'}`,
    borderRadius: '6px',
    fontSize: '12px',
    color: theme === 'dark' ? '#F8FAFC' : '#0F172A',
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

  const allKeys = Object.keys(widgets) as DashboardWidgetKey[];
  const enabledCount = allKeys.filter((k) => widgets[k]).length;

  const summaryVisibleCount = [
    widgets.deviceSummary,
    widgets.networkPerformance,
    widgets.serverPerformance,
    widgets.alertSummary,
    widgets.pppoeSummary,
  ].filter(Boolean).length;

  const summaryGridClass =
    summaryVisibleCount === 1
      ? 'grid-cols-1'
      : summaryVisibleCount === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : summaryVisibleCount === 3
          ? 'grid-cols-1 md:grid-cols-3'
          : summaryVisibleCount === 4
            ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4'
            : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-5';

  const chartsVisibleCount = [
    widgets.networkLatencyChart,
    widgets.packetLoss,
    widgets.bandwidthTraffic,
    widgets.uploadDownload,
    widgets.cpuUtilization,
    widgets.ramUtilization,
    widgets.deviceAvailability,
    widgets.networkHealthOverview,
  ].filter(Boolean).length;

  const chartsGridClass = chartsVisibleCount === 1 ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2';

  const latencyTargets = latencyData?.targets || [];
  const latencyOnlineCount = latencyTargets.filter((t) => t.status === 'UP').length;
  const latencyMeasured = latencyTargets.filter((t) => t.latency_ms !== null);
  const latencyAvgMs =
    latencyMeasured.length > 0
      ? latencyMeasured.reduce((acc, t) => acc + Number(t.latency_ms || 0), 0) / latencyMeasured.length
      : null;

  const handleRefresh = () => {
    if (anyOverviewWidgetVisible) void refetch();
    if (widgets.externalLatency) void refetchLatency();
  };

  return (
    <div className="space-y-6">
      {/* Toolbar: Time Range, Feature Visibility & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            NOC Operations Overview
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live infrastructure telemetry aggregated from active ICMP, RouterOS, SNMP, and Linux collectors
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] p-1">
            {TIME_RANGES.map((r) => (
              <button
                key={r.value}
                onClick={() => setTimeRange(r.value)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  timeRange === r.value
                    ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {r.value}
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
            <span>
              Dashboard Features ({enabledCount}/{allKeys.length})
            </span>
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
        <Panel className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Select Displayed Dashboard Features
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Show or hide telemetry cards, latency monitors, and analytics charts on this dashboard
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setAllWidgets(true)}>
                Show All
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setAllWidgets(false)}>
                Hide All
              </Button>
              <Button variant="secondary" size="sm" onClick={resetWidgets}>
                Reset Default
              </Button>
              <Button variant="primary" size="sm" onClick={() => setShowCustomize(false)}>
                Done
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {WIDGET_GROUPS.map((group) => (
              <div key={group.title} className="space-y-2.5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {group.title}
                </div>
                <div className="space-y-2">
                  {group.items.map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center gap-2.5 text-sm text-slate-800 dark:text-slate-200 cursor-pointer select-none hover:text-slate-950 dark:hover:text-white"
                    >
                      <input
                        type="checkbox"
                        checked={widgets[item.key]}
                        onChange={() => toggleWidget(item.key)}
                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 accent-blue-600 cursor-pointer shrink-0"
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

      {/* Empty state if user hides all widgets */}
      {enabledCount === 0 && (
        <Panel>
          <EmptyState
            title="All dashboard features are hidden"
            description="Select one or more features from Dashboard Features above to display live telemetry on this page."
            action={
              <Button onClick={() => setAllWidgets(true)}>Show All Dashboard Features</Button>
            }
          />
        </Panel>
      )}

      {/* TOP SECTION: Network Latency — External DNS & Social Media */}
      {widgets.externalLatency && (
        <Panel className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Network Latency — DNS &amp; Social Media
              </h3>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>Real-time RTT probes to DNS resolvers, social media, and custom endpoints</span>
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
              Manage Targets
            </Button>
          </div>

          {isLoadingLatency ? (
            <div className="py-6 text-center text-xs text-slate-500">Probing latency targets...</div>
          ) : latencyTargets.length === 0 ? (
            <EmptyState
              title="No latency targets configured"
              description="Add DNS resolvers, social media domains, or custom IP addresses to monitor latency."
              action={
                <Button size="sm" onClick={() => setActiveNav('latency')}>
                  Add Latency Target
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px bg-slate-200 dark:bg-slate-800 rounded-md overflow-hidden border border-slate-200 dark:border-slate-800">
              {latencyTargets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveNav('latency')}
                  className="text-left bg-white dark:bg-[#11192B] px-3 py-2.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {t.name}
                    </span>
                    <StatusText status={t.status} />
                  </div>
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {t.host} · {CATEGORY_SHORT[t.category] || 'Target'}
                    </span>
                    <span className="font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                      {t.latency_ms !== null ? `${t.latency_ms.toFixed(1)} ms` : 'N/A'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </Panel>
      )}

      {/* Summary Modules */}
      {summaryVisibleCount > 0 && (
        <div className={`grid ${summaryGridClass} gap-4`}>
          {/* Device Summary */}
          {widgets.deviceSummary && (
            <Panel className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Device Summary
                </span>
                <span className="font-mono tabular-nums text-xs text-slate-400">
                  {ds?.totalDevices ?? 0} total
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Online</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-emerald-600 dark:text-emerald-400">
                    {ds?.onlineDevices ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Warning</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-amber-600 dark:text-amber-400">
                    {ds?.warningDevices ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Offline</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-red-600 dark:text-red-400">
                    {ds?.offlineDevices ?? 0}
                  </div>
                </div>
              </div>
            </Panel>
          )}

          {/* Network Performance */}
          {widgets.networkPerformance && (
            <Panel className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Network Performance
                </span>
                <span className="font-mono tabular-nums text-xs text-emerald-600 dark:text-emerald-400">
                  {np?.networkAvailability ?? 100}% avail
                </span>
              </div>
              <div className="grid grid-cols-2 gap-y-2 gap-x-3 pt-1">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Download</div>
                  <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {formatBps(np?.totalDownloadBps)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Upload</div>
                  <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {formatBps(np?.totalUploadBps)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Avg Latency</div>
                  <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {np?.averageLatencyMs ?? 0} ms
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Packet Loss</div>
                  <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {np?.averagePacketLoss ?? 0}%
                  </div>
                </div>
              </div>
            </Panel>
          )}

          {/* Server Performance */}
          {widgets.serverPerformance && (
            <Panel className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Server Performance
                </span>
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {sp?.serverHealth ?? 'Checking'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Avg CPU</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
                    {sp?.averageCpuUsage ?? 0}%
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Avg RAM</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
                    {sp?.averageRamUsage ?? 0}%
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Linux</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
                    {sp?.totalLinuxServers ?? 0}
                  </div>
                </div>
              </div>
            </Panel>
          )}

          {/* Alert Summary */}
          {widgets.alertSummary && (
            <Panel className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Alert Summary
                </span>
                <span className="font-mono tabular-nums text-xs text-slate-400">
                  {al?.unacknowledgedAlerts ?? 0} unacked
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Critical</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-red-600 dark:text-red-400">
                    {al?.criticalAlerts ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">High</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-orange-600 dark:text-orange-400">
                    {al?.highAlerts ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Medium</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-amber-600 dark:text-amber-400">
                    {al?.mediumAlerts ?? 0}
                  </div>
                </div>
              </div>
            </Panel>
          )}

          {/* MikroTik PPPoE Summary */}
          {widgets.pppoeSummary && (
            <Panel className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  MikroTik PPPoE
                </span>
                <button
                  type="button"
                  onClick={() => setActiveNav('pppoe')}
                  className="font-mono tabular-nums text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
                >
                  {pp?.totalMikrotikDevices ?? 0} routers →
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Total</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
                    {pp?.totalUsers ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Active</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-emerald-600 dark:text-emerald-400">
                    {pp?.activeUsers ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Inactive</div>
                  <div className="font-mono tabular-nums text-xl font-semibold text-red-600 dark:text-red-400">
                    {pp?.inactiveUsers ?? 0}
                  </div>
                </div>
              </div>
            </Panel>
          )}
        </div>
      )}

      {/* Visualization Panels */}
      {chartsVisibleCount > 0 && (
        <div className={`grid ${chartsGridClass} gap-4`}>
          {/* Network Latency Chart */}
          {widgets.networkLatencyChart && (
            <Panel className="p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Network Latency (RTT)
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Milliseconds (ms)
                </span>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                    <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={24} />
                    <YAxis stroke={axisColor} fontSize={11} unit=" ms" width={54} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(v: unknown) => [`${Number(v).toFixed(2)} ms`, 'Latency']}
                    />
                    <Line
                      type="monotone"
                      dataKey="latencyMs"
                      stroke="#0EA5E9"
                      strokeWidth={2}
                      dot={false}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          )}

          {/* Packet Loss Chart */}
          {widgets.packetLoss && (
            <Panel className="p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Packet Loss Rate
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  ICMP probe loss %
                </span>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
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
                      fillOpacity={0.18}
                      strokeWidth={2}
                      connectNulls
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          )}

          {/* Bandwidth Traffic Chart */}
          {widgets.bandwidthTraffic && (
            <Panel className="p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Aggregate Bandwidth Traffic
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  RX + TX throughput ({timeRange})
                </span>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                    <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={24} />
                    <YAxis
                      stroke={axisColor}
                      fontSize={11}
                      tickFormatter={(v) => formatBps(Number(v))}
                      width={74}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(v: unknown) => [formatBps(Number(v)), 'Bandwidth']}
                    />
                    <Area
                      type="monotone"
                      dataKey="totalBps"
                      stroke="#3B82F6"
                      fill="#3B82F6"
                      fillOpacity={0.18}
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          )}

          {/* Upload vs Download Chart */}
          {widgets.uploadDownload && (
            <Panel className="p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Upload vs Download Throughput
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Download (Blue) · Upload (Emerald)
                </span>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData.slice(-24)}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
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
                    <Bar dataKey="rxBps" fill="#3B82F6" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="txBps" fill="#10B981" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          )}

          {/* CPU Utilization Chart */}
          {widgets.cpuUtilization && (
            <Panel className="p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Fleet CPU Utilization
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Average % across monitored nodes
                </span>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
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
                      fillOpacity={0.18}
                      strokeWidth={2}
                      connectNulls
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          )}

          {/* RAM Utilization Chart */}
          {widgets.ramUtilization && (
            <Panel className="p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Fleet Memory Utilization
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Average RAM % across nodes
                </span>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                    <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={24} />
                    <YAxis stroke={axisColor} fontSize={11} domain={[0, 100]} unit="%" width={44} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(v: unknown) => [`${Number(v).toFixed(1)}%`, 'RAM Usage']}
                    />
                    <Area
                      type="monotone"
                      dataKey="ramUsage"
                      stroke="#8B5CF6"
                      fill="#8B5CF6"
                      fillOpacity={0.18}
                      strokeWidth={2}
                      connectNulls
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          )}

          {/* Device Availability Chart */}
          {widgets.deviceAvailability && (
            <Panel className="p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Device Availability Timeline
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Reachability % over window
                </span>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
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
                      fillOpacity={0.18}
                      strokeWidth={2}
                      connectNulls
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          )}

          {/* Network Health Overview */}
          {widgets.networkHealthOverview && (
            <Panel className="p-4 flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Network Health Overview
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Live per-node telemetry
                </span>
              </div>
              <div className="overflow-x-auto flex-1">
                {isLoading ? (
                  <div className="py-12 text-center text-xs text-slate-500">Loading telemetry...</div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3 font-medium">Device</th>
                        <th className="py-2 px-2 font-medium">Status</th>
                        <th className="py-2 px-2 font-medium text-right">CPU</th>
                        <th className="py-2 px-2 font-medium text-right">RAM</th>
                        <th className="py-2 px-2 font-medium text-right">Latency</th>
                        <th className="py-2 pl-2 font-medium text-right">Traffic</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {(data?.devices || []).map((dev) => (
                        <tr
                          key={dev.id}
                          onClick={() => openDeviceDetail(dev.id)}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                        >
                          <td className="py-2 pr-3">
                            <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                              <span className="truncate max-w-[140px]">{dev.device_name}</span>
                              <ArrowUpRight className="h-3 w-3 text-slate-400 shrink-0" />
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {dev.management_ip} · {DEVICE_TYPE_LABELS[dev.device_type] || dev.device_type}
                            </div>
                          </td>
                          <td className="py-2 px-2">
                            <StatusText status={dev.status} />
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {dev.cpu_usage !== null ? `${dev.cpu_usage.toFixed(1)}%` : 'N/A'}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {dev.ram_usage !== null ? `${dev.ram_usage.toFixed(1)}%` : 'N/A'}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {dev.latency_ms !== null ? `${dev.latency_ms.toFixed(1)} ms` : 'N/A'}
                          </td>
                          <td className="py-2 pl-2 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatBps((dev.rx_bps || 0) + (dev.tx_bps || 0))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
