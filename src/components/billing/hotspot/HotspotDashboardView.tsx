import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Clock,
  RefreshCw,
  Ticket,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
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
  ErrorState,
  Panel,
  Select,
  StatCard,
  Tabs,
} from '../../ui';
import { formatBytes, formatRp, useHotspotRouters } from './HotspotShared';

interface DashboardResponse {
  kpis: {
    totalCreated: number;
    available: number;
    used: number;
    active: number;
    expired: number;
    disabled: number;
    totalRevenue: number;
    salesRevenue?: number;
    autoUsageRevenue?: number;
    totalSoldQty: number;
    salesQty?: number;
    autoUsageQty?: number;
    totalSalesTransactions: number;
    totalBytesIn: number;
    totalBytesOut: number;
  };
  charts: {
    daily: Array<{ label: string; revenue: number; count: number }>;
    weekly: Array<{ label: string; revenue: number; count: number }>;
    monthly: Array<{ label: string; revenue: number; count: number }>;
  };
  profileStats: Array<{
    profile_name: string;
    total: number;
    available: number;
    used: number;
    active: number;
    expired: number;
    revenue: number;
    sold_qty: number;
  }>;
  onlineUsers: Array<{
    username: string;
    address: string;
    macAddress: string;
    profile: string;
    uptime: string;
    bytesIn: number;
    bytesOut: number;
  }>;
  liveActiveError: string | null;
}

export function HotspotDashboardView() {
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const { data: routers = [] } = useHotspotRouters();
  const [routerId, setRouterId] = useState<string>('all');
  const [period, setPeriod] = useState<'today' | '7d' | '30d' | 'all'>('30d');
  const [chartScale, setChartScale] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [includeLive, setIncludeLive] = useState<boolean>(true);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['billing', 'hotspot', 'dashboard', routerId, period, includeLive],
    queryFn: () =>
      apiFetch<DashboardResponse>(
        `/api/billing/hotspot/dashboard?routerId=${routerId}&period=${period}&live=${includeLive ? '1' : '0'}`
      ),
    refetchInterval: 30000,
  });

  const kpis = data?.kpis;
  const chartRows =
    chartScale === 'weekly'
      ? data?.charts.weekly || []
      : chartScale === 'monthly'
        ? data?.charts.monthly || []
        : data?.charts.daily || [];

  return (
    <div className="space-y-5">
      {/* Header & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Dashboard Hotspot MikroTik
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Ringkasan voucher, pengguna aktif, trafik Hotspot, dan pendapatan penjualan
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={routerId}
            onChange={(e) => setRouterId(e.target.value)}
            className="w-48 text-xs py-1.5"
          >
            <option value="all">Semua Router MikroTik</option>
            {routers.map((r) => (
              <option key={r.id} value={String(r.id)}>
                {r.name} ({r.host})
              </option>
            ))}
          </Select>

          <Select
            value={period}
            onChange={(e) => setPeriod(e.target.value as typeof period)}
            className="w-36 text-xs py-1.5"
          >
            <option value="today">Hari Ini</option>
            <option value="7d">7 Hari Terakhir</option>
            <option value="30d">30 Hari Terakhir</option>
            <option value="all">Semua Periode</option>
          </Select>

          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#181226] text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={includeLive}
              onChange={(e) => setIncludeLive(e.target.checked)}
              className="accent-[#9333EA]"
            />
            <span>Sinkron Live MikroTik</span>
          </label>

          <Button variant="secondary" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Segarkan
          </Button>
        </div>
      </div>

      {data?.liveActiveError && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
          <span>Catatan koneksi MikroTik: {data.liveActiveError}</span>
          <Button variant="ghost" size="sm" onClick={() => setActiveNav('billing-set-mikrotik')}>
            Cek Router
          </Button>
        </div>
      )}

      {error && <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />}

      {/* KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <StatCard
          title="Total Voucher Dibuat"
          value={isLoading ? '...' : (kpis?.totalCreated ?? 0).toLocaleString('id-ID')}
          subtitle="Seluruh batch & user"
          tone="purple"
          icon={<Ticket className="h-5 w-5" />}
          onClick={() => setActiveNav('billing-hotspot-vouchers')}
        />
        <StatCard
          title="Voucher Tersedia"
          value={isLoading ? '...' : (kpis?.available ?? 0).toLocaleString('id-ID')}
          subtitle="Siap dijual / digunakan"
          tone="success"
          icon={<CheckCircle2 className="h-5 w-5" />}
          onClick={() => setActiveNav('billing-hotspot-vouchers')}
        />
        <StatCard
          title="Sudah Digunakan"
          value={isLoading ? '...' : ((kpis?.used ?? 0) + (kpis?.active ?? 0)).toLocaleString('id-ID')}
          subtitle="Aktif + riwayat pakai"
          tone="warning"
          icon={<Clock className="h-5 w-5" />}
        />
        <StatCard
          title="Kedaluwarsa"
          value={isLoading ? '...' : (kpis?.expired ?? 0).toLocaleString('id-ID')}
          subtitle={`Nonaktif: ${kpis?.disabled ?? 0}`}
          tone="danger"
          icon={<XCircle className="h-5 w-5" />}
        />
        <StatCard
          title="User Hotspot Aktif"
          value={isLoading ? '...' : (kpis?.active ?? 0).toLocaleString('id-ID')}
          subtitle="Sedang online"
          tone="info"
          icon={<Users className="h-5 w-5" />}
          onClick={() => setActiveNav('billing-hotspot-active')}
        />
        <StatCard
          title="Pendapatan Voucher"
          value={isLoading ? '...' : formatRp(kpis?.totalRevenue)}
          subtitle={
            (kpis?.salesRevenue ?? 0) > 0 && (kpis?.autoUsageRevenue ?? 0) > 0
              ? `Kasir ${formatRp(kpis?.salesRevenue)} · Auto ${formatRp(kpis?.autoUsageRevenue)}`
              : (kpis?.autoUsageQty ?? 0) > 0 && (kpis?.totalSalesTransactions ?? 0) === 0
                ? `${kpis?.autoUsageQty ?? 0} terpakai (otomatis harga profil)`
                : `${kpis?.totalSoldQty ?? 0} terjual · ${kpis?.totalSalesTransactions ?? 0} nota`
          }
          tone="pink"
          icon={<Wallet className="h-5 w-5" />}
          onClick={() => setActiveNav('billing-hotspot-sales')}
        />
      </div>

      {/* Traffic & Sales Row */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <ChartCard
          className="xl:col-span-2"
          title="Statistik Penjualan Voucher"
          subtitle="Gabungan transaksi kasir & voucher terpakai otomatis (terpisah dari tagihan langganan)"
          heightClass="h-72"
          actions={
            <Tabs
              value={chartScale}
              onChange={(v) => setChartScale(v as typeof chartScale)}
              items={[
                { id: 'daily', label: 'Harian' },
                { id: 'weekly', label: 'Mingguan' },
                { id: 'monthly', label: 'Bulanan' },
              ]}
            />
          }
        >
          {chartRows.length === 0 ? (
            <EmptyState
              title="Belum ada transaksi penjualan voucher"
              description="Catat penjualan voucher pertama melalui menu Penjualan Voucher."
              action={
                <Button size="sm" onClick={() => setActiveNav('billing-hotspot-sales')}>
                  Buka Kasir Voucher
                </Button>
              }
            />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartRows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(147,51,234,0.12)" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} />
                <Tooltip
                  formatter={(value: unknown, name: unknown) =>
                    name === 'revenue'
                      ? [formatRp(Number(value)), 'Pendapatan']
                      : [String(value), 'Jumlah Voucher']
                  }
                />
                <Bar dataKey="revenue" name="revenue" fill="#9333EA" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>

        <Panel className="p-5 flex flex-col justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">
              Trafik & Aksi Cepat Hotspot
            </h3>
            <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
              Akumulasi trafik upload & download sesi Hotspot
            </p>
          </div>

          <div className="space-y-3">
            <div className="p-3.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <ArrowDownToLine className="h-4 w-4 text-[#16A34A]" />
                <span className="text-xs font-medium">Total Download (RX Client)</span>
              </div>
              <span className="font-mono font-bold text-sm tabular-nums">{formatBytes(kpis?.totalBytesOut)}</span>
            </div>
            <div className="p-3.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <ArrowUpFromLine className="h-4 w-4 text-[#9333EA]" />
                <span className="text-xs font-medium">Total Upload (TX Client)</span>
              </div>
              <span className="font-mono font-bold text-sm tabular-nums">{formatBytes(kpis?.totalBytesIn)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <Button variant="primary" size="sm" onClick={() => setActiveNav('billing-hotspot-generator')}>
              Generate Voucher
            </Button>
            <Button variant="pink" size="sm" onClick={() => setActiveNav('billing-hotspot-sales')}>
              Jual Voucher
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-hotspot-profiles')}>
              Profil Hotspot
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-hotspot-active')}>
              Monitor Aktif
            </Button>
          </div>
        </Panel>
      </div>

      {/* Bottom Row: Online Users + Usage by Profile */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold">Pengguna Sedang Online</h3>
              <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                Data sesi aktif dari /ip/hotspot/active
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setActiveNav('billing-hotspot-active')}>
              Lihat Semua
            </Button>
          </div>

          {!data?.onlineUsers?.length ? (
            <EmptyState
              icon={<Activity className="h-6 w-6 text-[#9333EA]" />}
              title="Belum ada user Hotspot yang online"
              description="Aktifkan sinkron live MikroTik atau tunggu pelanggan login."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83] dark:text-[#9D8FB5]">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Username</th>
                    <th className="text-left px-4 py-2.5 font-medium">IP / MAC</th>
                    <th className="text-left px-4 py-2.5 font-medium">Profil</th>
                    <th className="text-right px-4 py-2.5 font-medium">Uptime</th>
                    <th className="text-right px-4 py-2.5 font-medium">DL / UL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                  {data.onlineUsers.map((u, i) => (
                    <tr key={`${u.username}-${i}`} className="hover:bg-[#F7F5FA]/60 dark:hover:bg-[#241B38]/40">
                      <td className="px-4 py-2.5 font-mono font-semibold">{u.username}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">
                        <div>{u.address || '-'}</div>
                        <div className="text-[#766B83]">{u.macAddress || ''}</div>
                      </td>
                      <td className="px-4 py-2.5">{u.profile}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{u.uptime}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatBytes(u.bytesOut)} / {formatBytes(u.bytesIn)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold">Statistik Penggunaan per Profil</h3>
              <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                Stok tersedia, pemakaian, dan pendapatan per profil Hotspot
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setActiveNav('billing-hotspot-reports')}>
              Laporan Lengkap
            </Button>
          </div>

          {!data?.profileStats?.length ? (
            <EmptyState
              title="Belum ada data profil"
              description="Sinkronkan profil MikroTik dan generate voucher untuk melihat statistik."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83] dark:text-[#9D8FB5]">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Profil</th>
                    <th className="text-right px-4 py-2.5 font-medium">Total</th>
                    <th className="text-right px-4 py-2.5 font-medium">Tersedia</th>
                    <th className="text-right px-4 py-2.5 font-medium">Dipakai</th>
                    <th className="text-right px-4 py-2.5 font-medium">Terjual</th>
                    <th className="text-right px-4 py-2.5 font-medium">Pendapatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                  {data.profileStats.map((p) => (
                    <tr key={p.profile_name} className="hover:bg-[#F7F5FA]/60 dark:hover:bg-[#241B38]/40">
                      <td className="px-4 py-2.5 font-semibold">{p.profile_name}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{p.total}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#16A34A]">{p.available}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#2563EB]">{p.used + p.active}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{p.sold_qty}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">{formatRp(p.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
