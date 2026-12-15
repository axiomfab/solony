import fs from 'node:fs';
import path from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import '../sidecars/solony-panel/ui/theme-bridge.js';
import '../sidecars/solony-panel/ui/primitives.js';
import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/modals.js';

import {
  BUILT_IN_AGY_THEMES,
  ONYX_HOST_TOKENS,
  parseCssColor,
  computeRelativeLuminance,
  normalizeHostFontSize,
  resolveHostTheme,
  formatInitialThemeBootScript
} from '../src/core/solony-core.mjs';

const {
  parseCssColorRgb,
  computeColorLuminance,
  resolveThemeModeFromPayload,
  applyThemeChangePayload,
  installThemeMessageListener
} = globalThis.SolonyThemeBridge;

const {
  getFocusableModalElements,
  openAccessibleDialog,
  closeAccessibleDialog,
  clampFloatingElementToViewport,
  navigateMenuKeydown,
  showTooltipForTarget,
  hideTooltip,
  mountDelegatedTooltips,
  showErrorToast,
  dismissToast
} = globalThis.SolonyPrimitives;

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cls) => cls.forEach((c) => set.add(c)),
    remove: (...cls) => cls.forEach((c) => set.delete(c)),
    contains: (c) => set.has(c),
    toggle: (c, force) => {
      const next = force !== undefined ? Boolean(force) : !set.has(c);
      if (next) set.add(c); else set.delete(c);
      return next;
    },
    toArray: () => Array.from(set)
  };
}

function createMockStyle() {
  const map = new Map();
  return {
    colorScheme: '',
    left: '',
    top: '',
    maxHeight: '',
    setProperty: (k, v) => map.set(k, String(v)),
    getPropertyValue: (k) => map.get(k) || '',
    entries: () => Object.fromEntries(map.entries())
  };
}

// ===========================================================================
// 1. Core Host Theme Resolution (`src/core/host-theme.mjs`)
// ===========================================================================

test('parseCssColor & computeRelativeLuminance (#152) - Happy Path & Failure Paths', () => {
  assert.deepEqual(parseCssColor('#fff'), [255, 255, 255]);
  assert.deepEqual(parseCssColor('#070708'), [7, 7, 8]);
  assert.deepEqual(parseCssColor('rgb(47, 117, 195)'), [47, 117, 195]);
  assert.deepEqual(parseCssColor('rgb(10 10 12 / 0.08)'), [10, 10, 12]);
  assert.deepEqual(parseCssColor('hsl(0, 100%, 50%)'), [255, 0, 0]);
  assert.equal(parseCssColor('var(--background)'), null);

  const whiteLum = computeRelativeLuminance('#FFFFFF');
  const darkLum = computeRelativeLuminance('#070708');
  const tupleLum = computeRelativeLuminance([255, 255, 255]);
  assert.ok(whiteLum > 0.99);
  assert.ok(darkLum < 0.01);
  assert.equal(whiteLum, tupleLum);
  assert.equal(computeRelativeLuminance('var(--unknown)'), null);

  // Failure paths (2+ per exported function)
  assert.throws(() => parseCssColor(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => parseCssColor('   '), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => computeRelativeLuminance(''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => computeRelativeLuminance([255, 10]), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => computeRelativeLuminance({}), { name: 'TypeError', message: /CRITICAL:/ });
});

test('normalizeHostFontSize, resolveHostTheme & formatInitialThemeBootScript (#152) - Happy Path & Failure Paths', () => {
  assert.ok(BUILT_IN_AGY_THEMES.light['Onyx Light']);
  assert.ok(BUILT_IN_AGY_THEMES.dark.Dracula);
  assert.equal(ONYX_HOST_TOKENS.light.normal['--background'], '#FFFFFF');
  assert.equal(ONYX_HOST_TOKENS.dark.normal['--background'], '#070708');

  assert.deepEqual(normalizeHostFontSize('default'), { fontSizePx: 14, fontScale: 1 });
  assert.deepEqual(normalizeHostFontSize('small'), { fontSizePx: 12, fontScale: +(12 / 14).toFixed(6) });
  assert.deepEqual(normalizeHostFontSize('large'), { fontSizePx: 16, fontScale: +(16 / 14).toFixed(6) });
  assert.deepEqual(normalizeHostFontSize(1.25), { fontSizePx: 17.5, fontScale: 1.25 });
  assert.deepEqual(normalizeHostFontSize('15px'), { fontSizePx: 15, fontScale: +(15 / 14).toFixed(6) });

  // Resolve Onyx Light High-Contrast from temp config.json
  const dir = mkdtempSync(join(tmpdir(), 'solony-theme-test-'));
  try {
    const cfgPath = join(dir, 'config.json');
    writeFileSync(cfgPath, JSON.stringify({
      userSettings: {
        themeMode: 'THEME_MODE_LIGHT',
        contrast: 'CONTRAST_HIGH',
        themePresetLight: 'Onyx Light',
        'jetski.fontSize': 'large'
      }
    }));
    const lightHc = resolveHostTheme({ configPath: cfgPath, storagePath: join(dir, 'missing.json') });
    assert.equal(lightHc.mode, 'light');
    assert.equal(lightHc.isDark, false);
    assert.equal(lightHc.contrast, 'high');
    assert.equal(lightHc.theme, 'Onyx Light');
    assert.equal(lightHc.cssVariables['--background'], '#FFFFFF');
    assert.equal(lightHc.cssVariables['--foreground'], '#000000');

    // Resolve Dracula Dark preset via userSettings override
    const dracula = resolveHostTheme({
      userSettings: {
        themeMode: 'dark',
        preset: 'Dracula'
      },
      storagePath: join(dir, 'missing.json')
    });
    assert.equal(dracula.mode, 'dark');
    assert.equal(dracula.isDark, true);
    assert.equal(dracula.theme, 'Dracula');
    assert.equal(dracula.cssVariables['--background'], '#282A36');
    assert.equal(dracula.cssVariables['--primary'], '#BD93F9');

    // Format boot script
    const bootJs = formatInitialThemeBootScript(lightHc);
    assert.match(bootJs, /window\.__SOLONY_INITIAL_THEME__/);
    assert.match(bootJs, /"mode":"light"/);
    assert.match(bootJs, /"contrast":"high"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // Failure paths (2+ per exported function)
  assert.throws(() => normalizeHostFontSize({}), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => normalizeHostFontSize(Number.NaN), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveHostTheme(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveHostTheme({ configPath: '' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveHostTheme({ userSettings: [] }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => formatInitialThemeBootScript(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => formatInitialThemeBootScript({ cssVariables: null }), { name: 'TypeError', message: /CRITICAL:/ });
});

// ===========================================================================
// 2. Runtime Host Theme Bridge (`sidecars/solony-panel/ui/theme-bridge.js`)
// ===========================================================================

test('SolonyThemeBridge (#152) - Happy Path & Failure Paths: switches dark -> light -> high-contrast dynamically via postMessage without reload', () => {
  assert.deepEqual(parseCssColorRgb('#ffffff'), [255, 255, 255]);
  assert.ok(computeColorLuminance('#ffffff') > 0.99);
  assert.ok(computeColorLuminance('#121212') < 0.05);

  assert.equal(resolveThemeModeFromPayload({ themeType: 'light' }, {}), 'light');
  assert.equal(resolveThemeModeFromPayload({}, { '--background': '#FAF4E5' }), 'light');
  assert.equal(resolveThemeModeFromPayload({}, { '--background': '#1A1B26' }), 'dark');

  const style = createMockStyle();
  const doc = {
    documentElement: {
      style,
      dataset: {}
    }
  };
  const listeners = new Map();
  const win = {
    addEventListener: (ev, fn) => listeners.set(ev, fn),
    removeEventListener: (ev, fn) => {
      if (listeners.get(ev) === fn) listeners.delete(ev);
    }
  };

  const eventsSeen = [];
  const detach = installThemeMessageListener(win, doc, (res) => eventsSeen.push(res));
  assert.equal(typeof listeners.get('message'), 'function');

  // Non-theme messages are ignored
  listeners.get('message')({ data: { type: 'other-event' } });
  assert.equal(eventsSeen.length, 0);

  // Switch to Onyx Light dynamically
  listeners.get('message')({
    data: {
      type: 'theme-change',
      payload: {
        themeType: 'light',
        contrast: 'normal',
        cssVariables: {
          '--background': '#FFFFFF',
          '--foreground': '#0A0A0C',
          '--accent': '#2F75C3'
        }
      }
    }
  });
  assert.equal(doc.documentElement.dataset.theme, 'light');
  assert.equal(doc.documentElement.dataset.contrast, 'normal');
  assert.equal(style.colorScheme, 'light');
  assert.equal(style.getPropertyValue('--background'), '#FFFFFF');
  assert.equal(eventsSeen.length, 1);

  // Switch to Dark High-Contrast inferred from luminance
  listeners.get('message')({
    data: {
      type: 'theme-change',
      highContrast: true,
      vars: {
        '--background': '#050507',
        '--foreground': '#FFFFFF'
      }
    }
  });
  assert.equal(doc.documentElement.dataset.theme, 'dark');
  assert.equal(doc.documentElement.dataset.contrast, 'high');
  assert.equal(style.colorScheme, 'dark');
  assert.equal(eventsSeen.length, 2);

  detach();
  assert.equal(listeners.has('message'), false);

  // Failure paths (2+ per exported function)
  assert.throws(() => parseCssColorRgb(123), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => parseCssColorRgb(''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => computeColorLuminance(''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => computeColorLuminance([1]), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveThemeModeFromPayload(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveThemeModeFromPayload({}, []), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => applyThemeChangePayload(null, {}), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => applyThemeChangePayload(doc, null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => installThemeMessageListener(null, doc), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => installThemeMessageListener(win, null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => installThemeMessageListener(win, doc, 'bad'), { name: 'TypeError', message: /CRITICAL:/ });
});

// ===========================================================================
// 3. Shared Accessible UI Primitives (`sidecars/solony-panel/ui/primitives.js`)
// ===========================================================================

test('SolonyDialog: getFocusableModalElements, openAccessibleDialog & closeAccessibleDialog (#152) - Happy Path & Failure Paths', () => {
  let focusedEl = null;
  const triggerBtn = { id: 'trigger-btn', isConnected: true, focus() { focusedEl = this; } };
  const textInput = { id: 'inp-title', tagName: 'INPUT', disabled: false, hidden: false, classList: makeClassList(), focus() { focusedEl = this; } };
  const hiddenInput = { id: 'inp-hidden', tagName: 'INPUT', disabled: false, hidden: true, classList: makeClassList(['hidden']), focus() { focusedEl = this; } };
  const cancelBtn = { id: 'modal-cancel', tagName: 'BUTTON', disabled: false, hidden: false, classList: makeClassList(), focus() { focusedEl = this; } };
  const confirmBtn = { id: 'modal-confirm', tagName: 'BUTTON', disabled: false, hidden: false, classList: makeClassList(), focus() { focusedEl = this; } };

  const cardAttrs = new Map();
  const cardEl = {
    classList: makeClassList(['modal-card']),
    setAttribute: (k, v) => cardAttrs.set(k, v),
    contains: (el) => [textInput, cancelBtn, confirmBtn].includes(el),
    querySelectorAll: () => [textInput, hiddenInput, cancelBtn, confirmBtn]
  };
  const overlayEl = {
    classList: makeClassList(['modal-overlay']),
    setAttribute: () => {}
  };

  let keydownHandler = null;
  const doc = {
    get activeElement() { return focusedEl; },
    addEventListener: (ev, fn) => { if (ev === 'keydown') keydownHandler = fn; },
    removeEventListener: (ev, fn) => { if (ev === 'keydown' && keydownHandler === fn) keydownHandler = null; },
    getElementById: (id) => {
      if (id === 'modal-overlay') return overlayEl;
      if (id === 'modal-confirm') return confirmBtn;
      return null;
    },
    querySelector: (sel) => {
      if (sel === '.modal-card') return cardEl;
      return textInput;
    }
  };

  focusedEl = triggerBtn;
  const focusables = getFocusableModalElements(cardEl);
  assert.equal(focusables.length, 3);

  let escaped = false;
  let locked = false;
  openAccessibleDialog(doc, {
    onEscape: () => { escaped = true; },
    isLocked: () => locked
  });
  assert.equal(cardAttrs.get('role'), 'dialog');
  assert.equal(cardAttrs.get('aria-modal'), 'true');
  assert.equal(focusedEl, textInput);

  // Tab wraps from last -> first; Shift+Tab wraps from first -> last
  focusedEl = confirmBtn;
  keydownHandler({ key: 'Tab', shiftKey: false, preventDefault() {} });
  assert.equal(focusedEl, textInput);

  keydownHandler({ key: 'Tab', shiftKey: true, preventDefault() {} });
  assert.equal(focusedEl, confirmBtn);

  // Escape respects isLocked, then fires onEscape when unlocked
  locked = true;
  keydownHandler({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(escaped, false);
  locked = false;
  keydownHandler({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(escaped, true);

  // Closing restores focus to triggerBtn and removes keydown listener
  const restored = closeAccessibleDialog(doc);
  assert.equal(restored, triggerBtn);
  assert.equal(focusedEl, triggerBtn);
  assert.equal(keydownHandler, null);

  // Failure paths (2+ per exported function)
  assert.throws(() => getFocusableModalElements(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => getFocusableModalElements({}), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => openAccessibleDialog(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => openAccessibleDialog(doc, { onEscape: 'bad' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => openAccessibleDialog({ getElementById: () => null }), { name: 'Error', message: /CRITICAL:/ });
  assert.throws(() => closeAccessibleDialog(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => closeAccessibleDialog({}), { name: 'TypeError', message: /CRITICAL:/ });
});

test('SolonyPopover & Roving Menu Focus: clampFloatingElementToViewport & navigateMenuKeydown (#152) - Happy Path & Failure Paths', () => {
  const menuEl = {
    classList: makeClassList(),
    style: { maxHeight: '' },
    getBoundingClientRect: () => ({ top: 440, bottom: 620, left: 260, right: 440 })
  };

  const clamped = clampFloatingElementToViewport(menuEl, { width: 400, height: 500 });
  assert.equal(clamped.opensUp, true);
  assert.equal(clamped.opensLeft, true);
  assert.equal(menuEl.classList.contains('opens-up'), true);
  assert.equal(menuEl.classList.contains('opens-left'), true);
  assert.match(menuEl.style.maxHeight, /^\d+px$/);

  let activeItem = null;
  const itemA = { disabled: false, hidden: false, classList: makeClassList(), focus() { activeItem = this; } };
  const itemDisabled = { disabled: true, hidden: false, classList: makeClassList(), focus() { activeItem = this; } };
  const itemB = { disabled: false, hidden: false, classList: makeClassList(), focus() { activeItem = this; } };
  const navMenu = {
    ownerDocument: { get activeElement() { return activeItem; } },
    querySelectorAll: () => [itemA, itemDisabled, itemB]
  };

  assert.equal(navigateMenuKeydown(navMenu, { key: 'ArrowDown', preventDefault() {} }), itemA);
  assert.equal(navigateMenuKeydown(navMenu, { key: 'ArrowDown', preventDefault() {} }), itemB);
  assert.equal(navigateMenuKeydown(navMenu, { key: 'ArrowDown', preventDefault() {} }), itemA);
  assert.equal(navigateMenuKeydown(navMenu, { key: 'ArrowUp', preventDefault() {} }), itemB);
  assert.equal(navigateMenuKeydown(navMenu, { key: 'Home', preventDefault() {} }), itemA);
  assert.equal(navigateMenuKeydown(navMenu, { key: 'End', preventDefault() {} }), itemB);
  assert.equal(navigateMenuKeydown(navMenu, { key: 'Enter' }), null);

  // Failure paths (2+ per exported function)
  assert.throws(() => clampFloatingElementToViewport(null, { width: 400, height: 500 }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => clampFloatingElementToViewport(menuEl, { width: 0, height: 500 }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => navigateMenuKeydown(null, { key: 'ArrowDown' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => navigateMenuKeydown(navMenu, null), { name: 'TypeError', message: /CRITICAL:/ });
});

test('SolonyTooltip & SolonyToast (#152) - Happy Path & Failure Paths', () => {
  const byId = new Map();
  const makeEl = (tag) => {
    const attrs = new Map();
    const children = [];
    return {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      innerHTML: '',
      style: createMockStyle(),
      classList: makeClassList(),
      children,
      setAttribute: (k, v) => attrs.set(k, v),
      getAttribute: (k) => attrs.get(k) || null,
      removeAttribute: (k) => attrs.delete(k),
      appendChild: (ch) => {
        children.push(ch);
        if (ch.id) byId.set(ch.id, ch);
      },
      getBoundingClientRect: () => ({ left: 100, right: 140, top: 80, bottom: 106, width: 140, height: 26 })
    };
  };

  const docListeners = new Map();
  const doc = {
    body: {
      appendChild: (el) => {
        if (el.id) byId.set(el.id, el);
      }
    },
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => byId.get(id) || null,
    addEventListener: (ev, fn) => docListeners.set(ev, fn),
    removeEventListener: (ev, fn) => {
      if (docListeners.get(ev) === fn) docListeners.delete(ev);
    }
  };

  const targetBtn = makeEl('button');
  targetBtn.setAttribute('title', 'Artifacts (2):\n• DESIGN.md\n• ui-mockups.md');
  targetBtn.closest = () => targetBtn;
  targetBtn.matches = () => true;

  const tipEl = showTooltipForTarget(doc, targetBtn, 'Artifacts (2)', { width: 400, height: 600 });
  assert.equal(tipEl.id, 'solony-tooltip');
  assert.equal(tipEl.classList.contains('hidden'), false);
  assert.equal(targetBtn.getAttribute('aria-describedby'), 'solony-tooltip');
  assert.equal(hideTooltip(doc), true);
  assert.equal(tipEl.classList.contains('hidden'), true);

  // Delegated focusin promotes title -> data-sol-tooltip and Escape dismisses
  const unmountTips = mountDelegatedTooltips(doc);
  docListeners.get('focusin')({ target: targetBtn });
  assert.equal(targetBtn.getAttribute('title'), null);
  assert.match(targetBtn.getAttribute('data-sol-tooltip'), /DESIGN\.md/);
  assert.equal(tipEl.classList.contains('hidden'), false);
  docListeners.get('keydown')({ key: 'Escape' });
  assert.equal(tipEl.classList.contains('hidden'), true);

  // #155: Suppresses delegated tooltip when trigger has aria-expanded="true" or is inside .is-open
  targetBtn.setAttribute('aria-expanded', 'true');
  docListeners.get('focusin')({ target: targetBtn });
  assert.equal(tipEl.classList.contains('hidden'), true);
  targetBtn.setAttribute('aria-expanded', 'false');
  targetBtn.classList.add('is-open');
  docListeners.get('focusin')({ target: targetBtn });
  assert.equal(tipEl.classList.contains('hidden'), true);
  targetBtn.classList.remove('is-open');
  unmountTips();

  // Error toast with Retry & Dismiss
  let retried = false;
  const toastEl = showErrorToast(doc, {
    message: 'CRITICAL: Failed to update priority for #152',
    onRetry: () => { retried = true; },
    durationMs: 0
  });
  assert.equal(toastEl.id, 'solony-toast');
  assert.equal(toastEl.classList.contains('hidden'), false);
  assert.equal(toastEl.children[0].textContent, 'Failed to update priority for #152');
  toastEl.children[1].onclick();
  assert.equal(retried, true);
  assert.equal(toastEl.classList.contains('hidden'), true);
  assert.equal(dismissToast(doc), true);

  // Failure paths (2+ per exported function)
  assert.throws(() => showTooltipForTarget(null, targetBtn, 'Tip'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => showTooltipForTarget(doc, null, 'Tip'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => showTooltipForTarget(doc, targetBtn, '   '), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => hideTooltip(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => hideTooltip({}), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => mountDelegatedTooltips(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => mountDelegatedTooltips({ getElementById: () => null }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => showErrorToast(null, { message: 'Err' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => showErrorToast(doc, { message: '' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => showErrorToast(doc, { message: 'Err', onRetry: 'bad' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => dismissToast(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => dismissToast({}), { name: 'TypeError', message: /CRITICAL:/ });
});

// ===========================================================================
// 4. Static CSS & Approved Refinement Invariants (#152)
// ===========================================================================

test('Approved Phase 2 UI Refinements (#152): zero legacy dark hexes, no strikethrough on closed items, distinct P2 vs P3, unfilled startup border, 3px left worker bar, and unified error/archiving tones', () => {
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  const tabsCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/tabs.css'), 'utf8');
  const indexHtml = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/index.html'), 'utf8');
  const serverMjs = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8');

  // 1. Zero legacy dark-only hexes in styles.css or tabs.css
  const legacyDarkHexes = /#(080d11|0f172a|0b1120|161d2e|0d1512|13130d|160d0e)\b/i;
  assert.doesNotMatch(stylesCss, legacyDarkHexes);
  assert.doesNotMatch(tabsCss, legacyDarkHexes);

  // 2. Issue titles remain un-struck on closed items, while closed issue-number pills use subtle strikethrough (#185)
  assert.match(stylesCss, /\.roadmap-row\.is-shipped \.roadmap-title,[\s\S]*?text-decoration:\s*none;/s);
  assert.match(stylesCss, /a\.inline-pill-link\.is-closed,\s*\.inline-pill\.is-closed:not\(\.issue-bundle-pill\)\s*\{[^}]*text-decoration:\s*line-through;/s);
  assert.doesNotMatch(tabsCss, /text-decoration:\s*line-through/i);

  // 3. Distinct P2 (amber --sol-status-warning) vs P3 (neutral slate --sol-bg-muted / --sol-text-secondary)
  assert.match(stylesCss, /\.issue-priority-badge\.is-p2\s*\{[^}]*color:\s*var\(--sol-status-warning\);/s);
  assert.match(stylesCss, /\.issue-priority-badge\.is-p3\s*\{[^}]*color:\s*var\(--sol-text-secondary\);/s);

  // 4. Top-left .brand-logo removed; 48px startup SLNY logo uses unified AxiomFab red/gray badge (#203)
  assert.doesNotMatch(indexHtml, /class="brand-logo"/);
  assert.match(indexHtml, /<rect class="sol-logo-border-rect"[^>]*rx="28"[^>]*fill="url\(#solonyLoadBg\)"[^>]*stroke="url\(#solonyLoadRim\)"/);
  const startupHtml = globalThis.SolonyCards.renderStartupLoadingView({ phase: 'connecting' });
  assert.match(startupHtml, /<rect class="sol-logo-border-rect"[^>]*rx="28"[^>]*fill="url\(#solonyLoadBg\)"[^>]*stroke="url\(#solonyLoadRim\)"/);

  // 5. Archiving worker colors 100% + loading bar blue (--sol-accent); error narrative files inherit red
  assert.match(stylesCss, /\.project-card\.is-archiving:not\(\.is-stalled\)\s+\.card-inline-progress\s+\.card-progress-pct[\s\S]*?color:\s*var\(--sol-accent\);/);
  assert.match(stylesCss, /\.project-card\.is-archiving:not\(\.is-stalled\)\s+\.card-inline-progress\s+\.card-progress-fill\s*\{\s*background:\s*var\(--sol-accent\);/s);
  assert.match(stylesCss, /\.card-narrative\.is-archive-error\s+\.narrative-file[\s\S]*?color:\s*inherit;/);

  // 6. Server exposes /api/theme, /ui/theme-init.js, /ui/theme-bridge.js, and /ui/primitives.js
  assert.match(serverMjs, /app\.api\('\/api\/theme'/);
  assert.match(serverMjs, /app\.page\('\/ui\/theme-init\.js'/);
  assert.match(serverMjs, /app\.page\('\/ui\/theme-bridge\.js'/);
  assert.match(serverMjs, /app\.page\('\/ui\/primitives\.js'/);
});
