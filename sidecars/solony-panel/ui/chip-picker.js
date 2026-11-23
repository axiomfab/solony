/**
 * Solony Reusable Multi-Select Chip & Searchable Picker Service (R36 / #74, #75).
 *
 * Shared by both the Edit Worker Details modal (#74) and the Launch Worker Session modal (#75)
 * for selecting multiple Roadmap Milestones (`[⚑ R14 ×]`) and GitHub Issues (`[⊙ #12 ×]`)
 * with live search filtering, keyboard navigation, and direct `#123` entry.
 *
 * Pure HTML/filter functions + DOM controller, Node-testable via the `globalThis` IIFE pattern.
 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  const PICKER_KINDS = Object.freeze(['roadmap', 'issues']);
  const ROADMAP_ID_RE = /^[A-Za-z][A-Za-z0-9._-]*$/;

  const FALLBACK_ISSUE_ICON = '⊙';
  const FALLBACK_MILESTONE_SVG = '<svg class="meta-icon" viewBox="0 0 24 24"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>';
  const FALLBACK_GIT_BRANCH_SVG = '<svg class="meta-icon git-icon-repo" data-git-icon="canonical" viewBox="0 0 24 24"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>';
  const FALLBACK_GIT_WORKTREE_SVG = '<svg class="meta-icon git-icon-worktree" data-git-icon="worktree" viewBox="0 0 24 24"><path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5"/><circle cx="13" cy="12" r="2"/><path d="M18 19c-2.8 0-5-2.2-5-5v8"/><circle cx="20" cy="19" r="2"/></svg>';
  const AI_MODEL_SVG = '<svg class="meta-icon ai-model-icon" viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/></svg>';

  function getIssueIcon() {
    return (root.SolonyChipPopovers && root.SolonyChipPopovers.ISSUE_ICON) || FALLBACK_ISSUE_ICON;
  }

  function getMilestoneSvg() {
    return (root.SolonyChipPopovers && root.SolonyChipPopovers.MILESTONE_SVG) || FALLBACK_MILESTONE_SVG;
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

  /**
   * Parses a direct GitHub issue input (`#123`, `123`, `GH-123`, or GitHub issue URL) into `#N`,
   * returning `null` when `rawQuery` is not a direct single issue reference.
   *
   * @param {string} rawQuery
   * @returns {{ id: string, number: number } | null}
   */
  function parseDirectIssueToken(rawQuery) {
    if (typeof rawQuery !== 'string') {
      throw new TypeError('CRITICAL: rawQuery must be a string.');
    }
    const clean = rawQuery.trim().replace(/^\[+|\]+$/g, '').replace(/[,;]+$/, '').trim();
    if (!clean) return null;
    const urlMatch = clean.match(/^https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/([1-9]\d*)\/?$/i);
    const refMatch = clean.match(/^(?:#|GH-|issue-)?([1-9]\d*)$/i);
    const numStr = urlMatch ? urlMatch[1] : (refMatch ? refMatch[1] : null);
    if (!numStr) return null;
    const number = parseInt(numStr, 10);
    if (!Number.isInteger(number) || number <= 0) return null;
    return { id: `#${number}`, number };
  }

  /**
   * Normalizes picker values for `'roadmap'` (preserving selection order) or `'issues'` (sorted `#N`).
   *
   * @param {'roadmap'|'issues'} kind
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
        if (kind === 'issues' && typeof entry === 'number') {
          if (!Number.isInteger(entry) || entry <= 0) {
            throw new Error(`CRITICAL: Invalid GitHub issue reference '${entry}'. Expected positive '#N' values.`);
          }
          rawParts.push(`#${entry}`);
          continue;
        }
        if (typeof entry !== 'string') {
          throw new TypeError(`CRITICAL: values[${i}] must be a string${kind === 'issues' ? ' or positive integer' : ''}.`);
        }
        const trimmed = entry.trim();
        if (!trimmed) continue;
        rawParts.push(...trimmed.replace(/\]\s*\[/g, ' ').split(/[\s,;]+/).filter(Boolean));
      }
    }

    if (kind === 'issues') {
      const nums = new Set();
      for (const raw of rawParts) {
        const parsed = parseDirectIssueToken(raw);
        if (!parsed) {
          throw new Error(`CRITICAL: Invalid GitHub issue reference '${raw.replace(/^\[+|\]+$/g, '')}'. Expected '#N' values.`);
        }
        nums.add(parsed.number);
      }
      return [...nums].sort((a, b) => a - b).map((n) => `#${n}`);
    }

    const seen = new Set();
    const out = [];
    for (const raw of rawParts) {
      const cleaned = raw.replace(/^\[+|\]+$/g, '').trim();
      if (!cleaned || !ROADMAP_ID_RE.test(cleaned)) {
        throw new Error(`CRITICAL: Invalid roadmap milestone ID '${raw}'. Expected 'R<n>' or 'R<n>.<m>'.`);
      }
      const canonical = /^r\d/i.test(cleaned) ? `R${cleaned.slice(1)}` : cleaned;
      const key = canonical.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(canonical);
      }
    }
    return out;
  }

  function extractInlineIssueNums(text) {
    if (typeof text !== 'string' || !text.trim()) return [];
    const nums = new Set();
    const re = /(?:https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/|(?:^|[^\w])(?:#|GH-|issue-))([1-9]\d*)\b/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
      const n = parseInt(m[1], 10);
      if (Number.isInteger(n) && n > 0) nums.add(n);
    }
    return [...nums].sort((a, b) => a - b);
  }

  function normalizeMilestoneStatus(rawStatus, done) {
    if (done) return 'SHIPPED';
    const s = typeof rawStatus === 'string' ? rawStatus.trim().toUpperCase() : '';
    if (s === 'SHIPPED' || s === 'IN_PROGRESS' || s === 'PLANNED') return s;
    return 'PLANNED';
  }

  function extractInlineModelTag(rawText) {
    if (typeof rawText !== 'string') {
      return { cleanText: '', recommendedModel: null, wave: null, bundle: null };
    }
    let recommendedModel = null;
    let wave = null;
    let bundle = null;
    const strippedModel = rawText.replace(
      /(`[^`]*`)|(\[\s*model:\s*([A-Za-z0-9](?:[A-Za-z0-9._/@-]*[A-Za-z0-9])?)\s*\])/gi,
      (_full, codeSpan, _modelToken, tag) => {
        if (codeSpan !== undefined) return codeSpan;
        recommendedModel = tag.trim().toLowerCase();
        return '';
      }
    );
    const strippedWave = strippedModel.replace(
      /(`[^`]*`)|(\[\s*wave:\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*\])/gi,
      (_full, codeSpan, _waveToken, tag) => {
        if (codeSpan !== undefined) return codeSpan;
        wave = tag.trim();
        return '';
      }
    );
    const stripped = strippedWave.replace(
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
    return { cleanText, recommendedModel, wave, bundle };
  }

  /**
   * Builds a flat searchable catalog of Roadmap Milestones and nested Sub-tasks.
   *
   * @param {Array<object>} roadmap
   * @returns {Array<{ id: string, label: string, title: string, status: 'PLANNED'|'IN_PROGRESS'|'SHIPPED', isSubTask: boolean, parentId: string|null, linkedIssues: string[], recommendedModel: string|null }>}
   */
  function buildRoadmapPickerCatalog(roadmap) {
    if (!Array.isArray(roadmap)) {
      throw new TypeError('CRITICAL: roadmap must be an Array.');
    }
    const items = [];
    const seen = new Set();

    const collectLinked = (entry, fallbackNums = []) => {
      const nums = new Set(fallbackNums);
      for (const n of extractInlineIssueNums(`${entry.title || ''} ${entry.description || ''}`)) {
        nums.add(n);
      }
      for (const li of Array.isArray(entry.linkedIssues) ? entry.linkedIssues : []) {
        if (li && Number.isInteger(li.number) && li.number > 0) {
          nums.add(li.number);
        }
      }
      return [...nums].sort((a, b) => a - b).map((n) => `#${n}`);
    };

    for (const r of roadmap) {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id.trim()) continue;
      const id = r.id.trim();
      const key = id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const directIssues = collectLinked(r);
      const subTasks = Array.isArray(r.subTasks) ? r.subTasks : [];
      let parentLinked = directIssues;
      if (parentLinked.length === 0 && subTasks.length > 0) {
        const subNums = new Set();
        for (const st of subTasks) {
          if (!st || typeof st !== 'object') continue;
          for (const ref of collectLinked(st)) {
            subNums.add(parseInt(ref.slice(1), 10));
          }
        }
        parentLinked = [...subNums].sort((a, b) => a - b).map((n) => `#${n}`);
      }

      const parsedParentModel = extractInlineModelTag(String(r.title || ''));
      const parentRecommendedModel = (typeof r.recommendedModel === 'string' && r.recommendedModel.trim())
        ? r.recommendedModel.trim().toLowerCase()
        : parsedParentModel.recommendedModel;
      const cleanTitle = parsedParentModel.cleanText
        .replace(/(?:\s*\[#\d+\])+\s*$/g, '')
        .trim();

      items.push({
        id,
        label: id,
        title: cleanTitle || parsedParentModel.cleanText,
        status: normalizeMilestoneStatus(r.status, false),
        isSubTask: false,
        parentId: null,
        linkedIssues: parentLinked,
        recommendedModel: parentRecommendedModel || null
      });

      const directParentNums = directIssues.map((ref) => parseInt(ref.slice(1), 10));
      for (const st of subTasks) {
        if (!st || typeof st !== 'object' || typeof st.id !== 'string' || !st.id.trim()) continue;
        const stId = st.id.trim();
        const stKey = stId.toLowerCase();
        if (seen.has(stKey)) continue;
        seen.add(stKey);
        const stOwn = collectLinked(st);
        const stLinked = stOwn.length > 0 ? stOwn : directParentNums.map((n) => `#${n}`);
        const parsedSubTitleModel = extractInlineModelTag(String(st.title || ''));
        const parsedSubDescModel = extractInlineModelTag(String(st.description || ''));
        const stOwnModel = (typeof st.recommendedModel === 'string' && st.recommendedModel.trim())
          ? st.recommendedModel.trim().toLowerCase()
          : (parsedSubTitleModel.recommendedModel || parsedSubDescModel.recommendedModel);
        const stTitle = parsedSubTitleModel.cleanText
          .replace(/(?:\s*\[#\d+\])+\s*$/g, '')
          .trim();
        items.push({
          id: stId,
          label: stId,
          title: stTitle || parsedSubTitleModel.cleanText,
          status: normalizeMilestoneStatus(st.status, Boolean(st.done || st.progressPercent === 100)),
          isSubTask: true,
          parentId: id,
          linkedIssues: stLinked,
          recommendedModel: stOwnModel || parentRecommendedModel || null
        });
      }
    }
    return items;
  }

  /**
   * Resolves all deduplicated `#N` GitHub issues linked to one or more roadmap milestone/sub-task IDs.
   *
   * @param {Array<object>} roadmap
   * @param {Array<string>|string|null|undefined} milestoneIds
   * @returns {string[]}
   */
  function extractMilestoneLinkedIssueRefs(roadmap, milestoneIds) {
    const catalog = buildRoadmapPickerCatalog(roadmap);
    const ids = normalizePickerValues('roadmap', milestoneIds);
    if (ids.length === 0) return [];
    const byId = new Map(catalog.map((item) => [item.id.toLowerCase(), item]));
    const nums = new Set();
    for (const id of ids) {
      const hit = byId.get(id.toLowerCase());
      if (!hit) continue;
      for (const ref of hit.linkedIssues || []) {
        const parsed = parseDirectIssueToken(ref);
        if (parsed) nums.add(parsed.number);
      }
    }
    return [...nums].sort((a, b) => a - b).map((n) => `#${n}`);
  }

  /**
   * Filters roadmap catalog entries by search query (`R#` ID or title), excluding already-selected IDs.
   *
   * @param {Array<object>} catalog
   * @param {string} query
   * @param {Array<string>} [selectedIds=[]]
   * @returns {Array<object>}
   */
  function filterRoadmapPickerItems(catalog, query, selectedIds = []) {
    if (!Array.isArray(catalog)) {
      throw new TypeError('CRITICAL: catalog must be an Array.');
    }
    if (typeof query !== 'string') {
      throw new TypeError('CRITICAL: query must be a string.');
    }
    if (!Array.isArray(selectedIds)) {
      throw new TypeError('CRITICAL: selectedIds must be an Array.');
    }

    const selectedSet = new Set(selectedIds.filter((s) => typeof s === 'string').map((s) => s.trim().toLowerCase()));
    const q = query.trim().toLowerCase().replace(/^\[+|\]+$/g, '');
    const qWithR = /^\d+(?:\.\d+)*$/.test(q) ? `r${q}` : q;

    const candidates = catalog.filter((item) => {
      if (!item || typeof item.id !== 'string') return false;
      const idLower = item.id.toLowerCase();
      if (selectedSet.has(idLower)) return false;
      if (!q) return true;
      const titleLower = String(item.title || '').toLowerCase();
      return idLower.includes(q) || idLower.includes(qWithR) || titleLower.includes(q);
    });

    return [...candidates].sort((a, b) => {
      if (q) {
        const aExact = a.id.toLowerCase() === q || a.id.toLowerCase() === qWithR;
        const bExact = b.id.toLowerCase() === q || b.id.toLowerCase() === qWithR;
        if (aExact !== bExact) return aExact ? -1 : 1;
        const aPrefix = a.id.toLowerCase().startsWith(qWithR);
        const bPrefix = b.id.toLowerCase().startsWith(qWithR);
        if (aPrefix !== bPrefix) return aPrefix ? -1 : 1;
      }
      const aShipped = a.status === 'SHIPPED';
      const bShipped = b.status === 'SHIPPED';
      if (aShipped !== bShipped) return aShipped ? 1 : -1;
      return 0;
    });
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
      const num = Number(iss.number);
      if (!Number.isInteger(num) || num <= 0 || seen.has(num)) return;
      seen.add(num);
      const rawState = typeof iss.state === 'string' ? iss.state.trim().toUpperCase() : 'OPEN';
      const state = rawState === 'CLOSED' ? 'CLOSED' : 'OPEN';
      const rawTitle = typeof iss.title === 'string' && iss.title.trim() !== `#${num}` ? iss.title.trim() : '';
      const parsedInline = extractInlineModelTag(rawTitle);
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
      out.push({
        id: `#${num}`,
        number: num,
        label: `#${num}`,
        title: parsedInline.cleanText || rawTitle,
        state,
        type,
        url,
        recommendedModel: parsedLabels.recommendedModel || explicitModel || parsedInline.recommendedModel || null,
        wave: parsedLabels.wave || explicitWave || parsedInline.wave || null,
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

    const selectedNums = new Set();
    for (const ref of selectedRefs) {
      if (typeof ref === 'string') {
        const p = parseDirectIssueToken(ref);
        if (p) selectedNums.add(p.number);
      }
    }

    const q = query.trim().toLowerCase();
    const numProbe = q.replace(/^(?:#|gh-|issue-)/i, '');
    const matched = catalog.filter((item) => {
      if (!item || !Number.isInteger(item.number) || selectedNums.has(item.number)) return false;
      if (!q) return true;
      const numStr = String(item.number);
      const labelLower = `#${numStr}`;
      const titleLower = String(item.title || '').toLowerCase();
      const typeLower = String(item.type || '').toLowerCase();
      return labelLower.includes(q)
        || (numProbe && /^\d+$/.test(numProbe) && numStr.startsWith(numProbe))
        || titleLower.includes(q)
        || typeLower.includes(q);
    });

    const sorted = [...matched].sort((a, b) => {
      if (numProbe && /^\d+$/.test(numProbe)) {
        const aExact = String(a.number) === numProbe;
        const bExact = String(b.number) === numProbe;
        if (aExact !== bExact) return aExact ? -1 : 1;
      }
      const aClosed = a.state === 'CLOSED';
      const bClosed = b.state === 'CLOSED';
      if (aClosed !== bClosed) return aClosed ? 1 : -1;
      return b.number - a.number;
    });

    const direct = parseDirectIssueToken(query);
    if (direct && !selectedNums.has(direct.number) && !sorted.some((i) => i.number === direct.number)) {
      const inFullCatalog = catalog.find((i) => i && i.number === direct.number);
      if (inFullCatalog) {
        sorted.unshift(inFullCatalog);
      } else {
        sorted.unshift({
          id: direct.id,
          number: direct.number,
          label: direct.id,
          title: `Link GitHub issue ${direct.id}`,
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
   * Renders removable chip pills (`[⚑ R14 ×]`, `[⊙ #12 ×]`) for the currently selected items.
   *
   * @param {'roadmap'|'issues'} kind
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

    const milestoneSvg = getMilestoneSvg();
    const issueIcon = getIssueIcon();
    const byId = new Map(catalog.map((c) => [String(c.id || '').toLowerCase(), c]));

    return selectedValues.map((rawVal) => {
      const val = String(rawVal || '').trim();
      if (!val) return '';
      const meta = byId.get(val.toLowerCase()) || null;
      if (kind === 'roadmap') {
        const isShipped = Boolean(meta && meta.status === 'SHIPPED');
        const tooltip = meta && meta.title ? `${val}: ${meta.title}` : `Milestone ${val}`;
        return `<span class="modal-picker-chip chip-kind-roadmap${isShipped ? ' is-shipped' : ''}" data-picker-chip="${escapeHtml(val)}" title="${escapeHtml(tooltip)}">${milestoneSvg}<span class="modal-chip-label">${escapeHtml(val)}</span><button type="button" class="modal-chip-remove" data-chip-remove="${escapeHtml(val)}" aria-label="Remove ${escapeHtml(val)}" title="Remove ${escapeHtml(val)}">×</button></span>`;
      }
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
   * @param {'roadmap'|'issues'} kind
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

    const milestoneSvg = getMilestoneSvg();
    const issueIcon = getIssueIcon();
    const clampedIdx = Math.max(0, Math.min(items.length - 1, Number(activeIndex) || 0));

    return items.slice(0, 40).map((item, idx) => {
      const isFocused = idx === clampedIdx;
      if (kind === 'roadmap') {
        const isShipped = item.status === 'SHIPPED';
        const isInProg = item.status === 'IN_PROGRESS';
        const statusDotCls = isShipped ? 'is-shipped' : (isInProg ? 'is-in-progress' : 'is-planned');
        const subPrefix = item.isSubTask ? '<span class="picker-subtask-indent" aria-hidden="true">↳</span>' : '';
        return `<button type="button" role="option" aria-selected="${isFocused ? 'true' : 'false'}" class="chip-picker-option kind-roadmap${isFocused ? ' is-active' : ''}${isShipped ? ' is-shipped' : ''}${item.isSubTask ? ' is-subtask' : ''}" data-picker-option="${escapeHtml(item.id)}">${subPrefix}<span class="picker-opt-icon">${milestoneSvg}</span><code class="picker-opt-code">${escapeHtml(item.id)}</code><span class="picker-opt-title" title="${escapeHtml(item.title || '')}">${escapeHtml(item.title || item.id)}</span><span class="picker-opt-status ${statusDotCls}">${isShipped ? 'Shipped' : (isInProg ? 'Active' : '')}</span></button>`;
      }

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
   *   kind: 'roadmap'|'issues',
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
    const defaultPlaceholder = config.kind === 'roadmap'
      ? 'Search R# or milestone title…'
      : 'Search #issue, title, or type #123…';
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
   *   kind: 'roadmap'|'issues',
   *   pickerId: string,
   *   valueInputId: string,
   *   searchInputId?: string,
   *   initialValues?: string[],
   *   catalog?: Array<object>,
   *   onChange?: (selected: string[], meta: { action: string, value?: string }) => void
   * }} config
   * @returns {{
   *   getSelected: () => string[],
   *   setSelected: (nextValues: string[]|string, meta?: { action?: string, silent?: boolean }) => string[],
   *   addValue: (val: string) => string[],
   *   removeValue: (val: string) => string[],
   *   updateCatalog: (nextCatalog: Array<object>) => void,
   *   setQuery: (query: string) => Array<object>,
   *   commitPendingInput: () => string[],
   *   openDropdown: () => void,
   *   closeDropdown: () => void
   * }}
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

    const getFiltered = () => (kind === 'roadmap'
      ? filterRoadmapPickerItems(catalog, query, selected)
      : filterIssuePickerItems(catalog, query, selected));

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
      const emptyHint = kind === 'roadmap'
        ? (catalog.length === 0 ? 'No roadmap milestones defined' : 'No matching roadmap items')
        : (query.trim() ? 'No matching issues — type #123 to link directly' : 'No cached open issues — type #123 to link directly');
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

      if (kind === 'issues') {
        const merged = normalizePickerValues('issues', [...getSelected(), rawPending]);
        selected = merged;
        interactivelyMutated = true;
        if (searchEl) searchEl.value = '';
        query = '';
        renderChips();
        return [...selected];
      }

      const items = filterRoadmapPickerItems(catalog, rawPending, getSelected());
      const exact = items.find((i) => i.id.toLowerCase() === rawPending.toLowerCase() || i.id.toLowerCase() === `r${rawPending.toLowerCase()}`);
      if (exact) {
        addValue(exact.id);
        if (searchEl) searchEl.value = '';
        query = '';
        return [...selected];
      }
      const merged = normalizePickerValues('roadmap', [...getSelected(), rawPending]);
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
    getMilestoneSvg,
    getGitBranchSvg,
    getGitWorktreeSvg,
    parseDirectIssueToken,
    normalizePickerValues,
    buildRoadmapPickerCatalog,
    extractMilestoneLinkedIssueRefs,
    filterRoadmapPickerItems,
    buildIssuePickerCatalog,
    filterIssuePickerItems,
    renderSelectedChipsHtml,
    renderDropdownOptionsHtml,
    renderChipPickerHtml,
    mountChipPicker
  };
})();
