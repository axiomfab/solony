(function () {
  const EDIT_SVG = `<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
  const CHAT_SVG = `<svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
  const LOADER_HTML = `<span class="working-spinner" title="Agent is actively working..."></span>`;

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

  function buildRoadmapOptions(roadmap, selectedId) {
    const opts = [`<option value="">No Milestone</option>`];
    for (const item of roadmap || []) {
      const sel = item.id === selectedId ? 'selected' : '';
      opts.push(`<option value="${escapeHtml(item.id)}" ${sel}>${escapeHtml(item.id)}: ${escapeHtml(item.title)}</option>`);
    }
    return opts.join('');
  }

  function renderRoadmapCard(r) {
    const linkedCount = (r.activeClusters?.length || 0) + (r.activeAtomicProjects?.length || 0);
    return `
      <div class="project-card">
        <div class="card-header">
          <div>
            <span class="badge">${escapeHtml(r.id)}</span>
            <strong style="margin-left:6px;font-size:13.5px">${escapeHtml(r.title)}</strong>
          </div>
          <span class="badge ${r.status === 'SHIPPED' ? 'badge-green' : ''}">${escapeHtml(r.status)}</span>
        </div>
        <div class="meta-row">
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${r.targetDate ? `<span>📅 ${escapeHtml(r.targetDate)}</span>` : ''}
            ${r.timeframe ? `<span>⏳ ${escapeHtml(r.timeframe)}</span>` : ''}
            <span>Linked: ${linkedCount}</span>
          </div>
          <strong>${r.progress?.percent || 0}%</strong>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${r.progress?.percent || 0}%"></div></div>
        <div style="display:flex;justify-content:flex-end">
          <button class="btn" data-new-sess-roadmap="${escapeHtml(r.id)}" data-roadmap-title="${escapeHtml(r.title)}">+ New Session</button>
        </div>
      </div>
    `;
  }

  function renderClusterCard(c, roadmap, isEditing) {
    const memberHtml = (c.sessions || []).map((s) => {
      const label = s.title || s.annotationTitle || s.summary || s.conversationId.slice(0, 8);
      return `
        <div class="bundled-mini-card ${s.isWorking ? 'is-working' : ''}" data-session-id="${escapeHtml(s.conversationId)}" data-from-cluster="${escapeHtml(c.clusterId)}">
          <span style="display:flex;align-items:center;gap:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;flex:1">
            ${s.isWorking ? LOADER_HTML : ''}${escapeHtml(label)}
          </span>
          <div class="card-top-actions">
            <button class="icon-btn" data-open-chat="${escapeHtml(s.conversationId)}" title="Open conversation">${CHAT_SVG}</button>
            <button class="icon-btn" data-unbundle="${escapeHtml(s.conversationId)}" data-cluster="${escapeHtml(c.clusterId)}" title="Unbundle from Cluster">✕</button>
          </div>
        </div>
      `;
    }).join('');

    const editDrawer = isEditing
      ? `
        <div class="card-edit-panel">
          <div class="edit-row">
            <label>Cluster Title</label>
            <input class="edit-input" data-cluster-title="${escapeHtml(c.clusterId)}" value="${escapeHtml(c.title)}" />
          </div>
          <div class="edit-row">
            <label>Roadmap Milestone</label>
            <select class="edit-select" data-cluster-roadmap="${escapeHtml(c.clusterId)}">
              ${buildRoadmapOptions(roadmap, c.roadmapItemId)}
            </select>
          </div>
        </div>
      `
      : '';

    return `
      <div class="project-card cluster-card ${c.isWorking ? 'is-working' : ''}" data-cluster-card="${escapeHtml(c.clusterId)}">
        <div class="card-header">
          <div style="display:flex;align-items:center;gap:6px;flex:1;min-width:0">
            ${c.isWorking ? LOADER_HTML : ''}
            <span class="badge badge-purple">CLUSTER</span>
            <div class="card-title-text">${escapeHtml(c.title)}</div>
          </div>
          <div class="card-top-actions">
            <button class="icon-btn ${isEditing ? 'active' : ''}" data-toggle-edit="cluster:${escapeHtml(c.clusterId)}" title="Edit Cluster details">${EDIT_SVG}</button>
          </div>
        </div>

        ${editDrawer}

        <div class="inline-controls-row">
          ${c.roadmapItemId ? `<span class="inline-pill">🗺️ ${escapeHtml(c.roadmapItemId)}</span>` : ''}
          <span class="inline-pill"><code>${escapeHtml(c.clusterId)}</code></span>
          <span class="inline-pill">${c.progress?.percent || 0}%</span>
        </div>

        <div class="progress-track"><div class="progress-fill" style="width:${c.progress?.percent || 0}%"></div></div>

        <div class="cluster-dropzone" data-cluster-dropzone="${escapeHtml(c.clusterId)}">
          ${memberHtml}
        </div>
      </div>
    `;
  }

  function renderSessionCard(s, roadmap, isScratch, isEditing) {
    const label = s.title || s.annotationTitle || s.summary || `Session ${s.conversationId.slice(0, 8)}`;
    const relTime = formatRelativeTime(s.updatedAt);

    const editDrawer = isEditing
      ? `
        <div class="card-edit-panel">
          <div class="edit-row">
            <label>Project Title</label>
            <input class="edit-input" data-inline-title="${escapeHtml(s.conversationId)}" value="${escapeHtml(label)}" />
          </div>
          <div class="edit-row">
            <label>Roadmap Milestone</label>
            <select class="edit-select" data-inline-roadmap="${escapeHtml(s.conversationId)}">
              ${buildRoadmapOptions(roadmap, s.roadmapItemId)}
            </select>
          </div>
          <div class="edit-row">
            <label>Issue / Ticket ID</label>
            <input class="edit-input" data-inline-issue="${escapeHtml(s.conversationId)}" value="${escapeHtml(s.issue || '')}" placeholder="#42" />
          </div>
        </div>
      `
      : '';

    return `
      <div class="project-card session-card ${s.isWorking ? 'is-working' : ''}" data-session-id="${escapeHtml(s.conversationId)}" data-tier="${isScratch ? 'SCRATCH' : 'ATOMIC'}">
        <div class="card-header">
          <div class="card-title-text" style="display:flex;align-items:center;gap:6px">
            ${s.isWorking ? LOADER_HTML : ''}${s.pinned ? '📌 ' : ''}<span>${escapeHtml(label)}</span>
          </div>
          <div class="card-top-actions">
            <button class="icon-btn ${isEditing ? 'active' : ''}" data-toggle-edit="${escapeHtml(s.conversationId)}" title="Edit project details">${EDIT_SVG}</button>
            <button class="icon-btn" data-open-chat="${escapeHtml(s.conversationId)}" title="Open conversation">${CHAT_SVG}</button>
          </div>
        </div>

        ${editDrawer}

        <div class="inline-controls-row">
          ${s.roadmapItemId ? `<span class="inline-pill">🗺️ ${escapeHtml(s.roadmapItemId)}</span>` : ''}
          ${s.issue ? `<span class="inline-pill">🎯 ${escapeHtml(s.issue)}</span>` : ''}
          <span class="inline-pill">🌿 ${escapeHtml(s.git?.branch || 'main')}</span>
          ${s.artifactCount ? `<span class="inline-pill">📄 ${s.artifactCount}</span>` : ''}
        </div>

        ${!isScratch ? `<div class="progress-track"><div class="progress-fill" style="width:${s.progress?.percent || 0}%"></div></div>` : ''}

        <div class="meta-row">
          <span>
            ${relTime ? `🕒 ${escapeHtml(relTime)} • ` : ''}<code>#${escapeHtml(s.conversationId.slice(0, 8))}</code>
          </span>
          ${!isScratch ? `<span>${s.progress?.percent || 0}%</span>` : ''}
        </div>
      </div>
    `;
  }

  window.SolonyCards = {
    escapeHtml,
    renderRoadmapCard,
    renderClusterCard,
    renderSessionCard
  };
})();
