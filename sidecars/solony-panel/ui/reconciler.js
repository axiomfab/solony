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
   * Matches nodes by key (session conversationId), updating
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
      const key = child.getAttribute('data-session-id') || child.getAttribute('data-id');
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
          const wasHighlighted = typeof existingNode.className === 'string' && /\bis-highlighted\b/.test(existingNode.className);
          const nextClassName = wasHighlighted && !/\bis-highlighted\b/.test(freshEl.className || '')
            ? `${freshEl.className || ''} is-highlighted`.trim()
            : freshEl.className;
          if (existingNode.className !== nextClassName) {
            existingNode.className = nextClassName;
          }
          if (freshEl.attributes) {
            const freshAttrNames = new Set();
            for (let a = 0; a < freshEl.attributes.length; a += 1) {
              const attr = freshEl.attributes[a];
              freshAttrNames.add(attr.name);
              if (attr.name === 'class') continue;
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
      const key = child.getAttribute('data-session-id') || child.getAttribute('data-id');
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
    if (!renderers || typeof renderers.renderSessionCard !== 'function') {
      throw new TypeError('CRITICAL: renderers must contain a renderSessionCard function.');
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
        : (Array.isArray(state.availableModels) ? state.availableModels : [])
    };

    const sortFn = (renderers && typeof renderers.sortBoardCards === 'function')
      ? renderers.sortBoardCards
      : (root.SolonyCards && typeof root.SolonyCards.sortBoardCards === 'function' ? root.SolonyCards.sortBoardCards : null);

    const atomics = Array.isArray(state.atomicProjects) ? state.atomicProjects : [];
    const activeItems = (sortMode !== 'manual' && sortFn)
      ? sortFn(atomics, { sortMode })
      : atomics;

    reconcileCardGrid(
      activeGrid,
      activeItems,
      (item) => renderers.renderSessionCard(item, false, effectiveCardOpts),
      (item) => item.conversationId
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
      const nextScratchTitle = `Untracked (${scratchList.length})`;
      if (scratchTitleEl.textContent !== nextScratchTitle) {
        scratchTitleEl.textContent = nextScratchTitle;
      }
    }

    const scratchGrid = doc.getElementById('scratch-tray-grid');
    if (scratchGrid) {
      const isCollapsed = (typeof scratchGrid.getAttribute === 'function' && scratchGrid.getAttribute('data-collapsed') === 'true')
        || Boolean(scratchGrid.classList && typeof scratchGrid.classList.contains === 'function' && scratchGrid.classList.contains('is-collapsed'));
      if (isCollapsed) {
        if (scratchGrid.children && scratchGrid.children.length > 0) {
          scratchGrid.innerHTML = '';
        }
      } else {
        reconcileCardGrid(
          scratchGrid,
          scratchList,
          (s) => renderers.renderSessionCard(s, true, effectiveCardOpts),
          (s) => s.conversationId
        );
      }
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
    if (!renderers || typeof renderers.renderSessionCard !== 'function') {
      throw new TypeError('CRITICAL: renderers must contain a renderSessionCard function.');
    }

    const listEl = doc.getElementById('program-workspaces-list');
    if (!listEl) return false;

    const allWorkspaces = Array.isArray(state.workspaces) ? state.workspaces : [];
    const hideIdle = Boolean(cardOpts && cardOpts.hideIdleWorkspaces);
    const visibleWorkspaces = hideIdle
      ? allWorkspaces.filter((w) => {
          if (!w || !w.reachable || !w.board) return true;
          const aLen = Array.isArray(w.board.atomicProjects) ? w.board.atomicProjects.length : 0;
          return aLen > 0;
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
        const atomics = Array.isArray(board.atomicProjects) ? board.atomicProjects : [];
        const activeWorkersCount = atomics.length;
        const isIdle = activeWorkersCount === 0;
        const prevIdleAttr = sectionEl.getAttribute('data-is-idle');
        if (prevIdleAttr !== null && prevIdleAttr !== String(isIdle)) {
          return false;
        }

        const isAnyWorking = atomics.some((a) => Boolean(a.isWorking));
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
              ? badgeFn(activeWorkersCount)
              : (activeWorkersCount === 0 ? 'Idle' : `${activeWorkersCount} worker${activeWorkersCount === 1 ? '' : 's'}`);
            if (countsEl.textContent !== nextBadge) {
              countsEl.textContent = nextBadge;
            }
            if (typeof countsEl.setAttribute === 'function') {
              const nextTooltip = isIdle
                ? 'No active workers'
                : `${activeWorkersCount} active worker${activeWorkersCount === 1 ? '' : 's'}`;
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
          issues: Array.isArray(ws.issues) ? ws.issues : []
        };

        reconcileCardGrid(
          gridEl,
          atomics,
          (item) => renderers.renderSessionCard(item, false, wsCardOpts),
          (item) => item.conversationId
        );
      }
    }

    const totalWorkers = allWorkspaces.reduce((sum, w) => {
      if (!w || !w.reachable || !w.board) return sum;
      return sum + (Array.isArray(w.board.atomicProjects) ? w.board.atomicProjects.length : 0);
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

  function getIssueEntryKey(el) {
    if (!el || typeof el.getAttribute !== 'function') return null;
    const groupNum = el.getAttribute('data-issue-group');
    if (groupNum) return `issue:${groupNum}`;
    const rowNum = el.getAttribute('data-issue-row-number');
    if (rowNum) return `issue:${rowNum}`;
    const bundleGroupSlug = el.getAttribute('data-issue-bundle-group');
    if (bundleGroupSlug) return `bundle:${bundleGroupSlug}`;
    const bundleAttrSlug = el.getAttribute('data-issue-bundle');
    if (bundleAttrSlug) return `bundle:${bundleAttrSlug}`;
    const bundleSlug = el.getAttribute('data-bundle-slug');
    if (bundleSlug) return `bundle:${bundleSlug}`;
    const subKey = el.getAttribute('data-issues-section');
    if (subKey) return `sub:${subKey}`;
    return null;
  }

  function syncElementAttributes(existingEl, freshEl) {
    if (!existingEl || !freshEl) return;
    if (existingEl.className !== freshEl.className) {
      existingEl.className = freshEl.className;
    }
    if (!freshEl.attributes) return;
    const freshNames = new Set();
    for (let i = 0; i < freshEl.attributes.length; i += 1) {
      const attr = freshEl.attributes[i];
      freshNames.add(attr.name);
      if (attr.name === 'class') continue;
      if (existingEl.getAttribute(attr.name) !== attr.value) {
        existingEl.setAttribute(attr.name, attr.value);
      }
    }
    if (existingEl.attributes && typeof existingEl.removeAttribute === 'function') {
      const stale = [];
      for (let i = 0; i < existingEl.attributes.length; i += 1) {
        const name = existingEl.attributes[i].name;
        if (name !== 'class' && !freshNames.has(name)) stale.push(name);
      }
      for (const name of stale) existingEl.removeAttribute(name);
    }
  }

  function reconcileKeyedChildren(existingContainer, freshContainer) {
    const existingByKey = new Map();
    for (const child of Array.from(existingContainer.children || [])) {
      const key = getIssueEntryKey(child);
      if (key && !existingByKey.has(key)) {
        existingByKey.set(key, child);
      }
    }
    const keptNodes = new Set();
    const freshChildren = Array.from(freshContainer.children || []);
    for (let i = 0; i < freshChildren.length; i += 1) {
      const freshChild = freshChildren[i];
      const key = getIssueEntryKey(freshChild);
      if (key && existingByKey.has(key)) {
        const existingChild = existingByKey.get(key);
        existingByKey.delete(key);
        keptNodes.add(existingChild);
        if (existingChild.innerHTML !== freshChild.innerHTML) {
          existingChild.innerHTML = freshChild.innerHTML;
        }
        syncElementAttributes(existingChild, freshChild);
        const currentAtPos = existingContainer.children[i];
        if (currentAtPos !== existingChild) {
          existingContainer.insertBefore(existingChild, currentAtPos || null);
        }
      } else {
        keptNodes.add(freshChild);
        const currentAtPos = existingContainer.children[i];
        existingContainer.insertBefore(freshChild, currentAtPos || null);
      }
    }
    for (const child of Array.from(existingContainer.children || [])) {
      if (!keptNodes.has(child)) {
        existingContainer.removeChild(child);
      }
    }
  }

  /**
   * Reconciles the Issues tab panel (`#tab-panel-issues`) in-place so appending paginated
   * pages or applying background updates preserves scroll position, open pickers, and
   * expanded sub-issue states without full innerHTML replacement or flickering.
   * @param {Document} doc
   * @param {string} nextPanelHtml
   * @returns {boolean} True when reconciled in-place; false when a full render is required.
   */
  function reconcileIssuesPanel(doc, nextPanelHtml) {
    if (!doc || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function') {
      throw new TypeError('CRITICAL: doc must be a valid DOM Document.');
    }
    if (typeof nextPanelHtml !== 'string' || !nextPanelHtml.trim()) {
      throw new TypeError('CRITICAL: nextPanelHtml must be a non-empty string.');
    }
    const existingPanel = doc.getElementById('tab-panel-issues');
    if (!existingPanel) return false;

    const temp = doc.createElement('div');
    temp.innerHTML = nextPanelHtml.trim();
    const freshPanel = temp.firstElementChild;
    if (!freshPanel || freshPanel.id !== 'tab-panel-issues') return false;

    // 1. Update section header title, refresh button, Saved Views bar, and Search bar in place
    if (typeof existingPanel.querySelector === 'function' && typeof freshPanel.querySelector === 'function') {
      const existingTitle = existingPanel.querySelector('.section-title');
      const freshTitle = freshPanel.querySelector('.section-title');
      if (existingTitle && freshTitle) {
        if (existingTitle.textContent !== freshTitle.textContent) {
          existingTitle.textContent = freshTitle.textContent;
        }
      } else if (existingTitle && !freshTitle) {
        if (existingTitle.parentNode && typeof existingTitle.parentNode.removeChild === 'function') {
          existingTitle.parentNode.removeChild(existingTitle);
        }
      } else if (!existingTitle && freshTitle) {
        const existingSectionHeader = existingPanel.querySelector('.section-header');
        const existingLeft = existingSectionHeader && existingSectionHeader.firstElementChild;
        if (existingLeft && typeof existingLeft.insertBefore === 'function') {
          const titleEl = typeof freshTitle.cloneNode === 'function'
            ? freshTitle.cloneNode(true)
            : (() => {
                const h = doc.createElement('h4');
                h.className = 'section-title';
                h.textContent = freshTitle.textContent;
                return h;
              })();
          existingLeft.insertBefore(titleEl, existingLeft.firstChild || null);
        }
      }
      const existingRefresh = existingPanel.querySelector('#btn-refresh-issues');
      const freshRefresh = freshPanel.querySelector('#btn-refresh-issues');
      if (existingRefresh && freshRefresh) {
        if (existingRefresh.textContent !== freshRefresh.textContent) {
          existingRefresh.textContent = freshRefresh.textContent;
        }
        existingRefresh.disabled = Boolean(freshRefresh.disabled || (typeof freshRefresh.hasAttribute === 'function' && freshRefresh.hasAttribute('disabled')));
      }

      const existingToggleBtn = existingPanel.querySelector('#btn-toggle-issues-filters');
      const freshToggleBtn = freshPanel.querySelector('#btn-toggle-issues-filters');
      if (existingToggleBtn && freshToggleBtn) {
        syncElementAttributes(existingToggleBtn, freshToggleBtn);
        if (existingToggleBtn.innerHTML !== freshToggleBtn.innerHTML) {
          existingToggleBtn.innerHTML = freshToggleBtn.innerHTML;
        }
      }

      const existingSortToggleBtn = existingPanel.querySelector('#btn-toggle-issues-sort');
      const freshSortToggleBtn = freshPanel.querySelector('#btn-toggle-issues-sort');
      if (existingSortToggleBtn && freshSortToggleBtn) {
        syncElementAttributes(existingSortToggleBtn, freshSortToggleBtn);
        if (existingSortToggleBtn.innerHTML !== freshSortToggleBtn.innerHTML) {
          existingSortToggleBtn.innerHTML = freshSortToggleBtn.innerHTML;
        }
      }

      const existingHeaderActions = existingPanel.querySelector('.issues-header-actions');
      const freshHeaderActions = freshPanel.querySelector('.issues-header-actions');
      if (existingHeaderActions && freshHeaderActions) {
        const existingChip = existingHeaderActions.querySelector('[data-issues-active-filter-chip]');
        const freshChip = freshHeaderActions.querySelector('[data-issues-active-filter-chip]');
        if (existingChip && freshChip) {
          syncElementAttributes(existingChip, freshChip);
          if (existingChip.innerHTML !== freshChip.innerHTML) {
            existingChip.innerHTML = freshChip.innerHTML;
          }
        } else if (!existingChip && freshChip && existingToggleBtn && typeof existingHeaderActions.insertBefore === 'function') {
          existingHeaderActions.insertBefore(freshChip, existingToggleBtn);
        } else if (existingChip && !freshChip && typeof existingHeaderActions.removeChild === 'function') {
          existingHeaderActions.removeChild(existingChip);
        }
      }

      const existingToolbarStack = existingPanel.querySelector('.issues-toolbar-stack');
      const freshToolbarStack = freshPanel.querySelector('.issues-toolbar-stack');
      if (existingToolbarStack && freshToolbarStack) {
        syncElementAttributes(existingToolbarStack, freshToolbarStack);
      }

      const existingSortDrawer = existingPanel.querySelector('#issues-sort-drawer');
      const freshSortDrawer = freshPanel.querySelector('#issues-sort-drawer');
      if (existingSortDrawer && freshSortDrawer) {
        syncElementAttributes(existingSortDrawer, freshSortDrawer);
        if (existingSortDrawer.innerHTML !== freshSortDrawer.innerHTML) {
          existingSortDrawer.innerHTML = freshSortDrawer.innerHTML;
        }
      }

      const existingViewsBar = existingPanel.querySelector('[data-issues-views-bar]');
      const freshViewsBar = freshPanel.querySelector('[data-issues-views-bar]');
      if (existingViewsBar && freshViewsBar && existingViewsBar.innerHTML !== freshViewsBar.innerHTML) {
        existingViewsBar.innerHTML = freshViewsBar.innerHTML;
      }

      const existingSearchBar = existingPanel.querySelector('[data-issues-search-bar]');
      const freshSearchBar = freshPanel.querySelector('[data-issues-search-bar]');
      if (existingSearchBar && freshSearchBar) {
        syncElementAttributes(existingSearchBar, freshSearchBar);
        const existingInput = existingSearchBar.querySelector('#inp-issues-search');
        const freshInput = freshSearchBar.querySelector('#inp-issues-search');
        const isInputFocused = Boolean(existingInput && doc.activeElement === existingInput);

        if (!isInputFocused) {
          if (existingSearchBar.innerHTML !== freshSearchBar.innerHTML) {
            existingSearchBar.innerHTML = freshSearchBar.innerHTML;
          }
        } else if (existingInput && freshInput) {
          // Preserve focused input node & cursor while updating leading icon, clear button, and Save View button
          const existingWrap = existingSearchBar.querySelector('.issues-search-input-wrap');
          const freshWrap = freshSearchBar.querySelector('.issues-search-input-wrap');
          if (existingWrap && freshWrap) {
            const existingLead = existingWrap.firstElementChild;
            const freshLead = freshWrap.firstElementChild;
            if (existingLead && freshLead && existingLead !== existingInput && freshLead !== freshInput) {
              if (existingLead.outerHTML !== freshLead.outerHTML && typeof existingWrap.replaceChild === 'function') {
                existingWrap.replaceChild(freshLead, existingLead);
              }
            }
            const existingClear = existingWrap.querySelector('#btn-clear-issues-search');
            const freshClear = freshWrap.querySelector('#btn-clear-issues-search');
            if (!existingClear && freshClear && typeof existingWrap.appendChild === 'function') {
              existingWrap.appendChild(freshClear);
            } else if (existingClear && !freshClear && typeof existingWrap.removeChild === 'function') {
              existingWrap.removeChild(existingClear);
            }
          }
          const existingSaveBtn = existingSearchBar.querySelector('#btn-save-issue-view');
          const freshSaveBtn = freshSearchBar.querySelector('#btn-save-issue-view');
          if (!existingSaveBtn && freshSaveBtn && typeof existingSearchBar.appendChild === 'function') {
            existingSearchBar.appendChild(freshSaveBtn);
          } else if (existingSaveBtn && !freshSaveBtn && typeof existingSearchBar.removeChild === 'function') {
            existingSearchBar.removeChild(existingSaveBtn);
          }
        }
      }
    }

    // 2. Reconcile each top-level issues section (`open` and `completed`)
    const existingSections = typeof existingPanel.querySelectorAll === 'function'
      ? Array.from(existingPanel.querySelectorAll('section.issues-section[data-issues-section]'))
      : [];
    const freshSections = typeof freshPanel.querySelectorAll === 'function'
      ? Array.from(freshPanel.querySelectorAll('section.issues-section[data-issues-section]'))
      : [];
    if (existingSections.length === 0 || existingSections.length !== freshSections.length) {
      return false;
    }

    for (let s = 0; s < freshSections.length; s += 1) {
      const existingSec = existingSections[s];
      const freshSec = freshSections[s];
      const secKey = freshSec.getAttribute('data-issues-section');
      if (!secKey || existingSec.getAttribute('data-issues-section') !== secKey) {
        return false;
      }
      syncElementAttributes(existingSec, freshSec);

      const existingHeader = existingSec.querySelector('.roadmap-section-header');
      const freshHeader = freshSec.querySelector('.roadmap-section-header');
      if (existingHeader && freshHeader) {
        syncElementAttributes(existingHeader, freshHeader);
        if (existingHeader.innerHTML !== freshHeader.innerHTML) {
          existingHeader.innerHTML = freshHeader.innerHTML;
        }
      }

      const listId = `issues-list-${secKey}`;
      const existingBody = existingSec.querySelector(`#${listId}`);
      const freshBody = freshSec.querySelector(`#${listId}`);
      if (!existingBody || !freshBody) return false;

      const existingIsList = typeof existingBody.className === 'string' && /\bissues-list\b/.test(existingBody.className);
      const freshIsList = typeof freshBody.className === 'string' && /\bissues-list\b/.test(freshBody.className);
      const existingIsSub = typeof existingBody.className === 'string' && /\bissues-subsections\b/.test(existingBody.className);
      const freshIsSub = typeof freshBody.className === 'string' && /\bissues-subsections\b/.test(freshBody.className);

      if (existingIsList && freshIsList) {
        syncElementAttributes(existingBody, freshBody);
        reconcileKeyedChildren(existingBody, freshBody);
      } else if (existingIsSub && freshIsSub) {
        syncElementAttributes(existingBody, freshBody);
        const existingSubs = Array.from(existingBody.children || []);
        const freshSubs = Array.from(freshBody.children || []);
        const existingSubMap = new Map();
        for (const subEl of existingSubs) {
          const k = getIssueEntryKey(subEl);
          if (k) existingSubMap.set(k, subEl);
        }
        const seenSubs = new Set();
        for (let i = 0; i < freshSubs.length; i += 1) {
          const freshSub = freshSubs[i];
          const k = getIssueEntryKey(freshSub);
          if (k && existingSubMap.has(k)) {
            seenSubs.add(k);
            const existingSub = existingSubMap.get(k);
            syncElementAttributes(existingSub, freshSub);
            const existingSubList = existingSub.querySelector('.issues-list');
            const freshSubList = freshSub.querySelector('.issues-list');
            if (existingSubList && freshSubList) {
              reconcileKeyedChildren(existingSubList, freshSubList);
            } else if (existingSub.innerHTML !== freshSub.innerHTML) {
              existingSub.innerHTML = freshSub.innerHTML;
            }
            const curPos = existingBody.children[i];
            if (curPos !== existingSub) existingBody.insertBefore(existingSub, curPos || null);
          } else {
            if (k) seenSubs.add(k);
            const curPos = existingBody.children[i];
            existingBody.insertBefore(freshSub, curPos || null);
          }
        }
        for (const subEl of Array.from(existingBody.children || [])) {
          const k = getIssueEntryKey(subEl);
          if (k && !seenSubs.has(k)) existingBody.removeChild(subEl);
        }
      } else {
        // Container type changed (e.g. empty hint -> list, or list -> wave subsections)
        existingSec.replaceChild(freshBody, existingBody);
      }

      // Reconcile the "Load more" footer row
      const existingLoadMore = existingSec.querySelector('[data-issues-load-more-row]');
      const freshLoadMore = freshSec.querySelector('[data-issues-load-more-row]');
      if (existingLoadMore && freshLoadMore) {
        syncElementAttributes(existingLoadMore, freshLoadMore);
        if (existingLoadMore.innerHTML !== freshLoadMore.innerHTML) {
          existingLoadMore.innerHTML = freshLoadMore.innerHTML;
        }
      } else if (!existingLoadMore && freshLoadMore) {
        existingSec.appendChild(freshLoadMore);
      } else if (existingLoadMore && !freshLoadMore) {
        existingSec.removeChild(existingLoadMore);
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
    reconcileIssuesPanel,
    shouldPollNow,
    syncBlinkPhase
  };
})();
