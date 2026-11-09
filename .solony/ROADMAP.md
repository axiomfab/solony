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
- [ ] **[R4]** GitHub Issues integration: link GitHub bugs and feature issues to roadmap milestones
- [ ] **[R5]** Worker session launch & naming improvements
  - [ ] **[R5.1]** Meaningful worker session naming in the AGY sidebar
  - [ ] **[R5.2]** Configurable session launch options (model selection, execution mode, branch/worktree strategy)
- [ ] **[R6]** Stable UI card positioning: prevent board and tray cards from jumping around on live updates
