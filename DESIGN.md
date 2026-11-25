# Solony Design System Specification (`DESIGN.md`)

> **Purpose:** Persistent design system and architecture specification for the Solony Antigravity (`agy`) sidecar panel (`sidecars/solony-panel/`).
> **Guiding Principle:** Solony should look and feel **indistinguishable from a native Antigravity panel** across every `agy` theme (Light, Dark, High-Contrast, Onyx, Catppuccin, Dracula, Gruvbox, Tokyo Night, Solarized, One Dark/Light, Vesper, and custom user seeds) — with restrained semantic status accents, crisp typography, zero decorative slop, and accessible shared primitives.

---

## 1. Native `agy` Theme Inheritance Architecture

### 1.1 How Antigravity Delivers Host Themes Today
Inspection of `sidecar_sdk/preload.js` (lines 53–99) and `arthurcavallari/antigravity-sidecar-kit` (`lib/theme.mjs`, `lib/theme-presets.mjs`) shows two complementary channels:

1. **Live Host `postMessage` (`theme-change`):**
   - Antigravity's host window sends `{ type: 'theme-change', payload: { cssVariables: { ... }, themeType?: 'light'|'dark', mode?: 'light'|'dark', contrast?: 'normal'|'high' } }`.
   - `preload.js` applies every key in `payload.cssVariables` directly onto `document.documentElement.style` (`--background`, `--foreground`, `--primary`, `--primary-foreground`, `--shell`, `--content`, `--sidebar`, `--card`, `--card-border`, `--border`, `--muted`, `--muted-foreground`, `--secondary`, `--secondary-foreground`, `--placeholder`, `--accent`, `--link`, `--scrim`, `--error`, `--warning`, `--success`, `--vscode-font-family`, `--editor-font-family`, `--font-size`, `--app-font-scale`).
   - **Gap in `preload.js`:** `preload.js` does **not** set `document.documentElement.dataset.theme` (`"light"` | `"dark"`) or `dataset.contrast` (`"normal"` | `"high"`), and its first `theme-change` message arrives asynchronously after iframe load.

2. **Server-Side Initial Theme Hydration (`~/.gemini/config/config.json`):**
   - Following `antigravity-sidecar-kit/lib/theme.mjs`, the sidecar backend (`sidecars/solony-panel/server.mjs`) can resolve the active host theme on startup from `~/.gemini/config/config.json` (and Antigravity `appStorage` contrast/preset/fontSize when available) and expose `/api/theme` (or inline initial `:root` fallback variables in `/ui/theme.css`).
   - This eliminates any dark-to-light or light-to-dark flash before the first `theme-change` event arrives, and guarantees full theme fidelity even when opened standalone in a browser during development.

### 1.2 Mandatory `theme-change` Listener Contract
Solony's frontend (`ui/theme-bridge.js`, loaded immediately after `/preload.js` in `index.html`) **MUST** register a `window.addEventListener('message', ...)` listener:

```js
window.addEventListener('message', (event) => {
  if (event.data?.type !== 'theme-change') return;
  const payload = event.data.payload || {};
  const vars = payload.cssVariables || {};

  // 1. Ensure all host CSS variables are applied (defensive if preload runs after)
  for (const [key, value] of Object.entries(vars)) {
    if (typeof key === 'string' && key.startsWith('--') && typeof value === 'string') {
      document.documentElement.style.setProperty(key, value);
    }
  }

  // 2. Determine light vs dark theme (explicit payload -> --background luminance fallback)
  const mode = resolveThemeMode(payload, vars); // returns 'light' | 'dark'
  document.documentElement.dataset.theme = mode;
  document.documentElement.style.colorScheme = mode;

  // 3. Track high-contrast mode if signaled
  if (payload.contrast === 'high' || payload.highContrast === true) {
    document.documentElement.dataset.contrast = 'high';
  } else if (payload.contrast === 'normal' || payload.highContrast === false) {
    document.documentElement.dataset.contrast = 'normal';
  }
});
```

- **Luminance Fallback:** If `payload.themeType` / `payload.mode` is absent, compute relative luminance of `vars['--background']` (using standard sRGB luminance `0.2126*R + 0.7152*G + 0.0722*B`): `luminance > 0.45 ? 'light' : 'dark'`.
- **Zero-Reload Switching:** Because every Solony CSS rule references semantic `--sol-*` tokens derived from host CSS variables (and light/dark tone adjustments key off `:root[data-theme="light"]`), switching themes in Antigravity updates every surface, border, card, modal, popover, badge, and icon instantaneously without reloading the iframe.

---

## 2. Token Architecture & Host CSS Variable Mapping

![Solony Host Theme Swatches & Semantic Status Palette](docs/assets/ui-audit/design/design-colors.svg)

All 230 hardcoded hex values and 313 hardcoded `rgb()`/`rgba()` values in `styles.css` and `tabs.css` will be replaced by a two-tier token system:
- **Tier 1 (Host Tokens):** Injected by Antigravity (`--background`, `--foreground`, etc.).
- **Tier 2 (Solony Semantic Tokens `--sol-*`):** Defined in `:root` in `ui/tokens.css`, bound directly to Tier 1 host tokens with safe fallbacks **only** for variables that may be undefined.

### 2.1 Core Surfaces, Borders & Text Hierarchy

| Solony Token | Binding to Antigravity Host Variable | Safe Fallback (Dark / Light) | Usage |
|---|---|---|---|
| `--sol-bg-canvas` | `var(--content, var(--background, ...))` | `#0d0d11` / `#ffffff` | Main app & body canvas |
| `--sol-bg-shell` | `var(--shell, var(--sidebar, var(--background, ...)))` | `#111114` / `#fafafa` | Top bar, drawers, recessed trays |
| `--sol-bg-card` | `var(--card, var(--onyx-raised, ...))` | `#131317` / `#ffffff` | Worker cards, modals, menus, popovers |
| `--sol-bg-card-hover` | `var(--onyx-selected, color-mix(in srgb, var(--foreground, #fff) 4%, var(--sol-bg-card)))` | Derived via `color-mix` | Hover state for cards, rows, menu items |
| `--sol-bg-muted` | `var(--muted, color-mix(in srgb, var(--foreground, #fff) 4%, transparent))` | Derived via `color-mix` | Subtle pill/badge backgrounds, inactive tabs, input wells |
| `--sol-bg-secondary` | `var(--secondary, color-mix(in srgb, var(--foreground, #fff) 7.5%, transparent))` | Derived via `color-mix` | Secondary buttons, hover pills, active chips |
| `--sol-bg-scrim` | `var(--scrim, ...)` | `rgb(0 0 0 / 0.56)` / `rgb(10 10 12 / 0.28)` | Modal backdrop overlay |
| `--sol-border-hairline` | `var(--border, color-mix(in srgb, var(--foreground, #fff) 7%, transparent))` | Derived via `color-mix` | Row dividers, tab bar bottom border, top bar divider |
| `--sol-border-card` | `var(--card-border, color-mix(in srgb, var(--foreground, #fff) 10%, transparent))` | Derived via `color-mix` | Cards, inputs, popovers, dropdown menus |
| `--sol-border-strong` | `color-mix(in srgb, var(--foreground, #fff) 18%, transparent)` | Derived via `color-mix` | Hover borders, active inputs, dashed dropzones |
| `--sol-text-primary` | `var(--foreground, ...)` | `#f4f4f5` / `#0a0a0c` | Primary headings, titles, active tab labels |
| `--sol-text-secondary` | `var(--secondary-foreground, color-mix(in srgb, var(--sol-text-primary) 78%, var(--sol-bg-canvas)))` | `#bcbdc6` / `#3f3f46` | Card narratives, modal body copy, menu items |
| `--sol-text-muted` | `var(--muted-foreground, color-mix(in srgb, var(--sol-text-primary) 55%, var(--sol-bg-canvas)))` | `#87888f` / `#71717a` | Metadata, timestamps, counts, section headers |
| `--sol-text-placeholder` | `var(--placeholder, color-mix(in srgb, var(--sol-text-primary) 38%, var(--sol-bg-canvas)))` | `#636470` / `#8e8e95` | Input placeholders, disabled hints |

### 2.2 Primary Accent & Links

| Solony Token | Binding to Antigravity Host Variable | Usage |
|---|---|---|
| `--sol-accent` | `var(--primary, var(--accent, #2f71e3))` | Primary buttons, active tab underline, focus rings, active filter dot |
| `--sol-accent-fg` | `var(--primary-foreground, var(--cta-foreground, #ffffff))` | Text/icons on `--sol-accent` backgrounds |
| `--sol-accent-soft` | `color-mix(in srgb, var(--sol-accent) 13%, transparent)` | Selected pill/option backgrounds, focus halos |
| `--sol-accent-border` | `color-mix(in srgb, var(--sol-accent) 36%, transparent)` | Selected pill/option borders, preselected model select |
| `--sol-link` | `var(--link, var(--sol-accent))` | Issue `#N` links, repository links, inline external links |
| `--sol-focus-ring` | `0 0 0 2px color-mix(in srgb, var(--sol-accent) 42%, transparent)` | Universal `:focus-visible` ring across all interactive elements |

> **Brand Mark Rule (Transparent & Contrast-Aware):** Eliminate the hardcoded `#042423` dark tile background on the Solony logo (`fill="none"`) so the mark floats natively on any Light, Dark, or custom-preset `agy` surface (`#FFFFFF`, `#FAFAFA`, `#070708`, Catppuccin, Solarized, etc.), stepping teal/coral strokes to higher-contrast mid-tones (`#0d9488` / `#e11d48`) under `:root[data-theme="light"]`. See the 5 small-scale (`18px`) transparent mark candidates below:

![Transparent Solony Logo Exploration — 18px Top-Bar & 44px Hero](docs/assets/ui-audit/design/logo-alternatives.png)

### 2.3 Restrained Semantic Status Palette (Light & Dark Harmonized)

All semantic colors bind to Antigravity's `--success`, `--warning`, and `--error` tokens first, and generate soft tinted backgrounds and borders via `color-mix(in srgb, ...)` so they automatically adapt to both light and dark canvases without muddy grays or neon glow:

| Semantic Role | Foreground Token | Soft Surface Token | Border Token | Usage |
|---|---|---|---|---|
| **Active / Done / Clean** (`success`) | `var(--success, #3fb950)` (light fallback `#2e7d32`) | `color-mix(in srgb, var(--sol-status-success) 12%, transparent)` | `color-mix(in srgb, var(--sol-status-success) 32%, transparent)` | Working left card bar & progress bar, merged/clean git state, completed status icon |
| **Waiting / Dirty / P2** (`warning`) | `var(--warning, #e3b341)` (light fallback `#9a6700`) | `color-mix(in srgb, var(--sol-status-warning) 13%, transparent)` | `color-mix(in srgb, var(--sol-status-warning) 34%, transparent)` | `WAITING_FOR_USER` left card bar & chat alert, uncommitted git changes, `P2` medium priority, WIP notice |
| **High Priority (`P1`)** (`prio-p1`) | `color-mix(in srgb, var(--sol-status-error) 52%, var(--sol-status-warning))` | `color-mix(in srgb, var(--sol-prio-p1) 13%, transparent)` | `color-mix(in srgb, var(--sol-prio-p1) 38%, transparent)` | `P1` high priority pill & inline priority picker option (distinct warm orange between `P0` red and `P2` amber) |
| **Error / Blocked / P0** (`error`) | `var(--error, #e5534b)` (light fallback `#cf222e`) | `color-mix(in srgb, var(--sol-status-error) 12%, transparent)` | `color-mix(in srgb, var(--sol-status-error) 34%, transparent)` | Blocked/stalled left card bar & progress bar, merge conflict, `P0` urgent, destructive menu actions, form/API errors |
| **Archiving / Ahead / Wave** (`info`) | `var(--sol-accent)` | `var(--sol-accent-soft)` | `var(--sol-accent-border)` | Archiving/resolving left card bar + `100%` & progress bar + spinner narrative, ahead git commits, wave/sub-issue chips, active filter chips |
| **Low (`P3`) / Canceled / Idle** (`neutral`) | `var(--sol-text-muted)` | `var(--sol-bg-muted)` | `var(--sol-border-card)` | `P3`/`P4` low priority pills (distinct cool slate vs `P2` amber), closed/canceled issues, silenced alerts, idle workspaces |

**What We Explicitly Eliminate (Anti-Slop):**
- No full 4-sided colored borders or hardcoded dark card tints (`#13130d`, `#0d1512`, `#101b17`) on worker cards — worker cards keep a calm neutral `1px solid var(--sol-border-card)` on top/right/bottom and concentrate semantic status on a **crisp `3px solid` left accent bar** (`border-left: 3px solid ...`).
- No strikethrough (`text-decoration: line-through`) on closed issues, sub-issues, linked issue popovers, or modal picker items — since closed items already sit in the `Completed / Closed` section or display a Done/Canceled status icon, keeping un-struck secondary text preserves legibility.
- No left-side expand zippy triangle shifting `.issue-row` status icons out of vertical alignment — the sub-issue expand toggle moves into an interactive right-side `[▾ 1/2]` pill button (`sub-issues-toggle-btn`), keeping every row's status icon, `#N` link, and `P0`–`P3` badge flush-aligned while `.roadmap-sublist` shares the exact same `1.5px` vertical rail + `34px`/`38px` indentation as `.issue-bundle-sublist`.
- No mismatched color tokens inside semantic narratives: `.narrative-file` spans (`modals.js`) inherit `color: inherit` inside `.is-archive-error` / `.is-stalled` (staying red) and `.is-archiving-progress` (staying blue), and active archiving cards (`is-archiving`) turn their `100%` label and `.card-progress-fill` blue (`--sol-accent`) to match the archiving spinner and `3px` left bar.
- No permanent `1px dashed` border around populated `.card-grid` containers (dashed dropzone borders appear only on `:empty` grids or active drag targets), and no flashing neon `box-shadow` strobe on `.icon-btn.is-waiting-user`.
- No rainbow badge explosion: custom GitHub labels render as neutral muted pills (`--sol-bg-muted` + `--sol-text-muted`), while priorities follow a clear 5-step temperature ramp (`P0` red → `P1` orange → `P2` amber → `P3` neutral slate → `P?` dashed ghost).
- No heavy drop shadows on inline cards (`0 8px 24px rgba(0,0,0,0.45)`) and no native OS `<select>` arrow boxes (`appearance: none` + custom theme-aware SVG chevron).
- No hardcoded SVG cutout strokes (`stroke="#080d11"` in `renderIssueStatusIconSvg` lines 4600 & 4602) — bind to `var(--sol-bg-canvas)` / `var(--sol-bg-card)` so checkmarks and X marks remain sharp on both light and dark themes.

**Intentional Solony Structural Patterns to Preserve (Zero Regression):**
- **Box-free viewport-centered Startup Loading (`#startup-loading-view`):** Never wrap startup loading or terminal startup errors inside a card/window frame, and omit decorative radial logo glows.
- **Plain inline worker narratives (`.card-narrative`):** Status narratives, archive wrap-up progress (`2/4 — Merging branch…`), and wrap-up errors (`Wrap-up failed…`) render as clean inline text on the card — **never** inside extra nested alert boxes.
- **Hairline modal sections (`.modal-section`):** Dialog sections separate via a `1px solid var(--sol-border-hairline)` top border — **never** nested bordered boxes inside modals.
- **Quiet card-footer chips (`.card-footer .inline-pill`):** Footer metadata chips remain borderless/transparent at rest, revealing pill fill/border only on hover or open popover state.
- **Hierarchical bundle & sub-issue indentation (`.issue-bundle-sublist`, `.roadmap-subrow`):** Bundled child issues keep their `1.5px` vertical rail and `34px`–`38px` left indentation under the bundle header row.

---

## 3. Typography, Iconography, Spacing, Radius & Layering Scale

![Solony Icon & Status Glyph Gallery](docs/assets/ui-audit/design/design-icons.svg)

![Solony Typography Scale, Spacing, Radii & Z-Index Tiers](docs/assets/ui-audit/design/design-typography.svg)

### 3.1 Typography (Host-Inherited, 4 Clear Levels)
- **Sans-serif stack:** `var(--vscode-font-family, var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif))`
- **Monospace stack:** `var(--editor-font-family, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)`
- **Fluid Host Font Scaling:** Multiply base sizes by `var(--app-font-scale, 1)` so Antigravity's Small / Normal / Large font size setting scales Solony natively:

| Level | Token | Size (at 1.0 scale) | Weight | Line Height | Usage |
|---|---|---|---|---|---|
| **Micro** | `--sol-text-xs` | `calc(11px * var(--app-font-scale, 1))` | 500–600 | `1.3` | Badges, pills, counts, metadata, timestamps, `GROUP BY` captions, section headers (`uppercase`, `0.05em`) |
| **Body / Default** | `--sol-text-sm` (`--font-size-normal`) | `calc(12.5px * var(--app-font-scale, 1))` | 400–500 | `1.45` | Issue titles, card titles, form labels/inputs, menu items, narratives |
| **Subheading** | `--sol-text-md` | `calc(13.5px * var(--app-font-scale, 1))` | 600 | `1.35` | Top bar title, workspace names, collapsible section headers |
| **Dialog Title** | `--sol-text-lg` | `calc(15px * var(--app-font-scale, 1))` | 600 | `1.3` | Modal dialog headings, uninitialized screen heading |

- Use `font-variant-numeric: tabular-nums` on all percentages, issue numbers, wave tags, counts, and elapsed timers.

### 3.2 Spacing & Border Radius
- **Spacing Scale (4px base):** `--sol-space-1: 4px`, `--sol-space-2: 8px`, `--sol-space-3: 12px`, `--sol-space-4: 16px`, `--sol-space-5: 20px`.
- **Border Radius Scale:**
  - `--sol-radius-sm: 4px` (badges, micro-buttons, checkboxes, inline pills)
  - `--sol-radius-md: 6px` (inputs, selects, buttons, menu items, drawers)
  - `--sol-radius-lg: 8px` (worker cards, popovers, dropdown menus, modal sections)
  - `--sol-radius-xl: 10px` (modal dialog card)
  - `--sol-radius-pill: 9999px` (progress tracks, tab counts, wave/filter chips)

### 3.3 Consolidated Elevation & `z-index` Scale (6 Tiers)
Replaces the current 13 ad-hoc `z-index` values (`1, 2, 10, 40, 45, 60, 65, 70, 72, 74, 75, 100, 9999 !important`):

| Tier | Token | Value | Elements |
|---|---|---|---|
| **Base** | `--sol-z-base` | `1` | Normal flow, masonry cards |
| **Sticky Chrome** | `--sol-z-sticky` | `10` | `.top-bar` sticky header |
| **Active Card Lift** | `--sol-z-card-active` | `20` | `.project-card.has-open-popover` / hovered popover host |
| **Popovers & Menus** | `--sol-z-popover` | `40` | `.git-chip-dropdown`, `.overflow-menu-dropdown`, `.silence-menu-dropdown`, `.issue-inline-picker-menu`, `.chip-picker-dropdown` |
| **Tooltips & Toasts** | `--sol-z-tooltip` | `60` | Shared `.sol-tooltip`, `.sol-toast` notification banner |
| **Modal Dialogs** | `--sol-z-modal` | `100` | `#modal-overlay` + `.modal-card` |

---

## 4. Shared UI Primitives Contract

Before updating individual screens, we will introduce four Node-testable (`globalThis` IIFE) base primitives in `sidecars/solony-panel/ui/`:

### 4.1 Base Dialog Primitive (`SolonyDialog`)
- **Markup & ARIA:** `#modal-overlay` becomes a proper dialog container with `role="dialog"`, `aria-modal="true"`, `aria-labelledby="modal-title"`.
- **Dismissal:** Closes on `Escape` key, Cancel button, or scrim click — **unless** `isSubmitting` is active (locked during worker launch).
- **Focus Management:** Saves `document.activeElement` on open, focuses the first interactive input (or primary button), traps `Tab`/`Shift+Tab` inside `.modal-card`, and restores focus to the triggering control on close.
- **Wrapping & Overflow:** `.modal-card` uses `max-height: calc(100vh - 32px)` with scrollable `#modal-body` and sticky header/footer so tall modals (Launch Worker, Archive & Wrap-Up) never clip buttons off-screen on narrow/short sidecar panes.

### 4.2 Base Popover / Menu Primitive (`SolonyPopover`)
- **Single Active Overlay Rule:** Opening any popover or menu (`git`, `issues`, `overflow`, `silence`, `issue-status`, `issue-priority`, `issue-model`) automatically dismisses all other open popovers/menus.
- **Dismissal & Keyboard:** Closes on `Escape` (returning focus to the trigger button) and outside click. Menus support `ArrowUp`/`ArrowDown`/`Home`/`End` navigation and `Enter`/`Space` selection.
- **Viewport Clamping:** Unified edge-flipping (`opens-down` / `opens-up` + horizontal left/right clamping + `max-height` scroll) so no dropdown ever clips outside the sidecar viewport.
- **Text Wrapping:** Long branch names, commit messages, and issue titles wrap cleanly (`overflow-wrap: anywhere` / `text-overflow: ellipsis` with full-text tooltip) without blowing out popover width.

### 4.3 Base Tooltip Primitive (`SolonyTooltip`)
- Replaces native `title="..."` for structured or keyboard-accessible tooltips (worker progress breakdown, artifact lists, model resolution, conflict summaries, truncated paths).
- Triggered on hover (180ms delay) **and** `:focus-visible` (immediate), dismissed on `Escape` or mouseleave/blur.
- Viewport-clamped, max-width `260px`, crisp `1px solid var(--sol-border-card)` surface on `--sol-bg-card`, `role="tooltip"` linked via `aria-describedby`.
- Simple 2–4 word icon-button labels (`Refresh`, `Settings`) keep `aria-label` + lightweight tooltip so screen readers and keyboard users get consistent hints.

### 4.4 Unified Inline Error & Toast Primitive (`SolonyToast`)
- Closes `STA-16` (silent `console.error` mutation failures): failed inline issue status/priority/model updates, pagination fetches, and view deletions surface a restrained bottom-right non-blocking error toast (`role="alert"`, auto-dismisses in 6s with manual `×` dismiss and optional `Retry`).
- Post-load `/api/state` errors (`STA-04`) render a proper structured error state with a `↻ Retry` button instead of a raw text card.

---

## 5. Accessibility & Contrast Standards

- **Text Contrast:** Minimum **4.5:1** WCAG AA for `--sol-text-primary` and `--sol-text-secondary` against `--sol-bg-canvas` and `--sol-bg-card`; minimum **4.5:1** for `--sol-text-muted` on standard text or **3:1** for large/secondary indicators; high-contrast host mode (`data-contrast="high"`) strengthens borders and muted text automatically via host tokens.
- **Target Sizes:** Minimum `26px × 26px` hit target for compact row icon buttons and `30px` height for primary/secondary buttons and form inputs.
- **Reduced Motion:** Respect `@media (prefers-reduced-motion: reduce)` by disabling sparkle/dot pulse animations and progress shimmer.
- **Testing Contract:** All new UI modules (`theme-bridge.js`, shared dialog/popover/tooltip helpers) follow the `globalThis` IIFE pattern with explicit `doc` injection and full Node unit tests (1 happy path + 2 failure paths per exported function).
