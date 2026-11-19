(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  /**
   * Synchronizes CSS blink animation phase across all `.card-inline-progress.is-active`
   * indicators inside `container` using a negative delay derived from the shared wall clock.
   * @param {HTMLElement} container
   * @param {number} [nowMs=Date.now()]
   * @returns {string}
   */
  function syncBlinkPhase(container, nowMs = Date.now()) {
    if (!container || typeof container !== 'object') {
      throw new TypeError('CRITICAL: container must be a DOM element.');
    }
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs < 0) {
      throw new TypeError('CRITICAL: nowMs must be a non-negative finite number.');
    }
    const phaseMs = Math.trunc(nowMs) % 1000;
    const delayValue = `-${phaseMs}ms`;
    if (typeof container.querySelectorAll === 'function') {
      const activeBars = container.querySelectorAll('.card-inline-progress.is-active');
      for (const bar of activeBars) {
        if (bar && bar.style && typeof bar.style.setProperty === 'function') {
          bar.style.setProperty('--solony-blink-delay', delayValue);
        }
      }
    }
    return delayValue;
  }

  /**
   * Reconciles a card grid element's children in-place against a list of data items.
   * Matches nodes by key (session conversationId or cluster clusterId), updating
   * inner content and attributes without recreating DOM elements or losing scroll/focus.
   * @param {HTMLElement} gridElement
   * @param {Array<object>} items
   * @param {Function} renderCardHtmlFn
   * @param {Function} getIdFn
   * @returns {HTMLElement}
   */
  function reconcileCardGrid(gridElement, items, renderCardHtmlFn, getIdFn) {
    if (!gridElement || typeof gridElement.appendChild !== 'function') {
      throw new TypeError('CRITICAL: gridElement must be a valid DOM element.');
    }
    if (!Array.isArray(items)) {
      throw new TypeError('CRITICAL: items must be an Array.');
    }
    if (typeof renderCardHtmlFn !== 'function' || typeof getIdFn !== 'function') {
      throw new TypeError('CRITICAL: renderCardHtmlFn and getIdFn must be functions.');
    }

    const doc = gridElement.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) throw new Error('CRITICAL: ownerDocument not found.');

    const existingMap = new Map();
    for (const child of Array.from(gridElement.children)) {
      const key = child.getAttribute('data-session-id') || child.getAttribute('data-cluster-card') || child.getAttribute('data-id');
      if (key) {
        existingMap.set(key, child);
      }
    }

    const isMasonryGrid = Boolean(
      gridElement.classList &&
      typeof gridElement.classList.contains === 'function' &&
      gridElement.classList.contains('is-masonry')
    );
    const seenKeys = new Set();

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const key = getIdFn(item);
      if (!key) continue;
      seenKeys.add(key);

      const newHtml = renderCardHtmlFn(item);
      const existingNode = existingMap.get(key);

      if (existingNode) {
        // Parse fresh representation
        const temp = doc.createElement('div');
        temp.innerHTML = newHtml.trim();
        const freshEl = temp.firstElementChild;

        if (freshEl) {
          let didReplaceContent = false;
          if (existingNode.innerHTML !== freshEl.innerHTML) {
            existingNode.innerHTML = freshEl.innerHTML;
            didReplaceContent = true;
          }
          if (existingNode.className !== freshEl.className) {
            existingNode.className = freshEl.className;
          }
          if (freshEl.attributes) {
            const freshAttrNames = new Set();
            for (let a = 0; a < freshEl.attributes.length; a += 1) {
              const attr = freshEl.attributes[a];
              freshAttrNames.add(attr.name);
              if (existingNode.getAttribute(attr.name) !== attr.value) {
                existingNode.setAttribute(attr.name, attr.value);
              }
            }
            if (existingNode.attributes && typeof existingNode.removeAttribute === 'function') {
              const staleNames = [];
              for (let a = 0; a < existingNode.attributes.length; a += 1) {
                const existingName = existingNode.attributes[a].name;
                if (isMasonryGrid && existingName === 'style') continue;
                if (!freshAttrNames.has(existingName)) {
                  staleNames.push(existingName);
                }
              }
              for (let a = 0; a < staleNames.length; a += 1) {
                existingNode.removeAttribute(staleNames[a]);
              }
            }
          }
          if (didReplaceContent) {
            syncBlinkPhase(existingNode);
          }
        }

        // Maintain positional stability in grid
        const currentNodeAtPos = gridElement.children[i];
        if (currentNodeAtPos !== existingNode) {
          gridElement.insertBefore(existingNode, currentNodeAtPos || null);
        }
      } else {
        // Fresh card added
        const temp = doc.createElement('div');
        temp.innerHTML = newHtml.trim();
        const newEl = temp.firstElementChild;
        if (newEl) {
          const currentNodeAtPos = gridElement.children[i];
          gridElement.insertBefore(newEl, currentNodeAtPos || null);
          syncBlinkPhase(newEl);
        }
      }
    }

    // Remove obsolete items
    for (const child of Array.from(gridElement.children)) {
      const key = child.getAttribute('data-session-id') || child.getAttribute('data-cluster-card') || child.getAttribute('data-id');
      if (key && !seenKeys.has(key)) {
        gridElement.removeChild(child);
      }
    }

    return gridElement;
  }

  /**
   * Reconciles the Active Work Board and Scratch Tray grids in-place.
   * @param {Document} doc
   * @param {object} state
   * @param {object} renderers
   * @param {object} [cardOpts={}]
   * @returns {boolean}
   */
  function reconcileWorkersBoard(doc, state, renderers, cardOpts = {}) {
    if (!doc || typeof doc.getElementById !== 'function') {
      throw new TypeError('CRITICAL: doc must be a valid DOM Document.');
    }
    if (!state || typeof state !== 'object') {
      throw new TypeError('CRITICAL: state must be a valid object.');
    }
    if (!renderers || typeof renderers.renderClusterCard !== 'function' || typeof renderers.renderSessionCard !== 'function') {
      throw new TypeError('CRITICAL: renderers must contain renderClusterCard and renderSessionCard functions.');
    }
    if (cardOpts !== null && typeof cardOpts !== 'object') {
      throw new TypeError('CRITICAL: cardOpts must be an object or undefined.');
    }
    const sortMode = (cardOpts && typeof cardOpts.sortMode === 'string')
      ? cardOpts.sortMode
      : 'manual';

    const activeGrid = doc.getElementById('active-board-grid');
    if (!activeGrid) return false;

    const effectiveCardOpts = {
      ...(cardOpts && typeof cardOpts === 'object' ? cardOpts : {}),
      availableModels: Array.isArray(cardOpts?.availableModels)
        ? cardOpts.availableModels
        : (Array.isArray(state.availableModels) ? state.availableModels : []),
      roadmap: Array.isArray(cardOpts?.roadmap)
        ? cardOpts.roadmap
        : (Array.isArray(state.workspace?.roadmap) ? state.workspace.roadmap : [])
    };

    const sortFn = (renderers && typeof renderers.sortBoardCards === 'function')
      ? renderers.sortBoardCards
      : (root.SolonyCards && typeof root.SolonyCards.sortBoardCards === 'function' ? root.SolonyCards.sortBoardCards : null);

    const clusters = Array.isArray(state.clusters) ? state.clusters : [];
    const atomics = Array.isArray(state.atomicProjects) ? state.atomicProjects : [];
    const rawActiveItems = [
      ...clusters.map((c) => ({ ...c, __kind: 'cluster' })),
      ...atomics.map((a) => ({ ...a, __kind: 'atomic' }))
    ];
    const activeItems = (sortMode !== 'manual' && sortFn)
      ? sortFn(rawActiveItems, { sortMode })
      : rawActiveItems;

    reconcileCardGrid(
      activeGrid,
      activeItems,
      (item) => item.__kind === 'cluster' ? renderers.renderClusterCard(item, effectiveCardOpts) : renderers.renderSessionCard(item, false, effectiveCardOpts),
      (item) => item.__kind === 'cluster' ? item.clusterId : item.conversationId
    );

    const activeTitleEl = doc.getElementById('active-workers-title');
    if (activeTitleEl) {
      const nextActiveTitle = `Active Workers (${activeItems.length})`;
      if (activeTitleEl.textContent !== nextActiveTitle) {
        activeTitleEl.textContent = nextActiveTitle;
      }
    }

    const rawScratch = Array.isArray(state.scratchSessions) ? state.scratchSessions : [];
    const scratchList = (sortMode !== 'manual' && sortFn)
      ? sortFn(rawScratch, { sortMode })
      : rawScratch;
    const scratchTitleEl = doc.getElementById('scratch-tray-title');
    if (scratchTitleEl) {
      const nextScratchTitle = `Scratch Tray (${scratchList.length})`;
      if (scratchTitleEl.textContent !== nextScratchTitle) {
        scratchTitleEl.textContent = nextScratchTitle;
      }
    }

    const scratchGrid = doc.getElementById('scratch-tray-grid');
    if (scratchGrid) {
      reconcileCardGrid(
        scratchGrid,
        scratchList,
        (s) => renderers.renderSessionCard(s, true, effectiveCardOpts),
        (s) => s.conversationId
      );
    }

    return true;
  }

  /**
   * Reconciles the Program HQ multi-workspace portfolio board in-place during 3s polling ticks.
   * Returns false if the set of visible workspaces, their reachability, or their idle/active transition changed.
   * @param {Document} doc
   * @param {object} state
   * @param {object} renderers
   * @param {object} [cardOpts={}]
   * @returns {boolean}
   */
  function reconcileProgramPortfolioBoard(doc, state, renderers, cardOpts = {}) {
    if (!doc || typeof doc.getElementById !== 'function') {
      throw new TypeError('CRITICAL: doc must be a valid DOM Document.');
    }
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('CRITICAL: state must be a valid object.');
    }
    if (!renderers || typeof renderers.renderClusterCard !== 'function' || typeof renderers.renderSessionCard !== 'function') {
      throw new TypeError('CRITICAL: renderers must contain renderClusterCard and renderSessionCard functions.');
    }

    const listEl = doc.getElementById('program-workspaces-list');
    if (!listEl) return false;

    const allWorkspaces = Array.isArray(state.workspaces) ? state.workspaces : [];
    const hideIdle = Boolean(cardOpts && cardOpts.hideIdleWorkspaces);
    const visibleWorkspaces = hideIdle
      ? allWorkspaces.filter((w) => {
          if (!w || !w.reachable || !w.board) return true;
          const cLen = Array.isArray(w.board.clusters) ? w.board.clusters.length : 0;
          const aLen = Array.isArray(w.board.atomicProjects) ? w.board.atomicProjects.length : 0;
          return (cLen + aLen) > 0;
        })
      : allWorkspaces;

    const existingSections = Array.from(listEl.children || []);
    if (existingSections.length !== visibleWorkspaces.length) {
      return false;
    }

    for (let i = 0; i < visibleWorkspaces.length; i += 1) {
      const wsEntry = visibleWorkspaces[i];
      const wsId = String(wsEntry?.workspaceId || wsEntry?.board?.workspace?.workspaceId || '').trim();
      const sectionEl = existingSections[i];
      if (!sectionEl || sectionEl.getAttribute('data-program-ws-section') !== wsId) {
        return false;
      }

      const wantsWsMenuOpen = Boolean(cardOpts && cardOpts.openOverflowMenuId === `ws:${wsId}`);
      if (typeof sectionEl.querySelector === 'function') {
        const hasOpenWsMenu = Boolean(sectionEl.querySelector('.program-ws-header .overflow-menu-wrap.is-open'));
        if (wantsWsMenuOpen !== hasOpenWsMenu) {
          return false;
        }
      } else if (wantsWsMenuOpen) {
        return false;
      }

      const sectionHasPopover = Boolean(
        root.SolonyCards && typeof root.SolonyCards.hasCardOpenPopover === 'function'
          ? root.SolonyCards.hasCardOpenPopover(wsEntry, cardOpts || {})
          : false
      );
      if (sectionEl.classList && typeof sectionEl.classList.toggle === 'function') {
        sectionEl.classList.toggle('has-open-popover', sectionHasPopover);
      } else if (typeof sectionEl.className === 'string') {
        const clsTokens = sectionEl.className.split(/\s+/).filter((t) => t && t !== 'has-open-popover');
        if (sectionHasPopover) clsTokens.push('has-open-popover');
        const nextCls = clsTokens.join(' ');
        if (sectionEl.className !== nextCls) {
          sectionEl.className = nextCls;
          if (typeof sectionEl.setAttribute === 'function') {
            sectionEl.setAttribute('class', nextCls);
          }
        }
      }

      const isReachable = Boolean(wsEntry && wsEntry.reachable && wsEntry.board);
      const gridEl = doc.getElementById(`program-ws-grid-${wsId}`);
      if (isReachable && !gridEl) return false;
      if (!isReachable && gridEl) return false;

      if (isReachable) {
        const board = wsEntry.board;
        const ws = board.workspace || {};
        const roadmap = Array.isArray(ws.roadmap) ? ws.roadmap : [];
        const clusters = Array.isArray(board.clusters) ? board.clusters : [];
        const atomics = Array.isArray(board.atomicProjects) ? board.atomicProjects : [];
        const activeWorkersCount = clusters.length + atomics.length;
        const isIdle = activeWorkersCount === 0;
        const prevIdleAttr = sectionEl.getAttribute('data-is-idle');
        if (prevIdleAttr !== null && prevIdleAttr !== String(isIdle)) {
          return false;
        }

        const isAnyWorking = clusters.some((c) => Boolean(c.isWorking)) || atomics.some((a) => Boolean(a.isWorking));
        if (sectionEl.classList && typeof sectionEl.classList.toggle === 'function') {
          sectionEl.classList.toggle('is-working', isAnyWorking);
        }
        if (typeof sectionEl.querySelector === 'function') {
          const countsEl = sectionEl.querySelector('[data-program-ws-counts]');
          if (countsEl) {
            const badgeFn = (renderers && typeof renderers.formatWorkspaceWorkerBadge === 'function')
              ? renderers.formatWorkspaceWorkerBadge
              : (root.SolonyCards && typeof root.SolonyCards.formatWorkspaceWorkerBadge === 'function'
                  ? root.SolonyCards.formatWorkspaceWorkerBadge
                  : null);
            const nextBadge = badgeFn
              ? badgeFn(clusters.length, atomics.length)
              : (activeWorkersCount === 0 ? 'Idle' : `${activeWorkersCount} worker${activeWorkersCount === 1 ? '' : 's'}`);
            if (countsEl.textContent !== nextBadge) {
              countsEl.textContent = nextBadge;
            }
            if (typeof countsEl.setAttribute === 'function') {
              const nextTooltip = isIdle
                ? 'No active workers'
                : (clusters.length > 0 && atomics.length > 0
                    ? `${activeWorkersCount} active workers (${clusters.length} cluster${clusters.length === 1 ? '' : 's'}, ${atomics.length} session${atomics.length === 1 ? '' : 's'})`
                    : `${activeWorkersCount} active worker${activeWorkersCount === 1 ? '' : 's'}`);
              if (typeof countsEl.getAttribute !== 'function' || countsEl.getAttribute('title') !== nextTooltip) {
                countsEl.setAttribute('title', nextTooltip);
              }
            }
          }
        }

        const wsCardOpts = {
          ...(cardOpts && typeof cardOpts === 'object' ? cardOpts : {}),
          availableModels: Array.isArray(cardOpts?.availableModels)
            ? cardOpts.availableModels
            : (Array.isArray(state.availableModels) ? state.availableModels : []),
          repoWebUrl: ws.repoWebUrl || null,
          issues: Array.isArray(ws.issues) ? ws.issues : [],
          roadmap
        };

        const activeItems = [
          ...clusters.map((c) => ({ ...c, __kind: 'cluster' })),
          ...atomics.map((a) => ({ ...a, __kind: 'atomic' }))
        ];

        reconcileCardGrid(
          gridEl,
          activeItems,
          (item) => item.__kind === 'cluster'
            ? renderers.renderClusterCard(item, wsCardOpts)
            : renderers.renderSessionCard(item, false, wsCardOpts),
          (item) => item.__kind === 'cluster' ? item.clusterId : item.conversationId
        );
      }
    }

    const totalWorkers = allWorkspaces.reduce((sum, w) => {
      if (!w || !w.reachable || !w.board) return sum;
      return sum + (Array.isArray(w.board.clusters) ? w.board.clusters.length : 0) + (Array.isArray(w.board.atomicProjects) ? w.board.atomicProjects.length : 0);
    }, 0);

    const titleEl = doc.getElementById('program-portfolio-title');
    if (titleEl) {
      const wsWord = allWorkspaces.length === 1 ? 'Workspace' : 'Workspaces';
      const workerWord = totalWorkers === 1 ? 'Active Worker' : 'Active Workers';
      const nextTitle = `${allWorkspaces.length} ${wsWord} • ${totalWorkers} ${workerWord}`;
      if (titleEl.textContent !== nextTitle) {
        titleEl.textContent = nextTitle;
      }
    }

    return true;
  }

  /**
   * Decides whether the background poll should run right now. Skips polling while the panel
   * (or IDE window) is hidden, during drag-and-drop, or while a modal is open.
   * @param {{ hidden?: boolean, visibilityState?: string }} doc
   * @param {{ isDragging: boolean, modalOpen: boolean }} flags
   * @returns {boolean}
   */
  function shouldPollNow(doc, flags) {
    if (!doc || typeof doc !== 'object') {
      throw new TypeError('CRITICAL: doc must be a document-like object.');
    }
    if (!flags || typeof flags !== 'object' || typeof flags.isDragging !== 'boolean' || typeof flags.modalOpen !== 'boolean') {
      throw new TypeError('CRITICAL: flags must contain boolean isDragging and modalOpen.');
    }
    if (doc.hidden === true || doc.visibilityState === 'hidden') return false;
    return !flags.isDragging && !flags.modalOpen;
  }

  root.SolonyReconciler = {
    reconcileCardGrid,
    reconcileWorkersBoard,
    reconcileProgramPortfolioBoard,
    shouldPollNow,
    syncBlinkPhase
  };
})();
