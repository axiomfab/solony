import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Built-in Antigravity (`agy`) theme seed presets and Onyx token tables
 * (aligned with `arthurcavallari/antigravity-sidecar-kit`).
 */
export const BUILT_IN_AGY_THEMES = Object.freeze({
  light: Object.freeze({
    'Default Light': Object.freeze({ background: '#F9F9F9', foregroundOverride: '#101010', primary: '#007acc' }),
    'Legacy Light': Object.freeze({ background: '#F9F9F9', foregroundOverride: '#101010', primary: '#007acc' }),
    'Onyx Light': Object.freeze({ background: '#FFFFFF', foregroundOverride: '#0A0A0C', primary: '#2F75C3' }),
    Catppuccin: Object.freeze({ background: '#EAECF0', foregroundOverride: '#4C4F69', primary: '#8839EF' }),
    'Gruvbox Material': Object.freeze({ background: '#f9f5d7', foregroundOverride: '#4f3829', primary: '#c35e0a' }),
    'One Light': Object.freeze({ background: '#F5F5F5', foregroundOverride: '#383A42', primary: '#4078F2' }),
    'Solarized Light': Object.freeze({ background: '#FAF4E5', foregroundOverride: '#435155', primary: '#CB4B16' })
  }),
  dark: Object.freeze({
    'Default Dark': Object.freeze({ background: '#101010', foregroundOverride: '#cccccc', primary: '#007acc' }),
    'Legacy Dark': Object.freeze({ background: '#101010', foregroundOverride: '#cccccc', primary: '#007acc' }),
    'Onyx Dark': Object.freeze({ background: '#070708', foregroundOverride: '#FFFFFF', primary: '#2F71E3' }),
    Catppuccin: Object.freeze({ background: '#24273A', foregroundOverride: '#CAD3F5', primary: '#C6A0F6' }),
    Dracula: Object.freeze({ background: '#282A36', foregroundOverride: '#F8F8F2', primary: '#BD93F9' }),
    'Gruvbox Material': Object.freeze({
      background: '#141617',
      foregroundOverride: '#d4be98',
      primary: '#e78a4e',
      primaryForegroundOverride: '#141617'
    }),
    Monokai: Object.freeze({ background: '#272822', foregroundOverride: '#F8F8F2', primary: '#F92672' }),
    'One Dark Pro': Object.freeze({ background: '#282C34', foregroundOverride: '#ABB2BF', primary: '#61AFEF' }),
    'Tokyo Night': Object.freeze({ background: '#1A1B26', foregroundOverride: '#A9B1D6', primary: '#7AA2F7' }),
    'Solarized Dark': Object.freeze({ background: '#002B36', foregroundOverride: '#93A1A1', primary: '#268BD2' }),
    Vesper: Object.freeze({ background: '#101010', foregroundOverride: '#FFFFFF', primary: '#FFC799' })
  })
});

export const ONYX_HOST_TOKENS = Object.freeze({
  light: Object.freeze({
    normal: Object.freeze({
      '--background': '#FFFFFF',
      '--foreground': '#0A0A0C',
      '--primary': '#2F75C3',
      '--primary-foreground': '#FFFFFF',
      '--shell': '#FAFAFA',
      '--content': '#FFFFFF',
      '--sidebar': '#FAFAFA',
      '--secondary': 'rgb(10 10 12 / 0.06)',
      '--secondary-foreground': '#3F3F46',
      '--muted': 'rgb(10 10 12 / 0.038)',
      '--muted-foreground': '#71717A',
      '--placeholder': '#8E8E95',
      '--card': '#FFFFFF',
      '--card-border': 'rgb(10 10 12 / 0.08)',
      '--border': 'rgb(10 10 12 / 0.065)',
      '--scrim': 'rgb(10 10 12 / 0.28)',
      '--onyx-raised': '#FFFFFF',
      '--onyx-selected': '#F4F4F5',
      '--accent': '#2F75C3',
      '--cta': '#2F75C3',
      '--cta-foreground': '#FFFFFF',
      '--link': '#2F75C3',
      '--error': '#d93838',
      '--warning': '#9a6700',
      '--success': '#3a7a26'
    }),
    high: Object.freeze({
      '--background': '#FFFFFF',
      '--foreground': '#000000',
      '--primary': '#2560A3',
      '--primary-foreground': '#FFFFFF',
      '--shell': '#F3F3F3',
      '--content': '#FFFFFF',
      '--sidebar': '#F3F3F3',
      '--secondary': 'rgb(10 10 12 / 0.095)',
      '--secondary-foreground': '#27272A',
      '--muted': 'rgb(10 10 12 / 0.06)',
      '--muted-foreground': '#52525B',
      '--placeholder': '#71717A',
      '--card': '#FFFFFF',
      '--card-border': 'rgb(10 10 12 / 0.14)',
      '--border': 'rgb(10 10 12 / 0.11)',
      '--scrim': 'rgb(10 10 12 / 0.38)',
      '--onyx-raised': '#FFFFFF',
      '--onyx-selected': '#ECECEF',
      '--accent': '#2560A3',
      '--cta': '#2560A3',
      '--cta-foreground': '#FFFFFF',
      '--link': '#2560A3',
      '--error': '#c92a2a',
      '--warning': '#8a5a00',
      '--success': '#1b6e22'
    })
  }),
  dark: Object.freeze({
    normal: Object.freeze({
      '--background': '#070708',
      '--foreground': '#FFFFFF',
      '--primary': '#2F71E3',
      '--primary-foreground': '#FFFFFF',
      '--shell': '#111114',
      '--content': '#070708',
      '--sidebar': '#111114',
      '--secondary': 'rgb(255 255 255 / 0.075)',
      '--secondary-foreground': '#BCBDC6',
      '--muted': 'rgb(255 255 255 / 0.042)',
      '--muted-foreground': '#87888F',
      '--placeholder': '#636470',
      '--card': '#131317',
      '--card-border': 'rgb(255 255 255 / 0.08)',
      '--border': 'rgb(255 255 255 / 0.06)',
      '--scrim': 'rgb(0 0 0 / 0.64)',
      '--onyx-raised': '#15151A',
      '--onyx-selected': '#1F1F24',
      '--accent': '#2F71E3',
      '--cta': '#2F71E3',
      '--cta-foreground': '#FFFFFF',
      '--link': '#6a9fcb',
      '--error': '#de5555',
      '--warning': '#f3c949',
      '--success': '#7aae66'
    }),
    high: Object.freeze({
      '--background': '#050507',
      '--foreground': '#FFFFFF',
      '--primary': '#2F71E3',
      '--primary-foreground': '#FFFFFF',
      '--shell': '#121216',
      '--content': '#050507',
      '--sidebar': '#121216',
      '--secondary': 'rgb(255 255 255 / 0.115)',
      '--secondary-foreground': '#EAEBF1',
      '--muted': 'rgb(255 255 255 / 0.068)',
      '--muted-foreground': '#A8A9B2',
      '--placeholder': '#888990',
      '--card': '#17171C',
      '--card-border': 'rgb(255 255 255 / 0.14)',
      '--border': 'rgb(255 255 255 / 0.11)',
      '--scrim': 'rgb(0 0 0 / 0.76)',
      '--onyx-raised': '#15151A',
      '--onyx-selected': '#1F1F24',
      '--accent': '#2F71E3',
      '--cta': '#2F71E3',
      '--cta-foreground': '#FFFFFF',
      '--link': '#7ab0dc',
      '--error': '#e56262',
      '--warning': '#f5d05b',
      '--success': '#86bc72'
    })
  })
});

function hslToRgb(hDeg, sPct, lPct) {
  const h = (((Number(hDeg) || 0) % 360) + 360) % 360;
  const s = Math.max(0, Math.min(100, Number(sPct) || 0)) / 100;
  const l = Math.max(0, Math.min(100, Number(lPct) || 0)) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) {
    r1 = c; g1 = x;
  } else if (h < 120) {
    r1 = x; g1 = c;
  } else if (h < 180) {
    g1 = c; b1 = x;
  } else if (h < 240) {
    g1 = x; b1 = c;
  } else if (h < 300) {
    r1 = x; b1 = c;
  } else {
    r1 = c; b1 = x;
  }
  return [
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255)
  ];
}

/**
 * Parses hex (`#rgb`, `#rrggbb`), `rgb()`, `rgba()`, `hsl()`, or `hsla()` strings into `[r, g, b]`.
 * @param {string} raw
 * @returns {[number, number, number] | null}
 */
export function parseCssColor(raw) {
  if (typeof raw !== 'string') {
    throw new TypeError('CRITICAL: raw CSS color must be a string.');
  }
  const s = raw.trim();
  if (!s) {
    throw new TypeError('CRITICAL: raw CSS color string must not be empty.');
  }
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*(?:,\s*|\s+)([\d.]+)\s*(?:,\s*|\s+)([\d.]+)(?:\s*(?:,|\/)\s*[\d.%]+)?\s*\)$/i);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  const hsl = s.match(/^hsla?\(\s*([+-]?[\d.]+)(?:deg)?\s*(?:,\s*|\s+)([\d.]+)%\s*(?:,\s*|\s+)([\d.]+)%(?:\s*(?:,|\/)\s*[\d.%]+)?\s*\)$/i);
  if (hsl) {
    return hslToRgb(hsl[1], hsl[2], hsl[3]);
  }
  return null;
}

/**
 * Computes WCAG relative sRGB luminance (`0..1`) from a CSS color string or `[r, g, b]` tuple.
 * @param {string | number[]} colorInput
 * @returns {number | null}
 */
export function computeRelativeLuminance(colorInput) {
  let rgb = null;
  if (typeof colorInput === 'string') {
    if (!colorInput.trim()) {
      throw new TypeError('CRITICAL: colorInput string must not be empty.');
    }
    rgb = parseCssColor(colorInput);
    if (!rgb) return null;
  } else if (Array.isArray(colorInput)) {
    if (colorInput.length < 3 || !colorInput.slice(0, 3).every((n) => typeof n === 'number' && Number.isFinite(n))) {
      throw new TypeError('CRITICAL: colorInput RGB array must contain 3 finite numbers.');
    }
    rgb = colorInput;
  } else {
    throw new TypeError('CRITICAL: colorInput must be a CSS color string or [r, g, b] array.');
  }
  const lin = rgb.slice(0, 3).map((v) => {
    const n = Math.max(0, Math.min(255, Number(v) || 0)) / 255;
    return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

/**
 * Normalizes Antigravity host font-size preferences (`'small'`, `'default'`, `'large'`, scale, or px).
 * @param {string | number | undefined | null} raw
 * @returns {{ fontSizePx: number, fontScale: number }}
 */
export function normalizeHostFontSize(raw) {
  if (raw !== undefined && raw !== null && typeof raw !== 'string' && typeof raw !== 'number') {
    throw new TypeError('CRITICAL: raw font size must be a string, number, null, or undefined.');
  }
  if (typeof raw === 'number' && !Number.isFinite(raw)) {
    throw new TypeError('CRITICAL: numeric font size must be finite.');
  }
  if (raw === undefined || raw === null || raw === '') {
    return { fontSizePx: 14, fontScale: 1 };
  }
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (!lower) return { fontSizePx: 14, fontScale: 1 };
    if (lower === 'small' || lower === 'sm') {
      return { fontSizePx: 12, fontScale: +(12 / 14).toFixed(6) };
    }
    if (lower === 'default' || lower === 'normal' || lower === 'md') {
      return { fontSizePx: 14, fontScale: 1 };
    }
    if (lower === 'large' || lower === 'lg') {
      return { fontSizePx: 16, fontScale: +(16 / 14).toFixed(6) };
    }
  }
  const num = Number(typeof raw === 'string' ? raw.replace(/px$/i, '').trim() : raw);
  if (!Number.isFinite(num) || num <= 0) {
    return { fontSizePx: 14, fontScale: 1 };
  }
  if (num < 4) {
    const clampedScale = Math.max(0.75, Math.min(1.5, num));
    const scale = +clampedScale.toFixed(6);
    return { fontSizePx: +(scale * 14).toFixed(2), fontScale: scale };
  }
  const clampedPx = Math.max(10.5, Math.min(21, num));
  const scale = +(clampedPx / 14).toFixed(6);
  return { fontSizePx: +clampedPx.toFixed(2), fontScale: scale };
}

function readJsonFileQuiet(filePath) {
  try {
    if (!filePath || !existsSync(filePath)) return null;
    const raw = readFileSync(filePath, 'utf8');
    if (!raw || raw.includes('\u0000')) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Resolves the initial Antigravity host theme tokens from `~/.gemini/config/config.json`
 * (or caller-supplied `userSettings`) so Solony hydrates the right Light/Dark/Preset tokens
 * immediately on page load before the first `theme-change` `postMessage` arrives.
 *
 * @param {{ configPath?: string, storagePath?: string, userSettings?: object }} [options={}]
 * @returns {{ theme: string, themeType: 'light' | 'dark', mode: 'light' | 'dark', contrast: 'normal' | 'high', isDark: boolean, luminance: number, fontSizePx: number, fontScale: number, cssVariables: Record<string, string> }}
 */
export function resolveHostTheme(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.configPath !== undefined && (typeof options.configPath !== 'string' || !options.configPath.trim())) {
    throw new TypeError('CRITICAL: options.configPath must be a non-empty string when provided.');
  }
  if (options.userSettings !== undefined && (!options.userSettings || typeof options.userSettings !== 'object' || Array.isArray(options.userSettings))) {
    throw new TypeError('CRITICAL: options.userSettings must be a plain object when provided.');
  }

  const home = homedir();
  const defaultConfigPath = join(home, '.gemini', 'config', 'config.json');
  const defaultStoragePath = join(home, '.gemini', 'antigravity', 'User', 'globalStorage', 'storage.json');

  let userSettings = options.userSettings || null;
  if (!userSettings) {
    const parsed = readJsonFileQuiet(options.configPath || defaultConfigPath);
    userSettings = (parsed && typeof parsed === 'object' ? (parsed.userSettings || parsed) : {}) || {};
  }
  const storageObj = options.storagePath !== null
    ? readJsonFileQuiet(typeof options.storagePath === 'string' ? options.storagePath : defaultStoragePath)
    : null;

  const rawMode = userSettings.themeMode ?? storageObj?.['theme-mode'];
  const isLight =
    rawMode === 1 ||
    rawMode === '1' ||
    rawMode === 'THEME_MODE_LIGHT' ||
    rawMode === 'light' ||
    rawMode === 'hcLight';
  const isDark = !isLight;
  const mode = isLight ? 'light' : 'dark';

  const rawContrast = userSettings.contrast ?? storageObj?.['jetski.contrast'] ?? 1;
  const highContrast =
    rawContrast === 2 ||
    rawContrast === '2' ||
    rawContrast === 'CONTRAST_HIGH' ||
    rawContrast === 'high' ||
    rawMode === 'hcDark' ||
    rawMode === 'hcLight';

  const storagePresetKey = isLight ? 'theme-preset-light' : 'theme-preset-dark';
  const rawStoragePreset = typeof storageObj?.[storagePresetKey] === 'string' ? storageObj[storagePresetKey].trim() : '';
  const mappedStoragePreset = (rawStoragePreset === 'Default' || rawStoragePreset === 'Default Light' || rawStoragePreset === 'Default Dark')
    ? (isLight ? 'Onyx Light' : 'Onyx Dark')
    : rawStoragePreset;

  const explicitPreset =
    userSettings.preset ||
    (isLight
      ? (userSettings.themePresetLight || userSettings['theme-preset-light'])
      : (userSettings.themePresetDark || userSettings['theme-preset-dark'])) ||
    mappedStoragePreset;

  const rawUserSeeds = (isLight ? userSettings.customThemeSeedsLight : userSettings.customThemeSeedsDark) || {};
  const hasCustomSeeds = Boolean(rawUserSeeds && typeof rawUserSeeds === 'object' && Object.keys(rawUserSeeds).length > 0);
  const presetTable = BUILT_IN_AGY_THEMES[mode] || {};
  const normalizedPresetName =
    explicitPreset === 'Onyx' || explicitPreset === 'onyx' || (!explicitPreset && !hasCustomSeeds)
      ? (isLight ? 'Onyx Light' : 'Onyx Dark')
      : explicitPreset;

  const isOnyx = (normalizedPresetName === 'Onyx Light' || normalizedPresetName === 'Onyx Dark') && !hasCustomSeeds;
  const onyxTokens = isOnyx ? ONYX_HOST_TOKENS[mode][highContrast ? 'high' : 'normal'] : null;
  const builtInSeeds = (normalizedPresetName && presetTable[normalizedPresetName]) || null;
  const mergedSeeds = { ...(builtInSeeds || {}), ...(rawUserSeeds || {}) };

  const defaultBg = isLight ? '#FFFFFF' : '#070708';
  const defaultFg = isLight ? '#0A0A0C' : '#FFFFFF';
  const defaultPri = isLight ? '#2F75C3' : '#2F71E3';

  const bg = onyxTokens ? onyxTokens['--background'] : (mergedSeeds.background || defaultBg);
  const fg = onyxTokens ? onyxTokens['--foreground'] : (mergedSeeds.foregroundOverride || mergedSeeds.foreground || defaultFg);
  const primary = onyxTokens ? onyxTokens['--primary'] : (mergedSeeds.primary || defaultPri);

  let primaryLum = null;
  let bgLum = isDark ? 0 : 1;
  try { primaryLum = computeRelativeLuminance(primary); } catch { primaryLum = null; }
  try {
    const parsedLum = computeRelativeLuminance(bg);
    if (parsedLum !== null) bgLum = parsedLum;
  } catch {
    bgLum = isDark ? 0 : 1;
  }

  const primaryFg = onyxTokens
    ? onyxTokens['--primary-foreground']
    : (mergedSeeds.primaryForegroundOverride || (primaryLum !== null && primaryLum > 0.5 ? '#0A0A0C' : '#FFFFFF'));

  const fontSans =
    userSettings['font.family'] ||
    userSettings.fontFamily ||
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const fontMono =
    userSettings['editor.font.family'] ||
    userSettings['editor.fontFamily'] ||
    userSettings.editorFontFamily ||
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

  const rawFontSize = userSettings['jetski.fontSize'] ?? userSettings.fontSize ?? storageObj?.['jetski.fontSize'] ?? 14;
  const { fontSizePx, fontScale } = normalizeHostFontSize(rawFontSize);

  const c = highContrast
    ? { borderPct: isLight ? '12%' : '11%', cardBorderPct: isLight ? '14%' : '13%', mutedPct: '6%', secPct: isLight ? '10%' : '12%' }
    : { borderPct: isLight ? '6.5%' : '6%', cardBorderPct: isLight ? '8%' : '8%', mutedPct: '4%', secPct: isLight ? '6%' : '7.5%' };

  const cssVariables = onyxTokens
    ? {
        ...onyxTokens,
        '--vscode-font-family': fontSans,
        '--editor-font-family': fontMono,
        '--font-size': `${fontSizePx}px`,
        '--app-font-scale': String(fontScale)
      }
    : {
        '--background': bg,
        '--foreground': fg,
        '--primary': primary,
        '--primary-foreground': primaryFg,
        '--shell': `color-mix(in srgb, ${fg} 3%, ${bg})`,
        '--content': bg,
        '--sidebar': `color-mix(in srgb, ${fg} 3%, ${bg})`,
        '--secondary': `color-mix(in srgb, ${fg} ${c.secPct}, transparent)`,
        '--secondary-foreground': `color-mix(in srgb, ${fg} 78%, ${bg})`,
        '--muted': `color-mix(in srgb, ${fg} ${c.mutedPct}, transparent)`,
        '--muted-foreground': `color-mix(in srgb, ${fg} 56%, ${bg})`,
        '--placeholder': `color-mix(in srgb, ${fg} 38%, ${bg})`,
        '--card': isLight ? '#FFFFFF' : `color-mix(in srgb, ${fg} 5%, ${bg})`,
        '--card-border': `color-mix(in srgb, ${fg} ${c.cardBorderPct}, transparent)`,
        '--border': `color-mix(in srgb, ${fg} ${c.borderPct}, transparent)`,
        '--scrim': isDark ? 'rgb(0 0 0 / 0.64)' : 'rgb(10 10 12 / 0.28)',
        '--onyx-raised': isLight ? '#FFFFFF' : `color-mix(in srgb, ${fg} 6%, ${bg})`,
        '--onyx-selected': `color-mix(in srgb, ${fg} 8%, ${bg})`,
        '--accent': primary,
        '--cta': primary,
        '--cta-foreground': primaryFg,
        '--link': primary,
        '--error': isDark ? '#de5555' : '#d93838',
        '--warning': isDark ? '#f3c949' : '#9a6700',
        '--success': isDark ? '#7aae66' : '#3a7a26',
        '--vscode-font-family': fontSans,
        '--editor-font-family': fontMono,
        '--font-size': `${fontSizePx}px`,
        '--app-font-scale': String(fontScale)
      };

  return {
    theme: normalizedPresetName || (isDark ? 'Onyx Dark' : 'Onyx Light'),
    themeType: mode,
    mode,
    contrast: highContrast ? 'high' : 'normal',
    isDark,
    luminance: bgLum,
    fontSizePx,
    fontScale,
    cssVariables
  };
}

/**
 * Serializes a resolved host theme payload into an inline synchronous bootstrap script
 * (`/ui/theme-init.js`) so `:root` variables and `data-theme` are set before first paint.
 *
 * @param {object} themePayload
 * @returns {string}
 */
export function formatInitialThemeBootScript(themePayload) {
  if (!themePayload || typeof themePayload !== 'object' || Array.isArray(themePayload)) {
    throw new TypeError('CRITICAL: themePayload must be a non-null plain object.');
  }
  if (!themePayload.cssVariables || typeof themePayload.cssVariables !== 'object' || Array.isArray(themePayload.cssVariables)) {
    throw new TypeError('CRITICAL: themePayload.cssVariables must be a plain object.');
  }
  const safePayload = {
    theme: typeof themePayload.theme === 'string' ? themePayload.theme : 'Onyx Dark',
    themeType: themePayload.mode === 'light' || themePayload.themeType === 'light' ? 'light' : 'dark',
    mode: themePayload.mode === 'light' || themePayload.themeType === 'light' ? 'light' : 'dark',
    contrast: themePayload.contrast === 'high' ? 'high' : 'normal',
    cssVariables: themePayload.cssVariables
  };
  return `(function(){var p=${JSON.stringify(safePayload)};window.__SOLONY_INITIAL_THEME__=p;var r=document.documentElement;if(!r)return;if(!r.dataset.theme){r.dataset.theme=p.mode;r.dataset.contrast=p.contrast;r.style.colorScheme=p.mode;var v=p.cssVariables||{};for(var k in v){if(Object.prototype.hasOwnProperty.call(v,k)&&k.indexOf('--')===0&&!r.style.getPropertyValue(k)){r.style.setProperty(k,v[k]);}}}})();\n`;
}
