import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Lock, Server } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore, type AuthUser } from '../store/authStore';
import { connectRealtimeSocket } from '../lib/socket';
import { Button, Input, Panel } from './ui';

export function AuthScreen() {
  const setAuth = useAppStore((s) => s.setAuth);
  const queryClient = useQueryClient();

  const { data: authStatus, isLoading } = useQuery({
    queryKey: ['auth-status'],
    queryFn: () => apiFetch<{ needsSetup: boolean; envPasswordConfigured: boolean }>('/api/auth/status'),
  });

  const [username, setUsername] = useState('admin');
  const [email, setEmail] = useState('admin@netwatch.local');
  const [fullName, setFullName] = useState('NOC Administrator');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const needsSetup = Boolean(authStatus?.needsSetup);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (needsSetup && password !== confirmPassword) {
      setError('Passwords do not match.');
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
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B111E] px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192B] text-blue-500 mx-auto">
            <Server className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            NetWatch
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Enterprise Network Monitoring &amp; Infrastructure Management
          </p>
        </div>

        <Panel className="p-6 sm:p-8 space-y-5">
          {isLoading ? (
            <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Checking local security configuration...
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {needsSetup ? (
                    <>
                      <ShieldCheck className="h-4 w-4 text-emerald-500" />
                      <span>Initial Administrator Setup</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-4 w-4 text-blue-500" />
                      <span>Operator Sign In</span>
                    </>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {needsSetup
                    ? 'Claim the initial super administrator account for this on-premise NetWatch instance.'
                    : 'Authenticate with your local NetWatch operator credentials.'}
                </p>
              </div>

              {error && (
                <div className="rounded-md border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {needsSetup ? 'Admin Username' : 'Username or Email'}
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
                      Email Address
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
                      Full Name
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
                  placeholder={needsSetup ? 'Minimum 8 characters' : 'Enter password'}
                  required
                  minLength={needsSetup ? 8 : 1}
                  autoComplete={needsSetup ? 'new-password' : 'current-password'}
                />
              </div>

              {needsSetup && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Confirm Password
                  </label>
                  <Input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                  />
                </div>
              )}

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting
                  ? 'Authenticating...'
                  : needsSetup
                    ? 'Claim Administrator Account'
                    : 'Sign In to NOC'}
              </Button>
            </form>
          )}
        </Panel>

        <p className="text-center text-xs text-slate-500 dark:text-slate-500">
          On-premise deployment · AES-256-GCM encrypted credential vault · Zero cloud dependencies
        </p>
      </div>
    </div>
  );
}
