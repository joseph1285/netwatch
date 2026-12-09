import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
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
  ArrowLeft,
  Cpu,
  History,
  Info,
  Network,
  RefreshCw,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore, type TimeRange } from '../store/authStore';
import {
  formatBps,
  formatBytes,
  formatUptime,
  formatTimeShort,
  formatDateTime,
  DEVICE_TYPE_LABELS,
} from '../lib/utils';
import {
  Button,
  ChartCard,
  LoadingSkeleton,
  Panel,
  SearchField,
  StatCard,
  StatusText,
  Tabs,
  useToast,
} from './ui';

interface InterfaceRecord {
  id: number;
  name: string;
  if_type: string;
  mac_address: string;
  speed_bps: number;
  admin_status: string;
  oper_status: string;
  monitored: number | boolean;
  rx_bps: number;
  tx_bps: number;
  rx_packets: number;
  tx_packets: number;
  rx_errors: number;
  tx_errors: number;
  rx_drops: number;
  tx_drops: number;
}

interface DeviceDetailResponse {
  device: {
    id: number;
    device_name: string;
    hostname: string;
    management_ip: string;
    mac_address: string;
    vendor: string;
    model: string;
    operating_system: string;
    device_type: string;
    location: string;
    description: string;
    monitoring_protocol: string;
    status: string;
    consecutive_failures: number;
    last_seen: string | null;
    uptime_seconds: number;
    cpu_cores: number;
    total_memory_bytes: number;
    cpu_usage: number | null;
    ram_usage: number | null;
    disk_usage: number | null;
    latency_ms: number | null;
    packet_loss: number | null;
    rx_bps: number;
    tx_bps: number;
    board_name: string;
    serial_number: string;
    kernel_version: string;
    cpu_temp_c: number | null;
    pppoe_total?: number;
    pppoe_active?: number;
    pppoe_inactive?: number;
    created_at: string;
  };
  interfaces: InterfaceRecord[];
  credentials?: {
    protocol: string;
    port: number;
  } | null;
  pppoeUsers?: Array<{
    id: number;
    username: string;
    service: string;
    profile: string;
    status: 'active' | 'inactive';
    disabled: number | boolean;
    ip_address: string;
    caller_id: string;
    uptime: string;
    last_logged_out: string;
    comment: string;
  }>;
  logs: Array<{
    id: number;
    level: string;
    collector: string;
    message: string;
    created_at: string;
  }>;
}

interface DeviceMetricsResponse {
  metrics: Array<{
    time: string;
    cpu_usage: number | null;
    ram_usage: number | null;
    ram_used_bytes: number | null;
    ram_total_bytes: number | null;
    swap_usage: number | null;
    disk_usage: number | null;
    disk_used_bytes: number | null;
    disk_total_bytes: number | null;
    load_avg_1m: number | null;
    load_avg_5m: number | null;
    load_avg_15m: number | null;
    rx_bps: number;
    tx_bps: number;
  }>;
  pings: Array<{
    time: string;
    status: string;
    latency_ms: number | null;
    packet_loss: number;
  }>;
  pingSummary: {
    minLatencyMs: number | null;
    maxLatencyMs: number | null;
    avgLatencyMs: number | null;
    avgPacketLoss: number;
    availabilityPct: number;
    samples: number;
  };
}

type DetailTab = 'overview' | 'interfaces' | 'traffic' | 'system' | 'history' | 'pppoe';

export function DeviceDetailView({ deviceId }: { deviceId: number }) {
  const closeDeviceDetail = useAppStore((s) => s.closeDeviceDetail);
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);
  const theme = useAppStore((s) => s.theme);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [tab, setTab] = useState<DetailTab>('overview');
  const [ifaceSearch, setIfaceSearch] = useState('');
  const [selectedIfaceId, setSelectedIfaceId] = useState<number | null>(null);
  const [pppoeFilter, setPppoeFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const { data: detail, isLoading } = useQuery({
    queryKey: ['device-detail', deviceId],
    queryFn: () => apiFetch<DeviceDetailResponse>(`/api/devices/${deviceId}`),
    refetchInterval: 10000,
  });

  const { data: history, isLoading: historyLoading } = useQuery({
    queryKey: ['device-history', deviceId, timeRange],
    queryFn: () =>
      apiFetch<DeviceMetricsResponse>(`/api/monitoring/devices/${deviceId}?range=${timeRange}`),
    refetchInterval: 10000,
  });

  const activeIfaceId = selectedIfaceId || detail?.interfaces[0]?.id || null;

  const { data: ifaceHistory = [] } = useQuery({
    queryKey: ['iface-history', deviceId, activeIfaceId, timeRange],
    queryFn: () =>
      apiFetch<Array<{ time: string; rx_bps: number; tx_bps: number }>>(
        `/api/devices/${deviceId}/interfaces/${activeIfaceId}/history?range=${timeRange}`
      ),
    enabled: Boolean(activeIfaceId),
    refetchInterval: 10000,
  });

  const pollNow = useMutation({
    mutationFn: () => apiFetch(`/api/devices/${deviceId}/poll`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['device-detail', deviceId] });
      void queryClient.invalidateQueries({ queryKey: ['device-history', deviceId, timeRange] });
      toast('Telemetry perangkat diperbarui.', 'success');
    },
  });

  const toggleIfaceMonitor = useMutation({
    mutationFn: ({ ifaceId, monitored }: { ifaceId: number; monitored: boolean }) =>
      apiFetch(`/api/devices/${deviceId}/interfaces/${ifaceId}`, {
        method: 'PUT',
        body: JSON.stringify({ monitored }),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['device-detail', deviceId] }),
  });

  if (isLoading || !detail) {
    return (
      <Panel className="p-6">
        <LoadingSkeleton rows={6} />
      </Panel>
    );
  }

  const d = detail.device;
  const latestMetric = history?.metrics?.[history.metrics.length - 1];
  const gridColor = theme === 'dark' ? '#2B223D' : '#EFEAF6';
  const axisColor = theme === 'dark' ? '#9D8FB5' : '#766B83';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#181226' : '#FFFFFF',
    border: `1px solid ${theme === 'dark' ? '#34294B' : '#E9E2F0'}`,
    borderRadius: '12px',
    fontSize: '12px',
    color: theme === 'dark' ? '#F4EFFA' : '#241B32',
  };

  const metricSeries = (history?.metrics || []).map((m) => ({
    ...m,
    label: formatTimeShort(m.time),
  }));

  const pingSeries = (history?.pings || []).map((p) => ({
    ...p,
    label: formatTimeShort(p.time),
  }));

  const ifaceSeries = ifaceHistory.map((p) => ({
    ...p,
    label: formatTimeShort(p.time),
  }));

  const filteredIfaces = detail.interfaces.filter((i) =>
    i.name.toLowerCase().includes(ifaceSearch.toLowerCase())
  );

  const selectedIfaceObj = detail.interfaces.find((i) => i.id === activeIfaceId);

  const tabItems = [
    { id: 'overview' as const, label: 'Overview', icon: <Activity className="h-3.5 w-3.5" /> },
    { id: 'interfaces' as const, label: 'Interfaces', count: detail.interfaces.length, icon: <Network className="h-3.5 w-3.5" /> },
    { id: 'traffic' as const, label: 'Traffic', icon: <Cpu className="h-3.5 w-3.5" /> },
    { id: 'system' as const, label: 'System Information', icon: <Info className="h-3.5 w-3.5" /> },
    { id: 'history' as const, label: 'History', count: detail.logs.length, icon: <History className="h-3.5 w-3.5" /> },
    ...(d.device_type !== 'linux_server'
      ? [{ id: 'pppoe' as const, label: 'PPPoE Users', count: detail.pppoeUsers?.length ?? 0, icon: <Users className="h-3.5 w-3.5" /> }]
      : []),
  ];

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="sm" onClick={closeDeviceDetail}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Semua Perangkat
          </Button>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
                {d.device_name}
              </h1>
              <StatusText status={d.status} />
            </div>
            <div className="text-xs text-[#766B83] dark:text-[#9D8FB5] font-mono">
              {d.management_ip} · {DEVICE_TYPE_LABELS[d.device_type] || d.device_type} ·{' '}
              {d.monitoring_protocol}
              {detail.credentials?.port && detail.credentials.port > 0
                ? `:${detail.credentials.port}`
                : ''}{' '}
              · Terpantau {formatDateTime(d.last_seen)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] p-1">
            {(['15m', '1h', '6h', '24h', '7d'] as TimeRange[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setTimeRange(r)}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg cursor-pointer ${
                  timeRange === r
                    ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/25 text-[#7E22CE] dark:text-[#E9D5FF]'
                    : 'text-[#766B83]'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => pollNow.mutate()}
            disabled={pollNow.isPending}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${pollNow.isPending ? 'animate-spin' : ''}`} />
            Poll Sekarang
          </Button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <Tabs items={tabItems} value={tab} onChange={setTab} variant="underline" />

      {/* TAB: OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              title="CPU Load"
              value={d.cpu_usage !== null ? `${d.cpu_usage.toFixed(1)}%` : 'N/A'}
              subtitle={d.cpu_cores ? `${d.cpu_cores} core terdeteksi` : 'Real-time CPU'}
              tone="warning"
            />
            <StatCard
              title="Memori (RAM)"
              value={d.ram_usage !== null ? `${d.ram_usage.toFixed(1)}%` : 'N/A'}
              subtitle={d.total_memory_bytes ? `Total ${formatBytes(d.total_memory_bytes)}` : 'Real-time RAM'}
              tone="purple"
            />
            <StatCard
              title="Download / Upload"
              value={formatBps(d.rx_bps || 0)}
              subtitle={`Upload: ${formatBps(d.tx_bps || 0)}`}
              tone="pink"
            />
            <StatCard
              title="Availability & RTT"
              value={`${history?.pingSummary.availabilityPct ?? 100}%`}
              subtitle={`Avg ${history?.pingSummary.avgLatencyMs ?? 'N/A'} ms · Loss ${history?.pingSummary.avgPacketLoss ?? 0}%`}
              tone="success"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Panel className="p-5 lg:col-span-2 space-y-3">
              <h3 className="text-xs font-semibold text-[#766B83] dark:text-[#9D8FB5]">
                Ringkasan Identitas &amp; Uptime Perangkat
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <div className="text-[#766B83]">Hostname</div>
                  <div className="font-mono font-semibold mt-0.5 truncate">{d.hostname || 'N/A'}</div>
                </div>
                <div>
                  <div className="text-[#766B83]">Model / Board</div>
                  <div className="font-semibold mt-0.5 truncate">{d.model || d.board_name || 'N/A'}</div>
                </div>
                <div>
                  <div className="text-[#766B83]">OS / RouterOS</div>
                  <div className="font-semibold mt-0.5 truncate">{d.operating_system || 'N/A'}</div>
                </div>
                <div>
                  <div className="text-[#766B83]">Uptime</div>
                  <div className="font-mono tabular-nums font-semibold mt-0.5">{formatUptime(d.uptime_seconds)}</div>
                </div>
              </div>
            </Panel>

            <Panel className="p-5 space-y-3">
              <h3 className="text-xs font-semibold text-[#766B83] dark:text-[#9D8FB5]">
                ICMP Ping Summary ({timeRange})
              </h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-[#766B83]">Min / Avg / Max RTT</div>
                  <div className="font-mono font-semibold mt-0.5">
                    {history?.pingSummary.minLatencyMs ?? 'N/A'} /{' '}
                    {history?.pingSummary.avgLatencyMs ?? 'N/A'} /{' '}
                    {history?.pingSummary.maxLatencyMs ?? 'N/A'} ms
                  </div>
                </div>
                <div>
                  <div className="text-[#766B83]">Timeout Berturut</div>
                  <div className="font-mono font-semibold mt-0.5">{d.consecutive_failures}</div>
                </div>
              </div>
            </Panel>
          </div>
        </div>
      )}

      {/* TAB: INTERFACES */}
      {tab === 'interfaces' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <Panel className="xl:col-span-2 overflow-hidden">
            <div className="p-4 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">Network Interfaces (Counter Delta)</h3>
                <p className="text-xs text-[#766B83]">
                  Klik baris interface untuk melihat grafik historis RX/TX
                </p>
              </div>
              <SearchField
                value={ifaceSearch}
                onChange={setIfaceSearch}
                placeholder="Filter interface..."
                className="w-56"
              />
            </div>
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83]">
                    <th className="py-2.5 px-3 font-semibold">Interface</th>
                    <th className="py-2.5 px-2 font-semibold">Status</th>
                    <th className="py-2.5 px-2 font-semibold text-right">RX Rate</th>
                    <th className="py-2.5 px-2 font-semibold text-right">TX Rate</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Packets (RX/TX)</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Err / Drop</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Pantau</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                  {filteredIfaces.map((iface) => (
                    <tr
                      key={iface.id}
                      onClick={() => setSelectedIfaceId(iface.id)}
                      className={`cursor-pointer transition-colors ${
                        activeIfaceId === iface.id
                          ? 'bg-[#F3E8FF]/70 dark:bg-[#9333EA]/15'
                          : 'hover:bg-[#FAF7FD] dark:hover:bg-[#201733]'
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold">{iface.name}</div>
                        <div className="text-[11px] text-[#766B83]">{iface.if_type}</div>
                      </td>
                      <td className="py-2.5 px-2">
                        <StatusText status={iface.oper_status === 'up' ? 'UP' : 'DOWN'} />
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#9333EA] dark:text-[#C084FC]">
                        {formatBps(iface.rx_bps)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#EC4899] dark:text-[#F472B6]">
                        {formatBps(iface.tx_bps)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#766B83]">
                        {iface.rx_packets.toLocaleString()} / {iface.tx_packets.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#766B83]">
                        {iface.rx_errors + iface.tx_errors} / {iface.rx_drops + iface.tx_drops}
                      </td>
                      <td className="py-2.5 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          className="accent-[#9333EA] cursor-pointer"
                          checked={Boolean(iface.monitored)}
                          onChange={(e) =>
                            toggleIfaceMonitor.mutate({
                              ifaceId: iface.id,
                              monitored: e.target.checked,
                            })
                          }
                        />
                      </td>
                    </tr>
                  ))}
                  {filteredIfaces.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#766B83]">
                        Belum ada interface terkumpul untuk protokol ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <ChartCard
            title={`Traffic Interface: ${selectedIfaceObj?.name || 'Pilih Interface'}`}
            subtitle="Download RX (Ungu) · Upload TX (Pink)"
          >
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={ifaceSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={20} />
                  <YAxis
                    stroke={axisColor}
                    fontSize={11}
                    tickFormatter={(v) => formatBps(Number(v))}
                    width={70}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v: unknown, n: unknown) => [
                      formatBps(Number(v)),
                      n === 'rx_bps' ? 'RX' : 'TX',
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area
                    type="monotone"
                    dataKey="rx_bps"
                    name="RX (Download)"
                    stroke="#9333EA"
                    fill="#9333EA"
                    fillOpacity={0.18}
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="tx_bps"
                    name="TX (Upload)"
                    stroke="#EC4899"
                    fill="#EC4899"
                    fillOpacity={0.15}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </div>
      )}

      {/* TAB: TRAFFIC */}
      {tab === 'traffic' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard
            title="Traffic Agregat Download & Upload"
            subtitle={`Throughput perangkat (${timeRange})`}
            loading={historyLoading}
          >
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={metricSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={20} />
                  <YAxis
                    stroke={axisColor}
                    fontSize={11}
                    tickFormatter={(v) => formatBps(Number(v))}
                    width={72}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v: unknown, n: unknown) => [
                      formatBps(Number(v)),
                      n === 'rx_bps' ? 'Download (RX)' : 'Upload (TX)',
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area type="monotone" dataKey="rx_bps" name="Download" stroke="#9333EA" fill="#9333EA" fillOpacity={0.18} strokeWidth={2} />
                  <Area type="monotone" dataKey="tx_bps" name="Upload" stroke="#EC4899" fill="#EC4899" fillOpacity={0.15} strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>

          <ChartCard title="Utilisasi CPU & Memori (%)" subtitle="Histori penggunaan CPU dan RAM" loading={historyLoading}>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={metricSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={20} />
                  <YAxis stroke={axisColor} fontSize={11} domain={[0, 100]} unit="%" width={44} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Line type="monotone" dataKey="cpu_usage" name="CPU %" stroke="#F59E0B" strokeWidth={2} dot={false} connectNulls />
                  <Line type="monotone" dataKey="ram_usage" name="RAM %" stroke="#9333EA" strokeWidth={2} dot={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>

          <ChartCard title="ICMP Latency (ms)" subtitle="Respon ping historis perangkat" loading={historyLoading} className="lg:col-span-2">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={pingSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={20} />
                  <YAxis stroke={axisColor} fontSize={11} unit=" ms" width={54} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Line type="monotone" dataKey="latency_ms" name="Latency (ms)" stroke="#EC4899" strokeWidth={2} dot={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </div>
      )}

      {/* TAB: SYSTEM INFORMATION */}
      {tab === 'system' && (
        <Panel className="p-6 space-y-5">
          <h3 className="text-sm font-semibold">Spesifikasi Hardware &amp; Sistem Operasi</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            {[
              ['Nama Perangkat', d.device_name],
              ['Hostname / Identity', d.hostname || 'N/A'],
              ['IP Manajemen', d.management_ip],
              ['MAC Address', d.mac_address || 'N/A'],
              ['Vendor', d.vendor || 'MikroTik / Linux'],
              ['Model / Board', d.model || d.board_name || 'N/A'],
              ['Sistem Operasi', d.operating_system || 'N/A'],
              ['Kernel / Versi', d.kernel_version || 'N/A'],
              ['Serial Number', d.serial_number || 'N/A'],
              ['CPU Cores', d.cpu_cores ? `${d.cpu_cores} Core` : 'N/A'],
              ['Total Memori', d.total_memory_bytes ? formatBytes(d.total_memory_bytes) : 'N/A'],
              ['Suhu CPU', d.cpu_temp_c !== null ? `${d.cpu_temp_c} °C` : 'N/A'],
              ['Disk Usage', d.disk_usage !== null ? `${d.disk_usage.toFixed(1)}%` : 'N/A'],
              ['Load Avg (1/5/15m)', latestMetric?.load_avg_1m !== null && latestMetric?.load_avg_1m !== undefined ? `${latestMetric.load_avg_1m} / ${latestMetric.load_avg_5m} / ${latestMetric.load_avg_15m}` : 'N/A'],
              ['Lokasi', d.location || '-'],
              ['Deskripsi', d.description || '-'],
            ].map(([label, val]) => (
              <div key={String(label)} className="p-3 rounded-xl bg-[#FAF8FC] dark:bg-[#140F20] border border-[#E9E2F0] dark:border-[#2B223D]">
                <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">{label}</div>
                <div className="mt-1 font-mono font-semibold text-[#241B32] dark:text-[#F4EFFA] break-all">{val}</div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* TAB: HISTORY */}
      {tab === 'history' && (
        <Panel className="p-5 space-y-3">
          <h3 className="text-sm font-semibold">Log Diagnostik &amp; Riwayat Collector</h3>
          {detail.logs.length === 0 ? (
            <p className="text-xs text-[#766B83]">Belum ada catatan warning atau error collector.</p>
          ) : (
            <div className="max-h-[420px] overflow-y-auto divide-y divide-[#F0EBF5] dark:divide-[#241B38] text-xs">
              {detail.logs.map((log) => (
                <div key={log.id} className="py-2.5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`font-mono font-semibold ${
                        log.level === 'ERROR'
                          ? 'text-[#DC2626]'
                          : log.level === 'WARN'
                            ? 'text-[#F59E0B]'
                            : 'text-[#766B83]'
                      }`}
                    >
                      {log.level}
                    </span>
                    <span className="font-mono text-[#766B83]">{log.collector}</span>
                    <span className="truncate">{log.message}</span>
                  </div>
                  <span className="font-mono text-[#766B83] shrink-0">
                    {formatDateTime(log.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {/* TAB: PPPOE USERS (for MikroTik devices) */}
      {tab === 'pppoe' && d.device_type !== 'linux_server' && (
        <Panel className="overflow-hidden">
          <div className="p-4 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Sesi &amp; Secret PPPoE MikroTik</h3>
              <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[#766B83]">
                <span>Total: <strong className="font-mono text-[#241B32] dark:text-white">{d.pppoe_total ?? 0}</strong></span>
                <span>·</span>
                <span className="text-[#16A34A]">Aktif: <strong className="font-mono">{d.pppoe_active ?? 0}</strong></span>
                <span>·</span>
                <span className="text-[#DC2626]">Offline: <strong className="font-mono">{d.pppoe_inactive ?? 0}</strong></span>
              </div>
            </div>
            <Tabs
              value={pppoeFilter}
              onChange={setPppoeFilter}
              items={[
                { id: 'all', label: 'Semua' },
                { id: 'active', label: 'Aktif' },
                { id: 'inactive', label: 'Offline' },
              ]}
            />
          </div>

          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83]">
                  <th className="py-2.5 px-4 font-semibold">Username</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold">Profile</th>
                  <th className="py-2.5 px-3 font-semibold">IP Address</th>
                  <th className="py-2.5 px-3 font-semibold">Caller-ID (MAC)</th>
                  <th className="py-2.5 px-4 font-semibold">Uptime</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                {(detail.pppoeUsers || [])
                  .filter((u) => pppoeFilter === 'all' || u.status === pppoeFilter)
                  .map((u) => (
                    <tr key={u.id} className="hover:bg-[#FAF7FD] dark:hover:bg-[#201733]">
                      <td className="py-2.5 px-4 font-mono font-semibold">{u.username}</td>
                      <td className="py-2.5 px-3">
                        <StatusText status={u.status === 'active' ? 'UP' : 'DOWN'} />
                        {Boolean(u.disabled) && (
                          <span className="ml-1.5 text-[11px] text-[#F59E0B]">· Disabled</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#766B83]">{u.profile || 'default'}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums">{u.ip_address || '-'}</td>
                      <td className="py-2.5 px-3 font-mono text-[#766B83]">{u.caller_id || '-'}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums">{u.uptime || '-'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
