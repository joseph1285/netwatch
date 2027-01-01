import React from 'react';

export type WidgetBadgeVariant =
  | 'users'
  | 'user-check'
  | 'online-pulse'
  | 'offline-wifi'
  | 'pppoe-active'
  | 'pppoe-offline'
  | 'ip-static'
  | 'hotspot'
  | 'router'
  | 'router-offline'
  | 'mikrotik-total'
  | 'upload-tx'
  | 'download-rx'
  | 'clock-coin'
  | 'lock-shield'
  | 'invoice'
  | 'wallet-alert'
  | 'payment-card'
  | 'revenue-growth'
  | 'whatsapp'
  | 'radius';

type BadgeSize = 'sm' | 'md' | 'lg';

const BADGE_STYLE: Record<WidgetBadgeVariant, string> = {
  users:
    'bg-gradient-to-br from-[#8B5CF6] via-[#7C3AED] to-[#4F46E5] shadow-[0_6px_18px_-4px_rgba(124,58,237,0.65)] ring-1 ring-inset ring-white/25',
  'user-check':
    'bg-gradient-to-br from-[#34D399] via-[#10B981] to-[#059669] shadow-[0_6px_18px_-4px_rgba(16,185,129,0.65)] ring-1 ring-inset ring-white/25',
  'online-pulse':
    'bg-gradient-to-br from-[#2DD4BF] via-[#10B981] to-[#059669] shadow-[0_6px_18px_-4px_rgba(16,185,129,0.65)] ring-1 ring-inset ring-white/25',
  'offline-wifi':
    'bg-gradient-to-br from-[#FB7185] via-[#F43F5E] to-[#DC2626] shadow-[0_6px_18px_-4px_rgba(244,63,94,0.65)] ring-1 ring-inset ring-white/25',
  'pppoe-active':
    'bg-gradient-to-br from-[#14B8A6] via-[#0D9488] to-[#059669] shadow-[0_6px_18px_-4px_rgba(20,184,166,0.65)] ring-1 ring-inset ring-white/25',
  'pppoe-offline':
    'bg-gradient-to-br from-[#FBBF24] via-[#F59E0B] to-[#EA580C] shadow-[0_6px_18px_-4px_rgba(245,158,11,0.65)] ring-1 ring-inset ring-white/25',
  'ip-static':
    'bg-gradient-to-br from-[#22D3EE] via-[#0EA5E9] to-[#2563EB] shadow-[0_6px_18px_-4px_rgba(14,165,233,0.65)] ring-1 ring-inset ring-white/25',
  hotspot:
    'bg-gradient-to-br from-[#E879F9] via-[#C026D3] to-[#7E22CE] shadow-[0_6px_18px_-4px_rgba(192,38,211,0.65)] ring-1 ring-inset ring-white/25',
  router:
    'bg-gradient-to-br from-[#818CF8] via-[#6366F1] to-[#2563EB] shadow-[0_6px_18px_-4px_rgba(99,102,241,0.65)] ring-1 ring-inset ring-white/25',
  'router-offline':
    'bg-gradient-to-br from-[#C084FC] via-[#9333EA] to-[#475569] shadow-[0_6px_18px_-4px_rgba(147,51,234,0.55)] ring-1 ring-inset ring-white/20',
  'mikrotik-total':
    'bg-gradient-to-br from-[#A855F7] via-[#9333EA] to-[#EC4899] shadow-[0_6px_18px_-4px_rgba(168,85,247,0.65)] ring-1 ring-inset ring-white/25',
  'upload-tx':
    'bg-gradient-to-br from-[#F472B6] via-[#EC4899] to-[#C026D3] shadow-[0_6px_18px_-4px_rgba(236,72,153,0.7)] ring-1 ring-inset ring-white/25',
  'download-rx':
    'bg-gradient-to-br from-[#A855F7] via-[#6366F1] to-[#06B6D4] shadow-[0_6px_18px_-4px_rgba(99,102,241,0.7)] ring-1 ring-inset ring-white/25',
  'clock-coin':
    'bg-gradient-to-br from-[#FBBF24] via-[#F59E0B] to-[#D97706] shadow-[0_6px_18px_-4px_rgba(245,158,11,0.65)] ring-1 ring-inset ring-white/25',
  'lock-shield':
    'bg-gradient-to-br from-[#FB7185] via-[#E11D48] to-[#9F1239] shadow-[0_6px_18px_-4px_rgba(225,29,72,0.65)] ring-1 ring-inset ring-white/25',
  invoice:
    'bg-gradient-to-br from-[#818CF8] via-[#7C3AED] to-[#2563EB] shadow-[0_6px_18px_-4px_rgba(124,58,237,0.65)] ring-1 ring-inset ring-white/25',
  'wallet-alert':
    'bg-gradient-to-br from-[#FDA4AF] via-[#F43F5E] to-[#DC2626] shadow-[0_6px_18px_-4px_rgba(244,63,94,0.65)] ring-1 ring-inset ring-white/25',
  'payment-card':
    'bg-gradient-to-br from-[#38BDF8] via-[#0EA5E9] to-[#0284C7] shadow-[0_6px_18px_-4px_rgba(14,165,233,0.65)] ring-1 ring-inset ring-white/25',
  'revenue-growth':
    'bg-gradient-to-br from-[#6EE7B7] via-[#10B981] to-[#059669] shadow-[0_6px_18px_-4px_rgba(16,185,129,0.65)] ring-1 ring-inset ring-white/25',
  whatsapp:
    'bg-gradient-to-br from-[#4ADE80] via-[#25D366] to-[#128C7E] shadow-[0_6px_18px_-4px_rgba(37,211,102,0.65)] ring-1 ring-inset ring-white/25',
  radius:
    'bg-gradient-to-br from-[#F472B6] via-[#EC4899] to-[#9333EA] shadow-[0_6px_18px_-4px_rgba(236,72,153,0.65)] ring-1 ring-inset ring-white/25',
};

const SIZE_CLASSES: Record<BadgeSize, { box: string; svg: string }> = {
  sm: { box: 'h-9 w-9 rounded-xl', svg: 'h-5 w-5' },
  md: { box: 'h-11 w-11 rounded-xl', svg: 'h-6 w-6' },
  lg: { box: 'h-12 w-12 rounded-2xl', svg: 'h-6 w-6' },
};

function renderIconSvg(variant: WidgetBadgeVariant, svgClass: string) {
  switch (variant) {
    case 'users':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <circle cx="7.5" cy="9.5" r="2.3" fill="#FDE68A" fillOpacity="0.95" />
          <path d="M3.5 17.5c0-2.1 1.8-3.6 4-3.6 1 0 1.9.3 2.6.8" fill="#FBCFE8" fillOpacity="0.9" />
          <circle cx="16.5" cy="9.5" r="2.3" fill="#A5F3FC" fillOpacity="0.95" />
          <path d="M20.5 17.5c0-2.1-1.8-3.6-4-3.6-1 0-1.9.3-2.6.8" fill="#BAE6FD" fillOpacity="0.9" />
          <circle cx="12" cy="8.5" r="2.9" fill="#FFFFFF" />
          <path d="M7.1 18.2c0-2.7 2.2-4.7 4.9-4.7s4.9 2 4.9 4.7c0 .5-.4.8-.9.8H8c-.5 0-.9-.3-.9-.8Z" fill="#FFFFFF" />
        </svg>
      );

    case 'user-check':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path
            d="M12 2.5l2.2 1.6 2.7-.2.9 2.6 2.3 1.4-.6 2.7 1.3 2.4-1.8 2-.2 2.8-2.6.8-1.5 2.3-2.7-.6-2.7.6-1.5-2.3-2.6-.8-.2-2.8-1.8-2 1.3-2.4-.6-2.7 2.3-1.4.9-2.6 2.7.2L12 2.5Z"
            fill="#FFFFFF"
          />
          <path d="M8.6 12.2l2.3 2.3 4.7-4.8" stroke="#059669" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'online-pulse':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path d="M4.2 9.4a11 11 0 0 1 15.6 0" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" opacity="0.9" />
          <path d="M7.3 12.8a6.8 6.8 0 0 1 9.4 0" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" opacity="0.7" />
          <path
            d="M4.5 16h3.2l1.8-3.4 2.6 6.2 2.1-4.8 1.4 2h3.9"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'offline-wifi':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path d="M4.2 9.4a11 11 0 0 1 15.6 0" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" opacity="0.75" />
          <path d="M7.4 12.9a6.6 6.6 0 0 1 9.2 0" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
          <circle cx="12" cy="17.8" r="1.5" fill="#FFFFFF" />
          <path d="M4 4l16 16" stroke="#FFFFFF" strokeWidth="2.3" strokeLinecap="round" />
        </svg>
      );

    case 'pppoe-active':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.5" stroke="#FFFFFF" strokeWidth="1.9" />
          <path d="M4.3 10.5h12.4M10.5 4c1.9 1.8 2.9 4.1 2.9 6.5s-1 4.7-2.9 6.5c-1.9-1.8-2.9-4.1-2.9-6.5s1-4.7 2.9-6.5Z" stroke="#FFFFFF" strokeWidth="1.5" opacity="0.9" />
          <rect x="13.5" y="13.5" width="7" height="6" rx="1.2" fill="#FFFFFF" />
          <path d="M15.4 13.5v-1.7h3.2v1.7" stroke="#FFFFFF" strokeWidth="1.5" />
          <path d="M15.4 16v1.6M17 16v1.6M18.6 16v1.6" stroke="#0D9488" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );

    case 'pppoe-offline':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path d="M10.5 7.5l2-2a2.8 2.8 0 0 1 4 4l-2 2-4-4Z" fill="#FFFFFF" />
          <path d="M17.5 6.5L19.5 4.5" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M13.5 16.5l-2 2a2.8 2.8 0 0 1-4-4l2-2 4 4Z" fill="#FFFFFF" />
          <path d="M4.5 19.5l2-2" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M8.5 9.5l1.5 1.5M14 13l1.5 1.5" stroke="#FEF3C7" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M11 11.2l1.8 1.8" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeDasharray="1 2.2" />
        </svg>
      );

    case 'ip-static':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path
            d="M12 3L4.5 6.2v5.4c0 4.8 3.2 8.7 7.5 10 4.3-1.3 7.5-5.2 7.5-10V6.2L12 3Z"
            fill="#FFFFFF"
            fillOpacity="0.96"
          />
          <text
            x="12"
            y="14.5"
            textAnchor="middle"
            fontSize="7.8"
            fontWeight="800"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            fill="#0284C7"
          >
            IP
          </text>
        </svg>
      );

    case 'hotspot':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path d="M6.8 15.2a7.3 7.3 0 0 1 0-10.3" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" opacity="0.8" />
          <path d="M17.2 4.9a7.3 7.3 0 0 1 0 10.3" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" opacity="0.8" />
          <path d="M9.1 12.9a4 4 0 0 1 0-5.7" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
          <path d="M14.9 7.2a4 4 0 0 1 0 5.7" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
          <circle cx="12" cy="10" r="1.8" fill="#FFFFFF" />
          <path d="M12 11.8L8.6 19.8M12 11.8l3.4 8M9.9 16.8h4.2" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'router':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <ellipse cx="12" cy="10" rx="8" ry="3.5" fill="#FFFFFF" />
          <path d="M4 10v4.8c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5V10c0 1.9-3.6 3.5-8 3.5S4 11.9 4 10Z" fill="#E0E7FF" />
          <path d="M8.5 9.2l2.3 1.6M10.8 9.2L8.5 10.8M13.2 9.2l2.3 1.6M15.5 9.2l-2.3 1.6" stroke="#3730A3" strokeWidth="1.35" strokeLinecap="round" />
          <circle cx="7.5" cy="15.3" r="0.8" fill="#4338CA" />
          <circle cx="10" cy="15.6" r="0.8" fill="#4338CA" />
          <circle cx="12.5" cy="15.7" r="0.8" fill="#10B981" />
        </svg>
      );

    case 'router-offline':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <rect x="4" y="13.5" width="16" height="5.5" rx="1.8" fill="#FFFFFF" fillOpacity="0.95" />
          <circle cx="7.8" cy="16.2" r="1" fill="#9333EA" />
          <circle cx="10.8" cy="16.2" r="1" fill="#9333EA" />
          <path d="M7.5 9.8a6.8 6.8 0 0 1 9 0" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" opacity="0.85" />
          <path d="M12 13.5V9.8" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M5 5l14 14" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );

    case 'mikrotik-total':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <rect x="3.5" y="5" width="17" height="5.6" rx="1.6" fill="#FFFFFF" />
          <rect x="3.5" y="13.4" width="17" height="5.6" rx="1.6" fill="#FFFFFF" fillOpacity="0.88" />
          <circle cx="7" cy="7.8" r="1" fill="#9333EA" />
          <circle cx="10" cy="7.8" r="1" fill="#10B981" />
          <path d="M13.5 7.8h4" stroke="#9333EA" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="7" cy="16.2" r="1" fill="#EC4899" />
          <circle cx="10" cy="16.2" r="1" fill="#10B981" />
          <path d="M13.5 16.2h4" stroke="#EC4899" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'upload-tx':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path d="M12 19V6M6.5 11.5L12 6l5.5 5.5" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'download-rx':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path d="M12 5v13M6.5 12.5L12 18l5.5-5.5" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'clock-coin':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <circle cx="10.8" cy="11.2" r="6.8" stroke="#FFFFFF" strokeWidth="2.1" />
          <path d="M10.8 7.5v4l2.5 1.5" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="16.8" cy="16.2" r="4.2" fill="#FFFFFF" />
          <text
            x="16.8"
            y="18.6"
            textAnchor="middle"
            fontSize="6.4"
            fontWeight="800"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            fill="#D97706"
          >
            $
          </text>
        </svg>
      );

    case 'lock-shield':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path
            d="M12 3L4.8 6.1v5.3c0 4.6 3.1 8.5 7.2 9.8 4.1-1.3 7.2-5.2 7.2-9.8V6.1L12 3Z"
            fill="#FFFFFF"
            fillOpacity="0.96"
          />
          <rect x="9" y="11" width="6" height="4.8" rx="1.2" fill="#BE123C" />
          <path d="M10.2 11V9.7a1.8 1.8 0 0 1 3.6 0V11" stroke="#BE123C" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'invoice':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path
            d="M6.2 4.5C6.2 3.7 6.9 3 7.7 3h8.6c.8 0 1.5.7 1.5 1.5v16l-2.3-1.4-1.8 1.4-1.7-1.4-1.7 1.4-1.8-1.4-2.3 1.4v-16Z"
            fill="#FFFFFF"
          />
          <path d="M9 8.2h6M9 11.4h6M9 14.6h3.8" stroke="#5B21B6" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );

    case 'wallet-alert':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <rect x="3.5" y="9.5" width="16.5" height="10.5" rx="2.4" fill="#FFFFFF" />
          <rect x="14.5" y="13" width="5.5" height="3.5" rx="1" fill="#F43F5E" />
          <circle cx="16.2" cy="14.75" r="0.85" fill="#FFFFFF" />
          <path d="M12.5 3.6l3.2 5.4H9.3l3.2-5.4Z" fill="#FEF08A" stroke="#FFFFFF" strokeWidth="0.9" strokeLinejoin="round" />
          <path d="M12.5 5.4v1.7" stroke="#DC2626" strokeWidth="1.3" strokeLinecap="round" />
          <circle cx="12.5" cy="8.1" r="0.55" fill="#DC2626" />
        </svg>
      );

    case 'payment-card':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <rect x="5" y="5" width="15" height="10" rx="2" fill="#BAE6FD" transform="rotate(-8 12.5 10)" />
          <rect x="3.5" y="9" width="16.5" height="10.5" rx="2.2" fill="#FFFFFF" />
          <rect x="3.5" y="12" width="16.5" height="2.4" fill="#0284C7" />
          <rect x="6" y="16" width="4" height="1.5" rx="0.5" fill="#0EA5E9" />
          <circle cx="16" cy="16.75" r="1.1" fill="#38BDF8" />
        </svg>
      );

    case 'revenue-growth':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <rect x="3.5" y="11" width="17" height="9" rx="2" fill="#FFFFFF" fillOpacity="0.95" />
          <circle cx="12" cy="15.5" r="2.2" fill="#059669" />
          <circle cx="6.5" cy="15.5" r="0.8" fill="#10B981" />
          <circle cx="17.5" cy="15.5" r="0.8" fill="#10B981" />
          <path d="M6.5 9.2L10.5 5.8l2.8 2.4L17.8 4.4M17.8 4.4h-3M17.8 4.4v3" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'whatsapp':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="#FFFFFF" aria-hidden="true">
          <path d="M12.04 3.5a8.42 8.42 0 0 0-7.27 12.66L3.6 20.4l4.38-1.15a8.42 8.42 0 1 0 4.06-15.75Zm0 15.42a6.98 6.98 0 0 1-3.56-.97l-.25-.15-2.6.68.7-2.53-.17-.26A6.99 6.99 0 1 1 12.04 18.92Zm3.83-5.24c-.2-.1-1.24-.6-1.43-.68-.2-.07-.34-.1-.48.1-.14.2-.55.68-.67.82-.12.14-.25.16-.45.06a5.7 5.7 0 0 1-1.67-1.03 6.26 6.26 0 0 1-1.15-1.43c-.12-.2-.01-.31.09-.41l.31-.36c.1-.12.14-.2.2-.34.07-.14.04-.26-.01-.36-.05-.1-.48-1.16-.66-1.59-.17-.41-.35-.36-.48-.36h-.4a.78.78 0 0 0-.57.26 2.38 2.38 0 0 0-.74 1.77c0 1.04.76 2.05.87 2.19.1.14 1.5 2.28 3.62 3.2.5.22.9.35 1.21.45.5.16.97.14 1.33.08.4-.06 1.24-.5 1.41-.99.18-.48.18-.9.12-.99-.05-.09-.2-.14-.4-.24Z" />
        </svg>
      );

    case 'radius':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="2.2" fill="#FFFFFF" />
          <path d="M8.3 8.3a5.2 5.2 0 0 0 0 7.4M15.7 8.3a5.2 5.2 0 0 1 0 7.4" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
          <path d="M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" opacity="0.78" />
        </svg>
      );
  }
}

export function WidgetIconBadge({
  variant,
  size = 'md',
  className,
}: {
  variant: WidgetBadgeVariant;
  size?: BadgeSize;
  className?: string;
}) {
  const s = SIZE_CLASSES[size];
  return (
    <div
      className={[
        'flex items-center justify-center shrink-0 transition-transform duration-200',
        s.box,
        BADGE_STYLE[variant],
        className || '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {renderIconSvg(variant, s.svg)}
    </div>
  );
}
