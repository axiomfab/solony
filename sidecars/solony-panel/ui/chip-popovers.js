/**
 * Solony Worker-Card Footer Chip Popovers (R23 / #53, #54).
 *
 * Renders the consolidated GitHub Issue chip and the Roadmap Item chip in the worker card footer,
 * each with a hover/click popover that reuses the Git chip popover contract:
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

  const CHIP_POPOVER_KINDS = Object.freeze(['issues', 'roadmap']);
  const ISSUE_CHIP_MAX_LABELS = 2;
  const ROADMAP_STATUS_ACTIONS = Object.freeze([
    Object.freeze({ status: 'PLANNED', label: 'Open', symbol: '', mark: '[ ]' }),
    Object.freeze({ status: 'IN_PROGRESS', label: 'In Progress', symbol: '•', mark: '[•]' }),
    Object.freeze({ status: 'SHIPPED', label: 'Done', symbol: '✓', mark: '[✓]' })
  ]);
  const ISSUE_ICON = '⊙';
  const MILESTONE_SVG = '<svg class="meta-icon" viewBox="0 0 24 24"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>';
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
   * @param {'issues'|'roadmap'} kind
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
   * @returns {{ kind: 'issues'|'roadmap', conversationId: string } | null}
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
   * Formats the compact roadmap chip label: `R1` or `R1 (+N)` when several items are associated.
   * @param {string[]} roadmapItemIds
   * @returns {string}
   */
  function formatRoadmapChipLabel(roadmapItemIds) {
    if (!Array.isArray(roadmapItemIds) || roadmapItemIds.length === 0) {
      throw new TypeError('CRITICAL: roadmapItemIds must be a non-empty Array of strings.');
    }
    if (roadmapItemIds.some((id) => typeof id !== 'string' || !id.trim())) {
      throw new TypeError('CRITICAL: every roadmap item id must be a non-empty string.');
    }
    const first = roadmapItemIds[0].trim();
    return roadmapItemIds.length > 1 ? `${first} (+${roadmapItemIds.length - 1})` : first;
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
    return `
      <div class="git-chip-wrap chip-popover-wrap chip-kind-${kind}${isOpen ? ' is-open' : ''}${opensDownCls}${isLoading ? ' is-loading' : ''}${hasError ? ' has-error' : ''}" data-git-chip-wrap="${escapeHtml(key)}" data-chip-kind="${kind}">
        <button type="button" class="git-status-chip chip-kind-${kind}${toneCls}${hasError ? ' tone-error has-error' : ''}${isLoading ? ' is-loading' : ''}" data-git-chip-toggle="${escapeHtml(key)}" ${isLoading ? 'disabled' : ''}${buttonAttrs} title="${escapeHtml(hasError ? `Error: ${errorMessage}` : tooltip)}" aria-haspopup="dialog" aria-expanded="${isOpen ? 'true' : 'false'}">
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
   * Resolves a roadmap milestone or sub-task (`R1`, `R1.2`) into `{ id, title, status, isSubTask }`.
   * Unknown ids resolve to `{ title: '', status: 'UNKNOWN' }`.
   * @param {string} roadmapItemId
   * @param {Array<object>} roadmap
   * @returns {{ id: string, title: string, status: 'PLANNED'|'IN_PROGRESS'|'SHIPPED'|'UNKNOWN', isSubTask: boolean }}
   */
  function resolveRoadmapItemInfo(roadmapItemId, roadmap) {
    assertNonEmptyString(roadmapItemId, 'roadmapItemId');
    if (!Array.isArray(roadmap)) {
      throw new TypeError('CRITICAL: roadmap must be an Array.');
    }
    const id = roadmapItemId.trim();
    const normalize = (status, done) => {
      if (done) return 'SHIPPED';
      const s = typeof status === 'string' ? status.toUpperCase() : '';
      return (s === 'SHIPPED' || s === 'IN_PROGRESS' || s === 'PLANNED') ? s : 'PLANNED';
    };
    for (const item of roadmap) {
      if (!item || typeof item !== 'object') continue;
      if (item.id === id) {
        return { id, title: typeof item.title === 'string' ? item.title : '', status: normalize(item.status, false), isSubTask: false };
      }
      for (const st of Array.isArray(item.subTasks) ? item.subTasks : []) {
        if (st && st.id === id) {
          return { id, title: typeof st.title === 'string' ? st.title : '', status: normalize(st.status, Boolean(st.done)), isSubTask: true };
        }
      }
    }
    return { id, title: '', status: 'UNKNOWN', isSubTask: false };
  }

  /**
   * Cycles a roadmap status through PLANNED -> IN_PROGRESS -> SHIPPED -> PLANNED.
   * @param {'PLANNED'|'IN_PROGRESS'|'SHIPPED'} currentStatus
   * @returns {'PLANNED'|'IN_PROGRESS'|'SHIPPED'}
   */
  function getNextRoadmapStatus(currentStatus) {
    if (typeof currentStatus !== 'string' || !currentStatus.trim()) {
      throw new TypeError('CRITICAL: currentStatus must be a non-empty string.');
    }
    const normalized = currentStatus.trim().toUpperCase();
    const idx = ROADMAP_STATUS_ACTIONS.findIndex((a) => a.status === normalized);
    if (idx === -1) {
      throw new TypeError(`CRITICAL: currentStatus must be one of: ${ROADMAP_STATUS_ACTIONS.map((a) => a.status).join(', ')}.`);
    }
    return ROADMAP_STATUS_ACTIONS[(idx + 1) % ROADMAP_STATUS_ACTIONS.length].status;
  }

  /**
   * Renders the Roadmap Item chip (with compact 3-state checkbox popover) for a worker card.
   * @param {string} conversationId
   * @param {string[]} roadmapItemIds First id is the primary item; extras surface as `(+N)`.
   * @param {{ roadmap?: Array<object>, isOpen?: boolean, isLoading?: boolean, opensDown?: boolean, errorMessage?: string }} [options={}]
   * @returns {string} HTML ('' when no roadmap item is linked)
   */
  function renderRoadmapChip(conversationId, roadmapItemIds, options = {}) {
    assertNonEmptyString(conversationId, 'conversationId');
    if (!Array.isArray(roadmapItemIds)) {
      throw new TypeError('CRITICAL: roadmapItemIds must be an Array.');
    }
    validateChipRenderOptions(options);
    if (options.roadmap !== undefined && options.roadmap !== null && !Array.isArray(options.roadmap)) {
      throw new TypeError('CRITICAL: options.roadmap must be an Array when provided.');
    }
    if (roadmapItemIds.length === 0) return '';

    const key = buildChipPopoverKey('roadmap', conversationId);
    const roadmap = Array.isArray(options.roadmap) ? options.roadmap : [];
    const label = formatRoadmapChipLabel(roadmapItemIds);
    const infos = roadmapItemIds.map((id) => resolveRoadmapItemInfo(id, roadmap));
    const primary = infos[0];
    const isLoading = Boolean(options.isLoading);
    const statusMeta = (status) => ROADMAP_STATUS_ACTIONS.find((a) => a.status === status) || null;
    const statusLabel = (status) => {
      const action = statusMeta(status);
      return action ? action.label : 'Not in roadmap';
    };
    const tooltip = `Milestone ${primary.id}${primary.title ? `: ${primary.title}` : ''} (${statusLabel(primary.status)})`;

    const rowsHtml = infos.map((info) => {
      const meta = statusMeta(info.status);
      if (!meta) {
        return `
          <li class="chip-roadmap-row is-unknown" data-roadmap-item="${escapeHtml(info.id)}">
            <span class="roadmap-check chip-roadmap-check is-unknown" aria-hidden="true">?</span>
            <code class="chip-roadmap-id">${escapeHtml(info.id)}</code>
            <span class="chip-roadmap-title chip-popover-hint">This item is not in the workspace roadmap.</span>
          </li>
        `;
      }
      const nextStatus = getNextRoadmapStatus(info.status);
      const checkCls = info.status === 'SHIPPED' ? 'checked' : (info.status === 'IN_PROGRESS' ? 'in-progress' : '');
      const ariaChecked = info.status === 'SHIPPED' ? 'true' : (info.status === 'IN_PROGRESS' ? 'mixed' : 'false');
      const checkTitle = `Status: ${meta.label} — click to cycle`;
      const titleText = info.title || info.id;
      return `
        <li class="chip-roadmap-row status-${info.status.toLowerCase()}" data-roadmap-item="${escapeHtml(info.id)}">
          <button type="button" role="checkbox" aria-checked="${ariaChecked}" aria-label="${escapeHtml(`${info.id}: ${checkTitle}`)}" class="roadmap-check chip-roadmap-check${checkCls ? ` ${checkCls}` : ''}" data-roadmap-status-set="${escapeHtml(info.id)}" data-roadmap-status="${nextStatus}" data-chip-key="${escapeHtml(key)}" title="${escapeHtml(checkTitle)}" ${isLoading ? 'disabled' : ''}>${meta.symbol}</button>
          <code class="chip-roadmap-id">${escapeHtml(info.id)}</code>
          <span class="chip-roadmap-title" title="${escapeHtml(titleText)}">${escapeHtml(titleText)}</span>
        </li>
      `;
    }).join('');

    const bodyHtml = `
      <div class="chip-popover-header">Roadmap <span class="chip-popover-count">${infos.length}</span></div>
      <ul class="chip-roadmap-list">${rowsHtml}</ul>
    `;

    return renderChipShell({
      key,
      kind: 'roadmap',
      toneCls: ` status-${primary.status.toLowerCase()}${primary.status === 'SHIPPED' ? ' is-shipped' : ''}`,
      tooltip,
      labelHtml: `${MILESTONE_SVG}<span class="chip-label">${escapeHtml(label)}</span>`,
      bodyHtml,
      ariaLabel: `Roadmap item ${primary.id}`,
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
      if (merged.linkedRoadmapIds === undefined && Array.isArray(prev.linkedRoadmapIds)) {
        merged.linkedRoadmapIds = prev.linkedRoadmapIds;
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

  /**
   * Collects and deduplicates all roadmap milestone/sub-task identifiers attached to a session,
   * preserving selection order with `roadmapItemIds` / primary `roadmapItemId` first.
   *
   * @param {object} sess - Session payload containing `roadmapItemIds` and/or `roadmapItemId`.
   * @returns {string[]} Normalized roadmap milestone identifiers.
   */
  function resolveSessionRoadmapItems(sess) {
    assertPlainObject(sess, 'sess');
    if (sess.roadmapItemIds !== undefined && sess.roadmapItemIds !== null && !Array.isArray(sess.roadmapItemIds)) {
      throw new TypeError('CRITICAL: sess.roadmapItemIds must be an Array when provided.');
    }
    if (sess.roadmapItemId !== undefined && sess.roadmapItemId !== null && typeof sess.roadmapItemId !== 'string') {
      throw new TypeError('CRITICAL: sess.roadmapItemId must be a string or null when provided.');
    }

    const seen = new Set();
    const out = [];
    const addToken = (raw) => {
      if (typeof raw !== 'string') return;
      for (const part of raw.replace(/\]\s*\[/g, ' ').split(/[\s,;]+/)) {
        const clean = part.replace(/^\[+|\]+$/g, '').trim();
        if (!clean) continue;
        const canonical = /^r\d/i.test(clean) ? `R${clean.slice(1)}` : clean;
        const key = canonical.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          out.push(canonical);
        }
      }
    };

    if (Array.isArray(sess.roadmapItemIds) && sess.roadmapItemIds.length > 0) {
      for (const entry of sess.roadmapItemIds) {
        if (entry === null || entry === undefined) continue;
        if (typeof entry !== 'string') {
          throw new TypeError('CRITICAL: every entry in sess.roadmapItemIds must be a string.');
        }
        addToken(entry);
      }
    }
    if (typeof sess.roadmapItemId === 'string' && sess.roadmapItemId.trim()) {
      addToken(sess.roadmapItemId);
    }
    return out;
  }

  root.SolonyChipPopovers = {
    CHIP_POPOVER_KINDS,
    ISSUE_CHIP_MAX_LABELS,
    ROADMAP_STATUS_ACTIONS,
    ISSUE_ICON,
    MILESTONE_SVG,
    buildChipPopoverKey,
    parseChipPopoverKey,
    formatIssueChipLabel,
    formatRoadmapChipLabel,
    resolveIssueEntries,
    resolveRoadmapItemInfo,
    resolveSessionRoadmapItems,
    getNextRoadmapStatus,
    appendWorkspaceQuery,
    applyFreshIssuesToState,
    parseFocusIssueNumbers,
    resolveIssueFocusPlan,
    renderIssueChip,
    renderRoadmapChip
  };
})();
