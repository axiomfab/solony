# Solony (`v0.2.0`)

**Solony** is a local-first, worktree-safe Program, Workspace, and Fluid Project management plugin and sidecar for Antigravity (`agy`).

## Architecture Highlights
- **Artifact Plane vs. Process Plane**: Separates enduring **Workspaces** (`.solony/workspace.json`) from bounded **Projects** (`ATOMIC` and `CLUSTER`).
- **3-Tier Fluid Granularity**:
  - `SCRATCH` (Tier 0): Lightweight, gitignored session files for throwaway Q&A and exploration.
  - `ATOMIC` (Tier 1): Enriched single-session projects addressing bounded issues, features, or milestones.
  - `CLUSTER` (Tier 2): Multi-session initiatives committed per-file in `.solony/projects/<cluster-id>.json`.
- **Worktree-Safe**: Resolves linked Git worktrees back to the canonical repository root via `git rev-parse --git-common-dir`.
- **Contextual Sidecar UI**: Supports Uninitialized View (Mode 0), Workspace View (Mode 1), and Program HQ Portfolio View (Mode 2).
