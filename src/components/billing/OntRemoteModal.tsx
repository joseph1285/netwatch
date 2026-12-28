import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAppStore } from '../../store/authStore';

export interface OntRemoteModalProps {
  open: boolean;
  ip: string;
  label?: string;
  defaultProtocol?: 'http' | 'https';
  defaultPort?: number;
  onClose: () => void;
}

interface SessionResponse {
  token: string;
  url: string;
  label: string;
  targetIp: string;
  port: number;
  protocol: 'http' | 'https';
  mode: 'socks5' | 'direct';
  expiresAt: string;
}

const PORT_PRESETS: Array<{ label: string; port: number; protocol: 'http' | 'https' }> = [
  { label: '80', port: 80, protocol: 'http' },
  { label: '443', port: 443, protocol: 'https' },
  { label: '8080', port: 8080, protocol: 'http' },
];

export const OntRemoteModal: React.FC<OntRemoteModalProps> = ({
  open,
  ip,
  label,
  defaultProtocol = 'http',
  defaultPort,
  onClose,
}) => {
  const token = useAppStore((s) => s.token);
  const setActiveNav = useAppStore((s) => s.setActiveNav);

  const [protocol, setProtocol] = useState<'http' | 'https'>(defaultProtocol);
  const [portInput, setPortInput] = useState<string>(
    String(defaultPort || (defaultProtocol === 'https' ? 443 : 80))
  );
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [iframeKey, setIframeKey] = useState(0);
  const [detachedToTab, setDetachedToTab] = useState(false);
  const activeTokenRef = useRef<string | null>(null);
  const detachedRef = useRef(false);

  const revokeSession = useCallback(
    async (sessionToken: string | null) => {
      if (!sessionToken || !token) return;
      try {
        await apiFetch(`/api/billing/ont-gateway/sessions/${encodeURIComponent(sessionToken)}`, {
          method: 'DELETE',
        });
      } catch {
        // Ignore cleanup failures
      }
    },
    [token]
  );

  const createSession = useCallback(
    async (proto: 'http' | 'https', portVal: number) => {
      if (!token || !ip.trim()) return;
      setLoading(true);
      setError(null);

      const prevToken = activeTokenRef.current;
      const wasDetached = detachedRef.current;
      activeTokenRef.current = null;
      detachedRef.current = false;
      setDetachedToTab(false);
      if (prevToken && !wasDetached) {
        void revokeSession(prevToken);
      }

      try {
        const res = await apiFetch<SessionResponse>('/api/billing/ont-gateway/session', {
          method: 'POST',
          body: JSON.stringify({
            ip: ip.trim(),
            port: portVal,
            protocol: proto,
            label: label || ip.trim(),
          }),
        });
        activeTokenRef.current = res.token;
        setSession(res);
        setIframeKey((k) => k + 1);
      } catch (err) {
        setSession(null);
        setError(err instanceof Error ? err.message : 'Gagal membuat sesi remote ONT.');
      } finally {
        setLoading(false);
      }
    },
    [ip, label, revokeSession, token]
  );

  useEffect(() => {
    if (!open) {
      if (activeTokenRef.current && !detachedRef.current) {
        const tok = activeTokenRef.current;
        activeTokenRef.current = null;
        void revokeSession(tok);
      } else {
        activeTokenRef.current = null;
      }
      detachedRef.current = false;
      setDetachedToTab(false);
      setSession(null);
      setError(null);
      return;
    }
    const initProto = defaultProtocol === 'https' ? 'https' : 'http';
    const initPort = defaultPort && defaultPort > 0 ? defaultPort : initProto === 'https' ? 443 : 80;
    setProtocol(initProto);
    setPortInput(String(initPort));
    void createSession(initProto, initPort);

    return () => {
      if (activeTokenRef.current && !detachedRef.current) {
        const tok = activeTokenRef.current;
        activeTokenRef.current = null;
        void revokeSession(tok);
      } else {
        activeTokenRef.current = null;
      }
    };
  }, [open, ip, defaultProtocol, defaultPort, createSession, revokeSession]);

  if (!open) return null;

  const parsePort = (proto: 'http' | 'https', raw: string): number => {
    const num = Number(raw);
    if (Number.isInteger(num) && num >= 1 && num <= 65535) return num;
    return proto === 'https' ? 443 : 80;
  };

  const handleProtocolChange = (nextProto: 'http' | 'https') => {
    setProtocol(nextProto);
    let nextPort = parsePort(nextProto, portInput);
    if (nextProto === 'https' && nextPort === 80) nextPort = 443;
    if (nextProto === 'http' && nextPort === 443) nextPort = 80;
    setPortInput(String(nextPort));
    void createSession(nextProto, nextPort);
  };

  const handlePreset = (presetPort: number, presetProto: 'http' | 'https') => {
    setProtocol(presetProto);
    setPortInput(String(presetPort));
    void createSession(presetProto, presetPort);
  };

  const handleReload = () => {
    const portNum = parsePort(protocol, portInput);
    setPortInput(String(portNum));
    void createSession(protocol, portNum);
  };

  const handleClose = () => {
    if (activeTokenRef.current && !detachedRef.current) {
      const tok = activeTokenRef.current;
      activeTokenRef.current = null;
      void revokeSession(tok);
    } else {
      activeTokenRef.current = null;
    }
    onClose();
  };

  const handleOpenExternal = () => {
    detachedRef.current = true;
    setDetachedToTab(true);
  };

  const isNotConfiguredError = Boolean(
    error &&
      (error.toLowerCase().includes('belum diaktifkan') ||
        error.toLowerCase().includes('belum diisi'))
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0F0A1A]/70 backdrop-blur-[2px] p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Remote ONT ${label || ip}`}
    >
      <div className="w-full max-w-6xl h-[86vh] flex flex-col rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] shadow-2xl overflow-hidden">
        {/* Top Toolbar */}
        <div className="px-3 sm:px-4 py-2.5 border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#1E1730] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#D8B4FE] flex items-center justify-center shrink-0">
              <Globe className="h-4 w-4" />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="text-xs sm:text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                Remote ONT: {label || ip}
              </div>
              <div className="text-[11px] font-mono text-[#766B83] dark:text-[#9D8FB5] truncate flex items-center gap-1.5">
                {protocol === 'https' && <Lock className="h-3 w-3 text-emerald-500 shrink-0" />}
                <span>
                  {protocol}://{ip}:{portInput}
                </span>
                {session && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-sans text-emerald-600 dark:text-emerald-400">
                    · <ShieldCheck className="h-3 w-3" />{' '}
                    {session.mode === 'socks5' ? 'via SOCKS5' : 'Direct LAN'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#140F20] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => handleProtocolChange('http')}
                className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                  protocol === 'http'
                    ? 'bg-[#9333EA] text-white'
                    : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                }`}
              >
                HTTP
              </button>
              <button
                type="button"
                onClick={() => handleProtocolChange('https')}
                className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                  protocol === 'https'
                    ? 'bg-[#9333EA] text-white'
                    : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                }`}
              >
                HTTPS
              </button>
            </div>

            <input
              type="number"
              min={1}
              max={65535}
              value={portInput}
              onChange={(e) => setPortInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleReload();
              }}
              aria-label="Port Remote ONT"
              className="w-18 px-2 py-1 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#140F20] text-xs font-mono text-[#241B32] dark:text-[#F4EFFA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/40"
            />

            <div className="hidden sm:inline-flex items-center gap-1">
              {PORT_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => handlePreset(p.port, p.protocol)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer ${
                    Number(portInput) === p.port && protocol === p.protocol
                      ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/20 border-[#9333EA]/40 text-[#7E22CE] dark:text-[#D8B4FE]'
                      : 'border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                  }`}
                >
                  :{p.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleReload}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#140F20] hover:bg-[#F3E8FF] dark:hover:bg-[#9333EA]/15 text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] cursor-pointer disabled:opacity-50"
              title="Muat ulang sesi remote"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Muat Ulang</span>
            </button>

            {session && !error && (
              <a
                href={session.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleOpenExternal}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#9333EA] hover:bg-[#7E22CE] text-xs font-medium text-white cursor-pointer"
                title="Buka di tab baru browser / browser default HP"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Tab Baru</span>
              </a>
            )}

            <button
              type="button"
              onClick={handleClose}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-white cursor-pointer ${
                detachedToTab ? 'bg-slate-600 hover:bg-slate-700' : 'bg-rose-600 hover:bg-rose-700'
              }`}
              title={
                detachedToTab
                  ? 'Tutup modal (sesi di tab baru tetap aktif)'
                  : 'Tutup & putus sesi remote'
              }
            >
              <X className="h-3.5 w-3.5" />
              <span>{detachedToTab ? 'Tutup' : 'Tutup Sesi'}</span>
            </button>
          </div>
        </div>

        {/* Mobile Quick External Browser Bar */}
        {session && !error && (
          <div className="sm:hidden px-3 py-2 border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F3E8FF]/70 dark:bg-[#9333EA]/15 flex items-center justify-between gap-2 text-[11px] shrink-0">
            <span className="text-[#5B21B6] dark:text-[#E9D5FF] leading-tight">
              {detachedToTab
                ? 'Sesi tetap aktif di tab baru. Klik Tutup jika sudah beralih.'
                : 'Lebih lega di layar HP?'}
            </span>
            <a
              href={session.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleOpenExternal}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#9333EA] text-white font-medium shrink-0"
            >
              <ExternalLink className="h-3 w-3" />
              Buka Browser
            </a>
          </div>
        )}

        {/* Viewer Body */}
        <div className="flex-1 relative bg-[#F7F5FA] dark:bg-[#120D1D] min-h-0">
          {loading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-white/80 dark:bg-[#181226]/85 backdrop-blur-[1px]">
              <Loader2 className="h-7 w-7 animate-spin text-[#9333EA]" />
              <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
                Membuka jalur aman ke {protocol.toUpperCase()}://{ip}:{portInput}...
              </p>
            </div>
          )}

          {error && !loading && (
            <div className="absolute inset-0 flex items-center justify-center p-6">
              <div className="max-w-md w-full rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-[#1E1524] p-6 text-center space-y-3 shadow-sm">
                <div className="mx-auto h-11 w-11 rounded-2xl bg-rose-100 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                  Gagal Membuka Remote ONT
                </h3>
                <p className="text-xs text-[#766B83] dark:text-[#B5A8C9] leading-relaxed">
                  {error}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {isNotConfiguredError && (
                    <button
                      type="button"
                      onClick={() => {
                        handleClose();
                        setActiveNav('billing-ont-gateway');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-[#9333EA] hover:bg-[#7E22CE] text-white text-xs font-medium cursor-pointer"
                    >
                      Buka Pengaturan Gateway
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleReload}
                    className="px-3 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#140F20] text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] cursor-pointer"
                  >
                    Coba Lagi
                  </button>
                </div>
              </div>
            </div>
          )}

          {session && !error && detachedToTab && (
            <div className="absolute inset-0 flex items-center justify-center p-6">
              <div className="max-w-md w-full rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#1E1730] p-6 text-center space-y-3 shadow-sm">
                <div className="mx-auto h-11 w-11 rounded-2xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] dark:text-[#D8B4FE] flex items-center justify-center">
                  <ExternalLink className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                  Remote Dibuka di Tab Baru
                </h3>
                <p className="text-xs text-[#766B83] dark:text-[#B5A8C9] leading-relaxed">
                  Koneksi dari jendela ini dilepas sementara agar modem tidak kelebihan koneksi.
                  Sesi di tab baru tetap aktif sampai Anda menutupnya atau waktu sesi habis.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <a
                    href={session.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#9333EA] hover:bg-[#7E22CE] text-white text-xs font-medium"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Buka Tab Baru Lagi
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      detachedRef.current = false;
                      setDetachedToTab(false);
                      setIframeKey((k) => k + 1);
                    }}
                    className="px-3 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#140F20] text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] cursor-pointer"
                  >
                    Tampilkan di Sini
                  </button>
                </div>
              </div>
            </div>
          )}

          {session && !error && !detachedToTab && (
            <iframe
              key={`${session.token}-${iframeKey}`}
              src={session.url}
              title={`Web ONT ${label || ip}`}
              className="w-full h-full bg-white border-0"
              referrerPolicy="no-referrer"
            />
          )}
        </div>

        {/* Footer Hint */}
        <div className="px-4 py-1.5 border-t border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#1E1730] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#766B83] dark:text-[#9D8FB5] shrink-0">
          <span>
            Jika halaman modem kosong atau gagal memuat, coba alihkan ke HTTP/HTTPS atau port 80 / 443 / 8080 lalu klik Muat Ulang.
          </span>
          {session && (
            <span className="font-mono">
              Sesi berakhir:{' '}
              {new Date(session.expiresAt).toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
