# Solony (`v1.0.0`)

**Solony** is a local-first, worktree-safe Program, Workspace, and Fluid Project management plugin and sidecar for Antigravity (`agy`).

![Solony Sidecar Demo](docs/assets/solony-demo.gif)

## Features
- **Native GitHub Issues & Milestones**: Sync open/closed GitHub issues, sub-issues, milestones, and priorities (`P0`–`P3`) directly in the sidecar.
- **Native Linear Issues & Milestones**: Switch any workspace to Linear in **Settings → Integrations** (with a locally stored plugin-wide API key) to work with native team issues, priorities (`P0`–`P3`), and project milestones.
- **Execution Waves (`wave:*`) & Issue Bundles (`bundle:*`)**: Sequence conflict-free parallel work into ordered execution waves (`wave:1`, `wave:2`, …) and group closely related issues into named bundles (`bundle:<slug>`) so they can be launched and completed together by a single worker.
- **Inline AI Model Selection**: Click any issue's model sparkle to assign a model (`model:*`) inline — preselected automatically when launching a worker.
- **Isolated Git Worktrees**: Launch workers for individual issues or entire bundles inside isolated `.solony/worktrees/<slug>` checkouts so parallel sessions never conflict on branches or files.
- **Parallel Workers Board & Live Progress**: Monitor concurrent workers with real-time progress bars, status summaries, waiting-for-user alerts, and live Git branch/dirty/ahead indicators.
- **One-Click Archive & Git Wrap-Up**: Commit worktree changes, merge into the base branch, prune the worktree, push to origin, and close all linked GitHub or Linear issues in one step.
- **Multi-Workspace Overview**: Oversee active workers and idle repositories across all your local GitHub and Linear workspaces from a single sidecar view.
- **Built-in MCP Server & Lifecycle Hooks**: Provides `solony_*` MCP tools for agent-driven issue triage and progress reporting alongside automatic session lifecycle hooks.

## Installing in Antigravity (`agy`)

### Prerequisites
- [Antigravity (`agy`)](https://antigravity.google/)
- Node.js 18+ and Git
- **GitHub Issues**: [GitHub CLI (`gh`)](https://cli.github.com/) authenticated via `gh auth login`
- **Linear** *(optional)*: A Linear personal API key, configured inside Solony under **Settings → Integrations**

### Quick Install (Ask Antigravity)

Paste this prompt into any Antigravity chat:

```text
Install the Solony plugin from https://github.com/axiomfab/solony into my global Antigravity plugins directory (~/.gemini/config/plugins/solony), run npm ci inside it, and give me the link to enable it.
```

Then:
1. Click the **Solony** link Antigravity provides (or open **Customizations → Plugins**) and enable **Solony**.
2. Open the **Solony** sidecar panel from the top-right sidecar bar.
3. Click **Initialize Workspace** in any Git repository (or add repositories to **Multi-Workspace Overview**).

To update later, ask Antigravity: *"Update my installed Solony plugin in `~/.gemini/config/plugins/solony` (`git pull` and `npm ci`)."*

<details>
<summary>Manual CLI install & update</summary>

**macOS / Linux:**
```bash
git clone https://github.com/axiomfab/solony.git ~/.gemini/config/plugins/solony
cd ~/.gemini/config/plugins/solony && npm ci
```

**Windows (PowerShell):**
```powershell
git clone https://github.com/axiomfab/solony.git "$HOME\.gemini\config\plugins\solony"
cd "$HOME\.gemini\config\plugins\solony"; npm ci
```

**Update:**
```bash
git -C ~/.gemini/config/plugins/solony pull
npm --prefix ~/.gemini/config/plugins/solony ci
```

</details>

## Architecture Highlights
- **Artifact Plane vs. Process Plane**: Separates enduring **Workspaces** (`.solony/workspace.json`) from bounded **Atomic Projects** (`ATOMIC`).
- **2-Tier Fluid Granularity**:
  - `SCRATCH` (Tier 0): Lightweight, gitignored session files for throwaway Q&A and exploration.
  - `ATOMIC` (Tier 1): Enriched single-session projects addressing bounded GitHub issues or features (with roadmaps maintained externally in Linear when needed).
- **Worktree-Safe**: Resolves linked Git worktrees back to the canonical repository root via `git rev-parse --git-common-dir`.
- **Contextual Sidecar UI**: Supports Uninitialized View (Mode 0), Workspace View (Mode 1), and Multi-Workspace Overview (Mode 2).

## CI & Release Management
- **CI (`.github/workflows/ci.yml`)**: Runs `npm ci` and `npm test` (`node --test tests/*.mjs`) on `ubuntu-latest` and `windows-latest` for every push to `main` and every pull request.
- **Releases (`.github/workflows/release-please.yml`)**: Uses Conventional Commits (`feat:`, `fix:`, `chore:`, etc.) on `main` to open/update Release PRs, generate `CHANGELOG.md`, publish GitHub Releases, and keep `"version"` in sync across `package.json`, `plugin.json`, and `sidecars/solony-panel/package.json`.
- **Local Sync**: After merging a Release PR on GitHub, run `git pull` on `main` locally to pull the updated version files and `CHANGELOG.md`.
