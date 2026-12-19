import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/modals.js';

import {
  DEFAULT_AGY_MODELS,
  categorizeIssue,
  clearGitHubIssuesCache,
  enrichIssuesWithSessions,
  evaluateAutoElevation,
  extractInlineBundleTag,
  formatWorkerSessionTitle,
  getWorkspaceBoardState,
  initWorkspace,
  parseIssueWorkerLabels,
  prepareWorkerLaunch,
  prepareWorkerLaunchAsync,
  rankIssueModelComplexity,
  resolveModelIdForTag,
  sortIssuesByWave as coreSortIssuesByWave,
  stripLauncherMetadataTags,
  summarizeIssueBundles,
  waitForHydrationIdle
} from '../src/core/solony-core.mjs';

const { buildIssuePickerCatalog } = globalThis.SolonyChipPicker;
const {
  resolveInitialIssuesSortMode,
  persistIssuesSortMode,
  resolveInitialIssuesSectionState,
  persistIssuesSectionState,
  renderIssuesSortSelect,
  resolveEffectiveIssueWave,
  resolveEffectiveIssueRecommendedModel,
  resolveEffectiveIssueBundle,
  resolveEffectiveIssuePriority,
  renderIssuePriorityBadge,
  renderIssuePriorityPicker,
  buildIssueModelPickerOptions,
  renderIssueModelPicker,
  sortIssuesByWave,
  groupOpenIssuesIntoBundles,
  groupOpenIssuesByWave,
  ISSUE_VISUAL_STATUSES,
  resolveIssueVisualStatus,
  renderIssueStatusIconSvg,
  renderIssueStatusPicker,
  renderIssueRow,
  renderIssueBundleRow,
  renderIssueProgressRing,
  buildActiveWorkerSparkleTooltip,
  renderActiveWorkerButton,
  renderRecommendedModelIcon,
  renderIssuesWaveSubsection,
  renderIssuesSection,
  renderWorkspaceTabs,
  renderWorkspaceTabPanel,
  resolveEntryClosedAtMsUi,
  sortClosedIssuesDesc,
  resolveClosedIssueRecencyBucket,
  groupClosedIssuesByRecency
} = globalThis.SolonyCards;
const {
  resolveModelIdForTag: uiResolveModelIdForTag,
  resolveRecommendedModelDetailsForIssues,
  resolveRecommendedModelForIssues,
  resolveRecommendedExecutionModeForIssues,
  computeModelRecommendationBadgeState,
  buildLaunchWorkerForm,
  promptLaunchWorkerSession
} = globalThis.SolonyModals;

function createMockStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); }
  };
}

function createModalDomHarness() {
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...cls) => cls.forEach((c) => set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c)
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
        for (const m of htmlState.matchAll(/<button[^>]*data-chip-remove="([^"]+)"[^>]*>/g)) {
          const val = m[1];
          childButtons.push({
            attr: 'data-chip-remove',
            val,
            onclick: null,
            getAttribute: (name) => (name === 'data-chip-remove' ? val : null)
          });
        }
        for (const m of htmlState.matchAll(/<button[^>]*data-picker-option="([^"]+)"[^>]*>/g)) {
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
        let initialVal = valMatch ? valMatch[1] : '';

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
          title: '',
          disabled: /\bdisabled\b/.test(attrs),
          style: { display: '' },
          classList: makeClassList(clsList),
          attributes: new Map(),
          setAttribute(k, v) { this.attributes.set(k, String(v)); },
          removeAttribute(k) { this.attributes.delete(k); },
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
        }
        if (id.startsWith('picker-')) {
          el.querySelector = () => ({ onclick: null });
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

  return {
    elements,
    bodyEl,
    getElementById: (id) => elements.get(id) || null,
    querySelector: (sel) => (sel === '.modal-card' ? cardEl : { focus: () => {} }),
    querySelectorAll: () => []
  };
}

// ===========================================================================
// 1. Structured GitHub Label Parsing & Hierarchical Sub-Issues (`github-issues.mjs`)
// ===========================================================================

test('parseIssueWorkerLabels (R66 / #108, #114) - Happy Path: extracts model:*, wave:*, mode:*, and bundle:* labels cleanly', () => {
  const parsed = parseIssueWorkerLabels([
    { name: 'Enhancement' },
    'model:gemini_neon_medium',
    'wave:2a',
    'mode:plan',
    'bundle:When-UI',
    { name: 'UI-Polish' },
    'model:...',
    'wave:invalid wave!',
    'bundle:invalid slug!'
  ]);
  assert.deepEqual(parsed, {
    recommendedModel: 'gemini_neon_medium',
    wave: '2a',
    executionMode: 'plan',
    bundle: 'when-ui',
    priority: null,
    displayLabels: ['enhancement', 'ui-polish']
  });

  const execAlias = parseIssueWorkerLabels(['bug', 'exec:/boost', 'model:Carbon']);
  assert.deepEqual(execAlias, {
    recommendedModel: 'carbon',
    wave: null,
    executionMode: 'boost',
    bundle: null,
    priority: null,
    displayLabels: ['bug']
  });
});

test('parseIssueWorkerLabels (R66 / #108) - Failure Path 1 & 2: non-array labels or invalid label item throws TypeError', () => {
  assert.throws(() => parseIssueWorkerLabels(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: labels must be an Array\./
  });
  assert.throws(() => parseIssueWorkerLabels(/** @type {any} */ ('model:carbon')), {
    name: 'TypeError',
    message: /CRITICAL: labels must be an Array\./
  });
  assert.throws(() => parseIssueWorkerLabels(/** @type {any} */ (['bug', 42])), {
    name: 'TypeError',
    message: /CRITICAL: labels\[1\] must be a string or an object with a string name\./
  });
});

test('categorizeIssue (R66 / #108) - Happy Path: parses structured labels without false bug categorization and normalizes nested subIssues', () => {
  const parent = categorizeIssue({
    number: 108,
    title: 'Add Issues tab',
    state: 'OPEN',
    labels: [{ name: 'enhancement' }, { name: 'model:gemini_neon_medium' }, { name: 'wave:1' }, { name: 'mode:plan' }],
    subIssues: [
      { number: 109, title: 'Core label parser', state: 'CLOSED', labels: ['model:hydrogen'] },
      {
        number: 110,
        title: 'UI tab panel',
        state: 'OPEN',
        labels: ['model:fix'],
        subIssues: [
          { number: 111, title: 'Nested grandchild sub-issue', state: 'CLOSED', labels: [] }
        ]
      }
    ]
  });

  assert.equal(parent.type, 'feature');
  assert.equal(parent.recommendedModel, 'gemini_neon_medium');
  assert.equal(parent.wave, '1');
  assert.equal(parent.executionMode, 'plan');
  assert.deepEqual(parent.displayLabels, ['enhancement']);
  assert.equal(parent.parentIssueNumber, null);
  assert.equal(parent.subIssues.length, 2);
  assert.deepEqual(parent.subIssuesSummary, { total: 2, completed: 1, percent: 50 });

  // Verify `model:fix` directive label did NOT mis-categorize #110 as a bug
  assert.equal(parent.subIssues[1].type, 'task');
  assert.equal(parent.subIssues[1].parentIssueNumber, 108);
  assert.equal(parent.subIssues[1].subIssues[0].parentIssueNumber, 110);
  assert.deepEqual(parent.subIssues[1].subIssuesSummary, { total: 1, completed: 1, percent: 100 });
});

test('enrichIssuesWithSessions & getWorkspaceBoardState (R66 / #108) - Happy Path: correlates active workers and progress rollups', async () => {
  clearGitHubIssuesCache();
  const tmp = mkdtempSync(join(tmpdir(), 'solony-r66-board-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmp, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmp, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmp, stdio: 'ignore' });
    writeFileSync(join(tmp, 'README.md'), '# R66 Test\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmp, stdio: 'ignore' });

    initWorkspace(tmp, { workspaceId: 'r66-ws', name: 'R66 Workspace', description: '' });
    writeFileSync(
      join(tmp, '.solony', 'issues.json'),
      JSON.stringify([
        {
          number: 108,
          title: 'Add Issues tab',
          state: 'OPEN',
          labels: ['enhancement', 'model:carbon', 'wave:1']
        },
        {
          number: 109,
          title: 'Closed bug issue',
          state: 'CLOSED',
          labels: ['bug']
        }
      ]),
      'utf8'
    );
    mkdirSync(join(tmp, '.solony', 'sessions'), { recursive: true });
    writeFileSync(
      join(tmp, '.solony', 'sessions', 'conv-r66.json'),
      JSON.stringify({
        conversationId: 'conv-r66',
        tier: 'ATOMIC',
        title: 'Issues Tab Worker',
        issue: '#108',
        issues: ['#108'],
        isWorking: true,
        progress: { percent: 60, status: 'IN_PROGRESS', source: 'AGENT_MCP' },
        git: { branch: 'feat/issue-108', uncommittedFiles: 0 },
        updatedAt: new Date().toISOString()
      }),
      'utf8'
    );

    const board = getWorkspaceBoardState(tmp, { hydration: 'sync' });
    const iss108 = board.workspace.issues.find((i) => i.number === 108);
    const iss109 = board.workspace.issues.find((i) => i.number === 109);

    assert.ok(iss108);
    assert.equal(iss108.recommendedModel, 'carbon');
    assert.equal(iss108.wave, '1');
    assert.equal(iss108.linkedCount, 1);
    assert.equal(iss108.isWorking, true);
    assert.equal(iss108.effectiveStatus, 'IN_PROGRESS');
    assert.equal(iss108.progress.percent, 60);
    assert.equal('linkedRoadmapIds' in iss108, false);

    assert.ok(iss109);
    assert.equal(iss109.effectiveStatus, 'CLOSED');
    assert.equal(iss109.progress.percent, 100);
  } finally {
    await waitForHydrationIdle();
    clearGitHubIssuesCache();
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('enrichIssuesWithSessions (R66 / #108) - Failure Path 1 & 2: invalid arguments throw TypeError with CRITICAL prefix', () => {
  assert.throws(() => enrichIssuesWithSessions(/** @type {any} */ (null), []), {
    name: 'TypeError',
    message: /CRITICAL: issues must be an Array\./
  });
  assert.throws(() => enrichIssuesWithSessions([], /** @type {any} */ ('bad')), {
    name: 'TypeError',
    message: /CRITICAL: atomicProjects must be an Array\./
  });
  assert.throws(() => enrichIssuesWithSessions([/** @type {any} */ (null)], []), {
    name: 'TypeError',
    message: /CRITICAL: issue entry must be a non-null plain object\./
  });
});

// ===========================================================================
// 2. Underscore Model Tag Resolution & Issue-Driven Worker Launch
// ===========================================================================

test('resolveModelIdForTag (R66 / #108) - Happy Path: resolves underscore GitHub label model tags identically in Core and UI', () => {
  const neonCatalog = [
    ...DEFAULT_AGY_MODELS,
    { id: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
    { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' }
  ];

  for (const [tag, expected] of [
    ['gemini_neon_medium', 'gemini-4-neon-medium'],
    ['neon', 'gemini-4-neon-medium'],
    ['neon_high', 'gemini-4-neon-high'],
    ['gemini_4_carbon_medium', 'gemini-4-carbon-medium'],
    ['hydrogen_high', 'gemini-4-hydrogen-high'],
    ['claude_opus_5_5_max', 'claude-opus-5-5-max'],
    ['orchestrator_argon', 'gemini-pro-orchestrator-argon'],
    ['gpt_oss', 'openai/gpt-oss-120b-maas']
  ]) {
    assert.equal(resolveModelIdForTag(tag, neonCatalog), expected, `Core failed for ${tag}`);
    assert.equal(uiResolveModelIdForTag(tag, neonCatalog), expected, `UI failed for ${tag}`);
  }
});

test('prepareWorkerLaunch, prepareWorkerLaunchAsync & evaluateAutoElevation (R66 / #108) - Happy Path: provisions issue-<N> worktrees and issue-driven prompts without roadmap milestones', async () => {
  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-r66-launch-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpRepo, stdio: 'ignore' });
    writeFileSync(join(tmpRepo, 'README.md'), '# Repo\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });

    const singleLaunch = prepareWorkerLaunch(tmpRepo, {
      issues: ['#108'],
      title: 'Add Issues tab directly from GitHub',
      executionMode: 'plan',
      model: 'gemini-4-carbon-medium',
      branchStrategy: 'isolated_worktree'
    });

    assert.equal(singleLaunch.formattedTitle, '[#108] Add Issues tab directly from GitHub');
    assert.match(singleLaunch.prompt, /^\/plan Start an Atomic Project addressing GitHub Issue \[#108\] Add Issues tab directly from GitHub\./);
    assert.match(singleLaunch.worktree.branchName, /^feat\/issue-108-add-issues-tab/);
    assert.equal(singleLaunch.worktree.isLinkedWorktree, true);
    assert.ok(existsSync(singleLaunch.worktree.worktreePath));
    assert.equal('milestoneId' in singleLaunch.launchConfig, false);
    assert.equal(singleLaunch.launchConfig.issue, '#108');
    assert.deepEqual(singleLaunch.launchConfig.issues, ['#108']);

    // Re-formatting prompt text does not duplicate prefix
    assert.equal(
      formatWorkerSessionTitle({ title: singleLaunch.prompt.split('\n')[0], issues: ['#108'] }),
      '[#108] Add Issues tab directly from GitHub.'
    );

    // Async multi-issue launch
    const multiLaunch = await prepareWorkerLaunchAsync(tmpRepo, {
      issues: ['#108', '#112'],
      title: 'Bundle multiple GitHub issues',
      branchStrategy: 'current_branch'
    });
    assert.equal(multiLaunch.formattedTitle, '[#108][#112] Bundle multiple GitHub issues');
    assert.match(multiLaunch.prompt, /^Start an Atomic Project addressing GitHub Issues \[#108\] \[#112\] Bundle multiple GitHub issues\./);

    // Auto-elevation recognizes GitHub Issue launch prompt even on main branch
    const elevated = evaluateAutoElevation({
      conversationId: 'conv-iss-108',
      tier: 'SCRATCH',
      firstPrompt: singleLaunch.prompt,
      git: { branch: 'main', uncommittedFiles: 0 }
    });
    assert.equal(elevated.tier, 'ATOMIC');
    assert.equal(elevated.elevationReason, 'github_issue_launch');
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

// ===========================================================================
// 3. Label-Based Modal Preselection (`chip-picker.js` & `modals.js`)
// ===========================================================================

test('resolveRecommendedModelDetailsForIssues, resolveRecommendedExecutionModeForIssues & promptLaunchWorkerSession (R66 / #108) - Happy Path', async () => {
  const neonModels = [
    ...DEFAULT_AGY_MODELS,
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' }
  ];
  const rawIssues = [
    {
      number: 108,
      title: 'Add Issues tab',
      state: 'OPEN',
      type: 'feature',
      labels: ['enhancement', 'model:gemini_neon_medium', 'mode:plan', 'wave:1']
    },
    {
      number: 109,
      title: 'Bug without model label',
      state: 'OPEN',
      type: 'bug',
      labels: ['bug']
    }
  ];

  const catalog = buildIssuePickerCatalog(rawIssues);
  assert.equal(catalog[0].recommendedModel, 'gemini_neon_medium');
  assert.equal(catalog[0].executionMode, 'plan');
  assert.equal(catalog[0].wave, '1');

  const details = resolveRecommendedModelDetailsForIssues(rawIssues, ['#108'], neonModels);
  assert.deepEqual(details, {
    sourceKind: 'issue',
    issueId: '#108',
    tag: 'gemini_neon_medium',
    modelId: 'gemini-4-neon-medium',
    modelLabel: 'Gemini Neon (Medium)'
  });
  assert.equal(resolveRecommendedModelForIssues(rawIssues, ['#108'], neonModels), 'gemini-4-neon-medium');
  assert.equal(resolveRecommendedExecutionModeForIssues(rawIssues, ['#108']), 'plan');

  const preselectedBadge = computeModelRecommendationBadgeState(details, 'gemini-4-neon-medium');
  assert.equal(preselectedBadge.mode, 'preselected');
  assert.equal(preselectedBadge.text, '⊙ From #108');
  assert.match(preselectedBadge.tooltip, /Preselected from #108 label model:gemini_neon_medium/);

  const overriddenBadge = computeModelRecommendationBadgeState(details, 'gemini-4-hydrogen-low');
  assert.equal(overriddenBadge.mode, 'overridden');
  assert.equal(overriddenBadge.text, '#108 recommends Gemini Neon (Medium)');

  // Launch modal opened from #108 preselects model + execution mode + badge and launches cleanly
  const doc = createModalDomHarness();
  let capturedPayload = null;
  const confirmFn = promptLaunchWorkerSession({
    doc,
    issues: rawIssues,
    availableModels: neonModels,
    activeModelId: 'gemini-4-hydrogen-medium',
    preselectedIssues: ['#108'],
    preselectedTitle: 'Add Issues tab',
    apiCall: async (_path, _method, body) => {
      capturedPayload = body;
      return {
        launchId: 'launch-108',
        prompt: 'Start an Atomic Project addressing GitHub Issue [#108] Add Issues tab.',
        formattedTitle: '[#108] Add Issues tab'
      };
    },
    startConversation: async () => ({ conversationId: 'conv-108' }),
    onCompleted: () => {}
  });

  assert.equal(doc.getElementById('inp-lw-model').value, 'gemini-4-neon-medium');
  assert.equal(doc.getElementById('inp-lw-mode').value, 'plan');
  assert.equal(doc.getElementById('lw-model-badge').textContent, '⊙ From #108');

  // Override manually and click badge to re-apply
  doc.getElementById('inp-lw-model').value = 'gemini-4-hydrogen-low';
  doc.getElementById('inp-lw-model').onchange();
  assert.equal(doc.getElementById('lw-model-badge').textContent, '#108 recommends Gemini Neon (Medium)');
  doc.getElementById('lw-model-badge').onclick();
  assert.equal(doc.getElementById('inp-lw-model').value, 'gemini-4-neon-medium');

  await confirmFn();
  assert.equal('milestoneId' in capturedPayload, false);
  assert.deepEqual(capturedPayload.issues, ['#108']);
  assert.equal(capturedPayload.model, 'gemini-4-neon-medium');
  assert.equal(capturedPayload.executionMode, 'plan');
});

test('resolveRecommendedModelDetailsForIssues & resolveRecommendedExecutionModeForIssues (R66 / #108) - Failure Path 1 & 2: strict input validation', () => {
  assert.throws(() => resolveRecommendedModelDetailsForIssues(/** @type {any} */ (null), ['#108']), {
    name: 'TypeError',
    message: /CRITICAL: issuesOrCatalog must be an Array\./
  });
  assert.throws(() => resolveRecommendedModelDetailsForIssues([], /** @type {any} */ ('#108')), {
    name: 'TypeError',
    message: /CRITICAL: issueRefs must be an Array\./
  });
  assert.throws(() => resolveRecommendedModelDetailsForIssues([], [], /** @type {any} */ ('models')), {
    name: 'TypeError',
    message: /CRITICAL: availableModels must be an Array when provided\./
  });
  assert.throws(() => resolveRecommendedExecutionModeForIssues(/** @type {any} */ (null), []), {
    name: 'TypeError',
    message: /CRITICAL: issuesOrCatalog must be an Array\./
  });
  assert.throws(() => resolveRecommendedExecutionModeForIssues([], /** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: issueRefs must be an Array\./
  });
});

// ===========================================================================
// 4. Issues Tab UI Rendering, Wave Grouping & Persistence (`cards.js`)
// ===========================================================================

test('Issues Tab UI (R66 / #108) - Happy Path: renders Issues tab, Open/Closed sections, wave subsections, model sparkle, active worker indicator, sub-issues, and persistence', () => {
  const storage = createMockStorage();
  assert.equal(resolveInitialIssuesSortMode(storage, 'solony'), 'default');
  assert.equal(persistIssuesSortMode(storage, 'wave', 'solony'), 'wave');
  assert.equal(resolveInitialIssuesSortMode(storage, 'solony'), 'wave');

  assert.deepEqual(resolveInitialIssuesSectionState(storage, 'solony'), { openExpanded: true, completedExpanded: false });
  persistIssuesSectionState(storage, { openExpanded: false, completedExpanded: true }, 'solony');
  assert.deepEqual(resolveInitialIssuesSectionState(storage, 'solony'), { openExpanded: false, completedExpanded: true });

  const tabsHtml = renderWorkspaceTabs('issues', {
    issuesCount: 3,
    workersCount: 2,
    hasActiveWorking: true
  });
  assert.match(tabsHtml, /class="tab-btn active"[^>]*data-tab="issues"/);
  assert.match(tabsHtml, /<span>Issues<\/span><span class="tab-count">3<\/span>/);

  const mockState = {
    availableModels: DEFAULT_AGY_MODELS,
    workspace: {
      name: 'Solony',
      repoWebUrl: 'https://github.com/lukasiewycz/solony',
      issues: [
        {
          number: 108,
          title: 'Add Issues tab',
          state: 'OPEN',
          type: 'feature',
          labels: ['enhancement', 'ui-ux', 'model:carbon', 'wave:1'],
          subIssues: [
            { number: 109, title: 'Sub-issue parser', state: 'CLOSED', type: 'task', labels: [] }
          ]
        },
        {
          number: 112,
          title: 'Fix race condition',
          state: 'OPEN',
          type: 'bug',
          labels: ['bug', 'wave:2', 'model:hydrogen-high']
        },
        {
          number: 95,
          title: 'Shipped issue',
          state: 'CLOSED',
          type: 'feature',
          labels: ['enhancement']
        }
      ]
    },
    atomicProjects: [
      {
        conversationId: 'conv-active-108',
        title: 'Worker on #108',
        issue: '#108',
        issues: ['#108'],
        isWorking: true,
        progress: { percent: 45 }
      }
    ],
    scratchSessions: []
  };

  const panelHtml = renderWorkspaceTabPanel(mockState, {
    activeTab: 'issues',
    scratchExpanded: false,
    issuesSortMode: 'wave',
    expandedIssues: new Set([108]),
    issuesSections: { openExpanded: true, completedExpanded: false }
  });

  assert.match(panelHtml, /id="tab-panel-issues"/);
  assert.doesNotMatch(panelHtml, /<h4 class="section-title">/);
  assert.match(panelHtml, /lukasiewycz\/solony/);
  // Open / In Progress is expanded with Wave 1 & Wave 2 subsections; Completed / Closed is collapsed
  assert.match(panelHtml, /data-toggle-issues-section="open"[^>]*aria-expanded="true"/);
  assert.match(panelHtml, /data-issues-section="wave-1"/);
  assert.match(panelHtml, /data-issues-section="wave-2"/);
  assert.match(panelHtml, /data-toggle-issues-section="completed"[^>]*aria-expanded="false"/);
  assert.match(panelHtml, /id="issues-list-completed" class="roadmap-subsections issues-subsections hidden"/);

  // Model sparkle tooltips resolved from active worker / GitHub labels (`model:carbon` & `model:hydrogen-high`)
  assert.match(panelHtml, /Model: Gemini Carbon \(Medium\)/);
  assert.match(panelHtml, /Recommended model: Gemini Hydrogen \(High\)/);

  // Type & custom label pills rendered without leaking `model:*` or `wave:*`
  assert.match(panelHtml, /issue-type-pill is-feature[^>]*>feature<\/span>/);
  assert.match(panelHtml, /issue-type-pill is-bug[^>]*>bug<\/span>/);
  assert.match(panelHtml, /issue-label-pill[^>]*>ui-ux<\/span>/);
  assert.doesNotMatch(panelHtml, /issue-label-pill[^>]*>model:/);
  assert.doesNotMatch(panelHtml, /issue-label-pill[^>]*>wave:/);

  // Active worker combines sparkle + circular progress ring into one button focusing Workers tab (no Linked: N or linear bar), while idle #112 keeps `+`
  assert.match(panelHtml, /class="active-worker-btn is-working" data-focus-worker="conv-active-108"/);
  assert.match(panelHtml, /class="active-worker-sparkle is-working"/);
  assert.match(panelHtml, /class="active-worker-ring" title="100%"/);
  assert.doesNotMatch(panelHtml, /Linked:\s*\d+/);
  assert.doesNotMatch(panelHtml, /roadmap-progress-wrap/);
  assert.match(panelHtml, /data-issue-row-number="109"/);
  assert.doesNotMatch(panelHtml, /data-new-sess-issue="108"/);
  assert.match(panelHtml, /data-new-sess-issue="112"/);
  assert.match(panelHtml, /data-issue-status-toggle="108"/);
  assert.match(panelHtml, /data-issue-visual-status="in_progress"/);

  // Direct helpers sanity check
  assert.equal(resolveEffectiveIssueWave({ labels: ['wave:3'] }), '3');
  assert.equal(resolveEffectiveIssueRecommendedModel({ labels: ['model:argon'] }), 'argon');
  assert.match(renderIssuesSortSelect('wave'), /value="wave" selected/);
});

test('Issues Tab UI helpers (R66 / #108) - Failure Path 1 & 2: strict input validation throws TypeError with CRITICAL prefix', () => {
  assert.throws(() => renderWorkspaceTabs('issues', { workersCount: 1, issuesCount: -2 }), {
    name: 'TypeError',
    message: /CRITICAL: counts\.issuesCount must be a non-negative number/
  });
  assert.throws(() => resolveInitialIssuesSortMode(/** @type {any} */ ('bad')), {
    name: 'TypeError',
    message: /CRITICAL: storage/
  });
  assert.throws(() => persistIssuesSortMode(null, 'invalid_mode'), {
    name: 'TypeError',
    message: /CRITICAL: sortMode must be one of/
  });
  assert.throws(() => resolveInitialIssuesSectionState(null, /** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: workspaceId/
  });
  assert.throws(() => persistIssuesSectionState(null, /** @type {any} */ ({ openExpanded: 'yes', completedExpanded: false })), {
    name: 'TypeError',
    message: /CRITICAL: sectionState\.openExpanded must be a boolean/
  });
  assert.throws(() => renderIssuesSortSelect(/** @type {any} */ (42)), {
    name: 'TypeError',
    message: /CRITICAL: currentSortMode/
  });
  assert.throws(() => sortIssuesByWave(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: issues must be an Array\./
  });
  assert.throws(() => sortIssuesByWave([/** @type {any} */ ('bad')]), {
    name: 'TypeError',
    message: /CRITICAL: issues\[0\] must be a non-null plain object\./
  });
  assert.throws(() => groupOpenIssuesByWave(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: openIssues must be an Array\./
  });
  assert.throws(() => groupOpenIssuesByWave([/** @type {any} */ (null)]), {
    name: 'TypeError',
    message: /CRITICAL: openIssues\[0\] must be a non-null plain object\./
  });
  assert.throws(() => renderIssueRow(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: issue must be a non-null plain object\./
  });
  assert.throws(() => renderIssueRow({ title: 'Missing number' }), {
    name: 'TypeError',
    message: /CRITICAL: issue\.number must be a positive integer\./
  });
  assert.throws(() => renderIssuesWaveSubsection(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: group must be a non-null plain object\./
  });
  assert.throws(() => renderIssuesWaveSubsection({ sectionKey: 'wave-1', title: 'Wave 1', items: /** @type {any} */ ('bad') }), {
    name: 'TypeError',
    message: /CRITICAL: group\.items must be an Array\./
  });
  assert.throws(() => renderIssuesSection(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });
  assert.throws(() => renderIssuesSection({ sectionKey: 'open', title: 'Open', items: [], isExpanded: /** @type {any} */ ('true') }), {
    name: 'TypeError',
    message: /CRITICAL: opts\.isExpanded must be a boolean\./
  });
  assert.throws(() => renderWorkspaceTabPanel({ workspace: {} }, { activeTab: 'issues', scratchExpanded: false, issuesSortMode: 'bad' }), {
    name: 'TypeError',
    message: /CRITICAL: viewOpts\.issuesSortMode/
  });
  assert.throws(() => renderWorkspaceTabPanel({ workspace: {} }, { activeTab: 'issues', scratchExpanded: false, issuesSections: /** @type {any} */ ([]) }), {
    name: 'TypeError',
    message: /CRITICAL: viewOpts\.issuesSections must be a non-null plain object\./
  });
});

test('Issues tab Refresh & worker launch URL wiring (#112) - Happy Path: apiCall joins query params safely and refresh passes workspacePath', async () => {
  const { readFileSync } = await import('node:fs');
  const appSource = readFileSync(new URL('../sidecars/solony-panel/ui/app.js', import.meta.url), 'utf8');
  assert.match(appSource, /appendWorkspaceQuery\(path, query\)/, 'apiCall must use appendWorkspaceQuery to avoid double-? URLs');
  assert.doesNotMatch(appSource, /fetchFn\(path \+ query, opts\)/, 'apiCall must not concatenate path + query directly');
  assert.match(appSource, /latestStateRequestSeq/, 'refresh() must guard against out-of-order state responses');
  assert.match(appSource, /refreshIssuesBtn\.onclick = async[\s\S]*workspacePath=\$\{encodeURIComponent\(targetWsPath\)\}[\s\S]*applyFreshIssuesToState\(currentState, null, freshIssues\)/);
});

// ===========================================================================
// 5. Issue Waves (`wave:<INTEGER>`) & Issue Bundling (`bundle:<slug>`) (#114)
// ===========================================================================

test('extractInlineBundleTag, rankIssueModelComplexity, coreSortIssuesByWave & summarizeIssueBundles (#114) - Happy Path', () => {
  const extracted = extractInlineBundleTag('Polish filter bar [bundle:when-ui] `[bundle:keep-code]`');
  assert.deepEqual(extracted, {
    cleanText: 'Polish filter bar `[bundle:keep-code]`',
    bundle: 'when-ui'
  });

  assert.ok(rankIssueModelComplexity('carbon') > rankIssueModelComplexity('neon'));
  assert.ok(rankIssueModelComplexity('neon') > rankIssueModelComplexity('hydrogen'));
  assert.ok(rankIssueModelComplexity('hydrogen-high') > rankIssueModelComplexity('hydrogen-low'));
  assert.equal(rankIssueModelComplexity(null), 0);

  const rawIssues = [
    { number: 130, title: 'Unwaved issue', state: 'OPEN', labels: ['model:hydrogen'] },
    { number: 121, title: 'When parser', state: 'OPEN', labels: ['wave:2', 'bundle:when-ui', 'model:hydrogen'] },
    { number: 122, title: 'When UI dropdown', state: 'OPEN', labels: ['wave:1', 'bundle:when-ui', 'model:carbon', 'mode:plan'] },
    { number: 120, title: 'Already closed member', state: 'CLOSED', labels: ['wave:1', 'bundle:when-ui', 'model:hydrogen'] }
  ];
  const sorted = coreSortIssuesByWave(rawIssues);
  assert.deepEqual(sorted.map((i) => i.number), [122, 121, 130, 120]);

  const summaries = summarizeIssueBundles(rawIssues);
  assert.equal(summaries.length, 1);
  assert.deepEqual(summaries[0], {
    bundle: 'when-ui',
    wave: '1',
    recommendedModel: 'carbon',
    executionMode: 'plan',
    openIssueNumbers: [121, 122],
    closedIssueNumbers: [120],
    issueNumbers: [120, 121, 122],
    total: 3,
    completed: 1
  });
});

test('extractInlineBundleTag, rankIssueModelComplexity, coreSortIssuesByWave & summarizeIssueBundles (#114) - Failure Paths', () => {
  assert.throws(() => extractInlineBundleTag(/** @type {any} */ (null)), /CRITICAL: rawText must be a string/);
  assert.throws(() => extractInlineBundleTag(/** @type {any} */ (42)), /CRITICAL: rawText must be a string/);

  assert.throws(() => rankIssueModelComplexity(/** @type {any} */ (123)), /CRITICAL: modelTag must be a string/);
  assert.throws(() => rankIssueModelComplexity(/** @type {any} */ ({})), /CRITICAL: modelTag must be a string/);

  assert.throws(() => coreSortIssuesByWave(/** @type {any} */ (null)), /CRITICAL: issues must be an Array/);
  assert.throws(() => coreSortIssuesByWave([/** @type {any} */ ('bad')]), /CRITICAL: issues\[0\] must be a non-null plain object/);

  assert.throws(() => summarizeIssueBundles(/** @type {any} */ ('bad')), /CRITICAL: issues must be an Array/);
  assert.throws(() => summarizeIssueBundles([/** @type {any} */ (null)]), /CRITICAL: issues\[0\] must be a non-null plain object/);
});

test('prepareWorkerLaunch bundle worktree & prompt context (#114) - Happy Path & Failure Paths', () => {
  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-114-bundle-launch-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpRepo, stdio: 'ignore' });
    writeFileSync(join(tmpRepo, 'README.md'), '# Repo\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });
    mkdirSync(join(tmpRepo, '.solony'), { recursive: true });
    writeFileSync(
      join(tmpRepo, '.solony', 'issues.json'),
      JSON.stringify([
        { number: 121, title: 'Fix when-clause parser', state: 'OPEN', labels: ['bundle:when-ui', 'wave:1', 'model:hydrogen'] },
        { number: 122, title: 'Add when-clause dropdown', state: 'OPEN', labels: ['bundle:when-ui', 'wave:1', 'model:carbon'] }
      ]),
      'utf8'
    );

    const bundleLaunch = prepareWorkerLaunch(tmpRepo, {
      issues: ['#121', '#122'],
      title: 'Bundle When UI (#121, #122)',
      model: 'gemini-4-carbon-medium',
      branchStrategy: 'isolated_worktree'
    });
    assert.equal(bundleLaunch.launchConfig.bundle, 'when-ui');
    assert.deepEqual(bundleLaunch.launchConfig.issues, ['#121', '#122']);
    assert.match(bundleLaunch.worktree.branchName, /^feat\/bundle-when-ui-/);
    assert.match(bundleLaunch.prompt, /^Start an Atomic Project addressing GitHub Issues \[#121\] \[#122\]/);
    assert.match(bundleLaunch.prompt, /\[Bundled Issues Context: bundle:when-ui — #121 \(Fix when-clause parser\); #122 \(Add when-clause dropdown\)/);
    assert.equal(stripLauncherMetadataTags(bundleLaunch.prompt.split('\n').slice(0, 2).join(' ')), 'Start an Atomic Project addressing GitHub Issues [#121] [#122] Bundle When UI (#121, #122).');

    // Failure Path 1 & 2: invalid options.bundle type or invalid slug
    assert.throws(
      () => prepareWorkerLaunch(tmpRepo, { title: 'Bad bundle', bundle: /** @type {any} */ (123) }),
      /CRITICAL: options\.bundle must be a string or null/
    );
    assert.throws(
      () => prepareWorkerLaunch(tmpRepo, { title: 'Bad bundle', bundle: 'invalid bundle!' }),
      /CRITICAL: options\.bundle 'invalid bundle!' has invalid syntax/
    );
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('Issues Tab Bundle Grouping & + Bundle Worker Launch (#114) - Happy Path & Failure Paths', async () => {
  const mockIssues = [
    {
      number: 121,
      title: 'Fix when-clause parser',
      state: 'OPEN',
      type: 'bug',
      labels: ['bug', 'bundle:when-ui', 'wave:2', 'model:hydrogen']
    },
    {
      number: 122,
      title: 'Add when-clause dropdown',
      state: 'OPEN',
      type: 'feature',
      labels: ['enhancement', 'bundle:when-ui', 'wave:1', 'model:carbon']
    },
    {
      number: 120,
      title: 'Shipped when-clause token',
      state: 'CLOSED',
      type: 'task',
      labels: ['bundle:when-ui']
    },
    {
      number: 125,
      title: 'Standalone wave 2 issue',
      state: 'OPEN',
      type: 'feature',
      labels: ['enhancement', 'wave:2', 'model:hydrogen']
    }
  ];

  assert.equal(resolveEffectiveIssueBundle(mockIssues[0]), 'when-ui');
  assert.equal(resolveEffectiveIssueBundle(null), null);

  const grouped = groupOpenIssuesIntoBundles(mockIssues.filter((i) => i.state === 'OPEN'), mockIssues);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].isBundleGroup, true);
  assert.equal(grouped[0].bundle, 'when-ui');
  assert.equal(grouped[0].wave, '1'); // earliest wave across open members (#122 has wave:1)
  assert.equal(grouped[0].recommendedModel, 'carbon'); // highest-complexity model (#122 has model:carbon)
  assert.deepEqual(grouped[0].openIssueNumbers, [121, 122]);
  assert.equal(grouped[0].completedCount, 1);
  assert.equal(grouped[0].totalCount, 3);

  const mockState = {
    availableModels: DEFAULT_AGY_MODELS,
    workspace: {
      name: 'Solony',
      repoWebUrl: 'https://github.com/lukasiewycz/solony',
      issues: mockIssues
    },
    atomicProjects: [],
    scratchSessions: []
  };

  // Always-expanded bundle row in Wave 1 without checkbox or collapse toggle (#116)
  const bundleHtml = renderWorkspaceTabPanel(mockState, {
    activeTab: 'issues',
    scratchExpanded: false,
    issuesSortMode: 'wave',
    issuesSections: { openExpanded: true, completedExpanded: true }
  });
  assert.doesNotMatch(bundleHtml, /<h4 class="section-title">/);
  assert.match(bundleHtml, /<span class="roadmap-section-title">Open \/ In Progress<\/span>\s*<span class="roadmap-section-count">\(3\)<\/span>/);
  assert.match(bundleHtml, /data-issue-bundle-group="when-ui"/);
  assert.match(bundleHtml, /bundle:when-ui/);
  assert.match(bundleHtml, /1\/3/);
  assert.match(bundleHtml, /Recommended model: Gemini Carbon \(Medium\)/);
  assert.match(bundleHtml, /data-new-sess-bundle="when-ui"[^>]*data-bundle-issues="121,122"/);
  assert.match(bundleHtml, /class="roadmap-sublist issue-bundle-sublist"/);
  assert.match(bundleHtml, /data-issue-row-number="121"/);
  assert.match(bundleHtml, /data-issue-row-number="122"/);
  assert.doesNotMatch(bundleHtml, /data-expand-bundle/);
  assert.doesNotMatch(bundleHtml, /issue-bundle-status/);
  const bundleHeaderMatch = bundleHtml.match(/<div class="roadmap-row issue-row issue-bundle-row"[\s\S]*?<div[^>]*class="roadmap-sublist issue-bundle-sublist"/);
  assert.ok(bundleHeaderMatch, 'Expected bundle header before sublist');
  assert.doesNotMatch(bundleHeaderMatch[0], /roadmap-chevron/);
  assert.doesNotMatch(bundleHeaderMatch[0], /roadmap-check/);

  // Clicking `+` on the bundle opens Launch Worker modal preselected with ['#121', '#122'], Carbon model, and bundle: 'when-ui'
  const doc = createModalDomHarness();
  let capturedPayload = null;
  const confirmFn = promptLaunchWorkerSession({
    doc,
    issues: mockIssues,
    availableModels: DEFAULT_AGY_MODELS,
    activeModelId: 'gemini-4-hydrogen-medium',
    preselectedIssues: ['#121', '#122'],
    preselectedBundle: 'when-ui',
    preselectedTitle: 'Bundle When UI (#121, #122)',
    apiCall: async (_path, _method, body) => {
      capturedPayload = body;
      return {
        launchId: 'launch-bundle-114',
        prompt: 'Start an Atomic Project addressing GitHub Issues [#121] [#122] Bundle When UI (#121, #122).',
        formattedTitle: '[#121][#122] Bundle When UI (#121, #122)'
      };
    },
    startConversation: async () => ({ conversationId: 'conv-bundle-114' }),
    onCompleted: () => {}
  });
  assert.equal(doc.getElementById('inp-lw-model').value, 'gemini-4-carbon-medium');
  assert.equal(doc.getElementById('lw-model-badge').textContent, '⊙ From #122');
  await confirmFn();
  assert.deepEqual(capturedPayload.issues, ['#121', '#122']);
  assert.equal(capturedPayload.bundle, 'when-ui');
  assert.equal(capturedPayload.model, 'gemini-4-carbon-medium');

  // Failure Paths for new UI bundle functions
  assert.throws(() => groupOpenIssuesIntoBundles(/** @type {any} */ (null)), /CRITICAL: openIssues must be an Array/);
  assert.throws(() => groupOpenIssuesIntoBundles([/** @type {any} */ ('bad')]), /CRITICAL: openIssues\[0\] must be a non-null plain object/);
  assert.throws(() => groupOpenIssuesIntoBundles([], /** @type {any} */ ('bad')), /CRITICAL: allIssues must be an Array/);
  assert.throws(() => renderIssueBundleRow(/** @type {any} */ (null)), /CRITICAL: bundleGroup must be a non-null plain object/);
  assert.throws(() => renderIssueBundleRow({ bundle: '', items: [{}] }), /CRITICAL: bundleGroup\.bundle must be a non-empty string/);
  assert.throws(() => renderIssueBundleRow({ bundle: 'when-ui', items: [] }), /CRITICAL: bundleGroup\.items must be a non-empty Array/);
  assert.throws(
    () => promptLaunchWorkerSession({ doc, issues: [], preselectedBundle: /** @type {any} */ (99), apiCall: async () => ({}) }),
    /CRITICAL: ctx\.preselectedBundle must be a string or null/
  );
});

test('Bundle UI (#116, #117): always expanded without checkbox/toggle and deduplicates Linked worker badge', () => {
  const sharedWorker = {
    conversationId: 'conv-bundle-worker-116',
    title: 'Bundle Bundle UI (#116, #117)',
    progress: { percent: 45, status: 'IN_PROGRESS' },
    isWorking: true
  };
  const bundledIssues = [
    {
      number: 116,
      title: 'Remove checkbox and collapse toggle from issue bundle rows',
      state: 'OPEN',
      type: 'bug',
      labels: ['bug', 'bundle:bundle-ui', 'wave:1', 'model:hydrogen'],
      activeAtomicProjects: [sharedWorker],
      isWorking: true,
      progress: { percent: 45 }
    },
    {
      number: 117,
      title: 'Deduplicate Linked worker badge on bundle header',
      state: 'OPEN',
      type: 'bug',
      labels: ['bug', 'bundle:bundle-ui', 'wave:1', 'model:hydrogen'],
      activeAtomicProjects: [sharedWorker],
      isWorking: true,
      progress: { percent: 45 }
    }
  ];

  const grouped = groupOpenIssuesIntoBundles(bundledIssues, bundledIssues);
  assert.equal(grouped.length, 1);
  const html = renderIssueBundleRow(grouped[0], { availableModels: DEFAULT_AGY_MODELS });

  // #116: Always expanded, no checkbox, no collapse toggle
  assert.match(html, /class="roadmap-sublist issue-bundle-sublist"/);
  assert.doesNotMatch(html, /data-expand-bundle/);
  assert.doesNotMatch(html, /issue-bundle-status/);

  // #117 / #123 / #124: Unified active-worker button (sparkle + progress ring) appears once on bundle header; no Linked: N or linear progress bars; child issues hide `+` with spacer
  const activeBtnMatches = html.match(/class="active-worker-btn/g) || [];
  assert.equal(activeBtnMatches.length, 1, `Expected 1 unified active-worker button on bundle header, got ${activeBtnMatches.length}`);
  const sublistStart = html.indexOf('class="roadmap-sublist issue-bundle-sublist"');
  assert.ok(sublistStart > 0);
  const headerHtml = html.slice(0, sublistStart);
  const memberHtml = html.slice(sublistStart);
  assert.match(headerHtml, /class="active-worker-btn is-working" data-focus-worker="conv-bundle-worker-116"/);
  assert.match(headerHtml, /class="active-worker-sparkle is-working"/);
  assert.match(headerHtml, /class="active-worker-ring" title="45%"/);
  assert.doesNotMatch(html, /Linked:/);
  assert.doesNotMatch(html, /roadmap-progress-wrap/);
  assert.doesNotMatch(memberHtml, /active-worker-btn/);
  assert.doesNotMatch(memberHtml, /data-new-sess-issue/);
  assert.match(memberHtml, /class="icon-btn-spacer"/);

  // Standalone issue row renders unified active-worker button, while insideBundle suppresses both `+` and ring with spacer
  assert.match(renderIssueRow(bundledIssues[0], { insideBundle: false }), /class="active-worker-btn/);
  assert.doesNotMatch(renderIssueRow(bundledIssues[0], { insideBundle: false }), /Linked:/);
  assert.match(renderIssueRow(bundledIssues[0], { insideBundle: true }), /class="icon-btn-spacer"/);
  assert.doesNotMatch(renderIssueRow(bundledIssues[0], { insideBundle: true }), /active-worker-btn|data-new-sess-issue/);

  // Failure paths
  assert.throws(() => renderIssueRow(bundledIssues[0], /** @type {any} */ ('bad-opts')), /CRITICAL: opts must be a non-null plain object/);
  assert.throws(() => renderIssueBundleRow(grouped[0], /** @type {any} */ ('bad-opts')), /CRITICAL: opts must be a non-null plain object/);
});

// ===========================================================================
// 6. Issue Priority Labels (`P0`–`P4`) & Skill Triage Rules (#118)
// ===========================================================================

test('Priority Parsing & Issues UI Badge Placement (#118) - Happy Path: parses P0-P4, strips from displayLabels, renders left of title', async () => {
  const { readFileSync } = await import('node:fs');

  // Core parser: parses P0-P4 (case-insensitive & priority: prefix), picks highest severity if multiple, strips from displayLabels
  const parsedP1 = parseIssueWorkerLabels(['bug', 'P1', 'model:neon', 'ui']);
  assert.equal(parsedP1.priority, 'P1');
  assert.deepEqual(parsedP1.displayLabels, ['bug', 'ui']);

  const parsedMulti = parseIssueWorkerLabels(['p3', 'priority:P0', 'enhancement']);
  assert.equal(parsedMulti.priority, 'P0');
  assert.deepEqual(parsedMulti.displayLabels, ['enhancement']);

  const parsedNone = parseIssueWorkerLabels(['bug', 'model:hydrogen']);
  assert.equal(parsedNone.priority, null);

  const cat = categorizeIssue({
    number: 118,
    title: 'Support P0-P4 priority labels',
    state: 'OPEN',
    labels: ['enhancement', 'P2', 'model:neon', 'ui-ux']
  });
  assert.equal(cat.priority, 'P2');
  assert.deepEqual(cat.displayLabels, ['enhancement', 'ui-ux']);
  assert.equal(cat.type, 'feature');

  // UI helpers
  assert.equal(resolveEffectiveIssuePriority(cat), 'P2');
  assert.equal(resolveEffectiveIssuePriority({ priority: 'p4', labels: [] }), 'P4');
  assert.equal(resolveEffectiveIssuePriority(null), null);
  assert.equal(renderIssuePriorityBadge(null), '');
  assert.equal(renderIssuePriorityBadge(''), '');
  assert.match(renderIssuePriorityBadge('P0'), /issue-priority-badge is-p0[^>]*data-issue-priority="P0"[^>]*>P0<\/span>/);

  // Badge placement in top-level row & sub-issue row: strictly between #N issue badge and .roadmap-title
  const rowHtml = renderIssueRow({
    ...cat,
    subIssues: [
      { number: 119, title: 'Critical sub-issue', state: 'OPEN', labels: ['bug', 'P0'] }
    ]
  }, {
    isExpanded: true,
    repoWebUrl: 'https://github.com/lukasiewycz/solony',
    availableModels: DEFAULT_AGY_MODELS
  });

  const numIdx = rowHtml.indexOf('#118</a>');
  const prioIdx = rowHtml.indexOf('data-issue-priority="P2"');
  const titleIdx = rowHtml.indexOf('<span class="roadmap-title" title="Support P0-P4 priority labels">');
  assert.ok(numIdx > -1 && prioIdx > -1 && titleIdx > -1, 'Expected #118 link, P2 badge, and title');
  assert.ok(numIdx < prioIdx && prioIdx < titleIdx, 'Priority badge must render between #N badge and issue title');
  assert.doesNotMatch(rowHtml, /issue-label-pill[^>]*>p2<\/span>/i, 'Priority label must not render twice as generic label pill');

  // Sub-issue placement check
  const subNumIdx = rowHtml.indexOf('#119</a>');
  const subPrioIdx = rowHtml.indexOf('data-issue-priority="P0"');
  const subTitleIdx = rowHtml.indexOf('<span class="roadmap-title" title="Critical sub-issue">');
  assert.ok(subNumIdx < subPrioIdx && subPrioIdx < subTitleIdx, 'Sub-issue priority badge must render between #N and title');

  // Stylesheet has distinct P0-P4 severity classes
  const css = readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  for (const cls of ['.issue-priority-badge.is-p0', '.issue-priority-badge.is-p1', '.issue-priority-badge.is-p2', '.issue-priority-badge.is-p3', '.issue-priority-badge.is-p4']) {
    assert.ok(css.includes(cls), `styles.css must define ${cls}`);
  }

  // Skill rules document default P2 priority and P3/P4 wave exclusion
  const skillMd = readFileSync(new URL('../skills/solony-manager/SKILL.md', import.meta.url), 'utf8');
  assert.match(skillMd, /default to `priority: "P2"`/i);
  assert.match(skillMd, /Ignore `P3` and `P4` issues by default when organizing issues into `wave:<N>`/i);
});

test('renderIssuePriorityBadge (#118) - Failure Path 1 & 2: non-string or out-of-range priority throws TypeError with CRITICAL prefix', () => {
  assert.throws(() => renderIssuePriorityBadge(/** @type {any} */ (1)), {
    name: 'TypeError',
    message: /CRITICAL: priority must be a string, null, or undefined\./
  });
  assert.throws(() => renderIssuePriorityBadge('P5'), {
    name: 'TypeError',
    message: /CRITICAL: priority 'P5' must be one of P0, P1, P2, P3, P4\./
  });
});

// ===========================================================================
// 7. AI Sparkle States, Circular Progress Ring & Linked Pill Removal (#123)
// ===========================================================================

test('Issues Tab AI Sparkle States & Circular Progress Ring (#123) - Happy Path & Failure Paths', async () => {
  const { readFileSync } = await import('node:fs');

  // 1. Default model sparkle (no model:<tag>) renders light-gray .is-default with "Default model" tooltip
  const defaultIdleHtml = renderIssueRow({
    number: 201,
    title: 'Untagged idle issue',
    state: 'OPEN',
    labels: ['enhancement']
  }, { availableModels: DEFAULT_AGY_MODELS });
  assert.match(defaultIdleHtml, /<span class="roadmap-model-icon is-default" title="Default model" aria-label="Default model">/);
  assert.match(defaultIdleHtml, /data-new-sess-issue="201"/);
  assert.doesNotMatch(defaultIdleHtml, /issue-progress-ring/);

  // 2. Idle issue with model:<tag> renders blue sparkle without .is-default or .is-working
  const taggedIdleHtml = renderIssueRow({
    number: 202,
    title: 'Tagged idle issue',
    state: 'OPEN',
    labels: ['model:carbon']
  }, { availableModels: DEFAULT_AGY_MODELS });
  assert.match(taggedIdleHtml, /<span class="roadmap-model-icon" title="Recommended model: Gemini Carbon \(Medium\)"/);
  assert.doesNotMatch(taggedIdleHtml, /is-default|is-working/);

  // 3. Active working issue combines stationary blinking green sparkle + circular progress ring into one unified button
  const activeHtml = renderIssueRow({
    number: 203,
    title: 'Active working issue',
    state: 'OPEN',
    labels: [],
    isWorking: true,
    progress: { percent: 65 },
    activeAtomicProjects: [
      {
        conversationId: 'conv-203',
        title: 'Worker #203',
        model: 'gemini-4-neon-medium',
        modelLabel: 'Gemini 4 Neon (Medium)',
        isWorking: true,
        progress: { percent: 65 }
      }
    ]
  }, { availableModels: DEFAULT_AGY_MODELS });
  assert.match(activeHtml, /<button type="button" class="active-worker-btn is-working" data-focus-worker="conv-203"/);
  assert.match(activeHtml, /<span class="active-worker-sparkle is-working" title="Model: Gemini 4 Neon \(Medium\)&#10;Session: Worker #203"|<span class="active-worker-sparkle is-working" title="Model: Gemini 4 Neon \(Medium\)\nSession: Worker #203"/);
  assert.match(activeHtml, /<span class="active-worker-ring" title="65%" aria-label="65%">/);
  assert.match(activeHtml, /<svg class="issue-progress-ring is-working" viewBox="0 0 24 24"/);
  assert.doesNotMatch(activeHtml, /<text|data-open-chat="conv-203"|data-new-sess-issue="203"|Linked:|roadmap-progress-wrap/);

  // 4. CSS defines light-gray .is-default, stationary opacity-only @keyframes solony-sparkle-opacity-blink, and .issue-progress-ring
  const css = readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  const blinkKeyframesBlock = css.match(/@keyframes solony-sparkle-opacity-blink\s*\{[\s\S]*?\r?\n\}/);
  assert.ok(blinkKeyframesBlock, 'Expected @keyframes solony-sparkle-opacity-blink');
  assert.match(blinkKeyframesBlock[0], /opacity:\s*1;[\s\S]*opacity:\s*0\.3[58];/);
  assert.doesNotMatch(blinkKeyframesBlock[0], /transform:/, 'Sparkle blink must be stationary (no transform)');
  assert.match(css, /\.roadmap-model-icon\.is-default\s*\{/);
  assert.match(css, /\.roadmap-model-icon\.is-working\s*\{[^}]*animation:\s*solony-sparkle-opacity-blink/s);
  assert.match(css, /\.issue-progress-ring-fill\s*\{/);
  assert.match(css, /\.icon-btn-spacer\s*\{/);

  // 5. Failure Paths: strict input validation on renderIssueProgressRing and renderRecommendedModelIcon
  assert.throws(() => renderIssueProgressRing(/** @type {any} */ ('50'), 'Worker (50%)'), {
    name: 'TypeError',
    message: /CRITICAL: percent must be a finite number\./
  });
  assert.throws(() => renderIssueProgressRing(50, ''), {
    name: 'TypeError',
    message: /CRITICAL: tooltip must be a non-empty string\./
  });
  assert.throws(() => renderRecommendedModelIcon('hydrogen', DEFAULT_AGY_MODELS, /** @type {any} */ ('bad-opts')), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });
});

// ===========================================================================
// 8. Unified Active-Worker Button (Spark AI + Progress Ring) & Focus (#124)
// ===========================================================================

test('Unified Active-Worker Button (#124) - Happy Path: combined button, split tooltips, backend model enrichment, and Workers-tab focus', async () => {
  const { readFileSync } = await import('node:fs');

  // 1. Backend enrichIssuesWithSessions preserves model & modelLabel on activeAtomicProjects
  const enriched = enrichIssuesWithSessions(
    [{ number: 124, title: 'Combine sparkle + ring', state: 'OPEN', labels: ['model:neon'] }],
    [
      {
        conversationId: 'conv-124',
        title: 'Combine active worker button',
        issue: '#124',
        issues: ['#124'],
        isWorking: true,
        model: 'gemini-4-neon-medium',
        modelLabel: 'Gemini 4 Neon (Medium)',
        progress: { percent: 72, source: 'AGENT_MCP' }
      }
    ]
  );
  assert.equal(enriched[0].activeAtomicProjects.length, 1);
  assert.equal(enriched[0].activeAtomicProjects[0].model, 'gemini-4-neon-medium');
  assert.equal(enriched[0].activeAtomicProjects[0].modelLabel, 'Gemini 4 Neon (Medium)');

  // 2. buildActiveWorkerSparkleTooltip resolves model + session title across explicit label, model id, fallback, and multi-worker
  const singleTooltip = buildActiveWorkerSparkleTooltip(enriched[0].activeAtomicProjects, {
    availableModels: DEFAULT_AGY_MODELS
  });
  assert.equal(singleTooltip, 'Model: Gemini 4 Neon (Medium)\nSession: Combine active worker button');

  const resolvedFromIdTooltip = buildActiveWorkerSparkleTooltip(
    [{ conversationId: 'conv-id', title: 'Fix cache', model: 'gemini-4-carbon-medium' }],
    { availableModels: DEFAULT_AGY_MODELS }
  );
  assert.equal(resolvedFromIdTooltip, 'Model: Gemini Carbon (Medium)\nSession: Fix cache');

  const fallbackTooltip = buildActiveWorkerSparkleTooltip(
    [{ conversationId: 'conv-fb', title: 'Fallback worker' }],
    { availableModels: DEFAULT_AGY_MODELS, recommendedModel: 'hydrogen' }
  );
  assert.equal(fallbackTooltip, 'Model: Gemini Hydrogen (Medium)\nSession: Fallback worker');

  const multiTooltip = buildActiveWorkerSparkleTooltip(
    [
      { conversationId: 'c1', title: 'Worker A', modelLabel: 'Gemini 4 Neon (Medium)' },
      { conversationId: 'c2', title: 'Worker B', modelLabel: 'Gemini 4 Carbon (Medium)' }
    ],
    { availableModels: DEFAULT_AGY_MODELS }
  );
  assert.match(multiTooltip, /Worker A \(Gemini 4 Neon \(Medium\)\)/);
  assert.match(multiTooltip, /Worker B \(Gemini 4 Carbon \(Medium\)\)/);

  // 3. renderActiveWorkerButton renders one button with data-focus-worker, model+title sparkle tooltip, and % ring tooltip
  const btnHtml = renderActiveWorkerButton(65, enriched[0].activeAtomicProjects, {
    conversationId: 'conv-124',
    isWorking: true,
    availableModels: DEFAULT_AGY_MODELS
  });
  assert.match(btnHtml, /^<button type="button" class="active-worker-btn is-working" data-focus-worker="conv-124"/);
  assert.doesNotMatch(btnHtml, /data-open-chat/);
  assert.match(btnHtml, /class="active-worker-sparkle is-working" title="Model: Gemini 4 Neon \(Medium\)\nSession: Combine active worker button"/);
  assert.match(btnHtml, /class="active-worker-ring" title="65%" aria-label="65%"/);

  // Static fallback when no conversationId is present
  const staticBtnHtml = renderActiveWorkerButton(40, [{ title: 'Detached worker' }], {
    availableModels: DEFAULT_AGY_MODELS
  });
  assert.match(staticBtnHtml, /^<span class="active-worker-btn is-static"/);
  assert.match(staticBtnHtml, /class="active-worker-ring" title="40%"/);

  // 4. CSS, app.js, and reconciler.js wiring for unified button, Workers-tab focus, and highlight animation
  const css = readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.active-worker-btn\s*\{/);
  assert.match(css, /\.active-worker-sparkle\.is-working\s*\{[^}]*animation:\s*solony-sparkle-opacity-blink/s);
  assert.match(css, /\.active-worker-ring\s*\{/);
  assert.match(css, /@keyframes solony-worker-focus-highlight\s*\{/);
  assert.match(css, /\.session-card\.is-highlighted\s*\{[^}]*animation:\s*solony-worker-focus-highlight/s);

  const appJs = readFileSync(new URL('../sidecars/solony-panel/ui/app.js', import.meta.url), 'utf8');
  assert.match(appJs, /\[data-focus-worker\]/);
  assert.match(appJs, /activeTab\s*=\s*'workers'/);
  assert.match(appJs, /is-highlighted/);

  const reconcilerJs = readFileSync(new URL('../sidecars/solony-panel/ui/reconciler.js', import.meta.url), 'utf8');
  assert.match(reconcilerJs, /wasHighlighted/);
});

test('Unified Active-Worker Button (#124) - Failure Paths 1 & 2: strict input validation throws TypeError with CRITICAL prefix', () => {
  assert.throws(() => buildActiveWorkerSparkleTooltip(/** @type {any} */ ('not-an-array')), {
    name: 'TypeError',
    message: /CRITICAL: linkedAtomics must be an Array\./
  });
  assert.throws(() => buildActiveWorkerSparkleTooltip([], /** @type {any} */ ('bad-opts')), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });
  assert.throws(() => renderActiveWorkerButton(/** @type {any} */ (NaN), []), {
    name: 'TypeError',
    message: /CRITICAL: percent must be a finite number\./
  });
  assert.throws(() => renderActiveWorkerButton(50, /** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: linkedAtomics must be an Array\./
  });
  assert.throws(() => renderActiveWorkerButton(50, [], /** @type {any} */ ([])), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });
});

// ============================================================================
// 9. Completed Issue AI Sparkle & 1px Wider Circular Progress Ring (#125)
// ============================================================================

test('Completed Issue AI Sparkle & Progress Ring (#125) - Happy Path: dark green completed state and 3.5px stroke-width', () => {
  const completedWorkers = [
    {
      conversationId: 'conv-done-125',
      title: 'Finished issue #125',
      model: 'gemini-4-hydrogen-medium',
      modelLabel: 'Gemini 4 Hydrogen (Medium)',
      status: 'COMPLETED',
      isWorking: false,
      progress: { percent: 100, status: 'COMPLETED' }
    }
  ];

  // 1. renderActiveWorkerButton emits is-completed (not is-working) and 3.5px stroke-width
  const completedBtn = renderActiveWorkerButton(100, completedWorkers, {
    conversationId: 'conv-done-125',
    isWorking: false,
    availableModels: DEFAULT_AGY_MODELS
  });
  assert.match(completedBtn, /^<button type="button" class="active-worker-btn is-completed" data-focus-worker="conv-done-125"/);
  assert.match(completedBtn, /class="active-worker-sparkle is-completed"/);
  assert.match(completedBtn, /<svg class="issue-progress-ring is-completed" viewBox="0 0 24 24"/);
  assert.match(completedBtn, /class="issue-progress-ring-track"[^>]*stroke-width="3\.5"/);
  assert.match(completedBtn, /class="issue-progress-ring-fill"[^>]*stroke-width="3\.5"/);
  assert.doesNotMatch(completedBtn, /is-working/);

  // 2. renderIssueRow & renderIssueBundleRow render is-completed for 100% idle workers
  const completedIssueHtml = renderIssueRow({
    number: 125,
    title: 'Completed open issue',
    state: 'OPEN',
    labels: ['bug', 'model:hydrogen'],
    progress: { percent: 100 },
    isWorking: false,
    activeAtomicProjects: completedWorkers
  }, { availableModels: DEFAULT_AGY_MODELS });
  assert.match(completedIssueHtml, /class="active-worker-btn is-completed"/);
  assert.match(completedIssueHtml, /class="active-worker-sparkle is-completed"/);
  assert.match(completedIssueHtml, /class="issue-progress-ring is-completed"/);

  const completedBundleHtml = renderIssueBundleRow({
    bundle: 'ui-polish',
    items: [{ number: 125, title: 'Completed open issue', state: 'OPEN', labels: [] }],
    allItems: [{ number: 125, title: 'Completed open issue', state: 'OPEN', labels: [] }],
    progress: { percent: 100 },
    isWorking: false,
    activeAtomicProjects: completedWorkers
  }, { availableModels: DEFAULT_AGY_MODELS });
  assert.match(completedBundleHtml, /class="active-worker-btn is-completed"/);
  assert.match(completedBundleHtml, /class="active-worker-sparkle is-completed"/);
  assert.match(completedBundleHtml, /class="issue-progress-ring is-completed"/);

  // 3. renderIssueProgressRing also uses 3.5px stroke-width and is-completed when 100% & idle
  const completedRingHtml = renderIssueProgressRing(100, 'Completed 100%', {
    conversationId: 'conv-done-125',
    isWorking: false
  });
  assert.match(completedRingHtml, /class="icon-btn issue-progress-ring-btn is-completed"/);
  assert.match(completedRingHtml, /class="issue-progress-ring is-completed"/);
  assert.match(completedRingHtml, /stroke-width="3\.5"/);

  // 4. CSS defines calm muted-green completed state (--sol-status-completed) without animation (#143, #152)
  const css = readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.active-worker-sparkle\.is-completed\s*\{[^}]*color:\s*var\(--sol-status-completed\);/s);
  assert.doesNotMatch(
    css.match(/\.active-worker-sparkle\.is-completed\s*\{[^}]*\}/s)?.[0] || '',
    /animation:/
  );
  assert.match(css, /\.issue-progress-ring\.is-completed\s+\.issue-progress-ring-fill\s*\{[^}]*stroke:\s*var\(--sol-status-completed\);/s);
});

test('Completed Issue AI Sparkle & Progress Ring (#125) - Failure Paths 1 & 2: strict input validation throws TypeError with CRITICAL prefix', () => {
  assert.throws(() => renderActiveWorkerButton(/** @type {any} */ (Infinity), []), {
    name: 'TypeError',
    message: /CRITICAL: percent must be a finite number\./
  });
  assert.throws(() => renderIssueProgressRing(100, 'Completed', /** @type {any} */ ('bad-opts')), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });
});

// ===========================================================================
// 10. Inline Priority & AI Model Pickers (#126, #127)
// ===========================================================================

test('Inline Priority Picker (#126) - Happy Path: Linear tooltips, muted P? unset pill, inline P0-P3 + Clear popover, and row wiring', async () => {
  const { readFileSync } = await import('node:fs');

  // 1. Linear tooltips on P0-P3 and P? unset pill
  assert.match(renderIssuePriorityBadge('P0'), /title="Urgent"/);
  assert.match(renderIssuePriorityBadge('P1'), /title="High"/);
  assert.match(renderIssuePriorityBadge('P2'), /title="Medium"/);
  assert.match(renderIssuePriorityBadge('P3'), /title="Low"/);

  const unsetClosedHtml = renderIssuePriorityPicker(126, null, { isOpen: false });
  assert.match(unsetClosedHtml, /class="inline-pill issue-priority-badge issue-priority-btn is-unset"/);
  assert.match(unsetClosedHtml, /data-issue-priority-toggle="126"/);
  assert.match(unsetClosedHtml, /title="No priority — click to set"/);
  assert.match(unsetClosedHtml, />P\?<\/button>/);
  assert.doesNotMatch(unsetClosedHtml, /data-issue-picker-menu/);

  // 2. Open picker renders P0 (Urgent), P1 (High), P2 (Medium), P3 (Low), and Clear (No priority)
  const p2OpenHtml = renderIssuePriorityPicker(126, 'P2', { isOpen: true });
  assert.match(p2OpenHtml, /data-issue-picker-menu="priority:126"/);
  assert.match(p2OpenHtml, /data-issue-priority-set="126" data-priority-value="P0"[^>]*>[\s\S]*?Urgent/);
  assert.match(p2OpenHtml, /data-issue-priority-set="126" data-priority-value="P1"[^>]*>[\s\S]*?High/);
  assert.match(p2OpenHtml, /class="issue-inline-picker-option is-selected"[^>]*data-issue-priority-set="126" data-priority-value="P2"[^>]*>[\s\S]*?Medium/);
  assert.match(p2OpenHtml, /data-issue-priority-set="126" data-priority-value="P3"[^>]*>[\s\S]*?Low/);
  assert.match(p2OpenHtml, /data-issue-priority-set="126" data-priority-value=""[^>]*>[\s\S]*?Clear \(No priority\)/);
  assert.doesNotMatch(p2OpenHtml, /data-priority-value="P4"/, 'Picker exposes P0-P3 + Clear, not P4');

  // 3. Issue row renders P? when unset and elevates row z-index with .has-open-picker when open
  const unsetRowHtml = renderIssueRow({
    number: 126,
    title: 'Issue without priority',
    state: 'OPEN',
    labels: ['bug']
  }, { availableModels: DEFAULT_AGY_MODELS, openIssuePickerKey: 'priority:126' });
  assert.match(unsetRowHtml, /class="roadmap-row issue-row\s+has-open-picker"/);
  assert.match(unsetRowHtml, /data-issue-priority-toggle="126"[^>]*>P\?<\/button>/);
  assert.match(unsetRowHtml, /data-issue-picker-menu="priority:126"/);

  // 4. Server, app.js, and styles.css wire POST /api/issue-update and fixed-width P? styling
  const serverSrc = readFileSync(new URL('../sidecars/solony-panel/server.mjs', import.meta.url), 'utf8');
  const appSrc = readFileSync(new URL('../sidecars/solony-panel/ui/app.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  assert.match(serverSrc, /app\.api\('\/api\/issue-update'/);
  assert.match(serverSrc, /tracker\.updateIssue\(canonicalRoot,\s*data\.issueNumber/);
  assert.match(appSrc, /apiCall\('\/api\/issue-update',\s*'POST',\s*\{\s*issueNumber,\s*priority\s*\}\)/);
  assert.match(css, /\.issue-priority-badge\.is-unset\s*\{/);
  assert.match(css, /\.issue-inline-picker-menu\s*\{/);
});

test('Inline Priority Picker (#126) - Failure Paths 1 & 2: strict input validation throws TypeError with CRITICAL prefix', () => {
  assert.throws(() => renderIssuePriorityPicker(0, 'P1'), {
    name: 'TypeError',
    message: /CRITICAL: issueNumber must be a positive integer\./
  });
  assert.throws(() => renderIssuePriorityPicker(126, 'P5'), {
    name: 'TypeError',
    message: /CRITICAL: priority 'P5' must be one of P0, P1, P2, P3, P4\./
  });
  assert.throws(() => renderIssuePriorityPicker(126, 'P2', /** @type {any} */ ('bad-opts')), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });
});

test('Inline AI Model Picker (#127) - Happy Path: clickable Spark AI icon on idle issues, canonical model options + Clear, active worker preserved', async () => {
  const { readFileSync } = await import('node:fs');

  // 1. buildIssueModelPickerOptions builds deduplicated canonical tags and marks selected model
  const opts = buildIssueModelPickerOptions(DEFAULT_AGY_MODELS, 'carbon');
  const tags = opts.map((o) => o.tag);
  assert.ok(tags.includes('neon') && tags.includes('carbon') && tags.includes('helium') && tags.includes('hydrogen'));
  assert.ok(tags.includes('orchestrator-neon') && tags.includes('orchestrator'));
  assert.equal(tags.includes('argon'), false, 'Retired argon model must not appear in default picker options');
  assert.equal(tags.includes('flash'), false, 'Retired flash model must not appear in default picker options');
  assert.equal(new Set(tags).size, tags.length, 'Model picker tags must be deduplicated');
  assert.equal(opts.find((o) => o.tag === 'carbon')?.isSelected, true);
  assert.equal(opts.find((o) => o.tag === 'hydrogen')?.isSelected, false);

  // 2. Idle issue with unset model renders clickable Spark AI button + inline menu when open
  const idleRowHtml = renderIssueRow({
    number: 127,
    title: 'Idle issue with model picker',
    state: 'OPEN',
    labels: ['bug']
  }, { availableModels: DEFAULT_AGY_MODELS, openIssuePickerKey: 'model:127' });
  assert.match(idleRowHtml, /class="roadmap-row issue-row\s+has-open-picker"/);
  assert.match(idleRowHtml, /class="issue-model-picker-btn" data-issue-model-toggle="127"/);
  assert.match(idleRowHtml, /data-issue-picker-menu="model:127"/);
  assert.match(idleRowHtml, /data-issue-model-set="127" data-model-tag="hydrogen"/);
  assert.match(idleRowHtml, /data-issue-model-set="127" data-model-tag="carbon"/);
  assert.match(idleRowHtml, /class="issue-inline-picker-option is-clear is-selected"[^>]*data-issue-model-set="127" data-model-tag=""[^>]*>[\s\S]*?Default \/ Clear/);

  // 3. Active/in-progress issue keeps active-worker focus button instead of model picker
  const activeRowHtml = renderIssueRow({
    number: 127,
    title: 'Active issue keeps worker focus button',
    state: 'OPEN',
    labels: ['model:carbon'],
    isWorking: true,
    progress: { percent: 45 },
    activeAtomicProjects: [
      { conversationId: 'conv-127', title: 'Worker #127', isWorking: true, progress: { percent: 45 } }
    ]
  }, { availableModels: DEFAULT_AGY_MODELS, openIssuePickerKey: 'model:127' });
  assert.match(activeRowHtml, /class="active-worker-btn is-working" data-focus-worker="conv-127"/);
  assert.doesNotMatch(activeRowHtml, /data-issue-model-toggle="127"/);
  assert.doesNotMatch(activeRowHtml, /data-issue-picker-menu="model:127"/);

  // 4. app.js wires model selection to POST /api/issue-update
  const appSrc = readFileSync(new URL('../sidecars/solony-panel/ui/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /apiCall\('\/api\/issue-update',\s*'POST',\s*\{\s*issueNumber,\s*modelTag\s*\}\)/);
});

test('Inline AI Model Picker (#127) - Failure Paths 1 & 2: strict input validation throws TypeError with CRITICAL prefix', () => {
  assert.throws(() => buildIssueModelPickerOptions(/** @type {any} */ ('not-array')), {
    name: 'TypeError',
    message: /CRITICAL: availableModels must be an Array when provided\./
  });
  assert.throws(() => buildIssueModelPickerOptions(DEFAULT_AGY_MODELS, /** @type {any} */ (42)), {
    name: 'TypeError',
    message: /CRITICAL: currentModelTag must be a string, null, or undefined\./
  });
  assert.throws(() => renderIssueModelPicker(-1, 'carbon', DEFAULT_AGY_MODELS), {
    name: 'TypeError',
    message: /CRITICAL: issueNumber must be a positive integer\./
  });
  assert.throws(() => renderIssueModelPicker(127, 'carbon', DEFAULT_AGY_MODELS, /** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });
});

test('Linear-style 5-State Circular Status Icons & Done/Canceled/Reopen Menu (#128) - Happy Path', async () => {
  const { readFileSync } = await import('node:fs');

  // 1. All 5 visual states are derived accurately from GitHub issue state, stateReason, wave, priority, and active worker
  assert.deepEqual(ISSUE_VISUAL_STATUSES, ['backlog', 'todo', 'in_progress', 'done', 'canceled']);
  assert.equal(resolveIssueVisualStatus({ number: 1, state: 'OPEN', labels: ['P3'] }), 'backlog');
  assert.equal(resolveIssueVisualStatus({ number: 2, state: 'OPEN', labels: ['P4'] }), 'backlog');
  assert.equal(resolveIssueVisualStatus({ number: 3, state: 'OPEN', labels: ['bug'] }), 'backlog');
  assert.equal(resolveIssueVisualStatus({ number: 4, state: 'OPEN', labels: ['P1'] }), 'todo');
  assert.equal(resolveIssueVisualStatus({ number: 5, state: 'OPEN', labels: ['P2'] }), 'todo');
  assert.equal(resolveIssueVisualStatus({ number: 6, state: 'OPEN', labels: ['wave:2'] }), 'todo');
  assert.equal(resolveIssueVisualStatus({
    number: 7,
    state: 'OPEN',
    labels: ['P2'],
    activeAtomicProjects: [{ conversationId: 'conv-7', isWorking: true, progress: { percent: 30 } }]
  }), 'in_progress');
  assert.equal(resolveIssueVisualStatus({ number: 8, state: 'CLOSED', stateReason: 'COMPLETED' }), 'done');
  assert.equal(resolveIssueVisualStatus({ number: 9, state: 'CLOSED' }), 'done');
  assert.equal(resolveIssueVisualStatus({ number: 10, state: 'CLOSED', stateReason: 'NOT_PLANNED' }), 'canceled');

  // 2. Each state renders a distinct circular SVG status icon
  for (const status of ISSUE_VISUAL_STATUSES) {
    const svg = renderIssueStatusIconSvg(status);
    assert.match(svg, new RegExp(`<svg class="issue-status-svg is-${status}"`));
    assert.match(svg, /<circle /);
  }
  assert.match(renderIssueStatusIconSvg('backlog'), /stroke-dasharray=/);
  assert.match(renderIssueStatusIconSvg('in_progress'), /<path d="M8 4\.25/);
  assert.match(renderIssueStatusIconSvg('done'), /<path d="M5\.1 8\.15/);
  assert.match(renderIssueStatusIconSvg('canceled'), /<path d="M5\.75 5\.75/);

  // 3. Open issue row replaces square .roadmap-check with circular status button + Done/Canceled popover when open
  const openRowHtml = renderIssueRow({
    number: 128,
    title: 'Replace checkboxes with 5-state circular status icons',
    state: 'OPEN',
    labels: ['bug', 'P2', 'wave:3']
  }, { availableModels: DEFAULT_AGY_MODELS, openIssuePickerKey: 'status:128' });
  assert.doesNotMatch(openRowHtml, /class="roadmap-check/);
  assert.match(openRowHtml, /class="roadmap-row issue-row\s+has-open-picker"/);
  assert.match(openRowHtml, /class="issue-status-btn is-todo" data-issue-status-toggle="128" data-issue-visual-status="todo"/);
  assert.match(openRowHtml, /data-issue-picker-menu="status:128"/);
  assert.match(openRowHtml, /data-issue-status-set="128" data-issue-next-state="CLOSED" data-issue-state-reason="COMPLETED"[^>]*>[\s\S]*?Close as Done/);
  assert.match(openRowHtml, /data-issue-status-set="128" data-issue-next-state="CLOSED" data-issue-state-reason="NOT_PLANNED"[^>]*>[\s\S]*?Close as Canceled/);

  // 4. Closed (Done) and Canceled issue rows show Reopen (+ swap Done/Canceled) menu and .is-canceled class
  const doneRowHtml = renderIssueRow({
    number: 129,
    title: 'Completed issue',
    state: 'CLOSED',
    stateReason: 'COMPLETED'
  }, { openIssuePickerKey: 'status:129' });
  assert.match(doneRowHtml, /class="issue-status-btn is-done" data-issue-status-toggle="129" data-issue-visual-status="done"/);
  assert.match(doneRowHtml, /data-issue-status-set="129" data-issue-next-state="OPEN" data-issue-state-reason="REOPENED"[^>]*>[\s\S]*?Reopen/);
  assert.match(doneRowHtml, /data-issue-status-set="129" data-issue-next-state="CLOSED" data-issue-state-reason="NOT_PLANNED"[^>]*>[\s\S]*?Mark as Canceled/);

  const canceledRowHtml = renderIssueRow({
    number: 130,
    title: 'Canceled issue',
    state: 'CLOSED',
    stateReason: 'NOT_PLANNED'
  }, { openIssuePickerKey: 'status:130' });
  assert.match(canceledRowHtml, /class="roadmap-row issue-row is-shipped is-canceled has-open-picker"/);
  assert.match(canceledRowHtml, /class="issue-status-btn is-canceled" data-issue-status-toggle="130" data-issue-visual-status="canceled"/);
  assert.match(canceledRowHtml, /data-issue-status-set="130" data-issue-next-state="OPEN" data-issue-state-reason="REOPENED"[^>]*>[\s\S]*?Reopen/);
  assert.match(canceledRowHtml, /data-issue-status-set="130" data-issue-next-state="CLOSED" data-issue-state-reason="COMPLETED"[^>]*>[\s\S]*?Mark as Done/);

  // 5. Server, app.js, and styles.css wire stateReason, status menu handlers, and 5-state styles
  const serverSrc = readFileSync(new URL('../sidecars/solony-panel/server.mjs', import.meta.url), 'utf8');
  const appSrc = readFileSync(new URL('../sidecars/solony-panel/ui/app.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  assert.match(serverSrc, /stateReason:\s*rawStateReason/);
  assert.match(appSrc, /\[data-issue-status-toggle\]/);
  assert.match(appSrc, /\[data-issue-status-set\]/);
  assert.match(appSrc, /apiCall\('\/api\/issue-state',\s*'POST',\s*payload\)/);
  assert.match(css, /\.issue-status-btn\.is-backlog/);
  assert.match(css, /\.issue-status-btn\.is-in_progress/);
  assert.match(css, /\.issue-status-btn\.is-done/);
  assert.match(css, /\.issue-status-btn\.is-canceled/);
});

test('Linear-style 5-State Circular Status Icons (#128) - Failure Paths 1 & 2: strict input validation throws TypeError with CRITICAL prefix', () => {
  assert.throws(() => resolveIssueVisualStatus(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: issue must be a non-null plain object\./
  });
  assert.throws(() => resolveIssueVisualStatus(/** @type {any} */ ([])), {
    name: 'TypeError',
    message: /CRITICAL: issue must be a non-null plain object\./
  });
  assert.throws(() => renderIssueStatusIconSvg(/** @type {any} */ ('invalid_state')), {
    name: 'TypeError',
    message: /CRITICAL: status must be one of: backlog, todo, in_progress, done, canceled\./
  });
  assert.throws(() => renderIssueStatusIconSvg(/** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: status must be one of: backlog, todo, in_progress, done, canceled\./
  });
  assert.throws(() => renderIssueStatusPicker(/** @type {any} */ ({ number: 0 })), {
    name: 'TypeError',
    message: /CRITICAL: issue\.number must be a positive integer\./
  });
  assert.throws(() => renderIssueStatusPicker({ number: 128 }, /** @type {any} */ ('bad-opts')), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });
});

test('Inline Picker Popover Overflow & Z-Index Stacking (#130) - Happy Path: .roadmap-list allows overflow and elevates open picker ancestors', () => {
  const css = readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  const listMatch = css.match(/\.roadmap-list\s*\{([^}]*)\}/);
  assert.ok(listMatch, 'Expected .roadmap-list CSS rule');
  assert.match(listMatch[1], /overflow:\s*visible\s*;/);
  assert.doesNotMatch(listMatch[1], /overflow:\s*hidden\s*;/);

  // Box-free flat hairline list preserves overflow: visible without rounded box borders (#143)
  assert.match(listMatch[1], /border:\s*none\s*;/);
  assert.match(listMatch[1], /background:\s*transparent\s*;/);

  // Ancestor containers elevate stacking when a child row has an open picker
  assert.match(css, /\.roadmap-section:has\(\.has-open-picker\)/);
  assert.match(css, /\.roadmap-list:has\(\.has-open-picker\)/);
  assert.match(css, /\.roadmap-group:has\(\.has-open-picker\)/);
  assert.match(css, /\.issue-row\.has-open-picker,\s*\.issue-subrow\.has-open-picker\s*\{[^}]*z-index:\s*(?:40|var\(--sol-z-popover\))\s*;/);

  // Single-row issues list renders .has-open-picker inside .roadmap-list for both priority and model pickers
  const priorityPanel = renderIssuesSection({
    sectionKey: 'open',
    title: 'Open / In Progress',
    items: [{ number: 130, title: 'Picker overflow bug', state: 'OPEN', labels: ['bug', 'P1'] }],
    isExpanded: true,
    availableModels: DEFAULT_AGY_MODELS,
    openIssuePickerKey: 'priority:130'
  });
  assert.match(priorityPanel, /class="roadmap-list issues-list"[\s\S]*class="roadmap-row issue-row\s+has-open-picker"[\s\S]*data-issue-picker-menu="priority:130"/);

  const modelPanel = renderIssuesSection({
    sectionKey: 'open',
    title: 'Open / In Progress',
    items: [{ number: 130, title: 'Picker overflow bug', state: 'OPEN', labels: ['bug', 'P1', 'model:hydrogen'] }],
    isExpanded: true,
    availableModels: DEFAULT_AGY_MODELS,
    openIssuePickerKey: 'model:130'
  });
  assert.match(modelPanel, /class="roadmap-list issues-list"[\s\S]*class="roadmap-row issue-row\s+has-open-picker"[\s\S]*data-issue-picker-menu="model:130"/);
});

test('renderIssuesSection & renderWorkspaceTabPanel (#139) - shows capped (loaded of total) badges when issuesMeta indicates truncation', () => {
  const cappedSection = renderIssuesSection({
    sectionKey: 'completed',
    title: 'Completed / Closed',
    items: [{ number: 500, title: 'Recent closed', state: 'CLOSED', labels: [] }],
    totalCount: 250,
    loadedCount: 1,
    isExpanded: false
  });
  assert.match(cappedSection, /class="roadmap-section-count" title="Showing 1 most recent of 250 total">\(1 of 250\)<\/span>/);

  const uncappedSection = renderIssuesSection({
    sectionKey: 'open',
    title: 'Open / In Progress',
    items: [{ number: 12, title: 'Open bug', state: 'OPEN', labels: ['bug'] }],
    totalCount: 1,
    loadedCount: 1,
    isExpanded: true
  });
  assert.match(uncappedSection, /class="roadmap-section-count">\(1\)<\/span>/);

  const tabHtml = renderWorkspaceTabPanel(
    {
      workspace: {
        name: 'LargeRepo',
        repoWebUrl: 'https://github.com/axiomfab/large-repo',
        issues: [
          { number: 5, title: 'Old open bug', state: 'OPEN', labels: ['bug'], displayLabels: ['bug'] },
          { number: 500, title: 'Recent closed', state: 'CLOSED', labels: [], displayLabels: [] }
        ],
        issuesMeta: {
          openCount: 1,
          closedCount: 250,
          loadedOpenCount: 1,
          loadedClosedCount: 1,
          openTruncated: false,
          closedTruncated: true
        }
      },
      atomicProjects: [],
      scratchSessions: []
    },
    { activeTab: 'issues', scratchExpanded: false }
  );
  assert.doesNotMatch(tabHtml, /<h4 class="section-title">/);
  assert.match(tabHtml, /Open \/ In Progress<\/span>\s*<span class="roadmap-section-count">\(1\)<\/span>/);
  assert.match(tabHtml, /Completed \/ Closed<\/span>\s*<span class="roadmap-section-count" title="Showing 1 most recent of 250 total">\(1 of 250\)<\/span>/);
});

test('renderIssuesLoadMoreButton & renderWorkspaceTabPanel pagination (#141) - Happy Path & Failure Paths', () => {
  const { renderIssuesLoadMoreButton } = globalThis.SolonyCards;
  const btnHtml = renderIssuesLoadMoreButton({
    sectionKey: 'open',
    shownCount: 50,
    totalCount: 412,
    hasMore: true,
    isLoading: false
  });
  assert.match(btnHtml, /data-load-more-issues="open"/);
  assert.match(btnHtml, /Load more \(showing 50 of 412\)/);

  const loadingHtml = renderIssuesLoadMoreButton({
    sectionKey: 'completed',
    shownCount: 50,
    totalCount: 200,
    hasMore: true,
    isLoading: true
  });
  assert.match(loadingHtml, /Loading more… \(showing 50 of 200\)/);
  assert.match(loadingHtml, /\bdisabled\b/);

  assert.equal(renderIssuesLoadMoreButton({ sectionKey: 'open', shownCount: 10, totalCount: 10, hasMore: false }), '');

  const pagedTabHtml = renderWorkspaceTabPanel(
    {
      workspace: {
        name: 'HugeRepo',
        repoWebUrl: 'https://github.com/axiomfab/huge-repo',
        issues: [],
        issuesDecoupled: true
      },
      atomicProjects: [],
      scratchSessions: []
    },
    {
      activeTab: 'issues',
      scratchExpanded: false,
      issuesList: [
        { number: 1, title: 'First open', state: 'OPEN', labels: [], displayLabels: [] },
        { number: 2, title: 'First closed', state: 'CLOSED', labels: [], displayLabels: [] }
      ],
      issuesPagination: {
        open: { hasMore: true, totalCount: 412, isLoading: false },
        closed: { hasMore: true, totalCount: 120, isLoading: false }
      },
      issuesSections: { openExpanded: true, completedExpanded: true }
    }
  );
  assert.doesNotMatch(pagedTabHtml, /<h4 class="section-title">/);
  assert.match(pagedTabHtml, /Load more \(showing 1 of 412\)/);
  assert.match(pagedTabHtml, /Load more \(showing 1 of 120\)/);

  // Failure Paths 1 & 2
  assert.throws(() => renderIssuesLoadMoreButton(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });
  assert.throws(() => renderIssuesLoadMoreButton({ sectionKey: 'open', shownCount: -1, totalCount: 10 }), {
    name: 'TypeError',
    message: /CRITICAL: opts\.shownCount must be a non-negative integer\./
  });
});

test('Closed issues descending closedAt sort & 5-bucket recency grouping (#161) - Happy Path & Failure Paths', () => {
  // Reference local time: 2026-11-26 14:30:00 local time
  const nowMs = new Date(2026, 10, 26, 14, 30, 0, 0).getTime();
  const isoLocal = (y, m, d, hh = 12, mm = 0, ss = 0) => new Date(y, m - 1, d, hh, mm, ss, 0).toISOString();

  const todayLate = { number: 201, title: 'Closed today late', state: 'CLOSED', type: 'bug', closedAt: isoLocal(2026, 11, 26, 13, 0), labels: ['bug'], displayLabels: ['bug'] };
  const todayMidnight = { number: 202, title: 'Closed today 00:00', state: 'CLOSED', type: 'task', closedAt: isoLocal(2026, 11, 26, 0, 0), labels: [], displayLabels: [] };
  const yesterdayLate = { number: 203, title: 'Closed yesterday 23:59', state: 'CLOSED', type: 'feature', closedAt: isoLocal(2026, 11, 25, 23, 59, 59), labels: [], displayLabels: [] };
  const yesterdayMidnight = { number: 204, title: 'Closed yesterday 00:00', state: 'CLOSED', type: 'task', closedAt: isoLocal(2026, 11, 25, 0, 0), labels: [], displayLabels: [] };
  const last7DaysEdge = { number: 205, title: 'Closed 7 days ago', state: 'CLOSED', type: 'task', closedAt: isoLocal(2026, 11, 19, 0, 0), labels: [], displayLabels: [] };
  const last30DaysEdge = { number: 206, title: 'Closed 30 days ago', state: 'CLOSED', type: 'task', closedAt: isoLocal(2026, 10, 27, 0, 0), labels: [], displayLabels: [] };
  const olderDated = { number: 207, title: 'Closed 31 days ago', state: 'CLOSED', type: 'task', closedAt: isoLocal(2026, 10, 26, 23, 59), labels: [], displayLabels: [] };
  const olderMissing = { number: 208, title: 'Closed missing closedAt', state: 'CLOSED', type: 'bug', closedAt: null, labels: ['bug'], displayLabels: ['bug'] };

  // 1. Exact boundary classification across all 5 buckets
  assert.equal(resolveClosedIssueRecencyBucket(todayLate, nowMs), 'today');
  assert.equal(resolveClosedIssueRecencyBucket(todayMidnight, nowMs), 'today');
  assert.equal(resolveClosedIssueRecencyBucket(yesterdayLate, nowMs), 'yesterday');
  assert.equal(resolveClosedIssueRecencyBucket(yesterdayMidnight, nowMs), 'yesterday');
  assert.equal(resolveClosedIssueRecencyBucket(last7DaysEdge, nowMs), 'last7days');
  assert.equal(resolveClosedIssueRecencyBucket(last30DaysEdge, nowMs), 'last30days');
  assert.equal(resolveClosedIssueRecencyBucket(olderDated, nowMs), 'older');
  assert.equal(resolveClosedIssueRecencyBucket(olderMissing, nowMs), 'older');

  // 2. Descending sort places valid closedAt newest-first and missing closedAt last
  const shuffled = [olderMissing, last30DaysEdge, todayMidnight, olderDated, todayLate, last7DaysEdge, yesterdayMidnight, yesterdayLate];
  const sorted = sortClosedIssuesDesc(shuffled);
  assert.deepEqual(sorted.map((i) => i.number), [201, 202, 203, 204, 205, 206, 207, 208]);

  // 3. groupClosedIssuesByRecency groups all 5 buckets in fixed order and omits empty buckets
  const allGrouped = groupClosedIssuesByRecency(shuffled, { nowMs });
  assert.equal(allGrouped.hasGroups, true);
  assert.deepEqual(allGrouped.groups.map((g) => g.title), ['Today', 'Yesterday', 'Last 7 Days', 'Last 30 Days', 'Older']);
  assert.deepEqual(allGrouped.groups[0].items.map((i) => i.number), [201, 202]);
  assert.deepEqual(allGrouped.groups[1].items.map((i) => i.number), [203, 204]);
  assert.deepEqual(allGrouped.groups[2].items.map((i) => i.number), [205]);
  assert.deepEqual(allGrouped.groups[3].items.map((i) => i.number), [206]);
  assert.deepEqual(allGrouped.groups[4].items.map((i) => i.number), [207, 208]);

  const partialGrouped = groupClosedIssuesByRecency([olderDated, todayLate], { nowMs });
  assert.deepEqual(partialGrouped.groups.map((g) => g.title), ['Today', 'Older']);

  // 4. renderWorkspaceTabPanel ignores Open section's orderBy/groupBy for Completed / Closed
  const panelHtml = renderWorkspaceTabPanel(
    {
      workspace: {
        name: 'Solony',
        repoWebUrl: 'https://github.com/lukasiewycz/solony',
        issues: [
          { number: 1, title: 'Open P2', state: 'OPEN', type: 'task', priority: 'P2', labels: ['P2'], displayLabels: [] },
          olderDated,
          todayLate,
          yesterdayLate
        ]
      },
      atomicProjects: [],
      scratchSessions: []
    },
    {
      activeTab: 'issues',
      scratchExpanded: false,
      issuesGroupBy: 'priority',
      issuesOrderBy: 'number',
      nowMs,
      issuesSections: { openExpanded: true, completedExpanded: true }
    }
  );
  const completedIdx = panelHtml.indexOf('data-issues-section="completed"');
  const completedSlice = panelHtml.slice(completedIdx);
  assert.match(completedSlice, /data-issues-section="closed-today"/);
  assert.match(completedSlice, /data-issues-section="closed-yesterday"/);
  assert.match(completedSlice, /data-issues-section="closed-older"/);
  assert.doesNotMatch(completedSlice, /data-issues-section="closed-last-7-days"/);
  assert.doesNotMatch(completedSlice, /data-issues-section="closed-last-30-days"/);
  assert.ok(completedSlice.indexOf('#201') < completedSlice.indexOf('#203'));
  assert.ok(completedSlice.indexOf('#203') < completedSlice.indexOf('#207'));

  // 5. Failure Paths (strict input validation)
  assert.throws(() => resolveEntryClosedAtMsUi(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => sortClosedIssuesDesc(/** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => sortClosedIssuesDesc([/** @type {any} */ (null)]), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveClosedIssueRecencyBucket(todayLate, Number.NaN), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => groupClosedIssuesByRecency([], { nowMs: /** @type {any} */ ('bad') }), { name: 'TypeError', message: /CRITICAL:/ });
});

test('renderIssueBundleRow (#200) - omits redundant member issue tags and overflow pills from bundle headers while preserving slug pill, count, tooltip, and sublist', () => {
  const openMembers = Array.from({ length: 8 }, (_, idx) => ({
    number: 201 + idx,
    title: `Bundled item ${idx + 1}`,
    state: 'OPEN',
    type: 'bug',
    labels: ['bug', 'bundle:header-cleanup', 'P2']
  }));

  const html = renderIssueBundleRow(
    {
      bundle: 'header-cleanup',
      title: 'Header Cleanup',
      items: openMembers,
      allItems: [
        ...openMembers,
        { number: 200, title: 'Closed member', state: 'CLOSED', type: 'bug', labels: ['bug', 'bundle:header-cleanup'] }
      ],
      completedCount: 1,
      totalCount: 9
    },
    {
      repoWebUrl: 'https://github.com/axiomfab/solony',
      availableModels: DEFAULT_AGY_MODELS
    }
  );

  const sublistIdx = html.indexOf('class="roadmap-sublist issue-bundle-sublist"');
  assert.ok(sublistIdx > 0, 'Expected bundle sublist');
  const headerHtml = html.slice(0, sublistIdx);
  const sublistHtml = html.slice(sublistIdx);

  // Header keeps toggle button, title, bundle slug pill, completed/total count, and launch action
  assert.match(headerHtml, /class="roadmap-title"[^>]*>Header Cleanup<\/span>/);
  assert.match(headerHtml, /class="inline-pill issue-bundle-pill"[^>]*>header-cleanup<\/span>/);
  assert.match(headerHtml, /class="roadmap-meta"[^>]*>1\/9<\/span>/);
  assert.match(headerHtml, /data-new-sess-bundle="header-cleanup"[^>]*data-bundle-issues="201,202,203,204,205,206,207,208"/);

  // Header must NOT render redundant issue link pills or +N overflow tags that overlap with the count
  assert.doesNotMatch(headerHtml, /inline-pill-link/);
  assert.doesNotMatch(headerHtml, /issue-label-pill/);
  assert.doesNotMatch(headerHtml, />\s*#201\s*</);
  assert.doesNotMatch(headerHtml, />\s*\+2\s*</);

  // Member rows still render inside the sublist with their issue numbers
  assert.match(sublistHtml, /data-issue-row-number="201"/);
  assert.match(sublistHtml, /data-issue-row-number="208"/);

  // Linear issue keys also do not render as redundant pills in the bundle header
  const linearBundleHtml = renderIssueBundleRow({
    bundle: 'linear-bundle',
    title: 'Linear Bundle',
    items: [
      { key: 'AXI-10', number: 10, title: 'Linear task A', state: 'OPEN' },
      { key: 'AXI-11', number: 11, title: 'Linear task B', state: 'OPEN' }
    ]
  });
  const linearHeader = linearBundleHtml.slice(0, linearBundleHtml.indexOf('class="roadmap-sublist issue-bundle-sublist"'));
  assert.doesNotMatch(linearHeader, /inline-pill-link/);
  assert.doesNotMatch(linearHeader, />\s*AXI-10\s*</);
  assert.match(linearHeader, /data-bundle-issues="AXI-10,AXI-11"/);
  assert.match(linearHeader, /class="roadmap-meta"[^>]*>0\/2<\/span>/);

  // CSS guards .issue-bundle-row .roadmap-left from overflowing into .roadmap-right
  const css = readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.issue-bundle-row\s+\.roadmap-left\s*\{[^}]*overflow:\s*hidden;/s);

  // Failure paths remain enforced
  assert.throws(() => renderIssueBundleRow(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssueBundleRow({ bundle: 'header-cleanup', items: [] }), { name: 'TypeError', message: /CRITICAL:/ });
});
