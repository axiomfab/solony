(function () {
  const storageRef = typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  let currentState = null;
  let hasHydratedUiPrefs = false;
  let activeTab = typeof window.SolonyCards.resolveInitialActiveTab === 'function'
    ? window.SolonyCards.resolveInitialActiveTab(storageRef)
    : 'issues';
  let scratchExpanded = window.SolonyCards.resolveInitialScratchExpanded(storageRef);
  let hideIdleWorkspaces = typeof window.SolonyCards.resolveInitialHideIdleWorkspaces === 'function'
    ? window.SolonyCards.resolveInitialHideIdleWorkspaces(storageRef)
    : false;
  let workersSortMode = typeof window.SolonyCards.resolveInitialWorkersSortMode === 'function'
    ? window.SolonyCards.resolveInitialWorkersSortMode(storageRef)
    : 'manual';
  let issuesSortMode = typeof window.SolonyCards.resolveInitialIssuesSortMode === 'function'
    ? window.SolonyCards.resolveInitialIssuesSortMode(storageRef)
    : 'default';
  let issuesGroupOrder = typeof window.SolonyCards.resolveInitialIssuesGroupOrder === 'function'
    ? window.SolonyCards.resolveInitialIssuesGroupOrder(storageRef)
    : { groupBy: 'wave', orderBy: 'number' };
  let issuesSectionState = typeof window.SolonyCards.resolveInitialIssuesSectionState === 'function'
    ? window.SolonyCards.resolveInitialIssuesSectionState(storageRef)
    : { openExpanded: true, completedExpanded: false };
  let collapsedIssueBundles = typeof window.SolonyCards.resolveInitialCollapsedIssueBundles === 'function'
    ? window.SolonyCards.resolveInitialCollapsedIssueBundles(storageRef)
    : new Set();
  let issuesViewState = typeof window.SolonyCards.resolveInitialIssuesViewState === 'function'
    ? window.SolonyCards.resolveInitialIssuesViewState(storageRef)
    : { viewId: 'all', query: '' };
  let issuesSearchDraft = issuesViewState.query || '';
  let issuesFiltersExpanded = false;
  let issuesSortDrawerExpanded = false;
  let issuesSearchDebounceTimer = null;
  let isSearchingIssues = false;
  let latestIssuesSearchSeq = 0;
  let loadedIssuesViewWorkspaceId = '';
  let isRefreshingIssuesTab = false;
  let activeModalAction = null;
  let openGitDropdownId = null;
  let openOverflowMenuId = null;
  let openIssuePickerKey = null;
  let gitHoverOpenTimer = null;
  let gitHoverCloseTimer = null;
  let sortableInstances = [];
  let isDragging = false;
  let isRefreshing = false;
  let lastStateSignature = '';
  let latestStateRequestSeq = 0;
  let latestAppliedStateSeq = 0;
  let archivePollTimer = null;
  let hydrationPollTimer = null;
  let highlightWorkerTimer = null;
  let highlightIssueTimer = null;
  let highlightedIssueNumbers = new Set();
  const expandedIssues = new Set();
  const initialCollapseState = typeof window.SolonyCards.resolveInitialWorkspaceCollapseState === 'function'
    ? window.SolonyCards.resolveInitialWorkspaceCollapseState(storageRef)
    : { collapsedWorkspaceIds: new Set(), expandedIdleWorkspaceIds: new Set() };
  const collapsedWorkspaceIds = initialCollapseState.collapsedWorkspaceIds;
  const expandedIdleWorkspaceIds = initialCollapseState.expandedIdleWorkspaceIds;
  const minimizedCardIds = typeof window.SolonyCards.resolveInitialMinimizedCardIds === 'function'
    ? window.SolonyCards.resolveInitialMinimizedCardIds(storageRef)
    : new Set();
  const pendingIssueNumbers = new Map();
  const pendingIssueStateNums = new Set();
  const pendingIssueUpdateNums = new Set();
  const pendingGitIds = new Set();
  const pendingGitActions = new Map();
  const pendingArchiveIds = new Set();
  const pendingMinimizeIds = new Set();
  const ISSUE_REFRESH_COOLDOWN_MS = 10_000;
  const lastIssueRefreshAt = new Map();
  const MODEL_CATALOG_CLIENT_TTL_MS = 8 * 60 * 1000;
  let lastModelCatalogFetchAt = 0;
  let modelCatalogFetchInFlight = null;

  function setPendingGitAction(convId, label) {
    pendingGitIds.add(convId);
    pendingGitActions.set(convId, label);
  }

  function clearPendingGitAction(convId) {
    pendingGitIds.delete(convId);
    pendingGitActions.delete(convId);
  }
  const gitActionErrors = new Map();
  const archiveProgressMap = new Map();
  const archiveActionErrors = new Map();
  const commitMessageDrafts = new Map();

  const { escapeHtml, renderWorkspaceTabs, renderWorkspaceTabPanel, renderProgramPortfolioPanel, renderSessionCard, isSessionResolvingMergeConflict, hasActiveArchiveWrapUpInState, persistScratchExpanded, persistHideIdleWorkspaces, persistWorkspaceCollapseState, persistMinimizedCardIds, syncMinimizedCardIdsFromState, resolveInitialActiveTab, persistActiveTab, hydrateUiPrefsIntoStorage, resolveInitialWorkersSortMode, persistWorkersSortMode, resolveInitialIssuesSortMode, persistIssuesSortMode, resolveInitialIssuesGroupOrder, persistIssuesGroupOrder, DEFAULT_ISSUES_GROUP_BY, DEFAULT_ISSUES_ORDER_BY, resolveInitialIssuesSectionState, persistIssuesSectionState, resolveInitialCollapsedIssueBundles, persistCollapsedIssueBundles, persistIssuesViewState, resolveInitialIssuesViewState, resolveWorkspaceIssueViews, resolveActiveIssueViewId, dismissOverflowMenus, adjustGitDropdownPlacement, renderStartupLoadingView, renderHydrationStatusBadge, computeWorkerIssuesOverlaySignature } = window.SolonyCards;
  const { closeModal, promptEditSession, promptLaunchWorkerSession, promptArchiveSession, promptEnrollWorkspace, promptWorkspaceSettings, promptSaveIssueView, resolveWorkspaceLaunchTarget } = window.SolonyModals;
  const { destroySortables, initWorkspaceDragAndDrop, initProgramDragAndDrop } = window.SolonyDragDrop;
  const { reconcileWorkersBoard, reconcileProgramPortfolioBoard, reconcileIssuesPanel, shouldPollNow, syncBlinkPhase } = window.SolonyReconciler || {};
  const { parseFocusIssueNumbers, resolveIssueFocusPlan } = window.SolonyChipPopovers || {};
  const { layoutAllCardGrids } = window.SolonyMasonry || {};
  let masonryRafId = null;

  const ISSUES_PAGE_SIZE = 50;
  const issuesTabState = {
    workspaceRoot: '',
    version: '',
    lastServerVersion: '',
    appliedQuery: '',
    appliedSort: 'default',
    appliedGroupBy: 'wave',
    appliedOrderBy: 'number',
    serverAppliedSearch: false,
    loaded: false,
    isLoadingInitial: false,
    openItems: [],
    closedItems: [],
    openPage: 1,
    closedPage: 1,
    openHasMore: false,
    openHasMoreRemote: false,
    openTotalCount: 0,
    openNextCursor: null,
    closedHasMore: false,
    closedHasMoreRemote: false,
    closedTotalCount: 0,
    closedNextCursor: null,
    loadingMoreOpen: false,
    loadingMoreClosed: false,
    inFlightPromise: null
  };

  function resetIssuesTabState(workspaceRoot = '') {
    issuesTabState.workspaceRoot = workspaceRoot;
    issuesTabState.version = '';
    issuesTabState.lastServerVersion = '';
    issuesTabState.appliedQuery = '';
    issuesTabState.appliedSort = 'default';
    issuesTabState.appliedGroupBy = 'wave';
    issuesTabState.appliedOrderBy = 'number';
    issuesTabState.serverAppliedSearch = false;
    issuesTabState.loaded = false;
    issuesTabState.isLoadingInitial = false;
    issuesTabState.openItems = [];
    issuesTabState.closedItems = [];
    issuesTabState.openPage = 1;
    issuesTabState.closedPage = 1;
    issuesTabState.openHasMore = false;
    issuesTabState.openHasMoreRemote = false;
    issuesTabState.openTotalCount = 0;
    issuesTabState.openNextCursor = null;
    issuesTabState.closedHasMore = false;
    issuesTabState.closedHasMoreRemote = false;
    issuesTabState.closedTotalCount = 0;
    issuesTabState.closedNextCursor = null;
    issuesTabState.loadingMoreOpen = false;
    issuesTabState.loadingMoreClosed = false;
    issuesTabState.inFlightPromise = null;
  }

  function hydrateFromBackendUiPrefs(uiPrefs, wsId = null) {
    if (!uiPrefs || typeof uiPrefs !== 'object' || typeof hydrateUiPrefsIntoStorage !== 'function') return;
    const resolved = hydrateUiPrefsIntoStorage(storageRef, uiPrefs, wsId);
    scratchExpanded = resolved.scratchExpanded;
    hideIdleWorkspaces = resolved.hideIdleWorkspaces;
    collapsedWorkspaceIds.clear();
    resolved.collapsedWorkspaceIds.forEach((id) => collapsedWorkspaceIds.add(id));
    expandedIdleWorkspaceIds.clear();
    resolved.expandedIdleWorkspaceIds.forEach((id) => expandedIdleWorkspaceIds.add(id));
    minimizedCardIds.clear();
    resolved.minimizedCardIds.forEach((id) => minimizedCardIds.add(id));
    activeTab = resolved.activeTab;
    workersSortMode = resolved.workersSortMode;
    issuesSortMode = resolved.issuesSortMode;
    issuesGroupOrder = resolved.issuesGroupOrder;
    issuesSectionState = resolved.issuesSectionState;
    issuesViewState = resolved.issuesViewState;
    issuesSearchDraft = issuesViewState.query || '';
    collapsedIssueBundles = resolved.collapsedIssueBundles;
    if (wsId) loadedIssuesViewWorkspaceId = wsId;
  }

  function syncUiPrefsToBackend(patch) {
    if (!patch || typeof patch !== 'object') return;
    apiCall('/api/ui-prefs', 'POST', patch).catch(() => {});
  }

  function syncWorkspaceSavedViewSelection(ws) {
    const wsId = typeof ws?.workspaceId === 'string' ? ws.workspaceId.trim() : '';
    if (wsId && wsId !== loadedIssuesViewWorkspaceId) {
      loadedIssuesViewWorkspaceId = wsId;
      if (typeof resolveInitialActiveTab === 'function') {
        activeTab = resolveInitialActiveTab(storageRef, wsId);
      }
      if (typeof resolveInitialWorkersSortMode === 'function') {
        workersSortMode = resolveInitialWorkersSortMode(storageRef, wsId);
      }
      if (typeof resolveInitialIssuesSortMode === 'function') {
        issuesSortMode = resolveInitialIssuesSortMode(storageRef, wsId);
      }
      if (typeof resolveInitialIssuesSectionState === 'function') {
        issuesSectionState = resolveInitialIssuesSectionState(storageRef, wsId);
      }
      if (typeof resolveInitialIssuesViewState === 'function') {
        issuesViewState = resolveInitialIssuesViewState(storageRef, wsId);
        issuesSearchDraft = issuesViewState.query || '';
      }
      if (typeof resolveInitialIssuesGroupOrder === 'function') {
        issuesGroupOrder = resolveInitialIssuesGroupOrder(storageRef, wsId);
      }
      if (typeof resolveInitialCollapsedIssueBundles === 'function') {
        collapsedIssueBundles = resolveInitialCollapsedIssueBundles(storageRef, wsId);
      }
    }
  }

  function getActiveIssuesQuery() {
    return typeof issuesViewState?.query === 'string' ? issuesViewState.query.trim() : '';
  }

  function getEffectiveWorkspaceIssues(ws) {
    const hasSearchLoaded = Boolean(getActiveIssuesQuery() && issuesTabState.loaded && issuesTabState.serverAppliedSearch);
    if (ws && (ws.issuesDecoupled === true || hasSearchLoaded) && issuesTabState.loaded && issuesTabState.workspaceRoot === (currentState?.canonicalRoot || '')) {
      return [...issuesTabState.openItems, ...issuesTabState.closedItems];
    }
    return Array.isArray(ws?.issues) ? ws.issues : [];
  }

  function getEffectiveIssuesPagination() {
    const ws = currentState?.workspace;
    const hasSearchLoaded = Boolean(getActiveIssuesQuery() && issuesTabState.loaded && issuesTabState.serverAppliedSearch);
    if (!ws || (ws.issuesDecoupled !== true && !hasSearchLoaded) || !issuesTabState.loaded || issuesTabState.workspaceRoot !== (currentState?.canonicalRoot || '')) {
      return null;
    }
    return {
      open: {
        hasMore: Boolean(issuesTabState.openHasMore),
        hasMoreRemote: Boolean(issuesTabState.openHasMoreRemote),
        totalCount: issuesTabState.openTotalCount,
        isLoading: Boolean(issuesTabState.loadingMoreOpen)
      },
      closed: {
        hasMore: Boolean(issuesTabState.closedHasMore),
        hasMoreRemote: Boolean(issuesTabState.closedHasMoreRemote),
        totalCount: issuesTabState.closedTotalCount,
        isLoading: Boolean(issuesTabState.loadingMoreClosed)
      }
    };
  }

  function applyPaginatedIssuesAllResponse(wsRoot, resp, metaOpts = {}) {
    if (!resp || typeof resp !== 'object') return;
    issuesTabState.workspaceRoot = wsRoot;
    issuesTabState.version = typeof resp.version === 'string' ? resp.version : issuesTabState.version;
    if (typeof metaOpts.serverVersion === 'string') {
      issuesTabState.lastServerVersion = metaOpts.serverVersion;
    }
    if (typeof metaOpts.query === 'string') {
      issuesTabState.appliedQuery = metaOpts.query;
    }
    if (typeof metaOpts.sort === 'string') {
      issuesTabState.appliedSort = metaOpts.sort;
    }
    if (typeof metaOpts.groupBy === 'string') {
      issuesTabState.appliedGroupBy = metaOpts.groupBy;
    }
    if (typeof metaOpts.orderBy === 'string') {
      issuesTabState.appliedOrderBy = metaOpts.orderBy;
    }
    issuesTabState.serverAppliedSearch = Boolean(resp.isSearch || (typeof metaOpts.query === 'string' && metaOpts.query.length > 0));
    issuesTabState.loaded = true;
    issuesTabState.isLoadingInitial = false;
    if (resp.open && typeof resp.open === 'object') {
      issuesTabState.openItems = Array.isArray(resp.open.items) ? resp.open.items : [];
      issuesTabState.openPage = Number.isInteger(resp.open.page) && resp.open.page >= 1 ? resp.open.page : issuesTabState.openPage;
      issuesTabState.openHasMore = Boolean(resp.open.hasMore);
      issuesTabState.openHasMoreRemote = Boolean(resp.open.hasMoreRemote);
      issuesTabState.openTotalCount = Number.isInteger(resp.open.totalCount) ? resp.open.totalCount : issuesTabState.openItems.length;
      issuesTabState.openNextCursor = typeof resp.open.nextCursor === 'string' ? resp.open.nextCursor : null;
    }
    if (resp.closed && typeof resp.closed === 'object') {
      issuesTabState.closedItems = Array.isArray(resp.closed.items) ? resp.closed.items : [];
      issuesTabState.closedPage = Number.isInteger(resp.closed.page) && resp.closed.page >= 1 ? resp.closed.page : issuesTabState.closedPage;
      issuesTabState.closedHasMore = Boolean(resp.closed.hasMore);
      issuesTabState.closedHasMoreRemote = Boolean(resp.closed.hasMoreRemote);
      issuesTabState.closedTotalCount = Number.isInteger(resp.closed.totalCount) ? resp.closed.totalCount : issuesTabState.closedItems.length;
      issuesTabState.closedNextCursor = typeof resp.closed.nextCursor === 'string' ? resp.closed.nextCursor : null;
    }
  }

  async function syncIssuesTabIfNeeded(state, opts = {}) {
    if (!state || state.mode !== 'WORKSPACE' || !state.workspace) return;
    syncWorkspaceSavedViewSelection(state.workspace);
    const wsRoot = typeof state.canonicalRoot === 'string' ? state.canonicalRoot.trim() : '';
    if (wsRoot !== issuesTabState.workspaceRoot) {
      resetIssuesTabState(wsRoot);
    }
    const force = Boolean(opts.force);
    const refreshRemote = Boolean(opts.refreshRemote);
    const activeQuery = getActiveIssuesQuery();
    const groupByParam = issuesGroupOrder?.groupBy || DEFAULT_ISSUES_GROUP_BY || 'wave';
    const orderByParam = issuesGroupOrder?.orderBy || DEFAULT_ISSUES_ORDER_BY || 'number';
    const sortParam = issuesSortMode === 'wave' ? 'wave' : 'default';
    const serverVersion = state.workspace?.issuesSummary?.version || state.workspace?.issuesVersion || '';
    const isDecoupled = state.workspace?.issuesDecoupled === true;
    const queryOrSortChanged =
      issuesTabState.appliedQuery !== activeQuery ||
      (issuesTabState.loaded && (
        issuesTabState.appliedSort !== sortParam ||
        issuesTabState.appliedGroupBy !== groupByParam ||
        issuesTabState.appliedOrderBy !== orderByParam
      ));

    if (!force && !refreshRemote && !queryOrSortChanged) {
      if (!isDecoupled && !activeQuery) return;
      if (activeTab !== 'issues') return;
      if (issuesTabState.loaded && (!serverVersion || serverVersion === issuesTabState.lastServerVersion)) return;
    }
    if (issuesTabState.inFlightPromise && !force && !refreshRemote && !queryOrSortChanged) {
      return issuesTabState.inFlightPromise;
    }

    const searchSeq = ++latestIssuesSearchSeq;
    const wasLoaded = issuesTabState.loaded;
    if (!wasLoaded) {
      issuesTabState.isLoadingInitial = true;
    }
    if (activeQuery) {
      isSearchingIssues = true;
    }
    const queryParts = [
      'section=all',
      `openPage=${Math.max(1, issuesTabState.openPage)}`,
      `closedPage=${Math.max(1, issuesTabState.closedPage)}`,
      `pageSize=${ISSUES_PAGE_SIZE}`,
      'upToPage=1',
      `sort=${sortParam}`,
      `groupBy=${encodeURIComponent(groupByParam)}`,
      `orderBy=${encodeURIComponent(orderByParam)}`
    ];
    if (activeQuery) {
      queryParts.push(`q=${encodeURIComponent(activeQuery)}`);
      if (issuesViewState.viewId && issuesViewState.viewId !== 'all') {
        queryParts.push(`view=${encodeURIComponent(issuesViewState.viewId)}`);
      }
    }
    if (refreshRemote) queryParts.push('refresh=1');
    if (wsRoot) queryParts.push(`workspacePath=${encodeURIComponent(wsRoot)}`);
    const url = `/api/github-issues?${queryParts.join('&')}`;

    const reqPromise = apiCall(url, 'GET')
      .then((resp) => {
        if (searchSeq < latestIssuesSearchSeq) return;
        if (!currentState || currentState.mode !== 'WORKSPACE' || (currentState.canonicalRoot || '').trim() !== wsRoot) return;
        const latestServerVer = currentState.workspace?.issuesSummary?.version || currentState.workspace?.issuesVersion || serverVersion;
        applyPaginatedIssuesAllResponse(wsRoot, resp, {
          serverVersion: latestServerVer,
          query: activeQuery,
          sort: sortParam,
          groupBy: groupByParam,
          orderBy: orderByParam
        });
        isSearchingIssues = false;
        lastStateSignature = computeStateSignature(currentState);
        if (activeTab === 'issues') {
          render(true);
        }
      })
      .catch((err) => {
        if (searchSeq >= latestIssuesSearchSeq) {
          issuesTabState.isLoadingInitial = false;
          isSearchingIssues = false;
        }
        const isLinear = typeof currentState?.workspace?.issueTracker === 'string' &&
          currentState.workspace.issueTracker.trim().toLowerCase() === 'linear';
        const trackerLabel = isLinear ? 'Linear' : 'GitHub';
        console.error(`Failed to load paginated ${trackerLabel} issues:`, err);
        if (window.SolonyPrimitives && typeof window.SolonyPrimitives.showErrorToast === 'function') {
          window.SolonyPrimitives.showErrorToast(document, {
            message: `Failed to load ${trackerLabel} issues: ${err?.message || 'Unknown error'}`
          });
        }
      })
      .finally(() => {
        if (issuesTabState.inFlightPromise === reqPromise) {
          issuesTabState.inFlightPromise = null;
        }
      });

    issuesTabState.inFlightPromise = reqPromise;
    return reqPromise;
  }

  async function loadMoreIssuesSection(sectionKey) {
    if (!currentState || currentState.mode !== 'WORKSPACE') return;
    const isClosed = sectionKey === 'completed' || sectionKey === 'closed';
    const apiSection = isClosed ? 'closed' : 'open';
    if (isClosed ? issuesTabState.loadingMoreClosed : issuesTabState.loadingMoreOpen) return;
    if (isClosed ? !issuesTabState.closedHasMore : !issuesTabState.openHasMore) return;

    if (isClosed) issuesTabState.loadingMoreClosed = true;
    else issuesTabState.loadingMoreOpen = true;
    render(true);

    const wsRoot = typeof currentState.canonicalRoot === 'string' ? currentState.canonicalRoot.trim() : '';
    const nextCursor = isClosed ? issuesTabState.closedNextCursor : issuesTabState.openNextCursor;
    const nextPage = (isClosed ? issuesTabState.closedPage : issuesTabState.openPage) + 1;
    const groupByParam = issuesGroupOrder?.groupBy || DEFAULT_ISSUES_GROUP_BY || 'wave';
    const orderByParam = issuesGroupOrder?.orderBy || DEFAULT_ISSUES_ORDER_BY || 'number';
    const sortParam = issuesSortMode === 'wave' ? 'wave' : 'default';
    const activeQuery = getActiveIssuesQuery();
    const queryParts = [
      `section=${apiSection}`,
      nextCursor ? `cursor=${encodeURIComponent(nextCursor)}` : `page=${nextPage}`,
      `pageSize=${ISSUES_PAGE_SIZE}`,
      `sort=${sortParam}`,
      `groupBy=${encodeURIComponent(groupByParam)}`,
      `orderBy=${encodeURIComponent(orderByParam)}`
    ];
    if (activeQuery) {
      queryParts.push(`q=${encodeURIComponent(activeQuery)}`);
      if (issuesViewState.viewId && issuesViewState.viewId !== 'all') {
        queryParts.push(`view=${encodeURIComponent(issuesViewState.viewId)}`);
      }
    }
    if (wsRoot) queryParts.push(`workspacePath=${encodeURIComponent(wsRoot)}`);

    try {
      const resp = await apiCall(`/api/github-issues?${queryParts.join('&')}`, 'GET');
      if (!currentState || currentState.mode !== 'WORKSPACE' || (currentState.canonicalRoot || '').trim() !== wsRoot) return;
      const incoming = Array.isArray(resp?.items) ? resp.items : [];
      const targetList = isClosed ? issuesTabState.closedItems : issuesTabState.openItems;
      const seenIds = new Set(targetList.map((i) => {
        const idInfo = typeof resolveIssueIdentityUi === 'function' ? resolveIssueIdentityUi(i) : null;
        if (idInfo && idInfo.key) return idInfo.key;
        const n = Number(i?.number);
        return (Number.isInteger(n) && n > 0) ? `#${n}` : null;
      }).filter(Boolean));
      const merged = [...targetList];
      for (const item of incoming) {
        const idInfo = typeof resolveIssueIdentityUi === 'function' ? resolveIssueIdentityUi(item) : null;
        const num = Number(item?.number);
        const itemId = (idInfo && idInfo.key) ? idInfo.key : ((Number.isInteger(num) && num > 0) ? `#${num}` : null);
        if (itemId && seenIds.has(itemId)) continue;
        if (itemId) seenIds.add(itemId);
        merged.push(item);
      }
      if (isClosed) {
        issuesTabState.closedItems = merged;
        issuesTabState.closedPage = Number.isInteger(resp?.page) ? resp.page : nextPage;
        issuesTabState.closedHasMore = Boolean(resp?.hasMore);
        issuesTabState.closedHasMoreRemote = Boolean(resp?.hasMoreRemote);
        issuesTabState.closedTotalCount = Number.isInteger(resp?.totalCount) ? Math.max(resp.totalCount, merged.length) : merged.length;
        issuesTabState.closedNextCursor = typeof resp?.nextCursor === 'string' ? resp.nextCursor : null;
      } else {
        issuesTabState.openItems = merged;
        issuesTabState.openPage = Number.isInteger(resp?.page) ? resp.page : nextPage;
        issuesTabState.openHasMore = Boolean(resp?.hasMore);
        issuesTabState.openHasMoreRemote = Boolean(resp?.hasMoreRemote);
        issuesTabState.openTotalCount = Number.isInteger(resp?.totalCount) ? Math.max(resp.totalCount, merged.length) : merged.length;
        issuesTabState.openNextCursor = typeof resp?.nextCursor === 'string' ? resp.nextCursor : null;
      }
      if (typeof resp?.version === 'string' && resp.version) {
        issuesTabState.version = resp.version;
      }
      lastStateSignature = computeStateSignature(currentState);
    } catch (err) {
      console.error(`Failed to load more ${apiSection} GitHub issues:`, err);
      if (window.SolonyPrimitives && typeof window.SolonyPrimitives.showErrorToast === 'function') {
        window.SolonyPrimitives.showErrorToast(document, {
          message: `Failed to load more ${apiSection} issues: ${err?.message || 'Unknown error'}`
        });
      }
    } finally {
      if (isClosed) issuesTabState.loadingMoreClosed = false;
      else issuesTabState.loadingMoreOpen = false;
      render(true);
    }
  }

  function applyMasonryLayout(opts = {}) {
    if (isDragging || typeof layoutAllCardGrids !== 'function') return;
    layoutAllCardGrids(document, {
      shouldRelayout: () => !isDragging,
      ...opts
    });
  }

  function scheduleMasonryLayout(opts = {}) {
    if (isDragging || typeof layoutAllCardGrids !== 'function') return;
    if (typeof requestAnimationFrame === 'function') {
      if (masonryRafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(masonryRafId);
      }
      masonryRafId = requestAnimationFrame(() => {
        masonryRafId = null;
        applyMasonryLayout(opts);
      });
    } else {
      applyMasonryLayout(opts);
    }
  }

  async function getWorkspaceQuery() {
    if (window.sidecar && typeof window.sidecar.getWorkspaceUris === 'function') {
      const uris = await window.sidecar.getWorkspaceUris();
      if (uris && uris.length > 0) return `?workspaceUri=${encodeURIComponent(uris[0])}`;
    }
    return '';
  }

  async function apiCall(path, method, body) {
    const query = await getWorkspaceQuery();
    const fetchFn = (window.sidecar && window.sidecar.fetch) ? window.sidecar.fetch.bind(window.sidecar) : window.fetch;
    const opts = { method };
    if (body) opts.body = JSON.stringify(body);
    const requestUrl = (window.SolonyChipPopovers && typeof window.SolonyChipPopovers.appendWorkspaceQuery === 'function')
      ? window.SolonyChipPopovers.appendWorkspaceQuery(path, query)
      : (query ? `${path}${path.includes('?') ? '&' : '?'}${query.replace(/^[?&]+/, '')}` : path);
    const res = await fetchFn(requestUrl, opts);
    if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);
    const parsed = await res.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.error === 'string' && typeof parsed.errorCode === 'string') {
      throw new Error(JSON.stringify(parsed));
    }
    return parsed;
  }

  function parseIssueAttrId(raw) {
    if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) {
      return { provider: 'github', key: `#${raw}`, attrId: String(raw), issueNumber: raw };
    }
    const clean = String(raw || '').trim().replace(/^\[+|\]+$/g, '').trim();
    if (!clean) return null;
    const ghMatch = clean.match(/^(?:#|GH-|issue-)?([1-9]\d*)$/i);
    if (ghMatch) {
      const num = parseInt(ghMatch[1], 10);
      return { provider: 'github', key: `#${num}`, attrId: String(num), issueNumber: num };
    }
    const linMatch = clean.match(/^([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)$/);
    if (linMatch) {
      const prefix = linMatch[1].toUpperCase();
      if (prefix !== 'GH' && prefix !== 'ISSUE') {
        const key = `${prefix}-${parseInt(linMatch[2], 10)}`;
        return { provider: 'linear', key, attrId: key, issueNumber: key };
      }
    }
    return null;
  }

  function parseSelectedIssueKeys(selectedIssues) {
    if (!Array.isArray(selectedIssues)) return [];
    const seen = new Set();
    const out = [];
    for (const ref of selectedIssues) {
      const parsed = parseIssueAttrId(ref);
      if (parsed && !seen.has(parsed.key)) {
        seen.add(parsed.key);
        out.push(parsed.key);
      }
    }
    return out;
  }

  function countProjectsForIssue(state, issueKeyOrNum) {
    if (!state) return 0;
    const parsed = parseIssueAttrId(issueKeyOrNum);
    if (!parsed) return 0;
    const ref = parsed.key.toUpperCase();
    const all = state.atomicProjects || [];
    return all.filter((s) => {
      if (!s || typeof s !== 'object') return false;
      const refs = Array.isArray(s.issues) ? [...s.issues] : [];
      if (s.issue !== undefined && s.issue !== null) refs.push(s.issue);
      return refs.some((r) => {
        const p = parseIssueAttrId(r);
        return p ? p.key.toUpperCase() === ref : String(r).trim().toUpperCase() === ref;
      });
    }).length;
  }

  function countOpenWorkspaceIssues(ws) {
    if (ws && ws.issuesSummary && Number.isInteger(ws.issuesSummary.openCount)) {
      return ws.issuesSummary.openCount;
    }
    const list = Array.isArray(ws?.issues) ? ws.issues : [];
    const allKeys = new Set();
    const allNums = new Set();
    for (const i of list) {
      if (!i || typeof i !== 'object') continue;
      const rawRef = (typeof i.key === 'string' && i.key.trim())
        ? i.key.trim()
        : ((typeof i.identifier === 'string' && i.identifier.trim()) ? i.identifier.trim() : i.number);
      const parsed = parseIssueAttrId(rawRef);
      if (parsed) {
        allKeys.add(parsed.key);
        if (parsed.provider === 'github') allNums.add(parsed.number);
      } else {
        const n = Number(i.number);
        if (Number.isInteger(n) && n > 0) allNums.add(n);
      }
    }
    return list.filter((i) => {
      if (!i || String(i.state || 'OPEN').toUpperCase() === 'CLOSED') return false;
      const rawParentKey = typeof i.parentIssueKey === 'string' && i.parentIssueKey.trim() ? i.parentIssueKey.trim() : null;
      const parentParsed = rawParentKey ? parseIssueAttrId(rawParentKey) : null;
      const parentKey = parentParsed ? parentParsed.key : (rawParentKey ? rawParentKey.toUpperCase() : null);
      const pNum = Number(i.parentIssueNumber);
      const isChild = (parentKey && allKeys.has(parentKey))
        || (Number.isInteger(pNum) && pNum > 0 && allNums.has(pNum));
      return !isChild;
    }).length;
  }

  function computeStateSignature(state) {
    const workerOverlaySig = typeof computeWorkerIssuesOverlaySignature === 'function'
      ? computeWorkerIssuesOverlaySignature(Array.isArray(state?.atomicProjects) ? state.atomicProjects : [])
      : '';
    return JSON.stringify(state)
      + '|' + workerOverlaySig
      + '|' + issuesTabState.version
      + '|' + issuesTabState.openItems.length
      + '|' + issuesTabState.closedItems.length
      + '|' + (issuesTabState.loadingMoreOpen ? '1' : '0')
      + '|' + (issuesTabState.loadingMoreClosed ? '1' : '0')
      + '|' + (isSearchingIssues ? '1' : '0')
      + '|' + (issuesViewState.viewId || 'all')
      + '|' + issuesSearchDraft
      + '|' + (issuesFiltersExpanded ? '1' : '0')
      + '|' + (issuesSortDrawerExpanded ? '1' : '0')
      + '|' + (issuesGroupOrder?.groupBy || 'wave')
      + '|' + (issuesGroupOrder?.orderBy || 'number')
      + '|' + [...pendingIssueNumbers.keys()].join(',')
      + '|' + [...pendingIssueStateNums].sort().join(',')
      + '|' + [...pendingIssueUpdateNums].sort().join(',')
      + '|' + (openIssuePickerKey || '')
      + '|' + [...pendingArchiveIds].sort().join(',')
      + '|' + JSON.stringify([...archiveProgressMap.entries()])
      + '|' + JSON.stringify([...archiveActionErrors.entries()]);
  }

  function scheduleArchivePollIfNeeded() {
    const activeJob = typeof hasActiveArchiveWrapUpInState === 'function' && hasActiveArchiveWrapUpInState(currentState);
    const canPoll = typeof shouldPollNow === 'function'
      ? shouldPollNow(document, { isDragging, modalOpen: Boolean(activeModalAction) })
      : (!isDragging && !activeModalAction);
    if (activeJob && canPoll) {
      if (!archivePollTimer) {
        archivePollTimer = setTimeout(() => {
          archivePollTimer = null;
          refresh(true);
        }, 650);
      }
    } else if (!activeJob && archivePollTimer) {
      clearTimeout(archivePollTimer);
      archivePollTimer = null;
    }
  }

  // R33 (#66): while the server is still hydrating live git/gh/model data after a cold start,
  // poll once more after ~1s instead of waiting for the regular 3s tick.
  function scheduleHydrationPollIfNeeded() {
    if (!currentState || currentState.hydrating !== true || hydrationPollTimer) return;
    hydrationPollTimer = setTimeout(() => {
      hydrationPollTimer = null;
      refresh(true);
    }, 1000);
  }

  const STARTUP_RETRY_DELAYS_MS = [600, 1000, 1500, 2000, 2500];
  let startupStatusPollTimer = null;
  let startupRetryTimer = null;
  let startupStatusPollInFlight = false;
  let startupLoadingState = {
    phase: 'connecting',
    step: 0,
    totalSteps: 0,
    label: 'Connecting to Solony sidecar…',
    detail: '',
    attempt: 1,
    maxAttempts: STARTUP_RETRY_DELAYS_MS.length,
    isRetrying: false,
    error: '',
    startedAtMs: Date.now()
  };

  function stopStartupLoadingTimers() {
    if (startupStatusPollTimer) {
      if (typeof clearTimeout === 'function') clearTimeout(startupStatusPollTimer);
      startupStatusPollTimer = null;
    }
    if (startupRetryTimer) {
      if (typeof clearTimeout === 'function') clearTimeout(startupRetryTimer);
      startupRetryTimer = null;
    }
    startupStatusPollInFlight = false;
  }

  function renderStartupLoading() {
    if (currentState) return;
    const main = document.getElementById('main-content');
    if (!main || typeof renderStartupLoadingView !== 'function') return;
    const elapsedMs = Math.max(0, Date.now() - (startupLoadingState.startedAtMs || Date.now()));
    main.innerHTML = renderStartupLoadingView({ ...startupLoadingState, elapsedMs });
    const retryBtn = document.getElementById('btn-retry-initial-load');
    if (retryBtn) {
      retryBtn.onclick = () => refresh(false);
    }
  }

  function startStartupStatusPolling() {
    if (startupStatusPollTimer || currentState) return;
    const scheduleNext = (delayMs) => {
      if (currentState) return;
      startupStatusPollTimer = setTimeout(pollOnce, delayMs);
    };
    const pollOnce = () => {
      startupStatusPollTimer = null;
      if (currentState) {
        stopStartupLoadingTimers();
        return;
      }
      renderStartupLoading();
      if (startupStatusPollInFlight) {
        scheduleNext(350);
        return;
      }
      startupStatusPollInFlight = true;
      apiCall('/api/loading-status', 'GET')
        .then((status) => {
          if (currentState || !status || typeof status !== 'object') return;
          if (status.phase && status.phase !== 'idle') {
            startupLoadingState = {
              ...startupLoadingState,
              phase: status.phase,
              step: Number.isInteger(status.step) ? status.step : startupLoadingState.step,
              totalSteps: Number.isInteger(status.totalSteps) ? status.totalSteps : startupLoadingState.totalSteps,
              label: typeof status.label === 'string' && status.label.trim() ? status.label.trim() : startupLoadingState.label,
              detail: typeof status.detail === 'string' ? status.detail : startupLoadingState.detail,
              isRetrying: false,
              error: ''
            };
            renderStartupLoading();
          }
        })
        .catch(() => {
          // Best-effort status poll while sidecar boots
        })
        .finally(() => {
          startupStatusPollInFlight = false;
          if (!currentState && isRefreshing) {
            scheduleNext(350);
          }
        });
    };
    scheduleNext(200);
  }

  function refreshModelCatalogIfNeeded(opts = {}) {
    const forceRefresh = Boolean(opts && opts.forceRefresh);
    const now = Date.now();
    if (!forceRefresh && lastModelCatalogFetchAt > 0 && (now - lastModelCatalogFetchAt) < MODEL_CATALOG_CLIENT_TTL_MS) {
      return Promise.resolve(null);
    }
    if (modelCatalogFetchInFlight && !forceRefresh) {
      return modelCatalogFetchInFlight;
    }
    const url = forceRefresh ? '/api/models?forceRefresh=1' : '/api/models';
    const promise = apiCall(url, 'GET')
      .then((catalog) => {
        if (!catalog || !Array.isArray(catalog.models) || catalog.models.length === 0) return null;
        lastModelCatalogFetchAt = Date.now();
        if (!currentState) return catalog;
        const prevSig = JSON.stringify({
          models: currentState.availableModels || [],
          activeModelId: currentState.activeModelId || ''
        });
        const nextActive = typeof catalog.activeModelId === 'string' && catalog.activeModelId
          ? catalog.activeModelId
          : currentState.activeModelId;
        const nextSig = JSON.stringify({
          models: catalog.models,
          activeModelId: nextActive || ''
        });
        if (prevSig === nextSig) return catalog;
        currentState.availableModels = catalog.models;
        currentState.activeModelId = nextActive;
        if (openIssuePickerKey && openIssuePickerKey.startsWith('model:')) {
          render(true);
        }
        const lwSelect = document.getElementById('inp-lw-model');
        if (lwSelect && lwSelect.tagName === 'SELECT') {
          const prevVal = lwSelect.value;
          const activeLabel = catalog.models.find((m) => m.id === nextActive)?.label || nextActive || 'Default';
          const optsHtml = [
            `<option value="default">Default (${escapeHtml(activeLabel)})</option>`,
            ...catalog.models.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label || m.id)}</option>`)
          ].join('');
          lwSelect.innerHTML = optsHtml;
          if (prevVal && (prevVal === 'default' || catalog.models.some((m) => m.id === prevVal))) {
            lwSelect.value = prevVal;
          }
        }
        return catalog;
      })
      .catch(() => null)
      .finally(() => {
        if (modelCatalogFetchInFlight === promise) {
          modelCatalogFetchInFlight = null;
        }
      });
    modelCatalogFetchInFlight = promise;
    return promise;
  }

  async function refresh(silent, opts = {}) {
    if (silent && isRefreshing) return;
    if (!silent && !opts.isRetry && currentState) {
      refreshModelCatalogIfNeeded({ forceRefresh: true });
    }
    if (!currentState && !silent) {
      if (!opts.isRetry) {
        stopStartupLoadingTimers();
        startupLoadingState = {
          phase: 'connecting',
          step: 0,
          totalSteps: 0,
          label: 'Connecting to Solony sidecar…',
          detail: '',
          attempt: 1,
          maxAttempts: STARTUP_RETRY_DELAYS_MS.length,
          isRetrying: false,
          error: '',
          startedAtMs: Date.now()
        };
      }
      renderStartupLoading();
      startStartupStatusPolling();
    }
    isRefreshing = true;
    const reqSeq = ++latestStateRequestSeq;
    const main = document.getElementById('main-content');
    try {
      const nextState = await apiCall('/api/state', 'GET');
      if (reqSeq < latestAppliedStateSeq) return;
      latestAppliedStateSeq = reqSeq;
      stopStartupLoadingTimers();
      for (const [issNum, prevCount] of pendingIssueNumbers.entries()) {
        if (countProjectsForIssue(nextState, issNum) > prevCount) pendingIssueNumbers.delete(issNum);
      }
      currentState = nextState;
      if (!hasHydratedUiPrefs && nextState && nextState.uiPrefs && typeof nextState.uiPrefs === 'object') {
        hydrateFromBackendUiPrefs(nextState.uiPrefs, nextState.workspace?.workspaceId || null);
        hasHydratedUiPrefs = true;
      }
      if (typeof syncMinimizedCardIdsFromState === 'function') {
        syncMinimizedCardIdsFromState(currentState, minimizedCardIds, pendingMinimizeIds);
      }
      for (const pendingId of [...pendingArchiveIds]) {
        const s = findSessionById(pendingId);
        if (!s || s.archiveWrapUp) {
          pendingArchiveIds.delete(pendingId);
          archiveProgressMap.delete(pendingId);
        }
      }
      for (const errConvId of [...archiveActionErrors.keys()]) {
        const s = findSessionById(errConvId);
        if (!s || s.isWorking || s.archiveWrapUp) {
          archiveActionErrors.delete(errConvId);
        }
      }
      for (const gitConvId of [...gitActionErrors.keys()]) {
        const s = findSessionById(gitConvId);
        if (s && typeof isSessionResolvingMergeConflict === 'function' && isSessionResolvingMergeConflict(s)) {
          gitActionErrors.delete(gitConvId);
        }
      }
      scheduleArchivePollIfNeeded();
      scheduleHydrationPollIfNeeded();
      syncIssuesTabIfNeeded(currentState);
      const nextSig = computeStateSignature(nextState);
      if (silent && nextSig === lastStateSignature) return;
      lastStateSignature = nextSig;
      render(Boolean(silent));
    } catch (err) {
      stopStartupLoadingTimers();
      if (!currentState && !silent) {
        const attempt = startupLoadingState.attempt || 1;
        if (attempt < STARTUP_RETRY_DELAYS_MS.length) {
          const delayMs = STARTUP_RETRY_DELAYS_MS[attempt - 1];
          startupLoadingState = {
            ...startupLoadingState,
            phase: 'connecting',
            step: 0,
            totalSteps: 0,
            label: 'Waiting for Solony sidecar…',
            detail: 'Sidecar is starting up',
            attempt: attempt + 1,
            maxAttempts: STARTUP_RETRY_DELAYS_MS.length,
            isRetrying: true,
            error: `Retrying connection (${attempt + 1}/${STARTUP_RETRY_DELAYS_MS.length})…`
          };
          renderStartupLoading();
          startupRetryTimer = setTimeout(() => {
            startupRetryTimer = null;
            refresh(false, { isRetry: true });
          }, delayMs);
        } else {
          startupLoadingState = {
            ...startupLoadingState,
            isRetrying: false,
            label: 'Unable to load workspace state',
            detail: '',
            error: err && err.message ? err.message : 'Failed to connect to Solony sidecar.'
          };
          renderStartupLoading();
        }
      } else if (!silent) {
        main.innerHTML = `
          <div class="project-card" style="max-width:460px">
            <h3 style="margin:0;font-size:var(--font-size-normal)">Unable to refresh Solony state</h3>
            <div class="meta-row">${escapeHtml(err && err.message ? err.message : 'Connection failed')}</div>
            <div style="display:flex;gap:8px;margin-top:4px">
              <button type="button" class="btn btn-primary" id="btn-retry-state-refresh">↻ Retry</button>
            </div>
          </div>
        `;
        const retryStateBtn = document.getElementById('btn-retry-state-refresh');
        if (retryStateBtn) {
          retryStateBtn.onclick = () => refresh(false);
        }
      }
    } finally {
      isRefreshing = false;
    }
  }

  function findSessionById(convId) {
    if (!currentState) return null;
    if (currentState.mode === 'PROGRAM') {
      for (const w of currentState.workspaces || []) {
        if (!w || !w.reachable || !w.board) continue;
        const b = w.board;
        const allWs = [...(b.atomicProjects || []), ...(b.scratchSessions || [])];
        const found = allWs.find((s) => s.conversationId === convId);
        if (found) return found;
      }
      return null;
    }
    const all = [...(currentState.atomicProjects || []), ...(currentState.scratchSessions || [])];
    return all.find((s) => s.conversationId === convId);
  }

  function maybeRefreshMissingIssues(chipKey, triggerEl) {
    if (typeof chipKey !== 'string' || !chipKey.startsWith('issues:')) return;
    const dropdown = document.querySelector(`[data-git-dropdown="${chipKey}"]`);
    if (!dropdown || !dropdown.querySelector('[data-issue-missing-meta="true"]')) return;
    const wsCtx = resolveCardWorkspaceContext(triggerEl || dropdown);
    const effectiveWsPath = wsCtx.workspacePath
      || (currentState?.mode === 'WORKSPACE' && typeof currentState.canonicalRoot === 'string' && currentState.canonicalRoot.trim()
          ? currentState.canonicalRoot.trim()
          : null);
    const cacheKey = effectiveWsPath || '__default__';
    const now = Date.now();
    if (now - (lastIssueRefreshAt.get(cacheKey) || 0) < ISSUE_REFRESH_COOLDOWN_MS) return;
    lastIssueRefreshAt.set(cacheKey, now);
    const url = effectiveWsPath
      ? `/api/github-issues?refresh=1&workspacePath=${encodeURIComponent(effectiveWsPath)}`
      : '/api/github-issues?refresh=1';
    apiCall(url, 'GET')
      .then((freshIssues) => {
        if (!Array.isArray(freshIssues) || !currentState) return;
        const updated = window.SolonyChipPopovers.applyFreshIssuesToState(currentState, wsCtx.workspacePath, freshIssues);
        if (updated) {
          lastStateSignature = computeStateSignature(currentState);
          render(true);
        }
      })
      .catch(() => { /* best-effort background refresh */ });
  }

  async function fetchFreshIssuesForWorkspace(wsPath) {
    const effectiveWsPath = (typeof wsPath === 'string' && wsPath.trim())
      ? wsPath.trim()
      : (currentState?.mode === 'WORKSPACE' && typeof currentState.canonicalRoot === 'string' && currentState.canonicalRoot.trim()
          ? currentState.canonicalRoot.trim()
          : null);
    const cacheKey = effectiveWsPath || '__default__';
    const now = Date.now();
    if (now - (lastIssueRefreshAt.get(cacheKey) || 0) < ISSUE_REFRESH_COOLDOWN_MS) {
      if (wsPath && currentState?.mode === 'PROGRAM') {
        const wsEntry = (currentState.workspaces || []).find((w) => w && w.path === wsPath);
        return wsEntry?.board?.workspace?.issues || wsEntry?.board?.issues || [];
      }
      return currentState?.workspace?.issues || [];
    }
    lastIssueRefreshAt.set(cacheKey, now);
    const url = effectiveWsPath
      ? `/api/github-issues?refresh=1&workspacePath=${encodeURIComponent(effectiveWsPath)}`
      : '/api/github-issues?refresh=1';
    const freshIssues = await apiCall(url, 'GET');
    if (Array.isArray(freshIssues) && currentState && window.SolonyChipPopovers) {
      window.SolonyChipPopovers.applyFreshIssuesToState(currentState, wsPath, freshIssues);
    }
    return Array.isArray(freshIssues) ? freshIssues : [];
  }

  function resolveCardWorkspaceContext(el) {
    if (!el || typeof el.closest !== 'function' || !currentState || currentState.mode !== 'PROGRAM') {
      const wsIssues = currentState?.workspace?.issues || [];
      return {
        workspacePath: null,
        issues: wsIssues,
        loadIssues: () => fetchFreshIssuesForWorkspace(null),
        scopedApiCall: apiCall,
        onMutationState: async (nextState) => nextState
      };
    }
    const section = el.closest('[data-workspace-path]');
    const wsPath = section ? section.getAttribute('data-workspace-path') : null;
    if (!wsPath) {
      const wsIssues = currentState?.workspace?.issues || [];
      return {
        workspacePath: null,
        issues: wsIssues,
        loadIssues: () => fetchFreshIssuesForWorkspace(null),
        scopedApiCall: apiCall,
        onMutationState: async (nextState) => nextState
      };
    }
    const wsEntry = (currentState.workspaces || []).find((w) => w && w.path === wsPath);
    const issues = wsEntry?.board?.workspace?.issues || wsEntry?.board?.issues || [];
    const scopedApiCall = async (path, method, body) => {
      const payload = body && typeof body === 'object' ? { ...body, workspacePath: wsPath } : body;
      const res = await apiCall(path, method, payload);
      if (currentState?.mode === 'PROGRAM' && res && res.mode === 'WORKSPACE') {
        return apiCall('/api/state', 'GET');
      }
      return res;
    };
    const onMutationState = async (nextState) => {
      if (currentState?.mode === 'PROGRAM' && nextState && nextState.mode === 'WORKSPACE') {
        return apiCall('/api/state', 'GET');
      }
      return nextState;
    };
    return {
      workspacePath: wsPath,
      workspace: wsEntry?.board?.workspace || null,
      currentBranch: wsEntry?.currentBranch || wsEntry?.board?.workspace?.currentBranch || null,
      issues,
      loadIssues: () => fetchFreshIssuesForWorkspace(wsPath),
      scopedApiCall,
      onMutationState
    };
  }

  function resolveLaunchWorkspaceOptions(el) {
    const wsCtx = resolveCardWorkspaceContext(el);
    const launchTarget = typeof resolveWorkspaceLaunchTarget === 'function'
      ? resolveWorkspaceLaunchTarget(currentState || {}, wsCtx.workspacePath)
      : {
          mode: currentState?.mode || 'WORKSPACE',
          workspacePath: wsCtx.workspacePath || null,
          workspace: currentState?.workspace || wsCtx.workspace || null,
          currentBranch: wsCtx.currentBranch || currentState?.workspace?.currentBranch || null,
          defaultBranchStrategy: currentState?.workspace?.defaultBranchStrategy || 'isolated_worktree'
        };
    const isProgram = currentState?.mode === 'PROGRAM';
    const targetWs = launchTarget.workspace;
    const targetPath = launchTarget.workspacePath || wsCtx.workspacePath || null;
    const issues = isProgram
      ? (Array.isArray(targetWs?.issues) ? targetWs.issues : wsCtx.issues)
      : getEffectiveWorkspaceIssues(currentState?.workspace);
    const loadIssues = () => fetchFreshIssuesForWorkspace(isProgram ? targetPath : null);
    const scopedApiCall = (isProgram && targetPath)
      ? async (path, method, body) => {
          const payload = body && typeof body === 'object' ? { ...body, workspacePath: targetPath } : body;
          const res = await apiCall(path, method, payload);
          if (currentState?.mode === 'PROGRAM' && res && res.mode === 'WORKSPACE') {
            return apiCall('/api/state', 'GET');
          }
          return res;
        }
      : wsCtx.scopedApiCall;
    const issueTracker = (typeof targetWs?.issueTracker === 'string' && targetWs.issueTracker.trim())
      ? targetWs.issueTracker.trim().toLowerCase()
      : 'github';
    const trackerDisplayName = (typeof targetWs?.trackerDisplayName === 'string' && targetWs.trackerDisplayName.trim())
      ? targetWs.trackerDisplayName.trim()
      : null;
    const trackerKeyPlaceholder = (typeof targetWs?.trackerKeyPlaceholder === 'string' && targetWs.trackerKeyPlaceholder.trim())
      ? targetWs.trackerKeyPlaceholder.trim()
      : null;
    return {
      issues,
      issueTracker,
      trackerDisplayName,
      trackerKeyPlaceholder,
      defaultBranchStrategy: launchTarget.defaultBranchStrategy || 'isolated_worktree',
      currentBranch: launchTarget.currentBranch || null,
      loadIssues,
      apiCall: scopedApiCall
    };
  }

  function applyNextState(nextState) {
    if (!nextState || typeof nextState !== 'object') return;
    latestAppliedStateSeq = ++latestStateRequestSeq;
    currentState = {
      ...currentState,
      ...nextState,
      hydrating: Boolean(nextState.hydrating),
      availableModels: nextState.availableModels || currentState?.availableModels || [],
      activeModelId: nextState.activeModelId || currentState?.activeModelId || ''
    };
    if (typeof syncMinimizedCardIdsFromState === 'function') {
      syncMinimizedCardIdsFromState(currentState, minimizedCardIds, pendingMinimizeIds);
    }
    for (const gitConvId of [...gitActionErrors.keys()]) {
      const s = findSessionById(gitConvId);
      if (s && typeof isSessionResolvingMergeConflict === 'function' && isSessionResolvingMergeConflict(s)) {
        gitActionErrors.delete(gitConvId);
      }
    }
    lastStateSignature = computeStateSignature(currentState);
    scheduleArchivePollIfNeeded();
    scheduleHydrationPollIfNeeded();
    if (currentState?.mode === 'WORKSPACE' && issuesTabState.loaded && currentState.workspace?.issuesDecoupled !== true) {
      syncIssuesTabIfNeeded(currentState, { force: true });
    } else {
      syncIssuesTabIfNeeded(currentState);
    }
  }

  function onModalStateCompleted(nextState) {
    activeModalAction = null;
    applyNextState(nextState);
    render();
  }

  function syncTopBarForMode(state) {
    const headerTitle = document.getElementById('header-title');
    const topActions = typeof document.querySelector === 'function' ? document.querySelector('.top-actions') : null;
    const isProgram = state && state.mode === 'PROGRAM';

    if (document.body && document.body.classList) {
      if (isProgram) document.body.classList.add('is-program-mode');
      else document.body.classList.remove('is-program-mode');
    }

    if (isProgram) {
      const workspaces = Array.isArray(state.workspaces) ? state.workspaces : [];
      const idleCount = workspaces.filter((w) => {
        if (!w || !w.reachable || !w.board) return false;
        const c = Array.isArray(w.board.atomicProjects) ? w.board.atomicProjects.length : 0;
        return c === 0;
      }).length;
      if (headerTitle) headerTitle.textContent = 'Multi-Workspace Overview';

      if (topActions) {
        topActions.innerHTML = `
          <button type="button" class="btn btn-ghost${hideIdleWorkspaces ? ' active' : ''}" id="btn-top-hide-idle" data-hide-idle="${hideIdleWorkspaces}" title="Toggle idle workspaces">${hideIdleWorkspaces ? `Show idle (${idleCount})` : 'Hide idle'}</button>
          <button type="button" class="btn btn-ghost" id="btn-refresh" title="Refresh State">↻ Sync</button>
          <button type="button" class="btn btn-primary" id="btn-top-enroll-workspace">+ Workspace</button>
        `;
        const syncBtn = document.getElementById('btn-refresh');
        if (syncBtn) syncBtn.onclick = () => refresh(false);
        const topIdleBtn = document.getElementById('btn-top-hide-idle');
        if (topIdleBtn) {
          topIdleBtn.onclick = () => {
            hideIdleWorkspaces = typeof persistHideIdleWorkspaces === 'function'
              ? persistHideIdleWorkspaces(storageRef, !hideIdleWorkspaces)
              : !hideIdleWorkspaces;
            syncUiPrefsToBackend({ global: { hideIdleWorkspaces } });
            render();
          };
        }
        const topEnrollBtn = document.getElementById('btn-top-enroll-workspace');
        if (topEnrollBtn && typeof promptEnrollWorkspace === 'function') {
          topEnrollBtn.onclick = () => {
            activeModalAction = promptEnrollWorkspace({ doc: document, apiCall, onCompleted: onModalStateCompleted });
          };
        }
      }
      return;
    }

    if (topActions) {
      if (state && state.mode === 'WORKSPACE') {
        const isLinearTracker = typeof state.workspace?.issueTracker === 'string' &&
          state.workspace.issueTracker.trim().toLowerCase() === 'linear';
        const linear = isLinearTracker && state.workspace && state.workspace.linear && typeof state.workspace.linear === 'object'
          ? state.workspace.linear
          : null;
        const linearLabel = linear && (linear.team || linear.project)
          ? [linear.team, linear.project].filter(Boolean).join(' / ')
          : '';
        const linearBtnTitle = linearLabel
          ? `Workspace Settings • Linear: ${linearLabel}`
          : 'Workspace Settings';
        const linearPillHtml = (isLinearTracker && linearLabel)
          ? `<button type="button" class="btn btn-ghost" id="btn-linear-binding" title="${escapeHtml(linearBtnTitle)}" style="font-size:var(--font-size-small);opacity:0.9">Linear: ${escapeHtml(linearLabel)}</button>`
          : '';
        topActions.innerHTML = `
          ${linearPillHtml}
          <button type="button" class="btn btn-ghost" id="btn-workspace-settings" title="${escapeHtml(isLinearTracker ? linearBtnTitle : 'Workspace Settings')}">⚙ Settings</button>
          <button type="button" class="btn btn-ghost" id="btn-refresh" title="Refresh State">↻ Sync</button>
        `;
        const openSettings = (targetTab = 'workspace') => openWorkspaceSettingsModal(targetTab);
        const settingsBtn = document.getElementById('btn-workspace-settings');
        if (settingsBtn) settingsBtn.onclick = () => openSettings('workspace');
        const linearBtn = document.getElementById('btn-linear-binding');
        if (linearBtn) linearBtn.onclick = () => openSettings('integrations');
        const syncBtn = document.getElementById('btn-refresh');
        if (syncBtn) syncBtn.onclick = () => refresh(false);
      } else if (document.getElementById('btn-top-enroll-workspace') || document.getElementById('btn-workspace-settings')) {
        topActions.innerHTML = `<button class="btn btn-ghost" id="btn-refresh" title="Refresh State">↻ Sync</button>`;
        const syncBtn = document.getElementById('btn-refresh');
        if (syncBtn) syncBtn.onclick = () => refresh(false);
      }
    }
  }

  function syncHydrationStatusBar(state) {
    const statusBar = document.getElementById('hydration-status-bar');
    if (!statusBar) return;
    const html = typeof renderHydrationStatusBadge === 'function'
      ? renderHydrationStatusBadge(state)
      : '';
    if (html) {
      statusBar.innerHTML = html;
      statusBar.hidden = false;
      statusBar.setAttribute('data-hydrating', 'true');
    } else {
      statusBar.innerHTML = '';
      statusBar.hidden = true;
      statusBar.removeAttribute('data-hydrating');
    }
  }

  function render(isLiveUpdate) {
    const main = document.getElementById('main-content');
    const headerTitle = document.getElementById('header-title');

    if (!currentState) return;
    syncTopBarForMode(currentState);
    syncHydrationStatusBar(currentState);

    if (currentState.mode === 'UNINITIALIZED') {
      headerTitle.textContent = currentState.suggestedName || 'Solony';
      main.innerHTML = `
        <div class="project-card" style="max-width:460px">
          <h3 style="margin:0;font-size:var(--font-size-normal)">Uninitialized Repository</h3>
          <div class="meta-row">Root: ${escapeHtml(currentState.canonicalRoot)}</div>
          <div style="display:flex;gap:8px;margin-top:8px">
            <button type="button" class="btn btn-primary" id="btn-init-ws">Activate Workspace</button>
            <button type="button" class="btn" id="btn-init-prog">Initialize Multi-Workspace Overview</button>
          </div>
        </div>
      `;
      document.getElementById('btn-init-ws').onclick = async () => {
        currentState = await apiCall('/api/init-workspace', 'POST', { name: currentState.suggestedName, description: '' });
        render();
      };
      document.getElementById('btn-init-prog').onclick = async () => {
        currentState = await apiCall('/api/init-program', 'POST', { name: `${currentState.suggestedName} Overview`, objective: 'Multi-workspace overview' });
        render();
      };
      return;
    }

    if (currentState.mode === 'PROGRAM') {
      const portfolioViewOpts = {
        openGitDropdownId,
        openOverflowMenuId,
        pendingGitIds,
        pendingGitActions,
        pendingArchiveIds,
        gitActionErrors,
        archiveProgressMap,
        archiveActionErrors,
        minimizedCardIds,
        availableModels: currentState.availableModels || [],
        hideIdleWorkspaces,
        collapsedWorkspaceIds,
        expandedIdleWorkspaceIds
      };
      if (isLiveUpdate && document.getElementById('program-portfolio-panel') && typeof reconcileProgramPortfolioBoard === 'function') {
        const reconciled = reconcileProgramPortfolioBoard(
          document,
          currentState,
          { renderSessionCard },
          portfolioViewOpts
        );
        if (reconciled) {
          applyMasonryLayout();
          bindWorkspaceEvents();
          return;
        }
      }
      sortableInstances = destroySortables(sortableInstances);
      main.innerHTML = renderProgramPortfolioPanel(currentState, portfolioViewOpts);
      if (typeof syncBlinkPhase === 'function') syncBlinkPhase(main);
      applyMasonryLayout();
      bindWorkspaceEvents();
      if (typeof initProgramDragAndDrop === 'function') {
        sortableInstances = initProgramDragAndDrop({
          doc: document,
          Sortable: window.Sortable,
          state: currentState,
          apiCall,
          onStateChange: (nextState) => {
            isDragging = false;
            applyNextState(nextState);
            render();
          },
          onDragStateChange: (dragging) => { isDragging = dragging; }
        });
      }
      return;
    }

    const syncWorkspaceTabsNav = () => {
      const ws = currentState.workspace || {};
      const issuesCount = countOpenWorkspaceIssues(ws);
      const atomics = currentState.atomicProjects || [];
      const workersCount = atomics.length;
      const hasActiveWorking = atomics.some((a) => Boolean(a && a.isWorking));
      const tabsNav = document.querySelector('.workspace-tabs');
      if (tabsNav) {
        const temp = document.createElement('div');
        temp.innerHTML = renderWorkspaceTabs(activeTab, { issuesCount, workersCount, hasActiveWorking }).trim();
        if (temp.firstElementChild && tabsNav.innerHTML !== temp.firstElementChild.innerHTML) {
          tabsNav.innerHTML = temp.firstElementChild.innerHTML;
        }
      }
    };

    if (isLiveUpdate && activeTab === 'workers' && document.getElementById('tab-panel-workers') && typeof reconcileWorkersBoard === 'function') {
      const reconciled = reconcileWorkersBoard(document, currentState, { renderSessionCard }, { openGitDropdownId, openOverflowMenuId, pendingGitIds, pendingGitActions, pendingArchiveIds, gitActionErrors, archiveProgressMap, archiveActionErrors, minimizedCardIds, availableModels: currentState.availableModels || [], sortMode: workersSortMode, repoWebUrl: currentState.workspace?.repoWebUrl || null, issues: currentState.workspace?.issues || [] });
      if (reconciled) {
        syncWorkspaceTabsNav();
        applyMasonryLayout();
        bindWorkspaceEvents();
        return;
      }
    }

    if (isLiveUpdate && activeTab === 'issues' && document.getElementById('tab-panel-issues') && typeof reconcileIssuesPanel === 'function') {
      const ws = currentState.workspace || {};
      syncWorkspaceSavedViewSelection(ws);
      const issuesList = getEffectiveWorkspaceIssues(ws);
      const issuesPagination = getEffectiveIssuesPagination();
      const isServerApplied = Boolean(issuesTabState.loaded && issuesTabState.appliedQuery === issuesSearchDraft.trim() && (ws.issuesDecoupled === true || issuesTabState.serverAppliedSearch));
      const panelHtml = renderWorkspaceTabPanel(currentState, { activeTab, scratchExpanded, expandedIssues, collapsedIssueBundles, pendingIssueNumbers, pendingIssueStateNums, pendingIssueUpdateNums, openIssuePickerKey, isRefreshingIssues: isRefreshingIssuesTab, isLoadingIssuesInitial: issuesTabState.isLoadingInitial, isSearchingIssues, issuesSearchQuery: issuesSearchDraft, activeIssueViewId: issuesViewState.viewId, issuesSearchServerApplied: isServerApplied, issuesFiltersExpanded, issuesSortDrawerExpanded, issuesGroupBy: issuesGroupOrder.groupBy, issuesOrderBy: issuesGroupOrder.orderBy, issuesList, issuesPagination, openGitDropdownId, openOverflowMenuId, pendingGitIds, pendingGitActions, pendingArchiveIds, gitActionErrors, archiveProgressMap, archiveActionErrors, minimizedCardIds, availableModels: currentState.availableModels || [], sortMode: workersSortMode, issuesSortMode, issuesSections: issuesSectionState });
      const reconciled = reconcileIssuesPanel(document, panelHtml);
      if (reconciled) {
        syncWorkspaceTabsNav();
        if (highlightedIssueNumbers.size > 0) {
          for (const num of highlightedIssueNumbers) {
            document.querySelectorAll(`[data-issue-row-number="${num}"]`).forEach((el) => {
              el.classList.add('is-highlighted');
            });
          }
        }
        bindWorkspaceEvents();
        return;
      }
    }

    sortableInstances = destroySortables(sortableInstances);
    renderWorkspaceView(main, headerTitle);
  }

  function openWorkspaceSettingsModal(targetTab = 'workspace') {
    if (typeof promptWorkspaceSettings === 'function' && currentState && currentState.workspace) {
      const prevIssueTracker = currentState.workspace.issueTracker || 'github';
      const prevLinearTeam = currentState.workspace.linear?.team || '';
      const prevLinearProject = currentState.workspace.linear?.project || '';
      activeModalAction = promptWorkspaceSettings({
        doc: document,
        workspace: currentState.workspace,
        linearCredentials: currentState.linearCredentials || null,
        loadLinearCatalog: (catalogOpts) => apiCall(
          catalogOpts && catalogOpts.forceRefresh ? '/api/linear-catalog?forceRefresh=1' : '/api/linear-catalog',
          'GET'
        ),
        onCredentialsUpdated: (nextCreds) => {
          if (currentState) {
            currentState.linearCredentials = nextCreds || null;
          }
        },
        activeTab: targetTab === 'integrations' ? 'integrations' : 'workspace',
        apiCall,
        onCompleted: (nextState) => {
          onModalStateCompleted(nextState);
          const nextIssueTracker = nextState?.workspace?.issueTracker || 'github';
          const nextLinearTeam = nextState?.workspace?.linear?.team || '';
          const nextLinearProject = nextState?.workspace?.linear?.project || '';
          if (
            issuesTabState.loaded &&
            (prevIssueTracker !== nextIssueTracker ||
              (nextIssueTracker === 'linear' && (prevLinearTeam !== nextLinearTeam || prevLinearProject !== nextLinearProject)))
          ) {
            syncIssuesTabIfNeeded(currentState, { force: true });
          }
        }
      });
    }
  }

  function renderWorkspaceView(main, headerTitle) {
    const ws = currentState.workspace;
    syncWorkspaceSavedViewSelection(ws);
    const atomics = currentState.atomicProjects || [];
    headerTitle.textContent = ws.name;

    const workersCount = atomics.length;
    const issuesCount = countOpenWorkspaceIssues(ws);
    const hasActiveWorking = atomics.some((a) => Boolean(a && a.isWorking));
    const issuesList = getEffectiveWorkspaceIssues(ws);
    const issuesPagination = getEffectiveIssuesPagination();
    const isServerApplied = Boolean(issuesTabState.loaded && issuesTabState.appliedQuery === issuesSearchDraft.trim() && (ws.issuesDecoupled === true || issuesTabState.serverAppliedSearch));

    const tabsHtml = renderWorkspaceTabs(activeTab, { issuesCount, workersCount, hasActiveWorking });
    const panelHtml = renderWorkspaceTabPanel(currentState, { activeTab, scratchExpanded, expandedIssues, collapsedIssueBundles, pendingIssueNumbers, pendingIssueStateNums, pendingIssueUpdateNums, openIssuePickerKey, isRefreshingIssues: isRefreshingIssuesTab, isLoadingIssuesInitial: issuesTabState.isLoadingInitial, isSearchingIssues, issuesSearchQuery: issuesSearchDraft, activeIssueViewId: issuesViewState.viewId, issuesSearchServerApplied: isServerApplied, issuesFiltersExpanded, issuesSortDrawerExpanded, issuesGroupBy: issuesGroupOrder.groupBy, issuesOrderBy: issuesGroupOrder.orderBy, issuesList, issuesPagination, openGitDropdownId, openOverflowMenuId, pendingGitIds, pendingGitActions, pendingArchiveIds, gitActionErrors, archiveProgressMap, archiveActionErrors, minimizedCardIds, availableModels: currentState.availableModels || [], sortMode: workersSortMode, issuesSortMode, issuesSections: issuesSectionState });
    main.innerHTML = `${tabsHtml}${panelHtml}`;
    if (typeof syncBlinkPhase === 'function') syncBlinkPhase(main);
    if (activeTab === 'workers') applyMasonryLayout();
    if (activeTab === 'issues' && highlightedIssueNumbers.size > 0) {
      for (const num of highlightedIssueNumbers) {
        document.querySelectorAll(`[data-issue-row-number="${num}"]`).forEach((el) => {
          el.classList.add('is-highlighted');
        });
      }
    }

    bindWorkspaceEvents();
    if (activeTab === 'workers') {
      sortableInstances = initWorkspaceDragAndDrop({
        doc: document,
        Sortable: window.Sortable,
        state: currentState,
        apiCall,
        onManualReorder: () => {
          if (workersSortMode !== 'manual') {
            const wsId = currentState?.workspace?.workspaceId || null;
            workersSortMode = typeof persistWorkersSortMode === 'function'
              ? persistWorkersSortMode(storageRef, 'manual', wsId)
              : 'manual';
            syncUiPrefsToBackend({
              global: { workersSortMode },
              ...(wsId ? { workspaceId: wsId, workspace: { workersSortMode } } : {})
            });
            const sortEl = document.getElementById('select-workers-sort');
            if (sortEl) sortEl.value = 'manual';
          }
        },
        onStateChange: (nextState) => {
          isDragging = false;
          applyNextState(nextState);
          render();
        },
        onDragStateChange: (dragging) => { isDragging = dragging; }
      });
    }
  }

  function bindWorkspaceEvents() {
    const availableModels = currentState.availableModels || [];
    const activeModelId = currentState.activeModelId || '';

    const sortSelect = document.getElementById('select-workers-sort');
    if (sortSelect) {
      sortSelect.onchange = (e) => {
        const nextMode = e.target.value;
        const wsId = currentState?.workspace?.workspaceId || null;
        workersSortMode = typeof persistWorkersSortMode === 'function'
          ? persistWorkersSortMode(storageRef, nextMode, wsId)
          : nextMode;
        syncUiPrefsToBackend({
          global: { workersSortMode },
          ...(wsId ? { workspaceId: wsId, workspace: { workersSortMode } } : {})
        });
        render();
      };
    }

    const issuesSortSelect = document.getElementById('select-issues-sort');
    if (issuesSortSelect) {
      issuesSortSelect.onchange = (e) => {
        const nextMode = e.target.value;
        const wsId = currentState?.workspace?.workspaceId || null;
        issuesSortMode = typeof persistIssuesSortMode === 'function'
          ? persistIssuesSortMode(storageRef, nextMode, wsId)
          : nextMode;
        syncUiPrefsToBackend({
          global: { issuesSortMode },
          ...(wsId ? { workspaceId: wsId, workspace: { issuesSortMode } } : {})
        });
        if (currentState?.workspace?.issuesDecoupled && issuesTabState.loaded) {
          syncIssuesTabIfNeeded(currentState, { force: true });
        } else {
          render();
        }
      };
    }

    document.querySelectorAll('[data-open-settings]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const targetTab = (btn.getAttribute('data-open-settings') || 'workspace').trim();
        openWorkspaceSettingsModal(targetTab === 'integrations' ? 'integrations' : 'workspace');
      };
    });

    document.querySelectorAll('[data-load-more-issues]').forEach((btn) => {
      btn.onclick = () => {
        const secKey = btn.getAttribute('data-load-more-issues');
        if (secKey) loadMoreIssuesSection(secKey);
      };
    });

    function setIssuesFiltersExpanded(expanded, { focusInput = false } = {}) {
      issuesFiltersExpanded = Boolean(expanded);
      if (issuesFiltersExpanded) {
        issuesSortDrawerExpanded = false;
      }
      render(true);
      if (issuesFiltersExpanded && focusInput) {
        const input = document.getElementById('inp-issues-search');
        if (input && typeof input.focus === 'function') {
          input.focus();
          if (input.value && typeof input.setSelectionRange === 'function') {
            const len = input.value.length;
            input.setSelectionRange(len, len);
          }
        }
      }
    }

    function setIssuesSortDrawerExpanded(expanded) {
      issuesSortDrawerExpanded = Boolean(expanded);
      if (issuesSortDrawerExpanded) {
        issuesFiltersExpanded = false;
      }
      render(true);
    }

    function commitIssuesGroupOrderAndSync(nextGroupBy, nextOrderBy) {
      const wsId = currentState?.workspace?.workspaceId || null;
      const nextState = {
        groupBy: nextGroupBy || issuesGroupOrder?.groupBy || DEFAULT_ISSUES_GROUP_BY || 'wave',
        orderBy: nextOrderBy || issuesGroupOrder?.orderBy || DEFAULT_ISSUES_ORDER_BY || 'number'
      };
      issuesGroupOrder = typeof persistIssuesGroupOrder === 'function'
        ? persistIssuesGroupOrder(storageRef, nextState, wsId)
        : nextState;
      syncUiPrefsToBackend({
        global: { issuesGroupOrder },
        ...(wsId ? { workspaceId: wsId, workspace: { issuesGroupOrder } } : {})
      });
      issuesTabState.openPage = 1;
      issuesTabState.closedPage = 1;
      issuesTabState.openNextCursor = null;
      issuesTabState.closedNextCursor = null;
      if (currentState?.workspace?.issuesDecoupled || getActiveIssuesQuery()) {
        render(true);
        syncIssuesTabIfNeeded(currentState, { force: true });
      } else {
        render(true);
      }
    }

    const toggleIssuesFiltersBtn = document.getElementById('btn-toggle-issues-filters');
    if (toggleIssuesFiltersBtn) {
      toggleIssuesFiltersBtn.onclick = (e) => {
        e.stopPropagation();
        const nextExpanded = !issuesFiltersExpanded;
        setIssuesFiltersExpanded(nextExpanded, { focusInput: nextExpanded });
      };
    }

    const toggleIssuesSortBtn = document.getElementById('btn-toggle-issues-sort');
    if (toggleIssuesSortBtn) {
      toggleIssuesSortBtn.onclick = (e) => {
        e.stopPropagation();
        setIssuesSortDrawerExpanded(!issuesSortDrawerExpanded);
      };
    }

    document.querySelectorAll('[data-issues-group-by]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const nextGroupBy = (btn.getAttribute('data-issues-group-by') || '').trim().toLowerCase();
        if (!nextGroupBy || nextGroupBy === issuesGroupOrder.groupBy) return;
        commitIssuesGroupOrderAndSync(nextGroupBy, issuesGroupOrder.orderBy);
      };
    });

    document.querySelectorAll('[data-issues-order-by]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const nextOrderBy = (btn.getAttribute('data-issues-order-by') || '').trim().toLowerCase();
        if (!nextOrderBy || nextOrderBy === issuesGroupOrder.orderBy) return;
        commitIssuesGroupOrderAndSync(issuesGroupOrder.groupBy, nextOrderBy);
      };
    });

    const resetIssuesSortBtn = document.getElementById('btn-reset-issues-sort');
    if (resetIssuesSortBtn) {
      resetIssuesSortBtn.onclick = (e) => {
        e.stopPropagation();
        commitIssuesGroupOrderAndSync(DEFAULT_ISSUES_GROUP_BY || 'wave', DEFAULT_ISSUES_ORDER_BY || 'number');
      };
    }

    const clearActiveFilterChipBtn = document.getElementById('btn-clear-active-issue-filter');
    if (clearActiveFilterChipBtn) {
      clearActiveFilterChipBtn.onclick = (e) => {
        e.stopPropagation();
        issuesSearchDraft = '';
        commitIssuesSearchAndSync('all', '');
      };
    }

    function commitIssuesSearchAndSync(nextViewId, nextQuery) {
      if (issuesSearchDebounceTimer) {
        clearTimeout(issuesSearchDebounceTimer);
        issuesSearchDebounceTimer = null;
      }
      const cleanQ = typeof nextQuery === 'string' ? nextQuery.trim() : '';
      const wsId = currentState?.workspace?.workspaceId || null;
      issuesViewState = typeof persistIssuesViewState === 'function'
        ? persistIssuesViewState(storageRef, { viewId: nextViewId || 'all', query: cleanQ }, wsId)
        : { viewId: nextViewId || 'all', query: cleanQ };
      syncUiPrefsToBackend({
        global: { issuesViewState },
        ...(wsId ? { workspaceId: wsId, workspace: { issuesViewState } } : {})
      });
      issuesTabState.openPage = 1;
      issuesTabState.closedPage = 1;
      isSearchingIssues = Boolean(cleanQ);
      render(true);
      syncIssuesTabIfNeeded(currentState, { force: true });
    }

    document.querySelectorAll('[data-issue-view]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const viewId = (btn.getAttribute('data-issue-view') || 'all').trim();
        const viewQuery = btn.getAttribute('data-issue-view-query') || '';
        issuesSearchDraft = viewQuery;
        commitIssuesSearchAndSync(viewId, viewQuery);
      };
    });

    document.querySelectorAll('[data-delete-issue-view]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const deleteId = (btn.getAttribute('data-delete-issue-view') || '').trim().toLowerCase();
        if (!deleteId || !currentState?.workspace) return;
        const existingViews = Array.isArray(currentState.workspace.issueViews) ? currentState.workspace.issueViews : [];
        const remaining = existingViews.filter((v) => String(v?.id || '').toLowerCase() !== deleteId);
        try {
          const nextState = await apiCall('/api/workspace-config', 'POST', { issueViews: remaining.length > 0 ? remaining : null });
          applyNextState(nextState);
          if (String(issuesViewState.viewId || '').toLowerCase() === deleteId) {
            issuesSearchDraft = '';
            commitIssuesSearchAndSync('all', '');
          } else {
            render(true);
          }
        } catch (err) {
          console.error('Failed to delete saved issue view:', err);
          if (window.SolonyPrimitives && typeof window.SolonyPrimitives.showErrorToast === 'function') {
            window.SolonyPrimitives.showErrorToast(document, {
              message: `Failed to delete saved view: ${err?.message || 'Unknown error'}`
            });
          }
        }
      };
    });

    const issuesSearchInput = document.getElementById('inp-issues-search');
    if (issuesSearchInput) {
      issuesSearchInput.oninput = () => {
        issuesSearchDraft = issuesSearchInput.value;
        const allViews = typeof resolveWorkspaceIssueViews === 'function'
          ? resolveWorkspaceIssueViews(currentState?.workspace?.issueViews || [])
          : [];
        const matchedViewId = typeof resolveActiveIssueViewId === 'function'
          ? resolveActiveIssueViewId(allViews, null, issuesSearchDraft)
          : null;
        if (issuesSearchDebounceTimer) {
          clearTimeout(issuesSearchDebounceTimer);
        }
        render(true);
        issuesSearchDebounceTimer = setTimeout(() => {
          issuesSearchDebounceTimer = null;
          commitIssuesSearchAndSync(matchedViewId || 'all', issuesSearchDraft);
        }, 280);
      };
      issuesSearchInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const allViews = typeof resolveWorkspaceIssueViews === 'function'
            ? resolveWorkspaceIssueViews(currentState?.workspace?.issueViews || [])
            : [];
          const matchedViewId = typeof resolveActiveIssueViewId === 'function'
            ? resolveActiveIssueViewId(allViews, null, issuesSearchDraft)
            : null;
          commitIssuesSearchAndSync(matchedViewId || 'all', issuesSearchDraft);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (typeof issuesSearchInput.blur === 'function') {
            issuesSearchInput.blur();
          }
          issuesFiltersExpanded = false;
          render(true);
        }
      };
    }

    const clearIssuesSearchBtn = document.getElementById('btn-clear-issues-search');
    if (clearIssuesSearchBtn) {
      clearIssuesSearchBtn.onclick = () => {
        issuesSearchDraft = '';
        commitIssuesSearchAndSync('all', '');
      };
    }

    const saveIssueViewBtn = document.getElementById('btn-save-issue-view');
    if (saveIssueViewBtn && typeof promptSaveIssueView === 'function') {
      saveIssueViewBtn.onclick = () => {
        if (!currentState?.workspace || !issuesSearchDraft.trim()) return;
        activeModalAction = promptSaveIssueView({
          doc: document,
          workspace: currentState.workspace,
          initialQuery: issuesSearchDraft.trim(),
          apiCall,
          onCompleted: (nextState, savedView) => {
            activeModalAction = null;
            applyNextState(nextState);
            if (savedView && savedView.id) {
              issuesSearchDraft = savedView.query;
              commitIssuesSearchAndSync(savedView.id, savedView.query);
            } else {
              render();
            }
          }
        });
      };
    }

    const refreshIssuesBtn = document.getElementById('btn-refresh-issues');
    if (refreshIssuesBtn) {
      refreshIssuesBtn.onclick = async () => {
        if (isRefreshingIssuesTab) return;
        isRefreshingIssuesTab = true;
        const targetWsPath = (currentState?.mode === 'WORKSPACE' && typeof currentState.canonicalRoot === 'string' && currentState.canonicalRoot.trim())
          ? currentState.canonicalRoot.trim()
          : null;
        lastIssueRefreshAt.delete('__default__');
        if (targetWsPath) lastIssueRefreshAt.delete(targetWsPath);
        render(true);
        try {
          if (currentState?.workspace?.issuesDecoupled) {
            await syncIssuesTabIfNeeded(currentState, { force: true, refreshRemote: true });
          } else {
            const refreshUrl = targetWsPath
              ? `/api/github-issues?refresh=1&workspacePath=${encodeURIComponent(targetWsPath)}`
              : '/api/github-issues?refresh=1';
            const freshIssues = await apiCall(refreshUrl, 'GET');
            if (Array.isArray(freshIssues) && currentState && window.SolonyChipPopovers) {
              window.SolonyChipPopovers.applyFreshIssuesToState(currentState, null, freshIssues);
              lastStateSignature = computeStateSignature(currentState);
            }
          }
          await refresh(false);
        } catch (err) {
          const isLinear = typeof currentState?.workspace?.issueTracker === 'string' &&
            currentState.workspace.issueTracker.trim().toLowerCase() === 'linear';
          const trackerLabel = (typeof currentState?.workspace?.trackerDisplayName === 'string' && currentState.workspace.trackerDisplayName.trim())
            ? currentState.workspace.trackerDisplayName.trim()
            : (isLinear ? 'Linear' : 'GitHub');
          console.error(`Failed to refresh ${trackerLabel} issues:`, err);
          if (window.SolonyPrimitives && typeof window.SolonyPrimitives.showErrorToast === 'function') {
            window.SolonyPrimitives.showErrorToast(document, {
              message: `Failed to sync ${trackerLabel} issues: ${err?.message || 'Unknown error'}`
            });
          }
        } finally {
          isRefreshingIssuesTab = false;
          render(true);
        }
      };
    }

    document.querySelectorAll('[data-tab]').forEach((tabBtn) => {
      tabBtn.onclick = () => {
        const targetTab = tabBtn.getAttribute('data-tab');
        if ((targetTab === 'issues' || targetTab === 'workers') && targetTab !== activeTab) {
          const wsId = currentState?.workspace?.workspaceId || null;
          activeTab = typeof persistActiveTab === 'function'
            ? persistActiveTab(storageRef, targetTab, wsId)
            : targetTab;
          syncUiPrefsToBackend({
            global: { activeTab },
            ...(wsId ? { workspaceId: wsId, workspace: { activeTab } } : {})
          });
          openGitDropdownId = null;
          openOverflowMenuId = null;
          if (activeTab === 'issues') {
            syncIssuesTabIfNeeded(currentState);
          }
          render();
        }
      };
    });

    const enrollWorkspaceBtn = document.getElementById('btn-enroll-workspace');
    if (enrollWorkspaceBtn && typeof promptEnrollWorkspace === 'function') {
      enrollWorkspaceBtn.onclick = () => {
        activeModalAction = promptEnrollWorkspace({
          doc: document,
          apiCall,
          onCompleted: onModalStateCompleted
        });
      };
    }

    const toggleHideIdleBtn = document.getElementById('btn-toggle-hide-idle');
    if (toggleHideIdleBtn) {
      toggleHideIdleBtn.onclick = () => {
        hideIdleWorkspaces = typeof persistHideIdleWorkspaces === 'function'
          ? persistHideIdleWorkspaces(storageRef, !hideIdleWorkspaces)
          : !hideIdleWorkspaces;
        syncUiPrefsToBackend({ global: { hideIdleWorkspaces } });
        render();
      };
    }

    document.querySelectorAll('[data-toggle-ws-collapse]').forEach((hdr) => {
      hdr.onclick = (e) => {
        if (e.target && typeof e.target.closest === 'function' && e.target.closest('button, a, [data-overflow-wrap], [data-program-ws-drag-handle]')) {
          return;
        }
        const wsId = hdr.getAttribute('data-toggle-ws-collapse');
        if (!wsId) return;
        const sectionEl = typeof hdr.closest === 'function' ? hdr.closest('[data-program-ws-section]') : null;
        const isIdle = sectionEl ? sectionEl.getAttribute('data-is-idle') === 'true' : false;
        if (isIdle) {
          if (expandedIdleWorkspaceIds.has(wsId)) expandedIdleWorkspaceIds.delete(wsId);
          else expandedIdleWorkspaceIds.add(wsId);
        } else {
          if (collapsedWorkspaceIds.has(wsId)) collapsedWorkspaceIds.delete(wsId);
          else collapsedWorkspaceIds.add(wsId);
        }
        if (typeof persistWorkspaceCollapseState === 'function') {
          persistWorkspaceCollapseState(storageRef, {
            collapsedWorkspaceIds,
            expandedIdleWorkspaceIds
          });
        }
        syncUiPrefsToBackend({
          global: {
            collapsedWorkspaceIds: Array.from(collapsedWorkspaceIds),
            expandedIdleWorkspaceIds: Array.from(expandedIdleWorkspaceIds)
          }
        });
        render();
      };
    });

    function isElementDisabled(el) {
      return Boolean(
        !el ||
        el.disabled ||
        (typeof el.hasAttribute === 'function' && el.hasAttribute('disabled')) ||
        (el.classList && typeof el.classList.contains === 'function' && el.classList.contains('is-disabled'))
      );
    }

    function isGitLockedForSession(convId) {
      if (!convId || typeof isSessionResolvingMergeConflict !== 'function') return false;
      const sess = findSessionById(convId);
      return Boolean(sess && isSessionResolvingMergeConflict(sess));
    }

    document.querySelectorAll('.overflow-menu-item').forEach((item) => {
      item.addEventListener('click', (e) => {
        if (isElementDisabled(item)) {
          if (e && typeof e.preventDefault === 'function') e.preventDefault();
          if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
          return;
        }
        openOverflowMenuId = null;
        if (typeof dismissOverflowMenus === 'function') {
          dismissOverflowMenus(document);
        }
      }, true);
    });

    document.querySelectorAll('[data-overflow-toggle]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const menuId = btn.getAttribute('data-overflow-toggle');
        if (!menuId) return;
        openGitDropdownId = null;
        openOverflowMenuId = openOverflowMenuId === menuId ? null : menuId;
        render(true);
      };
    });

    document.querySelectorAll('[data-toggle-minimize-card]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const cardId = btn.getAttribute('data-toggle-minimize-card');
        if (!cardId) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        const wasMinimized = minimizedCardIds.has(cardId);
        const nextMinimized = !wasMinimized;
        if (nextMinimized) minimizedCardIds.add(cardId);
        else minimizedCardIds.delete(cardId);
        const sess = findSessionById(cardId);
        if (sess) sess.isMinimized = nextMinimized;
        if (typeof persistMinimizedCardIds === 'function') {
          persistMinimizedCardIds(storageRef, minimizedCardIds);
        }
        syncUiPrefsToBackend({ global: { minimizedCardIds: Array.from(minimizedCardIds) } });
        openOverflowMenuId = null;
        if (typeof dismissOverflowMenus === 'function') {
          dismissOverflowMenus(document);
        }
        render(true);
        applyMasonryLayout({ minSavingsPx: 0 });
        pendingMinimizeIds.add(cardId);
        try {
          const rawNextState = await wsCtx.scopedApiCall('/api/session-update', 'POST', {
            conversationId: cardId,
            isMinimized: nextMinimized
          });
          const resolvedState = await wsCtx.onMutationState(rawNextState);
          pendingMinimizeIds.delete(cardId);
          applyNextState(resolvedState);
          render();
        } catch {
          pendingMinimizeIds.delete(cardId);
          if (wasMinimized) minimizedCardIds.add(cardId);
          else minimizedCardIds.delete(cardId);
          const currentSess = findSessionById(cardId);
          if (currentSess) currentSess.isMinimized = wasMinimized;
          if (typeof persistMinimizedCardIds === 'function') {
            persistMinimizedCardIds(storageRef, minimizedCardIds);
          }
          render(true);
          applyMasonryLayout({ minSavingsPx: 0 });
        }
      };
    });

    document.querySelectorAll('[data-program-remove-ws]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        openOverflowMenuId = null;
        if (typeof dismissOverflowMenus === 'function') {
          dismissOverflowMenus(document);
        }
        const workspaceId = btn.getAttribute('data-program-remove-ws');
        if (!workspaceId) return;
        const nextState = await apiCall('/api/program-remove-workspace', 'POST', { workspaceId });
        applyNextState(nextState);
        render();
      };
    });

    const launchWorkerBtn = document.getElementById('btn-launch-worker');
    if (launchWorkerBtn) {
      launchWorkerBtn.onclick = () => {
        let launchedIssueNums = [];
        const launchOpts = resolveLaunchWorkspaceOptions(launchWorkerBtn);
        refreshModelCatalogIfNeeded({ forceRefresh: false });
        activeModalAction = promptLaunchWorkerSession({
          doc: document,
          issues: launchOpts.issues,
          issueTracker: launchOpts.issueTracker,
          trackerDisplayName: launchOpts.trackerDisplayName,
          trackerKeyPlaceholder: launchOpts.trackerKeyPlaceholder,
          defaultBranchStrategy: launchOpts.defaultBranchStrategy,
          currentBranch: launchOpts.currentBranch,
          loadIssues: launchOpts.loadIssues,
          availableModels,
          activeModelId,
          preselectedTitle: '',
          escapeHtml,
          apiCall: launchOpts.apiCall,
          onLaunchStart: (selectedIssues) => {
            launchedIssueNums = parseSelectedIssueKeys(selectedIssues);
            if (launchedIssueNums.length > 0) {
              for (const key of launchedIssueNums) {
                pendingIssueNumbers.set(key, countProjectsForIssue(currentState, key));
              }
              render();
            }
          },
          onCompleted: () => {
            activeModalAction = null;
            setTimeout(() => refresh(true), 1200);
            if (launchedIssueNums.length > 0) {
              const cleanupNums = [...launchedIssueNums];
              setTimeout(() => {
                let removed = false;
                for (const key of cleanupNums) {
                  if (pendingIssueNumbers.has(key)) {
                    pendingIssueNumbers.delete(key);
                    removed = true;
                  }
                }
                if (removed) render();
              }, 15000);
            }
          },
          onError: (err, selectedIssues) => {
            const parsedKeys = parseSelectedIssueKeys(selectedIssues);
            const targetNums = parsedKeys.length > 0 ? parsedKeys : launchedIssueNums;
            let removed = false;
            for (const key of targetNums) {
              if (pendingIssueNumbers.has(key)) {
                pendingIssueNumbers.delete(key);
                removed = true;
              }
            }
            if (removed) render();
            console.error('Worker launch failed:', err);
          }
        });
      };
    }

    const toggleScratch = document.getElementById('btn-toggle-scratch');
    if (toggleScratch) {
      toggleScratch.onclick = () => {
        scratchExpanded = persistScratchExpanded(storageRef, !scratchExpanded);
        syncUiPrefsToBackend({ global: { scratchExpanded } });
        render();
      };
    }

    document.querySelectorAll('[data-git-chip-wrap]').forEach((wrap) => {
      wrap.onmouseenter = () => {
        const convId = wrap.getAttribute('data-git-chip-wrap');
        if (!convId || pendingGitIds.has(convId)) return;
        if (gitHoverCloseTimer) {
          clearTimeout(gitHoverCloseTimer);
          gitHoverCloseTimer = null;
        }
        if (openGitDropdownId === convId) return;
        if (gitHoverOpenTimer) clearTimeout(gitHoverOpenTimer);
        gitHoverOpenTimer = setTimeout(() => {
          gitHoverOpenTimer = null;
          if (pendingGitIds.has(convId)) return;
          if (window.SolonyPrimitives && typeof window.SolonyPrimitives.hideTooltip === 'function') {
            window.SolonyPrimitives.hideTooltip(document);
          }
          openOverflowMenuId = null;
          openGitDropdownId = convId;
          maybeRefreshMissingIssues(convId, wrap);
          render(true);
          if (typeof adjustGitDropdownPlacement === 'function') {
            adjustGitDropdownPlacement(document);
          }
        }, 250);
      };
      wrap.onmouseleave = () => {
        const convId = wrap.getAttribute('data-git-chip-wrap');
        if (gitHoverOpenTimer) {
          clearTimeout(gitHoverOpenTimer);
          gitHoverOpenTimer = null;
        }
        if (!convId || openGitDropdownId !== convId) return;
        if (gitHoverCloseTimer) clearTimeout(gitHoverCloseTimer);
        gitHoverCloseTimer = setTimeout(() => {
          gitHoverCloseTimer = null;
          if (document.activeElement && typeof document.activeElement.closest === 'function' && document.activeElement.closest(`[data-git-dropdown="${convId}"]`)) {
            return;
          }
          if (openGitDropdownId === convId) {
            openGitDropdownId = null;
            render(true);
          }
        }, 180);
      };
    });

    function focusIssuesInTab(rawAttr) {
      if (!currentState || currentState.mode === 'PROGRAM') return false;
      const targetNums = typeof parseFocusIssueNumbers === 'function'
        ? parseFocusIssueNumbers(rawAttr || '')
        : [];
      if (targetNums.length === 0) return false;

      if (gitHoverOpenTimer) {
        clearTimeout(gitHoverOpenTimer);
        gitHoverOpenTimer = null;
      }
      if (gitHoverCloseTimer) {
        clearTimeout(gitHoverCloseTimer);
        gitHoverCloseTimer = null;
      }
      openGitDropdownId = null;
      openOverflowMenuId = null;
      openIssuePickerKey = null;

      const issuesList = getEffectiveWorkspaceIssues(currentState.workspace);
      if (typeof resolveIssueFocusPlan === 'function') {
        const plan = resolveIssueFocusPlan(targetNums, issuesList, issuesSectionState);
        if (plan.sectionStateChanged) {
          const wsId = currentState?.workspace?.workspaceId || null;
          issuesSectionState = { openExpanded: plan.openExpanded, completedExpanded: plan.completedExpanded };
          if (typeof persistIssuesSectionState === 'function') {
            issuesSectionState = persistIssuesSectionState(storageRef, issuesSectionState, wsId);
          }
          syncUiPrefsToBackend({
            global: { issuesSectionState },
            ...(wsId ? { workspaceId: wsId, workspace: { issuesSectionState } } : {})
          });
        }
        for (const parentNum of plan.parentIssueNumbersToExpand) {
          expandedIssues.add(parentNum);
        }
      }

      if (highlightIssueTimer) {
        clearTimeout(highlightIssueTimer);
        highlightIssueTimer = null;
      }
      highlightedIssueNumbers = new Set(targetNums);
      activeTab = 'issues';
      syncIssuesTabIfNeeded(currentState);
      render();

      const matchedRows = [];
      for (const num of targetNums) {
        document.querySelectorAll(`[data-issue-row-number="${num}"]`).forEach((el) => {
          el.classList.remove('is-highlighted');
          matchedRows.push(el);
        });
      }
      if (matchedRows.length > 0) {
        if (typeof matchedRows[0].scrollIntoView === 'function') {
          matchedRows[0].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        void matchedRows[0].offsetWidth;
        for (const el of matchedRows) {
          el.classList.add('is-highlighted');
        }
        highlightIssueTimer = setTimeout(() => {
          highlightIssueTimer = null;
          highlightedIssueNumbers = new Set();
          document.querySelectorAll('.issue-row.is-highlighted, .issue-subrow.is-highlighted').forEach((el) => {
            el.classList.remove('is-highlighted');
          });
        }, 2100);
      } else {
        highlightedIssueNumbers = new Set();
      }
      return true;
    }

    document.querySelectorAll('[data-git-chip-toggle]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        if (btn.hasAttribute('data-focus-issues')) {
          if (focusIssuesInTab(btn.getAttribute('data-focus-issues'))) return;
        }
        if (gitHoverOpenTimer) {
          clearTimeout(gitHoverOpenTimer);
          gitHoverOpenTimer = null;
        }
        if (gitHoverCloseTimer) {
          clearTimeout(gitHoverCloseTimer);
          gitHoverCloseTimer = null;
        }
        const convId = btn.getAttribute('data-git-chip-toggle');
        if (!convId || pendingGitIds.has(convId)) return;
        openOverflowMenuId = null;
        openGitDropdownId = openGitDropdownId === convId ? null : convId;
        if (openGitDropdownId) {
          maybeRefreshMissingIssues(openGitDropdownId, btn);
        }
        render(true);
        if (openGitDropdownId && typeof adjustGitDropdownPlacement === 'function') {
          adjustGitDropdownPlacement(document);
        }
      };
    });

    // #129: Clicking an issue entry in the read-only issue chip hover popover jumps to that issue in the Issues tab.
    document.querySelectorAll('.chip-issue-row[data-focus-issues]').forEach((row) => {
      row.onclick = (e) => {
        if (e.target && typeof e.target.closest === 'function' && e.target.closest('a.chip-issue-link')) {
          return;
        }
        e.stopPropagation();
        focusIssuesInTab(row.getAttribute('data-focus-issues'));
      };
    });

    document.querySelectorAll('[data-copy-branch]').forEach((codeEl) => {
      codeEl.onclick = async (e) => {
        e.stopPropagation();
        const branchName = codeEl.getAttribute('data-copy-branch');
        if (!branchName) return;
        try {
          if (navigator && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(branchName);
          }
          codeEl.classList.add('is-copied');
          codeEl.setAttribute('title', `Copied: ${branchName}`);
          setTimeout(() => {
            codeEl.classList.remove('is-copied');
            codeEl.setAttribute('title', `Click to copy branch: ${branchName}`);
          }, 1200);
        } catch {
          // Ignore clipboard permission errors in sandboxed frames
        }
      };
    });

    function parseApiGitError(err, fallback) {
      let raw = String(err?.message || fallback || 'Operation failed').trim();
      let errorCode = '';
      let overlappingFiles = [];
      let baseBranch = 'main';
      let currentBranch = '';
      if (raw.startsWith('{') && raw.endsWith('}')) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
            raw = parsed.error.trim();
          }
          if (parsed && typeof parsed.errorCode === 'string' && parsed.errorCode.trim()) {
            errorCode = parsed.errorCode.trim();
          }
          if (parsed && Array.isArray(parsed.overlappingFiles)) {
            overlappingFiles = parsed.overlappingFiles.filter((f) => typeof f === 'string' && f.trim());
          }
          if (parsed && typeof parsed.baseBranch === 'string' && parsed.baseBranch.trim()) {
            baseBranch = parsed.baseBranch.trim();
          }
          if (parsed && typeof parsed.currentBranch === 'string' && parsed.currentBranch.trim()) {
            currentBranch = parsed.currentBranch.trim();
          }
        } catch {
          // Keep raw message if not JSON
        }
      }
      const message = raw.replace(/^CRITICAL:\s*/i, '');
      return errorCode
        ? { message, errorCode, overlappingFiles, baseBranch, currentBranch }
        : { message };
    }

    document.querySelectorAll('[data-commit-msg-input]').forEach((inp) => {
      const convId = inp.getAttribute('data-commit-msg-input');
      if (convId && commitMessageDrafts.has(convId)) {
        inp.value = commitMessageDrafts.get(convId);
      }
      inp.onclick = (e) => e.stopPropagation();
      inp.oninput = () => {
        if (convId) commitMessageDrafts.set(convId, inp.value);
      };
      inp.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const dropdown = typeof inp.closest === 'function' ? inp.closest('[data-git-dropdown]') : null;
          const commitBtn = dropdown && typeof dropdown.querySelector === 'function'
            ? dropdown.querySelector('[data-commit-changes]')
            : null;
          if (commitBtn && typeof commitBtn.click === 'function') {
            commitBtn.click();
          }
        }
      };
    });

    document.querySelectorAll('[data-commit-changes]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        if (isElementDisabled(btn)) return;
        const convId = btn.getAttribute('data-commit-changes');
        if (!convId || pendingGitIds.has(convId) || isGitLockedForSession(convId)) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        const dropdown = typeof btn.closest === 'function' ? btn.closest('[data-git-dropdown]') : null;
        const msgInput = dropdown && typeof dropdown.querySelector === 'function'
          ? dropdown.querySelector('[data-commit-msg-input]')
          : null;
        const commitMessage = (msgInput && typeof msgInput.value === 'string' && msgInput.value.trim())
          ? msgInput.value.trim()
          : (commitMessageDrafts.get(convId) || '').trim();
        gitActionErrors.delete(convId);
        setPendingGitAction(convId, 'Committing changes...');
        render(true);
        try {
          const nextState = await wsCtx.scopedApiCall('/api/git-commit', 'POST', {
            conversationId: convId,
            ...(commitMessage ? { commitMessage } : {})
          });
          commitMessageDrafts.delete(convId);
          applyNextState(nextState);
          openGitDropdownId = convId;
        } catch (err) {
          console.error('Commit changes failed:', err);
          gitActionErrors.set(convId, parseApiGitError(err, 'Commit failed'));
          openGitDropdownId = convId;
        } finally {
          clearPendingGitAction(convId);
          render(true);
        }
      };
    });

    document.querySelectorAll('[data-push-branch]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        if (isElementDisabled(btn)) return;
        const convId = btn.getAttribute('data-push-branch');
        if (!convId || pendingGitIds.has(convId) || isGitLockedForSession(convId)) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        const sess = findSessionById(convId);
        const pushBranchName = sess && sess.git && sess.git.branch && sess.git.branch !== 'HEAD' ? sess.git.branch : 'main';
        gitActionErrors.delete(convId);
        setPendingGitAction(convId, `Pushing ${pushBranchName} to origin...`);
        render(true);
        try {
          const nextState = await wsCtx.scopedApiCall('/api/git-push', 'POST', { conversationId: convId });
          applyNextState(nextState);
          openGitDropdownId = convId;
        } catch (err) {
          console.error('Push branch failed:', err);
          gitActionErrors.set(convId, parseApiGitError(err, 'Push failed'));
          openGitDropdownId = convId;
        } finally {
          clearPendingGitAction(convId);
          render(true);
        }
      };
    });

    document.querySelectorAll('[data-merge-branch]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        if (isElementDisabled(btn)) return;
        const convId = btn.getAttribute('data-merge-branch');
        if (!convId || pendingGitIds.has(convId) || isGitLockedForSession(convId)) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        openGitDropdownId = null;
        gitActionErrors.delete(convId);
        setPendingGitAction(convId, 'Merging into main...');
        render(true);
        try {
          const nextState = await wsCtx.scopedApiCall('/api/git-merge', 'POST', { conversationId: convId });
          applyNextState(nextState);
          if (nextState && nextState.autoTriggeredConflictResolution === true && window.sidecar && typeof window.sidecar.openConversation === 'function') {
            window.sidecar.openConversation(convId);
          }
        } catch (err) {
          console.error('Branch merge failed:', err);
          gitActionErrors.set(convId, parseApiGitError(err, 'Merge failed'));
          openGitDropdownId = convId;
        } finally {
          clearPendingGitAction(convId);
          render(true);
        }
      };
    });

    document.querySelectorAll('[data-merge-stash-root]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        if (isElementDisabled(btn)) return;
        const convId = btn.getAttribute('data-merge-stash-root');
        if (!convId || pendingGitIds.has(convId) || isGitLockedForSession(convId)) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        openGitDropdownId = null;
        gitActionErrors.delete(convId);
        setPendingGitAction(convId, 'Stashing main & merging...');
        render(true);
        try {
          const nextState = await wsCtx.scopedApiCall('/api/git-merge', 'POST', { conversationId: convId, stashDirtyRoot: true });
          applyNextState(nextState);
        } catch (err) {
          console.error('Stash & merge failed:', err);
          gitActionErrors.set(convId, parseApiGitError(err, 'Stash & merge failed'));
          openGitDropdownId = convId;
        } finally {
          clearPendingGitAction(convId);
          render(true);
        }
      };
    });

    document.querySelectorAll('[data-merge-checkout-base]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        if (isElementDisabled(btn)) return;
        const convId = btn.getAttribute('data-merge-checkout-base');
        if (!convId || pendingGitIds.has(convId) || isGitLockedForSession(convId)) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        openGitDropdownId = null;
        gitActionErrors.delete(convId);
        setPendingGitAction(convId, 'Switching base branch & merging...');
        render(true);
        try {
          const nextState = await wsCtx.scopedApiCall('/api/git-merge', 'POST', { conversationId: convId, checkoutBaseBranch: true });
          applyNextState(nextState);
        } catch (err) {
          console.error('Switch base & merge failed:', err);
          gitActionErrors.set(convId, parseApiGitError(err, 'Switch base & merge failed'));
          openGitDropdownId = convId;
        } finally {
          clearPendingGitAction(convId);
          render(true);
        }
      };
    });

    document.querySelectorAll('[data-cleanup-worktree]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        if (isElementDisabled(btn)) return;
        const convId = btn.getAttribute('data-cleanup-worktree');
        if (!convId || pendingGitIds.has(convId) || isGitLockedForSession(convId)) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        openGitDropdownId = null;
        gitActionErrors.delete(convId);
        setPendingGitAction(convId, 'Pruning worktree & branch...');
        render(true);
        try {
          const nextState = await wsCtx.scopedApiCall('/api/git-cleanup', 'POST', { conversationId: convId });
          applyNextState(nextState);
        } catch (err) {
          console.error('Worktree cleanup failed:', err);
          gitActionErrors.set(convId, parseApiGitError(err, 'Worktree cleanup failed'));
          openGitDropdownId = convId;
        } finally {
          clearPendingGitAction(convId);
          render(true);
        }
      };
    });

    document.querySelectorAll('[data-resolve-conflict]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        if (isElementDisabled(btn)) return;
        const convId = btn.getAttribute('data-resolve-conflict');
        if (!convId || pendingGitIds.has(convId) || isGitLockedForSession(convId)) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        const mode = btn.getAttribute('data-resolve-mode') === 'commit_dirty' ? 'commit_dirty' : 'resolve_conflict';
        const storedErr = gitActionErrors.get(convId);
        let errorMessage = typeof storedErr === 'string'
          ? storedErr
          : (storedErr && typeof storedErr.message === 'string' ? storedErr.message : '');
        if (!errorMessage) {
          const sess = findSessionById(convId);
          const preConflictFiles = Array.isArray(sess?.git?.conflictFiles) ? sess.git.conflictFiles : [];
          if (mode === 'commit_dirty') {
            errorMessage = 'Uncommitted changes in worker worktree.';
          } else if (preConflictFiles.length > 0) {
            errorMessage = `Merge conflict detected in: ${preConflictFiles.join(', ')}`;
          } else {
            errorMessage = 'Merge conflict with main';
          }
        }
        openGitDropdownId = null;
        gitActionErrors.delete(convId);
        setPendingGitAction(convId, mode === 'commit_dirty' ? 'Asking worker to commit changes...' : 'Asking worker to resolve conflict...');
        render(true);
        try {
          const nextState = await wsCtx.scopedApiCall('/api/resolve-merge-conflict', 'POST', { conversationId: convId, errorMessage, mode });
          applyNextState(nextState);
          if (window.sidecar && typeof window.sidecar.openConversation === 'function') {
            window.sidecar.openConversation(convId);
          }
        } catch (err) {
          console.error('Resolve merge conflict dispatch failed:', err);
          gitActionErrors.set(convId, parseApiGitError(err, 'Failed to message worker'));
          openGitDropdownId = convId;
        } finally {
          clearPendingGitAction(convId);
          render(true);
        }
      };
    });

    document.querySelectorAll('[data-edit-session]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        openOverflowMenuId = null;
        if (typeof dismissOverflowMenus === 'function') {
          dismissOverflowMenus(document);
        }
        const sess = findSessionById(btn.getAttribute('data-edit-session'));
        if (!sess) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        activeModalAction = promptEditSession({
          doc: document,
          sess,
          issues: wsCtx.issues,
          loadIssues: wsCtx.loadIssues,
          escapeHtml,
          apiCall: wsCtx.scopedApiCall,
          onCompleted: onModalStateCompleted,
          onError: (err) => console.error('Edit worker details failed:', err)
        });
      };
    });

    document.querySelectorAll('[data-open-chat]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const convId = btn.getAttribute('data-open-chat');
        if (window.sidecar && window.sidecar.ui && typeof window.sidecar.ui.toggleConversation === 'function') {
          window.sidecar.ui.toggleConversation(convId);
        }
      };
    });

    document.querySelectorAll('[data-focus-worker]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const convId = btn.getAttribute('data-focus-worker');
        if (!convId) return;
        activeTab = 'workers';
        openGitDropdownId = null;
        openOverflowMenuId = null;
        render();
        const escapedId = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
          ? CSS.escape(convId)
          : convId.replace(/["\\]/g, '\\$&');
        const targetCard = document.querySelector(`.session-card[data-session-id="${escapedId}"]`);
        if (targetCard) {
          if (typeof targetCard.scrollIntoView === 'function') {
            targetCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
          document.querySelectorAll('.session-card.is-highlighted').forEach((el) => {
            el.classList.remove('is-highlighted');
          });
          void targetCard.offsetWidth;
          targetCard.classList.add('is-highlighted');
          if (highlightWorkerTimer) {
            clearTimeout(highlightWorkerTimer);
            highlightWorkerTimer = null;
          }
          highlightWorkerTimer = setTimeout(() => {
            highlightWorkerTimer = null;
            targetCard.classList.remove('is-highlighted');
          }, 2100);
        }
      };
    });

    document.querySelectorAll('[data-silence-session]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        openOverflowMenuId = null;
        if (typeof dismissOverflowMenus === 'function') {
          dismissOverflowMenus(document);
        }
        const convId = btn.getAttribute('data-silence-session');
        const duration = btn.getAttribute('data-silence-duration') || 'off';
        if (!convId) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        const targetSess = findSessionById(convId);
        if (targetSess) {
          const nowMs = Date.now();
          if (duration === 'off') {
            targetSess.silencedUntil = null;
            targetSess.silencedAt = null;
            targetSess.isSilenced = false;
          } else if (duration === 'indefinite') {
            targetSess.silencedUntil = 'indefinite';
            targetSess.silencedAt = new Date(nowMs).toISOString();
            targetSess.isSilenced = true;
          } else if (duration === '1d' || duration === '1w') {
            const offsetMs = duration === '1d' ? 86400000 : 7 * 86400000;
            targetSess.silencedUntil = new Date(nowMs + offsetMs).toISOString();
            targetSess.silencedAt = new Date(nowMs).toISOString();
            targetSess.isSilenced = true;
          }
          render(true);
        }
        try {
          const nextState = await wsCtx.scopedApiCall('/api/silence-session', 'POST', { conversationId: convId, duration });
          applyNextState(nextState);
          render(true);
        } catch (err) {
          console.error('Silence session alert failed:', err);
          await refresh(true);
        }
      };
    });

    const openArchiveWrapUpModal = (sess, triggerEl) => {
      if (!sess || !sess.conversationId) return;
      const convId = sess.conversationId;
      const wsCtx = resolveCardWorkspaceContext(triggerEl);
      const issueTracker = wsCtx?.workspace?.issueTracker || currentState?.workspace?.issueTracker || null;
      activeModalAction = promptArchiveSession({
        doc: document,
        sess,
        issueTracker,
        apiCall: wsCtx.scopedApiCall,
        onArchiveStart: (archivingConvId, initialProgress) => {
          activeModalAction = null;
          archiveActionErrors.delete(archivingConvId);
          pendingArchiveIds.add(archivingConvId);
          if (initialProgress) {
            archiveProgressMap.set(archivingConvId, initialProgress);
          }
          render(true);
        },
        onArchiveError: async (err, archivingConvId, errorInfo) => {
          pendingArchiveIds.delete(archivingConvId);
          archiveProgressMap.delete(archivingConvId);
          const errMessage = (errorInfo && typeof errorInfo.message === 'string' && errorInfo.message.trim())
            ? errorInfo.message.trim()
            : `⚠️ Wrap-up failed: ${String(err?.message || 'Archive wrap-up failed').replace(/^CRITICAL:\s*/i, '').trim()}`;
          archiveActionErrors.set(archivingConvId, errMessage);
          console.error('Archive session failed:', err);
          render(true);
          await refresh(true);
        },
        onCompleted: (nextState) => {
          pendingArchiveIds.delete(convId);
          archiveProgressMap.delete(convId);
          archiveActionErrors.delete(convId);
          onModalStateCompleted(nextState);
        }
      });
    };

    document.querySelectorAll('[data-archive-session]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        if (isElementDisabled(btn)) return;
        const isTerminate = typeof btn.hasAttribute === 'function' && btn.hasAttribute('data-terminate-session');
        const convId = btn.getAttribute('data-archive-session');
        const sess = findSessionById(convId);
        if (!sess) return;
        if (!isTerminate && (sess.isWorking || (typeof isSessionResolvingMergeConflict === 'function' && isSessionResolvingMergeConflict(sess)))) {
          return;
        }
        openOverflowMenuId = null;
        if (typeof dismissOverflowMenus === 'function') {
          dismissOverflowMenus(document);
        }
        openArchiveWrapUpModal(sess, btn);
      };
    });

    document.querySelectorAll('[data-retry-archive]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        if (isElementDisabled(btn)) return;
        const convId = btn.getAttribute('data-retry-archive');
        if (!convId || isGitLockedForSession(convId)) return;
        const sess = findSessionById(convId);
        if (!sess) return;
        openArchiveWrapUpModal(sess, btn);
      };
    });

    document.querySelectorAll('[data-dismiss-archive-error]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const convId = btn.getAttribute('data-dismiss-archive-error');
        if (!convId) return;
        const wsCtx = resolveCardWorkspaceContext(btn);
        archiveActionErrors.delete(convId);
        const targetSess = findSessionById(convId);
        if (targetSess) {
          targetSess.archiveWrapUp = null;
        }
        render(true);
        try {
          const nextState = await wsCtx.scopedApiCall('/api/dismiss-archive-wrapup', 'POST', { conversationId: convId });
          applyNextState(nextState);
          render(true);
        } catch (err) {
          console.error('Dismiss archive wrap-up error failed:', err);
          await refresh(true);
        }
      };
    });

    document.querySelectorAll('[data-toggle-issues-section]').forEach((btn) => {
      btn.onclick = () => {
        const sectionKey = btn.getAttribute('data-toggle-issues-section');
        if (sectionKey === 'open') {
          issuesSectionState = { ...issuesSectionState, openExpanded: !issuesSectionState.openExpanded };
        } else if (sectionKey === 'completed') {
          issuesSectionState = { ...issuesSectionState, completedExpanded: !issuesSectionState.completedExpanded };
        } else {
          return;
        }
        const wsId = currentState?.workspace?.workspaceId || null;
        if (typeof persistIssuesSectionState === 'function') {
          issuesSectionState = persistIssuesSectionState(storageRef, issuesSectionState, wsId);
        }
        syncUiPrefsToBackend({
          global: { issuesSectionState },
          ...(wsId ? { workspaceId: wsId, workspace: { issuesSectionState } } : {})
        });
        render();
      };
    });

    document.querySelectorAll('[data-expand-issue]').forEach((el) => {
      el.onclick = (e) => {
        if (e && e.target && typeof e.target.closest === 'function' && e.target.closest('button:not([data-expand-issue]), a')) return;
        if (e && typeof e.stopPropagation === 'function') {
          e.stopPropagation();
        }
        const parsed = parseIssueAttrId(el.getAttribute('data-expand-issue') || '');
        if (!parsed) return;
        const expandKey = parsed.attrId;
        if (expandedIssues.has(expandKey) || (parsed.provider === 'github' && expandedIssues.has(parsed.issueNumber))) {
          expandedIssues.delete(expandKey);
          if (parsed.provider === 'github') expandedIssues.delete(parsed.issueNumber);
        } else {
          expandedIssues.add(expandKey);
        }
        render();
      };
    });

    document.querySelectorAll('[data-toggle-issue-bundle]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const slug = (btn.getAttribute('data-toggle-issue-bundle') || '').trim().toLowerCase();
        if (!slug) return;
        const willCollapse = !collapsedIssueBundles.has(slug);
        if (willCollapse) collapsedIssueBundles.add(slug);
        else collapsedIssueBundles.delete(slug);
        const wsId = currentState?.workspace?.workspaceId || null;
        if (typeof persistCollapsedIssueBundles === 'function') {
          collapsedIssueBundles = persistCollapsedIssueBundles(
            storageRef,
            collapsedIssueBundles,
            wsId
          );
        }
        const bundlesArr = Array.from(collapsedIssueBundles);
        syncUiPrefsToBackend({
          global: { collapsedIssueBundles: bundlesArr },
          ...(wsId ? { workspaceId: wsId, workspace: { collapsedIssueBundles: bundlesArr } } : {})
        });
        const groupEl = btn.closest('[data-issue-bundle-group]');
        if (groupEl) {
          groupEl.classList.toggle('is-collapsed', willCollapse);
          const sublistEl = groupEl.querySelector('.issue-bundle-sublist');
          if (sublistEl) {
            sublistEl.classList.toggle('hidden', willCollapse);
            if (willCollapse) {
              sublistEl.setAttribute('hidden', '');
              sublistEl.setAttribute('aria-hidden', 'true');
            } else {
              sublistEl.removeAttribute('hidden');
              sublistEl.removeAttribute('aria-hidden');
            }
          }
        }
        btn.setAttribute('aria-expanded', willCollapse ? 'false' : 'true');
        btn.setAttribute('title', willCollapse ? 'Expand bundle' : 'Collapse bundle');
        btn.setAttribute('aria-label', willCollapse ? `Expand bundle ${slug}` : `Collapse bundle ${slug}`);
      };
    });

    document.querySelectorAll('[data-new-sess-bundle]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const bundleSlug = (btn.getAttribute('data-new-sess-bundle') || '').trim().toLowerCase();
        const rawIdsCsv = btn.getAttribute('data-bundle-issues') || '';
        const bundleKeys = parseSelectedIssueKeys(rawIdsCsv.split(',').map((s) => s.trim()).filter(Boolean));
        if (!bundleSlug || bundleKeys.length === 0) return;
        const bundleTitle = btn.getAttribute('data-bundle-title') || `Bundle ${bundleSlug}`;
        let launchedIssueKeys = [...bundleKeys];
        const launchOpts = resolveLaunchWorkspaceOptions(btn);
        refreshModelCatalogIfNeeded({ forceRefresh: false });
        activeModalAction = promptLaunchWorkerSession({
          doc: document,
          issues: launchOpts.issues,
          issueTracker: launchOpts.issueTracker,
          trackerDisplayName: launchOpts.trackerDisplayName,
          trackerKeyPlaceholder: launchOpts.trackerKeyPlaceholder,
          defaultBranchStrategy: launchOpts.defaultBranchStrategy,
          currentBranch: launchOpts.currentBranch,
          loadIssues: launchOpts.loadIssues,
          availableModels,
          activeModelId,
          preselectedIssues: bundleKeys,
          preselectedBundle: bundleSlug,
          preselectedTitle: bundleTitle,
          escapeHtml,
          apiCall: launchOpts.apiCall,
          onLaunchStart: (selectedIssues) => {
            const parsedKeys = parseSelectedIssueKeys(selectedIssues);
            launchedIssueKeys = parsedKeys.length > 0 ? parsedKeys : [...bundleKeys];
            for (const key of launchedIssueKeys) {
              pendingIssueNumbers.set(key, countProjectsForIssue(currentState, key));
            }
            render();
          },
          onCompleted: () => {
            activeModalAction = null;
            setTimeout(() => refresh(true), 1200);
            const cleanupKeys = [...launchedIssueKeys];
            setTimeout(() => {
              let removed = false;
              for (const key of cleanupKeys) {
                if (pendingIssueNumbers.has(key)) {
                  pendingIssueNumbers.delete(key);
                  removed = true;
                }
              }
              if (removed) render();
            }, 15000);
          },
          onError: (err, selectedIssues) => {
            const parsedKeys = parseSelectedIssueKeys(selectedIssues);
            const targetKeys = parsedKeys.length > 0 ? parsedKeys : launchedIssueKeys;
            let removed = false;
            for (const key of targetKeys) {
              if (pendingIssueNumbers.has(key)) {
                pendingIssueNumbers.delete(key);
                removed = true;
              }
            }
            if (removed) render();
            console.error('Worker launch from issue bundle failed:', err);
          }
        });
      };
    });

    document.querySelectorAll('[data-issue-status-toggle]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const parsed = parseIssueAttrId(btn.getAttribute('data-issue-status-toggle') || '');
        if (!parsed) return;
        if (pendingIssueStateNums.has(parsed.attrId)) return;
        const key = `status:${parsed.attrId}`;
        openGitDropdownId = null;
        openOverflowMenuId = null;
        openIssuePickerKey = openIssuePickerKey === key ? null : key;
        render(true);
        adjustIssuePickerPlacement();
      };
    });

    document.querySelectorAll('[data-issue-status-set]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const parsed = parseIssueAttrId(btn.getAttribute('data-issue-status-set') || '');
        const nextStateVal = btn.getAttribute('data-issue-next-state');
        const stateReason = btn.getAttribute('data-issue-state-reason');
        if (!parsed || (nextStateVal !== 'OPEN' && nextStateVal !== 'CLOSED')) {
          return;
        }
        if (pendingIssueStateNums.has(parsed.attrId)) return;
        openIssuePickerKey = null;
        pendingIssueStateNums.add(parsed.attrId);
        render(true);
        try {
          const payload = {
            issueNumber: parsed.issueNumber,
            issueKey: parsed.key,
            state: nextStateVal,
            ...(typeof stateReason === 'string' && stateReason.trim() ? { stateReason: stateReason.trim() } : {})
          };
          const nextBoardState = await apiCall('/api/issue-state', 'POST', payload);
          applyNextState(nextBoardState);
        } catch (err) {
          console.error(`Failed to set ${parsed.key} to ${nextStateVal}:`, err);
          if (window.SolonyPrimitives && typeof window.SolonyPrimitives.showErrorToast === 'function') {
            window.SolonyPrimitives.showErrorToast(document, {
              message: `Failed to update status for ${parsed.key}: ${err?.message || 'Unknown error'}`
            });
          }
        } finally {
          pendingIssueStateNums.delete(parsed.attrId);
          render(true);
        }
      };
    });

    function adjustIssuePickerPlacement() {
      const openMenu = document.querySelector('[data-issue-picker-menu]');
      if (!openMenu || typeof openMenu.getBoundingClientRect !== 'function') return;
      if (window.SolonyPrimitives && typeof window.SolonyPrimitives.clampFloatingElementToViewport === 'function') {
        const vw = (typeof window !== 'undefined' && window.innerWidth) || 800;
        const vh = (typeof window !== 'undefined' && window.innerHeight) || 600;
        window.SolonyPrimitives.clampFloatingElementToViewport(openMenu, { width: vw, height: vh });
        return;
      }
      openMenu.classList.remove('opens-up');
      const rect = openMenu.getBoundingClientRect();
      const viewportH = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 0;
      if (viewportH > 0 && rect.bottom > viewportH - 8) {
        openMenu.classList.add('opens-up');
      }
    }

    document.querySelectorAll('[data-issue-picker-menu]').forEach((menu) => {
      menu.onclick = (e) => {
        e.stopPropagation();
      };
      menu.onkeydown = (e) => {
        const items = Array.from(menu.querySelectorAll('[role="menuitemradio"]:not(:disabled)'));
        if (items.length === 0) return;
        const idx = items.indexOf(document.activeElement);
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          const wrap = menu.closest('.issue-inline-picker-wrap');
          const trigger = wrap ? wrap.querySelector('button[aria-haspopup="menu"]') : null;
          openIssuePickerKey = null;
          render(true);
          if (trigger) {
            const attr = trigger.getAttribute('data-issue-model-toggle') || trigger.getAttribute('data-issue-priority-toggle');
            const sel = trigger.hasAttribute('data-issue-model-toggle')
              ? `[data-issue-model-toggle="${attr}"]`
              : `[data-issue-priority-toggle="${attr}"]`;
            const nextTrigger = document.querySelector(sel);
            if (nextTrigger && typeof nextTrigger.focus === 'function') nextTrigger.focus();
          }
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
          e.preventDefault();
          items[(idx + 1 + items.length) % items.length].focus();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
          e.preventDefault();
          items[(idx - 1 + items.length) % items.length].focus();
        } else if (e.key === 'Home') {
          e.preventDefault();
          items[0].focus();
        } else if (e.key === 'End') {
          e.preventDefault();
          items[items.length - 1].focus();
        }
      };
    });

    document.querySelectorAll('[data-issue-priority-toggle]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const parsed = parseIssueAttrId(btn.getAttribute('data-issue-priority-toggle') || '');
        if (!parsed) return;
        if (pendingIssueUpdateNums.has(parsed.attrId)) return;
        const key = `priority:${parsed.attrId}`;
        openGitDropdownId = null;
        openOverflowMenuId = null;
        openIssuePickerKey = openIssuePickerKey === key ? null : key;
        render(true);
        adjustIssuePickerPlacement();
      };
    });

    document.querySelectorAll('[data-issue-model-toggle]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const parsed = parseIssueAttrId(btn.getAttribute('data-issue-model-toggle') || '');
        if (!parsed) return;
        if (pendingIssueUpdateNums.has(parsed.attrId)) return;
        const key = `model:${parsed.attrId}`;
        openGitDropdownId = null;
        openOverflowMenuId = null;
        const opening = openIssuePickerKey !== key;
        openIssuePickerKey = opening ? key : null;
        if (opening) {
          refreshModelCatalogIfNeeded({ forceRefresh: false });
        }
        render(true);
        adjustIssuePickerPlacement();
      };
    });

    document.querySelectorAll('[data-issue-priority-set]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const parsed = parseIssueAttrId(btn.getAttribute('data-issue-priority-set') || '');
        const rawPriority = btn.getAttribute('data-priority-value');
        if (!parsed) return;
        const issueNumber = parsed.issueNumber;
        if (pendingIssueUpdateNums.has(parsed.attrId)) return;
        const priority = (typeof rawPriority === 'string' && rawPriority.trim()) ? rawPriority.trim().toUpperCase() : null;
        openIssuePickerKey = null;
        pendingIssueUpdateNums.add(parsed.attrId);
        render(true);
        try {
          const nextBoardState = await apiCall('/api/issue-update', 'POST', { issueNumber, priority });
          applyNextState(nextBoardState);
        } catch (err) {
          console.error(`Failed to update priority for ${parsed.key}:`, err);
          if (window.SolonyPrimitives && typeof window.SolonyPrimitives.showErrorToast === 'function') {
            window.SolonyPrimitives.showErrorToast(document, {
              message: `Failed to update priority for ${parsed.key}: ${err?.message || 'Unknown error'}`
            });
          }
        } finally {
          pendingIssueUpdateNums.delete(parsed.attrId);
          render(true);
        }
      };
    });

    document.querySelectorAll('[data-issue-model-set]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const parsed = parseIssueAttrId(btn.getAttribute('data-issue-model-set') || '');
        const rawModelTag = btn.getAttribute('data-model-tag');
        if (!parsed) return;
        const issueNumber = parsed.issueNumber;
        if (pendingIssueUpdateNums.has(parsed.attrId)) return;
        const modelTag = (typeof rawModelTag === 'string' && rawModelTag.trim()) ? rawModelTag.trim().toLowerCase() : null;
        openIssuePickerKey = null;
        pendingIssueUpdateNums.add(parsed.attrId);
        render(true);
        try {
          const nextBoardState = await apiCall('/api/issue-update', 'POST', { issueNumber, modelTag });
          applyNextState(nextBoardState);
        } catch (err) {
          console.error(`Failed to update AI model for ${parsed.key}:`, err);
          if (window.SolonyPrimitives && typeof window.SolonyPrimitives.showErrorToast === 'function') {
            window.SolonyPrimitives.showErrorToast(document, {
              message: `Failed to update AI model for ${parsed.key}: ${err?.message || 'Unknown error'}`
            });
          }
        } finally {
          pendingIssueUpdateNums.delete(parsed.attrId);
          render(true);
        }
      };
    });

    if (openIssuePickerKey) {
      adjustIssuePickerPlacement();
    }

    document.querySelectorAll('[data-new-sess-issue]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
        const rawAttr = btn.getAttribute('data-issue-key') || btn.getAttribute('data-new-sess-issue') || '';
        const parsed = parseIssueAttrId(rawAttr);
        if (!parsed) return;
        const issueTitle = btn.getAttribute('data-issue-title') || `Issue ${parsed.key}`;
        let launchedIssueKeys = [parsed.key];
        const launchOpts = resolveLaunchWorkspaceOptions(btn);
        refreshModelCatalogIfNeeded({ forceRefresh: false });
        activeModalAction = promptLaunchWorkerSession({
          doc: document,
          issues: launchOpts.issues,
          issueTracker: launchOpts.issueTracker,
          trackerDisplayName: launchOpts.trackerDisplayName,
          trackerKeyPlaceholder: launchOpts.trackerKeyPlaceholder,
          defaultBranchStrategy: launchOpts.defaultBranchStrategy,
          currentBranch: launchOpts.currentBranch,
          loadIssues: launchOpts.loadIssues,
          availableModels,
          activeModelId,
          preselectedIssues: [parsed.key],
          preselectedTitle: issueTitle,
          escapeHtml,
          apiCall: launchOpts.apiCall,
          onLaunchStart: (selectedIssues) => {
            const parsedKeys = parseSelectedIssueKeys(selectedIssues);
            launchedIssueKeys = parsedKeys.length > 0 ? parsedKeys : [parsed.key];
            for (const key of launchedIssueKeys) {
              pendingIssueNumbers.set(key, countProjectsForIssue(currentState, key));
            }
            render();
          },
          onCompleted: () => {
            activeModalAction = null;
            setTimeout(() => refresh(true), 1200);
            const cleanupKeys = [...launchedIssueKeys];
            setTimeout(() => {
              let removed = false;
              for (const key of cleanupKeys) {
                if (pendingIssueNumbers.has(key)) {
                  pendingIssueNumbers.delete(key);
                  removed = true;
                }
              }
              if (removed) render();
            }, 15000);
          },
          onError: (err, selectedIssues) => {
            const parsedKeys = parseSelectedIssueKeys(selectedIssues);
            const targetKeys = parsedKeys.length > 0 ? parsedKeys : launchedIssueKeys;
            let removed = false;
            for (const key of targetKeys) {
              if (pendingIssueNumbers.has(key)) {
                pendingIssueNumbers.delete(key);
                removed = true;
              }
            }
            if (removed) render();
            console.error('Worker launch from issue failed:', err);
          }
        });
      };
    });

    if (openGitDropdownId && typeof adjustGitDropdownPlacement === 'function') {
      adjustGitDropdownPlacement(document);
    }

    document.querySelectorAll('.git-dirty-files-details').forEach((details) => {
      details.ontoggle = () => {
        if (typeof adjustGitDropdownPlacement === 'function') {
          adjustGitDropdownPlacement(document);
        }
      };
    });
  }

  document.addEventListener('click', (e) => {
    let changed = false;
    if (openGitDropdownId && (!e.target || !e.target.closest('[data-git-chip-wrap]'))) {
      openGitDropdownId = null;
      changed = true;
    }
    if (openOverflowMenuId && (!e.target || !e.target.closest('[data-overflow-wrap]'))) {
      openOverflowMenuId = null;
      if (typeof dismissOverflowMenus === 'function') {
        dismissOverflowMenus(document);
      }
      changed = true;
    }
    if (openIssuePickerKey && (!e.target || !e.target.closest('[data-issue-picker-wrap]'))) {
      openIssuePickerKey = null;
      changed = true;
    }
    if (changed) {
      render(true);
    }
  });

  function isTypingInEditableTarget(target) {
    if (!target || typeof target !== 'object') return false;
    const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return Boolean(target.isContentEditable);
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (openIssuePickerKey) {
        openIssuePickerKey = null;
        render(true);
        return;
      }
      if (openGitDropdownId) {
        openGitDropdownId = null;
        render(true);
        return;
      }
      if (openOverflowMenuId) {
        openOverflowMenuId = null;
        if (typeof dismissOverflowMenus === 'function') {
          dismissOverflowMenus(document);
        }
        render(true);
        return;
      }
    }
    if (window.SolonyPrimitives && typeof window.SolonyPrimitives.navigateMenuKeydown === 'function') {
      const openMenuEl = document.querySelector('[data-issue-picker-menu], .overflow-menu-dropdown:not(.hidden)');
      if (openMenuEl && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        window.SolonyPrimitives.navigateMenuKeydown(openMenuEl, e);
        return;
      }
    }
    if (activeModalAction || currentState?.mode !== 'WORKSPACE' || activeTab !== 'issues') {
      return;
    }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingInEditableTarget(e.target)) {
      e.preventDefault();
      issuesFiltersExpanded = true;
      issuesSortDrawerExpanded = false;
      render(true);
      const input = document.getElementById('inp-issues-search');
      if (input && typeof input.focus === 'function') {
        input.focus();
        if (input.value && typeof input.setSelectionRange === 'function') {
          const len = input.value.length;
          input.setSelectionRange(len, len);
        }
      }
    } else if (e.key === 'Escape' && (issuesFiltersExpanded || issuesSortDrawerExpanded)) {
      e.preventDefault();
      const activeEl = document.activeElement;
      if (activeEl && activeEl.id === 'inp-issues-search' && typeof activeEl.blur === 'function') {
        activeEl.blur();
      }
      issuesFiltersExpanded = false;
      issuesSortDrawerExpanded = false;
      render(true);
    }
  });

  function isModalSubmittingLocked() {
    const confirmBtn = document.getElementById('modal-confirm');
    return Boolean(confirmBtn && confirmBtn.disabled);
  }

  document.getElementById('btn-refresh').onclick = () => refresh(false);
  const handleModalCancel = () => {
    if (isModalSubmittingLocked()) return;
    activeModalAction = closeModal(document);
  };
  document.getElementById('modal-cancel').onclick = handleModalCancel;
  const closeXBtn = document.getElementById('modal-close-x');
  if (closeXBtn) closeXBtn.onclick = handleModalCancel;
  document.getElementById('modal-confirm').onclick = () => { if (typeof activeModalAction === 'function') activeModalAction(); };
  document.getElementById('modal-overlay').onclick = (e) => {
    if (e.target && e.target.id === 'modal-overlay' && !isModalSubmittingLocked()) {
      activeModalAction = closeModal(document);
    }
  };

  if (window.SolonyPrimitives && typeof window.SolonyPrimitives.mountDelegatedTooltips === 'function') {
    window.SolonyPrimitives.mountDelegatedTooltips(document, window);
  }

  if (window.sidecar && typeof window.sidecar.onWorkspaceChange === 'function') {
    window.sidecar.onWorkspaceChange(() => refresh(false));
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('resize', () => {
      scheduleMasonryLayout();
      if (openGitDropdownId && typeof adjustGitDropdownPlacement === 'function') {
        adjustGitDropdownPlacement(document);
      }
    });
  }

  // Poll every 3s only while the panel is visible; catch up immediately when it becomes visible again.
  setInterval(() => {
    if (typeof shouldPollNow === 'function'
      ? shouldPollNow(document, { isDragging, modalOpen: Boolean(activeModalAction) })
      : (!isDragging && !activeModalAction)) {
      refresh(true);
    }
  }, 3000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh(true);
  });

  refresh(false);
})();
