(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  const DEFAULT_MIN_COL_WIDTH_PX = 384; // 4in at 96dpi, matching .card-grid minmax(min(100%, 4in), min(100%, 4.8in))
  const DEFAULT_MAX_COL_WIDTH_FACTOR = 1.2; // Cap worker card width at minimum width + 20% (4.8in = 460.8px)
  const DEFAULT_MAX_COL_WIDTH_PX = Math.round(DEFAULT_MIN_COL_WIDTH_PX * DEFAULT_MAX_COL_WIDTH_FACTOR * 100) / 100;
  const DEFAULT_GAP_PX = 12;
  const DEFAULT_MIN_SAVINGS_PX = 36;
  const DEFAULT_PADDING_PX = 8;
  const RESIZE_EPSILON_PX = 0.5;

  const gridPlacementCache = new WeakMap();
  const gridObserverCache = new WeakMap();

  /**
   * Computes the responsive column count `k` for a `.card-grid` content width.
   * Mirrors `repeat(auto-fill, minmax(min(100%, 4in), 1fr))` with `gap`.
   * @param {number} contentWidth
   * @param {object} [opts={}]
   * @param {number} [opts.minColWidth=384]
   * @param {number} [opts.gap=12]
   * @returns {number}
   */
  function computeColumnCount(contentWidth, opts = {}) {
    if (typeof contentWidth !== 'number' || !Number.isFinite(contentWidth) || contentWidth < 0) {
      throw new TypeError('CRITICAL: contentWidth must be a non-negative finite number.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const minColWidth = opts.minColWidth !== undefined ? opts.minColWidth : DEFAULT_MIN_COL_WIDTH_PX;
    const gap = opts.gap !== undefined ? opts.gap : DEFAULT_GAP_PX;
    if (typeof minColWidth !== 'number' || !Number.isFinite(minColWidth) || minColWidth <= 0) {
      throw new TypeError('CRITICAL: opts.minColWidth must be a positive finite number.');
    }
    if (typeof gap !== 'number' || !Number.isFinite(gap) || gap < 0) {
      throw new TypeError('CRITICAL: opts.gap must be a non-negative finite number.');
    }
    if (contentWidth <= minColWidth) return 1;
    return Math.max(1, Math.floor((contentWidth + gap) / (minColWidth + gap)));
  }

  /**
   * Places items using fixed column assignments (from a previous layout) and recomputes
   * vertical `top` offsets and total container height.
   * @param {Array<{ id: string, height: number }>} items
   * @param {number} columnCount
   * @param {number} gap
   * @param {Record<string, number>} columnById
   * @returns {{ placements: Array<{ id: string, col: number, top: number, height: number }>, columnById: Record<string, number>, totalHeight: number }}
   */
  function placeInAssignedColumns(items, columnCount, gap, columnById) {
    const colHeights = new Array(columnCount).fill(0);
    const placements = [];
    const nextColumnById = {};

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const col = columnById[item.id];
      const top = colHeights[col];
      placements.push({ id: item.id, col, top, height: item.height });
      nextColumnById[item.id] = col;
      colHeights[col] = top + item.height + gap;
    }

    const totalHeight = items.length === 0
      ? 0
      : Math.max(0, ...colHeights.map((h) => (h > 0 ? h - gap : 0)));

    return { placements, columnById: nextColumnById, totalHeight };
  }

  /**
   * Computes greedy shortest-column masonry placements for ordered card items.
   * When `opts.prevPlacement` is provided with matching `columnCount` and `orderIds`,
   * existing column assignments are preserved unless re-packing saves at least
   * `opts.minSavingsPx` (default `36`px) of total height.
   *
   * @param {Array<{ id: string, height: number }>} items
   * @param {number} columnCount
   * @param {number} [gap=12]
   * @param {object} [opts={}]
   * @param {object|null} [opts.prevPlacement=null]
   * @param {number} [opts.minSavingsPx=36]
   * @returns {{ placements: Array<{ id: string, col: number, top: number, height: number }>, columnById: Record<string, number>, orderIds: Array<string>, columnCount: number, totalHeight: number, recolumnized: boolean }}
   */
  function computeGreedyMasonry(items, columnCount, gap = DEFAULT_GAP_PX, opts = {}) {
    if (!Array.isArray(items)) {
      throw new TypeError('CRITICAL: items must be an Array.');
    }
    if (typeof columnCount !== 'number' || !Number.isInteger(columnCount) || columnCount < 1) {
      throw new TypeError('CRITICAL: columnCount must be a positive integer.');
    }
    if (typeof gap !== 'number' || !Number.isFinite(gap) || gap < 0) {
      throw new TypeError('CRITICAL: gap must be a non-negative finite number.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const minSavingsPx = opts.minSavingsPx !== undefined ? opts.minSavingsPx : DEFAULT_MIN_SAVINGS_PX;
    if (typeof minSavingsPx !== 'number' || !Number.isFinite(minSavingsPx) || minSavingsPx < 0) {
      throw new TypeError('CRITICAL: opts.minSavingsPx must be a non-negative finite number.');
    }

    const normalized = items.map((item, idx) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new TypeError(`CRITICAL: items[${idx}] must be a non-null plain object.`);
      }
      if (typeof item.id !== 'string' || !item.id.trim()) {
        throw new TypeError(`CRITICAL: items[${idx}].id must be a non-empty string.`);
      }
      if (typeof item.height !== 'number' || !Number.isFinite(item.height) || item.height < 0) {
        throw new TypeError(`CRITICAL: items[${idx}].height must be a non-negative finite number.`);
      }
      return { id: item.id, height: item.height };
    });

    const orderIds = normalized.map((item) => item.id);
    const colHeights = new Array(columnCount).fill(0);
    const greedyPlacements = [];
    const greedyColumnById = {};

    for (let i = 0; i < normalized.length; i += 1) {
      const item = normalized[i];
      let bestCol = 0;
      for (let c = 1; c < columnCount; c += 1) {
        if (colHeights[c] < colHeights[bestCol]) {
          bestCol = c;
        }
      }
      const top = colHeights[bestCol];
      greedyPlacements.push({ id: item.id, col: bestCol, top, height: item.height });
      greedyColumnById[item.id] = bestCol;
      colHeights[bestCol] = top + item.height + gap;
    }

    const greedyTotalHeight = normalized.length === 0
      ? 0
      : Math.max(0, ...colHeights.map((h) => (h > 0 ? h - gap : 0)));

    const prev = opts.prevPlacement;
    const canComparePrev = Boolean(
      prev &&
      typeof prev === 'object' &&
      prev.columnCount === columnCount &&
      Array.isArray(prev.orderIds) &&
      prev.orderIds.length === orderIds.length &&
      prev.orderIds.every((id, idx) => id === orderIds[idx]) &&
      prev.columnById &&
      typeof prev.columnById === 'object' &&
      orderIds.every((id) => {
        const col = prev.columnById[id];
        return Number.isInteger(col) && col >= 0 && col < columnCount;
      })
    );

    if (canComparePrev) {
      const kept = placeInAssignedColumns(normalized, columnCount, gap, prev.columnById);
      const savings = kept.totalHeight - greedyTotalHeight;
      if (savings < minSavingsPx) {
        return {
          placements: kept.placements,
          columnById: kept.columnById,
          orderIds,
          columnCount,
          totalHeight: kept.totalHeight,
          recolumnized: false
        };
      }
    }

    return {
      placements: greedyPlacements,
      columnById: greedyColumnById,
      orderIds,
      columnCount,
      totalHeight: greedyTotalHeight,
      recolumnized: true
    };
  }

  function clearCardMasonryStyles(card) {
    if (!card || !card.style) return;
    card.style.left = '';
    card.style.top = '';
    card.style.width = '';
  }

  function measureCardHeight(card, resizeEntry = null) {
    const rectHeight = typeof card.getBoundingClientRect === 'function' ? card.getBoundingClientRect().height : 0;
    const offsetH = (typeof card.offsetHeight === 'number' && card.offsetHeight > 0) ? card.offsetHeight : 0;
    let height = offsetH > 0 ? offsetH : rectHeight;
    if (height <= 0 && resizeEntry) {
      if (Array.isArray(resizeEntry.borderBoxSize) && resizeEntry.borderBoxSize[0] && typeof resizeEntry.borderBoxSize[0].blockSize === 'number') {
        height = resizeEntry.borderBoxSize[0].blockSize;
      } else if (resizeEntry.contentRect && typeof resizeEntry.contentRect.height === 'number') {
        height = resizeEntry.contentRect.height;
      }
    }
    return Number.isFinite(height) && height >= 0 ? height : 0;
  }

  /**
   * Disconnects and removes any active ResizeObserver bound to `gridEl`.
   * @param {HTMLElement} gridEl
   * @returns {boolean} True if an observer was disconnected
   */
  function disconnectCardGridObserver(gridEl) {
    if (!gridEl || typeof gridEl !== 'object') {
      throw new TypeError('CRITICAL: gridEl must be a valid DOM element.');
    }
    const existing = gridObserverCache.get(gridEl);
    if (!existing) return false;
    if (existing.observer && typeof existing.observer.disconnect === 'function') {
      existing.observer.disconnect();
    }
    existing.observedCards.clear();
    existing.lastCardHeights.clear();
    gridObserverCache.delete(gridEl);
    return true;
  }

  function resolveResizeObserverCtor(opts) {
    if (opts && opts.ResizeObserver !== undefined) {
      return typeof opts.ResizeObserver === 'function' ? opts.ResizeObserver : null;
    }
    if (typeof root.ResizeObserver === 'function') return root.ResizeObserver;
    if (typeof ResizeObserver === 'function') return ResizeObserver;
    return null;
  }

  function syncGridResizeObserver(gridEl, cards, clientWidth, items, opts) {
    if (opts.observe === false) {
      disconnectCardGridObserver(gridEl);
      return;
    }
    const ResizeObserverCtor = resolveResizeObserverCtor(opts);
    if (typeof ResizeObserverCtor !== 'function') {
      return;
    }

    let obsState = gridObserverCache.get(gridEl);
    if (!obsState || obsState.Ctor !== ResizeObserverCtor) {
      disconnectCardGridObserver(gridEl);
      const created = {
        Ctor: ResizeObserverCtor,
        observer: null,
        observingGrid: false,
        observedCards: new Set(),
        lastCardHeights: new Map(),
        lastClientWidth: clientWidth,
        isLayingOut: false,
        opts: null
      };
      created.observer = new ResizeObserverCtor((entries) => {
        const current = gridObserverCache.get(gridEl);
        if (!current || current.isLayingOut) return;
        if (gridEl.isConnected === false) {
          disconnectCardGridObserver(gridEl);
          return;
        }
        if (gridEl.classList && typeof gridEl.classList.contains === 'function' && !gridEl.classList.contains('is-masonry')) {
          return;
        }
        if (current.opts && typeof current.opts.shouldRelayout === 'function' && !current.opts.shouldRelayout(gridEl)) {
          return;
        }

        let needsRelayout = false;
        const entryList = Array.isArray(entries) ? entries : [];
        for (let i = 0; i < entryList.length; i += 1) {
          const entry = entryList[i];
          const target = entry && entry.target;
          if (!target) continue;
          if (target === gridEl) {
            const nextWidth = typeof gridEl.clientWidth === 'number' ? gridEl.clientWidth : 0;
            if (nextWidth > 0 && Math.abs(nextWidth - current.lastClientWidth) >= RESIZE_EPSILON_PX) {
              needsRelayout = true;
              break;
            }
          } else if (current.lastCardHeights.has(target)) {
            const prevHeight = current.lastCardHeights.get(target);
            const nextHeight = measureCardHeight(target, entry);
            if (Math.abs(nextHeight - prevHeight) >= RESIZE_EPSILON_PX) {
              needsRelayout = true;
              break;
            }
          }
        }

        if (needsRelayout) {
          layoutCardGrid(gridEl, current.opts || {});
        }
      });
      gridObserverCache.set(gridEl, created);
      obsState = created;
    }

    obsState.lastClientWidth = clientWidth;
    const savedOpts = { ...opts };
    delete savedOpts.forceRecolumnize;
    obsState.opts = savedOpts;

    obsState.lastCardHeights.clear();
    const nextCardSet = new Set();
    for (let i = 0; i < cards.length; i += 1) {
      const card = cards[i];
      nextCardSet.add(card);
      obsState.lastCardHeights.set(card, items[i].height);
    }

    if (obsState.observer && typeof obsState.observer.observe === 'function') {
      if (!obsState.observingGrid) {
        obsState.observer.observe(gridEl);
        obsState.observingGrid = true;
      }
      if (typeof obsState.observer.unobserve === 'function') {
        for (const prevCard of obsState.observedCards) {
          if (!nextCardSet.has(prevCard)) {
            obsState.observer.unobserve(prevCard);
            obsState.observedCards.delete(prevCard);
          }
        }
      } else {
        for (const prevCard of obsState.observedCards) {
          if (!nextCardSet.has(prevCard)) {
            obsState.observedCards.delete(prevCard);
          }
        }
      }
      for (let i = 0; i < cards.length; i += 1) {
        const card = cards[i];
        if (!obsState.observedCards.has(card)) {
          obsState.observer.observe(card);
          obsState.observedCards.add(card);
        }
      }
    }
  }

  function getCardItemId(card, idx) {
    if (card && typeof card.getAttribute === 'function') {
      const id = card.getAttribute('data-session-id') || card.getAttribute('data-id');
      if (id && id.trim()) return id.trim();
    }
    return `__card_${idx}`;
  }

  function readBoxMetrics(gridEl) {
    const win = gridEl.ownerDocument && gridEl.ownerDocument.defaultView
      ? gridEl.ownerDocument.defaultView
      : (typeof window !== 'undefined' ? window : null);
    if (win && typeof win.getComputedStyle === 'function') {
      const cs = win.getComputedStyle(gridEl);
      const parsePx = (val, fallback) => {
        const parsed = parseFloat(val);
        return Number.isFinite(parsed) ? parsed : fallback;
      };
      return {
        paddingLeft: parsePx(cs.paddingLeft, DEFAULT_PADDING_PX),
        paddingRight: parsePx(cs.paddingRight, DEFAULT_PADDING_PX),
        paddingTop: parsePx(cs.paddingTop, DEFAULT_PADDING_PX),
        paddingBottom: parsePx(cs.paddingBottom, DEFAULT_PADDING_PX),
        borderTop: parsePx(cs.borderTopWidth, 1),
        borderBottom: parsePx(cs.borderBottomWidth, 1),
        gap: parsePx(cs.columnGap || cs.gap, DEFAULT_GAP_PX)
      };
    }
    return {
      paddingLeft: DEFAULT_PADDING_PX,
      paddingRight: DEFAULT_PADDING_PX,
      paddingTop: DEFAULT_PADDING_PX,
      paddingBottom: DEFAULT_PADDING_PX,
      borderTop: 1,
      borderBottom: 1,
      gap: DEFAULT_GAP_PX
    };
  }

  /**
   * Measures and positions cards inside a `.card-grid` DOM element using greedy
   * shortest-column masonry when `columnCount >= 2`, or restores native single-column
   * flow when `columnCount === 1` or the grid is empty.
   * @param {HTMLElement} gridEl
   * @param {object} [opts={}]
   * @returns {object|null}
   */
  function layoutCardGrid(gridEl, opts = {}) {
    if (!gridEl || typeof gridEl !== 'object' || !gridEl.style) {
      throw new TypeError('CRITICAL: gridEl must be a valid DOM element with a style object.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    if (opts.shouldRelayout !== undefined && typeof opts.shouldRelayout !== 'function') {
      throw new TypeError('CRITICAL: opts.shouldRelayout must be a function when provided.');
    }

    const activeObserverState = gridObserverCache.get(gridEl);
    if (activeObserverState) {
      activeObserverState.isLayingOut = true;
    }

    try {
      const clientWidth = typeof gridEl.clientWidth === 'number' ? gridEl.clientWidth : 0;
      if (clientWidth <= 0) {
        return null;
      }

      const cards = Array.from(gridEl.children || []).filter((el) => el && el.style);
      const metrics = readBoxMetrics(gridEl);
      const gap = opts.gap !== undefined ? opts.gap : metrics.gap;
      const contentWidth = Math.max(0, clientWidth - metrics.paddingLeft - metrics.paddingRight);
      const minColWidth = opts.minColWidth !== undefined ? opts.minColWidth : DEFAULT_MIN_COL_WIDTH_PX;
      const columnCount = computeColumnCount(contentWidth, {
        minColWidth,
        gap
      });
      const maxColWidth = opts.maxColWidth !== undefined
        ? opts.maxColWidth
        : Math.round(minColWidth * DEFAULT_MAX_COL_WIDTH_FACTOR * 100) / 100;
      if (typeof maxColWidth !== 'number' || !Number.isFinite(maxColWidth) || maxColWidth <= 0) {
        throw new TypeError('CRITICAL: opts.maxColWidth must be a positive finite number.');
      }
      if (maxColWidth < minColWidth) {
        throw new RangeError('CRITICAL: opts.maxColWidth must be >= minColWidth.');
      }

      if (columnCount <= 1 || cards.length === 0) {
        if (gridEl.classList && typeof gridEl.classList.remove === 'function') {
          gridEl.classList.remove('is-masonry');
        }
        gridEl.style.height = '';
        for (let i = 0; i < cards.length; i += 1) {
          clearCardMasonryStyles(cards[i]);
        }
        gridPlacementCache.delete(gridEl);
        disconnectCardGridObserver(gridEl);
        return {
          placements: [],
          columnById: {},
          orderIds: cards.map((c, idx) => getCardItemId(c, idx)),
          columnCount,
          totalHeight: 0,
          recolumnized: false
        };
      }

      const rawColWidth = (contentWidth - gap * (columnCount - 1)) / columnCount;
      const colWidth = Math.min(rawColWidth, maxColWidth);
      if (gridEl.classList && typeof gridEl.classList.add === 'function') {
        gridEl.classList.add('is-masonry');
      }

      // Apply target column width before measuring heights so text wrapping matches final layout.
      for (let i = 0; i < cards.length; i += 1) {
        cards[i].style.width = `${colWidth}px`;
      }

      const items = cards.map((card, idx) => ({
        id: getCardItemId(card, idx),
        height: measureCardHeight(card)
      }));

      const prevPlacement = opts.forceRecolumnize ? null : (gridPlacementCache.get(gridEl) || null);
      const result = computeGreedyMasonry(items, columnCount, gap, {
        prevPlacement,
        minSavingsPx: opts.minSavingsPx
      });

      for (let i = 0; i < result.placements.length; i += 1) {
        const placement = result.placements[i];
        const card = cards[i];
        card.style.left = `${metrics.paddingLeft + placement.col * (colWidth + gap)}px`;
        card.style.top = `${metrics.paddingTop + placement.top}px`;
      }

      const outerHeight = metrics.paddingTop + metrics.paddingBottom + metrics.borderTop + metrics.borderBottom + result.totalHeight;
      gridEl.style.height = `${outerHeight}px`;
      gridPlacementCache.set(gridEl, {
        columnCount: result.columnCount,
        orderIds: result.orderIds,
        columnById: result.columnById
      });
      syncGridResizeObserver(gridEl, cards, clientWidth, items, opts);

      return result;
    } finally {
      if (activeObserverState) {
        activeObserverState.isLayingOut = false;
      }
    }
  }

  /**
   * Lays out all `.card-grid` containers in `doc`.
   * @param {Document} doc
   * @param {object} [opts={}]
   * @returns {number} Number of grids laid out
   */
  function layoutAllCardGrids(doc, opts = {}) {
    if (!doc || typeof doc.querySelectorAll !== 'function') {
      throw new TypeError('CRITICAL: doc must be a valid DOM Document with querySelectorAll.');
    }
    const grids = doc.querySelectorAll('.card-grid');
    let count = 0;
    for (let i = 0; i < grids.length; i += 1) {
      const res = layoutCardGrid(grids[i], opts);
      if (res !== null) count += 1;
    }
    return count;
  }

  root.SolonyMasonry = {
    DEFAULT_MIN_COL_WIDTH_PX,
    DEFAULT_MAX_COL_WIDTH_FACTOR,
    DEFAULT_MAX_COL_WIDTH_PX,
    DEFAULT_GAP_PX,
    DEFAULT_MIN_SAVINGS_PX,
    computeColumnCount,
    computeGreedyMasonry,
    layoutCardGrid,
    layoutAllCardGrids,
    disconnectCardGridObserver
  };
})();
