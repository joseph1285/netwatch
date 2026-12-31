import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, Send, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { Button, Input, Panel, Select, useToast } from '../ui';

interface BackupSchedule {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  hour_hhmm: string;
  weekday: number;
  channel_id: number | null;
  keep_files: number;
  last_sent_at: string | null;
  last_error: string;
}

interface TelegramChannelOption {
  id: number;
  name: string;
  enabled: number | boolean;
}

const WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

export function TelegramBackupScheduleCard() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data } = useQuery({
    queryKey: ['billing-telegram-backup-schedule'],
    queryFn: () =>
      apiFetch<{ schedule: BackupSchedule; channels: TelegramChannelOption[] }>(
        '/api/billing/backups/telegram-schedule'
      ),
  });

  const [form, setForm] = useState<BackupSchedule>({
    enabled: false,
    frequency: 'daily',
    hour_hhmm: '02:00',
    weekday: 0,
    channel_id: null,
    keep_files: 14,
    last_sent_at: null,
    last_error: '',
  });

  useEffect(() => {
    if (data?.schedule) setForm(data.schedule);
  }, [data?.schedule]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/billing/backups/telegram-schedule', {
        method: 'PUT',
        body: JSON.stringify(form),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['billing-telegram-backup-schedule'] });
      toast({ title: 'Jadwal backup otomatis Telegram disimpan', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan jadwal',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    },
  });

  const sendNowMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; backupName: string; sentCount: number; errors: string[] }>(
        '/api/billing/backups/telegram-send-now',
        {
          method: 'POST',
          body: JSON.stringify({ channel_id: form.channel_id }),
        }
      ),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['billing-backups'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-telegram-backup-schedule'] });
      toast({
        title: `Backup terkirim ke Telegram (${res.backupName})`,
        description: `${res.sentCount} channel menerima file snapshot JSON.`,
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: 'Gagal kirim backup ke Telegram',
        description: err instanceof Error ? err.message : 'Pastikan channel Telegram aktif di Alert & Aturan',
        variant: 'error',
      });
    },
  });

  const channels = data?.channels || [];

  return (
    <Panel className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold">Backup Database Otomatis ke Telegram</h3>
            <p className="text-[11px] text-[#766B83] dark:text-slate-400">
              Kirim snapshot database JSON secara rutin langsung ke channel Telegram Admin Anda agar data pelanggan &amp; pembukuan selalu aman.
            </p>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            className="h-4 w-4 accent-[#9333EA]"
          />
          <span>{form.enabled ? 'Aktif' : 'Nonaktif'}</span>
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div>
          <label className="block mb-1 font-medium">Frekuensi</label>
          <Select
            value={form.frequency}
            onChange={(e) => setForm({ ...form, frequency: e.target.value as 'daily' | 'weekly' })}
          >
            <option value="daily">Harian</option>
            <option value="weekly">Mingguan</option>
          </Select>
        </div>
        {form.frequency === 'weekly' && (
          <div>
            <label className="block mb-1 font-medium">Hari Pengiriman</label>
            <Select
              value={String(form.weekday)}
              onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })}
            >
              {WEEKDAYS.map((day, idx) => (
                <option key={day} value={idx}>{day}</option>
              ))}
            </Select>
          </div>
        )}
        <div>
          <label className="block mb-1 font-medium">Jam Backup</label>
          <Input
            type="time"
            value={form.hour_hhmm}
            onChange={(e) => setForm({ ...form, hour_hhmm: e.target.value })}
          />
        </div>
        <div>
          <label className="block mb-1 font-medium">Channel Telegram Tujuan</label>
          <Select
            value={form.channel_id ? String(form.channel_id) : ''}
            onChange={(e) => setForm({ ...form, channel_id: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">Semua Channel Telegram Aktif</option>
            {channels.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name} {ch.enabled ? '' : '(Nonaktif)'}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label className="block mb-1 font-medium">Simpan Backup Otomatis (File)</label>
          <Input
            type="number"
            min={3}
            max={90}
            value={form.keep_files}
            onChange={(e) => setForm({ ...form, keep_files: Math.max(3, Math.min(90, Number(e.target.value) || 14)) })}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E9E2F0] dark:border-[#2C2240] text-[11px] text-[#766B83] dark:text-slate-400">
        <div>
          {form.last_sent_at
            ? `Terakhir terkirim: ${new Date(form.last_sent_at).toLocaleString('id-ID')}`
            : 'Belum pernah dikirim ke Telegram.'}
          {form.last_error ? <span className="ml-2 text-rose-500">· Error: {form.last_error}</span> : null}
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={sendNowMutation.isPending}
            onClick={() => sendNowMutation.mutate()}
          >
            <Send className="h-3.5 w-3.5" />
            {sendNowMutation.isPending ? 'Mengirim...' : 'Kirim Backup Sekarang'}
          </Button>
          <Button
            size="sm"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            <Save className="h-3.5 w-3.5" />
            {saveMutation.isPending ? 'Menyimpan...' : 'Simpan Jadwal'}
          </Button>
        </div>
      </div>
    </Panel>
  );
}
