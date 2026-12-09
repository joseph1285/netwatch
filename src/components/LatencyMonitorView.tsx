import React, { useMemo, useState } from 'react';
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
import { Plus, Trash2, RefreshCw, Activity, Play, Pause, Globe, CheckCircle2, Gauge } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore, type TimeRange } from '../store/authStore';
import { formatDateTime, formatTimeShort } from '../lib/utils';
import {
  Button,
  ChartCard,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Panel,
  SearchField,
  Select,
  StatCard,
  StatusText,
  Tabs,
  useToast,
} from './ui';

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
  const { toast } = useToast();
  const timeRange = useAppStore((s) => s.timeRange);
  const setTimeRange = useAppStore((s) => s.setTimeRange);
  const theme = useAppStore((s) => s.theme);

  const [categoryFilter, setCategoryFilter] = useState<'all' | 'dns' | 'social_media' | 'custom'>('all');
  const [search, setSearch] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [deleteTargetItem, setDeleteTargetItem] = useState<LatencyTargetRecord | null>(null);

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
      toast({ title: 'Target latency ditambahkan', variant: 'success' });
    },
    onError: (err: unknown) => {
      setFormError(err instanceof Error ? err.message : 'Gagal menambah target latency');
    },
  });

  const toggleTarget = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      apiFetch(`/api/latency-targets/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['latency-targets'] });
      toast({ title: 'Status probing diperbarui', variant: 'info' });
    },
  });

  const probeOne = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/latency-targets/${id}/probe`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['latency-targets'] });
      toast({ title: 'Probe target selesai', variant: 'success' });
    },
  });

  const probeAll = useMutation({
    mutationFn: () => apiFetch('/api/latency-targets/probe-all', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['latency-targets'] });
      toast({ title: 'Semua target selesai di-probe', variant: 'success' });
    },
  });

  const deleteTarget = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/latency-targets/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['latency-targets'] });
      setDeleteTargetItem(null);
      toast({ title: 'Target latency dihapus', variant: 'success' });
    },
  });

  const seedDefaults = useMutation({
    mutationFn: () => apiFetch('/api/latency-targets/seed-defaults', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['latency-targets'] });
      toast({ title: 'Target DNS & sosial media default dimuat', variant: 'success' });
    },
  });

  const targets = useMemo(() => {
    const raw = data?.targets || [];
    const q = search.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((t) => `${t.name} ${t.host} ${t.category}`.toLowerCase().includes(q));
  }, [data?.targets, search]);

  const allTargets = data?.targets || [];
  const dnsTargets = allTargets.filter((t) => t.category === 'dns' && t.latency_ms !== null);
  const socialTargets = allTargets.filter((t) => t.category === 'social_media' && t.latency_ms !== null);
  const dnsAvg =
    dnsTargets.length > 0
      ? Number((dnsTargets.reduce((a, b) => a + (b.latency_ms || 0), 0) / dnsTargets.length).toFixed(1))
      : null;
  const socialAvg =
    socialTargets.length > 0
      ? Number((socialTargets.reduce((a, b) => a + (b.latency_ms || 0), 0) / socialTargets.length).toFixed(1))
      : null;
  const reachableCount = allTargets.filter((t) => t.status === 'UP' || t.status === 'DEGRADED').length;

  const gridColor = theme === 'dark' ? '#2A213C' : '#EFEAF6';
  const axisColor = theme === 'dark' ? '#A496BA' : '#766B83';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#181326' : '#FFFFFF',
    border: `1px solid ${theme === 'dark' ? '#2C2240' : '#E9E2F0'}`,
    borderRadius: '12px',
    fontSize: '12px',
    color: theme === 'dark' ? '#F4EFFA' : '#241B32',
    boxShadow: '0 10px 25px -5px rgba(36, 27, 50, 0.1)',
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
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
            DNS &amp; Social Media Latency
          </h2>
          <p className="text-xs text-[#766B83] dark:text-slate-400">
            Pantau latensi DNS resolver eksternal, platform sosial media, dan IP custom secara real-time
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-white dark:bg-[#181326] p-1">
            {(['15m', '1h', '6h', '24h', '7d'] as TimeRange[]).map((r) => (
              <button
                key={r}
                onClick={() => setTimeRange(r)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                  timeRange === r
                    ? 'bg-[#F3E8FF] text-[#7E22CE] dark:bg-[#9333EA]/20 dark:text-[#E9D5FF]'
                    : 'text-[#766B83] hover:text-[#241B32] dark:text-slate-400 dark:hover:text-slate-200'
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
            Probe Semua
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
            Tambah Target
          </Button>
        </div>
      </div>

      {/* Category & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={categoryFilter}
          onChange={(v) => setCategoryFilter(v as 'all' | 'dns' | 'social_media' | 'custom')}
          items={[
            { id: 'all', label: 'Semua Target' },
            { id: 'dns', label: 'DNS Resolver' },
            { id: 'social_media', label: 'Sosial Media' },
            { id: 'custom', label: 'Custom IP/Domain' },
          ]}
        />
        <div className="w-full sm:w-64">
          <SearchField value={search} onChange={setSearch} placeholder="Cari nama target atau host..." />
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Target"
          value={allTargets.length}
          hint="Endpoint aktif dipantau"
          icon={<Globe className="h-4 w-4" />}
          accent="purple"
        />
        <StatCard
          label="Rata-rata DNS"
          value={dnsAvg !== null ? `${dnsAvg} ms` : 'N/A'}
          hint="Cloudflare, Google & OpenDNS"
          icon={<Gauge className="h-4 w-4" />}
          accent="info"
        />
        <StatCard
          label="Rata-rata Sosmed"
          value={socialAvg !== null ? `${socialAvg} ms` : 'N/A'}
          hint="WhatsApp, YT, TikTok, IG, FB"
          icon={<Activity className="h-4 w-4" />}
          accent="pink"
        />
        <StatCard
          label="Target Terjangkau"
          value={`${reachableCount} / ${allTargets.length}`}
          hint="Status UP atau Degraded"
          icon={<CheckCircle2 className="h-4 w-4" />}
          accent="success"
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard
          title="Tren Latensi DNS vs Sosial Media"
          subtitle="Histori RTT (ms)"
          heightClass="h-60"
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={trendData}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
              <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={20} tickLine={false} axisLine={false} />
              <YAxis stroke={axisColor} fontSize={11} unit=" ms" width={52} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Line
                type="monotone"
                dataKey="dnsAvgMs"
                name="DNS Avg (ms)"
                stroke="#9333EA"
                strokeWidth={2.4}
                dot={false}
                connectNulls
              />
              <Line
                type="monotone"
                dataKey="socialAvgMs"
                name="Sosial Media Avg (ms)"
                stroke="#EC4899"
                strokeWidth={2.4}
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
        </ChartCard>

        <ChartCard
          title="Perbandingan RTT Langsung per Target"
          subtitle="Latensi saat ini (ms)"
          heightClass="h-60"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barData}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
              <XAxis
                dataKey="name"
                stroke={axisColor}
                fontSize={10}
                interval={0}
                angle={-18}
                textAnchor="end"
                height={52}
                tickLine={false}
                axisLine={false}
              />
              <YAxis stroke={axisColor} fontSize={11} unit=" ms" width={52} tickLine={false} axisLine={false} />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(v: unknown) => [`${Number(v).toFixed(2)} ms`, 'Latency']}
              />
              <Bar dataKey="latencyMs" fill="#9333EA" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* Targets Table */}
      <Panel className="overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-sm text-[#766B83] dark:text-slate-400">
            Memeriksa target latensi...
          </div>
        ) : targets.length === 0 ? (
          <EmptyState
            title="Belum ada target latensi"
            description="Tambahkan IP DNS, domain sosial media, atau endpoint custom untuk memulai pemantauan RTT."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => seedDefaults.mutate()} disabled={seedDefaults.isPending}>
                  Isi Target Default (DNS &amp; Sosmed)
                </Button>
                <Button size="sm" onClick={() => setShowAddModal(true)}>
                  Tambah Target
                </Button>
              </div>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                  <th className="py-3 px-4 font-semibold">Target</th>
                  <th className="py-3 px-3 font-semibold">Alamat / IP</th>
                  <th className="py-3 px-3 font-semibold">Kategori</th>
                  <th className="py-3 px-3 font-semibold">Status</th>
                  <th className="py-3 px-3 font-semibold text-right">RTT Saat Ini</th>
                  <th className="py-3 px-3 font-semibold text-right">Min / Avg / Max</th>
                  <th className="py-3 px-3 font-semibold text-right">Loss / Avail</th>
                  <th className="py-3 px-3 font-semibold">Metode</th>
                  <th className="py-3 px-4 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {targets.map((t) => (
                  <tr key={t.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 transition-colors">
                    <td className="py-2.5 px-4 font-medium text-[#241B32] dark:text-slate-100">
                      <div>{t.name}</div>
                      {t.last_checked && (
                        <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono">
                          {formatDateTime(t.last_checked)}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[#241B32] dark:text-slate-200">
                      {t.host}:{t.port}
                    </td>
                    <td className="py-2.5 px-3 text-[#766B83] dark:text-slate-300">
                      {CATEGORY_LABELS[t.category] || t.category}
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusText status={t.enabled ? t.status : 'UNKNOWN'} />
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#241B32] dark:text-slate-100">
                      {t.latency_ms !== null ? `${t.latency_ms.toFixed(1)} ms` : 'N/A'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#766B83] dark:text-slate-400">
                      {t.range_min_ms !== null ? t.range_min_ms.toFixed(1) : 'N/A'} /{' '}
                      {t.avg_latency_ms !== null ? t.avg_latency_ms.toFixed(1) : 'N/A'} /{' '}
                      {t.range_max_ms !== null ? t.range_max_ms.toFixed(1) : 'N/A'} ms
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {t.packet_loss}% · {t.availability_pct}%
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#766B83] dark:text-slate-400">
                      {t.last_method || t.probe_method}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          title="Probe Sekarang"
                          onClick={() => probeOne.mutate(t.id)}
                          className="p-1.5 rounded-lg hover:bg-[#F3E8FF] dark:hover:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#E9D5FF] cursor-pointer"
                        >
                          <Activity className="h-3.5 w-3.5" />
                        </button>
                        <button
                          title={t.enabled ? 'Jeda Probing' : 'Lanjutkan Probing'}
                          onClick={() => toggleTarget.mutate({ id: t.id, enabled: !t.enabled })}
                          className="p-1.5 rounded-lg hover:bg-[#FAF8FD] dark:hover:bg-[#221A36] text-[#766B83] dark:text-slate-300 cursor-pointer"
                        >
                          {t.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          title="Hapus Target"
                          onClick={() => setDeleteTargetItem(t)}
                          className="p-1.5 rounded-lg hover:bg-[#FEE2E2] dark:hover:bg-[#DC2626]/20 text-[#DC2626] dark:text-rose-400 cursor-pointer"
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
      <Modal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        title="Tambah Target Latensi"
        subtitle="Tambahkan IP resolver DNS, domain sosial media, atau endpoint custom"
      >
        <div className="space-y-4">
          {formError && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-[#DC2626] dark:text-rose-300">
              {formError}
            </div>
          )}

          <div className="space-y-2">
            <div className="text-[11px] font-semibold text-[#766B83] dark:text-slate-400">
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
                  className="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] hover:border-[#9333EA] hover:text-[#7E22CE] text-[#241B32] dark:text-slate-200 cursor-pointer transition-colors"
                >
                  {preset.n}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                Nama Target *
              </label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Cloudflare DNS atau Facebook"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                Alamat IP atau Domain *
              </label>
              <Input
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="Contoh: 1.1.1.1 atau facebook.com"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                  Kategori
                </label>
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
                <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                  Metode Probe
                </label>
                <Select
                  value={probeMethod}
                  onChange={(e) => setProbeMethod(e.target.value as 'auto' | 'icmp' | 'tcp')}
                >
                  <option value="auto">Auto (ICMP + TCP Fallback)</option>
                  <option value="icmp">ICMP Ping Saja</option>
                  <option value="tcp">TCP Handshake RTT</option>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                  Port TCP Fallback
                </label>
                <Input
                  type="number"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  placeholder="53 atau 443"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                  Interval Cek (detik)
                </label>
                <Input
                  type="number"
                  value={intervalSec}
                  onChange={(e) => setIntervalSec(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button variant="ghost" onClick={() => setShowAddModal(false)}>
              Batal
            </Button>
            <Button
              onClick={() => addTarget.mutate()}
              disabled={addTarget.isPending || !name.trim() || !host.trim()}
            >
              {addTarget.isPending ? 'Memeriksa & Menyimpan...' : 'Simpan & Probe Target'}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTargetItem)}
        onClose={() => setDeleteTargetItem(null)}
        onConfirm={() => {
          if (deleteTargetItem) deleteTarget.mutate(deleteTargetItem.id);
        }}
        title="Hapus Target Latensi"
        description={`Yakin ingin menghapus target "${deleteTargetItem?.name || ''}" (${deleteTargetItem?.host || ''}) dari daftar pemantauan?`}
        confirmLabel="Hapus Target"
        loading={deleteTarget.isPending}
      />
    </div>
  );
}
