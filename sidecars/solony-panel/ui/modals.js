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

  function requireChipPicker() {
    const api = (typeof window !== 'undefined' && window && window.SolonyChipPicker) || root.SolonyChipPicker;
    if (!api || typeof api.renderChipPickerHtml !== 'function' || typeof api.mountChipPicker !== 'function') {
      throw new Error('CRITICAL: SolonyChipPicker is not loaded; include ui/chip-picker.js before ui/modals.js.');
    }
    return api;
  }

  function setModalWideMode(doc, isWide) {
    const cardEl = typeof doc.querySelector === 'function' ? doc.querySelector('.modal-card') : null;
    if (!cardEl || !cardEl.classList) return;
    if (isWide && typeof cardEl.classList.add === 'function') {
      cardEl.classList.add('is-wide-modal');
    } else if (!isWide && typeof cardEl.classList.remove === 'function') {
      cardEl.classList.remove('is-wide-modal');
    }
  }

  function openModal(doc, title, html, onConfirm, options = {}) {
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
    if (options !== null && typeof options !== 'object') {
      throw new TypeError('CRITICAL: options must be a plain object when provided.');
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
    setModalWideMode(doc, Boolean(options && options.wide));
    setModalSubmittingState(doc, false, 'Confirm');
    overlayEl.classList.remove('hidden');

    if (typeof doc.querySelector === 'function') {
      const firstInput = doc.querySelector('#modal-body input:not([type="hidden"]), #modal-body select');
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
    setModalWideMode(doc, false);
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

  function extractSelectedFromOptionsHtml(roadmapOptionsHtml) {
    if (typeof roadmapOptionsHtml !== 'string' || !roadmapOptionsHtml.trim()) return [];
    const match = roadmapOptionsHtml.match(/<option[^>]*value="([^"]+)"[^>]*\bselected\b/i)
      || roadmapOptionsHtml.match(/<option[^>]*\bselected\b[^>]*value="([^"]+)"/i);
    return match && match[1] && match[1].trim() ? [match[1].trim()] : [];
  }

  /**
   * Builds the redesigned Edit Worker Details modal HTML (#74) with matching worker-card
   * Roadmap (`MILESTONE_SVG`) and Issue (`ISSUE_ICON`) icons, removable multi-select chips,
   * and searchable autocomplete pickers.
   *
   * @param {object} params
   * @returns {string}
   */
  function buildEditSessionForm(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('CRITICAL: params must be a non-null object.');
    }
    if (
      typeof params.title !== 'string' ||
      (params.issue !== undefined && typeof params.issue !== 'string') ||
      (params.roadmapOptionsHtml !== undefined && typeof params.roadmapOptionsHtml !== 'string') ||
      (params.issue === undefined && !Array.isArray(params.issues)) ||
      (params.roadmapOptionsHtml === undefined && !Array.isArray(params.roadmap))
    ) {
      throw new TypeError('CRITICAL: title, issue, and roadmapOptionsHtml must be strings.');
    }
    if (params.errorMessage !== undefined && typeof params.errorMessage !== 'string') {
      throw new TypeError('CRITICAL: params.errorMessage must be a string when provided.');
    }

    const chipPicker = requireChipPicker();
    const milestoneSvg = chipPicker.getMilestoneSvg();
    const issueIcon = chipPicker.getIssueIcon();

    const roadmapCatalog = Array.isArray(params.roadmapCatalog)
      ? params.roadmapCatalog
      : chipPicker.buildRoadmapPickerCatalog(Array.isArray(params.roadmap) ? params.roadmap : []);
    const issueCatalog = Array.isArray(params.issueCatalog)
      ? params.issueCatalog
      : chipPicker.buildIssuePickerCatalog(Array.isArray(params.issuesCatalog) ? params.issuesCatalog : []);

    const selectedRoadmapIds = Array.isArray(params.roadmapItemIds)
      ? chipPicker.normalizePickerValues('roadmap', params.roadmapItemIds)
      : (typeof params.roadmapItemId === 'string' && params.roadmapItemId.trim()
          ? chipPicker.normalizePickerValues('roadmap', [params.roadmapItemId])
          : extractSelectedFromOptionsHtml(params.roadmapOptionsHtml));

    const selectedIssues = Array.isArray(params.issues)
      ? chipPicker.normalizePickerValues('issues', params.issues)
      : chipPicker.normalizePickerValues('issues', params.issue || '');

    const errMsg = params.errorMessage ? params.errorMessage.trim() : '';
    const errorHtml = errMsg
      ? `<div class="git-dropdown-error" id="edit-session-error" role="alert" style="margin-bottom:10px">${escapeAttrHtml(errMsg)}</div>`
      : `<div class="git-dropdown-error hidden" id="edit-session-error" role="alert" style="margin-bottom:10px"></div>`;

    const roadmapPickerHtml = chipPicker.renderChipPickerHtml({
      kind: 'roadmap',
      pickerId: 'ed-rm',
      valueInputId: 'inp-ed-rm',
      searchInputId: 'inp-ed-rm-search',
      selectedValues: selectedRoadmapIds,
      catalog: roadmapCatalog,
      placeholder: 'Search R# or milestone title…'
    });

    const issuePickerHtml = chipPicker.renderChipPickerHtml({
      kind: 'issues',
      pickerId: 'ed-issue',
      valueInputId: 'inp-ed-issue',
      searchInputId: 'inp-ed-issue-search',
      selectedValues: selectedIssues,
      catalog: issueCatalog,
      placeholder: 'Search #issue, title, or type #123…'
    });

    return `
      ${errorHtml}
      <div class="form-group modal-top-title-group">
        <label for="inp-ed-title">Worker Title</label>
        <input id="inp-ed-title" value="${params.title}" placeholder="Worker session title" />
      </div>
      <div class="modal-section section-roadmap">
        <div class="modal-section-header tone-roadmap">
          <span class="modal-section-icon">${milestoneSvg}</span>
          <span>Roadmap Milestones</span>
        </div>
        ${roadmapPickerHtml}
      </div>
      <div class="modal-section section-issues">
        <div class="modal-section-header tone-issues">
          <span class="modal-section-icon chip-icon" aria-hidden="true">${issueIcon}</span>
          <span>GitHub Issues</span>
        </div>
        ${issuePickerHtml}
      </div>
    `.trim();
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

  const MODEL_TAG_SYNTAX_RE = /^[a-z0-9](?:[a-z0-9._/@-]*[a-z0-9])?$/;
  const MODEL_EFFORT_TIERS = ['medium', 'high', 'xhigh', 'max', 'low'];
  const MODEL_EFFORT_SUFFIX_RE = /^([a-z0-9-]+)-(low|medium|high|xhigh|max)$/;

  function parseModelVersionTuple(rawVersion) {
    return String(rawVersion || '')
      .split(/[.-]/)
      .filter(Boolean)
      .map((part) => parseInt(part, 10) || 0);
  }

  function compareModelVersionTuples(a, b) {
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i += 1) {
      const va = a[i] || 0;
      const vb = b[i] || 0;
      if (va !== vb) return va - vb;
    }
    return 0;
  }

  function parseModalModelEntry(model) {
    if (!model || typeof model !== 'object' || typeof model.id !== 'string' || !model.id.trim()) {
      return null;
    }
    const id = model.id.trim();
    const lower = id.toLowerCase();
    if (lower === 'gemini-pro-orchestrator') {
      return { id, lower, kind: 'orchestrator', variant: 'carbon', family: 'orchestrator', version: [1], effort: null };
    }
    const orchMatch = lower.match(/^gemini-pro-orchestrator-([a-z0-9-]+)$/);
    if (orchMatch) {
      return { id, lower, kind: 'orchestrator', variant: orchMatch[1], family: `orchestrator-${orchMatch[1]}`, version: [1], effort: null };
    }
    if (lower.startsWith('openai/gpt-oss')) {
      return { id, lower, kind: 'gpt-oss', family: 'gpt-oss', version: [1], effort: 'medium' };
    }
    const geminiMatch = lower.match(/^gemini-(\d+(?:\.\d+)*)-([a-z0-9-]+)-(low|medium|high|xhigh|max)$/);
    if (geminiMatch) {
      return { id, lower, kind: 'tiered', vendor: 'gemini', family: geminiMatch[2], version: parseModelVersionTuple(geminiMatch[1]), effort: geminiMatch[3] };
    }
    const claudeMatch = lower.match(/^claude-([a-z0-9]+)-(\d+(?:-\d+)*)-(low|medium|high|xhigh|max)$/);
    if (claudeMatch) {
      return { id, lower, kind: 'tiered', vendor: 'claude', family: claudeMatch[1], version: parseModelVersionTuple(claudeMatch[2]), effort: claudeMatch[3] };
    }
    return { id, lower, kind: 'other', family: null, version: [0], effort: null };
  }

  /**
   * Resolves a roadmap `[model:<tag>]` shorthand alias or exact model ID against `availableModels`,
   * defaulting family-only tags (`hydrogen`, `carbon`, `argon`, `flash`, `opus`, `sonnet`) to `Medium`
   * in the latest discovered family version.
   *
   * @param {string} tag
   * @param {Array<{ id: string, label?: string }>} [availableModels=FALLBACK_AGY_MODELS]
   * @returns {string|null}
   */
  function resolveModelIdForTag(tag, availableModels = FALLBACK_AGY_MODELS) {
    if (typeof tag !== 'string' || !tag.trim()) {
      throw new TypeError('CRITICAL: tag must be a non-empty string.');
    }
    if (!Array.isArray(availableModels)) {
      throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
    }
    let clean = tag.trim();
    const bracketMatch = clean.match(/^\[\s*model:\s*([^\]]+?)\s*\]$/i);
    if (bracketMatch) clean = bracketMatch[1].trim();
    const normalized = clean.toLowerCase();
    if (!MODEL_TAG_SYNTAX_RE.test(normalized)) {
      throw new Error(`CRITICAL: Invalid model tag '${tag}'. Expected alphanumeric model id or canonical tag.`);
    }
    if (normalized === 'default') return 'default';
    if (availableModels.length === 0) return null;

    const parsedEntries = availableModels.map(parseModalModelEntry).filter(Boolean);
    const dashNormalized = normalized.replace(/_/g, '-');
    const exact = parsedEntries.find((entry) => entry.lower === normalized)
      || (dashNormalized !== normalized ? parsedEntries.find((entry) => entry.lower === dashNormalized) : null);
    if (exact) return exact.id;

    if (dashNormalized === 'orchestrator' || dashNormalized === 'orchestrator-carbon') {
      const orch = parsedEntries.find((e) => e.kind === 'orchestrator' && e.variant === 'carbon');
      return orch ? orch.id : null;
    }
    if (dashNormalized.startsWith('orchestrator-')) {
      const targetVariant = dashNormalized.slice('orchestrator-'.length);
      const orchVar = parsedEntries.find((e) => e.kind === 'orchestrator' && e.variant === targetVariant);
      return orchVar ? orchVar.id : null;
    }
    if (dashNormalized === 'gpt-oss' || dashNormalized === 'gpt-oss-120b') {
      const gpt = parsedEntries.find((e) => e.kind === 'gpt-oss');
      return gpt ? gpt.id : null;
    }

    let baseFamily = dashNormalized;
    let requestedEffort = null;
    const effortMatch = dashNormalized.match(MODEL_EFFORT_SUFFIX_RE);
    if (effortMatch) {
      baseFamily = effortMatch[1];
      requestedEffort = effortMatch[2];
    }
    let vendorFilter = null;
    let requestedVersion = null;
    const geminiVersionedMatch = baseFamily.match(/^gemini-(\d+(?:[.-]\d+)*)-([a-z0-9-]+)$/);
    const claudeVersionedMatch = baseFamily.match(/^claude-([a-z0-9]+)-(\d+(?:[.-]\d+)*)$/);
    if (geminiVersionedMatch) {
      vendorFilter = 'gemini';
      requestedVersion = parseModelVersionTuple(geminiVersionedMatch[1]);
      baseFamily = geminiVersionedMatch[2];
    } else if (claudeVersionedMatch) {
      vendorFilter = 'claude';
      requestedVersion = parseModelVersionTuple(claudeVersionedMatch[2]);
      baseFamily = claudeVersionedMatch[1];
    } else if (baseFamily.startsWith('gemini-') && baseFamily.length > 7) {
      vendorFilter = 'gemini';
      baseFamily = baseFamily.slice(7);
    } else if (baseFamily.startsWith('claude-') && baseFamily.length > 7) {
      vendorFilter = 'claude';
      baseFamily = baseFamily.slice(7);
    }

    const familyCandidates = parsedEntries.filter((entry) => (
      entry.kind === 'tiered' &&
      entry.family === baseFamily &&
      (!vendorFilter || entry.vendor === vendorFilter) &&
      (!requestedVersion || compareModelVersionTuples(entry.version, requestedVersion) === 0)
    ));
    if (familyCandidates.length === 0) return null;

    if (requestedEffort) {
      const withEffort = familyCandidates.filter((entry) => entry.effort === requestedEffort);
      if (withEffort.length === 0) return null;
      withEffort.sort((a, b) => compareModelVersionTuples(b.version, a.version));
      return withEffort[0].id;
    }

    let latestVersion = familyCandidates[0].version;
    for (let i = 1; i < familyCandidates.length; i += 1) {
      if (compareModelVersionTuples(familyCandidates[i].version, latestVersion) > 0) {
        latestVersion = familyCandidates[i].version;
      }
    }
    const latestPool = familyCandidates.filter((entry) => compareModelVersionTuples(entry.version, latestVersion) === 0);
    for (const preferredEffort of MODEL_EFFORT_TIERS) {
      const hit = latestPool.find((entry) => entry.effort === preferredEffort);
      if (hit) return hit.id;
    }
    return latestPool[0].id;
  }

  /**
   * Resolves the first matching `recommendedModel` details (milestoneId, tag, modelId, modelLabel)
   * across selected roadmap milestone/subtask IDs.
   *
   * @param {Array<object>} roadmapOrCatalog
   * @param {Array<string>} milestoneIds
   * @param {Array<{ id: string, label?: string }>} [availableModels=FALLBACK_AGY_MODELS]
   * @returns {{ milestoneId: string, tag: string, modelId: string, modelLabel: string }|null}
   */
  function resolveRecommendedModelDetailsForMilestones(roadmapOrCatalog, milestoneIds, availableModels = FALLBACK_AGY_MODELS) {
    if (!Array.isArray(roadmapOrCatalog)) {
      throw new TypeError('CRITICAL: roadmapOrCatalog must be an Array.');
    }
    if (!Array.isArray(milestoneIds)) {
      throw new TypeError('CRITICAL: milestoneIds must be an Array.');
    }
    if (!Array.isArray(availableModels)) {
      throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
    }
    if (milestoneIds.length === 0 || roadmapOrCatalog.length === 0) return null;

    const effectiveModels = availableModels.length > 0 ? availableModels : FALLBACK_AGY_MODELS;
    const hasNestedSubs = roadmapOrCatalog.some((entry) => entry && Array.isArray(entry.subTasks));
    const catalog = hasNestedSubs
      ? requireChipPicker().buildRoadmapPickerCatalog(roadmapOrCatalog)
      : roadmapOrCatalog;
    const byId = new Map();
    for (const entry of catalog) {
      if (entry && typeof entry.id === 'string' && entry.id.trim()) {
        byId.set(entry.id.trim().toLowerCase(), entry);
      }
    }

    for (const rawId of milestoneIds) {
      if (typeof rawId !== 'string' || !rawId.trim()) continue;
      const entry = byId.get(rawId.trim().toLowerCase());
      if (!entry) continue;
      const recTag = typeof entry.recommendedModel === 'string' ? entry.recommendedModel.trim() : '';
      if (!recTag || !MODEL_TAG_SYNTAX_RE.test(recTag.toLowerCase())) continue;
      const resolved = resolveModelIdForTag(recTag, effectiveModels);
      if (resolved) {
        const matchedModel = effectiveModels.find((m) => m && m.id === resolved);
        const modelLabel = resolved === 'default'
          ? 'Workspace Default'
          : (matchedModel && typeof matchedModel.label === 'string' && matchedModel.label.trim()
              ? matchedModel.label.trim()
              : resolved);
        return {
          milestoneId: entry.id.trim(),
          tag: recTag.toLowerCase(),
          modelId: resolved,
          modelLabel
        };
      }
    }
    return null;
  }

  /**
   * Resolves the first matching `recommendedModel` ID across selected roadmap milestone/subtask IDs.
   *
   * @param {Array<object>} roadmapOrCatalog
   * @param {Array<string>} milestoneIds
   * @param {Array<{ id: string, label?: string }>} [availableModels=FALLBACK_AGY_MODELS]
   * @returns {string|null}
   */
  function resolveRecommendedModelForMilestones(roadmapOrCatalog, milestoneIds, availableModels = FALLBACK_AGY_MODELS) {
    const details = resolveRecommendedModelDetailsForMilestones(roadmapOrCatalog, milestoneIds, availableModels);
    return details ? details.modelId : null;
  }

  function rankModalModelComplexity(modelTagOrId) {
    if (typeof modelTagOrId !== 'string' || !modelTagOrId.trim()) return 0;
    const clean = modelTagOrId.trim().toLowerCase().replace(/^model:\s*/i, '').replace(/_/g, '-');
    if (!clean || clean === 'default') return 0;
    let effortBonus = 2;
    const effortMatch = clean.match(/-(low|medium|high|xhigh|max)$/);
    if (effortMatch) {
      const eff = effortMatch[1];
      effortBonus = eff === 'low' ? 1 : (eff === 'medium' ? 2 : (eff === 'high' ? 3 : (eff === 'xhigh' ? 4 : 5)));
    }
    let familyRank = 25;
    if (clean.includes('orchestrator')) familyRank = 75;
    else if (clean.includes('opus')) familyRank = 65;
    else if (clean.includes('carbon')) familyRank = 60;
    else if (clean.includes('argon')) familyRank = 50;
    else if (clean.includes('sonnet')) familyRank = 45;
    else if (clean.includes('neon')) familyRank = 35;
    else if (clean.includes('gpt-oss')) familyRank = 30;
    else if (clean.includes('hydrogen')) familyRank = 20;
    else if (clean.includes('flash')) familyRank = 10;
    return familyRank + effortBonus;
  }

  /**
   * Resolves the highest-complexity matching `recommendedModel` details (from GitHub `model:<tag>` label
   * or inline `[model:<tag>]` tag) across selected GitHub issue references (`#108`, `108`).
   *
   * @param {Array<object>} issuesOrCatalog
   * @param {Array<string|number>} issueRefs
   * @param {Array<{ id: string, label?: string }>} [availableModels=FALLBACK_AGY_MODELS]
   * @returns {{ sourceKind: 'issue', issueId: string, milestoneId: string, tag: string, modelId: string, modelLabel: string }|null}
   */
  function resolveRecommendedModelDetailsForIssues(issuesOrCatalog, issueRefs, availableModels = FALLBACK_AGY_MODELS) {
    if (!Array.isArray(issuesOrCatalog)) {
      throw new TypeError('CRITICAL: issuesOrCatalog must be an Array.');
    }
    if (!Array.isArray(issueRefs)) {
      throw new TypeError('CRITICAL: issueRefs must be an Array.');
    }
    if (!Array.isArray(availableModels)) {
      throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
    }
    if (issueRefs.length === 0 || issuesOrCatalog.length === 0) return null;

    const effectiveModels = availableModels.length > 0 ? availableModels : FALLBACK_AGY_MODELS;
    const needsCatalogNormalize = issuesOrCatalog.some(
      (entry) => entry && (Array.isArray(entry.labels) || Array.isArray(entry.subIssues) || entry.recommendedModel === undefined)
    );
    const catalog = needsCatalogNormalize
      ? requireChipPicker().buildIssuePickerCatalog(issuesOrCatalog)
      : issuesOrCatalog;

    const byNum = new Map();
    for (const entry of catalog) {
      if (entry && Number.isInteger(Number(entry.number)) && Number(entry.number) > 0) {
        byNum.set(Number(entry.number), entry);
      }
    }

    let bestDetails = null;
    let bestRank = -1;
    for (const rawRef of issueRefs) {
      const num = typeof rawRef === 'number'
        ? rawRef
        : parseInt(String(rawRef || '').trim().replace(/^(?:\[)?(?:#|GH-|issue-)/i, ''), 10);
      if (!Number.isInteger(num) || num <= 0) continue;
      const entry = byNum.get(num);
      if (!entry) continue;
      const recTag = typeof entry.recommendedModel === 'string' ? entry.recommendedModel.trim() : '';
      if (!recTag || !MODEL_TAG_SYNTAX_RE.test(recTag.toLowerCase())) continue;
      const resolved = resolveModelIdForTag(recTag, effectiveModels);
      if (resolved) {
        const rank = rankModalModelComplexity(resolved);
        if (rank > bestRank) {
          bestRank = rank;
          const matchedModel = effectiveModels.find((m) => m && m.id === resolved);
          const modelLabel = resolved === 'default'
            ? 'Workspace Default'
            : (matchedModel && typeof matchedModel.label === 'string' && matchedModel.label.trim()
                ? matchedModel.label.trim()
                : resolved);
          const issueId = `#${num}`;
          bestDetails = {
            sourceKind: 'issue',
            issueId,
            milestoneId: issueId,
            tag: recTag.toLowerCase(),
            modelId: resolved,
            modelLabel
          };
        }
      }
    }
    return bestDetails;
  }

  /**
   * Resolves the first matching `recommendedModel` ID across selected GitHub issue references.
   *
   * @param {Array<object>} issuesOrCatalog
   * @param {Array<string|number>} issueRefs
   * @param {Array<{ id: string, label?: string }>} [availableModels=FALLBACK_AGY_MODELS]
   * @returns {string|null}
   */
  function resolveRecommendedModelForIssues(issuesOrCatalog, issueRefs, availableModels = FALLBACK_AGY_MODELS) {
    const details = resolveRecommendedModelDetailsForIssues(issuesOrCatalog, issueRefs, availableModels);
    return details ? details.modelId : null;
  }

  /**
   * Resolves the first matching predefined `executionMode` (`mode:plan`, `mode:goal`, `mode:boost`, `mode:standard`)
   * across selected GitHub issue references.
   *
   * @param {Array<object>} issuesOrCatalog
   * @param {Array<string|number>} issueRefs
   * @returns {'standard'|'plan'|'goal'|'boost'|null}
   */
  function resolveRecommendedExecutionModeForIssues(issuesOrCatalog, issueRefs) {
    if (!Array.isArray(issuesOrCatalog)) {
      throw new TypeError('CRITICAL: issuesOrCatalog must be an Array.');
    }
    if (!Array.isArray(issueRefs)) {
      throw new TypeError('CRITICAL: issueRefs must be an Array.');
    }
    if (issueRefs.length === 0 || issuesOrCatalog.length === 0) {
      return null;
    }
    const validModes = new Set(['standard', 'plan', 'goal', 'boost']);
    const needsCatalogNormalize = issuesOrCatalog.some(
      (entry) => entry && (Array.isArray(entry.labels) || Array.isArray(entry.subIssues) || entry.executionMode === undefined)
    );
    const catalog = needsCatalogNormalize
      ? requireChipPicker().buildIssuePickerCatalog(issuesOrCatalog)
      : issuesOrCatalog;
    const byNum = new Map();
    for (const entry of catalog) {
      if (entry && Number.isInteger(Number(entry.number)) && Number(entry.number) > 0) {
        byNum.set(Number(entry.number), entry);
      }
    }
    for (const rawRef of issueRefs) {
      const num = typeof rawRef === 'number'
        ? rawRef
        : parseInt(String(rawRef || '').trim().replace(/^(?:\[)?(?:#|GH-|issue-)/i, ''), 10);
      if (!Number.isInteger(num) || num <= 0) continue;
      const entry = byNum.get(num);
      if (entry && typeof entry.executionMode === 'string' && validModes.has(entry.executionMode.trim().toLowerCase())) {
        return /** @type {'standard'|'plan'|'goal'|'boost'} */ (entry.executionMode.trim().toLowerCase());
      }
    }
    return null;
  }

  /**
   * Computes the visual badge and select-highlight state for a roadmap- or issue-recommended AI model.
   *
   * @param {{ sourceKind?: 'roadmap'|'issue', issueId?: string, milestoneId: string, tag: string, modelId: string, modelLabel?: string }|null} recommendedInfo
   * @param {string} currentModelId
   * @returns {{ mode: 'none'|'preselected'|'overridden', isPreselected: boolean, isOverridden: boolean, text: string, tooltip: string, className: string }}
   */
  function computeModelRecommendationBadgeState(recommendedInfo, currentModelId) {
    if (recommendedInfo !== null && recommendedInfo !== undefined && typeof recommendedInfo !== 'object') {
      throw new TypeError('CRITICAL: recommendedInfo must be an object or null.');
    }
    if (currentModelId !== undefined && currentModelId !== null && typeof currentModelId !== 'string') {
      throw new TypeError('CRITICAL: currentModelId must be a string when provided.');
    }
    if (!recommendedInfo || typeof recommendedInfo.modelId !== 'string' || !recommendedInfo.modelId.trim()) {
      return {
        mode: 'none',
        isPreselected: false,
        isOverridden: false,
        text: '',
        tooltip: '',
        className: 'lw-model-badge hidden'
      };
    }
    const sourceRef = recommendedInfo.issueId || recommendedInfo.milestoneId;
    const isIssueSource = recommendedInfo.sourceKind === 'issue' || String(sourceRef || '').startsWith('#');
    const iconPrefix = isIssueSource ? '\u2299' : '\u2691';
    const tagDisplay = isIssueSource ? `label model:${recommendedInfo.tag}` : `[model:${recommendedInfo.tag}]`;
    const normalizedCurrent = typeof currentModelId === 'string' ? currentModelId.trim() : '';
    const isMatch = normalizedCurrent === recommendedInfo.modelId.trim();
    if (isMatch) {
      return {
        mode: 'preselected',
        isPreselected: true,
        isOverridden: false,
        text: `${iconPrefix} From ${sourceRef}`,
        tooltip: `Preselected from ${sourceRef} ${tagDisplay}`,
        className: 'lw-model-badge is-preselected'
      };
    }
    const modelDisplay = (typeof recommendedInfo.modelLabel === 'string' && recommendedInfo.modelLabel.trim())
      ? recommendedInfo.modelLabel.trim()
      : recommendedInfo.modelId;
    return {
      mode: 'overridden',
      isPreselected: false,
      isOverridden: true,
      text: `${sourceRef} recommends ${modelDisplay}`,
      tooltip: `Click to re-apply ${sourceRef} ${tagDisplay} (${modelDisplay})`,
      className: 'lw-model-badge is-overridden'
    };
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

  /**
   * Builds the redesigned Launch Worker Session modal HTML (#75) with matching worker-card
   * icons (`MILESTONE_SVG`, `ISSUE_ICON`, `GIT_WORKTREE_SVG` / `GIT_BRANCH_SVG`, `AI_MODEL_SVG`),
   * reusable Roadmap & Issues chip pickers, Git section, and AI Model & Instructions section.
   *
   * @param {object} params
   * @returns {string}
   */
  function buildLaunchWorkerForm(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('CRITICAL: params must be a non-null object.');
    }
    if (
      typeof params.title !== 'string' ||
      (params.roadmapOptionsHtml !== undefined && typeof params.roadmapOptionsHtml !== 'string') ||
      (params.roadmapOptionsHtml === undefined && !Array.isArray(params.roadmap))
    ) {
      throw new TypeError('CRITICAL: title and roadmapOptionsHtml must be strings.');
    }
    if (params.errorMessage !== undefined && typeof params.errorMessage !== 'string') {
      throw new TypeError('CRITICAL: params.errorMessage must be a string when provided.');
    }

    const chipPicker = requireChipPicker();
    const milestoneSvg = chipPicker.getMilestoneSvg();
    const issueIcon = chipPicker.getIssueIcon();
    const gitWorktreeSvg = chipPicker.getGitWorktreeSvg();
    const gitBranchSvg = chipPicker.getGitBranchSvg();
    const aiModelSvg = chipPicker.AI_MODEL_SVG;

    const roadmapCatalog = Array.isArray(params.roadmapCatalog)
      ? params.roadmapCatalog
      : chipPicker.buildRoadmapPickerCatalog(Array.isArray(params.roadmap) ? params.roadmap : []);
    const issueCatalog = Array.isArray(params.issueCatalog)
      ? params.issueCatalog
      : chipPicker.buildIssuePickerCatalog(Array.isArray(params.issuesCatalog) ? params.issuesCatalog : []);

    const selectedRoadmapIds = Array.isArray(params.roadmapItemIds)
      ? chipPicker.normalizePickerValues('roadmap', params.roadmapItemIds)
      : (typeof params.roadmapItemId === 'string' && params.roadmapItemId.trim()
          ? chipPicker.normalizePickerValues('roadmap', [params.roadmapItemId])
          : extractSelectedFromOptionsHtml(params.roadmapOptionsHtml));

    const selectedIssues = Array.isArray(params.issues)
      ? chipPicker.normalizePickerValues('issues', params.issues)
      : [];

    const branchStrategy = typeof params.branchStrategy === 'string' && params.branchStrategy.trim()
      ? params.branchStrategy.trim()
      : 'isolated_worktree';
    const gitIconHtml = branchStrategy === 'current_branch' ? gitBranchSvg : gitWorktreeSvg;

    const effectiveModels = (Array.isArray(params.availableModels) && params.availableModels.length > 0)
      ? params.availableModels
      : FALLBACK_AGY_MODELS;
    const recommendedModelInfo = resolveRecommendedModelDetailsForMilestones(roadmapCatalog, selectedRoadmapIds, effectiveModels)
      || resolveRecommendedModelDetailsForIssues(issueCatalog, selectedIssues, effectiveModels);
    const recommendedModelId = recommendedModelInfo ? recommendedModelInfo.modelId : null;
    const selectedModelId = recommendedModelId || params.activeModelId || effectiveModels[0].id;
    const modelOptionsHtml = typeof params.modelOptionsHtml === 'string'
      ? params.modelOptionsHtml
      : buildModelOptionsHtml(params.availableModels, selectedModelId);
    const badgeState = computeModelRecommendationBadgeState(recommendedModelInfo, selectedModelId);
    const badgeActionAttrs = badgeState.isOverridden ? ' role="button" tabindex="0"' : '';
    const validExecModes = new Set(['standard', 'plan', 'goal', 'boost']);
    const explicitMode = (typeof params.executionMode === 'string' && validExecModes.has(params.executionMode.trim().toLowerCase()))
      ? params.executionMode.trim().toLowerCase()
      : null;
    const selectedExecMode = explicitMode || resolveRecommendedExecutionModeForIssues(issueCatalog, selectedIssues) || 'standard';
    const errMsg = params.errorMessage ? params.errorMessage.trim() : '';
    const errorHtml = errMsg
      ? `<div class="git-dropdown-error" id="launch-worker-error" role="alert" style="margin-bottom:10px">${escapeAttrHtml(errMsg)}</div>`
      : `<div class="git-dropdown-error hidden" id="launch-worker-error" role="alert" style="margin-bottom:10px"></div>`;

    const roadmapPickerHtml = chipPicker.renderChipPickerHtml({
      kind: 'roadmap',
      pickerId: 'lw-rm',
      valueInputId: 'inp-lw-rm',
      searchInputId: 'inp-lw-rm-search',
      selectedValues: selectedRoadmapIds,
      catalog: roadmapCatalog,
      placeholder: 'Search R# or milestone title…'
    });

    const issuePickerHtml = chipPicker.renderChipPickerHtml({
      kind: 'issues',
      pickerId: 'lw-issue',
      valueInputId: 'inp-lw-issue',
      searchInputId: 'inp-lw-issue-search',
      selectedValues: selectedIssues,
      catalog: issueCatalog,
      placeholder: 'Search #issue, title, or type #123…'
    });

    return `
      ${errorHtml}
      <div class="form-group modal-top-title-group">
        <label for="inp-lw-title">Worker Session Title / Focus</label>
        <input id="inp-lw-title" value="${params.title}" placeholder="Worker session title" />
      </div>
      <div class="modal-section section-roadmap">
        <div class="modal-section-header tone-roadmap">
          <span class="modal-section-icon">${milestoneSvg}</span>
          <span>Roadmap Items</span>
        </div>
        ${roadmapPickerHtml}
      </div>
      <div class="modal-section section-issues">
        <div class="modal-section-header tone-issues">
          <span class="modal-section-icon chip-icon" aria-hidden="true">${issueIcon}</span>
          <span>GitHub Issues / Bugs</span>
        </div>
        ${issuePickerHtml}
      </div>
      <div class="modal-section section-git">
        <div class="modal-section-header tone-git">
          <span class="modal-section-icon" id="lw-git-strategy-icon">${gitIconHtml}</span>
          <span>Git</span>
        </div>
        <div class="form-group" style="min-width:0;margin-bottom:0">
          <label for="inp-lw-branch-strategy">Branch &amp; Worktree Strategy</label>
          <select id="inp-lw-branch-strategy">
            <option value="isolated_worktree"${branchStrategy === 'isolated_worktree' ? ' selected' : ''}>Dedicated Worktree (Isolated Branch)</option>
            <option value="current_branch"${branchStrategy === 'current_branch' ? ' selected' : ''}>Current Branch (In-place)</option>
            <option value="custom_branch"${branchStrategy === 'custom_branch' ? ' selected' : ''}>Custom Feature Branch</option>
          </select>
        </div>
        <div class="form-group" id="grp-lw-custom-branch" style="display:${branchStrategy === 'custom_branch' ? 'flex' : 'none'};margin-top:8px;margin-bottom:0">
          <label for="inp-lw-custom-branch">Custom Branch Name</label>
          <input id="inp-lw-custom-branch" placeholder="feat/my-custom-feature" />
        </div>
      </div>
      <div class="modal-section section-ai">
        <div class="modal-section-header tone-ai">
          <span class="modal-section-icon">${aiModelSvg}</span>
          <span>AI Model &amp; Instructions</span>
        </div>
        <div class="modal-two-col-grid" style="margin-bottom:8px">
          <div class="form-group" style="min-width:0;margin-bottom:0">
            <div class="lw-model-label-row">
              <label for="inp-lw-model">AI Model</label>
              <span id="lw-model-badge" class="${badgeState.className}" title="${escapeAttrHtml(badgeState.tooltip)}"${badgeActionAttrs}>${escapeAttrHtml(badgeState.text)}</span>
            </div>
            <select id="inp-lw-model"${badgeState.isPreselected ? ' class="is-roadmap-preselected"' : ''}>${modelOptionsHtml}</select>
          </div>
          <div class="form-group" style="min-width:0;margin-bottom:0">
            <label for="inp-lw-mode">Execution Mode</label>
            <select id="inp-lw-mode">
              <option value="standard"${selectedExecMode === 'standard' ? ' selected' : ''}>Standard Execution</option>
              <option value="plan"${selectedExecMode === 'plan' ? ' selected' : ''}>Plan First (/plan)</option>
              <option value="goal"${selectedExecMode === 'goal' ? ' selected' : ''}>Autonomous Goal (/goal)</option>
              <option value="boost"${selectedExecMode === 'boost' ? ' selected' : ''}>Deep Boost (/boost)</option>
            </select>
          </div>
        </div>
        <div class="form-group" style="min-width:0;margin-bottom:0">
          <label for="inp-lw-instructions">Additional Instructions (Optional)</label>
          <textarea id="inp-lw-instructions" rows="2" style="width:100%;box-sizing:border-box;resize:vertical;font-family:inherit;font-size:12px;padding:7px 9px" placeholder="Specific focus areas, test requirements, or constraints..."></textarea>
        </div>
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

  /**
   * Opens the redesigned Edit Worker Details modal (#74) with multi-select Roadmap & Issue
   * chips, live search pickers, and multi-milestone persistence (`roadmapItemIds` + `roadmapItemId`).
   *
   * @param {object} ctx
   * @returns {Function}
   */
  function promptEditSession(ctx) {
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) {
      throw new TypeError('CRITICAL: ctx must be a non-null plain object.');
    }
    const { doc, sess, roadmap, issues: workspaceIssues, escapeHtml, buildRoadmapOptions, apiCall, loadIssues, onCompleted, onError } = ctx;
    assertDocument(doc);
    if (!sess || typeof sess !== 'object' || typeof sess.conversationId !== 'string' || !sess.conversationId.trim()) {
      throw new TypeError('CRITICAL: ctx.sess with a valid conversationId is required.');
    }
    if (loadIssues !== undefined && typeof loadIssues !== 'function') {
      throw new TypeError('CRITICAL: ctx.loadIssues must be a function when provided.');
    }

    const chipPicker = requireChipPicker();
    const convId = sess.conversationId;
    const rawCurrentTitle = sess.title || sess.annotationTitle || sess.summary || `Session ${convId.slice(0, 8)}`;
    const initialRoadmapIds = (root.SolonyChipPopovers && typeof root.SolonyChipPopovers.resolveSessionRoadmapItems === 'function')
      ? root.SolonyChipPopovers.resolveSessionRoadmapItems(sess)
      : chipPicker.normalizePickerValues('roadmap', sess.roadmapItemIds || sess.roadmapItemId || []);
    const prefillIssueList = (Array.isArray(sess.issues) && sess.issues.length > 0)
      ? chipPicker.normalizePickerValues('issues', sess.issues)
      : chipPicker.normalizePickerValues('issues', sess.issue || '');
    const currentTitle = (root.SolonyCards && typeof root.SolonyCards.formatCardDisplayTitle === 'function')
      ? root.SolonyCards.formatCardDisplayTitle(rawCurrentTitle, {
          stripMilestone: initialRoadmapIds.length > 0,
          roadmapItemId: initialRoadmapIds[0] || sess.roadmapItemId || null,
          roadmapItemIds: initialRoadmapIds,
          stripIssue: prefillIssueList.length > 0,
          issue: sess.issue,
          issues: prefillIssueList
        })
      : rawCurrentTitle;
    const prefillIssue = prefillIssueList.join(', ');

    const roadmapCatalog = chipPicker.buildRoadmapPickerCatalog(Array.isArray(roadmap) ? roadmap : []);
    const issueCatalog = chipPicker.buildIssuePickerCatalog(Array.isArray(workspaceIssues) ? workspaceIssues : []);
    const escFn = typeof escapeHtml === 'function' ? escapeHtml : escapeAttrHtml;
    const rmOptsHtml = typeof buildRoadmapOptions === 'function' ? buildRoadmapOptions(roadmap, initialRoadmapIds[0] || '') : '';

    const html = buildEditSessionForm({
      title: escFn(currentTitle),
      roadmapOptionsHtml: rmOptsHtml,
      roadmapCatalog,
      issueCatalog,
      roadmapItemIds: initialRoadmapIds,
      issues: prefillIssueList,
      issue: escFn(prefillIssue)
    });

    let rmPicker = null;
    let issuePicker = null;

    const confirmAction = openModal(
      doc,
      'Edit Worker Details',
      html,
      async () => {
        const errEl = doc.getElementById('edit-session-error');
        if (errEl) {
          errEl.textContent = '';
          if (errEl.classList && typeof errEl.classList.add === 'function') {
            errEl.classList.add('hidden');
          }
        }

        try {
          const titleEl = doc.getElementById('inp-ed-title');
          const title = titleEl ? titleEl.value.trim() : currentTitle;

          let roadmapItemIds = [];
          if (rmPicker) {
            roadmapItemIds = rmPicker.commitPendingInput();
          } else {
            const rawRm = doc.getElementById('inp-ed-rm')?.value || '';
            roadmapItemIds = chipPicker.normalizePickerValues('roadmap', rawRm);
          }
          const roadmapItemId = roadmapItemIds.length > 0 ? roadmapItemIds[0] : null;

          let issues = [];
          const searchIssueEl = doc.getElementById('inp-ed-issue-search');
          const pendingSearchIssue = searchIssueEl && typeof searchIssueEl.value === 'string' ? searchIssueEl.value.trim() : '';
          const rawHiddenIssue = doc.getElementById('inp-ed-issue')?.value ?? '';
          if (issuePicker) {
            const baseSelected = issuePicker.getSelected();
            const combinedRaw = [...baseSelected, ...(pendingSearchIssue ? [pendingSearchIssue] : [])].join(', ');
            issues = parseEditSessionIssuesInput(combinedRaw);
            if (pendingSearchIssue) {
              issuePicker.setSelected(issues, { silent: true });
              if (searchIssueEl) searchIssueEl.value = '';
            }
          } else {
            issues = parseEditSessionIssuesInput(String(rawHiddenIssue).trim());
          }
          const issue = issues.length > 0 ? issues[0] : null;

          const nextState = await apiCall('/api/session-update', 'POST', {
            conversationId: convId,
            title,
            roadmapItemId,
            roadmapItemIds,
            issue,
            issues
          });
          closeModal(doc);
          onCompleted(nextState);
        } catch (err) {
          const cleanErr = String(err?.message || err || 'Invalid session details').replace(/^CRITICAL:\s*/i, '');
          if (errEl) {
            errEl.textContent = cleanErr;
            if (errEl.classList && typeof errEl.classList.remove === 'function') {
              errEl.classList.remove('hidden');
            }
          }
          if (typeof onError === 'function') {
            onError(err);
          } else {
            throw err;
          }
        }
      },
      { wide: true }
    );

    rmPicker = chipPicker.mountChipPicker(doc, {
      kind: 'roadmap',
      pickerId: 'ed-rm',
      valueInputId: 'inp-ed-rm',
      searchInputId: 'inp-ed-rm-search',
      initialValues: initialRoadmapIds,
      catalog: roadmapCatalog
    });

    issuePicker = chipPicker.mountChipPicker(doc, {
      kind: 'issues',
      pickerId: 'ed-issue',
      valueInputId: 'inp-ed-issue',
      searchInputId: 'inp-ed-issue-search',
      initialValues: prefillIssueList,
      catalog: issueCatalog
    });

    if (typeof loadIssues === 'function') {
      Promise.resolve(loadIssues())
        .then((freshIssues) => {
          if (Array.isArray(freshIssues) && issuePicker) {
            issuePicker.updateCatalog(chipPicker.buildIssuePickerCatalog(freshIssues));
          }
        })
        .catch(() => { /* best-effort issue catalog hydration */ });
    }

    confirmAction.pickers = { roadmap: rmPicker, issues: issuePicker };
    return confirmAction;
  }

  /**
   * Opens the configurable Launch Worker Session modal (#75) and handles multi-milestone &
   * multi-issue chip selection, milestone issue auto-prepopulation, preparation, conversation
   * launch, loading state, in-modal error reporting, and Retry recovery.
   *
   * @param {object} ctx
   * @returns {Function}
   */
  function promptLaunchWorkerSession(ctx) {
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) {
      throw new TypeError('CRITICAL: ctx must be a non-null plain object.');
    }
    const {
      doc,
      roadmap,
      issues: workspaceIssues,
      availableModels,
      activeModelId,
      preselectedMilestoneId,
      preselectedMilestoneIds,
      preselectedIssues,
      preselectedBundle,
      preselectedTitle,
      escapeHtml,
      buildRoadmapOptions,
      apiCall,
      loadIssues,
      startConversation,
      onLaunchStart,
      onCompleted,
      onError
    } = ctx;
    assertDocument(doc);
    if (startConversation !== undefined && typeof startConversation !== 'function') {
      throw new TypeError('CRITICAL: ctx.startConversation must be a function when provided.');
    }
    if (loadIssues !== undefined && typeof loadIssues !== 'function') {
      throw new TypeError('CRITICAL: ctx.loadIssues must be a function when provided.');
    }
    if (ctx.logger !== undefined && ctx.logger !== null && (typeof ctx.logger !== 'object' || typeof ctx.logger.error !== 'function')) {
      throw new TypeError('CRITICAL: ctx.logger must be an object with an error function when provided.');
    }

    const chipPicker = requireChipPicker();
    const escFn = typeof escapeHtml === 'function' ? escapeHtml : escapeAttrHtml;
    const initialTitle = preselectedTitle ? escFn(preselectedTitle) : '';
    const roadmapList = Array.isArray(roadmap) ? roadmap : [];
    const roadmapCatalog = chipPicker.buildRoadmapPickerCatalog(roadmapList);
    let issueCatalog = chipPicker.buildIssuePickerCatalog(Array.isArray(workspaceIssues) ? workspaceIssues : []);

    const initialRoadmapIds = Array.isArray(preselectedMilestoneIds)
      ? chipPicker.normalizePickerValues('roadmap', preselectedMilestoneIds)
      : (preselectedMilestoneId ? chipPicker.normalizePickerValues('roadmap', [preselectedMilestoneId]) : []);
    const initialRmId = initialRoadmapIds[0] || '';

    const initialIssues = preselectedIssues !== undefined
      ? chipPicker.normalizePickerValues('issues', preselectedIssues)
      : chipPicker.extractMilestoneLinkedIssueRefs(roadmapList, initialRoadmapIds);
    if (preselectedBundle !== undefined && preselectedBundle !== null && typeof preselectedBundle !== 'string') {
      throw new TypeError('CRITICAL: ctx.preselectedBundle must be a string or null when provided.');
    }
    const cleanPreselectedBundle = (typeof preselectedBundle === 'string' && preselectedBundle.trim())
      ? preselectedBundle.trim().toLowerCase().replace(/^bundle:\s*/i, '').trim()
      : null;

    const effectiveModels = (Array.isArray(availableModels) && availableModels.length > 0)
      ? availableModels
      : FALLBACK_AGY_MODELS;
    const defaultModelId = (typeof activeModelId === 'string' && activeModelId.trim())
      ? activeModelId.trim()
      : effectiveModels[0].id;
    const initialModelId = resolveRecommendedModelForMilestones(roadmapCatalog, initialRoadmapIds, effectiveModels)
      || resolveRecommendedModelForIssues(issueCatalog, initialIssues, effectiveModels)
      || defaultModelId;
    const initialExecMode = resolveRecommendedExecutionModeForIssues(issueCatalog, initialIssues) || 'standard';

    const rmOptsHtml = typeof buildRoadmapOptions === 'function'
      ? buildRoadmapOptions(roadmapList, initialRmId)
      : '';

    const html = buildLaunchWorkerForm({
      title: initialTitle,
      roadmapOptionsHtml: rmOptsHtml,
      roadmapCatalog,
      issueCatalog,
      roadmapItemIds: initialRoadmapIds,
      issues: initialIssues,
      availableModels,
      activeModelId: initialModelId,
      executionMode: initialExecMode
    });

    let isSubmitting = false;
    let attemptCount = 0;
    let cachedLaunch = null;
    let userEditedIssues = preselectedIssues !== undefined;
    let userMutatedIssuesAfterOpen = false;
    let userEditedModel = false;
    let userEditedMode = false;
    let latestRoadmapIds = initialRoadmapIds;
    let latestIssueRefs = initialIssues;
    let lwRmPicker = null;
    let lwIssuePicker = null;

    const resolveEffectiveBundleForSelection = (selectedRefs) => {
      if (!Array.isArray(selectedRefs) || selectedRefs.length === 0) return null;
      if (!userMutatedIssuesAfterOpen && cleanPreselectedBundle) {
        return cleanPreselectedBundle;
      }
      if (selectedRefs.length < 2) return null;
      const byNum = new Map(issueCatalog.map((c) => [Number(c.number), c]));
      const slugs = new Set();
      for (const ref of selectedRefs) {
        const num = parseInt(String(ref || '').replace(/\D+/g, ''), 10);
        const hit = byNum.get(num);
        if (!hit || !hit.bundle) return null;
        slugs.add(hit.bundle);
      }
      return slugs.size === 1 ? [...slugs][0] : null;
    };

    const buildClientLaunchSignature = (fields) => JSON.stringify({
      milestoneId: fields.milestoneId || null,
      roadmapItemIds: fields.roadmapItemIds || [],
      issues: fields.issues || [],
      issuesExplicit: Boolean(fields.issuesExplicit),
      ...(fields.bundle ? { bundle: fields.bundle } : {}),
      title: fields.title,
      executionMode: fields.executionMode,
      model: fields.model,
      branchStrategy: fields.branchStrategy,
      customBranch: fields.customBranch || null,
      customInstructions: fields.customInstructions || ''
    });

    const confirmAction = openModal(doc, 'Launch Worker Session', html, async () => {
      if (isSubmitting) return;

      const errEl = doc.getElementById('launch-worker-error');
      if (errEl) {
        errEl.textContent = '';
        if (errEl.classList && typeof errEl.classList.add === 'function') {
          errEl.classList.add('hidden');
        }
      }

      let roadmapItemIds = [];
      let selectedIssues = [];
      let pendingIssueTyped = false;
      try {
        if (lwRmPicker) {
          roadmapItemIds = lwRmPicker.commitPendingInput();
        } else {
          const rawRmVal = doc.getElementById('inp-lw-rm')?.value || '';
          roadmapItemIds = chipPicker.normalizePickerValues('roadmap', rawRmVal);
        }

        const issueSearchEl = doc.getElementById('inp-lw-issue-search');
        const rawPendingIssue = issueSearchEl && typeof issueSearchEl.value === 'string' ? issueSearchEl.value.trim() : '';
        if (rawPendingIssue) pendingIssueTyped = true;
        if (lwIssuePicker) {
          selectedIssues = lwIssuePicker.commitPendingInput();
        } else {
          const rawIssVal = doc.getElementById('inp-lw-issue')?.value || '';
          selectedIssues = chipPicker.normalizePickerValues('issues', rawIssVal);
        }
      } catch (validationErr) {
        const cleanMsg = formatLaunchErrorMessage(validationErr);
        if (errEl) {
          errEl.textContent = cleanMsg;
          if (errEl.classList && typeof errEl.classList.remove === 'function') {
            errEl.classList.remove('hidden');
          }
        }
        if (typeof onError === 'function') {
          onError(validationErr, roadmapItemIds[0] || null);
          return;
        }
        throw validationErr;
      }

      if (pendingIssueTyped) {
        userEditedIssues = true;
        userMutatedIssuesAfterOpen = true;
      }

      const milestoneId = roadmapItemIds.length > 0 ? roadmapItemIds[0] : null;
      const effectiveBundle = milestoneId ? null : resolveEffectiveBundleForSelection(selectedIssues);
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

      const fallbackTitle = milestoneId
        ? `Milestone ${milestoneId} Execution`
        : (effectiveBundle
            ? `Bundle ${effectiveBundle} (${selectedIssues.join(', ')})`
            : (selectedIssues.length > 0 ? `Issue ${selectedIssues[0]} Execution` : 'New Worker Initiative'));
      const title = rawTitle || fallbackTitle;
      const issuesExplicit = Boolean(userEditedIssues && selectedIssues.length === 0);

      isSubmitting = true;
      attemptCount += 1;
      const attempt = attemptCount;
      const startedAtMs = Date.now();
      let stage = 'prepare-launch';
      const requestSignature = buildClientLaunchSignature({
        milestoneId,
        roadmapItemIds,
        issues: selectedIssues,
        issuesExplicit,
        bundle: effectiveBundle,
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
        onLaunchStart(milestoneId, selectedIssues);
      }

      try {
        const preparePayload = {
          milestoneId,
          ...(roadmapItemIds.length > 1 ? { roadmapItemIds } : {}),
          ...(selectedIssues.length > 0 || userEditedIssues ? { issues: selectedIssues } : {}),
          ...(issuesExplicit ? { issuesExplicit: true } : {}),
          ...(effectiveBundle ? { bundle: effectiveBundle } : {}),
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
          onError(err, milestoneId, selectedIssues);
        } else {
          throw err;
        }
      }
    }, { wide: true });

    const resolveCombinedRecommendedInfo = (rmIds, issRefs) => (
      resolveRecommendedModelDetailsForMilestones(roadmapCatalog, rmIds, effectiveModels)
      || resolveRecommendedModelDetailsForIssues(issueCatalog, issRefs, effectiveModels)
    );

    const syncModelRecommendationUi = (rmIds, issRefs = latestIssueRefs) => {
      const currentModelSelect = doc.getElementById('inp-lw-model');
      const badgeEl = doc.getElementById('lw-model-badge');
      const recommendedInfo = resolveCombinedRecommendedInfo(rmIds, issRefs);
      const currentModelId = currentModelSelect ? currentModelSelect.value : '';
      const badgeState = computeModelRecommendationBadgeState(recommendedInfo, currentModelId);

      if (currentModelSelect && currentModelSelect.classList) {
        if (badgeState.isPreselected) {
          currentModelSelect.classList.add('is-roadmap-preselected');
        } else {
          currentModelSelect.classList.remove('is-roadmap-preselected');
        }
      }

      if (badgeEl) {
        badgeEl.textContent = badgeState.text;
        badgeEl.title = badgeState.tooltip;
        if (badgeEl.classList) {
          badgeEl.classList.remove('hidden', 'is-preselected', 'is-overridden');
          if (badgeState.mode === 'preselected') {
            badgeEl.classList.add('is-preselected');
          } else if (badgeState.mode === 'overridden') {
            badgeEl.classList.add('is-overridden');
          } else {
            badgeEl.classList.add('hidden');
          }
        }
        if (badgeState.isOverridden && recommendedInfo) {
          const reapplyRecommendedModel = () => {
            if (currentModelSelect) {
              currentModelSelect.value = recommendedInfo.modelId;
            }
            userEditedModel = false;
            syncModelRecommendationUi(latestRoadmapIds, latestIssueRefs);
          };
          badgeEl.onclick = reapplyRecommendedModel;
          badgeEl.onkeydown = (ev) => {
            if (ev && (ev.key === 'Enter' || ev.key === ' ')) {
              if (typeof ev.preventDefault === 'function') ev.preventDefault();
              reapplyRecommendedModel();
            }
          };
          if (typeof badgeEl.setAttribute === 'function') {
            badgeEl.setAttribute('role', 'button');
            badgeEl.setAttribute('tabindex', '0');
          }
        } else {
          badgeEl.onclick = null;
          badgeEl.onkeydown = null;
          if (typeof badgeEl.removeAttribute === 'function') {
            badgeEl.removeAttribute('role');
            badgeEl.removeAttribute('tabindex');
          }
        }
      }
    };

    lwIssuePicker = chipPicker.mountChipPicker(doc, {
      kind: 'issues',
      pickerId: 'lw-issue',
      valueInputId: 'inp-lw-issue',
      searchInputId: 'inp-lw-issue-search',
      initialValues: initialIssues,
      catalog: issueCatalog,
      onChange: (nextIssueRefs, meta) => {
        userEditedIssues = true;
        userMutatedIssuesAfterOpen = true;
        latestIssueRefs = nextIssueRefs;
        if (!userEditedModel) {
          const currentModelSelect = doc.getElementById('inp-lw-model');
          if (currentModelSelect) {
            const nextInfo = resolveCombinedRecommendedInfo(latestRoadmapIds, nextIssueRefs);
            currentModelSelect.value = nextInfo ? nextInfo.modelId : defaultModelId;
          }
        }
        if (!userEditedMode) {
          const modeSelectEl = doc.getElementById('inp-lw-mode');
          if (modeSelectEl) {
            modeSelectEl.value = resolveRecommendedExecutionModeForIssues(issueCatalog, nextIssueRefs) || 'standard';
          }
        }
        syncModelRecommendationUi(latestRoadmapIds, nextIssueRefs);
        if (meta && meta.action === 'add' && meta.value) {
          const titleInputEl = doc.getElementById('inp-lw-title');
          if (titleInputEl && typeof titleInputEl.value === 'string' && !titleInputEl.value.trim()) {
            const matchedIss = issueCatalog.find((c) => c.id.toLowerCase() === String(meta.value).toLowerCase());
            if (matchedIss && matchedIss.title && !matchedIss.isDirectEntry) {
              titleInputEl.value = matchedIss.title;
            }
          }
        }
      }
    });

    lwRmPicker = chipPicker.mountChipPicker(doc, {
      kind: 'roadmap',
      pickerId: 'lw-rm',
      valueInputId: 'inp-lw-rm',
      searchInputId: 'inp-lw-rm-search',
      initialValues: initialRoadmapIds,
      catalog: roadmapCatalog,
      onChange: (nextRmIds, meta) => {
        latestRoadmapIds = nextRmIds;
        if (lwIssuePicker) {
          if (!userEditedIssues) {
            const linked = chipPicker.extractMilestoneLinkedIssueRefs(roadmapList, nextRmIds);
            latestIssueRefs = linked;
            lwIssuePicker.setSelected(linked, { silent: true });
          } else if (meta && meta.action === 'add' && meta.value) {
            const addedLinked = chipPicker.extractMilestoneLinkedIssueRefs(roadmapList, [meta.value]);
            if (addedLinked.length > 0) {
              const mergedIssues = lwIssuePicker.setSelected([...lwIssuePicker.getSelected(), ...addedLinked], { silent: true });
              latestIssueRefs = mergedIssues;
            }
          }
        }
        if (!userEditedModel) {
          const currentModelSelect = doc.getElementById('inp-lw-model');
          if (currentModelSelect) {
            const nextInfo = resolveCombinedRecommendedInfo(nextRmIds, latestIssueRefs);
            currentModelSelect.value = nextInfo ? nextInfo.modelId : defaultModelId;
          }
        }
        syncModelRecommendationUi(nextRmIds, latestIssueRefs);
        if (meta && meta.action === 'add' && meta.value) {
          const titleInputEl = doc.getElementById('inp-lw-title');
          if (titleInputEl && typeof titleInputEl.value === 'string' && !titleInputEl.value.trim()) {
            const matchedRm = roadmapCatalog.find((c) => c.id.toLowerCase() === String(meta.value).toLowerCase());
            if (matchedRm && matchedRm.title) {
              titleInputEl.value = matchedRm.title;
            }
          }
        }
      }
    });

    const modelSelect = doc.getElementById('inp-lw-model');
    if (modelSelect) {
      modelSelect.onchange = () => {
        userEditedModel = true;
        syncModelRecommendationUi(latestRoadmapIds, latestIssueRefs);
      };
    }
    const modeSelect = doc.getElementById('inp-lw-mode');
    if (modeSelect) {
      modeSelect.onchange = () => {
        userEditedMode = true;
      };
    }
    syncModelRecommendationUi(initialRoadmapIds, initialIssues);

    if (typeof loadIssues === 'function') {
      Promise.resolve(loadIssues())
        .then((freshIssues) => {
          if (Array.isArray(freshIssues) && lwIssuePicker) {
            issueCatalog = chipPicker.buildIssuePickerCatalog(freshIssues);
            lwIssuePicker.updateCatalog(issueCatalog);
            if (!userEditedModel) {
              const currentModelSelect = doc.getElementById('inp-lw-model');
              if (currentModelSelect) {
                const nextInfo = resolveCombinedRecommendedInfo(latestRoadmapIds, latestIssueRefs);
                if (nextInfo) currentModelSelect.value = nextInfo.modelId;
              }
            }
            if (!userEditedMode) {
              const modeSelectEl = doc.getElementById('inp-lw-mode');
              const recMode = resolveRecommendedExecutionModeForIssues(issueCatalog, latestIssueRefs);
              if (modeSelectEl && recMode) modeSelectEl.value = recMode;
            }
            syncModelRecommendationUi(latestRoadmapIds, latestIssueRefs);
          }
        })
        .catch(() => { /* best-effort issue catalog hydration */ });
    }

    const stratSelect = doc.getElementById('inp-lw-branch-strategy');
    const customGroup = doc.getElementById('grp-lw-custom-branch');
    const gitIconWrap = doc.getElementById('lw-git-strategy-icon');
    if (stratSelect) {
      stratSelect.onchange = () => {
        if (customGroup && customGroup.style) {
          customGroup.style.display = stratSelect.value === 'custom_branch' ? 'flex' : 'none';
        }
        if (gitIconWrap) {
          gitIconWrap.innerHTML = stratSelect.value === 'current_branch'
            ? chipPicker.getGitBranchSvg()
            : chipPicker.getGitWorktreeSvg();
        }
      };
    }

    confirmAction.pickers = { roadmap: lwRmPicker, issues: lwIssuePicker };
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

    const allRoadmapIds = Array.isArray(sess.roadmapItemIds) && sess.roadmapItemIds.length > 0
      ? sess.roadmapItemIds.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim())
      : ((typeof sess.roadmapItemId === 'string' && sess.roadmapItemId.trim()) ? [sess.roadmapItemId.trim()] : []);
    const milestoneId = (typeof sess.roadmapItemId === 'string' && sess.roadmapItemId.trim())
      ? sess.roadmapItemId.trim()
      : (allRoadmapIds[0] || null);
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

    if (allRoadmapIds.length > 0 && Array.isArray(roadmap)) {
      for (const targetRmId of allRoadmapIds) {
        for (const item of roadmap) {
          if (item && item.id === targetRmId) {
            if (targetRmId === milestoneId) {
              milestoneTitle = typeof item.title === 'string' ? item.title : '';
              milestoneAlreadyShipped = Boolean(item.status === 'SHIPPED' || Number(item.progress) === 100 || Number(item.subProgress?.percent) === 100);
            }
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
            if (st && st.id === targetRmId) {
              if (targetRmId === milestoneId) {
                milestoneTitle = typeof st.title === 'string' ? st.title : '';
                milestoneAlreadyShipped = Boolean(st.done || st.status === 'SHIPPED' || Number(st.progress) === 100);
              }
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
    }

    const savedOpts = (sess.archiveWrapUp && sess.archiveWrapUp.requestOptions && typeof sess.archiveWrapUp.requestOptions === 'object' && !Array.isArray(sess.archiveWrapUp.requestOptions))
      ? sess.archiveWrapUp.requestOptions
      : null;

    if (sess.worktreeRoadmapShipped === true) {
      milestoneAlreadyShipped = true;
    }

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
    const defaultShipMilestone = (milestoneId && !isScratch && !milestoneAlreadyShipped)
      ? (savedOpts && typeof savedOpts.shipMilestone === 'boolean' ? savedOpts.shipMilestone : Boolean(isWorkCompleted))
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
    const milestoneAlreadyShipped = Boolean(params.milestoneAlreadyShipped);
    const issueNumbers = Array.isArray(params.issueNumbers) ? params.issueNumbers.filter((n) => Number.isInteger(n) && n > 0) : [];
    const shipChecked = params.defaultShipMilestone ? ' checked' : '';
    const closeChecked = params.defaultCloseIssue ? ' checked' : '';
    const defaultComment = typeof params.defaultComment === 'string' ? params.defaultComment : '';
    const errorMessage = typeof params.errorMessage === 'string' && params.errorMessage.trim() ? params.errorMessage.trim() : '';

    const chipPicker = requireChipPicker();
    const milestoneSvg = chipPicker.getMilestoneSvg();
    const issueIcon = chipPicker.getIssueIcon();
    const gitIconHtml = isLinkedWorktree ? chipPicker.getGitWorktreeSvg() : chipPicker.getGitBranchSvg();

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

    const roadmapSectionHtml = milestoneId
      ? `<div class="modal-section section-roadmap">
           <div class="modal-section-header tone-roadmap">
             <span class="modal-section-icon">${milestoneSvg}</span>
             <span>Roadmap Milestone</span>
           </div>
           ${milestoneAlreadyShipped
             ? `<label class="archive-option-row" style="opacity:0.75;cursor:default">
                  <input type="checkbox" id="inp-arch-ship-milestone" value="${esc(milestoneId)}" disabled />
                  <span>✓ Milestone <strong>[${esc(milestoneId)}]</strong>${milestoneTitle ? ` (${esc(milestoneTitle)})` : ''} already marked Shipped (<code>[x]</code>)</span>
                </label>`
             : `<label class="archive-option-row">
                  <input type="checkbox" id="inp-arch-ship-milestone" value="${esc(milestoneId)}"${shipChecked} />
                  <span>Mark Roadmap Milestone <strong>[${esc(milestoneId)}]</strong>${milestoneTitle ? ` (${esc(milestoneTitle)})` : ''} as Shipped (<code>[x]</code>)</span>
                </label>`}
         </div>`
      : '';

    const gitLifecycleHtml = `<div class="modal-section section-git">
      <div class="modal-section-header tone-git">
        <span class="modal-section-icon">${gitIconHtml}</span>
        <span>Git Lifecycle</span>
      </div>
      ${commitOptionHtml}${worktreeOptionsHtml}${pushOptionHtml}
    </div>`;

    const issueLabel = issueNumbers.map((n) => `#${n}`).join(', ');
    const issuesSectionHtml = issueNumbers.length > 0
      ? `<div class="modal-section section-issues">
           <div class="modal-section-header tone-issues">
             <span class="modal-section-icon chip-icon" aria-hidden="true">${issueIcon}</span>
             <span>GitHub Issues</span>
           </div>
           <label class="archive-option-row">
             <input type="checkbox" id="inp-arch-close-issue" value="${esc(issueNumbers.join(','))}"${closeChecked} />
             <span>Close linked GitHub Issue${issueNumbers.length > 1 ? 's' : ''} <strong>${esc(issueLabel)}</strong></span>
           </label>
           <div class="form-group" id="grp-arch-issue-comment" style="margin-top:4px;margin-bottom:0;${params.defaultCloseIssue ? '' : 'display:none'}">
             <label for="inp-arch-issue-comment">Closing Remarks / Summary (Optional)</label>
             <textarea id="inp-arch-issue-comment" rows="2" placeholder="Closed upon session completion.">${esc(defaultComment)}</textarea>
           </div>
         </div>`
      : '';

    return `
      ${workingBanner}
      ${errorBanner}
      <div class="archive-session-summary">Archive <strong>${esc(params.sessionTitle.trim())}</strong> and move it to Antigravity's Archived list.</div>
      ${roadmapSectionHtml}
      ${gitLifecycleHtml}
      ${issuesSectionHtml}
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
    if (payload.shipMilestone && milestoneId) {
      steps.push({
        id: 'ship_milestone',
        activeLabel: `Shipping milestone ${milestoneId}…`,
        doneLabel: `Shipped ${milestoneId}`
      });
    }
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
    steps.push({ id: 'archive', activeLabel: 'Archiving worker session…', doneLabel: 'Archived session' });

    const total = steps.length;
    return steps.map((step, idx) => ({
      ...step,
      index: idx + 1,
      total
    }));
  }

  function formatClientArchiveStepMessage(step) {
    return `${step.index}/${step.total} - ${step.activeLabel}`;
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
      const shipMilestone = Boolean(shipEl && !shipEl.disabled && shipEl.checked);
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

    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const defaultPath = typeof params.defaultPath === 'string' ? params.defaultPath.trim() : '';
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
      const errEl = doc.getElementById('enroll-ws-error');
      const rawPath = pathEl && typeof pathEl.value === 'string' ? pathEl.value.trim() : '';

      if (!rawPath) {
        if (errEl) {
          errEl.textContent = 'Workspace directory path is required.';
          if (errEl.classList && typeof errEl.classList.remove === 'function') errEl.classList.remove('hidden');
        }
        return;
      }

      try {
        const nextState = await apiCall('/api/program-enroll-workspace', 'POST', { path: rawPath });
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

  /**
   * Builds the HTML form for editing workspace metadata and optional Linear project binding.
   * @param {object} workspace
   * @returns {string}
   */
  function buildWorkspaceSettingsForm(workspace) {
    if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) {
      throw new TypeError('CRITICAL: workspace must be a non-null plain object.');
    }
    if (typeof workspace.name !== 'string' || !workspace.name.trim()) {
      throw new TypeError('CRITICAL: workspace.name must be a non-empty string.');
    }

    const linear = (workspace.linear && typeof workspace.linear === 'object' && !Array.isArray(workspace.linear))
      ? workspace.linear
      : null;
    const teamVal = typeof linear?.team === 'string' ? linear.team : '';
    const projectVal = typeof linear?.project === 'string' ? linear.project : '';
    const githubSyncChecked = linear ? linear.githubSync !== false : true;
    const descVal = typeof workspace.description === 'string' ? workspace.description : '';

    return `
      <div class="git-dropdown-error hidden" id="ws-settings-error" role="alert" style="margin-bottom:10px"></div>
      <div class="form-group">
        <label for="inp-ws-name">Workspace Name</label>
        <input id="inp-ws-name" value="${escapeAttrHtml(workspace.name)}" placeholder="Workspace name" />
      </div>
      <div class="form-group">
        <label for="inp-ws-desc">Description</label>
        <input id="inp-ws-desc" value="${escapeAttrHtml(descVal)}" placeholder="Optional workspace description" />
      </div>
      <div class="modal-section" style="margin-top:12px">
        <div class="modal-section-header">
          <span class="modal-section-title">Linear Project Binding (Optional)</span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <div class="form-group" style="min-width:0">
            <label for="inp-ws-linear-team">Linear Team</label>
            <input id="inp-ws-linear-team" value="${escapeAttrHtml(teamVal)}" placeholder="e.g. ENG" />
          </div>
          <div class="form-group" style="min-width:0">
            <label for="inp-ws-linear-project">Linear Project</label>
            <input id="inp-ws-linear-project" value="${escapeAttrHtml(projectVal)}" placeholder="e.g. Solony" />
          </div>
        </div>
        <label class="checkbox-row" style="display:flex;align-items:center;gap:8px;margin-top:6px;font-size:12px;cursor:pointer">
          <input type="checkbox" id="inp-ws-linear-sync" ${githubSyncChecked ? 'checked' : ''} />
          <span>Two-way Linear ↔ GitHub issue sync is active</span>
        </label>
        <div class="meta-row" style="margin-top:4px;font-size:11px;opacity:0.78">
          Leave both Team and Project blank to remove the Linear binding. When GitHub sync is active, agents are instructed to create issues Linear-first or update the auto-synced Linear issue to prevent duplicates.
        </div>
      </div>
    `;
  }

  /**
   * Opens the Workspace Settings modal to update workspace metadata and Linear project binding.
   * @param {object} ctx
   * @returns {Function}
   */
  function promptWorkspaceSettings(ctx) {
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) {
      throw new TypeError('CRITICAL: ctx must be a non-null plain object.');
    }
    const { doc, workspace, apiCall, onCompleted } = ctx;
    assertDocument(doc);
    if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) {
      throw new TypeError('CRITICAL: ctx.workspace must be a non-null plain object.');
    }
    if (typeof apiCall !== 'function' || typeof onCompleted !== 'function') {
      throw new TypeError('CRITICAL: ctx.apiCall and ctx.onCompleted must be functions.');
    }

    return openModal(doc, 'Workspace Settings', buildWorkspaceSettingsForm(workspace), async () => {
      const nameEl = doc.getElementById('inp-ws-name');
      const descEl = doc.getElementById('inp-ws-desc');
      const teamEl = doc.getElementById('inp-ws-linear-team');
      const projectEl = doc.getElementById('inp-ws-linear-project');
      const syncEl = doc.getElementById('inp-ws-linear-sync');
      const errEl = doc.getElementById('ws-settings-error');

      const name = nameEl && typeof nameEl.value === 'string' ? nameEl.value.trim() : '';
      const description = descEl && typeof descEl.value === 'string' ? descEl.value.trim() : '';
      const team = teamEl && typeof teamEl.value === 'string' ? teamEl.value.trim() : '';
      const project = projectEl && typeof projectEl.value === 'string' ? projectEl.value.trim() : '';
      const githubSync = syncEl ? Boolean(syncEl.checked) : true;

      if (!name) {
        if (errEl) {
          errEl.textContent = 'Workspace name is required.';
          if (errEl.classList && typeof errEl.classList.remove === 'function') errEl.classList.remove('hidden');
        }
        return;
      }

      const linear = (team || project)
        ? { team: team || null, project: project || null, githubSync }
        : null;

      try {
        const nextState = await apiCall('/api/workspace-config', 'POST', { name, description, linear });
        closeModal(doc);
        onCompleted(nextState);
      } catch (err) {
        const msg = String(err?.message || 'Failed to save workspace settings').replace(/^CRITICAL:\s*/i, '');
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
    buildEditSessionForm,
    parseEditSessionIssuesInput,
    resolveModelIdForTag,
    resolveRecommendedModelDetailsForMilestones,
    resolveRecommendedModelForMilestones,
    resolveRecommendedModelDetailsForIssues,
    resolveRecommendedModelForIssues,
    resolveRecommendedExecutionModeForIssues,
    computeModelRecommendationBadgeState,
    buildModelOptionsHtml,
    buildLaunchWorkerForm,
    resolveArchiveWrapUpDefaults,
    buildClientArchiveWrapUpPlan,
    extractArchiveErrorMessage,
    buildArchiveSessionForm,
    buildEnrollWorkspaceForm,
    buildWorkspaceSettingsForm,
    promptAddMilestone,
    promptEditSession,
    promptLaunchWorkerSession,
    promptArchiveSession,
    promptEnrollWorkspace,
    promptWorkspaceSettings
  };
})();
