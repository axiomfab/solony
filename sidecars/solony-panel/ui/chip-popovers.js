/**
 * Solony Worker-Card Footer Chip Popovers.
 *
 * Renders the consolidated GitHub Issue chip in the worker card footer,
 * with a hover/click popover that reuses the Git chip popover contract:
 *   - `.git-chip-wrap` / `.git-status-chip` / `.git-chip-dropdown` CSS (z-index, hover bridge, edge flipping),
 *   - `data-git-chip-wrap` / `data-git-chip-toggle` / `data-git-dropdown` attributes, so `app.js` hover timers,
 *     click-to-pin, outside-click dismissal, and `adjustGitDropdownPlacement` work unchanged.
 * Non-Git chips are keyed `<kind>:<conversationId>` (e.g. `issues:abc123`) so they never collide with the
 * Git chip's plain `<conversationId>` key in `openGitDropdownId` / `pendingGitIds` / `gitActionErrors`.
 *
 * Pure HTML string builders, Node-testable via the `globalThis` IIFE pattern.
 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  const CHIP_POPOVER_KINDS = Object.freeze(['issues']);
  const ISSUE_CHIP_MAX_LABELS = 2;
  const ISSUE_ICON = '⊙';
  const LOADER_HTML = '<span class="working-dots" title="Updating..."><span></span><span></span><span></span><span></span></span>';

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str)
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

  function assertNonEmptyString(value, name) {
    if (typeof value !== 'string' || !value.trim()) {
      throw new TypeError(`CRITICAL: ${name} must be a non-empty string.`);
    }
  }

  /**
   * Builds the popover registry key for a non-Git footer chip.
   * @param {'issues'} kind
   * @param {string} conversationId
   * @returns {string} `<kind>:<conversationId>`
   */
  function buildChipPopoverKey(kind, conversationId) {
    if (!CHIP_POPOVER_KINDS.includes(kind)) {
      throw new TypeError(`CRITICAL: kind must be one of: ${CHIP_POPOVER_KINDS.join(', ')}.`);
    }
    assertNonEmptyString(conversationId, 'conversationId');
    return `${kind}:${conversationId.trim()}`;
  }

  /**
   * Parses a popover registry key. Plain Git chip keys (bare conversation ids) return `null`.
   * @param {string} key
   * @returns {{ kind: 'issues', conversationId: string } | null}
   */
  function parseChipPopoverKey(key) {
    if (typeof key !== 'string') {
      throw new TypeError('CRITICAL: key must be a string.');
    }
    const sepIdx = key.indexOf(':');
    if (sepIdx <= 0) return null;
    const kind = key.slice(0, sepIdx);
    const conversationId = key.slice(sepIdx + 1).trim();
    if (!CHIP_POPOVER_KINDS.includes(kind) || !conversationId) return null;
    return { kind, conversationId };
  }

  /**
   * Formats the compact consolidated issue chip label: `#12`, `#12, #13`, or `#12, #13 (+N)`.
   * @param {string[]} labels Display labels (e.g. `#12`), already de-duplicated and ordered.
   * @returns {string}
   */
  function formatIssueChipLabel(labels) {
    if (!Array.isArray(labels) || labels.length === 0) {
      throw new TypeError('CRITICAL: labels must be a non-empty Array of strings.');
    }
    if (labels.some((l) => typeof l !== 'string' || !l.trim())) {
      throw new TypeError('CRITICAL: every issue label must be a non-empty string.');
    }
    const shown = labels.slice(0, ISSUE_CHIP_MAX_LABELS).map((l) => l.trim()).join(', ');
    const hidden = labels.length - ISSUE_CHIP_MAX_LABELS;
    return hidden > 0 ? `${shown} (+${hidden})` : shown;
  }

  /**
   * Resolves session issue references (`#12`, GitHub issue URLs, opaque labels) into display entries
   * enriched with title/state/url from the workspace issue list.
   * @param {string[]} issueRefs
   * @param {{ issues?: Array<object>, repoWebUrl?: string|null }} [options={}]
   * @returns {Array<{ number: number|null, label: string, title: string, state: 'OPEN'|'CLOSED'|'UNKNOWN', url: string, type: string }>}
   */
  function resolveIssueEntries(issueRefs, options = {}) {
    if (!Array.isArray(issueRefs)) {
      throw new TypeError('CRITICAL: issueRefs must be an Array.');
    }
    assertPlainObject(options, 'options');
    if (options.issues !== undefined && options.issues !== null && !Array.isArray(options.issues)) {
      throw new TypeError('CRITICAL: options.issues must be an Array when provided.');
    }
    const knownIssues = Array.isArray(options.issues) ? options.issues : [];
    const repoWebUrl = typeof options.repoWebUrl === 'string' && /^https?:\/\//i.test(options.repoWebUrl.trim())
      ? options.repoWebUrl.trim().replace(/\/+$/, '')
      : '';

    return issueRefs.map((ref) => {
      if (typeof ref !== 'string' || !ref.trim()) {
        throw new TypeError('CRITICAL: every issue reference must be a non-empty string.');
      }
      const raw = ref.trim();
      const urlMatch = raw.match(/^https?:\/\/github\.com\/[^/]+\/[^/]+\/issues\/([1-9]\d*)\b/i);
      const numMatch = urlMatch || raw.match(/^(?:#|GH-|issue-)?([1-9]\d*)$/i);
      if (!numMatch) {
        const isLink = /^https?:\/\//i.test(raw);
        return { number: null, label: raw, title: '', state: 'UNKNOWN', url: isLink ? raw : '', type: 'task' };
      }
      const number = parseInt(numMatch[1], 10);
      const known = knownIssues.find((i) => i && Number(i.number) === number) || null;
      let url = '';
      if (urlMatch) url = raw;
      else if (known && typeof known.url === 'string' && /^https?:\/\//i.test(known.url)) url = known.url;
      else if (repoWebUrl) url = `${repoWebUrl}/issues/${number}`;
      const rawState = known && typeof known.state === 'string' ? known.state.toUpperCase() : '';
      const state = rawState === 'CLOSED' ? 'CLOSED' : (rawState === 'OPEN' ? 'OPEN' : 'UNKNOWN');
      const title = known && typeof known.title === 'string' && known.title !== `#${number}` ? known.title : '';
      const type = known && (known.type === 'bug' || known.type === 'feature') ? known.type : 'task';
      return { number, label: `#${number}`, title, state, url, type };
    });
  }

  function renderErrorBanner(errorMessage) {
    return errorMessage ? `<div class="git-dropdown-error" role="alert">${escapeHtml(errorMessage)}</div>` : '';
  }

  function validateChipRenderOptions(options) {
    assertPlainObject(options, 'options');
    for (const flag of ['isOpen', 'isLoading', 'opensDown']) {
      if (options[flag] !== undefined && typeof options[flag] !== 'boolean') {
        throw new TypeError(`CRITICAL: options.${flag} must be a boolean when provided.`);
      }
    }
    if (options.errorMessage !== undefined && options.errorMessage !== null && typeof options.errorMessage !== 'string') {
      throw new TypeError('CRITICAL: options.errorMessage must be a string when provided.');
    }
  }

  function renderChipShell({ key, kind, toneCls, tooltip, labelHtml, bodyHtml, ariaLabel, buttonAttrs = '', options }) {
    const isLoading = Boolean(options.isLoading);
    const isOpen = Boolean(options.isOpen) && !isLoading;
    const errorMessage = typeof options.errorMessage === 'string' ? options.errorMessage.trim() : '';
    const hasError = Boolean(errorMessage);
    const opensDownCls = options.opensDown ? ' opens-down' : '';
    const indicatorHtml = isLoading
      ? LOADER_HTML
      : (hasError ? '<span class="git-chip-error-dot" aria-label="Action failed"></span>' : '');
    const effectiveTooltip = hasError ? `Error: ${errorMessage}` : tooltip;
    const chipTitleOrAriaAttr = isLoading
      ? ` title="${escapeHtml(effectiveTooltip)}"`
      : ` aria-label="${escapeHtml(effectiveTooltip)}"`;
    return `
      <div class="git-chip-wrap chip-popover-wrap chip-kind-${kind}${isOpen ? ' is-open' : ''}${opensDownCls}${isLoading ? ' is-loading' : ''}${hasError ? ' has-error' : ''}" data-git-chip-wrap="${escapeHtml(key)}" data-chip-kind="${kind}">
        <button type="button" class="git-status-chip chip-kind-${kind}${toneCls}${hasError ? ' tone-error has-error' : ''}${isLoading ? ' is-loading' : ''}" data-git-chip-toggle="${escapeHtml(key)}" ${isLoading ? 'disabled' : ''}${buttonAttrs}${chipTitleOrAriaAttr} aria-haspopup="dialog" aria-expanded="${isOpen ? 'true' : 'false'}">
          <span class="git-chip-branch">${labelHtml}</span>
          ${indicatorHtml}
        </button>
        <div class="git-chip-dropdown chip-popover-dropdown${isOpen ? '' : ' hidden'}${opensDownCls}" data-git-dropdown="${escapeHtml(key)}" role="dialog" aria-label="${escapeHtml(ariaLabel)}">
          ${renderErrorBanner(errorMessage)}
          ${bodyHtml}
        </div>
      </div>
    `;
  }

  /**
   * Parses a `data-focus-issues` attribute string (e.g. `"126,127"`) or array of issue refs/numbers
   * into a de-duplicated list of positive integer GitHub issue numbers.
   * @param {string|Array<string|number>} raw
   * @returns {number[]}
   */
  function parseFocusIssueNumbers(raw) {
    let tokens;
    if (typeof raw === 'string') {
      tokens = raw.split(/[\s,;]+/).filter(Boolean);
    } else if (Array.isArray(raw)) {
      tokens = raw;
    } else {
      throw new TypeError('CRITICAL: raw focus issue numbers must be a string or an Array.');
    }
    const seen = new Set();
    const out = [];
    for (const token of tokens) {
      let num = null;
      if (typeof token === 'number') {
        if (Number.isInteger(token) && token > 0) num = token;
      } else if (typeof token === 'string') {
        const clean = token.trim().replace(/^#/, '');
        if (/^[1-9]\d*$/.test(clean)) num = parseInt(clean, 10);
      }
      if (num !== null && !seen.has(num)) {
        seen.add(num);
        out.push(num);
      }
    }
    return out;
  }

  /**
   * Computes which Issues tab sections and parent issue sublists must be expanded
   * so every target issue number is visible before scrolling and highlighting.
   * @param {number[]} targetNumbers
   * @param {Array<object>} issues
   * @param {{ openExpanded?: boolean, completedExpanded?: boolean }} [currentSectionState={}]
   * @returns {{ openExpanded: boolean, completedExpanded: boolean, parentIssueNumbersToExpand: number[], sectionStateChanged: boolean }}
   */
  function resolveIssueFocusPlan(targetNumbers, issues, currentSectionState = {}) {
    if (!Array.isArray(targetNumbers)) {
      throw new TypeError('CRITICAL: targetNumbers must be an Array.');
    }
    if (!Array.isArray(issues)) {
      throw new TypeError('CRITICAL: issues must be an Array.');
    }
    assertPlainObject(currentSectionState, 'currentSectionState');
    for (const n of targetNumbers) {
      if (!Number.isInteger(n) || n <= 0) {
        throw new TypeError('CRITICAL: every target issue number must be a positive integer.');
      }
    }

    const prevOpen = typeof currentSectionState.openExpanded === 'boolean' ? currentSectionState.openExpanded : true;
    const prevCompleted = typeof currentSectionState.completedExpanded === 'boolean' ? currentSectionState.completedExpanded : false;
    const targetSet = new Set(targetNumbers);
    if (targetSet.size === 0) {
      return {
        openExpanded: prevOpen,
        completedExpanded: prevCompleted,
        parentIssueNumbersToExpand: [],
        sectionStateChanged: false
      };
    }

    const byNumber = new Map();
    for (const iss of issues) {
      if (!iss || typeof iss !== 'object' || Array.isArray(iss)) continue;
      const num = Number(iss.number);
      if (Number.isInteger(num) && num > 0 && !byNumber.has(num)) {
        byNumber.set(num, iss);
      }
    }

    let needOpen = false;
    let needCompleted = false;
    const parentsToExpand = new Set();

    const markSectionForIssue = (iss) => {
      const isClosed = String(iss && iss.state ? iss.state : 'OPEN').toUpperCase() === 'CLOSED';
      if (isClosed) needCompleted = true;
      else needOpen = true;
    };

    for (const iss of issues) {
      if (!iss || typeof iss !== 'object' || Array.isArray(iss)) continue;
      const num = Number(iss.number);
      const isTopLevelMatch = Number.isInteger(num) && num > 0 && targetSet.has(num);
      const parentNum = Number(iss.parentIssueNumber);
      const hasParentInList = Number.isInteger(parentNum) && parentNum > 0 && byNumber.has(parentNum);

      if (isTopLevelMatch) {
        if (hasParentInList) {
          parentsToExpand.add(parentNum);
          markSectionForIssue(byNumber.get(parentNum));
        } else {
          markSectionForIssue(iss);
        }
      }

      if (Array.isArray(iss.subIssues) && iss.subIssues.length > 0 && Number.isInteger(num) && num > 0) {
        for (const sub of iss.subIssues) {
          const subNum = sub && typeof sub === 'object' ? Number(sub.number) : NaN;
          if (Number.isInteger(subNum) && subNum > 0 && targetSet.has(subNum)) {
            parentsToExpand.add(num);
            markSectionForIssue(iss);
          }
        }
      }
    }

    const openExpanded = needOpen ? true : prevOpen;
    const completedExpanded = needCompleted ? true : prevCompleted;
    return {
      openExpanded,
      completedExpanded,
      parentIssueNumbersToExpand: Array.from(parentsToExpand),
      sectionStateChanged: openExpanded !== prevOpen || completedExpanded !== prevCompleted
    };
  }

  /**
   * Renders the single consolidated GitHub Issue chip (with read-only hover popover and click-to-jump to Issues tab) for a worker card.
   * @param {string} conversationId
   * @param {string[]} issueRefs Normalized session issue refs (see `SolonyCards.resolveSessionIssues`).
   * @param {{ issues?: Array<object>, repoWebUrl?: string|null, isOpen?: boolean, isLoading?: boolean, opensDown?: boolean, errorMessage?: string }} [options={}]
   * @returns {string} HTML ('' when no issues are linked)
   */
  function renderIssueChip(conversationId, issueRefs, options = {}) {
    assertNonEmptyString(conversationId, 'conversationId');
    if (!Array.isArray(issueRefs)) {
      throw new TypeError('CRITICAL: issueRefs must be an Array.');
    }
    validateChipRenderOptions(options);
    if (issueRefs.length === 0) return '';

    const key = buildChipPopoverKey('issues', conversationId);
    const entries = resolveIssueEntries(issueRefs, { issues: options.issues, repoWebUrl: options.repoWebUrl });
    const actionable = entries.filter((e) => e.number !== null);
    const actionableNumbers = Array.from(new Set(actionable.map((e) => e.number)));
    const allClosed = actionable.length > 0 && actionable.every((e) => e.state === 'CLOSED');
    const openCount = actionable.filter((e) => e.state !== 'CLOSED').length;
    const label = formatIssueChipLabel(entries.map((e) => e.label));
    const tooltip = entries.length === 1
      ? `Issue ${entries[0].label}${entries[0].state === 'CLOSED' ? ' [CLOSED]' : ''}${entries[0].title ? `: ${entries[0].title}` : ''}${actionableNumbers.length > 0 ? ' — click to view in Issues tab' : ''}`
      : `${entries.length} linked issues (${openCount} open)${actionableNumbers.length > 0 ? ' — click to view in Issues tab' : ''}`;
    const focusAttr = actionableNumbers.length > 0 ? ` data-focus-issues="${actionableNumbers.join(',')}"` : '';

    const rowsHtml = entries.map((e) => {
      const isClosed = e.state === 'CLOSED';
      const stateCls = isClosed ? 'is-closed' : (e.state === 'OPEN' ? 'is-open' : 'is-unknown');
      const missingMeta = e.number !== null && (e.state === 'UNKNOWN' || !e.title);
      const linkHtml = e.url
        ? `<a class="chip-issue-link" href="${escapeHtml(e.url)}" target="_blank" rel="noopener noreferrer" title="Open ${escapeHtml(e.label)} on GitHub" onclick="event.stopPropagation()">${escapeHtml(e.label)}</a>`
        : `<span class="chip-issue-link">${escapeHtml(e.label)}</span>`;
      const titleHtml = e.title
        ? `<span class="chip-issue-title" title="${escapeHtml(e.title)}">${escapeHtml(e.title)}</span>`
        : (missingMeta
            ? '<span class="chip-issue-title is-loading-title">Loading title…</span>'
            : '<span class="chip-issue-title is-empty"></span>');
      const jumpCls = e.number !== null ? ' is-jumpable' : '';
      const jumpAttrs = e.number !== null
        ? ` data-focus-issues="${e.number}" title="Click to view ${escapeHtml(e.label)} in Issues tab"`
        : '';
      return `<li class="chip-issue-row${jumpCls} ${stateCls}" data-issue-row="${e.number !== null ? e.number : escapeHtml(e.label)}"${jumpAttrs}${missingMeta ? ' data-issue-missing-meta="true"' : ''}>${linkHtml}${titleHtml}</li>`;
    }).join('');

    const bodyHtml = `
          <div class="chip-popover-header">Linked Issues <span class="chip-popover-count">${entries.length}</span></div>
          <ul class="chip-issue-list">${rowsHtml}</ul>
    `;
    return renderChipShell({
      key,
      kind: 'issues',
      toneCls: allClosed ? ' is-closed' : '',
      tooltip,
      labelHtml: `<span class="chip-icon" aria-hidden="true">${ISSUE_ICON}</span><span class="chip-label">${escapeHtml(label)}</span>`,
      bodyHtml,
      ariaLabel: 'Linked GitHub issues',
      buttonAttrs: focusAttr,
      options
    });
  }

  /**
   * Appends a workspace query string (e.g. `?workspaceUri=...`) onto an API path,
   * joining with `&` when the path already contains a `?` query delimiter.
   * @param {string} path
   * @param {string|null|undefined} workspaceQuery
   * @returns {string}
   */
  function appendWorkspaceQuery(path, workspaceQuery) {
    assertNonEmptyString(path, 'path');
    if (workspaceQuery !== undefined && workspaceQuery !== null && typeof workspaceQuery !== 'string') {
      throw new TypeError('CRITICAL: workspaceQuery must be a string, null, or undefined.');
    }
    const cleanQuery = typeof workspaceQuery === 'string'
      ? workspaceQuery.trim().replace(/^[?&]+/, '')
      : '';
    if (!cleanQuery) return path;
    if (path.includes('?')) {
      return (path.endsWith('?') || path.endsWith('&'))
        ? `${path}${cleanQuery}`
        : `${path}&${cleanQuery}`;
    }
    return `${path}?${cleanQuery}`;
  }

  function indexIssuesByNumber(issueList, map) {
    if (!Array.isArray(issueList)) return;
    for (const iss of issueList) {
      if (!iss || typeof iss !== 'object') continue;
      const num = Number(iss.number);
      if (Number.isInteger(num) && num > 0 && !map.has(num)) {
        map.set(num, iss);
      }
      if (Array.isArray(iss.subIssues) && iss.subIssues.length > 0) {
        indexIssuesByNumber(iss.subIssues, map);
      }
    }
  }

  function preserveIssueEnrichment(freshList, prevByNumber) {
    if (!Array.isArray(freshList) || prevByNumber.size === 0) return freshList;
    return freshList.map((iss) => {
      if (!iss || typeof iss !== 'object' || Array.isArray(iss)) return iss;
      const num = Number(iss.number);
      const prev = (Number.isInteger(num) && num > 0) ? prevByNumber.get(num) : null;
      const nextSubIssues = Array.isArray(iss.subIssues) && iss.subIssues.length > 0
        ? preserveIssueEnrichment(iss.subIssues, prevByNumber)
        : iss.subIssues;
      if (!prev) {
        return nextSubIssues !== iss.subIssues ? { ...iss, subIssues: nextSubIssues } : iss;
      }
      const isClosed = String(iss.state || 'OPEN').toUpperCase() === 'CLOSED';
      const merged = { ...iss, ...(nextSubIssues !== iss.subIssues ? { subIssues: nextSubIssues } : {}) };
      if (merged.activeAtomicProjects === undefined && Array.isArray(prev.activeAtomicProjects)) {
        merged.activeAtomicProjects = prev.activeAtomicProjects;
      }
      if (merged.linkedCount === undefined && typeof prev.linkedCount === 'number') {
        merged.linkedCount = prev.linkedCount;
      }
      if (merged.isWorking === undefined && typeof prev.isWorking === 'boolean') {
        merged.isWorking = prev.isWorking;
      }
      if (merged.effectiveStatus === undefined && typeof prev.effectiveStatus === 'string') {
        merged.effectiveStatus = isClosed
          ? 'CLOSED'
          : (prev.effectiveStatus === 'CLOSED'
              ? ((Array.isArray(merged.activeAtomicProjects) && merged.activeAtomicProjects.length > 0) || merged.isWorking ? 'IN_PROGRESS' : 'OPEN')
              : prev.effectiveStatus);
      }
      if (merged.progress === undefined && prev.progress && typeof prev.progress === 'object') {
        merged.progress = isClosed
          ? { percent: 100, source: 'DERIVED' }
          : (prev.state === 'CLOSED' ? { percent: 0, source: 'DERIVED' } : prev.progress);
      }
      return merged;
    });
  }

  /**
   * Applies freshly fetched GitHub issues onto the client board state for either
   * Program Portfolio (`wsEntry.board.issues`) or Workspace (`state.workspace.issues`) mode,
   * preserving existing session-enrichment fields when the fresh payload omits them.
   * @param {object} state
   * @param {string|null|undefined} workspacePath
   * @param {Array<object>} freshIssues
   * @returns {boolean} True when state was updated
   */
  function applyFreshIssuesToState(state, workspacePath, freshIssues) {
    assertPlainObject(state, 'state');
    if (workspacePath !== undefined && workspacePath !== null && typeof workspacePath !== 'string') {
      throw new TypeError('CRITICAL: workspacePath must be a string or null when provided.');
    }
    if (!Array.isArray(freshIssues)) {
      throw new TypeError('CRITICAL: freshIssues must be an Array.');
    }

    if (state.mode === 'PROGRAM' && typeof workspacePath === 'string' && workspacePath.trim()) {
      const targetPath = workspacePath.trim();
      const wsEntry = (Array.isArray(state.workspaces) ? state.workspaces : []).find((w) => w && w.path === targetPath);
      if (!wsEntry || !wsEntry.board || typeof wsEntry.board !== 'object') {
        return false;
      }
      const prevMap = new Map();
      indexIssuesByNumber(wsEntry.board.workspace?.issues || wsEntry.board.issues, prevMap);
      const mergedIssues = preserveIssueEnrichment(freshIssues, prevMap);
      wsEntry.board.issues = mergedIssues;
      if (wsEntry.board.workspace && typeof wsEntry.board.workspace === 'object') {
        wsEntry.board.workspace.issues = mergedIssues;
      }
      return true;
    }

    let updated = false;
    const prevMap = new Map();
    indexIssuesByNumber(state.workspace?.issues || state.issues, prevMap);
    const mergedIssues = preserveIssueEnrichment(freshIssues, prevMap);
    if (state.workspace && typeof state.workspace === 'object') {
      state.workspace.issues = mergedIssues;
      updated = true;
    }
    if (Array.isArray(state.issues)) {
      state.issues = mergedIssues;
      updated = true;
    }
    return updated;
  }

  root.SolonyChipPopovers = {
    CHIP_POPOVER_KINDS,
    ISSUE_CHIP_MAX_LABELS,
    ISSUE_ICON,
    buildChipPopoverKey,
    parseChipPopoverKey,
    formatIssueChipLabel,
    resolveIssueEntries,
    appendWorkspaceQuery,
    applyFreshIssuesToState,
    parseFocusIssueNumbers,
    resolveIssueFocusPlan,
    renderIssueChip
  };
})();
