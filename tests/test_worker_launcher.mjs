import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  extractSessionSummaryFromBrain,
  clearBrainInspectorCache
} from '../src/core/brain-inspector.mjs';
import {
  writeScratchSession,
  updateSessionInline,
  MERGE_CONFLICT_RESOLVING_MESSAGE,
  MERGE_CONFLICT_RESOLVED_WRAPUP_MESSAGE,
  isSessionResolvingMergeConflict,
  buildMergeConflictAutoTriggerKey,
  canAutoTriggerMergeConflictResolution,
  markSessionResolvingMergeConflict,
  clearSessionResolvingMergeConflict
} from '../src/core/session-manager.mjs';
import { initWorkspace } from '../src/core/initializers.mjs';
import { getWorkspaceBoardState } from '../src/core/portfolio-aggregator.mjs';
import { setSessionProgress } from '../src/core/session-mutations.mjs';
import { processHookEvent } from '../hooks/solony-hook.mjs';
import {
  DEFAULT_AGY_MODELS,
  MERGE_CONFLICT_RESOLVED_MARKER,
  clearModelCatalogCache,
  clearCachedAgentApiProjectId,
  getCachedAgentApiProjectId,
  discoverAvailableModels,
  buildConflictResolutionPrompt,
  buildDirtyWorktreeCommitPrompt,
  extractAgentApiErrorMessage,
  extractPromptExecutionModel,
  executeAgentApiNewConversation,
  executeAgentApiNewConversationAsync,
  executeAgentApiSendMessage,
  executeAgentApiSendMessageAsync,
  executeAgentApiGetConversationMetadataAsync,
  dispatchMergeConflictResolutionAsync,
  buildLaunchRequestSignature,
  createPreparedLaunchRegistry,
  formatModelDisplayLabel,
  formatWorkerSessionTitle,
  prepareWorkerLaunch,
  prepareWorkerLaunchAsync,
  resolveMilestoneLinkedIssue,
  resolveMilestoneLinkedIssues,
  syncAnnotationTitle
} from '../src/core/worker-launcher.mjs';

test('discoverAvailableModels - Happy Path: discovers models from binary and detects active model from brain logs', () => {
  clearModelCatalogCache();
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-models-test-'));
  try {
    const fakeBin = join(tmpDir, 'fake_ls.exe');
    writeFileSync(fakeBin, 'prefix Gemini 4 Carbon (Medium) mid Gemini 5.2 Ultra (High) mid Gemini 6 Nova (Low) suffix Claude Opus 5.5 (Medium)', 'latin1');

    const convLogDir = join(tmpDir, 'brain', 'conv-1', '.system_generated', 'logs');
    mkdirSync(convLogDir, { recursive: true });
    writeFileSync(
      join(convLogDir, 'transcript.jsonl'),
      JSON.stringify({ content: 'The user changed setting `Model Selection` from Gemini 3.8 Flash (Medium) to Claude Opus 5.5 (Medium).\n' }) + '\n',
      'utf8'
    );

    const res = discoverAvailableModels({ binaryPath: fakeBin, brainDir: join(tmpDir, 'brain') });
    assert.ok(Array.isArray(res.models));
    assert.ok(res.models.length >= DEFAULT_AGY_MODELS.length);
    assert.ok(res.models.some((m) => m.id === 'gemini-4-argon-medium' && m.label === 'Gemini 4 Argon (Medium)'));
    assert.ok(res.models.some((m) => m.id === 'openai/gpt-oss-120b-maas' && m.label === 'GPT-OSS 120B (Medium)'));
    assert.ok(res.models.some((m) => m.id === 'gemini-pro-orchestrator' && m.label === 'Orchestrator (Carbon)'));
    assert.ok(res.models.some((m) => m.id === 'gemini-pro-orchestrator-argon' && m.label === 'Orchestrator (Argon)'));
    assert.ok(res.models.some((m) => m.id === 'gemini-4-hydrogen-xhigh' && m.label === 'Gemini 4 Hydrogen (XHigh)'));
    assert.ok(res.models.some((m) => m.id === 'gemini-4-hydrogen-medium' && m.label === 'Gemini 4 Hydrogen (Medium)'));
    assert.ok(res.models.some((m) => m.id === 'gemini-4-carbon-medium' && m.label === 'Gemini 4 Carbon (Medium)'));
    assert.ok(res.models.some((m) => m.id === 'gemini-5.2-ultra-high' && m.label === 'Gemini 5.2 Ultra (High)'));
    assert.ok(res.models.some((m) => m.id === 'gemini-6-nova-low' && m.label === 'Gemini 6 Nova (Low)'));
    assert.equal(res.activeModelId, 'claude-opus-5-5-medium');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('discoverAvailableModels - Failure Path 1 & 2: invalid options or non-string paths throw TypeError', () => {
  assert.throws(() => discoverAvailableModels(null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a plain object/
  });
  assert.throws(() => discoverAvailableModels([]), {
    name: 'TypeError',
    message: /CRITICAL: options must be a plain object/
  });
  assert.throws(() => discoverAvailableModels({ binaryPath: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.binaryPath must be a string or null\./
  });
  assert.throws(() => discoverAvailableModels({ brainDir: 456 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.brainDir must be a string or null\./
  });
});

test('formatWorkerSessionTitle - Happy Path: formats milestone, sub-milestone, and issue titles', () => {
  const title1 = formatWorkerSessionTitle({
    title: 'Worker session launch & naming improvements',
    roadmapItemId: 'R5'
  });
  assert.equal(title1, '[R5] Worker session launch & naming improvements');

  const titleSub = formatWorkerSessionTitle({
    title: 'Meaningful worker session naming in the AGY sidebar',
    roadmapItemId: 'R5.1'
  });
  assert.equal(titleSub, '[R5.1] Meaningful worker session naming in the AGY sidebar');

  const titleIssue = formatWorkerSessionTitle({
    title: 'Crash on corrupted pbtxt',
    roadmapItemId: 'R3',
    issue: '42'
  });
  assert.equal(titleIssue, '[R3][#42] Crash on corrupted pbtxt');

  const titlePromptCleaned = formatWorkerSessionTitle({
    title: 'Start an Atomic Project addressing Roadmap Milestone [R5] Worker session launch & naming improvements.',
    roadmapItemId: 'R5'
  });
  assert.equal(titlePromptCleaned, '[R5] Worker session launch & naming improvements.');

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
    const res1 = syncAnnotationTitle(convId, '[R5] Meaningful title', tmpDir);
    assert.equal(res1.annotationTitle, '[R5] Meaningful title');
    assert.ok(existsSync(res1.pbtxtPath));

    const content1 = readFileSync(res1.pbtxtPath, 'utf8');
    assert.match(content1, /title:"\[R5\] Meaningful title"/);
    assert.match(content1, /last_user_view_time:/);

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

    const launchPlan = prepareWorkerLaunch(tmpRepo, {
      milestoneId: 'R5.1',
      title: 'Meaningful worker session naming in the AGY sidebar',
      executionMode: 'plan',
      model: 'gemini-4-argon-medium',
      branchStrategy: 'isolated_worktree',
      customInstructions: 'Ensure zero regressions.'
    });

    assert.equal(launchPlan.formattedTitle, '[R5.1] Meaningful worker session naming in the AGY sidebar');
    assert.ok(launchPlan.prompt.startsWith('/plan Start an Atomic Project addressing Roadmap Milestone [R5.1]'));
    assert.match(launchPlan.prompt, /\[Execution Model Preference: gemini-4-argon-medium\]/);
    assert.match(launchPlan.prompt, /\[Worktree Isolation:.*leave merging into main to the user via the Solony UI\]/);
    assert.match(launchPlan.prompt, /\[Solony Progress Reporting:.*solony_set_progress.*10–20%.*100.*COMPLETED.*\]/);
    assert.match(launchPlan.prompt, /completed sub-step/);
    assert.match(launchPlan.prompt, /Ensure zero regressions\./);
    assert.equal(launchPlan.worktree.isLinkedWorktree, true);
    assert.ok(existsSync(launchPlan.worktree.worktreePath));

    const launchGoal = prepareWorkerLaunch(tmpRepo, {
      title: 'Quick maintenance fix',
      executionMode: 'goal',
      model: 'openai/gpt-oss-120b-maas',
      branchStrategy: 'current_branch'
    });
    assert.equal(launchGoal.formattedTitle, 'Quick maintenance fix');
    assert.ok(launchGoal.prompt.startsWith('/goal Start an Atomic Project addressing Quick maintenance fix.'));
    assert.match(launchGoal.prompt, /\[Solony Progress Reporting:.*solony_set_progress.*10–20%.*100.*COMPLETED.*\]/);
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
      message: /CRITICAL: model must be a valid Antigravity model ID or tier/
    });
    assert.throws(() => prepareWorkerLaunch(tmpRepo, { title: 'Test', branchStrategy: 'custom_branch' }), {
      name: 'TypeError',
      message: /CRITICAL: customBranch is required when branchStrategy is "custom_branch"\./
    });
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('executeAgentApiNewConversation - Happy Path: recovers missing project_id on PermissionDenied, syncs pbtxt, and pre-seeds session file', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-exec-conv-'));
  try {
    const annotDir = join(tmpDir, 'annotations');
    const repoDir = join(tmpDir, 'repo');
    mkdirSync(repoDir, { recursive: true });

    const calls = [];
    const mockExec = (file, args, opts) => {
      calls.push({ file, args, projectId: opts.env.ANTIGRAVITY_PROJECT_ID || '' });
      if (calls.length === 1) {
        const err = new Error('Command failed');
        err.stdout = JSON.stringify({
          response: {},
          error: 'failed to start conversation: rpc error: code = PermissionDenied desc = permission_denied: source project_id "proj-recovered-999" does not match target project_id ""'
        });
        throw err;
      }
      return JSON.stringify({
        response: {
          newConversation: {
            prompt: 'Start R7',
            conversationId: 'conv-r7-new'
          }
        }
      });
    };

    const res = executeAgentApiNewConversation({
      message: 'Start R7',
      model: 'gemini-3.8-flash-medium',
      title: '[R7] Git management [#1] [#2]',
      projectId: '',
      annotationsDir: annotDir,
      preparedLaunch: {
        canonicalRoot: repoDir,
        rawTitle: 'Git management [#1] [#2]',
        worktree: { worktreePath: repoDir, branchName: 'feat/r7-git', isLinkedWorktree: true },
        launchConfig: { milestoneId: 'R7' }
      },
      execFn: mockExec
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[1].projectId, 'proj-recovered-999');
    assert.equal(res.response.newConversation.conversationId, 'conv-r7-new');
    assert.ok(existsSync(join(annotDir, 'conv-r7-new.pbtxt')));
    const sessPath = join(repoDir, '.solony', 'sessions', 'conv-r7-new.json');
    assert.ok(existsSync(sessPath));
    const sessRecord = JSON.parse(readFileSync(sessPath, 'utf8'));
    assert.equal(sessRecord.tier, 'ATOMIC');
    assert.equal(sessRecord.roadmapItemId, 'R7');
    assert.equal(sessRecord.isWorking, true);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('executeAgentApiNewConversation - Failure Path 1: invalid options or empty message throws TypeError', () => {
  assert.throws(() => executeAgentApiNewConversation(null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => executeAgentApiNewConversation({ message: '   ' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.message must be a non-empty string\./
  });
});

test('executeAgentApiNewConversation - Failure Path 2: invalid field types or unrecoverable exec error throws', () => {
  assert.throws(() => executeAgentApiNewConversation({ message: 'Hi', model: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.model must be a string or null\./
  });
  assert.throws(() => executeAgentApiNewConversation({ message: 'Hi', execFn: 'not-a-fn' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.execFn must be a function when provided\./
  });
  assert.throws(() => executeAgentApiNewConversation({
    message: 'Hi',
    execFn: () => { throw new Error('CRITICAL: agentapi binary crashed'); }
  }), {
    name: 'Error',
    message: /CRITICAL: agentapi binary crashed/
  });
});

test('discoverAvailableModels (R8.2) - Happy Path & Failure Path: 30s catalog cache until cleared; invalid options still throw', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-models-ttl-'));
  clearModelCatalogCache();
  try {
    const logDir = join(tmpDir, 'brain', 'conv-1', '.system_generated', 'logs');
    mkdirSync(logDir, { recursive: true });
    const writeModel = (label) => writeFileSync(
      join(logDir, 'transcript.jsonl'),
      JSON.stringify({ content: `The user changed setting \`Model Selection\` from None to ${label}.\n` }) + '\n',
      'utf8'
    );
    writeModel('Claude Opus 5.5 (Medium)');
    const opts = { binaryPath: null, brainDir: join(tmpDir, 'brain') };
    assert.equal(discoverAvailableModels(opts).activeModelId, 'claude-opus-5-5-medium');

    // Within the TTL the brain dir is not rescanned
    writeModel('Gemini 3.8 Flash (Medium)');
    const cached = discoverAvailableModels(opts);
    assert.equal(cached.activeModelId, 'claude-opus-5-5-medium');
    cached.models[0].label = 'MUTATED';
    assert.notEqual(discoverAvailableModels(opts).models[0].label, 'MUTATED', 'callers get copies, not the cached objects');

    clearModelCatalogCache();
    assert.equal(discoverAvailableModels(opts).activeModelId, 'gemini-3.8-flash-medium');

    assert.throws(() => discoverAvailableModels({ brainDir: 7 }), { name: 'TypeError', message: /CRITICAL: options\.brainDir must be a string or null\./ });
  } finally {
    clearModelCatalogCache();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('syncAnnotationTitle (R8.3) - Happy Path: identical title is a no-op (no rewrite), changed title is written', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-annot-noop-'));
  try {
    const first = syncAnnotationTitle('conv-noop', '[R8] Monitoring', tmpDir);
    assert.equal(first.changed, true);
    // Make the file read-only content-wise sentinel: an identical sync must not touch it
    const before = readFileSync(first.pbtxtPath, 'utf8') + 'pinned:true\n';
    writeFileSync(first.pbtxtPath, before, 'utf8');
    const same = syncAnnotationTitle('conv-noop', '[R8] Monitoring', tmpDir);
    assert.equal(same.changed, false);
    assert.equal(readFileSync(first.pbtxtPath, 'utf8'), before);

    const renamed = syncAnnotationTitle('conv-noop', '[R8] Monitoring v2', tmpDir);
    assert.equal(renamed.changed, true);
    assert.match(readFileSync(first.pbtxtPath, 'utf8'), /title:"\[R8\] Monitoring v2"/);
    assert.match(readFileSync(first.pbtxtPath, 'utf8'), /pinned:true/);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveMilestoneLinkedIssue & prepareWorkerLaunch (R13 / #12) - Happy Path: inherits milestone linked issue into formattedTitle, launchConfig, and pre-seeded session', () => {
  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-r13-launch-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpRepo, stdio: 'ignore' });
    writeFileSync(join(tmpRepo, 'README.md'), '# R13 Repo\n', 'utf8');
    mkdirSync(join(tmpRepo, '.solony'), { recursive: true });
    writeFileSync(
      join(tmpRepo, '.solony', 'workspace.json'),
      JSON.stringify({ schemaVersion: '0.2.0', workspaceId: 'r13', name: 'R13', enabled: true }),
      'utf8'
    );
    writeFileSync(
      join(tmpRepo, '.solony', 'ROADMAP.md'),
      [
        '# R13 — Workspace Roadmap',
        '',
        '- [ ] **[R13]** Inherit milestone linked issues on worker session launch [#12]',
        '  - [ ] **[R13.1]** Sub-item without direct tag',
        '- [ ] **[R14]** Milestone with sub-item issue',
        '  - [ ] **[R14.1]** Sub-item with direct tag [#99]',
        ''
      ].join('\n'),
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Init R13'], { cwd: tmpRepo, stdio: 'ignore' });

    assert.equal(resolveMilestoneLinkedIssue(tmpRepo, 'R13'), '#12');
    assert.equal(resolveMilestoneLinkedIssue(tmpRepo, 'R13.1'), '#12');
    assert.equal(resolveMilestoneLinkedIssue(tmpRepo, 'R14'), '#99');
    assert.equal(resolveMilestoneLinkedIssue(tmpRepo, 'R14.1'), '#99');
    assert.equal(resolveMilestoneLinkedIssue(tmpRepo, 'R999'), null);
    assert.equal(resolveMilestoneLinkedIssue(tmpRepo, null), null);

    const prep = prepareWorkerLaunch(tmpRepo, {
      milestoneId: 'R13',
      title: 'Inherit milestone linked issues on worker session launch [#12]',
      branchStrategy: 'current_branch'
    });
    assert.equal(prep.formattedTitle, '[R13][#12] Inherit milestone linked issues on worker session launch');
    assert.equal(prep.launchConfig.milestoneId, 'R13');
    assert.equal(prep.launchConfig.issue, '#12');
    assert.doesNotMatch(prep.prompt, /\[#12\]\./);

    const annotDir = join(tmpRepo, 'annotations');
    executeAgentApiNewConversation({
      message: prep.prompt,
      model: 'gemini-4-argon-medium',
      title: prep.formattedTitle,
      annotationsDir: annotDir,
      preparedLaunch: {
        canonicalRoot: tmpRepo,
        rawTitle: 'Inherit milestone linked issues on worker session launch',
        worktree: prep.worktree,
        launchConfig: prep.launchConfig
      },
      execFn: () => JSON.stringify({ conversationId: 'conv-r13-inherited' })
    });

    const sessRecord = JSON.parse(readFileSync(join(tmpRepo, '.solony', 'sessions', 'conv-r13-inherited.json'), 'utf8'));
    assert.equal(sessRecord.roadmapItemId, 'R13');
    assert.equal(sessRecord.issue, '#12');
    assert.equal(sessRecord.annotationTitle, '[R13][#12] Inherit milestone linked issues on worker session launch');
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('resolveMilestoneLinkedIssue & prepareWorkerLaunch (R13 / #12) - Failure Paths 1 & 2: invalid canonicalRoot, milestoneId, or issue types throw', () => {
  assert.throws(() => resolveMilestoneLinkedIssue('', 'R13'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => resolveMilestoneLinkedIssue('C:/nonexistent_r13_root_99999', 'R13'), {
    name: 'Error',
    message: /CRITICAL: canonicalRoot does not exist/
  });
  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-r13-fail-'));
  try {
    assert.throws(() => resolveMilestoneLinkedIssue(tmpRepo, 123), {
      name: 'TypeError',
      message: /CRITICAL: milestoneId must be a string or null when provided\./
    });
    assert.throws(() => prepareWorkerLaunch(tmpRepo, { title: 'Test R13', issue: 42 }), {
      name: 'TypeError',
      message: /CRITICAL: options\.issue must be a string or null when provided\./
    });
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});


test('buildConflictResolutionPrompt - Happy Path: builds actionable merge resolution instructions and unwraps JSON errors', () => {
  const prompt = buildConflictResolutionPrompt(
    {
      conversationId: 'conv-r1-15',
      worktreePath: 'C:/Users/lukas/Desktop/solony/.solony/worktrees/r1-portfolio',
      git: { branch: 'feat/r1-implement-portfolio-prototy' }
    },
    '{"error":"CRITICAL: Merge of \'feat/r1-implement-portfolio-prototy\' into \'main\' failed and was aborted: CONFLICT (content): Merge conflict in sidecars/solony-panel/ui/app.js"}'
  );
  assert.match(prompt, /Merging branch 'feat\/r1-implement-portfolio-prototy' into 'main' failed/);
  assert.match(prompt, /CONFLICT \(content\): Merge conflict in sidecars\/solony-panel\/ui\/app\.js/);
  assert.doesNotMatch(prompt, /^\{"error":/m);
  assert.match(prompt, /git merge main/);
  assert.match(prompt, /npm test/);
  assert.match(prompt, /Do NOT merge into 'main' directly/);
});

test('buildConflictResolutionPrompt - Failure Path 1 & 2: invalid sessionData, errorMessage, or options throw TypeError', () => {
  assert.throws(() => buildConflictResolutionPrompt(null, 'Conflict'), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a non-null plain object\./
  });
  assert.throws(() => buildConflictResolutionPrompt({ conversationId: 'c1' }, '   '), {
    name: 'TypeError',
    message: /CRITICAL: errorMessage must be a non-empty string\./
  });
  assert.throws(() => buildConflictResolutionPrompt({ conversationId: 'c1' }, 'Conflict', null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
});

test('executeAgentApiSendMessage - Happy Path: sends message via agentapi with project_id recovery and marks session working', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-send-msg-'));
  try {
    const sessionsDir = join(tmpDir, '.solony', 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    const sessFile = join(sessionsDir, 'conv-123.json');
    writeFileSync(
      sessFile,
      JSON.stringify({
        conversationId: 'conv-123',
        tier: 'ATOMIC',
        isWorking: false,
        lastEvent: 'Stop'
      }, null, 2),
      'utf8'
    );

    const calls = [];
    const mockExec = (file, args, opts) => {
      calls.push({ file, args, projectId: opts.env.ANTIGRAVITY_PROJECT_ID || '' });
      if (calls.length === 1) {
        const err = new Error('PermissionDenied');
        err.stdout = JSON.stringify({
          error: 'rpc error: code = PermissionDenied desc = source project_id "proj-msg-777" does not match target project_id ""'
        });
        throw err;
      }
      return JSON.stringify({ response: { delivered: true } });
    };

    const res = executeAgentApiSendMessage({
      conversationId: 'conv-123',
      message: 'Please resolve merge conflict',
      projectId: '',
      canonicalRoot: tmpDir,
      execFn: mockExec
    });

    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].args.slice(-3), ['send-message', 'conv-123', 'Please resolve merge conflict']);
    assert.equal(calls[1].projectId, 'proj-msg-777');
    assert.equal(res.response.delivered, true);

    const updatedSess = JSON.parse(readFileSync(sessFile, 'utf8'));
    assert.equal(updatedSess.isWorking, true);
    assert.equal(updatedSess.lastEvent, 'Resolving merge conflict');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('executeAgentApiSendMessage - Failure Path 1 & 2: invalid options, conversationId, or message throws TypeError', () => {
  assert.throws(() => executeAgentApiSendMessage(null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => executeAgentApiSendMessage({ conversationId: '', message: 'hi' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.conversationId must be a non-empty string\./
  });
  assert.throws(() => executeAgentApiSendMessage({ conversationId: 'conv-1', message: '   ' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.message must be a non-empty string\./
  });
});

test('discoverAvailableModels & prepareWorkerLaunch - Happy Path: resolves Orchestrator (Carbon/Argon) brain logs and prepares launch', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-orch-models-'));
  clearModelCatalogCache();
  try {
    const logDir = join(tmpDir, 'brain', 'conv-1', '.system_generated', 'logs');
    mkdirSync(logDir, { recursive: true });
    const writeModel = (label) => writeFileSync(
      join(logDir, 'transcript.jsonl'),
      JSON.stringify({ content: `The user changed setting \`Model Selection\` from Gemini 4 Hydrogen (Medium) to ${label}.\n` }) + '\n',
      'utf8'
    );
    const opts = { binaryPath: null, brainDir: join(tmpDir, 'brain') };

    writeModel('Orchestrator (Carbon)');
    assert.equal(discoverAvailableModels(opts).activeModelId, 'gemini-pro-orchestrator');

    clearModelCatalogCache();
    writeModel('Orchestrator (Argon)');
    assert.equal(discoverAvailableModels(opts).activeModelId, 'gemini-pro-orchestrator-argon');

    const repoDir = join(tmpDir, 'repo');
    mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
    writeFileSync(join(repoDir, 'README.md'), 'init\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });

    const prepCarbon = prepareWorkerLaunch(repoDir, {
      title: 'Test Orchestrator Carbon',
      model: 'gemini-pro-orchestrator',
      branchStrategy: 'current_branch'
    });
    assert.equal(prepCarbon.launchConfig.model, 'gemini-pro-orchestrator');

    const prepArgon = prepareWorkerLaunch(repoDir, {
      title: 'Test Orchestrator Argon',
      model: 'gemini-pro-orchestrator-argon',
      branchStrategy: 'current_branch'
    });
    assert.equal(prepArgon.launchConfig.model, 'gemini-pro-orchestrator-argon');
  } finally {
    clearModelCatalogCache();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildDirtyWorktreeCommitPrompt - Happy Path & Failure Paths', () => {
  const prompt = buildDirtyWorktreeCommitPrompt({
    conversationId: 'conv-dirty-1',
    title: 'Fix dirty worktree',
    worktreePath: 'C:/repo/.solony/worktrees/r9-fix',
    git: { branch: 'feat/r9-fix', modifiedCount: 2, untrackedCount: 1 }
  }, 'Branch feat/r9-fix has 3 uncommitted file(s)');
  assert.match(prompt, /feat\/r9-fix/);
  assert.match(prompt, /C:\/repo\/\.solony\/worktrees\/r9-fix/);
  assert.match(prompt, /Do NOT merge into 'main' directly/i);
  assert.match(prompt, /Stage and commit your completed changes onto 'feat\/r9-fix'/);

  assert.throws(() => buildDirtyWorktreeCommitPrompt(null, 'err'), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a non-null plain object\./
  });
  assert.throws(() => buildDirtyWorktreeCommitPrompt({ git: { branch: 'feat/x' } }, '   '), {
    name: 'TypeError',
    message: /CRITICAL: errorMessage must be a non-empty string\./
  });
});

test('extractAgentApiErrorMessage (R11 / #18) - Happy Path & Failure Paths', () => {
  const cliErr = new Error('Command failed: language_server.exe agentapi new-conversation');
  cliErr.stdout = '{"response":{},"error":"Model gemini-4-argon-medium not found in available models"}';
  assert.equal(extractAgentApiErrorMessage(cliErr), 'Model gemini-4-argon-medium not found in available models');

  const stderrErr = new Error('Command failed');
  stderrErr.stderr = 'warning line\n{"error":"deadline exceeded"}\n';
  assert.equal(extractAgentApiErrorMessage(stderrErr), 'deadline exceeded');

  assert.equal(extractAgentApiErrorMessage('{"error":"plain json string error"}'), 'plain json string error');
  assert.equal(extractAgentApiErrorMessage(new Error('Plain failure')), 'Plain failure');

  assert.throws(() => extractAgentApiErrorMessage(null), {
    name: 'TypeError',
    message: /CRITICAL: err must be a non-null Error, object, or string\./
  });
  assert.throws(() => extractAgentApiErrorMessage(123), {
    name: 'TypeError',
    message: /CRITICAL: err must be a non-null Error, object, or string\./
  });
  assert.throws(() => extractAgentApiErrorMessage('   '), {
    name: 'TypeError',
    message: /CRITICAL: err string must be non-empty\./
  });
  assert.throws(() => extractAgentApiErrorMessage({}), {
    name: 'TypeError',
    message: /CRITICAL: err must contain a non-empty error message/
  });
});

test('R11 (#18) prepareWorkerLaunch & executeAgentApiNewConversation: supports Argon models, multi-line instructions with leading dashes, stale worktree prune, and clean CLI error unwrapping', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-r11-launch-'));
  try {
    const repoDir = join(tmpDir, 'repo');
    mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
    writeFileSync(join(repoDir, 'README.md'), 'init\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });

    const multiLine = '- Check "quotes" and \'single quotes\'\n- Avoid --flag misparsing\n- Run `npm test`';
    const prep1 = prepareWorkerLaunch(repoDir, {
      milestoneId: 'R11',
      title: 'Polish Launch Modal',
      executionMode: 'plan',
      model: 'gemini-4-argon-medium',
      branchStrategy: 'isolated_worktree',
      customInstructions: multiLine
    });
    assert.equal(prep1.launchConfig.model, 'gemini-4-argon-medium');
    assert.equal(prep1.worktree.isLinkedWorktree, true);
    assert.match(prep1.prompt, /\[Execution Model Preference: gemini-4-argon-medium\]/);
    assert.match(prep1.prompt, /Additional Instructions:\n- Check "quotes" and 'single quotes'/);

    // Simulate stale worktree directory manually deleted before retry without running manual prune
    rmSync(prep1.worktree.worktreePath, { recursive: true, force: true });
    const prepRetry = prepareWorkerLaunch(repoDir, {
      milestoneId: 'R11',
      title: 'Polish Launch Modal',
      executionMode: 'plan',
      model: 'gemini-4-argon-medium',
      branchStrategy: 'isolated_worktree',
      customInstructions: multiLine
    });
    assert.equal(prepRetry.worktree.isLinkedWorktree, true);
    assert.ok(existsSync(join(prepRetry.worktree.worktreePath, '.git')));

    // Leading-dash message inserts '--' before positional prompt to guard Go flag parsing
    const calls = [];
    const res = executeAgentApiNewConversation({
      message: '- Start with markdown bullet',
      model: 'gemini-4-argon-medium',
      title: '[R11] Polish Launch Modal',
      projectId: 'proj-r11',
      execFn: (file, args) => {
        calls.push({ file, args });
        return JSON.stringify({ response: { newConversation: { conversationId: 'conv-r11-ok' } } });
      }
    });
    assert.equal(res.response.newConversation.conversationId, 'conv-r11-ok');
    assert.deepEqual(calls[0].args.slice(-2), ['--', '- Start with markdown bullet']);

    // Structured CLI error unwrapping
    assert.throws(() => executeAgentApiNewConversation({
      message: 'Start task',
      model: 'gemini-4-argon-medium',
      execFn: () => {
        const err = new Error('Command failed: agentapi new-conversation');
        err.stdout = JSON.stringify({ response: {}, error: 'Model gemini-4-argon-medium not found in available models' });
        throw err;
      }
    }), {
      name: 'Error',
      message: /^Model gemini-4-argon-medium not found in available models$/
    });

    // Multi-tag [R16][#42] rawTitle does not leave orphaned '#42]' fragment, and pre-seeded session strips launcher tags
    const cleanMultiTag = formatWorkerSessionTitle({
      title: '[R16][#42] Strip Launcher Metadata Brackets from Worker Card Narratives',
      roadmapItemId: 'R16',
      issue: '#42'
    });
    assert.equal(cleanMultiTag, '[R16][#42] Strip Launcher Metadata Brackets from Worker Card Narratives');

    const launchRes = executeAgentApiNewConversation({
      message: 'Start an Atomic Project addressing Roadmap Milestone [R16] Strip Launcher Metadata.\n[Execution Model Preference: gemini-4-carbon-medium]\n[Worktree Isolation: C:/tmp/wt on branch feat/r16 — commit your changes to feat/r16; leave merging into main to the user via the Solony UI]\n\nAdditional Instructions:\nVerify truncated tags.',
      model: 'gemini-4-carbon-medium',
      title: '[R16][#42] Strip Launcher Metadata',
      projectId: 'proj-r16',
      preparedLaunch: {
        canonicalRoot: repoDir,
        rawTitle: 'Strip Launcher Metadata',
        worktree: { worktreePath: repoDir, branchName: 'feat/r16', isLinkedWorktree: false },
        launchConfig: { milestoneId: 'R16', issue: '#42' }
      },
      execFn: () => JSON.stringify({ response: { newConversation: { conversationId: 'conv-r16-preseed' } } })
    });
    assert.equal(launchRes.response.newConversation.conversationId, 'conv-r16-preseed');
    const preseeded = JSON.parse(readFileSync(join(repoDir, '.solony', 'sessions', 'conv-r16-preseed.json'), 'utf8'));
    assert.doesNotMatch(preseeded.lastPrompt, /Execution Model Preference|Worktree Isolation/);
    assert.match(preseeded.lastPrompt, /Additional Instructions: Verify truncated tags\./);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveMilestoneLinkedIssues (R13) - Happy Path: collects parent, multiple sub-task, and inherited issue refs ascending', () => {
  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-multi-rm-'));
  try {
    mkdirSync(join(tmpRepo, '.solony'), { recursive: true });
    writeFileSync(
      join(tmpRepo, '.solony', 'ROADMAP.md'),
      [
        '# Roadmap',
        '- [ ] [R10] Multi-issue Milestone [#35][#33][#34]',
        '  - [ ] [R10.1] Child inherits parent refs',
        '  - [ ] [R10.2] Child with own refs [#36][#34]',
        '- [ ] [R11] Parent without header refs',
        '  - [ ] [R11.1] Sub one [#20]',
        '  - [ ] [R11.2] Sub two [#10]'
      ].join('\n'),
      'utf8'
    );

    assert.deepEqual(resolveMilestoneLinkedIssues(tmpRepo, 'R10'), ['#33', '#34', '#35']);
    assert.deepEqual(resolveMilestoneLinkedIssues(tmpRepo, 'R10.1'), ['#33', '#34', '#35']);
    assert.deepEqual(resolveMilestoneLinkedIssues(tmpRepo, 'R10.2'), ['#34', '#36']);
    assert.deepEqual(resolveMilestoneLinkedIssues(tmpRepo, 'R11'), ['#10', '#20']);
    assert.equal(resolveMilestoneLinkedIssue(tmpRepo, 'R10'), '#33');
    assert.deepEqual(resolveMilestoneLinkedIssues(tmpRepo, null), []);
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('resolveMilestoneLinkedIssues (R13) - Failure Path 1 & 2: invalid canonicalRoot, milestoneId type, or missing root throw', () => {
  assert.throws(() => resolveMilestoneLinkedIssues('', 'R10'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => resolveMilestoneLinkedIssues('C:/tmp', 123), {
    name: 'TypeError',
    message: /CRITICAL: milestoneId must be a string or null when provided\./
  });
  assert.throws(() => resolveMilestoneLinkedIssues('C:/non_existent_solony_rm_issues_999', 'R10'), {
    name: 'Error',
    message: /CRITICAL: canonicalRoot does not exist/
  });
});

test('formatWorkerSessionTitle & prepareWorkerLaunch (R13) - Happy Path: formats multi-issue brackets without re-sync duplication and preserves issues in launchConfig', () => {
  const formatted = formatWorkerSessionTitle({
    title: '[R10][#33][#34] [webgpu] Polish Panel',
    roadmapItemId: 'R10',
    issue: '#33',
    issues: ['#33', '#34', '#35', '#36']
  });
  assert.equal(formatted, '[R10][#33][#34][#35][#36] [webgpu] Polish Panel');

  // Re-sync idempotency check
  const reSynced = formatWorkerSessionTitle({
    title: formatted,
    roadmapItemId: 'R10',
    issues: ['#33', '#34', '#35', '#36']
  });
  assert.equal(reSynced, '[R10][#33][#34][#35][#36] [webgpu] Polish Panel');

  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-launch-multi-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpRepo, stdio: 'ignore' });
    writeFileSync(join(tmpRepo, 'README.md'), '# Test\n', 'utf8');
    mkdirSync(join(tmpRepo, '.solony'), { recursive: true });
    writeFileSync(
      join(tmpRepo, '.solony', 'ROADMAP.md'),
      '- [ ] [R10] Card & Footer Polish [#33][#34][#35][#36]\n',
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Init'], { cwd: tmpRepo, stdio: 'ignore' });

    const prep = prepareWorkerLaunch(tmpRepo, {
      milestoneId: 'R10',
      title: 'Card & Footer Polish',
      executionMode: 'plan',
      model: 'gemini-4-argon-medium',
      branchStrategy: 'current_branch'
    });
    assert.equal(prep.formattedTitle, '[R10][#33][#34][#35][#36] Card & Footer Polish');
    assert.equal(prep.launchConfig.issue, '#33');
    assert.deepEqual(prep.launchConfig.issues, ['#33', '#34', '#35', '#36']);
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('formatWorkerSessionTitle & prepareWorkerLaunch (R13) - Failure Path 1 & 2: invalid issues array or tokens throw TypeError/Error', () => {
  assert.throws(() => formatWorkerSessionTitle({ title: 'Valid Title', issues: {} }), {
    name: 'TypeError',
    message: /CRITICAL: issues must be a string, positive integer, Array, or null\./
  });
  assert.throws(() => formatWorkerSessionTitle({ title: 'Valid Title', issues: ['#0'] }), {
    name: 'Error',
    message: /CRITICAL: Invalid GitHub issue reference/
  });

  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-launch-multi-fail-'));
  try {
    assert.throws(() => prepareWorkerLaunch(tmpRepo, { title: 'Test', issues: 'not-valid' }), {
      name: 'Error',
      message: /CRITICAL: Invalid GitHub issue reference/
    });
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('prepareWorkerLaunchAsync & extractPromptExecutionModel (R31 / #63) - Happy Path & Failure Paths: non-blocking worktree prep and prompt model extraction', async () => {
  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-r31-prep-async-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpRepo, stdio: 'ignore' });
    writeFileSync(join(tmpRepo, 'README.md'), '# R31\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });

    let tickCount = 0;
    const interval = setInterval(() => { tickCount += 1; }, 2);
    const prep = await prepareWorkerLaunchAsync(tmpRepo, {
      milestoneId: 'R31',
      title: 'Make Worker Launch Non-Blocking [#63]',
      executionMode: 'plan',
      model: 'gemini-4-carbon-medium',
      branchStrategy: 'isolated_worktree'
    });
    clearInterval(interval);

    assert.ok(tickCount >= 1, 'event loop must stay unblocked during prepareWorkerLaunchAsync');
    assert.equal(prep.formattedTitle, '[R31][#63] Make Worker Launch Non-Blocking');
    assert.equal(prep.worktree.isLinkedWorktree, true);
    assert.equal(prep.worktree.git.branch, prep.worktree.branchName);
    assert.equal(extractPromptExecutionModel(prep.prompt), 'gemini-4-carbon-medium');
    assert.equal(extractPromptExecutionModel('Plain prompt without tag'), null);
    assert.equal(extractPromptExecutionModel(null), null);

    // Custom branch strategy via async steps
    const customPrep = await prepareWorkerLaunchAsync(tmpRepo, {
      title: 'Custom Branch Worker',
      branchStrategy: 'custom_branch',
      customBranch: 'feat/r31-custom'
    });
    assert.equal(customPrep.worktree.isLinkedWorktree, true);
    assert.equal(customPrep.worktree.branchName, 'feat/r31-custom');

    // Failure paths
    assert.throws(() => extractPromptExecutionModel(42), {
      name: 'TypeError',
      message: /CRITICAL: message must be a string or null when provided\./
    });
    await assert.rejects(
      () => prepareWorkerLaunchAsync('', { title: 'Test' }),
      { name: 'TypeError', message: /CRITICAL: canonicalRoot must be a non-empty string\./ }
    );
    await assert.rejects(
      () => prepareWorkerLaunchAsync(tmpRepo, { title: 'Test', execFileFn: 'bad-runner' }),
      { name: 'TypeError', message: /CRITICAL: options\.execFileFn must be a function when provided\./ }
    );
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('executeAgentApiGetConversationMetadataAsync, executeAgentApiNewConversationAsync & executeAgentApiSendMessageAsync (R31 / #63) - Happy Path: non-blocking execution, cached projectId reuse, pre-seeding, and diagnostic logging', async () => {
  clearCachedAgentApiProjectId();
  const savedEnvProjectId = process.env.ANTIGRAVITY_PROJECT_ID;
  process.env.ANTIGRAVITY_PROJECT_ID = 'stale-startup-project-id';
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-r31-agentapi-async-'));
  try {
    const repoDir = join(tmpDir, 'repo');
    const annotDir = join(tmpDir, 'annotations');
    mkdirSync(repoDir, { recursive: true });

    // 1. Metadata call resolves projectId asynchronously and caches it so new-conversation skips double-spawn
    const metaCalls = [];
    const metaRes = await executeAgentApiGetConversationMetadataAsync({
      conversationId: 'host-conv-1',
      execFileFn: (_file, args, opts, cb) => {
        metaCalls.push({ args, projectId: opts.env.ANTIGRAVITY_PROJECT_ID || '' });
        setTimeout(() => {
          cb(null, JSON.stringify({
            response: {
              conversationMetadata: {
                metadata: { projectId: 'proj-cached-r31' }
              }
            }
          }), '');
        }, 15);
      }
    });
    assert.equal(metaCalls.length, 1);
    assert.equal(getCachedAgentApiProjectId(), 'proj-cached-r31');
    assert.equal(metaRes.response.conversationMetadata.metadata.projectId, 'proj-cached-r31');

    // 2. Async new-conversation leaves event loop responsive and uses cached projectId on attempt 1
    let interleavedTicks = 0;
    const ticker = setInterval(() => { interleavedTicks += 1; }, 3);
    const launchCalls = [];
    const launchRes = await executeAgentApiNewConversationAsync({
      message: 'Start an Atomic Project addressing [R31] Non-blocking launch.\n[Execution Model Preference: gemini-4-carbon-high]',
      model: 'default', // recovers gemini-4-carbon-high from prompt tag!
      title: '[R31][#63] Non-blocking launch',
      annotationsDir: annotDir,
      preparedLaunch: {
        canonicalRoot: repoDir,
        rawTitle: 'Non-blocking launch',
        worktree: {
          worktreePath: repoDir,
          branchName: 'feat/r31-non-blocking',
          isLinkedWorktree: true,
          git: { branch: 'feat/r31-non-blocking', uncommittedFiles: 0, dirtyFiles: [], lastCommit: 'abc1234 init', aheadCount: 0, isMerged: false, hasMergeConflict: false, conflictFiles: [] }
        },
        launchConfig: { milestoneId: 'R31', issue: '#63', issues: ['#63'] }
      },
      execFileFn: (_file, args, opts, cb) => {
        launchCalls.push({ args, projectId: opts.env.ANTIGRAVITY_PROJECT_ID || '' });
        setTimeout(() => {
          cb(null, JSON.stringify({ response: { newConversation: { conversationId: 'conv-r31-ok' } } }), '');
        }, 20);
      }
    });
    clearInterval(ticker);

    assert.ok(interleavedTicks >= 2, 'timers/health checks must run freely while new-conversation is in flight');
    assert.equal(launchCalls.length, 1, 'cached projectId avoids PermissionDenied double spawn');
    assert.equal(launchCalls[0].projectId, 'proj-cached-r31');
    assert.ok(launchCalls[0].args.includes('gemini-4-carbon-high'), 'model recovered from prompt preference tag');
    assert.equal(launchRes.response.newConversation.conversationId, 'conv-r31-ok');
    assert.ok(existsSync(join(annotDir, 'conv-r31-ok.pbtxt')));
    const preseeded = JSON.parse(readFileSync(join(repoDir, '.solony', 'sessions', 'conv-r31-ok.json'), 'utf8'));
    assert.equal(preseeded.roadmapItemId, 'R31');
    assert.equal(preseeded.git.branch, 'feat/r31-non-blocking');

    // 3. Async send-message updates existing session record and recovers project_id on mismatch
    clearCachedAgentApiProjectId();
    const warnings = [];
    let sendAttempt = 0;
    const sendRes = await executeAgentApiSendMessageAsync({
      conversationId: 'conv-r31-ok',
      message: 'Follow-up instructions',
      canonicalRoot: repoDir,
      lastEvent: 'Follow-up Sent',
      logger: {
        warn: (msg, meta) => warnings.push({ msg, meta }),
        error: () => {}
      },
      execFileFn: (_file, _args, opts, cb) => {
        sendAttempt += 1;
        if (sendAttempt === 1) {
          const err = new Error('PermissionDenied');
          cb(err, JSON.stringify({ error: 'source project_id "proj-send-recover" does not match target project_id ""' }), '');
          return;
        }
        assert.equal(opts.env.ANTIGRAVITY_PROJECT_ID, 'proj-send-recover');
        cb(null, JSON.stringify({ response: { delivered: true } }), '');
      }
    });
    assert.equal(sendRes.response.delivered, true);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].meta.recoveredProjectId, 'proj-send-recover');
    const updatedSess = JSON.parse(readFileSync(join(repoDir, '.solony', 'sessions', 'conv-r31-ok.json'), 'utf8'));
    assert.equal(updatedSess.lastEvent, 'Follow-up Sent');
  } finally {
    if (savedEnvProjectId === undefined) {
      delete process.env.ANTIGRAVITY_PROJECT_ID;
    } else {
      process.env.ANTIGRAVITY_PROJECT_ID = savedEnvProjectId;
    }
    clearCachedAgentApiProjectId();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('executeAgentApi*Async (R31 / #63) - Failure Paths 1 & 2: input validation and structured timeout/error diagnostics', async () => {
  await assert.rejects(
    () => executeAgentApiNewConversationAsync(null),
    { name: 'TypeError', message: /CRITICAL: options must be a non-null plain object\./ }
  );
  await assert.rejects(
    () => executeAgentApiNewConversationAsync({ message: 'Hi', timeoutMs: -5 }),
    { name: 'TypeError', message: /CRITICAL: options\.timeoutMs must be a positive finite number/ }
  );
  await assert.rejects(
    () => executeAgentApiSendMessageAsync({ conversationId: '', message: 'Hi' }),
    { name: 'TypeError', message: /CRITICAL: options\.conversationId must be a non-empty string\./ }
  );
  await assert.rejects(
    () => executeAgentApiSendMessageAsync({ conversationId: 'c1', message: 'Hi', logger: {} }),
    { name: 'TypeError', message: /CRITICAL: options\.logger must be an object with an error function/ }
  );
  await assert.rejects(
    () => executeAgentApiGetConversationMetadataAsync(null),
    { name: 'TypeError', message: /CRITICAL: options must be a non-null plain object\./ }
  );
  await assert.rejects(
    () => executeAgentApiGetConversationMetadataAsync({ conversationId: '   ' }),
    { name: 'TypeError', message: /CRITICAL: options\.conversationId must be a non-empty string\./ }
  );

  const loggedErrors = [];
  await assert.rejects(
    () => executeAgentApiNewConversationAsync({
      message: 'Launch R31',
      model: 'gemini-4-carbon-medium',
      title: '[R31] Test Timeout',
      projectId: 'proj-1',
      logger: { error: (msg, meta) => loggedErrors.push({ msg, meta }) },
      execFileFn: (_file, _args, _opts, cb) => {
        const timeoutErr = new Error('spawn ETIMEDOUT');
        timeoutErr.killed = true;
        timeoutErr.signal = 'SIGTERM';
        cb(timeoutErr, '', '{"error":"deadline exceeded waiting for language_server"}');
      }
    }),
    (err) => {
      assert.equal(err.message, 'deadline exceeded waiting for language_server');
      assert.ok(err.launchDiagnostics);
      assert.equal(err.launchDiagnostics.stage, 'new-conversation');
      assert.equal(err.launchDiagnostics.timedOut, true);
      assert.equal(err.launchDiagnostics.model, 'gemini-4-carbon-medium');
      return true;
    }
  );
  assert.equal(loggedErrors.length, 1);
  assert.match(loggedErrors[0].msg, /agentapi new-conversation failed/);
  assert.equal(loggedErrors[0].meta.timedOut, true);
});

test('buildLaunchRequestSignature & createPreparedLaunchRegistry (R31 / #63) - Happy Path & Failure Paths: concurrent launch isolation, retry reuse, restore, and eviction', () => {
  const tmpRepo = mkdtempSync(join(tmpdir(), 'solony-r31-registry-'));
  try {
    const wtDir = join(tmpRepo, '.solony', 'worktrees', 'r31-wt');
    mkdirSync(join(wtDir, '.git'), { recursive: true });

    let nowMs = 1_000_000;
    const registry = createPreparedLaunchRegistry({
      ttlMs: 60_000,
      maxEntries: 4,
      nowFn: () => nowMs
    });

    const sigA = buildLaunchRequestSignature(tmpRepo, {
      milestoneId: 'R31',
      title: 'Launch Worker A',
      model: 'gemini-4-carbon-medium',
      branchStrategy: 'isolated_worktree'
    });
    const sigB = buildLaunchRequestSignature(tmpRepo, {
      milestoneId: 'R32',
      title: 'Launch Worker B',
      model: 'claude-sonnet-5-5-medium',
      branchStrategy: 'current_branch'
    });
    assert.notEqual(sigA, sigB);

    const prepA = {
      formattedTitle: '[R31] Launch Worker A',
      prompt: 'Prompt for Worker A',
      worktree: { worktreePath: wtDir, branchName: 'feat/r31-wt', isLinkedWorktree: true },
      launchConfig: { milestoneId: 'R31', model: 'gemini-4-carbon-medium' }
    };
    const prepB = {
      formattedTitle: '[R32] Launch Worker B',
      prompt: 'Prompt for Worker B',
      worktree: { worktreePath: tmpRepo, branchName: 'main', isLinkedWorktree: false },
      launchConfig: { milestoneId: 'R32', model: 'claude-sonnet-5-5-medium' }
    };

    const entryA = registry.register({
      canonicalRoot: tmpRepo,
      rawTitle: 'Launch Worker A',
      requestSignature: sigA,
      prep: prepA
    });
    const entryB = registry.register({
      canonicalRoot: tmpRepo,
      rawTitle: 'Launch Worker B',
      requestSignature: sigB,
      prep: prepB
    });
    assert.equal(registry.size(), 2);

    // Out-of-order / concurrent claim matches Worker A by exact title+prompt fingerprint without touching Worker B!
    const claimedA = registry.claim({ title: '[R31] Launch Worker A', message: 'Prompt for Worker A' });
    assert.equal(claimedA.launchId, entryA.launchId);
    assert.equal(claimedA.model, 'gemini-4-carbon-medium');

    // Simulating 'plugin unavailable': restore puts Worker A back so retry reuses it in 0ms!
    assert.equal(registry.restore(entryA.launchId), true);
    const reusedA = registry.reuseIfValid(entryA.launchId, tmpRepo, sigA);
    assert.ok(reusedA);
    assert.equal(reusedA.reused, true);
    assert.equal(reusedA.launchId, entryA.launchId);

    // Changing inputs before retry passes previousLaunchId, evicting entryA cleanly
    const sigAEdited = buildLaunchRequestSignature(tmpRepo, {
      milestoneId: 'R31',
      title: 'Launch Worker A Edited',
      model: 'gemini-4-carbon-high',
      branchStrategy: 'isolated_worktree'
    });
    const entryAEdited = registry.register({
      canonicalRoot: tmpRepo,
      rawTitle: 'Launch Worker A Edited',
      requestSignature: sigAEdited,
      previousLaunchId: entryA.launchId,
      prep: {
        ...prepA,
        formattedTitle: '[R31] Launch Worker A Edited',
        prompt: 'Prompt for Worker A Edited',
        launchConfig: { milestoneId: 'R31', model: 'gemini-4-carbon-high' }
      }
    });
    assert.equal(registry.reuseIfValid(entryA.launchId, tmpRepo, sigA), null, 'previousLaunchId must be evicted');

    // Completing both launches empties the registry
    assert.equal(registry.complete(entryAEdited.launchId), true);
    const claimedB = registry.claim({ title: '[R32] Launch Worker B', message: 'Prompt for Worker B' });
    assert.equal(claimedB.launchId, entryB.launchId);
    assert.equal(registry.complete(entryB.launchId), true);
    assert.equal(registry.size(), 0);

    // Failure paths
    assert.throws(() => buildLaunchRequestSignature('', { title: 'X' }), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => buildLaunchRequestSignature(tmpRepo, { title: '   ' }), {
      name: 'TypeError',
      message: /CRITICAL: data\.title must be a non-empty string\./
    });
    assert.throws(() => createPreparedLaunchRegistry({ ttlMs: 0 }), {
      name: 'TypeError',
      message: /CRITICAL: options\.ttlMs must be a positive finite number\./
    });
    assert.throws(() => createPreparedLaunchRegistry({ maxEntries: 0 }), {
      name: 'TypeError',
      message: /CRITICAL: options\.maxEntries must be a positive integer\./
    });
    assert.throws(() => registry.register(null), {
      name: 'TypeError',
      message: /CRITICAL: params must be a non-null plain object\./
    });
    assert.throws(() => registry.reuseIfValid('', tmpRepo, sigA), {
      name: 'TypeError',
      message: /CRITICAL: launchId must be a non-empty string\./
    });
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('R37.3 (#79) Session model persistence, display formatting, and brain fallback detection - Happy Path & Failure Paths', async () => {
  // 1. formatModelDisplayLabel
  assert.equal(formatModelDisplayLabel('gemini-4-carbon-medium'), 'Gemini 4 Carbon (Medium)');
  assert.equal(formatModelDisplayLabel('gemini-4-neon-medium'), 'Gemini 4 Neon (Medium)');
  assert.equal(formatModelDisplayLabel('claude-opus-5-5-high'), 'Claude Opus 5.5 (High)');
  assert.equal(formatModelDisplayLabel('default'), '');
  assert.equal(formatModelDisplayLabel(null), '');

  assert.throws(() => formatModelDisplayLabel(42), {
    name: 'TypeError',
    message: /CRITICAL: modelId must be a string, null, or undefined\./
  });
  assert.throws(() => formatModelDisplayLabel('gemini-4-carbon-medium', {}), {
    name: 'TypeError',
    message: /CRITICAL: availableModels must be an Array when provided\./
  });

  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-r37-model-'));
  try {
    const repoDir = join(tmpDir, 'repo');
    const brainDir = join(tmpDir, 'brain');
    mkdirSync(repoDir, { recursive: true });
    mkdirSync(join(brainDir, '.system_generated', 'logs'), { recursive: true });

    // 2. executeAgentApiNewConversationAsync persists model & modelLabel on pre-seeded session
    await executeAgentApiNewConversationAsync({
      message: 'Start R37 work.\n[Execution Model Preference: gemini-4-neon-medium]',
      model: 'gemini-4-neon-medium',
      title: '[R37][#79] Model Tooltip',
      preparedLaunch: {
        canonicalRoot: repoDir,
        rawTitle: 'Model Tooltip',
        worktree: {
          worktreePath: repoDir,
          branchName: 'feat/r37',
          isLinkedWorktree: true,
          git: { branch: 'feat/r37', uncommittedFiles: 0, dirtyFiles: [], lastCommit: 'abc123', aheadCount: 0, isMerged: false, hasMergeConflict: false, conflictFiles: [] }
        },
        launchConfig: { milestoneId: 'R37', issue: '#79', issues: ['#79'], model: 'gemini-4-neon-medium' }
      },
      execFileFn: (_file, _args, _opts, cb) => {
        cb(null, JSON.stringify({ response: { newConversation: { conversationId: 'conv-r37-launch' } } }), '');
      }
    });
    const preseeded = JSON.parse(readFileSync(join(repoDir, '.solony', 'sessions', 'conv-r37-launch.json'), 'utf8'));
    assert.equal(preseeded.model, 'gemini-4-neon-medium');
    assert.equal(preseeded.modelLabel, 'Gemini 4 Neon (Medium)');

    // 3. Fallback detection from transcript prompt & Model Selection switch
    clearBrainInspectorCache();
    const transcriptFile = join(brainDir, '.system_generated', 'logs', 'transcript.jsonl');
    writeFileSync(
      transcriptFile,
      [
        JSON.stringify({
          type: 'USER_INPUT',
          content: 'Implement feature\n[Execution Model Preference: gemini-4-carbon-medium]',
          created_at: '2026-11-19T10:00:00.000Z'
        }),
        JSON.stringify({
          type: 'SYSTEM_MESSAGE',
          content: 'User changed setting `Model Selection` from Gemini 4 Carbon (Medium) to Claude Opus 5.5 (High)',
          created_at: '2026-11-19T10:05:00.000Z'
        })
      ].join('\n') + '\n',
      'utf8'
    );
    const brainInfo = extractSessionSummaryFromBrain('conv-r37-brain', brainDir, null, null);
    assert.equal(brainInfo.detectedModelFromSwitch, true);
    assert.equal(brainInfo.detectedModelLabel, 'Claude Opus 5.5 (High)');

    // 4. writeScratchSession & updateSessionInline persist model metadata and validate types
    const scratch = writeScratchSession(repoDir, {
      conversationId: 'conv-r37-scratch',
      artifactDirectoryPath: brainDir,
      git: { branch: 'main', uncommittedFiles: 0 }
    });
    assert.equal(scratch.modelLabel, 'Claude Opus 5.5 (High)');

    const updated = updateSessionInline(repoDir, 'conv-r37-scratch', {
      model: 'gemini-4-hydrogen-high',
      modelLabel: 'Gemini 4 Hydrogen (High)'
    });
    assert.equal(updated.model, 'gemini-4-hydrogen-high');
    assert.equal(updated.modelLabel, 'Gemini 4 Hydrogen (High)');

    assert.throws(() => updateSessionInline(repoDir, 'conv-r37-scratch', { model: 123 }), {
      name: 'TypeError',
      message: /CRITICAL: patch\.model must be a string or null when provided\./
    });
    assert.throws(() => updateSessionInline(repoDir, 'conv-r37-scratch', { modelLabel: [] }), {
      name: 'TypeError',
      message: /CRITICAL: patch\.modelLabel must be a string or null when provided\./
    });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('R53.1 (#93) buildConflictResolutionPrompt, dispatchMergeConflictResolutionAsync & resolvingMergeConflict lifecycle - Happy Path: completion instructions, lock persistence, loop guard, and unlock via solony_set_progress / Stop hook / !isWorking', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-r53-conflict-lock-'));
  try {
    const repoDir = join(tmpDir, 'repo');
    mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
    writeFileSync(join(repoDir, 'README.md'), '# R53\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });
    initWorkspace(repoDir, { workspaceId: 'ws-r53', name: 'R53 Test', description: '' });

    // 1. buildConflictResolutionPrompt instructs worker to report 100% / COMPLETED + explicit Merge conflict resolved marker
    const prompt = buildConflictResolutionPrompt(
      {
        conversationId: 'conv-r53-1',
        workspaceRoot: repoDir,
        worktreePath: `${repoDir}/.solony/worktrees/r53`,
        git: { branch: 'feat/r53-lock', lastCommit: 'abc1234 feat: initial' }
      },
      'CONFLICT (content): Merge conflict in sidecars/solony-panel/ui/cards.js',
      { baseBranch: 'main', canonicalRoot: repoDir }
    );
    assert.match(prompt, /solony_set_progress/);
    assert.match(prompt, /percent=100/);
    assert.match(prompt, /status="COMPLETED"/);
    assert.match(prompt, new RegExp(MERGE_CONFLICT_RESOLVED_MARKER));
    assert.match(prompt, /\[Solony Progress: 100% \| COMPLETED — Merge conflict resolved with main/);

    // 2. Seed completed session with a stale non-merge wrap-up failure banner
    const sessionsDir = join(repoDir, '.solony', 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    const sessFile = join(sessionsDir, 'conv-r53-1.json');
    writeFileSync(
      sessFile,
      JSON.stringify({
        conversationId: 'conv-r53-1',
        tier: 'ATOMIC',
        title: '[R53] Harden Merge Conflict Auto-Resolution',
        roadmapItemId: 'R53',
        isWorking: false,
        status: 'COMPLETED',
        progress: { percent: 100, status: 'COMPLETED', reason: 'Finished R53', source: 'AGENT_MCP', updatedAtMs: 1_000 },
        archiveWrapUp: { active: false, status: 'FAILED', failedStepId: 'push', error: 'Old push failure' },
        git: { branch: 'feat/r53-lock', uncommittedFiles: 0, lastCommit: 'abc1234 feat: initial' }
      }, null, 2),
      'utf8'
    );

    const sentPayloads = [];
    const dispatchRes = await dispatchMergeConflictResolutionAsync(repoDir, 'conv-r53-1', {
      errorMessage: 'CONFLICT (content): Merge conflict in sidecars/solony-panel/ui/cards.js',
      source: 'manual',
      nowMs: 5_000,
      sendMessageAsyncFn: async (opts) => {
        sentPayloads.push(opts);
        return { response: { delivered: true } };
      }
    });
    assert.equal(dispatchRes.dispatched, true);
    assert.equal(sentPayloads.length, 1);
    assert.match(sentPayloads[0].message, /Merge conflict resolved with main/);

    const lockedSess = JSON.parse(readFileSync(sessFile, 'utf8'));
    assert.equal(lockedSess.resolvingMergeConflict, true);
    assert.equal(isSessionResolvingMergeConflict(lockedSess), true);
    assert.equal(lockedSess.isWorking, true);
    assert.equal(lockedSess.status, 'IN_PROGRESS');
    assert.equal(lockedSess.progress.reason, MERGE_CONFLICT_RESOLVING_MESSAGE);
    assert.equal(lockedSess.archiveWrapUp, null, 'stale non-merge wrap-up failure is cleared when conflict resolution starts');
    assert.equal(canAutoTriggerMergeConflictResolution(lockedSess), false, 'cannot auto-trigger while already resolving');

    // Duplicate dispatch while actively resolving is ignored idempotently
    const dupRes = await dispatchMergeConflictResolutionAsync(repoDir, 'conv-r53-1', {
      errorMessage: 'Duplicate click',
      source: 'manual',
      sendMessageAsyncFn: async () => {
        throw new Error('must not double-send while resolving');
      }
    });
    assert.equal(dupRes.dispatched, false);
    assert.equal(dupRes.reason, 'ALREADY_RESOLVING');

    // 3. Unlock Path A: solony_set_progress(100, COMPLETED, "Merge conflict resolved...") clears resolvingMergeConflict and updates paused wrap-up
    writeFileSync(
      sessFile,
      JSON.stringify({
        ...lockedSess,
        archiveWrapUp: {
          active: false,
          status: 'RESOLVING_CONFLICT',
          failedStepId: 'merge',
          error: null,
          message: MERGE_CONFLICT_RESOLVING_MESSAGE
        }
      }, null, 2),
      'utf8'
    );
    const unlockedByMcp = setSessionProgress(
      repoDir,
      'conv-r53-1',
      {
        percent: 100,
        status: 'COMPLETED',
        reason: 'Merge conflict resolved with main, tests passing, and branch committed.'
      },
      { nowMs: 10_000 }
    );
    assert.equal(unlockedByMcp.resolvingMergeConflict, false);
    assert.equal(unlockedByMcp.mergeConflictResolution.active, false);
    assert.equal(unlockedByMcp.archiveWrapUp.status, 'CONFLICT_RESOLVED');
    assert.equal(unlockedByMcp.archiveWrapUp.message, MERGE_CONFLICT_RESOLVED_WRAPUP_MESSAGE);

    // Same branch+commit key still guards against auto-trigger loops until a new commit lands
    assert.equal(canAutoTriggerMergeConflictResolution(unlockedByMcp), false);
    const withNewCommit = {
      ...unlockedByMcp,
      git: { ...unlockedByMcp.git, lastCommit: 'def5678 Merge branch main into feat/r53-lock' }
    };
    assert.equal(canAutoTriggerMergeConflictResolution(withNewCommit), true);

    // 4. Unlock Path B: Stop hook clears resolvingMergeConflict automatically when turn finishes
    markSessionResolvingMergeConflict(repoDir, 'conv-r53-1', {
      source: 'auto_wrapup',
      errorMessage: 'Merge conflict in app.js',
      nowMs: 20_000
    });
    assert.equal(JSON.parse(readFileSync(sessFile, 'utf8')).resolvingMergeConflict, true);
    processHookEvent('Stop', {
      conversationId: 'conv-r53-1',
      workspacePaths: [repoDir]
    });
    const afterStopHook = JSON.parse(readFileSync(sessFile, 'utf8'));
    assert.equal(afterStopHook.resolvingMergeConflict, false);
    assert.equal(afterStopHook.isWorking, false);

    // 5. Unlock Path C: Clean !isWorking transition heals resolvingMergeConflict on board read
    const staleResolving = markSessionResolvingMergeConflict(repoDir, 'conv-r53-1', {
      source: 'manual',
      nowMs: Date.now() - 300_000
    });
    writeFileSync(
      sessFile,
      JSON.stringify({ ...staleResolving, updatedAt: new Date(Date.now() - 300_000).toISOString() }, null, 2),
      'utf8'
    );
    const board = getWorkspaceBoardState(repoDir);
    const healedCard = board.atomicProjects.find((p) => p.conversationId === 'conv-r53-1');
    assert.ok(healedCard);
    assert.equal(healedCard.isWorking, false);
    assert.equal(healedCard.resolvingMergeConflict, false);
    assert.equal(JSON.parse(readFileSync(sessFile, 'utf8')).resolvingMergeConflict, false);
  } finally {
    const homedirPath = process.env.USERPROFILE || process.env.HOME || '';
    if (homedirPath) {
      const pbtxt = join(homedirPath, '.gemini', 'antigravity', 'annotations', 'conv-r53-1.pbtxt');
      if (existsSync(pbtxt)) rmSync(pbtxt, { force: true });
    }
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('R53.1 (#93) Conflict-resolution helpers - Failure Paths 1 & 2: strict input validation throws TypeError/Error with CRITICAL prefix', async () => {
  assert.throws(() => buildConflictResolutionPrompt({ conversationId: 'c1' }, 'Conflict', { baseBranch: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.baseBranch must be a string or null when provided\./
  });
  assert.throws(() => buildConflictResolutionPrompt({ conversationId: 'c1' }, 'Conflict', { canonicalRoot: [] }), {
    name: 'TypeError',
    message: /CRITICAL: options\.canonicalRoot must be a string or null when provided\./
  });

  assert.throws(() => isSessionResolvingMergeConflict(null), {
    name: 'TypeError',
    message: /CRITICAL: session must be a non-null plain object\./
  });
  assert.throws(() => isSessionResolvingMergeConflict(['bad']), {
    name: 'TypeError',
    message: /CRITICAL: session must be a non-null plain object\./
  });

  assert.throws(() => buildMergeConflictAutoTriggerKey(null), {
    name: 'TypeError',
    message: /CRITICAL: session must be a non-null plain object\./
  });
  assert.throws(() => buildMergeConflictAutoTriggerKey({}, '   '), {
    name: 'TypeError',
    message: /CRITICAL: baseBranch must be a non-empty string\./
  });

  assert.throws(() => canAutoTriggerMergeConflictResolution(null), {
    name: 'TypeError',
    message: /CRITICAL: session must be a non-null plain object\./
  });
  assert.throws(() => canAutoTriggerMergeConflictResolution({}, null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });

  assert.throws(() => markSessionResolvingMergeConflict('', 'c1'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => markSessionResolvingMergeConflict('C:/tmp', 'c1', { source: 'invalid_source' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.source must be one of:/
  });
  assert.throws(() => markSessionResolvingMergeConflict('C:/nonexistent_r53_root_99999', 'c1'), {
    name: 'Error',
    message: /CRITICAL: canonicalRoot does not exist/
  });

  assert.throws(() => clearSessionResolvingMergeConflict('', 'c1'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => clearSessionResolvingMergeConflict('C:/tmp', '', {}), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });

  await assert.rejects(() => dispatchMergeConflictResolutionAsync('', 'c1'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  await assert.rejects(() => dispatchMergeConflictResolutionAsync('C:/tmp', 'c1', { sendMessageAsyncFn: 'not-fn' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.sendMessageAsyncFn must be a function when provided\./
  });
  await assert.rejects(() => dispatchMergeConflictResolutionAsync('C:/nonexistent_r53_dispatch_99999', 'c1'), {
    name: 'Error',
    message: /CRITICAL: canonicalRoot does not exist/
  });
});
