import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAppStore } from '../../store/authStore';
import { Button, Input, Panel, Select, useToast } from '../ui';
import { OntRemoteModal } from './OntRemoteModal';

interface OntGatewaySettings {
  enabled: boolean;
  mode: 'socks5' | 'direct';
  socks_host: string;
  socks_port: number;
  socks_username: string;
  has_socks_password: boolean;
  allowed_server_ip: string;
  default_protocol: 'http' | 'https';
  default_port: number;
  default_https_port: number;
  allowed_cidrs: string;
  session_ttl_minutes: number;
  allow_insecure_tls: boolean;
  timeout_ms: number;
  last_test_at: string | null;
  last_test_status: string;
  last_test_message: string;
}

interface OntGatewaySessionItem {
  token: string;
  label: string;
  username: string;
  targetIp: string;
  port: number;
  protocol: 'http' | 'https';
  createdAt: string;
  expiresAt: string;
  hits: number;
}

interface CustomerRow {
  id: number;
  customer_code: string;
  full_name: string;
  pppoe_username?: string;
  ip_address?: string;
  mac_address?: string;
  router_name?: string;
}

interface TestResult {
  ok: boolean;
  durationMs: number;
  message: string;
}

const DEFAULT_FORM = {
  enabled: false,
  mode: 'socks5' as 'socks5' | 'direct',
  socks_host: '',
  socks_port: 1080,
  socks_username: '',
  socks_password: '',
  clear_socks_password: false,
  allowed_server_ip: '172.16.16.15',
  default_protocol: 'http' as 'http' | 'https',
  default_port: 80,
  default_https_port: 443,
  allowed_cidrs: '10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10',
  session_ttl_minutes: 30,
  allow_insecure_tls: true,
  timeout_ms: 12000,
};

function formatRemaining(expiresAt: string): string {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return 'Kedaluwarsa';
  const totalSec = Math.floor(diffMs / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return min > 0 ? `${min} mnt ${sec} dtk` : `${sec} dtk`;
}

export const OntGatewayView: React.FC = () => {
  const token = useAppStore((s) => s.token);
  const user = useAppStore((s) => s.user);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canManage = Boolean(
    user?.roles?.includes('super_admin') || user?.permissions?.includes('settings:manage')
  );

  const [form, setForm] = useState(DEFAULT_FORM);
  const [formInitialized, setFormInitialized] = useState(false);
  const [testTargetIp, setTestTargetIp] = useState('');
  const [testTargetPort, setTestTargetPort] = useState('80');
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);

  const [quickIp, setQuickIp] = useState('');
  const [quickProtocol, setQuickProtocol] = useState<'http' | 'https'>('http');
  const [quickPort, setQuickPort] = useState('80');
  const [customerSearch, setCustomerSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [remoteTarget, setRemoteTarget] = useState<{
    open: boolean;
    ip: string;
    label?: string;
    protocol: 'http' | 'https';
    port: number;
  }>({ open: false, ip: '', protocol: 'http', port: 80 });

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(customerSearch.trim()), 250);
    return () => clearTimeout(t);
  }, [customerSearch]);

  const settingsQuery = useQuery({
    queryKey: ['ont-gateway-settings'],
    enabled: Boolean(token),
    queryFn: () => apiFetch<OntGatewaySettings>('/api/billing/ont-gateway/settings'),
  });

  useEffect(() => {
    if (settingsQuery.data && !formInitialized) {
      const s = settingsQuery.data;
      setForm({
        enabled: s.enabled,
        mode: s.mode,
        socks_host: s.socks_host,
        socks_port: s.socks_port,
        socks_username: s.socks_username,
        socks_password: '',
        clear_socks_password: false,
        allowed_server_ip: s.allowed_server_ip || '172.16.16.15',
        default_protocol: s.default_protocol,
        default_port: s.default_port,
        default_https_port: s.default_https_port,
        allowed_cidrs: s.allowed_cidrs,
        session_ttl_minutes: s.session_ttl_minutes,
        allow_insecure_tls: s.allow_insecure_tls,
        timeout_ms: s.timeout_ms,
      });
      setQuickProtocol(s.default_protocol);
      setQuickPort(String(s.default_protocol === 'https' ? s.default_https_port : s.default_port));
      setFormInitialized(true);
    }
  }, [settingsQuery.data, formInitialized]);

  const sessionsQuery = useQuery({
    queryKey: ['ont-gateway-sessions'],
    enabled: Boolean(token),
    refetchInterval: 10_000,
    queryFn: () =>
      apiFetch<{ items: OntGatewaySessionItem[] }>('/api/billing/ont-gateway/sessions'),
  });

  const customersQuery = useQuery({
    queryKey: ['ont-gateway-customers', debouncedSearch],
    enabled: Boolean(token),
    queryFn: () =>
      apiFetch<{ items: CustomerRow[] }>(
        `/api/billing/customers?limit=50&search=${encodeURIComponent(debouncedSearch)}`
      ),
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch<OntGatewaySettings>('/api/billing/ont-gateway/settings', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: form.enabled,
          mode: form.mode,
          socks_host: form.socks_host.trim(),
          socks_port: Number(form.socks_port || 1080),
          socks_username: form.socks_username.trim(),
          socks_password: form.socks_password || undefined,
          clear_socks_password: form.clear_socks_password || undefined,
          allowed_server_ip: form.allowed_server_ip.trim(),
          default_protocol: form.default_protocol,
          default_port: Number(form.default_port || 80),
          default_https_port: Number(form.default_https_port || 443),
          allowed_cidrs: form.allowed_cidrs.trim(),
          session_ttl_minutes: Number(form.session_ttl_minutes || 30),
          allow_insecure_tls: form.allow_insecure_tls,
          timeout_ms: Number(form.timeout_ms || 12000),
        }),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['ont-gateway-settings'], updated);
      setForm((prev) => ({ ...prev, socks_password: '', clear_socks_password: false }));
      toast({
        variant: 'success',
        title: 'Pengaturan Disimpan',
        description: updated.enabled
          ? `Gateway Remote ONT aktif (${updated.mode === 'socks5' ? `SOCKS5 ${updated.socks_host}:${updated.socks_port}` : 'Direct LAN'}).`
          : 'Gateway Remote ONT dinonaktifkan.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Gagal Menyimpan',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan.',
      });
    },
  });

  const testMutation = useMutation({
    mutationFn: () =>
      apiFetch<TestResult>('/api/billing/ont-gateway/test', {
        method: 'POST',
        body: JSON.stringify({
          socks_host: form.socks_host.trim(),
          socks_port: Number(form.socks_port || 1080),
          socks_username: form.socks_username.trim(),
          socks_password: form.socks_password || undefined,
          allowed_cidrs: form.allowed_cidrs.trim(),
          test_target_ip: testTargetIp.trim() || undefined,
          test_target_port: testTargetIp.trim() ? Number(testTargetPort || 80) : undefined,
        }),
      }),
    onSuccess: (res) => {
      setTestResult(res);
      void queryClient.invalidateQueries({ queryKey: ['ont-gateway-settings'] });
      toast({
        variant: res.ok ? 'success' : 'error',
        title: res.ok ? 'Koneksi SOCKS5 Berhasil' : 'Koneksi SOCKS5 Gagal',
        description: res.message,
      });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Gagal menguji koneksi SOCKS5.';
      setTestResult({ ok: false, durationMs: 0, message: msg });
      toast({ variant: 'error', title: 'Test Gagal', description: msg });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (sessionToken: string) =>
      apiFetch(`/api/billing/ont-gateway/sessions/${encodeURIComponent(sessionToken)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ont-gateway-sessions'] });
      toast({ variant: 'success', title: 'Sesi Ditutup', description: 'Akses remote ONT telah diputus.' });
    },
  });

  const mikrotikScript = useMemo(() => {
    const serverIp = form.allowed_server_ip.trim() || '172.16.16.15';
    const port = Math.max(1, Math.min(65535, Number(form.socks_port || 1080)));
    return [
      `/ip socks set enabled=yes port=${port} version=5 max-connections=200`,
      `/ip socks access add src-address=${serverIp} action=allow`,
      `/ip socks access add action=deny`,
      `/ip firewall filter add chain=input protocol=tcp dst-port=${port} src-address=${serverIp} action=accept comment="Allow SOCKS5 from NetWatch Billing"`,
      `/ip firewall filter add chain=input protocol=tcp dst-port=${port} action=drop comment="Block public SOCKS5"`,
    ].join('\n');
  }, [form.allowed_server_ip, form.socks_port]);

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(mikrotikScript);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2000);
      toast({ variant: 'success', title: 'Skrip Disalin', description: 'Tempel di Terminal WinBox/MikroTik Anda.' });
    } catch {
      toast({ variant: 'error', title: 'Gagal Menyalin', description: 'Silakan blok dan salin skrip secara manual.' });
    }
  };

  const openRemote = (ip: string, label?: string, proto?: 'http' | 'https', port?: number) => {
    const cleanIp = ip.trim();
    if (!cleanIp) {
      toast({ variant: 'error', title: 'IP Kosong', description: 'Masukkan alamat IP PPPoE modem terlebih dahulu.' });
      return;
    }
    const chosenProto = proto || form.default_protocol || 'http';
    const chosenPort =
      port && port > 0
        ? port
        : chosenProto === 'https'
          ? Number(form.default_https_port || 443)
          : Number(form.default_port || 80);
    setRemoteTarget({
      open: true,
      ip: cleanIp,
      label: label || cleanIp,
      protocol: chosenProto,
      port: chosenPort,
    });
  };

  const customersWithIp = useMemo(() => {
    const items = customersQuery.data?.items || [];
    return items.filter((c) => Boolean(c.ip_address && c.ip_address.trim()));
  }, [customersQuery.data]);

  const saved = settingsQuery.data;
  const activeSessions = sessionsQuery.data?.items || [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-[#241B32] dark:text-[#F4EFFA] flex items-center gap-2">
            <Globe className="h-5 w-5 text-[#9333EA]" />
            Remote ONT Gateway
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
            Akses web modem/ONT pelanggan (HTTP &amp; HTTPS) dari LAN lokal melalui proxy SOCKS5 port {form.socks_port || 1080} tanpa VPN.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border ${
              saved?.enabled
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300'
                : 'bg-[#FAF8FD] dark:bg-[#1E1730] border-[#E9E2F0] dark:border-[#2B223D] text-[#766B83] dark:text-[#9D8FB5]'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${saved?.enabled ? 'bg-emerald-500' : 'bg-slate-400'}`}
            />
            {saved?.enabled ? 'Gateway Aktif' : 'Belum Aktif'}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void settingsQuery.refetch();
              void sessionsQuery.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Segarkan
          </Button>
        </div>
      </div>

      {/* Main Grid: Settings + MikroTik Script */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <Panel className="xl:col-span-2 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9E2F0] dark:border-[#2B223D]">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-[#9333EA]" />
              <h2 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                Pengaturan Gateway SOCKS5 (Port {form.socks_port || 1080})
              </h2>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={form.enabled}
                disabled={!canManage}
                onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
                className="h-4 w-4 rounded accent-[#9333EA] cursor-pointer"
              />
              Aktifkan Gateway Remote ONT
            </label>
          </div>

          {!canManage && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-950/25 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              Mode baca saja. Diperlukan izin pengelola pengaturan untuk mengubah konfigurasi gateway.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block mb-1 font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Mode Koneksi
              </label>
              <Select
                value={form.mode}
                disabled={!canManage}
                onChange={(e) =>
                  setForm((f) => ({ ...f, mode: e.target.value === 'direct' ? 'direct' : 'socks5' }))
                }
              >
                <option value="socks5">SOCKS5 Proxy (Port 1080)</option>
                <option value="direct">Direct LAN (Tanpa Proxy)</option>
              </Select>
            </div>

            <div>
              <label className="block mb-1 font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Host / IP MikroTik SOCKS5
              </label>
              <Input
                value={form.socks_host}
                disabled={!canManage || form.mode === 'direct'}
                onChange={(e) => setForm((f) => ({ ...f, socks_host: e.target.value }))}
                placeholder="Contoh: 172.16.16.1"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Port SOCKS5
              </label>
              <Input
                type="number"
                min={1}
                max={65535}
                value={form.socks_port}
                disabled={!canManage || form.mode === 'direct'}
                onChange={(e) =>
                  setForm((f) => ({ ...f, socks_port: Number(e.target.value || 1080) }))
                }
              />
            </div>

            <div>
              <label className="block mb-1 font-medium text-[#766B83] dark:text-[#9D8FB5]">
                IP Server Billing (Whitelist ACL)
              </label>
              <Input
                value={form.allowed_server_ip}
                disabled={!canManage}
                onChange={(e) => setForm((f) => ({ ...f, allowed_server_ip: e.target.value }))}
                placeholder="172.16.16.15"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Username SOCKS5 (Opsional)
              </label>
              <Input
                value={form.socks_username}
                disabled={!canManage || form.mode === 'direct'}
                onChange={(e) => setForm((f) => ({ ...f, socks_username: e.target.value }))}
                placeholder="Kosongkan jika ACL IP saja"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Password SOCKS5 (Opsional)
              </label>
              <Input
                type="password"
                value={form.socks_password}
                disabled={!canManage || form.mode === 'direct'}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    socks_password: e.target.value,
                    clear_socks_password: false,
                  }))
                }
                placeholder={
                  saved?.has_socks_password ? 'Tersimpan (isi untuk ganti)' : 'Opsional'
                }
              />
              {saved?.has_socks_password && canManage && (
                <label className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-[#766B83] dark:text-[#9D8FB5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.clear_socks_password}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        clear_socks_password: e.target.checked,
                        socks_password: e.target.checked ? '' : f.socks_password,
                      }))
                    }
                    className="accent-rose-500"
                  />
                  Hapus password tersimpan
                </label>
              )}
            </div>

            <div>
              <label className="block mb-1 font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Protokol Default Modem
              </label>
              <Select
                value={form.default_protocol}
                disabled={!canManage}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    default_protocol: e.target.value === 'https' ? 'https' : 'http',
                  }))
                }
              >
                <option value="http">HTTP (Port 80)</option>
                <option value="https">HTTPS (Port 443)</option>
              </Select>
            </div>

            <div>
              <label className="block mb-1 font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Port HTTP / HTTPS Default
              </label>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  value={form.default_port}
                  disabled={!canManage}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, default_port: Number(e.target.value || 80) }))
                  }
                  placeholder="80"
                  aria-label="Port HTTP Default"
                />
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  value={form.default_https_port}
                  disabled={!canManage}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, default_https_port: Number(e.target.value || 443) }))
                  }
                  placeholder="443"
                  aria-label="Port HTTPS Default"
                />
              </div>
            </div>

            <div>
              <label className="block mb-1 font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Masa Aktif Sesi (Menit)
              </label>
              <Input
                type="number"
                min={5}
                max={120}
                value={form.session_ttl_minutes}
                disabled={!canManage}
                onChange={(e) =>
                  setForm((f) => ({ ...f, session_ttl_minutes: Number(e.target.value || 30) }))
                }
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block mb-1 font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Subnet IP PPPoE Diizinkan (pisahkan dengan koma)
              </label>
              <Input
                value={form.allowed_cidrs}
                disabled={!canManage}
                onChange={(e) => setForm((f) => ({ ...f, allowed_cidrs: e.target.value }))}
                placeholder="10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10"
                className="font-mono"
              />
              <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-1">
                Hanya IP dalam subnet ini yang bisa dibuka via gateway. Alamat loopback, link-local, dan multicast selalu diblokir otomatis.
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#241B32] dark:text-[#F4EFFA] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={form.allow_insecure_tls}
              disabled={!canManage}
              onChange={(e) => setForm((f) => ({ ...f, allow_insecure_tls: e.target.checked }))}
              className="h-4 w-4 rounded accent-[#9333EA] cursor-pointer"
            />
            Izinkan sertifikat HTTPS self-signed dari modem ONT (disarankan untuk akses HTTPS lokal)
          </label>

          {/* Optional Test Target + Actions */}
          <div className="pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="block mb-1 text-[11px] font-medium text-[#766B83] dark:text-[#9D8FB5]">
                  Target Uji ONT (Opsional)
                </label>
                <Input
                  value={testTargetIp}
                  onChange={(e) => setTestTargetIp(e.target.value)}
                  placeholder="IP PPPoE uji (cth 10.10.1.5)"
                  className="w-48 font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 text-[11px] font-medium text-[#766B83] dark:text-[#9D8FB5]">
                  Port Uji
                </label>
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  value={testTargetPort}
                  onChange={(e) => setTestTargetPort(e.target.value)}
                  className="w-20 font-mono"
                />
              </div>
            </div>

            {canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={testMutation.isPending || form.mode === 'direct'}
                  onClick={() => testMutation.mutate()}
                >
                  {testMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  )}
                  Test Koneksi SOCKS5
                </Button>
                <Button
                  size="sm"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate()}
                >
                  {saveMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Simpan Pengaturan
                </Button>
              </div>
            )}
          </div>

          {(testResult || saved?.last_test_at) && (
            <div
              className={`rounded-xl border px-3 py-2.5 text-xs flex items-start gap-2 ${
                (testResult ? testResult.ok : saved?.last_test_status === 'ok')
                  ? 'border-emerald-200 dark:border-emerald-800/50 bg-emerald-50 dark:bg-emerald-950/25 text-emerald-800 dark:text-emerald-300'
                  : 'border-rose-200 dark:border-rose-800/50 bg-rose-50 dark:bg-rose-950/25 text-rose-800 dark:text-rose-300'
              }`}
            >
              {(testResult ? testResult.ok : saved?.last_test_status === 'ok') ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="font-medium">
                  {testResult
                    ? `${testResult.message} (${testResult.durationMs} ms)`
                    : saved?.last_test_message}
                </div>
                {!testResult && saved?.last_test_at && (
                  <div className="text-[11px] opacity-80 mt-0.5">
                    Uji terakhir: {new Date(saved.last_test_at).toLocaleString('id-ID')}
                  </div>
                )}
              </div>
            </div>
          )}
        </Panel>

        {/* MikroTik CLI Snippet */}
        <Panel className="p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E9E2F0] dark:border-[#2B223D]">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-[#9333EA]" />
              <h2 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                Skrip MikroTik (Port {form.socks_port || 1080})
              </h2>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void handleCopyScript()}>
              {copiedScript ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedScript ? 'Disalin' : 'Salin Skrip'}
            </Button>
          </div>

          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] leading-relaxed">
            Jalankan perintah berikut di <strong>Terminal WinBox</strong> untuk mengaktifkan SOCKS5 tanpa VPN. Akses port{' '}
            <span className="font-mono font-semibold text-[#241B32] dark:text-[#F4EFFA]">
              {form.socks_port || 1080}
            </span>{' '}
            hanya diizinkan dari IP Server Billing{' '}
            <span className="font-mono font-semibold text-[#241B32] dark:text-[#F4EFFA]">
              {form.allowed_server_ip || '172.16.16.15'}
            </span>
            .
          </p>

          <pre className="flex-1 overflow-x-auto rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#120D1D] p-3 text-[11px] font-mono leading-relaxed text-[#241B32] dark:text-[#E9D5FF] whitespace-pre-wrap break-all">
            {mikrotikScript}
          </pre>

          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F3E8FF]/60 dark:bg-[#9333EA]/10 px-3 py-2 text-[11px] text-[#5B21B6] dark:text-[#D8B4FE] leading-relaxed">
            Pastikan fitur <strong>Remote Web Management (HTTP/HTTPS)</strong> pada modem/ONT pelanggan aktif, serta aturan firewall MikroTik mengizinkan traffic dari server menuju pool IP PPPoE.
          </div>
        </Panel>
      </div>

      {/* Quick Launch & Customer Search */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <Panel className="xl:col-span-2 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9E2F0] dark:border-[#2B223D]">
            <h2 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">
              Akses Cepat Remote ONT
            </h2>
            <div className="relative w-full sm:w-64">
              <Search className="h-3.5 w-3.5 text-[#766B83] dark:text-[#9D8FB5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Cari nama, PPPoE, atau IP..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#140F20] text-xs text-[#241B32] dark:text-[#F4EFFA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/40"
              />
            </div>
          </div>

          {/* Manual IP Launch Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#1E1730] p-3">
            <div className="sm:col-span-5">
              <label className="block mb-1 text-[11px] font-medium text-[#766B83] dark:text-[#9D8FB5]">
                IP PPPoE Manual
              </label>
              <Input
                value={quickIp}
                onChange={(e) => setQuickIp(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    openRemote(quickIp, quickIp, quickProtocol, Number(quickPort || 80));
                  }
                }}
                placeholder="Contoh: 10.10.1.25"
                className="font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block mb-1 text-[11px] font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Protokol
              </label>
              <Select
                value={quickProtocol}
                onChange={(e) => {
                  const p = e.target.value === 'https' ? 'https' : 'http';
                  setQuickProtocol(p);
                  setQuickPort(
                    String(p === 'https' ? form.default_https_port || 443 : form.default_port || 80)
                  );
                }}
              >
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
              </Select>
            </div>
            <div className="sm:col-span-2">
              <label className="block mb-1 text-[11px] font-medium text-[#766B83] dark:text-[#9D8FB5]">
                Port
              </label>
              <Input
                type="number"
                min={1}
                max={65535}
                value={quickPort}
                onChange={(e) => setQuickPort(e.target.value)}
                className="font-mono"
              />
            </div>
            <div className="sm:col-span-3">
              <Button
                className="w-full"
                size="sm"
                onClick={() => openRemote(quickIp, quickIp, quickProtocol, Number(quickPort || 80))}
              >
                <Globe className="h-3.5 w-3.5" />
                Buka Remote
              </Button>
            </div>
          </div>

          {/* Searchable Customer IP Table */}
          <div className="overflow-x-auto rounded-xl border border-[#E9E2F0] dark:border-[#2B223D]">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-[#9D8FB5] border-b border-[#E9E2F0] dark:border-[#2B223D]">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Pelanggan</th>
                  <th className="px-3 py-2.5 font-semibold">PPPoE</th>
                  <th className="px-3 py-2.5 font-semibold">IP Modem</th>
                  <th className="px-3 py-2.5 font-semibold">Router</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2B223D]">
                {customersQuery.isLoading ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-[#766B83] dark:text-[#9D8FB5]">
                      Memuat daftar pelanggan...
                    </td>
                  </tr>
                ) : customersWithIp.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-[#766B83] dark:text-[#9D8FB5]">
                      Tidak ada pelanggan dengan alamat IP yang sesuai pencarian.
                    </td>
                  </tr>
                ) : (
                  customersWithIp.map((c) => (
                    <tr
                      key={c.id}
                      className="hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]/70 transition-colors"
                    >
                      <td className="px-3 py-2">
                        <div className="font-medium text-[#241B32] dark:text-[#F4EFFA]">
                          {c.full_name}
                        </div>
                        <div className="text-[10px] font-mono text-[#766B83] dark:text-[#9D8FB5]">
                          {c.customer_code}
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono text-[#241B32] dark:text-[#E9D5FF]">
                        {c.pppoe_username || '-'}
                      </td>
                      <td className="px-3 py-2 font-mono font-medium text-[#7E22CE] dark:text-[#D8B4FE]">
                        {c.ip_address}
                      </td>
                      <td className="px-3 py-2 text-[#766B83] dark:text-[#9D8FB5]">
                        {c.router_name || '-'}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openRemote(c.ip_address || '', c.full_name)}
                        >
                          <Globe className="h-3.5 w-3.5 text-[#9333EA]" />
                          Remote
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Active Sessions */}
        <Panel className="p-5 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-[#E9E2F0] dark:border-[#2B223D]">
            <h2 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">
              Sesi Remote Aktif ({activeSessions.length})
            </h2>
          </div>

          {activeSessions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#E9E2F0] dark:border-[#2B223D] p-6 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
              Belum ada sesi remote modem yang sedang aktif.
            </div>
          ) : (
            <div className="space-y-2">
              {activeSessions.map((s) => (
                <div
                  key={s.token}
                  className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#1E1730] p-3 text-xs space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                        {s.label}
                      </div>
                      <div className="font-mono text-[11px] text-[#7E22CE] dark:text-[#D8B4FE]">
                        {s.protocol}://{s.targetIp}:{s.port}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono text-[#766B83] dark:text-[#9D8FB5] shrink-0">
                      {formatRemaining(s.expiresAt)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E9E2F0] dark:border-[#2B223D]">
                    <span className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                      Oleh {s.username} · {s.hits} req
                    </span>
                    <div className="inline-flex items-center gap-1.5">
                      <a
                        href={`/ont-remote/${s.token}/`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#9333EA] hover:bg-[#7E22CE] text-white text-[11px] font-medium cursor-pointer"
                        title="Buka di tab baru / browser default HP"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Tab Baru
                      </a>
                      <button
                        type="button"
                        onClick={() => openRemote(s.targetIp, s.label, s.protocol, s.port)}
                        className="px-2 py-1 rounded-lg bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#D8B4FE] text-[11px] font-medium cursor-pointer"
                      >
                        Buka
                      </button>
                      <button
                        type="button"
                        onClick={() => revokeMutation.mutate(s.token)}
                        disabled={revokeMutation.isPending}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-[11px] font-medium cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        Putus
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <OntRemoteModal
        open={remoteTarget.open}
        ip={remoteTarget.ip}
        label={remoteTarget.label}
        defaultProtocol={remoteTarget.protocol}
        defaultPort={remoteTarget.port}
        onClose={() => {
          setRemoteTarget((prev) => ({ ...prev, open: false }));
          void queryClient.invalidateQueries({ queryKey: ['ont-gateway-sessions'] });
        }}
      />
    </div>
  );
};
