import React, { useEffect, useMemo, useState } from 'react';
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
  MessageSquareOff,
  Radio,
  Play,
  ArrowRight,
  RefreshCw,
  UserCheck,
  Clock,
  WifiOff,
  Banknote,
  SlidersHorizontal,
  CreditCard,
  CheckCircle2,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatPeriodeIndo, formatRupiah, formatTanggalIndo, getLocalDate, getLocalPeriod } from '../../lib/billingFormat';
import { useAppStore } from '../../store/authStore';
import { Button, ChartCard, Input, Panel, SearchField, Select, StatCard, useToast } from '../ui';
import { BillingStatusBadge, KhalifaLogo } from './BillingStatus';
import { useBranding } from '../../lib/useBranding';
import {
  WidgetCustomizerModal,
  type DashboardWidgetConfigItem,
  type WidgetSize,
} from '../WidgetCustomizerModal';
import {
  MikrotikCustomerStatusWidget,
  type MikrotikLinkedCustomerData,
} from './MikrotikCustomerStatusWidget';

interface DashboardData {
  period: string;
  customers: {
    total: number;
    active: number;
    unpaid: number;
    isolated: number;
    offline: number;
  };
  mikrotikCustomers?: MikrotikLinkedCustomerData;
  billing: {
    invoicesThisMonth: number;
    billedThisMonth: number;
    unpaidTotalAll: number;
    unpaidGrossTotalAll?: number;
    unpaidResellerShareAll?: number;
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
    branch_share_amount?: number;
    hq_net_amount?: number;
    branch_name?: string | null;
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

interface QuickCustomer {
  id: number;
  customer_code: string;
  full_name: string;
  whatsapp_number: string;
  pppoe_username: string;
  package_name: string | null;
  package_price?: number;
  price_override?: number | null;
  status: string;
  payment_status: string;
  total_unpaid: number;
  customer_category?: 'utama' | 'reseller';
  reseller_share_amount?: number;
}

interface QuickInvoice {
  id: number;
  invoice_number: string;
  billing_period: string;
  due_date: string;
  total_amount: number;
  remaining_amount: number;
  status: string;
}

interface QuickCashAccount {
  id: number;
  name: string;
  account_number: string;
  is_active?: number | boolean;
  is_default?: number | boolean;
  is_archived?: number | boolean;
}

const BILLING_WIDGET_DEFAULTS: DashboardWidgetConfigItem[] = [
  { id: 'customerPaymentShortcut', title: 'Pintasan Pembayaran Pelanggan', group: 'Operasional Billing', visible: true, order: 0, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'customerKpis', title: 'KPI Status Pelanggan', group: 'Statistik Utama', visible: true, order: 1, size: 'full', allowedSizes: ['full'] },
  { id: 'mikrotikCustomerStatus', title: 'Status Pelanggan', group: 'Statistik Utama', visible: true, order: 2, size: 'full', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'billingKpis', title: 'KPI Keuangan & Invoice', group: 'Statistik Utama', visible: true, order: 3, size: 'full', allowedSizes: ['full'] },
  { id: 'serviceIntegrations', title: 'Status Integrasi Layanan (MikroTik, WhatsApp, FreeRADIUS)', group: 'Integrasi & Infrastruktur', visible: true, order: 4, size: 'full', allowedSizes: ['full'] },
  { id: 'monthlyRevenueChart', title: 'Grafik Pendapatan Bulanan (IDR)', group: 'Grafik Finansial', visible: true, order: 5, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'customerGrowthChart', title: 'Grafik Pertumbuhan Pelanggan', group: 'Grafik Finansial', visible: true, order: 6, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'recentPayments', title: 'Aktivitas Pembayaran Terbaru', group: 'Daftar & Pemantauan', visible: true, order: 7, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'overdueCustomers', title: 'Pelanggan Terlambat Membayar', group: 'Daftar & Pemantauan', visible: true, order: 8, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'approachingDue', title: 'Pelanggan Akan Jatuh Tempo', group: 'Daftar & Pemantauan', visible: true, order: 9, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
  { id: 'systemAlerts', title: 'Notifikasi Gangguan Sistem', group: 'Daftar & Pemantauan', visible: true, order: 10, size: 'md', allowedSizes: ['md', 'lg', 'full'] },
];

function sizeToColSpan(size: WidgetSize): string {
  switch (size) {
    case 'sm':
      return 'md:col-span-6 lg:col-span-3';
    case 'md':
      return 'md:col-span-6';
    case 'lg':
      return 'md:col-span-12 lg:col-span-8';
    case 'full':
    default:
      return 'md:col-span-12';
  }
}

export function BillingDashboardsView({ mode }: { mode: 'utama' | 'billing' }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const user = useAppStore((s) => s.user);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const openCustomerDetail = useAppStore((s) => s.openCustomerDetail);
  const openInvoiceDetail = useAppStore((s) => s.openInvoiceDetail);
  const theme = useAppStore((s) => s.theme);
  const branding = useBranding();

  const canWritePayments =
    user?.roles.includes('super_admin') || user?.permissions.includes('payments:write');

  const [period, setPeriod] = useState(() => getLocalPeriod());
  const [customizerOpen, setCustomizerOpen] = useState(false);

  // --- PINTASAN PEMBAYARAN PELANGGAN STATE ---
  const [quickSearch, setQuickSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCust, setSelectedCust] = useState<QuickCustomer | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>('auto');
  const [quickCashAccountId, setQuickCashAccountId] = useState<string>('');
  const [quickMethod, setQuickMethod] = useState<'cash' | 'bank_transfer' | 'qris' | 'va' | 'dana' | 'seabank' | 'manual'>('cash');
  const [quickAmount, setQuickAmount] = useState('');
  const [quickAdminFee, setQuickAdminFee] = useState('0');
  const [quickNotes, setQuickNotes] = useState('');
  const [quickSendWa, setQuickSendWa] = useState(true);
  const [attemptKey, setAttemptKey] = useState(() => `shortcut-init-${Date.now()}`);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(quickSearch.trim()), 200);
    return () => clearTimeout(t);
  }, [quickSearch]);

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['billing-dashboard', period],
    queryFn: () => apiFetch<DashboardData>(`/api/billing/dashboard?period=${encodeURIComponent(period)}`),
    refetchInterval: 15000,
  });

  const { data: widgetPrefsData } = useQuery({
    queryKey: ['dashboard-widgets', 'billing_overview'],
    queryFn: () =>
      apiFetch<{ dashboardKey: string; widgets: DashboardWidgetConfigItem[] }>(
        '/api/dashboard/widgets/billing_overview'
      ),
    enabled: mode === 'utama',
  });

  const saveWidgetsMutation = useMutation({
    mutationFn: (widgets: DashboardWidgetConfigItem[]) =>
      apiFetch<{ dashboardKey: string; widgets: DashboardWidgetConfigItem[] }>(
        '/api/dashboard/widgets/billing_overview',
        {
          method: 'PUT',
          body: JSON.stringify({ widgets }),
        }
      ),
    onSuccess: (res) => {
      queryClient.setQueryData(['dashboard-widgets', 'billing_overview'], res);
      setCustomizerOpen(false);
      toast({ title: 'Tata letak widget Ringkasan Billing disimpan', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan tata letak widget',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const resetWidgetsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ dashboardKey: string; widgets: DashboardWidgetConfigItem[] }>(
        '/api/dashboard/widgets/billing_overview/reset',
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      queryClient.setQueryData(['dashboard-widgets', 'billing_overview'], res);
      toast({ title: 'Tata letak widget dikembalikan ke default', variant: 'info' });
    },
    onError: (err) => {
      toast({
        title: 'Gagal mereset widget',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const { data: quickCustResults, isFetching: searchingCustomers } = useQuery({
    queryKey: ['quick-pay-customers', debouncedSearch],
    queryFn: () =>
      apiFetch<{ items: QuickCustomer[] }>(
        `/api/billing/customers?search=${encodeURIComponent(debouncedSearch)}&limit=8`
      ),
    enabled: mode === 'utama' && debouncedSearch.length >= 1,
  });

  const { data: quickCashAccounts = [] } = useQuery({
    queryKey: ['billing-cash-accounts', false],
    queryFn: () => apiFetch<QuickCashAccount[]>('/api/billing/cash-accounts'),
    enabled: mode === 'utama',
  });

  const activeCashAccounts = useMemo(
    () => quickCashAccounts.filter((ca) => !ca.is_archived && ca.is_active !== 0 && ca.is_active !== false),
    [quickCashAccounts]
  );

  useEffect(() => {
    if (!quickCashAccountId && activeCashAccounts.length > 0) {
      const def = activeCashAccounts.find((a) => a.is_default) || activeCashAccounts[0];
      if (def) setQuickCashAccountId(String(def.id));
    }
  }, [activeCashAccounts, quickCashAccountId]);

  const { data: selectedCustInvoicesData, isLoading: loadingCustInvoices } = useQuery({
    queryKey: ['billing-cust-unpaid-invs', selectedCust?.id],
    queryFn: () =>
      apiFetch<{ items: QuickInvoice[] }>(
        `/api/billing/invoices?customerId=${selectedCust?.id}&limit=30`
      ),
    enabled: mode === 'utama' && Boolean(selectedCust?.id),
  });

  const unpaidInvoices = useMemo(
    () =>
      (selectedCustInvoicesData?.items || []).filter(
        (i) => Number(i.remaining_amount) > 0 && i.status !== 'cancelled'
      ),
    [selectedCustInvoicesData]
  );

  useEffect(() => {
    if (!selectedCust) return;
    if (unpaidInvoices.length > 0 && selectedInvoiceId === 'auto') {
      const firstInv = unpaidInvoices[0];
      setSelectedInvoiceId(String(firstInv.id));
      setQuickAmount(String(firstInv.remaining_amount));
    }
  }, [unpaidInvoices, selectedCust, selectedInvoiceId]);

  const getEffectivePkgPrice = (cust: QuickCustomer | null): number => {
    if (!cust) return 0;
    const override = cust.price_override;
    const raw = override !== undefined && override !== null && Number(override) > 0 ? override : cust.package_price;
    return Math.max(0, Math.round(Number(raw || 0)));
  };

  const handleSelectCustomer = (cust: QuickCustomer) => {
    setSelectedCust(cust);
    setSelectedInvoiceId('auto');
    const pkgPrice = getEffectivePkgPrice(cust);
    setQuickAmount(
      cust.total_unpaid > 0
        ? String(cust.total_unpaid)
        : pkgPrice > 0
          ? String(pkgPrice)
          : ''
    );
    setQuickNotes('');
    setQuickSendWa(true);
    setAttemptKey(`shortcut-${cust.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  };

  const shortcutPayMutation = useMutation({
    mutationFn: () => {
      if (!selectedCust) throw new Error('Pilih pelanggan terlebih dahulu');
      const amountVal = Math.round(Number(quickAmount || 0));
      if (!Number.isFinite(amountVal) || amountVal <= 0) {
        throw new Error('Nominal pembayaran harus lebih dari Rp 0');
      }
      const cashId = Number(quickCashAccountId || activeCashAccounts[0]?.id || 0);
      if (!cashId) {
        throw new Error('Akun kas / rekening aktif belum tersedia');
      }
      const invoiceIds =
        selectedInvoiceId !== 'auto' && selectedInvoiceId !== 'manual' && Number(selectedInvoiceId) > 0
          ? [Number(selectedInvoiceId)]
          : undefined;

      return apiFetch<{
        paymentNumber: string;
        duplicate?: boolean;
        unisolirResult: { unisolated: boolean; reason: string } | null;
        waReceipt?: { queued: boolean; skippedReason?: string } | null;
      }>('/api/billing/payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId: selectedCust.id,
          invoiceIds,
          cashAccountId: cashId,
          paymentMethod: quickMethod,
          amount: amountVal,
          adminFee: Math.max(0, Math.round(Number(quickAdminFee || 0))),
          status: 'verified',
          paidAt: getLocalDate(),
          notes: quickNotes.trim() || 'Pembayaran cepat melalui pintasan Ringkasan Billing',
          sendWhatsapp: quickSendWa,
          idempotencyKey: attemptKey,
        }),
      });
    },
    onSuccess: (res) => {
      const notes: string[] = [];
      if (res.unisolirResult?.unisolated) {
        notes.push('Layanan pelanggan otomatis dibuka isolirnya.');
      }
      if (res.waReceipt?.queued) {
        notes.push('Konfirmasi WA masuk antrean.');
      } else if (res.waReceipt?.skippedReason) {
        notes.push(`WA: ${res.waReceipt.skippedReason}`);
      }
      toast({
        title: res.duplicate
          ? `Pembayaran ${res.paymentNumber} sudah tercatat`
          : `Pembayaran cepat ${res.paymentNumber} berhasil`,
        description: notes.length > 0 ? notes.join(' ') : undefined,
        variant: 'success',
      });
      setSelectedCust(null);
      setQuickSearch('');
      setDebouncedSearch('');
      setSelectedInvoiceId('auto');
      setQuickAmount('');
      setQuickAdminFee('0');
      setQuickNotes('');
      setQuickSendWa(true);
      setAttemptKey(`shortcut-done-${Date.now()}`);
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cust-unpaid-invs'] });
    },
    onError: (err) => {
      setAttemptKey(`shortcut-retry-${selectedCust?.id || 0}-${Date.now()}`);
      toast({
        title: 'Gagal memproses pembayaran cepat',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ createdCount: number; skippedDuplicate: number; skippedCurrentMonthInstall?: number; skippedUnpaidPrevious?: number }>('/api/billing/invoices/generate', {
        method: 'POST',
        body: JSON.stringify({ period, sendWhatsapp: false }),
      }),
    onSuccess: (res) => {
      const deferredNote = res.skippedCurrentMonthInstall
        ? ` ${res.skippedCurrentMonthInstall} pasang bulan ini ditunda ke bulan depan.`
        : '';
      const arrearsNote = res.skippedUnpaidPrevious
        ? ` ${res.skippedUnpaidPrevious} dilewati (tunggakan bulan sebelumnya).`
        : '';
      toast({
        title: `Generate invoice ${formatPeriodeIndo(period)} selesai`,
        description: `${res.createdCount} dibuat, ${res.skippedDuplicate} duplikat dilewati.${deferredNote}${arrearsNote}`,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal generate invoice',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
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
    onError: (err) => {
      toast({
        title: 'Gagal menjalankan auto-isolir',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const c = data?.customers ?? { total: 0, active: 0, unpaid: 0, isolated: 0, offline: 0 };
  const b = data?.billing ?? {
    invoicesThisMonth: 0,
    billedThisMonth: 0,
    unpaidTotalAll: 0,
    unpaidGrossTotalAll: 0,
    unpaidResellerShareAll: 0,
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

  const widgets = useMemo(
    () =>
      [...(widgetPrefsData?.widgets || BILLING_WIDGET_DEFAULTS)].sort((a, bItem) => a.order - bItem.order),
    [widgetPrefsData]
  );
  const visibleWidgets = useMemo(() => widgets.filter((w) => w.visible), [widgets]);

  const renderCustomerPaymentShortcut = () => (
    <Panel className="p-5 space-y-4 border-[#9333EA]/20 dark:border-[#9333EA]/30">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-[#9333EA] to-[#EC4899] text-white flex items-center justify-center shrink-0 shadow-[0_4px_12px_rgba(147,51,234,0.28)]">
            <CreditCard className="h-5 w-5" />
          </div>
          <div>
            <div className="text-[11px] font-medium text-[#9333EA] dark:text-[#C084FC]">
              Ikon Loket Pembayaran Cepat · Pelunasan Invoice &amp; Unisolir Otomatis
            </div>
            <h2 className="text-base font-bold text-[#241B32] dark:text-slate-100">
              Pintasan Pembayaran Pelanggan
            </h2>
            <p className="text-xs text-[#766B83] dark:text-slate-400">
              Cari pelanggan berdasarkan nama, kode pelanggan, username PPPoE, atau nomor WhatsApp lalu proses pelunasan langsung dari Ringkasan Billing.
            </p>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setActiveNav('billing-payments')}
        >
          Daftar Pembayaran <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      </div>

      {!canWritePayments ? (
        <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] px-4 py-3 text-xs text-[#766B83] dark:text-slate-400">
          Akun Anda memiliki akses baca saja. Hubungi administrator untuk izin pencatatan pembayaran (<span className="font-mono">payments:write</span>).
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            <div className="lg:col-span-5 space-y-2">
              <label className="block text-xs font-semibold text-[#241B32] dark:text-slate-200">
                Cari Pelanggan (Nama / Kode / PPPoE / WhatsApp)
              </label>
              <SearchField
                value={quickSearch}
                onChange={(val) => setQuickSearch(val)}
                placeholder="Ketik minimal 1 huruf, misal: Budi atau KHL..."
              />
              {debouncedSearch.length >= 1 && (
                <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-white dark:bg-[#140F20] divide-y divide-[#F1ECF7] dark:divide-[#2C2240] max-h-56 overflow-y-auto shadow-sm">
                  {searchingCustomers ? (
                    <div className="px-3 py-2.5 text-xs text-[#766B83] dark:text-slate-400">
                      Mencari pelanggan...
                    </div>
                  ) : (quickCustResults?.items || []).length === 0 ? (
                    <div className="px-3 py-2.5 text-xs text-[#766B83] dark:text-slate-400">
                      Tidak ditemukan pelanggan untuk &ldquo;{debouncedSearch}&rdquo;.
                    </div>
                  ) : (
                    (quickCustResults?.items || []).map((cust) => (
                      <button
                        key={cust.id}
                        type="button"
                        onClick={() => handleSelectCustomer(cust)}
                        className={`w-full text-left px-3 py-2.5 text-xs hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833] transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                          selectedCust?.id === cust.id ? 'bg-[#F3E8FF]/60 dark:bg-[#9333EA]/15' : ''
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#241B32] dark:text-slate-100 truncate">
                            {cust.full_name}
                          </div>
                          <div className="text-[11px] font-mono text-[#766B83] dark:text-slate-400 truncate">
                            {cust.customer_code} · PPPoE: {cust.pppoe_username || '-'} · WA: {cust.whatsapp_number || '-'}
                          </div>
                        </div>
                        <div className="text-right shrink-0 space-y-0.5">
                          <div className={`font-mono font-semibold ${Number(cust.total_unpaid) > 0 ? 'text-[#DC2626] dark:text-rose-400' : 'text-[#16A34A]'}`}>
                            {formatRupiah(cust.total_unpaid)}
                          </div>
                          <BillingStatusBadge status={cust.status} />
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-7">
              {!selectedCust ? (
                <div className="rounded-xl border border-dashed border-[#DFD5EC] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#181326] p-5 text-xs text-[#766B83] dark:text-slate-400 flex items-center justify-center min-h-[120px] text-center">
                  Pilih pelanggan dari hasil pencarian di sebelah kiri untuk menampilkan tagihan aktif dan memproses pembayaran cepat.
                </div>
              ) : (
                <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#181326] p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[#E9E2F0] dark:border-[#2C2240]">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[#241B32] dark:text-slate-100">
                          {selectedCust.full_name}
                        </span>
                        <BillingStatusBadge status={selectedCust.status} />
                        <BillingStatusBadge status={selectedCust.payment_status} />
                        {selectedCust.customer_category === 'reseller' && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50 text-[10px] font-semibold">
                            Reseller · Pot. {formatRupiah(selectedCust.reseller_share_amount || 0)}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-[#766B83] dark:text-slate-400 mt-0.5">
                        {selectedCust.customer_code} · Paket: {selectedCust.package_name || '-'} · PPPoE: {selectedCust.pppoe_username || '-'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[#DC2626] dark:text-rose-400">
                        Tunggakan: {formatRupiah(selectedCust.total_unpaid)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCust(null);
                          setQuickAmount('');
                          setQuickNotes('');
                        }}
                        title="Tutup pelanggan terpilih"
                        className="p-1 rounded-lg text-[#766B83] hover:text-[#241B32] dark:hover:text-white hover:bg-[#EFEAF6] dark:hover:bg-[#2C2240] cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div className="sm:col-span-2 lg:col-span-3">
                      <label className="block mb-1 font-semibold">Target Invoice Belum Lunas</label>
                      {loadingCustInvoices ? (
                        <div className="text-[#766B83] dark:text-slate-400 py-1">Memuat daftar invoice...</div>
                      ) : (
                        <Select
                          value={selectedInvoiceId}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedInvoiceId(val);
                            const found = unpaidInvoices.find((i) => String(i.id) === val);
                            if (found) {
                              setQuickAmount(String(found.remaining_amount));
                            } else if (selectedCust) {
                              const fallbackPkg = getEffectivePkgPrice(selectedCust);
                              setQuickAmount(
                                selectedCust.total_unpaid > 0
                                  ? String(selectedCust.total_unpaid)
                                  : fallbackPkg > 0
                                    ? String(fallbackPkg)
                                    : ''
                              );
                            }
                          }}
                        >
                          <option value="auto">
                            {unpaidInvoices.length > 0
                              ? 'Alokasi Otomatis (Tagihan Terlama Lebih Dulu)'
                              : 'Pembayaran Manual / Deposit (Tidak ada invoice belum lunas)'}
                          </option>
                          {unpaidInvoices.map((inv) => (
                            <option key={inv.id} value={inv.id}>
                              {inv.invoice_number} ({formatPeriodeIndo(inv.billing_period)}) — Sisa {formatRupiah(inv.remaining_amount)} [{inv.status.toUpperCase()}]
                            </option>
                          ))}
                        </Select>
                      )}
                    </div>

                    <div>
                      <label className="block mb-1 font-semibold">Akun Kas / Rekening</label>
                      <Select
                        value={quickCashAccountId}
                        onChange={(e) => setQuickCashAccountId(e.target.value)}
                      >
                        {activeCashAccounts.map((ca) => (
                          <option key={ca.id} value={ca.id}>
                            {ca.name} {ca.account_number ? `(${ca.account_number})` : ''}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div>
                      <label className="block mb-1 font-semibold">Metode Pembayaran</label>
                      <Select
                        value={quickMethod}
                        onChange={(e) => setQuickMethod(e.target.value as typeof quickMethod)}
                      >
                        <option value="cash">Tunai (Cash)</option>
                        <option value="bank_transfer">Transfer Bank</option>
                        <option value="qris">QRIS</option>
                        <option value="va">Virtual Account</option>
                        <option value="dana">DANA</option>
                        <option value="seabank">SeaBank</option>
                        <option value="manual">Manual Admin</option>
                      </Select>
                    </div>

                    <div>
                      <label className="block mb-1 font-semibold">Nominal Bayar (IDR) *</label>
                      <Input
                        type="number"
                        min={1}
                        value={quickAmount}
                        onChange={(e) => setQuickAmount(e.target.value)}
                        placeholder="165000"
                      />
                    </div>

                    <div>
                      <label className="block mb-1 font-semibold">Biaya Admin (IDR)</label>
                      <Input
                        type="number"
                        min={0}
                        value={quickAdminFee}
                        onChange={(e) => setQuickAdminFee(e.target.value)}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block mb-1 font-semibold">Catatan (Opsional)</label>
                      <Input
                        value={quickNotes}
                        onChange={(e) => setQuickNotes(e.target.value)}
                        placeholder="Contoh: Pembayaran di loket / konfirmasi WA"
                      />
                    </div>
                  </div>

                  {selectedCust.customer_category === 'reseller' &&
                    Number(selectedCust.reseller_share_amount || 0) > 0 &&
                    (() => {
                      const gross = Math.max(0, Math.round(Number(quickAmount || 0))) + Math.max(0, Math.round(Number(quickAdminFee || 0)));
                      const share = Math.min(gross, Math.max(0, Math.round(Number(selectedCust.reseller_share_amount || 0))));
                      const hqNet = Math.max(0, gross - share);
                      return (
                        <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
                          <span className="text-amber-800 dark:text-amber-300 font-medium">
                            Pembagian Otomatis (Pelanggan Reseller):
                          </span>
                          <span className="font-mono tabular-nums text-[#241B32] dark:text-slate-100">
                            Bruto {formatRupiah(gross)} · Reseller {formatRupiah(share)} ·{' '}
                            <strong className="text-[#16A34A] dark:text-emerald-400">
                              Masuk Kas Utama {formatRupiah(hqNet)}
                            </strong>
                          </span>
                        </div>
                      );
                    })()}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setQuickSendWa(true)}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                        quickSendWa
                          ? 'border-[#16A34A] bg-[#DCFCE7]/50 dark:bg-[#16A34A]/15 text-[#15803D] dark:text-emerald-300 font-semibold'
                          : 'border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400 hover:bg-white dark:hover:bg-[#1F1833]'
                      }`}
                    >
                      <MessageSquare className="h-4 w-4 shrink-0" />
                      <span>Kirim Pesan WhatsApp</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickSendWa(false)}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                        !quickSendWa
                          ? 'border-[#9333EA] bg-[#F3E8FF]/60 dark:bg-[#9333EA]/15 text-[#7E22CE] dark:text-[#C084FC] font-semibold'
                          : 'border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400 hover:bg-white dark:hover:bg-[#1F1833]'
                      }`}
                    >
                      <MessageSquareOff className="h-4 w-4 shrink-0" />
                      <span>Jangan Kirim Pesan</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E9E2F0] dark:border-[#2C2240]">
                    <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                      Status langsung terverifikasi dan membuka isolir otomatis bila seluruh tagihan lunas.
                    </div>
                    <Button
                      size="sm"
                      disabled={
                        !quickAmount ||
                        Number(quickAmount) <= 0 ||
                        shortcutPayMutation.isPending
                      }
                      onClick={() => shortcutPayMutation.mutate()}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {shortcutPayMutation.isPending ? 'Memproses...' : 'Proses Pembayaran Sekarang'}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Panel>
  );

  const renderCustomerKpis = () => (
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
  );

  const renderBillingKpis = () => (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <StatCard
        label="Invoice Bulan Ini"
        value={b.invoicesThisMonth}
        hint={`Total tagihan: ${formatRupiah(b.billedThisMonth)}`}
        icon={<Receipt className="h-4 w-4" />}
        accent="purple"
      />
      <StatCard
        label="Piutang Belum Dibayar (Bersih)"
        value={formatRupiah(b.unpaidTotalAll)}
        hint={
          Number(b.unpaidResellerShareAll || 0) > 0
            ? `Kotor ${formatRupiah(b.unpaidGrossTotalAll || 0)} · Komisi ${formatRupiah(b.unpaidResellerShareAll || 0)}`
            : `Terlambat bulan ini: ${b.overdueInvoicesMonth} invoice`
        }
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
  );

  const renderServiceIntegrations = () => (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <Panel className="p-5 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] flex items-center justify-center shrink-0">
              <Router className="h-4 w-4" />
            </span>
            <div>
              <div className="font-semibold text-sm text-[#241B32] dark:text-slate-100">Koneksi MikroTik</div>
              <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                Logo MikroTik · RouterOS API &amp; Manajemen PPPoE/Isolir
              </div>
            </div>
          </div>
          <button
            onClick={() => setActiveNav('billing-set-mikrotik')}
            className="text-xs font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer shrink-0"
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
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-[#DCFCE7] dark:bg-[#16A34A]/20 text-[#16A34A] flex items-center justify-center shrink-0">
              <MessageSquare className="h-4 w-4" />
            </span>
            <div>
              <div className="font-semibold text-sm text-[#241B32] dark:text-slate-100">Koneksi WhatsApp</div>
              <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                Logo WhatsApp · Gateway Notifikasi Tagihan &amp; Kwitansi
              </div>
            </div>
          </div>
          <button
            onClick={() => setActiveNav('billing-set-whatsapp')}
            className="text-xs font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer shrink-0"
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
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-[#FCE7F3] dark:bg-[#EC4899]/20 text-[#EC4899] flex items-center justify-center shrink-0">
              <Radio className="h-4 w-4" />
            </span>
            <div>
              <div className="font-semibold text-sm text-[#241B32] dark:text-slate-100">Koneksi FreeRADIUS</div>
              <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                Logo FreeRADIUS · Autentikasi &amp; Akuntansi Sesi Pelanggan
              </div>
            </div>
          </div>
          <button
            onClick={() => setActiveNav('billing-set-radius')}
            className="text-xs font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer shrink-0"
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
  );

  const renderMonthlyRevenueChart = () => (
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
  );

  const renderCustomerGrowthChart = () => (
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
  );

  const renderRecentPayments = () => (
    <Panel className="p-5 space-y-3 h-full">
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
                <td className="py-2.5 text-right font-mono tabular-nums">
                  <div className="font-semibold">{formatRupiah(py.total_paid)}</div>
                  {Number(py.branch_share_amount || 0) > 0 && (
                    <div className="text-[10px] text-[#766B83] dark:text-slate-400">
                      Pusat: {formatRupiah(Number(py.hq_net_amount ?? Math.max(0, py.total_paid - Number(py.branch_share_amount || 0))))}
                    </div>
                  )}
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
  );

  const renderOverdueCustomers = () => (
    <Panel className="p-5 space-y-3 h-full">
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
  );

  const renderApproachingDue = () => (
    <Panel className="p-5 space-y-3 h-full">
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
  );

  const renderSystemAlerts = () => (
    <Panel className="p-5 space-y-3 h-full">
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
  );

  const renderWidgetById = (id: string) => {
    switch (id) {
      case 'customerPaymentShortcut':
        return renderCustomerPaymentShortcut();
      case 'customerKpis':
        return renderCustomerKpis();
      case 'mikrotikCustomerStatus':
        return (
          <MikrotikCustomerStatusWidget
            data={data?.mikrotikCustomers}
            loading={isLoading}
          />
        );
      case 'billingKpis':
        return renderBillingKpis();
      case 'serviceIntegrations':
        return renderServiceIntegrations();
      case 'monthlyRevenueChart':
        return renderMonthlyRevenueChart();
      case 'customerGrowthChart':
        return renderCustomerGrowthChart();
      case 'recentPayments':
        return renderRecentPayments();
      case 'overdueCustomers':
        return renderOverdueCustomers();
      case 'approachingDue':
        return renderApproachingDue();
      case 'systemAlerts':
        return renderSystemAlerts();
      default:
        return null;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="rounded-2xl border border-[#E9E2F0] dark:border-[#2C2240] bg-white dark:bg-[#161024] px-3.5 py-2.5 shrink-0 space-y-1">
            <KhalifaLogo
              businessName={branding.isp_name}
              subtitle={branding.billing_title || 'Billing & ISP System'}
              logoUrl={branding.isp_logo_data_url}
            />
            <div className="text-[10px] font-medium text-[#766B83] dark:text-slate-400 border-t border-[#F1ECF7] dark:border-[#2C2240] pt-1">
              Logo Resmi Aplikasi · Sistem Billing &amp; Monitoring ISP
            </div>
          </div>

          <div>
            <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
              {mode === 'utama' ? `Ringkasan Bisnis — ${branding.isp_name}` : `${branding.billing_title} & Penagihan`}
            </h1>
            <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5">
              Periode aktif: {formatPeriodeIndo(period)} · Data langsung dari database &amp; integrasi operasional
            </p>
          </div>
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
          {mode === 'utama' && (
            <Button variant="secondary" size="sm" onClick={() => setCustomizerOpen(true)}>
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Atur Widget ({visibleWidgets.length}/{widgets.length})
            </Button>
          )}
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

      {mode === 'utama' ? (
        visibleWidgets.length === 0 ? (
          <Panel className="p-8 text-center space-y-3">
            <div className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
              Semua widget pada Ringkasan Billing sedang disembunyikan
            </div>
            <p className="text-xs text-[#766B83] dark:text-slate-400">
              Klik tombol di bawah untuk mengaktifkan kembali pintasan pembayaran, KPI, atau grafik ringkasan bisnis.
            </p>
            <div className="flex justify-center gap-2">
              <Button size="sm" onClick={() => setCustomizerOpen(true)}>
                <SlidersHorizontal className="h-3.5 w-3.5" /> Atur Widget
              </Button>
            </div>
          </Panel>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {visibleWidgets.map((w) => (
              <div key={w.id} className={sizeToColSpan(w.size)}>
                {renderWidgetById(w.id)}
              </div>
            ))}
          </div>
        )
      ) : (
        <>
          {renderCustomerKpis()}
          <MikrotikCustomerStatusWidget
            data={data?.mikrotikCustomers}
            loading={isLoading}
          />
          {renderBillingKpis()}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {renderMonthlyRevenueChart()}
            {renderCustomerGrowthChart()}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {renderRecentPayments()}
            {renderOverdueCustomers()}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {renderApproachingDue()}
            {renderSystemAlerts()}
          </div>
        </>
      )}

      {mode === 'utama' && (
        <WidgetCustomizerModal
          open={customizerOpen}
          onClose={() => setCustomizerOpen(false)}
          title="Atur Widget Ringkasan Billing"
          subtitle="Pilih widget yang ingin ditampilkan, ubah ukuran kolom, atau seret urutan tampilannya"
          widgets={widgets}
          saving={saveWidgetsMutation.isPending}
          resetting={resetWidgetsMutation.isPending}
          onSave={(nextWidgets) => saveWidgetsMutation.mutate(nextWidgets)}
          onReset={() => resetWidgetsMutation.mutate()}
        />
      )}
    </div>
  );
}
