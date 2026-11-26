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
  enrollWorkspaceInProgram,
  formatWorkerSessionTitle,
  getProgramPortfolioState,
  getWorkspaceBoardState,
  initProgram,
  initWorkspace,
  prepareWorkerLaunch,
  updateSessionInline,
  writeScratchSession,
  buildLaunchRequestSignature
} from '../src/core/solony-core.mjs';

const {
  ISSUE_ICON
} = globalThis.SolonyChipPopovers;

const {
  resolveSessionIssues
} = globalThis.SolonyCards;

const {
  AI_MODEL_SVG,
  parseDirectIssueToken,
  normalizePickerValues,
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
  computeIsolatedWorktreeSlug,
  formatBranchStrategyOptionLabels,
  buildBranchStrategyPreviewHtml,
  resolveWorkspaceLaunchTarget,
  buildLaunchWorkerForm,
  promptEditSession,
  promptLaunchWorkerSession
} = globalThis.SolonyModals;

const SAMPLE_ISSUES = [
  { number: 74, title: 'Redesign Edit Worker Details modal with card icons and chips', state: 'OPEN', type: 'bug', url: 'https://github.com/org/solony/issues/74' },
  { number: 75, title: 'Redesign Launch Worker Session modal with Git/AI sections', state: 'OPEN', type: 'feature', url: 'https://github.com/org/solony/issues/75' },
  { number: 76, title: 'Simplify archive wrap-up progress', state: 'OPEN', type: 'task', url: 'https://github.com/org/solony/issues/76' },
  { number: 15, title: 'Portfolio prototype', state: 'CLOSED', type: 'feature', url: 'https://github.com/org/solony/issues/15' }
];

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
      const tagRe = /<(input|select|textarea|div|span|option)\b([^>]*)>/gi;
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
        if (el.tagName === 'INPUT' && el.id) {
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
// 1. Core Multi-Issue Persistence & Worker Launch
// ===========================================================================

test('updateSessionInline, elevateSession & getWorkspaceBoardState (#74) - Happy Path & Failure Paths: persists multi-issue links and rolls up across all attached issues', () => {
  const root = mkdtempSync(join(tmpdir(), 'solony-r36-core-'));
  try {
    initWorkspace(root, { workspaceId: 'solony-r36', name: 'Solony R36', description: '' });
    writeFileSync(
      join(root, '.solony', 'issues.json'),
      JSON.stringify([
        { number: 72, title: 'Card Minimize', state: 'OPEN', labels: ['enhancement'] },
        { number: 74, title: 'Chip Picker', state: 'OPEN', labels: ['bug'] }
      ])
    );

    writeScratchSession(root, {
      conversationId: 'conv-multi-iss',
      git: { branch: 'feat/issue-74-multi', uncommittedFiles: 0 }
    });

    const elevated = elevateSession(root, 'conv-multi-iss', {
      title: 'Unified Modal Overhaul',
      issues: ['#74', '#72'],
      progress: { percent: 50, status: 'IN_PROGRESS', source: 'USER_MANUAL', updatedAtMs: Date.now() }
    });
    assert.equal(elevated.issue, '#72');
    assert.deepEqual(elevated.issues, ['#72', '#74']);

    const board = getWorkspaceBoardState(root);
    const atomic = board.atomicProjects.find((a) => a.conversationId === 'conv-multi-iss');
    assert.ok(atomic);
    assert.deepEqual(atomic.issues, ['#72', '#74']);

    // Clear issues cleanly
    const cleared = updateSessionInline(root, 'conv-multi-iss', { issues: [] });
    assert.equal(cleared.issue, null);
    assert.deepEqual(cleared.issues, []);

    // Failure paths
    assert.throws(() => updateSessionInline(root, 'conv-multi-iss', { issues: {} }), {
      name: 'TypeError',
      message: /CRITICAL: issues/
    });
    assert.throws(() => elevateSession(root, 'conv-multi-iss', { issues: ['bad-ref'] }), {
      name: 'Error',
      message: /CRITICAL: Invalid GitHub issue reference/
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('formatWorkerSessionTitle, prepareWorkerLaunch & buildLaunchRequestSignature (#75) - Happy Path & Failure Paths: multi-issue tags and issuesExplicit', () => {
  const root = mkdtempSync(join(tmpdir(), 'solony-r36-launch-'));
  try {
    mkdirSync(join(root, '.solony'), { recursive: true });
    writeFileSync(join(root, '.solony', 'workspace.json'), JSON.stringify({ workspaceId: 'ws', name: 'WS' }));

    const formatted = formatWorkerSessionTitle({
      title: '[#74] Redesign Modals',
      issues: ['#74', '#75']
    });
    assert.equal(formatted, '[#74][#75] Redesign Modals');

    const prepMulti = prepareWorkerLaunch(root, {
      title: 'Redesign Modals',
      issues: ['#74', '#75'],
      branchStrategy: 'current_branch',
      model: 'gemini-4-carbon-medium'
    });
    assert.deepEqual(prepMulti.launchConfig.issues, ['#74', '#75']);
    assert.match(prepMulti.prompt, /GitHub Issues \[#74\] \[#75\] Redesign Modals/);

    const prepExplicitEmpty = prepareWorkerLaunch(root, {
      title: 'Redesign Modals Without Issues',
      issues: [],
      issuesExplicit: true,
      branchStrategy: 'current_branch'
    });
    assert.deepEqual(prepExplicitEmpty.launchConfig.issues, []);
    assert.equal(prepExplicitEmpty.launchConfig.issuesExplicit, true);

    const sig1 = buildLaunchRequestSignature(root, { title: 'Work', issues: ['#74', '#75'] });
    const sig2 = buildLaunchRequestSignature(root, { title: 'Work', issues: ['#74'] });
    assert.notEqual(sig1, sig2);

    // Failure paths
    assert.throws(() => prepareWorkerLaunch(root, { title: 'Work', issuesExplicit: 'yes' }), {
      name: 'TypeError',
      message: /CRITICAL: options\.issuesExplicit must be a boolean/
    });
    assert.throws(() => formatWorkerSessionTitle({ title: 'Work', issues: ['bad-token'] }), {
      name: 'Error',
      message: /CRITICAL: Invalid GitHub issue reference/
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ===========================================================================
// 2. Card Footer Multi-Issue Chip Rendering (`chip-popovers.js` & `cards.js`)
// ===========================================================================

test('resolveSessionIssues & renderSessionCard (#74) - Happy Path & Failure Paths: renders #74 (+1) issue chip and strips issue brackets', () => {
  assert.deepEqual(resolveSessionIssues({ issue: '#74', issues: ['#74', '#75'] }), ['#74', '#75']);
  assert.deepEqual(resolveSessionIssues({ issue: '#74' }), ['#74']);
  assert.deepEqual(resolveSessionIssues({}), []);

  const cardHtml = renderSessionCard(
    {
      conversationId: 'conv-card-multi-iss',
      tier: 'ATOMIC',
      title: '[#74][#75] Modal Redesign',
      issues: ['#74', '#75'],
      progress: { percent: 45, status: 'IN_PROGRESS' }
    },
    false,
    { issues: SAMPLE_ISSUES, openGitDropdownId: 'issues:conv-card-multi-iss' }
  );
  assert.match(cardHtml, /<span>Modal Redesign<\/span>/);
  assert.match(cardHtml, /<span class="chip-label">#74, #75<\/span>/);

  // Failure paths
  assert.throws(() => resolveSessionIssues(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object/
  });
});

// ===========================================================================
// 3. Reusable SolonyChipPicker Unit & Interactive DOM Tests
// ===========================================================================

test('SolonyChipPicker catalog & search helpers - Happy Path & Failure Paths: filters by #number/title and supports direct #123 entry', () => {
  assert.deepEqual(parseDirectIssueToken('#123'), { id: '#123', number: 123 });
  assert.deepEqual(parseDirectIssueToken('GH-45'), { id: '#45', number: 45 });
  assert.deepEqual(parseDirectIssueToken('https://github.com/org/repo/issues/88'), { id: '#88', number: 88 });
  assert.equal(parseDirectIssueToken('modal redesign'), null);

  assert.deepEqual(normalizePickerValues('issues', ['#75', 74, 'GH-75']), ['#74', '#75']);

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
  assert.throws(() => normalizePickerValues('roadmap', []), TypeError);
  assert.throws(() => normalizePickerValues('issues', ['#0']), /CRITICAL: Invalid GitHub issue reference/);
  assert.throws(() => buildIssuePickerCatalog(null), TypeError);
  assert.throws(() => filterIssuePickerItems([], 'q', 'bad'), TypeError);
  assert.throws(() => renderSelectedChipsHtml('bad', []), TypeError);
  assert.throws(() => renderDropdownOptionsHtml('issues', 'bad'), TypeError);
  assert.throws(() => renderChipPickerHtml({ kind: 'issues', pickerId: '', valueInputId: 'x' }), TypeError);
  assert.throws(() => mountChipPicker(null, { kind: 'issues', pickerId: 'p', valueInputId: 'v' }), TypeError);
  assert.throws(() => mountChipPicker({ getElementById: () => null }, { kind: 'issues', pickerId: 'p', valueInputId: 'v', onChange: 'bad' }), TypeError);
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
      title: '[#74] Redesign Edit Worker Modal',
      issue: '#74',
      issues: ['#74'],
      progress: { percent: 35, reason: 'In progress' }
    },
    issues: SAMPLE_ISSUES,
    escapeHtml: (s) => String(s || ''),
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
  assert.equal(doc.bodyEl.innerHTML.includes(ISSUE_ICON), true);
  assert.equal(doc.getElementById('inp-ed-title').value, 'Redesign Edit Worker Modal');

  // Wait a tick for loadIssues hydration
  await new Promise((r) => setTimeout(r, 0));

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
  assert.equal(capturedCalls[0].body.issue, '#88');
  assert.deepEqual(capturedCalls[0].body.issues, ['#88', '#205']);
  assert.equal('roadmapItemId' in capturedCalls[0].body, false);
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
  assert.throws(() => buildEditSessionForm({ title: 'X', issue: '', progressPercent: 10, errorMessage: 99 }), {
    name: 'TypeError',
    message: /CRITICAL: params\.errorMessage must be a string/
  });
});

// ===========================================================================
// 5. Redesigned Launch Worker Session Modal (#75)
// ===========================================================================

test('Launch Worker Session modal (#75) - Happy Path & Failure Paths: sectioned layout, card icons, and multi-issue launch', async () => {
  const doc = createInteractiveModalHarness();
  const preparePayloads = [];
  let startedArgs = null;

  const confirmLaunch = promptLaunchWorkerSession({
    doc,
    issues: SAMPLE_ISSUES,
    availableModels: [{ id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' }],
    activeModelId: 'gemini-4-carbon-medium',
    preselectedIssues: ['#74', '#75'],
    preselectedTitle: 'Redesign Modals',
    escapeHtml: (s) => String(s || ''),
    apiCall: async (_url, _method, body) => {
      preparePayloads.push(body);
      return {
        launchId: 'lw-75-1',
        formattedTitle: '[#74][#75][#76] Redesign Modals',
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
  // Verifies sectioned order: Title at top -> Issues -> Git -> AI Model & Instructions
  const titleIdx = html.indexOf('id="inp-lw-title"');
  const issSecIdx = html.indexOf('section-issues');
  const gitSecIdx = html.indexOf('section-git');
  const aiSecIdx = html.indexOf('section-ai');
  assert.ok(titleIdx > 0 && issSecIdx > titleIdx && gitSecIdx > issSecIdx && aiSecIdx > gitSecIdx);
  assert.equal(html.includes('section-roadmap'), false);

  // Verifies matching worker-card icons across sections
  assert.equal(html.includes(ISSUE_ICON), true);
  assert.equal(html.includes(GIT_WORKTREE_SVG), true);
  assert.equal(html.includes(AI_MODEL_SVG), true);

  assert.deepEqual(confirmLaunch.pickers.issues.getSelected(), ['#74', '#75']);

  // Adding #76 merges into the issue picker
  confirmLaunch.pickers.issues.addValue('#76');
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
  assert.equal('milestoneId' in preparePayloads[0], false);
  assert.deepEqual(preparePayloads[0].issues, ['#74', '#75', '#76']);
  assert.equal(startedArgs.title, '[#74][#75][#76] Redesign Modals');

  // Removing all pre-populated issues explicitly sends issues: [] + issuesExplicit: true
  const clearedPayloads = [];
  const confirmClearedIssues = promptLaunchWorkerSession({
    doc,
    issues: SAMPLE_ISSUES,
    preselectedIssues: ['#74', '#75'],
    preselectedTitle: 'Redesign Modals Clean',
    escapeHtml: (s) => String(s || ''),
    apiCall: async (_url, _method, body) => {
      clearedPayloads.push(body);
      return { formattedTitle: 'Redesign Modals Clean', prompt: 'Start...' };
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
    issues: SAMPLE_ISSUES,
    preselectedIssue: '#74',
    escapeHtml: (s) => String(s || ''),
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
    issueCatalog: SAMPLE_ISSUES,
    progressPercent: 40
  });
  assert.doesNotMatch(editHtml, /modal-section-card/);
  assert.doesNotMatch(editHtml, /section-roadmap/);
  assert.match(editHtml, /class="modal-section section-issues"/);
  assert.match(editHtml, /class="modal-section-header tone-issues"/);

  const launchHtml = buildLaunchWorkerForm({
    title: 'Launch Flat Sections',
    issues: ['#81'],
    issueCatalog: SAMPLE_ISSUES,
    availableModels: [{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }]
  });
  assert.doesNotMatch(launchHtml, /modal-section-card/);
  assert.doesNotMatch(launchHtml, /section-roadmap/);
  assert.match(launchHtml, /class="modal-section section-issues"/);
  assert.match(launchHtml, /class="modal-section section-git"/);
  assert.match(launchHtml, /class="modal-section section-ai"/);
  assert.match(launchHtml, /class="modal-section-header tone-git"/);
  assert.match(launchHtml, /class="modal-section-header tone-ai"/);
});

test('R55 (#88) Launch Worker modal: Execution Mode lives in AI Model & Instructions 2-col grid, not Git section', () => {
  const html = buildLaunchWorkerForm({
    title: 'Launch R55 Modal',
    issues: ['#88'],
    issueCatalog: SAMPLE_ISSUES,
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

test('Launch Worker branch strategy helpers & live UI (#164) - Happy Path: formats active branch, deterministic worktree slug, monospace preview, and updates live', async () => {
  // 1. Deterministic worktree slug computation
  assert.equal(
    computeIsolatedWorktreeSlug({ issues: ['#209'], title: 'Update UI' }),
    'issue-209-update-ui'
  );
  assert.equal(
    computeIsolatedWorktreeSlug({ bundle: 'ui-polish', issues: ['#209', '#210'], title: 'Polish modals' }),
    'bundle-ui-polish-polish-modals'
  );
  assert.equal(
    computeIsolatedWorktreeSlug({ issues: [], title: '' }),
    'worker'
  );

  // 2. Option label formatting with active branch and detached/missing fallback (deduplicated isolated label)
  const withBranch = formatBranchStrategyOptionLabels({
    currentBranch: 'main',
    worktreeSlug: 'issue-209-update-ui'
  });
  assert.equal(withBranch.isolatedLabel, 'Dedicated Worktree (Isolated Branch)');
  assert.equal(withBranch.currentLabel, 'Current Branch · main (In-place)');
  assert.equal(withBranch.customLabel, 'Custom Feature Branch');

  const detached = formatBranchStrategyOptionLabels({
    currentBranch: null,
    worktreeSlug: 'worker'
  });
  assert.equal(detached.currentLabel, 'Current Branch (In-place)');

  const headLiteral = formatBranchStrategyOptionLabels({
    currentBranch: 'HEAD',
    worktreeSlug: 'worker'
  });
  assert.equal(headLiteral.currentLabel, 'Current Branch (In-place)');

  // 3. Monospace preview HTML across strategies
  const wtPreview = buildBranchStrategyPreviewHtml({
    branchStrategy: 'isolated_worktree',
    currentBranch: 'main',
    worktreeSlug: 'issue-209-update-ui'
  });
  assert.match(wtPreview, /<code title="\.solony\/worktrees\/issue-209-update-ui">feat\/issue-209-update-ui<\/code>/);
  assert.doesNotMatch(wtPreview, /<code>\.solony\/worktrees\/issue-209-update-ui<\/code>/);

  const curPreview = buildBranchStrategyPreviewHtml({
    branchStrategy: 'current_branch',
    currentBranch: 'main'
  });
  assert.match(curPreview, /<code>main<\/code>/);
  assert.match(curPreview, /In-place/);

  const detachedPreview = buildBranchStrategyPreviewHtml({
    branchStrategy: 'current_branch',
    currentBranch: null
  });
  assert.match(detachedPreview, /Detached HEAD \/ unknown \(In-place\)/);

  const customPreview = buildBranchStrategyPreviewHtml({
    branchStrategy: 'custom_branch',
    customBranch: 'feat/My Custom!'
  });
  assert.match(customPreview, /<code title="\.solony\/worktrees\/feat-my-custom">feat\/My Custom!<\/code>/);
  assert.doesNotMatch(customPreview, /<code>\.solony\/worktrees\/feat-my-custom<\/code>/);

  // 4. buildLaunchWorkerForm renders option labels & #lw-branch-preview
  const formHtml = buildLaunchWorkerForm({
    title: 'Update UI',
    issues: ['#209'],
    currentBranch: 'main',
    issueCatalog: SAMPLE_ISSUES,
    availableModels: [{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }]
  });
  assert.match(formHtml, /Dedicated Worktree \(Isolated Branch\)/);
  assert.doesNotMatch(formHtml, /Dedicated Worktree · issue-209-update-ui/);
  assert.match(formHtml, /Current Branch · main \(In-place\)/);
  assert.match(formHtml, /id="lw-branch-preview"/);
  assert.match(formHtml, /<code title="\.solony\/worktrees\/issue-209-update-ui">feat\/issue-209-update-ui<\/code>/);

  // 5. promptLaunchWorkerSession updates option & preview live on title/strategy/customBranch edits
  const doc = createInteractiveModalHarness();
  promptLaunchWorkerSession({
    doc,
    issues: SAMPLE_ISSUES,
    currentBranch: 'develop',
    preselectedIssues: ['#75'],
    preselectedTitle: 'Initial Focus',
    availableModels: [{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }],
    apiCall: async () => ({})
  });

  const optIso = doc.getElementById('opt-lw-isolated-worktree');
  const previewEl = doc.getElementById('lw-branch-preview');
  const titleEl = doc.getElementById('inp-lw-title');
  const stratEl = doc.getElementById('inp-lw-branch-strategy');
  const customEl = doc.getElementById('inp-lw-custom-branch');

  assert.equal(optIso.textContent, 'Dedicated Worktree (Isolated Branch)');
  assert.match(previewEl.innerHTML, /<code title="\.solony\/worktrees\/issue-75-initial-focus">feat\/issue-75-initial-focus<\/code>/);

  // Simulate title edit
  titleEl.value = 'Renamed Title';
  titleEl.oninput();
  assert.equal(optIso.textContent, 'Dedicated Worktree (Isolated Branch)');
  assert.match(previewEl.innerHTML, /<code title="\.solony\/worktrees\/issue-75-renamed-title">feat\/issue-75-renamed-title<\/code>/);

  // Simulate switching to current_branch
  stratEl.value = 'current_branch';
  stratEl.onchange();
  assert.match(previewEl.innerHTML, /<code>develop<\/code>/);

  // Simulate switching to custom_branch and typing branch name
  stratEl.value = 'custom_branch';
  stratEl.onchange();
  assert.match(previewEl.innerHTML, /Enter custom branch name below/);
  customEl.value = 'feat/custom-test';
  customEl.oninput();
  assert.match(previewEl.innerHTML, /<code title="\.solony\/worktrees\/feat-custom-test">feat\/custom-test<\/code>/);

  // 6. getWorkspaceBoardState exposes workspace.currentBranch
  const tmpWs = mkdtempSync(join(tmpdir(), 'solony-ws-branch-'));
  try {
    initWorkspace(tmpWs, { workspaceId: 'branch-test', name: 'Branch Test', description: '' });
    mkdirSync(join(tmpWs, '.git'), { recursive: true });
    writeFileSync(join(tmpWs, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
    const board = getWorkspaceBoardState(tmpWs, { hydration: 'background' });
    assert.equal(board.workspace.currentBranch, 'main');
  } finally {
    try {
      rmSync(tmpWs, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
      // Best-effort cleanup on Windows when background hydration holds a transient handle
    }
  }
});

test('Launch Worker branch strategy helpers (#164) - Failure Paths: invalid inputs throw TypeError with CRITICAL prefix', () => {
  assert.throws(() => computeIsolatedWorktreeSlug(null), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null object\./
  });
  assert.throws(() => formatBranchStrategyOptionLabels([]), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null object\./
  });
  assert.throws(() => buildBranchStrategyPreviewHtml('bad'), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null object\./
  });
  assert.throws(() => buildLaunchWorkerForm({ title: 'Ok', currentBranch: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: params\.currentBranch must be a string or null when provided\./
  });
  const doc = createInteractiveModalHarness();
  assert.throws(() => promptLaunchWorkerSession({ doc, issues: [], currentBranch: 42 }), {
    name: 'TypeError',
    message: /CRITICAL: ctx\.currentBranch must be a string or null when provided\./
  });
});

test('Portfolio currentBranch rollup & resolveWorkspaceLaunchTarget (#167) - Happy Path & Failure Paths', () => {
  // 1. Happy Path: getProgramPortfolioState exposes currentBranch on workspace rollups
  const tmpRoot = mkdtempSync(join(tmpdir(), 'solony-portfolio-branch-'));
  try {
    const programDir = join(tmpRoot, 'hq');
    const wsAlphaDir = join(tmpRoot, 'alpha');
    const wsMissingDir = join(tmpRoot, 'missing');
    mkdirSync(programDir, { recursive: true });
    mkdirSync(wsAlphaDir, { recursive: true });
    mkdirSync(wsMissingDir, { recursive: true });

    initProgram(programDir, { programId: 'hq', name: 'HQ', objective: 'Test' });
    initWorkspace(wsAlphaDir, { workspaceId: 'alpha', name: 'Alpha', description: '' });
    initWorkspace(wsMissingDir, { workspaceId: 'missing', name: 'Missing', description: '' });
    mkdirSync(join(wsAlphaDir, '.git'), { recursive: true });
    writeFileSync(join(wsAlphaDir, '.git', 'HEAD'), 'ref: refs/heads/develop\n', 'utf8');

    enrollWorkspaceInProgram(programDir, { workspaceId: 'alpha', name: 'Alpha', path: wsAlphaDir });
    enrollWorkspaceInProgram(programDir, { workspaceId: 'missing', name: 'Missing', path: wsMissingDir });
    rmSync(wsMissingDir, { recursive: true, force: true });

    const portfolio = getProgramPortfolioState(programDir, { hydration: 'background' });
    const alphaRollup = portfolio.workspaces.find((w) => w.workspaceId === 'alpha');
    const missingRollup = portfolio.workspaces.find((w) => w.workspaceId === 'missing');
    assert.equal(alphaRollup.currentBranch, 'develop');
    assert.equal(missingRollup.currentBranch, null);

    // 2. Happy Path: resolveWorkspaceLaunchTarget resolves currentBranch in PROGRAM and WORKSPACE modes
    const resolvedByPath = resolveWorkspaceLaunchTarget(portfolio, alphaRollup.path);
    assert.equal(resolvedByPath.mode, 'PROGRAM');
    assert.equal(resolvedByPath.currentBranch, 'develop');
    assert.equal(resolvedByPath.workspacePath, alphaRollup.path);

    const resolvedFallback = resolveWorkspaceLaunchTarget(portfolio, null);
    assert.equal(resolvedFallback.mode, 'PROGRAM');
    assert.equal(resolvedFallback.currentBranch, 'develop');

    const resolvedWs = resolveWorkspaceLaunchTarget({
      mode: 'WORKSPACE',
      canonicalRoot: '/tmp/ws',
      workspace: { currentBranch: 'main', defaultBranchStrategy: 'current_branch' }
    });
    assert.equal(resolvedWs.mode, 'WORKSPACE');
    assert.equal(resolvedWs.currentBranch, 'main');
    assert.equal(resolvedWs.defaultBranchStrategy, 'current_branch');
  } finally {
    try {
      rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
      // Best-effort cleanup on Windows when background hydration holds a transient handle
    }
  }

  // 3. Failure Paths: invalid state or workspacePath throws TypeError with CRITICAL prefix
  assert.throws(() => resolveWorkspaceLaunchTarget(null), {
    name: 'TypeError',
    message: /CRITICAL: state must be a non-null object\./
  });
  assert.throws(() => resolveWorkspaceLaunchTarget({ mode: 'PROGRAM' }, 123), {
    name: 'TypeError',
    message: /CRITICAL: workspacePath must be a string or null when provided\./
  });
});
