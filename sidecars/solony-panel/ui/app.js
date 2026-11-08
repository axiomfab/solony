(function () {
  let currentState = null;
  let selectedAtomics = new Set();
  let scratchExpanded = true;
  let activeModalAction = null;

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
    if (body) {
      opts.body = JSON.stringify(body);
    }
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
      main.innerHTML = `<div class="card">Error loading Solony state: ${escapeHtml(err.message)}</div>`;
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatRelativeTime(isoStr) {
    if (!isoStr) return '';
    const date = new Date(isoStr);
    if (Number.isNaN(date.getTime())) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    if (diffSec < 60) return 'just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    return `${diffDays}d ago`;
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

  function render() {
    const main = document.getElementById('main-content');
    const badge = document.getElementById('mode-badge');
    const headerTitle = document.getElementById('header-title');

    if (!currentState) return;
    badge.textContent = currentState.mode;

    if (currentState.mode === 'UNINITIALIZED') {
      headerTitle.textContent = currentState.suggestedName || 'Solony';
      main.innerHTML = `
        <div class="card">
          <h3 class="card-title">Uninitialized Repository</h3>
          <div class="meta-row">Root: ${escapeHtml(currentState.canonicalRoot)}</div>
          <p style="font-size:12px;color:var(--text-muted)">
            Choose how Solony should track this directory:
          </p>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
            <button class="btn btn-primary" id="btn-init-ws">[ Activate Solony Workspace ]</button>
            <button class="btn" id="btn-init-prog">[ Initialize as Program HQ ]</button>
          </div>
        </div>
      `;
      document.getElementById('btn-init-ws').onclick = () => {
        openModal(
          'Activate Solony Workspace',
          `<div class="form-group"><label>Workspace Name</label><input id="inp-ws-name" value="${escapeHtml(currentState.suggestedName)}" /></div>
           <div class="form-group"><label>Description</label><input id="inp-ws-desc" placeholder="Core repository description..." /></div>`,
          async () => {
            const name = document.getElementById('inp-ws-name').value;
            const description = document.getElementById('inp-ws-desc').value;
            currentState = await apiCall('/api/init-workspace', 'POST', { name, description });
            closeModal();
            render();
          }
        );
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
      renderProgramView(main, headerTitle);
      return;
    }

    renderWorkspaceView(main, headerTitle);
  }

  function renderProgramView(main, headerTitle) {
    const prog = currentState.program;
    headerTitle.textContent = prog.name;
    const wsCards = (currentState.workspaces || []).map((w) => {
      if (!w.reachable) {
        return `<div class="card"><div class="card-title">${escapeHtml(w.workspaceId)} (Unreachable)</div><div class="meta-row">${escapeHtml(w.path)}</div></div>`;
      }
      const b = w.board;
      return `
        <div class="card">
          <div class="card-header">
            <span class="card-title">${escapeHtml(b.workspace.name)}</span>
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
        <div class="section-header"><h4 class="section-title">Objective</h4></div>
        <div class="card">${escapeHtml(prog.objective || 'No objective set.')}</div>
      </div>
      <div>
        <div class="section-header"><h4 class="section-title">Enrolled Workspaces</h4></div>
        ${wsCards || '<div class="card">No workspaces enrolled in program.json yet.</div>'}
      </div>
    `;
  }

  function renderWorkspaceView(main, headerTitle) {
    const ws = currentState.workspace;
    headerTitle.textContent = ws.name;

    const roadmapHtml = (ws.roadmap || []).map((r) => `
      <div class="card">
        <div class="card-header">
          <div>
            <span class="badge">${escapeHtml(r.id)}</span>
            <strong class="card-title" style="margin-left:6px">${escapeHtml(r.title)}</strong>
          </div>
          <span class="badge ${r.status === 'SHIPPED' ? 'badge-green' : ''}">${escapeHtml(r.status)}</span>
        </div>
        <div class="meta-row">
          ${r.targetDate ? `<span>📅 ${escapeHtml(r.targetDate)}</span>` : ''}
          ${r.timeframe ? `<span>⏳ ${escapeHtml(r.timeframe)}</span>` : ''}
          <span>Progress: ${r.progress?.percent || 0}%</span>
          <span>Linked: ${(r.activeClusters?.length || 0) + (r.activeAtomicProjects?.length || 0)}</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${r.progress?.percent || 0}%"></div></div>
        <div style="margin-top:8px;display:flex;gap:6px">
          <button class="btn" data-new-sess-roadmap="${escapeHtml(r.id)}" data-roadmap-title="${escapeHtml(r.title)}">+ New Session</button>
        </div>
      </div>
    `).join('');

    const clustersHtml = (currentState.clusters || []).map((c) => `
      <div class="card">
        <div class="card-header">
          <div>
            <span class="badge badge-purple">CLUSTER</span>
            <strong class="card-title" style="margin-left:6px">${escapeHtml(c.title)}</strong>
          </div>
          <span>${c.progress?.percent || 0}%</span>
        </div>
        <div class="meta-row">
          <span>ID: ${escapeHtml(c.clusterId)}</span>
          ${c.roadmapItemId ? `<span>Milestone: ${escapeHtml(c.roadmapItemId)}</span>` : ''}
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${c.progress?.percent || 0}%"></div></div>
        <div class="bundled-list">
          ${(c.sessions || []).map((s) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
              <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">⚡ ${escapeHtml(s.annotationTitle || s.title || s.summary || s.conversationId.slice(0, 8))} ${s.issue ? `(${escapeHtml(s.issue)})` : ''}</span>
              <div style="display:flex;gap:4px">
                <button class="btn" data-open-chat="${escapeHtml(s.conversationId)}">Open</button>
                <button class="btn" data-nudge="${escapeHtml(s.conversationId)}">Nudge</button>
                <button class="btn" data-unbundle="${escapeHtml(s.conversationId)}" data-cluster="${escapeHtml(c.clusterId)}">Unbundle</button>
              </div>
            </div>
          `).join('') || '<span style="font-size:11px;color:var(--text-muted)">No bundled sessions</span>'}
        </div>
      </div>
    `).join('');

    const atomicsHtml = (currentState.atomicProjects || []).map((a) => `
      <div class="card">
        <div class="card-header">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" class="atomic-check" value="${escapeHtml(a.conversationId)}" ${selectedAtomics.has(a.conversationId) ? 'checked' : ''}/>
            <span class="badge">ATOMIC</span>
            <strong class="card-title">${escapeHtml(a.title || a.annotationTitle || a.summary || a.conversationId.slice(0, 8))}</strong>
          </label>
          <span>${a.progress?.percent || 0}%</span>
        </div>
        <div class="meta-row">
          <span>🌿 ${escapeHtml(a.git?.branch || 'main')}</span>
          ${a.issue ? `<span>🎯 ${escapeHtml(a.issue)}</span>` : ''}
          ${a.roadmapItemId ? `<span>🗺️ ${escapeHtml(a.roadmapItemId)}</span>` : ''}
          <span><code>${escapeHtml(a.conversationId.slice(0, 8))}</code></span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${a.progress?.percent || 0}%"></div></div>
        <div style="margin-top:8px;display:flex;gap:6px">
          <button class="btn" data-open-chat="${escapeHtml(a.conversationId)}">Open Chat</button>
          <button class="btn" data-nudge="${escapeHtml(a.conversationId)}">Nudge / Sync</button>
        </div>
      </div>
    `).join('');

    const scratchList = currentState.scratchSessions || [];
    const scratchHtml = scratchExpanded
      ? scratchList.map((s) => {
          const label = s.annotationTitle || s.summary || s.title || `Session ${s.conversationId.slice(0, 8)}`;
          const relTime = formatRelativeTime(s.updatedAt);
          return `
            <div class="scratch-item">
              <div class="scratch-info">
                <div class="scratch-summary">
                  ${s.pinned ? '<span title="Pinned Conversation">📌 </span>' : ''}${escapeHtml(label)}
                </div>
                <div class="meta-row" style="margin-top:2px">
                  <span>🌿 ${escapeHtml(s.git?.branch || 'main')}</span>
                  ${s.artifactCount ? `<span>📄 ${s.artifactCount} artifact${s.artifactCount === 1 ? '' : 's'}</span>` : ''}
                  ${relTime ? `<span>🕒 ${escapeHtml(relTime)}</span>` : ''}
                  <span><code>#${escapeHtml(s.conversationId.slice(0, 8))}</code></span>
                </div>
              </div>
              <div class="scratch-actions">
                <button class="btn" data-open-chat="${escapeHtml(s.conversationId)}" title="Open this session in Antigravity">Open</button>
                <button class="btn btn-primary" data-elevate="${escapeHtml(s.conversationId)}" data-summary="${escapeHtml(label)}">[ Elevate ]</button>
              </div>
            </div>
          `;
        }).join('')
      : '';

    main.innerHTML = `
      <div>
        <div class="section-header">
          <h4 class="section-title">1. Workspace Roadmap</h4>
          <button class="btn btn-primary" id="btn-add-roadmap">+ Milestone</button>
        </div>
        ${roadmapHtml || '<div class="card">No roadmap milestones yet. Click + Milestone to add one.</div>'}
      </div>
      <div>
        <div class="section-header">
          <h4 class="section-title">2. Active Work Board</h4>
          <button class="btn btn-primary" id="btn-bundle-selected">[ Bundle Selected (${selectedAtomics.size}) ]</button>
        </div>
        ${clustersHtml}
        ${atomicsHtml}
        ${(!clustersHtml && !atomicsHtml) ? '<div class="card">No active Cluster or Atomic projects.</div>' : ''}
      </div>
      <div class="scratch-tray">
        <div class="section-header" style="margin-bottom:0">
          <h4 class="section-title">3. Scratch Tray (${scratchList.length})</h4>
          <button class="btn btn-ghost" id="btn-toggle-scratch">${scratchExpanded ? 'Hide' : 'Show'}</button>
        </div>
        ${scratchExpanded ? `<div style="margin-top:6px">${scratchHtml || 'No scratch sessions.'}</div>` : ''}
      </div>
    `;

    bindWorkspaceEvents();
  }

  function bindWorkspaceEvents() {
    const addRoadmapBtn = document.getElementById('btn-add-roadmap');
    if (addRoadmapBtn) {
      addRoadmapBtn.onclick = () => {
        openModal(
          'Add Roadmap Milestone',
          `<div class="form-group"><label>ID (e.g. R1)</label><input id="inp-rm-id" placeholder="R1" /></div>
           <div class="form-group"><label>Title</label><input id="inp-rm-title" placeholder="WebGPU Rendering Pipeline" /></div>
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

    document.querySelectorAll('.atomic-check').forEach((chk) => {
      chk.onchange = (e) => {
        if (e.target.checked) selectedAtomics.add(e.target.value);
        else selectedAtomics.delete(e.target.value);
        render();
      };
    });

    const bundleBtn = document.getElementById('btn-bundle-selected');
    if (bundleBtn) {
      bundleBtn.onclick = () => {
        openModal(
          'Bundle into Cluster Project',
          `<div class="form-group"><label>Cluster ID</label><input id="inp-cl-id" placeholder="webgpu-migration" /></div>
           <div class="form-group"><label>Title</label><input id="inp-cl-title" placeholder="WebGPU Pipeline Migration" /></div>
           <div class="form-group"><label>Roadmap Milestone ID (optional)</label><input id="inp-cl-rm" placeholder="R2" /></div>`,
          async () => {
            const clusterId = document.getElementById('inp-cl-id').value;
            const title = document.getElementById('inp-cl-title').value;
            const roadmapItemId = document.getElementById('inp-cl-rm').value || null;
            currentState = await apiCall('/api/bundle', 'POST', {
              clusterId,
              title,
              roadmapItemId,
              sessionIds: Array.from(selectedAtomics)
            });
            selectedAtomics.clear();
            closeModal();
            render();
          }
        );
      };
    }

    const toggleScratch = document.getElementById('btn-toggle-scratch');
    if (toggleScratch) {
      toggleScratch.onclick = () => {
        scratchExpanded = !scratchExpanded;
        render();
      };
    }

    document.querySelectorAll('[data-open-chat]').forEach((btn) => {
      btn.onclick = () => {
        const convId = btn.getAttribute('data-open-chat');
        if (window.sidecar && window.sidecar.ui && typeof window.sidecar.ui.toggleConversation === 'function') {
          window.sidecar.ui.toggleConversation(convId);
        }
      };
    });

    document.querySelectorAll('[data-elevate]').forEach((btn) => {
      btn.onclick = () => {
        const conversationId = btn.getAttribute('data-elevate');
        const defaultTitle = btn.getAttribute('data-summary') || '';
        openModal(
          'Elevate to Atomic Project',
          `<div class="form-group"><label>Project Title</label><input id="inp-el-title" value="${escapeHtml(defaultTitle)}" /></div>
           <div class="form-group"><label>Issue / Ticket (optional)</label><input id="inp-el-issue" placeholder="#42" /></div>
           <div class="form-group"><label>Roadmap Milestone ID (optional)</label><input id="inp-el-rm" placeholder="R1" /></div>`,
          async () => {
            const title = document.getElementById('inp-el-title').value;
            const issue = document.getElementById('inp-el-issue').value || null;
            const roadmapItemId = document.getElementById('inp-el-rm').value || null;
            currentState = await apiCall('/api/elevate', 'POST', {
              conversationId,
              title,
              issue,
              roadmapItemId
            });
            closeModal();
            render();
          }
        );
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

    document.querySelectorAll('[data-nudge]').forEach((btn) => {
      btn.onclick = async () => {
        const convId = btn.getAttribute('data-nudge');
        if (window.sidecar && window.sidecar.agent) {
          await window.sidecar.agent.sendMessage('Please sync your progress and task.md for Solony.', convId);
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
