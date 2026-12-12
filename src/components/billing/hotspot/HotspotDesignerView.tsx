import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, Image as ImageIcon, Palette, Plus, Printer, Save, Sparkles, Trash2, Upload } from 'lucide-react';
import { apiFetch } from '../../../lib/api';
import {
  Button,
  ConfirmDialog,
  Input,
  Panel,
  Select,
  useToast,
} from '../../ui';
import {
  EXAMPLE_PRICE_COLOR_PRESETS,
  exportVouchersToPdf,
  formatRp,
  hexToRgba,
  PAPER_DIMENSIONS_MM,
  parsePriceColorRules,
  printVouchersViaIframe,
  resolveTemplateLogoSrc,
  useHasPermission,
  VoucherCardPreview,
  type HotspotTemplateItem,
  type HotspotVoucherItem,
  type VoucherPriceColorRule,
} from './HotspotShared';

function buildSampleVoucher(
  idx: number,
  price: number,
  profileName: string,
  validityText: string
): HotspotVoucherItem {
  const code = `${849201 + idx}`;
  return {
    id: idx + 1,
    router_id: 1,
    profile_name: profileName,
    mikrotik_id: `*${idx + 1}`,
    source: 'generator',
    server: 'hotspot1',
    username: code,
    password: code,
    same_user_pass: 1,
    is_pin: 0,
    no_password: 0,
    prefix: '',
    comment: 'Preview',
    limit_uptime: validityText,
    limit_bytes_total: 0,
    selling_price: price,
    validity_text: validityText,
    validity_mode: 'first_login',
    shared_users: 1,
    qr_token: `previewtoken00000${idx + 1}`,
    status: 'available',
    is_disabled: 0,
    first_used_at: null,
    expires_at: null,
    uptime_used: '0s',
    bytes_in: 0,
    bytes_out: 0,
    mac_address: '',
    last_ip: '',
    sale_id: null,
    batch_code: 'PREVIEW',
    created_by: 'admin',
    created_at: new Date().toISOString(),
  };
}

const DEFAULT_SAMPLE_VOUCHERS: HotspotVoucherItem[] = Array.from({ length: 6 }).map((_, idx) =>
  buildSampleVoucher(
    idx,
    idx % 2 === 0 ? 5000 : 2000,
    idx % 2 === 0 ? '1Hari-5Mbps' : '3Jam-3Mbps',
    idx % 2 === 0 ? '1 Hari' : '3 Jam'
  )
);

function normalizeTemplateForDraft(tpl: HotspotTemplateItem): HotspotTemplateItem {
  return {
    ...tpl,
    logo_url: tpl.logo_url || '',
    border_color: tpl.border_color || '#D8B4FE',
    use_price_colors: tpl.use_price_colors === 0 ? 0 : 1,
    price_colors: parsePriceColorRules(tpl),
  };
}

export function HotspotDesignerView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const canDesign = useHasPermission('hotspot:design');
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const { data: templates = [] } = useQuery({
    queryKey: ['billing', 'hotspot', 'templates'],
    queryFn: () => apiFetch<HotspotTemplateItem[]>('/api/billing/hotspot/templates'),
  });

  const [selectedId, setSelectedId] = useState<number>(0);
  const [draft, setDraft] = useState<HotspotTemplateItem | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [previewMode, setPreviewMode] = useState<string>('all');
  const [customPreviewPrice, setCustomPreviewPrice] = useState<number>(10000);

  useEffect(() => {
    if (templates.length > 0 && (!selectedId || !templates.some((t) => t.id === selectedId))) {
      const def = templates.find((t) => t.is_default) || templates[0];
      setSelectedId(def.id);
      setDraft(normalizeTemplateForDraft(def));
    }
  }, [templates, selectedId]);

  const selectTemplate = (tpl: HotspotTemplateItem) => {
    setSelectedId(tpl.id);
    setDraft(normalizeTemplateForDraft(tpl));
  };

  const saveMut = useMutation({
    mutationFn: (tpl: HotspotTemplateItem) =>
      apiFetch<HotspotTemplateItem>(`/api/billing/hotspot/templates/${tpl.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...tpl,
          price_colors: parsePriceColorRules(tpl),
          use_price_colors: tpl.use_price_colors === 0 ? 0 : 1,
        }),
      }),
    onSuccess: (updated) => {
      toast({ tone: 'success', title: 'Desain Voucher Disimpan', message: `Desain '${updated.name}' berhasil disimpan permanen.` });
      setDraft(normalizeTemplateForDraft(updated));
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'templates'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Menyimpan Desain', message: (err as Error).message }),
  });

  const createMut = useMutation({
    mutationFn: (tpl: HotspotTemplateItem) =>
      apiFetch<HotspotTemplateItem>('/api/billing/hotspot/templates', {
        method: 'POST',
        body: JSON.stringify({
          ...tpl,
          name: `${tpl.name} (Salinan)`,
          is_default: 0,
          price_colors: parsePriceColorRules(tpl),
          use_price_colors: tpl.use_price_colors === 0 ? 0 : 1,
        }),
      }),
    onSuccess: (created) => {
      toast({ tone: 'success', title: 'Template Baru Dibuat', message: `Template '${created.name}' ditambahkan.` });
      setSelectedId(created.id);
      setDraft(normalizeTemplateForDraft(created));
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'templates'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Membuat Template', message: (err as Error).message }),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/hotspot/templates/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Template Dihapus' });
      setDeleteConfirm(false);
      setSelectedId(0);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'templates'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Menghapus', message: (err as Error).message }),
  });

  const uploadLogoMut = useMutation({
    mutationFn: ({ dataUrl, templateId }: { dataUrl: string; templateId: number }) =>
      apiFetch<{ ok: boolean; logo_url: string; filename: string }>('/api/billing/hotspot/logo', {
        method: 'POST',
        body: JSON.stringify({
          dataUrl,
          template_id: templateId,
          apply_to_empty: true,
        }),
      }),
    onSuccess: (res) => {
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              logo_url: res.logo_url,
              logo_data_url: '',
              logo_position: prev.logo_position === 'hidden' ? 'left' : prev.logo_position,
            }
          : prev
      );
      toast({
        tone: 'success',
        title: 'Logo Berhasil Diupload',
        message: 'Logo tersimpan permanen di server dan langsung aktif pada preview serta cetak voucher.',
      });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'templates'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Upload Logo', message: (err as Error).message }),
  });

  const deleteLogoMut = useMutation({
    mutationFn: (templateId: number) =>
      apiFetch<HotspotTemplateItem>(`/api/billing/hotspot/templates/${templateId}/logo`, {
        method: 'DELETE',
      }),
    onSuccess: (updated) => {
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              logo_url: updated.logo_url || '',
              logo_data_url: '',
            }
          : prev
      );
      toast({ tone: 'success', title: 'Logo Dihapus', message: 'Logo usaha berhasil dihapus dari template.' });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'templates'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Menghapus Logo', message: (err as Error).message }),
  });

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !draft) return;
    if (file.size > 2 * 1024 * 1024) {
      toast({ tone: 'error', title: 'Logo Terlalu Besar', message: 'Ukuran logo maksimal 2 MB.' });
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      toast({ tone: 'error', title: 'Format Tidak Didukung', message: 'Gunakan file gambar PNG, JPG, WEBP, atau GIF.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        uploadLogoMut.mutate({ dataUrl: reader.result, templateId: draft.id });
      }
    };
    reader.readAsDataURL(file);
  };

  const priceRules = useMemo(() => parsePriceColorRules(draft), [draft]);

  const previewVouchers = useMemo(() => {
    if (!draft) return DEFAULT_SAMPLE_VOUCHERS;

    if (previewMode === 'custom') {
      const p = Math.max(0, Math.round(Number(customPreviewPrice || 0)));
      return [
        buildSampleVoucher(0, p, `Paket-${p}`, '1 Hari'),
        buildSampleVoucher(1, p, `Paket-${p}`, '1 Hari'),
      ];
    }

    if (previewMode.startsWith('price:')) {
      const targetPrice = Number(previewMode.slice(6));
      const matched = priceRules.find((r) => Math.round(Number(r.price)) === targetPrice);
      const label = matched?.label || `Paket-${targetPrice}`;
      return [
        buildSampleVoucher(0, targetPrice, label, '1 Hari'),
        buildSampleVoucher(1, targetPrice, label, '1 Hari'),
      ];
    }

    if (previewMode === 'default') {
      return [
        buildSampleVoucher(0, 10000, 'Paket-Default', '7 Hari'),
        buildSampleVoucher(1, 15000, 'Paket-Default', '14 Hari'),
      ];
    }

    // "all": Compare configured price rules alongside fallback default when rules exist
    if (priceRules.length > 0 && draft.use_price_colors !== 0) {
      const fromRules = priceRules.slice(0, 5).map((r, idx) =>
        buildSampleVoucher(
          idx,
          r.price,
          r.label?.trim() || `Voucher-${Math.round(r.price / 1000)}K`,
          r.price >= 30000 ? '30 Hari' : r.price >= 5000 ? '1 Hari' : '3 Jam'
        )
      );
      const unconfiguredPrice = [10000, 15000, 25000, 75000].find(
        (candidate) => !priceRules.some((r) => Math.round(Number(r.price)) === candidate)
      );
      if (unconfiguredPrice !== undefined && fromRules.length < 6) {
        fromRules.push(buildSampleVoucher(fromRules.length, unconfiguredPrice, 'Default-Umum', '7 Hari'));
      }
      return fromRules;
    }

    return DEFAULT_SAMPLE_VOUCHERS;
  }, [draft, previewMode, customPreviewPrice, priceRules]);

  const updatePriceRule = (index: number, patch: Partial<VoucherPriceColorRule>) => {
    if (!draft) return;
    const next = priceRules.map((rule, idx) => (idx === index ? { ...rule, ...patch } : rule));
    setDraft({ ...draft, price_colors: next });
  };

  const addPriceRule = () => {
    if (!draft) return;
    const suggestions = [2000, 3000, 5000, 10000, 20000, 50000];
    const nextPrice =
      suggestions.find((p) => !priceRules.some((r) => Math.round(Number(r.price)) === p)) ??
      (priceRules.length > 0 ? Number(priceRules[priceRules.length - 1].price) + 5000 : 2000);
    const presetMatch = EXAMPLE_PRICE_COLOR_PRESETS.find((p) => p.price === nextPrice);
    const newRule: VoucherPriceColorRule = presetMatch
      ? { ...presetMatch }
      : {
          price: nextPrice,
          label: `Paket ${formatRp(nextPrice)}`,
          primary_color: '#0284C7',
          secondary_color: '#2563EB',
          background_color: '#F0F9FF',
          border_color: '#7DD3FC',
          text_color: '#0C4A6E',
        };
    setDraft({
      ...draft,
      use_price_colors: 1,
      price_colors: [...priceRules, newRule],
    });
  };

  const loadExamplePriceRules = () => {
    if (!draft) return;
    const merged = [...priceRules];
    for (const preset of EXAMPLE_PRICE_COLOR_PRESETS) {
      if (!merged.some((r) => Math.round(Number(r.price)) === preset.price)) {
        merged.push({ ...preset });
      }
    }
    merged.sort((a, b) => a.price - b.price);
    setDraft({
      ...draft,
      use_price_colors: 1,
      price_colors: merged,
    });
    toast({
      tone: 'success',
      title: 'Contoh Warna Harga Dimuat',
      message: 'Kategori Rp 2.000, Rp 3.000, Rp 5.000, dan Rp 50.000 siap disesuaikan lalu klik Simpan Desain.',
    });
  };

  const removePriceRule = (index: number) => {
    if (!draft) return;
    const next = priceRules.filter((_, idx) => idx !== index);
    setDraft({ ...draft, price_colors: next });
  };

  if (!draft) {
    return <Panel className="p-8 text-center text-xs text-[#766B83]">Memuat template desain voucher...</Panel>;
  }

  const currentLogoSrc = resolveTemplateLogoSrc(draft);
  const isServerLogo = Boolean(draft.logo_url);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Pengaturan Desain Voucher
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Upload logo permanen, atur warna dinamis per harga voucher, ukuran kertas A4/Thermal, QR code, dan preview cetak langsung
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void exportVouchersToPdf(previewVouchers, draft, null, `preview-${draft.preset_key}.pdf`)}
          >
            <Download className="h-3.5 w-3.5" />
            Unduh PDF Preview
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void printVouchersViaIframe(previewVouchers, draft, null)}
          >
            <Printer className="h-3.5 w-3.5" />
            Cetak Preview
          </Button>
          {canDesign && (
            <>
              <Button variant="secondary" size="sm" onClick={() => createMut.mutate(draft)} disabled={createMut.isPending}>
                <Plus className="h-3.5 w-3.5" />
                Duplikat Baru
              </Button>
              <Button variant="primary" size="sm" onClick={() => saveMut.mutate(draft)} disabled={saveMut.isPending}>
                <Save className="h-3.5 w-3.5" />
                {saveMut.isPending ? 'Menyimpan...' : 'Simpan Desain'}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Template Switcher Bar */}
      <Panel className="p-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-[#766B83] mr-1 flex items-center gap-1.5">
          <Palette className="h-3.5 w-3.5 text-[#9333EA]" />
          Preset &amp; Template:
        </span>
        {templates.map((t) => {
          const active = t.id === draft.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => selectTemplate(t)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                active
                  ? 'bg-[#9333EA] text-white border-[#9333EA]'
                  : 'bg-[#F7F5FA] dark:bg-[#120D1D] border-[#E9E2F0] dark:border-[#34294B] hover:border-[#9333EA]/50'
              }`}
            >
              {Boolean(t.is_default) && <Check className="h-3 w-3" />}
              <span>{t.name}</span>
            </button>
          );
        })}
      </Panel>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Editor Controls */}
        <Panel className="xl:col-span-5 p-5 space-y-4 text-xs max-h-[78vh] overflow-y-auto">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Konfigurasi Visual &amp; Kertas</h3>
            {canDesign && templates.length > 1 && (
              <Button variant="ghost" size="sm" onClick={() => setDeleteConfirm(true)} className="text-[#DC2626]">
                <Trash2 className="h-3.5 w-3.5" /> Hapus
              </Button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Nama Template</label>
              <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </div>
            <div>
              <label className="block font-medium mb-1">Nama Usaha / WiFi</label>
              <Input value={draft.business_name} onChange={(e) => setDraft({ ...draft, business_name: e.target.value })} />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium mb-1">Judul Kartu Voucher</label>
              <Input value={draft.voucher_title} onChange={(e) => setDraft({ ...draft, voucher_title: e.target.value })} />
            </div>

            {/* Default fallback colors */}
            <div className="sm:col-span-2 pt-1">
              <div className="text-[11px] font-semibold text-[#766B83] dark:text-[#B5A8C9] mb-2">
                Warna Default (Jika Harga Belum Diatur)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Warna Utama</label>
                  <div className="flex gap-2">
                    <input
                      type="color"
                      value={draft.primary_color}
                      onChange={(e) => setDraft({ ...draft, primary_color: e.target.value })}
                      className="h-9 w-12 rounded-lg border border-[#E9E2F0] cursor-pointer"
                    />
                    <Input value={draft.primary_color} onChange={(e) => setDraft({ ...draft, primary_color: e.target.value })} />
                  </div>
                </div>
                <div>
                  <label className="block font-medium mb-1">Warna Sekunder</label>
                  <div className="flex gap-2">
                    <input
                      type="color"
                      value={draft.secondary_color}
                      onChange={(e) => setDraft({ ...draft, secondary_color: e.target.value })}
                      className="h-9 w-12 rounded-lg border border-[#E9E2F0] cursor-pointer"
                    />
                    <Input value={draft.secondary_color} onChange={(e) => setDraft({ ...draft, secondary_color: e.target.value })} />
                  </div>
                </div>

                <div>
                  <label className="block font-medium mb-1">Warna Latar Kartu</label>
                  <div className="flex gap-2">
                    <input
                      type="color"
                      value={draft.background_color}
                      onChange={(e) => setDraft({ ...draft, background_color: e.target.value })}
                      className="h-9 w-12 rounded-lg border border-[#E9E2F0] cursor-pointer"
                    />
                    <Input value={draft.background_color} onChange={(e) => setDraft({ ...draft, background_color: e.target.value })} />
                  </div>
                </div>
                <div>
                  <label className="block font-medium mb-1">Warna Border Kartu</label>
                  <div className="flex gap-2">
                    <input
                      type="color"
                      value={draft.border_color || '#D8B4FE'}
                      onChange={(e) => setDraft({ ...draft, border_color: e.target.value })}
                      className="h-9 w-12 rounded-lg border border-[#E9E2F0] cursor-pointer"
                    />
                    <Input value={draft.border_color || '#D8B4FE'} onChange={(e) => setDraft({ ...draft, border_color: e.target.value })} />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium mb-1">Warna Teks Default</label>
                  <div className="flex gap-2">
                    <input
                      type="color"
                      value={draft.text_color}
                      onChange={(e) => setDraft({ ...draft, text_color: e.target.value })}
                      className="h-9 w-12 rounded-lg border border-[#E9E2F0] cursor-pointer"
                    />
                    <Input value={draft.text_color} onChange={(e) => setDraft({ ...draft, text_color: e.target.value })} />
                  </div>
                </div>
              </div>
            </div>

            <div>
              <label className="block font-medium mb-1">Ukuran Kertas</label>
              <Select
                value={draft.paper_size}
                onChange={(e) => {
                  const ps = e.target.value;
                  const dims = PAPER_DIMENSIONS_MM[ps];
                  setDraft({
                    ...draft,
                    paper_size: ps,
                    columns_count: ps === 'thermal_58' || ps === 'thermal_80' ? 1 : draft.columns_count,
                    custom_paper_width_mm: dims ? dims.width : draft.custom_paper_width_mm,
                    custom_paper_height_mm: dims ? dims.height : draft.custom_paper_height_mm,
                  });
                }}
              >
                <option value="A4">A4 (210 × 297 mm)</option>
                <option value="A5">A5 (148 × 210 mm)</option>
                <option value="F4">F4 / Folio (215 × 330 mm)</option>
                <option value="thermal_58">Thermal 58 mm</option>
                <option value="thermal_80">Thermal 80 mm</option>
                <option value="custom">Ukuran Kertas Custom</option>
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Font &amp; Ukuran (px)</label>
              <div className="flex gap-2">
                <Select value={draft.font_family} onChange={(e) => setDraft({ ...draft, font_family: e.target.value })}>
                  <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
                  <option value="DM Sans">DM Sans</option>
                  <option value="Outfit">Outfit</option>
                  <option value="JetBrains Mono">JetBrains Mono</option>
                </Select>
                <Input
                  type="number"
                  min={7}
                  max={18}
                  value={draft.font_size_px}
                  onChange={(e) => setDraft({ ...draft, font_size_px: Number(e.target.value || 10) })}
                  className="w-20"
                />
              </div>
            </div>

            {draft.paper_size === 'custom' && (
              <>
                <div>
                  <label className="block font-medium mb-1">Lebar Kertas (mm)</label>
                  <Input
                    type="number"
                    value={draft.custom_paper_width_mm}
                    onChange={(e) => setDraft({ ...draft, custom_paper_width_mm: Number(e.target.value || 210) })}
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Tinggi Kertas (mm)</label>
                  <Input
                    type="number"
                    value={draft.custom_paper_height_mm}
                    onChange={(e) => setDraft({ ...draft, custom_paper_height_mm: Number(e.target.value || 297) })}
                  />
                </div>
              </>
            )}

            <div>
              <label className="block font-medium mb-1">Lebar Voucher (mm)</label>
              <Input
                type="number"
                value={draft.voucher_width_mm}
                onChange={(e) => setDraft({ ...draft, voucher_width_mm: Number(e.target.value || 62) })}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Tinggi Voucher (mm)</label>
              <Input
                type="number"
                value={draft.voucher_height_mm}
                onChange={(e) => setDraft({ ...draft, voucher_height_mm: Number(e.target.value || 36) })}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Kolom × Baris per Halaman</label>
              <div className="flex gap-2">
                <Input
                  type="number"
                  min={1}
                  max={10}
                  value={draft.columns_count}
                  onChange={(e) => {
                    const cols = Math.max(1, Number(e.target.value || 1));
                    setDraft({ ...draft, columns_count: cols, vouchers_per_page: cols * draft.rows_count });
                  }}
                />
                <Input
                  type="number"
                  min={1}
                  max={20}
                  value={draft.rows_count}
                  onChange={(e) => {
                    const rows = Math.max(1, Number(e.target.value || 1));
                    setDraft({ ...draft, rows_count: rows, vouchers_per_page: draft.columns_count * rows });
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block font-medium mb-1">Jarak (mm) &amp; Radius (px)</label>
              <div className="flex gap-2">
                <Input
                  type="number"
                  step="0.5"
                  value={draft.gap_mm}
                  onChange={(e) => setDraft({ ...draft, gap_mm: Number(e.target.value || 0) })}
                />
                <Input
                  type="number"
                  min={0}
                  value={draft.border_radius}
                  onChange={(e) => setDraft({ ...draft, border_radius: Number(e.target.value || 0) })}
                />
              </div>
            </div>

            <div>
              <label className="block font-medium mb-1">Posisi Logo</label>
              <Select value={draft.logo_position} onChange={(e) => setDraft({ ...draft, logo_position: e.target.value })}>
                <option value="left">Kiri</option>
                <option value="center">Tengah</option>
                <option value="right">Kanan</option>
                <option value="hidden">Sembunyikan</option>
              </Select>
            </div>
            <div>
              <label className="block font-medium mb-1">Posisi QR Code</label>
              <Select value={draft.qr_position} onChange={(e) => setDraft({ ...draft, qr_position: e.target.value })}>
                <option value="right">Kanan</option>
                <option value="left">Kiri</option>
                <option value="bottom">Bawah</option>
                <option value="hidden">Sembunyikan</option>
              </Select>
            </div>
          </div>

          {/* Permanent Logo Upload & Management */}
          <div className="pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="font-semibold text-[#241B32] dark:text-[#F4EFFA]">Logo Usaha pada Voucher</label>
              {currentLogoSrc && (
                <span className="text-[11px] font-medium text-[#16A34A] dark:text-emerald-400">
                  {isServerLogo ? 'Tersimpan permanen di server' : 'Siap disimpan ke server'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="h-12 w-12 rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-[#F7F5FA] dark:bg-[#120D1D] flex items-center justify-center overflow-hidden shrink-0">
                {currentLogoSrc ? (
                  <img
                    src={currentLogoSrc}
                    alt="Preview Logo Voucher"
                    className="h-full w-full object-contain p-1 bg-white"
                  />
                ) : (
                  <ImageIcon className="h-5 w-5 text-[#9D8FB5]" />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canDesign && (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={uploadLogoMut.isPending}
                      onClick={() => logoInputRef.current?.click()}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {uploadLogoMut.isPending
                        ? 'Mengupload...'
                        : currentLogoSrc
                          ? 'Ganti Logo'
                          : 'Upload Logo'}
                    </Button>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                  </>
                )}

                {canDesign && currentLogoSrc && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={deleteLogoMut.isPending}
                    onClick={() => deleteLogoMut.mutate(draft.id)}
                    className="text-[#DC2626]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {deleteLogoMut.isPending ? 'Menghapus...' : 'Hapus Logo'}
                  </Button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
              Format PNG, JPG, WEBP, atau GIF (maks 2 MB). Logo otomatis tersimpan di server dan langsung digunakan saat Generate Voucher, Preview, dan Cetak PDF.
            </p>
          </div>

          {/* Dynamic Price-Based Color Rules */}
          <div className="pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                  Warna Voucher Berdasarkan Harga
                </h4>
                <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                  Beri warna berbeda secara otomatis sesuai harga jual voucher (contoh: Rp 2.000 biru, Rp 5.000 ungu).
                </p>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.use_price_colors !== 0}
                onChange={(e) => setDraft({ ...draft, use_price_colors: e.target.checked ? 1 : 0 })}
                className="accent-[#9333EA]"
              />
              <span className="font-medium">Aktifkan warna otomatis berdasarkan harga voucher</span>
            </label>

            {canDesign && (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="secondary" size="sm" onClick={addPriceRule}>
                  <Plus className="h-3.5 w-3.5" />
                  Tambah Kategori Harga
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={loadExamplePriceRules}>
                  <Sparkles className="h-3.5 w-3.5 text-[#9333EA]" />
                  Muat Contoh (2rb, 3rb, 5rb, 50rb)
                </Button>
              </div>
            )}

            {priceRules.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D8B4FE] dark:border-[#34294B] p-3 text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                Belum ada kategori warna harga khusus. Semua voucher menggunakan Warna Default di atas.
              </div>
            ) : (
              <div className="space-y-2.5">
                {priceRules.map((rule, idx) => (
                  <div
                    key={`price-rule-${idx}`}
                    className="rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#120D1D] p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-end justify-between gap-2">
                      <div className="grid grid-cols-2 gap-2 flex-1 min-w-[200px]">
                        <div>
                          <label className="block text-[11px] font-medium mb-1">Harga (Rp)</label>
                          <Input
                            type="number"
                            min={0}
                            step={500}
                            value={rule.price}
                            onChange={(e) => updatePriceRule(idx, { price: Math.max(0, Math.round(Number(e.target.value || 0))) })}
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium mb-1">Label Kategori</label>
                          <Input
                            value={rule.label || ''}
                            placeholder="Mis. Paket Hemat"
                            onChange={(e) => updatePriceRule(idx, { label: e.target.value })}
                          />
                        </div>
                      </div>
                      {canDesign && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => removePriceRule(idx)}
                          className="text-[#DC2626] shrink-0"
                          title="Hapus kategori harga ini"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>

                    <div className="grid grid-cols-5 gap-1.5">
                      {(
                        [
                          ['primary_color', 'Utama'],
                          ['secondary_color', 'Sekunder'],
                          ['background_color', 'Latar'],
                          ['border_color', 'Border'],
                          ['text_color', 'Teks'],
                        ] as const
                      ).map(([field, lbl]) => (
                        <label key={field} className="flex flex-col items-center gap-1 cursor-pointer">
                          <span className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">{lbl}</span>
                          <input
                            type="color"
                            value={rule[field]}
                            onChange={(e) => updatePriceRule(idx, { [field]: e.target.value })}
                            className="h-7 w-full rounded border border-[#E9E2F0] dark:border-[#34294B] cursor-pointer"
                          />
                        </label>
                      ))}
                    </div>

                    {/* Mini inline color preview */}
                    <div
                      className="rounded-lg overflow-hidden border flex items-center justify-between px-2.5 py-1.5 text-[11px]"
                      style={{
                        backgroundColor: rule.background_color,
                        borderColor: rule.border_color,
                        color: rule.text_color,
                      }}
                    >
                      <span
                        className="px-2 py-0.5 rounded font-semibold text-white text-[10px]"
                        style={{
                          background: `linear-gradient(135deg, ${rule.primary_color}, ${rule.secondary_color})`,
                        }}
                      >
                        {formatRp(rule.price)}
                      </span>
                      <span
                        className="font-mono font-bold px-2 py-0.5 rounded border"
                        style={{
                          borderColor: hexToRgba(rule.primary_color, 0.35),
                          backgroundColor: hexToRgba(rule.primary_color, 0.08),
                        }}
                      >
                        849201
                      </span>
                      <span className="text-[10px] opacity-80 truncate max-w-[110px]">
                        {rule.label || 'Preview Warna'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Visibility Checkboxes */}
          <div className="pt-2 border-t border-[#E9E2F0] dark:border-[#2B223D] space-y-2">
            <label className="block font-medium">Elemen yang Ditampilkan</label>
            <div className="grid grid-cols-2 gap-2">
              {[
                ['show_username', 'Kode Voucher (Username)'],
                ['show_password', 'Password (jika mode terpisah)'],
                ['show_profile', 'Nama Profil'],
                ['show_price', 'Harga Voucher'],
                ['show_validity', 'Durasi / Masa Berlaku'],
                ['show_contact', 'Info Kontak'],
                ['show_instructions', 'Petunjuk Penggunaan'],
              ].map(([key, label]) => (
                <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean((draft as unknown as Record<string, number>)[key])}
                    onChange={(e) => setDraft({ ...draft, [key]: e.target.checked ? 1 : 0 })}
                    className="accent-[#9333EA]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div>
              <label className="block font-medium mb-1">Teks Kontak / CS</label>
              <Input value={draft.contact_text} onChange={(e) => setDraft({ ...draft, contact_text: e.target.value })} />
            </div>
            <div>
              <label className="block font-medium mb-1">Petunjuk Login Singkat</label>
              <Input value={draft.instructions_text} onChange={(e) => setDraft({ ...draft, instructions_text: e.target.value })} />
            </div>
            <label className="inline-flex items-center gap-2 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(draft.is_default)}
                onChange={(e) => setDraft({ ...draft, is_default: e.target.checked ? 1 : 0 })}
                className="accent-[#9333EA]"
              />
              <span className="font-medium">Jadikan Template Default saat Cetak Voucher</span>
            </label>
          </div>
        </Panel>

        {/* Live Preview Canvas */}
        <Panel className="xl:col-span-7 p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Live Preview Desain Voucher</h3>
              <p className="text-[11px] text-[#766B83]">
                Kertas: {draft.paper_size} · Layout {draft.columns_count} kolom × {draft.rows_count} baris ({draft.vouchers_per_page} voucher/halaman)
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">Simulasi Harga:</span>
              <Select
                value={previewMode}
                onChange={(e) => setPreviewMode(e.target.value)}
                className="w-52 text-xs py-1.5"
              >
                <option value="all">
                  {priceRules.length > 0 ? 'Semua Kategori Harga + Default' : 'Contoh Campuran (2rb & 5rb)'}
                </option>
                {priceRules.map((r, idx) => (
                  <option key={`opt-${idx}-${r.price}`} value={`price:${r.price}`}>
                    {formatRp(r.price)}{r.label ? ` (${r.label})` : ''}
                  </option>
                ))}
                <option value="default">Harga Tanpa Aturan (Warna Default)</option>
                <option value="custom">Uji Harga Custom...</option>
              </Select>
              {previewMode === 'custom' && (
                <Input
                  type="number"
                  min={0}
                  step={500}
                  value={customPreviewPrice}
                  onChange={(e) => setCustomPreviewPrice(Math.max(0, Number(e.target.value || 0)))}
                  className="w-28 py-1.5 text-xs"
                  placeholder="Nominal Rp"
                />
              )}
            </div>
          </div>

          <div className="flex-1 rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F1EDF7] dark:bg-[#100C18] p-5 overflow-auto">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, draft.columns_count))}, max-content)`,
                gap: `${Math.max(8, draft.gap_mm * 3.5)}px`,
                justifyContent: 'center',
              }}
            >
              {previewVouchers.map((v) => (
                <VoucherCardPreview key={`${v.id}-${v.selling_price}`} voucher={v} template={draft} />
              ))}
            </div>
          </div>
        </Panel>
      </div>

      <ConfirmDialog
        open={deleteConfirm}
        onClose={() => setDeleteConfirm(false)}
        onConfirm={() => deleteMut.mutate(draft.id)}
        title="Hapus Template Voucher"
        description={`Yakin ingin menghapus template '${draft.name}'?`}
        confirmLabel="Hapus Template"
        loading={deleteMut.isPending}
      />
    </div>
  );
}
