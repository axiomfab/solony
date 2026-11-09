import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  formatWorkerSessionTitle,
  prepareWorkerLaunch,
  syncAnnotationTitle
} from '../src/core/worker-launcher.mjs';

test('formatWorkerSessionTitle - Happy Path: formats milestone, sub-milestone, issue and cluster titles', () => {
  // Milestone title formatting
  const title1 = formatWorkerSessionTitle({
    title: 'Worker session launch & naming improvements',
    roadmapItemId: 'R5'
  });
  assert.equal(title1, '[R5] Worker session launch & naming improvements');

  // Sub-milestone title formatting
  const titleSub = formatWorkerSessionTitle({
    title: 'Meaningful worker session naming in the AGY sidebar',
    roadmapItemId: 'R5.1'
  });
  assert.equal(titleSub, '[R5.1] Meaningful worker session naming in the AGY sidebar');

  // Issue + Milestone combined
  const titleIssue = formatWorkerSessionTitle({
    title: 'Crash on corrupted pbtxt',
    roadmapItemId: 'R3',
    issue: '42'
  });
  assert.equal(titleIssue, '[R3][#42] Crash on corrupted pbtxt');

  // Strips prompt prefixes and duplicate bracket tags
  const titlePromptCleaned = formatWorkerSessionTitle({
    title: 'Start an Atomic Project addressing Roadmap Milestone [R5] Worker session launch & naming improvements.',
    roadmapItemId: 'R5'
  });
  assert.equal(titlePromptCleaned, '[R5] Worker session launch & naming improvements.');

  // Standalone cluster title
  const titleCluster = formatWorkerSessionTitle({
    title: 'TSL water shader port',
    clusterTitle: 'webgpu'
  });
  assert.equal(titleCluster, '[webgpu] TSL water shader port');

  // Length capping with ellipsis
  const titleTruncated = formatWorkerSessionTitle({
    title: 'A very long title describing intricate engineering work that exceeds eighty characters easily',
    roadmapItemId: 'R1.1',
    maxLen: 40
  });
  assert.ok(titleTruncated.length <= 40);
  assert.ok(titleTruncated.startsWith('[R1.1]'));
  assert.ok(titleTruncated.endsWith('…'));
});

test('formatWorkerSessionTitle - Failure Path 1: invalid params argument throws TypeError', () => {
  assert.throws(() => formatWorkerSessionTitle(null), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null object\./
  });
  assert.throws(() => formatWorkerSessionTitle(123), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null object\./
  });
});

test('formatWorkerSessionTitle - Failure Path 2: missing or invalid title throws TypeError', () => {
  assert.throws(() => formatWorkerSessionTitle({ title: '' }), {
    name: 'TypeError',
    message: /CRITICAL: params\.title must be a non-empty string\./
  });
  assert.throws(() => formatWorkerSessionTitle({ title: '   ' }), {
    name: 'TypeError',
    message: /CRITICAL: params\.title must be a non-empty string\./
  });
  assert.throws(() => formatWorkerSessionTitle({ title: 456 }), {
    name: 'TypeError',
    message: /CRITICAL: params\.title must be a non-empty string\./
  });
});

test('syncAnnotationTitle - Happy Path: creates new pbtxt and updates existing while preserving metadata', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-annot-test-'));
  try {
    const convId = 'test-conv-1234';

    // 1. Initial creation
    const res1 = syncAnnotationTitle(convId, '[R5] Meaningful title', tmpDir);
    assert.equal(res1.annotationTitle, '[R5] Meaningful title');
    assert.ok(existsSync(res1.pbtxtPath));

    const content1 = readFileSync(res1.pbtxtPath, 'utf8');
    assert.match(content1, /title:"\[R5\] Meaningful title"/);
    assert.match(content1, /last_user_view_time:/);

    // 2. Existing file with pinned and archived flags
    const existingWithFlags = `title:"Old Title" pinned:true archived:false last_user_view_time:{seconds:12345 nanos:0}\n`;
    writeFileSync(res1.pbtxtPath, existingWithFlags, 'utf8');

    const res2 = syncAnnotationTitle(convId, '[R5.1] Updated Meaningful Title', tmpDir);
    assert.equal(res2.annotationTitle, '[R5.1] Updated Meaningful Title');

    const content2 = readFileSync(res2.pbtxtPath, 'utf8');
    assert.match(content2, /title:"\[R5\.1\] Updated Meaningful Title"/);
    assert.match(content2, /pinned:true/);
    assert.match(content2, /archived:false/);
    assert.doesNotMatch(content2, /Old Title/);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('syncAnnotationTitle - Failure Path 1: invalid conversationId throws TypeError', () => {
  assert.throws(() => syncAnnotationTitle('', '[R5] Title'), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });
  assert.throws(() => syncAnnotationTitle(null, '[R5] Title'), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });
});

test('syncAnnotationTitle - Failure Path 2: invalid formattedTitle throws TypeError', () => {
  assert.throws(() => syncAnnotationTitle('conv-1', ''), {
    name: 'TypeError',
    message: /CRITICAL: formattedTitle must be a non-empty string\./
  });
  assert.throws(() => syncAnnotationTitle('conv-1', null), {
    name: 'TypeError',
    message: /CRITICAL: formattedTitle must be a non-empty string\./
  });
});

test('prepareWorkerLaunch - Happy Path: prepares configurable launch with modes, models, and worktrees', () => {
  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-repo-test-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpRepo, stdio: 'ignore' });
    writeFileSync(join(tmpRepo, 'README.md'), '# Test Repo\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpRepo, stdio: 'ignore' });

    // 1. Plan mode with isolated worktree
    const launchPlan = prepareWorkerLaunch(tmpRepo, {
      milestoneId: 'R5.1',
      title: 'Meaningful worker session naming in the AGY sidebar',
      executionMode: 'plan',
      model: 'gemini-2.5-pro',
      branchStrategy: 'isolated_worktree',
      customInstructions: 'Ensure zero regressions.'
    });

    assert.equal(launchPlan.formattedTitle, '[R5.1] Meaningful worker session naming in the AGY sidebar');
    assert.ok(launchPlan.prompt.startsWith('/plan Start an Atomic Project addressing Roadmap Milestone [R5.1]'));
    assert.match(launchPlan.prompt, /\[Execution Model Preference: gemini-2\.5-pro\]/);
    assert.match(launchPlan.prompt, /\[Worktree Isolation:/);
    assert.match(launchPlan.prompt, /Ensure zero regressions\./);
    assert.equal(launchPlan.worktree.isLinkedWorktree, true);
    assert.ok(existsSync(launchPlan.worktree.worktreePath));

    // 2. Goal mode on current branch
    const launchGoal = prepareWorkerLaunch(tmpRepo, {
      title: 'Quick maintenance fix',
      executionMode: 'goal',
      branchStrategy: 'current_branch'
    });
    assert.equal(launchGoal.formattedTitle, 'Quick maintenance fix');
    assert.ok(launchGoal.prompt.startsWith('/goal Start an Atomic Project addressing Quick maintenance fix.'));
    assert.equal(launchGoal.worktree.isLinkedWorktree, false);
    assert.equal(launchGoal.worktree.branchName, 'main');
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('prepareWorkerLaunch - Failure Path 1: missing canonicalRoot or non-existent path throws Error', () => {
  assert.throws(() => prepareWorkerLaunch('', { title: 'Test' }), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => prepareWorkerLaunch('C:/non/existent/path/12345', { title: 'Test' }), {
    name: 'Error',
    message: /CRITICAL: canonicalRoot does not exist/
  });
});

test('prepareWorkerLaunch - Failure Path 2: invalid executionMode, model, or missing customBranch throws TypeError', () => {
  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-repo-test-'));
  try {
    assert.throws(() => prepareWorkerLaunch(tmpRepo, { title: 'Test', executionMode: 'unknown_mode' }), {
      name: 'TypeError',
      message: /CRITICAL: executionMode must be one of/
    });
    assert.throws(() => prepareWorkerLaunch(tmpRepo, { title: 'Test', model: 'invalid_model' }), {
      name: 'TypeError',
      message: /CRITICAL: model must be one of/
    });
    assert.throws(() => prepareWorkerLaunch(tmpRepo, { title: 'Test', branchStrategy: 'custom_branch' }), {
      name: 'TypeError',
      message: /CRITICAL: customBranch is required when branchStrategy is "custom_branch"\./
    });
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});
