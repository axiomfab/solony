(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  const FALLBACK_AGY_MODELS = [
    { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
    { id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
    { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
    { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
    { id: 'gemini-4-carbon-low', label: 'Gemini Carbon (Low)' },
    { id: 'gemini-helium-high', label: 'Gemini Helium (High)' },
    { id: 'gemini-helium-xhigh', label: 'Gemini Helium (XHigh)' },
    { id: 'gemini-helium-medium', label: 'Gemini Helium (Medium)' },
    { id: 'gemini-helium-low', label: 'Gemini Helium (Low)' },
    { id: 'gemini-4-hydrogen-high', label: 'Gemini Hydrogen (High)' },
    { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini Hydrogen (XHigh)' },
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini Hydrogen (Medium)' },
    { id: 'gemini-4-hydrogen-low', label: 'Gemini Hydrogen (Low)' },
    { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
    { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
    { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
    { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
    { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
    { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
    { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
    { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' }
  ];

  const LEGACY_AGY_MODELS = [
    { id: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)' },
    { id: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
    { id: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)' },
    { id: 'gemini-4-argon-low', label: 'Gemini 4 Argon (Low)' },
    { id: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
    { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
    { id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' },
    { id: 'claude-opus-5-5-max', label: 'Claude Opus 5.5 (Max)' },
    { id: 'claude-sonnet-5-5-max', label: 'Claude Sonnet 5.5 (Max)' },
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

  function getModelPicker() {
    const api = (typeof window !== 'undefined' && window && window.SolonyModelPicker) || root.SolonyModelPicker;
    return api && typeof api.renderModalModelComboboxHtml === 'function' ? api : null;
  }

  const modalCleanupByDoc = new WeakMap();
  function registerModalCleanup(doc, fn) {
    if (!doc || typeof fn !== 'function') return;
    const prev = modalCleanupByDoc.get(doc);
    if (typeof prev === 'function') {
      try { prev(); } catch { /* ignore */ }
    }
    modalCleanupByDoc.set(doc, fn);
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

    if (root.SolonyPrimitives && typeof root.SolonyPrimitives.openAccessibleDialog === 'function') {
      root.SolonyPrimitives.openAccessibleDialog(doc, {
        isLocked: () => {
          const confirmBtn = doc.getElementById('modal-confirm');
          return Boolean(confirmBtn && confirmBtn.disabled);
        },
        onEscape: () => {
          closeModal(doc);
          if (options && typeof options.onCancel === 'function') {
            options.onCancel();
          }
        }
      });
    } else if (typeof doc.querySelector === 'function') {
      const firstInput = doc.querySelector('#modal-body input:not([type="hidden"]):not([type="checkbox"]), #modal-body select');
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
    const prevCleanup = modalCleanupByDoc.get(doc);
    if (typeof prevCleanup === 'function') {
      modalCleanupByDoc.delete(doc);
      try { prevCleanup(); } catch { /* ignore */ }
    }
    setModalWideMode(doc, false);
    setModalSubmittingState(doc, false, 'Confirm');
    overlayEl.classList.add('hidden');
    if (root.SolonyPrimitives && typeof root.SolonyPrimitives.closeAccessibleDialog === 'function') {
      root.SolonyPrimitives.closeAccessibleDialog(doc);
    }
    return null;
  }

  /**
   * Builds the Edit Worker Details modal HTML (#74) with matching worker-card
   * Issue (`ISSUE_ICON`) icon, removable multi-select chips, and searchable autocomplete picker.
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
      (params.issues !== undefined && !Array.isArray(params.issues)) ||
      (params.issue === undefined && !Array.isArray(params.issues))
    ) {
      throw new TypeError('CRITICAL: title and issue/issues must be valid.');
    }
    if (params.errorMessage !== undefined && typeof params.errorMessage !== 'string') {
      throw new TypeError('CRITICAL: params.errorMessage must be a string when provided.');
    }

    const chipPicker = requireChipPicker();
    const issueIcon = chipPicker.getIssueIcon();

    const issueCatalog = Array.isArray(params.issueCatalog)
      ? params.issueCatalog
      : chipPicker.buildIssuePickerCatalog(Array.isArray(params.issuesCatalog) ? params.issuesCatalog : []);

    const selectedIssues = Array.isArray(params.issues)
      ? chipPicker.normalizePickerValues('issues', params.issues)
      : chipPicker.normalizePickerValues('issues', params.issue || '');

    const errMsg = params.errorMessage ? params.errorMessage.trim() : '';
    const errorHtml = errMsg
      ? `<div class="git-dropdown-error" id="edit-session-error" role="alert" style="margin-bottom:10px">${escapeAttrHtml(errMsg)}</div>`
      : `<div class="git-dropdown-error hidden" id="edit-session-error" role="alert" style="margin-bottom:10px"></div>`;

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
      <div class="modal-section section-issues">
        <div class="modal-section-header tone-issues">
          <span class="modal-section-icon chip-icon" aria-hidden="true">${issueIcon}</span>
          <span>GitHub Issues</span>
        </div>
        ${issuePickerHtml}
      </div>
    `.trim();
  }

  const MODALS_GITHUB_ALIAS_PREFIXES = new Set(['GH', 'ISSUE']);

  function parseModalIssueToken(rawToken) {
    const token = String(rawToken || '').replace(/^\[+|\]+$/g, '').trim();
    if (!token) return null;
    const ghUrlMatch = token.match(/^https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/([1-9]\d*)\/?$/i);
    const ghRefMatch = token.match(/^(?:#|GH-|issue-)?([1-9]\d*)$/i);
    const numStr = ghUrlMatch ? ghUrlMatch[1] : (ghRefMatch ? ghRefMatch[1] : null);
    if (numStr) {
      const number = parseInt(numStr, 10);
      return { provider: 'github', key: `#${number}`, number, prefix: null };
    }
    const linUrlMatch = token.match(/^https?:\/\/linear\.app\/[^/\s]+\/issue\/([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)(?:\/[^\s]*)?$/i);
    const linRefMatch = token.match(/^([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)$/);
    const linMatch = linUrlMatch || linRefMatch;
    if (linMatch) {
      const prefix = linMatch[1].toUpperCase();
      const number = parseInt(linMatch[2], 10);
      if (!MODALS_GITHUB_ALIAS_PREFIXES.has(prefix) && Number.isInteger(number) && number > 0) {
        return { provider: 'linear', key: `${prefix}-${number}`, number, prefix };
      }
    }
    return null;
  }

  const MODALS_NON_ISSUE_KEY_PREFIXES = new Set([
    'GH', 'ISSUE',
    'UTF', 'SHA', 'ISO', 'HTTP', 'HTTPS', 'TLS', 'SSL', 'AES', 'MD',
    'CRC', 'RFC', 'ECMA', 'POSIX', 'ASCII', 'BASE', 'WIN', 'X86', 'ES'
  ]);

  function extractModalIssueTokensFromText(text) {
    if (typeof text !== 'string' || !text.trim()) return [];
    const tokenMap = new Map();
    const ghPatterns = [
      /(?:^|[^\w])#([1-9]\d*)\b/g,
      /(?:^|[^\w])(?:GH|issue)[-_]([1-9]\d*)\b/gi,
      /https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/([1-9]\d*)\b/gi
    ];
    for (const re of ghPatterns) {
      let m;
      while ((m = re.exec(text)) !== null) {
        const number = parseInt(m[1], 10);
        if (Number.isInteger(number) && number > 0) {
          const key = `#${number}`;
          tokenMap.set(key, { provider: 'github', key, number, prefix: null });
        }
      }
    }
    const linUrlRe = /https?:\/\/linear\.app\/[^/\s]+\/issue\/([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)\b/gi;
    let m;
    while ((m = linUrlRe.exec(text)) !== null) {
      const prefix = m[1].toUpperCase();
      const number = parseInt(m[2], 10);
      if (!MODALS_GITHUB_ALIAS_PREFIXES.has(prefix) && Number.isInteger(number) && number > 0) {
        const key = `${prefix}-${number}`;
        tokenMap.set(key, { provider: 'linear', key, number, prefix });
      }
    }
    const bracketedLinRe = /\[([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)\]/g;
    while ((m = bracketedLinRe.exec(text)) !== null) {
      const prefix = m[1].toUpperCase();
      const number = parseInt(m[2], 10);
      if (!MODALS_NON_ISSUE_KEY_PREFIXES.has(prefix) && Number.isInteger(number) && number > 0) {
        const key = `${prefix}-${number}`;
        tokenMap.set(key, { provider: 'linear', key, number, prefix });
      }
    }
    const bareLinRe = /(?:^|[^\w-])([A-Z][A-Z0-9]+)-([1-9]\d*)(?![\w-])/g;
    while ((m = bareLinRe.exec(text)) !== null) {
      const prefix = m[1];
      const number = parseInt(m[2], 10);
      if (!MODALS_NON_ISSUE_KEY_PREFIXES.has(prefix) && Number.isInteger(number) && number > 0) {
        const key = `${prefix}-${number}`;
        tokenMap.set(key, { provider: 'linear', key, number, prefix });
      }
    }
    return [...tokenMap.values()].sort(compareModalIssueTokens);
  }

  function compareModalIssueTokens(a, b) {
    if (a.provider !== b.provider) return a.provider === 'github' ? -1 : 1;
    if (a.provider === 'linear' && a.prefix !== b.prefix) return a.prefix < b.prefix ? -1 : 1;
    return a.number - b.number;
  }

  /**
   * Parses comma/space/bracket-separated GitHub (`#N`) or Linear (`AXI-12`) issue inputs
   * into canonical sorted keys.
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
    const parsedMap = new Map();
    for (const rawToken of tokens) {
      const token = rawToken.replace(/^\[+|\]+$/g, '').trim();
      const parsed = parseModalIssueToken(token);
      if (!parsed) {
        throw new Error(`CRITICAL: Invalid GitHub issue reference '${token}'. Expected '#N' or 'KEY-N' values.`);
      }
      parsedMap.set(parsed.key, parsed);
    }
    return [...parsedMap.values()].sort(compareModalIssueTokens).map((p) => p.key);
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
    const geminiUnversionedMatch = lower.match(/^gemini-([a-z][a-z0-9-]*)-(low|medium|high|xhigh|max)$/);
    if (geminiUnversionedMatch) {
      return { id, lower, kind: 'tiered', vendor: 'gemini', family: geminiUnversionedMatch[1], version: [0], effort: geminiUnversionedMatch[2] };
    }
    const claudeMatch = lower.match(/^claude-([a-z0-9]+)-(\d+(?:-\d+)*)-(low|medium|high|xhigh|max)$/);
    if (claudeMatch) {
      return { id, lower, kind: 'tiered', vendor: 'claude', family: claudeMatch[1], version: parseModelVersionTuple(claudeMatch[2]), effort: claudeMatch[3] };
    }
    return { id, lower, kind: 'other', family: null, version: [0], effort: null };
  }

  /**
   * Resolves a `model:<tag>` shorthand alias or exact model ID against `availableModels`,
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

    const resolveAgainst = (entries) => {
      const dashNormalized = normalized.replace(/_/g, '-');
      const exact = entries.find((entry) => entry.lower === normalized)
        || (dashNormalized !== normalized ? entries.find((entry) => entry.lower === dashNormalized) : null);
      if (exact) return exact.id;

      if (dashNormalized === 'orchestrator' || dashNormalized === 'orchestrator-carbon') {
        const orch = entries.find((e) => e.kind === 'orchestrator' && e.variant === 'carbon');
        return orch ? orch.id : null;
      }
      if (dashNormalized.startsWith('orchestrator-')) {
        const targetVariant = dashNormalized.slice('orchestrator-'.length);
        const orchVar = entries.find((e) => e.kind === 'orchestrator' && e.variant === targetVariant);
        return orchVar ? orchVar.id : null;
      }
      if (dashNormalized === 'gpt-oss' || dashNormalized === 'gpt-oss-120b') {
        const gpt = entries.find((e) => e.kind === 'gpt-oss');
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

      const familyCandidates = entries.filter((entry) => (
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
    };

    const parsedEntries = availableModels.map(parseModalModelEntry).filter(Boolean);
    const direct = resolveAgainst(parsedEntries);
    if (direct) return direct;
    const legacyEntries = LEGACY_AGY_MODELS.map(parseModalModelEntry).filter(Boolean);
    return resolveAgainst(legacyEntries);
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
    else if (clean.includes('helium')) familyRank = 40;
    else if (clean.includes('neon')) familyRank = 35;
    else if (clean.includes('gpt-oss')) familyRank = 30;
    else if (clean.includes('hydrogen')) familyRank = 20;
    else if (clean.includes('flash')) familyRank = 10;
    return familyRank + effortBonus;
  }

  /**
   * Resolves the highest-complexity matching `recommendedModel` details (from GitHub `model:<tag>` label)
   * across selected GitHub issue references (`#108`, `108`).
   *
   * @param {Array<object>} issuesOrCatalog
   * @param {Array<string|number>} issueRefs
   * @param {Array<{ id: string, label?: string }>} [availableModels=FALLBACK_AGY_MODELS]
   * @returns {{ sourceKind: 'issue', issueId: string, tag: string, modelId: string, modelLabel: string }|null}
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

    const byKey = new Map();
    for (const entry of catalog) {
      if (!entry || typeof entry !== 'object') continue;
      const rawKey = (typeof entry.id === 'string' && entry.id.trim())
        ? entry.id.trim()
        : ((typeof entry.key === 'string' && entry.key.trim())
            ? entry.key.trim()
            : ((typeof entry.identifier === 'string' && entry.identifier.trim())
                ? entry.identifier.trim()
                : (Number.isInteger(Number(entry.number)) && Number(entry.number) > 0 ? `#${Number(entry.number)}` : '')));
      const parsedEntry = rawKey ? parseModalIssueToken(rawKey) : null;
      if (parsedEntry) {
        byKey.set(parsedEntry.key, entry);
      }
    }

    let bestDetails = null;
    let bestRank = -1;
    for (const rawRef of issueRefs) {
      const parsedRef = typeof rawRef === 'number'
        ? (Number.isInteger(rawRef) && rawRef > 0 ? { key: `#${rawRef}` } : null)
        : parseModalIssueToken(String(rawRef || ''));
      if (!parsedRef) continue;
      const entry = byKey.get(parsedRef.key);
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
          const issueId = parsedRef.key;
          bestDetails = {
            sourceKind: 'issue',
            issueId,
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
   * Resolves the recommended `modelId` across selected GitHub issue references.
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
    const byKey = new Map();
    for (const entry of catalog) {
      if (!entry || typeof entry !== 'object') continue;
      if (typeof entry.key === 'string' && entry.key.trim()) {
        byKey.set(entry.key.trim().toUpperCase(), entry);
      }
      if (Number.isInteger(Number(entry.number)) && Number(entry.number) > 0) {
        const ghKey = `#${Number(entry.number)}`;
        if (!byKey.has(ghKey)) byKey.set(ghKey, entry);
      }
    }
    for (const rawRef of issueRefs) {
      let lookupKey = null;
      if (typeof rawRef === 'number') {
        if (Number.isInteger(rawRef) && rawRef > 0) lookupKey = `#${rawRef}`;
      } else {
        const clean = String(rawRef || '').trim().replace(/^\[+|\]+$/g, '').trim();
        const ghMatch = clean.match(/^(?:#|GH-|issue-)?([1-9]\d*)$/i);
        if (ghMatch) {
          lookupKey = `#${parseInt(ghMatch[1], 10)}`;
        } else {
          const linMatch = clean.match(/^([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)$/);
          if (linMatch) lookupKey = `${linMatch[1].toUpperCase()}-${parseInt(linMatch[2], 10)}`;
        }
      }
      if (!lookupKey) continue;
      const entry = byKey.get(lookupKey);
      if (entry && typeof entry.executionMode === 'string' && validModes.has(entry.executionMode.trim().toLowerCase())) {
        return /** @type {'standard'|'plan'|'goal'|'boost'} */ (entry.executionMode.trim().toLowerCase());
      }
    }
    return null;
  }

  /**
   * Computes the visual badge and select-highlight state for an issue-recommended AI model.
   *
   * @param {{ sourceKind?: 'issue', issueId: string, tag: string, modelId: string, modelLabel?: string }|null} recommendedInfo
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
    const sourceRef = recommendedInfo.issueId;
    const iconPrefix = '\u2299';
    const tagDisplay = `label model:${recommendedInfo.tag}`;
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
   * Computes the deterministic isolated worktree/branch slug matching backend
   * `resolveIsolatedWorktreeKey` + `resolveWorktreeTarget`.
   *
   * @param {{ bundle?: string|null, issues?: string[], title?: string }} params
   * @returns {string}
   */
  function computeIsolatedWorktreeSlug(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('CRITICAL: params must be a non-null object.');
    }
    const rawBundle = typeof params.bundle === 'string'
      ? params.bundle.trim().toLowerCase().replace(/^bundle:\s*/i, '').trim()
      : '';
    const issues = Array.isArray(params.issues) ? params.issues : [];
    const firstIssue = issues.length > 0 ? String(issues[0] || '').replace(/^#/, '').trim() : '';

    let cleanKey = 'worker';
    if (rawBundle) {
      cleanKey = `bundle-${rawBundle}`;
    } else if (firstIssue) {
      cleanKey = `issue-${firstIssue}`;
    }

    const rawTitle = typeof params.title === 'string' ? params.title : '';
    const escapedKey = cleanKey.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    const cleanedTitle = rawTitle
      .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing GitHub Issues?\s*(?:\[[^\]]+\]\s*)+/i, '')
      .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing\s*/i, '')
      .replace(/^Atomic Project:?\s*/i, '')
      .replace(/^(?:\s*\[[^\]]+\]\s*)+/, '')
      .replace(new RegExp(`^${escapedKey}:?\\s*`, 'i'), '')
      .replace(/(?:\s*\[(?:#|GH-|issue-)?\d+\])+\s*$/i, '')
      .trim();

    return `${cleanKey}-${cleanedTitle}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36)
      .replace(/-+$/g, '') || cleanKey.toLowerCase();
  }

  /**
   * Formats scannable option labels for the Launch Worker Branch & Worktree Strategy dropdown.
   *
   * @param {{ currentBranch?: string|null, worktreeSlug?: string|null }} params
   * @returns {{ isolatedLabel: string, currentLabel: string, customLabel: string }}
   */
  function formatBranchStrategyOptionLabels(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('CRITICAL: params must be a non-null object.');
    }
    const rawBranch = typeof params.currentBranch === 'string' ? params.currentBranch.trim() : '';
    const cleanBranch = (rawBranch && rawBranch !== 'HEAD') ? rawBranch : null;

    return {
      isolatedLabel: 'Dedicated Worktree (Isolated Branch)',
      currentLabel: cleanBranch ? `Current Branch · ${cleanBranch} (In-place)` : 'Current Branch (In-place)',
      customLabel: 'Custom Feature Branch'
    };
  }

  /**
   * Resolves the target workspace context (including currentBranch and defaultBranchStrategy)
   * for launching a worker session in either WORKSPACE or PROGRAM (Portfolio) mode.
   *
   * @param {object} state
   * @param {string|null} [workspacePath]
   * @returns {{ mode: string, workspacePath: string|null, workspace: object|null, currentBranch: string|null, defaultBranchStrategy: string }}
   */
  function resolveWorkspaceLaunchTarget(state, workspacePath = null) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('CRITICAL: state must be a non-null object.');
    }
    if (workspacePath !== undefined && workspacePath !== null && typeof workspacePath !== 'string') {
      throw new TypeError('CRITICAL: workspacePath must be a string or null when provided.');
    }
    if (state.mode !== 'PROGRAM') {
      const ws = state.workspace && typeof state.workspace === 'object' ? state.workspace : null;
      return {
        mode: state.mode || 'WORKSPACE',
        workspacePath: typeof state.canonicalRoot === 'string' ? state.canonicalRoot : null,
        workspace: ws,
        currentBranch: (ws && typeof ws.currentBranch === 'string' && ws.currentBranch.trim()) ? ws.currentBranch.trim() : null,
        defaultBranchStrategy: (ws && typeof ws.defaultBranchStrategy === 'string' && ws.defaultBranchStrategy.trim())
          ? ws.defaultBranchStrategy.trim()
          : 'isolated_worktree'
      };
    }

    const workspaces = Array.isArray(state.workspaces) ? state.workspaces : [];
    const targetPath = typeof workspacePath === 'string' && workspacePath.trim() ? workspacePath.trim() : null;
    let entry = targetPath ? workspaces.find((w) => w && w.path === targetPath) : null;
    if (!entry) {
      entry = workspaces.find((w) => w && w.reachable) || workspaces[0] || null;
    }
    const ws = entry?.board?.workspace && typeof entry.board.workspace === 'object' ? entry.board.workspace : null;
    const rawBranch = (entry && typeof entry.currentBranch === 'string' && entry.currentBranch.trim())
      ? entry.currentBranch.trim()
      : (ws && typeof ws.currentBranch === 'string' && ws.currentBranch.trim() ? ws.currentBranch.trim() : null);

    return {
      mode: 'PROGRAM',
      workspacePath: entry && typeof entry.path === 'string' ? entry.path : null,
      workspace: ws,
      currentBranch: rawBranch,
      defaultBranchStrategy: (ws && typeof ws.defaultBranchStrategy === 'string' && ws.defaultBranchStrategy.trim())
        ? ws.defaultBranchStrategy.trim()
        : 'isolated_worktree'
    };
  }

  const DEFAULT_BASE_BRANCH_NAMES = new Set(['main', 'master', 'dev', 'HEAD']);

  /**
   * Returns `true` when `branchName` is a non-empty feature branch name (i.e. not `main`,
   * `master`, `dev`, or `HEAD`).
   *
   * @param {string|null|undefined} branchName
   * @returns {boolean}
   */
  function isNonBaseFeatureBranch(branchName) {
    if (branchName !== undefined && branchName !== null && typeof branchName !== 'string') {
      throw new TypeError('CRITICAL: branchName must be a string, null, or undefined.');
    }
    const clean = typeof branchName === 'string' ? branchName.trim() : '';
    return Boolean(clean && !DEFAULT_BASE_BRANCH_NAMES.has(clean));
  }

  /**
   * Renders an inline warning banner when launching a `current_branch` worker while the
   * workspace checkout `HEAD` is on a non-base feature branch (preventing silent branch chaining).
   *
   * @param {{ branchStrategy?: string, currentBranch?: string|null, escapeHtml?: Function }} params
   * @returns {string}
   */
  function buildCurrentBranchWarningHtml(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('CRITICAL: params must be a non-null object.');
    }
    const strategy = typeof params.branchStrategy === 'string' && params.branchStrategy.trim()
      ? params.branchStrategy.trim()
      : 'isolated_worktree';
    if (strategy !== 'current_branch') return '';
    if (!isNonBaseFeatureBranch(params.currentBranch)) return '';
    const esc = typeof params.escapeHtml === 'function' ? params.escapeHtml : escapeAttrHtml;
    const cleanBranch = params.currentBranch.trim();
    return `<div class="archive-warning-banner lw-branch-warning" role="alert">⚠️ Checkout <code>HEAD</code> is currently on feature branch <code>${esc(cleanBranch)}</code> (not <code>main</code>/<code>master</code>). Launching a Current Branch worker here will chain commits onto <code>${esc(cleanBranch)}</code> — switch to <strong>Dedicated Worktree</strong> or return the repo to <code>main</code> first.</div>`;
  }

  /**
   * Renders the monospace preview line directly beneath the Branch & Worktree Strategy select.
   *
   * @param {{ branchStrategy?: string, currentBranch?: string|null, worktreeSlug?: string|null, customBranch?: string, escapeHtml?: Function }} params
   * @returns {string}
   */
  function buildBranchStrategyPreviewHtml(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('CRITICAL: params must be a non-null object.');
    }
    const esc = typeof params.escapeHtml === 'function' ? params.escapeHtml : escapeAttrHtml;
    const strategy = typeof params.branchStrategy === 'string' && params.branchStrategy.trim()
      ? params.branchStrategy.trim()
      : 'isolated_worktree';
    const rawBranch = typeof params.currentBranch === 'string' ? params.currentBranch.trim() : '';
    const cleanBranch = (rawBranch && rawBranch !== 'HEAD') ? rawBranch : null;

    if (strategy === 'current_branch') {
      if (cleanBranch) {
        return `<span class="lw-branch-preview-label">Branch</span><code>${esc(cleanBranch)}</code><span class="lw-branch-preview-sep">·</span><span>In-place</span>`;
      }
      return '<span class="lw-branch-preview-label">Branch</span><span class="lw-branch-preview-muted">Detached HEAD / unknown (In-place)</span>';
    }

    if (strategy === 'custom_branch') {
      const customBranch = typeof params.customBranch === 'string' ? params.customBranch.trim() : '';
      if (!customBranch) {
        return '<span class="lw-branch-preview-label">Branch</span><span class="lw-branch-preview-muted">Enter custom branch name below</span>';
      }
      const customSlug = customBranch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'custom';
      const worktreePath = `.solony/worktrees/${customSlug}`;
      return `<span class="lw-branch-preview-label">Branch</span><code title="${esc(worktreePath)}">${esc(customBranch)}</code>`;
    }

    const slug = (typeof params.worktreeSlug === 'string' && params.worktreeSlug.trim())
      ? params.worktreeSlug.trim()
      : 'worker';
    const worktreePath = `.solony/worktrees/${slug}`;
    return `<span class="lw-branch-preview-label">Branch</span><code title="${esc(worktreePath)}">feat/${esc(slug)}</code>`;
  }

  /**
   * Builds the Launch Worker Session modal HTML (#75) with matching worker-card
   * icons (`ISSUE_ICON`, `GIT_WORKTREE_SVG` / `GIT_BRANCH_SVG`, `AI_MODEL_SVG`),
   * reusable Issues chip picker, Git section, and AI Model & Instructions section.
   *
   * @param {object} params
   * @returns {string}
   */
  function buildLaunchWorkerForm(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('CRITICAL: params must be a non-null object.');
    }
    if (typeof params.title !== 'string') {
      throw new TypeError('CRITICAL: params.title must be a string.');
    }
    if (params.issues !== undefined && !Array.isArray(params.issues)) {
      throw new TypeError('CRITICAL: params.issues must be an Array when provided.');
    }
    if (params.errorMessage !== undefined && typeof params.errorMessage !== 'string') {
      throw new TypeError('CRITICAL: params.errorMessage must be a string when provided.');
    }
    if (params.currentBranch !== undefined && params.currentBranch !== null && typeof params.currentBranch !== 'string') {
      throw new TypeError('CRITICAL: params.currentBranch must be a string or null when provided.');
    }

    const chipPicker = requireChipPicker();
    const issueIcon = chipPicker.getIssueIcon();
    const gitWorktreeSvg = chipPicker.getGitWorktreeSvg();
    const gitBranchSvg = chipPicker.getGitBranchSvg();
    const aiModelSvg = chipPicker.AI_MODEL_SVG;

    const issueCatalog = Array.isArray(params.issueCatalog)
      ? params.issueCatalog
      : chipPicker.buildIssuePickerCatalog(Array.isArray(params.issuesCatalog) ? params.issuesCatalog : []);

    const selectedIssues = Array.isArray(params.issues)
      ? chipPicker.normalizePickerValues('issues', params.issues)
      : [];

    const branchStrategy = typeof params.branchStrategy === 'string' && params.branchStrategy.trim()
      ? params.branchStrategy.trim()
      : 'isolated_worktree';
    const gitIconHtml = branchStrategy === 'current_branch' ? gitBranchSvg : gitWorktreeSvg;
    const currentBranch = params.currentBranch ?? null;
    const worktreeSlug = typeof params.worktreeSlug === 'string' && params.worktreeSlug.trim()
      ? params.worktreeSlug.trim()
      : computeIsolatedWorktreeSlug({
          bundle: typeof params.bundle === 'string' ? params.bundle : null,
          issues: selectedIssues,
          title: params.title
        });
    const branchLabels = formatBranchStrategyOptionLabels({ currentBranch, worktreeSlug });
    const branchPreviewHtml = buildBranchStrategyPreviewHtml({
      branchStrategy,
      currentBranch,
      worktreeSlug,
      customBranch: typeof params.customBranch === 'string' ? params.customBranch : ''
    });
    const branchWarningHtml = buildCurrentBranchWarningHtml({
      branchStrategy,
      currentBranch
    });

    const effectiveModels = (Array.isArray(params.availableModels) && params.availableModels.length > 0)
      ? params.availableModels
      : FALLBACK_AGY_MODELS;
    const recommendedModelInfo = resolveRecommendedModelDetailsForIssues(issueCatalog, selectedIssues, effectiveModels);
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

    const isLinearTracker = typeof params.issueTracker === 'string' && params.issueTracker.trim().toLowerCase() === 'linear';
    const trackerDisplayName = typeof params.trackerDisplayName === 'string' && params.trackerDisplayName.trim()
      ? params.trackerDisplayName.trim()
      : (isLinearTracker ? 'Linear' : 'GitHub');
    const issuesSectionLabel = trackerDisplayName === 'GitHub'
      ? 'GitHub Issues / Bugs'
      : `${escapeAttrHtml(trackerDisplayName)} Issues`;
    const issuePickerPlaceholder = typeof params.trackerKeyPlaceholder === 'string' && params.trackerKeyPlaceholder.trim()
      ? params.trackerKeyPlaceholder.trim()
      : (isLinearTracker
          ? 'Search AXI-12, title, or type key…'
          : 'Search #issue, title, or type #123…');

    const issuePickerHtml = chipPicker.renderChipPickerHtml({
      kind: 'issues',
      pickerId: 'lw-issue',
      valueInputId: 'inp-lw-issue',
      searchInputId: 'inp-lw-issue-search',
      selectedValues: selectedIssues,
      catalog: issueCatalog,
      placeholder: issuePickerPlaceholder
    });

    const modelPicker = getModelPicker();
    const useUnifiedModelPicker = Boolean(modelPicker && typeof params.modelOptionsHtml !== 'string');
    const modelControlHtml = useUnifiedModelPicker
      ? modelPicker.renderModalModelComboboxHtml({
          pickerId: 'lw-model',
          inputId: 'inp-lw-model',
          availableModels: effectiveModels,
          selectedModelId,
          isPreselected: badgeState.isPreselected
        })
      : `<select id="inp-lw-model"${badgeState.isPreselected ? ' class="is-model-preselected"' : ''}>${modelOptionsHtml}</select>`;
    const modelLabelFor = useUnifiedModelPicker ? 'btn-lw-model-trigger' : 'inp-lw-model';

    return `
      ${errorHtml}
      <div class="form-group modal-top-title-group">
        <label for="inp-lw-title">Worker Session Title / Focus</label>
        <input id="inp-lw-title" value="${params.title}" placeholder="Worker session title" />
      </div>
      <div class="modal-section section-issues">
        <div class="modal-section-header tone-issues">
          <span class="modal-section-icon chip-icon" aria-hidden="true">${issueIcon}</span>
          <span>${issuesSectionLabel}</span>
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
            <option id="opt-lw-isolated-worktree" value="isolated_worktree"${branchStrategy === 'isolated_worktree' ? ' selected' : ''}>${escapeAttrHtml(branchLabels.isolatedLabel)}</option>
            <option id="opt-lw-current-branch" value="current_branch"${branchStrategy === 'current_branch' ? ' selected' : ''}>${escapeAttrHtml(branchLabels.currentLabel)}</option>
            <option id="opt-lw-custom-branch" value="custom_branch"${branchStrategy === 'custom_branch' ? ' selected' : ''}>${escapeAttrHtml(branchLabels.customLabel)}</option>
          </select>
          <div class="lw-branch-preview" id="lw-branch-preview">${branchPreviewHtml}</div>
          <div id="lw-branch-warning">${branchWarningHtml}</div>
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
              <label for="${modelLabelFor}">AI Model</label>
              <span id="lw-model-badge" class="${badgeState.className}" title="${escapeAttrHtml(badgeState.tooltip)}"${badgeActionAttrs}>${escapeAttrHtml(badgeState.text)}</span>
            </div>
            ${modelControlHtml}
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
          <textarea id="inp-lw-instructions" rows="2" style="width:100%;box-sizing:border-box;resize:vertical;font-family:inherit;font-size:var(--font-size-normal);padding:7px 9px" placeholder="Specific focus areas, test requirements, or constraints..."></textarea>
        </div>
      </div>
    `;
  }

  /**
   * Opens the Edit Worker Details modal (#74) with multi-select Issue chips and live search picker.
   *
   * @param {object} ctx
   * @returns {Function}
   */
  function promptEditSession(ctx) {
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) {
      throw new TypeError('CRITICAL: ctx must be a non-null plain object.');
    }
    const { doc, sess, issues: workspaceIssues, escapeHtml, apiCall, loadIssues, onCompleted, onError } = ctx;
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
    const prefillIssueList = (Array.isArray(sess.issues) && sess.issues.length > 0)
      ? chipPicker.normalizePickerValues('issues', sess.issues)
      : chipPicker.normalizePickerValues('issues', sess.issue || '');
    const currentTitle = (root.SolonyCards && typeof root.SolonyCards.formatCardDisplayTitle === 'function')
      ? root.SolonyCards.formatCardDisplayTitle(rawCurrentTitle, {
          stripIssue: prefillIssueList.length > 0,
          issue: sess.issue,
          issues: prefillIssueList
        })
      : rawCurrentTitle;
    const prefillIssue = prefillIssueList.join(', ');

    const issueCatalog = chipPicker.buildIssuePickerCatalog(Array.isArray(workspaceIssues) ? workspaceIssues : []);
    const escFn = typeof escapeHtml === 'function' ? escapeHtml : escapeAttrHtml;

    const html = buildEditSessionForm({
      title: escFn(currentTitle),
      issueCatalog,
      issues: prefillIssueList,
      issue: escFn(prefillIssue)
    });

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

    confirmAction.pickers = { issues: issuePicker };
    return confirmAction;
  }

  /**
   * Opens the configurable Launch Worker Session modal (#75) and handles multi-issue
   * chip selection, model/mode preselection from issue labels, preparation, conversation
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
      issues: workspaceIssues,
      availableModels,
      activeModelId,
      preselectedIssues,
      preselectedBundle,
      preselectedTitle,
      escapeHtml,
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
    if (ctx.currentBranch !== undefined && ctx.currentBranch !== null && typeof ctx.currentBranch !== 'string') {
      throw new TypeError('CRITICAL: ctx.currentBranch must be a string or null when provided.');
    }
    if (ctx.defaultBranchStrategy !== undefined && ctx.defaultBranchStrategy !== null && typeof ctx.defaultBranchStrategy !== 'string') {
      throw new TypeError('CRITICAL: ctx.defaultBranchStrategy must be a string or null when provided.');
    }
    const workspaceCurrentBranch = ctx.currentBranch ?? null;
    const initialBranchStrategy = (typeof ctx.defaultBranchStrategy === 'string' && ctx.defaultBranchStrategy.trim() === 'current_branch')
      ? 'current_branch'
      : 'isolated_worktree';

    const chipPicker = requireChipPicker();
    const escFn = typeof escapeHtml === 'function' ? escapeHtml : escapeAttrHtml;
    const initialTitle = preselectedTitle ? escFn(preselectedTitle) : '';
    let issueCatalog = chipPicker.buildIssuePickerCatalog(Array.isArray(workspaceIssues) ? workspaceIssues : []);

    const initialIssues = preselectedIssues !== undefined
      ? chipPicker.normalizePickerValues('issues', preselectedIssues)
      : [];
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
    const initialModelId = resolveRecommendedModelForIssues(issueCatalog, initialIssues, effectiveModels)
      || defaultModelId;
    const initialExecMode = resolveRecommendedExecutionModeForIssues(issueCatalog, initialIssues) || 'standard';

    const html = buildLaunchWorkerForm({
      title: initialTitle,
      issueCatalog,
      issues: initialIssues,
      issueTracker: ctx.issueTracker,
      trackerDisplayName: ctx.trackerDisplayName,
      trackerKeyPlaceholder: ctx.trackerKeyPlaceholder,
      bundle: cleanPreselectedBundle,
      branchStrategy: initialBranchStrategy,
      currentBranch: workspaceCurrentBranch,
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
    let latestIssueRefs = initialIssues;
    let lwIssuePicker = null;
    let lwModelPicker = null;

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

      let selectedIssues = [];
      let pendingIssueTyped = false;
      try {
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
          onError(validationErr, selectedIssues);
          return;
        }
        throw validationErr;
      }

      if (pendingIssueTyped) {
        userEditedIssues = true;
        userMutatedIssuesAfterOpen = true;
      }

      const effectiveBundle = resolveEffectiveBundleForSelection(selectedIssues);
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

      const fallbackTitle = effectiveBundle
        ? `Bundle ${effectiveBundle} (${selectedIssues.join(', ')})`
        : (selectedIssues.length > 0 ? `Issue ${selectedIssues[0]} Execution` : 'New Worker Initiative');
      const title = rawTitle || fallbackTitle;
      const issuesExplicit = Boolean(userEditedIssues && selectedIssues.length === 0);

      isSubmitting = true;
      attemptCount += 1;
      const attempt = attemptCount;
      const startedAtMs = Date.now();
      let stage = 'prepare-launch';
      const requestSignature = buildClientLaunchSignature({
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
        onLaunchStart(selectedIssues);
      }

      try {
        const preparePayload = {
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
            issues: selectedIssues,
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
          onError(err, selectedIssues);
        } else {
          throw err;
        }
      }
    }, { wide: true });

    const syncModelRecommendationUi = (issRefs = latestIssueRefs) => {
      const currentModelSelect = doc.getElementById('inp-lw-model');
      const badgeEl = doc.getElementById('lw-model-badge');
      const recommendedInfo = resolveRecommendedModelDetailsForIssues(issueCatalog, issRefs, effectiveModels);
      const currentModelId = currentModelSelect ? currentModelSelect.value : '';
      const badgeState = computeModelRecommendationBadgeState(recommendedInfo, currentModelId);

      if (currentModelSelect && currentModelSelect.classList) {
        if (badgeState.isPreselected) {
          currentModelSelect.classList.add('is-model-preselected');
        } else {
          currentModelSelect.classList.remove('is-model-preselected');
        }
      }
      if (lwModelPicker && typeof lwModelPicker.setPreselected === 'function') {
        lwModelPicker.setPreselected(badgeState.isPreselected);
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
            if (lwModelPicker && typeof lwModelPicker.setValue === 'function') {
              lwModelPicker.setValue(recommendedInfo.modelId, true);
            }
            userEditedModel = false;
            syncModelRecommendationUi(latestIssueRefs);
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
          const nextInfo = resolveRecommendedModelDetailsForIssues(issueCatalog, nextIssueRefs, effectiveModels);
          const nextModelId = nextInfo ? nextInfo.modelId : defaultModelId;
          if (currentModelSelect) {
            currentModelSelect.value = nextModelId;
          }
          if (lwModelPicker && typeof lwModelPicker.setValue === 'function') {
            lwModelPicker.setValue(nextModelId, true);
          }
        }
        if (!userEditedMode) {
          const modeSelectEl = doc.getElementById('inp-lw-mode');
          if (modeSelectEl) {
            modeSelectEl.value = resolveRecommendedExecutionModeForIssues(issueCatalog, nextIssueRefs) || 'standard';
          }
        }
        syncModelRecommendationUi(nextIssueRefs);
        if (meta && meta.action === 'add' && meta.value) {
          const titleInputEl = doc.getElementById('inp-lw-title');
          if (titleInputEl && typeof titleInputEl.value === 'string' && !titleInputEl.value.trim()) {
            const matchedIss = issueCatalog.find((c) => c.id.toLowerCase() === String(meta.value).toLowerCase());
            if (matchedIss && matchedIss.title && !matchedIss.isDirectEntry) {
              titleInputEl.value = matchedIss.title;
            }
          }
        }
        syncBranchStrategyUi();
      }
    });

    const modelPickerApi = getModelPicker();
    if (modelPickerApi && typeof modelPickerApi.mountModalModelPicker === 'function') {
      lwModelPicker = modelPickerApi.mountModalModelPicker(doc, {
        pickerId: 'lw-model',
        inputId: 'inp-lw-model',
        availableModels: effectiveModels,
        onChange: () => {
          userEditedModel = true;
          syncModelRecommendationUi(latestIssueRefs);
        }
      });
      registerModalCleanup(doc, () => {
        if (lwModelPicker && typeof lwModelPicker.destroy === 'function') {
          lwModelPicker.destroy();
        }
      });
    }

    const modelSelect = doc.getElementById('inp-lw-model');
    if (modelSelect) {
      modelSelect.onchange = () => {
        userEditedModel = true;
        if (lwModelPicker && typeof lwModelPicker.setValue === 'function') {
          lwModelPicker.setValue(modelSelect.value, true);
        }
        syncModelRecommendationUi(latestIssueRefs);
      };
    }
    const modeSelect = doc.getElementById('inp-lw-mode');
    if (modeSelect) {
      modeSelect.onchange = () => {
        userEditedMode = true;
      };
    }
    syncModelRecommendationUi(initialIssues);

    if (typeof loadIssues === 'function') {
      Promise.resolve(loadIssues())
        .then((freshIssues) => {
          if (Array.isArray(freshIssues) && lwIssuePicker) {
            issueCatalog = chipPicker.buildIssuePickerCatalog(freshIssues);
            lwIssuePicker.updateCatalog(issueCatalog);
            if (!userEditedModel) {
              const currentModelSelect = doc.getElementById('inp-lw-model');
              const nextInfo = resolveRecommendedModelDetailsForIssues(issueCatalog, latestIssueRefs, effectiveModels);
              if (nextInfo) {
                if (currentModelSelect) currentModelSelect.value = nextInfo.modelId;
                if (lwModelPicker && typeof lwModelPicker.setValue === 'function') {
                  lwModelPicker.setValue(nextInfo.modelId, true);
                }
              }
            }
            if (!userEditedMode) {
              const modeSelectEl = doc.getElementById('inp-lw-mode');
              const recMode = resolveRecommendedExecutionModeForIssues(issueCatalog, latestIssueRefs);
              if (modeSelectEl && recMode) modeSelectEl.value = recMode;
            }
            syncModelRecommendationUi(latestIssueRefs);
          }
        })
        .catch(() => { /* best-effort issue catalog hydration */ });
    }

    const stratSelect = doc.getElementById('inp-lw-branch-strategy');
    const customGroup = doc.getElementById('grp-lw-custom-branch');
    const gitIconWrap = doc.getElementById('lw-git-strategy-icon');
    const titleInput = doc.getElementById('inp-lw-title');
    const customBranchInput = doc.getElementById('inp-lw-custom-branch');

    function syncBranchStrategyUi() {
      const currentTitle = titleInput && typeof titleInput.value === 'string' ? titleInput.value : '';
      const effectiveBundle = resolveEffectiveBundleForSelection(latestIssueRefs);
      const worktreeSlug = computeIsolatedWorktreeSlug({
        bundle: effectiveBundle,
        issues: latestIssueRefs,
        title: currentTitle
      });
      const labels = formatBranchStrategyOptionLabels({
        currentBranch: workspaceCurrentBranch,
        worktreeSlug
      });
      const isolatedOpt = doc.getElementById('opt-lw-isolated-worktree')
        || (stratSelect && stratSelect.options ? stratSelect.options[0] : null);
      if (isolatedOpt) {
        isolatedOpt.textContent = labels.isolatedLabel;
      }
      const previewEl = doc.getElementById('lw-branch-preview');
      if (previewEl) {
        const strategy = stratSelect ? stratSelect.value : 'isolated_worktree';
        const customBranch = customBranchInput && typeof customBranchInput.value === 'string'
          ? customBranchInput.value
          : '';
        previewEl.innerHTML = buildBranchStrategyPreviewHtml({
          branchStrategy: strategy,
          currentBranch: workspaceCurrentBranch,
          worktreeSlug,
          customBranch,
          escapeHtml: escFn
        });
      }
      const warningEl = doc.getElementById('lw-branch-warning');
      if (warningEl) {
        const strategy = stratSelect ? stratSelect.value : 'isolated_worktree';
        warningEl.innerHTML = buildCurrentBranchWarningHtml({
          branchStrategy: strategy,
          currentBranch: workspaceCurrentBranch,
          escapeHtml: escFn
        });
      }
    }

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
        syncBranchStrategyUi();
      };
    }
    if (titleInput) {
      if (typeof titleInput.addEventListener === 'function') {
        titleInput.addEventListener('input', syncBranchStrategyUi);
      } else {
        titleInput.oninput = syncBranchStrategyUi;
      }
    }
    if (customBranchInput) {
      if (typeof customBranchInput.addEventListener === 'function') {
        customBranchInput.addEventListener('input', syncBranchStrategyUi);
      } else {
        customBranchInput.oninput = syncBranchStrategyUi;
      }
    }
    syncBranchStrategyUi();

    confirmAction.pickers = { issues: lwIssuePicker };
    return confirmAction;
  }

  /**
   * Computes smart preselection defaults and linked metadata for the Archive & Wrap-Up modal.
   * Pre-checked when actual work was completed (`progress >= 80%`, `isMerged`, or `worktreeCleaned`);
   * unchecked when discarding early (`progress === 0%`, 0 commits ahead, or scratch session).
   * @param {object} sess
   */
  function resolveModalActiveIssueTracker(rawTracker) {
    if (typeof rawTracker !== 'string') return null;
    const normalized = rawTracker.trim().toLowerCase();
    return (normalized === 'linear' || normalized === 'github') ? normalized : null;
  }

  function resolveArchiveWrapUpDefaults(sess, options = {}) {
    if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
      throw new TypeError('CRITICAL: sess must be a non-null plain object.');
    }
    if (options !== undefined && options !== null && (typeof options !== 'object' || Array.isArray(options))) {
      throw new TypeError('CRITICAL: options must be a plain object when provided.');
    }

    const activeTracker = resolveModalActiveIssueTracker(options?.issueTracker ?? sess.issueTracker);
    const isScratch = sess.tier === 'SCRATCH' || sess.tier === 'SCRATCH_LOCKED';
    const pct = Number(sess.progress?.percent) || 0;
    const isMerged = Boolean(sess.git?.isMerged);
    const worktreeCleaned = Boolean(sess.git?.worktreeCleaned);
    const isWorkCompleted = !isScratch && (pct >= 80 || isMerged || worktreeCleaned);

    const issueTokenMap = new Map();
    const addToken = (tok) => {
      if (!tok || !tok.key) return;
      if (activeTracker && tok.provider !== activeTracker) return;
      if (!issueTokenMap.has(tok.key)) {
        issueTokenMap.set(tok.key, tok);
      }
    };
    const extractTokens = (text) => {
      if (typeof text !== 'string' || !text.trim()) return;
      const direct = parseModalIssueToken(text);
      if (direct) {
        addToken(direct);
        return;
      }
      for (const tok of extractModalIssueTokensFromText(text)) {
        addToken(tok);
      }
    };

    if (Array.isArray(sess.issues)) {
      for (const entry of sess.issues) {
        if (typeof entry === 'number' && Number.isInteger(entry) && entry > 0) {
          addToken({ provider: 'github', key: `#${entry}`, number: entry, prefix: null });
        } else if (typeof entry === 'string') {
          extractTokens(entry);
        }
      }
    }
    extractTokens(sess.issue || '');
    extractTokens(sess.title || '');
    extractTokens(sess.annotationTitle || '');

    const savedOpts = (sess.archiveWrapUp && sess.archiveWrapUp.requestOptions && typeof sess.archiveWrapUp.requestOptions === 'object' && !Array.isArray(sess.archiveWrapUp.requestOptions))
      ? sess.archiveWrapUp.requestOptions
      : null;

    const sortedTokens = [...issueTokenMap.values()].sort(compareModalIssueTokens);
    const issueKeys = sortedTokens.map((t) => t.key);
    const issueNumbers = sortedTokens
      .filter((t) => t.provider === 'github')
      .map((t) => t.number);
    const rawTitle = (sess.title || sess.annotationTitle || sess.summary || `Session ${String(sess.conversationId || '').slice(0, 8)}`)
      .replace(/^(?:\[[^\]]+\]\s*)+/, '')
      .trim() || 'session changes';
    const computedCommitMessage = `feat: wrap up ${rawTitle}`;
    const defaultCommitMessage = (savedOpts && typeof savedOpts.commitMessage === 'string' && savedOpts.commitMessage.trim())
      ? savedOpts.commitMessage.trim()
      : computedCommitMessage;
    const uncommittedFiles = Math.max(0, Math.trunc(Number(sess.git?.uncommittedFiles) || 0));
    const aheadCount = Math.max(0, Math.trunc(Number(sess.git?.aheadCount) || 0));
    const isLinkedWorktree = Boolean(sess.isLinkedWorktree && !worktreeCleaned);
    const branch = typeof sess.git?.branch === 'string' && sess.git.branch.trim()
      ? sess.git.branch.trim()
      : 'main';
    const baseBranch = (typeof sess.baseBranch === 'string' && sess.baseBranch.trim())
      ? sess.baseBranch.trim()
      : 'main';
    const isInPlaceFeatureBranch = Boolean(
      !isLinkedWorktree &&
      !worktreeCleaned &&
      isNonBaseFeatureBranch(branch) &&
      branch !== baseBranch
    );
    const canMergeBranch = isLinkedWorktree || isInPlaceFeatureBranch;
    const hasGitWork = uncommittedFiles > 0 || aheadCount > 0 || isMerged || worktreeCleaned;
    const defaultCommitChanges = uncommittedFiles > 0
      ? (savedOpts && typeof savedOpts.commitChanges === 'boolean' ? savedOpts.commitChanges : true)
      : false;
    const defaultMergeWorktree = (isLinkedWorktree && !isMerged)
      ? (savedOpts && typeof savedOpts.mergeWorktree === 'boolean' ? savedOpts.mergeWorktree : true)
      : ((isInPlaceFeatureBranch && !isMerged)
          ? (savedOpts && typeof savedOpts.mergeWorktree === 'boolean' ? savedOpts.mergeWorktree : Boolean(isWorkCompleted || aheadCount > 0 || uncommittedFiles > 0))
          : false);
    const defaultReturnToBaseBranch = isInPlaceFeatureBranch
      ? (savedOpts && typeof savedOpts.returnToBaseBranch === 'boolean' ? savedOpts.returnToBaseBranch : true)
      : false;
    const defaultPruneWorktree = (canMergeBranch && (isMerged || defaultMergeWorktree))
      ? (savedOpts && typeof savedOpts.pruneWorktree === 'boolean' ? savedOpts.pruneWorktree : true)
      : false;
    const computedPushRemote = Boolean(!isScratch && (isWorkCompleted || hasGitWork || defaultMergeWorktree));
    const defaultPushRemote = (savedOpts && typeof savedOpts.pushRemote === 'boolean')
      ? savedOpts.pushRemote
      : computedPushRemote;
    const defaultCloseIssue = issueKeys.length > 0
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
      isInPlaceFeatureBranch,
      isMerged,
      worktreeCleaned,
      branch,
      baseBranch,
      aheadCount,
      defaultCommitChanges,
      defaultCommitMessage,
      defaultMergeWorktree,
      defaultReturnToBaseBranch,
      defaultPruneWorktree,
      defaultPushRemote,
      issueNumbers,
      issueKeys,
      defaultCloseIssue,
      ...(defaultComment ? { defaultComment } : {})
    };
  }

  /**
   * Builds the HTML form for the Archive & Wrap-Up modal.
   * @param {object} params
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
    const baseBranch = (typeof params.baseBranch === 'string' && params.baseBranch.trim())
      ? params.baseBranch.trim()
      : 'main';
    const isInPlaceFeatureBranch = params.isInPlaceFeatureBranch !== undefined
      ? Boolean(params.isInPlaceFeatureBranch)
      : Boolean(!isLinkedWorktree && !params.worktreeCleaned && isNonBaseFeatureBranch(branch) && branch !== baseBranch);
    const canMergeBranch = isLinkedWorktree || isInPlaceFeatureBranch;
    const commitChecked = params.defaultCommitChanges !== undefined ? Boolean(params.defaultCommitChanges) : uncommittedFiles > 0;
    const cleanTitle = params.sessionTitle.trim().replace(/^(?:\[[^\]]+\]\s*)+/, '').trim() || params.sessionTitle.trim();
    const defaultCommitMessage = typeof params.defaultCommitMessage === 'string' && params.defaultCommitMessage.trim()
      ? params.defaultCommitMessage.trim()
      : `feat: wrap up ${cleanTitle}`;
    const mergeChecked = params.defaultMergeWorktree !== undefined
      ? Boolean(params.defaultMergeWorktree && !isMerged)
      : Boolean(canMergeBranch && !isMerged);
    const returnToBaseChecked = params.defaultReturnToBaseBranch !== undefined
      ? Boolean(params.defaultReturnToBaseBranch)
      : Boolean(isInPlaceFeatureBranch);
    const pruneEnabled = isMerged || mergeChecked;
    const pruneChecked = params.defaultPruneWorktree !== undefined
      ? Boolean(params.defaultPruneWorktree && pruneEnabled)
      : Boolean(canMergeBranch && pruneEnabled);
    const pushChecked = params.defaultPushRemote !== undefined ? Boolean(params.defaultPushRemote) : true;

    const activeTracker = resolveModalActiveIssueTracker(params.issueTracker);
    const issueTokenMap = new Map();
    if (Array.isArray(params.issueKeys)) {
      for (const raw of params.issueKeys) {
        const parsed = typeof raw === 'number'
          ? (Number.isInteger(raw) && raw > 0 ? { provider: 'github', key: `#${raw}`, number: raw, prefix: null } : null)
          : parseModalIssueToken(raw);
        if (parsed && (!activeTracker || parsed.provider === activeTracker) && !issueTokenMap.has(parsed.key)) {
          issueTokenMap.set(parsed.key, parsed);
        }
      }
    }
    if (Array.isArray(params.issueNumbers)) {
      for (const n of params.issueNumbers) {
        if (Number.isInteger(n) && n > 0 && (!activeTracker || activeTracker === 'github')) {
          const key = `#${n}`;
          if (!issueTokenMap.has(key)) issueTokenMap.set(key, { provider: 'github', key, number: n, prefix: null });
        }
      }
    }
    const sortedTokens = [...issueTokenMap.values()].sort(compareModalIssueTokens);
    const issueKeys = sortedTokens.map((t) => t.key);
    const closeChecked = params.defaultCloseIssue ? ' checked' : '';
    const defaultComment = typeof params.defaultComment === 'string' ? params.defaultComment : '';
    const errorMessage = typeof params.errorMessage === 'string' && params.errorMessage.trim() ? params.errorMessage.trim() : '';

    const chipPicker = requireChipPicker();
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

    const branchCode = branch && branch !== baseBranch ? ` (<code>${esc(branch)}</code>)` : '';
    const mergeLabelNoun = isLinkedWorktree ? 'worktree branch' : 'feature branch';
    const pruneLabelText = isLinkedWorktree ? 'Prune worktree &amp; delete branch' : 'Delete feature branch after merge';
    const returnToBaseOptionHtml = isInPlaceFeatureBranch
      ? `<label class="archive-option-row">
           <input type="checkbox" id="inp-arch-return-base"${returnToBaseChecked ? ' checked' : ''} />
           <span>Return checkout to <code>${esc(baseBranch)}</code> (when clean)</span>
         </label>`
      : '';
    const worktreeOptionsHtml = canMergeBranch
      ? `${isMerged
          ? `<label class="archive-option-row" style="opacity:0.75;cursor:default">
               <input type="checkbox" id="inp-arch-merge" disabled />
               <span>✓ Already merged into <code>${esc(baseBranch)}</code>${branchCode}</span>
             </label>`
          : `<label class="archive-option-row">
               <input type="checkbox" id="inp-arch-merge"${mergeChecked ? ' checked' : ''} />
               <span>Merge ${mergeLabelNoun}${branchCode} into <code>${esc(baseBranch)}</code></span>
             </label>`}${returnToBaseOptionHtml}
         <label class="archive-option-row">
           <input type="checkbox" id="inp-arch-prune"${pruneChecked ? ' checked' : ''}${pruneEnabled ? '' : ' disabled'} />
           <span>${pruneLabelText}</span>
         </label>`
      : '';

    const pushOptionHtml = `<label class="archive-option-row">
      <input type="checkbox" id="inp-arch-push"${pushChecked ? ' checked' : ''} />
      <span>Push <code>${esc(baseBranch)}</code> to <code>origin</code></span>
    </label>`;

    const gitLifecycleHtml = `<div class="modal-section section-git">
      <div class="modal-section-header tone-git">
        <span class="modal-section-icon">${gitIconHtml}</span>
        <span>Git Lifecycle</span>
      </div>
      ${commitOptionHtml}${worktreeOptionsHtml}${pushOptionHtml}
    </div>`;

    const issueLabel = issueKeys.join(', ');
    const hasLinearIssues = sortedTokens.some((t) => t.provider === 'linear');
    const hasGitHubIssues = sortedTokens.some((t) => t.provider === 'github');
    const trackerTitle = hasLinearIssues && !hasGitHubIssues
      ? 'Linear Issues'
      : (hasGitHubIssues && !hasLinearIssues ? 'GitHub Issues' : 'Linked Issues');
    const trackerPrefix = hasLinearIssues && !hasGitHubIssues
      ? 'Linear '
      : (hasGitHubIssues && !hasLinearIssues ? 'GitHub ' : '');
    const issuesSectionHtml = issueKeys.length > 0
      ? `<div class="modal-section section-issues">
           <div class="modal-section-header tone-issues">
             <span class="modal-section-icon chip-icon" aria-hidden="true">${issueIcon}</span>
             <span>${trackerTitle}</span>
           </div>
           <label class="archive-option-row">
             <input type="checkbox" id="inp-arch-close-issue" value="${esc(issueKeys.join(','))}"${closeChecked} />
             <span>Close linked ${trackerPrefix}Issue${issueKeys.length > 1 ? 's' : ''} <strong>${esc(issueLabel)}</strong></span>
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

    const activeTracker = resolveModalActiveIssueTracker(payload.issueTracker);
    const issueTokenMap = new Map();
    if (Array.isArray(payload.issueKeys)) {
      for (const raw of payload.issueKeys) {
        const parsed = typeof raw === 'number'
          ? (Number.isInteger(raw) && raw > 0 ? { provider: 'github', key: `#${raw}`, number: raw, prefix: null } : null)
          : parseModalIssueToken(raw);
        if (parsed && (!activeTracker || parsed.provider === activeTracker) && !issueTokenMap.has(parsed.key)) {
          issueTokenMap.set(parsed.key, parsed);
        }
      }
    }
    if (Array.isArray(payload.issueNumbers)) {
      for (const raw of payload.issueNumbers) {
        const n = Number(raw);
        if (Number.isInteger(n) && n > 0 && (!activeTracker || activeTracker === 'github')) {
          const key = `#${n}`;
          if (!issueTokenMap.has(key)) issueTokenMap.set(key, { provider: 'github', key, number: n, prefix: null });
        }
      }
    }
    const sortedTokens = [...issueTokenMap.values()].sort(compareModalIssueTokens);
    const issueKeys = sortedTokens.map((t) => t.key);
    const issueTag = issueKeys.length > 0 ? issueKeys.join(', ') : '';
    const hasLinear = sortedTokens.some((t) => t.provider === 'linear');
    const hasGitHub = sortedTokens.some((t) => t.provider === 'github');
    const trackerPrefix = hasLinear && !hasGitHub
      ? 'Linear '
      : (hasGitHub && !hasLinear ? 'GitHub ' : '');

    const baseBranchLabel = (typeof payload.baseBranch === 'string' && payload.baseBranch.trim())
      ? payload.baseBranch.trim()
      : 'main';
    const steps = [];
    if (payload.commitChanges) {
      steps.push({ id: 'commit', activeLabel: 'Committing uncommitted changes…', doneLabel: 'Committed changes' });
    }
    if (payload.mergeWorktree) {
      steps.push({ id: 'merge', activeLabel: `Merging branch into ${baseBranchLabel}…`, doneLabel: `Merged into ${baseBranchLabel}` });
    }
    if (payload.returnToBaseBranch) {
      steps.push({ id: 'checkout_base', activeLabel: `Returning checkout to ${baseBranchLabel}…`, doneLabel: `Returned checkout to ${baseBranchLabel}` });
    }
    if (payload.pruneWorktree) {
      steps.push({ id: 'prune', activeLabel: 'Pruning worktree & feature branch…', doneLabel: 'Pruned worktree' });
    }
    if (payload.pushRemote) {
      steps.push({ id: 'push', activeLabel: `Pushing ${baseBranchLabel} to origin…`, doneLabel: `Pushed ${baseBranchLabel}` });
    }
    if (payload.closeIssue) {
      const noun = issueKeys.length > 1 ? 'issues' : 'issue';
      steps.push({
        id: 'close_issue',
        activeLabel: issueTag ? `Closing ${trackerPrefix}${noun} ${issueTag}…` : `Closing linked ${trackerPrefix}issue(s)…`,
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
    const { doc, sess, apiCall, onCompleted } = ctx;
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
    const activeTracker = resolveModalActiveIssueTracker(ctx.issueTracker ?? sess.issueTracker);
    const sessionTitle = sess.title || sess.annotationTitle || sess.summary || `Session ${convId.slice(0, 8)}`;
    const defaults = resolveArchiveWrapUpDefaults(sess, { issueTracker: activeTracker });
    const retryErrorMessage = (sess.archiveWrapUp && sess.archiveWrapUp.active !== true && typeof sess.archiveWrapUp.error === 'string' && sess.archiveWrapUp.error.trim())
      ? ((typeof sess.archiveWrapUp.message === 'string' && sess.archiveWrapUp.message.trim()) ? sess.archiveWrapUp.message.trim() : sess.archiveWrapUp.error.trim())
      : '';
    const html = buildArchiveSessionForm({
      sessionTitle,
      isWorking: Boolean(sess.isWorking),
      uncommittedFiles: defaults.uncommittedFiles,
      isLinkedWorktree: defaults.isLinkedWorktree,
      isInPlaceFeatureBranch: defaults.isInPlaceFeatureBranch,
      isMerged: defaults.isMerged,
      worktreeCleaned: defaults.worktreeCleaned,
      branch: defaults.branch,
      baseBranch: defaults.baseBranch,
      defaultCommitChanges: defaults.defaultCommitChanges,
      defaultCommitMessage: defaults.defaultCommitMessage,
      defaultMergeWorktree: defaults.defaultMergeWorktree,
      defaultReturnToBaseBranch: defaults.defaultReturnToBaseBranch,
      defaultPruneWorktree: defaults.defaultPruneWorktree,
      defaultPushRemote: defaults.defaultPushRemote,
      issueNumbers: defaults.issueNumbers,
      issueKeys: defaults.issueKeys,
      ...(activeTracker ? { issueTracker: activeTracker } : {}),
      defaultCloseIssue: defaults.defaultCloseIssue,
      ...(defaults.defaultComment ? { defaultComment: defaults.defaultComment } : {}),
      ...(retryErrorMessage ? { errorMessage: retryErrorMessage } : {})
    });

    const confirmAction = openModal(doc, 'Archive & Wrap-Up Session', html, async () => {
      const commitEl = doc.getElementById('inp-arch-commit');
      const commitMsgEl = doc.getElementById('inp-arch-commit-msg');
      const mergeEl = doc.getElementById('inp-arch-merge');
      const returnBaseEl = doc.getElementById('inp-arch-return-base');
      const pruneEl = doc.getElementById('inp-arch-prune');
      const pushEl = doc.getElementById('inp-arch-push');
      const closeEl = doc.getElementById('inp-arch-close-issue');
      const commentEl = doc.getElementById('inp-arch-issue-comment');

      const commitChanges = Boolean(commitEl && commitEl.checked);
      const commitMessage = (commitMsgEl && typeof commitMsgEl.value === 'string' && commitMsgEl.value.trim())
        ? commitMsgEl.value.trim()
        : defaults.defaultCommitMessage;
      const mergeWorktree = Boolean(mergeEl && !mergeEl.disabled && mergeEl.checked);
      const returnToBaseBranch = Boolean(returnBaseEl && !returnBaseEl.disabled && returnBaseEl.checked);
      const pruneWorktree = Boolean(pruneEl && !pruneEl.disabled && pruneEl.checked);
      const pushRemote = Boolean(pushEl && pushEl.checked);
      const closeIssue = Boolean(closeEl && closeEl.checked);
      const issueComment = (commentEl && typeof commentEl.value === 'string' && commentEl.value.trim())
        ? commentEl.value.trim()
        : 'Closed upon session completion.';

      const basePayload = {
        conversationId: convId,
        commitChanges,
        commitMessage,
        mergeWorktree,
        ...(returnToBaseBranch ? { returnToBaseBranch: true } : {}),
        pruneWorktree,
        pushRemote,
        closeIssue,
        issueNumbers: defaults.issueNumbers,
        issueKeys: defaults.issueKeys,
        ...(activeTracker ? { issueTracker: activeTracker } : {}),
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
   * Builds the filterable HTML list of discovered Antigravity workspace suggestions.
   * @param {Array<{ path: string, name?: string, hasSolonyConfig?: boolean }>} workspaces
   * @param {{ filterText?: string, selectedPath?: string, loading?: boolean }} [options={}]
   * @returns {string}
   */
  function buildEnrollWorkspaceSuggestionsHtml(workspaces, options = {}) {
    if (!Array.isArray(workspaces)) {
      throw new TypeError('CRITICAL: workspaces must be an array.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('CRITICAL: options must be a non-null plain object.');
    }

    if (options.loading === true) {
      return '<div class="enroll-ws-empty">Scanning Antigravity workspaces…</div>';
    }
    if (workspaces.length === 0) {
      return '<div class="enroll-ws-empty">No un-enrolled Solony workspaces found.</div>';
    }

    const esc = escapeAttrHtml;
    const filter = typeof options.filterText === 'string' ? options.filterText.trim().toLowerCase() : '';
    const selectedNorm = typeof options.selectedPath === 'string' ? options.selectedPath.trim().replace(/\\/g, '/').toLowerCase() : '';

    const filtered = filter
      ? workspaces.filter((ws) => {
          if (!ws || typeof ws !== 'object') return false;
          const p = String(ws.path || '').toLowerCase();
          const n = String(ws.name || '').toLowerCase();
          return p.includes(filter) || n.includes(filter);
        })
      : workspaces.filter((ws) => ws && typeof ws === 'object' && typeof ws.path === 'string' && ws.path.trim());

    if (filtered.length === 0) {
      return '<div class="enroll-ws-empty">No matching discovered workspaces.</div>';
    }

    return filtered.map((ws) => {
      const wsPath = String(ws.path || '').trim();
      const wsName = typeof ws.name === 'string' && ws.name.trim() ? ws.name.trim() : wsPath;
      const hasSolony = Boolean(ws.hasSolonyConfig);
      const isSelected = Boolean(selectedNorm && wsPath.replace(/\\/g, '/').toLowerCase() === selectedNorm);
      return `
        <button type="button" class="enroll-ws-suggestion-item${isSelected ? ' is-selected' : ''}" data-ws-path="${esc(wsPath)}" title="${esc(wsPath)}" role="option" aria-selected="${isSelected ? 'true' : 'false'}">
          <span class="enroll-ws-suggestion-main">
            <span class="enroll-ws-suggestion-name">${esc(wsName)}</span>
            <span class="enroll-ws-suggestion-path">${esc(wsPath)}</span>
          </span>
          <span class="enroll-ws-badge ${hasSolony ? 'is-solony' : 'is-uninit'}">${hasSolony ? 'Solony' : 'Uninitialized'}</span>
        </button>
      `;
    }).join('');
  }

  /**
   * Builds the HTML form for enrolling an existing Solony workspace into Program HQ.
   * @param {{ defaultPath?: string, defaultPriority?: string, errorMessage?: string, discoveredWorkspaces?: Array, loading?: boolean, deferDiscovery?: boolean }} [params={}]
   * @returns {string}
   */
  function buildEnrollWorkspaceForm(params = {}) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('CRITICAL: params must be a non-null plain object.');
    }
    if (params.defaultPath !== undefined && typeof params.defaultPath !== 'string') {
      throw new TypeError('CRITICAL: params.defaultPath must be a string when provided.');
    }
    if (params.discoveredWorkspaces !== undefined && !Array.isArray(params.discoveredWorkspaces)) {
      throw new TypeError('CRITICAL: params.discoveredWorkspaces must be an array when provided.');
    }

    const esc = escapeAttrHtml;
    const defaultPath = typeof params.defaultPath === 'string' ? params.defaultPath.trim() : '';
    const errorMessage = typeof params.errorMessage === 'string' && params.errorMessage.trim()
      ? params.errorMessage.trim()
      : '';
    const discovered = Array.isArray(params.discoveredWorkspaces) ? params.discoveredWorkspaces : [];
    const isLoading = params.loading === true || (!Array.isArray(params.discoveredWorkspaces) && params.deferDiscovery === true);

    const errorHtml = errorMessage
      ? `<div class="git-dropdown-error" id="enroll-ws-error" role="alert" style="margin-bottom:10px">${esc(errorMessage)}</div>`
      : `<div class="git-dropdown-error hidden" id="enroll-ws-error" role="alert" style="margin-bottom:10px"></div>`;

    const suggestionsHtml = buildEnrollWorkspaceSuggestionsHtml(discovered, {
      filterText: defaultPath,
      selectedPath: defaultPath,
      loading: isLoading
    });
    const countLabel = isLoading ? '…' : String(discovered.length);

    return `
      ${errorHtml}
      <div class="form-group">
        <label>Workspace Directory Path</label>
        <input id="inp-prog-ws-path" value="${esc(defaultPath)}" placeholder="C:/Users/you/projects/my-workspace" autocomplete="off" />
      </div>
      <div class="enroll-ws-suggestions-section" id="enroll-ws-suggestions-section">
        <div class="enroll-ws-suggestions-header">
          <span>Discovered Antigravity Workspaces</span>
          <span class="enroll-ws-suggestions-count" id="enroll-ws-suggestions-count">${countLabel}</span>
        </div>
        <div class="enroll-ws-suggestions-list" id="enroll-ws-suggestions" role="listbox" aria-label="Discovered Antigravity Workspaces">
          ${suggestionsHtml}
        </div>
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

    const hasPreset = Array.isArray(ctx.discoveredWorkspaces) || Array.isArray(ctx.defaults?.discoveredWorkspaces);
    const initialList = Array.isArray(ctx.discoveredWorkspaces)
      ? ctx.discoveredWorkspaces
      : (Array.isArray(ctx.defaults?.discoveredWorkspaces) ? ctx.defaults.discoveredWorkspaces : undefined);

    const formParams = {
      ...(ctx.defaults || {}),
      ...(initialList ? { discoveredWorkspaces: initialList } : { deferDiscovery: true })
    };

    const confirmAction = openModal(doc, 'Add Solony Workspace', buildEnrollWorkspaceForm(formParams), async () => {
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

    const pathEl = doc.getElementById('inp-prog-ws-path');
    const suggestionsEl = doc.getElementById('enroll-ws-suggestions');
    const countEl = doc.getElementById('enroll-ws-suggestions-count');
    let discoveredList = Array.isArray(initialList) ? initialList : [];
    let isLoading = !hasPreset;

    const renderSuggestions = () => {
      if (!suggestionsEl) return;
      const currentVal = pathEl && typeof pathEl.value === 'string' ? pathEl.value : '';
      suggestionsEl.innerHTML = buildEnrollWorkspaceSuggestionsHtml(discoveredList, {
        filterText: currentVal,
        selectedPath: currentVal,
        loading: isLoading
      });
      if (countEl) {
        countEl.textContent = isLoading ? '…' : String(discoveredList.length);
      }
      if (typeof suggestionsEl.querySelectorAll === 'function') {
        suggestionsEl.querySelectorAll('.enroll-ws-suggestion-item').forEach((btn) => {
          btn.onclick = () => {
            const wsPath = typeof btn.getAttribute === 'function' ? btn.getAttribute('data-ws-path') : '';
            if (!wsPath) return;
            if (pathEl) {
              pathEl.value = wsPath;
              if (typeof pathEl.focus === 'function') pathEl.focus();
            }
            const errEl = doc.getElementById('enroll-ws-error');
            if (errEl && errEl.classList && typeof errEl.classList.add === 'function') {
              errEl.classList.add('hidden');
            }
            renderSuggestions();
          };
        });
      }
    };

    if (pathEl && typeof pathEl === 'object') {
      if (typeof pathEl.addEventListener === 'function') {
        pathEl.addEventListener('input', () => renderSuggestions());
      } else {
        pathEl.oninput = () => renderSuggestions();
      }
    }

    if (hasPreset) {
      renderSuggestions();
    } else if (suggestionsEl) {
      Promise.resolve()
        .then(() => apiCall('/api/discover-workspaces', 'GET'))
        .then((res) => {
          isLoading = false;
          discoveredList = (res && Array.isArray(res.workspaces)) ? res.workspaces : [];
          if (doc.getElementById('enroll-ws-suggestions') === suggestionsEl) {
            renderSuggestions();
          }
        })
        .catch(() => {
          isLoading = false;
          discoveredList = [];
          if (doc.getElementById('enroll-ws-suggestions') === suggestionsEl) {
            renderSuggestions();
          }
        });
    }

    return confirmAction;
  }

  /**
   * Filters Linear catalog projects to those associated with `teamKey` (case-insensitive),
   * or returns all projects when `teamKey` is empty.
   * @param {Array<object>} projects
   * @param {string|null|undefined} teamKey
   * @returns {Array<object>}
   */
  function filterLinearProjectsForTeam(projects, teamKey) {
    if (!Array.isArray(projects)) {
      throw new TypeError('CRITICAL: projects must be an array.');
    }
    if (teamKey !== undefined && teamKey !== null && typeof teamKey !== 'string') {
      throw new TypeError('CRITICAL: teamKey must be a string, null, or undefined.');
    }
    const needle = typeof teamKey === 'string' ? teamKey.trim().toLowerCase() : '';
    const validProjects = projects.filter((p) => p && typeof p === 'object' && typeof p.name === 'string' && p.name.trim());
    if (!needle) {
      return validProjects;
    }
    return validProjects.filter((p) => {
      const pTeams = Array.isArray(p.teams) ? p.teams : [];
      return pTeams.some((t) => (
        t && typeof t === 'object' && (
          (typeof t.key === 'string' && t.key.trim().toLowerCase() === needle) ||
          (typeof t.name === 'string' && t.name.trim().toLowerCase() === needle) ||
          (typeof t.id === 'string' && t.id.trim().toLowerCase() === needle)
        )
      ));
    });
  }

  /**
   * Builds the HTML for Linear Team & Project inputs (or `<select>` dropdowns when catalog is loaded)
   * plus the inline catalog status/error hint (#172).
   * @param {{
   *   team?: string,
   *   project?: string,
   *   hasApiKey?: boolean,
   *   linearCatalog?: { configured?: boolean, teams?: Array<object>, projects?: Array<object>, error?: string }|null,
   *   linearCatalogLoading?: boolean
   * }} [options={}]
   * @returns {string}
   */
  function buildWorkspaceSettingsLinearFields(options = {}) {
    if (options !== undefined && options !== null && (typeof options !== 'object' || Array.isArray(options))) {
      throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
    }
    const opts = options || {};
    const teamVal = typeof opts.team === 'string' ? opts.team.trim() : '';
    const projectVal = typeof opts.project === 'string' ? opts.project.trim() : '';
    const hasApiKey = Boolean(opts.hasApiKey);
    const catalog = opts.linearCatalog && typeof opts.linearCatalog === 'object' && !Array.isArray(opts.linearCatalog)
      ? opts.linearCatalog
      : null;
    const catalogReady = Boolean(
      hasApiKey &&
      catalog &&
      catalog.configured !== false &&
      !catalog.error &&
      (Array.isArray(catalog.teams) || Array.isArray(catalog.projects))
    );

    let teamControlHtml = '';
    let projectControlHtml = '';

    if (catalogReady) {
      const teams = (Array.isArray(catalog.teams) ? catalog.teams : [])
        .filter((t) => t && typeof t === 'object' && typeof t.key === 'string' && t.key.trim() && typeof t.name === 'string' && t.name.trim());
      const allProjects = Array.isArray(catalog.projects) ? catalog.projects : [];

      const matchedTeam = teamVal
        ? teams.find((t) => t.key.trim().toLowerCase() === teamVal.toLowerCase()) || null
        : null;
      const resolvedTeamKey = matchedTeam ? matchedTeam.key.trim() : teamVal;

      const teamOptions = [
        `<option value=""${!resolvedTeamKey ? ' selected' : ''}>None</option>`,
        ...teams.map((t) => {
          const key = t.key.trim();
          const label = `${key} — ${t.name.trim()}`;
          const isSelected = Boolean(matchedTeam && matchedTeam.key.trim() === key);
          return `<option value="${escapeAttrHtml(key)}"${isSelected ? ' selected' : ''}>${escapeAttrHtml(label)}</option>`;
        })
      ];
      if (teamVal && !matchedTeam) {
        teamOptions.push(`<option value="${escapeAttrHtml(teamVal)}" selected>${escapeAttrHtml(teamVal)} (saved)</option>`);
      }

      const filteredProjects = filterLinearProjectsForTeam(allProjects, resolvedTeamKey);
      const matchedProject = projectVal
        ? filteredProjects.find((p) => p.name.trim().toLowerCase() === projectVal.toLowerCase()) || null
        : null;
      const projectOptions = [
        `<option value=""${!projectVal ? ' selected' : ''}>None</option>`,
        ...filteredProjects.map((p) => {
          const name = p.name.trim();
          const isSelected = Boolean(matchedProject && matchedProject.name.trim() === name);
          return `<option value="${escapeAttrHtml(name)}"${isSelected ? ' selected' : ''}>${escapeAttrHtml(name)}</option>`;
        })
      ];
      if (projectVal && !matchedProject) {
        projectOptions.push(`<option value="${escapeAttrHtml(projectVal)}" selected>${escapeAttrHtml(projectVal)} (saved)</option>`);
      }

      teamControlHtml = `<select id="inp-ws-linear-team">${teamOptions.join('')}</select>`;
      projectControlHtml = `<select id="inp-ws-linear-project">${projectOptions.join('')}</select>`;
    } else {
      teamControlHtml = `<input id="inp-ws-linear-team" value="${escapeAttrHtml(teamVal)}" placeholder="e.g. ENG" />`;
      projectControlHtml = `<input id="inp-ws-linear-project" value="${escapeAttrHtml(projectVal)}" placeholder="e.g. Solony" />`;
    }

    let statusHtml = `<div id="ws-linear-catalog-status" class="meta-row modal-helper-text hidden" style="margin-top:4px;font-size:var(--font-size-small);opacity:0.78"></div>`;
    if (hasApiKey && opts.linearCatalogLoading) {
      statusHtml = `<div id="ws-linear-catalog-status" class="meta-row modal-helper-text" style="margin-top:4px;font-size:var(--font-size-small);opacity:0.78">Loading Linear teams &amp; projects...</div>`;
    } else if (hasApiKey && catalog && catalog.error) {
      statusHtml = `<div id="ws-linear-catalog-status" class="meta-row modal-helper-text" style="margin-top:4px;font-size:var(--font-size-small);color:var(--sol-status-danger, #f87171)">Linear catalog unavailable: ${escapeAttrHtml(String(catalog.error))}</div>`;
    }

    return `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div class="form-group" style="min-width:0">
          <label for="inp-ws-linear-team">Linear Team</label>
          ${teamControlHtml}
        </div>
        <div class="form-group" style="min-width:0">
          <label for="inp-ws-linear-project">Linear Project</label>
          ${projectControlHtml}
        </div>
      </div>
      ${statusHtml}
    `;
  }

  /**
   * Formats a `/api/linear-verify-key` response into plain inline semantic feedback.
   * @param {object} result
   * @returns {{ tone: 'success'|'warning'|'error', text: string }}
   */
  function formatLinearVerificationMessage(result) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new TypeError('CRITICAL: result must be a non-null plain object.');
    }
    if (result.valid !== undefined && typeof result.valid !== 'boolean') {
      throw new TypeError('CRITICAL: result.valid must be a boolean when provided.');
    }
    if (!result.valid) {
      const errMsg = typeof result.error === 'string' && result.error.trim()
        ? result.error.trim().replace(/^CRITICAL:\s*/i, '')
        : 'Invalid or revoked Linear API key (HTTP 401)';
      return { tone: 'error', text: `✕ ${errMsg}` };
    }
    const orgLabel = typeof result.organizationName === 'string' && result.organizationName.trim()
      ? result.organizationName.trim()
      : 'Linear';
    const viewerLabel = typeof result.viewerName === 'string' && result.viewerName.trim()
      ? ` (${result.viewerName.trim()})`
      : '';
    if (result.canWrite) {
      return {
        tone: 'success',
        text: `✓ Connected to ${orgLabel}${viewerLabel} — Read & Write access verified`
      };
    }
    return {
      tone: 'warning',
      text: `⚠ Read-only key (${orgLabel}) — browsing works; creating/editing issues disabled`
    };
  }

  /**
   * Builds the 2-state Linear API Key credential control HTML per DESIGN.md (#193):
   * - State 1 (saved): green status dot + monospace masked key + org/viewer metadata + ghost Test & Reset buttons
   * - State 2 (input): single-row password input + Verify & Save primary button (+ Cancel/Clear when replacing)
   *
   * @param {object|null|undefined} creds
   * @param {{ mode?: 'saved'|'input', feedback?: { tone?: 'success'|'warning'|'error'|'muted', text?: string }|null, busy?: boolean }} [options={}]
   * @returns {string}
   */
  function buildLinearCredentialsSectionHtml(creds, options = {}) {
    if (creds !== undefined && creds !== null && (typeof creds !== 'object' || Array.isArray(creds))) {
      throw new TypeError('CRITICAL: creds must be a plain object, null, or undefined.');
    }
    if (options !== undefined && options !== null && (typeof options !== 'object' || Array.isArray(options))) {
      throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
    }
    const opts = options || {};
    const hasApiKey = Boolean(creds && creds.hasLinearApiKey);
    const keySource = creds && (creds.source === 'config' || creds.source === 'env') ? creds.source : null;
    const maskedKey = creds && typeof creds.maskedKey === 'string' && creds.maskedKey.trim()
      ? creds.maskedKey.trim()
      : '••••';
    const verification = creds && creds.verification && typeof creds.verification === 'object'
      ? creds.verification
      : null;

    const mode = opts.mode === 'input' || !hasApiKey ? 'input' : 'saved';
    const busy = Boolean(opts.busy);
    const feedback = opts.feedback && typeof opts.feedback === 'object' ? opts.feedback : null;
    const feedbackText = feedback && typeof feedback.text === 'string' ? feedback.text.trim() : '';
    const feedbackTone = feedback && (feedback.tone === 'success' || feedback.tone === 'warning' || feedback.tone === 'error' || feedback.tone === 'muted')
      ? feedback.tone
      : 'muted';
    const feedbackHtml = `
      <div id="ws-linear-key-feedback" class="linear-cred-feedback${feedbackText ? ` is-${feedbackTone}` : ' hidden'}" role="status"${feedbackText ? '' : ' hidden'}>${escapeAttrHtml(feedbackText)}</div>
    `;

    if (mode === 'saved') {
      const orgName = verification && typeof verification.organizationName === 'string' && verification.organizationName.trim()
        ? verification.organizationName.trim()
        : '';
      const viewerName = verification && typeof verification.viewerName === 'string' && verification.viewerName.trim()
        ? verification.viewerName.trim()
        : '';
      let metaText = '';
      if (orgName && viewerName) {
        metaText = `${orgName} (${viewerName})`;
      } else if (orgName || viewerName) {
        metaText = orgName || viewerName;
      } else if (keySource === 'env') {
        metaText = 'LINEAR_API_KEY env';
      }
      const metaHtml = metaText
        ? `<span class="linear-cred-meta">· ${escapeAttrHtml(metaText)}</span>`
        : '';
      const disabledAttr = busy ? ' disabled' : '';

      return `
        <div class="linear-cred-row" id="ws-linear-key-saved-row">
          <div class="linear-cred-info">
            <span class="linear-cred-dot" aria-hidden="true"></span>
            <code class="linear-cred-masked">${escapeAttrHtml(maskedKey)}</code>
            ${metaHtml}
          </div>
          <div class="linear-cred-actions">
            <button type="button" class="btn btn-sm btn-ghost" id="btn-ws-linear-key-test"${disabledAttr}>Test</button>
            <button type="button" class="btn btn-sm btn-ghost linear-cred-reset-btn" id="btn-ws-linear-key-reset"${disabledAttr}>Reset</button>
          </div>
        </div>
        ${feedbackHtml}
      `;
    }

    const disabledAttr = busy ? ' disabled' : '';
    const cancelBtnHtml = hasApiKey
      ? `<button type="button" class="btn btn-sm btn-ghost" id="btn-ws-linear-key-cancel"${disabledAttr}>Cancel</button>`
      : '';
    const clearBtnHtml = hasApiKey && keySource === 'config'
      ? `<button type="button" class="btn btn-sm btn-ghost linear-cred-reset-btn" id="btn-ws-linear-key-clear"${disabledAttr}>Clear</button>`
      : '';

    return `
      <div class="linear-cred-input-row" id="ws-linear-key-input-row">
        <input id="inp-ws-linear-api-key" type="password" autocomplete="off" value="" placeholder="Paste Linear Personal API Key (lin_api_...)"${disabledAttr} />
        <button type="button" class="btn btn-sm btn-primary" id="btn-ws-linear-key-verify"${disabledAttr}>Verify &amp; Save</button>
        ${clearBtnHtml}
        ${cancelBtnHtml}
      </div>
      ${feedbackHtml}
    `;
  }

  /**
   * Builds the HTML form for editing workspace metadata, Linear project binding,
   * and plugin-wide credentials across Workspace and Integrations tabs (#174).
   * @param {object} workspace
   * @param {{ linearCredentials?: { hasLinearApiKey?: boolean, source?: 'config'|'env'|null, maskedKey?: string|null, verification?: object }|null, linearCatalog?: object|null, linearCatalogLoading?: boolean, activeTab?: 'workspace'|'integrations' }} [options={}]
   * @returns {string}
   */
  /**
   * Normalizes `/api/state` `workspace.availableIssueTrackers` into `{ id, displayName }` select options,
   * always including the built-in GitHub (first) and Linear trackers.
   * @param {unknown} rawTrackers
   * @returns {Array<{ id: string, displayName: string }>}
   */
  function resolveIssueTrackerOptions(rawTrackers) {
    const builtIns = [
      { id: 'github', displayName: 'GitHub' },
      { id: 'linear', displayName: 'Linear' }
    ];
    const byId = new Map(builtIns.map((t) => [t.id, t]));
    if (Array.isArray(rawTrackers)) {
      for (const t of rawTrackers) {
        if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(t.id.trim().toLowerCase())) continue;
        const id = t.id.trim().toLowerCase();
        const displayName = typeof t.displayName === 'string' && t.displayName.trim() ? t.displayName.trim() : id;
        byId.set(id, { id, displayName });
      }
    }
    const github = byId.get('github');
    byId.delete('github');
    return [github, ...byId.values()];
  }

  function buildWorkspaceSettingsForm(workspace, options = {}) {
    if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) {
      throw new TypeError('CRITICAL: workspace must be a non-null plain object.');
    }
    if (typeof workspace.name !== 'string' || !workspace.name.trim()) {
      throw new TypeError('CRITICAL: workspace.name must be a non-empty string.');
    }
    if (options !== undefined && options !== null && (typeof options !== 'object' || Array.isArray(options))) {
      throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
    }
    const activeTab = (options && options.activeTab !== undefined) ? options.activeTab : 'workspace';
    if (activeTab !== 'workspace' && activeTab !== 'integrations') {
      throw new TypeError('CRITICAL: options.activeTab must be "workspace" or "integrations".');
    }
    const isWorkspaceTab = activeTab === 'workspace';
    const isIntegrationsTab = activeTab === 'integrations';

    const linear = (workspace.linear && typeof workspace.linear === 'object' && !Array.isArray(workspace.linear))
      ? workspace.linear
      : null;
    const teamVal = typeof linear?.team === 'string' ? linear.team : '';
    const projectVal = typeof linear?.project === 'string' ? linear.project : '';
    const descVal = typeof workspace.description === 'string' ? workspace.description : '';
    const defaultBranchStrategy = (typeof workspace.defaultBranchStrategy === 'string' && workspace.defaultBranchStrategy.trim() === 'current_branch')
      ? 'current_branch'
      : 'isolated_worktree';
    const trackerOptions = resolveIssueTrackerOptions(workspace.availableIssueTrackers);
    const rawIssueTracker = typeof workspace.issueTracker === 'string'
      ? workspace.issueTracker.trim().toLowerCase()
      : 'github';
    const issueTracker = trackerOptions.some((t) => t.id === rawIssueTracker) ? rawIssueTracker : 'github';
    const isLinearTracker = issueTracker === 'linear';
    const isGitHubTracker = issueTracker === 'github';
    const activeTrackerOption = trackerOptions.find((t) => t.id === issueTracker) || trackerOptions[0];
    const trackerOptionsHtml = trackerOptions.map((t) => {
      const label = t.id === 'github' ? 'GitHub Issues (Default)' : t.displayName;
      return `<option value="${escapeAttrHtml(t.id)}"${t.id === issueTracker ? ' selected' : ''}>${escapeAttrHtml(label)}</option>`;
    }).join('\n              ');

    const repoWebUrl = typeof workspace.repoWebUrl === 'string' && workspace.repoWebUrl.trim()
      ? workspace.repoWebUrl.trim().replace(/\/+$/, '')
      : '';
    const repoSlugMatch = repoWebUrl.match(/github\.com\/([^/]+\/[^/]+)$/i);
    const githubRepoLabel = repoSlugMatch ? repoSlugMatch[1] : repoWebUrl;

    const creds = (options && options.linearCredentials && typeof options.linearCredentials === 'object')
      ? options.linearCredentials
      : ((workspace.linearCredentials && typeof workspace.linearCredentials === 'object') ? workspace.linearCredentials : null);
    const hasApiKey = Boolean(creds && creds.hasLinearApiKey);
    const linearCredentialsHtml = buildLinearCredentialsSectionHtml(creds, {
      ...(options && options.linearCredentialsMode ? { mode: options.linearCredentialsMode } : {}),
      ...(options && options.linearCredentialsFeedback ? { feedback: options.linearCredentialsFeedback } : {})
    });

    const linearFieldsHtml = buildWorkspaceSettingsLinearFields({
      team: teamVal,
      project: projectVal,
      hasApiKey,
      linearCatalog: options && options.linearCatalog ? options.linearCatalog : null,
      linearCatalogLoading: Boolean(options && options.linearCatalogLoading)
    });

    return `
      <div class="git-dropdown-error hidden" id="ws-settings-error" role="alert" style="margin-bottom:10px"></div>
      <div class="settings-tabs" role="tablist" aria-label="Settings sections">
        <button type="button" class="tab-btn settings-tab-btn${isWorkspaceTab ? ' active' : ''}" id="tab-settings-workspace" role="tab" aria-selected="${isWorkspaceTab ? 'true' : 'false'}" aria-controls="panel-settings-workspace" data-settings-tab="workspace">Workspace</button>
        <button type="button" class="tab-btn settings-tab-btn${isIntegrationsTab ? ' active' : ''}" id="tab-settings-integrations" role="tab" aria-selected="${isIntegrationsTab ? 'true' : 'false'}" aria-controls="panel-settings-integrations" data-settings-tab="integrations">Integrations</button>
      </div>
      <div id="panel-settings-workspace" class="settings-tab-panel${isWorkspaceTab ? '' : ' hidden'}" role="tabpanel" aria-labelledby="tab-settings-workspace"${isWorkspaceTab ? '' : ' hidden'}>
        <div class="form-group">
          <label for="inp-ws-name">Workspace Name</label>
          <input id="inp-ws-name" value="${escapeAttrHtml(workspace.name)}" placeholder="Workspace name" />
        </div>
        <div class="form-group">
          <label for="inp-ws-desc">Description</label>
          <input id="inp-ws-desc" value="${escapeAttrHtml(descVal)}" placeholder="Optional workspace description" />
        </div>
        <div class="form-group" style="min-width:0">
          <label for="inp-ws-branch-strategy">Default Branch Strategy</label>
          <select id="inp-ws-branch-strategy">
            <option value="isolated_worktree"${defaultBranchStrategy === 'isolated_worktree' ? ' selected' : ''}>Dedicated Worktree (Isolated Branch)</option>
            <option value="current_branch"${defaultBranchStrategy === 'current_branch' ? ' selected' : ''}>Current Branch (In-place)</option>
          </select>
          <div class="meta-row modal-helper-text" style="margin-top:4px;font-size:var(--font-size-small);opacity:0.78">
            Preselected for new worker launches and one-click issue launches in this workspace.
          </div>
        </div>
      </div>
      <div id="panel-settings-integrations" class="settings-tab-panel${isIntegrationsTab ? '' : ' hidden'}" role="tabpanel" aria-labelledby="tab-settings-integrations"${isIntegrationsTab ? '' : ' hidden'}>
        <div class="modal-section">
          <div class="modal-section-header">
            <span class="modal-section-title">Issue Tracker</span>
          </div>
          <div class="form-group" style="min-width:0;margin-bottom:4px">
            <label for="inp-ws-issue-tracker">Active Issue Tracker</label>
            <select id="inp-ws-issue-tracker">
              ${trackerOptionsHtml}
            </select>
            <div class="meta-row modal-helper-text" style="margin-top:4px;font-size:var(--font-size-small);opacity:0.78">
              Selects which tracker the Issues tab, milestones, worker launch, and MCP issue tools use.
            </div>
          </div>
        </div>
        <div id="ws-custom-tracker-section" class="modal-section${(isGitHubTracker || isLinearTracker) ? ' hidden' : ''}"${(isGitHubTracker || isLinearTracker) ? ' hidden' : ''} style="margin-top:12px">
          <div class="meta-row modal-helper-text" id="ws-custom-tracker-status" style="font-size:var(--font-size-normal)">
            ${escapeAttrHtml(activeTrackerOption.displayName)} is provided by a registered tracker plugin; its connection settings are managed by that plugin.
          </div>
        </div>
        <div id="ws-github-integration-section" class="modal-section${isGitHubTracker ? '' : ' hidden'}"${isGitHubTracker ? '' : ' hidden'} style="margin-top:12px">
          <div class="modal-section-header">
            <span class="modal-section-title">GitHub Repository</span>
          </div>
          <div class="meta-row modal-helper-text" id="ws-github-repo-status" style="font-size:var(--font-size-normal)">
            ${githubRepoLabel
              ? `Connected to <code>${escapeAttrHtml(githubRepoLabel)}</code>`
              : 'No GitHub remote detected — using local <code>.solony/issues.json</code> snapshot.'}
          </div>
          <div class="meta-row modal-helper-text" style="margin-top:4px;font-size:var(--font-size-small);opacity:0.78">
            Uses native GitHub Issues &amp; Milestones via the authenticated <code>gh</code> CLI.
          </div>
        </div>
        <div id="ws-linear-integration-section" class="${isLinearTracker ? '' : 'hidden'}"${isLinearTracker ? '' : ' hidden'}>
          ${(!hasApiKey || (!teamVal && !projectVal)) ? `<div id="ws-linear-tracker-hint" class="modal-hint-note" style="margin-top:10px">Linear tracker is active: ${!hasApiKey ? 'configure a Linear API Key below and ' : ''}bind a Linear Team or Project to load issues.</div>` : ''}
          <div class="modal-section" style="margin-top:12px">
            <div class="modal-section-header">
              <span class="modal-section-title">Linear API Key</span>
            </div>
            <div id="ws-linear-credentials-container">
              ${linearCredentialsHtml}
            </div>
            <div class="meta-row modal-helper-text linear-cred-helper" title="Stored in ~/.gemini/antigravity/plugin_data/solony/credentials.json (never written to .solony/workspace.json). Falls back to LINEAR_API_KEY env if unset.">
              Plugin-wide credential stored locally outside Git
            </div>
          </div>
          <div class="modal-section" style="margin-top:12px">
            <div class="modal-section-header">
              <span class="modal-section-title" id="ws-linear-binding-title">Linear Workspace Binding</span>
            </div>
            <div id="ws-linear-binding-fields">
              ${linearFieldsHtml}
            </div>
            <div class="meta-row modal-helper-text" style="margin-top:4px;font-size:var(--font-size-small);opacity:0.78">
              Persisted to <code>.solony/workspace.json</code>. Leave both Team and Project blank to clear the Linear binding.
            </div>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * Switches the active tab inside the Settings modal between 'workspace' and 'integrations'.
   * @param {Document} doc
   * @param {'workspace'|'integrations'} tab
   */
  function setWorkspaceSettingsTab(doc, tab) {
    assertDocument(doc);
    if (tab !== 'workspace' && tab !== 'integrations') {
      throw new TypeError('CRITICAL: tab must be "workspace" or "integrations".');
    }

    const isWorkspace = tab === 'workspace';
    const wsTabEl = doc.getElementById('tab-settings-workspace');
    const integrationsTabEl = doc.getElementById('tab-settings-integrations');
    const wsPanelEl = doc.getElementById('panel-settings-workspace');
    const integrationsPanelEl = doc.getElementById('panel-settings-integrations');

    const syncTabBtn = (el, active) => {
      if (!el) return;
      if (el.classList) {
        if (typeof el.classList.toggle === 'function') {
          el.classList.toggle('active', active);
        } else if (active && typeof el.classList.add === 'function') {
          el.classList.add('active');
        } else if (!active && typeof el.classList.remove === 'function') {
          el.classList.remove('active');
        }
      }
      if (typeof el.setAttribute === 'function') {
        el.setAttribute('aria-selected', active ? 'true' : 'false');
      }
    };

    const syncPanel = (el, active) => {
      if (!el) return;
      if (el.classList) {
        if (typeof el.classList.toggle === 'function') {
          el.classList.toggle('hidden', !active);
        } else if (!active && typeof el.classList.add === 'function') {
          el.classList.add('hidden');
        } else if (active && typeof el.classList.remove === 'function') {
          el.classList.remove('hidden');
        }
      }
      el.hidden = !active;
      if (typeof el.setAttribute === 'function' && typeof el.removeAttribute === 'function') {
        if (active) el.removeAttribute('hidden');
        else el.setAttribute('hidden', '');
      }
    };

    syncTabBtn(wsTabEl, isWorkspace);
    syncTabBtn(integrationsTabEl, !isWorkspace);
    syncPanel(wsPanelEl, isWorkspace);
    syncPanel(integrationsPanelEl, !isWorkspace);
  }

  /**
   * Opens the Workspace Settings modal to update workspace metadata, Linear project binding,
   * and plugin-wide Linear API credentials.
   * @param {object} ctx
   * @returns {Function}
   */
  function promptWorkspaceSettings(ctx) {
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) {
      throw new TypeError('CRITICAL: ctx must be a non-null plain object.');
    }
    const { doc, workspace, apiCall, onCompleted, linearCredentials, linearCatalog, loadLinearCatalog, activeTab } = ctx;
    assertDocument(doc);
    if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) {
      throw new TypeError('CRITICAL: ctx.workspace must be a non-null plain object.');
    }
    if (typeof apiCall !== 'function' || typeof onCompleted !== 'function') {
      throw new TypeError('CRITICAL: ctx.apiCall and ctx.onCompleted must be functions.');
    }

    let activeCreds = (linearCredentials && typeof linearCredentials === 'object')
      ? linearCredentials
      : ((workspace.linearCredentials && typeof workspace.linearCredentials === 'object') ? workspace.linearCredentials : null);
    let hasApiKey = Boolean(activeCreds && activeCreds.hasLinearApiKey);
    const shouldFetchCatalog = Boolean(hasApiKey && !linearCatalog && typeof loadLinearCatalog === 'function');
    let activeCatalog = linearCatalog || null;

    const action = openModal(doc, 'Workspace Settings', buildWorkspaceSettingsForm(workspace, {
      linearCredentials: activeCreds,
      linearCatalog: activeCatalog,
      linearCatalogLoading: shouldFetchCatalog,
      ...(activeTab !== undefined ? { activeTab } : {})
    }), async () => {
      const nameEl = doc.getElementById('inp-ws-name');
      const descEl = doc.getElementById('inp-ws-desc');
      const branchStrategyEl = doc.getElementById('inp-ws-branch-strategy');
      const apiKeyEl = doc.getElementById('inp-ws-linear-api-key');
      const teamEl = doc.getElementById('inp-ws-linear-team');
      const projectEl = doc.getElementById('inp-ws-linear-project');
      const issueTrackerEl = doc.getElementById('inp-ws-issue-tracker');
      const errEl = doc.getElementById('ws-settings-error');

      const name = nameEl && typeof nameEl.value === 'string' ? nameEl.value.trim() : '';
      const description = descEl && typeof descEl.value === 'string' ? descEl.value.trim() : '';
      const defaultBranchStrategy = (branchStrategyEl && typeof branchStrategyEl.value === 'string' && branchStrategyEl.value.trim() === 'current_branch')
        ? 'current_branch'
        : 'isolated_worktree';
      const linearApiKey = apiKeyEl && typeof apiKeyEl.value === 'string' ? apiKeyEl.value.trim() : '';
      const team = teamEl && typeof teamEl.value === 'string' ? teamEl.value.trim() : '';
      const project = projectEl && typeof projectEl.value === 'string' ? projectEl.value.trim() : '';
      const rawIssueTracker = issueTrackerEl && typeof issueTrackerEl.value === 'string'
        ? issueTrackerEl.value.trim().toLowerCase()
        : 'github';
      const allowedTrackerIds = resolveIssueTrackerOptions(workspace.availableIssueTrackers).map((t) => t.id);
      const issueTracker = allowedTrackerIds.includes(rawIssueTracker) ? rawIssueTracker : 'github';

      if (!name) {
        setWorkspaceSettingsTab(doc, 'workspace');
        if (errEl) {
          errEl.textContent = 'Workspace name is required.';
          if (errEl.classList && typeof errEl.classList.remove === 'function') errEl.classList.remove('hidden');
        }
        return;
      }

      const linear = (team || project)
        ? { team: team || null, project: project || null }
        : null;

      const payload = {
        name,
        description,
        defaultBranchStrategy,
        issueTracker,
        linear,
        ...(linearApiKey ? { linearApiKey } : {})
      };

      try {
        const nextState = await apiCall('/api/workspace-config', 'POST', payload);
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

    const tabWsEl = doc.getElementById('tab-settings-workspace');
    if (tabWsEl) {
      tabWsEl.onclick = () => setWorkspaceSettingsTab(doc, 'workspace');
    }
    const tabIntegrationsEl = doc.getElementById('tab-settings-integrations');
    if (tabIntegrationsEl) {
      tabIntegrationsEl.onclick = () => setWorkspaceSettingsTab(doc, 'integrations');
    }
    const issueTrackerEl = doc.getElementById('inp-ws-issue-tracker');
    if (issueTrackerEl) {
      issueTrackerEl.onchange = () => {
        const selected = typeof issueTrackerEl.value === 'string' ? issueTrackerEl.value.trim().toLowerCase() : 'github';
        const isLin = selected === 'linear';
        const isGh = selected === 'github';
        const toggleHidden = (id, hide) => {
          const el = doc.getElementById(id);
          if (!el) return;
          if (el.classList && typeof el.classList.toggle === 'function') {
            el.classList.toggle('hidden', hide);
          } else if (el.classList) {
            if (hide && typeof el.classList.add === 'function') el.classList.add('hidden');
            else if (!hide && typeof el.classList.remove === 'function') el.classList.remove('hidden');
          }
          el.hidden = hide;
          if (typeof el.setAttribute === 'function' && typeof el.removeAttribute === 'function') {
            if (hide) el.setAttribute('hidden', '');
            else el.removeAttribute('hidden');
          }
        };
        toggleHidden('ws-github-integration-section', !isGh);
        toggleHidden('ws-linear-integration-section', !isLin);
        toggleHidden('ws-custom-tracker-section', isGh || isLin);
      };
    }

    const wireLinearTeamChangeHandler = () => {
      if (!activeCatalog || activeCatalog.configured === false || activeCatalog.error) return;
      const teamEl = doc.getElementById('inp-ws-linear-team');
      if (!teamEl) return;
      teamEl.onchange = () => {
        const selectedTeam = typeof teamEl.value === 'string' ? teamEl.value.trim() : '';
        const projectEl = doc.getElementById('inp-ws-linear-project');
        if (!projectEl) return;
        const currentProject = typeof projectEl.value === 'string' ? projectEl.value.trim() : '';
        const allProjects = Array.isArray(activeCatalog.projects) ? activeCatalog.projects : [];
        const filteredProjects = filterLinearProjectsForTeam(allProjects, selectedTeam);
        const matchedProject = currentProject
          ? filteredProjects.find((p) => p.name.trim().toLowerCase() === currentProject.toLowerCase()) || null
          : null;
        const nextProjectValue = matchedProject ? matchedProject.name.trim() : '';
        const optionsHtml = [
          `<option value=""${!nextProjectValue ? ' selected' : ''}>None</option>`,
          ...filteredProjects.map((p) => {
            const name = p.name.trim();
            return `<option value="${escapeAttrHtml(name)}"${name === nextProjectValue ? ' selected' : ''}>${escapeAttrHtml(name)}</option>`;
          })
        ].join('');
        projectEl.innerHTML = optionsHtml;
        projectEl.value = nextProjectValue;
      };
    };

    const refreshLinearCatalogDropdowns = (catalogOpts = {}) => {
      if (typeof loadLinearCatalog !== 'function') return Promise.resolve();
      const container = doc.getElementById('ws-linear-binding-fields');
      const teamEl = doc.getElementById('inp-ws-linear-team');
      const projectEl = doc.getElementById('inp-ws-linear-project');
      const currentTeam = teamEl && typeof teamEl.value === 'string'
        ? teamEl.value.trim()
        : (typeof workspace.linear?.team === 'string' ? workspace.linear.team : '');
      const currentProject = projectEl && typeof projectEl.value === 'string'
        ? projectEl.value.trim()
        : (typeof workspace.linear?.project === 'string' ? workspace.linear.project : '');
      if (container) {
        container.innerHTML = buildWorkspaceSettingsLinearFields({
          team: currentTeam,
          project: currentProject,
          hasApiKey,
          linearCatalog: null,
          linearCatalogLoading: true
        });
      }
      return Promise.resolve()
        .then(() => loadLinearCatalog(catalogOpts))
        .then((catalog) => {
          const targetContainer = doc.getElementById('ws-linear-binding-fields');
          if (!targetContainer) return;
          activeCatalog = catalog && typeof catalog === 'object' ? catalog : null;
          targetContainer.innerHTML = buildWorkspaceSettingsLinearFields({
            team: currentTeam,
            project: currentProject,
            hasApiKey,
            linearCatalog: activeCatalog,
            linearCatalogLoading: false
          });
          wireLinearTeamChangeHandler();
        })
        .catch((err) => {
          const targetContainer = doc.getElementById('ws-linear-binding-fields');
          if (!targetContainer) return;
          const errCatalog = {
            configured: true,
            teams: [],
            projects: [],
            error: String(err?.message || 'Failed to load Linear catalog').replace(/^CRITICAL:\s*/i, '')
          };
          activeCatalog = errCatalog;
          targetContainer.innerHTML = buildWorkspaceSettingsLinearFields({
            team: currentTeam,
            project: currentProject,
            hasApiKey,
            linearCatalog: errCatalog,
            linearCatalogLoading: false
          });
        });
    };

    const renderCredentialsSection = (renderOpts = {}) => {
      const container = doc.getElementById('ws-linear-credentials-container');
      if (!container) return;
      container.innerHTML = buildLinearCredentialsSectionHtml(activeCreds, renderOpts);
      wireLinearCredentialsHandlers();
    };

    const wireLinearCredentialsHandlers = () => {
      const testBtn = doc.getElementById('btn-ws-linear-key-test');
      if (testBtn) {
        testBtn.onclick = async () => {
          renderCredentialsSection({
            mode: 'saved',
            busy: true,
            feedback: { tone: 'muted', text: 'Verifying Linear API key…' }
          });
          try {
            const res = await apiCall('/api/linear-verify-key', 'POST', {});
            const feedback = formatLinearVerificationMessage(res || {});
            if (res && res.valid) {
              activeCreds = res.linearCredentials || {
                ...(activeCreds || {}),
                hasLinearApiKey: true,
                maskedKey: res.maskedKey || activeCreds?.maskedKey || null,
                verification: {
                  viewerName: res.viewerName || null,
                  organizationName: res.organizationName || null,
                  canRead: Boolean(res.canRead),
                  canWrite: Boolean(res.canWrite)
                }
              };
              hasApiKey = true;
              if (typeof ctx.onCredentialsUpdated === 'function') {
                ctx.onCredentialsUpdated(activeCreds);
              }
            }
            renderCredentialsSection({ mode: 'saved', feedback });
          } catch (err) {
            const msg = String(err?.message || 'Failed to verify Linear API key').replace(/^CRITICAL:\s*/i, '');
            renderCredentialsSection({
              mode: 'saved',
              feedback: { tone: 'error', text: `✕ ${msg}` }
            });
          }
        };
      }

      const resetBtn = doc.getElementById('btn-ws-linear-key-reset');
      if (resetBtn) {
        resetBtn.onclick = () => {
          renderCredentialsSection({ mode: 'input' });
          const inputEl = doc.getElementById('inp-ws-linear-api-key');
          if (inputEl && typeof inputEl.focus === 'function') {
            inputEl.focus();
          }
        };
      }

      const cancelBtn = doc.getElementById('btn-ws-linear-key-cancel');
      if (cancelBtn) {
        cancelBtn.onclick = () => {
          renderCredentialsSection({ mode: 'saved' });
        };
      }

      const clearBtn = doc.getElementById('btn-ws-linear-key-clear');
      if (clearBtn) {
        clearBtn.onclick = async () => {
          renderCredentialsSection({
            mode: 'input',
            busy: true,
            feedback: { tone: 'muted', text: 'Clearing saved Linear API key…' }
          });
          try {
            const nextState = await apiCall('/api/workspace-config', 'POST', { clearLinearApiKey: true });
            activeCreds = nextState && nextState.linearCredentials
              ? nextState.linearCredentials
              : { hasLinearApiKey: false, source: null, maskedKey: null };
            hasApiKey = Boolean(activeCreds && activeCreds.hasLinearApiKey);
            activeCatalog = null;
            if (typeof ctx.onCredentialsUpdated === 'function') {
              ctx.onCredentialsUpdated(activeCreds);
            }
            renderCredentialsSection({
              mode: hasApiKey ? 'saved' : 'input',
              feedback: { tone: 'muted', text: 'Saved Linear API key cleared.' }
            });
            const bindingContainer = doc.getElementById('ws-linear-binding-fields');
            if (bindingContainer) {
              const teamEl = doc.getElementById('inp-ws-linear-team');
              const projectEl = doc.getElementById('inp-ws-linear-project');
              bindingContainer.innerHTML = buildWorkspaceSettingsLinearFields({
                team: teamEl && typeof teamEl.value === 'string' ? teamEl.value.trim() : '',
                project: projectEl && typeof projectEl.value === 'string' ? projectEl.value.trim() : '',
                hasApiKey,
                linearCatalog: null,
                linearCatalogLoading: false
              });
            }
          } catch (err) {
            const msg = String(err?.message || 'Failed to clear Linear API key').replace(/^CRITICAL:\s*/i, '');
            renderCredentialsSection({
              mode: 'input',
              feedback: { tone: 'error', text: `✕ ${msg}` }
            });
          }
        };
      }

      const verifyBtn = doc.getElementById('btn-ws-linear-key-verify');
      if (verifyBtn) {
        verifyBtn.onclick = async () => {
          const inputEl = doc.getElementById('inp-ws-linear-api-key');
          const enteredKey = inputEl && typeof inputEl.value === 'string' ? inputEl.value.trim() : '';
          if (!enteredKey) {
            renderCredentialsSection({
              mode: 'input',
              feedback: { tone: 'error', text: '✕ Paste a Linear Personal API Key first.' }
            });
            return;
          }
          renderCredentialsSection({
            mode: 'input',
            busy: true,
            feedback: { tone: 'muted', text: 'Verifying Linear API key…' }
          });
          try {
            const res = await apiCall('/api/linear-verify-key', 'POST', { apiKey: enteredKey, save: true });
            const feedback = formatLinearVerificationMessage(res || {});
            if (res && res.valid) {
              activeCreds = res.linearCredentials || {
                hasLinearApiKey: true,
                source: 'config',
                maskedKey: res.maskedKey || null,
                verification: {
                  viewerName: res.viewerName || null,
                  organizationName: res.organizationName || null,
                  canRead: Boolean(res.canRead),
                  canWrite: Boolean(res.canWrite)
                }
              };
              hasApiKey = true;
              if (typeof ctx.onCredentialsUpdated === 'function') {
                ctx.onCredentialsUpdated(activeCreds);
              }
              renderCredentialsSection({ mode: 'saved', feedback });
              await refreshLinearCatalogDropdowns({ forceRefresh: true });
            } else {
              renderCredentialsSection({ mode: 'input', feedback });
              const nextInput = doc.getElementById('inp-ws-linear-api-key');
              if (nextInput) {
                nextInput.value = enteredKey;
                if (typeof nextInput.focus === 'function') nextInput.focus();
              }
            }
          } catch (err) {
            const msg = String(err?.message || 'Failed to verify Linear API key').replace(/^CRITICAL:\s*/i, '');
            renderCredentialsSection({
              mode: 'input',
              feedback: { tone: 'error', text: `✕ ${msg}` }
            });
            const nextInput = doc.getElementById('inp-ws-linear-api-key');
            if (nextInput) nextInput.value = enteredKey;
          }
        };
      }
    };

    wireLinearTeamChangeHandler();
    wireLinearCredentialsHandlers();

    if (shouldFetchCatalog) {
      refreshLinearCatalogDropdowns();
    }

    return action;
  }

  /**
   * Builds the HTML form for saving a custom Issues tab Saved View (#140).
   * @param {{ query?: string, name?: string }} [defaults={}]
   * @returns {string}
   */
  function buildSaveIssueViewForm(defaults = {}) {
    if (!defaults || typeof defaults !== 'object' || Array.isArray(defaults)) {
      throw new TypeError('CRITICAL: defaults must be a non-null plain object.');
    }
    if (defaults.query !== undefined && typeof defaults.query !== 'string') {
      throw new TypeError('CRITICAL: defaults.query must be a string when provided.');
    }
    if (defaults.name !== undefined && typeof defaults.name !== 'string') {
      throw new TypeError('CRITICAL: defaults.name must be a string when provided.');
    }
    const queryVal = typeof defaults.query === 'string' ? defaults.query.trim() : '';
    const nameVal = typeof defaults.name === 'string' ? defaults.name.trim() : '';
    const isLinearTracker = typeof defaults.issueTracker === 'string' && defaults.issueTracker.trim().toLowerCase() === 'linear';
    const trackerDisplayName = typeof defaults.trackerDisplayName === 'string' && defaults.trackerDisplayName.trim()
      ? defaults.trackerDisplayName.trim()
      : (isLinearTracker ? 'Linear' : 'GitHub');
    const searchProviderLabel = `${escapeAttrHtml(trackerDisplayName)} Search`;

    return `
      <div class="git-dropdown-error hidden" id="save-issue-view-error" role="alert" style="margin-bottom:10px"></div>
      <div class="form-group">
        <label for="inp-issue-view-name">View Name</label>
        <input id="inp-issue-view-name" value="${escapeAttrHtml(nameVal)}" maxlength="60" placeholder="e.g. P0/P1 Bugs, Wave 1 Backend" />
      </div>
      <div class="form-group">
        <label for="inp-issue-view-query">Search / Filter Query</label>
        <input id="inp-issue-view-query" value="${escapeAttrHtml(queryVal)}" maxlength="500" placeholder="e.g. is:open priority <= P1 label:bug" />
      </div>
      <div class="meta-row" style="margin-top:4px;font-size:var(--font-size-small);opacity:0.8">
        Saved in <code>.solony/workspace.json</code> and executed server-side via ${searchProviderLabel}.
      </div>
    `;
  }

  /**
   * Opens the Save Issue View modal and persists the custom view in `.solony/workspace.json` (#140).
   * @param {object} ctx
   * @returns {Function}
   */
  function promptSaveIssueView(ctx) {
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) {
      throw new TypeError('CRITICAL: ctx must be a non-null plain object.');
    }
    const { doc, workspace, initialQuery, initialName, apiCall, onCompleted } = ctx;
    assertDocument(doc);
    if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) {
      throw new TypeError('CRITICAL: ctx.workspace must be a non-null plain object.');
    }
    if (typeof apiCall !== 'function' || typeof onCompleted !== 'function') {
      throw new TypeError('CRITICAL: ctx.apiCall and ctx.onCompleted must be functions.');
    }

    const action = openModal(
      doc,
      'Save Issue View',
      buildSaveIssueViewForm({
        query: typeof initialQuery === 'string' ? initialQuery : '',
        name: typeof initialName === 'string' ? initialName : '',
        issueTracker: workspace.issueTracker,
        trackerDisplayName: workspace.trackerDisplayName
      }),
      async () => {
        const nameEl = doc.getElementById('inp-issue-view-name');
        const queryEl = doc.getElementById('inp-issue-view-query');
        const errEl = doc.getElementById('save-issue-view-error');

        const name = nameEl && typeof nameEl.value === 'string' ? nameEl.value.trim() : '';
        const query = queryEl && typeof queryEl.value === 'string' ? queryEl.value.trim() : '';

        if (!name || !query) {
          if (errEl) {
            errEl.textContent = !name ? 'View name is required.' : 'Search query is required.';
            if (errEl.classList && typeof errEl.classList.remove === 'function') errEl.classList.remove('hidden');
          }
          return;
        }

        const existingViews = Array.isArray(workspace.issueViews) ? workspace.issueViews : [];
        const baseSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'view';
        const reserved = new Set(['all', 'active-waved', 'high-priority', 'assigned-to-me', 'all-open']);
        let viewId = reserved.has(baseSlug) ? `custom-${baseSlug}` : baseSlug;
        const usedIds = new Set(existingViews.map((v) => String(v?.id || '').toLowerCase()));
        let suffix = 2;
        while (usedIds.has(viewId)) {
          viewId = `${reserved.has(baseSlug) ? `custom-${baseSlug}` : baseSlug}-${suffix}`;
          suffix += 1;
        }

        const nextViews = [
          ...existingViews.map((v) => ({ id: v.id, name: v.name, query: v.query })),
          { id: viewId, name, query }
        ];

        try {
          const nextState = await apiCall('/api/workspace-config', 'POST', { issueViews: nextViews });
          closeModal(doc);
          onCompleted(nextState, { id: viewId, name, query });
        } catch (err) {
          const msg = String(err?.message || 'Failed to save view').replace(/^CRITICAL:\s*/i, '');
          if (errEl) {
            errEl.textContent = msg;
            if (errEl.classList && typeof errEl.classList.remove === 'function') errEl.classList.remove('hidden');
          }
          if (typeof ctx.onError === 'function') {
            ctx.onError(err);
          }
        }
      }
    );

    const nameInput = doc.getElementById('inp-issue-view-name');
    if (nameInput && typeof nameInput.focus === 'function') {
      nameInput.focus();
    }
    return action;
  }

  root.SolonyModals = {
    openModal,
    closeModal,
    formatLaunchErrorMessage,
    buildEditSessionForm,
    parseEditSessionIssuesInput,
    resolveModelIdForTag,
    resolveRecommendedModelDetailsForIssues,
    resolveRecommendedModelForIssues,
    resolveRecommendedExecutionModeForIssues,
    computeModelRecommendationBadgeState,
    buildModelOptionsHtml,
    computeIsolatedWorktreeSlug,
    formatBranchStrategyOptionLabels,
    isNonBaseFeatureBranch,
    buildCurrentBranchWarningHtml,
    buildBranchStrategyPreviewHtml,
    resolveWorkspaceLaunchTarget,
    buildLaunchWorkerForm,
    resolveArchiveWrapUpDefaults,
    buildClientArchiveWrapUpPlan,
    extractArchiveErrorMessage,
    buildArchiveSessionForm,
    buildEnrollWorkspaceSuggestionsHtml,
    buildEnrollWorkspaceForm,
    filterLinearProjectsForTeam,
    formatLinearVerificationMessage,
    buildLinearCredentialsSectionHtml,
    buildWorkspaceSettingsLinearFields,
    buildWorkspaceSettingsForm,
    resolveIssueTrackerOptions,
    setWorkspaceSettingsTab,
    buildSaveIssueViewForm,
    promptEditSession,
    promptLaunchWorkerSession,
    promptArchiveSession,
    promptEnrollWorkspace,
    promptWorkspaceSettings,
    promptSaveIssueView
  };
})();
