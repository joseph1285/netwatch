import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Info,
  KeyRound,
  Laptop,
  LogOut,
  Monitor,
  Palette,
  Power,
  Receipt,
  RefreshCw,
  RotateCcw,
  Router,
  Save,
  ShieldCheck,
  Smartphone,
  Wifi,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { THEME_CATALOG, getThemeMeta, isValidThemePreset, type ThemePresetId } from '../../lib/themes';
import { Button, ConfirmDialog, Input, LoadingSkeleton, Panel, Select, useToast } from '../ui';

export interface CustomerPortalConfig {
  portal_title: string;
  portal_subtitle: string;
  welcome_message: string;
  announcement_enabled: boolean;
  announcement_type: 'info' | 'warning' | 'success';
  announcement_title: string;
  announcement_text: string;
  support_whatsapp: string;
  footer_text: string;
  portal_theme: string;
  show_billing_summary: boolean;
  show_bank_accounts: boolean;
  show_wifi_settings: boolean;
  show_connected_clients: boolean;
  show_reboot_button: boolean;
  show_invoice_history: boolean;
  auth_mode: 'pin_or_otp' | 'pin_only' | 'otp_only';
  allow_pin_change: boolean;
  allow_issue_report: boolean;
  issue_report_telegram_enabled: boolean;
  issue_report_whatsapp_enabled: boolean;
  wifi_change_whatsapp_enabled: boolean;
  reboot_cooldown_seconds: number;
}

interface PortalSettingsResponse extends CustomerPortalConfig {
  defaults: {
    isp_name: string;
    isp_phone: string;
    isp_logo_data_url: string;
    footer_text: string;
    default_theme: string;
  };
}

const DEFAULT_FORM: CustomerPortalConfig = {
  portal_title: '',
  portal_subtitle: 'Portal Layanan Pelanggan — Info WiFi, Perangkat & Layanan Mandiri',
  welcome_message: '',
  announcement_enabled: false,
  announcement_type: 'info',
  announcement_title: '',
  announcement_text: '',
  support_whatsapp: '',
  footer_text: '',
  portal_theme: '',
  show_billing_summary: true,
  show_bank_accounts: true,
  show_wifi_settings: true,
  show_connected_clients: true,
  show_reboot_button: true,
  show_invoice_history: false,
  auth_mode: 'pin_or_otp',
  allow_pin_change: true,
  allow_issue_report: true,
  issue_report_telegram_enabled: true,
  issue_report_whatsapp_enabled: true,
  wifi_change_whatsapp_enabled: true,
  reboot_cooldown_seconds: 60,
};

function stripDefaults(data: PortalSettingsResponse): CustomerPortalConfig {
  return {
    portal_title: data.portal_title ?? '',
    portal_subtitle: data.portal_subtitle ?? DEFAULT_FORM.portal_subtitle,
    welcome_message: data.welcome_message ?? '',
    announcement_enabled: Boolean(data.announcement_enabled),
    announcement_type:
      data.announcement_type === 'warning' || data.announcement_type === 'success'
        ? data.announcement_type
        : 'info',
    announcement_title: data.announcement_title ?? '',
    announcement_text: data.announcement_text ?? '',
    support_whatsapp: data.support_whatsapp ?? '',
    footer_text: data.footer_text ?? '',
    portal_theme: data.portal_theme ?? '',
    show_billing_summary: Boolean(data.show_billing_summary),
    show_bank_accounts: Boolean(data.show_bank_accounts),
    show_wifi_settings: Boolean(data.show_wifi_settings),
    show_connected_clients: Boolean(data.show_connected_clients),
    show_reboot_button: Boolean(data.show_reboot_button),
    show_invoice_history: Boolean(data.show_invoice_history),
    auth_mode:
      data.auth_mode === 'pin_only' || data.auth_mode === 'otp_only' ? data.auth_mode : 'pin_or_otp',
    allow_pin_change: Boolean(data.allow_pin_change),
    allow_issue_report: data.allow_issue_report !== undefined ? Boolean(data.allow_issue_report) : true,
    issue_report_telegram_enabled:
      data.issue_report_telegram_enabled !== undefined ? Boolean(data.issue_report_telegram_enabled) : true,
    issue_report_whatsapp_enabled:
      data.issue_report_whatsapp_enabled !== undefined ? Boolean(data.issue_report_whatsapp_enabled) : true,
    wifi_change_whatsapp_enabled:
      data.wifi_change_whatsapp_enabled !== undefined ? Boolean(data.wifi_change_whatsapp_enabled) : true,
    reboot_cooldown_seconds: Number(data.reboot_cooldown_seconds || 60),
  };
}

const FEATURE_TOGGLES: Array<{
  key: keyof Pick<
    CustomerPortalConfig,
    | 'show_billing_summary'
    | 'show_bank_accounts'
    | 'show_wifi_settings'
    | 'show_connected_clients'
    | 'show_reboot_button'
    | 'show_invoice_history'
    | 'allow_issue_report'
    | 'issue_report_telegram_enabled'
    | 'issue_report_whatsapp_enabled'
    | 'wifi_change_whatsapp_enabled'
  >;
  label: string;
  description: string;
}> = [
  {
    key: 'show_billing_summary',
    label: 'Ringkasan Total Tagihan',
    description: 'Kartu total tagihan belum lunas di dashboard pelanggan.',
  },
  {
    key: 'show_bank_accounts',
    label: 'Rekening Pembayaran Resmi',
    description: 'Daftar rekening bank / transfer tujuan milik ISP.',
  },
  {
    key: 'show_wifi_settings',
    label: 'Pengaturan WiFi (SSID & Password)',
    description: 'Formulir ganti nama WiFi & kata sandi via GenieACS.',
  },
  {
    key: 'show_connected_clients',
    label: 'Perangkat Terhubung ke Modem',
    description: 'Tabel daftar HP/laptop yang terhubung dan tombol sinkronisasi.',
  },
  {
    key: 'show_reboot_button',
    label: 'Tombol Restart Modem',
    description: 'Izinkan pelanggan me-restart modem ONT secara mandiri.',
  },
  {
    key: 'show_invoice_history',
    label: 'Daftar Tagihan & Riwayat Pembayaran',
    description: 'Tampilkan tabel rincian invoice bulanan dan histori transfer.',
  },
  {
    key: 'allow_issue_report',
    label: 'Halaman Lapor Gangguan',
    description: 'Izinkan pelanggan mengirim tiket gangguan internet beserta snapshot teknis otomatis.',
  },
  {
    key: 'issue_report_telegram_enabled',
    label: 'Notifikasi Telegram Lapor Gangguan',
    description: 'Kirim otomatis ke channel Telegram aktif (Alert & Aturan) setiap ada laporan baru.',
  },
  {
    key: 'issue_report_whatsapp_enabled',
    label: 'Notifikasi WhatsApp Tindak Lanjut Gangguan',
    description: 'Kirim otomatis ke pelanggan via WhatsApp Gateway saat admin mengubah status (Diproses/Selesai) atau menulis balasan.',
  },
  {
    key: 'wifi_change_whatsapp_enabled',
    label: 'Notifikasi WhatsApp Ganti WiFi (SSID & Password)',
    description: 'Kirim otomatis konfirmasi SSID/kata sandi baru ke WhatsApp pelanggan saat perubahan WiFi dari portal berhasil, disertai pengingat simpan kontak.',
  },
];

export function PortalEditorSettingsPanel() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data, isLoading } = useQuery({
    queryKey: ['billing-portal-settings'],
    queryFn: () => apiFetch<PortalSettingsResponse>('/api/billing/portal-settings'),
  });

  const [form, setForm] = useState<CustomerPortalConfig>(DEFAULT_FORM);
  const [dirty, setDirty] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [previewScreen, setPreviewScreen] = useState<'dashboard' | 'login'>('dashboard');
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  useEffect(() => {
    if (data && !dirty) {
      setForm(stripDefaults(data));
    }
  }, [data, dirty]);

  const updateField = <K extends keyof CustomerPortalConfig>(key: K, value: CustomerPortalConfig[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  };

  const saveMutation = useMutation({
    mutationFn: (payload: CustomerPortalConfig) =>
      apiFetch<CustomerPortalConfig>('/api/billing/portal-settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (saved) => {
      setForm(saved);
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ['billing-portal-settings'] });
      toast({
        title: 'Pengaturan Portal Pelanggan disimpan',
        description: 'Perubahan langsung aktif pada halaman /portal dan API portal.',
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan pengaturan portal',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const resetMutation = useMutation({
    mutationFn: () =>
      apiFetch<CustomerPortalConfig>('/api/billing/portal-settings/reset', {
        method: 'POST',
      }),
    onSuccess: (resetConfig) => {
      setForm(resetConfig);
      setDirty(false);
      setResetConfirmOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['billing-portal-settings'] });
      toast({
        title: 'Portal Pelanggan dikembalikan ke pengaturan default',
        variant: 'info',
      });
    },
    onError: (err) => {
      setResetConfirmOpen(false);
      toast({
        title: 'Gagal mereset pengaturan portal',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  if (isLoading && !data) {
    return (
      <Panel className="p-6">
        <LoadingSkeleton rows={6} />
      </Panel>
    );
  }

  const defaults = data?.defaults || {
    isp_name: 'Khalifa Network',
    isp_phone: '',
    isp_logo_data_url: '',
    footer_text: '',
    default_theme: 'light',
  };

  const effectiveTitle = form.portal_title.trim() || defaults.isp_name || 'Khalifa Network';
  const effectiveSubtitle =
    form.portal_subtitle.trim() || DEFAULT_FORM.portal_subtitle;
  const effectivePhone = form.support_whatsapp.trim() || defaults.isp_phone || '0812xxxxxxxx';
  const effectiveFooter =
    form.footer_text.trim() || defaults.footer_text || `${effectiveTitle} · Portal Pelanggan`;

  const resolvedThemeId: ThemePresetId = isValidThemePreset(form.portal_theme)
    ? form.portal_theme
    : isValidThemePreset(defaults.default_theme)
      ? defaults.default_theme
      : 'light';
  const themeMeta = getThemeMeta(resolvedThemeId);
  const systemThemeMeta = getThemeMeta(
    isValidThemePreset(defaults.default_theme) ? defaults.default_theme : 'light'
  );
  const isDarkPreview = themeMeta.mode === 'dark';

  const previewCardStyle: React.CSSProperties = {
    backgroundColor: themeMeta.swatches.surface,
    color: themeMeta.swatches.ink,
    borderColor: isDarkPreview ? '#2B223D' : '#E9E2F0',
  };

  const previewMutedStyle: React.CSSProperties = {
    color: isDarkPreview ? '#9D8FB5' : '#766B83',
  };

  const announcementBadgeClasses =
    form.announcement_type === 'warning'
      ? 'border-amber-300 bg-amber-50/95 text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-200'
      : form.announcement_type === 'success'
        ? 'border-emerald-300 bg-emerald-50/95 text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/50 dark:text-emerald-200'
        : 'border-sky-300 bg-sky-50/95 text-sky-900 dark:border-sky-700/70 dark:bg-sky-950/50 dark:text-sky-200';

  return (
    <div className="space-y-6">
      {/* Header & Top Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Edit Portal Pelanggan (/portal)</h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
            Atur konten, pengumuman, fitur yang tampil untuk pelanggan, keamanan login, serta pratinjau langsung sebelum disimpan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/portal"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-[#F7F5FA] dark:bg-[#241B38] hover:bg-[#EFEAF6] dark:hover:bg-[#31254A] text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] transition-colors"
          >
            <ExternalLink className="h-3.5 w-3.5 text-[#9333EA]" />
            Buka /portal
          </a>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setResetConfirmOpen(true)}
            disabled={resetMutation.isPending}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Default
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => saveMutation.mutate(form)}
            disabled={saveMutation.isPending}
          >
            <Save className="h-3.5 w-3.5" />
            {saveMutation.isPending ? 'Menyimpan...' : 'Simpan Pengaturan Portal'}
          </Button>
        </div>
      </div>

      {dirty && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
          <span>Ada perubahan yang belum disimpan. Klik &ldquo;Simpan Pengaturan Portal&rdquo; agar berlaku di /portal.</span>
          <button
            type="button"
            onClick={() => {
              if (data) setForm(stripDefaults(data));
              setDirty(false);
            }}
            className="font-semibold underline cursor-pointer shrink-0"
          >
            Batalkan Perubahan
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Configuration Panels */}
        <div className="xl:col-span-6 space-y-5">
          {/* 1. Branding, Content & Announcement */}
          <Panel className="p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-[#9333EA]" />
              <h2 className="text-sm font-semibold">1. Konten, Branding &amp; Pengumuman</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">Judul Portal Khusus (Opsional)</label>
                <Input
                  value={form.portal_title}
                  maxLength={80}
                  onChange={(e) => updateField('portal_title', e.target.value)}
                  placeholder={`Default: ${defaults.isp_name}`}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">No. WhatsApp Bantuan Portal</label>
                <Input
                  value={form.support_whatsapp}
                  maxLength={30}
                  onChange={(e) => updateField('support_whatsapp', e.target.value)}
                  placeholder={`Default: ${defaults.isp_phone || '0812xxxxxxxx'}`}
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block mb-1 font-medium">Subjudul Halaman Login</label>
                <Input
                  value={form.portal_subtitle}
                  maxLength={160}
                  onChange={(e) => updateField('portal_subtitle', e.target.value)}
                  placeholder={DEFAULT_FORM.portal_subtitle}
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block mb-1 font-medium">Pesan Sambutan Pelanggan (Opsional)</label>
                <textarea
                  value={form.welcome_message}
                  maxLength={300}
                  rows={2}
                  onChange={(e) => updateField('welcome_message', e.target.value)}
                  placeholder="Contoh: Selamat datang di layanan pelanggan. Anda dapat memantau perangkat terhubung dan mengatur WiFi rumah di sini."
                  className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] px-3 py-2 text-xs text-[#241B32] dark:text-[#F4EFFA] placeholder:text-[#766B83]/70 dark:placeholder:text-[#8E81A4] focus:border-[#9333EA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/20"
                />
              </div>

              <div>
                <label className="block mb-1 font-medium">Tema Tampilan Khusus /portal</label>
                <Select
                  value={form.portal_theme}
                  onChange={(e) => updateField('portal_theme', e.target.value)}
                  className="text-xs"
                >
                  <option value="">Ikuti Tema Default Aplikasi ({systemThemeMeta.name})</option>
                  {THEME_CATALOG.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name} ({preset.mode === 'dark' ? 'Gelap' : 'Terang'})
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="block mb-1 font-medium">Teks Footer Khusus (Opsional)</label>
                <Input
                  value={form.footer_text}
                  maxLength={180}
                  onChange={(e) => updateField('footer_text', e.target.value)}
                  placeholder={defaults.footer_text || `${defaults.isp_name} · Portal Pelanggan`}
                />
              </div>
            </div>

            {/* Announcement Banner Config */}
            <div className="pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <BellRing className="h-3.5 w-3.5 text-[#9333EA]" />
                  <span>Banner Pengumuman di Portal Pelanggan</span>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={form.announcement_enabled}
                    onChange={(e) => updateField('announcement_enabled', e.target.checked)}
                    className="rounded border-[#E9E2F0] text-[#9333EA] focus:ring-[#9333EA]"
                  />
                  <span>{form.announcement_enabled ? 'Aktif' : 'Nonaktif'}</span>
                </label>
              </div>

              <div className={`grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs ${form.announcement_enabled ? '' : 'opacity-65'}`}>
                <div>
                  <label className="block mb-1 font-medium">Tipe Banner</label>
                  <Select
                    value={form.announcement_type}
                    onChange={(e) =>
                      updateField('announcement_type', e.target.value as CustomerPortalConfig['announcement_type'])
                    }
                    className="text-xs"
                  >
                    <option value="info">Informasi (Biru)</option>
                    <option value="warning">Peringatan / Maintenance (Kuning)</option>
                    <option value="success">Layanan Normal / Promo (Hijau)</option>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block mb-1 font-medium">Judul Pengumuman</label>
                  <Input
                    value={form.announcement_title}
                    maxLength={100}
                    onChange={(e) => updateField('announcement_title', e.target.value)}
                    placeholder="Contoh: Info Pemeliharaan Jaringan Area Timur"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block mb-1 font-medium">Isi Pengumuman</label>
                  <textarea
                    value={form.announcement_text}
                    maxLength={500}
                    rows={2}
                    onChange={(e) => updateField('announcement_text', e.target.value)}
                    placeholder="Tulis informasi gangguan, jadwal maintenance, atau pengumuman untuk seluruh pelanggan..."
                    className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] px-3 py-2 text-xs text-[#241B32] dark:text-[#F4EFFA] placeholder:text-[#766B83]/70 dark:placeholder:text-[#8E81A4] focus:border-[#9333EA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/20"
                  />
                </div>
              </div>
            </div>
          </Panel>

          {/* 2. Feature Toggles */}
          <Panel className="p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Wifi className="h-4 w-4 text-[#9333EA]" />
                <span>2. Kontrol Fitur yang Ditampilkan</span>
              </h2>
              <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
                Fitur yang dimatikan akan disembunyikan di halaman <span className="font-mono">/portal</span> sekaligus diblokir langsung pada API server.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {FEATURE_TOGGLES.map((item) => {
                const checked = form[item.key];
                return (
                  <label
                    key={item.key}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'border-[#9333EA]/50 bg-[#F3E8FF]/35 dark:bg-[#9333EA]/10'
                        : 'border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] opacity-80'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => updateField(item.key, e.target.checked)}
                      className="mt-0.5 rounded border-[#E9E2F0] text-[#9333EA] focus:ring-[#9333EA]"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold leading-snug">{item.label}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-0.5 leading-snug">
                        {item.description}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </Panel>

          {/* 3. Security & Access */}
          <Panel className="p-5 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#9333EA]" />
              <h2 className="text-sm font-semibold">3. Keamanan &amp; Akses Pelanggan</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block mb-1 font-medium">Mode Autentikasi Login</label>
                <Select
                  value={form.auth_mode}
                  onChange={(e) =>
                    updateField('auth_mode', e.target.value as CustomerPortalConfig['auth_mode'])
                  }
                  className="text-xs"
                >
                  <option value="pin_or_otp">PIN atau OTP WhatsApp (Fleksibel)</option>
                  <option value="pin_only">Hanya PIN Portal</option>
                  <option value="otp_only">Hanya OTP WhatsApp</option>
                </Select>
              </div>

              <div>
                <label className="block mb-1 font-medium">Jeda Antar Restart Modem (Detik)</label>
                <Input
                  type="number"
                  min={30}
                  max={600}
                  value={form.reboot_cooldown_seconds}
                  onChange={(e) =>
                    updateField(
                      'reboot_cooldown_seconds',
                      Math.min(600, Math.max(30, Number(e.target.value || 60)))
                    )
                  }
                />
                <span className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                  Rentang 30 – 600 detik untuk mencegah spam restart modem.
                </span>
              </div>

              <div className="sm:col-span-2">
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.allow_pin_change}
                    onChange={(e) => updateField('allow_pin_change', e.target.checked)}
                    className="mt-0.5 rounded border-[#E9E2F0] text-[#9333EA] focus:ring-[#9333EA]"
                  />
                  <div>
                    <div className="text-xs font-semibold">Izinkan Pelanggan Mengubah PIN Mandiri</div>
                    <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
                      Jika dinonaktifkan, kartu Keamanan PIN disembunyikan dan hanya admin yang dapat mengatur PIN pelanggan.
                    </div>
                  </div>
                </label>
              </div>
            </div>
          </Panel>
        </div>

        {/* Right: Sticky Live Preview */}
        <div className="xl:col-span-6 xl:sticky xl:top-20 space-y-3">
          <Panel className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">4. Pratinjau Langsung Portal Pelanggan</h2>
                <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                  Tema aktif pratinjau: <span className="font-semibold">{themeMeta.name}</span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="inline-flex rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPreviewScreen('dashboard')}
                    className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
                      previewScreen === 'dashboard'
                        ? 'bg-[#9333EA] text-white'
                        : 'text-[#766B83] dark:text-[#B5A8C9]'
                    }`}
                  >
                    Dashboard
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewScreen('login')}
                    className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
                      previewScreen === 'login'
                        ? 'bg-[#9333EA] text-white'
                        : 'text-[#766B83] dark:text-[#B5A8C9]'
                    }`}
                  >
                    Login
                  </button>
                </div>

                <div className="inline-flex rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPreviewDevice('desktop')}
                    className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                      previewDevice === 'desktop'
                        ? 'bg-white dark:bg-[#241B38] text-[#9333EA] shadow-xs'
                        : 'text-[#766B83] dark:text-[#B5A8C9]'
                    }`}
                    title="Pratinjau Desktop"
                  >
                    <Monitor className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewDevice('mobile')}
                    className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                      previewDevice === 'mobile'
                        ? 'bg-white dark:bg-[#241B38] text-[#9333EA] shadow-xs'
                        : 'text-[#766B83] dark:text-[#B5A8C9]'
                    }`}
                    title="Pratinjau Mobile"
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Simulated Viewport Frame */}
            <div
              className={`rounded-2xl border overflow-hidden transition-all ${
                previewDevice === 'mobile' ? 'max-w-[360px] mx-auto' : 'w-full'
              }`}
              style={{
                backgroundColor: themeMeta.swatches.canvas,
                color: themeMeta.swatches.ink,
                borderColor: isDarkPreview ? '#2B223D' : '#E9E2F0',
              }}
            >
              {previewScreen === 'login' ? (
                <div className="p-5 space-y-4">
                  <div className="max-w-xs mx-auto space-y-4">
                    <div className="text-center space-y-1.5">
                      <div
                        className="h-11 w-11 rounded-xl mx-auto flex items-center justify-center overflow-hidden shadow-sm"
                        style={{ backgroundColor: themeMeta.swatches.primary }}
                      >
                        {defaults.isp_logo_data_url ? (
                          <img
                            src={defaults.isp_logo_data_url}
                            alt={effectiveTitle}
                            className="h-full w-full object-contain bg-white"
                          />
                        ) : (
                          <Wifi className="h-5 w-5 text-white" />
                        )}
                      </div>
                      <div className="font-bold text-sm">{effectiveTitle}</div>
                      <div className="text-[11px]" style={previewMutedStyle}>
                        {effectiveSubtitle}
                      </div>
                    </div>

                    {form.announcement_enabled && (form.announcement_title || form.announcement_text) && (
                      <div className={`rounded-xl border p-2.5 text-[11px] space-y-0.5 ${announcementBadgeClasses}`}>
                        {form.announcement_title && <div className="font-semibold">{form.announcement_title}</div>}
                        {form.announcement_text && <div className="opacity-90">{form.announcement_text}</div>}
                      </div>
                    )}

                    <div className="rounded-xl border p-4 space-y-2.5 text-[11px]" style={previewCardStyle}>
                      {form.auth_mode === 'pin_or_otp' && (
                        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg border border-black/10">
                          <div
                            className="py-1 text-center rounded-md font-semibold text-white"
                            style={{ backgroundColor: themeMeta.swatches.primary }}
                          >
                            Masuk dengan PIN
                          </div>
                          <div className="py-1 text-center rounded-md opacity-75">OTP WhatsApp</div>
                        </div>
                      )}
                      {form.auth_mode === 'pin_only' && (
                        <div className="text-[10px] font-semibold opacity-75">Mode: Login dengan PIN</div>
                      )}
                      {form.auth_mode === 'otp_only' && (
                        <div className="text-[10px] font-semibold opacity-75">Mode: Login dengan OTP WhatsApp</div>
                      )}

                      <div className="space-y-1">
                        <div className="font-medium">Nomor WhatsApp Terdaftar</div>
                        <div className="rounded-lg border border-black/10 px-2.5 py-1.5 opacity-60 flex items-center gap-1.5">
                          <Smartphone className="h-3 w-3" /> 0812xxxxxxxx
                        </div>
                      </div>
                      <div className="space-y-1">
                        <div className="font-medium">
                          {form.auth_mode === 'otp_only' ? 'Kode OTP (6 Digit)' : 'PIN / Password Portal'}
                        </div>
                        <div className="rounded-lg border border-black/10 px-2.5 py-1.5 opacity-60 flex items-center gap-1.5">
                          <KeyRound className="h-3 w-3" /> ••••••
                        </div>
                      </div>
                      <div
                        className="rounded-lg py-1.5 text-center text-white font-semibold"
                        style={{ backgroundColor: themeMeta.swatches.primary }}
                      >
                        Masuk ke Portal Pelanggan
                      </div>
                    </div>

                    <div className="text-center text-[10px]" style={previewMutedStyle}>
                      Butuh bantuan? Hubungi WA Admin: <span className="font-mono font-semibold">{effectivePhone}</span>
                    </div>
                  </div>
                  <div className="text-center text-[10px] pt-2 border-t border-black/10" style={previewMutedStyle}>
                    {effectiveFooter}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col text-[11px]">
                  {/* Simulated Header */}
                  <div
                    className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2"
                    style={previewCardStyle}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className="h-7 w-7 rounded-lg flex items-center justify-center overflow-hidden shrink-0"
                        style={{ backgroundColor: themeMeta.swatches.primary }}
                      >
                        {defaults.isp_logo_data_url ? (
                          <img
                            src={defaults.isp_logo_data_url}
                            alt={effectiveTitle}
                            className="h-full w-full object-contain bg-white"
                          />
                        ) : (
                          <Wifi className="h-4 w-4 text-white" />
                        )}
                      </div>
                      <div className="min-w-0 leading-tight">
                        <div className="font-bold text-xs truncate">{effectiveTitle}</div>
                        <div className="text-[10px] truncate" style={previewMutedStyle}>
                          Portal Pelanggan · CUST-001
                        </div>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-black/10 text-[10px]">
                      <LogOut className="h-2.5 w-2.5" /> Keluar
                    </span>
                  </div>

                  {/* Simulated Dashboard Body */}
                  <div className="p-3.5 space-y-3 max-h-[540px] overflow-y-auto">
                    {form.announcement_enabled && (form.announcement_title || form.announcement_text) && (
                      <div className={`rounded-xl border p-2.5 flex items-start gap-2 ${announcementBadgeClasses}`}>
                        {form.announcement_type === 'warning' ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        ) : form.announcement_type === 'success' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        ) : (
                          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          {form.announcement_title && <div className="font-semibold">{form.announcement_title}</div>}
                          {form.announcement_text && <div className="opacity-90">{form.announcement_text}</div>}
                        </div>
                      </div>
                    )}

                    {form.welcome_message.trim() && (
                      <div className="rounded-xl border px-3 py-2 text-[11px]" style={previewCardStyle}>
                        {form.welcome_message.trim()}
                      </div>
                    )}

                    {/* Account + Optional Billing Summary */}
                    <div
                      className={`grid gap-2.5 ${
                        form.show_billing_summary && previewDevice === 'desktop' ? 'grid-cols-3' : 'grid-cols-1'
                      }`}
                    >
                      <div
                        className={`rounded-xl border p-3 space-y-1.5 ${
                          form.show_billing_summary && previewDevice === 'desktop' ? 'col-span-2' : ''
                        }`}
                        style={previewCardStyle}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-xs">Budi Santoso</div>
                            <div className="text-[10px] font-mono" style={previewMutedStyle}>
                              081234567890 · Cluster A
                            </div>
                          </div>
                          <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-semibold">
                            Online
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-black/10 text-[10px]">
                          <div>
                            <span style={previewMutedStyle} className="block">Paket</span>
                            <span className="font-semibold">Home 20 Mbps</span>
                          </div>
                          <div>
                            <span style={previewMutedStyle} className="block">Biaya</span>
                            <span className="font-mono font-semibold">Rp 150.000</span>
                          </div>
                          <div>
                            <span style={previewMutedStyle} className="block">Jatuh Tempo</span>
                            <span className="font-mono">Tgl 10</span>
                          </div>
                        </div>
                      </div>

                      {form.show_billing_summary && (
                        <div className="rounded-xl border p-3 flex flex-col justify-between" style={previewCardStyle}>
                          <div className="text-[10px]" style={previewMutedStyle}>Total Tagihan Belum Lunas</div>
                          <div className="text-base font-bold font-mono text-emerald-600 dark:text-emerald-400 my-1">
                            Rp 0
                          </div>
                          <div className="text-[10px]" style={previewMutedStyle}>Semua tagihan sudah lunas.</div>
                        </div>
                      )}
                    </div>

                    {/* WiFi / Reboot + Bank / PIN */}
                    {(form.show_wifi_settings ||
                      form.show_reboot_button ||
                      form.show_bank_accounts ||
                      form.allow_pin_change) && (
                      <div
                        className={`grid gap-2.5 ${
                          previewDevice === 'desktop' ? 'grid-cols-2' : 'grid-cols-1'
                        }`}
                      >
                        {(form.show_wifi_settings || form.show_reboot_button) && (
                          <div className="rounded-xl border p-3 space-y-2" style={previewCardStyle}>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 font-semibold">
                                <Router className="h-3.5 w-3.5 text-sky-500" />
                                <span>{form.show_wifi_settings ? 'Pengaturan WiFi & Modem' : 'Kontrol Modem (ONT)'}</span>
                              </div>
                              {form.show_reboot_button && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-black/10 text-[10px] font-medium">
                                  <Power className="h-2.5 w-2.5 text-rose-500" /> Restart Modem
                                </span>
                              )}
                            </div>
                            <div className="rounded-lg border border-black/10 p-2 text-[10px] font-mono space-y-0.5">
                              <div>SSID: <strong>Khalifa-Home</strong> · RX: -18.2 dBm</div>
                              {form.show_reboot_button && (
                                <div style={previewMutedStyle}>Cooldown restart: {form.reboot_cooldown_seconds}d</div>
                              )}
                            </div>
                            {form.show_wifi_settings && (
                              <div className="space-y-1.5 text-[10px]">
                                <div className="rounded-lg border border-black/10 px-2 py-1 opacity-75">SSID Baru</div>
                                <div
                                  className="rounded-lg py-1 text-center text-white font-semibold"
                                  style={{ backgroundColor: themeMeta.swatches.primary }}
                                >
                                  Simpan Pengaturan WiFi
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {(form.show_bank_accounts || form.allow_pin_change) && (
                          <div className="space-y-2.5">
                            {form.show_bank_accounts && (
                              <div className="rounded-xl border p-3 space-y-1.5" style={previewCardStyle}>
                                <div className="flex items-center gap-1.5 font-semibold">
                                  <CreditCard className="h-3.5 w-3.5 text-emerald-500" />
                                  <span>Rekening Pembayaran Resmi</span>
                                </div>
                                <div className="rounded-lg border border-black/10 p-2 flex items-center justify-between">
                                  <div>
                                    <div className="font-semibold">BCA</div>
                                    <div className="font-mono font-bold text-sky-600 dark:text-sky-400">1234567890</div>
                                  </div>
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-black/10 text-[10px]">
                                    <Copy className="h-2.5 w-2.5" /> Salin
                                  </span>
                                </div>
                              </div>
                            )}
                            {form.allow_pin_change && (
                              <div className="rounded-xl border p-3 space-y-1.5" style={previewCardStyle}>
                                <div className="flex items-center gap-1.5 font-semibold">
                                  <ShieldCheck className="h-3.5 w-3.5 text-indigo-500" />
                                  <span>Keamanan PIN Portal</span>
                                </div>
                                <div className="flex items-center gap-1.5 text-[10px]">
                                  <div className="flex-1 rounded-lg border border-black/10 px-2 py-1 opacity-70">Ubah PIN baru</div>
                                  <span
                                    className="px-2 py-1 rounded-lg text-white font-semibold"
                                    style={{ backgroundColor: themeMeta.swatches.primary }}
                                  >
                                    Simpan
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Connected Clients */}
                    {form.show_connected_clients && (
                      <div className="rounded-xl border p-3 space-y-2" style={previewCardStyle}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <Laptop className="h-3.5 w-3.5 text-[#9333EA]" />
                            <span>Perangkat Terhubung ke Modem · 2 Terhubung</span>
                          </div>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-black/10 text-[10px]">
                            <RefreshCw className="h-2.5 w-2.5" /> Perbarui
                          </span>
                        </div>
                        <div className="divide-y divide-black/10 text-[10px] font-mono">
                          <div className="py-1 flex justify-between">
                            <span>iPhone-Budi (WiFi)</span>
                            <span>192.168.1.12 · -54 dBm</span>
                          </div>
                          <div className="py-1 flex justify-between">
                            <span>SmartTV-RuangTamu (LAN)</span>
                            <span>192.168.1.18 · Kabel</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Optional Invoice & Payment History */}
                    {form.show_invoice_history && (
                      <div className="rounded-xl border p-3 space-y-1.5" style={previewCardStyle}>
                        <div className="flex items-center gap-1.5 font-semibold">
                          <Receipt className="h-3.5 w-3.5 text-[#9333EA]" />
                          <span>Daftar Tagihan &amp; Riwayat Pembayaran</span>
                        </div>
                        <div className="text-[10px] font-mono flex justify-between py-1 border-t border-black/10">
                          <span>INV-2026-001 · Des 2026</span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Lunas</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Simulated Footer */}
                  <div
                    className="px-3.5 py-2 border-t text-center text-[10px] flex flex-wrap items-center justify-between gap-2"
                    style={{ ...previewMutedStyle, borderColor: isDarkPreview ? '#2B223D' : '#E9E2F0' }}
                  >
                    <span>{effectiveFooter}</span>
                    <span>WA Bantuan: {effectivePhone}</span>
                  </div>
                </div>
              )}
            </div>
          </Panel>
        </div>
      </div>

      <ConfirmDialog
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        onConfirm={() => resetMutation.mutate()}
        title="Reset Pengaturan Portal Pelanggan?"
        description="Seluruh judul khusus, pesan sambutan, banner pengumuman, pengaturan fitur, dan cooldown restart akan dikembalikan ke bawaan default."
        confirmLabel="Ya, Reset Default"
        variant="danger"
        loading={resetMutation.isPending}
      />
    </div>
  );
}
