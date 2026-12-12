import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import { Printer, Download, X } from 'lucide-react';
import { apiFetch } from '../../../lib/api';
import { useAppStore } from '../../../store/authStore';
import { Button, Modal, Select } from '../../ui';
import { cn } from '../../../lib/utils';

export interface HotspotRouterItem {
  id: number;
  name: string;
  host: string;
  status: string;
  identity: string;
  is_default: number | boolean;
  is_active: number | boolean;
}

export interface HotspotProfileItem {
  id: number;
  router_id: number;
  router_name?: string;
  mikrotik_id: string;
  name: string;
  rate_limit: string;
  bandwidth_method: string;
  parent_queue: string;
  shared_users: number;
  session_timeout: string;
  idle_timeout: string;
  keepalive_timeout: string;
  status_autorefresh: string;
  transparent_proxy: number;
  mac_cookie_timeout: string;
  address_pool: string;
  validity: string;
  expired_mode: string;
  selling_price: number;
  cost_price: number;
  lock_user: number;
  on_login_script: string;
  on_logout_script: string;
  total_vouchers?: number;
  available_vouchers?: number;
  last_synced_at?: string;
}

export interface HotspotVoucherItem {
  id: number;
  router_id: number;
  router_name?: string;
  profile_name: string;
  mikrotik_id: string;
  source: string;
  server: string;
  username: string;
  password: string;
  same_user_pass: number;
  is_pin: number;
  no_password: number;
  prefix: string;
  comment: string;
  limit_uptime: string;
  limit_bytes_total: number;
  selling_price: number;
  validity_text: string;
  qr_token: string;
  status: 'available' | 'used' | 'active' | 'expired' | 'disabled' | string;
  is_disabled: number;
  first_used_at: string | null;
  expires_at: string | null;
  remaining_time?: string;
  uptime_used: string;
  bytes_in: number;
  bytes_out: number;
  mac_address: string;
  last_ip: string;
  sale_id: number | null;
  sale_number?: string | null;
  batch_code: string;
  created_by: string;
  created_at: string;
}

export interface HotspotTemplateItem {
  id: number;
  name: string;
  preset_key: string;
  is_default: number;
  business_name: string;
  logo_data_url: string;
  voucher_title: string;
  primary_color: string;
  secondary_color: string;
  background_color: string;
  text_color: string;
  paper_size: 'A4' | 'A5' | 'F4' | 'thermal_58' | 'thermal_80' | 'custom' | string;
  custom_paper_width_mm: number;
  custom_paper_height_mm: number;
  voucher_width_mm: number;
  voucher_height_mm: number;
  columns_count: number;
  rows_count: number;
  gap_mm: number;
  vouchers_per_page: number;
  border_width: number;
  border_color: string;
  border_radius: number;
  font_family: string;
  font_size_px: number;
  logo_position: 'left' | 'center' | 'right' | 'hidden' | string;
  qr_position: 'right' | 'left' | 'bottom' | 'hidden' | string;
  show_username: number;
  show_password: number;
  show_profile: number;
  show_price: number;
  show_validity: number;
  show_contact: number;
  show_instructions: number;
  contact_text: string;
  instructions_text: string;
}

export interface HotspotSettingsItem {
  id?: number;
  router_id: number;
  hotspot_login_url: string;
  hotspot_dns_name: string;
  default_server: string;
  default_profile: string;
  currency: string;
  polling_interval_sec: number;
  qr_mode: 'safe_bridge' | 'direct_url';
  qr_redirect_dst: string;
  walled_garden_hosts: string;
  auto_sync_interval_sec: number;
}

export const PAPER_DIMENSIONS_MM: Record<string, { width: number; height: number; label: string }> = {
  A4: { width: 210, height: 297, label: 'A4 (210 × 297 mm)' },
  A5: { width: 148, height: 210, label: 'A5 (148 × 210 mm)' },
  F4: { width: 215, height: 330, label: 'F4 / Folio (215 × 330 mm)' },
  thermal_58: { width: 58, height: 140, label: 'Thermal 58 mm' },
  thermal_80: { width: 80, height: 180, label: 'Thermal 80 mm' },
};

export function useHasPermission(code: string): boolean {
  const user = useAppStore((s) => s.user);
  if (!user) return false;
  if (user.roles.includes('super_admin')) return true;
  return user.permissions.includes(code);
}

export function useHotspotRouters() {
  return useQuery({
    queryKey: ['billing', 'routers'],
    queryFn: () => apiFetch<HotspotRouterItem[]>('/api/billing/routers'),
  });
}

export function formatRp(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  return `Rp ${Math.round(num).toLocaleString('id-ID')}`;
}

export function formatBytes(bytes: number | string | null | undefined): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = n;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function formatDateTimeId(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return String(iso);
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function HotspotStatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  const map: Record<string, { dot: string; text: string; label: string }> = {
    available: { dot: 'bg-[#16A34A]', text: 'text-[#16A34A] dark:text-emerald-400', label: 'Tersedia' },
    active: { dot: 'bg-[#2563EB]', text: 'text-[#2563EB] dark:text-blue-400', label: 'Aktif Online' },
    used: { dot: 'bg-[#D97706]', text: 'text-[#D97706] dark:text-amber-400', label: 'Digunakan' },
    expired: { dot: 'bg-[#DC2626]', text: 'text-[#DC2626] dark:text-rose-400', label: 'Kedaluwarsa' },
    disabled: { dot: 'bg-[#766B83]', text: 'text-[#766B83] dark:text-[#9D8FB5]', label: 'Dinonaktifkan' },
  };
  const cfg = map[s] || { dot: 'bg-[#766B83]', text: 'text-[#766B83]', label: status || '-' };
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap', cfg.text)}>
      <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', cfg.dot)} />
      {cfg.label}
    </span>
  );
}

export function buildVoucherQrUrl(
  voucher: Pick<HotspotVoucherItem, 'qr_token' | 'username' | 'password' | 'no_password'>,
  settings?: Partial<HotspotSettingsItem> | null
): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  if (settings?.qr_mode === 'direct_url' && settings.hotspot_login_url) {
    try {
      const u = new URL(settings.hotspot_login_url);
      u.searchParams.set('username', voucher.username);
      if (!voucher.no_password && voucher.password) {
        u.searchParams.set('password', voucher.password);
      }
      return u.toString();
    } catch {
      // fallback to safe bridge
    }
  }
  return `${origin}/hotspot-qr/${voucher.qr_token}`;
}

export function VoucherQrCanvas({
  text,
  size = 64,
  className,
}: {
  text: string;
  size?: number;
  className?: string;
}) {
  const [src, setSrc] = useState<string>('');
  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(text || 'https://hotspot.local', {
      width: Math.max(96, size * 2),
      margin: 1,
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [text, size]);

  if (!src) {
    return (
      <div
        style={{ width: size, height: size }}
        className={cn('bg-slate-100 rounded flex items-center justify-center text-[9px] text-slate-400', className)}
      >
        QR
      </div>
    );
  }
  return <img src={src} alt="QR Voucher" width={size} height={size} className={cn('block rounded bg-white p-0.5', className)} />;
}

export function VoucherCardPreview({
  voucher,
  template,
  settings,
  scale = 1,
}: {
  voucher: Partial<HotspotVoucherItem>;
  template: HotspotTemplateItem;
  settings?: Partial<HotspotSettingsItem> | null;
  scale?: number;
}) {
  const qrUrl = buildVoucherQrUrl(
    {
      qr_token: voucher.qr_token || 'previewtoken123456',
      username: voucher.username || 'KW-849201',
      password: voucher.password || '7319',
      no_password: voucher.no_password || 0,
    },
    settings
  );

  const wPx = Math.round(template.voucher_width_mm * 3.78 * scale);
  const hPx = Math.round(template.voucher_height_mm * 3.78 * scale);
  const fontSize = Math.max(8, Math.round(template.font_size_px * scale));
  const qrSize = Math.max(36, Math.round(Math.min(wPx, hPx) * 0.44));
  const showQr = template.qr_position !== 'hidden';
  const showLogo = template.logo_position !== 'hidden' && Boolean(template.logo_data_url);

  return (
    <div
      style={{
        width: `${wPx}px`,
        minHeight: `${hPx}px`,
        backgroundColor: template.background_color || '#FFFFFF',
        color: template.text_color || '#1E1B2E',
        border: `${template.border_width ?? 1}px solid ${template.border_color || '#D8B4FE'}`,
        borderRadius: `${template.border_radius ?? 8}px`,
        fontFamily: template.font_family || 'Plus Jakarta Sans, sans-serif',
        fontSize: `${fontSize}px`,
      }}
      className="overflow-hidden flex flex-col justify-between shadow-xs select-none"
    >
      {/* Header strip */}
      <div
        style={{
          background: `linear-gradient(135deg, ${template.primary_color || '#9333EA'}, ${template.secondary_color || '#EC4899'})`,
        }}
        className={cn(
          'px-2.5 py-1.5 text-white flex items-center gap-2',
          template.logo_position === 'center'
            ? 'justify-center text-center'
            : template.logo_position === 'right'
              ? 'flex-row-reverse justify-between'
              : 'justify-between'
        )}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {showLogo && (
            <img
              src={template.logo_data_url}
              alt={template.business_name}
              className="h-5 w-5 rounded object-cover bg-white shrink-0"
            />
          )}
          <div className="min-w-0">
            <div className="font-bold leading-tight truncate" style={{ fontSize: `${Math.max(8, fontSize)}px` }}>
              {template.business_name || 'Khalifa Hotspot'}
            </div>
            <div className="opacity-90 leading-tight truncate" style={{ fontSize: `${Math.max(7, fontSize - 2)}px` }}>
              {template.voucher_title || 'VOUCHER WIFI'}
            </div>
          </div>
        </div>
        {Boolean(template.show_price) && (
          <span className="font-bold whitespace-nowrap tabular-nums" style={{ fontSize: `${fontSize}px` }}>
            {formatRp(voucher.selling_price ?? 5000)}
          </span>
        )}
      </div>

      {/* Body */}
      <div
        className={cn(
          'p-2 flex-1 flex gap-2 items-center',
          template.qr_position === 'left'
            ? 'flex-row-reverse'
            : template.qr_position === 'bottom'
              ? 'flex-col text-center'
              : 'flex-row'
        )}
      >
        <div className="flex-1 min-w-0 space-y-1">
          {Boolean(template.show_profile) && (
            <div className="font-semibold truncate" style={{ color: template.primary_color, fontSize: `${fontSize}px` }}>
              {voucher.profile_name || '1Hari-5Mbps'}
              {Boolean(template.show_validity) && (voucher.validity_text || voucher.limit_uptime) && (
                <span className="opacity-75 font-normal"> · {voucher.validity_text || voucher.limit_uptime}</span>
              )}
            </div>
          )}

          {Boolean(template.show_username) && (
            <div className="rounded px-1.5 py-0.5 bg-black/5 dark:bg-white/10 font-mono font-bold tracking-wider truncate">
              <span className="opacity-60 font-sans font-normal mr-1" style={{ fontSize: `${Math.max(7, fontSize - 2)}px` }}>
                {voucher.no_password ? 'Kode:' : 'User:'}
              </span>
              {voucher.username || 'KW-849201'}
            </div>
          )}

          {Boolean(template.show_password) && !voucher.no_password && (
            <div className="rounded px-1.5 py-0.5 bg-black/5 dark:bg-white/10 font-mono font-bold tracking-wider truncate">
              <span className="opacity-60 font-sans font-normal mr-1" style={{ fontSize: `${Math.max(7, fontSize - 2)}px` }}>
                Pass:
              </span>
              {voucher.password || '7319'}
            </div>
          )}

          {Boolean(template.show_instructions) && template.instructions_text && (
            <div className="opacity-75 leading-snug line-clamp-2" style={{ fontSize: `${Math.max(7, fontSize - 2)}px` }}>
              {template.instructions_text}
            </div>
          )}
        </div>

        {showQr && (
          <div className="shrink-0 flex flex-col items-center">
            <VoucherQrCanvas text={qrUrl} size={qrSize} />
          </div>
        )}
      </div>

      {/* Footer */}
      {Boolean(template.show_contact) && template.contact_text && (
        <div
          className="px-2 py-1 border-t border-black/10 opacity-75 truncate flex items-center justify-between"
          style={{ fontSize: `${Math.max(7, fontSize - 2)}px` }}
        >
          <span>{template.contact_text}</span>
          <span>{settings?.hotspot_dns_name || 'hotspot.local'}</span>
        </div>
      )}
    </div>
  );
}

function escapeHtmlSafe(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolvePaperMm(template: HotspotTemplateItem): { width: number; height: number } {
  if (template.paper_size === 'custom') {
    return {
      width: Math.max(40, Number(template.custom_paper_width_mm || 210)),
      height: Math.max(40, Number(template.custom_paper_height_mm || 297)),
    };
  }
  return PAPER_DIMENSIONS_MM[template.paper_size] || PAPER_DIMENSIONS_MM.A4;
}

export async function printVouchersViaIframe(
  vouchers: HotspotVoucherItem[],
  template: HotspotTemplateItem,
  settings?: Partial<HotspotSettingsItem> | null
): Promise<void> {
  if (vouchers.length === 0) return;

  const qrImages = await Promise.all(
    vouchers.map((v) =>
      QRCode.toDataURL(buildVoucherQrUrl(v, settings), {
        width: 180,
        margin: 1,
        errorCorrectionLevel: 'M',
      }).catch(() => '')
    )
  );

  const paper = resolvePaperMm(template);
  const perPage = Math.max(1, Number(template.vouchers_per_page || template.columns_count * template.rows_count || 21));
  const pages: Array<Array<{ v: HotspotVoucherItem; qr: string }>> = [];
  for (let i = 0; i < vouchers.length; i += perPage) {
    pages.push(vouchers.slice(i, i + perPage).map((v, idx) => ({ v, qr: qrImages[i + idx] || '' })));
  }

  const cardHtml = ({ v, qr }: { v: HotspotVoucherItem; qr: string }) => {
    const showQr = template.qr_position !== 'hidden' && qr;
    const showLogo = template.logo_position !== 'hidden' && template.logo_data_url?.startsWith('data:image/');
    const bodyFlex =
      template.qr_position === 'left'
        ? 'flex-direction:row-reverse;'
        : template.qr_position === 'bottom'
          ? 'flex-direction:column;text-align:center;'
          : 'flex-direction:row;';
    const headerAlign =
      template.logo_position === 'center'
        ? 'justify-content:center;text-align:center;'
        : template.logo_position === 'right'
          ? 'flex-direction:row-reverse;justify-content:space-between;'
          : 'justify-content:space-between;';

    return `
      <div class="v-card" style="
        width:${template.voucher_width_mm}mm;
        min-height:${template.voucher_height_mm}mm;
        background:${escapeHtmlSafe(template.background_color || '#ffffff')};
        color:${escapeHtmlSafe(template.text_color || '#1e1b2e')};
        border:${Number(template.border_width ?? 1)}px solid ${escapeHtmlSafe(template.border_color || '#d8b4fe')};
        border-radius:${Number(template.border_radius ?? 8)}px;
        font-family:${escapeHtmlSafe(template.font_family || 'sans-serif')}, sans-serif;
        font-size:${Number(template.font_size_px || 10)}px;
      ">
        <div class="v-head" style="background:linear-gradient(135deg,${escapeHtmlSafe(template.primary_color)},${escapeHtmlSafe(template.secondary_color)});${headerAlign}">
          <div style="display:flex;align-items:center;gap:4px;min-width:0;">
            ${showLogo ? `<img src="${template.logo_data_url}" style="width:16px;height:16px;border-radius:3px;object-fit:cover;background:#fff;" />` : ''}
            <div style="min-width:0;">
              <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlSafe(template.business_name)}</div>
              <div style="font-size:0.8em;opacity:0.9;">${escapeHtmlSafe(template.voucher_title)}</div>
            </div>
          </div>
          ${template.show_price ? `<div style="font-weight:700;white-space:nowrap;">${escapeHtmlSafe(formatRp(v.selling_price))}</div>` : ''}
        </div>
        <div class="v-body" style="display:flex;align-items:center;gap:6px;padding:6px;flex:1;${bodyFlex}">
          <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;">
            ${template.show_profile ? `<div style="font-weight:600;color:${escapeHtmlSafe(template.primary_color)};">${escapeHtmlSafe(v.profile_name)}${template.show_validity && (v.validity_text || v.limit_uptime) ? ` · ${escapeHtmlSafe(v.validity_text || v.limit_uptime)}` : ''}</div>` : ''}
            ${template.show_username ? `<div class="v-cred"><span>${v.no_password ? 'Kode' : 'User'}:</span> <strong>${escapeHtmlSafe(v.username)}</strong></div>` : ''}
            ${template.show_password && !v.no_password ? `<div class="v-cred"><span>Pass:</span> <strong>${escapeHtmlSafe(v.password)}</strong></div>` : ''}
            ${template.show_instructions ? `<div style="font-size:0.8em;opacity:0.75;line-height:1.25;">${escapeHtmlSafe(template.instructions_text)}</div>` : ''}
          </div>
          ${showQr ? `<img src="${qr}" style="width:16mm;height:16mm;background:#fff;padding:1px;border-radius:3px;flex-shrink:0;" />` : ''}
        </div>
        ${template.show_contact ? `<div class="v-foot">${escapeHtmlSafe(template.contact_text)} · ${escapeHtmlSafe(settings?.hotspot_dns_name || 'hotspot.local')}</div>` : ''}
      </div>
    `;
  };

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Cetak Voucher Hotspot</title>
  <style>
    @page { size: ${paper.width}mm ${paper.height}mm; margin: 5mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 0; background: #fff; }
    .page {
      display: grid;
      grid-template-columns: repeat(${Math.max(1, Number(template.columns_count || 3))}, ${template.voucher_width_mm}mm);
      gap: ${Number(template.gap_mm ?? 3)}mm;
      align-content: start;
      page-break-after: always;
    }
    .page:last-child { page-break-after: auto; }
    .v-card { display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; break-inside: avoid; page-break-inside: avoid; }
    .v-head { color: #fff; padding: 4px 7px; display: flex; align-items: center; gap: 6px; }
    .v-cred { background: rgba(0,0,0,0.05); border-radius: 3px; padding: 2px 5px; font-family: monospace; font-size: 1.05em; }
    .v-cred span { font-family: sans-serif; font-size: 0.78em; opacity: 0.68; }
    .v-foot { padding: 3px 6px; border-top: 1px solid rgba(0,0,0,0.1); font-size: 0.78em; opacity: 0.78; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  </style>
</head>
<body>
  ${pages.map((items) => `<div class="page">${items.map(cardHtml).join('')}</div>`).join('')}
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 2000);
  }, 300);
}

export async function exportVouchersToPdf(
  vouchers: HotspotVoucherItem[],
  template: HotspotTemplateItem,
  settings?: Partial<HotspotSettingsItem> | null,
  fileName = 'voucher-hotspot.pdf'
): Promise<void> {
  if (vouchers.length === 0) return;
  const paper = resolvePaperMm(template);
  const doc = new jsPDF({
    orientation: paper.width > paper.height ? 'landscape' : 'portrait',
    unit: 'mm',
    format: [paper.width, paper.height],
  });

  const cols = Math.max(1, Number(template.columns_count || 3));
  const rows = Math.max(1, Number(template.rows_count || 7));
  const perPage = Math.max(1, Number(template.vouchers_per_page || cols * rows));
  const gap = Math.max(1, Number(template.gap_mm ?? 3));
  const cardW = Math.min(paper.width - 8, Number(template.voucher_width_mm || 62));
  const cardH = Math.min(paper.height - 8, Number(template.voucher_height_mm || 36));
  const marginX = Math.max(3, (paper.width - (cols * cardW + (cols - 1) * gap)) / 2);
  const marginY = 5;

  const qrImages = await Promise.all(
    vouchers.map((v) =>
      template.qr_position === 'hidden'
        ? Promise.resolve('')
        : QRCode.toDataURL(buildVoucherQrUrl(v, settings), { width: 160, margin: 1 }).catch(() => '')
    )
  );

  for (let i = 0; i < vouchers.length; i++) {
    const idxInPage = i % perPage;
    if (i > 0 && idxInPage === 0) {
      doc.addPage([paper.width, paper.height]);
    }
    const col = idxInPage % cols;
    const row = Math.floor(idxInPage / cols);
    const x = marginX + col * (cardW + gap);
    const y = marginY + row * (cardH + gap);

    if (y + cardH > paper.height - 2) continue;

    const v = vouchers[i];
    // Card background & border
    doc.setFillColor(template.background_color || '#FFFFFF');
    doc.setDrawColor(template.border_color || '#D8B4FE');
    doc.roundedRect(x, y, cardW, cardH, Math.min(3, (template.border_radius || 6) / 3), Math.min(3, (template.border_radius || 6) / 3), 'FD');

    // Header band
    doc.setFillColor(template.primary_color || '#9333EA');
    doc.rect(x, y, cardW, 7.5, 'F');
    doc.setTextColor('#FFFFFF');
    doc.setFontSize(7.5);
    doc.text((template.business_name || 'Hotspot').slice(0, 22), x + 2, y + 4.8);
    if (template.show_price) {
      doc.text(formatRp(v.selling_price), x + cardW - 2, y + 4.8, { align: 'right' });
    }

    // Body text
    doc.setTextColor(template.text_color || '#1E1B2E');
    let ty = y + 12;
    if (template.show_profile) {
      doc.setFontSize(7.2);
      doc.text(`${v.profile_name}${v.validity_text ? ` · ${v.validity_text}` : ''}`.slice(0, 26), x + 2, ty);
      ty += 4.5;
    }
    if (template.show_username) {
      doc.setFontSize(8.5);
      doc.text(`${v.no_password ? 'Kode' : 'User'}: ${v.username}`.slice(0, 24), x + 2, ty);
      ty += 4.5;
    }
    if (template.show_password && !v.no_password) {
      doc.setFontSize(8.5);
      doc.text(`Pass: ${v.password}`.slice(0, 24), x + 2, ty);
      ty += 4.5;
    }
    if (template.show_contact && cardH >= 30) {
      doc.setFontSize(6);
      doc.text((template.contact_text || '').slice(0, 34), x + 2, y + cardH - 2);
    }

    const qr = qrImages[i];
    if (qr && template.qr_position !== 'hidden') {
      const qrMm = Math.min(14, cardH - 11);
      doc.addImage(qr, 'PNG', x + cardW - qrMm - 2, y + 9.5, qrMm, qrMm);
    }
  }

  doc.save(fileName);
}

export function VoucherPrintSheetModal({
  open,
  onClose,
  vouchers,
  title = 'Cetak Voucher Hotspot',
}: {
  open: boolean;
  onClose: () => void;
  vouchers: HotspotVoucherItem[];
  title?: string;
}) {
  const { data: templates = [] } = useQuery({
    queryKey: ['billing', 'hotspot', 'templates'],
    queryFn: () => apiFetch<HotspotTemplateItem[]>('/api/billing/hotspot/templates'),
    enabled: open,
  });

  const routerId = vouchers[0]?.router_id || '';
  const { data: settingsData } = useQuery({
    queryKey: ['billing', 'hotspot', 'settings', routerId],
    queryFn: () =>
      apiFetch<{ settings: HotspotSettingsItem | null }>(
        `/api/billing/hotspot/settings${routerId ? `?routerId=${routerId}` : ''}`
      ),
    enabled: open,
  });

  const [selectedTplId, setSelectedTplId] = useState<number>(0);
  useEffect(() => {
    if (templates.length > 0 && !selectedTplId) {
      const def = templates.find((t) => t.is_default) || templates[0];
      setSelectedTplId(def.id);
    }
  }, [templates, selectedTplId]);

  const activeTemplate = templates.find((t) => t.id === selectedTplId) || templates[0];
  const [exporting, setExporting] = useState(false);

  return (
    <Modal open={open} onClose={onClose} title={title} size="xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E9E2F0] dark:border-[#2B223D]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-xs font-medium text-[#766B83] dark:text-[#B5A8C9] whitespace-nowrap">Template Desain:</span>
            <Select
              value={activeTemplate?.id || ''}
              onChange={(e) => setSelectedTplId(Number(e.target.value))}
              className="w-56 text-xs py-1.5"
            >
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.paper_size})
                </option>
              ))}
            </Select>
            <span className="text-xs text-[#766B83] font-mono tabular-nums">
              {vouchers.length} voucher
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!activeTemplate || exporting}
              onClick={async () => {
                if (!activeTemplate) return;
                setExporting(true);
                try {
                  await exportVouchersToPdf(vouchers, activeTemplate, settingsData?.settings);
                } finally {
                  setExporting(false);
                }
              }}
            >
              <Download className="h-3.5 w-3.5" />
              {exporting ? 'Membuat PDF...' : 'Unduh PDF'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!activeTemplate}
              onClick={() => activeTemplate && void printVouchersViaIframe(vouchers, activeTemplate, settingsData?.settings)}
            >
              <Printer className="h-3.5 w-3.5" />
              Cetak Sekarang
            </Button>
          </div>
        </div>

        {activeTemplate && (
          <div className="max-h-[60vh] overflow-y-auto rounded-xl bg-[#F7F5FA] dark:bg-[#120D1D] p-4 border border-[#E9E2F0] dark:border-[#2B223D]">
            <div className="flex flex-wrap gap-3 justify-center">
              {vouchers.slice(0, 60).map((v) => (
                <VoucherCardPreview
                  key={v.id}
                  voucher={v}
                  template={activeTemplate}
                  settings={settingsData?.settings}
                />
              ))}
            </div>
            {vouchers.length > 60 && (
              <p className="text-center text-xs text-[#766B83] mt-3">
                Preview menampilkan 60 voucher pertama. Semua {vouchers.length} voucher akan dicetak saat klik Cetak / Unduh PDF.
              </p>
            )}
          </div>
        )}

        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={onClose}>
            <X className="h-3.5 w-3.5" /> Tutup
          </Button>
        </div>
      </div>
    </Modal>
  );
}
