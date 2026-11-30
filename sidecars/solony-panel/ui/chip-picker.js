/**
 * Solony Reusable Multi-Select Chip & Searchable Picker Service.
 *
 * Shared by both the Edit Worker Details modal (#74) and the Launch Worker Session modal (#75)
 * for selecting multiple GitHub Issues (`[⊙ #12 ×]`) with live search filtering,
 * keyboard navigation, and direct `#123` entry.
 *
 * Pure HTML/filter functions + DOM controller, Node-testable via the `globalThis` IIFE pattern.
 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  const PICKER_KINDS = Object.freeze(['issues']);

  const FALLBACK_ISSUE_ICON = '⊙';
  const FALLBACK_GIT_BRANCH_SVG = '<svg class="meta-icon git-icon-repo" data-git-icon="canonical" viewBox="0 0 24 24"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>';
  const FALLBACK_GIT_WORKTREE_SVG = '<svg class="meta-icon git-icon-worktree" data-git-icon="worktree" viewBox="0 0 24 24"><path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5"/><circle cx="13" cy="12" r="2"/><path d="M18 19c-2.8 0-5-2.2-5-5v8"/><circle cx="20" cy="19" r="2"/></svg>';
  const AI_MODEL_SVG = '<svg class="meta-icon ai-model-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.2 C8.5 5.4 10.6 7.5 14.8 8 C10.6 8.5 8.5 10.6 8 14.8 C7.5 10.6 5.4 8.5 1.2 8 C5.4 7.5 7.5 5.4 8 1.2 Z"/></svg>';

  function getIssueIcon() {
    return (root.SolonyChipPopovers && root.SolonyChipPopovers.ISSUE_ICON) || FALLBACK_ISSUE_ICON;
  }

  function getGitBranchSvg() {
    return (root.SolonyCards && root.SolonyCards.GIT_BRANCH_SVG) || FALLBACK_GIT_BRANCH_SVG;
  }

  function getGitWorktreeSvg() {
    return (root.SolonyCards && root.SolonyCards.GIT_WORKTREE_SVG) || FALLBACK_GIT_WORKTREE_SVG;
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function assertPlainObject(value, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError(`CRITICAL: ${name} must be a non-null plain object.`);
    }
  }

  function assertPickerKind(kind) {
    if (!PICKER_KINDS.includes(kind)) {
      throw new TypeError(`CRITICAL: kind must be one of: ${PICKER_KINDS.join(', ')}.`);
    }
  }

  const GITHUB_ALIAS_PREFIXES = new Set(['GH', 'ISSUE']);

  /**
   * Parses a direct GitHub (`#123`, `123`, `GH-123`, GitHub URL) or Linear (`AXI-12`, Linear URL)
   * issue input into `{ id, number, provider, prefix }`, returning `null` when not a direct ref.
   *
   * @param {string} rawQuery
   * @returns {{ id: string, number: number, provider: 'github'|'linear', prefix: string|null } | null}
   */
  function parseDirectIssueToken(rawQuery) {
    if (typeof rawQuery !== 'string') {
      throw new TypeError('CRITICAL: rawQuery must be a string.');
    }
    const clean = rawQuery.trim().replace(/^\[+|\]+$/g, '').replace(/[,;]+$/, '').trim();
    if (!clean) return null;
    const ghUrlMatch = clean.match(/^https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/([1-9]\d*)\/?$/i);
    const ghRefMatch = clean.match(/^(?:#|GH-|issue-)?([1-9]\d*)$/i);
    const numStr = ghUrlMatch ? ghUrlMatch[1] : (ghRefMatch ? ghRefMatch[1] : null);
    if (numStr) {
      const number = parseInt(numStr, 10);
      if (!Number.isInteger(number) || number <= 0) return null;
      return { id: `#${number}`, number };
    }
    const linUrlMatch = clean.match(/^https?:\/\/linear\.app\/[^/\s]+\/issue\/([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)(?:\/[^\s]*)?$/i);
    const linRefMatch = clean.match(/^([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)$/);
    const linMatch = linUrlMatch || linRefMatch;
    if (linMatch) {
      const prefix = linMatch[1].toUpperCase();
      const number = parseInt(linMatch[2], 10);
      if (!GITHUB_ALIAS_PREFIXES.has(prefix) && Number.isInteger(number) && number > 0) {
        return { id: `${prefix}-${number}`, number, provider: 'linear', prefix };
      }
    }
    return null;
  }

  function compareIssueTokens(a, b) {
    const provA = a.provider || 'github';
    const provB = b.provider || 'github';
    if (provA !== provB) return provA === 'github' ? -1 : 1;
    if (provA === 'linear' && a.prefix !== b.prefix) return a.prefix < b.prefix ? -1 : 1;
    return a.number - b.number;
  }

  /**
   * Normalizes picker values for `'issues'` into sorted canonical references (`#N` and `AXI-12`).
   *
   * @param {'issues'} kind
   * @param {string|Array<string|number>|null|undefined} values
   * @returns {string[]}
   */
  function normalizePickerValues(kind, values) {
    assertPickerKind(kind);
    if (values === undefined || values === null) return [];
    if (typeof values !== 'string' && !Array.isArray(values)) {
      throw new TypeError('CRITICAL: values must be a string, Array, null, or undefined.');
    }

    const rawParts = [];
    if (typeof values === 'string') {
      const trimmed = values.trim();
      if (!trimmed) return [];
      rawParts.push(...trimmed.replace(/\]\s*\[/g, ' ').split(/[\s,;]+/).filter(Boolean));
    } else {
      for (let i = 0; i < values.length; i += 1) {
        const entry = values[i];
        if (entry === null || entry === undefined) continue;
        if (typeof entry === 'number') {
          if (!Number.isInteger(entry) || entry <= 0) {
            throw new Error(`CRITICAL: Invalid GitHub issue reference '${entry}'. Expected positive '#N' values.`);
          }
          rawParts.push(`#${entry}`);
          continue;
        }
        if (typeof entry !== 'string') {
          throw new TypeError(`CRITICAL: values[${i}] must be a string or positive integer.`);
        }
        const trimmed = entry.trim();
        if (!trimmed) continue;
        rawParts.push(...trimmed.replace(/\]\s*\[/g, ' ').split(/[\s,;]+/).filter(Boolean));
      }
    }

    const parsedMap = new Map();
    for (const raw of rawParts) {
      const parsed = parseDirectIssueToken(raw);
      if (!parsed) {
        throw new Error(`CRITICAL: Invalid GitHub issue reference '${raw.replace(/^\[+|\]+$/g, '')}'. Expected '#N' or 'KEY-N' values.`);
      }
      parsedMap.set(parsed.id, parsed);
    }
    return [...parsedMap.values()].sort(compareIssueTokens).map((p) => p.id);
  }

  function extractInlineBundleTag(rawText) {
    if (typeof rawText !== 'string') {
      return { cleanText: '', bundle: null };
    }
    let bundle = null;
    const stripped = rawText.replace(
      /(`[^`]*`)|(\[\s*bundle:\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*\])/gi,
      (_full, codeSpan, _bundleToken, slug) => {
        if (codeSpan !== undefined) return codeSpan;
        bundle = slug.trim().toLowerCase();
        return '';
      }
    );
    const cleanText = stripped
      .split(/(`[^`]*`)/g)
      .map((part) => (part.startsWith('`') && part.endsWith('`') ? part : part.replace(/[ \t]{2,}/g, ' ')))
      .join('')
      .trim();
    return { cleanText, bundle };
  }

  const ISSUE_MODEL_TAG_SYNTAX_RE = /^[a-z0-9](?:[a-z0-9._/@-]*[a-z0-9])?$/;
  const ISSUE_WAVE_SYNTAX_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
  const ISSUE_BUNDLE_SYNTAX_RE = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
  const ISSUE_EXEC_MODES = new Set(['standard', 'plan', 'goal', 'boost']);

  function extractIssueLabelsMeta(labels) {
    if (!Array.isArray(labels)) {
      return { recommendedModel: null, wave: null, bundle: null, executionMode: null };
    }
    let recommendedModel = null;
    let wave = null;
    let bundle = null;
    let executionMode = null;
    for (const entry of labels) {
      const name = typeof entry === 'string'
        ? entry.trim()
        : (entry && typeof entry.name === 'string' ? entry.name.trim() : '');
      if (!name) continue;
      const modelMatch = name.match(/^model:\s*(.+)$/i);
      if (modelMatch) {
        const candidate = modelMatch[1].trim().toLowerCase();
        if (ISSUE_MODEL_TAG_SYNTAX_RE.test(candidate)) recommendedModel = candidate;
        continue;
      }
      const waveMatch = name.match(/^wave:\s*(.+)$/i);
      if (waveMatch) {
        const candidate = waveMatch[1].trim();
        if (ISSUE_WAVE_SYNTAX_RE.test(candidate)) wave = candidate;
        continue;
      }
      const bundleMatch = name.match(/^bundle:\s*(.+)$/i);
      if (bundleMatch) {
        const candidate = bundleMatch[1].trim().toLowerCase();
        if (ISSUE_BUNDLE_SYNTAX_RE.test(candidate)) bundle = candidate;
        continue;
      }
      const modeMatch = name.match(/^(?:mode|exec):\s*(.+)$/i);
      if (modeMatch) {
        const candidate = modeMatch[1].trim().toLowerCase().replace(/^\//, '');
        if (ISSUE_EXEC_MODES.has(candidate)) executionMode = candidate;
      }
    }
    return { recommendedModel, wave, bundle, executionMode };
  }

  /**
   * Builds a normalized searchable catalog of workspace GitHub issues (including nested `subIssues`).
   *
   * @param {Array<object>} issues
   * @returns {Array<{ id: string, number: number, label: string, title: string, state: 'OPEN'|'CLOSED', type: string, url: string, recommendedModel: string|null, wave: string|null, bundle: string|null, executionMode: string|null }>}
   */
  function buildIssuePickerCatalog(issues) {
    if (!Array.isArray(issues)) {
      throw new TypeError('CRITICAL: issues must be an Array.');
    }
    const seen = new Set();
    const out = [];
    const visit = (iss, depth) => {
      if (!iss || typeof iss !== 'object' || depth > 8) return;
      let parsed = null;
      if (typeof iss.key === 'string' && iss.key.trim()) {
        parsed = parseDirectIssueToken(iss.key);
      } else if (typeof iss.identifier === 'string' && iss.identifier.trim()) {
        parsed = parseDirectIssueToken(iss.identifier);
      } else if (iss.number !== undefined && iss.number !== null) {
        parsed = parseDirectIssueToken(String(iss.number));
      }
      if (!parsed || seen.has(parsed.id)) return;
      seen.add(parsed.id);
      const num = parsed.number;
      const issueId = parsed.id;
      const rawState = typeof iss.state === 'string' ? iss.state.trim().toUpperCase() : 'OPEN';
      const state = rawState === 'CLOSED' ? 'CLOSED' : 'OPEN';
      const rawTitle = typeof iss.title === 'string' && iss.title.trim() !== issueId ? iss.title.trim() : '';
      const parsedInline = extractInlineBundleTag(rawTitle);
      const parsedLabels = extractIssueLabelsMeta(iss.labels);
      const explicitModel = (typeof iss.recommendedModel === 'string' && ISSUE_MODEL_TAG_SYNTAX_RE.test(iss.recommendedModel.trim().toLowerCase()))
        ? iss.recommendedModel.trim().toLowerCase()
        : null;
      const explicitWave = (iss.wave !== undefined && iss.wave !== null && ISSUE_WAVE_SYNTAX_RE.test(String(iss.wave).trim()))
        ? String(iss.wave).trim()
        : null;
      const explicitBundle = (typeof iss.bundle === 'string' && ISSUE_BUNDLE_SYNTAX_RE.test(iss.bundle.trim().toLowerCase()))
        ? iss.bundle.trim().toLowerCase()
        : null;
      const explicitMode = (typeof iss.executionMode === 'string' && ISSUE_EXEC_MODES.has(iss.executionMode.trim().toLowerCase()))
        ? iss.executionMode.trim().toLowerCase()
        : null;
      const type = iss.type === 'bug' || iss.type === 'feature' ? iss.type : 'task';
      const url = typeof iss.url === 'string' ? iss.url.trim() : '';
      const branchName = typeof iss.branchName === 'string' && iss.branchName.trim() ? iss.branchName.trim() : null;
      out.push({
        id: issueId,
        key: issueId,
        number: num,
        label: issueId,
        title: parsedInline.cleanText || rawTitle,
        state,
        type,
        url,
        ...(branchName ? { branchName } : {}),
        recommendedModel: parsedLabels.recommendedModel || explicitModel || null,
        wave: parsedLabels.wave || explicitWave || null,
        bundle: parsedLabels.bundle || explicitBundle || parsedInline.bundle || null,
        executionMode: parsedLabels.executionMode || explicitMode || null
      });
      if (Array.isArray(iss.subIssues)) {
        for (const sub of iss.subIssues) visit(sub, depth + 1);
      }
    };
    for (const iss of issues) {
      visit(iss, 0);
    }
    return out;
  }

  /**
   * Filters workspace GitHub issues by `#number` and title, excluding already-selected issues,
   * and appends a direct `#123` creatable option when the query specifies an uncached issue number.
   *
   * @param {Array<object>} catalog
   * @param {string} query
   * @param {Array<string>} [selectedRefs=[]]
   * @returns {Array<object>}
   */
  function filterIssuePickerItems(catalog, query, selectedRefs = []) {
    if (!Array.isArray(catalog)) {
      throw new TypeError('CRITICAL: catalog must be an Array.');
    }
    if (typeof query !== 'string') {
      throw new TypeError('CRITICAL: query must be a string.');
    }
    if (!Array.isArray(selectedRefs)) {
      throw new TypeError('CRITICAL: selectedRefs must be an Array.');
    }

    const selectedIds = new Set();
    for (const ref of selectedRefs) {
      if (typeof ref === 'string') {
        const p = parseDirectIssueToken(ref);
        if (p) selectedIds.add(p.id);
      }
    }

    const q = query.trim().toLowerCase();
    const numProbe = q.replace(/^(?:#|gh-|issue-)/i, '');
    const matched = catalog.filter((item) => {
      if (!item) return false;
      const itemId = typeof item.id === 'string' && item.id.trim()
        ? item.id.trim()
        : (Number.isInteger(item.number) ? `#${item.number}` : '');
      if (!itemId || selectedIds.has(itemId)) return false;
      if (!q) return true;
      const numStr = Number.isInteger(item.number) ? String(item.number) : '';
      const labelLower = String(item.label || itemId).toLowerCase();
      const titleLower = String(item.title || '').toLowerCase();
      const typeLower = String(item.type || '').toLowerCase();
      return labelLower.includes(q)
        || (numProbe && /^\d+$/.test(numProbe) && numStr.startsWith(numProbe))
        || titleLower.includes(q)
        || typeLower.includes(q);
    });

    const sorted = [...matched].sort((a, b) => {
      const aId = String(a.id || `#${a.number}`).toLowerCase();
      const bId = String(b.id || `#${b.number}`).toLowerCase();
      if (q) {
        const aExactId = aId === q || (numProbe && /^\d+$/.test(numProbe) && String(a.number) === numProbe);
        const bExactId = bId === q || (numProbe && /^\d+$/.test(numProbe) && String(b.number) === numProbe);
        if (aExactId !== bExactId) return aExactId ? -1 : 1;
      }
      const aClosed = a.state === 'CLOSED';
      const bClosed = b.state === 'CLOSED';
      if (aClosed !== bClosed) return aClosed ? 1 : -1;
      return (Number(b.number) || 0) - (Number(a.number) || 0);
    });

    const direct = parseDirectIssueToken(query);
    if (direct && !selectedIds.has(direct.id) && !sorted.some((i) => (i.id || `#${i.number}`) === direct.id)) {
      const inFullCatalog = catalog.find((i) => i && (i.id || `#${i.number}`) === direct.id);
      if (inFullCatalog) {
        sorted.unshift(inFullCatalog);
      } else {
        sorted.unshift({
          id: direct.id,
          key: direct.id,
          number: direct.number,
          label: direct.id,
          title: direct.provider === 'linear' ? `Link Linear issue ${direct.id}` : `Link GitHub issue ${direct.id}`,
          state: 'UNKNOWN',
          type: 'task',
          url: '',
          isDirectEntry: true
        });
      }
    }

    return sorted;
  }

  /**
   * Renders removable chip pills (`[⊙ #12 ×]`) for the currently selected items.
   *
   * @param {'issues'} kind
   * @param {string[]} selectedValues
   * @param {Array<object>} [catalog=[]]
   * @returns {string}
   */
  function renderSelectedChipsHtml(kind, selectedValues, catalog = []) {
    assertPickerKind(kind);
    if (!Array.isArray(selectedValues)) {
      throw new TypeError('CRITICAL: selectedValues must be an Array.');
    }
    if (!Array.isArray(catalog)) {
      throw new TypeError('CRITICAL: catalog must be an Array.');
    }

    const issueIcon = getIssueIcon();
    const byId = new Map(catalog.map((c) => [String(c.id || '').toLowerCase(), c]));

    return selectedValues.map((rawVal) => {
      const val = String(rawVal || '').trim();
      if (!val) return '';
      const meta = byId.get(val.toLowerCase()) || null;
      const isClosed = Boolean(meta && meta.state === 'CLOSED');
      const tooltip = meta && meta.title && !meta.isDirectEntry
        ? `${val}${isClosed ? ' [CLOSED]' : ''}: ${meta.title}`
        : `Issue ${val}`;
      return `<span class="modal-picker-chip chip-kind-issues${isClosed ? ' is-closed' : ''}" data-picker-chip="${escapeHtml(val)}" title="${escapeHtml(tooltip)}"><span class="chip-icon" aria-hidden="true">${issueIcon}</span><span class="modal-chip-label">${escapeHtml(val)}</span><button type="button" class="modal-chip-remove" data-chip-remove="${escapeHtml(val)}" aria-label="Remove ${escapeHtml(val)}" title="Remove ${escapeHtml(val)}">×</button></span>`;
    }).join('');
  }

  /**
   * Renders the searchable autocomplete dropdown option list HTML.
   *
   * @param {'issues'} kind
   * @param {Array<object>} items
   * @param {number} [activeIndex=0]
   * @param {string} [emptyHint='No matching items']
   * @returns {string}
   */
  function renderDropdownOptionsHtml(kind, items, activeIndex = 0, emptyHint = 'No matching items') {
    assertPickerKind(kind);
    if (!Array.isArray(items)) {
      throw new TypeError('CRITICAL: items must be an Array.');
    }
    if (items.length === 0) {
      return `<div class="chip-picker-empty">${escapeHtml(emptyHint)}</div>`;
    }

    const issueIcon = getIssueIcon();
    const clampedIdx = Math.max(0, Math.min(items.length - 1, Number(activeIndex) || 0));

    return items.slice(0, 40).map((item, idx) => {
      const isFocused = idx === clampedIdx;
      const isClosed = item.state === 'CLOSED';
      const badgeHtml = item.isDirectEntry
        ? '<span class="picker-opt-badge is-direct">+ Add</span>'
        : (isClosed
            ? '<span class="picker-opt-badge is-closed">Closed</span>'
            : (item.type === 'bug' ? '<span class="picker-opt-badge is-bug">bug</span>' : ''));
      const titleText = item.title || `Issue ${item.label}`;
      return `<button type="button" role="option" aria-selected="${isFocused ? 'true' : 'false'}" class="chip-picker-option kind-issues${isFocused ? ' is-active' : ''}${isClosed ? ' is-closed' : ''}${item.isDirectEntry ? ' is-direct' : ''}" data-picker-option="${escapeHtml(item.id)}"><span class="picker-opt-icon chip-icon" aria-hidden="true">${issueIcon}</span><code class="picker-opt-code">${escapeHtml(item.label)}</code><span class="picker-opt-title" title="${escapeHtml(titleText)}">${escapeHtml(titleText)}</span>${badgeHtml}</button>`;
    }).join('');
  }

  /**
   * Builds the HTML markup for a multi-select chip + searchable picker field.
   *
   * @param {{
   *   kind: 'issues',
   *   pickerId: string,
   *   valueInputId: string,
   *   searchInputId?: string,
   *   selectedValues?: string[],
   *   catalog?: Array<object>,
   *   placeholder?: string
   * }} config
   * @returns {string}
   */
  function renderChipPickerHtml(config) {
    assertPlainObject(config, 'config');
    assertPickerKind(config.kind);
    if (typeof config.pickerId !== 'string' || !config.pickerId.trim()) {
      throw new TypeError('CRITICAL: config.pickerId must be a non-empty string.');
    }
    if (typeof config.valueInputId !== 'string' || !config.valueInputId.trim()) {
      throw new TypeError('CRITICAL: config.valueInputId must be a non-empty string.');
    }

    const pickerId = config.pickerId.trim();
    const valueInputId = config.valueInputId.trim();
    const searchInputId = (typeof config.searchInputId === 'string' && config.searchInputId.trim())
      ? config.searchInputId.trim()
      : `${valueInputId}-search`;
    const selected = normalizePickerValues(config.kind, config.selectedValues || []);
    const catalog = Array.isArray(config.catalog) ? config.catalog : [];
    const defaultPlaceholder = 'Search #issue, title, or type #123…';
    const placeholder = typeof config.placeholder === 'string' ? config.placeholder : defaultPlaceholder;
    const joinedVal = selected.join(', ');
    const chipsHtml = renderSelectedChipsHtml(config.kind, selected, catalog);

    return `
      <div class="solony-chip-picker chip-picker-kind-${config.kind}" id="picker-${escapeHtml(pickerId)}" data-chip-picker="${escapeHtml(pickerId)}" data-picker-kind="${config.kind}">
        <input type="hidden" id="${escapeHtml(valueInputId)}" value="${escapeHtml(joinedVal)}" />
        <div class="chip-picker-control" data-picker-control="${escapeHtml(pickerId)}">
          <div class="chip-picker-chips" id="chips-${escapeHtml(pickerId)}" data-picker-chips="${escapeHtml(pickerId)}">${chipsHtml}</div>
          <input type="text" class="chip-picker-search" id="${escapeHtml(searchInputId)}" data-picker-search="${escapeHtml(pickerId)}" value="" placeholder="${escapeHtml(placeholder)}" autocomplete="off" />
        </div>
        <div class="chip-picker-dropdown hidden" id="dropdown-${escapeHtml(pickerId)}" data-picker-dropdown="${escapeHtml(pickerId)}" role="listbox"></div>
      </div>
    `.trim();
  }

  /**
   * Mounts interactive multi-select chip + searchable dropdown behavior onto a rendered picker.
   * Degrades cleanly in minimal headless unit-test `doc` mocks that only stub `#${valueInputId}`.
   *
   * @param {object} doc
   * @param {{
   *   kind: 'issues',
   *   pickerId: string,
   *   valueInputId: string,
   *   searchInputId?: string,
   *   initialValues?: string[],
   *   catalog?: Array<object>,
   *   onChange?: (selected: string[], meta: { action: string, value?: string }) => void
   * }} config
   */
  function mountChipPicker(doc, config) {
    if (!doc || typeof doc.getElementById !== 'function') {
      throw new TypeError('CRITICAL: A valid document object with getElementById is required.');
    }
    assertPlainObject(config, 'config');
    assertPickerKind(config.kind);
    if (typeof config.pickerId !== 'string' || !config.pickerId.trim()) {
      throw new TypeError('CRITICAL: config.pickerId must be a non-empty string.');
    }
    if (typeof config.valueInputId !== 'string' || !config.valueInputId.trim()) {
      throw new TypeError('CRITICAL: config.valueInputId must be a non-empty string.');
    }
    if (config.onChange !== undefined && typeof config.onChange !== 'function') {
      throw new TypeError('CRITICAL: config.onChange must be a function when provided.');
    }

    const kind = config.kind;
    const pickerId = config.pickerId.trim();
    const valueInputId = config.valueInputId.trim();
    const searchInputId = (typeof config.searchInputId === 'string' && config.searchInputId.trim())
      ? config.searchInputId.trim()
      : `${valueInputId}-search`;

    let catalog = Array.isArray(config.catalog) ? [...config.catalog] : [];
    let selected = normalizePickerValues(kind, config.initialValues || []);
    let interactivelyMutated = false;
    let query = '';
    let activeIndex = 0;
    let isOpen = false;

    const getEls = () => ({
      rootEl: doc.getElementById(`picker-${pickerId}`),
      hiddenEl: doc.getElementById(valueInputId),
      chipsEl: doc.getElementById(`chips-${pickerId}`),
      searchEl: doc.getElementById(searchInputId),
      dropdownEl: doc.getElementById(`dropdown-${pickerId}`)
    });

    const getFiltered = () => filterIssuePickerItems(catalog, query, selected);

    const bindRemoveButtons = (chipsEl) => {
      if (!chipsEl || typeof chipsEl.querySelectorAll !== 'function') return;
      const btns = chipsEl.querySelectorAll('[data-chip-remove]');
      if (!btns || typeof btns.forEach !== 'function') return;
      btns.forEach((btn) => {
        btn.onclick = (e) => {
          if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
          const val = typeof btn.getAttribute === 'function' ? btn.getAttribute('data-chip-remove') : '';
          if (val) removeValue(val);
        };
      });
    };

    const bindOptionButtons = (dropdownEl) => {
      if (!dropdownEl || typeof dropdownEl.querySelectorAll !== 'function') return;
      const opts = dropdownEl.querySelectorAll('[data-picker-option]');
      if (!opts || typeof opts.forEach !== 'function') return;
      opts.forEach((optBtn) => {
        optBtn.onmousedown = (e) => {
          if (e && typeof e.preventDefault === 'function') e.preventDefault();
        };
        optBtn.onclick = (e) => {
          if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
          const val = typeof optBtn.getAttribute === 'function' ? optBtn.getAttribute('data-picker-option') : '';
          if (val) {
            addValue(val);
            const { searchEl } = getEls();
            if (searchEl) {
              searchEl.value = '';
              if (typeof searchEl.focus === 'function') searchEl.focus();
            }
            query = '';
            renderDropdown();
          }
        };
      });
    };

    const renderChips = () => {
      const { chipsEl, hiddenEl } = getEls();
      if (interactivelyMutated && hiddenEl) {
        hiddenEl.value = selected.join(', ');
      }
      if (chipsEl) {
        chipsEl.innerHTML = renderSelectedChipsHtml(kind, selected, catalog);
        bindRemoveButtons(chipsEl);
      }
    };

    const renderDropdown = () => {
      const { dropdownEl, rootEl } = getEls();
      if (!dropdownEl) return [];
      const items = getFiltered();
      if (activeIndex >= items.length) activeIndex = Math.max(0, items.length - 1);
      const emptyHint = query.trim()
        ? 'No matching issues — type #123 to link directly'
        : 'No cached open issues — type #123 to link directly';
      dropdownEl.innerHTML = renderDropdownOptionsHtml(kind, items, activeIndex, emptyHint);
      if (dropdownEl.classList) {
        if (isOpen && typeof dropdownEl.classList.remove === 'function') dropdownEl.classList.remove('hidden');
        if (!isOpen && typeof dropdownEl.classList.add === 'function') dropdownEl.classList.add('hidden');
      }
      if (rootEl && rootEl.classList) {
        if (isOpen && typeof rootEl.classList.add === 'function') rootEl.classList.add('is-open');
        if (!isOpen && typeof rootEl.classList.remove === 'function') rootEl.classList.remove('is-open');
      }
      if (isOpen) bindOptionButtons(dropdownEl);
      return items;
    };

    const openDropdown = () => {
      isOpen = true;
      renderDropdown();
    };

    const closeDropdown = () => {
      isOpen = false;
      renderDropdown();
    };

    const notifyChange = (meta) => {
      if (typeof config.onChange === 'function') {
        config.onChange([...selected], meta);
      }
    };

    function getSelected() {
      const { hiddenEl } = getEls();
      if (!interactivelyMutated && hiddenEl && typeof hiddenEl.value === 'string') {
        return normalizePickerValues(kind, hiddenEl.value);
      }
      return [...selected];
    }

    function setSelected(nextValues, meta = {}) {
      selected = normalizePickerValues(kind, nextValues);
      interactivelyMutated = true;
      renderChips();
      if (isOpen) renderDropdown();
      if (!meta || meta.silent !== true) {
        notifyChange({ action: (meta && meta.action) || 'set', ...(meta && meta.value ? { value: meta.value } : {}) });
      }
      return [...selected];
    }

    function addValue(val) {
      const normalized = normalizePickerValues(kind, [...selected, val]);
      const changed = normalized.length !== selected.length || normalized.some((v, idx) => v !== selected[idx]);
      selected = normalized;
      interactivelyMutated = true;
      renderChips();
      if (isOpen) renderDropdown();
      if (changed) notifyChange({ action: 'add', value: val });
      return [...selected];
    }

    function removeValue(val) {
      const targetLower = String(val || '').trim().toLowerCase();
      const filtered = selected.filter((entry) => entry.toLowerCase() !== targetLower);
      const changed = filtered.length !== selected.length;
      selected = filtered;
      interactivelyMutated = true;
      renderChips();
      if (isOpen) renderDropdown();
      if (changed) notifyChange({ action: 'remove', value: val });
      return [...selected];
    }

    function updateCatalog(nextCatalog) {
      if (!Array.isArray(nextCatalog)) {
        throw new TypeError('CRITICAL: nextCatalog must be an Array.');
      }
      catalog = [...nextCatalog];
      const { chipsEl } = getEls();
      if (chipsEl) {
        chipsEl.innerHTML = renderSelectedChipsHtml(kind, selected, catalog);
        bindRemoveButtons(chipsEl);
      }
      if (isOpen) renderDropdown();
    }

    function setQuery(nextQuery) {
      if (typeof nextQuery !== 'string') {
        throw new TypeError('CRITICAL: nextQuery must be a string.');
      }
      query = nextQuery;
      activeIndex = 0;
      const { searchEl } = getEls();
      if (searchEl && searchEl.value !== nextQuery) {
        searchEl.value = nextQuery;
      }
      return renderDropdown();
    }

    function commitPendingInput() {
      const { searchEl } = getEls();
      const rawPending = searchEl && typeof searchEl.value === 'string' ? searchEl.value.trim() : query.trim();
      if (!rawPending) return getSelected();

      const merged = normalizePickerValues('issues', [...getSelected(), rawPending]);
      selected = merged;
      interactivelyMutated = true;
      if (searchEl) searchEl.value = '';
      query = '';
      renderChips();
      return [...selected];
    }

    const { rootEl, chipsEl, searchEl } = getEls();
    if (chipsEl) {
      bindRemoveButtons(chipsEl);
    }
    if (rootEl && searchEl) {
      const controlEl = typeof rootEl.querySelector === 'function' ? rootEl.querySelector('[data-picker-control]') : null;
      if (controlEl) {
        controlEl.onclick = () => {
          if (typeof searchEl.focus === 'function') searchEl.focus();
          openDropdown();
        };
      }
      searchEl.onfocus = () => {
        openDropdown();
      };
      searchEl.oninput = () => {
        query = String(searchEl.value || '');
        activeIndex = 0;
        isOpen = true;
        renderDropdown();
      };
      searchEl.onblur = () => {
        setTimeout(() => {
          closeDropdown();
        }, 140);
      };
      searchEl.onkeydown = (e) => {
        if (!e) return;
        const items = getFiltered();
        if (e.key === 'ArrowDown') {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (!isOpen) isOpen = true;
          activeIndex = items.length > 0 ? (activeIndex + 1) % items.length : 0;
          renderDropdown();
        } else if (e.key === 'ArrowUp') {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (!isOpen) isOpen = true;
          activeIndex = items.length > 0 ? (activeIndex - 1 + items.length) % items.length : 0;
          renderDropdown();
        } else if (e.key === 'Enter' || e.key === ',') {
          const rawVal = String(searchEl.value || '').trim().replace(/,+$/, '').trim();
          if (!rawVal && e.key === ',') {
            if (typeof e.preventDefault === 'function') e.preventDefault();
            return;
          }
          if (rawVal || (isOpen && items.length > 0)) {
            if (typeof e.preventDefault === 'function') e.preventDefault();
            if (typeof e.stopPropagation === 'function') e.stopPropagation();
            if (items.length > 0 && items[activeIndex]) {
              addValue(items[activeIndex].id);
              searchEl.value = '';
              query = '';
              renderDropdown();
            } else if (rawVal) {
              try {
                addValue(rawVal);
                searchEl.value = '';
                query = '';
                renderDropdown();
              } catch {
                // Keep text in input so user can correct or see error on submit
              }
            }
          }
        } else if (e.key === 'Backspace' && !searchEl.value && selected.length > 0) {
          removeValue(selected[selected.length - 1]);
        } else if (e.key === 'Escape' && isOpen) {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (typeof e.stopPropagation === 'function') e.stopPropagation();
          closeDropdown();
        }
      };
    }

    return {
      getSelected,
      setSelected,
      addValue,
      removeValue,
      updateCatalog,
      setQuery,
      commitPendingInput,
      openDropdown,
      closeDropdown
    };
  }

  root.SolonyChipPicker = {
    PICKER_KINDS,
    AI_MODEL_SVG,
    getIssueIcon,
    getGitBranchSvg,
    getGitWorktreeSvg,
    parseDirectIssueToken,
    normalizePickerValues,
    buildIssuePickerCatalog,
    filterIssuePickerItems,
    renderSelectedChipsHtml,
    renderDropdownOptionsHtml,
    renderChipPickerHtml,
    mountChipPicker
  };
})();
