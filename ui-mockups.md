# Solony UI Mockups & Design Options (`ui-mockups.md`)

> **Purpose:** Reviewable design options and component-by-component mockups for every inventoried Solony sidecar surface (`ui-inventory.md`), mapped to the native Antigravity (`agy`) design tokens defined in `DESIGN.md`.
> **Decision Gate:** Choose **Option A** or **Option B** (or request adjustments) before any UI implementation code is modified.

---

## Part 1: Two Native-Aligned Design Options

> **Interactive Rendered HTML Preview:** Open [`docs/assets/ui-audit/mockups-preview.html`](docs/assets/ui-audit/mockups-preview.html) in a browser to toggle **Option A vs. Option B** and **Onyx Dark vs. Onyx Light** live. Rendered PNG snapshots of all four combinations are embedded below.

### Option A: Compact Tool Density *(Recommended for Sidecar Pane Ergonomics)*

#### Option A — Antigravity Dark (Onyx Dark)
![Option A Compact Tool Density — Dark](docs/assets/ui-audit/mockups/option-a-dark.png)

#### Option A — Antigravity Light (Onyx Light)
![Option A Compact Tool Density — Light](docs/assets/ui-audit/mockups/option-a-light.png)

Designed to match Antigravity's native sidebar/inspector density (similar to VS Code / Linear list views):
- **Surface Mapping:** Canvas = `--content` (`--background`); Top Bar & Drawers = `--shell`; Cards & Overlays = `--card` with crisp `1px solid var(--card-border)` and minimal/zero drop shadow; Issue rows sit directly on `--content` separated by `1px solid var(--border)` hairlines.
- **Density Metrics:** Issue row height `30px` (`5px 6px` padding); Worker card padding `10px 12px`, `6px` internal gap, `8px` grid gap; Top bar height `34px`; Modal padding `16px`.
- **Status Framing:** Worker cards use a **2px left status accent bar** (`--success` working, `--warning` waiting, `--error` blocked) + neutral `--card` surface — zero tinted dark card fills, so light mode stays crisp and dark mode stays calm.
- **Best For:** Scanning 40–100+ issues and 6–12 concurrent workers inside a narrow (`380px–560px`) sidecar pane without excessive scrolling.

### Option B: Airy Card Hierarchy

#### Option B — Antigravity Dark (Onyx Dark)
![Option B Airy Card Hierarchy — Dark](docs/assets/ui-audit/mockups/option-b-dark.png)

#### Option B — Antigravity Light (Onyx Light)
![Option B Airy Card Hierarchy — Light](docs/assets/ui-audit/mockups/option-b-light.png)

Designed to match Antigravity's Onyx / dashboard card aesthetic:
- **Surface Mapping:** Canvas = `--shell` (subtle tinted backdrop); Issue sections, Worker grids, and Program HQ workspaces sit inside elevated `--card` containers (`border-radius: 10px`, `1px solid var(--card-border)`); Modals/Popovers use `--onyx-raised` / `--card` with a soft elevation shadow.
- **Density Metrics:** Issue row height `36px` (`8px 10px` padding); Worker card padding `14px 16px`, `10px` internal gap, `12px` grid gap; Top bar height `40px`; Modal padding `20px`.
- **Status Framing:** Worker cards use a soft `color-mix(in srgb, <status> 5%, var(--card))` surface tint + `1px solid color-mix(<status> 35%, transparent)` border, with slightly larger pill badges (`20px` height).
- **Best For:** Wide sidecar panes or full-page Program HQ portfolio views where visual separation between groups matters more than maximum items-per-screen.

### Side-by-Side Comparison

| Dimension | Option A: Compact Tool Density *(Recommended)* | Option B: Airy Card Hierarchy |
|---|---|---|
| **Canvas Background** | `var(--content, var(--background))` | `var(--shell, var(--background))` |
| **Issue List Container** | Borderless hairline rows on canvas | Grouped inside `--card` rounded containers |
| **Issue Row Height** | `30px` (~18 rows visible at 720px) | `36px` (~14 rows visible at 720px) |
| **Worker Card Padding / Accent** | `10px 12px` + 2px left status stripe on neutral `--card` | `14px 16px` + 5% `color-mix` full-card tint + status border |
| **Program HQ Controls** | Deduplicated: Top Bar owns `Hide idle` & `+ Workspace`; redundant `.program-portfolio-bar` removed | Kept as a compact sub-header summary strip (no duplicate buttons) |
| **Light Mode Feel** | Crisp white canvas, subtle 6% gray hairlines, razor-sharp hierarchy | Soft `#FAFAFA` shell backdrop with white floating cards |
| **Dark Mode Feel** | Seamless deep `#070708` canvas matching host sidebar/editor | Layered `#111114` shell with `#131317` raised cards |

---

## Part 2: Component-by-Component Proposed Mockups

Every inventoried component from `ui-inventory.md` is specified below with layout, copy, key states, shared primitive behavior, and Light/Dark token rendering.

---

### 1. Screens & Top-Level Views (`SCR-01` – `SCR-05`)

#### Rendered Mockups — Startup Loading/Error, Uninitialized Repo, Program HQ & Empty/Error States (Dark & Light)
![Screens & States — Dark](docs/assets/ui-audit/mockups/mockups-screens-dark.png)

![Screens & States — Light](docs/assets/ui-audit/mockups/mockups-screens-light.png)

#### `SCR-01` Startup Loading, Retry & Terminal Error View
```text
┌────────────────────────────────────────────────────────┐
│  [Logo] Solony  [LOADING]                    [↻ Sync]  │
├────────────────────────────────────────────────────────┤
│                                                        │
│                     ┌────────┐                         │
│                     │  Logo  │                         │
│                     └────────┘                         │
│                 [████████░░░░░░░░]                     │
│           Scanning active sessions & brain state…      │
│             Step 2 of 5 · 12 sessions · 1.4s           │
│                                                        │
│  [Terminal Error Variant:]                             │
│                 [████████████████] (red)               │
│            Unable to load workspace state              │
│       Failed to connect to Solony sidecar (5/5)        │
│                   [ ↻ Retry ]                          │
└────────────────────────────────────────────────────────┘
```
- **Light / Dark:** Progress track `--sol-bg-muted`, fill `--sol-accent` (error: `--sol-status-error`), label `--sol-text-primary`, meta `--sol-text-muted`.
- **States:** `connecting` (indeterminate shimmer, respects `prefers-reduced-motion`), determinate `Step N of M`, retry backoff (`Retry 2 of 5`), terminal error with focusable `↻ Retry` button.

#### `SCR-02` Uninitialized Repository View
```text
┌────────────────────────────────────────────────────────┐
│  [Logo] my-repo  [UNINITIALIZED]             [↻ Sync]  │
├────────────────────────────────────────────────────────┤
│  ┌──────────────────────────────────────────────────┐  │
│  │ Uninitialized Repository                         │  │
│  │ C:/Users/you/projects/my-repo                    │  │
│  │                                                  │  │
│  │ Choose how Solony should track this directory:   │  │
│  │ [ Activate Workspace ]  [ Initialize Program HQ ]│  │
│  └──────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────┘
```
- **Copy Fix (Anti-Slop):** Removes bracketed ASCII button labels (`[ Activate Solony Workspace ]` → `Activate Workspace`, `Initialize Program HQ`). Path uses monospace `--sol-text-muted` with `overflow-wrap: anywhere`.
- **Light / Dark:** Surface `--sol-bg-card`, border `--sol-border-card`, primary button `--sol-accent` / `--sol-accent-fg`, secondary button `--sol-bg-secondary` / `--sol-text-primary`.

#### `SCR-03` Workspace Mode — Issues Tab (`NAV-02`, `NAV-03`, `CMP-02`–`CMP-04`)
```text
┌────────────────────────────────────────────────────────┐
│ [Logo] Solony [WORKSPACE]  [● Syncing…] [⚙] [↻ Sync]   │
├────────────────────────────────────────────────────────┤
│  Issues (14)    Workers (3)                            │
│  ═══════════                                           │
│  ISSUES (14)  lukas-k/solony      [Active: P1 ×] [🔍][⇅][↻] │
│  ────────────────────────────────────────────────────  │
│  ▾ Open / In Progress (14)                             │
│    Wave 1 (4)                                          │
│    ○  #152 [P1] Update UI           [✦]  [+]           │
│    [≡] Auth Bundle [auth] #12 #13   1/2  [✦ 65%]       │
│        ●  #12 [P1] Token refresh    [bug]              │
│        ○  #13 [P2] Logout flow                         │
│    ──────────────────────────────────────────────────  │
│    [ Load more (showing 50 of 84) ]                    │
│  ▸ Completed / Closed (32)                             │
└────────────────────────────────────────────────────────┘
```
- **Text Wrapping:** Issue titles truncate cleanly with `text-overflow: ellipsis` on single line; hovering/focusing reveals full title via `SolonyTooltip`. Right-side badges stay `flex-shrink: 0`.
- **Light / Dark:** Status checkmarks/X cutouts use `stroke="var(--sol-bg-canvas)"` (fixing dark `#080d11` cutout artifacts in Light mode). Active tab underline = `2px solid var(--sol-accent)`.

#### `SCR-04` Workspace Mode — Workers Tab (`NAV-04`, `CMP-01`)
```text
┌────────────────────────────────────────────────────────┐
│  Issues (14)    Workers (3)                            │
│                 ═══════════                            │
│  ACTIVE WORKERS (3)    [⇅ Manual / Custom ▾] [+ Worker]│
│  ┌──────────────────────────────────────────────────┐  │
│  │┃ [✦ 40% ████░░░░] Update UI             [💬] [⋯] │  │
│  │┃ Finished full UI audit; authoring DESIGN.md.    │  │
│  │┃ 2m ago • #4b2710b2   [⎇ Git] [📄 2] [⊙ #152]   │  │
│  └──────────────────────────────────────────────────┘  │
│                                                        │
│  SCRATCH TRAY (2)                              [Show]  │
└────────────────────────────────────────────────────────┘
```
- **Masonry & Drag-and-Drop:** SortableJS drag ghost uses `1px dashed var(--sol-accent)` + `--sol-accent-soft`; chosen card uses subtle border highlight without heavy dark shadow.
- **Minimized Card State:** Collapses narrative and footer into a single compact header line with progress + title + actions.

#### `SCR-05` Program HQ Portfolio View (`NAV-05`, `CMP-05`)
```text
┌────────────────────────────────────────────────────────┐
│ [Logo] Program Portfolio [3 Workspaces • 4 Workers]    │
│                           [Hide idle] [↻] [+ Workspace]│
├────────────────────────────────────────────────────────┤
│  ⠿ ▾ Solony  [2 workers]  ~/Desktop/solony        [⋯]  │
│  ┌───────────────────────┐ ┌────────────────────────┐  │
│  │┃ [✦ 40%] Update UI    │ │┃ [100%] Fix CI test    │  │
│  └───────────────────────┘ └────────────────────────┘  │
│                                                        │
│  ⠿ ▸ api-service  [0 workers]  ~/code/api         [⋯]  │
│                                                        │
│  ⠿   legacy-app  [⚠ Unreachable]  ~/old/app       [⋯]  │
│  ┌──────────────────────────────────────────────────┐  │
│  │ Directory ~/old/app is unreachable or missing    │  │
│  │ .solony/workspace.json.                          │  │
│  └──────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────┘
```
- **Deduplication Fix:** Removes the duplicate `Hide idle` and `+ Add Workspace` buttons from `.program-portfolio-bar` (they already live in `.top-bar`).
- **Light / Dark:** Unreachable card uses `--sol-status-warning-soft` background and `--sol-status-warning-border` with high-contrast `--sol-text-primary` body text.

---

### 2. Modals & Dialogs (`DLG-01` – `DLG-06`)

#### Rendered Mockups — All 6 Modals & Chip Picker Listbox (Dark & Light)
![All 6 Modals — Dark](docs/assets/ui-audit/mockups/mockups-dialogs-dark.png)

![All 6 Modals — Light](docs/assets/ui-audit/mockups/mockups-dialogs-light.png)

All 6 modals inherit `SolonyDialog`:
- **Surface:** `--sol-bg-card` on `--sol-bg-scrim` backdrop, `1px solid var(--sol-border-card)`, `--sol-radius-xl`.
- **Keyboard & Focus:** `role="dialog"`, `aria-modal="true"`, `aria-labelledby="modal-title"`, focus trap, `Escape` closes (unless submitting), focus returns to trigger on close.
- **Scroll Safety:** `max-height: calc(100vh - 32px)` with scrollable `#modal-body` and pinned header/footer.

#### `DLG-01` Launch Worker Session Modal (Wide, `max-width: 520px`)
```text
┌────────────────────────────────────────────────────────┐
│ Launch Worker Session                                × │
├────────────────────────────────────────────────────────┤
│ [Optional role="alert" error banner]                   │
│ Worker Session Title / Focus                           │
│ [ Update UI                                          ] │
│                                                        │
│ ┌─ ⊙ GitHub Issues / Bugs ───────────────────────────┐ │
│ │ [⊙ #152 ×]  Search #issue, title, or type #123…    │ │
│ └────────────────────────────────────────────────────┘ │
│ ┌─ ⎇ Git ────────────────────────────────────────────┐ │
│ │ Branch & Worktree Strategy                         │ │
│ │ [ Dedicated Worktree (Isolated Branch)          ▾ ]│ │
│ │ (Conditional: Custom Branch Name input)            │ │
│ └────────────────────────────────────────────────────┘ │
│ ┌─ ✦ AI Model & Instructions ────────────────────────┐ │
│ │ AI Model     [⊙ From #152] │ Execution Mode        │ │
│ │ [ Gemini 4 Neon (Med)  ▾ ] │ [ Standard Exec   ▾ ] │ │
│ │ Additional Instructions (Optional)                 │ │
│ │ [ Specific focus areas, test requirements…       ] │ │
│ └────────────────────────────────────────────────────┘ │
├────────────────────────────────────────────────────────┤
│                                  [ Cancel ] [ Launch ] │
└────────────────────────────────────────────────────────┘
```
- **Key States:** Idle (`Launch`), Submitting (`Launching…`, inputs & Cancel disabled, `Escape` blocked), Failed (red inline `role="alert"` banner, confirm label switches to `Retry`), Model Override (`#152 recommends Gemini 4 Neon` clickable pill with `Enter`/`Space` support).
- **Light / Dark:** Form controls use `--sol-bg-muted` fill + `1px solid var(--sol-border-card)`, focusing to `--sol-accent` border + `--sol-focus-ring`. Grid columns enforce `min-width: 0`.

#### `DLG-02` Edit Worker Details Modal (Wide)
- **Layout:** Optional `role="alert"` error banner → `Worker Title` text input → `GitHub Issues` section with `SolonyChipPicker` (`[⊙ #152 ×]` + live search). Footer: `Cancel` / `Save`.

#### `DLG-03` Archive & Wrap-Up Session Modal
```text
┌────────────────────────────────────────────────────────┐
│ Archive & Wrap-Up Session                            × │
├────────────────────────────────────────────────────────┤
│ [⚠ Active worker warning banner if isWorking]          │
│ [Optional retry error banner]                          │
│ Archive Update UI and move it to Antigravity's         │
│ Archived list.                                         │
│                                                        │
│ ┌─ ⎇ Git Lifecycle ──────────────────────────────────┐ │
│ │ [x] Commit uncommitted changes (3 files)           │ │
│ │     Commit Message: [ feat: wrap up Update UI    ] │ │
│ │ [x] Merge branch (feat/issue-152) into main        │ │
│ │ [x] Prune worktree & delete branch                 │ │
│ │ [x] Push main to origin                            │ │
│ └────────────────────────────────────────────────────┘ │
│ ┌─ ⊙ GitHub Issues ──────────────────────────────────┐ │
│ │ [x] Close linked GitHub Issue #152                 │ │
│ │     Closing Remarks: [ Closed upon completion.   ] │ │
│ └────────────────────────────────────────────────────┘ │
├────────────────────────────────────────────────────────┤
│                                [ Cancel ] [ Archive ]  │
└────────────────────────────────────────────────────────┘
```
- **States:** Smart defaults (checked if progress ≥ 80% / merged; unchecked if discarding early); disabling `Merge` automatically disables & unchecks `Prune`.

#### `DLG-04` Workspace Settings Modal
- **Layout:** Optional error banner → `Workspace Name` + `Description` → `Linear Project Binding (Optional)` section with restrained amber `WIP` pill, subtle `--sol-status-warning-soft` note, 2-col `Linear Team` / `Linear Project` grid (`min-width: 0`), `Two-way Linear ↔ GitHub issue sync is active` checkbox, muted helper text. Footer: `Cancel` / `Save`.

#### `DLG-05` Add Solony Workspace Modal
- **Layout:** Optional error banner → `Workspace Directory Path` input (monospace placeholder `C:/Users/you/projects/my-workspace`). Footer: `Cancel` / `Add Workspace`.

#### `DLG-06` Save Issue View Modal
- **Layout:** Optional error banner → `View Name` input (max 60) → `Search / Filter Query` input (max 500, monospace) → muted hint (`Saved in .solony/workspace.json`). Footer: `Cancel` / `Save View`.

---

### 3. Popovers, Menus & Inline Drawers (`POP-01` – `POP-09`, `DRW-01` – `DRW-02`)

#### Rendered Mockups — All Popovers, Menus, Inline Pickers, Tooltips & Toast (Dark & Light)
![All Popovers, Menus & Pickers — Dark](docs/assets/ui-audit/mockups/mockups-overlays-dark.png)

![All Popovers, Menus & Pickers — Light](docs/assets/ui-audit/mockups/mockups-overlays-light.png)

All popovers and menus inherit `SolonyPopover`: single active overlay at a time, `Escape` + outside-click dismissal, focus restoration to trigger, viewport edge clamping (`opens-down`/`opens-up` + horizontal clamping + `max-height` scroll), and `overflow-wrap: anywhere` for long strings.

#### `POP-01` Git Status Chip & Popover
```text
┌────────────────────────────────────────┐
│ Branch    feat/issue-152-update-ui  📋 │
│ Checkout  Isolated Worktree            │
│ State     ↑2 ahead • ● 3 uncommitted   │
├────────────────────────────────────────┤
│ ▸ Review 3 uncommitted files           │
│ [ feat: update ui tokens             ] │
│ [ Commit changes (3 files)           ] │
│ [ Merge into main (disabled)         ] │
├────────────────────────────────────────┤
│ (Conditional: pre-flight conflict warn │
│  / resolving spinner / error + smart   │
│  recovery button e.g. Ask Worker to    │
│  Resolve & Merge)                      │
└────────────────────────────────────────┘
```
- **Light / Dark:** Popover background `--sol-bg-card`, border `--sol-border-card`; copyable branch `<code>` uses `--sol-bg-muted`; recovery CTA uses `--sol-accent-soft` + `--sol-accent` text; error banner uses `--sol-status-error-soft` + `--sol-status-error`.

#### `POP-02` Linked Issues Chip & Popover
- **Layout:** Header `Linked Issues [2]` → list rows with clickable `#N` GitHub external link + issue title (or `Loading title…` muted italic) — clicking row jumps to Issues tab and highlights row with `--sol-accent-soft` pulse. Closed issues show muted strikethrough.

#### `POP-03` Worker Card Overflow Menu & `POP-05` Workspace Overflow Menu
- **Layout:** Compact `190px` menu on `--sol-bg-card`, `role="menu"`, `ArrowUp`/`ArrowDown` navigation:
  - Worker: `Minimize/Maximize card`, `Edit worker details`, `Archive / Close session` (disabled with tooltip when active), divider, `Terminate worker` (`--sol-status-error` text, `--sol-status-error-soft` hover).
  - Program HQ Workspace: `Remove workspace from Program HQ` (`--sol-status-error`).

#### `POP-04` Waiting Alert Silence Menu
- **Trigger:** Split button `[💬 | ▾]` highlighted in `--sol-status-warning` when `WAITING_FOR_USER` (or muted strikethrough icon when silenced).
- **Menu:** Caption (`Silence alert` or `Silenced • 18h left`), optional `Unsilence alert` + divider, `For 1 day`, `For 1 week`, `Indefinitely`.

#### `POP-06` / `POP-07` / `POP-08` Inline Issue Pickers (Status, Priority, AI Model)
- **Unified Menu Shell:** Compact `role="menu"` popover anchored to the clicked status icon / priority pill / sparkle icon.
- **States:** Active item shows `✓` checkmark and `--sol-accent-soft` tint; `Clear` / `Default` separated by `1px solid var(--sol-border-hairline)`. While saving, trigger disables and shows `.working-dots`. On error, surfaces `SolonyToast` instead of failing silently.

#### `POP-09` Modal Searchable Issue Picker Listbox
- **Layout:** Anchored below `.chip-picker-control`, `role="listbox"`, max-height `200px` scroll, keyboard `ArrowUp`/`ArrowDown`/`Enter`/`Escape`/`Backspace`. Active option uses `--sol-accent-soft` + `--sol-text-primary`. Empty state shows centered `--sol-text-muted` hint.

#### `DRW-01` Issues Search & Saved Views Drawer + `DRW-02` Group By / Order By Drawer
- **Mutual Exclusion:** Opening Search drawer collapses Group/Order drawer and vice versa; `Escape` closes either drawer.
- **Layout:** Recessed `--sol-bg-shell` panel with `1px solid var(--sol-border-hairline)` and `--sol-radius-md`.
  - `DRW-01`: Row 1 = scrollable view pills (`All Issues`, `Active / Waved`, `High Priority (<=P2)`, `Assigned to me`, `All Open`, plus custom views with `×`); Row 2 = search input + clear `×` + conditional `+ Save view`.
  - `DRW-02`: Row 1 = `GROUP BY` (`Wave` | `Priority` | `Created` | `None`) + `Reset`; Row 2 = `ORDER BY` (`Priority` | `Newest` | `Oldest` | `Issue #`). Active pill uses `--sol-accent-soft` + `--sol-accent-border` + `--sol-text-primary`.

---

### 4. Badges, Pills & Tooltips (`BDG-01` – `BDG-12`, `TIP-01` – `TIP-04`)

- **Restrained Badge Matrix (Light & Dark):**
  - Neutral (`#mode-badge`, `.tab-count`, custom labels, `P2`/`P3`/`P?`, artifacts): `--sol-bg-muted` + `--sol-text-muted` + `1px solid var(--sol-border-hairline)`.
  - Accent (`wave:*`, active filter chip, hydration pill, preselected model badge, `ahead` git chip): `--sol-accent-soft` + `--sol-accent` + `--sol-accent-border`.
  - Success (`merged`/`clean` git chip, working sparkle, `done` icon): `--sol-status-success-soft` + `--sol-status-success` + `--sol-status-success-border`.
  - Warning (`dirty` git chip, `P1`, `WIP` badge, waiting chat button): `--sol-status-warning-soft` + `--sol-status-warning` + `--sol-status-warning-border`.
  - Error (`conflict`/`error` git chip, `P0`, `bug` pill, blocked progress): `--sol-status-error-soft` + `--sol-status-error` + `--sol-status-error-border`.
- **Shared Tooltip (`TIP-01` – `TIP-04`):**
  ```text
  ┌──────────────────────────────────┐
  │ Gemini 4 Neon (Medium)           │
  │ 40% • Authored DESIGN.md         │
  └──────────────────────────────────┘
  ```
  Appears on hover (180ms) or keyboard `:focus-visible`, clamped to viewport, `max-width: 260px`, `word-wrap: break-word`, dismisses on `Escape`.

---

### 5. Empty, Loading & Error States (`STA-01` – `STA-16`)

| State Group | Proposed Standardized Treatment (Light & Dark) |
|---|---|
| **Empty States** (`STA-07`, `STA-08`, `STA-14`, `STA-15`) | Clean centered single-line copy in `--sol-text-muted` on `--sol-bg-muted` (dashed `--sol-border-card` for drag-drop worker grids). No decorative illustrations or generic filler. |
| **Loading States** (`STA-01`, `STA-05`, `STA-06`, `STA-09`, `STA-11`, `STA-12`, `STA-13`) | Consistent `--sol-accent` indeterminate/determinate bars, `.working-dots` using `--sol-accent`, and crisp `currentColor` spinner SVGs. All animations pause under `prefers-reduced-motion: reduce`. |
| **Inline & Toast Errors** (`STA-03`, `STA-04`, `STA-10`, `STA-11`, `STA-13`, `STA-16`) | Standardized `role="alert"` banner (`--sol-status-error-soft`, `1px solid var(--sol-status-error-border)`, `--sol-status-error` text). Post-load state fetch errors (`STA-04`) gain a `↻ Retry` button; silent mutation failures (`STA-16`) surface a dismissible bottom-right `SolonyToast`. |
