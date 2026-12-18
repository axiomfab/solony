(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  /**
   * Destroys all active SortableJS instances and returns an empty array.
   * @param {Array<{ destroy: Function }>} instances
   * @returns {Array<object>}
   */
  function destroySortables(instances) {
    if (!Array.isArray(instances)) {
      throw new TypeError('CRITICAL: instances must be an Array.');
    }
    for (const inst of instances) {
      if (inst && typeof inst.destroy === 'function') {
        inst.destroy();
      }
    }
    return [];
  }

  /**
   * Initializes SortableJS drag-and-drop zones for the Active Board and Scratch Tray.
   * @param {object} opts
   * @returns {Array<object>}
   */
  function initWorkspaceDragAndDrop(opts) {
    if (!opts || typeof opts !== 'object') {
      throw new TypeError('CRITICAL: opts must be a non-null object.');
    }
    const { doc, Sortable, state, apiCall, onStateChange, onDragStateChange, onManualReorder } = opts;
    if (!doc || typeof doc.getElementById !== 'function') {
      throw new TypeError('CRITICAL: opts.doc must be a valid DOM document object.');
    }
    if (!state || typeof state !== 'object') {
      throw new TypeError('CRITICAL: opts.state must be a non-null workspace state object.');
    }
    if (typeof apiCall !== 'function' || typeof onStateChange !== 'function' || typeof onDragStateChange !== 'function') {
      throw new TypeError('CRITICAL: apiCall, onStateChange, and onDragStateChange must be functions.');
    }
    if (onManualReorder !== undefined && onManualReorder !== null && typeof onManualReorder !== 'function') {
      throw new TypeError('CRITICAL: opts.onManualReorder must be a function or undefined.');
    }
    if (!Sortable || typeof Sortable.create !== 'function') {
      return [];
    }

    const setWorkerDraggingClass = (dragging) => {
      const panel = doc.getElementById('tab-panel-workers');
      if (panel && panel.classList) {
        if (dragging) panel.classList.add('is-worker-dragging');
        else panel.classList.remove('is-worker-dragging');
      }
    };

    const created = [];
    const commonSortableOpts = {
      group: 'solony-projects',
      animation: 150,
      forceFallback: true,
      fallbackOnBody: true,
      fallbackTolerance: 3,
      filter: 'button, a',
      preventOnFilter: false,
      ghostClass: 'sortable-ghost',
      chosenClass: 'sortable-chosen',
      onStart: () => { onDragStateChange(true); },
      onEnd: () => {
        setWorkerDraggingClass(false);
        onDragStateChange(false);
      }
    };

    const activeGrid = doc.getElementById('active-board-grid');
    const scratchGrid = doc.getElementById('scratch-tray-grid');

    if (activeGrid) {
      created.push(Sortable.create(activeGrid, {
        ...commonSortableOpts,
        draggable: '.session-card',
        onStart: () => {
          setWorkerDraggingClass(true);
          onDragStateChange(true);
        },
        onAdd: async (evt) => {
          setWorkerDraggingClass(false);
          const sessionId = evt.item.getAttribute('data-session-id');
          if (!sessionId) return;
          let nextState = await apiCall('/api/elevate', 'POST', { conversationId: sessionId });
          const orderedIds = Array.from(activeGrid.children)
            .map((el) => el.getAttribute('data-session-id'))
            .filter(Boolean);
          if (orderedIds.length > 0) {
            nextState = await apiCall('/api/reorder-cards', 'POST', { targetTier: 'ATOMIC', orderedIds });
          }
          if (typeof onManualReorder === 'function') onManualReorder();
          onStateChange(nextState);
        },
        onUpdate: async () => {
          const orderedIds = Array.from(activeGrid.children)
            .map((el) => el.getAttribute('data-session-id'))
            .filter(Boolean);
          if (orderedIds.length > 0) {
            const nextState = await apiCall('/api/reorder-cards', 'POST', { targetTier: 'ATOMIC', orderedIds });
            if (typeof onManualReorder === 'function') onManualReorder();
            onStateChange(nextState);
          }
        }
      }));
    }

    if (scratchGrid) {
      created.push(Sortable.create(scratchGrid, {
        ...commonSortableOpts,
        draggable: '.session-card',
        onAdd: async (evt) => {
          setWorkerDraggingClass(false);
          const sessionId = evt.item.getAttribute('data-session-id');
          if (!sessionId) return;
          let nextState = await apiCall('/api/demote', 'POST', { conversationId: sessionId });
          const isCollapsed = (typeof scratchGrid.getAttribute === 'function' && scratchGrid.getAttribute('data-collapsed') === 'true')
            || Boolean(scratchGrid.classList && typeof scratchGrid.classList.contains === 'function' && scratchGrid.classList.contains('is-collapsed'));
          if (!isCollapsed) {
            const orderedIds = Array.from(scratchGrid.children)
              .map((el) => el.getAttribute('data-session-id'))
              .filter(Boolean);
            if (orderedIds.length > 0) {
              nextState = await apiCall('/api/reorder-cards', 'POST', { targetTier: 'SCRATCH', orderedIds });
            }
          }
          if (typeof onManualReorder === 'function') onManualReorder();
          onStateChange(nextState);
        },
        onUpdate: async () => {
          const orderedIds = Array.from(scratchGrid.children)
            .map((el) => el.getAttribute('data-session-id'))
            .filter(Boolean);
          if (orderedIds.length > 0) {
            const nextState = await apiCall('/api/reorder-cards', 'POST', { targetTier: 'SCRATCH', orderedIds });
            if (typeof onManualReorder === 'function') onManualReorder();
            onStateChange(nextState);
          }
        }
      }));
    }

    return created;
  }

  /**
   * Initializes SortableJS drag-and-drop reordering for Program Portfolio workspace sections.
   * @param {object} opts
   * @returns {Array<object>}
   */
  function initProgramDragAndDrop(opts) {
    if (!opts || typeof opts !== 'object') {
      throw new TypeError('CRITICAL: opts must be a non-null object.');
    }
    const { doc, Sortable, state, apiCall, onStateChange, onDragStateChange } = opts;
    if (!doc || typeof doc.getElementById !== 'function') {
      throw new TypeError('CRITICAL: opts.doc must be a valid DOM document object.');
    }
    if (!state || typeof state !== 'object') {
      throw new TypeError('CRITICAL: opts.state must be a non-null program state object.');
    }
    if (typeof apiCall !== 'function' || typeof onStateChange !== 'function' || typeof onDragStateChange !== 'function') {
      throw new TypeError('CRITICAL: apiCall, onStateChange, and onDragStateChange must be functions.');
    }
    if (!Sortable || typeof Sortable.create !== 'function') {
      return [];
    }

    const listEl = doc.getElementById('program-workspaces-list');
    if (!listEl) {
      return [];
    }

    const instance = Sortable.create(listEl, {
      animation: 150,
      forceFallback: true,
      fallbackOnBody: true,
      fallbackTolerance: 3,
      draggable: '.program-ws-section',
      handle: '.program-ws-drag-handle',
      filter: 'button, a, [data-overflow-wrap]',
      preventOnFilter: false,
      ghostClass: 'sortable-ghost',
      chosenClass: 'sortable-chosen',
      onStart: () => { onDragStateChange(true); },
      onEnd: () => { onDragStateChange(false); },
      onUpdate: async () => {
        const orderedIds = Array.from(listEl.children || [])
          .map((el) => (el && typeof el.getAttribute === 'function' ? el.getAttribute('data-program-ws-section') : null))
          .filter(Boolean);
        if (orderedIds.length > 0) {
          const nextState = await apiCall('/api/reorder-workspaces', 'POST', { orderedIds });
          onStateChange(nextState);
        }
      }
    });

    return [instance];
  }

  root.SolonyDragDrop = {
    destroySortables,
    initWorkspaceDragAndDrop,
    initProgramDragAndDrop
  };
})();
