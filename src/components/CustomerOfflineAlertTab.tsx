import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BellOff,
  Clock,
  RefreshCw,
  Save,
  Send,
  Users,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTime } from '../lib/utils';
import {
  Button,
  EmptyState,
  Input,
  Panel,
  Select,
  StatCard,
  useToast,
} from './ui';

interface TelegramChannelOption {
  id: number;
  name: string;
  channel_type: 'telegram' | 'smtp';
  enabled: number | boolean;
}

interface CustomerOfflineSettings {
  id: number;
  enabled: boolean;
  channel_id: number | null;
  monitor_pppoe: boolean;
  monitor_static_ip: boolean;
  notify_recovery: boolean;
  ignore_isolated: boolean;
  auto_sync_mikrotik: boolean;
  grace_period_minutes: number;
  cooldown_minutes: number;
  mass_outage_threshold: number;
  check_interval_seconds: number;
  last_check_at: string | null;
  last_error: string;
  updated_at: string;
}

interface OfflineCustomerItem {
  customer_id: number;
  customer_code: string;
  full_name: string;
  service_type: string;
  account: string;
  router_name: string;
  area: string;
  offline_since_at: string | null;
  alerted_at: string | null;
  state: 'grace' | 'alerted' | 'offline';
}

interface CustomerOfflineOverviewResponse {
  settings: CustomerOfflineSettings;
  counts: {
    monitored: number;
    offline: number;
    inGrace: number;
    alerted: number;
  };
  items: OfflineCustomerItem[];
}

export function CustomerOfflineAlertTab({
  channels,
  onOpenChannelsTab,
}: {
  channels: TelegramChannelOption[];
  onOpenChannelsTab: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const telegramChannels = channels.filter((c) => c.channel_type === 'telegram');

  const { data, isLoading } = useQuery({
    queryKey: ['customer-offline-alerts-overview'],
    queryFn: () =>
      apiFetch<CustomerOfflineOverviewResponse>('/api/alerts/customer-offline/overview'),
    refetchInterval: 15000,
  });

  const [dirty, setDirty] = useState(false);
  const [form, setForm] = useState({
    enabled: false,
    channel_id: '' as string,
    monitor_pppoe: true,
    monitor_static_ip: true,
    notify_recovery: true,
    ignore_isolated: true,
    auto_sync_mikrotik: true,
    grace_period_minutes: '3',
    cooldown_minutes: '0',
    mass_outage_threshold: '5',
    check_interval_seconds: '60',
  });

  useEffect(() => {
    if (!data?.settings || dirty) return;
    const s = data.settings;
    setForm({
      enabled: Boolean(s.enabled),
      channel_id: s.channel_id ? String(s.channel_id) : '',
      monitor_pppoe: Boolean(s.monitor_pppoe),
      monitor_static_ip: Boolean(s.monitor_static_ip),
      notify_recovery: Boolean(s.notify_recovery),
      ignore_isolated: Boolean(s.ignore_isolated),
      auto_sync_mikrotik: Boolean(s.auto_sync_mikrotik),
      grace_period_minutes: String(s.grace_period_minutes ?? 3),
      cooldown_minutes: String(s.cooldown_minutes ?? 0),
      mass_outage_threshold: String(s.mass_outage_threshold ?? 5),
      check_interval_seconds: String(s.check_interval_seconds ?? 60),
    });
  }, [data?.settings, dirty]);

  const updateField = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setDirty(true);
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const saveSettings = useMutation({
    mutationFn: () =>
      apiFetch<CustomerOfflineSettings>('/api/alerts/customer-offline/settings', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: form.enabled,
          channel_id: form.channel_id ? Number(form.channel_id) : null,
          monitor_pppoe: form.monitor_pppoe,
          monitor_static_ip: form.monitor_static_ip,
          notify_recovery: form.notify_recovery,
          ignore_isolated: form.ignore_isolated,
          auto_sync_mikrotik: form.auto_sync_mikrotik,
          grace_period_minutes: Number(form.grace_period_minutes),
          cooldown_minutes: Number(form.cooldown_minutes),
          mass_outage_threshold: Number(form.mass_outage_threshold),
          check_interval_seconds: Number(form.check_interval_seconds),
        }),
      }),
    onSuccess: () => {
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ['customer-offline-alerts-overview'] });
      toast({ title: 'Pengaturan alert pelanggan offline disimpan', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan',
        variant: 'error',
      });
    },
  });

  const testTelegram = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; sentCount: number }>('/api/alerts/customer-offline/test', {
        method: 'POST',
        body: JSON.stringify({
          channel_id: form.channel_id ? Number(form.channel_id) : null,
        }),
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['notification-logs'] });
      toast({
        title: `Pesan tes terkirim ke ${res.sentCount} channel Telegram`,
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: err instanceof Error ? err.message : 'Gagal mengirim tes Telegram',
        variant: 'error',
      });
    },
  });

  const runCheckNow = useMutation({
    mutationFn: () =>
      apiFetch<{
        ok: boolean;
        skipped?: boolean;
        message?: string;
        result?: {
          checkedCount: number;
          offlineAlertsSent: number;
          recoveryAlertsSent: number;
          massOutageTriggered: boolean;
          errors: string[];
        };
      }>('/api/alerts/customer-offline/run-now', { method: 'POST' }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['customer-offline-alerts-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['notification-logs'] });
      if (res.skipped) {
        toast({ title: res.message || 'Pengecekan sedang berjalan', variant: 'info' });
        return;
      }
      const r = res.result;
      if (!r) return;
      if (r.errors.length > 0) {
        toast({
          title: `Cek selesai (${r.checkedCount} dipantau) dengan error: ${r.errors[0]}`,
          variant: 'error',
        });
      } else {
        const massNote = r.massOutageTriggered ? ' · Gangguan Massal terdeteksi' : '';
        toast({
          title: `Selesai: ${r.checkedCount} dipantau · ${r.offlineAlertsSent} alert offline · ${r.recoveryAlertsSent} recovery${massNote}`,
          variant: 'success',
        });
      }
    },
    onError: (err) => {
      toast({
        title: err instanceof Error ? err.message : 'Gagal menjalankan pengecekan',
        variant: 'error',
      });
    },
  });

  const counts = data?.counts ?? { monitored: 0, offline: 0, inGrace: 0, alerted: 0 };
  const items = data?.items ?? [];
  const lastCheckAt = data?.settings?.last_check_at;
  const lastError = data?.settings?.last_error;

  return (
    <div className="space-y-4">
      {/* Compact Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label="Pelanggan Dipantau"
          value={counts.monitored}
          hint="PPPoE & IP Static aktif"
          icon={<Users className="h-4 w-4" />}
          accent="purple"
        />
        <StatCard
          label="Sedang Offline"
          value={counts.offline}
          hint="Status saat ini disconnect"
          icon={<WifiOff className="h-4 w-4" />}
          accent={counts.offline > 0 ? 'danger' : 'success'}
        />
        <StatCard
          label="Masa Tunggu"
          value={counts.inGrace}
          hint={`Grace period ${form.grace_period_minutes} mnt`}
          icon={<Clock className="h-4 w-4" />}
          accent={counts.inGrace > 0 ? 'warning' : 'neutral'}
        />
        <StatCard
          label="Alert Terkirim"
          value={counts.alerted}
          hint="Menunggu kembali online"
          icon={<AlertTriangle className="h-4 w-4" />}
          accent={counts.alerted > 0 ? 'danger' : 'neutral'}
        />
      </div>

      {/* Warning if no Telegram channel */}
      {telegramChannels.length === 0 && (
        <Panel className="p-4 border-amber-300/70 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/25 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-900 dark:text-amber-200">
            <strong>Belum ada channel Telegram.</strong> Tambahkan Bot Token &amp; Chat ID terlebih dahulu agar notifikasi offline dapat terkirim.
          </div>
          <Button size="sm" variant="secondary" onClick={onOpenChannelsTab}>
            Buka Tab Telegram &amp; SMTP
          </Button>
        </Panel>
      )}

      {/* Configuration Panel */}
      <Panel className="p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E9E2F0] dark:border-[#2C2240] pb-4">
          <div>
            <h3 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
              Alert Telegram Pelanggan Offline (PPPoE + IP Static)
            </h3>
            <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5">
              Menggunakan masa tunggu (grace period) anti-spam dan deteksi gangguan massal otomatis.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#241B32] dark:text-slate-100 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => updateField('enabled', e.target.checked)}
              className="h-4 w-4 accent-[#9333EA] cursor-pointer"
            />
            Aktifkan Alert Otomatis
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <div className="lg:col-span-3">
            <label className="block font-semibold mb-1.5 text-[#241B32] dark:text-slate-200">
              Channel Telegram Tujuan
            </label>
            <Select
              value={form.channel_id}
              onChange={(e) => updateField('channel_id', e.target.value)}
            >
              <option value="">Semua channel Telegram aktif</option>
              {telegramChannels.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name} {c.enabled ? '' : '(Nonaktif)'}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="block font-semibold mb-1.5 text-[#241B32] dark:text-slate-200">
              Masa Tunggu / Grace Period (menit)
            </label>
            <Input
              type="number"
              min={0}
              max={60}
              value={form.grace_period_minutes}
              onChange={(e) => updateField('grace_period_minutes', e.target.value)}
            />
            <p className="text-[11px] text-[#766B83] dark:text-slate-400 mt-1">
              Tunda alert agar restart modem singkat tidak memicu spam.
            </p>
          </div>

          <div>
            <label className="block font-semibold mb-1.5 text-[#241B32] dark:text-slate-200">
              Ambang Gangguan Massal (pelanggan)
            </label>
            <Input
              type="number"
              min={2}
              max={200}
              value={form.mass_outage_threshold}
              onChange={(e) => updateField('mass_outage_threshold', e.target.value)}
            />
            <p className="text-[11px] text-[#766B83] dark:text-slate-400 mt-1">
              Jika &ge; jumlah ini offline bersamaan, digabung jadi 1 pesan.
            </p>
          </div>

          <div>
            <label className="block font-semibold mb-1.5 text-[#241B32] dark:text-slate-200">
              Cooldown Ulang (menit)
            </label>
            <Input
              type="number"
              min={0}
              max={1440}
              value={form.cooldown_minutes}
              onChange={(e) => updateField('cooldown_minutes', e.target.value)}
            />
            <p className="text-[11px] text-[#766B83] dark:text-slate-400 mt-1">
              0 = kirim 1x saja per kejadian sampai pelanggan online lagi.
            </p>
          </div>

          <div>
            <label className="block font-semibold mb-1.5 text-[#241B32] dark:text-slate-200">
              Interval Pengecekan (detik)
            </label>
            <Input
              type="number"
              min={30}
              max={600}
              value={form.check_interval_seconds}
              onChange={(e) => updateField('check_interval_seconds', e.target.value)}
            />
            <p className="text-[11px] text-[#766B83] dark:text-slate-400 mt-1">
              Minimal 30 detik. Default 60 detik.
            </p>
          </div>

          <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-[#E9E2F0] dark:border-[#2C2240] cursor-pointer hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]">
              <input
                type="checkbox"
                checked={form.monitor_pppoe}
                onChange={(e) => updateField('monitor_pppoe', e.target.checked)}
                className="h-4 w-4 accent-[#9333EA]"
              />
              <span>Pantau Pelanggan PPPoE</span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-[#E9E2F0] dark:border-[#2C2240] cursor-pointer hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]">
              <input
                type="checkbox"
                checked={form.monitor_static_ip}
                onChange={(e) => updateField('monitor_static_ip', e.target.checked)}
                className="h-4 w-4 accent-[#9333EA]"
              />
              <span>Pantau Pelanggan IP Static</span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-[#E9E2F0] dark:border-[#2C2240] cursor-pointer hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]">
              <input
                type="checkbox"
                checked={form.notify_recovery}
                onChange={(e) => updateField('notify_recovery', e.target.checked)}
                className="h-4 w-4 accent-[#9333EA]"
              />
              <span>Kirim Notif Kembali Online</span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-[#E9E2F0] dark:border-[#2C2240] cursor-pointer hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]">
              <input
                type="checkbox"
                checked={form.ignore_isolated}
                onChange={(e) => updateField('ignore_isolated', e.target.checked)}
                className="h-4 w-4 accent-[#9333EA]"
              />
              <span>Abaikan Pelanggan Isolir / Nonaktif</span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-[#E9E2F0] dark:border-[#2C2240] cursor-pointer hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730] sm:col-span-2">
              <input
                type="checkbox"
                checked={form.auto_sync_mikrotik}
                onChange={(e) => updateField('auto_sync_mikrotik', e.target.checked)}
                className="h-4 w-4 accent-[#9333EA]"
              />
              <span>Auto-sinkron status koneksi dari MikroTik sebelum evaluasi</span>
            </label>
          </div>
        </div>

        {lastError && (
          <div className="rounded-lg border border-rose-300/70 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <strong>Error terakhir:</strong> {lastError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
          <div className="text-[11px] text-[#766B83] dark:text-slate-400">
            Pengecekan terakhir:{' '}
            <span className="font-mono">
              {lastCheckAt ? formatDateTime(lastCheckAt) : 'Belum pernah'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => testTelegram.mutate()}
              disabled={testTelegram.isPending || telegramChannels.length === 0}
            >
              <Send className="h-3.5 w-3.5" />
              {testTelegram.isPending ? 'Mengirim...' : 'Kirim Tes Telegram'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => runCheckNow.mutate()}
              disabled={runCheckNow.isPending}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runCheckNow.isPending ? 'animate-spin' : ''}`} />
              {runCheckNow.isPending ? 'Mengecek...' : 'Cek Sekarang'}
            </Button>
            <Button
              size="sm"
              onClick={() => saveSettings.mutate()}
              disabled={saveSettings.isPending}
            >
              <Save className="h-3.5 w-3.5" />
              {saveSettings.isPending ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </Button>
          </div>
        </div>
      </Panel>

      {/* Currently Offline Customers */}
      <Panel className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E9E2F0] dark:border-[#2C2240] flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
              Pelanggan Dipantau yang Sedang Offline
            </h3>
            <p className="text-[11px] text-[#766B83] dark:text-slate-400">
              Menampilkan maksimal 100 pelanggan offline terbaru (tidak termasuk voucher Hotspot).
            </p>
          </div>
          {isLoading && (
            <span className="text-[11px] text-[#766B83] dark:text-slate-400">Memuat...</span>
          )}
        </div>

        {items.length === 0 ? (
          <EmptyState
            icon={<BellOff className="h-6 w-6" />}
            title="Tidak ada pelanggan offline saat ini"
            description="Semua pelanggan PPPoE dan IP Static yang dipantau berada dalam status online atau belum terdeteksi offline."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                  <th className="py-2.5 px-4 font-semibold">Pelanggan</th>
                  <th className="py-2.5 px-3 font-semibold">Layanan</th>
                  <th className="py-2.5 px-3 font-semibold">Akun / IP</th>
                  <th className="py-2.5 px-3 font-semibold">Router / Area</th>
                  <th className="py-2.5 px-3 font-semibold">Offline Sejak</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Status Alert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {items.map((item) => (
                  <tr
                    key={item.customer_id}
                    className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-[#241B32] dark:text-slate-100">
                        {item.full_name}
                      </div>
                      <div className="font-mono text-[11px] text-[#766B83] dark:text-slate-400">
                        {item.customer_code}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-medium text-[#241B32] dark:text-slate-200">
                        {item.service_type === 'static_ip' ? 'IP Static' : 'PPPoE'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#241B32] dark:text-slate-300">
                      {item.account}
                    </td>
                    <td className="py-2.5 px-3 text-[#766B83] dark:text-slate-400">
                      <div>{item.router_name || '-'}</div>
                      {item.area && <div className="text-[11px]">{item.area}</div>}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#766B83] dark:text-slate-400">
                      {item.offline_since_at ? formatDateTime(item.offline_since_at) : '-'}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {item.state === 'alerted' ? (
                        <span className="text-[11px] font-semibold text-[#DC2626] dark:text-rose-400">
                          Alert Terkirim
                        </span>
                      ) : item.state === 'grace' ? (
                        <span className="text-[11px] font-semibold text-[#D97706] dark:text-amber-400">
                          Masa Tunggu
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-[#766B83] dark:text-slate-400">
                          Offline
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
