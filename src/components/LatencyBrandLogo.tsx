import React from 'react';
import { Globe, Server } from 'lucide-react';

interface LatencyBrandLogoProps {
  name: string;
  host: string;
  category?: string;
}

/**
 * Crisp inline vector brand marks for DNS resolvers & popular platforms.
 * Zero external requests — renders identically offline and in dark/light themes.
 */
export function LatencyBrandLogo({ name, host, category }: LatencyBrandLogoProps) {
  const key = `${name} ${host}`.toLowerCase();

  // Cloudflare DNS
  if (key.includes('cloudflare') || key.includes('1.1.1.1') || key.includes('1.0.0.1')) {
    return (
      <div className="h-9 w-9 rounded-xl bg-[#F38020]/15 border border-[#F38020]/30 flex items-center justify-center shrink-0">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" aria-hidden="true">
          <path
            d="M17.5 16.5H6.8a3.3 3.3 0 0 1-.4-6.58A4.7 4.7 0 0 1 15.5 8.6a3.2 3.2 0 0 1 3.7 3.15c0 .18-.02.35-.05.52A2.35 2.35 0 0 1 17.5 16.5Z"
            fill="#F38020"
          />
          <path
            d="M19.4 13.3a2.1 2.1 0 0 1-.2 3.2H17.3l.4-2.1 1.7-1.1Z"
            fill="#FAAE40"
          />
        </svg>
      </div>
    );
  }

  // Google / Google DNS
  if (key.includes('google') || key.includes('8.8.8.8') || key.includes('8.8.4.4')) {
    return (
      <div className="h-9 w-9 rounded-xl bg-white dark:bg-[#231B36] border border-[#E9E2F0] dark:border-[#34294B] flex items-center justify-center shrink-0">
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M21.6 12.23c0-.7-.06-1.37-.18-2.02H12v3.83h5.38a4.6 4.6 0 0 1-2 3.02v2.5h3.24c1.9-1.74 2.98-4.3 2.98-7.33Z"
          />
          <path
            fill="#34A853"
            d="M12 22c2.7 0 4.96-.9 6.62-2.44l-3.24-2.5c-.9.6-2.04.96-3.38.96-2.6 0-4.8-1.76-5.58-4.12H3.08v2.58A10 10 0 0 0 12 22Z"
          />
          <path
            fill="#FBBC05"
            d="M6.42 13.9A5.97 5.97 0 0 1 6.1 12c0-.66.11-1.3.32-1.9V7.52H3.08A10 10 0 0 0 2 12c0 1.62.39 3.15 1.08 4.48l3.34-2.58Z"
          />
          <path
            fill="#EA4335"
            d="M12 5.98c1.47 0 2.79.5 3.83 1.5l2.87-2.87C16.95 2.98 14.7 2 12 2a10 10 0 0 0-8.92 5.52l3.34 2.58C7.2 7.74 9.4 5.98 12 5.98Z"
          />
        </svg>
      </div>
    );
  }

  // Facebook
  if (key.includes('facebook') || key.includes('fb.com') || key.includes('fbcdn')) {
    return (
      <div className="h-9 w-9 rounded-xl bg-[#1877F2] flex items-center justify-center shrink-0 shadow-xs">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="#FFFFFF" aria-hidden="true">
          <path d="M13.6 20.5v-7.7h2.6l.4-3h-3V7.9c0-.87.24-1.46 1.5-1.46h1.6V3.75A21.4 21.4 0 0 0 14.37 3.6c-2.3 0-3.87 1.4-3.87 3.98v2.22H7.9v3h2.6v7.7h3.1Z" />
        </svg>
      </div>
    );
  }

  // Instagram
  if (key.includes('instagram') || key.includes('ig.me')) {
    return (
      <div
        className="h-9 w-9 rounded-xl flex items-center justify-center shrink-0 shadow-xs"
        style={{
          background:
            'radial-gradient(circle at 30% 107%, #fdf497 0%, #fdf497 5%, #fd5949 45%, #d6249f 60%, #285AEB 90%)',
        }}
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="#FFFFFF" strokeWidth="2" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="4.5" />
          <circle cx="12" cy="12" r="3.6" />
          <circle cx="16.6" cy="7.4" r="1" fill="#FFFFFF" stroke="none" />
        </svg>
      </div>
    );
  }

  // TikTok
  if (key.includes('tiktok')) {
    return (
      <div className="h-9 w-9 rounded-xl bg-[#111114] border border-white/15 flex items-center justify-center shrink-0 shadow-xs">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" aria-hidden="true">
          <path
            d="M14.2 4.5v9.8a3.2 3.2 0 1 1-2.4-3.1V8.4a6 6 0 1 0 5.2 5.9V9.2a6.4 6.4 0 0 0 3.2 1V7.5a3.7 3.7 0 0 1-3.2-3h-2.8Z"
            fill="#25F4EE"
            transform="translate(-0.7, -0.4)"
            opacity="0.9"
          />
          <path
            d="M14.2 4.5v9.8a3.2 3.2 0 1 1-2.4-3.1V8.4a6 6 0 1 0 5.2 5.9V9.2a6.4 6.4 0 0 0 3.2 1V7.5a3.7 3.7 0 0 1-3.2-3h-2.8Z"
            fill="#FE2C55"
            transform="translate(0.7, 0.4)"
            opacity="0.9"
          />
          <path
            d="M14.2 4.5v9.8a3.2 3.2 0 1 1-2.4-3.1V8.4a6 6 0 1 0 5.2 5.9V9.2a6.4 6.4 0 0 0 3.2 1V7.5a3.7 3.7 0 0 1-3.2-3h-2.8Z"
            fill="#FFFFFF"
          />
        </svg>
      </div>
    );
  }

  // WhatsApp
  if (key.includes('whatsapp') || key.includes('wa.me')) {
    return (
      <div className="h-9 w-9 rounded-xl bg-[#25D366] flex items-center justify-center shrink-0 shadow-xs">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="#FFFFFF" aria-hidden="true">
          <path d="M12.04 3.5a8.42 8.42 0 0 0-7.27 12.66L3.6 20.4l4.38-1.15a8.42 8.42 0 1 0 4.06-15.75Zm0 15.42a6.98 6.98 0 0 1-3.56-.97l-.25-.15-2.6.68.7-2.53-.17-.26A6.99 6.99 0 1 1 12.04 18.92Zm3.83-5.24c-.2-.1-1.24-.6-1.43-.68-.2-.07-.34-.1-.48.1-.14.2-.55.68-.67.82-.12.14-.25.16-.45.06a5.7 5.7 0 0 1-1.67-1.03 6.26 6.26 0 0 1-1.15-1.43c-.12-.2-.01-.31.09-.41l.31-.36c.1-.12.14-.2.2-.34.07-.14.04-.26-.01-.36-.05-.1-.48-1.16-.66-1.59-.17-.41-.35-.36-.48-.36h-.4a.78.78 0 0 0-.57.26 2.38 2.38 0 0 0-.74 1.77c0 1.04.76 2.05.87 2.19.1.14 1.5 2.28 3.62 3.2.5.22.9.35 1.21.45.5.16.97.14 1.33.08.4-.06 1.24-.5 1.41-.99.18-.48.18-.9.12-.99-.05-.09-.2-.14-.4-.24Z" />
        </svg>
      </div>
    );
  }

  // YouTube
  if (key.includes('youtube') || key.includes('youtu.be') || key.includes('ytimg')) {
    return (
      <div className="h-9 w-9 rounded-xl bg-[#FF0000] flex items-center justify-center shrink-0 shadow-xs">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="#FFFFFF" aria-hidden="true">
          <path d="M10 8.5v7l6-3.5-6-3.5Z" />
        </svg>
      </div>
    );
  }

  // Gateway / ISP / Local router
  if (key.includes('gateway') || key.includes('router') || key.includes('lokal') || category === 'gateway') {
    return (
      <div className="h-9 w-9 rounded-xl bg-[#9333EA]/15 border border-[#9333EA]/30 text-[#9333EA] dark:text-[#C084FC] flex items-center justify-center shrink-0">
        <Server className="h-4.5 w-4.5" />
      </div>
    );
  }

  // Fallback
  return (
    <div className="h-9 w-9 rounded-xl bg-[#F3E8FF] dark:bg-[#2B223D] text-[#7E22CE] dark:text-[#C084FC] flex items-center justify-center shrink-0">
      <Globe className="h-4.5 w-4.5" />
    </div>
  );
}
