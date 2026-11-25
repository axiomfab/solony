(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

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
  function parseCssColorRgb(raw) {
    if (typeof raw !== 'string') {
      throw new TypeError('CRITICAL: raw CSS color must be a string.');
    }
    const s = raw.trim();
    if (!s) {
      throw new TypeError('CRITICAL: raw CSS color must not be empty.');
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
   * Computes relative sRGB luminance (`0..1`) for light/dark theme detection.
   * @param {string | number[]} colorInput
   * @returns {number | null}
   */
  function computeColorLuminance(colorInput) {
    let rgb = null;
    if (typeof colorInput === 'string') {
      if (!colorInput.trim()) {
        throw new TypeError('CRITICAL: colorInput string must not be empty.');
      }
      rgb = parseCssColorRgb(colorInput);
      if (!rgb) return null;
    } else if (Array.isArray(colorInput)) {
      if (colorInput.length < 3 || !colorInput.slice(0, 3).every((n) => typeof n === 'number' && Number.isFinite(n))) {
        throw new TypeError('CRITICAL: colorInput array must contain 3 finite RGB numbers.');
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
   * Resolves `'light'` vs `'dark'` from a host `theme-change` payload or its `--background` luminance.
   * @param {object} payload
   * @param {Record<string, string>} [vars={}]
   * @returns {'light' | 'dark'}
   */
  function resolveThemeModeFromPayload(payload, vars = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new TypeError('CRITICAL: payload must be a non-null plain object.');
    }
    if (vars !== undefined && (!vars || typeof vars !== 'object' || Array.isArray(vars))) {
      throw new TypeError('CRITICAL: vars must be a plain object when provided.');
    }
    const rawExplicit = String(payload.themeType || payload.mode || payload.colorScheme || '').trim().toLowerCase();
    if (rawExplicit === 'light' || rawExplicit === 'hclight' || rawExplicit === 'theme_mode_light') {
      return 'light';
    }
    if (rawExplicit === 'dark' || rawExplicit === 'hcdark' || rawExplicit === 'theme_mode_dark') {
      return 'dark';
    }
    if (typeof payload.isDark === 'boolean') {
      return payload.isDark ? 'dark' : 'light';
    }
    const bgCandidate = vars['--background'] || vars['--content'] || vars['--cm-bg'] || '';
    if (typeof bgCandidate === 'string' && bgCandidate.trim()) {
      const lum = computeColorLuminance(bgCandidate);
      if (lum !== null) {
        return lum > 0.45 ? 'light' : 'dark';
      }
    }
    return 'dark';
  }

  /**
   * Applies an Antigravity `theme-change` payload onto `doc.documentElement` dynamically without reload.
   * @param {Document} doc
   * @param {object} payload
   * @returns {{ mode: 'light' | 'dark', contrast: 'normal' | 'high', appliedCount: number }}
   */
  function applyThemeChangePayload(doc, payload) {
    if (!doc || !doc.documentElement || !doc.documentElement.style || !doc.documentElement.dataset) {
      throw new TypeError('CRITICAL: A valid document with documentElement.style and dataset is required.');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new TypeError('CRITICAL: payload must be a non-null plain object.');
    }

    const vars = (payload.cssVariables && typeof payload.cssVariables === 'object' && !Array.isArray(payload.cssVariables))
      ? payload.cssVariables
      : ((payload.vars && typeof payload.vars === 'object' && !Array.isArray(payload.vars)) ? payload.vars : {});

    let appliedCount = 0;
    for (const [key, value] of Object.entries(vars)) {
      if (typeof key === 'string' && key.startsWith('--') && typeof value === 'string' && value.trim()) {
        doc.documentElement.style.setProperty(key, value);
        appliedCount += 1;
      }
    }

    const mode = resolveThemeModeFromPayload(payload, vars);
    doc.documentElement.dataset.theme = mode;
    doc.documentElement.style.colorScheme = mode;

    let contrast = doc.documentElement.dataset.contrast === 'high' ? 'high' : 'normal';
    if (payload.contrast === 'high' || payload.contrast === 2 || payload.highContrast === true) {
      contrast = 'high';
    } else if (payload.contrast === 'normal' || payload.contrast === 1 || payload.highContrast === false) {
      contrast = 'normal';
    }
    doc.documentElement.dataset.contrast = contrast;

    return { mode, contrast, appliedCount };
  }

  /**
   * Registers a `window.addEventListener('message', ...)` listener for Antigravity `theme-change` events.
   * @param {Window} win
   * @param {Document} doc
   * @param {(res: { mode: 'light' | 'dark', contrast: 'normal' | 'high', appliedCount: number }) => void} [onThemeChange]
   * @returns {() => void}
   */
  function installThemeMessageListener(win, doc, onThemeChange) {
    if (!win || typeof win.addEventListener !== 'function' || typeof win.removeEventListener !== 'function') {
      throw new TypeError('CRITICAL: win must support addEventListener and removeEventListener.');
    }
    if (!doc || !doc.documentElement || !doc.documentElement.style || !doc.documentElement.dataset) {
      throw new TypeError('CRITICAL: doc must provide documentElement.style and dataset.');
    }
    if (onThemeChange !== undefined && typeof onThemeChange !== 'function') {
      throw new TypeError('CRITICAL: onThemeChange must be a function when provided.');
    }

    const handler = (event) => {
      const data = event && event.data;
      if (!data || typeof data !== 'object' || data.type !== 'theme-change') return;
      const payload = (data.payload && typeof data.payload === 'object' && !Array.isArray(data.payload))
        ? data.payload
        : data;
      const result = applyThemeChangePayload(doc, payload);
      if (typeof onThemeChange === 'function') {
        onThemeChange(result);
      }
    };

    win.addEventListener('message', handler);
    return () => {
      win.removeEventListener('message', handler);
    };
  }

  if (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    document.documentElement &&
    document.documentElement.style &&
    document.documentElement.dataset
  ) {
    if (!document.documentElement.dataset.theme) {
      const bgInline = document.documentElement.style.getPropertyValue('--background');
      const initialMode = bgInline ? resolveThemeModeFromPayload({}, { '--background': bgInline }) : 'dark';
      document.documentElement.dataset.theme = initialMode;
      document.documentElement.style.colorScheme = initialMode;
    }
    installThemeMessageListener(window, document);
  }

  root.SolonyThemeBridge = {
    parseCssColorRgb,
    computeColorLuminance,
    resolveThemeModeFromPayload,
    applyThemeChangePayload,
    installThemeMessageListener
  };
})();
