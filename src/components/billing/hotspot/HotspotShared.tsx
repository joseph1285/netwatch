import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import { Printer, Download, X, RectangleHorizontal, RectangleVertical } from 'lucide-react';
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
  validity_mode?: 'first_login' | 'since_created' | string;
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
  validity_mode?: 'first_login' | 'since_created' | string;
  session_timeout?: string;
  shared_users?: number;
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

export interface VoucherPriceColorRule {
  price: number;
  label?: string;
  primary_color: string;
  secondary_color: string;
  background_color: string;
  border_color: string;
  text_color: string;
}

export const EXAMPLE_PRICE_COLOR_PRESETS: VoucherPriceColorRule[] = [
  {
    price: 2000,
    label: 'Paket Hemat',
    primary_color: '#2563EB',
    secondary_color: '#0284C7',
    background_color: '#EFF6FF',
    border_color: '#93C5FD',
    text_color: '#1E3A8A',
  },
  {
    price: 3000,
    label: 'Paket Reguler',
    primary_color: '#16A34A',
    secondary_color: '#059669',
    background_color: '#ECFDF5',
    border_color: '#86EFAC',
    text_color: '#14532D',
  },
  {
    price: 5000,
    label: 'Paket Harian',
    primary_color: '#9333EA',
    secondary_color: '#7C3AED',
    background_color: '#F5F3FF',
    border_color: '#D8B4FE',
    text_color: '#3B0764',
  },
  {
    price: 50000,
    label: 'Paket Bulanan',
    primary_color: '#DC2626',
    secondary_color: '#E11D48',
    background_color: '#FEF2F2',
    border_color: '#FCA5A5',
    text_color: '#7F1D1D',
  },
];

export interface HotspotTemplateItem {
  id: number;
  name: string;
  preset_key: string;
  is_default: number;
  business_name: string;
  logo_url?: string;
  logo_data_url: string;
  voucher_title: string;
  primary_color: string;
  secondary_color: string;
  background_color: string;
  text_color: string;
  paper_size: 'A4' | 'A5' | 'F4' | 'thermal_58' | 'thermal_80' | 'custom' | string;
  paper_orientation?: 'portrait' | 'landscape' | string;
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
  use_price_colors?: number;
  price_colors_json?: string;
  price_colors?: VoucherPriceColorRule[];
}

export interface ResolvedVoucherColors {
  primary_color: string;
  secondary_color: string;
  background_color: string;
  border_color: string;
  text_color: string;
  header_text_color: string;
  matchedRule: VoucherPriceColorRule | null;
  isPriceRule: boolean;
}

function normalizeHexColor(val: string | undefined, fallback: string): string {
  const raw = String(val || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toUpperCase();
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const norm = normalizeHexColor(hex, '#9333EA');
  return [
    parseInt(norm.slice(1, 3), 16),
    parseInt(norm.slice(3, 5), 16),
    parseInt(norm.slice(5, 7), 16),
  ];
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function mixHexColors(hexA: string, hexB: string, weightA = 0.5): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightA));
  const r = Math.round(r1 * w + r2 * (1 - w));
  const g = Math.round(g1 * w + g2 * (1 - w));
  const b = Math.round(b1 * w + b2 * (1 - w));
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

export function getContrastTextColor(bgHex: string): string {
  const [r, g, b] = hexToRgb(bgHex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.68 ? '#1E1B2E' : '#FFFFFF';
}

export function parsePriceColorRules(template?: Partial<HotspotTemplateItem> | null): VoucherPriceColorRule[] {
  if (!template) return [];
  if (Array.isArray(template.price_colors)) {
    return template.price_colors;
  }
  if (typeof template.price_colors_json === 'string' && template.price_colors_json.trim()) {
    try {
      const parsed = JSON.parse(template.price_colors_json);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function resolveTemplateLogoSrc(template?: Partial<HotspotTemplateItem> | null): string {
  if (!template) return '';
  const serverUrl = String(template.logo_url || '').trim();
  if (serverUrl) return serverUrl;
  const legacyData = String(template.logo_data_url || '').trim();
  if (legacyData) return legacyData;
  return '';
}

export function resolveVoucherColors(
  voucher: Partial<Pick<HotspotVoucherItem, 'selling_price'>> | null | undefined,
  template: Partial<HotspotTemplateItem>
): ResolvedVoucherColors {
  const defaultPrimary = normalizeHexColor(template.primary_color, '#9333EA');
  const defaultSecondary = normalizeHexColor(template.secondary_color, '#EC4899');
  const defaultBackground = normalizeHexColor(template.background_color, '#FFFFFF');
  const defaultBorder = normalizeHexColor(template.border_color, '#D8B4FE');
  const defaultText = normalizeHexColor(template.text_color, '#1E1B2E');

  const rules = parsePriceColorRules(template);
  const enabled = template.use_price_colors !== 0;
  const hasPrice = voucher?.selling_price !== undefined && voucher?.selling_price !== null;
  const targetPrice = hasPrice ? Math.max(0, Math.round(Number(voucher?.selling_price))) : -1;

  const matchedRule = enabled && hasPrice
    ? rules.find((r) => Math.max(0, Math.round(Number(r.price))) === targetPrice) || null
    : null;

  if (matchedRule) {
    const primary = normalizeHexColor(matchedRule.primary_color, defaultPrimary);
    return {
      primary_color: primary,
      secondary_color: normalizeHexColor(matchedRule.secondary_color, primary),
      background_color: normalizeHexColor(matchedRule.background_color, defaultBackground),
      border_color: normalizeHexColor(matchedRule.border_color, primary),
      text_color: normalizeHexColor(matchedRule.text_color, defaultText),
      header_text_color: getContrastTextColor(primary),
      matchedRule,
      isPriceRule: true,
    };
  }

  return {
    primary_color: defaultPrimary,
    secondary_color: defaultSecondary,
    background_color: defaultBackground,
    border_color: defaultBorder,
    text_color: defaultText,
    header_text_color: getContrastTextColor(defaultPrimary),
    matchedRule: null,
    isPriceRule: false,
  };
}

const resolvedLogoDataCache = new Map<string, string>();

export async function resolveImageAsDataUrl(src: string): Promise<string> {
  const clean = String(src || '').trim();
  if (!clean) return '';
  if (clean.startsWith('data:image/png;base64,') || clean.startsWith('data:image/jpeg;base64,')) {
    return clean;
  }
  const cached = resolvedLogoDataCache.get(clean);
  if (cached) return cached;

  try {
    let loadSrc = clean;
    let objectUrlToRevoke: string | null = null;
    if (!clean.startsWith('data:')) {
      const resp = await fetch(clean, { credentials: 'same-origin' });
      if (!resp.ok) return '';
      const blob = await resp.blob();
      objectUrlToRevoke = URL.createObjectURL(blob);
      loadSrc = objectUrlToRevoke;
    }

    const dataUrl = await new Promise<string>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const w = Math.max(1, img.naturalWidth || img.width || 128);
          const h = Math.max(1, img.naturalHeight || img.height || 128);
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(clean.startsWith('data:') ? clean : '');
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(clean.startsWith('data:') ? clean : '');
        }
      };
      img.onerror = () => resolve('');
      img.src = loadSrc;
    });

    if (objectUrlToRevoke) {
      URL.revokeObjectURL(objectUrlToRevoke);
    }
    if (dataUrl) {
      resolvedLogoDataCache.set(clean, dataUrl);
    }
    return dataUrl;
  } catch {
    return '';
  }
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

export function isSingleCodeVoucher(
  v: Partial<Pick<HotspotVoucherItem, 'same_user_pass' | 'no_password' | 'username' | 'password'>>
): boolean {
  if (v.same_user_pass === 1 || v.no_password === 1) return true;
  if (v.username && v.password && v.username === v.password) return true;
  return false;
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
  const isSingle = isSingleCodeVoucher(voucher);
  const resolvedCode = voucher.username || '849201';
  const qrUrl = buildVoucherQrUrl(
    {
      qr_token: voucher.qr_token || 'previewtoken123456',
      username: resolvedCode,
      password: isSingle ? resolvedCode : voucher.password || resolvedCode,
      no_password: voucher.no_password || 0,
    },
    settings
  );

  const logoSrc = resolveTemplateLogoSrc(template);
  const [logoFailed, setLogoFailed] = useState(false);
  useEffect(() => {
    setLogoFailed(false);
  }, [logoSrc]);

  const colors = resolveVoucherColors(voucher, template);
  const wPx = Math.round(template.voucher_width_mm * 3.78 * scale);
  const hPx = Math.round(template.voucher_height_mm * 3.78 * scale);
  const fontSize = Math.max(8, Math.round(template.font_size_px * scale));
  const qrSize = Math.max(36, Math.round(Math.min(wPx, hPx) * 0.44));
  const showQr = template.qr_position !== 'hidden';
  const showLogo = template.logo_position !== 'hidden' && Boolean(logoSrc) && !logoFailed;
  const durationLabel = voucher.validity_text || voucher.limit_uptime || voucher.session_timeout || '';

  return (
    <div
      style={{
        width: `${wPx}px`,
        minHeight: `${hPx}px`,
        backgroundColor: colors.background_color,
        color: colors.text_color,
        border: `${template.border_width ?? 1}px solid ${colors.border_color}`,
        borderRadius: `${template.border_radius ?? 8}px`,
        fontFamily: template.font_family || 'Plus Jakarta Sans, sans-serif',
        fontSize: `${fontSize}px`,
      }}
      className="overflow-hidden flex flex-col justify-between shadow-xs select-none"
    >
      {/* Header strip */}
      <div
        style={{
          background: `linear-gradient(135deg, ${colors.primary_color}, ${colors.secondary_color})`,
          color: colors.header_text_color,
        }}
        className={cn(
          'px-2.5 py-1.5 flex items-center gap-2',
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
              src={logoSrc}
              alt={template.business_name || 'Logo Hotspot'}
              onError={() => setLogoFailed(true)}
              className="h-5 w-5 rounded object-contain bg-white p-0.5 shrink-0"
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
            <div className="font-semibold truncate" style={{ color: colors.primary_color, fontSize: `${fontSize}px` }}>
              {voucher.profile_name || '1Hari-5Mbps'}
              {Boolean(template.show_validity) && durationLabel && (
                <span className="opacity-80 font-normal"> · {durationLabel}</span>
              )}
            </div>
          )}

          {isSingle ? (
            Boolean(template.show_username) && (
              <div
                className="rounded-md px-2 py-1 border text-center"
                style={{
                  borderColor: hexToRgba(colors.primary_color, 0.35),
                  backgroundColor: hexToRgba(colors.primary_color, 0.08),
                }}
              >
                <div
                  className="uppercase tracking-wider font-sans leading-none mb-0.5"
                  style={{ fontSize: `${Math.max(6.5, fontSize - 3)}px`, color: colors.primary_color }}
                >
                  Kode Voucher
                </div>
                <div
                  className="font-mono font-extrabold tracking-widest truncate leading-tight"
                  style={{
                    fontSize: `${Math.max(12, Math.round(fontSize * 1.35))}px`,
                    color: colors.text_color,
                  }}
                >
                  {resolvedCode}
                </div>
              </div>
            )
          ) : (
            <>
              {Boolean(template.show_username) && (
                <div
                  className="rounded px-1.5 py-0.5 font-mono font-bold tracking-wider truncate"
                  style={{ backgroundColor: hexToRgba(colors.primary_color, 0.08) }}
                >
                  <span className="opacity-70 font-sans font-normal mr-1" style={{ fontSize: `${Math.max(7, fontSize - 2)}px` }}>
                    User:
                  </span>
                  {resolvedCode}
                </div>
              )}

              {Boolean(template.show_password) && !voucher.no_password && (
                <div
                  className="rounded px-1.5 py-0.5 font-mono font-bold tracking-wider truncate"
                  style={{ backgroundColor: hexToRgba(colors.primary_color, 0.08) }}
                >
                  <span className="opacity-70 font-sans font-normal mr-1" style={{ fontSize: `${Math.max(7, fontSize - 2)}px` }}>
                    Pass:
                  </span>
                  {voucher.password || '7319'}
                </div>
              )}
            </>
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
          className="px-2 py-1 opacity-80 truncate flex items-center justify-between"
          style={{
            borderTop: `1px solid ${hexToRgba(colors.border_color, 0.65)}`,
            fontSize: `${Math.max(7, fontSize - 2)}px`,
          }}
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

export function resolvePaperOrientation(template?: Partial<HotspotTemplateItem> | null): 'portrait' | 'landscape' {
  return String(template?.paper_orientation || '').toLowerCase() === 'landscape' ? 'landscape' : 'portrait';
}

export function resolvePaperMm(template: HotspotTemplateItem): { width: number; height: number } {
  const base =
    template.paper_size === 'custom'
      ? {
          width: Math.max(40, Number(template.custom_paper_width_mm || 210)),
          height: Math.max(40, Number(template.custom_paper_height_mm || 297)),
        }
      : PAPER_DIMENSIONS_MM[template.paper_size] || PAPER_DIMENSIONS_MM.A4;
  const orientation = resolvePaperOrientation(template);
  const shortSide = Math.min(base.width, base.height);
  const longSide = Math.max(base.width, base.height);
  return orientation === 'landscape'
    ? { width: longSide, height: shortSide }
    : { width: shortSide, height: longSide };
}

export type PrintGridOptions = {
  autoFit?: boolean;
  overrideCols?: number;
  overrideRows?: number;
  fillSheet?: boolean;
};

export function resolvePrintGrid(
  template: HotspotTemplateItem,
  options?: PrintGridOptions
): {
  cols: number;
  rows: number;
  perPage: number;
  cardW: number;
  cardH: number;
  gap: number;
  paper: { width: number; height: number };
  fitCols: number;
  fitRows: number;
} {
  const paper = resolvePaperMm(template);
  const isThermal = template.paper_size === 'thermal_58' || template.paper_size === 'thermal_80';
  const baseGap = Math.max(0, Number(template.gap_mm ?? 3));
  const baseCardW = Math.min(Math.max(20, paper.width - 6), Math.max(20, Number(template.voucher_width_mm || 62)));
  const baseCardH = Math.min(Math.max(15, paper.height - 6), Math.max(15, Number(template.voucher_height_mm || 36)));

  if (isThermal) {
    const usableH = Math.max(baseCardH, paper.height - 8);
    const fitRows = Math.max(1, Math.floor((usableH + baseGap) / (baseCardH + baseGap)));
    return {
      cols: 1,
      rows: Math.max(1, Number(template.rows_count || fitRows)),
      perPage: Math.max(1, Number(template.rows_count || fitRows)),
      cardW: baseCardW,
      cardH: baseCardH,
      gap: baseGap,
      paper,
      fitCols: 1,
      fitRows,
    };
  }

  // Reserve 5mm print margin per side (10mm total) for standard auto-fit bounds
  const usableW = Math.max(baseCardW, paper.width - 10);
  const usableH = Math.max(baseCardH, paper.height - 10);
  const fitCols = Math.max(1, Math.floor((usableW + baseGap) / (baseCardW + baseGap)));
  const fitRows = Math.max(1, Math.floor((usableH + baseGap) / (baseCardH + baseGap)));

  const savedCols = Math.max(1, Number(template.columns_count || 3));
  const savedRows = Math.max(1, Number(template.rows_count || 7));

  if (options?.fillSheet) {
    const isMikhmon5x5 = options.overrideCols === 5 && options.overrideRows === 5;
    const gap = isMikhmon5x5 ? 2.5 : Math.max(1.5, Math.min(4, baseGap || 2.5));
    // Leave safe margins for browser print headers/footers (8.5mm L/R, 12.5mm T/B -> A4L 280x185mm)
    const targetW = Math.max(80, paper.width - 17);
    const targetH = Math.max(60, paper.height - 25);
    const cols = Math.max(1, options.overrideCols || savedCols);
    const cardW = Math.max(20, Math.floor(((targetW - (cols - 1) * gap) / cols) * 10) / 10);
    let rows: number;
    let cardH: number;
    if (options.overrideRows && options.overrideRows > 0) {
      rows = Math.max(1, options.overrideRows);
      cardH = Math.max(15, Math.floor(((targetH - (rows - 1) * gap) / rows) * 10) / 10);
    } else {
      rows = Math.max(1, Math.floor((targetH + gap) / (baseCardH + gap)));
      cardH = Math.min(baseCardH, Math.max(15, Math.floor(((targetH - (rows - 1) * gap) / rows) * 10) / 10));
    }
    return {
      cols,
      rows,
      perPage: Math.max(1, cols * rows),
      cardW,
      cardH,
      gap,
      paper,
      fitCols: Math.max(fitCols, cols),
      fitRows: Math.max(fitRows, rows),
    };
  }

  let cols: number;
  let rows: number;
  let cardW = baseCardW;
  let cardH = baseCardH;
  const gap = baseGap;

  if (options?.overrideCols && options.overrideCols > 0) {
    cols = Math.max(1, options.overrideCols);
    const targetW = Math.max(80, paper.width - 17);
    const targetH = Math.max(60, paper.height - 25);
    if (cols > fitCols) {
      const scaledGap = Math.max(1.5, Math.min(3, gap || 2.5));
      cardW = Math.max(20, Math.floor(((targetW - (cols - 1) * scaledGap) / cols) * 10) / 10);
      rows = options.overrideRows && options.overrideRows > 0
        ? Math.max(1, options.overrideRows)
        : Math.max(1, Math.floor((targetH + scaledGap) / (baseCardH + scaledGap)));
      cardH = Math.min(baseCardH, Math.max(15, Math.floor(((targetH - (rows - 1) * scaledGap) / rows) * 10) / 10));
    } else {
      rows = options.overrideRows && options.overrideRows > 0 ? Math.max(1, options.overrideRows) : fitRows;
    }
  } else if (options?.autoFit) {
    cols = fitCols;
    rows = fitRows;
  } else {
    cols = Math.min(savedCols, fitCols);
    rows = Math.min(savedRows, fitRows);
  }

  return {
    cols,
    rows,
    perPage: Math.max(1, cols * rows),
    cardW,
    cardH,
    gap,
    paper,
    fitCols: Math.max(fitCols, cols),
    fitRows: Math.max(fitRows, rows),
  };
}

export async function printVouchersViaIframe(
  vouchers: HotspotVoucherItem[],
  template: HotspotTemplateItem,
  settings?: Partial<HotspotSettingsItem> | null,
  gridOptions?: PrintGridOptions
): Promise<void> {
  if (vouchers.length === 0) return;

  const rawLogoSrc = resolveTemplateLogoSrc(template);
  const [qrImages, resolvedLogoDataUrl] = await Promise.all([
    Promise.all(
      vouchers.map((v) =>
        QRCode.toDataURL(buildVoucherQrUrl(v, settings), {
          width: 180,
          margin: 1,
          errorCorrectionLevel: 'M',
        }).catch(() => '')
      )
    ),
    template.logo_position !== 'hidden' && rawLogoSrc ? resolveImageAsDataUrl(rawLogoSrc) : Promise.resolve(''),
  ]);

  const logoSrcForHtml =
    resolvedLogoDataUrl ||
    (rawLogoSrc.startsWith('data:image/')
      ? rawLogoSrc
      : rawLogoSrc.startsWith('/') && typeof window !== 'undefined'
        ? `${window.location.origin}${rawLogoSrc}`
        : '');

  const orientation = resolvePaperOrientation(template);
  const grid = resolvePrintGrid(template, gridOptions);
  const paper = grid.paper;
  const pageSizeCss =
    template.paper_size === 'A4' || template.paper_size === 'A5'
      ? `${template.paper_size} ${orientation}`
      : `${paper.width}mm ${paper.height}mm`;
  const perPage = grid.perPage;
  const isCompact = grid.cols >= 5 || grid.cardH <= 37 || grid.cardW <= 56;
  const baseFontPx = isCompact
    ? Math.min(Number(template.font_size_px || 10), 8.5)
    : Number(template.font_size_px || 10);
  const qrSizeMm = isCompact ? Math.min(13.5, Math.max(10, grid.cardH - 21)) : 16;
  const logoPx = isCompact ? 13 : 16;

  const pages: Array<Array<{ v: HotspotVoucherItem; qr: string }>> = [];
  for (let i = 0; i < vouchers.length; i += perPage) {
    pages.push(vouchers.slice(i, i + perPage).map((v, idx) => ({ v, qr: qrImages[i + idx] || '' })));
  }

  const cardHtml = ({ v, qr }: { v: HotspotVoucherItem; qr: string }) => {
    const showQr = template.qr_position !== 'hidden' && qr;
    const showLogo = template.logo_position !== 'hidden' && Boolean(logoSrcForHtml);
    const isSingle = isSingleCodeVoucher(v);
    const durationLabel = v.validity_text || v.limit_uptime || v.session_timeout || '';
    const colors = resolveVoucherColors(v, template);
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

    const credentialBlock = isSingle
      ? template.show_username
        ? `<div class="v-code-box" style="border-color:${escapeHtmlSafe(hexToRgba(colors.primary_color, 0.35))};background:${escapeHtmlSafe(hexToRgba(colors.primary_color, 0.08))};">
             <div class="v-code-lbl" style="color:${escapeHtmlSafe(colors.primary_color)};">KODE VOUCHER</div>
             <div class="v-code-val" style="color:${escapeHtmlSafe(colors.text_color)};">${escapeHtmlSafe(v.username)}</div>
           </div>`
        : ''
      : `${template.show_username ? `<div class="v-cred" style="background:${escapeHtmlSafe(hexToRgba(colors.primary_color, 0.08))};"><span>User:</span> <strong>${escapeHtmlSafe(v.username)}</strong></div>` : ''}
         ${template.show_password && !v.no_password ? `<div class="v-cred" style="background:${escapeHtmlSafe(hexToRgba(colors.primary_color, 0.08))};"><span>Pass:</span> <strong>${escapeHtmlSafe(v.password)}</strong></div>` : ''}`;

    return `
      <div class="v-card" style="
        width:${grid.cardW}mm;
        height:${grid.cardH}mm;
        background:${escapeHtmlSafe(colors.background_color)};
        color:${escapeHtmlSafe(colors.text_color)};
        border:${Number(template.border_width ?? 1)}px solid ${escapeHtmlSafe(colors.border_color)};
        border-radius:${Math.min(isCompact ? 5 : 12, Number(template.border_radius ?? 8))}px;
        font-family:${escapeHtmlSafe(template.font_family || 'sans-serif')}, sans-serif;
        font-size:${baseFontPx}px;
      ">
        <div class="v-head" style="background:linear-gradient(135deg,${escapeHtmlSafe(colors.primary_color)},${escapeHtmlSafe(colors.secondary_color)});color:${escapeHtmlSafe(colors.header_text_color)};${headerAlign}">
          <div style="display:flex;align-items:center;gap:${isCompact ? 3 : 4}px;min-width:0;">
            ${showLogo ? `<img src="${escapeHtmlSafe(logoSrcForHtml)}" style="width:${logoPx}px;height:${logoPx}px;border-radius:3px;object-fit:contain;background:#fff;padding:1px;flex-shrink:0;" />` : ''}
            <div style="min-width:0;">
              <div style="font-weight:700;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlSafe(template.business_name)}</div>
              <div style="font-size:${isCompact ? '0.72em' : '0.8em'};line-height:1.1;opacity:0.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlSafe(template.voucher_title)}</div>
            </div>
          </div>
          ${template.show_price ? `<div style="font-weight:700;white-space:nowrap;flex-shrink:0;">${escapeHtmlSafe(formatRp(v.selling_price))}</div>` : ''}
        </div>
        <div class="v-body" style="display:flex;align-items:center;gap:${isCompact ? 4 : 6}px;padding:${isCompact ? '3px 5px' : '6px'};flex:1;min-height:0;overflow:hidden;${bodyFlex}">
          <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:${isCompact ? 2 : 3}px;">
            ${template.show_profile ? `<div style="font-weight:600;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${escapeHtmlSafe(colors.primary_color)};">${escapeHtmlSafe(v.profile_name)}${template.show_validity && durationLabel ? ` · ${escapeHtmlSafe(durationLabel)}` : ''}</div>` : ''}
            ${credentialBlock}
            ${template.show_instructions ? `<div class="v-inst" style="opacity:0.75;">${escapeHtmlSafe(template.instructions_text)}</div>` : ''}
          </div>
          ${showQr ? `<img src="${qr}" style="width:${qrSizeMm}mm;height:${qrSizeMm}mm;background:#fff;padding:1px;border-radius:3px;flex-shrink:0;" />` : ''}
        </div>
        ${template.show_contact ? `<div class="v-foot" style="border-top:1px solid ${escapeHtmlSafe(hexToRgba(colors.border_color, 0.65))};">${escapeHtmlSafe(template.contact_text)} · ${escapeHtmlSafe(settings?.hotspot_dns_name || 'hotspot.local')}</div>` : ''}
      </div>
    `;
  };

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Cetak Voucher Hotspot</title>
  <style>
    @page { size: ${pageSizeCss}; margin: 4mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 0; background: #fff; }
    .page {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(${grid.cols}, ${grid.cardW}mm);
      gap: ${grid.gap}mm;
      justify-content: center;
      align-content: start;
      page-break-after: always;
    }
    .page:last-child { page-break-after: auto; }
    .v-card { display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; break-inside: avoid; page-break-inside: avoid; }
    .v-head { color: #fff; padding: ${isCompact ? '2px 5px' : '4px 7px'}; font-size: ${isCompact ? '0.9em' : '1em'}; display: flex; align-items: center; gap: ${isCompact ? '4px' : '6px'}; flex-shrink: 0; }
    .v-code-box { border: 1px solid rgba(147,51,234,0.3); border-radius: ${isCompact ? '4px' : '5px'}; padding: ${isCompact ? '2px 4px' : '3px 6px'}; text-align: center; }
    .v-code-lbl { font-size: ${isCompact ? '0.58em' : '0.65em'}; letter-spacing: 0.06em; opacity: 0.85; text-transform: uppercase; line-height: 1; margin-bottom: ${isCompact ? '1px' : '2px'}; }
    .v-code-val { font-family: monospace; font-size: ${isCompact ? '1.22em' : '1.42em'}; font-weight: 800; letter-spacing: ${isCompact ? '0.05em' : '0.1em'}; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .v-cred { background: rgba(0,0,0,0.05); border-radius: 3px; padding: ${isCompact ? '1px 4px' : '2px 5px'}; font-family: monospace; font-size: ${isCompact ? '0.95em' : '1.05em'}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .v-cred span { font-family: sans-serif; font-size: 0.78em; opacity: 0.72; }
    .v-inst { font-size: ${isCompact ? '0.66em' : '0.78em'}; line-height: ${isCompact ? '1.15' : '1.25'}; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .v-foot { padding: ${isCompact ? '1.5px 5px' : '3px 6px'}; font-size: ${isCompact ? '0.68em' : '0.78em'}; line-height: 1.15; opacity: 0.8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; }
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
  fileName = 'voucher-hotspot.pdf',
  gridOptions?: PrintGridOptions
): Promise<void> {
  if (vouchers.length === 0) return;
  const orientation = resolvePaperOrientation(template);
  const grid = resolvePrintGrid(template, gridOptions);
  const paper = grid.paper;
  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: [paper.width, paper.height],
  });

  const { cols, rows, perPage, gap, cardW, cardH } = grid;
  const isCompact = cols >= 5 || cardH <= 37 || cardW <= 56;
  const marginX = Math.max(3, (paper.width - (cols * cardW + (cols - 1) * gap)) / 2);
  const marginY = Math.max(4, (paper.height - (rows * cardH + (rows - 1) * gap)) / 2);

  const rawLogoSrc = resolveTemplateLogoSrc(template);
  const [qrImages, logoDataUrl] = await Promise.all([
    Promise.all(
      vouchers.map((v) =>
        template.qr_position === 'hidden'
          ? Promise.resolve('')
          : QRCode.toDataURL(buildVoucherQrUrl(v, settings), { width: 160, margin: 1 }).catch(() => '')
      )
    ),
    template.logo_position !== 'hidden' && rawLogoSrc ? resolveImageAsDataUrl(rawLogoSrc) : Promise.resolve(''),
  ]);

  const hasLogo = template.logo_position !== 'hidden' && Boolean(logoDataUrl);
  const headerH = isCompact ? 6.2 : 7.5;

  for (let i = 0; i < vouchers.length; i++) {
    const idxInPage = i % perPage;
    if (i > 0 && idxInPage === 0) {
      doc.addPage([paper.width, paper.height], orientation);
    }
    const col = idxInPage % cols;
    const row = Math.floor(idxInPage / cols);
    const x = marginX + col * (cardW + gap);
    const y = marginY + row * (cardH + gap);

    if (y + cardH > paper.height - 2) continue;

    const v = vouchers[i];
    const isSingle = isSingleCodeVoucher(v);
    const durationLabel = v.validity_text || v.limit_uptime || v.session_timeout || '';
    const colors = resolveVoucherColors(v, template);
    const codeBoxBg = mixHexColors(colors.primary_color, colors.background_color, 0.12);
    const codeBoxBorder = mixHexColors(colors.primary_color, colors.background_color, 0.45);
    const mutedText = mixHexColors(colors.text_color, colors.background_color, 0.65);

    // Card background & border
    doc.setFillColor(colors.background_color);
    doc.setDrawColor(colors.border_color);
    doc.roundedRect(
      x,
      y,
      cardW,
      cardH,
      Math.min(isCompact ? 2 : 3, (template.border_radius || 6) / 3),
      Math.min(isCompact ? 2 : 3, (template.border_radius || 6) / 3),
      'FD'
    );

    // Header band
    doc.setFillColor(colors.primary_color);
    doc.rect(x, y, cardW, headerH, 'F');
    let textStartX = x + 1.8;
    if (hasLogo) {
      try {
        const logoMm = isCompact ? 4.4 : 5.2;
        doc.addImage(logoDataUrl, 'PNG', x + 1.4, y + (headerH - logoMm) / 2, logoMm, logoMm);
        textStartX = x + logoMm + 2.4;
      } catch {
        // ignore invalid image format
      }
    }
    doc.setTextColor(colors.header_text_color);
    doc.setFontSize(isCompact ? 6.8 : 7.5);
    doc.text((template.business_name || 'Hotspot').slice(0, isCompact ? 18 : 20), textStartX, y + headerH * 0.65);
    if (template.show_price) {
      doc.text(formatRp(v.selling_price), x + cardW - 1.8, y + headerH * 0.65, { align: 'right' });
    }

    const qr = qrImages[i];
    const hasQr = Boolean(qr && template.qr_position !== 'hidden');
    const qrMm = hasQr ? Math.min(isCompact ? 13 : 14, Math.max(9, cardH - headerH - 5.5)) : 0;
    const bodyWidth = hasQr ? cardW - qrMm - 4.5 : cardW - 3.6;

    // Body text
    let ty = y + headerH + (isCompact ? 3.2 : 3.7);
    if (template.show_profile) {
      doc.setTextColor(colors.primary_color);
      doc.setFontSize(isCompact ? 6 : 6.8);
      doc.text(`${v.profile_name}${template.show_validity && durationLabel ? ` · ${durationLabel}` : ''}`.slice(0, isCompact ? 22 : 26), x + 1.8, ty);
      ty += isCompact ? 3.2 : 3.8;
    }

    doc.setTextColor(colors.text_color);
    if (isSingle) {
      if (template.show_username) {
        const boxH = isCompact ? 6.6 : 7.2;
        doc.setFillColor(codeBoxBg);
        doc.setDrawColor(codeBoxBorder);
        doc.roundedRect(x + 1.8, ty - 2, bodyWidth, boxH, 0.9, 0.9, 'FD');
        doc.setFontSize(isCompact ? 4.8 : 5.5);
        doc.setTextColor(colors.primary_color);
        doc.text('KODE VOUCHER', x + 1.8 + bodyWidth / 2, ty + 0.1, { align: 'center' });
        doc.setFontSize(isCompact ? 9 : 10.5);
        doc.setTextColor(colors.text_color);
        doc.text(String(v.username || '').slice(0, 18), x + 1.8 + bodyWidth / 2, ty + (isCompact ? 3.5 : 3.8), { align: 'center' });
        ty += boxH - 0.2;
      }
    } else {
      if (template.show_username) {
        doc.setFontSize(isCompact ? 7 : 8);
        doc.text(`User: ${v.username}`.slice(0, 22), x + 1.8, ty);
        ty += isCompact ? 3.4 : 4;
      }
      if (template.show_password && !v.no_password) {
        doc.setFontSize(isCompact ? 7 : 8);
        doc.text(`Pass: ${v.password}`.slice(0, 22), x + 1.8, ty);
        ty += isCompact ? 3.4 : 4;
      }
    }

    if (template.show_instructions && template.instructions_text && ty < y + cardH - 4.5) {
      doc.setFontSize(isCompact ? 4.8 : 5.5);
      doc.setTextColor(mutedText);
      doc.text(template.instructions_text.slice(0, isCompact ? 32 : 38), x + 1.8, ty + 1.3);
    }

    if (template.show_contact && cardH >= 28) {
      doc.setFontSize(isCompact ? 5 : 5.8);
      doc.setTextColor(mutedText);
      doc.text((template.contact_text || '').slice(0, isCompact ? 30 : 34), x + 1.8, y + cardH - 1.6);
    }

    if (hasQr) {
      const qrTop = y + headerH + Math.max(1.5, (cardH - headerH - qrMm - (template.show_contact ? 3 : 0)) / 2);
      doc.addImage(qr, 'PNG', x + cardW - qrMm - 1.8, qrTop, qrMm, qrMm);
    }
  }

  doc.save(fileName);
}

type PrintLayoutMode = 'mikhmon_25' | 'auto' | 'template';

function isSheetPaperSize(paperSize?: string): boolean {
  return paperSize !== 'thermal_58' && paperSize !== 'thermal_80';
}

function canUseMikhmon25Default(paperSize: string | undefined, orientation: 'portrait' | 'landscape'): boolean {
  return orientation === 'landscape' && (paperSize === 'A4' || paperSize === 'F4' || paperSize === 'custom');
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
  const [paperOrientation, setPaperOrientation] = useState<'portrait' | 'landscape'>('landscape');
  const [layoutMode, setLayoutMode] = useState<PrintLayoutMode>('mikhmon_25');
  const [overrideCols, setOverrideCols] = useState<number>(0);

  useEffect(() => {
    if (activeTemplate) {
      const nextOrientation = resolvePaperOrientation(activeTemplate);
      setPaperOrientation(nextOrientation);
      setLayoutMode(canUseMikhmon25Default(activeTemplate.paper_size, nextOrientation) ? 'mikhmon_25' : 'template');
      setOverrideCols(0);
    }
  }, [activeTemplate?.id, activeTemplate?.paper_size, activeTemplate?.paper_orientation]);

  const isSheet = isSheetPaperSize(activeTemplate?.paper_size);
  const supportsMikhmon25 = canUseMikhmon25Default(activeTemplate?.paper_size, paperOrientation);

  const gridOptions: PrintGridOptions =
    overrideCols > 0
      ? {
          overrideCols,
          overrideRows: overrideCols === 5 && supportsMikhmon25 ? 5 : undefined,
          fillSheet: isSheet,
        }
      : layoutMode === 'mikhmon_25' && supportsMikhmon25
        ? { overrideCols: 5, overrideRows: 5, fillSheet: true }
        : layoutMode === 'auto'
          ? { autoFit: true }
          : { autoFit: false };

  const effectiveTemplate: HotspotTemplateItem | undefined = activeTemplate
    ? { ...activeTemplate, paper_orientation: paperOrientation }
    : undefined;
  const activeGrid = effectiveTemplate ? resolvePrintGrid(effectiveTemplate, gridOptions) : null;
  const effectiveTemplateWithGrid: HotspotTemplateItem | undefined =
    effectiveTemplate && activeGrid
      ? {
          ...effectiveTemplate,
          columns_count: activeGrid.cols,
          rows_count: activeGrid.rows,
          vouchers_per_page: activeGrid.perPage,
          voucher_width_mm: activeGrid.cardW,
          voucher_height_mm: activeGrid.cardH,
          gap_mm: activeGrid.gap,
        }
      : effectiveTemplate;
  const [exporting, setExporting] = useState(false);

  const handleOrientationSwitch = (nextOrientation: 'portrait' | 'landscape') => {
    setPaperOrientation(nextOrientation);
    setOverrideCols(0);
    if (canUseMikhmon25Default(activeTemplate?.paper_size, nextOrientation)) {
      setLayoutMode('mikhmon_25');
    } else if (activeTemplate && nextOrientation !== resolvePaperOrientation(activeTemplate)) {
      setLayoutMode('auto');
    } else {
      setLayoutMode('template');
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={title} size="xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E9E2F0] dark:border-[#2B223D]">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="text-xs font-medium text-[#766B83] dark:text-[#B5A8C9] whitespace-nowrap">Template:</span>
            <Select
              value={activeTemplate?.id || ''}
              onChange={(e) => setSelectedTplId(Number(e.target.value))}
              className="w-44 text-xs py-1.5"
            >
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.paper_size})
                </option>
              ))}
            </Select>
            <div
              className="inline-flex items-center rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-[#F7F5FA] dark:bg-[#120D1D] p-0.5"
              role="group"
              aria-label="Posisi Kertas"
            >
              <button
                type="button"
                onClick={() => handleOrientationSwitch('portrait')}
                className={cn(
                  'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer',
                  paperOrientation === 'portrait'
                    ? 'bg-[#9333EA] text-white shadow-xs'
                    : 'text-[#766B83] dark:text-[#B5A8C9] hover:text-[#241B32] dark:hover:text-white'
                )}
                title="Portrait (Tegak)"
              >
                <RectangleVertical className="h-3.5 w-3.5 shrink-0" />
                <span>Portrait</span>
              </button>
              <button
                type="button"
                onClick={() => handleOrientationSwitch('landscape')}
                className={cn(
                  'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer',
                  paperOrientation === 'landscape'
                    ? 'bg-[#9333EA] text-white shadow-xs'
                    : 'text-[#766B83] dark:text-[#B5A8C9] hover:text-[#241B32] dark:hover:text-white'
                )}
                title="Landscape (Mendatar)"
              >
                <RectangleHorizontal className="h-3.5 w-3.5 shrink-0" />
                <span>Landscape</span>
              </button>
            </div>
            {isSheet && (
              <Select
                value={overrideCols > 0 ? 'custom_cols' : layoutMode}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'custom_cols') return;
                  setOverrideCols(0);
                  setLayoutMode(val as PrintLayoutMode);
                }}
                className="w-44 text-xs py-1.5"
                title="Mode Tata Letak Cetak"
              >
                {supportsMikhmon25 && <option value="mikhmon_25">Full 5×5 Mikhmon (25/hal)</option>}
                <option value="auto">Otomatis Pas Kertas</option>
                <option value="template">Sesuai Template</option>
                {overrideCols > 0 && <option value="custom_cols">Kustom ({overrideCols} kolom)</option>}
              </Select>
            )}
            {activeGrid && isSheet && (
              <Select
                value={overrideCols}
                onChange={(e) => setOverrideCols(Number(e.target.value))}
                className="w-32 text-xs py-1.5"
                title="Jumlah kolom per baris"
              >
                <option value={0}>Kolom: {activeGrid.cols} (Auto)</option>
                {[2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n} kolom{n === 5 && supportsMikhmon25 ? ' (25/hal)' : ''}
                  </option>
                ))}
              </Select>
            )}
            <span className="text-xs text-[#766B83] font-mono tabular-nums">
              {vouchers.length} voucher
              {activeGrid ? ` · ${activeGrid.cols}×${activeGrid.rows} (${activeGrid.perPage}/hal · ${activeGrid.cardW}×${activeGrid.cardH}mm)` : ''}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!effectiveTemplateWithGrid || exporting}
              onClick={async () => {
                if (!effectiveTemplateWithGrid) return;
                setExporting(true);
                try {
                  await exportVouchersToPdf(
                    vouchers,
                    effectiveTemplateWithGrid,
                    settingsData?.settings,
                    'voucher-hotspot.pdf',
                    gridOptions
                  );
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
              disabled={!effectiveTemplateWithGrid}
              onClick={() =>
                effectiveTemplateWithGrid &&
                void printVouchersViaIframe(vouchers, effectiveTemplateWithGrid, settingsData?.settings, gridOptions)
              }
            >
              <Printer className="h-3.5 w-3.5" />
              Cetak Sekarang
            </Button>
          </div>
        </div>

        {effectiveTemplateWithGrid && activeGrid && (
          <div className="max-h-[60vh] overflow-auto rounded-xl bg-[#F7F5FA] dark:bg-[#120D1D] p-4 border border-[#E9E2F0] dark:border-[#2B223D]">
            <div
              className="grid gap-2 justify-center mx-auto w-fit"
              style={{
                gridTemplateColumns: `repeat(${activeGrid.cols}, max-content)`,
              }}
            >
              {vouchers.slice(0, 60).map((v) => (
                <VoucherCardPreview
                  key={v.id}
                  voucher={v}
                  template={effectiveTemplateWithGrid}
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
