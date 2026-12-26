import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Pause, Play, RefreshCw, Save, Send, SlidersHorizontal, Square } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { Button, Input, Panel, Select } from '../ui';
import { BillingStatusBadge } from './BillingStatus';

interface WaRateConfig {
  id: number;
  max_per_batch: number;
  delay_per_message_ms: number;
  delay_per_batch_ms: number;
  max_per_minute: number;
  max_per_hour: number;
  daily_cap: number;
  max_retries: number;
  retry_delay_sec: number;
  send_start_hour: string;
  send_end_hour: string;
  resend_cooldown_minutes: number;
  queue_paused: boolean;
  rate_limited_types?: string[];
}

const DEFAULT_RATE_LIMITED_TYPES = ['invoice', 'pre_isolir', 'outage'];

const WA_RATE_LIMIT_TYPES: Array<{ key: string; label: string; desc: string }> = [
  { key: 'invoice', label: 'Tagihan Baru (Invoice)', desc: 'Pesan tagihan bulanan / blast invoice' },
  { key: 'pre_isolir', label: 'Pengingat Sebelum Isolir', desc: 'Reminder H-1 / jatuh tempo' },
  { key: 'outage', label: 'Gangguan Massal', desc: 'Pengumuman gangguan wilayah' },
  { key: 'payment', label: 'Pembayaran Diterima', desc: 'Konfirmasi & kwitansi lunas' },
  { key: 'isolir', label: 'Pemberitahuan Isolir', desc: 'Notif saat layanan diisolir' },
  { key: 'unisolir', label: 'Pemberitahuan Unisolir', desc: 'Notif saat layanan aktif kembali' },
  { key: 'issue_report_update', label: 'Progres Laporan Gangguan', desc: 'Update Diproses/Selesai & balasan teknisi' },
  { key: 'portal_otp', label: 'OTP Login Portal', desc: 'Kode verifikasi masuk /portal' },
  { key: 'manual', label: 'Kirim Manual', desc: 'Pesan manual oleh admin' },
];

interface WaTemplate {
  id: number;
  template_key: string;
  title: string;
  content: string;
  is_enabled?: boolean;
}

interface WaMessageRow {
  id: number;
  customer_code: string | null;
  recipient_name: string;
  recipient_phone: string;
  template_key: string;
  message_body: string;
  status: string;
  error_message: string;
  retry_count: number;
  sent_at: string | null;
  created_at: string;
}

export function WhatsappBulkView() {
  const queryClient = useQueryClient();
  const [filterType, setFilterType] = useState<'all' | 'unpaid' | 'due_soon' | 'isolated' | 'active'>('unpaid');
  const [area, setArea] = useState('all');
  const [packageId, setPackageId] = useState('');
  const [templateKey, setTemplateKey] = useState('invoice');
  const [customMessage, setCustomMessage] = useState('');
  const [delaySec, setDelaySec] = useState(3);
  const [scheduledAt, setScheduledAt] = useState('');
  const [preventDuplicate, setPreventDuplicate] = useState(true);
  const [notice, setNotice] = useState('');

  const [ratePanelOpen, setRatePanelOpen] = useState(false);
  const [rateForm, setRateForm] = useState<WaRateConfig | null>(null);

  const { data: templates = [] } = useQuery({
    queryKey: ['billing-wa-templates'],
    queryFn: () => apiFetch<WaTemplate[]>('/api/billing/whatsapp/templates'),
  });

  const { data: packages = [] } = useQuery({
    queryKey: ['billing-packages'],
    queryFn: () => apiFetch<Array<{ id: number; name: string }>>('/api/billing/packages'),
  });

  const { data: custMeta } = useQuery({
    queryKey: ['billing-customers-areas'],
    queryFn: () => apiFetch<{ areas: string[] }>('/api/billing/customers?limit=1'),
  });

  const { data: msgData, refetch: refetchMsgs } = useQuery({
    queryKey: ['billing-wa-messages'],
    queryFn: () =>
      apiFetch<{
        items: WaMessageRow[];
        stats: { queued: number; sent: number; failed: number; cancelled: number };
        rateConfig?: WaRateConfig;
        usage?: { sentToday: number; sentLastHour: number };
      }>('/api/billing/whatsapp/messages'),
    refetchInterval: 4000,
  });

  useEffect(() => {
    if (msgData?.rateConfig && !rateForm) {
      setRateForm(msgData.rateConfig);
    }
  }, [msgData?.rateConfig, rateForm]);

  const previewMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        recipientCount: number;
        recipients: Array<{ id: number; full_name: string; whatsapp_number: string; area: string }>;
        samplePreview: string;
      }>('/api/billing/whatsapp/preview-bulk', {
        method: 'POST',
        body: JSON.stringify({
          filterType,
          area,
          packageId: packageId ? Number(packageId) : null,
          templateKey,
          customMessage,
        }),
      }),
  });

  const sendBulkMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ campaignId: string; queuedCount: number; skippedDuplicate: number; totalMatched: number }>(
        '/api/billing/whatsapp/send-bulk',
        {
          method: 'POST',
          body: JSON.stringify({
            filterType,
            area,
            packageId: packageId ? Number(packageId) : null,
            templateKey,
            customMessage,
            delaySec,
            scheduledAt: scheduledAt || null,
            preventDuplicate,
          }),
        }
      ),
    onSuccess: (res) => {
      setNotice(
        `Kampanye ${res.campaignId}: ${res.queuedCount} pesan masuk antrean worker (${res.skippedDuplicate} duplikat dilewati dari ${res.totalMatched} target).`
      );
      void queryClient.invalidateQueries({ queryKey: ['billing-wa-messages'] });
    },
    onError: (err) => {
      setNotice(err instanceof Error ? err.message : 'Gagal mengirim broadcast WhatsApp');
    },
  });

  const stopQueueMutation = useMutation({
    mutationFn: () => apiFetch<{ stopped: number }>('/api/billing/whatsapp/queue/stop', { method: 'POST' }),
    onSuccess: (res) => {
      setNotice(`Pengiriman massal dihentikan (${res.stopped} antrean dibatalkan).`);
      void queryClient.invalidateQueries({ queryKey: ['billing-wa-messages'] });
    },
  });

  const togglePauseMutation = useMutation({
    mutationFn: (pause: boolean) =>
      apiFetch<{ paused: boolean }>(`/api/billing/whatsapp/queue/${pause ? 'pause' : 'resume'}`, { method: 'POST' }),
    onSuccess: (res) => {
      setNotice(res.paused ? 'Antrean pengiriman WhatsApp dijeda.' : 'Antrean pengiriman WhatsApp dilanjutkan.');
      void queryClient.invalidateQueries({ queryKey: ['billing-wa-messages'] });
    },
  });

  const saveRateConfigMutation = useMutation({
    mutationFn: (payload: WaRateConfig) =>
      apiFetch<WaRateConfig>('/api/billing/whatsapp/rate-config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (updated) => {
      setRateForm(updated);
      setNotice('Pengaturan Rate Limiting & jam operasional WhatsApp berhasil disimpan.');
      void queryClient.invalidateQueries({ queryKey: ['billing-wa-messages'] });
    },
  });

  const retryMsgMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/whatsapp/messages/${id}/retry`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['billing-wa-messages'] });
    },
  });

  const activeTemplate = templates.find((t) => t.template_key === templateKey);
  const stats = msgData?.stats ?? { queued: 0, sent: 0, failed: 0, cancelled: 0 };
  const rateCfg = msgData?.rateConfig;
  const usage = msgData?.usage ?? { sentToday: 0, sentLastHour: 0 };
  const isPaused = Boolean(rateCfg?.queue_paused);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Kirim WA Tagihan &amp; Broadcast Massal</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Menggunakan antrean background worker dengan rate limiter, batching, cooldown anti-spam, dan retry otomatis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setRatePanelOpen((prev) => !prev)}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Rate Limit &amp; Jam Kirim
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={togglePauseMutation.isPending}
            onClick={() => togglePauseMutation.mutate(!isPaused)}
          >
            {isPaused ? <Play className="h-3.5 w-3.5 text-emerald-500" /> : <Pause className="h-3.5 w-3.5 text-amber-500" />}
            {isPaused ? 'Lanjutkan Antrean' : 'Jeda Antrean'}
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={stats.queued === 0 || stopQueueMutation.isPending}
            onClick={() => stopQueueMutation.mutate()}
          >
            <Square className="h-3.5 w-3.5" />
            Hentikan Antrean ({stats.queued})
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void refetchMsgs()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Segarkan
          </Button>
        </div>
      </div>

      {isPaused && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-xs flex items-center justify-between">
          <span>
            Antrean broadcast WhatsApp sedang <strong>DIJEDA</strong> (OTP Portal &amp; kirim manual tetap berjalan saat dilanjutkan).
          </span>
          <Button size="sm" onClick={() => togglePauseMutation.mutate(false)}>
            <Play className="h-3.5 w-3.5" /> Lanjutkan Sekarang
          </Button>
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 px-4 py-2.5 text-xs flex justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice('')} className="underline cursor-pointer">Tutup</button>
        </div>
      )}

      {/* Queue Stats + Rate Usage */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Dalam Antrean</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">{stats.queued}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Berhasil Terkirim</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">{stats.sent}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Gagal Terkirim</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-600 dark:text-red-400">{stats.failed}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Dihentikan</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-500">{stats.cancelled}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Kuota 1 Jam</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
            {usage.sentLastHour} / {rateCfg?.max_per_hour ?? 120}
          </div>
          <div className="text-[11px] text-slate-400 font-mono">Max {rateCfg?.max_per_minute ?? 8}/menit</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Kuota Harian</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
            {usage.sentToday} / {rateCfg?.daily_cap ?? 800}
          </div>
          <div className="text-[11px] text-slate-400 font-mono">
            Jam kirim: {rateCfg?.send_start_hour ?? '07:00'}–{rateCfg?.send_end_hour ?? '21:00'}
          </div>
        </Panel>
      </div>

      {ratePanelOpen && rateForm && (
        <Panel className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold">Konfigurasi Rate Limiting &amp; Proteksi Anti-Blokir WhatsApp</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Mengatur batas pesan per menit/jam/hari, ukuran batch, jeda antar pesan, retry otomatis, dan jam operasional.
              </p>
            </div>
            <button onClick={() => setRatePanelOpen(false)} className="text-xs text-slate-500 underline cursor-pointer">
              Tutup
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div>
              <label className="block mb-1 font-medium">Maks / Batch</label>
              <Input
                type="number"
                value={rateForm.max_per_batch}
                onChange={(e) => setRateForm({ ...rateForm, max_per_batch: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Jeda Pesan (ms)</label>
              <Input
                type="number"
                value={rateForm.delay_per_message_ms}
                onChange={(e) => setRateForm({ ...rateForm, delay_per_message_ms: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Jeda Batch (ms)</label>
              <Input
                type="number"
                value={rateForm.delay_per_batch_ms}
                onChange={(e) => setRateForm({ ...rateForm, delay_per_batch_ms: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Maks / Menit</label>
              <Input
                type="number"
                value={rateForm.max_per_minute}
                onChange={(e) => setRateForm({ ...rateForm, max_per_minute: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Maks / Jam</label>
              <Input
                type="number"
                value={rateForm.max_per_hour}
                onChange={(e) => setRateForm({ ...rateForm, max_per_hour: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Batas Harian</label>
              <Input
                type="number"
                value={rateForm.daily_cap}
                onChange={(e) => setRateForm({ ...rateForm, daily_cap: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Maks Retry Gagal</label>
              <Input
                type="number"
                value={rateForm.max_retries}
                onChange={(e) => setRateForm({ ...rateForm, max_retries: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Jeda Retry (Detik)</label>
              <Input
                type="number"
                value={rateForm.retry_delay_sec}
                onChange={(e) => setRateForm({ ...rateForm, retry_delay_sec: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Jam Mulai Kirim</label>
              <Input
                type="time"
                value={rateForm.send_start_hour}
                onChange={(e) => setRateForm({ ...rateForm, send_start_hour: e.target.value })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Jam Selesai Kirim</label>
              <Input
                type="time"
                value={rateForm.send_end_hour}
                onChange={(e) => setRateForm({ ...rateForm, send_end_hour: e.target.value })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Cooldown Resend (Mnt)</label>
              <Input
                type="number"
                value={rateForm.resend_cooldown_minutes}
                onChange={(e) => setRateForm({ ...rateForm, resend_cooldown_minutes: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D] space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold">
                  Aturan Rate Limit &amp; Jam Kirim per Jenis Pesan
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  <strong>Dicentang</strong> = mengikuti batas kecepatan (menit/jam/hari) &amp; jam kirim.{' '}
                  <strong>Tidak dicentang</strong> = prioritas 24/7 (lewati rate limit &amp; mendahului antrean blast).
                </p>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setRateForm({ ...rateForm, rate_limited_types: [...DEFAULT_RATE_LIMITED_TYPES] })}
                  className="px-2 py-1 rounded-lg border border-[#E9E2F0] dark:border-[#34294B] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] cursor-pointer"
                >
                  Standar Rekomendasi
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setRateForm({
                      ...rateForm,
                      rate_limited_types: WA_RATE_LIMIT_TYPES.map((t) => t.key),
                    })
                  }
                  className="px-2 py-1 rounded-lg border border-[#E9E2F0] dark:border-[#34294B] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] cursor-pointer"
                >
                  Batasi Semua
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {WA_RATE_LIMIT_TYPES.map((item) => {
                const selectedList = Array.isArray(rateForm.rate_limited_types)
                  ? rateForm.rate_limited_types
                  : DEFAULT_RATE_LIMITED_TYPES;
                const checked = selectedList.includes(item.key);
                const toggle = () => {
                  const next = checked
                    ? selectedList.filter((k) => k !== item.key)
                    : [...selectedList, item.key];
                  setRateForm({ ...rateForm, rate_limited_types: next });
                };
                return (
                  <label
                    key={item.key}
                    className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'border-amber-400/60 bg-amber-50/50 dark:bg-amber-950/20'
                        : 'border-emerald-400/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={toggle}
                      className="mt-0.5 rounded border-[#E9E2F0] text-[#9333EA] focus:ring-[#9333EA]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold truncate">{item.label}</span>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                            checked
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {checked ? 'Rate Limit' : 'Prioritas 24/7'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug mt-0.5">{item.desc}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              size="sm"
              disabled={saveRateConfigMutation.isPending}
              onClick={() => saveRateConfigMutation.mutate(rateForm)}
            >
              <Save className="h-3.5 w-3.5" />
              {saveRateConfigMutation.isPending ? 'Menyimpan...' : 'Simpan Pengaturan Rate Limit'}
            </Button>
          </div>
        </Panel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Form Filter & Dispatch */}
        <Panel className="p-5 space-y-4">
          <h3 className="text-sm font-semibold">Konfigurasi Pengiriman Massal</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block mb-1 font-medium">Filter Target Pelanggan</label>
              <Select value={filterType} onChange={(e) => setFilterType(e.target.value as typeof filterType)}>
                <option value="unpaid">Pelanggan Belum Membayar</option>
                <option value="due_soon">Pelanggan Akan Jatuh Tempo</option>
                <option value="isolated">Pelanggan Sudah Terisolir</option>
                <option value="active">Pelanggan Aktif</option>
                <option value="all">Semua Pelanggan</option>
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-medium">Filter Wilayah / Area</label>
              <Select value={area} onChange={(e) => setArea(e.target.value)}>
                <option value="all">Semua Wilayah</option>
                {(custMeta?.areas || []).map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-medium">Filter Paket Internet</label>
              <Select value={packageId} onChange={(e) => setPackageId(e.target.value)}>
                <option value="">Semua Paket</option>
                {packages.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-medium">Template Pesan</label>
              <Select
                value={templateKey}
                onChange={(e) => {
                  setTemplateKey(e.target.value);
                  setCustomMessage('');
                }}
              >
                {templates.map((t) => (
                  <option key={t.template_key} value={t.template_key}>
                    {t.title}{t.is_enabled === false ? ' (NONAKTIF / OFF)' : ''}
                  </option>
                ))}
              </Select>
              {activeTemplate?.is_enabled === false && (
                <div className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                  Kategori ini berstatus OFF di Editor Template Pesan WhatsApp sehingga pengiriman akan ditolak.
                </div>
              )}
            </div>
            <div>
              <label className="block mb-1 font-medium">Jeda Antar Pesan (Detik)</label>
              <Input
                type="number"
                min={1}
                max={15}
                value={delaySec}
                onChange={(e) => setDelaySec(Number(e.target.value))}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Jadwal Kirim (Opsional)</label>
              <Input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
              />
            </div>
          </div>

          <div className="text-xs">
            <label className="block mb-1 font-medium">
              Isi Pesan (Kosongkan untuk menggunakan template: <span className="font-mono">{templateKey}</span>)
            </label>
            <textarea
              rows={6}
              value={customMessage || activeTemplate?.content || ''}
              onChange={(e) => setCustomMessage(e.target.value)}
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B111E] p-3 text-xs font-sans focus:border-blue-500 focus:outline-none"
            />
            <div className="text-[11px] text-slate-500 mt-1">
              Variabel: {'{{nama_pelanggan}}'}, {'{{periode}}'}, {'{{nomor_invoice}}'}, {'{{nama_paket}}'}, {'{{total_tagihan}}'}, {'{{tanggal_jatuh_tempo}}'}, {'{{wilayah}}'}
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={preventDuplicate}
              onChange={(e) => setPreventDuplicate(e.target.checked)}
            />
            <span>Hindari pengiriman ganda ke nomor &amp; pesan yang sama hari ini</span>
          </label>

          <div className="flex flex-wrap gap-2 pt-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => previewMutation.mutate()}
              disabled={previewMutation.isPending}
            >
              <Eye className="h-3.5 w-3.5" />
              Preview Target &amp; Pesan
            </Button>
            <Button
              size="sm"
              onClick={() => sendBulkMutation.mutate()}
              disabled={sendBulkMutation.isPending}
            >
              <Send className="h-3.5 w-3.5" />
              {sendBulkMutation.isPending ? 'Mengantrekan...' : 'Kirim ke Antrean WA'}
            </Button>
          </div>
        </Panel>

        {/* Preview Panel */}
        <Panel className="p-5 space-y-4">
          <h3 className="text-sm font-semibold">Preview Pesan &amp; Daftar Penerima</h3>
          {previewMutation.data ? (
            <div className="space-y-3 text-xs">
              <div className="font-mono font-semibold text-sky-600 dark:text-sky-400">
                Total Target Cocok: {previewMutation.data.recipientCount} pelanggan memiliki nomor WA
              </div>
              <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B111E] p-3 whitespace-pre-wrap leading-relaxed">
                {previewMutation.data.samplePreview}
              </div>
              <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {previewMutation.data.recipients.map((r) => (
                  <div key={r.id} className="py-1.5 flex items-center justify-between">
                    <span>{r.full_name} ({r.area})</span>
                    <span className="font-mono text-slate-500">{r.whatsapp_number}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              Klik &ldquo;Preview Target &amp; Pesan&rdquo; untuk memeriksa hasil substitusi variabel dan jumlah penerima sebelum dikirim.
            </div>
          )}
        </Panel>
      </div>

      {/* Queue & History Table */}
      <Panel className="overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-sm">
          Riwayat &amp; Antrean Pengiriman WhatsApp
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                <th className="px-4 py-2.5 text-left">Penerima</th>
                <th className="px-4 py-2.5 text-left">Template</th>
                <th className="px-4 py-2.5 text-left">Ringkasan Pesan</th>
                <th className="px-4 py-2.5 text-left">Status</th>
                <th className="px-4 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {(msgData?.items || []).map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{m.recipient_name}</div>
                    <div className="text-[11px] font-mono text-slate-500">{m.recipient_phone}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono">{m.template_key}</td>
                  <td className="px-4 py-2.5 max-w-md">
                    <div className="truncate">{m.message_body}</div>
                    {m.error_message && <div className="text-[11px] text-red-500">{m.error_message}</div>}
                  </td>
                  <td className="px-4 py-2.5"><BillingStatusBadge status={m.status} /></td>
                  <td className="px-4 py-2.5 text-right">
                    {m.status === 'failed' ? (
                      <Button variant="secondary" size="sm" onClick={() => retryMsgMutation.mutate(m.id)}>
                        Kirim Ulang
                      </Button>
                    ) : m.status === 'queued' || m.status === 'sending' ? (
                      <Button variant="secondary" size="sm" onClick={() => retryMsgMutation.mutate(m.id)}>
                        Kirim Sekarang
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {(msgData?.items || []).length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Belum ada pesan WhatsApp dalam antrean atau riwayat.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
