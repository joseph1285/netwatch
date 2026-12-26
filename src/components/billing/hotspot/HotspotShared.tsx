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
  code_font_size_px?: number;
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
      width: Math.max(180, size * 3),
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
  return (
    <img
      src={src}
      alt="QR Voucher"
      width={size}
      height={size}
      style={{ imageRendering: 'pixelated' }}
      className={cn('block rounded-sm bg-white p-[1px]', className)}
    />
  );
}

export function isMikhmonMksPreset(template?: Partial<HotspotTemplateItem> | null): boolean {
  return String(template?.preset_key || '').trim().toLowerCase() === 'mikhmon_mks';
}

export function resolveVoucherCodeFontPx(
  template: Partial<HotspotTemplateItem> | null | undefined,
  codeLen: number,
  options: { isMks?: boolean; isCompact?: boolean; isDual?: boolean } = {}
): number {
  const customRaw = Math.round(Number(template?.code_font_size_px || 0));
  if (Number.isFinite(customRaw) && customRaw > 0) {
    const clamped = Math.max(8, Math.min(28, customRaw));
    if (options.isDual) {
      return Math.max(7.5, Math.round(clamped * 0.8 * 10) / 10);
    }
    return clamped;
  }
  if (options.isMks) {
    if (options.isDual) return 9.5;
    return codeLen > 12 ? 10.5 : codeLen > 9 ? 12 : 14;
  }
  const rawFont = Number(template?.font_size_px || 10);
  if (options.isDual) {
    return options.isCompact ? 10.5 : Math.max(10, rawFont * 1.05);
  }
  if (options.isCompact) {
    return codeLen > 12 ? 10.5 : codeLen > 9 ? 12 : 14;
  }
  return codeLen > 12 ? 12 : Math.max(13, Math.round(rawFont * 1.4));
}

export function splitRpParts(price: number): { currency: string; amount: string } {
  const n = Math.max(0, Math.round(Number(price || 0)));
  return {
    currency: 'Rp',
    amount: n.toLocaleString('id-ID'),
  };
}

export function formatMikhmonValidity(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d+d$/i.test(s)) return `MASA AKTIF : ${s.slice(0, -1)} HARI`;
  if (/^\d+h$/i.test(s)) return `MASA AKTIF : ${s.slice(0, -1)} Jam`;
  if (/^\d+w$/i.test(s)) return `MASA AKTIF : ${Number(s.slice(0, -1)) * 7} HARI`;
  if (/^\d+m$/i.test(s)) return `MASA AKTIF : ${s.slice(0, -1)} Menit`;
  return `MASA AKTIF : ${s}`;
}

export function formatMikhmonDuration(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const wdMatch = s.match(/^(\d+)w(\d+)d$/i);
  if (wdMatch) return `Durasi: ${Number(wdMatch[1]) * 7 + Number(wdMatch[2])} HARI`;
  if (/^\d+d$/i.test(s)) return `Durasi: ${s.slice(0, -1)} HARI`;
  if (/^\d+h$/i.test(s)) return `Durasi: ${s.slice(0, -1)} Jam`;
  if (/^\d+w$/i.test(s)) return `Durasi: ${Number(s.slice(0, -1)) * 7} HARI`;
  return `Durasi: ${s}`;
}

export function formatMikhmonDataLimit(bytes?: number | null): string {
  const b = Number(bytes || 0);
  if (!Number.isFinite(b) || b <= 0) return '';
  if (b >= 1024 * 1024 * 1024) {
    const gb = b / (1024 * 1024 * 1024);
    return `Kuota: ${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  }
  const mb = b / (1024 * 1024);
  return `Kuota: ${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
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
  const isMks = isMikhmonMksPreset(template);

  if (isMks) {
    const wPx = Math.round(template.voucher_width_mm * 3.78 * scale);
    const hPx = Math.round(template.voucher_height_mm * 3.78 * scale);
    const showQr = template.qr_position !== 'hidden';
    const showLogo = template.logo_position !== 'hidden' && Boolean(logoSrc) && !logoFailed;
    const priceParts = splitRpParts(voucher.selling_price ?? 3000);
    const validityLabel = formatMikhmonValidity(voucher.validity_text || voucher.session_timeout);
    const durationLabel = formatMikhmonDuration(voucher.limit_uptime);
    const dataLabel = formatMikhmonDataLimit(voucher.limit_bytes_total);
    const dnsHost = settings?.hotspot_dns_name || 'hotspot.local';
    const qrSize = Math.max(40, Math.round(hPx * 0.44));
    const accent = colors.primary_color || '#BA68C8';
    const codeLen = resolvedCode.length;
    const rawCodeFontPx = resolveVoucherCodeFontPx(template, codeLen, { isMks: true });
    const rawDualFontPx = resolveVoucherCodeFontPx(template, codeLen, { isMks: true, isDual: true });
    const codeFontPx = Math.max(8, Math.round(rawCodeFontPx * scale * 10) / 10);
    const dualFontPx = Math.max(7.5, Math.round(rawDualFontPx * scale * 10) / 10);

    return (
      <div
        style={{
          width: `${wPx}px`,
          height: `${hPx}px`,
          background: `linear-gradient(122deg, ${colors.background_color || '#FFFFFF'} 0%, ${colors.background_color || '#FFFFFF'} 35%, ${template.secondary_color || '#DCDCDC'} 35.4%, ${template.secondary_color || '#DCDCDC'} 100%)`,
          border: `${Math.max(1, template.border_width ?? 1)}px solid ${colors.border_color || '#000000'}`,
          borderRadius: `${template.border_radius ?? 0}px`,
          fontFamily: `${template.font_family || 'Tahoma'}, Tahoma, sans-serif`,
          color: '#000000',
        }}
        className="overflow-hidden flex flex-col justify-between select-none box-border"
      >
        {/* Top Row: Logo + Big Price */}
        <div
          className="flex items-start justify-between shrink-0"
          style={{ padding: `${Math.max(2, Math.round(4 * scale))}px ${Math.max(3, Math.round(5 * scale))}px 0` }}
        >
          <div className="min-w-0 flex items-center" style={{ height: `${Math.max(14, Math.round(20 * scale))}px` }}>
            {showLogo ? (
              <img
                src={logoSrc}
                alt={template.business_name || 'Logo'}
                onError={() => setLogoFailed(true)}
                style={{
                  maxHeight: `${Math.max(13, Math.round(18 * scale))}px`,
                  maxWidth: `${Math.max(48, Math.round(74 * scale))}px`,
                }}
                className="object-contain"
              />
            ) : (
              <span
                className="font-bold truncate leading-none"
                style={{ fontSize: `${Math.max(7.5, Math.round(10 * scale))}px`, color: '#111111' }}
              >
                {template.business_name || 'Hotspot'}
              </span>
            )}
          </div>
          {Boolean(template.show_price) && (
            <div
              className="font-bold leading-none whitespace-nowrap shrink-0 flex items-start"
              style={{ color: accent }}
            >
              <span style={{ fontSize: `${Math.max(6.5, Math.round(9 * scale))}px`, marginRight: '1px', marginTop: '1px' }}>
                {priceParts.currency}
              </span>
              <span style={{ fontSize: `${Math.max(11, Math.round(18.5 * scale))}px`, letterSpacing: '-0.02em' }}>
                {priceParts.amount}
              </span>
            </div>
          )}
        </div>

        {/* Middle Row: Left Code + Instructions | Right Validity + QR */}
        <div
          className="flex-1 min-h-0 flex items-stretch justify-between"
          style={{
            padding: `${Math.max(1, Math.round(2 * scale))}px ${Math.max(3, Math.round(5 * scale))}px ${Math.max(1, Math.round(2 * scale))}px`,
            gap: `${Math.max(3, Math.round(5 * scale))}px`,
          }}
        >
          <div className="flex-1 min-w-0 flex flex-col justify-between text-center">
            <div className="min-w-0">
              {isSingle ? (
                <>
                  <div
                    className="font-bold uppercase leading-tight"
                    style={{
                      fontSize: `${Math.max(6.5, Math.round(9.5 * scale))}px`,
                      color: '#333333',
                      borderBottom: `1px solid ${accent}`,
                      paddingBottom: '1px',
                    }}
                  >
                    {template.voucher_title || 'VOUCHER'}
                  </div>
                  {Boolean(template.show_username) && (
                    <div
                      className="font-bold leading-tight whitespace-nowrap overflow-hidden text-ellipsis"
                      style={{
                        fontSize: `${codeFontPx}px`,
                        letterSpacing: rawCodeFontPx >= 16 ? '-0.02em' : undefined,
                        color: '#000000',
                        borderBottom: `1px solid ${accent}`,
                        padding: '1px 0',
                        fontFamily: "'Courier New', Courier, monospace",
                      }}
                    >
                      {resolvedCode}
                    </div>
                  )}
                </>
              ) : (
                <div style={{ borderBottom: `1px solid ${accent}`, paddingBottom: '2px' }}>
                  {Boolean(template.show_username) && (
                    <div
                      className="font-bold truncate leading-tight text-left"
                      style={{ fontSize: `${dualFontPx}px`, color: '#000000', fontFamily: "'Courier New', Courier, monospace" }}
                    >
                      <span className="font-normal opacity-75 font-sans">User: </span>
                      {resolvedCode}
                    </div>
                  )}
                  {Boolean(template.show_password) && !voucher.no_password && (
                    <div
                      className="font-bold truncate leading-tight text-left"
                      style={{ fontSize: `${dualFontPx}px`, color: '#000000', fontFamily: "'Courier New', Courier, monospace" }}
                    >
                      <span className="font-normal opacity-75 font-sans">Pass: </span>
                      {voucher.password || '7319'}
                    </div>
                  )}
                </div>
              )}
            </div>
            {Boolean(template.show_instructions) && (
              <div
                className="font-bold leading-[1.15] text-center line-clamp-3"
                style={{ fontSize: `${Math.max(5.5, Math.round(6.8 * scale))}px`, color: '#111111' }}
              >
                {template.instructions_text || 'Hubungkan ke WiFi'}
                <br />
                ketik: {dnsHost}
              </div>
            )}
          </div>

          <div className="shrink-0 flex flex-col items-end justify-between">
            {Boolean(template.show_validity) && (
              <div
                className="text-right font-bold leading-[1.15]"
                style={{ fontSize: `${Math.max(5, Math.round(6.6 * scale))}px`, color: '#000000' }}
              >
                {validityLabel && <div>{validityLabel}</div>}
                {durationLabel && <div>{durationLabel}</div>}
                {dataLabel && <div>{dataLabel}</div>}
              </div>
            )}
            {showQr && <VoucherQrCanvas text={qrUrl} size={qrSize} className="rounded-none p-0.5" />}
          </div>
        </div>

        {/* Bottom Solid Accent CS Bar */}
        {Boolean(template.show_contact) && (
          <div
            className="font-bold text-white truncate shrink-0"
            style={{
              backgroundColor: accent,
              fontSize: `${Math.max(6.5, Math.round(8.5 * scale))}px`,
              lineHeight: 1.25,
              padding: `${Math.max(1.5, Math.round(2.5 * scale))}px ${Math.max(3, Math.round(5 * scale))}px`,
            }}
          >
            {template.contact_text || 'CS: 0822 4072 4572'}
          </div>
        )}
      </div>
    );
  }
  const isCompact = template.voucher_width_mm <= 58 || template.voucher_height_mm <= 37;
  const wPx = Math.round(template.voucher_width_mm * 3.78 * scale);
  const hPx = Math.round(template.voucher_height_mm * 3.78 * scale);
  const rawFont = Number(template.font_size_px || 10);
  const fontSize = Math.max(7.5, Math.round((isCompact ? Math.min(rawFont, 9.5) : rawFont) * scale * 10) / 10);
  const headerBrandPx = Math.max(7.5, Math.round((isCompact ? 9.5 : Math.max(8, rawFont)) * scale * 10) / 10);
  const headerSubPx = Math.max(5.5, Math.round((isCompact ? 7 : Math.max(7, rawFont - 2)) * scale * 10) / 10);
  const pricePx = Math.max(8, Math.round((isCompact ? 10.5 : rawFont) * scale * 10) / 10);
  const profilePx = Math.max(7, Math.round((isCompact ? 9 : rawFont) * scale * 10) / 10);
  const codeBase = resolveVoucherCodeFontPx(template, resolvedCode.length, { isCompact });
  const codePx = Math.max(8, Math.round(codeBase * scale * 10) / 10);
  const codeLblPx = Math.max(5, Math.round((isCompact ? 6.2 : Math.max(6.5, rawFont - 3)) * scale * 10) / 10);
  const instPx = Math.max(5.5, Math.round((isCompact ? 6.8 : Math.max(7, rawFont - 2)) * scale * 10) / 10);
  const footPx = Math.max(5.5, Math.round((isCompact ? 7 : Math.max(7, rawFont - 2)) * scale * 10) / 10);
  const qrSize = isCompact
    ? Math.max(36, Math.round(hPx * (template.show_contact ? 0.52 : 0.58)))
    : Math.max(40, Math.round(Math.min(wPx, hPx) * 0.48));
  const logoPx = Math.max(12, Math.round((isCompact ? 17 : 20) * scale));
  const showQr = template.qr_position !== 'hidden';
  const showLogo = template.logo_position !== 'hidden' && Boolean(logoSrc) && !logoFailed;
  const durationLabel = voucher.validity_text || voucher.limit_uptime || voucher.session_timeout || '';

  return (
    <div
      style={{
        width: `${wPx}px`,
        height: isCompact ? `${hPx}px` : undefined,
        minHeight: `${hPx}px`,
        backgroundColor: colors.background_color,
        color: colors.text_color,
        border: `${Math.max(1, template.border_width ?? 1)}px solid ${colors.border_color}`,
        borderRadius: `${Math.min(isCompact ? 5 : 12, template.border_radius ?? 8)}px`,
        fontFamily: template.font_family || 'Plus Jakarta Sans, sans-serif',
        fontSize: `${fontSize}px`,
      }}
      className="overflow-hidden flex flex-col justify-between shadow-none select-none box-border"
    >
      {/* Header strip */}
      <div
        style={{
          background: `linear-gradient(135deg, ${colors.primary_color}, ${colors.secondary_color})`,
          color: colors.header_text_color,
          padding: isCompact ? `${Math.max(2, Math.round(3 * scale))}px ${Math.max(4, Math.round(6 * scale))}px` : undefined,
          gap: isCompact ? `${Math.max(3, Math.round(4 * scale))}px` : undefined,
        }}
        className={cn(
          isCompact ? 'flex items-center shrink-0' : 'px-2.5 py-1.5 flex items-center gap-2 shrink-0',
          template.logo_position === 'center'
            ? 'justify-center text-center'
            : template.logo_position === 'right'
              ? 'flex-row-reverse justify-between'
              : 'justify-between'
        )}
      >
        <div className="flex items-center min-w-0" style={{ gap: `${Math.max(3, Math.round((isCompact ? 4 : 6) * scale))}px` }}>
          {showLogo && (
            <img
              src={logoSrc}
              alt={template.business_name || 'Logo Hotspot'}
              onError={() => setLogoFailed(true)}
              style={{ width: `${logoPx}px`, height: `${logoPx}px` }}
              className="rounded-xs object-contain bg-white p-[1px] shrink-0"
            />
          )}
          <div className="min-w-0">
            <div className="font-bold leading-[1.1] truncate" style={{ fontSize: `${headerBrandPx}px` }}>
              {template.business_name || 'Khalifa Hotspot'}
            </div>
            <div className="opacity-95 leading-[1.1] truncate" style={{ fontSize: `${headerSubPx}px` }}>
              {template.voucher_title || 'VOUCHER WIFI'}
            </div>
          </div>
        </div>
        {Boolean(template.show_price) && (
          <span className="font-extrabold whitespace-nowrap tabular-nums shrink-0" style={{ fontSize: `${pricePx}px` }}>
            {formatRp(voucher.selling_price ?? 5000)}
          </span>
        )}
      </div>

      {/* Body */}
      <div
        style={{
          padding: isCompact ? `${Math.max(2, Math.round(3 * scale))}px ${Math.max(3, Math.round(5 * scale))}px` : undefined,
          gap: isCompact ? `${Math.max(3, Math.round(5 * scale))}px` : undefined,
        }}
        className={cn(
          isCompact ? 'flex-1 min-h-0 flex items-center' : 'p-2 flex-1 min-h-0 flex gap-2 items-center',
          template.qr_position === 'left'
            ? 'flex-row-reverse'
            : template.qr_position === 'bottom'
              ? 'flex-col text-center'
              : 'flex-row'
        )}
      >
        <div
          className="flex-1 min-w-0 flex flex-col justify-center"
          style={{ gap: `${Math.max(2, Math.round((isCompact ? 3 : 4) * scale))}px` }}
        >
          {Boolean(template.show_profile) && (
            <div className="font-bold truncate leading-[1.15]" style={{ color: colors.primary_color, fontSize: `${profilePx}px` }}>
              {voucher.profile_name || '1Hari-5Mbps'}
              {Boolean(template.show_validity) && durationLabel && (
                <span className="font-semibold opacity-90"> · {durationLabel}</span>
              )}
            </div>
          )}

          {isSingle ? (
            Boolean(template.show_username) && (
              <div
                className="rounded border text-center"
                style={{
                  borderColor: hexToRgba(colors.primary_color, 0.55),
                  backgroundColor: hexToRgba(colors.primary_color, 0.08),
                  padding: isCompact
                    ? `${Math.max(1.5, Math.round(2.5 * scale))}px ${Math.max(2, Math.round(3 * scale))}px`
                    : `${Math.max(2, Math.round(4 * scale))}px ${Math.max(4, Math.round(6 * scale))}px`,
                }}
              >
                <div
                  className="uppercase font-sans font-bold tracking-wider leading-none"
                  style={{
                    fontSize: `${codeLblPx}px`,
                    color: colors.primary_color,
                    marginBottom: `${Math.max(1, Math.round(1.5 * scale))}px`,
                  }}
                >
                  Kode Voucher
                </div>
                <div
                  className="font-mono font-extrabold whitespace-nowrap overflow-hidden text-ellipsis leading-[1.12]"
                  style={{
                    fontSize: `${codePx}px`,
                    letterSpacing: isCompact ? '0.02em' : '0.06em',
                    color: '#0F172A',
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
                  className="rounded px-1.5 py-0.5 font-mono font-extrabold tracking-wide truncate"
                  style={{
                    backgroundColor: hexToRgba(colors.primary_color, 0.09),
                    color: '#0F172A',
                    fontSize: `${Math.max(8, Math.round((isCompact ? 10.5 : rawFont * 1.05) * scale))}px`,
                  }}
                >
                  <span className="opacity-75 font-sans font-semibold mr-1" style={{ fontSize: '0.72em' }}>
                    User:
                  </span>
                  {resolvedCode}
                </div>
              )}

              {Boolean(template.show_password) && !voucher.no_password && (
                <div
                  className="rounded px-1.5 py-0.5 font-mono font-extrabold tracking-wide truncate"
                  style={{
                    backgroundColor: hexToRgba(colors.primary_color, 0.09),
                    color: '#0F172A',
                    fontSize: `${Math.max(8, Math.round((isCompact ? 10.5 : rawFont * 1.05) * scale))}px`,
                  }}
                >
                  <span className="opacity-75 font-sans font-semibold mr-1" style={{ fontSize: '0.72em' }}>
                    Pass:
                  </span>
                  {voucher.password || '7319'}
                </div>
              )}
            </>
          )}

          {Boolean(template.show_instructions) && template.instructions_text && (
            <div
              className="leading-[1.18] line-clamp-2"
              style={{ fontSize: `${instPx}px`, color: colors.text_color, opacity: 0.9 }}
            >
              {template.instructions_text}
            </div>
          )}
        </div>

        {showQr && (
          <div className="shrink-0 flex flex-col items-center justify-center">
            <VoucherQrCanvas text={qrUrl} size={qrSize} />
          </div>
        )}
      </div>

      {/* Footer */}
      {Boolean(template.show_contact) && template.contact_text && (
        <div
          className="px-1.5 py-0.5 font-semibold truncate flex items-center justify-between shrink-0"
          style={{
            borderTop: `1px solid ${hexToRgba(colors.border_color, 0.75)}`,
            fontSize: `${footPx}px`,
            color: colors.text_color,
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
          width: 300,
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
  const isThermal = template.paper_size === 'thermal_58' || template.paper_size === 'thermal_80';
  const pageSizeCss =
    template.paper_size === 'A4' || template.paper_size === 'A5'
      ? `${template.paper_size} ${orientation}`
      : `${paper.width}mm ${paper.height}mm`;
  const pageMarginCss = isThermal ? '3mm' : '9mm 5mm 8mm 5mm';
  const perPage = grid.perPage;
  const isCompact = grid.cols >= 5 || grid.cardH <= 37 || grid.cardW <= 56;
  const baseFontPx = isCompact
    ? Math.min(Number(template.font_size_px || 10), 9.5)
    : Number(template.font_size_px || 10);
  const qrSizeMm = isCompact
    ? Math.min(template.show_contact ? 18.5 : 21, Math.max(14, grid.cardH - (template.show_contact ? 13.5 : 10)))
    : Math.min(20, Math.max(16, grid.cardH - 12));
  const logoPx = isCompact ? 17 : 18;

  const pages: Array<Array<{ v: HotspotVoucherItem; qr: string }>> = [];
  for (let i = 0; i < vouchers.length; i += perPage) {
    pages.push(vouchers.slice(i, i + perPage).map((v, idx) => ({ v, qr: qrImages[i + idx] || '' })));
  }

  const isMks = isMikhmonMksPreset(template);
  const dnsHost = settings?.hotspot_dns_name || 'hotspot.local';

  const cardHtml = ({ v, qr }: { v: HotspotVoucherItem; qr: string }) => {
    const showQr = template.qr_position !== 'hidden' && qr;
    const showLogo = template.logo_position !== 'hidden' && Boolean(logoSrcForHtml);
    const isSingle = isSingleCodeVoucher(v);
    const durationLabel = v.validity_text || v.limit_uptime || v.session_timeout || '';
    const colors = resolveVoucherColors(v, template);
    const codeLen = String(v.username || '').length;

    if (isMks) {
      const accent = colors.primary_color || '#BA68C8';
      const priceParts = splitRpParts(v.selling_price);
      const mksValidity = formatMikhmonValidity(v.validity_text || v.session_timeout);
      const mksDuration = formatMikhmonDuration(v.limit_uptime);
      const mksData = formatMikhmonDataLimit(v.limit_bytes_total);
      const mksQrMm = Math.min(16.5, Math.max(12, grid.cardH - 17));
      const mksCodePx = resolveVoucherCodeFontPx(template, codeLen, { isMks: true });
      const mksDualPx = resolveVoucherCodeFontPx(template, codeLen, { isMks: true, isDual: true });
      return `
        <div class="v-card mks-card" style="
          width:${grid.cardW}mm;
          height:${grid.cardH}mm;
          background:linear-gradient(122deg, ${escapeHtmlSafe(colors.background_color || '#FFFFFF')} 0%, ${escapeHtmlSafe(colors.background_color || '#FFFFFF')} 35%, ${escapeHtmlSafe(template.secondary_color || '#DCDCDC')} 35.4%, ${escapeHtmlSafe(template.secondary_color || '#DCDCDC')} 100%);
          border:${Math.max(1, Number(template.border_width ?? 1))}px solid ${escapeHtmlSafe(colors.border_color || '#000000')};
          border-radius:${Number(template.border_radius ?? 0)}px;
          font-family:${escapeHtmlSafe(template.font_family || 'Tahoma')}, Tahoma, sans-serif;
        ">
          <div class="mks-top">
            <div class="mks-logo-wrap">
              ${showLogo ? `<img src="${escapeHtmlSafe(logoSrcForHtml)}" class="mks-logo" />` : `<span class="mks-brand">${escapeHtmlSafe(template.business_name || 'Hotspot')}</span>`}
            </div>
            ${template.show_price ? `<div class="mks-price" style="color:${escapeHtmlSafe(accent)};"><small>${escapeHtmlSafe(priceParts.currency)}</small>${escapeHtmlSafe(priceParts.amount)}</div>` : ''}
          </div>
          <div class="mks-mid">
            <div class="mks-left">
              <div>
                ${
                  isSingle
                    ? `<div class="mks-lbl" style="border-bottom-color:${escapeHtmlSafe(accent)};">${escapeHtmlSafe(template.voucher_title || 'VOUCHER')}</div>
                       ${template.show_username ? `<div class="mks-code" style="border-bottom-color:${escapeHtmlSafe(accent)};font-size:${mksCodePx}px;${mksCodePx >= 16 ? 'letter-spacing:-0.02em;' : ''}">${escapeHtmlSafe(v.username)}</div>` : ''}`
                    : `<div class="mks-dual" style="border-bottom-color:${escapeHtmlSafe(accent)};font-size:${mksDualPx}px;">
                         ${template.show_username ? `<div><span>User:</span> <strong>${escapeHtmlSafe(v.username)}</strong></div>` : ''}
                         ${template.show_password && !v.no_password ? `<div><span>Pass:</span> <strong>${escapeHtmlSafe(v.password)}</strong></div>` : ''}
                       </div>`
                }
              </div>
              ${template.show_instructions ? `<div class="mks-inst">${escapeHtmlSafe(template.instructions_text || 'Hubungkan ke WiFi')}<br/>ketik: ${escapeHtmlSafe(dnsHost)}</div>` : ''}
            </div>
            <div class="mks-right">
              ${template.show_validity ? `<div class="mks-meta">${mksValidity ? `<div>${escapeHtmlSafe(mksValidity)}</div>` : ''}${mksDuration ? `<div>${escapeHtmlSafe(mksDuration)}</div>` : ''}${mksData ? `<div>${escapeHtmlSafe(mksData)}</div>` : ''}</div>` : ''}
              ${showQr ? `<img src="${qr}" style="width:${mksQrMm}mm;height:${mksQrMm}mm;" class="mks-qr" />` : ''}
            </div>
          </div>
          ${template.show_contact ? `<div class="mks-foot" style="background:${escapeHtmlSafe(accent)};">${escapeHtmlSafe(template.contact_text || 'CS: 0822 4072 4572')}</div>` : ''}
        </div>
      `;
    }

    const codeFontPx = resolveVoucherCodeFontPx(template, codeLen, { isCompact });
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
        ? `<div class="v-code-box" style="border-color:${escapeHtmlSafe(hexToRgba(colors.primary_color, 0.55))};background:${escapeHtmlSafe(hexToRgba(colors.primary_color, 0.08))};">
             <div class="v-code-lbl" style="color:${escapeHtmlSafe(colors.primary_color)};">KODE VOUCHER</div>
             <div class="v-code-val" style="font-size:${codeFontPx}px;color:#0F172A;">${escapeHtmlSafe(v.username)}</div>
           </div>`
        : ''
      : `${template.show_username ? `<div class="v-cred" style="background:${escapeHtmlSafe(hexToRgba(colors.primary_color, 0.09))};color:#0F172A;"><span>User:</span> <strong>${escapeHtmlSafe(v.username)}</strong></div>` : ''}
         ${template.show_password && !v.no_password ? `<div class="v-cred" style="background:${escapeHtmlSafe(hexToRgba(colors.primary_color, 0.09))};color:#0F172A;"><span>Pass:</span> <strong>${escapeHtmlSafe(v.password)}</strong></div>` : ''}`;

    return `
      <div class="v-card" style="
        width:${grid.cardW}mm;
        height:${grid.cardH}mm;
        background:${escapeHtmlSafe(colors.background_color)};
        color:${escapeHtmlSafe(colors.text_color)};
        border:${Math.max(1, Number(template.border_width ?? 1))}px solid ${escapeHtmlSafe(colors.border_color)};
        border-radius:${Math.min(isCompact ? 5 : 12, Number(template.border_radius ?? 8))}px;
        font-family:${escapeHtmlSafe(template.font_family || 'sans-serif')}, sans-serif;
        font-size:${baseFontPx}px;
      ">
        <div class="v-head" style="background:linear-gradient(135deg,${escapeHtmlSafe(colors.primary_color)},${escapeHtmlSafe(colors.secondary_color)});color:${escapeHtmlSafe(colors.header_text_color)};${headerAlign}">
          <div style="display:flex;align-items:center;gap:${isCompact ? 4 : 5}px;min-width:0;">
            ${showLogo ? `<img src="${escapeHtmlSafe(logoSrcForHtml)}" style="width:${logoPx}px;height:${logoPx}px;border-radius:3px;object-fit:contain;background:#fff;padding:1px;flex-shrink:0;" />` : ''}
            <div style="min-width:0;">
              <div style="font-size:${isCompact ? '9.5px' : '10.5px'};font-weight:800;line-height:1.12;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlSafe(template.business_name)}</div>
              <div style="font-size:${isCompact ? '7px' : '8px'};line-height:1.1;opacity:0.95;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlSafe(template.voucher_title)}</div>
            </div>
          </div>
          ${template.show_price ? `<div style="font-size:${isCompact ? '10.5px' : '11.5px'};font-weight:800;white-space:nowrap;flex-shrink:0;">${escapeHtmlSafe(formatRp(v.selling_price))}</div>` : ''}
        </div>
        <div class="v-body" style="display:flex;align-items:center;gap:${isCompact ? 5 : 6}px;padding:${isCompact ? '3px 5px' : '5px 6px'};flex:1;min-height:0;overflow:hidden;${bodyFlex}">
          <div style="flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:${isCompact ? 3 : 4}px;">
            ${template.show_profile ? `<div style="font-size:${isCompact ? '9px' : '10px'};font-weight:700;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${escapeHtmlSafe(colors.primary_color)};">${escapeHtmlSafe(v.profile_name)}${template.show_validity && durationLabel ? ` · ${escapeHtmlSafe(durationLabel)}` : ''}</div>` : ''}
            ${credentialBlock}
            ${template.show_instructions ? `<div class="v-inst">${escapeHtmlSafe(template.instructions_text)}</div>` : ''}
          </div>
          ${showQr ? `<img src="${qr}" style="width:${qrSizeMm}mm;height:${qrSizeMm}mm;background:#fff;padding:1px;border-radius:2px;flex-shrink:0;image-rendering:pixelated;image-rendering:crisp-edges;" />` : ''}
        </div>
        ${template.show_contact ? `<div class="v-foot" style="border-top:1px solid ${escapeHtmlSafe(hexToRgba(colors.border_color, 0.75))};">${escapeHtmlSafe(template.contact_text)} · ${escapeHtmlSafe(settings?.hotspot_dns_name || 'hotspot.local')}</div>` : ''}
      </div>
    `;
  };

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Cetak Voucher Hotspot</title>
  <style>
    @page { size: ${pageSizeCss}; margin: ${pageMarginCss}; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 0; background: #fff; -webkit-font-smoothing: antialiased; }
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
    .v-head { color: #fff; padding: ${isCompact ? '3px 6px' : '4px 7px'}; display: flex; align-items: center; gap: ${isCompact ? '4px' : '6px'}; flex-shrink: 0; }
    .v-code-box { border: 1.5px solid rgba(147,51,234,0.45); border-radius: 4px; padding: ${isCompact ? '2.5px 4px' : '3px 6px'}; text-align: center; }
    .v-code-lbl { font-size: ${isCompact ? '6.2px' : '7px'}; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; line-height: 1.05; margin-bottom: 1.5px; }
    .v-code-val { font-family: 'Courier New', Courier, monospace; font-weight: 800; letter-spacing: ${isCompact ? '0.02em' : '0.06em'}; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .v-cred { border-radius: 3px; padding: ${isCompact ? '2px 4px' : '2.5px 5px'}; font-family: 'Courier New', Courier, monospace; font-size: ${isCompact ? '10.5px' : '11.5px'}; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .v-cred span { font-family: sans-serif; font-size: 0.72em; font-weight: 600; opacity: 0.8; }
    .v-inst { font-size: ${isCompact ? '6.8px' : '7.8px'}; line-height: 1.2; color: #1E293B; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .v-foot { padding: ${isCompact ? '2px 6px' : '3px 6px'}; font-size: ${isCompact ? '7px' : '8px'}; font-weight: 600; line-height: 1.15; color: #1E293B; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; }
    .mks-card { color: #000; }
    .mks-top { display: flex; align-items: flex-start; justify-content: space-between; padding: 3px 5px 0; flex-shrink: 0; }
    .mks-logo-wrap { height: 20px; display: flex; align-items: center; min-width: 0; }
    .mks-logo { max-height: 18px; max-width: 76px; object-fit: contain; }
    .mks-brand { font-size: 9.5px; font-weight: 800; color: #111; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .mks-price { font-weight: 800; font-size: 18.5px; line-height: 1; letter-spacing: -0.02em; white-space: nowrap; display: flex; align-items: flex-start; }
    .mks-price small { font-size: 9px; margin-right: 1px; margin-top: 1px; font-weight: 700; }
    .mks-mid { flex: 1; min-height: 0; display: flex; align-items: stretch; justify-content: space-between; gap: 4px; padding: 2px 5px; }
    .mks-left { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: space-between; text-align: center; }
    .mks-lbl { font-size: 9px; font-weight: 700; text-transform: uppercase; color: #333; border-bottom: 1px solid #BA68C8; padding-bottom: 1px; line-height: 1.1; }
    .mks-code { font-family: 'Courier New', Courier, monospace; font-weight: 800; color: #000; border-bottom: 1px solid #BA68C8; padding: 1.5px 0; line-height: 1.12; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .mks-dual { border-bottom: 1px solid #BA68C8; text-align: left; font-size: 9.5px; font-weight: 700; color: #000; line-height: 1.2; padding-bottom: 2px; }
    .mks-dual span { font-weight: 400; opacity: 0.75; }
    .mks-inst { font-size: 6.8px; font-weight: 700; line-height: 1.18; color: #111; text-align: center; }
    .mks-right { flex-shrink: 0; display: flex; flex-direction: column; align-items: flex-end; justify-content: space-between; }
    .mks-meta { text-align: right; font-size: 6.6px; font-weight: 700; line-height: 1.15; color: #000; }
    .mks-qr { background: #fff; padding: 1px; image-rendering: pixelated; image-rendering: crisp-edges; }
    .mks-foot { color: #fff; font-size: 8.5px; font-weight: 700; line-height: 1.25; padding: 2px 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; }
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
          : QRCode.toDataURL(buildVoucherQrUrl(v, settings), {
              width: 300,
              margin: 1,
              errorCorrectionLevel: 'M',
            }).catch(() => '')
      )
    ),
    template.logo_position !== 'hidden' && rawLogoSrc ? resolveImageAsDataUrl(rawLogoSrc) : Promise.resolve(''),
  ]);

  const hasLogo = template.logo_position !== 'hidden' && Boolean(logoDataUrl);
  const headerH = isCompact ? 7.2 : 8.0;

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

    if (isMikhmonMksPreset(template)) {
      const accent = colors.primary_color || '#BA68C8';
      const priceParts = splitRpParts(v.selling_price);
      const footH = template.show_contact ? 4.2 : 0;

      // White card + MKS diagonal #DCDCDC triangle + crisp black border
      doc.setFillColor(colors.background_color || '#FFFFFF');
      doc.rect(x, y, cardW, cardH, 'F');
      doc.setFillColor(template.secondary_color || '#DCDCDC');
      doc.triangle(x + cardW * 0.34, y + cardH, x + cardW, y, x + cardW, y + cardH, 'F');
      doc.setDrawColor(colors.border_color || '#000000');
      doc.setLineWidth(0.35);
      doc.rect(x, y, cardW, cardH, 'S');

      // Logo / brand top-left
      if (hasLogo) {
        try {
          doc.addImage(logoDataUrl, 'PNG', x + 1.5, y + 1.2, 14, 5.2);
        } catch {
          // ignore
        }
      } else {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor('#111111');
        doc.text((template.business_name || 'Hotspot').slice(0, 16), x + 1.5, y + 4.8);
      }

      // Big colored price top-right
      if (template.show_price) {
        doc.setTextColor(accent);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        const amtW = doc.getTextWidth(priceParts.amount);
        doc.text(priceParts.amount, x + cardW - 1.6, y + 5.8, { align: 'right' });
        doc.setFontSize(6.5);
        doc.text(priceParts.currency, x + cardW - 1.6 - amtW - 0.6, y + 3.8, { align: 'right' });
      }

      const leftW = cardW * 0.52;
      const qr = qrImages[i];
      const hasQr = Boolean(qr && template.qr_position !== 'hidden');
      const qrMm = hasQr ? Math.min(16, cardH - footH - 13) : 0;

      // Left column: VOUCHER + bold code + underline + instructions
      const customCodePx = Math.round(Number(template.code_font_size_px || 0));
      if (isSingle) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.8);
        doc.setTextColor('#333333');
        doc.text((template.voucher_title || 'VOUCHER').slice(0, 16), x + 1.5 + leftW / 2, y + 10.4, { align: 'center' });
        doc.setDrawColor(accent);
        doc.setLineWidth(0.35);
        doc.line(x + 1.5, y + 11.2, x + 1.5 + leftW, y + 11.2);

        if (template.show_username) {
          doc.setFont('courier', 'bold');
          const cStr = String(v.username || '');
          const pdfCodePt =
            customCodePx > 0
              ? Math.max(7.5, Math.min(20, Math.round(customCodePx * 0.78 * 10) / 10))
              : cStr.length > 10
                ? 9.5
                : 11.5;
          const codeDrop = Math.max(0, (pdfCodePt - 11.5) * 0.35);
          const codeY = y + 16.2 + codeDrop;
          doc.setFontSize(pdfCodePt);
          doc.setTextColor('#000000');
          doc.text(cStr.slice(0, 16), x + 1.5 + leftW / 2, codeY, { align: 'center' });
          doc.line(x + 1.5, codeY + 1.3, x + 1.5 + leftW, codeY + 1.3);
        }
      } else {
        doc.setFont('courier', 'bold');
        const dualPt =
          customCodePx > 0
            ? Math.max(6.5, Math.min(13, Math.round(customCodePx * 0.62 * 10) / 10))
            : 8;
        const lineStep = Math.max(4, dualPt * 0.45);
        doc.setFontSize(dualPt);
        doc.setTextColor('#000000');
        let dy = y + 11.4;
        if (template.show_username) {
          doc.text(`U: ${v.username}`.slice(0, 16), x + 1.5, dy);
          dy += lineStep;
        }
        if (template.show_password && !v.no_password) {
          doc.text(`P: ${v.password}`.slice(0, 16), x + 1.5, dy);
          dy += 2;
        }
        doc.setDrawColor(accent);
        doc.setLineWidth(0.35);
        doc.line(x + 1.5, dy, x + 1.5 + leftW, dy);
      }

      if (template.show_instructions) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.2);
        doc.setTextColor('#111111');
        const instText = `${template.instructions_text || 'Hubungkan ke WiFi'}\nketik: ${settings?.hotspot_dns_name || 'hotspot.local'}`;
        const lines = doc.splitTextToSize(instText, leftW) as string[];
        doc.text(lines.slice(0, 3), x + 1.5 + leftW / 2, y + cardH - footH - 6.2, { align: 'center' });
      }

      // Right column: validity/duration/data + QR
      if (template.show_validity) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5);
        doc.setTextColor('#000000');
        const metaLines = [
          formatMikhmonValidity(v.validity_text || v.session_timeout),
          formatMikhmonDuration(v.limit_uptime),
          formatMikhmonDataLimit(v.limit_bytes_total),
        ].filter(Boolean);
        let my = y + 9.2;
        for (const ml of metaLines.slice(0, 3)) {
          doc.text(ml, x + cardW - 1.5, my, { align: 'right' });
          my += 2.3;
        }
      }

      if (hasQr) {
        doc.addImage(qr, 'PNG', x + cardW - qrMm - 1.5, y + cardH - footH - qrMm - 0.8, qrMm, qrMm);
      }

      // Solid CS footer strip
      if (template.show_contact) {
        doc.setFillColor(accent);
        doc.rect(x, y + cardH - footH, cardW, footH, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.2);
        doc.setTextColor('#FFFFFF');
        doc.text((template.contact_text || 'CS: 0822 4072 4572').slice(0, 32), x + 1.6, y + cardH - 1.3);
      }
      continue;
    }

    const codeBoxBg = mixHexColors(colors.primary_color, colors.background_color, 0.12);
    const codeBoxBorder = mixHexColors(colors.primary_color, colors.background_color, 0.55);

    // Card background & border
    doc.setFillColor(colors.background_color);
    doc.setDrawColor(colors.border_color);
    doc.setLineWidth(0.35);
    doc.roundedRect(
      x,
      y,
      cardW,
      cardH,
      Math.min(isCompact ? 1.5 : 2.5, (template.border_radius || 6) / 3.5),
      Math.min(isCompact ? 1.5 : 2.5, (template.border_radius || 6) / 3.5),
      'FD'
    );

    // Header band
    doc.setFillColor(colors.primary_color);
    doc.rect(x, y, cardW, headerH, 'F');
    let textStartX = x + 1.8;
    if (hasLogo) {
      try {
        const logoMm = isCompact ? 4.8 : 5.4;
        doc.addImage(logoDataUrl, 'PNG', x + 1.4, y + (headerH - logoMm) / 2, logoMm, logoMm);
        textStartX = x + logoMm + 2.4;
      } catch {
        // ignore invalid image format
      }
    }
    doc.setTextColor(colors.header_text_color);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isCompact ? 7.6 : 8.2);
    doc.text((template.business_name || 'Hotspot').slice(0, isCompact ? 18 : 20), textStartX, y + (hasLogo ? 3.5 : 4.2));
    if (template.voucher_title) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(isCompact ? 5.2 : 5.8);
      doc.text(template.voucher_title.slice(0, 22), textStartX, y + 5.9);
    }
    if (template.show_price) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(isCompact ? 8.2 : 9);
      doc.text(formatRp(v.selling_price), x + cardW - 1.8, y + headerH * 0.64, { align: 'right' });
    }

    const qr = qrImages[i];
    const hasQr = Boolean(qr && template.qr_position !== 'hidden');
    const footerReserve = template.show_contact && cardH >= 28 ? 3.8 : 0;
    const bodyTop = y + headerH;
    const bodyH = cardH - headerH - footerReserve;
    const qrMm = hasQr ? Math.min(isCompact ? 19.5 : 20, Math.max(12, bodyH - 3.5)) : 0;
    const bodyWidth = hasQr ? cardW - qrMm - 4.4 : cardW - 3.6;

    // Body text vertically centered in available body height
    const contentH =
      (template.show_profile ? 3.8 : 0) +
      (isSingle ? 9.2 : (template.show_username ? 4.4 : 0) + (template.show_password && !v.no_password ? 4.4 : 0)) +
      (template.show_instructions && template.instructions_text ? 4.4 : 0);
    let ty = bodyTop + Math.max(3.4, (bodyH - contentH) / 2 + 2.6);

    if (template.show_profile) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(colors.primary_color);
      doc.setFontSize(isCompact ? 6.8 : 7.4);
      doc.text(`${v.profile_name}${template.show_validity && durationLabel ? ` · ${durationLabel}` : ''}`.slice(0, isCompact ? 22 : 26), x + 1.8, ty);
      ty += 3.8;
    }

    if (isSingle) {
      if (template.show_username) {
        const boxH = isCompact ? 8.2 : 8.6;
        doc.setFillColor(codeBoxBg);
        doc.setDrawColor(codeBoxBorder);
        doc.setLineWidth(0.35);
        doc.roundedRect(x + 1.8, ty - 2.3, bodyWidth, boxH, 0.9, 0.9, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(isCompact ? 5.0 : 5.5);
        doc.setTextColor(colors.primary_color);
        doc.text('KODE VOUCHER', x + 1.8 + bodyWidth / 2, ty - 0.1, { align: 'center' });
        doc.setFont('courier', 'bold');
        const codeStr = String(v.username || '');
        const customCodePx = Math.round(Number(template.code_font_size_px || 0));
        const pdfStdCodePt =
          customCodePx > 0
            ? Math.max(7.5, Math.min(20, Math.round(customCodePx * 0.78 * 10) / 10))
            : codeStr.length > 10
              ? 9.2
              : isCompact
                ? 11.2
                : 12.2;
        doc.setFontSize(pdfStdCodePt);
        doc.setTextColor('#0F172A');
        doc.text(codeStr.slice(0, 18), x + 1.8 + bodyWidth / 2, ty + 4.3, { align: 'center' });
        ty += boxH - 0.2;
      }
    } else {
      doc.setFont('courier', 'bold');
      doc.setTextColor('#0F172A');
      if (template.show_username) {
        doc.setFontSize(isCompact ? 8.2 : 9);
        doc.text(`User: ${v.username}`.slice(0, 22), x + 1.8, ty);
        ty += 4.2;
      }
      if (template.show_password && !v.no_password) {
        doc.setFontSize(isCompact ? 8.2 : 9);
        doc.text(`Pass: ${v.password}`.slice(0, 22), x + 1.8, ty);
        ty += 4.2;
      }
    }

    if (template.show_instructions && template.instructions_text && ty < y + cardH - footerReserve - 1.5) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(isCompact ? 5.4 : 6);
      doc.setTextColor('#1E293B');
      const wrapped = doc.splitTextToSize(template.instructions_text, bodyWidth) as string[];
      doc.text(wrapped.slice(0, 2), x + 1.8, ty + 1.2);
    }

    if (template.show_contact && cardH >= 28) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(isCompact ? 5.4 : 6);
      doc.setTextColor('#1E293B');
      doc.text((template.contact_text || '').slice(0, isCompact ? 34 : 38), x + 1.8, y + cardH - 1.5);
    }

    if (hasQr) {
      const qrTop = bodyTop + Math.max(1.2, (bodyH - qrMm) / 2);
      doc.addImage(qr, 'PNG', x + cardW - qrMm - 1.6, qrTop, qrMm, qrMm);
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
  const [previewWidth, setPreviewWidth] = useState<number>(0);
  const previewContainerRef = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const el = previewContainerRef.current;
    if (!el) return;
    const measure = () => setPreviewWidth(el.clientWidth || 0);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, activeGrid?.cols]);

  const previewGapPx = activeGrid && activeGrid.cols >= 5 ? 8 : 10;
  const rawGridWidthPx = activeGrid
    ? activeGrid.cols * activeGrid.cardW * 3.78 + Math.max(0, activeGrid.cols - 1) * previewGapPx
    : 0;
  const availableSheetWidthPx = previewWidth > 0 ? Math.max(320, previewWidth - 40) : 0;
  const autoPreviewScale =
    rawGridWidthPx > 0 && availableSheetWidthPx > 0
      ? Math.max(0.65, Math.min(1, Math.floor((availableSheetWidthPx / rawGridWidthPx) * 100) / 100))
      : 1;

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
    <Modal open={open} onClose={onClose} title={title} size="2xl" maxWidth="max-w-6xl">
      <div className="space-y-3">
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

        <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
          Preview disimulasikan di atas kertas putih sesuai susunan cetak. Saat dialog print terbuka, matikan opsi <span className="font-medium text-[#241B32] dark:text-[#E9E2F0]">Print headers and footers</span> bila ingin hasil tanpa judul/URL browser.
        </p>

        {effectiveTemplateWithGrid && activeGrid && (
          <div
            ref={previewContainerRef}
            className="max-h-[65vh] overflow-auto rounded-xl bg-[#EAE4F2] dark:bg-[#120D1D] p-3 border border-[#D8CFE4] dark:border-[#2B223D]"
          >
            <div className="bg-white rounded-lg border border-[#D8CFE4] shadow-sm p-3 mx-auto w-fit">
              <div
                className="grid justify-center"
                style={{
                  gridTemplateColumns: `repeat(${activeGrid.cols}, max-content)`,
                  gap: `${Math.max(5, Math.round(previewGapPx * autoPreviewScale))}px`,
                }}
              >
                {vouchers.slice(0, 60).map((v) => (
                  <VoucherCardPreview
                    key={v.id}
                    voucher={v}
                    template={effectiveTemplateWithGrid}
                    settings={settingsData?.settings}
                    scale={autoPreviewScale}
                  />
                ))}
              </div>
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
