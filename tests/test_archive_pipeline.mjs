import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ARCHIVE_WRAP_UP_STEP_IDS,
  buildArchiveWrapUpPlan,
  formatArchiveWrapUpProgressMessage,
  writeSessionArchiveProgress,
  executeArchiveWrapUpPipeline,
  initWorkspace,
  elevateSession,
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
