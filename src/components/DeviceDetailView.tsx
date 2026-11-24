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
} from 'recharts';
import { ArrowLeft, RefreshCw, Search } from 'lucide-react';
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
import { Button, Input, Panel, StatusText } from './ui';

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

export function DeviceDetailView({ deviceId }: { deviceId: number }) {
  const closeDeviceDetail = useAppStore((s) => s.closeDeviceDetail);
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);
  const theme = useAppStore((s) => s.theme);
  const queryClient = useQueryClient();

  const [ifaceSearch, setIfaceSearch] = useState('');
  const [selectedIfaceId, setSelectedIfaceId] = useState<number | null>(null);
  const [pppoeFilter, setPppoeFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const { data: detail, isLoading } = useQuery({
    queryKey: ['device-detail', deviceId],
    queryFn: () => apiFetch<DeviceDetailResponse>(`/api/devices/${deviceId}`),
    refetchInterval: 10000,
  });

  const { data: history } = useQuery({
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
    return <div className="p-8 text-sm text-slate-500">Loading device telemetry...</div>;
  }

  const d = detail.device;
  const latestMetric = history?.metrics?.[history.metrics.length - 1];
  const gridColor = theme === 'dark' ? '#1E293B' : '#E2E8F0';
  const axisColor = '#64748B';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
    border: `1px solid ${theme === 'dark' ? '#1E293B' : '#CBD5E1'}`,
    borderRadius: '6px',
    fontSize: '12px',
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

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="sm" onClick={closeDeviceDetail}>
            <ArrowLeft className="h-3.5 w-3.5" />
            All Devices
          </Button>
          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                {d.device_name}
              </h2>
              <StatusText status={d.status} />
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              {d.management_ip} · {DEVICE_TYPE_LABELS[d.device_type] || d.device_type} ·{' '}
              {d.monitoring_protocol}
              {detail.credentials?.port && detail.credentials.port > 0
                ? `:${detail.credentials.port}`
                : ''}{' '}
              · Last seen {formatDateTime(d.last_seen)}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] p-1">
            {(['15m', '1h', '6h', '24h', '7d'] as TimeRange[]).map((r) => (
              <button
                key={r}
                onClick={() => setTimeRange(r)}
                className={`px-2 py-1 text-xs font-medium rounded cursor-pointer ${
                  timeRange === r
                    ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-slate-100'
                    : 'text-slate-500'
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
            Poll Now
          </Button>
        </div>
      </div>

      {/* Hardware / OS Metadata + ICMP Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Panel className="p-4 lg:col-span-2 space-y-3">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            System Identity &amp; Hardware Specifications
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <div className="text-slate-500">Hostname / Identity</div>
              <div className="font-mono font-medium mt-0.5 truncate">{d.hostname || 'N/A'}</div>
            </div>
            <div>
              <div className="text-slate-500">Model / Board</div>
              <div className="font-medium mt-0.5 truncate">
                {d.model || d.board_name || 'N/A'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">OS / RouterOS</div>
              <div className="font-medium mt-0.5 truncate">{d.operating_system || 'N/A'}</div>
            </div>
            <div>
              <div className="text-slate-500">Uptime</div>
              <div className="font-mono tabular-nums font-medium mt-0.5">
                {formatUptime(d.uptime_seconds)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">CPU Load / Cores</div>
              <div className="font-mono tabular-nums font-medium mt-0.5">
                {d.cpu_usage !== null ? `${d.cpu_usage.toFixed(1)}%` : 'N/A'}
                {d.cpu_cores ? ` (${d.cpu_cores}c)` : ''}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Memory Usage</div>
              <div className="font-mono tabular-nums font-medium mt-0.5">
                {d.ram_usage !== null ? `${d.ram_usage.toFixed(1)}%` : 'N/A'}
                {d.total_memory_bytes ? ` · ${formatBytes(d.total_memory_bytes)}` : ''}
              </div>
            </div>
            {d.device_type === 'linux_server' ? (
              <>
                <div>
                  <div className="text-slate-500">Disk Usage (/)</div>
                  <div className="font-mono tabular-nums font-medium mt-0.5">
                    {d.disk_usage !== null ? `${d.disk_usage.toFixed(1)}%` : 'N/A'}
                    {latestMetric?.disk_total_bytes
                      ? ` · ${formatBytes(latestMetric.disk_total_bytes)}`
                      : ''}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Load Avg (1/5/15m)</div>
                  <div className="font-mono tabular-nums font-medium mt-0.5">
                    {latestMetric?.load_avg_1m !== null && latestMetric?.load_avg_1m !== undefined
                      ? `${latestMetric.load_avg_1m} / ${latestMetric.load_avg_5m} / ${latestMetric.load_avg_15m}`
                      : 'N/A'}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="text-slate-500">Serial Number</div>
                  <div className="font-mono font-medium mt-0.5">{d.serial_number || 'N/A'}</div>
                </div>
                <div>
                  <div className="text-slate-500">CPU Temperature</div>
                  <div className="font-mono tabular-nums font-medium mt-0.5">
                    {d.cpu_temp_c !== null ? `${d.cpu_temp_c} °C` : 'N/A'}
                  </div>
                </div>
              </>
            )}
          </div>
        </Panel>

        <Panel className="p-4 space-y-3">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            ICMP Ping &amp; Availability ({timeRange})
          </h3>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-slate-500">Availability</div>
              <div className="font-mono tabular-nums text-lg font-semibold text-emerald-600 dark:text-emerald-400">
                {history?.pingSummary.availabilityPct ?? 100}%
              </div>
            </div>
            <div>
              <div className="text-slate-500">Packet Loss</div>
              <div className="font-mono tabular-nums text-lg font-semibold">
                {history?.pingSummary.avgPacketLoss ?? 0}%
              </div>
            </div>
            <div>
              <div className="text-slate-500">Min / Avg / Max RTT</div>
              <div className="font-mono tabular-nums font-medium">
                {history?.pingSummary.minLatencyMs ?? 'N/A'} /{' '}
                {history?.pingSummary.avgLatencyMs ?? 'N/A'} /{' '}
                {history?.pingSummary.maxLatencyMs ?? 'N/A'} ms
              </div>
            </div>
            <div>
              <div className="text-slate-500">Consecutive Timeouts</div>
              <div className="font-mono tabular-nums font-medium">{d.consecutive_failures}</div>
            </div>
          </div>
        </Panel>
      </div>

      {/* Historical Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-4">
          <h3 className="text-sm font-semibold mb-3">CPU &amp; RAM Utilization (%)</h3>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={metricSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={20} />
                <YAxis stroke={axisColor} fontSize={11} domain={[0, 100]} unit="%" width={44} />
                <Tooltip contentStyle={tooltipStyle} />
                <Line
                  type="monotone"
                  dataKey="cpu_usage"
                  name="CPU %"
                  stroke="#F59E0B"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="ram_usage"
                  name="RAM %"
                  stroke="#8B5CF6"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel className="p-4">
          <h3 className="text-sm font-semibold mb-3">ICMP Latency (ms) &amp; Packet Loss (%)</h3>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={pingSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={20} />
                <YAxis stroke={axisColor} fontSize={11} unit=" ms" width={54} />
                <Tooltip contentStyle={tooltipStyle} />
                <Line
                  type="monotone"
                  dataKey="latency_ms"
                  name="Latency (ms)"
                  stroke="#0EA5E9"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Interface Monitoring & Per-Interface Traffic History */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Panel className="xl:col-span-2 overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Network Interfaces (Counter Delta)</h3>
              <p className="text-xs text-slate-500">
                Click any interface row to inspect its historical RX/TX traffic chart
              </p>
            </div>
            <div className="relative w-52">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={ifaceSearch}
                onChange={(e) => setIfaceSearch(e.target.value)}
                placeholder="Filter interface..."
                className="pl-8 py-1 text-xs"
              />
            </div>
          </div>
          <div className="overflow-x-auto max-h-80">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500">
                  <th className="py-2 px-3 font-medium">Interface</th>
                  <th className="py-2 px-2 font-medium">Status</th>
                  <th className="py-2 px-2 font-medium text-right">RX Rate</th>
                  <th className="py-2 px-2 font-medium text-right">TX Rate</th>
                  <th className="py-2 px-2 font-medium text-right">Packets (RX/TX)</th>
                  <th className="py-2 px-2 font-medium text-right">Err / Drop</th>
                  <th className="py-2 px-3 font-medium text-right">Track</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {filteredIfaces.map((iface) => (
                  <tr
                    key={iface.id}
                    onClick={() => setSelectedIfaceId(iface.id)}
                    className={`cursor-pointer transition-colors ${
                      activeIfaceId === iface.id
                        ? 'bg-blue-50/70 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-2 px-3">
                      <div className="font-mono font-medium">{iface.name}</div>
                      <div className="text-[11px] text-slate-500">{iface.if_type}</div>
                    </td>
                    <td className="py-2 px-2">
                      <StatusText status={iface.oper_status === 'up' ? 'UP' : 'DOWN'} />
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-blue-600 dark:text-blue-400">
                      {formatBps(iface.rx_bps)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      {formatBps(iface.tx_bps)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500">
                      {iface.rx_packets.toLocaleString()} / {iface.tx_packets.toLocaleString()}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500">
                      {iface.rx_errors + iface.tx_errors} / {iface.rx_drops + iface.tx_drops}
                    </td>
                    <td className="py-2 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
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
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No interfaces collected yet for this protocol.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="p-4 flex flex-col">
          <div className="mb-3">
            <h3 className="text-sm font-semibold">
              Interface Traffic: {selectedIfaceObj?.name || 'None'}
            </h3>
            <p className="text-xs text-slate-500">RX (Blue) · TX (Emerald)</p>
          </div>
          <div className="h-64 flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={ifaceSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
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
                <Area
                  type="monotone"
                  dataKey="rx_bps"
                  stroke="#3B82F6"
                  fill="#3B82F6"
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="tx_bps"
                  stroke="#10B981"
                  fill="#10B981"
                  fillOpacity={0.15}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* MikroTik PPPoE Users Summary & Table */}
      {d.device_type !== 'linux_server' && (
        <Panel className="overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">MikroTik PPPoE Users</h3>
              <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  Total:{' '}
                  <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {d.pppoe_total ?? 0}
                  </strong>
                </span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span className="text-emerald-600 dark:text-emerald-400">
                  Active:{' '}
                  <strong className="font-mono tabular-nums">{d.pppoe_active ?? 0}</strong>
                </span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span className="text-red-600 dark:text-red-400">
                  Inactive:{' '}
                  <strong className="font-mono tabular-nums">{d.pppoe_inactive ?? 0}</strong>
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] p-1">
              {[
                { key: 'all', label: 'All' },
                { key: 'active', label: 'Active' },
                { key: 'inactive', label: 'Inactive' },
              ].map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setPppoeFilter(tab.key as 'all' | 'active' | 'inactive')}
                  className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                    pppoeFilter === tab.key
                      ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-slate-100'
                      : 'text-slate-500'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500">
                  <th className="py-2 px-4 font-medium">Username</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-3 font-medium">Profile</th>
                  <th className="py-2 px-3 font-medium">IP Address</th>
                  <th className="py-2 px-3 font-medium">Caller-ID (MAC)</th>
                  <th className="py-2 px-4 font-medium">Uptime</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {(detail.pppoeUsers || [])
                  .filter((u) => pppoeFilter === 'all' || u.status === pppoeFilter)
                  .map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-4 font-mono font-medium">{u.username}</td>
                      <td className="py-2 px-3">
                        <StatusText status={u.status === 'active' ? 'UP' : 'DOWN'} />
                        {Boolean(u.disabled) && (
                          <span className="ml-1.5 text-[11px] text-amber-500">· Disabled</span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-500">{u.profile || 'default'}</td>
                      <td className="py-2 px-3 font-mono tabular-nums">{u.ip_address || '-'}</td>
                      <td className="py-2 px-3 font-mono text-slate-500">{u.caller_id || '-'}</td>
                      <td className="py-2 px-4 font-mono tabular-nums">{u.uptime || '-'}</td>
                    </tr>
                  ))}
                {(detail.pppoeUsers || []).filter((u) => pppoeFilter === 'all' || u.status === pppoeFilter)
                  .length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      No PPPoE users recorded yet. Use RouterOS API / API-SSL protocol to collect PPPoE secrets and active sessions.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* Collector Logs & Unsupported OID Diagnostics */}
      <Panel className="p-4 space-y-3">
        <h3 className="text-sm font-semibold">Collector Diagnostics &amp; Logs</h3>
        {detail.logs.length === 0 ? (
          <p className="text-xs text-slate-500">No collector warnings or errors recorded.</p>
        ) : (
          <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
            {detail.logs.map((log) => (
              <div key={log.id} className="py-1.5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`font-mono font-semibold ${
                      log.level === 'ERROR'
                        ? 'text-red-500'
                        : log.level === 'WARN'
                          ? 'text-amber-500'
                          : 'text-slate-400'
                    }`}
                  >
                    {log.level}
                  </span>
                  <span className="font-mono text-slate-400">{log.collector}</span>
                  <span className="truncate">{log.message}</span>
                </div>
                <span className="font-mono text-slate-400 shrink-0">
                  {formatTimeShort(log.created_at)}
                </span>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
