import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import '../src/core/model-ranking.js';
import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/modals.js';

import {
  DEFAULT_AGY_MODELS,
  rankIssueModelComplexity,
  rankModelComplexity,
  summarizeIssueBundles
} from '../src/core/solony-core.mjs';

const { groupOpenIssuesIntoBundles } = globalThis.SolonyCards;
const { resolveRecommendedModelDetailsForIssues } = globalThis.SolonyModals;

test('rankModelComplexity (#210) - Happy Path: enforces full model strength hierarchy and effort-tier tie-breaking', () => {
  // Known hierarchy: orchestrator > opus > carbon > neon > sonnet > helium > hydrogen > legacy (argon, gpt-oss, flash)
  const ordered = [
    'flash',
    'gpt-oss',
    'argon',
    'hydrogen',
    'helium',
    'sonnet',
    'neon',
    'carbon',
    'opus',
    'orchestrator-argon',
    'orchestrator-hydrogen',
    'orchestrator-helium',
    'orchestrator-neon',
    'orchestrator-carbon',
    'orchestrator-opus'
  ];

  for (let i = 1; i < ordered.length; i += 1) {
    const weaker = ordered[i - 1];
    const stronger = ordered[i];
    assert.ok(
      rankModelComplexity(stronger) > rankModelComplexity(weaker),
      `Expected ${stronger} (${rankModelComplexity(stronger)}) > ${weaker} (${rankModelComplexity(weaker)})`
    );
  }

  // Bare `orchestrator` / `gemini-pro-orchestrator` maps to Orchestrator (Carbon)
  assert.equal(rankModelComplexity('orchestrator'), rankModelComplexity('orchestrator-carbon'));
  assert.equal(rankModelComplexity('gemini-pro-orchestrator'), rankModelComplexity('orchestrator-carbon'));
  assert.ok(rankModelComplexity('Orchestrator (Opus)') > rankModelComplexity('Orchestrator (Carbon)'));
  assert.ok(rankModelComplexity('Orchestrator (Carbon)') > rankModelComplexity('Orchestrator (Neon)'));
  assert.ok(rankModelComplexity('Orchestrator (Neon)') > rankModelComplexity('claude-opus-5-5-max'));

  // Effort tiers never override family boundaries (e.g. neon-low > helium-xhigh, carbon-low > neon-xhigh)
  assert.ok(rankModelComplexity('neon-low') > rankModelComplexity('helium-xhigh'));
  assert.ok(rankModelComplexity('carbon-low') > rankModelComplexity('neon-xhigh'));

  // Effort tiers break ties cleanly within the same family: low < medium (default) < high < xhigh < max
  const effortChain = ['neon-low', 'neon-medium', 'neon-high', 'neon-xhigh', 'neon-max'];
  for (let i = 1; i < effortChain.length; i += 1) {
    assert.ok(
      rankModelComplexity(effortChain[i]) > rankModelComplexity(effortChain[i - 1]),
      `Expected ${effortChain[i]} > ${effortChain[i - 1]}`
    );
  }
  assert.equal(rankModelComplexity('neon'), rankModelComplexity('neon-medium'));
  assert.equal(rankModelComplexity('model:neon_high'), rankModelComplexity('Gemini Neon (High)'));

  // Null / undefined / empty / default
  assert.equal(rankModelComplexity(null), 0);
  assert.equal(rankModelComplexity(undefined), 0);
  assert.equal(rankModelComplexity(''), 0);
  assert.equal(rankModelComplexity('default'), 0);

  // Alias parity
  assert.equal(rankIssueModelComplexity('neon'), rankModelComplexity('neon'));
});

test('rankModelComplexity (#210) - Happy Path: handles unknown/future models and live catalog metadata without New-badge distortion', () => {
  // New-badged Neon appearing above Carbon in live catalog must NOT flip Carbon > Neon
  const liveCatalogWithNewFirst = [
    { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)', badge: 'New' },
    { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)', badge: 'New' },
    { id: 'gemini-5-xenon-high', label: 'Gemini Xenon (High)', badge: 'New' },
    { id: 'gemini-5-xenon-medium', label: 'Gemini Xenon (Medium)', badge: 'New' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
    { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
    { id: 'gemini-5-krypton-xhigh', label: 'Gemini Krypton (XHigh)' },
    { id: 'gemini-5-krypton-medium', label: 'Gemini Krypton (Medium)' },
    { id: 'gemini-5-krypton-low', label: 'Gemini Krypton (Low)' },
    { id: 'gemini-5-radon-high', label: 'Gemini Radon (High)' },
    { id: 'gemini-5-radon-medium', label: 'Gemini Radon (Medium)' },
    { id: 'gemini-helium-medium', label: 'Gemini Helium (Medium)' },
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini Hydrogen (Medium)' },
    { id: 'gemini-conductor-v2', label: 'Orchestrator (Krypton)' }
  ];

  // Known models respect known strength hierarchy regardless of dropdown order
  assert.ok(
    rankModelComplexity('carbon', liveCatalogWithNewFirst) > rankModelComplexity('neon', liveCatalogWithNewFirst),
    'Carbon must outrank New-badged Neon even when Neon is first in catalog'
  );
  assert.ok(
    rankModelComplexity('neon', liveCatalogWithNewFirst) > rankModelComplexity('helium', liveCatalogWithNewFirst)
  );

  // Unknown model without catalog is NOT silently demoted below lightweight models (helium / hydrogen / legacy)
  assert.ok(rankModelComplexity('krypton') > rankModelComplexity('helium'));
  assert.ok(rankModelComplexity('krypton') > rankModelComplexity('hydrogen'));
  assert.ok(rankModelComplexity('krypton') > rankModelComplexity('argon'));
  assert.ok(rankModelComplexity('carbon') > rankModelComplexity('krypton'));

  // Among unknown models in the live catalog:
  // 1) Effort ceiling capability outranks raw catalog index (krypton supports xhigh vs xenon only high)
  assert.ok(
    rankModelComplexity('krypton', liveCatalogWithNewFirst) > rankModelComplexity('xenon', liveCatalogWithNewFirst),
    'Unknown model with higher effort ceiling (xhigh) should outrank earlier-listed unknown model with lower ceiling (high)'
  );
  // 2) Same effort ceiling (xenon vs radon both max out at high): catalog position breaks ties
  assert.ok(
    rankModelComplexity('xenon', liveCatalogWithNewFirst) > rankModelComplexity('radon', liveCatalogWithNewFirst),
    'Earlier catalog position should break ties between unknown models with equal effort ceiling'
  );
  // 3) Effort tiers still break ties within the same unknown family
  assert.ok(
    rankModelComplexity('krypton-xhigh', liveCatalogWithNewFirst) > rankModelComplexity('krypton-low', liveCatalogWithNewFirst)
  );
  // 4) Future orchestrator recognized by catalog label even if ID omits "orchestrator"
  assert.ok(
    rankModelComplexity('gemini-conductor-v2', liveCatalogWithNewFirst) > rankModelComplexity('opus-max', liveCatalogWithNewFirst),
    'Catalog entry labeled Orchestrator must outrank all single models'
  );
});

test('Bundle & Modal model selection (#210) - Happy Path: core, cards.js, and modals.js agree on neon > helium, carbon > neon, and orchestrator', () => {
  const heliumNeonIssues = [
    { number: 1, title: 'Helium task', state: 'OPEN', labels: ['bundle:rank-check', 'wave:1', 'model:helium'], recommendedModel: 'helium', bundle: 'rank-check', wave: '1' },
    { number: 2, title: 'Neon task', state: 'OPEN', labels: ['bundle:rank-check', 'wave:1', 'model:neon'], recommendedModel: 'neon', bundle: 'rank-check', wave: '1' }
  ];

  // Core summarizeIssueBundles
  const coreSummary1 = summarizeIssueBundles(heliumNeonIssues, { availableModels: DEFAULT_AGY_MODELS });
  assert.equal(coreSummary1[0].recommendedModel, 'neon');

  // UI cards.js groupOpenIssuesIntoBundles
  const uiGroups1 = groupOpenIssuesIntoBundles(heliumNeonIssues, heliumNeonIssues, { availableModels: DEFAULT_AGY_MODELS });
  assert.equal(uiGroups1.length, 1);
  assert.equal(uiGroups1[0].recommendedModel, 'neon');

  // UI modals.js resolveRecommendedModelDetailsForIssues
  const modalDetails1 = resolveRecommendedModelDetailsForIssues(heliumNeonIssues, ['#1', '#2'], DEFAULT_AGY_MODELS);
  assert.ok(modalDetails1);
  assert.equal(modalDetails1.tag, 'neon');
  assert.equal(modalDetails1.modelId, 'gemini-4-neon-medium');

  // Neon + Carbon -> Carbon
  const neonCarbonIssues = [
    { number: 3, title: 'Neon task', state: 'OPEN', labels: ['bundle:nc', 'model:neon'], recommendedModel: 'neon', bundle: 'nc' },
    { number: 4, title: 'Carbon task', state: 'OPEN', labels: ['bundle:nc', 'model:carbon'], recommendedModel: 'carbon', bundle: 'nc' }
  ];
  assert.equal(summarizeIssueBundles(neonCarbonIssues)[0].recommendedModel, 'carbon');
  assert.equal(groupOpenIssuesIntoBundles(neonCarbonIssues)[0].recommendedModel, 'carbon');
  assert.equal(resolveRecommendedModelDetailsForIssues(neonCarbonIssues, ['#3', '#4'], DEFAULT_AGY_MODELS)?.tag, 'carbon');

  // Orchestrator (Neon) + Orchestrator (Carbon) + Opus -> Orchestrator (Carbon)
  const orchIssues = [
    { number: 5, title: 'Opus task', state: 'OPEN', labels: ['bundle:orch', 'model:opus'], recommendedModel: 'opus', bundle: 'orch' },
    { number: 6, title: 'Orch Neon', state: 'OPEN', labels: ['bundle:orch', 'model:orchestrator-neon'], recommendedModel: 'orchestrator-neon', bundle: 'orch' },
    { number: 7, title: 'Orch Carbon', state: 'OPEN', labels: ['bundle:orch', 'model:orchestrator'], recommendedModel: 'orchestrator', bundle: 'orch' }
  ];
  assert.equal(summarizeIssueBundles(orchIssues)[0].recommendedModel, 'orchestrator');
  assert.equal(groupOpenIssuesIntoBundles(orchIssues)[0].recommendedModel, 'orchestrator');
  assert.equal(resolveRecommendedModelDetailsForIssues(orchIssues, ['#5', '#6', '#7'], DEFAULT_AGY_MODELS)?.tag, 'orchestrator');

  // Deduplication & wiring verification
  const cardsSrc = readFileSync(resolve('sidecars/solony-panel/ui/cards.js'), 'utf8');
  const modalsSrc = readFileSync(resolve('sidecars/solony-panel/ui/modals.js'), 'utf8');
  const indexHtml = readFileSync(resolve('sidecars/solony-panel/ui/index.html'), 'utf8');
  const serverSrc = readFileSync(resolve('sidecars/solony-panel/server.mjs'), 'utf8');

  assert.equal(cardsSrc.includes('rankModelComplexityUi'), false, 'cards.js must not keep duplicated rankModelComplexityUi');
  assert.equal(modalsSrc.includes('rankModalModelComplexity'), false, 'modals.js must not keep duplicated rankModalModelComplexity');
  assert.ok(serverSrc.includes("'/ui/model-ranking.js'"), 'server.mjs must serve /ui/model-ranking.js');
  const rankingIdx = indexHtml.indexOf('/ui/model-ranking.js');
  const cardsIdx = indexHtml.indexOf('/ui/cards.js');
  const modalsIdx = indexHtml.indexOf('/ui/modals.js');
  assert.ok(rankingIdx > 0 && rankingIdx < cardsIdx && rankingIdx < modalsIdx, 'index.html must load /ui/model-ranking.js before cards.js and modals.js');
});

test('rankModelComplexity, summarizeIssueBundles & groupOpenIssuesIntoBundles (#210) - Failure Paths 1 & 2: strict input validation', () => {
  // Failure Path 1: invalid modelTag type
  assert.throws(() => rankModelComplexity(/** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: modelTag must be a string, null, or undefined\./
  });
  assert.throws(() => rankModelComplexity(/** @type {any} */ ({})), {
    name: 'TypeError',
    message: /CRITICAL: modelTag must be a string, null, or undefined\./
  });

  // Failure Path 2: invalid availableModels / options
  assert.throws(() => rankModelComplexity('neon', /** @type {any} */ ('bad')), {
    name: 'TypeError',
    message: /CRITICAL: availableModels must be an Array when provided\./
  });
  assert.throws(() => summarizeIssueBundles([], /** @type {any} */ ('bad')), {
    name: 'TypeError',
    message: /CRITICAL: options must be a plain object when provided\./
  });
  assert.throws(() => groupOpenIssuesIntoBundles([], [], /** @type {any} */ ('bad')), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a plain object when provided\./
  });
});
