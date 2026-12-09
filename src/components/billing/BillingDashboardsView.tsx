import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  Users,
  Receipt,
  Wallet,
  ShieldAlert,
  Router,
  MessageSquare,
  Radio,
  Play,
  ArrowRight,
  RefreshCw,
  UserCheck,
  Clock,
  WifiOff,
  Banknote,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatPeriodeIndo, formatRupiah, formatTanggalIndo } from '../../lib/billingFormat';
import { useAppStore } from '../../store/authStore';
import { Button, ChartCard, Input, Panel, StatCard, useToast } from '../ui';
import { BillingStatusBadge } from './BillingStatus';
import { useBranding } from '../../lib/useBranding';

interface DashboardData {
  period: string;
  customers: {
    total: number;
    active: number;
    unpaid: number;
    isolated: number;
    offline: number;
  };
  billing: {
    invoicesThisMonth: number;
    billedThisMonth: number;
    unpaidTotalAll: number;
    paidInvoicesMonth: number;
    unpaidInvoicesMonth: number;
    overdueInvoicesMonth: number;
    paymentsCountMonth: number;
    revenueMonth: number;
    expensesMonth: number;
  };
  charts: {
    monthlyRevenue: Array<{ month: string; revenue: number; payments: number }>;
    customerGrowth: Array<{ month: string; new_customers: number }>;
  };
  integrations: {
    mikrotik: {
      totalRouters: number;
      onlineRouters: number;
      routers: Array<{
        id: number;
        name: string;
        host: string;
        api_port: number;
        status: string;
        identity: string;
        last_error: string;
      }>;
    };
    whatsapp: {
      status: string;
      provider: string;
      phoneNumber: string;
      displayName: string;
      lastError: string;
    };
    radius: {
      enabled: boolean;
      host: string;
      authPort: number;
      reachable: boolean;
      totalAccounts: number;
      onlineAccounts: number;
    };
  };
  recentPayments: Array<{
    id: number;
    payment_number: string;
    payment_method: string;
    total_paid: number;
    status: string;
    paid_at: string;
    customer_id: number;
    customer_name: string;
    customer_code: string;
  }>;
  approachingDue: Array<{
    invoice_id: number;
    invoice_number: string;
    due_date: string;
    remaining_amount: number;
    customer_id: number;
    full_name: string;
    area: string;
  }>;
  overdueCustomers: Array<{
    invoice_id: number;
    invoice_number: string;
    due_date: string;
    remaining_amount: number;
    customer_id: number;
    full_name: string;
    customer_status: string;
    area: string;
  }>;
  systemAlerts: Array<{
    id: number;
    title: string;
    message: string;
    severity: string;
    triggered_at: string;
    device_name: string | null;
  }>;
}

export function BillingDashboardsView({ mode }: { mode: 'utama' | 'billing' }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const openCustomerDetail = useAppStore((s) => s.openCustomerDetail);
  const openInvoiceDetail = useAppStore((s) => s.openInvoiceDetail);
  const theme = useAppStore((s) => s.theme);
  const branding = useBranding();

  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['billing-dashboard', period],
    queryFn: () => apiFetch<DashboardData>(`/api/billing/dashboard?period=${encodeURIComponent(period)}`),
    refetchInterval: 15000,
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ createdCount: number; skippedDuplicate: number }>('/api/billing/invoices/generate', {
        method: 'POST',
        body: JSON.stringify({ period, sendWhatsapp: false }),
      }),
    onSuccess: (res) => {
      toast({
        title: `Generate invoice ${formatPeriodeIndo(period)} selesai`,
        description: `${res.createdCount} dibuat, ${res.skippedDuplicate} duplikat dilewati.`,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
    },
  });

  const isolirMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ checked: number; isolatedCount: number }>('/api/billing/isolir/run', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (res) => {
      toast({
        title: 'Auto-isolir selesai dijalankan',
        description: `${res.checked} diperiksa, ${res.isolatedCount} diisolir.`,
        variant: 'warning',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
    },
  });

  const c = data?.customers ?? { total: 0, active: 0, unpaid: 0, isolated: 0, offline: 0 };
  const b = data?.billing ?? {
    invoicesThisMonth: 0,
    billedThisMonth: 0,
    unpaidTotalAll: 0,
    paidInvoicesMonth: 0,
    unpaidInvoicesMonth: 0,
    overdueInvoicesMonth: 0,
    paymentsCountMonth: 0,
    revenueMonth: 0,
    expensesMonth: 0,
  };

  const collectionPct =
    b.billedThisMonth > 0 ? Math.min(100, Math.round((b.revenueMonth / b.billedThisMonth) * 100)) : 0;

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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
            {mode === 'utama' ? `Ringkasan Bisnis — ${branding.isp_name}` : `${branding.billing_title} & Penagihan`}
          </h1>
          <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5">
            Periode aktif: {formatPeriodeIndo(period)} · Data langsung dari database &amp; integrasi operasional
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="month"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            className="w-40 py-1.5 text-xs"
          />
          <Button variant="secondary" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Segarkan
          </Button>
          {mode === 'billing' && (
            <>
              <Button
                size="sm"
                onClick={() => generateMutation.mutate()}
                disabled={generateMutation.isPending}
              >
                <Receipt className="h-3.5 w-3.5" />
                {generateMutation.isPending ? 'Memproses...' : 'Generate Invoice'}
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => isolirMutation.mutate()}
                disabled={isolirMutation.isPending}
              >
                <Play className="h-3.5 w-3.5" />
                {isolirMutation.isPending ? 'Menjalankan...' : 'Jalankan Isolir'}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* KPI Pelanggan */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <StatCard
          label="Total Pelanggan"
          value={isLoading ? '...' : c.total}
          hint="Terdaftar di sistem"
          icon={<Users className="h-4 w-4" />}
          accent="purple"
        />
        <StatCard
          label="Pelanggan Aktif"
          value={isLoading ? '...' : c.active}
          hint="Layanan berjalan normal"
          icon={<UserCheck className="h-4 w-4" />}
          accent="success"
        />
        <StatCard
          label="Belum Membayar"
          value={isLoading ? '...' : c.unpaid}
          hint="Memiliki sisa tagihan"
          icon={<Clock className="h-4 w-4" />}
          accent="warning"
        />
        <StatCard
          label="Pelanggan Terisolir"
          value={isLoading ? '...' : c.isolated}
          hint="Akses dibatasi otomatis"
          icon={<ShieldAlert className="h-4 w-4" />}
          accent="danger"
        />
        <StatCard
          label="Pelanggan Offline"
          value={isLoading ? '...' : c.offline}
          hint="Sinkronisasi router"
          icon={<WifiOff className="h-4 w-4" />}
          accent="pink"
        />
      </div>

      {/* KPI Keuangan & Invoice */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Invoice Bulan Ini"
          value={b.invoicesThisMonth}
          hint={`Total tagihan: ${formatRupiah(b.billedThisMonth)}`}
          icon={<Receipt className="h-4 w-4" />}
          accent="purple"
        />
        <StatCard
          label="Piutang Belum Dibayar"
          value={formatRupiah(b.unpaidTotalAll)}
          hint={`Terlambat bulan ini: ${b.overdueInvoicesMonth} invoice`}
          icon={<ShieldAlert className="h-4 w-4" />}
          accent="danger"
        />
        <StatCard
          label="Pembayaran Bulan Ini"
          value={b.paymentsCountMonth}
          hint={`Invoice lunas bulan ini: ${b.paidInvoicesMonth}`}
          icon={<Wallet className="h-4 w-4" />}
          accent="info"
        />
        <StatCard
          label="Pendapatan Bulan Ini"
          value={formatRupiah(b.revenueMonth)}
          hint={`Rasio tagih ${collectionPct}% · Keluar ${formatRupiah(b.expensesMonth)}`}
          icon={<Banknote className="h-4 w-4" />}
          accent="success"
        />
      </div>

      {/* Status Integrasi: MikroTik, WhatsApp, RADIUS */}
      {mode === 'utama' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Panel className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm text-[#241B32] dark:text-slate-100">
                <span className="h-8 w-8 rounded-xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] flex items-center justify-center">
                  <Router className="h-4 w-4" />
                </span>
                <span>Koneksi MikroTik</span>
              </div>
              <button
                onClick={() => setActiveNav('billing-set-mikrotik')}
                className="text-xs font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer"
              >
                Kelola
              </button>
            </div>
            <div className="text-xs text-[#766B83] dark:text-slate-400 font-mono tabular-nums">
              {data?.integrations.mikrotik.onlineRouters || 0} / {data?.integrations.mikrotik.totalRouters || 0} Router Online
            </div>
            <div className="space-y-1.5">
              {(data?.integrations.mikrotik.routers || []).slice(0, 3).map((r) => (
                <div key={r.id} className="flex items-center justify-between text-xs border-t border-[#F1ECF7] dark:border-[#2C2240] pt-1.5">
                  <span className="truncate font-medium">{r.name} ({r.host}:{r.api_port})</span>
                  <BillingStatusBadge status={r.status} />
                </div>
              ))}
              {(!data?.integrations.mikrotik.routers || data.integrations.mikrotik.routers.length === 0) && (
                <div className="text-xs text-[#766B83] dark:text-slate-400">Belum ada router MikroTik ditambahkan.</div>
              )}
            </div>
          </Panel>

          <Panel className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm text-[#241B32] dark:text-slate-100">
                <span className="h-8 w-8 rounded-xl bg-[#DCFCE7] dark:bg-[#16A34A]/20 text-[#16A34A] flex items-center justify-center">
                  <MessageSquare className="h-4 w-4" />
                </span>
                <span>Koneksi WhatsApp</span>
              </div>
              <button
                onClick={() => setActiveNav('billing-set-whatsapp')}
                className="text-xs font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer"
              >
                Pengaturan WA
              </button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#766B83] dark:text-slate-400">
                Adapter: {data?.integrations.whatsapp.provider === 'cloud_api' ? 'WhatsApp Business API' : 'Baileys Web'}
              </span>
              <BillingStatusBadge status={data?.integrations.whatsapp.status || 'disconnected'} />
            </div>
            <div className="text-xs text-[#241B32] dark:text-slate-300 truncate">
              Akun: {data?.integrations.whatsapp.displayName} {data?.integrations.whatsapp.phoneNumber ? `(${data.integrations.whatsapp.phoneNumber})` : ''}
            </div>
          </Panel>

          <Panel className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm text-[#241B32] dark:text-slate-100">
                <span className="h-8 w-8 rounded-xl bg-[#FCE7F3] dark:bg-[#EC4899]/20 text-[#EC4899] flex items-center justify-center">
                  <Radio className="h-4 w-4" />
                </span>
                <span>Koneksi FreeRADIUS</span>
              </div>
              <button
                onClick={() => setActiveNav('billing-set-radius')}
                className="text-xs font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer"
              >
                Kelola
              </button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#766B83] dark:text-slate-400 font-mono">
                {data?.integrations.radius.host}:{data?.integrations.radius.authPort}
              </span>
              <BillingStatusBadge
                status={
                  !data?.integrations.radius.enabled
                    ? 'inactive'
                    : data.integrations.radius.reachable
                      ? 'online'
                      : 'offline'
                }
              />
            </div>
            <div className="text-xs text-[#766B83] dark:text-slate-400 font-mono tabular-nums">
              Akun tersinkron: {data?.integrations.radius.totalAccounts || 0} · Sesi aktif: {data?.integrations.radius.onlineAccounts || 0}
            </div>
          </Panel>
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard
          title="Grafik Pendapatan Bulanan (IDR)"
          subtitle="Pembayaran terverifikasi per bulan"
          heightClass="h-64"
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data?.charts.monthlyRevenue || []}>
              <defs>
                <linearGradient id="billingRevGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#9333EA" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#9333EA" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
              <XAxis dataKey="month" stroke={axisColor} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis
                stroke={axisColor}
                tick={{ fontSize: 11 }}
                tickFormatter={(v) => `${Math.round(Number(v) / 1000)}rb`}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip contentStyle={tooltipStyle} formatter={(val: unknown) => formatRupiah(Number(val))} />
              <Area
                type="monotone"
                dataKey="revenue"
                name="Pendapatan"
                stroke="#9333EA"
                strokeWidth={2.5}
                fill="url(#billingRevGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title="Grafik Pertumbuhan Pelanggan"
          subtitle="Pelanggan baru per bulan"
          heightClass="h-64"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data?.charts.customerGrowth || []}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
              <XAxis dataKey="month" stroke={axisColor} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis allowDecimals={false} stroke={axisColor} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="new_customers" name="Pelanggan Baru" fill="#EC4899" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* Tables: Pembayaran Terbaru, Terlambat, Akan Jatuh Tempo, Gangguan Sistem */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
              Aktivitas Pembayaran Terbaru
            </h3>
            <button
              onClick={() => setActiveNav('billing-payments')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer"
            >
              Semua Pembayaran <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                  <th className="py-2 text-left font-semibold">Pelanggan</th>
                  <th className="py-2 text-left font-semibold">Metode</th>
                  <th className="py-2 text-right font-semibold">Nominal</th>
                  <th className="py-2 text-right font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {(data?.recentPayments || []).map((py) => (
                  <tr key={py.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60">
                    <td className="py-2.5">
                      <button
                        onClick={() => openCustomerDetail(py.customer_id)}
                        className="font-semibold text-left hover:text-[#9333EA] cursor-pointer"
                      >
                        {py.customer_name}
                      </button>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono">
                        {py.payment_number} · {formatTanggalIndo(py.paid_at)}
                      </div>
                    </td>
                    <td className="py-2.5 uppercase font-mono">{py.payment_method}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-semibold">
                      {formatRupiah(py.total_paid)}
                    </td>
                    <td className="py-2.5 text-right">
                      <BillingStatusBadge status={py.status} />
                    </td>
                  </tr>
                ))}
                {(data?.recentPayments || []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-[#766B83] dark:text-slate-400">
                      Belum ada transaksi pembayaran tercatat.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
              Pelanggan Terlambat Membayar
            </h3>
            <button
              onClick={() => setActiveNav('billing-invoices')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer"
            >
              Lihat Invoice <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                  <th className="py-2 text-left font-semibold">Pelanggan</th>
                  <th className="py-2 text-left font-semibold">Jatuh Tempo</th>
                  <th className="py-2 text-right font-semibold">Sisa Tagihan</th>
                  <th className="py-2 text-right font-semibold">Layanan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {(data?.overdueCustomers || []).map((ov) => (
                  <tr key={ov.invoice_id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60">
                    <td className="py-2.5">
                      <button
                        onClick={() => openCustomerDetail(ov.customer_id)}
                        className="font-semibold hover:text-[#9333EA] cursor-pointer"
                      >
                        {ov.full_name}
                      </button>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono">
                        <button onClick={() => openInvoiceDetail(ov.invoice_id)} className="hover:underline cursor-pointer">
                          {ov.invoice_number}
                        </button>
                        {' · '}{ov.area}
                      </div>
                    </td>
                    <td className="py-2.5 font-mono">{formatTanggalIndo(ov.due_date)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-[#DC2626] dark:text-rose-400 font-semibold">
                      {formatRupiah(ov.remaining_amount)}
                    </td>
                    <td className="py-2.5 text-right">
                      <BillingStatusBadge status={ov.customer_status} />
                    </td>
                  </tr>
                ))}
                {(data?.overdueCustomers || []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-[#766B83] dark:text-slate-400">
                      Tidak ada pelanggan terlambat bayar saat ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5 space-y-3">
          <h3 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
            Pelanggan Akan Jatuh Tempo (5 Hari ke Depan)
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                  <th className="py-2 text-left font-semibold">Pelanggan</th>
                  <th className="py-2 text-left font-semibold">Jatuh Tempo</th>
                  <th className="py-2 text-right font-semibold">Tagihan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {(data?.approachingDue || []).map((row) => (
                  <tr key={row.invoice_id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60">
                    <td className="py-2.5">
                      <button
                        onClick={() => openCustomerDetail(row.customer_id)}
                        className="font-semibold hover:text-[#9333EA] cursor-pointer"
                      >
                        {row.full_name}
                      </button>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono">
                        {row.invoice_number} · {row.area}
                      </div>
                    </td>
                    <td className="py-2.5 font-mono">{formatTanggalIndo(row.due_date)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-semibold">
                      {formatRupiah(row.remaining_amount)}
                    </td>
                  </tr>
                ))}
                {(data?.approachingDue || []).length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-[#766B83] dark:text-slate-400">
                      Tidak ada tagihan mendekati jatuh tempo dalam 5 hari ke depan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#F59E0B]" />
              <h3 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
                Notifikasi Gangguan Sistem
              </h3>
            </div>
            <button
              onClick={() => setActiveNav('alerts')}
              className="text-xs font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer"
            >
              Buka NOC Alerts
            </button>
          </div>
          <div className="space-y-2">
            {(data?.systemAlerts || []).map((al) => (
              <div
                key={al.id}
                className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3 text-xs"
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>{al.title}</span>
                  <BillingStatusBadge status={al.severity} />
                </div>
                <div className="text-[#766B83] dark:text-slate-400 mt-1">
                  {al.device_name ? `${al.device_name} · ` : ''}{al.message}
                </div>
              </div>
            ))}
            {(data?.systemAlerts || []).length === 0 && (
              <div className="py-6 text-center text-xs text-[#766B83] dark:text-slate-400">
                Tidak ada gangguan sistem aktif saat ini.
              </div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
