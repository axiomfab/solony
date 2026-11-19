import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CHECKPOINT_STATUS_VALUES,
  normalizeCheckpointStatus,
  deriveSessionProgress,
  detectSubagentFromBrain,
  parseAgentProgressFromText,
  readAnnotationMetadata,
  extractSessionSummaryFromBrain,
  isSessionWaitingForUser,
  isTranscriptStepWorking,
  matchBranchPattern,
  harvestArtifactMetadata,
  writeScratchSession,
  evaluateAutoElevation,
  elevateSession,
  demoteSessionToScratch,
  updateSessionInline,
  archiveSession
} from '../src/core/session-manager.mjs';
import { clearBrainInspectorCache, cleanPromptText, stripLauncherMetadataTags } from '../src/core/brain-inspector.mjs';
import { initWorkspace, getWorkspaceBoardState } from '../src/core/solony-core.mjs';

test('readAnnotationMetadata - Happy Path: parses title and pinned flag from pbtxt', () => {
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-annot-'));
  try {
    fs.writeFileSync(
      path.join(tmpAnnot, '78fc1052.pbtxt'),
      'title:"Show: The Band / Big Pink" last_user_view_time:{seconds:1794173656} pinned:true\n',
      'utf8'
    );
    const meta = readAnnotationMetadata('78fc1052', tmpAnnot);
    assert.equal(meta.annotationTitle, 'Show: The Band / Big Pink');
    assert.equal(meta.pinned, true);
    assert.equal(meta.archived, false);
  } finally {
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('readAnnotationMetadata - Failure Path 1 & 2: invalid conversationId or explicitAnnotationsDir throws TypeError', () => {
  assert.throws(() => readAnnotationMetadata('', null), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });
  assert.throws(() => readAnnotationMetadata('78fc1052', 999), {
    name: 'TypeError',
    message: /CRITICAL: explicitAnnotationsDir must be a string or null\./
  });
});

test('extractSessionSummaryFromBrain - Happy Path: prefers annotation title and detects subagent parent', () => {
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-brain-extract-'));
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-annot-extract-'));
  try {
    const logsDir = path.join(tmpBrain, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>\nCreate a list of 100 radio show topics\n</USER_REQUEST>'
      }) + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpBrain, '02_concept.md.metadata.json'),
      JSON.stringify({ summary: 'Show concept' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpAnnot, '78fc1052-aed9.pbtxt'),
      'title:"Show: The Band / Big Pink" pinned:true\n',
      'utf8'
    );

    const res = extractSessionSummaryFromBrain('78fc1052-aed9', tmpBrain, null, tmpAnnot);
    assert.equal(res.summary, 'Show: The Band / Big Pink');
    assert.equal(res.annotationTitle, 'Show: The Band / Big Pink');
    assert.equal(res.pinned, true);
    assert.equal(res.artifactCount, 1);
    assert.equal(res.isSubagent, false);
  } finally {
    fs.rmSync(tmpBrain, { recursive: true, force: true });
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('extractSessionSummaryFromBrain - Failure Path 1 & 2: invalid conversationId or explicitBrainDir throws TypeError', () => {
  assert.throws(() => extractSessionSummaryFromBrain('', null, null, null), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });
  assert.throws(() => extractSessionSummaryFromBrain('conv-1', 12345, null, null), {
    name: 'TypeError',
    message: /CRITICAL: explicitBrainDir must be a string or null\./
  });
});

test('matchBranchPattern - Happy Path: matches wildcard patterns', () => {
  assert.equal(matchBranchPattern('feat/webgpu-water', 'feat/webgpu*'), true);
  assert.equal(matchBranchPattern('fix/issue-42-shader', 'fix/issue-42*'), true);
  assert.equal(matchBranchPattern('main', 'feat/*'), false);
});

test('matchBranchPattern - Failure Path 1 & 2: non-string inputs throw TypeError', () => {
  assert.throws(() => matchBranchPattern(null, 'feat/*'), {
    name: 'TypeError',
    message: /CRITICAL: branch and pattern must be strings\./
  });
  assert.throws(() => matchBranchPattern('main', undefined), {
    name: 'TypeError',
    message: /CRITICAL: branch and pattern must be strings\./
  });
});

test('harvestArtifactMetadata - Happy Path: parses metadata.json and task.md checkboxes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-artifacts-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'task.md.metadata.json'),
      JSON.stringify({
        artifactType: 'ARTIFACT_TYPE_TASK',
        summary: 'Working on shader nodes',
        updatedAt: '2026-11-08T18:00:00Z'
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'task.md'),
      '- [x] Task 1\n- [x] Task 2\n- [/] Task 3\n- [ ] Task 4\n',
      'utf8'
    );

    const res = harvestArtifactMetadata(tmpDir);
    assert.equal(res.artifacts['task.md'].summary, 'Working on shader nodes');
    assert.deepEqual(res.taskProgress, { percent: 50, status: 'IN_PROGRESS', source: 'DERIVED' });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('harvestArtifactMetadata - Failure Path 1 & 2: invalid path throws TypeError', () => {
  assert.throws(() => harvestArtifactMetadata(''), {
    name: 'TypeError',
    message: /CRITICAL: artifactDirectoryPath must be a non-empty string\./
  });
  assert.throws(() => harvestArtifactMetadata(null), {
    name: 'TypeError',
    message: /CRITICAL: artifactDirectoryPath must be a non-empty string\./
  });
});

test('writeScratchSession & evaluateAutoElevation - Happy Path: creates thin scratch with summary and auto-elevates on feature branch', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-sess-'));
  try {
    const scratch = writeScratchSession(tmpDir, {
      conversationId: 'conv-12345678',
      lastEvent: 'PreInvocation',
      lastUserInput: '<USER_REQUEST>Investigate shader reflection bug</USER_REQUEST>',
      git: { branch: 'main', uncommittedFiles: 0 }
    });
    assert.equal(scratch.tier, 'SCRATCH');
    assert.equal(scratch.summary, 'Investigate shader reflection bug');

    const elevated = evaluateAutoElevation({
      ...scratch,
      git: { branch: 'fix/issue-42-water', uncommittedFiles: 2 }
    });
    assert.equal(elevated.tier, 'ATOMIC');
    assert.equal(elevated.elevationReason, 'feature_or_issue_branch');
    assert.equal(elevated.issue, '#42');
    assert.equal(elevated.title, 'Investigate shader reflection bug');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('writeScratchSession - Failure Path 1 & 2: missing payload or conversationId throws TypeError', () => {
  assert.throws(() => writeScratchSession('C:/tmp', null), {
    name: 'TypeError',
    message: /CRITICAL: payload must be a non-null object\./
  });
  assert.throws(
    () => writeScratchSession('C:/tmp', { conversationId: '', git: { branch: 'main' } }),
    {
      name: 'TypeError',
      message: /CRITICAL: payload\.conversationId must be a non-empty string\./
    }
  );
});

test('evaluateAutoElevation - Failure Path 1 & 2: invalid arguments throw TypeError', () => {
  assert.throws(() => evaluateAutoElevation(null), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a non-null object\./
  });
  assert.throws(() => evaluateAutoElevation([]), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a non-null object\./
  });
});

test('elevateSession, demoteSessionToScratch & updateSessionInline - Happy Path & Failure Paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-elevate-'));
  try {
    writeScratchSession(tmpDir, {
      conversationId: 'conv-9999',
      lastEvent: 'Stop',
      git: { branch: 'main', uncommittedFiles: 0 }
    });

    const atomic = elevateSession(tmpDir, 'conv-9999', {
      title: 'Implement Exporter',
      roadmapItemId: 'R3',
      issue: '#99'
    });
    assert.equal(atomic.tier, 'ATOMIC');
    assert.equal(atomic.title, 'Implement Exporter');

    const inlineUpdated = updateSessionInline(tmpDir, 'conv-9999', {
      title: 'GLTF Exporter v2',
      issue: '#105',
      roadmapItemId: 'R1'
    });
    assert.equal(inlineUpdated.title, 'GLTF Exporter v2');
    assert.equal(inlineUpdated.issue, '#105');
    assert.equal(inlineUpdated.roadmapItemId, 'R1');

    const demoted = demoteSessionToScratch(tmpDir, 'conv-9999');
    assert.equal(demoted.tier, 'SCRATCH_LOCKED');

    assert.throws(() => demoteSessionToScratch('', 'conv-9999'), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => demoteSessionToScratch(tmpDir, 'missing-id'), {
      name: 'Error',
      message: /CRITICAL: Session file not found/
    });
    assert.throws(() => updateSessionInline(tmpDir, 'conv-9999', null), {
      name: 'TypeError',
      message: /CRITICAL: patch must be a non-null object\./
    });
    assert.throws(() => updateSessionInline(tmpDir, '', {}), {
      name: 'TypeError',
      message: /CRITICAL: conversationId must be a non-empty string\./
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isTranscriptStepWorking - Happy Path: detects active tool call turn vs idle final response', () => {
  const now = Date.now();
  assert.equal(isTranscriptStepWorking({ type: 'USER_INPUT', status: 'DONE' }, now, now), true);
  assert.equal(isTranscriptStepWorking({ type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'run_command' }] }, now, now), true);
  assert.equal(isTranscriptStepWorking({ type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [] }, now, now), false);
  assert.equal(isTranscriptStepWorking({ type: 'USER_INPUT', status: 'DONE' }, now - 300_000, now), false);
});

test('isTranscriptStepWorking - Failure Path 1 & 2: invalid lastStep or timestamps throw TypeError', () => {
  assert.throws(() => isTranscriptStepWorking(null, 100, 100), {
    name: 'TypeError',
    message: /CRITICAL: lastStep must be a non-null object\./
  });
  assert.throws(() => isTranscriptStepWorking({ type: 'USER_INPUT' }, '100', 100), {
    name: 'TypeError',
    message: /CRITICAL: mtimeMs and nowMs must be numbers\./
  });
});

test('deriveSessionProgress - Happy Path & Failure Paths: computes stage and task progress', () => {
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-prog-'));
  try {
    fs.writeFileSync(path.join(tmpBrain, '02_concept.md'), '# Concept\n', 'utf8');
    fs.writeFileSync(path.join(tmpBrain, '06_promo.md'), '# Promo\n', 'utf8');
    const stageProg = deriveSessionProgress(tmpBrain);
    assert.equal(stageProg.percent, 65);
    assert.equal(stageProg.status, 'IN_PROGRESS');
    assert.equal(stageProg.source, 'DERIVED_STAGES');

    fs.writeFileSync(path.join(tmpBrain, 'task.md'), '- [x] Step 1\n- [x] Step 2\n- [x] Step 3\n- [ ] Step 4\n', 'utf8');
    const taskProg = deriveSessionProgress(tmpBrain);
    assert.equal(taskProg.percent, 75);
    assert.equal(taskProg.status, 'IN_PROGRESS');
    assert.equal(taskProg.source, 'DERIVED_TASKS');

    assert.throws(() => deriveSessionProgress(''), {
      name: 'TypeError',
      message: /CRITICAL: brainDir must be a non-empty string\./
    });
    assert.throws(() => deriveSessionProgress(null), {
      name: 'TypeError',
      message: /CRITICAL: brainDir must be a non-empty string\./
    });
  } finally {
    fs.rmSync(tmpBrain, { recursive: true, force: true });
  }
});

test('parseAgentProgressFromText - Happy Path & Failure Paths: extracts percentage and justification', () => {
  const est = parseAgentProgressFromText('**85%** — All creative writing, audio synthesis, artwork, and 1080p video rendering are complete through Stage 7.');
  assert.equal(est.percent, 85);
  assert.equal(est.status, 'IN_PROGRESS');
  assert.equal(est.source, 'AGENT_ESTIMATE');
  assert.match(est.reason, /All creative writing/);

  assert.equal(parseAgentProgressFromText(''), null);
  assert.equal(parseAgentProgressFromText('No percentage here'), null);
});

test('extractSessionSummaryFromBrain - Chronological Progress: newer stage artifact supersedes older agent estimate', () => {
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-chrono-'));
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-annot-chrono-'));
  try {
    const logsDir = path.join(tmpBrain, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    // Agent estimated 85% ten minutes ago
    const oldIso = new Date(Date.now() - 600_000).toISOString();
    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      JSON.stringify({
        step_index: 0,
        type: 'PLANNER_RESPONSE',
        created_at: oldIso,
        content: '**85%** — Completed through Stage 7.'
      }) + '\n',
      'utf8'
    );
    // Stage 8 artifact created just now
    fs.writeFileSync(path.join(tmpBrain, '08_youtube_manifest.md'), '# Stage 8\n', 'utf8');
    fs.writeFileSync(
      path.join(tmpBrain, '08_youtube_manifest.md.metadata.json'),
      JSON.stringify({ summary: 'Stage 8 YouTube upload complete.' }),
      'utf8'
    );

    const info = extractSessionSummaryFromBrain('conv-chrono', tmpBrain, null, tmpAnnot);
    assert.equal(info.derivedProgress.percent, 95);
    assert.equal(info.derivedProgress.source, 'DERIVED_STAGES');
    assert.match(info.derivedProgress.reason, /Stage 8 YouTube upload complete/);
  } finally {
    fs.rmSync(tmpBrain, { recursive: true, force: true });
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('isSessionWaitingForUser - Happy Path: detects artifact requestFeedback, ask_question, and explicit approval prompt', () => {
  assert.equal(
    isSessionWaitingForUser({
      isWorking: false,
      lastStep: { type: 'PLANNER_RESPONSE', content: 'Please review the concept structure above. Once approved, we will proceed.' },
      pendingAskQuestion: false,
      latestFeedbackReqMs: 2000,
      lastUserInputMs: 1000,
      lastSubagentSpawnMs: 0,
      pendingSubagentCount: 0
    }),
    true
  );
  assert.equal(
    isSessionWaitingForUser({
      isWorking: false,
      lastStep: { type: 'PLANNER_RESPONSE', content: 'Which audio format should I use?' },
      pendingAskQuestion: true,
      latestFeedbackReqMs: 0,
      lastUserInputMs: 1000,
      lastSubagentSpawnMs: 0,
      pendingSubagentCount: 0
    }),
    true
  );
});

test('isSessionWaitingForUser - Failure Path 1: returns false when subagents are pending or orchestrator pauses mid-pipeline without asking user', () => {
  assert.equal(
    isSessionWaitingForUser({
      isWorking: false,
      lastStep: { type: 'PLANNER_RESPONSE', content: '[Solony Progress: 27% — Segment 01 drafting and fact-checking complete; awaiting remaining 10 parallel segment clusters.]' },
      pendingAskQuestion: false,
      latestFeedbackReqMs: 1000,
      lastUserInputMs: 2000,
      lastSubagentSpawnMs: 3000,
      pendingSubagentCount: 0
    }),
    false
  );
  assert.equal(
    isSessionWaitingForUser({
      isWorking: false,
      lastStep: { type: 'PLANNER_RESPONSE', content: 'Please review once subagents finish.' },
      pendingAskQuestion: false,
      latestFeedbackReqMs: 2000,
      lastUserInputMs: 1000,
      lastSubagentSpawnMs: 2500,
      pendingSubagentCount: 3
    }),
    false
  );
});

test('isSessionWaitingForUser - Failure Path 2: throws TypeError on invalid state input', () => {
  assert.throws(() => isSessionWaitingForUser(null), /CRITICAL: state with boolean isWorking is required/);
  assert.throws(() => isSessionWaitingForUser({}), /CRITICAL: state with boolean isWorking is required/);
});

test('extractSessionSummaryFromBrain (R8.2) - Happy Path: incremental transcript tailing and cached metadata stay correct across polls', () => {
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-incr-'));
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-annot-incr-'));
  clearBrainInspectorCache();
  try {
    const logsDir = path.join(tmpBrain, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const transcript = path.join(logsDir, 'transcript.jsonl');
    const nowIso = new Date().toISOString();
    fs.writeFileSync(transcript, JSON.stringify({ type: 'USER_INPUT', created_at: nowIso, content: '<USER_REQUEST>First task</USER_REQUEST>' }) + '\n', 'utf8');
    fs.writeFileSync(path.join(tmpAnnot, 'conv-incr.pbtxt'), 'title:"Old Title"\n', 'utf8');

    const first = extractSessionSummaryFromBrain('conv-incr', tmpBrain, null, tmpAnnot);
    assert.equal(first.summary, 'Old Title');
    assert.equal(first.lastPrompt, 'First task');
    assert.equal(first.isWorking, true);

    // Append steps: a new user prompt and an ephemeral reminder (R8.1) before the model call
    fs.appendFileSync(transcript, JSON.stringify({ type: 'USER_INPUT', created_at: nowIso, content: '<USER_REQUEST>Second task</USER_REQUEST>' }) + '\n', 'utf8');
    fs.appendFileSync(transcript, JSON.stringify({ type: 'EPHEMERAL_MESSAGE', created_at: nowIso, content: '[Solony Checkpoint Rule] ...' }) + '\n', 'utf8');
    fs.writeFileSync(path.join(tmpAnnot, 'conv-incr.pbtxt'), 'title:"New Title" pinned:true\n', 'utf8');
    fs.writeFileSync(path.join(tmpBrain, 'plan.md.metadata.json'), JSON.stringify({ summary: 'Plan', requestFeedback: true, updatedAt: nowIso }), 'utf8');

    const second = extractSessionSummaryFromBrain('conv-incr', tmpBrain, null, tmpAnnot);
    assert.equal(second.summary, 'New Title');
    assert.equal(second.pinned, true);
    assert.equal(second.lastPrompt, 'Second task');
    assert.equal(second.artifactCount, 1);
    assert.equal(second.isWorking, true, 'EPHEMERAL_MESSAGE as last step means a model call is in flight');

    // Final answer asking a question -> idle and waiting for user
    fs.appendFileSync(transcript, JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: nowIso, content: 'Shall we proceed?', tool_calls: [] }) + '\n', 'utf8');
    const third = extractSessionSummaryFromBrain('conv-incr', tmpBrain, null, tmpAnnot);
    assert.equal(third.isWorking, false);
    assert.equal(third.isWaitingForUser, true);
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(tmpBrain, { recursive: true, force: true });
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('deriveSessionProgress (R8.2) - Failure Paths: cache invalidates when task.md changes and missing dirs return null', () => {
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-progcache-'));
  clearBrainInspectorCache();
  try {
    fs.writeFileSync(path.join(tmpBrain, 'task.md'), '- [x] A\n- [ ] B\n', 'utf8');
    assert.equal(deriveSessionProgress(tmpBrain).percent, 50);
    fs.writeFileSync(path.join(tmpBrain, 'task.md'), '- [x] A\n- [x] B\n- [ ] C\n- [ ] D\n- [ ] E\n', 'utf8');
    assert.equal(deriveSessionProgress(tmpBrain).percent, 40);
    assert.equal(deriveSessionProgress(path.join(tmpBrain, 'does-not-exist')), null);
  } finally {
    fs.rmSync(tmpBrain, { recursive: true, force: true });
  }
});

test('extractSessionSummaryFromBrain (R11 / #10) - Happy Path: collects sorted artifacts array alongside artifactCount', () => {
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r11-brain-'));
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r11-annot-'));
  clearBrainInspectorCache();
  try {
    fs.writeFileSync(path.join(tmpBrain, 'test_summary.md.metadata.json'), JSON.stringify({ summary: 'Test summary' }), 'utf8');
    fs.writeFileSync(path.join(tmpBrain, 'architecture_plan.md.metadata.json'), JSON.stringify({ summary: 'Arch plan' }), 'utf8');
    fs.writeFileSync(path.join(tmpBrain, 'benchmark_results.md.metadata.json'), JSON.stringify({ summary: 'Benchmarks' }), 'utf8');

    const res = extractSessionSummaryFromBrain('conv-r11-artifacts', tmpBrain, null, tmpAnnot);
    assert.equal(res.artifactCount, 3);
    assert.deepEqual(res.artifacts, ['architecture_plan.md', 'benchmark_results.md', 'test_summary.md']);
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(tmpBrain, { recursive: true, force: true });
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('archiveSession (R12 / #11) - Happy Path: updates .pbtxt annotation with archived:true and timestamp and marks session JSON as ARCHIVED', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r12-root-'));
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r12-annot-'));
  clearBrainInspectorCache();
  try {
    writeScratchSession(tmpRoot, {
      conversationId: 'conv-r12-arch',
      lastEvent: 'Stop',
      git: { branch: 'feat/r12', uncommittedFiles: 0 }
    });
    elevateSession(tmpRoot, 'conv-r12-arch', {
      title: '[R12] Archive worker session',
      roadmapItemId: 'R12',
      issue: '#11'
    });
    fs.writeFileSync(
      path.join(tmpAnnot, 'conv-r12-arch.pbtxt'),
      'title:"[R12] Archive worker session" last_user_view_time:{seconds:1794170000 nanos:0}\n',
      'utf8'
    );

    const result = archiveSession(tmpRoot, 'conv-r12-arch', {
      annotationsDir: tmpAnnot,
      epochSeconds: 1794180000
    });

    assert.equal(result.session.archived, true);
    assert.equal(result.session.status, 'ARCHIVED');
    assert.equal(result.session.isWorking, false);
    assert.ok(result.session.archivedAt);

    const rawPbtxt = fs.readFileSync(result.pbtxtPath, 'utf8');
    assert.match(rawPbtxt, /\barchived:true\b/);
    assert.match(rawPbtxt, /\barchival_status_timestamp:\{seconds:1794180000 nanos:0\}/);

    const meta = readAnnotationMetadata('conv-r12-arch', tmpAnnot);
    assert.equal(meta.archived, true);
    assert.equal(meta.annotationTitle, '[R12] Archive worker session');
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('archiveSession (R12 / #11) - Failure Path 1 & 2: invalid canonicalRoot, conversationId, or options throws TypeError', () => {
  assert.throws(() => archiveSession('', 'conv-1'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => archiveSession('C:/tmp', '   '), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });
  assert.throws(() => archiveSession('C:/tmp', 'conv-1', null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => archiveSession('C:/tmp', 'conv-1', { annotationsDir: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.annotationsDir must be a string or null when provided\./
  });
});

test('detectSubagentFromBrain - Happy Path & Edge Cases: detects parent message sidecar before SessionStart', () => {
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-brain-subagent-'));
  try {
    // Edge case: empty brain dir is not a subagent
    const emptyResult = detectSubagentFromBrain('conv-top', tmpBrain);
    assert.deepEqual(emptyResult, { isSubagent: false, parentConversationId: null });

    // Happy Path: message sidecar with "Message from Parent Agent"
    const messagesDir = path.join(tmpBrain, '.system_generated', 'messages');
    fs.mkdirSync(messagesDir, { recursive: true });
    fs.writeFileSync(
      path.join(messagesDir, 'parent-msg.json'),
      JSON.stringify({
        id: 'msg-1',
        sender: 'parent-conv-99',
        recipient: 'subagent-conv-1',
        renderDetails: { messageTitle: 'Message from Parent Agent' },
        sourceMetadata: {
          tool: {
            conversationId: 'parent-conv-99',
            toolCall: { name: 'invoke_subagent' }
          }
        }
      }),
      'utf8'
    );

    const subResult = detectSubagentFromBrain('subagent-conv-1', tmpBrain);
    assert.equal(subResult.isSubagent, true);
    assert.equal(subResult.parentConversationId, 'parent-conv-99');

    // Edge Case / Parent Orchestrator: receives messages from child subagents
    const parentMessagesDir = path.join(tmpBrain, '.system_generated', 'messages');
    fs.writeFileSync(
      path.join(parentMessagesDir, 'child-to-parent.json'),
      JSON.stringify({
        id: 'msg-child-1',
        sender: 'subagent-conv-1',
        recipient: 'parent-conv-99',
        renderDetails: { messageTitle: 'Message from narrative_editor (stage3_narrative_editor)' },
        sourceMetadata: {
          tool: {
            conversationId: 'subagent-conv-1',
            toolCall: { name: 'send_message' }
          }
        }
      }),
      'utf8'
    );
    const parentResult = detectSubagentFromBrain('parent-conv-99', tmpBrain);
    assert.equal(parentResult.isSubagent, false);
    assert.equal(parentResult.parentConversationId, null);
  } finally {
    fs.rmSync(tmpBrain, { recursive: true, force: true });
  }
});

test('detectSubagentFromBrain - Failure Path 1 & 2: invalid conversationId or explicitBrainDir throws TypeError', () => {
  assert.throws(() => detectSubagentFromBrain('', null), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });
  assert.throws(() => detectSubagentFromBrain('conv-1', 42), {
    name: 'TypeError',
    message: /CRITICAL: explicitBrainDir must be a string or null\./
  });
});

test('normalizeCheckpointStatus & parseAgentProgressFromText (R4 / #20) - Happy Path: parses explicit checkpoint status enum and defaults legacy tags cleanly', () => {
  assert.deepEqual(CHECKPOINT_STATUS_VALUES, ['IN_PROGRESS', 'WAITING_FOR_USER', 'BLOCKED', 'COMPLETED']);
  assert.equal(normalizeCheckpointStatus('IN_PROGRESS', 35), 'IN_PROGRESS');
  assert.equal(normalizeCheckpointStatus('WAITING_FOR_USER', 40), 'WAITING_FOR_USER');
  assert.equal(normalizeCheckpointStatus('BLOCKED', 60), 'BLOCKED');
  assert.equal(normalizeCheckpointStatus('COMPLETED', 100), 'COMPLETED');
  // Legacy fallback: null/omitted status defaults to COMPLETED when percent === 100 and IN_PROGRESS when percent < 100
  assert.equal(normalizeCheckpointStatus(null, 100), 'COMPLETED');
  assert.equal(normalizeCheckpointStatus(undefined, 75), 'IN_PROGRESS');

  const inProg = parseAgentProgressFromText('[Solony Progress: 45% | IN_PROGRESS — Completed Stage 4 audio synthesis and starting Stage 5.]', 12345);
  assert.deepEqual(inProg, {
    percent: 45,
    status: 'IN_PROGRESS',
    reason: 'Completed Stage 4 audio synthesis and starting Stage 5.',
    source: 'AGENT_ESTIMATE',
    updatedAtMs: 12345
  });

  const waiting = parseAgentProgressFromText('[Solony Progress: 60% | WAITING_FOR_USER — Paused awaiting user approval on implementation_plan.md.]', 20000);
  assert.deepEqual(waiting, {
    percent: 60,
    status: 'WAITING_FOR_USER',
    reason: 'Paused awaiting user approval on implementation_plan.md.',
    source: 'AGENT_ESTIMATE',
    updatedAtMs: 20000
  });

  const blocked = parseAgentProgressFromText('[Solony Progress: 50% | BLOCKED — Merge conflict on src/core/brain-inspector.mjs requires resolution.]', 30000);
  assert.deepEqual(blocked, {
    percent: 50,
    status: 'BLOCKED',
    reason: 'Merge conflict on src/core/brain-inspector.mjs requires resolution.',
    source: 'AGENT_ESTIMATE',
    updatedAtMs: 30000
  });

  const completed = parseAgentProgressFromText('[Solony Progress: 100% | COMPLETED — All unit tests passing and milestone R4 shipped.]', 40000);
  assert.deepEqual(completed, {
    percent: 100,
    status: 'COMPLETED',
    reason: 'All unit tests passing and milestone R4 shipped.',
    source: 'AGENT_ESTIMATE',
    updatedAtMs: 40000
  });

  // Backward compatibility: legacy checkpoint tag without "| <STATUS>"
  const legacyMid = parseAgentProgressFromText('[Solony Progress: 30% — Completed Stage 8; uploaded all 8 commentary videos.]', 50000);
  assert.equal(legacyMid.percent, 30);
  assert.equal(legacyMid.status, 'IN_PROGRESS');
  assert.equal(legacyMid.reason, 'Completed Stage 8; uploaded all 8 commentary videos.');

  const legacyDone = parseAgentProgressFromText('[Solony Progress: 100% — Finished all tasks.]', 60000);
  assert.equal(legacyDone.percent, 100);
  assert.equal(legacyDone.status, 'COMPLETED');
  assert.equal(legacyDone.reason, 'Finished all tasks.');
});

test('normalizeCheckpointStatus (R4 / #20) - Failure Path 1 & 2: non-string rawStatus or non-numeric percent throws TypeError', () => {
  assert.throws(() => normalizeCheckpointStatus(123, 50), {
    name: 'TypeError',
    message: /CRITICAL: rawStatus must be a string, null, or undefined\./
  });
  assert.throws(() => normalizeCheckpointStatus('IN_PROGRESS', '50'), {
    name: 'TypeError',
    message: /CRITICAL: percent must be a valid number between 0 and 100\./
  });
  assert.throws(() => normalizeCheckpointStatus('IN_PROGRESS', Number.NaN), {
    name: 'TypeError',
    message: /CRITICAL: percent must be a valid number between 0 and 100\./
  });
});

test('extractSessionSummaryFromBrain (R4 / #20) - Happy Path: explicit WAITING_FOR_USER checkpoint tag sets isWaitingForUser=true when idle', () => {
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r4-brain-'));
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r4-annot-'));
  clearBrainInspectorCache();
  try {
    const logsDir = path.join(tmpBrain, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const nowIso = new Date().toISOString();
    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      JSON.stringify({
        step_index: 0,
        type: 'PLANNER_RESPONSE',
        created_at: nowIso,
        tool_calls: [],
        content: 'I have prepared the migration options.\n\n[Solony Progress: 40% | WAITING_FOR_USER — Paused for user selection on database schema option.]'
      }) + '\n',
      'utf8'
    );

    const summary = extractSessionSummaryFromBrain('conv-r4-wait', tmpBrain, null, tmpAnnot);
    assert.equal(summary.isWorking, false);
    assert.equal(summary.isWaitingForUser, true);
    assert.equal(summary.derivedProgress.percent, 40);
    assert.equal(summary.derivedProgress.status, 'WAITING_FOR_USER');
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(tmpBrain, { recursive: true, force: true });
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('cleanPromptText (#41) - Happy Path: preserves full untruncated messages by default and truncates only when explicit maxLen is requested', () => {
  const longPrompt = 'Design and implement a completely untruncated worker card narrative tooltip system so long instructions, architecture notes, and artifact references remain 100% readable when hovered in the Solony board even beyond 220 characters total.';
  assert.ok(longPrompt.length > 220);

  assert.equal(
    cleanPromptText(`<USER_REQUEST>\n  ${longPrompt}\n</USER_REQUEST>`),
    longPrompt
  );
  assert.equal(cleanPromptText(longPrompt, 50).length, 50);
  assert.ok(cleanPromptText(longPrompt, 50).endsWith('…'));
  assert.equal(cleanPromptText(null), '');
});

test('cleanPromptText (#41) - Failure Path 1 & 2: invalid maxLen throws TypeError', () => {
  assert.throws(() => cleanPromptText('hello world', 1), {
    name: 'TypeError',
    message: /CRITICAL: maxLen must be a finite number greater than 1, null, or undefined\./
  });
  assert.throws(() => cleanPromptText('hello world', '100'), {
    name: 'TypeError',
    message: /CRITICAL: maxLen must be a finite number greater than 1, null, or undefined\./
  });
  assert.throws(() => cleanPromptText('hello world', Number.POSITIVE_INFINITY), {
    name: 'TypeError',
    message: /CRITICAL: maxLen must be a finite number greater than 1, null, or undefined\./
  });
});

test('extractSessionSummaryFromBrain & getWorkspaceBoardState (#41) - Happy Path & Edge Case: preserves full >200-char prompts and heals legacy truncated session fields', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r12-untrunc-'));
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r12-brain-'));
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r12-annot-'));
  clearBrainInspectorCache();
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-r12', name: 'Untruncated Test', description: '' });
    const logsDir = path.join(tmpBrain, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const fullPrompt = 'Ensure every single word in the user request survives transcript folding, artifact metadata inspection, and portfolio aggregation so hovering a clamped card narrative displays the complete message rather than a cut-off ellipsis string.';
    assert.ok(fullPrompt.length > 220);

    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        created_at: new Date().toISOString(),
        content: `<USER_REQUEST>${fullPrompt}</USER_REQUEST>`
      }) + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpBrain, '01_architecture.md.metadata.json'),
      JSON.stringify({
        summary: 'Stage 1 architectural blueprint covering pipeline decomposition, strict input validation, and live UI DOM reconciliation without truncation.',
        requestFeedback: false,
        updatedAt: new Date().toISOString()
      }),
      'utf8'
    );

    const extracted = extractSessionSummaryFromBrain('conv-untrunc-1', tmpBrain, fullPrompt, tmpAnnot);
    assert.equal(extracted.firstPrompt, fullPrompt);
    assert.equal(extracted.latestPrompt, fullPrompt);
    assert.equal(extracted.lastPrompt, fullPrompt);
    assert.equal(extracted.summary, fullPrompt);

    // Simulate legacy session file persisted with an older 110-char ellipsis truncation
    const truncatedPrefix = `${fullPrompt.slice(0, 109)}…`;
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', 'conv-untrunc-1.json');
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: 'conv-untrunc-1',
        workspaceRoot: tmpDir,
        artifactDirectoryPath: tmpBrain,
        tier: 'ATOMIC',
        title: '[R12] Tooltip Fidelity',
        summary: truncatedPrefix,
        lastPrompt: truncatedPrefix,
        archiveWrapUp: {
          active: true,
          currentStepId: 'push',
          currentStepIndex: 4,
          totalSteps: 5,
          message: '⏳ Wrap-up (4/5): Pushing main to origin…'
        },
        git: { branch: 'feat/r12-tooltip', uncommittedFiles: 0 }
      }),
      'utf8'
    );

    const board = getWorkspaceBoardState(tmpDir);
    assert.equal(board.atomicProjects.length, 1);
    const enriched = board.atomicProjects[0];
    assert.equal(enriched.lastPrompt, fullPrompt);
    assert.equal(enriched.summary, fullPrompt);
    assert.equal(enriched.archiveWrapUp.currentStepId, 'push');
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(tmpBrain, { recursive: true, force: true });
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('evaluateAutoElevation & elevateSession (R13) - Happy Path: extracts multiple issues and respects explicit issues over stale annotations', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-sess-multi-'));
  try {
    const elevatedBranch = evaluateAutoElevation(
      {
        conversationId: 'conv-branch-multi',
        tier: 'SCRATCH',
        git: { branch: 'feat/#33-gh-34', uncommittedFiles: 1 },
        artifacts: {}
      },
      []
    );
    assert.equal(elevatedBranch.tier, 'ATOMIC');
    assert.equal(elevatedBranch.issue, '#33');
    assert.deepEqual(elevatedBranch.issues, ['#33', '#34']);

    const upgradedLegacy = evaluateAutoElevation(
      {
        conversationId: 'conv-legacy-multi',
        tier: 'ATOMIC',
        issue: '#33',
        annotationTitle: '[R10][#33][#34] Card Polish',
        git: { branch: 'main', uncommittedFiles: 0 },
        artifacts: {}
      },
      []
    );
    assert.equal(upgradedLegacy.issue, '#33');
    assert.deepEqual(upgradedLegacy.issues, ['#33', '#34']);

    const explicitPreserved = evaluateAutoElevation(
      {
        conversationId: 'conv-explicit-multi',
        tier: 'ATOMIC',
        issue: '#35',
        issues: ['#35'],
        annotationTitle: '[R10][#33][#34] Stale Title',
        git: { branch: 'main', uncommittedFiles: 0 },
        artifacts: {}
      },
      []
    );
    assert.deepEqual(explicitPreserved.issues, ['#35']);

    const clearedPreserved = evaluateAutoElevation(
      {
        conversationId: 'conv-cleared-multi',
        tier: 'ATOMIC',
        issue: null,
        issues: [],
        issuesExplicit: true,
        annotationTitle: '[R10][#33] Ignored',
        git: { branch: 'feat/issue-34', uncommittedFiles: 0 },
        artifacts: {}
      },
      []
    );
    assert.equal(clearedPreserved.issue, null);
    assert.deepEqual(clearedPreserved.issues, []);
    assert.equal(clearedPreserved.issuesExplicit, true);

    const saved = elevateSession(tmpDir, 'conv-elev-multi', {
      title: 'Multi Issue Elevation',
      roadmapItemId: 'R13',
      issues: ['#35', '#33', '#34']
    });
    assert.equal(saved.issue, '#33');
    assert.deepEqual(saved.issues, ['#33', '#34', '#35']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('R16 (#42) stripLauncherMetadataTags & cleanPromptText - Happy Path: strips complete and truncated launcher metadata brackets BEFORE maxLen truncation and heals legacy sessions', () => {
  const rawLaunchedPrompt = [
    'Start an Atomic Project addressing Roadmap Milestone [R16] Strip Launcher Metadata Brackets from Worker Card Narratives.',
    '[Execution Model Preference: gemini-4-carbon-medium]',
    '[Worktree Isolation: C:/Users/lukas/Desktop/solony/.solony/worktrees/r16-strip-launcher-metadata-brackets on branch feat/r16 — commit your changes to feat/r16; leave merging into main to the user via the Solony UI]'
  ].join('\n');

  assert.equal(
    stripLauncherMetadataTags(rawLaunchedPrompt),
    'Start an Atomic Project addressing Roadmap Milestone [R16] Strip Launcher Metadata Brackets from Worker Card Narratives.'
  );
  assert.equal(
    stripLauncherMetadataTags('Start an Atomic Project addressing Fix #25. [Execution Mo…'),
    'Start an Atomic Project addressing Fix #25.'
  );
  assert.equal(
    stripLauncherMetadataTags('Start an Atomic Project addressing Fix #26. [Execution Model Preferenc…'),
    'Start an Atomic Project addressing Fix #26.'
  );
  assert.equal(
    stripLauncherMetadataTags('Start an Atomic Project addressing Fix #25. [Execution Model Preference: gemini-3.8-flash-medium] [Worktree I…'),
    'Start an Atomic Project addressing Fix #25.'
  );
  // Preserves legitimate milestone/issue brackets and code expressions
  assert.equal(
    stripLauncherMetadataTags('[R16][#42] Keep milestone tags and arr[idx'),
    '[R16][#42] Keep milestone tags and arr[idx'
  );

  // Strips metadata BEFORE applying maxLen so custom instructions survive instead of slicing inside metadata
  const promptWithInstructions = `${rawLaunchedPrompt}\n\nAdditional Instructions:\nEnsure dark slate contrast passes AA.`;
  assert.ok(promptWithInstructions.length > 350);
  const cleanedBounded = cleanPromptText(promptWithInstructions, 190);
  assert.doesNotMatch(cleanedBounded, /Execution Model|Worktree Isolation/);
  assert.match(cleanedBounded, /Additional Instructions: Ensure dark slate contrast passes AA\./);

  // Unclosed <USER_REQUEST> wrapper from truncated transcripts is also stripped cleanly
  assert.equal(
    cleanPromptText('Context prefix\n<USER_REQUEST>Start an Atomic Project addressing Fix #42. [Execution Mo…'),
    'Start an Atomic Project addressing Fix #42.'
  );

  // Legacy session JSON with truncated '[Execution Mo…' in lastPrompt is healed by getWorkspaceBoardState
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r16-ws-'));
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws-r16', name: 'R16 Test', description: '' });
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'sessions', 'conv-r16-legacy.json'),
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: 'conv-r16-legacy',
        workspaceRoot: tmpDir,
        tier: 'ATOMIC',
        title: '[R16][#42] Strip Launcher Metadata Brackets',
        summary: '[R16][#42] Strip Launcher Metadata Brackets [Execution Mo…',
        lastPrompt: 'Start an Atomic Project addressing Roadmap Milestone [R16] Strip Launcher Metadata Brackets. [Execution Mo…',
        git: { branch: 'feat/r16', uncommittedFiles: 0 }
      }),
      'utf8'
    );
    const board = getWorkspaceBoardState(tmpDir);
    assert.equal(board.atomicProjects.length, 1);
    assert.equal(
      board.atomicProjects[0].lastPrompt,
      'Start an Atomic Project addressing Roadmap Milestone [R16] Strip Launcher Metadata Brackets.'
    );
    assert.equal(
      board.atomicProjects[0].summary,
      '[R16][#42] Strip Launcher Metadata Brackets'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('elevateSession (R13) - Failure Path 1 & 2: invalid issues types or tokens throw TypeError/Error', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-elev-fail-'));
  try {
    assert.throws(() => elevateSession(tmpDir, 'conv-fail-1', { issues: {} }), {
      name: 'TypeError',
      message: /CRITICAL: issues must be a string, positive integer, Array, or null\./
    });
    assert.throws(() => elevateSession(tmpDir, 'conv-fail-2', { issues: ['#33', 'bad-ref'] }), {
      name: 'Error',
      message: /CRITICAL: Invalid GitHub issue reference 'bad-ref'/
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('updateSessionInline (R13) - Happy Path & Failure Paths: persists multi-issue patch, sets issuesExplicit on clear, and validates inputs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-inline-multi-'));
  try {
    elevateSession(tmpDir, 'conv-inline-1', {
      title: 'Inline Test',
      roadmapItemId: 'R13',
      issues: ['#33']
    });

    const multiUpdated = updateSessionInline(tmpDir, 'conv-inline-1', {
      issues: ['#36', '#34', '#33']
    });
    assert.equal(multiUpdated.issue, '#33');
    assert.deepEqual(multiUpdated.issues, ['#33', '#34', '#36']);
    assert.equal(multiUpdated.issuesExplicit, false);

    const cleared = updateSessionInline(tmpDir, 'conv-inline-1', {
      issues: []
    });
    assert.equal(cleared.issue, null);
    assert.deepEqual(cleared.issues, []);
    assert.equal(cleared.issuesExplicit, true);

    assert.throws(() => updateSessionInline(tmpDir, 'conv-inline-1', { issues: { bad: true } }), {
      name: 'TypeError',
      message: /CRITICAL: issues must be a string, positive integer, Array, or null\./
    });
    assert.throws(() => updateSessionInline(tmpDir, 'conv-inline-1', { issue: '#0' }), {
      name: 'Error',
      message: /CRITICAL: Invalid GitHub issue reference/
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('R16 (#42) stripLauncherMetadataTags & cleanPromptText - Failure Path 1 & 2: invalid types throw TypeError', () => {
  assert.throws(() => stripLauncherMetadataTags(null), {
    name: 'TypeError',
    message: /CRITICAL: rawText must be a string\./
  });
  assert.throws(() => stripLauncherMetadataTags(12345), {
    name: 'TypeError',
    message: /CRITICAL: rawText must be a string\./
  });
  assert.throws(() => cleanPromptText('valid', 1), {
    name: 'TypeError',
    message: /CRITICAL: maxLen must be a finite number greater than 1, null, or undefined\./
  });
});

test('evaluateAutoElevation (R19 / #49) - Happy Path & Failure Paths: preserves non-empty stored issues even when issuesExplicit is true, and validates inputs', () => {
  const preserved = evaluateAutoElevation(
    {
      conversationId: 'conv-r19-explicit-nonempty',
      tier: 'ATOMIC',
      issue: null,
      issues: ['#8', '#1'],
      issuesExplicit: true,
      annotationTitle: '[R1][#99] Stale Title',
      git: { branch: 'feat/issue-77', uncommittedFiles: 0 },
      artifacts: {}
    },
    []
  );
  assert.equal(preserved.issue, '#1');
  assert.deepEqual(preserved.issues, ['#1', '#8']);
  assert.equal(preserved.issuesExplicit, false);

  const cleared = evaluateAutoElevation(
    {
      conversationId: 'conv-r19-explicit-empty',
      tier: 'ATOMIC',
      issue: null,
      issues: [],
      issuesExplicit: true,
      annotationTitle: '[R1][#99] Ignored Title',
      git: { branch: 'feat/issue-77', uncommittedFiles: 0 },
      artifacts: {}
    },
    []
  );
  assert.equal(cleared.issue, null);
  assert.deepEqual(cleared.issues, []);
  assert.equal(cleared.issuesExplicit, true);

  assert.throws(() => evaluateAutoElevation(null), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a non-null object\./
  });
  assert.throws(() => evaluateAutoElevation('not-an-object'), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a non-null object\./
  });
});

test('R45 (#85) updateSessionInline isMinimized persistence - Happy Path & Failure Paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r45-min-'));
  try {
    elevateSession(tmpDir, 'conv-r45-1', {
      title: 'Minimized Persistence Test',
      roadmapItemId: 'R45',
      issues: ['#85']
    });

    const minTrue = updateSessionInline(tmpDir, 'conv-r45-1', { isMinimized: true });
    assert.equal(minTrue.isMinimized, true);

    const diskAfterTrue = JSON.parse(fs.readFileSync(path.join(tmpDir, '.solony', 'sessions', 'conv-r45-1.json'), 'utf8'));
    assert.equal(diskAfterTrue.isMinimized, true);

    const minFalse = updateSessionInline(tmpDir, 'conv-r45-1', { isMinimized: false });
    assert.equal(minFalse.isMinimized, false);

    const diskAfterFalse = JSON.parse(fs.readFileSync(path.join(tmpDir, '.solony', 'sessions', 'conv-r45-1.json'), 'utf8'));
    assert.equal(diskAfterFalse.isMinimized, false);

    // Failure Path 1: string instead of boolean
    assert.throws(() => updateSessionInline(tmpDir, 'conv-r45-1', { isMinimized: 'true' }), {
      name: 'TypeError',
      message: /CRITICAL: patch\.isMinimized must be a boolean when provided\./
    });

    // Failure Path 2: number instead of boolean
    assert.throws(() => updateSessionInline(tmpDir, 'conv-r45-1', { isMinimized: 1 }), {
      name: 'TypeError',
      message: /CRITICAL: patch\.isMinimized must be a boolean when provided\./
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
