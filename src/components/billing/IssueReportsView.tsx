import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  MessageSquareText,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Wrench,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatDateTime } from '../../lib/utils';
import { getIssueCategoryLabel } from '../portal/PortalIssueReportPage';
import { Button, ConfirmDialog, Input, LoadingSkeleton, Modal, Panel, Select, useToast } from '../ui';

interface AdminIssueReport {
  id: number;
  ticket_number: string;
  customer_id: number;
  customer_code: string;
  full_name: string;
  area: string;
  whatsapp_number: string;
  address: string;
  current_connection_status: string;
  pppoe_username: string | null;
  category: string;
  description: string;
  contact_phone: string;
  status: 'open' | 'in_progress' | 'resolved';
  admin_reply: string;
  resolved_by: string;
  resolved_at: string | null;
  connection_status_snapshot: string;
  ont_status_snapshot: string;
  rx_power_snapshot: string;
  ip_snapshot: string;
  telegram_sent: number;
  telegram_error: string;
  wa_notify_status?: string;
  wa_notify_message?: string;
  created_at: string;
  updated_at: string;
}

interface IssueReportsResponse {
  reports: AdminIssueReport[];
  summary: {
    total: number;
    open: number;
    in_progress: number;
    resolved: number;
  };
}

function StatusBadge({ status }: { status: AdminIssueReport['status'] }) {
  if (status === 'resolved') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3" /> Selesai
      </span>
    );
  }
  if (status === 'in_progress') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-500/15 text-sky-700 dark:text-sky-300">
        <Wrench className="h-3 w-3" /> Diproses
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">
      <Clock className="h-3 w-3" /> Menunggu
    </span>
  );
}

export function IssueReportsView() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'in_progress' | 'resolved'>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<AdminIssueReport | null>(null);
  const [editStatus, setEditStatus] = useState<AdminIssueReport['status']>('open');
  const [editReply, setEditReply] = useState('');
  const [notifyWhatsapp, setNotifyWhatsapp] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<AdminIssueReport | null>(null);

  const queryParams = new URLSearchParams();
  if (statusFilter !== 'all') queryParams.set('status', statusFilter);
  if (search.trim()) queryParams.set('search', search.trim());

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['billing-issue-reports', statusFilter, search.trim()],
    queryFn: () => apiFetch<IssueReportsResponse>(`/api/billing/issue-reports?${queryParams.toString()}`),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: {
      id: number;
      status: AdminIssueReport['status'];
      admin_reply: string;
      notify_whatsapp: boolean;
    }) =>
      apiFetch<{
        ok: boolean;
        whatsapp?: { queued: boolean; messageId?: number; skippedReason?: string } | null;
      }>(`/api/billing/issue-reports/${payload.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          status: payload.status,
          admin_reply: payload.admin_reply,
          notify_whatsapp: payload.notify_whatsapp,
        }),
      }),
    onSuccess: (res) => {
      setSelected(null);
      void queryClient.invalidateQueries({ queryKey: ['billing-issue-reports'] });
      const waDesc = res.whatsapp
        ? res.whatsapp.queued
          ? 'Notifikasi WhatsApp otomatis masuk antrean pengiriman.'
          : res.whatsapp.skippedReason
            ? `WhatsApp dilewati: ${res.whatsapp.skippedReason}`
            : undefined
        : undefined;
      toast({
        title: 'Laporan gangguan diperbarui',
        description: waDesc,
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: 'Gagal memperbarui laporan',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiFetch<{ ok: boolean }>(`/api/billing/issue-reports/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['billing-issue-reports'] });
      toast({ title: 'Laporan gangguan dihapus', variant: 'info' });
    },
    onError: (err) => {
      setDeleteTarget(null);
      toast({
        title: 'Gagal menghapus laporan',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const openDetail = (r: AdminIssueReport) => {
    setSelected(r);
    setEditStatus(r.status);
    setEditReply(r.admin_reply || '');
    setNotifyWhatsapp(true);
  };

  const summary = data?.summary || { total: 0, open: 0, in_progress: 0, resolved: 0 };
  const reports = data?.reports || [];

  const filterTabs: Array<{ key: typeof statusFilter; label: string; count: number }> = [
    { key: 'all', label: 'Semua', count: summary.total },
    { key: 'open', label: 'Menunggu', count: summary.open },
    { key: 'in_progress', label: 'Diproses', count: summary.in_progress },
    { key: 'resolved', label: 'Selesai', count: summary.resolved },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <AlertCircle className="h-5 w-5 text-rose-500" />
            <span>Laporan Gangguan Pelanggan</span>
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
            Tiket gangguan dari Portal Pelanggan (/portal) lengkap dengan snapshot teknis &amp; status notifikasi Telegram.
          </p>
        </div>

        <Button variant="secondary" size="sm" onClick={() => void refetch()} disabled={isFetching}>
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
          Segarkan
        </Button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {filterTabs.map((tab) => {
          const active = statusFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`rounded-2xl border p-4 text-left transition-colors cursor-pointer ${
                active
                  ? 'border-[#9333EA] bg-[#F3E8FF]/45 dark:bg-[#9333EA]/15'
                  : 'border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] hover:bg-[#FAF7FD] dark:hover:bg-[#201733]'
              }`}
            >
              <div className="text-xs text-[#766B83] dark:text-[#9D8FB5]">{tab.label}</div>
              <div className="text-2xl font-bold font-mono tabular-nums mt-1">{tab.count}</div>
            </button>
          );
        })}
      </div>

      <Panel className="overflow-hidden">
        <div className="p-4 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="h-3.5 w-3.5 text-[#766B83] absolute left-3 top-2.5" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari tiket, nama pelanggan, area, atau keluhan..."
              className="pl-8 text-xs"
            />
          </div>
          <div className="text-xs text-[#766B83] dark:text-[#9D8FB5] font-mono">
            Menampilkan {reports.length} laporan
          </div>
        </div>

        {isLoading ? (
          <div className="p-6">
            <LoadingSkeleton rows={5} />
          </div>
        ) : reports.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Tidak ada laporan gangguan pada filter ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5]">
                  <th className="py-2.5 px-4 text-left font-semibold">Tiket &amp; Waktu</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Pelanggan</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Kategori &amp; Keluhan</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Snapshot Teknis</th>
                  <th className="py-2.5 px-3 text-center font-semibold">Telegram</th>
                  <th className="py-2.5 px-3 text-center font-semibold">Status</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                {reports.map((r) => (
                  <tr key={r.id} className="hover:bg-[#FAF7FD] dark:hover:bg-[#201733] align-top">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono font-bold text-[#241B32] dark:text-[#F4EFFA]">
                        {r.ticket_number}
                      </div>
                      <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] font-mono">
                        {formatDateTime(r.created_at)}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA]">{r.full_name}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] font-mono">
                        {r.customer_code} · {r.area || '-'}
                      </div>
                      {r.contact_phone && (
                        <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                          WA: {r.contact_phone}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 max-w-xs">
                      <div className="font-semibold text-[#7E22CE] dark:text-[#C084FC] mb-0.5">
                        {getIssueCategoryLabel(r.category)}
                      </div>
                      <div className="text-[#241B32] dark:text-[#E5DCF2] line-clamp-2">{r.description}</div>
                      {r.admin_reply && (
                        <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-1 flex items-center gap-1">
                          <MessageSquareText className="h-3 w-3 shrink-0" />
                          <span className="truncate">Balasan: {r.admin_reply}</span>
                        </div>
                      )}
                      {r.wa_notify_status === 'queued' && (
                        <div className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-0.5 font-medium">
                          WA update terkirim ke antrean
                        </div>
                      )}
                      {r.wa_notify_status === 'skipped' && r.wa_notify_message && (
                        <div className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5 truncate" title={r.wa_notify_message}>
                          WA dilewati: {r.wa_notify_message}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-[#5D526B] dark:text-[#B5A8C9] whitespace-nowrap">
                      <div>Koneksi: <strong>{r.connection_status_snapshot || '-'}</strong></div>
                      <div>ONT: <strong>{r.ont_status_snapshot || '-'}</strong></div>
                      {r.rx_power_snapshot && <div>RX: {r.rx_power_snapshot}</div>}
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      {r.telegram_sent ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                          <Send className="h-3 w-3" /> Terkirim
                        </span>
                      ) : (
                        <span
                          className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]"
                          title={r.telegram_error || 'Tidak terkirim / nonaktif'}
                        >
                          Tidak terkirim
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button size="sm" variant="secondary" onClick={() => openDetail(r)}>
                          Tindak
                        </Button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(r)}
                          className="p-1.5 rounded-lg text-[#766B83] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                          title="Hapus laporan"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Modal Tindak Lanjut */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `Tindak Lanjut ${selected.ticket_number}` : ''}
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] p-3.5 space-y-1.5">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-bold text-sm">{selected.full_name} ({selected.customer_code})</span>
                <span className="font-mono text-[#766B83]">{selected.area || '-'}</span>
              </div>
              {selected.address && <div className="text-[#766B83] dark:text-[#9D8FB5]">{selected.address}</div>}
              <div className="pt-1.5 border-t border-[#E9E2F0] dark:border-[#2B223D]">
                <span className="font-semibold text-[#7E22CE] dark:text-[#C084FC]">
                  {getIssueCategoryLabel(selected.category)}
                </span>
                <p className="mt-1 whitespace-pre-line">{selected.description}</p>
              </div>
              <div className="pt-1.5 border-t border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[#5D526B] dark:text-[#B5A8C9]">
                <span>Koneksi saat lapor: <strong>{selected.connection_status_snapshot || '-'}</strong></span>
                <span>ONT: <strong>{selected.ont_status_snapshot || '-'}</strong></span>
                {selected.rx_power_snapshot && <span>RX: <strong>{selected.rx_power_snapshot}</strong></span>}
                {selected.ip_snapshot && <span>IP: <strong>{selected.ip_snapshot}</strong></span>}
                {selected.pppoe_username && <span>PPPoE: <strong>{selected.pppoe_username}</strong></span>}
              </div>
              {selected.telegram_error && !selected.telegram_sent && (
                <div className="text-[11px] text-amber-600 dark:text-amber-400">
                  Catatan Telegram: {selected.telegram_error}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 font-medium">Status Penanganan</label>
                <Select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as AdminIssueReport['status'])}
                  className="text-xs"
                >
                  <option value="open">Menunggu</option>
                  <option value="in_progress">Diproses</option>
                  <option value="resolved">Selesai</option>
                </Select>
              </div>
              <div>
                <label className="block mb-1 font-medium">Kontak Pelanggan</label>
                <div className="flex items-center gap-2 pt-1.5 font-mono">
                  <span>{selected.contact_phone || selected.whatsapp_number || '-'}</span>
                  {(selected.contact_phone || selected.whatsapp_number) && (
                    <a
                      href={`https://wa.me/${(selected.contact_phone || selected.whatsapp_number).replace(/[^0-9]/g, '').replace(/^0/, '62')}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#9333EA] hover:underline font-sans font-semibold"
                    >
                      Chat WA
                    </a>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="block mb-1 font-medium">Balasan / Catatan Teknisi (Tampil di Portal Pelanggan)</label>
              <textarea
                value={editReply}
                onChange={(e) => setEditReply(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Contoh: Kabel dropcore telah diperbaiki dan sinyal kembali normal (-19.4 dBm)."
                className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] px-3 py-2 text-xs text-[#241B32] dark:text-[#F4EFFA] placeholder:text-[#766B83]/70 dark:placeholder:text-[#8E81A4] focus:border-[#9333EA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/20"
              />
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] cursor-pointer">
              <input
                type="checkbox"
                checked={notifyWhatsapp}
                onChange={(e) => setNotifyWhatsapp(e.target.checked)}
                className="mt-0.5 rounded border-[#E9E2F0] text-[#9333EA] focus:ring-[#9333EA]"
              />
              <div className="text-[11px] leading-snug">
                <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                  Kirim notifikasi WhatsApp otomatis ke pelanggan
                </div>
                <div className="text-[#766B83] dark:text-[#9D8FB5]">
                  Terkirim otomatis via WhatsApp Gateway saat status diubah ke <strong>Diproses / Selesai</strong> atau ada balasan baru.
                </div>
              </div>
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="secondary" size="sm" onClick={() => setSelected(null)}>
                Batal
              </Button>
              <Button
                size="sm"
                disabled={updateMutation.isPending}
                onClick={() =>
                  updateMutation.mutate({
                    id: selected.id,
                    status: editStatus,
                    admin_reply: editReply,
                    notify_whatsapp: notifyWhatsapp,
                  })
                }
              >
                {updateMutation.isPending ? 'Menyimpan...' : 'Simpan Perubahan'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
        title="Hapus Laporan Gangguan?"
        description={
          deleteTarget
            ? `Tiket ${deleteTarget.ticket_number} milik ${deleteTarget.full_name} akan dihapus permanen.`
            : ''
        }
        confirmLabel="Ya, Hapus"
        variant="danger"
        loading={deleteMutation.isPending}
      />
    </div>
  );
}
