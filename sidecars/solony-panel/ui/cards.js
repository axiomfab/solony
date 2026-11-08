(function () {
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
    const opts = [`<option value="">🗺️ No Milestone</option>`];
    for (const item of roadmap || []) {
      const sel = item.id === selectedId ? 'selected' : '';
      opts.push(`<option value="${escapeHtml(item.id)}" ${sel}>🗺️ ${escapeHtml(item.id)}: ${escapeHtml(item.title)}</option>`);
    }
    return opts.join('');
  }

  function renderRoadmapCard(r) {
    const linkedCount = (r.activeClusters?.length || 0) + (r.activeAtomicProjects?.length || 0);
    return `
      <div class="project-card" style="cursor:default">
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

  function renderClusterCard(c, roadmap) {
    const memberHtml = (c.sessions || []).map((s) => {
      const label = s.title || s.annotationTitle || s.summary || s.conversationId.slice(0, 8);
      return `
        <div class="bundled-mini-card" data-session-id="${escapeHtml(s.conversationId)}" data-from-cluster="${escapeHtml(c.clusterId)}">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">
            <span class="drag-handle" title="Drag out to unbundle or down to Scratch">⠿</span>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500">${escapeHtml(label)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:4px">
            <button class="btn" data-open-chat="${escapeHtml(s.conversationId)}">Open</button>
            <button class="btn btn-ghost" data-unbundle="${escapeHtml(s.conversationId)}" data-cluster="${escapeHtml(c.clusterId)}" title="Unbundle">✕</button>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="project-card cluster-card" data-cluster-card="${escapeHtml(c.clusterId)}" style="cursor:default">
        <div class="card-header">
          <div style="display:flex;align-items:center;gap:6px;flex:1;min-width:0">
            <span class="badge badge-purple">CLUSTER</span>
            <div class="inline-title" contenteditable="true" data-cluster-title="${escapeHtml(c.clusterId)}" title="Click to edit Cluster title">${escapeHtml(c.title)}</div>
          </div>
          <strong>${c.progress?.percent || 0}%</strong>
        </div>

        <div class="inline-controls-row">
          <span class="inline-pill">
            <select class="inline-select" data-cluster-roadmap="${escapeHtml(c.clusterId)}">
              ${buildRoadmapOptions(roadmap, c.roadmapItemId)}
            </select>
          </span>
          <span class="inline-pill"><code>${escapeHtml(c.clusterId)}</code></span>
        </div>

        <div class="progress-track"><div class="progress-fill" style="width:${c.progress?.percent || 0}%"></div></div>

        <div class="cluster-dropzone" data-cluster-dropzone="${escapeHtml(c.clusterId)}">
          ${memberHtml}
        </div>
      </div>
    `;
  }

  function renderSessionCard(s, roadmap, isScratch) {
    const label = s.title || s.annotationTitle || s.summary || `Session ${s.conversationId.slice(0, 8)}`;
    const relTime = formatRelativeTime(s.updatedAt);
    const tierBadge = isScratch
      ? `<span class="badge badge-amber">SCRATCH</span>`
      : `<span class="badge">ATOMIC</span>`;

    return `
      <div class="project-card session-card" data-session-id="${escapeHtml(s.conversationId)}" data-tier="${isScratch ? 'SCRATCH' : 'ATOMIC'}">
        <div class="card-header">
          <div style="display:flex;align-items:flex-start;gap:7px;flex:1;min-width:0">
            <span class="drag-handle" title="Drag up/down to promote, demote, or drop into a Cluster">⠿</span>
            ${tierBadge}
            <div class="inline-title" contenteditable="true" data-inline-title="${escapeHtml(s.conversationId)}" title="Click to edit title inline">${s.pinned ? '📌 ' : ''}${escapeHtml(label)}</div>
          </div>
          ${!isScratch ? `<strong style="font-size:11px;color:var(--text-muted)">${s.progress?.percent || 0}%</strong>` : ''}
        </div>

        <div class="inline-controls-row">
          <span class="inline-pill" title="Link Roadmap Milestone">
            <select class="inline-select" data-inline-roadmap="${escapeHtml(s.conversationId)}">
              ${buildRoadmapOptions(roadmap, s.roadmapItemId)}
            </select>
          </span>
          <span class="inline-pill" title="Set Issue / Ticket ID">
            🎯 <input class="inline-input" data-inline-issue="${escapeHtml(s.conversationId)}" value="${escapeHtml(s.issue || '')}" placeholder="#issue" />
          </span>
          <span class="inline-pill">🌿 ${escapeHtml(s.git?.branch || 'main')}</span>
          ${s.artifactCount ? `<span class="inline-pill">📄 ${s.artifactCount}</span>` : ''}
        </div>

        ${!isScratch ? `<div class="progress-track"><div class="progress-fill" style="width:${s.progress?.percent || 0}%"></div></div>` : ''}

        <div class="meta-row">
          <span>
            ${relTime ? `🕒 ${escapeHtml(relTime)} • ` : ''}<code>#${escapeHtml(s.conversationId.slice(0, 8))}</code>
          </span>
          <div style="display:flex;gap:5px">
            <button class="btn" data-open-chat="${escapeHtml(s.conversationId)}">Open</button>
            ${isScratch
              ? `<button class="btn btn-primary" data-quick-promote="${escapeHtml(s.conversationId)}" title="Promote to Active Work Board">↑ Promote</button>`
              : `<button class="btn btn-ghost" data-quick-demote="${escapeHtml(s.conversationId)}" title="Demote to Scratch Tray">↓ Scratch</button>`
            }
          </div>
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
