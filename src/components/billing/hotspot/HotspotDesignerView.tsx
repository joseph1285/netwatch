import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, Palette, Plus, Printer, Save, Trash2, Upload } from 'lucide-react';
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
  exportVouchersToPdf,
  PAPER_DIMENSIONS_MM,
  printVouchersViaIframe,
  useHasPermission,
  VoucherCardPreview,
  type HotspotTemplateItem,
  type HotspotVoucherItem,
} from './HotspotShared';

const SAMPLE_VOUCHERS: HotspotVoucherItem[] = Array.from({ length: 6 }).map((_, idx) => ({
  id: idx + 1,
  router_id: 1,
  profile_name: idx % 2 === 0 ? '1Hari-5Mbps' : '3Jam-3Mbps',
  mikrotik_id: `*${idx + 1}`,
  source: 'generator',
  server: 'hotspot1',
  username: `KW-${849201 + idx}`,
  password: `${7319 + idx}`,
  same_user_pass: 0,
  is_pin: 0,
  no_password: 0,
  prefix: 'KW-',
  comment: 'Preview',
  limit_uptime: idx % 2 === 0 ? '1d' : '3h',
  limit_bytes_total: 0,
  selling_price: idx % 2 === 0 ? 5000 : 2000,
  validity_text: idx % 2 === 0 ? '1 Hari' : '3 Jam',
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
}));

export function HotspotDesignerView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const canDesign = useHasPermission('hotspot:design');

  const { data: templates = [] } = useQuery({
    queryKey: ['billing', 'hotspot', 'templates'],
    queryFn: () => apiFetch<HotspotTemplateItem[]>('/api/billing/hotspot/templates'),
  });

  const [selectedId, setSelectedId] = useState<number>(0);
  const [draft, setDraft] = useState<HotspotTemplateItem | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);

  useEffect(() => {
    if (templates.length > 0 && (!selectedId || !templates.some((t) => t.id === selectedId))) {
      const def = templates.find((t) => t.is_default) || templates[0];
      setSelectedId(def.id);
      setDraft({ ...def });
    }
  }, [templates, selectedId]);

  const selectTemplate = (tpl: HotspotTemplateItem) => {
    setSelectedId(tpl.id);
    setDraft({ ...tpl });
  };

  const saveMut = useMutation({
    mutationFn: (tpl: HotspotTemplateItem) =>
      apiFetch<HotspotTemplateItem>(`/api/billing/hotspot/templates/${tpl.id}`, {
        method: 'PUT',
        body: JSON.stringify(tpl),
      }),
    onSuccess: (updated) => {
      toast({ tone: 'success', title: 'Template Disimpan', message: `Desain '${updated.name}' berhasil disimpan.` });
      setDraft(updated);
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
        }),
      }),
    onSuccess: (created) => {
      toast({ tone: 'success', title: 'Template Baru Dibuat', message: `Template '${created.name}' ditambahkan.` });
      setSelectedId(created.id);
      setDraft(created);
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

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !draft) return;
    if (file.size > 600_000) {
      toast({ tone: 'error', title: 'Logo Terlalu Besar', message: 'Ukuran logo maksimal 600 KB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDraft({ ...draft, logo_data_url: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  if (!draft) {
    return <Panel className="p-8 text-center text-xs text-[#766B83]">Memuat template desain voucher...</Panel>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Pengaturan Desain Voucher
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Kustomisasi template kartu voucher, ukuran kertas A4/Thermal, QR code, dan preview cetak langsung
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void exportVouchersToPdf(SAMPLE_VOUCHERS, draft, null, `preview-${draft.preset_key}.pdf`)}
          >
            <Download className="h-3.5 w-3.5" />
            Unduh PDF Preview
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void printVouchersViaIframe(SAMPLE_VOUCHERS, draft, null)}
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
                {saveMut.isPending ? 'Menyimpan...' : 'Simpan Template'}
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
        <Panel className="xl:col-span-5 p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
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
              <label className="block font-medium mb-1">Warna Teks</label>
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

          {/* Logo Upload */}
          <div className="pt-2 border-t border-[#E9E2F0] dark:border-[#2B223D] space-y-2">
            <label className="block font-medium">Logo Usaha pada Voucher</label>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-[#F7F5FA] dark:bg-[#120D1D] cursor-pointer hover:border-[#9333EA]">
                <Upload className="h-3.5 w-3.5" />
                <span>Upload Logo</span>
                <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
              </label>
              {draft.logo_data_url && (
                <Button variant="ghost" size="sm" onClick={() => setDraft({ ...draft, logo_data_url: '' })}>
                  Hapus Logo
                </Button>
              )}
            </div>
          </div>

          {/* Visibility Checkboxes */}
          <div className="pt-2 border-t border-[#E9E2F0] dark:border-[#2B223D] space-y-2">
            <label className="block font-medium">Elemen yang Ditampilkan</label>
            <div className="grid grid-cols-2 gap-2">
              {[
                ['show_username', 'Username'],
                ['show_password', 'Password'],
                ['show_profile', 'Nama Profil'],
                ['show_price', 'Harga Voucher'],
                ['show_validity', 'Masa Berlaku'],
                ['show_contact', 'Info Kontak'],
                ['show_instructions', 'Petunjuk Login'],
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Live Preview Desain Voucher</h3>
              <p className="text-[11px] text-[#766B83]">
                Kertas: {draft.paper_size} · Layout {draft.columns_count} kolom × {draft.rows_count} baris ({draft.vouchers_per_page} voucher/halaman)
              </p>
            </div>
          </div>

          <div className="flex-1 rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F1EDF7] dark:bg-[#100C18] p-5 overflow-auto">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${Math.min(4, Math.max(1, draft.columns_count))}, max-content)`,
                gap: `${Math.max(4, draft.gap_mm * 3.5)}px`,
                justifyContent: 'center',
              }}
            >
              {SAMPLE_VOUCHERS.slice(0, Math.max(2, Math.min(6, draft.vouchers_per_page))).map((v) => (
                <VoucherCardPreview key={v.id} voucher={v} template={draft} />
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
