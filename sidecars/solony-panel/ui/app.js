(function () {
  let currentState = null;
  let scratchExpanded = true;
  let activeModalAction = null;
  let sortableInstances = [];

  const { escapeHtml, renderRoadmapCard, renderClusterCard, renderSessionCard } = window.SolonyCards;

  async function getWorkspaceQuery() {
    if (window.sidecar && typeof window.sidecar.getWorkspaceUris === 'function') {
      const uris = await window.sidecar.getWorkspaceUris();
      if (uris && uris.length > 0) {
        return `?workspaceUri=${encodeURIComponent(uris[0])}`;
      }
    }
    return '';
  }

  async function apiCall(path, method, body) {
    const query = await getWorkspaceQuery();
    const fetchFn = (window.sidecar && window.sidecar.fetch)
      ? window.sidecar.fetch.bind(window.sidecar)
      : window.fetch;
    const opts = { method };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetchFn(path + query, opts);
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(errText || `HTTP ${res.status}`);
    }
    return res.json();
  }

  async function refresh() {
    const main = document.getElementById('main-content');
    try {
      currentState = await apiCall('/api/state', 'GET');
      render();
    } catch (err) {
      main.innerHTML = `<div class="project-card">Error loading Solony state: ${escapeHtml(err.message)}</div>`;
    }
  }

  function openModal(title, html, onConfirm) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = html;
    document.getElementById('modal-overlay').classList.remove('hidden');
    activeModalAction = onConfirm;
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
        currentState = await apiCall('/api/init-workspace', 'POST', {
          name: currentState.suggestedName,
          description: ''
        });
        render();
      };
      document.getElementById('btn-init-prog').onclick = async () => {
        currentState = await apiCall('/api/init-program', 'POST', {
          name: `${currentState.suggestedName} Portfolio`,
          objective: 'Cross-workspace program portfolio'
        });
        render();
      };
      return;
    }

    if (currentState.mode === 'PROGRAM') {
      const prog = currentState.program;
      headerTitle.textContent = prog.name;
      const wsCards = (currentState.workspaces || []).map((w) => {
        if (!w.reachable) {
          return `<div class="project-card"><strong>${escapeHtml(w.workspaceId)} (Unreachable)</strong><div class="meta-row">${escapeHtml(w.path)}</div></div>`;
        }
        const b = w.board;
        return `
          <div class="project-card">
            <div class="card-header">
              <strong>${escapeHtml(b.workspace.name)}</strong>
              <span class="badge">${escapeHtml(w.priority || 'P1')}</span>
            </div>
            <div class="meta-row">
              <span>Clusters: ${b.clusters.length}</span>
              <span>Atomic: ${b.atomicProjects.length}</span>
              <span>Milestones: ${b.workspace.roadmap.length}</span>
            </div>
          </div>
        `;
      }).join('');
      main.innerHTML = `
        <div>
          <div class="section-header"><h4 class="section-title">Enrolled Workspaces</h4></div>
          <div class="card-grid" data-empty-hint="No workspaces enrolled yet.">${wsCards}</div>
        </div>
      `;
      return;
    }

    renderWorkspaceView(main, headerTitle);
  }

  function renderWorkspaceView(main, headerTitle) {
    const ws = currentState.workspace;
    const roadmap = ws.roadmap || [];
    headerTitle.textContent = ws.name;

    const roadmapHtml = roadmap.map((r) => renderRoadmapCard(r)).join('');
    const clustersHtml = (currentState.clusters || []).map((c) => renderClusterCard(c, roadmap)).join('');
    const atomicsHtml = (currentState.atomicProjects || []).map((a) => renderSessionCard(a, roadmap, false)).join('');
    const scratchList = currentState.scratchSessions || [];
    const scratchHtml = scratchList.map((s) => renderSessionCard(s, roadmap, true)).join('');

    main.innerHTML = `
      <div>
        <div class="section-header">
          <h4 class="section-title">1. Workspace Roadmap (${roadmap.length})</h4>
          <button class="btn btn-primary" id="btn-add-roadmap">+ Milestone</button>
        </div>
        <div class="card-grid" data-empty-hint="No roadmap milestones yet. Click + Milestone to add one.">${roadmapHtml}</div>
      </div>

      <div>
        <div class="section-header">
          <div>
            <h4 class="section-title">2. Active Work Board</h4>
            <span class="section-hint">Drag Scratch cards here to promote to Atomic, or drop cards into a Cluster</span>
          </div>
          <button class="btn btn-primary" id="btn-new-cluster">+ New Cluster</button>
        </div>
        <div id="active-board-grid" class="card-grid" data-empty-hint="Drag any Scratch card up here to promote it to an Atomic Project.">
          ${clustersHtml}${atomicsHtml}
        </div>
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

    const activeGrid = document.getElementById('active-board-grid');
    const scratchGrid = document.getElementById('scratch-tray-grid');

    if (activeGrid) {
      sortableInstances.push(
        window.Sortable.create(activeGrid, {
          group: 'solony-projects',
          animation: 150,
          draggable: '.session-card, .bundled-mini-card',
          ghostClass: 'sortable-ghost',
          chosenClass: 'sortable-chosen',
          onAdd: async (evt) => {
            const sessionId = evt.item.getAttribute('data-session-id');
            const fromCluster = evt.item.getAttribute('data-from-cluster');
            if (!sessionId) return;
            if (fromCluster) {
              currentState = await apiCall('/api/unbundle', 'POST', { conversationId: sessionId, clusterId: fromCluster });
            } else {
              currentState = await apiCall('/api/elevate', 'POST', { conversationId: sessionId });
            }
            render();
          }
        })
      );
    }

    if (scratchGrid) {
      sortableInstances.push(
        window.Sortable.create(scratchGrid, {
          group: 'solony-projects',
          animation: 150,
          draggable: '.session-card, .bundled-mini-card',
          ghostClass: 'sortable-ghost',
          chosenClass: 'sortable-chosen',
          onAdd: async (evt) => {
            const sessionId = evt.item.getAttribute('data-session-id');
            const fromCluster = evt.item.getAttribute('data-from-cluster');
            if (!sessionId) return;
            currentState = await apiCall('/api/demote', 'POST', {
              conversationId: sessionId,
              clusterId: fromCluster || null
            });
            render();
          }
        })
      );
    }

    document.querySelectorAll('[data-cluster-dropzone]').forEach((zone) => {
      const clusterId = zone.getAttribute('data-cluster-dropzone');
      const clusterObj = (currentState.clusters || []).find((c) => c.clusterId === clusterId);
      sortableInstances.push(
        window.Sortable.create(zone, {
          group: 'solony-projects',
          animation: 150,
          draggable: '.bundled-mini-card, .session-card',
          ghostClass: 'sortable-ghost',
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
        })
      );
    });
  }

  function bindWorkspaceEvents() {
    const addRoadmapBtn = document.getElementById('btn-add-roadmap');
    if (addRoadmapBtn) {
      addRoadmapBtn.onclick = () => {
        const nextNum = ((currentState.workspace?.roadmap || []).length + 1);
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
      newClusterBtn.onclick = async () => {
        const idx = (currentState.clusters || []).length + 1;
        currentState = await apiCall('/api/bundle', 'POST', {
          clusterId: `cluster-${idx}`,
          title: `Cluster Initiative ${idx}`,
          sessionIds: []
        });
        render();
      };
    }

    const toggleScratch = document.getElementById('btn-toggle-scratch');
    if (toggleScratch) {
      toggleScratch.onclick = () => {
        scratchExpanded = !scratchExpanded;
        render();
      };
    }

    // Inline session title edit (saves on blur or Enter)
    document.querySelectorAll('[data-inline-title]').forEach((el) => {
      const convId = el.getAttribute('data-inline-title');
      el.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          el.blur();
        }
      };
      el.onblur = async () => {
        const cleanTitle = el.textContent.replace(/^📌\s*/, '').trim();
        if (!cleanTitle) return;
        currentState = await apiCall('/api/session-update', 'POST', { conversationId: convId, title: cleanTitle });
      };
    });

    // Inline cluster title edit
    document.querySelectorAll('[data-cluster-title]').forEach((el) => {
      const clusterId = el.getAttribute('data-cluster-title');
      el.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          el.blur();
        }
      };
      el.onblur = async () => {
        const cleanTitle = el.textContent.trim();
        if (!cleanTitle) return;
        currentState = await apiCall('/api/bundle', 'POST', { clusterId, title: cleanTitle, sessionIds: [] });
      };
    });

    // Inline session roadmap dropdown
    document.querySelectorAll('[data-inline-roadmap]').forEach((sel) => {
      sel.onchange = async () => {
        const convId = sel.getAttribute('data-inline-roadmap');
        currentState = await apiCall('/api/session-update', 'POST', {
          conversationId: convId,
          roadmapItemId: sel.value || null
        });
        render();
      };
    });

    // Inline cluster roadmap dropdown
    document.querySelectorAll('[data-cluster-roadmap]').forEach((sel) => {
      sel.onchange = async () => {
        const clusterId = sel.getAttribute('data-cluster-roadmap');
        const clusterObj = (currentState.clusters || []).find((c) => c.clusterId === clusterId);
        if (!clusterObj) return;
        currentState = await apiCall('/api/bundle', 'POST', {
          clusterId,
          title: clusterObj.title,
          roadmapItemId: sel.value || null,
          sessionIds: []
        });
        render();
      };
    });

    // Inline session issue tag input
    document.querySelectorAll('[data-inline-issue]').forEach((inp) => {
      const convId = inp.getAttribute('data-inline-issue');
      inp.onkeydown = (e) => {
        if (e.key === 'Enter') inp.blur();
      };
      inp.onblur = async () => {
        currentState = await apiCall('/api/session-update', 'POST', {
          conversationId: convId,
          issue: inp.value.trim() || null
        });
      };
    });

    // Quick 1-click promote / demote buttons (zero popup)
    document.querySelectorAll('[data-quick-promote]').forEach((btn) => {
      btn.onclick = async () => {
        const convId = btn.getAttribute('data-quick-promote');
        currentState = await apiCall('/api/elevate', 'POST', { conversationId: convId });
        render();
      };
    });

    document.querySelectorAll('[data-quick-demote]').forEach((btn) => {
      btn.onclick = async () => {
        const convId = btn.getAttribute('data-quick-demote');
        currentState = await apiCall('/api/demote', 'POST', { conversationId: convId });
        render();
      };
    });

    document.querySelectorAll('[data-unbundle]').forEach((btn) => {
      btn.onclick = async () => {
        const conversationId = btn.getAttribute('data-unbundle');
        const clusterId = btn.getAttribute('data-cluster');
        currentState = await apiCall('/api/unbundle', 'POST', { conversationId, clusterId });
        render();
      };
    });

    document.querySelectorAll('[data-open-chat]').forEach((btn) => {
      btn.onclick = () => {
        const convId = btn.getAttribute('data-open-chat');
        if (window.sidecar && window.sidecar.ui && typeof window.sidecar.ui.toggleConversation === 'function') {
          window.sidecar.ui.toggleConversation(convId);
        }
      };
    });

    document.querySelectorAll('[data-new-sess-roadmap]').forEach((btn) => {
      btn.onclick = async () => {
        const rmId = btn.getAttribute('data-new-sess-roadmap');
        const rmTitle = btn.getAttribute('data-roadmap-title');
        if (window.sidecar && window.sidecar.agent) {
          await window.sidecar.agent.startConversation(
            `Start an Atomic Project addressing Roadmap Milestone [${rmId}] ${rmTitle}.`,
            `${rmId}: ${rmTitle}`
          );
        }
      };
    });
  }

  document.getElementById('btn-refresh').onclick = refresh;
  document.getElementById('modal-cancel').onclick = closeModal;
  document.getElementById('modal-confirm').onclick = () => {
    if (typeof activeModalAction === 'function') activeModalAction();
  };

  if (window.sidecar && typeof window.sidecar.onWorkspaceChange === 'function') {
    window.sidecar.onWorkspaceChange(() => refresh());
  }

  refresh();
})();
