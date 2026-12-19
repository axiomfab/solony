import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/model-picker.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/modals.js';

import {
  DEFAULT_AGY_MODELS,
  LEGACY_AGY_MODELS,
  MODEL_CATALOG_TTL_MS,
  buildCanonicalModelTags,
  clearModelCatalogCache,
  discoverAvailableModels,
  discoverAvailableModelsAsync,
  fetchLiveLanguageServerModelsAsync,
  formatModelDisplayLabel,
  getAvailableModelsCatalogAsync,
  getModelCatalogForState,
  labelToModelId,
  parseBinaryModelLabels,
  parseLanguageServerModelConfig,
  resetHydrationState,
  resolveModelIdForTag,
  setModelCatalogSnapshot,
  validateIssueModelTag,
  waitForHydrationIdle
} from '../src/core/solony-core.mjs';

const {
  buildIssueModelPickerOptions,
  renderIssueModelPicker,
  resolveRecommendedModelTooltip
} = globalThis.SolonyCards;
const {
  buildLaunchWorkerForm,
  resolveRecommendedModelForIssues,
  resolveModelIdForTag: uiResolveModelIdForTag
} = globalThis.SolonyModals;

const SAMPLE_LS_PAYLOAD = {
  clientModelConfigs: [
    { label: 'Gemini Carbon (Medium)', modelId: 'gemini-4-carbon-medium', modelOrAlias: { model: 'M_CARBON_M' } },
    { label: 'Gemini Carbon (High)', modelId: 'gemini-4-carbon-high', modelOrAlias: { model: 'M_CARBON_H' } },
    { label: 'Gemini Helium (High)', modelId: 'gemini-helium-high', tagTitle: 'New', modelOrAlias: { model: 'M_HELIUM_H' } },
    { label: 'Gemini Helium (XHigh)', modelId: 'gemini-helium-xhigh', tagTitle: 'New', modelOrAlias: { model: 'M_HELIUM_XH' } },
    { label: 'Gemini Helium (Medium)', modelId: 'gemini-helium-medium', tagTitle: 'New', modelOrAlias: { model: 'M_HELIUM_M' } },
    { label: 'Gemini Helium (Low)', modelId: 'gemini-helium-low', tagTitle: 'New', modelOrAlias: { model: 'M_HELIUM_L' } },
    { label: 'Gemini Neon (High)', modelId: 'gemini-4-neon-high', tagTitle: 'New', modelOrAlias: { model: 'M_NEON_H' } },
    { label: 'Gemini Neon (Medium)', modelId: 'gemini-4-neon-medium', tagTitle: 'New', modelOrAlias: { model: 'M_NEON_M' } },
    { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', tagTitle: 'New', modelOrAlias: { model: 'M_ORCH_N' } },
    { label: 'Orchestrator (Carbon)', modelId: 'gemini-pro-orchestrator', tagTitle: 'New', modelOrAlias: { model: 'M_ORCH_C' } },
    { label: 'Disabled Old Model (Medium)', modelId: 'gemini-old-medium', disabled: true, modelOrAlias: { model: 'M_OLD' } }
  ],
  clientModelSorts: [
    {
      name: 'Recommended',
      groups: [
        {
          modelLabels: [
            'Gemini Neon (High)',
            'Gemini Neon (Medium)',
            'Gemini Helium (High)',
            'Gemini Helium (XHigh)',
            'Gemini Helium (Medium)',
            'Gemini Helium (Low)',
            'Gemini Carbon (Medium)',
            'Gemini Carbon (High)',
            'Orchestrator (Neon)',
            'Orchestrator (Carbon)'
          ]
        }
      ]
    }
  ],
  defaultOverrideModelConfig: { modelOrAlias: { model: 'M_NEON_H' } }
};

test('parseLanguageServerModelConfig (#205) - Happy Path: parses live LS models, respects sort order, excludes disabled, resolves default', () => {
  const parsed = parseLanguageServerModelConfig(SAMPLE_LS_PAYLOAD);
  assert.equal(parsed.defaultModelId, 'gemini-4-neon-high');
  assert.equal(parsed.models[0].id, 'gemini-4-neon-high');
  assert.equal(parsed.models[0].badge, 'New');
  assert.ok(parsed.models.some((m) => m.id === 'gemini-helium-xhigh' && m.label === 'Gemini Helium (XHigh)'));
  assert.ok(parsed.models.some((m) => m.id === 'gemini-pro-orchestrator-neon' && m.label === 'Orchestrator (Neon)'));
  assert.equal(parsed.models.some((m) => m.id === 'gemini-old-medium'), false, 'disabled models must be filtered out');
});

test('parseLanguageServerModelConfig (#205) - Failure Paths 1 & 2: rejects invalid payload or missing clientModelConfigs', () => {
  assert.throws(() => parseLanguageServerModelConfig(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: Language Server model config payload must be a plain object\./
  });
  assert.throws(() => parseLanguageServerModelConfig(/** @type {any} */ ({ clientModelConfigs: 'bad' })), {
    name: 'TypeError',
    message: /CRITICAL: Language Server payload\.clientModelConfigs must be an Array\./
  });
});

test('fetchLiveLanguageServerModelsAsync (#205) - Happy Path & Failure Paths: queries LS RPC with CSRF header and degrades gracefully on error', async () => {
  const seenCalls = [];
  const res = await fetchLiveLanguageServerModelsAsync({
    lsAddress: '127.0.0.1:41234',
    csrfToken: 'test-csrf-token',
    requestFn: async (scheme, host, port, path, headers, body) => {
      seenCalls.push({ scheme, host, port, path, headers, body });
      return { statusCode: 200, body: JSON.stringify(SAMPLE_LS_PAYLOAD) };
    }
  });
  assert.ok(res);
  assert.equal(res.source, 'language_server');
  assert.equal(res.defaultModelId, 'gemini-4-neon-high');
  assert.equal(seenCalls.length, 1);
  assert.equal(seenCalls[0].path, '/exa.language_server_pb.LanguageServerService/GetCascadeModelConfigData');
  assert.equal(seenCalls[0].headers['X-Codeium-Csrf-Token'], 'test-csrf-token');

  // Graceful null when lsAddress is absent or RPC fails
  assert.equal(await fetchLiveLanguageServerModelsAsync({ lsAddress: null }), null);
  assert.equal(await fetchLiveLanguageServerModelsAsync({
    lsAddress: '127.0.0.1:41234',
    requestFn: async () => { throw new Error('ECONNREFUSED'); }
  }), null);

  // Failure paths: strict input validation
  await assert.rejects(() => fetchLiveLanguageServerModelsAsync(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: options must be a plain object/
  });
  await assert.rejects(() => fetchLiveLanguageServerModelsAsync({ timeoutMs: -10 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.timeoutMs must be a positive finite number/
  });
});

test('discoverAvailableModelsAsync (#205) - Happy Path: live LS replaces retired models, honors 8-min TTL cache, supports forceRefresh, and falls back to binary', async () => {
  clearModelCatalogCache();
  let rpcCalls = 0;
  const requestFn = async () => {
    rpcCalls += 1;
    return { statusCode: 200, body: JSON.stringify(SAMPLE_LS_PAYLOAD) };
  };

  const t0 = 1_000_000;
  const first = await discoverAvailableModelsAsync({
    lsAddress: '127.0.0.1:41234',
    csrfToken: 'tok',
    requestFn,
    binaryPath: null,
    brainDir: null,
    nowMs: t0
  });
  assert.equal(first.source, 'language_server');
  assert.equal(first.activeModelId, 'gemini-4-neon-high');
  assert.equal(rpcCalls, 1);
  assert.ok(first.models.some((m) => m.id === 'gemini-helium-medium'));
  assert.equal(first.models.some((m) => m.id.includes('argon') || m.id.includes('flash') || m.id.includes('gpt-oss')), false);

  // Within TTL -> cached (no extra RPC call)
  const cached = await discoverAvailableModelsAsync({
    lsAddress: '127.0.0.1:41234',
    csrfToken: 'tok',
    requestFn,
    binaryPath: null,
    brainDir: null,
    nowMs: t0 + MODEL_CATALOG_TTL_MS - 1000
  });
  assert.equal(rpcCalls, 1);
  assert.equal(cached.models.length, first.models.length);

  // forceRefresh=true -> bypasses TTL
  await discoverAvailableModelsAsync({
    lsAddress: '127.0.0.1:41234',
    csrfToken: 'tok',
    requestFn,
    binaryPath: null,
    brainDir: null,
    forceRefresh: true,
    nowMs: t0 + 1000
  });
  assert.equal(rpcCalls, 2);

  // After TTL expires -> re-fetches
  await discoverAvailableModelsAsync({
    lsAddress: '127.0.0.1:41234',
    csrfToken: 'tok',
    requestFn,
    binaryPath: null,
    brainDir: null,
    nowMs: t0 + MODEL_CATALOG_TTL_MS + 5000
  });
  assert.equal(rpcCalls, 3);

  // Binary fallback when LS is unavailable -> replaces DEFAULT_AGY_MODELS and parses unversioned Gemini Helium & Orchestrator (Neon)
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-bin-models-'));
  try {
    const fakeBin = join(tmpDir, 'language_server.exe');
    writeFileSync(
      fakeBin,
      'noiseGemini Helium (High)noiseGemini Helium (Medium)noiseOrchestrator (Neon)noiseClaude Opus 5.5 (High)noise',
      'latin1'
    );
    const binRes = await discoverAvailableModelsAsync({
      lsAddress: null,
      binaryPath: fakeBin,
      brainDir: null,
      forceRefresh: true
    });
    assert.equal(binRes.source, 'binary');
    const ids = binRes.models.map((m) => m.id);
    assert.deepEqual(ids, ['gemini-helium-high', 'gemini-helium-medium', 'gemini-pro-orchestrator-neon', 'claude-opus-5-5-high']);
    assert.equal(ids.includes('gemini-4-argon-medium'), false, 'binary fallback must replace rather than merge stale models');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
    clearModelCatalogCache();
  }
});

test('discoverAvailableModelsAsync, parseBinaryModelLabels & getAvailableModelsCatalogAsync (#205) - Failure Paths 1 & 2', async () => {
  await assert.rejects(() => discoverAvailableModelsAsync(/** @type {any} */ ('bad')), {
    name: 'TypeError',
    message: /CRITICAL: options must be a plain object/
  });
  await assert.rejects(() => discoverAvailableModelsAsync({ forceRefresh: /** @type {any} */ ('yes') }), {
    name: 'TypeError',
    message: /CRITICAL: options\.forceRefresh must be a boolean/
  });
  assert.throws(() => parseBinaryModelLabels(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: rawContent must be a string\./
  });
  assert.throws(() => parseBinaryModelLabels(/** @type {any} */ (42)), TypeError);
  await assert.rejects(() => getAvailableModelsCatalogAsync({ refresh: /** @type {any} */ (1) }), {
    name: 'TypeError',
    message: /CRITICAL: options\.refresh must be a boolean/
  });
});

test('Unversioned Gemini Helium, updated Orchestrators & Legacy tag compatibility (#205)', () => {
  assert.equal(labelToModelId('Gemini Helium (XHigh)'), 'gemini-helium-xhigh');
  assert.equal(labelToModelId('Orchestrator (Neon)'), 'gemini-pro-orchestrator-neon');
  assert.equal(formatModelDisplayLabel('gemini-helium-xhigh', []), 'Gemini Helium (XHigh)');
  assert.equal(resolveModelIdForTag('helium', DEFAULT_AGY_MODELS), 'gemini-helium-medium');
  assert.equal(resolveModelIdForTag('helium-xhigh', DEFAULT_AGY_MODELS), 'gemini-helium-xhigh');
  assert.equal(resolveModelIdForTag('orchestrator-neon', DEFAULT_AGY_MODELS), 'gemini-pro-orchestrator-neon');
  assert.equal(uiResolveModelIdForTag('helium-xhigh', DEFAULT_AGY_MODELS), 'gemini-helium-xhigh');
  assert.equal(uiResolveModelIdForTag('orchestrator-neon', DEFAULT_AGY_MODELS), 'gemini-pro-orchestrator-neon');

  // Legacy tags still resolve and format cleanly for existing issues without appearing in DEFAULT_AGY_MODELS / canonicalTags
  assert.ok(LEGACY_AGY_MODELS.some((m) => m.id === 'gemini-4-argon-medium'));
  assert.equal(DEFAULT_AGY_MODELS.some((m) => m.id.includes('argon') || m.id.includes('flash') || m.id.includes('gpt-oss')), false);
  const canonical = buildCanonicalModelTags(DEFAULT_AGY_MODELS);
  assert.equal(canonical.helium, 'gemini-helium-medium');
  assert.equal(canonical['helium-xhigh'], 'gemini-helium-xhigh');
  assert.equal(canonical['orchestrator-neon'], 'gemini-pro-orchestrator-neon');
  assert.equal('argon' in canonical, false);
  assert.equal('flash' in canonical, false);
  assert.equal('gpt-oss' in canonical, false);
  assert.equal(resolveModelIdForTag('argon', DEFAULT_AGY_MODELS), 'gemini-4-argon-medium');
  assert.equal(formatModelDisplayLabel('gemini-4-argon-medium', DEFAULT_AGY_MODELS), 'Gemini 4 Argon (Medium)');
});

test('setModelCatalogSnapshot & getModelCatalogForState allowStaleOnPoll (#205) - Happy Path & Failure Paths', async () => {
  resetHydrationState();
  let discoverCalls = 0;
  const discoverFn = async () => {
    discoverCalls += 1;
    return { models: [{ id: 'gemini-helium-medium', label: 'Gemini Helium (Medium)' }], activeModelId: 'gemini-helium-medium' };
  };

  setModelCatalogSnapshot({
    models: [{ id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' }],
    activeModelId: 'gemini-4-neon-high'
  }, 1000);

  // Even far past TTL, allowStaleOnPoll=true must NOT trigger background discovery on 3s polling ticks
  const polled = getModelCatalogForState({ discoverFn, nowMs: 1000 + MODEL_CATALOG_TTL_MS * 5, allowStaleOnPoll: true });
  await waitForHydrationIdle();
  assert.equal(polled.hydrating, false);
  assert.equal(polled.activeModelId, 'gemini-4-neon-high');
  assert.equal(discoverCalls, 0);

  // Failure paths
  assert.throws(() => setModelCatalogSnapshot(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: catalog must be an object/
  });
  assert.throws(() => setModelCatalogSnapshot({ models: [], activeModelId: 'x' }, Number.NaN), {
    name: 'TypeError',
    message: /CRITICAL: nowMs must be a finite number/
  });
  resetHydrationState();
});

test('Inline Effort Picker (#206) - Happy Path: renders per-model supported effort pills, selection state, tooltips, persistence, and Launch Worker preselection', () => {
  const options = buildIssueModelPickerOptions(DEFAULT_AGY_MODELS, 'helium-xhigh');
  const helium = options.find((o) => o.tag === 'helium');
  const carbon = options.find((o) => o.tag === 'carbon');
  const orchGroup = options.find((o) => o.tag === 'orchestrator');

  assert.ok(helium);
  assert.equal(helium.isSelected, true);
  assert.equal(helium.selectedTier, 'xhigh');
  assert.deepEqual(helium.tiers.map((t) => t.effort), ['low', 'medium', 'high', 'xhigh']);
  assert.equal(helium.tiers.find((t) => t.effort === 'xhigh')?.isSelected, true);
  assert.equal(helium.tiers.find((t) => t.effort === 'high')?.isSelected, false);

  // Only effort tiers supported by each model are offered (Carbon has no XHigh/Max)
  assert.ok(carbon);
  assert.deepEqual(carbon.tiers.map((t) => t.effort), ['low', 'medium', 'high']);

  // Orchestrator variants group cleanly into Neon | Carbon pills without raw slug clutter (#209)
  assert.ok(orchGroup);
  assert.equal(orchGroup.isVariantGroup, true);
  assert.deepEqual(orchGroup.tiers.map((t) => t.tag), ['orchestrator-neon', 'orchestrator']);

  // Family-only tag (`neon`) highlights the default Medium tier pill
  const familyOnlyOptions = buildIssueModelPickerOptions(DEFAULT_AGY_MODELS, 'neon');
  const neon = familyOnlyOptions.find((o) => o.tag === 'neon');
  assert.equal(neon?.isSelected, true);
  assert.equal(neon?.selectedTier, 'medium');
  assert.equal(neon?.tiers.find((t) => t.effort === 'medium')?.isSelected, true);

  // Legacy tag (`argon`) is surfaced as selected legacy row at top without appearing for new selections
  const legacyOptions = buildIssueModelPickerOptions(DEFAULT_AGY_MODELS, 'argon');
  assert.equal(legacyOptions[0].tag, 'argon');
  assert.equal(legacyOptions[0].isSelected, true);
  assert.equal(legacyOptions[0].isLegacy, true);
  assert.equal(legacyOptions[0].label, 'Gemini 4 Argon (Medium)');

  // Rendered HTML includes effort tier pills, active state, and full model+effort tooltip
  const html = renderIssueModelPicker(206, 'helium-xhigh', DEFAULT_AGY_MODELS, { isOpen: true });
  assert.match(html, /Recommended model: Gemini Helium \(XHigh\) — click to change/);
  assert.match(html, /class="issue-model-tier-pill is-selected\b[^"]*"[^>]*data-issue-model-set="206" data-model-tag="helium-xhigh"/);
  assert.match(html, /data-issue-model-set="206" data-model-tag="neon-high"/);
  assert.doesNotMatch(html, /data-model-tag="carbon-xhigh"/);

  assert.equal(
    resolveRecommendedModelTooltip('neon-high', DEFAULT_AGY_MODELS),
    'Recommended model: Gemini Neon (High)'
  );

  // Validation/persistence accepts effort-qualified tags
  const validated = validateIssueModelTag('helium-xhigh', DEFAULT_AGY_MODELS);
  assert.deepEqual(validated, {
    tag: 'helium-xhigh',
    labelName: 'model:helium-xhigh',
    resolvedModelId: 'gemini-helium-xhigh'
  });

  // Launch Worker modal preselects the exact model + effort tier
  const issueList = [
    { number: 206, title: 'Effort picker', state: 'OPEN', type: 'feature', recommendedModel: 'helium-xhigh', labels: ['model:helium-xhigh'] }
  ];
  assert.equal(resolveRecommendedModelForIssues(issueList, ['#206'], DEFAULT_AGY_MODELS), 'gemini-helium-xhigh');
  const formHtml = buildLaunchWorkerForm({
    title: 'Effort picker',
    issueCatalog: issueList,
    issues: ['#206'],
    availableModels: DEFAULT_AGY_MODELS,
    activeModelId: 'gemini-4-neon-medium'
  });
  assert.match(formHtml, /id="inp-lw-model" value="gemini-helium-xhigh"/);
  assert.match(formHtml, /id="lw-model-trigger-label">Gemini Helium \(XHigh\)<\/span>/);
  assert.match(formHtml, /⊙ From #206/);
});
