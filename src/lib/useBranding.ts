import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from './api';
import { useAppStore } from '../store/authStore';
import { isValidThemePreset, type ThemePresetId } from './themes';

export interface BusinessBranding {
  billing_title: string;
  isp_name: string;
  isp_address: string;
  isp_phone: string;
  isp_email: string;
  isp_logo_data_url: string;
  footer_text: string;
  default_theme: ThemePresetId;
}

export const DEFAULT_BRANDING: BusinessBranding = {
  billing_title: 'Khalifa Billing',
  isp_name: 'Khalifa Network',
  isp_address: 'Jl. Telekomunikasi No. 1, Indonesia',
  isp_phone: '0812-0000-0000',
  isp_email: 'billing@khalifanetwork.id',
  isp_logo_data_url: '',
  footer_text: 'Khalifa Network · Sistem Billing & Monitoring Jaringan',
  default_theme: 'light',
};

export function useBranding(): BusinessBranding {
  const token = useAppStore((s) => s.token);
  const syncServerDefaultTheme = useAppStore((s) => s.syncServerDefaultTheme);

  const { data } = useQuery({
    queryKey: [token ? 'billing-branding' : 'auth-branding'],
    queryFn: () =>
      apiFetch<Partial<BusinessBranding>>(token ? '/api/billing/branding' : '/api/auth/branding'),
    staleTime: 30_000,
  });

  const resolvedDefaultTheme: ThemePresetId = isValidThemePreset(data?.default_theme)
    ? data.default_theme
    : DEFAULT_BRANDING.default_theme;

  useEffect(() => {
    if (data?.default_theme && isValidThemePreset(data.default_theme)) {
      syncServerDefaultTheme(data.default_theme);
    }
  }, [data?.default_theme, syncServerDefaultTheme]);

  return {
    billing_title: data?.billing_title || DEFAULT_BRANDING.billing_title,
    isp_name: data?.isp_name || DEFAULT_BRANDING.isp_name,
    isp_address: data?.isp_address ?? DEFAULT_BRANDING.isp_address,
    isp_phone: data?.isp_phone ?? DEFAULT_BRANDING.isp_phone,
    isp_email: data?.isp_email ?? DEFAULT_BRANDING.isp_email,
    isp_logo_data_url: data?.isp_logo_data_url || '',
    footer_text: data?.footer_text ?? DEFAULT_BRANDING.footer_text,
    default_theme: resolvedDefaultTheme,
  };
}
