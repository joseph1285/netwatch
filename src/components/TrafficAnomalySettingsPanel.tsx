import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { Button, ConfirmDialog, Input, Panel, useToast } from './ui';

interface TrafficAnomalyConfig {
  enabled: boolean;
  multiplier: number;
  recoveryMultiplier: number;
  minBaselineMbps: number;
  windowMinutes: number;
  consecutiveBreaches: number;
  cooldownSeconds: number;
  escalationMinutes: number;
  ignoreLocalServer: boolean;
  includeMikrotik: boolean;
}

interface TrafficAnomalyResponse {
  config: TrafficAnomalyConfig;
  stats: {
    activeCount: number;
    resolvedCount: number;
    totalCount: number;
  };
}

export function TrafficAnomalySettingsPanel() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirmClear, setConfirmClear] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['traffic-anomaly-settings'],
    queryFn: () => apiFetch<TrafficAnomalyResponse>('/api/alerts/traffic-anomaly/settings'),
  });

  const [draft, setDraft] = useState<TrafficAnomalyConfig>({
    enabled: true,
    multiplier: 4.0,
    recoveryMultiplier: 2.0,
    minBaselineMbps: 5,
    windowMinutes: 15,
    consecutiveBreaches: 3,
    cooldownSeconds: 1800,
    escalationMinutes: 30,
    ignoreLocalServer: true,
    includeMikrotik: true,
  });

  useEffect(() => {
    if (data?.config) {
      setDraft(data.config);
    }
  }, [data?.config]);

  const saveMut = useMutation({
    mutationFn: (payload: TrafficAnomalyConfig) =>
      apiFetch<{ ok: boolean; config: TrafficAnomalyConfig }>('/api/alerts/traffic-anomaly/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setDraft(res.config);
      void queryClient.invalidateQueries({ queryKey: ['traffic-anomaly-settings'] });
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      toast({
        title: 'Pengaturan Traffic Anomaly disimpan',
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan pengaturan',
        description: (err as Error).message,
        variant: 'error',
      });
    },
  });

  const clearMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; deleted: number }>('/api/alerts/traffic-anomaly/clear-resolved', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setConfirmClear(false);
      void queryClient.invalidateQueries({ queryKey: ['traffic-anomaly-settings'] });
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      toast({
        title: `${res.deleted} riwayat alert Traffic Anomaly dibersihkan`,
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: 'Gagal membersihkan riwayat',
        description: (err as Error).message,
        variant: 'error',
      });
    },
  });

  const stats = data?.stats;

  return (
    <Panel className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E9E2F0] dark:border-[#2C2240]">
        <div className="flex items-start gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-[#9333EA]/10 text-[#9333EA] flex items-center justify-center shrink-0">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
              Deteksi Anomali Trafik (Traffic Anomaly)
            </h3>
            <p className="text-xs text-[#766B83] dark:text-slate-400">
              Atur sensitivitas lonjakan bandwidth agar alert tidak terlalu sering muncul. Default mengabaikan server lokal (127.0.0.1).
            </p>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#241B32] dark:text-slate-100 cursor-pointer shrink-0">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            className="h-4 w-4 accent-[#9333EA] cursor-pointer"
          />
          <span>{draft.enabled ? 'Aktif' : 'Nonaktif'}</span>
        </label>
      </div>

      {isLoading ? (
        <p className="text-xs text-[#766B83] dark:text-slate-400">Memuat pengaturan...</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
            <div>
              <label className="block font-medium text-[#766B83] dark:text-slate-400 mb-1">
                Ambang Spike (×)
              </label>
              <Input
                type="number"
                step="0.5"
                min={1.5}
                max={50}
                value={draft.multiplier}
                onChange={(e) => setDraft({ ...draft, multiplier: Number(e.target.value || 4) })}
                className="py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-[#766B83] dark:text-slate-400 mb-1">
                Resolve (&lt; ×)
              </label>
              <Input
                type="number"
                step="0.5"
                min={1}
                max={49}
                value={draft.recoveryMultiplier}
                onChange={(e) => setDraft({ ...draft, recoveryMultiplier: Number(e.target.value || 2) })}
                className="py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-[#766B83] dark:text-slate-400 mb-1">
                Min Baseline (Mbps)
              </label>
              <Input
                type="number"
                step="0.5"
                min={0.1}
                max={10000}
                value={draft.minBaselineMbps}
                onChange={(e) => setDraft({ ...draft, minBaselineMbps: Number(e.target.value || 5) })}
                className="py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-[#766B83] dark:text-slate-400 mb-1">
                Window (menit)
              </label>
              <Input
                type="number"
                min={5}
                max={180}
                value={draft.windowMinutes}
                onChange={(e) => setDraft({ ...draft, windowMinutes: Number(e.target.value || 15) })}
                className="py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-[#766B83] dark:text-slate-400 mb-1">
                Breaches (×)
              </label>
              <Input
                type="number"
                min={1}
                max={20}
                value={draft.consecutiveBreaches}
                onChange={(e) => setDraft({ ...draft, consecutiveBreaches: Number(e.target.value || 3) })}
                className="py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-[#766B83] dark:text-slate-400 mb-1">
                Cooldown (menit)
              </label>
              <Input
                type="number"
                min={1}
                max={1440}
                value={Math.round(draft.cooldownSeconds / 60)}
                onChange={(e) =>
                  setDraft({ ...draft, cooldownSeconds: Math.max(60, Number(e.target.value || 30) * 60) })
                }
                className="py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-[#766B83] dark:text-slate-400 mb-1">
                Eskalasi (menit)
              </label>
              <Input
                type="number"
                min={0}
                max={1440}
                value={draft.escalationMinutes}
                onChange={(e) => setDraft({ ...draft, escalationMinutes: Math.max(0, Number(e.target.value || 0)) })}
                className="py-1.5 text-xs font-mono"
                title="Isi 0 untuk menonaktifkan eskalasi ke Critical"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer text-[#241B32] dark:text-slate-200">
              <input
                type="checkbox"
                checked={draft.ignoreLocalServer}
                onChange={(e) => setDraft({ ...draft, ignoreLocalServer: e.target.checked })}
                className="h-4 w-4 accent-[#9333EA] cursor-pointer"
              />
              <span>Abaikan server lokal (127.0.0.1 / localhost)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer text-[#241B32] dark:text-slate-200">
              <input
                type="checkbox"
                checked={draft.includeMikrotik}
                onChange={(e) => setDraft({ ...draft, includeMikrotik: e.target.checked })}
                className="h-4 w-4 accent-[#9333EA] cursor-pointer"
              />
              <span>Pantau anomali trafik pada perangkat MikroTik</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F1ECF7] dark:border-[#2C2240]">
            <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono tabular-nums">
              Riwayat anomali: {stats?.activeCount ?? 0} aktif · {stats?.resolvedCount ?? 0} resolved · Eskalasi 0 = nonaktif
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!stats?.resolvedCount || clearMut.isPending}
                onClick={() => setConfirmClear(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Bersihkan Riwayat Resolved
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={saveMut.isPending}
                onClick={() => saveMut.mutate(draft)}
              >
                <Save className="h-3.5 w-3.5" />
                {saveMut.isPending ? 'Menyimpan...' : 'Simpan Pengaturan Anomali'}
              </Button>
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        onConfirm={() => clearMut.mutate()}
        title="Bersihkan Riwayat Traffic Anomaly"
        description={`Hapus ${stats?.resolvedCount ?? 0} riwayat alert Traffic Anomaly yang sudah berstatus Resolved? Alert aktif tidak akan dihapus.`}
        confirmLabel="Hapus Riwayat"
        loading={clearMut.isPending}
      />
    </Panel>
  );
}
