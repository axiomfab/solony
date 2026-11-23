import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { initWorkspace } from '../src/core/initializers.mjs';
import { cleanupSessionWorktree, ensureRoadmapWorktree } from '../src/core/git-resolver.mjs';
import {
  buildActiveProjectContextMessage,
  buildPrunedWorktreeNotice,
  buildSessionContextKey,
  CHECKPOINT_RULE_MESSAGE,
  processHookEvent
} from '../hooks/solony-hook.mjs';

test('processHookEvent - Happy Path: SessionStart injects context and Stop auto-elevates on feature branch', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-test-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-brain-test-'));
  try {
    execFileSync('git', ['init', '-b', 'feat/issue-77-lighting'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'shader.ts'), 'export const x = 1;', 'utf8');

    initWorkspace(tmpDir, {
      workspaceId: 'lighting-engine',
      name: 'Lighting Engine',
      description: 'Real-time GI',
      roadmap: [{ id: 'R1', title: 'GI Probe Core', status: 'IN_PROGRESS', targetDate: '2026-12-15' }]
    });

    const startRes = processHookEvent('SessionStart', {
      conversationId: 'conv-hook-77',
      workspacePaths: [tmpDir]
    });
    assert.equal(Array.isArray(startRes.injectSteps), true);
    assert.match(startRes.injectSteps[0].systemMessage.systemMessage, /Lighting Engine/);
    assert.match(
      startRes.injectSteps[0].systemMessage.systemMessage,
      /solony_set_progress.*10–20%.*completed sub-step/
    );
    assert.match(
      startRes.injectSteps[0].systemMessage.systemMessage,
      /\[Solony Progress: <0-100>% \| <IN_PROGRESS\|WAITING_FOR_USER\|BLOCKED\|COMPLETED> — <1-sentence justification>\]/
    );

    fs.writeFileSync(path.join(brainDir, 'task.md'), '- [x] Done\n- [ ] Todo\n', 'utf8');

    const stopRes = processHookEvent('Stop', {
      conversationId: 'conv-hook-77',
      workspacePaths: [tmpDir],
      artifactDirectoryPath: brainDir
    });
    assert.deepEqual(stopRes, {});

    const sessionData = JSON.parse(
      fs.readFileSync(path.join(tmpDir, '.solony', 'sessions', 'conv-hook-77.json'), 'utf8')
    );
    assert.equal(sessionData.tier, 'ATOMIC');
    assert.equal(sessionData.issue, '#77');
    assert.equal(sessionData.progress.percent, 50);
    assert.equal(sessionData.progress.status, 'IN_PROGRESS');
    assert.equal(sessionData.status, 'IN_PROGRESS');

    // PreInvocation immediately registers a new session and auto-elevates Roadmap launches
    processHookEvent('PreInvocation', {
      conversationId: 'conv-rm-launch',
      workspacePaths: [tmpDir],
      lastUserInput: 'Start an Atomic Project addressing Roadmap Milestone [R7.1] Jimi Hendrix.'
    });
    const preData = JSON.parse(
      fs.readFileSync(path.join(tmpDir, '.solony', 'sessions', 'conv-rm-launch.json'), 'utf8')
    );
    assert.equal(preData.tier, 'ATOMIC');
    assert.equal(preData.roadmapItemId, 'R7.1');
    assert.equal(preData.isWorking, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test('CHECKPOINT_RULE_MESSAGE & Stop Hook (R4 / #20) - Happy Path: injects status enum specification and persists parsed checkpoint status on Stop', () => {
  assert.match(CHECKPOINT_RULE_MESSAGE, /solony_set_progress/);
  assert.match(
    CHECKPOINT_RULE_MESSAGE,
    /\[Solony Progress: <0-100>% \| <IN_PROGRESS\|WAITING_FOR_USER\|BLOCKED\|COMPLETED> — <1-sentence justification>\]/
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-r4-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-brain-r4-'));
  try {
    execFileSync('git', ['init', '-b', 'feat/r4-checkpoint-status'], { cwd: tmpDir, stdio: 'ignore' });
    initWorkspace(tmpDir, {
      workspaceId: 'solony-r4',
      name: 'Solony R4',
      description: 'Checkpoint enum',
      roadmap: [{ id: 'R4', title: 'Add High-Level Checkpoint Status Enum', status: 'IN_PROGRESS' }]
    });

    const logsDir = path.join(brainDir, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const nowIso = new Date().toISOString();
    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      JSON.stringify({
        step_index: 0,
        type: 'PLANNER_RESPONSE',
        created_at: nowIso,
        tool_calls: [],
        content: '[Solony Progress: 100% | COMPLETED — Finished implementing checkpoint status enum and animated progress bar states.]'
      }) + '\n',
      'utf8'
    );

    processHookEvent('Stop', {
      conversationId: 'conv-r4-stop',
      workspacePaths: [tmpDir],
      artifactDirectoryPath: brainDir
    });

    const sessionData = JSON.parse(
      fs.readFileSync(path.join(tmpDir, '.solony', 'sessions', 'conv-r4-stop.json'), 'utf8')
    );
    assert.equal(sessionData.progress.percent, 100);
    assert.equal(sessionData.progress.status, 'COMPLETED');
    assert.equal(sessionData.status, 'COMPLETED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test('processHookEvent - Happy Path: injects one-time [Solony Git Notice] on next PreInvocation turn after worktree pruning and clears worktreePrunedNoticePending', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-pruned-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Main\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    initWorkspace(tmpDir, {
      workspaceId: 'solony-repo',
      name: 'Solony Repo',
      description: 'Test repo',
      roadmap: [{ id: 'R7', title: 'Git management', status: 'IN_PROGRESS' }]
    });

    const wt = ensureRoadmapWorktree(tmpDir, 'R7', 'Worktree Prune Notice');
    fs.writeFileSync(path.join(wt.worktreePath, 'work.txt'), 'done\n', 'utf8');
    execFileSync('git', ['add', 'work.txt'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat(r7): work'], { cwd: wt.worktreePath, stdio: 'ignore' });

    const convId = 'conv-pruned-notice-1';
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', `${convId}.json`);
    fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
    fs.writeFileSync(sessionFile, JSON.stringify({
      conversationId: convId,
      tier: 'ATOMIC',
      roadmapItemId: 'R7',
      title: 'Worktree Prune Notice',
      workspaceRoot: tmpDir.replace(/\\/g, '/'),
      worktreePath: wt.worktreePath,
      isLinkedWorktree: true,
      git: wt.git
    }, null, 2), 'utf8');

    // Merge and prune worktree
    execFileSync('git', ['merge', wt.branchName], { cwd: tmpDir, stdio: 'ignore' });
    const cleaned = cleanupSessionWorktree(tmpDir, convId);
    assert.equal(cleaned.session.worktreePrunedNoticePending, true);

    // Next PreInvocation turn should inject [Solony Git Notice] and clear worktreePrunedNoticePending
    const firstTurn = processHookEvent('PreInvocation', {
      conversationId: convId,
      workspacePaths: [tmpDir]
    });
    const injectedMsg1 = firstTurn.injectSteps[0].systemMessage.systemMessage;
    assert.match(injectedMsg1, /\[Solony Git Notice\]/);
    assert.match(injectedMsg1, /feat\/r7-worktree-prune-notice/);
    assert.match(injectedMsg1, /"main"/);
    assert.doesNotMatch(injectedMsg1, /\[Solony Worktree Isolation\]/);

    const afterFirstTurn = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterFirstTurn.worktreePrunedNoticePending, false);
    assert.equal(afterFirstTurn.git.branch, 'main');
    assert.equal(afterFirstTurn.git.worktreeCleaned, true);

    // Stop event should preserve worktreeCleaned: true and cleanedBranch on main
    processHookEvent('Stop', {
      conversationId: convId,
      workspacePaths: [tmpDir]
    });
    const afterStop = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterStop.git.branch, 'main');
    assert.equal(afterStop.git.worktreeCleaned, true);
    assert.equal(afterStop.git.cleanedBranch, 'feat/r7-worktree-prune-notice');
    assert.equal(afterStop.worktreePrunedNoticePending, false);

    // Subsequent PreInvocation turn should NOT re-inject [Solony Git Notice]
    const secondTurn = processHookEvent('PreInvocation', {
      conversationId: convId,
      workspacePaths: [tmpDir]
    });
    // R8.1: repeat turns carry no persistent system message at all, only the ephemeral reminder
    const secondTurnSystem = (secondTurn.injectSteps || []).filter((s) => s.systemMessage).map((s) => s.systemMessage.systemMessage);
    assert.equal(secondTurnSystem.some((m) => /\[Solony Git Notice\]/.test(m)), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('processHookEvent - Failure Path 1: empty eventName throws TypeError', () => {
  assert.throws(() => processHookEvent('', {}), {
    name: 'TypeError',
    message: /CRITICAL: eventName must be a non-empty string\./
  });
});

test('processHookEvent - Failure Path 2: null payload throws TypeError', () => {
  assert.throws(() => processHookEvent('Stop', null), {
    name: 'TypeError',
    message: /CRITICAL: payload must be a non-null object\./
  });
});

/**
 * Seeds a Solony workspace with one session file and returns helpers to read/patch it.
 * Sessions carry no title/roadmapItemId so no real `.pbtxt` annotation is written.
 */
function seedHookWorkspace(sessionRecord) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-r8-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
  initWorkspace(tmpDir, { workspaceId: 'r8-ws', name: 'R8 WS', description: 'Hook de-pollution' });
  const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });
  const file = path.join(sessionsDir, `${sessionRecord.conversationId}.json`);
  fs.writeFileSync(file, JSON.stringify(sessionRecord, null, 2), 'utf8');
  return {
    tmpDir,
    read: () => JSON.parse(fs.readFileSync(file, 'utf8')),
    patch: (fields) => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...fields }, null, 2), 'utf8')
  };
}

const systemMessagesOf = (res) => (res.injectSteps || []).filter((s) => s.systemMessage).map((s) => s.systemMessage.systemMessage);
const ephemeralOf = (res) => (res.injectSteps || []).filter((s) => typeof s.ephemeralMessage === 'string').map((s) => s.ephemeralMessage);

test('PreInvocation (R8.1) - Happy Path: SCRATCH stays silent, promotion injects context once, repeats send only the ephemeral reminder', () => {
  const convId = 'conv-r8-promote';
  const ws = seedHookWorkspace({
    conversationId: convId,
    tier: 'SCRATCH',
    isWorking: false,
    lastEvent: 'Stop',
    git: { branch: 'main', uncommittedFiles: 0 },
    updatedAt: new Date(Date.now() - 600_000).toISOString()
  });
  const payload = { conversationId: convId, workspacePaths: [ws.tmpDir] };
  try {
    // SCRATCH: no injections at all, heartbeat recorded
    assert.deepEqual(processHookEvent('PreInvocation', payload), {});
    assert.equal(ws.read().isWorking, true);

    // Promote SCRATCH -> ATOMIC (as /api/elevate would; no title/roadmapItemId so no real .pbtxt is written)
    ws.patch({ tier: 'ATOMIC', issue: '#82', isLinkedWorktree: true, worktreePath: 'C:/wt/r8', git: { branch: 'feat/r8' } });
    const first = processHookEvent('PreInvocation', payload);
    const firstSys = systemMessagesOf(first);
    assert.equal(firstSys.length, 1);
    assert.match(firstSys[0], /\[Solony Active Project Context\]/);
    assert.match(firstSys[0], /Issue: #82/);
    assert.match(firstSys[0], /\[Solony Worktree Isolation\].*C:\/wt\/r8.*feat\/r8/);
    assert.deepEqual(ephemeralOf(first), [CHECKPOINT_RULE_MESSAGE]);
    const afterFirst = ws.read();
    assert.equal(afterFirst.injectedContextKey, 'ATOMIC||C:/wt/r8');

    // Subsequent tool steps: no persistent message, no rewrite within the heartbeat window
    for (let i = 0; i < 5; i += 1) {
      const repeat = processHookEvent('PreInvocation', payload);
      assert.equal(systemMessagesOf(repeat).length, 0);
      assert.deepEqual(ephemeralOf(repeat), [CHECKPOINT_RULE_MESSAGE]);
    }
    assert.equal(ws.read().updatedAt, afterFirst.updatedAt);

    // Worktree reassignment changes the key -> exactly one new injection
    ws.patch({ worktreePath: 'C:/wt/r8-v2' });
    assert.equal(systemMessagesOf(processHookEvent('PreInvocation', payload)).length, 1);
    assert.equal(systemMessagesOf(processHookEvent('PreInvocation', payload)).length, 0);

    // Demote then re-promote with identical assignment -> context injected again
    ws.patch({ tier: 'SCRATCH_LOCKED' });
    assert.deepEqual(processHookEvent('PreInvocation', payload), {});
    assert.equal(ws.read().injectedContextKey, undefined);
    ws.patch({ tier: 'ATOMIC' });
    assert.equal(systemMessagesOf(processHookEvent('PreInvocation', payload)).length, 1);
  } finally {
    fs.rmSync(ws.tmpDir, { recursive: true, force: true });
  }
});

test('buildSessionContextKey - Happy Path & Failure Paths: keys on tier, milestone, and linked worktree only', () => {
  assert.equal(buildSessionContextKey({ tier: 'ATOMIC', roadmapItemId: 'R8', isLinkedWorktree: true, worktreePath: 'C:/wt' }), 'ATOMIC|R8|C:/wt');
  assert.equal(buildSessionContextKey({ tier: 'ATOMIC', roadmapItemId: 'R8', isLinkedWorktree: false, worktreePath: 'C:/repo' }), 'ATOMIC|R8|');
  assert.throws(() => buildSessionContextKey(null), { name: 'TypeError', message: /CRITICAL: session must be a non-null object\./ });
  assert.throws(() => buildSessionContextKey({ roadmapItemId: 'R8' }), { name: 'TypeError', message: /CRITICAL: session\.tier must be a non-empty string\./ });
});

test('buildActiveProjectContextMessage - Happy Path & Failure Paths: renders assignment and validates inputs', () => {
  const msg = buildActiveProjectContextMessage({ conversationId: 'conv-1', title: 'Monitoring', roadmapItemId: 'R8', issue: '#4' }, 'C:/repo');
  assert.match(msg, /- Title: Monitoring/);
  assert.match(msg, /Roadmap Milestone: R8 \| Issue: #4/);
  assert.match(msg, /C:\/repo\/\.solony\/sessions\/conv-1\.json/);
  assert.match(msg, /solony_set_progress/);
  assert.match(msg, /10–20%.*completed sub-step/);
  assert.doesNotMatch(msg, /Worktree Isolation/);
  assert.throws(() => buildActiveProjectContextMessage({ conversationId: '' }, 'C:/repo'), { name: 'TypeError', message: /CRITICAL: session\.conversationId must be a non-empty string\./ });
  assert.throws(() => buildActiveProjectContextMessage({ conversationId: 'conv-1' }, ''), { name: 'TypeError', message: /CRITICAL: canonicalRoot must be a non-empty string\./ });
});

test('buildPrunedWorktreeNotice - Happy Path & Failure Paths: names cleaned branch and canonical root, validates inputs', () => {
  const msg = buildPrunedWorktreeNotice({ cleanedBranch: 'feat/r7-x', cleanedWorktreePath: 'C:/repo/.solony/worktrees/r7-x', git: { branch: 'main' } }, 'C:/repo');
  assert.match(msg, /\[Solony Git Notice\]/);
  assert.match(msg, /"feat\/r7-x"/);
  assert.match(msg, /canonical root \("C:\/repo"\)/);
  assert.throws(() => buildPrunedWorktreeNotice(null, 'C:/repo'), { name: 'TypeError', message: /CRITICAL: session must be a non-null object\./ });
  assert.throws(() => buildPrunedWorktreeNotice({}, '  '), { name: 'TypeError', message: /CRITICAL: canonicalRoot must be a non-empty string\./ });
});

test('processHookEvent - Subagent Exemption: child subagents receive zero injections and create no session files across all lifecycle events', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-subagent-hook-ws-'));
  const subBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-subagent-brain-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    initWorkspace(tmpDir, {
      workspaceId: 'subagent-exempt-ws',
      name: 'Subagent Exemption WS',
      description: 'Testing subagent hook isolation',
      roadmap: [{ id: 'R1', title: 'Test Feature', status: 'IN_PROGRESS' }]
    });

    // Simulate Antigravity pre-startup message written by invoke_subagent before SessionStart
    const messagesDir = path.join(subBrain, '.system_generated', 'messages');
    fs.mkdirSync(messagesDir, { recursive: true });
    fs.writeFileSync(
      path.join(messagesDir, 'initial-prompt.json'),
      JSON.stringify({
        id: 'msg-sub-1',
        sender: 'parent-orchestrator-conv',
        recipient: 'child-worker-conv',
        renderDetails: { messageTitle: 'Message from Parent Agent' },
        sourceMetadata: {
          tool: {
            conversationId: 'parent-orchestrator-conv',
            toolCall: { name: 'invoke_subagent' }
          }
        }
      }),
      'utf8'
    );

    const childConvId = 'child-worker-conv';
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', `${childConvId}.json`);

    // 1. SessionStart on subagent: must return empty object (ZERO injectSteps, no Workspace Context)
    const startRes = processHookEvent('SessionStart', {
      conversationId: childConvId,
      workspacePaths: [tmpDir],
      artifactDirectoryPath: subBrain
    });
    assert.deepEqual(startRes, {});
    assert.equal(fs.existsSync(sessionFile), false);

    // 2. PreInvocation on subagent: must return empty object (ZERO injectSteps, no Checkpoint Rule)
    const preRes = processHookEvent('PreInvocation', {
      conversationId: childConvId,
      workspacePaths: [tmpDir],
      artifactDirectoryPath: subBrain
    });
    assert.deepEqual(preRes, {});
    assert.equal(fs.existsSync(sessionFile), false);

    // 3. Stop on subagent: must return empty object and never create session file on the board
    const stopRes = processHookEvent('Stop', {
      conversationId: childConvId,
      workspacePaths: [tmpDir],
      artifactDirectoryPath: subBrain
    });
    assert.deepEqual(stopRes, {});
    assert.equal(fs.existsSync(sessionFile), false);

    // 4. Payload-level flags (isSubagent or parentConversationId) also immediately exempt
    const directPayload1 = processHookEvent('SessionStart', {
      conversationId: 'sub-direct-flag',
      workspacePaths: [tmpDir],
      isSubagent: true
    });
    assert.deepEqual(directPayload1, {});

    const directPayload2 = processHookEvent('PreInvocation', {
      conversationId: 'sub-direct-parent',
      workspacePaths: [tmpDir],
      parentConversationId: 'parent-123'
    });
    assert.deepEqual(directPayload2, {});
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(subBrain, { recursive: true, force: true });
  }
});

test('buildActiveProjectContextMessage (R13) - Happy Path & Failure Paths: formats Issue vs Issues and validates inputs', () => {
  const single = buildActiveProjectContextMessage(
    { conversationId: 'conv-1', title: 'Single', issue: '#4' },
    'C:/repo'
  );
  assert.match(single, /- Issue: #4\b/);

  const multi = buildActiveProjectContextMessage(
    { conversationId: 'conv-2', title: 'Multi', issue: '#33', issues: ['#35', '#33', '#34'] },
    'C:/repo'
  );
  assert.match(multi, /- Issues: #33, #34, #35/);

  const cleared = buildActiveProjectContextMessage(
    { conversationId: 'conv-3', title: 'Cleared', issue: null, issues: [], issuesExplicit: true },
    'C:/repo'
  );
  assert.doesNotMatch(cleared, /Issue/);

  assert.throws(() => buildActiveProjectContextMessage(null, 'C:/repo'), {
    name: 'TypeError',
    message: /CRITICAL: session must be a non-null object\./
  });
  assert.throws(() => buildActiveProjectContextMessage({ conversationId: '' }, 'C:/repo'), {
    name: 'TypeError',
    message: /CRITICAL: session\.conversationId must be a non-empty string\./
  });
  assert.throws(() => buildActiveProjectContextMessage({ conversationId: 'c1' }, ''), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
});

test('processHookEvent (R13) - Happy Path & Failure Paths: Stop preserves multi-issue annotationTitle without duplication and validates events', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-multi-'));
  const convId = `r13-hook-${Date.now()}`;
  const pbtxtPath = path.join(os.homedir(), '.gemini', 'antigravity', 'annotations', `${convId}.pbtxt`);
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    initWorkspace(tmpDir, { workspaceId: 'hook-multi', name: 'Hook Multi', description: 'Hook multi-issue test', type: 'web' });

    fs.mkdirSync(path.dirname(pbtxtPath), { recursive: true });
    fs.writeFileSync(pbtxtPath, 'title: "[R10][#33][#34] Card & Footer Polish"\npinned: true\n', 'utf8');

    const sessionFile = path.join(tmpDir, '.solony', 'sessions', `${convId}.json`);
    fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: convId,
        workspaceRoot: tmpDir,
        tier: 'ATOMIC',
        roadmapItemId: 'R10',
        title: '[R10][#33][#34] Card & Footer Polish',
        issue: '#33',
        git: { branch: 'main', uncommittedFiles: 0 }
      }),
      'utf8'
    );

    processHookEvent('Stop', {
      conversationId: convId,
      workspacePaths: [tmpDir]
    });

    const afterStop = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterStop.issue, '#33');
    assert.deepEqual(afterStop.issues, ['#33', '#34']);
    assert.equal(afterStop.annotationTitle, '[R10][#33][#34] Card & Footer Polish');

    processHookEvent('SessionStart', {
      conversationId: convId,
      workspacePaths: [tmpDir]
    });

    const syncedPbtxt = fs.readFileSync(pbtxtPath, 'utf8');
    assert.match(syncedPbtxt, /title:\s*"\[R10\]\[#33\]\[#34\] Card & Footer Polish"/);
    assert.doesNotMatch(syncedPbtxt, /\[#33\]\[#34\]\s*\[#33\]/);

    assert.throws(() => processHookEvent('', { conversationId: convId }), {
      name: 'TypeError',
      message: /CRITICAL:/
    });
    assert.throws(() => processHookEvent('Stop', null), {
      name: 'TypeError',
      message: /CRITICAL:/
    });
  } finally {
    if (fs.existsSync(pbtxtPath)) fs.rmSync(pbtxtPath, { force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('R19 (#49) buildActiveProjectContextMessage & Stop hook - Happy Path & Failure Paths: preserves non-empty issues when issuesExplicit is true', () => {
  const ctxNonEmpty = buildActiveProjectContextMessage(
    { conversationId: 'conv-r19-1', title: 'R19', issue: null, issues: ['#8', '#1'], issuesExplicit: true },
    'C:/repo'
  );
  assert.match(ctxNonEmpty, /- Issues: #1, #8/);

  const ctxEmpty = buildActiveProjectContextMessage(
    { conversationId: 'conv-r19-2', title: 'R19 Cleared', issue: null, issues: [], issuesExplicit: true },
    'C:/repo'
  );
  assert.doesNotMatch(ctxEmpty, /Issue/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-r19-'));
  const convId = `r19-hook-${Date.now()}`;
  const pbtxtPath = path.join(os.homedir(), '.gemini', 'antigravity', 'annotations', `${convId}.pbtxt`);
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    initWorkspace(tmpDir, { workspaceId: 'hook-r19', name: 'Hook R19', description: 'Hook R19 test', type: 'web' });

    const sessionFile = path.join(tmpDir, '.solony', 'sessions', `${convId}.json`);
    fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: convId,
        workspaceRoot: tmpDir,
        tier: 'ATOMIC',
        roadmapItemId: 'R1',
        title: 'Fix Persistence',
        issue: null,
        issues: ['#1', '#8'],
        issuesExplicit: true,
        git: { branch: 'main', uncommittedFiles: 0 }
      }),
      'utf8'
    );

    processHookEvent('Stop', {
      conversationId: convId,
      workspacePaths: [tmpDir]
    });

    const afterStop = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterStop.issue, '#1');
    assert.deepEqual(afterStop.issues, ['#1', '#8']);
    assert.equal(afterStop.issuesExplicit, false);
  } finally {
    if (fs.existsSync(pbtxtPath)) fs.rmSync(pbtxtPath, { force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('R47 (#86) PreInvocation & Stop hooks: preserves newer AGENT_MCP progress on Stop, protects mid-turn WAITING_FOR_USER, clears stale WAITING_FOR_USER on next USER_INPUT, and propagates grandchild subagent heartbeats cleanly', async () => {
  const { clearBrainInspectorCache } = await import('../src/core/brain-inspector.mjs');
  clearBrainInspectorCache();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-r47-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-brain-r47-'));
  const convId = 'conv-r47-orch';
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    initWorkspace(tmpDir, { workspaceId: 'hook-r47', name: 'Hook R47', description: '' });

    const logsDir = path.join(brainDir, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const transcriptFile = path.join(logsDir, 'transcript.jsonl');
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', `${convId}.json`);
    fs.mkdirSync(path.dirname(sessionFile), { recursive: true });

    const t1 = Date.now() - 1800_000; // 30m ago: old AGENT_ESTIMATE WAITING_FOR_USER
    const t2 = Date.now() - 600_000;  // 10m ago: AGENT_MCP WAITING_FOR_USER
    const t3 = Date.now() - 60_000;   // 1m ago: USER_INPUT resuming work
    const t4 = Date.now() - 50_000;   // 50s ago: AGENT_MCP IN_PROGRESS

    // 1. Mid-turn PreInvocation right after solony_set_progress(WAITING_FOR_USER) must NOT clobber WAITING_FOR_USER
    fs.writeFileSync(
      transcriptFile,
      [
        JSON.stringify({ type: 'USER_INPUT', created_at: new Date(t1 - 5_000).toISOString(), content: '<USER_REQUEST>Start</USER_REQUEST>' }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: new Date(t1).toISOString(), content: '[Solony Progress: 28% | WAITING_FOR_USER — Old text tag.]', tool_calls: [] })
      ].join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: convId,
        workspaceRoot: tmpDir,
        tier: 'ATOMIC',
        isWorking: true,
        lastEvent: 'PreInvocation',
        status: 'WAITING_FOR_USER',
        progress: { percent: 30, status: 'WAITING_FOR_USER', reason: 'Awaiting review', source: 'AGENT_MCP', updatedAtMs: t2 },
        git: { branch: 'main', uncommittedFiles: 0 },
        updatedAt: new Date(t2).toISOString()
      }),
      'utf8'
    );

    processHookEvent('PreInvocation', {
      conversationId: convId,
      workspacePaths: [tmpDir],
      artifactDirectoryPath: brainDir
    });
    const afterMidTurnPre = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterMidTurnPre.progress.status, 'WAITING_FOR_USER', 'mid-turn PreInvocation must preserve newly set AGENT_MCP WAITING_FOR_USER');

    // 2. Next turn USER_INPUT (t3 > t2) triggers PreInvocation -> clears stale WAITING_FOR_USER to IN_PROGRESS
    fs.appendFileSync(
      transcriptFile,
      JSON.stringify({ type: 'USER_INPUT', created_at: new Date(t3).toISOString(), content: '<USER_REQUEST>ok, go ahead</USER_REQUEST>' }) + '\n',
      'utf8'
    );
    clearBrainInspectorCache();
    processHookEvent('PreInvocation', {
      conversationId: convId,
      workspacePaths: [tmpDir],
      artifactDirectoryPath: brainDir
    });
    const afterResumePre = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterResumePre.status, 'IN_PROGRESS');
    assert.equal(afterResumePre.progress.status, 'IN_PROGRESS');

    // 3. Agent sets AGENT_MCP (33%, IN_PROGRESS at t4) and finishes turn without text tag -> Stop hook must NOT overwrite with old 28% WAITING_FOR_USER text tag!
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        ...afterResumePre,
        status: 'IN_PROGRESS',
        progress: { percent: 33, status: 'IN_PROGRESS', reason: 'Running Stage 3', source: 'AGENT_MCP', updatedAtMs: t4 }
      }),
      'utf8'
    );
    fs.appendFileSync(
      transcriptFile,
      JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: new Date(t4 + 1_000).toISOString(), content: 'Stage 3 running via subagents.', tool_calls: [] }) + '\n',
      'utf8'
    );
    clearBrainInspectorCache();
    processHookEvent('Stop', {
      conversationId: convId,
      workspacePaths: [tmpDir],
      artifactDirectoryPath: brainDir
    });
    const afterStop = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterStop.progress.percent, 33);
    assert.equal(afterStop.progress.status, 'IN_PROGRESS');
    assert.equal(afterStop.progress.source, 'AGENT_MCP');
    assert.equal(afterStop.status, 'IN_PROGRESS');

    // 4. Child subagent PreInvocation refreshes root parent heartbeat without creating phantom subagent session file
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        ...afterStop,
        isWorking: false,
        updatedAt: new Date(Date.now() - 120_000).toISOString()
      }),
      'utf8'
    );
    processHookEvent('PreInvocation', {
      conversationId: 'subagent-leaf-99',
      parentConversationId: convId,
      workspacePaths: [tmpDir]
    });
    const afterChildHeartbeat = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterChildHeartbeat.isWorking, true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.solony', 'sessions', 'subagent-leaf-99.json')), false);
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test('processHookEvent SessionStart (#113) - Happy Path: surfaces Linear binding and duplicate-free sync rule when configured', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-linear-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    initWorkspace(tmpDir, {
      workspaceId: 'linear-ws',
      name: 'Linear WS',
      description: 'Synced workspace',
      linear: { team: 'ENG', project: 'Solony', githubSync: true }
    });

    const resSynced = processHookEvent('SessionStart', {
      conversationId: 'conv-linear-1',
      workspacePaths: [tmpDir]
    });
    const msgSynced = resSynced.injectSteps[0].systemMessage.systemMessage;
    assert.match(msgSynced, /Linear Binding: Team: ENG \| Project: Solony \| GitHub Sync: ENABLED/);
    assert.match(msgSynced, /Linear \+ GitHub Sync Rule:/);
    assert.match(msgSynced, /solony_get_workspace_config/);

    initWorkspace(tmpDir, {
      workspaceId: 'linear-ws',
      name: 'Linear WS',
      description: 'Unsynced workspace',
      linear: { team: 'ENG', project: 'Solony', githubSync: false }
    });
    const resUnsynced = processHookEvent('SessionStart', {
      conversationId: 'conv-linear-2',
      workspacePaths: [tmpDir]
    });
    const msgUnsynced = resUnsynced.injectSteps[0].systemMessage.systemMessage;
    assert.match(msgUnsynced, /Linear Binding: Team: ENG \| Project: Solony \| GitHub Sync: DISABLED/);
    assert.doesNotMatch(msgUnsynced, /Linear \+ GitHub Sync Rule:/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
