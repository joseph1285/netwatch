import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Download, History, Terminal } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../../../lib/api';
import { useAppStore } from '../../../store/authStore';
import {
  Button,
  ChartCard,
  EmptyState,
  Panel,
  Select,
  StatCard,
  Tabs,
  useToast,
} from '../../ui';
import { formatDateTimeId, formatRp, useHotspotRouters } from './HotspotShared';

interface ReportsResponse {
  summary: {
    vouchersCreated: number;
    vouchersSold: number;
    vouchersUsed: number;
    vouchersExpired: number;
    totalRevenue: number;
    transactionsCount: number;
  };
  salesByProfile: Array<{ profile_name: string; qty: number; revenue: number; tx_count: number }>;
  salesByOperator: Array<{ operator: string; qty: number; revenue: number; tx_count: number }>;
  revenueDaily: Array<{ date: string; revenue: number; qty: number }>;
  revenueMonthly: Array<{ month: string; revenue: number; qty: number }>;
  recentSales: Array<{
    id: number;
    sale_number: string;
    profile_name: string;
    quantity: number;
    total_amount: number;
    payment_method: string;
    sold_by: string;
    sold_at: string;
  }>;
  history: Array<{
    id: number;
    router_name: string;
    event_type: string;
    username: string;
    profile_name: string;
    ip_address: string;
    mac_address: string;
    summary: string;
    actor_username: string;
    created_at: string;
  }>;
}

interface ApiLogRow {
  id: number;
  router_name: string;
  command: string;
  status: string;
  duration_ms: number;
  error_message: string;
  actor_username: string;
  created_at: string;
}

export function HotspotReportsView() {
  const { toast } = useToast();
  const token = useAppStore((s) => s.token);
  const { data: routers = [] } = useHotspotRouters();
  const [routerId, setRouterId] = useState<string>('all');
  const [period, setPeriod] = useState<'today' | '7d' | '30d' | 'all'>('30d');
  const [eventType, setEventType] = useState<string>('all');
  const [tab, setTab] = useState<'summary' | 'operators' | 'history' | 'apilogs'>('summary');

  const { data, isLoading } = useQuery({
    queryKey: ['billing', 'hotspot', 'reports', routerId, period, eventType],
    queryFn: () =>
      apiFetch<ReportsResponse>(
        `/api/billing/hotspot/reports?routerId=${routerId}&period=${period}&eventType=${eventType}`
      ),
  });

  const { data: apiLogs = [] } = useQuery({
    queryKey: ['billing', 'hotspot', 'api-logs', routerId],
    queryFn: () =>
      apiFetch<ApiLogRow[]>(`/api/billing/hotspot/api-logs${routerId !== 'all' ? `?routerId=${routerId}` : ''}`),
    enabled: tab === 'apilogs',
  });

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    const url = `/api/billing/hotspot/reports/export?format=${format}&routerId=${routerId}`;
    const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) {
      toast({ tone: 'error', title: 'Gagal Ekspor Laporan', message: `HTTP ${res.status}` });
      return;
    }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `laporan-hotspot.${format}`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const sum = data?.summary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Laporan &amp; Riwayat Hotspot
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Rekapitulasi penjualan, kinerja profil &amp; operator, riwayat login/disconnect, serta log API MikroTik
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={routerId} onChange={(e) => setRouterId(e.target.value)} className="w-44 text-xs py-1.5">
            <option value="all">Semua Router</option>
            {routers.map((r) => (
              <option key={r.id} value={String(r.id)}>
                {r.name}
              </option>
            ))}
          </Select>

          <Select value={period} onChange={(e) => setPeriod(e.target.value as typeof period)} className="w-36 text-xs py-1.5">
            <option value="today">Hari Ini</option>
            <option value="7d">7 Hari</option>
            <option value="30d">30 Hari</option>
            <option value="all">Semua Waktu</option>
          </Select>

          <Button variant="secondary" size="sm" onClick={() => void handleExport('xlsx')}>
            <Download className="h-3.5 w-3.5" /> Excel
          </Button>
          <Button variant="primary" size="sm" onClick={() => void handleExport('pdf')}>
            <Download className="h-3.5 w-3.5" /> PDF
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <StatCard title="Voucher Dibuat" value={isLoading ? '...' : sum?.vouchersCreated ?? 0} tone="purple" />
        <StatCard title="Voucher Terjual" value={isLoading ? '...' : sum?.vouchersSold ?? 0} tone="pink" />
        <StatCard title="Voucher Dipakai" value={isLoading ? '...' : sum?.vouchersUsed ?? 0} tone="info" />
        <StatCard title="Kedaluwarsa" value={isLoading ? '...' : sum?.vouchersExpired ?? 0} tone="danger" />
        <StatCard
          title="Total Pendapatan"
          value={isLoading ? '...' : formatRp(sum?.totalRevenue)}
          subtitle={`${sum?.transactionsCount ?? 0} transaksi`}
          tone="success"
        />
      </div>

      <Tabs
        value={tab}
        onChange={(v) => setTab(v as typeof tab)}
        items={[
          { id: 'summary', label: 'Per Profil & Pendapatan', icon: <BarChart3 className="h-3.5 w-3.5" /> },
          { id: 'operators', label: 'Per Operator & Bulanan' },
          { id: 'history', label: 'Riwayat Aktivitas Hotspot', icon: <History className="h-3.5 w-3.5" /> },
          { id: 'apilogs', label: 'Log API MikroTik', icon: <Terminal className="h-3.5 w-3.5" /> },
        ]}
      />

      {tab === 'summary' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <ChartCard title="Pendapatan Harian Voucher" heightClass="h-72">
            {!data?.revenueDaily?.length ? (
              <EmptyState title="Belum ada penjualan pada periode ini" description="Data grafik akan terisi setelah transaksi penjualan dicatat." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.revenueDaily}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(147,51,234,0.12)" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} />
                  <Tooltip formatter={(val: unknown) => [formatRp(Number(val)), 'Pendapatan']} />
                  <Bar dataKey="revenue" fill="#9333EA" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <Panel className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D]">
              <h3 className="text-sm font-semibold">Penjualan per Profil Hotspot</h3>
            </div>
            {!data?.salesByProfile?.length ? (
              <EmptyState title="Belum ada penjualan profil" description="Belum ada data penjualan voucher per profil." />
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83]">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Profil</th>
                    <th className="text-right px-4 py-2.5 font-medium">Nota</th>
                    <th className="text-right px-4 py-2.5 font-medium">Qty Terjual</th>
                    <th className="text-right px-4 py-2.5 font-medium">Pendapatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                  {data.salesByProfile.map((p) => (
                    <tr key={p.profile_name}>
                      <td className="px-4 py-2.5 font-semibold">{p.profile_name}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{p.tx_count}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{p.qty}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold">{formatRp(p.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </div>
      )}

      {tab === 'operators' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Panel className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D]">
              <h3 className="text-sm font-semibold">Penjualan per Operator / Kasir</h3>
            </div>
            {!data?.salesByOperator?.length ? (
              <EmptyState title="Belum ada data operator" description="Catat transaksi penjualan voucher terlebih dahulu." />
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83]">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Operator / Kasir</th>
                    <th className="text-right px-4 py-2.5 font-medium">Transaksi</th>
                    <th className="text-right px-4 py-2.5 font-medium">Voucher</th>
                    <th className="text-right px-4 py-2.5 font-medium">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                  {data.salesByOperator.map((o) => (
                    <tr key={o.operator}>
                      <td className="px-4 py-2.5 font-semibold">{o.operator}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{o.tx_count}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{o.qty}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold">{formatRp(o.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>

          <Panel className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D]">
              <h3 className="text-sm font-semibold">Pendapatan Bulanan Voucher</h3>
            </div>
            {!data?.revenueMonthly?.length ? (
              <EmptyState title="Belum ada rekap bulanan" description="Data bulanan akan tampil setelah ada transaksi." />
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83]">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Bulan</th>
                    <th className="text-right px-4 py-2.5 font-medium">Voucher Terjual</th>
                    <th className="text-right px-4 py-2.5 font-medium">Total Pendapatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                  {data.revenueMonthly.map((m) => (
                    <tr key={m.month}>
                      <td className="px-4 py-2.5 font-mono font-semibold">{m.month}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{m.qty}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold">{formatRp(m.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </div>
      )}

      {tab === 'history' && (
        <Panel className="overflow-hidden">
          <div className="px-5 py-3 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Riwayat Login, Disconnect &amp; Perubahan User</h3>
            <Select value={eventType} onChange={(e) => setEventType(e.target.value)} className="w-48 text-xs py-1.5">
              <option value="all">Semua Aktivitas</option>
              <option value="login">Login User</option>
              <option value="disconnect">Disconnect Sesi</option>
              <option value="user_change">Perubahan User</option>
              <option value="generate">Generate Voucher</option>
              <option value="sale">Penjualan Voucher</option>
              <option value="reset">Reset Voucher</option>
              <option value="delete">Hapus Voucher</option>
              <option value="profile_change">Perubahan Profil</option>
              <option value="sync">Sinkronisasi MikroTik</option>
            </Select>
          </div>
          {!data?.history?.length ? (
            <EmptyState title="Belum ada riwayat aktivitas" description="Aktivitas login, disconnect, generate, dan penjualan akan tercatat otomatis." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83]">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Waktu</th>
                    <th className="text-left px-4 py-2.5 font-medium">Tipe</th>
                    <th className="text-left px-4 py-2.5 font-medium">Ringkasan</th>
                    <th className="text-left px-4 py-2.5 font-medium">Router</th>
                    <th className="text-left px-4 py-2.5 font-medium">Aktor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                  {data.history.map((h) => (
                    <tr key={h.id}>
                      <td className="px-4 py-2.5 text-[11px] text-[#766B83] whitespace-nowrap">{formatDateTimeId(h.created_at)}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">{h.event_type}</td>
                      <td className="px-4 py-2.5">{h.summary}</td>
                      <td className="px-4 py-2.5 text-[11px]">{h.router_name || '-'}</td>
                      <td className="px-4 py-2.5 text-[11px]">{h.actor_username}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {tab === 'apilogs' && (
        <Panel className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D]">
            <h3 className="text-sm font-semibold">Log Aktivitas API MikroTik Hotspot</h3>
          </div>
          {apiLogs.length === 0 ? (
            <EmptyState title="Belum ada log API MikroTik" description="Setiap perintah RouterOS API Hotspot tercatat di sini." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83]">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Waktu</th>
                    <th className="text-left px-4 py-2.5 font-medium">Router</th>
                    <th className="text-left px-4 py-2.5 font-medium">Perintah API</th>
                    <th className="text-right px-4 py-2.5 font-medium">Durasi</th>
                    <th className="text-left px-4 py-2.5 font-medium">Status</th>
                    <th className="text-left px-4 py-2.5 font-medium">Catatan / Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                  {apiLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 text-[11px] text-[#766B83] whitespace-nowrap">{formatDateTimeId(l.created_at)}</td>
                      <td className="px-4 py-2.5">{l.router_name || '-'}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">{l.command}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{l.duration_ms} ms</td>
                      <td className={`px-4 py-2.5 font-semibold ${l.status === 'success' ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                        {l.status === 'success' ? 'Berhasil' : 'Gagal'}
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-[#DC2626]">{l.error_message || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
