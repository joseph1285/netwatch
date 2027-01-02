import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Play, Plus, Save, ShieldCheck, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { Button, Input, Panel, useToast } from '../ui';

interface WaStatusBotResponse {
  enabled: boolean;
  whitelist_phones: string[];
  allow_sync_command: boolean;
  list_limit: number;
  cooldown_seconds: number;
  provider: 'baileys' | 'cloud_api';
  session_status: string;
}

function normalizePhoneClient(raw: string): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

function formatPhoneDisplay(digits: string): string {
  if (!digits) return '';
  return `+${digits}`;
}

const COMMAND_GUIDE = [
  { cmd: 'CEK / RINGKASAN', desc: 'Total pelanggan online, offline, isolir & belum lunas' },
  { cmd: 'OFFLINE [cabang]', desc: 'Daftar pelanggan yang sedang offline' },
  { cmd: 'ONLINE [cabang]', desc: 'Daftar pelanggan yang sedang online' },
  { cmd: 'ISOLIR [cabang]', desc: 'Daftar pelanggan yang terisolir & sisa tagihan' },
  { cmd: 'CARI <kata kunci>', desc: 'Detail 1 pelanggan (nama, kode, PPPoE, IP, WA)' },
  { cmd: 'CABANG <nama>', desc: 'Ringkasan status khusus 1 cabang' },
  { cmd: 'SINKRON', desc: 'Tarik ulang status live dari MikroTik' },
  { cmd: 'HELP', desc: 'Tampilkan panduan perintah di WhatsApp' },
];

export function WaStatusBotCard() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data } = useQuery({
    queryKey: ['billing-wa-status-bot'],
    queryFn: () => apiFetch<WaStatusBotResponse>('/api/billing/whatsapp/status-bot'),
  });

  const [enabled, setEnabled] = useState(false);
  const [whitelist, setWhitelist] = useState<string[]>([]);
  const [phoneInput, setPhoneInput] = useState('');
  const [allowSync, setAllowSync] = useState(true);
  const [listLimit, setListLimit] = useState(15);
  const [cooldownSeconds, setCooldownSeconds] = useState(2);

  const [testCmd, setTestCmd] = useState('CEK');
  const [previewOutput, setPreviewOutput] = useState('');

  useEffect(() => {
    if (!data) return;
    setEnabled(Boolean(data.enabled));
    setWhitelist(Array.isArray(data.whitelist_phones) ? data.whitelist_phones : []);
    setAllowSync(data.allow_sync_command !== false);
    setListLimit(Number(data.list_limit || 15));
    setCooldownSeconds(Number(data.cooldown_seconds ?? 2));
  }, [data]);

  const addPhonesFromInput = (raw: string) => {
    const parts = raw.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
    if (parts.length === 0) return;
    const valid: string[] = [];
    let skipped = 0;
    for (const part of parts) {
      const norm = normalizePhoneClient(part);
      if (norm.length >= 8 && norm.length <= 16) {
        valid.push(norm);
      } else {
        skipped++;
      }
    }
    if (valid.length > 0) {
      setWhitelist((prev) => Array.from(new Set([...prev, ...valid])));
      setPhoneInput('');
    }
    if (skipped > 0) {
      toast({
        title: `${skipped} nomor dilewati`,
        description: 'Format nomor harus 8–16 digit (contoh: 081234567890 atau 6281234567890).',
        variant: 'error',
      });
    }
  };

  const removePhone = (phone: string) => {
    setWhitelist((prev) => prev.filter((p) => p !== phone));
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const pending = phoneInput.trim()
        ? phoneInput
            .split(/[\n,;]+/)
            .map((s) => normalizePhoneClient(s))
            .filter((d) => d.length >= 8 && d.length <= 16)
        : [];
      const mergedPhones = Array.from(new Set([...whitelist, ...pending]));
      return apiFetch<WaStatusBotResponse>('/api/billing/whatsapp/status-bot', {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          whitelist_phones: mergedPhones,
          allow_sync_command: allowSync,
          list_limit: listLimit,
          cooldown_seconds: cooldownSeconds,
        }),
      });
    },
    onSuccess: (res) => {
      setPhoneInput('');
      setWhitelist(res.whitelist_phones || []);
      void queryClient.invalidateQueries({ queryKey: ['billing-wa-status-bot'] });
      toast({
        title: 'Bot Cek Status WhatsApp disimpan',
        description: res.enabled
          ? `Aktif untuk ${res.whitelist_phones.length} nomor Admin/Teknisi.`
          : 'Saat ini berstatus nonaktif.',
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan Bot Cek Status',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    },
  });

  const previewMutation = useMutation({
    mutationFn: (cmd: string) =>
      apiFetch<{ matched: boolean; reply: string }>('/api/billing/whatsapp/status-bot/preview', {
        method: 'POST',
        body: JSON.stringify({
          command: cmd,
          list_limit: listLimit,
          allow_sync_command: allowSync,
        }),
      }),
    onSuccess: (res) => {
      setPreviewOutput(res.reply || '');
    },
    onError: (err) => {
      toast({
        title: 'Gagal menguji perintah',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    },
  });

  const isCloudApi = data?.provider === 'cloud_api';

  return (
    <Panel className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 flex items-center justify-center shrink-0">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold">Bot Cek Status Pelanggan (Whitelist Admin &amp; Teknisi)</h3>
            <p className="text-[11px] text-[#766B83] dark:text-slate-400">
              Izinkan nomor Admin/Teknisi terdaftar mengecek pelanggan aktif, offline, terisolir, dan detail tagihan langsung via chat WhatsApp.
            </p>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer select-none">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-4 w-4 accent-[#9333EA]"
          />
          <span>{enabled ? 'Aktif' : 'Nonaktif'}</span>
        </label>
      </div>

      {isCloudApi && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
          Catatan: Saat ini provider aktif adalah <strong>WhatsApp Cloud API</strong>. Pembacaan perintah masuk otomatis saat ini tersedia pada mode <strong>Baileys Web</strong>.
        </div>
      )}

      {enabled && whitelist.length === 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
          Tambahkan minimal 1 nomor WhatsApp Admin/Teknisi ke whitelist agar bot dapat merespons perintah.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
        <div className="lg:col-span-7 space-y-4">
          {/* Whitelist input */}
          <div className="space-y-2">
            <label className="flex items-center gap-1.5 font-medium">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span>Whitelist Nomor Admin / Teknisi ({whitelist.length})</span>
            </label>
            <div className="flex gap-2">
              <Input
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addPhonesFromInput(phoneInput);
                  }
                }}
                placeholder="081234567890 (bisa pisah koma untuk banyak nomor)"
                className="flex-1"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => addPhonesFromInput(phoneInput)}
                disabled={!phoneInput.trim()}
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah
              </Button>
            </div>
            {whitelist.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {whitelist.map((phone) => (
                  <span
                    key={phone}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F3E8FF] dark:bg-[#2C2240] text-[#6B21A8] dark:text-[#E9D5FF] text-[11px] font-medium"
                  >
                    {formatPhoneDisplay(phone)}
                    <button
                      type="button"
                      onClick={() => removePhone(phone)}
                      className="hover:text-rose-500 cursor-pointer"
                      aria-label={`Hapus ${phone}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                Belum ada nomor whitelist. Hanya nomor di daftar ini yang dapat menjalankan perintah status pelanggan.
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-medium">Maks. Daftar per Balasan</label>
              <Input
                type="number"
                min={5}
                max={40}
                value={listLimit}
                onChange={(e) => setListLimit(Math.min(40, Math.max(5, Number(e.target.value) || 15)))}
              />
              <div className="text-[10px] text-[#766B83] dark:text-slate-400 mt-0.5">
                Membatasi daftar OFFLINE / ONLINE / ISOLIR (5–40 baris).
              </div>
            </div>
            <div>
              <label className="block mb-1 font-medium">Jeda Perintah (Detik)</label>
              <Input
                type="number"
                min={0}
                max={30}
                value={cooldownSeconds}
                onChange={(e) => setCooldownSeconds(Math.min(30, Math.max(0, Number(e.target.value) || 0)))}
              />
              <div className="text-[10px] text-[#766B83] dark:text-slate-400 mt-0.5">
                Terpisah dari cooldown auto-reply umum agar admin bisa cek cepat.
              </div>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allowSync}
              onChange={(e) => setAllowSync(e.target.checked)}
              className="h-4 w-4 accent-[#9333EA]"
            />
            <span>Izinkan perintah <strong>SINKRON</strong> untuk menarik status live dari MikroTik</span>
          </label>

          {/* Compact command guide */}
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3 space-y-1.5">
            <div className="text-[11px] font-semibold text-[#7E22CE] dark:text-[#D8B4FE]">
              Daftar Perintah Chat WhatsApp
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
              {COMMAND_GUIDE.map((item) => (
                <div key={item.cmd} className="leading-snug">
                  <code className="font-semibold text-[#241B32] dark:text-slate-100">{item.cmd}</code>
                  <span className="text-[#766B83] dark:text-slate-400"> — {item.desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Preview & Save column */}
        <div className="lg:col-span-5 flex flex-col justify-between gap-3">
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3 space-y-2.5 flex-1 flex flex-col">
            <div className="text-[11px] font-semibold text-[#7E22CE] dark:text-[#D8B4FE]">
              Uji Coba Balasan Perintah
            </div>
            <div className="flex gap-2">
              <Input
                value={testCmd}
                onChange={(e) => setTestCmd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    previewMutation.mutate(testCmd);
                  }
                }}
                placeholder="Ketik: CEK, OFFLINE, ISOLIR, CARI..."
                className="flex-1"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={previewMutation.isPending || !testCmd.trim()}
                onClick={() => previewMutation.mutate(testCmd)}
              >
                <Play className="h-3.5 w-3.5" />
                Uji
              </Button>
            </div>
            <div className="whitespace-pre-wrap text-[11px] font-mono leading-relaxed text-[#241B32] dark:text-slate-100 bg-white dark:bg-[#161124] border border-[#E9E2F0] dark:border-[#2C2240] rounded-lg p-2.5 flex-1 min-h-[140px] max-h-[260px] overflow-y-auto">
              {previewOutput || 'Klik "Uji" untuk melihat contoh balasan bot dari data pelanggan saat ini.'}
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              size="sm"
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
            >
              <Save className="h-3.5 w-3.5" />
              {saveMutation.isPending ? 'Menyimpan...' : 'Simpan Pengaturan Bot'}
            </Button>
          </div>
        </div>
      </div>
    </Panel>
  );
}
