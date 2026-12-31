import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, Plus, Trash2, Wallet } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { exportRowsToCsv, formatRupiah, formatTanggalIndo } from '../../lib/billingFormat';
import { Button, Input, Modal, Panel, Select, useToast } from '../ui';

interface SettlementRecapRow {
  scope_type: 'branch' | 'reseller';
  branch_id: number | null;
  scope_label: string;
  customer_count: number;
  tx_count: number;
  gross_amount: number;
  share_amount: number;
  net_hq_amount: number;
  pending_count: number;
  pending_net_amount: number;
  deposited_amount: number;
  remaining_to_deposit: number;
}

interface SettlementHistoryRow {
  id: number;
  settlement_code: string;
  scope_type: 'branch' | 'reseller';
  scope_label: string;
  billing_period: string;
  deposited_amount: number;
  payment_method: string;
  notes: string;
  settled_at: string;
  created_by: string;
}

interface SettlementResponse {
  period: string;
  totals: {
    gross: number;
    share: number;
    netHq: number;
    deposited: number;
    remaining: number;
    pendingNet: number;
  };
  recaps: SettlementRecapRow[];
  history: SettlementHistoryRow[];
}

export function ResellerSettlementPanel() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [modalTarget, setModalTarget] = useState<SettlementRecapRow | null>(null);
  const [depositAmount, setDepositAmount] = useState('');
  const [method, setMethod] = useState('bank_transfer');
  const [settledAt, setSettledAt] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['billing-reseller-settlements', period],
    queryFn: () =>
      apiFetch<SettlementResponse>(`/api/billing/reseller-settlements?period=${encodeURIComponent(period)}`),
  });

  const recordMutation = useMutation({
    mutationFn: () => {
      if (!modalTarget) throw new Error('Pilih target setoran');
      return apiFetch('/api/billing/reseller-settlements', {
        method: 'POST',
        body: JSON.stringify({
          scope_type: modalTarget.scope_type,
          branch_id: modalTarget.branch_id,
          scope_label: modalTarget.scope_label,
          billing_period: period,
          gross_amount: modalTarget.gross_amount,
          share_amount: modalTarget.share_amount,
          net_hq_amount: modalTarget.net_hq_amount,
          deposited_amount: Math.round(Number(depositAmount || 0)),
          payment_method: method,
          settled_at: settledAt,
          notes,
        }),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['billing-reseller-settlements'] });
      setModalTarget(null);
      setNotes('');
      toast({ title: 'Setoran reseller/cabang berhasil dicatat', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Gagal mencatat setoran',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/billing/reseller-settlements/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['billing-reseller-settlements'] });
      toast({ title: 'Catatan setoran dihapus', variant: 'success' });
    },
  });

  const totals = data?.totals || { gross: 0, share: 0, netHq: 0, deposited: 0, remaining: 0, pendingNet: 0 };
  const recaps = data?.recaps || [];
  const history = data?.history || [];

  const handleExport = () => {
    exportRowsToCsv(
      `rekap-setoran-reseller-${period}.csv`,
      recaps.map((r) => ({
        Periode: period,
        Kelompok: r.scope_label,
        Pelanggan: r.customer_count,
        Transaksi: r.tx_count,
        Bruto: r.gross_amount,
        Bagian_Reseller: r.share_amount,
        Wajib_Setor_Pusat: r.net_hq_amount,
        Sudah_Disetor: r.deposited_amount,
        Selisih_Belum_Setor: r.remaining_to_deposit,
      }))
    );
  };

  return (
    <div className="space-y-4">
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Wallet className="h-4 w-4 text-[#9333EA]" />
              Rekap &amp; Setoran Reseller / Cabang
            </h3>
            <p className="text-[11px] text-[#766B83] dark:text-slate-400">
              Pantau total hak reseller/cabang, kewajiban setor ke pusat, dan selisih yang belum disetorkan per bulan.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Input
              type="month"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="w-40"
            />
            <Button size="sm" variant="secondary" onClick={handleExport} disabled={recaps.length === 0}>
              <Download className="h-3.5 w-3.5" />
              CSV
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3">
            <div className="text-[11px] text-[#766B83] dark:text-slate-400">Bruto Terverifikasi</div>
            <div className="text-sm font-bold font-mono mt-0.5">{formatRupiah(totals.gross)}</div>
          </div>
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3">
            <div className="text-[11px] text-amber-600 dark:text-amber-400">Bagian Reseller / Fee</div>
            <div className="text-sm font-bold font-mono text-amber-700 dark:text-amber-300 mt-0.5">{formatRupiah(totals.share)}</div>
          </div>
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3">
            <div className="text-[11px] text-[#766B83] dark:text-slate-400">Wajib Setor Pusat</div>
            <div className="text-sm font-bold font-mono mt-0.5">{formatRupiah(totals.netHq)}</div>
          </div>
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3">
            <div className="text-[11px] text-emerald-600 dark:text-emerald-400">Sudah Disetor</div>
            <div className="text-sm font-bold font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">{formatRupiah(totals.deposited)}</div>
          </div>
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3">
            <div className="text-[11px] text-rose-600 dark:text-rose-400">Selisih Belum Setor</div>
            <div className="text-sm font-bold font-mono text-rose-700 dark:text-rose-400 mt-0.5">{formatRupiah(totals.remaining)}</div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                <th className="py-2.5 text-left font-semibold">Cabang / Kelompok Reseller</th>
                <th className="py-2.5 text-right font-semibold">Trx</th>
                <th className="py-2.5 text-right font-semibold">Bruto</th>
                <th className="py-2.5 text-right font-semibold">Hak Reseller</th>
                <th className="py-2.5 text-right font-semibold">Wajib Setor</th>
                <th className="py-2.5 text-right font-semibold">Disetor</th>
                <th className="py-2.5 text-right font-semibold">Selisih</th>
                <th className="py-2.5 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-[#766B83]">Memuat rekap setoran...</td>
                </tr>
              ) : recaps.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-[#766B83]">
                    Belum ada cabang atau pelanggan reseller pada periode {period}.
                  </td>
                </tr>
              ) : (
                recaps.map((r) => (
                  <tr key={`${r.scope_type}-${r.branch_id ?? 'all'}`}>
                    <td className="py-2.5 font-semibold">
                      {r.scope_label}
                      <div className="text-[11px] font-normal text-[#766B83] dark:text-slate-400">
                        {r.customer_count} pelanggan{r.pending_count > 0 ? ` · ${r.pending_count} pending (${formatRupiah(r.pending_net_amount)})` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 text-right font-mono">{r.tx_count}</td>
                    <td className="py-2.5 text-right font-mono">{formatRupiah(r.gross_amount)}</td>
                    <td className="py-2.5 text-right font-mono text-amber-600 dark:text-amber-400">{formatRupiah(r.share_amount)}</td>
                    <td className="py-2.5 text-right font-mono font-semibold">{formatRupiah(r.net_hq_amount)}</td>
                    <td className="py-2.5 text-right font-mono text-emerald-600 dark:text-emerald-400">{formatRupiah(r.deposited_amount)}</td>
                    <td className="py-2.5 text-right font-mono font-bold text-rose-600 dark:text-rose-400">
                      {r.remaining_to_deposit > 0 ? (
                        formatRupiah(r.remaining_to_deposit)
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Lunas
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setModalTarget(r);
                          setDepositAmount(String(r.remaining_to_deposit > 0 ? r.remaining_to_deposit : r.net_hq_amount));
                          setSettledAt(new Date().toISOString().slice(0, 10));
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Setor
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {history.length > 0 && (
          <div className="pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240] space-y-2">
            <div className="text-xs font-semibold">Riwayat Setoran Tercatat ({period})</div>
            <div className="space-y-1.5 text-xs">
              {history.map((h) => (
                <div
                  key={h.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] px-3 py-2"
                >
                  <div>
                    <span className="font-mono font-semibold">{h.settlement_code}</span> · {h.scope_label} ·{' '}
                    <span className="uppercase font-mono">{h.payment_method}</span> · {formatTanggalIndo(h.settled_at)}
                    {h.notes ? <div className="text-[11px] text-[#766B83] dark:text-slate-400">{h.notes}</div> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {formatRupiah(h.deposited_amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => deleteMutation.mutate(h.id)}
                      className="p-1 text-rose-500 hover:bg-rose-500/10 rounded-lg cursor-pointer"
                      title="Hapus catatan setoran"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Panel>

      <Modal
        open={Boolean(modalTarget)}
        onClose={() => setModalTarget(null)}
        title="Catat Setoran Reseller / Cabang"
        subtitle={modalTarget ? `${modalTarget.scope_label} · Periode ${period}` : ''}
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block mb-1 font-semibold">Nominal Disetor ke Pusat (IDR) *</label>
            <Input
              type="number"
              min={1}
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold">Metode Setoran</label>
              <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="bank_transfer">Transfer Bank</option>
                <option value="seabank">SeaBank</option>
                <option value="dana">DANA</option>
                <option value="qris">QRIS</option>
                <option value="cash">Tunai (Cash)</option>
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-semibold">Tanggal Setoran</label>
              <Input type="date" value={settledAt} onChange={(e) => setSettledAt(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="block mb-1 font-semibold">Catatan</label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Misal: Transfer SeaBank tgl 31, bukti di grup"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setModalTarget(null)}>Batal</Button>
            <Button
              size="sm"
              disabled={recordMutation.isPending || Number(depositAmount) <= 0}
              onClick={() => recordMutation.mutate()}
            >
              {recordMutation.isPending ? 'Menyimpan...' : 'Simpan Setoran'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
