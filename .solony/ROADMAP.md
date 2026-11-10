# Solony — Workspace Roadmap

> Edit checkboxes directly (`[ ]` Planned, `[/]` In Progress, `[x]` Shipped). Indented `- [ ]` sub-items (`R1.1`, `R1.2`) automatically calculate milestone completion.

- [x] **[R1]** UI improvement - separate roadmap and workers into two separate tabs
  - [x] **[R1.1]** UI Module Refactoring: Propose module split plan for app.js (exceeds 350-line limit)
  - [x] **[R1.2]** Tab Navigation Architecture: Add Roadmap vs Workers tab switching in Sidecar panel
  - [x] **[R1.3]** Views & Styles: Render Roadmap tab and Workers (Active Board + Scratch Tray) tab with tests
- [x] **[R2]** Make roadmap more robust to changes
  - [x] **[R2.1]** Resilient parser for bullets, headings, and case-insensitive marks
  - [x] **[R2.2]** Non-destructive in-place updater protecting custom prose and comments
  - [x] **[R2.3]** Automatic parent-child status synchronization
  - [x] **[R2.4]** Crash-resilient file reading guarding against null bytes
- [x] **[R3]** Crash resilience: harden data structures and processes against corruption from unexpected system crashes
- [x] **[R4]** GitHub Issues integration: link GitHub bugs and feature issues to roadmap milestones
  - [x] **[R4.1]** GitHub Remote & Issue Resolution: extract remote repo info, fetch & categorize GitHub issues (bugs vs features) via gh CLI with resilient fallback
  - [x] **[R4.2]** Issue-Milestone Linking Core Engine: parse issue references (#123, GH-123) and associate issues with roadmap milestones
  - [x] **[R4.3]** Sidecar API Endpoints: add /api/github-issues and /api/link-issue to query and update issue links
  - [x] **[R4.4]** Sidecar UI Presentation: render bug and feature issue pills on roadmap milestones with GitHub links and quick-link controls
- [x] **[R5]** Worker session launch & naming improvements
  - [x] **[R5.1]** Meaningful worker session naming in the AGY sidebar
  - [x] **[R5.2]** Configurable session launch options (model selection, execution mode, branch/worktree strategy)
- [x] **[R6]** Stable UI card positioning: prevent board and tray cards from jumping around on live updates
  - [x] **[R6.1]** Stable Card Ordering Engine: pinned-first, deterministic creation/order sorting preventing live updatedAt jumps
  - [x] **[R6.2]** Card Order Persistence API: store and update explicit card positions across Board & Tray
  - [x] **[R6.3]** UI DOM Reconciliation & In-Place Card Patching: prevent DOM destruction and layout jumps on live 3s poll
  - [x] **[R6.4]** Drag-and-Drop Reorder Stabilization: smooth reordering with Sortable onUpdate and state sync

- [x] **[R7]** Git management [#1] [#2] [#5]
  - [x] **[R7.1]** Consolidated Git status chip for worker cards merging branch, merge/ahead state, and cleanliness [#1]
  - [x] **[R7.2]** Worktree cleanup action and `/api/git-cleanup` endpoint from Git status chip dropdown [#2]
- [x] **[R8]** Optimize worker/agent/session monitoring [#4]
  - [x] **[R8.0]** Monitoring benchmark baseline (scripts/bench-monitoring.mjs)
  - [x] **[R8.1]** Hook de-pollution: one-time project context, ephemeral checkpoint reminder, fs-only PreInvocation fast path
  - [x] **[R8.2]** Sidecar poll pipeline: incremental transcript tailing, stat caches, tiered Git TTLs, non-blocking gh refresh
  - [x] **[R8.3]** UI & write hygiene: pause polling while hidden, collapse launch refresh bursts, skip no-op .pbtxt writes
- [x] **[R9]** UI Polish: transparent Git status segments, clickable GitHub issue links, and milestone alignment [#6] [#7] [#8]
  - [x] **[R9.1]** Remove nested background styling from Git status chip segments [#6]
  - [x] **[R9.2]** Render clickable GitHub issue links on worker cards with repository URL resolution [#7]
  - [x] **[R9.3]** Horizontally align milestone checkboxes and badges with chevron spacer [#8]
- [x] **[R10]** UI-driven branch merge & progressive Git chip workflow [#9]
  - [x] **[R10.1]** Core merge engine (mergeSessionBranch) and /api/git-merge endpoint with conflict rollback [#9]
  - [x] **[R10.2]** Progressive Merge-then-Prune button visibility (hide Prune until merged) [#9]
  - [x] **[R10.3]** Immediate popover dismissal and right-side Git chip loading spinner during merge/prune actions [#9]
- [x] **[R11]** Worker card hover tooltips: full milestone titles and artifact document previews [#10]
- [x] **[R12]** Archive worker session from card close (✕) button with wrap-up options (close issues, ship milestones) [#11]
- [x] **[R13]** Inherit milestone linked issues on worker session launch [#12]
- [x] **[R14]** Collapse Scratch Tray by default on Solony board load [#13]
- [ ] **[R15]** Git lifecycle wrap-up in card close (✕) dialog (commit, merge, prune, push) [#14]
