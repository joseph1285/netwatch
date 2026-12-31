import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Banknote,
  CheckCircle2,
  Clock,
  Download,
  MessageSquare,
  MessageSquareOff,
  Plus,
  Receipt,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatPeriodeIndo, formatRupiah, formatTanggalIndo, generateInvoicePdf, getLocalDate, getLocalPeriod } from '../../lib/billingFormat';
import { useAppStore } from '../../store/authStore';
import {
  Button,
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
import { useBranding } from '../../lib/useBranding';

interface InvoiceRow {
  id: number;
  invoice_number: string;
  customer_id: number;
  customer_code: string;
  customer_name: string;
  customer_address?: string;
  customer_area?: string;
  area?: string;
  whatsapp_number: string;
  pppoe_username?: string;
  package_name_snapshot: string;
  billing_period: string;
  issue_date: string;
  due_date: string;
  package_price: number;
  extra_fee: number;
  prorata_amount: number;
  discount_amount: number;
  tax_amount: number;
  late_fee: number;
  rounding_adjustment: number;
  total_amount: number;
  paid_amount: number;
  remaining_amount: number;
  status: string;
  notes?: string;
}

export function InvoicesView() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const user = useAppStore((s) => s.user);
  const selectedInvoiceId = useAppStore((s) => s.selectedInvoiceId);
  const openInvoiceDetail = useAppStore((s) => s.openInvoiceDetail);
  const closeInvoiceDetail = useAppStore((s) => s.closeInvoiceDetail);
  const openCustomerDetail = useAppStore((s) => s.openCustomerDetail);
  const branding = useBranding();
  const canWriteBilling =
    user?.roles.includes('super_admin') || user?.permissions.includes('billing:write');
  const canWritePayments =
    user?.roles.includes('super_admin') || user?.permissions.includes('payments:write');

  const [period, setPeriod] = useState('all');
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [statusSort, setStatusSort] = useState<'none' | 'asc' | 'desc'>('none');

  const [genOpen, setGenOpen] = useState(false);
  const [genPeriod, setGenPeriod] = useState(() => getLocalPeriod());
  const [genCustomerId, setGenCustomerId] = useState('');
  const [genInstallFee, setGenInstallFee] = useState(true);
  const [genSendWa, setGenSendWa] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<InvoiceRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InvoiceRow | null>(null);

  // Quick Pay modal state
  const [quickPayTarget, setQuickPayTarget] = useState<InvoiceRow | null>(null);
  const [qpMethod, setQpMethod] = useState<'cash' | 'bank_transfer' | 'qris' | 'va' | 'dana' | 'seabank' | 'manual'>('cash');
  const [qpCashAccountId, setQpCashAccountId] = useState('');
  const [qpAmount, setQpAmount] = useState('');
  const [qpAdminFee, setQpAdminFee] = useState('0');
  const [qpDate, setQpDate] = useState(() => getLocalDate());
  const [qpNotes, setQpNotes] = useState('');
  const [qpSendWa, setQpSendWa] = useState(true);
  const [qpAttemptKey, setQpAttemptKey] = useState('');

  const { data: listData, isLoading } = useQuery({
    queryKey: ['billing-invoices', period, status, search, page, statusSort],
    queryFn: () => {
      const qs = new URLSearchParams({ period, status, search, page: String(page), limit: '25' });
      if (statusSort !== 'none') {
        qs.set('sortBy', 'status');
        qs.set('sortDir', statusSort);
      }
      return apiFetch<{ items: InvoiceRow[]; total: number }>(`/api/billing/invoices?${qs.toString()}`);
    },
    enabled: selectedInvoiceId === null,
  });

  const { data: cashAccounts = [] } = useQuery({
    queryKey: ['billing-cash-accounts', false],
    queryFn: () =>
      apiFetch<
        Array<{
          id: number;
          name: string;
          account_number: string;
          is_active?: number | boolean;
          is_default?: number | boolean;
          is_archived?: number | boolean;
        }>
      >('/api/billing/cash-accounts'),
    enabled: Boolean(canWritePayments),
  });

  const activeCashAccounts = useMemo(
    () => cashAccounts.filter((ca) => !ca.is_archived && ca.is_active !== 0 && ca.is_active !== false),
    [cashAccounts]
  );

  const { data: customersQuick } = useQuery({
    queryKey: ['billing-customers-quick'],
    queryFn: () => apiFetch<{ items: Array<{ id: number; full_name: string; customer_code: string }> }>('/api/billing/customers?limit=200'),
    enabled: genOpen,
  });

  const { data: detailData, isLoading: loadingDetail } = useQuery({
    queryKey: ['billing-invoice-detail', selectedInvoiceId],
    queryFn: () =>
      apiFetch<{
        invoice: InvoiceRow;
        items: Array<{ id: number; description: string; item_type: string; qty: number; unit_price: number; total_price: number }>;
        allocations: Array<{ id: number; payment_number: string; payment_method: string; paid_at: string; allocated_amount: number; payment_status: string }>;
        company: { isp_name: string; isp_address: string; isp_phone: string; isp_email: string; isp_logo_data_url?: string };
      }>(`/api/billing/invoices/${selectedInvoiceId}`),
    enabled: selectedInvoiceId !== null,
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ createdCount: number; skippedDuplicate: number; skippedCurrentMonthInstall?: number; skippedUnpaidPrevious?: number; totalBilled: number }>('/api/billing/invoices/generate', {
        method: 'POST',
        body: JSON.stringify({
          period: genPeriod,
          customerId: genCustomerId ? Number(genCustomerId) : undefined,
          includeInstallationFee: genInstallFee,
          sendWhatsapp: genSendWa,
        }),
      }),
    onSuccess: (res) => {
      setGenOpen(false);
      const deferredNote = res.skippedCurrentMonthInstall
        ? ` ${res.skippedCurrentMonthInstall} pasang bulan ini ditunda ke tgl 1 bulan depan.`
        : '';
      const arrearsNote = res.skippedUnpaidPrevious
        ? ` ${res.skippedUnpaidPrevious} dilewati karena masih ada tunggakan bulan sebelumnya.`
        : '';
      toast({
        title: `Berhasil membuat ${res.createdCount} invoice`,
        description: `Total ${formatRupiah(res.totalBilled)}. ${res.skippedDuplicate} duplikat dilewati.${deferredNote}${arrearsNote}`,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal membuat invoice',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/invoices/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => {
      setCancelTarget(null);
      toast({ title: 'Invoice dibatalkan', variant: 'info' });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoice-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal membatalkan invoice',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/invoices/${id}`, { method: 'DELETE' }),
    onSuccess: (_res, deletedId) => {
      const deletedNum = deleteTarget?.invoice_number || '';
      setDeleteTarget(null);
      if (selectedInvoiceId === deletedId) {
        closeInvoiceDetail();
      }
      toast({
        title: 'Invoice berhasil dihapus',
        description: deletedNum ? `Invoice ${deletedNum} telah dihapus dari daftar tagihan.` : undefined,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoice-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menghapus invoice',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const sendWaInvoiceMutation = useMutation({
    mutationFn: async (inv: InvoiceRow) => {
      const msg = `Halo ${inv.customer_name},\n\nTagihan internet ${branding.isp_name} untuk periode ${formatPeriodeIndo(inv.billing_period)} telah diterbitkan.\n\nNomor invoice: ${inv.invoice_number}\nPaket: ${inv.package_name_snapshot}\nTotal tagihan: ${formatRupiah(inv.remaining_amount || inv.total_amount)}\nJatuh tempo: ${formatTanggalIndo(inv.due_date)}\n\nSilakan melakukan pembayaran sebelum jatuh tempo.\nTerima kasih telah menggunakan layanan ${branding.isp_name}.`;
      return apiFetch<{ queued: boolean; skippedReason?: string }>('/api/billing/whatsapp/send-single', {
        method: 'POST',
        body: JSON.stringify({
          customerId: inv.customer_id,
          invoiceId: inv.id,
          phone: inv.whatsapp_number,
          recipientName: inv.customer_name,
          templateKey: 'invoice',
          message: msg,
        }),
      });
    },
    onSuccess: (res) => {
      toast({
        title: res.queued ? 'Notifikasi WhatsApp masuk antrean' : 'Pengiriman dilewati',
        description: res.queued ? undefined : res.skippedReason || 'Gagal mengirim',
        variant: res.queued ? 'success' : 'warning',
      });
    },
    onError: (err) => {
      toast({
        title: 'Gagal mengirim notifikasi WhatsApp',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const handleDownloadPdfById = async (id: number) => {
    try {
      const data = await apiFetch<{
        invoice: InvoiceRow;
        items: Array<{ description: string; qty: number; unit_price: number; total_price: number }>;
        company: { isp_name: string; isp_address: string; isp_phone: string; isp_email: string; isp_logo_data_url?: string };
      }>(`/api/billing/invoices/${id}`);
      generateInvoicePdf({
        invoice: {
          ...data.invoice,
          customer_address: data.invoice.customer_address || '-',
          customer_area: data.invoice.customer_area || '-',
        },
        items: data.items,
        company: data.company,
      });
    } catch (err) {
      toast({
        title: 'Gagal mengunduh PDF invoice',
        description: err instanceof Error ? err.message : 'Data invoice gagal diambil',
        variant: 'error',
      });
    }
  };

  const openQuickPay = (inv: InvoiceRow) => {
    const defaultAcc = activeCashAccounts.find((a) => a.is_default) || activeCashAccounts[0];
    setQuickPayTarget(inv);
    setQpMethod('cash');
    setQpCashAccountId(defaultAcc ? String(defaultAcc.id) : '');
    setQpAmount(String(Math.max(0, Number(inv.remaining_amount || inv.total_amount || 0))));
    setQpAdminFee('0');
    setQpDate(getLocalDate());
    setQpNotes('');
    setQpSendWa(true);
    setQpAttemptKey(`quickpay-inv-${inv.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  };

  const quickPayMutation = useMutation({
    mutationFn: () => {
      if (!quickPayTarget) throw new Error('Invoice belum dipilih');
      const amountVal = Math.round(Number(qpAmount || 0));
      if (!Number.isFinite(amountVal) || amountVal <= 0) {
        throw new Error('Nominal pembayaran harus lebih dari Rp 0');
      }
      const cashId = Number(qpCashAccountId || activeCashAccounts[0]?.id || 0);
      if (!cashId) {
        throw new Error('Akun kas / rekening aktif belum tersedia');
      }
      return apiFetch<{
        paymentNumber: string;
        duplicate?: boolean;
        unisolirResult: { unisolated: boolean; reason: string } | null;
        waReceipt?: { queued: boolean; skippedReason?: string } | null;
      }>('/api/billing/payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId: quickPayTarget.customer_id,
          invoiceIds: [quickPayTarget.id],
          cashAccountId: cashId,
          paymentMethod: qpMethod,
          amount: amountVal,
          adminFee: Math.max(0, Math.round(Number(qpAdminFee || 0))),
          status: 'verified',
          paidAt: qpDate || getLocalDate(),
          notes: qpNotes.trim() || `Pembayaran cepat invoice ${quickPayTarget.invoice_number}`,
          sendWhatsapp: qpSendWa,
          idempotencyKey: qpAttemptKey,
        }),
      });
    },
    onSuccess: (res) => {
      const paidInvNum = quickPayTarget?.invoice_number || '';
      setQuickPayTarget(null);
      const notes: string[] = [];
      if (res.unisolirResult?.unisolated) {
        notes.push('Layanan pelanggan otomatis dibuka isolirnya.');
      }
      if (res.waReceipt?.queued) {
        notes.push('Notifikasi WhatsApp masuk antrean.');
      } else if (res.waReceipt?.skippedReason) {
        notes.push(`WA: ${res.waReceipt.skippedReason}`);
      }
      toast({
        title: res.duplicate
          ? `Pembayaran ${res.paymentNumber} sudah tercatat`
          : `Pembayaran ${paidInvNum} (${res.paymentNumber}) berhasil`,
        description: notes.length > 0 ? notes.join(' ') : undefined,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoice-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-cash-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
    },
    onError: (err) => {
      if (quickPayTarget) {
        setQpAttemptKey(`quickpay-inv-${quickPayTarget.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      }
      toast({
        title: 'Gagal memproses pembayaran cepat',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan pembayaran',
        variant: 'error',
      });
    },
  });

  const handleToggleStatusSort = () => {
    setPage(1);
    setStatusSort((prev) => (prev === 'none' ? 'asc' : prev === 'asc' ? 'desc' : 'none'));
  };

  const quickPayModal = (
    <Modal
      open={Boolean(quickPayTarget)}
      onClose={() => {
        if (!quickPayMutation.isPending) setQuickPayTarget(null);
      }}
      title="Pembayaran Cepat Invoice"
      subtitle="Konfirmasi pelunasan tagihan tanpa keluar dari halaman invoice"
      size="lg"
    >
      {quickPayTarget && (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <div className="text-[11px] text-[#766B83] dark:text-slate-400">Pelanggan</div>
              <div className="font-bold text-sm text-[#241B32] dark:text-slate-100">
                {quickPayTarget.customer_name}
              </div>
              <div className="font-mono text-[11px] text-[#766B83] dark:text-slate-400">
                {quickPayTarget.customer_code}
              </div>
            </div>
            <div className="sm:text-right">
              <div className="text-[11px] text-[#766B83] dark:text-slate-400">Nomor Invoice</div>
              <div className="font-mono font-bold text-sm text-[#9333EA] dark:text-[#C084FC]">
                {quickPayTarget.invoice_number}
              </div>
              <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                {formatPeriodeIndo(quickPayTarget.billing_period)} · Sisa {formatRupiah(quickPayTarget.remaining_amount)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold">Metode Pembayaran *</label>
              <Select value={qpMethod} onChange={(e) => setQpMethod(e.target.value as typeof qpMethod)}>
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
              <label className="block mb-1 font-semibold">Masuk ke Akun Kas (Aktif) *</label>
              <Select
                value={qpCashAccountId || (activeCashAccounts[0] ? String(activeCashAccounts[0].id) : '')}
                onChange={(e) => setQpCashAccountId(e.target.value)}
              >
                {activeCashAccounts.length === 0 ? (
                  <option value="">-- Tidak ada akun kas aktif --</option>
                ) : (
                  activeCashAccounts.map((ca) => (
                    <option key={ca.id} value={ca.id}>
                      {ca.name} {ca.account_number ? `(${ca.account_number})` : ''}
                    </option>
                  ))
                )}
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-semibold">Nominal Tagihan Dibayar (IDR) *</label>
              <Input
                type="number"
                min={1}
                value={qpAmount}
                onChange={(e) => setQpAmount(e.target.value)}
                placeholder="165000"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Biaya Admin (IDR)</label>
              <Input
                type="number"
                min={0}
                value={qpAdminFee}
                onChange={(e) => setQpAdminFee(e.target.value)}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Tanggal Pembayaran</label>
              <Input type="date" value={qpDate} onChange={(e) => setQpDate(e.target.value)} />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Catatan (Opsional)</label>
              <Input
                value={qpNotes}
                onChange={(e) => setQpNotes(e.target.value)}
                placeholder="Keterangan pembayaran"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#241B32] dark:text-slate-100">
                Pengiriman Notifikasi WhatsApp (Transaksi Ini)
              </span>
              <span className="text-[11px] text-[#766B83] dark:text-slate-400">
                Hanya berlaku untuk pembayaran ini
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setQpSendWa(true)}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                  qpSendWa
                    ? 'border-[#16A34A] bg-[#DCFCE7]/50 dark:bg-[#16A34A]/15 text-[#15803D] dark:text-emerald-300 font-semibold'
                    : 'border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400 hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]'
                }`}
              >
                <MessageSquare className="h-4 w-4 shrink-0" />
                <div>
                  <div>Kirim Pesan WhatsApp</div>
                  <div className="text-[11px] font-normal opacity-80">Kirim struk lunas ke WA pelanggan</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setQpSendWa(false)}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                  !qpSendWa
                    ? 'border-[#9333EA] bg-[#F3E8FF]/60 dark:bg-[#9333EA]/15 text-[#7E22CE] dark:text-[#C084FC] font-semibold'
                    : 'border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400 hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]'
                }`}
              >
                <MessageSquareOff className="h-4 w-4 shrink-0" />
                <div>
                  <div>Jangan Kirim Pesan</div>
                  <div className="text-[11px] font-normal opacity-80">Catat pembayaran tanpa notif WA</div>
                </div>
              </button>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button
              variant="ghost"
              size="sm"
              disabled={quickPayMutation.isPending}
              onClick={() => setQuickPayTarget(null)}
            >
              Batal
            </Button>
            <Button
              size="sm"
              disabled={!qpAmount || Number(qpAmount) <= 0 || activeCashAccounts.length === 0 || quickPayMutation.isPending}
              onClick={() => quickPayMutation.mutate()}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {quickPayMutation.isPending ? 'Memproses...' : 'Konfirmasi Pembayaran'}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );

  const deleteHasPayment = Boolean(deleteTarget && Number(deleteTarget.paid_amount || 0) > 0);
  const deleteInvoiceModal = (
    <Modal
      open={Boolean(deleteTarget)}
      onClose={() => {
        if (!deleteMutation.isPending) setDeleteTarget(null);
      }}
      title="Hapus Invoice"
      subtitle="Invoice yang dihapus tidak lagi dihitung sebagai tagihan aktif pelanggan"
    >
      {deleteTarget && (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#766B83] dark:text-slate-400">No. Invoice</span>
              <span className="font-mono font-bold text-[#9333EA] dark:text-[#C084FC]">{deleteTarget.invoice_number}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#766B83] dark:text-slate-400">Pelanggan</span>
              <span className="font-semibold text-[#241B32] dark:text-slate-100">{deleteTarget.customer_name}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#766B83] dark:text-slate-400">Periode</span>
              <span>{formatPeriodeIndo(deleteTarget.billing_period)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#E9E2F0] dark:border-[#2C2240]">
              <span className="text-[#766B83] dark:text-slate-400">Total / Sudah Dibayar / Sisa</span>
              <span className="font-mono font-semibold">
                {formatRupiah(deleteTarget.total_amount)} ·{' '}
                <span className="text-[#16A34A]">{formatRupiah(deleteTarget.paid_amount)}</span> ·{' '}
                <span className="text-[#DC2626] dark:text-rose-400">{formatRupiah(deleteTarget.remaining_amount)}</span>
              </span>
            </div>
          </div>

          {deleteHasPayment ? (
            <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-3.5 text-amber-900 dark:text-amber-200 space-y-1.5">
              <div className="font-semibold">Invoice ini belum bisa dihapus langsung</div>
              <p className="leading-relaxed">
                Sudah ada pembayaran tercatat sebesar <strong>{formatRupiah(deleteTarget.paid_amount)}</strong>.
                Batalkan atau refund pembayaran terkait terlebih dahulu di menu <strong>Pembayaran</strong> agar saldo kas &amp; laporan tetap akurat, lalu hapus invoice ini.
              </p>
            </div>
          ) : (
            <p className="text-[#766B83] dark:text-slate-400 leading-relaxed">
              Yakin ingin menghapus invoice <strong>{deleteTarget.invoice_number}</strong>? Status tagihan pelanggan akan diperbarui otomatis dan periode ini dapat di-generate ulang jika diperlukan.
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button
              variant="ghost"
              size="sm"
              disabled={deleteMutation.isPending}
              onClick={() => setDeleteTarget(null)}
            >
              Tutup
            </Button>
            {deleteHasPayment ? (
              selectedInvoiceId !== deleteTarget.id && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const targetId = deleteTarget.id;
                    setDeleteTarget(null);
                    openInvoiceDetail(targetId);
                  }}
                >
                  Lihat Riwayat Pembayaran
                </Button>
              )
            ) : (
              <Button
                variant="danger"
                size="sm"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(deleteTarget.id)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleteMutation.isPending ? 'Menghapus...' : 'Hapus Invoice'}
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );

  if (selectedInvoiceId !== null) {
    const inv = detailData?.invoice;
    return (
      <div className="space-y-6 max-w-4xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="secondary" size="sm" onClick={closeInvoiceDetail}>
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Invoice
            </Button>
            <div>
              <h1 className="text-xl font-bold font-mono text-[#241B32] dark:text-slate-100">
                {inv?.invoice_number || 'Memuat...'}
              </h1>
              <p className="text-xs text-[#766B83] dark:text-slate-400">
                Periode {formatPeriodeIndo(inv?.billing_period)} · Terbit {formatTanggalIndo(inv?.issue_date)}
              </p>
            </div>
          </div>

          {inv && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  detailData &&
                  generateInvoicePdf({
                    invoice: {
                      ...inv,
                      customer_address: inv.customer_address || '-',
                      customer_area: inv.customer_area || '-',
                    },
                    items: detailData.items,
                    company: detailData.company,
                  })
                }
              >
                <Download className="h-3.5 w-3.5" />
                Download PDF
              </Button>
              {inv.whatsapp_number && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => sendWaInvoiceMutation.mutate(inv)}
                  disabled={sendWaInvoiceMutation.isPending}
                >
                  <Send className="h-3.5 w-3.5" />
                  Kirim WA Tagihan
                </Button>
              )}
              {canWritePayments && inv.status !== 'paid' && inv.status !== 'cancelled' && Number(inv.remaining_amount) > 0 && (
                <Button size="sm" onClick={() => openQuickPay(inv)}>
                  <Banknote className="h-3.5 w-3.5" />
                  Bayar
                </Button>
              )}
              {canWriteBilling && inv.paid_amount === 0 && inv.status !== 'cancelled' && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setCancelTarget(inv)}
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Batalkan
                </Button>
              )}
              {canWriteBilling && (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setDeleteTarget(inv)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Hapus
                </Button>
              )}
            </div>
          )}
        </div>

        {loadingDetail || !inv ? (
          <Panel className="p-8 text-center text-sm text-[#766B83] dark:text-slate-400">Memuat rincian invoice...</Panel>
        ) : (
          <Panel className="p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:justify-between gap-4 border-b border-[#E9E2F0] dark:border-[#2C2240] pb-4">
              <div className="space-y-1 text-xs">
                <div className="text-[#766B83] dark:text-slate-400">Pelanggan</div>
                <div className="text-base font-bold text-[#241B32] dark:text-slate-100">{inv.customer_name}</div>
                <div className="font-mono text-[#766B83] dark:text-slate-400">{inv.customer_code} · {inv.pppoe_username || '-'}</div>
                <div className="text-[#241B32] dark:text-slate-300">{inv.customer_address || '-'}</div>
              </div>
              <div className="space-y-1 text-xs sm:text-right">
                <div>Status: <BillingStatusBadge status={inv.status} /></div>
                <div>Jatuh Tempo: <span className="font-semibold">{formatTanggalIndo(inv.due_date)}</span></div>
                <div>Wilayah: {inv.customer_area || '-'}</div>
                <div>WhatsApp: <span className="font-mono">{inv.whatsapp_number || '-'}</span></div>
              </div>
            </div>

            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                  <th className="py-2 text-left font-semibold">Item Tagihan</th>
                  <th className="py-2 text-right font-semibold">Qty</th>
                  <th className="py-2 text-right font-semibold">Harga Satuan</th>
                  <th className="py-2 text-right font-semibold">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {detailData.items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 font-medium">{item.description}</td>
                    <td className="py-2.5 text-right font-mono">{item.qty}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formatRupiah(item.unit_price)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-medium">{formatRupiah(item.total_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="flex flex-col items-end space-y-1.5 border-t border-[#E9E2F0] dark:border-[#2C2240] pt-4 text-xs">
              <div>Total Tagihan: <span className="font-mono font-bold text-sm ml-3">{formatRupiah(inv.total_amount)}</span></div>
              <div>Sudah Dibayar: <span className="font-mono text-[#16A34A] ml-3">{formatRupiah(inv.paid_amount)}</span></div>
              <div>Sisa Tagihan: <span className="font-mono font-bold text-base text-[#DC2626] dark:text-rose-400 ml-3">{formatRupiah(inv.remaining_amount)}</span></div>
            </div>

            {detailData.allocations.length > 0 && (
              <div className="border-t border-[#E9E2F0] dark:border-[#2C2240] pt-4 space-y-2">
                <h4 className="text-xs font-semibold">Riwayat Alokasi Pembayaran</h4>
                {detailData.allocations.map((a) => (
                  <div key={a.id} className="flex items-center justify-between text-xs border-b border-[#F1ECF7] dark:border-[#2C2240] pb-1.5">
                    <span className="font-mono">{a.payment_number} · {a.payment_method.toUpperCase()} · {formatTanggalIndo(a.paid_at)}</span>
                    <span className="font-mono font-semibold text-[#16A34A]">{formatRupiah(a.allocated_amount)}</span>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        )}

        <ConfirmDialog
          open={Boolean(cancelTarget)}
          onClose={() => setCancelTarget(null)}
          onConfirm={() => {
            if (cancelTarget) cancelMutation.mutate(cancelTarget.id);
          }}
          title="Batalkan Invoice"
          description={`Yakin ingin membatalkan invoice ${cancelTarget?.invoice_number || ''}?`}
          confirmLabel="Batalkan Invoice"
          loading={cancelMutation.isPending}
        />

        {quickPayModal}
        {deleteInvoiceModal}
      </div>
    );
  }

  const items = listData?.items || [];
  const total = listData?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / 25));
  const paidOnPage = items.filter((i) => i.status === 'paid').length;
  const unpaidSumPage = items.reduce((acc, i) => acc + Number(i.remaining_amount || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">Daftar Invoice Tagihan</h1>
          <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5">
            Penerbitan tagihan otomatis dengan proteksi anti-duplikasi per pelanggan &amp; periode.
          </p>
        </div>

        {canWriteBilling && (
          <Button size="sm" onClick={() => setGenOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Generate Invoice Manual
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Total Invoice Filter"
          value={total}
          hint="Seluruh periode/status terpilih"
          icon={<Receipt className="h-4 w-4" />}
          accent="purple"
        />
        <StatCard
          label="Lunas (Halaman Ini)"
          value={paidOnPage}
          hint={`Dari ${items.length} invoice tampil`}
          icon={<CheckCircle2 className="h-4 w-4" />}
          accent="success"
        />
        <StatCard
          label="Sisa Tagihan (Halaman Ini)"
          value={formatRupiah(unpaidSumPage)}
          hint="Nominal menunggu pelunasan"
          icon={<Clock className="h-4 w-4" />}
          accent="pink"
        />
      </div>

      <Panel className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <SearchField
            value={search}
            onChange={(val) => {
              setSearch(val);
              setPage(1);
            }}
            placeholder="Cari nomor invoice atau nama pelanggan..."
          />
          <div className="flex items-center gap-2">
            <Select
              value={period === 'all' ? 'all' : 'custom'}
              onChange={(e) => setPeriod(e.target.value === 'all' ? 'all' : getLocalPeriod())}
            >
              <option value="all">Semua Periode</option>
              <option value="custom">Filter Bulan Tertentu</option>
            </Select>
            {period !== 'all' && (
              <Input type="month" value={period} onChange={(e) => { setPeriod(e.target.value); setPage(1); }} />
            )}
          </div>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="all">Semua Status Invoice</option>
            <option value="unpaid">Belum Dibayar</option>
            <option value="partial">Dibayar Sebagian</option>
            <option value="paid">Lunas</option>
            <option value="overdue">Terlambat</option>
            <option value="cancelled">Dibatalkan</option>
          </Select>
        </div>
      </Panel>

      <Panel className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                <th className="px-4 py-3 text-left font-semibold">No. Invoice</th>
                <th className="px-4 py-3 text-left font-semibold">Pelanggan &amp; Paket</th>
                <th className="px-4 py-3 text-left font-semibold">Periode &amp; Tempo</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
                <th className="px-4 py-3 text-right font-semibold">Sisa</th>
                <th className="px-4 py-3 text-left font-semibold">
                  <button
                    type="button"
                    onClick={handleToggleStatusSort}
                    title={
                      statusSort === 'none'
                        ? 'Klik untuk urutkan: Terlambat → Belum Dibayar → Lunas'
                        : statusSort === 'asc'
                          ? 'Urutan: Terlambat di atas (klik untuk balik urutan)'
                          : 'Urutan: Lunas di atas (klik untuk reset ke default)'
                    }
                    className="inline-flex items-center gap-1.5 font-semibold hover:text-[#9333EA] dark:hover:text-[#C084FC] transition-colors cursor-pointer select-none"
                  >
                    <span>Status</span>
                    {statusSort === 'asc' ? (
                      <ArrowUp className="h-3.5 w-3.5 text-[#9333EA] dark:text-[#C084FC]" />
                    ) : statusSort === 'desc' ? (
                      <ArrowDown className="h-3.5 w-3.5 text-[#9333EA] dark:text-[#C084FC]" />
                    ) : (
                      <ArrowUpDown className="h-3.5 w-3.5 opacity-60" />
                    )}
                  </button>
                </th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
              {items.map((inv) => {
                const isUnpaid =
                  inv.status !== 'paid' && inv.status !== 'cancelled' && Number(inv.remaining_amount) > 0;
                return (
                  <tr key={inv.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 transition-colors">
                    <td className="px-4 py-3 font-mono font-semibold">
                      <button onClick={() => openInvoiceDetail(inv.id)} className="text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer">
                        {inv.invoice_number}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <button onClick={() => openCustomerDetail(inv.customer_id)} className="font-semibold hover:text-[#9333EA] cursor-pointer">
                        {inv.customer_name}
                      </button>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400">{inv.package_name_snapshot} · {inv.area}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div>{formatPeriodeIndo(inv.billing_period)}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono">JT: {formatTanggalIndo(inv.due_date)}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupiah(inv.total_amount)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                      {formatRupiah(inv.remaining_amount)}
                    </td>
                    <td className="px-4 py-3"><BillingStatusBadge status={inv.status} /></td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {canWritePayments && isUnpaid && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => openQuickPay(inv)}
                            title={`Bayar invoice ${inv.invoice_number}`}
                          >
                            <Banknote className="h-3.5 w-3.5" />
                            Bayar
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => openInvoiceDetail(inv.id)}>
                          Detail
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => void handleDownloadPdfById(inv.id)} title="Unduh PDF">
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                        {canWriteBilling && Number(inv.paid_amount || 0) === 0 && inv.status !== 'cancelled' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setCancelTarget(inv)}
                            title={`Batalkan invoice ${inv.invoice_number}`}
                            className="text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {canWriteBilling && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteTarget(inv)}
                            title={`Hapus invoice ${inv.invoice_number}`}
                            className="text-[#DC2626] dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!isLoading && items.length === 0 && (
          <EmptyState
            title="Belum ada invoice"
            description="Klik Generate Invoice Manual untuk menerbitkan tagihan bulanan pelanggan aktif."
            action={
              canWriteBilling ? (
                <Button size="sm" onClick={() => setGenOpen(true)}>
                  <Plus className="h-4 w-4" />
                  Generate Invoice
                </Button>
              ) : undefined
            }
          />
        )}

        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Pagination page={page} totalPages={totalPages} totalItems={total} onPageChange={setPage} />
          </div>
        )}
      </Panel>

      <Modal
        open={genOpen}
        onClose={() => setGenOpen(false)}
        title="Generate Invoice Tagihan"
        subtitle="Terbitkan tagihan bulanan untuk semua pelanggan aktif atau pelanggan tertentu"
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block mb-1 font-semibold text-[#241B32] dark:text-slate-200">Periode Tagihan</label>
            <Input type="month" value={genPeriod} onChange={(e) => setGenPeriod(e.target.value)} />
          </div>
          <div>
            <label className="block mb-1 font-semibold text-[#241B32] dark:text-slate-200">Target Pelanggan</label>
            <Select value={genCustomerId} onChange={(e) => setGenCustomerId(e.target.value)}>
              <option value="">Semua Pelanggan Aktif (Otomatis skip duplikat &amp; pasang bulan ini)</option>
              {(customersQuick?.items || []).map((c) => (
                <option key={c.id} value={c.id}>{c.full_name} ({c.customer_code})</option>
              ))}
            </Select>
            {!genCustomerId && (
              <p className="mt-1 text-[11px] text-[#766B83] dark:text-slate-400">
                Pelanggan yang pasang di bulan yang sama atau masih memiliki tagihan bulan sebelumnya belum dibayar/terlambat otomatis dilewati saat generate massal &amp; otomatis.
              </p>
            )}
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" className="accent-[#9333EA]" checked={genInstallFee} onChange={(e) => setGenInstallFee(e.target.checked)} />
            <span>Sertakan biaya pemasangan untuk pelanggan yang belum pernah ditagih</span>
          </label>
          <div className="space-y-1.5">
            <label className="block font-semibold text-[#241B32] dark:text-slate-200">
              Pengiriman Notifikasi WhatsApp (Batch Ini)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setGenSendWa(true)}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                  genSendWa
                    ? 'border-[#16A34A] bg-[#DCFCE7]/50 dark:bg-[#16A34A]/15 text-[#15803D] dark:text-emerald-300 font-semibold'
                    : 'border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400 hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]'
                }`}
              >
                <MessageSquare className="h-4 w-4 shrink-0" />
                <span>Kirim Pesan WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={() => setGenSendWa(false)}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                  !genSendWa
                    ? 'border-[#9333EA] bg-[#F3E8FF]/60 dark:bg-[#9333EA]/15 text-[#7E22CE] dark:text-[#C084FC] font-semibold'
                    : 'border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400 hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]'
                }`}
              >
                <MessageSquareOff className="h-4 w-4 shrink-0" />
                <span>Jangan Kirim Pesan</span>
              </button>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button variant="ghost" size="sm" onClick={() => setGenOpen(false)}>Batal</Button>
            <Button size="sm" onClick={() => generateMutation.mutate()} disabled={generateMutation.isPending}>
              {generateMutation.isPending ? 'Memproses...' : 'Terbitkan Invoice'}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => {
          if (cancelTarget) cancelMutation.mutate(cancelTarget.id);
        }}
        title="Batalkan Invoice"
        description={`Yakin ingin membatalkan invoice ${cancelTarget?.invoice_number || ''}?`}
        confirmLabel="Batalkan Invoice"
        loading={cancelMutation.isPending}
      />

      {quickPayModal}
      {deleteInvoiceModal}
    </div>
  );
}
