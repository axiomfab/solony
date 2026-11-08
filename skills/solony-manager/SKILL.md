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

## 2. Common Chat Operations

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
