import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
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
import { clearBrainInspectorCache } from '../src/core/brain-inspector.mjs';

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
    assert.deepEqual(res.taskProgress, { percent: 50, source: 'DERIVED' });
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

    const elevated = evaluateAutoElevation(
      {
        ...scratch,
        git: { branch: 'fix/issue-42-water', uncommittedFiles: 2 }
      },
      []
    );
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
  assert.throws(() => evaluateAutoElevation(null, []), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a non-null object\./
  });
  assert.throws(() => evaluateAutoElevation({}, null), {
    name: 'TypeError',
    message: /CRITICAL: clusters must be an Array\./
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
    assert.equal(demoted.clusterId, null);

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
    assert.equal(stageProg.source, 'DERIVED_STAGES');

    fs.writeFileSync(path.join(tmpBrain, 'task.md'), '- [x] Step 1\n- [x] Step 2\n- [x] Step 3\n- [ ] Step 4\n', 'utf8');
    const taskProg = deriveSessionProgress(tmpBrain);
    assert.equal(taskProg.percent, 75);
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
