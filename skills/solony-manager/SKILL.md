---
name: solony-manager
description: Manage Solony Workspaces, Programs, GitHub Issues, Linear bindings, and Atomic Worker Sessions directly from chat. Activate when the user asks to initialize Solony, elevate a session to an atomic project, triage/create/update GitHub issues, or inspect project status.
---

# Solony Manager Skill

Solony separates enduring **Workspaces** (`.solony/workspace.json`) from fluid **Projects** (`SCRATCH` -> `ATOMIC`), running an **Issues-only workflow** backed by the workspace's configured `issueTracker` (**GitHub Issues** by default, or **Linear**). Both the **Sidecar UI** and you (the **Chat Agent**) read and write the exact same JSON files inside `<canonical-root>/.solony/`.

## 1. File Locations (`<canonical-root>/.solony/`)

Always resolve the canonical Git root via `git rev-parse --path-format=absolute --git-common-dir` (stripping trailing `/.git`) so linked worktrees share state cleanly.

1. **Workspace Config (`<canonical-root>/.solony/workspace.json`)**:
   - Stores `workspaceId`, `name`, `enabled`, `description`, `issueTracker` (`"github"` | `"linear"`, default `"github"`), and `linear` binding (`{ team, project, githubSync }`).
   - When `issueTracker` is `"linear"`, `linear.team` / `linear.project` scopes all board, sidecar, and MCP issue operations directly to Linear (with alphanumeric keys like `AXI-12`).
   - When `issueTracker` is `"github"`, an optional `linear` binding can still associate the workspace with a Linear team/project for milestone grouping.
2. **Sessions & Atomic Projects (`<canonical-root>/.solony/sessions/<conversationId>.json`)**:
   - Gitignored via `.git/info/exclude` (`.solony/sessions/`).
   - Starts as thin `"tier": "SCRATCH"`.
   - When promoted to `"tier": "ATOMIC"`, enriched with `title`, `issue`, `issues`, `status`, `progress: { percent, source }`, and `decisions`.

## 2. Solony MCP Tools (Preferred for Workspace, Session & Issue Mutations)

The Solony plugin ships a stdio MCP server (`solony`, registered via `mcp_config.json`). **Always prefer these tools over editing `.solony/` files by hand**: they validate input (fail fast with `CRITICAL:` errors), write atomically, keep `issue` / `issues` / `issuesExplicit` consistent, refresh `.solony/issues.json`, and sync the Antigravity sidebar title (`[#50] Title`).

### Session Tools (require `workspacePath` and `conversationId`)

| Tool | Extra arguments | Effect |
|---|---|---|
| `solony_get_session` | – | Read the stored session (tier, title, issues, progress, git). |
| `solony_attach_issue` | `issues` (`8`, `"#8"`, `"#8, #9"`, or array) | Merge issues into the session. |
| `solony_detach_issue` | `issues` | Remove attached issues (errors if not attached). |
| `solony_update_session` | `title?`, `tier?` (`ATOMIC`/`SCRATCH_LOCKED`) | Rename, promote, or demote. |
| `solony_set_progress` | `percent` (0-100 int), `status` (`IN_PROGRESS`/`WAITING_FOR_USER`/`BLOCKED`/`COMPLETED`), `reason` | Record an authoritative board checkpoint. |

### Mandatory Atomic Project Lifecycle Rule

Every **Atomic Project** session MUST report progress to the Solony board via `solony_set_progress` (do not end a session after finishing work without updating board progress):
1. **On Start:** Call `solony_set_progress` with `status: "IN_PROGRESS"` and an initial `percent` (e.g., `5`–`15`) once you begin working on the task.
2. **At Intermediate Checkpoints (~Every 10–20%):** Call `solony_set_progress` at meaningful intermediate checkpoints — roughly every ~10–20% of progress or upon completing each major sub-step — with a concise 1-sentence `reason` (never only at start and completion, and never fake or interpolate percentages), or set `status: "WAITING_FOR_USER"` / `"BLOCKED"` if paused for user input or blocked.
3. **Before Concluding:** Always call `solony_set_progress` with `percent: 100`, `status: "COMPLETED"`, and a 1-sentence `reason` once all deliverables and verification are complete.

### Workspace, Model & GitHub Issue Tools

| Tool | Extra arguments | Effect |
|---|---|---|
| `solony_get_workspace_config` | – | Read workspace metadata (`workspaceId`, `name`, `description`, `enabled`, `issueTracker`) and Linear project binding (`linear: { team, project, githubSync }`). |
| `solony_update_workspace_config` | `name?`, `description?`, `enabled?`, `issueTracker?` (`"github"`/`"linear"`), `linear?` (`{ team?, project?, githubSync? }` or `null`) | Update workspace metadata, switch `issueTracker`, and/or bind/unbind a Linear project in `.solony/workspace.json`. |
| `solony_get_available_models` | `refresh?` (`boolean`), `workspacePath?` | List discovered Antigravity models, `activeModelId`, and canonical `model:<tag>` aliases. |
| `solony_list_issues` | `state?` (`OPEN`/`CLOSED`/`ALL`), `type?` (`bug`/`feature`/`task`), `wave?`, `bundle?`, `priority?` (`P0`–`P4`), `sortBy?` (`default`/`wave`), `forceRefresh?` | List workspace issues from the active tracker (`github` or `linear`) and bundle summaries, optionally filtered/sorted by wave, bundle, or priority. |
| `solony_create_issue` | `title`, `modelTag`, `body?`, `wave?` (`1`, `2`), `bundle?` (`"when-ui"`), `priority?` (`"P0"`–`"P4"`), `labels?` | Create an issue in the active tracker (`github` or `linear`) with validated `model:<tag>` (and optional `P0`–`P4`, `wave:<INTEGER>`, `bundle:<slug>`) labels, auto-creating missing labels and refreshing the local cache. |
| `solony_update_issue` | `issueNumber` (`#N` or `"AXI-12"`), `title?`, `body?`, `modelTag?`, `wave?` (`1`/`null`), `bundle?` (`"when-ui"`/`null`), `priority?` (`"P0"`–`"P4"`/`null`), `addLabels?`, `removeLabels?` | Update an issue in the active tracker and swap/clear outdated `model:*`, `wave:*`, `bundle:*`, and `P0`–`P4` priority labels atomically. |
| `solony_close_issue` | `issueNumber` (`#N` or `"AXI-12"`), `comment?` | Close an issue in the active tracker and immediately refresh the local cache. |
| `solony_reopen_issue` | `issueNumber` (`#N` or `"AXI-12"`), `comment?` | Reopen an issue in the active tracker and immediately refresh the local cache. |

### Issue Creation, Priority (`P0`–`P4`), Model Labeling, Waves & Bundling Rules

Whenever you file or update a GitHub issue in a Solony workspace, you **MUST** attach and maintain a single `model:<tag>` label indicating the best-fit execution model and a `P0`–`P4` priority label, and use `wave:<INTEGER>` / `bundle:<slug>` labels when sequencing or grouping work:
1. **New Issues (`solony_create_issue`):** Query `solony_get_available_models` to inspect the live catalog (`models` and `canonicalTags`) and select a `modelTag` (base tag, effort-qualified tag like `<model>-<effort>`, or exact model id) matching task complexity and delegation scope:
   - **Lightweight / fast model (`low`/`medium` effort):** scoped single-surface fixes, copy/CSS tweaks.
   - **Mid-tier model (`medium`/`high` effort):** multi-file features, UI + backend wiring.
   - **Top-tier model (`high`/`xhigh`/`max` effort):** complex architecture, concurrency, tricky debugging.
   - **Orchestrator model:** large epics, multi-surface bundles, or cross-cutting refactors that benefit from subagent delegation.
   `solony_create_issue` validates the tag and auto-creates the `model:<tag>` label in the active tracker if it does not exist yet.
2. **Priority Labeling (`P0`–`P4`, Default `P2`):** When filing a new issue or bug, **default to `priority: "P2"`** unless good judgment identifies it as higher or lower severity:
   - **`P0` (Critical / Blocker)** or **`P1` (High):** Security vulnerabilities, data loss/corruption, crashes/outages, or regressions breaking core UX.
   - **`P2` (Medium — Default):** Standard bugs, features, and improvements.
   - **`P3` (Low)** or **`P4` (Backlog):** Minor visual polish, nice-to-have tweaks, or deferred backlog items.
   `solony_create_issue` / `solony_update_issue` validate and auto-create `P0`–`P4` labels in GitHub (and swap/clear outdated priority labels atomically on update).
3. **Updated Issues & Model Assessment Requests (`solony_update_issue`):** Whenever you edit, expand, or narrow an existing issue's scope or subtasks, re-evaluate its `model:<tag>` (and `P0`–`P4` priority if severity changed). Likewise, **whenever the user asks which model to use for an existing issue/bug** (e.g., *"what model should I use for #124?"*), **automatically apply** the recommended `model:<tag>` label right away via `solony_update_issue` instead of just suggesting it and asking for permission. `solony_update_issue` automatically removes any old `model:*` label and applies the new one so at most one `model:*` label remains per issue.
4. **Execution Waves (`wave:<INTEGER>`) & `P3`/`P4` Exclusion:** Pass `wave` (`1`, `2`, ...) to `solony_create_issue` / `solony_update_issue` (or `null` to clear) to order independent vs. dependent issues into execution waves. **Ignore `P3` and `P4` issues by default when organizing issues into `wave:<N>` labels** — do not assign `wave:<N>` to `P3`/`P4` issues unless the user explicitly asks to include `P3`/`P4` issues or names specific issue numbers. Query `solony_list_issues` with `wave` or `sortBy: "wave"` when dispatching workers wave-by-wave.
5. **Issue Bundling (`bundle:<slug>`):** When multiple peer issues touch overlapping files or belong in one cohesive worker pass, attach a shared `bundle:<slug>` label (e.g. `bundle: "when-ui"`) via `solony_create_issue` / `solony_update_issue` instead of creating synthetic umbrella issues (reserve GitHub sub-issues for multi-worker Epic decomposition). In the Solony `Issues` tab, open issues sharing `bundle:<slug>` group under one bundle row whose `+` button launches a single worker addressing and closing all bundled issues together.

### Active Issue Tracker Workflow (`github` vs. `linear`)

Always check `issueTracker` via `solony_get_workspace_config` before referencing issue keys:
1. **Linear-native Workspaces (`issueTracker: "linear"`):**
   - Use `solony_list_issues`, `solony_create_issue`, `solony_update_issue`, `solony_close_issue`, and `solony_reopen_issue` directly — they route natively to Linear via `linear-issues.mjs` and refresh `.solony/linear-issues.json`.
   - Pass Linear issue keys (e.g. `"AXI-12"`) to `issueNumber` and `solony_attach_issue` / `solony_detach_issue`.
   - No GitHub duplicate-prevention workaround is needed because GitHub Issues is not used as the tracker.
2. **GitHub Workspaces (`issueTracker: "github"`, Default):**
   - Issues use `#N` references and `.solony/issues.json`.
   - If an optional `linear` binding with `githubSync: true` is also configured for hybrid milestone tracking, avoid creating duplicate issues by either creating Linear-first and running `solony_list_issues(..., forceRefresh: true)` or creating via `solony_create_issue` and updating the auto-synced Linear issue by its existing `id`.

## 3. Common Chat Operations (Manual Fallback)

Use this file-level procedure only when the MCP server is unavailable.

### Elevate Current Session to an Atomic Project
When the user says *"Elevate this session to an atomic project for issue #42"*:
1. Read `<canonical-root>/.solony/sessions/<conversationId>.json`.
2. Set `"tier": "ATOMIC"`, `"status": "IN_PROGRESS"`, and enrich `"title"`, `"issue": "#42"`, and `"issues": ["#42"]`.
3. Write the updated JSON back to disk.
