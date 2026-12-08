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
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B111E] px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="inline-flex items-center justify-center rounded-xl bg-[#0B152A] px-4 py-2.5 border border-[#1E335A]">
            <KhalifaLogo
              businessName={branding.isp_name}
              subtitle={branding.billing_title}
              logoUrl={branding.isp_logo_data_url}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {branding.billing_title} &amp; NetWatch Enterprise NOC
          </p>
        </div>

        <Panel className="p-6 sm:p-8 space-y-5">
          {isLoading ? (
            <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Memeriksa konfigurasi keamanan lokal...
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {needsSetup ? (
                    <>
                      <ShieldCheck className="h-4 w-4 text-emerald-500" />
                      <span>Pengaturan Awal Super Administrator</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-4 w-4 text-sky-500" />
                      <span>Masuk ke Sistem Billing &amp; NOC</span>
                    </>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {needsSetup
                    ? 'Buat akun Super Admin pertama untuk mengelola Khalifa Billing & NetWatch.'
                    : 'Masukkan username atau email dan password akun operasional Anda.'}
                </p>
              </div>

              {error && (
                <div className="rounded-md border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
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
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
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
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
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
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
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

        <p className="text-center text-xs text-slate-500 dark:text-slate-500">
          {branding.footer_text || `On-premise server · Enkripsi kredensial AES-256-GCM · ${branding.isp_name}`}
        </p>
      </div>
    </div>
  );
}
