# Solony UI Mockups & Design Options (`ui-mockups.md`)

> **Purpose:** Reviewable native Antigravity (`agy`) design options and real-DOM component mockups covering every inventoried surface in [`ui-inventory.md`](ui-inventory.md), governed by the token system in [`DESIGN.md`](DESIGN.md).
> **How These Mockups Were Rendered:** Every screenshot below is rendered by running Solony's **actual UI component modules** (`sidecars/solony-panel/ui/index.html`, `cards.js`, `modals.js`, `chip-popovers.js`, `chip-picker.js`) in headless Chrome with authentic Antigravity **Onyx Dark** and **Onyx Light** host CSS variables injected — zero hand-coded imitation markup or extra wrapper boxes.
> **Decision Gate:** Approve **Option A** or **Option B** (or request adjustments) before any UI implementation files in `sidecars/` or `src/` are modified.

---

## Part 1: Two Native-Aligned Design Options

> **Interactive Rendered HTML Preview:** Open [`docs/assets/ui-audit/mockups-preview.html`](docs/assets/ui-audit/mockups-preview.html) in a browser to toggle **Option A vs. Option B** and **Onyx Dark vs. Onyx Light** live on the real Solony DOM.

### Option A: Compact Native *(Recommended for Sidecar Pane Ergonomics)*

Designed to match Antigravity's native sidebar/inspector density:
- **Surfaces:** Main canvas binds directly to `var(--content, var(--background))` (`#070708` Onyx Dark / `#FFFFFF` Onyx Light); Top Bar and inline drawers use `var(--shell)`; worker cards, modals, and popovers use `var(--card)` with crisp neutral `1px solid var(--card-border)` around top/right/bottom.
- **Issues Tab:** Hairline-divided rows (`5px 6px` padding, `~28–30px` row height) sit directly on the canvas with zero surrounding card chrome. Every top-level issue row (`#152`, `Theme Core`, `#157`) keeps its status icon, `#N` pill, and priority badge (`P0` red, `P1` orange, `P2` amber, `P3` slate) **100% flush-aligned** by moving the sub-issue expand zippy into a clickable `[▾ 1/2]` pill on the right. Both bundled children (`#155`, `#156`) and sub-issues (`#158`, `#159`) share a unified `1.5px` vertical rail and `34px` indentation, and closed issues (`#158`, `#154`) remain un-struck for readability.
- **Workers Tab:** Compact neutral `var(--card)` cards (`10px 12px 10px 13px` padding, `7px` internal gap, `10px` masonry grid gap) display status solely via a **`3px solid` left accent bar** (`--sol-status-success` working, muted green completed, `--sol-status-warning` waiting, `--sol-accent` blue archiving, `--sol-status-error` blocked) — zero 4-sided colored card outlines or tinted fills.

#### Option A — Issues Tab (Onyx Dark & Onyx Light)
![Option A Compact Native — Issues Tab (Dark)](docs/assets/ui-audit/mockups/option-a-issues-dark.png)

![Option A Compact Native — Issues Tab (Light)](docs/assets/ui-audit/mockups/option-a-issues-light.png)

#### Option A — Workers Tab (Onyx Dark & Onyx Light)
![Option A Compact Native — Workers Tab (Dark)](docs/assets/ui-audit/mockups/option-a-workers-dark.png)

![Option A Compact Native — Workers Tab (Light)](docs/assets/ui-audit/mockups/option-a-workers-light.png)

---

### Option B: Soft Surface Hierarchy

Designed to match Antigravity's layered Onyx card/dashboard hierarchy:
- **Surfaces:** Canvas uses `var(--shell, var(--background))` (`#111114` Onyx Dark / `#FAFAFA` Onyx Light) so `var(--card)` groups (`#131317` Dark / `#FFFFFF` Light) lift cleanly off the backdrop without heavy shadows.
- **Issues Tab:** Each wave/priority subsection (`Wave 1`, `Wave 2`, and `Completed / Closed`) sits inside a rounded `var(--card)` container (`border-radius: 8px`, `1px solid var(--card-border)`, `9px 10px` row padding) while preserving flush left-column alignment, the `[▾ 1/2]` sub-issue toggle pill, the `1.5px` tree rail (`left: 17px`), and `38px` sub-row indentation.
- **Workers Tab:** Slightly roomier neutral `var(--card)` cards (`14px 16px 14px 17px` padding, `10px` radius, `14px` grid gap) with the same restrained **`3px solid` left status accent bar** and neutral top/right/bottom borders.

#### Option B — Issues Tab (Onyx Dark & Onyx Light)
![Option B Soft Surface Hierarchy — Issues Tab (Dark)](docs/assets/ui-audit/mockups/option-b-issues-dark.png)

![Option B Soft Surface Hierarchy — Issues Tab (Light)](docs/assets/ui-audit/mockups/option-b-issues-light.png)

#### Option B — Workers Tab (Onyx Dark & Onyx Light)
![Option B Soft Surface Hierarchy — Workers Tab (Dark)](docs/assets/ui-audit/mockups/option-b-workers-dark.png)

![Option B Soft Surface Hierarchy — Workers Tab (Light)](docs/assets/ui-audit/mockups/option-b-workers-light.png)

---

### Side-by-Side Comparison

| Dimension | Option A: Compact Native *(Recommended)* | Option B: Soft Surface Hierarchy |
|---|---|---|
| **Canvas Background** | `var(--content, var(--background))` (`#070708` / `#FFFFFF`) | `var(--shell, var(--background))` (`#111114` / `#FAFAFA`) |
| **Issue List Container** | Direct hairline rows on canvas | Enclosed inside `8px`-radius `var(--card)` containers per group |
| **Issue Row Padding** | `5px 6px` (`34px` child indent, `13px` rail) | `9px 10px` (`38px` child indent, `17px` rail) |
| **Worker Card Framing** | Neutral `var(--card)` + `1px` neutral border + `3px` left status bar (`10px 12px` pad, `10px` gap) | Neutral `var(--card)` + `1px` neutral border + `3px` left status bar (`14px 16px` pad, `14px` gap) |
| **Best Fit** | Narrow sidecar panes (`380px–560px`) scanning 40+ issues & 5–12 workers | Wider panes or multi-workspace portfolio views |

---

## Part 2: Component-by-Component Mockups Across All Inventoried Surfaces

Every item from [`ui-inventory.md`](ui-inventory.md) is covered below with its Light/Dark rendering and concrete UX/accessibility fixes.

### 1. Screens & Top-Level Views (`SCR-01` – `SCR-05`, `NAV-01` – `NAV-05`, `CMP-01` – `CMP-05`)

#### `SCR-01` Startup Loading, Retry & Terminal Error View (`STA-01` – `STA-03`)
- **Preserved Structure & Unfilled Rounded-Rect Mark:** Full-bleed viewport-centered `#startup-loading-view` with **zero outer card/window box**, **zero decorative radial logo glow**, **no `.brand-logo` in `.top-bar`**, and the **`48px` `SLNY` mark keeping its rounded-rectangle border with a transparent interior (`fill="none"`)** (border + glyph strokes step to `#0d9488` / `#e11d48` in Light mode).
- **Tokens & States:** `3.5px` progress track in `color-mix(in srgb, var(--sol-text-primary) 14%, transparent)`, fill in `--sol-accent` (`--sol-status-error` on terminal failure), phase label in `--sol-text-primary`, tabular-numeral step/detail/elapsed metadata in `--sol-text-muted`, and focusable `↻ Retry` button on terminal 5/5 connection failure.

![SCR-01 Startup Loading — Onyx Dark](docs/assets/ui-audit/mockups/scr-01-startup-dark.png)

![SCR-01 Startup Loading — Onyx Light](docs/assets/ui-audit/mockups/scr-01-startup-light.png)

#### `SCR-02` Uninitialized Repository View
- **Fixes Applied:** Removes ASCII bracketed button labels (`[ Activate Solony Workspace ]` → `Activate Workspace`, `[ Initialize as Program HQ ]` → `Initialize Program HQ`); binds card, primary CTA (`--sol-accent`), secondary CTA (`--sol-bg-secondary`), and root path (`--sol-text-muted`) to host tokens.

![SCR-02 Uninitialized Repository — Onyx Dark](docs/assets/ui-audit/mockups/scr-02-uninitialized-dark.png)

![SCR-02 Uninitialized Repository — Onyx Light](docs/assets/ui-audit/mockups/scr-02-uninitialized-light.png)

#### `SCR-03` Issues Tab & `SCR-04` Workers Tab (`CMP-01` – `CMP-04`, `DRW-02`)
Shown in Part 1 (`option-{a,b}-issues-{dark,light}.png` and `option-{a,b}-workers-{dark,light}.png`):
- **Top Bar & Worker Card Fixes (`NAV-01`, `CMP-01`, `STA-08` – `STA-10`):**
  - **Clean title-first `.top-bar`:** Removes the small `18px` `.brand-logo` from the top-left header across Workspace, Program HQ, Uninitialized, and Loading modes.
  - **Left-only `3px` status bar:** Replaces full 4-sided colored card outlines/tints with a calm neutral `1px solid var(--sol-border-card)` around top/right/bottom and a `3px solid` left status accent (`--sol-status-success` working, muted green completed, `--sol-status-warning` waiting, `--sol-accent` archiving, `--sol-status-error` blocked).
  - **Unified inline narrative & archiving colors:** Preserves Solony's **plain inline `.card-narrative`** (zero nested message boxes); `.narrative-file` (`modals.js`) inherits `color: inherit` inside error/archiving narratives so filenames never turn blue inside red errors; during `is-archiving` (`Hydrate Host Config`), `100%`, `.card-progress-fill`, the `3px` left bar, and `↻ 2/4 — Merging branch into main…` all unify in `--sol-accent` blue.
  - Removes the permanent `1px dashed` border around non-empty `.card-grid` containers (retaining the dashed dropzone only on `:empty` grids such as `SCRATCH TRAY (0)`).
  - Removes the `0.95s` neon yellow outer `box-shadow` strobe on `.icon-btn.is-waiting-user` (`Theme Token Bridge`), replacing it with a calm `--sol-status-warning-soft` fill + `--sol-status-warning-border`.
  - Preserves borderless-at-rest `.card-footer` chips (`Git`, `Artifacts`, `#N` issues) and replaces native OS `<select>` dropdown arrows (`Manual / Custom`) with `appearance: none` + a crisp theme-aware SVG chevron.
- **Issue Row, Priority & Sub-Issue Alignment Fixes (`CMP-02` – `CMP-04`):**
  - **Readable closed titles:** Removes `text-decoration: line-through` from closed issues (`#154`), closed sub-issues (`#158`), linked issue popovers, and modal picker options.
  - **5-step distinct priority ramp:** Differentiates `P0` (Red), `P1` (Orange), `P2` (Amber/Gold), `P3` (Neutral Slate), and `P?` (Dashed Ghost) across both Dark and Light themes.
  - **Zero left-column shift on expandable issues:** Moves `#157`'s sub-issue expand zippy out of `.roadmap-left` into an interactive right-side `[▾ 1/2]` toggle pill (`sub-issues-toggle-btn`), keeping every row's status icon, `#N` pill, and priority badge vertically aligned, and adds a matching `1.5px` vertical tree rail to `.roadmap-sublist` (`#158`, `#159`) alongside `.issue-bundle-sublist` (`#155`, `#156`).
  - Replaces hardcoded `stroke="#080d11"` on Done/Canceled SVG status icons (`#158`, `#154`) with `var(--sol-bg-canvas)` / `var(--sol-bg-card)` so checkmarks and X cutouts stay razor-sharp in Light mode.

#### `SCR-05` Program HQ Portfolio View (`NAV-05`, `CMP-05`, `STA-15`)
- **Fixes Applied:** Removes dead `.program-portfolio-bar` DOM markup (already hidden via `body.is-program-mode`), keeping `Hide idle`, `↻ Sync`, and `+ Workspace` consolidated in `.top-bar`; styles active workspace sections, collapsed `Idle` workspaces (`api-service`), and dashed warning `Unreachable` cards (`legacy-app`) cleanly in both Dark and Light modes.

![SCR-05 Program HQ Portfolio — Onyx Dark](docs/assets/ui-audit/mockups/scr-05-program-dark.png)

![SCR-05 Program HQ Portfolio — Onyx Light](docs/assets/ui-audit/mockups/scr-05-program-light.png)

---

### 2. All 6 Modals & Dialogs (`DLG-01` – `DLG-06`, `POP-09`, `BDG-10`, `BDG-11`, `STA-13`, `STA-14`)

Rendered below from the real `SolonyModals` builders (`DLG-01` Launch Worker Session with `⊙ From #157` model recommendation badge, `DLG-02` Edit Worker Details with `POP-09` searchable issue listbox open, `DLG-03` Archive & Wrap-Up Session with active-worker warning banner, `DLG-04` Workspace Settings with `WIP` Linear binding section, `DLG-05` Add Solony Workspace, and `DLG-06` Save Issue View):
- **`SolonyDialog` Accessibility & Overflow Fixes:** Adds `role="dialog"`, `aria-modal="true"`, `aria-labelledby="modal-title"`, `Escape` dismissal, focus trap + trigger restoration, and scrollable `#modal-body` (`max-height: calc(100vh - 32px)`).
- **Preserved Clean Section Dividers:** Keeps `.modal-section` as a clean `1px solid var(--sol-border-hairline)` top divider (zero nested section boxes).
- **Concrete Dialog Bug Fixes:**
  - `DLG-02` / `POP-09`: Prevents `.chip-picker-dropdown` from overflowing past `.modal-card` and covering `Cancel` / `Save`.
  - `DLG-03`: Uses universal `--sol-focus-ring` on `:focus-visible` instead of an unstyled browser outline on `#inp-arch-commit`.
  - `DLG-06`: Fixes `#modal-body .meta-row` so `"Saved in .solony/workspace.json…"` flows inline instead of splitting across opposite sides of the modal.

![All 6 Modals & Chip Picker — Onyx Dark](docs/assets/ui-audit/mockups/mockups-dialogs-dark.png)

![All 6 Modals & Chip Picker — Onyx Light](docs/assets/ui-audit/mockups/mockups-dialogs-light.png)

---

### 3. Popovers, Menus, Inline Pickers, Search Drawer, Tooltips & Toasts (`POP-01` – `POP-08`, `DRW-01`, `TIP-01` – `TIP-04`, `STA-11`, `STA-12`, `STA-16`)

Rendered below from the real `SolonyCards` and `SolonyChipPopovers` functions:
- **`DRW-01` Issues Search & Saved Views Toolbar:** Built-in view pills + custom saved view (`UI Audit ×`), live search input with clear button, and `+ Save view` action (`DRW-02` Group By / Order By drawer is shown expanded in the Part 1 Issues Tab screenshots).
- **`POP-01` Git Status Popover:** Shown in both **Dirty / Commit** state (`Review 3 uncommitted files`, commit input, `Commit changes`) and **Merge Conflict Recovery** state (`Merge conflict in ui/modals.js` + `Ask Worker to Resolve & Merge`).
- **`POP-02` Linked Issues Popover:** Linked issue count badge, external `#N` GitHub links, open/closed row formatting, and click-to-jump highlight.
- **`POP-03` Worker Overflow Menu, `POP-04` Waiting Alert Silence Menu & `POP-05` Program HQ Menu:** Unified `role="menu"` elevation (`--sol-bg-card`, `--sol-border-card`, `--sol-shadow-pop`), keyboard arrow navigation, `Escape` dismissal, and restrained `--sol-status-error` destructive hover states.
- **`POP-06` Status Picker, `POP-07` Priority Picker & `POP-08` AI Model Picker:** Unified inline picker menus with active `✓` selection state and `--sol-accent-soft` highlight.
- **`TIP-01`–`TIP-04` `SolonyTooltip` & `STA-16` `SolonyToast`:** Viewport-clamped accessible tooltip (`role="tooltip"`, hover + `:focus-visible`) replacing multi-line native `title="..."` attributes, plus a non-blocking dismissible error toast (`role="alert"`, `Retry` + `×`) closing the 7 silent `console.error`-only mutation catch blocks in `app.js` (and adding a `↻ Retry` button to `STA-04` post-load refresh failures).

![All Popovers, Menus, Inline Pickers, Tooltip & Toast — Onyx Dark](docs/assets/ui-audit/mockups/mockups-overlays-dark.png)

![All Popovers, Menus, Inline Pickers, Tooltip & Toast — Onyx Light](docs/assets/ui-audit/mockups/mockups-overlays-light.png)
