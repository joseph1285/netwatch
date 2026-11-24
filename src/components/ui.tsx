import React from 'react';
import { cn } from '../lib/utils';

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
        'rounded-lg border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#11192B] text-slate-900 dark:text-slate-100',
        className
      )}
    >
      {children}
    </div>
  );
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
}) {
  const variants = {
    primary:
      'bg-blue-600 text-white hover:bg-blue-500 disabled:bg-blue-600/50 border border-blue-600',
    secondary:
      'bg-slate-100 dark:bg-slate-800/80 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700',
    danger:
      'bg-red-600 text-white hover:bg-red-500 disabled:bg-red-600/50 border border-red-600',
    ghost:
      'bg-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
  };
  return (
    <button
      {...props}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer',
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
        'w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B111E] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500',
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
        'w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B111E] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500',
        className
      )}
    >
      {children}
    </select>
  );
}

// Explicit color + label semantic status indicator (zero pill enclosure, never color-only)
export function StatusText({ status }: { status: string }) {
  const s = (status || 'UNKNOWN').toUpperCase();
  const styles: Record<string, { color: string; label: string }> = {
    UP: { color: 'text-emerald-600 dark:text-emerald-400', label: 'Online' },
    ACTIVE: { color: 'text-red-600 dark:text-red-400', label: 'Active' },
    CRITICAL: { color: 'text-red-600 dark:text-red-400', label: 'Critical' },
    HIGH: { color: 'text-orange-600 dark:text-orange-400', label: 'High' },
    DEGRADED: { color: 'text-amber-600 dark:text-amber-400', label: 'Warning' },
    MEDIUM: { color: 'text-amber-600 dark:text-amber-400', label: 'Medium' },
    ACKNOWLEDGED: { color: 'text-amber-600 dark:text-amber-400', label: 'Acknowledged' },
    DOWN: { color: 'text-red-600 dark:text-red-400', label: 'Offline' },
    RESOLVED: { color: 'text-emerald-600 dark:text-emerald-400', label: 'Resolved' },
    INFO: { color: 'text-sky-600 dark:text-sky-400', label: 'Info' },
    UNKNOWN: { color: 'text-slate-500 dark:text-slate-400', label: 'Unknown' },
  };
  const cfg = styles[s] || styles.UNKNOWN;
  const dotColors: Record<string, string> = {
    UP: 'bg-emerald-500',
    RESOLVED: 'bg-emerald-500',
    DEGRADED: 'bg-amber-500',
    MEDIUM: 'bg-amber-500',
    ACKNOWLEDGED: 'bg-amber-500',
    HIGH: 'bg-orange-500',
    DOWN: 'bg-red-500',
    CRITICAL: 'bg-red-500',
    ACTIVE: 'bg-red-500',
    INFO: 'bg-sky-500',
    UNKNOWN: 'bg-slate-400',
  };
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap', cfg.color)}>
      <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', dotColors[s] || 'bg-slate-400')} />
      {cfg.label}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
      <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h4>
      <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
