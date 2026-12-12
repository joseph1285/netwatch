import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, Shield, Wifi } from 'lucide-react';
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Pengaturan Hotspot &amp; QR Code Login
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Konfigurasi DNS login MikroTik, mekanisme QR Code aman, dan interval pemantauan per router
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

        <Panel className="xl:col-span-5 p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Shield className="h-4 w-4 text-[#9333EA]" />
            Keamanan QR Code &amp; Walled Garden MikroTik
          </div>
          <p className="text-[#766B83] leading-relaxed">
            Pada mode <strong>Safe Token Bridge</strong>, QR Code pada kartu voucher hanya memuat token acak (<code className="font-mono">/hotspot-qr/&lt;token&gt;</code>) sehingga username &amp; password voucher tidak pernah muncul di URL publik atau riwayat browser. Saat pelanggan memindai QR, server mengirim formulir POST otomatis langsung ke URL login MikroTik.
          </p>
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] p-3 space-y-1.5">
            <div className="font-medium flex items-center gap-1.5">
              <Wifi className="h-3.5 w-3.5 text-[#9333EA]" />
              Perintah Walled Garden MikroTik (jika memakai Safe Bridge):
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
  );
}
