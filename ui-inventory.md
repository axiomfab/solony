# Solony Sidecar UI Inventory

> **Scope:** Complete audit of every screen, navigation bar, card, list row, modal/dialog, popover, menu, drawer, tooltip, badge/pill, and empty/loading/error state in `sidecars/solony-panel/`.
> **Audit Date:** 2026-11-25 | **Issue:** [#152](https://github.com/lukas-k/solony/issues/152) | **Status:** Audit & Planning (no UI implementation code modified)

---

## Executive Audit Findings (Anti-UI-Slop Discipline)

Following `.agents/skills/anti-ui-slop/reference/audit.md`, the three highest-impact observable defects in the current UI are:

1. **Zero Host Theme Inheritance (Breaks Light Mode & Custom Antigravity Presets):**
   - **Evidence:** `sidecars/solony-panel/ui/styles.css` defines 18 hardcoded dark-slate `:root` variables (`--bg-canvas: #080d11`, `--text-primary: #e2e8f0`, etc.) and contains **230 hardcoded hex values** (66 unique) plus **313 hardcoded `rgb()`/`rgba()` values** (175 unique). Although Antigravity's `/preload.js` pushes host CSS variables (`--background`, `--foreground`, `--card`, `--border`, `--primary`, `--error`, `--warning`, `--success`, etc.) via `theme-change` `postMessage`, Solony ignores all of them and never sets `document.documentElement.dataset.theme`.
   - **Smallest Concrete Correction:** Map Solony's semantic tokens directly to injected `agy` host variables with safe fallbacks, add startup hydration from `~/.gemini/config/config.json` (via `antigravity-sidecar-kit` patterns), and add a `window.addEventListener('message', ...)` listener for `theme-change` that updates `document.documentElement.dataset.theme` dynamically.

2. **Fragmented Overlay, Dialog, and Z-Index Layering:**
   - **Evidence:** `styles.css` uses **13 distinct `z-index` values** (`1`, `2`, `10`, `40`, `45`, `60`, `65`, `70`, `72`, `74`, `75`, `100`, `9999 !important`) across 5 independent overlay systems (`.modal-overlay`, `.git-chip-dropdown`, `.overflow-menu-dropdown`, `.issue-inline-picker-menu`, `.chip-picker-dropdown`). `#modal-overlay` (`index.html:80–89`) lacks `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, Escape-key dismissal, and focus trapping/restoration.
   - **Smallest Concrete Correction:** Consolidate onto a 6-tier `z-index` token scale and extract shared base dialog and popover/menu primitives with consistent Escape/outside-click dismissal, focus management, and viewport clamping.

3. **Inconsistent Native `title` Tooltips, Scattered Feedback States & Concrete Layout Defects:**
   - **Evidence:** The UI relies on **105 native HTML `title="..."` attributes** (89 in `cards.js`, 6 in `app.js`, 5 in `chip-popovers.js`, 3 in `chip-picker.js`, 2 in `modals.js`), many containing multi-line or structured data (artifact lists, model recommendations, progress breakdowns, conflict file lists) that truncate unpredictably and are unreachable via keyboard focus. Meanwhile, 7 inline mutation `catch` blocks in `app.js` log only to `console.error` with no user-visible recovery feedback.
   - **Visual Defects Verified in Live Inventory Captures:**
     * `scr-04-workers-tab.png` & `pop-04-silence-menu.png`: `.card-grid` (`styles.css:498`) renders a permanent `1px dashed` border around non-empty worker grids; `.icon-btn.is-waiting-user` (`styles.css:1231–1248`) strobes with a harsh `0 0 12px rgba(245, 158, 11, 0.85)` neon glow every `0.95s`.
     * `dlg-02-edit-worker-and-picker.png`: `.chip-picker-dropdown` (`position: absolute`) overflows past the bottom of `.modal-card` and covers the `Cancel` / `Confirm` action buttons.
     * `dlg-03-archive-wrapup.png`: `openModal` auto-focuses `#inp-arch-commit`, showing an unstyled default browser focus outline on the checkbox.
     * `dlg-06-save-issue-view.png`: `#modal-body .meta-row` (`justify-content: space-between`) splits `"Saved in"` and `".solony/workspace.json"` across opposite edges of the dialog.
     * `scr-02-uninitialized.png`: Action buttons wrap labels in literal ASCII brackets (`[ Activate Solony Workspace ]`, `[ Initialize as Program HQ ]`).
     * `cards.js:4600, 4602`: `renderIssueStatusIconSvg` hardcodes `stroke="#080d11"` on Done/Canceled SVG cutouts, leaving dark stroke artifacts on Light themes.
   - **Smallest Concrete Correction:** Introduce lightweight accessible `SolonyTooltip` and `SolonyToast` primitives, remove decorative glow/dashed-box clutter on populated grids, clamp/scroll modal pickers cleanly, fix `.meta-row` alignment and button copy, and bind SVG cutout strokes to `--sol-bg-canvas` / `--sol-bg-card`.

---

## 1. Screens & Top-Level Views

| ID | Component | File Path | Trigger | Content | Visual / Screenshot |
|---|---|---|---|---|---|
| `SCR-01` | **Startup Loading & Error View** (`#startup-loading-view`) | `sidecars/solony-panel/ui/index.html:47–76`, `ui/cards.js:5912–5978`, `ui/styles.css:3530–3702` | Initial page load before `/api/state` resolves; live step updates via `/api/loading-status`; retry backoff or terminal error state | Dynamic (phase, step/total, elapsed time, retry count, error message) | ![Startup Loading](docs/assets/ui-audit/inventory/scr-01-startup-loading.png) |
| `SCR-02` | **Uninitialized Repository View** (`UNINITIALIZED` mode) | `sidecars/solony-panel/ui/app.js:993–1014` | `/api/state` returns `mode: 'UNINITIALIZED'` (no `.solony/workspace.json` or `program.json`) | Dynamic (canonical root path, suggested name) + Static actions (`Activate Solony Workspace`, `Initialize as Program HQ`) | ![Uninitialized Repo](docs/assets/ui-audit/inventory/scr-02-uninitialized.png) |
| `SCR-03` | **Workspace Mode — Issues Tab** (`#tab-panel-issues`) | `sidecars/solony-panel/ui/cards.js:5171–5425`, `ui/styles.css:174–489` | Default workspace tab (`activeTab === 'issues'`) or clicking `Issues` tab button | Dynamic (paginated/searched GitHub issues, bundles, sub-issues, wave/priority/date groups, open/closed sections) | ![Issues Tab](docs/assets/ui-audit/inventory/scr-03-issues-tab.png) |
| `SCR-04` | **Workspace Mode — Workers Tab** (`#tab-panel-workers`) | `sidecars/solony-panel/ui/cards.js:5427–5486`, `ui/styles.css:490–800` | Clicking `Workers` tab button (`activeTab === 'workers'`) or jumping from an active issue badge | Dynamic (Active Workers masonry grid + collapsible Scratch Tray grid, SortableJS drag-and-drop) | ![Workers Tab](docs/assets/ui-audit/inventory/scr-04-workers-tab.png) |
| `SCR-05` | **Program HQ Portfolio View** (`#program-portfolio-panel`) | `sidecars/solony-panel/ui/cards.js:5496–5661`, `ui/styles.css:2657–2880` | `/api/state` returns `mode: 'PROGRAM'` | Dynamic (enrolled workspaces list, collapsible workspace sections, worker cards per workspace, unreachable workspace cards) | ![Program Portfolio](docs/assets/ui-audit/inventory/scr-05-program-portfolio.png) |

---

## 2. Persistent Chrome & Navigation

| ID | Component | File Path | Trigger | Content | Visual / Screenshot |
|---|---|---|---|---|---|
| `NAV-01` | **Sticky Top Bar** (`.top-bar`) | `sidecars/solony-panel/ui/index.html:14–44`, `ui/app.js:879–984`, `ui/styles.css:48–128` | Always visible | Dynamic (brand SVG logo, workspace/program title, mode/summary badge, hydration pill, Linear binding button, Settings / Hide Idle / Sync / + Workspace buttons) | Visible at top of `SCR-03` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)) & `SCR-05` ([scr-05-program-portfolio.png](docs/assets/ui-audit/inventory/scr-05-program-portfolio.png)). |
| `NAV-02` | **Workspace Tab Bar** (`.workspace-tabs`) | `sidecars/solony-panel/ui/cards.js:3316–3355`, `ui/tabs.css:1–59` | Rendered in `WORKSPACE` mode | Dynamic (`Issues` count badge, `Workers` count badge, active-working indicator) | Visible in `SCR-03` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)) & `SCR-04` ([scr-04-workers-tab.png](docs/assets/ui-audit/inventory/scr-04-workers-tab.png)). |
| `NAV-03` | **Issues Section Header & Toolbar** (`.issues-header-actions`) | `sidecars/solony-panel/ui/cards.js:5401–5412` | Rendered at top of Issues tab | Dynamic (issue count, repo link / `.solony/issues.json` hint, active filter chip, search toggle `/`, group/order toggle, Refresh button) | Visible in `SCR-03` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)) & `DRW-01` ([drw-01-issues-search-views.png](docs/assets/ui-audit/inventory/drw-01-issues-search-views.png)). |
| `NAV-04` | **Workers Section Header & Sort Control** (`#select-workers-sort`) | `sidecars/solony-panel/ui/cards.js:355–375`, `5466–5474` | Rendered at top of Workers tab | Dynamic (active workers count, sort dropdown: Manual / Recent / Triage / Progress High→Low / Low→High, `+ Worker` CTA) | Visible in `SCR-04` ([scr-04-workers-tab.png](docs/assets/ui-audit/inventory/scr-04-workers-tab.png)). |
| `NAV-05` | **Program Portfolio Action Bar** (`.program-portfolio-bar`) | `sidecars/solony-panel/ui/cards.js:5649–5657`, `ui/styles.css:2665` | Emitted in `PROGRAM` mode DOM, hidden via `body.is-program-mode .program-portfolio-bar { display: none; }` because `.top-bar` owns `Hide idle` & `+ Workspace` | Dynamic (workspace & worker counts, `Hide idle` toggle, `+ Add Workspace` CTA) | Hidden in live `SCR-05` ([scr-05-program-portfolio.png](docs/assets/ui-audit/inventory/scr-05-program-portfolio.png)); dead markup candidate for cleanup. |

---

## 3. Core Data Components (Cards, Rows & Groups)

| ID | Component | File Path | Trigger | Content | Visual / Screenshot |
|---|---|---|---|---|---|
| `CMP-01` | **Worker / Session Card** (`.project-card.session-card`) | `sidecars/solony-panel/ui/cards.js:3159–3314`, `ui/styles.css:523–800` | Rendered in Active Workers grid, Scratch Tray, and Program HQ workspace grids | Dynamic (inline progress bar + sparkle, pin icon, title, chat/silence split control, `⋯` overflow menu, plain inline narrative / archive progress / error text + Retry/Dismiss, quiet borderless footer chips: relative time, `#id`, Git chip, Artifacts pill, Linked Issues chip; supports minimized mode & 6 status tones) | Visible in `SCR-04` ([scr-04-workers-tab.png](docs/assets/ui-audit/inventory/scr-04-workers-tab.png)). |
| `CMP-02` | **Issue Row & Nested Sub-Issue Row** (`.issue-row`, `.issue-subrow`) | `sidecars/solony-panel/ui/cards.js:4690–4829`, `ui/styles.css:351–489` | Rendered inside Open and Completed sections on Issues tab | Dynamic (expand chevron if sub-issues, clickable status icon picker, `#N` external link, clickable priority badge picker, title, type/label/wave pills, sub-issue ratio `done/total`, clickable model picker OR active worker progress ring button, `+` launch worker button or disabled/loading state) | Visible in `SCR-03` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)). |
| `CMP-03` | **Issue Bundle Container Row** (`.issue-bundle-group`, `.issue-bundle-row`) | `sidecars/solony-panel/ui/cards.js:4840–4948`, `ui/styles.css:3233–3252` | Automatically groups 2+ open issues sharing a `bundle:<slug>` label | Dynamic (collapsible layers icon button, bundle title, bundle slug pill, up to 6 member `#N` links + `+N` overflow, `done/total` ratio, model icon, bundle `+` launch button or active worker ring, nested member rows with `1.5px` vertical rail & `34px` left indent) | Visible (`Theme Core` bundle + `#155`, `#156`) in `SCR-03` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)). |
| `CMP-04` | **Collapsible Issue Sections & Subsections** (`.roadmap-section`, `.roadmap-subsection`) | `sidecars/solony-panel/ui/cards.js:4964–5156`, `ui/styles.css:198–344` | `Open / In Progress` (expanded by default) and `Completed / Closed` (collapsed by default); grouped by Wave, Priority, or Created Date | Dynamic (chevron, section title, loaded/total count, Load More button) | Visible (`Open / In Progress`, `Wave 1`, `Wave 2`, `Completed / Closed`) in `SCR-03` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)). |
| `CMP-05` | **Program HQ Workspace Section** (`.program-ws-section`) | `sidecars/solony-panel/ui/cards.js:5496–5598` | Rendered per enrolled workspace in Program HQ | Dynamic (drag handle `⠿`, collapse chevron, workspace name, worker count badge, truncated path with full-path tooltip, `⋯` overflow menu, masonry worker grid) | Visible in `SCR-05` ([scr-05-program-portfolio.png](docs/assets/ui-audit/inventory/scr-05-program-portfolio.png)). |

---

## 4. Modals & Dialogs

All 6 modals share a single static shell (`#modal-overlay` > `.modal-card` in `sidecars/solony-panel/ui/index.html:80–89`, managed by `openModal`/`closeModal` in `ui/modals.js:117–184`).

| ID | Component | File Path | Trigger | Content | Visual / Screenshot |
|---|---|---|---|---|---|
| `DLG-01` | **Launch Worker Session Modal** (wide) | `sidecars/solony-panel/ui/modals.js:658–782`, `921–1344` | Clicking `+ Worker`, issue `+` button, or bundle `+` button | Dynamic (in-modal error banner, Title input, GitHub Issues searchable multi-select chip picker, Git strategy select + conditional custom branch input, AI Model select with live issue-recommendation badge, Execution Mode select, Additional Instructions textarea; `Launching…` / `Retry` states) | ![Launch Worker Modal](docs/assets/ui-audit/inventory/dlg-01-launch-worker.png) |
| `DLG-02` | **Edit Worker Details Modal** (wide) | `sidecars/solony-panel/ui/modals.js:193–249`, `790–911` | Clicking `Edit worker details` in worker card `⋯` menu | Dynamic (in-modal error banner, Worker Title input, GitHub Issues searchable multi-select chip picker) | ![Edit Worker Modal & Picker](docs/assets/ui-audit/inventory/dlg-02-edit-worker-and-picker.png) |
| `DLG-03` | **Archive & Wrap-Up Session Modal** | `sidecars/solony-panel/ui/modals.js:1456–1572`, `1692–1828` | Clicking `Archive / Close session`, `Terminate worker`, or `Retry wrap-up` on worker card | Dynamic (active-worker warning banner, retry error banner, session summary, Git Lifecycle checkboxes: Commit + conditional commit message input, Merge into `main`, Prune worktree, Push `main`; GitHub Issues checkboxes: Close `#N` + conditional closing remarks textarea) | ![Archive Wrap-Up Modal](docs/assets/ui-audit/inventory/dlg-03-archive-wrapup.png) |
| `DLG-04` | **Workspace Settings Modal** | `sidecars/solony-panel/ui/modals.js:1912–2026` | Clicking `⚙ Settings` or `Linear: ...` button in Top Bar | Dynamic (in-modal error banner, Workspace Name, Description, optional Linear Project Binding section with `WIP` badge, WIP note, Team/Project 2-col grid, Two-way sync checkbox) | ![Workspace Settings Modal](docs/assets/ui-audit/inventory/dlg-04-workspace-settings.png) |
| `DLG-05` | **Add Solony Workspace Modal** | `sidecars/solony-panel/ui/modals.js:1835–1905` | Clicking `+ Workspace` in Top Bar or `+ Add Workspace` in Program HQ | Dynamic (in-modal error banner, Workspace Directory Path text input) | ![Enroll Workspace Modal](docs/assets/ui-audit/inventory/dlg-05-enroll-workspace.png) |
| `DLG-06` | **Save Issue View Modal** | `sidecars/solony-panel/ui/modals.js:2033–2141` | Clicking `+ Save view` in Issues search bar when a custom query is active | Dynamic (in-modal error banner, View Name input, Search/Filter Query input, `.solony/workspace.json` hint) | ![Save Issue View Modal](docs/assets/ui-audit/inventory/dlg-06-save-issue-view.png) |

---

## 5. Popovers, Menus & Inline Drawers

| ID | Component | File Path | Trigger | Content | Visual / Screenshot |
|---|---|---|---|---|---|
| `POP-01` | **Git Status Chip & Action Popover** (`.git-chip-dropdown`) | `sidecars/solony-panel/ui/cards.js:2918–3157`, `ui/styles.css:1813–2100` | Hover or click on worker card `Git` chip (hover bridge + click-to-pin + viewport edge flipping) | Dynamic (Branch copy button, Checkout location, State summary, collapsible `<details>` dirty files list up to 15+N, commit message input + Commit button, Merge / Prune / Push buttons, pre-flight conflict warning, resolving banner, error banner + 4 context-aware recovery buttons) | ![Git Popover](docs/assets/ui-audit/inventory/pop-01-git-popover.png) |
| `POP-02` | **Linked Issues Chip & Popover** (`.chip-popover-dropdown`) | `sidecars/solony-panel/ui/chip-popovers.js:305–359` | Hover or click on worker card `#N` issue chip (click chip or row to jump & highlight in Issues tab) | Dynamic (header with count, list of linked issues with external GitHub links, titles or `Loading title…`, open/closed styling, optional error banner) | ![Linked Issues Popover](docs/assets/ui-audit/inventory/pop-02-issues-popover.png) |
| `POP-03` | **Worker Card Overflow Menu** (`.overflow-menu-dropdown`) | `sidecars/solony-panel/ui/cards.js:3291–3299`, `ui/styles.css:1162–1250` | Clicking `⋯` button on worker card | Dynamic (`Minimize/Maximize card`, `Edit worker details`, `Archive / Close session` [disabled if active], `Terminate worker` [danger]) | ![Worker Overflow Menu](docs/assets/ui-audit/inventory/pop-03-worker-overflow-menu.png) |
| `POP-04` | **Waiting Alert Silence Menu** (`.silence-menu-dropdown`) | `sidecars/solony-panel/ui/cards.js:1875–1929`, `ui/styles.css:1304–1380` | Clicking chevron on split Chat button when worker is `WAITING_FOR_USER` | Dynamic (header / silenced remaining duration, `Unsilence alert` when silenced, `For 1 day`, `For 1 week`, `Indefinitely`) | ![Silence Menu](docs/assets/ui-audit/inventory/pop-04-silence-menu.png) |
| `POP-05` | **Program HQ Workspace Overflow Menu** | `sidecars/solony-panel/ui/cards.js:5512–5519` | Clicking `⋯` button on Program HQ workspace header | Static (`Remove workspace from Program HQ` [danger]) | Visible in `SCR-05` ([Program Portfolio](docs/assets/ui-audit/inventory/scr-05-program-portfolio.png)). |
| `POP-06` | **Issue Status Inline Picker Menu** (`.issue-status-menu`) | `sidecars/solony-panel/ui/cards.js:4615–4688`, `ui/styles.css:3374–3490` | Clicking circular status icon on any issue row | Dynamic (Open: `Close as Done`, `Close as Canceled`; Closed: `Reopen`, `Mark as Done`/`Mark as Canceled`) | ![Issue Status Picker](docs/assets/ui-audit/inventory/pop-06-issue-status-picker.png) |
| `POP-07` | **Issue Priority Inline Picker Menu** (`.issue-priority-menu`) | `sidecars/solony-panel/ui/cards.js:3467–3528` | Clicking `P0`–`P4` / `P?` pill on any issue row | Dynamic (`P0 Urgent` through `P3 Low` with active checkmark + `Clear (No priority)`) | ![Issue Priority Picker](docs/assets/ui-audit/inventory/pop-07-issue-priority-picker.png) |
| `POP-08` | **Issue AI Model Inline Picker Menu** (`.issue-model-menu`) | `sidecars/solony-panel/ui/cards.js:3646–3700` | Clicking Sparkle model icon on any idle issue row | Dynamic (discovered canonical model tags + active checkmark + `Default / Clear`) | ![Issue Model Picker](docs/assets/ui-audit/inventory/pop-08-issue-model-picker.png) |
| `POP-09` | **Modal Searchable Issue Picker Listbox** (`.chip-picker-dropdown`) | `sidecars/solony-panel/ui/chip-picker.js:368–439`, `ui/styles.css:2433–2540` | Focusing or typing in `#inp-lw-issue-search` or `#inp-ed-issue-search` inside modals | Dynamic (filtered issue options up to 40, keyboard active highlight, `Closed`/`bug`/`+ Add` badges, empty hint) | Visible open in `DLG-02` ([Edit Worker Modal & Picker](docs/assets/ui-audit/inventory/dlg-02-edit-worker-and-picker.png)). |
| `DRW-01` | **Issues Search & Saved Views Drawer** (`.issues-toolbar-stack`) | `sidecars/solony-panel/ui/cards.js:1102–1192`, `5413–5416` | Clicking Search icon button or pressing `/` on Issues tab | Dynamic (5 built-in view pills + custom saved view pills with `×` delete, search input with spinner/clear, conditional `+ Save view` button) | ![Search & Saved Views Drawer](docs/assets/ui-audit/inventory/drw-01-issues-search-views.png) |
| `DRW-02` | **Issues Group By / Order By Drawer** (`.issues-sort-drawer`) | `sidecars/solony-panel/ui/cards.js:703–779`, `5417` | Clicking `[⇅]` sort toggle button on Issues tab | Dynamic (`GROUP BY`: Wave / Priority / Created / None; `ORDER BY`: Priority / Newest / Oldest / Issue #; conditional `Reset` button) | ![Group By / Order By Drawer](docs/assets/ui-audit/inventory/drw-02-issues-group-order.png) |

---

## 6. Badges, Pills & Status Indicators

| ID | Component | File Path | Trigger | Content | Visual / Screenshot |
|---|---|---|---|---|---|
| `BDG-01` | **Top Bar Mode / Portfolio Summary Badge** (`#mode-badge`) | `ui/index.html:39`, `ui/app.js:904, 937`, `ui/styles.css:103–112` | Always visible in Top Bar | Dynamic (`LOADING`, `WORKSPACE`, `UNINITIALIZED`, or `N Workspaces • M Active Workers`) | Visible in `SCR-01`–`SCR-05` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)). |
| `BDG-02` | **Background Hydration Status Pill** (`#hydration-status-pill`) | `ui/cards.js:5871–5903`, `ui/styles.css:3703–3745` | `state.hydrating === true` | Dynamic (pulsing dot + `Syncing Git & Issues…` / `Discovering models…`) | Visible in Top Bar of `SCR-03` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)). |
| `BDG-03` | **Linear Binding Top-Bar Pill** (`#btn-linear-binding`) | `ui/app.js:950–952` | Workspace has `linear.team` or `linear.project` configured | Dynamic (`Linear: TEAM / Project`, opens Workspace Settings) | Visible in Top Bar of `SCR-03` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)). |
| `BDG-04` | **Worker Inline Progress Pill & Sparkle** (`.card-inline-progress`) | `ui/cards.js:3280–3283`, `ui/styles.css:729–800` | Rendered on all `ATOMIC` worker cards | Dynamic (optional animated sparkle, percentage `0%–100%`, progress track/fill colored by tone: `working`, `healthy`, `waiting`, `completed`, `stalled`) | Visible in `SCR-04` ([scr-04-workers-tab.png](docs/assets/ui-audit/inventory/scr-04-workers-tab.png)). |
| `BDG-05` | **Git Status Chip** (`.git-status-chip`) | `ui/cards.js:2990–3015`, `ui/styles.css:1690–1812` | Worker card footer | Dynamic (repo/worktree SVG + `Git`, 6 tones: `tone-clean`, `tone-ahead`, `tone-dirty`, `tone-conflict`, `tone-merged`, `tone-error`, optional loader dots or error dot) | Visible in `SCR-04` ([scr-04-workers-tab.png](docs/assets/ui-audit/inventory/scr-04-workers-tab.png)) & `POP-01` ([pop-01-git-popover.png](docs/assets/ui-audit/inventory/pop-01-git-popover.png)). |
| `BDG-06` | **Artifacts Count Pill** (`.inline-pill`) | `ui/cards.js:3308` | Worker card footer when `artifactCount > 0` | Dynamic (doc SVG + count, tooltip lists artifact filenames) | Visible in `SCR-04` ([scr-04-workers-tab.png](docs/assets/ui-audit/inventory/scr-04-workers-tab.png)). |
| `BDG-07` | **Issue Row Pills** (Priority, Wave, Bundle, Type, Custom Labels, `#N` Link) | `ui/cards.js:1396`, `2549`, `3444`, `4177`, `4937` | Rendered on issue rows and bundle rows | Dynamic (`P0`–`P4`/`P?`, `W1`, bundle slug, `bug`/`feature`, custom GitHub labels, `#N` link) | Visible in `SCR-03` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)). |
| `BDG-08` | **Active Worker Progress Ring Button** (`.issue-worker-badge`) | `ui/cards.js:4423–4505` | Rendered on open issue/bundle rows with linked active worker(s) | Dynamic (sparkle icon + SVG ring progress + percentage; clicking switches to Workers tab & highlights card) | Visible on `#152` and `Theme Core` in `SCR-03` ([scr-03-issues-tab.png](docs/assets/ui-audit/inventory/scr-03-issues-tab.png)). |
| `BDG-09` | **Active Filter Chip** (`.issues-active-filter-chip`) | `ui/cards.js:1204–1241` | Shown in Issues header when search/view drawer is collapsed and a filter is active | Dynamic (view name or `search: "..."` + `×` clear button) | Verified in `cards.js:1204–1241`; toolbar expanded state shown in `DRW-01` ([drw-01-issues-search-views.png](docs/assets/ui-audit/inventory/drw-01-issues-search-views.png)). |
| `BDG-10` | **Launch Modal Model Recommendation Badge** (`#lw-model-badge`) | `ui/modals.js:590–633`, `762` | Shown in Launch Worker modal when selected issue(s) carry `model:<tag>` | Dynamic (`⊙ From #N` [preselected] or `#N recommends Model` [clickable to re-apply]) | Visible (`⊙ From #157`) in `DLG-01` ([dlg-01-launch-worker.png](docs/assets/ui-audit/inventory/dlg-01-launch-worker.png)). |
| `BDG-11` | **WIP Badge & Note** (`.badge-wip`, `.modal-wip-note`) | `ui/modals.js:1941–1945`, `ui/styles.css:147–165` | Shown in Workspace Settings Linear section | Static (`WIP` badge + explanatory callout) | Visible in `DLG-04` ([dlg-04-workspace-settings.png](docs/assets/ui-audit/inventory/dlg-04-workspace-settings.png)). |
| `BDG-12` | **Working Dots Loader & Archive Spinner** (`.working-dots`, `.archive-progress-spinner`) | `ui/cards.js:14, 23`, `ui/styles.css:643–674` | Active Git ops, issue state updates, worker launch pending, archive wrap-up steps | Static animated indicators | Verified in `cards.js:14, 23` and [worker_card_yellow_pct_loading_bug.png](docs/assets/worker_card_yellow_pct_loading_bug.png). |

---

## 7. Tooltips (105 Native `title` Surfaces)

| ID | Category | File Path | Trigger | Content | Visual / Screenshot |
|---|---|---|---|---|---|
| `TIP-01` | **Worker Card Progress & Narrative Tooltips** | `ui/cards.js:2458–2515`, `3280`, `3302` | Hover on progress bar, card title, or truncated narrative | Dynamic (multi-part status, model label, checkpoint reason, full narrative) | [issue-worker-card-tooltips.jpg](.github/assets/issue-worker-card-tooltips.jpg) |
| `TIP-02` | **Worker Card Footer Chip Tooltips** (Git, Artifacts, Issues) | `ui/cards.js:2693`, `3000–3008`, `ui/chip-popovers.js:320–322` | Hover on Git chip, Artifacts pill, or Issues chip | Dynamic (worktree path, conflict file list, artifact filenames, linked issue summary) | Visible in [issue-worker-card-tooltips.jpg](.github/assets/issue-worker-card-tooltips.jpg). |
| `TIP-03` | **Issue Row & Bundle Tooltips** (Status, Priority, Model, Worker Ring, Bundle) | `ui/cards.js:1340–1376`, `3490`, `3662`, `4352–4422`, `4899` | Hover on issue row controls or truncated titles | Dynamic (model tag resolution, active worker breakdown, bundle member summaries) | *Not captured* — native OS tooltips cannot be reliably captured in headless mode. |
| `TIP-04` | **Action & Navigation Tooltips** | `ui/index.html:42`, `ui/app.js:912–960`, `ui/cards.js:5408–5410` | Hover on toolbar buttons, workspace paths, disabled controls | Static / Dynamic (shortcut hints like `Search & Saved Views (/)`, disabled lock reasons) | *Not captured* — native `title` attributes. |

---

## 8. Empty, Loading & Error States

| ID | State | Category | File Path | Trigger | Content |
|---|---|---|---|---|---|
| `STA-01` | **Startup Connecting / Determinate Progress** | Loading | `ui/cards.js:5912–5978`, `ui/app.js:534–643` | Initial load before `/api/state` returns | Dynamic (indeterminate or step `N of M` bar, phase label, detail, elapsed seconds) |
| `STA-02` | **Startup Retry Backoff** | Loading / Error | `ui/app.js:688–707` | Initial `/api/state` fails (attempts 1–4) | Dynamic (`Waiting for Solony sidecar…`, `Retry N of 5`) |
| `STA-03` | **Startup Terminal Connection Error** | Error | `ui/app.js:708–717`, `ui/cards.js:5961–5962` | All 5 startup attempts fail | Dynamic (red progress bar, error message, `↻ Retry` button) |
| `STA-04` | **Post-Load Refresh Error** | Error | `ui/app.js:718–720` | Manual non-silent refresh fails after initial load | Dynamic (raw `.project-card` with `Error loading Solony state: ...` — no Retry button!) |
| `STA-05` | **Issues Initial / Search / Refresh Loading** | Loading | `ui/cards.js:1163`, `5323–5328`, `5410` | Initial decoupled fetch, search debounce, or Refresh click | Dynamic (`Loading GitHub issues…`, `Searching GitHub issues…`, search spinner, `↻ Syncing…`) |
| `STA-06` | **Issues Load More Pagination & Loading** | Loading | `ui/cards.js:5008–5050`, `ui/app.js:336–409` | `hasMore === true` on Open or Completed sections | Dynamic (`Load more (showing X of Y)` / `Loading…` disabled state) |
| `STA-07` | **Issues Empty States** (Default & Search/View No-Match) | Empty | `ui/cards.js:339–343` (`.roadmap-empty-text`), `5325, 5328` | Zero open or closed issues (or zero search matches) | Static (`No open or in-progress issues`, `No closed issues`, `No open issues match this search or view`) |
| `STA-08` | **Workers Empty Grids** (Active Workers & Scratch Tray) | Empty | `ui/cards.js:5475, 5482`, `ui/styles.css:514–521` | Zero active workers or zero scratch sessions | Static CSS `::after` via `data-empty-hint` (`No active workers`, `No scratch sessions`) |
| `STA-09` | **Worker Card Archiving & Conflict-Resolving States** | Loading | `ui/cards.js:3226–3251`, `ui/styles.css:630–641` | Server archive wrap-up active or worker resolving merge conflict | Dynamic (dimmed card, spinning archive progress narrative `1/4 - Merging branch…`, locked actions) |
| `STA-10` | **Worker Card Archive Error & Recovery** | Error | `ui/cards.js:3244–3251` | Archive wrap-up fails or pauses on conflict | Dynamic (red narrative banner + `Retry wrap-up` and `Dismiss` buttons) |
| `STA-11` | **Git Popover Loading Pill, Conflict Warning & Error Recovery** | Loading / Error | `ui/cards.js:3110–3142` | Git mutation in flight, pre-flight conflict, or Git error | Dynamic (floating `.git-loading-status`, `.git-dropdown-warning`, `.git-dropdown-error` + contextual recovery buttons) |
| `STA-12` | **Issue Chip Popover Metadata Loading** | Loading | `ui/chip-popovers.js:334–335` | Linked issue number not yet in cached workspace issues | Static (`Loading title…` while background refresh runs) |
| `STA-13` | **Modal Submitting & In-Modal Error Banners** | Loading / Error | `ui/modals.js:77–97`, `222`, `709`, `1503`, `1850`, `1929`, `2047` | Modal form submission in progress or validation/API error | Dynamic (`Launching…` disabled buttons; `role="alert"` red error banner + `Retry` label on launch failure) |
| `STA-14` | **Chip Picker Empty Autocomplete** | Empty | `ui/chip-picker.js:373–375`, `550–552` | No matching issues in modal picker dropdown | Static (`No matching issues — type #123 to link directly` / `No cached open issues…`) |
| `STA-15` | **Program HQ Empty & Unreachable States** | Empty / Error | `ui/cards.js:5521–5542`, `5643–5645` | Zero enrolled workspaces, all idle hidden, or missing workspace dir | Dynamic (`No workspaces enrolled`, `All N workspaces are idle.`, `.program-ws-unreachable-card`) |
| `STA-16` | **Silent Console-Only Mutation Failures** *(Gap)* | Error *(missing UI)* | `ui/app.js:324`, `403`, `1351`, `1454`, `2501`, `2571`, `2594` | Issue status/priority/model update, pagination, or view delete fails | Currently logs only to `console.error` — needs a subtle inline/toast error banner. |

---

## Visual Capture Notes

- **Live Headless Captures (`docs/assets/ui-audit/inventory/` — 19 PNGs):** Every top-level screen (`SCR-01`–`SCR-05`), all 6 modals (`DLG-01`–`DLG-06`), both inline drawers (`DRW-01`–`DRW-02`), and all interactive popovers/menus (`POP-01`–`POP-09`, with `POP-05` in `SCR-05` and `POP-09` open inside `DLG-02`) were captured directly from the unmodified `sidecars/solony-panel/ui/` bundle rendered in headless Chrome at 2x DPI and individually verified.
- **Not Captured Live:** Native OS `title="..."` tooltips (`TIP-01`–`TIP-04`) do not render inside headless Chrome screenshots (historical example linked in `.github/assets/issue-worker-card-tooltips.jpg`), and `STA-16` currently has no UI surface to capture (logs to `console.error` only).
