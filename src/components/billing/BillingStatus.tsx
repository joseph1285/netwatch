import React from 'react';
import { cn } from '../../lib/utils';

export function KhalifaLogo({
  collapsed = false,
  businessName = 'Khalifa Network',
  subtitle = 'Billing & ISP System',
  logoUrl = '',
}: {
  collapsed?: boolean;
  businessName?: string;
  subtitle?: string;
  logoUrl?: string;
}) {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <div className="h-9 w-9 rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
        {logoUrl && logoUrl.startsWith('data:image/') ? (
          <img src={logoUrl} alt={businessName} className="h-full w-full object-cover bg-white" />
        ) : (
          <svg viewBox="0 0 32 32" className="h-5 w-5 text-white" fill="none" stroke="currentColor" strokeWidth="2.4">
            <path d="M8 6v20M8 16l10-9M8 16l10 10" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="23" cy="9" r="2.5" fill="currentColor" stroke="none" />
            <circle cx="23" cy="23" r="2.5" fill="currentColor" stroke="none" />
          </svg>
        )}
      </div>
      {!collapsed && (
        <div className="min-w-0 leading-tight">
          <div className="font-display text-sm font-bold tracking-tight text-white truncate">
            {businessName || 'Khalifa Network'}
          </div>
          <div className="text-[11px] text-sky-300/80 truncate">
            {subtitle || 'Billing & ISP System'}
          </div>
        </div>
      )}
    </div>
  );
}

export function BillingStatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  const map: Record<string, { dot: string; text: string; label: string }> = {
    active: { dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', label: 'Aktif' },
    paid: { dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', label: 'Lunas' },
    verified: { dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', label: 'Terverifikasi' },
    online: { dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', label: 'Online' },
    connected: { dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', label: 'Terhubung' },
    sent: { dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', label: 'Terkirim' },
    success: { dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', label: 'Berhasil' },
    partial: { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', label: 'Dibayar Sebagian' },
    pending: { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', label: 'Menunggu' },
    queued: { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', label: 'Antrean' },
    sending: { dot: 'bg-sky-500', text: 'text-sky-600 dark:text-sky-400', label: 'Mengirim' },
    qr_ready: { dot: 'bg-sky-500', text: 'text-sky-600 dark:text-sky-400', label: 'Siap Scan QR' },
    reconnecting: { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', label: 'Reconnect' },
    unpaid: { dot: 'bg-orange-500', text: 'text-orange-600 dark:text-orange-400', label: 'Belum Dibayar' },
    isolated: { dot: 'bg-red-500', text: 'text-red-600 dark:text-red-400', label: 'Terisolir' },
    overdue: { dot: 'bg-red-500', text: 'text-red-600 dark:text-red-400', label: 'Terlambat' },
    offline: { dot: 'bg-red-500', text: 'text-red-600 dark:text-red-400', label: 'Offline' },
    disconnected: { dot: 'bg-slate-400', text: 'text-slate-500 dark:text-slate-400', label: 'Terputus' },
    failed: { dot: 'bg-red-500', text: 'text-red-600 dark:text-red-400', label: 'Gagal' },
    rolled_back: { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', label: 'Rollback' },
    cancelled: { dot: 'bg-slate-400', text: 'text-slate-500 dark:text-slate-400', label: 'Dibatalkan' },
    refunded: { dot: 'bg-purple-500', text: 'text-purple-600 dark:text-purple-400', label: 'Refund' },
    inactive: { dot: 'bg-slate-400', text: 'text-slate-500 dark:text-slate-400', label: 'Nonaktif' },
    archived: { dot: 'bg-slate-400', text: 'text-slate-500 dark:text-slate-400', label: 'Diarsipkan' },
    paused: { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', label: 'Dijeda' },
    matched: { dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', label: 'Cocok' },
    unmatched: { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', label: 'Belum Terkait' },
    maintenance: { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', label: 'Maintenance' },
    full: { dot: 'bg-red-500', text: 'text-red-600 dark:text-red-400', label: 'Penuh' },
    suspended: { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', label: 'Ditangguhkan' },
    unknown: { dot: 'bg-slate-400', text: 'text-slate-500 dark:text-slate-400', label: 'Belum Dicek' },
  };
  const cfg = map[s] || map.unknown;
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap', cfg.text)}>
      <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', cfg.dot)} />
      {cfg.label}
    </span>
  );
}
