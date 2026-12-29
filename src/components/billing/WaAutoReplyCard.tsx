import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquareReply, Save } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { Button, Input, Panel, useToast } from '../ui';

interface WaAutoReplyResponse {
  enabled: boolean;
  cooldown_hours: number;
  delay_seconds: number;
  template_message: string;
  context: {
    isp_name: string;
    admin_phone: string;
    admin_wa_link: string;
  };
  preview: string;
}

export function WaAutoReplyCard() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data } = useQuery({
    queryKey: ['billing-wa-auto-reply'],
    queryFn: () => apiFetch<WaAutoReplyResponse>('/api/billing/whatsapp/auto-reply'),
  });

  const [enabled, setEnabled] = useState(true);
  const [cooldownHours, setCooldownHours] = useState(12);
  const [delaySeconds, setDelaySeconds] = useState(3);
  const [templateMessage, setTemplateMessage] = useState('');

  useEffect(() => {
    if (!data) return;
    setEnabled(Boolean(data.enabled));
    setCooldownHours(Number(data.cooldown_hours || 12));
    setDelaySeconds(Number(data.delay_seconds || 3));
    setTemplateMessage(data.template_message || '');
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch<WaAutoReplyResponse>('/api/billing/whatsapp/auto-reply', {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          cooldown_hours: cooldownHours,
          delay_seconds: delaySeconds,
          template_message: templateMessage,
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['billing-wa-auto-reply'] });
      toast({
        title: 'Balasan otomatis WA Gateway disimpan',
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan balasan otomatis',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    },
  });

  const ctx = data?.context || { isp_name: 'Khalifa Network', admin_phone: '-', admin_wa_link: '' };
  const livePreview = (() => {
    let out = (templateMessage || '')
      .replace(/{{\s*isp_name\s*}}/g, ctx.isp_name)
      .replace(/{{\s*admin_phone\s*}}/g, ctx.admin_phone)
      .replace(/{{\s*admin_wa_link\s*}}/g, ctx.admin_wa_link);
    if (!ctx.admin_wa_link) {
      out = out.replace(/^.*https:\/\/wa\.me\/.*\r?\n?/gm, '');
    }
    return out.trim();
  })();

  return (
    <Panel className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] dark:text-[#D8B4FE] flex items-center justify-center shrink-0">
            <MessageSquareReply className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold">Balasan Otomatis Pesan Masuk (Bot Server)</h3>
            <p className="text-[11px] text-[#766B83] dark:text-slate-400">
              Otomatis membalas chat pribadi yang masuk ke nomor WA Gateway menggunakan nomor WA Admin dari{' '}
              <strong>Pengaturan Bisnis</strong> ({ctx.admin_phone}). Grup, status/story, channel, dan pesan diri sendiri diabaikan.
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
        <div className="lg:col-span-7 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-medium">Jeda / Cooldown per Nomor (Jam)</label>
              <Input
                type="number"
                min={1}
                max={168}
                value={cooldownHours}
                onChange={(e) => setCooldownHours(Math.min(168, Math.max(1, Number(e.target.value) || 1)))}
              />
              <div className="text-[10px] text-[#766B83] dark:text-slate-400 mt-0.5">
                Mencegah spam &amp; blokir nomor bot (maks. 1 balasan per {cooldownHours} jam per pengirim).
              </div>
            </div>
            <div>
              <label className="block mb-1 font-medium">Delay Balasan (Detik)</label>
              <Input
                type="number"
                min={1}
                max={30}
                value={delaySeconds}
                onChange={(e) => setDelaySeconds(Math.min(30, Math.max(1, Number(e.target.value) || 1)))}
              />
              <div className="text-[10px] text-[#766B83] dark:text-slate-400 mt-0.5">
                Jeda singkat agar pengiriman terasa lebih natural.
              </div>
            </div>
          </div>

          <div>
            <label className="block mb-1 font-medium">Teks Balasan Otomatis</label>
            <textarea
              rows={6}
              value={templateMessage}
              onChange={(e) => setTemplateMessage(e.target.value)}
              className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-white dark:bg-[#161124] px-3 py-2 text-xs font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#9333EA]/40"
              placeholder="Mohon maaf, ini adalah nomor bot server otomatis..."
            />
            <div className="text-[10px] text-[#766B83] dark:text-slate-400 mt-1">
              Variabel otomatis: <code>{'{{isp_name}}'}</code>, <code>{'{{admin_phone}}'}</code> (dari Pengaturan Bisnis),{' '}
              <code>{'{{admin_wa_link}}'}</code> (link wa.me otomatis).
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 flex flex-col justify-between gap-3">
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3 space-y-2 flex-1">
            <div className="text-[11px] font-semibold text-[#7E22CE] dark:text-[#D8B4FE]">
              Pratinjau Pesan yang Dikirim
            </div>
            <div className="whitespace-pre-wrap text-xs text-[#241B32] dark:text-slate-100 leading-relaxed">
              {livePreview || 'Teks balasan masih kosong.'}
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              size="sm"
              disabled={saveMutation.isPending || !templateMessage.trim()}
              onClick={() => saveMutation.mutate()}
            >
              <Save className="h-3.5 w-3.5" />
              {saveMutation.isPending ? 'Menyimpan...' : 'Simpan Balasan Otomatis'}
            </Button>
          </div>
        </div>
      </div>
    </Panel>
  );
}
