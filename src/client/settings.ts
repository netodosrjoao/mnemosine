// Appearance settings: validation, application (CSS custom properties) and
// persistence (server file, mirrored in localStorage for a flash-free load).

import { loadSettings, storeSettings } from './api.ts';

export type Theme = 'system' | 'light' | 'dark';
export type FontFamily = 'serif' | 'sans' | 'mono';

export type Settings = {
  theme: Theme;
  /** Characters. */
  textWidth: number;
  /** Pixels. */
  fontSize: number;
  fontFamily: FontFamily;
  lineHeight: number;
};

export const NUMERIC_SETTINGS = ['textWidth', 'fontSize', 'lineHeight'] as const;
export type NumericSetting = (typeof NUMERIC_SETTINGS)[number];

export interface Limits {
  min: number;
  max: number;
  step: number;
}

export const DEFAULTS: Readonly<Settings> = Object.freeze({
  theme: 'system',
  textWidth: 70,
  fontSize: 18,
  fontFamily: 'serif',
  lineHeight: 1.7,
});

export const LIMITS: Readonly<Record<NumericSetting, Limits>> = Object.freeze({
  textWidth: { min: 50, max: 100, step: 1 },
  fontSize: { min: 14, max: 24, step: 1 },
  lineHeight: { min: 1.4, max: 2.0, step: 0.1 },
});

const THEMES: readonly Theme[] = ['system', 'light', 'dark'];

const FONT_STACKS: Readonly<Record<FontFamily, string>> = {
  serif: "Charter, 'Bitstream Charter', 'Sitka Text', Cambria, Georgia, serif",
  sans: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif",
  mono: "ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace",
};

// Read by public/theme-init.js before first paint; keep in sync.
const CACHE_KEY = 'mnemosine.appearance';

const isTheme = (value: unknown): value is Theme => THEMES.some((theme) => theme === value);

const isFontFamily = (value: unknown): value is FontFamily =>
  typeof value === 'string' && Object.hasOwn(FONT_STACKS, value);

const clamp = (value: unknown, { min, max }: Limits, fallback: number) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
};

/** Returns a complete, valid settings object from any (possibly partial) input. */
export function sanitize(raw: unknown = {}): Settings {
  const input: Partial<Record<keyof Settings, unknown>> =
    typeof raw === 'object' && raw !== null ? raw : {};
  return {
    theme: isTheme(input.theme) ? input.theme : DEFAULTS.theme,
    textWidth: Math.round(clamp(input.textWidth, LIMITS.textWidth, DEFAULTS.textWidth)),
    fontSize: Math.round(clamp(input.fontSize, LIMITS.fontSize, DEFAULTS.fontSize)),
    fontFamily: isFontFamily(input.fontFamily) ? input.fontFamily : DEFAULTS.fontFamily,
    lineHeight:
      Math.round(clamp(input.lineHeight, LIMITS.lineHeight, DEFAULTS.lineHeight) * 10) / 10,
  };
}

/** What public/theme-init.js applies before first paint. */
interface Appearance {
  theme: Theme;
  vars: Record<string, string>;
}

function toAppearance(settings: Settings): Appearance {
  return {
    theme: settings.theme,
    vars: {
      '--text-width': `${settings.textWidth}ch`,
      '--text-size': `${settings.fontSize}px`,
      '--text-font': FONT_STACKS[settings.fontFamily],
      '--text-line-height': String(settings.lineHeight),
    },
  };
}

/** Applies settings to the page and caches them for the next load. */
export function applySettings(settings: Settings): void {
  const appearance = toAppearance(settings);
  const root = document.documentElement;
  for (const [name, value] of Object.entries(appearance.vars)) root.style.setProperty(name, value);
  root.dataset.theme = appearance.theme;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(appearance));
  } catch {
    // Storage may be unavailable (private mode); the server copy still works.
  }
}

export async function fetchSettings(): Promise<Settings> {
  return sanitize(await loadSettings());
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Persists settings to the server, debounced while sliders are dragged. */
export function saveSettings(settings: Settings, onError: (error: unknown) => void): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    storeSettings(settings).catch(onError);
  }, 400);
}
