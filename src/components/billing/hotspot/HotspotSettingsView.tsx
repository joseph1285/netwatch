import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, ExternalLink, KeyRound, Save, Shield, Wifi } from 'lucide-react';
import { apiFetch } from '../../../lib/api';
import { Button, Input, Panel, Select, useToast } from '../../ui';
import {
  useHasPermission,
  useHotspotRouters,
  type HotspotProfileItem,
  type HotspotSettingsItem,
} from './HotspotShared';

interface SettingsResponse {
  router: { id: number; name: string; host: string; status: string; identity: string } | null;
  settings: HotspotSettingsItem | null;
  suggestedBaseUrl?: string;
}

interface RouterAuthInfoResponse {
  routerId: number;
  routerName: string;
  servers: Array<{ name: string; interface: string; addressPool: string; profile: string; disabled: boolean }>;
  hotspotProfiles: Array<{
    name: string;
    hotspotAddress: string;
    dnsName: string;
    htmlDirectory: string;
    loginBy: string[];
    httpCookieLifetime: string;
    useRadius: boolean;
  }>;
  portalUrl: string;
  loginHtmlTemplate: string;
}

export function HotspotSettingsView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const canEdit = useHasPermission('hotspot:settings');
  const { data: routers = [] } = useHotspotRouters();
  const [routerId, setRouterId] = useState<number>(0);

  useEffect(() => {
    if (!routerId && routers.length > 0) {
      const def = routers.find((r) => r.is_default) || routers[0];
      setRouterId(def.id);
    }
  }, [routers, routerId]);

  const { data } = useQuery({
    queryKey: ['billing', 'hotspot', 'settings', routerId],
    queryFn: () => apiFetch<SettingsResponse>(`/api/billing/hotspot/settings?routerId=${routerId}`),
    enabled: Boolean(routerId),
  });

  const { data: profiles = [] } = useQuery({
    queryKey: ['billing', 'hotspot', 'profiles', routerId],
    queryFn: () => apiFetch<HotspotProfileItem[]>(`/api/billing/hotspot/profiles?routerId=${routerId}`),
    enabled: Boolean(routerId),
  });

  const { data: authInfo, isLoading: loadingAuthInfo } = useQuery({
    queryKey: ['billing', 'hotspot', 'router-auth-info', routerId],
    queryFn: () => apiFetch<RouterAuthInfoResponse>(`/api/billing/hotspot/router-auth-info?routerId=${routerId}`),
    enabled: Boolean(routerId),
    retry: false,
  });

  const [form, setForm] = useState<HotspotSettingsItem>({
    router_id: 0,
    hotspot_login_url: 'http://hotspot.local/login',
    hotspot_dns_name: 'hotspot.local',
    default_server: 'all',
    default_profile: 'default',
    currency: 'Rp',
    polling_interval_sec: 5,
    qr_mode: 'safe_bridge',
    qr_redirect_dst: '',
    walled_garden_hosts: '',
    auto_sync_interval_sec: 60,
  });

  useEffect(() => {
    if (data?.settings) {
      setForm({
        ...data.settings,
        router_id: routerId,
      });
    }
  }, [data, routerId]);

  const saveMut = useMutation({
    mutationFn: () =>
      apiFetch<HotspotSettingsItem>(`/api/billing/hotspot/settings/${routerId}`, {
        method: 'PUT',
        body: JSON.stringify(form),
      }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Pengaturan Hotspot Disimpan' });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'settings'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Menyimpan Pengaturan', message: (err as Error).message }),
  });

  const portalUrl =
    authInfo?.portalUrl ||
    `${data?.suggestedBaseUrl || ''}/hotspot-login${routerId ? `/${routerId}` : ''}`;

  const handleCopy = (text: string, label: string) => {
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(() => {
      toast({ tone: 'success', title: `${label} disalin` });
    });
  };

  const handleDownloadLoginHtml = () => {
    if (!authInfo?.loginHtmlTemplate) return;
    const blob = new Blob([authInfo.loginHtmlTemplate], { type: 'text/html;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'login.html';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Pengaturan Hotspot, Portal 1-Kode &amp; QR Code Login
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Konfigurasi DNS login MikroTik, portal login 1 kode voucher, status autentikasi router, dan QR Code aman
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
        <Panel className="xl:col-span-7 p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">URL Login Hotspot MikroTik</label>
              <Input
                value={form.hotspot_login_url}
                onChange={(e) => setForm({ ...form, hotspot_login_url: e.target.value })}
                placeholder="http://hotspot.local/login"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">DNS Name Hotspot</label>
              <Input
                value={form.hotspot_dns_name}
                onChange={(e) => setForm({ ...form, hotspot_dns_name: e.target.value })}
                placeholder="hotspot.local"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Mode Keamanan QR Code</label>
              <Select
                value={form.qr_mode}
                onChange={(e) => setForm({ ...form, qr_mode: e.target.value as 'safe_bridge' | 'direct_url' })}
              >
                <option value="safe_bridge">Safe Token Bridge (Tanpa Password di URL — Direkomendasikan)</option>
                <option value="direct_url">Direct RouterOS Login URL</option>
              </Select>
            </div>
            <div>
              <label className="block font-medium mb-1">URL Redirect Setelah Login (dst)</label>
              <Input
                value={form.qr_redirect_dst}
                onChange={(e) => setForm({ ...form, qr_redirect_dst: e.target.value })}
                placeholder="https://google.com atau kosongkan"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Default Server Hotspot</label>
              <Input
                value={form.default_server}
                onChange={(e) => setForm({ ...form, default_server: e.target.value })}
                placeholder="all"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Default Profil Voucher</label>
              <Select
                value={form.default_profile}
                onChange={(e) => setForm({ ...form, default_profile: e.target.value })}
              >
                <option value="default">default</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.name}>{p.name}</option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Interval Polling Aktif (detik)</label>
              <Input
                type="number"
                min={2}
                max={120}
                value={form.polling_interval_sec}
                onChange={(e) => setForm({ ...form, polling_interval_sec: Math.max(2, Number(e.target.value || 5)) })}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Simbol Mata Uang</label>
              <Input value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium mb-1">Daftar Host Walled Garden (Catatan Referensi)</label>
              <Input
                value={form.walled_garden_hosts}
                onChange={(e) => setForm({ ...form, walled_garden_hosts: e.target.value })}
                placeholder={data?.suggestedBaseUrl || 'billing.ispanda.com'}
              />
            </div>
          </div>

          <div className="flex justify-end pt-2 border-t border-[#E9E2F0] dark:border-[#2B223D]">
            {canEdit && (
              <Button variant="primary" onClick={() => saveMut.mutate()} disabled={!routerId || saveMut.isPending}>
                <Save className="h-3.5 w-3.5" />
                {saveMut.isPending ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </Button>
            )}
          </div>
        </Panel>

        <div className="xl:col-span-5 space-y-4">
          {/* Single Code Login Portal & MikroTik Template */}
          <Panel className="p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <KeyRound className="h-4 w-4 text-[#9333EA]" />
                Portal Login Hotspot 1 Kode Voucher
              </div>
              <a
                href={portalUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[#9333EA] hover:underline font-medium"
              >
                <span>Buka Portal</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <p className="text-[#766B83] leading-relaxed">
              Pelanggan cukup memasukkan <strong>1 kode voucher</strong> pada portal login; sistem otomatis mengisi <code className="font-mono">username = kode</code> dan <code className="font-mono">password = kode</code> (mendukung HTTP PAP &amp; HTTP CHAP MD5 MikroTik tanpa mengubah konfigurasi autentikasi router yang ada).
            </p>

            <div className="flex items-center gap-2">
              <Input readOnly value={portalUrl} className="font-mono text-[11px]" />
              <Button variant="secondary" size="sm" onClick={() => handleCopy(portalUrl, 'URL Portal')}>
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>

            {authInfo && (
              <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] p-3 space-y-2">
                <div className="font-medium text-[11px] flex items-center justify-between">
                  <span>Status Autentikasi Router (Read-Only)</span>
                  <span className="text-[#16A34A] font-semibold">Aman / Tidak Diubah</span>
                </div>
                {authInfo.hotspotProfiles.length === 0 ? (
                  <div className="text-[11px] text-[#766B83]">Belum ada Server Profile Hotspot terdeteksi.</div>
                ) : (
                  <div className="space-y-1.5">
                    {authInfo.hotspotProfiles.map((hp) => (
                      <div key={hp.name} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold">{hp.name} ({hp.dnsName || hp.hotspotAddress || 'no-dns'})</span>
                        <span className="font-mono text-[#9333EA]">{hp.loginBy.join(', ')}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handleCopy(authInfo.loginHtmlTemplate, 'Kode login.html')}
                  >
                    <Copy className="h-3.5 w-3.5" /> Salin login.html (1 Kode)
                  </Button>
                  <Button variant="secondary" size="sm" onClick={handleDownloadLoginHtml}>
                    <Download className="h-3.5 w-3.5" /> Unduh login.html
                  </Button>
                </div>
              </div>
            )}
            {loadingAuthInfo && (
              <div className="text-[11px] text-[#766B83]">Memeriksa konfigurasi autentikasi MikroTik...</div>
            )}
          </Panel>

          {/* Safe Bridge & Walled Garden */}
          <Panel className="p-5 space-y-3 text-xs">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <Shield className="h-4 w-4 text-[#9333EA]" />
              Keamanan QR Code &amp; Walled Garden MikroTik
            </div>
            <p className="text-[#766B83] leading-relaxed">
              Pada mode <strong>Safe Token Bridge</strong>, QR Code pada kartu voucher hanya memuat token acak (<code className="font-mono">/hotspot-qr/&lt;token&gt;</code>) sehingga kode voucher tidak pernah muncul di URL publik atau riwayat browser.
            </p>
            <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] p-3 space-y-1.5">
              <div className="font-medium flex items-center gap-1.5">
                <Wifi className="h-3.5 w-3.5 text-[#9333EA]" />
                Perintah Walled Garden MikroTik (jika memakai Portal/Safe Bridge):
              </div>
              <pre className="font-mono text-[11px] overflow-x-auto whitespace-pre-wrap text-[#241B32] dark:text-[#E9D5FF]">
{`/ip hotspot walled-garden
add dst-host=${(() => {
  try {
    return new URL(data?.suggestedBaseUrl || 'http://localhost:3000').hostname;
  } catch {
    return 'netwatch-host';
  }
})()} action=allow`}
              </pre>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
