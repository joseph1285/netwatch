import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, CheckCircle2, Download, Edit3, Landmark, Plus, Printer, RotateCcw, Search, Star, Trash2, XCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import {
  exportRowsToCsv,
  exportRowsToExcel,
  formatPeriodeIndo,
  formatRupiah,
  formatTanggalIndo,
  generateReceiptPdf,
  generateReportPdf,
} from '../../lib/billingFormat';
import { useAppStore } from '../../store/authStore';
import { Button, EmptyState, Input, Panel, Select } from '../ui';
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
}

export function PaymentsFinanceView({ mode }: { mode: 'payments' | 'finance' }) {
  const queryClient = useQueryClient();
  const user = useAppStore((s) => s.user);
  const canWritePayments =
    user?.roles.includes('super_admin') || user?.permissions.includes('payments:write');

  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterMethod, setFilterMethod] = useState('all');
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 7) + '-01');
  const [endDate, setEndDate] = useState(new Date().toISOString().slice(0, 10));

  // Payment modal
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payCustomerId, setPayCustomerId] = useState('');
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<number[]>([]);
  const [payMethod, setPayMethod] = useState<'cash' | 'bank_transfer' | 'qris' | 'va' | 'manual'>('cash');
  const [cashAccountId, setCashAccountId] = useState('1');
  const [payAmount, setPayAmount] = useState('');
  const [payAdminFee, setPayAdminFee] = useState('0');
  const [payStatus, setPayStatus] = useState<'verified' | 'pending'>('verified');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [payNotes, setPayNotes] = useState('');
  const [proofFileName, setProofFileName] = useState('');
  const [proofDataUrl, setProofDataUrl] = useState('');
  const [proofPreview, setProofPreview] = useState<PaymentRow | null>(null);

  // Finance tabs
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
  const [expModalOpen, setExpModalOpen] = useState(false);
  const [expForm, setExpForm] = useState({
    cashAccountId: '1',
    category: 'Operasional',
    description: '',
    amount: '',
    expenseDate: new Date().toISOString().slice(0, 10),
  });

  // Bank / Cash Account Management & Report Filtering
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
    queryKey: ['billing-cash-accounts', mode === 'finance' && showArchivedAccounts],
    queryFn: () =>
      apiFetch<CashAccount[]>(
        `/api/billing/cash-accounts${mode === 'finance' && showArchivedAccounts ? '?includeArchived=1' : ''}`
      ),
  });
  const activeCashAccounts = cashAccounts.filter(
    (ca) => !ca.is_archived && ca.is_active !== 0 && ca.is_active !== false
  );

  const { data: companySettings } = useQuery({
    queryKey: ['billing-branding'],
    queryFn: () =>
      apiFetch<{ isp_name: string; isp_address: string; isp_phone: string; isp_logo_data_url?: string; footer_text?: string }>('/api/billing/branding'),
  });

  const { data: paymentsData, isLoading: loadingPayments } = useQuery({
    queryKey: ['billing-payments', search, filterStatus, filterMethod],
    queryFn: () => {
      const qs = new URLSearchParams({ search, status: filterStatus, method: filterMethod, limit: '50' });
      return apiFetch<{ items: PaymentRow[]; total: number }>(`/api/billing/payments?${qs.toString()}`);
    },
    enabled: mode === 'payments',
  });

  const { data: customersList } = useQuery({
    queryKey: ['billing-customers-payselect'],
    queryFn: () =>
      apiFetch<{ items: Array<{ id: number; full_name: string; customer_code: string; total_unpaid: number }> }>(
        '/api/billing/customers?limit=200'
      ),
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
        profitAndLoss: { totalIncome: number; totalExpenses: number; netProfit: number };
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
          idempotencyKey: `web-${payCustomerId}-${Date.now()}`,
        }),
      }),
    onSuccess: (res) => {
      setPayModalOpen(false);
      setPayAmount('');
      setPayNotes('');
      setProofFileName('');
      setProofDataUrl('');
      setSelectedInvoiceIds([]);
      const unisolirMsg = res.unisolirResult?.unisolated
        ? ' Layanan pelanggan otomatis dibuka isolirnya.'
        : '';
      setNotice(`Pembayaran ${res.paymentNumber} berhasil dicatat.${unisolirMsg}`);
      void queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
    },
  });

  const verifyPaymentMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/payments/${id}/verify`, { method: 'POST' }),
    onSuccess: () => {
      setNotice('Pembayaran berhasil diverifikasi dan dialokasikan.');
      void queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
    },
  });

  const cancelOrRefundMutation = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'cancel' | 'refund' }) =>
      apiFetch(`/api/billing/payments/${id}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ reason: `${action} melalui panel pembayaran` }),
      }),
    onSuccess: () => {
      setNotice('Status pembayaran & alokasi tagihan berhasil diperbarui.');
      void queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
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
      setNotice('Kas keluar berhasil dicatat.');
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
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
      setNotice('Rekening / akun kas berhasil disimpan.');
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : 'Gagal menyimpan rekening'),
  });

  const setDefaultAccountMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/cash-accounts/${id}/default`, { method: 'POST' }),
    onSuccess: () => {
      setNotice('Rekening default berhasil diperbarui.');
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
    },
  });

  const deleteOrArchiveAccountMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: boolean; archived: boolean; message: string }>(`/api/billing/cash-accounts/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: (res) => {
      setNotice(res.message);
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
    },
  });

  const restoreAccountMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/cash-accounts/${id}/restore`, { method: 'POST' }),
    onSuccess: () => {
      setNotice('Rekening berhasil dipulihkan dan diaktifkan kembali.');
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
    },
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

  // --- EXPORT CURRENT REPORT ---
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
          headers: ['No Pembayaran', 'Tanggal', 'Pelanggan', 'Metode', 'Akun Kas', 'Total', 'Status'],
          rows: r.paymentsReport.map((p) => ({
            'No Pembayaran': p.payment_number,
            Tanggal: p.paid_at,
            Pelanggan: p.customer_name,
            Metode: p.payment_method,
            'Akun Kas': p.cash_account_name,
            Total: p.total_paid,
            Status: p.status,
          })),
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
      default:
        return {
          title: 'Laporan Laba dan Rugi Sederhana',
          headers: ['Keterangan', 'Jumlah'],
          rows: [
            { Keterangan: 'Total Pendapatan (Terverifikasi)', Jumlah: r.profitAndLoss.totalIncome },
            { Keterangan: 'Total Pengeluaran (Kas Keluar)', Jumlah: r.profitAndLoss.totalExpenses },
            { Keterangan: 'Laba / Rugi Bersih', Jumlah: r.profitAndLoss.netProfit },
          ],
        };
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
  };

  // --- RENDER: PEMBAYARAN ---
  if (mode === 'payments') {
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold">Pembayaran Tagihan Pelanggan</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Pembayaran terverifikasi otomatis melunasi invoice &amp; membuka isolir MikroTik jika seluruh tunggakan lunas.
            </p>
          </div>
          {canWritePayments && (
            <Button
              size="sm"
              onClick={() => {
                const defaultAcc = activeCashAccounts.find((a) => a.is_default) || activeCashAccounts[0];
                if (defaultAcc) setCashAccountId(String(defaultAcc.id));
                setPayModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Catat Pembayaran Baru
            </Button>
          )}
        </div>

        {notice && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2.5 text-xs flex justify-between">
            <span>{notice}</span>
            <button onClick={() => setNotice('')} className="underline cursor-pointer">Tutup</button>
          </div>
        )}

        <Panel className="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nomor kwitansi atau nama pelanggan..."
                className="pl-8"
              />
            </div>
            <Select value={filterMethod} onChange={(e) => setFilterMethod(e.target.value)}>
              <option value="all">Semua Metode Bayar</option>
              <option value="cash">Tunai</option>
              <option value="bank_transfer">Transfer Bank</option>
              <option value="qris">QRIS</option>
              <option value="va">Virtual Account</option>
              <option value="manual">Manual Admin</option>
            </Select>
            <Select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
              <option value="all">Semua Status</option>
              <option value="verified">Terverifikasi</option>
              <option value="pending">Menunggu Verifikasi</option>
              <option value="cancelled">Dibatalkan</option>
              <option value="refunded">Refund</option>
            </Select>
          </div>
        </Panel>

        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                  <th className="px-4 py-3 text-left font-medium">No. Pembayaran</th>
                  <th className="px-4 py-3 text-left font-medium">Pelanggan</th>
                  <th className="px-4 py-3 text-left font-medium">Metode &amp; Akun Kas</th>
                  <th className="px-4 py-3 text-right font-medium">Total Bayar</th>
                  <th className="px-4 py-3 text-left font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {(paymentsData?.items || []).map((py) => (
                  <tr key={py.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold">{py.payment_number}</div>
                      <div className="text-[11px] text-slate-500">{formatTanggalIndo(py.paid_at)}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium">{py.customer_name}</div>
                      <div className="text-[11px] text-slate-500 font-mono">{py.customer_code}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="uppercase font-mono">{py.payment_method}</div>
                      <div className="text-[11px] text-slate-500">{py.cash_account_name || '-'}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                      {formatRupiah(py.total_paid)}
                    </td>
                    <td className="px-4 py-3"><BillingStatusBadge status={py.status} /></td>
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
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => verifyPaymentMutation.mutate(py.id)}
                            title="Verifikasi Pembayaran"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                          </Button>
                        )}
                        {canWritePayments && py.status === 'verified' && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                if (window.confirm(`Proses refund transaksi ${py.payment_number}?`)) {
                                  cancelOrRefundMutation.mutate({ id: py.id, action: 'refund' });
                                }
                              }}
                              title="Refund"
                            >
                              <RotateCcw className="h-3.5 w-3.5 text-purple-500" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                if (window.confirm(`Batalkan transaksi ${py.payment_number}?`)) {
                                  cancelOrRefundMutation.mutate({ id: py.id, action: 'cancel' });
                                }
                              }}
                              title="Batalkan"
                            >
                              <XCircle className="h-3.5 w-3.5 text-red-500" />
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
          {!loadingPayments && (paymentsData?.items || []).length === 0 && (
            <EmptyState
              title="Belum ada transaksi pembayaran"
              description="Catat pembayaran tunai, transfer bank, QRIS, atau virtual account di sini."
            />
          )}
        </Panel>

        {/* Modal Catat Pembayaran */}
        {payModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
            <Panel className="w-full max-w-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold">Catat Pembayaran Pelanggan</h3>
                <button onClick={() => setPayModalOpen(false)} className="text-xs text-slate-500 cursor-pointer">
                  Tutup
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="block mb-1 font-medium">Pilih Pelanggan *</label>
                  <Select
                    value={payCustomerId}
                    onChange={(e) => {
                      setPayCustomerId(e.target.value);
                      setSelectedInvoiceIds([]);
                      setPayAmount('');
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
                  <div className="sm:col-span-2 rounded-md border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                    <div className="font-medium">Pilih Invoice yang Dibayar (Multi-Invoice / Sebagian):</div>
                    {unpaidCustomerInvoices.length === 0 ? (
                      <div className="text-slate-500">Tidak ada invoice belum lunas (pembayaran akan tercatat sebagai deposit/manual).</div>
                    ) : (
                      <div className="space-y-1.5 max-h-36 overflow-y-auto">
                        {unpaidCustomerInvoices.map((inv) => (
                          <label key={inv.id} className="flex items-center justify-between gap-2 cursor-pointer">
                            <span className="inline-flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={selectedInvoiceIds.includes(inv.id)}
                                onChange={() => toggleInvoiceCheck(inv.id, inv.remaining_amount)}
                              />
                              <span className="font-mono">{inv.invoice_number}</span>
                              <span className="text-slate-500">({formatPeriodeIndo(inv.billing_period)})</span>
                            </span>
                            <span className="font-mono font-semibold">{formatRupiah(inv.remaining_amount)}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label className="block mb-1 font-medium">Metode Pembayaran</label>
                  <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}>
                    <option value="cash">Tunai (Cash)</option>
                    <option value="bank_transfer">Transfer Bank</option>
                    <option value="qris">QRIS</option>
                    <option value="va">Virtual Account</option>
                    <option value="manual">Pembayaran Manual Admin</option>
                  </Select>
                </div>
                <div>
                  <label className="block mb-1 font-medium">Masuk ke Akun Kas (Aktif)</label>
                  <Select value={cashAccountId} onChange={(e) => setCashAccountId(e.target.value)}>
                    {activeCashAccounts.map((ca) => (
                      <option key={ca.id} value={ca.id}>
                        {ca.name} {ca.account_number ? `(${ca.account_number})` : ''}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="block mb-1 font-medium">Nominal Pembayaran (IDR) *</label>
                  <Input
                    type="number"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    placeholder="165000"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Biaya Tambahan / Admin (IDR)</label>
                  <Input
                    type="number"
                    value={payAdminFee}
                    onChange={(e) => setPayAdminFee(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Tanggal Pembayaran</label>
                  <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Status Verifikasi</label>
                  <Select value={payStatus} onChange={(e) => setPayStatus(e.target.value as 'verified' | 'pending')}>
                    <option value="verified">Langsung Terverifikasi (Lunas &amp; Buka Isolir)</option>
                    <option value="pending">Menunggu Verifikasi Admin</option>
                  </Select>
                </div>
                <div>
                  <label className="block mb-1 font-medium">Upload Bukti Transfer (Opsional)</label>
                  <input type="file" accept="image/*" onChange={handleProofUpload} className="text-xs w-full" />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Catatan</label>
                  <Input value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Keterangan transfer" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" size="sm" onClick={() => setPayModalOpen(false)}>Batal</Button>
                <Button
                  size="sm"
                  disabled={!payCustomerId || !payAmount || recordPaymentMutation.isPending}
                  onClick={() => recordPaymentMutation.mutate()}
                >
                  {recordPaymentMutation.isPending ? 'Memproses...' : 'Simpan Pembayaran'}
                </Button>
              </div>
            </Panel>
          </div>
        )}

        {proofPreview && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <Panel className="max-w-lg w-full p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold">Bukti Pembayaran {proofPreview.payment_number}</span>
                <button onClick={() => setProofPreview(null)} className="text-xs text-slate-500 cursor-pointer">Tutup</button>
              </div>
              <img src={proofPreview.proof_data_url} alt={proofPreview.proof_file_name} className="max-h-96 mx-auto rounded" />
            </Panel>
          </div>
        )}
      </div>
    );
  }

  // --- RENDER: KEUANGAN & LAPORAN ---
  const ds = getExportDataset();
  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Keuangan, Kas &amp; Laporan ISP</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Saldo akun kas, pencatatan kas keluar, laporan laba rugi, dan ekspor Excel / CSV / PDF.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-36 py-1.5 text-xs" />
          <span className="text-xs text-slate-500">s/d</span>
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-36 py-1.5 text-xs" />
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

      {notice && (
        <div className="rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 px-4 py-2.5 text-xs flex justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice('')} className="underline cursor-pointer">Tutup</button>
        </div>
      )}

      {/* Header Kelola Rekening & Saldo Akun Kas */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Rekening Bank, QRIS &amp; Akun Kas</h2>
          <label className="inline-flex items-center gap-2 text-xs text-slate-500 cursor-pointer">
            <input
              type="checkbox"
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
            const totalHistory = (ca.payment_count || 0) + (ca.expense_count || 0);
            return (
              <Panel key={ca.id} className={`p-4 flex flex-col justify-between space-y-3 ${isArchived || isInactive ? 'opacity-70' : ''}`}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] text-slate-500 uppercase font-mono truncate">
                      {ca.bank_name || ca.account_type} · {ca.account_number || '-'}
                    </div>
                    {ca.is_default ? (
                      <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">Default</span>
                    ) : isArchived ? (
                      <span className="text-[11px] font-semibold text-slate-500">Arsip</span>
                    ) : isInactive ? (
                      <span className="text-[11px] font-semibold text-rose-500">Nonaktif</span>
                    ) : null}
                  </div>
                  <div className="font-semibold text-sm mt-1 truncate">{ca.name}</div>
                  {ca.holder_name && (
                    <div className="text-[11px] text-slate-500 truncate">a.n. {ca.holder_name}</div>
                  )}
                  <div className="text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-2">
                    {formatRupiah(ca.balance)}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                    {ca.payment_count || 0} masuk · {ca.expense_count || 0} keluar
                  </div>
                </div>

                {canWritePayments && (
                  <div className="flex flex-wrap items-center gap-1 pt-2 border-t border-slate-100 dark:border-slate-800">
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
                        <Star className="h-3.5 w-3.5 text-amber-500" />
                      </Button>
                    )}
                    {isArchived ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Pulihkan Rekening"
                        onClick={() => restoreAccountMutation.mutate(ca.id)}
                      >
                        <ArchiveRestore className="h-3.5 w-3.5 text-emerald-500" />
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        title={totalHistory > 0 ? 'Arsipkan Rekening' : 'Hapus Permanen'}
                        onClick={() => {
                          const msg =
                            totalHistory > 0
                              ? `Rekening "${ca.name}" memiliki ${totalHistory} transaksi sehingga akan diarsipkan (soft-archive) agar histori keuangan tetap aman. Lanjutkan?`
                              : `Hapus permanen rekening "${ca.name}"?`;
                          if (window.confirm(msg)) {
                            deleteOrArchiveAccountMutation.mutate(ca.id);
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                      </Button>
                    )}
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      </div>

      {/* Laba Rugi Ringkas */}
      {reportsData && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Panel className="p-4">
            <div className="text-xs text-slate-500">Total Kas Masuk (Terverifikasi)</div>
            <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatRupiah(reportsData.profitAndLoss.totalIncome)}
            </div>
          </Panel>
          <Panel className="p-4">
            <div className="text-xs text-slate-500">Total Kas Keluar (Pengeluaran)</div>
            <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
              {formatRupiah(reportsData.profitAndLoss.totalExpenses)}
            </div>
          </Panel>
          <Panel className="p-4">
            <div className="text-xs text-slate-500">Laba / Rugi Bersih Periode</div>
            <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
              {formatRupiah(reportsData.profitAndLoss.netProfit)}
            </div>
          </Panel>
        </div>
      )}

      {/* Report Selector & Export Toolbar */}
      <Panel className="p-4 space-y-4">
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
                onClick={() => setActiveReport(key)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  activeReport === key
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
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

        <div className="overflow-x-auto border-t border-slate-200 dark:border-slate-800 pt-3">
          {loadingReports ? (
            <div className="py-8 text-center text-xs text-slate-500">Memuat laporan...</div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  {ds.headers.map((h) => (
                    <th key={h} className="py-2 px-3 text-left font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {ds.rows.map((row, idx) => (
                  <tr key={idx}>
                    {ds.headers.map((h) => {
                      const val = row[h];
                      const isMoney =
                        typeof val === 'number' &&
                        /Pendapatan|Tagihan|Piutang|Total|Nominal|Jumlah/i.test(h) &&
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
                {ds.rows.length === 0 && (
                  <tr>
                    <td colSpan={Math.max(1, ds.headers.length)} className="py-8 text-center text-slate-500">
                      Tidak ada data pada rentang tanggal yang dipilih.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
        {activeReport === 'pnl' && reportsData?.accountSummary && reportsData.accountSummary.length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2">
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Ringkasan Arus Kas Per Rekening Periode Ini
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 px-3 text-left">Rekening / Kas</th>
                    <th className="py-2 px-3 text-left">Nomor</th>
                    <th className="py-2 px-3 text-right">Kas Masuk</th>
                    <th className="py-2 px-3 text-right">Kas Keluar</th>
                    <th className="py-2 px-3 text-right">Saldo Saat Ini</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {reportsData.accountSummary.map((acc) => (
                    <tr key={acc.id}>
                      <td className="py-2 px-3 font-medium">
                        {acc.name} {acc.is_archived ? '(Arsip)' : !acc.is_active ? '(Nonaktif)' : ''}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-500">{acc.account_number || '-'}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatRupiah(acc.period_income)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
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

      {accountModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {accountForm.id ? 'Edit Rekening / Akun Kas' : 'Tambah Rekening / Akun Kas'}
              </h3>
              <button onClick={() => setAccountModalOpen(false)} className="text-xs text-slate-500 cursor-pointer">
                Tutup
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">Nama Akun / Rekening *</label>
                <Input
                  value={accountForm.name}
                  onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })}
                  placeholder="Contoh: Bank BCA Khalifa"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-medium">Tipe Akun</label>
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
                  <label className="block mb-1 font-medium">Nama Bank / Penyedia</label>
                  <Input
                    value={accountForm.bank_name}
                    onChange={(e) => setAccountForm({ ...accountForm, bank_name: e.target.value })}
                    placeholder="BCA / BRI / Mandiri / Kas"
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1 font-medium">Nomor Rekening</label>
                <Input
                  value={accountForm.account_number}
                  onChange={(e) => setAccountForm({ ...accountForm, account_number: e.target.value })}
                  placeholder="1234567890"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Nama Pemilik Rekening (a.n.)</label>
                <Input
                  value={accountForm.holder_name}
                  onChange={(e) => setAccountForm({ ...accountForm, holder_name: e.target.value })}
                  placeholder="PT Khalifa Network Indonesia"
                />
              </div>
              {!accountForm.id && (
                <div>
                  <label className="block mb-1 font-medium">Saldo Awal (IDR)</label>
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
                    checked={accountForm.is_active}
                    onChange={(e) => setAccountForm({ ...accountForm, is_active: e.target.checked })}
                  />
                  <span>Rekening Aktif</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={accountForm.is_default}
                    onChange={(e) => setAccountForm({ ...accountForm, is_default: e.target.checked })}
                  />
                  <span>Jadikan Rekening Default</span>
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setAccountModalOpen(false)}>Batal</Button>
              <Button
                size="sm"
                disabled={!accountForm.name.trim() || saveAccountMutation.isPending}
                onClick={() => saveAccountMutation.mutate()}
              >
                {saveAccountMutation.isPending ? 'Menyimpan...' : 'Simpan Rekening'}
              </Button>
            </div>
          </Panel>
        </div>
      )}

      {expModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Catat Kas Keluar (Pengeluaran)</h3>
              <button onClick={() => setExpModalOpen(false)} className="text-xs text-slate-500 cursor-pointer">Tutup</button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">Sumber Akun Kas (Aktif)</label>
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
                <label className="block mb-1 font-medium">Kategori</label>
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
                <label className="block mb-1 font-medium">Keterangan Pengeluaran *</label>
                <Input
                  value={expForm.description}
                  onChange={(e) => setExpForm({ ...expForm, description: e.target.value })}
                  placeholder="Contoh: Pembelian kabel dropcore 1 roll"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Nominal (IDR) *</label>
                <Input
                  type="number"
                  value={expForm.amount}
                  onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Tanggal</label>
                <Input
                  type="date"
                  value={expForm.expenseDate}
                  onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setExpModalOpen(false)}>Batal</Button>
              <Button
                size="sm"
                disabled={!expForm.description || !expForm.amount || addExpenseMutation.isPending}
                onClick={() => addExpenseMutation.mutate()}
              >
                {addExpenseMutation.isPending ? 'Menyimpan...' : 'Simpan Pengeluaran'}
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
