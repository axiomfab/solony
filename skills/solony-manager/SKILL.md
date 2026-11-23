---
name: solony-manager
description: Manage Solony Workspaces, Programs, GitHub Issues, Linear bindings, and Atomic Worker Sessions directly from chat. Activate when the user asks to initialize Solony, elevate a session to an atomic project, triage/create/update GitHub issues, or inspect project status.
---

# Solony Manager Skill

Solony separates enduring **Workspaces** (`.solony/workspace.json`) from fluid **Projects** (`SCRATCH` -> `ATOMIC`), running an **Issues-only workflow** backed by GitHub Issues (with roadmaps and milestones maintained externally in Linear when needed). Both the **Sidecar UI** and you (the **Chat Agent**) read and write the exact same JSON files inside `<canonical-root>/.solony/`.

## 1. File Locations (`<canonical-root>/.solony/`)

Always resolve the canonical Git root via `git rev-parse --path-format=absolute --git-common-dir` (stripping trailing `/.git`) so linked worktrees share state cleanly.

1. **Workspace Config (`<canonical-root>/.solony/workspace.json`)**:
   - Stores `workspaceId`, `name`, `enabled`, `description`, and optional `linear` binding (`{ team, project, githubSync }`).
   - Optional `linear` binding associates the workspace with a Linear team/project (where roadmaps and milestones live) and records whether two-way Linear ↔ GitHub sync is active (e.g. `{ "team": "ENG", "project": "Solony", "githubSync": true }`).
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
| `solony_get_workspace_config` | – | Read workspace metadata (`workspaceId`, `name`, `description`, `enabled`) and optional Linear project binding (`linear: { team, project, githubSync }`). |
| `solony_update_workspace_config` | `name?`, `description?`, `enabled?`, `linear?` (`{ team?, project?, githubSync? }` or `null`) | Update workspace metadata and/or bind/unbind a Linear project in `.solony/workspace.json`. |
| `solony_get_available_models` | `refresh?` (`boolean`), `workspacePath?` | List discovered Antigravity models, `activeModelId`, and canonical `model:<tag>` aliases. |
| `solony_list_issues` | `state?` (`OPEN`/`CLOSED`/`ALL`), `type?` (`bug`/`feature`/`task`), `wave?`, `bundle?`, `priority?` (`P0`–`P4`), `sortBy?` (`default`/`wave`), `forceRefresh?` | List workspace GitHub issues and bundle summaries, optionally filtered/sorted by wave, bundle, or priority. |
| `solony_create_issue` | `title`, `modelTag`, `body?`, `wave?` (`1`, `2`), `bundle?` (`"when-ui"`), `priority?` (`"P0"`–`"P4"`), `labels?` | Create a GitHub issue with validated `model:<tag>` (and optional `P0`–`P4`, `wave:<INTEGER>`, `bundle:<slug>`) labels, auto-creating missing labels and refreshing `.solony/issues.json`. |
| `solony_update_issue` | `issueNumber`, `title?`, `body?`, `modelTag?`, `wave?` (`1`/`null`), `bundle?` (`"when-ui"`/`null`), `priority?` (`"P0"`–`"P4"`/`null`), `addLabels?`, `removeLabels?` | Update a GitHub issue and swap/clear outdated `model:*`, `wave:*`, `bundle:*`, and `P0`–`P4` priority labels atomically. |
| `solony_close_issue` | `issueNumber`, `comment?` | Close a GitHub issue via `gh` and immediately refresh `.solony/issues.json`. |
| `solony_reopen_issue` | `issueNumber`, `comment?` | Reopen a GitHub issue via `gh` and immediately refresh `.solony/issues.json`. |

### Issue Creation, Priority (`P0`–`P4`), Model Labeling, Waves & Bundling Rules

Whenever you file or update a GitHub issue in a Solony workspace, you **MUST** attach and maintain a single `model:<tag>` label indicating the best-fit execution model and a `P0`–`P4` priority label, and use `wave:<INTEGER>` / `bundle:<slug>` labels when sequencing or grouping work:
1. **New Issues (`solony_create_issue`):** Assess task complexity/scope against `solony_get_available_models` (e.g. `hydrogen` for scoped single-surface fixes, `neon` for mid-tier multi-file logic/UI work, `carbon` for complex architecture/concurrency/pipelines) and pass `modelTag`. `solony_create_issue` validates the tag and auto-creates the `model:<tag>` label in GitHub if it does not exist yet.
2. **Priority Labeling (`P0`–`P4`, Default `P2`):** When filing a new issue or bug, **default to `priority: "P2"`** unless good judgment identifies it as higher or lower severity:
   - **`P0` (Critical / Blocker)** or **`P1` (High):** Security vulnerabilities, data loss/corruption, crashes/outages, or regressions breaking core UX.
   - **`P2` (Medium — Default):** Standard bugs, features, and improvements.
   - **`P3` (Low)** or **`P4` (Backlog):** Minor visual polish, nice-to-have tweaks, or deferred backlog items.
   `solony_create_issue` / `solony_update_issue` validate and auto-create `P0`–`P4` labels in GitHub (and swap/clear outdated priority labels atomically on update).
3. **Updated Issues & Model Assessment Requests (`solony_update_issue`):** Whenever you edit, expand, or narrow an existing issue's scope or subtasks, re-evaluate its `model:<tag>` (and `P0`–`P4` priority if severity changed). Likewise, **whenever the user asks which model to use for an existing issue/bug** (e.g., *"what model should I use for #124?"*), **automatically apply** the recommended `model:<tag>` label right away via `solony_update_issue` instead of just suggesting it and asking for permission. `solony_update_issue` automatically removes any old `model:*` label and applies the new one so at most one `model:*` label remains per issue.
4. **Execution Waves (`wave:<INTEGER>`) & `P3`/`P4` Exclusion:** Pass `wave` (`1`, `2`, ...) to `solony_create_issue` / `solony_update_issue` (or `null` to clear) to order independent vs. dependent issues into execution waves. **Ignore `P3` and `P4` issues by default when organizing issues into `wave:<N>` labels** — do not assign `wave:<N>` to `P3`/`P4` issues unless the user explicitly asks to include `P3`/`P4` issues or names specific issue numbers. Query `solony_list_issues` with `wave` or `sortBy: "wave"` when dispatching workers wave-by-wave.
5. **Issue Bundling (`bundle:<slug>`):** When multiple peer issues touch overlapping files or belong in one cohesive worker pass, attach a shared `bundle:<slug>` label (e.g. `bundle: "when-ui"`) via `solony_create_issue` / `solony_update_issue` instead of creating synthetic umbrella issues (reserve GitHub sub-issues for multi-worker Epic decomposition). In the Solony `Issues` tab, open issues sharing `bundle:<slug>` group under one bundle row whose `+` button launches a single worker addressing and closing all bundled issues together.

### Linear + GitHub Two-Way Sync: Roadmaps, Milestones & Duplicate-Free Issue Creation

Roadmaps and milestones are maintained externally in **Linear** when needed. Before creating issues in a workspace that uses Linear, check whether a Linear binding with GitHub sync is configured via `solony_get_workspace_config` (or the `Linear Binding` line in the `SessionStart` workspace context). When `linear.githubSync` is `true`, **never** create a GitHub issue via `solony_create_issue` and then call Linear `save_issue` without an `id` — Linear's two-way sync already auto-creates a Linear issue from the GitHub issue, so a second `save_issue` creates a duplicate Linear issue and a second synced GitHub issue.

Use one of these two duplicate-free workflows instead:

1. **Option A (Linear-first — Recommended when assigning a Linear project and/or milestone):**
   - Resolve the appropriate `model:<tag>` label (validated via `solony_get_available_models`).
   - Create the issue via Linear `save_issue` with `team`, `project` (from `workspace.linear`), `milestone` (if applicable), and `labels` (including `model:<tag>`).
   - Let Linear's two-way GitHub sync auto-create the linked GitHub issue.
   - Call `solony_list_issues(workspacePath, forceRefresh: true)` to refresh `.solony/issues.json` and retrieve the synced GitHub `#N` number.
2. **Option B (GitHub-first):**
   - Create the GitHub issue via `solony_create_issue` (with `modelTag`).
   - Do **not** call Linear `save_issue` without an `id` afterward.
   - Instead, look up the auto-synced Linear issue (e.g., via Linear `list_issues` matching the title or GitHub issue number) and call Linear `save_issue` **with that existing `id`** to attach `project` and `milestone`.

## 3. Common Chat Operations (Manual Fallback)

Use this file-level procedure only when the MCP server is unavailable.

### Elevate Current Session to an Atomic Project
When the user says *"Elevate this session to an atomic project for issue #42"*:
1. Read `<canonical-root>/.solony/sessions/<conversationId>.json`.
2. Set `"tier": "ATOMIC"`, `"status": "IN_PROGRESS"`, and enrich `"title"`, `"issue": "#42"`, and `"issues": ["#42"]`.
3. Write the updated JSON back to disk.
