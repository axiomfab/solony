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
- [ ] **[R3]** Crash resilience: harden data structures and processes against corruption from unexpected system crashes
  - [ ] **[R3.1]** Atomic file write protocol (write to temp file + atomic rename) to eliminate NUL-byte allocation lag on NTFS
  - [ ] **[R3.2]** Self-healing session and project registry on start / hook invocation
  - [ ] **[R3.3]** Git worktree health check and auto-recovery for interrupted checkouts
- [ ] **[R4]** Meaningful worker session naming: ensure workers created from milestones display clear, identifiable titles in the AGY sidebar
  - [ ] **[R4.1]** Front-load milestone ID and title in initial prompt (e.g. `[R1] UI Tabs: ...`) so AGY sidebar truncation captures the topic immediately
  - [ ] **[R4.2]** Write session annotation title (`annotation.pbtxt` / session metadata) on worker launch
  - [ ] **[R4.3]** Align auto-elevation regex and board title display with concise worker names
- [ ] **[R5]** Stable UI card positioning: prevent board and tray cards from jumping around on live updates
  - [ ] **[R5.1]** Decouple card layout from live `updatedAt` timestamps (use stable creation order or explicit manual sort keys)
  - [ ] **[R5.2]** Preserve user drag-and-drop card positions across polling sync ticks
  - [ ] **[R5.3]** In-place DOM updates for card progress and status without replacing card containers
- [ ] **[R6]** Configurable worker launch options from Roadmap (`+` button modal/popover)
  - [ ] **[R6.1]** Model selector (`pro`, `flash`, `flash_lite`, or specific model IDs via `agentapi new-conversation --model=...`)
  - [ ] **[R6.2]** Execution mode selector: Start working immediately (`AUTONOMOUS`), draft plan first (`PLAN_FIRST`), or await instructions in chat (`AWAIT_CHAT`)
  - [ ] **[R6.3]** Git isolation selector: New isolated worktree (`feat/<slug>`), feature branch in-place, or direct on `main`
  - [ ] **[R6.4]** Optional custom context note & remembered workspace defaults (with `Shift + Click` for instant launch)
