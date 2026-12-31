import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, WifiOff } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { Panel, Select } from '../ui';

interface OfflineFreqRow {
  customer_id: number;
  customer_code: string;
  full_name: string;
  area: string;
  connection_status: string;
  service_type: string;
  account: string;
  router_name: string;
  odp_name: string;
  rx_power_dbm: number | null;
  offline_count: number;
  total_downtime_sec: number;
  last_offline_at: string | null;
}

interface CurrentOfflineRow {
  customer_id: number;
  customer_code: string;
  full_name: string;
  area: string;
  service_type: string;
  account: string;
  router_name: string;
  odp_name: string;
  rx_power_dbm: number | null;
  offline_since_at: string | null;
}

interface OfflineAnalyticsResponse {
  days: number;
  totalEvents: number;
  uniqueCustomers: number;
  currentOfflineCount: number;
  items: OfflineFreqRow[];
  currentOffline: CurrentOfflineRow[];
}

function formatDuration(sec: number): string {
  if (sec <= 0) return '-';
  if (sec < 60) return `${sec} dtk`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} mnt`;
  const hrs = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hrs} j ${remMin} mnt` : `${hrs} jam`;
}

export function OfflineAnalyticsPanel() {
  const [days, setDays] = useState(30);
  const [tab, setTab] = useState<'frequent' | 'current'>('frequent');

  const { data, isLoading } = useQuery({
    queryKey: ['billing-offline-analytics', days],
    queryFn: () => apiFetch<OfflineAnalyticsResponse>(`/api/billing/analytics/offline?days=${days}`),
  });

  const freqItems = data?.items || [];
  const curItems = data?.currentOffline || [];

  return (
    <Panel className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Activity className="h-4 w-4 text-rose-500" />
            Analitik Pelanggan Sering Offline / Gangguan
          </h3>
          <p className="text-[11px] text-[#766B83] dark:text-slate-400">
            Deteksi dini pelanggan yang sering putus lengkap dengan ODP &amp; redaman optik (Rx dBm) dari GenieACS.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] overflow-hidden">
            <button
              type="button"
              onClick={() => setTab('frequent')}
              className={`px-3 py-1.5 font-semibold cursor-pointer ${
                tab === 'frequent' ? 'bg-[#9333EA] text-white' : 'text-[#766B83] dark:text-slate-300'
              }`}
            >
              Riwayat Sering Putus ({freqItems.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('current')}
              className={`px-3 py-1.5 font-semibold cursor-pointer ${
                tab === 'current' ? 'bg-rose-600 text-white' : 'text-[#766B83] dark:text-slate-300'
              }`}
            >
              Offline Saat Ini ({curItems.length})
            </button>
          </div>
          {tab === 'frequent' && (
            <Select value={String(days)} onChange={(e) => setDays(Number(e.target.value))} className="w-32">
              <option value="7">7 Hari</option>
              <option value="14">14 Hari</option>
              <option value="30">30 Hari</option>
              <option value="90">90 Hari</option>
            </Select>
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 text-xs">
        <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3">
          <div className="text-[11px] text-[#766B83] dark:text-slate-400">Total Kejadian Putus ({days}h)</div>
          <div className="text-base font-bold font-mono">{data?.totalEvents ?? 0}</div>
        </div>
        <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3">
          <div className="text-[11px] text-[#766B83] dark:text-slate-400">Pelanggan Terdampak</div>
          <div className="text-base font-bold font-mono">{data?.uniqueCustomers ?? 0}</div>
        </div>
        <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] p-3">
          <div className="text-[11px] text-rose-600 dark:text-rose-400 flex items-center gap-1">
            <WifiOff className="h-3 w-3" /> Sedang Offline
          </div>
          <div className="text-base font-bold font-mono text-rose-600 dark:text-rose-400">{data?.currentOfflineCount ?? 0}</div>
        </div>
      </div>

      <div className="overflow-x-auto">
        {tab === 'frequent' ? (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                <th className="py-2.5 text-left font-semibold">Pelanggan</th>
                <th className="py-2.5 text-left font-semibold">Layanan / ODP</th>
                <th className="py-2.5 text-right font-semibold">Rx Power</th>
                <th className="py-2.5 text-right font-semibold">Jml Putus</th>
                <th className="py-2.5 text-right font-semibold">Total Downtime</th>
                <th className="py-2.5 text-right font-semibold">Terakhir Offline</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
              {isLoading ? (
                <tr><td colSpan={6} className="py-6 text-center text-[#766B83]">Memuat analitik...</td></tr>
              ) : freqItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#766B83]">
                    Belum ada riwayat kejadian putus dalam {days} hari terakhir (data otomatis tercatat setiap status pelanggan berubah online ↔ offline).
                  </td>
                </tr>
              ) : (
                freqItems.map((r) => {
                  const weakRx = r.rx_power_dbm !== null && r.rx_power_dbm <= -25;
                  return (
                    <tr key={r.customer_id}>
                      <td className="py-2.5">
                        <div className="font-semibold">{r.full_name}</div>
                        <div className="text-[11px] font-mono text-[#766B83]">{r.customer_code} {r.area ? `· ${r.area}` : ''}</div>
                      </td>
                      <td className="py-2.5">
                        <div className="font-mono text-[11px]">{r.account}</div>
                        <div className="text-[11px] text-[#766B83]">ODP: {r.odp_name}</div>
                      </td>
                      <td className={`py-2.5 text-right font-mono font-semibold ${weakRx ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        {r.rx_power_dbm !== null ? `${r.rx_power_dbm.toFixed(2)} dBm` : '-'}
                      </td>
                      <td className="py-2.5 text-right font-mono font-bold text-amber-600 dark:text-amber-400">
                        {r.offline_count}×
                      </td>
                      <td className="py-2.5 text-right font-mono">{formatDuration(r.total_downtime_sec)}</td>
                      <td className="py-2.5 text-right font-mono text-[11px] text-[#766B83]">
                        {r.last_offline_at ? new Date(r.last_offline_at).toLocaleString('id-ID') : '-'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                <th className="py-2.5 text-left font-semibold">Pelanggan</th>
                <th className="py-2.5 text-left font-semibold">Akses / Router</th>
                <th className="py-2.5 text-left font-semibold">ODP</th>
                <th className="py-2.5 text-right font-semibold">Rx Power</th>
                <th className="py-2.5 text-right font-semibold">Offline Sejak</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
              {curItems.length === 0 ? (
                <tr><td colSpan={5} className="py-6 text-center text-emerald-600">Semua pelanggan aktif sedang online!</td></tr>
              ) : (
                curItems.map((r) => {
                  const weakRx = r.rx_power_dbm !== null && r.rx_power_dbm <= -25;
                  return (
                    <tr key={r.customer_id}>
                      <td className="py-2.5">
                        <div className="font-semibold">{r.full_name}</div>
                        <div className="text-[11px] font-mono text-[#766B83]">{r.customer_code}</div>
                      </td>
                      <td className="py-2.5">
                        <div className="font-mono text-[11px]">{r.account}</div>
                        <div className="text-[11px] text-[#766B83]">{r.router_name}</div>
                      </td>
                      <td className="py-2.5 text-[11px]">{r.odp_name}</td>
                      <td className={`py-2.5 text-right font-mono font-semibold ${weakRx ? 'text-rose-500' : ''}`}>
                        {r.rx_power_dbm !== null ? `${r.rx_power_dbm.toFixed(2)} dBm` : '-'}
                      </td>
                      <td className="py-2.5 text-right font-mono text-[11px] text-[#766B83]">
                        {r.offline_since_at ? new Date(r.offline_since_at).toLocaleString('id-ID') : '-'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        )}
      </div>
    </Panel>
  );
}
