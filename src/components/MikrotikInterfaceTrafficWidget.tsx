import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import {
  Activity,
  AlertCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock,
  EthernetPort,
  RefreshCw,
  Router,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatBps, formatBytes, formatTimeShort } from '../lib/utils';
import { Button, EmptyState, Panel, Select } from './ui';

export type TrafficWindowKey = '1m' | '5m' | '15m' | '1h';

export interface MikrotikInterfacePreference {
  routerKey?: string;
  interfaceName?: string;
  timeWindow?: TrafficWindowKey;
}

interface MonitorRouterEntry {
  routerKey: string;
  source: 'device' | 'billing_router';
  deviceId: number | null;
  billingRouterId: number | null;
  name: string;
  host: string;
  apiPort: number;
  useTls: boolean;
  protocol: string;
  status: string;
  identity: string;
}

interface EthernetInterfaceSummary {
  name: string;
  available: boolean;
  running: boolean;
  disabled: boolean;
  status: 'running' | 'down' | 'disabled' | 'not_found' | 'offline';
  statusLabel: string;
  rxBytes: number;
  txBytes: number;
  macAddress: string;
  ifType: string;
}

interface InterfaceTrafficSnapshot {
  routerKey: string;
  routerName: string;
  host: string;
  routerOnline: boolean;
  interfaceName: string;
  available: boolean;
  running: boolean;
  disabled: boolean;
  status: 'running' | 'down' | 'disabled' | 'not_found' | 'offline';
  statusLabel: string;
  uploadBps: number | null;
  downloadBps: number | null;
  totalUploadBytes: number;
  totalDownloadBytes: number;
  lastUpdated: string;
  window: TrafficWindowKey;
  series: Array<{
    timestamp: string;
    rxBps: number;
    txBps: number;
  }>;
  error?: string;
}

const WINDOWS: Array<{ key: TrafficWindowKey; label: string }> = [
  { key: '1m', label: '1m' },
  { key: '5m', label: '5m' },
  { key: '15m', label: '15m' },
  { key: '1h', label: '1h' },
];

const ETHER_SLOTS = [
  'ether1',
  'ether2',
  'ether3',
  'ether4',
  'ether5',
  'ether6',
  'ether7',
  'ether8',
  'ether9',
  'ether10',
];

function getStatusStyles(status: EthernetInterfaceSummary['status']) {
  switch (status) {
    case 'running':
      return {
        dot: 'bg-[#16A34A]',
        text: 'text-[#16A34A] dark:text-emerald-400',
        border: 'border-emerald-200 dark:border-emerald-800/60',
        bg: 'bg-emerald-50/70 dark:bg-emerald-950/30',
      };
    case 'disabled':
      return {
        dot: 'bg-[#766B83]',
        text: 'text-[#766B83] dark:text-[#9D8FB5]',
        border: 'border-[#E9E2F0] dark:border-[#34294B]',
        bg: 'bg-[#F7F5FA] dark:bg-[#140F20]',
      };
    case 'down':
      return {
        dot: 'bg-[#F59E0B]',
        text: 'text-[#D97706] dark:text-amber-400',
        border: 'border-amber-200 dark:border-amber-800/60',
        bg: 'bg-amber-50/70 dark:bg-amber-950/30',
      };
    case 'not_found':
    case 'offline':
    default:
      return {
        dot: 'bg-[#DC2626]',
        text: 'text-[#DC2626] dark:text-rose-400',
        border: 'border-rose-200 dark:border-rose-900/60',
        bg: 'bg-rose-50/70 dark:bg-rose-950/30',
      };
  }
}

export function MikrotikInterfaceTrafficWidget({
  theme,
  savedPreference,
  onSavePreference,
}: {
  theme: 'light' | 'dark';
  savedPreference?: MikrotikInterfacePreference;
  onSavePreference?: (patch: MikrotikInterfacePreference) => void;
}) {
  const [selectedRouterKey, setSelectedRouterKey] = useState<string>(
    savedPreference?.routerKey || ''
  );
  const [selectedInterface, setSelectedInterface] = useState<string>(
    savedPreference?.interfaceName || 'ether1'
  );
  const [timeWindow, setTimeWindow] = useState<TrafficWindowKey>(
    savedPreference?.timeWindow || '5m'
  );
  const [tabVisible, setTabVisible] = useState<boolean>(
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );

  // Sync saved preferences when loaded asynchronously
  useEffect(() => {
    if (savedPreference?.routerKey) setSelectedRouterKey(savedPreference.routerKey);
    if (savedPreference?.interfaceName) setSelectedInterface(savedPreference.interfaceName);
    if (savedPreference?.timeWindow) setTimeWindow(savedPreference.timeWindow);
  }, [savedPreference?.routerKey, savedPreference?.interfaceName, savedPreference?.timeWindow]);

  // Pause realtime polling when browser tab is hidden to avoid wasting MikroTik API calls
  useEffect(() => {
    const onVis = () => setTabVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const {
    data: routersData,
    isLoading: loadingRouters,
    isFetching: fetchingRouters,
    refetch: refetchRouters,
  } = useQuery({
    queryKey: ['mikrotik-monitor-routers'],
    queryFn: () =>
      apiFetch<MonitorRouterEntry[] | { routers: MonitorRouterEntry[] }>(
        '/api/monitoring/mikrotik-interfaces/routers'
      ),
    refetchInterval: tabVisible ? 30000 : false,
  });

  const routers = useMemo(
    () => (Array.isArray(routersData) ? routersData : routersData?.routers || []),
    [routersData]
  );

  const activeRouterKey = useMemo(() => {
    if (routers.length === 0) return '';
    if (selectedRouterKey && routers.some((r) => r.routerKey === selectedRouterKey)) {
      return selectedRouterKey;
    }
    return routers[0].routerKey;
  }, [routers, selectedRouterKey]);

  const {
    data: ifaceListData,
    isLoading: loadingIfaces,
    refetch: refetchIfaces,
  } = useQuery({
    queryKey: ['mikrotik-monitor-interfaces', activeRouterKey],
    queryFn: () =>
      apiFetch<{
        router: MonitorRouterEntry | null;
        routerOnline: boolean;
        interfaces: EthernetInterfaceSummary[];
        lastChecked: string;
        error?: string;
      }>(`/api/monitoring/mikrotik-interfaces?routerKey=${encodeURIComponent(activeRouterKey)}`),
    enabled: Boolean(activeRouterKey),
    refetchInterval: tabVisible ? 15000 : false,
  });

  const interfaceSlots = ifaceListData?.interfaces || [];

  const {
    data: trafficData,
    isLoading: loadingTraffic,
    isFetching: fetchingTraffic,
    refetch: refetchTraffic,
  } = useQuery({
    queryKey: ['mikrotik-interface-traffic', activeRouterKey, selectedInterface, timeWindow],
    queryFn: () =>
      apiFetch<InterfaceTrafficSnapshot>(
        `/api/monitoring/mikrotik-interfaces/traffic?routerKey=${encodeURIComponent(
          activeRouterKey
        )}&interface=${encodeURIComponent(selectedInterface)}&window=${timeWindow}`
      ),
    enabled: Boolean(activeRouterKey && selectedInterface),
    refetchInterval: tabVisible ? 4000 : false,
  });

  const handleRouterChange = (nextKey: string) => {
    setSelectedRouterKey(nextKey);
    onSavePreference?.({
      routerKey: nextKey,
      interfaceName: selectedInterface,
      timeWindow,
    });
  };

  const handleInterfaceChange = (nextIface: string) => {
    setSelectedInterface(nextIface);
    onSavePreference?.({
      routerKey: activeRouterKey,
      interfaceName: nextIface,
      timeWindow,
    });
  };

  const handleWindowChange = (nextWin: TrafficWindowKey) => {
    setTimeWindow(nextWin);
    onSavePreference?.({
      routerKey: activeRouterKey,
      interfaceName: selectedInterface,
      timeWindow: nextWin,
    });
  };

  const handleManualRefresh = () => {
    void refetchRouters();
    if (!activeRouterKey) return;
    void apiFetch(
      `/api/monitoring/mikrotik-interfaces?routerKey=${encodeURIComponent(
        activeRouterKey
      )}&refresh=1`
    ).then(() => {
      void refetchIfaces();
      void refetchTraffic();
    });
  };

  const gridColor = theme === 'dark' ? '#2B223D' : '#EFEAF6';
  const axisColor = theme === 'dark' ? '#9D8FB5' : '#766B83';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#181226' : '#FFFFFF',
    border: `1px solid ${theme === 'dark' ? '#34294B' : '#E9E2F0'}`,
    borderRadius: '12px',
    fontSize: '12px',
    color: theme === 'dark' ? '#F4EFFA' : '#241B32',
    boxShadow: '0 8px 24px rgba(36,27,50,0.08)',
  };

  const chartSeries = useMemo(() => {
    return (trafficData?.series || []).map((pt) => ({
      ...pt,
      label: formatTimeShort(pt.timestamp),
    }));
  }, [trafficData?.series]);

  const currentSlot = interfaceSlots.find(
    (s) => s.name.toLowerCase() === selectedInterface.toLowerCase()
  );
  const resolvedStatus = trafficData?.status || currentSlot?.status || 'offline';
  const resolvedStatusLabel =
    trafficData?.statusLabel ||
    currentSlot?.statusLabel ||
    (!loadingRouters && routers.length === 0 ? 'Belum Terhubung' : 'Memeriksa...');
  const statusStyles = getStatusStyles(resolvedStatus);

  const uploadBpsText =
    trafficData && trafficData.uploadBps !== null ? formatBps(trafficData.uploadBps) : '—';
  const downloadBpsText =
    trafficData && trafficData.downloadBps !== null ? formatBps(trafficData.downloadBps) : '—';

  return (
    <Panel className="p-5 flex flex-col gap-4 h-full">
      {/* Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] dark:text-[#C084FC] flex items-center justify-center shrink-0">
              <EthernetPort className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                  Monitor Trafik Interface MikroTik
                </h3>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-medium whitespace-nowrap ${statusStyles.border} ${statusStyles.bg} ${statusStyles.text}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${statusStyles.dot}`} />
                  {selectedInterface}: {resolvedStatusLabel}
                </span>
              </div>
              <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-0.5 truncate">
                Pembacaan trafik Upload &amp; Download real-time dari RouterOS API
              </p>
            </div>
          </div>
        </div>

        {/* Single-row compact toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E9E2F0]/70 dark:border-[#2B223D]/70">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="flex items-center gap-1.5">
              <Router className="h-3.5 w-3.5 text-[#766B83] shrink-0" />
              <Select
                aria-label="Pilih Router MikroTik"
                value={activeRouterKey}
                onChange={(e) => handleRouterChange(e.target.value)}
                disabled={loadingRouters || routers.length === 0}
                className="py-1.5 text-xs w-[165px] sm:w-[190px]"
              >
                {routers.length === 0 ? (
                  <option value="">Belum ada router</option>
                ) : (
                  routers.map((r) => (
                    <option key={r.routerKey} value={r.routerKey}>
                      {r.name} ({r.host})
                    </option>
                  ))
                )}
              </Select>
            </div>

            <Select
              aria-label="Pilih Interface Ethernet"
              value={selectedInterface}
              onChange={(e) => handleInterfaceChange(e.target.value)}
              disabled={!activeRouterKey || loadingIfaces}
              className="py-1.5 text-xs font-mono min-w-[172px] w-auto pr-7"
            >
              {(interfaceSlots.length > 0
                ? interfaceSlots
                : ETHER_SLOTS.map((name) => ({
                    name,
                    statusLabel: 'Memeriksa',
                  }))
              ).map((slot) => (
                <option key={slot.name} value={slot.name}>
                  {slot.name} · {slot.statusLabel}
                </option>
              ))}
            </Select>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center gap-0.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#120D1D] p-0.5">
              {WINDOWS.map((w) => (
                <button
                  key={w.key}
                  type="button"
                  onClick={() => handleWindowChange(w.key)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-lg transition-all cursor-pointer ${
                    timeWindow === w.key
                      ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/30 text-[#7E22CE] dark:text-[#E9D5FF]'
                      : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>

            <Button
              variant="secondary"
              size="sm"
              onClick={handleManualRefresh}
              disabled={fetchingRouters || fetchingTraffic}
              title="Perbarui trafik sekarang"
              aria-label="Perbarui trafik sekarang"
              className="px-2.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${fetchingRouters || fetchingTraffic ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </div>
      </div>

      {/* Empty / Unavailable router */}
      {routers.length === 0 && !loadingRouters ? (
        <EmptyState
          title="Belum ada router MikroTik terhubung"
          description="Tambahkan perangkat MikroTik di menu Monitoring atau Pengaturan MikroTik agar dapat memantau trafik ether1–ether10."
        />
      ) : (
        <>
          {/* Two Primary Indicators: UPLOAD & DOWNLOAD */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* UPLOAD CARD */}
            <div className="rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] p-4 flex items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-[11px] font-bold tracking-wider uppercase text-[#EC4899]">
                  <span className="h-2 w-2 rounded-full bg-[#EC4899]" />
                  <span>UPLOAD (TX)</span>
                </div>
                <div className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-[#241B32] dark:text-[#F4EFFA] tabular-nums">
                  {uploadBpsText}
                </div>
                <div className="text-xs text-[#766B83] dark:text-[#9D8FB5] font-mono tabular-nums">
                  Total Upload:{' '}
                  <strong className="text-[#241B32] dark:text-[#F4EFFA]">
                    {formatBytes(trafficData?.totalUploadBytes ?? currentSlot?.txBytes ?? 0)}
                  </strong>
                </div>
              </div>
              <div className="h-12 w-12 rounded-2xl bg-[#FCE7F3] dark:bg-[#EC4899]/20 text-[#EC4899] flex items-center justify-center shrink-0">
                <ArrowUpFromLine className="h-6 w-6" />
              </div>
            </div>

            {/* DOWNLOAD CARD */}
            <div className="rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] p-4 flex items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-[11px] font-bold tracking-wider uppercase text-[#9333EA] dark:text-[#C084FC]">
                  <span className="h-2 w-2 rounded-full bg-[#9333EA]" />
                  <span>DOWNLOAD (RX)</span>
                </div>
                <div className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-[#241B32] dark:text-[#F4EFFA] tabular-nums">
                  {downloadBpsText}
                </div>
                <div className="text-xs text-[#766B83] dark:text-[#9D8FB5] font-mono tabular-nums">
                  Total Download:{' '}
                  <strong className="text-[#241B32] dark:text-[#F4EFFA]">
                    {formatBytes(trafficData?.totalDownloadBytes ?? currentSlot?.rxBytes ?? 0)}
                  </strong>
                </div>
              </div>
              <div className="h-12 w-12 rounded-2xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] dark:text-[#C084FC] flex items-center justify-center shrink-0">
                <ArrowDownToLine className="h-6 w-6" />
              </div>
            </div>
          </div>

          {/* Warning / Error Banner when interface unavailable, disabled, or router offline */}
          {trafficData && (!trafficData.routerOnline || !trafficData.available || trafficData.disabled) && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 flex items-center gap-2.5 text-xs ${statusStyles.border} ${statusStyles.bg} ${statusStyles.text}`}
            >
              {!trafficData.routerOnline ? (
                <WifiOff className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>
                {trafficData.error ||
                  (trafficData.disabled
                    ? `Interface ${selectedInterface} sedang dalam kondisi Disabled di MikroTik.`
                    : `Interface ${selectedInterface} tidak tersedia atau sedang tidak aktif.`)}
              </span>
            </div>
          )}

          {/* 2-Series Real-time Line Chart */}
          <div className="flex-1 min-h-[215px] w-full">
            {loadingTraffic && chartSeries.length === 0 ? (
              <div className="h-full min-h-[215px] flex flex-col justify-end gap-3 p-4 rounded-xl bg-[#FAF8FC] dark:bg-[#140F20]/60 border border-[#E9E2F0]/60 dark:border-[#2B223D]/60 animate-pulse">
                <div className="h-3 w-1/3 rounded bg-[#E9E2F0] dark:bg-[#2B223D]" />
                <div className="h-32 w-full rounded-lg bg-[#E9E2F0]/70 dark:bg-[#2B223D]/70" />
                <div className="h-2.5 w-2/3 rounded bg-[#E9E2F0] dark:bg-[#2B223D]" />
              </div>
            ) : chartSeries.length === 0 ? (
              <EmptyState
                title={`Belum ada sampel trafik untuk ${selectedInterface}`}
                description={
                  trafficData?.routerOnline === false
                    ? 'Router sedang offline atau API RouterOS tidak dapat dijangkau.'
                    : resolvedStatus === 'not_found'
                      ? `Interface ${selectedInterface} tidak ditemukan pada router ini.`
                      : 'Sampel trafik real-time akan tampil otomatis setelah pembacaan pertama berhasil.'
                }
              />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartSeries} margin={{ top: 18, right: 12, left: 6, bottom: 0 }}>
                  <defs>
                    <linearGradient id="nwRxGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#9333EA" stopOpacity={0.42} />
                      <stop offset="100%" stopColor="#9333EA" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="nwTxGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#EC4899" stopOpacity={0.34} />
                      <stop offset="100%" stopColor="#EC4899" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" stroke={axisColor} fontSize={11} minTickGap={24} />
                  <YAxis
                    stroke={axisColor}
                    fontSize={11}
                    tickFormatter={(v) => formatBps(Number(v))}
                    width={84}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v: unknown, name: unknown) => [
                      formatBps(Number(v)),
                      name === 'txBps' ? 'Upload (TX)' : 'Download (RX)',
                    ]}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }}
                    formatter={(value) => (value === 'txBps' ? 'Upload (TX)' : 'Download (RX)')}
                  />
                  <Area
                    type="monotone"
                    dataKey="rxBps"
                    name="rxBps"
                    stroke="#A855F7"
                    strokeWidth={2.4}
                    fill="url(#nwRxGrad)"
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="txBps"
                    name="txBps"
                    stroke="#EC4899"
                    strokeWidth={2.2}
                    fill="url(#nwTxGrad)"
                    dot={false}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Metadata Footer Strip */}
          <div className="pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-3 text-xs text-[#766B83] dark:text-[#9D8FB5]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <span>
                Interface:{' '}
                <strong className="font-mono text-[#241B32] dark:text-[#F4EFFA]">
                  {trafficData?.interfaceName || selectedInterface}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                Status:{' '}
                <strong className={statusStyles.text}>{resolvedStatusLabel}</strong>
              </span>
              <span className="font-mono tabular-nums">
                Total Upload:{' '}
                <strong className="text-[#241B32] dark:text-[#F4EFFA]">
                  {formatBytes(trafficData?.totalUploadBytes ?? currentSlot?.txBytes ?? 0)}
                </strong>
              </span>
              <span className="font-mono tabular-nums">
                Total Download:{' '}
                <strong className="text-[#241B32] dark:text-[#F4EFFA]">
                  {formatBytes(trafficData?.totalDownloadBytes ?? currentSlot?.rxBytes ?? 0)}
                </strong>
              </span>
            </div>
            <div className="inline-flex items-center gap-1.5 font-mono text-[11px]">
              <Clock className="h-3.5 w-3.5" />
              <span>
                Diperbarui:{' '}
                {trafficData?.lastUpdated ? formatTimeShort(trafficData.lastUpdated) : '—'}
              </span>
            </div>
          </div>
        </>
      )}
    </Panel>
  );
}
