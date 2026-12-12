import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Printer, Sparkles, Ticket } from 'lucide-react';
import { apiFetch } from '../../../lib/api';
import { useAppStore } from '../../../store/authStore';
import {
  Button,
  Input,
  Panel,
  Select,
  useToast,
} from '../../ui';
import {
  formatRp,
  useHasPermission,
  useHotspotRouters,
  VoucherPrintSheetModal,
  type HotspotProfileItem,
  type HotspotVoucherItem,
} from './HotspotShared';

interface GenerateResponse {
  batchCode: string;
  requested: number;
  createdCount: number;
  skippedCount: number;
  skippedUsernames: string[];
  vouchers: HotspotVoucherItem[];
}

export function HotspotVoucherGeneratorView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const canGenerate = useHasPermission('hotspot:vouchers');
  const { data: routers = [] } = useHotspotRouters();
  const [routerId, setRouterId] = useState<number>(0);

  useEffect(() => {
    if (!routerId && routers.length > 0) {
      const def = routers.find((r) => r.is_default) || routers[0];
      setRouterId(def.id);
    }
  }, [routers, routerId]);

  const { data: profiles = [] } = useQuery({
    queryKey: ['billing', 'hotspot', 'profiles', routerId],
    queryFn: () => apiFetch<HotspotProfileItem[]>(`/api/billing/hotspot/profiles?routerId=${routerId}`),
    enabled: Boolean(routerId),
  });

  const { data: resources } = useQuery({
    queryKey: ['billing', 'hotspot', 'resources', routerId],
    queryFn: () =>
      apiFetch<{ servers: Array<{ name: string }> }>(`/api/billing/hotspot/router-resources?routerId=${routerId}`),
    enabled: Boolean(routerId),
    retry: false,
  });

  const [form, setForm] = useState({
    profile_name: 'default',
    server: 'all',
    quantity: 20,
    generation_mode: 'random' as 'random' | 'sequential',
    seq_start: 1,
    char_mode: 'mixed',
    prefix: 'KW-',
    username_length: 6,
    password_length: 4,
    same_user_pass: false,
    is_pin: false,
    no_password: false,
    limit_uptime: '',
    limit_bytes_mb: 0,
    selling_price: '',
    created_date: new Date().toISOString().slice(0, 10),
    comment: '',
  });

  useEffect(() => {
    if (profiles.length > 0 && !profiles.some((p) => p.name === form.profile_name)) {
      const first = profiles.find((p) => p.name !== 'default') || profiles[0];
      setForm((prev) => ({
        ...prev,
        profile_name: first.name,
        selling_price: first.selling_price ? String(first.selling_price) : '',
        limit_uptime: first.session_timeout || '',
      }));
    }
  }, [profiles, form.profile_name]);

  const selectedProfile = profiles.find((p) => p.name === form.profile_name);
  const [lastBatch, setLastBatch] = useState<GenerateResponse | null>(null);
  const [printOpen, setPrintOpen] = useState(false);

  const generateMut = useMutation({
    mutationFn: () =>
      apiFetch<GenerateResponse>('/api/billing/hotspot/vouchers/generate', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          router_id: routerId,
          selling_price: form.selling_price === '' ? undefined : Number(form.selling_price),
        }),
      }),
    onSuccess: (res) => {
      setLastBatch(res);
      toast({
        tone: 'success',
        title: 'Voucher Berhasil Dibuat',
        message: `${res.createdCount} voucher (${res.batchCode}) berhasil dibuat di MikroTik.`,
      });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Generate Voucher', message: (err as Error).message }),
  });

  const samplePreviewUser =
    form.generation_mode === 'sequential'
      ? `${form.prefix}${String(form.seq_start).padStart(Math.max(2, form.username_length), '0')}`
      : `${form.prefix}${form.is_pin ? '482910'.slice(0, form.username_length) : 'A7k9P2'.slice(0, form.username_length)}`;

  const samplePreviewPass = form.no_password
    ? '(Tanpa Password)'
    : form.same_user_pass || form.is_pin
      ? samplePreviewUser
      : form.char_mode === 'numbers' || form.is_pin
        ? '839104'.slice(0, form.password_length)
        : '9xK4m2'.slice(0, form.password_length);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Generator Voucher Hotspot
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Generate voucher massal langsung ke MikroTik dengan validasi anti-duplikat
          </p>
        </div>

        <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-hotspot-vouchers')}>
          <Ticket className="h-3.5 w-3.5" />
          Lihat Daftar Voucher
        </Button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Panel className="xl:col-span-2 p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium mb-1">Router MikroTik *</label>
              <Select value={routerId || ''} onChange={(e) => setRouterId(Number(e.target.value))}>
                {routers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.host})
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Profil Hotspot *</label>
              <Select
                value={form.profile_name}
                onChange={(e) => {
                  const p = profiles.find((x) => x.name === e.target.value);
                  setForm({
                    ...form,
                    profile_name: e.target.value,
                    selling_price: p?.selling_price ? String(p.selling_price) : form.selling_price,
                    limit_uptime: p?.session_timeout || '',
                  });
                }}
              >
                <option value="default">default</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name} ({formatRp(p.selling_price)})
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Hotspot Server</label>
              <Select value={form.server} onChange={(e) => setForm({ ...form, server: e.target.value })}>
                <option value="all">all</option>
                {(resources?.servers || []).map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Jumlah Voucher (1–500)</label>
              <Input
                type="number"
                min={1}
                max={500}
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: Math.min(500, Math.max(1, Number(e.target.value || 1))) })}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Mode Generasi</label>
              <Select
                value={form.generation_mode}
                onChange={(e) => setForm({ ...form, generation_mode: e.target.value as 'random' | 'sequential' })}
              >
                <option value="random">Acak (Random)</option>
                <option value="sequential">Berurutan (Sequential)</option>
              </Select>
            </div>

            {form.generation_mode === 'sequential' ? (
              <div>
                <label className="block font-medium mb-1">Nomor Urut Awal</label>
                <Input
                  type="number"
                  min={1}
                  value={form.seq_start}
                  onChange={(e) => setForm({ ...form, seq_start: Math.max(1, Number(e.target.value || 1)) })}
                />
              </div>
            ) : (
              <div>
                <label className="block font-medium mb-1">Jenis Karakter</label>
                <Select
                  value={form.char_mode}
                  disabled={form.is_pin}
                  onChange={(e) => setForm({ ...form, char_mode: e.target.value })}
                >
                  <option value="mixed">Kombinasi Huruf &amp; Angka</option>
                  <option value="numbers">Angka Saja</option>
                  <option value="letters">Huruf Campur</option>
                  <option value="lower">Huruf Kecil</option>
                  <option value="upper">Huruf Besar</option>
                  <option value="hex">Hexadecimal</option>
                </Select>
              </div>
            )}

            <div>
              <label className="block font-medium mb-1">Prefix Voucher</label>
              <Input
                value={form.prefix}
                onChange={(e) => setForm({ ...form, prefix: e.target.value })}
                placeholder="Contoh: KW- atau VC"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Panjang Username</label>
              <Input
                type="number"
                min={3}
                max={20}
                value={form.username_length}
                onChange={(e) => setForm({ ...form, username_length: Math.min(20, Math.max(3, Number(e.target.value || 6))) })}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Panjang Password</label>
              <Input
                type="number"
                min={3}
                max={20}
                disabled={form.no_password || form.same_user_pass || form.is_pin}
                value={form.password_length}
                onChange={(e) => setForm({ ...form, password_length: Math.min(20, Math.max(3, Number(e.target.value || 4))) })}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Limit Uptime (Opsional)</label>
              <Input
                value={form.limit_uptime}
                onChange={(e) => setForm({ ...form, limit_uptime: e.target.value })}
                placeholder="Contoh: 2h, 1d"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Limit Kuota Data (MB)</label>
              <Input
                type="number"
                min={0}
                value={form.limit_bytes_mb}
                onChange={(e) => setForm({ ...form, limit_bytes_mb: Math.max(0, Number(e.target.value || 0)) })}
                placeholder="0 = Unlimited"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Harga Jual per Voucher (Rp)</label>
              <Input
                type="number"
                min={0}
                value={form.selling_price}
                onChange={(e) => setForm({ ...form, selling_price: e.target.value })}
                placeholder={String(selectedProfile?.selling_price || 0)}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Tanggal Pembuatan</label>
              <Input
                type="date"
                value={form.created_date}
                onChange={(e) => setForm({ ...form, created_date: e.target.value })}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium mb-1">Komentar Batch</label>
              <Input
                value={form.comment}
                onChange={(e) => setForm({ ...form, comment: e.target.value })}
                placeholder="Contoh: Stok Warung Kopi / Reseller A"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-2 border-t border-[#E9E2F0] dark:border-[#2B223D]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.same_user_pass}
                disabled={form.is_pin || form.no_password}
                onChange={(e) => setForm({ ...form, same_user_pass: e.target.checked })}
                className="accent-[#9333EA]"
              />
              <span>Username &amp; Password Sama</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_pin}
                onChange={(e) =>
                  setForm({
                    ...form,
                    is_pin: e.target.checked,
                    no_password: e.target.checked ? false : form.no_password,
                  })
                }
                className="accent-[#9333EA]"
              />
              <span>Mode PIN (Kode Angka Tunggal)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.no_password}
                disabled={form.is_pin}
                onChange={(e) => setForm({ ...form, no_password: e.target.checked })}
                className="accent-[#9333EA]"
              />
              <span>Username Saja (Tanpa Password)</span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            {canGenerate ? (
              <Button
                variant="primary"
                onClick={() => generateMut.mutate()}
                disabled={!routerId || generateMut.isPending}
              >
                <Sparkles className="h-4 w-4" />
                {generateMut.isPending ? 'Membuat Voucher di MikroTik...' : `Generate ${form.quantity} Voucher`}
              </Button>
            ) : (
              <span className="text-xs text-[#766B83]">Role Anda tidak memiliki izin generate voucher.</span>
            )}
          </div>
        </Panel>

        {/* Right summary & sample card */}
        <Panel className="p-5 space-y-4 text-xs">
          <h3 className="text-sm font-semibold">Simulasi Format &amp; Ringkasan</h3>
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] p-3.5 space-y-2">
            <div className="flex justify-between">
              <span className="text-[#766B83]">Contoh Username:</span>
              <span className="font-mono font-bold">{samplePreviewUser}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#766B83]">Contoh Password:</span>
              <span className="font-mono font-bold">{samplePreviewPass}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#766B83]">Profil / Rate Limit:</span>
              <span className="font-semibold">{form.profile_name} ({selectedProfile?.rate_limit || 'Unlimited'})</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#766B83]">Estimasi Nilai Batch:</span>
              <span className="font-mono font-bold text-[#9333EA]">
                {formatRp((Number(form.selling_price || selectedProfile?.selling_price || 0)) * form.quantity)}
              </span>
            </div>
          </div>

          <div className="text-[11px] text-[#766B83] leading-relaxed">
            Sebelum membuat voucher ke MikroTik, sistem otomatis memeriksa daftar user aktif di database dan di router MikroTik agar tidak ada username ganda.
          </div>

          {lastBatch && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold">
                <CheckCircle2 className="h-4 w-4" />
                Batch {lastBatch.batchCode} Selesai
              </div>
              <div className="text-[11px]">
                Berhasil dibuat: <strong>{lastBatch.createdCount}</strong> voucher
                {lastBatch.skippedCount > 0 && ` (${lastBatch.skippedCount} duplikat dilewati)`}
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button variant="primary" size="sm" onClick={() => setPrintOpen(true)}>
                  <Printer className="h-3.5 w-3.5" />
                  Cetak Batch Ini
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-hotspot-vouchers')}>
                  Buka Daftar
                </Button>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* Generated vouchers preview table */}
      {lastBatch && lastBatch.vouchers.length > 0 && (
        <Panel className="overflow-hidden">
          <div className="px-5 py-3 border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center justify-between">
            <h3 className="text-sm font-semibold">Voucher Baru Dibuat ({lastBatch.batchCode})</h3>
            <Button variant="primary" size="sm" onClick={() => setPrintOpen(true)}>
              <Printer className="h-3.5 w-3.5" />
              Cetak / PDF Batch
            </Button>
          </div>
          <div className="overflow-x-auto max-h-80">
            <table className="w-full text-xs">
              <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83]">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">#</th>
                  <th className="text-left px-4 py-2 font-medium">Username</th>
                  <th className="text-left px-4 py-2 font-medium">Password</th>
                  <th className="text-left px-4 py-2 font-medium">Profil</th>
                  <th className="text-right px-4 py-2 font-medium">Harga</th>
                  <th className="text-left px-4 py-2 font-medium">Masa Berlaku</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                {lastBatch.vouchers.map((v, idx) => (
                  <tr key={v.id}>
                    <td className="px-4 py-2 font-mono">{idx + 1}</td>
                    <td className="px-4 py-2 font-mono font-semibold">{v.username}</td>
                    <td className="px-4 py-2 font-mono">{v.no_password ? '-' : v.password}</td>
                    <td className="px-4 py-2">{v.profile_name}</td>
                    <td className="px-4 py-2 text-right font-mono">{formatRp(v.selling_price)}</td>
                    <td className="px-4 py-2 font-mono">{v.validity_text || v.limit_uptime || 'Unlimited'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {lastBatch && (
        <VoucherPrintSheetModal
          open={printOpen}
          onClose={() => setPrintOpen(false)}
          vouchers={lastBatch.vouchers}
          title={`Cetak Batch ${lastBatch.batchCode}`}
        />
      )}
    </div>
  );
}
