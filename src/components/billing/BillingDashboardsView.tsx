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
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatPeriodeIndo, formatRupiah, formatTanggalIndo } from '../../lib/billingFormat';
import { useAppStore } from '../../store/authStore';
import { Button, Input, Panel } from '../ui';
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
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const openCustomerDetail = useAppStore((s) => s.openCustomerDetail);
  const openInvoiceDetail = useAppStore((s) => s.openInvoiceDetail);
  const branding = useBranding();

  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [actionNotice, setActionNotice] = useState('');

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
      setActionNotice(
        `Generate invoice periode ${formatPeriodeIndo(period)} selesai: ${res.createdCount} dibuat, ${res.skippedDuplicate} duplikat dilewati.`
      );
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
      setActionNotice(`Pemeriksaan auto-isolir selesai: ${res.checked} diperiksa, ${res.isolatedCount} diisolir.`);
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            {mode === 'utama' ? `Dashboard Utama — ${branding.isp_name}` : `${branding.billing_title} & Penagihan`}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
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

      {actionNotice && (
        <div className="rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 px-4 py-2.5 text-xs text-sky-800 dark:text-sky-200 flex items-center justify-between">
          <span>{actionNotice}</span>
          <button onClick={() => setActionNotice('')} className="underline ml-3 cursor-pointer">
            Tutup
          </button>
        </div>
      )}

      {/* KPI Pelanggan */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <Panel className="p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Total Pelanggan</span>
            <Users className="h-4 w-4 text-sky-500" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums">{isLoading ? '...' : c.total}</div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Terdaftar di sistem</div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Pelanggan Aktif</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {isLoading ? '...' : c.active}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Layanan normal berjalan</div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Belum Membayar</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {isLoading ? '...' : c.unpaid}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Memiliki sisa tagihan</div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Pelanggan Terisolir</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            {isLoading ? '...' : c.isolated}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Akses dibatasi otomatis</div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Pelanggan Offline</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-700 dark:text-slate-300">
            {isLoading ? '...' : c.offline}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Berdasarkan sinkronisasi router</div>
        </Panel>
      </div>

      {/* KPI Keuangan & Invoice */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Panel className="p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Invoice Bulan Ini</span>
            <Receipt className="h-4 w-4 text-blue-500" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums">{b.invoicesThisMonth}</div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Total tagihan: {formatRupiah(b.billedThisMonth)}
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Tagihan Belum Dibayar</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            {formatRupiah(b.unpaidTotalAll)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Terlambat bulan ini: {b.overdueInvoicesMonth} invoice
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Pembayaran Bulan Ini</span>
            <Wallet className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums">{b.paymentsCountMonth}</div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Invoice lunas bulan ini: {b.paidInvoicesMonth}
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Pendapatan Bulan Berjalan</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatRupiah(b.revenueMonth)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Rasio penagihan: {collectionPct}% · Kas keluar: {formatRupiah(b.expensesMonth)}
          </div>
        </Panel>
      </div>

      {/* Status Integrasi: MikroTik, WhatsApp, RADIUS */}
      {mode === 'utama' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Panel className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <Router className="h-4 w-4 text-sky-500" />
                <span>Koneksi MikroTik</span>
              </div>
              <button
                onClick={() => setActiveNav('billing-set-mikrotik')}
                className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                Kelola
              </button>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {data?.integrations.mikrotik.onlineRouters || 0} / {data?.integrations.mikrotik.totalRouters || 0} Router Online
            </div>
            <div className="space-y-1.5">
              {(data?.integrations.mikrotik.routers || []).slice(0, 3).map((r) => (
                <div key={r.id} className="flex items-center justify-between text-xs border-t border-slate-100 dark:border-slate-800 pt-1.5">
                  <span className="truncate font-medium">{r.name} ({r.host}:{r.api_port})</span>
                  <BillingStatusBadge status={r.status} />
                </div>
              ))}
              {(!data?.integrations.mikrotik.routers || data.integrations.mikrotik.routers.length === 0) && (
                <div className="text-xs text-slate-500 dark:text-slate-400">Belum ada router MikroTik ditambahkan.</div>
              )}
            </div>
          </Panel>

          <Panel className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <MessageSquare className="h-4 w-4 text-emerald-500" />
                <span>Koneksi WhatsApp</span>
              </div>
              <button
                onClick={() => setActiveNav('billing-set-whatsapp')}
                className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                Pengaturan WA
              </button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                Adapter: {data?.integrations.whatsapp.provider === 'cloud_api' ? 'WhatsApp Business API' : 'Baileys Web'}
              </span>
              <BillingStatusBadge status={data?.integrations.whatsapp.status || 'disconnected'} />
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
              Akun: {data?.integrations.whatsapp.displayName} {data?.integrations.whatsapp.phoneNumber ? `(${data.integrations.whatsapp.phoneNumber})` : ''}
            </div>
          </Panel>

          <Panel className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <Radio className="h-4 w-4 text-indigo-500" />
                <span>Koneksi FreeRADIUS</span>
              </div>
              <button
                onClick={() => setActiveNav('billing-set-radius')}
                className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                Kelola
              </button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400 font-mono">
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
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Akun tersinkron: {data?.integrations.radius.totalAccounts || 0} · Sesi aktif: {data?.integrations.radius.onlineAccounts || 0}
            </div>
          </Panel>
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-4">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold">Grafik Pendapatan Bulanan (IDR)</h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">Pembayaran Terverifikasi</span>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.charts.monthlyRevenue || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(Number(v) / 1000)}rb`} />
                <Tooltip formatter={(val: unknown) => formatRupiah(Number(val))} />
                <Area type="monotone" dataKey="revenue" name="Pendapatan" stroke="#0284c7" fill="#0284c7" fillOpacity={0.18} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold">Grafik Pertumbuhan Pelanggan</h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">Pelanggan Baru per Bulan</span>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.charts.customerGrowth || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="new_customers" name="Pelanggan Baru" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Tables: Pembayaran Terbaru, Akan Jatuh Tempo, Terlambat, Gangguan Sistem */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Aktivitas Pembayaran Terbaru</h3>
            <button
              onClick={() => setActiveNav('billing-payments')}
              className="inline-flex items-center gap-1 text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
            >
              Semua Pembayaran <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left font-medium">Pelanggan</th>
                  <th className="py-2 text-left font-medium">Metode</th>
                  <th className="py-2 text-right font-medium">Nominal</th>
                  <th className="py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {(data?.recentPayments || []).map((py) => (
                  <tr key={py.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2">
                      <button
                        onClick={() => openCustomerDetail(py.customer_id)}
                        className="font-medium text-left hover:text-sky-500 cursor-pointer"
                      >
                        {py.customer_name}
                      </button>
                      <div className="text-[11px] text-slate-500 font-mono">{py.payment_number} · {formatTanggalIndo(py.paid_at)}</div>
                    </td>
                    <td className="py-2 uppercase font-mono">{py.payment_method}</td>
                    <td className="py-2 text-right font-mono tabular-nums font-medium">{formatRupiah(py.total_paid)}</td>
                    <td className="py-2 text-right">
                      <BillingStatusBadge status={py.status} />
                    </td>
                  </tr>
                ))}
                {(data?.recentPayments || []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
                      Belum ada transaksi pembayaran tercatat.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Pelanggan Terlambat Membayar</h3>
            <button
              onClick={() => setActiveNav('billing-invoices')}
              className="inline-flex items-center gap-1 text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
            >
              Lihat Invoice <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left font-medium">Pelanggan</th>
                  <th className="py-2 text-left font-medium">Jatuh Tempo</th>
                  <th className="py-2 text-right font-medium">Sisa Tagihan</th>
                  <th className="py-2 text-right font-medium">Layanan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {(data?.overdueCustomers || []).map((ov) => (
                  <tr key={ov.invoice_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2">
                      <button
                        onClick={() => openCustomerDetail(ov.customer_id)}
                        className="font-medium hover:text-sky-500 cursor-pointer"
                      >
                        {ov.full_name}
                      </button>
                      <div className="text-[11px] text-slate-500 font-mono">
                        <button onClick={() => openInvoiceDetail(ov.invoice_id)} className="hover:underline cursor-pointer">
                          {ov.invoice_number}
                        </button>
                        {' · '}{ov.area}
                      </div>
                    </td>
                    <td className="py-2 font-mono">{formatTanggalIndo(ov.due_date)}</td>
                    <td className="py-2 text-right font-mono tabular-nums text-red-600 dark:text-red-400 font-medium">
                      {formatRupiah(ov.remaining_amount)}
                    </td>
                    <td className="py-2 text-right">
                      <BillingStatusBadge status={ov.customer_status} />
                    </td>
                  </tr>
                ))}
                {(data?.overdueCustomers || []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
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
        <Panel className="p-4 space-y-3">
          <h3 className="text-sm font-semibold">Pelanggan Akan Jatuh Tempo (5 Hari ke Depan)</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left font-medium">Pelanggan</th>
                  <th className="py-2 text-left font-medium">Jatuh Tempo</th>
                  <th className="py-2 text-right font-medium">Tagihan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {(data?.approachingDue || []).map((row) => (
                  <tr key={row.invoice_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2">
                      <button
                        onClick={() => openCustomerDetail(row.customer_id)}
                        className="font-medium hover:text-sky-500 cursor-pointer"
                      >
                        {row.full_name}
                      </button>
                      <div className="text-[11px] text-slate-500 font-mono">{row.invoice_number} · {row.area}</div>
                    </td>
                    <td className="py-2 font-mono">{formatTanggalIndo(row.due_date)}</td>
                    <td className="py-2 text-right font-mono tabular-nums font-medium">
                      {formatRupiah(row.remaining_amount)}
                    </td>
                  </tr>
                ))}
                {(data?.approachingDue || []).length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-500">
                      Tidak ada tagihan mendekati jatuh tempo dalam 5 hari ke depan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-500" />
              <h3 className="text-sm font-semibold">Notifikasi Gangguan Sistem</h3>
            </div>
            <button
              onClick={() => setActiveNav('alerts')}
              className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
            >
              Buka NOC Alerts
            </button>
          </div>
          <div className="space-y-2">
            {(data?.systemAlerts || []).map((al) => (
              <div key={al.id} className="rounded-md border border-slate-200 dark:border-slate-800 p-2.5 text-xs">
                <div className="flex items-center justify-between font-medium">
                  <span>{al.title}</span>
                  <BillingStatusBadge status={al.severity} />
                </div>
                <div className="text-slate-500 dark:text-slate-400 mt-1">
                  {al.device_name ? `${al.device_name} · ` : ''}{al.message}
                </div>
              </div>
            ))}
            {(data?.systemAlerts || []).length === 0 && (
              <div className="py-6 text-center text-xs text-slate-500">
                Tidak ada gangguan sistem aktif saat ini.
              </div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
