import React, { useState } from 'react';
import { Download, Share2, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { Button, Modal } from './ui';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title="Install aplikasi NetWatch ke layar utama"
        className="nw-topbar-btn inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-[#9333EA]/40 bg-[#F3E8FF] dark:bg-[#9333EA]/20 hover:bg-[#E9D5FF] dark:hover:bg-[#9333EA]/30 text-xs font-semibold text-[#7E22CE] dark:text-[#E9D5FF] cursor-pointer transition-colors shrink-0"
      >
        <Download className="h-4 w-4 shrink-0" />
        <span className={compact ? 'hidden sm:inline' : ''}>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Panduan install di iPhone / iPad"
          className="nw-topbar-btn inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-xs font-medium text-[#766B83] dark:text-[#B5A8C9] cursor-pointer transition-colors shrink-0"
        >
          <Share2 className="h-3.5 w-3.5 shrink-0 text-[#9333EA]" />
          <span className={compact ? 'hidden sm:inline' : ''}>Install iOS</span>
        </button>

        <Modal
          open={showIOSGuide}
          onClose={() => setShowIOSGuide(false)}
          title="Install NetWatch di iPhone / iPad"
          maxWidth="max-w-sm"
          footer={
            <Button variant="primary" size="sm" onClick={() => setShowIOSGuide(false)}>
              Mengerti
            </Button>
          }
        >
          <div className="space-y-2.5 text-xs text-[#241B32] dark:text-[#E5DDF2] leading-relaxed">
            <p>Safari iOS memerlukan langkah singkat untuk menambahkan aplikasi ke layar utama:</p>
            <ol className="list-decimal list-inside space-y-1.5">
              <li>
                Ketuk tombol <strong>Bagikan (Share)</strong> pada bilah Safari.
              </li>
              <li>
                Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
              </li>
              <li>
                Ketuk <strong>Tambah</strong> untuk selesai.
              </li>
            </ol>
          </div>
        </Modal>
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>Mode Offline — Koneksi jaringan terputus</span>
    </div>
  );
}
