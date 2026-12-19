(function () {
  const EDIT_SVG = `<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
  const CHAT_SVG = `<svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
  const CHAT_SILENCED_SVG = `<svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><line x1="3" y1="3" x2="21" y2="21"/></svg>`;
  const BELL_SVG = `<svg viewBox="0 0 24 24"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`;
  const CHEVRON_DOWN_SVG = `<svg class="silence-chevron-icon" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>`;
  const PIN_SVG = `<svg class="pin-icon" viewBox="0 0 24 24" title="Pinned"><path d="M9 3h6l-1 7 3 3v2H7v-2l3-3-1-7z"/><path d="M12 15v6"/></svg>`;
  const GIT_BRANCH_SVG = `<svg class="meta-icon git-icon-repo" data-git-icon="canonical" viewBox="0 0 24 24"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>`;
  const GIT_WORKTREE_SVG = `<svg class="meta-icon git-icon-worktree" data-git-icon="worktree" viewBox="0 0 24 24"><path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5"/><circle cx="13" cy="12" r="2"/><path d="M18 19c-2.8 0-5-2.2-5-5v8"/><circle cx="20" cy="19" r="2"/></svg>`;
  const DOC_SVG = `<svg class="meta-icon" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`;
  const PLUS_SVG = `<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
  const MINIMIZE_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;
  const MAXIMIZE_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;
  const ARCHIVE_SPINNER_SVG = `<svg class="archive-progress-spinner-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" opacity="0.25"/><path d="M21 12a9 9 0 0 0-9-9"/></svg>`;
  const SORT_SVG = `<svg class="meta-icon sort-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" title="Sort order"><path d="m21 16-4 4-4-4"/><path d="M17 20V4"/><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/></svg>`;
  const BUNDLE_LAYERS_SVG = `<svg class="issue-bundle-icon bundle-stack-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="bundle-layer bundle-layer-top" d="M8 2.25 2.25 5.25 8 8.25l5.75-3L8 2.25Z"/><path class="bundle-layer bundle-layer-mid" d="M2.25 8 8 11l5.75-3"/><path class="bundle-layer bundle-layer-bot" d="M2.25 10.75 8 13.75l5.75-3"/></svg>`;
  const TAG_SVG = `<svg class="issue-label-tag-icon" viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 8.5V3.5a1 1 0 0 1 1-1h5l5.25 5.25a1.2 1.2 0 0 1 0 1.7l-3.8 3.8a1.2 1.2 0 0 1-1.7 0L2.5 8.5Z"/><circle cx="5.75" cy="5.75" r="0.85" fill="currentColor" stroke="none"/></svg>`;
  const FALLBACK_AI_MODEL_SVG = '<svg class="meta-icon ai-model-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.2 C8.5 5.4 10.6 7.5 14.8 8 C10.6 8.5 8.5 10.6 8 14.8 C7.5 10.6 5.4 8.5 1.2 8 C5.4 7.5 7.5 5.4 8 1.2 Z"/></svg>';

  function getAiModelSvg() {
    const rootObj = typeof window !== 'undefined' ? window : globalThis;
    return (rootObj.SolonyChipPicker && rootObj.SolonyChipPicker.AI_MODEL_SVG) || FALLBACK_AI_MODEL_SVG;
  }
  const LOADER_HTML = `<span class="working-dots" title="Agent is actively working..."><span></span><span></span><span></span><span></span></span>`;
  const BASE_BRANCHES = new Set(['main', 'master', 'dev', 'HEAD']);
  const SCRATCH_EXPANDED_STORAGE_KEY = 'solony.scratchExpanded';
  const HIDE_IDLE_STORAGE_KEY = 'solony.hideIdleWorkspaces';
  const COLLAPSED_WORKSPACES_STORAGE_KEY = 'solony.programCollapsedWorkspaceIds';
  const EXPANDED_IDLE_WORKSPACES_STORAGE_KEY = 'solony.programExpandedIdleWorkspaceIds';
  const MINIMIZED_CARDS_STORAGE_KEY = 'solony.minimizedCardIds';
  const STALE_SESSION_THRESHOLD_MS = 60 * 60 * 1000;
  const MERGE_CONFLICT_RESOLVING_TEXT = 'Merge conflict detected — worker is resolving it now…';
  const MERGE_CONFLICT_RESOLVED_RESUMING_TEXT = 'Merge conflict resolved — resuming wrap-up…';
  const GIT_RESOLVING_LOCK_TOOLTIP = 'Worker is resolving merge conflict with main…';
  const ARCHIVE_ACTIVE_WORKER_TOOLTIP = 'Cannot archive while worker is actively running';

  function hasRawResolvingMergeConflictFlag(sess) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) return false;
    const raw = sess.resolvingMergeConflict;
    return raw === true || (Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw) && raw.active !== false);
  }

  /**
   * Determines whether a worker session is currently locked for active merge-conflict resolution.
   * Returns `false` when `sess.isWorking` is explicitly `false`.
   * @param {object} sess
   * @returns {boolean}
   */
  function isSessionResolvingMergeConflict(sess) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (!hasRawResolvingMergeConflictFlag(sess)) return false;
    return sess.isWorking !== false;
  }

  /**
   * Resolves the initial Scratch Tray expansion state, defaulting to false (collapsed)
   * when no preference is stored in localStorage.
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @returns {boolean}
   */
  function resolveInitialScratchExpanded(storage = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    if (!storage) return false;
    return storage.getItem(SCRATCH_EXPANDED_STORAGE_KEY) === 'true';
  }

  /**
   * Persists the Scratch Tray expansion state into localStorage and returns the boolean value.
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {boolean} expanded
   * @returns {boolean}
   */
  function persistScratchExpanded(storage, expanded) {
    if (typeof expanded !== 'boolean') {
      throw new TypeError('CRITICAL: expanded must be a boolean.');
    }
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (storage) {
      storage.setItem(SCRATCH_EXPANDED_STORAGE_KEY, String(expanded));
    }
    return expanded;
  }

  /**
   * Resolves the initial "Hide idle workspaces" preference in Program HQ mode, defaulting to false.
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @returns {boolean}
   */
  function resolveInitialHideIdleWorkspaces(storage = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    if (!storage) return false;
    return storage.getItem(HIDE_IDLE_STORAGE_KEY) === 'true';
  }

  /**
   * Persists the "Hide idle workspaces" preference into localStorage and returns the boolean value.
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {boolean} hideIdle
   * @returns {boolean}
   */
  function persistHideIdleWorkspaces(storage, hideIdle) {
    if (typeof hideIdle !== 'boolean') {
      throw new TypeError('CRITICAL: hideIdle must be a boolean.');
    }
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (storage) {
      storage.setItem(HIDE_IDLE_STORAGE_KEY, String(hideIdle));
    }
    return hideIdle;
  }

  /**
   * Parses a JSON-encoded string array from localStorage into a Set of non-empty trimmed IDs.
   * @param {{ getItem: (key: string) => string|null }|null} storage
   * @param {string} key
   * @returns {Set<string>}
   */
  function readStoredIdSet(storage, key) {
    if (!storage) return new Set();
    const raw = storage.getItem(key);
    if (typeof raw !== 'string' || !raw.trim()) return new Set();
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      return new Set(
        parsed
          .filter((item) => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim())
      );
    } catch {
      return new Set();
    }
  }

  /**
   * Resolves the initial collapsed/expanded workspace ID sets for Program HQ Portfolio view
   * from localStorage, defaulting to empty sets when no preference is stored.
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @returns {{ collapsedWorkspaceIds: Set<string>, expandedIdleWorkspaceIds: Set<string> }}
   */
  function resolveInitialWorkspaceCollapseState(storage = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    return {
      collapsedWorkspaceIds: readStoredIdSet(storage, COLLAPSED_WORKSPACES_STORAGE_KEY),
      expandedIdleWorkspaceIds: readStoredIdSet(storage, EXPANDED_IDLE_WORKSPACES_STORAGE_KEY)
    };
  }

  /**
   * Persists Program HQ Portfolio collapsed/expanded workspace ID sets into localStorage.
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {{ collapsedWorkspaceIds: Set<string>, expandedIdleWorkspaceIds: Set<string> }} collapseState
   * @returns {{ collapsedWorkspaceIds: Set<string>, expandedIdleWorkspaceIds: Set<string> }}
   */
  function persistWorkspaceCollapseState(storage, collapseState) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (!collapseState || typeof collapseState !== 'object' || Array.isArray(collapseState)) {
      throw new TypeError('CRITICAL: collapseState must be a non-null plain object.');
    }
    if (!(collapseState.collapsedWorkspaceIds instanceof Set)) {
      throw new TypeError('CRITICAL: collapseState.collapsedWorkspaceIds must be a Set.');
    }
    if (!(collapseState.expandedIdleWorkspaceIds instanceof Set)) {
      throw new TypeError('CRITICAL: collapseState.expandedIdleWorkspaceIds must be a Set.');
    }

    const normalizeSet = (set) => Array.from(set)
      .filter((id) => typeof id === 'string' && id.trim().length > 0)
      .map((id) => id.trim());

    if (storage) {
      storage.setItem(COLLAPSED_WORKSPACES_STORAGE_KEY, JSON.stringify(normalizeSet(collapseState.collapsedWorkspaceIds)));
      storage.setItem(EXPANDED_IDLE_WORKSPACES_STORAGE_KEY, JSON.stringify(normalizeSet(collapseState.expandedIdleWorkspaceIds)));
    }
    return {
      collapsedWorkspaceIds: collapseState.collapsedWorkspaceIds,
      expandedIdleWorkspaceIds: collapseState.expandedIdleWorkspaceIds
    };
  }

  /**
   * Resolves the initial set of minimized worker card IDs from localStorage,
   * defaulting to an empty Set when no preference is stored.
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @returns {Set<string>}
   */
  function resolveInitialMinimizedCardIds(storage = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    return readStoredIdSet(storage, MINIMIZED_CARDS_STORAGE_KEY);
  }

  /**
   * Persists minimized worker card IDs into localStorage and returns the Set.
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {Set<string>} minimizedCardIds
   * @returns {Set<string>}
   */
  function persistMinimizedCardIds(storage, minimizedCardIds) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (!(minimizedCardIds instanceof Set)) {
      throw new TypeError('CRITICAL: minimizedCardIds must be a Set.');
    }
    const normalized = Array.from(minimizedCardIds)
      .filter((id) => typeof id === 'string' && id.trim().length > 0)
      .map((id) => id.trim());
    if (storage) {
      storage.setItem(MINIMIZED_CARDS_STORAGE_KEY, JSON.stringify(normalized));
    }
    return minimizedCardIds;
  }

  /**
   * Synchronizes minimized worker card IDs from backend board or portfolio state,
   * preserving any in-flight optimistic toggles listed in `pendingIds`.
   * @param {object} state
   * @param {Set<string>} minimizedCardIds
   * @param {Set<string>|null} [pendingIds=null]
   * @returns {Set<string>}
   */
  function isSetInstance(val) {
    return val instanceof Set || Object.prototype.toString.call(val) === '[object Set]';
  }

  function syncMinimizedCardIdsFromState(state, minimizedCardIds, pendingIds = null) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('CRITICAL: state must be a non-null plain object.');
    }
    if (!isSetInstance(minimizedCardIds)) {
      throw new TypeError('CRITICAL: minimizedCardIds must be a Set.');
    }
    if (pendingIds !== null && pendingIds !== undefined && !isSetInstance(pendingIds)) {
      throw new TypeError('CRITICAL: pendingIds must be null, undefined, or a Set.');
    }
    const sessions = [];
    if (state.mode === 'PROGRAM' && Array.isArray(state.workspaces)) {
      for (const w of state.workspaces) {
        if (!w || !w.board) continue;
        if (Array.isArray(w.board.atomicProjects)) sessions.push(...w.board.atomicProjects);
        if (Array.isArray(w.board.scratchSessions)) sessions.push(...w.board.scratchSessions);
      }
    } else {
      if (Array.isArray(state.atomicProjects)) sessions.push(...state.atomicProjects);
      if (Array.isArray(state.scratchSessions)) sessions.push(...state.scratchSessions);
    }
    const seenIds = new Set();
    for (const s of sessions) {
      if (!s || typeof s.conversationId !== 'string' || !s.conversationId.trim()) continue;
      const id = s.conversationId.trim();
      seenIds.add(id);
      if (pendingIds && pendingIds.has(id)) continue;
      if (s.isMinimized === true) minimizedCardIds.add(id);
      else if (s.isMinimized === false) minimizedCardIds.delete(id);
    }
    for (const existingId of Array.from(minimizedCardIds)) {
      if (!seenIds.has(existingId) && !(pendingIds && pendingIds.has(existingId))) {
        minimizedCardIds.delete(existingId);
      }
    }
    return minimizedCardIds;
  }

  const ACTIVE_TAB_STORAGE_KEY = 'solony.activeTab';
  const VALID_ACTIVE_TABS = new Set(['issues', 'workers']);
  const DEFAULT_ACTIVE_TAB = 'issues';

  /**
   * Resolves the initial workspace tab ('issues' | 'workers') from storage, defaulting to 'issues'.
   * Supports per-workspace scoping when workspaceId is provided.
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @param {string|null} [workspaceId=null]
   * @returns {string}
   */
  function resolveInitialActiveTab(storage = null, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    if (!storage) return DEFAULT_ACTIVE_TAB;
    const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    if (trimmedWsId) {
      const scopedVal = storage.getItem(`${ACTIVE_TAB_STORAGE_KEY}:${trimmedWsId}`);
      if (scopedVal && VALID_ACTIVE_TABS.has(scopedVal)) return scopedVal;
    }
    const val = storage.getItem(ACTIVE_TAB_STORAGE_KEY);
    if (val && VALID_ACTIVE_TABS.has(val)) return val;
    return DEFAULT_ACTIVE_TAB;
  }

  /**
   * Persists the active workspace tab ('issues' | 'workers') into storage and returns the saved tab.
   * Supports per-workspace scoping when workspaceId is provided.
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {string} activeTab
   * @param {string|null} [workspaceId=null]
   * @returns {string}
   */
  function persistActiveTab(storage, activeTab, workspaceId = null) {
    if (typeof activeTab !== 'string' || !VALID_ACTIVE_TABS.has(activeTab)) {
      throw new TypeError(`CRITICAL: activeTab must be one of: ${Array.from(VALID_ACTIVE_TABS).join(', ')}.`);
    }
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    if (storage) {
      const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
      if (trimmedWsId) {
        storage.setItem(`${ACTIVE_TAB_STORAGE_KEY}:${trimmedWsId}`, activeTab);
      }
      storage.setItem(ACTIVE_TAB_STORAGE_KEY, activeTab);
    }
    return activeTab;
  }

  /**
   * Hydrates disk-backed backend `uiPrefs` into optional `storage` (for in-session caching)
   * and returns the resolved effective preferences for `workspaceId`.
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {object} uiPrefs
   * @param {string|null} [workspaceId=null]
   * @returns {object}
   */
  function hydrateUiPrefsIntoStorage(storage, uiPrefs, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (!uiPrefs || typeof uiPrefs !== 'object' || Array.isArray(uiPrefs)) {
      throw new TypeError('CRITICAL: uiPrefs must be a non-null plain object.');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }

    const g = (uiPrefs.global && typeof uiPrefs.global === 'object' && !Array.isArray(uiPrefs.global))
      ? uiPrefs.global
      : {};
    const workspaces = (uiPrefs.workspaces && typeof uiPrefs.workspaces === 'object' && !Array.isArray(uiPrefs.workspaces))
      ? uiPrefs.workspaces
      : {};

    const toIdSet = (arr, lowercase = false) => new Set(
      (Array.isArray(arr) ? arr : [])
        .filter((x) => typeof x === 'string' && x.trim().length > 0)
        .map((x) => (lowercase ? x.trim().toLowerCase() : x.trim()))
    );

    const scratchExpanded = typeof g.scratchExpanded === 'boolean' ? g.scratchExpanded : false;
    const hideIdleWorkspaces = typeof g.hideIdleWorkspaces === 'boolean' ? g.hideIdleWorkspaces : false;
    const collapsedWorkspaceIds = toIdSet(g.collapsedWorkspaceIds);
    const expandedIdleWorkspaceIds = toIdSet(g.expandedIdleWorkspaceIds);
    const minimizedCardIds = toIdSet(g.minimizedCardIds);

    const applyScope = (scopeObj, wsId) => {
      if (!scopeObj || typeof scopeObj !== 'object' || Array.isArray(scopeObj)) return;
      if (typeof scopeObj.activeTab === 'string' && VALID_ACTIVE_TABS.has(scopeObj.activeTab)) {
        persistActiveTab(storage, scopeObj.activeTab, wsId);
      }
      if (typeof scopeObj.workersSortMode === 'string' && VALID_SORT_MODES.has(scopeObj.workersSortMode)) {
        persistWorkersSortMode(storage, scopeObj.workersSortMode, wsId);
      }
      if (typeof scopeObj.issuesSortMode === 'string' && VALID_ISSUES_SORT_MODES.has(scopeObj.issuesSortMode)) {
        persistIssuesSortMode(storage, scopeObj.issuesSortMode, wsId);
      }
      if (scopeObj.issuesGroupOrder && typeof scopeObj.issuesGroupOrder === 'object' && !Array.isArray(scopeObj.issuesGroupOrder)) {
        const gb = typeof scopeObj.issuesGroupOrder.groupBy === 'string' && VALID_ISSUES_GROUP_BY.has(scopeObj.issuesGroupOrder.groupBy.trim().toLowerCase())
          ? scopeObj.issuesGroupOrder.groupBy.trim().toLowerCase()
          : DEFAULT_ISSUES_GROUP_BY;
        const ob = typeof scopeObj.issuesGroupOrder.orderBy === 'string' && VALID_ISSUES_ORDER_BY.has(scopeObj.issuesGroupOrder.orderBy.trim().toLowerCase())
          ? scopeObj.issuesGroupOrder.orderBy.trim().toLowerCase()
          : DEFAULT_ISSUES_ORDER_BY;
        persistIssuesGroupOrder(storage, { groupBy: gb, orderBy: ob }, wsId);
      }
      if (scopeObj.issuesSectionState && typeof scopeObj.issuesSectionState === 'object' && !Array.isArray(scopeObj.issuesSectionState)) {
        persistIssuesSectionState(storage, {
          openExpanded: typeof scopeObj.issuesSectionState.openExpanded === 'boolean' ? scopeObj.issuesSectionState.openExpanded : true,
          completedExpanded: typeof scopeObj.issuesSectionState.completedExpanded === 'boolean' ? scopeObj.issuesSectionState.completedExpanded : false
        }, wsId);
      }
      if (scopeObj.issuesViewState && typeof scopeObj.issuesViewState === 'object' && !Array.isArray(scopeObj.issuesViewState)) {
        persistIssuesViewState(storage, {
          viewId: typeof scopeObj.issuesViewState.viewId === 'string' && scopeObj.issuesViewState.viewId.trim() ? scopeObj.issuesViewState.viewId.trim() : 'all',
          query: typeof scopeObj.issuesViewState.query === 'string' ? scopeObj.issuesViewState.query : ''
        }, wsId);
      }
      if (Array.isArray(scopeObj.collapsedIssueBundles)) {
        persistCollapsedIssueBundles(storage, toIdSet(scopeObj.collapsedIssueBundles, true), wsId);
      }
    };

    if (storage) {
      persistScratchExpanded(storage, scratchExpanded);
      persistHideIdleWorkspaces(storage, hideIdleWorkspaces);
      persistWorkspaceCollapseState(storage, { collapsedWorkspaceIds, expandedIdleWorkspaceIds });
      persistMinimizedCardIds(storage, minimizedCardIds);
      applyScope(g, null);
      for (const [wsId, wsPrefs] of Object.entries(workspaces)) {
        if (typeof wsId === 'string' && wsId.trim()) {
          applyScope(wsPrefs, wsId.trim());
        }
      }
    }

    const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    const wsOverride = trimmedWsId && workspaces[trimmedWsId] && typeof workspaces[trimmedWsId] === 'object'
      ? workspaces[trimmedWsId]
      : {};
    const pick = (key, fallback) => (wsOverride[key] !== undefined ? wsOverride[key] : (g[key] !== undefined ? g[key] : fallback));

    const effGroup = pick('issuesGroupOrder', { groupBy: DEFAULT_ISSUES_GROUP_BY, orderBy: DEFAULT_ISSUES_ORDER_BY });
    const effSec = pick('issuesSectionState', { openExpanded: true, completedExpanded: false });
    const effView = pick('issuesViewState', { viewId: 'all', query: '' });

    return {
      scratchExpanded,
      hideIdleWorkspaces,
      collapsedWorkspaceIds,
      expandedIdleWorkspaceIds,
      minimizedCardIds,
      activeTab: VALID_ACTIVE_TABS.has(pick('activeTab', DEFAULT_ACTIVE_TAB)) ? pick('activeTab', DEFAULT_ACTIVE_TAB) : DEFAULT_ACTIVE_TAB,
      workersSortMode: VALID_SORT_MODES.has(pick('workersSortMode', DEFAULT_SORT_MODE)) ? pick('workersSortMode', DEFAULT_SORT_MODE) : DEFAULT_SORT_MODE,
      issuesSortMode: VALID_ISSUES_SORT_MODES.has(pick('issuesSortMode', DEFAULT_ISSUES_SORT_MODE)) ? pick('issuesSortMode', DEFAULT_ISSUES_SORT_MODE) : DEFAULT_ISSUES_SORT_MODE,
      issuesGroupOrder: {
        groupBy: VALID_ISSUES_GROUP_BY.has(effGroup?.groupBy) ? effGroup.groupBy : DEFAULT_ISSUES_GROUP_BY,
        orderBy: VALID_ISSUES_ORDER_BY.has(effGroup?.orderBy) ? effGroup.orderBy : DEFAULT_ISSUES_ORDER_BY
      },
      issuesSectionState: {
        openExpanded: typeof effSec?.openExpanded === 'boolean' ? effSec.openExpanded : true,
        completedExpanded: typeof effSec?.completedExpanded === 'boolean' ? effSec.completedExpanded : false
      },
      issuesViewState: {
        viewId: typeof effView?.viewId === 'string' && effView.viewId.trim() ? effView.viewId.trim() : 'all',
        query: typeof effView?.query === 'string' ? effView.query.trim() : ''
      },
      collapsedIssueBundles: toIdSet(pick('collapsedIssueBundles', []), true)
    };
  }

  const WORKERS_SORT_STORAGE_KEY = 'solony.workersSortMode';
  const VALID_SORT_MODES = new Set(['manual', 'recent', 'triage', 'progress-desc', 'progress-asc']);
  const DEFAULT_SORT_MODE = 'manual';

  /**
   * Resolves the initial Workers Board sorting mode preference from localStorage,
   * defaulting to 'manual'. Supports per-workspace scoping when workspaceId is provided.
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @param {string|null} [workspaceId=null]
   * @returns {string}
   */
  function resolveInitialWorkersSortMode(storage = null, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    if (!storage) return DEFAULT_SORT_MODE;

    const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    if (trimmedWsId) {
      const scopedVal = storage.getItem(`${WORKERS_SORT_STORAGE_KEY}:${trimmedWsId}`);
      if (scopedVal && VALID_SORT_MODES.has(scopedVal)) return scopedVal;
    }

    const val = storage.getItem(WORKERS_SORT_STORAGE_KEY);
    if (val && VALID_SORT_MODES.has(val)) return val;
    return DEFAULT_SORT_MODE;
  }

  /**
   * Persists the Workers Board sorting mode preference into localStorage and returns the saved mode.
   * Supports per-workspace scoping when workspaceId is provided.
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {string} sortMode
   * @param {string|null} [workspaceId=null]
   * @returns {string}
   */
  function persistWorkersSortMode(storage, sortMode, workspaceId = null) {
    if (typeof sortMode !== 'string' || !VALID_SORT_MODES.has(sortMode)) {
      throw new TypeError(`CRITICAL: sortMode must be one of: ${Array.from(VALID_SORT_MODES).join(', ')}.`);
    }
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    if (storage) {
      const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
      if (trimmedWsId) {
        storage.setItem(`${WORKERS_SORT_STORAGE_KEY}:${trimmedWsId}`, sortMode);
      }
      storage.setItem(WORKERS_SORT_STORAGE_KEY, sortMode);
    }
    return sortMode;
  }

  function formatSortLabel(sortMode) {
    switch (sortMode) {
      case 'recent': return 'Recently Active';
      case 'triage': return 'Health & Triage';
      case 'progress-desc': return 'Progress (High → Low)';
      case 'progress-asc': return 'Progress (Low → High)';
      case 'manual':
      default:
        return 'Manual / Custom';
    }
  }

  /**
   * Renders the Workers Board sort dropdown control.
   * @param {string} [currentSortMode='manual']
   * @returns {string}
   */
  function renderWorkersSortSelect(currentSortMode = DEFAULT_SORT_MODE) {
    const selectedMode = (typeof currentSortMode === 'string' && VALID_SORT_MODES.has(currentSortMode))
      ? currentSortMode
      : DEFAULT_SORT_MODE;

    const opt = (val, label) =>
      `<option value="${val}"${selectedMode === val ? ' selected' : ''}>${escapeHtml(label)}</option>`;

    return `
      <div class="sort-control-group">
        ${SORT_SVG}
        <select id="select-workers-sort" class="sort-select" aria-label="Sort cards">
          ${opt('manual', 'Manual / Custom')}
          ${opt('recent', 'Recently Active')}
          ${opt('triage', 'Health & Triage')}
          ${opt('progress-desc', 'Progress (High → Low)')}
          ${opt('progress-asc', 'Progress (Low → High)')}
        </select>
      </div>
    `.trim();
  }

  const ISSUES_SORT_STORAGE_KEY = 'solony.issuesSortMode';
  const VALID_ISSUES_SORT_MODES = new Set(['default', 'wave']);
  const DEFAULT_ISSUES_SORT_MODE = 'default';
  const ISSUES_GROUP_ORDER_STORAGE_KEY = 'solony.issuesGroupOrder';
  const VALID_ISSUES_GROUP_BY = new Set(['wave', 'milestone', 'priority', 'created', 'none']);
  const VALID_ISSUES_ORDER_BY = new Set(['priority', 'newest', 'oldest', 'number']);
  const DEFAULT_ISSUES_GROUP_BY = 'wave';
  const DEFAULT_ISSUES_ORDER_BY = 'number';
  const ISSUES_SECTIONS_STORAGE_KEY = 'solony.issuesSectionsState';

  /**
   * Resolves the initial Issues view sorting mode preference from localStorage,
   * defaulting to `'default'`. Supports per-workspace scoping when `workspaceId` is provided.
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @param {string|null} [workspaceId=null]
   * @returns {string}
   */
  function resolveInitialIssuesSortMode(storage = null, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    if (!storage) return DEFAULT_ISSUES_SORT_MODE;

    const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    if (trimmedWsId) {
      const scopedVal = storage.getItem(`${ISSUES_SORT_STORAGE_KEY}:${trimmedWsId}`);
      if (scopedVal && VALID_ISSUES_SORT_MODES.has(scopedVal)) return scopedVal;
    }

    const val = storage.getItem(ISSUES_SORT_STORAGE_KEY);
    if (val && VALID_ISSUES_SORT_MODES.has(val)) return val;
    return DEFAULT_ISSUES_SORT_MODE;
  }

  /**
   * Persists the Issues view sorting mode preference into localStorage and returns the saved mode.
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {string} sortMode
   * @param {string|null} [workspaceId=null]
   * @returns {string}
   */
  function persistIssuesSortMode(storage, sortMode, workspaceId = null) {
    if (typeof sortMode !== 'string' || !VALID_ISSUES_SORT_MODES.has(sortMode)) {
      throw new TypeError(`CRITICAL: sortMode must be one of: ${Array.from(VALID_ISSUES_SORT_MODES).join(', ')}.`);
    }
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    if (storage) {
      const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
      if (trimmedWsId) {
        storage.setItem(`${ISSUES_SORT_STORAGE_KEY}:${trimmedWsId}`, sortMode);
      }
      storage.setItem(ISSUES_SORT_STORAGE_KEY, sortMode);
    }
    return sortMode;
  }

  /**
   * Resolves the initial Issues collapsible section states (`openExpanded: true`, `completedExpanded: false`)
   * from localStorage.
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @param {string|null} [workspaceId=null]
   * @returns {{ openExpanded: boolean, completedExpanded: boolean }}
   */
  function resolveInitialIssuesSectionState(storage = null, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    const defaults = { openExpanded: true, completedExpanded: false };
    if (!storage) return defaults;

    const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    const raw = (trimmedWsId ? storage.getItem(`${ISSUES_SECTIONS_STORAGE_KEY}:${trimmedWsId}`) : null)
      || storage.getItem(ISSUES_SECTIONS_STORAGE_KEY);
    if (typeof raw !== 'string' || !raw.trim()) return defaults;

    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults;
      return {
        openExpanded: typeof parsed.openExpanded === 'boolean' ? parsed.openExpanded : true,
        completedExpanded: typeof parsed.completedExpanded === 'boolean' ? parsed.completedExpanded : false
      };
    } catch {
      return defaults;
    }
  }

  /**
   * Persists the Issues collapsible section states into localStorage and returns the saved state.
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {{ openExpanded: boolean, completedExpanded: boolean }} sectionState
   * @param {string|null} [workspaceId=null]
   * @returns {{ openExpanded: boolean, completedExpanded: boolean }}
   */
  function persistIssuesSectionState(storage, sectionState, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (!sectionState || typeof sectionState !== 'object' || Array.isArray(sectionState)) {
      throw new TypeError('CRITICAL: sectionState must be a non-null plain object.');
    }
    if (typeof sectionState.openExpanded !== 'boolean') {
      throw new TypeError('CRITICAL: sectionState.openExpanded must be a boolean.');
    }
    if (typeof sectionState.completedExpanded !== 'boolean') {
      throw new TypeError('CRITICAL: sectionState.completedExpanded must be a boolean.');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }

    const normalized = {
      openExpanded: sectionState.openExpanded,
      completedExpanded: sectionState.completedExpanded
    };
    if (storage) {
      const serialized = JSON.stringify(normalized);
      const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
      if (trimmedWsId) {
        storage.setItem(`${ISSUES_SECTIONS_STORAGE_KEY}:${trimmedWsId}`, serialized);
      }
      storage.setItem(ISSUES_SECTIONS_STORAGE_KEY, serialized);
    }
    return normalized;
  }

  const COLLAPSED_ISSUE_BUNDLES_STORAGE_KEY = 'solony.collapsedIssueBundles';

  /**
   * Resolves the initial set of collapsed issue bundle slugs from localStorage (per workspace).
   * Bundles are expanded by default when no persisted collapsed slugs exist.
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @param {string|null} [workspaceId=null]
   * @returns {Set<string>}
   */
  function resolveInitialCollapsedIssueBundles(storage = null, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    if (!storage) return new Set();

    const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    const storageKey = trimmedWsId
      ? `${COLLAPSED_ISSUE_BUNDLES_STORAGE_KEY}:${trimmedWsId}`
      : COLLAPSED_ISSUE_BUNDLES_STORAGE_KEY;
    const raw = storage.getItem(storageKey);
    if (typeof raw !== 'string' || !raw.trim()) return new Set();

    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      const slugs = parsed
        .filter((s) => typeof s === 'string')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      return new Set(slugs);
    } catch {
      return new Set();
    }
  }

  /**
   * Persists the collapsed issue bundle slugs into localStorage (per workspace) and returns the normalized Set.
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {Set<string>|Array<string>} collapsedBundles
   * @param {string|null} [workspaceId=null]
   * @returns {Set<string>}
   */
  function persistCollapsedIssueBundles(storage, collapsedBundles, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (!(collapsedBundles instanceof Set) && !Array.isArray(collapsedBundles)) {
      throw new TypeError('CRITICAL: collapsedBundles must be a Set or Array of bundle slugs.');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }

    const normalized = new Set();
    for (const entry of collapsedBundles) {
      if (typeof entry !== 'string') {
        throw new TypeError('CRITICAL: every collapsed bundle slug must be a string.');
      }
      const slug = entry.trim().toLowerCase();
      if (slug) normalized.add(slug);
    }
    if (storage) {
      const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
      const storageKey = trimmedWsId
        ? `${COLLAPSED_ISSUE_BUNDLES_STORAGE_KEY}:${trimmedWsId}`
        : COLLAPSED_ISSUE_BUNDLES_STORAGE_KEY;
      storage.setItem(storageKey, JSON.stringify(Array.from(normalized).sort()));
    }
    return normalized;
  }

  /**
   * Renders the Issues tab sort dropdown control (`Default Order` vs `Execution Wave`).
   * @param {string} [currentSortMode='default']
   * @returns {string}
   */
  function renderIssuesSortSelect(currentSortMode = DEFAULT_ISSUES_SORT_MODE) {
    if (currentSortMode !== undefined && currentSortMode !== null && typeof currentSortMode !== 'string') {
      throw new TypeError('CRITICAL: currentSortMode must be a string, null, or undefined.');
    }
    const selectedMode = (typeof currentSortMode === 'string' && VALID_ISSUES_SORT_MODES.has(currentSortMode))
      ? currentSortMode
      : DEFAULT_ISSUES_SORT_MODE;

    const opt = (val, label) =>
      `<option value="${val}"${selectedMode === val ? ' selected' : ''}>${escapeHtml(label)}</option>`;

    return `
      <div class="sort-control-group">
        ${SORT_SVG}
        <select id="select-issues-sort" class="sort-select" aria-label="Sort issues">
          ${opt('default', 'Default Order')}
          ${opt('wave', 'Execution Wave')}
        </select>
      </div>
    `.trim();
  }

  /**
   * Resolves per-workspace Issues tab `groupBy` and `orderBy` selections from localStorage (#150),
   * defaulting to `{ groupBy: 'wave', orderBy: 'number' }`.
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @param {string|null} [workspaceId=null]
   * @returns {{ groupBy: string, orderBy: string }}
   */
  function resolveInitialIssuesGroupOrder(storage = null, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    const defaults = { groupBy: DEFAULT_ISSUES_GROUP_BY, orderBy: DEFAULT_ISSUES_ORDER_BY };
    if (!storage) return defaults;

    const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    const raw = (trimmedWsId ? storage.getItem(`${ISSUES_GROUP_ORDER_STORAGE_KEY}:${trimmedWsId}`) : null)
      || storage.getItem(ISSUES_GROUP_ORDER_STORAGE_KEY);
    if (typeof raw !== 'string' || !raw.trim()) return defaults;

    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults;
      const groupBy = typeof parsed.groupBy === 'string' && VALID_ISSUES_GROUP_BY.has(parsed.groupBy.trim().toLowerCase())
        ? parsed.groupBy.trim().toLowerCase()
        : DEFAULT_ISSUES_GROUP_BY;
      const orderBy = typeof parsed.orderBy === 'string' && VALID_ISSUES_ORDER_BY.has(parsed.orderBy.trim().toLowerCase())
        ? parsed.orderBy.trim().toLowerCase()
        : DEFAULT_ISSUES_ORDER_BY;
      return { groupBy, orderBy };
    } catch {
      return defaults;
    }
  }

  /**
   * Persists per-workspace Issues tab `groupBy` and `orderBy` selections to localStorage (#150).
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {{ groupBy: string, orderBy: string }} groupOrderState
   * @param {string|null} [workspaceId=null]
   * @returns {{ groupBy: string, orderBy: string }}
   */
  function persistIssuesGroupOrder(storage, groupOrderState, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (!groupOrderState || typeof groupOrderState !== 'object' || Array.isArray(groupOrderState)) {
      throw new TypeError('CRITICAL: groupOrderState must be a non-null plain object.');
    }
    if (typeof groupOrderState.groupBy !== 'string' || !VALID_ISSUES_GROUP_BY.has(groupOrderState.groupBy.trim().toLowerCase())) {
      throw new TypeError(`CRITICAL: groupOrderState.groupBy must be one of: ${Array.from(VALID_ISSUES_GROUP_BY).join(', ')}.`);
    }
    if (typeof groupOrderState.orderBy !== 'string' || !VALID_ISSUES_ORDER_BY.has(groupOrderState.orderBy.trim().toLowerCase())) {
      throw new TypeError(`CRITICAL: groupOrderState.orderBy must be one of: ${Array.from(VALID_ISSUES_ORDER_BY).join(', ')}.`);
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }

    const normalized = {
      groupBy: groupOrderState.groupBy.trim().toLowerCase(),
      orderBy: groupOrderState.orderBy.trim().toLowerCase()
    };
    if (storage) {
      const serialized = JSON.stringify(normalized);
      const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
      if (trimmedWsId) {
        storage.setItem(`${ISSUES_GROUP_ORDER_STORAGE_KEY}:${trimmedWsId}`, serialized);
      }
      storage.setItem(ISSUES_GROUP_ORDER_STORAGE_KEY, serialized);
    }
    return normalized;
  }

  function isNonDefaultIssuesGroupOrder(groupBy = DEFAULT_ISSUES_GROUP_BY, orderBy = DEFAULT_ISSUES_ORDER_BY) {
    return groupBy !== DEFAULT_ISSUES_GROUP_BY || orderBy !== DEFAULT_ISSUES_ORDER_BY;
  }

  /**
   * Renders the compact `[⇅]` icon toggle button for the Issues Group By / Order By drawer (#150).
   * Displays a subtle Solony Teal indicator dot when a non-default grouping or ordering is active
   * while the drawer is collapsed.
   *
   * @param {{ isExpanded?: boolean, groupBy?: string, orderBy?: string }} [opts={}]
   * @returns {string}
   */
  function renderIssuesSortToggleButton(opts = {}) {
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    const isExpanded = Boolean(opts.isExpanded);
    const groupBy = (typeof opts.groupBy === 'string' && VALID_ISSUES_GROUP_BY.has(opts.groupBy.trim().toLowerCase()))
      ? opts.groupBy.trim().toLowerCase()
      : DEFAULT_ISSUES_GROUP_BY;
    const orderBy = (typeof opts.orderBy === 'string' && VALID_ISSUES_ORDER_BY.has(opts.orderBy.trim().toLowerCase()))
      ? opts.orderBy.trim().toLowerCase()
      : DEFAULT_ISSUES_ORDER_BY;
    const hasActiveCustom = !isExpanded && isNonDefaultIssuesGroupOrder(groupBy, orderBy);
    return `<button type="button" class="btn btn-ghost issues-filter-toggle-btn issues-sort-toggle-btn${isExpanded ? ' is-expanded' : ''}${hasActiveCustom ? ' has-active-filter' : ''}" id="btn-toggle-issues-sort" aria-expanded="${isExpanded ? 'true' : 'false'}" aria-controls="issues-sort-drawer" aria-label="Group and order issues" title="Group &amp; Order issues">${SORT_SVG}${hasActiveCustom ? '<span class="issues-filter-active-dot issues-sort-active-dot" aria-hidden="true"></span>' : ''}</button>`;
  }

  const ISSUE_GROUP_BY_OPTIONS = Object.freeze([
    Object.freeze({ value: 'wave', label: 'Wave' }),
    Object.freeze({ value: 'milestone', label: 'Milestone' }),
    Object.freeze({ value: 'priority', label: 'Priority' }),
    Object.freeze({ value: 'created', label: 'Created' }),
    Object.freeze({ value: 'none', label: 'None' })
  ]);

  const ISSUE_ORDER_BY_OPTIONS = Object.freeze([
    Object.freeze({ value: 'priority', label: 'Priority' }),
    Object.freeze({ value: 'newest', label: 'Newest' }),
    Object.freeze({ value: 'oldest', label: 'Oldest' }),
    Object.freeze({ value: 'number', label: 'Issue #' })
  ]);

  /**
   * Renders the 2-part inline Group By / Order By drawer for the Issues tab (#150).
   *
   * @param {{ isExpanded?: boolean, groupBy?: string, orderBy?: string }} [opts={}]
   * @returns {string}
   */
  function renderIssuesSortDrawer(opts = {}) {
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    const isExpanded = Boolean(opts.isExpanded);
    const groupBy = opts.groupBy !== undefined && opts.groupBy !== null
      ? String(opts.groupBy).trim().toLowerCase()
      : DEFAULT_ISSUES_GROUP_BY;
    if (!VALID_ISSUES_GROUP_BY.has(groupBy)) {
      throw new TypeError(`CRITICAL: opts.groupBy must be one of: ${Array.from(VALID_ISSUES_GROUP_BY).join(', ')}.`);
    }
    const orderBy = opts.orderBy !== undefined && opts.orderBy !== null
      ? String(opts.orderBy).trim().toLowerCase()
      : DEFAULT_ISSUES_ORDER_BY;
    if (!VALID_ISSUES_ORDER_BY.has(orderBy)) {
      throw new TypeError(`CRITICAL: opts.orderBy must be one of: ${Array.from(VALID_ISSUES_ORDER_BY).join(', ')}.`);
    }

    const isModified = isNonDefaultIssuesGroupOrder(groupBy, orderBy);
    const showMilestoneOption = Boolean(opts.showMilestoneOption) || groupBy === 'milestone';
    const visibleGroupOptions = ISSUE_GROUP_BY_OPTIONS.filter((opt) => opt.value !== 'milestone' || showMilestoneOption);
    const groupPills = visibleGroupOptions.map((opt) => {
      const isActive = opt.value === groupBy;
      return `<button type="button" class="issues-sort-pill${isActive ? ' is-active' : ''}" data-issues-group-by="${opt.value}" aria-pressed="${isActive ? 'true' : 'false'}">${escapeHtml(opt.label)}</button>`;
    }).join('');
    const orderPills = ISSUE_ORDER_BY_OPTIONS.map((opt) => {
      const isActive = opt.value === orderBy;
      return `<button type="button" class="issues-sort-pill${isActive ? ' is-active' : ''}" data-issues-order-by="${opt.value}" aria-pressed="${isActive ? 'true' : 'false'}">${escapeHtml(opt.label)}</button>`;
    }).join('');

    return `
      <div id="issues-sort-drawer" class="issues-sort-drawer${isExpanded ? '' : ' is-collapsed'}" data-issues-sort-drawer="true"${isExpanded ? '' : ' hidden aria-hidden="true"'}>
        <div class="issues-sort-drawer-row">
          <span class="issues-sort-drawer-label">GROUP BY</span>
          <div class="issues-sort-pills" role="group" aria-label="Group issues by">${groupPills}</div>
          <button type="button" class="issues-sort-reset-btn${isModified ? '' : ' is-default'}" id="btn-reset-issues-sort" ${isModified ? '' : 'disabled'} title="Reset to Wave + Issue #">Reset</button>
        </div>
        <div class="issues-sort-drawer-row">
          <span class="issues-sort-drawer-label">ORDER BY</span>
          <div class="issues-sort-pills" role="group" aria-label="Order issues by">${orderPills}</div>
        </div>
      </div>
    `.trim();
  }

  const SEARCH_SVG = `<svg class="issues-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/></svg>`;
  const ISSUES_VIEW_STORAGE_KEY = 'solony.issuesViewState';
  const BUILTIN_ISSUE_VIEWS = Object.freeze([
    Object.freeze({ id: 'all', name: 'All Issues', query: '', builtIn: true }),
    Object.freeze({ id: 'active-waved', name: 'Active / Waved', query: 'is:open wave:*', builtIn: true }),
    Object.freeze({ id: 'high-priority', name: 'High Priority (<=P2)', query: 'is:open priority:<=P2', builtIn: true }),
    Object.freeze({ id: 'assigned-to-me', name: 'Assigned to me', query: 'is:open assignee:@me', builtIn: true }),
    Object.freeze({ id: 'all-open', name: 'All Open', query: 'is:open', builtIn: true })
  ]);
  const BUILTIN_ISSUE_VIEW_IDS_SET = new Set(BUILTIN_ISSUE_VIEWS.map((v) => v.id));

  /**
   * Combines built-in Saved Views with custom workspace `issueViews` (`[{ id, name, query }]`) (#140).
   * @param {Array<object>|null|undefined} [customViews=[]]
   * @returns {Array<{ id: string, name: string, query: string, builtIn: boolean }>}
   */
  function resolveWorkspaceIssueViews(customViews = []) {
    if (customViews !== null && customViews !== undefined && !Array.isArray(customViews)) {
      throw new TypeError('CRITICAL: customViews must be an Array, null, or undefined.');
    }
    const merged = BUILTIN_ISSUE_VIEWS.map((v) => ({ ...v }));
    const seenIds = new Set(BUILTIN_ISSUE_VIEW_IDS_SET);
    if (Array.isArray(customViews)) {
      for (const raw of customViews) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        const query = typeof raw.query === 'string' ? raw.query.trim() : '';
        if (!name || !query) continue;
        const fallbackId = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'custom-view';
        let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().toLowerCase() : fallbackId;
        if (BUILTIN_ISSUE_VIEW_IDS_SET.has(id)) id = `custom-${id}`;
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        merged.push({ id, name, query, builtIn: false });
      }
    }
    return merged;
  }

  /**
   * Resolves the initial Issues Saved View + search query state from localStorage (#140).
   * @param {{ getItem: (key: string) => string|null }|null} [storage=null]
   * @param {string|null} [workspaceId=null]
   * @returns {{ viewId: string, query: string }}
   */
  function resolveInitialIssuesViewState(storage = null, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.getItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with getItem(key).');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    const defaults = { viewId: 'all', query: '' };
    if (!storage) return defaults;
    const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    const raw = (trimmedWsId ? storage.getItem(`${ISSUES_VIEW_STORAGE_KEY}:${trimmedWsId}`) : null)
      || storage.getItem(ISSUES_VIEW_STORAGE_KEY);
    if (typeof raw !== 'string' || !raw.trim()) return defaults;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults;
      const viewId = typeof parsed.viewId === 'string' && parsed.viewId.trim() ? parsed.viewId.trim() : 'all';
      const query = typeof parsed.query === 'string' ? parsed.query.trim() : '';
      return { viewId, query };
    } catch {
      return defaults;
    }
  }

  /**
   * Persists the active Issues Saved View + search query state into localStorage (#140).
   * @param {{ setItem: (key: string, value: string) => void }|null} storage
   * @param {{ viewId?: string|null, query?: string }} viewState
   * @param {string|null} [workspaceId=null]
   * @returns {{ viewId: string, query: string }}
   */
  function persistIssuesViewState(storage, viewState, workspaceId = null) {
    if (storage !== null && storage !== undefined && (typeof storage !== 'object' || typeof storage.setItem !== 'function')) {
      throw new TypeError('CRITICAL: storage must be null, undefined, or a Storage-like object with setItem(key, value).');
    }
    if (!viewState || typeof viewState !== 'object' || Array.isArray(viewState)) {
      throw new TypeError('CRITICAL: viewState must be a non-null plain object.');
    }
    if (viewState.viewId !== undefined && viewState.viewId !== null && typeof viewState.viewId !== 'string') {
      throw new TypeError('CRITICAL: viewState.viewId must be a string, null, or undefined.');
    }
    if (viewState.query !== undefined && typeof viewState.query !== 'string') {
      throw new TypeError('CRITICAL: viewState.query must be a string when provided.');
    }
    if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
      throw new TypeError('CRITICAL: workspaceId must be null, undefined, or a string.');
    }
    const normalized = {
      viewId: typeof viewState.viewId === 'string' && viewState.viewId.trim() ? viewState.viewId.trim() : 'all',
      query: typeof viewState.query === 'string' ? viewState.query.trim() : ''
    };
    if (storage) {
      const serialized = JSON.stringify(normalized);
      const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
      if (trimmedWsId) {
        storage.setItem(`${ISSUES_VIEW_STORAGE_KEY}:${trimmedWsId}`, serialized);
      }
      storage.setItem(ISSUES_VIEW_STORAGE_KEY, serialized);
    }
    return normalized;
  }

  /**
   * Determines which Saved View pill is currently active given `views`, `activeViewId`, and `searchQuery`.
   * Returns `null` when the search bar holds an unsaved ad-hoc filter query.
   * @param {Array<{ id: string, query: string }>} views
   * @param {string|null|undefined} activeViewId
   * @param {string|null|undefined} searchQuery
   * @returns {string|null}
   */
  function resolveActiveIssueViewId(views, activeViewId = 'all', searchQuery = '') {
    if (!Array.isArray(views)) {
      throw new TypeError('CRITICAL: views must be an Array.');
    }
    if (activeViewId !== null && activeViewId !== undefined && typeof activeViewId !== 'string') {
      throw new TypeError('CRITICAL: activeViewId must be a string, null, or undefined.');
    }
    if (searchQuery !== null && searchQuery !== undefined && typeof searchQuery !== 'string') {
      throw new TypeError('CRITICAL: searchQuery must be a string, null, or undefined.');
    }
    const cleanQuery = typeof searchQuery === 'string' ? searchQuery.trim() : '';
    const cleanId = typeof activeViewId === 'string' && activeViewId.trim() ? activeViewId.trim().toLowerCase() : '';
    if (!cleanQuery) {
      return 'all';
    }
    if (cleanId && cleanId !== 'all') {
      const byId = views.find((v) => v && String(v.id || '').toLowerCase() === cleanId);
      if (byId && String(byId.query || '').trim() === cleanQuery) {
        return byId.id;
      }
    }
    const byQuery = views.find((v) => v && v.id !== 'all' && String(v.query || '').trim() === cleanQuery);
    return byQuery ? byQuery.id : null;
  }

  /**
   * Evaluates a Solony/GitHub search query client-side against an array of issues (#140).
   * Supports `#number`, title keywords, `priority <= P2`, `wave:*` / `wave:1`, `bundle:<slug>`,
   * `model:<tag>`, `label:<name>`, `-label:<name>`, `assignee:<login>`, and `is:open`/`is:closed`.
   * @param {Array<object>} issues
   * @param {string} rawQuery
   * @returns {Array<object>}
   */
  function filterIssuesForUi(issues, rawQuery) {
    if (!Array.isArray(issues)) {
      throw new TypeError('CRITICAL: issues must be an Array.');
    }
    if (typeof rawQuery !== 'string') {
      throw new TypeError('CRITICAL: rawQuery must be a string.');
    }
    const trimmed = rawQuery.trim();
    if (!trimmed) return issues;

    let collapsed = trimmed.replace(
      /\bpriority\s*(<=|>=|<|>|=|:)\s*(<=|>=|<|>|=)?\s*(P[0-4](?:\s*,\s*P[0-4])*)\b/gi,
      (_m, op1, op2, pVal) => `priority:${op2 || (op1 === ':' ? '=' : op1)}${pVal.replace(/\s+/g, '')}`
    );
    collapsed = collapsed.replace(
      /\bwave\s*(<=|>=|<|>|=)\s*(\*|[A-Za-z0-9._-]+)\b/gi,
      (_m, op, wVal) => `wave:${op === '=' ? '' : op}${wVal}`
    );

    const tokens = [];
    const tokRe = /(-?[A-Za-z_]+\s*:\s*"[^"]*")|("[^"]*")|(\S+)/g;
    let tm;
    while ((tm = tokRe.exec(collapsed)) !== null) tokens.push(tm[0]);

    const unq = (s) => {
      const t = s.trim();
      return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).trim() : t;
    };
    const expandPrio = (op, lvl) => {
      const all = ['P0', 'P1', 'P2', 'P3', 'P4'];
      const idx = parseInt(lvl[1], 10);
      if (op === '<=') return all.slice(0, idx + 1);
      if (op === '<') return all.slice(0, idx);
      if (op === '>=') return all.slice(idx);
      if (op === '>') return all.slice(idx + 1);
      return [all[idx]];
    };

    let stateFilter = null;
    let allowedPrios = null;
    let waveWildcard = false;
    let maxWave = null;
    let minWave = null;
    const waveSet = new Set();
    const milestoneSet = new Set();
    let milestoneWildcard = false;
    let noMilestone = false;
    const bundleSet = new Set();
    const modelSet = new Set();
    const labelSetReq = new Set();
    const labelSetEx = new Set();
    const assigneeSet = new Set();
    let unassigned = false;
    const numSet = new Set();
    const terms = [];

    for (const rawTok of tokens) {
      const tok = rawTok.trim();
      if (!tok || /^(?:is|type):issue$/i.test(tok) || /^repo:\S+$/i.test(tok)) continue;
      if (/^(?:is|state):open$/i.test(tok)) { stateFilter = 'open'; continue; }
      if (/^(?:is|state):closed$/i.test(tok)) { stateFilter = 'closed'; continue; }
      if (/^state:all$/i.test(tok)) { stateFilter = 'all'; continue; }
      if (/^has:wave$/i.test(tok)) { waveWildcard = true; continue; }
      if (/^has:milestone$/i.test(tok)) { milestoneWildcard = true; continue; }
      if (/^no:milestone$/i.test(tok)) { noMilestone = true; continue; }
      if (/^no:assignee$/i.test(tok)) { unassigned = true; continue; }

      const nm = tok.match(/^#([1-9]\d*)$/);
      if (nm) { numSet.add(parseInt(nm[1], 10)); continue; }

      const pm = tok.match(/^priority:(<=|>=|<|>|=)?(.+)$/i);
      if (pm) {
        const op = pm[1] || '=';
        const parts = unq(pm[2]).toUpperCase().split(',').map((x) => x.trim()).filter(Boolean);
        const expanded = [];
        for (const p of parts) {
          if (/^P[0-4]$/.test(p)) expanded.push(...expandPrio(parts.length === 1 ? op : '=', p));
        }
        if (expanded.length > 0 || (parts.length === 1 && /^P[0-4]$/.test(parts[0]))) {
          allowedPrios = allowedPrios ? allowedPrios.filter((x) => expanded.includes(x)) : expanded;
          continue;
        }
      }

      const wm = tok.match(/^wave:(<=|>=|<|>|=)?(.+)$/i);
      if (wm) {
        const op = wm[1] || '=';
        const val = unq(wm[2]);
        if (val === '*') { waveWildcard = true; continue; }
        if ((op === '<=' || op === '<' || op === '>=' || op === '>') && /^\d+$/.test(val)) {
          const b = parseInt(val, 10);
          if (op === '<=') maxWave = maxWave === null ? b : Math.min(maxWave, b);
          else if (op === '<') maxWave = maxWave === null ? b - 1 : Math.min(maxWave, b - 1);
          else if (op === '>=') minWave = minWave === null ? b : Math.max(minWave, b);
          else if (op === '>') minWave = minWave === null ? b + 1 : Math.max(minWave, b + 1);
          continue;
        }
        val.split(',').map((s) => unq(s).toLowerCase()).filter(Boolean).forEach((w) => waveSet.add(w));
        continue;
      }

      const bm = tok.match(/^bundle:(.+)$/i);
      if (bm) { bm[1].split(',').map((s) => unq(s).toLowerCase()).filter(Boolean).forEach((b) => bundleSet.add(b)); continue; }
      const msm = tok.match(/^milestone:(.+)$/i);
      if (msm) {
        const val = unq(msm[1]);
        if (val === '*') { milestoneWildcard = true; continue; }
        val.split(',').map((s) => unq(s).toLowerCase()).filter(Boolean).forEach((ms) => milestoneSet.add(ms));
        continue;
      }
      const mm = tok.match(/^model:(.+)$/i);
      if (mm) { mm[1].split(',').map((s) => unq(s).toLowerCase()).filter(Boolean).forEach((m) => modelSet.add(m)); continue; }
      const nlm = tok.match(/^-label:(.+)$/i);
      if (nlm) { nlm[1].split(',').map((s) => unq(s).toLowerCase()).filter(Boolean).forEach((l) => labelSetEx.add(l)); continue; }
      const lm = tok.match(/^label:(.+)$/i);
      if (lm) { lm[1].split(',').map((s) => unq(s).toLowerCase()).filter(Boolean).forEach((l) => labelSetReq.add(l)); continue; }
      const am = tok.match(/^assignee:(.+)$/i);
      if (am) { am[1].split(',').map((s) => unq(s).toLowerCase()).filter(Boolean).forEach((a) => assigneeSet.add(a)); continue; }

      if (!/^in:/i.test(tok) && !/^sort:/i.test(tok)) {
        terms.push(unq(tok).toLowerCase());
      }
    }

    return issues.filter((iss) => {
      if (!iss || typeof iss !== 'object') return false;
      const isClosed = String(iss.state || 'OPEN').toUpperCase() === 'CLOSED';
      if (stateFilter === 'open' && isClosed) return false;
      if (stateFilter === 'closed' && !isClosed) return false;

      if (allowedPrios !== null) {
        const prio = resolveEffectiveIssuePriority(iss);
        if (!prio || !allowedPrios.includes(prio)) return false;
      }
      const wave = resolveEffectiveIssueWave(iss);
      if (waveWildcard && !wave) return false;
      if (maxWave !== null || minWave !== null) {
        const lead = wave ? String(wave).match(/^(\d+)/) : null;
        if (!lead) return false;
        const wn = parseInt(lead[1], 10);
        if (maxWave !== null && wn > maxWave) return false;
        if (minWave !== null && wn < minWave) return false;
      } else if (waveSet.size > 0) {
        if (!wave || !waveSet.has(String(wave).toLowerCase())) return false;
      }

      if (bundleSet.size > 0) {
        const b = resolveEffectiveIssueBundle(iss);
        if (!b || !bundleSet.has(b.toLowerCase())) return false;
      }
      if (milestoneWildcard || noMilestone || milestoneSet.size > 0) {
        const msObj = iss.milestone && typeof iss.milestone === 'object' && !Array.isArray(iss.milestone) ? iss.milestone : null;
        const msName = msObj && typeof msObj.name === 'string' ? msObj.name.trim().toLowerCase() : '';
        const msId = msObj && typeof msObj.id === 'string' ? msObj.id.trim().toLowerCase() : '';
        const hasMs = Boolean(msName);
        if (milestoneWildcard && !hasMs) return false;
        if (noMilestone && hasMs) return false;
        if (milestoneSet.size > 0) {
          if (!hasMs || !Array.from(milestoneSet).some((cand) => msName.includes(cand) || msId === cand)) return false;
        }
      }
      if (modelSet.size > 0) {
        const m = resolveEffectiveIssueRecommendedModel(iss);
        if (!m || !Array.from(modelSet).some((cand) => m.toLowerCase() === cand || m.toLowerCase().startsWith(cand))) return false;
      }

      const rawLabels = Array.isArray(iss.labels) ? iss.labels : [];
      const lowerLabels = new Set(rawLabels.map((l) => (typeof l === 'string' ? l : (l && l.name ? l.name : '')).toLowerCase()).filter(Boolean));
      if (labelSetReq.size > 0 && !Array.from(labelSetReq).some((l) => lowerLabels.has(l))) return false;
      if (labelSetEx.size > 0 && Array.from(labelSetEx).some((l) => lowerLabels.has(l))) return false;

      const assignees = Array.isArray(iss.assignees) ? iss.assignees.map((a) => String(typeof a === 'string' ? a : (a?.login || '')).toLowerCase()).filter(Boolean) : [];
      if (unassigned && assignees.length > 0) return false;
      if (assigneeSet.size > 0 && !assigneeSet.has('@me') && !Array.from(assigneeSet).some((a) => assignees.includes(a))) return false;

      if (numSet.size > 0) {
        const numHay = `${iss.number} ${iss.title || ''}`.toLowerCase();
        if (!Array.from(numSet).some((n) => Number(iss.number) === n || numHay.includes(String(n)))) return false;
      }
      if (terms.length > 0) {
        const idInfo = resolveIssueIdentityUi(iss);
        const keyPart = idInfo && idInfo.key ? `${idInfo.key} ` : '';
        const hay = `${keyPart}#${iss.number} ${iss.title || ''} ${Array.from(lowerLabels).join(' ')}`.toLowerCase();
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }

  /**
   * Renders the Linear-style Saved Views pill bar for the Issues tab (#140).
   * @param {{
   *   views?: Array<{ id: string, name: string, query: string, builtIn?: boolean }>,
   *   activeViewId?: string|null,
   *   searchQuery?: string
   * }} [opts={}]
   * @returns {string}
   */
  function renderIssueSavedViewsBar(opts = {}) {
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    const views = Array.isArray(opts.views) && opts.views.length > 0
      ? opts.views
      : resolveWorkspaceIssueViews([]);
    const searchQuery = typeof opts.searchQuery === 'string' ? opts.searchQuery : '';
    const resolvedActiveId = resolveActiveIssueViewId(views, opts.activeViewId, searchQuery);

    const pillsHtml = views.map((v) => {
      if (!v || typeof v !== 'object' || typeof v.id !== 'string' || typeof v.name !== 'string') return '';
      const isActive = resolvedActiveId === v.id;
      const isCustom = v.builtIn === false && !BUILTIN_ISSUE_VIEW_IDS_SET.has(v.id);
      const queryTitle = v.query ? `${v.name} — ${v.query}` : `${v.name} (All open & closed workspace issues)`;
      if (isCustom) {
        return `
          <span class="issue-view-pill-group${isActive ? ' is-active' : ''}" data-custom-view-group="${escapeHtml(v.id)}">
            <button type="button" class="issue-view-pill is-custom${isActive ? ' active' : ''}" data-issue-view="${escapeHtml(v.id)}" data-issue-view-query="${escapeHtml(v.query || '')}" aria-pressed="${isActive ? 'true' : 'false'}" title="${escapeHtml(queryTitle)}">${escapeHtml(v.name)}</button>
            <button type="button" class="issue-view-delete-btn" data-delete-issue-view="${escapeHtml(v.id)}" aria-label="Delete saved view ${escapeHtml(v.name)}" title="Delete saved view '${escapeHtml(v.name)}'">×</button>
          </span>
        `.trim();
      }
      return `<button type="button" class="issue-view-pill${isActive ? ' active' : ''}" data-issue-view="${escapeHtml(v.id)}" data-issue-view-query="${escapeHtml(v.query || '')}" aria-pressed="${isActive ? 'true' : 'false'}" title="${escapeHtml(queryTitle)}">${escapeHtml(v.name)}</button>`;
    }).filter(Boolean).join('');

    return `
      <div class="issues-views-bar" data-issues-views-bar="true" role="toolbar" aria-label="Saved issue views">
        ${pillsHtml}
      </div>
    `.trim();
  }

  /**
   * Renders the server-side GitHub Search & structured filter bar for the Issues tab (#140).
   * @param {{
   *   searchQuery?: string,
   *   isSearching?: boolean,
   *   canSaveView?: boolean
   * }} [opts={}]
   * @returns {string}
   */
  function renderIssuesSearchBar(opts = {}) {
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (opts.searchQuery !== undefined && typeof opts.searchQuery !== 'string') {
      throw new TypeError('CRITICAL: opts.searchQuery must be a string when provided.');
    }
    if (opts.isSearching !== undefined && typeof opts.isSearching !== 'boolean') {
      throw new TypeError('CRITICAL: opts.isSearching must be a boolean when provided.');
    }
    if (opts.canSaveView !== undefined && typeof opts.canSaveView !== 'boolean') {
      throw new TypeError('CRITICAL: opts.canSaveView must be a boolean when provided.');
    }

    const searchQuery = typeof opts.searchQuery === 'string' ? opts.searchQuery : '';
    const hasQuery = searchQuery.trim().length > 0;
    const isSearching = Boolean(opts.isSearching);
    const canSaveView = Boolean(opts.canSaveView && hasQuery);

    const leadingIconHtml = isSearching
      ? `<span class="issues-search-spinner" aria-hidden="true">${ARCHIVE_SPINNER_SVG}</span>`
      : SEARCH_SVG;
    const clearBtnHtml = hasQuery
      ? `<button type="button" class="issues-search-clear-btn" id="btn-clear-issues-search" aria-label="Clear search filter" title="Clear search filter (Esc)">×</button>`
      : '';
    const saveViewBtnHtml = canSaveView
      ? `<button type="button" class="btn btn-ghost issues-save-view-btn" id="btn-save-issue-view" title="Save current filter query as a Workspace View in .solony/workspace.json">+ Save view</button>`
      : '';

    return `
      <div class="issues-search-bar${hasQuery ? ' has-query' : ''}${isSearching ? ' is-searching' : ''}" data-issues-search-bar="true">
        <div class="issues-search-input-wrap">
          ${leadingIconHtml}
          <input
            type="text"
            id="inp-issues-search"
            class="issues-search-input"
            value="${escapeHtml(searchQuery)}"
            placeholder="Search #number, keywords, priority &lt;= P2, wave:1, label:bug, assignee:@me…"
            aria-label="Search and filter issues"
            autocomplete="off"
            spellcheck="false"
          />
          ${clearBtnHtml}
        </div>
        ${saveViewBtnHtml}
      </div>
    `.trim();
  }

  /**
   * Renders a compact removable active-filter chip in the Issues header toolbar
   * when the Saved Views / Search drawer is collapsed and a non-default filter is active (#146).
   * @param {{
   *   searchQuery?: string,
   *   activeView?: { id: string, name: string, query?: string }|null,
   *   isExpanded?: boolean
   * }} [opts={}]
   * @returns {string}
   */
  function renderIssuesActiveFilterChip(opts = {}) {
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (opts.searchQuery !== undefined && typeof opts.searchQuery !== 'string') {
      throw new TypeError('CRITICAL: opts.searchQuery must be a string when provided.');
    }
    if (opts.isExpanded !== undefined && typeof opts.isExpanded !== 'boolean') {
      throw new TypeError('CRITICAL: opts.isExpanded must be a boolean when provided.');
    }
    if (opts.activeView !== undefined && opts.activeView !== null && (typeof opts.activeView !== 'object' || Array.isArray(opts.activeView))) {
      throw new TypeError('CRITICAL: opts.activeView must be null, undefined, or a plain object.');
    }

    const isExpanded = Boolean(opts.isExpanded);
    const trimmedQuery = typeof opts.searchQuery === 'string' ? opts.searchQuery.trim() : '';
    if (isExpanded || !trimmedQuery) {
      return '';
    }

    const activeView = opts.activeView && typeof opts.activeView.name === 'string' && opts.activeView.id !== 'all'
      ? opts.activeView
      : null;
    const rawLabel = activeView
      ? activeView.name.trim()
      : `search: "${trimmedQuery}"`;
    const displayLabel = rawLabel.length > 28 ? `${rawLabel.slice(0, 27)}…` : rawLabel;
    const fullTitle = activeView
      ? `Active view: ${activeView.name} (${trimmedQuery})`
      : `Active search: ${trimmedQuery}`;

    return `
      <span class="issues-active-filter-chip" data-issues-active-filter-chip="true" title="${escapeHtml(fullTitle)}">
        <span class="issues-active-filter-chip-label">${escapeHtml(displayLabel)}</span>
        <button type="button" class="issues-active-filter-chip-clear" id="btn-clear-active-issue-filter" aria-label="Clear active issue filter" title="Clear active filter">×</button>
      </span>
    `.trim();
  }

  function extractInlineBundleTagUi(rawText) {
    if (typeof rawText !== 'string') {
      throw new TypeError('CRITICAL: rawText must be a string.');
    }
    let bundle = null;
    const withoutBundle = rawText.replace(
      /(`[^`]*`)|(\[\s*bundle:\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*\])/gi,
      (_full, codeSpan, _tok, slug) => {
        if (codeSpan !== undefined) return codeSpan;
        bundle = slug.trim().toLowerCase();
        return '';
      }
    );
    const cleanText = withoutBundle
      .split(/(`[^`]*`)/g)
      .map((part) => (part.startsWith('`') && part.endsWith('`') ? part : part.replace(/[ \t]{2,}/g, ' ')))
      .join('')
      .trim();
    return { cleanText, bundle };
  }

  function normalizeWaveValueUi(rawWave, paramName) {
    if (rawWave === null || rawWave === undefined) return null;
    if (typeof rawWave === 'number') {
      if (!Number.isFinite(rawWave)) {
        throw new TypeError(`CRITICAL: ${paramName} must be a string, finite number, null, or undefined.`);
      }
      return String(rawWave);
    }
    if (typeof rawWave !== 'string') {
      throw new TypeError(`CRITICAL: ${paramName} must be a string, finite number, null, or undefined.`);
    }
    const trimmed = rawWave.trim();
    return trimmed ? trimmed : null;
  }

  function tokenizeWaveSegmentUi(seg) {
    const parts = [];
    const re = /(\d+)|([^\d]+)/g;
    let m;
    while ((m = re.exec(seg)) !== null) {
      if (m[1] !== undefined) {
        parts.push({ isNum: true, num: parseInt(m[1], 10) });
      } else {
        parts.push({ isNum: false, str: m[2].toLowerCase() });
      }
    }
    return parts;
  }

  /**
   * Natural comparator for execution `wave` values (`1 < 1a < 1b < 2 < 2.1 < 2.10 < 10`),
   * placing waved items before un-waved (`null` / `undefined` / `''`) items.
   * @param {string|number|null|undefined} waveA
   * @param {string|number|null|undefined} waveB
   * @returns {number}
   */
  function compareWaveValues(waveA, waveB) {
    const normA = normalizeWaveValueUi(waveA, 'waveA');
    const normB = normalizeWaveValueUi(waveB, 'waveB');
    if (normA === null && normB === null) return 0;
    if (normA === null) return 1;
    if (normB === null) return -1;

    const segsA = normA.split(/[._-]+/).filter(Boolean).map(tokenizeWaveSegmentUi);
    const segsB = normB.split(/[._-]+/).filter(Boolean).map(tokenizeWaveSegmentUi);
    const maxSegs = Math.max(segsA.length, segsB.length);

    for (let s = 0; s < maxSegs; s += 1) {
      if (s >= segsA.length) return -1;
      if (s >= segsB.length) return 1;
      const chunksA = segsA[s];
      const chunksB = segsB[s];
      const maxChunks = Math.max(chunksA.length, chunksB.length);
      for (let c = 0; c < maxChunks; c += 1) {
        if (c >= chunksA.length) return -1;
        if (c >= chunksB.length) return 1;
        const ca = chunksA[c];
        const cb = chunksB[c];
        if (ca.isNum && cb.isNum) {
          if (ca.num !== cb.num) return ca.num - cb.num;
        } else if (ca.isNum !== cb.isNum) {
          return ca.isNum ? -1 : 1;
        } else if (ca.str !== cb.str) {
          return ca.str < cb.str ? -1 : 1;
        }
      }
    }
    return 0;
  }

  /**
   * Formats the hover tooltip for an issue's recommended AI model icon.
   * @param {string|null|undefined} recommendedModel
   * @param {Array<{ id: string, label?: string }>} [availableModels=[]]
   * @returns {string}
   */
  function resolveRecommendedModelTooltip(recommendedModel, availableModels = []) {
    if (recommendedModel === null || recommendedModel === undefined) return '';
    if (typeof recommendedModel !== 'string') {
      throw new TypeError('CRITICAL: recommendedModel must be a string, null, or undefined.');
    }
    if (!Array.isArray(availableModels)) {
      throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
    }
    const cleanTag = recommendedModel.trim();
    if (!cleanTag) return '';

    const rootObj = typeof window !== 'undefined' ? window : globalThis;
    let resolvedModelId = null;
    if (rootObj.SolonyModals && typeof rootObj.SolonyModals.resolveModelIdForTag === 'function') {
      try {
        resolvedModelId = rootObj.SolonyModals.resolveModelIdForTag(
          cleanTag,
          availableModels.length > 0 ? availableModels : undefined
        );
      } catch {
        resolvedModelId = null;
      }
    }

    const displayLabel = (resolvedModelId && resolvedModelId !== 'default')
      ? (formatModelDisplayLabel(resolvedModelId, availableModels) || resolvedModelId)
      : (formatModelDisplayLabel(cleanTag, availableModels) || cleanTag);
    return `Recommended model: ${displayLabel}`;
  }

  /**
   * Renders the AI sparkle icon with recommended model tooltip for an issue row,
   * or an empty string when no `recommendedModel` is set unless `opts.showDefault` is true.
   * @param {string|null|undefined} recommendedModel
   * @param {Array<{ id: string, label?: string }>} [availableModels=[]]
   * @param {{ showDefault?: boolean, isWorking?: boolean }} [opts={}]
   * @returns {string}
   */
  function renderRecommendedModelIcon(recommendedModel, availableModels = [], opts = {}) {
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    const showDefault = Boolean(opts.showDefault);
    const isWorking = Boolean(opts.isWorking);
    const tooltip = resolveRecommendedModelTooltip(recommendedModel, availableModels);
    if (!tooltip && !showDefault) return '';
    const effectiveTooltip = tooltip || 'Default model';
    const stateCls = isWorking ? ' is-working' : (!tooltip ? ' is-default' : '');
    return `<span class="roadmap-model-icon${stateCls}" title="${escapeHtml(effectiveTooltip)}" aria-label="${escapeHtml(effectiveTooltip)}">${getAiModelSvg()}</span>`;
  }

  /**
   * Renders a compact execution wave badge (`Wave 1`, `Wave 1a`) when a wave value is present.
   * @param {string|number|null|undefined} wave
   * @returns {string}
   */
  function renderWaveBadge(wave) {
    const cleanWave = normalizeWaveValueUi(wave, 'wave');
    if (!cleanWave) return '';
    return `<span class="wave-pill" data-wave="${escapeHtml(cleanWave)}" title="Execution Wave ${escapeHtml(cleanWave)}">Wave ${escapeHtml(cleanWave)}</span>`;
  }

  function resolveActivityTimestamp(item) {
    let latest = 0;
    if (typeof item.lastUserInputMs === 'number' && Number.isFinite(item.lastUserInputMs)) {
      latest = Math.max(latest, item.lastUserInputMs);
    }
    if (typeof item.updatedAt === 'string' && item.updatedAt.trim()) {
      const parsed = Date.parse(item.updatedAt.trim());
      if (Number.isFinite(parsed)) latest = Math.max(latest, parsed);
    }
    if (typeof item.createdAt === 'string' && item.createdAt.trim()) {
      const parsed = Date.parse(item.createdAt.trim());
      if (Number.isFinite(parsed)) latest = Math.max(latest, parsed);
    }
    return latest;
  }

  function resolveProgressPercent(item) {
    if (item && item.progress && typeof item.progress.percent === 'number' && Number.isFinite(item.progress.percent)) {
      return item.progress.percent;
    }
    if (typeof item.percent === 'number' && Number.isFinite(item.percent)) {
      return item.percent;
    }
    return 0;
  }

  function isInactiveCompletedCard(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new TypeError('CRITICAL: item must be a non-null plain object.');
    }
    if (Boolean(item.isWorking)) {
      return false;
    }
    const status = String(item.status || item.progress?.status || '').toUpperCase();
    const percent = resolveProgressPercent(item);
    return percent >= 100 || status === 'COMPLETED' || status === 'SHIPPED';
  }

  function resolveTriageRank(item) {
    const status = String(item.status || item.progress?.status || '').toUpperCase();
    const hasConflict = Boolean(item.git?.hasConflict || item.git?.conflict);
    const isWorking = Boolean(item.isWorking);
    const isWaiting = !isWorking && (Boolean(item.isWaitingForUser) || status === 'WAITING_FOR_USER');

    if (hasConflict || status === 'BLOCKED') return 0;
    if (isWaiting) return isSessionSilenced(item) ? 4 : 1;
    if (isWorking) return 2;
    if (isInactiveCompletedCard(item)) return 5;
    if (status === 'IN_PROGRESS') return 3;
    return 6;
  }

  function resolveCreationTimestamp(item) {
    if (typeof item.createdAt === 'string' && item.createdAt.trim()) return item.createdAt.trim();
    if (typeof item.updatedAt === 'string' && item.updatedAt.trim()) return item.updatedAt.trim();
    return '';
  }

  function resolveOrderRank(item, customOrder, idKey) {
    const id = item[idKey] || item.conversationId || item.id;
    if (customOrder) {
      if (customOrder instanceof Map && id && customOrder.has(id)) return customOrder.get(id);
      if (typeof customOrder === 'object' && id && typeof customOrder[id] === 'number') return customOrder[id];
    }
    if (typeof item.position === 'number') return item.position;
    if (typeof item.order === 'number') return item.order;
    return Number.POSITIVE_INFINITY;
  }

  function resolveItemId(item) {
    return String(item.conversationId || item.id || '');
  }

  /**
   * Stably sorts board cards by the chosen mode.
   * @param {Array<object>} cards
   * @param {object} [options={}]
   * @returns {Array<object>}
   */
  function sortBoardCards(cards, options = {}) {
    if (!Array.isArray(cards)) {
      throw new TypeError('CRITICAL: cards must be an Array.');
    }
    if (options !== null && typeof options !== 'object') {
      throw new TypeError('CRITICAL: options must be an object or undefined.');
    }

    const sortMode = options.sortMode !== undefined && options.sortMode !== null ? options.sortMode : DEFAULT_SORT_MODE;
    if (typeof sortMode !== 'string' || !VALID_SORT_MODES.has(sortMode)) {
      throw new TypeError(`CRITICAL: sortMode must be one of: ${Array.from(VALID_SORT_MODES).join(', ')}.`);
    }

    const customOrder = options.customOrderMap || null;

    return [...cards].sort((a, b) => {
      if (!a && !b) return 0;
      if (!a) return 1;
      if (!b) return -1;

      // Pinned items always take precedence
      const aPinned = Boolean(a.pinned);
      const bPinned = Boolean(b.pinned);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;

      if (sortMode === 'recent') {
        const aWorking = Boolean(a.isWorking);
        const bWorking = Boolean(b.isWorking);
        if (aWorking !== bWorking) return aWorking ? -1 : 1;
        const aTime = resolveActivityTimestamp(a);
        const bTime = resolveActivityTimestamp(b);
        if (aTime !== bTime) return bTime - aTime;
      } else if (sortMode === 'triage') {
        const aRank = resolveTriageRank(a);
        const bRank = resolveTriageRank(b);
        if (aRank !== bRank) return aRank - bRank;
        const aTime = resolveActivityTimestamp(a);
        const bTime = resolveActivityTimestamp(b);
        if (aTime !== bTime) return bTime - aTime;
      } else if (sortMode === 'progress-desc') {
        const aPct = resolveProgressPercent(a);
        const bPct = resolveProgressPercent(b);
        if (aPct !== bPct) return bPct - aPct;
        const aTime = resolveActivityTimestamp(a);
        const bTime = resolveActivityTimestamp(b);
        if (aTime !== bTime) return bTime - aTime;
      } else if (sortMode === 'progress-asc') {
        const aPct = resolveProgressPercent(a);
        const bPct = resolveProgressPercent(b);
        if (aPct !== bPct) return aPct - bPct;
        const aTime = resolveActivityTimestamp(a);
        const bTime = resolveActivityTimestamp(b);
        if (aTime !== bTime) return bTime - aTime;
      } else {
        // Manual
        const aRank = resolveOrderRank(a, customOrder, 'conversationId');
        const bRank = resolveOrderRank(b, customOrder, 'conversationId');
        if (Number.isFinite(aRank) && Number.isFinite(bRank) && aRank !== bRank) {
          return aRank - bRank;
        }

        // Inactive 100% completed / shipped cards sort below active & incomplete cards by default
        const aCompleted = isInactiveCompletedCard(a);
        const bCompleted = isInactiveCompletedCard(b);
        if (aCompleted !== bCompleted) {
          return aCompleted ? 1 : -1;
        }

        if (aRank !== bRank) return aRank - bRank;

        const aCreated = resolveCreationTimestamp(a);
        const bCreated = resolveCreationTimestamp(b);
        if (aCreated !== bCreated) return bCreated.localeCompare(aCreated);

        const aTitle = String(a.title || '');
        const bTitle = String(b.title || '');
        if (aTitle && bTitle && aTitle !== bTitle) return aTitle.localeCompare(bTitle);
      }

      const aId = resolveItemId(a);
      const bId = resolveItemId(b);
      return aId.localeCompare(bId);
    });
  }

  function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /**
   * Resolves the footer chip popover module (`ui/chip-popovers.js`), which must load before `cards.js`.
   * @returns {object} `window.SolonyChipPopovers`
   */
  function requireChipPopovers() {
    const fromWindow = typeof window !== 'undefined' && window ? window.SolonyChipPopovers : undefined;
    const api = fromWindow || globalThis.SolonyChipPopovers;
    if (!api || typeof api.renderIssueChip !== 'function') {
      throw new Error('CRITICAL: SolonyChipPopovers is not loaded; include ui/chip-popovers.js before ui/cards.js.');
    }
    return api;
  }

  /**
   * Shortens and normalizes local filesystem paths (`~/Desktop/solony` or `.../Projects/example_app`)
   * while returning the full normalized canonical path for tooltips.
   * @param {string} rawPath
   * @param {{ maxSegments?: number }} [options={}]
   * @returns {{ display: string, full: string }}
   */
  function formatDisplayPath(rawPath, options = {}) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) {
      throw new TypeError('CRITICAL: rawPath must be a non-empty string.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    const maxSegments = options.maxSegments !== undefined ? options.maxSegments : 2;
    if (typeof maxSegments !== 'number' || !Number.isInteger(maxSegments) || maxSegments < 1) {
      throw new TypeError('CRITICAL: options.maxSegments must be a positive integer.');
    }

    const full = rawPath.trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
    const homeMatch = full.match(/^(?:[A-Za-z]:)?\/(?:Users|home)\/[^/]+\/(.+)$/);
    if (homeMatch) {
      const relParts = homeMatch[1].split('/').filter(Boolean);
      if (relParts.length <= maxSegments) {
        return { display: `~/${relParts.join('/')}`, full };
      }
      return { display: `.../${relParts.slice(-maxSegments).join('/')}`, full };
    }

    if (full.startsWith('~/')) {
      const relParts = full.slice(2).split('/').filter(Boolean);
      if (relParts.length <= maxSegments) {
        return { display: `~/${relParts.join('/')}`, full };
      }
      return { display: `.../${relParts.slice(-maxSegments).join('/')}`, full };
    }

    const parts = full.split('/').filter(Boolean);
    if (parts.length > maxSegments + 1) {
      return { display: `.../${parts.slice(-maxSegments).join('/')}`, full };
    }
    return { display: full, full };
  }

  /**
   * Formats compact workspace worker indicator text (`1 worker`, `2 workers`, or `Idle`)
   * without internal tier jargon or verbose zero-count redundancy.
   * @param {number} workerCount
   * @returns {string}
   */
  function formatWorkspaceWorkerBadge(workerCount) {
    if (typeof workerCount !== 'number' || !Number.isInteger(workerCount) || workerCount < 0) {
      throw new TypeError('CRITICAL: workerCount must be a non-negative integer.');
    }
    if (workerCount === 0) {
      return 'Idle';
    }
    return `${workerCount} worker${workerCount === 1 ? '' : 's'}`;
  }

  /**
   * Determines whether a non-working session is stale/paused (e.g. inactive for >= 1 hour).
   * @param {object} sess
   * @param {number} [nowMs=Date.now()]
   * @returns {boolean}
   */
  function isSessionStale(sess, nowMs = Date.now()) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
      throw new TypeError('CRITICAL: nowMs must be a positive finite number.');
    }
    if (sess.isWorking) return false;
    if (!sess.updatedAt || typeof sess.updatedAt !== 'string') return false;
    const updatedMs = new Date(sess.updatedAt).getTime();
    if (Number.isNaN(updatedMs)) return false;
    return (nowMs - updatedMs) >= STALE_SESSION_THRESHOLD_MS;
  }

  /**
   * Evaluates whether a narrative string indicates an active stalled or blocked state.
   * Prevents false-positive matches on positive resolution phrases (e.g., "Resolved merge conflict",
   * "merge conflict resolution", "handling merge conflict") and preventive/zero-failure phrasing.
   * @param {string} text
   * @returns {boolean}
   */
  function isNarrativeStalled(text) {
    if (typeof text !== 'string') {
      throw new TypeError('CRITICAL: text must be a string.');
    }
    const clean = text.trim();
    if (!clean) {
      return false;
    }
    if (/please\s+(?:resolve\s+this\s+merge\s+conflict|commit\s+your\s+worktree\s+changes)/i.test(clean)) {
      return false;
    }
    // Check for genuine hard stall indicators per clause
    if (/\b(stalled|blocked|failed|aborted)\b/i.test(clean)) {
      const clauses = clean.split(/[.!?;,]+/);
      for (const clause of clauses) {
        if (!/\b(stalled|blocked|failed|aborted)\b/i.test(clause)) continue;
        const isNegatedCount = /\b(?:0|zero|no|not|never|without)\s+(?:\w+\s+)?(?:stalled|blocked|failed|aborted)\b/i.test(clause);
        const isPreventiveOrFixed = /\b(fix(?:ed|es|ing)?|prevent(?:ed|s|ing)?|avoid(?:ed|s|ing)?|recover(?:ed|s|ing)?|clear(?:ed|s|ing)?|eliminat(?:e|ed|es|ing))\b[^.!?;,]{0,100}\b(stalled|blocked|failed|aborted)\b/i.test(clause);
        if (!isNegatedCount && !isPreventiveOrFixed) {
          return true;
        }
      }
    }
    // Check for genuine git/merge/unresolved conflict indicators (avoid false positives on conflict-resolution progress or domain nouns)
    if (/\b(merge|unresolved|git|rebase|cherry-pick)\s+conflicts?\b/i.test(clean)) {
      const conflictClauses = clean.split(/[.!?;]+/);
      for (const clause of conflictClauses) {
        if (!/\b(merge|unresolved|git|rebase|cherry-pick)\s+conflicts?\b/i.test(clause)) continue;
        const isResolvedOrHandling =
          /(?:^|[\s(,;:])(resolv(?:e|ed|es|ing)|resolutions?|handl(?:e|ed|es|ing)|fix(?:ed|es|ing)?|clear(?:ed|s|ing)?|reconcil(?:e|ed|es|ing|iation)|address(?:ed|es|ing)|work(?:ed|s|ing)\s+on|investigat(?:e|ed|es|ing)|prevent(?:ed|s|ing)?|avoid(?:ed|s|ing)?|without|no|zero)\s+(?:[\w-]+\s+){0,4}conflicts?\b/i.test(clause) ||
          /\bconflicts?\b(?:[-\s]+(?:was|were|is|are|has\s+been|have\s+been))?[-\s]+(?:resolv(?:e|ed|es|ing)|resolutions?|handl(?:ed|ing)|fix(?:ed|ing)|clear(?:ed|ing)|reconcil(?:ed|ing|iation)|address(?:ed|ing))\b(?![-/])/i.test(clause);
        if (!isResolvedOrHandling) {
          return true;
        }
      }
      return false;
    }
    return false;
  }

  /**
   * Resolves the canonical high-level checkpoint status enum for a worker session:
   * - 'BLOCKED': halted by an internal error, stalled subagent, or unresolved obstacle
   * - 'WAITING_FOR_USER': paused awaiting user decision, clarification, or approval
   * - 'COMPLETED': all deliverables finished ('100%' or explicit 'COMPLETED' status)
   * - 'IN_PROGRESS': actively executing or mid-milestone progress ('< 100%')
   * Note: Git merge/action errors are localized to the Git status button and do not paint the session BLOCKED.
   * @param {object} sess
   * @param {{ hasGitError?: boolean, errorMessage?: string }} [options={}]
   * @returns {'IN_PROGRESS' | 'WAITING_FOR_USER' | 'BLOCKED' | 'COMPLETED'}
   */
  function resolveSessionCheckpointStatus(sess, options = {}) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    const statusStr = typeof sess.status === 'string' ? sess.status.trim().toUpperCase() : '';
    const progStatusStr = typeof sess.progress?.status === 'string' ? sess.progress.status.trim().toUpperCase() : '';
    const reasonStr = typeof sess.progress?.reason === 'string' ? sess.progress.reason : '';
    const summaryStr = typeof sess.summary === 'string' ? sess.summary : '';
    const progressPct = Math.max(0, Math.min(100, Number(sess.progress?.percent) || 0));

    const isExplicitlyBlocked =
      statusStr === 'STALLED' ||
      statusStr === 'BLOCKED' ||
      statusStr === 'ERROR' ||
      progStatusStr === 'STALLED' ||
      progStatusStr === 'BLOCKED' ||
      progStatusStr === 'ERROR';

    if (isExplicitlyBlocked) {
      return 'BLOCKED';
    }

    if (isSessionResolvingMergeConflict(sess)) {
      return 'IN_PROGRESS';
    }

    const isExplicitlyCompleted =
      statusStr === 'COMPLETED' ||
      progStatusStr === 'COMPLETED';

    if (isExplicitlyCompleted) {
      return 'COMPLETED';
    }

    if (sess.isWorking) {
      return 'IN_PROGRESS';
    }

    const isExplicitlyWaiting =
      sess.isWaitingForUser ||
      statusStr === 'WAITING_FOR_USER' ||
      progStatusStr === 'WAITING_FOR_USER';

    if (isExplicitlyWaiting) {
      return 'WAITING_FOR_USER';
    }

    if (progressPct === 100) {
      return 'COMPLETED';
    }

    if (
      sess.lastEvent === 'Merge Conflict Resolution Requested' ||
      sess.lastEvent === 'Auto Merge Conflict Resolution Requested' ||
      sess.lastEvent === 'Resolving merge conflict' ||
      sess.lastEvent === 'Dirty Worktree Commit Requested'
    ) {
      return 'IN_PROGRESS';
    }

    const cleanReason = reasonStr.trim();
    if (cleanReason) {
      if (isNarrativeStalled(cleanReason)) {
        return 'BLOCKED';
      }
    } else {
      const cleanSummary = summaryStr.trim();
      const titleStr = typeof sess.title === 'string' ? sess.title.trim() : '';
      const annotationTitleStr = typeof sess.annotationTitle === 'string' ? sess.annotationTitle.trim() : '';
      if (cleanSummary && cleanSummary !== titleStr && cleanSummary !== annotationTitleStr && isNarrativeStalled(cleanSummary)) {
        return 'BLOCKED';
      }
    }

    return 'IN_PROGRESS';
  }

  /**
   * Determines whether a session's waiting-for-user alert is currently silenced.
   * Mirrors backend auto-reset semantics (resuming work, newer user input, or expired timer).
   * @param {object} sess
   * @param {number} [nowMs=Date.now()]
   * @returns {boolean}
   */
  function isSessionSilenced(sess, nowMs = Date.now()) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
      throw new TypeError('CRITICAL: nowMs must be a positive finite number.');
    }
    if (Boolean(sess.isWorking)) return false;

    const rawUntil = sess.silencedUntil;
    if (rawUntil === undefined) {
      return Boolean(sess.isSilenced);
    }
    if (rawUntil === null || typeof rawUntil !== 'string' || !rawUntil.trim()) {
      return false;
    }

    if (typeof sess.silencedAt === 'string' && sess.silencedAt.trim() && typeof sess.lastUserInputMs === 'number' && Number.isFinite(sess.lastUserInputMs)) {
      const silencedAtMs = Date.parse(sess.silencedAt.trim());
      if (Number.isFinite(silencedAtMs) && sess.lastUserInputMs > silencedAtMs) {
        return false;
      }
    }

    const cleanUntil = rawUntil.trim();
    if (cleanUntil === 'indefinite') return true;
    const untilMs = Date.parse(cleanUntil);
    return Number.isFinite(untilMs) && nowMs < untilMs;
  }

  /**
   * Formats the remaining silence duration for tooltips and dropdown headers.
   * @param {string|null|undefined} silencedUntil
   * @param {number} [nowMs=Date.now()]
   * @returns {string}
   */
  function formatSilenceRemaining(silencedUntil, nowMs = Date.now()) {
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
      throw new TypeError('CRITICAL: nowMs must be a positive finite number.');
    }
    if (silencedUntil !== null && silencedUntil !== undefined && typeof silencedUntil !== 'string') {
      throw new TypeError('CRITICAL: silencedUntil must be a string, null, or undefined.');
    }
    if (!silencedUntil || !silencedUntil.trim() || silencedUntil.trim() === 'off') {
      return '';
    }
    const clean = silencedUntil.trim();
    if (clean === 'indefinite') return 'indefinitely';

    const untilMs = Date.parse(clean);
    if (!Number.isFinite(untilMs) || untilMs <= nowMs) return '';

    const diffMs = untilMs - nowMs;
    if (diffMs < 60_000) return '<1m left';
    if (diffMs < 3_600_000) return `${Math.ceil(diffMs / 60_000)}m left`;
    if (diffMs < 86_400_000) return `${Math.ceil(diffMs / 3_600_000)}h left`;
    return `${Math.ceil(diffMs / 86_400_000)}d left`;
  }

  /**
   * Renders the session chat action button, adding a contextual split chevron `[ 💬 | ▾ ]`
   * with Silence options (`For 1 day`, `For 1 week`, `Indefinitely`, `Unsilence alert`)
   * whenever the session is waiting for user input.
   * @param {object} sess
   * @param {{ openOverflowMenuId?: string|null, isStalled?: boolean, nowMs?: number }} [options={}]
   * @returns {string}
   */
  function renderSessionChatControl(sess, options = {}) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess) || typeof sess.conversationId !== 'string' || !sess.conversationId.trim()) {
      throw new TypeError('CRITICAL: sess with a non-empty conversationId string is required.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
      throw new TypeError('CRITICAL: options.nowMs must be a positive finite number.');
    }

    const convId = sess.conversationId.trim();
    const stalledCls = options.isStalled ? ' is-stalled-btn' : '';
    const checkpointStatus = resolveSessionCheckpointStatus(sess);
    const isWaitingRaw = !sess.isWorking && (Boolean(sess.isWaitingForUser) || checkpointStatus === 'WAITING_FOR_USER');

    if (!isWaitingRaw) {
      return `<button class="icon-btn${stalledCls}" data-open-chat="${escapeHtml(convId)}" title="Open conversation">${CHAT_SVG}</button>`;
    }

    const silenced = isSessionSilenced(sess, nowMs);
    const menuId = `silence:${convId}`;
    const isMenuOpen = Boolean(options.openOverflowMenuId && options.openOverflowMenuId === menuId);
    const rem = silenced ? (formatSilenceRemaining(sess.silencedUntil, nowMs) || 'indefinitely') : '';
    const statusCaption = rem === 'indefinitely' ? 'Silenced indefinitely' : `Silenced • ${rem}`;
    const chatTitle = silenced
      ? (rem === 'indefinitely'
          ? 'Waiting for your input (silenced indefinitely) — click to open'
          : `Waiting for your input (silenced — ${rem}) — click to open`)
      : 'Waiting for your input in chat — click to open';
    const chatBtnCls = silenced ? `icon-btn is-waiting-silenced${stalledCls}` : `icon-btn is-waiting-user${stalledCls}`;
    const chatIconHtml = silenced ? CHAT_SILENCED_SVG : CHAT_SVG;

    const headerAndUnsilenceHtml = silenced
      ? `
          <div class="silence-menu-header is-silenced">${escapeHtml(statusCaption)}</div>
          <button type="button" class="overflow-menu-item silence-unsilence-item" role="menuitem" data-silence-session="${escapeHtml(convId)}" data-silence-duration="off">${BELL_SVG}<span>Unsilence alert</span></button>
          <div class="silence-menu-divider" role="separator"></div>
        `
      : `<div class="silence-menu-header">Silence alert</div>`;

    return `
      <div class="overflow-menu-wrap chat-alert-split-wrap${silenced ? ' is-waiting-silenced' : ' is-waiting-user'}${isMenuOpen ? ' is-open' : ''}" data-overflow-wrap="${escapeHtml(menuId)}">
        <button class="${chatBtnCls}" data-open-chat="${escapeHtml(convId)}" title="${escapeHtml(chatTitle)}">${chatIconHtml}</button>
        <button type="button" class="icon-btn overflow-btn chat-alert-chevron-btn${silenced ? ' is-waiting-silenced' : ''}${isMenuOpen ? ' active' : ''}" data-overflow-toggle="${escapeHtml(menuId)}" aria-label="Silence waiting alert"${isMenuOpen ? '' : ` title="${silenced ? escapeHtml(statusCaption) : 'Silence alert'}"`}>${CHEVRON_DOWN_SVG}</button>
        <div class="overflow-menu-dropdown silence-menu-dropdown${isMenuOpen ? '' : ' hidden'}" data-overflow-menu="${escapeHtml(menuId)}" role="menu">
          ${headerAndUnsilenceHtml}
          <button type="button" class="overflow-menu-item" role="menuitem" data-silence-session="${escapeHtml(convId)}" data-silence-duration="1d"><span>For 1 day</span></button>
          <button type="button" class="overflow-menu-item" role="menuitem" data-silence-session="${escapeHtml(convId)}" data-silence-duration="1w"><span>For 1 week</span></button>
          <button type="button" class="overflow-menu-item" role="menuitem" data-silence-session="${escapeHtml(convId)}" data-silence-duration="indefinite"><span>Indefinitely</span></button>
        </div>
      </div>
    `.trim();
  }

  function resolveSessionProgressTone(sess, options = {}) {
    const checkpointStatus = resolveSessionCheckpointStatus(sess, options);
    if (checkpointStatus === 'BLOCKED') {
      return 'stalled';
    }
    if (checkpointStatus === 'WAITING_FOR_USER') {
      const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
      return isSessionSilenced(sess, nowMs) ? 'waiting-silenced' : 'waiting';
    }
    if (checkpointStatus === 'COMPLETED') {
      return 'completed';
    }
    return 'healthy';
  }

  /**
   * Resolves the card-level semantic border/status tone for a session (`SCRATCH` or `ATOMIC`)
   * so card borders harmonize with progress indicators and waiting/stalled states.
   *
   * @param {object} target - Session object
   * @param {{ isScratch?: boolean, nowMs?: number }} [options={}]
   * @returns {'working'|'healthy'|'completed'|'waiting'|'waiting-silenced'|'stalled'|'neutral'}
   */
  function resolveCardStatusTone(target, options = {}) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) {
      throw new TypeError('CRITICAL: target must be a non-null plain object.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    if (options.isScratch !== undefined && typeof options.isScratch !== 'boolean') {
      throw new TypeError('CRITICAL: options.isScratch must be a boolean when provided.');
    }
    if (options.nowMs !== undefined && (typeof options.nowMs !== 'number' || !Number.isFinite(options.nowMs) || options.nowMs <= 0)) {
      throw new TypeError('CRITICAL: options.nowMs must be a positive finite number.');
    }

    const toneOpts = options.nowMs !== undefined ? { nowMs: options.nowMs } : {};
    const isScratch = options.isScratch !== undefined ? options.isScratch : target.tier === 'SCRATCH';
    const progressTone = resolveSessionProgressTone(target, toneOpts);

    if (isScratch) {
      if (progressTone === 'stalled') return 'stalled';
      if (Boolean(target.isWorking) || isSessionResolvingMergeConflict(target)) return 'working';
      return 'neutral';
    }

    if (isSessionResolvingMergeConflict(target)) {
      return 'working';
    }

    if ((progressTone === 'healthy' || progressTone === 'completed') && Boolean(target.isWorking)) {
      return 'working';
    }
    return progressTone;
  }

  /**
   * Determines whether a session or Program HQ workspace section currently has
   * an open popover menu (Git dropdown, card/workspace overflow menu, or silence menu),
   * so parent containers can lift their CSS stacking context and force `opacity: 1`.
   *
   * @param {object} target - Session or Program HQ workspace entry object
   * @param {object} [cardOpts={}] - UI popover state (`openGitDropdownId`, `openOverflowMenuId`, `pendingGitIds`)
   * @returns {boolean}
   */
  function hasCardOpenPopover(target, cardOpts = {}) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) {
      throw new TypeError('CRITICAL: target must be a non-null plain object.');
    }
    if (!cardOpts || typeof cardOpts !== 'object' || Array.isArray(cardOpts)) {
      throw new TypeError('CRITICAL: cardOpts must be a non-null plain object.');
    }
    if (cardOpts.openGitDropdownId !== undefined && cardOpts.openGitDropdownId !== null && typeof cardOpts.openGitDropdownId !== 'string') {
      throw new TypeError('CRITICAL: cardOpts.openGitDropdownId must be a string, null, or undefined.');
    }
    if (cardOpts.openOverflowMenuId !== undefined && cardOpts.openOverflowMenuId !== null && typeof cardOpts.openOverflowMenuId !== 'string') {
      throw new TypeError('CRITICAL: cardOpts.openOverflowMenuId must be a string, null, or undefined.');
    }
    if (cardOpts.pendingGitIds !== undefined && cardOpts.pendingGitIds !== null && !(cardOpts.pendingGitIds instanceof Set)) {
      throw new TypeError('CRITICAL: cardOpts.pendingGitIds must be a Set when provided.');
    }

    const openGitId = typeof cardOpts.openGitDropdownId === 'string' ? cardOpts.openGitDropdownId : '';
    const openMenuId = typeof cardOpts.openOverflowMenuId === 'string' ? cardOpts.openOverflowMenuId : '';
    const pendingGitIds = cardOpts.pendingGitIds instanceof Set ? cardOpts.pendingGitIds : new Set();

    const sessionHasOpen = (sess) => {
      if (!sess || typeof sess !== 'object' || Array.isArray(sess)) return false;
      const cid = typeof sess.conversationId === 'string' ? sess.conversationId.trim() : '';
      if (!cid) return false;
      if (openGitId && openGitId === cid && !pendingGitIds.has(cid)) {
        return true;
      }
      // Footer Issue chip popover (`issues:<cid>`)
      if (openGitId && openGitId === `issues:${cid}` && !pendingGitIds.has(openGitId)) {
        return true;
      }
      if (openMenuId && openMenuId === `sess:${cid}`) {
        return true;
      }
      if (openMenuId && openMenuId === `silence:${cid}`) {
        const cp = resolveSessionCheckpointStatus(sess);
        const isWaitingRaw = !sess.isWorking && (Boolean(sess.isWaitingForUser) || cp === 'WAITING_FOR_USER');
        if (isWaitingRaw) return true;
      }
      return false;
    };

    const isWorkspaceEntry = target.workspaceId !== undefined || target.board !== undefined || typeof target.reachable === 'boolean';
    if (isWorkspaceEntry) {
      const wsId = String(target.workspaceId || target.board?.workspace?.workspaceId || 'unknown').trim() || 'unknown';
      if (openMenuId && openMenuId === `ws:${wsId}`) {
        return true;
      }
      if (target.reachable && target.board && typeof target.board === 'object') {
        const atomics = Array.isArray(target.board.atomicProjects) ? target.board.atomicProjects : [];
        return atomics.some(sessionHasOpen);
      }
      return false;
    }

    return sessionHasOpen(target);
  }

  /**
   * Determines whether a worker session's progress bar is actively pulsing.
   * A session's progress bar pulses when actively executing (`isWorking: true`)
   * and in a healthy `IN_PROGRESS` state.
   * @param {object} sess
   * @param {{ hasGitError?: boolean, errorMessage?: string }} [options={}]
   * @returns {boolean}
   */
  function isSessionProgressPulsing(sess, options = {}) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    const hasGitError = Boolean(options.hasGitError || (typeof options.errorMessage === 'string' && options.errorMessage.trim()));
    if (isSessionResolvingMergeConflict(sess)) {
      return Boolean(sess.isWorking !== false);
    }
    if (hasGitError) {
      return false;
    }
    const progressTone = resolveSessionProgressTone(sess, options);
    return Boolean(sess.isWorking && (progressTone === 'healthy' || progressTone === 'completed'));
  }

  /**
   * Cleans redundant issue bracket tags from worker card display titles
   * when those issues are already surfaced via dedicated pills in the card footer.
   * Preserves full titles without tags, custom user titles, and trims trailing hyphens/colons.
   *
   * @param {string} rawTitle - Raw session or card title string
   * @param {{ stripIssue?: boolean, issue?: string|number|null, issues?: Array<string|number>|string|null }} [options={}]
   * @returns {string} Streamlined card display title
   */
  function formatCardDisplayTitle(rawTitle, options = {}) {
    if (typeof rawTitle !== 'string') {
      throw new TypeError('CRITICAL: rawTitle must be a string.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    let title = rawTitle.trim();
    if (!title) return '';

    const issueTokens = [];
    const collectIssueToken = (val) => {
      if (val === null || val === undefined) return;
      const str = String(val).trim();
      if (!str) return;
      for (const part of str.replace(/\]\s*\[/g, ' ').split(/[\s,;]+/)) {
        const cleaned = part.replace(/^\[+|\]+$/g, '').replace(/^#/i, '').trim();
        if (cleaned && !issueTokens.includes(cleaned)) {
          issueTokens.push(cleaned);
        }
      }
    };
    if (options.stripIssue) {
      if (Array.isArray(options.issues)) {
        options.issues.forEach(collectIssueToken);
      } else if (typeof options.issues === 'string') {
        collectIssueToken(options.issues);
      }
      collectIssueToken(options.issue);
    }

    const issuePattern = issueTokens.length > 0
      ? new RegExp(`^\\[(?:#|GH-|issue-)?(?:${issueTokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\]\\s*`, 'i')
      : null;

    let changed = true;
    while (changed) {
      changed = false;
      if (issuePattern && issuePattern.test(title)) {
        title = title.replace(issuePattern, '');
        changed = true;
      }
    }

    title = title.replace(/^[\s:–—-]+/, '').trim();
    return title || rawTitle.trim();
  }

  const KNOWN_LAUNCHER_BRACKET_PREFIXES = [
    'execution model preference',
    'worktree isolation',
    'solony',
    'sessionstart',
    'preinvocation'
  ];

  /**
   * Strips internal Solony/launcher scaffolding tags (`[Execution Model Preference: ...]`,
   * `[Worktree Isolation: ...]`, `[Solony ...]`, `[SessionStart ...]`, `[PreInvocation ...]`),
   * orphaned worktree commit/merge instructions, and trailing truncated/unclosed metadata prefixes.
   * @param {string} rawText
   * @returns {string}
   */
  function stripLauncherMetadata(rawText) {
    if (typeof rawText !== 'string') {
      throw new TypeError('CRITICAL: rawText must be a string.');
    }
    let clean = rawText.replace(
      /\[(?:Execution Model Preference|Worktree Isolation|Solony|SessionStart|PreInvocation)[^\]]*\]/gi,
      ' '
    );
    clean = clean.replace(
      /—\s*commit your changes to[^;\r\n]*(?:;\s*leave merging into main[^\r\n.\]]*\.?)?/gi,
      ' '
    );

    while (true) {
      const tailMatch = clean.match(/\s*\[([^\[\]]*)$/);
      if (!tailMatch) break;
      const rawInner = tailMatch[1];
      const hasEllipsis = /(?:…|\.{2,})\s*$/.test(rawInner);
      const probe = rawInner.replace(/(?:…|\.{2,})\s*$/, '').trim().toLowerCase();
      const matchesFullPrefix = probe.length > 0 && KNOWN_LAUNCHER_BRACKET_PREFIXES.some((prefix) => probe.startsWith(prefix));
      const matchesPartialPrefix = (
        (hasEllipsis && (probe === '' || KNOWN_LAUNCHER_BRACKET_PREFIXES.some((prefix) => prefix.startsWith(probe)))) ||
        (!hasEllipsis && probe.length >= 4 && KNOWN_LAUNCHER_BRACKET_PREFIXES.some((prefix) => prefix.startsWith(probe)))
      );
      if (!matchesFullPrefix && !matchesPartialPrefix) break;
      clean = clean.slice(0, tailMatch.index);
    }

    return clean.replace(/\s+/g, ' ').trim();
  }

  /**
   * Resolves the 1-2 line status/checkpoint narrative for a worker card.
   * Prioritizes `progress.fullReason` / `progress.reason`, falling back to `fullLastPrompt` / `lastPrompt`
   * or `fullSummary` / `summary` when distinct from the card title without truncating text.
   * Strips boilerplate launcher prompts, complete or truncated system metadata brackets, and duplicate title echoes.
   * @param {object} sess
   * @returns {string}
   */
  function resolveSessionNarrative(sess) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    const label = String(sess.title || sess.annotationTitle || sess.fullSummary || sess.summary || '').trim();
    const rawReason = (typeof sess.progress?.fullReason === 'string' && sess.progress.fullReason.trim())
      ? sess.progress.fullReason
      : sess.progress?.reason;
    const reason = typeof rawReason === 'string' ? stripLauncherMetadata(rawReason) : '';
    if (reason) return reason;

    const launcherPrefixRe = /^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing (?:GitHub Issues?\s+)?(?:\[[^\]]+\]\s*)*/i;

    const sanitizePrompt = (raw) => {
      if (!raw || typeof raw !== 'string') return '';
      let clean = stripLauncherMetadata(raw);
      if (!clean) return '';
      if (launcherPrefixRe.test(clean)) {
        const addlMatch = clean.match(/\bAdditional Instructions:\s*([\s\S]+)$/i);
        if (addlMatch) {
          return addlMatch[1].replace(/\s+/g, ' ').trim();
        }
        clean = clean.replace(launcherPrefixRe, '').trim();
      }
      clean = clean.replace(/^Additional Instructions:\s*/i, '').trim();
      return clean.replace(/\s+/g, ' ').trim();
    };

    const normalizeForCompare = (str) => {
      return String(str || '')
        .replace(/^(?:\[[^\]]+\]\s*|(?:#|GH-|issue-)?\d+\]\s*)+/gi, '')
        .replace(/(?:\s*\[(?:#|GH-|issue-)?\d+\])+\s*$/gi, '')
        .replace(/[^\w\s]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    };

    const normLabel = normalizeForCompare(label);

    const rawLastPrompt = (typeof sess.fullLastPrompt === 'string' && sess.fullLastPrompt.trim())
      ? sess.fullLastPrompt
      : sess.lastPrompt;
    const lastPrompt = typeof rawLastPrompt === 'string' ? rawLastPrompt.trim() : '';
    if (lastPrompt) {
      let cleanedPrompt = sanitizePrompt(lastPrompt);
      if (cleanedPrompt) {
        const normPrompt = normalizeForCompare(cleanedPrompt);
        if (normPrompt && normPrompt === normLabel) {
          cleanedPrompt = '';
        } else if (normLabel && normPrompt.startsWith(normLabel)) {
          const rawTitleClean = label
            .replace(/^(?:\[[^\]]+\]\s*|(?:#|GH-|issue-)?\d+\]\s*)+/gi, '')
            .replace(/(?:\s*\[(?:#|GH-|issue-)?\d+\])+\s*$/gi, '')
            .trim();
          if (rawTitleClean && cleanedPrompt.toLowerCase().startsWith(rawTitleClean.toLowerCase())) {
            cleanedPrompt = cleanedPrompt.slice(rawTitleClean.length).replace(/^[\s.:–—-]+/, '').trim();
          } else if (cleanedPrompt.toLowerCase().startsWith(label.toLowerCase())) {
            cleanedPrompt = cleanedPrompt.slice(label.length).replace(/^[\s.:–—-]+/, '').trim();
          } else {
            cleanedPrompt = '';
          }
          cleanedPrompt = cleanedPrompt.replace(/^Additional Instructions:\s*/i, '').trim();
        }
        if (cleanedPrompt) {
          return cleanedPrompt;
        }
      }
    }

    const rawSummary = (typeof sess.fullSummary === 'string' && sess.fullSummary.trim())
      ? sess.fullSummary
      : sess.summary;
    const summary = typeof rawSummary === 'string' ? sanitizePrompt(rawSummary) : '';
    if (summary) {
      const normSummary = normalizeForCompare(summary);
      if (normSummary && normSummary !== normLabel) {
        return summary;
      }
    }

    if (sess.isWorking === true && sess.lastEvent === 'Launched') {
      return 'Starting worker session…';
    }

    return '';
  }

  /**
   * Resolves live background archive & wrap-up step progress or failure feedback for `.card-narrative`.
   * Checks client-side live progress/error maps first, falling back to backend-persisted `sess.archiveWrapUp`.
   * @param {object} sess
   * @param {{
   *   isArchiving?: boolean,
   *   archiveProgressMap?: Map<string, object>|null,
   *   archiveActionErrors?: Map<string, string>|null
   * }} [options={}]
   * @returns {{ text: string, tooltipText: string, tone: 'archiving'|'error' } | null}
   */
  function resolveArchiveProgressNarrative(sess, options = {}) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    if (options.isArchiving !== undefined && typeof options.isArchiving !== 'boolean') {
      throw new TypeError('CRITICAL: options.isArchiving must be a boolean when provided.');
    }
    if (options.archiveProgressMap !== undefined && options.archiveProgressMap !== null && !(options.archiveProgressMap instanceof Map)) {
      throw new TypeError('CRITICAL: options.archiveProgressMap must be a Map when provided.');
    }
    if (options.archiveActionErrors !== undefined && options.archiveActionErrors !== null && !(options.archiveActionErrors instanceof Map)) {
      throw new TypeError('CRITICAL: options.archiveActionErrors must be a Map when provided.');
    }

    const convId = typeof sess.conversationId === 'string' ? sess.conversationId.trim() : '';
    const progressMap = options.archiveProgressMap instanceof Map ? options.archiveProgressMap : null;
    const errorsMap = options.archiveActionErrors instanceof Map ? options.archiveActionErrors : null;
    const backendWrapUp = (sess.archiveWrapUp && typeof sess.archiveWrapUp === 'object' && !Array.isArray(sess.archiveWrapUp))
      ? sess.archiveWrapUp
      : null;

    const formatWrapUpState = (raw) => {
      if (typeof raw === 'string') return raw.trim();
      if (!raw || typeof raw !== 'object') return '';
      if (typeof raw.message === 'string' && raw.message.trim()) return raw.message.trim();
      const completedList = Array.isArray(raw.completedSteps)
        ? raw.completedSteps.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
        : [];
      const idx = Number(raw.currentStepIndex) > 0 ? Math.floor(Number(raw.currentStepIndex)) : 1;
      const total = Number(raw.totalSteps) > 0 ? Math.floor(Number(raw.totalSteps)) : 1;
      if (typeof raw.error === 'string' && raw.error.trim()) {
        const cleanErr = raw.error.replace(/^CRITICAL:\s*/i, '').trim();
        const stepName = typeof raw.currentLabel === 'string'
          ? raw.currentLabel.replace(/…+$/, '').replace(/\.+$/, '').trim()
          : '';
        const scope = stepName ? ` (${idx}/${total} — ${stepName})` : '';
        const doneSuffix = completedList.length > 0 ? ` • Completed: ${completedList.join(', ')}` : '';
        return `⚠️ Wrap-up failed${scope}: ${cleanErr}${doneSuffix}`;
      }
      const label = (typeof raw.currentLabel === 'string' && raw.currentLabel.trim())
        ? raw.currentLabel.trim()
        : 'Archiving worker session…';
      return `${idx}/${total} - ${label}`;
    };

    const clientProgress = (convId && progressMap) ? progressMap.get(convId) : null;
    if (backendWrapUp && backendWrapUp.active === true) {
      const msg = formatWrapUpState(backendWrapUp) || 'Archiving worker session…';
      return { text: msg, tooltipText: msg, tone: 'archiving' };
    }

    if (isSessionResolvingMergeConflict(sess) || (backendWrapUp && backendWrapUp.status === 'RESOLVING_CONFLICT' && sess.isWorking !== false)) {
      const resolvingMsg = (backendWrapUp && backendWrapUp.status === 'RESOLVING_CONFLICT' && typeof backendWrapUp.message === 'string' && backendWrapUp.message.trim())
        ? backendWrapUp.message.trim()
        : MERGE_CONFLICT_RESOLVING_TEXT;
      return { text: resolvingMsg, tooltipText: resolvingMsg, tone: 'resolving' };
    }

    if (backendWrapUp && backendWrapUp.status === 'CONFLICT_RESOLVED' && backendWrapUp.autoResumePending === true) {
      const resumingMsg = (typeof backendWrapUp.message === 'string' && backendWrapUp.message.trim())
        ? backendWrapUp.message.trim()
        : MERGE_CONFLICT_RESOLVED_RESUMING_TEXT;
      return { text: resumingMsg, tooltipText: resumingMsg, tone: 'archiving' };
    }

    if (backendWrapUp && (backendWrapUp.status === 'CONFLICT_RESOLVED' || (backendWrapUp.status === 'RESOLVING_CONFLICT' && sess.isWorking === false))) {
      return null;
    }

    const backendHasError = Boolean(
      backendWrapUp &&
      backendWrapUp.active !== true &&
      typeof backendWrapUp.error === 'string' &&
      backendWrapUp.error.trim()
    );

    if (options.isArchiving === true && !(backendHasError && !clientProgress)) {
      const msg = (clientProgress && formatWrapUpState(clientProgress))
        || 'Archiving worker session…';
      return { text: msg, tooltipText: msg, tone: 'archiving' };
    }

    const clientErr = (convId && errorsMap) ? errorsMap.get(convId) : '';
    if (typeof clientErr === 'string' && clientErr.trim()) {
      const cleanClientErr = clientErr.trim();
      return { text: cleanClientErr, tooltipText: cleanClientErr, tone: 'error' };
    }

    if (backendHasError) {
      const errMsg = formatWrapUpState(backendWrapUp);
      return { text: errMsg, tooltipText: errMsg, tone: 'error' };
    }

    return null;
  }

  /**
   * Resolves a human-readable display label for a raw Antigravity model ID.
   * @param {string|null|undefined} modelId
   * @param {Array<{ id: string, label: string }>} [availableModels=[]]
   * @returns {string}
   */
  function formatModelDisplayLabel(modelId, availableModels = []) {
    if (modelId === null || modelId === undefined) return '';
    if (typeof modelId !== 'string') {
      throw new TypeError('CRITICAL: modelId must be a string, null, or undefined.');
    }
    if (!Array.isArray(availableModels)) {
      throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
    }
    const clean = modelId.trim();
    if (!clean || clean.toLowerCase() === 'default') return '';

    const lower = clean.toLowerCase();
    for (const item of availableModels) {
      if (item && typeof item.id === 'string' && item.id.trim().toLowerCase() === lower) {
        if (typeof item.label === 'string' && item.label.trim()) {
          return item.label.trim();
        }
      }
    }

    if (lower === 'gemini-pro-orchestrator') return 'Orchestrator (Carbon)';
    if (lower === 'openai/gpt-oss-120b-maas') return 'GPT-OSS 120B (Medium)';
    const orchMatch = clean.match(/^gemini-pro-orchestrator-([a-z0-9._-]+)$/i);
    if (orchMatch) {
      const variant = orchMatch[1]
        .split(/[-_]+/)
        .filter(Boolean)
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
        .join(' ');
      return `Orchestrator (${variant})`;
    }

    const tierMap = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
    const claudeMatch = clean.match(/^claude-([a-z]+)-(\d+)-(\d+)-(low|medium|high|xhigh|max)$/i);
    if (claudeMatch) {
      const family = claudeMatch[1].charAt(0).toUpperCase() + claudeMatch[1].slice(1).toLowerCase();
      const tier = tierMap[claudeMatch[4].toLowerCase()] || claudeMatch[4];
      return `Claude ${family} ${claudeMatch[2]}.${claudeMatch[3]} (${tier})`;
    }

    const geminiMatch = clean.match(/^gemini-([0-9.]+)-([a-z0-9-]+)-(low|medium|high|xhigh|max)$/i);
    if (geminiMatch) {
      const variant = geminiMatch[2]
        .split('-')
        .filter(Boolean)
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
        .join(' ');
      const tier = tierMap[geminiMatch[3].toLowerCase()] || geminiMatch[3];
      return `Gemini ${geminiMatch[1]} ${variant} (${tier})`;
    }

    const geminiUnversionedMatch = clean.match(/^gemini-([a-z][a-z0-9-]*)-(low|medium|high|xhigh|max)$/i);
    if (geminiUnversionedMatch) {
      const variant = geminiUnversionedMatch[1]
        .split('-')
        .filter(Boolean)
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
        .join(' ');
      const tier = tierMap[geminiUnversionedMatch[2].toLowerCase()] || geminiUnversionedMatch[2];
      return `Gemini ${variant} (${tier})`;
    }

    return clean;
  }

  /**
   * Resolves the hover tooltip text for `.card-inline-progress`, displaying the agent's
   * AI model when known alongside completion percentage.
   * @param {object} sess
   * @param {{ availableModels?: Array<{ id: string, label: string }> }} [options={}]
   * @returns {string}
   */
  function resolveProgressBarTooltip(sess, options = {}) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    if (options.availableModels !== undefined && !Array.isArray(options.availableModels)) {
      throw new TypeError('CRITICAL: options.availableModels must be an Array when provided.');
    }
    const progressPct = Math.max(0, Math.min(100, Number(sess.progress?.percent) || 0));
    const explicitLabel = typeof sess.modelLabel === 'string' ? sess.modelLabel.trim() : '';
    const modelLabel = explicitLabel || formatModelDisplayLabel(
      typeof sess.model === 'string' ? sess.model : '',
      options.availableModels || []
    );
    if (modelLabel) {
      return `Model: ${modelLabel} • ${progressPct}% complete`;
    }
    return `${progressPct}% complete`;
  }

  /**
   * Resolves the full untruncated hover tooltip text for `.card-narrative`.
   * @param {object} sess
   * @param {{
   *   isScratch?: boolean,
   *   isArchiving?: boolean,
   *   archiveProgressMap?: Map<string, object>|null,
   *   archiveActionErrors?: Map<string, string>|null
   * }} [options={}]
   * @returns {string}
   */
  function resolveSessionNarrativeTooltip(sess, options = {}) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    if (options.isScratch !== undefined && typeof options.isScratch !== 'boolean') {
      throw new TypeError('CRITICAL: options.isScratch must be a boolean when provided.');
    }
    const archiveNarrative = resolveArchiveProgressNarrative(sess, options);
    if (archiveNarrative) {
      return archiveNarrative.tooltipText || archiveNarrative.text;
    }
    if (options.isScratch === true) {
      return '';
    }
    return resolveSessionNarrative(sess);
  }

  /**
   * Escapes narrative text and highlights inline artifact/code filenames (e.g. `08_youtube_manifest.md`).
   * @param {string} narrative
   * @returns {string}
   */
  function formatNarrativeHtml(narrative) {
    if (typeof narrative !== 'string') {
      throw new TypeError('CRITICAL: narrative must be a string.');
    }
    const escaped = escapeHtml(narrative);
    if (!escaped) return '';
    return escaped.replace(/\b([A-Za-z0-9_.-]+\.(?:md|json|mjs|js|ts|py))\b/g, '<span class="narrative-file">$1</span>');
  }

  const CARDS_GITHUB_ALIAS_PREFIXES = new Set(['GH', 'ISSUE']);

  function parseIssueRefCardsUi(raw) {
    if (typeof raw === 'number') {
      if (!Number.isInteger(raw) || raw <= 0) return null;
      return { provider: 'github', key: `#${raw}`, attrId: String(raw), number: raw, prefix: null, isUrl: false };
    }
    if (typeof raw !== 'string') return null;
    const clean = raw.trim().replace(/^\[+|\]+$/g, '').trim();
    if (!clean) return null;
    const ghUrlMatch = clean.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/issues\/([1-9]\d*)\b/i);
    const ghNumMatch = ghUrlMatch ? [ghUrlMatch[0], ghUrlMatch[3]] : clean.match(/^(?:#|GH-|issue-)?([1-9]\d*)$/i);
    if (ghNumMatch) {
      const number = parseInt(ghNumMatch[1], 10);
      if (Number.isInteger(number) && number > 0) {
        return { provider: 'github', key: `#${number}`, attrId: String(number), number, prefix: null, isUrl: Boolean(ghUrlMatch) };
      }
    }
    const linUrlMatch = clean.match(/^https?:\/\/linear\.app\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)\b/i);
    const linKeyMatch = linUrlMatch || clean.match(/^([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)$/);
    if (linKeyMatch) {
      const prefix = linKeyMatch[1].toUpperCase();
      const number = parseInt(linKeyMatch[2], 10);
      if (!CARDS_GITHUB_ALIAS_PREFIXES.has(prefix) && Number.isInteger(number) && number > 0) {
        const key = `${prefix}-${number}`;
        return { provider: 'linear', key, attrId: key, number, prefix, isUrl: Boolean(linUrlMatch) };
      }
    }
    return null;
  }

  function resolveIssueIdentityUi(issue) {
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) return null;
    if (typeof issue.key === 'string' && issue.key.trim()) {
      const p = parseIssueRefCardsUi(issue.key);
      if (p) return p;
    }
    if (typeof issue.identifier === 'string' && issue.identifier.trim()) {
      const p = parseIssueRefCardsUi(issue.identifier);
      if (p) return p;
    }
    if (issue.number !== undefined && issue.number !== null) {
      const p = parseIssueRefCardsUi(typeof issue.number === 'number' ? issue.number : String(issue.number));
      if (p) return p;
    }
    return null;
  }

  function resolvePickerIssueTargetUi(issueIdOrNum) {
    if (typeof issueIdOrNum === 'number') {
      if (!Number.isInteger(issueIdOrNum) || issueIdOrNum <= 0) {
        throw new TypeError('CRITICAL: issueNumber must be a positive integer.');
      }
      return { key: `#${issueIdOrNum}`, attrId: String(issueIdOrNum) };
    }
    if (typeof issueIdOrNum === 'string') {
      const parsed = parseIssueRefCardsUi(issueIdOrNum);
      if (parsed) return { key: parsed.key, attrId: parsed.attrId };
    }
    throw new TypeError('CRITICAL: issueNumber must be a positive integer.');
  }

  function renderIssuePills(issues) {
    if (!Array.isArray(issues) || issues.length === 0) return '';
    return issues.map((iss) => {
      const idInfo = resolveIssueIdentityUi(iss);
      const displayKey = idInfo ? idInfo.key : `#${iss.number}`;
      const isBug = iss.type === 'bug';
      const isFeat = iss.type === 'feature';
      const isClosed = iss.state === 'CLOSED';
      const typeClass = isBug ? 'bug' : (isFeat ? 'feature' : 'task');
      const closedClass = isClosed ? ' is-closed' : '';
      const icon = isBug ? '🐞' : (isFeat ? '✨' : '📌');
      const stateLabel = isClosed ? ' [CLOSED]' : '';
      const rawTitle = (iss.title && iss.title !== displayKey) ? `: ${escapeHtml(iss.title)}` : '';
      const tooltip = `${icon} ${escapeHtml(displayKey)}${stateLabel}${rawTitle}`;
      const url = /^https?:\/\//i.test(iss.url || '') ? iss.url : `https://github.com/issues/${encodeURIComponent(iss.number)}`;
      return `<a class="issue-pill ${typeClass}${closedClass}" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" title="${tooltip}" onclick="event.stopPropagation()"><span class="issue-icon">${icon}</span>${escapeHtml(displayKey)}</a>`;
    }).join('');
  }

  /**
   * Renders a worker session's issue tag as a clickable issue link (GitHub `#N` or Linear `AXI-12`)
   * when an issue key or URL can be resolved, falling back to a plain pill if non-linkable.
   * @param {string|number} issueValue
   * @param {{ repoWebUrl?: string|null, issues?: Array<object> }} [options={}]
   * @returns {string}
   */
  function renderSessionIssueLink(issueValue, options = {}) {
    if (typeof issueValue !== 'string' && typeof issueValue !== 'number') {
      throw new TypeError('CRITICAL: issueValue must be a non-empty string or positive number.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    const rawStr = String(issueValue).trim();
    if (!rawStr) {
      throw new TypeError('CRITICAL: issueValue must be a non-empty string or positive number.');
    }

    const parsed = parseIssueRefCardsUi(rawStr);
    const displayLabel = parsed
      ? ((parsed.isUrl || /^\d+$/.test(rawStr) || parsed.provider === 'linear') ? parsed.key : rawStr)
      : rawStr;

    if (!parsed) {
      if (/^https?:\/\//i.test(rawStr)) {
        return `<a class="inline-pill inline-pill-link" href="${escapeHtml(rawStr)}" target="_blank" rel="noopener noreferrer" title="Open ${escapeHtml(rawStr)}" onclick="event.stopPropagation()">${escapeHtml(displayLabel)}</a>`;
      }
      return `<span class="inline-pill">${escapeHtml(rawStr)}</span>`;
    }

    const knownIssues = Array.isArray(options.issues) ? options.issues : [];
    const matchedIssue = knownIssues.find((i) => {
      const id = resolveIssueIdentityUi(i);
      return id && id.key === parsed.key;
    });
    const repoWebUrl = typeof options.repoWebUrl === 'string' && options.repoWebUrl.trim()
      ? options.repoWebUrl.trim().replace(/\/+$/, '')
      : '';

    let href = '';
    if (parsed.isUrl) {
      href = rawStr;
    } else if (matchedIssue && typeof matchedIssue.url === 'string' && /^https?:\/\//i.test(matchedIssue.url)) {
      href = matchedIssue.url;
    } else if (parsed.provider === 'github' && repoWebUrl && /^https?:\/\//i.test(repoWebUrl)) {
      href = `${repoWebUrl}/issues/${parsed.number}`;
    } else if (parsed.provider === 'github') {
      href = `https://github.com/issues/${parsed.number}`;
    }

    const titleSuffix = matchedIssue && matchedIssue.title && matchedIssue.title !== parsed.key
      ? `: ${matchedIssue.title}`
      : '';
    const isClosed = Boolean(matchedIssue && matchedIssue.state === 'CLOSED');
    const closedCls = isClosed ? ' is-closed' : '';
    const providerLabel = parsed.provider === 'linear' ? 'Linear issue' : 'GitHub issue';
    const tooltip = isClosed
      ? `Open ${providerLabel} ${parsed.key} [CLOSED]${titleSuffix}`
      : `Open ${providerLabel} ${parsed.key}${titleSuffix}`;

    if (!href) {
      if (!matchedIssue) {
        return `<span class="inline-pill">${escapeHtml(displayLabel)}</span>`;
      }
      return `<span class="inline-pill${closedCls}" title="${escapeHtml(tooltip)}">${escapeHtml(displayLabel)}</span>`;
    }
    return `<a class="inline-pill inline-pill-link${closedCls}" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(tooltip)}" onclick="event.stopPropagation()">${escapeHtml(displayLabel)}</a>`;
  }

  /**
   * Collects and deduplicates all GitHub/Linear issue identifiers/URLs attached to a session,
   * sorting GitHub issues ascending, then Linear keys naturally, while preserving URLs or opaque labels.
   *
   * @param {object} sess - Session payload containing `issues` and/or `issue`.
   * @returns {string[]} Normalized issue identifiers.
   */
  function resolveSessionIssues(sess) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (sess.issues !== undefined && sess.issues !== null && !Array.isArray(sess.issues)) {
      throw new TypeError('CRITICAL: sess.issues must be an Array when provided.');
    }

    const numericMap = new Map();
    const linearMap = new Map();
    const opaqueList = [];
    const seenOpaque = new Set();

    const addEntry = (entry) => {
      if (entry === null || entry === undefined) return;
      if (typeof entry === 'number') {
        if (Number.isInteger(entry) && entry > 0 && !numericMap.has(entry)) {
          numericMap.set(entry, `#${entry}`);
        }
        return;
      }
      if (typeof entry !== 'string') return;
      const raw = entry.trim();
      if (!raw) return;

      const parts = raw.replace(/\]\s*\[/g, ' ').split(/[\s,;]+/).filter(Boolean);
      for (const part of parts) {
        const token = part.replace(/^\[+|\]+$/g, '').trim();
        if (!token) continue;
        const parsed = parseIssueRefCardsUi(token);
        if (parsed) {
          if (parsed.provider === 'github') {
            if (!numericMap.has(parsed.number) || parsed.isUrl) {
              numericMap.set(parsed.number, parsed.isUrl ? token : `#${parsed.number}`);
            }
            continue;
          }
          if (parsed.provider === 'linear') {
            if (!linearMap.has(parsed.key) || parsed.isUrl) {
              linearMap.set(parsed.key, { parsed, display: parsed.isUrl ? token : parsed.key });
            }
            continue;
          }
        }
        const key = token.toLowerCase();
        if (!seenOpaque.has(key)) {
          seenOpaque.add(key);
          opaqueList.push(token);
        }
      }
    };

    if (Array.isArray(sess.issues)) {
      sess.issues.forEach(addEntry);
    }
    if (sess.issue !== undefined && sess.issue !== null) {
      addEntry(sess.issue);
    }

    const sortedNumeric = Array.from(numericMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map((pair) => pair[1]);
    const sortedLinear = Array.from(linearMap.values())
      .sort((a, b) => (a.parsed.prefix !== b.parsed.prefix
        ? (a.parsed.prefix < b.parsed.prefix ? -1 : 1)
        : a.parsed.number - b.parsed.number))
      .map((entry) => entry.display);
    return [...sortedNumeric, ...sortedLinear, ...opaqueList];
  }

  /**
   * Renders inline issue badge links for every issue linked to a worker session.
   *
   * @param {object} sess - Session payload containing `issues` and/or `issue`.
   * @param {{ repoWebUrl?: string|null, issues?: Array<object> }} [options={}]
   * @returns {string} HTML string of issue pill links (empty string when unlinked).
   */
  function renderSessionIssueLinks(sess, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    const resolved = resolveSessionIssues(sess);
    if (resolved.length === 0) return '';
    return resolved.map((issueVal) => renderSessionIssueLink(issueVal, options)).join('');
  }

  /**
   * Formats the hover tooltip for a session's artifacts pill (`Artifacts (N):\n• <doc>`).
   * @param {number} artifactCount
   * @param {Array<string|object>} [artifacts=[]]
   * @returns {string}
   */
  function formatArtifactsTooltip(artifactCount, artifacts = []) {
    if (typeof artifactCount !== 'number' || !Number.isInteger(artifactCount) || artifactCount < 0) {
      throw new TypeError('CRITICAL: artifactCount must be a non-negative integer.');
    }
    if (artifacts !== undefined && artifacts !== null && !Array.isArray(artifacts)) {
      throw new TypeError('CRITICAL: artifacts must be an Array when provided.');
    }
    const names = [];
    for (const item of artifacts || []) {
      if (typeof item === 'string' && item.trim()) {
        names.push(item.trim());
      } else if (item && typeof item === 'object') {
        const name = typeof item.name === 'string' && item.name.trim()
          ? item.name.trim()
          : (typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '');
        if (name) names.push(name);
      }
    }
    const effectiveCount = artifactCount > 0 ? artifactCount : names.length;
    if (names.length === 0) {
      return `Artifacts (${effectiveCount})`;
    }
    return `Artifacts (${effectiveCount}):\n${names.map((n) => `• ${n}`).join('\n')}`;
  }

  /**
   * Formats an ISO date string into a compact or human-readable relative time string.
   * @param {string} isoStr - ISO 8601 date string
   * @param {{ compact?: boolean }} [options={}]
   * @returns {string}
   */
  function formatRelativeTime(isoStr, options = {}) {
    if (!isoStr || typeof isoStr !== 'string') return '';
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    const date = new Date(isoStr);
    if (Number.isNaN(date.getTime())) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    const compact = Boolean(options.compact);
    if (diffSec < 60) return compact ? 'now' : 'just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return compact ? `${diffMin}m` : `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return compact ? `${diffHr}h` : `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    return compact ? `${diffDays}d` : `${diffDays}d ago`;
  }

  function renderGitStatusPills(git, isScratch) {
    if (!git || typeof git !== 'object') throw new TypeError('CRITICAL: git must be a non-null object.');
    if (typeof isScratch !== 'boolean') throw new TypeError('CRITICAL: isScratch must be a boolean.');
    const uncommitted = Number(git.uncommittedFiles) || 0;
    const aheadCount = Number(git.aheadCount) || 0;
    const isMerged = Boolean(git.isMerged);
    const pills = [];
    if (isMerged) pills.push(`<span class="inline-pill pill-merged" title="Worktree branch has been merged into main">✓ Merged</span>`);
    else if (aheadCount > 0) pills.push(`<span class="inline-pill pill-ahead" title="${aheadCount} commit(s) ahead of main">↑${aheadCount} ahead</span>`);
    if (uncommitted > 0) pills.push(`<span class="inline-pill pill-dirty" title="${uncommitted} uncommitted file(s) in working tree">● ${uncommitted} uncommitted</span>`);
    else if (!isScratch) pills.push(`<span class="inline-pill pill-clean" title="Working tree clean (0 uncommitted files)">✓ Clean</span>`);
    return pills.join('');
  }

  /**
   * Computes a sensible default commit message for a worker session when committing dirty working tree changes.
   * @param {object} target Session object or Git metadata object
   * @returns {string}
   */
  function resolveDefaultCommitMessage(target) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) {
      throw new TypeError('CRITICAL: target must be a non-null plain object.');
    }
    const rawTitle = String(target.title || target.annotationTitle || target.summary || '')
      .replace(/^(?:\[[^\]]+\]\s*)+/, '')
      .trim();
    if (rawTitle) {
      return `feat: update ${rawTitle}`;
    }
    return 'feat: update deliverables';
  }

  const VALID_UI_GIT_ERROR_CODES = new Set([
    'MERGE_CONFLICT',
    'RESOLVING_MERGE_CONFLICT',
    'DIRTY_CANONICAL_ROOT',
    'DIRTY_WORKER_WORKTREE',
    'WRONG_BASE_BRANCH',
    'ALREADY_MERGED',
    'NO_AHEAD_COMMITS',
    'NOT_FEATURE_BRANCH',
    'NO_BASE_BRANCH',
    'GIT_ERROR'
  ]);

  /**
   * Classifies a Git error string or structured error payload into an actionable UI error category.
   * @param {string | object} errorInput
   * @returns {{ code: string, message: string, overlappingFiles: string[], baseBranch: string | null, currentBranch: string | null }}
   */
  function classifyGitErrorForUi(errorInput) {
    if (
      errorInput === null ||
      errorInput === undefined ||
      Array.isArray(errorInput) ||
      (typeof errorInput !== 'string' && typeof errorInput !== 'object')
    ) {
      throw new TypeError('CRITICAL: errorInput must be a non-empty string or plain object.');
    }
    if (typeof errorInput === 'string' && !errorInput.trim()) {
      throw new TypeError('CRITICAL: errorInput string must be non-empty.');
    }

    let rawMessage = '';
    let explicitCode = '';
    let overlappingFiles = [];
    let baseBranch = null;
    let currentBranch = null;

    if (typeof errorInput === 'string') {
      const trimmed = errorInput.trim();
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            rawMessage = String(parsed.error || parsed.message || trimmed).trim();
            explicitCode = typeof parsed.errorCode === 'string' ? parsed.errorCode.trim() : (typeof parsed.code === 'string' ? parsed.code.trim() : '');
            if (Array.isArray(parsed.overlappingFiles)) overlappingFiles = parsed.overlappingFiles.filter((f) => typeof f === 'string');
            if (typeof parsed.baseBranch === 'string' && parsed.baseBranch.trim()) baseBranch = parsed.baseBranch.trim();
            if (typeof parsed.currentBranch === 'string' && parsed.currentBranch.trim()) currentBranch = parsed.currentBranch.trim();
          } else {
            rawMessage = trimmed;
          }
        } catch {
          rawMessage = trimmed;
        }
      } else {
        rawMessage = trimmed;
      }
    } else {
      const details = errorInput.details && typeof errorInput.details === 'object' ? errorInput.details : {};
      rawMessage = String(errorInput.error || errorInput.message || '').trim();
      if (!rawMessage) {
        throw new TypeError('CRITICAL: errorInput object must include a non-empty error or message.');
      }
      explicitCode = typeof errorInput.errorCode === 'string'
        ? errorInput.errorCode.trim()
        : (typeof errorInput.code === 'string' ? errorInput.code.trim() : '');
      const rawOverlap = Array.isArray(errorInput.overlappingFiles) ? errorInput.overlappingFiles : details.overlappingFiles;
      if (Array.isArray(rawOverlap)) overlappingFiles = rawOverlap.filter((f) => typeof f === 'string');
      const rawBase = errorInput.baseBranch || details.baseBranch;
      if (typeof rawBase === 'string' && rawBase.trim()) baseBranch = rawBase.trim();
      const rawCurrent = errorInput.currentBranch || details.currentBranch;
      if (typeof rawCurrent === 'string' && rawCurrent.trim()) currentBranch = rawCurrent.trim();
    }

    const message = rawMessage.replace(/^CRITICAL:\s*/i, '').trim();
    let code = VALID_UI_GIT_ERROR_CODES.has(explicitCode) ? explicitCode : '';

    if (!code) {
      if (/CONFLICT|merge conflict|Automatic merge failed|Merge of .* failed and was aborted/i.test(message)) {
        code = 'MERGE_CONFLICT';
      } else if (/canonical root .* has (?:\d+ )?uncommitted|overlapping incoming branch file|stashed canonical root changes/i.test(message)) {
        code = 'DIRTY_CANONICAL_ROOT';
      } else if (/Cannot merge branch .* because it has \d+ uncommitted file|Commit working tree changes first/i.test(message)) {
        code = 'DIRTY_WORKER_WORKTREE';
      } else if (/canonical root .* is currently checked out on/i.test(message)) {
        code = 'WRONG_BASE_BRANCH';
      } else if (/already merged/i.test(message)) {
        code = 'ALREADY_MERGED';
      } else if (/no new commits ahead/i.test(message)) {
        code = 'NO_AHEAD_COMMITS';
      } else if (/is not a feature branch/i.test(message)) {
        code = 'NOT_FEATURE_BRANCH';
      } else if (/Could not locate a base branch/i.test(message)) {
        code = 'NO_BASE_BRANCH';
      } else {
        code = 'GIT_ERROR';
      }
    }

    if (!baseBranch) {
      const baseMatch = message.match(/Cannot merge into '([^']+)'/i);
      if (baseMatch) baseBranch = baseMatch[1];
    }
    if (!currentBranch) {
      const curMatch = message.match(/currently checked out on '([^']+)'/i);
      if (curMatch) currentBranch = curMatch[1];
    }

    return {
      code,
      message,
      overlappingFiles,
      baseBranch,
      currentBranch
    };
  }

  /**
   * Resolves the SVG icon markup for a worker card's Git status chip, differentiating
   * active isolated Git worktrees (`worktree`) from the main/canonical repository (`canonical`).
   *
   * @param {object} target - Session object or Git metadata object
   * @returns {string} SVG markup string
   */
  function renderGitChipIcon(target) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) {
      throw new TypeError('CRITICAL: target must be a non-null plain object.');
    }
    const isSession = Boolean(target.conversationId || target.git);
    const git = isSession
      ? (target.git && typeof target.git === 'object' ? target.git : {})
      : target;
    const isLinkedWorktree = Boolean((isSession && target.isLinkedWorktree) || git.isLinkedWorktree);
    const worktreeCleaned = Boolean(git.worktreeCleaned || (isSession && target.worktreeCleaned));
    return (isLinkedWorktree && !worktreeCleaned) ? GIT_WORKTREE_SVG : GIT_BRANCH_SVG;
  }

  /**
   * Renders a single consolidated Git status chip combining branch name, merge/ahead state,
   * cleanliness, and an interactive dropdown for committing, merging, and worktree/branch cleanup.
   * @param {object} target Session object or Git metadata object
   * @param {{ isScratch?: boolean, isOpen?: boolean, compact?: boolean, isLoading?: boolean, loadingAction?: string, errorMessage?: string, errorCode?: string, errorDetails?: object | null }} [options={}]
   * @returns {string}
   */
  function renderGitStatusChip(target, options = {}) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) {
      throw new TypeError('CRITICAL: target must be a non-null object.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null object.');
    }
    const isScratch = options.isScratch !== undefined ? options.isScratch : false;
    if (typeof isScratch !== 'boolean') {
      throw new TypeError('CRITICAL: options.isScratch must be a boolean.');
    }
    const opensDown = options.opensDown !== undefined ? options.opensDown : false;
    if (typeof opensDown !== 'boolean') {
      throw new TypeError('CRITICAL: options.opensDown must be a boolean.');
    }
    if (options.errorCode !== undefined && typeof options.errorCode !== 'string') {
      throw new TypeError('CRITICAL: options.errorCode must be a string when provided.');
    }
    if (options.loadingAction !== undefined && options.loadingAction !== null && typeof options.loadingAction !== 'string') {
      throw new TypeError('CRITICAL: options.loadingAction must be a string when provided.');
    }
    if (options.isResolvingConflict !== undefined && typeof options.isResolvingConflict !== 'boolean') {
      throw new TypeError('CRITICAL: options.isResolvingConflict must be a boolean when provided.');
    }

    const isSession = Boolean(target.conversationId || target.git);
    const isResolvingConflict = options.isResolvingConflict !== undefined
      ? options.isResolvingConflict
      : (isSession && isSessionResolvingMergeConflict(target));
    const git = isSession ? (target.git && typeof target.git === 'object' ? target.git : { branch: 'main', uncommittedFiles: 0 }) : target;
    const convId = isSession && typeof target.conversationId === 'string' ? target.conversationId : '';
    const isLinkedWorktree = Boolean((isSession && target.isLinkedWorktree) || git.isLinkedWorktree);
    const worktreePath = isSession && typeof target.worktreePath === 'string' ? target.worktreePath : '';
    const rawBranch = git.branch || 'main';
    const uncommitted = Number(git.uncommittedFiles) || 0;
    const dirtyFiles = Array.isArray(git.dirtyFiles) ? git.dirtyFiles : [];
    const aheadCount = Number(git.aheadCount) || 0;
    const isMerged = Boolean(git.isMerged);
    const worktreeCleaned = Boolean(git.worktreeCleaned);
    const explicitCleanedBranch = (isSession && typeof target.cleanedBranch === 'string' && target.cleanedBranch.trim())
      ? target.cleanedBranch.trim()
      : (typeof git.cleanedBranch === 'string' && git.cleanedBranch.trim() ? git.cleanedBranch.trim() : '');
    const cleanedBranch = explicitCleanedBranch || (worktreeCleaned && !BASE_BRANCHES.has(rawBranch) ? rawBranch : '');
    const branch = (worktreeCleaned && !BASE_BRANCHES.has(rawBranch)) ? 'main' : rawBranch;
    const cleanedWorktreePath = isSession && typeof target.cleanedWorktreePath === 'string' ? target.cleanedWorktreePath : '';
    const isOpen = Boolean(options.isOpen);
    const isLoading = Boolean(options.isLoading);
    const loadingAction = isLoading
      ? ((typeof options.loadingAction === 'string' && options.loadingAction.trim())
        ? options.loadingAction.trim()
        : 'Git operation in progress...')
      : '';
    const errorMessage = typeof options.errorMessage === 'string' && options.errorMessage.trim()
      ? options.errorMessage.trim()
      : '';
    const explicitErrorCode = typeof options.errorCode === 'string' && options.errorCode.trim()
      ? options.errorCode.trim()
      : '';
    const classifiedError = errorMessage
      ? classifyGitErrorForUi(
          options.errorDetails && typeof options.errorDetails === 'object'
            ? { ...options.errorDetails, message: errorMessage, ...(explicitErrorCode ? { errorCode: explicitErrorCode } : {}) }
            : (explicitErrorCode ? { message: errorMessage, errorCode: explicitErrorCode } : errorMessage)
        )
      : null;

    const isBaseBranch = BASE_BRANCHES.has(branch);
    const unpushedCount = isBaseBranch ? Math.max(Number(git.unpushedCommits) || 0, aheadCount) : 0;
    const hasPreflightConflict = Boolean(!classifiedError && !worktreeCleaned && !isMerged && !isBaseBranch && aheadCount > 0 && git.hasMergeConflict);
    const conflictFiles = Array.isArray(git.conflictFiles) ? git.conflictFiles : [];

    const hasError = Boolean(errorMessage && !isResolvingConflict);
    const chipTone = isResolvingConflict
      ? 'tone-conflict'
      : (hasError
        ? 'tone-error'
        : (uncommitted > 0
          ? 'tone-dirty'
          : (hasPreflightConflict
            ? 'tone-conflict'
            : ((isMerged || worktreeCleaned) ? 'tone-merged' : ((aheadCount > 0 || unpushedCount > 0) ? 'tone-ahead' : 'tone-clean')))));

    const baseTooltip = worktreeCleaned
      ? `Git branch: ${branch}${cleanedBranch ? ` (pruned ${cleanedBranch})` : ''}`
      : (isLinkedWorktree && worktreePath ? `Isolated Git Worktree: ${worktreePath}` : `Git branch: ${branch}`);
    const conflictTooltip = hasPreflightConflict
      ? `Merge conflict detected with main${conflictFiles.length > 0 ? `: ${conflictFiles.join(', ')}` : ''}`
      : '';
    const tooltip = isLoading
      ? loadingAction
      : (isResolvingConflict ? GIT_RESOLVING_LOCK_TOOLTIP : (hasError ? `Git error: ${errorMessage}` : (conflictTooltip || baseTooltip)));

    const gitChipIconHtml = renderGitChipIcon(target);
    const pillLabelHtml = `<span class="git-chip-branch">${gitChipIconHtml}<span>Git</span></span>`;

    if (!convId) {
      return `<div class="git-chip-wrap"><span class="git-status-chip ${chipTone}${hasError ? ' has-error' : ''}" title="${escapeHtml(tooltip)}">${pillLabelHtml}</span></div>`;
    }

    const canMerge = !worktreeCleaned && !isMerged && !isBaseBranch && aheadCount > 0 && uncommitted === 0;
    const canCleanup = !worktreeCleaned && isMerged && uncommitted === 0 && (isLinkedWorktree || !isBaseBranch);

    let locationLabel = 'Canonical Root';
    if (worktreeCleaned) locationLabel = 'Worktree Pruned';
    else if (isLinkedWorktree) locationLabel = 'Isolated Worktree';

    let dirtyFilesHtml = '';
    if (uncommitted > 0 && dirtyFiles.length > 0) {
      const fileItemsHtml = dirtyFiles.slice(0, 15).map((df) => {
        const st = escapeHtml((df && df.status) ? df.status : 'M');
        const fp = escapeHtml((df && df.path) ? df.path : '');
        return `<li class="git-dirty-file-item"><code class="git-dirty-file-status">${st}</code><code class="git-dirty-file-path" title="${fp}">${fp}</code></li>`;
      }).join('');
      const moreCount = dirtyFiles.length - 15;
      const moreHtml = moreCount > 0 ? `<li class="git-dirty-file-more">+${moreCount} more file(s)</li>` : '';
      dirtyFilesHtml = `
        <details class="git-dirty-files-details">
          <summary class="git-dirty-files-summary">Review ${uncommitted} uncommitted file${uncommitted === 1 ? '' : 's'}</summary>
          <ul class="git-dirty-files-list">${fileItemsHtml}${moreHtml}</ul>
        </details>
      `;
    }

    const lockAttr = isResolvingConflict
      ? ` disabled title="${escapeHtml(GIT_RESOLVING_LOCK_TOOLTIP)}"`
      : '';
    const pushBranchLabel = branch === 'HEAD' ? 'main' : branch;
    const pushWord = unpushedCount === 1 ? 'commit' : 'commits';
    const pushBtnHtml = (isBaseBranch && unpushedCount > 0)
      ? `<button type="button" class="git-dropdown-action git-dropdown-push-btn" data-push-branch="${escapeHtml(convId)}"${lockAttr}>Push ${escapeHtml(pushBranchLabel)} to origin (${unpushedCount} ${pushWord})</button>`
      : '';

    let actionHtml = '';
    if (uncommitted > 0) {
      const defaultMsg = resolveDefaultCommitMessage(target);
      const fileWord = uncommitted === 1 ? '1 file' : `${uncommitted} files`;
      const secondaryHintHtml = !isBaseBranch && !isMerged && !worktreeCleaned
        ? `<button type="button" class="git-dropdown-action" disabled title="${escapeHtml(isResolvingConflict ? GIT_RESOLVING_LOCK_TOOLTIP : 'Working tree changes must be committed before merging into main')}">Merge into main (${uncommitted} uncommitted file(s))</button>`
        : '';
      actionHtml = `
        <div class="git-commit-workflow" data-git-commit-workflow="${escapeHtml(convId)}">
          ${dirtyFilesHtml}
          <input type="text" class="git-commit-input" data-commit-msg-input="${escapeHtml(convId)}" value="${escapeHtml(defaultMsg)}" placeholder="Commit message..." aria-label="Commit message"${lockAttr} />
          <button type="button" class="git-dropdown-action git-dropdown-commit-btn" data-commit-changes="${escapeHtml(convId)}"${lockAttr}>Commit changes (${fileWord})</button>
          ${pushBtnHtml}
          ${secondaryHintHtml}
        </div>
      `;
    } else if (isBaseBranch) {
      if (unpushedCount > 0) {
        actionHtml = pushBtnHtml;
      } else if (worktreeCleaned) {
        actionHtml = `<button type="button" class="git-dropdown-action is-cleaned" disabled>✓ Worktree &amp; branch cleaned</button>`;
      } else {
        actionHtml = `<button type="button" class="git-dropdown-action is-cleaned" disabled title="Working tree is clean on base branch">✓ Working tree clean (${escapeHtml(branch)})</button>`;
      }
    } else if (!isMerged) {
      if (canMerge) {
        const commitWord = aheadCount === 1 ? 'commit' : 'commits';
        actionHtml = `<button type="button" class="git-dropdown-action" data-merge-branch="${escapeHtml(convId)}"${lockAttr}>Merge into main (${aheadCount} ${commitWord})</button>`;
      } else {
        actionHtml = `<button type="button" class="git-dropdown-action" disabled title="${escapeHtml(isResolvingConflict ? GIT_RESOLVING_LOCK_TOOLTIP : 'Commit changes on this feature branch before merging into main')}">Merge into main (no new commits)</button>`;
      }
    } else if (canCleanup) {
      actionHtml = `<button type="button" class="git-dropdown-action" data-cleanup-worktree="${escapeHtml(convId)}"${lockAttr}>Prune worktree &amp; delete branch</button>`;
    } else {
      const reason = uncommitted > 0 ? `${uncommitted} uncommitted file(s)` : 'base branch active';
      actionHtml = `<button type="button" class="git-dropdown-action" disabled title="Requires clean working tree to prune worktree">Prune worktree (${escapeHtml(reason)})</button>`;
    }

    const cleanedTargetLabel = cleanedBranch || cleanedWorktreePath || 'pruned';
    const stateHead = isMerged ? '✓ Merged' : (isBaseBranch && unpushedCount > 0 ? `↑${unpushedCount} unpushed` : (aheadCount > 0 ? `↑${aheadCount} ahead` : 'Base'));
    const stateTail = uncommitted > 0 ? `● ${uncommitted} uncommitted` : '✓ Clean';
    const prunedUnpushedLabel = unpushedCount > 0 ? ` • ↑${unpushedCount} unpushed` : '';
    const prunedCleanLabel = uncommitted > 0 ? `● ${uncommitted} uncommitted` : 'Clean';
    const dropdownMetaHtml = worktreeCleaned
      ? `
            <div class="git-dropdown-row"><span>Active Checkout</span><code>${escapeHtml(branch)} (Canonical Root)</code></div>
            <div class="git-dropdown-row"><span>Cleaned Worktree</span><code>${escapeHtml(cleanedTargetLabel)}</code></div>
            <div class="git-dropdown-row"><span>State</span><span>Merged &amp; Pruned (✓ Pruned)${prunedUnpushedLabel} • ${prunedCleanLabel}</span></div>
      `
      : `
            <div class="git-dropdown-row"><span>Branch</span><code class="git-branch-copy" data-copy-branch="${escapeHtml(branch)}" title="Click to copy branch: ${escapeHtml(branch)}">${escapeHtml(branch)}</code></div>
            <div class="git-dropdown-row"><span>Checkout</span><span>${escapeHtml(locationLabel)}</span></div>
            <div class="git-dropdown-row"><span>State</span><span>${stateHead} • ${stateTail}</span></div>
      `;

    const effectiveOpen = isOpen && !isLoading;
    const rightIndicatorHtml = (isLoading || isResolvingConflict)
      ? LOADER_HTML
      : (hasError ? `<span class="git-chip-error-dot" aria-label="Git error"></span>` : '');

    let recoveryActionHtml = '';
    if (classifiedError && !isResolvingConflict) {
      if (classifiedError.code === 'MERGE_CONFLICT') {
        recoveryActionHtml = `<button type="button" class="git-dropdown-action git-dropdown-resolve-btn" data-resolve-conflict="${escapeHtml(convId)}">Ask Worker to Resolve &amp; Merge</button>`;
      } else if (classifiedError.code === 'DIRTY_WORKER_WORKTREE') {
        recoveryActionHtml = `<button type="button" class="git-dropdown-action git-dropdown-resolve-btn" data-resolve-conflict="${escapeHtml(convId)}" data-resolve-mode="commit_dirty">Ask Worker to Commit Changes</button>`;
      } else if (classifiedError.code === 'DIRTY_CANONICAL_ROOT') {
        recoveryActionHtml = `<button type="button" class="git-dropdown-action git-dropdown-resolve-btn" data-merge-stash-root="${escapeHtml(convId)}">Stash main changes &amp; Merge</button>`;
      } else if (classifiedError.code === 'WRONG_BASE_BRANCH') {
        const targetBase = classifiedError.baseBranch || 'main';
        recoveryActionHtml = `<button type="button" class="git-dropdown-action git-dropdown-resolve-btn" data-merge-checkout-base="${escapeHtml(convId)}">Switch root to ${escapeHtml(targetBase)} &amp; Merge</button>`;
      }
    }

    const preflightWarningHtml = hasPreflightConflict && !isResolvingConflict
      ? `<div class="git-dropdown-warning" role="status">Pre-flight: 3-way conflict with main${conflictFiles.length > 0 ? ` in ${escapeHtml(conflictFiles.slice(0, 3).join(', '))}${conflictFiles.length > 3 ? ` (+${conflictFiles.length - 3} more)` : ''}` : ''}</div><button type="button" class="git-dropdown-action git-dropdown-resolve-btn" data-resolve-conflict="${escapeHtml(convId)}">Ask Worker to Resolve &amp; Merge</button>`
      : '';

    const resolvingBannerHtml = isResolvingConflict
      ? `<div class="git-dropdown-resolving" data-git-resolving-banner="${escapeHtml(convId)}" role="status"><span class="git-loading-status-dot" aria-hidden="true"></span><span>${escapeHtml(MERGE_CONFLICT_RESOLVING_TEXT)}</span></div><button type="button" class="git-dropdown-action git-dropdown-resolve-btn" data-resolve-conflict="${escapeHtml(convId)}" disabled title="${escapeHtml(GIT_RESOLVING_LOCK_TOOLTIP)}">Ask Worker to Resolve &amp; Merge</button>`
      : '';

    const errorHtml = isResolvingConflict
      ? resolvingBannerHtml
      : (errorMessage
        ? `<div class="git-dropdown-error" role="alert">${escapeHtml(errorMessage)}</div>${recoveryActionHtml}`
        : preflightWarningHtml);
    const opensDownCls = opensDown ? ' opens-down' : '';
    const wrapTitleAttr = isLoading ? ` title="${escapeHtml(tooltip)}"` : '';
    const loadingStatusHtml = isLoading
      ? `<div class="git-loading-status${opensDownCls}" role="status" aria-live="polite"><span class="git-loading-status-dot" aria-hidden="true"></span><span>${escapeHtml(loadingAction)}</span></div>`
      : '';

    const chipTitleOrAriaAttr = isLoading
      ? ` title="${escapeHtml(tooltip)}"`
      : ` aria-label="${escapeHtml(tooltip)}"`;

    return `
      <div class="git-chip-wrap${effectiveOpen ? ' is-open' : ''}${opensDownCls}${isLoading ? ' is-loading' : ''}${isResolvingConflict ? ' is-resolving-conflict' : ''}${hasError ? ' has-error' : ''}" data-git-chip-wrap="${escapeHtml(convId)}"${wrapTitleAttr}>
        <button type="button" class="git-status-chip ${chipTone}${hasError ? ' has-error' : ''}${isLoading ? ' is-loading' : ''}${isResolvingConflict ? ' is-resolving-conflict' : ''}" data-git-chip-toggle="${escapeHtml(convId)}" ${isLoading ? 'disabled' : ''}${chipTitleOrAriaAttr}>
          ${pillLabelHtml}
          ${rightIndicatorHtml}
        </button>
        ${loadingStatusHtml}
        <div class="git-chip-dropdown${effectiveOpen ? '' : ' hidden'}${opensDownCls}" data-git-dropdown="${escapeHtml(convId)}">
          <div class="git-dropdown-meta">${dropdownMetaHtml}</div>
          ${errorHtml}
          ${actionHtml}
        </div>
      </div>
    `;
  }

  function renderSessionCard(s, isScratch, cardOpts = {}) {
    const label = s.title || s.annotationTitle || s.summary || `Session ${s.conversationId.slice(0, 8)}`;
    const relTime = formatRelativeTime(s.updatedAt);
    const openGitDropdownId = cardOpts && typeof cardOpts === 'object' ? cardOpts.openGitDropdownId : null;
    const openOverflowMenuId = cardOpts && typeof cardOpts === 'object' ? cardOpts.openOverflowMenuId : null;
    const pendingGitIds = cardOpts && cardOpts.pendingGitIds instanceof Set ? cardOpts.pendingGitIds : new Set();
    const pendingGitActions = cardOpts && cardOpts.pendingGitActions instanceof Map ? cardOpts.pendingGitActions : new Map();
    const pendingArchiveIds = cardOpts && cardOpts.pendingArchiveIds instanceof Set ? cardOpts.pendingArchiveIds : new Set();
    const gitActionErrors = cardOpts && cardOpts.gitActionErrors instanceof Map ? cardOpts.gitActionErrors : new Map();
    const archiveProgressMap = cardOpts && cardOpts.archiveProgressMap instanceof Map ? cardOpts.archiveProgressMap : new Map();
    const archiveActionErrors = cardOpts && cardOpts.archiveActionErrors instanceof Map ? cardOpts.archiveActionErrors : new Map();
    const hasMinimizedSet = Boolean(cardOpts && cardOpts.minimizedCardIds instanceof Set);
    const minimizedCardIds = hasMinimizedSet ? cardOpts.minimizedCardIds : new Set();
    const availableModels = cardOpts && Array.isArray(cardOpts.availableModels) ? cardOpts.availableModels : [];
    const isMinimized = hasMinimizedSet ? minimizedCardIds.has(s.conversationId) : Boolean(s.isMinimized);
    const isOpen = Boolean(openGitDropdownId && openGitDropdownId === s.conversationId);
    const isOverflowOpen = Boolean(openOverflowMenuId && openOverflowMenuId === `sess:${s.conversationId}`);
    const isGitLoading = pendingGitIds.has(s.conversationId);
    const gitLoadingAction = isGitLoading ? (pendingGitActions.get(s.conversationId) || '') : '';
    const isBackendArchiving = Boolean(s.archiveWrapUp && s.archiveWrapUp.active === true);
    const isArchiving = Boolean(pendingArchiveIds.has(s.conversationId) || isBackendArchiving);
    const rawGitErr = gitActionErrors.get(s.conversationId) || '';
    const gitErr = typeof rawGitErr === 'string' ? rawGitErr : (rawGitErr && typeof rawGitErr.message === 'string' ? rawGitErr.message : '');
    const gitErrCode = rawGitErr && typeof rawGitErr === 'object' && typeof rawGitErr.errorCode === 'string' ? rawGitErr.errorCode : '';
    const gitErrDetails = rawGitErr && typeof rawGitErr === 'object' ? rawGitErr : null;
    const gitChipHtml = renderGitStatusChip(s, { isScratch: Boolean(isScratch), isOpen, isLoading: isGitLoading, loadingAction: gitLoadingAction, errorMessage: gitErr, errorCode: gitErrCode, errorDetails: gitErrDetails });
    const isStale = isSessionStale(s);
    const artifactList = Array.isArray(s.artifacts)
      ? s.artifacts
      : (s.artifacts && typeof s.artifacts === 'object' ? Object.keys(s.artifacts).sort() : []);
    const resolvedArtifactCount = (typeof s.artifactCount === 'number' && s.artifactCount > 0)
      ? s.artifactCount
      : artifactList.length;
    const rawResolvingConflict = hasRawResolvingMergeConflictFlag(s);
    const isResolvingConflict = isSessionResolvingMergeConflict(s);
    const isAutoResumingWrapUp = Boolean(
      s.archiveWrapUp &&
      s.archiveWrapUp.status === 'CONFLICT_RESOLVED' &&
      s.archiveWrapUp.autoResumePending === true
    );
    const isArchiveDisabled = Boolean(s.isWorking || rawResolvingConflict || isBackendArchiving || isAutoResumingWrapUp);
    const progressPct = Math.max(0, Math.min(100, Number(s.progress?.percent) || 0));
    const checkpointStatus = resolveSessionCheckpointStatus(s);
    const progressTone = resolveSessionProgressTone(s);
    const archiveNarrative = resolveArchiveProgressNarrative(s, {
      isArchiving,
      archiveProgressMap,
      archiveActionErrors
    });
    const hasArchiveError = Boolean(archiveNarrative && archiveNarrative.tone === 'error');
    const isResolvingNarrative = Boolean(archiveNarrative && archiveNarrative.tone === 'resolving');
    const baseCardTone = resolveCardStatusTone(s, { isScratch: Boolean(isScratch) });
    const cardTone = hasArchiveError ? 'stalled' : baseCardTone;
    const cardHasPopover = hasCardOpenPopover(s, cardOpts && typeof cardOpts === 'object' ? cardOpts : {});
    const isStalled = progressTone === 'stalled' || hasArchiveError;
    const chatControlHtml = renderSessionChatControl(s, { openOverflowMenuId, isStalled });
    const isActiveProgress = isSessionProgressPulsing(s, { errorMessage: gitErr });
    const progressLabel = progressTone === 'completed' ? '100%' : `${progressPct}%`;
    const narrativeText = archiveNarrative
      ? archiveNarrative.text
      : (!isScratch ? resolveSessionNarrative(s) : '');
    const narrativeTooltip = resolveSessionNarrativeTooltip(s, {
      isScratch: Boolean(isScratch),
      isArchiving,
      archiveProgressMap,
      archiveActionErrors
    });
    const narrativeCls = archiveNarrative
      ? (archiveNarrative.tone === 'archiving'
          ? ' is-archiving-progress'
          : (archiveNarrative.tone === 'resolving' ? ' is-archiving-progress is-resolving-conflict' : ' is-stalled is-archive-error'))
      : (isStalled ? ' is-stalled' : '');
    const isArchivingNarrative = Boolean(archiveNarrative && (archiveNarrative.tone === 'archiving' || archiveNarrative.tone === 'resolving'));
    const narrativeBodyHtml = narrativeText ? formatNarrativeHtml(narrativeText) : '';
    const narrativeHtml = narrativeBodyHtml
      ? (isArchivingNarrative
          ? `<span class="archive-progress-spinner" aria-hidden="true">${ARCHIVE_SPINNER_SVG}</span><span class="archive-progress-text">${narrativeBodyHtml}</span>`
          : narrativeBodyHtml)
      : '';
    const progressBarTooltip = resolveProgressBarTooltip(s, { availableModels });
    const isConflictWrapUpPaused = Boolean(
      s.archiveWrapUp &&
      !isAutoResumingWrapUp &&
      (s.archiveWrapUp.status === 'RESOLVING_CONFLICT' || s.archiveWrapUp.status === 'CONFLICT_RESOLVED')
    );
    let archiveErrorActionsHtml = '';
    if (hasArchiveError) {
      archiveErrorActionsHtml = `<div class="card-archive-error-actions" data-archive-error-actions="${escapeHtml(s.conversationId)}"><button type="button" class="btn archive-retry-btn" data-retry-archive="${escapeHtml(s.conversationId)}"${isResolvingConflict ? ` disabled title="${escapeHtml(GIT_RESOLVING_LOCK_TOOLTIP)}"` : ' title="Review options and retry wrap-up"'}>Retry wrap-up</button><button type="button" class="btn btn-ghost archive-dismiss-btn" data-dismiss-archive-error="${escapeHtml(s.conversationId)}"${isResolvingConflict ? ' disabled' : ''} title="Dismiss wrap-up error">Dismiss</button></div>`;
    } else if (isConflictWrapUpPaused) {
      archiveErrorActionsHtml = isResolvingConflict
        ? `<div class="card-archive-error-actions is-resolving-conflict" data-archive-error-actions="${escapeHtml(s.conversationId)}"><button type="button" class="btn archive-retry-btn" data-retry-archive="${escapeHtml(s.conversationId)}" disabled title="${escapeHtml(GIT_RESOLVING_LOCK_TOOLTIP)}">Retry wrap-up</button></div>`
        : `<div class="card-archive-error-actions is-conflict-resolved" data-archive-error-actions="${escapeHtml(s.conversationId)}"><button type="button" class="btn archive-retry-btn is-ready" data-retry-archive="${escapeHtml(s.conversationId)}" title="Merge conflict resolved — retry wrap-up">Retry wrap-up</button><button type="button" class="btn btn-ghost archive-dismiss-btn" data-dismiss-archive-error="${escapeHtml(s.conversationId)}" title="Dismiss wrap-up notice">Dismiss</button></div>`;
    }

    const chipApi = requireChipPopovers();
    const sessIssues = resolveSessionIssues(s);
    const displayTitle = formatCardDisplayTitle(label, {
      stripIssue: sessIssues.length > 0,
      issue: s.issue,
      issues: sessIssues
    });

    const resolveChipState = (key) => {
      const rawErr = gitActionErrors.get(key) || '';
      return {
        isOpen: Boolean(openGitDropdownId && openGitDropdownId === key),
        isLoading: pendingGitIds.has(key),
        errorMessage: typeof rawErr === 'string' ? rawErr : (rawErr && typeof rawErr.message === 'string' ? rawErr.message : '')
      };
    };
    const issueChipHtml = chipApi.renderIssueChip(s.conversationId, sessIssues, {
      ...resolveChipState(chipApi.buildChipPopoverKey('issues', s.conversationId)),
      issues: cardOpts && Array.isArray(cardOpts.issues) ? cardOpts.issues : [],
      repoWebUrl: cardOpts && typeof cardOpts.repoWebUrl === 'string' ? cardOpts.repoWebUrl : null
    });

    return `
      <div class="project-card session-card ${(s.isWorking || isResolvingNarrative) ? 'is-working' : ''}${isStalled ? ' is-stalled' : ''}${isStale ? ' is-stale' : ''}${isArchiving ? ' is-archiving' : ''}${isResolvingConflict ? ' is-resolving-conflict' : ''}${isMinimized ? ' is-minimized' : ''}${cardHasPopover ? ' has-open-popover' : ''}" data-session-id="${escapeHtml(s.conversationId)}" data-tier="${isScratch ? 'SCRATCH' : 'ATOMIC'}" data-status-tone="${escapeHtml(cardTone)}" data-minimized="${isMinimized ? 'true' : 'false'}">
        <div class="card-header">
          <div class="card-header-left">
            ${!isScratch ? `
              <div class="card-inline-progress tone-${progressTone}${isActiveProgress ? ' is-active' : ''}" data-checkpoint-status="${checkpointStatus}" title="${escapeHtml(progressBarTooltip)}">
                ${isActiveProgress ? `<span class="card-progress-sparkle" aria-hidden="true">${getAiModelSvg()}</span>` : ''}<span class="card-progress-pct">${progressLabel}</span>
                <div class="card-progress-track"><div class="card-progress-fill" style="width:${progressPct}%"></div></div>
              </div>
            ` : ''}
            <div class="card-title-text" title="${escapeHtml(label)}">
              ${s.pinned ? PIN_SVG : ''}<span>${escapeHtml(displayTitle)}</span>
            </div>
          </div>
          <div class="card-top-actions">
            ${chatControlHtml}
            <div class="overflow-menu-wrap${isOverflowOpen ? ' is-open' : ''}" data-overflow-wrap="sess:${escapeHtml(s.conversationId)}">
              <button type="button" class="icon-btn overflow-btn${isOverflowOpen ? ' active' : ''}${isStalled ? ' is-stalled-btn' : ''}" data-overflow-toggle="sess:${escapeHtml(s.conversationId)}" aria-label="More worker actions"${isOverflowOpen ? '' : ' title="Worker actions"'}>⋯</button>
              <div class="overflow-menu-dropdown${isOverflowOpen ? '' : ' hidden'}" data-overflow-menu="sess:${escapeHtml(s.conversationId)}" role="menu">
                <button type="button" class="overflow-menu-item" role="menuitem" data-toggle-minimize-card="${escapeHtml(s.conversationId)}">${isMinimized ? MAXIMIZE_SVG : MINIMIZE_SVG}<span>${isMinimized ? 'Maximize card' : 'Minimize card'}</span></button>
                <button type="button" class="overflow-menu-item" role="menuitem" data-edit-session="${escapeHtml(s.conversationId)}">${EDIT_SVG}<span>Edit worker details</span></button>
                <button type="button" class="overflow-menu-item${isArchiveDisabled ? ' is-disabled' : ''}" role="menuitem" data-archive-session="${escapeHtml(s.conversationId)}"${isArchiveDisabled ? ` disabled aria-disabled="true" title="${escapeHtml(ARCHIVE_ACTIVE_WORKER_TOOLTIP)}"` : ''}><span>Archive / Close session</span></button>
                <button type="button" class="overflow-menu-item is-danger" role="menuitem" data-terminate-session="${escapeHtml(s.conversationId)}" data-archive-session="${escapeHtml(s.conversationId)}"><span>Terminate worker</span></button>
              </div>
            </div>
          </div>
        </div>
        ${narrativeHtml
          ? `<div class="card-narrative${narrativeCls}"${isArchivingNarrative ? ` data-progress-tone="${escapeHtml(progressTone)}"` : ''} title="${escapeHtml(narrativeTooltip || narrativeText)}">${narrativeHtml}</div>`
          : '<div class="card-narrative is-empty" aria-hidden="true"></div>'}
        ${archiveErrorActionsHtml}
        <div class="meta-row card-footer">
          <span class="card-meta-left">${relTime ? `${escapeHtml(relTime)} • ` : ''}<code>#${escapeHtml(s.conversationId.slice(0, 8))}</code></span>
          <div class="card-meta-right inline-controls-row">
            ${gitChipHtml}
            ${resolvedArtifactCount > 0 ? `<span class="inline-pill" title="${escapeHtml(formatArtifactsTooltip(resolvedArtifactCount, artifactList))}">${DOC_SVG} ${resolvedArtifactCount}</span>` : ''}
            ${issueChipHtml}
          </div>
        </div>
      </div>
    `;
  }

  function renderWorkspaceTabs(activeTab, counts) {
    if (activeTab !== 'issues' && activeTab !== 'workers') {
      throw new TypeError('CRITICAL: activeTab must be "issues" or "workers".');
    }
    if (!counts || typeof counts !== 'object' || Array.isArray(counts) || typeof counts.workersCount !== 'number' || Number.isNaN(counts.workersCount) || counts.workersCount < 0) {
      throw new TypeError('CRITICAL: counts must be an object with non-negative numeric workersCount.');
    }
    if (counts.issuesCount !== undefined && (typeof counts.issuesCount !== 'number' || Number.isNaN(counts.issuesCount) || counts.issuesCount < 0)) {
      throw new TypeError('CRITICAL: counts.issuesCount must be a non-negative number when provided.');
    }
    const issuesCount = typeof counts.issuesCount === 'number' ? counts.issuesCount : 0;
    const issuesActive = activeTab === 'issues' ? ' active' : '';
    const workersActive = activeTab === 'workers' ? ' active' : '';
    const workingIndicator = counts.hasActiveWorking ? LOADER_HTML : '';

    return `
      <nav class="workspace-tabs" role="tablist" aria-label="Workspace Views">
        <button class="tab-btn${issuesActive}" role="tab" aria-selected="${activeTab === 'issues'}" data-tab="issues">
          <span>Issues</span><span class="tab-count">${issuesCount}</span>
        </button>
        <button class="tab-btn${workersActive}" role="tab" aria-selected="${activeTab === 'workers'}" data-tab="workers">
          ${workingIndicator}<span>Workers</span><span class="tab-count">${counts.workersCount}</span>
        </button>
      </nav>
    `;
  }

  const ISSUE_LABEL_MODEL_RE = /^[a-z0-9](?:[a-z0-9._/@-]*[a-z0-9])?$/;
  const ISSUE_LABEL_WAVE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
  const ISSUE_LABEL_BUNDLE_RE = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
  const ISSUE_LABEL_PRIORITY_RE = /^P([0-4])$/i;
  const ISSUE_LABEL_PRIORITY_DIRECTIVE_RE = /^(?:priority:\s*)?(P[0-4])$/i;
  const ISSUE_PRIORITY_TITLES = {
    P0: 'Urgent',
    P1: 'High',
    P2: 'Medium',
    P3: 'Low',
    P4: 'Backlog'
  };
  const ISSUE_PRIORITY_UNSET_TITLE = 'No priority — click to set';
  const ISSUE_PRIORITY_PICKER_OPTIONS = Object.freeze([
    Object.freeze({ value: 'P0', label: 'P0', description: 'Urgent', cls: 'is-p0' }),
    Object.freeze({ value: 'P1', label: 'P1', description: 'High', cls: 'is-p1' }),
    Object.freeze({ value: 'P2', label: 'P2', description: 'Medium', cls: 'is-p2' }),
    Object.freeze({ value: 'P3', label: 'P3', description: 'Low', cls: 'is-p3' })
  ]);
  const EFFORT_TIER_ORDER = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
  const EFFORT_TIER_LABELS = Object.freeze({
    low: Object.freeze({ label: 'Low', shortLabel: 'Low' }),
    medium: Object.freeze({ label: 'Medium', shortLabel: 'Med' }),
    high: Object.freeze({ label: 'High', shortLabel: 'High' }),
    xhigh: Object.freeze({ label: 'XHigh', shortLabel: 'XHigh' }),
    max: Object.freeze({ label: 'Max', shortLabel: 'Max' })
  });
  const FALLBACK_MODEL_PICKER_OPTIONS = Object.freeze([
    Object.freeze({
      tag: 'neon',
      label: 'Gemini Neon',
      resolvedModelId: 'gemini-4-neon-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'neon-low', modelId: 'gemini-4-neon-low', fullLabel: 'Gemini Neon (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'neon-medium', modelId: 'gemini-4-neon-medium', fullLabel: 'Gemini Neon (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'neon-high', modelId: 'gemini-4-neon-high', fullLabel: 'Gemini Neon (High)' }),
        Object.freeze({ effort: 'xhigh', label: 'XHigh', shortLabel: 'XHigh', tag: 'neon-xhigh', modelId: 'gemini-4-neon-xhigh', fullLabel: 'Gemini Neon (XHigh)' })
      ])
    }),
    Object.freeze({
      tag: 'carbon',
      label: 'Gemini Carbon',
      resolvedModelId: 'gemini-4-carbon-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'carbon-low', modelId: 'gemini-4-carbon-low', fullLabel: 'Gemini Carbon (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'carbon-medium', modelId: 'gemini-4-carbon-medium', fullLabel: 'Gemini Carbon (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'carbon-high', modelId: 'gemini-4-carbon-high', fullLabel: 'Gemini Carbon (High)' })
      ])
    }),
    Object.freeze({
      tag: 'helium',
      label: 'Gemini Helium',
      resolvedModelId: 'gemini-helium-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'helium-low', modelId: 'gemini-helium-low', fullLabel: 'Gemini Helium (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'helium-medium', modelId: 'gemini-helium-medium', fullLabel: 'Gemini Helium (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'helium-high', modelId: 'gemini-helium-high', fullLabel: 'Gemini Helium (High)' }),
        Object.freeze({ effort: 'xhigh', label: 'XHigh', shortLabel: 'XHigh', tag: 'helium-xhigh', modelId: 'gemini-helium-xhigh', fullLabel: 'Gemini Helium (XHigh)' })
      ])
    }),
    Object.freeze({
      tag: 'hydrogen',
      label: 'Gemini Hydrogen',
      resolvedModelId: 'gemini-4-hydrogen-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'hydrogen-low', modelId: 'gemini-4-hydrogen-low', fullLabel: 'Gemini Hydrogen (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'hydrogen-medium', modelId: 'gemini-4-hydrogen-medium', fullLabel: 'Gemini Hydrogen (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'hydrogen-high', modelId: 'gemini-4-hydrogen-high', fullLabel: 'Gemini Hydrogen (High)' }),
        Object.freeze({ effort: 'xhigh', label: 'XHigh', shortLabel: 'XHigh', tag: 'hydrogen-xhigh', modelId: 'gemini-4-hydrogen-xhigh', fullLabel: 'Gemini Hydrogen (XHigh)' })
      ])
    }),
    Object.freeze({ tag: 'orchestrator-neon', label: 'Orchestrator (Neon)', resolvedModelId: 'gemini-pro-orchestrator-neon', tiers: Object.freeze([]) }),
    Object.freeze({ tag: 'orchestrator', label: 'Orchestrator (Carbon)', resolvedModelId: 'gemini-pro-orchestrator', tiers: Object.freeze([]) }),
    Object.freeze({
      tag: 'opus',
      label: 'Claude Opus 5.5',
      resolvedModelId: 'claude-opus-5-5-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'opus-low', modelId: 'claude-opus-5-5-low', fullLabel: 'Claude Opus 5.5 (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'opus-medium', modelId: 'claude-opus-5-5-medium', fullLabel: 'Claude Opus 5.5 (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'opus-high', modelId: 'claude-opus-5-5-high', fullLabel: 'Claude Opus 5.5 (High)' })
      ])
    }),
    Object.freeze({
      tag: 'sonnet',
      label: 'Claude Sonnet 5.5',
      resolvedModelId: 'claude-sonnet-5-5-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'sonnet-low', modelId: 'claude-sonnet-5-5-low', fullLabel: 'Claude Sonnet 5.5 (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'sonnet-medium', modelId: 'claude-sonnet-5-5-medium', fullLabel: 'Claude Sonnet 5.5 (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'sonnet-high', modelId: 'claude-sonnet-5-5-high', fullLabel: 'Claude Sonnet 5.5 (High)' })
      ])
    })
  ]);
  const REDUNDANT_TYPE_LABELS = new Set(['bug', 'enhancement', 'feature', 'feat']);

  function extractIssueLabelDirectivesUi(labels) {
    if (!Array.isArray(labels)) {
      return { recommendedModel: null, wave: null, bundle: null, priority: null, displayLabels: [] };
    }
    let recommendedModel = null;
    let wave = null;
    let bundle = null;
    let priority = null;
    const displayLabels = [];
    for (const raw of labels) {
      const name = typeof raw === 'string'
        ? raw.trim()
        : (raw && typeof raw.name === 'string' ? raw.name.trim() : '');
      if (!name) continue;
      const modelMatch = name.match(/^model:\s*(.+)$/i);
      if (modelMatch) {
        const candidate = modelMatch[1].trim().toLowerCase();
        if (ISSUE_LABEL_MODEL_RE.test(candidate)) recommendedModel = candidate;
        continue;
      }
      const waveMatch = name.match(/^wave:\s*(.+)$/i);
      if (waveMatch) {
        const candidate = waveMatch[1].trim();
        if (ISSUE_LABEL_WAVE_RE.test(candidate)) wave = candidate;
        continue;
      }
      const bundleMatch = name.match(/^bundle:\s*(.+)$/i);
      if (bundleMatch) {
        const candidate = bundleMatch[1].trim().toLowerCase();
        if (ISSUE_LABEL_BUNDLE_RE.test(candidate)) bundle = candidate;
        continue;
      }
      if (/^(?:mode|exec):\s*.+$/i.test(name)) {
        continue;
      }
      const priorityMatch = name.match(ISSUE_LABEL_PRIORITY_DIRECTIVE_RE);
      if (priorityMatch) {
        const candidate = priorityMatch[1].toUpperCase();
        if (!priority || Number(candidate[1]) < Number(priority[1])) {
          priority = candidate;
        }
        continue;
      }
      displayLabels.push(name.toLowerCase());
    }
    return { recommendedModel, wave, bundle, priority, displayLabels };
  }

  /**
   * Resolves the effective `P0`–`P4` priority label on an issue.
   * For native-priority issues (e.g. Linear), native `issue.priority` / `linearPriority`
   * takes precedence over legacy `P0`–`P4` directive labels in `issue.labels` (and
   * `linearPriority === 0` or explicit `priority: null` clears priority to `null`).
   * @param {object|null|undefined} issue
   * @returns {'P0'|'P1'|'P2'|'P3'|'P4'|null}
   */
  function resolveEffectiveIssuePriority(issue) {
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) return null;
    const isNativePriority = issue.provider === 'linear'
      || issue.source === 'linear'
      || typeof issue.linearPriority === 'number'
      || resolveIssueIdentityUi(issue)?.provider === 'linear';

    if (isNativePriority) {
      if (typeof issue.linearPriority === 'number' && issue.linearPriority === 0) {
        return null;
      }
      if (typeof issue.priority === 'string' && ISSUE_LABEL_PRIORITY_RE.test(issue.priority.trim())) {
        return issue.priority.trim().toUpperCase();
      }
      if (issue.priority === null || typeof issue.linearPriority === 'number') {
        return null;
      }
      return extractIssueLabelDirectivesUi(issue.labels).priority;
    }

    if (typeof issue.priority === 'string' && ISSUE_LABEL_PRIORITY_RE.test(issue.priority.trim())) {
      return issue.priority.trim().toUpperCase();
    }
    const fromLabels = extractIssueLabelDirectivesUi(issue.labels).priority;
    if (fromLabels) return fromLabels;
    return null;
  }

  /**
   * Renders a severity-styled `P0`–`P4` priority badge for display left of the issue title.
   * Returns `''` when `priority` is null, undefined, or empty.
   * @param {string|null|undefined} priority
   * @returns {string}
   */
  function renderIssuePriorityBadge(priority) {
    if (priority === null || priority === undefined || priority === '') return '';
    if (typeof priority !== 'string') {
      throw new TypeError('CRITICAL: priority must be a string, null, or undefined.');
    }
    const match = priority.trim().match(ISSUE_LABEL_PRIORITY_DIRECTIVE_RE);
    if (!match) {
      throw new TypeError(`CRITICAL: priority '${priority}' must be one of P0, P1, P2, P3, P4.`);
    }
    const norm = match[1].toUpperCase();
    const cls = `is-${norm.toLowerCase()}`;
    const title = ISSUE_PRIORITY_TITLES[norm] || `Priority: ${norm}`;
    return `<span class="inline-pill issue-priority-badge ${cls}" data-issue-priority="${norm}" title="${escapeHtml(title)}">${norm}</span>`;
  }

  /**
   * Renders a clickable inline priority chip (`P0`–`P3`, legacy `P4`, or muted `P?` when unset)
   * with an optional inline popover menu (`P0 (Urgent)` .. `P3 (Low)` + `Clear (No priority)`).
   * @param {number} issueNumber
   * @param {string|null|undefined} priority
   * @param {{ isOpen?: boolean, isPending?: boolean }} [opts={}]
   * @returns {string}
   */
  function renderIssuePriorityPicker(issueNumber, priority, opts = {}) {
    const target = resolvePickerIssueTargetUi(issueNumber);
    const attrId = target.attrId;
    const issueKey = target.key;
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    let norm = '';
    if (priority !== null && priority !== undefined && priority !== '') {
      if (typeof priority !== 'string') {
        throw new TypeError('CRITICAL: priority must be a string, null, or undefined.');
      }
      const match = priority.trim().match(ISSUE_LABEL_PRIORITY_DIRECTIVE_RE);
      if (!match) {
        throw new TypeError(`CRITICAL: priority '${priority}' must be one of P0, P1, P2, P3, P4.`);
      }
      norm = match[1].toUpperCase();
    }

    const isPending = Boolean(opts.isPending);
    const isOpen = Boolean(opts.isOpen) && !isPending;
    const cls = norm ? `is-${norm.toLowerCase()}` : 'is-unset';
    const labelText = norm || 'P?';
    const tooltip = norm ? (ISSUE_PRIORITY_TITLES[norm] || norm) : ISSUE_PRIORITY_UNSET_TITLE;
    const triggerTitle = isPending ? `Updating priority for ${issueKey}…` : tooltip;
    const ariaLabel = norm
      ? `Priority ${norm} (${tooltip}) — click to change`
      : ISSUE_PRIORITY_UNSET_TITLE;

    let menuHtml = '';
    if (isOpen) {
      const optionRows = ISSUE_PRIORITY_PICKER_OPTIONS.map((opt) => {
        const isSelected = norm === opt.value;
        return `
          <button type="button" class="issue-inline-picker-option${isSelected ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${isSelected ? 'true' : 'false'}" data-issue-priority-set="${escapeHtml(attrId)}" data-priority-value="${opt.value}">
            <span class="inline-pill issue-priority-badge ${opt.cls}">${opt.label}</span>
            <span class="issue-picker-option-label">${escapeHtml(opt.description)}</span>
            <span class="issue-picker-check" aria-hidden="true">${isSelected ? '✓' : ''}</span>
          </button>
        `;
      }).join('');
      const isClearSelected = !norm;
      menuHtml = `
        <div class="issue-inline-picker-menu issue-priority-menu" data-issue-picker-menu="priority:${escapeHtml(attrId)}" role="menu" aria-label="Set priority for ${escapeHtml(issueKey)}">
          ${optionRows}
          <div class="issue-inline-picker-divider" role="separator"></div>
          <button type="button" class="issue-inline-picker-option is-clear${isClearSelected ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${isClearSelected ? 'true' : 'false'}" data-issue-priority-set="${escapeHtml(attrId)}" data-priority-value="">
            <span class="inline-pill issue-priority-badge is-unset">P?</span>
            <span class="issue-picker-option-label">Clear (No priority)</span>
            <span class="issue-picker-check" aria-hidden="true">${isClearSelected ? '✓' : ''}</span>
          </button>
        </div>
      `;
    }

    return `
      <span class="issue-inline-picker-wrap issue-priority-picker-wrap${isOpen ? ' is-open' : ''}${isPending ? ' is-loading' : ''}" data-issue-picker-wrap="priority:${escapeHtml(attrId)}">
        <button type="button" class="inline-pill issue-priority-badge issue-priority-btn ${cls}${isPending ? ' is-loading' : ''}" data-issue-priority="${norm}" data-issue-priority-toggle="${escapeHtml(attrId)}"${isOpen ? '' : ` title="${escapeHtml(triggerTitle)}"`} aria-haspopup="menu" aria-expanded="${isOpen ? 'true' : 'false'}" aria-label="${escapeHtml(ariaLabel)}" ${isPending ? 'disabled' : ''}>${labelText}</button>
        ${menuHtml}
      </span>
    `.trim();
  }

  /**
   * Builds canonical model tag options for the inline issue model picker from `availableModels`.
   * @param {Array<{ id: string, label?: string }>} [availableModels=[]]
   * @param {string|null|undefined} [currentModelTag=null]
   * @returns {Array<{ tag: string, label: string, resolvedModelId: string|null, isSelected: boolean }>}
   */
  function buildIssueModelPickerOptions(availableModels = [], currentModelTag = null) {
    if (!Array.isArray(availableModels)) {
      throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
    }
    if (currentModelTag !== null && currentModelTag !== undefined && typeof currentModelTag !== 'string') {
      throw new TypeError('CRITICAL: currentModelTag must be a string, null, or undefined.');
    }
    const rootObj = typeof window !== 'undefined' ? window : globalThis;
    if (rootObj.SolonyModelPicker && typeof rootObj.SolonyModelPicker.buildUnifiedModelGroups === 'function') {
      return rootObj.SolonyModelPicker.buildUnifiedModelGroups(availableModels, currentModelTag);
    }

    const cleanCurrent = typeof currentModelTag === 'string'
      ? currentModelTag.trim().toLowerCase().replace(/^model:\s*/i, '')
      : '';
    let currentResolvedId = null;
    if (cleanCurrent && rootObj.SolonyModals && typeof rootObj.SolonyModals.resolveModelIdForTag === 'function') {
      try {
        currentResolvedId = rootObj.SolonyModals.resolveModelIdForTag(
          cleanCurrent,
          availableModels.length > 0 ? availableModels : undefined
        );
      } catch {
        currentResolvedId = null;
      }
    }

    const rawEntries = [];
    const entryByTag = new Map();
    const stripEffortSuffix = (lbl) => String(lbl || '').replace(/\s*\((Low|Medium|High|XHigh|Max)\)\s*$/i, '').trim();

    for (const m of availableModels) {
      if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id.trim()) continue;
      const id = m.id.trim();
      const lower = id.toLowerCase();
      const rawLabel = typeof m.label === 'string' && m.label.trim() ? m.label.trim() : formatModelDisplayLabel(id, availableModels);
      let tag = '';
      let displayLabel = '';
      let effort = null;

      if (lower === 'gemini-pro-orchestrator') {
        tag = 'orchestrator';
        displayLabel = rawLabel || 'Orchestrator (Carbon)';
      } else {
        const orchMatch = lower.match(/^gemini-pro-orchestrator-([a-z0-9._-]+)$/);
        const claudeMatch = lower.match(/^claude-([a-z]+)-\d+-\d+-(low|medium|high|xhigh|max)$/);
        const geminiVersionedMatch = lower.match(/^gemini-[0-9.]+-([a-z0-9-]+)-(low|medium|high|xhigh|max)$/);
        const geminiUnversionedMatch = lower.match(/^gemini-([a-z][a-z0-9-]*)-(low|medium|high|xhigh|max)$/);
        if (orchMatch) {
          tag = `orchestrator-${orchMatch[1]}`;
          displayLabel = rawLabel || `Orchestrator (${orchMatch[1]})`;
        } else if (lower.includes('gpt-oss')) {
          tag = 'gpt-oss';
          displayLabel = stripEffortSuffix(rawLabel) || 'GPT-OSS 120B';
        } else if (claudeMatch) {
          tag = claudeMatch[1];
          effort = claudeMatch[2];
          displayLabel = stripEffortSuffix(rawLabel) || `Claude ${tag.charAt(0).toUpperCase()}${tag.slice(1)}`;
        } else if (geminiVersionedMatch) {
          tag = geminiVersionedMatch[1];
          effort = geminiVersionedMatch[2];
          displayLabel = stripEffortSuffix(rawLabel) || `Gemini ${tag.charAt(0).toUpperCase()}${tag.slice(1)}`;
        } else if (geminiUnversionedMatch) {
          tag = geminiUnversionedMatch[1];
          effort = geminiUnversionedMatch[2];
          displayLabel = stripEffortSuffix(rawLabel) || `Gemini ${tag.charAt(0).toUpperCase()}${tag.slice(1)}`;
        } else {
          tag = lower;
          displayLabel = stripEffortSuffix(rawLabel) || id;
        }
      }

      if (!tag) continue;
      let group = entryByTag.get(tag);
      if (!group) {
        let resolvedId = id;
        if (rootObj.SolonyModals && typeof rootObj.SolonyModals.resolveModelIdForTag === 'function') {
          try {
            resolvedId = rootObj.SolonyModals.resolveModelIdForTag(tag, availableModels) || id;
          } catch {
            resolvedId = id;
          }
        }
        group = { tag, label: displayLabel, resolvedModelId: resolvedId, tiers: [], _seenTiers: new Set() };
        entryByTag.set(tag, group);
        rawEntries.push(group);
      }

      if (effort && !group._seenTiers.has(effort)) {
        group._seenTiers.add(effort);
        const tierMeta = EFFORT_TIER_LABELS[effort] || { label: effort, shortLabel: effort };
        group.tiers.push({
          effort,
          label: tierMeta.label,
          shortLabel: tierMeta.shortLabel,
          tag: `${tag}-${effort}`,
          modelId: id,
          fullLabel: rawLabel || `${group.label} (${tierMeta.label})`
        });
      }
    }

    for (const entry of rawEntries) {
      delete entry._seenTiers;
      entry.tiers.sort((a, b) => {
        const ia = EFFORT_TIER_ORDER.indexOf(a.effort);
        const ib = EFFORT_TIER_ORDER.indexOf(b.effort);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
    }

    const baseList = rawEntries.length > 0
      ? rawEntries
      : FALLBACK_MODEL_PICKER_OPTIONS.map((item) => ({
          ...item,
          tiers: Array.isArray(item.tiers) ? item.tiers.map((t) => ({ ...t })) : []
        }));

    let matchedAny = false;
    const options = baseList.map((entry) => {
      let selectedTier = null;
      const tiers = (Array.isArray(entry.tiers) ? entry.tiers : []).map((t) => {
        const tierSelected = Boolean(cleanCurrent) && (
          t.tag.toLowerCase() === cleanCurrent
          || (Boolean(currentResolvedId) && t.modelId && t.modelId.toLowerCase() === currentResolvedId.toLowerCase())
        );
        if (tierSelected) {
          selectedTier = t.effort;
        }
        return { ...t, isSelected: tierSelected };
      });
      const isSelected = Boolean(cleanCurrent) && (
        Boolean(selectedTier)
        || entry.tag.toLowerCase() === cleanCurrent
        || (Boolean(currentResolvedId) && entry.resolvedModelId && entry.resolvedModelId.toLowerCase() === currentResolvedId.toLowerCase())
      );
      if (isSelected) matchedAny = true;
      return { ...entry, tiers, selectedTier, isSelected, isLegacy: false };
    });

    if (cleanCurrent && !matchedAny) {
      const customLabel = formatModelDisplayLabel(currentResolvedId || cleanCurrent, availableModels) || cleanCurrent;
      options.unshift({
        tag: cleanCurrent,
        label: customLabel,
        resolvedModelId: currentResolvedId || null,
        tiers: [],
        selectedTier: null,
        isSelected: true,
        isLegacy: true
      });
    }

    return options;
  }

  /**
   * Renders a clickable Spark AI model picker button for idle issue rows with an inline menu
   * populated from `availableModels` (with per-model thinking/effort tier pills) plus `Default / Clear`.
   * @param {number|string} issueNumber
   * @param {string|null|undefined} recommendedModel
   * @param {Array<{ id: string, label?: string }>} [availableModels=[]]
   * @param {{ isOpen?: boolean, isPending?: boolean }} [opts={}]
   * @returns {string}
   */
  function renderIssueModelPicker(issueNumber, recommendedModel, availableModels = [], opts = {}) {
    const target = resolvePickerIssueTargetUi(issueNumber);
    const attrId = target.attrId;
    const issueKey = target.key;
    if (!Array.isArray(availableModels)) {
      throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }

    const isPending = Boolean(opts.isPending);
    const isOpen = Boolean(opts.isOpen) && !isPending;
    const cleanCurrent = typeof recommendedModel === 'string' && recommendedModel.trim()
      ? recommendedModel.trim().toLowerCase().replace(/^model:\s*/i, '')
      : '';
    const baseTooltip = resolveRecommendedModelTooltip(recommendedModel, availableModels) || 'Default model';
    const triggerTitle = isPending
      ? `Updating AI model for ${issueKey}…`
      : `${baseTooltip} — click to change`;
    const iconHtml = renderRecommendedModelIcon(recommendedModel, availableModels, {
      showDefault: true,
      isWorking: false
    });

    let menuHtml = '';
    if (isOpen) {
      const modelOptions = buildIssueModelPickerOptions(availableModels, cleanCurrent || null);
      const rootObj = typeof window !== 'undefined' ? window : globalThis;
      const isDefaultSelected = !cleanCurrent;
      if (rootObj.SolonyModelPicker && typeof rootObj.SolonyModelPicker.renderUnifiedModelMenuHtml === 'function') {
        menuHtml = rootObj.SolonyModelPicker.renderUnifiedModelMenuHtml(modelOptions, {
          surface: 'issue',
          issueAttrId: attrId,
          issueKey,
          isOpen: true,
          showClear: true,
          isClearSelected: isDefaultSelected
        });
      } else {
        const optionRows = modelOptions.map((opt) => {
          if (Array.isArray(opt.tiers) && opt.tiers.length > 0) {
            const tierPills = opt.tiers.map((tier) => `
              <button type="button" class="issue-model-tier-pill${tier.isSelected ? ' is-selected' : ''} sol-model-tier-pill" role="menuitemradio" aria-checked="${tier.isSelected ? 'true' : 'false'}" data-issue-model-set="${escapeHtml(attrId)}" data-model-tag="${escapeHtml(tier.tag)}" title="${escapeHtml(tier.fullLabel)}" aria-label="${escapeHtml(tier.fullLabel)}">${escapeHtml(tier.shortLabel)}</button>
            `).join('');
            return `
              <div class="issue-model-family-row${opt.isSelected ? ' is-selected' : ''} sol-model-family-row" role="group" aria-label="${escapeHtml(opt.label)}">
                <button type="button" class="issue-model-family-btn${opt.isSelected ? ' is-selected' : ''} sol-model-family-btn" role="menuitemradio" aria-checked="${opt.isSelected ? 'true' : 'false'}" data-issue-model-set="${escapeHtml(attrId)}" data-model-tag="${escapeHtml(opt.tag)}" title="${escapeHtml(opt.label)} (Default)">
                  <span class="issue-picker-option-label">${escapeHtml(opt.label)}</span>
                  <span class="issue-picker-check" aria-hidden="true">${opt.isSelected ? '✓' : ''}</span>
                </button>
                <div class="issue-model-tier-group sol-model-tier-group" role="presentation">${tierPills}</div>
              </div>
            `;
          }
          const badgeHtml = opt.isLegacy ? '<span class="sol-model-badge is-legacy">Legacy</span>' : '';
          return `
            <button type="button" class="issue-inline-picker-option sol-model-single-option${opt.isSelected ? ' is-selected' : ''}${opt.isLegacy ? ' is-legacy' : ''}" role="menuitemradio" aria-checked="${opt.isSelected ? 'true' : 'false'}" data-issue-model-set="${escapeHtml(attrId)}" data-model-tag="${escapeHtml(opt.tag)}">
              <span class="issue-picker-option-label">${escapeHtml(opt.label)}</span>
              ${badgeHtml}
              <span class="issue-picker-check" aria-hidden="true">${opt.isSelected ? '✓' : ''}</span>
            </button>
          `;
        }).join('');
        menuHtml = `
          <div class="issue-inline-picker-menu issue-model-menu sol-model-menu" data-issue-picker-menu="model:${escapeHtml(attrId)}" role="menu" aria-label="Set AI model for ${escapeHtml(issueKey)}">
            ${optionRows}
            <div class="issue-inline-picker-divider" role="separator"></div>
            <button type="button" class="issue-inline-picker-option is-clear${isDefaultSelected ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${isDefaultSelected ? 'true' : 'false'}" data-issue-model-set="${escapeHtml(attrId)}" data-model-tag="">
              <span class="issue-picker-option-label">Default / Clear</span>
              <span class="issue-picker-check" aria-hidden="true">${isDefaultSelected ? '✓' : ''}</span>
            </button>
          </div>
        `;
      }
    }

    return `
      <span class="issue-inline-picker-wrap issue-model-picker-wrap${isOpen ? ' is-open' : ''}${isPending ? ' is-loading' : ''}" data-issue-picker-wrap="model:${escapeHtml(attrId)}">
        <button type="button" class="issue-model-picker-btn${isPending ? ' is-loading' : ''}" data-issue-model-toggle="${escapeHtml(attrId)}"${isOpen ? '' : ` title="${escapeHtml(triggerTitle)}"`} aria-haspopup="menu" aria-expanded="${isOpen ? 'true' : 'false'}" aria-label="${escapeHtml(triggerTitle)}" ${isPending ? 'disabled' : ''}>${iconHtml}</button>
        ${menuHtml}
      </span>
    `.trim();
  }

  /**
   * Resolves the effective `bundle:<slug>` label or inline `[bundle:<slug>]` tag on a GitHub issue.
   * @param {object|null|undefined} issue
   * @returns {string|null}
   */
  function resolveEffectiveIssueBundle(issue) {
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) return null;
    const fromLabels = extractIssueLabelDirectivesUi(issue.labels).bundle;
    if (fromLabels) return fromLabels;
    if (typeof issue.bundle === 'string' && ISSUE_LABEL_BUNDLE_RE.test(issue.bundle.trim().toLowerCase())) {
      return issue.bundle.trim().toLowerCase();
    }
    if (typeof issue.title === 'string' && issue.title) {
      return extractInlineBundleTagUi(issue.title).bundle;
    }
    return null;
  }

  function rankModelComplexityUi(modelTag) {
    if (typeof modelTag !== 'string' || !modelTag.trim()) return 0;
    const clean = modelTag.trim().toLowerCase().replace(/^model:\s*/i, '').replace(/_/g, '-');
    if (!clean || clean === 'default') return 0;
    let effortBonus = 2;
    const effortMatch = clean.match(/-(low|medium|high|xhigh|max)$/);
    if (effortMatch) {
      const eff = effortMatch[1];
      effortBonus = eff === 'low' ? 1 : (eff === 'medium' ? 2 : (eff === 'high' ? 3 : (eff === 'xhigh' ? 4 : 5)));
    }
    let familyRank = 25;
    if (clean.includes('orchestrator')) familyRank = 75;
    else if (clean.includes('opus')) familyRank = 65;
    else if (clean.includes('carbon')) familyRank = 60;
    else if (clean.includes('argon')) familyRank = 50;
    else if (clean.includes('sonnet')) familyRank = 45;
    else if (clean.includes('helium')) familyRank = 40;
    else if (clean.includes('neon')) familyRank = 35;
    else if (clean.includes('gpt-oss')) familyRank = 30;
    else if (clean.includes('hydrogen')) familyRank = 20;
    else if (clean.includes('flash')) familyRank = 10;
    return familyRank + effortBonus;
  }

  function formatBundleDisplayTitle(bundleSlug) {
    return String(bundleSlug || '')
      .trim()
      .split(/[._-]+/)
      .filter(Boolean)
      .map((word) => (word.length <= 3 && /^(?:ui|api|cli|mcp|css|dom|git|pr|id|db|os|ux)$/i.test(word)
        ? word.toUpperCase()
        : `${word.charAt(0).toUpperCase()}${word.slice(1)}`))
      .join(' ') || String(bundleSlug || '').trim();
  }

  function formatBundleLaunchTitle(bundleSlug, openMembers) {
    const humanName = formatBundleDisplayTitle(bundleSlug);
    const ordered = [...openMembers].sort((a, b) => {
      const idA = resolveIssueIdentityUi(a);
      const idB = resolveIssueIdentityUi(b);
      if (idA && idB) {
        if (idA.provider !== idB.provider) return idA.provider === 'github' ? -1 : 1;
        if (idA.provider === 'linear' && idA.prefix !== idB.prefix) return idA.prefix < idB.prefix ? -1 : 1;
        if (idA.number !== idB.number) return idA.number - idB.number;
      }
      return (Number(a?.number) || 0) - (Number(b?.number) || 0);
    });
    const firstRaw = ordered[0] && typeof ordered[0].title === 'string'
      ? extractInlineBundleTagUi(ordered[0].title).cleanText
      : '';
    if (ordered.length === 1 && firstRaw) {
      return firstRaw;
    }
    const refs = ordered.map((m) => resolveIssueIdentityUi(m)?.key || `#${m.number}`).join(', ');
    return `Bundle ${humanName} (${refs})`;
  }

  /**
   * Promotes open sub-issues carrying `wave:*` or `bundle:*` labels out of their open parent
   * Epic's nested `subIssues` list into the top-level open/bundle pipeline when `Group by: Wave`
   * is active (#183). Preserves the parent's `subIssuesSummary` (e.g. `0/4`) and avoids
   * duplicating promoted children under the parent Epic, while leaving unwaved/unbundled
   * sub-issues nested normally.
   *
   * @param {Array<object>} openIssues
   * @param {Array<object>} [allIssues=openIssues]
   * @returns {{ openIssues: Array<object>, allIssues: Array<object> }}
   */
  function promoteActionableSubIssuesForWave(openIssues, allIssues = openIssues) {
    if (!Array.isArray(openIssues)) {
      throw new TypeError('CRITICAL: openIssues must be an Array.');
    }
    if (!Array.isArray(allIssues)) {
      throw new TypeError('CRITICAL: allIssues must be an Array when provided.');
    }
    const seenOpenKeys = new Set();
    for (let i = 0; i < openIssues.length; i += 1) {
      const iss = openIssues[i];
      if (!iss || typeof iss !== 'object' || Array.isArray(iss)) {
        throw new TypeError(`CRITICAL: openIssues[${i}] must be a non-null plain object.`);
      }
      const id = resolveIssueIdentityUi(iss);
      const key = id ? id.key : (Number.isInteger(Number(iss.number)) && Number(iss.number) > 0 ? `#${Number(iss.number)}` : '');
      if (key) seenOpenKeys.add(key);
    }

    const seenAllKeys = new Set();
    const outAll = [];
    for (const iss of allIssues) {
      if (!iss || typeof iss !== 'object' || Array.isArray(iss)) continue;
      const id = resolveIssueIdentityUi(iss);
      const key = id ? id.key : (Number.isInteger(Number(iss.number)) && Number(iss.number) > 0 ? `#${Number(iss.number)}` : '');
      if (key) {
        if (seenAllKeys.has(key)) continue;
        seenAllKeys.add(key);
      }
      outAll.push(iss);
    }

    const outOpen = [];
    for (const iss of openIssues) {
      const subs = Array.isArray(iss.subIssues) ? iss.subIssues : [];
      if (subs.length === 0) {
        outOpen.push(iss);
        continue;
      }

      const promoted = [];
      const remaining = [];
      for (const sub of subs) {
        if (!sub || typeof sub !== 'object' || Array.isArray(sub)) continue;
        const subClosed = String(sub.state || 'OPEN').toUpperCase() === 'CLOSED';
        const hasWaveOrBundle = Boolean(resolveEffectiveIssueWave(sub) || resolveEffectiveIssueBundle(sub));
        if (!subClosed && hasWaveOrBundle) {
          promoted.push(sub);
        } else {
          remaining.push(sub);
        }
      }

      if (promoted.length === 0) {
        outOpen.push(iss);
        continue;
      }

      const origTotal = subs.length;
      const origCompleted = subs.filter((s) => String(s?.state || 'OPEN').toUpperCase() === 'CLOSED').length;
      const origPct = origTotal > 0 ? Math.round((origCompleted / origTotal) * 100) : 0;
      const preservedSummary = iss.subIssuesSummary || {
        total: origTotal,
        completed: origCompleted,
        percent: origPct
      };

      outOpen.push({
        ...iss,
        subIssues: remaining,
        subIssuesSummary: preservedSummary
      });

      const parentId = resolveIssueIdentityUi(iss);
      const parentRef = {
        number: parentId ? parentId.number : (Number(iss.number) || 0),
        key: parentId ? parentId.key : `#${iss.number}`,
        title: typeof iss.title === 'string' ? iss.title.trim() : '',
        url: typeof iss.url === 'string' ? iss.url.trim() : ''
      };

      for (const sub of subs) {
        if (!sub || typeof sub !== 'object' || Array.isArray(sub)) continue;
        const subId = resolveIssueIdentityUi(sub);
        const subKey = subId ? subId.key : (Number.isInteger(Number(sub.number)) && Number(sub.number) > 0 ? `#${Number(sub.number)}` : '');
        if (subKey && !seenAllKeys.has(subKey)) {
          seenAllKeys.add(subKey);
          outAll.push(sub);
        }
      }

      for (const sub of promoted) {
        const subId = resolveIssueIdentityUi(sub);
        const subKey = subId ? subId.key : (Number.isInteger(Number(sub.number)) && Number(sub.number) > 0 ? `#${Number(sub.number)}` : '');
        if (subKey && seenOpenKeys.has(subKey)) continue;
        if (subKey) seenOpenKeys.add(subKey);
        outOpen.push({
          ...sub,
          parentIssueNumber: sub.parentIssueNumber || parentRef.number,
          ...(sub.parentIssueKey || parentRef.key ? { parentIssueKey: sub.parentIssueKey || parentRef.key } : {}),
          promotedFromParent: parentRef
        });
      }
    }

    return { openIssues: outOpen, allIssues: outAll };
  }

  /**
   * Groups open top-level GitHub issues sharing a `bundle:<slug>` label into collapsible
   * bundle group entries while leaving unbundled open issues in place.
   *
   * @param {Array<object>} openIssues
   * @param {Array<object>} [allIssues=openIssues]
   * @returns {Array<object>}
   */
  function groupOpenIssuesIntoBundles(openIssues, allIssues = openIssues) {
    if (!Array.isArray(openIssues)) {
      throw new TypeError('CRITICAL: openIssues must be an Array.');
    }
    if (!Array.isArray(allIssues)) {
      throw new TypeError('CRITICAL: allIssues must be an Array when provided.');
    }
    const openByBundle = new Map();
    for (let i = 0; i < openIssues.length; i += 1) {
      const iss = openIssues[i];
      if (!iss || typeof iss !== 'object' || Array.isArray(iss)) {
        throw new TypeError(`CRITICAL: openIssues[${i}] must be a non-null plain object.`);
      }
      const slug = resolveEffectiveIssueBundle(iss);
      if (!slug) continue;
      if (!openByBundle.has(slug)) openByBundle.set(slug, []);
      openByBundle.get(slug).push(iss);
    }
    if (openByBundle.size === 0) {
      return [...openIssues];
    }

    const allByBundle = new Map();
    for (const iss of allIssues) {
      if (!iss || typeof iss !== 'object' || Array.isArray(iss)) continue;
      const slug = resolveEffectiveIssueBundle(iss);
      if (!slug || !openByBundle.has(slug)) continue;
      if (!allByBundle.has(slug)) allByBundle.set(slug, []);
      allByBundle.get(slug).push(iss);
    }

    const emittedBundles = new Set();
    const out = [];
    for (const iss of openIssues) {
      const slug = resolveEffectiveIssueBundle(iss);
      if (!slug) {
        out.push(iss);
        continue;
      }
      if (emittedBundles.has(slug)) continue;
      emittedBundles.add(slug);

      const openMembers = openByBundle.get(slug) || [iss];
      const allMembers = allByBundle.get(slug) || openMembers;

      let effectiveWave = null;
      let bestModel = null;
      let bestModelRank = 0;
      const workerMap = new Map();
      let isAnyWorking = false;

      for (const m of openMembers) {
        const w = resolveEffectiveIssueWave(m);
        if (w && (effectiveWave === null || compareWaveValues(w, effectiveWave) < 0)) {
          effectiveWave = w;
        }
        const recModel = resolveEffectiveIssueRecommendedModel(m);
        if (recModel) {
          const rank = rankModelComplexityUi(recModel);
          if (rank > bestModelRank) {
            bestModelRank = rank;
            bestModel = recModel;
          }
        }
        if (m.isWorking) isAnyWorking = true;
        for (const ap of Array.isArray(m.activeAtomicProjects) ? m.activeAtomicProjects : []) {
          if (ap && ap.conversationId && !workerMap.has(ap.conversationId)) {
            workerMap.set(ap.conversationId, ap);
            if (ap.isWorking) isAnyWorking = true;
          }
        }
      }

      const completedCount = allMembers.filter((m) => String(m.state || 'OPEN').toUpperCase() === 'CLOSED').length;
      const totalCount = allMembers.length;
      const pctSum = allMembers.reduce((sum, m) => {
        const closed = String(m.state || 'OPEN').toUpperCase() === 'CLOSED';
        return sum + (closed ? 100 : Math.max(0, Math.min(100, Number(m.progress?.percent) || 0)));
      }, 0);
      const derivedPct = totalCount > 0 ? Math.round(pctSum / totalCount) : 0;

      out.push({
        isBundleGroup: true,
        bundle: slug,
        title: formatBundleDisplayTitle(slug),
        launchTitle: formatBundleLaunchTitle(slug, openMembers),
        state: 'OPEN',
        wave: effectiveWave,
        recommendedModel: bestModel,
        items: openMembers,
        allItems: allMembers,
        openIssueNumbers: openMembers
          .map((m) => Number(m.number))
          .filter((n) => Number.isInteger(n) && n > 0)
          .sort((a, b) => a - b),
        completedCount,
        totalCount,
        activeAtomicProjects: [...workerMap.values()],
        linkedCount: workerMap.size,
        isWorking: isAnyWorking,
        progress: { percent: derivedPct, source: 'DERIVED' }
      });
    }
    return out;
  }

  /**
   * Resolves the effective `wave:<N>` label value on a GitHub issue.
   * @param {object|null|undefined} issue
   * @returns {string|null}
   */
  function resolveEffectiveIssueWave(issue) {
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) return null;
    if (issue.wave !== undefined && issue.wave !== null && ISSUE_LABEL_WAVE_RE.test(String(issue.wave).trim())) {
      return String(issue.wave).trim();
    }
    const fromLabels = extractIssueLabelDirectivesUi(issue.labels).wave;
    if (fromLabels) return fromLabels;
    return null;
  }

  /**
   * Resolves the effective `model:<tag>` GitHub label on a GitHub issue.
   * @param {object|null|undefined} issue
   * @returns {string|null}
   */
  function resolveEffectiveIssueRecommendedModel(issue) {
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) return null;
    const fromLabels = extractIssueLabelDirectivesUi(issue.labels).recommendedModel;
    if (fromLabels) return fromLabels;
    if (typeof issue.recommendedModel === 'string' && ISSUE_LABEL_MODEL_RE.test(issue.recommendedModel.trim().toLowerCase())) {
      return issue.recommendedModel.trim().toLowerCase();
    }
    return null;
  }

  /**
   * Sorts GitHub issues naturally by `wave` (`1 < 1a < 2 < 10`), placing un-waved open issues
   * after waved open issues and `CLOSED` issues below open issues without mutating the input array.
   * @param {Array<object>} issues
   * @returns {Array<object>}
   */
  function sortIssuesByWave(issues) {
    if (!Array.isArray(issues)) {
      throw new TypeError('CRITICAL: issues must be an Array.');
    }
    for (let i = 0; i < issues.length; i += 1) {
      const entry = issues[i];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new TypeError(`CRITICAL: issues[${i}] must be a non-null plain object.`);
      }
    }
    return [...issues].sort((a, b) => {
      const aClosed = String(a.state || 'OPEN').toUpperCase() === 'CLOSED';
      const bClosed = String(b.state || 'OPEN').toUpperCase() === 'CLOSED';
      if (aClosed !== bClosed) return aClosed ? 1 : -1;
      if (aClosed && bClosed) return 0;
      return compareWaveValues(resolveEffectiveIssueWave(a), resolveEffectiveIssueWave(b));
    });
  }

  /**
   * Groups open/in-progress GitHub issues by their effective `wave:<N>` label / `[wave:<N>]` tag.
   * Returns `{ hasWaves: false, groups: [] }` when no open issues carry a wave tag.
   * @param {Array<object>} openIssues
   * @returns {{ hasWaves: boolean, groups: Array<{ wave: string|null, sectionKey: string, title: string, items: Array<object> }> }}
   */
  function groupOpenIssuesByWave(openIssues) {
    if (!Array.isArray(openIssues)) {
      throw new TypeError('CRITICAL: openIssues must be an Array.');
    }
    const buckets = new Map();
    let hasWaves = false;
    for (let i = 0; i < openIssues.length; i += 1) {
      const item = openIssues[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new TypeError(`CRITICAL: openIssues[${i}] must be a non-null plain object.`);
      }
      const wave = resolveEffectiveIssueWave(item);
      if (wave) hasWaves = true;
      const mapKey = wave || '__unassigned__';
      if (!buckets.has(mapKey)) {
        buckets.set(mapKey, { wave: wave || null, items: [] });
      }
      buckets.get(mapKey).items.push(item);
    }
    if (!hasWaves) {
      return { hasWaves: false, groups: [] };
    }
    const sortedEntries = Array.from(buckets.values()).sort((a, b) => compareWaveValues(a.wave, b.wave));
    const groups = sortedEntries.map((entry) => ({
      wave: entry.wave,
      sectionKey: entry.wave ? `wave-${entry.wave}` : 'wave-unassigned',
      title: entry.wave ? `Wave ${entry.wave}` : 'Unassigned',
      items: entry.items
    }));
    return { hasWaves: true, groups };
  }

  const ISSUE_PRIORITY_RANK_UI = Object.freeze({ P0: 0, P1: 1, P2: 2, P3: 3, P4: 4 });
  const ISSUE_PRIORITY_GROUP_DEFS = Object.freeze([
    Object.freeze({ key: 'P0', sectionKey: 'priority-p0', title: 'P0 · Urgent' }),
    Object.freeze({ key: 'P1', sectionKey: 'priority-p1', title: 'P1 · High' }),
    Object.freeze({ key: 'P2', sectionKey: 'priority-p2', title: 'P2 · Medium' }),
    Object.freeze({ key: 'P3', sectionKey: 'priority-p3', title: 'P3 · Low' }),
    Object.freeze({ key: 'P4', sectionKey: 'priority-p4', title: 'P4 · Backlog' }),
    Object.freeze({ key: null, sectionKey: 'priority-none', title: 'No Priority' })
  ]);
  const ISSUE_CREATED_GROUP_DEFS = Object.freeze([
    Object.freeze({ key: 'today', sectionKey: 'created-today', title: 'Today' }),
    Object.freeze({ key: 'week', sectionKey: 'created-week', title: 'This Week' }),
    Object.freeze({ key: 'month', sectionKey: 'created-month', title: 'This Month' }),
    Object.freeze({ key: 'older', sectionKey: 'created-older', title: 'Older' })
  ]);
  const ISSUE_CLOSED_RECENCY_GROUP_DEFS = Object.freeze([
    Object.freeze({ key: 'today', sectionKey: 'closed-today', title: 'Today' }),
    Object.freeze({ key: 'yesterday', sectionKey: 'closed-yesterday', title: 'Yesterday' }),
    Object.freeze({ key: 'last7days', sectionKey: 'closed-last-7-days', title: 'Last 7 Days' }),
    Object.freeze({ key: 'last30days', sectionKey: 'closed-last-30-days', title: 'Last 30 Days' }),
    Object.freeze({ key: 'older', sectionKey: 'closed-older', title: 'Older' })
  ]);
  const MS_PER_DAY_UI = 24 * 60 * 60 * 1000;

  function resolveEntryPriorityRankUi(entry) {
    if (!entry || typeof entry !== 'object') return 5;
    if (entry.isBundleGroup === true && Array.isArray(entry.items) && entry.items.length > 0) {
      let best = 5;
      for (const m of entry.items) {
        const r = resolveEntryPriorityRankUi(m);
        if (r < best) best = r;
      }
      return best;
    }
    const p = resolveEffectiveIssuePriority(entry);
    if (!p) return 5;
    return Object.prototype.hasOwnProperty.call(ISSUE_PRIORITY_RANK_UI, p) ? ISSUE_PRIORITY_RANK_UI[p] : 5;
  }

  function resolveEntryPriorityKeyUi(entry) {
    const rank = resolveEntryPriorityRankUi(entry);
    const keys = ['P0', 'P1', 'P2', 'P3', 'P4'];
    return rank >= 0 && rank < keys.length ? keys[rank] : null;
  }

  function resolveEntryNumberUi(entry) {
    if (!entry || typeof entry !== 'object') return 0;
    if (entry.isBundleGroup === true && Array.isArray(entry.openIssueNumbers) && entry.openIssueNumbers.length > 0) {
      return Number(entry.openIssueNumbers[0]) || 0;
    }
    return Number(entry.number) || 0;
  }

  function resolveEntryCreatedAtMsUi(entry, pickOldest = false) {
    if (!entry || typeof entry !== 'object') return null;
    if (entry.isBundleGroup === true && Array.isArray(entry.items) && entry.items.length > 0) {
      let chosen = null;
      for (const m of entry.items) {
        const ms = resolveEntryCreatedAtMsUi(m, pickOldest);
        if (ms === null) continue;
        if (chosen === null || (pickOldest ? ms < chosen : ms > chosen)) {
          chosen = ms;
        }
      }
      return chosen;
    }
    const raw = entry.createdAt ?? entry.created_at ?? null;
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const ms = Date.parse(raw.trim());
    return Number.isFinite(ms) ? ms : null;
  }

  function resolveEntryCreatedBucketUi(entry, nowMs = Date.now()) {
    const ms = resolveEntryCreatedAtMsUi(entry, false);
    if (ms === null) return 'older';
    const ageMs = nowMs - ms;
    if (ageMs <= MS_PER_DAY_UI) return 'today';
    if (ageMs <= 7 * MS_PER_DAY_UI) return 'week';
    if (ageMs <= 30 * MS_PER_DAY_UI) return 'month';
    return 'older';
  }

  /**
   * Returns a shallow-copied array of issue or bundle entries ordered by `orderBy`
   * (`'priority' | 'newest' | 'oldest' | 'number'`) (#150).
   *
   * @param {Array<object>} entries
   * @param {'priority'|'newest'|'oldest'|'number'} [orderBy='number']
   * @returns {Array<object>}
   */
  function sortIssueEntriesByOrder(entries, orderBy = DEFAULT_ISSUES_ORDER_BY) {
    if (!Array.isArray(entries)) {
      throw new TypeError('CRITICAL: entries must be an Array.');
    }
    const normOrder = typeof orderBy === 'string' ? orderBy.trim().toLowerCase() : '';
    if (!VALID_ISSUES_ORDER_BY.has(normOrder)) {
      throw new TypeError(`CRITICAL: orderBy must be one of: ${Array.from(VALID_ISSUES_ORDER_BY).join(', ')}.`);
    }
    for (let i = 0; i < entries.length; i += 1) {
      if (!entries[i] || typeof entries[i] !== 'object' || Array.isArray(entries[i])) {
        throw new TypeError(`CRITICAL: entries[${i}] must be a non-null plain object.`);
      }
    }

    return [...entries].sort((a, b) => {
      const numA = resolveEntryNumberUi(a);
      const numB = resolveEntryNumberUi(b);
      if (normOrder === 'priority') {
        const pDiff = resolveEntryPriorityRankUi(a) - resolveEntryPriorityRankUi(b);
        if (pDiff !== 0) return pDiff;
        return numA - numB;
      }
      if (normOrder === 'newest') {
        const tsA = resolveEntryCreatedAtMsUi(a, false);
        const tsB = resolveEntryCreatedAtMsUi(b, false);
        if (tsA !== null && tsB !== null && tsA !== tsB) return tsB - tsA;
        if (tsA !== null && tsB === null) return -1;
        if (tsA === null && tsB !== null) return 1;
        return numB - numA;
      }
      if (normOrder === 'oldest') {
        const tsA = resolveEntryCreatedAtMsUi(a, true);
        const tsB = resolveEntryCreatedAtMsUi(b, true);
        if (tsA !== null && tsB !== null && tsA !== tsB) return tsA - tsB;
        if (tsA !== null && tsB === null) return -1;
        if (tsA === null && tsB !== null) return 1;
        return numA - numB;
      }
      return numA - numB;
    });
  }

  /**
   * Groups open issue/bundle entries into subsection buckets according to `groupBy`
   * (`'wave' | 'priority' | 'created' | 'none'`) while preserving within-group ordering (#150).
   *
   * @param {Array<object>} openEntries
   * @param {'wave'|'priority'|'created'|'none'} [groupBy='wave']
   * @param {{ nowMs?: number }} [opts={}]
   * @returns {{ hasGroups: boolean, groups: Array<{ sectionKey: string, title: string, items: Array<object> }> }}
   */
  function groupOpenIssuesByMode(openEntries, groupBy = DEFAULT_ISSUES_GROUP_BY, opts = {}) {
    if (!Array.isArray(openEntries)) {
      throw new TypeError('CRITICAL: openEntries must be an Array.');
    }
    const normGroup = typeof groupBy === 'string' ? groupBy.trim().toLowerCase() : '';
    if (!VALID_ISSUES_GROUP_BY.has(normGroup)) {
      throw new TypeError(`CRITICAL: groupBy must be one of: ${Array.from(VALID_ISSUES_GROUP_BY).join(', ')}.`);
    }
    if (opts !== undefined && (!opts || typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const nowMs = opts && opts.nowMs !== undefined ? opts.nowMs : Date.now();
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
      throw new TypeError('CRITICAL: opts.nowMs must be a finite number when provided.');
    }

    if (normGroup === 'none' || openEntries.length === 0) {
      return { hasGroups: false, groups: [] };
    }
    if (normGroup === 'wave') {
      const waveGrouping = groupOpenIssuesByWave(openEntries);
      return { hasGroups: waveGrouping.hasWaves, groups: waveGrouping.groups };
    }
    if (normGroup === 'milestone') {
      const compareMilestonesUi = (a, b) => {
        const hasA = Boolean(a && typeof a.name === 'string' && a.name.trim());
        const hasB = Boolean(b && typeof b.name === 'string' && b.name.trim());
        if (hasA !== hasB) return hasA ? -1 : 1;
        if (!hasA && !hasB) return 0;
        const ordA = typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder) ? a.sortOrder : Number.POSITIVE_INFINITY;
        const ordB = typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder) ? b.sortOrder : Number.POSITIVE_INFINITY;
        if (ordA !== ordB) return ordA - ordB;
        const dA = typeof a.targetDate === 'string' && a.targetDate.trim() ? a.targetDate.trim() : null;
        const dB = typeof b.targetDate === 'string' && b.targetDate.trim() ? b.targetDate.trim() : null;
        if (dA !== dB) {
          if (dA && dB) return dA.localeCompare(dB);
          return dA ? -1 : 1;
        }
        return a.name.trim().localeCompare(b.name.trim(), undefined, { sensitivity: 'base' });
      };
      const resolveEntryMilestoneUi = (entry) => {
        if (!entry || typeof entry !== 'object') return null;
        if (entry.isBundleGroup === true && Array.isArray(entry.items) && entry.items.length > 0) {
          const candidates = entry.items
            .map((m) => (m && m.milestone && typeof m.milestone === 'object' && typeof m.milestone.name === 'string' && m.milestone.name.trim() ? m.milestone : null))
            .filter(Boolean);
          if (candidates.length === 0) return null;
          candidates.sort(compareMilestonesUi);
          return candidates[0];
        }
        if (entry.milestone && typeof entry.milestone === 'object' && !Array.isArray(entry.milestone) && typeof entry.milestone.name === 'string' && entry.milestone.name.trim()) {
          return entry.milestone;
        }
        return null;
      };
      const buckets = new Map();
      for (let i = 0; i < openEntries.length; i += 1) {
        const entry = openEntries[i];
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          throw new TypeError(`CRITICAL: openEntries[${i}] must be a non-null plain object.`);
        }
        const ms = resolveEntryMilestoneUi(entry);
        const bucketKey = ms
          ? (typeof ms.id === 'string' && ms.id.trim() ? ms.id.trim() : ms.name.trim().toLowerCase())
          : '__unassigned__';
        if (!buckets.has(bucketKey)) {
          buckets.set(bucketKey, { milestone: ms, items: [] });
        }
        buckets.get(bucketKey).items.push(entry);
      }
      const sortedBuckets = Array.from(buckets.values()).sort((a, b) => compareMilestonesUi(a.milestone, b.milestone));
      const slugifyMs = (val) => String(val || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'milestone';
      const groups = sortedBuckets.map((b) => {
        if (!b.milestone) {
          return {
            sectionKey: 'milestone-unassigned',
            title: 'No Milestone',
            targetDate: null,
            showCount: true,
            items: b.items
          };
        }
        const slug = slugifyMs(b.milestone.id || b.milestone.name);
        return {
          sectionKey: `milestone-${slug}`,
          title: b.milestone.name.trim(),
          targetDate: typeof b.milestone.targetDate === 'string' && b.milestone.targetDate.trim() ? b.milestone.targetDate.trim() : null,
          milestone: b.milestone,
          showCount: true,
          items: b.items
        };
      });
      return { hasGroups: groups.length > 0, groups };
    }
    if (normGroup === 'priority') {
      const buckets = new Map();
      for (const def of ISSUE_PRIORITY_GROUP_DEFS) {
        buckets.set(def.key, []);
      }
      for (let i = 0; i < openEntries.length; i += 1) {
        const entry = openEntries[i];
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          throw new TypeError(`CRITICAL: openEntries[${i}] must be a non-null plain object.`);
        }
        const key = resolveEntryPriorityKeyUi(entry);
        buckets.get(key).push(entry);
      }
      const groups = [];
      for (const def of ISSUE_PRIORITY_GROUP_DEFS) {
        const items = buckets.get(def.key);
        if (items.length > 0) {
          groups.push({ sectionKey: def.sectionKey, title: def.title, items });
        }
      }
      return { hasGroups: groups.length > 0, groups };
    }

    // groupBy === 'created'
    const buckets = new Map();
    for (const def of ISSUE_CREATED_GROUP_DEFS) {
      buckets.set(def.key, []);
    }
    for (let i = 0; i < openEntries.length; i += 1) {
      const entry = openEntries[i];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new TypeError(`CRITICAL: openEntries[${i}] must be a non-null plain object.`);
      }
      const key = resolveEntryCreatedBucketUi(entry, nowMs);
      buckets.get(key).push(entry);
    }
    const groups = [];
    for (const def of ISSUE_CREATED_GROUP_DEFS) {
      const items = buckets.get(def.key);
      if (items.length > 0) {
        groups.push({ sectionKey: def.sectionKey, title: def.title, items });
      }
    }
    return { hasGroups: groups.length > 0, groups };
  }

  /**
   * Parses a closed issue's `closedAt` (or `closed_at`) timestamp into epoch ms, or `null` if absent/invalid (#161).
   * @param {object} entry
   * @returns {number|null}
   */
  function resolveEntryClosedAtMsUi(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError('CRITICAL: entry must be a non-null plain object.');
    }
    const raw = entry.closedAt !== undefined ? entry.closedAt : entry.closed_at;
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const ms = Date.parse(raw.trim());
    return Number.isFinite(ms) ? ms : null;
  }

  /**
   * Returns a shallow-copied array of closed issues sorted descending by `closedAt` (most recently closed first),
   * placing issues with a valid `closedAt` before issues without one and tie-breaking by `number` descending (#161).
   * @param {Array<object>} closedEntries
   * @returns {Array<object>}
   */
  function sortClosedIssuesDesc(closedEntries) {
    if (!Array.isArray(closedEntries)) {
      throw new TypeError('CRITICAL: closedEntries must be an Array.');
    }
    for (let i = 0; i < closedEntries.length; i += 1) {
      if (!closedEntries[i] || typeof closedEntries[i] !== 'object' || Array.isArray(closedEntries[i])) {
        throw new TypeError(`CRITICAL: closedEntries[${i}] must be a non-null plain object.`);
      }
    }
    return [...closedEntries].sort((a, b) => {
      const tsA = resolveEntryClosedAtMsUi(a);
      const tsB = resolveEntryClosedAtMsUi(b);
      if (tsA !== null && tsB !== null && tsA !== tsB) return tsB - tsA;
      if (tsA !== null && tsB === null) return -1;
      if (tsA === null && tsB !== null) return 1;
      return (Number(b.number) || 0) - (Number(a.number) || 0);
    });
  }

  /**
   * Classifies a closed issue into one of 5 fixed, mutually exclusive local-calendar recency buckets (#161):
   * `'today' | 'yesterday' | 'last7days' | 'last30days' | 'older'`.
   * @param {object} entry
   * @param {number} [nowMs=Date.now()]
   * @returns {'today'|'yesterday'|'last7days'|'last30days'|'older'}
   */
  function resolveClosedIssueRecencyBucket(entry, nowMs = Date.now()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError('CRITICAL: entry must be a non-null plain object.');
    }
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
      throw new TypeError('CRITICAL: nowMs must be a finite number.');
    }
    const closedMs = resolveEntryClosedAtMsUi(entry);
    if (closedMs === null) return 'older';
    const nowDate = new Date(nowMs);
    const y = nowDate.getFullYear();
    const m = nowDate.getMonth();
    const d = nowDate.getDate();
    const startOfToday = new Date(y, m, d).getTime();
    if (closedMs >= startOfToday) return 'today';
    const startOfYesterday = new Date(y, m, d - 1).getTime();
    if (closedMs >= startOfYesterday) return 'yesterday';
    const startOf7DaysAgo = new Date(y, m, d - 7).getTime();
    if (closedMs >= startOf7DaysAgo) return 'last7days';
    const startOf30DaysAgo = new Date(y, m, d - 30).getTime();
    if (closedMs >= startOf30DaysAgo) return 'last30days';
    return 'older';
  }

  /**
   * Sorts closed issues descending by `closedAt` and groups them into the 5 fixed recency subsections
   * (`Today`, `Yesterday`, `Last 7 Days`, `Last 30 Days`, `Older`), omitting empty buckets (#161).
   * @param {Array<object>} closedEntries
   * @param {{ nowMs?: number }} [opts={}]
   * @returns {{ hasGroups: boolean, groups: Array<{ sectionKey: string, title: string, items: Array<object> }> }}
   */
  function groupClosedIssuesByRecency(closedEntries, opts = {}) {
    if (!Array.isArray(closedEntries)) {
      throw new TypeError('CRITICAL: closedEntries must be an Array.');
    }
    if (opts !== undefined && (!opts || typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const nowMs = opts && opts.nowMs !== undefined ? opts.nowMs : Date.now();
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
      throw new TypeError('CRITICAL: opts.nowMs must be a finite number when provided.');
    }
    const sorted = sortClosedIssuesDesc(closedEntries);
    if (sorted.length === 0) {
      return { hasGroups: false, groups: [] };
    }
    const buckets = new Map();
    for (const def of ISSUE_CLOSED_RECENCY_GROUP_DEFS) {
      buckets.set(def.key, []);
    }
    for (const entry of sorted) {
      const key = resolveClosedIssueRecencyBucket(entry, nowMs);
      buckets.get(key).push(entry);
    }
    const groups = [];
    for (const def of ISSUE_CLOSED_RECENCY_GROUP_DEFS) {
      const items = buckets.get(def.key);
      if (items.length > 0) {
        groups.push({ sectionKey: def.sectionKey, title: def.title, items });
      }
    }
    return { hasGroups: groups.length > 0, groups };
  }

  /**
   * Renders issue type, bundle, and progressively collapsible display label pills.
   * Container queries collapse display labels at 620px (1st chip + +N) and <440px (tag-count pill).
   * @param {object} issue
   * @param {object} [options={}]
   * @returns {string}
   */
  function renderIssueTypeAndLabels(issue, options = {}) {
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
      throw new TypeError('CRITICAL: issue must be a non-null plain object.');
    }
    if (options !== null && options !== undefined && (typeof options !== 'object' || Array.isArray(options))) {
      throw new TypeError('CRITICAL: options must be a plain object when provided.');
    }
    const opts = options || {};
    const pills = [];
    const rawType = typeof issue.type === 'string' ? issue.type.trim().toLowerCase() : 'task';
    if (rawType === 'bug') {
      pills.push(`<span class="inline-pill issue-type-pill is-bug" title="Issue type: Bug">bug</span>`);
    } else if (rawType === 'feature') {
      pills.push(`<span class="inline-pill issue-type-pill is-feature" title="Issue type: Feature / Enhancement">feature</span>`);
    }

    if (!opts.hideBundlePill) {
      const bundleSlug = resolveEffectiveIssueBundle(issue);
      if (bundleSlug) {
        const isClosed = String(issue.state || 'OPEN').toUpperCase() === 'CLOSED';
        pills.push(`<span class="inline-pill issue-bundle-pill${isClosed ? ' is-closed' : ''}" title="Issue bundle: bundle:${escapeHtml(bundleSlug)}">${escapeHtml(bundleSlug)}</span>`);
      }
    }

    const baseDisplay = Array.isArray(issue.displayLabels)
      ? issue.displayLabels
      : extractIssueLabelDirectivesUi(issue.labels).displayLabels;
    const extraLabels = [];
    const seen = new Set();
    for (const lbl of baseDisplay) {
      const clean = String(lbl || '').trim().toLowerCase();
      if (!clean || seen.has(clean)) continue;
      if (/^(?:model|wave|bundle|mode|exec):/i.test(clean)) continue;
      if (ISSUE_LABEL_PRIORITY_DIRECTIVE_RE.test(clean)) continue;
      if ((rawType === 'bug' || rawType === 'feature') && REDUNDANT_TYPE_LABELS.has(clean)) continue;
      seen.add(clean);
      extraLabels.push(clean);
    }
    if (extraLabels.length > 0) {
      const groupParts = [];
      extraLabels.slice(0, 3).forEach((lbl, idx) => {
        const tierCls = idx === 0 ? 'is-primary' : 'is-secondary';
        groupParts.push(
          `<span class="inline-pill issue-label-pill issue-label-chip ${tierCls}" title="GitHub label: ${escapeHtml(lbl)}">${escapeHtml(lbl)}</span>`
        );
      });
      if (extraLabels.length > 3) {
        groupParts.push(
          `<span class="inline-pill issue-label-pill issue-label-overflow-wide" title="${escapeHtml(extraLabels.slice(3).join(', '))}">+${extraLabels.length - 3}</span>`
        );
      }
      if (extraLabels.length >= 2) {
        const fullTooltip = `Labels: ${extraLabels.join(', ')}`;
        groupParts.push(
          `<span class="inline-pill issue-label-pill issue-label-overflow-medium" title="${escapeHtml(fullTooltip)}" aria-label="${extraLabels.length - 1} more labels: ${escapeHtml(extraLabels.slice(1).join(', '))}">+${extraLabels.length - 1}</span>`
        );
      }
      const narrowTooltip = `Labels (${extraLabels.length}): ${extraLabels.join(', ')}`;
      groupParts.push(
        `<span class="inline-pill issue-label-pill issue-label-summary-narrow" title="${escapeHtml(narrowTooltip)}" aria-label="${extraLabels.length} labels: ${escapeHtml(extraLabels.join(', '))}">${TAG_SVG}<span>${extraLabels.length}</span></span>`
      );
      pills.push(`<span class="issue-label-group" data-label-count="${extraLabels.length}">${groupParts.join('')}</span>`);
    }
    return pills.join('');
  }

  /**
   * Computes a deterministic digest of live worker state relevant to the Issues tab overlay
   * (linked issues, running/waiting/silenced flags, progress %, status, model, and title)
   * so `computeStateSignature` triggers an Issues tab re-render whenever any worker changes.
   * @param {Array<object>|null|undefined} atomicProjects
   * @returns {string}
   */
  function computeWorkerIssuesOverlaySignature(atomicProjects = []) {
    if (atomicProjects === null || atomicProjects === undefined) return '';
    if (!Array.isArray(atomicProjects)) {
      throw new TypeError('CRITICAL: atomicProjects must be an Array, null, or undefined.');
    }
    const parts = [];
    for (let i = 0; i < atomicProjects.length; i += 1) {
      const proj = atomicProjects[i];
      if (!proj || typeof proj !== 'object' || Array.isArray(proj)) {
        throw new TypeError(`CRITICAL: atomicProjects[${i}] must be a non-null plain object.`);
      }
      const id = String(proj.conversationId || '').trim();
      const refs = resolveSessionIssues(proj).join(',');
      const working = proj.isWorking ? '1' : '0';
      const status = String(proj.status || proj.progress?.status || '').trim().toUpperCase();
      const waiting = (proj.isWaitingForUser || proj.waitingForUser || status === 'WAITING_FOR_USER') ? '1' : '0';
      const silenced = isSessionSilenced(proj) ? '1' : '0';
      const pct = Math.max(0, Math.min(100, Math.round(Number(proj.progress?.percent) || 0)));
      const model = String(proj.model || proj.modelLabel || '').trim();
      const title = String(proj.title || '').trim();
      parts.push(`${id}:${refs}:${working}:${waiting}:${silenced}:${pct}:${status}:${model}:${title}`);
    }
    return parts.join(';');
  }

  /**
   * Overlays live `atomicProjects` worker state (`activeAtomicProjects`, `linkedCount`,
   * `isWorking`, `effectiveStatus`, `progress`, and `subIssuesSummary`) onto a GitHub issue
   * and its nested `subIssues`.
   *
   * When `atomicProjects` is an Array (including `[]`), live worker state is ALWAYS re-derived
   * so cached paginated issues reflect worker launches, live progress updates, completion, and
   * archival without re-fetching GitHub issues. When `atomicProjects` is `null`/`undefined`,
   * any pre-enriched fields on `iss` are preserved.
   *
   * @param {object} iss
   * @param {Array<object>|null} [atomicProjects=null]
   * @param {number} [depth=0]
   * @returns {object}
   */
  function enrichIssueForUiIfNeeded(iss, atomicProjects = null, depth = 0) {
    if (!iss || typeof iss !== 'object' || Array.isArray(iss)) {
      throw new TypeError('CRITICAL: iss must be a non-null plain object.');
    }
    if (atomicProjects !== null && atomicProjects !== undefined && !Array.isArray(atomicProjects)) {
      throw new TypeError('CRITICAL: atomicProjects must be an Array, null, or undefined.');
    }
    const issueIdInfo = resolveIssueIdentityUi(iss);
    const targetKey = issueIdInfo ? issueIdInfo.key.toUpperCase() : null;
    const hasLiveAtomics = Array.isArray(atomicProjects);
    const hasSubArray = Array.isArray(iss.subIssues) && iss.subIssues.length > 0;
    const enrichedSubs = (depth < 8 && hasSubArray)
      ? iss.subIssues
          .filter((sub) => sub && typeof sub === 'object' && !Array.isArray(sub))
          .map((sub) => enrichIssueForUiIfNeeded(sub, atomicProjects, depth + 1))
      : [];

    if (!hasLiveAtomics && Array.isArray(iss.activeAtomicProjects) && (!hasSubArray || enrichedSubs === iss.subIssues)) {
      return iss;
    }

    const matchesIssue = (proj) => {
      if (!proj || typeof proj !== 'object' || Array.isArray(proj) || !targetKey) return false;
      const refs = resolveSessionIssues(proj);
      return refs.some((r) => {
        const parsedRef = parseIssueRefCardsUi(r);
        if (parsedRef) return parsedRef.key.toUpperCase() === targetKey;
        return String(r).trim().toUpperCase() === targetKey;
      });
    };
    const linkedAtomics = hasLiveAtomics
      ? atomicProjects.filter(matchesIssue)
      : (Array.isArray(iss.activeAtomicProjects) ? iss.activeAtomicProjects : []);

    const isClosed = String(iss.state || 'OPEN').toUpperCase() === 'CLOSED';
    let pct = isClosed ? 100 : (hasLiveAtomics ? 0 : (Number(iss.progress?.percent) || 0));
    let subIssuesSummary = iss.subIssuesSummary || null;
    if (enrichedSubs.length > 0) {
      const completed = enrichedSubs.filter((s) => String(s.state || 'OPEN').toUpperCase() === 'CLOSED' || Number(s.progress?.percent) === 100).length;
      const total = enrichedSubs.length;
      const sum = enrichedSubs.reduce((acc, s) => acc + (Number(s.progress?.percent) || 0), 0);
      pct = isClosed ? 100 : Math.round(sum / total);
      subIssuesSummary = { total, completed, percent: pct };
    } else if (!isClosed && linkedAtomics.length > 0 && (hasLiveAtomics || !iss.progress)) {
      pct = Math.round(linkedAtomics.reduce((acc, p) => acc + (Number(p.progress?.percent) || 0), 0) / linkedAtomics.length);
    } else if (!isClosed && hasLiveAtomics && subIssuesSummary && typeof subIssuesSummary.percent === 'number') {
      pct = subIssuesSummary.percent;
    }

    const isAnyWorking = hasLiveAtomics
      ? Boolean(linkedAtomics.some((a) => Boolean(a && a.isWorking)) || enrichedSubs.some((s) => Boolean(s && s.isWorking)))
      : Boolean(iss.isWorking || linkedAtomics.some((a) => Boolean(a && a.isWorking)) || enrichedSubs.some((s) => Boolean(s && s.isWorking)));

    const effectiveStatus = isClosed
      ? 'CLOSED'
      : ((linkedAtomics.length > 0 || pct > 0 || isAnyWorking) ? 'IN_PROGRESS' : 'OPEN');

    return {
      ...iss,
      subIssues: enrichedSubs,
      subIssuesSummary,
      effectiveStatus: hasLiveAtomics ? effectiveStatus : (iss.effectiveStatus || effectiveStatus),
      activeAtomicProjects: linkedAtomics,
      linkedCount: linkedAtomics.length,
      isWorking: isAnyWorking,
      progress: hasLiveAtomics ? { percent: pct, source: 'DERIVED' } : (iss.progress || { percent: pct, source: 'DERIVED' })
    };
  }

  /**
   * Renders a single GitHub Issue row (and optional nested `subIssues` rows) inside the Workspace `Issues` tab.
   *
   * @param {object} issue
   * @param {{
   *   isExpanded?: boolean,
   *   expandedIssues?: Set<number|string>,
   *   pendingIssueNumbers?: Set<number>|Map<number, number>,
   *   pendingIssueStateNums?: Set<number>,
   *   availableModels?: Array<object>,
   *   repoWebUrl?: string|null,
   *   isSubIssue?: boolean
   * }} [opts={}]
   * @returns {string}
   */
  /**
   * Builds a concise hover tooltip describing active worker(s) and their progress %.
   * @param {Array<object>} linkedAtomics
   * @param {number} fallbackPct
   * @returns {string}
   */
  function buildIssueWorkerTooltip(linkedAtomics, fallbackPct) {
    const list = Array.isArray(linkedAtomics) ? linkedAtomics : [];
    if (list.length === 0) {
      return `Active worker (${fallbackPct}%)`;
    }
    const lines = list.map((a) => {
      const wTitle = String(a?.title || a?.conversationId || 'Worker').trim();
      const wPct = Math.max(0, Math.min(100, Number(a?.progress?.percent) || 0));
      return `${wTitle} (${wPct}%${a?.isWorking ? ', running' : ''})`;
    });
    return `Active worker${list.length > 1 ? 's' : ''}: ${lines.join(' • ')}`;
  }

  /**
   * Builds the hover tooltip for the Spark AI indicator inside a combined active-worker button,
   * displaying the AI model used by the worker session and the worker session title.
   * @param {Array<object>} linkedAtomics
   * @param {{ availableModels?: Array<object>, recommendedModel?: string|null }} [opts={}]
   * @returns {string}
   */
  function buildActiveWorkerSparkleTooltip(linkedAtomics, opts = {}) {
    if (!Array.isArray(linkedAtomics)) {
      throw new TypeError('CRITICAL: linkedAtomics must be an Array.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (opts.availableModels !== undefined && !Array.isArray(opts.availableModels)) {
      throw new TypeError('CRITICAL: opts.availableModels must be an Array when provided.');
    }
    const availableModels = Array.isArray(opts.availableModels) ? opts.availableModels : [];
    const fallbackRecTooltip = resolveRecommendedModelTooltip(opts.recommendedModel || null, availableModels);
    const fallbackModelLabel = fallbackRecTooltip
      ? fallbackRecTooltip.replace(/^Recommended model:\s*/i, '').trim()
      : 'Default model';

    const resolveWorkerModelLabel = (worker) => {
      const explicitLabel = typeof worker?.modelLabel === 'string' ? worker.modelLabel.trim() : '';
      if (explicitLabel) return explicitLabel;
      const rawModel = typeof worker?.model === 'string' ? worker.model.trim() : '';
      if (rawModel && rawModel.toLowerCase() !== 'default') {
        return formatModelDisplayLabel(rawModel, availableModels) || rawModel;
      }
      return fallbackModelLabel;
    };

    if (linkedAtomics.length === 0) {
      return `Model: ${fallbackModelLabel}\nActive worker`;
    }
    if (linkedAtomics.length === 1) {
      const w = linkedAtomics[0];
      const modelLabel = resolveWorkerModelLabel(w);
      const wTitle = String(w?.title || w?.annotationTitle || w?.summary || w?.conversationId || 'Active worker').trim();
      return `Model: ${modelLabel}\nSession: ${wTitle}`;
    }
    return linkedAtomics.map((w) => {
      const modelLabel = resolveWorkerModelLabel(w);
      const wTitle = String(w?.title || w?.annotationTitle || w?.summary || w?.conversationId || 'Worker').trim();
      return `${wTitle} (${modelLabel})`;
    }).join('\n');
  }

  /**
   * Renders a unified clickable active-worker button combining the AI sparkle indicator
   * (with model + session title hover tooltip) and the circular progress ring (with `%` hover tooltip).
   * Clicking the button switches to the Workers tab and highlights the corresponding worker card.
   * @param {number} percent
   * @param {Array<object>} linkedAtomics
   * @param {{ conversationId?: string, isWorking?: boolean, availableModels?: Array<object>, recommendedModel?: string|null }} [opts={}]
   * @returns {string}
   */
  function renderActiveWorkerButton(percent, linkedAtomics, opts = {}) {
    if (typeof percent !== 'number' || !Number.isFinite(percent)) {
      throw new TypeError('CRITICAL: percent must be a finite number.');
    }
    if (!Array.isArray(linkedAtomics)) {
      throw new TypeError('CRITICAL: linkedAtomics must be an Array.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (opts.availableModels !== undefined && !Array.isArray(opts.availableModels)) {
      throw new TypeError('CRITICAL: opts.availableModels must be an Array when provided.');
    }

    const clampedPct = Math.max(0, Math.min(100, Math.round(percent)));
    const radius = 9;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = ((1 - clampedPct / 100) * circumference).toFixed(2);
    const isWorking = Boolean(opts.isWorking || linkedAtomics.some((a) => Boolean(a && a.isWorking)));
    const isWaiting = !isWorking && (
      Boolean(opts.isWaiting)
      || linkedAtomics.some((a) => Boolean(
        a
        && (a.isWaitingForUser || a.waitingForUser || String(a.status || a.progress?.status || '').toUpperCase() === 'WAITING_FOR_USER')
        && !isSessionSilenced(a)
      ))
    );
    const isCompleted = !isWorking && !isWaiting && (
      Boolean(opts.isCompleted)
      || clampedPct >= 100
      || linkedAtomics.some((a) => String(a?.status || a?.progress?.status || '').toUpperCase() === 'COMPLETED')
    );
    const stateCls = isWorking ? ' is-working' : (isWaiting ? ' is-waiting' : (isCompleted ? ' is-completed' : ''));
    const convId = (typeof opts.conversationId === 'string' && opts.conversationId.trim())
      ? opts.conversationId.trim()
      : (typeof linkedAtomics[0]?.conversationId === 'string' ? linkedAtomics[0].conversationId.trim() : '');

    const sparkleTooltip = buildActiveWorkerSparkleTooltip(linkedAtomics, {
      availableModels: Array.isArray(opts.availableModels) ? opts.availableModels : [],
      recommendedModel: opts.recommendedModel || null
    });
    const ringTooltip = `${clampedPct}%`;
    const btnAriaLabel = convId
      ? `View active worker in Workers tab (${clampedPct}%)`
      : `Active worker (${clampedPct}%)`;

    const sparkleSpan = `<span class="active-worker-sparkle${stateCls}" title="${escapeHtml(sparkleTooltip)}" aria-label="${escapeHtml(sparkleTooltip)}">${getAiModelSvg()}</span>`;
    const ringSvg = `
      <svg class="issue-progress-ring${stateCls}" viewBox="0 0 24 24" aria-hidden="true">
        <circle class="issue-progress-ring-track" cx="12" cy="12" r="${radius}" fill="none" stroke-width="3.5"></circle>
        <circle class="issue-progress-ring-fill" cx="12" cy="12" r="${radius}" fill="none" stroke-width="3.5" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset}" transform="rotate(-90 12 12)"></circle>
      </svg>`.trim();
    const ringSpan = `<span class="active-worker-ring" title="${escapeHtml(ringTooltip)}" aria-label="${escapeHtml(ringTooltip)}">${ringSvg}</span>`;

    if (convId) {
      return `<button type="button" class="active-worker-btn${stateCls}" data-focus-worker="${escapeHtml(convId)}" aria-label="${escapeHtml(btnAriaLabel)}">${sparkleSpan}${ringSpan}</button>`;
    }
    return `<span class="active-worker-btn is-static${stateCls}" aria-label="${escapeHtml(btnAriaLabel)}">${sparkleSpan}${ringSpan}</span>`;
  }

  /**
   * Renders a clean, numberless circular SVG progress ring replacing the `+` launch button
   * on active issues or issue bundles.
   * @param {number} percent
   * @param {string} tooltip
   * @param {{ conversationId?: string, isWorking?: boolean }} [opts={}]
   * @returns {string}
   */
  function renderIssueProgressRing(percent, tooltip, opts = {}) {
    if (typeof percent !== 'number' || !Number.isFinite(percent)) {
      throw new TypeError('CRITICAL: percent must be a finite number.');
    }
    if (typeof tooltip !== 'string' || !tooltip.trim()) {
      throw new TypeError('CRITICAL: tooltip must be a non-empty string.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    const clampedPct = Math.max(0, Math.min(100, Math.round(percent)));
    const radius = 9;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = ((1 - clampedPct / 100) * circumference).toFixed(2);
    const isWorking = Boolean(opts.isWorking);
    const isCompleted = !isWorking && (Boolean(opts.isCompleted) || clampedPct >= 100);
    const stateCls = isWorking ? ' is-working' : (isCompleted ? ' is-completed' : '');
    const convId = typeof opts.conversationId === 'string' ? opts.conversationId.trim() : '';
    const ringSvg = `
      <svg class="issue-progress-ring${stateCls}" viewBox="0 0 24 24" aria-hidden="true">
        <circle class="issue-progress-ring-track" cx="12" cy="12" r="${radius}" fill="none" stroke-width="3.5"></circle>
        <circle class="issue-progress-ring-fill" cx="12" cy="12" r="${radius}" fill="none" stroke-width="3.5" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset}" transform="rotate(-90 12 12)"></circle>
      </svg>`.trim();
    if (convId) {
      return `<button type="button" class="icon-btn issue-progress-ring-btn${stateCls}" data-open-chat="${escapeHtml(convId)}" title="${escapeHtml(tooltip)}" aria-label="${escapeHtml(tooltip)}">${ringSvg}</button>`;
    }
    return `<span class="icon-btn issue-progress-ring-btn is-static${stateCls}" title="${escapeHtml(tooltip)}" aria-label="${escapeHtml(tooltip)}">${ringSvg}</span>`;
  }

  /**
   * Renders a single GitHub issue row (with optional expandable sub-issue tree).
   *
   * @param {object} issue
   * @param {{
   *   expandedIssues?: Set<number|string>,
   *   isExpanded?: boolean,
   *   pendingIssueNumbers?: Set<number|string>,
   *   pendingIssueStateNums?: Set<number>,
   *   availableModels?: Array<object>,
   *   repoWebUrl?: string|null,
   *   isSubIssue?: boolean,
   *   insideBundle?: boolean
   * }} [opts={}]
   * @returns {string}
   */
  const ISSUE_VISUAL_STATUSES = Object.freeze(['backlog', 'todo', 'in_progress', 'done', 'canceled']);
  const ISSUE_VISUAL_STATUS_LABELS = Object.freeze({
    backlog: 'Backlog',
    todo: 'Todo',
    in_progress: 'In Progress',
    done: 'Done',
    canceled: 'Canceled'
  });

  /**
   * Derives the Linear-style 5-state visual status (`backlog`, `todo`, `in_progress`, `done`, `canceled`)
   * for a GitHub issue on the Issues tab:
   * - `CLOSED` + `stateReason === 'NOT_PLANNED'` -> `'canceled'`
   * - `CLOSED` (otherwise) -> `'done'`
   * - `OPEN` + active linked Solony worker / in-progress -> `'in_progress'`
   * - `OPEN` + (`P0`–`P2` or assigned `wave:<N>`) -> `'todo'`
   * - `OPEN` + (`P3`/`P4` or no `wave:*` and no `P0`–`P2`) -> `'backlog'`
   * @param {object} issue
   * @returns {'backlog'|'todo'|'in_progress'|'done'|'canceled'}
   */
  function resolveIssueVisualStatus(issue) {
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
      throw new TypeError('CRITICAL: issue must be a non-null plain object.');
    }
    const isClosed = String(issue.state || 'OPEN').toUpperCase() === 'CLOSED';
    if (isClosed) {
      const rawReason = issue.stateReason !== undefined ? issue.stateReason : issue.state_reason;
      const normReason = typeof rawReason === 'string'
        ? rawReason.trim().toUpperCase().replace(/[\s-]+/g, '_')
        : '';
      return normReason === 'NOT_PLANNED' ? 'canceled' : 'done';
    }
    const linkedAtomics = Array.isArray(issue.activeAtomicProjects) ? issue.activeAtomicProjects : [];
    const isAnyWorking = Boolean(issue.isWorking || linkedAtomics.some((a) => Boolean(a && a.isWorking)));
    const pct = Math.max(0, Math.min(100, Number(issue.progress?.percent) || 0));
    const effective = String(issue.effectiveStatus || '').toUpperCase();
    if (linkedAtomics.length > 0 || isAnyWorking || pct > 0 || effective === 'IN_PROGRESS') {
      return 'in_progress';
    }
    const wave = resolveEffectiveIssueWave(issue);
    const priority = resolveEffectiveIssuePriority(issue);
    if (wave || priority === 'P0' || priority === 'P1' || priority === 'P2') {
      return 'todo';
    }
    return 'backlog';
  }

  /**
   * Renders a crisp Linear-style 14x14 circular SVG status icon for one of the 5 visual states.
   * @param {'backlog'|'todo'|'in_progress'|'done'|'canceled'} status
   * @returns {string}
   */
  function renderIssueStatusIconSvg(status) {
    if (typeof status !== 'string' || !ISSUE_VISUAL_STATUSES.includes(status)) {
      throw new TypeError(`CRITICAL: status must be one of: ${ISSUE_VISUAL_STATUSES.join(', ')}.`);
    }
    switch (status) {
      case 'backlog':
        return '<svg class="issue-status-svg is-backlog" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.3 2.1" stroke-linecap="round"/></svg>';
      case 'todo':
        return '<svg class="issue-status-svg is-todo" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
      case 'in_progress':
        return '<svg class="issue-status-svg is-in_progress" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 4.25A3.75 3.75 0 0 1 8 11.75Z" fill="currentColor"/></svg>';
      case 'done':
        return '<svg class="issue-status-svg is-done" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M5.1 8.15l1.95 1.95 3.85-4.1" fill="none" stroke="var(--sol-status-cutout, var(--sol-bg-canvas))" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      case 'canceled':
        return '<svg class="issue-status-svg is-canceled" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5" fill="none" stroke="var(--sol-status-cutout, var(--sol-bg-canvas))" stroke-width="1.6" stroke-linecap="round"/></svg>';
      default:
        return '';
    }
  }

  /**
   * Renders the clickable Linear-style circular status icon and inline Done / Canceled / Reopen popover menu
   * for a GitHub issue row on the Issues tab.
   * @param {object} issue
   * @param {{ isOpen?: boolean, isPending?: boolean }} [opts={}]
   * @returns {string}
   */
  function renderIssueStatusPicker(issue, opts = {}) {
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
      throw new TypeError('CRITICAL: issue must be a non-null plain object.');
    }
    const idInfo = resolveIssueIdentityUi(issue);
    if (!idInfo) {
      throw new TypeError('CRITICAL: issue.number must be a positive integer.');
    }
    const attrId = idInfo.attrId;
    const issueKey = idInfo.key;
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }

    const status = resolveIssueVisualStatus(issue);
    const statusLabel = ISSUE_VISUAL_STATUS_LABELS[status] || status;
    const isClosed = status === 'done' || status === 'canceled';
    const isPending = Boolean(opts.isPending);
    const isOpen = Boolean(opts.isOpen) && !isPending;

    const triggerTitle = isPending
      ? `Updating status for ${issueKey}…`
      : (isClosed
        ? `${statusLabel} (${issueKey}) — click to reopen or change status`
        : `${statusLabel} (${issueKey}) — click to close as Done or Canceled`);

    let menuHtml = '';
    if (isOpen) {
      if (!isClosed) {
        menuHtml = `
          <div class="issue-inline-picker-menu issue-status-menu" data-issue-picker-menu="status:${escapeHtml(attrId)}" role="menu" aria-label="Change status for ${escapeHtml(issueKey)}">
            <button type="button" class="issue-inline-picker-option" role="menuitem" data-issue-status-set="${escapeHtml(attrId)}" data-issue-next-state="CLOSED" data-issue-state-reason="COMPLETED">
              ${renderIssueStatusIconSvg('done')}
              <span class="issue-picker-option-label">Close as Done</span>
            </button>
            <button type="button" class="issue-inline-picker-option" role="menuitem" data-issue-status-set="${escapeHtml(attrId)}" data-issue-next-state="CLOSED" data-issue-state-reason="NOT_PLANNED">
              ${renderIssueStatusIconSvg('canceled')}
              <span class="issue-picker-option-label">Close as Canceled</span>
            </button>
          </div>
        `;
      } else {
        const altAction = status === 'done'
          ? `
            <div class="issue-inline-picker-divider" role="separator"></div>
            <button type="button" class="issue-inline-picker-option" role="menuitem" data-issue-status-set="${escapeHtml(attrId)}" data-issue-next-state="CLOSED" data-issue-state-reason="NOT_PLANNED">
              ${renderIssueStatusIconSvg('canceled')}
              <span class="issue-picker-option-label">Mark as Canceled</span>
            </button>
          `
          : `
            <div class="issue-inline-picker-divider" role="separator"></div>
            <button type="button" class="issue-inline-picker-option" role="menuitem" data-issue-status-set="${escapeHtml(attrId)}" data-issue-next-state="CLOSED" data-issue-state-reason="COMPLETED">
              ${renderIssueStatusIconSvg('done')}
              <span class="issue-picker-option-label">Mark as Done</span>
            </button>
          `;
        menuHtml = `
          <div class="issue-inline-picker-menu issue-status-menu" data-issue-picker-menu="status:${escapeHtml(attrId)}" role="menu" aria-label="Change status for ${escapeHtml(issueKey)}">
            <button type="button" class="issue-inline-picker-option" role="menuitem" data-issue-status-set="${escapeHtml(attrId)}" data-issue-next-state="OPEN" data-issue-state-reason="REOPENED">
              ${renderIssueStatusIconSvg('todo')}
              <span class="issue-picker-option-label">Reopen</span>
            </button>
            ${altAction}
          </div>
        `;
      }
    }

    return `
      <span class="issue-inline-picker-wrap issue-status-picker-wrap${isOpen ? ' is-open' : ''}${isPending ? ' is-loading' : ''}" data-issue-picker-wrap="status:${escapeHtml(attrId)}">
        <button type="button" class="issue-status-btn is-${status}${isPending ? ' is-loading' : ''}" data-issue-status-toggle="${escapeHtml(attrId)}" data-issue-visual-status="${status}" aria-haspopup="menu" aria-expanded="${isOpen ? 'true' : 'false'}" aria-label="${escapeHtml(triggerTitle)}"${isOpen ? '' : ` title="${escapeHtml(triggerTitle)}"`} ${isPending ? 'disabled' : ''}>${isPending ? LOADER_HTML : renderIssueStatusIconSvg(status)}</button>
        ${menuHtml}
      </span>
    `.trim();
  }

  function renderIssueRow(issue, opts = {}) {
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
      throw new TypeError('CRITICAL: issue must be a non-null plain object.');
    }
    const idInfo = resolveIssueIdentityUi(issue);
    if (!idInfo) {
      throw new TypeError('CRITICAL: issue.number must be a positive integer.');
    }
    const num = idInfo.number;
    const attrId = idInfo.attrId;
    const issueKey = idInfo.key;
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (opts.availableModels !== undefined && !Array.isArray(opts.availableModels)) {
      throw new TypeError('CRITICAL: opts.availableModels must be an Array when provided.');
    }

    const availableModels = Array.isArray(opts.availableModels) ? opts.availableModels : [];
    const pendingLaunchSet = opts.pendingIssueNumbers || new Set();
    const pendingStateSet = opts.pendingIssueStateNums instanceof Set ? opts.pendingIssueStateNums : new Set();
    const pendingUpdateSet = opts.pendingIssueUpdateNums instanceof Set ? opts.pendingIssueUpdateNums : new Set();
    const openIssuePickerKey = typeof opts.openIssuePickerKey === 'string' ? opts.openIssuePickerKey : null;
    const expandedIssuesSet = opts.expandedIssues instanceof Set ? opts.expandedIssues : new Set();
    const isSubIssue = Boolean(opts.isSubIssue);

    const isClosed = String(issue.state || 'OPEN').toUpperCase() === 'CLOSED';
    const linkedAtomics = Array.isArray(issue.activeAtomicProjects) ? issue.activeAtomicProjects : [];
    const linkedCount = linkedAtomics.length;
    const isAnyWorking = Boolean(!isClosed && (issue.isWorking || linkedAtomics.some((a) => Boolean(a && a.isWorking))));
    const hasActiveWorker = !isClosed && (linkedCount > 0 || isAnyWorking);
    const pct = isClosed ? 100 : Math.max(0, Math.min(100, Number(issue.progress?.percent) || 0));
    const visualStatus = resolveIssueVisualStatus(issue);
    const isCanceled = visualStatus === 'canceled';
    const isTogglingState = pendingStateSet.has(attrId) || pendingStateSet.has(issueKey) || (idInfo.provider === 'github' && pendingStateSet.has(num));
    const isUpdatingIssue = pendingUpdateSet.has(attrId) || pendingUpdateSet.has(issueKey) || (idInfo.provider === 'github' && pendingUpdateSet.has(num));

    const rawTitle = typeof issue.title === 'string' && issue.title.trim() ? issue.title.trim() : `Issue ${issueKey}`;
    const displayTitle = extractInlineBundleTagUi(rawTitle).cleanText || rawTitle;
    const recommendedModel = resolveEffectiveIssueRecommendedModel(issue);
    const modelIconHtml = renderRecommendedModelIcon(recommendedModel, availableModels, {
      showDefault: true,
      isWorking: isAnyWorking
    });
    const isStatusPickerOpen = openIssuePickerKey === `status:${attrId}`;
    const isPriorityPickerOpen = openIssuePickerKey === `priority:${attrId}`;
    const isModelPickerOpen = !hasActiveWorker && openIssuePickerKey === `model:${attrId}`;
    const hasOpenPicker = isStatusPickerOpen || isPriorityPickerOpen || isModelPickerOpen;
    const modelPickerHtml = renderIssueModelPicker(idInfo.provider === 'github' ? num : issueKey, recommendedModel, availableModels, {
      isOpen: isModelPickerOpen,
      isPending: isUpdatingIssue
    });
    const isLaunchPending = typeof pendingLaunchSet.has === 'function'
      && (pendingLaunchSet.has(attrId) || pendingLaunchSet.has(issueKey) || (idInfo.provider === 'github' && pendingLaunchSet.has(num)));

    const issueBadgeHtml = renderSessionIssueLink(issueKey, {
      repoWebUrl: opts.repoWebUrl || null,
      issues: [issue]
    });
    const priorityBadgeHtml = renderIssuePriorityPicker(idInfo.provider === 'github' ? num : issueKey, resolveEffectiveIssuePriority(issue), {
      isOpen: isPriorityPickerOpen,
      isPending: isUpdatingIssue
    });
    const typeAndLabelsHtml = renderIssueTypeAndLabels(issue, { hideBundlePill: Boolean(opts.insideBundle) });
    let parentRefHtml = '';
    if (issue.promotedFromParent && typeof issue.promotedFromParent === 'object') {
      const p = issue.promotedFromParent;
      const pKey = typeof p.key === 'string' && p.key.trim()
        ? p.key.trim()
        : (Number.isInteger(Number(p.number)) && Number(p.number) > 0 ? `#${Number(p.number)}` : '');
      if (pKey) {
        const pTitle = typeof p.title === 'string' && p.title.trim() ? p.title.trim() : '';
        const tooltip = pTitle ? `Sub-issue of ${pKey}: ${pTitle}` : `Sub-issue of ${pKey}`;
        const repoBase = typeof opts.repoWebUrl === 'string' && /^https?:\/\//i.test(opts.repoWebUrl.trim())
          ? opts.repoWebUrl.trim().replace(/\/+$/, '')
          : '';
        let pHref = '';
        if (typeof p.url === 'string' && /^https?:\/\//i.test(p.url.trim())) {
          pHref = p.url.trim();
        } else if (repoBase && Number.isInteger(Number(p.number)) && Number(p.number) > 0 && pKey.startsWith('#')) {
          pHref = `${repoBase}/issues/${Number(p.number)}`;
        }
        parentRefHtml = pHref
          ? `<a class="inline-pill issue-label-pill issue-parent-pill" href="${escapeHtml(pHref)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(tooltip)}" data-issue-parent-ref="${escapeHtml(pKey)}" onclick="event.stopPropagation()">↳ ${escapeHtml(pKey)}</a>`
          : `<span class="inline-pill issue-label-pill issue-parent-pill" title="${escapeHtml(tooltip)}" data-issue-parent-ref="${escapeHtml(pKey)}">↳ ${escapeHtml(pKey)}</span>`;
      }
    }

    const hasSubIssues = Array.isArray(issue.subIssues) && issue.subIssues.length > 0;
    const isExpanded = opts.isExpanded !== undefined
      ? Boolean(opts.isExpanded)
      : (expandedIssuesSet.has(attrId) || expandedIssuesSet.has(issueKey) || (idInfo.provider === 'github' && expandedIssuesSet.has(num)));
    const subCountLabel = issue.subIssuesSummary
      ? `${issue.subIssuesSummary.completed}/${issue.subIssuesSummary.total}`
      : (hasSubIssues ? `${issue.subIssues.filter((s) => String(s?.state || '').toUpperCase() === 'CLOSED').length}/${issue.subIssues.length}` : '');
    const subSummaryHtml = hasSubIssues
      ? `<button type="button" class="sub-issues-toggle-btn${isExpanded ? ' is-expanded' : ''}" data-expand-issue="${escapeHtml(attrId)}" aria-expanded="${isExpanded ? 'true' : 'false'}" aria-label="Toggle sub-issues for ${escapeHtml(issueKey)}" title="Toggle sub-issues (${subCountLabel} completed)"><svg class="sub-issues-chevron-svg" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${isExpanded ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'}"/></svg><span>${subCountLabel}</span></button>`
      : (issue.subIssuesSummary
        ? `<span class="roadmap-meta" title="Completed sub-issues">${issue.subIssuesSummary.completed}/${issue.subIssuesSummary.total}</span>`
        : '');

    const statusPickerHtml = renderIssueStatusPicker(issue, {
      isOpen: isStatusPickerOpen,
      isPending: isTogglingState
    });

    let rightActionHtml;
    if (opts.insideBundle) {
      rightActionHtml = `${hasActiveWorker ? modelIconHtml : modelPickerHtml}<span class="icon-btn-spacer" aria-hidden="true"></span>`;
    } else if (isLaunchPending) {
      rightActionHtml = `${modelIconHtml}<button type="button" class="icon-btn is-loading" disabled title="Launching worker for ${escapeHtml(issueKey)}...">${LOADER_HTML}</button>`;
    } else if (hasActiveWorker) {
      rightActionHtml = renderActiveWorkerButton(pct, linkedAtomics, {
        conversationId: linkedAtomics[0]?.conversationId || '',
        isWorking: isAnyWorking,
        availableModels,
        recommendedModel
      });
    } else if (isClosed) {
      rightActionHtml = `${modelPickerHtml}<button type="button" class="icon-btn is-disabled-closed" disabled aria-disabled="true" title="Closed issue — reopen to launch a worker" aria-label="Closed issue — reopen to launch a worker">${PLUS_SVG}</button>`;
    } else {
      rightActionHtml = `${modelPickerHtml}<button type="button" class="icon-btn" data-new-sess-issue="${escapeHtml(attrId)}" data-issue-key="${escapeHtml(issueKey)}" data-issue-title="${escapeHtml(displayTitle)}" title="Start new worker session for ${escapeHtml(issueKey)}">${PLUS_SVG}</button>`;
    }

    if (isSubIssue) {
      const nestedHtml = (hasSubIssues && isExpanded)
        ? `<div class="roadmap-sublist">${issue.subIssues.map((sub) => renderIssueRow(sub, { ...opts, isExpanded: undefined, isSubIssue: true })).join('')}</div>`
        : '';
      return `
        <div class="roadmap-subrow issue-subrow ${isClosed ? 'is-shipped' : ''}${isCanceled ? ' is-canceled' : ''}${hasOpenPicker ? ' has-open-picker' : ''}" data-issue-row-number="${escapeHtml(attrId)}" data-issue-row-key="${escapeHtml(issueKey)}">
          <div class="roadmap-left">
            ${statusPickerHtml}
            ${issueBadgeHtml}
            ${priorityBadgeHtml}
            <span class="roadmap-title" title="${escapeHtml(displayTitle)}">${escapeHtml(displayTitle)}</span>
          </div>
          <div class="roadmap-right">
            ${parentRefHtml}
            ${typeAndLabelsHtml}
            ${subSummaryHtml}
            ${rightActionHtml}
          </div>
        </div>
        ${nestedHtml}
      `;
    }

    const subIssuesHtml = (hasSubIssues && isExpanded)
      ? `<div class="roadmap-sublist">${issue.subIssues.map((sub) => renderIssueRow(sub, { ...opts, isExpanded: undefined, isSubIssue: true })).join('')}</div>`
      : '';

    return `
      <div class="roadmap-group issue-group" data-issue-group="${escapeHtml(attrId)}">
        <div class="roadmap-row issue-row ${isClosed ? 'is-shipped' : ''}${isCanceled ? ' is-canceled' : ''}${hasOpenPicker ? ' has-open-picker' : ''}" data-issue-row-number="${escapeHtml(attrId)}" data-issue-row-key="${escapeHtml(issueKey)}" ${hasSubIssues ? `data-expand-issue="${escapeHtml(attrId)}" style="cursor:pointer"` : ''}>
          <div class="roadmap-left">
            ${statusPickerHtml}
            ${issueBadgeHtml}
            ${priorityBadgeHtml}
            <span class="roadmap-title" title="${escapeHtml(displayTitle)}">${escapeHtml(displayTitle)}</span>
          </div>
          <div class="roadmap-right">
            ${parentRefHtml}
            ${typeAndLabelsHtml}
            ${subSummaryHtml}
            ${rightActionHtml}
          </div>
        </div>
        ${subIssuesHtml}
      </div>
    `;
  }

  /**
   * Renders a collapsible Issue Bundle container row (`bundle:<slug>`) with bundle title,
   * slug pill, completed/total count, recommended AI model icon, and a `+` button to launch
   * a single worker addressing all open issues in the bundle together.
   *
   * @param {object} bundleGroup
   * @param {object} [opts={}]
   * @returns {string}
   */
  function renderIssueBundleRow(bundleGroup, opts = {}) {
    if (!bundleGroup || typeof bundleGroup !== 'object' || Array.isArray(bundleGroup)) {
      throw new TypeError('CRITICAL: bundleGroup must be a non-null plain object.');
    }
    if (typeof bundleGroup.bundle !== 'string' || !bundleGroup.bundle.trim()) {
      throw new TypeError('CRITICAL: bundleGroup.bundle must be a non-empty string.');
    }
    if (!Array.isArray(bundleGroup.items) || bundleGroup.items.length === 0) {
      throw new TypeError('CRITICAL: bundleGroup.items must be a non-empty Array.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (opts.availableModels !== undefined && !Array.isArray(opts.availableModels)) {
      throw new TypeError('CRITICAL: opts.availableModels must be an Array when provided.');
    }
    if (opts.collapsedIssueBundles !== undefined && opts.collapsedIssueBundles !== null && !(opts.collapsedIssueBundles instanceof Set)) {
      throw new TypeError('CRITICAL: opts.collapsedIssueBundles must be a Set when provided.');
    }

    const slug = bundleGroup.bundle.trim().toLowerCase();
    const collapsedSet = opts.collapsedIssueBundles instanceof Set ? opts.collapsedIssueBundles : new Set();
    const isCollapsed = collapsedSet.has(slug);
    const isExpanded = !isCollapsed;
    const groupCollapsedCls = isCollapsed ? ' is-collapsed' : '';
    const sublistId = `issue-bundle-sublist-${escapeHtml(slug)}`;
    const toggleTitle = isCollapsed ? 'Expand bundle' : 'Collapse bundle';
    const toggleAriaLabel = isCollapsed ? `Expand bundle ${slug}` : `Collapse bundle ${slug}`;
    const availableModels = Array.isArray(opts.availableModels) ? opts.availableModels : [];
    const pendingLaunchSet = opts.pendingIssueNumbers || new Set();

    const openMembers = bundleGroup.items;
    const allMembers = Array.isArray(bundleGroup.allItems) && bundleGroup.allItems.length > 0 ? bundleGroup.allItems : openMembers;
    const openMemberIds = openMembers.map((m) => resolveIssueIdentityUi(m)).filter(Boolean);
    const sortedOpenMemberIds = [...openMemberIds].sort((a, b) => {
      if (a.provider !== b.provider) return a.provider === 'github' ? -1 : 1;
      if (a.provider === 'linear' && a.prefix !== b.prefix) return a.prefix < b.prefix ? -1 : 1;
      return a.number - b.number;
    });
    const allGitHubMembers = sortedOpenMemberIds.length > 0 && sortedOpenMemberIds.every((id) => id.provider === 'github');
    const openKeys = sortedOpenMemberIds.map((id) => id.key);
    const openAttrIds = sortedOpenMemberIds.map((id) => id.attrId);
    const openNums = Array.isArray(bundleGroup.openIssueNumbers) && bundleGroup.openIssueNumbers.length > 0
      ? bundleGroup.openIssueNumbers
      : sortedOpenMemberIds.map((id) => id.number);
    const openRefsLabel = allGitHubMembers ? openNums.map((n) => `#${n}`).join(', ') : (openKeys.length > 0 ? openKeys.join(', ') : openNums.map((n) => `#${n}`).join(', '));
    const openIdsCsv = allGitHubMembers ? openNums.join(',') : (openAttrIds.length > 0 ? openAttrIds.join(',') : openNums.join(','));

    const linkedAtomics = Array.isArray(bundleGroup.activeAtomicProjects) ? bundleGroup.activeAtomicProjects : [];
    const linkedCount = linkedAtomics.length;
    const isAnyWorking = Boolean(bundleGroup.isWorking || linkedAtomics.some((a) => Boolean(a && a.isWorking)));
    const hasActiveWorker = linkedCount > 0 || isAnyWorking;
    const completedCount = typeof bundleGroup.completedCount === 'number'
      ? bundleGroup.completedCount
      : allMembers.filter((m) => String(m.state || 'OPEN').toUpperCase() === 'CLOSED').length;
    const totalCount = typeof bundleGroup.totalCount === 'number' ? bundleGroup.totalCount : allMembers.length;
    const pct = Math.max(0, Math.min(100, Number(bundleGroup.progress?.percent) || 0));

    const displayTitle = typeof bundleGroup.title === 'string' && bundleGroup.title.trim()
      ? bundleGroup.title.trim()
      : formatBundleDisplayTitle(slug);
    const launchTitle = typeof bundleGroup.launchTitle === 'string' && bundleGroup.launchTitle.trim()
      ? bundleGroup.launchTitle.trim()
      : formatBundleLaunchTitle(slug, openMembers);
    const memberSummaryLines = openMembers.map((m) => {
      const id = resolveIssueIdentityUi(m);
      const label = id ? id.key : `#${m.number}`;
      const cleanT = extractInlineBundleTagUi(String(m.title || '')).cleanText || `Issue ${label}`;
      return `${label}: ${cleanT}`;
    });
    const bundleTooltip = `Issue bundle:${slug} (${openMembers.length} open) — ${memberSummaryLines.join(' • ')}`;

    const countMetaHtml = `<span class="roadmap-meta" title="Completed issues in bundle:${escapeHtml(slug)}">${completedCount}/${totalCount}</span>`;
    const modelIconHtml = renderRecommendedModelIcon(bundleGroup.recommendedModel || null, availableModels, {
      showDefault: true,
      isWorking: isAnyWorking
    });

    const isLaunchPending = typeof pendingLaunchSet.has === 'function'
      && (openMemberIds.some((id) => pendingLaunchSet.has(id.attrId) || pendingLaunchSet.has(id.key) || (id.provider === 'github' && pendingLaunchSet.has(id.number)))
        || openNums.some((n) => pendingLaunchSet.has(n) || pendingLaunchSet.has(`#${n}`)));
    let bundleActionHtml;
    if (isLaunchPending) {
      bundleActionHtml = `${modelIconHtml}<button type="button" class="icon-btn is-loading" disabled title="Launching worker for bundle:${escapeHtml(slug)}...">${LOADER_HTML}</button>`;
    } else if (hasActiveWorker) {
      bundleActionHtml = renderActiveWorkerButton(pct, linkedAtomics, {
        conversationId: linkedAtomics[0]?.conversationId || '',
        isWorking: isAnyWorking,
        availableModels,
        recommendedModel: bundleGroup.recommendedModel || null
      });
    } else {
      bundleActionHtml = `${modelIconHtml}<button type="button" class="icon-btn" data-new-sess-bundle="${escapeHtml(slug)}" data-bundle-issues="${escapeHtml(openIdsCsv)}" data-bundle-title="${escapeHtml(launchTitle)}" title="Start single worker session for bundle:${escapeHtml(slug)} (${escapeHtml(openRefsLabel)})">${PLUS_SVG}</button>`;
    }

    const subRowsHtml = `<div id="${sublistId}" class="roadmap-sublist issue-bundle-sublist${isCollapsed ? ' hidden' : ''}"${isCollapsed ? ' hidden aria-hidden="true"' : ''}>${openMembers.map((sub) => renderIssueRow(sub, { ...opts, isExpanded: undefined, isSubIssue: true, insideBundle: true })).join('')}</div>`;

    return `
      <div class="roadmap-group issue-group issue-bundle-group${groupCollapsedCls}" data-issue-bundle-group="${escapeHtml(slug)}">
        <div class="roadmap-row issue-row issue-bundle-row" data-issue-bundle="${escapeHtml(slug)}">
          <div class="roadmap-left">
            <button type="button" class="icon-btn issue-bundle-toggle-btn" data-toggle-issue-bundle="${escapeHtml(slug)}" aria-expanded="${isExpanded ? 'true' : 'false'}" aria-controls="${sublistId}" aria-label="${escapeHtml(toggleAriaLabel)}" title="${escapeHtml(toggleTitle)}">${BUNDLE_LAYERS_SVG}</button>
            <span class="roadmap-title" title="${escapeHtml(bundleTooltip)}">${escapeHtml(displayTitle)}</span>
            <span class="inline-pill issue-bundle-pill" title="${escapeHtml(bundleTooltip)}">${escapeHtml(slug)}</span>
          </div>
          <div class="roadmap-right">
            ${countMetaHtml}
            ${bundleActionHtml}
          </div>
        </div>
        ${subRowsHtml}
      </div>
    `;
  }

  function renderIssueListEntry(entry, opts) {
    if (entry && typeof entry === 'object' && entry.isBundleGroup === true) {
      return renderIssueBundleRow(entry, opts);
    }
    return renderIssueRow(entry, opts);
  }

  /**
   * Renders a plain, non-collapsible wave subsection inside the Issues Open / In Progress section.
   *
   * @param {{ sectionKey: string, title: string, items: Array<object> }} group
   * @param {object} [opts={}]
   * @returns {string}
   */
  function renderIssuesWaveSubsection(group, opts = {}) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) {
      throw new TypeError('CRITICAL: group must be a non-null plain object.');
    }
    if (typeof group.sectionKey !== 'string' || !group.sectionKey.trim()) {
      throw new TypeError('CRITICAL: group.sectionKey must be a non-empty string.');
    }
    if (typeof group.title !== 'string' || !group.title.trim()) {
      throw new TypeError('CRITICAL: group.title must be a non-empty string.');
    }
    if (!Array.isArray(group.items)) {
      throw new TypeError('CRITICAL: group.items must be an Array.');
    }
    if (opts !== undefined && (!opts || typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }

    const safeKey = escapeHtml(group.sectionKey.trim());
    const listId = `issues-list-${safeKey}`;
    const rowsHtml = group.items.map((iss) => renderIssueListEntry(iss, opts)).join('');
    const countHtml = group.showCount === true
      ? `<span class="roadmap-subsection-count" style="font-size:var(--font-size-small);opacity:0.72;margin-left:6px">(${group.items.length})</span>`
      : '';
    const targetDateHtml = (typeof group.targetDate === 'string' && group.targetDate.trim())
      ? `<span class="roadmap-subsection-meta" style="font-size:var(--font-size-small);opacity:0.72;margin-left:auto" title="Target date">${escapeHtml(group.targetDate.trim())}</span>`
      : '';
    return `
      <div class="roadmap-subsection issues-subsection" data-issues-section="${safeKey}">
        <div class="roadmap-subsection-header" style="${targetDateHtml ? 'display:flex;align-items:center;gap:4px' : ''}">
          <span class="roadmap-subsection-title">${escapeHtml(group.title)}</span>${countHtml}${targetDateHtml}
        </div>
        <div id="${listId}" class="roadmap-list issues-list">${rowsHtml}</div>
      </div>
    `;
  }

  /**
   * Renders the on-demand "Load more (showing X of Y)" pagination control for an Issues section.
   * Returns an empty string when no additional issues remain to load.
   * @param {{
   *   sectionKey: string,
   *   shownCount: number,
   *   totalCount: number,
   *   hasMore?: boolean,
   *   hasMoreRemote?: boolean,
   *   isLoading?: boolean,
   *   isExpanded?: boolean
   * }} opts
   * @returns {string}
   */
  function renderIssuesLoadMoreButton(opts) {
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (typeof opts.sectionKey !== 'string' || !opts.sectionKey.trim()) {
      throw new TypeError('CRITICAL: opts.sectionKey must be a non-empty string.');
    }
    if (typeof opts.shownCount !== 'number' || !Number.isInteger(opts.shownCount) || opts.shownCount < 0) {
      throw new TypeError('CRITICAL: opts.shownCount must be a non-negative integer.');
    }
    if (typeof opts.totalCount !== 'number' || !Number.isInteger(opts.totalCount) || opts.totalCount < 0) {
      throw new TypeError('CRITICAL: opts.totalCount must be a non-negative integer.');
    }
    if (opts.isLoading !== undefined && typeof opts.isLoading !== 'boolean') {
      throw new TypeError('CRITICAL: opts.isLoading must be a boolean when provided.');
    }
    const hasMore = opts.hasMore !== undefined
      ? Boolean(opts.hasMore)
      : (opts.shownCount < opts.totalCount || Boolean(opts.hasMoreRemote));
    if (!hasMore) return '';

    const safeKey = escapeHtml(opts.sectionKey.trim());
    const isLoading = Boolean(opts.isLoading);
    const isExpanded = opts.isExpanded !== undefined ? Boolean(opts.isExpanded) : true;
    const hiddenCls = isExpanded ? '' : ' hidden';
    const effectiveTotal = Math.max(opts.totalCount, opts.shownCount);
    const label = isLoading
      ? `Loading more… (showing ${opts.shownCount} of ${effectiveTotal})`
      : `Load more (showing ${opts.shownCount} of ${effectiveTotal})`;
    return `
      <div class="issues-load-more-row${hiddenCls}" data-issues-load-more-row="${safeKey}">
        <button type="button" class="btn btn-ghost issues-load-more-btn" data-load-more-issues="${safeKey}" ${isLoading ? 'disabled' : ''}>${escapeHtml(label)}</button>
      </div>
    `;
  }

  /**
   * Renders a collapsible Issues section (`open` or `completed`) with a header count and `.issues-list`.
   *
   * @param {{
   *   sectionKey: string,
   *   title: string,
   *   items: Array<object>,
   *   subsections?: Array<object>,
   *   isExpanded: boolean,
   *   expandedIssues?: Set<number|string>,
   *   pendingIssueNumbers?: Set<number>|Map<number, number>,
   *   pendingIssueStateNums?: Set<number>,
   *   availableModels?: Array<object>,
   *   repoWebUrl?: string|null,
   *   emptyHint?: string
   * }} opts
   * @returns {string}
   */
  function renderIssuesSection(opts) {
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    const { sectionKey, title, items, isExpanded, emptyHint } = opts;
    if (typeof sectionKey !== 'string' || !sectionKey.trim()) {
      throw new TypeError('CRITICAL: opts.sectionKey must be a non-empty string.');
    }
    if (typeof title !== 'string' || !title.trim()) {
      throw new TypeError('CRITICAL: opts.title must be a non-empty string.');
    }
    if (!Array.isArray(items)) {
      throw new TypeError('CRITICAL: opts.items must be an Array.');
    }
    if (typeof isExpanded !== 'boolean') {
      throw new TypeError('CRITICAL: opts.isExpanded must be a boolean.');
    }
    if (opts.availableModels !== undefined && !Array.isArray(opts.availableModels)) {
      throw new TypeError('CRITICAL: opts.availableModels must be an Array when provided.');
    }
    if (opts.subsections !== undefined && !Array.isArray(opts.subsections)) {
      throw new TypeError('CRITICAL: opts.subsections must be an Array when provided.');
    }

    if (opts.pagination !== undefined && opts.pagination !== null && (typeof opts.pagination !== 'object' || Array.isArray(opts.pagination))) {
      throw new TypeError('CRITICAL: opts.pagination must be a plain object when provided.');
    }
    if (opts.emptyHintHtml !== undefined && opts.emptyHintHtml !== null && typeof opts.emptyHintHtml !== 'string') {
      throw new TypeError('CRITICAL: opts.emptyHintHtml must be a string when provided.');
    }

    const rowOpts = {
      expandedIssues: opts.expandedIssues instanceof Set ? opts.expandedIssues : new Set(),
      collapsedIssueBundles: opts.collapsedIssueBundles instanceof Set ? opts.collapsedIssueBundles : new Set(),
      pendingIssueNumbers: opts.pendingIssueNumbers,
      pendingIssueStateNums: opts.pendingIssueStateNums,
      pendingIssueUpdateNums: opts.pendingIssueUpdateNums,
      openIssuePickerKey: typeof opts.openIssuePickerKey === 'string' ? opts.openIssuePickerKey : null,
      availableModels: Array.isArray(opts.availableModels) ? opts.availableModels : [],
      repoWebUrl: opts.repoWebUrl || null
    };
    const displayCount = typeof opts.totalCount === 'number' && Number.isInteger(opts.totalCount) && opts.totalCount >= 0
      ? opts.totalCount
      : items.length;
    const loadedCount = typeof opts.loadedCount === 'number' && Number.isInteger(opts.loadedCount) && opts.loadedCount >= 0
      ? opts.loadedCount
      : null;
    const isCappedCount = loadedCount !== null && displayCount > loadedCount;
    const countBadgeText = isCappedCount ? `(${loadedCount} of ${displayCount})` : `(${displayCount})`;
    const countBadgeTitleAttr = isCappedCount
      ? ` title="Showing ${loadedCount} most recent of ${displayCount} total"`
      : '';
    const listHiddenCls = isExpanded ? '' : ' hidden';
    const sectionCollapsedCls = isExpanded ? '' : ' is-collapsed';
    const safeKey = escapeHtml(sectionKey.trim());
    const listId = `issues-list-${safeKey}`;

    let bodyHtml;
    if (Array.isArray(opts.subsections) && opts.subsections.length > 0) {
      const subsectionsHtml = opts.subsections
        .map((grp) => renderIssuesWaveSubsection(grp, rowOpts))
        .join('');
      bodyHtml = `<div id="${listId}" class="roadmap-subsections issues-subsections${listHiddenCls}">${subsectionsHtml}</div>`;
    } else if (items.length === 0) {
      const emptyBodyHtml = (typeof opts.emptyHintHtml === 'string' && opts.emptyHintHtml.length > 0)
        ? opts.emptyHintHtml
        : escapeHtml(emptyHint || '');
      bodyHtml = `<div id="${listId}" class="roadmap-empty-text issues-empty-text${listHiddenCls}">${emptyBodyHtml}</div>`;
    } else {
      const rowsHtml = items.map((iss) => renderIssueListEntry(iss, rowOpts)).join('');
      bodyHtml = `<div id="${listId}" class="roadmap-list issues-list${listHiddenCls}">${rowsHtml}</div>`;
    }

    const loadMoreHtml = (opts.pagination && opts.pagination.hasMore)
      ? renderIssuesLoadMoreButton({
          sectionKey: sectionKey.trim(),
          shownCount: typeof opts.pagination.shownCount === 'number' && Number.isInteger(opts.pagination.shownCount)
            ? opts.pagination.shownCount
            : (loadedCount !== null ? loadedCount : items.length),
          totalCount: typeof opts.pagination.totalCount === 'number' && Number.isInteger(opts.pagination.totalCount)
            ? opts.pagination.totalCount
            : displayCount,
          hasMore: Boolean(opts.pagination.hasMore),
          hasMoreRemote: Boolean(opts.pagination.hasMoreRemote),
          isLoading: Boolean(opts.pagination.isLoading),
          isExpanded
        })
      : '';

    return `
      <section class="roadmap-section issues-section${sectionCollapsedCls}" data-issues-section="${safeKey}">
        <button type="button" class="roadmap-section-header" data-toggle-issues-section="${safeKey}" aria-expanded="${isExpanded}" aria-controls="${listId}">
          <span class="roadmap-section-chevron" aria-hidden="true">${isExpanded ? '▾' : '▸'}</span>
          <span class="roadmap-section-title">${escapeHtml(title)}</span>
          <span class="roadmap-section-count"${countBadgeTitleAttr}>${countBadgeText}</span>
        </button>
        ${bodyHtml}
        ${loadMoreHtml}
      </section>
    `;
  }

  function renderWorkspaceTabPanel(state, viewOpts) {
    if (!state || typeof state !== 'object' || !state.workspace || typeof state.workspace !== 'object') {
      throw new TypeError('CRITICAL: state with a valid workspace object is required.');
    }
    if (!viewOpts || typeof viewOpts !== 'object') throw new TypeError('CRITICAL: viewOpts must be a non-null object.');
    const { activeTab, scratchExpanded, openGitDropdownId, openOverflowMenuId, pendingGitIds, pendingGitActions, pendingArchiveIds, gitActionErrors, archiveProgressMap, archiveActionErrors } = viewOpts;
    if (activeTab !== 'issues' && activeTab !== 'workers') {
      throw new TypeError('CRITICAL: viewOpts.activeTab must be "issues" or "workers".');
    }
    if (typeof scratchExpanded !== 'boolean') throw new TypeError('CRITICAL: viewOpts.scratchExpanded must be a boolean.');

    const ws = state.workspace;

    if (activeTab === 'issues') {
      const issuesSortMode = (viewOpts.issuesSortMode !== undefined && viewOpts.issuesSortMode !== null)
        ? viewOpts.issuesSortMode
        : DEFAULT_ISSUES_SORT_MODE;
      if (typeof issuesSortMode !== 'string' || !VALID_ISSUES_SORT_MODES.has(issuesSortMode)) {
        throw new TypeError(`CRITICAL: viewOpts.issuesSortMode must be one of: ${Array.from(VALID_ISSUES_SORT_MODES).join(', ')}.`);
      }
      if (viewOpts.issuesSections !== undefined && viewOpts.issuesSections !== null) {
        if (typeof viewOpts.issuesSections !== 'object' || Array.isArray(viewOpts.issuesSections)) {
          throw new TypeError('CRITICAL: viewOpts.issuesSections must be a non-null plain object.');
        }
      }
      if (viewOpts.issuesFiltersExpanded !== undefined && viewOpts.issuesFiltersExpanded !== null && typeof viewOpts.issuesFiltersExpanded !== 'boolean') {
        throw new TypeError('CRITICAL: viewOpts.issuesFiltersExpanded must be a boolean when provided.');
      }
      if (viewOpts.issuesSortDrawerExpanded !== undefined && viewOpts.issuesSortDrawerExpanded !== null && typeof viewOpts.issuesSortDrawerExpanded !== 'boolean') {
        throw new TypeError('CRITICAL: viewOpts.issuesSortDrawerExpanded must be a boolean when provided.');
      }
      const issuesGroupBy = (viewOpts.issuesGroupBy !== undefined && viewOpts.issuesGroupBy !== null)
        ? String(viewOpts.issuesGroupBy).trim().toLowerCase()
        : DEFAULT_ISSUES_GROUP_BY;
      if (!VALID_ISSUES_GROUP_BY.has(issuesGroupBy)) {
        throw new TypeError(`CRITICAL: viewOpts.issuesGroupBy must be one of: ${Array.from(VALID_ISSUES_GROUP_BY).join(', ')}.`);
      }
      const issuesOrderBy = (viewOpts.issuesOrderBy !== undefined && viewOpts.issuesOrderBy !== null)
        ? String(viewOpts.issuesOrderBy).trim().toLowerCase()
        : DEFAULT_ISSUES_ORDER_BY;
      if (!VALID_ISSUES_ORDER_BY.has(issuesOrderBy)) {
        throw new TypeError(`CRITICAL: viewOpts.issuesOrderBy must be one of: ${Array.from(VALID_ISSUES_ORDER_BY).join(', ')}.`);
      }
      const hasExplicitOrderBy = viewOpts.issuesOrderBy !== undefined && viewOpts.issuesOrderBy !== null;
      const issuesFiltersExpanded = Boolean(viewOpts.issuesFiltersExpanded);
      const issuesSortDrawerExpanded = Boolean(viewOpts.issuesSortDrawerExpanded);
      const issuesNowMs = (typeof viewOpts.nowMs === 'number' && Number.isFinite(viewOpts.nowMs)) ? viewOpts.nowMs : Date.now();
      const issuesSections = viewOpts.issuesSections || {};
      const rawSearchQuery = typeof viewOpts.issuesSearchQuery === 'string' ? viewOpts.issuesSearchQuery : '';
      const trimmedSearchQuery = rawSearchQuery.trim();
      const customViews = Array.isArray(viewOpts.issueViews)
        ? viewOpts.issueViews
        : (Array.isArray(ws.issueViews) ? ws.issueViews : []);
      const allIssueViews = resolveWorkspaceIssueViews(customViews);
      const requestedViewId = typeof viewOpts.activeIssueViewId === 'string' ? viewOpts.activeIssueViewId : 'all';
      let effectiveSearchQuery = trimmedSearchQuery;
      if (!effectiveSearchQuery && requestedViewId && requestedViewId !== 'all') {
        const matchedReqView = allIssueViews.find((v) => v.id === requestedViewId.trim().toLowerCase());
        if (matchedReqView && matchedReqView.query) {
          effectiveSearchQuery = matchedReqView.query;
        }
      }
      const displaySearchQuery = rawSearchQuery || effectiveSearchQuery;
      const resolvedActiveViewId = resolveActiveIssueViewId(allIssueViews, requestedViewId, effectiveSearchQuery);
      const isSearchActive = effectiveSearchQuery.length > 0;
      const canSaveView = Boolean(isSearchActive && resolvedActiveViewId === null);
      const isSearchingIssues = Boolean(viewOpts.isSearchingIssues);
      const isClosedOnlyQuery = isSearchActive && /\b(?:is|state):closed\b/i.test(effectiveSearchQuery) && !/\b(?:is|state):open\b/i.test(effectiveSearchQuery);

      const openExpanded = typeof issuesSections.openExpanded === 'boolean' ? issuesSections.openExpanded : true;
      const completedExpanded = isClosedOnlyQuery
        ? true
        : (typeof issuesSections.completedExpanded === 'boolean' ? issuesSections.completedExpanded : false);

      const sourceIssues = Array.isArray(viewOpts.issuesList) ? viewOpts.issuesList : ws.issues;
      const rawIssues = Array.isArray(sourceIssues) ? sourceIssues.filter((i) => i && typeof i === 'object' && !Array.isArray(i)) : [];
      const rawAtomicsForIssues = Array.isArray(state.atomicProjects) ? state.atomicProjects : null;
      const allKeysSet = new Set();
      const allNumbersSet = new Set();
      for (const i of rawIssues) {
        const idInfo = resolveIssueIdentityUi(i);
        if (idInfo && idInfo.key) allKeysSet.add(idInfo.key);
        const num = Number(i.number);
        if (Number.isInteger(num) && num > 0 && (!idInfo || idInfo.provider === 'github')) {
          allNumbersSet.add(num);
        }
      }
      const enrichedTopLevelIssues = rawIssues
        .filter((i) => {
          const rawParentKey = typeof i.parentIssueKey === 'string' && i.parentIssueKey.trim()
            ? (parseIssueRefCardsUi(i.parentIssueKey)?.key || i.parentIssueKey.trim().toUpperCase())
            : null;
          const parentNum = Number(i.parentIssueNumber);
          const fallbackParentKey = (Number.isInteger(parentNum) && parentNum > 0) ? `#${parentNum}` : null;
          const isChild = (rawParentKey && allKeysSet.has(rawParentKey))
            || (fallbackParentKey && allKeysSet.has(fallbackParentKey))
            || (Number.isInteger(parentNum) && parentNum > 0 && allNumbersSet.has(parentNum));
          return !isChild;
        })
        .map((i) => enrichIssueForUiIfNeeded(i, rawAtomicsForIssues));
      const topLevelIssues = (isSearchActive && viewOpts.issuesSearchServerApplied !== true)
        ? filterIssuesForUi(enrichedTopLevelIssues, effectiveSearchQuery)
        : enrichedTopLevelIssues;

      const orderedIssues = (issuesSortMode === 'wave' && !hasExplicitOrderBy)
        ? sortIssuesByWave(topLevelIssues).map((iss) => {
            if (Array.isArray(iss.subIssues) && iss.subIssues.some((sub) => sub && resolveEffectiveIssueWave(sub))) {
              return { ...iss, subIssues: sortIssuesByWave(iss.subIssues) };
            }
            return iss;
          })
        : topLevelIssues;

      const availableModels = Array.isArray(viewOpts.availableModels)
        ? viewOpts.availableModels
        : (Array.isArray(state.availableModels) ? state.availableModels : []);
      if (viewOpts.collapsedIssueBundles !== undefined && viewOpts.collapsedIssueBundles !== null && !(viewOpts.collapsedIssueBundles instanceof Set)) {
        throw new TypeError('CRITICAL: viewOpts.collapsedIssueBundles must be a Set when provided.');
      }
      const collapsedIssueBundles = viewOpts.collapsedIssueBundles instanceof Set ? viewOpts.collapsedIssueBundles : new Set();
      const expandedIssues = viewOpts.expandedIssues instanceof Set ? viewOpts.expandedIssues : new Set();
      const pendingIssueNumbers = viewOpts.pendingIssueNumbers;
      const pendingIssueStateNums = viewOpts.pendingIssueStateNums instanceof Set ? viewOpts.pendingIssueStateNums : new Set();
      const pendingIssueUpdateNums = viewOpts.pendingIssueUpdateNums instanceof Set ? viewOpts.pendingIssueUpdateNums : new Set();
      const openIssuePickerKey = typeof viewOpts.openIssuePickerKey === 'string' ? viewOpts.openIssuePickerKey : null;
      const isRefreshingIssues = Boolean(viewOpts.isRefreshingIssues);
      const isLoadingIssuesInitial = Boolean(viewOpts.isLoadingIssuesInitial);
      const issuesPagination = (viewOpts.issuesPagination && typeof viewOpts.issuesPagination === 'object' && !Array.isArray(viewOpts.issuesPagination))
        ? viewOpts.issuesPagination
        : null;
      const isLinearTracker = typeof ws.issueTracker === 'string' && ws.issueTracker.trim().toLowerCase() === 'linear';
      const trackerDisplayName = (typeof ws.trackerDisplayName === 'string' && ws.trackerDisplayName.trim())
        ? ws.trackerDisplayName.trim()
        : (isLinearTracker ? 'Linear' : 'GitHub');
      const trackerCapabilities = (ws.trackerCapabilities && typeof ws.trackerCapabilities === 'object' && !Array.isArray(ws.trackerCapabilities))
        ? ws.trackerCapabilities
        : null;
      const trackerStatus = (ws.trackerStatus && typeof ws.trackerStatus === 'object' && !Array.isArray(ws.trackerStatus))
        ? ws.trackerStatus
        : null;
      const linearCreds = (viewOpts.linearCredentials && typeof viewOpts.linearCredentials === 'object' && !Array.isArray(viewOpts.linearCredentials))
        ? viewOpts.linearCredentials
        : ((state.linearCredentials && typeof state.linearCredentials === 'object' && !Array.isArray(state.linearCredentials))
            ? state.linearCredentials
            : ((ws.linearCredentials && typeof ws.linearCredentials === 'object' && !Array.isArray(ws.linearCredentials))
                ? ws.linearCredentials
                : null));
      const hasLinearApiKey = Boolean(linearCreds && linearCreds.hasLinearApiKey);
      const linearTeam = typeof ws.linear?.team === 'string' ? ws.linear.team.trim() : '';
      const linearProject = typeof ws.linear?.project === 'string' ? ws.linear.project.trim() : '';
      const linearTarget = [linearTeam, linearProject].filter(Boolean).join(' / ');
      const linearHintText = linearTarget ? `Linear · ${linearTarget}` : 'Linear · Unbound';
      const repoWebUrl = typeof ws.repoWebUrl === 'string' && ws.repoWebUrl.trim() ? ws.repoWebUrl.trim().replace(/\/+$/, '') : '';
      const repoSlugMatch = repoWebUrl.match(/github\.com\/([^/]+\/[^/]+)$/i);
      const repoHintHtml = trackerStatus
        ? (trackerStatus.subtitleUrl
            ? `<a class="section-hint issue-repo-link" href="${escapeHtml(trackerStatus.subtitleUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(trackerStatus.hintTitle || `Open ${trackerStatus.subtitleUrl} in browser`)}">${escapeHtml(trackerStatus.subtitle || trackerStatus.subtitleUrl)}</a>`
            : `<span class="section-hint${trackerStatus.provider === 'linear' ? ' issue-linear-label' : ''}" title="${escapeHtml(trackerStatus.hintTitle || `${trackerDisplayName} Issue Tracker`)}">${escapeHtml(trackerStatus.subtitle || trackerDisplayName)}</span>`)
        : (isLinearTracker
            ? `<span class="section-hint issue-linear-label" title="Linear Issue Tracker">${escapeHtml(linearHintText)}</span>`
            : (repoWebUrl
                ? `<a class="section-hint issue-repo-link" href="${escapeHtml(`${repoWebUrl}/issues`)}" target="_blank" rel="noopener noreferrer" title="Open ${escapeHtml(`${repoWebUrl}/issues`)} in browser">${escapeHtml(repoSlugMatch ? repoSlugMatch[1] : repoWebUrl)}</a>`
                : `<span class="section-hint" title="Local GitHub issues snapshot (.solony/issues.json)">.solony/issues.json</span>`));

      const rawOpenIssues = orderedIssues.filter((i) => String(i.state || 'OPEN').toUpperCase() !== 'CLOSED');
      const closedIssues = orderedIssues.filter((i) => String(i.state || 'OPEN').toUpperCase() === 'CLOSED');
      const issuesMeta = (!isSearchActive && ws.issuesMeta && typeof ws.issuesMeta === 'object' && !Array.isArray(ws.issuesMeta))
        ? ws.issuesMeta
        : null;
      const openPag = issuesPagination && issuesPagination.open && typeof issuesPagination.open === 'object'
        ? issuesPagination.open
        : null;
      const closedPag = issuesPagination && issuesPagination.closed && typeof issuesPagination.closed === 'object'
        ? issuesPagination.closed
        : null;
      const openTotalCount = (openPag && Number.isInteger(openPag.totalCount))
        ? Math.max(openPag.totalCount, rawOpenIssues.length)
        : ((issuesMeta && issuesMeta.openTruncated && Number.isInteger(issuesMeta.openCount))
            ? issuesMeta.openCount
            : rawOpenIssues.length);
      const openLoadedCount = (openPag && openPag.hasMore) || (issuesMeta && issuesMeta.openTruncated)
        ? rawOpenIssues.length
        : undefined;
      const closedTotalCount = (closedPag && Number.isInteger(closedPag.totalCount))
        ? Math.max(closedPag.totalCount, closedIssues.length)
        : ((issuesMeta && issuesMeta.closedTruncated && Number.isInteger(issuesMeta.closedCount))
            ? issuesMeta.closedCount
            : closedIssues.length);
      const closedLoadedCount = (closedPag && closedPag.hasMore) || (issuesMeta && issuesMeta.closedTruncated)
        ? closedIssues.length
        : undefined;
      const headerTotalCount = (openPag || closedPag)
        ? (openTotalCount + closedTotalCount)
        : ((issuesMeta && (issuesMeta.openTruncated || issuesMeta.closedTruncated) && Number.isInteger(issuesMeta.openCount) && Number.isInteger(issuesMeta.closedCount))
            ? (issuesMeta.openCount + issuesMeta.closedCount)
            : topLevelIssues.length);

      const wavePromotion = issuesGroupBy === 'wave'
        ? promoteActionableSubIssuesForWave(rawOpenIssues, topLevelIssues)
        : { openIssues: rawOpenIssues, allIssues: topLevelIssues };
      const bundledOpenEntries = groupOpenIssuesIntoBundles(wavePromotion.openIssues, wavePromotion.allIssues);
      const orderedOpenEntries = hasExplicitOrderBy
        ? sortIssueEntriesByOrder(bundledOpenEntries, issuesOrderBy)
        : (issuesSortMode === 'wave' ? sortIssuesByWave(bundledOpenEntries) : bundledOpenEntries);
      const openEntries = (issuesGroupBy === 'wave' && !hasExplicitOrderBy && issuesSortMode === 'wave')
        ? orderedOpenEntries
        : orderedOpenEntries;
      const issueGrouping = groupOpenIssuesByMode(openEntries, issuesGroupBy, { nowMs: issuesNowMs });
      const orderedClosedIssues = sortClosedIssuesDesc(closedIssues);
      const closedGrouping = groupClosedIssuesByRecency(orderedClosedIssues, { nowMs: issuesNowMs });

      let openEmptyHintHtml;
      let openEmptyHint;
      if (isLoadingIssuesInitial || isSearchingIssues) {
        openEmptyHint = isSearchActive
          ? (isLinearTracker ? 'Searching Linear issues…' : 'Searching GitHub issues…')
          : (isLinearTracker ? 'Loading Linear issues…' : 'Loading GitHub issues…');
      } else if (isSearchActive) {
        openEmptyHint = 'No open issues match this search or view';
      } else if (isLinearTracker && !hasLinearApiKey) {
        openEmptyHint = 'Linear API key not configured — open Settings → Integrations to add your key.';
        openEmptyHintHtml = 'Linear API key not configured — open <button type="button" class="issues-empty-action-link" data-open-settings="integrations">Settings → Integrations</button> to add your key.';
      } else if (isLinearTracker && !linearTarget) {
        openEmptyHint = 'No Linear team or project selected — open Settings → Integrations.';
        openEmptyHintHtml = 'No Linear team or project selected — open <button type="button" class="issues-empty-action-link" data-open-settings="integrations">Settings → Integrations</button>.';
      } else {
        openEmptyHint = 'No open or in-progress issues';
      }
      const closedEmptyHint = (isLoadingIssuesInitial || isSearchingIssues)
        ? (isSearchActive ? 'Searching closed issues…' : 'Loading closed issues…')
        : (isSearchActive ? 'No closed issues match this search or view' : 'No closed issues');

      const savedViewsHtml = renderIssueSavedViewsBar({
        views: allIssueViews,
        activeViewId: resolvedActiveViewId,
        searchQuery: effectiveSearchQuery
      });
      const searchBarHtml = renderIssuesSearchBar({
        searchQuery: displaySearchQuery,
        isSearching: isSearchingIssues,
        canSaveView
      });
      const activeViewObj = resolvedActiveViewId
        ? allIssueViews.find((v) => v.id === resolvedActiveViewId) || null
        : null;
      const hasCollapsedActiveFilter = !issuesFiltersExpanded && isSearchActive;
      const activeFilterChipHtml = renderIssuesActiveFilterChip({
        searchQuery: effectiveSearchQuery,
        activeView: activeViewObj,
        isExpanded: issuesFiltersExpanded
      });

      const openSectionHtml = renderIssuesSection({
        sectionKey: 'open',
        title: 'Open / In Progress',
        items: openEntries,
        totalCount: openTotalCount,
        loadedCount: openLoadedCount,
        pagination: openPag ? { ...openPag, shownCount: rawOpenIssues.length, totalCount: openTotalCount } : undefined,
        subsections: issueGrouping.hasGroups ? issueGrouping.groups : undefined,
        isExpanded: openExpanded,
        expandedIssues,
        collapsedIssueBundles,
        pendingIssueNumbers,
        pendingIssueStateNums,
        pendingIssueUpdateNums,
        openIssuePickerKey,
        availableModels,
        repoWebUrl,
        emptyHint: openEmptyHint,
        emptyHintHtml: openEmptyHintHtml
      });
      const completedSectionHtml = renderIssuesSection({
        sectionKey: 'completed',
        title: 'Completed / Closed',
        items: orderedClosedIssues,
        totalCount: closedTotalCount,
        loadedCount: closedLoadedCount,
        pagination: closedPag ? { ...closedPag, shownCount: orderedClosedIssues.length, totalCount: closedTotalCount } : undefined,
        subsections: closedGrouping.hasGroups ? closedGrouping.groups : undefined,
        isExpanded: completedExpanded,
        expandedIssues,
        pendingIssueNumbers,
        pendingIssueStateNums,
        pendingIssueUpdateNums,
        openIssuePickerKey,
        availableModels,
        repoWebUrl,
        emptyHint: closedEmptyHint
      });

      const issueHasMilestone = (iss) => {
        if (!iss || typeof iss !== 'object') return false;
        if (iss.milestone && typeof iss.milestone === 'object' && typeof iss.milestone.name === 'string' && iss.milestone.name.trim()) {
          return true;
        }
        return Array.isArray(iss.subIssues) && iss.subIssues.some(issueHasMilestone);
      };
      const supportsMilestones = trackerCapabilities ? Boolean(trackerCapabilities.milestones) : true;
      const hasMilestoneContext = Boolean(
        supportsMilestones && (
          (isLinearTracker && (
            (ws.linear && (ws.linear.project || ws.linear.team)) ||
            (ws.linearMilestones && Array.isArray(ws.linearMilestones.milestones) && ws.linearMilestones.milestones.length > 0)
          )) ||
          issuesGroupBy === 'milestone' ||
          rawIssues.some(issueHasMilestone)
        )
      );
      const sortToggleBtnHtml = renderIssuesSortToggleButton({
        isExpanded: issuesSortDrawerExpanded,
        groupBy: issuesGroupBy,
        orderBy: issuesOrderBy
      });
      const sortDrawerHtml = renderIssuesSortDrawer({
        isExpanded: issuesSortDrawerExpanded,
        groupBy: issuesGroupBy,
        orderBy: issuesOrderBy,
        showMilestoneOption: hasMilestoneContext
      });

      return `
        <div id="tab-panel-issues" class="tab-panel" role="tabpanel">
          <div>
            <div class="section-header">
              <div>
                ${isSearchActive ? `<h4 class="section-title">Matching Issues (${headerTotalCount})</h4>` : ''}
                ${repoHintHtml}
              </div>
              <div class="header-actions-row issues-header-actions">
                ${activeFilterChipHtml}
                <button type="button" class="btn btn-ghost issues-filter-toggle-btn${issuesFiltersExpanded ? ' is-expanded' : ''}${hasCollapsedActiveFilter ? ' has-active-filter' : ''}" id="btn-toggle-issues-filters" aria-expanded="${issuesFiltersExpanded ? 'true' : 'false'}" aria-label="Toggle search and saved views (/)" title="Search &amp; Saved Views (/)">${SEARCH_SVG}${hasCollapsedActiveFilter ? '<span class="issues-filter-active-dot" aria-hidden="true"></span>' : ''}</button>
                ${sortToggleBtnHtml}
                <button type="button" class="btn btn-ghost" id="btn-refresh-issues" ${isRefreshingIssues ? 'disabled' : ''} title="Refresh ${escapeHtml(trackerDisplayName)} issues and labels">${isRefreshingIssues ? '↻ Syncing…' : '↻ Refresh'}</button>
              </div>
            </div>
            <div class="issues-toolbar-stack${issuesFiltersExpanded ? '' : ' is-collapsed'}"${issuesFiltersExpanded ? '' : ' hidden aria-hidden="true"'}>
              ${savedViewsHtml}
              ${searchBarHtml}
            </div>
            ${sortDrawerHtml}
            <div class="roadmap-sections issues-sections">
              ${openSectionHtml}
              ${completedSectionHtml}
            </div>
          </div>
        </div>
      `;
    }

    const sortMode = (viewOpts.sortMode !== undefined && viewOpts.sortMode !== null)
      ? viewOpts.sortMode
      : DEFAULT_SORT_MODE;
    if (typeof sortMode !== 'string' || !VALID_SORT_MODES.has(sortMode)) {
      throw new TypeError(`CRITICAL: viewOpts.sortMode must be one of: ${Array.from(VALID_SORT_MODES).join(', ')}.`);
    }

    const cardOpts = {
      openGitDropdownId: openGitDropdownId || null,
      openOverflowMenuId: openOverflowMenuId || null,
      pendingGitIds: pendingGitIds instanceof Set ? pendingGitIds : new Set(),
      pendingGitActions: pendingGitActions instanceof Map ? pendingGitActions : new Map(),
      pendingArchiveIds: pendingArchiveIds instanceof Set ? pendingArchiveIds : new Set(),
      gitActionErrors: gitActionErrors instanceof Map ? gitActionErrors : new Map(),
      archiveProgressMap: archiveProgressMap instanceof Map ? archiveProgressMap : new Map(),
      archiveActionErrors: archiveActionErrors instanceof Map ? archiveActionErrors : new Map(),
      minimizedCardIds: viewOpts.minimizedCardIds instanceof Set ? viewOpts.minimizedCardIds : new Set(),
      availableModels: Array.isArray(viewOpts.availableModels) ? viewOpts.availableModels : (Array.isArray(state.availableModels) ? state.availableModels : []),
      repoWebUrl: ws.repoWebUrl || null,
      issues: ws.issues || []
    };

    const rawAtomics = Array.isArray(state.atomicProjects) ? state.atomicProjects : [];
    const rawScratch = Array.isArray(state.scratchSessions) ? state.scratchSessions : [];

    const activeCards = (sortMode !== 'manual')
      ? sortBoardCards(rawAtomics, { sortMode })
      : rawAtomics;

    const activeHtml = activeCards.map((item) => renderSessionCard(item, false, cardOpts)).join('');

    const scratchList = (sortMode !== 'manual')
      ? sortBoardCards(rawScratch, { sortMode })
      : rawScratch;
    const scratchHtml = scratchList.map((s) => renderSessionCard(s, true, cardOpts)).join('');

    return `
      <div id="tab-panel-workers" class="tab-panel" role="tabpanel">
        <div>
          <div class="section-header">
            <div>
              <h4 id="active-workers-title" class="section-title">Active Workers (${activeCards.length})</h4>
            </div>
            <div class="header-actions-row" style="display:flex;align-items:center;gap:8px">
              ${renderWorkersSortSelect(sortMode)}
              <button class="btn btn-primary" id="btn-launch-worker">+ Worker</button>
            </div>
          </div>
          <div id="active-board-grid" class="card-grid" data-empty-hint="No active workers">${activeHtml}</div>
        </div>
        <div class="scratch-tray-section${scratchExpanded ? ' is-expanded' : ' is-collapsed'}">
          <div class="section-header">
            <h4 id="scratch-tray-title" class="section-title">Untracked (${scratchList.length})</h4>
            <button class="btn btn-ghost" id="btn-toggle-scratch">${scratchExpanded ? 'Hide' : 'Show'}</button>
          </div>
          <div id="scratch-tray-grid" class="card-grid${scratchExpanded ? '' : ' is-collapsed'}" data-collapsed="${scratchExpanded ? 'false' : 'true'}" data-empty-hint="No scratch sessions" data-drop-hint="Drop here to untrack">${scratchExpanded ? scratchHtml : ''}</div>
        </div>
      </div>
    `;
  }

  /**
   * Renders a single horizontal workspace section inside the Program HQ Portfolio view.
   * Flattens workspace headers into clean collapsible section dividers with compact counters,
   * formatted paths, default-collapsed idle workspaces, and a `⋯` overflow menu.
   * @param {object} wsEntry
   * @param {object} [viewOpts={}]
   * @returns {string}
   */
  function renderProgramWorkspaceSection(wsEntry, viewOpts = {}) {
    if (!wsEntry || typeof wsEntry !== 'object' || Array.isArray(wsEntry)) {
      throw new TypeError('CRITICAL: wsEntry must be a non-null plain object.');
    }
    if (!viewOpts || typeof viewOpts !== 'object' || Array.isArray(viewOpts)) {
      throw new TypeError('CRITICAL: viewOpts must be a non-null plain object.');
    }

    const wsId = String(wsEntry.workspaceId || wsEntry.board?.workspace?.workspaceId || 'unknown').trim() || 'unknown';
    const wsName = String(wsEntry.board?.workspace?.name || wsEntry.name || wsId).trim();
    const wsPath = String(wsEntry.path || wsEntry.board?.canonicalRoot || '').trim();
    const pathInfo = wsPath ? formatDisplayPath(wsPath) : { display: 'Unknown path', full: 'Unknown path' };
    const openOverflowMenuId = viewOpts.openOverflowMenuId || null;
    const isWsOverflowOpen = openOverflowMenuId === `ws:${wsId}`;
    const sectionHasPopover = hasCardOpenPopover(wsEntry, viewOpts);

    const wsOverflowHtml = `
      <div class="overflow-menu-wrap${isWsOverflowOpen ? ' is-open' : ''}" data-overflow-wrap="ws:${escapeHtml(wsId)}">
        <button type="button" class="icon-btn overflow-btn${isWsOverflowOpen ? ' active' : ''}" data-overflow-toggle="ws:${escapeHtml(wsId)}" aria-label="Workspace actions"${isWsOverflowOpen ? '' : ' title="Workspace actions"'}>⋯</button>
        <div class="overflow-menu-dropdown${isWsOverflowOpen ? '' : ' hidden'}" data-overflow-menu="ws:${escapeHtml(wsId)}" role="menu">
          <button type="button" class="overflow-menu-item is-danger" role="menuitem" data-program-remove-ws="${escapeHtml(wsId)}"><span>Remove workspace from Multi-Workspace Overview</span></button>
        </div>
      </div>
    `;

    if (!wsEntry.reachable || !wsEntry.board || typeof wsEntry.board !== 'object') {
      return `
        <section class="program-ws-section is-unreachable${sectionHasPopover ? ' has-open-popover' : ''}" data-program-ws-section="${escapeHtml(wsId)}" data-workspace-path="${escapeHtml(wsPath)}">
          <div class="program-ws-header">
            <div class="program-ws-title-group">
              <div class="program-ws-title-row">
                <span class="program-ws-drag-handle" data-program-ws-drag-handle="${escapeHtml(wsId)}" title="Drag to reorder workspace" aria-label="Drag to reorder workspace">⠿</span>
                <h4 class="program-ws-name">${escapeHtml(wsName)}</h4>
                <span class="inline-pill pill-dirty" title="Workspace directory or .solony/workspace.json could not be accessed">⚠️ Unreachable</span>
                <span class="program-ws-path" title="${escapeHtml(pathInfo.full)}"><code>${escapeHtml(pathInfo.display)}</code></span>
              </div>
            </div>
            <div class="program-ws-actions">
              ${wsOverflowHtml}
            </div>
          </div>
          <div class="program-ws-unreachable-card">
            Workspace directory <code title="${escapeHtml(pathInfo.full)}">${escapeHtml(wsPath || wsId)}</code> is unreachable or missing <code>.solony/workspace.json</code>.
          </div>
        </section>
      `;
    }

    const board = wsEntry.board;
    const ws = board.workspace || {};
    const atomics = Array.isArray(board.atomicProjects) ? board.atomicProjects : [];
    const activeWorkersCount = atomics.length;
    const isIdle = activeWorkersCount === 0;
    const isAnyWorking = atomics.some((a) => Boolean(a.isWorking));
    const workerBadgeText = formatWorkspaceWorkerBadge(activeWorkersCount);
    const workerCountTooltip = isIdle
      ? 'No active workers'
      : `${activeWorkersCount} active worker${activeWorkersCount === 1 ? '' : 's'}`;

    const collapsedSet = viewOpts.collapsedWorkspaceIds instanceof Set ? viewOpts.collapsedWorkspaceIds : new Set();
    const expandedIdleSet = viewOpts.expandedIdleWorkspaceIds instanceof Set ? viewOpts.expandedIdleWorkspaceIds : new Set();
    const isCollapsed = isIdle
      ? !expandedIdleSet.has(wsId)
      : collapsedSet.has(wsId);

    const cardOpts = {
      openGitDropdownId: viewOpts.openGitDropdownId || null,
      openOverflowMenuId: viewOpts.openOverflowMenuId || null,
      pendingGitIds: viewOpts.pendingGitIds instanceof Set ? viewOpts.pendingGitIds : new Set(),
      pendingGitActions: viewOpts.pendingGitActions instanceof Map ? viewOpts.pendingGitActions : new Map(),
      pendingArchiveIds: viewOpts.pendingArchiveIds instanceof Set ? viewOpts.pendingArchiveIds : new Set(),
      gitActionErrors: viewOpts.gitActionErrors instanceof Map ? viewOpts.gitActionErrors : new Map(),
      archiveProgressMap: viewOpts.archiveProgressMap instanceof Map ? viewOpts.archiveProgressMap : new Map(),
      archiveActionErrors: viewOpts.archiveActionErrors instanceof Map ? viewOpts.archiveActionErrors : new Map(),
      minimizedCardIds: viewOpts.minimizedCardIds instanceof Set ? viewOpts.minimizedCardIds : new Set(),
      availableModels: Array.isArray(viewOpts.availableModels) ? viewOpts.availableModels : [],
      repoWebUrl: ws.repoWebUrl || null,
      issues: Array.isArray(ws.issues) ? ws.issues : []
    };

    const atomicsHtml = atomics.map((a) => renderSessionCard(a, false, cardOpts)).join('');
    const gridHiddenCls = (isCollapsed || isIdle) ? ' hidden' : '';

    return `
      <section class="program-ws-section${isIdle ? ' is-idle' : ''}${isCollapsed ? ' is-collapsed' : ''}${isAnyWorking ? ' is-working' : ''}${sectionHasPopover ? ' has-open-popover' : ''}" data-program-ws-section="${escapeHtml(wsId)}" data-workspace-path="${escapeHtml(wsPath)}" data-is-idle="${isIdle}">
        <div class="program-ws-header" data-toggle-ws-collapse="${escapeHtml(wsId)}" role="button" tabindex="0" aria-expanded="${!isCollapsed}">
          <div class="program-ws-title-group">
            <div class="program-ws-title-row">
              <span class="program-ws-drag-handle" data-program-ws-drag-handle="${escapeHtml(wsId)}" title="Drag to reorder workspace" aria-label="Drag to reorder workspace">⠿</span>
              <span class="program-ws-chevron" aria-hidden="true">${isCollapsed ? '▸' : '▾'}</span>
              <h4 class="program-ws-name">${escapeHtml(wsName)}</h4>
              <span class="program-ws-count${isIdle ? ' is-idle' : ''}" data-program-ws-counts="${escapeHtml(wsId)}" title="${escapeHtml(workerCountTooltip)}">${escapeHtml(workerBadgeText)}</span>
              <span class="program-ws-path" title="${escapeHtml(pathInfo.full)}"><code>${escapeHtml(pathInfo.display)}</code></span>
            </div>
          </div>
          <div class="program-ws-actions">
            ${wsOverflowHtml}
          </div>
        </div>
        <div id="program-ws-grid-${escapeHtml(wsId)}" class="card-grid program-ws-grid${gridHiddenCls}" data-program-ws-grid="${escapeHtml(wsId)}">${atomicsHtml}</div>
      </section>
    `;
  }

  /**
   * Renders the consolidated Program HQ Portfolio multi-workspace view (Mode 2).
   * @param {object} state
   * @param {object} [viewOpts={}]
   * @returns {string}
   */
  function renderProgramPortfolioPanel(state, viewOpts = {}) {
    if (!state || typeof state !== 'object' || Array.isArray(state) || !state.program || typeof state.program !== 'object') {
      throw new TypeError('CRITICAL: state with a valid program object is required.');
    }
    if (!viewOpts || typeof viewOpts !== 'object' || Array.isArray(viewOpts)) {
      throw new TypeError('CRITICAL: viewOpts must be a non-null plain object.');
    }

    const workspaces = Array.isArray(state.workspaces) ? state.workspaces : [];
    const hideIdle = Boolean(viewOpts.hideIdleWorkspaces);
    const totalWorkers = workspaces.reduce((sum, w) => {
      if (!w || !w.reachable || !w.board) return sum;
      return sum + (Array.isArray(w.board.atomicProjects) ? w.board.atomicProjects.length : 0);
    }, 0);
    const idleCount = workspaces.filter((w) => {
      if (!w || !w.reachable || !w.board) return false;
      const count = Array.isArray(w.board.atomicProjects) ? w.board.atomicProjects.length : 0;
      return count === 0;
    }).length;

    const visibleWorkspaces = hideIdle
      ? workspaces.filter((w) => {
          if (!w || !w.reachable || !w.board) return true;
          const count = Array.isArray(w.board.atomicProjects) ? w.board.atomicProjects.length : 0;
          return count > 0;
        })
      : workspaces;

    const effectiveSectionOpts = {
      ...viewOpts,
      availableModels: Array.isArray(viewOpts.availableModels)
        ? viewOpts.availableModels
        : (Array.isArray(state.availableModels) ? state.availableModels : [])
    };
    const sectionsHtml = visibleWorkspaces.map((w) => renderProgramWorkspaceSection(w, effectiveSectionOpts)).join('');
    const emptyHint = hideIdle && workspaces.length > 0
      ? `All ${workspaces.length} workspaces are idle.`
      : 'No workspaces enrolled';

    return `
      <div id="program-portfolio-panel" class="tab-panel" role="region" aria-label="Multi-Workspace Overview">
        <div id="program-workspaces-list" class="program-workspaces-list" data-empty-hint="${escapeHtml(emptyHint)}">${sectionsHtml}</div>
      </div>
    `;
  }

  /**
   * Immediately closes and hides all active overflow menus in the DOM.
   * Strips .is-open from .overflow-menu-wrap, strips .active from .overflow-btn,
   * and adds .hidden to .overflow-menu-dropdown.
   * @param {Document|HTMLElement} doc
   * @returns {number} count of menus dismissed
   */
  function dismissOverflowMenus(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') {
      throw new TypeError('CRITICAL: doc must be a DOM Document or Element with querySelectorAll.');
    }
    let dismissedCount = 0;
    const wraps = doc.querySelectorAll('.overflow-menu-wrap.is-open');
    if (wraps && typeof wraps.forEach === 'function') {
      wraps.forEach((wrap) => {
        if (wrap.classList && typeof wrap.classList.remove === 'function') {
          wrap.classList.remove('is-open');
          dismissedCount += 1;
        }
      });
    }
    const btns = doc.querySelectorAll('.overflow-btn.active');
    if (btns && typeof btns.forEach === 'function') {
      btns.forEach((btn) => {
        if (btn.classList && typeof btn.classList.remove === 'function') {
          btn.classList.remove('active');
        }
      });
    }
    const dropdowns = doc.querySelectorAll('.overflow-menu-dropdown:not(.hidden)');
    if (dropdowns && typeof dropdowns.forEach === 'function') {
      dropdowns.forEach((dd) => {
        if (dd.classList && typeof dd.classList.add === 'function') {
          dd.classList.add('hidden');
        }
      });
    }
    const popoverHosts = doc.querySelectorAll('.has-open-popover');
    if (popoverHosts && typeof popoverHosts.forEach === 'function') {
      popoverHosts.forEach((host) => {
        const hasOpenGit = typeof host.querySelector === 'function' && Boolean(host.querySelector('.git-chip-wrap.is-open'));
        if (!hasOpenGit && host.classList && typeof host.classList.remove === 'function') {
          host.classList.remove('has-open-popover');
        }
      });
    }
    return dismissedCount;
  }

  /**
   * Automatically adjusts the placement of a Git dropdown popover based on available viewport space.
   * When the popover does not have enough vertical clearance above the button (e.g. rect.top < popoverHeight or < minClearance),
   * flips it to open downward by applying the 'opens-down' CSS class and clamping max-height to the viewport.
   *
   * @param {HTMLElement|Document} target - The dropdown element, chip wrap, or document to scan for open dropdowns
   * @param {object} [options={}]
   * @param {number} [options.minClearance=360] - Minimum vertical clearance required above the trigger button
   * @param {number} [options.viewportHeight] - Optional viewport height override (useful for headless tests)
   * @param {number} [options.viewportWidth] - Optional viewport width override
   * @returns {Array<{ element: HTMLElement, opensDown: boolean, maxHeight: number }>}
   */
  function adjustGitDropdownPlacement(target, options = {}) {
    if (!target || typeof target !== 'object') {
      throw new TypeError('CRITICAL: target must be a non-null HTMLElement or Document.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }
    const minClearance = options.minClearance !== undefined ? options.minClearance : 360;
    if (typeof minClearance !== 'number' || Number.isNaN(minClearance) || minClearance < 0) {
      throw new TypeError('CRITICAL: options.minClearance must be a non-negative number.');
    }
    if (options.viewportHeight !== undefined && (typeof options.viewportHeight !== 'number' || Number.isNaN(options.viewportHeight) || options.viewportHeight <= 0)) {
      throw new TypeError('CRITICAL: options.viewportHeight must be a positive number.');
    }
    if (options.viewportWidth !== undefined && (typeof options.viewportWidth !== 'number' || Number.isNaN(options.viewportWidth) || options.viewportWidth <= 0)) {
      throw new TypeError('CRITICAL: options.viewportWidth must be a positive number.');
    }

    let dropdowns = [];
    if (target.classList && typeof target.classList.contains === 'function' && target.classList.contains('git-chip-dropdown')) {
      dropdowns = [target];
    } else if (typeof target.querySelectorAll === 'function') {
      const queried = target.querySelectorAll('.git-chip-dropdown:not(.hidden)');
      if (queried && queried.length > 0) {
        dropdowns = Array.from(queried);
      } else if (typeof target.querySelector === 'function') {
        const anyDd = target.querySelector('.git-chip-dropdown');
        if (anyDd) dropdowns = [anyDd];
      }
    } else if (typeof target.querySelector === 'function') {
      const single = target.querySelector('.git-chip-dropdown');
      if (single) dropdowns = [single];
    }

    if (dropdowns.length === 0) return [];

    const win = (target.ownerDocument && target.ownerDocument.defaultView) || (typeof window !== 'undefined' ? window : null);
    const vpHeight = (typeof options.viewportHeight === 'number')
      ? options.viewportHeight
      : (win && win.innerHeight ? win.innerHeight : 768);
    const vpWidth = (typeof options.viewportWidth === 'number')
      ? options.viewportWidth
      : (win && win.innerWidth ? win.innerWidth : 1024);

    const results = [];

    for (const dropdown of dropdowns) {
      if (!dropdown || typeof dropdown !== 'object') continue;
      const wrap = (typeof dropdown.closest === 'function' ? dropdown.closest('.git-chip-wrap') : null) || dropdown.parentElement;
      const trigger = (wrap && typeof wrap.querySelector === 'function' && wrap.querySelector('[data-git-chip-toggle]')) || wrap || dropdown;

      const triggerRect = typeof trigger.getBoundingClientRect === 'function'
        ? trigger.getBoundingClientRect()
        : { top: 0, bottom: 0, left: 0, right: 0 };
      const ddRect = typeof dropdown.getBoundingClientRect === 'function'
        ? dropdown.getBoundingClientRect()
        : { top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 };

      const popoverHeight = ddRect.height || (typeof dropdown.offsetHeight === 'number' ? dropdown.offsetHeight : 0);

      const spaceAbove = triggerRect.top;
      const spaceBelow = vpHeight - triggerRect.bottom;

      // When popover does not have enough vertical clearance above the button
      // (spaceAbove < popoverHeight or spaceAbove < minClearance), automatically flip downward if spaceBelow is larger or equal
      const shouldFlipDown = (spaceAbove < popoverHeight || spaceAbove < minClearance) && spaceBelow >= spaceAbove;

      if (dropdown.classList && typeof dropdown.classList.add === 'function') {
        if (shouldFlipDown) {
          dropdown.classList.add('opens-down');
          if (wrap && wrap.classList && typeof wrap.classList.add === 'function') {
            wrap.classList.add('opens-down');
          }
        } else {
          dropdown.classList.remove('opens-down');
          if (wrap && wrap.classList && typeof wrap.classList.remove === 'function') {
            wrap.classList.remove('opens-down');
          }
        }
      }

      // Viewport boundary clamping: Constrain maximum height to visible window
      const maxAvailableHeight = shouldFlipDown ? Math.max(120, spaceBelow - 16) : Math.max(120, spaceAbove - 16);
      const clampedMaxHeight = Math.min(480, Math.floor(maxAvailableHeight));

      if (dropdown.style && typeof dropdown.style === 'object') {
        dropdown.style.maxHeight = `${clampedMaxHeight}px`;
        dropdown.style.overflowY = 'auto';
        // Viewport left boundary clamping if hanging off the left edge
        if (typeof ddRect.left === 'number' && ddRect.left < 16 && ddRect.width > 0) {
          const shiftX = Math.round(16 - ddRect.left);
          dropdown.style.right = `-${shiftX}px`;
        } else if (dropdown.style.right && String(dropdown.style.right).startsWith('-')) {
          dropdown.style.right = '';
        }
      }

      results.push({ element: dropdown, opensDown: shouldFlipDown, maxHeight: clampedMaxHeight });
    }

    return results;
  }

  /**
   * Determines whether any session or background archive job in the board or portfolio
   * state is currently executing server-side wrap-up steps.
   * @param {object|null|undefined} state
   * @returns {boolean}
   */
  function hasActiveArchiveWrapUpInState(state) {
    if (state === null || state === undefined) return false;
    if (typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('CRITICAL: state must be a plain object, null, or undefined.');
    }
    const isJobActiveOrAutoResuming = (job) => Boolean(
      job &&
      (job.active === true || (job.status === 'CONFLICT_RESOLVED' && job.autoResumePending === true))
    );
    const hasActiveInJobsMap = (jobsMap) => {
      if (!jobsMap || typeof jobsMap !== 'object' || Array.isArray(jobsMap)) return false;
      return Object.values(jobsMap).some(isJobActiveOrAutoResuming);
    };
    if (hasActiveInJobsMap(state.archiveJobs)) return true;

    const boardHasActive = (board) => {
      if (!board || typeof board !== 'object') return false;
      if (hasActiveInJobsMap(board.archiveJobs)) return true;
      const sessions = [
        ...(Array.isArray(board.atomicProjects) ? board.atomicProjects : []),
        ...(Array.isArray(board.scratchSessions) ? board.scratchSessions : [])
      ];
      return sessions.some((s) => isJobActiveOrAutoResuming(s && s.archiveWrapUp));
    };

    if (state.mode === 'PROGRAM') {
      return (Array.isArray(state.workspaces) ? state.workspaces : []).some(
        (w) => Boolean(w && w.reachable && w.board && boardHasActive(w.board))
      );
    }
    return boardHasActive(state);
  }

  /**
   * Formats a concise label describing which background hydration tasks are still in flight.
   * @param {{ git?: boolean, issues?: boolean, models?: boolean }|null|undefined} hydrationDetails
   * @returns {string}
   */
  function formatHydrationSummary(hydrationDetails) {
    if (hydrationDetails !== null && hydrationDetails !== undefined && (typeof hydrationDetails !== 'object' || Array.isArray(hydrationDetails))) {
      throw new TypeError('CRITICAL: hydrationDetails must be a plain object, null, or undefined.');
    }
    if (!hydrationDetails) return 'Syncing live data…';
    const parts = [];
    if (hydrationDetails.git) parts.push('Git');
    if (hydrationDetails.issues) parts.push('Issues');
    if (hydrationDetails.models) parts.push('Models');
    if (parts.length === 0) return 'Syncing live data…';
    if (parts.length === 1) {
      return parts[0] === 'Models' ? 'Discovering models…' : `Syncing ${parts[0]}…`;
    }
    if (parts.length === 2) {
      return `Syncing ${parts[0]} & ${parts[1]}…`;
    }
    return `Syncing ${parts.slice(0, -1).join(', ')} & ${parts[parts.length - 1]}…`;
  }

  /**
   * Renders a subtle bottom status-bar item when cached board state has rendered and background
   * hydration (Git, GitHub issues, or AI models) is still in flight (#137, #160).
   * @param {object|null|undefined} state
   * @returns {string}
   */
  function renderHydrationStatusBadge(state) {
    if (state !== null && state !== undefined && (typeof state !== 'object' || Array.isArray(state))) {
      throw new TypeError('CRITICAL: state must be a plain object, null, or undefined.');
    }
    if (!state || state.hydrating !== true) return '';
    const summary = formatHydrationSummary(state.hydrationDetails || null);
    return `<span class="hydration-status-item" id="hydration-status-item" data-hydrating="true" title="Background hydration in progress — board is interactive with cached state"><span class="hydration-status-dot" aria-hidden="true"></span><span class="hydration-status-text">${escapeHtml(summary)}</span></span>`;
  }

  const SOLONY_STARTUP_LOGO_SVG = `<svg class="startup-loading-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="48" height="48" fill="none"><defs><linearGradient id="solonyLoadBg" x1="8" y1="8" x2="120" y2="120" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#1f2532"/><stop offset="55%" stop-color="#141821"/><stop offset="100%" stop-color="#0c0f14"/></linearGradient><linearGradient id="solonyLoadRim" x1="8" y1="8" x2="120" y2="120" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#7d879c" stop-opacity="0.75"/><stop offset="50%" stop-color="#303746" stop-opacity="0.7"/><stop offset="100%" stop-color="#e03a5e" stop-opacity="0.85"/></linearGradient><linearGradient id="solonyLoadSlate" x1="24" y1="24" x2="102" y2="58" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#f0f4fa"/><stop offset="55%" stop-color="#c2cbdc"/><stop offset="100%" stop-color="#8b95a8"/></linearGradient><linearGradient id="solonyLoadRed" x1="26" y1="70" x2="102" y2="104" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ff6b8b"/><stop offset="50%" stop-color="#e03a5e"/><stop offset="100%" stop-color="#9e1234"/></linearGradient><radialGradient id="solonyLoadGlow" cx="90" cy="94" r="34" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#e03a5e" stop-opacity="0.22"/><stop offset="100%" stop-color="#e03a5e" stop-opacity="0"/></radialGradient><path id="solonyLoadSnGlyph" d="M 11.5,-12.5 L -9,-12.5 Q -12.5,-12.5 -12.5,-9 L -12.5,-2 Q -12.5,0 -9,0 L 9,0 Q 12.5,0 12.5,2 L 12.5,9 Q 12.5,12.5 9,12.5 L -11.5,12.5" fill="none" stroke-width="6.8" stroke-linecap="round" stroke-linejoin="round"/></defs><rect class="sol-logo-border-rect" x="4" y="4" width="120" height="120" rx="28" fill="url(#solonyLoadBg)" stroke="url(#solonyLoadRim)" stroke-width="2.5"/><circle cx="90" cy="94" r="34" fill="url(#solonyLoadGlow)"/><line x1="24" y1="64" x2="104" y2="64" stroke="#ffffff" stroke-opacity="0.06" stroke-width="1.5"/><use class="sol-logo-s" href="#solonyLoadSnGlyph" transform="translate(41, 41)" stroke="url(#solonyLoadSlate)"/><circle class="sol-logo-dot-top" cx="52.5" cy="28.5" r="4" fill="#f0f4fa"/><path class="sol-logo-l" d="M 76 28.5 V 51 Q 76 53.5 78.5 53.5 H 99" stroke="url(#solonyLoadSlate)" stroke-width="6.8" stroke-linecap="round" stroke-linejoin="round"/><use class="sol-logo-n" href="#solonyLoadSnGlyph" transform="translate(41, 87) rotate(90) scale(-1, 1)" stroke="url(#solonyLoadRed)"/><path class="sol-logo-y" d="M 75 74.5 L 87 88.5 L 99 74.5 M 87 88.5 V 99.5" stroke="url(#solonyLoadRed)" stroke-width="6.8" stroke-linecap="round" stroke-linejoin="round"/><circle class="sol-logo-dot-bot" cx="87" cy="99.5" r="4.2" fill="#ff6b8b"/></svg>`;

  /**
   * Renders the box-free, viewport-centered live startup/hydration loading view shown before initial state arrives (#137, #142).
   * @param {object} loadingState
   * @returns {string}
   */
  function renderStartupLoadingView(loadingState) {
    if (!loadingState || typeof loadingState !== 'object' || Array.isArray(loadingState)) {
      throw new TypeError('CRITICAL: loadingState must be a non-null plain object.');
    }
    if (loadingState.step !== undefined && loadingState.step !== null && (!Number.isInteger(loadingState.step) || loadingState.step < 0)) {
      throw new TypeError('CRITICAL: loadingState.step must be a non-negative integer when provided.');
    }
    if (loadingState.totalSteps !== undefined && loadingState.totalSteps !== null && (!Number.isInteger(loadingState.totalSteps) || loadingState.totalSteps < 0)) {
      throw new TypeError('CRITICAL: loadingState.totalSteps must be a non-negative integer when provided.');
    }
    if (loadingState.elapsedMs !== undefined && loadingState.elapsedMs !== null && (typeof loadingState.elapsedMs !== 'number' || !Number.isFinite(loadingState.elapsedMs) || loadingState.elapsedMs < 0)) {
      throw new TypeError('CRITICAL: loadingState.elapsedMs must be a non-negative finite number when provided.');
    }

    const phase = typeof loadingState.phase === 'string' && loadingState.phase.trim() ? loadingState.phase.trim() : 'connecting';
    const label = typeof loadingState.label === 'string' && loadingState.label.trim()
      ? loadingState.label.trim()
      : 'Connecting to Solony sidecar…';
    const detail = typeof loadingState.detail === 'string' ? loadingState.detail.trim() : '';
    const step = Number.isInteger(loadingState.step) && loadingState.step > 0 ? loadingState.step : 0;
    const totalSteps = Number.isInteger(loadingState.totalSteps) && loadingState.totalSteps > 0 ? loadingState.totalSteps : 0;
    const hasDeterminateStep = step > 0 && totalSteps > 0 && step <= totalSteps;
    const percent = hasDeterminateStep ? Math.min(100, Math.max(8, Math.round((step / totalSteps) * 100))) : null;
    const elapsedMs = typeof loadingState.elapsedMs === 'number' && Number.isFinite(loadingState.elapsedMs) ? loadingState.elapsedMs : 0;
    const elapsedText = elapsedMs >= 1000 ? `${(elapsedMs / 1000).toFixed(1)}s` : '';
    const attempt = Number.isInteger(loadingState.attempt) && loadingState.attempt > 1 ? loadingState.attempt : 0;
    const maxAttempts = Number.isInteger(loadingState.maxAttempts) && loadingState.maxAttempts > 0 ? loadingState.maxAttempts : 0;
    const isRetrying = Boolean(loadingState.isRetrying);
    const errorMessage = typeof loadingState.error === 'string' && loadingState.error.trim() ? loadingState.error.trim() : '';
    const isTerminalError = Boolean(errorMessage && !isRetrying);

    const barHtml = isTerminalError
      ? `<div class="startup-loading-bar is-error" role="progressbar" aria-valuenow="100" aria-valuemin="0" aria-valuemax="100"><div class="startup-loading-fill" style="width:100%"></div></div>`
      : (hasDeterminateStep
          ? `<div class="startup-loading-bar" role="progressbar" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100"><div class="startup-loading-fill" style="width:${percent}%"></div></div>`
          : `<div class="startup-loading-bar is-indeterminate" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="startup-loading-fill"></div></div>`);

    const metaParts = [];
    if (hasDeterminateStep) {
      metaParts.push(`<span class="startup-loading-step-text" data-loading-step="${step}" data-loading-total="${totalSteps}">Step ${step} of ${totalSteps}</span>`);
    } else if (attempt > 1) {
      metaParts.push(`<span class="startup-loading-step-text is-retry" data-loading-attempt="${attempt}">Retry ${attempt}${maxAttempts ? ` of ${maxAttempts}` : ''}</span>`);
    }
    if (detail) metaParts.push(`<span class="startup-loading-detail">${escapeHtml(detail)}</span>`);
    if (elapsedText) metaParts.push(`<span class="startup-loading-elapsed" data-loading-elapsed="true">${escapeHtml(elapsedText)}</span>`);
    const metaHtml = metaParts.length > 0
      ? `<div class="startup-loading-meta">${metaParts.join('<span class="startup-loading-sep" aria-hidden="true">·</span>')}</div>`
      : '';

    const errorHtml = isTerminalError
      ? `<div class="startup-loading-error">${escapeHtml(errorMessage)}</div><div class="startup-loading-actions"><button type="button" class="startup-loading-retry-btn" id="btn-retry-initial-load">↻ Retry</button></div>`
      : (errorMessage && isRetrying
          ? `<div class="startup-loading-retry-hint">${escapeHtml(errorMessage)}</div>`
          : '');

    return `
      <div class="startup-loading-wrap${isTerminalError ? ' is-error' : ''}" id="startup-loading-view" data-loading-phase="${escapeHtml(phase)}">
        <div class="startup-loading-stack">
          <div class="startup-loading-logo-wrap" aria-hidden="true">${SOLONY_STARTUP_LOGO_SVG}</div>
          ${barHtml}
          <div class="startup-loading-label${isTerminalError ? ' is-error' : ''}" data-loading-label="true">${escapeHtml(label)}</div>
          ${metaHtml}
          ${errorHtml}
        </div>
      </div>
    `;
  }

  const root = typeof window !== 'undefined' ? window : globalThis;
  root.SolonyCards = {
    GIT_BRANCH_SVG,
    GIT_WORKTREE_SVG,
    MERGE_CONFLICT_RESOLVING_TEXT,
    MERGE_CONFLICT_RESOLVED_RESUMING_TEXT,
    GIT_RESOLVING_LOCK_TOOLTIP,
    ARCHIVE_ACTIVE_WORKER_TOOLTIP,
    escapeHtml,
    formatDisplayPath,
    formatWorkspaceWorkerBadge,
    isSessionStale,
    isSessionResolvingMergeConflict,
    isNarrativeStalled,
    isSessionSilenced,
    formatSilenceRemaining,
    renderSessionChatControl,
    resolveSessionCheckpointStatus,
    resolveSessionProgressTone,
    resolveCardStatusTone,
    hasCardOpenPopover,
    isSessionProgressPulsing,
    stripLauncherMetadata,
    resolveSessionNarrative,
    resolveArchiveProgressNarrative,
    hasActiveArchiveWrapUpInState,
    formatModelDisplayLabel,
    resolveProgressBarTooltip,
    resolveSessionNarrativeTooltip,
    formatNarrativeHtml,
    renderIssuePills,
    renderSessionIssueLink,
    resolveSessionIssues,
    renderSessionIssueLinks,
    formatArtifactsTooltip,
    renderGitStatusPills,
    resolveDefaultCommitMessage,
    classifyGitErrorForUi,
    renderGitChipIcon,
    renderGitStatusChip,
    renderWaveBadge,
    resolveRecommendedModelTooltip,
    renderRecommendedModelIcon,
    renderSessionCard,
    renderWorkspaceTabs,
    renderWorkspaceTabPanel,
    renderProgramWorkspaceSection,
    renderProgramPortfolioPanel,
    resolveInitialScratchExpanded,
    persistScratchExpanded,
    resolveInitialHideIdleWorkspaces,
    persistHideIdleWorkspaces,
    resolveInitialWorkspaceCollapseState,
    persistWorkspaceCollapseState,
    resolveInitialMinimizedCardIds,
    persistMinimizedCardIds,
    syncMinimizedCardIdsFromState,
    VALID_ACTIVE_TABS,
    DEFAULT_ACTIVE_TAB,
    resolveInitialActiveTab,
    persistActiveTab,
    hydrateUiPrefsIntoStorage,
    dismissOverflowMenus,
    adjustGitDropdownPlacement,
    formatCardDisplayTitle,
    formatRelativeTime,
    VALID_SORT_MODES,
    DEFAULT_SORT_MODE,
    resolveInitialWorkersSortMode,
    persistWorkersSortMode,
    renderWorkersSortSelect,
    sortBoardCards,
    VALID_ISSUES_SORT_MODES,
    DEFAULT_ISSUES_SORT_MODE,
    resolveInitialIssuesSortMode,
    persistIssuesSortMode,
    VALID_ISSUES_GROUP_BY,
    VALID_ISSUES_ORDER_BY,
    DEFAULT_ISSUES_GROUP_BY,
    DEFAULT_ISSUES_ORDER_BY,
    resolveInitialIssuesGroupOrder,
    persistIssuesGroupOrder,
    isNonDefaultIssuesGroupOrder,
    renderIssuesSortToggleButton,
    renderIssuesSortDrawer,
    sortIssueEntriesByOrder,
    groupOpenIssuesByMode,
    resolveEntryClosedAtMsUi,
    sortClosedIssuesDesc,
    resolveClosedIssueRecencyBucket,
    groupClosedIssuesByRecency,
    resolveInitialIssuesSectionState,
    persistIssuesSectionState,
    resolveInitialCollapsedIssueBundles,
    persistCollapsedIssueBundles,
    renderIssuesSortSelect,
    BUILTIN_ISSUE_VIEWS,
    resolveWorkspaceIssueViews,
    resolveInitialIssuesViewState,
    persistIssuesViewState,
    resolveActiveIssueViewId,
    filterIssuesForUi,
    renderIssueSavedViewsBar,
    renderIssuesSearchBar,
    renderIssuesActiveFilterChip,
    resolveEffectiveIssueWave,
    resolveEffectiveIssueRecommendedModel,
    resolveEffectiveIssueBundle,
    resolveEffectiveIssuePriority,
    renderIssuePriorityBadge,
    renderIssuePriorityPicker,
    buildIssueModelPickerOptions,
    renderIssueModelPicker,
    sortIssuesByWave,
    promoteActionableSubIssuesForWave,
    groupOpenIssuesIntoBundles,
    groupOpenIssuesByWave,
    ISSUE_VISUAL_STATUSES,
    resolveIssueVisualStatus,
    renderIssueStatusIconSvg,
    renderIssueStatusPicker,
    renderIssueTypeAndLabels,
    renderIssueRow,
    renderIssueBundleRow,
    renderIssueProgressRing,
    buildActiveWorkerSparkleTooltip,
    renderActiveWorkerButton,
    enrichIssueForUiIfNeeded,
    computeWorkerIssuesOverlaySignature,
    renderIssuesWaveSubsection,
    renderIssuesSection,
    renderIssuesLoadMoreButton,
    compareWaveValues,
    formatHydrationSummary,
    renderHydrationStatusBadge,
    renderStartupLoadingView
  };
})();
