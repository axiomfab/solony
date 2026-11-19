import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/modals.js';

import {
  DEFAULT_AGY_MODELS,
  addRoadmapItem,
  buildCanonicalModelTags,
  clearModelCatalogCache,
  extractInlineModelTag,
  formatWorkerSessionTitle,
  getAvailableModelsCatalog,
  getWorkspaceRoadmap,
  parseRoadmapMarkdown,
  prepareWorkerLaunch,
  resolveModelIdForTag,
  serializeRoadmapMarkdown,
  setRoadmapItemModel
} from '../src/core/solony-core.mjs';
import { updateRoadmapMarkdownInPlace } from '../src/core/roadmap-updater.mjs';

const { buildRoadmapPickerCatalog } = globalThis.SolonyChipPicker;
const {
  buildLaunchWorkerForm,
  promptLaunchWorkerSession,
  resolveModelIdForTag: uiResolveModelIdForTag,
  resolveRecommendedModelForMilestones
} = globalThis.SolonyModals;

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
          disabled: /\bdisabled\b/.test(attrs),
          style: { display: '' },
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
// 1. Inline `[model:...]` Roadmap Parser & Updater (`roadmap-parser.mjs` & `roadmap-updater.mjs`)
// ===========================================================================

test('extractInlineModelTag - Happy Path: extracts inline [model:<tag>] while preserving backtick code spans', () => {
  assert.deepEqual(
    extractInlineModelTag('Implement parser [#78] [model:Carbon]'),
    { cleanText: 'Implement parser [#78]', recommendedModel: 'carbon' }
  );
  assert.deepEqual(
    extractInlineModelTag('Support Inline `[model:...]` Roadmap Tags [model:gemini-4-hydrogen-high] [#78]'),
    { cleanText: 'Support Inline `[model:...]` Roadmap Tags [#78]', recommendedModel: 'gemini-4-hydrogen-high' }
  );
  assert.deepEqual(
    extractInlineModelTag('Support Inline `[model:carbon]` Roadmap Tags [#78]'),
    { cleanText: 'Support Inline `[model:carbon]` Roadmap Tags [#78]', recommendedModel: null }
  );
});

test('extractInlineModelTag - Failure Path 1 & 2: rejects non-string input and ignores malformed model tokens', () => {
  assert.throws(() => extractInlineModelTag(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: rawText must be a string\./
  });
  assert.throws(() => extractInlineModelTag(/** @type {any} */ (42)), {
    name: 'TypeError',
    message: /CRITICAL: rawText must be a string\./
  });
  assert.deepEqual(extractInlineModelTag('Title [model:...]'), {
    cleanText: 'Title [model:...]',
    recommendedModel: null
  });
});

test('parseRoadmapMarkdown, serializeRoadmapMarkdown & updateRoadmapMarkdownInPlace - Happy Path: parses and preserves [model:<tag>] on milestones, subtasks, headings, and rollups', () => {
  const md = [
    '# Workspace Roadmap',
    '',
    '- [ ] **[R40]** Support Inline `[model:...]` Roadmap Tags [#78] [model:carbon] *(2026-12-15 | Q4 2026)*',
    '  - [ ] **[R40.1]** **Parser**: Parse inline tags [model:flash]',
    '  - [ ] **[R40.2]** Launch modal preselection *(no own model)* [model:gemini-4-hydrogen-high]',
    '- [ ] **[R41]** Post-date model placement *(2026-12-31)* [model:argon]'
  ].join('\n');

  const parsed = parseRoadmapMarkdown(md);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].id, 'R40');
  assert.equal(parsed[0].title, 'Support Inline `[model:...]` Roadmap Tags [#78]');
  assert.equal(parsed[0].recommendedModel, 'carbon');
  assert.equal(parsed[0].targetDate, '2026-12-15');
  assert.equal(parsed[0].timeframe, 'Q4 2026');
  assert.equal(parsed[0].subTasks[0].recommendedModel, 'flash');
  assert.equal(parsed[0].subTasks[0].title, 'Parser');
  assert.equal(parsed[0].subTasks[0].description, 'Parse inline tags');
  assert.equal(parsed[0].subTasks[1].recommendedModel, 'gemini-4-hydrogen-high');
  assert.equal(parsed[1].id, 'R41');
  assert.equal(parsed[1].recommendedModel, 'argon');
  assert.equal(parsed[1].targetDate, '2026-12-31');

  // Heading mode support
  const headingMd = '## [R1] Core Architecture [model:opus-high] (2026-11-30)\n- [ ] **[R1.1]** Subtask [model:sonnet]\n';
  const headingParsed = parseRoadmapMarkdown(headingMd);
  assert.equal(headingParsed[0].recommendedModel, 'opus-high');
  assert.equal(headingParsed[0].targetDate, '2026-11-30');
  assert.equal(headingParsed[0].subTasks[0].recommendedModel, 'sonnet');

  // Round-trip serialization preserves recommendedModel on both milestones and subtasks
  const serialized = serializeRoadmapMarkdown(parsed, 'Solony');
  const reparsed = parseRoadmapMarkdown(serialized);
  assert.equal(reparsed[0].recommendedModel, 'carbon');
  assert.equal(reparsed[0].subTasks[0].recommendedModel, 'flash');
  assert.equal(reparsed[1].recommendedModel, 'argon');

  // In-place status update and parent-child rollup preserve [model:...] tags
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r40-upd-'));
  try {
    const roadmapPath = path.join(tmpDir, 'ROADMAP.md');
    fs.writeFileSync(roadmapPath, md + '\n', 'utf8');
    const afterRollup = updateRoadmapMarkdownInPlace(roadmapPath, { id: 'R40.1', status: 'SHIPPED' });
    assert.equal(afterRollup[0].status, 'IN_PROGRESS');
    assert.equal(afterRollup[0].recommendedModel, 'carbon');
    assert.equal(afterRollup[0].subTasks[0].recommendedModel, 'flash');
    const rawOnDisk = fs.readFileSync(roadmapPath, 'utf8');
    assert.match(rawOnDisk, /- \[\/\] \*\*\[R40\]\*\* .* \[model:carbon\]/);
    assert.match(rawOnDisk, /  - \[x\] \*\*\[R40\.1\]\*\* .* \[model:flash\]/);

    // Appending a new milestone with recommendedModel emits [model:...]
    const afterAppend = updateRoadmapMarkdownInPlace(roadmapPath, {
      id: 'R42',
      title: 'Appended Milestone',
      status: 'PLANNED',
      recommendedModel: 'hydrogen',
      targetDate: '2027-01-15'
    });
    assert.equal(afterAppend[2].recommendedModel, 'hydrogen');
    assert.match(fs.readFileSync(roadmapPath, 'utf8'), /- \[ \] \*\*\[R42\]\*\* Appended Milestone \[model:hydrogen\] \*\(2027-01-15\)\*/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ===========================================================================
// 2. Canonical Tag & Model Resolver (`model-catalog.mjs` & `worker-launcher.mjs`)
// ===========================================================================

test('resolveModelIdForTag & buildCanonicalModelTags - Happy Path: resolves family aliases (latest Medium), effort variants, exact IDs, and matches UI resolver', () => {
  assert.equal(resolveModelIdForTag('hydrogen'), 'gemini-4-hydrogen-medium');
  assert.equal(resolveModelIdForTag('hydrogen-high'), 'gemini-4-hydrogen-high');
  assert.equal(resolveModelIdForTag('hydrogen-xhigh'), 'gemini-4-hydrogen-xhigh');
  assert.equal(resolveModelIdForTag('carbon'), 'gemini-4-carbon-medium');
  assert.equal(resolveModelIdForTag('carbon-low'), 'gemini-4-carbon-low');
  assert.equal(resolveModelIdForTag('argon'), 'gemini-4-argon-medium');
  assert.equal(resolveModelIdForTag('flash'), 'gemini-3.8-flash-medium');
  assert.equal(resolveModelIdForTag('flash-high'), 'gemini-3.8-flash-high');
  assert.equal(resolveModelIdForTag('opus'), 'claude-opus-5-5-medium');
  assert.equal(resolveModelIdForTag('opus-max'), 'claude-opus-5-5-max');
  assert.equal(resolveModelIdForTag('claude-sonnet-high'), 'claude-sonnet-5-5-high');
  assert.equal(resolveModelIdForTag('orchestrator'), 'gemini-pro-orchestrator');
  assert.equal(resolveModelIdForTag('orchestrator-argon'), 'gemini-pro-orchestrator-argon');
  assert.equal(resolveModelIdForTag('gpt-oss'), 'openai/gpt-oss-120b-maas');
  assert.equal(resolveModelIdForTag('default'), 'default');
  assert.equal(resolveModelIdForTag('gemini-4-carbon-high'), 'gemini-4-carbon-high');
  assert.equal(resolveModelIdForTag('[model:Carbon-High]'), 'gemini-4-carbon-high');
  assert.equal(resolveModelIdForTag('quantum-model'), null);
  assert.equal(resolveModelIdForTag('carbon-xhigh'), null);

  // Prefers latest discovered family version (e.g. Gemini 5 Hydrogen over Gemini 4 Hydrogen)
  const futureCatalog = [
    ...DEFAULT_AGY_MODELS,
    { id: 'gemini-5-hydrogen-low', label: 'Gemini 5 Hydrogen (Low)' },
    { id: 'gemini-5-hydrogen-medium', label: 'Gemini 5 Hydrogen (Medium)' },
    { id: 'gemini-5-hydrogen-high', label: 'Gemini 5 Hydrogen (High)' }
  ];
  assert.equal(resolveModelIdForTag('hydrogen', futureCatalog), 'gemini-5-hydrogen-medium');
  assert.equal(resolveModelIdForTag('hydrogen-high', futureCatalog), 'gemini-5-hydrogen-high');
  assert.equal(uiResolveModelIdForTag('hydrogen', futureCatalog), 'gemini-5-hydrogen-medium');

  // Verify parity between core and UI resolvers across all canonical tags
  const canonical = buildCanonicalModelTags(DEFAULT_AGY_MODELS);
  for (const [tag, expectedId] of Object.entries(canonical)) {
    assert.equal(resolveModelIdForTag(tag, DEFAULT_AGY_MODELS), expectedId);
    assert.equal(uiResolveModelIdForTag(tag, DEFAULT_AGY_MODELS), expectedId);
  }
});

test('resolveModelIdForTag, buildCanonicalModelTags & getAvailableModelsCatalog - Failure Paths 1 & 2: strict input validation', () => {
  clearModelCatalogCache();
  assert.throws(() => resolveModelIdForTag(''), {
    name: 'TypeError',
    message: /CRITICAL: tag must be a non-empty string\./
  });
  assert.throws(() => resolveModelIdForTag(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: tag must be a non-empty string\./
  });
  assert.throws(() => resolveModelIdForTag('carbon', /** @type {any} */ ('bad')), {
    name: 'TypeError',
    message: /CRITICAL: availableModels must be an Array/
  });
  assert.throws(() => resolveModelIdForTag('bad tag!'), {
    name: 'Error',
    message: /CRITICAL: Invalid model tag/
  });

  assert.throws(() => uiResolveModelIdForTag(''), TypeError);
  assert.throws(() => uiResolveModelIdForTag('carbon', /** @type {any} */ (123)), TypeError);
  assert.throws(() => uiResolveModelIdForTag('...'), Error);

  assert.throws(() => buildCanonicalModelTags(/** @type {any} */ (null)), TypeError);
  assert.throws(() => buildCanonicalModelTags(/** @type {any} */ ({})), TypeError);

  assert.throws(() => getAvailableModelsCatalog(/** @type {any} */ (null)), TypeError);
  assert.throws(() => getAvailableModelsCatalog({ refresh: /** @type {any} */ (1) }), {
    name: 'TypeError',
    message: /CRITICAL: options\.refresh must be a boolean/
  });
});

// ===========================================================================
// 3. Roadmap Mutations & Worker Title Formatting (`roadmap-mutations.mjs` & `worker-launcher.mjs`)
// ===========================================================================

test('addRoadmapItem, setRoadmapItemModel & formatWorkerSessionTitle - Happy Path & Failure Paths: validates model tags and strips unquoted [model:...] from worker titles', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r40-mut-')).replace(/\\/g, '/');
  try {
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    fs.mkdirSync(path.join(root, '.solony'), { recursive: true });
    fs.writeFileSync(path.join(root, '.solony', 'workspace.json'), JSON.stringify({ workspaceId: 'demo', name: 'Demo', roadmap: [] }));

    const r1 = addRoadmapItem(root, {
      title: 'Core Architecture',
      issues: [10],
      recommendedModel: 'carbon',
      targetDate: '2026-12-20'
    });
    assert.equal(r1.item.id, 'R1');
    assert.equal(r1.item.recommendedModel, 'carbon');

    const r1Sub = addRoadmapItem(root, {
      parentId: 'R1',
      title: 'Fast Scanner [model:flash-high]'
    });
    assert.equal(r1Sub.item.id, 'R1.1');
    assert.equal(r1Sub.item.recommendedModel, 'flash-high');
    assert.equal(r1Sub.item.title, 'Fast Scanner');

    const updated = setRoadmapItemModel(root, { id: 'R1', recommendedModel: 'hydrogen-xhigh' });
    assert.equal(updated.item.recommendedModel, 'hydrogen-xhigh');
    assert.equal(updated.resolvedModelId, 'gemini-4-hydrogen-xhigh');
    assert.equal(updated.item.targetDate, '2026-12-20');

    const roadmap = getWorkspaceRoadmap(root);
    assert.equal(roadmap.items[0].recommendedModel, 'hydrogen-xhigh');
    assert.equal(roadmap.items[0].subTasks[0].recommendedModel, 'flash-high');

    // Strips unquoted [model:...] from worker title/prompt while keeping backticked `[model:...]`
    assert.equal(
      formatWorkerSessionTitle({ title: 'Core Architecture [model:carbon] [#10]', roadmapItemId: 'R1', issue: '#10' }),
      '[R1][#10] Core Architecture'
    );
    assert.equal(
      formatWorkerSessionTitle({ title: 'Support `[model:...]` Tags', roadmapItemId: 'R40' }),
      '[R40] Support `[model:...]` Tags'
    );
    const prep = prepareWorkerLaunch(root, {
      milestoneId: 'R1',
      title: 'Core Architecture [model:carbon]',
      branchStrategy: 'current_branch',
      model: 'gemini-4-carbon-medium'
    });
    assert.doesNotMatch(prep.prompt, /\[model:carbon\]/);

    // Failure Paths
    assert.throws(
      () => addRoadmapItem(root, { title: 'Bad Model', recommendedModel: 'unknown-xyz' }),
      /CRITICAL: Unknown recommendedModel/
    );
    assert.throws(
      () => addRoadmapItem(root, { title: 'Conflicting', recommendedModel: 'carbon', model: 'argon' }),
      /CRITICAL: Pass either recommendedModel or model/
    );
    assert.throws(
      () => addRoadmapItem(root, { title: 'Bad inline [model:bad tag!]' }),
      /CRITICAL: Malformed inline \[model:\.\.\.\] tag/
    );
    assert.throws(
      () => setRoadmapItemModel(root, { id: 'bad' }),
      /CRITICAL: id must match/
    );
    assert.throws(
      () => setRoadmapItemModel(root, { id: 'R1' }),
      /CRITICAL: recommendedModel \(string or null\) is required/
    );
    assert.throws(
      () => setRoadmapItemModel(root, { id: 'R99', recommendedModel: 'carbon' }),
      /CRITICAL: Roadmap item 'R99' not found/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ===========================================================================
// 4. Launch Worker Session Dropdown Auto-Preselection (`chip-picker.js` & `modals.js`)
// ===========================================================================

test('promptLaunchWorkerSession & buildLaunchWorkerForm - Happy Path & Failure Paths: preselects milestone recommendedModel on open and milestone changes while respecting manual overrides', async () => {
  const roadmap = [
    {
      id: 'R40',
      title: 'Inline Model Tags [#78]',
      status: 'PLANNED',
      recommendedModel: 'carbon',
      linkedIssues: [{ number: 78 }],
      subTasks: [
        { id: 'R40.1', title: 'Fast parser', status: 'PLANNED', done: false, recommendedModel: 'flash-high', linkedIssues: [] },
        { id: 'R40.2', title: 'Inherited parent model subtask', status: 'PLANNED', done: false, recommendedModel: null, linkedIssues: [] }
      ]
    },
    {
      id: 'R41',
      title: 'Deep Architecture Review',
      status: 'PLANNED',
      recommendedModel: 'hydrogen-high',
      linkedIssues: [],
      subTasks: []
    },
    {
      id: 'R42',
      title: 'Untagged Milestone',
      status: 'PLANNED',
      recommendedModel: null,
      linkedIssues: [],
      subTasks: []
    }
  ];

  // 1. Catalog propagates recommendedModel and inherits parent model for untagged subtasks
  const catalog = buildRoadmapPickerCatalog(roadmap);
  assert.equal(catalog.find((c) => c.id === 'R40').recommendedModel, 'carbon');
  assert.equal(catalog.find((c) => c.id === 'R40.1').recommendedModel, 'flash-high');
  assert.equal(catalog.find((c) => c.id === 'R40.2').recommendedModel, 'carbon');
  assert.equal(resolveRecommendedModelForMilestones(roadmap, ['R40.2'], DEFAULT_AGY_MODELS), 'gemini-4-carbon-medium');
  assert.equal(resolveRecommendedModelForMilestones(roadmap, ['R40.1'], DEFAULT_AGY_MODELS), 'gemini-3.8-flash-high');

  // 2. Launching directly from R40 preselects `gemini-4-carbon-medium` over `activeModelId`
  const doc1 = createModalDomHarness();
  const capturedPayloads = [];
  const confirmFromRoadmap = promptLaunchWorkerSession({
    doc: doc1,
    roadmap,
    issues: [{ number: 78, title: 'Model tags', state: 'OPEN', type: 'feature' }],
    availableModels: DEFAULT_AGY_MODELS,
    activeModelId: 'gemini-4-hydrogen-medium',
    preselectedMilestoneId: 'R40',
    preselectedTitle: 'Inline Model Tags',
    escapeHtml: (s) => String(s || ''),
    buildRoadmapOptions: () => '',
    apiCall: async (_url, _method, body) => {
      capturedPayloads.push(body);
      return { launchId: 'lw-r40', formattedTitle: '[R40][#78] Inline Model Tags', prompt: 'Start...' };
    },
    startConversation: async () => ({ conversationId: 'conv-r40' }),
    onCompleted: () => {}
  });
  assert.equal(doc1.getElementById('inp-lw-model').value, 'gemini-4-carbon-medium');
  await confirmFromRoadmap();
  assert.equal(capturedPayloads[0].model, 'gemini-4-carbon-medium');

  // 3. Opening empty `+ Worker` modal dynamically updates model on milestone selection & respects manual override
  const doc2 = createModalDomHarness();
  const confirmDynamic = promptLaunchWorkerSession({
    doc: doc2,
    roadmap,
    issues: [],
    availableModels: DEFAULT_AGY_MODELS,
    activeModelId: 'gemini-4-argon-medium',
    preselectedMilestoneId: '',
    preselectedTitle: '',
    escapeHtml: (s) => String(s || ''),
    buildRoadmapOptions: () => '',
    apiCall: async () => ({ formattedTitle: 'T', prompt: 'P' }),
    startConversation: async () => ({ conversationId: 'conv-dyn' }),
    onCompleted: () => {}
  });
  const modelSelect = doc2.getElementById('inp-lw-model');
  assert.equal(modelSelect.value, 'gemini-4-argon-medium');

  // Select R41 (`[model:hydrogen-high]`) -> switches to `gemini-4-hydrogen-high`
  confirmDynamic.pickers.roadmap.addValue('R41');
  assert.equal(modelSelect.value, 'gemini-4-hydrogen-high');

  // Remove R41 -> resets back to `activeModelId` (`gemini-4-argon-medium`)
  confirmDynamic.pickers.roadmap.removeValue('R41');
  assert.equal(modelSelect.value, 'gemini-4-argon-medium');

  // Select untagged R42, then add tagged R40.1 (`flash-high`) -> selects `gemini-3.8-flash-high`
  confirmDynamic.pickers.roadmap.addValue('R42');
  assert.equal(modelSelect.value, 'gemini-4-argon-medium');
  confirmDynamic.pickers.roadmap.addValue('R40.1');
  assert.equal(modelSelect.value, 'gemini-3.8-flash-high');

  // User manually selects `claude-opus-5-5-max` -> changing milestones no longer overrides user choice
  modelSelect.value = 'claude-opus-5-5-max';
  modelSelect.onchange();
  confirmDynamic.pickers.roadmap.setSelected(['R40']);
  assert.equal(modelSelect.value, 'claude-opus-5-5-max');

  // 4. buildLaunchWorkerForm direct call preselects recommendedModel
  const formHtml = buildLaunchWorkerForm({
    title: 'Direct Form',
    roadmap,
    roadmapItemIds: ['R41'],
    availableModels: DEFAULT_AGY_MODELS,
    activeModelId: 'gemini-4-hydrogen-medium'
  });
  assert.match(formHtml, /<option value="gemini-4-hydrogen-high" selected>/);

  // 5. Failure Paths
  assert.throws(() => resolveRecommendedModelForMilestones(/** @type {any} */ ('bad'), ['R40']), TypeError);
  assert.throws(() => resolveRecommendedModelForMilestones([], /** @type {any} */ ('R40')), TypeError);
  assert.throws(() => resolveRecommendedModelForMilestones([], ['R40'], /** @type {any} */ ('bad')), TypeError);
});
