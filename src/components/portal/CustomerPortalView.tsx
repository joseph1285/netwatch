import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Info,
  KeyRound,
  Laptop,
  LogOut,
  MessageCircle,
  Power,
  Receipt,
  RefreshCw,
  Router,
  ShieldCheck,
  Smartphone,
  Upload,
  User,
  Wifi,
} from 'lucide-react';
import { formatPeriodeIndo, formatRupiah, formatTanggalIndo } from '../../lib/billingFormat';
import { formatDateTime } from '../../lib/utils';
import { isValidThemePreset } from '../../lib/themes';
import { useAppStore } from '../../store/authStore';
import type { CustomerPortalConfig } from '../billing/PortalEditorSettingsPanel';
import { BillingStatusBadge } from '../billing/BillingStatus';
import { Button, ConfirmDialog, Input, Modal, Panel, Select } from '../ui';
import { PWAInstallButton } from '../PWAInstallButton';
import { PortalIssueReportPage } from './PortalIssueReportPage';

interface PortalBranding {
  billing_title: string;
  isp_name: string;
  isp_address: string;
  isp_phone: string;
  isp_email: string;
  isp_logo_data_url: string;
  footer_text: string;
  auth_mode: 'pin_or_otp' | 'pin_only' | 'otp_only';
  default_theme?: string;
  portal_config?: CustomerPortalConfig;
}

interface PortalMePayload {
  profile: {
    id: number;
    customer_code: string;
    full_name: string;
    whatsapp_number: string;
    address: string;
    area: string;
    due_day: number;
    status: string;
    payment_status: string;
    connection_status: string;
    has_pin: boolean;
    package_name: string | null;
    download_mbps: number | null;
    upload_mbps: number | null;
    package_price: number | null;
    pppoe_username: string | null;
    ip_address: string | null;
  };
  unpaidTotal: number;
  invoices?: Array<{
    id: number;
    invoice_number: string;
    billing_period: string;
    issue_date: string;
    due_date: string;
    total_amount: number;
    paid_amount: number;
    remaining_amount: number;
    status: string;
  }>;
  payments?: Array<{
    id: number;
    payment_number: string;
    paid_at: string;
    payment_method: string;
    total_paid: number;
    status: string;
    cash_account_name: string | null;
  }>;
  bankAccounts: Array<{
    id: number;
    name: string;
    bank_name: string;
    account_type: string;
    account_number: string;
    holder_name: string;
    is_default: number;
  }>;
  ontDevice: {
    device_id: string;
    manufacturer: string;
    model_name: string;
    serial_number: string;
    software_version: string;
    ip_address: string;
    wifi_ssid: string;
    wifi_clients_count?: number | null;
    rx_power: string;
    status: string;
    last_inform_at: string | null;
    last_reboot_at?: string | null;
    last_reboot_status?: string;
  } | null;
  connectedClients: Array<{
    id: string;
    hostName: string;
    ipAddress: string;
    macAddress: string;
    connectionType: string;
    ssid: string;
    rssi: string;
    active: boolean;
  }>;
  connectedClientsCount: number;
  wifiLogs: Array<{
    id: number;
    new_ssid: string;
    status: string;
    error_message: string;
    created_at: string;
  }>;
  openIssueCount?: number;
}

type PortalPageId = 'info' | 'wifi' | 'issues' | 'account';

const DEFAULT_PORTAL_CONFIG: CustomerPortalConfig = {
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

const PORTAL_TOKEN_KEY = 'khalifa_customer_portal_token';

async function portalFetch<T>(url: string, opts: RequestInit = {}, token?: string | null): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((opts.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(url, { ...opts, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { error?: string; message?: string }).error || (data as { message?: string }).message || `HTTP ${resp.status}`);
  }
  return data as T;
}

function AnnouncementBanner({ config }: { config: CustomerPortalConfig }) {
  if (!config.announcement_enabled) return null;
  const title = config.announcement_title.trim();
  const text = config.announcement_text.trim();
  if (!title && !text) return null;

  const toneClass =
    config.announcement_type === 'warning'
      ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-200'
      : config.announcement_type === 'success'
        ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/40 dark:text-emerald-200'
        : 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-700/70 dark:bg-sky-950/40 dark:text-sky-200';

  const Icon =
    config.announcement_type === 'warning'
      ? AlertTriangle
      : config.announcement_type === 'success'
        ? CheckCircle2
        : Info;

  return (
    <div className={`rounded-2xl border px-4 py-3 text-xs flex items-start gap-2.5 ${toneClass}`}>
      <Icon className="h-4 w-4 shrink-0 mt-0.5" />
      <div className="space-y-0.5 min-w-0">
        {title && <div className="font-semibold">{title}</div>}
        {text && <div className="opacity-90 whitespace-pre-line">{text}</div>}
      </div>
    </div>
  );
}

export function CustomerPortalView() {
  const [token, setToken] = useState<string | null>(() =>
    typeof window !== 'undefined' ? window.sessionStorage.getItem(PORTAL_TOKEN_KEY) : null
  );
  const [branding, setBranding] = useState<PortalBranding | null>(null);
  const [meData, setMeData] = useState<PortalMePayload | null>(null);
  const [loadingMe, setLoadingMe] = useState(false);

  // Login Form
  const [phone, setPhone] = useState('');
  const [loginMethod, setLoginMethod] = useState<'pin' | 'otp'>('pin');
  const [credential, setCredential] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // WiFi Form & PIN Update
  const [newSsid, setNewSsid] = useState('');
  const [newWifiPass, setNewWifiPass] = useState('');
  const [wifiNotice, setWifiNotice] = useState('');
  const [wifiErr, setWifiErr] = useState('');
  const [savingWifi, setSavingWifi] = useState(false);

  // Modem Reboot & Connected Clients (GenieACS)
  const [rebootConfirmOpen, setRebootConfirmOpen] = useState(false);
  const [rebooting, setRebooting] = useState(false);
  const [rebootNotice, setRebootNotice] = useState('');
  const [rebootErr, setRebootErr] = useState('');

  const [refreshingClients, setRefreshingClients] = useState(false);
  const [clientsNotice, setClientsNotice] = useState('');
  const [clientsErr, setClientsErr] = useState('');

  const [newPin, setNewPin] = useState('');
  const [pinMsg, setPinMsg] = useState('');
  const [copiedAcc, setCopiedAcc] = useState<string | null>(null);
  const [proofModalOpen, setProofModalOpen] = useState(false);
  const [proofCashAccountId, setProofCashAccountId] = useState('');
  const [proofMethod, setProofMethod] = useState('bank_transfer');
  const [proofAmount, setProofAmount] = useState('');
  const [proofNotes, setProofNotes] = useState('');
  const [proofFileName, setProofFileName] = useState('');
  const [proofDataUrl, setProofDataUrl] = useState('');
  const [proofError, setProofError] = useState('');
  const [proofSuccess, setProofSuccess] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);
  const [activePage, setActivePage] = useState<PortalPageId>('info');
  const [openIssueCount, setOpenIssueCount] = useState(0);

  const syncServerDefaultTheme = useAppStore((s) => s.syncServerDefaultTheme);
  const handleActiveIssueCount = useCallback((count: number) => {
    setOpenIssueCount(count);
  }, []);

  useEffect(() => {
    void portalFetch<PortalBranding>('/api/portal/branding')
      .then((b) => {
        setBranding(b);
        if (b.auth_mode === 'otp_only') setLoginMethod('otp');
        else if (b.auth_mode === 'pin_only') setLoginMethod('pin');
        if (b.default_theme && isValidThemePreset(b.default_theme)) {
          syncServerDefaultTheme(b.default_theme);
        }
      })
      .catch(() => undefined);
  }, [syncServerDefaultTheme]);

  const loadPortalMe = async (activeToken: string) => {
    setLoadingMe(true);
    try {
      const data = await portalFetch<PortalMePayload>('/api/portal/me', {}, activeToken);
      setMeData(data);
      setNewSsid(data.ontDevice?.wifi_ssid || '');
      setOpenIssueCount(Number(data.openIssueCount || 0));
    } catch {
      window.sessionStorage.removeItem(PORTAL_TOKEN_KEY);
      setToken(null);
      setMeData(null);
    } finally {
      setLoadingMe(false);
    }
  };

  useEffect(() => {
    if (token) {
      void loadPortalMe(token);
    }
  }, [token]);

  const handleRequestOtp = async () => {
    setAuthError('');
    setAuthNotice('');
    setSubmitting(true);
    try {
      const res = await portalFetch<{ message: string }>('/api/portal/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ phone }),
      });
      setOtpRequested(true);
      setLoginMethod('otp');
      setAuthNotice(res.message);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal meminta kode OTP');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setSubmitting(true);
    try {
      const res = await portalFetch<{ token: string }>('/api/portal/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone, method: loginMethod, credential }),
      });
      window.sessionStorage.setItem(PORTAL_TOKEN_KEY, res.token);
      setToken(res.token);
      setCredential('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal masuk ke portal');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = () => {
    window.sessionStorage.removeItem(PORTAL_TOKEN_KEY);
    setToken(null);
    setMeData(null);
    setActivePage('info');
    setOpenIssueCount(0);
  };

  const handleUpdateWifi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setWifiErr('');
    setWifiNotice('');
    setSavingWifi(true);
    try {
      const res = await portalFetch<{ ok: boolean; message: string }>(
        '/api/portal/me/wifi',
        {
          method: 'POST',
          body: JSON.stringify({ ssid: newSsid, wifiPassword: newWifiPass || undefined }),
        },
        token
      );
      setWifiNotice(res.message);
      setNewWifiPass('');
      void loadPortalMe(token);
    } catch (err) {
      setWifiErr(err instanceof Error ? err.message : 'Gagal memperbarui WiFi');
    } finally {
      setSavingWifi(false);
    }
  };

  const handleRefreshClients = async () => {
    if (!token) return;
    setClientsErr('');
    setClientsNotice('');
    setRefreshingClients(true);
    try {
      const res = await portalFetch<{
        ok: boolean;
        message: string;
        connectedClients: PortalMePayload['connectedClients'];
        connectedClientsCount: number;
        lastInformAt: string | null;
      }>('/api/portal/me/modem/refresh-clients', { method: 'POST', body: JSON.stringify({}) }, token);
      setMeData((prev) =>
        prev
          ? {
              ...prev,
              connectedClients: res.connectedClients || [],
              connectedClientsCount: Number(res.connectedClientsCount || 0),
              ontDevice: prev.ontDevice
                ? { ...prev.ontDevice, last_inform_at: res.lastInformAt || prev.ontDevice.last_inform_at }
                : null,
            }
          : prev
      );
      setClientsNotice(res.message);
    } catch (err) {
      setClientsErr(err instanceof Error ? err.message : 'Gagal memuat ulang perangkat terhubung dari modem');
    } finally {
      setRefreshingClients(false);
    }
  };

  const handleRebootModem = async () => {
    if (!token) return;
    setRebootErr('');
    setRebootNotice('');
    setRebooting(true);
    try {
      const res = await portalFetch<{ ok: boolean; message: string }>(
        '/api/portal/me/modem/reboot',
        { method: 'POST', body: JSON.stringify({}) },
        token
      );
      setRebootConfirmOpen(false);
      setRebootNotice(res.message);
      void loadPortalMe(token);
    } catch (err) {
      setRebootConfirmOpen(false);
      setRebootErr(err instanceof Error ? err.message : 'Gagal mengirim perintah restart modem');
    } finally {
      setRebooting(false);
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setPinMsg('');
    try {
      const res = await portalFetch<{ message: string }>(
        '/api/portal/me/pin',
        { method: 'POST', body: JSON.stringify({ pin: newPin }) },
        token
      );
      setPinMsg(res.message);
      setNewPin('');
      void loadPortalMe(token);
    } catch (err) {
      setPinMsg(err instanceof Error ? err.message : 'Gagal menyimpan PIN');
    }
  };

  const portalConfig: CustomerPortalConfig = {
    ...DEFAULT_PORTAL_CONFIG,
    ...(branding?.portal_config || {}),
  };
  const ispName = branding?.isp_name || 'Khalifa Network';

  if (!token || !meData) {
    const authMode = branding?.auth_mode || portalConfig.auth_mode || 'pin_or_otp';
    return (
      <div className="min-h-screen bg-[#F7F5FA] dark:bg-[#100C18] text-[#241B32] dark:text-[#F4EFFA] flex flex-col justify-between p-4">
        <div className="max-w-md w-full mx-auto my-auto space-y-5">
          <div className="text-center space-y-2">
            <div className="h-14 w-14 rounded-2xl bg-[#9333EA] border border-[#E9E2F0] dark:border-[#2B223D] mx-auto flex items-center justify-center overflow-hidden shadow-md">
              {branding?.isp_logo_data_url ? (
                <img src={branding.isp_logo_data_url} alt={ispName} className="h-full w-full object-contain bg-white" />
              ) : (
                <Wifi className="h-7 w-7 text-white" />
              )}
            </div>
            <h1 className="text-xl font-bold">{ispName}</h1>
            <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
              {portalConfig.portal_subtitle || DEFAULT_PORTAL_CONFIG.portal_subtitle}
            </p>
          </div>

          <AnnouncementBanner config={portalConfig} />

          <Panel className="p-6 space-y-4">
            {authMode === 'pin_or_otp' && (
              <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-[#F7F5FA] dark:bg-[#140F20] border border-[#E9E2F0] dark:border-[#2B223D] text-xs">
                <button
                  type="button"
                  onClick={() => { setLoginMethod('pin'); setAuthError(''); }}
                  className={`py-2 rounded-md font-medium cursor-pointer transition-colors ${
                    loginMethod === 'pin' ? 'bg-[#9333EA] text-white' : 'text-[#766B83] dark:text-[#B5A8C9]'
                  }`}
                >
                  Masuk dengan PIN
                </button>
                <button
                  type="button"
                  onClick={() => { setLoginMethod('otp'); setAuthError(''); }}
                  className={`py-2 rounded-md font-medium cursor-pointer transition-colors ${
                    loginMethod === 'otp' ? 'bg-[#9333EA] text-white' : 'text-[#766B83] dark:text-[#B5A8C9]'
                  }`}
                >
                  OTP WhatsApp
                </button>
              </div>
            )}

            {authError && (
              <div className="rounded border border-red-300 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
                {authError}
              </div>
            )}
            {authNotice && (
              <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-xs text-emerald-700 dark:text-emerald-300">
                {authNotice}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">Nomor WhatsApp Terdaftar</label>
                <div className="relative">
                  <Smartphone className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <Input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0812xxxxxxxx"
                    className="pl-8"
                    required
                  />
                </div>
              </div>

              {loginMethod === 'otp' && (
                <div className="flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    disabled={submitting || !phone}
                    onClick={() => void handleRequestOtp()}
                  >
                    {otpRequested ? 'Kirim Ulang Kode OTP WhatsApp' : 'Kirim Kode OTP ke WhatsApp'}
                  </Button>
                </div>
              )}

              <div>
                <label className="block mb-1 font-medium">
                  {loginMethod === 'otp' ? 'Kode OTP (6 Digit dari WhatsApp)' : 'PIN / Password Portal'}
                </label>
                <div className="relative">
                  <KeyRound className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <Input
                    type={loginMethod === 'otp' ? 'text' : 'password'}
                    value={credential}
                    onChange={(e) => setCredential(e.target.value)}
                    placeholder={loginMethod === 'otp' ? '123456' : 'Masukkan PIN Anda'}
                    className="pl-8 font-mono"
                    required
                  />
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={submitting || loadingMe}>
                {submitting || loadingMe ? 'Memproses...' : 'Masuk ke Portal Pelanggan'}
              </Button>
            </form>
          </Panel>

          <div className="text-center text-xs text-slate-500">
            Butuh bantuan? Hubungi WA Admin:{' '}
            <span className="font-mono font-semibold">{branding?.isp_phone || '-'}</span>
          </div>
        </div>

        <footer className="text-center text-[11px] text-slate-500 py-3">
          {branding?.footer_text || `${ispName} · Portal Pelanggan`}
        </footer>
      </div>
    );
  }

  const {
    profile,
    unpaidTotal,
    invoices = [],
    payments = [],
    bankAccounts,
    ontDevice,
    connectedClients = [],
    connectedClientsCount = 0,
    wifiLogs,
  } = meData;

  const showModemPanel = portalConfig.show_wifi_settings || portalConfig.show_reboot_button;
  const showWifiPage = showModemPanel || portalConfig.show_connected_clients;
  const showIssuesPage = portalConfig.allow_issue_report !== false;

  const navItems: Array<{
    id: PortalPageId;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'info', label: 'Info Pelanggan', shortLabel: 'Info', icon: Info },
    ...(showWifiPage
      ? [{ id: 'wifi' as PortalPageId, label: 'Pengaturan WiFi', shortLabel: 'WiFi', icon: Wifi }]
      : []),
    ...(showIssuesPage
      ? [
          {
            id: 'issues' as PortalPageId,
            label: 'Lapor Gangguan',
            shortLabel: 'Gangguan',
            icon: AlertCircle,
            badge: openIssueCount > 0 ? openIssueCount : undefined,
          },
        ]
      : []),
    { id: 'account', label: 'Pengaturan Akun', shortLabel: 'Akun', icon: User },
  ];

  const currentPage: PortalPageId = navItems.some((n) => n.id === activePage) ? activePage : 'info';

  const authModeLabel =
    (branding?.auth_mode || portalConfig.auth_mode) === 'pin_only'
      ? 'Hanya PIN Portal'
      : (branding?.auth_mode || portalConfig.auth_mode) === 'otp_only'
        ? 'Hanya OTP WhatsApp'
        : 'PIN atau OTP WhatsApp';

  const supportWaNumber = (portalConfig.support_whatsapp || branding?.isp_phone || '')
    .replace(/[^0-9]/g, '')
    .replace(/^0/, '62');

  return (
    <div className="min-h-screen bg-[#F7F5FA] dark:bg-[#100C18] text-[#241B32] dark:text-[#F4EFFA] flex flex-col">
      <header className="nw-topbar sticky top-0 z-30 bg-white/95 dark:bg-[#181226]/95 backdrop-blur-md border-b border-[#E9E2F0] dark:border-[#2B223D]">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-[#9333EA] flex items-center justify-center overflow-hidden shrink-0">
              {branding?.isp_logo_data_url ? (
                <img src={branding.isp_logo_data_url} alt={ispName} className="h-full w-full object-contain bg-white" />
              ) : (
                <Wifi className="h-5 w-5 text-white" />
              )}
            </div>
            <div className="min-w-0 leading-tight">
              <div className="nw-topbar-title font-bold text-sm text-[#241B32] dark:text-[#F4EFFA] truncate">{ispName}</div>
              <div className="nw-topbar-muted text-[11px] text-[#766B83] dark:text-[#9D8FB5] truncate">Portal Pelanggan · {profile.customer_code}</div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <Button variant="secondary" size="sm" onClick={handleLogout} className="nw-topbar-btn hidden sm:inline-flex">
              <LogOut className="h-3.5 w-3.5" /> Keluar
            </Button>
          </div>
        </div>

        {/* Desktop / Tablet Horizontal Navigation */}
        <div className="hidden md:block border-t border-[#F0EBF5] dark:border-[#241B38]">
          <nav className="max-w-5xl mx-auto px-4 flex items-center gap-1" aria-label="Menu Portal Pelanggan">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = currentPage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActivePage(item.id)}
                  className={`relative inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold transition-colors cursor-pointer border-b-2 ${
                    active
                      ? 'border-[#9333EA] text-[#7E22CE] dark:text-[#E9D5FF]'
                      : 'border-transparent text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                  {item.badge !== undefined && (
                    <span className="ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-rose-500 text-white leading-none">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-6 pb-24 md:pb-6 space-y-5">
        {/* --- PAGE 1: INFO PELANGGAN --- */}
        {currentPage === 'info' && (
          <>
            <AnnouncementBanner config={portalConfig} />

            {portalConfig.welcome_message.trim() && (
              <Panel className="px-4 py-3 text-xs text-[#241B32] dark:text-[#F4EFFA]">
                {portalConfig.welcome_message.trim()}
              </Panel>
            )}

            {/* Account Overview + Billing Summary */}
            <div className={`grid grid-cols-1 ${portalConfig.show_billing_summary ? 'md:grid-cols-3' : ''} gap-4`}>
              <Panel className={`p-5 space-y-3 ${portalConfig.show_billing_summary ? 'md:col-span-2' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-base font-bold">{profile.full_name}</div>
                    <div className="text-xs text-[#766B83] dark:text-[#9D8FB5] font-mono">
                      {profile.whatsapp_number} · {profile.area}
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <BillingStatusBadge status={profile.status} />
                    <BillingStatusBadge status={profile.connection_status} />
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-3 border-t border-[#F0EBF5] dark:border-[#241B38] text-xs">
                  <div>
                    <span className="text-[#766B83] dark:text-[#9D8FB5] block">Paket Aktif</span>
                    <span className="font-semibold">{profile.package_name || '-'}</span>
                  </div>
                  <div>
                    <span className="text-[#766B83] dark:text-[#9D8FB5] block">Biaya Bulanan</span>
                    <span className="font-mono font-semibold">{formatRupiah(profile.package_price || 0)}</span>
                  </div>
                  <div>
                    <span className="text-[#766B83] dark:text-[#9D8FB5] block">Jatuh Tempo</span>
                    <span className="font-mono">Setiap Tanggal {profile.due_day}</span>
                  </div>
                </div>
                {profile.address && (
                  <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] pt-2 border-t border-[#F0EBF5] dark:border-[#241B38]">
                    Alamat: {profile.address}
                  </div>
                )}
              </Panel>

              {portalConfig.show_billing_summary && (
                <Panel className="p-5 flex flex-col justify-between">
                  <div className="text-xs text-[#766B83] dark:text-[#9D8FB5]">Total Tagihan Belum Lunas</div>
                  <div
                    className={`text-2xl font-bold font-mono tabular-nums my-2 ${
                      unpaidTotal > 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {formatRupiah(unpaidTotal)}
                  </div>
                  <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                    {unpaidTotal > 0
                      ? 'Segera selesaikan pembayaran sebelum jatuh tempo.'
                      : 'Semua tagihan sudah lunas.'}
                  </div>
                </Panel>
              )}
            </div>

            {/* Compact Modem Summary + Quick Actions */}
            {(showWifiPage || showIssuesPage) && (
              <Panel className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    <Router className="h-4 w-4 text-sky-500 shrink-0" />
                    <span>Ringkasan Modem / ONT</span>
                    {ontDevice && <BillingStatusBadge status={ontDevice.status} />}
                  </div>
                  {ontDevice ? (
                    <div className="text-xs text-[#766B83] dark:text-[#9D8FB5] font-mono flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>SSID: <strong className="text-[#241B32] dark:text-[#F4EFFA]">{ontDevice.wifi_ssid || '-'}</strong></span>
                      <span>RX: <strong className="text-[#241B32] dark:text-[#F4EFFA]">{ontDevice.rx_power || '-'}</strong></span>
                      {portalConfig.show_connected_clients && (
                        <span>Perangkat: <strong className="text-[#241B32] dark:text-[#F4EFFA]">{connectedClientsCount}</strong></span>
                      )}
                    </div>
                  ) : (
                    <div className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
                      Modem belum tertaut dengan GenieACS. Anda tetap dapat melapor jika ada kendala.
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {showWifiPage && (
                    <Button type="button" size="sm" onClick={() => setActivePage('wifi')}>
                      <Wifi className="h-3.5 w-3.5" /> Pengaturan WiFi
                    </Button>
                  )}
                  {showIssuesPage && (
                    <Button type="button" variant="secondary" size="sm" onClick={() => setActivePage('issues')}>
                      <AlertCircle className="h-3.5 w-3.5 text-rose-500" />
                      Lapor Gangguan
                      {openIssueCount > 0 && (
                        <span className="ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-rose-500 text-white leading-none">
                          {openIssueCount}
                        </span>
                      )}
                    </Button>
                  )}
                </div>
              </Panel>
            )}

            {/* Official Bank Accounts */}
            {portalConfig.show_bank_accounts && (
              <Panel className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <CreditCard className="h-4 w-4 text-emerald-500" />
                    Rekening Pembayaran Resmi {ispName}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const defAcc = bankAccounts[0];
                      const suggestedAmount =
                        Number(meData?.unpaidTotal || 0) > 0
                          ? Number(meData?.unpaidTotal || 0)
                          : Number(meData?.profile?.package_price || 0);
                      setProofCashAccountId(defAcc ? String(defAcc.id) : '');
                      const lowerName = `${defAcc?.bank_name || ''} ${defAcc?.name || ''}`.toLowerCase();
                      const suggestedMethod = lowerName.includes('dana')
                        ? 'dana'
                        : lowerName.includes('seabank') || lowerName.includes('sea bank')
                          ? 'seabank'
                          : defAcc?.account_type === 'qris'
                            ? 'qris'
                            : 'bank_transfer';
                      setProofMethod(suggestedMethod);
                      setProofAmount(suggestedAmount > 0 ? String(Math.round(suggestedAmount)) : '');
                      setProofNotes('');
                      setProofFileName('');
                      setProofDataUrl('');
                      setProofError('');
                      setProofSuccess('');
                      setProofModalOpen(true);
                    }}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload Bukti Transfer
                  </Button>
                </div>
                {proofSuccess && (
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:border-emerald-700/60 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>{proofSuccess}</span>
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {bankAccounts.map((b) => (
                    <div
                      key={b.id}
                      className="p-3 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate flex items-center gap-1.5">
                          <span className="truncate">{b.bank_name || b.name}</span>
                          {b.account_type && (
                            <span className="text-[10px] font-mono uppercase text-[#7E22CE] dark:text-[#D8B4FE] bg-[#F3E8FF] dark:bg-[#9333EA]/20 px-1.5 py-0.5 rounded">
                              {b.account_type}
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-sm font-bold text-sky-600 dark:text-sky-400">
                          {b.account_number}
                        </div>
                        <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] truncate">
                          a.n. {b.holder_name}
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard?.writeText(b.account_number);
                          setCopiedAcc(b.account_number);
                          setTimeout(() => setCopiedAcc(null), 2000);
                        }}
                      >
                        {copiedAcc === b.account_number ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedAcc === b.account_number ? 'Disalin' : 'Salin'}
                      </Button>
                    </div>
                  ))}
                  {bankAccounts.length === 0 && (
                    <div className="text-[#766B83] dark:text-[#9D8FB5]">
                      Hubungi admin untuk informasi pembayaran.
                    </div>
                  )}
                </div>
              </Panel>
            )}

            {/* Optional Invoice & Payment History */}
            {portalConfig.show_invoice_history && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Panel className="overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center gap-2 font-semibold text-sm">
                    <Receipt className="h-4 w-4 text-[#9333EA]" />
                    Daftar Tagihan (Invoice)
                  </div>
                  {invoices.length === 0 ? (
                    <div className="p-5 text-xs text-center text-[#766B83] dark:text-[#9D8FB5]">
                      Belum ada data tagihan.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5]">
                            <th className="py-2 px-4 text-left font-semibold">Invoice / Periode</th>
                            <th className="py-2 px-3 text-right font-semibold">Tagihan</th>
                            <th className="py-2 px-4 text-right font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                          {invoices.map((inv) => (
                            <tr key={inv.id}>
                              <td className="py-2 px-4">
                                <div className="font-mono font-semibold">{inv.invoice_number}</div>
                                <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                                  {formatPeriodeIndo(inv.billing_period)} · Tempo {formatTanggalIndo(inv.due_date)}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                                {formatRupiah(inv.total_amount)}
                              </td>
                              <td className="py-2 px-4 text-right">
                                <BillingStatusBadge status={inv.status} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Panel>

                <Panel className="overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center gap-2 font-semibold text-sm">
                    <CreditCard className="h-4 w-4 text-emerald-500" />
                    Riwayat Pembayaran
                  </div>
                  {payments.length === 0 ? (
                    <div className="p-5 text-xs text-center text-[#766B83] dark:text-[#9D8FB5]">
                      Belum ada riwayat pembayaran.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5]">
                            <th className="py-2 px-4 text-left font-semibold">Kwitansi</th>
                            <th className="py-2 px-3 text-left font-semibold">Metode</th>
                            <th className="py-2 px-4 text-right font-semibold">Nominal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                          {payments.map((pay) => (
                            <tr key={pay.id}>
                              <td className="py-2 px-4">
                                <div className="font-mono font-semibold">{pay.payment_number}</div>
                                <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                                  {formatTanggalIndo(pay.paid_at)}
                                </div>
                              </td>
                              <td className="py-2 px-3">{pay.cash_account_name || pay.payment_method}</td>
                              <td className="py-2 px-4 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                                {formatRupiah(pay.total_paid)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Panel>
              </div>
            )}
          </>
        )}

        {/* --- PAGE 2: PENGATURAN WIFI --- */}
        {currentPage === 'wifi' && showWifiPage && (
          <div className="space-y-5">
            {showModemPanel && (
              <Panel className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <Router className="h-4 w-4 text-sky-500" />
                    {portalConfig.show_wifi_settings ? 'Pengaturan WiFi & Modem (ONT)' : 'Kontrol Modem (ONT)'}
                  </div>
                  <div className="flex items-center gap-2">
                    {ontDevice && <BillingStatusBadge status={ontDevice.status} />}
                    {ontDevice && portalConfig.show_reboot_button && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setRebootErr('');
                          setRebootNotice('');
                          setRebootConfirmOpen(true);
                        }}
                        disabled={rebooting}
                      >
                        <Power className="h-3.5 w-3.5 text-rose-500" /> Restart Modem
                      </Button>
                    )}
                  </div>
                </div>

                {ontDevice ? (
                  <>
                    <div className="rounded-xl bg-[#FAF8FC] dark:bg-[#140F20] border border-[#E9E2F0] dark:border-[#2B223D] p-3.5 text-xs space-y-1 font-mono">
                      <div>Model: {ontDevice.manufacturer} {ontDevice.model_name}</div>
                      <div>Serial: {ontDevice.serial_number || ontDevice.device_id}</div>
                      <div>SSID Aktif: <strong>{ontDevice.wifi_ssid || '-'}</strong> · Optik RX: {ontDevice.rx_power || '-'}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                        {portalConfig.show_connected_clients && (
                          <>
                            Perangkat Terhubung: <strong>{connectedClientsCount}</strong>
                            {ontDevice.last_inform_at ? ' · ' : ''}
                          </>
                        )}
                        {ontDevice.last_inform_at ? `Sync: ${formatDateTime(ontDevice.last_inform_at)}` : ''}
                      </div>
                    </div>

                    {rebootNotice && (
                      <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                        {rebootNotice}
                      </div>
                    )}
                    {rebootErr && (
                      <div className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/30 p-2.5 text-xs text-red-700 dark:text-red-300">
                        {rebootErr}
                      </div>
                    )}

                    {portalConfig.show_wifi_settings && (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
                        <div className="space-y-3">
                          {wifiNotice && (
                            <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                              {wifiNotice}
                            </div>
                          )}
                          {wifiErr && (
                            <div className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/30 p-2.5 text-xs text-red-700 dark:text-red-300">
                              {wifiErr}
                            </div>
                          )}

                          <form onSubmit={handleUpdateWifi} className="space-y-3 text-xs">
                            <div>
                              <label className="block mb-1 font-medium">Nama WiFi (SSID Baru)</label>
                              <Input
                                value={newSsid}
                                onChange={(e) => setNewSsid(e.target.value)}
                                maxLength={32}
                                placeholder="Contoh: Khalifa-Home"
                                required
                              />
                            </div>
                            <div>
                              <label className="block mb-1 font-medium">
                                Password WiFi Baru (8–63 karakter, kosongkan jika hanya ganti nama)
                              </label>
                              <Input
                                type="password"
                                value={newWifiPass}
                                onChange={(e) => setNewWifiPass(e.target.value)}
                                placeholder="Minimal 8 karakter"
                              />
                            </div>
                            <p className="text-[11px] text-amber-600 dark:text-amber-400">
                              Perhatian: Setelah disimpan, perangkat HP/laptop yang tersambung ke WiFi Anda akan terputus sebentar dan perlu menghubungkan ulang dengan SSID/password baru.
                            </p>
                            <Button type="submit" size="sm" disabled={savingWifi || !newSsid}>
                              <Wifi className="h-3.5 w-3.5" /> {savingWifi ? 'Mengirim ke ONT...' : 'Simpan Pengaturan WiFi'}
                            </Button>
                          </form>
                        </div>

                        <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] p-4 space-y-2 text-xs">
                          <div className="font-semibold">Riwayat Perubahan WiFi Terakhir</div>
                          {wifiLogs.length === 0 ? (
                            <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                              Belum ada riwayat perubahan WiFi.
                            </div>
                          ) : (
                            <div className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                              {wifiLogs.slice(0, 6).map((l) => (
                                <div key={l.id} className="py-2 flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="font-mono font-semibold truncate">{l.new_ssid}</div>
                                    <div className="text-[10px] text-[#766B83] dark:text-[#9D8FB5] font-mono">
                                      {formatDateTime(l.created_at)}
                                    </div>
                                  </div>
                                  <BillingStatusBadge status={l.status} />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="py-6 text-xs text-[#766B83] dark:text-[#9D8FB5]">
                    Perangkat ONT/Router Anda belum tertaut dengan GenieACS. Silakan hubungi teknisi/admin {ispName} untuk pengaitan perangkat.
                  </div>
                )}
              </Panel>
            )}

            {portalConfig.show_connected_clients && (
              <Panel className="overflow-hidden">
                <div className="px-5 py-4 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Laptop className="h-4 w-4 text-[#9333EA]" />
                      <h3 className="font-semibold text-sm">Perangkat Terhubung ke Modem</h3>
                      {ontDevice && (
                        <span className="font-mono tabular-nums text-xs font-semibold text-[#16A34A] dark:text-emerald-400">
                          · {connectedClientsCount} Terhubung
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
                      Daftar perangkat yang terhubung via WiFi atau kabel LAN berdasarkan data GenieACS modem Anda
                    </p>
                  </div>

                  {ontDevice && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleRefreshClients()}
                      disabled={refreshingClients}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${refreshingClients ? 'animate-spin' : ''}`} />
                      {refreshingClients ? 'Memperbarui...' : 'Perbarui dari Modem'}
                    </Button>
                  )}
                </div>

                {(clientsNotice || clientsErr) && (
                  <div className="px-5 pt-3">
                    {clientsNotice && (
                      <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                        {clientsNotice}
                      </div>
                    )}
                    {clientsErr && (
                      <div className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/30 p-2.5 text-xs text-red-700 dark:text-red-300">
                        {clientsErr}
                      </div>
                    )}
                  </div>
                )}

                {!ontDevice ? (
                  <div className="p-6 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                    Perangkat ONT/Router Anda belum tertaut dengan GenieACS. Silakan hubungi teknisi/admin {ispName}.
                  </div>
                ) : connectedClients.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#766B83] dark:text-[#9D8FB5] space-y-1">
                    {connectedClientsCount > 0 ? (
                      <div>
                        Modem melaporkan <strong className="font-mono">{connectedClientsCount}</strong> perangkat WiFi terhubung, namun detail nama/IP perangkat belum tersedia dari firmware modem.
                      </div>
                    ) : (
                      <div>Belum ada perangkat terhubung yang tercatat. Tekan tombol <strong>Perbarui dari Modem</strong> untuk membaca daftar terbaru.</div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5]">
                            <th className="py-2.5 px-4 text-left font-semibold">Nama Perangkat</th>
                            <th className="py-2.5 px-3 text-left font-semibold">IP Address</th>
                            <th className="py-2.5 px-3 text-left font-semibold">MAC Address</th>
                            <th className="py-2.5 px-3 text-left font-semibold">Koneksi</th>
                            <th className="py-2.5 px-4 text-right font-semibold">Sinyal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                          {connectedClients.map((client) => (
                            <tr key={client.id} className="hover:bg-[#FAF7FD] dark:hover:bg-[#201733]">
                              <td className="py-2.5 px-4 font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                                {client.hostName || 'Perangkat Terhubung'}
                                {client.ssid && (
                                  <span className="ml-2 text-[11px] font-normal text-[#766B83] dark:text-[#9D8FB5]">
                                    ({client.ssid})
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 font-mono tabular-nums">{client.ipAddress || '-'}</td>
                              <td className="py-2.5 px-3 font-mono text-[#766B83] dark:text-[#9D8FB5]">{client.macAddress || '-'}</td>
                              <td className="py-2.5 px-3">{client.connectionType}</td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#766B83] dark:text-[#9D8FB5]">
                                {client.rssi ? `${client.rssi} dBm` : '-'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="md:hidden divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                      {connectedClients.map((client) => (
                        <div key={client.id} className="p-3.5 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold truncate">{client.hostName || 'Perangkat Terhubung'}</span>
                            <span className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] shrink-0">
                              {client.connectionType}
                            </span>
                          </div>
                          <div className="flex items-center justify-between font-mono text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                            <span>{client.ipAddress || '-'}</span>
                            <span>{client.macAddress || '-'}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </Panel>
            )}
          </div>
        )}

        {/* --- PAGE 3: LAPOR GANGGUAN --- */}
        {currentPage === 'issues' && showIssuesPage && token && (
          <PortalIssueReportPage
            token={token}
            defaultPhone={profile.whatsapp_number}
            connectionStatus={profile.connection_status}
            ontStatus={ontDevice?.status || null}
            rxPower={ontDevice?.rx_power || null}
            portalFetch={portalFetch}
            onActiveCountChange={handleActiveIssueCount}
          />
        )}

        {/* --- PAGE 4: PENGATURAN AKUN --- */}
        {currentPage === 'account' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <Panel className="p-5 space-y-4">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <User className="h-4 w-4 text-[#9333EA]" />
                <span>Informasi Akun Portal</span>
              </div>
              <div className="divide-y divide-[#F0EBF5] dark:divide-[#241B38] text-xs">
                <div className="py-2.5 flex justify-between gap-3">
                  <span className="text-[#766B83] dark:text-[#9D8FB5]">Nama Pelanggan</span>
                  <span className="font-semibold text-right">{profile.full_name}</span>
                </div>
                <div className="py-2.5 flex justify-between gap-3">
                  <span className="text-[#766B83] dark:text-[#9D8FB5]">ID Pelanggan</span>
                  <span className="font-mono font-semibold">{profile.customer_code}</span>
                </div>
                <div className="py-2.5 flex justify-between gap-3">
                  <span className="text-[#766B83] dark:text-[#9D8FB5]">Nomor WhatsApp</span>
                  <span className="font-mono">{profile.whatsapp_number || '-'}</span>
                </div>
                <div className="py-2.5 flex justify-between gap-3">
                  <span className="text-[#766B83] dark:text-[#9D8FB5]">Area / Wilayah</span>
                  <span>{profile.area || '-'}</span>
                </div>
                <div className="py-2.5 flex justify-between gap-3">
                  <span className="text-[#766B83] dark:text-[#9D8FB5]">Metode Login</span>
                  <span className="font-medium">{authModeLabel}</span>
                </div>
                <div className="py-2.5 flex justify-between gap-3">
                  <span className="text-[#766B83] dark:text-[#9D8FB5]">Status PIN</span>
                  <span className={profile.has_pin ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
                    {profile.has_pin ? 'PIN Sudah Aktif' : 'Belum Diatur'}
                  </span>
                </div>
              </div>
            </Panel>

            <div className="space-y-4">
              {portalConfig.allow_pin_change && (
                <Panel className="p-5 space-y-3">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <ShieldCheck className="h-4 w-4 text-indigo-500" />
                    <span>{profile.has_pin ? 'Ubah PIN Portal Pelanggan' : 'Buat PIN Login Cepat'}</span>
                  </div>
                  <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
                    Gunakan PIN 4–20 karakter agar Anda dapat masuk ke portal lebih cepat tanpa menunggu OTP.
                  </p>
                  <form onSubmit={handleSavePin} className="space-y-3 text-xs">
                    <Input
                      type="password"
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value)}
                      placeholder={profile.has_pin ? 'Masukkan PIN baru (4-20 karakter)' : 'Buat PIN login baru'}
                      className="font-mono"
                    />
                    <Button type="submit" size="sm" disabled={newPin.trim().length < 4}>
                      <KeyRound className="h-3.5 w-3.5" /> Simpan PIN
                    </Button>
                  </form>
                  {pinMsg && <div className="text-xs text-emerald-600 dark:text-emerald-400">{pinMsg}</div>}
                </Panel>
              )}

              <Panel className="p-5 space-y-3">
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <MessageCircle className="h-4 w-4 text-emerald-500" />
                  <span>Bantuan &amp; Layanan Pelanggan</span>
                </div>
                <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
                  Butuh bantuan admin terkait tagihan, perubahan paket, atau kendala lainnya?
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {supportWaNumber && (
                    <a
                      href={`https://wa.me/${supportWaNumber}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      Hubungi CS via WhatsApp
                      <ArrowRight className="h-3.5 w-3.5" />
                    </a>
                  )}
                  <Button type="button" variant="secondary" size="sm" onClick={handleLogout}>
                    <LogOut className="h-3.5 w-3.5 text-rose-500" /> Keluar dari Akun
                  </Button>
                </div>
              </Panel>
            </div>
          </div>
        )}
      </main>

      <ConfirmDialog
        open={rebootConfirmOpen}
        onClose={() => setRebootConfirmOpen(false)}
        onConfirm={() => void handleRebootModem()}
        title="Restart Modem / ONT"
        description="Yakin ingin me-restart modem sekarang? Koneksi internet dan WiFi Anda akan terputus sementara sekitar 1–3 menit saat perangkat menyala ulang."
        confirmLabel="Ya, Restart Modem"
        variant="danger"
        loading={rebooting}
      />

      <Modal
        open={proofModalOpen}
        onClose={() => setProofModalOpen(false)}
        title="Upload Bukti Transfer Pembayaran"
        subtitle="Bukti yang dikirim akan masuk ke antrean verifikasi admin."
        size="md"
      >
        <form
          className="space-y-3 text-xs"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!token) return;
            setProofError('');
            const numAmount = Math.round(Number(proofAmount || 0));
            if (!Number.isFinite(numAmount) || numAmount <= 0) {
              setProofError('Masukkan nominal transfer yang valid (lebih dari Rp 0).');
              return;
            }
            if (!proofDataUrl) {
              setProofError('Pilih file foto bukti transfer (PNG/JPG/WEBP) terlebih dahulu.');
              return;
            }
            setUploadingProof(true);
            try {
              const res = await portalFetch<{ ok: boolean; message: string }>(
                '/api/portal/me/payments/proof',
                {
                  method: 'POST',
                  body: JSON.stringify({
                    cashAccountId: proofCashAccountId ? Number(proofCashAccountId) : undefined,
                    paymentMethod: proofMethod,
                    amount: numAmount,
                    notes: proofNotes.trim() || undefined,
                    proofFileName,
                    proofDataUrl,
                  }),
                },
                token
              );
              setProofSuccess(res.message || 'Bukti pembayaran berhasil dikirim.');
              setProofModalOpen(false);
              await loadPortalMe(token);
            } catch (err) {
              setProofError(err instanceof Error ? err.message : 'Gagal mengirim bukti pembayaran.');
            } finally {
              setUploadingProof(false);
            }
          }}
        >
          {proofError && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 dark:border-rose-700/60 dark:bg-rose-950/40 px-3 py-2 text-rose-700 dark:text-rose-200">
              {proofError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold">Rekening / E-Wallet Tujuan</label>
              <Select
                value={proofCashAccountId}
                onChange={(e) => {
                  const idVal = e.target.value;
                  setProofCashAccountId(idVal);
                  const chosen = bankAccounts.find((a) => String(a.id) === idVal);
                  if (chosen) {
                    const lower = `${chosen.bank_name || ''} ${chosen.name || ''}`.toLowerCase();
                    if (lower.includes('dana')) setProofMethod('dana');
                    else if (lower.includes('seabank') || lower.includes('sea bank')) setProofMethod('seabank');
                    else if (chosen.account_type === 'qris') setProofMethod('qris');
                  }
                }}
              >
                {bankAccounts.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.bank_name || b.name} ({b.account_number})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-semibold">Metode Pembayaran</label>
              <Select value={proofMethod} onChange={(e) => setProofMethod(e.target.value)}>
                <option value="bank_transfer">Transfer Bank</option>
                <option value="dana">DANA</option>
                <option value="seabank">SeaBank</option>
                <option value="qris">QRIS</option>
                <option value="va">Virtual Account</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="block mb-1 font-semibold">Nominal Transfer (Rp) *</label>
            <Input
              type="number"
              min={1}
              value={proofAmount}
              onChange={(e) => setProofAmount(e.target.value)}
              placeholder="Contoh: 150000"
              required
            />
          </div>
          <div>
            <label className="block mb-1 font-semibold">Foto Bukti Transfer (PNG/JPG/WEBP, maks. 2.5 MB) *</label>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) {
                  setProofFileName('');
                  setProofDataUrl('');
                  return;
                }
                if (file.size > 2.5 * 1024 * 1024) {
                  setProofError('Ukuran gambar terlalu besar. Maksimal 2.5 MB.');
                  e.target.value = '';
                  return;
                }
                setProofError('');
                setProofFileName(file.name);
                const reader = new FileReader();
                reader.onload = () => {
                  if (typeof reader.result === 'string') setProofDataUrl(reader.result);
                };
                reader.readAsDataURL(file);
              }}
              className="block w-full text-xs text-[#241B32] dark:text-[#F4EFFA] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#F3E8FF] file:text-[#7E22CE] dark:file:bg-[#9333EA]/20 dark:file:text-[#E9D5FF] file:font-semibold file:cursor-pointer"
            />
            {proofDataUrl && (
              <div className="mt-2 rounded-xl overflow-hidden border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] p-2">
                <img
                  src={proofDataUrl}
                  alt="Preview bukti transfer"
                  className="max-h-40 mx-auto rounded-lg object-contain"
                />
              </div>
            )}
          </div>
          <div>
            <label className="block mb-1 font-semibold">Catatan (Opsional)</label>
            <Input
              value={proofNotes}
              onChange={(e) => setProofNotes(e.target.value)}
              placeholder="Misal: Transfer a.n. Budi, tagihan bulan ini"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D]">
            <Button type="button" variant="ghost" size="sm" onClick={() => setProofModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" size="sm" disabled={uploadingProof}>
              <Upload className="h-3.5 w-3.5" />
              {uploadingProof ? 'Mengirim...' : 'Kirim Bukti Pembayaran'}
            </Button>
          </div>
        </form>
      </Modal>

      <footer className="text-center text-[11px] text-[#766B83] dark:text-[#9D8FB5] py-3 pb-20 md:pb-3 border-t border-[#E9E2F0] dark:border-[#2B223D]">
        <div className="max-w-5xl mx-auto px-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <span>{branding?.footer_text || `${ispName} · Portal Pelanggan`}</span>
          {branding?.isp_phone && (
            <span>
              WA Bantuan: <span className="font-mono font-semibold">{branding.isp_phone}</span>
            </span>
          )}
        </div>
      </footer>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#181226]/95 backdrop-blur-md border-t border-[#E9E2F0] dark:border-[#2B223D] px-1 py-1.5"
        aria-label="Navigasi Bawah Portal Pelanggan"
      >
        <div className={`grid gap-1 ${navItems.length === 4 ? 'grid-cols-4' : navItems.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = currentPage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'text-[#7E22CE] dark:text-[#E9D5FF] bg-[#F3E8FF]/70 dark:bg-[#9333EA]/20'
                    : 'text-[#766B83] dark:text-[#9D8FB5]'
                }`}
              >
                <span className="relative">
                  <Icon className="h-4 w-4" />
                  {item.badge !== undefined && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[14px] h-[14px] px-0.5 rounded-full text-[9px] font-mono bg-rose-500 text-white flex items-center justify-center leading-none">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
