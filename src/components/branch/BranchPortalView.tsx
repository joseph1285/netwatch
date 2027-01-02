import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  LayoutDashboard,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  TrendingUp,
  Upload,
  User,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { exportRowsToCsv, formatRupiah, formatTanggalIndo, getLocalDate, getLocalPeriod } from '../../lib/billingFormat';
import { isValidThemePreset } from '../../lib/themes';
import { useAppStore } from '../../store/authStore';
import { BillingStatusBadge } from '../billing/BillingStatus';
import { Button, EmptyState, Input, Modal, Panel, SearchField, Select, StatCard, Tabs, useToast } from '../ui';
import { PWAInstallButton } from '../PWAInstallButton';

interface BranchBranding {
  billing_title: string;
  isp_name: string;
  isp_address: string;
  isp_phone: string;
  isp_email: string;
  isp_logo_data_url: string;
  footer_text: string;
  default_theme?: string;
}

interface BranchProfile {
  id: number;
  branch_code: string;
  name: string;
  username: string;
  phone: string;
  address: string;
  fee_amount?: number;
}

interface BranchDashboardPayload {
  summary: {
    totalCustomers: number;
    activeCustomers: number;
    inactiveCustomers: number;
    isolatedCustomers: number;
    pppoeTotal: number;
    pppoeOnline: number;
    pppoeOffline: number;
    staticIpTotal: number;
    staticIpOnline: number;
    staticIpOffline: number;
    hotspotTotal: number;
    hotspotOnline: number;
    hotspotOffline: number;
    totalBilled: number;
    remainingBill: number;
    verifiedPaymentsTotal: number;
    verifiedBranchIncomeTotal: number;
    verifiedHqDepositTotal: number;
    verifiedPaymentsCount: number;
    pendingPaymentsTotal: number;
    pendingBranchIncomeTotal: number;
    pendingHqDepositTotal: number;
    pendingPaymentsCount: number;
    rejectedPaymentsTotal: number;
    rejectedPaymentsCount: number;
    estimatedCustomersCount?: number;
    estimatedGrossPackageTotal?: number;
    estimatedResellerFeeTotal?: number;
    estimatedHqDepositTotal?: number;
  };
  recentPayments: BranchPaymentRow[];
}

interface BranchCustomerRow {
  id: number;
  customer_code: string;
  full_name: string;
  address: string;
  area: string;
  whatsapp_number: string;
  installation_date: string;
  due_day: number;
  status: string;
  payment_status: string;
  connection_status: string;
  customer_category?: 'utama' | 'reseller';
  reseller_share_amount?: number;
  service_type: 'pppoe' | 'static_ip' | 'hotspot';
  pppoe_username: string;
  ip_address: string;
  mac_address: string;
  last_online_at: string | null;
  package_name: string | null;
  package_price: number;
  download_mbps: number | null;
  upload_mbps: number | null;
  router_name: string | null;
  total_billed: number;
  total_unpaid: number;
  total_paid_verified: number;
  total_paid_pending: number;
}

interface BranchCashAccount {
  id: number;
  name: string;
  bank_name: string;
  account_type: string;
  account_number: string;
  holder_name: string;
  is_default: number;
}

interface BranchPaymentRow {
  id: number;
  payment_number: string;
  customer_id: number;
  customer_code: string;
  customer_name: string;
  cash_account_id?: number | null;
  cash_account_name?: string | null;
  payment_method: string;
  amount?: number;
  total_paid: number;
  branch_share_amount?: number;
  hq_net_amount?: number;
  status: string;
  proof_file_name?: string;
  proof_data_url?: string;
  notes: string;
  paid_at: string;
  verified_by?: string;
  verified_at?: string | null;
  rejection_reason?: string;
  rejected_by?: string;
  rejected_at?: string | null;
}

interface BranchReportPayload {
  period: { startDate: string; endDate: string };
  summary: {
    managedCustomersCount: number;
    periodBilled: number;
    overallBilled: number;
    remainingUnpaidBalance: number;
    verifiedRevenue: number;
    verifiedBranchIncome: number;
    verifiedHqDeposit: number;
    verifiedCount: number;
    pendingTotal: number;
    pendingBranchIncome: number;
    pendingHqDeposit: number;
    pendingCount: number;
    rejectedTotal: number;
    rejectedCount: number;
  };
  revenueByDate: Array<{
    date: string;
    verified_amount: number;
    branch_income?: number;
    hq_deposit?: number;
    verified_count: number;
  }>;
  customerSummary: Array<{
    id: number;
    customer_code: string;
    full_name: string;
    status: string;
    payment_status: string;
    connection_status: string;
    service_type: string;
    package_name: string | null;
    period_billed: number;
    period_verified: number;
    period_branch_income?: number;
    period_hq_deposit?: number;
    period_pending: number;
    period_rejected: number;
    remaining_balance: number;
  }>;
}

async function branchFetch<T>(url: string, opts: RequestInit = {}, token?: string | null): Promise<T> {
  const headers: Record<string, string> = {
    ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    ...((opts.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(url, { ...opts, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(
      (data as { error?: string; message?: string }).error ||
        (data as { message?: string }).message ||
        `HTTP ${resp.status}`
    );
  }
  return data as T;
}

export function BranchPortalView() {
  const { toast } = useToast();
  const syncServerDefaultTheme = useAppStore((s) => s.syncServerDefaultTheme);

  // Branch auth token kept strictly in JS/React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [branch, setBranch] = useState<BranchProfile | null>(null);
  const [branding, setBranding] = useState<BranchBranding | null>(null);

  // Login form
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  // Navigation tab
  const [activeTab, setActiveTab] = useState<'dashboard' | 'customers' | 'payments' | 'reports'>('dashboard');

  // Data states
  const [dashboard, setDashboard] = useState<BranchDashboardPayload | null>(null);
  const [customers, setCustomers] = useState<BranchCustomerRow[]>([]);
  const [payments, setPayments] = useState<BranchPaymentRow[]>([]);
  const [cashAccounts, setCashAccounts] = useState<BranchCashAccount[]>([]);
  const [reports, setReports] = useState<BranchReportPayload | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [syncingServer, setSyncingServer] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  // Connection status modal
  const [connModalOpen, setConnModalOpen] = useState(false);
  const [connModalTab, setConnModalTab] = useState<'all' | 'online' | 'offline'>('all');
  const [connModalService, setConnModalService] = useState<'all' | 'pppoe' | 'static_ip' | 'hotspot'>('all');
  const [connModalSearch, setConnModalSearch] = useState('');

  // Customer filters
  const [custSearch, setCustSearch] = useState('');
  const [custServiceFilter, setCustServiceFilter] = useState<'all' | 'pppoe' | 'static_ip' | 'hotspot'>('all');
  const [custConnFilter, setCustConnFilter] = useState<'all' | 'online' | 'offline' | 'unknown'>('all');
  const [custStatusFilter, setCustStatusFilter] = useState<'all' | 'active' | 'inactive_group'>('all');

  // Payment filters & modal
  const [paySearch, setPaySearch] = useState('');
  const [payStatusFilter, setPayStatusFilter] = useState('all');
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payCustomerId, setPayCustomerId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(() => getLocalDate());
  const [payMethod, setPayMethod] = useState<'cash' | 'bank_transfer' | 'qris' | 'va' | 'dana' | 'seabank' | 'manual'>('cash');
  const [payCashAccountId, setPayCashAccountId] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payProofName, setPayProofName] = useState('');
  const [payProofDataUrl, setPayProofDataUrl] = useState('');
  const [payAttemptKey, setPayAttemptKey] = useState('');
  const [submittingPay, setSubmittingPay] = useState(false);
  const [proofPreview, setProofPreview] = useState<BranchPaymentRow | null>(null);

  // Report filters
  const [reportMonth, setReportMonth] = useState(() => getLocalPeriod());
  const [reportStart, setReportStart] = useState(() => getLocalPeriod() + '-01');
  const [reportEnd, setReportEnd] = useState(() => getLocalDate());
  const [reportFilterMode, setReportFilterMode] = useState<'month' | 'range'>('month');

  useEffect(() => {
    void branchFetch<BranchBranding>('/api/cabang/branding')
      .then((b) => {
        setBranding(b);
        if (b.default_theme && isValidThemePreset(b.default_theme)) {
          syncServerDefaultTheme(b.default_theme);
        }
      })
      .catch(() => undefined);
  }, [syncServerDefaultTheme]);

  const handleSessionExpired = useCallback(() => {
    setToken(null);
    setBranch(null);
    setDashboard(null);
    setCustomers([]);
    setPayments([]);
    setReports(null);
  }, []);

  const loadWorkspaceData = useCallback(
    async (activeToken: string) => {
      setLoadingData(true);
      try {
        const [dashResp, custResp, payResp, accResp] = await Promise.all([
          branchFetch<BranchDashboardPayload>('/api/cabang/dashboard', {}, activeToken),
          branchFetch<{ items: BranchCustomerRow[] }>('/api/cabang/customers', {}, activeToken),
          branchFetch<{ items: BranchPaymentRow[] }>('/api/cabang/payments', {}, activeToken),
          branchFetch<{ items: BranchCashAccount[] }>('/api/cabang/cash-accounts', {}, activeToken),
        ]);
        setDashboard(dashResp);
        setCustomers(custResp.items || []);
        setPayments(payResp.items || []);
        setLastSyncedAt(new Date().toISOString());
        const accs = accResp.items || [];
        setCashAccounts(accs);
        const defAcc = accs.find((a) => a.is_default) || accs[0];
        setPayCashAccountId((prev) => {
          if (prev && accs.some((a) => String(a.id) === prev)) return prev;
          return defAcc ? String(defAcc.id) : '';
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sesi berakhir';
        if (msg.toLowerCase().includes('sesi') || msg.toLowerCase().includes('masuk') || msg.toLowerCase().includes('dinonaktifkan')) {
          handleSessionExpired();
          setAuthError(msg);
        } else {
          toast({ title: 'Gagal memuat data cabang', description: msg, variant: 'error' });
        }
      } finally {
        setLoadingData(false);
      }
    },
    [handleSessionExpired, toast]
  );

  const silentRefreshConnectionStatus = useCallback(async (activeToken: string) => {
    try {
      const [dashResp, custResp] = await Promise.all([
        branchFetch<BranchDashboardPayload>('/api/cabang/dashboard', {}, activeToken),
        branchFetch<{ items: BranchCustomerRow[] }>('/api/cabang/customers', {}, activeToken),
      ]);
      setDashboard(dashResp);
      setCustomers(custResp.items || []);
      setLastSyncedAt(new Date().toISOString());
    } catch {
      // ignore transient background polling errors
    }
  }, []);

  const loadReports = useCallback(
    async (activeToken: string) => {
      try {
        const qs =
          reportFilterMode === 'month'
            ? new URLSearchParams({ month: reportMonth })
            : new URLSearchParams({ startDate: reportStart, endDate: reportEnd });
        const data = await branchFetch<BranchReportPayload>(`/api/cabang/reports?${qs.toString()}`, {}, activeToken);
        setReports(data);
      } catch (err) {
        toast({
          title: 'Gagal memuat laporan cabang',
          description: err instanceof Error ? err.message : 'Terjadi kesalahan',
          variant: 'error',
        });
      }
    },
    [reportEnd, reportFilterMode, reportMonth, reportStart, toast]
  );

  useEffect(() => {
    if (token) {
      void loadWorkspaceData(token);
      const timer = window.setInterval(() => {
        void silentRefreshConnectionStatus(token);
      }, 30_000);
      return () => window.clearInterval(timer);
    }
  }, [token, loadWorkspaceData, silentRefreshConnectionStatus]);

  useEffect(() => {
    if (token && activeTab === 'reports') {
      void loadReports(token);
    }
  }, [token, activeTab, loadReports]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setLoggingIn(true);
    try {
      const resp = await branchFetch<{ token: string; branch: BranchProfile }>('/api/cabang/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setToken(resp.token);
      setBranch(resp.branch);
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal masuk ke Portal Cabang');
    } finally {
      setLoggingIn(false);
    }
  };

  const sanitizeServerText = (text: string) =>
    text.replace(/mikrotik/gi, 'server');

  const handleSyncServer = async () => {
    if (!token) return;
    setSyncingServer(true);
    try {
      const res = await branchFetch<{
        checkedCount: number;
        pppoeOnline: number;
        pppoeOffline: number;
        staticOnline: number;
        staticOffline: number;
        errors: string[];
      }>('/api/cabang/mikrotik/sync-status', { method: 'POST' }, token);

      toast({
        title: `Status server diperbarui (${res.checkedCount} layanan)`,
        description: `PPPoE Online: ${res.pppoeOnline}/${res.pppoeOnline + res.pppoeOffline} · IP Static Online: ${res.staticOnline}/${res.staticOnline + res.staticOffline}${
          res.errors.length > 0 ? ` · Catatan: ${sanitizeServerText(res.errors[0])}` : ''
        }`,
        variant: res.errors.length > 0 ? 'info' : 'success',
      });
      await loadWorkspaceData(token);
    } catch (err) {
      toast({
        title: 'Gagal sinkron status server',
        description: err instanceof Error ? sanitizeServerText(err.message) : 'Terjadi kesalahan koneksi server',
        variant: 'error',
      });
    } finally {
      setSyncingServer(false);
    }
  };

  const openPaymentModal = (preselectedCustomer?: BranchCustomerRow) => {
    const targetCust = preselectedCustomer || customers[0];
    setPayCustomerId(targetCust ? String(targetCust.id) : '');
    const defaultAmt = targetCust
      ? Number(targetCust.total_unpaid) > 0
        ? String(targetCust.total_unpaid)
        : Number(targetCust.package_price) > 0
          ? String(targetCust.package_price)
          : ''
      : '';
    setPayAmount(defaultAmt);
    setPayDate(getLocalDate());
    setPayMethod('cash');
    const defAcc = cashAccounts.find((a) => a.is_default) || cashAccounts[0];
    setPayCashAccountId(defAcc ? String(defAcc.id) : '');
    setPayNotes('');
    setPayProofName('');
    setPayProofDataUrl('');
    setPayAttemptKey(`cbg-${branch?.id || 0}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    setPayModalOpen(true);
  };

  const handleProofUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast({ title: 'Bukti harus berupa file gambar (PNG/JPG/WEBP)', variant: 'error' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast({ title: 'Ukuran bukti pembayaran maksimal 2 MB', variant: 'error' });
      return;
    }
    setPayProofName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPayProofDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSubmittingPay(true);
    try {
      const resp = await branchFetch<{
        paymentNumber: string;
        branchShareAmount?: number;
        hqNetAmount?: number;
        duplicate?: boolean;
      }>(
        '/api/cabang/payments',
        {
          method: 'POST',
          body: JSON.stringify({
            customerId: Number(payCustomerId),
            amount: Number(payAmount),
            paidAt: payDate,
            paymentMethod: payMethod,
            cashAccountId: Number(payCashAccountId || 0) || undefined,
            notes: payNotes,
            proofFileName: payProofName,
            proofDataUrl: payProofDataUrl,
            idempotencyKey: payAttemptKey,
          }),
        },
        token
      );
      setPayModalOpen(false);
      const hasSplit = typeof resp.hqNetAmount === 'number';
      toast({
        title: resp.duplicate
          ? `Laporan pembayaran ${resp.paymentNumber} sudah tercatat`
          : `Pembayaran ${resp.paymentNumber} dikirim (Menunggu Verifikasi)`,
        description: hasSplit
          ? `Setor Pusat: ${formatRupiah(resp.hqNetAmount || 0)} · Fee Cabang: ${formatRupiah(resp.branchShareAmount || 0)}. Menunggu verifikasi Admin Utama.`
          : 'Admin Utama akan memeriksa dan memverifikasi pembayaran ini.',
        variant: 'success',
      });
      await loadWorkspaceData(token);
      if (activeTab === 'reports') {
        await loadReports(token);
      }
    } catch (err) {
      setPayAttemptKey(`cbg-${branch?.id || 0}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      toast({
        title: 'Gagal mengirim pembayaran',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    } finally {
      setSubmittingPay(false);
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    return customers.filter((c) => {
      if (custServiceFilter !== 'all' && c.service_type !== custServiceFilter) return false;
      if (custConnFilter !== 'all' && c.connection_status !== custConnFilter) return false;
      if (custStatusFilter === 'active' && c.status !== 'active') return false;
      if (custStatusFilter === 'inactive_group' && c.status === 'active') return false;
      if (!q) return true;
      return (
        c.full_name.toLowerCase().includes(q) ||
        c.customer_code.toLowerCase().includes(q) ||
        (c.area || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q) ||
        (c.pppoe_username || '').toLowerCase().includes(q) ||
        (c.ip_address || '').toLowerCase().includes(q)
      );
    });
  }, [customers, custSearch, custServiceFilter, custConnFilter, custStatusFilter]);

  const filteredPayments = useMemo(() => {
    const q = paySearch.trim().toLowerCase();
    return payments.filter((p) => {
      if (payStatusFilter !== 'all' && p.status !== payStatusFilter) return false;
      if (!q) return true;
      return (
        p.payment_number.toLowerCase().includes(q) ||
        p.customer_name.toLowerCase().includes(q) ||
        p.customer_code.toLowerCase().includes(q)
      );
    });
  }, [payments, paySearch, payStatusFilter]);

  const selectedPayCustomer = customers.find((c) => String(c.id) === payCustomerId);

  const connectionCounts = useMemo(() => {
    let online = 0;
    let offline = 0;
    for (const c of customers) {
      if (c.connection_status === 'online') online += 1;
      else offline += 1;
    }
    return { total: customers.length, online, offline };
  }, [customers]);

  const modalFilteredCustomers = useMemo(() => {
    const q = connModalSearch.trim().toLowerCase();
    return customers.filter((c) => {
      if (connModalTab === 'online' && c.connection_status !== 'online') return false;
      if (connModalTab === 'offline' && c.connection_status === 'online') return false;
      if (connModalService !== 'all' && c.service_type !== connModalService) return false;
      if (!q) return true;
      return (
        c.full_name.toLowerCase().includes(q) ||
        c.customer_code.toLowerCase().includes(q) ||
        (c.area || '').toLowerCase().includes(q) ||
        (c.pppoe_username || '').toLowerCase().includes(q) ||
        (c.ip_address || '').toLowerCase().includes(q) ||
        (c.package_name || '').toLowerCase().includes(q)
      );
    });
  }, [customers, connModalTab, connModalService, connModalSearch]);

  // --- LOGIN VIEW ---
  if (!token || !branch) {
    return (
      <div className="min-h-screen bg-[#F7F5FA] dark:bg-[#100C18] text-[#241B32] dark:text-[#F4EFFA] flex items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <Panel className="p-6 sm:p-8 space-y-6">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-[#9333EA] to-[#EC4899] flex items-center justify-center shrink-0 overflow-hidden shadow-md">
                {branding?.isp_logo_data_url ? (
                  <img
                    src={branding.isp_logo_data_url}
                    alt={branding.isp_name}
                    className="h-full w-full object-cover bg-white"
                  />
                ) : (
                  <Building2 className="h-5 w-5 text-white" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-base font-bold truncate">
                  {branding?.isp_name || 'Khalifa Network'} — Portal Cabang
                </div>
                <div className="text-xs text-[#766B83] dark:text-[#9D8FB5] truncate">
                  Login Khusus Pengelola Cabang
                </div>
              </div>
            </div>

            {authError && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-[#DC2626] dark:text-rose-300 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4 text-xs">
              <div>
                <label className="block mb-1.5 font-semibold">Username Cabang</label>
                <div className="relative">
                  <User className="h-4 w-4 text-[#766B83] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Masukkan username cabang"
                    className="pl-9"
                    autoComplete="username"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1.5 font-semibold">Password Cabang</label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-[#766B83] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan password cabang"
                    className="pl-9"
                    autoComplete="current-password"
                    required
                  />
                </div>
              </div>
              <Button type="submit" className="w-full" disabled={loggingIn}>
                {loggingIn ? 'Memverifikasi...' : 'Masuk ke Portal Cabang'}
              </Button>
            </form>

            <div className="pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D] text-[11px] text-[#766B83] dark:text-[#9D8FB5] flex items-center justify-between gap-2">
              <span>Akun cabang dikelola oleh Admin Utama</span>
              {branding?.isp_phone && <span>WA: {branding.isp_phone}</span>}
            </div>
          </Panel>
        </div>
      </div>
    );
  }

  const s = dashboard?.summary;

  return (
    <div className="min-h-screen bg-[#F7F5FA] dark:bg-[#100C18] text-[#241B32] dark:text-[#F4EFFA] flex flex-col">
      {/* Top Bar */}
      <header className="nw-topbar sticky top-0 z-30 h-14 px-4 sm:px-6 border-b border-[#E9E2F0] dark:border-[#2B223D] bg-white/90 dark:bg-[#181226]/90 backdrop-blur-md flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-[#9333EA] to-[#EC4899] flex items-center justify-center shrink-0 overflow-hidden">
            {branding?.isp_logo_data_url ? (
              <img src={branding.isp_logo_data_url} alt={branding.isp_name} className="h-full w-full object-cover bg-white" />
            ) : (
              <Building2 className="h-4 w-4 text-white" />
            )}
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-sm font-bold truncate">
              {branch.name}{' '}
              <span className="font-mono text-[11px] font-medium text-[#7E22CE] dark:text-[#D8B4FE]">
                ({branch.branch_code})
              </span>
            </div>
            <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] truncate">
              {branding?.isp_name || 'Khalifa Network'} · Portal Cabang
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleSyncServer()}
            disabled={syncingServer}
            title="Sinkronkan status koneksi pelanggan langsung dari server billing"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingServer ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">
              {syncingServer ? 'Sinkronisasi...' : 'Sinkron Status Server'}
            </span>
          </Button>
          <Button size="sm" onClick={() => openPaymentModal()} disabled={customers.length === 0}>
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Input Pembayaran</span>
          </Button>
          <PWAInstallButton compact />
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSessionExpired}
            title="Keluar dari Portal Cabang"
          >
            <LogOut className="h-3.5 w-3.5 text-[#DC2626]" />
            <span className="hidden sm:inline text-[#DC2626]">Keluar</span>
          </Button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <Tabs
            value={activeTab}
            onChange={setActiveTab}
            items={[
              { id: 'dashboard', label: 'Dashboard Cabang', icon: <LayoutDashboard className="h-3.5 w-3.5" /> },
              { id: 'customers', label: 'Pelanggan', count: customers.length, icon: <Users className="h-3.5 w-3.5" /> },
              { id: 'payments', label: 'Pembayaran', count: payments.length, icon: <Wallet className="h-3.5 w-3.5" /> },
              { id: 'reports', label: 'Laporan Keuangan', icon: <TrendingUp className="h-3.5 w-3.5" /> },
            ]}
          />
          <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
            Login sebagai <span className="font-mono font-semibold text-[#241B32] dark:text-white">{branch.username}</span>
            {loadingData ? ' · Memperbarui data...' : ''}
          </div>
        </div>

        {/* TAB 1: DASHBOARD */}
        {activeTab === 'dashboard' && s && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <StatCard
                label="Total Pelanggan Cabang"
                value={s.totalCustomers}
                hint={`Aktif: ${s.activeCustomers} · Nonaktif/Isolir: ${s.inactiveCustomers}`}
                icon={<Users className="h-4 w-4" />}
                accent="purple"
              />
              <StatCard
                label="Status Koneksi Pelanggan"
                value={`${connectionCounts.online} Online`}
                hint={`Offline: ${connectionCounts.offline} · Total: ${connectionCounts.total} · Klik untuk detail`}
                icon={<Wifi className="h-4 w-4" />}
                accent={connectionCounts.offline > 0 ? 'warning' : 'success'}
                onClick={() => {
                  setConnModalTab('all');
                  setConnModalService('all');
                  setConnModalSearch('');
                  setConnModalOpen(true);
                }}
              />
              <StatCard
                label="Sisa Tagihan Pelanggan"
                value={formatRupiah(s.remainingBill)}
                hint={`Total Terverifikasi: ${formatRupiah(s.verifiedPaymentsTotal)}`}
                icon={<Wallet className="h-4 w-4" />}
                accent="pink"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard
                label="Total Setoran Pusat"
                value={formatRupiah(s.estimatedHqDepositTotal ?? 0)}
                hint={`${s.estimatedCustomersCount ?? s.totalCustomers} plg · Bruto ${formatRupiah(s.estimatedGrossPackageTotal ?? 0)} · Komisi ${formatRupiah(s.estimatedResellerFeeTotal ?? 0)}`}
                icon={<TrendingUp className="h-4 w-4" />}
                accent="purple"
              />
              <StatCard
                label="Setoran ke Pusat"
                value={formatRupiah(s.verifiedHqDepositTotal)}
                hint={`Bruto Pelanggan: ${formatRupiah(s.verifiedPaymentsTotal)}`}
                icon={<CheckCircle2 className="h-4 w-4" />}
                accent="success"
              />
              <StatCard
                label="Menunggu Verifikasi Admin"
                value={formatRupiah(s.pendingPaymentsTotal)}
                hint={`Pusat: ${formatRupiah(s.pendingHqDepositTotal)} · Fee: ${formatRupiah(s.pendingBranchIncomeTotal)}`}
                icon={<Clock className="h-4 w-4" />}
                accent="warning"
              />
              <StatCard
                label="Pembayaran Ditolak"
                value={formatRupiah(s.rejectedPaymentsTotal)}
                hint={`${s.rejectedPaymentsCount} transaksi tidak sah`}
                icon={<XCircle className="h-4 w-4" />}
                accent="danger"
              />
            </div>

            <Panel className="overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold">Laporan Pembayaran Terbaru Cabang</h2>
                  <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                    Status berubah menjadi Terverifikasi setelah disetujui Admin Utama.
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => setActiveTab('payments')}>
                  Lihat Semua
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83]">
                      <th className="px-4 py-2.5 text-left font-semibold">No. Pembayaran</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Pelanggan</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Metode</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Nominal &amp; Pembagian</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                    {(dashboard?.recentPayments || []).map((py) => {
                      const branchShare = Number(py.branch_share_amount || 0);
                      const hqNet =
                        py.hq_net_amount !== undefined && py.hq_net_amount !== null
                          ? Number(py.hq_net_amount)
                          : Math.max(0, Number(py.total_paid || 0) - branchShare);
                      return (
                        <tr key={py.id}>
                          <td className="px-4 py-2.5">
                            <div className="font-mono font-semibold">{py.payment_number}</div>
                            <div className="text-[11px] text-[#766B83]">{formatTanggalIndo(py.paid_at)}</div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-semibold">{py.customer_name}</div>
                            <div className="font-mono text-[11px] text-[#766B83]">{py.customer_code}</div>
                          </td>
                          <td className="px-4 py-2.5 uppercase font-mono">{py.payment_method}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            <div className="font-semibold">{formatRupiah(py.total_paid)}</div>
                            <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                              Pusat: {formatRupiah(hqNet)} · Fee: {formatRupiah(branchShare)}
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <BillingStatusBadge status={py.status} />
                            {py.status === 'rejected' && py.rejection_reason && (
                              <div className="mt-0.5 text-[11px] text-[#DC2626]">
                                Alasan: {py.rejection_reason}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {(dashboard?.recentPayments || []).length === 0 && (
                <EmptyState
                  title="Belum ada pembayaran dikirim"
                  description="Gunakan tombol Input Pembayaran untuk melaporkan setoran pelanggan cabang."
                />
              )}
            </Panel>
          </div>
        )}

        {/* TAB 2: PELANGGAN CABANG */}
        {activeTab === 'customers' && (
          <div className="space-y-4">
            <Panel className="p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <SearchField
                  value={custSearch}
                  onChange={setCustSearch}
                  placeholder="Cari nama, kode, PPPoE, atau IP..."
                />
                <Select
                  value={custServiceFilter}
                  onChange={(e) => setCustServiceFilter(e.target.value as typeof custServiceFilter)}
                >
                  <option value="all">Semua Tipe Koneksi</option>
                  <option value="pppoe">PPPoE</option>
                  <option value="static_ip">IP Static</option>
                  <option value="hotspot">Hotspot</option>
                </Select>
                <Select
                  value={custConnFilter}
                  onChange={(e) => setCustConnFilter(e.target.value as typeof custConnFilter)}
                >
                  <option value="all">Semua Status Koneksi</option>
                  <option value="online">Online</option>
                  <option value="offline">Offline</option>
                  <option value="unknown">Belum Dicek</option>
                </Select>
                <Select
                  value={custStatusFilter}
                  onChange={(e) => setCustStatusFilter(e.target.value as typeof custStatusFilter)}
                >
                  <option value="all">Semua Status Layanan</option>
                  <option value="active">Pelanggan Aktif</option>
                  <option value="inactive_group">Tidak Aktif / Terisolir</option>
                </Select>
              </div>
            </Panel>

            <Panel className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                      <th className="px-4 py-3 text-left font-semibold">Identitas Pelanggan</th>
                      <th className="px-4 py-3 text-left font-semibold">Paket &amp; Layanan</th>
                      <th className="px-4 py-3 text-left font-semibold">Status Koneksi Server</th>
                      <th className="px-4 py-3 text-left font-semibold">Status Layanan</th>
                      <th className="px-4 py-3 text-right font-semibold">Ringkasan Pembayaran</th>
                      <th className="px-4 py-3 text-right font-semibold">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                    {filteredCustomers.map((c) => {
                      const connLabel =
                        c.service_type === 'static_ip'
                          ? `IP Static · ${c.ip_address || '-'}`
                          : c.service_type === 'hotspot'
                            ? `Hotspot · ${c.pppoe_username || '-'}`
                            : `PPPoE · ${c.pppoe_username || '-'}`;
                      return (
                        <tr key={c.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 transition-colors">
                          <td className="px-4 py-3 max-w-[240px]">
                            <div className="font-semibold text-[#241B32] dark:text-slate-100">{c.full_name}</div>
                            <div className="font-mono text-[11px] text-[#766B83] dark:text-slate-400">
                              {c.customer_code} {c.whatsapp_number ? `· ${c.whatsapp_number}` : ''}
                            </div>
                            <div className="text-[11px] text-[#766B83] dark:text-slate-400 truncate">
                              {c.area || 'Umum'} — {c.address || '-'}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold">{c.package_name || '-'}</div>
                            <div className="text-[11px] font-mono text-[#766B83] dark:text-slate-400">
                              {formatRupiah(c.package_price)} · {connLabel}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <BillingStatusBadge status={c.connection_status} />
                            <div className="text-[11px] text-[#766B83] dark:text-slate-400 mt-0.5">
                              {c.service_type === 'static_ip' ? 'IP Static' : c.service_type === 'hotspot' ? 'Hotspot' : 'PPPoE'}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <BillingStatusBadge status={c.status} />
                            <div className="mt-1">
                              <BillingStatusBadge status={c.payment_status} />
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            <div className="text-[#16A34A] dark:text-emerald-400 font-semibold">
                              Lunas: {formatRupiah(c.total_paid_verified)}
                            </div>
                            {Number(c.total_paid_pending) > 0 && (
                              <div className="text-[11px] text-[#D97706] dark:text-amber-400">
                                Pending: {formatRupiah(c.total_paid_pending)}
                              </div>
                            )}
                            <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                              Sisa: {formatRupiah(c.total_unpaid)}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Button size="sm" variant="secondary" onClick={() => openPaymentModal(c)}>
                              <Wallet className="h-3.5 w-3.5 text-[#9333EA]" />
                              Bayar
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {filteredCustomers.length === 0 && (
                <EmptyState
                  title="Belum ada pelanggan ditugaskan"
                  description="Hubungi Admin Utama untuk menugaskan pelanggan ke cabang ini atau ubah filter pencarian."
                />
              )}
            </Panel>
          </div>
        )}

        {/* TAB 3: INPUT & RIWAYAT PEMBAYARAN */}
        {activeTab === 'payments' && (
          <div className="space-y-4">
            <Panel className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 text-xs">
                <SearchField
                  value={paySearch}
                  onChange={setPaySearch}
                  placeholder="Cari nomor pembayaran atau nama pelanggan..."
                />
                <Select value={payStatusFilter} onChange={(e) => setPayStatusFilter(e.target.value)}>
                  <option value="all">Semua Status Verifikasi</option>
                  <option value="pending">Menunggu Verifikasi</option>
                  <option value="verified">Terverifikasi</option>
                  <option value="rejected">Ditolak</option>
                </Select>
              </div>
              <Button size="sm" onClick={() => openPaymentModal()} disabled={customers.length === 0}>
                <Plus className="h-3.5 w-3.5" />
                Kirim Laporan Pembayaran
              </Button>
            </Panel>

            <Panel className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                      <th className="px-4 py-3 text-left font-semibold">No. Pembayaran</th>
                      <th className="px-4 py-3 text-left font-semibold">Pelanggan</th>
                      <th className="px-4 py-3 text-left font-semibold">Metode &amp; Keterangan</th>
                      <th className="px-4 py-3 text-right font-semibold">Nominal &amp; Pembagian</th>
                      <th className="px-4 py-3 text-left font-semibold">Status &amp; Verifikasi</th>
                      <th className="px-4 py-3 text-right font-semibold">Bukti</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                    {filteredPayments.map((py) => {
                      const branchShare = Number(py.branch_share_amount || 0);
                      const hqNet =
                        py.hq_net_amount !== undefined && py.hq_net_amount !== null
                          ? Number(py.hq_net_amount)
                          : Math.max(0, Number(py.total_paid || 0) - branchShare);
                      return (
                      <tr key={py.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold">{py.payment_number}</div>
                          <div className="text-[11px] text-[#766B83]">{formatTanggalIndo(py.paid_at)}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold">{py.customer_name}</div>
                          <div className="font-mono text-[11px] text-[#766B83]">{py.customer_code}</div>
                        </td>
                        <td className="px-4 py-3 max-w-[220px]">
                          <div className="uppercase font-mono">{py.payment_method}</div>
                          <div className="text-[11px] text-[#766B83] truncate">
                            {py.cash_account_name || '-'} {py.notes ? `· ${py.notes}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          <div className="font-semibold">{formatRupiah(py.total_paid)}</div>
                          <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                            Setor Pusat: {formatRupiah(hqNet)}
                          </div>
                          <div className="text-[11px] text-[#7E22CE] dark:text-[#D8B4FE]">
                            Fee Cabang: {formatRupiah(branchShare)}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <BillingStatusBadge status={py.status} />
                          {py.status === 'pending' && (
                            <div className="mt-0.5 text-[11px] text-[#D97706] dark:text-amber-400">
                              Menunggu verifikasi Admin Utama
                            </div>
                          )}
                          {py.status === 'verified' && py.verified_by && (
                            <div className="mt-0.5 text-[11px] text-[#16A34A] dark:text-emerald-400">
                              Disetujui oleh {py.verified_by}
                            </div>
                          )}
                          {py.status === 'rejected' && (
                            <div className="mt-1 rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/30 px-2 py-1 text-[11px] text-[#DC2626] dark:text-rose-300">
                              Alasan: {py.rejection_reason || 'Ditolak Admin Utama'}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {py.proof_data_url ? (
                            <Button variant="ghost" size="sm" onClick={() => setProofPreview(py)}>
                              <Eye className="h-3.5 w-3.5" />
                              Lihat
                            </Button>
                          ) : (
                            <span className="text-[#766B83]">-</span>
                          )}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {filteredPayments.length === 0 && (
                <EmptyState
                  title="Belum ada riwayat pembayaran"
                  description="Setiap pembayaran yang dikirim akan berstatus Menunggu Verifikasi hingga disetujui Admin Utama."
                />
              )}
            </Panel>
          </div>
        )}

        {/* TAB 4: LAPORAN KEUANGAN CABANG */}
        {activeTab === 'reports' && (
          <div className="space-y-6">
            <Panel className="p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={reportFilterMode}
                  onChange={(e) => setReportFilterMode(e.target.value as 'month' | 'range')}
                  className="w-40"
                >
                  <option value="month">Filter Per Bulan</option>
                  <option value="range">Filter Rentang Tanggal</option>
                </Select>
                {reportFilterMode === 'month' ? (
                  <Input
                    type="month"
                    value={reportMonth}
                    onChange={(e) => setReportMonth(e.target.value)}
                    className="w-44"
                  />
                ) : (
                  <div className="flex items-center gap-2">
                    <Input
                      type="date"
                      value={reportStart}
                      onChange={(e) => setReportStart(e.target.value)}
                      className="w-36"
                    />
                    <span className="text-[#766B83]">s/d</span>
                    <Input
                      type="date"
                      value={reportEnd}
                      onChange={(e) => setReportEnd(e.target.value)}
                      className="w-36"
                    />
                  </div>
                )}
              </div>
              {reports && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    exportRowsToCsv(
                      `laporan-cabang-${branch.branch_code}-${reports.period.startDate}.csv`,
                      reports.customerSummary.map((r) => ({
                        Kode: r.customer_code,
                        Nama: r.full_name,
                        Paket: r.package_name || '-',
                        Layanan: r.service_type,
                        'Tagihan Periode': r.period_billed,
                        'Bruto Terverifikasi': r.period_verified,
                        'Pemasukan Cabang (Fee)': Number(r.period_branch_income || 0),
                        'Setoran Masuk Pusat': Number(r.period_hq_deposit || 0),
                        'Menunggu Verifikasi': r.period_pending,
                        Ditolak: r.period_rejected,
                        'Sisa Tagihan': r.remaining_balance,
                      }))
                    );
                    toast({ title: 'Laporan CSV cabang diunduh', variant: 'success' });
                  }}
                >
                  <Download className="h-3.5 w-3.5" />
                  Ekspor CSV
                </Button>
              )}
            </Panel>

            {reports && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <StatCard
                    label="Pelanggan Dikelola"
                    value={reports.summary.managedCustomersCount}
                    hint={`Periode ${formatTanggalIndo(reports.period.startDate)} – ${formatTanggalIndo(reports.period.endDate)}`}
                    icon={<Users className="h-4 w-4" />}
                    accent="purple"
                  />
                  <StatCard
                    label="Total Tagihan Pelanggan"
                    value={formatRupiah(reports.summary.periodBilled)}
                    hint={`Akumulasi keseluruhan: ${formatRupiah(reports.summary.overallBilled)}`}
                    icon={<FileText className="h-4 w-4" />}
                    accent="info"
                  />
                  <StatCard
                    label="Pemasukan Cabang (Fee)"
                    value={formatRupiah(reports.summary.verifiedBranchIncome)}
                    hint={`Hak cabang terverifikasi (${reports.summary.verifiedCount} trx)`}
                    icon={<TrendingUp className="h-4 w-4" />}
                    accent="purple"
                  />
                  <StatCard
                    label="Setoran Masuk Pusat"
                    value={formatRupiah(reports.summary.verifiedHqDeposit)}
                    hint={`Bruto Terverifikasi: ${formatRupiah(reports.summary.verifiedRevenue)}`}
                    icon={<CheckCircle2 className="h-4 w-4" />}
                    accent="success"
                  />
                  <StatCard
                    label="Menunggu Verifikasi"
                    value={formatRupiah(reports.summary.pendingTotal)}
                    hint={`Pusat: ${formatRupiah(reports.summary.pendingHqDeposit)} · Fee: ${formatRupiah(reports.summary.pendingBranchIncome)}`}
                    icon={<Clock className="h-4 w-4" />}
                    accent="warning"
                  />
                  <StatCard
                    label="Pembayaran Ditolak"
                    value={formatRupiah(reports.summary.rejectedTotal)}
                    hint={`${reports.summary.rejectedCount} transaksi tidak sah`}
                    icon={<XCircle className="h-4 w-4" />}
                    accent="danger"
                  />
                  <StatCard
                    label="Sisa Tagihan Pelanggan"
                    value={formatRupiah(reports.summary.remainingUnpaidBalance)}
                    hint="Total piutang belum lunas cabang"
                    icon={<Wallet className="h-4 w-4" />}
                    accent="pink"
                  />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <Panel className="overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#E9E2F0] dark:border-[#2B223D]">
                      <h3 className="text-sm font-semibold">Pendapatan Resmi Per Tanggal</h3>
                      <p className="text-[11px] text-[#766B83]">Hanya menghitung pembayaran berstatus Terverifikasi.</p>
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70 text-xs">
                      {reports.revenueByDate.length === 0 ? (
                        <div className="p-6 text-center text-[#766B83]">Belum ada pendapatan terverifikasi pada periode ini.</div>
                      ) : (
                        reports.revenueByDate.map((row) => {
                          const rowBranch = Number(row.branch_income || 0);
                          const rowHq =
                            row.hq_deposit !== undefined && row.hq_deposit !== null
                              ? Number(row.hq_deposit)
                              : Math.max(0, Number(row.verified_amount || 0) - rowBranch);
                          return (
                            <div key={row.date} className="px-4 py-2.5 flex items-center justify-between gap-2">
                              <div>
                                <div className="font-semibold">{formatTanggalIndo(row.date)}</div>
                                <div className="text-[11px] text-[#766B83]">{row.verified_count} transaksi</div>
                              </div>
                              <div className="text-right font-mono tabular-nums">
                                <div className="font-semibold text-[#16A34A] dark:text-emerald-400">
                                  {formatRupiah(row.verified_amount)}
                                </div>
                                <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                                  Pusat: {formatRupiah(rowHq)} · Fee: {formatRupiah(rowBranch)}
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </Panel>

                  <Panel className="lg:col-span-2 overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#E9E2F0] dark:border-[#2B223D]">
                      <h3 className="text-sm font-semibold">Rekapitulasi Keuangan Per Pelanggan Cabang</h3>
                      <p className="text-[11px] text-[#766B83]">
                        Ringkasan tagihan, bruto terverifikasi, hak fee cabang, setoran masuk pusat, pending, dan sisa tagihan.
                      </p>
                    </div>
                    <div className="overflow-x-auto max-h-80 overflow-y-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83]">
                            <th className="px-3 py-2.5 text-left font-semibold">Pelanggan</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Tagihan</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Bruto Lunas</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Fee Cabang</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Setor Pusat</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Pending</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Sisa Tagihan</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                          {reports.customerSummary.map((r) => (
                            <tr key={r.id}>
                              <td className="px-3 py-2">
                                <div className="font-semibold">{r.full_name}</div>
                                <div className="text-[11px] font-mono text-[#766B83]">
                                  {r.customer_code} · {r.package_name || '-'}
                                </div>
                              </td>
                              <td className="px-3 py-2 text-right font-mono">{formatRupiah(r.period_billed)}</td>
                              <td className="px-3 py-2 text-right font-mono font-semibold text-[#16A34A] dark:text-emerald-400">
                                {formatRupiah(r.period_verified)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-[#7E22CE] dark:text-[#D8B4FE]">
                                {formatRupiah(r.period_branch_income || 0)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-semibold">
                                {formatRupiah(
                                  r.period_hq_deposit !== undefined && r.period_hq_deposit !== null
                                    ? r.period_hq_deposit
                                    : Math.max(0, Number(r.period_verified || 0) - Number(r.period_branch_income || 0))
                                )}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-[#D97706] dark:text-amber-400">
                                {formatRupiah(r.period_pending)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-semibold">
                                {formatRupiah(r.remaining_balance)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Panel>
                </div>
              </>
            )}
          </div>
        )}
      </main>

      <footer className="px-6 py-3 border-t border-[#E9E2F0] dark:border-[#2B223D] bg-white/75 dark:bg-[#181226]/75 text-xs text-[#766B83] dark:text-[#9D8FB5] flex flex-wrap items-center justify-between gap-2">
        <span>{branding?.footer_text || `${branding?.isp_name || 'Khalifa Network'} · Portal Cabang`}</span>
        <span>Cabang: {branch.name} ({branch.branch_code})</span>
      </footer>

      {/* Input Payment Modal */}
      <Modal
        open={payModalOpen}
        onClose={() => setPayModalOpen(false)}
        title="Input Pembayaran Cabang"
        subtitle="Laporan pembayaran berstatus Menunggu Verifikasi hingga disetujui Admin Utama."
        size="md"
      >
        <form onSubmit={handleSubmitPayment} className="space-y-3 text-xs">
          <div>
            <label className="block mb-1 font-semibold">Pilih Pelanggan Cabang *</label>
            <Select
              value={payCustomerId}
              onChange={(e) => {
                const val = e.target.value;
                setPayCustomerId(val);
                const found = customers.find((c) => String(c.id) === val);
                if (found) {
                  setPayAmount(
                    Number(found.total_unpaid) > 0
                      ? String(found.total_unpaid)
                      : Number(found.package_price) > 0
                        ? String(found.package_price)
                        : ''
                  );
                }
              }}
              required
            >
              <option value="">-- Pilih Pelanggan --</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} ({c.customer_code}) — Sisa: {formatRupiah(c.total_unpaid)}
                </option>
              ))}
            </Select>
          </div>

          {selectedPayCustomer && (
            <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3 flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold flex flex-wrap items-center gap-1.5">
                  <span>{selectedPayCustomer.package_name || 'Paket Internet'}</span>
                  {selectedPayCustomer.customer_category === 'reseller' && (
                    <span className="inline-flex items-center rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 px-1.5 py-0.5 text-[10px] font-semibold">
                      Reseller · Pot. {formatRupiah(Number(selectedPayCustomer.reseller_share_amount || 0))}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[#766B83]">
                  Sisa tagihan saat ini: <span className="font-mono font-semibold">{formatRupiah(selectedPayCustomer.total_unpaid)}</span>
                </div>
              </div>
              <BillingStatusBadge status={selectedPayCustomer.payment_status} />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold">Nominal Pembayaran (IDR) *</label>
              <Input
                type="number"
                min={1}
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder="165000"
                required
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Tanggal Pembayaran *</label>
              <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} required />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Metode Pembayaran</label>
              <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}>
                <option value="cash">Tunai (Cash)</option>
                <option value="bank_transfer">Transfer Bank</option>
                <option value="qris">QRIS</option>
                <option value="va">Virtual Account</option>
                <option value="dana">DANA</option>
                <option value="seabank">SeaBank</option>
                <option value="manual">Setoran Manual</option>
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-semibold">Rekening / Kas Tujuan *</label>
              {cashAccounts.length === 0 ? (
                <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-[11px] text-[#DC2626] dark:text-rose-300">
                  Belum ada rekening kas aktif yang diizinkan untuk cabang ini. Hubungi Admin Utama.
                </div>
              ) : (
                <Select value={payCashAccountId} onChange={(e) => setPayCashAccountId(e.target.value)} required>
                  {cashAccounts.map((ca) => (
                    <option key={ca.id} value={ca.id}>
                      {ca.name}
                      {ca.account_number && ca.account_number !== '-' ? ` (${ca.account_number})` : ''}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          </div>

          <div>
            <label className="block mb-1 font-semibold">Keterangan</label>
            <Input
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              placeholder="Catatan pembayaran pelanggan / referensi transfer"
            />
          </div>

          {(() => {
            const numericPayAmount = Math.max(0, Math.round(Number(payAmount || 0)));
            if (numericPayAmount <= 0) return null;
            const configuredFee = Math.max(0, Math.round(Number(branch.fee_amount || 0)));
            const configuredCustomerShare =
              selectedPayCustomer?.customer_category === 'reseller'
                ? Math.max(0, Math.round(Number(selectedPayCustomer.reseller_share_amount || 0)))
                : 0;
            const usingResellerShare = configuredCustomerShare > 0;
            const effectiveShareFee = usingResellerShare ? configuredCustomerShare : configuredFee;
            const previewBranchFee = Math.min(numericPayAmount, effectiveShareFee);
            const previewHqDeposit = Math.max(0, numericPayAmount - previewBranchFee);
            return (
              <div className="rounded-xl border border-[#D8B4FE] dark:border-[#3A2D54] bg-[#FAF5FF] dark:bg-[#1E1730] p-3 space-y-1.5">
                <div className="text-[11px] font-semibold text-[#7E22CE] dark:text-[#D8B4FE]">
                  {usingResellerShare
                    ? 'Rincian Pembagian Otomatis (Potongan Reseller Pelanggan)'
                    : 'Rincian Pembagian Otomatis (Pola A)'}
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#766B83] dark:text-slate-300">Pelunasan Tagihan Pelanggan</span>
                  <span className="font-mono font-semibold">{formatRupiah(numericPayAmount)}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#766B83] dark:text-slate-300">
                    {usingResellerShare ? 'Bagian Reseller (Per Pelanggan)' : 'Pemasukan Cabang (Fee Tetap)'}
                  </span>
                  <span className="font-mono font-semibold text-[#7E22CE] dark:text-[#D8B4FE]">
                    {formatRupiah(previewBranchFee)}
                  </span>
                </div>
                <div className="pt-1.5 border-t border-[#E9D5FF] dark:border-[#2C2240] flex items-center justify-between text-xs font-bold">
                  <span>Wajib Setor ke Pusat (Laporan Utama)</span>
                  <span className="font-mono text-[#16A34A] dark:text-emerald-400">
                    {formatRupiah(previewHqDeposit)}
                  </span>
                </div>
              </div>
            );
          })()}

          <div>
            <label className="block mb-1 font-semibold">
              Upload Bukti Transfer / Setor ke Pusat (Opsional, maks. 2 MB)
            </label>
            <label className="flex items-center gap-2 rounded-xl border border-dashed border-[#D8B4FE] dark:border-[#34294B] px-3 py-2.5 cursor-pointer hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]">
              <Upload className="h-4 w-4 text-[#9333EA]" />
              <span className="truncate text-[#766B83] dark:text-slate-300">
                {payProofName || 'Pilih gambar bukti setor / transfer (PNG/JPG/WEBP)...'}
              </span>
              <input type="file" accept="image/*" onChange={handleProofUpload} className="hidden" />
            </label>
            {payProofDataUrl && (
              <img src={payProofDataUrl} alt="Preview bukti" className="mt-2 max-h-36 rounded-xl border border-[#E9E2F0]" />
            )}
          </div>

          <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/20 px-3 py-2 text-[11px] text-[#D97706] dark:text-amber-300 flex items-start gap-2">
            <Activity className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>
              Pembayaran yang dikirim akan berstatus <strong>Menunggu Verifikasi</strong> dan baru tercatat resmi setelah disetujui Admin Utama.
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button type="button" variant="ghost" size="sm" onClick={() => setPayModalOpen(false)}>
              Batal
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!payCustomerId || !payAmount || !payCashAccountId || cashAccounts.length === 0 || submittingPay}
            >
              {submittingPay ? 'Mengirim...' : 'Kirim ke Admin Utama'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(proofPreview)}
        onClose={() => setProofPreview(null)}
        title={proofPreview ? `Bukti Pembayaran ${proofPreview.payment_number}` : 'Bukti Pembayaran'}
      >
        {proofPreview?.proof_data_url && (
          <img
            src={proofPreview.proof_data_url}
            alt={proofPreview.proof_file_name || 'Bukti'}
            className="max-h-96 mx-auto rounded-xl"
          />
        )}
      </Modal>

      <Modal
        open={connModalOpen}
        onClose={() => setConnModalOpen(false)}
        title="Status Koneksi Pelanggan"
        subtitle={`Sinkronisasi otomatis dengan server billing${
          lastSyncedAt
            ? ` · Update ${new Date(lastSyncedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
            : ''
        }`}
        size="xl"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => setConnModalTab('all')}
              className={`rounded-xl border px-3 py-2.5 text-left transition ${
                connModalTab === 'all'
                  ? 'border-[#9333EA] bg-[#FAF5FF] dark:bg-[#231938]'
                  : 'border-[#E9E2F0] dark:border-[#2C2240] hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]'
              }`}
            >
              <div className="text-[11px] text-[#766B83] dark:text-slate-400">Total Pelanggan</div>
              <div className="text-lg font-bold font-mono">{connectionCounts.total}</div>
            </button>
            <button
              type="button"
              onClick={() => setConnModalTab('online')}
              className={`rounded-xl border px-3 py-2.5 text-left transition ${
                connModalTab === 'online'
                  ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : 'border-[#E9E2F0] dark:border-[#2C2240] hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]'
              }`}
            >
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                <Wifi className="h-3 w-3" /> Online
              </div>
              <div className="text-lg font-bold font-mono text-emerald-700 dark:text-emerald-400">
                {connectionCounts.online}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setConnModalTab('offline')}
              className={`rounded-xl border px-3 py-2.5 text-left transition ${
                connModalTab === 'offline'
                  ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/30'
                  : 'border-[#E9E2F0] dark:border-[#2C2240] hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]'
              }`}
            >
              <div className="text-[11px] text-rose-700 dark:text-rose-300 flex items-center gap-1">
                <WifiOff className="h-3 w-3" /> Offline
              </div>
              <div className="text-lg font-bold font-mono text-rose-700 dark:text-rose-400">
                {connectionCounts.offline}
              </div>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex-1">
              <SearchField
                value={connModalSearch}
                onChange={setConnModalSearch}
                placeholder="Cari nama, kode, username, IP, atau paket..."
              />
            </div>
            <Select
              value={connModalService}
              onChange={(e) => setConnModalService(e.target.value as typeof connModalService)}
              className="sm:w-44"
            >
              <option value="all">Semua Layanan</option>
              <option value="pppoe">PPPoE</option>
              <option value="static_ip">IP Static</option>
              <option value="hotspot">Hotspot</option>
            </Select>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleSyncServer()}
              disabled={syncingServer}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingServer ? 'animate-spin' : ''}`} />
              {syncingServer ? 'Sinkronisasi...' : 'Sinkron Sekarang'}
            </Button>
          </div>

          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] overflow-hidden max-h-[55vh] overflow-y-auto">
            {modalFilteredCustomers.length === 0 ? (
              <div className="p-8 text-center text-[#766B83] dark:text-slate-400">
                Tidak ada pelanggan yang sesuai filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-[#FAF8FD] dark:bg-[#1E1730] border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold">Pelanggan</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Layanan / Akses</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Status Koneksi</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Status Akun</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                    {modalFilteredCustomers.map((c) => {
                      const accessText =
                        c.service_type === 'static_ip'
                          ? c.ip_address || '-'
                          : c.pppoe_username || c.ip_address || '-';
                      return (
                        <tr key={c.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60">
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-[#241B32] dark:text-slate-100">{c.full_name}</div>
                            <div className="text-[11px] font-mono text-[#766B83] dark:text-slate-400">
                              {c.customer_code}
                              {c.area ? ` · ${c.area}` : ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-mono text-[11px] font-medium">{accessText}</div>
                            <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                              {c.service_type === 'static_ip' ? 'IP Static' : c.service_type === 'hotspot' ? 'Hotspot' : 'PPPoE'}
                              {c.package_name ? ` · ${c.package_name}` : ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <BillingStatusBadge status={c.connection_status} />
                          </td>
                          <td className="px-3 py-2.5">
                            <BillingStatusBadge status={c.status} />
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setConnModalOpen(false);
                                openPaymentModal(c);
                              }}
                            >
                              <Wallet className="h-3.5 w-3.5 text-[#9333EA]" />
                              Bayar
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
