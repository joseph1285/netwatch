import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, KeyRound, Palette, Printer, Sparkles, Ticket } from 'lucide-react';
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
  isSingleCodeVoucher,
  resolveTemplateLogoSrc,
  resolveVoucherColors,
  useHasPermission,
  useHotspotRouters,
  VoucherCardPreview,
  VoucherPrintSheetModal,
  type HotspotProfileItem,
  type HotspotSettingsItem,
  type HotspotTemplateItem,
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

  const { data: templates = [] } = useQuery({
    queryKey: ['billing', 'hotspot', 'templates'],
    queryFn: () => apiFetch<HotspotTemplateItem[]>('/api/billing/hotspot/templates'),
  });

  const { data: settingsData } = useQuery({
    queryKey: ['billing', 'hotspot', 'settings', routerId],
    queryFn: () =>
      apiFetch<{ settings: HotspotSettingsItem | null }>(
        `/api/billing/hotspot/settings${routerId ? `?routerId=${routerId}` : ''}`
      ),
    enabled: Boolean(routerId),
  });

  const [selectedTemplateId, setSelectedTemplateId] = useState<number>(0);
  useEffect(() => {
    if (templates.length > 0 && (!selectedTemplateId || !templates.some((t) => t.id === selectedTemplateId))) {
      const def = templates.find((t) => t.is_default) || templates[0];
      setSelectedTemplateId(def.id);
    }
  }, [templates, selectedTemplateId]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0] || null,
    [templates, selectedTemplateId]
  );

  const [form, setForm] = useState({
    profile_name: 'default',
    server: 'all',
    quantity: 20,
    generation_mode: 'random' as 'random' | 'sequential',
    seq_start: 1,
    char_mode: 'numbers',
    prefix: '',
    username_length: 6,
    password_length: 4,
    same_user_pass: true, // Default Single Code Voucher (Mikhmon style)
    is_pin: false,
    no_password: false,
    validity_mode: 'first_login' as 'first_login' | 'since_created',
    validity_text: '',
    session_timeout: '',
    limit_uptime: '',
    shared_users: 1,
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
        session_timeout: first.session_timeout || '',
        validity_text: first.validity || first.session_timeout || '',
        validity_mode: first.validity_mode === 'since_created' ? 'since_created' : 'first_login',
        shared_users: Math.max(1, Number(first.shared_users || 1)),
      }));
    }
  }, [profiles, form.profile_name]);

  const selectedProfile = profiles.find((p) => p.name === form.profile_name);
  const [lastBatch, setLastBatch] = useState<GenerateResponse | null>(null);
  const [printVouchers, setPrintVouchers] = useState<HotspotVoucherItem[] | null>(null);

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

  const isSingleMode = form.same_user_pass || form.is_pin;

  const samplePreviewUser =
    form.generation_mode === 'sequential'
      ? `${form.prefix}${String(form.seq_start).padStart(Math.max(2, form.username_length), '0')}`
      : form.char_mode === 'numbers' || form.is_pin
        ? `${form.prefix}${'48291073'.slice(0, form.username_length)}`
        : form.char_mode === 'lower'
          ? `${form.prefix}${'abcdefgh'.slice(0, form.username_length)}`
          : form.char_mode === 'upper'
            ? `${form.prefix}${'ABCDEFGH'.slice(0, form.username_length)}`
            : form.char_mode === 'letters'
              ? `${form.prefix}${'aBcDeFgH'.slice(0, form.username_length)}`
              : form.char_mode === 'lower_num'
                ? `${form.prefix}${'5ab2c34d'.slice(0, form.username_length)}`
                : form.char_mode === 'upper_num'
                  ? `${form.prefix}${'5AB2C34D'.slice(0, form.username_length)}`
                  : form.char_mode === 'hex'
                    ? `${form.prefix}${'4A9F2C8B'.slice(0, form.username_length)}`
                    : `${form.prefix}${'5aB2c34D'.slice(0, form.username_length)}`;

  const samplePreviewPass = form.no_password
    ? '(Tanpa Password)'
    : isSingleMode
      ? samplePreviewUser
      : form.char_mode === 'numbers'
        ? '839104'.slice(0, form.password_length)
        : form.char_mode === 'lower_num'
          ? '9x4m2k'.slice(0, form.password_length)
          : form.char_mode === 'upper_num'
            ? '9X4M2K'.slice(0, form.password_length)
            : form.char_mode === 'lower'
              ? 'abkmnp'.slice(0, form.password_length)
              : form.char_mode === 'upper'
                ? 'ABKMNP'.slice(0, form.password_length)
                : '9xK4m2'.slice(0, form.password_length);

  const effectiveSellingPrice =
    form.selling_price !== '' ? Math.max(0, Math.round(Number(form.selling_price))) : Number(selectedProfile?.selling_price || 0);

  const resolvedPreviewColors = activeTemplate
    ? resolveVoucherColors({ selling_price: effectiveSellingPrice }, activeTemplate)
    : null;
  const hasSavedLogo = Boolean(resolveTemplateLogoSrc(activeTemplate));

  const previewCardVoucher: Partial<HotspotVoucherItem> = {
    username: samplePreviewUser,
    password: form.no_password ? '' : samplePreviewPass,
    same_user_pass: isSingleMode ? 1 : 0,
    no_password: form.no_password ? 1 : 0,
    profile_name: form.profile_name,
    selling_price: effectiveSellingPrice,
    validity_text: form.validity_text || form.limit_uptime || 'Unlimited',
    limit_uptime: form.limit_uptime,
    session_timeout: form.session_timeout,
    qr_token: 'generatorpreview0001',
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Generator Voucher Hotspot
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Generate voucher kode tunggal (Single Code) langsung ke MikroTik dengan validasi anti-duplikat
          </p>
        </div>

        <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-hotspot-vouchers')}>
          <Ticket className="h-3.5 w-3.5" />
          Lihat Daftar Voucher
        </Button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Panel className="xl:col-span-2 p-5 space-y-4 text-xs">
          {/* Voucher Model Banner */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setForm({ ...form, same_user_pass: true, no_password: false })}
              className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
                form.same_user_pass && !form.no_password
                  ? 'border-[#9333EA] bg-[#F3E8FF]/60 dark:bg-[#9333EA]/15'
                  : 'border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#120D1D]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#241B32] dark:text-[#F4EFFA] flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-[#9333EA]" />
                  Kode Voucher Tunggal (Default)
                </span>
                <span className="text-[10px] font-semibold text-[#9333EA]">Rekomendasi</span>
              </div>
              <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-1">
                1 kode unik otomatis menjadi Username &amp; Password di MikroTik. Pelanggan cukup memasukkan 1 kode.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setForm({ ...form, same_user_pass: false, is_pin: false, no_password: false })}
              className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
                !form.same_user_pass && !form.no_password && !form.is_pin
                  ? 'border-[#9333EA] bg-[#F3E8FF]/60 dark:bg-[#9333EA]/15'
                  : 'border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#120D1D]'
              }`}
            >
              <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                Username &amp; Password Terpisah
              </div>
              <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-1">
                Gunakan mode klasik dengan username dan password berbeda apabila dibutuhkan khusus.
              </p>
            </button>
          </div>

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
                    session_timeout: p?.session_timeout || '',
                    validity_text: p?.validity || p?.session_timeout || '',
                    validity_mode: p?.validity_mode === 'since_created' ? 'since_created' : 'first_login',
                    shared_users: Math.max(1, Number(p?.shared_users || 1)),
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
                <label className="block font-medium mb-1">Format Karakter Kode</label>
                <Select
                  value={form.char_mode}
                  disabled={form.is_pin}
                  onChange={(e) => setForm({ ...form, char_mode: e.target.value })}
                >
                  <option value="numbers">Angka Saja (123456)</option>
                  <option value="lower">Random abcd (Huruf Kecil)</option>
                  <option value="upper">Random ABCD (Huruf Besar)</option>
                  <option value="letters">Random aBcD (Huruf Campur)</option>
                  <option value="lower_num">Random 5ab2c34d (Angka + Kecil)</option>
                  <option value="upper_num">Random 5AB2C34D (Angka + Besar)</option>
                  <option value="mixed">Random 5aB2c34D (Semua Campur)</option>
                  <option value="hex">Hexadecimal (0-9, A-F)</option>
                </Select>
              </div>
            )}

            <div>
              <label className="block font-medium mb-1">Prefix Kode (Opsional)</label>
              <Input
                value={form.prefix}
                onChange={(e) => setForm({ ...form, prefix: e.target.value })}
                placeholder="Kosongkan atau isi mis. VC-"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">
                {isSingleMode ? 'Panjang Kode Voucher' : 'Panjang Username'}
              </label>
              <Input
                type="number"
                min={3}
                max={20}
                value={form.username_length}
                onChange={(e) => setForm({ ...form, username_length: Math.min(20, Math.max(3, Number(e.target.value || 6))) })}
              />
            </div>

            {!isSingleMode && (
              <div>
                <label className="block font-medium mb-1">Panjang Password</label>
                <Input
                  type="number"
                  min={3}
                  max={20}
                  disabled={form.no_password}
                  value={form.password_length}
                  onChange={(e) => setForm({ ...form, password_length: Math.min(20, Math.max(3, Number(e.target.value || 4))) })}
                />
              </div>
            )}

            <div>
              <label className="block font-medium mb-1">Mode Masa Berlaku</label>
              <Select
                value={form.validity_mode}
                onChange={(e) => setForm({ ...form, validity_mode: e.target.value as 'first_login' | 'since_created' })}
              >
                <option value="first_login">Sejak Login Pertama (Rekomendasi)</option>
                <option value="since_created">Sejak Voucher Dibuat</option>
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Masa Berlaku (Validity)</label>
              <Input
                value={form.validity_text}
                onChange={(e) => setForm({ ...form, validity_text: e.target.value })}
                placeholder="Contoh: 3h, 1d, 7d, 30d"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Limit Uptime / Session Timeout</label>
              <Input
                value={form.limit_uptime}
                onChange={(e) => setForm({ ...form, limit_uptime: e.target.value, session_timeout: e.target.value })}
                placeholder="Contoh: 2h, 1d"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Batas Perangkat (Shared Users)</label>
              <Select
                value={String(form.shared_users)}
                onChange={(e) => setForm({ ...form, shared_users: Math.max(1, Number(e.target.value || 1)) })}
              >
                <option value="1">1 Perangkat (Default)</option>
                <option value="2">2 Perangkat</option>
                <option value="3">3 Perangkat</option>
                <option value="5">5 Perangkat</option>
                <option value="10">10 Perangkat</option>
              </Select>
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
              <span>Kode Voucher Tunggal (Username = Password)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.no_password}
                disabled={form.is_pin}
                onChange={(e) => setForm({ ...form, no_password: e.target.checked })}
                className="accent-[#9333EA]"
              />
              <span>Tanpa Password (Password Kosong)</span>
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

        {/* Right summary & live card preview */}
        <Panel className="p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Preview Kartu &amp; Ringkasan</h3>
            <button
              type="button"
              onClick={() => setActiveNav('billing-hotspot-designer')}
              className="text-[11px] font-medium text-[#9333EA] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <Palette className="h-3 w-3" />
              Atur Desain
            </button>
          </div>

          {activeTemplate && (
            <div className="space-y-2.5">
              {templates.length > 1 && (
                <Select
                  value={activeTemplate.id}
                  onChange={(e) => setSelectedTemplateId(Number(e.target.value))}
                  className="text-xs py-1.5"
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      Template: {t.name}{t.is_default ? ' (Default)' : ''}
                    </option>
                  ))}
                </Select>
              )}

              <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F1EDF7] dark:bg-[#100C18] p-3 flex flex-col items-center gap-2 overflow-x-auto">
                <VoucherCardPreview
                  voucher={previewCardVoucher}
                  template={activeTemplate}
                  settings={settingsData?.settings}
                  scale={0.95}
                />
                {resolvedPreviewColors && (
                  <div className="flex items-center justify-between w-full text-[11px] text-[#766B83] dark:text-[#9D8FB5] pt-1">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0 border border-black/10"
                        style={{ backgroundColor: resolvedPreviewColors.primary_color }}
                      />
                      {resolvedPreviewColors.isPriceRule
                        ? `Warna Harga ${formatRp(effectiveSellingPrice)}${resolvedPreviewColors.matchedRule?.label ? ` · ${resolvedPreviewColors.matchedRule.label}` : ''}`
                        : `Warna Default Template (${formatRp(effectiveSellingPrice)})`}
                    </span>
                    <span>{hasSavedLogo ? 'Logo aktif' : 'Tanpa logo'}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] p-3.5 space-y-2">
            {isSingleMode ? (
              <div className="flex justify-between">
                <span className="text-[#766B83]">Contoh Kode Tunggal:</span>
                <span className="font-mono font-bold text-[#9333EA] dark:text-[#C084FC]">{samplePreviewUser}</span>
              </div>
            ) : (
              <>
                <div className="flex justify-between">
                  <span className="text-[#766B83]">Contoh Username:</span>
                  <span className="font-mono font-bold">{samplePreviewUser}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#766B83]">Contoh Password:</span>
                  <span className="font-mono font-bold">{samplePreviewPass}</span>
                </div>
              </>
            )}

            <div className="flex justify-between">
              <span className="text-[#766B83]">Profil / Rate Limit:</span>
              <span className="font-semibold">{form.profile_name} ({selectedProfile?.rate_limit || 'Unlimited'})</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#766B83]">Hitung Masa Berlaku:</span>
              <span className="font-medium">
                {form.validity_mode === 'since_created' ? 'Sejak Voucher Dibuat' : 'Sejak Login Pertama'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#766B83]">Durasi / Perangkat:</span>
              <span className="font-mono">
                {form.validity_text || form.limit_uptime || 'Unlimited'} · {form.shared_users} Perangkat
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#766B83]">Estimasi Nilai Batch:</span>
              <span className="font-mono font-bold text-[#9333EA]">
                {formatRp(effectiveSellingPrice * form.quantity)}
              </span>
            </div>
          </div>

          <div className="text-[11px] text-[#766B83] leading-relaxed">
            {form.validity_mode === 'first_login'
              ? 'Pada mode Sejak Login Pertama, masa berlaku voucher TIDAK berkurang saat baru dibuat—waktu baru berjalan setelah pelanggan login pertama kali.'
              : 'Pada mode Sejak Voucher Dibuat, hitungan masa berlaku langsung dimulai sejak detik voucher dibuat.'}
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
                <Button variant="primary" size="sm" onClick={() => setPrintVouchers(lastBatch.vouchers)}>
                  <Printer className="h-3.5 w-3.5" />
                  Cetak Semua Batch Ini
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
            <Button variant="primary" size="sm" onClick={() => setPrintVouchers(lastBatch.vouchers)}>
              <Printer className="h-3.5 w-3.5" />
              Cetak / PDF Batch
            </Button>
          </div>
          <div className="overflow-x-auto max-h-80">
            <table className="w-full text-xs">
              <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83]">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">#</th>
                  <th className="text-left px-4 py-2 font-medium">Kode Voucher</th>
                  <th className="text-left px-4 py-2 font-medium">Profil</th>
                  <th className="text-left px-4 py-2 font-medium">Mode Masa Berlaku</th>
                  <th className="text-right px-4 py-2 font-medium">Harga</th>
                  <th className="text-left px-4 py-2 font-medium">Durasi</th>
                  <th className="text-right px-4 py-2 font-medium">Cetak</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                {lastBatch.vouchers.map((v, idx) => {
                  const rowColor = activeTemplate ? resolveVoucherColors(v, activeTemplate) : null;
                  return (
                    <tr key={v.id}>
                      <td className="px-4 py-2 font-mono">{idx + 1}</td>
                      <td className="px-4 py-2 font-mono font-bold">
                        {v.username}
                        {!isSingleCodeVoucher(v) && (
                          <span className="ml-2 text-[11px] font-normal text-[#766B83]">
                            (Pass: {v.no_password ? '-' : v.password})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2">{v.profile_name}</td>
                      <td className="px-4 py-2 text-[11px] text-[#766B83]">
                        {v.validity_mode === 'since_created' ? 'Sejak Dibuat' : 'Sejak Login Pertama'}
                      </td>
                      <td className="px-4 py-2 text-right font-mono">
                        <span className="inline-flex items-center justify-end gap-1.5">
                          {rowColor && (
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0 border border-black/10"
                              style={{ backgroundColor: rowColor.primary_color }}
                              title={rowColor.isPriceRule ? 'Warna sesuai aturan harga' : 'Warna default template'}
                            />
                          )}
                          {formatRp(v.selling_price)}
                        </span>
                      </td>
                      <td className="px-4 py-2 font-mono">{v.validity_text || v.limit_uptime || 'Unlimited'}</td>
                      <td className="px-4 py-2 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setPrintVouchers([v])}
                          title="Cetak voucher ini saja"
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {printVouchers && lastBatch && (
        <VoucherPrintSheetModal
          open={Boolean(printVouchers)}
          onClose={() => setPrintVouchers(null)}
          vouchers={printVouchers}
          title={
            printVouchers.length === 1
              ? `Cetak Voucher ${printVouchers[0].username}`
              : `Cetak Batch ${lastBatch.batchCode}`
          }
        />
      )}
    </div>
  );
}
