import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { Input } from '../ui';

export interface MikroTikServiceUsernameItem {
  username: string;
  profile: string;
  comment: string;
  disabled: boolean;
  service: 'pppoe' | 'hotspot';
  server?: string;
  remoteAddress?: string;
}

export interface FetchRouterUsernamesResponse {
  ok: boolean;
  routerId: number;
  routerName: string;
  host: string;
  serviceType: 'pppoe' | 'hotspot';
  total: number;
  items: MikroTikServiceUsernameItem[];
  fromCache?: boolean;
  error?: string;
}

interface MikrotikUsernameAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  routerId: string;
  routers: Array<{ id: number; name: string; host: string }>;
  serviceType: 'pppoe' | 'hotspot' | 'static_ip';
}

export function MikrotikUsernameAutocomplete({
  value,
  onChange,
  routerId,
  routers,
  serviceType,
}: MikrotikUsernameAutocompleteProps) {
  const queryClient = useQueryClient();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [manualRefreshing, setManualRefreshing] = useState(false);

  const isDetectable = serviceType === 'pppoe' || serviceType === 'hotspot';
  const serviceLabel = serviceType === 'hotspot' ? 'Hotspot' : 'PPPoE';

  const selectedRouterMeta = useMemo(() => {
    if (!routerId) return null;
    return routers.find((r) => String(r.id) === String(routerId)) || null;
  }, [routerId, routers]);

  // Debounce search text only for server-side query when list is large
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(value.trim());
    }, 220);
    return () => clearTimeout(timer);
  }, [value]);

  // Close dropdown on click outside
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  // Reset active highlight when router/service changes without altering saved value
  useEffect(() => {
    setActiveIndex(-1);
  }, [routerId, serviceType]);

  const baseQueryKey = ['mikrotik-usernames', routerId || 'default', serviceType] as const;

  const baseQuery = useQuery({
    queryKey: baseQueryKey,
    queryFn: () => {
      const qs = new URLSearchParams({
        serviceType: serviceType === 'hotspot' ? 'hotspot' : 'pppoe',
        limit: '300',
      });
      if (routerId) qs.set('routerId', routerId);
      return apiFetch<FetchRouterUsernamesResponse>(`/api/billing/mikrotik/usernames?${qs.toString()}`);
    },
    enabled: isDetectable,
    staleTime: 25_000,
    retry: false,
  });

  const isTruncatedList =
    Boolean(baseQuery.data?.ok) &&
    (baseQuery.data?.total || 0) > (baseQuery.data?.items?.length || 0);

  const serverSearchQuery = useQuery({
    queryKey: ['mikrotik-usernames-search', routerId || 'default', serviceType, debouncedSearch],
    queryFn: () => {
      const qs = new URLSearchParams({
        serviceType: serviceType === 'hotspot' ? 'hotspot' : 'pppoe',
        search: debouncedSearch,
        limit: '100',
      });
      if (routerId) qs.set('routerId', routerId);
      return apiFetch<FetchRouterUsernamesResponse>(`/api/billing/mikrotik/usernames?${qs.toString()}`);
    },
    enabled: isDetectable && isTruncatedList && debouncedSearch.length > 0,
    staleTime: 15_000,
    retry: false,
  });

  const activeResponse =
    isTruncatedList && debouncedSearch.length > 0 && serverSearchQuery.data
      ? serverSearchQuery.data
      : baseQuery.data;

  const isLoadingList =
    manualRefreshing ||
    baseQuery.isLoading ||
    baseQuery.isFetching ||
    (isTruncatedList && debouncedSearch.length > 0 && serverSearchQuery.isFetching);

  const filteredItems = useMemo(() => {
    const items = activeResponse?.items || [];
    const q = value.trim().toLowerCase();
    if (!q) return items.slice(0, 60);
    return items
      .filter(
        (item) =>
          item.username.toLowerCase().includes(q) ||
          item.profile.toLowerCase().includes(q) ||
          item.comment.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [activeResponse?.items, value]);

  const handleManualRefresh = async () => {
    if (!isDetectable || manualRefreshing) return;
    setManualRefreshing(true);
    try {
      const qs = new URLSearchParams({
        serviceType: serviceType === 'hotspot' ? 'hotspot' : 'pppoe',
        refresh: '1',
        limit: '300',
      });
      if (routerId) qs.set('routerId', routerId);
      const fresh = await apiFetch<FetchRouterUsernamesResponse>(
        `/api/billing/mikrotik/usernames?${qs.toString()}`
      );
      queryClient.setQueryData(baseQueryKey, fresh);
      if (isTruncatedList && debouncedSearch) {
        void queryClient.invalidateQueries({
          queryKey: ['mikrotik-usernames-search', routerId || 'default', serviceType],
        });
      }
      setDropdownOpen(true);
    } catch {
      void baseQuery.refetch();
    } finally {
      setManualRefreshing(false);
    }
  };

  const selectItem = (item: MikroTikServiceUsernameItem) => {
    onChange(item.username);
    setDropdownOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isDetectable) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!dropdownOpen) {
        setDropdownOpen(true);
        setActiveIndex(0);
      } else if (filteredItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredItems.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (dropdownOpen && filteredItems.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? filteredItems.length - 1 : prev - 1));
      }
    } else if (e.key === 'Enter' && dropdownOpen && activeIndex >= 0 && filteredItems[activeIndex]) {
      e.preventDefault();
      selectItem(filteredItems[activeIndex]);
    } else if (e.key === 'Escape' && dropdownOpen) {
      e.preventDefault();
      setDropdownOpen(false);
      setActiveIndex(-1);
    }
  };

  const resolvedRouterLabel =
    activeResponse?.routerName ||
    selectedRouterMeta?.name ||
    (routerId ? `Router #${routerId}` : 'Router Default');

  const queryErrorText =
    baseQuery.error instanceof Error
      ? baseQuery.error.message
      : activeResponse && !activeResponse.ok
        ? activeResponse.error || 'Gagal mengambil daftar username dari MikroTik'
        : null;

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center justify-between gap-2 mb-1">
        <label className="font-semibold">
          {serviceType === 'static_ip'
            ? 'Username / Keterangan (Opsional)'
            : `Username ${serviceLabel}`}
        </label>
        {isDetectable && (
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono text-[#766B83] dark:text-slate-400 truncate max-w-[140px]">
              {resolvedRouterLabel}
            </span>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isLoadingList}
              title={`Muat ulang daftar ${serviceLabel} dari MikroTik`}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9333EA] hover:text-[#7E22CE] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${isLoadingList ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
          </div>
        )}
      </div>

      <div className="relative flex items-center">
        <Input
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            if (isDetectable) {
              setDropdownOpen(true);
              setActiveIndex(-1);
            }
          }}
          onFocus={() => {
            if (isDetectable) setDropdownOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={
            serviceType === 'hotspot'
              ? 'Ketik atau cari user Hotspot MikroTik...'
              : serviceType === 'static_ip'
                ? 'Opsional untuk pelanggan IP Static'
                : 'Ketik atau cari username PPPoE MikroTik...'
          }
          className={isDetectable ? 'pr-16' : ''}
          autoComplete="off"
        />

        {isDetectable && (
          <div className="absolute right-2 flex items-center gap-1">
            {isLoadingList ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#9333EA]" />
            ) : (
              <Search className="h-3.5 w-3.5 text-[#766B83] pointer-events-none" />
            )}
            <button
              type="button"
              onClick={() => setDropdownOpen((prev) => !prev)}
              aria-label={`Tampilkan daftar username ${serviceLabel} MikroTik`}
              className="p-1 rounded-md text-[#766B83] hover:text-[#241B32] dark:hover:text-slate-100 hover:bg-[#FAF8FD] dark:hover:bg-[#231A38] cursor-pointer"
            >
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${dropdownOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </div>
        )}
      </div>

      {/* Helper / status bar */}
      <div className="mt-1 text-[11px]">
        {!isDetectable ? (
          <span className="text-[#766B83] dark:text-slate-400">
            Layanan IP Statis memakai alamat IP pada kolom IP Address; username bersifat opsional.
          </span>
        ) : isLoadingList && !activeResponse ? (
          <span className="inline-flex items-center gap-1.5 text-[#766B83] dark:text-slate-400">
            <Loader2 className="h-3 w-3 animate-spin text-[#9333EA]" />
            Mengambil daftar {serviceLabel} dari {resolvedRouterLabel}...
          </span>
        ) : queryErrorText ? (
          <span className="inline-flex items-start gap-1.5 text-amber-700 dark:text-amber-300">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>
              {queryErrorText}. Anda tetap dapat mengetik username secara manual.
            </span>
          </span>
        ) : activeResponse?.ok ? (
          <span className="inline-flex items-center gap-1.5 text-[#766B83] dark:text-slate-400">
            <CheckCircle2 className="h-3 w-3 text-[#16A34A] shrink-0" />
            <span>
              {activeResponse.total} akun {serviceLabel} ditemukan di{' '}
              <strong className="font-medium text-[#241B32] dark:text-slate-200">
                {resolvedRouterLabel}
              </strong>
              {' · '}Pilih dari daftar atau ketik manual.
            </span>
          </span>
        ) : null}
      </div>

      {/* Autocomplete dropdown */}
      {isDetectable && dropdownOpen && (
        <div className="absolute left-0 right-0 z-30 mt-1 rounded-xl border border-[#E9E2F0] dark:border-[#34284E] bg-white dark:bg-[#181226] shadow-xl overflow-hidden">
          <div className="px-3 py-2 border-b border-[#F1ECF7] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] flex items-center justify-between gap-2 text-[11px] text-[#766B83] dark:text-slate-400">
            <span>
              {serviceType === 'hotspot' ? '/ip/hotspot/user' : '/ppp/secret'} · {resolvedRouterLabel}
            </span>
            {activeResponse?.ok && (
              <span className="font-mono">
                {filteredItems.length}
                {activeResponse.total > filteredItems.length ? ` / ${activeResponse.total}` : ''} akun
              </span>
            )}
          </div>

          {isLoadingList && filteredItems.length === 0 ? (
            <div className="px-3 py-4 flex items-center justify-center gap-2 text-xs text-[#766B83] dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-[#9333EA]" />
              <span>Memuat username {serviceLabel} dari MikroTik...</span>
            </div>
          ) : queryErrorText ? (
            <div className="px-3 py-3 text-xs text-amber-700 dark:text-amber-300 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>Koneksi MikroTik gagal</span>
              </div>
              <p className="text-[11px] opacity-90">
                {queryErrorText}. Anda tetap dapat mengisi username secara manual dan menyimpan pelanggan.
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="px-3 py-3 text-xs text-[#766B83] dark:text-slate-400">
              {value.trim() ? (
                <span>
                  Username <span className="font-mono font-semibold text-[#241B32] dark:text-slate-100">"{value.trim()}"</span> tidak ditemukan di MikroTik ({resolvedRouterLabel}). Anda tetap dapat menggunakan input manual ini.
                </span>
              ) : (
                <span>Belum ada akun {serviceLabel} terdaftar di router {resolvedRouterLabel}.</span>
              )}
            </div>
          ) : (
            <div className="max-h-60 overflow-y-auto divide-y divide-[#F6F2FA] dark:divide-[#261D3A]">
              {filteredItems.map((item, idx) => {
                const isSelected = value.trim().toLowerCase() === item.username.toLowerCase();
                const isHighlighted = idx === activeIndex;
                return (
                  <button
                    key={item.username}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectItem(item);
                    }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isHighlighted || isSelected
                        ? 'bg-[#F3E8FF]/70 dark:bg-[#9333EA]/20'
                        : 'hover:bg-[#FAF8FD] dark:hover:bg-[#221936]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-[#241B32] dark:text-slate-100 truncate">
                          {item.username}
                        </span>
                        {item.disabled && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            Nonaktif
                          </span>
                        )}
                      </div>
                      {item.comment && (
                        <div className="text-[11px] text-[#766B83] dark:text-slate-400 truncate">
                          {item.comment}
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <span className="inline-block px-2 py-0.5 rounded-md bg-[#FAF8FD] dark:bg-[#231A38] border border-[#E9E2F0] dark:border-[#34284E] font-mono text-[10px] text-[#5B4E6E] dark:text-slate-300">
                        {item.profile || 'default'}
                      </span>
                      {item.server && (
                        <div className="text-[10px] text-[#766B83] dark:text-slate-400 mt-0.5 font-mono">
                          {item.server}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
