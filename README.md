# Solony (`v1.0.0`)

**Solony** is a local-first, worktree-safe Program, Workspace, and Fluid Project management plugin and sidecar for Antigravity (`agy`).

![Solony Sidecar Demo](docs/assets/solony-demo.gif)

## Architecture Highlights
- **Artifact Plane vs. Process Plane**: Separates enduring **Workspaces** (`.solony/workspace.json`) from bounded **Atomic Projects** (`ATOMIC`).
- **2-Tier Fluid Granularity**:
  - `SCRATCH` (Tier 0): Lightweight, gitignored session files for throwaway Q&A and exploration.
  - `ATOMIC` (Tier 1): Enriched single-session projects addressing bounded GitHub issues or features (with roadmaps maintained externally in Linear when needed).
- **Worktree-Safe**: Resolves linked Git worktrees back to the canonical repository root via `git rev-parse --git-common-dir`.
- **Contextual Sidecar UI**: Supports Uninitialized View (Mode 0), Workspace View (Mode 1), and Program HQ Portfolio View (Mode 2).

## CI & Release Management
- **CI (`.github/workflows/ci.yml`)**: Runs `npm ci` and `npm test` (`node --test tests/*.mjs`) on `ubuntu-latest` and `windows-latest` for every push to `main` and every pull request.
- **Releases (`.github/workflows/release-please.yml`)**: Uses Conventional Commits (`feat:`, `fix:`, `chore:`, etc.) on `main` to open/update Release PRs, generate `CHANGELOG.md`, publish GitHub Releases, and keep `"version"` in sync across `package.json`, `plugin.json`, and `sidecars/solony-panel/package.json`.
- **Local Sync**: After merging a Release PR on GitHub, run `git pull` on `main` locally to pull the updated version files and `CHANGELOG.md`.
