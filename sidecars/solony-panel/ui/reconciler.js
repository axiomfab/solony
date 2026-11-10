(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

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
          if (existingNode.innerHTML !== freshEl.innerHTML) {
            existingNode.innerHTML = freshEl.innerHTML;
          }
          if (existingNode.className !== freshEl.className) {
            existingNode.className = freshEl.className;
          }
          if (freshEl.attributes) {
            for (let a = 0; a < freshEl.attributes.length; a += 1) {
              const attr = freshEl.attributes[a];
              if (existingNode.getAttribute(attr.name) !== attr.value) {
                existingNode.setAttribute(attr.name, attr.value);
              }
            }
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

    const activeGrid = doc.getElementById('active-board-grid');
    if (!activeGrid) return false;

    const effectiveCardOpts = {
      ...(cardOpts && typeof cardOpts === 'object' ? cardOpts : {}),
      roadmap: Array.isArray(cardOpts?.roadmap)
        ? cardOpts.roadmap
        : (Array.isArray(state.workspace?.roadmap) ? state.workspace.roadmap : [])
    };

    const clusters = state.clusters || [];
    const atomics = state.atomicProjects || [];
    const activeItems = [
      ...clusters.map((c) => ({ ...c, __kind: 'cluster' })),
      ...atomics.map((a) => ({ ...a, __kind: 'atomic' }))
    ];

    reconcileCardGrid(
      activeGrid,
      activeItems,
      (item) => item.__kind === 'cluster' ? renderers.renderClusterCard(item, effectiveCardOpts) : renderers.renderSessionCard(item, false, effectiveCardOpts),
      (item) => item.__kind === 'cluster' ? item.clusterId : item.conversationId
    );

    const scratchList = state.scratchSessions || [];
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
    shouldPollNow
  };
})();
