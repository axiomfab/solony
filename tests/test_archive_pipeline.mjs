import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_ARCHIVE_SUBPROCESS_TIMEOUT_MS,
  DEFAULT_ARCHIVE_JOB_STALE_MS,
  ORPHANED_ARCHIVE_JOB_ERROR_MESSAGE,
  ARCHIVE_WRAP_UP_STEP_IDS,
  resolveArchiveSubprocessTimeoutMs,
  isSubprocessTimeoutError,
  createSubprocessTimeoutError,
  resolveArchiveCommitTarget,
  refreshSessionGitAfterCommit,
  collectIssueKeysForClose,
  collectIssueNumbersForClose,
  buildArchiveWrapUpPlan,
  isSessionAlreadyMergedOnBaseBranch,
  resolveLeftoverFeatureBranch,
  resolveSessionGitState,
  mergeSessionBranch,
  clearSessionGitStateCache,
  formatArchiveWrapUpProgressMessage,
  writeSessionArchiveProgress,
  executeArchiveWrapUpPipeline,
  closeGitHubIssue,
  closeGitHubIssueAsync,
  sanitizeArchiveWrapUpOptions,
  execArchiveCommandAsync,
  recoverOrphanedArchiveWrapUpJobs,
  executeArchiveWrapUpPipelineAsync,
  startArchiveWrapUpJob,
  getArchiveWrapUpJob,
  getWorkspaceArchiveWrapUpJobs,
  dismissArchiveWrapUpJob,
  clearArchiveWrapUpJobs,
  ensureWorktree,
  initWorkspace,
  elevateSession,
  archiveSession,
  setSessionProgress,
  isMergeConflictResolutionCompleted,
  buildPostConflictWrapUpState,
  clearSessionResolvingMergeConflict,
  isArchiveOwnerProcessRunning,
  watchConflictResolutionForResume,
  resumeResolvedArchiveWrapUpJobs,
  MERGE_CONFLICT_RESOLVING_MESSAGE,
  MERGE_CONFLICT_RESOLVED_WRAPUP_MESSAGE,
  MERGE_CONFLICT_RESOLUTION_INCOMPLETE_ERROR,
  getWorkspaceBoardState
} from '../src/core/solony-core.mjs';
import { processHookEvent } from '../hooks/solony-hook.mjs';

test('buildArchiveWrapUpPlan (#40, #80) - Happy Path: builds indexed sequence of enabled wrap-up steps ending in archive', () => {
  assert.deepEqual(ARCHIVE_WRAP_UP_STEP_IDS, [
    'commit',
    'merge',
    'checkout_base',
    'prune',
    'push',
    'close_issue',
    'archive'
  ]);

  const plan = buildArchiveWrapUpPlan(
    {
      conversationId: 'conv-r12-plan',
      commitChanges: true,
      mergeWorktree: true,
      pruneWorktree: true,
      pushRemote: true,
      closeIssue: true,
      issueNumbers: [40, 41]
    },
    { conversationId: 'conv-r12-plan', issue: '#40' }
  );

  assert.equal(plan.length, 6);
  assert.deepEqual(plan.map((s) => s.id), ['commit', 'merge', 'prune', 'push', 'close_issue', 'archive']);
  assert.equal(plan[0].index, 1);
  assert.equal(plan[0].total, 6);
  assert.match(plan[4].activeLabel, /#40, #41/);
  assert.equal(plan[5].index, 6);
  assert.equal(plan[5].id, 'archive');

  const minimalPlan = buildArchiveWrapUpPlan({ conversationId: 'conv-minimal' });
  assert.equal(minimalPlan.length, 1);
  assert.equal(minimalPlan[0].id, 'archive');
});

test('buildArchiveWrapUpPlan (#40) - Failure Path 1 & 2: invalid data or non-plain existingSession throws TypeError', () => {
  assert.throws(() => buildArchiveWrapUpPlan(null), {
    name: 'TypeError',
    message: /CRITICAL: data must be a non-null plain object/
  });
  assert.throws(() => buildArchiveWrapUpPlan({ conversationId: '' }), {
    name: 'TypeError',
    message: /CRITICAL: data must be a non-null plain object with a non-empty conversationId\./
  });
  assert.throws(() => buildArchiveWrapUpPlan({ conversationId: 'c1' }, ['invalid']), {
    name: 'TypeError',
    message: /CRITICAL: existingSession must be a plain object, null, or undefined\./
  });
});

test('formatArchiveWrapUpProgressMessage (#40, #76) - Happy Path: formats concise current-step active progress and failure messages cleanly', () => {
  const activeMsg = formatArchiveWrapUpProgressMessage({
    active: true,
    currentStepIndex: 3,
    totalSteps: 7,
    currentLabel: 'Pruning worktree & feature branch…',
    completedSteps: ['Committed changes', 'Merged into main']
  });
  assert.equal(
    activeMsg,
    '3/7 - Pruning worktree & feature branch…'
  );
  assert.doesNotMatch(activeMsg, /⏳|Wrap-up|✓|Committed changes/);

  const errMsg = formatArchiveWrapUpProgressMessage({
    active: false,
    currentStepIndex: 2,
    totalSteps: 5,
    currentLabel: 'Merging branch into main…',
    completedSteps: ['Committed changes'],
    error: 'CRITICAL: Merge conflict in sidecars/solony-panel/ui/cards.js'
  });
  assert.equal(
    errMsg,
    '⚠️ Wrap-up failed (2/5 — Merging branch into main): Merge conflict in sidecars/solony-panel/ui/cards.js • Completed: Committed changes'
  );

  assert.equal(formatArchiveWrapUpProgressMessage({ active: false }), '');
});

test('formatArchiveWrapUpProgressMessage (#40) - Failure Path 1 & 2: invalid progressState or active flag throws TypeError', () => {
  assert.throws(() => formatArchiveWrapUpProgressMessage(null), {
    name: 'TypeError',
    message: /CRITICAL: progressState must be a non-null plain object\./
  });
  assert.throws(() => formatArchiveWrapUpProgressMessage({ active: 'yes' }), {
    name: 'TypeError',
    message: /CRITICAL: progressState\.active must be a boolean when provided\./
  });
});

test('writeSessionArchiveProgress (#40) - Happy Path & Failure Paths: persists and clears archiveWrapUp atomically and validates inputs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-archprog-'));
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-ap', name: 'AP Test', description: '' });
    elevateSession(tmpDir, 'conv-prog-1', { title: 'Worker Progress' });

    const written = writeSessionArchiveProgress(tmpDir, 'conv-prog-1', {
      active: true,
      currentStepId: 'merge',
      currentStepIndex: 2,
      totalSteps: 4,
      completedSteps: ['Committed changes'],
      currentLabel: 'Merging branch into main…',
      message: '⏳ Wrap-up (2/4): Merging branch into main… • ✓ Committed changes',
      error: null
    });
    assert.equal(written.archiveWrapUp.active, true);
    assert.equal(written.archiveWrapUp.currentStepId, 'merge');

    const boardWhileArchiving = getWorkspaceBoardState(tmpDir);
    assert.equal(boardWhileArchiving.atomicProjects[0].archiveWrapUp.currentStepId, 'merge');

    const cleared = writeSessionArchiveProgress(tmpDir, 'conv-prog-1', null);
    assert.equal(cleared.archiveWrapUp, null);

    assert.throws(() => writeSessionArchiveProgress('', 'conv-prog-1', null), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => writeSessionArchiveProgress(tmpDir, '', null), {
      name: 'TypeError',
      message: /CRITICAL: conversationId must be a non-empty string\./
    });
    assert.throws(() => writeSessionArchiveProgress(tmpDir, 'conv-prog-1', ['bad']), {
      name: 'TypeError',
      message: /CRITICAL: archiveWrapUp must be a plain object or null\./
    });
    assert.throws(() => writeSessionArchiveProgress(path.join(tmpDir, 'missing-dir'), 'conv-prog-1', null), {
      name: 'Error',
      message: /CRITICAL: canonicalRoot does not exist/
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('executeArchiveWrapUpPipeline (#40) - Happy Path: runs all 6 steps in order, emits live step progress, supports onlyStep, and persists cleared archiveWrapUp', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-pipe-happy-'));
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-pipe', name: 'Pipeline Test', description: '' });
    elevateSession(tmpDir, 'conv-pipe-1', {
      title: '[#40] Live Progress',
      issue: '#40'
    });

    const events = [];
    const callOrder = [];
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', 'conv-pipe-1.json');

    executeArchiveWrapUpPipeline(
      tmpDir,
      {
        conversationId: 'conv-pipe-1',
        commitChanges: true,
        commitMessage: 'feat: test',
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: true,
        closeIssue: true,
        issueNumbers: [40],
        issueComment: 'Done'
      },
      {
        execFn: (_cmd, args) => {
          if (args.includes('commit')) callOrder.push('commit');
          if (args.includes('push')) callOrder.push('push');
          return '';
        },
        mergeFn: () => {
          const disk = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
          assert.equal(disk.archiveWrapUp.active, true);
          assert.equal(disk.archiveWrapUp.currentStepId, 'merge');
          assert.deepEqual(disk.archiveWrapUp.completedSteps, ['Committed changes']);
          callOrder.push('merge');
        },
        cleanupFn: () => callOrder.push('prune'),
        closeIssueFn: (_root, opts) => callOrder.push(`close_issue:${opts.issueNumber}`),
        archiveFn: () => {
          callOrder.push('archive');
          return { session: { conversationId: 'conv-pipe-1', archived: true, archiveWrapUp: null } };
        },
        onStepProgress: (st) => events.push({ step: st.currentStepId, idx: st.currentStepIndex, total: st.totalSteps, msg: st.message })
      }
    );

    assert.deepEqual(callOrder, [
      'commit',
      'merge',
      'prune',
      'push',
      'close_issue:40',
      'archive'
    ]);
    assert.deepEqual(events.map((e) => e.step), ['commit', 'merge', 'prune', 'push', 'close_issue', 'archive']);
    assert.match(events[0].msg, /^1\/6 - Committing uncommitted changes…$/);
    assert.match(events[1].msg, /^2\/6 - Merging branch into main…$/);
    assert.match(events[5].msg, /^6\/6 - Archiving worker session…$/);

    // Verify single-step (onlyStep) orchestration mode for live browser-driven steps
    elevateSession(tmpDir, 'conv-step-1', { title: 'Step Runner', issue: '#40' });
    const step1 = executeArchiveWrapUpPipeline(
      tmpDir,
      {
        conversationId: 'conv-step-1',
        commitChanges: true,
        mergeWorktree: true,
        onlyStep: 'merge',
        stepIndex: 2,
        totalSteps: 3,
        completedSteps: ['Committed changes']
      },
      {
        mergeFn: () => {},
        archiveFn: () => {
          throw new Error('archiveFn must NOT run when onlyStep is merge');
        }
      }
    );
    assert.equal(step1.ok, true);
    assert.equal(step1.step, 'merge');
    assert.deepEqual(step1.completedSteps, ['Committed changes', 'Merged into main']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('executeArchiveWrapUpPipeline (#40) - Failure Path 1 & 2: validates invalid arguments/onlyStep and persists failure error on abort without archiving', () => {
  assert.throws(() => executeArchiveWrapUpPipeline('', { conversationId: 'c1' }), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => executeArchiveWrapUpPipeline('C:/tmp', { conversationId: 'c1', onlyStep: 'invalid_step' }), {
    name: 'TypeError',
    message: /CRITICAL: data\.onlyStep must be one of:/
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-pipe-fail-'));
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-fail', name: 'Failure Test', description: '' });
    elevateSession(tmpDir, 'conv-fail-1', { title: 'Failing Wrap-Up' });

    let archiveCalled = false;
    let progressErrEvent = null;

    assert.throws(
      () => executeArchiveWrapUpPipeline(
        tmpDir,
        {
          conversationId: 'conv-fail-1',
          commitChanges: true,
          mergeWorktree: true,
          pruneWorktree: true
        },
        {
          execFn: () => '',
          mergeFn: () => {
            const err = new Error('CRITICAL: Merge conflict on src/core/cards.js');
            err.code = 'MERGE_CONFLICT';
            throw err;
          },
          archiveFn: () => {
            archiveCalled = true;
            return {};
          },
          onStepProgress: (st) => {
            if (st.error) progressErrEvent = st;
          }
        }
      ),
      {
        message: /Merge conflict on src\/core\/cards\.js/
      }
    );

    assert.equal(archiveCalled, false, 'archiveFn MUST NOT execute when an earlier wrap-up step fails');
    assert.ok(progressErrEvent);
    assert.equal(progressErrEvent.active, false);
    assert.equal(progressErrEvent.failedStepId, 'merge');
    assert.match(progressErrEvent.message, /^⚠️ Wrap-up failed \(2\/4 — Merging branch into main\): Merge conflict on src\/core\/cards\.js • Completed: Committed changes/);

    const board = getWorkspaceBoardState(tmpDir);
    assert.equal(board.atomicProjects.length, 1, 'Failed wrap-up must keep session card active on board');
    assert.equal(board.atomicProjects[0].archiveWrapUp.active, false);
    assert.equal(board.atomicProjects[0].archiveWrapUp.failedStepId, 'merge');
    assert.match(board.atomicProjects[0].archiveWrapUp.message, /Merge conflict on src\/core\/cards\.js/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildArchiveWrapUpPlan & executeArchiveWrapUpPipeline (R13) - Happy Path & Failure Paths: collects and closes all multi-issue references in ascending order', async () => {
  const planSingle = buildArchiveWrapUpPlan(
    { conversationId: 'conv-single', closeIssue: true },
    { conversationId: 'conv-single', issues: ['#33'], issue: '#33' }
  );
  assert.equal(planSingle[0].activeLabel, 'Closing GitHub issue #33…');

  const planMulti = buildArchiveWrapUpPlan(
    { conversationId: 'conv-multi', closeIssue: true },
    { conversationId: 'conv-multi', issues: ['#35', '#33'], issue: '#33', annotationTitle: '[R10][#33][#35][#36] Task' }
  );
  assert.equal(planMulti[0].activeLabel, 'Closing GitHub issues #33, #35, #36…');
  assert.equal(planMulti[0].doneLabel, 'Closed #33, #35, #36');

  // Failure paths on plan builder
  assert.throws(() => buildArchiveWrapUpPlan(null, {}), {
    name: 'TypeError',
    message: /CRITICAL: data must be a non-null plain object/
  });
  assert.throws(() => buildArchiveWrapUpPlan({ conversationId: 'conv-multi' }, []), {
    name: 'TypeError',
    message: /CRITICAL: existingSession must be a plain object, null, or undefined\./
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-arch-multi-'));
  const pbtxtPaths = [];
  try {
    initWorkspace(tmpDir, { workspaceId: 'arch-multi', name: 'Arch Multi', description: 'Archive multi-issue test workspace', type: 'web' });

    elevateSession(tmpDir, 'conv-arch-multi', {
      title: '[#36][#34] Archive Multi',
      issues: ['#36', '#34']
    });

    const closedNumbers = [];
    const result = await executeArchiveWrapUpPipeline(
      tmpDir,
      {
        conversationId: 'conv-arch-multi',
        closeIssue: true,
        commitChanges: false,
        mergeWorktree: false,
        pruneWorktree: false,
        pushRemote: false
      },
      {
        closeIssueFn: (_root, { issueNumber }) => {
          closedNumbers.push(issueNumber);
          return { closed: true, issueNumber };
        }
      }
    );
    if (result?.pbtxtPath) pbtxtPaths.push(result.pbtxtPath);

    assert.equal(result.session.archived, true);
    assert.deepEqual(closedNumbers, [34, 36]);
  } finally {
    for (const p of pbtxtPaths) {
      if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('collectIssueNumbersForClose & sanitizeArchiveWrapUpOptions (R21 / #51) - Happy Path & Failure Paths', () => {
  assert.deepEqual(
    collectIssueNumbersForClose(null, { issueNumbers: ['51', 12] }, { issues: ['#99'] }),
    [12, 51]
  );
  assert.deepEqual(
    collectIssueNumbersForClose(null, {}, { issues: ['#52', '#51'], annotationTitle: '[#53] Title' }),
    [51, 52, 53]
  );

  const sanitized = sanitizeArchiveWrapUpOptions({
    conversationId: ' conv-r21 ',
    commitChanges: true,
    commitMessage: ' feat: async wrap-up ',
    mergeWorktree: true,
    returnToBaseBranch: false,
    pruneWorktree: false,
    pushRemote: true,
    closeIssue: true,
    issueNumbers: ['#51', 10, '#51'],
    issueComment: ' Shipped '
  });
  assert.deepEqual(sanitized, {
    conversationId: 'conv-r21',
    commitChanges: true,
    commitMessage: 'feat: async wrap-up',
    mergeWorktree: true,
    returnToBaseBranch: false,
    pruneWorktree: false,
    pushRemote: true,
    closeIssue: true,
    issueNumbers: [10, 51],
    issueKeys: ['#10', '#51'],
    issueComment: 'Shipped'
  });

  // Failure paths
  assert.throws(() => collectIssueNumbersForClose(123, {}), {
    name: 'TypeError',
    message: /CRITICAL: root must be a string, null, or undefined\./
  });
  assert.throws(() => sanitizeArchiveWrapUpOptions({ conversationId: '' }), {
    name: 'TypeError',
    message: /CRITICAL: data must be a non-null plain object with a non-empty conversationId\./
  });
  assert.throws(() => sanitizeArchiveWrapUpOptions({ conversationId: 'c1', commitChanges: 'yes' }), {
    name: 'TypeError',
    message: /CRITICAL: data\.commitChanges must be a boolean when provided\./
  });
  assert.throws(() => sanitizeArchiveWrapUpOptions({ conversationId: 'c1', issueNumbers: '51' }), {
    name: 'TypeError',
    message: /CRITICAL: data\.issueNumbers must be an Array when provided\./
  });
});

test('closeGitHubIssueAsync (R21 / #51) - Happy Path & Failure Paths: closes issue asynchronously and updates issues.json', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-gh-async-'));
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-gh-async', name: 'GH Async', description: '' });
    const issuesFile = path.join(tmpDir, '.solony', 'issues.json');
    fs.writeFileSync(issuesFile, JSON.stringify([{ number: 51, state: 'OPEN', title: 'Async wrap-up' }]), 'utf8');

    const calls = [];
    const res = await closeGitHubIssueAsync(tmpDir, {
      issueNumber: '#51',
      comment: 'Done in R21',
      execAsyncFn: async (cmd, args) => {
        calls.push([cmd, ...args]);
        return 'closed';
      }
    });
    assert.deepEqual(res, { number: 51, state: 'CLOSED', comment: 'Done in R21', ghClosed: true });
    assert.deepEqual(calls, [['gh', 'issue', 'close', '51', '--comment', 'Done in R21']]);
    const saved = JSON.parse(fs.readFileSync(issuesFile, 'utf8'));
    assert.equal(saved[0].state, 'CLOSED');

    await assert.rejects(() => closeGitHubIssueAsync('', { issueNumber: 51 }), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    await assert.rejects(() => closeGitHubIssueAsync(tmpDir, { issueNumber: -3 }), {
      name: 'TypeError',
      message: /CRITICAL: params\.issueNumber must be a positive integer\./
    });
    await assert.rejects(() => closeGitHubIssueAsync(path.join(tmpDir, 'missing'), { issueNumber: 51 }), {
      name: 'Error',
      message: /CRITICAL: canonicalRoot does not exist/
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('executeArchiveWrapUpPipelineAsync & startArchiveWrapUpJob (R21 / #51) - Happy Path: runs asynchronously in background, exposes live /api/state progress without client loop, deduplicates concurrent jobs, and clears on archive', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-async-job-'));
  const annotDir = path.join(tmpDir, 'mock-annotations');
  clearArchiveWrapUpJobs();
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-async', name: 'Async Job Test', description: '' });
    elevateSession(tmpDir, 'conv-async-1', {
      title: '[#51] Server Async Wrap-Up',
      issue: '#51'
    });

    const gates = [];
    const releaseNext = () => {
      const fn = gates.shift();
      if (fn) fn();
    };
    const stepOrder = [];
    let scheduledRun = null;

    const { job, alreadyRunning, completionPromise } = startArchiveWrapUpJob(
      tmpDir,
      {
        conversationId: 'conv-async-1',
        commitChanges: true,
        commitMessage: 'feat: async test',
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: true,
        closeIssue: true,
        issueNumbers: [51],
        issueComment: 'Wrapped up async'
      },
      {
        scheduleFn: (fn) => {
          scheduledRun = fn;
        },
        yieldFn: () => new Promise((resolve) => {
          gates.push(resolve);
        }),
        execAsyncFn: async (_cmd, args) => {
          if (args.includes('commit')) stepOrder.push('commit');
          if (args.includes('push')) stepOrder.push('push');
          return '';
        },
        mergeFn: async () => {
          stepOrder.push('merge');
        },
        cleanupFn: async () => {
          stepOrder.push('prune');
        },
        closeIssueFn: async (_root, { issueNumber }) => {
          stepOrder.push(`close:${issueNumber}`);
          return { number: issueNumber, state: 'CLOSED' };
        },
        archiveFn: async (root, convId) => {
          stepOrder.push('archive');
          return archiveSession(root, convId, { annotationsDir: annotDir });
        }
      }
    );

    assert.equal(alreadyRunning, false);
    assert.equal(job.active, true);
    assert.equal(job.currentStepId, 'commit');
    assert.equal(job.currentStepIndex, 1);
    assert.equal(job.totalSteps, 6);

    // /api/state immediately reflects step 1 (commit) before the background callback even starts
    const boardAtStart = getWorkspaceBoardState(tmpDir);
    assert.equal(boardAtStart.archiveJobs['conv-async-1'].active, true);
    assert.equal(boardAtStart.archiveJobs['conv-async-1'].currentStepIndex, 1);
    assert.match(boardAtStart.atomicProjects[0].archiveWrapUp.message, /^1\/6 - Committing uncommitted changes…$/);

    // Duplicate trigger returns existing active job without spawning a second run
    const duplicate = startArchiveWrapUpJob(tmpDir, { conversationId: 'conv-async-1' });
    assert.equal(duplicate.alreadyRunning, true);
    assert.equal(duplicate.job.jobId, job.jobId);

    // Active job cannot be dismissed
    assert.throws(() => dismissArchiveWrapUpJob(tmpDir, 'conv-async-1'), {
      name: 'Error',
      message: /CRITICAL: Cannot dismiss archive wrap-up job for 'conv-async-1' while it is actively running\./
    });

    // Launch background job independently of any client loop
    assert.equal(typeof scheduledRun, 'function');
    const bgPromise = scheduledRun();

    // Wait for step 1 yield gate, release step 1 (commit) -> advances to step 2 (merge)
    await new Promise((r) => setTimeout(r, 15));
    releaseNext();
    await new Promise((r) => setTimeout(r, 15));

    const boardStep2 = getWorkspaceBoardState(tmpDir);
    assert.equal(boardStep2.archiveJobs['conv-async-1'].currentStepId, 'merge');
    assert.equal(boardStep2.archiveJobs['conv-async-1'].currentStepIndex, 2);
    assert.match(boardStep2.atomicProjects[0].archiveWrapUp.message, /^2\/6 - Merging branch into main…$/);

    // Release remaining steps (merge, prune, push, close_issue, archive)
    for (let i = 0; i < 5; i += 1) {
      releaseNext();
      await new Promise((r) => setTimeout(r, 15));
    }

    await bgPromise;
    const finalOutcome = await completionPromise;
    assert.equal(finalOutcome.ok, true);
    assert.equal(finalOutcome.status, 'COMPLETED');
    assert.deepEqual(stepOrder, [
      'commit',
      'merge',
      'prune',
      'push',
      'close:51',
      'archive'
    ]);

    const boardAfterArchive = getWorkspaceBoardState(tmpDir);
    assert.equal(boardAfterArchive.atomicProjects.length, 0);
    assert.deepEqual(boardAfterArchive.archiveJobs, {});
    assert.equal(getArchiveWrapUpJob(tmpDir, 'conv-async-1'), null);
  } finally {
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('startArchiveWrapUpJob & dismissArchiveWrapUpJob (R21 / #51) - Failure Paths: persists step error in /api/state without archiving, allows dismiss, and validates inputs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-async-fail-'));
  clearArchiveWrapUpJobs();
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-async-fail', name: 'Async Fail Test', description: '' });
    elevateSession(tmpDir, 'conv-async-fail', {
      title: '[#51] Failing Background Job',
      issue: '#51'
    });

    let archiveCalled = false;
    const { completionPromise } = startArchiveWrapUpJob(
      tmpDir,
      {
        conversationId: 'conv-async-fail',
        commitChanges: false,
        mergeWorktree: false,
        pruneWorktree: false,
        pushRemote: true,
        closeIssue: true,
        issueNumbers: [51],
        issueComment: 'Keep this remark'
      },
      {
        yieldFn: async () => {},
        execAsyncFn: async () => {
          const err = new Error('remote rejected');
          err.stderr = 'fatal: remote rejected main';
          throw err;
        },
        archiveFn: async () => {
          archiveCalled = true;
          return {};
        }
      }
    );

    const outcome = await completionPromise;
    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, 'FAILED');
    assert.equal(archiveCalled, false);

    const boardAfterFail = getWorkspaceBoardState(tmpDir);
    assert.equal(boardAfterFail.atomicProjects.length, 1);
    const failedWrapUp = boardAfterFail.atomicProjects[0].archiveWrapUp;
    assert.equal(failedWrapUp.active, false);
    assert.equal(failedWrapUp.status, 'FAILED');
    assert.equal(failedWrapUp.failedStepId, 'push');
    assert.equal(failedWrapUp.requestOptions.pushRemote, true);
    assert.equal(failedWrapUp.requestOptions.issueComment, 'Keep this remark');
    assert.match(failedWrapUp.message, /⚠️ Wrap-up failed \(1\/3 — Pushing main to origin\): Failed to push 'main' to 'origin': fatal: remote rejected main/);
    assert.equal(boardAfterFail.archiveJobs['conv-async-fail'].status, 'FAILED');

    const dismissed = dismissArchiveWrapUpJob(tmpDir, 'conv-async-fail');
    assert.deepEqual(dismissed, { dismissed: true, conversationId: 'conv-async-fail' });

    const boardAfterDismiss = getWorkspaceBoardState(tmpDir);
    assert.deepEqual(boardAfterDismiss.archiveJobs, {});
    assert.equal(boardAfterDismiss.atomicProjects[0].archiveWrapUp, null);

    // Input validation failure paths
    assert.throws(() => getArchiveWrapUpJob('', 'conv-async-fail'), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => getArchiveWrapUpJob(tmpDir, ''), {
      name: 'TypeError',
      message: /CRITICAL: conversationId must be a non-empty string\./
    });
    assert.throws(() => getWorkspaceArchiveWrapUpJobs(''), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => dismissArchiveWrapUpJob(path.join(tmpDir, 'missing'), 'conv-async-fail'), {
      name: 'Error',
      message: /CRITICAL: canonicalRoot does not exist/
    });
    assert.throws(() => dismissArchiveWrapUpJob(tmpDir, ''), {
      name: 'TypeError',
      message: /CRITICAL: conversationId must be a non-empty string\./
    });
    await assert.rejects(() => executeArchiveWrapUpPipelineAsync('', { conversationId: 'c1' }), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    await assert.rejects(() => executeArchiveWrapUpPipelineAsync(tmpDir, { conversationId: 'c1' }, 'bad-deps'), {
      name: 'TypeError',
      message: /CRITICAL: deps must be a non-null plain object\./
    });
  } finally {
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveArchiveSubprocessTimeoutMs, isSubprocessTimeoutError & createSubprocessTimeoutError (R29 / #58) - Happy Path & Failure Paths', () => {
  assert.equal(DEFAULT_ARCHIVE_SUBPROCESS_TIMEOUT_MS, 30_000);
  assert.equal(resolveArchiveSubprocessTimeoutMs(), 30_000);
  assert.equal(resolveArchiveSubprocessTimeoutMs(1234.9), 1234);
  assert.equal(resolveArchiveSubprocessTimeoutMs(0.5), 1);

  assert.equal(isSubprocessTimeoutError({ code: 'ETIMEDOUT' }), true);
  assert.equal(isSubprocessTimeoutError({ code: 'SUBPROCESS_TIMEOUT' }), true);
  assert.equal(isSubprocessTimeoutError({ killed: true, signal: 'SIGTERM', code: null }), true);
  assert.equal(isSubprocessTimeoutError(new Error('Command timed out after 30s')), true);
  assert.equal(isSubprocessTimeoutError(new Error('Merge conflict in src/core/cards.js')), false);
  assert.equal(isSubprocessTimeoutError({ code: 'ABORT_ERR', name: 'AbortError', killed: true }), false);

  const timeoutErr = createSubprocessTimeoutError("pushing 'main' to 'origin'", 5000);
  assert.equal(timeoutErr.code, 'SUBPROCESS_TIMEOUT');
  assert.match(timeoutErr.message, /CRITICAL: Timed out after 5000ms while pushing 'main' to 'origin'\./);

  // Failure paths (2+ per exported unit)
  for (const badTimeout of [0, -100, '3000', NaN, Infinity, null]) {
    assert.throws(() => resolveArchiveSubprocessTimeoutMs(badTimeout), {
      name: 'TypeError',
      message: /CRITICAL: subprocessTimeoutMs must be a positive finite number when provided\./
    });
  }
  for (const badErr of [null, undefined, 'ETIMEDOUT', ['err']]) {
    assert.throws(() => isSubprocessTimeoutError(badErr), {
      name: 'TypeError',
      message: /CRITICAL: err must be a non-null Error or plain object\./
    });
  }
  assert.throws(() => createSubprocessTimeoutError('', 5000), {
    name: 'TypeError',
    message: /CRITICAL: actionDescription must be a non-empty string\./
  });
  assert.throws(() => createSubprocessTimeoutError('pushing', 0), {
    name: 'TypeError',
    message: /CRITICAL: subprocessTimeoutMs must be a positive finite number when provided\./
  });
});

test('resolveArchiveCommitTarget & refreshSessionGitAfterCommit (R29 / #58) - Happy Path & Failure Paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-commit-ctx-'));
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-ctx', name: 'Commit Ctx', description: '' });
    const wtDir = path.join(tmpDir, 'wt');
    fs.mkdirSync(wtDir, { recursive: true });
    elevateSession(tmpDir, 'conv-ctx-1', { title: 'Commit Context' });
    const ctxSessionFile = path.join(tmpDir, '.solony', 'sessions', 'conv-ctx-1.json');
    const ctxSession = JSON.parse(fs.readFileSync(ctxSessionFile, 'utf8'));
    fs.writeFileSync(ctxSessionFile, JSON.stringify({ ...ctxSession, isLinkedWorktree: true, worktreePath: wtDir }), 'utf8');

    const target = resolveArchiveCommitTarget(tmpDir, 'conv-ctx-1', '  feat(r29): custom  ');
    assert.equal(target.targetDir.replace(/\\/g, '/'), wtDir.replace(/\\/g, '/'));
    assert.equal(target.commitMessage, 'feat(r29): custom');

    const defaultTarget = resolveArchiveCommitTarget(tmpDir, 'conv-ctx-1');
    assert.equal(defaultTarget.commitMessage, 'feat: wrap up Commit Context');

    refreshSessionGitAfterCommit(target.sessionFile, target.targetDir);
    const persisted = JSON.parse(fs.readFileSync(target.sessionFile, 'utf8'));
    assert.equal(persisted.conversationId, 'conv-ctx-1');

    // Failure paths
    assert.throws(() => resolveArchiveCommitTarget('', 'conv-ctx-1'), {
      name: 'TypeError',
      message: /CRITICAL: root must be a non-empty string\./
    });
    assert.throws(() => resolveArchiveCommitTarget(tmpDir, ''), {
      name: 'TypeError',
      message: /CRITICAL: convId must be a non-empty string\./
    });
    elevateSession(tmpDir, 'conv-ctx-missing', { title: 'Missing WT' });
    const missingSessionFile = path.join(tmpDir, '.solony', 'sessions', 'conv-ctx-missing.json');
    const missingSession = JSON.parse(fs.readFileSync(missingSessionFile, 'utf8'));
    fs.writeFileSync(
      missingSessionFile,
      JSON.stringify({ ...missingSession, isLinkedWorktree: true, worktreePath: path.join(tmpDir, 'missing-wt') }),
      'utf8'
    );
    assert.throws(() => resolveArchiveCommitTarget(tmpDir, 'conv-ctx-missing'), {
      name: 'Error',
      message: /CRITICAL: Cannot commit changes because target directory does not exist/
    });
    assert.throws(() => refreshSessionGitAfterCommit('', tmpDir), {
      name: 'TypeError',
      message: /CRITICAL: sessionFile must be a non-empty string\./
    });
    assert.throws(() => refreshSessionGitAfterCommit(target.sessionFile, ''), {
      name: 'TypeError',
      message: /CRITICAL: targetDir must be a non-empty string\./
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('execArchiveCommandAsync & subprocess timeouts across sync/async pipelines (R29 / #58) - Happy Path & Failure Paths', async () => {
  const out = await execArchiveCommandAsync(process.execPath, ['-e', 'process.stdout.write("ok")']);
  assert.equal(out, 'ok');

  // Real subprocess timeout kills hung child quickly and surfaces SUBPROCESS_TIMEOUT
  const startedAtMs = Date.now();
  await assert.rejects(
    () => execArchiveCommandAsync(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { timeout: 80 }),
    (err) => {
      assert.equal(err.code, 'SUBPROCESS_TIMEOUT');
      assert.match(err.message, /timed out after 80ms/i);
      return true;
    }
  );
  assert.ok(Date.now() - startedAtMs < 3500, 'Timed-out subprocess should terminate well before 5s sleep');

  // Input validation failure paths on execArchiveCommandAsync
  await assert.rejects(() => execArchiveCommandAsync('', ['-v']), {
    name: 'TypeError',
    message: /CRITICAL: cmd must be a non-empty string\./
  });
  await assert.rejects(() => execArchiveCommandAsync(process.execPath, 'bad'), {
    name: 'TypeError',
    message: /CRITICAL: args must be an Array of strings\./
  });
  await assert.rejects(() => execArchiveCommandAsync(process.execPath, ['-v'], null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  await assert.rejects(() => execArchiveCommandAsync(process.execPath, ['-v'], { timeout: 0 }), {
    name: 'TypeError',
    message: /CRITICAL: subprocessTimeoutMs must be a positive finite number when provided\./
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-subproc-timeout-'));
  clearArchiveWrapUpJobs();
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-to', name: 'Timeout WS', description: '' });
    fs.mkdirSync(path.join(tmpDir, '.git'), { recursive: true });

    // 1. closeGitHubIssue & closeGitHubIssueAsync surface SUBPROCESS_TIMEOUT instead of swallowing it
    await assert.rejects(
      () => closeGitHubIssueAsync(tmpDir, {
        issueNumber: 58,
        timeoutMs: 120,
        execAsyncFn: async () => {
          const e = new Error('etimedout');
          e.code = 'ETIMEDOUT';
          throw e;
        }
      }),
      (err) => err.code === 'SUBPROCESS_TIMEOUT' && /Timed out after 120ms while closing GitHub issue #58/.test(err.message)
    );
    assert.throws(
      () => closeGitHubIssue(tmpDir, {
        issueNumber: 58,
        timeoutMs: 150,
        execFn: () => {
          const e = new Error('killed');
          e.killed = true;
          e.signal = 'SIGTERM';
          throw e;
        }
      }),
      (err) => err.code === 'SUBPROCESS_TIMEOUT' && /Timed out after 150ms while closing GitHub issue #58/.test(err.message)
    );
    await assert.rejects(() => closeGitHubIssueAsync(tmpDir, { issueNumber: 58, timeoutMs: -1 }), {
      name: 'TypeError',
      message: /CRITICAL: params\.timeoutMs must be a positive finite number when provided\./
    });

    // 2. Sync pipeline: stalled push aborts with SUBPROCESS_TIMEOUT without archiving
    elevateSession(tmpDir, 'conv-sync-to', { title: '[#58] Sync Timeout', issue: '#58' });
    let syncArchiveCalled = false;
    assert.throws(
      () => executeArchiveWrapUpPipeline(
        tmpDir,
        { conversationId: 'conv-sync-to', pushRemote: true },
        {
          subprocessTimeoutMs: 250,
          execFn: (_cmd, _args, opts) => {
            assert.equal(opts.timeout, 250);
            assert.equal(opts.env.GIT_TERMINAL_PROMPT, '0');
            const err = new Error('timed out');
            err.code = 'ETIMEDOUT';
            throw err;
          },
          archiveFn: () => {
            syncArchiveCalled = true;
            return {};
          }
        }
      ),
      (err) => err.code === 'SUBPROCESS_TIMEOUT' && err.failedStepId === 'push'
    );
    assert.equal(syncArchiveCalled, false);

    assert.throws(
      () => executeArchiveWrapUpPipeline(tmpDir, { conversationId: 'conv-sync-to' }, { subprocessTimeoutMs: 0 }),
      { name: 'TypeError', message: /CRITICAL: subprocessTimeoutMs must be a positive finite number when provided\./ }
    );

    // 3. Async background job: real subprocess kill via execArchiveCommandAsync transitions job to FAILED cleanly
    elevateSession(tmpDir, 'conv-async-to', { title: '[#58] Async Timeout', issue: '#58' });
    let asyncArchiveCalled = false;
    const { completionPromise } = startArchiveWrapUpJob(
      tmpDir,
      { conversationId: 'conv-async-to', pushRemote: true },
      {
        subprocessTimeoutMs: 80,
        yieldFn: async () => {},
        execAsyncFn: (_cmd, _args, opts) => execArchiveCommandAsync(
          process.execPath,
          ['-e', 'setTimeout(() => {}, 5000)'],
          { timeout: opts.timeout, signal: opts.signal }
        ),
        archiveFn: async () => {
          asyncArchiveCalled = true;
          return {};
        }
      }
    );
    const outcome = await completionPromise;
    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, 'FAILED');
    assert.equal(asyncArchiveCalled, false);
    assert.equal(outcome.archiveWrapUp.errorCode, 'SUBPROCESS_TIMEOUT');
    assert.match(outcome.archiveWrapUp.message, /Timed out after 80ms while pushing 'main' to 'origin'/);

    const boardAfterTimeout = getWorkspaceBoardState(tmpDir);
    assert.equal(boardAfterTimeout.atomicProjects.length, 2);
    const timedOutCard = boardAfterTimeout.atomicProjects.find((p) => p.conversationId === 'conv-async-to');
    assert.ok(timedOutCard);
    assert.equal(timedOutCard.archiveWrapUp.status, 'FAILED');
    assert.equal(timedOutCard.archiveWrapUp.errorCode, 'SUBPROCESS_TIMEOUT');
    assert.equal(boardAfterTimeout.archiveJobs['conv-async-to'].status, 'FAILED');
    assert.equal(boardAfterTimeout.archiveJobs['conv-async-to'].errorCode, 'SUBPROCESS_TIMEOUT');
  } finally {
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('recoverOrphanedArchiveWrapUpJobs (R29 / #58) - Happy Path: recovers orphaned RUNNING jobs after restart, respects live foreign PIDs, aborts stale in-memory jobs, and unblocks Retry/Dismiss', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-orphan-rec-'));
  const annotDir = path.join(tmpDir, 'mock-annotations');
  clearArchiveWrapUpJobs();
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-orphan', name: 'Orphan Recovery', description: '' });

    // 1. Orphaned RUNNING job on disk (pre-R29 without ownerPid & dead PID) recovers automatically on /api/state read
    elevateSession(tmpDir, 'conv-orphan-legacy', { title: '[#58] Pre-R29 Orphan', issue: '#58' });
    writeSessionArchiveProgress(tmpDir, 'conv-orphan-legacy', {
      jobId: 'wrapup-legacy-1',
      active: true,
      status: 'RUNNING',
      currentStepId: 'push',
      failedStepId: null,
      currentStepIndex: 1,
      totalSteps: 4,
      completedSteps: [],
      currentLabel: 'Pushing main to origin…',
      message: '⏳ Wrap-up (1/4): Pushing main to origin…',
      requestOptions: { pushRemote: true, closeIssue: true, issueNumbers: [58] },
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    elevateSession(tmpDir, 'conv-orphan-deadpid', { title: '[#58] Dead PID Orphan', issue: '#58' });
    writeSessionArchiveProgress(tmpDir, 'conv-orphan-deadpid', {
      jobId: 'wrapup-deadpid-1',
      ownerPid: 99999999,
      active: true,
      status: 'RUNNING',
      currentStepId: 'commit',
      failedStepId: null,
      currentStepIndex: 1,
      totalSteps: 5,
      completedSteps: [],
      currentLabel: 'Committing uncommitted changes…',
      message: '⏳ Wrap-up (1/5): Committing uncommitted changes…',
      requestOptions: { commitChanges: true, issueNumbers: [58] },
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    // Live foreign PID with fresh timestamp is preserved until stale or startupRecovery: true
    elevateSession(tmpDir, 'conv-foreign-live', { title: '[#58] Live Foreign PID', issue: '#58' });
    writeSessionArchiveProgress(tmpDir, 'conv-foreign-live', {
      jobId: 'wrapup-foreign-1',
      ownerPid: process.pid + 4321,
      active: true,
      status: 'RUNNING',
      currentStepId: 'push',
      failedStepId: null,
      currentStepIndex: 1,
      totalSteps: 2,
      completedSteps: [],
      currentLabel: 'Pushing main to origin…',
      message: '⏳ Wrap-up (1/2): Pushing main to origin…',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    const foreignChecked = recoverOrphanedArchiveWrapUpJobs(tmpDir, {
      isPidAliveFn: (pid) => pid === process.pid + 4321
    });
    assert.equal(foreignChecked.recoveredCount, 2);
    assert.deepEqual(
      foreignChecked.recovered.map((r) => r.conversationId).sort(),
      ['conv-orphan-deadpid', 'conv-orphan-legacy']
    );

    // Startup recovery flag recovers even foreign-PID RUNNING jobs (new sidecar boot)
    const startupRec = recoverOrphanedArchiveWrapUpJobs(tmpDir, {
      startupRecovery: true,
      isPidAliveFn: () => true
    });
    assert.equal(startupRec.recoveredCount, 1);
    assert.equal(startupRec.recovered[0].conversationId, 'conv-foreign-live');
    assert.equal(startupRec.recovered[0].archiveWrapUp.errorCode, 'ARCHIVE_WRAP_UP_ORPHANED');

    const board = getWorkspaceBoardState(tmpDir);
    const legacyCard = board.atomicProjects.find((p) => p.conversationId === 'conv-orphan-legacy');
    assert.equal(legacyCard.archiveWrapUp.active, false);
    assert.equal(legacyCard.archiveWrapUp.status, 'FAILED');
    assert.equal(legacyCard.archiveWrapUp.failedStepId, 'push');
    assert.equal(legacyCard.archiveWrapUp.errorCode, 'ARCHIVE_WRAP_UP_ORPHANED');
    assert.equal(legacyCard.archiveWrapUp.error, ORPHANED_ARCHIVE_JOB_ERROR_MESSAGE);
    assert.equal(legacyCard.archiveWrapUp.requestOptions.pushRemote, true);
    assert.match(legacyCard.archiveWrapUp.message, /Wrap-up interrupted \(sidecar restarted or timed out\) — click Retry or Archive/);
    assert.equal(board.archiveJobs['conv-orphan-legacy'].status, 'FAILED');

    // Dismiss & Retry both succeed after recovery
    const dismissed = dismissArchiveWrapUpJob(tmpDir, 'conv-orphan-deadpid');
    assert.deepEqual(dismissed, { dismissed: true, conversationId: 'conv-orphan-deadpid' });

    const retryJob = startArchiveWrapUpJob(
      tmpDir,
      { conversationId: 'conv-orphan-legacy' },
      {
        yieldFn: async () => {},
        archiveFn: async (root, convId) => archiveSession(root, convId, { annotationsDir: annotDir })
      }
    );
    assert.equal(retryJob.alreadyRunning, false);
    const retryRes = await retryJob.completionPromise;
    assert.equal(retryRes.ok, true);
    assert.equal(retryRes.status, 'COMPLETED');

    // 2. Stale in-memory hung job exceeding staleThresholdMs is aborted, marked FAILED, and does not clobber Retry/Dismiss when it later wakes up
    elevateSession(tmpDir, 'conv-stale-mem', { title: '[#58] Stale In-Memory', issue: '#58' });
    let releaseHungGate = null;
    let hungArchiveCalled = false;
    const staleStartMs = Date.now() - DEFAULT_ARCHIVE_JOB_STALE_MS - 5000;
    const { completionPromise: hungPromise } = startArchiveWrapUpJob(
      tmpDir,
      { conversationId: 'conv-stale-mem' },
      {
        startedAt: new Date(staleStartMs).toISOString(),
        yieldFn: () => new Promise((resolve) => { releaseHungGate = resolve; }),
        archiveFn: async (root, convId) => {
          hungArchiveCalled = true;
          return archiveSession(root, convId, { annotationsDir: annotDir });
        }
      }
    );

    await new Promise((r) => setTimeout(r, 15));
    const staleRec = recoverOrphanedArchiveWrapUpJobs(tmpDir, {
      nowMs: Date.now() + DEFAULT_ARCHIVE_JOB_STALE_MS + 5000
    });
    assert.equal(staleRec.recoveredCount, 1);
    assert.equal(staleRec.recovered[0].reason, 'STALE_TIMEOUT');
    assert.equal(staleRec.recovered[0].archiveWrapUp.errorCode, 'ARCHIVE_WRAP_UP_TIMEOUT');

    // User dismisses while old hung job is still parked on gate
    dismissArchiveWrapUpJob(tmpDir, 'conv-stale-mem');
    if (releaseHungGate) releaseHungGate();
    const hungOutcome = await hungPromise;
    assert.equal(hungOutcome.ok, false);
    assert.equal(hungArchiveCalled, false);
    const boardAfterWake = getWorkspaceBoardState(tmpDir);
    const wokeCard = boardAfterWake.atomicProjects.find((p) => p.conversationId === 'conv-stale-mem');
    assert.equal(wokeCard.archiveWrapUp, null, 'Aborted stale job must not clobber dismissed state after waking up');
  } finally {
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('recoverOrphanedArchiveWrapUpJobs & server.mjs startup wiring (R29 / #58) - Failure Paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-orphan-fail-'));
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-orphan-fail', name: 'Orphan Fail', description: '' });

    assert.throws(() => recoverOrphanedArchiveWrapUpJobs(''), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => recoverOrphanedArchiveWrapUpJobs(path.join(tmpDir, 'missing-dir')), {
      name: 'Error',
      message: /CRITICAL: canonicalRoot does not exist/
    });
    assert.throws(() => recoverOrphanedArchiveWrapUpJobs(tmpDir, null), {
      name: 'TypeError',
      message: /CRITICAL: options must be a non-null plain object\./
    });
    assert.throws(() => recoverOrphanedArchiveWrapUpJobs(tmpDir, { nowMs: -5 }), {
      name: 'TypeError',
      message: /CRITICAL: options\.nowMs must be a positive finite number when provided\./
    });
    assert.throws(() => recoverOrphanedArchiveWrapUpJobs(tmpDir, { staleThresholdMs: 0 }), {
      name: 'TypeError',
      message: /CRITICAL: options\.staleThresholdMs must be a positive finite number when provided\./
    });
    assert.throws(() => recoverOrphanedArchiveWrapUpJobs(tmpDir, { startupRecovery: 'yes' }), {
      name: 'TypeError',
      message: /CRITICAL: options\.startupRecovery must be a boolean when provided\./
    });
    assert.throws(() => recoverOrphanedArchiveWrapUpJobs(tmpDir, { isPidAliveFn: 123 }), {
      name: 'TypeError',
      message: /CRITICAL: options\.isPidAliveFn must be a function when provided\./
    });

    const serverSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8');
    assert.match(serverSrc, /recoverOrphanedArchiveWrapUpJobs/);
    assert.match(serverSrc, /startupRecovery:\s*true/);
    assert.match(serverSrc, /runStartupArchiveRecovery\(DEFAULT_WORKSPACE\)/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function createGitRepoWithBareOrigin(baseDir, workspaceKey) {
  const originDir = path.join(baseDir, 'origin.git');
  const repoDir = path.join(baseDir, 'repo');
  fs.mkdirSync(originDir, { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });

  const gitOpts = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  execFileSync('git', ['init', '--bare', originDir], gitOpts);
  execFileSync('git', ['-C', repoDir, 'init', '-b', 'main'], gitOpts);
  execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'test@solony.local'], gitOpts);
  execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Solony Test'], gitOpts);
  execFileSync('git', ['-C', repoDir, 'remote', 'add', 'origin', originDir], gitOpts);

  initWorkspace(repoDir, { workspaceId: `ws-${workspaceKey.toLowerCase()}`, name: 'Test Repo', description: '' });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Initial\n', 'utf8');
  execFileSync('git', ['-C', repoDir, 'add', '-A'], gitOpts);
  execFileSync('git', ['-C', repoDir, 'commit', '-m', 'chore: initial workspace'], gitOpts);
  execFileSync('git', ['-C', repoDir, 'push', '-u', 'origin', 'main'], gitOpts);

  return { originDir, repoDir, gitOpts };
}

test('End-to-end Git wrap-up pipeline (#80): commits, merges, prunes, pushes, closes issue, and archives in dirty and clean worktrees', async () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r41-e2e-'));
  const annotDir = path.join(tmpBase, 'annotations');
  clearArchiveWrapUpJobs();
  try {
    // Case A: Dirty linked worktree (commitChanges: true)
    const dirA = path.join(tmpBase, 'case-a');
    const { originDir: originA, repoDir: repoA, gitOpts } = createGitRepoWithBareOrigin(dirA, 'issue80a');
    const wtInfoA = ensureWorktree(repoA, 'issue-80', 'Dirty Worktree Wrap-Up');
    assert.equal(wtInfoA.isLinkedWorktree, true);
    execFileSync('git', ['-C', wtInfoA.worktreePath, 'config', 'user.email', 'test@solony.local'], gitOpts);
    execFileSync('git', ['-C', wtInfoA.worktreePath, 'config', 'user.name', 'Solony Test'], gitOpts);

    elevateSession(repoA, 'conv-r41-dirty', {
      title: '[#80] Dirty Worktree Wrap-Up',
      issue: '#80'
    });
    const sessFileA = path.join(repoA, '.solony', 'sessions', 'conv-r41-dirty.json');
    const sessA = JSON.parse(fs.readFileSync(sessFileA, 'utf8'));
    fs.writeFileSync(
      sessFileA,
      JSON.stringify({
        ...sessA,
        isLinkedWorktree: true,
        worktreePath: wtInfoA.worktreePath,
        git: { ...wtInfoA.git, uncommittedFiles: 1, isMerged: false }
      }),
      'utf8'
    );
    fs.writeFileSync(path.join(wtInfoA.worktreePath, 'feature.txt'), 'implemented #80\n', 'utf8');

    const closedA = [];
    executeArchiveWrapUpPipeline(
      repoA,
      {
        conversationId: 'conv-r41-dirty',
        commitChanges: true,
        commitMessage: 'feat: implement wrap-up order',
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: true,
        closeIssue: true,
        issueNumbers: [80]
      },
      {
        closeIssueFn: (_root, { issueNumber }) => {
          const remoteFeature = execFileSync('git', ['-C', originA, 'show', 'main:feature.txt'], gitOpts);
          assert.match(remoteFeature, /implemented #80/);
          closedA.push(issueNumber);
        },
        archiveFn: (root, convId) => archiveSession(root, convId, { annotationsDir: annotDir })
      }
    );

    assert.deepEqual(closedA, [80]);
    assert.equal(fs.existsSync(wtInfoA.worktreePath), false, 'Worktree should be pruned');
    const mainStatusA = execFileSync('git', ['-C', repoA, 'status', '--porcelain'], gitOpts).trim();
    assert.equal(mainStatusA, '', 'Canonical main checkout must remain completely clean after wrap-up');
    const unpushedA = execFileSync('git', ['-C', repoA, 'rev-list', '--count', 'origin/main..main'], gitOpts).trim();
    assert.equal(unpushedA, '0', 'Zero unpushed commits must remain on main after push');

    // Case B: Clean linked worktree (commitChanges: false, worker already committed code) via async pipeline
    const dirB = path.join(tmpBase, 'case-b');
    const { originDir: originB, repoDir: repoB } = createGitRepoWithBareOrigin(dirB, 'issue80b');
    const wtInfoB = ensureWorktree(repoB, 'issue-80', 'Clean Worktree Async Wrap-Up');
    execFileSync('git', ['-C', wtInfoB.worktreePath, 'config', 'user.email', 'test@solony.local'], gitOpts);
    execFileSync('git', ['-C', wtInfoB.worktreePath, 'config', 'user.name', 'Solony Test'], gitOpts);
    fs.writeFileSync(path.join(wtInfoB.worktreePath, 'clean-feature.txt'), 'already committed\n', 'utf8');
    execFileSync('git', ['-C', wtInfoB.worktreePath, 'add', '-A'], gitOpts);
    execFileSync('git', ['-C', wtInfoB.worktreePath, 'commit', '-m', 'feat: worker pre-committed changes'], gitOpts);

    elevateSession(repoB, 'conv-r41-clean', {
      title: '[#80] Clean Worktree Wrap-Up',
      issue: '#80'
    });
    const sessFileB = path.join(repoB, '.solony', 'sessions', 'conv-r41-clean.json');
    const sessB = JSON.parse(fs.readFileSync(sessFileB, 'utf8'));
    fs.writeFileSync(
      sessFileB,
      JSON.stringify({
        ...sessB,
        isLinkedWorktree: true,
        worktreePath: wtInfoB.worktreePath,
        git: { branch: wtInfoB.branchName, uncommittedFiles: 0, aheadCount: 1, isMerged: false }
      }),
      'utf8'
    );

    const closedB = [];
    await executeArchiveWrapUpPipelineAsync(
      repoB,
      {
        conversationId: 'conv-r41-clean',
        commitChanges: false,
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: true,
        closeIssue: true,
        issueNumbers: [80]
      },
      {
        yieldFn: async () => {},
        closeIssueFn: async (_root, { issueNumber }) => {
          const remoteFeature = execFileSync('git', ['-C', originB, 'show', 'main:clean-feature.txt'], gitOpts);
          assert.match(remoteFeature, /already committed/);
          closedB.push(issueNumber);
        },
        archiveFn: async (root, convId) => archiveSession(root, convId, { annotationsDir: annotDir })
      }
    );

    assert.deepEqual(closedB, [80]);
    assert.equal(fs.existsSync(wtInfoB.worktreePath), false);
    const unpushedB = execFileSync('git', ['-C', repoB, 'rev-list', '--count', 'origin/main..main'], gitOpts).trim();
    assert.equal(unpushedB, '0');
  } finally {
    for (const id of ['conv-r41-dirty', 'conv-r41-clean']) {
      const p = path.join(os.homedir(), '.gemini', 'antigravity', 'annotations', `${id}.pbtxt`);
      if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    }
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('R53.2 (#94) startArchiveWrapUpJob & executeArchiveWrapUpPipelineAsync - Happy Path & Loop/Non-Conflict Guards: auto-dispatches worker once on MERGE_CONFLICT, sets RESOLVING_CONFLICT status without archiving, skips non-conflict errors, and unlocks on completion', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r53-auto-wrapup-'));
  clearArchiveWrapUpJobs();
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-r53-wrap', name: 'R53 Wrap', description: '' });
    const convId = 'conv-r53-wrap-conflict';
    elevateSession(tmpDir, convId, {
      title: '[#94] Auto Resolve Conflict',
      issue: '#94'
    });
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', `${convId}.json`);
    const seeded = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        ...seeded,
        isLinkedWorktree: true,
        worktreePath: `${tmpDir}/.solony/worktrees/r53`,
        git: { branch: 'feat/r53', uncommittedFiles: 0, aheadCount: 1, lastCommit: 'sha1111 feat: initial' }
      }, null, 2),
      'utf8'
    );

    const dispatchedMessages = [];
    let pruneCalled = false;
    let archiveCalled = false;

    // 1. First MERGE_CONFLICT during archive wrap-up automatically dispatches worker and records RESOLVING_CONFLICT
    const run1 = startArchiveWrapUpJob(
      tmpDir,
      {
        conversationId: convId,
        commitChanges: false,
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: false,
        closeIssue: true,
        issueNumbers: [94],
        issueComment: 'Shipped R53'
      },
      {
        yieldFn: async () => {},
        mergeFn: async () => {
          const err = new Error('CRITICAL: Merge conflict in sidecars/solony-panel/ui/cards.js');
          err.code = 'MERGE_CONFLICT';
          throw err;
        },
        cleanupFn: async () => { pruneCalled = true; },
        archiveFn: async () => { archiveCalled = true; return {}; },
        sendMessageAsyncFn: async (opts) => {
          dispatchedMessages.push(opts);
          return { response: { delivered: true } };
        }
      }
    );
    const outcome1 = await run1.completionPromise;
    assert.equal(outcome1.ok, false);
    assert.equal(outcome1.status, 'RESOLVING_CONFLICT');
    assert.equal(outcome1.autoTriggeredConflictResolution, true);
    assert.equal(outcome1.error, null);
    assert.equal(pruneCalled, false);
    assert.equal(archiveCalled, false);
    assert.equal(dispatchedMessages.length, 1);
    assert.match(dispatchedMessages[0].message, /git merge main/);
    assert.match(dispatchedMessages[0].message, /solony_set_progress/);

    const boardResolving = getWorkspaceBoardState(tmpDir);
    const cardResolving = boardResolving.atomicProjects.find((p) => p.conversationId === convId);
    assert.ok(cardResolving);
    assert.equal(cardResolving.resolvingMergeConflict, true);
    assert.equal(cardResolving.isWorking, true);
    assert.equal(cardResolving.archiveWrapUp.status, 'RESOLVING_CONFLICT');
    assert.equal(cardResolving.archiveWrapUp.error, null);
    assert.equal(cardResolving.archiveWrapUp.message, MERGE_CONFLICT_RESOLVING_MESSAGE);
    assert.equal(cardResolving.archiveWrapUp.requestOptions.issueComment, 'Shipped R53');

    // 2. Worker signals completion via solony_set_progress -> unlocks Git actions and transitions wrap-up to CONFLICT_RESOLVED
    setSessionProgress(tmpDir, convId, {
      percent: 100,
      status: 'COMPLETED',
      reason: 'Merge conflict resolved with main, tests passing, and branch committed.'
    });
    const afterResolve = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({ ...afterResolve, isWorking: false }, null, 2),
      'utf8'
    );
    const boardUnlocked = getWorkspaceBoardState(tmpDir);
    const cardUnlocked = boardUnlocked.atomicProjects.find((p) => p.conversationId === convId);
    assert.equal(cardUnlocked.resolvingMergeConflict, false);
    assert.equal(cardUnlocked.archiveWrapUp.status, 'CONFLICT_RESOLVED');
    assert.equal(cardUnlocked.archiveWrapUp.message, MERGE_CONFLICT_RESOLVED_WRAPUP_MESSAGE);

    // 3. Loop Guard: retrying merge with the SAME commit signature does NOT auto-dispatch a second time
    const run2 = startArchiveWrapUpJob(
      tmpDir,
      {
        conversationId: convId,
        mergeWorktree: true,
        pruneWorktree: false
      },
      {
        yieldFn: async () => {},
        mergeFn: async () => {
          const err = new Error('CRITICAL: Merge conflict in sidecars/solony-panel/ui/cards.js');
          err.code = 'MERGE_CONFLICT';
          throw err;
        },
        sendMessageAsyncFn: async () => {
          dispatchedMessages.push({ unexpected: true });
          return {};
        }
      }
    );
    const outcome2 = await run2.completionPromise;
    assert.equal(dispatchedMessages.length, 1, 'must not loop auto-dispatch on identical commit signature');
    assert.equal(outcome2.status, 'FAILED');
    assert.match(outcome2.error, /Merge conflict in sidecars\/solony-panel\/ui\/cards\.js/);

    // 4. Non-conflict errors (e.g. DIRTY_CANONICAL_ROOT, WRONG_BASE_BRANCH) NEVER auto-trigger worker
    const nonConflictConvId = 'conv-r53-dirty-root';
    elevateSession(tmpDir, nonConflictConvId, { title: '[#94] Non-conflict test', issue: '#94' });
    let nonConflictDispatched = false;
    const runNonConflict = startArchiveWrapUpJob(
      tmpDir,
      { conversationId: nonConflictConvId, mergeWorktree: true },
      {
        yieldFn: async () => {},
        mergeFn: async () => {
          const err = new Error('CRITICAL: Canonical root has uncommitted overlapping files');
          err.code = 'DIRTY_CANONICAL_ROOT';
          throw err;
        },
        sendMessageAsyncFn: async () => {
          nonConflictDispatched = true;
          return {};
        }
      }
    );
    const outcomeNonConflict = await runNonConflict.completionPromise;
    assert.equal(nonConflictDispatched, false);
    assert.equal(outcomeNonConflict.status, 'FAILED');

    // 5. Failure Paths: invalid deps validation on executeArchiveWrapUpPipelineAsync
    await assert.rejects(
      () => executeArchiveWrapUpPipelineAsync(tmpDir, { conversationId: convId }, { autoResolveConflict: 'yes' }),
      { name: 'TypeError', message: /CRITICAL: deps\.autoResolveConflict must be a boolean when provided\./ }
    );
    await assert.rejects(
      () => executeArchiveWrapUpPipelineAsync(tmpDir, { conversationId: convId }, { sendMessageAsyncFn: 123 }),
      { name: 'TypeError', message: /CRITICAL: deps\.sendMessageAsyncFn must be a function when provided\./ }
    );
  } finally {
    for (const cid of ['conv-r53-wrap-conflict', 'conv-r53-dirty-root']) {
      const p = path.join(os.homedir(), '.gemini', 'antigravity', 'annotations', `${cid}.pbtxt`);
      if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    }
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('R63 (#106) isMergeConflictResolutionCompleted, buildPostConflictWrapUpState & isArchiveOwnerProcessRunning - Happy Path & Failure Paths', () => {
  // 1. isMergeConflictResolutionCompleted requires 100% + COMPLETED + explicit Merge conflict resolved marker + non-stale timestamp
  assert.equal(isMergeConflictResolutionCompleted(null), false);
  assert.equal(isMergeConflictResolutionCompleted(undefined), false);
  assert.equal(
    isMergeConflictResolutionCompleted(
      {
        percent: 100,
        status: 'COMPLETED',
        reason: 'Merge conflict resolved with main, tests passing, and branch committed.',
        updatedAtMs: 5_000
      },
      { startedAtMs: 2_000 }
    ),
    true
  );
  assert.equal(
    isMergeConflictResolutionCompleted({
      percent: 50,
      status: 'IN_PROGRESS',
      reason: 'Merge conflict resolved in README.md, running test suite now.'
    }),
    false,
    'intermediate IN_PROGRESS update mentioning merge conflict resolved must not trigger resume'
  );
  assert.equal(
    isMergeConflictResolutionCompleted({
      percent: 100,
      status: 'COMPLETED',
      reason: 'Finished initial feature implementation.'
    }),
    false,
    'generic COMPLETED reason without merge conflict resolved marker must return false'
  );
  assert.equal(
    isMergeConflictResolutionCompleted(
      {
        percent: 100,
        status: 'COMPLETED',
        reason: 'Merge conflicts resolved cleanly.',
        updatedAtMs: 1_000
      },
      { startedAtMs: 2_000 }
    ),
    false,
    'pre-conflict timestamp earlier than startedAtMs must return false'
  );

  // Failure paths on isMergeConflictResolutionCompleted
  for (const badProgress of ['done', 100, ['bad']]) {
    assert.throws(() => isMergeConflictResolutionCompleted(badProgress), {
      name: 'TypeError',
      message: /CRITICAL: progress must be a plain object, null, or undefined\./
    });
  }
  assert.throws(() => isMergeConflictResolutionCompleted({}, null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => isMergeConflictResolutionCompleted({}, { startedAtMs: -5 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.startedAtMs must be a non-negative finite number when provided\./
  });

  // 2. buildPostConflictWrapUpState: completed -> CONFLICT_RESOLVED + autoResumePending, incomplete -> FAILED
  const baseWrap = {
    jobId: 'wrap-r63-1',
    currentStepIndex: 3,
    totalSteps: 7,
    completedSteps: ['Shipped R63', 'Committed changes'],
    currentLabel: 'Merging branch into main…',
    conflictError: 'Merge conflict in README.md',
    errorCode: 'MERGE_CONFLICT',
    requestOptions: { mergeWorktree: true, pruneWorktree: true }
  };
  const readyWrap = buildPostConflictWrapUpState(baseWrap, true, '2026-11-21T22:00:00.000Z');
  assert.equal(readyWrap.status, 'CONFLICT_RESOLVED');
  assert.equal(readyWrap.autoResumePending, true);
  assert.equal(readyWrap.error, null);
  assert.equal(readyWrap.message, MERGE_CONFLICT_RESOLVED_WRAPUP_MESSAGE);

  const failedWrap = buildPostConflictWrapUpState(baseWrap, false, '2026-11-21T22:00:00.000Z');
  assert.equal(failedWrap.status, 'FAILED');
  assert.equal(failedWrap.autoResumePending, false);
  assert.equal(failedWrap.error, 'Merge conflict in README.md');
  assert.match(failedWrap.message, /⚠️ Wrap-up failed \(3\/7 — Merging branch into main\): Merge conflict in README\.md/);

  const fallbackFailedWrap = buildPostConflictWrapUpState(
    { currentStepIndex: 1, totalSteps: 2, currentLabel: 'Merging branch into main…' },
    false,
    '2026-11-21T22:00:00.000Z'
  );
  assert.equal(fallbackFailedWrap.error, MERGE_CONFLICT_RESOLUTION_INCOMPLETE_ERROR);

  // Failure paths on buildPostConflictWrapUpState
  assert.throws(() => buildPostConflictWrapUpState(null, true, '2026-11-21T22:00:00.000Z'), {
    name: 'TypeError',
    message: /CRITICAL: existingWrapUp must be a non-null plain object\./
  });
  assert.throws(() => buildPostConflictWrapUpState(baseWrap, 'yes', '2026-11-21T22:00:00.000Z'), {
    name: 'TypeError',
    message: /CRITICAL: completed must be a boolean\./
  });
  assert.throws(() => buildPostConflictWrapUpState(baseWrap, true, ''), {
    name: 'TypeError',
    message: /CRITICAL: nowIso must be a non-empty string\./
  });

  // 3. isArchiveOwnerProcessRunning
  assert.equal(isArchiveOwnerProcessRunning(process.pid), true);
  assert.equal(isArchiveOwnerProcessRunning(null), false);
  assert.equal(isArchiveOwnerProcessRunning(undefined), false);
  assert.equal(isArchiveOwnerProcessRunning(99999999), false);
  assert.throws(() => isArchiveOwnerProcessRunning('1234'), {
    name: 'TypeError',
    message: /CRITICAL: pid must be a finite number, null, or undefined\./
  });
  assert.throws(() => isArchiveOwnerProcessRunning(Number.NaN), {
    name: 'TypeError',
    message: /CRITICAL: pid must be a finite number, null, or undefined\./
  });
});

test('R63 (#106) End-to-End Archive Wrap-Up Auto-Resume After MERGE_CONFLICT: resumes from merge step without re-committing clean worktree, merges, prunes, pushes to origin, closes issue, and archives worker', async () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r63-e2e-'));
  const annotDir = path.join(tmpBase, 'annotations');
  clearArchiveWrapUpJobs();
  try {
    const { originDir, repoDir, gitOpts } = createGitRepoWithBareOrigin(
      path.join(tmpBase, 'ws'),
      'issue106'
    );
    const wtInfo = ensureWorktree(repoDir, 'issue-106', 'Auto Resume Wrap-Up After Conflict');
    execFileSync('git', ['-C', wtInfo.worktreePath, 'config', 'user.email', 'test@solony.local'], gitOpts);
    execFileSync('git', ['-C', wtInfo.worktreePath, 'config', 'user.name', 'Solony Test'], gitOpts);

    // Worker modifies README.md (uncommitted initially so commitChanges: true runs on Step 1!)
    fs.writeFileSync(path.join(wtInfo.worktreePath, 'README.md'), '# Worker Feature Content\n', 'utf8');
    // Meanwhile main advances with a conflicting edit to README.md
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Upstream Main Content\n', 'utf8');
    execFileSync('git', ['-C', repoDir, 'add', 'README.md'], gitOpts);
    execFileSync('git', ['-C', repoDir, 'commit', '-m', 'feat(main): upstream conflicting edit'], gitOpts);

    const convId = 'conv-r63-e2e';
    elevateSession(repoDir, convId, {
      title: '[#106] Auto Resume Archive Wrap-Up',
      issue: '#106'
    });
    const sessionFile = path.join(repoDir, '.solony', 'sessions', `${convId}.json`);
    const seeded = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        ...seeded,
        isLinkedWorktree: true,
        worktreePath: wtInfo.worktreePath,
        git: { ...wtInfo.git, uncommittedFiles: 1, isMerged: false }
      }, null, 2),
      'utf8'
    );

    const dispatchedPrompts = [];
    const closedIssues = [];

    // 1. Start full 6-step wrap-up job with background conflict watcher enabled (25ms interval)
    const initialJob = startArchiveWrapUpJob(
      repoDir,
      {
        conversationId: convId,
        commitChanges: true,
        commitMessage: 'feat: pre-merge commit',
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: true,
        closeIssue: true,
        issueNumbers: [106],
        issueComment: 'Automatically resumed and shipped #106'
      },
      {
        watchConflictResolution: true,
        watchIntervalMs: 25,
        sendMessageAsyncFn: async (opts) => {
          dispatchedPrompts.push(opts);
          return { response: { delivered: true } };
        },
        closeIssueFn: async (_root, { issueNumber, comment }) => {
          closedIssues.push({ issueNumber, comment });
          return { number: issueNumber, state: 'CLOSED' };
        },
        archiveFn: async (root, cid) => archiveSession(root, cid, { annotationsDir: annotDir })
      }
    );

    const firstOutcome = await initialJob.completionPromise;
    assert.equal(firstOutcome.ok, false);
    assert.equal(firstOutcome.status, 'RESOLVING_CONFLICT');
    assert.equal(firstOutcome.autoTriggeredConflictResolution, true);
    assert.equal(dispatchedPrompts.length, 1);
    assert.match(dispatchedPrompts[0].message, /automatically resumes any paused Archive & Wrap-Up pipeline/);
    assert.deepEqual(firstOutcome.archiveWrapUp.completedSteps, ['Committed changes']);
    assert.equal(firstOutcome.archiveWrapUp.failedStepId, 'merge');

    // 2. Intermediate 50% IN_PROGRESS update (even mentioning "Merge conflict resolved") must NOT unlock or auto-resume
    setSessionProgress(repoDir, convId, {
      percent: 50,
      status: 'IN_PROGRESS',
      reason: 'Merge conflict resolved in README.md, running npm test now.'
    });
    const midTurnResume = resumeResolvedArchiveWrapUpJobs(repoDir);
    assert.equal(midTurnResume.resumedCount, 0);
    assert.equal(JSON.parse(fs.readFileSync(sessionFile, 'utf8')).resolvingMergeConflict, true);

    // 3. Worker resolves conflict in worktree (`git merge main`), commits cleanly, emits 100% COMPLETED signal, and Stop hook finishes turn
    let mergeThrewConflict = false;
    try {
      execFileSync('git', ['-C', wtInfo.worktreePath, 'merge', 'main'], gitOpts);
    } catch {
      mergeThrewConflict = true;
    }
    assert.equal(mergeThrewConflict, true);
    fs.writeFileSync(
      path.join(wtInfo.worktreePath, 'README.md'),
      '# Upstream Main Content\n# Worker Feature Content\n',
      'utf8'
    );
    execFileSync('git', ['-C', wtInfo.worktreePath, 'add', 'README.md'], gitOpts);
    execFileSync('git', ['-C', wtInfo.worktreePath, 'commit', '-m', 'Merge branch main into feat/issue-106'], gitOpts);

    setSessionProgress(repoDir, convId, {
      percent: 100,
      status: 'COMPLETED',
      reason: 'Merge conflict resolved with main, tests passing, and branch committed.'
    });
    // Before Stop hook runs, session is still isWorking: true -> does not race with active LLM turn
    assert.equal(resumeResolvedArchiveWrapUpJobs(repoDir).resumedCount, 0);

    // Stop hook marks turn finished (isWorking: false) while preserving autoResumePending: true
    processHookEvent('Stop', {
      conversationId: convId,
      workspacePaths: [wtInfo.worktreePath]
    });
    const afterStop = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterStop.isWorking, false);
    assert.equal(afterStop.archiveWrapUp.status, 'CONFLICT_RESOLVED');
    assert.equal(afterStop.archiveWrapUp.autoResumePending, true);

    // 4. Background watcher automatically resumes from merge step and completes prune -> push -> close_issue -> archive!
    const deadlineMs = Date.now() + 8_000;
    while (Date.now() < deadlineMs) {
      const curr = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
      if (curr.archived === true) break;
      await new Promise((r) => setTimeout(r, 40));
    }

    const finalSession = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(finalSession.archived, true);
    assert.equal(finalSession.status, 'ARCHIVED');
    assert.equal(finalSession.archiveWrapUp, null);
    assert.equal(fs.existsSync(wtInfo.worktreePath), false, 'Linked worktree should be pruned after auto-resumed merge');
    assert.deepEqual(closedIssues, [{ issueNumber: 106, comment: 'Automatically resumed and shipped #106' }]);

    const remoteReadme = execFileSync('git', ['-C', originDir, 'show', 'main:README.md'], gitOpts);
    assert.match(remoteReadme, /# Upstream Main Content/);
    assert.match(remoteReadme, /# Worker Feature Content/);
    const unpushed = execFileSync('git', ['-C', repoDir, 'rev-list', '--count', 'origin/main..main'], gitOpts).trim();
    assert.equal(unpushed, '0');

    const finalBoard = getWorkspaceBoardState(repoDir);
    assert.equal(finalBoard.atomicProjects.length, 0);
    assert.deepEqual(finalBoard.archiveJobs, {});
  } finally {
    const strayPbtxt = path.join(os.homedir(), '.gemini', 'antigravity', 'annotations', 'conv-r63-e2e.pbtxt');
    if (fs.existsSync(strayPbtxt)) fs.rmSync(strayPbtxt, { force: true });
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('R63 (#106) Non-Completion Guard, Stop-Hook Archive Race Guard & Input Validation Failure Paths', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r63-guards-'));
  clearArchiveWrapUpJobs();
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-r63-guards', name: 'R63 Guards', description: '' });
    const convId = 'conv-r63-blocked';
    elevateSession(tmpDir, convId, { title: '[#106] Blocked Worker', issue: '#106' });
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', `${convId}.json`);
    const baseSess = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        ...baseSess,
        isWorking: true,
        resolvingMergeConflict: true,
        mergeConflictResolution: { active: true, source: 'auto_wrapup', baseBranch: 'main', startedAtMs: 5_000 },
        archiveWrapUp: {
          jobId: 'wrap-blocked-1',
          active: false,
          status: 'RESOLVING_CONFLICT',
          failedStepId: 'merge',
          currentStepIndex: 1,
          totalSteps: 3,
          completedSteps: [],
          currentLabel: 'Merging branch into main…',
          conflictError: 'Merge conflict in src/core/server.mjs',
          errorCode: 'MERGE_CONFLICT',
          requestOptions: { mergeWorktree: true, pruneWorktree: true }
        }
      }, null, 2),
      'utf8'
    );

    // 1. Worker stops with BLOCKED status (without explicit completion signal) -> transitions to FAILED, NEVER auto-resumes
    setSessionProgress(
      tmpDir,
      convId,
      { percent: 80, status: 'BLOCKED', reason: 'Unit tests failed after merging main.' },
      { nowMs: 10_000 }
    );
    const afterBlockedProgress = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    fs.writeFileSync(sessionFile, JSON.stringify({ ...afterBlockedProgress, isWorking: false }, null, 2), 'utf8');

    let mergeCalled = false;
    const resumeRes = resumeResolvedArchiveWrapUpJobs(tmpDir, {
      mergeFn: async () => { mergeCalled = true; }
    });
    assert.equal(resumeRes.resumedCount, 0);
    assert.equal(mergeCalled, false);
    const healedOnDisk = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(healedOnDisk.resolvingMergeConflict, false);
    assert.equal(healedOnDisk.archiveWrapUp.status, 'FAILED');
    assert.equal(healedOnDisk.archiveWrapUp.autoResumePending, false);
    assert.match(healedOnDisk.archiveWrapUp.message, /⚠️ Wrap-up failed.*Merge conflict in src\/core\/server\.mjs/);

    // 2. Stop hook never clobbers an already-archived session on disk
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@solony.local'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Solony Test'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Guard\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpDir, stdio: 'ignore' });

    const archivedConv = 'conv-r63-already-archived';
    const annotDir = path.join(tmpDir, 'annotations');
    elevateSession(tmpDir, archivedConv, { title: '[#106] Archived Guard', issue: '#106' });
    archiveSession(tmpDir, archivedConv, { annotationsDir: annotDir });
    processHookEvent('Stop', { conversationId: archivedConv, workspacePaths: [tmpDir] });
    const postHookArchived = JSON.parse(
      fs.readFileSync(path.join(tmpDir, '.solony', 'sessions', `${archivedConv}.json`), 'utf8')
    );
    assert.equal(postHookArchived.archived, true);
    assert.equal(postHookArchived.status, 'ARCHIVED');

    // 3. Strict input validation failure paths (2+ per exported unit)
    assert.throws(() => resumeResolvedArchiveWrapUpJobs(''), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => resumeResolvedArchiveWrapUpJobs(path.join(tmpDir, 'missing-root')), {
      name: 'Error',
      message: /CRITICAL: canonicalRoot does not exist/
    });
    assert.throws(() => resumeResolvedArchiveWrapUpJobs(tmpDir, null), {
      name: 'TypeError',
      message: /CRITICAL: deps must be a non-null plain object\./
    });
    assert.throws(() => resumeResolvedArchiveWrapUpJobs(tmpDir, { conversationId: '   ' }), {
      name: 'TypeError',
      message: /CRITICAL: deps\.conversationId must be a non-empty string when provided\./
    });
    assert.throws(() => resumeResolvedArchiveWrapUpJobs(tmpDir, { nowMs: 0 }), {
      name: 'TypeError',
      message: /CRITICAL: deps\.nowMs must be a positive finite number when provided\./
    });

    assert.throws(() => watchConflictResolutionForResume('', convId), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => watchConflictResolutionForResume(tmpDir, ''), {
      name: 'TypeError',
      message: /CRITICAL: conversationId must be a non-empty string\./
    });
    assert.throws(() => watchConflictResolutionForResume(tmpDir, convId, { watchIntervalMs: 0 }), {
      name: 'TypeError',
      message: /CRITICAL: deps\.watchIntervalMs must be a positive finite number when provided\./
    });

    assert.throws(() => clearSessionResolvingMergeConflict(tmpDir, convId, { completed: 'yes' }), {
      name: 'TypeError',
      message: /CRITICAL: options\.completed must be a boolean when provided\./
    });

    await assert.rejects(
      () => executeArchiveWrapUpPipelineAsync(tmpDir, { conversationId: convId }, { resumeFromStepId: 'not_a_step' }),
      { name: 'TypeError', message: /CRITICAL: deps\.resumeFromStepId must be one of:/ }
    );
    await assert.rejects(
      () => executeArchiveWrapUpPipelineAsync(tmpDir, { conversationId: convId }, { initialCompletedSteps: [42] }),
      { name: 'TypeError', message: /CRITICAL: deps\.initialCompletedSteps must be an Array of strings when provided\./ }
    );
    await assert.rejects(
      () => executeArchiveWrapUpPipelineAsync(tmpDir, { conversationId: convId }, { watchConflictResolution: 'nope' }),
      { name: 'TypeError', message: /CRITICAL: deps\.watchConflictResolution must be a boolean when provided\./ }
    );
  } finally {
    for (const cid of ['conv-r63-blocked', 'conv-r63-already-archived']) {
      const p = path.join(os.homedir(), '.gemini', 'antigravity', 'annotations', `${cid}.pbtxt`);
      if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    }
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Archive wrap-up close_issue failure (#119, #120) - halts with FAILED status and does not archive worker when closing linked GitHub issues fails', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-close-halt-'));
  clearArchiveWrapUpJobs();
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-close-halt', name: 'Close Halt WS', description: '' });
    const issuesFile = path.join(tmpDir, '.solony', 'issues.json');
    fs.writeFileSync(
      issuesFile,
      JSON.stringify([
        { number: 119, title: 'Issue 119', state: 'OPEN' },
        { number: 120, title: 'Issue 120', state: 'OPEN' }
      ]),
      'utf8'
    );

    const convAsync = 'conv-close-fail-async';
    elevateSession(tmpDir, convAsync, {
      title: 'Bundle Archive Close Issues (#119, #120)',
      issues: ['#119', '#120']
    });

    // 1. Async pipeline via startArchiveWrapUpJob: #119 succeeds, #120 fails -> job transitions to FAILED and never archives
    let asyncArchiveCalled = false;
    const { completionPromise } = startArchiveWrapUpJob(
      tmpDir,
      {
        conversationId: convAsync,
        closeIssue: true,
        issueNumbers: ['#119', '#120'],
        issueComment: 'Merged to main'
      },
      {
        execAsyncFn: async (_cmd, args) => {
          if (args.includes('120') || args.some((a) => String(a).includes('/issues/120'))) {
            const err = new Error('gh failed');
            err.stderr = 'gh: API rate limit exceeded (HTTP 403)';
            throw err;
          }
          return '{}';
        },
        archiveFn: () => {
          asyncArchiveCalled = true;
          return { status: 'ARCHIVED' };
        }
      }
    );

    const outcome = await completionPromise;
    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, 'FAILED');
    assert.equal(asyncArchiveCalled, false);
    assert.equal(outcome.archiveWrapUp?.failedStepId, 'close_issue');
    assert.equal(outcome.archiveWrapUp?.errorCode, 'GITHUB_ISSUE_CLOSE_FAILED');
    assert.match(outcome.error || '', /Failed to close GitHub issue #120: gh: API rate limit exceeded \(HTTP 403\)/);

    const sessionAfterAsync = JSON.parse(
      fs.readFileSync(path.join(tmpDir, '.solony', 'sessions', `${convAsync}.json`), 'utf8')
    );
    assert.notEqual(sessionAfterAsync.status, 'ARCHIVED');
    assert.equal(sessionAfterAsync.archiveWrapUp?.status, 'FAILED');
    assert.equal(sessionAfterAsync.archiveWrapUp?.failedStepId, 'close_issue');
    assert.equal(sessionAfterAsync.archiveWrapUp?.errorCode, 'GITHUB_ISSUE_CLOSE_FAILED');

    const savedIssues = JSON.parse(fs.readFileSync(issuesFile, 'utf8'));
    assert.equal(savedIssues.find((i) => i.number === 119)?.state, 'CLOSED');
    assert.equal(savedIssues.find((i) => i.number === 120)?.state, 'OPEN');

    // 2. Defense-in-depth: custom closeIssueFn returning { ghClosed: false } halts both sync and async pipelines without archiving
    const convSync = 'conv-close-fail-sync';
    elevateSession(tmpDir, convSync, {
      title: 'Sync Close Fail',
      issues: ['#120']
    });
    let syncArchiveCalled = false;
    assert.throws(
      () => executeArchiveWrapUpPipeline(
        tmpDir,
        { conversationId: convSync, closeIssue: true, issueNumbers: ['#120'] },
        {
          closeIssueFn: () => ({ number: 120, state: 'CLOSED', comment: '', ghClosed: false }),
          archiveFn: () => {
            syncArchiveCalled = true;
            return { status: 'ARCHIVED' };
          }
        }
      ),
      (err) => err.code === 'GITHUB_ISSUE_CLOSE_FAILED'
        && err.failedStepId === 'close_issue'
        && /Failed to close GitHub issue #120/.test(err.message)
    );
    assert.equal(syncArchiveCalled, false);

    let asyncGuardArchiveCalled = false;
    await assert.rejects(
      () => executeArchiveWrapUpPipelineAsync(
        tmpDir,
        { conversationId: convSync, closeIssue: true, issueNumbers: ['#120'] },
        {
          closeIssueFn: async () => ({ number: 120, state: 'CLOSED', comment: '', ghClosed: false }),
          archiveFn: async () => {
            asyncGuardArchiveCalled = true;
            return { status: 'ARCHIVED' };
          }
        }
      ),
      (err) => err.code === 'GITHUB_ISSUE_CLOSE_FAILED'
        && err.failedStepId === 'close_issue'
        && /Failed to close GitHub issue #120/.test(err.message)
    );
    assert.equal(asyncGuardArchiveCalled, false);
  } finally {
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('collectIssueKeysForClose, buildArchiveWrapUpPlan & executeArchiveWrapUpPipelineAsync (#194) - Happy Path & Failure Paths: closes linked Linear issues (AXI-37) and mixed GitHub+Linear issues', async () => {
  // 1. collectIssueKeysForClose & sanitizeArchiveWrapUpOptions
  assert.deepEqual(
    collectIssueKeysForClose(null, { issueKeys: ['axi-37', '#12'] }, { issues: ['#99'] }),
    ['#12', 'AXI-37']
  );
  assert.deepEqual(
    collectIssueKeysForClose(null, {}, { issues: ['AXI-37'], annotationTitle: '[AXI-37] Reduce formality in Section 3' }),
    ['AXI-37']
  );
  const sanitizedLinear = sanitizeArchiveWrapUpOptions({
    conversationId: 'conv-lin',
    closeIssue: true,
    issueKeys: ['axi-37', '#5', 'AXI-37'],
    issueNumbers: [5],
    issueComment: 'Done'
  });
  assert.deepEqual(sanitizedLinear.issueKeys, ['#5', 'AXI-37']);
  assert.deepEqual(sanitizedLinear.issueNumbers, [5]);

  // 2. buildArchiveWrapUpPlan uses tracker-aware labels
  const linearPlan = buildArchiveWrapUpPlan(
    { conversationId: 'conv-lin', closeIssue: true, issueKeys: ['AXI-37'] },
    null
  );
  assert.equal(linearPlan[0].activeLabel, 'Closing Linear issue AXI-37…');
  assert.equal(linearPlan[0].doneLabel, 'Closed AXI-37');

  const mixedPlan = buildArchiveWrapUpPlan(
    { conversationId: 'conv-mix', closeIssue: true, issueKeys: ['#12', 'AXI-37'] },
    null
  );
  assert.equal(mixedPlan[0].activeLabel, 'Closing issues #12, AXI-37…');
  assert.equal(mixedPlan[0].doneLabel, 'Closed #12, AXI-37');

  // Failure paths for collectIssueKeysForClose & sanitizeArchiveWrapUpOptions
  assert.throws(() => collectIssueKeysForClose(123, {}), {
    name: 'TypeError',
    message: /CRITICAL: root must be a string, null, or undefined\./
  });
  assert.throws(() => sanitizeArchiveWrapUpOptions({ conversationId: 'c1', issueKeys: 'AXI-37' }), {
    name: 'TypeError',
    message: /CRITICAL: data\.issueKeys must be an Array when provided\./
  });

  // 3. executeArchiveWrapUpPipelineAsync closes Linear issue via closeLinearIssueFn
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-linear-archive-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'linear-archive-test',
      name: 'Linear Archive Test',
      description: 'Linear archive test',
      issueTracker: 'linear'
    });
    const convLin = 'conv-linear-close-194';
    elevateSession(tmpDir, convLin, {
      title: 'Reduce formality in Section 3',
      issues: ['AXI-37']
    });

    const closedLinearCalls = [];
    const closedGhCalls = [];
    let archivedId = null;

    await executeArchiveWrapUpPipelineAsync(
      tmpDir,
      {
        conversationId: convLin,
        closeIssue: true,
        issueKeys: ['AXI-37'],
        issueNumbers: [],
        issueComment: 'Closed AXI-37 on wrap-up'
      },
      {
        closeLinearIssueFn: async (root, params) => {
          closedLinearCalls.push({ root, params });
          return { canonicalRoot: root, issue: { key: params.issueKey, state: 'CLOSED' } };
        },
        closeIssueFn: async (root, params) => {
          closedGhCalls.push({ root, params });
          return { number: params.issueNumber, state: 'CLOSED', ghClosed: true };
        },
        archiveFn: async (_root, id) => {
          archivedId = id;
          return { status: 'ARCHIVED' };
        }
      }
    );

    assert.equal(closedLinearCalls.length, 1);
    assert.equal(closedLinearCalls[0].params.issueKey, 'AXI-37');
    assert.equal(closedLinearCalls[0].params.comment, 'Closed AXI-37 on wrap-up');
    assert.equal(closedGhCalls.length, 0);
    assert.equal(archivedId, convLin);

    // 4. Failure path: closeLinearIssueFn error halts pipeline without archiving
    const convLinFail = 'conv-linear-fail-194';
    elevateSession(tmpDir, convLinFail, {
      title: 'Linear Fail',
      issues: ['AXI-37']
    });
    let failArchiveCalled = false;
    await assert.rejects(
      () => executeArchiveWrapUpPipelineAsync(
        tmpDir,
        {
          conversationId: convLinFail,
          closeIssue: true,
          issueKeys: ['AXI-37']
        },
        {
          closeLinearIssueFn: async () => {
            throw new Error('CRITICAL: Linear API key missing.');
          },
          archiveFn: async () => {
            failArchiveCalled = true;
            return { status: 'ARCHIVED' };
          }
        }
      ),
      (err) => err.code === 'LINEAR_ISSUE_CLOSE_FAILED'
        && err.failedStepId === 'close_issue'
        && /Linear API key missing/.test(err.message)
    );
    assert.equal(failArchiveCalled, false);
  } finally {
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('collectIssueKeysForClose, buildArchiveWrapUpPlan & executeArchiveWrapUpPipelineAsync (#195) - scopes close keys by workspace issueTracker and ignores stray #N or ABC-N tokens', async () => {
  // 1. Explicit issueTracker on data scopes collectIssueKeysForClose & buildArchiveWrapUpPlan
  assert.deepEqual(
    collectIssueKeysForClose(
      null,
      { issueTracker: 'linear', issueKeys: ['#24', '#25', 'AXI-24', 'AXI-25'], issueNumbers: [24, 25] },
      { issues: ['AXI-24', 'AXI-25'], title: '[AXI-24][AXI-25] Bundle Introduction (#24, #25)' }
    ),
    ['AXI-24', 'AXI-25']
  );
  assert.deepEqual(
    collectIssueKeysForClose(
      null,
      { issueTracker: 'github' },
      { issues: ['#12'], title: '[#12] Fix ABC-99 edge case' }
    ),
    ['#12']
  );

  // Failure path: invalid options to buildArchiveWrapUpPlan throws TypeError
  assert.throws(() => buildArchiveWrapUpPlan({ conversationId: 'c1' }, null, /** @type {any} */ ('invalid')), {
    name: 'TypeError',
    message: /CRITICAL: options must be a plain object when provided\./
  });

  // 2. Real Linear workspace ignores stray (#24, #25) in title & request payload and never calls closeIssueFn
  const tmpLinear = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-195-linear-'));
  const tmpGh = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-195-gh-'));
  try {
    initWorkspace(tmpLinear, {
      workspaceId: 'linear-195-test',
      name: 'Linear 195 Test',
      description: 'Linear 195',
      issueTracker: 'linear'
    });
    const convLin = 'conv-195-linear';
    elevateSession(tmpLinear, convLin, {
      title: 'Bundle Introduction (#24, #25)',
      annotationTitle: '[AXI-24][AXI-25] Bundle Introduction (#24, #25)',
      issues: ['AXI-24', 'AXI-25']
    });

    assert.deepEqual(
      collectIssueKeysForClose(tmpLinear, {}, {
        title: 'Bundle Introduction (#24, #25)',
        annotationTitle: '[AXI-24][AXI-25] Bundle Introduction (#24, #25)',
        issues: ['AXI-24', 'AXI-25']
      }),
      ['AXI-24', 'AXI-25']
    );

    const linearPlan = buildArchiveWrapUpPlan(
      { conversationId: convLin, closeIssue: true, issueKeys: ['#24', '#25', 'AXI-24', 'AXI-25'], issueNumbers: [24, 25] },
      null,
      { root: tmpLinear }
    );
    assert.equal(linearPlan[0].activeLabel, 'Closing Linear issues AXI-24, AXI-25…');
    assert.equal(linearPlan[0].doneLabel, 'Closed AXI-24, AXI-25');

    const closedLinearCalls = [];
    const closedGhCalls = [];
    await executeArchiveWrapUpPipelineAsync(
      tmpLinear,
      {
        conversationId: convLin,
        closeIssue: true,
        issueKeys: ['#24', '#25', 'AXI-24', 'AXI-25'],
        issueNumbers: [24, 25],
        issueComment: 'Bundle done'
      },
      {
        closeLinearIssueFn: async (_root, params) => {
          closedLinearCalls.push(params.issueKey);
          return { issue: { key: params.issueKey, state: 'CLOSED' } };
        },
        closeIssueFn: async (_root, params) => {
          closedGhCalls.push(params.issueNumber);
          return { number: params.issueNumber, state: 'CLOSED', ghClosed: true };
        },
        archiveFn: async () => ({ status: 'ARCHIVED' })
      }
    );
    assert.deepEqual(closedLinearCalls, ['AXI-24', 'AXI-25']);
    assert.deepEqual(closedGhCalls, []);

    // 3. Real GitHub workspace ignores stray ABC-99 in title & request payload and never calls closeLinearIssueFn
    initWorkspace(tmpGh, {
      workspaceId: 'gh-195-test',
      name: 'GitHub 195 Test',
      description: 'GitHub 195',
      issueTracker: 'github'
    });
    const convGh = 'conv-195-gh';
    elevateSession(tmpGh, convGh, {
      title: '[#12] Fix ABC-99 edge case',
      issues: ['#12']
    });
    const ghLinearCalls = [];
    const ghCloseCalls = [];
    await executeArchiveWrapUpPipelineAsync(
      tmpGh,
      {
        conversationId: convGh,
        closeIssue: true,
        issueKeys: ['#12', 'ABC-99'],
        issueNumbers: [12]
      },
      {
        closeLinearIssueFn: async (_root, params) => {
          ghLinearCalls.push(params.issueKey);
          return { issue: { key: params.issueKey, state: 'CLOSED' } };
        },
        closeIssueFn: async (_root, params) => {
          ghCloseCalls.push(params.issueNumber);
          return { number: params.issueNumber, state: 'CLOSED', ghClosed: true };
        },
        archiveFn: async () => ({ status: 'ARCHIVED' })
      }
    );
    assert.deepEqual(ghCloseCalls, [12]);
    assert.deepEqual(ghLinearCalls, []);
  } finally {
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpLinear, { recursive: true, force: true });
    fs.rmSync(tmpGh, { recursive: true, force: true });
  }
});

test('isSessionAlreadyMergedOnBaseBranch & idempotent retry after merge/prune - Happy Path & Failure Paths', async () => {
  // 1. Happy Path: helper detects base branch with missing worktree or cleaned metadata
  assert.equal(isSessionAlreadyMergedOnBaseBranch(null), false);
  assert.equal(isSessionAlreadyMergedOnBaseBranch({ git: { branch: 'feat/issue-209' }, isLinkedWorktree: true }), false);
  assert.equal(
    isSessionAlreadyMergedOnBaseBranch({
      git: { branch: 'main' },
      isLinkedWorktree: true,
      worktreePath: path.join(os.tmpdir(), 'definitely-missing-solony-worktree-209')
    }),
    true
  );
  assert.equal(
    isSessionAlreadyMergedOnBaseBranch({
      git: { branch: 'main' },
      isLinkedWorktree: false,
      cleanedBranch: 'feat/issue-209'
    }),
    true
  );

  // 2. Failure Paths 1 & 2: strict input validation throws TypeError with CRITICAL prefix
  assert.throws(() => isSessionAlreadyMergedOnBaseBranch(/** @type {any} */ ('main')), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a plain object, null, or undefined\./
  });
  assert.throws(() => isSessionAlreadyMergedOnBaseBranch(/** @type {any} */ ([])), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a plain object, null, or undefined\./
  });

  // 3. Async wrap-up retry succeeds when session is already merged onto main with pruned worktree
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-idempotent-retry-'));
  clearArchiveWrapUpJobs();
  try {
    initWorkspace(tmpDir, { workspaceId: 'retry-test', name: 'Retry Test', description: 'Retry test workspace', issueTracker: 'github' });
    const convId = 'conv-retry-main';
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', `${convId}.json`);
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        conversationId: convId,
        tier: 'ATOMIC',
        title: '[#209] Already merged on main',
        issues: ['#209'],
        isLinkedWorktree: true,
        worktreePath: path.join(tmpDir, '.solony', 'worktrees', 'pruned-wt'),
        git: { branch: 'main', uncommittedFiles: 0, aheadCount: 1, unpushedCommits: 1, isMerged: false }
      }, null, 2),
      'utf8'
    );

    const calls = [];
    const res = await executeArchiveWrapUpPipelineAsync(
      tmpDir,
      {
        conversationId: convId,
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: true,
        closeIssue: true,
        issueNumbers: [209]
      },
      {
        mergeFn: async () => {
          calls.push('merge');
          const err = new Error(`CRITICAL: Cannot merge session '${convId}' because 'main' is not a feature branch.`);
          err.code = 'NOT_FEATURE_BRANCH';
          throw err;
        },
        cleanupFn: async () => {
          calls.push('prune');
          throw new Error(`CRITICAL: Cannot clean up worktree for session '${convId}' because branch 'main' is not merged.`);
        },
        execAsyncFn: async (_cmd, args) => {
          if (Array.isArray(args) && args.includes('push')) calls.push('push');
          return { stdout: '', stderr: '' };
        },
        closeIssueFn: async (_root, params) => {
          calls.push(`close:${params.issueNumber}`);
          return { number: params.issueNumber, state: 'CLOSED', ghClosed: true };
        },
        archiveFn: async () => {
          calls.push('archive');
          return { status: 'ARCHIVED' };
        }
      }
    );

    assert.equal(res.status, 'ARCHIVED');
    assert.deepEqual(calls, ['merge', 'prune', 'push', 'close:209', 'archive']);
  } finally {
    clearArchiveWrapUpJobs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Issue #211: resolveLeftoverFeatureBranch, canonical main rejection, missing-worktree state healing, modal guard & real-git post-conflict wrap-up', async () => {
  // 1. resolveLeftoverFeatureBranch: Happy Path & 2 Failure Paths
  assert.equal(resolveLeftoverFeatureBranch(null), null);
  assert.equal(resolveLeftoverFeatureBranch({ cleanedBranch: 'feat/issue-211' }), 'feat/issue-211');
  assert.equal(
    resolveLeftoverFeatureBranch({ worktreePath: 'C:/repo/.solony/worktrees/issue-211-fix' }),
    'feat/issue-211-fix'
  );
  assert.equal(resolveLeftoverFeatureBranch({ cleanedBranch: 'main' }), null);
  assert.throws(() => resolveLeftoverFeatureBranch(/** @type {any} */ ('feat/issue-211')), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a plain object, null, or undefined\./
  });
  assert.throws(() => resolveLeftoverFeatureBranch(/** @type {any} */ ([])), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a plain object, null, or undefined\./
  });

  // 2. Canonical main session that never had a feature branch must NOT be treated as already merged
  assert.equal(
    isSessionAlreadyMergedOnBaseBranch({
      git: { branch: 'main' },
      isLinkedWorktree: false
    }),
    false
  );
  assert.equal(
    isSessionAlreadyMergedOnBaseBranch({
      git: { branch: 'main' },
      isLinkedWorktree: false,
      workspaceRoot: '/repo',
      worktreePath: '/repo'
    }),
    false
  );

  // 3. Archive modal guard: stale isLinkedWorktree:true on main or worktreeMissing:true must not preselect merge/prune
  await import('../sidecars/solony-panel/ui/chip-picker.js');
  await import('../sidecars/solony-panel/ui/modals.js');
  const modalDefaults = globalThis.SolonyModals.resolveArchiveWrapUpDefaults({
    conversationId: 'conv-stale-wt',
    tier: 'ATOMIC',
    title: '[#211] Already merged',
    isLinkedWorktree: true,
    git: { branch: 'main', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
  });
  assert.equal(modalDefaults.isLinkedWorktree, false);
  assert.equal(modalDefaults.defaultMergeWorktree, false);
  assert.equal(modalDefaults.defaultPruneWorktree, false);

  // 4. Real-git end-to-end test: worker merged feat branch into main & removed worktree, leaving merged local branch
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-issue-211-'));
  const bareOrigin = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-issue-211-origin-'));
  clearArchiveWrapUpJobs();
  clearSessionGitStateCache();
  try {
    execFileSync('git', ['init', '--bare', '-b', 'main'], { cwd: bareOrigin, stdio: 'ignore' });
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', bareOrigin], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Base\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'chore: init'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: tmpDir, stdio: 'ignore' });

    initWorkspace(tmpDir, { workspaceId: 'issue-211-ws', name: 'Issue 211 WS', description: 'Test', issueTracker: 'github' });

    // 4a. Failure Path: canonical main session that never had a feature branch still fails with NOT_FEATURE_BRANCH
    const canonicalConvId = 'conv-canonical-main-211';
    const canonicalSessionFile = path.join(tmpDir, '.solony', 'sessions', `${canonicalConvId}.json`);
    fs.writeFileSync(
      canonicalSessionFile,
      JSON.stringify({
        conversationId: canonicalConvId,
        tier: 'ATOMIC',
        title: '[#211] Canonical main session',
        workspaceRoot: tmpDir.replace(/\\/g, '/'),
        worktreePath: tmpDir.replace(/\\/g, '/'),
        isLinkedWorktree: false,
        git: { branch: 'main', uncommittedFiles: 0, aheadCount: 0, isMerged: false }
      }, null, 2),
      'utf8'
    );
    assert.throws(() => mergeSessionBranch(tmpDir, canonicalConvId), {
      code: 'NOT_FEATURE_BRANCH'
    });
    await assert.rejects(
      executeArchiveWrapUpPipelineAsync(tmpDir, {
        conversationId: canonicalConvId,
        mergeWorktree: true,
        pruneWorktree: false,
        pushRemote: false,
        closeIssue: false
      }),
      { code: 'NOT_FEATURE_BRANCH' }
    );

    // 4b. Happy Path: worker resolves conflict, merges feature branch into main, and removes worktree directory
    const wt = ensureWorktree(tmpDir, 'issue-211', 'Auto Resume');
    fs.writeFileSync(path.join(wt.worktreePath, 'fix.txt'), 'resolved\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'fix: resolve conflict'], { cwd: wt.worktreePath, stdio: 'ignore' });

    // Worker merges feature branch into main and removes worktree, leaving local feature branch intact
    execFileSync('git', ['merge', '--no-ff', '-m', `Merge ${wt.branchName}`, wt.branchName], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['worktree', 'remove', wt.worktreePath], { cwd: tmpDir, stdio: 'ignore' });
    assert.equal(fs.existsSync(wt.worktreePath), false);

    // Session JSON still has stale isLinkedWorktree: true paired with branch: 'main'
    const convId = `conv-worker-merged-211-${Date.now()}`;
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', `${convId}.json`);
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        conversationId: convId,
        tier: 'ATOMIC',
        title: '[#211] Archive wrap-up auto-resume',
        issues: ['#211'],
        workspaceRoot: tmpDir.replace(/\\/g, '/'),
        worktreePath: wt.worktreePath,
        isLinkedWorktree: true,
        git: { branch: 'main', uncommittedFiles: 0, aheadCount: 1, unpushedCommits: 1, isMerged: false }
      }, null, 2),
      'utf8'
    );

    // resolveSessionGitState detects missing worktree on main -> worktreeCleaned & worktreeMissing
    const resolvedGit = resolveSessionGitState(JSON.parse(fs.readFileSync(sessionFile, 'utf8')));
    assert.equal(resolvedGit.branch, 'main');
    assert.equal(resolvedGit.worktreeCleaned, true);
    assert.equal(resolvedGit.worktreeMissing, true);
    assert.equal(resolvedGit.isMerged, true);

    // Board state heals stale isLinkedWorktree to false so UI modal won't preselect merge/prune on main
    clearSessionGitStateCache();
    const board = getWorkspaceBoardState(tmpDir, { hydration: 'sync' });
    const boardSess = board.atomicProjects.find((s) => s.conversationId === convId);
    assert.ok(boardSess, 'session should appear on board');
    assert.equal(boardSess.isLinkedWorktree, false);

    // Auto-resume / retry with original requestOptions (mergeWorktree:true, pruneWorktree:true) succeeds end-to-end
    const closedIssues = [];
    const archivedIds = [];
    const wrapRes = await executeArchiveWrapUpPipelineAsync(
      tmpDir,
      {
        conversationId: convId,
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: true,
        closeIssue: true,
        issueNumbers: [211]
      },
      {
        closeIssueFn: async (_root, params) => {
          closedIssues.push(params.issueNumber);
          return { number: params.issueNumber, state: 'CLOSED', ghClosed: true };
        },
        archiveFn: async (_root, id) => {
          archivedIds.push(id);
          return { archived: true, tier: 'ARCHIVED', conversationId: id };
        }
      }
    );
    assert.equal(wrapRes.tier, 'ARCHIVED');
    assert.equal(wrapRes.archived, true);
    assert.deepEqual(closedIssues, [211]);
    assert.deepEqual(archivedIds, [convId]);

    // Leftover merged local feature branch was cleanly deleted via `git branch -d`
    const remainingBranches = execFileSync('git', ['branch', '--list', wt.branchName], { cwd: tmpDir, encoding: 'utf8' }).trim();
    assert.equal(remainingBranches, '');

    // Origin/main received the merged commit
    const localMainSha = execFileSync('git', ['rev-parse', 'main'], { cwd: tmpDir, encoding: 'utf8' }).trim();
    const originMainSha = execFileSync('git', ['rev-parse', 'main'], { cwd: bareOrigin, encoding: 'utf8' }).trim();
    assert.equal(originMainSha, localMainSha);

    // 4c. Happy Path: ALREADY_MERGED during merge step is also treated as idempotent
    const convAlreadyMerged = 'conv-already-merged-211';
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'sessions', `${convAlreadyMerged}.json`),
      JSON.stringify({
        conversationId: convAlreadyMerged,
        tier: 'ATOMIC',
        title: '[#211] Already merged branch',
        workspaceRoot: tmpDir.replace(/\\/g, '/'),
        isLinkedWorktree: true,
        git: { branch: 'feat/already-merged', uncommittedFiles: 0, aheadCount: 0, isMerged: true }
      }, null, 2),
      'utf8'
    );
    const alreadyMergedCalls = [];
    const alreadyMergedRes = await executeArchiveWrapUpPipelineAsync(
      tmpDir,
      {
        conversationId: convAlreadyMerged,
        mergeWorktree: true,
        pruneWorktree: false,
        pushRemote: false,
        closeIssue: false
      },
      {
        mergeFn: async () => {
          alreadyMergedCalls.push('merge');
          const err = new Error(`CRITICAL: Branch 'feat/already-merged' for session '${convAlreadyMerged}' is already merged.`);
          err.code = 'ALREADY_MERGED';
          throw err;
        },
        archiveFn: async () => {
          alreadyMergedCalls.push('archive');
          return { status: 'ARCHIVED' };
        }
      }
    );
    assert.equal(alreadyMergedRes.status, 'ARCHIVED');
    assert.deepEqual(alreadyMergedCalls, ['merge', 'archive']);
  } finally {
    clearArchiveWrapUpJobs();
    clearSessionGitStateCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(bareOrigin, { recursive: true, force: true });
  }
});
