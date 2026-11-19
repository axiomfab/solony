---
name: solony-manager
description: Manage Solony Workspaces, Programs, Roadmaps, Cluster Projects, and Atomic Sessions directly from chat. Activate when the user asks to initialize Solony, elevate a session to an atomic project, bundle or unbundle sessions into a cluster project, add roadmap milestones or delivery dates, or inspect project status.
---

# Solony Manager Skill

Solony separates enduring **Workspaces** (`.solony/workspace.json`) from fluid **Projects** (`SCRATCH` -> `ATOMIC` -> `CLUSTER`). Both the **Sidecar UI** and you (the **Chat Agent**) read and write the exact same JSON files inside `<canonical-root>/.solony/`.

## 1. File Locations (`<canonical-root>/.solony/`)

Always resolve the canonical Git root via `git rev-parse --path-format=absolute --git-common-dir` (stripping trailing `/.git`) so linked worktrees share state cleanly.

1. **Workspace & Roadmap (`<canonical-root>/.solony/workspace.json`)**:
   - Stores `workspaceId`, `name`, `enabled`, `description`, and `roadmap[]`.
   - Each roadmap item has: `id` (e.g. `"R1"`), `title`, `status` (`"PLANNED" | "IN_PROGRESS" | "SHIPPED"`), `targetDate` (e.g. `"2026-12-31"`), `timeframe` (e.g. `"Q4 2026"`), and `horizon` (`"NOW" | "NEXT" | "LATER"`).
2. **Cluster Projects (`<canonical-root>/.solony/projects/<cluster-id>.json`)**:
   - Committed per-initiative file bundling $1..N$ sessions toward a roadmap item.
   - Fields: `schemaVersion: "0.2.0"`, `clusterId`, `title`, `roadmapItemId`, `status: "ACTIVE" | "COMPLETED"`, `progress: { percent, source }`, `branchPatterns`, `bundledSessions`, `deliverables`, `decisions`.
3. **Sessions & Atomic Projects (`<canonical-root>/.solony/sessions/<conversationId>.json`)**:
   - Gitignored via `.git/info/exclude` (`.solony/sessions/`).
   - Starts as thin `"tier": "SCRATCH"`.
   - When promoted to `"tier": "ATOMIC"`, enriched with `title`, `issue`, `roadmapItemId`, `clusterId`, `status`, `progress: { percent, source }`, and `decisions`.

## 2. Solony MCP Tools (Preferred for Session, Roadmap & Issue Mutations)

The Solony plugin ships a stdio MCP server (`solony`, registered via `mcp_config.json`). **Always prefer these tools over editing `.solony/` files by hand**: they validate input (fail fast with `CRITICAL:` errors), write atomically, keep `issue` / `issues` / `issuesExplicit` and parent-child roadmap checkboxes consistent, refresh `.solony/issues.json`, and sync the Antigravity sidebar title (`[R20][#50] Title`).

### Session Tools (require `workspacePath` and `conversationId`)

| Tool | Extra arguments | Effect |
|---|---|---|
| `solony_get_session` | – | Read the stored session (tier, title, roadmap, issues, progress, git). |
| `solony_attach_issue` | `issues` (`8`, `"#8"`, `"#8, #9"`, or array) | Merge issues into the session. |
| `solony_detach_issue` | `issues` | Remove attached issues (errors if not attached). |
| `solony_update_session` | `title?`, `roadmapItemId?` (`"R20"`/`null`), `tier?` (`ATOMIC`/`SCRATCH_LOCKED`) | Rename, relink, promote, or demote. |
| `solony_set_progress` | `percent` (0-100 int), `status` (`IN_PROGRESS`/`WAITING_FOR_USER`/`BLOCKED`/`COMPLETED`), `reason` | Record an authoritative board checkpoint. |

### Mandatory Atomic Project Lifecycle Rule

Every **Atomic Project** session MUST report progress to the Solony board via `solony_set_progress` (do not end a session after `git commit` without updating board progress):
1. **On Start:** Call `solony_set_progress` with `status: "IN_PROGRESS"` and an initial `percent` (e.g., `5`–`15`) once you begin investigating or implementing.
2. **At Checkpoints / State Changes:** Call `solony_set_progress` at major milestones, or set `status: "WAITING_FOR_USER"` / `"BLOCKED"` if paused for user input or blocked.
3. **Before Concluding:** Always call `solony_set_progress` with `percent: 100`, `status: "COMPLETED"`, and a 1-sentence `reason` after tests pass and changes are committed.

### Roadmap, Model & GitHub Issue Tools

| Tool | Extra arguments | Effect |
|---|---|---|
| `solony_get_roadmap` | `status?` (`PLANNED`/`IN_PROGRESS`/`SHIPPED`) | Read structured `R#` / `R#.#` items, `recommendedModel`, counts, and linked `#N` issues. |
| `solony_set_roadmap_status` | `id` (`"R25"`/`"R25.1"`), `status`, `cascadeSubTasks?` | Update checkbox status in `.solony/ROADMAP.md` with parent rollup. |
| `solony_add_roadmap_item` | `title`, `id?`, `parentId?`, `status?`, `issues?`, `recommendedModel?`, `targetDate?`, `timeframe?` | Create a new milestone (`R#`) or subtask (`R#.#`) safely (including optional `[model:<tag>]`). |
| `solony_set_roadmap_model` | `id` (`"R40"`/`"R40.1"`), `recommendedModel` (`"carbon"`/`null`) | Set, update, or clear the inline `[model:<tag>]` recommendation on an item. |
| `solony_link_roadmap_issue` | `id`, `issues`, `action?` (`add`/`remove`) | Add or remove `[#N]` issue tags on a milestone or subtask. |
| `solony_get_available_models` | `refresh?` (`boolean`), `workspacePath?` | List discovered Antigravity models, `activeModelId`, and canonical `[model:<tag>]` aliases. |
| `solony_list_issues` | `state?` (`OPEN`/`CLOSED`/`ALL`), `type?` (`bug`/`feature`/`task`), `forceRefresh?` | List workspace GitHub issues from Solony's issue cache/integration. |
| `solony_close_issue` | `issueNumber`, `comment?` | Close a GitHub issue via `gh` and immediately refresh `.solony/issues.json`. |
| `solony_reopen_issue` | `issueNumber`, `comment?` | Reopen a GitHub issue via `gh` and immediately refresh `.solony/issues.json`. |

## 3. Common Chat Operations (Manual Fallback)

Use these file-level procedures only for operations without an MCP tool (e.g. clusters) or when the MCP server is unavailable.

### A. Elevate Current Session to an Atomic Project
When the user says *"Elevate this session to an atomic project for issue #42"*:
1. Read `<canonical-root>/.solony/sessions/<conversationId>.json`.
2. Set `"tier": "ATOMIC"`, `"status": "IN_PROGRESS"`, and enrich `"title"`, `"issue"`, and `"roadmapItemId"` (if applicable).
3. Write the updated JSON back to disk.

### B. Bundle Sessions into a Cluster Project
When the user says *"Bundle this session into the `webgpu-migration` cluster project"*:
1. Create or update `<canonical-root>/.solony/projects/<cluster-id>.json` with `bundledSessions` containing the target `conversationId`(s).
2. Update each member session file in `<canonical-root>/.solony/sessions/<id>.json` to have `"tier": "ATOMIC"` and `"clusterId": "<cluster-id>"`.

### C. Unbundle a Session from a Cluster Project
When the user says *"Unbundle this session from `<cluster-id>`"*:
1. Remove the `conversationId` from `bundledSessions` in `<canonical-root>/.solony/projects/<cluster-id>.json`.
2. Set `"clusterId": null` in `<canonical-root>/.solony/sessions/<conversationId>.json`.
