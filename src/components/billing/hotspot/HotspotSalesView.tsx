import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Printer, ShoppingCart } from 'lucide-react';
import { apiFetch } from '../../../lib/api';
import {
  Button,
  EmptyState,
  Input,
  Pagination,
  Panel,
  Select,
  useToast,
} from '../../ui';
import {
  formatDateTimeId,
  formatRp,
  useHasPermission,
  useHotspotRouters,
  VoucherPrintSheetModal,
  type HotspotProfileItem,
  type HotspotVoucherItem,
} from './HotspotShared';

interface CashAccount {
  id: number;
  name: string;
  account_type: string;
  is_default: number;
}

interface SaleItem {
  id: number;
  sale_number: string;
  router_id: number;
  router_name: string;
  profile_name: string;
  quantity: number;
  unit_price: number;
  discount_amount: number;
  total_amount: number;
  paid_amount: number;
  change_amount: number;
  payment_method: string;
  cash_account_name: string | null;
  customer_name: string;
  sold_by: string;
  sold_at: string;
}

interface SalesPageResponse {
  items: SaleItem[];
  total: number;
  totalRevenue: number;
  page: number;
  pageSize: number;
}

export function HotspotSalesView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const canSell = useHasPermission('hotspot:sell');
  const { data: routers = [] } = useHotspotRouters();

  const [routerId, setRouterId] = useState<number>(0);
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!routerId && routers.length > 0) {
      const def = routers.find((r) => r.is_default) || routers[0];
      setRouterId(def.id);
    }
  }, [routers, routerId]);

  const { data: profiles = [] } = useQuery({
    queryKey: ['billing', 'hotspot', 'profiles', routerId],
    queryFn: () => apiFetch<HotspotProfileItem[]>(`/api/billing/hotspot/profiles?routerId=${routerId}`),
    enabled: Boolean(routerId),
  });

  const { data: cashAccounts = [] } = useQuery({
    queryKey: ['billing', 'cash-accounts'],
    queryFn: () => apiFetch<CashAccount[]>('/api/billing/cash-accounts'),
  });

  const { data: salesData } = useQuery({
    queryKey: ['billing', 'hotspot', 'sales', routerId, page],
    queryFn: () =>
      apiFetch<SalesPageResponse>(`/api/billing/hotspot/sales?routerId=${routerId}&page=${page}&pageSize=20`),
    enabled: Boolean(routerId),
  });

  const [form, setForm] = useState({
    profile_name: '',
    quantity: 1,
    unit_price: 0,
    discount_amount: 0,
    paid_amount: 0,
    payment_method: 'cash',
    cash_account_id: 0,
    sell_mode: 'auto_or_existing' as 'auto_or_existing' | 'existing' | 'auto_generate',
    customer_name: '',
    customer_phone: '',
    notes: '',
  });

  useEffect(() => {
    if (profiles.length > 0 && !profiles.some((p) => p.name === form.profile_name)) {
      const first = profiles.find((p) => Number(p.selling_price) > 0) || profiles[0];
      const price = Number(first.selling_price || 0);
      setForm((prev) => ({
        ...prev,
        profile_name: first.name,
        unit_price: price,
        paid_amount: price * prev.quantity,
      }));
    }
  }, [profiles, form.profile_name]);

  useEffect(() => {
    if (cashAccounts.length > 0 && !form.cash_account_id) {
      const def = cashAccounts.find((c) => c.is_default) || cashAccounts.find((c) => c.account_type === 'cash') || cashAccounts[0];
      setForm((prev) => ({ ...prev, cash_account_id: def.id }));
    }
  }, [cashAccounts, form.cash_account_id]);

  const totalAmount = Math.max(0, form.quantity * form.unit_price - form.discount_amount);
  const changeAmount = Math.max(0, form.paid_amount - totalAmount);
  const selectedProfile = profiles.find((p) => p.name === form.profile_name);

  const [receipt, setReceipt] = useState<{ sale: SaleItem; vouchers: HotspotVoucherItem[] } | null>(null);
  const [printVouchers, setPrintVouchers] = useState<HotspotVoucherItem[] | null>(null);

  const sellMut = useMutation({
    mutationFn: () =>
      apiFetch<{ sale: SaleItem; vouchers: HotspotVoucherItem[] }>('/api/billing/hotspot/sales', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          router_id: routerId,
          cash_account_id: form.cash_account_id || undefined,
        }),
      }),
    onSuccess: (res) => {
      setReceipt(res);
      toast({
        tone: 'success',
        title: 'Penjualan Berhasil',
        message: `Nota ${res.sale.sale_number} (${res.vouchers.length} voucher) berhasil diproses.`,
      });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
      void qc.invalidateQueries({ queryKey: ['billing', 'cash-accounts'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Transaksi Gagal', message: (err as Error).message }),
  });

  const openReprint = async (saleId: number) => {
    try {
      const rows = await apiFetch<HotspotVoucherItem[]>(`/api/billing/hotspot/sales/${saleId}/vouchers`);
      if (rows.length === 0) {
        toast({ tone: 'info', title: 'Data Voucher Kosong', message: 'Voucher pada transaksi ini sudah dihapus.' });
        return;
      }
      setPrintVouchers(rows);
    } catch (err) {
      toast({ tone: 'error', title: 'Gagal Memuat Voucher', message: (err as Error).message });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Penjualan Voucher Hotspot (POS)
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Kasir penjualan voucher terintegrasi akun kas GST Billing (terpisah dari tagihan langganan bulanan)
          </p>
        </div>

        <Select value={routerId || ''} onChange={(e) => setRouterId(Number(e.target.value))} className="w-52 text-xs py-1.5">
          {routers.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({r.host})
            </option>
          ))}
        </Select>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* POS Form */}
        <Panel className="xl:col-span-7 p-5 space-y-4 text-xs">
          <h3 className="text-sm font-semibold">Input Transaksi Penjualan Voucher</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Profil Voucher *</label>
              <Select
                value={form.profile_name}
                onChange={(e) => {
                  const p = profiles.find((x) => x.name === e.target.value);
                  const up = Number(p?.selling_price || 0);
                  setForm({
                    ...form,
                    profile_name: e.target.value,
                    unit_price: up,
                    paid_amount: Math.max(0, up * form.quantity - form.discount_amount),
                  });
                }}
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name} · {formatRp(p.selling_price)} (Stok: {p.available_vouchers ?? 0})
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Sumber Stok Voucher</label>
              <Select
                value={form.sell_mode}
                onChange={(e) => setForm({ ...form, sell_mode: e.target.value as typeof form.sell_mode })}
              >
                <option value="auto_or_existing">Pakai Stok Tersedia, Buat Otomatis jika Kurang</option>
                <option value="existing">Hanya Gunakan Stok Tersedia</option>
                <option value="auto_generate">Generate Voucher Baru Langsung</option>
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Jumlah Voucher</label>
              <Input
                type="number"
                min={1}
                max={200}
                value={form.quantity}
                onChange={(e) => {
                  const qty = Math.min(200, Math.max(1, Number(e.target.value || 1)));
                  setForm({
                    ...form,
                    quantity: qty,
                    paid_amount: Math.max(0, form.unit_price * qty - form.discount_amount),
                  });
                }}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Harga Satuan (Rp)</label>
              <Input
                type="number"
                min={0}
                value={form.unit_price}
                onChange={(e) => {
                  const up = Math.max(0, Number(e.target.value || 0));
                  setForm({
                    ...form,
                    unit_price: up,
                    paid_amount: Math.max(0, up * form.quantity - form.discount_amount),
                  });
                }}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Diskon (Rp)</label>
              <Input
                type="number"
                min={0}
                value={form.discount_amount}
                onChange={(e) => {
                  const disc = Math.max(0, Number(e.target.value || 0));
                  setForm({
                    ...form,
                    discount_amount: disc,
                    paid_amount: Math.max(0, form.unit_price * form.quantity - disc),
                  });
                }}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Jumlah Uang Dibayar (Rp)</label>
              <Input
                type="number"
                min={0}
                value={form.paid_amount}
                onChange={(e) => setForm({ ...form, paid_amount: Math.max(0, Number(e.target.value || 0)) })}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Metode Pembayaran</label>
              <Select
                value={form.payment_method}
                onChange={(e) => setForm({ ...form, payment_method: e.target.value })}
              >
                <option value="cash">Tunai (Cash)</option>
                <option value="qris">QRIS</option>
                <option value="bank_transfer">Transfer Bank</option>
                <option value="va">Virtual Account</option>
                <option value="dana">DANA</option>
                <option value="seabank">SeaBank</option>
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Akun Kas Tujuan</label>
              <Select
                value={form.cash_account_id || ''}
                onChange={(e) => setForm({ ...form, cash_account_id: Number(e.target.value) })}
              >
                <option value="">Tanpa Update Kas</option>
                {cashAccounts.map((ca) => (
                  <option key={ca.id} value={ca.id}>
                    {ca.name} ({ca.account_type})
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Nama Pembeli / Reseller (Opsional)</label>
              <Input
                value={form.customer_name}
                onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
                placeholder="Umum / Nama Reseller"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">No. WhatsApp Pembeli (Opsional)</label>
              <Input
                value={form.customer_phone}
                onChange={(e) => setForm({ ...form, customer_phone: e.target.value })}
                placeholder="08..."
              />
            </div>
          </div>

          {/* Totals Summary */}
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-[11px] text-[#766B83]">Stok Tersedia ({form.profile_name || '-'})</div>
              <div className="font-mono font-semibold text-sm">{selectedProfile?.available_vouchers ?? 0} voucher</div>
            </div>
            <div>
              <div className="text-[11px] text-[#766B83]">Total Tagihan</div>
              <div className="font-mono font-bold text-lg text-[#9333EA] tabular-nums">{formatRp(totalAmount)}</div>
            </div>
            <div>
              <div className="text-[11px] text-[#766B83]">Kembalian</div>
              <div className="font-mono font-bold text-lg text-[#16A34A] tabular-nums">{formatRp(changeAmount)}</div>
            </div>
          </div>

          <div className="flex justify-end">
            {canSell ? (
              <Button
                variant="primary"
                onClick={() => sellMut.mutate()}
                disabled={!form.profile_name || form.paid_amount < totalAmount || sellMut.isPending}
              >
                <ShoppingCart className="h-4 w-4" />
                {sellMut.isPending ? 'Memproses Penjualan...' : 'Bayar & Siapkan Voucher'}
              </Button>
            ) : (
              <span className="text-[#766B83]">Role Anda tidak memiliki akses penjualan kasir.</span>
            )}
          </div>
        </Panel>

        {/* Right Receipt / Print Card */}
        <Panel className="xl:col-span-5 p-5 space-y-4 text-xs">
          <h3 className="text-sm font-semibold">Struk &amp; Voucher Siap Cetak</h3>
          {!receipt ? (
            <EmptyState
              icon={<ShoppingCart className="h-6 w-6 text-[#9333EA]" />}
              title="Belum ada transaksi aktif"
              description="Selesaikan transaksi di sebelah kiri untuk melihat kode voucher dan mencetak langsung."
            />
          ) : (
            <div className="space-y-3">
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 space-y-1.5">
                <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  Nota {receipt.sale.sale_number} Lunas
                </div>
                <div className="flex justify-between"><span>Profil:</span><strong>{receipt.sale.profile_name} × {receipt.sale.quantity}</strong></div>
                <div className="flex justify-between"><span>Total:</span><strong className="font-mono">{formatRp(receipt.sale.total_amount)}</strong></div>
                <div className="flex justify-between"><span>Bayar / Kembali:</span><strong className="font-mono">{formatRp(receipt.sale.paid_amount)} / {formatRp(receipt.sale.change_amount)}</strong></div>
              </div>

              <div className="max-h-56 overflow-y-auto rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                {receipt.vouchers.map((v) => (
                  <div key={v.id} className="px-3 py-2 flex items-center justify-between font-mono">
                    <div>
                      <div className="font-bold">{v.username}</div>
                      <div className="text-[11px] text-[#766B83]">Pass: {v.no_password ? '-' : v.password}</div>
                    </div>
                    <span className="text-[11px] font-sans text-[#9333EA]">{v.profile_name}</span>
                  </div>
                ))}
              </div>

              <Button variant="primary" className="w-full" onClick={() => setPrintVouchers(receipt.vouchers)}>
                <Printer className="h-4 w-4" />
                Cetak Kartu Voucher Sekarang
              </Button>
            </div>
          )}
        </Panel>
      </div>

      {/* Recent Sales Table */}
      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold">Riwayat Transaksi Penjualan Voucher</h3>
            <p className="text-[11px] text-[#766B83]">
              Total akumulasi router ini: <strong className="font-mono">{formatRp(salesData?.totalRevenue)}</strong>
            </p>
          </div>
        </div>
        {!salesData?.items?.length ? (
          <EmptyState title="Belum ada riwayat penjualan" description="Transaksi kasir voucher akan tercatat di sini." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83]">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">No. Nota</th>
                    <th className="text-left px-4 py-2.5 font-medium">Profil</th>
                    <th className="text-right px-4 py-2.5 font-medium">Qty</th>
                    <th className="text-right px-4 py-2.5 font-medium">Total</th>
                    <th className="text-left px-4 py-2.5 font-medium">Metode / Kas</th>
                    <th className="text-left px-4 py-2.5 font-medium">Kasir</th>
                    <th className="text-left px-4 py-2.5 font-medium">Waktu</th>
                    <th className="text-right px-4 py-2.5 font-medium">Cetak</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                  {salesData.items.map((s) => (
                    <tr key={s.id} className="hover:bg-[#F7F5FA]/60 dark:hover:bg-[#241B38]/40">
                      <td className="px-4 py-2.5 font-mono font-semibold">{s.sale_number}</td>
                      <td className="px-4 py-2.5">{s.profile_name}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{s.quantity}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">{formatRp(s.total_amount)}</td>
                      <td className="px-4 py-2.5">
                        <div>{s.payment_method}</div>
                        <div className="text-[11px] text-[#766B83]">{s.cash_account_name || '-'}</div>
                      </td>
                      <td className="px-4 py-2.5">{s.sold_by}</td>
                      <td className="px-4 py-2.5 text-[11px] text-[#766B83]">{formatDateTimeId(s.sold_at)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <Button variant="ghost" size="sm" onClick={() => void openReprint(s.id)} title="Cetak Ulang Voucher">
                          <Printer className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={salesData.page} pageSize={salesData.pageSize} total={salesData.total} onPageChange={setPage} />
          </>
        )}
      </Panel>

      {printVouchers && (
        <VoucherPrintSheetModal
          open={Boolean(printVouchers)}
          onClose={() => setPrintVouchers(null)}
          vouchers={printVouchers}
          title="Cetak Voucher Penjualan"
        />
      )}
    </div>
  );
}
