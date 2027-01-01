import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { cn } from '../lib/utils';

/* =========================================================
 * SURFACE & CARD PRIMITIVES
 * ========================================================= */

export function Panel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] text-[#241B32] dark:text-[#F4EFFA] shadow-[0_1px_3px_rgba(36,27,50,0.04)]',
        className
      )}
    >
      {children}
    </div>
  );
}

/* =========================================================
 * BUTTONS & INPUTS
 * ========================================================= */

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'pink';
  size?: 'sm' | 'md';
}) {
  const variants = {
    primary:
      'bg-[#9333EA] text-white hover:bg-[#7E22CE] disabled:bg-[#9333EA]/50 border border-[#9333EA] shadow-[0_2px_6px_rgba(147,51,234,0.22)]',
    pink:
      'bg-[#EC4899] text-white hover:bg-[#DB2777] disabled:bg-[#EC4899]/50 border border-[#EC4899] shadow-[0_2px_6px_rgba(236,72,153,0.22)]',
    secondary:
      'bg-[#F7F5FA] dark:bg-[#241B38] text-[#241B32] dark:text-[#F4EFFA] hover:bg-[#EFEAF6] dark:hover:bg-[#31254A] border border-[#E9E2F0] dark:border-[#34294B]',
    danger:
      'bg-[#DC2626] text-white hover:bg-[#B91C1C] disabled:bg-[#DC2626]/50 border border-[#DC2626]',
    ghost:
      'bg-transparent text-[#766B83] dark:text-[#B5A8C9] hover:text-[#241B32] dark:hover:text-white hover:bg-[#F3E8FF]/60 dark:hover:bg-[#2A1F40] border border-transparent',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-xs rounded-xl',
    md: 'px-4 py-2 text-sm rounded-xl',
  };
  return (
    <button
      {...props}
      className={cn(
        'inline-flex items-center justify-center gap-2 font-medium transition-all duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9333EA]/60 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer',
        variants[variant],
        sizes[size],
        className
      )}
    >
      {children}
    </button>
  );
}

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        'w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] px-3 py-2 text-sm text-[#241B32] dark:text-[#F4EFFA] placeholder:text-[#766B83]/70 dark:placeholder:text-[#8E81A4] focus:border-[#9333EA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/20 transition-colors',
        className
      )}
    />
  );
}

export function Select({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        'w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] px-3 py-2 text-sm text-[#241B32] dark:text-[#F4EFFA] focus:border-[#9333EA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/20 transition-colors',
        className
      )}
    >
      {children}
    </select>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder = 'Cari...',
  className,
  onClear,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  onClear?: () => void;
}) {
  return (
    <div className={cn('relative', className)}>
      <Search className="h-3.5 w-3.5 text-[#766B83] dark:text-[#9D8FB5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="pl-9 pr-8 text-xs py-2"
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange('');
            onClear?.();
          }}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#766B83] hover:text-[#241B32] dark:hover:text-white cursor-pointer"
          aria-label="Bersihkan pencarian"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

/* =========================================================
 * STATUS INDICATORS (Explicit Icon/Dot + Label, Zero Color-Only)
 * ========================================================= */

export function StatusText({ status, labelOverride }: { status: string; labelOverride?: string }) {
  const s = (status || 'UNKNOWN').toUpperCase();
  const styles: Record<string, { color: string; dot: string; label: string }> = {
    UP: { color: 'text-[#16A34A] dark:text-emerald-400', dot: 'bg-[#16A34A]', label: 'Online' },
    ONLINE: { color: 'text-[#16A34A] dark:text-emerald-400', dot: 'bg-[#16A34A]', label: 'Online' },
    ACTIVE: { color: 'text-[#DC2626] dark:text-rose-400', dot: 'bg-[#DC2626]', label: 'Active' },
    CRITICAL: { color: 'text-[#DC2626] dark:text-rose-400', dot: 'bg-[#DC2626]', label: 'Critical' },
    HIGH: { color: 'text-orange-600 dark:text-orange-400', dot: 'bg-orange-500', label: 'High' },
    DEGRADED: { color: 'text-[#D97706] dark:text-amber-400', dot: 'bg-[#F59E0B]', label: 'Warning' },
    WARNING: { color: 'text-[#D97706] dark:text-amber-400', dot: 'bg-[#F59E0B]', label: 'Warning' },
    MEDIUM: { color: 'text-[#D97706] dark:text-amber-400', dot: 'bg-[#F59E0B]', label: 'Medium' },
    ACKNOWLEDGED: { color: 'text-[#D97706] dark:text-amber-400', dot: 'bg-[#F59E0B]', label: 'Acknowledged' },
    DOWN: { color: 'text-[#DC2626] dark:text-rose-400', dot: 'bg-[#DC2626]', label: 'Offline' },
    OFFLINE: { color: 'text-[#DC2626] dark:text-rose-400', dot: 'bg-[#DC2626]', label: 'Offline' },
    RESOLVED: { color: 'text-[#16A34A] dark:text-emerald-400', dot: 'bg-[#16A34A]', label: 'Resolved' },
    INFO: { color: 'text-[#2563EB] dark:text-blue-400', dot: 'bg-[#2563EB]', label: 'Info' },
    UNKNOWN: { color: 'text-[#766B83] dark:text-[#9D8FB5]', dot: 'bg-[#766B83]', label: 'Unknown' },
  };
  const cfg = styles[s] || styles.UNKNOWN;
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap', cfg.color)}>
      <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', cfg.dot)} />
      {labelOverride || cfg.label}
    </span>
  );
}

export const StatusBadge = StatusText;

/* =========================================================
 * STAT CARD & CHART CARD
 * ========================================================= */

export type StatTone = 'purple' | 'pink' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function StatCard({
  title,
  label,
  value,
  subtitle,
  hint,
  icon,
  rawIcon,
  tone,
  accent,
  onClick,
  className,
}: {
  title?: React.ReactNode;
  label?: React.ReactNode;
  value: React.ReactNode;
  subtitle?: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
  rawIcon?: boolean;
  tone?: StatTone;
  accent?: StatTone | string;
  onClick?: () => void;
  className?: string;
}) {
  const toneClasses: Record<StatTone, string> = {
    purple:
      'bg-gradient-to-br from-[#8B5CF6] via-[#7C3AED] to-[#4F46E5] text-white shadow-[0_6px_16px_-4px_rgba(124,58,237,0.6)] ring-1 ring-inset ring-white/25',
    pink:
      'bg-gradient-to-br from-[#F472B6] via-[#EC4899] to-[#A855F7] text-white shadow-[0_6px_16px_-4px_rgba(236,72,153,0.6)] ring-1 ring-inset ring-white/25',
    success:
      'bg-gradient-to-br from-[#34D399] via-[#10B981] to-[#059669] text-white shadow-[0_6px_16px_-4px_rgba(16,185,129,0.6)] ring-1 ring-inset ring-white/25',
    warning:
      'bg-gradient-to-br from-[#FBBF24] via-[#F59E0B] to-[#D97706] text-white shadow-[0_6px_16px_-4px_rgba(245,158,11,0.6)] ring-1 ring-inset ring-white/25',
    danger:
      'bg-gradient-to-br from-[#FB7185] via-[#F43F5E] to-[#DC2626] text-white shadow-[0_6px_16px_-4px_rgba(244,63,94,0.6)] ring-1 ring-inset ring-white/25',
    info:
      'bg-gradient-to-br from-[#38BDF8] via-[#0EA5E9] to-[#2563EB] text-white shadow-[0_6px_16px_-4px_rgba(14,165,233,0.6)] ring-1 ring-inset ring-white/25',
    neutral:
      'bg-gradient-to-br from-[#94A3B8] via-[#64748B] to-[#475569] text-white shadow-[0_6px_16px_-4px_rgba(100,116,139,0.45)] ring-1 ring-inset ring-white/20',
  };
  const resolvedTone = (
    accent && accent in toneClasses
      ? accent
      : tone && tone in toneClasses
        ? tone
        : 'purple'
  ) as StatTone;
  const resolvedTitle = title ?? label ?? '';
  const resolvedSubtitle = subtitle ?? hint;

  const inner = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-[#766B83] dark:text-[#B5A8C9] truncate">
          {resolvedTitle}
        </div>
        <div className="mt-1.5 text-xl sm:text-2xl font-display font-bold tracking-tight text-[#241B32] dark:text-[#F4EFFA] tabular-nums truncate">
          {value}
        </div>
        {resolvedSubtitle && (
          <div className="mt-1 text-[11px] text-[#766B83] dark:text-[#9D8FB5] truncate">
            {resolvedSubtitle}
          </div>
        )}
      </div>
      {icon &&
        (rawIcon ? (
          <div className="shrink-0">{icon}</div>
        ) : (
          <div
            className={cn(
              'h-11 w-11 rounded-xl flex items-center justify-center shrink-0',
              toneClasses[resolvedTone]
            )}
          >
            {icon}
          </div>
        ))}
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          'w-full text-left rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] p-4 shadow-[0_1px_3px_rgba(36,27,50,0.04)] hover:border-[#9333EA]/45 hover:shadow-[0_4px_12px_rgba(147,51,234,0.08)] transition-all cursor-pointer',
          className
        )}
      >
        {inner}
      </button>
    );
  }

  return <Panel className={cn('p-4', className)}>{inner}</Panel>;
}

export function ChartCard({
  title,
  subtitle,
  actions,
  loading = false,
  error,
  onRetry,
  heightClass,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  heightClass?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Panel className={cn('p-5 flex flex-col', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">{title}</h3>
          {subtitle && (
            <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">{subtitle}</p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {loading ? (
        <LoadingSkeleton rows={4} className="py-6" />
      ) : error ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : (
        <div className={cn('flex-1 min-w-0', heightClass)}>{children}</div>
      )}
    </Panel>
  );
}

/* =========================================================
 * TABS, PAGINATION, DROPDOWN
 * ========================================================= */

export interface TabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  variant = 'segmented',
  className,
}: {
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  variant?: 'segmented' | 'underline';
  className?: string;
}) {
  if (variant === 'underline') {
    return (
      <div className={cn('flex items-center gap-1 border-b border-[#E9E2F0] dark:border-[#2B223D] overflow-x-auto', className)}>
        {items.map((item) => {
          const active = item.id === value;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChange(item.id)}
              className={cn(
                'inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer',
                active
                  ? 'border-[#9333EA] text-[#7E22CE] dark:text-[#D8B4FE]'
                  : 'border-transparent text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
              )}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.count !== undefined && (
                <span className="font-mono text-[11px] opacity-75">({item.count})</span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] p-1',
        className
      )}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap cursor-pointer',
              active
                ? 'bg-white dark:bg-[#241B38] text-[#7E22CE] dark:text-[#E9D5FF] shadow-xs border border-[#E9E2F0]/80 dark:border-[#3B2E58]'
                : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
            )}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span className="font-mono text-[11px] opacity-75">({item.count})</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  totalPages: totalPagesProp,
  totalItems,
  onPageChange,
  className,
}: {
  page: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
  totalItems?: number;
  onPageChange: (next: number) => void;
  className?: string;
}) {
  const resolvedTotal = Math.max(0, Number(total ?? totalItems ?? 0));
  const resolvedPageSize = Math.max(
    1,
    Number(
      pageSize ??
        (totalPagesProp && totalPagesProp > 0 && resolvedTotal > 0
          ? Math.ceil(resolvedTotal / totalPagesProp)
          : 25)
    )
  );
  const totalPages = Math.max(1, Number(totalPagesProp ?? Math.ceil(resolvedTotal / resolvedPageSize)));
  if (totalPages <= 1 && page === 1) return null;

  const start = resolvedTotal === 0 ? 0 : (page - 1) * resolvedPageSize + 1;
  const end = resolvedTotal === 0 ? 0 : Math.min(resolvedTotal, page * resolvedPageSize);

  return (
    <div
      className={cn(
        'px-4 py-3 border-t border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-3 text-xs',
        className
      )}
    >
      <span className="text-[#766B83] dark:text-[#9D8FB5] font-mono tabular-nums">
        {resolvedTotal > 0
          ? `Menampilkan ${start}–${end} dari ${resolvedTotal} data · Hal ${page}/${totalPages}`
          : `Halaman ${page}/${totalPages}`}
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Sebelumnya
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Berikutnya
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

export function Dropdown({
  trigger,
  children,
  align = 'right',
  className,
}: {
  trigger: React.ReactNode;
  children: (close: () => void) => React.ReactNode;
  align?: 'left' | 'right';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div ref={ref} className={cn('relative inline-block', className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 cursor-pointer"
      >
        {trigger}
        <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open ? 'rotate-180' : '')} />
      </button>
      {open && (
        <div
          className={cn(
            'absolute z-40 mt-2 min-w-[200px] rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] p-1.5 shadow-lg',
            align === 'right' ? 'right-0' : 'left-0'
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/* =========================================================
 * DATA TABLE (Sortable, Paginated, Empty/Loading States)
 * ========================================================= */

export interface DataColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  sortValue?: (row: T) => string | number | null | undefined;
  render: (row: T) => React.ReactNode;
  className?: string;
}

export function DataTable<T>({
  columns,
  data,
  rowKey,
  loading = false,
  emptyTitle = 'Belum ada data',
  emptyDescription = 'Data akan tampil di sini setelah tersedia.',
  emptyAction,
  pageSize = 0,
  onRowClick,
  rowClassName,
}: {
  columns: DataColumn<T>[];
  data: T[];
  rowKey: (row: T) => string | number;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  pageSize?: number;
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string;
}) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

  const sorted = React.useMemo(() => {
    if (!sortKey) return data;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return data;
    const fn = col.sortValue;
    return [...data].sort((a, b) => {
      const av = fn(a);
      const bv = fn(b);
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [data, columns, sortKey, sortDir]);

  const effectiveSize = pageSize > 0 ? pageSize : sorted.length || 1;
  const maxPage = Math.max(1, Math.ceil(sorted.length / effectiveSize));
  const safePage = Math.min(page, maxPage);
  const visible = pageSize > 0 ? sorted.slice((safePage - 1) * pageSize, safePage * pageSize) : sorted;

  const toggleSort = (key: string) => {
    setPage(1);
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  if (loading) {
    return (
      <Panel className="p-6">
        <LoadingSkeleton rows={5} />
      </Panel>
    );
  }

  return (
    <Panel className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5]">
              {columns.map((col) => {
                const sortable = Boolean(col.sortValue);
                const active = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    className={cn(
                      'px-4 py-3 font-semibold whitespace-nowrap',
                      col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left',
                      col.className
                    )}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-1 hover:text-[#241B32] dark:hover:text-white cursor-pointer"
                      >
                        <span>{col.header}</span>
                        {active ? (
                          sortDir === 'asc' ? (
                            <ArrowUp className="h-3 w-3 text-[#9333EA]" />
                          ) : (
                            <ArrowDown className="h-3 w-3 text-[#9333EA]" />
                          )
                        ) : (
                          <ArrowUpDown className="h-3 w-3 opacity-40" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
            {visible.map((row) => (
              <tr
                key={rowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn(
                  'hover:bg-[#FAF7FD] dark:hover:bg-[#201733] transition-colors',
                  onRowClick ? 'cursor-pointer' : '',
                  rowClassName?.(row)
                )}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn(
                      'px-4 py-3',
                      col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left',
                      col.className
                    )}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {sorted.length === 0 && (
        <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
      )}

      {pageSize > 0 && sorted.length > pageSize && (
        <Pagination
          page={safePage}
          pageSize={pageSize}
          total={sorted.length}
          onPageChange={setPage}
        />
      )}
    </Panel>
  );
}

/* =========================================================
 * MODAL & CONFIRM DIALOG
 * ========================================================= */

const MODAL_SIZE_MAP: Record<'sm' | 'md' | 'lg' | 'xl' | '2xl', string> = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
  '2xl': 'max-w-5xl',
};

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth,
  size = 'md',
  headerRight,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  maxWidth?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!open) return null;
  const resolvedMaxWidth = maxWidth || MODAL_SIZE_MAP[size] || 'max-w-lg';
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#181226]/55 backdrop-blur-[2px] p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <Panel className={cn('w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl', resolvedMaxWidth)}>
        <div className="px-5 py-4 border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[#241B32] dark:text-[#F4EFFA] truncate">{title}</h3>
            {subtitle && (
              <div className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5 truncate">{subtitle}</div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerRight}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-[#766B83] hover:text-[#241B32] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] dark:hover:text-white cursor-pointer"
              aria-label="Tutup"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
        {footer && (
          <div className="px-5 py-3.5 border-t border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] flex flex-wrap justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </Panel>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  description,
  confirmLabel = 'Ya, Lanjutkan',
  cancelLabel = 'Batal',
  variant = 'danger',
  loading = false,
  onConfirm,
  onCancel,
  onClose,
}: {
  open: boolean;
  title: string;
  message?: React.ReactNode;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  loading?: boolean;
  onConfirm: () => void;
  onCancel?: () => void;
  onClose?: () => void;
}) {
  const handleCancel = onCancel ?? onClose ?? (() => {});
  const body = message ?? description ?? '';
  return (
    <Modal
      open={open}
      onClose={handleCancel}
      title={title}
      maxWidth="max-w-md"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={handleCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={variant === 'danger' ? 'danger' : 'primary'}
            size="sm"
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? 'Memproses...' : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex items-start gap-3 text-xs text-[#241B32] dark:text-[#E5DDF2] leading-relaxed">
        <div
          className={cn(
            'h-9 w-9 rounded-xl flex items-center justify-center shrink-0',
            variant === 'danger'
              ? 'bg-rose-50 text-[#DC2626] dark:bg-rose-500/15 dark:text-rose-400'
              : 'bg-[#F3E8FF] text-[#9333EA] dark:bg-[#9333EA]/20 dark:text-[#C084FC]'
          )}
        >
          <AlertTriangle className="h-4 w-4" />
        </div>
        <div className="pt-0.5">{body}</div>
      </div>
    </Modal>
  );
}

/* =========================================================
 * EMPTY, LOADING & ERROR STATES
 * ========================================================= */

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
      {icon && (
        <div className="h-11 w-11 rounded-2xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] dark:text-[#C084FC] flex items-center justify-center mb-3">
          {icon}
        </div>
      )}
      <h4 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">{title}</h4>
      <p className="mt-1 max-w-md text-xs text-[#766B83] dark:text-[#9D8FB5]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-3 animate-pulse', className)}>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-8 rounded-xl bg-[#EFEAF6] dark:bg-[#241B38]"
          style={{ width: `${92 - (i % 3) * 12}%` }}
        />
      ))}
    </div>
  );
}

export function ErrorState({
  title = 'Gagal memuat data',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-3">
        <XCircle className="h-5 w-5 text-[#DC2626] shrink-0 mt-0.5" />
        <div className="text-xs">
          <div className="font-semibold text-[#DC2626] dark:text-rose-300">{title}</div>
          <div className="text-rose-700/80 dark:text-rose-200/80 mt-0.5">{message}</div>
        </div>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Coba Lagi
        </Button>
      )}
    </div>
  );
}

/* =========================================================
 * ERROR BOUNDARY
 * ========================================================= */

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode; resetKey?: string | number; title?: string },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode; resetKey?: string | number; title?: string }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : 'Terjadi kesalahan pada tampilan komponen.',
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('[UI ErrorBoundary]', error, info.componentStack);
  }

  componentDidUpdate(prevProps: { resetKey?: string | number }): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="p-6">
          <Panel className="p-6 max-w-xl mx-auto border-rose-200 dark:border-rose-900/60 space-y-3">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-[#DC2626] flex items-center justify-center shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="text-sm font-bold text-[#241B32] dark:text-[#F4EFFA]">
                  {this.props.title || 'Terjadi Kesalahan Tampilan'}
                </h3>
                <p className="text-xs text-[#766B83] dark:text-[#C5B8DB] break-words">
                  {this.state.errorMessage || 'Komponen gagal dirender. Sesi login Anda tetap aman.'}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              >
                Coba Muat Ulang Tampilan
              </Button>
            </div>
          </Panel>
        </div>
      );
    }
    return this.props.children;
  }
}

/* =========================================================
 * TOAST PROVIDER
 * ========================================================= */

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export type ToastObjectInput = {
  title?: unknown;
  description?: unknown;
  message?: unknown;
  variant?: ToastTone;
  tone?: ToastTone;
};

interface ToastItem {
  id: number;
  tone: ToastTone;
  title?: string;
  message: string;
}

function safeToastText(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

const VALID_TONES: ReadonlySet<ToastTone> = new Set(['success', 'error', 'warning', 'info']);

const ToastContext = createContext<{
  toast: (messageOrOpts: string | ToastObjectInput, tone?: ToastTone, title?: string) => void;
}>({
  toast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seqRef = useRef(1);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (messageOrOpts: string | ToastObjectInput, tone: ToastTone = 'info', title?: string) => {
      const id = seqRef.current++;
      let resolvedTitle = title ? safeToastText(title) : undefined;
      let resolvedMessage = '';
      let resolvedTone: ToastTone = VALID_TONES.has(tone) ? tone : 'info';

      if (typeof messageOrOpts === 'object' && messageOrOpts !== null) {
        const rawTone = messageOrOpts.variant ?? messageOrOpts.tone ?? tone;
        resolvedTone = rawTone && VALID_TONES.has(rawTone) ? rawTone : 'info';
        const tText = safeToastText(messageOrOpts.title);
        const dText = safeToastText(messageOrOpts.description ?? messageOrOpts.message);
        if (tText && dText) {
          resolvedTitle = tText;
          resolvedMessage = dText;
        } else if (tText) {
          resolvedTitle = undefined;
          resolvedMessage = tText;
        } else {
          resolvedMessage = dText || 'Notifikasi sistem';
        }
      } else {
        resolvedMessage = safeToastText(messageOrOpts);
      }

      setItems((prev) => [
        ...prev.slice(-4),
        { id, tone: resolvedTone, title: resolvedTitle, message: resolvedMessage },
      ]);
      setTimeout(() => {
        dismiss(id);
      }, 4500);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      {items.length > 0 && (
        <div className="fixed bottom-20 lg:bottom-5 right-4 z-[60] flex flex-col gap-2 w-[min(360px,calc(100vw-2rem))] pointer-events-none">
          {items.map((item) => {
            const iconMap: Record<ToastTone, React.ReactNode> = {
              success: <CheckCircle2 className="h-4 w-4 text-[#16A34A] shrink-0" />,
              error: <XCircle className="h-4 w-4 text-[#DC2626] shrink-0" />,
              warning: <AlertTriangle className="h-4 w-4 text-[#F59E0B] shrink-0" />,
              info: <Info className="h-4 w-4 text-[#9333EA] shrink-0" />,
            };
            const borderMap: Record<ToastTone, string> = {
              success: 'border-emerald-200 dark:border-emerald-800/70',
              error: 'border-rose-200 dark:border-rose-800/70',
              warning: 'border-amber-200 dark:border-amber-800/70',
              info: 'border-[#E9E2F0] dark:border-[#34294B]',
            };
            return (
              <div
                key={item.id}
                className={cn(
                  'pointer-events-auto rounded-2xl border bg-white dark:bg-[#181226] px-4 py-3 shadow-lg flex items-start gap-2.5 text-xs text-[#241B32] dark:text-[#F4EFFA]',
                  borderMap[item.tone]
                )}
              >
                <div className="mt-0.5">{iconMap[item.tone]}</div>
                <div className="flex-1 min-w-0">
                  {item.title && <div className="font-semibold mb-0.5">{item.title}</div>}
                  <div className="text-[#766B83] dark:text-[#C5B8DB] break-words">{item.message}</div>
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  className="text-[#766B83] hover:text-[#241B32] dark:hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}
