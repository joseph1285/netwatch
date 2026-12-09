import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Lock } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore, type AuthUser } from '../store/authStore';
import { connectRealtimeSocket } from '../lib/socket';
import { Button, Input, Panel } from './ui';
import { KhalifaLogo } from './billing/BillingStatus';
import { useBranding } from '../lib/useBranding';

export function AuthScreen() {
  const setAuth = useAppStore((s) => s.setAuth);
  const queryClient = useQueryClient();
  const branding = useBranding();

  const { data: authStatus, isLoading } = useQuery({
    queryKey: ['auth-status'],
    queryFn: () => apiFetch<{ needsSetup: boolean; envPasswordConfigured: boolean }>('/api/auth/status'),
  });

  const [username, setUsername] = useState('admin');
  const [email, setEmail] = useState('admin@khalifanetwork.local');
  const [fullName, setFullName] = useState('Administrator Khalifa');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const needsSetup = Boolean(authStatus?.needsSetup);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (needsSetup && password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const body = needsSetup
        ? { username, email, fullName, password }
        : { username, password };

      const res = await apiFetch<{ token: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });

      setAuth(res.token, res.user);
      connectRealtimeSocket(res.token, queryClient);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Autentikasi gagal');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center bg-[#F7F5FA] dark:bg-[#100C18] px-4 py-10 overflow-hidden">
      {/* Subtle Purple & Pink Soft Ambient Wash */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-80 w-[640px] rounded-full bg-gradient-to-r from-[#9333EA]/15 via-[#EC4899]/12 to-[#9333EA]/15 blur-3xl"
      />

      <div className="w-full max-w-md space-y-6 relative z-10">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="inline-flex items-center justify-center rounded-2xl bg-white dark:bg-[#181226] px-4 py-3 border border-[#E9E2F0] dark:border-[#2B223D] shadow-[0_4px_16px_rgba(147,51,234,0.08)]">
            <KhalifaLogo
              businessName={branding.isp_name}
              subtitle={branding.billing_title}
              logoUrl={branding.isp_logo_data_url}
            />
          </div>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            {branding.billing_title} &amp; NetWatch Enterprise ISP Management
          </p>
        </div>

        <Panel className="p-6 sm:p-8 space-y-5 shadow-[0_8px_30px_rgba(36,27,50,0.06)]">
          {isLoading ? (
            <div className="py-8 text-center text-sm text-[#766B83] dark:text-[#9D8FB5]">
              Memeriksa konfigurasi keamanan lokal...
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                  {needsSetup ? (
                    <>
                      <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
                      <span>Pengaturan Awal Super Administrator</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-4 w-4 text-[#9333EA]" />
                      <span>Masuk ke Sistem Billing &amp; NOC</span>
                    </>
                  )}
                </div>
                <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
                  {needsSetup
                    ? 'Buat akun Super Admin pertama untuk mengelola operasional ISP & NetWatch.'
                    : 'Masukkan username atau email dan password akun operasional Anda.'}
                </p>
              </div>

              {error && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-[#DC2626] dark:text-rose-300">
                  {error}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#241B32] dark:text-[#E5DDF2]">
                  {needsSetup ? 'Username Admin' : 'Username atau Email'}
                </label>
                <Input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  required
                  autoComplete="username"
                />
              </div>

              {needsSetup && (
                <>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[#241B32] dark:text-[#E5DDF2]">
                      Alamat Email
                    </label>
                    <Input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[#241B32] dark:text-[#E5DDF2]">
                      Nama Lengkap
                    </label>
                    <Input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                    />
                  </div>
                </>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#241B32] dark:text-[#E5DDF2]">
                  Password
                </label>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={needsSetup ? 'Minimal 8 karakter' : 'Masukkan password'}
                  required
                  minLength={needsSetup ? 8 : 1}
                  autoComplete={needsSetup ? 'new-password' : 'current-password'}
                />
              </div>

              {needsSetup && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#241B32] dark:text-[#E5DDF2]">
                    Konfirmasi Password
                  </label>
                  <Input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ulangi password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                  />
                </div>
              )}

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting
                  ? 'Memproses...'
                  : needsSetup
                    ? 'Buat Akun Super Admin'
                    : 'Masuk'}
              </Button>
            </form>
          )}
        </Panel>

        <p className="text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
          {branding.footer_text || `On-premise server · Enkripsi kredensial AES-256-GCM · ${branding.isp_name}`}
        </p>
      </div>
    </div>
  );
}
