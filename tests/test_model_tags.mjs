import test from 'node:test';
import assert from 'node:assert/strict';

import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/modals.js';

import {
  DEFAULT_AGY_MODELS,
  buildCanonicalModelTags,
  clearModelCatalogCache,
  getAvailableModelsCatalog,
  resolveModelIdForTag
} from '../src/core/solony-core.mjs';

const { buildIssuePickerCatalog } = globalThis.SolonyChipPicker;
const {
  buildLaunchWorkerForm,
  computeModelRecommendationBadgeState,
  promptLaunchWorkerSession,
  resolveModelIdForTag: uiResolveModelIdForTag,
  resolveRecommendedModelForIssues
} = globalThis.SolonyModals;

function createModalDomHarness() {
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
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

test('resolveModelIdForTag & buildCanonicalModelTags - Happy Path: resolves family aliases, effort variants, exact IDs, and matches UI resolver', () => {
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

  const futureCatalog = [
    ...DEFAULT_AGY_MODELS,
    { id: 'gemini-5-hydrogen-low', label: 'Gemini 5 Hydrogen (Low)' },
    { id: 'gemini-5-hydrogen-medium', label: 'Gemini 5 Hydrogen (Medium)' },
    { id: 'gemini-5-hydrogen-high', label: 'Gemini 5 Hydrogen (High)' }
  ];
  assert.equal(resolveModelIdForTag('hydrogen', futureCatalog), 'gemini-5-hydrogen-medium');
  assert.equal(resolveModelIdForTag('hydrogen-high', futureCatalog), 'gemini-5-hydrogen-high');
  assert.equal(uiResolveModelIdForTag('hydrogen', futureCatalog), 'gemini-5-hydrogen-medium');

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

test('promptLaunchWorkerSession & buildLaunchWorkerForm - Happy Path & Failure Paths: preselects issue model:<tag> label on open and issue selection changes while respecting manual overrides', async () => {
  const issues = [
    {
      number: 78,
      title: 'Model tags on issues',
      state: 'OPEN',
      type: 'feature',
      recommendedModel: 'carbon',
      labels: ['enhancement', 'model:carbon'],
      subIssues: [
        { number: 781, title: 'Fast parser', state: 'OPEN', type: 'task', recommendedModel: 'flash-high', labels: ['model:flash-high'] }
      ]
    },
    {
      number: 79,
      title: 'Deep Architecture Review',
      state: 'OPEN',
      type: 'feature',
      recommendedModel: 'hydrogen-high',
      labels: ['model:hydrogen-high']
    },
    {
      number: 80,
      title: 'Untagged Issue',
      state: 'OPEN',
      type: 'task',
      recommendedModel: null,
      labels: []
    }
  ];

  const catalog = buildIssuePickerCatalog(issues);
  assert.equal(catalog.find((c) => c.id === '#78').recommendedModel, 'carbon');
  assert.equal(catalog.find((c) => c.id === '#781').recommendedModel, 'flash-high');
  assert.equal(resolveRecommendedModelForIssues(issues, ['#78'], DEFAULT_AGY_MODELS), 'gemini-4-carbon-medium');
  assert.equal(resolveRecommendedModelForIssues(issues, ['#781'], DEFAULT_AGY_MODELS), 'gemini-3.8-flash-high');

  // 1. Launching directly from #78 preselects `gemini-4-carbon-medium` over `activeModelId` and marks `.is-model-preselected`
  const doc1 = createModalDomHarness();
  const capturedPayloads = [];
  const confirmFromIssue = promptLaunchWorkerSession({
    doc: doc1,
    issues,
    availableModels: DEFAULT_AGY_MODELS,
    activeModelId: 'gemini-4-hydrogen-medium',
    preselectedIssues: ['#78'],
    preselectedTitle: 'Model tags on issues',
    escapeHtml: (s) => String(s || ''),
    apiCall: async (_url, _method, body) => {
      capturedPayloads.push(body);
      return { launchId: 'lw-78', formattedTitle: '[#78] Model tags on issues', prompt: 'Start...' };
    },
    startConversation: async () => ({ conversationId: 'conv-78' }),
    onCompleted: () => {}
  });
  assert.equal(doc1.getElementById('inp-lw-model').value, 'gemini-4-carbon-medium');
  assert.equal(doc1.getElementById('inp-lw-model').classList.contains('is-model-preselected'), true);
  await confirmFromIssue();
  assert.equal(capturedPayloads[0].model, 'gemini-4-carbon-medium');

  // 2. Opening empty `+ Worker` modal dynamically updates model on issue selection & respects manual override
  const doc2 = createModalDomHarness();
  const confirmDynamic = promptLaunchWorkerSession({
    doc: doc2,
    issues,
    availableModels: DEFAULT_AGY_MODELS,
    activeModelId: 'gemini-4-neon-medium',
    preselectedTitle: '',
    escapeHtml: (s) => String(s || ''),
    apiCall: async () => ({ formattedTitle: 'T', prompt: 'P' }),
    startConversation: async () => ({ conversationId: 'conv-dyn' }),
    onCompleted: () => {}
  });
  const modelSelect = doc2.getElementById('inp-lw-model');
  assert.equal(modelSelect.value, 'gemini-4-neon-medium');

  // Select #79 (`model:hydrogen-high`) -> switches to `gemini-4-hydrogen-high`
  confirmDynamic.pickers.issues.addValue('#79');
  assert.equal(modelSelect.value, 'gemini-4-hydrogen-high');
  assert.equal(modelSelect.classList.contains('is-model-preselected'), true);

  // Remove #79 -> resets back to `activeModelId` (`gemini-4-neon-medium`)
  confirmDynamic.pickers.issues.removeValue('#79');
  assert.equal(modelSelect.value, 'gemini-4-neon-medium');
  assert.equal(modelSelect.classList.contains('is-model-preselected'), false);

  // Select untagged #80, then add tagged #781 (`flash-high`) -> stays on `gemini-4-neon-medium` for untagged then resolves #781
  confirmDynamic.pickers.issues.addValue('#80');
  assert.equal(modelSelect.value, 'gemini-4-neon-medium');
  confirmDynamic.pickers.issues.addValue('#781');
  assert.equal(modelSelect.value, 'gemini-3.8-flash-high');

  // User manually selects `claude-opus-5-5-high` -> changing issues no longer overrides user choice
  modelSelect.value = 'claude-opus-5-5-high';
  modelSelect.onchange();
  confirmDynamic.pickers.issues.setSelected(['#78']);
  assert.equal(modelSelect.value, 'claude-opus-5-5-high');

  // 3. buildLaunchWorkerForm direct call preselects recommendedModel with `.is-model-preselected`
  const formHtml = buildLaunchWorkerForm({
    title: 'Direct Form',
    issueCatalog: issues,
    issues: ['#79'],
    availableModels: DEFAULT_AGY_MODELS,
    activeModelId: 'gemini-4-hydrogen-medium'
  });
  assert.match(formHtml, /<option value="gemini-4-hydrogen-high" selected>/);
  assert.match(formHtml, /is-model-preselected/);
  assert.match(formHtml, /⊙ From #79/);

  const badgeState = computeModelRecommendationBadgeState(
    { sourceKind: 'issue', issueId: '#79', tag: 'hydrogen-high', modelId: 'gemini-4-hydrogen-high', modelLabel: 'Gemini 4 Hydrogen (High)' },
    'gemini-4-hydrogen-high'
  );
  assert.equal(badgeState.isPreselected, true);
  assert.equal(badgeState.text, '⊙ From #79');

  // 4. Failure Paths
  assert.throws(() => resolveRecommendedModelForIssues(/** @type {any} */ ('bad'), ['#78']), TypeError);
  assert.throws(() => resolveRecommendedModelForIssues([], /** @type {any} */ ('#78')), TypeError);
  assert.throws(() => resolveRecommendedModelForIssues([], ['#78'], /** @type {any} */ ('bad')), TypeError);
  assert.throws(() => computeModelRecommendationBadgeState(/** @type {any} */ ('bad'), 'default'), TypeError);
  assert.throws(() => computeModelRecommendationBadgeState(null, /** @type {any} */ (123)), TypeError);
});
