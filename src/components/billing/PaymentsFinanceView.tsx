import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  ArchiveRestore,
  CheckCircle2,
  Download,
  Edit3,
  Landmark,
  Plus,
  Printer,
  RotateCcw,
  Star,
  Trash2,
  XCircle,
  TrendingUp,
  TrendingDown,
  Wallet,
  Receipt,
  MessageSquare,
  MessageSquareOff,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { MonthYearPicker } from './MonthYearPicker';
import {
  exportRowsToCsv,
  exportRowsToExcel,
  formatPeriodeIndo,
  formatRupiah,
  formatTanggalIndo,
  generateReceiptPdf,
  generateReportPdf,
  getLocalDate,
  getLocalPeriod,
} from '../../lib/billingFormat';
import { useAppStore } from '../../store/authStore';
import {
  Button,
  ChartCard,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Pagination,
  Panel,
  SearchField,
  Select,
  StatCard,
  useToast,
} from '../ui';
import { BillingStatusBadge } from './BillingStatus';

interface CashAccount {
  id: number;
  name: string;
  bank_name?: string;
  account_type: string;
  account_number: string;
  holder_name: string;
  balance: number;
  is_active?: number | boolean;
  is_default?: number | boolean;
  is_archived?: number | boolean;
  payment_count?: number;
  expense_count?: number;
  verified_income?: number;
  total_expense?: number;
  period_filtered?: boolean;
  period_income?: number;
  period_expense?: number;
  period_balance?: number;
  period_payment_count?: number;
  period_expense_count?: number;
}

interface PaymentRow {
  id: number;
  payment_number: string;
  customer_id: number;
  customer_code: string;
  customer_name: string;
  cash_account_name: string;
  payment_method: string;
  amount: number;
  admin_fee: number;
  total_paid: number;
  status: string;
  proof_file_name: string;
  proof_data_url: string;
  notes: string;
  paid_at: string;
  verified_by: string;
  submitted_by_branch_id?: number | null;
  branch_name?: string | null;
  branch_code?: string | null;
  branch_share_amount?: number;
  hq_net_amount?: number;
  rejection_reason?: string;
  rejected_by?: string;
  rejected_at?: string | null;
}

export function PaymentsFinanceView({ mode }: { mode: 'payments' | 'finance' }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const user = useAppStore((s) => s.user);
  const theme = useAppStore((s) => s.theme);
  const canWritePayments =
    user?.roles.includes('super_admin') || user?.permissions.includes('payments:write');

  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterMethod, setFilterMethod] = useState('all');
  const [filterBranchId, setFilterBranchId] = useState('all');
  const getMonthBounds = (ym: string) => {
    const [yStr, mStr] = ym.split('-');
    const lastDay = new Date(Number(yStr), Number(mStr), 0).getDate();
    return {
      start: `${ym}-01`,
      end: `${ym}-${String(lastDay).padStart(2, '0')}`,
    };
  };
  const [payPeriodMode, setPayPeriodMode] = useState<'month' | 'all'>('month');
  const [payMonth, setPayMonth] = useState(() => getLocalPeriod());
  const [financeMonth, setFinanceMonth] = useState(() => getLocalPeriod());
  const [financeFilterMode, setFinanceFilterMode] = useState<'month' | 'range' | 'all'>('month');
  const financeAllTime = financeFilterMode === 'all';
  const [startDate, setStartDate] = useState(() => getMonthBounds(getLocalPeriod()).start);
  const [endDate, setEndDate] = useState(() => getMonthBounds(getLocalPeriod()).end);

  // Confirmations & Reject Modal
  const [confirmPaymentAction, setConfirmPaymentAction] = useState<{
    row: PaymentRow;
    action: 'cancel' | 'refund';
  } | null>(null);
  const [rejectModalRow, setRejectModalRow] = useState<PaymentRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [confirmAccountDelete, setConfirmAccountDelete] = useState<CashAccount | null>(null);

  // Payment modal
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payCustomerId, setPayCustomerId] = useState('');
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<number[]>([]);
  const [payMethod, setPayMethod] = useState<'cash' | 'bank_transfer' | 'qris' | 'va' | 'dana' | 'seabank' | 'manual'>('cash');
  const [cashAccountId, setCashAccountId] = useState('1');
  const [payAmount, setPayAmount] = useState('');
  const [payAdminFee, setPayAdminFee] = useState('0');
  const [payStatus, setPayStatus] = useState<'verified' | 'pending'>('verified');
  const [payDate, setPayDate] = useState(() => getLocalDate());
  const [payNotes, setPayNotes] = useState('');
  const [paySendWa, setPaySendWa] = useState(true);
  const [payAttemptKey, setPayAttemptKey] = useState('');
  const [proofFileName, setProofFileName] = useState('');
  const [proofDataUrl, setProofDataUrl] = useState('');
  const [proofPreview, setProofPreview] = useState<PaymentRow | null>(null);

  // Finance tabs & table filtering/pagination
  const [activeReport, setActiveReport] = useState<
    | 'pnl'
    | 'daily'
    | 'monthly'
    | 'annual'
    | 'unpaid'
    | 'receivables'
    | 'payments'
    | 'expenses'
    | 'isolated'
    | 'active_inactive'
  >('pnl');
  const [reportSearch, setReportSearch] = useState('');
  const [reportPage, setReportPage] = useState(1);

  const [expModalOpen, setExpModalOpen] = useState(false);
  const [expForm, setExpForm] = useState({
    cashAccountId: '1',
    category: 'Operasional',
    description: '',
    amount: '',
    expenseDate: getLocalDate(),
  });

  const [showArchivedAccounts, setShowArchivedAccounts] = useState(false);
  const [filterCashAccountId, setFilterCashAccountId] = useState('');
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [accountForm, setAccountForm] = useState({
    id: 0,
    name: '',
    bank_name: '',
    account_type: 'bank' as 'cash' | 'bank' | 'qris' | 'va',
    account_number: '',
    holder_name: '',
    balance: 0,
    is_active: true,
    is_default: false,
  });

  const { data: cashAccounts = [] } = useQuery({
    queryKey: [
      'billing-cash-accounts',
      mode === 'finance' && showArchivedAccounts,
      mode === 'finance' && !financeAllTime ? startDate : '',
      mode === 'finance' && !financeAllTime ? endDate : '',
    ],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (mode === 'finance' && showArchivedAccounts) qs.set('includeArchived', '1');
      if (mode === 'finance' && !financeAllTime && startDate && endDate) {
        qs.set('startDate', startDate);
        qs.set('endDate', endDate);
      }
      const query = qs.toString();
      return apiFetch<CashAccount[]>(`/api/billing/cash-accounts${query ? `?${query}` : ''}`);
    },
  });
  const activeCashAccounts = cashAccounts.filter(
    (ca) => !ca.is_archived && ca.is_active !== 0 && ca.is_active !== false
  );

  const { data: companySettings } = useQuery({
    queryKey: ['billing-branding'],
    queryFn: () =>
      apiFetch<{ isp_name: string; isp_address: string; isp_phone: string; isp_logo_data_url?: string; footer_text?: string }>('/api/billing/branding'),
  });

  const { data: branchesList } = useQuery({
    queryKey: ['billing-branches-filter'],
    queryFn: () => apiFetch<{ items: Array<{ id: number; name: string; branch_code: string }> }>('/api/billing/branches'),
    enabled: mode === 'payments',
  });

  const { data: paymentsData, isLoading: loadingPayments } = useQuery({
    queryKey: ['billing-payments', search, filterStatus, filterMethod, filterBranchId, payPeriodMode, payMonth],
    queryFn: () => {
      const qs = new URLSearchParams({
        search,
        status: filterStatus,
        method: filterMethod,
        limit: '100',
      });
      if (filterBranchId !== 'all') {
        qs.set('branchId', filterBranchId);
      }
      if (payPeriodMode === 'month' && /^\d{4}-\d{2}$/.test(payMonth)) {
        qs.set('month', payMonth);
      }
      return apiFetch<{
        items: PaymentRow[];
        total: number;
        summary?: {
          totalPayments: number;
          verifiedHqNetTotal: number;
          verifiedBranchFeeTotal: number;
          verifiedGrossTotal: number;
          pendingCount: number;
        };
      }>(`/api/billing/payments?${qs.toString()}`);
    },
    enabled: mode === 'payments',
  });

  const { data: customersList } = useQuery({
    queryKey: ['billing-customers-payselect'],
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: number;
          full_name: string;
          customer_code: string;
          total_unpaid: number;
          package_price?: number;
          price_override?: number | null;
        }>;
      }>('/api/billing/customers?limit=200'),
    enabled: payModalOpen,
  });

  const { data: custInvoices } = useQuery({
    queryKey: ['billing-cust-unpaid-invs', payCustomerId],
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: number;
          invoice_number: string;
          billing_period: string;
          due_date: string;
          remaining_amount: number;
          status: string;
        }>;
      }>(`/api/billing/invoices?customerId=${payCustomerId}&limit=50`),
    enabled: Boolean(payCustomerId) && payModalOpen,
  });

  const unpaidCustomerInvoices = (custInvoices?.items || []).filter(
    (i) => i.remaining_amount > 0 && i.status !== 'cancelled'
  );

  const { data: reportsData, isLoading: loadingReports } = useQuery({
    queryKey: ['billing-reports', startDate, endDate, filterCashAccountId],
    queryFn: () =>
      apiFetch<{
        profitAndLoss: {
          totalIncome: number;
          grossCustomerPayments?: number;
          totalBranchShare?: number;
          totalExpenses: number;
          netProfit: number;
        };
        accountSummary?: Array<{
          id: number;
          name: string;
          bank_name: string;
          account_type: string;
          account_number: string;
          balance: number;
          is_active: number;
          is_archived: number;
          period_income: number;
          period_expense: number;
        }>;
        dailyRevenue: Array<{ date: string; total: number; count: number }>;
        monthlyRevenue: Array<{ period: string; total: number; count: number }>;
        annualRevenue: Array<{ year: string; total: number; count: number }>;
        unpaidInvoices: Array<{
          invoice_number: string;
          customer_name: string;
          area: string;
          billing_period: string;
          due_date: string;
          remaining_amount: number;
          status: string;
        }>;
        receivablesByCustomer: Array<{
          customer_code: string;
          full_name: string;
          area: string;
          status: string;
          unpaid_count: number;
          total_receivable: number;
        }>;
        paymentsReport: Array<{
          payment_number: string;
          paid_at: string;
          customer_name: string;
          payment_method: string;
          total_paid: number;
          branch_share_amount?: number;
          hq_net_amount?: number;
          branch_name?: string | null;
          status: string;
          cash_account_name: string;
        }>;
        expensesReport: Array<{
          expense_number: string;
          expense_date: string;
          category: string;
          description: string;
          amount: number;
          cash_account_name: string;
        }>;
        isolatedCustomers: Array<{
          customer_code: string;
          full_name: string;
          area: string;
          whatsapp_number: string;
          pppoe_username: string;
          package_name: string;
        }>;
        activeInactiveCustomers: Array<{
          customer_code: string;
          full_name: string;
          area: string;
          status: string;
          payment_status: string;
          connection_status: string;
          package_name: string;
          pppoe_username: string;
        }>;
      }>(
        `/api/billing/reports?startDate=${startDate}&endDate=${endDate}${
          filterCashAccountId ? `&cashAccountId=${filterCashAccountId}` : ''
        }`
      ),
    enabled: mode === 'finance',
  });

  const recordPaymentMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        paymentNumber: string;
        unisolirResult: { unisolated: boolean; reason: string } | null;
        waReceipt?: { queued: boolean; skippedReason?: string } | null;
      }>('/api/billing/payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId: Number(payCustomerId),
          invoiceIds: selectedInvoiceIds,
          cashAccountId: Number(cashAccountId),
          paymentMethod: payMethod,
          amount: Number(payAmount),
          adminFee: Number(payAdminFee || 0),
          status: payStatus,
          paidAt: payDate,
          notes: payNotes,
          proofFileName,
          proofDataUrl,
          sendWhatsapp: paySendWa,
          idempotencyKey: payAttemptKey || `web-${payCustomerId}-${Date.now()}`,
        }),
      }),
    onSuccess: (res) => {
      setPayModalOpen(false);
      setPayAmount('');
      setPayNotes('');
      setProofFileName('');
      setProofDataUrl('');
      setSelectedInvoiceIds([]);
      setPaySendWa(true);
      setPayAttemptKey('');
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
        title: `Pembayaran ${res.paymentNumber} tercatat`,
        description: notes.length > 0 ? notes.join(' ') : undefined,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoice-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
    },
    onError: (err) => {
      setPayAttemptKey(`web-pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      toast({
        title: 'Gagal mencatat pembayaran',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan pembayaran',
        variant: 'error',
      });
    },
  });

  const verifyPaymentMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{
        ok: boolean;
        waReceipt?: { queued: boolean; skippedReason?: string };
      }>(`/api/billing/payments/${id}/verify`, { method: 'POST' }),
    onSuccess: (res) => {
      toast({
        title: 'Pembayaran diverifikasi & dialokasikan',
        description: res.waReceipt?.queued
          ? 'Konfirmasi kwitansi WhatsApp masuk antrean.'
          : res.waReceipt?.skippedReason
            ? `WA: ${res.waReceipt.skippedReason}`
            : undefined,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-branches'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal memverifikasi pembayaran',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const rejectPaymentMutation = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) =>
      apiFetch<{ ok: boolean }>(`/api/billing/payments/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    onSuccess: () => {
      setRejectModalRow(null);
      setRejectReason('');
      toast({
        title: 'Pembayaran ditolak',
        description: 'Status ditandai Ditolak dan alasan tercatat untuk cabang.',
        variant: 'info',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-branches'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menolak pembayaran',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const cancelOrRefundMutation = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'cancel' | 'refund' }) =>
      apiFetch(`/api/billing/payments/${id}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ reason: `${action} melalui panel pembayaran` }),
      }),
    onSuccess: () => {
      setConfirmPaymentAction(null);
      toast({ title: 'Status pembayaran & alokasi diperbarui', variant: 'info' });
      void queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal memperbarui transaksi pembayaran',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const addExpenseMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/billing/expenses', {
        method: 'POST',
        body: JSON.stringify({
          cashAccountId: Number(expForm.cashAccountId),
          category: expForm.category,
          description: expForm.description,
          amount: Number(expForm.amount),
          expenseDate: expForm.expenseDate,
        }),
      }),
    onSuccess: () => {
      setExpModalOpen(false);
      setExpForm({ ...expForm, description: '', amount: '' });
      toast({ title: 'Kas keluar berhasil dicatat', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal mencatat kas keluar',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const saveAccountMutation = useMutation({
    mutationFn: () =>
      accountForm.id
        ? apiFetch(`/api/billing/cash-accounts/${accountForm.id}`, {
            method: 'PUT',
            body: JSON.stringify(accountForm),
          })
        : apiFetch('/api/billing/cash-accounts', {
            method: 'POST',
            body: JSON.stringify(accountForm),
          }),
    onSuccess: () => {
      setAccountModalOpen(false);
      toast({ title: 'Rekening / akun kas berhasil disimpan', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
    },
    onError: (err) =>
      toast({
        title: 'Gagal menyimpan rekening',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      }),
  });

  const setDefaultAccountMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/cash-accounts/${id}/default`, { method: 'POST' }),
    onSuccess: () => {
      toast({ title: 'Rekening default diperbarui', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
    },
    onError: (err) =>
      toast({
        title: 'Gagal mengatur rekening default',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      }),
  });

  const deleteOrArchiveAccountMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: boolean; archived: boolean; message: string }>(`/api/billing/cash-accounts/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: (res) => {
      setConfirmAccountDelete(null);
      toast({ title: res.message, variant: 'info' });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
    },
    onError: (err) =>
      toast({
        title: 'Gagal menghapus / mengarsipkan rekening',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      }),
  });

  const restoreAccountMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/cash-accounts/${id}/restore`, { method: 'POST' }),
    onSuccess: () => {
      toast({ title: 'Rekening dipulihkan dan diaktifkan', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
    },
    onError: (err) =>
      toast({
        title: 'Gagal memulihkan rekening',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      }),
  });

  const handleProofUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProofFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setProofDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const toggleInvoiceCheck = (id: number, rem: number) => {
    setSelectedInvoiceIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      const totalSelected = unpaidCustomerInvoices
        .filter((i) => next.includes(i.id))
        .reduce((acc, i) => acc + Number(i.remaining_amount), 0);
      if (totalSelected > 0) setPayAmount(String(totalSelected));
      else if (next.length === 0) setPayAmount(String(rem));
      return next;
    });
  };

  const getExportDataset = (): { title: string; headers: string[]; rows: Record<string, unknown>[] } => {
    const r = reportsData;
    if (!r) return { title: 'Laporan', headers: [], rows: [] };
    switch (activeReport) {
      case 'daily':
        return {
          title: 'Laporan Pendapatan Harian',
          headers: ['Tanggal', 'Jumlah Transaksi', 'Total Pendapatan'],
          rows: r.dailyRevenue.map((d) => ({
            Tanggal: formatTanggalIndo(d.date),
            'Jumlah Transaksi': d.count,
            'Total Pendapatan': d.total,
          })),
        };
      case 'monthly':
        return {
          title: 'Laporan Pendapatan Bulanan',
          headers: ['Periode', 'Transaksi', 'Total Pendapatan'],
          rows: r.monthlyRevenue.map((m) => ({
            Periode: formatPeriodeIndo(m.period),
            Transaksi: m.count,
            'Total Pendapatan': m.total,
          })),
        };
      case 'annual':
        return {
          title: 'Laporan Pendapatan Tahunan',
          headers: ['Tahun', 'Transaksi', 'Total Pendapatan'],
          rows: r.annualRevenue.map((a) => ({
            Tahun: a.year,
            Transaksi: a.count,
            'Total Pendapatan': a.total,
          })),
        };
      case 'unpaid':
        return {
          title: 'Laporan Tagihan Belum Dibayar',
          headers: ['No Invoice', 'Pelanggan', 'Wilayah', 'Periode', 'Jatuh Tempo', 'Sisa Tagihan', 'Status'],
          rows: r.unpaidInvoices.map((u) => ({
            'No Invoice': u.invoice_number,
            Pelanggan: u.customer_name,
            Wilayah: u.area,
            Periode: u.billing_period,
            'Jatuh Tempo': u.due_date,
            'Sisa Tagihan': u.remaining_amount,
            Status: u.status,
          })),
        };
      case 'receivables':
        return {
          title: 'Laporan Piutang Pelanggan',
          headers: ['ID', 'Nama Pelanggan', 'Wilayah', 'Invoice Belum Lunas', 'Total Piutang'],
          rows: r.receivablesByCustomer.map((p) => ({
            ID: p.customer_code,
            'Nama Pelanggan': p.full_name,
            Wilayah: p.area,
            'Invoice Belum Lunas': p.unpaid_count,
            'Total Piutang': p.total_receivable,
          })),
        };
      case 'payments':
        return {
          title: 'Laporan Pembayaran',
          headers: ['No Pembayaran', 'Tanggal', 'Pelanggan', 'Sumber', 'Metode', 'Akun Kas', 'Bruto Pelanggan', 'Fee Cabang', 'Masuk Pusat', 'Status'],
          rows: r.paymentsReport.map((p) => {
            const share = Number(p.branch_share_amount || 0);
            const hqNet = p.hq_net_amount !== undefined ? Number(p.hq_net_amount) : Math.max(0, Number(p.total_paid || 0) - share);
            return {
              'No Pembayaran': p.payment_number,
              Tanggal: p.paid_at,
              Pelanggan: p.customer_name,
              Sumber: p.branch_name || 'Admin Utama',
              Metode: p.payment_method,
              'Akun Kas': p.cash_account_name,
              'Bruto Pelanggan': p.total_paid,
              'Fee Cabang': share,
              'Masuk Pusat': hqNet,
              Status: p.status,
            };
          }),
        };
      case 'expenses':
        return {
          title: 'Laporan Pengeluaran',
          headers: ['No Kas Keluar', 'Tanggal', 'Kategori', 'Keterangan', 'Nominal', 'Akun'],
          rows: r.expensesReport.map((e) => ({
            'No Kas Keluar': e.expense_number,
            Tanggal: e.expense_date,
            Kategori: e.category,
            Keterangan: e.description,
            Nominal: e.amount,
            Akun: e.cash_account_name,
          })),
        };
      case 'isolated':
        return {
          title: 'Laporan Pelanggan Terisolir',
          headers: ['ID', 'Pelanggan', 'Wilayah', 'WhatsApp', 'PPPoE', 'Paket'],
          rows: r.isolatedCustomers.map((i) => ({
            ID: i.customer_code,
            Pelanggan: i.full_name,
            Wilayah: i.area,
            WhatsApp: i.whatsapp_number,
            PPPoE: i.pppoe_username,
            Paket: i.package_name,
          })),
        };
      case 'active_inactive':
        return {
          title: 'Laporan Pelanggan Aktif dan Nonaktif',
          headers: ['ID', 'Pelanggan', 'Wilayah', 'Paket', 'Status Layanan', 'Pembayaran'],
          rows: r.activeInactiveCustomers.map((c) => ({
            ID: c.customer_code,
            Pelanggan: c.full_name,
            Wilayah: c.area,
            Paket: c.package_name,
            'Status Layanan': c.status,
            Pembayaran: c.payment_status,
          })),
        };
      default: {
        const rows: Record<string, unknown>[] = [
          { Keterangan: 'Total Pendapatan Masuk Pusat (Terverifikasi)', Jumlah: r.profitAndLoss.totalIncome },
        ];
        if (Number(r.profitAndLoss.totalBranchShare || 0) > 0) {
          rows.push(
            { Keterangan: 'Info Bruto Tagihan Dibayar Pelanggan', Jumlah: Number(r.profitAndLoss.grossCustomerPayments || 0) },
            { Keterangan: 'Info Pemasukan / Fee Cabang', Jumlah: Number(r.profitAndLoss.totalBranchShare || 0) }
          );
        }
        rows.push(
          { Keterangan: 'Total Pengeluaran (Kas Keluar)', Jumlah: r.profitAndLoss.totalExpenses },
          { Keterangan: 'Laba / Rugi Bersih Pusat', Jumlah: r.profitAndLoss.netProfit }
        );
        return {
          title: 'Laporan Laba dan Rugi Sederhana',
          headers: ['Keterangan', 'Jumlah'],
          rows,
        };
      }
    }
  };

  const handleExportReport = (fmt: 'xlsx' | 'csv' | 'pdf') => {
    const ds = getExportDataset();
    if (ds.rows.length === 0) return;
    const baseName = `${ds.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${startDate}`;
    if (fmt === 'xlsx') exportRowsToExcel(`${baseName}.xlsx`, ds.title, ds.rows);
    else if (fmt === 'csv') exportRowsToCsv(`${baseName}.csv`, ds.rows);
    else {
      const matrix = ds.rows.map((row) => ds.headers.map((h) => String(row[h] ?? '')));
      generateReportPdf(
        ds.title,
        `Periode: ${formatTanggalIndo(startDate)} s/d ${formatTanggalIndo(endDate)}`,
        ds.headers,
        matrix,
        companySettings?.isp_name || 'Khalifa Network'
      );
    }
    toast({ title: `Laporan diekspor (${fmt.toUpperCase()})`, variant: 'success' });
  };

  const ds = getExportDataset();
  const filteredReportRows = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    if (!q) return ds.rows;
    return ds.rows.filter((row) =>
      ds.headers.some((h) => String(row[h] ?? '').toLowerCase().includes(q))
    );
  }, [ds.rows, ds.headers, reportSearch]);
  const reportPageSize = 15;
  const reportTotalPages = Math.max(1, Math.ceil(filteredReportRows.length / reportPageSize));
  const pagedReportRows = filteredReportRows.slice(
    (reportPage - 1) * reportPageSize,
    reportPage * reportPageSize
  );

  // --- RENDER: PEMBAYARAN ---
  if (mode === 'payments') {
    const payItems = paymentsData?.items || [];
    const verifiedPayItems = payItems.filter((p) => p.status === 'verified');
    const totalVerifiedSum =
      paymentsData?.summary?.verifiedHqNetTotal ??
      verifiedPayItems.reduce(
        (acc, p) =>
          acc +
          Number(
            p.hq_net_amount !== undefined
              ? p.hq_net_amount
              : Math.max(0, Number(p.total_paid || 0) - Number(p.branch_share_amount || 0))
          ),
        0
      );
    const totalVerifiedBranchFee =
      paymentsData?.summary?.verifiedBranchFeeTotal ??
      verifiedPayItems.reduce((acc, p) => acc + Number(p.branch_share_amount || 0), 0);
    const pendingCount =
      paymentsData?.summary?.pendingCount ?? payItems.filter((p) => p.status === 'pending').length;
    const payPeriodLabel =
      payPeriodMode === 'month' ? formatPeriodeIndo(payMonth) : 'Semua Bulan';

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
              Pembayaran Tagihan Pelanggan
            </h1>
            <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5">
              Pembayaran terverifikasi otomatis melunasi invoice &amp; membuka isolir MikroTik jika seluruh tunggakan lunas.
            </p>
          </div>
          {canWritePayments && (
            <Button
              size="sm"
              onClick={() => {
                const defaultAcc = activeCashAccounts.find((a) => a.is_default) || activeCashAccounts[0];
                if (defaultAcc) setCashAccountId(String(defaultAcc.id));
                setPaySendWa(true);
                setPayAttemptKey(`web-pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
                setPayModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Catat Pembayaran Baru
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <StatCard
            label={`Total Pembayaran (${payPeriodLabel})`}
            value={paymentsData?.summary?.totalPayments ?? paymentsData?.total ?? payItems.length}
            hint={payPeriodMode === 'month' ? `Periode ${payPeriodLabel}` : 'Seluruh riwayat pembayaran'}
            icon={<Receipt className="h-4 w-4" />}
            accent="purple"
          />
          <StatCard
            label="Masuk Kas Utama (Terverifikasi)"
            value={formatRupiah(totalVerifiedSum)}
            hint={
              totalVerifiedBranchFee > 0
                ? `${payPeriodLabel} · Fee Cabang: ${formatRupiah(totalVerifiedBranchFee)}`
                : `Total terverifikasi · ${payPeriodLabel}`
            }
            icon={<Wallet className="h-4 w-4" />}
            accent="success"
          />
          <StatCard
            label="Menunggu Verifikasi"
            value={pendingCount}
            hint={`Perlu pengecekan admin · ${payPeriodLabel}`}
            icon={<CheckCircle2 className="h-4 w-4" />}
            accent={pendingCount > 0 ? 'warning' : 'pink'}
          />
        </div>

        <Panel className="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
            <div className="sm:col-span-2 lg:col-span-1">
              <SearchField
                value={search}
                onChange={setSearch}
                placeholder="Cari kwitansi / pelanggan..."
              />
            </div>
            <Select
              value={payPeriodMode}
              onChange={(e) => {
                const modeVal = e.target.value === 'all' ? 'all' : 'month';
                setPayPeriodMode(modeVal);
                if (modeVal === 'month' && !/^\d{4}-\d{2}$/.test(payMonth)) {
                  setPayMonth(getLocalPeriod());
                }
              }}
            >
              <option value="month">Filter Bulanan</option>
              <option value="all">Semua Bulan</option>
            </Select>
            {payPeriodMode === 'month' ? (
              <MonthYearPicker
                value={payMonth}
                onChange={setPayMonth}
                className="w-full"
              />
            ) : (
              <div className="flex items-center px-3 rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                Semua Periode
              </div>
            )}
            <Select value={filterMethod} onChange={(e) => setFilterMethod(e.target.value)}>
              <option value="all">Semua Metode Bayar</option>
              <option value="cash">Tunai</option>
              <option value="bank_transfer">Transfer Bank</option>
              <option value="qris">QRIS</option>
              <option value="va">Virtual Account</option>
              <option value="dana">DANA</option>
              <option value="seabank">SeaBank</option>
              <option value="manual">Manual Admin</option>
            </Select>
            <Select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
              <option value="all">Semua Status</option>
              <option value="verified">Terverifikasi</option>
              <option value="pending">Menunggu Verifikasi</option>
              <option value="rejected">Ditolak</option>
              <option value="cancelled">Dibatalkan</option>
              <option value="refunded">Refund</option>
            </Select>
            <Select value={filterBranchId} onChange={(e) => setFilterBranchId(e.target.value)}>
              <option value="all">Semua Sumber (Admin &amp; Cabang)</option>
              {(branchesList?.items || []).map((br) => (
                <option key={br.id} value={br.id}>
                  Cabang: {br.name} ({br.branch_code})
                </option>
              ))}
            </Select>
          </div>
        </Panel>

        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                  <th className="px-4 py-3 text-left font-semibold">No. Pembayaran</th>
                  <th className="px-4 py-3 text-left font-semibold">Pelanggan &amp; Sumber</th>
                  <th className="px-4 py-3 text-left font-semibold">Metode &amp; Akun Kas</th>
                  <th className="px-4 py-3 text-right font-semibold">Total Bayar</th>
                  <th className="px-4 py-3 text-left font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {payItems.map((py) => (
                  <tr key={py.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold text-[#241B32] dark:text-slate-100">{py.payment_number}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400">{formatTanggalIndo(py.paid_at)}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#241B32] dark:text-slate-100">{py.customer_name}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono">{py.customer_code}</div>
                      {py.branch_name && (
                        <div className="mt-0.5 text-[11px] font-medium text-[#7E22CE] dark:text-[#D8B4FE]">
                          Cabang: {py.branch_name} ({py.branch_code})
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="uppercase font-mono">{py.payment_method}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400">{py.cash_account_name || '-'}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <div className="font-semibold">{formatRupiah(py.total_paid)}</div>
                      {Number(py.branch_share_amount || 0) > 0 && (
                        <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                          Pusat: <span className="text-[#16A34A] dark:text-emerald-400 font-semibold">{formatRupiah(Number(py.hq_net_amount ?? Math.max(0, py.total_paid - Number(py.branch_share_amount || 0))))}</span>
                          {' · '}Fee: {formatRupiah(Number(py.branch_share_amount || 0))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <BillingStatusBadge status={py.status} />
                      {py.status === 'rejected' && py.rejection_reason && (
                        <div className="mt-1 text-[11px] text-[#DC2626] dark:text-rose-400 max-w-[200px]">
                          Alasan: {py.rejection_reason}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {py.proof_data_url && (
                          <Button variant="ghost" size="sm" onClick={() => setProofPreview(py)}>
                            Bukti
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            generateReceiptPdf(
                              py,
                              companySettings || {
                                isp_name: 'Khalifa Network',
                                isp_address: '',
                                isp_phone: '',
                              }
                            )
                          }
                          title="Cetak Kwitansi"
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </Button>
                        {canWritePayments && py.status === 'pending' && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => verifyPaymentMutation.mutate(py.id)}
                              disabled={verifyPaymentMutation.isPending}
                              title="Setujui & Verifikasi Pembayaran"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setRejectModalRow(py);
                                setRejectReason('');
                              }}
                              title="Tolak Pembayaran"
                            >
                              <XCircle className="h-3.5 w-3.5 text-[#DC2626]" />
                            </Button>
                          </>
                        )}
                        {canWritePayments && py.status === 'verified' && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirmPaymentAction({ row: py, action: 'refund' })}
                              title="Refund"
                            >
                              <RotateCcw className="h-3.5 w-3.5 text-[#9333EA]" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirmPaymentAction({ row: py, action: 'cancel' })}
                              title="Batalkan"
                            >
                              <XCircle className="h-3.5 w-3.5 text-[#DC2626]" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!loadingPayments && payItems.length === 0 && (
            <EmptyState
              title="Belum ada transaksi pembayaran"
              description="Catat pembayaran tunai, transfer bank, QRIS, atau virtual account di sini."
            />
          )}
        </Panel>

        <Modal
          open={payModalOpen}
          onClose={() => setPayModalOpen(false)}
          title="Catat Pembayaran Pelanggan"
          subtitle="Alokasikan pembayaran ke invoice pelanggan dan perbarui status isolir otomatis"
          size="lg"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label className="block mb-1 font-semibold">Pilih Pelanggan *</label>
              <Select
                value={payCustomerId}
                onChange={(e) => {
                  const val = e.target.value;
                  setPayCustomerId(val);
                  setSelectedInvoiceIds([]);
                  const found = (customersList?.items || []).find((c) => String(c.id) === val);
                  if (found) {
                    const effectivePkg = Math.max(
                      0,
                      Math.round(
                        Number(
                          found.price_override !== undefined && found.price_override !== null && Number(found.price_override) > 0
                            ? found.price_override
                            : found.package_price || 0
                        )
                      )
                    );
                    setPayAmount(
                      Number(found.total_unpaid) > 0
                        ? String(found.total_unpaid)
                        : effectivePkg > 0
                          ? String(effectivePkg)
                          : ''
                    );
                  } else {
                    setPayAmount('');
                  }
                }}
              >
                <option value="">-- Pilih Pelanggan --</option>
                {(customersList?.items || []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name} ({c.customer_code}) — Tunggakan: {formatRupiah(c.total_unpaid)}
                  </option>
                ))}
              </Select>
            </div>

            {payCustomerId && (
              <div className="sm:col-span-2 rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3 space-y-2">
                <div className="font-semibold">Pilih Invoice yang Dibayar (Multi-Invoice / Sebagian):</div>
                {unpaidCustomerInvoices.length === 0 ? (
                  <div className="text-[#766B83] dark:text-slate-400">
                    Tidak ada invoice belum lunas (pembayaran akan tercatat sebagai deposit/manual).
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {unpaidCustomerInvoices.map((inv) => (
                      <label key={inv.id} className="flex items-center justify-between gap-2 cursor-pointer">
                        <span className="inline-flex items-center gap-2">
                          <input
                            type="checkbox"
                            className="accent-[#9333EA]"
                            checked={selectedInvoiceIds.includes(inv.id)}
                            onChange={() => toggleInvoiceCheck(inv.id, inv.remaining_amount)}
                          />
                          <span className="font-mono">{inv.invoice_number}</span>
                          <span className="text-[#766B83] dark:text-slate-400">({formatPeriodeIndo(inv.billing_period)})</span>
                        </span>
                        <span className="font-mono font-semibold">{formatRupiah(inv.remaining_amount)}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block mb-1 font-semibold">Metode Pembayaran</label>
              <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}>
                <option value="cash">Tunai (Cash)</option>
                <option value="bank_transfer">Transfer Bank</option>
                <option value="qris">QRIS</option>
                <option value="va">Virtual Account</option>
                <option value="dana">DANA</option>
                <option value="seabank">SeaBank</option>
                <option value="manual">Pembayaran Manual Admin</option>
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-semibold">Masuk ke Akun Kas (Aktif)</label>
              <Select value={cashAccountId} onChange={(e) => setCashAccountId(e.target.value)}>
                {activeCashAccounts.map((ca) => (
                  <option key={ca.id} value={ca.id}>
                    {ca.name} {ca.account_number ? `(${ca.account_number})` : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-semibold">Nominal Pembayaran (IDR) *</label>
              <Input
                type="number"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder="165000"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Biaya Tambahan / Admin (IDR)</label>
              <Input
                type="number"
                value={payAdminFee}
                onChange={(e) => setPayAdminFee(e.target.value)}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Tanggal Pembayaran</label>
              <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Status Verifikasi</label>
              <Select value={payStatus} onChange={(e) => setPayStatus(e.target.value as 'verified' | 'pending')}>
                <option value="verified">Langsung Terverifikasi (Lunas &amp; Buka Isolir)</option>
                <option value="pending">Menunggu Verifikasi Admin</option>
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-semibold">Upload Bukti Transfer (Opsional)</label>
              <input type="file" accept="image/*" onChange={handleProofUpload} className="text-xs w-full" />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Catatan</label>
              <Input value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Keterangan transfer" />
            </div>
            <div className="sm:col-span-2 rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#241B32] dark:text-slate-100">
                  Pengiriman Notifikasi WhatsApp (Transaksi Ini)
                </span>
                <span className="text-[11px] text-[#766B83] dark:text-slate-400">
                  Tidak mengubah pengaturan WhatsApp global
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPaySendWa(true)}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                    paySendWa
                      ? 'border-[#16A34A] bg-[#DCFCE7]/50 dark:bg-[#16A34A]/15 text-[#15803D] dark:text-emerald-300 font-semibold'
                      : 'border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400 hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]'
                  }`}
                >
                  <MessageSquare className="h-4 w-4 shrink-0" />
                  <div>
                    <div>Kirim Pesan WhatsApp</div>
                    <div className="text-[11px] font-normal opacity-80">Kirim struk pembayaran ke pelanggan</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setPaySendWa(false)}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                    !paySendWa
                      ? 'border-[#9333EA] bg-[#F3E8FF]/60 dark:bg-[#9333EA]/15 text-[#7E22CE] dark:text-[#C084FC] font-semibold'
                      : 'border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400 hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]'
                  }`}
                >
                  <MessageSquareOff className="h-4 w-4 shrink-0" />
                  <div>
                    <div>Jangan Kirim Pesan</div>
                    <div className="text-[11px] font-normal opacity-80">Simpan pembayaran tanpa notif WA</div>
                  </div>
                </button>
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button variant="ghost" size="sm" onClick={() => setPayModalOpen(false)}>Batal</Button>
            <Button
              size="sm"
              disabled={!payCustomerId || !payAmount || recordPaymentMutation.isPending}
              onClick={() => recordPaymentMutation.mutate()}
            >
              {recordPaymentMutation.isPending ? 'Memproses...' : 'Simpan Pembayaran'}
            </Button>
          </div>
        </Modal>

        <Modal
          open={Boolean(proofPreview)}
          onClose={() => setProofPreview(null)}
          title={proofPreview ? `Bukti Pembayaran ${proofPreview.payment_number}` : 'Bukti Pembayaran'}
        >
          {proofPreview && (
            <img src={proofPreview.proof_data_url} alt={proofPreview.proof_file_name} className="max-h-96 mx-auto rounded-xl" />
          )}
        </Modal>

        <ConfirmDialog
          open={Boolean(confirmPaymentAction)}
          onClose={() => setConfirmPaymentAction(null)}
          onConfirm={() => {
            if (confirmPaymentAction) {
              cancelOrRefundMutation.mutate({
                id: confirmPaymentAction.row.id,
                action: confirmPaymentAction.action,
              });
            }
          }}
          title={confirmPaymentAction?.action === 'refund' ? 'Konfirmasi Refund' : 'Batalkan Transaksi'}
          description={`Yakin ingin memproses ${confirmPaymentAction?.action === 'refund' ? 'refund' : 'pembatalan'} transaksi ${confirmPaymentAction?.row.payment_number || ''}?`}
          confirmLabel="Ya, Proses"
          loading={cancelOrRefundMutation.isPending}
        />

        <Modal
          open={Boolean(rejectModalRow)}
          onClose={() => setRejectModalRow(null)}
          title={rejectModalRow ? `Tolak Pembayaran ${rejectModalRow.payment_number}` : 'Tolak Pembayaran'}
          subtitle="Pembayaran yang ditolak tidak tercatat sebagai pendapatan dan alasan penolakan akan terlihat di Portal Cabang."
          size="md"
        >
          {rejectModalRow && (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3 space-y-1">
                <div className="font-semibold text-[#241B32] dark:text-slate-100">
                  {rejectModalRow.customer_name} ({rejectModalRow.customer_code})
                </div>
                <div className="text-[#766B83] dark:text-slate-400">
                  Tagihan Pelanggan: <span className="font-mono font-semibold text-[#241B32] dark:text-slate-100">{formatRupiah(rejectModalRow.total_paid)}</span>
                  {Number(rejectModalRow.branch_share_amount || 0) > 0 && (
                    <>
                      {' · '}Setor Pusat:{' '}
                      <span className="font-mono font-semibold text-[#16A34A]">
                        {formatRupiah(Number(rejectModalRow.hq_net_amount ?? Math.max(0, rejectModalRow.total_paid - Number(rejectModalRow.branch_share_amount || 0))))}
                      </span>
                    </>
                  )}
                  {rejectModalRow.branch_name ? ` · Cabang: ${rejectModalRow.branch_name}` : ''}
                </div>
              </div>
              <div>
                <label className="block mb-1 font-semibold">Alasan Penolakan *</label>
                <Input
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Contoh: Bukti transfer buram atau nominal belum masuk mutasi"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
                <Button variant="ghost" size="sm" onClick={() => setRejectModalRow(null)}>
                  Batal
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={!rejectReason.trim() || rejectPaymentMutation.isPending}
                  onClick={() =>
                    rejectPaymentMutation.mutate({
                      id: rejectModalRow.id,
                      reason: rejectReason.trim(),
                    })
                  }
                >
                  {rejectPaymentMutation.isPending ? 'Memproses...' : 'Tolak Pembayaran'}
                </Button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    );
  }

  // --- RENDER: KEUANGAN & LAPORAN ---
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
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
            Keuangan, Kas &amp; Laporan ISP
          </h1>
          <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5">
            Saldo akun kas, pencatatan kas keluar, laporan laba rugi, dan ekspor Excel / CSV / PDF.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={financeFilterMode}
            onChange={(e) => {
              const nextMode = e.target.value as 'month' | 'range' | 'all';
              setFinanceFilterMode(nextMode);
              if (nextMode === 'month') {
                const targetMonth = /^\d{4}-\d{2}$/.test(financeMonth) ? financeMonth : getLocalPeriod();
                const bounds = getMonthBounds(targetMonth);
                setFinanceMonth(targetMonth);
                setStartDate(bounds.start);
                setEndDate(bounds.end);
              }
            }}
            className="w-36 py-1.5 text-xs"
          >
            <option value="month">Bulanan</option>
            <option value="range">Rentang Tanggal</option>
            <option value="all">Semua</option>
          </Select>
          {financeFilterMode === 'month' && (
            <MonthYearPicker
              value={financeMonth}
              onChange={(val) => {
                setFinanceMonth(val);
                const bounds = getMonthBounds(val);
                setStartDate(bounds.start);
                setEndDate(bounds.end);
              }}
            />
          )}
          {financeFilterMode === 'range' && (
            <>
              <Input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-36 py-1.5 text-xs"
              />
              <span className="text-xs text-[#766B83]">s/d</span>
              <Input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-36 py-1.5 text-xs"
              />
            </>
          )}
          <Select
            value={filterCashAccountId}
            onChange={(e) => setFilterCashAccountId(e.target.value)}
            className="w-44 py-1.5 text-xs"
          >
            <option value="">Semua Rekening / Kas</option>
            {cashAccounts.map((ca) => (
              <option key={ca.id} value={ca.id}>{ca.name}</option>
            ))}
          </Select>
          {canWritePayments && (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setAccountForm({
                    id: 0,
                    name: '',
                    bank_name: '',
                    account_type: 'bank',
                    account_number: '',
                    holder_name: '',
                    balance: 0,
                    is_active: true,
                    is_default: false,
                  });
                  setAccountModalOpen(true);
                }}
              >
                <Landmark className="h-3.5 w-3.5" />
                Tambah Rekening
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  const defaultAcc = activeCashAccounts.find((a) => a.is_default) || activeCashAccounts[0];
                  if (defaultAcc) setExpForm((prev) => ({ ...prev, cashAccountId: String(defaultAcc.id) }));
                  setExpModalOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Catat Kas Keluar
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Laba Rugi Ringkas */}
      {reportsData && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            label="Total Pemasukan Utama"
            value={formatRupiah(reportsData.profitAndLoss.totalIncome)}
            hint={
              Number(reportsData.profitAndLoss.totalBranchShare || 0) > 0
                ? `Bruto: ${formatRupiah(Number(reportsData.profitAndLoss.grossCustomerPayments || 0))} · Fee Cabang: ${formatRupiah(Number(reportsData.profitAndLoss.totalBranchShare || 0))}`
                : 'Pembayaran terverifikasi'
            }
            icon={<TrendingUp className="h-4 w-4" />}
            accent="success"
          />
          <StatCard
            label="Total Pengeluaran"
            value={formatRupiah(reportsData.profitAndLoss.totalExpenses)}
            hint="Kas keluar operasional"
            icon={<TrendingDown className="h-4 w-4" />}
            accent="danger"
          />
          <StatCard
            label="Laba / Rugi Bersih"
            value={formatRupiah(reportsData.profitAndLoss.netProfit)}
            hint="Periode tanggal terpilih"
            icon={<Wallet className="h-4 w-4" />}
            accent="purple"
          />
          <StatCard
            label="Tagihan Belum Dibayar"
            value={reportsData.unpaidInvoices.length}
            hint="Invoice menunggu pelunasan"
            icon={<Receipt className="h-4 w-4" />}
            accent="pink"
          />
        </div>
      )}

      {/* Rekening Bank & Akun Kas */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
            Rekening Bank, QRIS &amp; Akun Kas
          </h2>
          <label className="inline-flex items-center gap-2 text-xs text-[#766B83] dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              className="accent-[#9333EA]"
              checked={showArchivedAccounts}
              onChange={(e) => setShowArchivedAccounts(e.target.checked)}
            />
            <span>Tampilkan Rekening Arsip</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {cashAccounts.map((ca) => {
            const isArchived = Boolean(ca.is_archived);
            const isInactive = ca.is_active === 0 || ca.is_active === false;
            return (
              <Panel key={ca.id} className={`p-4 flex flex-col justify-between space-y-3 ${isArchived || isInactive ? 'opacity-70' : ''}`}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] text-[#766B83] dark:text-slate-400 uppercase font-mono truncate">
                      {ca.bank_name || ca.account_type} · {ca.account_number || '-'}
                    </div>
                    {ca.is_default ? (
                      <span className="text-[11px] font-semibold text-[#9333EA] dark:text-[#C084FC]">Default</span>
                    ) : isArchived ? (
                      <span className="text-[11px] font-semibold text-[#766B83]">Arsip</span>
                    ) : isInactive ? (
                      <span className="text-[11px] font-semibold text-[#DC2626]">Nonaktif</span>
                    ) : null}
                  </div>
                  <div className="font-bold text-sm mt-1 truncate text-[#241B32] dark:text-slate-100">{ca.name}</div>
                  {ca.holder_name && (
                    <div className="text-[11px] text-[#766B83] dark:text-slate-400 truncate">a.n. {ca.holder_name}</div>
                  )}
                  {(() => {
                    const showPeriod = !financeAllTime && Boolean(ca.period_filtered);
                    const displayBalance = showPeriod ? Number(ca.period_balance || 0) : Number(ca.balance || 0);
                    const inCount = showPeriod ? Number(ca.period_payment_count || 0) : Number(ca.payment_count || 0);
                    const outCount = showPeriod ? Number(ca.period_expense_count || 0) : Number(ca.expense_count || 0);
                    return (
                      <>
                        <div
                          className={`text-xl font-bold font-mono tabular-nums mt-2 ${
                            displayBalance < 0 ? 'text-[#DC2626] dark:text-rose-400' : 'text-[#16A34A] dark:text-emerald-400'
                          }`}
                        >
                          {formatRupiah(displayBalance)}
                        </div>
                        <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono mt-0.5">
                          {inCount} masuk · {outCount} keluar
                          {showPeriod
                            ? financeFilterMode === 'month'
                              ? ` (${formatPeriodeIndo(financeMonth)})`
                              : ` (${formatTanggalIndo(startDate)} – ${formatTanggalIndo(endDate)})`
                            : ''}
                        </div>
                        {showPeriod && (
                          <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono mt-0.5">
                            Masuk {formatRupiah(ca.period_income || 0)} · Keluar {formatRupiah(ca.period_expense || 0)}
                          </div>
                        )}
                        {showPeriod && (
                          <div className="text-[10px] text-[#9D8FB5] dark:text-slate-500 font-mono mt-0.5">
                            Saldo akumulasi: {formatRupiah(ca.balance || 0)}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>

                {canWritePayments && (
                  <div className="flex flex-wrap items-center gap-1 pt-2 border-t border-[#F1ECF7] dark:border-[#2C2240]">
                    <Button
                      variant="ghost"
                      size="sm"
                      title="Edit Rekening"
                      onClick={() => {
                        setAccountForm({
                          id: ca.id,
                          name: ca.name,
                          bank_name: ca.bank_name || '',
                          account_type: (['cash', 'bank', 'qris', 'va'].includes(ca.account_type) ? ca.account_type : 'bank') as 'cash' | 'bank' | 'qris' | 'va',
                          account_number: ca.account_number || '',
                          holder_name: ca.holder_name || '',
                          balance: ca.balance || 0,
                          is_active: ca.is_active !== 0 && ca.is_active !== false,
                          is_default: Boolean(ca.is_default),
                        });
                        setAccountModalOpen(true);
                      }}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </Button>
                    {!ca.is_default && !isArchived && (
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Jadikan Rekening Default"
                        onClick={() => setDefaultAccountMutation.mutate(ca.id)}
                      >
                        <Star className="h-3.5 w-3.5 text-[#F59E0B]" />
                      </Button>
                    )}
                    {isArchived ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Pulihkan Rekening"
                        onClick={() => restoreAccountMutation.mutate(ca.id)}
                      >
                        <ArchiveRestore className="h-3.5 w-3.5 text-[#16A34A]" />
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Arsipkan / Hapus Rekening"
                        onClick={() => setConfirmAccountDelete(ca)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[#DC2626]" />
                      </Button>
                    )}
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      </div>

      {/* Grafik Pendapatan Harian */}
      {reportsData && reportsData.dailyRevenue.length > 0 && (
        <ChartCard
          title="Tren Pendapatan Harian"
          subtitle="Pemasukan terverifikasi pada rentang tanggal terpilih"
          heightClass="h-56"
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={reportsData.dailyRevenue}>
              <defs>
                <linearGradient id="finDailyGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#9333EA" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#EC4899" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
              <XAxis dataKey="date" stroke={axisColor} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis
                stroke={axisColor}
                tick={{ fontSize: 11 }}
                tickFormatter={(v) => `${Math.round(Number(v) / 1000)}rb`}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip contentStyle={tooltipStyle} formatter={(val: unknown) => formatRupiah(Number(val))} />
              <Area type="monotone" dataKey="total" name="Pendapatan" stroke="#9333EA" strokeWidth={2.5} fill="url(#finDailyGrad)" />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>
      )}

      {/* Report Selector & Export Toolbar */}
      <Panel className="p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['pnl', 'Laba & Rugi'],
                ['daily', 'Pendapatan Harian'],
                ['monthly', 'Pendapatan Bulanan'],
                ['annual', 'Pendapatan Tahunan'],
                ['unpaid', 'Tagihan Belum Dibayar'],
                ['receivables', 'Piutang Pelanggan'],
                ['payments', 'Laporan Pembayaran'],
                ['expenses', 'Laporan Pengeluaran'],
                ['isolated', 'Pelanggan Terisolir'],
                ['active_inactive', 'Aktif & Nonaktif'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => {
                  setActiveReport(key);
                  setReportPage(1);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                  activeReport === key
                    ? 'bg-[#9333EA] text-white shadow-sm'
                    : 'bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-300 border border-[#E9E2F0] dark:border-[#2C2240] hover:text-[#241B32] dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="w-48">
              <SearchField
                value={reportSearch}
                onChange={(v) => {
                  setReportSearch(v);
                  setReportPage(1);
                }}
                placeholder="Cari di tabel..."
              />
            </div>
            <Button variant="secondary" size="sm" onClick={() => handleExportReport('xlsx')}>
              <Download className="h-3.5 w-3.5" /> Excel
            </Button>
            <Button variant="secondary" size="sm" onClick={() => handleExportReport('csv')}>
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={() => handleExportReport('pdf')}>
              <Download className="h-3.5 w-3.5" /> PDF
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto border-t border-[#E9E2F0] dark:border-[#2C2240] pt-3">
          {loadingReports ? (
            <div className="py-8 text-center text-xs text-[#766B83]">Memuat laporan...</div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                  {ds.headers.map((h) => (
                    <th key={h} className="py-2.5 px-3 text-left font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {pagedReportRows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60">
                    {ds.headers.map((h) => {
                      const val = row[h];
                      const isMoney =
                        typeof val === 'number' &&
                        /Pendapatan|Tagihan|Piutang|Total|Nominal|Jumlah|Bruto|Fee|Masuk/i.test(h) &&
                        !h.includes('Transaksi') &&
                        !h.includes('Belum Lunas');
                      return (
                        <td key={h} className="py-2.5 px-3 font-mono tabular-nums">
                          {isMoney ? formatRupiah(val) : String(val ?? '-')}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {pagedReportRows.length === 0 && (
                  <tr>
                    <td colSpan={Math.max(1, ds.headers.length)} className="py-8 text-center text-[#766B83]">
                      Tidak ada data pada rentang tanggal yang dipilih.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {reportTotalPages > 1 && (
          <Pagination
            page={reportPage}
            totalPages={reportTotalPages}
            totalItems={filteredReportRows.length}
            onPageChange={setReportPage}
          />
        )}

        {activeReport === 'pnl' && reportsData?.accountSummary && reportsData.accountSummary.length > 0 && (
          <div className="border-t border-[#E9E2F0] dark:border-[#2C2240] pt-4 space-y-2">
            <div className="text-xs font-semibold text-[#241B32] dark:text-slate-300">
              Ringkasan Arus Kas Per Rekening Periode Ini
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                    <th className="py-2 px-3 text-left">Rekening / Kas</th>
                    <th className="py-2 px-3 text-left">Nomor</th>
                    <th className="py-2 px-3 text-right">Kas Masuk</th>
                    <th className="py-2 px-3 text-right">Kas Keluar</th>
                    <th className="py-2 px-3 text-right">Saldo Saat Ini</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                  {reportsData.accountSummary.map((acc) => (
                    <tr key={acc.id}>
                      <td className="py-2 px-3 font-medium">
                        {acc.name} {acc.is_archived ? '(Arsip)' : !acc.is_active ? '(Nonaktif)' : ''}
                      </td>
                      <td className="py-2 px-3 font-mono text-[#766B83]">{acc.account_number || '-'}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[#16A34A]">
                        {formatRupiah(acc.period_income)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[#DC2626]">
                        {formatRupiah(acc.period_expense)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                        {formatRupiah(acc.balance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Panel>

      <Modal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title={accountForm.id ? 'Edit Rekening / Akun Kas' : 'Tambah Rekening / Akun Kas'}
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block mb-1 font-semibold">Nama Akun / Rekening *</label>
            <Input
              value={accountForm.name}
              onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })}
              placeholder="Contoh: Bank BCA Khalifa"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold">Tipe Akun</label>
              <Select
                value={accountForm.account_type}
                onChange={(e) =>
                  setAccountForm({
                    ...accountForm,
                    account_type: e.target.value as 'cash' | 'bank' | 'qris' | 'va',
                  })
                }
              >
                <option value="bank">Transfer Bank</option>
                <option value="cash">Kas Tunai</option>
                <option value="qris">QRIS</option>
                <option value="va">Virtual Account</option>
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-semibold">Nama Bank / Penyedia</label>
              <Input
                value={accountForm.bank_name}
                onChange={(e) => setAccountForm({ ...accountForm, bank_name: e.target.value })}
                placeholder="BCA / BRI / Mandiri / Kas"
              />
            </div>
          </div>
          <div>
            <label className="block mb-1 font-semibold">Nomor Rekening</label>
            <Input
              value={accountForm.account_number}
              onChange={(e) => setAccountForm({ ...accountForm, account_number: e.target.value })}
              placeholder="1234567890"
            />
          </div>
          <div>
            <label className="block mb-1 font-semibold">Nama Pemilik Rekening (a.n.)</label>
            <Input
              value={accountForm.holder_name}
              onChange={(e) => setAccountForm({ ...accountForm, holder_name: e.target.value })}
              placeholder="PT Khalifa Network Indonesia"
            />
          </div>
          {!accountForm.id && (
            <div>
              <label className="block mb-1 font-semibold">Saldo Awal (IDR)</label>
              <Input
                type="number"
                value={accountForm.balance}
                onChange={(e) => setAccountForm({ ...accountForm, balance: Number(e.target.value) })}
              />
            </div>
          )}
          <div className="flex flex-wrap gap-4 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                className="accent-[#9333EA]"
                checked={accountForm.is_active}
                onChange={(e) => setAccountForm({ ...accountForm, is_active: e.target.checked })}
              />
              <span>Rekening Aktif</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                className="accent-[#9333EA]"
                checked={accountForm.is_default}
                onChange={(e) => setAccountForm({ ...accountForm, is_default: e.target.checked })}
              />
              <span>Jadikan Rekening Default</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button variant="ghost" size="sm" onClick={() => setAccountModalOpen(false)}>Batal</Button>
            <Button
              size="sm"
              disabled={!accountForm.name.trim() || saveAccountMutation.isPending}
              onClick={() => saveAccountMutation.mutate()}
            >
              {saveAccountMutation.isPending ? 'Menyimpan...' : 'Simpan Rekening'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={expModalOpen}
        onClose={() => setExpModalOpen(false)}
        title="Catat Kas Keluar (Pengeluaran)"
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block mb-1 font-semibold">Sumber Akun Kas (Aktif)</label>
            <Select
              value={expForm.cashAccountId}
              onChange={(e) => setExpForm({ ...expForm, cashAccountId: e.target.value })}
            >
              {activeCashAccounts.map((ca) => (
                <option key={ca.id} value={ca.id}>
                  {ca.name} {ca.account_number ? `(${ca.account_number})` : ''}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block mb-1 font-semibold">Kategori</label>
            <Select
              value={expForm.category}
              onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
            >
              <option value="Operasional">Operasional</option>
              <option value="Bandwidth / Upstream">Bandwidth / Upstream</option>
              <option value="Perangkat & Kabel">Perangkat &amp; Kabel</option>
              <option value="Gaji Teknisi / Admin">Gaji Teknisi / Admin</option>
              <option value="Listrik & Sewa">Listrik &amp; Sewa</option>
            </Select>
          </div>
          <div>
            <label className="block mb-1 font-semibold">Keterangan Pengeluaran *</label>
            <Input
              value={expForm.description}
              onChange={(e) => setExpForm({ ...expForm, description: e.target.value })}
              placeholder="Contoh: Pembelian kabel dropcore 1 roll"
            />
          </div>
          <div>
            <label className="block mb-1 font-semibold">Nominal (IDR) *</label>
            <Input
              type="number"
              value={expForm.amount}
              onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
            />
          </div>
          <div>
            <label className="block mb-1 font-semibold">Tanggal</label>
            <Input
              type="date"
              value={expForm.expenseDate}
              onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button variant="ghost" size="sm" onClick={() => setExpModalOpen(false)}>Batal</Button>
            <Button
              size="sm"
              disabled={!expForm.description || !expForm.amount || addExpenseMutation.isPending}
              onClick={() => addExpenseMutation.mutate()}
            >
              {addExpenseMutation.isPending ? 'Menyimpan...' : 'Simpan Pengeluaran'}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmAccountDelete)}
        onClose={() => setConfirmAccountDelete(null)}
        onConfirm={() => {
          if (confirmAccountDelete) deleteOrArchiveAccountMutation.mutate(confirmAccountDelete.id);
        }}
        title="Hapus / Arsipkan Rekening"
        description={
          ((confirmAccountDelete?.payment_count || 0) + (confirmAccountDelete?.expense_count || 0)) > 0
            ? `Rekening "${confirmAccountDelete?.name || ''}" memiliki riwayat transaksi sehingga akan diarsipkan (soft-archive) agar histori keuangan tetap aman. Lanjutkan?`
            : `Hapus permanen rekening "${confirmAccountDelete?.name || ''}"?`
        }
        confirmLabel="Ya, Lanjutkan"
        loading={deleteOrArchiveAccountMutation.isPending}
      />
    </div>
  );
}
