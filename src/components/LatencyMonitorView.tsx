import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { Plus, Trash2, RefreshCw, Activity, Play, Pause, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore, type TimeRange } from '../store/authStore';
import { formatDateTime, formatTimeShort } from '../lib/utils';
import { Button, Input, Panel, Select, StatusText, EmptyState } from './ui';

export interface LatencyTargetRecord {
  id: number;
  name: string;
  host: string;
  category: 'dns' | 'social_media' | 'custom';
  probe_method: 'auto' | 'icmp' | 'tcp';
  port: number;
  interval_sec: number;
  enabled: number | boolean;
  status: string;
  latency_ms: number | null;
  avg_latency_ms: number | null;
  range_min_ms: number | null;
  range_max_ms: number | null;
  packet_loss: number;
  availability_pct: number;
  last_method: string;
  last_error: string;
  last_checked: string | null;
}

interface LatencyResponse {
  range: string;
  targets: LatencyTargetRecord[];
  series: Array<{
    time: string;
    dnsAvgMs: number | null;
    socialAvgMs: number | null;
    customAvgMs: number | null;
  }>;
}

const CATEGORY_LABELS: Record<string, string> = {
  dns: 'DNS Resolver',
  social_media: 'Social Media',
  custom: 'Custom Address',
};

export function LatencyMonitorView() {
  const queryClient = useQueryClient();
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);
  const theme = useAppStore((s) => s.theme);

  const [categoryFilter, setCategoryFilter] = useState<'all' | 'dns' | 'social_media' | 'custom'>('all');
  const [showAddModal, setShowAddModal] = useState(false);

  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [category, setCategory] = useState<'dns' | 'social_media' | 'custom'>('dns');
  const [probeMethod, setProbeMethod] = useState<'auto' | 'icmp' | 'tcp'>('auto');
  const [port, setPort] = useState('53');
  const [intervalSec, setIntervalSec] = useState('15');
  const [formError, setFormError] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['latency-targets', timeRange, categoryFilter],
    queryFn: () =>
      apiFetch<LatencyResponse>(`/api/latency-targets?range=${timeRange}&category=${categoryFilter}`),
    refetchInterval: 10000,
  });

  const addTarget = useMutation({
    mutationFn: () =>
      apiFetch('/api/latency-targets', {
        method: 'POST',
        body: JSON.stringify({
          name,
          host,
          category,
          probeMethod,
          port: Number(port || 443),
          intervalSec: Number(intervalSec || 15),
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['latency-targets'] });
      setShowAddModal(false);
      setName('');
      setHost('');
      setFormError('');
    },
    onError: (err: unknown) => {
      setFormError(err instanceof Error ? err.message : 'Failed to add latency target');
    },
  });

  const toggleTarget = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      apiFetch(`/api/latency-targets/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['latency-targets'] }),
  });

  const probeOne = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/latency-targets/${id}/probe`, { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['latency-targets'] }),
  });

  const probeAll = useMutation({
    mutationFn: () => apiFetch('/api/latency-targets/probe-all', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['latency-targets'] }),
  });

  const deleteTarget = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/latency-targets/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['latency-targets'] }),
  });

  const seedDefaults = useMutation({
    mutationFn: () => apiFetch('/api/latency-targets/seed-defaults', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['latency-targets'] }),
  });

  const targets = data?.targets || [];
  const dnsTargets = targets.filter((t) => t.category === 'dns' && t.latency_ms !== null);
  const socialTargets = targets.filter((t) => t.category === 'social_media' && t.latency_ms !== null);
  const dnsAvg =
    dnsTargets.length > 0
      ? Number((dnsTargets.reduce((a, b) => a + (b.latency_ms || 0), 0) / dnsTargets.length).toFixed(1))
      : null;
  const socialAvg =
    socialTargets.length > 0
      ? Number((socialTargets.reduce((a, b) => a + (b.latency_ms || 0), 0) / socialTargets.length).toFixed(1))
      : null;
  const reachableCount = targets.filter((t) => t.status === 'UP' || t.status === 'DEGRADED').length;

  const gridColor = theme === 'dark' ? '#1E293B' : '#E2E8F0';
  const axisColor = '#64748B';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
    border: `1px solid ${theme === 'dark' ? '#1E293B' : '#CBD5E1'}`,
    borderRadius: '6px',
    fontSize: '12px',
  };

  const trendData = (data?.series || []).map((p) => ({
    ...p,
    label: formatTimeShort(p.time),
  }));

  const barData = targets.map((t) => ({
    name: t.name,
    latencyMs: t.latency_ms ?? 0,
  }));

  const handleCategoryPick = (nextCat: 'dns' | 'social_media' | 'custom') => {
    setCategory(nextCat);
    setPort(nextCat === 'dns' ? '53' : '443');
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            DNS &amp; Social Media Network Latency
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Monitor external DNS resolvers, social media endpoints, and custom IP addresses in real-time
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] p-1">
            {(['15m', '1h', '6h', '24h', '7d'] as TimeRange[]).map((r) => (
              <button
                key={r}
                onClick={() => setTimeRange(r)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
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
            onClick={() => probeAll.mutate()}
            disabled={probeAll.isPending}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${probeAll.isPending ? 'animate-spin' : ''}`} />
            Probe All
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => seedDefaults.mutate()}
            disabled={seedDefaults.isPending}
          >
            <Activity className="h-3.5 w-3.5" />
            {seedDefaults.isPending ? 'Mengisi...' : 'Isi Target Default'}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setFormError('');
              setShowAddModal(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Address / IP
          </Button>
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] p-1 w-fit">
        {[
          { id: 'all', label: 'All Targets' },
          { id: 'dns', label: 'DNS Resolvers' },
          { id: 'social_media', label: 'Social Media' },
          { id: 'custom', label: 'Custom Addresses' },
        ].map((c) => (
          <button
            key={c.id}
            onClick={() => setCategoryFilter(c.id as 'all' | 'dns' | 'social_media' | 'custom')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              categoryFilter === c.id
                ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-slate-100'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Panel className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Monitored Targets</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold">{targets.length}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">DNS Avg Latency</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-blue-600 dark:text-blue-400">
            {dnsAvg !== null ? `${dnsAvg} ms` : 'N/A'}
          </div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Social Media Avg Latency</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
            {socialAvg !== null ? `${socialAvg} ms` : 'N/A'}
          </div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Reachable Targets</div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold">
            {reachableCount} / {targets.length}
          </div>
        </Panel>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold">DNS vs Social Media Latency Trend</h3>
            <span className="text-xs text-slate-500">Historical RTT (ms)</span>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={20} />
                <YAxis stroke={axisColor} fontSize={11} unit=" ms" width={52} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Line
                  type="monotone"
                  dataKey="dnsAvgMs"
                  name="DNS Avg (ms)"
                  stroke="#3B82F6"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="socialAvgMs"
                  name="Social Media Avg (ms)"
                  stroke="#10B981"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="customAvgMs"
                  name="Custom Avg (ms)"
                  stroke="#F59E0B"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold">Live RTT Comparison by Target</h3>
            <span className="text-xs text-slate-500">Current latency (ms)</span>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barData}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis dataKey="name" stroke={axisColor} fontSize={10} interval={0} angle={-18} textAnchor="end" height={50} />
                <YAxis stroke={axisColor} fontSize={11} unit=" ms" width={52} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(v: unknown) => [`${Number(v).toFixed(2)} ms`, 'Latency']}
                />
                <Bar dataKey="latencyMs" fill="#0EA5E9" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Targets Table */}
      <Panel className="overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Probing latency targets...</div>
        ) : targets.length === 0 ? (
          <EmptyState
            title="No latency targets in this category"
            description="Add a DNS server IP, social media domain, or custom endpoint to begin latency tracking."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => seedDefaults.mutate()} disabled={seedDefaults.isPending}>
                  Isi Target Default (DNS &amp; Sosmed)
                </Button>
                <Button size="sm" onClick={() => setShowAddModal(true)}>
                  Add Address / IP
                </Button>
              </div>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500">
                  <th className="py-2.5 px-4 font-medium">Target</th>
                  <th className="py-2.5 px-3 font-medium">Address / IP</th>
                  <th className="py-2.5 px-3 font-medium">Category</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Current RTT</th>
                  <th className="py-2.5 px-3 font-medium text-right">Min / Avg / Max</th>
                  <th className="py-2.5 px-3 font-medium text-right">Loss / Avail</th>
                  <th className="py-2.5 px-3 font-medium">Method</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {targets.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/35">
                    <td className="py-2.5 px-4 font-medium">
                      <div>{t.name}</div>
                      {t.last_checked && (
                        <div className="text-[11px] text-slate-400 font-mono">
                          {formatDateTime(t.last_checked)}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-800 dark:text-slate-200">
                      {t.host}:{t.port}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                      {CATEGORY_LABELS[t.category] || t.category}
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusText status={t.enabled ? t.status : 'UNKNOWN'} />
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {t.latency_ms !== null ? `${t.latency_ms.toFixed(1)} ms` : 'N/A'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                      {t.range_min_ms !== null ? t.range_min_ms.toFixed(1) : 'N/A'} /{' '}
                      {t.avg_latency_ms !== null ? t.avg_latency_ms.toFixed(1) : 'N/A'} /{' '}
                      {t.range_max_ms !== null ? t.range_max_ms.toFixed(1) : 'N/A'} ms
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {t.packet_loss}% · {t.availability_pct}%
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                      {t.last_method || t.probe_method}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          title="Probe Now"
                          onClick={() => probeOne.mutate(t.id)}
                          className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          <Activity className="h-3.5 w-3.5" />
                        </button>
                        <button
                          title={t.enabled ? 'Pause Probing' : 'Resume Probing'}
                          onClick={() => toggleTarget.mutate({ id: t.id, enabled: !t.enabled })}
                          className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          {t.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          title="Remove Address / IP"
                          onClick={() => deleteTarget.mutate(t.id)}
                          className="p-1.5 rounded hover:bg-red-100 dark:hover:bg-red-900/40 text-red-600 dark:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Add Address / IP Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold">Add Latency Target (Address / IP)</h3>
              <button onClick={() => setShowAddModal(false)} className="cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {formError}
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Preset Cepat (DNS &amp; Sosial Media)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { n: 'Cloudflare DNS', h: '1.1.1.1', c: 'dns' as const, p: '53' },
                  { n: 'Google DNS', h: '8.8.8.8', c: 'dns' as const, p: '53' },
                  { n: 'OpenDNS', h: '208.67.222.222', c: 'dns' as const, p: '53' },
                  { n: 'Facebook', h: 'facebook.com', c: 'social_media' as const, p: '443' },
                  { n: 'WhatsApp', h: 'web.whatsapp.com', c: 'social_media' as const, p: '443' },
                  { n: 'YouTube', h: 'youtube.com', c: 'social_media' as const, p: '443' },
                  { n: 'TikTok', h: 'tiktok.com', c: 'social_media' as const, p: '443' },
                  { n: 'Instagram', h: 'instagram.com', c: 'social_media' as const, p: '443' },
                ].map((preset) => (
                  <button
                    key={preset.h}
                    type="button"
                    onClick={() => {
                      setName(preset.n);
                      setHost(preset.h);
                      setCategory(preset.c);
                      setPort(preset.p);
                      setFormError('');
                    }}
                    className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-sky-500 text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    {preset.n}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Target Name *</label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Cloudflare DNS or Facebook"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">IP Address or Domain *</label>
                <Input
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="e.g. 1.1.1.1 or facebook.com"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Category</label>
                  <Select
                    value={category}
                    onChange={(e) =>
                      handleCategoryPick(e.target.value as 'dns' | 'social_media' | 'custom')
                    }
                  >
                    <option value="dns">DNS Resolver</option>
                    <option value="social_media">Social Media</option>
                    <option value="custom">Custom Endpoint</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Probe Method</label>
                  <Select
                    value={probeMethod}
                    onChange={(e) => setProbeMethod(e.target.value as 'auto' | 'icmp' | 'tcp')}
                  >
                    <option value="auto">Auto (ICMP + TCP Fallback)</option>
                    <option value="icmp">ICMP Ping Only</option>
                    <option value="tcp">TCP Handshake RTT</option>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">TCP Fallback Port</label>
                  <Input
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    placeholder="53 or 443"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Check Interval (sec)</label>
                  <Input
                    type="number"
                    value={intervalSec}
                    onChange={(e) => setIntervalSec(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <Button variant="ghost" onClick={() => setShowAddModal(false)}>
                Cancel
              </Button>
              <Button
                onClick={() => addTarget.mutate()}
                disabled={addTarget.isPending || !name.trim() || !host.trim()}
              >
                {addTarget.isPending ? 'Probing & Saving...' : 'Add & Probe Target'}
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
