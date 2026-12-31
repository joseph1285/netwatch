import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, RotateCcw, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatRupiah, formatTanggalIndo, getLocalDate } from '../../lib/billingFormat';
import { Button, Input, Modal, Panel, useToast } from '../ui';

interface IsolirQueueRow {
  customer_id: number;
  customer_code: string;
  full_name: string;
  whatsapp_number: string;
  area: string;
  service_type: string;
  pppoe_username: string;
  package_name: string;
  router_name: string;
  earliest_due_date: string;
  invoice_count: number;
  total_remaining: number;
  days_overdue: number;
  isolir_postponed_until: string;
  isolir_postponed_reason: string;
  postponed_active: boolean;
  will_isolate_today: boolean;
  queue_state: 'ready' | 'postponed' | 'upcoming';
}

interface IsolirQueueResponse {
  graceDays: number;
  cutoffDate: string;
  isolirHour: string;
  autoIsolirEnabled: boolean;
  summary: { total: number; ready: number; postponed: number; upcoming: number };
  items: IsolirQueueRow[];
}

export function IsolirQueuePanel() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [tab, setTab] = useState<'all' | 'ready' | 'postponed' | 'upcoming'>('all');
  const [modalRow, setModalRow] = useState<IsolirQueueRow | null>(null);
  const [untilDate, setUntilDate] = useState('');
  const [reason, setReason] = useState('Janji bayar');

  const { data, isLoading } = useQuery({
    queryKey: ['billing-isolir-queue'],
    queryFn: () => apiFetch<IsolirQueueResponse>('/api/billing/isolir/queue'),
  });

  const postponeMutation = useMutation({
    mutationFn: (payload: { customerId: number; days?: number; until_date?: string; reason?: string; clear?: boolean }) =>
      apiFetch(`/api/billing/isolir/queue/${payload.customerId}/postpone`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (_res, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['billing-isolir-queue'] });
      setModalRow(null);
      toast({
        title: vars.clear ? 'Tunda isolir dibatalkan' : 'Isolir pelanggan berhasil ditunda',
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: 'Gagal memproses tunda isolir',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    },
  });

  const items = (data?.items || []).filter((i) => tab === 'all' || i.queue_state === tab);
  const sum = data?.summary || { total: 0, ready: 0, postponed: 0, upcoming: 0 };

  return (
    <Panel className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-500" />
            Antrean Isolir Terjadwal &amp; Janji Bayar
          </h3>
          <p className="text-[11px] text-[#766B83] dark:text-slate-400">
            Jadwal auto-isolir: {data?.autoIsolirEnabled ? `Aktif (jam ${data.isolirHour})` : 'Nonaktif'} · Masa tenggang:{' '}
            {data?.graceDays ?? 0} hari · Anda bisa menunda isolir per pelanggan tanpa mematikan jadwal otomatis.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {[
            { id: 'all', label: `Semua (${sum.total})` },
            { id: 'ready', label: `Siap Isolir (${sum.ready})` },
            { id: 'postponed', label: `Ditunda (${sum.postponed})` },
            { id: 'upcoming', label: `Akan Jatuh Tempo (${sum.upcoming})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-2.5 py-1 rounded-lg border font-semibold cursor-pointer ${
                tab === t.id
                  ? 'border-[#9333EA] bg-[#FAF5FF] dark:bg-[#231938] text-[#7E22CE] dark:text-[#D8B4FE]'
                  : 'border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
              <th className="py-2.5 text-left font-semibold">Pelanggan</th>
              <th className="py-2.5 text-left font-semibold">Jatuh Tempo</th>
              <th className="py-2.5 text-right font-semibold">Tunggakan</th>
              <th className="py-2.5 text-left font-semibold">Status Antrean</th>
              <th className="py-2.5 text-right font-semibold">Aksi Cepat</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
            {isLoading ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-[#766B83]">Memuat antrean isolir...</td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-[#766B83]">
                  Tidak ada pelanggan dalam kategori ini.
                </td>
              </tr>
            ) : (
              items.map((r) => (
                <tr key={r.customer_id}>
                  <td className="py-2.5">
                    <div className="font-semibold">{r.full_name}</div>
                    <div className="text-[11px] font-mono text-[#766B83] dark:text-slate-400">
                      {r.customer_code} · {r.pppoe_username || r.package_name}
                    </div>
                  </td>
                  <td className="py-2.5 font-mono">
                    {formatTanggalIndo(r.earliest_due_date)}
                    <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                      {r.days_overdue > 0 ? `Terlambat ${r.days_overdue} hari` : r.days_overdue === 0 ? 'Hari ini' : `${Math.abs(r.days_overdue)} hari lagi`}
                    </div>
                  </td>
                  <td className="py-2.5 text-right font-mono font-semibold text-rose-600 dark:text-rose-400">
                    {formatRupiah(r.total_remaining)}
                    <div className="text-[11px] font-normal text-[#766B83]">{r.invoice_count} invoice</div>
                  </td>
                  <td className="py-2.5">
                    {r.queue_state === 'postponed' ? (
                      <div>
                        <span className="inline-flex rounded-md bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 px-2 py-0.5 text-[11px] font-semibold">
                          Ditunda s/d {formatTanggalIndo(r.isolir_postponed_until)}
                        </span>
                        {r.isolir_postponed_reason && (
                          <div className="text-[11px] text-[#766B83] mt-0.5">{r.isolir_postponed_reason}</div>
                        )}
                      </div>
                    ) : r.queue_state === 'ready' ? (
                      <span className="inline-flex rounded-md bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 px-2 py-0.5 text-[11px] font-semibold">
                        Siap Isolir
                      </span>
                    ) : (
                      <span className="inline-flex rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 px-2 py-0.5 text-[11px] font-semibold">
                        Akan Jatuh Tempo
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={postponeMutation.isPending}
                        onClick={() => postponeMutation.mutate({ customerId: r.customer_id, days: 2, reason: 'Janji bayar +2 hari' })}
                      >
                        +2 Hari
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setModalRow(r);
                          setUntilDate(
                            r.postponed_active
                              ? r.isolir_postponed_until
                              : getLocalDate(new Date(Date.now() + 3 * 86_400_000))
                          );
                          setReason(r.isolir_postponed_reason || 'Janji bayar');
                        }}
                      >
                        <CalendarClock className="h-3.5 w-3.5" />
                        Atur
                      </Button>
                      {r.postponed_active && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => postponeMutation.mutate({ customerId: r.customer_id, clear: true })}
                          title="Batalkan tunda isolir"
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-rose-500" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={Boolean(modalRow)}
        onClose={() => setModalRow(null)}
        title="Tunda Isolir (Janji Bayar)"
        subtitle={modalRow ? `${modalRow.full_name} (${modalRow.customer_code})` : ''}
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block mb-1 font-semibold">Tunda Isolir Sampai Tanggal *</label>
            <Input type="date" value={untilDate} onChange={(e) => setUntilDate(e.target.value)} />
          </div>
          <div>
            <label className="block mb-1 font-semibold">Alasan / Catatan</label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Misal: Janji bayar hari Jumat via DANA"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setModalRow(null)}>Batal</Button>
            <Button
              size="sm"
              disabled={!untilDate || postponeMutation.isPending}
              onClick={() =>
                modalRow &&
                postponeMutation.mutate({
                  customerId: modalRow.customer_id,
                  until_date: untilDate,
                  reason,
                })
              }
            >
              Simpan Tunda Isolir
            </Button>
          </div>
        </div>
      </Modal>
    </Panel>
  );
}
