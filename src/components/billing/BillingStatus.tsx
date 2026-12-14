import React from 'react';
import { cn } from '../../lib/utils';

export function KhalifaLogo({
  collapsed = false,
  businessName = 'Khalifa Network',
  subtitle = 'Billing & ISP System',
  logoUrl = '',
  variant = 'light',
}: {
  collapsed?: boolean;
  businessName?: string;
  subtitle?: string;
  logoUrl?: string;
  variant?: 'light' | 'dark';
}) {
  const titleColor =
    variant === 'dark' ? 'text-white' : 'text-[#241B32] dark:text-[#F4EFFA]';
  const subColor =
    variant === 'dark'
      ? 'text-[#E9D5FF]'
      : 'text-[#766B83] dark:text-[#A99BC2]';

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-[#9333EA] to-[#EC4899] flex items-center justify-center shrink-0 shadow-[0_4px_12px_rgba(147,51,234,0.28)] overflow-hidden">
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
          <div className={cn('font-display text-sm font-bold tracking-tight truncate', titleColor)}>
            {businessName || 'Khalifa Network'}
          </div>
          <div className={cn('text-[11px] truncate', subColor)}>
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
    active: { dot: 'bg-[#16A34A]', text: 'text-[#16A34A] dark:text-emerald-400', label: 'Aktif' },
    paid: { dot: 'bg-[#16A34A]', text: 'text-[#16A34A] dark:text-emerald-400', label: 'Lunas' },
    verified: { dot: 'bg-[#16A34A]', text: 'text-[#16A34A] dark:text-emerald-400', label: 'Terverifikasi' },
    online: { dot: 'bg-[#16A34A]', text: 'text-[#16A34A] dark:text-emerald-400', label: 'Online' },
    connected: { dot: 'bg-[#16A34A]', text: 'text-[#16A34A] dark:text-emerald-400', label: 'Terhubung' },
    sent: { dot: 'bg-[#16A34A]', text: 'text-[#16A34A] dark:text-emerald-400', label: 'Terkirim' },
    success: { dot: 'bg-[#16A34A]', text: 'text-[#16A34A] dark:text-emerald-400', label: 'Berhasil' },
    partial: { dot: 'bg-[#F59E0B]', text: 'text-[#D97706] dark:text-amber-400', label: 'Dibayar Sebagian' },
    pending: { dot: 'bg-[#F59E0B]', text: 'text-[#D97706] dark:text-amber-400', label: 'Menunggu' },
    queued: { dot: 'bg-[#F59E0B]', text: 'text-[#D97706] dark:text-amber-400', label: 'Antrean' },
    sending: { dot: 'bg-[#2563EB]', text: 'text-[#2563EB] dark:text-blue-400', label: 'Mengirim' },
    qr_ready: { dot: 'bg-[#9333EA]', text: 'text-[#9333EA] dark:text-purple-400', label: 'Siap Scan QR' },
    reconnecting: { dot: 'bg-[#F59E0B]', text: 'text-[#D97706] dark:text-amber-400', label: 'Reconnect' },
    unpaid: { dot: 'bg-[#F59E0B]', text: 'text-[#D97706] dark:text-amber-400', label: 'Belum Dibayar' },
    isolated: { dot: 'bg-[#DC2626]', text: 'text-[#DC2626] dark:text-rose-400', label: 'Terisolir' },
    overdue: { dot: 'bg-[#DC2626]', text: 'text-[#DC2626] dark:text-rose-400', label: 'Terlambat' },
    offline: { dot: 'bg-[#DC2626]', text: 'text-[#DC2626] dark:text-rose-400', label: 'Offline' },
    disconnected: { dot: 'bg-[#766B83]', text: 'text-[#766B83] dark:text-[#9D8FB5]', label: 'Terputus' },
    failed: { dot: 'bg-[#DC2626]', text: 'text-[#DC2626] dark:text-rose-400', label: 'Gagal' },
    rejected: { dot: 'bg-[#DC2626]', text: 'text-[#DC2626] dark:text-rose-400', label: 'Ditolak' },
    rolled_back: { dot: 'bg-[#F59E0B]', text: 'text-[#D97706] dark:text-amber-400', label: 'Rollback' },
    cancelled: { dot: 'bg-[#766B83]', text: 'text-[#766B83] dark:text-[#9D8FB5]', label: 'Dibatalkan' },
    refunded: { dot: 'bg-[#9333EA]', text: 'text-[#9333EA] dark:text-purple-400', label: 'Refund' },
    inactive: { dot: 'bg-[#766B83]', text: 'text-[#766B83] dark:text-[#9D8FB5]', label: 'Nonaktif' },
    archived: { dot: 'bg-[#766B83]', text: 'text-[#766B83] dark:text-[#9D8FB5]', label: 'Diarsipkan' },
    paused: { dot: 'bg-[#F59E0B]', text: 'text-[#D97706] dark:text-amber-400', label: 'Dijeda' },
    matched: { dot: 'bg-[#16A34A]', text: 'text-[#16A34A] dark:text-emerald-400', label: 'Cocok' },
    unmatched: { dot: 'bg-[#F59E0B]', text: 'text-[#D97706] dark:text-amber-400', label: 'Belum Terkait' },
    maintenance: { dot: 'bg-[#F59E0B]', text: 'text-[#D97706] dark:text-amber-400', label: 'Maintenance' },
    full: { dot: 'bg-[#DC2626]', text: 'text-[#DC2626] dark:text-rose-400', label: 'Penuh' },
    suspended: { dot: 'bg-[#F59E0B]', text: 'text-[#D97706] dark:text-amber-400', label: 'Ditangguhkan' },
    unknown: { dot: 'bg-[#766B83]', text: 'text-[#766B83] dark:text-[#9D8FB5]', label: 'Belum Dicek' },
  };
  const cfg = map[s] || map.unknown;
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap', cfg.text)}>
      <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', cfg.dot)} />
      {cfg.label}
    </span>
  );
}
