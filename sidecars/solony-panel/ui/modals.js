(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  const FALLBACK_AGY_MODELS = [
    { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
    { id: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)' },
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
    { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
    { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
    { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' },
    { id: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)' },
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

  function escapeAttrHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Unwraps JSON `{ error }` payloads and strips internal `CRITICAL:` prefixes from launch errors.
   * @param {Error|object|string} err
   * @returns {string}
   */
  function formatLaunchErrorMessage(err) {
    if (err === null || err === undefined || (typeof err !== 'string' && typeof err !== 'object')) {
      throw new TypeError('CRITICAL: err must be a non-empty string or Error/object.');
    }
    const raw = typeof err === 'string'
      ? err
      : (typeof err.error === 'string'
          ? err.error
          : (typeof err.message === 'string' ? err.message : ''));
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new TypeError('CRITICAL: err must contain a non-empty error message.');
    }
    let message = trimmed;
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
          message = parsed.error.trim();
        }
      } catch {
        // Fall back to trimmed raw text if not valid JSON
      }
    }
    return message.replace(/^CRITICAL:\s*/i, '');
  }

  function setModalSubmittingState(doc, isSubmitting, confirmLabel) {
    const confirmBtn = doc.getElementById('modal-confirm');
    const cancelBtn = doc.getElementById('modal-cancel');
    const cardEl = typeof doc.querySelector === 'function' ? doc.querySelector('.modal-card') : null;
    if (confirmBtn) {
      confirmBtn.disabled = Boolean(isSubmitting);
      if (typeof confirmLabel === 'string') {
        confirmBtn.textContent = confirmLabel;
      }
    }
    if (cancelBtn) {
      cancelBtn.disabled = Boolean(isSubmitting);
    }
    if (cardEl && cardEl.classList) {
      if (isSubmitting && typeof cardEl.classList.add === 'function') {
        cardEl.classList.add('is-launching');
      } else if (!isSubmitting && typeof cardEl.classList.remove === 'function') {
        cardEl.classList.remove('is-launching');
      }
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

    // Dismiss any active overflow menus so they do not linger in the background
    if (typeof doc.querySelectorAll === 'function') {
      if (root.SolonyCards && typeof root.SolonyCards.dismissOverflowMenus === 'function') {
        root.SolonyCards.dismissOverflowMenus(doc);
      } else {
        const wraps = doc.querySelectorAll('.overflow-menu-wrap.is-open');
        if (wraps && typeof wraps.forEach === 'function') {
          wraps.forEach((w) => { if (w.classList && typeof w.classList.remove === 'function') w.classList.remove('is-open'); });
        }
        const btns = doc.querySelectorAll('.overflow-btn.active');
        if (btns && typeof btns.forEach === 'function') {
          btns.forEach((b) => { if (b.classList && typeof b.classList.remove === 'function') b.classList.remove('active'); });
        }
        const menus = doc.querySelectorAll('.overflow-menu-dropdown:not(.hidden)');
        if (menus && typeof menus.forEach === 'function') {
          menus.forEach((m) => { if (m.classList && typeof m.classList.add === 'function') m.classList.add('hidden'); });
        }
      }
    }

    titleEl.textContent = title;
    bodyEl.innerHTML = html;
    setModalSubmittingState(doc, false, 'Confirm');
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
    setModalSubmittingState(doc, false, 'Confirm');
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
            <div class="form-group"><label>Issue / Ticket IDs</label><input id="inp-ed-issue" value="${params.issue}" placeholder="#12, #13" /></div>
            <div class="form-group"><label>Progress (%)</label><input id="inp-ed-prog" type="number" min="0" max="100" value="${params.progressPercent}" /></div>`;
  }

  /**
   * Parses comma/space/bracket-separated GitHub issue inputs into canonical `#N` strings.
   *
   * @param {string} rawInput
   * @returns {string[]}
   */
  function parseEditSessionIssuesInput(rawInput) {
    if (typeof rawInput !== 'string') {
      throw new TypeError('CRITICAL: rawInput must be a string.');
    }
    const trimmed = rawInput.trim();
    if (!trimmed) return [];
    const tokens = trimmed.replace(/\]\s*\[/g, ' ').split(/[\s,;]+/).filter(Boolean);
    if (tokens.length === 0) {
      throw new Error(`CRITICAL: Invalid GitHub issue reference '${rawInput}'.`);
    }
    const nums = new Set();
    for (const rawToken of tokens) {
      const token = rawToken.replace(/^\[+|\]+$/g, '').trim();
      const urlMatch = token.match(/^https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/([1-9]\d*)\/?$/i);
      const refMatch = token.match(/^(?:#|GH-|issue-)?([1-9]\d*)$/i);
      const numStr = urlMatch ? urlMatch[1] : (refMatch ? refMatch[1] : null);
      if (!numStr) {
        throw new Error(`CRITICAL: Invalid GitHub issue reference '${token}'. Expected '#N' values.`);
      }
      nums.add(parseInt(numStr, 10));
    }
    return [...nums].sort((a, b) => a - b).map((n) => `#${n}`);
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
    if (params.errorMessage !== undefined && typeof params.errorMessage !== 'string') {
      throw new TypeError('CRITICAL: params.errorMessage must be a string when provided.');
    }

    const modelOptionsHtml = typeof params.modelOptionsHtml === 'string'
      ? params.modelOptionsHtml
      : buildModelOptionsHtml(params.availableModels, params.activeModelId);
    const errMsg = params.errorMessage ? params.errorMessage.trim() : '';
    const errorHtml = errMsg
      ? `<div class="git-dropdown-error" id="launch-worker-error" role="alert" style="margin-bottom:10px">${escapeAttrHtml(errMsg)}</div>`
      : `<div class="git-dropdown-error hidden" id="launch-worker-error" role="alert" style="margin-bottom:10px"></div>`;

    return `
      ${errorHtml}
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
          <option value="isolated_worktree" selected>Dedicated Worktree (Isolated Branch)</option>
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
    const prefillIssue = (Array.isArray(sess.issues) && sess.issues.length > 0)
      ? sess.issues.join(', ')
      : (sess.issue || '');
    return openModal(
      doc,
      'Edit Project Details',
      buildEditSessionForm({
        title: escapeHtml(currentTitle),
        roadmapOptionsHtml: buildRoadmapOptions(roadmap, sess.roadmapItemId),
        issue: escapeHtml(prefillIssue),
        progressPercent: currentPct
      }),
      async () => {
        const title = doc.getElementById('inp-ed-title').value.trim();
        const roadmapItemId = doc.getElementById('inp-ed-rm').value || null;
        const rawIssueText = doc.getElementById('inp-ed-issue').value.trim();
        const issues = parseEditSessionIssuesInput(rawIssueText);
        const issue = issues.length > 0 ? issues[0] : null;
        const rawPct = Number(doc.getElementById('inp-ed-prog').value);
        const progress = (!Number.isNaN(rawPct) && rawPct !== currentPct)
          ? { percent: Math.max(0, Math.min(100, Math.round(rawPct))), reason: sess.progress?.reason || '', source: 'USER_MANUAL', updatedAtMs: Date.now() }
          : undefined;
        const nextState = await apiCall('/api/session-update', 'POST', { conversationId: convId, title, roadmapItemId, issue, issues, ...(progress ? { progress } : {}) });
        closeModal(doc);
        onCompleted(nextState);
      }
    );
  }

  /**
   * Opens the configurable Launch Worker Session modal and handles preparation,
   * conversation launch, loading state, in-modal error reporting, and Retry recovery.
   * @param {object} ctx
   * @returns {Function}
   */
  function promptLaunchWorkerSession(ctx) {
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) {
      throw new TypeError('CRITICAL: ctx must be a non-null plain object.');
    }
    const { doc, roadmap, availableModels, activeModelId, preselectedMilestoneId, preselectedTitle, escapeHtml, buildRoadmapOptions, apiCall, startConversation, onLaunchStart, onCompleted, onError } = ctx;
    assertDocument(doc);
    if (startConversation !== undefined && typeof startConversation !== 'function') {
      throw new TypeError('CRITICAL: ctx.startConversation must be a function when provided.');
    }
    if (ctx.logger !== undefined && ctx.logger !== null && (typeof ctx.logger !== 'object' || typeof ctx.logger.error !== 'function')) {
      throw new TypeError('CRITICAL: ctx.logger must be an object with an error function when provided.');
    }

    const initialTitle = preselectedTitle ? escapeHtml(preselectedTitle) : '';
    const initialRmId = preselectedMilestoneId || '';

    const html = buildLaunchWorkerForm({
      title: initialTitle,
      roadmapOptionsHtml: buildRoadmapOptions(roadmap, initialRmId),
      availableModels,
      activeModelId
    });

    let isSubmitting = false;
    let attemptCount = 0;
    let cachedLaunch = null;

    const buildClientLaunchSignature = (fields) => JSON.stringify({
      milestoneId: fields.milestoneId || null,
      title: fields.title,
      executionMode: fields.executionMode,
      model: fields.model,
      branchStrategy: fields.branchStrategy,
      customBranch: fields.customBranch || null,
      customInstructions: fields.customInstructions || ''
    });

    const confirmAction = openModal(doc, 'Launch Worker Session', html, async () => {
      if (isSubmitting) return;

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
      const errEl = doc.getElementById('launch-worker-error');

      if (errEl) {
        errEl.textContent = '';
        if (errEl.classList && typeof errEl.classList.add === 'function') {
          errEl.classList.add('hidden');
        }
      }

      isSubmitting = true;
      attemptCount += 1;
      const attempt = attemptCount;
      const startedAtMs = Date.now();
      let stage = 'prepare-launch';
      const requestSignature = buildClientLaunchSignature({
        milestoneId,
        title,
        executionMode,
        model,
        branchStrategy,
        customBranch,
        customInstructions
      });
      const canReuseLaunch = Boolean(cachedLaunch && cachedLaunch.launchId && cachedLaunch.signature === requestSignature);
      const previousLaunchId = (!canReuseLaunch && cachedLaunch && cachedLaunch.launchId)
        ? cachedLaunch.launchId
        : undefined;

      setModalSubmittingState(doc, true, 'Launching…');
      if (typeof onLaunchStart === 'function') {
        onLaunchStart(milestoneId);
      }

      try {
        const preparePayload = {
          milestoneId,
          title,
          executionMode,
          model,
          branchStrategy,
          customBranch,
          customInstructions,
          ...(canReuseLaunch ? { launchId: cachedLaunch.launchId } : {}),
          ...(previousLaunchId ? { previousLaunchId } : {})
        };
        const prep = await apiCall('/api/prepare-launch', 'POST', preparePayload);
        if (prep && typeof prep === 'object' && typeof prep.launchId === 'string' && prep.launchId.trim()) {
          cachedLaunch = {
            launchId: prep.launchId.trim(),
            signature: requestSignature,
            prep
          };
        }

        const startFn = typeof startConversation === 'function'
          ? startConversation
          : (typeof window !== 'undefined' && window.sidecar && window.sidecar.agent && typeof window.sidecar.agent.startConversation === 'function'
              ? window.sidecar.agent.startConversation.bind(window.sidecar.agent)
              : null);

        if (startFn) {
          stage = 'start-conversation';
          const startRes = await startFn(prep.prompt, prep.formattedTitle);
          if (startRes && typeof startRes === 'object' && typeof startRes.error === 'string' && startRes.error.trim()) {
            throw new Error(startRes.error.trim());
          }
        }

        cachedLaunch = null;
        isSubmitting = false;
        closeModal(doc);
        if (typeof onCompleted === 'function') {
          onCompleted(prep);
        }
      } catch (err) {
        isSubmitting = false;
        const durationMs = Math.max(0, Date.now() - startedAtMs);
        let msg = 'Worker launch failed.';
        try {
          msg = formatLaunchErrorMessage(err);
        } catch {
          // Keep default error message when err has no extractable text
        }
        const logSink = ctx.logger || (typeof console !== 'undefined' ? console : null);
        if (logSink && typeof logSink.error === 'function') {
          logSink.error('[solony:launch] Worker launch failed', {
            stage,
            attempt,
            durationMs,
            milestoneId,
            model,
            branchStrategy,
            launchId: cachedLaunch ? cachedLaunch.launchId : null,
            error: msg
          });
        }
        if (errEl) {
          errEl.textContent = msg;
          if (errEl.classList && typeof errEl.classList.remove === 'function') {
            errEl.classList.remove('hidden');
          }
        }
        setModalSubmittingState(doc, false, 'Retry');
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

  /**
   * Computes smart preselection defaults and linked metadata for the Archive & Wrap-Up modal.
   * Pre-checked when actual work was completed (`progress >= 80%`, `isMerged`, or `worktreeCleaned`);
   * unchecked when discarding early (`progress === 0%`, 0 commits ahead, or scratch session).
   * @param {object} sess
   * @param {Array<object>} [roadmap=[]]
   * @returns {{
   *   isScratch: boolean,
   *   isWorkCompleted: boolean,
   *   uncommittedFiles: number,
   *   isLinkedWorktree: boolean,
   *   isMerged: boolean,
   *   worktreeCleaned: boolean,
   *   branch: string,
   *   aheadCount: number,
   *   defaultCommitChanges: boolean,
   *   defaultCommitMessage: string,
   *   defaultMergeWorktree: boolean,
   *   defaultPruneWorktree: boolean,
   *   defaultPushRemote: boolean,
   *   milestoneId: string | null,
   *   milestoneTitle: string,
   *   milestoneAlreadyShipped: boolean,
   *   issueNumbers: Array<number>,
   *   defaultShipMilestone: boolean,
   *   defaultCloseIssue: boolean
   * }}
   */
  function resolveArchiveWrapUpDefaults(sess, roadmap = []) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (roadmap !== undefined && roadmap !== null && !Array.isArray(roadmap)) {
      throw new TypeError('CRITICAL: roadmap must be an Array when provided.');
    }

    const isScratch = sess.tier === 'SCRATCH' || sess.tier === 'SCRATCH_LOCKED';
    const pct = Number(sess.progress?.percent) || 0;
    const isMerged = Boolean(sess.git?.isMerged);
    const worktreeCleaned = Boolean(sess.git?.worktreeCleaned);
    const isWorkCompleted = !isScratch && (pct >= 80 || isMerged || worktreeCleaned);

    const milestoneId = (typeof sess.roadmapItemId === 'string' && sess.roadmapItemId.trim())
      ? sess.roadmapItemId.trim()
      : null;
    let milestoneTitle = '';
    let milestoneAlreadyShipped = false;
    const issueNums = new Set();

    const extractNums = (text) => {
      if (typeof text !== 'string' || !text.trim()) return;
      const trimmed = text.trim();
      if (/^[1-9]\d*$/.test(trimmed)) {
        issueNums.add(parseInt(trimmed, 10));
        return;
      }
      const re = /(?:https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/|(?:^|[^\w])(?:#|GH-|issue-))([1-9]\d*)\b/gi;
      let m;
      while ((m = re.exec(trimmed)) !== null) {
        const n = parseInt(m[1], 10);
        if (Number.isInteger(n) && n > 0) issueNums.add(n);
      }
    };

    if (Array.isArray(sess.issues)) {
      for (const entry of sess.issues) {
        if (typeof entry === 'number' && Number.isInteger(entry) && entry > 0) {
          issueNums.add(entry);
        } else if (typeof entry === 'string') {
          extractNums(entry);
        }
      }
    }
    extractNums(sess.issue || '');
    extractNums(sess.title || '');
    extractNums(sess.annotationTitle || '');

    if (milestoneId && Array.isArray(roadmap)) {
      for (const item of roadmap) {
        if (item && item.id === milestoneId) {
          milestoneTitle = typeof item.title === 'string' ? item.title : '';
          milestoneAlreadyShipped = Boolean(item.status === 'SHIPPED' || Number(item.progress) === 100 || Number(item.subProgress?.percent) === 100);
          extractNums(item.title || '');
          for (const li of item.linkedIssues || []) {
            if (li && Number.isInteger(li.number) && li.number > 0) issueNums.add(li.number);
          }
          if (issueNums.size === 0) {
            for (const st of item.subTasks || []) {
              if (!st) continue;
              extractNums(`${st.title || ''} ${st.description || ''}`);
              for (const li of st.linkedIssues || []) {
                if (li && Number.isInteger(li.number) && li.number > 0) issueNums.add(li.number);
              }
            }
          }
          break;
        }
        for (const st of item?.subTasks || []) {
          if (st && st.id === milestoneId) {
            milestoneTitle = typeof st.title === 'string' ? st.title : '';
            milestoneAlreadyShipped = Boolean(st.done || st.status === 'SHIPPED' || Number(st.progress) === 100);
            extractNums(`${st.title || ''} ${st.description || ''}`);
            for (const li of st.linkedIssues || []) {
              if (li && Number.isInteger(li.number) && li.number > 0) issueNums.add(li.number);
            }
            if (issueNums.size === 0) {
              extractNums(item.title || '');
              for (const li of item.linkedIssues || []) {
                if (li && Number.isInteger(li.number) && li.number > 0) issueNums.add(li.number);
              }
            }
            break;
          }
        }
      }
    }

    const savedOpts = (sess.archiveWrapUp && sess.archiveWrapUp.requestOptions && typeof sess.archiveWrapUp.requestOptions === 'object' && !Array.isArray(sess.archiveWrapUp.requestOptions))
      ? sess.archiveWrapUp.requestOptions
      : null;

    const issueNumbers = [...issueNums].sort((a, b) => a - b);
    const rawTitle = (sess.title || sess.annotationTitle || sess.summary || `Session ${String(sess.conversationId || '').slice(0, 8)}`)
      .replace(/^(?:\[[^\]]+\]\s*)+/, '')
      .trim() || 'session changes';
    const scopePrefix = milestoneId ? `feat(${milestoneId.toLowerCase()})` : 'feat';
    const computedCommitMessage = `${scopePrefix}: wrap up ${rawTitle}`;
    const defaultCommitMessage = (savedOpts && typeof savedOpts.commitMessage === 'string' && savedOpts.commitMessage.trim())
      ? savedOpts.commitMessage.trim()
      : computedCommitMessage;
    const uncommittedFiles = Math.max(0, Math.trunc(Number(sess.git?.uncommittedFiles) || 0));
    const aheadCount = Math.max(0, Math.trunc(Number(sess.git?.aheadCount) || 0));
    const isLinkedWorktree = Boolean(sess.isLinkedWorktree && !worktreeCleaned);
    const branch = typeof sess.git?.branch === 'string' && sess.git.branch.trim()
      ? sess.git.branch.trim()
      : 'main';
    const hasGitWork = uncommittedFiles > 0 || aheadCount > 0 || isMerged || worktreeCleaned;
    const defaultCommitChanges = uncommittedFiles > 0
      ? (savedOpts && typeof savedOpts.commitChanges === 'boolean' ? savedOpts.commitChanges : true)
      : false;
    const defaultMergeWorktree = (isLinkedWorktree && !isMerged)
      ? (savedOpts && typeof savedOpts.mergeWorktree === 'boolean' ? savedOpts.mergeWorktree : true)
      : false;
    const defaultPruneWorktree = (isLinkedWorktree && (isMerged || defaultMergeWorktree))
      ? (savedOpts && typeof savedOpts.pruneWorktree === 'boolean' ? savedOpts.pruneWorktree : true)
      : false;
    const computedPushRemote = Boolean(!isScratch && (isWorkCompleted || hasGitWork || defaultMergeWorktree));
    const defaultPushRemote = (savedOpts && typeof savedOpts.pushRemote === 'boolean')
      ? savedOpts.pushRemote
      : computedPushRemote;
    const defaultShipMilestone = (milestoneId && !isScratch)
      ? (savedOpts && typeof savedOpts.shipMilestone === 'boolean' ? savedOpts.shipMilestone : Boolean(isWorkCompleted || milestoneAlreadyShipped))
      : false;
    const defaultCloseIssue = issueNumbers.length > 0
      ? (savedOpts && typeof savedOpts.closeIssue === 'boolean' ? savedOpts.closeIssue : Boolean(isWorkCompleted))
      : false;
    const defaultComment = (savedOpts && typeof savedOpts.issueComment === 'string' && savedOpts.issueComment.trim())
      ? savedOpts.issueComment.trim()
      : '';

    return {
      isScratch,
      isWorkCompleted,
      uncommittedFiles,
      isLinkedWorktree,
      isMerged,
      worktreeCleaned,
      branch,
      aheadCount,
      defaultCommitChanges,
      defaultCommitMessage,
      defaultMergeWorktree,
      defaultPruneWorktree,
      defaultPushRemote,
      milestoneId,
      milestoneTitle,
      milestoneAlreadyShipped,
      issueNumbers,
      defaultShipMilestone,
      defaultCloseIssue,
      ...(defaultComment ? { defaultComment } : {})
    };
  }

  /**
   * Builds the HTML form for the Archive & Wrap-Up modal.
   * @param {{
   *   sessionTitle: string,
   *   isWorking?: boolean,
   *   uncommittedFiles?: number,
   *   isLinkedWorktree?: boolean,
   *   isMerged?: boolean,
   *   worktreeCleaned?: boolean,
   *   branch?: string,
   *   defaultCommitChanges?: boolean,
   *   defaultCommitMessage?: string,
   *   defaultMergeWorktree?: boolean,
   *   defaultPruneWorktree?: boolean,
   *   defaultPushRemote?: boolean,
   *   milestoneId?: string | null,
   *   milestoneTitle?: string,
   *   milestoneAlreadyShipped?: boolean,
   *   issueNumbers?: Array<number>,
   *   defaultShipMilestone?: boolean,
   *   defaultCloseIssue?: boolean,
   *   defaultComment?: string,
   *   errorMessage?: string
   * }} params
   * @returns {string}
   */
  function buildArchiveSessionForm(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('CRITICAL: params must be a non-null plain object.');
    }
    if (typeof params.sessionTitle !== 'string' || !params.sessionTitle.trim()) {
      throw new TypeError('CRITICAL: params.sessionTitle must be a non-empty string.');
    }
    if (params.uncommittedFiles !== undefined && (typeof params.uncommittedFiles !== 'number' || Number.isNaN(params.uncommittedFiles) || params.uncommittedFiles < 0)) {
      throw new TypeError('CRITICAL: params.uncommittedFiles must be a non-negative number when provided.');
    }
    if (params.isLinkedWorktree !== undefined && typeof params.isLinkedWorktree !== 'boolean') {
      throw new TypeError('CRITICAL: params.isLinkedWorktree must be a boolean when provided.');
    }

    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const isWorking = Boolean(params.isWorking);
    const uncommittedFiles = typeof params.uncommittedFiles === 'number' ? Math.trunc(params.uncommittedFiles) : 0;
    const isLinkedWorktree = Boolean(params.isLinkedWorktree);
    const isMerged = Boolean(params.isMerged);
    const branch = typeof params.branch === 'string' && params.branch.trim() ? params.branch.trim() : '';
    const commitChecked = params.defaultCommitChanges !== undefined ? Boolean(params.defaultCommitChanges) : uncommittedFiles > 0;
    const cleanTitle = params.sessionTitle.trim().replace(/^(?:\[[^\]]+\]\s*)+/, '').trim() || params.sessionTitle.trim();
    const defaultCommitMessage = typeof params.defaultCommitMessage === 'string' && params.defaultCommitMessage.trim()
      ? params.defaultCommitMessage.trim()
      : `feat: wrap up ${cleanTitle}`;
    const mergeChecked = params.defaultMergeWorktree !== undefined
      ? Boolean(params.defaultMergeWorktree && !isMerged)
      : Boolean(isLinkedWorktree && !isMerged);
    const pruneEnabled = isMerged || mergeChecked;
    const pruneChecked = params.defaultPruneWorktree !== undefined
      ? Boolean(params.defaultPruneWorktree && pruneEnabled)
      : Boolean(isLinkedWorktree && pruneEnabled);
    const pushChecked = params.defaultPushRemote !== undefined ? Boolean(params.defaultPushRemote) : true;

    const milestoneId = typeof params.milestoneId === 'string' && params.milestoneId.trim() ? params.milestoneId.trim() : null;
    const milestoneTitle = typeof params.milestoneTitle === 'string' && params.milestoneTitle.trim() ? params.milestoneTitle.trim() : '';
    const issueNumbers = Array.isArray(params.issueNumbers) ? params.issueNumbers.filter((n) => Number.isInteger(n) && n > 0) : [];
    const shipChecked = params.defaultShipMilestone ? ' checked' : '';
    const closeChecked = params.defaultCloseIssue ? ' checked' : '';
    const defaultComment = typeof params.defaultComment === 'string' ? params.defaultComment : '';
    const errorMessage = typeof params.errorMessage === 'string' && params.errorMessage.trim() ? params.errorMessage.trim() : '';

    const workingBanner = isWorking
      ? `<div class="archive-warning-banner" role="alert">⚠️ This worker is currently executing turns. Are you sure you want to archive it?</div>`
      : '';
    const errorBanner = errorMessage
      ? `<div class="git-dropdown-error" id="archive-modal-error" role="alert" style="margin-bottom:10px">${esc(errorMessage)}</div>`
      : `<div class="git-dropdown-error hidden" id="archive-modal-error" role="alert" style="margin-bottom:10px"></div>`;

    const commitOptionHtml = uncommittedFiles > 0
      ? `<label class="archive-option-row">
           <input type="checkbox" id="inp-arch-commit"${commitChecked ? ' checked' : ''} />
           <span>Commit uncommitted changes in worktree (<strong>${uncommittedFiles}</strong> file${uncommittedFiles === 1 ? '' : 's'})</span>
         </label>
         <div class="form-group" id="grp-arch-commit-msg" style="margin-top:4px;margin-bottom:4px;${commitChecked ? '' : 'display:none'}">
           <label>Commit Message</label>
           <input type="text" id="inp-arch-commit-msg" value="${esc(defaultCommitMessage)}" placeholder="feat: wrap up session changes" />
         </div>`
      : '';

    const branchCode = branch && branch !== 'main' ? ` (<code>${esc(branch)}</code>)` : '';
    const worktreeOptionsHtml = isLinkedWorktree
      ? `${isMerged
          ? `<label class="archive-option-row" style="opacity:0.75;cursor:default">
               <input type="checkbox" id="inp-arch-merge" disabled />
               <span>✓ Already merged into <code>main</code>${branchCode}</span>
             </label>`
          : `<label class="archive-option-row">
               <input type="checkbox" id="inp-arch-merge"${mergeChecked ? ' checked' : ''} />
               <span>Merge worktree branch${branchCode} into <code>main</code></span>
             </label>`}
         <label class="archive-option-row">
           <input type="checkbox" id="inp-arch-prune"${pruneChecked ? ' checked' : ''}${pruneEnabled ? '' : ' disabled'} />
           <span>Prune worktree &amp; delete branch</span>
         </label>`
      : '';

    const pushOptionHtml = `<label class="archive-option-row">
      <input type="checkbox" id="inp-arch-push"${pushChecked ? ' checked' : ''} />
      <span>Push <code>main</code> to <code>origin</code></span>
    </label>`;

    const gitLifecycleHtml = `<div class="archive-options-group" style="margin-bottom:10px">
      <div class="section-title" style="font-size:10.5px;margin-bottom:2px">Git Lifecycle Actions</div>
      ${commitOptionHtml}${worktreeOptionsHtml}${pushOptionHtml}
    </div>`;

    const milestoneOptionHtml = milestoneId
      ? `<label class="archive-option-row">
           <input type="checkbox" id="inp-arch-ship-milestone" value="${esc(milestoneId)}"${shipChecked} />
           <span>Mark Roadmap Milestone <strong>[${esc(milestoneId)}]</strong>${milestoneTitle ? ` (${esc(milestoneTitle)})` : ''} as Shipped (<code>[x]</code>)</span>
         </label>`
      : '';

    const issueLabel = issueNumbers.map((n) => `#${n}`).join(', ');
    const issueOptionHtml = issueNumbers.length > 0
      ? `<label class="archive-option-row">
           <input type="checkbox" id="inp-arch-close-issue" value="${esc(issueNumbers.join(','))}"${closeChecked} />
           <span>Close linked GitHub Issue${issueNumbers.length > 1 ? 's' : ''} <strong>${esc(issueLabel)}</strong></span>
         </label>
         <div class="form-group" id="grp-arch-issue-comment" style="margin-top:6px;${params.defaultCloseIssue ? '' : 'display:none'}">
           <label>Closing Remarks / Summary (Optional)</label>
           <textarea id="inp-arch-issue-comment" rows="2" placeholder="Closed upon session completion.">${esc(defaultComment)}</textarea>
         </div>`
      : '';

    const trackingSectionHtml = (milestoneOptionHtml || issueOptionHtml)
      ? `<div class="archive-options-group">
           <div class="section-title" style="font-size:10.5px;margin-bottom:2px">Tracking &amp; Status Actions</div>
           ${issueOptionHtml}${milestoneOptionHtml}
         </div>`
      : '';

    return `
      ${workingBanner}
      ${errorBanner}
      <div class="archive-session-summary">Archive <strong>${esc(params.sessionTitle.trim())}</strong> and move it to Antigravity's Archived list.</div>
      ${gitLifecycleHtml}
      ${trackingSectionHtml}
    `;
  }

  /**
   * Computes the ordered list of archive & wrap-up pipeline steps for a given payload
   * so live card UI progress can display exact step counts and labels.
   * @param {object} payload
   * @returns {Array<{ id: string, index: number, total: number, activeLabel: string, doneLabel: string }>}
   */
  function buildClientArchiveWrapUpPlan(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new TypeError('CRITICAL: payload must be a non-null plain object.');
    }
    if (typeof payload.conversationId !== 'string' || !payload.conversationId.trim()) {
      throw new TypeError('CRITICAL: payload.conversationId must be a non-empty string.');
    }

    const issueNums = Array.isArray(payload.issueNumbers)
      ? payload.issueNumbers.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)
      : [];
    const issueTag = issueNums.length > 0 ? issueNums.map((n) => `#${n}`).join(', ') : '';
    const milestoneId = typeof payload.milestoneId === 'string' && payload.milestoneId.trim()
      ? payload.milestoneId.trim()
      : '';

    const steps = [];
    if (payload.commitChanges) {
      steps.push({ id: 'commit', activeLabel: 'Committing uncommitted changes…', doneLabel: 'Committed changes' });
    }
    if (payload.mergeWorktree) {
      steps.push({ id: 'merge', activeLabel: 'Merging branch into main…', doneLabel: 'Merged into main' });
    }
    if (payload.pruneWorktree) {
      steps.push({ id: 'prune', activeLabel: 'Pruning worktree & feature branch…', doneLabel: 'Pruned worktree' });
    }
    if (payload.pushRemote) {
      steps.push({ id: 'push', activeLabel: 'Pushing main to origin…', doneLabel: 'Pushed main' });
    }
    if (payload.closeIssue) {
      const noun = issueNums.length > 1 ? 'issues' : 'issue';
      steps.push({
        id: 'close_issue',
        activeLabel: issueTag ? `Closing GitHub ${noun} ${issueTag}…` : 'Closing linked GitHub issue(s)…',
        doneLabel: issueTag ? `Closed ${issueTag}` : 'Closed issue(s)'
      });
    }
    if (payload.shipMilestone && milestoneId) {
      steps.push({
        id: 'ship_milestone',
        activeLabel: `Shipping milestone ${milestoneId}…`,
        doneLabel: `Shipped ${milestoneId}`
      });
    }
    steps.push({ id: 'archive', activeLabel: 'Archiving worker session…', doneLabel: 'Archived session' });

    const total = steps.length;
    return steps.map((step, idx) => ({
      ...step,
      index: idx + 1,
      total
    }));
  }

  function formatClientArchiveStepMessage(step, completedSteps = []) {
    const doneList = Array.isArray(completedSteps) ? completedSteps.filter(Boolean) : [];
    const doneSuffix = doneList.length > 0 ? ` • ✓ ${doneList.join(' · ✓ ')}` : '';
    return `⏳ Wrap-up (${step.index}/${step.total}): ${step.activeLabel}${doneSuffix}`;
  }

  /**
   * Parses an archive wrap-up API error or Error object into a clear user-facing error message.
   * @param {unknown} err
   * @param {{ index?: number, total?: number, activeLabel?: string }|null} [failedStep=null]
   * @param {Array<string>} [completedSteps=[]]
   * @returns {{ message: string, archiveWrapUp: object|null }}
   */
  function extractArchiveErrorMessage(err, failedStep = null, completedSteps = []) {
    if (err === undefined || err === null) {
      throw new TypeError('CRITICAL: err must not be null or undefined.');
    }
    if (failedStep !== undefined && failedStep !== null && (typeof failedStep !== 'object' || Array.isArray(failedStep))) {
      throw new TypeError('CRITICAL: failedStep must be a plain object or null.');
    }

    const rawText = typeof err === 'string'
      ? err.trim()
      : String(err?.message || err?.error || 'Archive wrap-up failed').trim();

    let parsed = null;
    if (rawText.startsWith('{') && rawText.endsWith('}')) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    const archiveWrapUp = (parsed && parsed.archiveWrapUp && typeof parsed.archiveWrapUp === 'object')
      ? parsed.archiveWrapUp
      : (err && typeof err === 'object' && err.archiveWrapUp && typeof err.archiveWrapUp === 'object' ? err.archiveWrapUp : null);

    if (archiveWrapUp && typeof archiveWrapUp.message === 'string' && archiveWrapUp.message.trim()) {
      return { message: archiveWrapUp.message.trim(), archiveWrapUp };
    }

    const rawReason = (parsed && typeof parsed.error === 'string' && parsed.error.trim())
      ? parsed.error.trim()
      : rawText;
    const cleanReason = rawReason.replace(/^CRITICAL:\s*/i, '').trim() || 'Archive wrap-up failed';
    const doneList = Array.isArray(completedSteps)
      ? completedSteps.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
      : [];

    let stepScope = '';
    if (failedStep && typeof failedStep.activeLabel === 'string' && failedStep.activeLabel.trim()) {
      const cleanLabel = failedStep.activeLabel.replace(/…+$/, '').replace(/\.+$/, '').trim();
      const hasNums = Number.isInteger(failedStep.index) && failedStep.index > 0 && Number.isInteger(failedStep.total) && failedStep.total > 0;
      stepScope = hasNums ? ` (${failedStep.index}/${failedStep.total} — ${cleanLabel})` : ` (${cleanLabel})`;
    }
    const doneSuffix = doneList.length > 0 ? ` • Completed: ${doneList.join(', ')}` : '';
    return {
      message: `⚠️ Wrap-up failed${stepScope}: ${cleanReason}${doneSuffix}`,
      archiveWrapUp
    };
  }

  /**
   * Opens the Archive & Wrap-Up modal for a worker session card.
   * Submits the wrap-up configuration once to `/api/archive-session` so the server executes
   * the full wrap-up pipeline asynchronously and surfaces live step progress via `/api/state`.
   * @param {object} ctx
   * @returns {Function | null}
   */
  function promptArchiveSession(ctx) {
    if (!ctx || typeof ctx !== 'object') {
      throw new TypeError('CRITICAL: ctx must be a non-null object.');
    }
    const { doc, sess, roadmap, apiCall, onCompleted } = ctx;
    assertDocument(doc);
    if (!sess || typeof sess !== 'object' || typeof sess.conversationId !== 'string' || !sess.conversationId.trim()) {
      throw new TypeError('CRITICAL: ctx.sess with a valid conversationId is required.');
    }
    if (typeof apiCall !== 'function' || typeof onCompleted !== 'function') {
      throw new TypeError('CRITICAL: ctx.apiCall and ctx.onCompleted must be functions.');
    }

    if (sess.isWorking && typeof ctx.confirmFn === 'function') {
      const confirmed = ctx.confirmFn('This worker is currently executing turns. Are you sure you want to archive it?');
      if (!confirmed) return null;
    }

    const convId = sess.conversationId.trim();
    const sessionTitle = sess.title || sess.annotationTitle || sess.summary || `Session ${convId.slice(0, 8)}`;
    const defaults = resolveArchiveWrapUpDefaults(sess, roadmap || []);
    const retryErrorMessage = (sess.archiveWrapUp && sess.archiveWrapUp.active !== true && typeof sess.archiveWrapUp.error === 'string' && sess.archiveWrapUp.error.trim())
      ? ((typeof sess.archiveWrapUp.message === 'string' && sess.archiveWrapUp.message.trim()) ? sess.archiveWrapUp.message.trim() : sess.archiveWrapUp.error.trim())
      : '';
    const html = buildArchiveSessionForm({
      sessionTitle,
      isWorking: Boolean(sess.isWorking),
      uncommittedFiles: defaults.uncommittedFiles,
      isLinkedWorktree: defaults.isLinkedWorktree,
      isMerged: defaults.isMerged,
      worktreeCleaned: defaults.worktreeCleaned,
      branch: defaults.branch,
      defaultCommitChanges: defaults.defaultCommitChanges,
      defaultCommitMessage: defaults.defaultCommitMessage,
      defaultMergeWorktree: defaults.defaultMergeWorktree,
      defaultPruneWorktree: defaults.defaultPruneWorktree,
      defaultPushRemote: defaults.defaultPushRemote,
      milestoneId: defaults.milestoneId,
      milestoneTitle: defaults.milestoneTitle,
      milestoneAlreadyShipped: defaults.milestoneAlreadyShipped,
      issueNumbers: defaults.issueNumbers,
      defaultShipMilestone: defaults.defaultShipMilestone,
      defaultCloseIssue: defaults.defaultCloseIssue,
      ...(defaults.defaultComment ? { defaultComment: defaults.defaultComment } : {}),
      ...(retryErrorMessage ? { errorMessage: retryErrorMessage } : {})
    });

    const confirmAction = openModal(doc, 'Archive & Wrap-Up Session', html, async () => {
      const commitEl = doc.getElementById('inp-arch-commit');
      const commitMsgEl = doc.getElementById('inp-arch-commit-msg');
      const mergeEl = doc.getElementById('inp-arch-merge');
      const pruneEl = doc.getElementById('inp-arch-prune');
      const pushEl = doc.getElementById('inp-arch-push');
      const shipEl = doc.getElementById('inp-arch-ship-milestone');
      const closeEl = doc.getElementById('inp-arch-close-issue');
      const commentEl = doc.getElementById('inp-arch-issue-comment');

      const commitChanges = Boolean(commitEl && commitEl.checked);
      const commitMessage = (commitMsgEl && typeof commitMsgEl.value === 'string' && commitMsgEl.value.trim())
        ? commitMsgEl.value.trim()
        : defaults.defaultCommitMessage;
      const mergeWorktree = Boolean(mergeEl && !mergeEl.disabled && mergeEl.checked);
      const pruneWorktree = Boolean(pruneEl && !pruneEl.disabled && pruneEl.checked);
      const pushRemote = Boolean(pushEl && pushEl.checked);
      const shipMilestone = Boolean(shipEl && shipEl.checked);
      const closeIssue = Boolean(closeEl && closeEl.checked);
      const issueComment = (commentEl && typeof commentEl.value === 'string' && commentEl.value.trim())
        ? commentEl.value.trim()
        : 'Closed upon session completion.';

      const basePayload = {
        conversationId: convId,
        commitChanges,
        commitMessage,
        mergeWorktree,
        pruneWorktree,
        pushRemote,
        milestoneId: defaults.milestoneId,
        shipMilestone,
        closeIssue,
        issueNumbers: defaults.issueNumbers,
        issueComment
      };

      const plan = buildClientArchiveWrapUpPlan(basePayload);
      const initialProgress = {
        active: true,
        currentStepId: plan[0].id,
        currentStepIndex: 1,
        totalSteps: plan.length,
        completedSteps: [],
        currentLabel: plan[0].activeLabel,
        message: formatClientArchiveStepMessage(plan[0], []),
        error: null
      };

      closeModal(doc);
      if (typeof ctx.onArchiveStart === 'function') {
        ctx.onArchiveStart(convId, initialProgress);
      }

      try {
        const nextState = await apiCall('/api/archive-session', 'POST', basePayload);
        onCompleted(nextState);
      } catch (err) {
        const errorInfo = extractArchiveErrorMessage(err, plan[0], []);
        if (typeof ctx.onArchiveError === 'function') {
          ctx.onArchiveError(err, convId, errorInfo);
        } else {
          throw err;
        }
      }
    });

    const commitCheckbox = doc.getElementById('inp-arch-commit');
    const commitMsgGroup = doc.getElementById('grp-arch-commit-msg');
    if (commitCheckbox && commitMsgGroup) {
      commitCheckbox.onchange = () => {
        commitMsgGroup.style.display = commitCheckbox.checked ? 'flex' : 'none';
      };
    }

    const mergeCheckbox = doc.getElementById('inp-arch-merge');
    const pruneCheckbox = doc.getElementById('inp-arch-prune');
    if (mergeCheckbox && pruneCheckbox && !defaults.isMerged) {
      mergeCheckbox.onchange = () => {
        pruneCheckbox.disabled = !mergeCheckbox.checked;
        if (!mergeCheckbox.checked) {
          pruneCheckbox.checked = false;
        } else {
          pruneCheckbox.checked = true;
        }
      };
    }

    const closeIssueCheckbox = doc.getElementById('inp-arch-close-issue');
    const commentGroup = doc.getElementById('grp-arch-issue-comment');
    if (closeIssueCheckbox && commentGroup) {
      closeIssueCheckbox.onchange = () => {
        commentGroup.style.display = closeIssueCheckbox.checked ? 'flex' : 'none';
      };
    }

    return confirmAction;
  }

  /**
   * Builds the HTML form for enrolling an existing Solony workspace into Program HQ.
   * @param {{ defaultPath?: string, defaultPriority?: string, errorMessage?: string }} [params={}]
   * @returns {string}
   */
  function buildEnrollWorkspaceForm(params = {}) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('CRITICAL: params must be a non-null plain object.');
    }
    if (params.defaultPath !== undefined && typeof params.defaultPath !== 'string') {
      throw new TypeError('CRITICAL: params.defaultPath must be a string when provided.');
    }
    if (params.defaultPriority !== undefined && typeof params.defaultPriority !== 'string') {
      throw new TypeError('CRITICAL: params.defaultPriority must be a string when provided.');
    }

    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const defaultPath = typeof params.defaultPath === 'string' ? params.defaultPath.trim() : '';
    const priority = typeof params.defaultPriority === 'string' && params.defaultPriority.trim()
      ? params.defaultPriority.trim()
      : 'P1';
    const errorMessage = typeof params.errorMessage === 'string' && params.errorMessage.trim()
      ? params.errorMessage.trim()
      : '';

    const errorHtml = errorMessage
      ? `<div class="git-dropdown-error" id="enroll-ws-error" role="alert" style="margin-bottom:10px">${esc(errorMessage)}</div>`
      : `<div class="git-dropdown-error hidden" id="enroll-ws-error" role="alert" style="margin-bottom:10px"></div>`;

    return `
      ${errorHtml}
      <div class="form-group">
        <label>Workspace Directory Path</label>
        <input id="inp-prog-ws-path" value="${esc(defaultPath)}" placeholder="C:/Users/you/projects/my-workspace" />
      </div>
      <div class="form-group">
        <label>Portfolio Priority</label>
        <select id="inp-prog-ws-priority">
          <option value="P0"${priority === 'P0' ? ' selected' : ''}>P0 — Critical</option>
          <option value="P1"${priority === 'P1' ? ' selected' : ''}>P1 — High</option>
          <option value="P2"${priority === 'P2' ? ' selected' : ''}>P2 — Standard</option>
        </select>
      </div>
    `;
  }

  /**
   * Opens the modal to enroll an existing Solony workspace into Program HQ.
   * @param {object} ctx
   * @returns {Function}
   */
  function promptEnrollWorkspace(ctx) {
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) {
      throw new TypeError('CRITICAL: ctx must be a non-null plain object.');
    }
    const { doc, apiCall, onCompleted } = ctx;
    assertDocument(doc);
    if (typeof apiCall !== 'function' || typeof onCompleted !== 'function') {
      throw new TypeError('CRITICAL: ctx.apiCall and ctx.onCompleted must be functions.');
    }

    return openModal(doc, 'Add Solony Workspace', buildEnrollWorkspaceForm(ctx.defaults || {}), async () => {
      const pathEl = doc.getElementById('inp-prog-ws-path');
      const prioEl = doc.getElementById('inp-prog-ws-priority');
      const errEl = doc.getElementById('enroll-ws-error');
      const rawPath = pathEl && typeof pathEl.value === 'string' ? pathEl.value.trim() : '';
      const priority = prioEl && typeof prioEl.value === 'string' && prioEl.value.trim() ? prioEl.value.trim() : 'P1';

      if (!rawPath) {
        if (errEl) {
          errEl.textContent = 'Workspace directory path is required.';
          if (errEl.classList && typeof errEl.classList.remove === 'function') errEl.classList.remove('hidden');
        }
        return;
      }

      try {
        const nextState = await apiCall('/api/program-enroll-workspace', 'POST', { path: rawPath, priority });
        closeModal(doc);
        onCompleted(nextState);
      } catch (err) {
        const msg = String(err?.message || 'Failed to enroll workspace').replace(/^CRITICAL:\s*/i, '');
        if (errEl) {
          errEl.textContent = msg;
          if (errEl.classList && typeof errEl.classList.remove === 'function') errEl.classList.remove('hidden');
        }
        if (typeof ctx.onError === 'function') {
          ctx.onError(err);
        }
      }
    });
  }

  root.SolonyModals = {
    openModal,
    closeModal,
    formatLaunchErrorMessage,
    buildAddMilestoneForm,
    buildClusterForm,
    buildEditSessionForm,
    buildModelOptionsHtml,
    buildLaunchWorkerForm,
    resolveArchiveWrapUpDefaults,
    buildClientArchiveWrapUpPlan,
    extractArchiveErrorMessage,
    buildArchiveSessionForm,
    buildEnrollWorkspaceForm,
    promptAddMilestone,
    promptCreateCluster,
    promptEditCluster,
    promptEditSession,
    promptLaunchWorkerSession,
    promptArchiveSession,
    promptEnrollWorkspace
  };
})();
