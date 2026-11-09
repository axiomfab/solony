(function () {
  let currentState = null;
  let scratchExpanded = true;
  let activeModalAction = null;
  let sortableInstances = [];
  let isDragging = false;
  let lastStateSignature = '';
  const expandedMilestones = new Set();
  const pendingRoadmapIds = new Map(); // rmId -> baseline linked count before click

  const { escapeHtml, buildRoadmapOptions, renderRoadmapRow, renderClusterCard, renderSessionCard } = window.SolonyCards;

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
    const res = await fetchFn(path + query, opts);
    if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);
    return res.json();
  }

  function countProjectsForMilestone(state, rmId) {
    if (!state) return 0;
    const all = [
      ...(state.atomicProjects || []),
      ...((state.clusters || []).flatMap((c) => c.sessions || []))
    ];
    return all.filter((s) => s.roadmapItemId === rmId).length;
  }

  async function refresh(silent) {
    const main = document.getElementById('main-content');
    try {
      const nextState = await apiCall('/api/state', 'GET');
      for (const [rmId, prevCount] of pendingRoadmapIds.entries()) {
        if (countProjectsForMilestone(nextState, rmId) > prevCount) {
          pendingRoadmapIds.delete(rmId);
        }
      }
      const nextSig = JSON.stringify(nextState) + '|' + [...pendingRoadmapIds.keys()].join(',');
      if (silent && nextSig === lastStateSignature) return;
      lastStateSignature = nextSig;
      currentState = nextState;
      render();
    } catch (err) {
      if (!silent) main.innerHTML = `<div class="project-card">Error loading Solony state: ${escapeHtml(err.message)}</div>`;
    }
  }

  function openModal(title, html, onConfirm) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = html;
    document.getElementById('modal-overlay').classList.remove('hidden');
    activeModalAction = onConfirm;
    const firstInput = document.querySelector('#modal-body input, #modal-body select');
    if (firstInput) firstInput.focus();
  }

  function closeModal() {
    document.getElementById('modal-overlay').classList.add('hidden');
    activeModalAction = null;
  }

  function destroySortables() {
    for (const inst of sortableInstances) {
      try { inst.destroy(); } catch { /* ignore */ }
    }
    sortableInstances = [];
  }

  function render() {
    destroySortables();
    const main = document.getElementById('main-content');
    const badge = document.getElementById('mode-badge');
    const headerTitle = document.getElementById('header-title');

    if (!currentState) return;
    badge.textContent = currentState.mode;

    if (currentState.mode === 'UNINITIALIZED') {
      headerTitle.textContent = currentState.suggestedName || 'Solony';
      main.innerHTML = `
        <div class="project-card" style="max-width:460px">
          <h3 style="margin:0;font-size:14px">Uninitialized Repository</h3>
          <div class="meta-row">Root: ${escapeHtml(currentState.canonicalRoot)}</div>
          <div style="display:flex;gap:8px;margin-top:8px">
            <button class="btn btn-primary" id="btn-init-ws">[ Activate Solony Workspace ]</button>
            <button class="btn" id="btn-init-prog">[ Initialize as Program HQ ]</button>
          </div>
        </div>
      `;
      document.getElementById('btn-init-ws').onclick = async () => {
        currentState = await apiCall('/api/init-workspace', 'POST', { name: currentState.suggestedName, description: '' });
        render();
      };
      document.getElementById('btn-init-prog').onclick = async () => {
        currentState = await apiCall('/api/init-program', 'POST', { name: `${currentState.suggestedName} Portfolio`, objective: 'Cross-workspace program portfolio' });
        render();
      };
      return;
    }

    if (currentState.mode === 'PROGRAM') {
      headerTitle.textContent = currentState.program.name;
      const wsCards = (currentState.workspaces || []).map((w) => {
        if (!w.reachable) return `<div class="project-card"><strong>${escapeHtml(w.workspaceId)} (Unreachable)</strong><div class="meta-row">${escapeHtml(w.path)}</div></div>`;
        const b = w.board;
        return `
          <div class="project-card">
            <div class="card-header"><strong>${escapeHtml(b.workspace.name)}</strong><span class="badge">${escapeHtml(w.priority || 'P1')}</span></div>
            <div class="meta-row"><span>Clusters: ${b.clusters.length}</span><span>Atomic: ${b.atomicProjects.length}</span><span>Milestones: ${b.workspace.roadmap.length}</span></div>
          </div>
        `;
      }).join('');
      main.innerHTML = `<div><div class="section-header"><h4 class="section-title">Enrolled Workspaces</h4></div><div class="card-grid" data-empty-hint="No workspaces enrolled yet.">${wsCards}</div></div>`;
      return;
    }

    renderWorkspaceView(main, headerTitle);
  }

  function renderWorkspaceView(main, headerTitle) {
    const ws = currentState.workspace;
    const roadmap = ws.roadmap || [];
    headerTitle.textContent = ws.name;

    const roadmapHtml = roadmap.map((r) => renderRoadmapRow(r, expandedMilestones.has(r.id), pendingRoadmapIds)).join('');
    const clustersHtml = (currentState.clusters || []).map((c) => renderClusterCard(c)).join('');
    const atomicsHtml = (currentState.atomicProjects || []).map((a) => renderSessionCard(a, false)).join('');
    const scratchList = currentState.scratchSessions || [];
    const scratchHtml = scratchList.map((s) => renderSessionCard(s, true)).join('');

    main.innerHTML = `
      <div>
        <div class="section-header">
          <div>
            <h4 class="section-title">1. Workspace Roadmap (${roadmap.length})</h4>
            <span class="section-hint">${escapeHtml(ws.roadmapFile || '.solony/ROADMAP.md')} • Click a milestone to expand sub-items</span>
          </div>
          <button class="btn btn-primary" id="btn-add-roadmap">+ Milestone</button>
        </div>
        <div class="roadmap-list" data-empty-hint="No roadmap milestones yet. Click + Milestone to add one.">${roadmapHtml}</div>
      </div>
      <div>
        <div class="section-header">
          <div>
            <h4 class="section-title">2. Active Work Board</h4>
            <span class="section-hint">Drag Scratch cards here to promote, or drop cards into a Cluster</span>
          </div>
          <button class="btn btn-primary" id="btn-new-cluster">+ New Cluster</button>
        </div>
        <div id="active-board-grid" class="card-grid" data-empty-hint="Drag any Scratch card up here to promote it to an Active Project.">${clustersHtml}${atomicsHtml}</div>
      </div>
      <div>
        <div class="section-header">
          <div>
            <h4 class="section-title">3. Scratch Tray (${scratchList.length})</h4>
            <span class="section-hint">Drag up to promote • Drag Active cards down here to demote</span>
          </div>
          <button class="btn btn-ghost" id="btn-toggle-scratch">${scratchExpanded ? 'Hide' : 'Show'}</button>
        </div>
        ${scratchExpanded ? `<div id="scratch-tray-grid" class="card-grid" data-empty-hint="No scratch sessions.">${scratchHtml}</div>` : ''}
      </div>
    `;

    bindWorkspaceEvents();
    initDragAndDrop();
  }

  function initDragAndDrop() {
    if (typeof window.Sortable !== 'function') return;

    const commonSortableOpts = {
      group: 'solony-projects',
      animation: 150,
      filter: 'button',
      preventOnFilter: false,
      ghostClass: 'sortable-ghost',
      chosenClass: 'sortable-chosen',
      onStart: () => { isDragging = true; },
      onEnd: () => { isDragging = false; }
    };

    const activeGrid = document.getElementById('active-board-grid');
    const scratchGrid = document.getElementById('scratch-tray-grid');

    if (activeGrid) {
      sortableInstances.push(window.Sortable.create(activeGrid, {
        ...commonSortableOpts,
        draggable: '.session-card, .bundled-mini-card',
        onAdd: async (evt) => {
          const sessionId = evt.item.getAttribute('data-session-id');
          const fromCluster = evt.item.getAttribute('data-from-cluster');
          if (!sessionId) return;
          currentState = fromCluster
            ? await apiCall('/api/unbundle', 'POST', { conversationId: sessionId, clusterId: fromCluster })
            : await apiCall('/api/elevate', 'POST', { conversationId: sessionId });
          render();
        }
      }));
    }

    if (scratchGrid) {
      sortableInstances.push(window.Sortable.create(scratchGrid, {
        ...commonSortableOpts,
        draggable: '.session-card, .bundled-mini-card',
        onAdd: async (evt) => {
          const sessionId = evt.item.getAttribute('data-session-id');
          const fromCluster = evt.item.getAttribute('data-from-cluster');
          if (!sessionId) return;
          currentState = await apiCall('/api/demote', 'POST', { conversationId: sessionId, clusterId: fromCluster || null });
          render();
        }
      }));
    }

    document.querySelectorAll('[data-cluster-dropzone]').forEach((zone) => {
      const clusterId = zone.getAttribute('data-cluster-dropzone');
      const clusterObj = (currentState.clusters || []).find((c) => c.clusterId === clusterId);
      sortableInstances.push(window.Sortable.create(zone, {
        ...commonSortableOpts,
        draggable: '.bundled-mini-card, .session-card',
        onAdd: async (evt) => {
          const sessionId = evt.item.getAttribute('data-session-id');
          if (!sessionId || !clusterObj) return;
          currentState = await apiCall('/api/bundle', 'POST', {
            clusterId: clusterObj.clusterId,
            title: clusterObj.title,
            roadmapItemId: clusterObj.roadmapItemId,
            sessionIds: [sessionId]
          });
          render();
        }
      }));
    });
  }

  function findSessionById(convId) {
    const all = [
      ...(currentState.atomicProjects || []),
      ...(currentState.scratchSessions || []),
      ...((currentState.clusters || []).flatMap((c) => c.sessions || []))
    ];
    return all.find((s) => s.conversationId === convId);
  }

  function bindWorkspaceEvents() {
    const roadmap = currentState.workspace?.roadmap || [];

    const addRoadmapBtn = document.getElementById('btn-add-roadmap');
    if (addRoadmapBtn) {
      addRoadmapBtn.onclick = () => {
        const nextNum = roadmap.length + 1;
        openModal(
          'Add Roadmap Milestone',
          `<div class="form-group"><label>ID</label><input id="inp-rm-id" value="R${nextNum}" /></div>
           <div class="form-group"><label>Title</label><input id="inp-rm-title" placeholder="Milestone title" /></div>
           <div class="form-group"><label>Target Date / Window</label><input id="inp-rm-date" placeholder="2026-12-31 or Q4 2026" /></div>`,
          async () => {
            const id = document.getElementById('inp-rm-id').value;
            const title = document.getElementById('inp-rm-title').value;
            const targetDate = document.getElementById('inp-rm-date').value;
            currentState = await apiCall('/api/roadmap', 'POST', { id, title, status: 'IN_PROGRESS', targetDate });
            closeModal();
            render();
          }
        );
      };
    }

    const newClusterBtn = document.getElementById('btn-new-cluster');
    if (newClusterBtn) {
      newClusterBtn.onclick = () => {
        const idx = (currentState.clusters || []).length + 1;
        openModal(
          'Create Cluster Project',
          `<div class="form-group"><label>Cluster ID</label><input id="inp-cl-id" value="cluster-${idx}" /></div>
           <div class="form-group"><label>Cluster Title</label><input id="inp-cl-title" value="Cluster Initiative ${idx}" /></div>
           <div class="form-group"><label>Roadmap Milestone</label><select id="inp-cl-rm">${buildRoadmapOptions(roadmap, '')}</select></div>`,
          async () => {
            const clusterId = document.getElementById('inp-cl-id').value.trim();
            const title = document.getElementById('inp-cl-title').value.trim();
            const roadmapItemId = document.getElementById('inp-cl-rm').value || null;
            if (!clusterId || !title) return;
            currentState = await apiCall('/api/bundle', 'POST', { clusterId, title, roadmapItemId, sessionIds: [] });
            closeModal();
            render();
          }
        );
      };
    }

    const toggleScratch = document.getElementById('btn-toggle-scratch');
    if (toggleScratch) {
      toggleScratch.onclick = () => { scratchExpanded = !scratchExpanded; render(); };
    }

    document.querySelectorAll('[data-edit-session]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const convId = btn.getAttribute('data-edit-session');
        const sess = findSessionById(convId);
        if (!sess) return;
        const currentTitle = sess.title || sess.annotationTitle || sess.summary || `Session ${convId.slice(0, 8)}`;
        const currentPct = sess.progress?.percent ?? 0;
        openModal(
          'Edit Project Details',
          `<div class="form-group"><label>Project Title</label><input id="inp-ed-title" value="${escapeHtml(currentTitle)}" /></div>
           <div class="form-group"><label>Roadmap Milestone</label><select id="inp-ed-rm">${buildRoadmapOptions(roadmap, sess.roadmapItemId)}</select></div>
           <div class="form-group"><label>Issue / Ticket ID</label><input id="inp-ed-issue" value="${escapeHtml(sess.issue || '')}" placeholder="#42" /></div>
           <div class="form-group"><label>Progress (%)</label><input id="inp-ed-prog" type="number" min="0" max="100" value="${currentPct}" /></div>`,
          async () => {
            const title = document.getElementById('inp-ed-title').value.trim();
            const roadmapItemId = document.getElementById('inp-ed-rm').value || null;
            const issue = document.getElementById('inp-ed-issue').value.trim() || null;
            const rawPct = Number(document.getElementById('inp-ed-prog').value);
            const progress = (!Number.isNaN(rawPct) && rawPct !== currentPct)
              ? { percent: Math.max(0, Math.min(100, Math.round(rawPct))), reason: sess.progress?.reason || '', source: 'USER_MANUAL', updatedAtMs: Date.now() }
              : undefined;
            currentState = await apiCall('/api/session-update', 'POST', { conversationId: convId, title, roadmapItemId, issue, ...(progress ? { progress } : {}) });
            closeModal();
            render();
          }
        );
      };
    });

    document.querySelectorAll('[data-edit-cluster]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const clusterId = btn.getAttribute('data-edit-cluster');
        const clusterObj = (currentState.clusters || []).find((c) => c.clusterId === clusterId);
        if (!clusterObj) return;
        openModal(
          'Edit Cluster Project',
          `<div class="form-group"><label>Cluster Title</label><input id="inp-cl-title" value="${escapeHtml(clusterObj.title)}" /></div>
           <div class="form-group"><label>Roadmap Milestone</label><select id="inp-cl-rm">${buildRoadmapOptions(roadmap, clusterObj.roadmapItemId)}</select></div>`,
          async () => {
            const title = document.getElementById('inp-cl-title').value.trim();
            const roadmapItemId = document.getElementById('inp-cl-rm').value || null;
            if (!title) return;
            currentState = await apiCall('/api/bundle', 'POST', { clusterId, title, roadmapItemId, sessionIds: [] });
            closeModal();
            render();
          }
        );
      };
    });

    document.querySelectorAll('[data-unbundle]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        currentState = await apiCall('/api/unbundle', 'POST', { conversationId: btn.getAttribute('data-unbundle'), clusterId: btn.getAttribute('data-cluster') });
        render();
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

    document.querySelectorAll('[data-expand-roadmap]').forEach((row) => {
      row.onclick = (e) => {
        if (e.target.closest('button')) return;
        const rmId = row.getAttribute('data-expand-roadmap');
        if (expandedMilestones.has(rmId)) expandedMilestones.delete(rmId);
        else expandedMilestones.add(rmId);
        render();
      };
    });

    document.querySelectorAll('[data-toggle-roadmap]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const rmId = btn.getAttribute('data-toggle-roadmap');
        const currentStatus = btn.getAttribute('data-current-status');
        const nextStatus = currentStatus === 'SHIPPED' ? 'PLANNED' : 'SHIPPED';
        currentState = await apiCall('/api/roadmap', 'POST', {
          id: rmId,
          title: rmId,
          status: nextStatus
        });
        render();
      };
    });

    document.querySelectorAll('[data-new-sess-roadmap]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const rmId = btn.getAttribute('data-new-sess-roadmap');
        const rmTitle = btn.getAttribute('data-roadmap-title');
        if (!rmId || pendingRoadmapIds.has(rmId)) return;

        pendingRoadmapIds.set(rmId, countProjectsForMilestone(currentState, rmId));
        render();

        try {
          if (window.sidecar && window.sidecar.agent) {
            await window.sidecar.agent.startConversation(
              `Start an Atomic Project addressing Roadmap Milestone [${rmId}] ${rmTitle}.`,
              `${rmId}: ${rmTitle}`
            );
          }
          // Poll rapidly so the card appears as soon as PreInvocation registers it
          for (const delay of [600, 1400, 2500, 4000]) {
            setTimeout(() => refresh(true), delay);
          }
          // Safety timeout in case conversation creation was cancelled
          setTimeout(() => {
            if (pendingRoadmapIds.has(rmId)) {
              pendingRoadmapIds.delete(rmId);
              render();
            }
          }, 15000);
        } catch {
          pendingRoadmapIds.delete(rmId);
          render();
        }
      };
    });
  }

  document.getElementById('btn-refresh').onclick = () => refresh(false);
  document.getElementById('modal-cancel').onclick = closeModal;
  document.getElementById('modal-confirm').onclick = () => { if (typeof activeModalAction === 'function') activeModalAction(); };
  document.getElementById('modal-overlay').onclick = (e) => {
    if (e.target && e.target.id === 'modal-overlay') closeModal();
  };

  if (window.sidecar && typeof window.sidecar.onWorkspaceChange === 'function') {
    window.sidecar.onWorkspaceChange(() => refresh(false));
  }

  setInterval(() => {
    if (!isDragging && !activeModalAction) {
      refresh(true);
    }
  }, 3000);

  refresh(false);
})();
