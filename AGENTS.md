# Solony — Agent & Developer Architecture Guide

This document is automatically loaded into Antigravity agent sessions working on **Solony**. Read this guide before modifying source files so you do not need redundant codebase discovery steps.

---

## 1. Repository & Runtime Topology

Solony is an Antigravity (`agy`) plugin consisting of five layers running an **Issues-only workflow** backed by GitHub Issues (with roadmaps and milestones maintained externally in Linear when needed):

1. **Core Engine (`src/core/*.mjs`)** — Pure Node.js ES modules (`node:fs`, `node:path`, `node:child_process`) with zero external npm runtime dependencies:
   * `solony-core.mjs`: Public barrel file exporting all core functions.
   * `git-resolver.mjs`: Resolves linked Git worktrees back to the canonical repository root (`resolveCanonicalRoot`), reads branch/dirty/ahead/merged state (`getGitMetadata`, `resolveSessionGitState`), and provisions isolated `.solony/worktrees/<slug>` checkouts (`ensureWorktree`).
   * `initializers.mjs`: Scaffolds `.solony/workspace.json`, `.solony/program.json`, and `.solony/sessions/`, and validates/reads/updates workspace config including optional Linear project binding (`normalizeLinearConfig`, `getWorkspaceConfig`, `updateWorkspaceConfig`).
   * `github-issues.mjs`: Parses GitHub remotes, queries `gh issue list` / GraphQL sub-issues with TTL caching and `.solony/issues.json` fallback, extracts structured worker labels (`parseIssueWorkerLabels`: `model:*`, `wave:*`, `mode:*`, `bundle:*`, `P0`–`P4`), categorizes `bug` vs `feature` issues with hierarchical `subIssues` support (`categorizeIssue`), sorts issues naturally by wave (`compareWaveValues`, `sortIssuesByWave`), summarizes peer issue bundles (`summarizeIssueBundles`), and enriches issues with active worker progress (`enrichIssuesWithSessions`).
   * `session-manager.mjs` & `brain-inspector.mjs`: Harvests live session state, progress percentages, and waiting-for-user status from `~/.gemini/antigravity/brain/<id>` and `~/.gemini/antigravity/annotations/<id>.pbtxt`; manages `SCRATCH` and `ATOMIC` transitions.
   * `card-ordering.mjs`: Deterministic, pinned-first card ordering using `.solony/board-order.json` so live polling updates never cause cards to jump.
   * `issue-tracker.mjs`: Pluggable `IssueTrackerProvider` contract & registry (`registerIssueTracker`, `getIssueTracker`, `resolveWorkspaceTracker`, `findTrackerForKey`, `validateIssueTrackerProvider`). Built-in providers live in `trackers/github-tracker.mjs` and `trackers/linear-tracker.mjs`; each implements `parseKey`/`formatKey`/`extractKeys`, `getIssues`/`refreshInBackground`/`searchAndPaginate`/`getStatus`, and `createIssue`/`updateIssue`/`closeIssue`/`reopenIssue` plus `capabilities` (`milestones`, `subIssues`, `nativePriority`, `branchName`). **Never branch on `issueTracker === 'linear'` in callers** — resolve the provider and call the contract; UI reads `workspace.trackerDisplayName` / `trackerCapabilities` / `trackerStatus` / `availableIssueTrackers` from `/api/state`.
   * `tracker-registry.mjs`: Import-free registry primitives re-exported by `issue-tracker.mjs`. `initializers.mjs` consults it so `issueTracker` accepts built-ins (`github`, `linear`) plus any registered provider id (`listValidIssueTrackerIds`); unregistered persisted ids degrade to `github`.
   * `linear-client.mjs`: Linear credentials (`~/.gemini/antigravity/plugin_data/solony/credentials.json`), GraphQL transport, API key verification, and teams/projects catalog. Linear issues & native milestones live in `linear-issues.mjs`; the legacy hybrid GitHub-attachment milestone stitching was removed in #196.
   * `issue-validation.mjs`: Tracker-agnostic validators (`validateIssueModelTag`, `validateIssueWave`, `validateIssueBundle`, `validateIssuePriority`) and list filtering shared by all providers.
   * `portfolio-aggregator.mjs`: Combines workspace metadata, GitHub issues, atomic projects, and scratch sessions into the board state payload (`getWorkspaceBoardState`, `getProgramPortfolioState`). Includes crash-resilient JSON reading (`readJsonDirectory` skips NUL-byte corrupted files).
   * `model-catalog.mjs` & `worker-launcher.mjs`: Formats standardized sidebar titles (`[#1] Title`), updates `.pbtxt` annotations (`syncAnnotationTitle`), dynamically discovers Antigravity models (`discoverAvailableModels`), resolves `model:<tag>` aliases (`resolveModelIdForTag`, `buildCanonicalModelTags`, `getAvailableModelsCatalog`), and prepares worktree/prompt payloads (`prepareWorkerLaunch`).

2. **Sidecar Panel (`sidecars/solony-panel/`)**:
   * `server.mjs`: `SidecarApp` HTTP server exposing `/api/state`, `/api/workspace-config`, `/api/models`, `/api/prepare-launch`, `/api/elevate`, `/api/demote`, `/api/session-update`, `/api/github-issues`, `/api/issue-state`, `/api/issue-update`, `/api/reorder-cards`, and the overridden `/_sidecar/new-conversation` endpoint (which passes both `--model` and `--title` to `agentapi new-conversation`).
   * `ui/index.html`, `ui/styles.css`, `ui/tabs.css`: Sidecar HTML shell and dark-slate CSS styles.
   * `ui/cards.js` (`window.SolonyCards`): Pure HTML rendering functions for Workspace tabs (`Issues`, `Workers`), GitHub issue rows/bundles/sections (`renderIssueRow`, `renderIssueBundleRow`, `groupOpenIssuesIntoBundles`, `renderIssuesSection`), issue pills, git status badges, and session cards.
   * `ui/modals.js` (`window.SolonyModals`): Modal controller and form builders (Workspace Settings, Edit Session, Launch Worker Session, Archive Session).
   * `ui/chip-picker.js` & `ui/chip-popovers.js`: Multi-select GitHub issue chip pickers and worker-card issue popover chips.
   * `ui/reconciler.js` (`window.SolonyReconciler`): In-place DOM reconciliation for the Workers board during 3-second polling ticks.
   * `ui/drag-drop.js` (`window.SolonyDragDrop`): SortableJS integration for promoting/demoting/reordering cards and workspaces.
   * `ui/app.js`: Top-level state loop, event delegation, and API client.

3. **Lifecycle Hook (`hooks/solony-hook.mjs` & `hooks/hooks.json`)**:
   * Runs on `SessionStart`, `PreInvocation`, and `Stop` to record `.solony/sessions/<conversationId>.json`, auto-elevate sessions on feature branches, sync `.pbtxt` sidebar titles, and inject the `[Solony Checkpoint Rule]`.

4. **Skill Guide (`skills/solony-manager/SKILL.md`)**:
   * Agent instructions for chat-driven workspace, issue, Linear sync, and atomic worker session management.

5. **MCP Service (`src/mcp/solony-mcp-server.mjs`, `src/mcp/tool-schemas.mjs`, `mcp_config.json`)**:
   * Dependency-free stdio JSON-RPC MCP server registered as `solony` that exposes 13 tools:
     * Workspace tools: `solony_get_workspace_config` and `solony_update_workspace_config` (delegating to `src/core/initializers.mjs`, reading/updating `.solony/workspace.json` metadata and optional Linear binding `{ team, project, githubSync }`).
     * Session tools: `solony_get_session`, `solony_attach_issue`, `solony_detach_issue`, `solony_update_session`, and `solony_set_progress` (delegating to `src/core/session-mutations.mjs`, writing through `session-manager.mjs` and syncing `.pbtxt` titles; progress uses `source: 'AGENT_MCP'`).
     * Model catalog tool: `solony_get_available_models` (delegating to `src/core/model-catalog.mjs`).
     * GitHub issue tools: `solony_list_issues`, `solony_create_issue`, `solony_update_issue`, `solony_close_issue`, and `solony_reopen_issue` (delegating to `src/core/issue-mutations.mjs`, wrapping `github-issues.mjs`, validating/auto-creating/swapping `model:<tag>`, `wave:<INTEGER>`, `bundle:<slug>`, and `P0`–`P4` labels, filtering/sorting by wave, bundle, or priority, and refreshing `.solony/issues.json` immediately on mutations).
   * Destructive Git actions (`merge`, `push`, `prune`, `commit`) are intentionally omitted from MCP tools.

---

## 2. Critical Engineering Conventions

1. **UI Modules Must Be Node-Testable (`globalThis` IIFE Pattern):**
   * UI files in `sidecars/solony-panel/ui/` (`cards.js`, `modals.js`, `reconciler.js`, `drag-drop.js`) are imported directly by Node unit tests (`tests/test_ui_tabs.mjs`) without a browser DOM.
   * Always wrap UI helper modules in `(function () { const root = typeof window !== 'undefined' ? window : globalThis; ... root.SolonyX = { ... }; })();` and pass `doc` (`document`) explicitly into DOM-mutating functions so unit tests can pass mock `doc` objects.
2. **Dark Theme & CSS Grid Constraints (`styles.css`):**
   * All form controls (`.form-group input`, `.form-group select`, `.form-group textarea`) must use dark-slate styling (`background: rgba(255, 255, 255, 0.06); color: inherit; box-sizing: border-box; width: 100%;`).
   * Any multi-column CSS grid containing `<select>` or `<input>` elements must set `min-width: 0` on grid children so long option labels do not overflow the modal card.
3. **Testing Contract (`npm test`):**
   * Uses Node's built-in test runner (`node --test tests/*.mjs`).
   * Every new exported function must have unit tests covering **1 Happy Path** and **2 Failure Paths** (strict input validation throwing `TypeError` or `Error` with `CRITICAL:` prefix).
4. **Conventional Commits & Automated Releases (`release-please`):**
   * Use Conventional Commit prefixes on commits merged to `main` (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`, `ci:`). `feat:` and `fix:` commits drive automated `CHANGELOG.md` entries and version bumps via `.github/workflows/release-please.yml`, keeping `package.json`, `plugin.json`, and `sidecars/solony-panel/package.json` in sync.
   * After merging a `release-please` Release PR on GitHub, run `git pull` on `main` locally (and re-sync the installed global plugin) before starting new work so your local checkout includes the bumped version manifests and `CHANGELOG.md`.

---

## 3. Syncing to the Installed Global Plugin (MANDATORY)

Antigravity serves the live Solony sidecar and hooks from the **installed global plugin directory**:
`C:\Users\lukas\.gemini\config\plugins\solony` (or `~/.gemini/config/plugins/solony`).

Whenever you finish and merge changes into `main` in `c:\Users\lukas\Desktop\solony`, you **MUST** sync `src/`, `hooks/`, `sidecars/`, and `skills/` to the installed plugin directory so the live UI reflects your changes immediately:

```powershell
$repo = "c:\Users\lukas\Desktop\solony"
$plugin = "C:\Users\lukas\.gemini\config\plugins\solony"
foreach ($d in @("src", "hooks", "sidecars", "skills")) {
  Get-ChildItem -Path (Join-Path $repo $d) -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($repo.Length + 1)
    $dest = Join-Path $plugin $rel
    $destDir = Split-Path $dest -Parent
    if (-not (Test-Path $destDir)) { New-Item -ItemType Directory -Path $destDir -Force | Out-Null }
    Copy-Item -Path $_.FullName -Destination $dest -Force
  }
}
Copy-Item -Path (Join-Path $repo "mcp_config.json") -Destination (Join-Path $plugin "mcp_config.json") -Force
```
