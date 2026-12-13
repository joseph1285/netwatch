export type ThemePresetId =
  | 'light'
  | 'soft-pro'
  | 'sage-breeze'
  | 'ocean-calm'
  | 'warm-sand'
  | 'dark'
  | 'nordic-night';

export interface ThemePresetMeta {
  id: ThemePresetId;
  name: string;
  description: string;
  mode: 'light' | 'dark';
  swatches: {
    canvas: string;
    surface: string;
    primary: string;
    ink: string;
    header?: string;
  };
}

export const THEME_CATALOG: ThemePresetMeta[] = [
  {
    id: 'soft-pro',
    name: 'Soft Pro Violet',
    description: 'Header ungu cerah dengan kanvas abu-abu sejuk & kartu putih bersih ala Soft Pro',
    mode: 'light',
    swatches: {
      canvas: '#F2F4F8',
      surface: '#FFFFFF',
      primary: '#7C3AED',
      ink: '#2D3340',
      header: '#7C3AED',
    },
  },
  {
    id: 'sage-breeze',
    name: 'Sage Mint',
    description: 'Hijau sage lembut dan sejuk di mata untuk pemantauan jangka panjang',
    mode: 'light',
    swatches: {
      canvas: '#F1F7F3',
      surface: '#FAFEFB',
      primary: '#0D9488',
      ink: '#172B22',
    },
  },
  {
    id: 'ocean-calm',
    name: 'Biru Samudra',
    description: 'Nuansa biru langit jernih dan tenang dengan kontras yang nyaman',
    mode: 'light',
    swatches: {
      canvas: '#EFF5FA',
      surface: '#FCFEFF',
      primary: '#0284C7',
      ink: '#152538',
    },
  },
  {
    id: 'warm-sand',
    name: 'Kertas Hangat',
    description: 'Krem hangat anti-silau yang mengurangi kelelahan cahaya biru',
    mode: 'light',
    swatches: {
      canvas: '#F6F2E9',
      surface: '#FEFCF7',
      primary: '#2F855A',
      ink: '#2B241D',
    },
  },
  {
    id: 'light',
    name: 'Terang Klasik',
    description: 'Tema bawaan NetWatch bernuansa ungu cerah dan bersih',
    mode: 'light',
    swatches: {
      canvas: '#F7F5FA',
      surface: '#FFFFFF',
      primary: '#9333EA',
      ink: '#241B32',
    },
  },
  {
    id: 'nordic-night',
    name: 'Malam Samudra',
    description: 'Mode gelap biru-slate lembut dengan aksen teal yang nyaman di malam hari',
    mode: 'dark',
    swatches: {
      canvas: '#0B131E',
      surface: '#121D2E',
      primary: '#14B8A6',
      ink: '#EAF2FA',
    },
  },
  {
    id: 'dark',
    name: 'Malam Violet',
    description: 'Mode gelap klasik NetWatch dengan kontras ungu malam',
    mode: 'dark',
    swatches: {
      canvas: '#100C18',
      surface: '#181226',
      primary: '#9333EA',
      ink: '#F4EFFA',
    },
  },
];

const VALID_THEME_SET = new Set<string>(THEME_CATALOG.map((t) => t.id));

export function isValidThemePreset(val: unknown): val is ThemePresetId {
  return typeof val === 'string' && VALID_THEME_SET.has(val);
}

export function getThemeMeta(id: ThemePresetId): ThemePresetMeta {
  return THEME_CATALOG.find((t) => t.id === id) || THEME_CATALOG.find((t) => t.id === 'light')!;
}

export function getThemeMode(id: ThemePresetId): 'light' | 'dark' {
  return getThemeMeta(id).mode;
}
