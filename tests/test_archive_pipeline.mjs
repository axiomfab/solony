import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ARCHIVE_WRAP_UP_STEP_IDS,
  resolveTargetMilestoneId,
  collectIssueNumbersForClose,
  buildArchiveWrapUpPlan,
  formatArchiveWrapUpProgressMessage,
  writeSessionArchiveProgress,
  executeArchiveWrapUpPipeline,
  closeGitHubIssueAsync,
  sanitizeArchiveWrapUpOptions,
  executeArchiveWrapUpPipelineAsync,
  startArchiveWrapUpJob,
  getArchiveWrapUpJob,
  getWorkspaceArchiveWrapUpJobs,
  dismissArchiveWrapUpJob,
  clearArchiveWrapUpJobs,
  initWorkspace,
  elevateSession,
  archiveSession,
  getWorkspaceBoardState
} from '../src/core/solony-core.mjs';

test('buildArchiveWrapUpPlan (#40) - Happy Path: builds indexed sequence of enabled wrap-up steps ending in archive', () => {
  assert.deepEqual(ARCHIVE_WRAP_UP_STEP_IDS, [
    'commit',
    'merge',
    'prune',
    'push',
    'close_issue',
    'ship_milestone',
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
      shipMilestone: true,
      milestoneId: 'R12',
      issueNumbers: [40, 41]
    },
    { conversationId: 'conv-r12-plan', roadmapItemId: 'R12', issue: '#40' }
  );

  assert.equal(plan.length, 7);
  assert.deepEqual(plan.map((s) => s.id), ARCHIVE_WRAP_UP_STEP_IDS);
  assert.equal(plan[0].index, 1);
  assert.equal(plan[0].total, 7);
  assert.match(plan[4].activeLabel, /#40, #41/);
  assert.match(plan[5].activeLabel, /R12/);
  assert.equal(plan[6].index, 7);
  assert.equal(plan[6].id, 'archive');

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

test('formatArchiveWrapUpProgressMessage (#40) - Happy Path: formats active steps with checkmarks and failure messages cleanly', () => {
  const activeMsg = formatArchiveWrapUpProgressMessage({
    active: true,
    currentStepIndex: 3,
    totalSteps: 7,
    currentLabel: 'Pruning worktree & feature branch…',
    completedSteps: ['Committed changes', 'Merged into main']
  });
  assert.equal(
    activeMsg,
    '⏳ Wrap-up (3/7): Pruning worktree & feature branch… • ✓ Committed changes · ✓ Merged into main'
  );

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

test('executeArchiveWrapUpPipeline (#40) - Happy Path: runs all 7 steps in order, emits live step progress, supports onlyStep, and persists cleared archiveWrapUp', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-pipe-happy-'));
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-pipe', name: 'Pipeline Test', description: '' });
    elevateSession(tmpDir, 'conv-pipe-1', {
      title: '[R12] Live Progress',
      roadmapItemId: 'R12',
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
        commitMessage: 'feat(r12): test',
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: true,
        closeIssue: true,
        issueNumbers: [40],
        issueComment: 'Done',
        shipMilestone: true,
        milestoneId: 'R12'
      },
      {
        execFn: (_cmd, args) => {
          if (args.includes('commit')) callOrder.push('commit');
          if (args.includes('push')) callOrder.push('push');
          return '';
        },
        mergeFn: () => {
          // Verify disk session file already reflects active step 2 during merge
          const disk = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
          assert.equal(disk.archiveWrapUp.active, true);
          assert.equal(disk.archiveWrapUp.currentStepId, 'merge');
          assert.deepEqual(disk.archiveWrapUp.completedSteps, ['Committed changes']);
          callOrder.push('merge');
        },
        cleanupFn: () => callOrder.push('prune'),
        closeIssueFn: (_root, opts) => callOrder.push(`close_issue:${opts.issueNumber}`),
        upsertRoadmapFn: (_root, opts) => callOrder.push(`ship:${opts.id}:${opts.status}`),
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
      'ship:R12:SHIPPED',
      'archive'
    ]);
    assert.deepEqual(events.map((e) => e.step), ARCHIVE_WRAP_UP_STEP_IDS);
    assert.match(events[1].msg, /⏳ Wrap-up \(2\/7\): Merging branch into main… • ✓ Committed changes/);
    assert.match(events[6].msg, /⏳ Wrap-up \(7\/7\): Archiving worker session…/);

    // Verify single-step (onlyStep) orchestration mode for live browser-driven steps
    elevateSession(tmpDir, 'conv-step-1', { title: 'Step Runner', roadmapItemId: 'R12' });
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
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'ROADMAP.md'),
      [
        '# Roadmap',
        '- [ ] [R10] Parent Multi Milestone [#39]',
        '  - [ ] [R10.1] Child inherits parent when child has none'
      ].join('\n'),
      'utf8'
    );

    elevateSession(tmpDir, 'conv-arch-multi', {
      title: '[R10.1][#36][#34] Archive Multi',
      roadmapItemId: 'R10.1',
      issues: ['#36', '#34']
    });

    const closedNumbers = [];
    const result = await executeArchiveWrapUpPipeline(
      tmpDir,
      {
        conversationId: 'conv-arch-multi',
        closeIssue: true,
        shipMilestone: false,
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

    // Sub-task inheriting parent roadmap milestone issue when session itself has none
    elevateSession(tmpDir, 'conv-arch-parent-inherit', {
      title: 'Child without direct issue',
      roadmapItemId: 'R10.1',
      issue: null
    });
    const inheritedClosed = [];
    const result2 = await executeArchiveWrapUpPipeline(
      tmpDir,
      {
        conversationId: 'conv-arch-parent-inherit',
        closeIssue: true,
        shipMilestone: false,
        commitChanges: false,
        mergeWorktree: false,
        pruneWorktree: false,
        pushRemote: false
      },
      {
        closeIssueFn: (_root, { issueNumber }) => {
          inheritedClosed.push(issueNumber);
          return { closed: true, issueNumber };
        }
      }
    );
    if (result2?.pbtxtPath) pbtxtPaths.push(result2.pbtxtPath);
    assert.equal(result2.session.archived, true);
    assert.deepEqual(inheritedClosed, [39]);
  } finally {
    for (const p of pbtxtPaths) {
      if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveTargetMilestoneId, collectIssueNumbersForClose & sanitizeArchiveWrapUpOptions (R21 / #51) - Happy Path & Failure Paths', () => {
  assert.equal(resolveTargetMilestoneId({ milestoneId: ' R21 ' }, { roadmapItemId: 'R10' }), 'R21');
  assert.equal(resolveTargetMilestoneId({}, { roadmapItemId: 'R21' }), 'R21');
  assert.equal(resolveTargetMilestoneId({}, null), '');

  assert.deepEqual(
    collectIssueNumbersForClose(null, { issueNumbers: ['51', 12] }, { issues: ['#99'] }, 'R21'),
    [12, 51]
  );
  assert.deepEqual(
    collectIssueNumbersForClose(null, {}, { issues: ['#52', '#51'], annotationTitle: '[R21][#53] Title' }, ''),
    [51, 52, 53]
  );

  const sanitized = sanitizeArchiveWrapUpOptions({
    conversationId: ' conv-r21 ',
    commitChanges: true,
    commitMessage: ' feat(r21): async wrap-up ',
    mergeWorktree: true,
    pruneWorktree: false,
    pushRemote: true,
    milestoneId: ' R21 ',
    shipMilestone: true,
    closeIssue: true,
    issueNumbers: ['#51', 10, '#51'],
    issueComment: ' Shipped '
  });
  assert.deepEqual(sanitized, {
    conversationId: 'conv-r21',
    commitChanges: true,
    commitMessage: 'feat(r21): async wrap-up',
    mergeWorktree: true,
    pruneWorktree: false,
    pushRemote: true,
    milestoneId: 'R21',
    shipMilestone: true,
    closeIssue: true,
    issueNumbers: [10, 51],
    issueComment: 'Shipped'
  });

  // Failure paths
  assert.throws(() => resolveTargetMilestoneId(null), {
    name: 'TypeError',
    message: /CRITICAL: data must be a non-null plain object\./
  });
  assert.throws(() => resolveTargetMilestoneId({}, ['bad']), {
    name: 'TypeError',
    message: /CRITICAL: existingSession must be a plain object, null, or undefined\./
  });
  assert.throws(() => collectIssueNumbersForClose(123, {}), {
    name: 'TypeError',
    message: /CRITICAL: root must be a string, null, or undefined\./
  });
  assert.throws(() => collectIssueNumbersForClose(null, {}, null, 42), {
    name: 'TypeError',
    message: /CRITICAL: targetMilestoneId must be a string\./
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
      title: '[R21][#51] Server Async Wrap-Up',
      roadmapItemId: 'R21',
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
        commitMessage: 'feat(r21): async test',
        mergeWorktree: true,
        pruneWorktree: true,
        pushRemote: true,
        closeIssue: true,
        issueNumbers: [51],
        issueComment: 'Wrapped up async',
        shipMilestone: true,
        milestoneId: 'R21'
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
        upsertRoadmapFn: async (_root, { id, status }) => {
          stepOrder.push(`ship:${id}:${status}`);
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
    assert.equal(job.totalSteps, 7);

    // /api/state immediately reflects step 1 before the background callback even starts
    const boardAtStart = getWorkspaceBoardState(tmpDir);
    assert.equal(boardAtStart.archiveJobs['conv-async-1'].active, true);
    assert.equal(boardAtStart.archiveJobs['conv-async-1'].currentStepIndex, 1);
    assert.match(boardAtStart.atomicProjects[0].archiveWrapUp.message, /⏳ Wrap-up \(1\/7\): Committing uncommitted changes…/);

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
    assert.match(boardStep2.atomicProjects[0].archiveWrapUp.message, /⏳ Wrap-up \(2\/7\): Merging branch into main… • ✓ Committed changes/);

    // Release remaining steps (merge, prune, push, close_issue, ship_milestone, archive)
    for (let i = 0; i < 6; i += 1) {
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
      'ship:R21:SHIPPED',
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
      title: '[R21] Failing Background Job',
      roadmapItemId: 'R21',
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
        issueComment: 'Keep this remark',
        shipMilestone: false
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
