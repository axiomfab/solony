import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/core/model-ranking.js';
import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/model-picker.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/masonry.js';
import '../sidecars/solony-panel/ui/reconciler.js';
import '../sidecars/solony-panel/ui/modals.js';
import '../sidecars/solony-panel/ui/drag-drop.js';

const {
  formatDisplayPath,
  formatWorkspaceWorkerBadge,
  isSessionStale,
  isSessionResolvingMergeConflict,
  MERGE_CONFLICT_RESOLVING_TEXT,
  MERGE_CONFLICT_RESOLVED_RESUMING_TEXT,
  GIT_RESOLVING_LOCK_TOOLTIP,
  ARCHIVE_ACTIVE_WORKER_TOOLTIP,
  isNarrativeStalled,
  resolveSessionCheckpointStatus,
  resolveSessionProgressTone,
  resolveCardStatusTone,
  hasCardOpenPopover,
  isSessionProgressPulsing,
  stripLauncherMetadata,
  resolveSessionNarrative,
  resolveArchiveProgressNarrative,
  hasActiveArchiveWrapUpInState,
  formatModelDisplayLabel,
  resolveProgressBarTooltip,
  resolveSessionNarrativeTooltip,
  formatNarrativeHtml,
  renderWorkspaceTabs,
  renderWorkspaceTabPanel,
  renderProgramWorkspaceSection,
  renderProgramPortfolioPanel,
  renderGitStatusPills,
  resolveDefaultCommitMessage,
  renderGitChipIcon,
  renderGitStatusChip,
  renderSessionIssueLink,
  resolveSessionIssues,
  renderSessionIssueLinks,
  formatArtifactsTooltip,
  resolveRecommendedModelTooltip,
  renderRecommendedModelIcon,
  renderSessionCard,
  resolveInitialScratchExpanded,
  persistScratchExpanded,
  resolveInitialHideIdleWorkspaces,
  persistHideIdleWorkspaces,
  resolveInitialWorkspaceCollapseState,
  persistWorkspaceCollapseState,
  resolveInitialMinimizedCardIds,
  persistMinimizedCardIds,
  syncMinimizedCardIdsFromState,
  dismissOverflowMenus,
  adjustGitDropdownPlacement,
  formatCardDisplayTitle,
  formatRelativeTime,
  VALID_SORT_MODES,
  DEFAULT_SORT_MODE,
  resolveInitialWorkersSortMode,
  persistWorkersSortMode,
  renderWorkersSortSelect,
  sortBoardCards,
  classifyGitErrorForUi
} = globalThis.SolonyCards;
const { reconcileWorkersBoard } = globalThis.SolonyReconciler;
const {
  openModal,
  closeModal,
  formatLaunchErrorMessage,
  buildEditSessionForm,
  buildModelOptionsHtml,
  resolveRecommendedModelDetailsForIssues,
  computeModelRecommendationBadgeState,
  buildLaunchWorkerForm,
  resolveArchiveWrapUpDefaults,
  buildClientArchiveWrapUpPlan,
  extractArchiveErrorMessage,
  buildArchiveSessionForm,
  buildEnrollWorkspaceForm,
  promptLaunchWorkerSession,
  promptEditSession,
  promptArchiveSession,
  promptEnrollWorkspace
} = globalThis.SolonyModals;
const { destroySortables, initWorkspaceDragAndDrop, initProgramDragAndDrop } = globalThis.SolonyDragDrop;

test('renderWorkspaceTabs - Happy Path: renders Issues and Workers tabs with active state and counts', () => {
  const htmlIssues = renderWorkspaceTabs('issues', {
    issuesCount: 2,
    workersCount: 4,
    hasActiveWorking: true
  });
  assert.match(htmlIssues, /data-tab="issues"/);
  assert.match(htmlIssues, /data-tab="workers"/);
  assert.doesNotMatch(htmlIssues, /data-tab="roadmap"/);
  assert.match(htmlIssues, /class="tab-btn active"[^>]*data-tab="issues"/);
  assert.match(htmlIssues, /<span class="tab-count">2<\/span>/);
  assert.match(htmlIssues, /<span class="tab-count">4<\/span>/);
  assert.match(htmlIssues, /working-dots/);

  const htmlWorkers = renderWorkspaceTabs('workers', {
    issuesCount: 1,
    workersCount: 0,
    hasActiveWorking: false
  });
  assert.match(htmlWorkers, /class="tab-btn active"[^>]*data-tab="workers"/);
  assert.doesNotMatch(htmlWorkers, /working-dots/);
});

test('renderWorkspaceTabs - Failure Path 1 & 2: invalid activeTab or counts throws TypeError', () => {
  assert.throws(() => renderWorkspaceTabs('invalid_tab', { issuesCount: 1, workersCount: 1 }), {
    name: 'TypeError',
    message: /CRITICAL: activeTab must be "issues" or "workers"\./
  });
  assert.throws(() => renderWorkspaceTabs('issues', null), {
    name: 'TypeError',
    message: /CRITICAL: counts must be an object/
  });
  assert.throws(() => renderWorkspaceTabs('issues', { issuesCount: 1, workersCount: -1 }), {
    name: 'TypeError',
    message: /CRITICAL: counts must be an object/
  });
});

test('renderGitStatusPills - Happy Path: renders Merged, Ahead, Uncommitted, and Clean status pills', () => {
  const mergedClean = renderGitStatusPills({ branch: 'feat/r1', uncommittedFiles: 0, aheadCount: 0, isMerged: true }, false);
  assert.match(mergedClean, /pill-merged[^>]*>✓ Merged<\/span>/);
  assert.match(mergedClean, /pill-clean[^>]*>✓ Clean<\/span>/);

  const aheadDirty = renderGitStatusPills({ branch: 'feat/r1', uncommittedFiles: 3, aheadCount: 2, isMerged: false }, false);
  assert.match(aheadDirty, /pill-ahead[^>]*>↑2 ahead<\/span>/);
  assert.match(aheadDirty, /pill-dirty[^>]*>● 3 uncommitted<\/span>/);
  assert.doesNotMatch(aheadDirty, /pill-clean/);
});

test('renderGitStatusPills - Failure Path 1 & 2: invalid git object or non-boolean isScratch throws TypeError', () => {
  assert.throws(() => renderGitStatusPills(null, false), {
    name: 'TypeError',
    message: /CRITICAL: git must be a non-null object\./
  });
  assert.throws(() => renderGitStatusPills({ branch: 'main' }, 'no'), {
    name: 'TypeError',
    message: /CRITICAL: isScratch must be a boolean\./
  });
});

test('renderGitStatusChip - Happy Path: renders consolidated Git status chip and worktree cleanup dropdown', () => {
  const mergedSession = {
    conversationId: 'sess-r7-merged',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/r7',
    git: { branch: 'feat/r7-git-chip', uncommittedFiles: 0, aheadCount: 0, isMerged: true }
  };
  const mergedChipHtml = renderGitStatusChip(mergedSession, { isScratch: false, isOpen: true });
  assert.match(mergedChipHtml, /class="git-chip-wrap is-open"/);
  assert.match(mergedChipHtml, /data-git-chip-toggle="sess-r7-merged"/);
  assert.match(mergedChipHtml, /feat\/r7-git-chip/);
  assert.match(mergedChipHtml, /✓ Merged/);
  assert.match(mergedChipHtml, /✓ Clean/);
  assert.match(mergedChipHtml, /data-cleanup-worktree="sess-r7-merged"/);
  assert.match(mergedChipHtml, /Prune worktree &amp; delete branch/);

  const prunedSession = {
    conversationId: 'sess-r7-pruned',
    isLinkedWorktree: false,
    worktreePath: null,
    cleanedWorktreePath: 'C:/repo/.solony/worktrees/r7',
    cleanedBranch: 'feat/r7-git-chip',
    git: {
      branch: 'main',
      cleanedBranch: 'feat/r7-git-chip',
      uncommittedFiles: 0,
      aheadCount: 0,
      isMerged: true,
      worktreeCleaned: true
    }
  };
  const prunedChipHtml = renderGitStatusChip(prunedSession, { isScratch: false, isOpen: true });
  assert.match(prunedChipHtml, /<span>Git<\/span>/);
  assert.match(prunedChipHtml, /✓ Pruned/);
  assert.match(prunedChipHtml, /<span>Active Checkout<\/span><code>main \(Canonical Root\)<\/code>/);
  assert.match(prunedChipHtml, /<span>Cleaned Worktree<\/span><code>feat\/r7-git-chip<\/code>/);
  assert.match(prunedChipHtml, /✓ Worktree &amp; branch cleaned/);

  const dirtySession = {
    conversationId: 'sess-r7-dirty',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/r7',
    git: { branch: 'feat/r7-dirty', uncommittedFiles: 2, aheadCount: 1, isMerged: false }
  };
  const dirtyChipHtml = renderGitStatusChip(dirtySession, { isScratch: false, isOpen: false });
  assert.match(dirtyChipHtml, /↑1 ahead/);
  assert.match(dirtyChipHtml, /● 2 uncommitted/);
  assert.match(dirtyChipHtml, /disabled[^>]*>Merge into main \(2 uncommitted file\(s\)\)/);
  assert.doesNotMatch(dirtyChipHtml, /Prune worktree/);

  const aheadCleanSession = {
    conversationId: 'sess-r10-ahead',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/r10',
    git: { branch: 'feat/r10-merge', uncommittedFiles: 0, aheadCount: 3, isMerged: false }
  };
  const aheadCleanChipHtml = renderGitStatusChip(aheadCleanSession, { isScratch: false, isOpen: true });
  assert.match(aheadCleanChipHtml, /data-merge-branch="sess-r10-ahead"/);
  assert.match(aheadCleanChipHtml, /Merge into main \(3 commits\)/);
  assert.doesNotMatch(aheadCleanChipHtml, /Prune worktree/);

  const singleCommitAheadSession = {
    conversationId: 'sess-r3-1-commit',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/r3',
    git: { branch: 'feat/r3-one-commit', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
  };
  const singleCommitHtml = renderGitStatusChip(singleCommitAheadSession, { isScratch: false, isOpen: true });
  assert.match(singleCommitHtml, /Merge into main \(1 commit\)/);
  assert.match(singleCommitHtml, /data-copy-branch="feat\/r3-one-commit"/);
  assert.match(singleCommitHtml, /<span>Checkout<\/span><span>Isolated Worktree<\/span>/);

  const noAheadSession = {
    conversationId: 'sess-r10-no-ahead',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/r10',
    git: { branch: 'feat/r10-empty', uncommittedFiles: 0, aheadCount: 0, isMerged: false }
  };
  const noAheadChipHtml = renderGitStatusChip(noAheadSession, { isScratch: false, isOpen: true });
  assert.match(noAheadChipHtml, /disabled[^>]*>Merge into main \(no new commits\)/);
  assert.doesNotMatch(noAheadChipHtml, /Prune worktree/);

  const loadingChipHtml = renderGitStatusChip(aheadCleanSession, { isScratch: false, isOpen: true, isLoading: true });
  assert.match(loadingChipHtml, /git-status-chip tone-ahead is-loading"[^>]*disabled/);
  assert.match(loadingChipHtml, /working-dots/);
  assert.doesNotMatch(loadingChipHtml, /git-chip-caret/);
  assert.match(loadingChipHtml, /git-chip-dropdown hidden"/);

  const errorChipHtml = renderGitStatusChip(aheadCleanSession, { isScratch: false, isOpen: true, errorMessage: 'Merge of feat/r3 into main failed and was aborted' });
  assert.match(errorChipHtml, /class="git-dropdown-error"[^>]*>Merge of feat\/r3 into main failed and was aborted<\/div>/);
  assert.match(errorChipHtml, /data-resolve-conflict="sess-r10-ahead"/);
  assert.match(errorChipHtml, /Ask Worker to Resolve &amp; Merge/);
  assert.doesNotMatch(aheadCleanChipHtml, /data-resolve-conflict=/);
  // Issue #25 & #155: Git button turns red with tone-error, error dot, and aria-label (no redundant title on hover-popover chip)
  assert.match(errorChipHtml, /class="git-status-chip tone-error has-error/);
  assert.match(errorChipHtml, /class="git-chip-error-dot"/);
  assert.match(errorChipHtml, /aria-label="Git error: Merge of feat\/r3 into main failed and was aborted"/);
  assert.doesNotMatch(errorChipHtml, /<button[^>]*data-git-chip-toggle[^>]*title=/);
});

test('renderGitStatusChip - Failure Path 1 & 2: invalid target or options throws TypeError', () => {
  assert.throws(() => renderGitStatusChip(null), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null object\./
  });
  assert.throws(() => renderGitStatusChip({ branch: 'main' }, null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null object\./
  });
  assert.throws(() => renderGitStatusChip({ branch: 'main' }, { isScratch: 'invalid' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.isScratch must be a boolean\./
  });
});

test('renderWorkspaceTabPanel - Happy Path: isolates Issues tab content from Workers tab content', () => {
  const mockState = {
    workspace: {
      name: 'Solony',
      issues: [
        { number: 1, title: 'Separate issues and workers tabs', state: 'OPEN', type: 'feature', labels: [] }
      ]
    },
    atomicProjects: [
      { conversationId: 'abcdef123456', title: 'Tab Bar Implementation', issue: '#1', git: { branch: 'feat/tabs', uncommittedFiles: 2, aheadCount: 1, isMerged: false }, progress: { percent: 60 } }
    ],
    scratchSessions: [
      { conversationId: '999999991111', summary: 'Quick check', git: { branch: 'main', uncommittedFiles: 0 } }
    ]
  };

  const issuesPanel = renderWorkspaceTabPanel(mockState, {
    activeTab: 'issues',
    scratchExpanded: true
  });
  assert.match(issuesPanel, /id="tab-panel-issues"/);
  assert.match(issuesPanel, /Separate issues and workers tabs/);
  assert.doesNotMatch(issuesPanel, /id="active-board-grid"/);
  assert.doesNotMatch(issuesPanel, /id="scratch-tray-grid"/);

  const workersPanel = renderWorkspaceTabPanel(mockState, {
    activeTab: 'workers',
    scratchExpanded: true
  });
  assert.match(workersPanel, /id="tab-panel-workers"/);
  assert.match(workersPanel, /id="active-board-grid"/);
  assert.match(workersPanel, /id="scratch-tray-grid"/);
  assert.match(workersPanel, /id="btn-launch-worker"/);
  assert.doesNotMatch(workersPanel, /id="btn-new-cluster"/);
  assert.match(workersPanel, /Tab Bar Implementation/);
  assert.match(workersPanel, /● 2 uncommitted/);
  assert.match(workersPanel, /↑1 ahead/);
  assert.doesNotMatch(workersPanel, /id="tab-panel-issues"/);
});

test('renderWorkspaceTabPanel - Failure Path 1 & 2: missing state or invalid viewOpts throws TypeError', () => {
  assert.throws(() => renderWorkspaceTabPanel(null, { activeTab: 'issues', scratchExpanded: true }), {
    name: 'TypeError',
    message: /CRITICAL: state with a valid workspace object is required\./
  });
  assert.throws(() => renderWorkspaceTabPanel({ workspace: {} }, { activeTab: 'unknown', scratchExpanded: true }), {
    name: 'TypeError',
    message: /CRITICAL: viewOpts\.activeTab must be "issues" or "workers"\./
  });
  assert.throws(() => renderWorkspaceTabPanel({ workspace: {} }, { activeTab: 'workers', scratchExpanded: 'yes' }), {
    name: 'TypeError',
    message: /CRITICAL: viewOpts\.scratchExpanded must be a boolean\./
  });
});

test('SolonyModals - Happy Path: opens/closes modal and builds valid HTML forms with dynamic models', () => {
  const classes = new Set(['hidden']);
  let focused = false;
  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': {
      classList: {
        remove: (c) => classes.delete(c),
        add: (c) => classes.add(c)
      }
    }
  };
  const fakeDoc = {
    getElementById: (id) => elements[id] || null,
    querySelector: () => ({ focus: () => { focused = true; } })
  };

  const confirmFn = () => 'confirmed';
  const returned = openModal(fakeDoc, 'Launch Worker', '<div class="form-group"><input value="Issue #3" /></div>', confirmFn);
  assert.equal(returned, confirmFn);
  assert.equal(elements['modal-title'].textContent, 'Launch Worker');
  assert.match(elements['modal-body'].innerHTML, /value="Issue #3"/);
  assert.equal(classes.has('hidden'), false);
  assert.equal(focused, true);

  const afterClose = closeModal(fakeDoc);
  assert.equal(afterClose, null);
  assert.equal(classes.has('hidden'), true);

  const editFormHtml = buildEditSessionForm({ title: 'Proj', issue: '#1' });
  assert.match(editFormHtml, /id="inp-ed-title"\s+value="Proj"/);
  assert.doesNotMatch(editFormHtml, /inp-ed-prog/);
  assert.doesNotMatch(editFormHtml, /Progress \(%\)/);

  const customModels = [
    { id: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
    { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' }
  ];
  const modelOpts = buildModelOptionsHtml(customModels, 'claude-opus-5-5-medium');
  assert.match(modelOpts, /<option value="claude-opus-5-5-medium" selected>Claude Opus 5\.5 \(Medium\)<\/option>/);

  const launchFormHtml = buildLaunchWorkerForm({
    title: 'Worker Title',
    availableModels: customModels,
    activeModelId: 'gemini-4-argon-medium'
  });
  assert.match(launchFormHtml, /id="inp-lw-title"/);
  assert.match(launchFormHtml, /id="inp-lw-mode"/);
  assert.match(launchFormHtml, /id="inp-lw-model"/);
  assert.match(launchFormHtml, /Gemini 4 Argon \(Medium\)/);
  assert.match(launchFormHtml, /id="inp-lw-branch-strategy"/);
  assert.match(launchFormHtml, /id="inp-lw-instructions"/);
});

test('SolonyModals - Failure Path 1 & 2: invalid document, arguments, or missing DOM elements throw errors', () => {
  assert.throws(() => openModal(null, 'Title', '<div/>', () => {}), {
    name: 'TypeError',
    message: /CRITICAL: A valid document object/
  });
  assert.throws(() => openModal({ getElementById: () => ({}) }, '', '<div/>', () => {}), {
    name: 'TypeError',
    message: /CRITICAL: Modal title must be a non-empty string\./
  });
  assert.throws(() => buildEditSessionForm(null), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null object\./
  });
  assert.throws(() => buildEditSessionForm({ title: 123, issue: '' }), {
    name: 'TypeError',
    message: /CRITICAL: title and issue\/issues must be valid\./
  });
  assert.throws(() => buildLaunchWorkerForm(null), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null object\./
  });
  assert.throws(() => buildLaunchWorkerForm({ title: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: params\.title must be a string\./
  });
});

test('promptLaunchWorkerSession - Happy Path: confirms configurable launch with dynamic model and API dispatch', async () => {
  const classes = new Set(['hidden']);
  let requestedPayload = null;
  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': {
      classList: {
        remove: (c) => classes.delete(c),
        add: (c) => classes.add(c)
      }
    },
    'inp-lw-issue': { value: '#52' },
    'inp-lw-title': { value: 'Configurable session launch' },
    'inp-lw-mode': { value: 'plan' },
    'inp-lw-model': { value: 'gemini-4-argon-medium' },
    'inp-lw-branch-strategy': { value: 'isolated_worktree' },
    'inp-lw-custom-branch': { value: '' },
    'inp-lw-instructions': { value: 'Add tests for all edge cases' }
  };
  const fakeDoc = {
    getElementById: (id) => elements[id] || null,
    querySelector: () => ({ focus: () => {} })
  };

  let completedResult = null;
  let launchStartedIssues = null;
  const confirmAction = promptLaunchWorkerSession({
    doc: fakeDoc,
    issues: [{ number: 52, title: 'Configurable session launch', state: 'OPEN' }],
    availableModels: [{ id: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' }],
    activeModelId: 'gemini-4-argon-medium',
    preselectedIssue: '#52',
    preselectedTitle: 'Configurable session launch',
    escapeHtml: (s) => s,
    apiCall: async (path, method, body) => {
      requestedPayload = body;
      return {
        formattedTitle: '[#52] Configurable session launch',
        prompt: '/plan Start an Atomic Project...',
        worktree: { isLinkedWorktree: true }
      };
    },
    onLaunchStart: (selectedIssues) => {
      launchStartedIssues = selectedIssues;
    },
    onCompleted: (res) => {
      completedResult = res;
    }
  });

  assert.equal(typeof confirmAction, 'function');
  assert.equal(classes.has('hidden'), false);

  await confirmAction();

  assert.equal(classes.has('hidden'), true);
  assert.deepEqual(launchStartedIssues, ['#52']);
  assert.deepEqual(requestedPayload.issues, ['#52']);
  assert.equal(requestedPayload.executionMode, 'plan');
  assert.equal(requestedPayload.model, 'gemini-4-argon-medium');
  assert.equal(completedResult.formattedTitle, '[#52] Configurable session launch');

  let capturedError = null;
  let capturedErrorIssues = null;
  const failingConfirm = promptLaunchWorkerSession({
    doc: fakeDoc,
    issues: [{ number: 7, title: 'Git management', state: 'OPEN' }],
    availableModels: [{ id: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' }],
    activeModelId: 'gemini-3.8-flash-medium',
    preselectedIssue: '#7',
    preselectedTitle: 'Git management',
    escapeHtml: (s) => s,
    apiCall: async () => {
      throw new Error('Simulated launch error');
    },
    onError: (err, selectedIssues) => {
      capturedError = err;
      capturedErrorIssues = selectedIssues;
    }
  });
  await failingConfirm();
  assert.ok(capturedError);
  assert.deepEqual(capturedErrorIssues, ['#52']);
});

test('SolonyDragDrop - Happy Path: initializes Sortable instances with forceFallback, promotes/demotes onAdd, and destroys cleanly', async () => {
  let destroyedCount = 0;
  const createdMap = new Map();
  const fakeSortable = {
    create: (el, opts) => {
      const inst = { el, opts, destroy: () => { destroyedCount += 1; } };
      createdMap.set(el.id, inst);
      return inst;
    }
  };
  const activeGridEl = {
    id: 'active-board-grid',
    children: [{ getAttribute: (name) => (name === 'data-session-id' ? 's-promoted' : null) }]
  };
  const scratchGridEl = {
    id: 'scratch-tray-grid',
    children: [{ getAttribute: (name) => (name === 'data-session-id' ? 's-demoted' : null) }]
  };
  const fakeDoc = {
    getElementById: (id) => {
      if (id === 'active-board-grid') return activeGridEl;
      if (id === 'scratch-tray-grid') return scratchGridEl;
      return null;
    }
  };

  const apiCalls = [];
  let lastChangedState = null;
  const instances = initWorkspaceDragAndDrop({
    doc: fakeDoc,
    Sortable: fakeSortable,
    state: { atomicProjects: [], scratchSessions: [] },
    apiCall: async (path, method, body) => {
      apiCalls.push({ path, method, body });
      return { promoted: true, path };
    },
    onStateChange: (next) => { lastChangedState = next; },
    onDragStateChange: () => {}
  });
  assert.equal(instances.length, 2);

  const activeSortable = createdMap.get('active-board-grid');
  assert.equal(activeSortable.opts.forceFallback, true);
  assert.equal(activeSortable.opts.fallbackOnBody, true);

  // Simulate dropping a Scratch session onto Active Work Board
  await activeSortable.opts.onAdd({
    item: {
      getAttribute: (attr) => (attr === 'data-session-id' ? 's-promoted' : null)
    }
  });
  assert.equal(apiCalls.some((c) => c.path === '/api/elevate' && c.body.conversationId === 's-promoted'), true);
  assert.equal(apiCalls.some((c) => c.path === '/api/reorder-cards' && c.body.targetTier === 'ATOMIC'), true);
  assert.ok(lastChangedState);

  // Simulate dropping an Active session back onto Scratch Tray
  const scratchSortable = createdMap.get('scratch-tray-grid');
  await scratchSortable.opts.onAdd({
    item: {
      getAttribute: (attr) => (attr === 'data-session-id' ? 's-demoted' : null)
    }
  });
  assert.equal(apiCalls.some((c) => c.path === '/api/demote' && c.body.conversationId === 's-demoted'), true);
  assert.equal(apiCalls.some((c) => c.path === '/api/reorder-cards' && c.body.targetTier === 'SCRATCH'), true);

  const cleared = destroySortables(instances);
  assert.deepEqual(cleared, []);
  assert.equal(destroyedCount, 2);
});

test('SolonyDragDrop - Failure Path 1 & 2: invalid instances or options throw TypeError', () => {
  assert.throws(() => destroySortables(null), {
    name: 'TypeError',
    message: /CRITICAL: instances must be an Array\./
  });
  assert.throws(() => initWorkspaceDragAndDrop(null), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null object\./
  });
  assert.throws(() => initWorkspaceDragAndDrop({ doc: { getElementById: () => {}, querySelectorAll: () => [] }, state: null }), {
    name: 'TypeError',
    message: /CRITICAL: opts\.state must be a non-null workspace state object\./
  });
});

test('SolonyDragDrop initProgramDragAndDrop (R18 / #46) - Happy Path: wires SortableJS on #program-workspaces-list and persists reorder via /api/reorder-workspaces', async () => {
  const listEl = {
    id: 'program-workspaces-list',
    children: [
      { getAttribute: (attr) => (attr === 'data-program-ws-section' ? 'ws-beta' : null) },
      { getAttribute: (attr) => (attr === 'data-program-ws-section' ? 'ws-alpha' : null) }
    ]
  };
  const fakeDoc = {
    getElementById: (id) => (id === 'program-workspaces-list' ? listEl : null)
  };

  const createdMap = new Map();
  let destroyedCount = 0;
  const fakeSortable = {
    create: (el, opts) => {
      createdMap.set(el.id, { el, opts });
      return { destroy: () => { destroyedCount += 1; } };
    }
  };

  const apiCalls = [];
  const dragStates = [];
  let lastChangedState = null;

  const instances = initProgramDragAndDrop({
    doc: fakeDoc,
    Sortable: fakeSortable,
    state: { mode: 'PROGRAM', workspaces: [{ workspaceId: 'ws-alpha' }, { workspaceId: 'ws-beta' }] },
    apiCall: async (reqPath, method, body) => {
      apiCalls.push({ path: reqPath, method, body });
      return { mode: 'PROGRAM', reordered: true };
    },
    onStateChange: (next) => { lastChangedState = next; },
    onDragStateChange: (dragging) => { dragStates.push(dragging); }
  });

  assert.equal(instances.length, 1);
  const progSortable = createdMap.get('program-workspaces-list');
  assert.ok(progSortable);
  assert.equal(progSortable.opts.draggable, '.program-ws-section');
  assert.equal(progSortable.opts.handle, '.program-ws-drag-handle');
  assert.equal(progSortable.opts.forceFallback, true);
  assert.equal(progSortable.opts.fallbackOnBody, true);

  progSortable.opts.onStart();
  await progSortable.opts.onUpdate();
  progSortable.opts.onEnd();

  assert.deepEqual(dragStates, [true, false]);
  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].path, '/api/reorder-workspaces');
  assert.equal(apiCalls[0].method, 'POST');
  assert.deepEqual(apiCalls[0].body, { orderedIds: ['ws-beta', 'ws-alpha'] });
  assert.deepEqual(lastChangedState, { mode: 'PROGRAM', reordered: true });

  const cleared = destroySortables(instances);
  assert.deepEqual(cleared, []);
  assert.equal(destroyedCount, 1);
});

test('SolonyDragDrop initProgramDragAndDrop (R18 / #46) - Failure Path 1 & 2: invalid options, doc, state, or callbacks throw TypeError', () => {
  assert.throws(() => initProgramDragAndDrop(null), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null object\./
  });
  assert.throws(() => initProgramDragAndDrop({ doc: {}, state: {} }), {
    name: 'TypeError',
    message: /CRITICAL: opts\.doc must be a valid DOM document object\./
  });
  assert.throws(() => initProgramDragAndDrop({ doc: { getElementById: () => null }, state: null }), {
    name: 'TypeError',
    message: /CRITICAL: opts\.state must be a non-null program state object\./
  });
  assert.throws(() => initProgramDragAndDrop({
    doc: { getElementById: () => null },
    state: {},
    apiCall: null,
    onStateChange: () => {},
    onDragStateChange: () => {}
  }), {
    name: 'TypeError',
    message: /CRITICAL: apiCall, onStateChange, and onDragStateChange must be functions\./
  });
});

test('renderSessionIssueLink (R9.2 / #7) - Happy Path: renders clickable GitHub issue pill on worker cards with repo URL & title lookup', () => {
  const knownIssues = [
    { number: 7, title: '[Feature] Make GitHub issue pill clickable', url: 'https://github.com/axiomfab/solony/issues/7', state: 'OPEN', type: 'feature' }
  ];

  const htmlFromIssue = renderSessionIssueLink('#7', { repoWebUrl: 'https://github.com/axiomfab/solony', issues: knownIssues });
  assert.match(htmlFromIssue, /<a class="inline-pill inline-pill-link"/);
  assert.match(htmlFromIssue, /href="https:\/\/github\.com\/axiomfab\/solony\/issues\/7"/);
  assert.match(htmlFromIssue, /target="_blank"/);
  assert.match(htmlFromIssue, /title="Open GitHub issue #7: \[Feature\] Make GitHub issue pill clickable"/);
  assert.match(htmlFromIssue, />#7<\/a>/);

  const htmlFromRepo = renderSessionIssueLink('GH-42', { repoWebUrl: 'https://github.com/axiomfab/solony/' });
  assert.match(htmlFromRepo, /href="https:\/\/github\.com\/axiomfab\/solony\/issues\/42"/);
  assert.match(htmlFromRepo, />GH-42<\/a>/);

  const htmlFromUrl = renderSessionIssueLink('https://github.com/owner/repo/issues/99');
  assert.match(htmlFromUrl, /href="https:\/\/github\.com\/owner\/repo\/issues\/99"/);
  assert.match(htmlFromUrl, />#99<\/a>/);

  const sessionHtml = renderSessionCard(
    { conversationId: 'sess-r9-7', title: 'Clickable issue test', issue: '#7', git: { branch: 'feat/r9', uncommittedFiles: 0 } },
    false,
    { repoWebUrl: 'https://github.com/axiomfab/solony', issues: knownIssues }
  );
  assert.match(sessionHtml, /href="https:\/\/github\.com\/axiomfab\/solony\/issues\/7"/);
});

test('renderSessionIssueLink (R9.2 / #7) - Failure Path 1 & 2: invalid issueValue or options throws TypeError', () => {
  assert.throws(() => renderSessionIssueLink(null), {
    name: 'TypeError',
    message: /CRITICAL: issueValue must be a non-empty string or positive number\./
  });
  assert.throws(() => renderSessionIssueLink('   '), {
    name: 'TypeError',
    message: /CRITICAL: issueValue must be a non-empty string or positive number\./
  });
  assert.throws(() => renderSessionIssueLink('#7', null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
});

test('Git status chip CSS (R9.1 / #6) - Happy Path: enforces transparent git chip segments and chevron spacer', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(stylesCss, /\.git-chip-seg\s*\{\s*background:\s*transparent;\s*border:\s*none;/);
  assert.match(stylesCss, /\.git-chip-seg\.pill-merged\s*\{\s*background:\s*transparent;\s*border:\s*none;/);
  assert.match(stylesCss, /\.git-chip-seg\.pill-dirty\s*\{\s*background:\s*transparent;\s*border:\s*none;/);
  assert.match(stylesCss, /\.git-chip-seg\.pill-clean\s*\{\s*background:\s*transparent;\s*border:\s*none;/);
  assert.match(stylesCss, /\.roadmap-chevron\.is-spacer\s*\{\s*visibility:\s*hidden;/);
});

test('formatArtifactsTooltip (R11 / #10) - Happy Path: formats artifact document list tooltips on worker cards', () => {
  const artTooltip = formatArtifactsTooltip(3, ['architecture_plan.md', 'benchmark_results.md', 'test_summary.md']);
  assert.equal(artTooltip, 'Artifacts (3):\n• architecture_plan.md\n• benchmark_results.md\n• test_summary.md');
  assert.equal(formatArtifactsTooltip(2, []), 'Artifacts (2)');

  const cardHtml = renderSessionCard(
    {
      conversationId: 'sess-r11-card',
      title: 'R11 Worker Card',
      issue: '#10',
      artifactCount: 3,
      artifacts: ['architecture_plan.md', 'benchmark_results.md', 'test_summary.md'],
      git: { branch: 'feat/r11', uncommittedFiles: 0 }
    },
    false
  );
  assert.match(cardHtml, /title="Artifacts \(3\):\n• architecture_plan\.md\n• benchmark_results\.md\n• test_summary\.md"/);

  const panelHtml = renderWorkspaceTabPanel(
    {
      workspace: { name: 'Solony' },
      clusters: [],
      atomicProjects: [
        {
          conversationId: 'sess-r11-panel',
          title: 'Panel Worker',
          issue: '#10',
          artifactCount: 2,
          artifacts: ['implementation_plan.md', 'walkthrough.md'],
          git: { branch: 'feat/r11', uncommittedFiles: 0 }
        }
      ],
      scratchSessions: []
    },
    { activeTab: 'workers', scratchExpanded: false }
  );
  assert.match(panelHtml, /title="Artifacts \(2\):\n• implementation_plan\.md\n• walkthrough\.md"/);
});

test('formatArtifactsTooltip (R11 / #10) - Failure Path 1 & 2: invalid arguments throw TypeError', () => {
  assert.throws(() => formatArtifactsTooltip(-1, []), {
    name: 'TypeError',
    message: /CRITICAL: artifactCount must be a non-negative integer\./
  });
  assert.throws(() => formatArtifactsTooltip(1, 'not-an-array'), {
    name: 'TypeError',
    message: /CRITICAL: artifacts must be an Array when provided\./
  });
});

test('Archive Session Overflow Menu & Wrap-Up Modal (R12 / #11 & R2 / #17) - Happy Path: renders ⋯ menu actions, computes smart preselection heuristics, and submits /api/archive-session', async () => {
  const cardHtml = renderSessionCard(
    {
      conversationId: 'sess-r12-1',
      title: '[#11] Archive worker session',
      issue: '#11',
      progress: { percent: 90, source: 'DERIVED' },
      git: { branch: 'feat/r12', uncommittedFiles: 0, isMerged: true }
    },
    false
  );
  assert.match(cardHtml, /data-overflow-toggle="sess:sess-r12-1"/);
  assert.match(cardHtml, /data-edit-session="sess-r12-1"[^>]*>.*Edit worker details/s);
  assert.match(cardHtml, /data-archive-session="sess-r12-1"[^>]*><span>Archive \/ Close session<\/span>/);
  assert.match(cardHtml, /data-terminate-session="sess-r12-1"[^>]*><span>Terminate worker<\/span>/);
  assert.doesNotMatch(cardHtml, /class="icon-btn archive-btn"[^>]*>✕<\/button>/);

  const completedDefaults = resolveArchiveWrapUpDefaults({
    conversationId: 'sess-r12-1',
    tier: 'ATOMIC',
    issue: '#11',
    progress: { percent: 90 },
    git: { branch: 'feat/r12', isMerged: true }
  });
  assert.equal(completedDefaults.isWorkCompleted, true);
  assert.equal(completedDefaults.defaultCloseIssue, true);
  assert.deepEqual(completedDefaults.issueNumbers, [11]);

  const earlyDiscardDefaults = resolveArchiveWrapUpDefaults({
    conversationId: 'sess-r12-2',
    tier: 'ATOMIC',
    issue: '#11',
    progress: { percent: 0 },
    git: { branch: 'feat/r12', isMerged: false, aheadCount: 0 }
  });
  assert.equal(earlyDiscardDefaults.isWorkCompleted, false);
  assert.equal(earlyDiscardDefaults.defaultCloseIssue, false);

  const formHtml = buildArchiveSessionForm({
    sessionTitle: '[#11] Archive worker session',
    isWorking: true,
    issueNumbers: [11],
    defaultCloseIssue: true
  });
  assert.match(formHtml, /This worker is currently executing turns\. Are you sure you want to archive it\?/);
  assert.match(formHtml, /id="inp-arch-close-issue"[^>]*checked/);
  assert.doesNotMatch(formHtml, /inp-arch-ship-milestone/);

  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: { remove() {}, add() {} } },
    'inp-arch-close-issue': { checked: true, onchange: null },
    'inp-arch-issue-comment': { value: 'Closed #11.' },
    'grp-arch-issue-comment': { style: { display: '' } }
  };
  let modalClosed = false;
  let archiveStartedId = null;
  const mockDoc = {
    getElementById: (id) => (id === 'modal-overlay' ? { classList: { add() { modalClosed = true; }, remove() {} } } : (elements[id] || null)),
    querySelector: () => null
  };

  let capturedApi = null;
  let completedState = null;
  const confirmFn = promptArchiveSession({
    doc: mockDoc,
    sess: {
      conversationId: 'sess-r12-1',
      tier: 'ATOMIC',
      title: '[#11] Archive worker session',
      issue: '#11',
      progress: { percent: 100 },
      git: { branch: 'feat/r12', isMerged: true }
    },
    onArchiveStart: (convId) => {
      archiveStartedId = convId;
      assert.equal(modalClosed, true, 'modal must close immediately before apiCall');
    },
    apiCall: async (url, method, body) => {
      capturedApi = { url, method, body };
      return { mode: 'WORKSPACE', atomicProjects: [] };
    },
    onCompleted: (st) => { completedState = st; }
  });

  await confirmFn();
  assert.equal(modalClosed, true);
  assert.equal(archiveStartedId, 'sess-r12-1');
  assert.equal(capturedApi.url, '/api/archive-session');
  assert.equal(capturedApi.method, 'POST');
  assert.equal(capturedApi.body.conversationId, 'sess-r12-1');
  assert.equal('shipMilestone' in capturedApi.body, false);
  assert.equal(capturedApi.body.closeIssue, true);
  assert.deepEqual(capturedApi.body.issueNumbers, [11]);
  assert.equal(capturedApi.body.issueComment, 'Closed #11.');
  assert.deepEqual(completedState, { mode: 'WORKSPACE', atomicProjects: [] });

  const shippedCardHtml = renderSessionCard(
    {
      conversationId: 'sess-r12-1',
      title: 'Archived session',
      issue: '#11',
      progress: { percent: 100 },
      git: { branch: 'main', uncommittedFiles: 0 }
    },
    false,
    {
      issues: [{ number: 11, state: 'CLOSED', title: 'Archive session' }],
      pendingArchiveIds: new Set(['sess-r12-1'])
    }
  );
  assert.match(shippedCardHtml, /class="[^"]*session-card[^"]*is-archiving[^"]*"/);
  assert.doesNotMatch(shippedCardHtml, /chip-kind-roadmap/);
  assert.match(shippedCardHtml, /class="git-status-chip chip-kind-issues is-closed"/);
});

test('resolveArchiveWrapUpDefaults, buildArchiveSessionForm & promptArchiveSession (R12 / #11) - Failure Path 1 & 2: invalid arguments throw TypeError', () => {
  assert.throws(() => resolveArchiveWrapUpDefaults(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveArchiveWrapUpDefaults([]), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => buildArchiveSessionForm({ sessionTitle: '   ' }), {
    name: 'TypeError',
    message: /CRITICAL: params\.sessionTitle must be a non-empty string\./
  });
  assert.throws(() => promptArchiveSession(null), {
    name: 'TypeError',
    message: /CRITICAL: ctx must be a non-null object\./
  });
});

test('Collapse Scratch Tray by default (R14 / #13) - Happy Path: defaults scratchExpanded to false, persists to localStorage on toggle, and renders Show button without #scratch-tray-grid when collapsed', () => {
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, v); }
  };

  assert.equal(resolveInitialScratchExpanded(null), false);
  assert.equal(resolveInitialScratchExpanded(mockStorage), false);

  const mockState = {
    workspace: { name: 'Solony', roadmap: [] },
    clusters: [],
    atomicProjects: [
      { conversationId: 'atomic-12345678', title: 'Active Atomic Project', git: { branch: 'feat/r14', uncommittedFiles: 0 } }
    ],
    scratchSessions: [
      { conversationId: 'scratch-87654321', summary: 'Hidden scratch session', git: { branch: 'main', uncommittedFiles: 0 } },
      { conversationId: 'scratch-99999999', summary: 'Second scratch session', git: { branch: 'main', uncommittedFiles: 0 } }
    ]
  };

  const collapsedHtml = renderWorkspaceTabPanel(mockState, {
    activeTab: 'workers',
    scratchExpanded: resolveInitialScratchExpanded(mockStorage)
  });
  assert.match(collapsedHtml, /<h4 id="scratch-tray-title" class="section-title">Untracked \(2\)<\/h4>/);
  assert.match(collapsedHtml, /<button class="btn btn-ghost" id="btn-toggle-scratch">Show<\/button>/);
  assert.match(collapsedHtml, /id="scratch-tray-grid" class="card-grid is-collapsed" data-collapsed="true"/);
  assert.match(collapsedHtml, /data-drop-hint="Drop here to untrack"/);
  assert.doesNotMatch(collapsedHtml, /Hidden scratch session/);

  const nextExpanded = persistScratchExpanded(mockStorage, true);
  assert.equal(nextExpanded, true);
  assert.equal(store.get('solony.scratchExpanded'), 'true');
  assert.equal(resolveInitialScratchExpanded(mockStorage), true);

  const expandedHtml = renderWorkspaceTabPanel(mockState, {
    activeTab: 'workers',
    scratchExpanded: nextExpanded
  });
  assert.match(expandedHtml, /<button class="btn btn-ghost" id="btn-toggle-scratch">Hide<\/button>/);
  assert.match(expandedHtml, /id="scratch-tray-grid"/);
  assert.match(expandedHtml, /Hidden scratch session/);

  const collapsedAgain = persistScratchExpanded(mockStorage, false);
  assert.equal(collapsedAgain, false);
  assert.equal(store.get('solony.scratchExpanded'), 'false');
  assert.equal(resolveInitialScratchExpanded(mockStorage), false);
});

test('Collapse Scratch Tray by default (R14 / #13) - Failure Path 1 & 2: invalid storage or non-boolean expanded throws TypeError', () => {
  assert.throws(() => resolveInitialScratchExpanded({}), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object with getItem\(key\)\./
  });
  assert.throws(() => persistScratchExpanded(null, 'false'), {
    name: 'TypeError',
    message: /CRITICAL: expanded must be a boolean\./
  });
  assert.throws(() => persistScratchExpanded({}, true), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object with setItem\(key, value\)\./
  });
});

test('Git Lifecycle Wrap-Up in Archive Modal (#14) - Happy Path: renders top Git Lifecycle Actions, syncs merge/prune checkboxes, and dispatches full wrap-up payload to /api/archive-session', async () => {
  const dirtyWorktreeSess = {
    conversationId: 'sess-issue-14',
    tier: 'ATOMIC',
    title: '[#14] Git lifecycle wrap-up',
    issue: '#14',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/feat-issue-14',
    progress: { percent: 95 },
    git: {
      branch: 'feat/issue-14',
      uncommittedFiles: 2,
      aheadCount: 1,
      isMerged: false
    }
  };

  const defaults = resolveArchiveWrapUpDefaults(dirtyWorktreeSess);
  assert.equal(defaults.uncommittedFiles, 2);
  assert.equal(defaults.isLinkedWorktree, true);
  assert.equal(defaults.isMerged, false);
  assert.equal(defaults.defaultCommitChanges, true);
  assert.equal(defaults.defaultCommitMessage, 'feat: wrap up Git lifecycle wrap-up');
  assert.equal(defaults.defaultMergeWorktree, true);
  assert.equal(defaults.defaultPruneWorktree, true);
  assert.equal(defaults.defaultPushRemote, true);
  assert.equal(defaults.defaultCloseIssue, true);

  const formHtml = buildArchiveSessionForm({
    sessionTitle: dirtyWorktreeSess.title,
    uncommittedFiles: defaults.uncommittedFiles,
    isLinkedWorktree: defaults.isLinkedWorktree,
    isMerged: defaults.isMerged,
    branch: defaults.branch,
    defaultCommitChanges: defaults.defaultCommitChanges,
    defaultCommitMessage: defaults.defaultCommitMessage,
    defaultMergeWorktree: defaults.defaultMergeWorktree,
    defaultPruneWorktree: defaults.defaultPruneWorktree,
    defaultPushRemote: defaults.defaultPushRemote,
    issueNumbers: defaults.issueNumbers,
    defaultCloseIssue: defaults.defaultCloseIssue
  });

  assert.doesNotMatch(formHtml, /archive-options-group/);
  assert.doesNotMatch(formHtml, /section-roadmap/);
  assert.match(formHtml, /class="modal-section section-git"/);
  assert.match(formHtml, /class="modal-section-header tone-git"/);
  assert.match(formHtml, /Git Lifecycle/);
  assert.match(formHtml, /id="inp-arch-commit" checked/);
  assert.match(formHtml, /id="inp-arch-commit-msg" value="feat: wrap up Git lifecycle wrap-up"/);
  assert.match(formHtml, /id="inp-arch-merge" checked/);
  assert.match(formHtml, /id="inp-arch-prune" checked/);
  assert.match(formHtml, /id="inp-arch-push" checked/);
  assert.match(formHtml, /class="modal-section section-issues"/);
  assert.match(formHtml, /class="modal-section-header tone-issues"/);
  assert.match(formHtml, /GitHub Issues/);

  const gitIdx = formHtml.indexOf('section-git');
  const issIdx = formHtml.indexOf('section-issues');
  assert.ok(gitIdx !== -1 && issIdx !== -1 && gitIdx < issIdx,
    'Archive modal sections must appear in pipeline order: Git -> Issues');

  // Verify already-merged worktree renders disabled merge indicator and pre-checked prune
  const mergedFormHtml = buildArchiveSessionForm({
    sessionTitle: dirtyWorktreeSess.title,
    uncommittedFiles: 0,
    isLinkedWorktree: true,
    isMerged: true,
    branch: 'feat/issue-14',
    defaultPushRemote: true
  });
  assert.doesNotMatch(mergedFormHtml, /id="inp-arch-commit"/);
  assert.doesNotMatch(mergedFormHtml, /section-roadmap/);
  assert.doesNotMatch(mergedFormHtml, /section-issues/);
  assert.match(mergedFormHtml, /section-git/);
  assert.match(mergedFormHtml, /id="inp-arch-merge" disabled/);
  assert.match(mergedFormHtml, /✓ Already merged into <code>main<\/code>/);
  assert.match(mergedFormHtml, /id="inp-arch-prune" checked/);

  // Verify promptArchiveSession passes all Git lifecycle & tracking flags to /api/archive-session
  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: { remove() {}, add() {} } },
    'inp-arch-commit': { checked: true, onchange: null },
    'grp-arch-commit-msg': { style: { display: '' } },
    'inp-arch-commit-msg': { value: 'feat: commit before wrap-up' },
    'inp-arch-merge': { checked: true, disabled: false, onchange: null },
    'inp-arch-prune': { checked: true, disabled: false },
    'inp-arch-push': { checked: true },
    'inp-arch-close-issue': { checked: true, onchange: null },
    'inp-arch-issue-comment': { value: 'Completed issue #14.' },
    'grp-arch-issue-comment': { style: { display: '' } }
  };
  const mockDoc = {
    getElementById: (id) => elements[id] || null,
    querySelector: () => null
  };

  let capturedPayload = null;
  const confirmAction = promptArchiveSession({
    doc: mockDoc,
    sess: dirtyWorktreeSess,
    apiCall: async (_url, _method, body) => {
      capturedPayload = body;
      return { mode: 'WORKSPACE', atomicProjects: [] };
    },
    onCompleted: () => {}
  });

  // Test dynamic merge -> prune dependency toggle
  elements['inp-arch-merge'].checked = false;
  elements['inp-arch-merge'].onchange();
  assert.equal(elements['inp-arch-prune'].disabled, true);
  assert.equal(elements['inp-arch-prune'].checked, false);

  elements['inp-arch-merge'].checked = true;
  elements['inp-arch-merge'].onchange();
  assert.equal(elements['inp-arch-prune'].disabled, false);
  assert.equal(elements['inp-arch-prune'].checked, true);

  await confirmAction();
  assert.deepEqual(capturedPayload, {
    conversationId: 'sess-issue-14',
    commitChanges: true,
    commitMessage: 'feat: commit before wrap-up',
    mergeWorktree: true,
    pruneWorktree: true,
    pushRemote: true,
    closeIssue: true,
    issueNumbers: [14],
    issueKeys: ['#14'],
    issueComment: 'Completed issue #14.'
  });
});

test('Git Lifecycle Wrap-Up in Archive Modal (#14) - Failure Path 1 & 2: invalid uncommittedFiles or non-boolean isLinkedWorktree in buildArchiveSessionForm throws TypeError, and server.mjs pipeline aborts before archiveSession on Git failure', async () => {
  assert.throws(() => buildArchiveSessionForm({ sessionTitle: 'Valid Title', uncommittedFiles: -1 }), {
    name: 'TypeError',
    message: /CRITICAL: params\.uncommittedFiles must be a non-negative number when provided\./
  });
  assert.throws(() => buildArchiveSessionForm({ sessionTitle: 'Valid Title', isLinkedWorktree: 'yes' }), {
    name: 'TypeError',
    message: /CRITICAL: params\.isLinkedWorktree must be a boolean when provided\./
  });

  const fs = await import('node:fs');
  const path = await import('node:path');
  const pipelineSource = fs.readFileSync(path.resolve('src/core/archive-pipeline.mjs'), 'utf8');
  const commitIdx = pipelineSource.indexOf("shouldRun('commit', data.commitChanges)");
  const mergeIdx = pipelineSource.indexOf("shouldRun('merge', data.mergeWorktree)");
  const pruneIdx = pipelineSource.indexOf("shouldRun('prune', data.pruneWorktree)");
  const pushIdx = pipelineSource.indexOf("shouldRun('push', data.pushRemote)");
  const closeIdx = pipelineSource.indexOf("shouldRun('close_issue', data.closeIssue)");
  const archiveIdx = pipelineSource.indexOf('return runTrackedStep(meta, () => archiveFn(root, convId))');

  assert.ok(commitIdx > 0, 'commit step must exist');
  assert.ok(mergeIdx > commitIdx, 'commit must run before mergeSessionBranch');
  assert.ok(pruneIdx > mergeIdx, 'mergeSessionBranch must run before cleanupSessionWorktree');
  assert.ok(pushIdx > pruneIdx, 'cleanupSessionWorktree must run before git push origin main');
  assert.ok(closeIdx > pushIdx, 'git push origin main must run before closeIssue');
  assert.ok(archiveIdx > closeIdx, 'closeIssue must run before archiveSession');
});

test('R44 (#83) Archive & Wrap-Up modal uses flat .modal-section dividers in Git -> Issues order with Launch-style icons', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.doesNotMatch(stylesCss, /\.archive-options-group\b/);

  const worktreeHtml = buildArchiveSessionForm({
    sessionTitle: '[#83] Align Archive Modal',
    isLinkedWorktree: true,
    issueNumbers: [83],
    defaultCloseIssue: true
  });
  assert.doesNotMatch(worktreeHtml, /archive-options-group/);
  assert.doesNotMatch(worktreeHtml, /tone-roadmap/);
  assert.match(worktreeHtml, /class="modal-section-header tone-git"[\s\S]*?data-git-icon="worktree"/);
  assert.match(worktreeHtml, /class="modal-section-header tone-issues"[\s\S]*?⊙/);

  const repoHtml = buildArchiveSessionForm({
    sessionTitle: '[#83] Align Archive Modal',
    isLinkedWorktree: false,
    issueNumbers: [83]
  });
  assert.match(repoHtml, /class="modal-section-header tone-git"[\s\S]*?data-git-icon="canonical"/);

  assert.throws(() => buildArchiveSessionForm(null), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null plain object\./
  });
  assert.throws(() => buildArchiveSessionForm({ sessionTitle: '   ' }), {
    name: 'TypeError',
    message: /CRITICAL: params\.sessionTitle must be a non-empty string\./
  });
});

test('Program HQ Portfolio Ergonomics (R1 / #15 & R2 / #17) - Happy Path: renders flattened collapsible workspace sections, compact badges, shortened paths, idle workspace collapse/filtering, and ⋯ overflow menus', async () => {
  assert.equal(formatWorkspaceWorkerBadge(0), 'Idle');
  assert.equal(formatWorkspaceWorkerBadge(1), '1 worker');
  assert.equal(formatWorkspaceWorkerBadge(3), '3 workers');
  assert.equal(formatWorkspaceWorkerBadge(2), '2 workers');

  assert.deepEqual(formatDisplayPath('C:\\Users\\dev\\Desktop\\solony'), {
    display: '~/Desktop/solony',
    full: 'C:/Users/dev/Desktop/solony'
  });
  assert.deepEqual(formatDisplayPath('C:\\Users\\dev\\Documents\\Projects\\example_app'), {
    display: '.../Projects/example_app',
    full: 'C:/Users/dev/Documents/Projects/example_app'
  });

  const now = Date.now();
  assert.equal(isSessionStale({ isWorking: true, updatedAt: new Date(now - 5 * 3600_000).toISOString() }, now), false);
  assert.equal(isSessionStale({ isWorking: false, updatedAt: new Date(now - 2 * 3600_000).toISOString() }, now), true);
  assert.equal(isSessionStale({ isWorking: false, updatedAt: new Date(now - 10 * 60_000).toISOString() }, now), false);

  const portfolioState = {
    mode: 'PROGRAM',
    programRoot: 'C:/projects/hq',
    program: {
      programId: 'solony-hq',
      name: 'Solony Portfolio HQ',
      objective: 'Unified multi-workspace worker supervision'
    },
    workspaces: [
      {
        workspaceId: 'solony-core',
        name: 'Solony Core',
        path: 'C:\\Users\\dev\\Desktop\\solony',
        priority: 'P0',
        reachable: true,
        board: {
          canonicalRoot: 'C:/Users/dev/Desktop/solony',
          workspace: {
            workspaceId: 'solony-core',
            name: 'Solony Core',
            repoWebUrl: 'https://github.com/axiomfab/solony',
            roadmap: [
              { id: 'R1', title: 'Implement Portfolio prototype [#15]', status: 'IN_PROGRESS', subTasks: [] }
            ],
            issues: [{ number: 15, title: 'Portfolio prototype', state: 'OPEN', type: 'feature' }]
          },
          atomicProjects: [
            {
              conversationId: 'sess-r1-worker',
              title: '[R1][#15] Implement Portfolio prototype',
              roadmapItemId: 'R1',
              issue: '#15',
              isWorking: true,
              progress: { percent: 75 },
              git: { branch: 'feat/r1-portfolio', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
            },
            {
              conversationId: 'sess-r1-worker-2',
              title: '[R1] Portfolio UI Polish',
              roadmapItemId: 'R1',
              isWorking: false,
              progress: { percent: 50 },
              git: { branch: 'feat/r1-polish', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
            }
          ],
          scratchSessions: []
        }
      },
      {
        workspaceId: 'idle-repo',
        name: 'Idle Repo',
        path: 'C:/Users/dev/Documents/Projects/example_app',
        priority: 'P1',
        reachable: true,
        board: {
          canonicalRoot: 'C:/Users/dev/Documents/Projects/example_app',
          workspace: {
            workspaceId: 'idle-repo',
            name: 'Idle Repo',
            roadmap: [{ id: 'R1', title: 'Shipped item', status: 'SHIPPED' }]
          },
          atomicProjects: [],
          scratchSessions: []
        }
      },
      {
        workspaceId: 'missing-repo',
        name: 'Missing Repo',
        path: 'C:/projects/missing-repo',
        priority: 'P2',
        reachable: false,
        board: null
      }
    ]
  };

  const panelHtml = renderProgramPortfolioPanel(portfolioState);
  assert.match(panelHtml, /id="program-portfolio-panel"/);
  assert.doesNotMatch(panelHtml, /program-portfolio-bar/);
  assert.match(panelHtml, /data-program-ws-section="solony-core"/);
  assert.match(panelHtml, /data-program-ws-drag-handle="solony-core"/);
  assert.match(panelHtml, /data-program-ws-drag-handle="missing-repo"/);
  assert.match(panelHtml, /Solony Core/);
  assert.doesNotMatch(panelHtml, /<span class="badge">P[012]<\/span>/);
  assert.match(panelHtml, /title="C:\/Users\/dev\/Desktop\/solony"><code>~\/Desktop\/solony<\/code>/);
  assert.match(panelHtml, /class="program-ws-count" data-program-ws-counts="solony-core" title="2 active workers">2 workers<\/span>/);
  assert.doesNotMatch(panelHtml, /data-program-ws-milestone/);
  assert.doesNotMatch(panelHtml, /\b\d+\s+atomic\b/i);
  assert.match(panelHtml, /Issue #15: Portfolio prototype/);
  assert.match(panelHtml, /Portfolio UI Polish/);
  assert.match(panelHtml, /data-session-id="sess-r1-worker"/);
  assert.match(panelHtml, /data-overflow-toggle="ws:solony-core"/);
  assert.match(panelHtml, /aria-label="Multi-Workspace Overview"/);
  assert.match(panelHtml, /data-program-remove-ws="solony-core"[^>]*><span>Remove workspace from Multi-Workspace Overview<\/span>/);
  assert.match(panelHtml, /class="program-ws-section is-idle is-collapsed"[^>]*data-program-ws-section="idle-repo"/);
  assert.doesNotMatch(panelHtml, /✓ 1\/1 milestones/);
  assert.match(panelHtml, /class="program-ws-count is-idle" data-program-ws-counts="idle-repo" title="No active workers">Idle<\/span>/);
  assert.match(panelHtml, /title="C:\/Users\/dev\/Documents\/Projects\/example_app"><code>\.\.\.\/Projects\/example_app<\/code>/);
  assert.doesNotMatch(panelHtml, /No active workers in/);
  assert.match(panelHtml, /data-program-ws-section="missing-repo"/);
  assert.match(panelHtml, /⚠️ Unreachable/);

  // Hide idle workspaces filter active
  const filteredHtml = renderProgramPortfolioPanel(portfolioState, { hideIdleWorkspaces: true });
  assert.doesNotMatch(filteredHtml, /data-program-ws-section="idle-repo"/);
  assert.match(filteredHtml, /data-program-ws-section="solony-core"/);

  const formHtml = buildEnrollWorkspaceForm({ defaultPath: 'C:/projects/new-ws' });
  assert.match(formHtml, /id="inp-prog-ws-path" value="C:\/projects\/new-ws"/);
  assert.doesNotMatch(formHtml, /inp-prog-ws-priority/);
  assert.doesNotMatch(formHtml, /Portfolio Priority/);

  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: { remove() {}, add() {} } },
    'inp-prog-ws-path': { value: 'C:/projects/new-ws' },
    'enroll-ws-error': { textContent: '', classList: { remove() {}, add() {} } }
  };
  const mockDoc = {
    getElementById: (id) => elements[id] || null,
    querySelector: () => null
  };

  let capturedReq = null;
  let completedState = null;
  const confirmEnroll = promptEnrollWorkspace({
    doc: mockDoc,
    apiCall: async (url, method, body) => {
      capturedReq = { url, method, body };
      return { mode: 'PROGRAM', workspaces: [{ workspaceId: 'new-ws' }] };
    },
    onCompleted: (st) => { completedState = st; }
  });
  await confirmEnroll();
  assert.deepEqual(capturedReq, {
    url: '/api/program-enroll-workspace',
    method: 'POST',
    body: { path: 'C:/projects/new-ws' }
  });
  assert.equal(completedState.mode, 'PROGRAM');
});

test('Program HQ Portfolio Ergonomics (R1 / #15 & R2 / #17) - Failure Path 1 & 2: invalid arguments throw TypeError', () => {
  assert.throws(() => formatDisplayPath(''), {
    name: 'TypeError',
    message: /CRITICAL: rawPath must be a non-empty string\./
  });
  assert.throws(() => formatDisplayPath('C:/repo', { maxSegments: 0 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.maxSegments must be a positive integer\./
  });
  assert.throws(() => formatWorkspaceWorkerBadge(-1), {
    name: 'TypeError',
    message: /CRITICAL: workerCount must be a non-negative integer\./
  });
  assert.throws(() => formatWorkspaceWorkerBadge('2'), {
    name: 'TypeError',
    message: /CRITICAL: workerCount must be a non-negative integer\./
  });
  assert.throws(() => isSessionStale(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => isSessionStale({}, -10), {
    name: 'TypeError',
    message: /CRITICAL: nowMs must be a positive finite number\./
  });
  assert.throws(() => resolveInitialHideIdleWorkspaces({}), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object with getItem\(key\)\./
  });
  assert.throws(() => persistHideIdleWorkspaces(null, 'true'), {
    name: 'TypeError',
    message: /CRITICAL: hideIdle must be a boolean\./
  });
  assert.throws(() => renderProgramWorkspaceSection(null), {
    name: 'TypeError',
    message: /CRITICAL: wsEntry must be a non-null plain object\./
  });
  assert.throws(() => renderProgramWorkspaceSection({ workspaceId: 'w1' }, null), {
    name: 'TypeError',
    message: /CRITICAL: viewOpts must be a non-null plain object\./
  });
  assert.throws(() => renderProgramPortfolioPanel(null), {
    name: 'TypeError',
    message: /CRITICAL: state with a valid program object is required\./
  });
  assert.throws(() => renderProgramPortfolioPanel({ program: {} }, []), {
    name: 'TypeError',
    message: /CRITICAL: viewOpts must be a non-null plain object\./
  });
  assert.throws(() => buildEnrollWorkspaceForm(null), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null plain object\./
  });
  assert.throws(() => buildEnrollWorkspaceForm({ defaultPath: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: params\.defaultPath must be a string when provided\./
  });
  assert.throws(() => promptEnrollWorkspace(null), {
    name: 'TypeError',
    message: /CRITICAL: ctx must be a non-null plain object\./
  });
  assert.throws(() => promptEnrollWorkspace({ doc: { getElementById: () => ({}) }, apiCall: null, onCompleted: () => {} }), {
    name: 'TypeError',
    message: /CRITICAL: ctx\.apiCall and ctx\.onCompleted must be functions\./
  });
});

test('Exclude scratch workers from Workers tab count (#16) - Happy Path: app.js computes workersCount from atomics only', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const vm = await import('node:vm');

  const appSource = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');
  assert.doesNotMatch(appSource, /atomics\.length\s*\+\s*scratchList\.length/);
  const matches = appSource.match(/const workersCount = atomics\.length;/g) || [];
  assert.equal(matches.length, 2, 'Both live reconcile and full render paths in app.js must compute workersCount as atomics.length');

  const recordedTabsCounts = [];
  const mainEl = { innerHTML: '' };
  const badgeEl = { textContent: '' };
  const headerTitleEl = { textContent: '' };

  const sandboxWindow = {
    localStorage: null,
    addEventListener: () => {},
    SolonyCards: {
      ...globalThis.SolonyCards,
      renderWorkspaceTabs: (activeTab, counts) => {
        recordedTabsCounts.push({ activeTab, ...counts });
        return globalThis.SolonyCards.renderWorkspaceTabs(activeTab, counts);
      }
    },
    SolonyModals: globalThis.SolonyModals,
    SolonyDragDrop: {
      destroySortables: () => [],
      initWorkspaceDragAndDrop: () => []
    },
    SolonyReconciler: {
      reconcileWorkersBoard: () => true,
      shouldPollNow: () => false
    },
    fetch: async () => ({
      ok: true,
      json: async () => ({
        mode: 'WORKSPACE',
        workspace: {
          name: 'Solony',
          roadmap: [{ id: 'R1', title: 'Milestone 1', status: 'PLANNED' }]
        },
        atomicProjects: [
          { conversationId: 'atom-1', title: 'Atomic 1', git: { branch: 'feat/1', uncommittedFiles: 0 } },
          { conversationId: 'atom-2', title: 'Atomic 2', git: { branch: 'feat/2', uncommittedFiles: 0 } }
        ],
        scratchSessions: [
          { conversationId: 'scr-1', summary: 'Scratch 1', git: { branch: 'main', uncommittedFiles: 0 } },
          { conversationId: 'scr-2', summary: 'Scratch 2', git: { branch: 'main', uncommittedFiles: 0 } },
          { conversationId: 'scr-3', summary: 'Scratch 3', isWorking: true, git: { branch: 'main', uncommittedFiles: 0 } }
        ]
      })
    })
  };

  const sandboxDoc = {
    hidden: false,
    getElementById: (id) => {
      if (id === 'main-content') return mainEl;
      if (id === 'mode-badge') return badgeEl;
      if (id === 'header-title') return headerTitleEl;
      if (id === 'btn-refresh' || id === 'modal-cancel' || id === 'modal-confirm' || id === 'modal-overlay') {
        return { onclick: null };
      }
      return null;
    },
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: () => {},
    createElement: () => ({ innerHTML: '', firstElementChild: null })
  };

  vm.runInNewContext(appSource, {
    window: sandboxWindow,
    document: sandboxDoc,
    setInterval: () => 1,
    setTimeout: () => 1,
    console
  });

  await new Promise((r) => setImmediate(r));

  assert.equal(recordedTabsCounts.length, 1);
  assert.equal(recordedTabsCounts[0].activeTab, 'issues');
  assert.equal(recordedTabsCounts[0].workersCount, 2, 'workersCount must equal 2 atomics (excluding 3 scratch sessions)');
  assert.equal(recordedTabsCounts[0].hasActiveWorking, false, 'hasActiveWorking must be false when only scratch sessions are working (#115)');
  assert.match(mainEl.innerHTML, /<span class="tab-count">2<\/span>/);
  assert.doesNotMatch(mainEl.innerHTML, /<span class="tab-count">5<\/span>/);
});

test('Exclude scratch workers from Workers tab count (#16) - Failure Path 1 & 2: renderWorkspaceTabs rejects negative or non-numeric workersCount', () => {
  assert.throws(() => renderWorkspaceTabs('workers', { issuesCount: 1, workersCount: -1 }), {
    name: 'TypeError',
    message: /CRITICAL: counts must be an object with non-negative numeric workersCount\./
  });
  assert.throws(() => renderWorkspaceTabs('workers', { issuesCount: 1, workersCount: '2' }), {
    name: 'TypeError',
    message: /CRITICAL: counts must be an object with non-negative numeric workersCount\./
  });
});

test('Worker Card Visualization & Compact Git Popover (R3 / #19) - Happy Path: renders inline progress bar with state tones, narrative with artifact highlights, compact footer metadata, and upward-anchored Git popover', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  // 1. Progress tone resolution
  assert.equal(resolveSessionProgressTone({ isWorking: false, progress: { percent: 30, reason: 'Completed Stage 8' } }), 'healthy');
  assert.equal(resolveSessionProgressTone({ isWorking: true, progress: { percent: 70, reason: 'Uploading commentary' } }), 'healthy');
  assert.equal(resolveSessionProgressTone({ isWaitingForUser: true, progress: { percent: 70 } }), 'waiting');
  assert.equal(resolveSessionProgressTone({ isWorking: false, progress: { percent: 50, reason: 'Consolidate script draft following restart (stalled).' } }), 'stalled');
  assert.equal(resolveSessionProgressTone({ status: 'BLOCKED', progress: { percent: 40 } }), 'stalled');
  // Issue #25: Git merge/action errors are localized to the Git button, so isWorking stays healthy and completed stays completed
  assert.equal(resolveSessionProgressTone({ isWorking: true }, { errorMessage: 'Merge conflict' }), 'healthy');
  assert.equal(resolveSessionProgressTone({ isWorking: false, progress: { percent: 100 } }, { errorMessage: 'Merge conflict' }), 'completed');

  // 2. Narrative extraction & artifact filename highlighting
  assert.equal(
    resolveSessionNarrative({
      title: '[R8.1] 1959: The Watershed Year of Jazz',
      progress: { percent: 30, reason: 'Completed Stage 8; generated 08_youtube_manifest.md.' }
    }),
    'Completed Stage 8; generated 08_youtube_manifest.md.'
  );
  assert.equal(
    resolveSessionNarrative({
      title: '[R8.1] 1959: The Watershed Year of Jazz',
      lastPrompt: 'Verify audio levels and export manifest.json'
    }),
    'Verify audio levels and export manifest.json'
  );
  assert.equal(
    resolveSessionNarrative({
      title: 'Identical Title',
      summary: 'Identical Title'
    }),
    ''
  );
  assert.equal(
    formatNarrativeHtml('Generated 08_youtube_manifest.md and <script>'),
    'Generated <span class="narrative-file">08_youtube_manifest.md</span> and &lt;script&gt;'
  );

  // 3. Full Worker Card rendering (Healthy vs Stalled vs Working)
  const healthyCard = renderSessionCard(
    {
      conversationId: 'e169c9b2-1111-2222-3333-444444444444',
      title: '[R8.1] 1959: The Watershed Year of Jazz',
      roadmapItemId: 'R8.1',
      issue: '#11',
      artifactCount: 8,
      artifacts: ['08_youtube_manifest.md'],
      updatedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
      progress: {
        percent: 30,
        reason: 'Completed Stage 8; uploaded all 8 commentary videos and generated 08_youtube_manifest.md.'
      },
      git: { branch: 'feat/r8-1-jazz', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
    },
    false
  );
  assert.match(healthyCard, /class="card-inline-progress tone-healthy"/);
  assert.match(healthyCard, /<span class="card-progress-pct">30%<\/span>/);
  assert.match(healthyCard, /class="card-progress-fill" style="width:30%"/);
  assert.match(healthyCard, /class="card-narrative"[^>]*>Completed Stage 8; uploaded all 8 commentary videos and generated <span class="narrative-file">08_youtube_manifest\.md<\/span>\.<\/div>/);
  assert.match(healthyCard, /<span class="card-meta-left">15m ago • <code>#e169c9b2<\/code><\/span>/);
  assert.match(healthyCard, /<span class="git-chip-branch">.*<span>Git<\/span><\/span>/);

  // Verify standardized right-hand pill order: Git -> Artifacts -> Issue
  const gitIdx = healthyCard.indexOf('data-git-chip-wrap="e169c9b2-1111-2222-3333-444444444444"');
  const docIdx = healthyCard.indexOf('Artifacts (8)');
  const issIdx = healthyCard.indexOf('data-git-chip-wrap="issues:e169c9b2-1111-2222-3333-444444444444"');
  assert.ok(gitIdx > 0 && docIdx > gitIdx && issIdx > docIdx, 'Bottom-right pills must be ordered: Git, Artifacts, Issue');
  assert.doesNotMatch(healthyCard, /roadmap:e169c9b2/);

  const stalledCard = renderSessionCard(
    {
      conversationId: '168bb840-aaaa-bbbb-cccc-dddddddddddd',
      title: '[R7.1] Jimi Hendrix: The Sonic Alchemist & The Electric Church',
      roadmapItemId: 'R7.1',
      issue: '#2564',
      artifactCount: 3,
      isLinkedWorktree: false,
      updatedAt: new Date().toISOString(),
      progress: {
        percent: 50,
        reason: 'Consolidate script draft following restart (stalled).'
      },
      git: { branch: 'feat/r7-1-1-jimi-hendrix-the-sonic-alc', uncommittedFiles: 0, aheadCount: 0, isMerged: false }
    },
    false,
    { openGitDropdownId: '168bb840-aaaa-bbbb-cccc-dddddddddddd' }
  );
  assert.match(stalledCard, /session-card\s+is-stalled/);
  assert.match(stalledCard, /class="card-inline-progress tone-stalled"/);
  assert.match(stalledCard, /class="card-narrative is-stalled"[^>]*>Consolidate script draft following restart \(stalled\)\.<\/div>/);
  assert.match(stalledCard, /data-copy-branch="feat\/r7-1-1-jimi-hendrix-the-sonic-alc"/);
  assert.match(stalledCard, /<span>Checkout<\/span><span>Canonical Root<\/span>/);
  assert.match(stalledCard, /<span>State<\/span><span>Base • ✓ Clean<\/span>/);
  assert.match(stalledCard, /Merge into main \(no new commits\)/);

  // Verify upward-anchored popover CSS
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(stylesCss, /\.git-chip-dropdown\s*\{[^}]*bottom:\s*calc\(100%\s*\+\s*6px\);[^}]*right:\s*0;/s);
});

test('Worker Card Visualization & Compact Git Popover (R3 / #19) - Failure Path 1 & 2: invalid inputs to resolveSessionProgressTone, resolveSessionNarrative, and formatNarrativeHtml throw TypeError', () => {
  assert.throws(() => resolveSessionProgressTone(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveSessionProgressTone({}, []), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => resolveSessionNarrative(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveSessionNarrative(['invalid']), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => formatNarrativeHtml(null), {
    name: 'TypeError',
    message: /CRITICAL: narrative must be a string\./
  });
  assert.throws(() => formatNarrativeHtml(42), {
    name: 'TypeError',
    message: /CRITICAL: narrative must be a string\./
  });
});

test('Active worker green progress tone & removal of 4-dot header loading spinner (#22) - Happy Path: working sessions render green tone-healthy without working-dots in card headers while waiting sessions render tone-waiting', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  assert.equal(resolveSessionProgressTone({ isWorking: true, progress: { percent: 0 } }), 'healthy');
  assert.equal(resolveSessionProgressTone({ isWorking: true, isWaitingForUser: true, progress: { percent: 25 } }), 'healthy');
  assert.equal(resolveSessionProgressTone({ isWorking: false, isWaitingForUser: true, progress: { percent: 40 } }), 'waiting');
  assert.equal(resolveSessionProgressTone({ isWorking: false, status: 'WAITING_FOR_USER', progress: { percent: 40 } }), 'waiting');

  const workingCardHtml = renderSessionCard(
    {
      conversationId: '871defed-1111-2222-3333-444444444444',
      title: 'Fix #21',
      isWorking: true,
      progress: { percent: 0 },
      git: { branch: 'feat/worker-fix-21', uncommittedFiles: 0, aheadCount: 0, isMerged: false }
    },
    false
  );
  assert.match(workingCardHtml, /class="project-card session-card is-working"/);
  assert.match(workingCardHtml, /class="card-inline-progress tone-healthy is-active"/);
  assert.match(workingCardHtml, /class="card-progress-sparkle"/);
  assert.doesNotMatch(workingCardHtml, /card-progress-dot/);
  assert.doesNotMatch(workingCardHtml, /tone-waiting/);
  assert.doesNotMatch(workingCardHtml, /working-dots/);

  const waitingCardHtml = renderSessionCard(
    {
      conversationId: 'faccc9bb-1111-2222-3333-444444444444',
      title: '[R4][#20] Add High-Level Checkpoint Status Enum',
      isWorking: false,
      isWaitingForUser: true,
      progress: { percent: 50 },
      git: { branch: 'feat/r4', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
    },
    false
  );
  assert.match(waitingCardHtml, /class="card-inline-progress tone-waiting"/);
  assert.doesNotMatch(waitingCardHtml, /card-progress-sparkle|card-progress-dot/);
  assert.doesNotMatch(waitingCardHtml, /working-dots/);

  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(stylesCss, /\.card-inline-progress\.is-active\s+\.card-progress-pct\s*\{\s*color:\s*var\(--sol-status-success\);/s);
  assert.match(stylesCss, /\.card-inline-progress\.tone-healthy\s+\.card-progress-pct\s*\{\s*color:\s*var\(--sol-status-success\);/s);
  assert.match(stylesCss, /\.card-inline-progress\.tone-waiting\s+\.card-progress-pct\s*\{\s*color:\s*var\(--sol-status-warning\);/s);
});

test('Active worker green progress tone & removal of 4-dot header loading spinner (#22) - Failure Path 1 & 2: invalid inputs to resolveSessionProgressTone throw TypeError', () => {
  assert.throws(() => resolveSessionProgressTone(undefined), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveSessionProgressTone({ isWorking: true }, 'invalid-options'), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
});

test('Git Popover Commit Workflow & Context-Aware Actions (#21) - Happy Path: surfaces Commit changes action, commit message input, and expandable dirty file list when uncommittedFiles > 0, and avoids Merge into main on base branch', () => {
  assert.equal(
    resolveDefaultCommitMessage({ issue: '#20', title: '[#20] Checkpoint Status Enum' }),
    'feat: update Checkpoint Status Enum'
  );
  assert.equal(
    resolveDefaultCommitMessage({ title: '' }),
    'feat: update deliverables'
  );
  assert.equal(
    resolveDefaultCommitMessage({ branch: 'main' }),
    'feat: update deliverables'
  );

  // 1. Dirty checkout on main (Canonical Root) -> must show Commit changes, NOT disabled Merge into main
  const dirtyMainSession = {
    conversationId: 'sess-dirty-main-21',
    title: 'Fix #21',
    isLinkedWorktree: false,
    git: {
      branch: 'main',
      uncommittedFiles: 12,
      dirtyFiles: [
        { status: 'M', path: 'sidecars/solony-panel/ui/cards.js' },
        { status: '??', path: 'docs/assets/git_popover_uncommitted_files.png' }
      ],
      aheadCount: 0,
      isMerged: false
    }
  };
  const dirtyMainHtml = renderGitStatusChip(dirtyMainSession, { isScratch: false, isOpen: true });
  assert.match(dirtyMainHtml, /<span>State<\/span><span>Base \u2022 \u25cf 12 uncommitted<\/span>/);
  assert.match(dirtyMainHtml, /data-commit-changes="sess-dirty-main-21"/);
  assert.match(dirtyMainHtml, /Commit changes \(12 files\)/);
  assert.match(dirtyMainHtml, /data-commit-msg-input="sess-dirty-main-21"[^>]*value="feat: update Fix #21"/);
  assert.match(dirtyMainHtml, /Review 12 uncommitted files/);
  assert.match(dirtyMainHtml, /sidecars\/solony-panel\/ui\/cards\.js/);
  assert.doesNotMatch(dirtyMainHtml, /Merge into main/);

  // 2. Clean checkout on main (Canonical Root) -> must show Working tree clean (main), NOT Merge into main
  const cleanMainSession = {
    conversationId: 'sess-clean-main-21',
    title: 'Clean Main Session',
    isLinkedWorktree: false,
    git: {
      branch: 'main',
      uncommittedFiles: 0,
      dirtyFiles: [],
      aheadCount: 0,
      isMerged: false
    }
  };
  const cleanMainHtml = renderGitStatusChip(cleanMainSession, { isScratch: false, isOpen: true });
  assert.match(cleanMainHtml, /\u2713 Working tree clean \(main\)/);
  assert.doesNotMatch(cleanMainHtml, /Merge into main/);
});

test('resolveDefaultCommitMessage (#21) - Failure Path 1 & 2: null or non-object target throws TypeError', () => {
  assert.throws(() => resolveDefaultCommitMessage(null), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null plain object\./
  });
  assert.throws(() => resolveDefaultCommitMessage(['array']), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null plain object\./
  });
});

test('High-Level Checkpoint Status Enum & Animated Progress Bar States (R4 / #20) - Happy Path: maps IN_PROGRESS, WAITING_FOR_USER, BLOCKED, and COMPLETED to distinct visual states', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  // 1. resolveSessionCheckpointStatus enum mapping
  assert.equal(resolveSessionCheckpointStatus({ isWorking: true, progress: { percent: 45, status: 'IN_PROGRESS' } }), 'IN_PROGRESS');
  assert.equal(resolveSessionCheckpointStatus({ isWorking: false, progress: { percent: 45, status: 'IN_PROGRESS' } }), 'IN_PROGRESS');
  assert.equal(resolveSessionCheckpointStatus({ isWorking: false, progress: { percent: 60, status: 'WAITING_FOR_USER' } }), 'WAITING_FOR_USER');
  assert.equal(resolveSessionCheckpointStatus({ isWorking: false, isWaitingForUser: true, progress: { percent: 60 } }), 'WAITING_FOR_USER');
  assert.equal(resolveSessionCheckpointStatus({ isWorking: false, progress: { percent: 50, status: 'BLOCKED' } }), 'BLOCKED');
  assert.equal(resolveSessionCheckpointStatus({ isWorking: false, status: 'COMPLETED', progress: { percent: 100 } }), 'COMPLETED');
  assert.equal(resolveSessionCheckpointStatus({ isWorking: false, progress: { percent: 100 } }), 'COMPLETED');

  // 2. resolveSessionProgressTone mapping
  assert.equal(resolveSessionProgressTone({ isWorking: true, progress: { percent: 45, status: 'IN_PROGRESS' } }), 'healthy');
  assert.equal(resolveSessionProgressTone({ isWorking: false, progress: { percent: 60, status: 'WAITING_FOR_USER' } }), 'waiting');
  assert.equal(resolveSessionProgressTone({ isWorking: false, progress: { percent: 50, status: 'BLOCKED' } }), 'stalled');
  assert.equal(resolveSessionProgressTone({ isWorking: false, progress: { percent: 100, status: 'COMPLETED' } }), 'completed');

  // 3. Actively Working (IN_PROGRESS + isWorking: true) -> emerald green bar with animated AI sparkle (.tone-healthy.is-active)
  const workingCard = renderSessionCard(
    {
      conversationId: 'r4-working-11111111',
      title: '[R4] Active Worker',
      isWorking: true,
      progress: { percent: 55, status: 'IN_PROGRESS', reason: 'Running verification suite.' },
      git: { branch: 'feat/r4', uncommittedFiles: 0 }
    },
    false
  );
  assert.match(workingCard, /class="card-inline-progress tone-healthy is-active"/);
  assert.match(workingCard, /class="card-progress-sparkle"/);
  assert.doesNotMatch(workingCard, /card-progress-dot/);
  assert.match(workingCard, /data-checkpoint-status="IN_PROGRESS"/);
  assert.match(workingCard, /<span class="card-progress-pct">55%<\/span>/);

  // 4. Idle In-Progress (IN_PROGRESS + isWorking: false) -> static emerald green bar (.tone-healthy without .is-active or sparkle)
  const idleInProgCard = renderSessionCard(
    {
      conversationId: 'r4-idle-22222222',
      title: '[R4] Idle In-Progress Worker',
      isWorking: false,
      progress: { percent: 55, status: 'IN_PROGRESS', reason: 'Completed Stage 3.' },
      git: { branch: 'feat/r4', uncommittedFiles: 0 }
    },
    false
  );
  assert.match(idleInProgCard, /class="card-inline-progress tone-healthy"/);
  assert.doesNotMatch(idleInProgCard, /is-active|is-pulsing|card-progress-dot|card-progress-sparkle/);

  // 5. Waiting for User (WAITING_FOR_USER) -> warm amber bar (.tone-waiting) + blinking chat icon (.is-waiting-user)
  const waitingCard = renderSessionCard(
    {
      conversationId: 'r4-waiting-33333333',
      title: '[R4] Waiting Worker',
      isWorking: false,
      progress: { percent: 60, status: 'WAITING_FOR_USER', reason: 'Awaiting user decision on schema.' },
      git: { branch: 'feat/r4', uncommittedFiles: 0 }
    },
    false
  );
  assert.match(waitingCard, /class="card-inline-progress tone-waiting"/);
  assert.match(waitingCard, /data-checkpoint-status="WAITING_FOR_USER"/);
  assert.match(waitingCard, /class="icon-btn is-waiting-user"[^>]*data-open-chat="r4-waiting-33333333"/);

  // 6. Completed (COMPLETED / 100%) -> static solid green bar (.tone-completed) with "100%" indicator (no checkmark)
  const completedCard = renderSessionCard(
    {
      conversationId: 'r4-completed-44444444',
      title: '[R4] Completed Worker',
      isWorking: false,
      progress: { percent: 100, status: 'COMPLETED', reason: 'All deliverables and tests complete.' },
      git: { branch: 'feat/r4', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
    },
    false
  );
  assert.match(completedCard, /class="card-inline-progress tone-completed"/);
  assert.doesNotMatch(completedCard, /is-active|is-pulsing|card-progress-dot/);
  assert.match(completedCard, /data-checkpoint-status="COMPLETED"/);
  assert.match(completedCard, /<span class="card-progress-pct">100%<\/span>/);

  // 7. Verify CSS keyframes and tone-completed styles exist in styles.css
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(stylesCss, /@keyframes solony-sparkle-pulse/);
  assert.match(stylesCss, /@keyframes solony-progress-shimmer/);
  assert.match(stylesCss, /\.card-inline-progress\.tone-completed \.card-progress-fill/);
  assert.match(stylesCss, /\.card-progress-sparkle/);
  assert.doesNotMatch(stylesCss, /@keyframes solony-progress-dot-blink|\.card-progress-dot/);
});

test('High-Level Checkpoint Status Enum (R4 / #20) - Failure Path 1 & 2: resolveSessionCheckpointStatus throws TypeError on invalid sess or options', () => {
  assert.throws(() => resolveSessionCheckpointStatus(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveSessionCheckpointStatus({}, null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
});

test('dismissOverflowMenus (#23) - Happy Path: immediately dismisses and hides all open overflow dropdowns, buttons, and wraps', () => {
  function createMockElement(initialClasses = []) {
    const classList = new Set(initialClasses);
    return {
      classList: {
        has: (c) => classList.has(c),
        contains: (c) => classList.has(c),
        add: (c) => classList.add(c),
        remove: (c) => classList.delete(c)
      }
    };
  }

  const wrap1 = createMockElement(['overflow-menu-wrap', 'is-open']);
  const wrap2 = createMockElement(['overflow-menu-wrap', 'is-open']);
  const wrapClosed = createMockElement(['overflow-menu-wrap']);

  const btn1 = createMockElement(['icon-btn', 'overflow-btn', 'active']);
  const btn2 = createMockElement(['icon-btn', 'overflow-btn', 'active']);

  const menu1 = createMockElement(['overflow-menu-dropdown']);
  const menu2 = createMockElement(['overflow-menu-dropdown']);
  const menuAlreadyHidden = createMockElement(['overflow-menu-dropdown', 'hidden']);

  const mockDoc = {
    querySelectorAll: (selector) => {
      if (selector === '.overflow-menu-wrap.is-open') return [wrap1, wrap2];
      if (selector === '.overflow-btn.active') return [btn1, btn2];
      if (selector === '.overflow-menu-dropdown:not(.hidden)') return [menu1, menu2];
      return [];
    }
  };

  const count = dismissOverflowMenus(mockDoc);
  assert.equal(count, 2);

  assert.equal(wrap1.classList.contains('is-open'), false);
  assert.equal(wrap2.classList.contains('is-open'), false);
  assert.equal(wrapClosed.classList.contains('is-open'), false);

  assert.equal(btn1.classList.contains('active'), false);
  assert.equal(btn2.classList.contains('active'), false);

  assert.equal(menu1.classList.contains('hidden'), true);
  assert.equal(menu2.classList.contains('hidden'), true);
});

test('dismissOverflowMenus (#23) - Failure Path 1 & 2: invalid doc or missing querySelectorAll throws TypeError', () => {
  assert.throws(() => dismissOverflowMenus(null), {
    name: 'TypeError',
    message: /CRITICAL: doc must be a DOM Document or Element with querySelectorAll\./
  });
  assert.throws(() => dismissOverflowMenus({}), {
    name: 'TypeError',
    message: /CRITICAL: doc must be a DOM Document or Element with querySelectorAll\./
  });
});

test('Overflow menu dismissal in openModal (#23) - Happy Path: openModal immediately dismisses background overflow menus', () => {
  function createMockElement(initialClasses = []) {
    const classList = new Set(initialClasses);
    return {
      classList: {
        has: (c) => classList.has(c),
        contains: (c) => classList.has(c),
        add: (c) => classList.add(c),
        remove: (c) => classList.delete(c)
      }
    };
  }

  const wrap = createMockElement(['overflow-menu-wrap', 'is-open']);
  const btn = createMockElement(['icon-btn', 'overflow-btn', 'active']);
  const menu = createMockElement(['overflow-menu-dropdown']);
  const overlay = createMockElement(['hidden']);

  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': overlay
  };

  const mockDoc = {
    getElementById: (id) => elements[id] || null,
    querySelector: () => null,
    querySelectorAll: (selector) => {
      if (selector === '.overflow-menu-wrap.is-open') return [wrap];
      if (selector === '.overflow-btn.active') return [btn];
      if (selector === '.overflow-menu-dropdown:not(.hidden)') return [menu];
      return [];
    }
  };

  openModal(mockDoc, 'Archive Session', '<div>Confirm</div>', () => {});

  assert.equal(overlay.classList.contains('hidden'), false);
  assert.equal(wrap.classList.contains('is-open'), false);
  assert.equal(btn.classList.contains('active'), false);
  assert.equal(menu.classList.contains('hidden'), true);
});

test('Git Popover Dynamic Flipping & Viewport Boundary Clamping (#24) - Happy Path: flips downward near top of viewport, stays upward when clearance ample, and clamps max-height', () => {
  function createMockElement(initialClasses = [], rect = { top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 }) {
    const classList = new Set(initialClasses);
    const styleObj = {};
    return {
      classList: {
        has: (c) => classList.has(c),
        contains: (c) => classList.has(c),
        add: (c) => classList.add(c),
        remove: (c) => classList.delete(c)
      },
      style: styleObj,
      offsetHeight: rect.height || 0,
      getBoundingClientRect: () => ({ ...rect }),
      closest: (sel) => null,
      parentElement: null,
      querySelector: (sel) => null,
      querySelectorAll: (sel) => []
    };
  }

  // 1. Case: Popover near top of board (trigger rect.top = 120, spaceAbove = 120 < 360, spaceBelow = 768 - 150 = 618)
  const trigger1 = createMockElement(['git-status-chip'], { top: 120, bottom: 150, left: 400, right: 460, height: 30, width: 60 });
  const dd1 = createMockElement(['git-chip-dropdown'], { top: -200, bottom: 120, left: 200, right: 460, height: 320, width: 260 });
  const wrap1 = createMockElement(['git-chip-wrap', 'is-open']);
  dd1.parentElement = wrap1;
  dd1.closest = (sel) => (sel === '.git-chip-wrap' ? wrap1 : null);
  wrap1.querySelector = (sel) => (sel === '[data-git-chip-toggle]' ? trigger1 : null);

  const mockDoc1 = {
    querySelectorAll: (sel) => (sel === '.git-chip-dropdown:not(.hidden)' ? [dd1] : []),
    ownerDocument: null
  };

  const results1 = adjustGitDropdownPlacement(mockDoc1, { viewportHeight: 768, minClearance: 360 });
  assert.equal(results1.length, 1);
  assert.equal(results1[0].opensDown, true);
  assert.equal(dd1.classList.contains('opens-down'), true);
  assert.equal(wrap1.classList.contains('opens-down'), true);
  assert.equal(dd1.style.overflowY, 'auto');
  assert.equal(results1[0].maxHeight, 480);
  assert.equal(dd1.style.maxHeight, '480px');

  // 2. Case: Popover in lower section of board (trigger rect.top = 580, spaceAbove = 580 >= 360, spaceBelow = 768 - 610 = 158)
  const trigger2 = createMockElement(['git-status-chip'], { top: 580, bottom: 610, left: 400, right: 460, height: 30, width: 60 });
  const dd2 = createMockElement(['git-chip-dropdown', 'opens-down'], { top: 260, bottom: 580, left: 200, right: 460, height: 320, width: 260 });
  const wrap2 = createMockElement(['git-chip-wrap', 'is-open', 'opens-down']);
  dd2.parentElement = wrap2;
  dd2.closest = (sel) => (sel === '.git-chip-wrap' ? wrap2 : null);
  wrap2.querySelector = (sel) => (sel === '[data-git-chip-toggle]' ? trigger2 : null);

  const results2 = adjustGitDropdownPlacement(dd2, { viewportHeight: 768, minClearance: 360 });
  assert.equal(results2.length, 1);
  assert.equal(results2[0].opensDown, false);
  assert.equal(dd2.classList.contains('opens-down'), false);
  assert.equal(wrap2.classList.contains('opens-down'), false);
  assert.equal(results2[0].maxHeight, 480);
  assert.equal(dd2.style.maxHeight, '480px');

  // 3. Case: Constrained viewport height (viewportHeight = 300, trigger top = 70, bottom = 95, spaceBelow = 205)
  const trigger3 = createMockElement(['git-status-chip'], { top: 70, bottom: 95, left: 400, right: 460, height: 25, width: 60 });
  const dd3 = createMockElement(['git-chip-dropdown'], { top: -200, bottom: 70, left: 200, right: 460, height: 270, width: 260 });
  const wrap3 = createMockElement(['git-chip-wrap', 'is-open']);
  dd3.parentElement = wrap3;
  dd3.closest = (sel) => (sel === '.git-chip-wrap' ? wrap3 : null);
  wrap3.querySelector = (sel) => (sel === '[data-git-chip-toggle]' ? trigger3 : null);

  const results3 = adjustGitDropdownPlacement(dd3, { viewportHeight: 300 });
  assert.equal(results3.length, 1);
  assert.equal(results3[0].opensDown, true);
  // Max available height = 300 - 95 - 16 = 189
  assert.equal(results3[0].maxHeight, 189);
  assert.equal(dd3.style.maxHeight, '189px');

  // 4. Case: Horizontal boundary clamping when dropdown hangs off left edge (left = -10, width = 280)
  const trigger4 = createMockElement(['git-status-chip'], { top: 120, bottom: 150, left: 50, right: 110, height: 30, width: 60 });
  const dd4 = createMockElement(['git-chip-dropdown'], { top: 150, bottom: 450, left: -10, right: 270, height: 300, width: 280 });
  const wrap4 = createMockElement(['git-chip-wrap', 'is-open']);
  dd4.parentElement = wrap4;
  dd4.closest = (sel) => (sel === '.git-chip-wrap' ? wrap4 : null);
  wrap4.querySelector = (sel) => (sel === '[data-git-chip-toggle]' ? trigger4 : null);

  adjustGitDropdownPlacement(dd4, { viewportHeight: 768 });
  assert.equal(dd4.style.right, '-26px'); // 16 - (-10) = 26px shift

  // 5. Case: renderGitStatusChip with options.opensDown = true
  const chipHtml = renderGitStatusChip({ branch: 'feat/worker-fix-24', conversationId: 'c-fix-24' }, { isOpen: true, opensDown: true });
  assert.match(chipHtml, /class="git-chip-wrap is-open opens-down"/);
  assert.match(chipHtml, /class="git-chip-dropdown opens-down"/);

  // 6. Case: verify styles.css contains downward flip and max-height constraints
  const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui/styles.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  assert.match(css, /\.git-chip-dropdown\s*\{[^}]*max-height:\s*min\(480px,\s*calc\(100vh - 32px\)\);/s);
  assert.match(css, /\.git-chip-dropdown\s*\{[^}]*overflow-y:\s*auto;/s);
  assert.match(css, /\.git-chip-dropdown\.opens-down,\s*\.git-chip-wrap\.opens-down\s+\.git-chip-dropdown\s*\{[^}]*top:\s*calc\(100% \+ 8px\);/s);
  assert.match(css, /\.git-chip-wrap\.is-open\.opens-down::after\s*\{[^}]*top:\s*100%;/s);
});

test('adjustGitDropdownPlacement (#24) - Failure Path 1 & 2: invalid target or options throw TypeError', () => {
  // Failure Path 1: Invalid target
  assert.throws(() => adjustGitDropdownPlacement(null), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null HTMLElement or Document./
  });
  assert.throws(() => adjustGitDropdownPlacement(undefined), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null HTMLElement or Document./
  });
  assert.throws(() => adjustGitDropdownPlacement('invalid-target'), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null HTMLElement or Document./
  });

  // Failure Path 2: Invalid options
  const mockTarget = { querySelectorAll: () => [] };
  assert.throws(() => adjustGitDropdownPlacement(mockTarget, 'invalid-options'), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object./
  });
  assert.throws(() => adjustGitDropdownPlacement(mockTarget, { minClearance: 'invalid' }), {
    name: 'TypeError',
    message: /CRITICAL: options.minClearance must be a non-negative number./
  });
  assert.throws(() => adjustGitDropdownPlacement(mockTarget, { minClearance: -10 }), {
    name: 'TypeError',
    message: /CRITICAL: options.minClearance must be a non-negative number./
  });
  assert.throws(() => adjustGitDropdownPlacement(mockTarget, { viewportHeight: -50 }), {
    name: 'TypeError',
    message: /CRITICAL: options.viewportHeight must be a positive number./
  });
  assert.throws(() => adjustGitDropdownPlacement(mockTarget, { viewportWidth: 0 }), {
    name: 'TypeError',
    message: /CRITICAL: options.viewportWidth must be a positive number./
  });
  assert.throws(() => renderGitStatusChip({ branch: 'main' }, { opensDown: 'invalid' }), {
    name: 'TypeError',
    message: /CRITICAL: options.opensDown must be a boolean./
  });
});

// --- Issue #25: Git Error Localization & Narrative Disambiguation ---

test('isNarrativeStalled (#25) - Happy Path: distinguishes positive conflict resolution from active stalls', () => {
  assert.equal(isNarrativeStalled('Resolved merge conflict with main on feat/worker-fix-25'), false);
  assert.equal(isNarrativeStalled('Resolving merge conflict with main'), false);
  assert.equal(isNarrativeStalled('Fixed merge conflict in test_ui_tabs.mjs'), false);
  assert.equal(isNarrativeStalled('Merge conflict resolved cleanly'), false);
  assert.equal(isNarrativeStalled('Merged without conflict'), false);
  assert.equal(isNarrativeStalled('Normal task execution in progress'), false);
  assert.equal(isNarrativeStalled('   '), false);

  // Active stall keywords and unresolved conflicts return true
  assert.equal(isNarrativeStalled('Merge conflict in sidecars/cards.js'), true);
  assert.equal(isNarrativeStalled('Unresolved conflict on feat/branch'), true);
  assert.equal(isNarrativeStalled('Worker stalled on step 4'), true);
  assert.equal(isNarrativeStalled('Task blocked by missing permissions'), true);
  assert.equal(isNarrativeStalled('Build failed with exit code 1'), true);
  assert.equal(isNarrativeStalled('Process aborted by timeout'), true);
});

test('isNarrativeStalled (#25) - Failure Path 1 & 2: invalid text throws TypeError', () => {
  assert.throws(() => isNarrativeStalled(null), {
    name: 'TypeError',
    message: /CRITICAL: text must be a string\./
  });
  assert.throws(() => isNarrativeStalled(12345), {
    name: 'TypeError',
    message: /CRITICAL: text must be a string\./
  });
});

test('Completed worker card remains green on git merge conflict and localizes error to Git button (#25) - Happy Path', () => {
  const completedSession = {
    conversationId: 'sess-completed-conflict',
    title: 'Implement Feature X',
    isWorking: false,
    git: {
      branch: 'feat/feature-x',
      aheadCount: 2,
      uncommittedFiles: 0,
      isMerged: false
    },
    progress: {
      percent: 100,
      status: 'COMPLETED',
      reason: 'Resolved merge conflict with main on feat/feature-x'
    }
  };

  const gitActionErrors = new Map([
    ['sess-completed-conflict', 'Merge conflict in src/core/index.mjs: Automatic merge failed']
  ]);

  // 1. resolveSessionCheckpointStatus & tone remain COMPLETED / completed
  assert.equal(resolveSessionCheckpointStatus(completedSession, { errorMessage: gitActionErrors.get('sess-completed-conflict') }), 'COMPLETED');
  assert.equal(resolveSessionProgressTone(completedSession, { errorMessage: gitActionErrors.get('sess-completed-conflict') }), 'completed');

  // 2. renderSessionCard output keeps green completed tone and does NOT turn card red
  const cardHtml = renderSessionCard(completedSession, false, { gitActionErrors });
  assert.doesNotMatch(cardHtml, /session-card[^>]*is-stalled/);
  assert.match(cardHtml, /card-inline-progress tone-completed/);
  assert.match(cardHtml, /class="card-progress-pct">100%<\/span>/);
  assert.match(cardHtml, /style="width:100%"/);
  assert.doesNotMatch(cardHtml, /icon-btn[^>]*is-stalled-btn/);
  assert.doesNotMatch(cardHtml, /card-narrative is-stalled/);

  // 3. Git chip button alone turns red with error dot and error aria-label (no redundant title on hover-popover chip)
  assert.match(cardHtml, /class="git-status-chip tone-error has-error/);
  assert.match(cardHtml, /class="git-chip-error-dot"/);
  assert.match(cardHtml, /aria-label="Git error: Merge conflict in src\/core\/index\.mjs: Automatic merge failed"/);
  assert.doesNotMatch(cardHtml, /<button[^>]*data-git-chip-toggle[^>]*title=/);
});

test('Positive narrative phrases with conflict do not trigger BLOCKED (#25) - Happy Path', () => {
  const activeSessionWithPositiveNarrative = {
    conversationId: 'sess-in-prog',
    isWorking: true,
    progress: {
      percent: 65,
      reason: 'Resolved merge conflict with main on feat/worker-fix-25'
    }
  };
  assert.equal(resolveSessionCheckpointStatus(activeSessionWithPositiveNarrative), 'IN_PROGRESS');
  assert.equal(resolveSessionProgressTone(activeSessionWithPositiveNarrative), 'healthy');

  const stalledSessionWithConflict = {
    conversationId: 'sess-stalled',
    isWorking: false,
    progress: {
      percent: 50,
      reason: 'Merge conflict detected in src/core/cards.mjs'
    }
  };
  assert.equal(resolveSessionCheckpointStatus(stalledSessionWithConflict), 'BLOCKED');
  assert.equal(resolveSessionProgressTone(stalledSessionWithConflict), 'stalled');
});

// --- Issue #31: False-positive BLOCKED on domain "conflict" text & 100% WAITING_FOR_USER ---

test('isNarrativeStalled (#31) - Happy Path: ignores domain "conflict" nouns while catching genuine git/merge conflicts', () => {
  assert.equal(
    isNarrativeStalled('Proposed AST-based human-readable constraint formatting for conflict banners and hover cards.'),
    false
  );
  assert.equal(isNarrativeStalled('Added conflict detection and scheduling conflict UI'), false);
  assert.equal(isNarrativeStalled('Git conflict in sidecars/solony-panel/ui/cards.js'), true);
  assert.equal(isNarrativeStalled('Rebase conflict on feat/worker-fix-31'), true);
});

test('resolveSessionCheckpointStatus (#31) - Happy Path: active isWorking stays IN_PROGRESS and 100% WAITING_FOR_USER stays WAITING_FOR_USER', () => {
  const workingWithDomainConflict = {
    conversationId: 'sess-31-working',
    isWorking: true,
    progress: {
      percent: 100,
      status: 'WAITING_FOR_USER',
      reason: 'Proposed AST-based human-readable constraint formatting for conflict banners and hover cards.'
    }
  };
  assert.equal(resolveSessionCheckpointStatus(workingWithDomainConflict), 'IN_PROGRESS');
  assert.equal(resolveSessionProgressTone(workingWithDomainConflict), 'healthy');

  const workingWithStaleConflict = {
    conversationId: 'sess-31-working-stale',
    isWorking: true,
    progress: {
      percent: 40,
      reason: 'Merge conflict in sidecars/cards.js'
    }
  };
  assert.equal(resolveSessionCheckpointStatus(workingWithStaleConflict), 'IN_PROGRESS');

  const idleWaitingAt100 = {
    conversationId: 'sess-31-waiting-100',
    isWorking: false,
    progress: {
      percent: 100,
      status: 'WAITING_FOR_USER',
      reason: 'Proposed AST-based human-readable constraint formatting for conflict banners and hover cards.'
    }
  };
  assert.equal(resolveSessionCheckpointStatus(idleWaitingAt100), 'WAITING_FOR_USER');
  assert.equal(resolveSessionProgressTone(idleWaitingAt100), 'waiting');

  const cardHtml = renderSessionCard(idleWaitingAt100, false);
  assert.match(cardHtml, /class="card-inline-progress tone-waiting"/);
  assert.match(cardHtml, /data-checkpoint-status="WAITING_FOR_USER"/);
  assert.doesNotMatch(cardHtml, /is-stalled/);
});

test('resolveSessionCheckpointStatus (#31) - Failure Path 1 & 2: rejects array sess and array options with TypeError', () => {
  assert.throws(() => resolveSessionCheckpointStatus([]), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveSessionCheckpointStatus({}, []), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
});

test('isSessionProgressPulsing (#26) - Happy Path: correctly identifies pulsing progress states for active working sessions, zero-progress sessions, and rejects idle/blocked states', () => {
  // Active session at 0%
  const activeZeroPctSess = { conversationId: 'c1', isWorking: true, progress: { percent: 0 } };
  assert.equal(isSessionProgressPulsing(activeZeroPctSess), true);

  // Active session at 50%
  const activeFiftyPctSess = { conversationId: 'c2', isWorking: true, progress: { percent: 50 } };
  assert.equal(isSessionProgressPulsing(activeFiftyPctSess), true);

  // Idle session at 0%
  const idleZeroPctSess = { conversationId: 'c3', isWorking: false, progress: { percent: 0 } };
  assert.equal(isSessionProgressPulsing(idleZeroPctSess), false);

  // Completed session at 100%
  const completedSess = { conversationId: 'c4', isWorking: false, progress: { percent: 100, status: 'COMPLETED' } };
  assert.equal(isSessionProgressPulsing(completedSess), false);

  // Blocked session
  const blockedSess = { conversationId: 'c5', isWorking: true, progress: { status: 'BLOCKED' } };
  assert.equal(isSessionProgressPulsing(blockedSess), false);

  // Session with git error option
  const gitErrSess = { conversationId: 'c6', isWorking: true, progress: { percent: 10 } };
  assert.equal(isSessionProgressPulsing(gitErrSess, { errorMessage: 'Merge conflict' }), false);
});

test('isSessionProgressPulsing (#26) - Failure Path 1 & 2: throws TypeError when sess or options are invalid', () => {
  assert.throws(() => isSessionProgressPulsing(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => isSessionProgressPulsing('invalid'), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => isSessionProgressPulsing([], {}), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => isSessionProgressPulsing({ conversationId: 'c1' }, null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => isSessionProgressPulsing({ conversationId: 'c1' }, 'bad-opts'), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
});

test('Active 0% worker progress bar, AI sparkle & smooth shimmer (#26, R27 / #57, R54 / #96) - Happy Path: renders animated AI sparkle and smooth shimmer at 0% working state without blinking dot', async () => {
  const fsMod = await import('node:fs');

  // 1. Worker session actively working at 0% progress
  const sess0pctWorking = {
    conversationId: 'worker-0pct-active-1234',
    title: 'Fix issue #26',
    isWorking: true,
    progress: { percent: 0, status: 'IN_PROGRESS', reason: 'Analyzing progress bar styles' },
    git: { branch: 'feat/worker-fix-issue-26', uncommittedFiles: 0, aheadCount: 0, isMerged: false }
  };

  const html = renderSessionCard(sess0pctWorking, false);
  // Must render is-active on inline progress container (and no legacy is-pulsing or card-progress-dot)
  assert.match(html, /class="card-inline-progress tone-healthy is-active"/);
  assert.doesNotMatch(html, /is-pulsing|card-progress-dot/);
  // Must render animated AI sparkle next to 0% percentage text
  assert.match(html, /<span class="card-progress-sparkle" aria-hidden="true">.*<\/span><span class="card-progress-pct">0%<\/span>/);
  // Must render 0% width fill within progress track without blinking dot
  assert.ok(html.includes('<div class="card-progress-track"><div class="card-progress-fill" style="width:0%"></div></div>'));

  // 2. Verify CSS properties in styles.css
  const stylesContent = fsMod.readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');

  // Verify sparkle pulse and smooth shimmer keyframes, and removal of blinking dot/bar animations
  assert.match(stylesContent, /@keyframes solony-sparkle-pulse/);
  assert.match(stylesContent, /@keyframes solony-progress-shimmer/);
  assert.match(stylesContent, /\.card-progress-sparkle\s*\{[^}]*animation:\s*solony-sparkle-pulse\s+1\.8s\s+ease-in-out\s+infinite;/s);
  assert.match(stylesContent, /\.card-inline-progress\.is-active \.card-progress-track::after\s*\{[^}]*animation:\s*solony-progress-shimmer\s+1\.6s\s+ease-in-out\s+infinite;/s);

  // Verify legacy blinking/glowing pulse animations are removed
  assert.doesNotMatch(stylesContent, /@keyframes solony-track-pulse/);
  assert.doesNotMatch(stylesContent, /@keyframes solony-percentage-pulse/);
  assert.doesNotMatch(stylesContent, /@keyframes solony-progress-bar-pulse/);
  assert.doesNotMatch(stylesContent, /@keyframes solony-progress-dot-blink/);
  assert.doesNotMatch(stylesContent, /\.card-progress-dot/);
});

test('resolveInitialWorkersSortMode & persistWorkersSortMode (R6 / #28) - Happy Path: persists and reads workspace-scoped and global sort mode', () => {
  const store = new Map();
  const mockStorage = {
    getItem: (key) => store.get(key) || null,
    setItem: (key, val) => store.set(key, String(val))
  };

  // 1. Initial resolution without stored value returns default 'manual'
  assert.equal(resolveInitialWorkersSortMode(null), 'manual');
  assert.equal(resolveInitialWorkersSortMode(mockStorage), 'manual');
  assert.equal(resolveInitialWorkersSortMode(mockStorage, 'ws-abc'), 'manual');

  // 2. Persist global sort mode
  const saved1 = persistWorkersSortMode(mockStorage, 'recent');
  assert.equal(saved1, 'recent');
  assert.equal(resolveInitialWorkersSortMode(mockStorage), 'recent');
  assert.equal(resolveInitialWorkersSortMode(mockStorage, 'ws-unscoped'), 'recent');

  // 3. Persist workspace-scoped sort mode
  const saved2 = persistWorkersSortMode(mockStorage, 'triage', 'ws-special');
  assert.equal(saved2, 'triage');
  assert.equal(resolveInitialWorkersSortMode(mockStorage, 'ws-special'), 'triage');
  // Global / other workspace still reflects 'triage' as fallback or recent
  assert.equal(resolveInitialWorkersSortMode(mockStorage), 'triage');

  // 4. Progress modes
  persistWorkersSortMode(mockStorage, 'progress-desc', 'ws-prog');
  assert.equal(resolveInitialWorkersSortMode(mockStorage, 'ws-prog'), 'progress-desc');
});

test('resolveInitialWorkersSortMode & persistWorkersSortMode (R6 / #28) - Failure Path 1 & 2: invalid storage, workspaceId, or sortMode throws TypeError', () => {
  // Failure Path 1: invalid storage
  assert.throws(() => resolveInitialWorkersSortMode('invalid_storage'), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object with getItem\(key\)\./
  });
  assert.throws(() => persistWorkersSortMode('invalid_storage', 'recent'), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object with setItem\(key, value\)\./
  });

  // Failure Path 2: invalid sortMode or workspaceId
  assert.throws(() => persistWorkersSortMode(null, 'invalid_mode'), {
    name: 'TypeError',
    message: /CRITICAL: sortMode must be one of: manual, recent, triage, progress-desc, progress-asc\./
  });
  assert.throws(() => persistWorkersSortMode(null, 12345), {
    name: 'TypeError',
    message: /CRITICAL: sortMode must be one of: manual, recent, triage, progress-desc, progress-asc\./
  });
  assert.throws(() => resolveInitialWorkersSortMode(null, 12345), {
    name: 'TypeError',
    message: /CRITICAL: workspaceId must be null, undefined, or a string./
  });
});

test('renderWorkersSortSelect (R6 / #28) - Happy Path: renders select dropdown with all candidate options', () => {
  const htmlManual = renderWorkersSortSelect('manual');
  assert.match(htmlManual, /class="meta-icon sort-icon"/);
  assert.doesNotMatch(htmlManual, /class="sort-label"/);
  assert.match(htmlManual, /<select id="select-workers-sort" class="sort-select"/);
  assert.match(htmlManual, /<option value="manual" selected>/);
  assert.match(htmlManual, /<option value="recent">/);
  assert.match(htmlManual, /<option value="triage">/);
  assert.match(htmlManual, /<option value="progress-desc">/);
  assert.match(htmlManual, /<option value="progress-asc">/);
  assert.doesNotMatch(htmlManual, /<option value="milestone">/);

  const htmlTriage = renderWorkersSortSelect('triage');
  assert.match(htmlTriage, /<option value="triage" selected>/);

  // Invalid value gracefully defaults to manual
  const htmlFallback = renderWorkersSortSelect('unknown_mode');
  assert.match(htmlFallback, /<option value="manual" selected>/);
});

test('renderWorkspaceTabPanel with configurable sorting (R6 / #28) - Happy Path & Failure Paths', () => {
  const mockState = {
    workspace: { name: 'Solony', roadmap: [{ id: 'R1', title: 'Roadmap 1', status: 'SHIPPED' }] },
    atomicProjects: [
      { conversationId: 'a0', title: 'Atomic Beta', roadmapItemId: 'R2', progress: { percent: 20 }, updatedAt: '2026-11-10T08:00:00Z' },
      { conversationId: 'a1', title: 'Atomic Alpha', roadmapItemId: 'R1', progress: { percent: 80 }, updatedAt: '2026-11-10T12:00:00Z', isWorking: true },
      { conversationId: 'a2', title: 'Atomic Gamma', roadmapItemId: 'R3', progress: { percent: 10 }, status: 'BLOCKED' }
    ],
    scratchSessions: [
      { conversationId: 's1', title: 'Scratch 1', progress: { percent: 0 } },
      { conversationId: 's2', title: 'Scratch 2', progress: { percent: 90 } }
    ]
  };

  // 1. Happy Path: renders sort dropdown in section header
  const htmlDefault = renderWorkspaceTabPanel(mockState, {
    activeTab: 'workers',
    scratchExpanded: true,
    sortMode: 'manual'
  });
  assert.match(htmlDefault, /id="select-workers-sort"/);
  assert.match(htmlDefault, /<option value="manual" selected>/);

  // 2. Happy Path: sorting by triage puts BLOCKED (a2) first, then active working (a1), then a0
  const htmlTriage = renderWorkspaceTabPanel(mockState, {
    activeTab: 'workers',
    scratchExpanded: true,
    sortMode: 'triage'
  });
  assert.doesNotMatch(htmlTriage, /Sorted by:/);
  assert.match(htmlTriage, /<option value="triage" selected>/);
  const a2Index = htmlTriage.indexOf('data-session-id="a2"');
  const a1Index = htmlTriage.indexOf('data-session-id="a1"');
  assert.ok(a2Index < a1Index, 'BLOCKED card a2 must appear before IN_PROGRESS card a1 in triage mode');

  // 3. Happy Path: sorting by progress-desc puts highest progress first (a1 at 80% before a0 at 20%)
  const htmlProgress = renderWorkspaceTabPanel(mockState, {
    activeTab: 'workers',
    scratchExpanded: true,
    sortMode: 'progress-desc'
  });
  assert.doesNotMatch(htmlProgress, /Sorted by:/);
  assert.match(htmlProgress, /<option value="progress-desc" selected>/);
  const a1ProgIndex = htmlProgress.indexOf('data-session-id="a1"');
  const a0ProgIndex = htmlProgress.indexOf('data-session-id="a0"');
  assert.ok(a1ProgIndex < a0ProgIndex, '80% atomic project must appear before 20% atomic project in progress-desc mode');

  // 4. Failure Paths: invalid sortMode throws TypeError
  assert.throws(() => renderWorkspaceTabPanel(mockState, {
    activeTab: 'workers',
    scratchExpanded: true,
    sortMode: 'not_a_valid_mode'
  }), {
    name: 'TypeError',
    message: /CRITICAL: viewOpts.sortMode must be one of: manual, recent, triage, progress-desc, progress-asc\./
  });

  assert.throws(() => renderWorkspaceTabPanel(mockState, {
    activeTab: 'workers',
    scratchExpanded: true,
    sortMode: 999
  }), {
    name: 'TypeError',
    message: /CRITICAL: viewOpts.sortMode must be one of: manual, recent, triage, progress-desc, progress-asc\./
  });
});

test('formatCardDisplayTitle (#27 / R5) - Happy Path: strips redundant issue bracket prefixes when pills present, preserves user titles', () => {
  const title1 = '[#27] Explore Workspace & Workers Board UI Ergonomics & Verbosity Reduction';
  const clean1 = formatCardDisplayTitle(title1, {
    stripIssue: true,
    issue: '#27'
  });
  assert.equal(clean1, 'Explore Workspace & Workers Board UI Ergonomics & Verbosity Reduction');

  const title2 = '[#27][#28] Explore Workspace & Workers Board UI Ergonomics & Verbosity Reduction';
  const clean2 = formatCardDisplayTitle(title2, {
    stripIssue: true,
    issues: ['#27', '#28']
  });
  assert.equal(clean2, 'Explore Workspace & Workers Board UI Ergonomics & Verbosity Reduction');

  const title3 = '[#27]: 1959: The Watershed Year of Jazz';
  const clean3 = formatCardDisplayTitle(title3, {
    stripIssue: true,
    issue: 27
  });
  assert.equal(clean3, '1959: The Watershed Year of Jazz');

  const title4 = 'Custom User Title Without Tags';
  assert.equal(formatCardDisplayTitle(title4, { stripIssue: true, issue: '#27' }), 'Custom User Title Without Tags');
  assert.equal(formatCardDisplayTitle(title1, {}), title1);
  assert.equal(formatCardDisplayTitle('   '), '');
});

test('formatCardDisplayTitle (#27 / R5) - Failure Path 1 & 2: invalid rawTitle or options throws TypeError', () => {
  // Failure Path 1: non-string rawTitle
  assert.throws(() => formatCardDisplayTitle(null), {
    name: 'TypeError',
    message: /CRITICAL: rawTitle must be a string\./
  });
  assert.throws(() => formatCardDisplayTitle(12345), {
    name: 'TypeError',
    message: /CRITICAL: rawTitle must be a string\./
  });

  // Failure Path 2: invalid options (non-object or array)
  assert.throws(() => formatCardDisplayTitle('Valid Title', 'invalid'), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => formatCardDisplayTitle('Valid Title', ['invalid']), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
});

test('formatRelativeTime (#27 / R5) - Happy Path: formats standard and compact relative time with thresholds', () => {
  const now = Date.now();
  const tJustNow = new Date(now - 10 * 1000).toISOString();
  const t15m = new Date(now - 15 * 60 * 1000).toISOString();
  const t3h = new Date(now - 3 * 3600 * 1000).toISOString();
  const t2d = new Date(now - 48 * 3600 * 1000).toISOString();

  // Standard output
  assert.equal(formatRelativeTime(tJustNow), 'just now');
  assert.equal(formatRelativeTime(t15m), '15m ago');
  assert.equal(formatRelativeTime(t3h), '3h ago');
  assert.equal(formatRelativeTime(t2d), '2d ago');

  // Compact output
  assert.equal(formatRelativeTime(tJustNow, { compact: true }), 'now');
  assert.equal(formatRelativeTime(t15m, { compact: true }), '15m');
  assert.equal(formatRelativeTime(t3h, { compact: true }), '3h');
  assert.equal(formatRelativeTime(t2d, { compact: true }), '2d');

  // Edge cases
  assert.equal(formatRelativeTime(''), '');
  assert.equal(formatRelativeTime('invalid-date'), '');
  assert.equal(formatRelativeTime(null), '');
});

test('formatRelativeTime (#27 / R5) - Failure Path 1 & 2: invalid options throw TypeError and invalid dates return empty string', () => {
  // Failure Path 1: non-object options
  assert.throws(() => formatRelativeTime(new Date().toISOString(), 'compact'), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });

  // Failure Path 2: array options
  assert.throws(() => formatRelativeTime(new Date().toISOString(), [true]), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
});

test('Streamlined Narrative Prompt & Verbosity Reduction (#27 / R5) - Happy Path: suppresses redundant launcher prompts and worktree boilerplate matching title, extracts custom instructions', () => {
  const sessionWithBoilerplatePrompt = {
    title: '[#27] Explore Workspace & Workers Board UI Ergonomics & Verbosity Reduction',
    lastPrompt: `Start an Atomic Project addressing GitHub Issue [#27] Explore Workspace & Workers Board UI Ergonomics & Verbosity Reduction.
[Execution Model Preference: gemini-3.8-flash-medium]
[Worktree Isolation: C:/Users/dev/Desktop/solony/.solony/worktrees/issue-27-explore-workspace-workers-b on branch feat/issue-27-explore-workspace-workers-b — commit your changes to feat/issue-27-explore-workspace-workers-b; leave merging into main to the user via the Solony UI]`
  };

  // Redundant launcher prompt matching title must be suppressed to empty string
  const narrative1 = resolveSessionNarrative(sessionWithBoilerplatePrompt);
  assert.equal(narrative1, '', 'Redundant launcher prompt duplicating card title must be suppressed');

  // Prompt containing substantive instructions following launcher boilerplate must extract the instruction
  const sessionWithInstructions = {
    title: '[#27] Explore Workspace & Workers Board UI Ergonomics & Verbosity Reduction',
    lastPrompt: `Start an Atomic Project addressing GitHub Issue [#27] Explore Workspace & Workers Board UI Ergonomics & Verbosity Reduction. Focus on removing redundant subheadings and shortening button labels.
[Execution Model Preference: gemini-3.8-flash-medium]`
  };
  const narrative2 = resolveSessionNarrative(sessionWithInstructions);
  assert.equal(narrative2, 'Focus on removing redundant subheadings and shortening button labels.');

  // Explicit progress checkpoint reason always takes priority
  const sessionWithReason = {
    title: '[#27] Explore Workspace & Workers Board UI Ergonomics & Verbosity Reduction',
    lastPrompt: 'Some other text',
    progress: { percent: 50, reason: 'Streamlined headers and verified DOM reconciliation.' }
  };
  const narrative3 = resolveSessionNarrative(sessionWithReason);
  assert.equal(narrative3, 'Streamlined headers and verified DOM reconciliation.');
});

test('Workspace & Workers Board Header Ergonomics & Verbosity Reduction (#27 / R5) - Happy Path: eliminates redundant subheadings, provides compact empty state messages and shortened button labels', () => {
  const mockState = {
    workspace: {
      name: 'Solony',
      issues: [
        { number: 27, title: 'Explore Workspace & Workers Board UI Ergonomics & Verbosity Reduction', state: 'OPEN' }
      ]
    },
    atomicProjects: [
      {
        conversationId: 'abcdef123456',
        title: '[#27] Tab Bar Implementation',
        issue: '#27',
        git: { branch: 'feat/r5-tabs', uncommittedFiles: 0, aheadCount: 1, isMerged: false },
        progress: { percent: 60 }
      }
    ],
    scratchSessions: [
      { conversationId: '999999991111', summary: 'Quick check', git: { branch: 'main', uncommittedFiles: 0 } }
    ]
  };

  const workersPanel = renderWorkspaceTabPanel(mockState, {
    activeTab: 'workers',
    scratchExpanded: true
  });

  // 1. Redundant instructional subtexts must be eliminated
  assert.doesNotMatch(workersPanel, /Drag Scratch cards here to promote/);
  assert.doesNotMatch(workersPanel, /Drag up to promote • Drag Active cards down here to demote/);

  // 2. Active Workers section header must include dynamic count
  assert.match(workersPanel, /<h4 id="active-workers-title" class="section-title">Active Workers \(1\)<\/h4>/);

  // 3. Compact button labels (without unused + Cluster button)
  assert.ok(workersPanel.includes('<button class="btn btn-primary" id="btn-launch-worker">+ Worker</button>'));
  assert.doesNotMatch(workersPanel, /id="btn-new-cluster"/);
  assert.doesNotMatch(workersPanel, /\+ Cluster/);

  // 4. Compact empty states
  assert.match(workersPanel, /data-empty-hint="No active workers"/);
  assert.match(workersPanel, /data-empty-hint="No scratch sessions"/);

  // 5. Worker card title displays cleaned title without redundant [#27] in span
  assert.ok(workersPanel.includes('<span>Tab Bar Implementation</span>'));
  assert.ok(workersPanel.includes('title="[#27] Tab Bar Implementation"'));

  // 6. Issues panel clean header and empty state
  const issuesPanel = renderWorkspaceTabPanel(
    { workspace: { name: 'Solony', issues: [] }, clusters: [], atomicProjects: [], scratchSessions: [] },
    { activeTab: 'issues', scratchExpanded: false }
  );
  assert.doesNotMatch(issuesPanel, /<h4 class="section-title">/);
  assert.match(issuesPanel, /class="section-hint"/);
  assert.match(issuesPanel, /id="issues-list-open" class="roadmap-empty-text issues-empty-text">No open or in-progress issues<\/div>/);
});

test('classifyGitErrorForUi - Happy Path & Failure Paths', () => {
  const dirtyRoot = classifyGitErrorForUi({
    errorCode: 'DIRTY_CANONICAL_ROOT',
    message: 'Uncommitted changes in main overlap incoming files',
    overlappingFiles: ['src/core/a.mjs'],
    baseBranch: 'main'
  });
  assert.equal(dirtyRoot.code, 'DIRTY_CANONICAL_ROOT');
  assert.deepEqual(dirtyRoot.overlappingFiles, ['src/core/a.mjs']);
  assert.equal(dirtyRoot.baseBranch, 'main');

  const conflictStr = classifyGitErrorForUi('Merge of feat/r3 into main failed and was aborted');
  assert.equal(conflictStr.code, 'MERGE_CONFLICT');

  assert.throws(() => classifyGitErrorForUi('   '), {
    name: 'TypeError',
    message: /CRITICAL: errorInput string must be non-empty\./
  });
  assert.throws(() => classifyGitErrorForUi(null), {
    name: 'TypeError',
    message: /CRITICAL: errorInput must be a non-empty string or plain object\./
  });
});

test('renderGitStatusChip & renderSessionCard - R9 context-specific recovery actions and pre-flight conflict warning', () => {
  const baseGit = { branch: 'feat/r9', uncommittedFiles: 0, aheadCount: 1, isMerged: false };

  // 1) MERGE_CONFLICT -> Ask Worker to Resolve & Merge
  const conflictChip = renderGitStatusChip(
    { conversationId: 'conv-c1', git: baseGit },
    {
      isOpen: true,
      errorCode: 'MERGE_CONFLICT',
      errorMessage: 'Merge conflict in src/core/index.mjs: Automatic merge failed'
    }
  );
  assert.match(conflictChip, /tone-error/);
  assert.match(conflictChip, /data-resolve-conflict="conv-c1"/);
  assert.match(conflictChip, /Ask Worker to Resolve &amp; Merge/);

  // 2) DIRTY_CANONICAL_ROOT -> Stash main changes & Merge (NO Ask Worker to Resolve & Merge)
  const dirtyRootChip = renderGitStatusChip(
    { conversationId: 'conv-c2', git: baseGit },
    {
      isOpen: true,
      errorCode: 'DIRTY_CANONICAL_ROOT',
      errorMessage: 'Main checkout has uncommitted changes overlapping incoming files.',
      errorDetails: { overlappingFiles: ['src/app.js'], baseBranch: 'main' }
    }
  );
  assert.match(dirtyRootChip, /data-merge-stash-root="conv-c2"/);
  assert.match(dirtyRootChip, /Stash main changes &amp; Merge/);
  assert.doesNotMatch(dirtyRootChip, /data-resolve-conflict/);

  // 3) DIRTY_WORKER_WORKTREE -> Ask Worker to Commit Changes (mode="commit_dirty")
  const dirtyWorkerChip = renderGitStatusChip(
    { conversationId: 'conv-c3', git: baseGit },
    {
      isOpen: true,
      errorCode: 'DIRTY_WORKER_WORKTREE',
      errorMessage: 'Cannot merge branch feat/r9 because it has 2 uncommitted file(s).'
    }
  );
  assert.match(dirtyWorkerChip, /data-resolve-conflict="conv-c3"/);
  assert.match(dirtyWorkerChip, /data-resolve-mode="commit_dirty"/);
  assert.match(dirtyWorkerChip, /Ask Worker to Commit Changes/);

  // 4) WRONG_BASE_BRANCH -> Switch root to main & Merge
  const wrongBaseChip = renderGitStatusChip(
    { conversationId: 'conv-c4', git: baseGit },
    {
      isOpen: true,
      errorCode: 'WRONG_BASE_BRANCH',
      errorMessage: "Canonical root is currently checked out on 'other'.",
      errorDetails: { baseBranch: 'main', currentBranch: 'other' }
    }
  );
  assert.match(wrongBaseChip, /data-merge-checkout-base="conv-c4"/);
  assert.match(wrongBaseChip, /Switch root to main &amp; Merge/);
  assert.doesNotMatch(wrongBaseChip, /data-resolve-conflict/);

  // 5) NO_AHEAD_COMMITS -> Alert only (no worker dispatch button)
  const noAheadChip = renderGitStatusChip(
    { conversationId: 'conv-c5', git: { branch: 'feat/r9', uncommittedFiles: 0, aheadCount: 0, isMerged: false } },
    {
      isOpen: true,
      errorCode: 'NO_AHEAD_COMMITS',
      errorMessage: "Branch 'feat/r9' has no new commits ahead of 'main'."
    }
  );
  assert.match(noAheadChip, /git-dropdown-error/);
  assert.doesNotMatch(noAheadChip, /data-resolve-conflict/);
  assert.doesNotMatch(noAheadChip, /data-merge-stash-root/);

  // 6) Pre-flight hasMergeConflict surface on card chip & dropdown warning
  const preFlightChip = renderGitStatusChip(
    { conversationId: 'conv-c6', git: { branch: 'feat/r9', uncommittedFiles: 0, aheadCount: 2, isMerged: false, hasMergeConflict: true, conflictFiles: ['src/core/git-resolver.mjs'] } },
    { isOpen: true }
  );
  assert.match(preFlightChip, /tone-conflict/);
  assert.match(preFlightChip, /git-dropdown-warning/);
  assert.match(preFlightChip, /src\/core\/git-resolver\.mjs/);
  assert.match(preFlightChip, /data-resolve-conflict="conv-c6"/);
});

test('R9 sidecar server.mjs & app.js wiring: structured Git errors, recovery params, and shipMilestone metadata commit', () => {
  const serverSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8');
  const pipelineSrc = fs.readFileSync(path.resolve('src/core/archive-pipeline.mjs'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');

  assert.match(serverSrc, /function runGitApiWithStructuredErrors\(/);
  assert.match(serverSrc, /stashDirtyRoot:\s*Boolean\(data\.stashDirtyRoot\)/);
  assert.match(serverSrc, /checkoutBaseBranch:\s*Boolean\(data\.checkoutBaseBranch\)/);
  assert.match(serverSrc, /buildDirtyWorktreeCommitPrompt/);
  assert.match(serverSrc, /executeArchiveWrapUpPipeline/);
  assert.doesNotMatch(pipelineSrc, /chore\(solony\): ship milestone/);

  assert.match(appSrc, /parsed\.errorCode/);
  assert.match(appSrc, /data-merge-stash-root/);
  assert.match(appSrc, /data-merge-checkout-base/);
  assert.match(appSrc, /data-resolve-mode/);
});

test('resolveCardStatusTone (R10 / #36) - Happy Path: resolves working, healthy, completed, waiting, waiting-silenced, stalled, and SCRATCH neutral tones', () => {
  const fixedNow = Date.parse('2026-08-01T12:00:00Z');
  assert.equal(resolveCardStatusTone({ conversationId: 'a1', isWorking: true, progress: { percent: 25 } }, { nowMs: fixedNow }), 'working');
  assert.equal(resolveCardStatusTone({ conversationId: 'a2', isWorking: false, progress: { percent: 40 } }, { nowMs: fixedNow }), 'healthy');
  assert.equal(resolveCardStatusTone({ conversationId: 'a3', isWorking: false, progress: { percent: 100 } }, { nowMs: fixedNow }), 'completed');
  assert.equal(resolveCardStatusTone({ conversationId: 'a4', isWorking: false, isWaitingForUser: true, progress: { percent: 60 } }, { nowMs: fixedNow }), 'waiting');
  assert.equal(resolveCardStatusTone({ conversationId: 'a5', isWorking: false, isWaitingForUser: true, silencedUntil: 'indefinite', progress: { percent: 60 } }, { nowMs: fixedNow }), 'waiting-silenced');
  assert.equal(resolveCardStatusTone({ conversationId: 'a6', isWorking: true, status: 'BLOCKED' }, { nowMs: fixedNow }), 'stalled');

  // SCRATCH cards stay neutral at rest unless working or stalled
  assert.equal(resolveCardStatusTone({ conversationId: 'sc1', tier: 'SCRATCH', isWaitingForUser: true }, { nowMs: fixedNow }), 'neutral');
  assert.equal(resolveCardStatusTone({ conversationId: 'sc2', isWorking: false, progress: { percent: 50 } }, { isScratch: true, nowMs: fixedNow }), 'neutral');
  assert.equal(resolveCardStatusTone({ conversationId: 'sc3', tier: 'SCRATCH', isWorking: true }, { nowMs: fixedNow }), 'working');
  assert.equal(resolveCardStatusTone({ conversationId: 'sc4', tier: 'SCRATCH', status: 'STALLED' }, { nowMs: fixedNow }), 'stalled');
});

test('resolveCardStatusTone (R10 / #36) - Failure Paths: invalid target, options, isScratch, or nowMs throw TypeError', () => {
  assert.throws(() => resolveCardStatusTone(null), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null plain object\./
  });
  assert.throws(() => resolveCardStatusTone({ conversationId: 's1' }, []), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => resolveCardStatusTone({ conversationId: 's1' }, { isScratch: 'yes' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.isScratch must be a boolean when provided\./
  });
  assert.throws(() => resolveCardStatusTone({ conversationId: 's1' }, { nowMs: -1 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.nowMs must be a positive finite number\./
  });
});

test('hasCardOpenPopover (R10 / #33) - Happy Path: detects open git, overflow, silence, and Program HQ workspace popovers', () => {
  assert.equal(hasCardOpenPopover({ conversationId: 's1' }, { openGitDropdownId: 's1' }), true);
  assert.equal(hasCardOpenPopover({ conversationId: 's1' }, { openGitDropdownId: 's1', pendingGitIds: new Set(['s1']) }), false);
  assert.equal(hasCardOpenPopover({ conversationId: 's1' }, { openOverflowMenuId: 'sess:s1' }), true);
  assert.equal(hasCardOpenPopover({ conversationId: 's1', isWaitingForUser: true }, { openOverflowMenuId: 'silence:s1' }), true);
  assert.equal(hasCardOpenPopover({ conversationId: 's1', isWorking: false }, { openOverflowMenuId: 'silence:s1' }), false);

  const wsEntry = {
    workspaceId: 'ws-a',
    reachable: true,
    board: {
      workspace: { workspaceId: 'ws-a' },
      atomicProjects: [{ conversationId: 'a1' }]
    }
  };
  assert.equal(hasCardOpenPopover(wsEntry, { openOverflowMenuId: 'ws:ws-a' }), true);
  assert.equal(hasCardOpenPopover(wsEntry, { openOverflowMenuId: 'sess:a1' }), true);
  assert.equal(hasCardOpenPopover(wsEntry, { openGitDropdownId: 'a1' }), true);
  assert.equal(hasCardOpenPopover(wsEntry, {}), false);
});

test('hasCardOpenPopover (R10 / #33) - Failure Paths: invalid target or cardOpts throw TypeError', () => {
  assert.throws(() => hasCardOpenPopover([]), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null plain object\./
  });
  assert.throws(() => hasCardOpenPopover({ conversationId: 's1' }, null), {
    name: 'TypeError',
    message: /CRITICAL: cardOpts must be a non-null plain object\./
  });
  assert.throws(() => hasCardOpenPopover({ conversationId: 's1' }, { openGitDropdownId: 42 }), {
    name: 'TypeError',
    message: /CRITICAL: cardOpts\.openGitDropdownId must be a string, null, or undefined\./
  });
  assert.throws(() => hasCardOpenPopover({ conversationId: 's1' }, { openOverflowMenuId: 99 }), {
    name: 'TypeError',
    message: /CRITICAL: cardOpts\.openOverflowMenuId must be a string, null, or undefined\./
  });
  assert.throws(() => hasCardOpenPopover({ conversationId: 's1' }, { pendingGitIds: ['s1'] }), {
    name: 'TypeError',
    message: /CRITICAL: cardOpts\.pendingGitIds must be a Set when provided\./
  });
});

test('R10.1 (#33) DOM & CSS Popover Layering: elevates open popover hosts, prevents stale opacity bleed-through, and cleans up on dismiss', () => {
  const staleSess = {
    conversationId: 'stale-1',
    title: 'Stale Worker',
    updatedAt: '2020-01-01T00:00:00Z',
    isWaitingForUser: true,
    git: { branch: 'feat/stale' }
  };

  const closedHtml = renderSessionCard(staleSess, false, {});
  assert.doesNotMatch(closedHtml, /has-open-popover/);
  assert.match(closedHtml, /class="project-card session-card\s+is-stale"/);

  for (const cardOpts of [
    { openGitDropdownId: 'stale-1' },
    { openOverflowMenuId: 'sess:stale-1' },
    { openOverflowMenuId: 'silence:stale-1' }
  ]) {
    const openHtml = renderSessionCard(staleSess, false, cardOpts);
    assert.match(openHtml, /class="project-card session-card\s+is-stale has-open-popover"/);
  }

  const idleWsHtml = renderProgramWorkspaceSection({
    workspaceId: 'ws-idle',
    name: 'Idle WS',
    path: 'C:/repo/idle',
    reachable: true,
    board: { workspace: { workspaceId: 'ws-idle', roadmap: [] }, atomicProjects: [] }
  }, { openOverflowMenuId: 'ws:ws-idle' });
  assert.match(idleWsHtml, /<section class="program-ws-section is-idle is-collapsed has-open-popover"/);

  const unreachWsHtml = renderProgramWorkspaceSection({
    workspaceId: 'ws-down',
    name: 'Down WS',
    path: 'C:/repo/down',
    reachable: false
  }, { openOverflowMenuId: 'ws:ws-down' });
  assert.match(unreachWsHtml, /<section class="program-ws-section is-unreachable has-open-popover"/);

  // dismissOverflowMenus removes .has-open-popover when no .git-chip-wrap.is-open remains
  const makeClassSet = (...initial) => {
    const set = new Set(initial);
    return {
      remove: (cls) => set.delete(cls),
      add: (cls) => set.add(cls),
      contains: (cls) => set.has(cls)
    };
  };
  const hostWithoutGit = { classList: makeClassSet('project-card', 'is-stale', 'has-open-popover'), querySelector: () => null };
  const hostWithGitOpen = { classList: makeClassSet('project-card', 'is-stale', 'has-open-popover'), querySelector: (sel) => (sel === '.git-chip-wrap.is-open' ? {} : null) };
  const dismissed = dismissOverflowMenus({
    querySelectorAll: (sel) => {
      if (sel === '.overflow-menu-wrap.is-open') return [{ classList: makeClassSet('overflow-menu-wrap', 'is-open') }];
      if (sel === '.has-open-popover') return [hostWithoutGit, hostWithGitOpen];
      return [];
    }
  });
  assert.equal(dismissed, 1);
  assert.equal(hostWithoutGit.classList.contains('has-open-popover'), false);
  assert.equal(hostWithGitOpen.classList.contains('has-open-popover'), true);

  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(css, /\.project-card\.is-stale:not\(\.is-working\):not\(\.has-open-popover\):not\(:has\(\.git-chip-wrap\.is-open\)\):not\(:has\(\.overflow-menu-wrap\.is-open\)\):not\(:has\(\.card-menu-wrap\.is-open\)\)\s*\{\s*opacity:\s*0\.74;/);
  assert.match(css, /\.project-card\.has-open-popover,\s*\.project-card:has\(\.git-chip-wrap\.is-open\),\s*\.project-card:has\(\.overflow-menu-wrap\.is-open\),\s*\.project-card:has\(\.card-menu-wrap\.is-open\)\s*\{[^}]*opacity:\s*1;[^}]*position:\s*relative;[^}]*z-index:\s*var\(--sol-z-popover\);/s);
  assert.match(css, /\.program-ws-section\.is-idle:not\(\.has-open-popover\):not\(:has\(\.git-chip-wrap\.is-open\)\):not\(:has\(\.overflow-menu-wrap\.is-open\)\):not\(:has\(\.card-menu-wrap\.is-open\)\)\s*\{\s*opacity:\s*0\.78;/);
  assert.match(css, /\.program-ws-section\.has-open-popover,\s*\.program-ws-section:has\(\.git-chip-wrap\.is-open\),\s*\.program-ws-section:has\(\.overflow-menu-wrap\.is-open\),\s*\.program-ws-section:has\(\.card-menu-wrap\.is-open\)\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*var\(--sol-z-popover\);/s);
  assert.match(css, /\.overflow-menu-dropdown\s*\{[^}]*z-index:\s*var\(--sol-z-popover\);/s);
  assert.match(css, /\.silence-menu-dropdown\s*\{[^}]*z-index:\s*var\(--sol-z-popover\);/s);
  assert.match(css, /\.git-chip-dropdown\s*\{[^}]*z-index:\s*var\(--sol-z-popover\);/s);
});

test('R10.2 (#34) CSS Quiet Card Footer Controls: transparent resting border/background in .card-footer while preserving reveal on hover/focus/open', () => {
  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  // Quiet resting rule scoped strictly to .card-footer (preserving layout box metrics with transparent border)
  assert.match(css, /\.card-footer\s+\.inline-pill,\s*\.card-footer\s+\.git-status-chip[^}]*\{\s*background:\s*transparent;\s*border-color:\s*transparent;\s*\}/s);
  // Subtle resting color hints on quiet Git trigger
  assert.match(css, /\.card-footer\s+\.git-status-chip\.tone-dirty\s+\.git-chip-branch\s*\{/);
  assert.match(css, /\.card-footer\s+\.git-status-chip\.tone-error\s+\.git-chip-branch\s*\{/);
  // Reveal chrome on hover, focus-visible, and open popover
  assert.match(css, /\.card-footer\s+\.inline-pill:hover,\s*\.card-footer\s+\.inline-pill:focus-visible\s*\{[^}]*border-color:/s);
  assert.match(css, /\.card-footer\s+button\.git-status-chip:hover:not\(:disabled\),\s*\.card-footer\s+button\.git-status-chip:focus-visible:not\(:disabled\),\s*\.card-footer\s+\.git-chip-wrap\.is-open\s+\.git-status-chip\s*\{/s);
  // Global .inline-pill outside .card-footer still retains its pill border & background
  assert.match(css, /^\.inline-pill\s*\{[^}]*background:\s*var\(--sol-bg-muted\);[^}]*border:\s*1px solid var\(--sol-border\);/m);
});

test('R10.3 & R10.4 (#35, #36) Status-Matched Card Borders, Green Active Pulse & Live Reconciler Sync', () => {
  const workingHtml = renderSessionCard({ conversationId: 'w1', isWorking: true, progress: { percent: 0 } }, false, {});
  assert.match(workingHtml, /data-status-tone="working"/);
  const waitingHtml = renderSessionCard({ conversationId: 'w2', isWorking: false, isWaitingForUser: true, progress: { percent: 50 } }, false, {});
  assert.match(waitingHtml, /data-status-tone="waiting"/);
  const silencedHtml = renderSessionCard({ conversationId: 'w3', isWorking: false, isWaitingForUser: true, silencedUntil: 'indefinite', progress: { percent: 50 } }, false, {});
  assert.match(silencedHtml, /data-status-tone="waiting-silenced"/);
  const scratchIdleHtml = renderSessionCard({ conversationId: 'w4', isWorking: false }, true, {});
  assert.match(scratchIdleHtml, /data-status-tone="neutral"/);

  // Live reconciler updates data-status-tone in-place on the same DOM node across polls
  const makeNode = (tagName = 'div', attrsObj = {}) => {
    const attrs = new Map(Object.entries(attrsObj));
    const children = [];
    const el = {
      tagName: tagName.toUpperCase(),
      children,
      attributes: Array.from(attrs.entries()).map(([k, v]) => ({ name: k, value: v })),
      className: attrsObj.class || '',
      innerHTML: '',
      getAttribute: (name) => attrs.get(name) || null,
      setAttribute: (name, val) => {
        attrs.set(name, String(val));
        if (name === 'class') el.className = String(val);
        el.attributes = Array.from(attrs.entries()).map(([k, v]) => ({ name: k, value: v }));
      },
      removeAttribute: (name) => {
        attrs.delete(name);
        el.attributes = Array.from(attrs.entries()).map(([k, v]) => ({ name: k, value: v }));
      },
      appendChild: (c) => { children.push(c); return c; },
      removeChild: (c) => { const idx = children.indexOf(c); if (idx !== -1) children.splice(idx, 1); return c; },
      insertBefore: (c, ref) => {
        const i = children.indexOf(c); if (i !== -1) children.splice(i, 1);
        const r = ref ? children.indexOf(ref) : -1;
        if (r === -1) children.push(c); else children.splice(r, 0, c);
        return c;
      }
    };
    el.ownerDocument = {
      createElement: (tag) => {
        const wrapper = makeNode(tag);
        Object.defineProperty(wrapper, 'innerHTML', {
          set: (html) => {
            const trimmed = html.trim();
            const openMatch = trimmed.match(/^<([a-z0-9-]+)([^>]*)>([\s\S]*)<\/\1>$/i);
            if (openMatch) {
              const attrObj = {};
              const attrRe = /([a-z0-9_-]+)="([^"]*)"/gi;
              let m;
              while ((m = attrRe.exec(openMatch[2])) !== null) attrObj[m[1]] = m[2];
              const child = makeNode(openMatch[1], attrObj);
              child.innerHTML = openMatch[3];
              child.ownerDocument = el.ownerDocument;
              wrapper.firstElementChild = child;
            }
          }
        });
        return wrapper;
      }
    };
    return el;
  };
  const activeGrid = makeNode('div', { id: 'active-board-grid' });
  const scratchGrid = makeNode('div', { id: 'scratch-tray-grid' });
  const scratchTitle = { textContent: 'Untracked (0)' };
  const doc = {
    getElementById: (id) => (id === 'active-board-grid' ? activeGrid : (id === 'scratch-tray-grid' ? scratchGrid : (id === 'scratch-tray-title' ? scratchTitle : null)))
  };
  const renderers = { renderSessionCard };

  reconcileWorkersBoard(doc, { atomicProjects: [{ conversationId: 's-live', title: 'Live', isWorking: true, progress: { percent: 0 } }], scratchSessions: [] }, renderers);
  const liveNode = activeGrid.children[0];
  assert.equal(liveNode.getAttribute('data-status-tone'), 'working');

  reconcileWorkersBoard(doc, { atomicProjects: [{ conversationId: 's-live', title: 'Live', isWorking: false, isWaitingForUser: true, progress: { percent: 45 } }], scratchSessions: [] }, renderers);
  assert.equal(activeGrid.children[0], liveNode);
  assert.equal(liveNode.getAttribute('data-status-tone'), 'waiting');

  reconcileWorkersBoard(doc, { atomicProjects: [{ conversationId: 's-live', title: 'Live', isWorking: false, status: 'BLOCKED', progress: { percent: 45 } }], scratchSessions: [] }, renderers);
  assert.equal(activeGrid.children[0], liveNode);
  assert.equal(liveNode.getAttribute('data-status-tone'), 'stalled');

  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.doesNotMatch(css, /@keyframes solony-working-border-pulse/);
  assert.match(css, /\.project-card\[data-status-tone="working"\][^}]*border-left-color:\s*var\(--sol-status-success\)/s);
  assert.match(css, /@keyframes solony-sparkle-pulse/);
  assert.match(css, /@keyframes solony-progress-shimmer/);
  assert.doesNotMatch(css, /@keyframes solony-progress-dot-blink|\.card-progress-dot/);
  assert.match(css, /\.project-card\[data-status-tone="waiting"\][^}]*border-left-color:\s*var\(--sol-status-warning\)/s);
  assert.match(css, /\.project-card\[data-status-tone="waiting-silenced"\][^}]*border-left-color:\s*var\(--sol-border-strong\)/s);
  assert.match(css, /\.project-card\[data-status-tone="healthy"\][^}]*border-left-color:\s*var\(--sol-status-success\)/s);
  assert.match(css, /\.project-card\[data-status-tone="completed"\][^}]*border-left-color:\s*var\(--sol-status-completed\)/s);

  const indexHtml = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/index.html'), 'utf8');
  assert.match(indexHtml, /styles\.css\?v=0\.2\.2/);
  assert.match(indexHtml, /cards\.js\?v=0\.2\.2/);
  assert.match(indexHtml, /reconciler\.js\?v=0\.2\.2/);
});

test('R12.2 (#41) Untruncated Card Narrative & Hover Tooltips - Happy Path & Failure Paths: full message preserved in tooltip even above 250 chars and prefers fullReason/fullLastPrompt/fullSummary', () => {
  const longReason = 'Refactored archive wrap-up orchestration into src/core/archive-pipeline.mjs so every background step persists progress atomically while card tooltips retain every single character without ellipsis cutoff across long engineering summaries exceeding two hundred sixty characters.';
  assert.ok(longReason.length > 250);

  const sessWithLongReason = {
    conversationId: 'conv-r12-tooltip-1',
    title: '[R12] Narrative Improvements',
    progress: {
      percent: 80,
      reason: 'Refactored archive…',
      fullReason: longReason
    }
  };
  assert.equal(resolveSessionNarrative(sessWithLongReason), longReason);
  assert.equal(resolveSessionNarrativeTooltip(sessWithLongReason), longReason);

  const sessWithLongPrompt = {
    conversationId: 'conv-r12-tooltip-2',
    title: '[R12] Narrative Improvements',
    lastPrompt: 'Shortened…',
    fullLastPrompt: longReason
  };
  assert.equal(resolveSessionNarrativeTooltip(sessWithLongPrompt), longReason);

  const cardHtml = renderSessionCard(sessWithLongReason, false, {});
  const narrativeTitleMatch = cardHtml.match(/<div class="card-narrative" title="([^"]+)">/);
  assert.ok(narrativeTitleMatch, '.card-narrative must include a title attribute');
  assert.equal(narrativeTitleMatch[1], longReason);
  assert.match(cardHtml, /<div class="card-inline-progress[^"]*"[^>]*title="80% complete"/);

  // Failure paths
  assert.throws(() => resolveSessionNarrativeTooltip(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveSessionNarrativeTooltip(sessWithLongReason, { isScratch: 'yes' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.isScratch must be a boolean when provided\./
  });
});

test('R12.1 (#40) Live Background Wrap-Up Progress & Error Feedback in .card-narrative - Happy Path & Failure Paths', async () => {
  const progressMap = new Map([
    [
      'conv-arch-live',
      {
        active: true,
        currentStepId: 'merge',
        currentStepIndex: 2,
        totalSteps: 5,
        completedSteps: ['Committed changes'],
        currentLabel: 'Merging branch into main…',
        message: '2/5 - Merging branch into main…'
      }
    ]
  ]);

  const activeProgressHtml = renderSessionCard(
    {
      conversationId: 'conv-arch-live',
      title: '[R12] Live Progress Card',
      progress: { percent: 100, reason: 'Completed implementation.' },
      git: { branch: 'feat/r12', uncommittedFiles: 0 }
    },
    false,
    {
      pendingArchiveIds: new Set(['conv-arch-live']),
      archiveProgressMap: progressMap
    }
  );
  assert.match(activeProgressHtml, /class="project-card session-card[^"]*is-archiving/);
  assert.match(activeProgressHtml, /class="card-narrative is-archiving-progress" data-progress-tone="completed" title="2\/5 - Merging branch into main…"><span class="archive-progress-spinner" aria-hidden="true">[\s\S]*?<\/span><span class="archive-progress-text">2\/5 - Merging branch into main…<\/span><\/div>/);

  // Even SCRATCH cards show live wrap-up progress while archiving
  const scratchArchivingHtml = renderSessionCard(
    {
      conversationId: 'conv-scratch-arch',
      title: 'Quick Scratch',
      archiveWrapUp: {
        active: true,
        currentStepIndex: 1,
        totalSteps: 1,
        currentLabel: 'Archiving worker session…',
        message: '1/1 - Archiving worker session…'
      }
    },
    true,
    {}
  );
  assert.match(scratchArchivingHtml, /class="project-card session-card[^"]*is-archiving/);
  assert.match(scratchArchivingHtml, /class="card-narrative is-archiving-progress"[^>]*><span class="archive-progress-spinner"[^>]*>[\s\S]*?<\/span><span class="archive-progress-text">1\/1 - Archiving worker session…<\/span><\/div>/);

  // Archive error state renders clearly in .card-narrative.is-stalled.is-archive-error
  const errMsg = '⚠️ Wrap-up failed (2/5 — Merging branch into main): Merge conflict on cards.js • Completed: Committed changes';
  const failedCardHtml = renderSessionCard(
    {
      conversationId: 'conv-arch-err',
      title: '[R12] Failed Card',
      progress: { percent: 100, reason: 'Completed implementation.' },
      git: { branch: 'feat/r12', uncommittedFiles: 0 }
    },
    false,
    {
      archiveActionErrors: new Map([['conv-arch-err', errMsg]])
    }
  );
  assert.match(failedCardHtml, /data-status-tone="stalled"/);
  assert.match(failedCardHtml, /class="card-narrative is-stalled is-archive-error"/);
  assert.ok(failedCardHtml.includes(errMsg));

  // Verify buildClientArchiveWrapUpPlan & extractArchiveErrorMessage & promptArchiveSession single-POST dispatch (no client step loop)
  const clientPlan = buildClientArchiveWrapUpPlan({
    conversationId: 'conv-step-ui',
    commitChanges: true,
    mergeWorktree: true,
    pushRemote: true,
    closeIssue: true,
    issueNumbers: [40]
  });
  assert.deepEqual(clientPlan.map((s) => s.id), ['commit', 'merge', 'push', 'close_issue', 'archive']);

  const parsedJsonErr = extractArchiveErrorMessage(
    new Error(JSON.stringify({ error: 'CRITICAL: Push rejected', errorCode: 'GIT_ERROR' })),
    { index: 3, total: 5, activeLabel: 'Pushing main to origin…' },
    ['Committed changes', 'Merged into main']
  );
  assert.equal(
    parsedJsonErr.message,
    '⚠️ Wrap-up failed (3/5 — Pushing main to origin): Push rejected • Completed: Committed changes, Merged into main'
  );

  // Test promptArchiveSession single-POST dispatch & failure callback
  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-confirm': { textContent: '' },
    'modal-overlay': { classList: { add: () => {}, remove: () => {} } },
    'inp-arch-commit': { checked: false },
    'inp-arch-commit-msg': { value: 'feat: wrap' },
    'inp-arch-merge': { checked: true, disabled: false },
    'inp-arch-prune': { checked: false, disabled: false },
    'inp-arch-push': { checked: false },
    'inp-arch-close-issue': { checked: false },
    'inp-arch-issue-comment': { value: 'Done' }
  };
  const mockDoc = {
    getElementById: (id) => elements[id] || null,
    querySelector: () => null
  };

  const progressUpdates = [];
  const dispatchedPayloads = [];
  let capturedErr = null;
  let capturedErrInfo = null;

  const confirmSinglePost = promptArchiveSession({
    doc: mockDoc,
    sess: {
      conversationId: 'conv-step-ui',
      title: '[#40] Step UI',
      isLinkedWorktree: true,
      git: { branch: 'feat/r12', isMerged: false, uncommittedFiles: 0 }
    },
    apiCall: async (url, method, body) => {
      assert.equal(url, '/api/archive-session');
      assert.equal(method, 'POST');
      assert.equal(body.onlyStep, undefined);
      dispatchedPayloads.push(body);
      throw new Error(JSON.stringify({ error: 'CRITICAL: Merge locked' }));
    },
    onArchiveStart: (_id, initProg) => progressUpdates.push(initProg.message),
    onArchiveError: (err, _id, errInfo) => {
      capturedErr = err;
      capturedErrInfo = errInfo;
    },
    onCompleted: () => {
      throw new Error('onCompleted must not fire after API failure');
    }
  });

  await confirmSinglePost();
  assert.equal(dispatchedPayloads.length, 1);
  assert.equal(dispatchedPayloads[0].mergeWorktree, true);
  assert.ok(progressUpdates.some((m) => m.includes('1/2 - Merging branch into main…')));
  assert.ok(capturedErr);
  assert.equal(
    capturedErrInfo.message,
    '⚠️ Wrap-up failed (1/2 — Merging branch into main): Merge locked'
  );

  // Failure paths for new helpers
  assert.throws(() => resolveArchiveProgressNarrative(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveArchiveProgressNarrative({ conversationId: 'x' }, { archiveProgressMap: {} }), {
    name: 'TypeError',
    message: /CRITICAL: options\.archiveProgressMap must be a Map when provided\./
  });
  assert.throws(() => buildClientArchiveWrapUpPlan({ conversationId: '' }), {
    name: 'TypeError',
    message: /CRITICAL: payload\.conversationId must be a non-empty string\./
  });
  assert.throws(() => extractArchiveErrorMessage(null), {
    name: 'TypeError',
    message: /CRITICAL: err must not be null or undefined\./
  });

  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(css, /\.card-narrative\.is-archiving-progress\s*\{/);
  assert.match(css, /\.card-narrative\.is-archive-error\s*\{/);
});

test('R11.2 (#37) Launch Worker Form Strategy Labels: removes internal .solony/worktrees/ path and renders clean labels', () => {
  const html = buildLaunchWorkerForm({
    title: 'Worker Title',
    roadmapOptionsHtml: '<option value="R11">R11</option>'
  });
  assert.match(html, /<option id="opt-lw-isolated-worktree" value="isolated_worktree" selected>Dedicated Worktree \(Isolated Branch\)<\/option>/);
  assert.match(html, /<option id="opt-lw-current-branch" value="current_branch">Current Branch \(In-place\)<\/option>/);
  assert.match(html, /<option id="opt-lw-custom-branch" value="custom_branch">Custom Feature Branch<\/option>/);
  const selectMatch = html.match(/<select id="inp-lw-branch-strategy">[\s\S]*?<\/select>/);
  assert.ok(selectMatch);
  assert.doesNotMatch(selectMatch[0], /\.solony\/worktrees\//);
  assert.match(html, /id="lw-branch-preview"[^>]*>[\s\S]*?<code title="\.solony\/worktrees\/worker-title">feat\/worker-title<\/code>/);
  assert.doesNotMatch(html, /id="lw-branch-preview"[^>]*>[\s\S]*?<code>\.solony\/worktrees\/worker-title<\/code>/);
  assert.match(html, /id="launch-worker-error"/);
  assert.match(html, /data-model-id="gemini-pro-orchestrator-neon"[^>]*data-model-label="Orchestrator \(Neon\)"/);

  const withErrHtml = buildLaunchWorkerForm({
    title: 'Worker Title',
    roadmapOptionsHtml: '<option value="R11">R11</option>',
    errorMessage: 'Failed <launch>'
  });
  assert.match(withErrHtml, /class="git-dropdown-error" id="launch-worker-error"[^>]*>Failed &lt;launch&gt;<\/div>/);

  assert.throws(() => buildLaunchWorkerForm({
    title: 'Worker Title',
    roadmapOptionsHtml: '<option value="R11">R11</option>',
    errorMessage: 123
  }), {
    name: 'TypeError',
    message: /CRITICAL: params\.errorMessage must be a string when provided\./
  });
});

test('formatLaunchErrorMessage (R11.1 / #18) - Happy Path & Failure Paths', () => {
  assert.equal(
    formatLaunchErrorMessage(new Error('{"error":"Model gemini-4-argon-medium quota exhausted"}')),
    'Model gemini-4-argon-medium quota exhausted'
  );
  assert.equal(
    formatLaunchErrorMessage('CRITICAL: customBranch is required when branchStrategy is "custom_branch".'),
    'customBranch is required when branchStrategy is "custom_branch".'
  );
  assert.equal(
    formatLaunchErrorMessage({ error: 'CRITICAL: Language server unreachable' }),
    'Language server unreachable'
  );

  assert.throws(() => formatLaunchErrorMessage(null), {
    name: 'TypeError',
    message: /CRITICAL: err must be a non-empty string or Error\/object\./
  });
  assert.throws(() => formatLaunchErrorMessage(42), {
    name: 'TypeError',
    message: /CRITICAL: err must be a non-empty string or Error\/object\./
  });
  assert.throws(() => formatLaunchErrorMessage({ message: '   ' }), {
    name: 'TypeError',
    message: /CRITICAL: err must contain a non-empty error message\./
  });
});

test('R11.1 (#18) promptLaunchWorkerSession: keeps modal open while launching, surfaces JSON errors with Retry recovery, and preserves Argon/instructions inputs', async () => {
  const overlayClasses = new Set(['hidden']);
  const errClasses = new Set(['git-dropdown-error', 'hidden']);
  const cardClasses = new Set(['modal-card']);
  const makeClassList = (set) => ({
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    contains: (c) => set.has(c)
  });

  const confirmBtn = { disabled: false, textContent: 'Confirm' };
  const cancelBtn = { disabled: false };
  const errEl = { textContent: '', classList: makeClassList(errClasses) };
  const cardEl = { classList: makeClassList(cardClasses) };
  const multiLineInstructions = '1. Focus on modal UX\n- Check "--model gemini-4-argon-medium"\n- Add tests for `Retry`';

  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: makeClassList(overlayClasses) },
    'modal-confirm': confirmBtn,
    'modal-cancel': cancelBtn,
    'launch-worker-error': errEl,
    'inp-lw-rm': { value: 'R11.1' },
    'inp-lw-title': { value: 'Fix launch worker modal' },
    'inp-lw-mode': { value: 'plan' },
    'inp-lw-model': { value: 'gemini-4-argon-medium' },
    'inp-lw-branch-strategy': { value: 'isolated_worktree' },
    'inp-lw-custom-branch': { value: '' },
    'inp-lw-instructions': { value: multiLineInstructions }
  };
  const fakeDoc = {
    getElementById: (id) => elements[id] || null,
    querySelector: (sel) => (sel === '.modal-card' ? cardEl : { focus: () => {} })
  };

  let resolveFirstStart;
  let rejectFirstStart;
  const firstStartPromise = new Promise((resolve, reject) => {
    resolveFirstStart = resolve;
    rejectFirstStart = reject;
  });
  let attemptCount = 0;
  let completedPayload = null;
  let capturedErr = null;
  const startCalls = [];

  const confirmAction = promptLaunchWorkerSession({
    doc: fakeDoc,
    roadmap: [{ id: 'R11.1', title: 'Fix launch worker modal' }],
    availableModels: [{ id: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' }],
    activeModelId: 'gemini-4-argon-medium',
    preselectedMilestoneId: 'R11.1',
    preselectedTitle: 'Fix launch worker modal',
    escapeHtml: (s) => s,
    buildRoadmapOptions: () => '<option value="R11.1">R11.1</option>',
    apiCall: async (_path, _method, body) => ({
      formattedTitle: '[R11.1][#18] Fix launch worker modal',
      prompt: `/plan Start\n[Execution Model Preference: ${body.model}]\nAdditional Instructions:\n${body.customInstructions}`,
      launchConfig: body
    }),
    startConversation: async (prompt, title) => {
      attemptCount += 1;
      startCalls.push({ prompt, title });
      if (attemptCount === 1) {
        return firstStartPromise;
      }
      return { conversationId: 'conv-r11-retry' };
    },
    onError: (err) => { capturedErr = err; },
    onCompleted: (prep) => { completedPayload = prep; }
  });

  // Start attempt #1 without awaiting yet: modal stays open and locked in Launching... state
  const pendingAttempt = confirmAction();
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(overlayClasses.has('hidden'), false, 'modal must remain open while launch is in-flight');
  assert.equal(confirmBtn.disabled, true);
  assert.equal(confirmBtn.textContent, 'Launching…');
  assert.equal(cancelBtn.disabled, true);
  assert.equal(cardClasses.has('is-launching'), true);

  // Concurrent click while in-flight must be ignored
  await confirmAction();
  assert.equal(attemptCount, 1);

  // Reject startConversation with JSON error payload from sidecar_sdk
  rejectFirstStart(new Error(JSON.stringify({ error: 'failed to fetch available models: deadline exceeded' })));
  await pendingAttempt;

  assert.ok(capturedErr);
  assert.equal(overlayClasses.has('hidden'), false, 'modal must remain open after failure');
  assert.equal(errClasses.has('hidden'), false, 'in-modal error banner must be visible');
  assert.equal(errEl.textContent, 'failed to fetch available models: deadline exceeded');
  assert.equal(confirmBtn.disabled, false);
  assert.equal(confirmBtn.textContent, 'Retry');
  assert.equal(cancelBtn.disabled, false);
  assert.equal(cardClasses.has('is-launching'), false);
  assert.equal(elements['inp-lw-instructions'].value, multiLineInstructions);
  assert.equal(elements['inp-lw-model'].value, 'gemini-4-argon-medium');

  // Retry succeeds cleanly, closes modal, resets button label, and invokes onCompleted
  await confirmAction();
  assert.equal(attemptCount, 2);
  assert.equal(startCalls[1].title, '[R11.1][#18] Fix launch worker modal');
  assert.match(startCalls[1].prompt, /gemini-4-argon-medium/);
  assert.match(startCalls[1].prompt, /Add tests for `Retry`/);
  assert.equal(errClasses.has('hidden'), true);
  assert.equal(errEl.textContent, '');
  assert.equal(overlayClasses.has('hidden'), true);
  assert.equal(confirmBtn.disabled, false);
  assert.equal(confirmBtn.textContent, 'Confirm');
  assert.equal(completedPayload.launchConfig.model, 'gemini-4-argon-medium');

  // Failure paths: invalid ctx or non-function startConversation
  assert.throws(() => promptLaunchWorkerSession(null), {
    name: 'TypeError',
    message: /CRITICAL: ctx must be a non-null plain object\./
  });
  assert.throws(() => promptLaunchWorkerSession({
    doc: fakeDoc,
    roadmap: [],
    escapeHtml: (s) => s,
    buildRoadmapOptions: () => '',
    apiCall: async () => ({}),
    startConversation: 'not-a-function'
  }), {
    name: 'TypeError',
    message: /CRITICAL: ctx\.startConversation must be a function when provided\./
  });
  void resolveFirstStart;
});

test('R11 (#18) Sidecar app.js, server.mjs & styles.css wiring keeps Retry bound and exposes Program models', () => {
  const appJs = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
  const serverMjs = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8').replace(/\r\n/g, '\n');
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8').replace(/\r\n/g, '\n');

  const btnLaunchSection = appJs.match(/launchWorkerBtn\.onclick = \(\) => \{[\s\S]*?\n\s{6}\};/);
  assert.ok(btnLaunchSection);
  const onLaunchStartMatch = btnLaunchSection[0].match(/onLaunchStart:\s*\([^)]*\)\s*=>\s*\{[\s\S]*?\n\s{10}\},/);
  assert.ok(onLaunchStartMatch);
  assert.doesNotMatch(onLaunchStartMatch[0], /activeModalAction\s*=\s*null/);

  const onErrorMatch = btnLaunchSection[0].match(/onError:\s*\([^)]*\)\s*=>\s*\{[\s\S]*?\n\s{10}\}/);
  assert.ok(onErrorMatch);
  assert.doesNotMatch(onErrorMatch[0], /activeModalAction\s*=\s*null/);

  const issueLaunchSection = appJs.match(/querySelectorAll\('\[data-new-sess-issue\]'\)[\s\S]*?^\s{4}\}\);/m);
  assert.ok(issueLaunchSection);
  const issStartMatch = issueLaunchSection[0].match(/onLaunchStart:\s*\([^)]*\)\s*=>\s*\{[\s\S]*?\n\s{10}\},/);
  assert.ok(issStartMatch);
  assert.doesNotMatch(issStartMatch[0], /activeModalAction\s*=\s*null/);
  const issErrMatch = issueLaunchSection[0].match(/onError:\s*\([^)]*\)\s*=>\s*\{[\s\S]*?\n\s{10}\}/);
  assert.ok(issErrMatch);
  assert.doesNotMatch(issErrMatch[0], /activeModalAction\s*=\s*null/);

  assert.match(appJs, /function isModalSubmittingLocked\(\)/);
  assert.match(serverMjs, /modeInfo\.mode === 'PROGRAM'[\s\S]*?availableModels: modelCatalog\.models/);
  assert.match(serverMjs, /if \(lastPreparedLaunch === null && prep\)\s*\{\s*lastPreparedLaunch = prep;/);
  assert.match(stylesCss, /\.btn:disabled\s*\{/);
  assert.match(stylesCss, /\.modal-card\.is-launching\s+\.form-group/);
});

test('resolveSessionIssues & renderSessionIssueLinks (R13) - Happy Path & Failure Paths: deduplicates, sorts, renders all pills, and validates inputs', () => {
  assert.deepEqual(resolveSessionIssues({}), []);
  assert.deepEqual(resolveSessionIssues({ issue: '#35, #33', issues: ['#34', '#33'] }), ['#33', '#34', '#35']);
  assert.deepEqual(
    resolveSessionIssues({ issue: 'https://github.com/org/repo/issues/39', issues: ['#40', '#39'] }),
    ['https://github.com/org/repo/issues/39', '#40']
  );

  const pillsHtml = renderSessionIssueLinks(
    { issues: ['#33', '#34'], issue: '#33' },
    {
      repoWebUrl: 'https://github.com/org/repo',
      issues: [
        { number: 33, title: 'Fix A', state: 'OPEN', url: 'https://github.com/org/repo/issues/33' },
        { number: 34, title: 'Fix B', state: 'CLOSED', url: 'https://github.com/org/repo/issues/34' }
      ]
    }
  );
  assert.match(pillsHtml, /#33/);
  assert.match(pillsHtml, /#34/);
  assert.match(pillsHtml, /is-closed/);
  assert.equal(renderSessionIssueLinks({ issues: [] }), '');

  assert.throws(() => resolveSessionIssues(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveSessionIssues({ issues: 'not-an-array' }), {
    name: 'TypeError',
    message: /CRITICAL: sess\.issues must be an Array when provided\./
  });
  assert.throws(() => renderSessionIssueLinks({ issue: '#33' }, null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
});

test('renderSessionCard & resolveSessionNarrative (R13) - Happy Path: renders all issue pills in footer order and strips multi-bracket prefixes', () => {
  const html = renderSessionCard(
    {
      conversationId: 'conv-r13-card',
      tier: 'ATOMIC',
      title: '[#33][#34][#35][webgpu] Polish Card Footer',
      issue: '#33',
      issues: ['#33', '#34', '#35'],
      artifactCount: 2,
      git: { branch: 'feat/r10-multi', uncommittedFiles: 1 },
      progress: { percent: 50, reason: 'Rendered footer badges', status: 'IN_PROGRESS' }
    },
    false,
    {
      repoWebUrl: 'https://github.com/org/repo',
      issues: [
        { number: 33, title: 'Fix 33', state: 'OPEN' },
        { number: 34, title: 'Fix 34', state: 'CLOSED' },
        { number: 35, title: 'Fix 35', state: 'OPEN' }
      ]
    }
  );

  // Strips [#33][#34][#35] cleanly while keeping [webgpu]
  assert.match(html, /class="card-title-text"[^>]*>[\s\S]*?<span>\[webgpu\] Polish Card Footer<\/span>/);
  const footerMatch = html.match(/class="card-meta-right inline-controls-row">([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>\s*$/);
  assert.ok(footerMatch);
  const footer = footerMatch[1];
  const gitIdx = footer.indexOf('feat/r10-multi');
  const artIdx = footer.indexOf('Artifacts (2)');
  const issIdx = footer.indexOf('issues:conv-r13-card');
  assert.ok(gitIdx >= 0 && artIdx > gitIdx && issIdx > artIdx);

  // Multi-bracket title echo in launcher prompt is stripped cleanly by resolveSessionNarrative
  const narrative = resolveSessionNarrative({
    title: '[#33][#34][#35][#36] Card & Footer Polish',
    lastPrompt: 'Start an Atomic Project addressing GitHub Issues [#33] [#34] Card & Footer Polish [Worktree Isolation: feat/r10]'
  });
  assert.equal(narrative, '');
});

test('promptEditSession (R13) - Happy Path & Failure Paths: prefills and parses multi-issue values, supports clearing, and rejects invalid refs', async () => {
  const overlayClasses = new Set(['hidden']);
  const makeClassList = (set) => ({
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    contains: (c) => set.has(c)
  });

  const issueInput = { value: '' };
  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: makeClassList(overlayClasses) },
    'modal-confirm': { disabled: false, textContent: 'Save', onclick: null },
    'modal-cancel': { disabled: false },
    'inp-ed-title': { value: 'Multi Issue Task' },
    'inp-ed-rm': { value: 'R13' },
    'inp-ed-issue': issueInput
  };

  const fakeDoc = {
    getElementById: (id) => elements[id] || null,
    querySelector: () => ({ focus: () => {} })
  };

  let lastPayload = null;
  let completed = false;
  const escapeHtml = (s) => String(s || '');

  const confirmEdit = promptEditSession({
    doc: fakeDoc,
    sess: {
      conversationId: 'conv-edit-multi',
      title: 'Multi Issue Task',
      roadmapItemId: 'R13',
      issue: '#33',
      issues: ['#33', '#34'],
      progress: { percent: 60 }
    },
    roadmap: [{ id: 'R13', title: 'Multi Issue' }],
    escapeHtml,
    buildRoadmapOptions: () => '<option value="R13" selected>R13</option>',
    apiCall: async (_url, _method, body) => {
      lastPayload = body;
      return { ok: true };
    },
    onCompleted: () => { completed = true; }
  });

  // Prefill rendered inside modal body contains '#33, #34'
  assert.match(elements['modal-body'].innerHTML, /value="#33, #34"/);

  issueInput.value = '#13, 12, GH-14';
  await confirmEdit();
  assert.equal(completed, true);
  assert.equal(lastPayload.issue, '#12');
  assert.deepEqual(lastPayload.issues, ['#12', '#13', '#14']);

  // Clear issues
  issueInput.value = '   ';
  await confirmEdit();
  assert.equal(lastPayload.issue, null);
  assert.deepEqual(lastPayload.issues, []);

  // Failure paths on invalid issue tokens
  issueInput.value = '#0';
  await assert.rejects(() => confirmEdit(), /CRITICAL: Invalid GitHub issue reference/);

  issueInput.value = 'bad-token';
  await assert.rejects(() => confirmEdit(), /CRITICAL: Invalid GitHub issue reference 'bad-token'/);
});

test('resolveArchiveWrapUpDefaults & buildClientArchiveWrapUpPlan (R13) - Happy Path & Failure Paths: collects multi-issue sources and pluralizes step labels', () => {
  const defaults = resolveArchiveWrapUpDefaults({
    conversationId: 'conv-wrap-multi',
    tier: 'ATOMIC',
    issue: 'https://github.com/org/repo/issues/39',
    issues: ['#33', '35'],
    annotationTitle: '[#36] Card Polish',
    progress: { percent: 100 },
    git: { branch: 'feat/r10', uncommittedFiles: 0 }
  });
  assert.deepEqual(defaults.issueNumbers, [33, 35, 36, 39]);

  const planSingle = buildClientArchiveWrapUpPlan({ conversationId: 'c1', closeIssue: true, issueNumbers: [33] });
  assert.equal(planSingle[0].activeLabel, 'Closing GitHub issue #33…');

  const planMulti = buildClientArchiveWrapUpPlan({ conversationId: 'c1', closeIssue: true, issueNumbers: [33, 34] });
  assert.equal(planMulti[0].activeLabel, 'Closing GitHub issues #33, #34…');
  assert.equal(planMulti[0].doneLabel, 'Closed #33, #34');

  assert.throws(() => resolveArchiveWrapUpDefaults(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveArchiveWrapUpDefaults('bad'), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => buildClientArchiveWrapUpPlan(null), {
    name: 'TypeError',
    message: /CRITICAL: payload must be a non-null plain object\./
  });
});

test('R15.1 (#43) renderSessionIssueLink omits redundant info-circle SVG icon across all pill variants', () => {
  const knownIssues = [
    { number: 38, title: 'Declutter headers', url: 'https://github.com/axiomfab/solony/issues/38', state: 'CLOSED', type: 'feature' },
    { number: 43, title: 'Remove info icon', url: 'https://github.com/axiomfab/solony/issues/43', state: 'OPEN', type: 'bug' }
  ];

  const hashPill = renderSessionIssueLink('#43', { repoWebUrl: 'https://github.com/axiomfab/solony', issues: knownIssues });
  assert.match(hashPill, />#43<\/a>/);
  assert.doesNotMatch(hashPill, /<svg|circle cx="12"/);

  const numericPill = renderSessionIssueLink(38, { repoWebUrl: 'https://github.com/axiomfab/solony', issues: knownIssues });
  assert.match(numericPill, /class="inline-pill inline-pill-link is-closed"/);
  assert.match(numericPill, />#38<\/a>/);
  assert.doesNotMatch(numericPill, /<svg|circle cx="12"/);

  const numericStrPill = renderSessionIssueLink('38', { repoWebUrl: 'https://github.com/axiomfab/solony', issues: knownIssues });
  assert.match(numericStrPill, />#38<\/a>/);
  assert.doesNotMatch(numericStrPill, /<svg/);

  const ghPrefixPill = renderSessionIssueLink('GH-42', { repoWebUrl: 'https://github.com/axiomfab/solony' });
  assert.match(ghPrefixPill, />GH-42<\/a>/);
  assert.doesNotMatch(ghPrefixPill, /<svg/);

  const githubUrlPill = renderSessionIssueLink('https://github.com/axiomfab/solony/issues/43');
  assert.match(githubUrlPill, />#43<\/a>/);
  assert.doesNotMatch(githubUrlPill, /<svg/);

  const genericUrlPill = renderSessionIssueLink('https://linear.app/issue/abc');
  assert.match(genericUrlPill, /href="https:\/\/linear\.app\/issue\/abc"[^>]*>https:\/\/linear\.app\/issue\/abc<\/a>/);
  assert.doesNotMatch(genericUrlPill, /<svg/);

  const plainPill = renderSessionIssueLink('JIRA-9');
  assert.match(plainPill, /^<span class="inline-pill">JIRA-9<\/span>$/);
  assert.doesNotMatch(plainPill, /<svg/);

  const cardHtml = renderSessionCard(
    { conversationId: 'sess-r15-43', title: '[R15][#43] Polish footer pills', roadmapItemId: 'R15', issue: '#43', git: { branch: 'feat/r15', uncommittedFiles: 0 } },
    false,
    { repoWebUrl: 'https://github.com/axiomfab/solony', issues: knownIssues }
  );
  // R23 (#53): footer issues render inside the consolidated issue chip popover
  assert.match(cardHtml, /<a class="chip-issue-link" href="https:\/\/github\.com\/axiomfab\/solony\/issues\/43"[^>]*>#43<\/a>/);
  assert.doesNotMatch(cardHtml, /circle cx="12"/);
});

test('R15.2 (#44) renderGitChipIcon & renderGitStatusChip - Happy Path: differentiates isolated worktrees from canonical repository checkouts across tones', () => {
  const worktreeSess = {
    conversationId: 'sess-r15-wt',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/r15',
    git: { branch: 'feat/r15', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
  };
  const canonicalSess = {
    conversationId: 'sess-r15-main',
    isLinkedWorktree: false,
    git: { branch: 'main', uncommittedFiles: 0, aheadCount: 0, isMerged: false }
  };
  const prunedSess = {
    conversationId: 'sess-r15-pruned',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/r15',
    git: { branch: 'main', cleanedBranch: 'feat/r15', uncommittedFiles: 0, aheadCount: 0, isMerged: true, worktreeCleaned: true }
  };

  const wtIcon = renderGitChipIcon(worktreeSess);
  assert.match(wtIcon, /git-icon-worktree/);
  assert.match(wtIcon, /data-git-icon="worktree"/);

  const wtStandaloneIcon = renderGitChipIcon({ branch: 'feat/r15', isLinkedWorktree: true, worktreeCleaned: false });
  assert.match(wtStandaloneIcon, /data-git-icon="worktree"/);

  const canonicalIcon = renderGitChipIcon(canonicalSess);
  assert.match(canonicalIcon, /git-icon-repo/);
  assert.match(canonicalIcon, /data-git-icon="canonical"/);

  const omittedFlagIcon = renderGitChipIcon({ conversationId: 'sess-r15-omit', git: { branch: 'main' } });
  assert.match(omittedFlagIcon, /data-git-icon="canonical"/);

  const prunedIcon = renderGitChipIcon(prunedSess);
  assert.match(prunedIcon, /git-icon-repo/);
  assert.match(prunedIcon, /data-git-icon="canonical"/);

  // Preserve status tones & aria-labels on renderGitStatusChip and renderSessionCard (without redundant title)
  const wtAheadCard = renderSessionCard(worktreeSess, false, {});
  assert.match(wtAheadCard, /class="git-status-chip tone-ahead"[^>]*aria-label="Isolated Git Worktree: C:\/repo\/\.solony\/worktrees\/r15"/);
  assert.doesNotMatch(wtAheadCard, /class="git-status-chip tone-ahead"[^>]*title=/);
  assert.match(wtAheadCard, /<span class="git-chip-branch"><svg[^>]*data-git-icon="worktree"[^>]*>.*<\/svg><span>Git<\/span><\/span>/);

  const canonicalCleanCard = renderSessionCard(canonicalSess, false, {});
  assert.match(canonicalCleanCard, /class="git-status-chip tone-clean"[^>]*aria-label="Git branch: main"/);
  assert.doesNotMatch(canonicalCleanCard, /class="git-status-chip tone-clean"[^>]*title=/);
  assert.match(canonicalCleanCard, /<span class="git-chip-branch"><svg[^>]*data-git-icon="canonical"[^>]*>.*<\/svg><span>Git<\/span><\/span>/);

  const toneVariants = [
    { tone: 'tone-dirty', sess: { ...worktreeSess, git: { branch: 'feat/r15', uncommittedFiles: 2, aheadCount: 0 } }, opts: {}, expectedIcon: 'worktree' },
    { tone: 'tone-merged', sess: { ...worktreeSess, git: { branch: 'feat/r15', uncommittedFiles: 0, aheadCount: 0, isMerged: true } }, opts: {}, expectedIcon: 'worktree' },
    { tone: 'tone-merged', sess: prunedSess, opts: {}, expectedIcon: 'canonical' },
    { tone: 'tone-conflict', sess: { ...worktreeSess, git: { branch: 'feat/r15', uncommittedFiles: 0, aheadCount: 1, hasMergeConflict: true, conflictFiles: ['a.js'] } }, opts: {}, expectedIcon: 'worktree' },
    { tone: 'tone-error', sess: worktreeSess, opts: { errorMessage: 'Merge conflict' }, expectedIcon: 'worktree' }
  ];
  for (const variant of toneVariants) {
    const html = renderGitStatusChip(variant.sess, variant.opts);
    assert.match(html, new RegExp(`class="git-status-chip ${variant.tone}`));
    assert.match(html, new RegExp(`data-git-icon="${variant.expectedIcon}"`));
  }
});

test('R15.2 (#44) renderGitChipIcon - Failure Paths 1 & 2: invalid target throws TypeError', () => {
  assert.throws(() => renderGitChipIcon(null), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null plain object\./
  });
  assert.throws(() => renderGitChipIcon(['not-plain-object']), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null plain object\./
  });
  assert.throws(() => renderGitChipIcon('string'), {
    name: 'TypeError',
    message: /CRITICAL: target must be a non-null plain object\./
  });
});

test('R15.3 (#45) Git popover CSS eliminates spurious 8px ::after overflow and styles dark-theme scrollbars', () => {
  const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui/styles.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  // No ::after or ::before pseudo-element inside the overflow-y:auto .git-chip-dropdown container
  assert.doesNotMatch(css, /\.git-chip-dropdown[^\n{]*::(?:after|before)/);

  // Hover bridge is attached to the overflow:visible .git-chip-wrap host instead
  assert.match(css, /\.git-chip-wrap\.is-open::after\s*\{[^}]*bottom:\s*100%;[^}]*height:\s*8px;/s);
  assert.match(css, /\.git-chip-wrap\.is-open\.opens-down::after\s*\{[^}]*top:\s*100%;[^}]*height:\s*10px;/s);

  // Theme-adaptive scrollbar styling for genuine overflow inside .git-chip-dropdown & .git-dirty-files-list
  assert.match(css, /\.git-chip-dropdown\s*\{[^}]*scrollbar-width:\s*thin;[^}]*scrollbar-color:\s*var\(--sol-border\)\s+transparent/s);
  assert.match(css, /\.git-dirty-files-list\s*\{[^}]*scrollbar-width:\s*thin;[^}]*scrollbar-color:\s*var\(--sol-border\)\s+transparent/s);
  assert.match(css, /\.git-chip-dropdown::-webkit-scrollbar/);
  assert.match(css, /\.git-chip-dropdown::-webkit-scrollbar-thumb[^{]*\{[^}]*background:\s*var\(--sol-border\)/s);
});

test('R16 (#42) Strip Launcher Metadata Brackets from Worker Card Narratives - Happy Path: strips complete and truncated metadata prefixes, mode slash commands, and renders clean initial worker status', () => {
  assert.equal(
    stripLauncherMetadata('Fix #42 [Execution Mo…'),
    'Fix #42'
  );
  assert.equal(
    stripLauncherMetadata('Fix #42 [Executi...'),
    'Fix #42'
  );
  assert.equal(
    stripLauncherMetadata('Fix #42 [Execution Model Preferenc…'),
    'Fix #42'
  );
  assert.equal(
    stripLauncherMetadata('Fix #42 [Execution Model Preference: gemini-4-carbon-medium] [Worktree I…'),
    'Fix #42'
  );
  assert.equal(
    stripLauncherMetadata('Fix #42 [Work…'),
    'Fix #42'
  );

  const truncatedExecutionCard = {
    conversationId: 'conv-r16-trunc-1',
    title: '[#42] Strip Launcher Metadata Brackets from Worker Card Narratives',
    lastPrompt: 'Start an Atomic Project addressing GitHub Issue [#42] Strip Launcher Metadata Brackets from Worker Card Narratives. [Execution Mo…'
  };
  assert.equal(resolveSessionNarrative(truncatedExecutionCard), '');

  const truncatedWorktreeCard = {
    conversationId: 'conv-r16-trunc-2',
    title: '[#42] Fix #25',
    lastPrompt: 'Start an Atomic Project addressing Fix #25. [Execution Model Preference: gemini-3.8-flash-medium] [Worktree I…'
  };
  assert.equal(resolveSessionNarrative(truncatedWorktreeCard), '');

  const planWorkerWithInstructions = {
    conversationId: 'conv-r16-plan-1',
    title: '[#42] Strip Launcher Metadata Brackets from Worker Card Narratives',
    isWorking: true,
    lastEvent: 'Launched',
    lastPrompt: `/plan Start an Atomic Project addressing GitHub Issue [#42] Strip Launcher Metadata Brackets from Worker Card Narratives.
[Execution Model Preference: gemini-4-carbon-medium]
[Worktree Isolation: C:/Users/dev/Desktop/solony/.solony/worktrees/issue-42 on branch feat/issue-42 — commit your changes to feat/issue-42; leave merging into main to the user via the Solony UI]

Additional Instructions:
Audit both cleanPromptText and resolveSessionNarrative against mid-tag truncation.`
  };
  assert.equal(
    resolveSessionNarrative(planWorkerWithInstructions),
    'Audit both cleanPromptText and resolveSessionNarrative against mid-tag truncation.'
  );

  const freshlyLaunchedWorker = {
    conversationId: 'conv-r16-fresh-1',
    title: '[#42] Strip Launcher Metadata Brackets from Worker Card Narratives',
    summary: '[#42] Strip Launcher Metadata Brackets from Worker Card Narratives',
    isWorking: true,
    lastEvent: 'Launched',
    progress: { percent: 0, source: 'DERIVED' },
    lastPrompt: 'Start an Atomic Project addressing GitHub Issue [#42] Strip Launcher Metadata Brackets from Worker Card Narratives. [Execution Model Preference: gemini-4-carbon-medium]'
  };
  assert.equal(resolveSessionNarrative(freshlyLaunchedWorker), 'Starting worker session…');

  const cardHtml = renderSessionCard(freshlyLaunchedWorker, false, {});
  assert.doesNotMatch(cardHtml, /\[Execution|\[Worktree/);
  assert.match(cardHtml, /Starting worker session…/);

  // Legacy corrupted '#40]' summary fragment matching card title is suppressed as duplicate
  assert.equal(
    resolveSessionNarrative({
      title: '[R12][#40] Live Wrap-Up Step Progress',
      summary: '[R12] #40] Live Wrap-Up Step Progress'
    }),
    ''
  );
});

test('R16 (#42) stripLauncherMetadata - Failure Path 1 & 2: non-string inputs throw TypeError', () => {
  assert.throws(() => stripLauncherMetadata(null), {
    name: 'TypeError',
    message: /CRITICAL: rawText must be a string\./
  });
  assert.throws(() => stripLauncherMetadata({ text: 'invalid' }), {
    name: 'TypeError',
    message: /CRITICAL: rawText must be a string\./
  });
});

test('R17.1 (#48) renderGitStatusChip & server/app wiring - Happy Path: exposes live commit and push actions on main (including post-prune)', () => {
  // 1. Post-prune main with uncommitted changes keeps Merged & Pruned badge AND exposes Commit workflow
  const prunedDirtyMain = {
    conversationId: 'sess-r17-pruned-dirty',
    title: '[R17] Follow-up on main',
    roadmapItemId: 'R17',
    isLinkedWorktree: false,
    cleanedBranch: 'feat/r17-feature',
    git: {
      branch: 'main',
      cleanedBranch: 'feat/r17-feature',
      uncommittedFiles: 2,
      dirtyFiles: [
        { status: 'M', path: 'src/core/git-resolver.mjs' },
        { status: '??', path: 'tests/new.mjs' }
      ],
      aheadCount: 1,
      unpushedCommits: 1,
      isMerged: true,
      worktreeCleaned: true
    }
  };
  const prunedDirtyHtml = renderGitStatusChip(prunedDirtyMain, { isScratch: false, isOpen: true });
  assert.match(prunedDirtyHtml, /class="git-status-chip tone-dirty/);
  assert.match(prunedDirtyHtml, /Merged &amp; Pruned \(✓ Pruned\) • ↑1 unpushed • ● 2 uncommitted/);
  assert.match(prunedDirtyHtml, /Review 2 uncommitted files/);
  assert.match(prunedDirtyHtml, /data-commit-msg-input="sess-r17-pruned-dirty"/);
  assert.match(prunedDirtyHtml, /data-commit-changes="sess-r17-pruned-dirty"/);
  assert.match(prunedDirtyHtml, /Commit changes \(2 files\)/);
  assert.match(prunedDirtyHtml, /data-push-branch="sess-r17-pruned-dirty"/);
  assert.match(prunedDirtyHtml, /Push main to origin \(1 commit\)/);
  assert.doesNotMatch(prunedDirtyHtml, /✓ Worktree &amp; branch cleaned/);

  // 2. Post-prune clean main with unpushed commits keeps Merged & Pruned badge AND exposes Push to origin
  const prunedAheadMain = {
    conversationId: 'sess-r17-pruned-ahead',
    isLinkedWorktree: false,
    cleanedBranch: 'feat/r17-feature',
    git: {
      branch: 'main',
      cleanedBranch: 'feat/r17-feature',
      uncommittedFiles: 0,
      dirtyFiles: [],
      aheadCount: 2,
      unpushedCommits: 2,
      isMerged: true,
      worktreeCleaned: true
    }
  };
  const prunedAheadHtml = renderGitStatusChip(prunedAheadMain, { isScratch: false, isOpen: true });
  assert.match(prunedAheadHtml, /Merged &amp; Pruned \(✓ Pruned\) • ↑2 unpushed • Clean/);
  assert.match(prunedAheadHtml, /data-push-branch="sess-r17-pruned-ahead"/);
  assert.match(prunedAheadHtml, /Push main to origin \(2 commits\)/);
  assert.doesNotMatch(prunedAheadHtml, /✓ Worktree &amp; branch cleaned/);

  // 3. Regular non-pruned main checkout with unpushed commit renders tone-ahead and Push button
  const regularAheadMain = {
    conversationId: 'sess-r17-main-ahead',
    isLinkedWorktree: false,
    git: {
      branch: 'main',
      uncommittedFiles: 0,
      dirtyFiles: [],
      aheadCount: 1,
      unpushedCommits: 1,
      isMerged: false
    }
  };
  const regularAheadHtml = renderGitStatusChip(regularAheadMain, { isScratch: false, isOpen: true });
  assert.match(regularAheadHtml, /class="git-status-chip tone-ahead/);
  assert.match(regularAheadHtml, /<span>State<\/span><span>↑1 unpushed • ✓ Clean<\/span>/);
  assert.match(regularAheadHtml, /data-push-branch="sess-r17-main-ahead"/);
  assert.match(regularAheadHtml, /Push main to origin \(1 commit\)/);

  // 4. Verify server.mjs exposes /api/git-push and app.js binds [data-push-branch]
  const serverSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');
  assert.match(serverSrc, /app\.api\('\/api\/git-push'/);
  assert.match(serverSrc, /pushSessionBranch(?:Async)?\(|GIT_UI_ACTIONS\.PUSH/);
  assert.match(appSrc, /\[data-push-branch\]/);
  assert.match(appSrc, /\/api\/git-push/);
});

test('R17.2 (#47) isNarrativeStalled, resolveSessionCheckpointStatus & renderSessionCard - Happy Path: conflict-resolution narratives never paint worker cards red (BLOCKED)', () => {
  // Active conflict-resolution / handling phrases are NOT stalled
  assert.equal(isNarrativeStalled('Re-running full npm test suite after merge conflict resolution.'), false);
  assert.equal(isNarrativeStalled('Handling merge conflict in sidecars/solony-panel/ui/cards.js'), false);
  assert.equal(isNarrativeStalled('Addressing merge conflicts with main'), false);
  assert.equal(isNarrativeStalled('Reconciling git conflicts on feat/r17'), false);
  assert.equal(isNarrativeStalled('Working on merge conflict in src/core/git-resolver.mjs'), false);
  assert.equal(isNarrativeStalled('Merge conflict resolution in progress'), false);
  assert.equal(isNarrativeStalled('Prevent active conflict-resolution narratives from turning worker cards red (BLOCKED)'), false);
  assert.equal(isNarrativeStalled('320 pass, 0 failed'), false);

  // Genuine unresolved conflicts or failures remain stalled
  assert.equal(isNarrativeStalled('Merge conflict in sidecars/cards.js'), true);
  assert.equal(isNarrativeStalled('Unresolved conflict on feat/branch'), true);
  assert.equal(isNarrativeStalled('Failed to resolve merge conflict'), true);
  assert.equal(isNarrativeStalled('Resolved merge conflict. Build failed with exit code 1'), true);
  assert.equal(isNarrativeStalled('Resolved merge conflict, then build failed'), true);

  // Worker session in brief inter-turn pause after conflict resolution keeps healthy IN_PROGRESS tone
  const resolvingSession = {
    conversationId: 'sess-r17-conflict-res',
    title: '[R17] Support Commit & Push on main',
    isWorking: false,
    progress: {
      percent: 85,
      reason: 'Re-running full npm test suite after merge conflict resolution.'
    },
    git: { branch: 'feat/r17', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
  };
  assert.equal(resolveSessionCheckpointStatus(resolvingSession), 'IN_PROGRESS');
  assert.equal(resolveSessionProgressTone(resolvingSession), 'healthy');
  assert.equal(resolveCardStatusTone(resolvingSession), 'healthy');

  const cardHtml = renderSessionCard(resolvingSession, false, {});
  assert.match(cardHtml, /data-checkpoint-status="IN_PROGRESS"/);
  assert.match(cardHtml, /data-status-tone="healthy"/);
  assert.match(cardHtml, /class="card-inline-progress tone-healthy"/);
  assert.doesNotMatch(cardHtml, /BLOCKED|is-stalled|tone-stalled/);

  // Session with Merge Conflict Resolution Requested event also remains IN_PROGRESS during dispatch
  const dispatchedResolution = {
    conversationId: 'sess-r17-dispatched',
    title: '[R17] Fix Merge Conflict',
    isWorking: false,
    lastEvent: 'Merge Conflict Resolution Requested',
    progress: { percent: 50, reason: 'Merge conflict in src/core/git-resolver.mjs' }
  };
  assert.equal(resolveSessionCheckpointStatus(dispatchedResolution), 'IN_PROGRESS');
  assert.equal(resolveSessionProgressTone(dispatchedResolution), 'healthy');
});

test('R17.2 (#47) isNarrativeStalled & resolveSessionCheckpointStatus - Failure Path 1 & 2: invalid types throw TypeError', () => {
  assert.throws(() => isNarrativeStalled(undefined), {
    name: 'TypeError',
    message: /CRITICAL: text must be a string\./
  });
  assert.throws(() => resolveSessionCheckpointStatus('not-an-object'), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
});

test('R21 (#51) hasActiveArchiveWrapUpInState, server-driven card progress/retry/dismiss UI, and single-POST wiring - Happy Path & Failure Paths', () => {
  // 1. hasActiveArchiveWrapUpInState covers WORKSPACE, PROGRAM, and idle states
  assert.equal(hasActiveArchiveWrapUpInState(null), false);
  assert.equal(hasActiveArchiveWrapUpInState({ mode: 'WORKSPACE', atomicProjects: [], archiveJobs: {} }), false);
  assert.equal(
    hasActiveArchiveWrapUpInState({
      mode: 'WORKSPACE',
      archiveJobs: { 'c-1': { active: true, status: 'RUNNING' } }
    }),
    true
  );
  assert.equal(
    hasActiveArchiveWrapUpInState({
      mode: 'PROGRAM',
      workspaces: [
        {
          reachable: true,
          board: {
            atomicProjects: [{ conversationId: 'c-2', archiveWrapUp: { active: true } }]
          }
        }
      ]
    }),
    true
  );

  // Failure paths on hasActiveArchiveWrapUpInState
  assert.throws(() => hasActiveArchiveWrapUpInState('invalid'), {
    name: 'TypeError',
    message: /CRITICAL: state must be a plain object, null, or undefined\./
  });
  assert.throws(() => hasActiveArchiveWrapUpInState([]), {
    name: 'TypeError',
    message: /CRITICAL: state must be a plain object, null, or undefined\./
  });

  // 2. Server archiveWrapUp overrides stale client Step 1 placeholder in archiveProgressMap
  const staleClientProgress = new Map([
    [
      'conv-r21-live',
      {
        active: true,
        currentStepIndex: 1,
        totalSteps: 7,
        currentLabel: 'Committing uncommitted changes…',
        message: '1/7 - Committing uncommitted changes…'
      }
    ]
  ]);
  const liveNarrative = resolveArchiveProgressNarrative(
    {
      conversationId: 'conv-r21-live',
      archiveWrapUp: {
        active: true,
        currentStepId: 'push',
        currentStepIndex: 4,
        totalSteps: 7,
        completedSteps: ['Committed changes', 'Merged into main', 'Pruned worktree'],
        currentLabel: 'Pushing main to origin…',
        message: '4/7 - Pushing main to origin…'
      }
    },
    { isArchiving: true, archiveProgressMap: staleClientProgress }
  );
  assert.equal(liveNarrative.tone, 'archiving');
  assert.equal(liveNarrative.text, '4/7 - Pushing main to origin…');

  // 3. Server FAILED archiveWrapUp renders Retry & Dismiss action buttons on card without masking error
  const failedCardHtml = renderSessionCard(
    {
      conversationId: 'conv-r21-err',
      title: '[R21][#51] Async Wrap-Up',
      roadmapItemId: 'R21',
      issue: '#51',
      progress: { percent: 100 },
      git: { branch: 'main', isMerged: true, uncommittedFiles: 0 },
      archiveWrapUp: {
        active: false,
        status: 'FAILED',
        failedStepId: 'push',
        currentStepIndex: 1,
        totalSteps: 3,
        currentLabel: 'Pushing main to origin…',
        error: 'Failed to push main',
        message: '⚠️ Wrap-up failed (1/3 — Pushing main to origin): Failed to push main',
        requestOptions: {
          commitChanges: true,
          mergeWorktree: true,
          pruneWorktree: true,
          pushRemote: true,
          shipMilestone: true,
          closeIssue: true,
          issueComment: 'Retry remark'
        }
      }
    },
    false,
    { pendingArchiveIds: new Set(['conv-r21-err']) }
  );
  assert.match(failedCardHtml, /class="card-narrative is-stalled is-archive-error"/);
  assert.match(failedCardHtml, /class="card-archive-error-actions" data-archive-error-actions="conv-r21-err"/);
  assert.match(failedCardHtml, /data-retry-archive="conv-r21-err"[^>]*>Retry wrap-up<\/button>/);
  assert.match(failedCardHtml, /data-dismiss-archive-error="conv-r21-err"[^>]*>Dismiss<\/button>/);

  // 4. Retry modal prefills error banner and saved requestOptions while skipping already-merged Git steps
  const retrySess = {
    conversationId: 'conv-r21-retry',
    tier: 'ATOMIC',
    title: '[R21][#51] Retry Session',
    roadmapItemId: 'R21',
    issue: '#51',
    isLinkedWorktree: false,
    progress: { percent: 100 },
    git: { branch: 'main', isMerged: true, uncommittedFiles: 0 },
    archiveWrapUp: {
      active: false,
      status: 'FAILED',
      failedStepId: 'push',
      error: 'Push rejected',
      message: '⚠️ Wrap-up failed (1/3 — Pushing main to origin): Push rejected',
      requestOptions: {
        commitChanges: true,
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: true,
        shipMilestone: false,
        closeIssue: true,
        issueComment: 'Preserved closing note'
      }
    }
  };
  const retryDefaults = resolveArchiveWrapUpDefaults(retrySess);
  assert.equal(retryDefaults.defaultCommitChanges, false);
  assert.equal(retryDefaults.defaultMergeWorktree, false);
  assert.equal(retryDefaults.defaultPushRemote, true);
  assert.equal(retryDefaults.defaultCloseIssue, true);
  assert.equal(retryDefaults.defaultComment, 'Preserved closing note');

  const retryModalElements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: { remove: () => {}, add: () => {} } }
  };
  promptArchiveSession({
    doc: {
      getElementById: (id) => retryModalElements[id] || null,
      querySelector: () => null
    },
    sess: retrySess,
    apiCall: async () => ({}),
    onCompleted: () => {}
  });
  assert.match(retryModalElements['modal-body'].innerHTML, /id="archive-modal-error"[^>]*>⚠️ Wrap-up failed \(1\/3 — Pushing main to origin\): Push rejected<\/div>/);
  assert.match(retryModalElements['modal-body'].innerHTML, /Preserved closing note<\/textarea>/);

  // 5. Source wiring checks across modals.js, server.mjs, app.js, and styles.css
  const modalsSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/modals.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');

  assert.doesNotMatch(modalsSrc, /requestAnimationFrame/);
  assert.doesNotMatch(modalsSrc, /onlyStep/);
  assert.match(serverSrc, /startArchiveWrapUpJob\(/);
  assert.match(serverSrc, /app\.api\('\/api\/dismiss-archive-wrapup'/);
  assert.match(serverSrc, /dismissArchiveWrapUpJob\(/);
  assert.match(appSrc, /hasActiveArchiveWrapUpInState/);
  assert.match(appSrc, /\[data-retry-archive\]/);
  assert.match(appSrc, /\[data-dismiss-archive-error\]/);
  assert.match(appSrc, /\/api\/dismiss-archive-wrapup/);
  assert.match(cssSrc, /\.card-archive-error-actions\s*\{/);
});

test('R22 (#52) Native Antigravity header and tab bar styling preserves DOM hooks without brand-dot or boxed tabs', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const uiDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'sidecars', 'solony-panel', 'ui');

  const indexHtml = fs.readFileSync(path.join(uiDir, 'index.html'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');
  const tabsCss = fs.readFileSync(path.join(uiDir, 'tabs.css'), 'utf8');

  // Required DOM hooks preserved
  assert.match(indexHtml, /id="header-title"/);
  assert.doesNotMatch(indexHtml, /id="mode-badge"/);
  assert.match(indexHtml, /id="btn-refresh"/);
  // Glowing brand-dot removed
  assert.doesNotMatch(indexHtml, /brand-dot/);
  assert.doesNotMatch(stylesCss, /\.brand-dot\b/);

  // Compact native header styling
  assert.match(stylesCss, /\.top-bar\s*\{[^}]*min-height:\s*36px/);
  assert.match(stylesCss, /\.top-bar\s+\.btn-ghost\s*\{[^}]*border-color:\s*transparent/);

  // Flat inline underline tab styling without heavy boxed container
  assert.match(tabsCss, /\.workspace-tabs\s*\{[^}]*border-bottom:\s*1px solid/);
  assert.match(tabsCss, /\.workspace-tabs\s*\{[^}]*background:\s*transparent/);
  assert.match(tabsCss, /\.tab-btn\.active\s*\{[^}]*border-bottom-color:\s*var\(--sol-accent\)/);
  assert.doesNotMatch(tabsCss, /\.tab-btn\s*\{[^}]*flex:\s*1/);
});

test('R24 (#55) renderGitStatusChip & board wiring - Happy Path: displays active Git operation status when hovering a loading chip', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const sess = {
    conversationId: 'sess-r24-1',
    title: 'R24 Worker',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/r24',
    git: { branch: 'feat/r24', uncommittedFiles: 0, aheadCount: 2, isMerged: false }
  };

  // 1. Custom loadingAction appears in wrapper title, button title, and hoverable .git-loading-status while button stays disabled
  const mergeLoadingHtml = renderGitStatusChip(sess, {
    isScratch: false,
    isOpen: true,
    isLoading: true,
    loadingAction: 'Merging into main...'
  });
  assert.match(mergeLoadingHtml, /class="git-chip-wrap is-loading"[^>]*title="Merging into main\.\.\."/);
  assert.match(mergeLoadingHtml, /class="git-status-chip tone-ahead is-loading"[^>]*disabled[^>]*title="Merging into main\.\.\."/);
  assert.match(mergeLoadingHtml, /class="git-loading-status"[^>]*role="status"[^>]*>.*<span>Merging into main\.\.\.<\/span><\/div>/);
  assert.match(mergeLoadingHtml, /class="git-chip-dropdown hidden"/);

  // 2. Fallback label when isLoading is true without loadingAction
  const defaultLoadingHtml = renderGitStatusChip(sess, { isLoading: true });
  assert.match(defaultLoadingHtml, /title="Git operation in progress\.\.\."/);
  assert.match(defaultLoadingHtml, /<span>Git operation in progress\.\.\.<\/span>/);

  // 3. renderSessionCard and renderWorkspaceTabPanel forward pendingGitActions Map
  const pendingGitIds = new Set(['sess-r24-1']);
  const pendingGitActions = new Map([['sess-r24-1', 'Committing changes...']]);

  const cardHtml = renderSessionCard(sess, false, { pendingGitIds, pendingGitActions });
  assert.match(cardHtml, /title="Committing changes\.\.\."/);
  assert.match(cardHtml, /<span>Committing changes\.\.\.<\/span>/);

  const panelHtml = renderWorkspaceTabPanel({
    workspace: { workspaceId: 'ws-r24', name: 'Solony', roadmap: [], issues: [] },
    atomicProjects: [sess],
    scratchSessions: []
  }, {
    activeTab: 'workers',
    scratchExpanded: false,
    pendingGitIds,
    pendingGitActions
  });
  assert.match(panelHtml, /<span>Committing changes\.\.\.<\/span>/);

  // 4. app.js and styles.css wiring checks
  const appSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(appSrc, /const pendingGitActions = new Map\(\);/);
  assert.match(appSrc, /setPendingGitAction\(convId,\s*'Committing changes\.\.\.'\)/);
  assert.match(appSrc, /setPendingGitAction\(convId,\s*'Merging into main\.\.\.'\)/);
  assert.match(appSrc, /setPendingGitAction\(convId,\s*'Pruning worktree & branch\.\.\.'\)/);
  assert.match(cssSrc, /\.git-chip-wrap\.is-loading:hover\s+\.git-loading-status\s*\{[^}]*display:\s*inline-flex;/s);
});

test('R24 (#55) renderGitStatusChip - Failure Paths: invalid loadingAction throws TypeError', () => {
  const sess = { conversationId: 'sess-r24-err', git: { branch: 'main' } };
  assert.throws(() => renderGitStatusChip(sess, { isLoading: true, loadingAction: 42 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.loadingAction must be a string when provided\./
  });
  assert.throws(() => renderGitStatusChip(sess, { isLoading: true, loadingAction: ['Merging'] }), {
    name: 'TypeError',
    message: /CRITICAL: options\.loadingAction must be a string when provided\./
  });
});

test('R27 (#57) Blinking progress-bar dot & 100% label without checkmark - Happy Path: renders dot at fill tip for active sessions, omits on idle/completed, and reconciles in-place', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  // 1. Active session at 75% shows .is-active and .card-progress-sparkle without dot
  const active75Html = renderSessionCard({
    conversationId: 'r27-active-75',
    title: '[R27] Active 75%',
    isWorking: true,
    progress: { percent: 75, status: 'IN_PROGRESS' },
    git: { branch: 'feat/r27', uncommittedFiles: 0 }
  }, false);
  assert.match(active75Html, /class="card-inline-progress tone-healthy is-active"/);
  assert.match(active75Html, /class="card-progress-sparkle"/);
  assert.doesNotMatch(active75Html, /card-progress-dot/);

  // 2. Idle session at 75% does NOT show the dot
  const idle75Html = renderSessionCard({
    conversationId: 'r27-idle-75',
    title: '[R27] Idle 75%',
    isWorking: false,
    progress: { percent: 75, status: 'IN_PROGRESS' },
    git: { branch: 'feat/r27', uncommittedFiles: 0 }
  }, false);
  assert.match(idle75Html, /class="card-inline-progress tone-healthy"/);
  assert.doesNotMatch(idle75Html, /is-active|card-progress-dot/);

  // 3. Completed session at 100% renders "100%" without checkmark and without dot
  const completedHtml = renderSessionCard({
    conversationId: 'r27-done-100',
    title: '[R27] Done',
    isWorking: false,
    progress: { percent: 100, status: 'COMPLETED' },
    git: { branch: 'feat/r27', uncommittedFiles: 0 }
  }, false);
  assert.match(completedHtml, /<span class="card-progress-pct">100%<\/span>/);
  assert.doesNotMatch(completedHtml, /✓ 100%/);
  assert.doesNotMatch(completedHtml, /card-progress-dot/);

  // 4. Reconciler toggles dot cleanly in-place when isWorking flips false -> true -> false
  const createMockNode = (tagName) => {
    const node = {
      tagName: tagName.toUpperCase(),
      children: [],
      attributes: [],
      _innerHTML: '',
      _className: '',
      get className() { return this._className; },
      set className(val) {
        this._className = String(val || '');
        this.setAttribute('class', this._className);
      },
      get innerHTML() { return this._innerHTML; },
      set innerHTML(val) {
        this._innerHTML = String(val || '');
        if (this.tagName === 'DIV' && this._innerHTML.startsWith('<div ')) {
          const attrMatches = this._innerHTML.match(/^<div\s+([^>]+)>/);
          const first = createMockNode('div');
          if (attrMatches) {
            for (const m of attrMatches[1].matchAll(/([a-zA-Z0-9_-]+)="([^"]*)"/g)) {
              first.setAttribute(m[1], m[2]);
              if (m[1] === 'class') first._className = m[2];
            }
          }
          const innerStart = this._innerHTML.indexOf('>') + 1;
          const innerEnd = this._innerHTML.lastIndexOf('</div>');
          first._innerHTML = innerEnd > innerStart ? this._innerHTML.slice(innerStart, innerEnd) : '';
          this.children = [first];
        }
      },
      get firstElementChild() { return this.children[0] || null; },
      setAttribute(name, value) {
        const existing = this.attributes.find((a) => a.name === name);
        if (existing) existing.value = String(value);
        else this.attributes.push({ name, value: String(value) });
      },
      getAttribute(name) {
        const found = this.attributes.find((a) => a.name === name);
        return found ? found.value : null;
      },
      removeAttribute(name) {
        this.attributes = this.attributes.filter((a) => a.name !== name);
      },
      appendChild(child) { this.children.push(child); return child; },
      insertBefore(child, ref) {
        this.children = this.children.filter((c) => c !== child);
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx === -1) this.children.push(child);
        else this.children.splice(idx, 0, child);
        return child;
      },
      removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
        return child;
      }
    };
    return node;
  };
  const activeGrid = createMockNode('div');
  const mockDoc = {
    createElement: (t) => createMockNode(t),
    getElementById: (id) => (id === 'active-board-grid' ? activeGrid : null)
  };
  activeGrid.ownerDocument = mockDoc;
  const renderers = { renderSessionCard };

  reconcileWorkersBoard(mockDoc, {
    atomicProjects: [{ conversationId: 'r27-sync', title: 'Sync', isWorking: false, progress: { percent: 0, status: 'IN_PROGRESS' } }],
    scratchSessions: []
  }, renderers);
  const cardNode = activeGrid.children[0];
  assert.doesNotMatch(cardNode.innerHTML, /card-progress-sparkle|card-progress-dot/);

  reconcileWorkersBoard(mockDoc, {
    atomicProjects: [{ conversationId: 'r27-sync', title: 'Sync', isWorking: true, progress: { percent: 0, status: 'IN_PROGRESS' } }],
    scratchSessions: []
  }, renderers);
  assert.equal(activeGrid.children[0], cardNode);
  assert.match(cardNode.innerHTML, /card-progress-sparkle/);
  assert.doesNotMatch(cardNode.innerHTML, /card-progress-dot/);

  reconcileWorkersBoard(mockDoc, {
    atomicProjects: [{ conversationId: 'r27-sync', title: 'Sync', isWorking: false, progress: { percent: 0, status: 'IN_PROGRESS' } }],
    scratchSessions: []
  }, renderers);
  assert.equal(activeGrid.children[0], cardNode);
  assert.doesNotMatch(cardNode.innerHTML, /card-progress-sparkle|card-progress-dot/);

  // 5. styles.css tracks height == 5px and uses smooth sparkle + shimmer instead of steps(1, end) dot blink
  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(css, /\.card-progress-track\s*\{[^}]*position:\s*relative;[^}]*height:\s*5px;/s);
  assert.match(css, /\.card-progress-sparkle\s*\{[^}]*animation:\s*solony-sparkle-pulse/s);
  assert.doesNotMatch(css, /\.card-progress-dot/);
});

test('R27 (#57) Blinking progress-bar dot - Failure Paths: blocked or git-error active sessions do not render blinking dot and invalid inputs throw TypeError', () => {
  const blockedActiveHtml = renderSessionCard({
    conversationId: 'r27-blocked',
    title: '[R27] Blocked',
    isWorking: true,
    progress: { percent: 30, status: 'BLOCKED' },
    git: { branch: 'feat/r27', uncommittedFiles: 0 }
  }, false);
  assert.doesNotMatch(blockedActiveHtml, /card-progress-dot/);

  const gitErrMap = new Map([['r27-git-err', 'Merge conflict']]);
  const gitErrActiveHtml = renderSessionCard({
    conversationId: 'r27-git-err',
    title: '[R27] Git Error',
    isWorking: true,
    progress: { percent: 30, status: 'IN_PROGRESS' },
    git: { branch: 'feat/r27', uncommittedFiles: 0 }
  }, false, { gitActionErrors: gitErrMap });
  assert.doesNotMatch(gitErrActiveHtml, /card-progress-dot/);

  assert.throws(() => isSessionProgressPulsing(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
});

test('R30 (#64, #65) Independent worker card heights and Program Portfolio section dividers', () => {
  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');

  // #64: .card-grid aligns items to start so shorter cards do not stretch to match taller neighbors
  const cardGridRule = css.match(/\.card-grid\s*\{[^}]*\}/);
  assert.ok(cardGridRule, '.card-grid rule must exist');
  assert.match(cardGridRule[0], /align-items:\s*start;/);

  const projectCardRule = css.match(/\.project-card\s*\{[^}]*\}/);
  assert.ok(projectCardRule, '.project-card rule must exist');
  assert.doesNotMatch(projectCardRule[0], /height:\s*100%;/);

  // #65: .program-ws-header must not have a bottom border; divider sits between .program-ws-section blocks
  const wsHeaderRule = css.match(/\.program-ws-header\s*\{[^}]*\}/);
  assert.ok(wsHeaderRule, '.program-ws-header rule must exist');
  assert.doesNotMatch(wsHeaderRule[0], /border-bottom:/);

  const wsHeaderHoverRule = css.match(/\.program-ws-header:hover\s*\{[^}]*\}/);
  assert.ok(wsHeaderHoverRule, '.program-ws-header:hover rule must exist');
  assert.doesNotMatch(wsHeaderHoverRule[0], /border-bottom-color:/);

  const wsSectionDividerRule = css.match(/\.program-ws-section:not\(:last-child\)\s*\{[^}]*\}/);
  assert.ok(wsSectionDividerRule, '.program-ws-section:not(:last-child) divider rule must exist');
  assert.match(wsSectionDividerRule[0], /border-bottom:\s*1px\s+solid\s+var\(--sol-border-subtle\);/);
  assert.match(wsSectionDividerRule[0], /padding-bottom:\s*14px;/);
});

test('R32 (#67, #68) Semantic green shades, 0%-only blinking dot, and synchronized blink phase - Happy Path', () => {
  const { syncBlinkPhase } = globalThis.SolonyReconciler;
  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');

  // #67, #152: Distinct semantic green tokens across working/healthy (--sol-status-success) and completed (--sol-status-completed)
  assert.match(css, /\.project-card\[data-status-tone="working"\][^}]*border-left-color:\s*var\(--sol-status-success\)/s);
  assert.match(css, /\.project-card\[data-status-tone="healthy"\][^}]*border-left-color:\s*var\(--sol-status-success\)/s);
  assert.match(css, /\.project-card\[data-status-tone="completed"\][^}]*border-left-color:\s*var\(--sol-status-completed\)/s);
  assert.match(css, /\.card-inline-progress\.tone-healthy \.card-progress-pct\s*\{\s*color:\s*var\(--sol-status-success\);/);
  assert.match(css, /\.card-inline-progress\.tone-healthy \.card-progress-fill\s*\{\s*background:\s*var\(--sol-status-success\);/);
  assert.match(css, /\.card-inline-progress\.tone-completed \.card-progress-pct\s*\{\s*color:\s*var\(--sol-status-completed\);/);
  assert.match(css, /\.card-inline-progress\.tone-completed \.card-progress-fill\s*\{\s*background:\s*var\(--sol-status-completed\);/);
  assert.match(css, /\.card-inline-progress\.is-active \.card-progress-pct\s*\{\s*color:\s*var\(--sol-status-success\);/);
  assert.match(css, /\.card-inline-progress\.is-active \.card-progress-fill\s*\{\s*background:\s*var\(--sol-status-success\);/);

  // #67: isWorking takes visual priority over completed when wrapping up at 100%
  const active100 = { conversationId: 'r32-wrapup-100', title: 'Wrap up', isWorking: true, progress: { percent: 100, status: 'COMPLETED' } };
  assert.equal(resolveCardStatusTone(active100), 'working');
  assert.equal(isSessionProgressPulsing(active100), true);
  const active100Html = renderSessionCard(active100, false);
  assert.match(active100Html, /data-status-tone="working"/);
  assert.match(active100Html, /class="card-inline-progress tone-completed is-active"/);
  assert.doesNotMatch(active100Html, /card-progress-dot/);

  // #68: 0% active renders animated AI sparkle without dot; >0% active omits dot and uses smooth shimmer
  const active0Html = renderSessionCard({
    conversationId: 'r32-active-0',
    title: 'Active 0%',
    isWorking: true,
    progress: { percent: 0, status: 'IN_PROGRESS' }
  }, false);
  assert.match(active0Html, /<span class="card-progress-sparkle" aria-hidden="true">/);
  assert.doesNotMatch(active0Html, /card-progress-dot/);

  assert.match(css, /\.card-inline-progress\.is-active \.card-progress-track::after\s*\{[^}]*animation:\s*solony-progress-shimmer\s+1\.6s\s+ease-in-out\s+infinite;\s*animation-delay:\s*var\(--solony-blink-delay,\s*0ms\);/s);
  assert.doesNotMatch(css, /\.card-inline-progress\.is-active\s+\.card-progress-pct\s*,\s*\.card-inline-progress\.is-active\s+\.card-progress-fill/s);
  assert.match(css, /\.card-progress-sparkle\s*\{[^}]*animation-delay:\s*var\(--solony-blink-delay,\s*0ms\);/s);

  // #68: syncBlinkPhase sets deterministic negative delay on .card-inline-progress.is-active
  const styleCalls = [];
  const mockBar = { style: { setProperty: (k, v) => styleCalls.push([k, v]) } };
  const mockContainer = { querySelectorAll: (sel) => (sel === '.card-inline-progress.is-active' ? [mockBar] : []) };
  const delay = syncBlinkPhase(mockContainer, 12345);
  assert.equal(delay, '-345ms');
  assert.deepEqual(styleCalls, [['--solony-blink-delay', '-345ms']]);
});

test('R32 (#67, #68) syncBlinkPhase & inactive progress indicators - Failure Paths', () => {
  const { syncBlinkPhase } = globalThis.SolonyReconciler;

  assert.throws(() => syncBlinkPhase(null, 1000), {
    name: 'TypeError',
    message: /CRITICAL: container must be a DOM element\./
  });
  assert.throws(() => syncBlinkPhase({}, -1), {
    name: 'TypeError',
    message: /CRITICAL: nowMs must be a non-negative finite number\./
  });
  assert.throws(() => syncBlinkPhase({}, Number.NaN), {
    name: 'TypeError',
    message: /CRITICAL: nowMs must be a non-negative finite number\./
  });

  const idleHtml = renderSessionCard({
    conversationId: 'r32-idle-50',
    title: 'Idle 50%',
    isWorking: false,
    progress: { percent: 50, status: 'IN_PROGRESS' }
  }, false);
  assert.doesNotMatch(idleHtml, /is-active|card-progress-dot/);
});

test('R34 (#69) Hover and focus-within popovers elevate z-index and opacity on cards, mini-cards, and workspace sections', () => {
  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');

  // .project-card elevates z-index: var(--sol-z-card-active) and opacity: 1 for hover, focus-within
  assert.match(css, /\.project-card:has\(\.git-chip-wrap:hover\)[^}]*opacity:\s*1\s*!important;[^}]*z-index:\s*var\(--sol-z-card-active\);/s);
  assert.match(css, /\.project-card:has\(\.git-chip-wrap:focus-within\)[^}]*opacity:\s*1\s*!important;[^}]*z-index:\s*var\(--sol-z-card-active\);/s);
  assert.match(css, /\.project-card:has\(\.overflow-menu-wrap:hover\)[^}]*opacity:\s*1\s*!important;[^}]*z-index:\s*var\(--sol-z-card-active\);/s);
  assert.match(css, /\.project-card:has\(\.overflow-menu-wrap:focus-within\)[^}]*opacity:\s*1\s*!important;[^}]*z-index:\s*var\(--sol-z-card-active\);/s);
  assert.match(css, /\.project-card:has\(\.card-menu-wrap:hover\)[^}]*opacity:\s*1\s*!important;[^}]*z-index:\s*var\(--sol-z-card-active\);/s);

  // Masonry-positioned cards keep position: absolute while elevating z-index: var(--sol-z-card-active)
  assert.match(css, /\.card-grid\.is-masonry > \.project-card:has\(\.git-chip-wrap:hover\)[^}]*position:\s*absolute;\s*z-index:\s*var\(--sol-z-card-active\);/s);

  // .program-ws-section also elevates for hovered/focused-within popovers
  assert.match(css, /\.program-ws-section:has\(\.git-chip-wrap:hover\)[^}]*opacity:\s*1\s*!important;/s);
  assert.match(css, /\.program-ws-section:has\(\.git-chip-wrap:hover\)[^}]*position:\s*relative;\s*z-index:\s*var\(--sol-z-card-active\);/s);
  assert.match(css, /\.program-ws-section:has\(\.overflow-menu-wrap:hover\)[^}]*position:\s*relative;\s*z-index:\s*var\(--sol-z-card-active\);/s);
});

test('R34 (#70) computeColumnCount & computeGreedyMasonry - Happy Path: packs into shortest column with >=36px anti-jitter hysteresis', () => {
  const { computeColumnCount, computeGreedyMasonry } = globalThis.SolonyMasonry;

  assert.equal(computeColumnCount(360), 1);
  assert.equal(computeColumnCount(779), 1);
  assert.equal(computeColumnCount(780), 2);
  assert.equal(computeColumnCount(1180), 3);

  // 2 columns, gap 12: card1=200 (col0), card2=100 (col1), card3=120 (col1 -> 232), card4=80 (col0 -> 292)
  const initial = computeGreedyMasonry([
    { id: 'c1', height: 200 },
    { id: 'c2', height: 100 },
    { id: 'c3', height: 120 },
    { id: 'c4', height: 80 }
  ], 2, 12);

  assert.equal(initial.recolumnized, true);
  assert.deepEqual(initial.columnById, { c1: 0, c2: 1, c3: 1, c4: 0 });
  assert.deepEqual(initial.placements.map((p) => ({ id: p.id, col: p.col, top: p.top })), [
    { id: 'c1', col: 0, top: 0 },
    { id: 'c2', col: 1, top: 0 },
    { id: 'c3', col: 1, top: 112 },
    { id: 'c4', col: 0, top: 212 }
  ]);
  assert.equal(initial.totalHeight, 292);

  // Small 1-line height change (+20px on c2): greedy would move c3 to col0 saving 20px (< 36px), so keep columns!
  const minorChange = computeGreedyMasonry([
    { id: 'c1', height: 200 },
    { id: 'c2', height: 120 },
    { id: 'c3', height: 120 },
    { id: 'c4', height: 80 }
  ], 2, 12, { prevPlacement: initial, minSavingsPx: 36 });

  assert.equal(minorChange.recolumnized, false);
  assert.deepEqual(minorChange.columnById, initial.columnById);
  // Same-column y-offset for c3 still adjusts smoothly from 112 -> 132
  assert.equal(minorChange.placements[2].top, 132);

  // Large height change (c2 grows to 250): kept col1=382, greedy moves c3->col0 (332) & c4->col1 (342), saving 40px >= 36px!
  const majorChange = computeGreedyMasonry([
    { id: 'c1', height: 200 },
    { id: 'c2', height: 250 },
    { id: 'c3', height: 120 },
    { id: 'c4', height: 80 }
  ], 2, 12, { prevPlacement: initial, minSavingsPx: 36 });

  assert.equal(majorChange.recolumnized, true);
  assert.equal(majorChange.columnById.c3, 0);
  assert.equal(majorChange.columnById.c4, 1);
});

test('R34 (#70) layoutCardGrid, layoutAllCardGrids & masonry reconciliation - Happy Path & Failure Paths', () => {
  const { computeColumnCount, computeGreedyMasonry, layoutCardGrid, layoutAllCardGrids } = globalThis.SolonyMasonry;
  const { reconcileCardGrid } = globalThis.SolonyReconciler;

  const makeMockCard = (id, height) => {
    const attrs = new Map([['data-session-id', id], ['class', 'project-card']]);
    return {
      style: { left: '', top: '', width: '' },
      offsetHeight: height,
      className: 'project-card',
      innerHTML: `<span>${id}</span>`,
      get attributes() {
        return Array.from(attrs.entries()).map(([name, value]) => ({ name, value }));
      },
      getAttribute: (name) => attrs.get(name) ?? null,
      setAttribute: (name, value) => attrs.set(name, String(value)),
      removeAttribute: (name) => attrs.delete(name)
    };
  };

  const c1 = makeMockCard('s1', 200);
  const c2 = makeMockCard('s2', 90);
  const c3 = makeMockCard('s3', 90);
  const c4 = makeMockCard('s4', 90);
  const gridClasses = new Set(['card-grid']);
  const mockGrid = {
    clientWidth: 800,
    style: { height: '' },
    children: [c1, c2, c3, c4],
    classList: {
      add: (cls) => gridClasses.add(cls),
      remove: (cls) => gridClasses.delete(cls),
      contains: (cls) => gridClasses.has(cls)
    },
    appendChild: () => {},
    insertBefore: () => {},
    removeChild: () => {},
    ownerDocument: {
      createElement: () => {
        const el = makeMockCard('tmp', 90);
        return {
          set innerHTML(html) {
            const m = html.match(/data-session-id="([^"]+)"/);
            if (m) el.setAttribute('data-session-id', m[1]);
          },
          get firstElementChild() { return el; }
        };
      }
    }
  };

  const res = layoutCardGrid(mockGrid);
  assert.equal(res.columnCount, 2);
  assert.equal(gridClasses.has('is-masonry'), true);
  // Content width = 800 - 16 = 784; colWidth = (784 - 12) / 2 = 386px
  assert.equal(c1.style.width, '386px');
  assert.equal(c1.style.left, '8px');
  assert.equal(c1.style.top, '8px');
  assert.equal(c2.style.left, '406px');
  assert.equal(c2.style.top, '8px');
  // c3 and c4 both pack into shorter column 1 (top: 110px and 212px < col0's 220px)
  assert.equal(c3.style.left, '406px');
  assert.equal(c3.style.top, '110px');
  assert.equal(c4.style.left, '406px');
  assert.equal(c4.style.top, '212px');

  // Reconciling an .is-masonry grid preserves inline style positioning on existing cards
  c1.setAttribute('style', 'width: 386px; left: 8px; top: 8px;');
  reconcileCardGrid(
    mockGrid,
    [{ id: 's1' }, { id: 's2' }, { id: 's3' }, { id: 's4' }],
    (item) => `<div class="project-card" data-session-id="${item.id}"><span>${item.id}</span></div>`,
    (item) => item.id
  );
  assert.equal(c1.getAttribute('style'), 'width: 386px; left: 8px; top: 8px;');

  // Collapsing to 1 column clears masonry class and inline card positions
  mockGrid.clientWidth = 420;
  const singleRes = layoutCardGrid(mockGrid);
  assert.equal(singleRes.columnCount, 1);
  assert.equal(gridClasses.has('is-masonry'), false);
  assert.equal(c1.style.left, '');
  assert.equal(mockGrid.style.height, '');

  // layoutAllCardGrids counts laid-out grids
  mockGrid.clientWidth = 800;
  const laidOut = layoutAllCardGrids({ querySelectorAll: () => [mockGrid] });
  assert.equal(laidOut, 1);

  // Failure paths
  assert.throws(() => computeColumnCount(-1), {
    name: 'TypeError',
    message: /CRITICAL: contentWidth must be a non-negative finite number\./
  });
  assert.throws(() => computeColumnCount(500, { minColWidth: 0 }), {
    name: 'TypeError',
    message: /CRITICAL: opts\.minColWidth must be a positive finite number\./
  });
  assert.throws(() => computeGreedyMasonry(null, 2), {
    name: 'TypeError',
    message: /CRITICAL: items must be an Array\./
  });
  assert.throws(() => computeGreedyMasonry([{ id: '', height: 50 }], 2), {
    name: 'TypeError',
    message: /CRITICAL: items\[0\]\.id must be a non-empty string\./
  });
  assert.throws(() => layoutCardGrid(null), {
    name: 'TypeError',
    message: /CRITICAL: gridEl must be a valid DOM element with a style object\./
  });
  assert.throws(() => layoutAllCardGrids(null), {
    name: 'TypeError',
    message: /CRITICAL: doc must be a valid DOM Document with querySelectorAll\./
  });
});

test('R31 (#63) promptLaunchWorkerSession reuses launchId on "plugin unavailable" retry, sends previousLaunchId when inputs change, and logs launch diagnostics', async () => {
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      set,
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (set.has(c)) { set.delete(c); return false; }
          set.add(c); return true;
        }
        if (force) set.add(c); else set.delete(c);
        return Boolean(force);
      },
      contains: (c) => set.has(c)
    };
  };

  const overlayClasses = makeClassList(['hidden']);
  const errClasses = makeClassList(['hidden']);
  const cardClasses = makeClassList();
  const elements = {
    'modal-overlay': { classList: overlayClasses, querySelector: (sel) => (sel === '.modal-card' ? { classList: cardClasses } : null) },
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'btn-modal-confirm': { disabled: false, textContent: 'Confirm' },
    'btn-modal-cancel': { disabled: false },
    'launch-worker-error': { textContent: '', classList: errClasses },
    'inp-lw-rm': { value: 'R31' },
    'inp-lw-title': { value: 'Make Worker Launch Non-Blocking' },
    'inp-lw-mode': { value: 'plan' },
    'inp-lw-model': { value: 'gemini-4-carbon-medium' },
    'inp-lw-branch-strategy': { value: 'isolated_worktree', onchange: null },
    'grp-lw-custom-branch': { style: { display: 'none' } },
    'inp-lw-custom-branch': { value: '' },
    'inp-lw-instructions': { value: '' }
  };
  const fakeDoc = { getElementById: (id) => elements[id] || null };

  const preparePayloads = [];
  const loggedErrors = [];
  let startAttempts = 0;

  const confirmAction = promptLaunchWorkerSession({
    doc: fakeDoc,
    roadmap: [{ id: 'R31', title: 'Make Worker Launch Non-Blocking' }],
    availableModels: [{ id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' }],
    activeModelId: 'gemini-4-carbon-medium',
    preselectedMilestoneId: 'R31',
    preselectedTitle: 'Make Worker Launch Non-Blocking',
    escapeHtml: (s) => String(s),
    buildRoadmapOptions: () => '<option value="R31" selected>R31</option>',
    logger: {
      error: (msg, meta) => loggedErrors.push({ msg, meta })
    },
    apiCall: async (_url, _method, payload) => {
      preparePayloads.push({ ...payload });
      const assignedId = payload.launchId || (preparePayloads.length === 1 ? 'launch-id-001' : 'launch-id-002');
      return {
        launchId: assignedId,
        formattedTitle: `[R31][#63] ${payload.title}`,
        prompt: `/plan Start [R31] ${payload.title}\n[Execution Model Preference: ${payload.model}]`,
        worktree: { worktreePath: 'C:/repo/.solony/worktrees/r31', branchName: 'feat/r31', isLinkedWorktree: true },
        launchConfig: { milestoneId: payload.milestoneId, model: payload.model }
      };
    },
    startConversation: async () => {
      startAttempts += 1;
      if (startAttempts <= 2) {
        throw new Error('{"error":"plugin unavailable"}');
      }
      return { conversationId: 'conv-r31-recovered' };
    },
    onError: () => {},
    onCompleted: () => {}
  });

  // Attempt 1 fails with "plugin unavailable" in start-conversation stage
  await confirmAction();
  assert.equal(preparePayloads.length, 1);
  assert.equal(preparePayloads[0].launchId, undefined);
  assert.equal(elements['launch-worker-error'].textContent, 'plugin unavailable');
  assert.equal(loggedErrors.length, 1);
  assert.equal(loggedErrors[0].meta.stage, 'start-conversation');
  assert.equal(loggedErrors[0].meta.attempt, 1);
  assert.equal(loggedErrors[0].meta.launchId, 'launch-id-001');
  assert.equal(loggedErrors[0].meta.error, 'plugin unavailable');

  // Attempt 2 (unchanged inputs) sends launchId: 'launch-id-001' to reuse prepared worktree
  await confirmAction();
  assert.equal(preparePayloads.length, 2);
  assert.equal(preparePayloads[1].launchId, 'launch-id-001');
  assert.equal(preparePayloads[1].previousLaunchId, undefined);
  assert.equal(loggedErrors.length, 2);
  assert.equal(loggedErrors[1].meta.attempt, 2);

  // User changes model before Attempt 3 -> sends previousLaunchId: 'launch-id-001' instead of reusing
  elements['inp-lw-model'].value = 'gemini-4-carbon-high';
  await confirmAction();
  assert.equal(preparePayloads.length, 3);
  assert.equal(preparePayloads[2].launchId, undefined);
  assert.equal(preparePayloads[2].previousLaunchId, 'launch-id-001');
  assert.equal(overlayClasses.set.has('hidden'), true, 'modal closes on successful retry');

  // Failure path: invalid logger throws TypeError
  assert.throws(() => promptLaunchWorkerSession({
    doc: fakeDoc,
    roadmap: [],
    escapeHtml: (s) => s,
    buildRoadmapOptions: () => '',
    apiCall: async () => ({}),
    logger: { error: 'not-a-fn' }
  }), {
    name: 'TypeError',
    message: /CRITICAL: ctx\.logger must be an object with an error function when provided\./
  });
});

test('R38 (#73) SolonyCards.sortBoardCards - Happy Path & Failure Paths: sorts inactive 100% completed sessions below active sessions', () => {
  const completedNewer = {
    conversationId: 'ui-done-100',
    createdAt: '2026-11-10T12:00:00Z',
    isWorking: false,
    progress: { percent: 100 }
  };
  const activeWorking = {
    conversationId: 'ui-working',
    createdAt: '2026-11-10T09:00:00Z',
    isWorking: true,
    progress: { percent: 25, status: 'IN_PROGRESS' }
  };
  const active100 = {
    conversationId: 'ui-working-100',
    createdAt: '2026-11-10T10:00:00Z',
    isWorking: true,
    progress: { percent: 100, status: 'COMPLETED' }
  };
  const idleIncomplete = {
    conversationId: 'ui-idle-50',
    createdAt: '2026-11-10T08:00:00Z',
    isWorking: false,
    status: 'IN_PROGRESS',
    progress: { percent: 50 }
  };

  const manualSorted = sortBoardCards([completedNewer, idleIncomplete, activeWorking, active100], { sortMode: 'manual' });
  assert.deepEqual(
    manualSorted.map((s) => s.conversationId),
    ['ui-working-100', 'ui-working', 'ui-idle-50', 'ui-done-100']
  );

  const triageSorted = sortBoardCards([completedNewer, idleIncomplete, activeWorking], { sortMode: 'triage' });
  assert.deepEqual(
    triageSorted.map((s) => s.conversationId),
    ['ui-working', 'ui-idle-50', 'ui-done-100']
  );

  assert.throws(() => sortBoardCards(null), {
    name: 'TypeError',
    message: /CRITICAL: cards must be an Array\./
  });
  assert.throws(() => sortBoardCards([], { sortMode: 'bogus' }), {
    name: 'TypeError',
    message: /CRITICAL: sortMode must be one of:/
  });
});

test('Persist Collapsed / Expanded Workspace State in Program Portfolio View (R39 / #77) - Happy Path & Failure Paths', () => {
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); }
  };

  // Happy Path 1: defaults to empty sets when storage is null or empty
  const emptyFromNull = resolveInitialWorkspaceCollapseState(null);
  assert.equal(emptyFromNull.collapsedWorkspaceIds instanceof Set, true);
  assert.equal(emptyFromNull.expandedIdleWorkspaceIds instanceof Set, true);
  assert.equal(emptyFromNull.collapsedWorkspaceIds.size, 0);
  assert.equal(emptyFromNull.expandedIdleWorkspaceIds.size, 0);

  const emptyFromStore = resolveInitialWorkspaceCollapseState(mockStorage);
  assert.equal(emptyFromStore.collapsedWorkspaceIds.size, 0);
  assert.equal(emptyFromStore.expandedIdleWorkspaceIds.size, 0);

  // Happy Path 2: persists collapsed active and expanded idle workspace IDs and restores them
  const collapsedWorkspaceIds = new Set(['solony', '  other-ws  ', '']);
  const expandedIdleWorkspaceIds = new Set(['idle-ws-1']);
  persistWorkspaceCollapseState(mockStorage, { collapsedWorkspaceIds, expandedIdleWorkspaceIds });

  const restored = resolveInitialWorkspaceCollapseState(mockStorage);
  assert.deepEqual(Array.from(restored.collapsedWorkspaceIds), ['solony', 'other-ws']);
  assert.deepEqual(Array.from(restored.expandedIdleWorkspaceIds), ['idle-ws-1']);

  // Happy Path 3: renders Program Portfolio section using restored collapse state
  const html = renderProgramPortfolioPanel({
    mode: 'PROGRAM',
    program: { name: 'Main Portfolio' },
    workspaces: [
      {
        workspaceId: 'solony',
        reachable: true,
        board: {
          workspace: { workspaceId: 'solony', name: 'Solony' },
          clusters: [],
          atomicProjects: [{ conversationId: 'c1', title: 'Task 1', progress: { percent: 50 }, isWorking: true }]
        }
      },
      {
        workspaceId: 'idle-ws-1',
        reachable: true,
        board: {
          workspace: { workspaceId: 'idle-ws-1', name: 'Idle WS' },
          clusters: [],
          atomicProjects: []
        }
      }
    ]
  }, restored);
  assert.match(html, /class="program-ws-section is-collapsed is-working" data-program-ws-section="solony"/);
  assert.match(html, /data-toggle-ws-collapse="idle-ws-1"[^>]*aria-expanded="true"/);

  // Happy Path 4: malformed JSON in storage degrades gracefully to empty sets
  mockStorage.setItem('solony.programCollapsedWorkspaceIds', '{not-json');
  mockStorage.setItem('solony.programExpandedIdleWorkspaceIds', JSON.stringify({ not: 'an-array' }));
  const recovered = resolveInitialWorkspaceCollapseState(mockStorage);
  assert.equal(recovered.collapsedWorkspaceIds.size, 0);
  assert.equal(recovered.expandedIdleWorkspaceIds.size, 0);

  // Failure Path 1: invalid storage argument throws TypeError
  assert.throws(() => resolveInitialWorkspaceCollapseState({}), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object with getItem\(key\)\./
  });
  assert.throws(() => persistWorkspaceCollapseState({}, {
    collapsedWorkspaceIds: new Set(),
    expandedIdleWorkspaceIds: new Set()
  }), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object with setItem\(key, value\)\./
  });

  // Failure Path 2: invalid collapseState payload throws TypeError
  assert.throws(() => persistWorkspaceCollapseState(mockStorage, null), {
    name: 'TypeError',
    message: /CRITICAL: collapseState must be a non-null plain object\./
  });
  assert.throws(() => persistWorkspaceCollapseState(mockStorage, {
    collapsedWorkspaceIds: ['solony'],
    expandedIdleWorkspaceIds: new Set()
  }), {
    name: 'TypeError',
    message: /CRITICAL: collapseState\.collapsedWorkspaceIds must be a Set\./
  });
  assert.throws(() => persistWorkspaceCollapseState(mockStorage, {
    collapsedWorkspaceIds: new Set(),
    expandedIdleWorkspaceIds: null
  }), {
    name: 'TypeError',
    message: /CRITICAL: collapseState\.expandedIdleWorkspaceIds must be a Set\./
  });
});

test('R37.1 (#76) Archive wrap-up progress: current step only, animated spinner, and progress-% color matching', () => {
  const formatted = resolveArchiveProgressNarrative({
    conversationId: 'conv-r37-wrap',
    archiveWrapUp: {
      active: true,
      currentStepIndex: 4,
      totalSteps: 6,
      currentLabel: 'Merging branch into main…',
      completedSteps: ['Committed changes', 'Pruned worktree']
    }
  });
  assert.equal(formatted.tone, 'archiving');
  assert.equal(formatted.text, '4/6 - Merging branch into main…');
  assert.doesNotMatch(formatted.text, /⏳|Wrap-up|✓|Committed changes/);

  const html = renderSessionCard(
    {
      conversationId: 'conv-r37-wrap',
      title: '[R37] Wrap-up Card',
      progress: { percent: 100, status: 'COMPLETED' },
      archiveWrapUp: {
        active: true,
        currentStepIndex: 4,
        totalSteps: 6,
        currentLabel: 'Merging branch into main…',
        completedSteps: ['Committed changes']
      }
    },
    false,
    {}
  );
  assert.match(html, /class="card-narrative is-archiving-progress" data-progress-tone="completed"/);
  assert.match(html, /class="archive-progress-spinner"/);
  assert.match(html, /class="archive-progress-spinner-svg"/);
  assert.match(html, /4\/6 - Merging branch into main…/);
  assert.doesNotMatch(html, /⏳/);

  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(css, /@keyframes solony-archive-spin/);
  assert.match(css, /\.archive-progress-spinner-svg\s*\{[^}]*animation:\s*solony-archive-spin/);
  assert.match(css, /\.card-narrative\.is-archiving-progress\s*\{\s*color:\s*var\(--sol-accent\);/s);
  assert.match(css, /\.project-card\.is-archiving:not\(\.is-stalled\)\s+\.card-inline-progress\s+\.card-progress-pct[\s\S]*?color:\s*var\(--sol-accent\);/);
});

test('R37.2 (#72) Worker Card Minimize / Maximize: overflow toggle, persistence, and CSS collapse rules - Happy Path & Failure Paths', () => {
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v))
  };

  assert.equal(resolveInitialMinimizedCardIds(null).size, 0);
  assert.equal(resolveInitialMinimizedCardIds(mockStorage).size, 0);

  const minimized = new Set(['conv-min-1', '  conv-min-2  ', '']);
  persistMinimizedCardIds(mockStorage, minimized);
  const restored = resolveInitialMinimizedCardIds(mockStorage);
  assert.deepEqual(Array.from(restored), ['conv-min-1', 'conv-min-2']);

  const sess = {
    conversationId: 'conv-min-1',
    title: '[R37] Minimizable Worker',
    progress: { percent: 100, reason: 'All tests passing.' },
    git: { branch: 'feat/r37', uncommittedFiles: 0 }
  };

  const expandedHtml = renderSessionCard(sess, false, { minimizedCardIds: new Set() });
  assert.doesNotMatch(expandedHtml, /class="project-card session-card[^"]*is-minimized/);
  assert.match(expandedHtml, /data-minimized="false"/);
  assert.match(expandedHtml, /data-toggle-minimize-card="conv-min-1"[^>]*>[\s\S]*?<span>Minimize card<\/span>/);

  const minimizedHtml = renderSessionCard(sess, false, { minimizedCardIds: restored });
  assert.match(minimizedHtml, /class="project-card session-card[^"]*is-minimized/);
  assert.match(minimizedHtml, /data-minimized="true"/);
  assert.match(minimizedHtml, /data-toggle-minimize-card="conv-min-1"[^>]*>[\s\S]*?<span>Maximize card<\/span>/);

  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(css, /\.project-card\.is-minimized\s+\.card-narrative[\s\S]*?\.project-card\.is-minimized\s+\.card-footer\s*\{\s*display:\s*none;/);

  // Corrupted JSON recovers cleanly
  mockStorage.setItem('solony.minimizedCardIds', '{bad-json');
  assert.equal(resolveInitialMinimizedCardIds(mockStorage).size, 0);

  // Failure Path 1: invalid storage object
  assert.throws(() => resolveInitialMinimizedCardIds({}), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object with getItem\(key\)\./
  });
  assert.throws(() => persistMinimizedCardIds({}, new Set()), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object with setItem\(key, value\)\./
  });

  // Failure Path 2: non-Set minimizedCardIds
  assert.throws(() => persistMinimizedCardIds(mockStorage, ['conv-min-1']), {
    name: 'TypeError',
    message: /CRITICAL: minimizedCardIds must be a Set\./
  });
});

test('R37.3 (#79) Progress Bar Hover Tooltip: shows AI model label and falls back cleanly - Happy Path & Failure Paths', () => {
  const catalog = [
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
    { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' }
  ];

  assert.equal(formatModelDisplayLabel('gemini-4-carbon-medium', catalog), 'Gemini 4 Carbon (Medium)');
  assert.equal(formatModelDisplayLabel('gemini-4-neon-medium', catalog), 'Gemini 4 Neon (Medium)');
  assert.equal(formatModelDisplayLabel('default', catalog), '');
  assert.equal(formatModelDisplayLabel(null, catalog), '');

  const withModel = {
    conversationId: 'conv-model-1',
    title: '[R37] Model Tooltip Card',
    model: 'gemini-4-carbon-medium',
    progress: { percent: 20, reason: 'Working on implementation.' }
  };
  assert.equal(
    resolveProgressBarTooltip(withModel, { availableModels: catalog }),
    'Model: Gemini 4 Carbon (Medium) • 20% complete'
  );

  const withExplicitLabel = {
    conversationId: 'conv-model-2',
    model: 'gemini-4-neon-medium',
    modelLabel: 'Gemini 4 Neon (Medium)',
    progress: { percent: 85 }
  };
  assert.equal(
    resolveProgressBarTooltip(withExplicitLabel),
    'Model: Gemini 4 Neon (Medium) • 85% complete'
  );

  const withoutModel = {
    conversationId: 'conv-model-3',
    progress: { percent: 45, reason: 'Investigating issue.' }
  };
  assert.equal(resolveProgressBarTooltip(withoutModel), '45% complete');

  const cardHtml = renderSessionCard(withModel, false, { availableModels: catalog });
  assert.match(cardHtml, /class="card-inline-progress[^"]*"[^>]*title="Model: Gemini 4 Carbon \(Medium\) • 20% complete"/);
  assert.match(cardHtml, /class="card-narrative" title="Working on implementation\."/);

  // Failure Paths
  assert.throws(() => formatModelDisplayLabel(123), {
    name: 'TypeError',
    message: /CRITICAL: modelId must be a string, null, or undefined\./
  });
  assert.throws(() => formatModelDisplayLabel('gemini-4-carbon-medium', 'not-array'), {
    name: 'TypeError',
    message: /CRITICAL: availableModels must be an Array when provided\./
  });
  assert.throws(() => resolveProgressBarTooltip(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => resolveProgressBarTooltip(withModel, { availableModels: {} }), {
    name: 'TypeError',
    message: /CRITICAL: options\.availableModels must be an Array when provided\./
  });
});

test('R43 (#82) Remove unused worker session clustering UI and backend routes - Happy Path & Failure Paths', () => {
  assert.equal(globalThis.SolonyCards.renderClusterCard, undefined);
  assert.equal(globalThis.SolonyModals.buildClusterForm, undefined);
  assert.equal(globalThis.SolonyModals.promptCreateCluster, undefined);
  assert.equal(globalThis.SolonyModals.promptEditCluster, undefined);

  const workersHtml = renderWorkspaceTabPanel({
    workspace: { name: 'Solony', roadmapFile: '.solony/ROADMAP.md', roadmap: [] },
    atomicProjects: [{ conversationId: 'r43-1', title: 'Clean worker', progress: { percent: 40 } }],
    scratchSessions: []
  }, { activeTab: 'workers', scratchExpanded: true });
  assert.doesNotMatch(workersHtml, /btn-new-cluster|\+ Cluster|cluster-dropzone|bundled-mini-card|data-cluster-card/);

  const serverSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8');
  assert.doesNotMatch(serverSrc, /\/api\/bundle|\/api\/unbundle|\/api\/cluster-deliverable|bundleSessionsToCluster|unbundleSession|upsertClusterDeliverable/);
  assert.match(serverSrc, /CRITICAL: targetTier must be ATOMIC or SCRATCH\./);

  const cssSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.doesNotMatch(cssSrc, /\.cluster-dropzone|\.bundled-mini-card|\.badge-purple/);

  // Failure Paths
  assert.throws(() => reconcileWorkersBoard({ getElementById: () => null }, {}, {}), {
    name: 'TypeError',
    message: /CRITICAL: renderers must contain a renderSessionCard function\./
  });
  assert.throws(() => formatWorkspaceWorkerBadge(-1), {
    name: 'TypeError',
    message: /CRITICAL: workerCount must be a non-negative integer\./
  });
});

test('R46 (#84) Launch Worker Session issue-preselected AI model badge, highlight, and override/reset - Happy Path & Failure Paths', () => {
  const models = [
    { id: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' }
  ];
  const issues = [
    { number: 83, title: 'Align Modal', state: 'OPEN', labels: ['model:hydrogen'] },
    { number: 85, title: 'Persist State', state: 'OPEN', labels: [] },
    { number: 84, title: 'Model Badge', state: 'OPEN', labels: ['model:carbon'] }
  ];

  // 1. Helper unit checks (preselected, overridden, none)
  const details = resolveRecommendedModelDetailsForIssues(issues, ['#83'], models);
  assert.deepEqual(details, {
    sourceKind: 'issue',
    issueId: '#83',
    tag: 'hydrogen',
    modelId: 'gemini-4-hydrogen-medium',
    modelLabel: 'Gemini 4 Hydrogen (Medium)'
  });
  const preselectedBadge = computeModelRecommendationBadgeState(details, 'gemini-4-hydrogen-medium');
  assert.equal(preselectedBadge.mode, 'preselected');
  assert.equal(preselectedBadge.isPreselected, true);
  assert.equal(preselectedBadge.text, '⊙ From #83');
  assert.equal(preselectedBadge.tooltip, 'Preselected from #83 label model:hydrogen');

  const overriddenBadge = computeModelRecommendationBadgeState(details, 'gemini-4-carbon-medium');
  assert.equal(overriddenBadge.mode, 'overridden');
  assert.equal(overriddenBadge.isOverridden, true);
  assert.equal(overriddenBadge.text, '#83 recommends Gemini 4 Hydrogen (Medium)');

  const emptyBadge = computeModelRecommendationBadgeState(null, 'gemini-4-argon-medium');
  assert.equal(emptyBadge.mode, 'none');
  assert.equal(emptyBadge.text, '');
  assert.match(emptyBadge.className, /\bhidden\b/);

  // 2. buildLaunchWorkerForm renders badge & select highlight when recommendedModel matches, and hides when untagged
  const taggedHtml = buildLaunchWorkerForm({
    title: 'Modal Polish',
    issues: ['#83'],
    issueCatalog: issues,
    availableModels: models,
    activeModelId: 'gemini-4-argon-medium'
  });
  assert.match(taggedHtml, /id="lw-model-badge" class="lw-model-badge is-preselected" title="Preselected from #83 label model:hydrogen">⊙ From #83<\/span>/);
  assert.match(taggedHtml, /id="inp-lw-model"[^>]*class="is-model-preselected"/);
  assert.match(taggedHtml, /id="btn-lw-model-trigger" class="sol-model-combobox-trigger is-model-preselected"/);

  const untaggedHtml = buildLaunchWorkerForm({
    title: 'Untagged',
    issues: ['#85'],
    issueCatalog: issues,
    availableModels: models,
    activeModelId: 'gemini-4-argon-medium'
  });
  assert.match(untaggedHtml, /id="lw-model-badge" class="lw-model-badge hidden"/);
  assert.doesNotMatch(untaggedHtml, /id="inp-lw-model"[^>]*class="is-model-preselected"/);
  assert.doesNotMatch(untaggedHtml, /id="btn-lw-model-trigger" class="sol-model-combobox-trigger is-model-preselected"/);

  // 3. promptLaunchWorkerSession interactive lifecycle: preselected -> manual override -> click reset -> remove chip
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...cls) => cls.forEach((c) => set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c)
    };
  };
  const createInteractiveDoc = () => {
    const elements = new Map();
    const registerDynamicContainer = (el) => {
      let htmlState = '';
      let childButtons = [];
      Object.defineProperty(el, 'innerHTML', {
        get: () => htmlState,
        set: (nextHtml) => {
          htmlState = String(nextHtml || '');
          childButtons = [];
          for (const m of htmlState.matchAll(/<button[^>]*data-chip-remove="([^"]+)"[^>]*>/g)) {
            const val = m[1];
            childButtons.push({ attr: 'data-chip-remove', val, onclick: null, getAttribute: (n) => (n === 'data-chip-remove' ? val : null) });
          }
          for (const m of htmlState.matchAll(/<button[^>]*data-picker-option="([^"]+)"[^>]*>/g)) {
            const val = m[1];
            childButtons.push({ attr: 'data-picker-option', val, onclick: null, onmousedown: null, getAttribute: (n) => (n === 'data-picker-option' ? val : null) });
          }
        }
      });
      el.querySelectorAll = (sel) => {
        if (sel === '[data-chip-remove]') return childButtons.filter((b) => b.attr === 'data-chip-remove');
        if (sel === '[data-picker-option]') return childButtons.filter((b) => b.attr === 'data-picker-option');
        return [];
      };
      return el;
    };
    const bodyEl = {};
    let bodyHtml = '';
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
            const closeIdx = bodyHtml.indexOf('</select>', m.index);
            const inner = closeIdx > m.index ? bodyHtml.slice(m.index, closeIdx) : '';
            const selOpt = inner.match(/<option[^>]*value="([^"]*)"[^>]*\bselected\b/i)
              || inner.match(/<option[^>]*value="([^"]*)"/i);
            if (selOpt) initialVal = selOpt[1];
          }
          const el = {
            id,
            value: initialVal,
            textContent: '',
            title: '',
            style: { display: '' },
            classList: makeClassList(clsList),
            attrs: {},
            setAttribute: function (k, v) { this.attrs[k] = String(v); },
            removeAttribute: function (k) { delete this.attrs[k]; },
            focus: () => {},
            onclick: null,
            onkeydown: null,
            onchange: null
          };
          if (id.startsWith('chips-') || id.startsWith('dropdown-') || id === 'lw-git-strategy-icon') {
            registerDynamicContainer(el);
          }
          if (id.startsWith('picker-')) {
            el.contains = () => true;
          }
          elements.set(id, el);
        }
      }
    });
    elements.set('modal-card', { classList: makeClassList(['modal-card']) });
    elements.set('modal-overlay', { classList: makeClassList(['modal-overlay', 'hidden']) });
    elements.set('modal-title', { textContent: '' });
    elements.set('modal-body', bodyEl);
    elements.set('modal-confirm', { disabled: false, textContent: 'Confirm' });
    elements.set('modal-cancel', { disabled: false });
    return {
      getElementById: (id) => elements.get(id) || null,
      querySelector: () => ({ focus: () => {} }),
      addEventListener: () => {},
      removeEventListener: () => {}
    };
  };

  const doc = createInteractiveDoc();
  const confirm = promptLaunchWorkerSession({
    doc,
    issues,
    availableModels: models,
    activeModelId: 'gemini-4-argon-medium',
    preselectedIssues: ['#83'],
    preselectedTitle: 'Align Modal',
    apiCall: async () => ({ formattedTitle: 'T', prompt: 'P' }),
    startConversation: async () => ({ conversationId: 'conv-1' }),
    onCompleted: () => {}
  });

  const modelSelect = doc.getElementById('inp-lw-model');
  const badgeEl = doc.getElementById('lw-model-badge');
  assert.equal(modelSelect.value, 'gemini-4-hydrogen-medium');
  assert.equal(modelSelect.classList.contains('is-model-preselected'), true);
  assert.equal(badgeEl.classList.contains('is-preselected'), true);
  assert.equal(badgeEl.classList.contains('hidden'), false);
  assert.equal(badgeEl.textContent, '⊙ From #83');
  assert.equal(badgeEl.title, 'Preselected from #83 label model:hydrogen');

  // User overrides dropdown to Carbon -> badge becomes muted override indicator, highlight removed
  modelSelect.value = 'gemini-4-carbon-medium';
  modelSelect.onchange();
  assert.equal(modelSelect.classList.contains('is-model-preselected'), false);
  assert.equal(badgeEl.classList.contains('is-overridden'), true);
  assert.equal(badgeEl.classList.contains('is-preselected'), false);
  assert.equal(badgeEl.textContent, '#83 recommends Gemini 4 Hydrogen (Medium)');
  assert.equal(typeof badgeEl.onclick, 'function');

  // Clicking override badge re-applies Hydrogen and restores preselected highlight
  badgeEl.onclick();
  assert.equal(modelSelect.value, 'gemini-4-hydrogen-medium');
  assert.equal(modelSelect.classList.contains('is-model-preselected'), true);
  assert.equal(badgeEl.classList.contains('is-preselected'), true);
  assert.equal(badgeEl.textContent, '⊙ From #83');

  // Switching issue chip to #84 (model:carbon) updates badge & model
  confirm.pickers.issues.setSelected(['#84']);
  assert.equal(modelSelect.value, 'gemini-4-carbon-medium');
  assert.equal(badgeEl.textContent, '⊙ From #84');
  assert.equal(badgeEl.title, 'Preselected from #84 label model:carbon');

  // Removing issue chips clears badge and highlight
  confirm.pickers.issues.setSelected([]);
  assert.equal(modelSelect.value, 'gemini-4-argon-medium');
  assert.equal(modelSelect.classList.contains('is-model-preselected'), false);
  assert.equal(badgeEl.classList.contains('hidden'), true);
  assert.equal(badgeEl.textContent, '');

  // 4. Failure Paths (strict input validation)
  assert.throws(() => resolveRecommendedModelDetailsForIssues(/** @type {any} */ ('bad'), ['#83']), {
    name: 'TypeError',
    message: /CRITICAL: issuesOrCatalog must be an Array\./
  });
  assert.throws(() => resolveRecommendedModelDetailsForIssues([], /** @type {any} */ ('#83')), {
    name: 'TypeError',
    message: /CRITICAL: issueRefs must be an Array\./
  });
  assert.throws(() => computeModelRecommendationBadgeState(/** @type {any} */ ('bad'), 'gemini-4-argon-medium'), {
    name: 'TypeError',
    message: /CRITICAL: recommendedInfo must be an object or null\./
  });
  assert.throws(() => computeModelRecommendationBadgeState(null, /** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: currentModelId must be a string when provided\./
  });
});

test('R45 (#85) Persist Minimized / Maximized Worker Card State via Backend State - Happy Path & Failure Paths', () => {
  // Happy Path 1: syncs WORKSPACE mode state into minimizedCardIds Set across sidecar restarts
  const minSet = new Set(['stale-archived-id', 'in-flight-id']);
  const pendingSet = new Set(['in-flight-id']);
  syncMinimizedCardIdsFromState({
    mode: 'WORKSPACE',
    atomicProjects: [
      { conversationId: 'ws-a1', isMinimized: true },
      { conversationId: 'ws-a2', isMinimized: false },
      { conversationId: 'in-flight-id', isMinimized: false }
    ],
    scratchSessions: [
      { conversationId: 'ws-s1', isMinimized: true }
    ]
  }, minSet, pendingSet);
  assert.equal(minSet.has('ws-a1'), true);
  assert.equal(minSet.has('ws-a2'), false);
  assert.equal(minSet.has('ws-s1'), true);
  assert.equal(minSet.has('in-flight-id'), true); // preserved while pending
  assert.equal(minSet.has('stale-archived-id'), false); // pruned when absent

  // Happy Path 2: syncs PROGRAM mode state across multiple enrolled workspaces
  const progSet = new Set();
  syncMinimizedCardIdsFromState({
    mode: 'PROGRAM',
    workspaces: [
      {
        board: {
          atomicProjects: [{ conversationId: 'p-1', isMinimized: true }],
          scratchSessions: []
        }
      },
      {
        board: {
          atomicProjects: [],
          scratchSessions: [{ conversationId: 'p-2', isMinimized: true }]
        }
      }
    ]
  }, progSet);
  assert.deepEqual(Array.from(progSet), ['p-1', 'p-2']);

  // Happy Path 3: renderSessionCard honors s.isMinimized even when minimizedCardIds is omitted
  const backendMinimizedHtml = renderSessionCard({
    conversationId: 'ws-a1',
    title: '[R45] Backend Minimized',
    isMinimized: true,
    progress: { percent: 50, reason: 'Testing' },
    git: { branch: 'feat/r45', uncommittedFiles: 0 }
  }, false, {});
  assert.match(backendMinimizedHtml, /class="project-card session-card[^"]*is-minimized/);
  assert.match(backendMinimizedHtml, /data-minimized="true"/);

  // Happy Path 4: server.mjs forwards isMinimized in /api/session-update and app.js persists via /api/session-update
  const serverSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8');
  assert.match(serverSrc, /data\.isMinimized !== undefined \? \{ isMinimized: data\.isMinimized \} : \{\}/);
  const appSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');
  assert.match(appSrc, /scopedApiCall\('\/api\/session-update', 'POST', \{\s*conversationId: cardId,\s*isMinimized: nextMinimized\s*\}\)/);

  // Failure Path 1: invalid state throws TypeError
  assert.throws(() => syncMinimizedCardIdsFromState(null, new Set()), {
    name: 'TypeError',
    message: /CRITICAL: state must be a non-null plain object\./
  });

  // Failure Path 2: non-Set minimizedCardIds or pendingIds throws TypeError
  assert.throws(() => syncMinimizedCardIdsFromState({}, []), {
    name: 'TypeError',
    message: /CRITICAL: minimizedCardIds must be a Set\./
  });
  assert.throws(() => syncMinimizedCardIdsFromState({}, new Set(), 'bad'), {
    name: 'TypeError',
    message: /CRITICAL: pendingIds must be null, undefined, or a Set\./
  });
});


test('R50 (#90) AI sparkle icon and recommended model tooltip - Happy Path & Failure Paths', () => {
  const models = [
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
    { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' }
  ];

  assert.equal(resolveRecommendedModelTooltip('hydrogen', models), 'Recommended model: Gemini 4 Hydrogen (Medium)');
  assert.equal(resolveRecommendedModelTooltip('custom-tag', []), 'Recommended model: custom-tag');
  assert.equal(resolveRecommendedModelTooltip(null, models), '');

  const iconHtml = renderRecommendedModelIcon('hydrogen', models);
  assert.match(iconHtml, /class="roadmap-model-icon"/);
  assert.match(iconHtml, /class="meta-icon ai-model-icon"/);
  assert.match(iconHtml, /title="Recommended model: Gemini 4 Hydrogen \(Medium\)"/);
  assert.equal(renderRecommendedModelIcon(null, models), '');

  assert.throws(() => resolveRecommendedModelTooltip(123, models), {
    name: 'TypeError',
    message: /CRITICAL: recommendedModel must be a string, null, or undefined\./
  });
  assert.throws(() => resolveRecommendedModelTooltip('hydrogen', 'not-an-array'), {
    name: 'TypeError',
    message: /CRITICAL: availableModels must be an Array when provided\./
  });
});

test('R53 (#93, #94, #95) Git Popover Conflict Lock, Resolving Status Banner/Narrative, and Active-Worker Archive Menu Guard - Happy Path & Failure Paths', () => {
  // 1. #93 & #94: While resolvingMergeConflict is active (and isWorking is true), Git popover displays resolving banner
  //    and disables Ask Worker to Resolve & Merge, Merge into main, Commit changes, Push, Prune, and Retry wrap-up.
  const resolvingAheadSess = {
    conversationId: 'sess-r53-ahead',
    title: '[R53][#93][#94] Resolving Ahead Branch',
    roadmapItemId: 'R53',
    issue: '#93',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/r53',
    isWorking: true,
    resolvingMergeConflict: true,
    progress: { percent: 90, status: 'IN_PROGRESS', reason: MERGE_CONFLICT_RESOLVING_TEXT },
    archiveWrapUp: {
      active: false,
      status: 'RESOLVING_CONFLICT',
      failedStepId: 'merge',
      error: null,
      message: MERGE_CONFLICT_RESOLVING_TEXT
    },
    git: {
      branch: 'feat/r53',
      uncommittedFiles: 0,
      aheadCount: 2,
      isMerged: false,
      hasMergeConflict: true,
      conflictFiles: ['sidecars/solony-panel/ui/cards.js']
    }
  };
  assert.equal(isSessionResolvingMergeConflict(resolvingAheadSess), true);

  const resolvingCardHtml = renderSessionCard(resolvingAheadSess, false, { openGitDropdownId: 'sess-r53-ahead' });
  // Card is active working (NOT red stalled/archive-error) and narrative shows resolving message with spinner
  assert.match(resolvingCardHtml, /data-status-tone="working"/);
  assert.doesNotMatch(resolvingCardHtml, /data-status-tone="stalled"|is-archive-error/);
  assert.match(resolvingCardHtml, /class="card-narrative is-archiving-progress is-resolving-conflict"/);
  assert.match(resolvingCardHtml, /Merge conflict detected — worker is resolving it now…/);
  // Git popover shows resolving status banner and disables Ask Worker to Resolve & Merge + Merge into main
  assert.match(resolvingCardHtml, /data-git-resolving-banner="sess-r53-ahead"[^>]*>.*Merge conflict detected — worker is resolving it now…/s);
  assert.match(resolvingCardHtml, /data-resolve-conflict="sess-r53-ahead" disabled title="Worker is resolving merge conflict with main…"/);
  assert.match(resolvingCardHtml, /data-merge-branch="sess-r53-ahead" disabled title="Worker is resolving merge conflict with main…"/);
  // Retry wrap-up button is disabled while resolving
  assert.match(resolvingCardHtml, /data-retry-archive="sess-r53-ahead" disabled title="Worker is resolving merge conflict with main…"/);

  // Dirty + base-branch push + merged prune buttons also render disabled when resolvingMergeConflict is active
  const dirtyMainHtml = renderGitStatusChip(
    {
      conversationId: 'sess-r53-dirty-main',
      isWorking: true,
      resolvingMergeConflict: true,
      git: { branch: 'main', uncommittedFiles: 2, aheadCount: 1, unpushedCommits: 1, isMerged: false }
    },
    { isOpen: true }
  );
  assert.match(dirtyMainHtml, /data-commit-msg-input="sess-r53-dirty-main"[^>]*disabled/);
  assert.match(dirtyMainHtml, /data-commit-changes="sess-r53-dirty-main" disabled title="Worker is resolving merge conflict with main…"/);
  assert.match(dirtyMainHtml, /data-push-branch="sess-r53-dirty-main" disabled title="Worker is resolving merge conflict with main…"/);

  const mergedPruneHtml = renderGitStatusChip(
    {
      conversationId: 'sess-r53-prune',
      isLinkedWorktree: true,
      isWorking: true,
      resolvingMergeConflict: true,
      git: { branch: 'feat/r53', uncommittedFiles: 0, aheadCount: 0, isMerged: true }
    },
    { isOpen: true }
  );
  assert.match(mergedPruneHtml, /data-cleanup-worktree="sess-r53-prune" disabled title="Worker is resolving merge conflict with main…"/);

  // 2. Once worker completes (isWorking: false, resolvingMergeConflict: false), Git actions and Retry wrap-up unlock cleanly
  const resolvedSess = {
    ...resolvingAheadSess,
    isWorking: false,
    resolvingMergeConflict: false,
    status: 'COMPLETED',
    progress: {
      percent: 100,
      status: 'COMPLETED',
      reason: 'Merge conflict resolved with main, tests passing, and branch committed.'
    },
    archiveWrapUp: {
      active: false,
      status: 'CONFLICT_RESOLVED',
      failedStepId: 'merge',
      error: null,
      message: 'Merge conflict resolved — ready to retry wrap-up.'
    },
    git: {
      branch: 'feat/r53',
      uncommittedFiles: 0,
      aheadCount: 3,
      isMerged: false,
      hasMergeConflict: false,
      conflictFiles: []
    }
  };
  assert.equal(isSessionResolvingMergeConflict(resolvedSess), false);
  const resolvedCardHtml = renderSessionCard(resolvedSess, false, { openGitDropdownId: 'sess-r53-ahead' });
  assert.equal(GIT_RESOLVING_LOCK_TOOLTIP, 'Worker is resolving merge conflict with main…');
  assert.doesNotMatch(resolvedCardHtml, /data-git-resolving-banner/);
  assert.match(resolvedCardHtml, /data-merge-branch="sess-r53-ahead">Merge into main \(3 commits\)<\/button>/);
  assert.match(resolvedCardHtml, /Merge conflict resolved with main, tests passing, and branch committed\./);
  assert.match(resolvedCardHtml, /data-retry-archive="sess-r53-ahead" title="Merge conflict resolved — retry wrap-up">Retry wrap-up<\/button>/);

  // 3. #95: [data-archive-session] ('Archive / Close session') is disabled & grayed out with tooltip when isWorking: true (or resolvingMergeConflict: true), and enabled when isWorking: false
  const workingCardHtml = renderSessionCard(
    {
      conversationId: 'sess-r53-working',
      title: '[R53][#95] Active Worker',
      isWorking: true,
      progress: { percent: 45, status: 'IN_PROGRESS', reason: 'Running test suite' },
      git: { branch: 'feat/r53', uncommittedFiles: 0 }
    },
    false,
    { openOverflowMenuId: 'sess:sess-r53-working' }
  );
  assert.match(
    workingCardHtml,
    new RegExp(`class="overflow-menu-item is-disabled" role="menuitem" data-archive-session="sess-r53-working" disabled aria-disabled="true" title="${ARCHIVE_ACTIVE_WORKER_TOOLTIP}"><span>Archive \\/ Close session<\\/span>`)
  );

  const idleConflictLockedHtml = renderSessionCard(
    {
      conversationId: 'sess-r53-conflict-only',
      title: '[R53][#95] Resolving Flag Guard',
      isWorking: false,
      resolvingMergeConflict: true,
      progress: { percent: 80, status: 'IN_PROGRESS' },
      git: { branch: 'feat/r53', uncommittedFiles: 0 }
    },
    false,
    { openOverflowMenuId: 'sess:sess-r53-conflict-only' }
  );
  assert.match(
    idleConflictLockedHtml,
    /class="overflow-menu-item is-disabled" role="menuitem" data-archive-session="sess-r53-conflict-only" disabled aria-disabled="true"/
  );

  const idleCardHtml = renderSessionCard(
    {
      conversationId: 'sess-r53-idle',
      title: '[R53][#95] Idle Worker',
      isWorking: false,
      resolvingMergeConflict: false,
      progress: { percent: 100, status: 'COMPLETED', reason: 'Done' },
      git: { branch: 'feat/r53', uncommittedFiles: 0 }
    },
    false,
    { openOverflowMenuId: 'sess:sess-r53-idle' }
  );
  assert.match(
    idleCardHtml,
    /<button type="button" class="overflow-menu-item" role="menuitem" data-archive-session="sess-r53-idle"><span>Archive \/ Close session<\/span><\/button>/
  );

  // Verify app.js click guards & styles.css disabled / resolving banner rules
  const appJs = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');
  assert.match(appJs, /function isElementDisabled\(el\)/);
  assert.match(appJs, /function isGitLockedForSession\(convId\)/);
  assert.match(appJs, /querySelectorAll\('\[data-archive-session\]'\)[\s\S]*if \(isElementDisabled\(btn\)\) return;/);
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(stylesCss, /\.overflow-menu-item:disabled,\s*\.overflow-menu-item\.is-disabled\s*\{/);
  assert.match(stylesCss, /\.git-dropdown-resolving\s*\{/);

  // 4. Failure Paths 1 & 2: strict input validation on isSessionResolvingMergeConflict & renderGitStatusChip options.isResolvingConflict
  assert.throws(() => isSessionResolvingMergeConflict(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => isSessionResolvingMergeConflict(/** @type {any} */ (['bad'])), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => renderGitStatusChip({ conversationId: 'c1', git: { branch: 'main' } }, /** @type {any} */ ({ isResolvingConflict: 'yes' })), {
    name: 'TypeError',
    message: /CRITICAL: options\.isResolvingConflict must be a boolean when provided\./
  });
});

test('R54 (#96) Animated AI sparkle icon and smooth bar shimmer for active workers - Happy Path & Failure Paths', () => {
  const { syncBlinkPhase } = globalThis.SolonyReconciler;
  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');

  // Happy Path 1: Active workers at 0%, 45%, and 100% render animated AI sparkle next to % and .is-active without blinking dot
  for (const [percent, status] of [[0, 'IN_PROGRESS'], [45, 'IN_PROGRESS'], [100, 'COMPLETED']]) {
    const html = renderSessionCard({
      conversationId: `r54-active-${percent}`,
      title: `[R54] Active ${percent}%`,
      isWorking: true,
      progress: { percent, status },
      git: { branch: 'feat/r54', uncommittedFiles: 0 }
    }, false);
    assert.match(html, /class="card-inline-progress tone-(healthy|completed) is-active"/);
    assert.match(html, /<span class="card-progress-sparkle" aria-hidden="true"><svg class="meta-icon ai-model-icon"/);
    assert.match(html, new RegExp(`<span class="card-progress-sparkle" aria-hidden="true">.*?<\\/span><span class="card-progress-pct">${percent}%<\\/span>`));
    assert.doesNotMatch(html, /card-progress-dot/);
  }

  // Happy Path 2: CSS uses smooth sparkle pulse + track shimmer and removes hard blinking dot/fill
  assert.match(css, /@keyframes solony-sparkle-pulse/);
  assert.match(css, /@keyframes solony-progress-shimmer/);
  assert.match(css, /\.card-progress-sparkle\s*\{[^}]*color:\s*var\(--sol-status-success\);[^}]*animation:\s*solony-sparkle-pulse\s+1\.8s\s+ease-in-out\s+infinite;/s);
  assert.match(css, /\.card-inline-progress\.is-active \.card-progress-track::after\s*\{[^}]*animation:\s*solony-progress-shimmer\s+1\.6s\s+ease-in-out\s+infinite;/s);
  assert.doesNotMatch(css, /@keyframes solony-progress-dot-blink|\.card-progress-dot/);

  // Failure Path 1: Idle, waiting, blocked, and git-error sessions do NOT render .card-progress-sparkle or .is-active
  const idleHtml = renderSessionCard({
    conversationId: 'r54-idle',
    title: '[R54] Idle',
    isWorking: false,
    progress: { percent: 45, status: 'IN_PROGRESS' }
  }, false);
  assert.doesNotMatch(idleHtml, /card-progress-sparkle|is-active/);

  const waitingHtml = renderSessionCard({
    conversationId: 'r54-waiting',
    title: '[R54] Waiting',
    isWorking: false,
    progress: { percent: 45, status: 'WAITING_FOR_USER' }
  }, false);
  assert.doesNotMatch(waitingHtml, /card-progress-sparkle|is-active/);

  const blockedActiveHtml = renderSessionCard({
    conversationId: 'r54-blocked',
    title: '[R54] Blocked',
    isWorking: true,
    progress: { percent: 45, status: 'BLOCKED' }
  }, false);
  assert.doesNotMatch(blockedActiveHtml, /card-progress-sparkle|is-active/);

  const gitErrActiveHtml = renderSessionCard({
    conversationId: 'r54-git-err',
    title: '[R54] Git Error',
    isWorking: true,
    progress: { percent: 45, status: 'IN_PROGRESS' }
  }, false, { gitActionErrors: new Map([['r54-git-err', 'Merge conflict']]) });
  assert.doesNotMatch(gitErrActiveHtml, /card-progress-sparkle|is-active/);

  // Failure Path 2: Invalid inputs to isSessionProgressPulsing and syncBlinkPhase throw TypeError
  assert.throws(() => isSessionProgressPulsing(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => syncBlinkPhase(null, 1000), {
    name: 'TypeError',
    message: /CRITICAL: container must be a DOM element\./
  });
});

test('R58 (#99) Cap worker card width at minimum width + 20% across CSS Grid and Masonry - Happy Path & Failure Paths', () => {
  const { DEFAULT_MIN_COL_WIDTH_PX, DEFAULT_MAX_COL_WIDTH_FACTOR, DEFAULT_MAX_COL_WIDTH_PX, layoutCardGrid } = globalThis.SolonyMasonry;
  assert.equal(DEFAULT_MIN_COL_WIDTH_PX, 384);
  assert.equal(DEFAULT_MAX_COL_WIDTH_FACTOR, 1.2);
  assert.equal(DEFAULT_MAX_COL_WIDTH_PX, 460.8);

  // CSS Grid caps track max width at min(100%, 4.8in) instead of stretching to 1fr
  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(css, /\.card-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(min\(100%,\s*4in\),\s*min\(100%,\s*4\.8in\)\)\);/s);

  const makeMockCard = (id, height) => ({
    style: { left: '', top: '', width: '' },
    offsetHeight: height,
    getAttribute: (name) => (name === 'data-session-id' ? id : null)
  });

  // Wide 2-column grid (clientWidth=1100 -> contentWidth=1084 -> rawColWidth=536px > 460.8px cap)
  const c1 = makeMockCard('s1', 120);
  const c2 = makeMockCard('s2', 140);
  const gridClasses = new Set(['card-grid']);
  const mockGrid = {
    clientWidth: 1100,
    style: { height: '' },
    children: [c1, c2],
    classList: {
      add: (cls) => gridClasses.add(cls),
      remove: (cls) => gridClasses.delete(cls),
      contains: (cls) => gridClasses.has(cls)
    }
  };

  const res = layoutCardGrid(mockGrid);
  assert.equal(res.columnCount, 2);
  assert.equal(gridClasses.has('is-masonry'), true);
  assert.equal(c1.style.width, '460.8px');
  assert.equal(c2.style.width, '460.8px');
  assert.equal(c1.style.left, '8px');
  assert.equal(c2.style.left, '480.8px');

  // Custom minColWidth derives maxColWidth = minColWidth * 1.2 unless overridden
  mockGrid.clientWidth = 850; // contentWidth=834, 2 cols -> rawColWidth=411px > 360px cap
  layoutCardGrid(mockGrid, { minColWidth: 300 });
  assert.equal(c1.style.width, '360px');

  // Failure Path 1 & 2: invalid opts.maxColWidth and maxColWidth < minColWidth
  assert.throws(() => layoutCardGrid(mockGrid, { maxColWidth: 0 }), {
    name: 'TypeError',
    message: /CRITICAL: opts\.maxColWidth must be a positive finite number\./
  });
  assert.throws(() => layoutCardGrid(mockGrid, { minColWidth: 400, maxColWidth: 350 }), {
    name: 'RangeError',
    message: /CRITICAL: opts\.maxColWidth must be >= minColWidth\./
  });
});

test('R59 (#100, #102) Remove unused Portfolio Priorities and Edit Modal Manual Progress - Happy Path & Failure Paths', async () => {
  // 1. Portfolio workspace headers omit P0/P1/P2 priority badges for reachable and unreachable workspaces
  const reachableHtml = renderProgramWorkspaceSection({
    workspaceId: 'ws-r59',
    name: 'R59 Workspace',
    path: 'C:/projects/r59',
    priority: 'P0',
    reachable: true,
    board: {
      canonicalRoot: 'C:/projects/r59',
      workspace: { workspaceId: 'ws-r59', name: 'R59 Workspace', roadmap: [] },
      atomicProjects: []
    }
  });
  assert.doesNotMatch(reachableHtml, /<span class="badge">/);
  assert.doesNotMatch(reachableHtml, /\bP0\b/);

  const unreachableHtml = renderProgramWorkspaceSection({
    workspaceId: 'ws-r59-missing',
    name: 'Missing R59',
    path: 'C:/projects/r59-missing',
    priority: 'P2',
    reachable: false,
    board: null
  });
  assert.doesNotMatch(unreachableHtml, /<span class="badge">/);
  assert.doesNotMatch(unreachableHtml, /\bP2\b/);

  // 2. Enroll workspace modal omits priority selector and does not send priority in POST body
  const enrollHtml = buildEnrollWorkspaceForm({ defaultPath: 'C:/projects/r59' });
  assert.doesNotMatch(enrollHtml, /inp-prog-ws-priority/);
  assert.doesNotMatch(enrollHtml, /Portfolio Priority/);

  // 3. Edit Worker Details modal omits manual progress input and does not send progress in /api/session-update
  const editHtml = buildEditSessionForm({
    title: 'R59 Worker',
    issue: '#102',
    issues: ['#102']
  });
  assert.match(editHtml, /class="form-group modal-top-title-group"/);
  assert.doesNotMatch(editHtml, /inp-ed-prog/);
  assert.doesNotMatch(editHtml, /Progress \(%\)/);
  assert.doesNotMatch(editHtml, /modal-edit-top-grid/);

  let editPayload = null;
  const editElements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: { remove() {}, add() {} } },
    'inp-ed-title': { value: 'R59 Worker Updated' },
    'inp-ed-issue': { value: '#102' }
  };
  const confirmEdit = promptEditSession({
    doc: { getElementById: (id) => editElements[id] || null, querySelector: () => null },
    sess: { conversationId: 'conv-r59', title: 'R59 Worker', issues: ['#102'], progress: { percent: 45 } },
    escapeHtml: (s) => String(s || ''),
    apiCall: async (_url, _method, body) => { editPayload = body; return { ok: true }; },
    onCompleted: () => {}
  });
  await confirmEdit();
  assert.equal(editPayload.title, 'R59 Worker Updated');
  assert.equal('progress' in editPayload, false);

  // Failure Path 1 & 2: strict input validation on buildEditSessionForm and buildEnrollWorkspaceForm
  assert.throws(() => buildEditSessionForm(null), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null object\./
  });
  assert.throws(() => buildEnrollWorkspaceForm({ defaultPath: 42 }), {
    name: 'TypeError',
    message: /CRITICAL: params\.defaultPath must be a string when provided\./
  });
});

test('R61 (#104) Open popover worker cards and workspace sections stack above hovered/focused adjacent cards without matching .chip-issue-row.is-open', () => {
  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');

  // Open popover cards (standard & masonry) elevate to var(--sol-z-popover) (40), strictly above hover/focus-within var(--sol-z-card-active) (20)
  assert.match(css, /--sol-z-card-active:\s*20;/);
  assert.match(css, /--sol-z-popover:\s*40;/);
  assert.match(css, /\.project-card:has\(\.git-chip-wrap:hover\)[^}]*z-index:\s*var\(--sol-z-card-active\);/s);
  assert.match(css, /\.project-card\.has-open-popover,\s*\.project-card:has\(\.git-chip-wrap\.is-open\)[^}]*z-index:\s*var\(--sol-z-popover\);/s);
  assert.match(css, /\.card-grid\.is-masonry > \.project-card:has\(\.git-chip-wrap:hover\)[^}]*position:\s*absolute;\s*z-index:\s*var\(--sol-z-card-active\);/s);
  assert.match(css, /\.card-grid\.is-masonry > \.project-card\.has-open-popover,\s*\.card-grid\.is-masonry > \.project-card:has\(\.git-chip-wrap\.is-open\)[^}]*position:\s*absolute;\s*z-index:\s*var\(--sol-z-popover\);/s);

  // Open popover workspace sections elevate to var(--sol-z-popover), strictly above hover/focus-within var(--sol-z-card-active)
  assert.match(css, /\.program-ws-section:has\(\.git-chip-wrap:hover\)[^}]*position:\s*relative;\s*z-index:\s*var\(--sol-z-card-active\);/s);
  assert.match(css, /\.program-ws-section\.has-open-popover,\s*\.program-ws-section:has\(\.git-chip-wrap\.is-open\)[^}]*position:\s*relative;\s*z-index:\s*var\(--sol-z-popover\);/s);

  // Never use broad :has(.is-open) which falsely matches .chip-issue-row.is-open inside closed issue popovers
  assert.doesNotMatch(css, /:has\(\.is-open\)/);
});

test('R62 (#105) layoutCardGrid ResizeObserver auto-relayout on card height change & disconnectCardGridObserver - Happy Path & Failure Paths', () => {
  const { layoutCardGrid, disconnectCardGridObserver } = globalThis.SolonyMasonry;

  const observerInstances = [];
  class MockResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = new Set();
      this.disconnected = false;
      observerInstances.push(this);
    }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    disconnect() { this.disconnected = true; this.observed.clear(); }
    trigger(entries) { this.cb(entries, this); }
  }

  const makeMockCard = (id, height) => ({
    style: { left: '', top: '', width: '' },
    offsetHeight: height,
    getAttribute: (name) => (name === 'data-session-id' ? id : null)
  });

  // 2-column grid with 3 cards: c1 (col 0, h=100), c2 (col 1, h=140), c3 (col 0, top=120, h=100)
  const c1 = makeMockCard('s1', 100);
  const c2 = makeMockCard('s2', 140);
  const c3 = makeMockCard('s3', 100);
  const gridClasses = new Set(['card-grid']);
  const mockGrid = {
    isConnected: true,
    clientWidth: 900,
    style: { height: '' },
    children: [c1, c2, c3],
    classList: {
      add: (cls) => gridClasses.add(cls),
      remove: (cls) => gridClasses.delete(cls),
      contains: (cls) => gridClasses.has(cls)
    }
  };

  let allowRelayout = true;
  layoutCardGrid(mockGrid, {
    ResizeObserver: MockResizeObserver,
    shouldRelayout: () => allowRelayout
  });

  assert.equal(observerInstances.length, 1);
  const obs = observerInstances[0];
  assert.equal(obs.observed.has(mockGrid), true);
  assert.equal(obs.observed.has(c1), true);
  assert.equal(obs.observed.has(c2), true);
  assert.equal(obs.observed.has(c3), true);
  // Initial c3 top = paddingTop(8) + c1(100) + gap(12) = 120px; grid height = 8+8+1+1+(100+12+100)=230px
  assert.equal(c3.style.top, '120px');
  assert.equal(mockGrid.style.height, '230px');

  // Happy Path 1: c1 height grows dynamically (e.g. error/action buttons shown) -> ResizeObserver immediately relayouts
  c1.offsetHeight = 220;
  obs.trigger([{ target: c1, contentRect: { height: 220 } }]);
  // c3 should immediately move down so there is zero overlap with c1 (or re-pack to col 1 at top=160px)
  // Col 0 height=220, Col 1 height=140 -> greedy moves c3 to col 1 (savings = (220+12+100) - (140+12+100) = 80px >= 36px)
  assert.equal(c3.style.top, '160px');
  assert.equal(mockGrid.style.height, '270px'); // 18 + max(220, 140+12+100=252) = 270px

  // Happy Path 2: grid height-only ResizeObserver event (without clientWidth change) does not relayout
  const prevC3Top = c3.style.top;
  obs.trigger([{ target: mockGrid, contentRect: { width: 900, height: 270 } }]);
  assert.equal(c3.style.top, prevC3Top);

  // Happy Path 3: shouldRelayout returning false (e.g., during drag) skips relayout
  allowRelayout = false;
  c2.offsetHeight = 300;
  obs.trigger([{ target: c2, contentRect: { height: 300 } }]);
  assert.equal(mockGrid.style.height, '270px');
  allowRelayout = true;

  // Happy Path 4: disconnectCardGridObserver cleans up observer
  assert.equal(disconnectCardGridObserver(mockGrid), true);
  assert.equal(obs.disconnected, true);
  assert.equal(disconnectCardGridObserver(mockGrid), false);

  // Failure Path 1 & 2: strict input validation on disconnectCardGridObserver and opts.shouldRelayout
  assert.throws(() => disconnectCardGridObserver(null), {
    name: 'TypeError',
    message: /CRITICAL: gridEl must be a valid DOM element\./
  });
  assert.throws(() => layoutCardGrid(mockGrid, { shouldRelayout: 'invalid' }), {
    name: 'TypeError',
    message: /CRITICAL: opts\.shouldRelayout must be a function when provided\./
  });
});

test('R63 (#106) Auto-Resuming Conflict-Resolved Wrap-Up UI & Sidecar Server Wiring - Happy Path & Failure Paths', () => {
  assert.equal(MERGE_CONFLICT_RESOLVED_RESUMING_TEXT, 'Merge conflict resolved — resuming wrap-up…');

  const autoResumingSess = {
    conversationId: 'sess-r63-resuming',
    title: '[R63][#106] Auto Resume Wrap-Up',
    roadmapItemId: 'R63',
    issue: '#106',
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/r63',
    isWorking: false,
    resolvingMergeConflict: false,
    status: 'COMPLETED',
    progress: {
      percent: 100,
      status: 'COMPLETED',
      reason: 'Merge conflict resolved with main, tests passing, and branch committed.'
    },
    archiveWrapUp: {
      active: false,
      status: 'CONFLICT_RESOLVED',
      autoResumePending: true,
      failedStepId: 'merge',
      error: null,
      message: MERGE_CONFLICT_RESOLVED_RESUMING_TEXT
    },
    git: {
      branch: 'feat/r63',
      uncommittedFiles: 0,
      aheadCount: 2,
      isMerged: false
    }
  };

  const cardHtml = renderSessionCard(autoResumingSess, false, { openOverflowMenuId: 'sess:sess-r63-resuming' });
  // Shows active archiving spinner with resuming message instead of stuck Retry wrap-up / Dismiss buttons
  assert.match(cardHtml, /class="card-narrative is-archiving-progress"/);
  assert.match(cardHtml, /archive-progress-spinner/);
  assert.match(cardHtml, /Merge conflict resolved — resuming wrap-up…/);
  assert.doesNotMatch(cardHtml, /data-retry-archive="sess-r63-resuming"/);
  assert.doesNotMatch(cardHtml, /data-dismiss-archive-error="sess-r63-resuming"/);
  // Overflow Archive / Close session menu item remains disabled while auto-resuming
  assert.match(
    cardHtml,
    /class="overflow-menu-item is-disabled" role="menuitem" data-archive-session="sess-r63-resuming" disabled aria-disabled="true"/
  );

  // hasActiveArchiveWrapUpInState returns true for autoResumePending: true across WORKSPACE & PROGRAM modes
  assert.equal(
    hasActiveArchiveWrapUpInState({
      mode: 'WORKSPACE',
      atomicProjects: [autoResumingSess],
      archiveJobs: {}
    }),
    true
  );
  assert.equal(
    hasActiveArchiveWrapUpInState({
      mode: 'PROGRAM',
      workspaces: [{ reachable: true, board: { atomicProjects: [], archiveJobs: { 'c-1': autoResumingSess.archiveWrapUp } } }]
    }),
    true
  );
  assert.equal(
    hasActiveArchiveWrapUpInState({
      mode: 'WORKSPACE',
      atomicProjects: [{ ...autoResumingSess, archiveWrapUp: { ...autoResumingSess.archiveWrapUp, autoResumePending: false } }],
      archiveJobs: {}
    }),
    false
  );

  // Verify sidecars/solony-panel/server.mjs wires resumeResolvedArchiveWrapUpJobs into /api/state & startup recovery
  const serverSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8');
  assert.match(serverSrc, /resumeResolvedArchiveWrapUpJobs/);
  assert.match(serverSrc, /watchConflictResolutionForResume/);
  assert.match(serverSrc, /resumeProgramArchiveWrapUps\(modeInfo\.canonicalRoot\)/);

  // Failure Paths 1 & 2 on resolveArchiveProgressNarrative
  assert.throws(() => resolveArchiveProgressNarrative(null), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
  assert.throws(() => hasActiveArchiveWrapUpInState(42), {
    name: 'TypeError',
    message: /CRITICAL: state must be a plain object, null, or undefined\./
  });
});

test('Workers tab working indicator ignores Scratch Tray sessions (#115) - Happy Path & Live Reconcile', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const vm = await import('node:vm');

  const appSource = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');
  assert.doesNotMatch(appSource, /scratchList\.some\(\s*\(?s\)?\s*=>\s*s\.isWorking/);

  // 1. renderWorkspaceTabs renders working-dots only when hasActiveWorking is true
  const idleTabs = renderWorkspaceTabs('workers', { roadmapCount: 1, issuesCount: 0, workersCount: 0, hasActiveWorking: false });
  assert.doesNotMatch(idleTabs, /class="working-dots"/);
  const activeTabs = renderWorkspaceTabs('workers', { roadmapCount: 1, issuesCount: 0, workersCount: 1, hasActiveWorking: true });
  assert.match(activeTabs, /class="working-dots"/);

  // 2. Full render and live reconcile paths in app.js ignore active scratchSessions
  const recordedTabsCounts = [];
  let fetchPayload = {
    mode: 'WORKSPACE',
    workspace: { name: 'Solony', roadmap: [] },
    atomicProjects: [],
    scratchSessions: [{ conversationId: 'scr-active', summary: 'Chat', isWorking: true, git: { branch: 'main', uncommittedFiles: 0 } }]
  };
  let intervalCb = null;
  const mainEl = { innerHTML: '' };
  const badgeEl = { textContent: '' };
  const headerTitleEl = { textContent: '' };
  const tabsNavEl = { innerHTML: '' };
  const workersTabBtn = { getAttribute: (k) => (k === 'data-tab' ? 'workers' : null), onclick: null };

  const sandboxWindow = {
    localStorage: null,
    addEventListener: () => {},
    SolonyCards: {
      ...globalThis.SolonyCards,
      renderWorkspaceTabs: (activeTab, counts) => {
        recordedTabsCounts.push({ activeTab, ...counts });
        return globalThis.SolonyCards.renderWorkspaceTabs(activeTab, counts);
      }
    },
    SolonyModals: globalThis.SolonyModals,
    SolonyDragDrop: { destroySortables: () => [], initWorkspaceDragAndDrop: () => [] },
    SolonyReconciler: { reconcileWorkersBoard: () => true, shouldPollNow: () => true },
    fetch: async () => ({ ok: true, json: async () => fetchPayload })
  };

  const sandboxDoc = {
    hidden: false,
    getElementById: (id) => {
      if (id === 'main-content') return mainEl;
      if (id === 'mode-badge') return badgeEl;
      if (id === 'header-title') return headerTitleEl;
      if (id === 'tab-panel-workers') return {};
      if (id === 'btn-refresh' || id === 'modal-cancel' || id === 'modal-confirm' || id === 'modal-overlay') return { onclick: null };
      return null;
    },
    querySelectorAll: (sel) => (sel === '[data-tab]' ? [workersTabBtn] : []),
    querySelector: (sel) => (sel === '.workspace-tabs' ? tabsNavEl : null),
    addEventListener: () => {},
    createElement: () => ({
      _html: '',
      set innerHTML(val) {
        this._html = val;
        this.firstElementChild = { innerHTML: val };
      },
      get innerHTML() { return this._html; },
      firstElementChild: null
    })
  };

  vm.runInNewContext(appSource, {
    window: sandboxWindow,
    document: sandboxDoc,
    setInterval: (fn) => { intervalCb = fn; return 1; },
    setTimeout: () => 1,
    console
  });

  await new Promise((r) => setImmediate(r));
  assert.equal(recordedTabsCounts.length, 1);
  assert.equal(recordedTabsCounts[0].hasActiveWorking, false);
  assert.doesNotMatch(mainEl.innerHTML, /class="working-dots"/);

  // Switch to workers tab, then trigger live reconcile tick with active scratch vs active atomic
  workersTabBtn.onclick();
  assert.equal(recordedTabsCounts.length, 2);
  assert.equal(recordedTabsCounts[1].hasActiveWorking, false);

  fetchPayload = {
    mode: 'WORKSPACE',
    workspace: { name: 'Solony', roadmap: [] },
    atomicProjects: [{ conversationId: 'atom-active', title: 'Worker', isWorking: true, git: { branch: 'feat/1', uncommittedFiles: 0 } }],
    scratchSessions: [{ conversationId: 'scr-active', summary: 'Chat', isWorking: true, git: { branch: 'main', uncommittedFiles: 0 } }]
  };
  intervalCb();
  await new Promise((r) => setImmediate(r));
  assert.equal(recordedTabsCounts.length, 3);
  assert.equal(recordedTabsCounts[2].hasActiveWorking, true);
  assert.match(tabsNavEl.innerHTML, /class="working-dots"/);
});

test('renderIssueRow (#132) - Happy Path & Failure Paths: disables and grays out + launch button on closed and canceled issues', () => {
  const closedDoneHtml = globalThis.SolonyCards.renderIssueRow({
    number: 132,
    title: 'Closed completed issue',
    state: 'CLOSED',
    labels: ['bug']
  });
  assert.match(closedDoneHtml, /class="icon-btn is-disabled-closed"\s+disabled\s+aria-disabled="true"/);
  assert.match(closedDoneHtml, /title="Closed issue — reopen to launch a worker"/);
  assert.doesNotMatch(closedDoneHtml, /data-new-sess-issue="132"/);

  const closedCanceledHtml = globalThis.SolonyCards.renderIssueRow({
    number: 133,
    title: 'Closed canceled issue',
    state: 'CLOSED',
    stateReason: 'NOT_PLANNED',
    labels: ['bug']
  });
  assert.match(closedCanceledHtml, /class="icon-btn is-disabled-closed"\s+disabled\s+aria-disabled="true"/);
  assert.doesNotMatch(closedCanceledHtml, /data-new-sess-issue="133"/);

  const openHtml = globalThis.SolonyCards.renderIssueRow({
    number: 134,
    title: 'Open issue',
    state: 'OPEN',
    labels: ['bug']
  });
  assert.match(openHtml, /data-new-sess-issue="134"/);
  assert.doesNotMatch(openHtml, /is-disabled-closed/);

  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui');
  const css = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');
  assert.match(css, /\.icon-btn\.is-loading,\s*\.icon-btn:disabled:not\(\.is-disabled-closed\)/);
  assert.match(css, /\.icon-btn\.is-disabled-closed[\s\S]*?cursor:\s*not-allowed;[\s\S]*?opacity:\s*0\.35;/);

  const appJs = fs.readFileSync(path.join(uiDir, 'app.js'), 'utf8');
  assert.match(appJs, /if\s*\(btn\.disabled\s*\|\|\s*btn\.getAttribute\('aria-disabled'\)\s*===\s*'true'\)\s*return;/);

  // Failure paths
  assert.throws(() => globalThis.SolonyCards.renderIssueRow(null), /CRITICAL:/);
  assert.throws(() => globalThis.SolonyCards.renderIssueRow({ number: 0, title: 'Bad' }), /CRITICAL:/);
});

test('renderIssueRow & styles.css (#135) - Happy Path & Failure Paths: aligns AI sparkle slots identically across idle, pending, bundle, and active rows', () => {
  const idleRowHtml = globalThis.SolonyCards.renderIssueRow({
    number: 135,
    title: 'Idle issue',
    state: 'OPEN',
    labels: ['bug', 'model:hydrogen']
  });
  assert.match(idleRowHtml, /class="issue-model-picker-btn"/);
  assert.match(idleRowHtml, /data-new-sess-issue="135"/);

  const activeRowHtml = globalThis.SolonyCards.renderIssueRow({
    number: 136,
    title: 'Active issue',
    state: 'OPEN',
    labels: ['bug', 'model:hydrogen'],
    isWorking: true,
    progress: { percent: 45 },
    activeAtomicProjects: [{ conversationId: 'conv-136', title: 'Worker 136', isWorking: true }]
  });
  assert.match(activeRowHtml, /class="active-worker-btn is-working"/);
  assert.match(activeRowHtml, /class="active-worker-sparkle is-working"/);
  assert.match(activeRowHtml, /class="active-worker-ring"/);

  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui');
  const css = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');
  assert.match(css, /\.roadmap-model-icon\s*\{[\s\S]*?width:\s*26px;[\s\S]*?height:\s*26px;/);
  assert.match(css, /\.issue-model-picker-btn\s*\{[\s\S]*?width:\s*26px;[\s\S]*?height:\s*26px;[\s\S]*?padding:\s*0;/);
  assert.match(css, /\.active-worker-btn\s*\{[\s\S]*?justify-content:\s*space-between;[\s\S]*?width:\s*60px;[\s\S]*?height:\s*26px;[\s\S]*?padding:\s*0;/);
  assert.match(css, /\.active-worker-sparkle\s*\{[\s\S]*?width:\s*24px;[\s\S]*?padding:\s*0;/);
  assert.match(css, /\.active-worker-ring\s*\{[\s\S]*?width:\s*24px;[\s\S]*?padding:\s*0;/);

  // Failure paths
  assert.throws(() => globalThis.SolonyCards.renderActiveWorkerButton(Number.NaN, []), /CRITICAL:/);
  assert.throws(() => globalThis.SolonyCards.renderActiveWorkerButton(50, 'not-an-array'), /CRITICAL:/);
});

test('renderIssueRow & styles.css (#198) - Happy Path & Failure Paths: aligns active worker sparkle and progress ring pixel-for-pixel with idle model spark and + button', () => {
  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui');
  const css = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');

  // Idle row geometry: 26px model-picker + 8px gap + 26px icon-btn = 60px total, centers at 13px and 47px
  assert.match(css, /\.roadmap-right\s*\{[\s\S]*?gap:\s*8px;/);
  assert.match(css, /\.issue-model-picker-btn\s*\{[\s\S]*?width:\s*26px;[\s\S]*?height:\s*26px;[\s\S]*?box-sizing:\s*border-box;[\s\S]*?padding:\s*0;[\s\S]*?border:\s*1px solid transparent;/);
  assert.match(css, /\.icon-btn\s*\{[\s\S]*?width:\s*26px;[\s\S]*?height:\s*26px;[\s\S]*?box-sizing:\s*border-box;[\s\S]*?border:\s*1px solid transparent;[\s\S]*?padding:\s*0;/);

  // Active worker geometry: 60px border-box (58px content + 1px border each side) with 24px sparkle + 24px ring
  // Sparkle center = 1px + 12px = 13px; Ring center = 60px - 1px - 12px = 47px
  assert.match(css, /\.active-worker-btn\s*\{[\s\S]*?justify-content:\s*space-between;[\s\S]*?width:\s*60px;[\s\S]*?height:\s*26px;[\s\S]*?box-sizing:\s*border-box;[\s\S]*?padding:\s*0;[\s\S]*?border:\s*1px solid transparent;/);
  assert.match(css, /\.active-worker-sparkle\s*\{[\s\S]*?width:\s*24px;[\s\S]*?height:\s*100%;[\s\S]*?padding:\s*0;/);
  assert.match(css, /\.active-worker-ring\s*\{[\s\S]*?width:\s*24px;[\s\S]*?height:\s*100%;[\s\S]*?padding:\s*0;/);

  // Both working and 100% completed active rows render the exact same .active-worker-btn > (.active-worker-sparkle + .active-worker-ring) structure
  const workingHtml = globalThis.SolonyCards.renderIssueRow({
    number: 198,
    title: 'Working row',
    state: 'OPEN',
    labels: ['bug', 'model:hydrogen'],
    isWorking: true,
    progress: { percent: 50 },
    activeAtomicProjects: [{ conversationId: 'conv-198-w', title: 'Worker 198', isWorking: true }]
  });
  assert.match(workingHtml, /class="active-worker-btn is-working"[^>]*>[\s\S]*?class="active-worker-sparkle is-working"[\s\S]*?class="active-worker-ring"/);

  const completedHtml = globalThis.SolonyCards.renderIssueRow({
    number: 199,
    title: 'Completed row',
    state: 'OPEN',
    labels: ['bug', 'model:hydrogen'],
    isWorking: false,
    progress: { percent: 100, status: 'COMPLETED' },
    activeAtomicProjects: [{ conversationId: 'conv-199-c', title: 'Worker 199', isWorking: false, status: 'COMPLETED', progress: { percent: 100, status: 'COMPLETED' } }]
  });
  assert.match(completedHtml, /class="active-worker-btn is-completed"[^>]*>[\s\S]*?class="active-worker-sparkle is-completed"[\s\S]*?class="active-worker-ring"/);

  // Failure paths
  assert.throws(() => globalThis.SolonyCards.renderActiveWorkerButton(50, [], 'invalid-opts'), /CRITICAL:/);
  assert.throws(() => globalThis.SolonyCards.renderActiveWorkerButton(50, [], { availableModels: 'invalid' }), /CRITICAL:/);
});

test('renderIssueRow, renderIssueBundleRow & styles.css (#136) - Happy Path & Failure Paths: removes left spacer on standalone issues and delineates bundle children with indent + slate hairline', () => {
  // Standalone issue without sub-issues has no .roadmap-chevron.is-spacer
  const standaloneHtml = globalThis.SolonyCards.renderIssueRow({
    number: 136,
    title: 'Standalone issue',
    state: 'OPEN',
    labels: ['bug']
  });
  assert.doesNotMatch(standaloneHtml, /roadmap-chevron/);
  assert.doesNotMatch(standaloneHtml, /is-spacer/);

  // Standalone issue WITH sub-issues renders the right-side .sub-issues-toggle-btn pill without shifting left icons (#152)
  const parentHtml = globalThis.SolonyCards.renderIssueRow({
    number: 137,
    title: 'Parent issue',
    state: 'OPEN',
    subIssues: [{ number: 138, title: 'Sub issue', state: 'OPEN' }]
  });
  assert.doesNotMatch(parentHtml, /<span class="roadmap-chevron">/);
  assert.match(parentHtml, /class="sub-issues-toggle-btn"[^>]*data-expand-issue="137"/);

  // Bundle renders .issue-bundle-sublist with .issue-subrow children
  const bundleHtml = globalThis.SolonyCards.renderIssueBundleRow({
    bundle: 'ui-polish',
    items: [
      { number: 139, title: 'Bundled item 1', state: 'OPEN' },
      { number: 140, title: 'Bundled item 2', state: 'OPEN' }
    ]
  });
  assert.match(bundleHtml, /class="roadmap-sublist issue-bundle-sublist"/);
  assert.match(bundleHtml, /class="roadmap-subrow issue-subrow/);

  // CSS enforces 1.5px vertical rail and 34px child indent on both sub-issues and bundles
  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui');
  const css = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');
  assert.match(css, /\.roadmap-sublist::before,\s*\.issue-bundle-sublist::before\s*\{[\s\S]*?width:\s*1\.5px;[\s\S]*?background:\s*var\(--sol-border-strong\);/);
  assert.match(css, /\.issue-bundle-sublist\s*>\s*\.issue-subrow\s*\{[\s\S]*?padding-left:\s*34px;/);

  // Failure paths
  assert.throws(() => globalThis.SolonyCards.renderIssueRow(null), /CRITICAL:/);
  assert.throws(() => globalThis.SolonyCards.renderIssueBundleRow({ bundle: '', items: [{}] }), /CRITICAL:/);
});

test('Live startup loading view & background hydration badge (#137) - Happy Path & Failure Paths', () => {
  const { formatHydrationSummary, renderHydrationStatusBadge, renderStartupLoadingView } = globalThis.SolonyCards;

  // Happy path: formatHydrationSummary
  assert.equal(formatHydrationSummary(null), 'Syncing live data…');
  assert.equal(formatHydrationSummary({ git: true }), 'Syncing Git…');
  assert.equal(formatHydrationSummary({ models: true }), 'Discovering models…');
  assert.equal(formatHydrationSummary({ git: true, issues: true }), 'Syncing Git & Issues…');
  assert.equal(formatHydrationSummary({ git: true, issues: true, models: true }), 'Syncing Git, Issues & Models…');

  // Happy path: renderHydrationStatusBadge (#137, moved to bottom status bar in #160)
  assert.equal(renderHydrationStatusBadge({ hydrating: false }), '');
  const statusItemHtml = renderHydrationStatusBadge({
    hydrating: true,
    hydrationDetails: { git: true, issues: true, models: false }
  });
  assert.match(statusItemHtml, /id="hydration-status-item"/);
  assert.match(statusItemHtml, /class="hydration-status-item"/);
  assert.doesNotMatch(statusItemHtml, /hydration-pill/);
  assert.match(statusItemHtml, /Syncing Git &amp; Issues…/);

  // Happy path: renderStartupLoadingView (box-free viewport-centered determinate step + elapsed + detail, #142)
  const loadingHtml = renderStartupLoadingView({
    phase: 'sessions',
    step: 2,
    totalSteps: 5,
    label: 'Scanning active sessions & brain state…',
    detail: 'Solony',
    elapsedMs: 3400
  });
  assert.match(loadingHtml, /id="startup-loading-view"/);
  assert.match(loadingHtml, /data-loading-phase="sessions"/);
  assert.match(loadingHtml, /class="startup-loading-stack"/);
  assert.doesNotMatch(loadingHtml, /startup-loading-card/);
  assert.match(loadingHtml, /class="startup-loading-logo"/);
  assert.match(loadingHtml, /Step 2 of 5/);
  assert.match(loadingHtml, /Scanning active sessions &amp; brain state…/);
  assert.match(loadingHtml, /Solony/);
  assert.match(loadingHtml, /3\.4s/);
  assert.match(loadingHtml, /width:40%/);

  // Happy path: retry & terminal error states
  const retryHtml = renderStartupLoadingView({
    phase: 'connecting',
    label: 'Waiting for Solony sidecar…',
    attempt: 2,
    maxAttempts: 5,
    isRetrying: true,
    error: 'Retrying connection (2/5)…'
  });
  assert.match(retryHtml, /Retry 2 of 5/);
  assert.match(retryHtml, /is-indeterminate/);

  const errorHtml = renderStartupLoadingView({
    phase: 'connecting',
    label: 'Unable to load workspace state',
    isRetrying: false,
    error: 'Connection refused'
  });
  assert.match(errorHtml, /class="startup-loading-wrap is-error"/);
  assert.match(errorHtml, /class="startup-loading-bar is-error"/);
  assert.match(errorHtml, /id="btn-retry-initial-load"/);
  assert.match(errorHtml, /↻ Retry/);
  assert.match(errorHtml, /Connection refused/);

  // Wiring checks across index.html, server.mjs, app.js, and styles.css
  const sidecarDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel');
  const indexHtml = fs.readFileSync(path.join(sidecarDir, 'ui', 'index.html'), 'utf8');
  assert.match(indexHtml, /id="startup-loading-view"/);
  assert.match(indexHtml, /class="startup-loading-stack"/);
  assert.match(indexHtml, /<footer\s+id="hydration-status-bar"\s+class="hydration-status-bar"/);
  assert.doesNotMatch(indexHtml, /startup-loading-card/);
  assert.doesNotMatch(indexHtml, /Loading workspace state\.\.\./);

  const serverJs = fs.readFileSync(path.join(sidecarDir, 'server.mjs'), 'utf8');
  assert.match(serverJs, /app\.api\('\/api\/loading-status'/);
  assert.match(serverJs, /buildStateSnapshotAsync/);

  const appJs = fs.readFileSync(path.join(sidecarDir, 'ui', 'app.js'), 'utf8');
  assert.match(appJs, /\/api\/loading-status/);
  assert.match(appJs, /renderStartupLoadingView/);
  assert.match(appJs, /renderHydrationStatusBadge/);
  assert.match(appJs, /function syncHydrationStatusBar\(state\)/);
  assert.doesNotMatch(appJs, /hydrationPillHtml/);

  const css = fs.readFileSync(path.join(sidecarDir, 'ui', 'styles.css'), 'utf8');
  assert.match(css, /\.startup-loading-wrap\s*\{[^}]*min-height:\s*calc\(100vh - 56px\)/s);
  assert.match(css, /\.startup-loading-stack\s*\{/);
  assert.match(css, /\.startup-loading-fill\s*\{[^}]*background:\s*var\(--sol-accent\)/s);
  assert.match(css, /\.startup-loading-bar\.is-error\s+\.startup-loading-fill\s*\{[^}]*background:\s*var\(--sol-status-error\)/s);
  assert.doesNotMatch(css, /\.startup-loading-card\s*\{/);
  assert.match(css, /\.content-area\s*\{[^}]*flex:\s*1 0 auto;/s);
  assert.match(css, /\.hydration-status-bar\s*\{[^}]*position:\s*sticky;[^}]*bottom:\s*0;/s);
  assert.doesNotMatch(css, /\.hydration-pill\s*\{/);

  // Failure paths
  assert.throws(() => formatHydrationSummary('invalid'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderHydrationStatusBadge([]), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderStartupLoadingView(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderStartupLoadingView({ step: -1 }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderStartupLoadingView({ elapsedMs: Number.NaN }), { name: 'TypeError', message: /CRITICAL:/ });
});

test('Server-side GitHub Search Bar & Saved Views UI (#140) - Happy Path & Failure Paths', async () => {
  const {
    BUILTIN_ISSUE_VIEWS,
    resolveWorkspaceIssueViews,
    resolveInitialIssuesViewState,
    persistIssuesViewState,
    resolveActiveIssueViewId,
    filterIssuesForUi,
    renderIssueSavedViewsBar,
    renderIssuesSearchBar,
    renderWorkspaceTabPanel
  } = globalThis.SolonyCards;
  const { buildSaveIssueViewForm, promptSaveIssueView } = globalThis.SolonyModals;

  // 1. Built-in & custom Saved Views resolution + localStorage persistence
  assert.equal(BUILTIN_ISSUE_VIEWS.length, 5);
  const views = resolveWorkspaceIssueViews([{ id: 'p0-bugs', name: 'P0 Bugs', query: 'is:open priority:P0 label:bug' }]);
  assert.equal(views.length, 6);
  assert.equal(resolveActiveIssueViewId(views, 'all', ''), 'all');
  assert.equal(resolveActiveIssueViewId(views, 'high-priority', 'is:open priority:<=P2'), 'high-priority');
  assert.equal(resolveActiveIssueViewId(views, null, 'is:open priority:P0 label:bug'), 'p0-bugs');
  assert.equal(resolveActiveIssueViewId(views, null, 'is:open custom keyword'), null);

  const memStore = new Map();
  const mockStorage = {
    getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
    setItem: (k, v) => { memStore.set(k, v); }
  };
  assert.deepEqual(resolveInitialIssuesViewState(mockStorage, 'solony'), { viewId: 'all', query: '' });
  persistIssuesViewState(mockStorage, { viewId: 'high-priority', query: 'is:open priority:<=P2' }, 'solony');
  assert.deepEqual(resolveInitialIssuesViewState(mockStorage, 'solony'), { viewId: 'high-priority', query: 'is:open priority:<=P2' });

  // 2. Client-side filter evaluator (`filterIssuesForUi`)
  const uiIssues = [
    { number: 1, title: 'Urgent crash', state: 'OPEN', labels: ['bug', 'P0', 'wave:1', 'model:carbon'] },
    { number: 2, title: 'Search bar UI', state: 'OPEN', labels: ['enhancement', 'P2', 'wave:2', 'bundle:search-ui'] },
    { number: 3, title: 'Minor polish', state: 'OPEN', labels: ['P4'] },
    { number: 4, title: 'Shipped feature', state: 'CLOSED', labels: ['P1'] }
  ];
  assert.deepEqual(filterIssuesForUi(uiIssues, 'is:open priority <= P2').map((i) => i.number), [1, 2]);
  assert.deepEqual(filterIssuesForUi(uiIssues, 'is:open wave:*').map((i) => i.number), [1, 2]);
  assert.deepEqual(filterIssuesForUi(uiIssues, '#4').map((i) => i.number), [4]);

  // 3. Saved Views bar & Search bar rendering inside renderWorkspaceTabPanel
  const panelHtml = renderWorkspaceTabPanel(
    {
      workspace: {
        name: 'Solony',
        issueViews: [{ id: 'p0-bugs', name: 'P0 Bugs', query: 'is:open priority:P0 label:bug' }],
        issues: uiIssues
      },
      atomicProjects: [
        { conversationId: 'conv-search', title: 'Worker', issue: '#2', issues: ['#2'], isWorking: true, progress: { percent: 55 } }
      ],
      scratchSessions: []
    },
    {
      activeTab: 'issues',
      scratchExpanded: false,
      issuesSearchQuery: 'is:open priority <= P2',
      isSearchingIssues: false
    }
  );
  assert.match(panelHtml, /data-issues-views-bar="true"/);
  assert.match(panelHtml, /data-issue-view="active-waved"/);
  assert.match(panelHtml, /data-issue-view="high-priority"/);
  assert.match(panelHtml, /data-issue-view="assigned-to-me"/);
  assert.match(panelHtml, /data-issue-view="all-open"/);
  assert.match(panelHtml, /data-issue-view="p0-bugs"/);
  assert.match(panelHtml, /data-delete-issue-view="p0-bugs"/);
  assert.match(panelHtml, /id="inp-issues-search"/);
  assert.match(panelHtml, /id="btn-clear-issues-search"/);
  assert.match(panelHtml, /id="btn-save-issue-view"/);
  assert.match(panelHtml, /Matching Issues \(2\)/);
  assert.match(panelHtml, /data-issue-row-number="1"/);
  assert.match(panelHtml, /data-issue-row-number="2"/);
  assert.doesNotMatch(panelHtml, /data-issue-row-number="3"/);

  // 3b. Default (unfiltered) Issues tab omits redundant 'Issues (N)' subheader and keeps repoHintHtml (#163)
  const defaultPanelHtml = renderWorkspaceTabPanel(
    {
      workspace: {
        name: 'Solony',
        repoWebUrl: 'https://github.com/lukasiewycz/solony',
        issues: uiIssues
      },
      atomicProjects: [],
      scratchSessions: []
    },
    {
      activeTab: 'issues',
      scratchExpanded: false,
      issuesSearchQuery: '',
      isSearchingIssues: false
    }
  );
  assert.doesNotMatch(defaultPanelHtml, /<h4 class="section-title">/);
  assert.doesNotMatch(defaultPanelHtml, /Issues \(\d+\)/);
  assert.match(defaultPanelHtml, /class="section-hint issue-repo-link"[^>]*>lukasiewycz\/solony<\/a>/);

  // 4. Save Issue View modal form & submission
  const saveFormHtml = buildSaveIssueViewForm({ query: 'is:open priority <= P1', name: 'Top Priority' });
  assert.match(saveFormHtml, /id="inp-issue-view-name" value="Top Priority"/);
  assert.match(saveFormHtml, /id="inp-issue-view-query" value="is:open priority &lt;= P1"/);

  const modalEls = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: { add() {}, remove() {} } },
    'inp-issue-view-name': { value: 'Critical Bugs', focus() {} },
    'inp-issue-view-query': { value: 'is:open priority:P0 label:bug' },
    'save-issue-view-error': { textContent: '', classList: { add() {}, remove() {} } }
  };
  let savedConfigBody = null;
  let savedViewMeta = null;
  const submitSaveView = promptSaveIssueView({
    doc: { getElementById: (id) => modalEls[id] || null },
    workspace: { name: 'Solony', issueViews: [] },
    initialQuery: 'is:open priority:P0 label:bug',
    apiCall: async (_url, _method, body) => {
      savedConfigBody = body;
      return { mode: 'WORKSPACE', workspace: { name: 'Solony', issueViews: body.issueViews } };
    },
    onCompleted: (_st, viewMeta) => { savedViewMeta = viewMeta; }
  });
  await submitSaveView();
  assert.deepEqual(savedConfigBody, {
    issueViews: [{ id: 'critical-bugs', name: 'Critical Bugs', query: 'is:open priority:P0 label:bug' }]
  });
  assert.equal(savedViewMeta.id, 'critical-bugs');

  // 5. Failure paths (2+ per new UI helper)
  assert.throws(() => resolveWorkspaceIssueViews('bad'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveInitialIssuesViewState('bad'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveInitialIssuesViewState(null, 123), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => persistIssuesViewState(null, null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => persistIssuesViewState('bad', { viewId: 'all', query: '' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveActiveIssueViewId('bad'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveActiveIssueViewId([], 123), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => filterIssuesForUi(null, 'is:open'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => filterIssuesForUi([], null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssueSavedViewsBar(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssueSavedViewsBar([]), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssuesSearchBar(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssuesSearchBar({ searchQuery: 123 }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => buildSaveIssueViewForm(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => buildSaveIssueViewForm({ query: 42 }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => promptSaveIssueView(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => promptSaveIssueView({ doc: { getElementById: () => null }, workspace: null, apiCall: () => {}, onCompleted: () => {} }), { name: 'TypeError', message: /CRITICAL:/ });
});

test('UI Visual Refresh & Native Host Theme (#143, #152): --sol-* host tokens, removed top-bar brand-logo, flat hairline Issues list, bundle layers icon, cutout-safe status circles, right-aligned colorless pills, and 3px left-accent Worker cards', () => {
  const { renderIssueRow, renderIssueBundleRow, renderActiveWorkerButton, renderIssueStatusIconSvg } = globalThis.SolonyCards;
  const sidecarDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel');
  const indexHtml = fs.readFileSync(path.join(sidecarDir, 'ui', 'index.html'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(sidecarDir, 'ui', 'styles.css'), 'utf8');
  const tabsCss = fs.readFileSync(path.join(sidecarDir, 'ui', 'tabs.css'), 'utf8');

  // 1. Canvas & Brand Chrome (top-bar brand-logo removed; native host variables bound)
  assert.doesNotMatch(indexHtml, /class="brand-logo"/);
  assert.match(stylesCss, /--sol-bg-canvas:\s*var\(--content,\s*var\(--background,/);
  assert.match(stylesCss, /--sol-accent:\s*var\(--accent,/);
  assert.match(tabsCss, /\.tab-btn\.active\s+\.tab-count\s*\{[^}]*color:\s*var\(--sol-accent\);/s);

  // 2. Flat box-free Issues sections & hairline rows
  assert.match(stylesCss, /\.roadmap-section-header\s*\{[^}]*background:\s*transparent;/s);
  assert.match(stylesCss, /\.roadmap-list\s*\{[^}]*border:\s*none;[^}]*background:\s*transparent;/s);

  // 3. Bundle header: layers SVG icon + title + neutral slug pill without "bundle:" prefix
  const bundleHtml = renderIssueBundleRow({
    bundle: 'ui-visual-refresh',
    title: 'UI Visual Refresh',
    items: [
      { number: 142, title: 'Startup loading screen', state: 'OPEN', type: 'feature', labels: ['enhancement', 'P2'] },
      { number: 143, title: 'Visual refresh', state: 'OPEN', type: 'bug', labels: ['bug', 'P1'] }
    ]
  });
  assert.match(bundleHtml, /class="issue-bundle-icon\b/);
  assert.match(bundleHtml, /<span class="inline-pill issue-bundle-pill"[^>]*>ui-visual-refresh<\/span>/);
  assert.doesNotMatch(bundleHtml, /<span class="inline-pill issue-bundle-pill"[^>]*>bundle:ui-visual-refresh<\/span>/);

  // 4. Right-aligned colorless bug/feature pills before AI sparkle column
  const rowHtml = renderIssueRow({
    number: 143,
    title: 'Visual refresh',
    state: 'OPEN',
    type: 'bug',
    labels: ['bug', 'P2', 'model:neon']
  });
  const rightSection = rowHtml.split('class="roadmap-right"')[1] || '';
  assert.match(rightSection, /class="inline-pill issue-type-pill is-bug"[^>]*>bug<\/span>/);
  assert.ok(rightSection.indexOf('issue-type-pill') < rightSection.indexOf('roadmap-model-icon'));
  assert.match(stylesCss, /\.issue-type-pill,[\s\S]*?\.issue-type-pill\.is-feature,[\s\S]*?\{[^}]*background:\s*var\(--sol-bg-muted\);[^}]*color:\s*var\(--sol-text-secondary\);/s);

  // 5. Monochrome status circles adapt cleanly to light/dark canvas & popover cutouts
  assert.match(stylesCss, /\.issue-status-svg\.is-todo\s*\{\s*color:\s*var\(--sol-text-primary\);\s*\}/);
  assert.match(stylesCss, /\.issue-status-svg\.is-in_progress\s*\{\s*color:\s*var\(--sol-text-primary\);\s*\}/);
  assert.match(stylesCss, /\.issue-status-svg\.is-done\s*\{\s*color:\s*var\(--sol-status-success\);\s*\}/);
  assert.match(stylesCss, /\.issue-status-svg\.is-canceled\s*\{\s*color:\s*var\(--sol-text-muted\);\s*\}/);
  assert.match(renderIssueStatusIconSvg('done'), /stroke="var\(--sol-status-cutout, var\(--sol-bg-canvas\)\)"/);

  // 6. Live worker indicator includes waiting amber-yellow (--sol-status-warning) state
  const waitingBtnHtml = renderActiveWorkerButton(60, [
    { conversationId: 'w-wait', title: 'Waiting worker', isWorking: false, isWaitingForUser: true, status: 'WAITING_FOR_USER' }
  ]);
  assert.match(waitingBtnHtml, /class="active-worker-btn is-waiting"/);
  assert.match(waitingBtnHtml, /class="active-worker-sparkle is-waiting"/);
  assert.match(waitingBtnHtml, /class="issue-progress-ring is-waiting"/);
  assert.match(stylesCss, /\.active-worker-sparkle\.is-waiting\s*\{\s*color:\s*var\(--sol-status-warning\);\s*\}/);
  assert.match(stylesCss, /\.issue-progress-ring\.is-waiting\s+\.issue-progress-ring-fill\s*\{\s*stroke:\s*var\(--sol-status-warning\);\s*\}/);

  // 7. Workers tab neutral card surface + 3px left status accent bars (#152)
  assert.match(stylesCss, /\.project-card\s*\{[^}]*border-left:\s*3px solid var\(--sol-border-strong\);[^}]*background:\s*var\(--sol-bg-card\);/s);
  assert.match(stylesCss, /\.project-card\[data-status-tone="working"\][^}]*border-left-color:\s*var\(--sol-status-success\);/s);
  assert.match(stylesCss, /\.project-card\[data-status-tone="waiting"\][^}]*border-left-color:\s*var\(--sol-status-warning\);/s);
  assert.match(stylesCss, /\.project-card\[data-status-tone="stalled"\][^}]*border-left-color:\s*var\(--sol-status-error\);/s);

  // 8. Failure paths
  assert.throws(() => renderActiveWorkerButton(Number.NaN, []), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssueStatusIconSvg('unknown-state'), { name: 'TypeError', message: /CRITICAL:/ });
});

test('Typography Standardization (#145) - Happy Path: enforces strictly 2 font-size tokens across UI CSS and inline styles', () => {
  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui');
  const stylesCss = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');
  const tabsCss = fs.readFileSync(path.join(uiDir, 'tabs.css'), 'utf8');

  // 1. :root defines strictly --font-size-normal and --font-size-small (scaled by --app-font-scale)
  assert.match(stylesCss, /--font-size-normal:\s*(?:13px|calc\(13px \* var\(--app-font-scale,\s*1\)\));/);
  assert.match(stylesCss, /--font-size-small:\s*(?:11px|calc\(11px \* var\(--app-font-scale,\s*1\)\));/);
  const rootMatch = stylesCss.match(/:root\s*\{([^}]*)\}/s);
  assert.ok(rootMatch, ':root block must exist in styles.css');
  const customFontVars = [...rootMatch[1].matchAll(/(--font-size-[a-z0-9-]+)\s*:/gi)].map((m) => m[1]);
  assert.deepEqual(customFontVars.sort(), ['--font-size-normal', '--font-size-small']);

  // 2. Every font-size declaration in CSS and UI JS files uses only var(--font-size-normal) or var(--font-size-small)
  const uiFiles = ['styles.css', 'tabs.css', 'primitives.js', 'app.js', 'modals.js', 'cards.js'];
  const allowedValues = new Set(['var(--font-size-normal)', 'var(--font-size-small)']);
  const violations = [];

  for (const fileName of uiFiles) {
    const content = fs.readFileSync(path.join(uiDir, fileName), 'utf8');
    const lines = content.split(/\r?\n/);
    lines.forEach((line, index) => {
      const matches = [...line.matchAll(/\bfont-size\s*:\s*([^;}"']+)/gi)];
      for (const m of matches) {
        const val = m[1].trim();
        if (!allowedValues.has(val)) {
          violations.push(`${fileName}:${index + 1}: font-size: ${val}`);
        }
      }
    });
  }

  assert.deepEqual(violations, [], `Found non-standard font-size declarations:\n${violations.join('\n')}`);
  assert.match(stylesCss, /font-size:\s*var\(--font-size-normal\)/);
  assert.match(stylesCss, /font-size:\s*var\(--font-size-small\)/);
  assert.match(tabsCss, /font-size:\s*var\(--font-size-normal\)/);
  assert.match(tabsCss, /font-size:\s*var\(--font-size-small\)/);
});

test('Collapsible Issues search/views drawer, toggle button, shortcuts, and active-filter chip (#146) - Happy Path & Failure Paths', () => {
  const { renderIssuesActiveFilterChip, renderWorkspaceTabPanel } = globalThis.SolonyCards;
  const { reconcileIssuesPanel } = globalThis.SolonyReconciler;

  // 1. Direct helper tests for renderIssuesActiveFilterChip
  assert.equal(renderIssuesActiveFilterChip({ searchQuery: '', isExpanded: false }), '');
  assert.equal(renderIssuesActiveFilterChip({ searchQuery: 'is:open', isExpanded: true }), '');

  const viewChipHtml = renderIssuesActiveFilterChip({
    searchQuery: 'is:open priority:<=P2',
    activeView: { id: 'high-priority', name: 'High Priority (<=P2)', query: 'is:open priority:<=P2' },
    isExpanded: false
  });
  assert.match(viewChipHtml, /data-issues-active-filter-chip="true"/);
  assert.match(viewChipHtml, /High Priority \(&lt;=P2\)/);
  assert.match(viewChipHtml, /id="btn-clear-active-issue-filter"/);

  const searchChipHtml = renderIssuesActiveFilterChip({
    searchQuery: 'teal dot',
    activeView: null,
    isExpanded: false
  });
  assert.match(searchChipHtml, /data-issues-active-filter-chip="true"/);
  assert.match(searchChipHtml, /search: &quot;teal dot&quot;/);
  assert.match(searchChipHtml, /id="btn-clear-active-issue-filter"/);

  // 2. renderWorkspaceTabPanel collapsed by default with no active filter
  const baseState = {
    workspace: {
      name: 'Solony',
      issues: [
        { number: 1, title: 'Sample bug', state: 'OPEN', labels: ['bug', 'P2'] }
      ]
    },
    atomicProjects: [],
    scratchSessions: []
  };
  const collapsedDefaultHtml = renderWorkspaceTabPanel(baseState, { activeTab: 'issues', scratchExpanded: false });
  assert.match(collapsedDefaultHtml, /id="btn-toggle-issues-filters"/);
  assert.match(collapsedDefaultHtml, /aria-expanded="false"/);
  assert.match(collapsedDefaultHtml, /class="issues-toolbar-stack is-collapsed"\s+hidden\s+aria-hidden="true"/);
  assert.doesNotMatch(collapsedDefaultHtml, /has-active-filter/);
  assert.doesNotMatch(collapsedDefaultHtml, /issues-filter-active-dot/);
  assert.doesNotMatch(collapsedDefaultHtml, /data-issues-active-filter-chip/);

  // 3. Collapsed with active Saved View shows teal dot + removable chip
  const collapsedActiveViewHtml = renderWorkspaceTabPanel(baseState, {
    activeTab: 'issues',
    scratchExpanded: false,
    issuesFiltersExpanded: false,
    activeIssueViewId: 'high-priority',
    issuesSearchQuery: 'is:open priority:<=P2'
  });
  assert.match(collapsedActiveViewHtml, /issues-filter-toggle-btn has-active-filter/);
  assert.match(collapsedActiveViewHtml, /issues-filter-active-dot/);
  assert.match(collapsedActiveViewHtml, /data-issues-active-filter-chip="true"/);
  assert.match(collapsedActiveViewHtml, /High Priority \(&lt;=P2\)/);

  // 4. Expanded state shows drawer and hides active-filter chip / collapsed dot
  const expandedHtml = renderWorkspaceTabPanel(baseState, {
    activeTab: 'issues',
    scratchExpanded: false,
    issuesFiltersExpanded: true,
    issuesSearchQuery: 'is:open priority:<=P2'
  });
  assert.match(expandedHtml, /issues-filter-toggle-btn is-expanded/);
  assert.match(expandedHtml, /aria-expanded="true"/);
  assert.match(expandedHtml, /<div class="issues-toolbar-stack">/);
  assert.doesNotMatch(expandedHtml, /issues-toolbar-stack is-collapsed/);
  assert.doesNotMatch(expandedHtml, /issues-filter-active-dot/);
  assert.doesNotMatch(expandedHtml, /data-issues-active-filter-chip/);

  // 5. Reconciler function is exported and validates inputs
  assert.equal(typeof reconcileIssuesPanel, 'function');

  // 6. Failure paths (2+ per new/updated helper)
  assert.throws(() => renderIssuesActiveFilterChip(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssuesActiveFilterChip([]), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssuesActiveFilterChip({ searchQuery: 123 }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssuesActiveFilterChip({ isExpanded: 'yes' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssuesActiveFilterChip({ activeView: [] }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(
    () => renderWorkspaceTabPanel(baseState, { activeTab: 'issues', scratchExpanded: false, issuesFiltersExpanded: 'yes' }),
    { name: 'TypeError', message: /CRITICAL:/ }
  );
});

test('Font-Family Standardization (#147) - Happy Path: enforces single UI font-family across all buttons and controls', () => {
  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui');
  const stylesCss = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');
  const tabsCss = fs.readFileSync(path.join(uiDir, 'tabs.css'), 'utf8');

  // 1. styles.css enforces font-family: inherit on button, input, select, textarea
  assert.match(
    stylesCss,
    /button,\s*input,\s*select,\s*textarea\s*\{[^}]*font-family:\s*inherit;/is,
    'styles.css must enforce font-family: inherit on button, input, select, textarea'
  );

  // 2. tabs.css enforces font-family: inherit on .tab-btn
  assert.match(
    tabsCss,
    /\.tab-btn\s*\{[^}]*font-family:\s*inherit;/is,
    'tabs.css must enforce font-family: inherit on .tab-btn'
  );

  // 3. Audit all font-family declarations across UI CSS and JS files
  const uiFiles = ['styles.css', 'tabs.css', 'primitives.js', 'app.js', 'modals.js', 'cards.js'];
  const allowedFontFamilies = new Set([
    'inherit',
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    'var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif)',
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    'var(--editor-font-family, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)'
  ]);
  const violations = [];

  for (const fileName of uiFiles) {
    const content = fs.readFileSync(path.join(uiDir, fileName), 'utf8');
    const pattern = fileName.endsWith('.css')
      ? /\bfont-family\s*:\s*([^;}]+)/gi
      : /\bfont-family\s*:\s*([^;}"']+)/gi;
    const matches = [...content.matchAll(pattern)];
    for (const m of matches) {
      const val = m[1].replace(/\s+/g, ' ').trim();
      if (!allowedFontFamilies.has(val)) {
        violations.push(`${fileName}: font-family: ${val}`);
      }
    }
  }

  assert.deepEqual(violations, [], `Found non-standard font-family declarations:\n${violations.join('\n')}`);
});

test('Issues tab live worker overlay (#148) - Happy Path & Failure Paths: cached paginated issues transition idle -> active (80%) -> waiting -> completed (100%) -> archived (idle), including subIssues and bundles', () => {
  const {
    enrichIssueForUiIfNeeded,
    computeWorkerIssuesOverlaySignature,
    renderWorkspaceTabPanel
  } = globalThis.SolonyCards;

  // Cached paginated issues as returned by /api/github-issues before any worker launches
  const cachedIssues = [
    {
      number: 148,
      title: 'Cached standalone issue',
      state: 'OPEN',
      type: 'bug',
      labels: ['bug', 'P1', 'model:neon'],
      activeAtomicProjects: [],
      linkedCount: 0,
      isWorking: false,
      effectiveStatus: 'OPEN',
      progress: { percent: 0, source: 'DERIVED' }
    },
    {
      number: 149,
      title: 'Cached parent issue with sub-issue',
      state: 'OPEN',
      type: 'feature',
      labels: ['enhancement', 'P2'],
      activeAtomicProjects: [],
      linkedCount: 0,
      isWorking: false,
      effectiveStatus: 'OPEN',
      progress: { percent: 0, source: 'DERIVED' },
      subIssues: [
        {
          number: 150,
          title: 'Cached child sub-issue',
          state: 'OPEN',
          type: 'feature',
          parentIssueNumber: 149,
          labels: ['enhancement', 'P2'],
          activeAtomicProjects: [],
          linkedCount: 0,
          isWorking: false,
          effectiveStatus: 'OPEN',
          progress: { percent: 0, source: 'DERIVED' }
        }
      ]
    },
    {
      number: 151,
      title: 'Cached bundle member A',
      state: 'OPEN',
      type: 'bug',
      labels: ['bug', 'P1', 'bundle:overlay-fix'],
      activeAtomicProjects: [],
      linkedCount: 0,
      isWorking: false,
      effectiveStatus: 'OPEN',
      progress: { percent: 0, source: 'DERIVED' }
    },
    {
      number: 152,
      title: 'Cached bundle member B',
      state: 'OPEN',
      type: 'bug',
      labels: ['bug', 'P1', 'bundle:overlay-fix'],
      activeAtomicProjects: [],
      linkedCount: 0,
      isWorking: false,
      effectiveStatus: 'OPEN',
      progress: { percent: 0, source: 'DERIVED' }
    }
  ];

  const renderWithAtomics = (atomicProjects, issuesList = cachedIssues) => renderWorkspaceTabPanel(
    {
      workspace: {
        name: 'Solony',
        issuesDecoupled: true,
        issues: [],
        issuesSummary: { openCount: 4, closedCount: 0, version: 'v1:4:abcdef123456' }
      },
      atomicProjects,
      scratchSessions: [],
      availableModels: [{ id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' }]
    },
    {
      activeTab: 'issues',
      scratchExpanded: false,
      issuesList,
      expandedIssues: new Set([149]),
      issuesSections: { openExpanded: true, completedExpanded: false }
    }
  );

  // 1. Idle state (no active workers)
  const idleHtml = renderWithAtomics([]);
  assert.match(idleHtml, /data-issue-row-number="148"[\s\S]*?issue-status-svg is-todo/);
  assert.match(idleHtml, /data-new-sess-issue="148"/);
  assert.doesNotMatch(idleHtml, /class="active-worker-btn/);

  // 2. Active running worker at 80% on standalone #148, sub-issue #150, and bundle (#151, #152)
  const activeWorkers = [
    {
      conversationId: 'conv-148',
      title: 'Fix #148 live worker overlay',
      issue: '#148',
      issues: ['#148'],
      isWorking: true,
      model: 'gemini-4-neon-medium',
      progress: { percent: 80, status: 'IN_PROGRESS' }
    },
    {
      conversationId: 'conv-150',
      title: 'Work on sub-issue #150',
      issue: '#150',
      issues: ['#150'],
      isWorking: true,
      progress: { percent: 60, status: 'IN_PROGRESS' }
    },
    {
      conversationId: 'conv-bundle',
      title: 'Bundle Overlay Fix',
      issues: ['#151', '#152'],
      isWorking: true,
      progress: { percent: 40, status: 'IN_PROGRESS' }
    }
  ];
  const activeHtml = renderWithAtomics(activeWorkers);
  assert.match(activeHtml, /data-issue-row-number="148"[\s\S]*?issue-status-svg is-in_progress/);
  assert.match(activeHtml, /class="active-worker-btn is-working"[^>]*data-focus-worker="conv-148"[^>]*aria-label="View active worker in Workers tab \(80%\)"/);
  assert.doesNotMatch(activeHtml, /data-new-sess-issue="148"/);
  // Parent #149 rolls up sub-issue #150 progress (60%) and running state
  assert.match(activeHtml, /data-issue-row-number="150"[\s\S]*?data-focus-worker="conv-150"[^>]*aria-label="View active worker in Workers tab \(60%\)"/);
  // Bundle header reflects active bundle worker at 40%
  assert.match(activeHtml, /data-issue-bundle-group="overlay-fix"[\s\S]*?class="active-worker-btn is-working"[^>]*data-focus-worker="conv-bundle"[^>]*aria-label="View active worker in Workers tab \(40%\)"/);
  assert.doesNotMatch(activeHtml, /data-new-sess-bundle="overlay-fix"/);

  // 3. Waiting for user state
  const waitingWorkers = [
    {
      conversationId: 'conv-148',
      title: 'Fix #148 live worker overlay',
      issues: ['#148'],
      isWorking: false,
      isWaitingForUser: true,
      progress: { percent: 80, status: 'WAITING_FOR_USER' }
    }
  ];
  const waitingHtml = renderWithAtomics(waitingWorkers);
  assert.match(waitingHtml, /class="active-worker-btn is-waiting"[^>]*data-focus-worker="conv-148"[^>]*aria-label="View active worker in Workers tab \(80%\)"/);

  // 4. Completed worker at 100%
  const completedWorkers = [
    {
      conversationId: 'conv-148',
      title: 'Fix #148 live worker overlay',
      issues: ['#148'],
      isWorking: false,
      progress: { percent: 100, status: 'COMPLETED' }
    }
  ];
  const completedHtml = renderWithAtomics(completedWorkers);
  assert.match(completedHtml, /class="active-worker-btn is-completed"[^>]*data-focus-worker="conv-148"[^>]*aria-label="View active worker in Workers tab \(100%\)"/);

  // 5. Archived worker (atomicProjects: []) reverts back to idle even if the cached issue had stale active fields
  const staleActiveCached = [
    {
      ...cachedIssues[0],
      activeAtomicProjects: [completedWorkers[0]],
      linkedCount: 1,
      isWorking: true,
      effectiveStatus: 'IN_PROGRESS',
      progress: { percent: 100, source: 'DERIVED' }
    }
  ];
  const archivedHtml = renderWithAtomics([], staleActiveCached);
  assert.match(archivedHtml, /data-issue-row-number="148"[\s\S]*?issue-status-svg is-todo/);
  assert.match(archivedHtml, /data-new-sess-issue="148"/);
  assert.doesNotMatch(archivedHtml, /class="active-worker-btn/);

  // 6. computeWorkerIssuesOverlaySignature detects changes in linked issues, isWorking, waitingForUser, and progress.percent
  const sigIdle = computeWorkerIssuesOverlaySignature([]);
  const sigActive = computeWorkerIssuesOverlaySignature(activeWorkers);
  const sigWaiting = computeWorkerIssuesOverlaySignature(waitingWorkers);
  const sigCompleted = computeWorkerIssuesOverlaySignature(completedWorkers);
  const sigProgressBump = computeWorkerIssuesOverlaySignature([
    { ...activeWorkers[0], progress: { percent: 85, status: 'IN_PROGRESS' } },
    activeWorkers[1],
    activeWorkers[2]
  ]);
  const sigIssueChange = computeWorkerIssuesOverlaySignature([
    { ...activeWorkers[0], issue: '#999', issues: ['#999'] },
    activeWorkers[1],
    activeWorkers[2]
  ]);
  assert.notEqual(sigIdle, sigActive);
  assert.notEqual(sigActive, sigWaiting);
  assert.notEqual(sigWaiting, sigCompleted);
  assert.notEqual(sigActive, sigProgressBump);
  assert.notEqual(sigActive, sigIssueChange);

  // Verify app.js wires computeWorkerIssuesOverlaySignature into computeStateSignature
  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui');
  const appJs = fs.readFileSync(path.join(uiDir, 'app.js'), 'utf8');
  assert.match(appJs, /computeStateSignature[\s\S]*?computeWorkerIssuesOverlaySignature/);

  // 7. Failure paths (2+ per exported helper)
  assert.throws(() => enrichIssueForUiIfNeeded(null, []), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => enrichIssueForUiIfNeeded([], []), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => enrichIssueForUiIfNeeded({ number: 148 }, 'not-an-array'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => computeWorkerIssuesOverlaySignature('not-an-array'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => computeWorkerIssuesOverlaySignature(['bad-entry']), { name: 'TypeError', message: /CRITICAL:/ });
});

test('Single 4-point AI spark icon with hybrid outlined/filled states (#149) - Happy Path & Failure Paths', () => {
  const expectedPath = 'M8 1.2 C8.5 5.4 10.6 7.5 14.8 8 C10.6 8.5 8.5 10.6 8 14.8 C7.5 10.6 5.4 8.5 1.2 8 C5.4 7.5 7.5 5.4 8 1.2 Z';
  const aiSvg = globalThis.SolonyChipPicker.AI_MODEL_SVG;

  // 1. Single 4-point spark SVG in SolonyChipPicker, cards, and modals
  assert.match(aiSvg, /viewBox="0 0 16 16"/);
  assert.match(aiSvg, /fill="none"/);
  assert.match(aiSvg, /stroke="currentColor"/);
  assert.match(aiSvg, /stroke-width="1\.45"/);
  assert.match(aiSvg, /stroke-linejoin="round"/);
  assert.equal(aiSvg.includes(expectedPath), true);
  assert.equal((aiSvg.match(/<path\b/g) || []).length, 1);
  assert.doesNotMatch(aiSvg, /M19 15/);

  // 2. Consistent across Issues tab idle icon, active worker button, and Workers tab active card
  const idleIconHtml = renderRecommendedModelIcon('hydrogen', [], { showDefault: true });
  const activeBtnHtml = globalThis.SolonyCards.renderActiveWorkerButton(50, [{ conversationId: 'w-149', title: 'Spark worker', isWorking: true }]);
  const activeCardHtml = renderSessionCard({
    conversationId: 'w-149',
    title: '[#149] Spark worker',
    isWorking: true,
    progress: { percent: 50, status: 'IN_PROGRESS' },
    git: { branch: 'feat/issue-149', uncommittedFiles: 0 }
  }, false);
  for (const snippet of [idleIconHtml, activeBtnHtml, activeCardHtml]) {
    assert.equal(snippet.includes(expectedPath), true);
    assert.doesNotMatch(snippet, /M19 15/);
  }

  // 3. CSS hybrid fill rules: outlined by default, solid filled when active/working
  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui');
  const css = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');
  assert.match(css, /\.meta-icon\.ai-model-icon\s*\{[^}]*stroke-width:\s*1\.45;[^}]*stroke-linejoin:\s*round;/s);
  assert.match(css, /\.roadmap-model-icon\.is-working \.ai-model-icon\s*\{[^}]*fill:\s*currentColor;[^}]*stroke:\s*none;/s);
  assert.match(css, /\.card-progress-sparkle \.ai-model-icon\s*\{[^}]*fill:\s*currentColor;[^}]*stroke:\s*none;/s);
  assert.match(css, /\.active-worker-sparkle\.is-working \.ai-model-icon\s*\{[^}]*fill:\s*currentColor;[^}]*stroke:\s*none;/s);

  // 4. Failure paths
  assert.throws(() => renderRecommendedModelIcon('hydrogen', [], 'bad-opts'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => globalThis.SolonyCards.renderActiveWorkerButton(Number.NaN, []), { name: 'TypeError', message: /CRITICAL:/ });
});

test('Compact [⇅] button and 2-part Group By / Order By drawer on Issues tab (#150) - Happy Path & Failure Paths', () => {
  const {
    resolveInitialIssuesGroupOrder,
    persistIssuesGroupOrder,
    isNonDefaultIssuesGroupOrder,
    renderIssuesSortToggleButton,
    renderIssuesSortDrawer,
    sortIssueEntriesByOrder,
    groupOpenIssuesByMode
  } = globalThis.SolonyCards;

  // 1. Per-workspace localStorage persistence & defaults (Wave + Issue #)
  const storeMap = new Map();
  const mockStorage = {
    getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => { storeMap.set(k, String(v)); }
  };
  assert.deepEqual(resolveInitialIssuesGroupOrder(mockStorage, 'solony'), { groupBy: 'wave', orderBy: 'number' });
  assert.deepEqual(persistIssuesGroupOrder(mockStorage, { groupBy: 'priority', orderBy: 'newest' }, 'solony'), { groupBy: 'priority', orderBy: 'newest' });
  assert.deepEqual(resolveInitialIssuesGroupOrder(mockStorage, 'solony'), { groupBy: 'priority', orderBy: 'newest' });
  assert.equal(isNonDefaultIssuesGroupOrder('wave', 'number'), false);
  assert.equal(isNonDefaultIssuesGroupOrder('priority', 'number'), true);
  assert.equal(isNonDefaultIssuesGroupOrder('wave', 'oldest'), true);

  // 2. Compact [⇅] toggle button shows Solony Teal dot only when non-default AND collapsed
  const defaultBtnHtml = renderIssuesSortToggleButton({ isExpanded: false, groupBy: 'wave', orderBy: 'number' });
  assert.match(defaultBtnHtml, /id="btn-toggle-issues-sort"/);
  assert.doesNotMatch(defaultBtnHtml, /issues-sort-active-dot/);

  const customCollapsedBtnHtml = renderIssuesSortToggleButton({ isExpanded: false, groupBy: 'priority', orderBy: 'newest' });
  assert.match(customCollapsedBtnHtml, /has-active-filter/);
  assert.match(customCollapsedBtnHtml, /issues-sort-active-dot/);

  const customExpandedBtnHtml = renderIssuesSortToggleButton({ isExpanded: true, groupBy: 'priority', orderBy: 'newest' });
  assert.match(customExpandedBtnHtml, /is-expanded/);
  assert.doesNotMatch(customExpandedBtnHtml, /issues-sort-active-dot/);

  // 3. 2-part inline drawer renders GROUP BY, ORDER BY, and Reset button
  const defaultDrawerHtml = renderIssuesSortDrawer({ isExpanded: true, groupBy: 'wave', orderBy: 'number' });
  assert.match(defaultDrawerHtml, /GROUP BY/);
  assert.match(defaultDrawerHtml, /ORDER BY/);
  assert.match(defaultDrawerHtml, /data-issues-group-by="wave"[^>]*aria-pressed="true"/);
  assert.match(defaultDrawerHtml, /data-issues-order-by="number"[^>]*aria-pressed="true"/);
  assert.match(defaultDrawerHtml, /id="btn-reset-issues-sort"[^>]*disabled/);

  const activeDrawerHtml = renderIssuesSortDrawer({ isExpanded: true, groupBy: 'created', orderBy: 'oldest' });
  assert.match(activeDrawerHtml, /data-issues-group-by="created"[^>]*aria-pressed="true"/);
  assert.match(activeDrawerHtml, /data-issues-order-by="oldest"[^>]*aria-pressed="true"/);
  assert.doesNotMatch(activeDrawerHtml, /id="btn-reset-issues-sort"[^>]*disabled/);

  // 4. Client-side ordering & grouping helpers (priority, created, none)
  const nowMs = Date.parse('2026-11-24T12:00:00Z');
  const sampleIssues = [
    { number: 30, title: 'Low older', state: 'OPEN', priority: 'P3', createdAt: '2026-09-01T00:00:00Z', subIssues: [] },
    { number: 10, title: 'Urgent today', state: 'OPEN', priority: 'P0', createdAt: '2026-11-24T10:00:00Z', subIssues: [] },
    { number: 20, title: 'No priority week', state: 'OPEN', priority: null, createdAt: '2026-11-20T00:00:00Z', subIssues: [] }
  ];
  assert.deepEqual(sortIssueEntriesByOrder(sampleIssues, 'priority').map((i) => i.number), [10, 30, 20]);
  assert.deepEqual(sortIssueEntriesByOrder(sampleIssues, 'newest').map((i) => i.number), [10, 20, 30]);
  assert.deepEqual(sortIssueEntriesByOrder(sampleIssues, 'oldest').map((i) => i.number), [30, 20, 10]);
  assert.deepEqual(sortIssueEntriesByOrder(sampleIssues, 'number').map((i) => i.number), [10, 20, 30]);

  const prioGroups = groupOpenIssuesByMode(sampleIssues, 'priority', { nowMs });
  assert.equal(prioGroups.hasGroups, true);
  assert.deepEqual(prioGroups.groups.map((g) => g.title), ['P0 · Urgent', 'P3 · Low', 'No Priority']);

  const createdGroups = groupOpenIssuesByMode(sampleIssues, 'created', { nowMs });
  assert.equal(createdGroups.hasGroups, true);
  assert.deepEqual(createdGroups.groups.map((g) => g.title), ['Today', 'This Week', 'Older']);

  const noneGroups = groupOpenIssuesByMode(sampleIssues, 'none', { nowMs });
  assert.equal(noneGroups.hasGroups, false);
  assert.equal(noneGroups.groups.length, 0);

  // 5. renderWorkspaceTabPanel replaces select-issues-sort with compact button + drawer
  const panelHtml = renderWorkspaceTabPanel(
    { workspace: { name: 'Solony', issues: sampleIssues } },
    { activeTab: 'issues', scratchExpanded: false, issuesGroupBy: 'priority', issuesOrderBy: 'newest', issuesSortDrawerExpanded: true, nowMs }
  );
  assert.doesNotMatch(panelHtml, /id="select-issues-sort"/);
  assert.match(panelHtml, /id="btn-toggle-issues-sort"/);
  assert.match(panelHtml, /id="issues-sort-drawer"/);
  assert.match(panelHtml, /P0 · Urgent/);
  assert.match(panelHtml, /No Priority/);

  // 6. Failure paths (2+ per exported helper)
  assert.throws(() => resolveInitialIssuesGroupOrder(/** @type {any} */ ({}), 'solony'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveInitialIssuesGroupOrder(null, /** @type {any} */ (123)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => persistIssuesGroupOrder(null, { groupBy: 'invalid', orderBy: 'number' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => persistIssuesGroupOrder(null, { groupBy: 'wave', orderBy: 'invalid' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssuesSortToggleButton(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssuesSortToggleButton(/** @type {any} */ ([])), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssuesSortDrawer({ groupBy: 'bogus' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssuesSortDrawer({ orderBy: 'bogus' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => sortIssueEntriesByOrder(/** @type {any} */ ('bad'), 'number'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => sortIssueEntriesByOrder([], /** @type {any} */ ('bogus')), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => groupOpenIssuesByMode(/** @type {any} */ (null), 'wave'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => groupOpenIssuesByMode([], /** @type {any} */ ('bogus')), { name: 'TypeError', message: /CRITICAL:/ });
});

test('Bundle layers icon collapse/expand toggle & fanned-to-dense animation (#151) - Happy Path & Failure Paths', () => {
  const {
    resolveInitialCollapsedIssueBundles,
    persistCollapsedIssueBundles,
    renderIssueBundleRow,
    renderWorkspaceTabPanel
  } = globalThis.SolonyCards;

  // 1. Storage helpers: default empty Set, per-workspace isolation, normalization, corrupted JSON fallback
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v)
  };
  assert.deepEqual(Array.from(resolveInitialCollapsedIssueBundles(null, 'ws-a')), []);
  assert.deepEqual(Array.from(resolveInitialCollapsedIssueBundles(mockStorage, 'ws-a')), []);

  const savedWsA = persistCollapsedIssueBundles(mockStorage, new Set([' UI-Polish ', 'auth-flow']), 'ws-a');
  assert.deepEqual(Array.from(savedWsA).sort(), ['auth-flow', 'ui-polish']);
  assert.deepEqual(Array.from(resolveInitialCollapsedIssueBundles(mockStorage, 'ws-a')).sort(), ['auth-flow', 'ui-polish']);
  assert.deepEqual(Array.from(resolveInitialCollapsedIssueBundles(mockStorage, 'ws-b')), []);

  store.set('solony.collapsedIssueBundles:ws-corrupt', '{bad-json');
  assert.deepEqual(Array.from(resolveInitialCollapsedIssueBundles(mockStorage, 'ws-corrupt')), []);

  // 2. renderIssueBundleRow default expanded state: clickable 3-path SVG button, no chevron, sublist visible
  const bundleGroup = {
    isBundleGroup: true,
    bundle: 'ui-polish',
    title: 'UI Polish',
    recommendedModel: 'hydrogen',
    completedCount: 1,
    totalCount: 3,
    items: [
      { number: 132, title: 'First member', state: 'OPEN' },
      { number: 135, title: 'Second member', state: 'OPEN' }
    ]
  };
  const expandedHtml = renderIssueBundleRow(bundleGroup);
  assert.match(expandedHtml, /class="roadmap-group issue-group issue-bundle-group"\s+data-issue-bundle-group="ui-polish"/);
  assert.match(expandedHtml, /<button[^>]*class="icon-btn issue-bundle-toggle-btn"[^>]*data-toggle-issue-bundle="ui-polish"[^>]*aria-expanded="true"[^>]*title="Collapse bundle"/);
  assert.match(expandedHtml, /class="issue-bundle-icon bundle-stack-icon"/);
  assert.match(expandedHtml, /class="bundle-layer bundle-layer-top"/);
  assert.match(expandedHtml, /class="bundle-layer bundle-layer-mid"/);
  assert.match(expandedHtml, /class="bundle-layer bundle-layer-bot"/);
  assert.doesNotMatch(expandedHtml, /data-toggle-issue-bundle="ui-polish"[^>]*>[▾▸]/);
  assert.match(expandedHtml, /id="issue-bundle-sublist-ui-polish" class="roadmap-sublist issue-bundle-sublist">/);

  // 3. renderIssueBundleRow collapsed state: is-collapsed class, aria-expanded="false", hidden sublist, header metadata preserved
  const collapsedHtml = renderIssueBundleRow(bundleGroup, {
    collapsedIssueBundles: new Set(['ui-polish'])
  });
  assert.match(collapsedHtml, /class="roadmap-group issue-group issue-bundle-group is-collapsed"\s+data-issue-bundle-group="ui-polish"/);
  assert.match(collapsedHtml, /data-toggle-issue-bundle="ui-polish"[^>]*aria-expanded="false"[^>]*title="Expand bundle"/);
  assert.match(collapsedHtml, /id="issue-bundle-sublist-ui-polish" class="roadmap-sublist issue-bundle-sublist hidden" hidden aria-hidden="true"/);
  assert.match(collapsedHtml, /UI Polish/);
  assert.match(collapsedHtml, /class="inline-pill issue-bundle-pill"[^>]*>ui-polish<\/span>/);
  assert.match(collapsedHtml, /#132/);
  assert.match(collapsedHtml, /#135/);
  assert.match(collapsedHtml, /1\/3/);
  assert.match(collapsedHtml, /data-new-sess-bundle="ui-polish"/);

  // 4. renderWorkspaceTabPanel threads collapsedIssueBundles down to bundle rows
  const panelHtml = renderWorkspaceTabPanel(
    {
      workspace: {
        workspaceId: 'ws-a',
        name: 'Solony',
        issues: [
          { number: 132, title: 'First member', state: 'OPEN', labels: ['enhancement', 'P2', 'bundle:ui-polish'] },
          { number: 135, title: 'Second member', state: 'OPEN', labels: ['enhancement', 'P2', 'bundle:ui-polish'] }
        ]
      }
    },
    {
      activeTab: 'issues',
      scratchExpanded: false,
      collapsedIssueBundles: new Set(['ui-polish'])
    }
  );
  assert.match(panelHtml, /data-issue-bundle-group="ui-polish"/);
  assert.match(panelHtml, /issue-bundle-group is-collapsed/);
  assert.match(panelHtml, /data-toggle-issue-bundle="ui-polish"[^>]*aria-expanded="false"/);

  // 5. CSS & app.js wiring checks
  const testRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const cssSrc = fs.readFileSync(path.join(testRepoRoot, 'sidecars', 'solony-panel', 'ui', 'styles.css'), 'utf8');
  assert.match(cssSrc, /\.bundle-stack-icon\s+\.bundle-layer\s*\{[\s\S]*?transition:\s*transform 200ms cubic-bezier\(0\.22,\s*1,\s*0\.36,\s*1\)/);
  assert.match(cssSrc, /translateY\(2\.1px\)/);
  assert.match(cssSrc, /translateY\(-1\.8px\)/);
  assert.match(cssSrc, /fill-opacity:\s*0\.18/);

  const appSrc = fs.readFileSync(path.join(testRepoRoot, 'sidecars', 'solony-panel', 'ui', 'app.js'), 'utf8');
  assert.match(appSrc, /resolveInitialCollapsedIssueBundles/);
  assert.match(appSrc, /persistCollapsedIssueBundles/);
  assert.match(appSrc, /\[data-toggle-issue-bundle\]/);

  // 6. Failure paths (2+ per exported helper & option)
  assert.throws(() => resolveInitialCollapsedIssueBundles(/** @type {any} */ ({}), 'ws-a'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveInitialCollapsedIssueBundles(null, /** @type {any} */ (123)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => persistCollapsedIssueBundles(/** @type {any} */ ({}), new Set()), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => persistCollapsedIssueBundles(null, /** @type {any} */ ('ui-polish')), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => persistCollapsedIssueBundles(null, /** @type {any} */ ([123])), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => persistCollapsedIssueBundles(null, new Set(), /** @type {any} */ (456)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssueBundleRow(bundleGroup, { collapsedIssueBundles: /** @type {any} */ (['ui-polish']) }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderWorkspaceTabPanel({ workspace: { name: 'Solony', issues: [] } }, { activeTab: 'issues', scratchExpanded: false, collapsedIssueBundles: /** @type {any} */ ('bad') }), { name: 'TypeError', message: /CRITICAL:/ });
});

test('UI Bug (#155): suppresses redundant native title tooltips on hover-opened and open click-opened popover triggers', () => {
  const { renderIssueRow } = globalThis.SolonyCards;
  const sampleIssue = {
    number: 155,
    title: 'Suppress redundant native tooltips',
    state: 'OPEN',
    labels: ['bug', 'P1', 'model:hydrogen'],
    priority: 'P1',
    model: 'hydrogen'
  };
  const models = [{ id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' }];

  // 1. Click-opened issue pickers: keep title at rest, suppress title while open
  const statusClosed = renderIssueRow(sampleIssue, { availableModels: models, openIssuePickerKey: null });
  assert.match(statusClosed, /data-issue-status-toggle="155"[^>]*title="/);
  assert.match(statusClosed, /data-issue-priority-toggle="155"[^>]*title="/);
  assert.match(statusClosed, /data-issue-model-toggle="155"[^>]*title="/);

  const statusOpen = renderIssueRow(sampleIssue, { availableModels: models, openIssuePickerKey: 'status:155' });
  assert.doesNotMatch(statusOpen, /data-issue-status-toggle="155"[^>]*title=/);
  assert.match(statusOpen, /data-issue-status-toggle="155"[^>]*aria-expanded="true"/);

  const priorityOpen = renderIssueRow(sampleIssue, { availableModels: models, openIssuePickerKey: 'priority:155' });
  assert.doesNotMatch(priorityOpen, /data-issue-priority-toggle="155"[^>]*title=/);
  assert.match(priorityOpen, /data-issue-priority-toggle="155"[^>]*aria-expanded="true"/);

  const modelOpen = renderIssueRow(sampleIssue, { availableModels: models, openIssuePickerKey: 'model:155' });
  assert.doesNotMatch(modelOpen, /data-issue-model-toggle="155"[^>]*title=/);
  assert.match(modelOpen, /data-issue-model-toggle="155"[^>]*aria-expanded="true"/);

  // 2. Worker card overflow & silence-alert chevron: keep title at rest, suppress while open
  const waitingSess = {
    conversationId: 'sess-155',
    title: 'Worker 155',
    status: 'WAITING_FOR_USER',
    isWaitingForUser: true,
    isLinkedWorktree: true,
    worktreePath: 'C:/repo/.solony/worktrees/155',
    git: { branch: 'feat/155', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
  };
  const cardClosed = renderSessionCard(waitingSess, false, {});
  assert.match(cardClosed, /data-overflow-toggle="sess:sess-155"[^>]*title="Worker actions"/);
  assert.match(cardClosed, /data-overflow-toggle="silence:sess-155"[^>]*title="Silence alert"/);
  assert.doesNotMatch(cardClosed, /data-git-chip-toggle="sess-155"[^>]*title=/);

  const cardOverflowOpen = renderSessionCard(waitingSess, false, { openOverflowMenuId: 'sess:sess-155' });
  assert.doesNotMatch(cardOverflowOpen, /data-overflow-toggle="sess:sess-155"[^>]*title=/);

  const cardSilenceOpen = renderSessionCard(waitingSess, false, { openOverflowMenuId: 'silence:sess-155' });
  assert.doesNotMatch(cardSilenceOpen, /data-overflow-toggle="silence:sess-155"[^>]*title=/);

  // 3. Program workspace header overflow: keep title at rest, suppress while open
  const portfolioState = {
    mode: 'PROGRAM',
    program: { name: 'Program' },
    workspaces: [{
      workspaceId: 'ws-155',
      name: 'Solony',
      path: 'C:/repo/solony',
      board: { atomicProjects: [waitingSess], scratchSessions: [], issues: [sampleIssue] }
    }],
    availableModels: models
  };
  const wsClosedHtml = renderProgramPortfolioPanel(portfolioState, { openOverflowMenuId: null });
  assert.match(wsClosedHtml, /data-overflow-toggle="ws:ws-155"[^>]*title="Workspace actions"/);

  const wsOpenHtml = renderProgramPortfolioPanel(portfolioState, { openOverflowMenuId: 'ws:ws-155' });
  assert.doesNotMatch(wsOpenHtml, /data-overflow-toggle="ws:ws-155"[^>]*title=/);
});

test('Bundle UI Polish (#156, #157, #158, #159) - Happy Path: renames tab title to Solony, removes mode badge, centers empty-state hint, and renames Scratch Tray to Untracked', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const panelDir = path.resolve('sidecars/solony-panel');
  const uiDir = path.join(panelDir, 'ui');

  // #156: Sidecar tab title & display_name renamed from 'Solony Board' to 'Solony'
  const sidecarJson = JSON.parse(fs.readFileSync(path.join(panelDir, 'sidecar.json'), 'utf8'));
  assert.equal(sidecarJson.display_name, 'Solony');
  assert.equal(sidecarJson.ui_config.display_name, 'Solony');
  assert.equal(sidecarJson.ui_config.views[0].title, 'Solony');
  const indexHtml = fs.readFileSync(path.join(uiDir, 'index.html'), 'utf8');
  assert.match(indexHtml, /<title>Solony<\/title>/);
  assert.doesNotMatch(indexHtml, /Solony Board/);

  // #157: Unnecessary WORKSPACE and 'N WORKSPACES • M ACTIVE WORKERS' header badges removed
  assert.doesNotMatch(indexHtml, /id="mode-badge"/);
  const appJs = fs.readFileSync(path.join(uiDir, 'app.js'), 'utf8');
  assert.doesNotMatch(appJs, /getElementById\('mode-badge'\)/);
  assert.doesNotMatch(appJs, /Active Worker/);

  // #158: Empty-state text centered across full container width
  const stylesCss = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');
  assert.match(stylesCss, /\.card-grid:empty,\s*\.card-grid\.is-masonry:empty\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*center;[^}]*justify-content:\s*center;/);
  assert.match(stylesCss, /\.card-grid:empty::after\s*\{[^}]*width:\s*100%;[^}]*text-align:\s*center;/);

  // #159: 'Scratch Tray' section label renamed to 'Untracked'
  const workersHtml = renderWorkspaceTabPanel({
    workspace: { name: 'Solony', roadmap: [] },
    atomicProjects: [],
    scratchSessions: [{ conversationId: 'scr-1', summary: 'One untracked' }]
  }, { activeTab: 'workers', scratchExpanded: false });
  assert.match(workersHtml, /<h4 id="scratch-tray-title" class="section-title">Untracked \(1\)<\/h4>/);
  assert.doesNotMatch(workersHtml, /Scratch Tray/);
});

test('Linear Milestone grouping, milestone search token, sort drawer visibility & Settings API Key UI (#170)', async () => {
  const {
    VALID_ISSUES_GROUP_BY,
    groupOpenIssuesByMode,
    renderIssuesSortDrawer,
    renderWorkspaceTabPanel,
    filterIssuesForUi
  } = globalThis.SolonyCards;
  const { buildWorkspaceSettingsForm, setWorkspaceSettingsTab, promptWorkspaceSettings } = globalThis.SolonyModals;

  assert.ok(VALID_ISSUES_GROUP_BY.has('milestone'));

  // 1. groupOpenIssuesByMode(..., 'milestone') orders by sortOrder, targetDate tie-breaker, and places No Milestone last
  const openEntries = [
    { number: 30, title: 'No milestone issue', state: 'OPEN', milestone: null },
    { number: 20, title: 'Later target', state: 'OPEN', milestone: { id: 'm-b', name: 'Beta', sortOrder: 2, targetDate: '2026-12-25' } },
    { number: 10, title: 'First milestone', state: 'OPEN', milestone: { id: 'm-a', name: 'Alpha', sortOrder: 1, targetDate: '2026-12-30' } },
    { number: 15, title: 'Earlier target same order', state: 'OPEN', milestone: { id: 'm-c', name: 'Gamma', sortOrder: 2, targetDate: '2026-12-05' } },
    {
      isBundleGroup: true,
      bundle: 'auth',
      title: 'Auth Bundle',
      items: [
        { number: 11, title: 'Auth A', state: 'OPEN', milestone: { id: 'm-a', name: 'Alpha', sortOrder: 1, targetDate: '2026-12-30' } }
      ]
    }
  ];
  const grouped = groupOpenIssuesByMode(openEntries, 'milestone');
  assert.equal(grouped.hasGroups, true);
  assert.deepEqual(grouped.groups.map((g) => g.title), ['Alpha', 'Gamma', 'Beta', 'No Milestone']);
  assert.equal(grouped.groups[0].items.length, 2);
  assert.equal(grouped.groups[0].targetDate, '2026-12-30');
  assert.equal(grouped.groups[3].sectionKey, 'milestone-unassigned');

  // 2. renderIssuesSortDrawer shows Milestone pill only when showMilestoneOption is true or groupBy === 'milestone'
  const drawerWithoutLinear = renderIssuesSortDrawer({ isExpanded: true, groupBy: 'wave', orderBy: 'number', showMilestoneOption: false });
  assert.doesNotMatch(drawerWithoutLinear, /data-issues-group-by="milestone"/);

  const drawerWithLinear = renderIssuesSortDrawer({ isExpanded: true, groupBy: 'wave', orderBy: 'number', showMilestoneOption: true });
  assert.match(drawerWithLinear, /data-issues-group-by="milestone"/);

  // 3. renderWorkspaceTabPanel renders Milestone groups with count + targetDate and exposes Milestone pill when bound
  const panelHtml = renderWorkspaceTabPanel(
    {
      workspace: {
        workspaceId: 'solony',
        name: 'Solony',
        linear: { team: 'ENG', project: 'Solony', githubSync: true },
        issues: openEntries.filter((e) => !e.isBundleGroup)
      }
    },
    {
      activeTab: 'issues',
      scratchExpanded: false,
      issuesGroupBy: 'milestone',
      issuesOrderBy: 'number',
      issuesSortDrawerExpanded: true
    }
  );
  assert.match(panelHtml, /data-issues-group-by="milestone"[^>]*aria-pressed="true"/);
  assert.match(panelHtml, /Alpha/);
  assert.match(panelHtml, /2026-12-30/);
  assert.match(panelHtml, /No Milestone/);

  // 4. filterIssuesForUi supports milestone:<name>, milestone:"quoted", milestone:*, and no:milestone
  const filterPool = [
    { number: 1, title: 'One', state: 'OPEN', milestone: { id: 'm1', name: 'Q4 Launch', sortOrder: 1, targetDate: '2026-12-15' } },
    { number: 2, title: 'Two', state: 'OPEN', milestone: { id: 'm2', name: 'Polish', sortOrder: 2, targetDate: null } },
    { number: 3, title: 'Three', state: 'OPEN', milestone: null }
  ];
  assert.deepEqual(filterIssuesForUi(filterPool, 'milestone:"Q4 Launch"').map((i) => i.number), [1]);
  assert.deepEqual(filterIssuesForUi(filterPool, 'milestone:polish').map((i) => i.number), [2]);
  assert.deepEqual(filterIssuesForUi(filterPool, 'milestone:*').map((i) => i.number), [1, 2]);
  assert.deepEqual(filterIssuesForUi(filterPool, 'no:milestone').map((i) => i.number), [3]);

  // 5. Settings modal Workspace vs Integrations tabs (#174), Linear API Key + binding consolidation, and payload submission
  const settingsHtmlConfigured = buildWorkspaceSettingsForm(
    { name: 'Solony', description: 'Board', linear: { team: 'ENG', project: 'Solony', githubSync: true } },
    { linearCredentials: { hasLinearApiKey: true, source: 'config', maskedKey: 'lin_api_••••1234' } }
  );
  assert.match(settingsHtmlConfigured, /id="tab-settings-workspace"[^>]*aria-selected="true"/);
  assert.match(settingsHtmlConfigured, /id="tab-settings-integrations"[^>]*aria-selected="false"/);
  assert.doesNotMatch(settingsHtmlConfigured, /id="tab-settings-plugin"/);
  assert.match(settingsHtmlConfigured, /id="panel-settings-workspace" class="settings-tab-panel"/);
  assert.match(settingsHtmlConfigured, /id="panel-settings-integrations" class="settings-tab-panel hidden"[^>]*hidden/);
  const wsPanelSplit = settingsHtmlConfigured.split('id="panel-settings-integrations"');
  assert.equal(wsPanelSplit.length, 2);
  assert.match(wsPanelSplit[0], /id="inp-ws-name"/);
  assert.match(wsPanelSplit[0], /id="inp-ws-desc"/);
  assert.match(wsPanelSplit[0], /id="inp-ws-branch-strategy"/);
  assert.doesNotMatch(wsPanelSplit[0], /id="inp-ws-linear-team"/);
  assert.doesNotMatch(wsPanelSplit[0], /id="inp-ws-linear-project"/);
  assert.doesNotMatch(wsPanelSplit[0], /id="inp-ws-linear-sync"/);
  assert.doesNotMatch(wsPanelSplit[0], /id="inp-ws-linear-api-key"/);
  assert.doesNotMatch(wsPanelSplit[1], /id="inp-ws-linear-sync"/);
  // State 1 — Key Already Saved: green status dot + monospace masked key + ghost Test & Reset buttons (no empty password input, no checkbox)
  assert.doesNotMatch(wsPanelSplit[1], /id="inp-ws-linear-api-key"/);
  assert.doesNotMatch(wsPanelSplit[1], /id="chk-ws-linear-api-key-clear"/);
  assert.match(wsPanelSplit[1], /class="linear-cred-dot"/);
  assert.match(wsPanelSplit[1], /<code class="linear-cred-masked">lin_api_••••1234<\/code>/);
  assert.match(wsPanelSplit[1], /id="btn-ws-linear-key-test"/);
  assert.match(wsPanelSplit[1], /id="btn-ws-linear-key-reset"/);
  assert.match(wsPanelSplit[1], /id="inp-ws-linear-team"/);
  assert.match(wsPanelSplit[1], /id="inp-ws-linear-project"/);
  assert.match(wsPanelSplit[1], /class="meta-row modal-helper-text linear-cred-helper"[^>]*title="[^"]*credentials\.json[^"]*"[^>]*>[\s\S]*Plugin-wide credential stored locally outside Git/);
  assert.match(wsPanelSplit[1], /class="meta-row modal-helper-text"[^>]*>[\s\S]*\.solony\/workspace\.json/);

  const settingsHtmlIntegrationsDefault = buildWorkspaceSettingsForm(
    { name: 'Solony', description: 'Board' },
    { activeTab: 'integrations', linearCredentials: { hasLinearApiKey: false, source: null, maskedKey: null } }
  );
  assert.match(settingsHtmlIntegrationsDefault, /id="tab-settings-workspace"[^>]*aria-selected="false"/);
  assert.match(settingsHtmlIntegrationsDefault, /id="tab-settings-integrations"[^>]*aria-selected="true"/);
  assert.match(settingsHtmlIntegrationsDefault, /id="panel-settings-workspace" class="settings-tab-panel hidden"[^>]*hidden/);
  assert.match(settingsHtmlIntegrationsDefault, /id="panel-settings-integrations" class="settings-tab-panel"/);
  // State 2 — No Key: single-row password input + Verify & Save primary button
  assert.match(settingsHtmlIntegrationsDefault, /id="inp-ws-linear-api-key"[^>]*type="password"/);
  assert.match(settingsHtmlIntegrationsDefault, /id="btn-ws-linear-key-verify"[^>]*>Verify &amp; Save<\/button>/);
  assert.doesNotMatch(settingsHtmlIntegrationsDefault, /id="btn-ws-linear-key-cancel"/);

  const settingsHtmlEnv = buildWorkspaceSettingsForm(
    { name: 'Solony', description: 'Board' },
    { linearCredentials: { hasLinearApiKey: true, source: 'env', maskedKey: 'lin_api_••••9999' } }
  );
  assert.match(settingsHtmlEnv, /LINEAR_API_KEY env/);
  assert.doesNotMatch(settingsHtmlEnv, /id="chk-ws-linear-api-key-clear"/);

  const makeMockClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
      toggle: (c, force) => (force === undefined ? (set.has(c) ? (set.delete(c), false) : (set.add(c), true)) : (force ? (set.add(c), true) : (set.delete(c), false))),
      contains: (c) => set.has(c)
    };
  };
  const makeMockAttrEl = (initialClasses = [], initialAttrs = {}) => {
    const attrs = { ...initialAttrs };
    return {
      classList: makeMockClassList(initialClasses),
      attrs,
      hidden: initialClasses.includes('hidden'),
      onclick: null,
      setAttribute: (k, v) => { attrs[k] = String(v); },
      removeAttribute: (k) => { delete attrs[k]; }
    };
  };

  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: makeMockClassList(['hidden']) },
    'tab-settings-workspace': makeMockAttrEl(['tab-btn', 'settings-tab-btn', 'active'], { 'aria-selected': 'true' }),
    'tab-settings-integrations': makeMockAttrEl(['tab-btn', 'settings-tab-btn'], { 'aria-selected': 'false' }),
    'panel-settings-workspace': makeMockAttrEl(['settings-tab-panel']),
    'panel-settings-integrations': makeMockAttrEl(['settings-tab-panel', 'hidden'], { hidden: '' }),
    'inp-ws-name': { value: 'Solony' },
    'inp-ws-desc': { value: 'Board' },
    'inp-ws-branch-strategy': { value: 'isolated_worktree' },
    'inp-ws-linear-api-key': { value: 'lin_api_new_secret_5678' },
    'chk-ws-linear-api-key-clear': { checked: false },
    'inp-ws-linear-team': { value: 'ENG' },
    'inp-ws-linear-project': { value: 'Solony' },
    'inp-ws-linear-sync': { checked: true },
    'ws-settings-error': { textContent: '', classList: makeMockClassList(['hidden']) }
  };
  const doc = { getElementById: (id) => elements[id] || null };
  let lastPayload = null;
  const confirmFn = promptWorkspaceSettings({
    doc,
    workspace: { name: 'Solony', description: 'Board' },
    linearCredentials: { hasLinearApiKey: true, source: 'config', maskedKey: 'lin_api_••••1234' },
    apiCall: async (_url, _method, body) => {
      lastPayload = body;
      return { mode: 'WORKSPACE', workspace: { name: 'Solony' } };
    },
    onCompleted: () => {}
  });

  // Tab click switching
  assert.equal(typeof elements['tab-settings-integrations'].onclick, 'function');
  assert.equal(typeof elements['tab-settings-workspace'].onclick, 'function');
  elements['tab-settings-integrations'].onclick();
  assert.equal(elements['tab-settings-integrations'].classList.contains('active'), true);
  assert.equal(elements['tab-settings-integrations'].attrs['aria-selected'], 'true');
  assert.equal(elements['tab-settings-workspace'].classList.contains('active'), false);
  assert.equal(elements['tab-settings-workspace'].attrs['aria-selected'], 'false');
  assert.equal(elements['panel-settings-integrations'].classList.contains('hidden'), false);
  assert.equal(elements['panel-settings-integrations'].hidden, false);
  assert.equal(elements['panel-settings-workspace'].classList.contains('hidden'), true);
  assert.equal(elements['panel-settings-workspace'].hidden, true);

  elements['tab-settings-workspace'].onclick();
  assert.equal(elements['tab-settings-workspace'].classList.contains('active'), true);
  assert.equal(elements['panel-settings-workspace'].hidden, false);
  assert.equal(elements['panel-settings-integrations'].hidden, true);

  // Empty workspace name while on Integrations tab switches back to Workspace tab and shows error
  setWorkspaceSettingsTab(doc, 'integrations');
  elements['inp-ws-name'].value = '';
  await confirmFn();
  assert.equal(elements['tab-settings-workspace'].classList.contains('active'), true);
  assert.equal(elements['panel-settings-workspace'].hidden, false);
  assert.equal(elements['ws-settings-error'].textContent, 'Workspace name is required.');

  elements['inp-ws-name'].value = 'Solony';
  await confirmFn();
  assert.equal(lastPayload.linearApiKey, 'lin_api_new_secret_5678');
  assert.equal(lastPayload.clearLinearApiKey, undefined);
  assert.deepEqual(lastPayload.linear, { team: 'ENG', project: 'Solony' });

  elements['inp-ws-linear-api-key'].value = '';
  await confirmFn();
  assert.equal(lastPayload.linearApiKey, undefined);

  // CSS path-wrapping rule (#171)
  const stylesCss = fs.readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  assert.match(stylesCss, /#modal-body\s+\.meta-row[\s\S]*overflow-wrap:\s*anywhere/);

  // Failure paths
  assert.throws(
    () => buildWorkspaceSettingsForm({ name: 'Solony' }, /** @type {any} */ ('bad')),
    { name: 'TypeError', message: /CRITICAL: options/ }
  );
  assert.throws(
    () => buildWorkspaceSettingsForm({ name: 'Solony' }, /** @type {any} */ ({ activeTab: 'plugin' })),
    { name: 'TypeError', message: /CRITICAL: options\.activeTab/ }
  );
  assert.throws(
    () => setWorkspaceSettingsTab(doc, /** @type {any} */ ('invalid')),
    { name: 'TypeError', message: /CRITICAL: tab/ }
  );
  assert.throws(
    () => setWorkspaceSettingsTab(/** @type {any} */ (null), 'integrations'),
    { name: 'TypeError', message: /CRITICAL:/ }
  );
});

test('Workspace Settings Linear Team & Project dropdowns (#172) - Happy Path & Failure Paths', async () => {
  const {
    filterLinearProjectsForTeam,
    buildWorkspaceSettingsLinearFields,
    buildWorkspaceSettingsForm,
    promptWorkspaceSettings
  } = globalThis.SolonyModals;

  const sampleCatalog = {
    configured: true,
    teams: [
      { id: 't1', key: 'ENG', name: 'Engineering' },
      { id: 't2', key: 'OPS', name: 'Operations' }
    ],
    projects: [
      { id: 'p1', name: 'Solony', slugId: 'solony', state: 'started', teams: [{ id: 't1', key: 'ENG', name: 'Engineering' }] },
      { id: 'p2', name: 'Infra', slugId: 'infra', state: 'started', teams: [{ id: 't2', key: 'OPS', name: 'Operations' }] },
      { id: 'p3', name: 'Shared', slugId: 'shared', state: 'started', teams: [{ id: 't1', key: 'ENG', name: 'Engineering' }, { id: 't2', key: 'OPS', name: 'Operations' }] }
    ]
  };

  // filterLinearProjectsForTeam filters by team key or returns all when empty
  assert.deepEqual(filterLinearProjectsForTeam(sampleCatalog.projects, 'ENG').map((p) => p.name), ['Solony', 'Shared']);
  assert.deepEqual(filterLinearProjectsForTeam(sampleCatalog.projects, 'ops').map((p) => p.name), ['Infra', 'Shared']);
  assert.deepEqual(filterLinearProjectsForTeam(sampleCatalog.projects, '').map((p) => p.name), ['Solony', 'Infra', 'Shared']);

  // Renders <select> dropdowns when API key is configured and catalog is loaded
  const dropdownHtml = buildWorkspaceSettingsForm(
    { name: 'Solony', linear: { team: 'ENG', project: 'Solony', githubSync: true } },
    {
      linearCredentials: { hasLinearApiKey: true, source: 'config', maskedKey: 'lin_api_••••1234' },
      linearCatalog: sampleCatalog
    }
  );
  assert.match(dropdownHtml, /<select id="inp-ws-linear-team">/);
  assert.match(dropdownHtml, /<option value="">None<\/option>/);
  assert.match(dropdownHtml, /<option value="ENG" selected>ENG — Engineering<\/option>/);
  assert.match(dropdownHtml, /<option value="OPS">OPS — Operations<\/option>/);
  assert.match(dropdownHtml, /<select id="inp-ws-linear-project">/);
  assert.match(dropdownHtml, /<option value="Solony" selected>Solony<\/option>/);
  assert.match(dropdownHtml, /<option value="Shared">Shared<\/option>/);
  assert.ok(!dropdownHtml.includes('<option value="Infra">'), 'Projects from other teams should be filtered out');

  // Preserves custom saved team/project not returned in catalog
  const customHtml = buildWorkspaceSettingsLinearFields({
    team: 'CUSTOM_TEAM',
    project: 'LegacyProj',
    hasApiKey: true,
    linearCatalog: sampleCatalog
  });
  assert.match(customHtml, /<option value="CUSTOM_TEAM" selected>CUSTOM_TEAM \(saved\)<\/option>/);
  assert.match(customHtml, /<option value="LegacyProj" selected>LegacyProj \(saved\)<\/option>/);

  // Falls back to text inputs when API key is not configured or catalog fails with error hint
  const unconfiguredHtml = buildWorkspaceSettingsLinearFields({
    team: 'ENG',
    project: 'Solony',
    hasApiKey: false,
    linearCatalog: sampleCatalog
  });
  assert.match(unconfiguredHtml, /<input id="inp-ws-linear-team"/);
  assert.match(unconfiguredHtml, /<input id="inp-ws-linear-project"/);

  const errorHtml = buildWorkspaceSettingsLinearFields({
    team: 'ENG',
    project: 'Solony',
    hasApiKey: true,
    linearCatalog: { configured: true, teams: [], projects: [], error: 'HTTP 401' }
  });
  assert.match(errorHtml, /<input id="inp-ws-linear-team"/);
  assert.match(errorHtml, /Linear catalog unavailable: HTTP 401/);

  // promptWorkspaceSettings async catalog load & team-to-project onchange filtering
  const teamEl = { value: 'ENG', onchange: null };
  const projectEl = { value: 'Solony', innerHTML: '' };
  const bindingContainer = { innerHTML: '' };
  const modalTitle = { textContent: '' };
  const modalBody = { innerHTML: '' };
  const modalOverlay = { classList: { remove: () => {}, add: () => {}, toggle: () => {}, contains: () => false } };
  const doc = {
    getElementById: (id) => {
      if (id === 'modal-title') return modalTitle;
      if (id === 'modal-body') return modalBody;
      if (id === 'modal-overlay') return modalOverlay;
      if (id === 'ws-linear-binding-fields') return bindingContainer;
      if (id === 'inp-ws-linear-team') return teamEl;
      if (id === 'inp-ws-linear-project') return projectEl;
      return null;
    }
  };
  promptWorkspaceSettings({
    doc,
    workspace: { name: 'Solony', linear: { team: 'ENG', project: 'Solony' } },
    linearCredentials: { hasLinearApiKey: true, source: 'config', maskedKey: 'lin_api_••••1234' },
    loadLinearCatalog: async () => sampleCatalog,
    apiCall: async () => ({ mode: 'WORKSPACE' }),
    onCompleted: () => {}
  });

  // Wait a microtask tick for async loadLinearCatalog promise chain
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(bindingContainer.innerHTML, /<select id="inp-ws-linear-team">/);
  assert.equal(typeof teamEl.onchange, 'function');

  // Switch team to OPS -> project dropdown updates to Infra + Shared and clears Solony
  teamEl.value = 'OPS';
  teamEl.onchange();
  assert.match(projectEl.innerHTML, /<option value="Infra">Infra<\/option>/);
  assert.match(projectEl.innerHTML, /<option value="Shared">Shared<\/option>/);
  assert.ok(!projectEl.innerHTML.includes('Solony'));
  assert.equal(projectEl.value, '');

  // Failure paths
  assert.throws(
    () => filterLinearProjectsForTeam(/** @type {any} */ ('bad'), 'ENG'),
    { name: 'TypeError', message: /CRITICAL: projects/ }
  );
  assert.throws(
    () => filterLinearProjectsForTeam([], /** @type {any} */ (123)),
    { name: 'TypeError', message: /CRITICAL: teamKey/ }
  );
  assert.throws(
    () => buildWorkspaceSettingsLinearFields(/** @type {any} */ ('bad')),
    { name: 'TypeError', message: /CRITICAL: options/ }
  );
});

test('Group by Wave promotes waved and bundled Epic sub-issues (#183) - Happy Path & Failure Paths', () => {
  const {
    promoteActionableSubIssuesForWave,
    renderWorkspaceTabPanel
  } = globalThis.SolonyCards;

  // 1. Direct helper Happy Path: promotes waved/bundled open sub-issues, preserves 1/5 summary, keeps unwaved open sub-issue nested
  const epicDirect = {
    number: 178,
    title: 'Linear Tracker Epic',
    state: 'OPEN',
    url: 'https://github.com/org/repo/issues/178',
    labels: ['epic'],
    subIssues: [
      { number: 177, title: 'Closed prior step', state: 'CLOSED', labels: ['wave:1', 'bundle:linear-tracker-wiring'] },
      { number: 179, title: 'Wave 1 task A', state: 'OPEN', labels: ['wave:1'] },
      { number: 181, title: 'Wave 2 bundled A', state: 'OPEN', labels: ['wave:2', 'bundle:linear-tracker-wiring'] },
      { number: 182, title: 'Wave 2 bundled B', state: 'OPEN', labels: ['wave:2', 'bundle:linear-tracker-wiring'] },
      { number: 185, title: 'Unwaved unbundled child', state: 'OPEN', labels: [] }
    ]
  };
  const promotedResult = promoteActionableSubIssuesForWave([epicDirect], [epicDirect]);
  assert.equal(promotedResult.openIssues.length, 4); // epicDirect + #179 + #181 + #182
  const updatedEpic = promotedResult.openIssues[0];
  assert.equal(updatedEpic.number, 178);
  assert.deepEqual(updatedEpic.subIssues.map((s) => s.number), [177, 185]);
  assert.deepEqual(updatedEpic.subIssuesSummary, { total: 5, completed: 1, percent: 20 });
  const promoted179 = promotedResult.openIssues.find((i) => i.number === 179);
  assert.equal(promoted179.promotedFromParent.number, 178);
  assert.equal(promoted179.promotedFromParent.key, '#178');
  assert.ok(promotedResult.allIssues.some((i) => i.number === 177), 'closed sub-issue preserved in allIssues for bundle counts');

  // 2. Failure Paths 1 & 2 on promoteActionableSubIssuesForWave
  assert.throws(
    () => promoteActionableSubIssuesForWave(/** @type {any} */ ('bad')),
    { name: 'TypeError', message: /CRITICAL: openIssues/ }
  );
  assert.throws(
    () => promoteActionableSubIssuesForWave([], /** @type {any} */ ({})),
    { name: 'TypeError', message: /CRITICAL: allIssues/ }
  );
  assert.throws(
    () => promoteActionableSubIssuesForWave(/** @type {any} */ ([null])),
    { name: 'TypeError', message: /CRITICAL: openIssues\[0\]/ }
  );

  // 3. End-to-end renderWorkspaceTabPanel: Group by Wave promotes #179-#182 into Wave 1, Wave 2 bundle row, and leaves #178 in Unassigned with 0/4
  const epicIssue = {
    number: 178,
    title: 'Linear Tracker Integration',
    state: 'OPEN',
    url: 'https://github.com/org/repo/issues/178',
    labels: ['enhancement'],
    milestone: { id: 'ms-1', name: 'v0.3', sortOrder: 1 },
    subIssues: [
      { number: 179, title: 'Settings team dropdown', state: 'OPEN', labels: ['wave:1'] },
      { number: 180, title: 'Cycle selector', state: 'OPEN', labels: ['wave:1'] },
      { number: 181, title: 'Wire tracker adapter', state: 'OPEN', labels: ['wave:2', 'bundle:linear-tracker-wiring'] },
      { number: 182, title: 'Wire sync hook', state: 'OPEN', labels: ['wave:2', 'bundle:linear-tracker-wiring'] }
    ]
  };
  const makeState = () => ({
    workspace: {
      name: 'Solony',
      repoWebUrl: 'https://github.com/org/repo',
      issues: [epicIssue]
    },
    atomicProjects: [],
    availableModels: []
  });

  const waveHtml = renderWorkspaceTabPanel(makeState(), {
    activeTab: 'issues',
    scratchExpanded: false,
    issuesGroupBy: 'wave',
    issuesSortMode: 'wave',
    expandedIssues: new Set([178])
  });
  assert.match(waveHtml, /data-issues-section="wave-1"[\s\S]*Wave 1/);
  assert.match(waveHtml, /data-issues-section="wave-2"[\s\S]*Wave 2/);
  assert.match(waveHtml, /data-issues-section="wave-unassigned"[\s\S]*Unassigned/);
  assert.match(waveHtml, /data-issue-bundle="linear-tracker-wiring"/);
  assert.match(waveHtml, /data-new-sess-bundle="linear-tracker-wiring"[^>]*data-bundle-issues="181,182"/);
  assert.match(waveHtml, /data-issue-parent-ref="#178"[^>]*>↳ #178<\/a>/);
  assert.match(waveHtml, /<span class="roadmap-meta" title="Completed sub-issues">0\/4<\/span>/);
  assert.ok(!waveHtml.includes('data-expand-issue="178"'), 'Epic #178 should not duplicate promoted sub-issues in Wave view');

  // 4. Structural views (none & milestone) preserve Epic nesting and do not promote
  const noneHtml = renderWorkspaceTabPanel(makeState(), {
    activeTab: 'issues',
    scratchExpanded: false,
    issuesGroupBy: 'none',
    expandedIssues: new Set([178])
  });
  assert.match(noneHtml, /data-expand-issue="178"/);
  assert.ok(!noneHtml.includes('data-issue-bundle="linear-tracker-wiring"'));
  assert.ok(!noneHtml.includes('data-issue-parent-ref="#178"'));

  const milestoneHtml = renderWorkspaceTabPanel(makeState(), {
    activeTab: 'issues',
    scratchExpanded: false,
    issuesGroupBy: 'milestone',
    expandedIssues: new Set([178])
  });
  assert.match(milestoneHtml, /data-expand-issue="178"/);
  assert.ok(!milestoneHtml.includes('data-issue-bundle="linear-tracker-wiring"'));
  assert.ok(!milestoneHtml.includes('data-issue-parent-ref="#178"'));

  // 5. Wave view without wave/bundle labels on sub-issues preserves Epic nesting
  const unwavedEpic = {
    number: 200,
    title: 'Plain Epic',
    state: 'OPEN',
    labels: [],
    subIssues: [{ number: 201, title: 'Plain child', state: 'OPEN', labels: [] }]
  };
  const unwavedWaveHtml = renderWorkspaceTabPanel({
    workspace: { name: 'Solony', issues: [unwavedEpic] },
    atomicProjects: [],
    availableModels: []
  }, {
    activeTab: 'issues',
    scratchExpanded: false,
    issuesGroupBy: 'wave',
    issuesSortMode: 'wave',
    expandedIssues: new Set([200])
  });
  assert.match(unwavedWaveHtml, /data-expand-issue="200"/);
  assert.ok(!unwavedWaveHtml.includes('data-issue-parent-ref="#200"'));
});

test('Closed issue-number pill strikethrough & semantic done checkmark tint (#185) - Happy Path & Failure Paths', () => {
  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui');
  const stylesCss = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');
  const { renderIssueRow, renderSessionIssueLink, renderIssueStatusIconSvg } = globalThis.SolonyCards;

  // 1. Closed issue-number pills (GitHub #N and Linear AXI-12) receive is-closed class and line-through CSS
  assert.match(
    stylesCss,
    /a\.inline-pill-link\.is-closed,\s*\.inline-pill\.is-closed:not\(\.issue-bundle-pill\)\s*\{[^}]*text-decoration:\s*line-through;/s
  );
  assert.match(stylesCss, /\.issue-pill\.is-closed\s*\{[^}]*text-decoration:\s*line-through;/s);
  assert.match(
    stylesCss,
    /\.card-footer \.git-status-chip\.chip-kind-issues\.is-closed \.chip-label\s*\{[^}]*text-decoration:\s*line-through;/s
  );
  assert.match(stylesCss, /\.chip-issue-row\.is-closed \.chip-issue-link\s*\{[^}]*text-decoration:\s*line-through;/s);

  // 2. Issue titles and bundle pills remain un-struck
  assert.match(stylesCss, /\.roadmap-row\.is-shipped \.roadmap-title,[\s\S]*?text-decoration:\s*none;/s);
  assert.match(stylesCss, /\.chip-issue-row\.is-closed \.chip-issue-title\s*\{[^}]*text-decoration:\s*none;/s);
  assert.match(stylesCss, /\.issue-bundle-pill\.is-closed\s*\{[^}]*text-decoration:\s*none;/s);

  // 3. Completed checkmark icon is tinted with --sol-status-success, while canceled remains muted
  assert.match(stylesCss, /\.issue-status-btn\.is-done,\s*\.issue-status-svg\.is-done\s*\{\s*color:\s*var\(--sol-status-success\);\s*\}/s);
  assert.match(stylesCss, /\.issue-status-btn\.is-canceled,\s*\.issue-status-svg\.is-canceled\s*\{\s*color:\s*var\(--sol-text-muted\);\s*\}/s);

  // 4. Rendered closed sub-issue row inside an open Epic marks only the issue-number pill as is-closed and renders done icon
  const epicHtml = renderIssueRow({
    number: 178,
    title: 'Epic',
    state: 'OPEN',
    subIssues: [
      { number: 179, title: 'Completed sub-issue', state: 'CLOSED', stateReason: 'COMPLETED', url: 'https://github.com/org/repo/issues/179' },
      { number: 180, title: 'Canceled sub-issue', state: 'CLOSED', stateReason: 'NOT_PLANNED', url: 'https://github.com/org/repo/issues/180' },
      { number: 181, title: 'Open sub-issue', state: 'OPEN', labels: ['P2'], url: 'https://github.com/org/repo/issues/181' }
    ]
  }, { isExpanded: true });

  assert.match(epicHtml, /data-issue-row-number="179"[\s\S]*?issue-status-svg is-done[\s\S]*?class="inline-pill inline-pill-link is-closed"[^>]*>#179<\/a>/);
  assert.match(epicHtml, /data-issue-row-number="180"[\s\S]*?issue-status-svg is-canceled[\s\S]*?class="inline-pill inline-pill-link is-closed"[^>]*>#180<\/a>/);
  assert.match(epicHtml, /data-issue-row-number="181"[\s\S]*?issue-status-svg is-todo[\s\S]*?class="inline-pill inline-pill-link"[^>]*>#181<\/a>/);

  const closedLinearPill = renderSessionIssueLink('AXI-12', {
    issues: [{ key: 'AXI-12', number: 12, provider: 'linear', title: 'Linear task', state: 'CLOSED' }]
  });
  assert.match(closedLinearPill, /class="inline-pill is-closed"[^>]*>AXI-12<\/span>/);

  // 5. Failure paths: invalid inputs still throw CRITICAL TypeError
  assert.throws(() => renderSessionIssueLink('', {}), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssueStatusIconSvg('invalid'), { name: 'TypeError', message: /CRITICAL:/ });
});

test('Bundle Linear UI Polish (#187, #188): Linear setup hint in Issues tab and non-wrapping issue key pills', () => {
  // 1. #187 Happy Path: missing Linear API key shows inline hint + Settings -> Integrations button
  const noKeyHtml = renderWorkspaceTabPanel({
    workspace: { name: 'Solony', issueTracker: 'linear', issues: [] },
    linearCredentials: { hasLinearApiKey: false },
    atomicProjects: [],
    scratchSessions: []
  }, { activeTab: 'issues', scratchExpanded: false });
  assert.match(noKeyHtml, /Linear API key not configured — open /);
  assert.match(noKeyHtml, /<button type="button" class="issues-empty-action-link" data-open-settings="integrations">Settings → Integrations<\/button>/);

  // 2. #187 Happy Path: API key configured, but no team/project bound
  const noBindingHtml = renderWorkspaceTabPanel({
    workspace: { name: 'Solony', issueTracker: 'linear', linear: {}, issues: [] },
    linearCredentials: { hasLinearApiKey: true },
    atomicProjects: [],
    scratchSessions: []
  }, { activeTab: 'issues', scratchExpanded: false });
  assert.match(noBindingHtml, /No Linear team or project selected — open /);
  assert.match(noBindingHtml, /data-open-settings="integrations"/);

  // 3. #187 Happy Path: API key + team bound, 0 open issues -> standard empty hint
  const configuredEmptyHtml = renderWorkspaceTabPanel({
    workspace: { name: 'Solony', issueTracker: 'linear', linear: { team: 'ENG' }, issues: [] },
    linearCredentials: { hasLinearApiKey: true },
    atomicProjects: [],
    scratchSessions: []
  }, { activeTab: 'issues', scratchExpanded: false });
  assert.match(configuredEmptyHtml, /No open or in-progress issues/);
  assert.doesNotMatch(configuredEmptyHtml, /data-open-settings="integrations"/);

  // 4. #187 Failure Paths: invalid emptyHintHtml throws CRITICAL TypeError
  const { renderIssuesSection } = globalThis.SolonyCards;
  assert.throws(
    () => renderIssuesSection({ sectionKey: 'open', title: 'Open', items: [], isExpanded: true, emptyHintHtml: /** @type {any} */ (123) }),
    { name: 'TypeError', message: /CRITICAL:/ }
  );
  assert.throws(
    () => renderIssuesSection({ sectionKey: 'open', title: 'Open', items: [], isExpanded: true, emptyHintHtml: /** @type {any} */ ({}) }),
    { name: 'TypeError', message: /CRITICAL:/ }
  );

  // 5. #187 app.js wiring check: data-open-settings opens Settings modal on Integrations tab
  const appJs = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');
  assert.match(appJs, /querySelectorAll\('\[data-open-settings\]'\)/);
  assert.match(appJs, /openWorkspaceSettingsModal\(targetTab === 'integrations' \? 'integrations' : 'workspace'\)/);

  // 6. #188 CSS regression check: .inline-pill, a.inline-pill-link, and .issue-pill prevent wrapping
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(stylesCss, /^\.inline-pill\s*\{[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/ms);
  assert.match(stylesCss, /^a\.inline-pill-link\s*\{[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/ms);
  assert.match(stylesCss, /^\.issue-pill\s*\{[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/ms);
});

test('Settings Integrations pure GitHub vs. Linear visibility, WIP/Milestone Source removal & tracker-aware copy (#190)', () => {
  const { buildWorkspaceSettingsForm, promptWorkspaceSettings, buildLaunchWorkerForm, buildSaveIssueViewForm } = globalThis.SolonyModals;
  const { renderWorkspaceTabPanel } = globalThis.SolonyCards;

  // 1. GitHub mode: GitHub status visible, all Linear sections hidden, zero WIP / Milestone Source / Two-way sync
  const ghHtml = buildWorkspaceSettingsForm(
    {
      name: 'Solony',
      issueTracker: 'github',
      repoWebUrl: 'https://github.com/acme/solony',
      linear: { team: 'ENG', project: 'Solony' }
    },
    {
      activeTab: 'integrations',
      linearCredentials: { hasLinearApiKey: true, source: 'config', maskedKey: 'lin_api_••••1234' }
    }
  );
  assert.match(ghHtml, /id="ws-github-integration-section" class="modal-section"/);
  assert.match(ghHtml, /Connected to <code>acme\/solony<\/code>/);
  assert.match(ghHtml, /id="ws-linear-integration-section" class="hidden" hidden/);
  assert.doesNotMatch(ghHtml, /id="inp-ws-milestone-source"/);
  assert.doesNotMatch(ghHtml, /id="ws-milestone-source-section"/);
  assert.doesNotMatch(ghHtml, /id="inp-ws-linear-sync"/);
  assert.doesNotMatch(ghHtml, /badge-wip/);
  assert.doesNotMatch(ghHtml, /modal-wip-note/);
  assert.doesNotMatch(ghHtml, /Two-way Linear/);

  // 2. Linear mode: GitHub status hidden, Linear API Key + Team + Project visible, zero WIP / Milestone Source / Two-way sync
  const linHtml = buildWorkspaceSettingsForm(
    {
      name: 'Solony',
      issueTracker: 'linear',
      repoWebUrl: 'https://github.com/acme/solony',
      linear: { team: 'ENG', project: 'Solony' }
    },
    {
      activeTab: 'integrations',
      linearCredentials: { hasLinearApiKey: true, source: 'config', maskedKey: 'lin_api_••••1234' }
    }
  );
  assert.match(linHtml, /id="ws-github-integration-section" class="modal-section hidden" hidden/);
  assert.match(linHtml, /id="ws-linear-integration-section" class=""/);
  assert.match(linHtml, /id="ws-linear-key-saved-row"/);
  assert.match(linHtml, /id="btn-ws-linear-key-test"/);
  assert.match(linHtml, /id="btn-ws-linear-key-reset"/);
  assert.match(linHtml, /id="inp-ws-linear-team"/);
  assert.match(linHtml, /id="inp-ws-linear-project"/);
  assert.doesNotMatch(linHtml, /id="inp-ws-milestone-source"/);
  assert.doesNotMatch(linHtml, /id="inp-ws-linear-sync"/);
  assert.doesNotMatch(linHtml, /badge-wip/);
  assert.doesNotMatch(linHtml, /modal-wip-note/);

  // 3. Toggling Active Issue Tracker dropdown immediately toggles GitHub vs. Linear visibility in-place
  const makeClassList = (init = []) => {
    const s = new Set(init);
    return {
      add: (c) => s.add(c),
      remove: (c) => s.delete(c),
      toggle: (c, force) => (force === undefined ? (s.has(c) ? (s.delete(c), false) : (s.add(c), true)) : (force ? (s.add(c), true) : (s.delete(c), false))),
      contains: (c) => s.has(c)
    };
  };
  const makeToggleEl = (initClasses = []) => ({
    classList: makeClassList(initClasses),
    hidden: initClasses.includes('hidden'),
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; }
  });
  const toggleElements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: makeClassList(['hidden']) },
    'inp-ws-issue-tracker': { value: 'github', onchange: null },
    'ws-github-integration-section': makeToggleEl(['modal-section']),
    'ws-linear-integration-section': makeToggleEl(['hidden'])
  };
  promptWorkspaceSettings({
    doc: { getElementById: (id) => toggleElements[id] || null },
    workspace: { name: 'Solony', issueTracker: 'github' },
    apiCall: async () => ({ mode: 'WORKSPACE', workspace: { name: 'Solony' } }),
    onCompleted: () => {}
  });
  assert.equal(typeof toggleElements['inp-ws-issue-tracker'].onchange, 'function');
  toggleElements['inp-ws-issue-tracker'].value = 'linear';
  toggleElements['inp-ws-issue-tracker'].onchange();
  assert.equal(toggleElements['ws-github-integration-section'].classList.contains('hidden'), true);
  assert.equal(toggleElements['ws-github-integration-section'].hidden, true);
  assert.equal(toggleElements['ws-linear-integration-section'].classList.contains('hidden'), false);
  assert.equal(toggleElements['ws-linear-integration-section'].hidden, false);

  toggleElements['inp-ws-issue-tracker'].value = 'github';
  toggleElements['inp-ws-issue-tracker'].onchange();
  assert.equal(toggleElements['ws-github-integration-section'].classList.contains('hidden'), false);
  assert.equal(toggleElements['ws-github-integration-section'].hidden, false);
  assert.equal(toggleElements['ws-linear-integration-section'].classList.contains('hidden'), true);
  assert.equal(toggleElements['ws-linear-integration-section'].hidden, true);

  // 4. Tracker-aware copy in Launch Worker, Save Issue View, and Issues Tab
  const lwLinearHtml = buildLaunchWorkerForm({ title: 'Fix bug', issueTracker: 'linear', availableModels: [{ id: 'm1', label: 'M1' }] });
  assert.match(lwLinearHtml, /<span>Linear Issues<\/span>/);
  assert.doesNotMatch(lwLinearHtml, /GitHub Issues \/ Bugs/);
  const lwGitHubHtml = buildLaunchWorkerForm({ title: 'Fix bug', issueTracker: 'github', availableModels: [{ id: 'm1', label: 'M1' }] });
  assert.match(lwGitHubHtml, /<span>GitHub Issues \/ Bugs<\/span>/);

  const saveViewLinHtml = buildSaveIssueViewForm({ query: 'is:open', issueTracker: 'linear' });
  assert.match(saveViewLinHtml, /via Linear Search/);
  const saveViewGhHtml = buildSaveIssueViewForm({ query: 'is:open', issueTracker: 'github' });
  assert.match(saveViewGhHtml, /via GitHub Search/);

  const linearTabHtml = renderWorkspaceTabPanel({
    workspace: { name: 'Solony', issueTracker: 'linear', linear: { team: 'ENG' }, issues: [] },
    linearCredentials: { hasLinearApiKey: true },
    atomicProjects: [],
    scratchSessions: []
  }, { activeTab: 'issues', scratchExpanded: false });
  assert.match(linearTabHtml, /title="Refresh Linear issues and labels"/);
  assert.doesNotMatch(linearTabHtml, /Refresh GitHub issues and labels/);

  // 5. GitHub mode with stale linear binding does NOT leak Linear milestone option or top-bar Linear pill
  const ghStaleLinearTabHtml = renderWorkspaceTabPanel({
    workspace: { name: 'Solony', issueTracker: 'github', linear: { team: 'ENG', project: 'Solony' }, issues: [] },
    atomicProjects: [],
    scratchSessions: []
  }, { activeTab: 'issues', scratchExpanded: false });
  assert.match(ghStaleLinearTabHtml, /title="Refresh GitHub issues and labels"/);
  assert.doesNotMatch(ghStaleLinearTabHtml, /data-group-by="milestone"/);

  // 6. CSS checkbox-row alignment fix & app.js top-bar Linear pill / toast gating
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(stylesCss, /\.form-group label\.checkbox-row\s*\{[^}]*display:\s*inline-flex;[^}]*text-transform:\s*none;/ms);
  assert.match(stylesCss, /\.form-group input\[type="checkbox"\]\s*\{[^}]*width:\s*auto;/ms);
  const appJs = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');
  assert.match(appJs, /const linearPillHtml = \(isLinearTracker && linearLabel\)/);
  assert.match(appJs, /Failed to load \$\{trackerLabel\} issues:/);
  assert.match(appJs, /Failed to sync \$\{trackerLabel\} issues:/);
});

test('renderWorkspaceTabPanel (#189) - Linear sub-issues with parentIssueKey do not duplicate as top-level rows', () => {
  const childIssue = {
    key: 'AXI-39',
    number: 39,
    title: 'Child Linear task',
    state: 'OPEN',
    labels: [],
    parentIssueKey: 'AXI-37',
    parentIssueNumber: null,
    url: 'https://linear.app/acme/issue/AXI-39'
  };
  const lowercaseChildIssue = {
    key: 'AXI-40',
    number: 40,
    title: 'Lowercase parent ref child',
    state: 'OPEN',
    labels: [],
    parentIssueKey: 'axi-37',
    parentIssueNumber: null,
    url: 'https://linear.app/acme/issue/AXI-40'
  };
  const parentIssue = {
    key: 'AXI-37',
    number: 37,
    title: 'Parent Linear epic',
    state: 'OPEN',
    labels: [],
    url: 'https://linear.app/acme/issue/AXI-37',
    subIssues: [childIssue, lowercaseChildIssue]
  };
  const orphanChildIssue = {
    key: 'AXI-41',
    number: 41,
    title: 'Orphan Linear child',
    state: 'OPEN',
    labels: [],
    parentIssueKey: 'AXI-999',
    parentIssueNumber: null,
    url: 'https://linear.app/acme/issue/AXI-41'
  };

  const html = renderWorkspaceTabPanel({
    workspace: {
      name: 'Solony',
      issueTracker: 'linear',
      linear: { team: 'AXI', project: 'Solony' },
      issues: [parentIssue, childIssue, lowercaseChildIssue, orphanChildIssue]
    },
    linearCredentials: { hasLinearApiKey: true },
    atomicProjects: [],
    availableModels: []
  }, {
    activeTab: 'issues',
    scratchExpanded: false,
    issuesGroupBy: 'none',
    expandedIssues: new Set(['AXI-37'])
  });

  // AXI-39 and AXI-40 appear only once (nested under AXI-37), never duplicated as top-level rows
  assert.equal((html.match(/data-issue-row-key="AXI-39"/g) || []).length, 1);
  assert.equal((html.match(/data-issue-row-key="AXI-40"/g) || []).length, 1);
  // AXI-37 and orphan AXI-41 render as top-level rows
  assert.equal((html.match(/data-issue-row-key="AXI-37"/g) || []).length, 1);
  assert.equal((html.match(/data-issue-row-key="AXI-41"/g) || []).length, 1);
  // Open count is (2) (AXI-37 + orphan AXI-41), not (4)
  assert.match(html, /class="roadmap-section-title">Open \/ In Progress<\/span>\s*<span class="roadmap-section-count">\(2\)<\/span>/);
});

test('enrichIssueForUiIfNeeded & Issues tab (#191): Linear issue AXI-30 links active worker and renders progress ring instead of +', () => {
  const linearIssue = {
    key: 'AXI-30',
    identifier: 'AXI-30',
    number: null,
    provider: 'linear',
    title: 'Linear task with active worker',
    state: 'OPEN',
    url: 'https://linear.app/acme/issue/AXI-30',
    labels: ['bug']
  };
  const githubIssue30 = {
    number: 30,
    title: 'GitHub issue 30',
    state: 'OPEN',
    labels: []
  };
  const linearWorker = {
    conversationId: 'conv-axi-30',
    title: '[AXI-30] Linear task with active worker',
    issues: ['AXI-30'],
    isWorking: true,
    progress: { percent: 65, status: 'IN_PROGRESS', source: 'AGENT_MCP' }
  };
  const lowerWorker = {
    conversationId: 'conv-axi-30-lower',
    title: 'Lowercase ref',
    issue: 'axi-30',
    isWorking: false,
    progress: { percent: 35, status: 'IN_PROGRESS' }
  };

  // Direct enrichment matches AXI-30 case-insensitively and does not cross-match GitHub #30
  const enrichedLinear = globalThis.SolonyCards.enrichIssueForUiIfNeeded(linearIssue, [linearWorker, lowerWorker]);
  assert.equal(enrichedLinear.linkedCount, 2);
  assert.equal(enrichedLinear.activeAtomicProjects.length, 2);
  assert.equal(enrichedLinear.effectiveStatus, 'IN_PROGRESS');
  assert.equal(enrichedLinear.isWorking, true);
  assert.equal(enrichedLinear.progress.percent, 50);

  const enrichedGh30 = globalThis.SolonyCards.enrichIssueForUiIfNeeded(githubIssue30, [linearWorker]);
  assert.equal(enrichedGh30.linkedCount, 0);
  assert.equal(enrichedGh30.activeAtomicProjects.length, 0);
  assert.equal(enrichedGh30.effectiveStatus, 'OPEN');

  // Issues tab renders active worker progress ring on AXI-30 (not + launch button)
  const html = renderWorkspaceTabPanel({
    mode: 'WORKSPACE',
    workspace: {
      workspaceId: 'ws-linear-191',
      name: 'Linear WS',
      canonicalRoot: '/tmp/ws-linear-191',
      issueTracker: 'linear',
      issues: [linearIssue]
    },
    atomicProjects: [linearWorker],
    scratchSessions: [],
    availableModels: []
  }, {
    activeTab: 'issues',
    scratchExpanded: false,
    issuesGroupBy: 'none'
  });

  assert.match(html, /data-issue-row-key="AXI-30"/);
  assert.match(html, /active-worker-btn/);
  assert.match(html, /issue-progress-ring/);
  assert.match(html, /data-focus-worker="conv-axi-30"/);
  assert.match(html, /title="65%"/);
  assert.doesNotMatch(html, /data-new-sess-issue="AXI-30"/);

  // preserveIssueEnrichment preserves Linear enrichment across fresh issue reloads
  const preserved = globalThis.SolonyChipPopovers.applyFreshIssuesToState(
    {
      mode: 'WORKSPACE',
      workspace: {
        workspaceId: 'ws-linear-191',
        issues: [enrichedLinear]
      }
    },
    null,
    [{ ...linearIssue }]
  );
  assert.equal(preserved, true);

  // resolveRecommendedExecutionModeForIssues resolves mode for Linear AXI-30
  const mode = globalThis.SolonyModals.resolveRecommendedExecutionModeForIssues(
    [{ key: 'AXI-30', number: null, executionMode: 'plan' }],
    ['AXI-30']
  );
  assert.equal(mode, 'plan');
});

test('Progressive issue label chip collapse via CSS container queries (#192) - Happy Path & Failure Paths', () => {
  const { renderIssueTypeAndLabels, renderIssueRow } = globalThis.SolonyCards;
  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sidecars/solony-panel/ui');
  const stylesCss = fs.readFileSync(path.join(uiDir, 'styles.css'), 'utf8');

  // 1. Happy path: 3 display labels emit primary + 2 secondary chips, medium +2 pill, and narrow tag-count pill
  const threeLabelsHtml = renderIssueTypeAndLabels({
    number: 192,
    state: 'OPEN',
    type: 'feature',
    labels: ['enhancement', 'case-study', 'writing', 'research', 'model:hydrogen', 'P2']
  });
  assert.match(threeLabelsHtml, /class="issue-label-group" data-label-count="3"/);
  assert.match(threeLabelsHtml, /class="inline-pill issue-label-pill issue-label-chip is-primary"[^>]*>case-study<\/span>/);
  assert.match(threeLabelsHtml, /class="inline-pill issue-label-pill issue-label-chip is-secondary"[^>]*>writing<\/span>/);
  assert.match(threeLabelsHtml, /class="inline-pill issue-label-pill issue-label-chip is-secondary"[^>]*>research<\/span>/);
  assert.doesNotMatch(threeLabelsHtml, /issue-label-overflow-wide/);
  assert.match(
    threeLabelsHtml,
    /class="inline-pill issue-label-pill issue-label-overflow-medium"[^>]*title="Labels: case-study, writing, research"[^>]*>\+2<\/span>/
  );
  assert.match(
    threeLabelsHtml,
    /class="inline-pill issue-label-pill issue-label-summary-narrow"[^>]*title="Labels \(3\): case-study, writing, research"[^>]*>[\s\S]*issue-label-tag-icon[\s\S]*<span>3<\/span><\/span>/
  );

  // 2. Happy path: 4+ display labels emit wide +1 pill, medium +3 pill, and narrow 4 pill
  const fourLabelsHtml = renderIssueTypeAndLabels({
    number: 193,
    state: 'OPEN',
    type: 'task',
    labels: ['alpha', 'beta', 'gamma', 'delta']
  });
  assert.match(fourLabelsHtml, /class="issue-label-group" data-label-count="4"/);
  assert.match(fourLabelsHtml, /class="inline-pill issue-label-pill issue-label-overflow-wide" title="delta">\+1<\/span>/);
  assert.match(fourLabelsHtml, /class="inline-pill issue-label-pill issue-label-overflow-medium"[^>]*title="Labels: alpha, beta, gamma, delta"[^>]*>\+3<\/span>/);
  assert.match(fourLabelsHtml, /class="inline-pill issue-label-pill issue-label-summary-narrow"[^>]*>[\s\S]*<span>4<\/span><\/span>/);

  // 3. Happy path: 1 display label omits medium +N overflow pill but keeps narrow tag-count pill
  const oneLabelHtml = renderIssueTypeAndLabels({
    number: 194,
    state: 'OPEN',
    type: 'task',
    labels: ['case-study']
  });
  assert.match(oneLabelHtml, /class="issue-label-group" data-label-count="1"/);
  assert.match(oneLabelHtml, /issue-label-chip is-primary"[^>]*>case-study<\/span>/);
  assert.doesNotMatch(oneLabelHtml, /issue-label-overflow-medium/);
  assert.doesNotMatch(oneLabelHtml, /issue-label-overflow-wide/);
  assert.match(oneLabelHtml, /issue-label-summary-narrow"[^>]*>[\s\S]*<span>1<\/span><\/span>/);

  // 4. Happy path: 0 display labels omits .issue-label-group entirely
  const zeroLabelsHtml = renderIssueTypeAndLabels({
    number: 195,
    state: 'OPEN',
    type: 'bug',
    labels: ['bug', 'model:hydrogen', 'P1']
  });
  assert.doesNotMatch(zeroLabelsHtml, /issue-label-group/);
  assert.match(zeroLabelsHtml, /issue-type-pill is-bug/);

  // 5. Happy path: renderIssueRow keeps priority, sub-issue toggle, model spark, and + controls outside .issue-label-group
  const fullRowHtml = renderIssueRow({
    number: 192,
    title: 'Draft cross-cutting case study',
    state: 'OPEN',
    type: 'feature',
    labels: ['enhancement', 'case-study', 'writing', 'research', 'P2', 'model:hydrogen'],
    subIssues: [{ number: 199, title: 'Sub', state: 'OPEN', labels: [] }],
    subIssuesSummary: { total: 1, completed: 0 }
  });
  assert.match(fullRowHtml, /data-issue-priority="P2"/);
  assert.match(fullRowHtml, /sub-issues-toggle-btn[^>]*>[\s\S]*0\/1/);
  assert.match(fullRowHtml, /issue-label-group/);
  assert.match(fullRowHtml, /data-new-sess-issue="192"/);

  // 6. Happy path: styles.css defines container-type: inline-size and @container breakpoints at 620px and 439px (<440px)
  assert.match(stylesCss, /\.issues-sections\s*\{[^}]*container-type:\s*inline-size;[^}]*container-name:\s*issues-pane;/s);
  assert.match(stylesCss, /@container\s+issues-pane\s+\(max-width:\s*620px\)\s*\{[\s\S]*?\.issue-label-chip\.is-secondary[\s\S]*?\.issue-label-overflow-wide[\s\S]*?display:\s*none;[\s\S]*?\.issue-label-overflow-medium[\s\S]*?display:\s*inline-flex;/s);
  assert.match(stylesCss, /@container\s+issues-pane\s+\(max-width:\s*439px\)\s*\{[\s\S]*?\.issue-label-chip[\s\S]*?\.issue-label-overflow-medium[\s\S]*?display:\s*none;[\s\S]*?\.issue-label-summary-narrow[\s\S]*?display:\s*inline-flex;/s);

  // 7. Failure paths: strict input validation
  assert.throws(() => renderIssueTypeAndLabels(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => renderIssueTypeAndLabels({ number: 192 }, 'invalid'), { name: 'TypeError', message: /CRITICAL:/ });
});

test('Archive & Wrap-Up modal supports linked Linear issues AXI-37 (#194)', async () => {
  // 1. resolveArchiveWrapUpDefaults extracts AXI-37 from issues and annotationTitle
  const linearSess = {
    conversationId: 'conv-linear-ui-194',
    tier: 'ATOMIC',
    title: 'Reduce formality in Section 3',
    annotationTitle: '[AXI-37] Reduce formality in Section 3',
    issues: ['AXI-37'],
    progress: { percent: 100, status: 'COMPLETED' },
    isLinkedWorktree: false,
    git: { branch: 'main', uncommittedFiles: 0, aheadCount: 0, isMerged: false }
  };
  const linearDefaults = resolveArchiveWrapUpDefaults(linearSess);
  assert.deepEqual(linearDefaults.issueKeys, ['AXI-37']);
  assert.deepEqual(linearDefaults.issueNumbers, []);
  assert.equal(linearDefaults.defaultCloseIssue, true);

  // 2. buildArchiveSessionForm renders Linear Issues section, close checkbox, and remarks textarea
  const linearFormHtml = buildArchiveSessionForm({
    sessionTitle: linearSess.annotationTitle,
    issueKeys: linearDefaults.issueKeys,
    issueNumbers: linearDefaults.issueNumbers,
    defaultCloseIssue: linearDefaults.defaultCloseIssue
  });
  assert.match(linearFormHtml, /<span>Linear Issues<\/span>/);
  assert.match(linearFormHtml, /id="inp-arch-close-issue" value="AXI-37" checked/);
  assert.match(linearFormHtml, /Close linked Linear Issue <strong>AXI-37<\/strong>/);
  assert.match(linearFormHtml, /id="inp-arch-issue-comment"/);

  // 3. Mixed GitHub + Linear issues
  const mixedFormHtml = buildArchiveSessionForm({
    sessionTitle: 'Mixed task',
    issueKeys: ['#12', 'AXI-37'],
    defaultCloseIssue: true
  });
  assert.match(mixedFormHtml, /<span>Linked Issues<\/span>/);
  assert.match(mixedFormHtml, /Close linked Issues <strong>#12, AXI-37<\/strong>/);

  // 4. buildClientArchiveWrapUpPlan uses Linear-aware step label
  const linearPlan = buildClientArchiveWrapUpPlan({
    conversationId: 'conv-linear-ui-194',
    closeIssue: true,
    issueKeys: ['AXI-37'],
    issueNumbers: []
  });
  assert.equal(linearPlan[0].activeLabel, 'Closing Linear issue AXI-37…');
  assert.equal(linearPlan[0].doneLabel, 'Closed AXI-37');

  // 5. promptArchiveSession submits issueKeys: ['AXI-37'] to /api/archive-session
  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: { remove: () => {}, add: () => {} } },
    'inp-arch-push': { checked: true },
    'inp-arch-close-issue': { checked: true },
    'inp-arch-issue-comment': { value: 'Reduced formality in Section 3.' }
  };
  let capturedPayload = null;
  const confirmAction = promptArchiveSession({
    doc: {
      getElementById: (id) => elements[id] || null,
      querySelector: () => null
    },
    sess: linearSess,
    apiCall: async (_url, _method, body) => {
      capturedPayload = body;
      return { workspaces: [] };
    },
    onCompleted: () => {}
  });
  await confirmAction();
  assert.deepEqual(capturedPayload.issueKeys, ['AXI-37']);
  assert.deepEqual(capturedPayload.issueNumbers, []);
  assert.equal(capturedPayload.closeIssue, true);
  assert.equal(capturedPayload.issueComment, 'Reduced formality in Section 3.');
});

test('Linear API Key 2-State UX (#193) - Happy Path & Failure Paths', async () => {
  const {
    formatLinearVerificationMessage,
    buildLinearCredentialsSectionHtml,
    promptWorkspaceSettings
  } = globalThis.SolonyModals;

  // 1. formatLinearVerificationMessage - Happy Path & Failure Paths
  assert.deepEqual(
    formatLinearVerificationMessage({ valid: true, canRead: true, canWrite: true, organizationName: 'Axiomfab', viewerName: 'Martin Luka' }),
    { tone: 'success', text: '✓ Connected to Axiomfab (Martin Luka) — Read & Write access verified' }
  );
  assert.deepEqual(
    formatLinearVerificationMessage({ valid: true, canRead: true, canWrite: false, organizationName: 'Axiomfab' }),
    { tone: 'warning', text: '⚠ Read-only key (Axiomfab) — browsing works; creating/editing issues disabled' }
  );
  assert.deepEqual(
    formatLinearVerificationMessage({ valid: false, error: 'Invalid or revoked Linear API key (HTTP 401)' }),
    { tone: 'error', text: '✕ Invalid or revoked Linear API key (HTTP 401)' }
  );
  assert.throws(
    () => formatLinearVerificationMessage(/** @type {any} */ (null)),
    { name: 'TypeError', message: /CRITICAL: result/ }
  );
  assert.throws(
    () => formatLinearVerificationMessage(/** @type {any} */ ({ valid: 'yes' })),
    { name: 'TypeError', message: /CRITICAL: result\.valid/ }
  );

  // 2. buildLinearCredentialsSectionHtml - Happy Path & Failure Paths
  const state1Html = buildLinearCredentialsSectionHtml({
    hasLinearApiKey: true,
    source: 'config',
    maskedKey: 'lin_api_••••7890',
    verification: { organizationName: 'Axiomfab', viewerName: 'Martin Luka', canRead: true, canWrite: true }
  });
  assert.match(state1Html, /class="linear-cred-dot"/);
  assert.match(state1Html, /<code class="linear-cred-masked">lin_api_••••7890<\/code>/);
  assert.match(state1Html, /Axiomfab \(Martin Luka\)/);
  assert.match(state1Html, /id="btn-ws-linear-key-test"/);
  assert.match(state1Html, /id="btn-ws-linear-key-reset"/);
  assert.doesNotMatch(state1Html, /id="inp-ws-linear-api-key"/);
  assert.doesNotMatch(state1Html, /type="checkbox"/);

  const state2ReplaceHtml = buildLinearCredentialsSectionHtml(
    { hasLinearApiKey: true, source: 'config', maskedKey: 'lin_api_••••7890' },
    { mode: 'input', feedback: { tone: 'error', text: '✕ Invalid or revoked Linear API key (HTTP 401)' } }
  );
  assert.match(state2ReplaceHtml, /id="inp-ws-linear-api-key"[^>]*type="password"/);
  assert.match(state2ReplaceHtml, /id="btn-ws-linear-key-verify"/);
  assert.match(state2ReplaceHtml, /id="btn-ws-linear-key-clear"/);
  assert.match(state2ReplaceHtml, /id="btn-ws-linear-key-cancel"/);
  assert.match(state2ReplaceHtml, /linear-cred-feedback is-error[^>]*>✕ Invalid or revoked Linear API key \(HTTP 401\)</);

  assert.throws(
    () => buildLinearCredentialsSectionHtml(/** @type {any} */ ('bad')),
    { name: 'TypeError', message: /CRITICAL: creds/ }
  );
  assert.throws(
    () => buildLinearCredentialsSectionHtml(null, /** @type {any} */ ('bad')),
    { name: 'TypeError', message: /CRITICAL: options/ }
  );

  // 3. Interactive State 1 <-> State 2 transitions in promptWorkspaceSettings
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
      toggle: (c, force) => (force === undefined ? (set.has(c) ? (set.delete(c), false) : (set.add(c), true)) : (force ? (set.add(c), true) : (set.delete(c), false))),
      contains: (c) => set.has(c)
    };
  };
  let credContainerHtml = '';
  const dynamicEls = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: makeClassList(['hidden']) },
    'ws-linear-binding-fields': { innerHTML: '' },
    'ws-linear-credentials-container': {
      get innerHTML() { return credContainerHtml; },
      set innerHTML(html) {
        credContainerHtml = String(html);
        // Materialize active buttons/inputs from rendered HTML for mock DOM interaction
        for (const id of [
          'btn-ws-linear-key-test',
          'btn-ws-linear-key-reset',
          'btn-ws-linear-key-cancel',
          'btn-ws-linear-key-clear',
          'btn-ws-linear-key-verify',
          'inp-ws-linear-api-key'
        ]) {
          if (credContainerHtml.includes(`id="${id}"`)) {
            if (!dynamicEls[id]) {
              dynamicEls[id] = { value: '', onclick: null, focus: () => {} };
            }
          } else {
            delete dynamicEls[id];
          }
        }
      }
    }
  };
  const mockDoc = { getElementById: (id) => dynamicEls[id] || null };
  dynamicEls['ws-linear-credentials-container'].innerHTML = state1Html;

  const apiCalls = [];
  let catalogReloaded = false;
  let updatedCreds = null;
  promptWorkspaceSettings({
    doc: mockDoc,
    workspace: { name: 'Solony', description: 'Board' },
    linearCredentials: { hasLinearApiKey: true, source: 'config', maskedKey: 'lin_api_••••7890' },
    loadLinearCatalog: async (opts) => {
      if (opts && opts.forceRefresh) catalogReloaded = true;
      return { configured: true, teams: [{ id: 't1', key: 'ENG', name: 'Engineering' }], projects: [] };
    },
    onCredentialsUpdated: (c) => { updatedCreds = c; },
    apiCall: async (url, method, body) => {
      apiCalls.push({ url, method, body });
      if (url === '/api/linear-verify-key' && body && body.apiKey === 'lin_api_bad') {
        return { valid: false, canRead: false, canWrite: false, errorCode: 'UNAUTHORIZED', error: 'Invalid or revoked Linear API key (HTTP 401)' };
      }
      if (url === '/api/linear-verify-key') {
        return {
          valid: true,
          canRead: true,
          canWrite: true,
          viewerName: 'Martin Luka',
          organizationName: 'Axiomfab',
          maskedKey: 'lin_api_••••new1',
          saved: Boolean(body && body.save),
          linearCredentials: {
            hasLinearApiKey: true,
            source: 'config',
            maskedKey: 'lin_api_••••new1',
            verification: { viewerName: 'Martin Luka', organizationName: 'Axiomfab', canRead: true, canWrite: true }
          }
        };
      }
      return {};
    },
    onCompleted: () => {}
  });

  // Click Test in State 1
  await dynamicEls['btn-ws-linear-key-test'].onclick();
  assert.equal(apiCalls[0].url, '/api/linear-verify-key');
  assert.match(credContainerHtml, /✓ Connected to Axiomfab \(Martin Luka\) — Read &amp; Write access verified/);

  // Click Reset -> transitions to State 2; click Cancel -> returns to State 1
  dynamicEls['btn-ws-linear-key-reset'].onclick();
  assert.match(credContainerHtml, /id="inp-ws-linear-api-key"/);
  dynamicEls['btn-ws-linear-key-cancel'].onclick();
  assert.match(credContainerHtml, /id="btn-ws-linear-key-test"/);

  // Click Reset -> invalid key keeps State 2 open with inline error
  dynamicEls['btn-ws-linear-key-reset'].onclick();
  dynamicEls['inp-ws-linear-api-key'].value = 'lin_api_bad';
  await dynamicEls['btn-ws-linear-key-verify'].onclick();
  assert.match(credContainerHtml, /id="inp-ws-linear-api-key"/);
  assert.match(credContainerHtml, /✕ Invalid or revoked Linear API key \(HTTP 401\)/);

  // Valid key -> verifies, saves, transitions to State 1, and reloads catalog dropdowns
  dynamicEls['inp-ws-linear-api-key'].value = 'lin_api_valid_new1';
  await dynamicEls['btn-ws-linear-key-verify'].onclick();
  assert.match(credContainerHtml, /id="btn-ws-linear-key-test"/);
  assert.match(credContainerHtml, /lin_api_••••new1/);
  assert.equal(catalogReloaded, true);
  assert.equal(updatedCreds.maskedKey, 'lin_api_••••new1');
});

test('Linear bundle launchTitle & Archive Wrap-Up tracker scoping (#195) - Happy Path & Failure Paths', async () => {
  const { groupOpenIssuesIntoBundles } = globalThis.SolonyCards;
  const {
    resolveArchiveWrapUpDefaults,
    buildArchiveSessionForm,
    buildClientArchiveWrapUpPlan,
    promptArchiveSession
  } = globalThis.SolonyModals;

  // 1. groupOpenIssuesIntoBundles formats Linear bundle launchTitle with AXI-24, AXI-25 instead of #24, #25
  const linearBundleIssues = [
    {
      key: 'AXI-25',
      identifier: 'AXI-25',
      provider: 'linear',
      number: 25,
      title: 'Intro Part 2',
      state: 'OPEN',
      labels: [{ name: 'bundle:introduction' }],
      bundle: 'introduction'
    },
    {
      key: 'AXI-24',
      identifier: 'AXI-24',
      provider: 'linear',
      number: 24,
      title: 'Intro Part 1',
      state: 'OPEN',
      labels: [{ name: 'bundle:introduction' }],
      bundle: 'introduction'
    }
  ];
  const bundleGroups = groupOpenIssuesIntoBundles(linearBundleIssues);
  assert.equal(bundleGroups.length, 1);
  assert.equal(bundleGroups[0].launchTitle, 'Bundle Introduction (AXI-24, AXI-25)');

  // 2. resolveArchiveWrapUpDefaults scopes by issueTracker: 'linear' and ignores stray (#24, #25)
  const leakyLinearSess = {
    conversationId: 'conv-195-ui-linear',
    tier: 'ATOMIC',
    title: 'Bundle Introduction (#24, #25)',
    annotationTitle: '[AXI-24][AXI-25] Bundle Introduction (#24, #25)',
    issues: ['AXI-24', 'AXI-25'],
    progress: { percent: 100 },
    git: { branch: 'feat/intro', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
  };
  const linearDefaults = resolveArchiveWrapUpDefaults(leakyLinearSess, { issueTracker: 'linear' });
  assert.deepEqual(linearDefaults.issueKeys, ['AXI-24', 'AXI-25']);
  assert.deepEqual(linearDefaults.issueNumbers, []);

  // 3. resolveArchiveWrapUpDefaults scopes by issueTracker: 'github' and ignores stray ABC-99
  const leakyGhSess = {
    conversationId: 'conv-195-ui-gh',
    tier: 'ATOMIC',
    title: '[#12] Fix ABC-99 edge case',
    issues: ['#12'],
    progress: { percent: 100 },
    git: { branch: 'feat/fix-12', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
  };
  const ghDefaults = resolveArchiveWrapUpDefaults(leakyGhSess, { issueTracker: 'github' });
  assert.deepEqual(ghDefaults.issueKeys, ['#12']);
  assert.deepEqual(ghDefaults.issueNumbers, [12]);

  // Failure path: invalid options object throws TypeError
  assert.throws(
    () => resolveArchiveWrapUpDefaults(leakyLinearSess, /** @type {any} */ ('invalid')),
    { name: 'TypeError', message: /CRITICAL: options must be a plain object/ }
  );

  // 4. buildArchiveSessionForm & buildClientArchiveWrapUpPlan filter out stray #24 when issueTracker is 'linear'
  const formHtml = buildArchiveSessionForm({
    sessionTitle: leakyLinearSess.annotationTitle,
    issueKeys: ['#24', '#25', 'AXI-24', 'AXI-25'],
    issueNumbers: [24, 25],
    issueTracker: 'linear',
    defaultCloseIssue: true
  });
  assert.match(formHtml, /id="inp-arch-close-issue" value="AXI-24,AXI-25" checked/);
  assert.match(formHtml, /Close linked Linear Issues <strong>AXI-24, AXI-25<\/strong>/);

  const clientPlan = buildClientArchiveWrapUpPlan({
    conversationId: 'conv-195-ui-linear',
    closeIssue: true,
    issueKeys: ['#24', '#25', 'AXI-24', 'AXI-25'],
    issueNumbers: [24, 25],
    issueTracker: 'linear'
  });
  assert.equal(clientPlan[0].activeLabel, 'Closing Linear issues AXI-24, AXI-25…');

  // 5. promptArchiveSession forwards issueTracker: 'linear' and submits only ['AXI-24', 'AXI-25']
  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: { remove: () => {}, add: () => {} } },
    'inp-arch-push': { checked: true },
    'inp-arch-close-issue': { checked: true },
    'inp-arch-issue-comment': { value: 'Bundle completed.' }
  };
  let capturedPayload = null;
  const confirmAction = promptArchiveSession({
    doc: {
      getElementById: (id) => elements[id] || null,
      querySelector: () => null
    },
    sess: leakyLinearSess,
    issueTracker: 'linear',
    apiCall: async (_url, _method, body) => {
      capturedPayload = body;
      return { workspaces: [] };
    },
    onCompleted: () => {}
  });
  await confirmAction();
  assert.deepEqual(capturedPayload.issueKeys, ['AXI-24', 'AXI-25']);
  assert.deepEqual(capturedPayload.issueNumbers, []);
  assert.equal(capturedPayload.issueTracker, 'linear');
});

test('resolveEffectiveIssuePriority & renderIssueRow (#197) - Happy Path & Failure Paths: Linear native priority takes precedence over stale P0-P4 labels', () => {
  const { resolveEffectiveIssuePriority, renderIssueRow } = globalThis.SolonyCards;

  // 1. Linear issue with native priority P1 and stale P2/P3 labels resolves and renders P1
  const linearUpdated = {
    key: 'AXI-23',
    identifier: 'AXI-23',
    number: 23,
    title: 'Linear native priority precedence',
    state: 'OPEN',
    source: 'linear',
    linearPriority: 2,
    priority: 'P1',
    labels: ['P2', 'P3', 'bug']
  };
  assert.equal(resolveEffectiveIssuePriority(linearUpdated), 'P1');
  const updatedHtml = renderIssueRow(linearUpdated, { trackerDisplayName: 'Linear' });
  assert.match(updatedHtml, /data-issue-priority="P1"/);
  assert.doesNotMatch(updatedHtml, /data-issue-priority="P[23]"/);

  // 2. Linear issue identified via provider: 'linear' without linearPriority numeric field
  assert.equal(resolveEffectiveIssuePriority({
    provider: 'linear',
    priority: 'P0',
    labels: ['P2']
  }), 'P0');

  // 3. Cleared Linear native priority (linearPriority: 0, priority: null) renders P? despite stale P2 label
  const linearCleared = {
    key: 'AXI-26',
    identifier: 'AXI-26',
    number: 26,
    title: 'Linear cleared priority',
    state: 'OPEN',
    source: 'linear',
    linearPriority: 0,
    priority: null,
    labels: ['P2']
  };
  assert.equal(resolveEffectiveIssuePriority(linearCleared), null);
  const clearedHtml = renderIssueRow(linearCleared, { trackerDisplayName: 'Linear' });
  assert.match(clearedHtml, />P\?</);
  assert.doesNotMatch(clearedHtml, /data-issue-priority="P2"/);

  // 4. linearPriority === 0 overrides even a stale priority string + label
  assert.equal(resolveEffectiveIssuePriority({
    source: 'linear',
    linearPriority: 0,
    priority: 'P2',
    labels: ['P3']
  }), null);

  // 5. GitHub issues: explicit priority first, falling back to labels
  assert.equal(resolveEffectiveIssuePriority({ number: 42, priority: 'P1', labels: ['P2'] }), 'P1');
  assert.equal(resolveEffectiveIssuePriority({ number: 43, labels: ['P3'] }), 'P3');

  // 6. Failure / edge paths
  assert.equal(resolveEffectiveIssuePriority(null), null);
  assert.equal(resolveEffectiveIssuePriority(/** @type {any} */ ([])), null);
  assert.equal(resolveEffectiveIssuePriority({ priority: 'INVALID', labels: [] }), null);
});

test('UI (#199) Expanded Worker Cards Fixed Uniform Height: CSS & rendering regression checks', () => {
  const css = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');

  // 1. .project-card has box-sizing: border-box and .card-header / .card-footer do not shrink
  assert.match(css, /\.project-card\s*\{[^}]*box-sizing:\s*border-box;/s);
  assert.match(css, /\.card-header\s*\{[^}]*flex-shrink:\s*0;/s);
  assert.match(css, /\.card-footer\.meta-row\s*\{[^}]*margin-top:\s*auto;[^}]*flex-shrink:\s*0;/s);

  // 2. .card-narrative locks a fixed 2-line height matching line-height: 1.45 & -webkit-line-clamp: 2
  assert.match(
    css,
    /\.card-narrative\s*\{[^}]*line-height:\s*1\.45;[^}]*-webkit-line-clamp:\s*2;[^}]*overflow:\s*hidden;[^}]*height:\s*calc\(2 \* 1\.45em\);[^}]*min-height:\s*calc\(2 \* 1\.45em\);[^}]*flex-shrink:\s*0;/s
  );

  // 3. Minimized cards still hide .card-narrative and .card-footer
  assert.match(css, /\.project-card\.is-minimized\s+\.card-narrative[\s\S]*?\.project-card\.is-minimized\s+\.card-footer\s*\{\s*display:\s*none;/);

  // 4. Expanded atomic card with empty narrative renders the .card-narrative.is-empty slot
  const emptyNarrativeHtml = renderSessionCard({
    conversationId: 'conv-199-empty',
    title: 'Fresh Worker',
    progress: { percent: 0 },
    git: { branch: 'feat/issue-199', uncommittedFiles: 0 }
  }, false, {});
  assert.match(emptyNarrativeHtml, /<div class="card-narrative is-empty" aria-hidden="true"><\/div>/);
  assert.doesNotMatch(emptyNarrativeHtml, /is-minimized/);

  // 5. Expanded scratch card also renders the .card-narrative.is-empty slot
  const scratchHtml = renderSessionCard({
    conversationId: 'conv-199-scratch',
    title: 'Scratch Session'
  }, true, {});
  assert.match(scratchHtml, /<div class="card-narrative is-empty" aria-hidden="true"><\/div>/);

  // 6. Expanded card with narrative preserves full tooltip title for truncated text
  const fullNarrative = 'Implementing fixed uniform 2-line narrative height across all expanded worker cards to prevent masonry vertical jumping.';
  const populatedHtml = renderSessionCard({
    conversationId: 'conv-199-full',
    title: 'Active Worker',
    progress: { percent: 50, status: 'IN_PROGRESS', reason: fullNarrative },
    git: { branch: 'feat/issue-199', uncommittedFiles: 1 }
  }, false, {});
  assert.match(populatedHtml, new RegExp(`<div class="card-narrative" title="${fullNarrative.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">`));
  assert.doesNotMatch(populatedHtml, /card-narrative is-empty/);

  // 7. Minimized card retains is-minimized class
  const minimizedHtml = renderSessionCard({
    conversationId: 'conv-199-min',
    title: 'Minimized Worker',
    progress: { percent: 100, reason: 'Done.' }
  }, false, { minimizedCardIds: new Set(['conv-199-min']) });
  assert.match(minimizedHtml, /class="project-card session-card[^"]*is-minimized/);
});

test('UI (#201) Multi-Workspace Overview terminology replaces Portfolio HQ and Program Portfolio in UI strings', () => {
  const appJs = fs.readFileSync(new URL('../sidecars/solony-panel/ui/app.js', import.meta.url), 'utf8');
  const serverMjs = fs.readFileSync(new URL('../sidecars/solony-panel/server.mjs', import.meta.url), 'utf8');
  const cardsJs = fs.readFileSync(new URL('../sidecars/solony-panel/ui/cards.js', import.meta.url), 'utf8');

  assert.match(appJs, /headerTitle\.textContent\s*=\s*'Multi-Workspace Overview'/);
  assert.match(appJs, /id="btn-init-prog">Initialize Multi-Workspace Overview<\/button>/);
  assert.doesNotMatch(appJs, /'Program Portfolio'|Initialize Program HQ/);

  assert.match(serverMjs, /Loading Multi-Workspace Overview/);
  assert.match(serverMjs, /label:\s*'Multi-Workspace Overview ready'/);
  assert.doesNotMatch(serverMjs, /Loading Program Portfolio|Program Portfolio ready/);

  assert.match(cardsJs, /aria-label="Multi-Workspace Overview"/);
  assert.match(cardsJs, /<span>Remove workspace from Multi-Workspace Overview<\/span>/);
  assert.doesNotMatch(cardsJs, /aria-label="Program HQ Portfolio"|Remove workspace from Program HQ/);
});

test('UI (#204) Untracked dropzone is always present when collapsed or empty, reveals on drag, and demotes without clobbering board-order', async () => {
  // 1. Collapsed & empty Untracked (0) still renders #scratch-tray-grid with is-collapsed and drop hint
  const emptyCollapsedHtml = renderWorkspaceTabPanel({
    workspace: { name: 'Solony', roadmap: [] },
    atomicProjects: [
      { conversationId: 'active-204', title: 'Active Worker', git: { branch: 'feat/204', uncommittedFiles: 0 } }
    ],
    scratchSessions: []
  }, { activeTab: 'workers', scratchExpanded: false });
  assert.match(emptyCollapsedHtml, /<h4 id="scratch-tray-title" class="section-title">Untracked \(0\)<\/h4>/);
  assert.match(emptyCollapsedHtml, /id="scratch-tray-grid" class="card-grid is-collapsed" data-collapsed="true"/);
  assert.match(emptyCollapsedHtml, /data-drop-hint="Drop here to untrack"/);

  // 2. Dragging an active worker toggles is-worker-dragging on #tab-panel-workers and demotes on drop onto collapsed #scratch-tray-grid
  const createdMap = new Map();
  const fakeSortable = {
    create: (el, opts) => {
      const inst = { el, opts, destroy: () => {} };
      createdMap.set(el.id, inst);
      return inst;
    }
  };
  const panelClasses = new Set();
  const workersPanelEl = {
    id: 'tab-panel-workers',
    classList: {
      add: (c) => panelClasses.add(c),
      remove: (c) => panelClasses.delete(c),
      contains: (c) => panelClasses.has(c)
    }
  };
  const activeGridEl = {
    id: 'active-board-grid',
    children: [{ getAttribute: (name) => (name === 'data-session-id' ? 'active-204' : null) }]
  };
  const scratchGridEl = {
    id: 'scratch-tray-grid',
    children: [{ getAttribute: (name) => (name === 'data-session-id' ? 'active-204' : null) }],
    getAttribute: (name) => (name === 'data-collapsed' ? 'true' : null),
    classList: { contains: (c) => c === 'is-collapsed' }
  };
  const fakeDoc = {
    getElementById: (id) => {
      if (id === 'tab-panel-workers') return workersPanelEl;
      if (id === 'active-board-grid') return activeGridEl;
      if (id === 'scratch-tray-grid') return scratchGridEl;
      return null;
    }
  };

  const apiCalls = [];
  let dragState = false;
  let lastState = null;
  const instances = initWorkspaceDragAndDrop({
    doc: fakeDoc,
    Sortable: fakeSortable,
    state: { atomicProjects: [], scratchSessions: [] },
    apiCall: async (path, method, body) => {
      apiCalls.push({ path, method, body });
      return { ok: true, path };
    },
    onStateChange: (next) => { lastState = next; },
    onDragStateChange: (dragging) => { dragState = dragging; }
  });
  assert.equal(instances.length, 2);

  const activeSortable = createdMap.get('active-board-grid');
  const scratchSortable = createdMap.get('scratch-tray-grid');
  assert.ok(activeSortable);
  assert.ok(scratchSortable);

  activeSortable.opts.onStart();
  assert.equal(dragState, true);
  assert.equal(panelClasses.has('is-worker-dragging'), true);

  await scratchSortable.opts.onAdd({
    item: { getAttribute: (attr) => (attr === 'data-session-id' ? 'active-204' : null) }
  });
  assert.equal(panelClasses.has('is-worker-dragging'), false);
  assert.equal(apiCalls.some((c) => c.path === '/api/demote' && c.body.conversationId === 'active-204'), true);
  assert.equal(apiCalls.some((c) => c.path === '/api/reorder-cards'), false);
  assert.deepEqual(lastState, { ok: true, path: '/api/demote' });

  activeSortable.opts.onEnd();
  assert.equal(dragState, false);
  assert.equal(panelClasses.has('is-worker-dragging'), false);

  // 3. Reconciler respects collapsed #scratch-tray-grid (updates title count without injecting hidden cards)
  const rDoc = {
    createElement: (tag) => makeNode(tag),
    getElementById: (id) => {
      if (id === 'active-board-grid') return rActiveGrid;
      if (id === 'scratch-tray-title') return rScratchTitle;
      if (id === 'scratch-tray-grid') return rScratchGrid;
      return null;
    }
  };
  const makeNode = (tag, attrs = {}) => {
    const node = {
      tagName: tag.toUpperCase(),
      ownerDocument: rDoc,
      attributes: { ...attrs },
      children: [],
      textContent: '',
      innerHTML: '',
      classList: { contains: (c) => String(node.attributes.class || '').split(/\s+/).includes(c) },
      getAttribute: (k) => (k in node.attributes ? node.attributes[k] : null),
      setAttribute: (k, v) => { node.attributes[k] = String(v); },
      appendChild: (c) => { node.children.push(c); return c; },
      remove: () => {}
    };
    return node;
  };
  const rActiveGrid = makeNode('div', { id: 'active-board-grid' });
  const rScratchTitle = makeNode('h4', { id: 'scratch-tray-title' });
  const rScratchGrid = makeNode('div', { id: 'scratch-tray-grid', class: 'card-grid is-collapsed', 'data-collapsed': 'true' });
  const reconciled = globalThis.SolonyReconciler.reconcileWorkersBoard(rDoc, {
    atomicProjects: [],
    scratchSessions: [{ conversationId: 'scr-1', summary: 'Hidden scratch' }]
  }, { renderSessionCard });
  assert.equal(reconciled, true);
  assert.equal(rScratchTitle.textContent, 'Untracked (1)');
  assert.equal(rScratchGrid.children.length, 0);

  // 4. CSS hides collapsed grid by default and reveals dropzone during drag
  const stylesCss = fs.readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  assert.match(stylesCss, /#scratch-tray-grid\.is-collapsed\s*\{[\s\S]*display:\s*none;/);
  assert.match(stylesCss, /#tab-panel-workers\.is-worker-dragging\s+#scratch-tray-grid\.is-collapsed\s*\{[\s\S]*display:\s*flex;/);
  assert.match(stylesCss, /#tab-panel-workers\.is-worker-dragging\s+#scratch-tray-grid\.is-collapsed:empty::after\s*\{[\s\S]*content:\s*attr\(data-drop-hint\)/);
});

test('Dynamic Model Catalog & Inline Effort Picker UI Wiring (#205, #206) - Happy Path', () => {
  const appJs = fs.readFileSync(new URL('../sidecars/solony-panel/ui/app.js', import.meta.url), 'utf8');
  const serverMjs = fs.readFileSync(new URL('../sidecars/solony-panel/server.mjs', import.meta.url), 'utf8');
  const stylesCss = fs.readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');

  // Server wires async /api/models with forceRefresh support, startup pre-warm, and allowStaleOnPoll on /api/state
  assert.match(serverMjs, /app\.api\('\/api\/models',\s*async/);
  assert.match(serverMjs, /forceRefresh/);
  assert.match(serverMjs, /getModelCatalogForState\(\{\s*allowStaleOnPoll:\s*true\s*\}\)/);

  // Client wires lazy refresh on picker/modal open, forceRefresh on manual sync, and keyboard navigation
  assert.match(appJs, /function refreshModelCatalogIfNeeded\(/);
  assert.match(appJs, /\/api\/models\?forceRefresh=1/);
  assert.match(appJs, /menu\.onkeydown\s*=/);

  // Styles define effort tier pills using semantic --sol-* tokens (no hardcoded hex)
  assert.match(stylesCss, /\.issue-model-tier-pill\s*\{[\s\S]*var\(--sol-bg-muted\)/);
  assert.match(stylesCss, /\.issue-model-tier-pill\.is-selected\s*\{[\s\S]*var\(--sol-accent-soft\)/);

  // Inline model picker renders effort pills and highlights exact selected effort tier
  const models = [
    { id: 'gemini-helium-low', label: 'Gemini Helium (Low)' },
    { id: 'gemini-helium-medium', label: 'Gemini Helium (Medium)' },
    { id: 'gemini-helium-high', label: 'Gemini Helium (High)' },
    { id: 'gemini-helium-xhigh', label: 'Gemini Helium (XHigh)' },
    { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' }
  ];
  const html = globalThis.SolonyCards.renderIssueModelPicker(206, 'helium-high', models, { isOpen: true });
  assert.match(html, /class="issue-model-family-row is-selected\b/);
  assert.match(html, /class="issue-model-tier-pill is-selected\b[^"]*"[^>]*data-issue-model-set="206" data-model-tag="helium-high"/);
  assert.match(html, /data-issue-model-set="206" data-model-tag="orchestrator-neon"/);
  assert.match(html, /Recommended model: Gemini Helium \(High\) — click to change/);
});

test('Unified Model & Thinking-Level Selector (#209) - Happy Path: groups models & Orchestrator variants cleanly across Issues tab and Launch Worker modal with interactive combobox', () => {
  const picker = globalThis.SolonyModelPicker;
  assert.ok(picker && typeof picker.buildUnifiedModelGroups === 'function');

  const sampleModels = [
    { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)', badge: 'New' },
    { id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)', badge: 'New' },
    { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)', badge: 'New' },
    { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)', badge: 'New' },
    { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
    { id: 'gemini-4-carbon-low', label: 'Gemini Carbon (Low)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
    { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)', badge: 'New' },
    { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)', badge: 'New' }
  ];

  // 1. Groups standard models in strict Low -> Med -> High -> XHigh order & groups Orchestrator variants without raw slugs
  const groups = picker.buildUnifiedModelGroups(sampleModels, 'orchestrator-neon');
  const neon = groups.find((g) => g.tag === 'neon');
  const orch = groups.find((g) => g.tag === 'orchestrator');
  assert.ok(neon);
  assert.equal(neon.badge, 'New');
  assert.deepEqual(neon.tiers.map((t) => t.effort), ['low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(neon.tiers.map((t) => t.shortLabel), ['Low', 'Med', 'High', 'XHigh']);

  assert.ok(orch);
  assert.equal(orch.isVariantGroup, true);
  assert.equal(orch.label, 'Orchestrator');
  assert.equal(orch.isSelected, true);
  assert.deepEqual(orch.tiers.map((t) => t.shortLabel), ['Neon', 'Carbon']);
  assert.equal(orch.tiers.find((t) => t.tag === 'orchestrator-neon')?.isSelected, true);
  assert.equal(orch.tiers.find((t) => t.tag === 'orchestrator')?.isSelected, false);

  // 2. Issues tab picker renders grouped Orchestrator pills without raw monospace slug tags
  const issueMenuHtml = globalThis.SolonyCards.renderIssueModelPicker(209, 'orchestrator-neon', sampleModels, { isOpen: true });
  assert.match(issueMenuHtml, /class="issue-inline-picker-menu issue-model-menu sol-model-menu"/);
  assert.match(issueMenuHtml, /data-issue-model-set="209" data-model-tag="orchestrator-neon"[^>]*>Neon<\/button>/);
  assert.match(issueMenuHtml, /data-issue-model-set="209" data-model-tag="orchestrator"[^>]*>Carbon<\/button>/);
  assert.doesNotMatch(issueMenuHtml, /class="issue-picker-option-tag"/);

  // 3. Launch Worker modal renders the unified combobox + shared grouped menu (no native <select id="inp-lw-model">)
  const formHtml = buildLaunchWorkerForm({
    title: 'Unify model selector',
    issues: ['#209'],
    issueCatalog: [{ number: 209, title: 'Unify selector', state: 'OPEN', recommendedModel: 'neon-high', labels: ['model:neon-high'] }],
    availableModels: sampleModels,
    activeModelId: 'gemini-4-neon-medium'
  });
  assert.doesNotMatch(formHtml, /<select id="inp-lw-model"/);
  assert.match(formHtml, /<input type="hidden" id="inp-lw-model" value="gemini-4-neon-high" class="is-model-preselected"/);
  assert.match(formHtml, /id="btn-lw-model-trigger" class="sol-model-combobox-trigger is-model-preselected"/);
  assert.match(formHtml, /id="lw-model-trigger-label">Gemini Neon \(High\)<\/span>/);
  assert.match(formHtml, /data-modal-model-select="lw-model" data-model-id="gemini-pro-orchestrator-neon"[^>]*>Neon<\/button>/);
  assert.match(formHtml, /data-modal-model-select="lw-model" data-model-id="gemini-pro-orchestrator"[^>]*>Carbon<\/button>/);

  // 4. mountModalModelPicker interactive lifecycle: open, click pill, close, Escape, setValue, setPreselected, destroy
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...cls) => cls.forEach((c) => set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c)
    };
  };
  let menuButtons = [];
  const docListeners = new Map();
  let triggerFocused = false;
  const wrapEl = { classList: makeClassList(), contains: () => false };
  const inputEl = { value: 'gemini-4-neon-high', classList: makeClassList(['is-model-preselected']) };
  const labelEl = { textContent: 'Gemini Neon (High)' };
  const triggerAttrs = { 'aria-expanded': 'false', title: 'Gemini Neon (High)' };
  const triggerEl = {
    classList: makeClassList(['sol-model-combobox-trigger', 'is-model-preselected']),
    setAttribute: (k, v) => { triggerAttrs[k] = String(v); },
    getAttribute: (k) => triggerAttrs[k] ?? null,
    focus: () => { triggerFocused = true; }
  };
  const menuEl = {
    classList: makeClassList(['hidden']),
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(val) {
      this._html = String(val || '');
      menuButtons = [];
      for (const m of this._html.matchAll(/<button[^>]*data-modal-model-select="([^"]+)"[^>]*data-model-id="([^"]+)"[^>]*>/g)) {
        const modelId = m[2];
        menuButtons.push({
          getAttribute: (attr) => (attr === 'data-model-id' ? modelId : (attr === 'data-modal-model-select' ? m[1] : null)),
          onclick: null,
          focus: () => {}
        });
      }
    },
    querySelectorAll: (sel) => (sel.includes('data-modal-model-select') || sel.includes('menuitemradio') ? menuButtons : []),
    querySelector: () => menuButtons[0] || null
  };
  const mockDoc = {
    activeElement: null,
    getElementById: (id) => ({
      'lw-model-wrap': wrapEl,
      'inp-lw-model': inputEl,
      'btn-lw-model-trigger': triggerEl,
      'lw-model-trigger-label': labelEl,
      'lw-model-menu': menuEl
    })[id] || null,
    addEventListener: (ev, fn) => docListeners.set(ev, fn),
    removeEventListener: (ev) => docListeners.delete(ev)
  };

  const changes = [];
  const ctrl = picker.mountModalModelPicker(mockDoc, {
    pickerId: 'lw-model',
    inputId: 'inp-lw-model',
    availableModels: sampleModels,
    onChange: (nextId) => changes.push(nextId)
  });

  assert.equal(ctrl.isOpen(), false);
  triggerEl.onclick({ stopPropagation: () => {} });
  assert.equal(ctrl.isOpen(), true);
  assert.equal(triggerAttrs['aria-expanded'], 'true');
  assert.equal(menuEl.classList.contains('hidden'), false);

  // Select Orchestrator (Neon) pill -> updates input, trigger label, fires onChange, closes menu
  const orchNeonBtn = menuButtons.find((b) => b.getAttribute('data-model-id') === 'gemini-pro-orchestrator-neon');
  assert.ok(orchNeonBtn);
  orchNeonBtn.onclick({ stopPropagation: () => {} });
  assert.equal(inputEl.value, 'gemini-pro-orchestrator-neon');
  assert.equal(labelEl.textContent, 'Orchestrator (Neon)');
  assert.deepEqual(changes, ['gemini-pro-orchestrator-neon']);
  assert.equal(ctrl.isOpen(), false);
  assert.equal(triggerFocused, true);

  // Reopen and press Escape -> closes menu and stops propagation so parent modal stays open
  ctrl.open();
  assert.equal(ctrl.isOpen(), true);
  let escapeStopped = false;
  menuEl.onkeydown({ key: 'Escape', preventDefault: () => {}, stopPropagation: () => { escapeStopped = true; } });
  assert.equal(ctrl.isOpen(), false);
  assert.equal(escapeStopped, true);

  // setPreselected syncs both hidden input and visible combobox trigger
  ctrl.setPreselected(false);
  assert.equal(inputEl.classList.contains('is-model-preselected'), false);
  assert.equal(triggerEl.classList.contains('is-model-preselected'), false);

  ctrl.destroy();
  assert.equal(docListeners.has('click'), false);

  // 5. Static wiring checks: index.html, server.mjs, and themed scrollbar in styles.css
  const indexHtml = fs.readFileSync(new URL('../sidecars/solony-panel/ui/index.html', import.meta.url), 'utf8');
  const serverMjs = fs.readFileSync(new URL('../sidecars/solony-panel/server.mjs', import.meta.url), 'utf8');
  const stylesCss = fs.readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  assert.ok(indexHtml.indexOf('/ui/model-picker.js') > -1);
  assert.ok(indexHtml.indexOf('/ui/model-picker.js') < indexHtml.indexOf('/ui/cards.js'));
  assert.ok(indexHtml.indexOf('/ui/model-picker.js') < indexHtml.indexOf('/ui/modals.js'));
  assert.match(serverMjs, /app\.page\('\/ui\/model-picker\.js'/);
  assert.match(stylesCss, /\.issue-inline-picker-menu::-webkit-scrollbar/);
  assert.match(stylesCss, /\.sol-model-combobox-trigger\s*\{/);
});

test('Unified Model & Thinking-Level Selector (#209) - Failure Paths 1 & 2: strict input validation throws TypeError with CRITICAL prefix', () => {
  const picker = globalThis.SolonyModelPicker;

  // buildUnifiedModelGroups
  assert.throws(() => picker.buildUnifiedModelGroups(/** @type {any} */ ('bad')), {
    name: 'TypeError',
    message: /CRITICAL: availableModels must be an Array when provided\./
  });
  assert.throws(() => picker.buildUnifiedModelGroups([], /** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: currentSelection must be a string, null, or undefined\./
  });

  // renderUnifiedModelMenuHtml
  assert.throws(() => picker.renderUnifiedModelMenuHtml(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: groups must be an Array\./
  });
  assert.throws(() => picker.renderUnifiedModelMenuHtml([], /** @type {any} */ ([])), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });

  // renderModalModelComboboxHtml
  assert.throws(() => picker.renderModalModelComboboxHtml(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: opts must be a non-null plain object\./
  });
  assert.throws(() => picker.renderModalModelComboboxHtml({ availableModels: /** @type {any} */ ('bad') }), {
    name: 'TypeError',
    message: /CRITICAL: opts\.availableModels must be an Array when provided\./
  });

  // mountModalModelPicker
  assert.throws(() => picker.mountModalModelPicker(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: doc must be a valid document object with getElementById\./
  });
  assert.throws(() => picker.mountModalModelPicker({ getElementById: () => null }, { onChange: /** @type {any} */ ('nope') }), {
    name: 'TypeError',
    message: /CRITICAL: opts\.onChange must be a function when provided\./
  });
});

test('Modal Model Picker Popover (#212) - body-portaled fixed positioning, upward flip, scroll handling, and cleanup', () => {
  const picker = globalThis.SolonyModelPicker;
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...cls) => cls.forEach((c) => set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c)
    };
  };

  const bodyChildren = [];
  const wrapChildren = [];
  const bodyEl = {
    appendChild: (node) => {
      if (node.parentNode && node.parentNode._children) {
        const idx = node.parentNode._children.indexOf(node);
        if (idx !== -1) node.parentNode._children.splice(idx, 1);
      }
      node.parentNode = bodyEl;
      bodyChildren.push(node);
    },
    removeChild: (node) => {
      const idx = bodyChildren.indexOf(node);
      if (idx !== -1) bodyChildren.splice(idx, 1);
      if (node.parentNode === bodyEl) node.parentNode = null;
    },
    _children: bodyChildren
  };
  let wrapConnected = true;
  const wrapEl = {
    classList: makeClassList(),
    get isConnected() { return wrapConnected; },
    contains: (target) => target === wrapEl || wrapChildren.includes(target),
    appendChild: (node) => {
      if (node.parentNode && node.parentNode._children) {
        const idx = node.parentNode._children.indexOf(node);
        if (idx !== -1) node.parentNode._children.splice(idx, 1);
      }
      node.parentNode = wrapEl;
      wrapChildren.push(node);
    },
    _children: wrapChildren
  };

  const inputEl = { value: 'gemini-4-neon-high', classList: makeClassList() };
  const labelEl = { textContent: 'Gemini Neon (High)' };
  let triggerRect = { left: 40, top: 460, bottom: 492, right: 300, width: 260, height: 32 };
  let modalBodyRect = { top: 80, bottom: 520 };
  const triggerAttrs = { 'aria-expanded': 'false' };
  const triggerEl = {
    classList: makeClassList(['sol-model-combobox-trigger']),
    setAttribute: (k, v) => { triggerAttrs[k] = String(v); },
    getAttribute: (k) => triggerAttrs[k] ?? null,
    getBoundingClientRect: () => triggerRect,
    focus: () => {}
  };
  const menuChild = { id: 'menu-child' };
  const menuEl = {
    classList: makeClassList(['hidden', 'sol-modal-model-menu']),
    style: {},
    parentNode: wrapEl,
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(val) { this._html = String(val || ''); },
    contains: (target) => target === menuEl || target === menuChild,
    remove: () => {
      if (menuEl.parentNode && menuEl.parentNode._children) {
        const idx = menuEl.parentNode._children.indexOf(menuEl);
        if (idx !== -1) menuEl.parentNode._children.splice(idx, 1);
      }
      menuEl.parentNode = null;
    },
    getBoundingClientRect: () => {
      const top = Number.parseFloat(menuEl.style.top) || 0;
      const left = Number.parseFloat(menuEl.style.left) || 0;
      const width = Number.parseFloat(menuEl.style.width) || 260;
      const height = 280;
      return { left, top, right: left + width, bottom: top + height, width, height };
    },
    querySelectorAll: () => [],
    querySelector: () => null
  };
  wrapChildren.push(menuEl);

  const modalBodyEl = {
    getBoundingClientRect: () => modalBodyRect
  };
  const docListeners = new Map();
  const mockDoc = {
    body: bodyEl,
    documentElement: { clientWidth: 420, clientHeight: 560 },
    activeElement: null,
    getElementById: (id) => ({
      'lw-model-wrap': wrapConnected ? wrapEl : null,
      'inp-lw-model': inputEl,
      'btn-lw-model-trigger': triggerEl,
      'lw-model-trigger-label': labelEl,
      'lw-model-menu': menuEl.parentNode ? menuEl : null,
      'modal-body': modalBodyEl
    })[id] || null,
    addEventListener: (ev, fn) => docListeners.set(ev, fn),
    removeEventListener: (ev) => docListeners.delete(ev)
  };

  const ctrl = picker.mountModalModelPicker(mockDoc, {
    pickerId: 'lw-model',
    inputId: 'inp-lw-model',
    availableModels: [
      { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
      { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' }
    ]
  });

  // 1. Trigger near bottom of 560px viewport -> portals to body, uses fixed positioning, flips upward
  ctrl.open();
  assert.equal(ctrl.isOpen(), true);
  assert.equal(bodyChildren.includes(menuEl), true);
  assert.equal(wrapChildren.includes(menuEl), false);
  assert.equal(menuEl.classList.contains('is-portaled'), true);
  assert.equal(menuEl.classList.contains('opens-up'), true);
  assert.equal(menuEl.style.position, 'fixed');
  assert.equal(menuEl.style.zIndex, '110');
  assert.equal(menuEl.style.top, 'auto');
  assert.equal(menuEl.style.bottom, '104px');
  assert.equal(menuEl.style.maxHeight, '320px');

  // 2. Click inside portaled menu stays open; click outside closes & restores to wrapEl
  const docClick = docListeners.get('click');
  assert.equal(typeof docClick, 'function');
  docClick({ target: menuChild });
  assert.equal(ctrl.isOpen(), true);
  docClick({ target: { id: 'outside' } });
  assert.equal(ctrl.isOpen(), false);
  assert.equal(bodyChildren.length, 0);
  assert.equal(wrapChildren.includes(menuEl), true);
  assert.equal(menuEl.classList.contains('is-portaled'), false);
  assert.equal(menuEl.style.position, '');
  assert.equal(menuEl.style.bottom, '');

  // 3. Scroll inside menu keeps open; scrolling trigger out of #modal-body closes cleanly
  ctrl.open();
  const scrollFn = docListeners.get('scroll');
  assert.equal(typeof scrollFn, 'function');
  scrollFn({ target: menuChild });
  assert.equal(ctrl.isOpen(), true);
  triggerRect = { left: 40, top: 20, bottom: 52, right: 300, width: 260, height: 32 };
  scrollFn({ target: modalBodyEl });
  assert.equal(ctrl.isOpen(), false);
  assert.equal(bodyChildren.length, 0);

  // 4. Destroy while open when wrapEl is detached leaves zero orphaned nodes in document.body
  triggerRect = { left: 40, top: 120, bottom: 152, right: 300, width: 260, height: 32 };
  ctrl.open();
  assert.equal(bodyChildren.includes(menuEl), true);
  assert.equal(menuEl.classList.contains('opens-up'), false);
  assert.equal(menuEl.style.top, '156px');
  wrapConnected = false;
  ctrl.destroy();
  assert.equal(bodyChildren.length, 0);
  assert.equal(docListeners.has('click'), false);
  assert.equal(docListeners.has('scroll'), false);

  // 5. CSS rule ensures fixed positioning & z-index above modal overlay
  const stylesCss = fs.readFileSync(new URL('../sidecars/solony-panel/ui/styles.css', import.meta.url), 'utf8');
  assert.match(stylesCss, /\.sol-modal-model-menu\.is-portaled\s*\{[\s\S]*position:\s*fixed;/);
  assert.match(stylesCss, /\.sol-modal-model-menu\.is-portaled\s*\{[\s\S]*z-index:\s*calc\(var\(--sol-z-modal\)\s*\+\s*10\);/);
});






