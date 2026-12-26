import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  MessageSquareText,
  RefreshCw,
  Send,
  Wrench,
} from 'lucide-react';
import { formatDateTime } from '../../lib/utils';
import { Button, Input, Panel, Select } from '../ui';

export interface CustomerIssueReport {
  id: number;
  ticket_number: string;
  category: string;
  description: string;
  contact_phone: string;
  status: 'open' | 'in_progress' | 'resolved';
  admin_reply: string;
  resolved_at: string | null;
  connection_status_snapshot: string;
  ont_status_snapshot: string;
  rx_power_snapshot: string;
  ip_snapshot: string;
  created_at: string;
  updated_at: string;
}

const CATEGORY_OPTIONS = [
  { value: 'internet_mati', label: 'Internet Mati / Tidak Ada Koneksi' },
  { value: 'internet_lambat', label: 'Internet Lambat / Putus-Putus' },
  { value: 'lampu_los', label: 'Lampu LOS / Merah Menyala di Modem' },
  { value: 'wifi_bermasalah', label: 'WiFi Bermasalah / Tidak Muncul' },
  { value: 'lainnya', label: 'Lainnya' },
];

export function getIssueCategoryLabel(cat: string): string {
  return CATEGORY_OPTIONS.find((o) => o.value === cat)?.label || 'Lainnya';
}

function IssueStatusBadge({ status }: { status: CustomerIssueReport['status'] }) {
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

interface PortalIssueReportPageProps {
  token: string;
  defaultPhone: string;
  connectionStatus: string;
  ontStatus: string | null;
  rxPower: string | null;
  portalFetch: <T>(url: string, opts?: RequestInit, token?: string | null) => Promise<T>;
  onActiveCountChange?: (count: number) => void;
}

export function PortalIssueReportPage({
  token,
  defaultPhone,
  connectionStatus,
  ontStatus,
  rxPower,
  portalFetch,
  onActiveCountChange,
}: PortalIssueReportPageProps) {
  const [issues, setIssues] = useState<CustomerIssueReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');

  const [category, setCategory] = useState('internet_mati');
  const [contactPhone, setContactPhone] = useState(defaultPhone);
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState('');
  const [submitErr, setSubmitErr] = useState('');

  useEffect(() => {
    if (!contactPhone && defaultPhone) {
      setContactPhone(defaultPhone);
    }
  }, [defaultPhone, contactPhone]);

  const loadIssues = useCallback(async () => {
    setLoading(true);
    setLoadErr('');
    try {
      const res = await portalFetch<{ issues: CustomerIssueReport[] }>('/api/portal/me/issues', {}, token);
      const list = res.issues || [];
      setIssues(list);
      const activeCnt = list.filter((it) => it.status === 'open' || it.status === 'in_progress').length;
      onActiveCountChange?.(activeCnt);
    } catch (err) {
      setLoadErr(err instanceof Error ? err.message : 'Gagal memuat riwayat laporan gangguan');
    } finally {
      setLoading(false);
    }
  }, [token, portalFetch, onActiveCountChange]);

  useEffect(() => {
    void loadIssues();
  }, [loadIssues]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitErr('');
    setSubmitNotice('');
    setSubmitting(true);
    try {
      const res = await portalFetch<{
        ok: boolean;
        message: string;
        telegramSent?: boolean;
      }>(
        '/api/portal/me/issues',
        {
          method: 'POST',
          body: JSON.stringify({
            category,
            contact_phone: contactPhone.trim(),
            description: description.trim(),
          }),
        },
        token
      );
      setSubmitNotice(
        res.telegramSent
          ? `${res.message} Tim teknis kami telah menerima notifikasi laporan Anda.`
          : res.message
      );
      setDescription('');
      await loadIssues();
    } catch (err) {
      setSubmitErr(err instanceof Error ? err.message : 'Gagal mengirim laporan gangguan');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Form Lapor Gangguan */}
      <Panel className="lg:col-span-5 p-5 space-y-4">
        <div>
          <div className="flex items-center gap-2 font-semibold text-sm">
            <AlertCircle className="h-4 w-4 text-rose-500" />
            <span>Kirim Laporan Gangguan</span>
          </div>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-1">
            Laporkan kendala koneksi Anda agar segera ditangani teknisi. Status teknis modem akan dilampirkan otomatis.
          </p>
        </div>

        <div className="rounded-xl bg-[#FAF8FC] dark:bg-[#140F20] border border-[#E9E2F0] dark:border-[#2B223D] p-3 text-[11px] font-mono space-y-0.5 text-[#5D526B] dark:text-[#B5A8C9]">
          <div className="font-sans font-semibold text-[#241B32] dark:text-[#F4EFFA] mb-1">
            Data Teknis Terlampir Otomatis:
          </div>
          <div>Status Koneksi: <strong>{connectionStatus || 'unknown'}</strong></div>
          <div>Status Modem ONT: <strong>{ontStatus || 'tidak tertaut'}</strong></div>
          {rxPower && <div>Sinyal Optik RX: <strong>{rxPower}</strong></div>}
        </div>

        {submitNotice && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-xs text-emerald-700 dark:text-emerald-300">
            {submitNotice}
          </div>
        )}
        {submitErr && (
          <div className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
            {submitErr}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block mb-1 font-medium">Kategori Gangguan</label>
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="text-xs"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="block mb-1 font-medium">Nomor WhatsApp yang Bisa Dihubungi</label>
            <Input
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="0812xxxxxxxx"
              maxLength={30}
            />
          </div>

          <div>
            <label className="block mb-1 font-medium">Jelaskan Kendala Anda</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              maxLength={1000}
              required
              placeholder="Contoh: Sejak pagi jam 08.00 internet mati dan lampu merah LOS berkedip di modem."
              className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] px-3 py-2 text-xs text-[#241B32] dark:text-[#F4EFFA] placeholder:text-[#766B83]/70 dark:placeholder:text-[#8E81A4] focus:border-[#9333EA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/20"
            />
            <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] text-right mt-0.5 font-mono">
              {description.length}/1000
            </div>
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={submitting || description.trim().length < 5}
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? 'Mengirim Laporan...' : 'Kirim Laporan Gangguan'}
          </Button>
        </form>
      </Panel>

      {/* Riwayat Laporan Pelanggan */}
      <Panel className="lg:col-span-7 overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 font-semibold text-sm">
              <MessageSquareText className="h-4 w-4 text-[#9333EA]" />
              <span>Riwayat Laporan Saya</span>
            </div>
            <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
              Pantau progres penanganan tiket: Menunggu → Diproses → Selesai
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadIssues()}
            disabled={loading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Segarkan
          </Button>
        </div>

        {loadErr && (
          <div className="m-4 rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
            {loadErr}
          </div>
        )}

        {loading && issues.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Memuat riwayat laporan...
          </div>
        ) : issues.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Belum ada laporan gangguan yang Anda kirim. Semoga koneksi selalu lancar!
          </div>
        ) : (
          <div className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
            {issues.map((item) => (
              <div key={item.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#241B32] dark:text-[#F4EFFA]">
                      {item.ticket_number}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#F7F5FA] dark:bg-[#241B38] text-[#5D526B] dark:text-[#C5B8DA] font-medium">
                      {getIssueCategoryLabel(item.category)}
                    </span>
                  </div>
                  <IssueStatusBadge status={item.status} />
                </div>

                <p className="text-[#241B32] dark:text-[#EDE5F8] whitespace-pre-line leading-relaxed">
                  {item.description}
                </p>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#766B83] dark:text-[#9D8FB5] font-mono">
                  <span>{formatDateTime(item.created_at)}</span>
                  <span>· Koneksi: {item.connection_status_snapshot || '-'}</span>
                  <span>· ONT: {item.ont_status_snapshot || '-'}</span>
                  {item.rx_power_snapshot && <span>· RX: {item.rx_power_snapshot}</span>}
                </div>

                {item.admin_reply && (
                  <div className="rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-[#FAF8FC] dark:bg-[#140F20] p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-[#7E22CE] dark:text-[#C084FC]">
                      Balasan / Catatan Teknisi
                    </div>
                    <div className="text-xs text-[#241B32] dark:text-[#F4EFFA] whitespace-pre-line">
                      {item.admin_reply}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
