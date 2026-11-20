import fs from 'node:fs';
import path from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/modals.js';

import {
  elevateSession,
  formatWorkerSessionTitle,
  getWorkspaceBoardState,
  initWorkspace,
  normalizeSessionRoadmapIds,
  prepareWorkerLaunch,
  updateSessionInline,
  writeScratchSession,
  buildLaunchRequestSignature
} from '../src/core/solony-core.mjs';

const {
  ISSUE_ICON,
  MILESTONE_SVG,
  resolveSessionRoadmapItems
} = globalThis.SolonyChipPopovers;

const {
  AI_MODEL_SVG,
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
} = globalThis.SolonyChipPicker;

const { renderSessionCard, GIT_BRANCH_SVG, GIT_WORKTREE_SVG } = globalThis.SolonyCards;
const {
  buildEditSessionForm,
  buildLaunchWorkerForm,
  promptEditSession,
  promptLaunchWorkerSession
} = globalThis.SolonyModals;

const SAMPLE_ROADMAP = [
  {
    id: 'R36',
    title: 'Redesign Edit & Launch Worker Modals [#74] [#75]',
    status: 'IN_PROGRESS',
    linkedIssues: [{ number: 74 }, { number: 75 }],
    subTasks: [
      { id: 'R36.1', title: 'Reusable chip picker & Edit Worker Details modal [#74]', status: 'IN_PROGRESS', done: false, linkedIssues: [{ number: 74 }] },
      { id: 'R36.2', title: 'Redesign Launch Worker Session modal [#75]', status: 'PLANNED', done: false, linkedIssues: [{ number: 75 }] }
    ]
  },
  {
    id: 'R37',
    title: 'Polish Worker Card Wrap-Up Progress [#76]',
    status: 'PLANNED',
    linkedIssues: [{ number: 76 }],
    subTasks: []
  },
  {
    id: 'R1',
    title: 'Implement Portfolio prototype [#15]',
    status: 'SHIPPED',
    linkedIssues: [{ number: 15 }],
    subTasks: []
  }
];

const SAMPLE_ISSUES = [
  { number: 74, title: 'Redesign Edit Worker Details modal with card icons and chips', state: 'OPEN', type: 'bug', url: 'https://github.com/org/solony/issues/74' },
  { number: 75, title: 'Redesign Launch Worker Session modal with Git/AI sections', state: 'OPEN', type: 'feature', url: 'https://github.com/org/solony/issues/75' },
  { number: 76, title: 'Simplify archive wrap-up progress', state: 'OPEN', type: 'task', url: 'https://github.com/org/solony/issues/76' },
  { number: 15, title: 'Portfolio prototype', state: 'CLOSED', type: 'feature', url: 'https://github.com/org/solony/issues/15' }
];

/**
 * Builds an interactive mini-DOM harness that parses rendered picker/modal HTML elements
 * (`#picker-*`, `#chips-*`, `#dropdown-*`, inputs, selects, buttons) so `mountChipPicker`,
 * `promptEditSession`, and `promptLaunchWorkerSession` can be exercised end-to-end in Node.
 */
function createInteractiveModalHarness() {
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      set,
      add: (...cls) => cls.forEach((c) => set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const next = force !== undefined ? Boolean(force) : !set.has(c);
        if (next) set.add(c); else set.delete(c);
        return next;
      }
    };
  };

  const elements = new Map();

  function registerDynamicContainer(el) {
    let htmlState = '';
    let childButtons = [];
    Object.defineProperty(el, 'innerHTML', {
      get: () => htmlState,
      set: (nextHtml) => {
        htmlState = String(nextHtml || '');
        childButtons = [];
        const removeMatches = [...htmlState.matchAll(/<button[^>]*data-chip-remove="([^"]+)"[^>]*>/g)];
        for (const m of removeMatches) {
          const val = m[1];
          childButtons.push({
            attr: 'data-chip-remove',
            val,
            onclick: null,
            onmousedown: null,
            getAttribute: (name) => (name === 'data-chip-remove' ? val : null)
          });
        }
        const optMatches = [...htmlState.matchAll(/<button[^>]*data-picker-option="([^"]+)"[^>]*>/g)];
        for (const m of optMatches) {
          const val = m[1];
          childButtons.push({
            attr: 'data-picker-option',
            val,
            onclick: null,
            onmousedown: null,
            getAttribute: (name) => (name === 'data-picker-option' ? val : null)
          });
        }
      }
    });
    el.querySelectorAll = (sel) => {
      if (sel === '[data-chip-remove]') return childButtons.filter((b) => b.attr === 'data-chip-remove');
      if (sel === '[data-picker-option]') return childButtons.filter((b) => b.attr === 'data-picker-option');
      return [];
    };
    return el;
  }

  const cardEl = { classList: makeClassList(['modal-card']) };
  const overlayEl = { classList: makeClassList(['modal-overlay', 'hidden']) };
  const titleEl = { textContent: '' };
  const confirmBtn = { disabled: false, textContent: 'Confirm' };
  const cancelBtn = { disabled: false };

  let bodyHtml = '';
  const bodyEl = {};
  Object.defineProperty(bodyEl, 'innerHTML', {
    get: () => bodyHtml,
    set: (html) => {
      bodyHtml = String(html || '');
      // Materialize elements by id from rendered modal HTML
      const tagRe = /<(input|select|textarea|div|span)\b([^>]*)>/gi;
      let m;
      while ((m = tagRe.exec(bodyHtml)) !== null) {
        const tag = m[1].toLowerCase();
        const attrs = m[2];
        const idMatch = attrs.match(/\bid="([^"]+)"/);
        if (!idMatch) continue;
        const id = idMatch[1];
        const classMatch = attrs.match(/\bclass="([^"]+)"/);
        const clsList = classMatch ? classMatch[1].split(/\s+/).filter(Boolean) : [];
        const valMatch = attrs.match(/\bvalue="([^"]*)"/);
        const styleMatch = attrs.match(/\bstyle="([^"]*)"/);
        let initialVal = valMatch ? valMatch[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'") : '';

        if (tag === 'select') {
          const selectIdx = m.index;
          const closeIdx = bodyHtml.indexOf('</select>', selectIdx);
          const inner = closeIdx > selectIdx ? bodyHtml.slice(selectIdx, closeIdx) : '';
          const selOpt = inner.match(/<option[^>]*value="([^"]*)"[^>]*\bselected\b/i)
            || inner.match(/<option[^>]*\bselected\b[^>]*value="([^"]*)"/i)
            || inner.match(/<option[^>]*value="([^"]*)"/i);
          if (selOpt) initialVal = selOpt[1];
        }

        const el = {
          id,
          tagName: tag.toUpperCase(),
          value: initialVal,
          textContent: '',
          disabled: /\bdisabled\b/.test(attrs),
          style: {
            display: styleMatch && /display:\s*none/i.test(styleMatch[1]) ? 'none' : ''
          },
          classList: makeClassList(clsList),
          focus: () => {},
          onclick: null,
          onfocus: null,
          oninput: null,
          onblur: null,
          onkeydown: null,
          onchange: null
        };

        if (id.startsWith('chips-') || id.startsWith('dropdown-') || id === 'lw-git-strategy-icon') {
          registerDynamicContainer(el);
          // Populate initial innerHTML slice for chips-* so initial remove buttons are bound
          if (id.startsWith('chips-')) {
            const openEnd = m.index + m[0].length;
            const searchMarker = bodyHtml.indexOf('<input type="text" class="chip-picker-search"', openEnd);
            const closeDiv = searchMarker > openEnd ? bodyHtml.lastIndexOf('</div>', searchMarker) : -1;
            if (closeDiv > openEnd) {
              el.innerHTML = bodyHtml.slice(openEnd, closeDiv);
            }
          }
        }
        if (id.startsWith('picker-')) {
          const controlObj = { onclick: null };
          el.controlObj = controlObj;
          el.querySelector = (sel) => (sel === '[data-picker-control]' ? controlObj : null);
        }
        elements.set(id, el);
      }
    }
  });

  elements.set('modal-overlay', overlayEl);
  elements.set('modal-title', titleEl);
  elements.set('modal-body', bodyEl);
  elements.set('modal-confirm', confirmBtn);
  elements.set('modal-cancel', cancelBtn);

  const doc = {
    elements,
    cardEl,
    overlayEl,
    titleEl,
    bodyEl,
    confirmBtn,
    cancelBtn,
    getElementById: (id) => elements.get(id) || null,
    querySelector: (sel) => {
      if (sel === '.modal-card') return cardEl;
      for (const el of elements.values()) {
        if (el.tagName === 'INPUT' && el.id && !el.id.startsWith('inp-ed-rm') && !el.id.startsWith('inp-lw-rm')) {
          return el;
        }
      }
      return { focus: () => {} };
    },
    querySelectorAll: () => []
  };

  return doc;
}

// ===========================================================================
// 1. Core Multi-Milestone Normalization & Persistence
// ===========================================================================

test('normalizeSessionRoadmapIds - Happy Path: normalizes strings, bracket tags, and arrays while preserving primary order', () => {
  assert.deepEqual(normalizeSessionRoadmapIds(undefined), []);
  assert.deepEqual(normalizeSessionRoadmapIds(null), []);
  assert.deepEqual(normalizeSessionRoadmapIds('   '), []);
  assert.deepEqual(normalizeSessionRoadmapIds('r36, [R37] R36.1, r36'), ['R36', 'R37', 'R36.1']);
  assert.deepEqual(normalizeSessionRoadmapIds(['R14', 'r15.2', 'R14', 'M1']), ['R14', 'R15.2', 'M1']);
});

test('normalizeSessionRoadmapIds - Failure Path 1: non-string / non-array or non-string entry throws TypeError', () => {
  assert.throws(() => normalizeSessionRoadmapIds(42), {
    name: 'TypeError',
    message: /CRITICAL: roadmapInput must be a string, Array of strings/
  });
  assert.throws(() => normalizeSessionRoadmapIds(['R1', 99]), {
    name: 'TypeError',
    message: /CRITICAL: roadmapInput\[1\] must be a string\./
  });
});

test('normalizeSessionRoadmapIds - Failure Path 2: malformed milestone token throws Error', () => {
  assert.throws(() => normalizeSessionRoadmapIds('#74'), {
    name: 'Error',
    message: /CRITICAL: Invalid roadmap milestone ID '#74'/
  });
  assert.throws(() => normalizeSessionRoadmapIds(['R36', 'bad/token']), {
    name: 'Error',
    message: /CRITICAL: Invalid roadmap milestone ID 'bad\/token'/
  });
});

test('updateSessionInline, elevateSession & getWorkspaceBoardState (#74) - Happy Path & Failure Paths: persists multi-milestone links and rolls up across all attached milestones', () => {
  const root = mkdtempSync(join(tmpdir(), 'solony-r36-core-'));
  try {
    initWorkspace(root, { workspaceId: 'solony-r36', name: 'Solony R36', description: '' });
    writeFileSync(
      join(root, '.solony', 'ROADMAP.md'),
      [
        '# Roadmap',
        '- [ ] **[R36]** Redesign Modals [#74]',
        '  - [ ] **[R36.1]** Chip Picker [#74]',
        '  - [ ] **[R36.2]** Launch Modal [#75]',
        '- [ ] **[R37]** Card Minimize [#72]',
        ''
      ].join('\n')
    );

    writeScratchSession(root, {
      conversationId: 'conv-multi-rm',
      git: { branch: 'feat/r36-multi', uncommittedFiles: 0 }
    });

    const elevated = elevateSession(root, 'conv-multi-rm', {
      title: 'Unified Modal Overhaul',
      roadmapItemIds: ['R36.1', 'R37'],
      progress: { percent: 50, status: 'IN_PROGRESS', source: 'USER_MANUAL', updatedAtMs: Date.now() }
    });
    assert.equal(elevated.roadmapItemId, 'R36.1');
    assert.deepEqual(elevated.roadmapItemIds, ['R36.1', 'R37']);

    const board = getWorkspaceBoardState(root);
    const atomic = board.atomicProjects.find((a) => a.conversationId === 'conv-multi-rm');
    assert.ok(atomic);
    assert.equal(atomic.roadmapItemId, 'R36.1');
    assert.deepEqual(atomic.roadmapItemIds, ['R36.1', 'R37']);
    // Inherits linked issues across both R36.1 (#74) and R37 (#72)
    assert.deepEqual(atomic.issues, ['#72', '#74']);

    const r36 = board.workspace.roadmap.find((r) => r.id === 'R36');
    const r37 = board.workspace.roadmap.find((r) => r.id === 'R37');
    assert.equal(r36.activeAtomicProjects.length, 1);
    assert.equal(r37.activeAtomicProjects.length, 1);

    // Clear milestones cleanly
    const cleared = updateSessionInline(root, 'conv-multi-rm', { roadmapItemIds: [] });
    assert.equal(cleared.roadmapItemId, null);
    assert.deepEqual(cleared.roadmapItemIds, []);

    // Failure paths
    assert.throws(() => updateSessionInline(root, 'conv-multi-rm', { roadmapItemIds: 123 }), {
      name: 'TypeError',
      message: /CRITICAL: roadmapInput/
    });
    assert.throws(() => elevateSession(root, 'conv-multi-rm', { roadmapItemIds: ['#12'] }), {
      name: 'Error',
      message: /CRITICAL: Invalid roadmap milestone ID/
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('formatWorkerSessionTitle, prepareWorkerLaunch & buildLaunchRequestSignature (#75) - Happy Path & Failure Paths: multi-milestone tags and issuesExplicit', () => {
  const root = mkdtempSync(join(tmpdir(), 'solony-r36-launch-'));
  try {
    mkdirSync(join(root, '.solony'), { recursive: true });
    writeFileSync(join(root, '.solony', 'workspace.json'), JSON.stringify({ workspaceId: 'ws', name: 'WS', roadmap: [] }));
    writeFileSync(
      join(root, '.solony', 'ROADMAP.md'),
      '- [ ] **[R36]** Modals [#74]\n- [ ] **[R37]** Minimize [#72]\n'
    );

    const formatted = formatWorkerSessionTitle({
      title: '[R36][R37][#74] Redesign Modals',
      roadmapItemIds: ['R36', 'R37'],
      issues: ['#74', '#75']
    });
    assert.equal(formatted, '[R36][R37][#74][#75] Redesign Modals');

    const prepInherited = prepareWorkerLaunch(root, {
      title: 'Redesign Modals',
      roadmapItemIds: ['R36', 'R37'],
      branchStrategy: 'current_branch',
      model: 'gemini-4-carbon-medium'
    });
    assert.equal(prepInherited.launchConfig.milestoneId, 'R36');
    assert.deepEqual(prepInherited.launchConfig.roadmapItemIds, ['R36', 'R37']);
    assert.deepEqual(prepInherited.launchConfig.issues, ['#72', '#74']);
    assert.match(prepInherited.prompt, /Roadmap Milestones \[R36\] \[R37\] Redesign Modals/);

    // Explicit removal of pre-populated issues suppresses milestone issue inheritance
    const prepExplicitEmpty = prepareWorkerLaunch(root, {
      title: 'Redesign Modals Without Issues',
      roadmapItemIds: ['R36'],
      issues: [],
      issuesExplicit: true,
      branchStrategy: 'current_branch'
    });
    assert.deepEqual(prepExplicitEmpty.launchConfig.issues, []);
    assert.equal(prepExplicitEmpty.launchConfig.issuesExplicit, true);

    const sig1 = buildLaunchRequestSignature(root, { title: 'Work', roadmapItemIds: ['R36', 'R37'] });
    const sig2 = buildLaunchRequestSignature(root, { title: 'Work', roadmapItemIds: ['R36'] });
    assert.notEqual(sig1, sig2);

    // Failure paths
    assert.throws(() => prepareWorkerLaunch(root, { title: 'Work', issuesExplicit: 'yes' }), {
      name: 'TypeError',
      message: /CRITICAL: options\.issuesExplicit must be a boolean/
    });
    assert.throws(() => formatWorkerSessionTitle({ title: 'Work', roadmapItemIds: ['#99'] }), {
      name: 'Error',
      message: /CRITICAL: Invalid roadmap milestone ID/
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ===========================================================================
// 2. Card Footer Multi-Milestone Chip Rendering (`chip-popovers.js` & `cards.js`)
// ===========================================================================

test('resolveSessionRoadmapItems & renderSessionCard (#74) - Happy Path & Failure Paths: renders R36 (+1) roadmap chip and strips all milestone brackets', () => {
  assert.deepEqual(resolveSessionRoadmapItems({ roadmapItemId: 'R36', roadmapItemIds: ['R36', 'R37'] }), ['R36', 'R37']);
  assert.deepEqual(resolveSessionRoadmapItems({ roadmapItemId: 'r36' }), ['R36']);
  assert.deepEqual(resolveSessionRoadmapItems({}), []);

  const cardHtml = renderSessionCard(
    {
      conversationId: 'conv-card-multi-rm',
      tier: 'ATOMIC',
      title: '[R36][R37][#74] Modal Redesign',
      roadmapItemId: 'R36',
      roadmapItemIds: ['R36', 'R37'],
      issues: ['#74'],
      progress: { percent: 45, status: 'IN_PROGRESS' }
    },
    false,
    { roadmap: SAMPLE_ROADMAP, issues: SAMPLE_ISSUES, openGitDropdownId: 'roadmap:conv-card-multi-rm' }
  );
  assert.match(cardHtml, /<span>Modal Redesign<\/span>/);
  assert.match(cardHtml, /<span class="chip-label">R36 \(\+1\)<\/span>/);
  assert.match(cardHtml, /data-roadmap-item="R36"/);
  assert.match(cardHtml, /data-roadmap-item="R37"/);

  // Failure paths
  assert.throws(() => resolveSessionRoadmapItems(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object/
  });
  assert.throws(() => resolveSessionRoadmapItems({ roadmapItemIds: 'R36' }), {
    name: 'TypeError',
    message: /CRITICAL: sess\.roadmapItemIds must be an Array/
  });
  assert.throws(() => resolveSessionRoadmapItems({ roadmapItemIds: [123] }), {
    name: 'TypeError',
    message: /CRITICAL: every entry in sess\.roadmapItemIds must be a string/
  });
});

// ===========================================================================
// 3. Reusable SolonyChipPicker Unit & Interactive DOM Tests
// ===========================================================================

test('SolonyChipPicker catalog & search helpers - Happy Path & Failure Paths: filters by R#/title, #number/title, and supports direct #123 entry', () => {
  assert.deepEqual(parseDirectIssueToken('#123'), { id: '#123', number: 123 });
  assert.deepEqual(parseDirectIssueToken('GH-45'), { id: '#45', number: 45 });
  assert.deepEqual(parseDirectIssueToken('https://github.com/org/repo/issues/88'), { id: '#88', number: 88 });
  assert.equal(parseDirectIssueToken('modal redesign'), null);

  assert.deepEqual(normalizePickerValues('roadmap', 'r36, R37'), ['R36', 'R37']);
  assert.deepEqual(normalizePickerValues('issues', ['#75', 74, 'GH-75']), ['#74', '#75']);

  const rmCat = buildRoadmapPickerCatalog(SAMPLE_ROADMAP);
  assert.equal(rmCat.length, 5); // R36, R36.1, R36.2, R37, R1
  assert.deepEqual(extractMilestoneLinkedIssueRefs(SAMPLE_ROADMAP, ['R36', 'R37']), ['#74', '#75', '#76']);

  const rmBySub = filterRoadmapPickerItems(rmCat, '36.2', ['R36']);
  assert.equal(rmBySub[0].id, 'R36.2');
  const rmByTitle = filterRoadmapPickerItems(rmCat, 'wrap-up', []);
  assert.equal(rmByTitle.length, 1);
  assert.equal(rmByTitle[0].id, 'R37');

  const issCat = buildIssuePickerCatalog(SAMPLE_ISSUES);
  assert.equal(issCat.length, 4);
  const issByTitle = filterIssuePickerItems(issCat, 'Git/AI', ['#74']);
  assert.equal(issByTitle.length, 1);
  assert.equal(issByTitle[0].id, '#75');

  // Direct #123 entry when uncached
  const issDirect = filterIssuePickerItems(issCat, '#999', ['#74']);
  assert.equal(issDirect.length, 1);
  assert.equal(issDirect[0].id, '#999');
  assert.equal(issDirect[0].isDirectEntry, true);

  // Failure paths across picker helpers
  assert.throws(() => parseDirectIssueToken(null), TypeError);
  assert.throws(() => normalizePickerValues('unknown', []), TypeError);
  assert.throws(() => normalizePickerValues('issues', ['#0']), /CRITICAL: Invalid GitHub issue reference/);
  assert.throws(() => buildRoadmapPickerCatalog('not-array'), TypeError);
  assert.throws(() => filterRoadmapPickerItems([], 123, []), TypeError);
  assert.throws(() => buildIssuePickerCatalog(null), TypeError);
  assert.throws(() => filterIssuePickerItems([], 'q', 'bad'), TypeError);
  assert.throws(() => renderSelectedChipsHtml('bad', []), TypeError);
  assert.throws(() => renderDropdownOptionsHtml('roadmap', 'bad'), TypeError);
  assert.throws(() => renderChipPickerHtml({ kind: 'roadmap', pickerId: '', valueInputId: 'x' }), TypeError);
  assert.throws(() => mountChipPicker(null, { kind: 'roadmap', pickerId: 'p', valueInputId: 'v' }), TypeError);
  assert.throws(() => mountChipPicker({ getElementById: () => null }, { kind: 'roadmap', pickerId: 'p', valueInputId: 'v', onChange: 'bad' }), TypeError);
});

// ===========================================================================
// 4. Redesigned Edit Worker Details Modal (#74)
// ===========================================================================

test('Edit Worker Details modal (#74) - Happy Path & Failure Paths: card icons, removable multi-select chips, search, direct #123 entry, and persistence', async () => {
  const doc = createInteractiveModalHarness();
  const capturedCalls = [];
  let completedState = null;

  const confirmEdit = promptEditSession({
    doc,
    sess: {
      conversationId: 'conv-edit-74',
      title: '[R36][#74] Redesign Edit Worker Modal',
      roadmapItemId: 'R36',
      roadmapItemIds: ['R36'],
      issue: '#74',
      issues: ['#74'],
      progress: { percent: 35, reason: 'In progress' }
    },
    roadmap: SAMPLE_ROADMAP,
    issues: SAMPLE_ISSUES,
    escapeHtml: (s) => String(s || ''),
    buildRoadmapOptions: () => '',
    loadIssues: async () => [
      ...SAMPLE_ISSUES,
      { number: 88, title: 'Freshly loaded GitHub issue', state: 'OPEN', type: 'bug' }
    ],
    apiCall: async (url, method, body) => {
      capturedCalls.push({ url, method, body });
      return { mode: 'WORKSPACE', updated: true };
    },
    onCompleted: (st) => { completedState = st; }
  });

  // Uses wide modal & matching card icons
  assert.equal(doc.titleEl.textContent, 'Edit Worker Details');
  assert.equal(doc.cardEl.classList.contains('is-wide-modal'), true);
  assert.equal(doc.bodyEl.innerHTML.includes(MILESTONE_SVG), true);
  assert.equal(doc.bodyEl.innerHTML.includes(ISSUE_ICON), true);
  assert.equal(doc.getElementById('inp-ed-title').value, 'Redesign Edit Worker Modal');

  // Wait a tick for loadIssues hydration
  await new Promise((r) => setTimeout(r, 0));

  // Search roadmap for "Wrap-Up" -> selects R37 via dropdown click
  const rmSearch = doc.getElementById('inp-ed-rm-search');
  rmSearch.value = 'Wrap-Up';
  rmSearch.oninput();
  const rmOpts = doc.getElementById('dropdown-ed-rm').querySelectorAll('[data-picker-option]');
  assert.equal(rmOpts.length, 1);
  assert.equal(rmOpts[0].val, 'R37');
  rmOpts[0].onclick({});
  assert.deepEqual(confirmEdit.pickers.roadmap.getSelected(), ['R36', 'R37']);

  // Search hydrated GitHub issues for "Freshly" -> selects #88
  const issSearch = doc.getElementById('inp-ed-issue-search');
  issSearch.value = 'Freshly';
  issSearch.oninput();
  const issOpts = doc.getElementById('dropdown-ed-issue').querySelectorAll('[data-picker-option]');
  assert.equal(issOpts.length, 1);
  assert.equal(issOpts[0].val, '#88');
  issOpts[0].onclick({});

  // Direct #123 entry via Enter key on uncached issue #205
  issSearch.value = '#205';
  issSearch.oninput();
  issSearch.onkeydown({ key: 'Enter', preventDefault: () => {}, stopPropagation: () => {} });
  assert.deepEqual(confirmEdit.pickers.issues.getSelected(), ['#74', '#88', '#205']);

  // Remove #74 via chip × button
  const removeBtns = doc.getElementById('chips-ed-issue').querySelectorAll('[data-chip-remove]');
  const remove74 = removeBtns.find((b) => b.val === '#74');
  assert.ok(remove74);
  remove74.onclick({});
  assert.deepEqual(confirmEdit.pickers.issues.getSelected(), ['#88', '#205']);

  await confirmEdit();
  assert.equal(capturedCalls.length, 1);
  assert.equal(capturedCalls[0].url, '/api/session-update');
  assert.equal(capturedCalls[0].body.roadmapItemId, 'R36');
  assert.deepEqual(capturedCalls[0].body.roadmapItemIds, ['R36', 'R37']);
  assert.equal(capturedCalls[0].body.issue, '#88');
  assert.deepEqual(capturedCalls[0].body.issues, ['#88', '#205']);
  assert.equal(completedState.updated, true);
  assert.equal(doc.cardEl.classList.contains('is-wide-modal'), false);

  // Failure Paths
  assert.throws(() => promptEditSession(null), {
    name: 'TypeError',
    message: /CRITICAL: ctx must be a non-null plain object/
  });
  assert.throws(() => promptEditSession({ doc, sess: {}, apiCall: async () => ({}) }), {
    name: 'TypeError',
    message: /CRITICAL: ctx\.sess with a valid conversationId is required/
  });
  assert.throws(() => buildEditSessionForm({ title: 'X', issue: '', roadmapOptionsHtml: '', progressPercent: 10, errorMessage: 99 }), {
    name: 'TypeError',
    message: /CRITICAL: params\.errorMessage must be a string/
  });
});

// ===========================================================================
// 5. Redesigned Launch Worker Session Modal (#75)
// ===========================================================================

test('Launch Worker Session modal (#75) - Happy Path & Failure Paths: sectioned layout, card icons, milestone issue auto-prepopulation, and multi-milestone launch', async () => {
  const doc = createInteractiveModalHarness();
  const preparePayloads = [];
  let startedArgs = null;

  const confirmLaunch = promptLaunchWorkerSession({
    doc,
    roadmap: SAMPLE_ROADMAP,
    issues: SAMPLE_ISSUES,
    availableModels: [{ id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' }],
    activeModelId: 'gemini-4-carbon-medium',
    preselectedMilestoneId: 'R36',
    preselectedTitle: 'Redesign Modals',
    escapeHtml: (s) => String(s || ''),
    buildRoadmapOptions: () => '',
    apiCall: async (_url, _method, body) => {
      preparePayloads.push(body);
      return {
        launchId: 'lw-75-1',
        formattedTitle: '[R36][R37][#74][#75][#76] Redesign Modals',
        prompt: 'Start an Atomic Project...'
      };
    },
    startConversation: async (prompt, title) => {
      startedArgs = { prompt, title };
      return { conversationId: 'conv-launched-75' };
    },
    onCompleted: () => {}
  });

  const html = doc.bodyEl.innerHTML;
  // Verifies sectioned order: Title at top -> Roadmap -> Issues -> Git -> AI Model & Instructions
  const titleIdx = html.indexOf('id="inp-lw-title"');
  const rmSecIdx = html.indexOf('section-roadmap');
  const issSecIdx = html.indexOf('section-issues');
  const gitSecIdx = html.indexOf('section-git');
  const aiSecIdx = html.indexOf('section-ai');
  assert.ok(titleIdx > 0 && rmSecIdx > titleIdx && issSecIdx > rmSecIdx && gitSecIdx > issSecIdx && aiSecIdx > gitSecIdx);

  // Verifies matching worker-card icons across sections
  assert.equal(html.includes(MILESTONE_SVG), true);
  assert.equal(html.includes(ISSUE_ICON), true);
  assert.equal(html.includes(GIT_WORKTREE_SVG), true);
  assert.equal(html.includes(AI_MODEL_SVG), true);

  // Pre-populated from R36 linked issues (#74, #75) automatically
  assert.deepEqual(confirmLaunch.pickers.roadmap.getSelected(), ['R36']);
  assert.deepEqual(confirmLaunch.pickers.issues.getSelected(), ['#74', '#75']);

  // Adding R37 automatically merges R37's linked issue (#76) into the issue picker
  confirmLaunch.pickers.roadmap.addValue('R37');
  assert.deepEqual(confirmLaunch.pickers.roadmap.getSelected(), ['R36', 'R37']);
  assert.deepEqual(confirmLaunch.pickers.issues.getSelected(), ['#74', '#75', '#76']);

  // Switching branch strategy updates Git icon between worktree and canonical branch
  const stratSelect = doc.getElementById('inp-lw-branch-strategy');
  stratSelect.value = 'current_branch';
  stratSelect.onchange();
  assert.equal(doc.getElementById('lw-git-strategy-icon').innerHTML, GIT_BRANCH_SVG);
  stratSelect.value = 'custom_branch';
  stratSelect.onchange();
  assert.equal(doc.getElementById('grp-lw-custom-branch').style.display, 'flex');
  assert.equal(doc.getElementById('lw-git-strategy-icon').innerHTML, GIT_WORKTREE_SVG);
  stratSelect.value = 'isolated_worktree';
  stratSelect.onchange();

  await confirmLaunch();
  assert.equal(preparePayloads.length, 1);
  assert.equal(preparePayloads[0].milestoneId, 'R36');
  assert.deepEqual(preparePayloads[0].roadmapItemIds, ['R36', 'R37']);
  assert.deepEqual(preparePayloads[0].issues, ['#74', '#75', '#76']);
  assert.equal(startedArgs.title, '[R36][R37][#74][#75][#76] Redesign Modals');

  // Removing all pre-populated issues explicitly sends issues: [] + issuesExplicit: true
  const clearedPayloads = [];
  const confirmClearedIssues = promptLaunchWorkerSession({
    doc,
    roadmap: SAMPLE_ROADMAP,
    issues: SAMPLE_ISSUES,
    preselectedMilestoneId: 'R36',
    preselectedTitle: 'Redesign Modals Clean',
    escapeHtml: (s) => String(s || ''),
    buildRoadmapOptions: () => '',
    apiCall: async (_url, _method, body) => {
      clearedPayloads.push(body);
      return { formattedTitle: '[R36] Redesign Modals Clean', prompt: 'Start...' };
    },
    startConversation: async () => ({ conversationId: 'conv-clean' }),
    onCompleted: () => {}
  });
  const lwIssSearch = doc.getElementById('inp-lw-issue-search');
  lwIssSearch.value = '';
  lwIssSearch.onkeydown({ key: 'Backspace' });
  lwIssSearch.onkeydown({ key: 'Backspace' });
  assert.deepEqual(confirmClearedIssues.pickers.issues.getSelected(), []);
  await confirmClearedIssues();
  assert.equal(clearedPayloads.length, 1);
  assert.deepEqual(clearedPayloads[0].issues, []);
  assert.equal(clearedPayloads[0].issuesExplicit, true);

  // Failure Path 1: invalid pending issue token in search box surfaces in-modal #launch-worker-error
  let caughtErr = null;
  const confirmInvalid = promptLaunchWorkerSession({
    doc,
    roadmap: SAMPLE_ROADMAP,
    issues: SAMPLE_ISSUES,
    preselectedMilestoneId: 'R36',
    escapeHtml: (s) => String(s || ''),
    buildRoadmapOptions: () => '',
    apiCall: async () => ({}),
    onError: (err) => { caughtErr = err; }
  });
  doc.getElementById('inp-lw-issue-search').value = 'not-an-issue';
  await confirmInvalid();
  assert.ok(caughtErr);
  assert.match(doc.getElementById('launch-worker-error').textContent, /Invalid GitHub issue reference/);
  assert.equal(doc.getElementById('launch-worker-error').classList.contains('hidden'), false);

  // Failure Path 2: invalid loadIssues option throws TypeError
  assert.throws(() => promptLaunchWorkerSession({
    doc,
    roadmap: [],
    loadIssues: 'not-a-fn',
    apiCall: async () => ({})
  }), {
    name: 'TypeError',
    message: /CRITICAL: ctx\.loadIssues must be a function/
  });
});

test('R36 static wiring: index.html, server.mjs, and styles.css serve and style chip-picker.js cleanly', () => {
  const indexHtml = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/index.html'), 'utf8');
  const serverMjs = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8');
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');

  const popIdx = indexHtml.indexOf('/ui/chip-popovers.js');
  const pickerIdx = indexHtml.indexOf('/ui/chip-picker.js');
  const modalsIdx = indexHtml.indexOf('/ui/modals.js');
  assert.ok(popIdx > 0 && pickerIdx > popIdx && modalsIdx > pickerIdx);
  assert.match(serverMjs, /app\.page\('\/ui\/chip-picker\.js'/);
  assert.match(stylesCss, /\.modal-card\.is-wide-modal\s*\{/);
  assert.match(stylesCss, /\.solony-chip-picker\s*\{/);
  assert.match(stylesCss, /\.modal-picker-chip\.chip-kind-roadmap\s*\{/);
  assert.match(stylesCss, /\.modal-picker-chip\.chip-kind-issues\s*\{/);
});

test('R42 (#81) flat modal sections: Edit & Launch modals use .modal-section horizontal dividers without .modal-section-card', () => {
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.doesNotMatch(stylesCss, /\.modal-section-card\b/);
  assert.match(stylesCss, /\.modal-section\s*\{[\s\S]*?border-top:\s*1px solid var\(--border-subtle\)/);

  const editHtml = buildEditSessionForm({
    title: 'Edit Flat Sections',
    issue: '#81',
    issues: ['#81'],
    roadmapItemId: 'R42',
    roadmap: SAMPLE_ROADMAP,
    issueCatalog: SAMPLE_ISSUES,
    progressPercent: 40
  });
  assert.doesNotMatch(editHtml, /modal-section-card/);
  assert.match(editHtml, /class="modal-section section-roadmap"/);
  assert.match(editHtml, /class="modal-section section-issues"/);
  assert.match(editHtml, /class="modal-section-header tone-roadmap"/);
  assert.match(editHtml, /class="modal-section-header tone-issues"/);

  const launchHtml = buildLaunchWorkerForm({
    title: 'Launch Flat Sections',
    roadmap: SAMPLE_ROADMAP,
    issues: ['#81'],
    issueCatalog: SAMPLE_ISSUES,
    roadmapItemId: 'R42',
    availableModels: [{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }]
  });
  assert.doesNotMatch(launchHtml, /modal-section-card/);
  assert.match(launchHtml, /class="modal-section section-roadmap"/);
  assert.match(launchHtml, /class="modal-section section-issues"/);
  assert.match(launchHtml, /class="modal-section section-git"/);
  assert.match(launchHtml, /class="modal-section section-ai"/);
  assert.match(launchHtml, /class="modal-section-header tone-git"/);
  assert.match(launchHtml, /class="modal-section-header tone-ai"/);
});

test('R55 (#88) Launch Worker modal: Execution Mode lives in AI Model & Instructions 2-col grid, not Git section', () => {
  const html = buildLaunchWorkerForm({
    title: 'Launch R55 Modal',
    roadmap: SAMPLE_ROADMAP,
    issues: ['#88'],
    issueCatalog: SAMPLE_ISSUES,
    roadmapItemId: 'R42',
    availableModels: [{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }]
  });

  const gitIdx = html.indexOf('class="modal-section section-git"');
  const aiIdx = html.indexOf('class="modal-section section-ai"');
  assert.ok(gitIdx > 0 && aiIdx > gitIdx);

  const gitSectionHtml = html.slice(gitIdx, aiIdx);
  const aiSectionHtml = html.slice(aiIdx);

  // Git section header is renamed back to Git and contains only branch/worktree controls
  assert.match(gitSectionHtml, /<span>Git<\/span>/);
  assert.doesNotMatch(gitSectionHtml, /Git\s*&amp;\s*Execution/);
  assert.match(gitSectionHtml, /id="inp-lw-branch-strategy"/);
  assert.match(gitSectionHtml, /id="grp-lw-custom-branch"/);
  assert.doesNotMatch(gitSectionHtml, /id="inp-lw-mode"/);

  // AI Model & Instructions section houses AI Model + Execution Mode side-by-side above Additional Instructions
  assert.match(aiSectionHtml, /<span>AI Model &amp; Instructions<\/span>/);
  assert.match(aiSectionHtml, /class="modal-two-col-grid"/);
  const modelIdx = aiSectionHtml.indexOf('id="inp-lw-model"');
  const badgeIdx = aiSectionHtml.indexOf('id="lw-model-badge"');
  const modeIdx = aiSectionHtml.indexOf('id="inp-lw-mode"');
  const instrIdx = aiSectionHtml.indexOf('id="inp-lw-instructions"');
  assert.ok(badgeIdx > 0 && modelIdx > badgeIdx && modeIdx > modelIdx && instrIdx > modeIdx);

  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(stylesCss, /\.modal-two-col-grid\s*>\s*\*\s*\{[\s\S]*?min-width:\s*0;/);
  assert.match(stylesCss, /\.modal-two-col-grid\s*>\s*\.form-group\s*>\s*select\s*\{[\s\S]*?margin-top:\s*auto;/);
});
