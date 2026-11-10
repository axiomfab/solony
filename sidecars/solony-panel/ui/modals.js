(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  const FALLBACK_AGY_MODELS = [
    { id: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
    { id: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)' },
    { id: 'gemini-4-argon-low', label: 'Gemini 4 Argon (Low)' },
    { id: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
    { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
    { id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' },
    { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
    { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
    { id: 'claude-opus-5-5-max', label: 'Claude Opus 5.5 (Max)' },
    { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
    { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
    { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
    { id: 'claude-sonnet-5-5-max', label: 'Claude Sonnet 5.5 (Max)' },
    { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
    { id: 'openai/gpt-oss-120b-maas', label: 'GPT-OSS 120B (Medium)' }
  ];

  function assertDocument(doc) {
    if (!doc || typeof doc.getElementById !== 'function') {
      throw new TypeError('CRITICAL: A valid document object with getElementById is required.');
    }
  }

  function openModal(doc, title, html, onConfirm) {
    assertDocument(doc);
    if (typeof title !== 'string' || !title.trim()) {
      throw new TypeError('CRITICAL: Modal title must be a non-empty string.');
    }
    if (typeof html !== 'string') {
      throw new TypeError('CRITICAL: Modal html must be a string.');
    }
    if (typeof onConfirm !== 'function') {
      throw new TypeError('CRITICAL: Modal onConfirm must be a function.');
    }

    const titleEl = doc.getElementById('modal-title');
    const bodyEl = doc.getElementById('modal-body');
    const overlayEl = doc.getElementById('modal-overlay');
    if (!titleEl || !bodyEl || !overlayEl) {
      throw new Error('CRITICAL: Modal DOM elements (#modal-title, #modal-body, #modal-overlay) are missing.');
    }

    titleEl.textContent = title;
    bodyEl.innerHTML = html;
    overlayEl.classList.remove('hidden');

    if (typeof doc.querySelector === 'function') {
      const firstInput = doc.querySelector('#modal-body input, #modal-body select');
      if (firstInput && typeof firstInput.focus === 'function') {
        firstInput.focus();
      }
    }
    return onConfirm;
  }

  function closeModal(doc) {
    assertDocument(doc);
    const overlayEl = doc.getElementById('modal-overlay');
    if (!overlayEl) {
      throw new Error('CRITICAL: Modal overlay element (#modal-overlay) is missing.');
    }
    overlayEl.classList.add('hidden');
    return null;
  }

  function buildAddMilestoneForm(nextNum) {
    if (typeof nextNum !== 'number' || !Number.isInteger(nextNum) || nextNum < 1) {
      throw new TypeError('CRITICAL: nextNum must be a positive integer.');
    }
    return `<div class="form-group"><label>ID</label><input id="inp-rm-id" value="R${nextNum}" /></div>
            <div class="form-group"><label>Title</label><input id="inp-rm-title" placeholder="Milestone title" /></div>
            <div class="form-group"><label>Target Date / Window</label><input id="inp-rm-date" placeholder="2026-12-31 or Q4 2026" /></div>`;
  }

  function buildClusterForm(params) {
    if (!params || typeof params !== 'object') {
      throw new TypeError('CRITICAL: params must be a non-null object.');
    }
    if (typeof params.title !== 'string' || typeof params.roadmapOptionsHtml !== 'string') {
      throw new TypeError('CRITICAL: params.title and params.roadmapOptionsHtml must be strings.');
    }
    const idField = params.includeIdField
      ? `<div class="form-group"><label>Cluster ID</label><input id="inp-cl-id" value="${params.clusterId || ''}" /></div>`
      : '';
    return `${idField}
            <div class="form-group"><label>Cluster Title</label><input id="inp-cl-title" value="${params.title}" /></div>
            <div class="form-group"><label>Roadmap Milestone</label><select id="inp-cl-rm">${params.roadmapOptionsHtml}</select></div>`;
  }

  function buildEditSessionForm(params) {
    if (!params || typeof params !== 'object') {
      throw new TypeError('CRITICAL: params must be a non-null object.');
    }
    if (typeof params.title !== 'string' || typeof params.issue !== 'string' || typeof params.roadmapOptionsHtml !== 'string') {
      throw new TypeError('CRITICAL: title, issue, and roadmapOptionsHtml must be strings.');
    }
    if (typeof params.progressPercent !== 'number' || Number.isNaN(params.progressPercent)) {
      throw new TypeError('CRITICAL: progressPercent must be a valid number.');
    }
    return `<div class="form-group"><label>Project Title</label><input id="inp-ed-title" value="${params.title}" /></div>
            <div class="form-group"><label>Roadmap Milestone</label><select id="inp-ed-rm">${params.roadmapOptionsHtml}</select></div>
            <div class="form-group"><label>Issue / Ticket ID</label><input id="inp-ed-issue" value="${params.issue}" placeholder="#42" /></div>
            <div class="form-group"><label>Progress (%)</label><input id="inp-ed-prog" type="number" min="0" max="100" value="${params.progressPercent}" /></div>`;
  }

  function buildModelOptionsHtml(availableModels, activeModelId) {
    const models = (Array.isArray(availableModels) && availableModels.length > 0)
      ? availableModels
      : FALLBACK_AGY_MODELS;
    const selectedId = (typeof activeModelId === 'string' && activeModelId.trim())
      ? activeModelId.trim()
      : models[0].id;
    const itemsHtml = models.map((m) => {
      const sel = m.id === selectedId ? ' selected' : '';
      return `<option value="${m.id}"${sel}>${m.label}</option>`;
    }).join('');
    const defaultSel = selectedId === 'default' ? ' selected' : '';
    return `${itemsHtml}<option value="default"${defaultSel}>Workspace Default</option>`;
  }

  function buildLaunchWorkerForm(params) {
    if (!params || typeof params !== 'object') {
      throw new TypeError('CRITICAL: params must be a non-null object.');
    }
    if (typeof params.title !== 'string' || typeof params.roadmapOptionsHtml !== 'string') {
      throw new TypeError('CRITICAL: title and roadmapOptionsHtml must be strings.');
    }

    const modelOptionsHtml = typeof params.modelOptionsHtml === 'string'
      ? params.modelOptionsHtml
      : buildModelOptionsHtml(params.availableModels, params.activeModelId);

    return `
      <div class="form-group">
        <label>Roadmap Milestone / Sub-task</label>
        <select id="inp-lw-rm">${params.roadmapOptionsHtml}</select>
      </div>
      <div class="form-group">
        <label>Worker Session Title / Focus</label>
        <input id="inp-lw-title" value="${params.title}" placeholder="Worker session title" />
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div class="form-group" style="min-width:0">
          <label>Execution Mode</label>
          <select id="inp-lw-mode">
            <option value="standard" selected>Standard Execution</option>
            <option value="plan">Plan First (/plan)</option>
            <option value="goal">Autonomous Goal (/goal)</option>
            <option value="boost">Deep Boost (/boost)</option>
          </select>
        </div>
        <div class="form-group" style="min-width:0">
          <label>Model</label>
          <select id="inp-lw-model">${modelOptionsHtml}</select>
        </div>
      </div>
      <div class="form-group">
        <label>Branch & Worktree Strategy</label>
        <select id="inp-lw-branch-strategy">
          <option value="isolated_worktree" selected>Dedicated Worktree (.solony/worktrees/)</option>
          <option value="current_branch">Current Branch (In-place)</option>
          <option value="custom_branch">Custom Feature Branch</option>
        </select>
      </div>
      <div class="form-group" id="grp-lw-custom-branch" style="display:none">
        <label>Custom Branch Name</label>
        <input id="inp-lw-custom-branch" placeholder="feat/my-custom-feature" />
      </div>
      <div class="form-group">
        <label>Additional Instructions (Optional)</label>
        <textarea id="inp-lw-instructions" rows="3" style="width:100%;box-sizing:border-box;resize:vertical;font-family:inherit;font-size:12px;padding:7px 9px" placeholder="Specific focus areas, test requirements, or constraints..."></textarea>
      </div>
    `;
  }

  function promptAddMilestone(ctx) {
    const { doc, roadmap, apiCall, onCompleted } = ctx;
    return openModal(doc, 'Add Roadmap Milestone', buildAddMilestoneForm((roadmap || []).length + 1), async () => {
      const id = doc.getElementById('inp-rm-id').value;
      const title = doc.getElementById('inp-rm-title').value;
      const targetDate = doc.getElementById('inp-rm-date').value;
      const nextState = await apiCall('/api/roadmap', 'POST', { id, title, status: 'IN_PROGRESS', targetDate });
      closeModal(doc);
      onCompleted(nextState);
    });
  }

  function promptCreateCluster(ctx) {
    const { doc, clustersCount, roadmap, buildRoadmapOptions, apiCall, onCompleted } = ctx;
    const idx = clustersCount + 1;
    return openModal(
      doc,
      'Create Cluster Project',
      buildClusterForm({ includeIdField: true, clusterId: `cluster-${idx}`, title: `Cluster Initiative ${idx}`, roadmapOptionsHtml: buildRoadmapOptions(roadmap, '') }),
      async () => {
        const clusterId = doc.getElementById('inp-cl-id').value.trim();
        const title = doc.getElementById('inp-cl-title').value.trim();
        const roadmapItemId = doc.getElementById('inp-cl-rm').value || null;
        if (!clusterId || !title) return;
        const nextState = await apiCall('/api/bundle', 'POST', { clusterId, title, roadmapItemId, sessionIds: [] });
        closeModal(doc);
        onCompleted(nextState);
      }
    );
  }

  function promptEditCluster(ctx) {
    const { doc, clusterObj, roadmap, escapeHtml, buildRoadmapOptions, apiCall, onCompleted } = ctx;
    return openModal(
      doc,
      'Edit Cluster Project',
      buildClusterForm({ includeIdField: false, title: escapeHtml(clusterObj.title), roadmapOptionsHtml: buildRoadmapOptions(roadmap, clusterObj.roadmapItemId) }),
      async () => {
        const title = doc.getElementById('inp-cl-title').value.trim();
        const roadmapItemId = doc.getElementById('inp-cl-rm').value || null;
        if (!title) return;
        const nextState = await apiCall('/api/bundle', 'POST', { clusterId: clusterObj.clusterId, title, roadmapItemId, sessionIds: [] });
        closeModal(doc);
        onCompleted(nextState);
      }
    );
  }

  function promptEditSession(ctx) {
    const { doc, sess, roadmap, escapeHtml, buildRoadmapOptions, apiCall, onCompleted } = ctx;
    const convId = sess.conversationId;
    const currentTitle = sess.title || sess.annotationTitle || sess.summary || `Session ${convId.slice(0, 8)}`;
    const currentPct = sess.progress?.percent ?? 0;
    return openModal(
      doc,
      'Edit Project Details',
      buildEditSessionForm({
        title: escapeHtml(currentTitle),
        roadmapOptionsHtml: buildRoadmapOptions(roadmap, sess.roadmapItemId),
        issue: escapeHtml(sess.issue || ''),
        progressPercent: currentPct
      }),
      async () => {
        const title = doc.getElementById('inp-ed-title').value.trim();
        const roadmapItemId = doc.getElementById('inp-ed-rm').value || null;
        const issue = doc.getElementById('inp-ed-issue').value.trim() || null;
        const rawPct = Number(doc.getElementById('inp-ed-prog').value);
        const progress = (!Number.isNaN(rawPct) && rawPct !== currentPct)
          ? { percent: Math.max(0, Math.min(100, Math.round(rawPct))), reason: sess.progress?.reason || '', source: 'USER_MANUAL', updatedAtMs: Date.now() }
          : undefined;
        const nextState = await apiCall('/api/session-update', 'POST', { conversationId: convId, title, roadmapItemId, issue, ...(progress ? { progress } : {}) });
        closeModal(doc);
        onCompleted(nextState);
      }
    );
  }

  function promptLaunchWorkerSession(ctx) {
    const { doc, roadmap, availableModels, activeModelId, preselectedMilestoneId, preselectedTitle, escapeHtml, buildRoadmapOptions, apiCall, onLaunchStart, onCompleted, onError } = ctx;
    const initialTitle = preselectedTitle ? escapeHtml(preselectedTitle) : '';
    const initialRmId = preselectedMilestoneId || '';

    const html = buildLaunchWorkerForm({
      title: initialTitle,
      roadmapOptionsHtml: buildRoadmapOptions(roadmap, initialRmId),
      availableModels,
      activeModelId
    });

    const confirmAction = openModal(doc, 'Launch Worker Session', html, async () => {
      const milestoneId = doc.getElementById('inp-lw-rm').value || null;
      const rawTitle = doc.getElementById('inp-lw-title').value.trim();
      const executionMode = doc.getElementById('inp-lw-mode').value;
      const model = doc.getElementById('inp-lw-model').value;
      const branchStrategy = doc.getElementById('inp-lw-branch-strategy').value;
      const customBranchEl = doc.getElementById('inp-lw-custom-branch');
      const customBranch = (branchStrategy === 'custom_branch' && customBranchEl)
        ? customBranchEl.value.trim()
        : null;
      const customInstructionsEl = doc.getElementById('inp-lw-instructions');
      const customInstructions = customInstructionsEl ? customInstructionsEl.value.trim() : '';

      const fallbackTitle = milestoneId ? `Milestone ${milestoneId} Execution` : 'New Worker Initiative';
      const title = rawTitle || fallbackTitle;

      closeModal(doc);
      if (typeof onLaunchStart === 'function') {
        onLaunchStart(milestoneId);
      }

      try {
        const prep = await apiCall('/api/prepare-launch', 'POST', {
          milestoneId,
          title,
          executionMode,
          model,
          branchStrategy,
          customBranch,
          customInstructions
        });

        if (typeof window !== 'undefined' && window.sidecar && window.sidecar.agent && typeof window.sidecar.agent.startConversation === 'function') {
          await window.sidecar.agent.startConversation(prep.prompt, prep.formattedTitle);
        }

        if (typeof onCompleted === 'function') {
          onCompleted(prep);
        }
      } catch (err) {
        if (typeof onError === 'function') {
          onError(err, milestoneId);
        } else {
          throw err;
        }
      }
    });

    const stratSelect = doc.getElementById('inp-lw-branch-strategy');
    const customGroup = doc.getElementById('grp-lw-custom-branch');
    if (stratSelect && customGroup) {
      stratSelect.onchange = () => {
        customGroup.style.display = stratSelect.value === 'custom_branch' ? 'block' : 'none';
      };
    }

    return confirmAction;
  }

  root.SolonyModals = {
    openModal,
    closeModal,
    buildAddMilestoneForm,
    buildClusterForm,
    buildEditSessionForm,
    buildModelOptionsHtml,
    buildLaunchWorkerForm,
    promptAddMilestone,
    promptCreateCluster,
    promptEditCluster,
    promptEditSession,
    promptLaunchWorkerSession
  };
})();
