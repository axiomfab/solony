import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildArchiveWrapUpPlan,
  buildCurrentBranchLaunchWarning,
  executeAgentApiNewConversation,
  executeArchiveWrapUpPipeline,
  executeArchiveWrapUpPipelineAsync,
  mergeSessionBranch,
  prepareWorkerLaunch,
  prepareWorkerLaunchAsync,
  returnCheckoutToBaseBranch,
  returnCheckoutToBaseBranchAsync,
  sanitizeArchiveWrapUpOptions
} from '../src/core/solony-core.mjs';

import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/modals.js';

const {
  isNonBaseFeatureBranch,
  buildCurrentBranchWarningHtml,
  buildLaunchWorkerForm,
  promptLaunchWorkerSession,
  resolveArchiveWrapUpDefaults,
  buildArchiveSessionForm,
  buildClientArchiveWrapUpPlan,
  promptArchiveSession
} = globalThis.SolonyModals;

function initTestRepo(prefix = 'solony-208-', defaultBranch = 'main') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  execFileSync('git', ['init', '-b', defaultBranch], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  writeFileSync(join(dir, 'README.md'), '# Repo\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function getCurrentBranch(dir) {
  return execFileSync('git', ['-C', dir, 'branch', '--show-current'], { encoding: 'utf8' }).trim();
}

test('returnCheckoutToBaseBranch & returnCheckoutToBaseBranchAsync (#208) - Happy Path: switches clean feature branch back to base, skips dirty tree, and honors explicit baseBranch', async () => {
  const repo = initTestRepo('solony-208-ret-');
  try {
    // Already on main -> no-op
    const already = returnCheckoutToBaseBranch(repo);
    assert.equal(already.switched, false);
    assert.equal(already.reason, 'already_on_base');
    assert.equal(already.currentBranch, 'main');

    // Create feature branch with commit
    execFileSync('git', ['-C', repo, 'checkout', '-b', 'feat/bundle-explorer-ui'], { stdio: 'ignore' });
    writeFileSync(join(repo, 'ui.txt'), 'v1\n', 'utf8');
    execFileSync('git', ['-C', repo, 'add', '.'], { stdio: 'ignore' });
    execFileSync('git', ['-C', repo, 'commit', '-m', 'feat: ui'], { stdio: 'ignore' });

    // Dirty tree -> does not switch by default, throws when strict: true
    writeFileSync(join(repo, 'dirty.txt'), 'uncommitted\n', 'utf8');
    const dirtyRes = returnCheckoutToBaseBranch(repo);
    assert.equal(dirtyRes.switched, false);
    assert.equal(dirtyRes.reason, 'dirty_worktree');
    assert.equal(getCurrentBranch(repo), 'feat/bundle-explorer-ui');

    assert.throws(() => returnCheckoutToBaseBranch(repo, { strict: true }), {
      message: /CRITICAL: Cannot switch canonical root/
    });

    // Clean tree -> switches back to main (sync)
    rmSync(join(repo, 'dirty.txt'));
    const switched = returnCheckoutToBaseBranch(repo);
    assert.equal(switched.switched, true);
    assert.equal(switched.reason, 'switched');
    assert.equal(switched.previousBranch, 'feat/bundle-explorer-ui');
    assert.equal(switched.currentBranch, 'main');
    assert.equal(getCurrentBranch(repo), 'main');

    // Async variant switches back from another feature branch
    execFileSync('git', ['-C', repo, 'checkout', '-b', 'feat/bundle-explorer-table'], { stdio: 'ignore' });
    const switchedAsync = await returnCheckoutToBaseBranchAsync(repo, { baseBranch: 'main' });
    assert.equal(switchedAsync.switched, true);
    assert.equal(switchedAsync.previousBranch, 'feat/bundle-explorer-table');
    assert.equal(switchedAsync.currentBranch, 'main');
    assert.equal(getCurrentBranch(repo), 'main');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('returnCheckoutToBaseBranch & returnCheckoutToBaseBranchAsync (#208) - Failure Paths 1 & 2: strict input validation throws CRITICAL errors', async () => {
  assert.throws(() => returnCheckoutToBaseBranch(''), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => returnCheckoutToBaseBranch('C:/non/existent/solony-208-path'), {
    name: 'Error',
    message: /CRITICAL: canonicalRoot does not exist/
  });
  const repo = initTestRepo('solony-208-ret-err-');
  try {
    assert.throws(() => returnCheckoutToBaseBranch(repo, /** @type {any} */ ([])), {
      name: 'TypeError',
      message: /CRITICAL: options must be a non-null plain object\./
    });
    assert.throws(() => returnCheckoutToBaseBranch(repo, { baseBranch: /** @type {any} */ (42) }), {
      name: 'TypeError',
      message: /CRITICAL: options\.baseBranch must be a string or null when provided\./
    });
    assert.throws(() => returnCheckoutToBaseBranch(repo, { strict: /** @type {any} */ ('yes') }), {
      name: 'TypeError',
      message: /CRITICAL: options\.strict must be a boolean when provided\./
    });
    await assert.rejects(() => returnCheckoutToBaseBranchAsync(repo, /** @type {any} */ (null)), {
      name: 'TypeError',
      message: /CRITICAL: options must be a non-null plain object\./
    });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('buildCurrentBranchLaunchWarning, prepareWorkerLaunch & executeAgentApiNewConversation (#208) - Happy Path & Failure Paths', async () => {
  // Failure paths for buildCurrentBranchLaunchWarning
  assert.throws(() => buildCurrentBranchLaunchWarning(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: gitMeta must be a non-null plain object\./
  });
  assert.throws(() => buildCurrentBranchLaunchWarning({ branch: 'feat/x' }, /** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: baseBranch must be a string or null when provided\./
  });

  // Base branch and already-merged branches produce null warning
  assert.equal(buildCurrentBranchLaunchWarning({ branch: 'main', isMerged: false }, 'main'), null);
  assert.equal(buildCurrentBranchLaunchWarning({ branch: 'feat/done', isMerged: true }, 'main'), null);

  const repo = initTestRepo('solony-208-launch-');
  const annotDir = mkdtempSync(join(tmpdir(), 'solony-208-annot-'));
  try {
    // On main: records baseBranch='main', no branchWarning
    const onMain = prepareWorkerLaunch(repo, {
      title: 'Worker 1',
      branchStrategy: 'current_branch'
    });
    assert.equal(onMain.worktree.baseBranch, 'main');
    assert.equal(onMain.launchConfig.baseBranch, 'main');
    assert.equal(onMain.branchWarning, undefined);

    // Switch checkout to an unmerged feature branch with a commit
    execFileSync('git', ['-C', repo, 'checkout', '-b', 'feat/bundle-explorer-ui'], { stdio: 'ignore' });
    writeFileSync(join(repo, 'feature1.txt'), 'hello\n', 'utf8');
    execFileSync('git', ['-C', repo, 'add', '.'], { stdio: 'ignore' });
    execFileSync('git', ['-C', repo, 'commit', '-m', 'feat: explorer ui'], { stdio: 'ignore' });

    const onFeat = prepareWorkerLaunch(repo, {
      title: 'Worker 2',
      branchStrategy: 'current_branch'
    });
    assert.equal(onFeat.worktree.branchName, 'feat/bundle-explorer-ui');
    assert.equal(onFeat.worktree.baseBranch, 'main');
    assert.equal(onFeat.launchConfig.baseBranch, 'main');
    assert.ok(onFeat.branchWarning);
    assert.equal(onFeat.branchWarning.code, 'UNMERGED_FEATURE_BRANCH');
    assert.equal(onFeat.branchWarning.currentBranch, 'feat/bundle-explorer-ui');
    assert.equal(onFeat.branchWarning.baseBranch, 'main');
    assert.equal(onFeat.branchWarning.aheadCount, 1);
    assert.match(onFeat.prompt, /\[Current Branch Warning:.*feat\/bundle-explorer-ui.*base branch: 'main'/);

    const onFeatAsync = await prepareWorkerLaunchAsync(repo, {
      title: 'Worker 2 Async',
      branchStrategy: 'current_branch'
    });
    assert.equal(onFeatAsync.worktree.baseBranch, 'main');
    assert.equal(onFeatAsync.branchWarning?.code, 'UNMERGED_FEATURE_BRANCH');

    // Pre-seeded session persists baseBranch and branchStrategy
    executeAgentApiNewConversation({
      message: onFeat.prompt,
      title: onFeat.formattedTitle,
      annotationsDir: annotDir,
      preparedLaunch: { canonicalRoot: repo, rawTitle: 'Worker 2', worktree: onFeat.worktree, launchConfig: onFeat.launchConfig },
      execFn: () => JSON.stringify({ conversationId: 'conv-208-seed' })
    });
    const sessionPath = join(repo, '.solony', 'sessions', 'conv-208-seed.json');
    assert.ok(existsSync(sessionPath));
    const seeded = JSON.parse(readFileSync(sessionPath, 'utf8'));
    assert.equal(seeded.baseBranch, 'main');
    assert.equal(seeded.branchStrategy, 'current_branch');
    assert.equal(seeded.isLinkedWorktree, false);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(annotDir, { recursive: true, force: true });
  }
});

test('In-place current_branch merge & archive wrap-up (#208) - End-to-End: merges in-place branch into base, deletes branch, and returns checkout to base on archive', async () => {
  const repo = initTestRepo('solony-208-e2e-');
  const annotDir = mkdtempSync(join(tmpdir(), 'solony-208-e2e-annot-'));
  try {
    mkdirSync(join(repo, '.solony', 'sessions'), { recursive: true });

    // Worker 1 runs in-place and switches HEAD to feat/bundle-explorer-ui
    execFileSync('git', ['-C', repo, 'checkout', '-b', 'feat/bundle-explorer-ui'], { stdio: 'ignore' });
    writeFileSync(join(repo, 'explorer.js'), 'export const explorer = true;\n', 'utf8');
    execFileSync('git', ['-C', repo, 'add', '.'], { stdio: 'ignore' });
    execFileSync('git', ['-C', repo, 'commit', '-m', 'feat: explorer'], { stdio: 'ignore' });

    const sess1Path = join(repo, '.solony', 'sessions', 'conv-inplace-1.json');
    writeFileSync(sess1Path, JSON.stringify({
      conversationId: 'conv-inplace-1',
      tier: 'ATOMIC',
      title: 'Explorer UI',
      workspaceRoot: repo,
      worktreePath: repo,
      isLinkedWorktree: false,
      branchStrategy: 'current_branch',
      baseBranch: 'main',
      git: { branch: 'feat/bundle-explorer-ui', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
    }, null, 2));

    // Merging an in-place session automatically switches canonical root to main and merges
    const mergeRes = mergeSessionBranch(repo, 'conv-inplace-1');
    assert.equal(mergeRes.merged, true);
    assert.equal(mergeRes.baseBranch, 'main');
    assert.equal(getCurrentBranch(repo), 'main');
    assert.ok(existsSync(join(repo, 'explorer.js')));

    // Worker 2 runs in-place on feat/bundle-explorer-table and archives WITHOUT merging but with returnToBaseBranch: true
    execFileSync('git', ['-C', repo, 'checkout', '-b', 'feat/bundle-explorer-table'], { stdio: 'ignore' });
    writeFileSync(join(repo, 'table.js'), 'export const table = true;\n', 'utf8');
    execFileSync('git', ['-C', repo, 'add', '.'], { stdio: 'ignore' });
    execFileSync('git', ['-C', repo, 'commit', '-m', 'feat: table'], { stdio: 'ignore' });

    const sess2Path = join(repo, '.solony', 'sessions', 'conv-inplace-2.json');
    writeFileSync(sess2Path, JSON.stringify({
      conversationId: 'conv-inplace-2',
      tier: 'ATOMIC',
      title: 'Explorer Table',
      workspaceRoot: repo,
      worktreePath: repo,
      isLinkedWorktree: false,
      branchStrategy: 'current_branch',
      baseBranch: 'main',
      git: { branch: 'feat/bundle-explorer-table', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
    }, null, 2));

    const plan = buildArchiveWrapUpPlan(
      { conversationId: 'conv-inplace-2', returnToBaseBranch: true },
      { baseBranch: 'main' }
    );
    assert.deepEqual(plan.map((s) => s.id), ['checkout_base', 'archive']);

    const sanitized = sanitizeArchiveWrapUpOptions({ conversationId: 'conv-inplace-2', returnToBaseBranch: true });
    assert.equal(sanitized.returnToBaseBranch, true);

    await executeArchiveWrapUpPipelineAsync(
      repo,
      { conversationId: 'conv-inplace-2', returnToBaseBranch: true },
      { archiveFn: (_r, id) => ({ session: { conversationId: id, archived: true } }) }
    );
    assert.equal(getCurrentBranch(repo), 'main');

    // Sync pipeline also supports returnToBaseBranch
    execFileSync('git', ['-C', repo, 'checkout', 'feat/bundle-explorer-table'], { stdio: 'ignore' });
    assert.equal(getCurrentBranch(repo), 'feat/bundle-explorer-table');
    executeArchiveWrapUpPipeline(
      repo,
      { conversationId: 'conv-inplace-2', returnToBaseBranch: true },
      { archiveFn: (_r, id) => ({ session: { conversationId: id, archived: true } }) }
    );
    assert.equal(getCurrentBranch(repo), 'main');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(annotDir, { recursive: true, force: true });
  }
});

test('Modal UI (#208) - Launch warning for current_branch on feature branch & Archive wrap-up options for in-place feature branch (Happy Path & Failure Paths)', async () => {
  // Failure paths
  assert.throws(() => isNonBaseFeatureBranch(/** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: branchName must be a string, null, or undefined\./
  });
  assert.throws(() => buildCurrentBranchWarningHtml(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null object\./
  });
  assert.throws(() => buildCurrentBranchWarningHtml(/** @type {any} */ ([])), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null object\./
  });

  // Happy paths for isNonBaseFeatureBranch & buildCurrentBranchWarningHtml
  assert.equal(isNonBaseFeatureBranch('main'), false);
  assert.equal(isNonBaseFeatureBranch('master'), false);
  assert.equal(isNonBaseFeatureBranch('HEAD'), false);
  assert.equal(isNonBaseFeatureBranch(null), false);
  assert.equal(isNonBaseFeatureBranch('feat/bundle-explorer-ui'), true);

  assert.equal(buildCurrentBranchWarningHtml({ branchStrategy: 'isolated_worktree', currentBranch: 'feat/bundle-explorer-ui' }), '');
  assert.equal(buildCurrentBranchWarningHtml({ branchStrategy: 'current_branch', currentBranch: 'main' }), '');
  const warnHtml = buildCurrentBranchWarningHtml({ branchStrategy: 'current_branch', currentBranch: 'feat/bundle-explorer-ui' });
  assert.match(warnHtml, /lw-branch-warning/);
  assert.match(warnHtml, /feat\/bundle-explorer-ui/);
  assert.match(warnHtml, /Dedicated Worktree/);

  // Launch modal renders warning initially when current_branch is on a feature branch
  const launchHtml = buildLaunchWorkerForm({
    title: 'Worker 2',
    branchStrategy: 'current_branch',
    currentBranch: 'feat/bundle-explorer-ui',
    availableModels: [{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }]
  });
  assert.match(launchHtml, /id="lw-branch-warning"/);
  assert.match(launchHtml, /feat\/bundle-explorer-ui/);

  // Interactive strategy switch updates #lw-branch-warning live
  const elements = new Map();
  const makeEl = (id, init = {}) => {
    const el = { id, value: '', innerHTML: '', textContent: '', style: {}, classList: { add() {}, remove() {} }, ...init };
    elements.set(id, el);
    return el;
  };
  makeEl('modal-overlay', { classList: { add() {}, remove() {} } });
  makeEl('modal-title');
  makeEl('modal-body');
  makeEl('modal-card', { classList: { add() {}, remove() {} } });
  makeEl('modal-confirm');
  makeEl('inp-lw-title', { value: 'Worker 2' });
  makeEl('inp-lw-branch-strategy', { value: 'current_branch' });
  makeEl('lw-branch-preview');
  makeEl('lw-branch-warning');
  const mockDoc = {
    getElementById: (id) => elements.get(id) || null,
    querySelectorAll: () => []
  };
  promptLaunchWorkerSession({
    doc: mockDoc,
    currentBranch: 'feat/bundle-explorer-ui',
    defaultBranchStrategy: 'current_branch',
    availableModels: [{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }],
    apiCall: async () => ({})
  });
  assert.match(elements.get('lw-branch-warning').innerHTML, /feat\/bundle-explorer-ui/);
  elements.get('inp-lw-branch-strategy').value = 'isolated_worktree';
  elements.get('inp-lw-branch-strategy').onchange();
  assert.equal(elements.get('lw-branch-warning').innerHTML, '');

  // Archive modal defaults & form for in-place feature branch worker
  const defaults = resolveArchiveWrapUpDefaults({
    conversationId: 'conv-inplace-ui',
    tier: 'ATOMIC',
    title: 'Explorer UI',
    isLinkedWorktree: false,
    baseBranch: 'main',
    progress: { percent: 100 },
    git: { branch: 'feat/bundle-explorer-ui', uncommittedFiles: 0, aheadCount: 2, isMerged: false }
  });
  assert.equal(defaults.isInPlaceFeatureBranch, true);
  assert.equal(defaults.baseBranch, 'main');
  assert.equal(defaults.defaultMergeWorktree, true);
  assert.equal(defaults.defaultReturnToBaseBranch, true);
  assert.equal(defaults.defaultPruneWorktree, true);

  const archHtml = buildArchiveSessionForm({
    sessionTitle: 'Explorer UI',
    isLinkedWorktree: false,
    isInPlaceFeatureBranch: true,
    isMerged: false,
    branch: 'feat/bundle-explorer-ui',
    baseBranch: 'main',
    defaultMergeWorktree: true,
    defaultReturnToBaseBranch: true,
    defaultPruneWorktree: true
  });
  assert.match(archHtml, /id="inp-arch-merge" checked/);
  assert.match(archHtml, /Merge feature branch \(<code>feat\/bundle-explorer-ui<\/code>\) into <code>main<\/code>/);
  assert.match(archHtml, /id="inp-arch-return-base" checked/);
  assert.match(archHtml, /Return checkout to <code>main<\/code> \(when clean\)/);
  assert.match(archHtml, /Delete feature branch after merge/);

  const clientPlan = buildClientArchiveWrapUpPlan({
    conversationId: 'conv-inplace-ui',
    mergeWorktree: true,
    returnToBaseBranch: true,
    pruneWorktree: true
  });
  assert.deepEqual(clientPlan.map((s) => s.id), ['merge', 'checkout_base', 'prune', 'archive']);

  // promptArchiveSession submits returnToBaseBranch: true when checked
  let submittedPayload = null;
  const archEls = new Map();
  const makeArchEl = (id, init = {}) => {
    const el = { id, value: '', checked: false, disabled: false, innerHTML: '', textContent: '', style: {}, classList: { add() {}, remove() {} }, ...init };
    archEls.set(id, el);
    return el;
  };
  makeArchEl('modal-overlay');
  makeArchEl('modal-title');
  makeArchEl('modal-body');
  makeArchEl('modal-card');
  makeArchEl('modal-confirm');
  makeArchEl('inp-arch-merge', { checked: false });
  makeArchEl('inp-arch-return-base', { checked: true });
  makeArchEl('inp-arch-prune', { checked: false, disabled: true });
  makeArchEl('inp-arch-push', { checked: false });
  const archDoc = {
    getElementById: (id) => archEls.get(id) || null,
    querySelectorAll: () => []
  };
  const confirmAction = promptArchiveSession({
    doc: archDoc,
    sess: {
      conversationId: 'conv-inplace-ui',
      tier: 'ATOMIC',
      title: 'Explorer UI',
      isLinkedWorktree: false,
      baseBranch: 'main',
      git: { branch: 'feat/bundle-explorer-ui', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
    },
    apiCall: async (_url, _method, payload) => {
      submittedPayload = payload;
      return {};
    },
    onCompleted: () => {}
  });
  await confirmAction();
  assert.equal(submittedPayload.returnToBaseBranch, true);
});
