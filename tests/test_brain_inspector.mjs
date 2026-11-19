import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  clearBrainInspectorCache,
  extractSessionSummaryFromBrain,
  isChildSubagentWorking,
  isTranscriptStepWorking
} from '../src/core/brain-inspector.mjs';

function writeJsonlSteps(brainDir, steps, mtimeMs = null) {
  const logsDir = path.join(brainDir, '.system_generated', 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const filePath = path.join(logsDir, 'transcript.jsonl');
  const text = steps.map((s) => JSON.stringify(s)).join('\n') + '\n';
  fs.writeFileSync(filePath, text, 'utf8');
  if (typeof mtimeMs === 'number') {
    const sec = mtimeMs / 1000;
    fs.utimesSync(filePath, sec, sec);
  }
  return filePath;
}

test('isChildSubagentWorking (R47 / #86) - Happy Path: keeps parent orchestrator isWorking=true when direct or nested subagents run >10m', () => {
  const brainsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r47-brains-'));
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r47-annot-'));
  clearBrainInspectorCache();
  try {
    const nowMs = Date.now();
    const twentyMinAgoMs = nowMs - 20 * 60_000;
    const fifteenMinAgoMs = nowMs - 15 * 60_000;
    const twentySecAgoMs = nowMs - 20_000;

    const parentId = 'parent-orch-r47';
    const stageOrchId = 'stage-orch-r47';
    const workerId = 'worker-leaf-r47';

    const parentBrain = path.join(brainsRoot, parentId);
    const stageBrain = path.join(brainsRoot, stageOrchId);
    const workerBrain = path.join(brainsRoot, workerId);

    // 1. Leaf worker actively executing a tool call 20 seconds ago
    const workerTranscript = writeJsonlSteps(
      workerBrain,
      [
        {
          type: 'SYSTEM_MESSAGE',
          created_at: new Date(fifteenMinAgoMs).toISOString(),
          content: `[Message] sender=${stageOrchId} content=Assigned Working Directory: C:/wt`
        },
        {
          type: 'PLANNER_RESPONSE',
          created_at: new Date(twentySecAgoMs).toISOString(),
          tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }]
        }
      ],
      twentySecAgoMs
    );

    // 2. Stage orchestrator idle for 15 minutes waiting on workerId
    const stageTranscript = writeJsonlSteps(
      stageBrain,
      [
        {
          type: 'SYSTEM_MESSAGE',
          created_at: new Date(twentyMinAgoMs).toISOString(),
          content: `[Message] sender=${parentId} content=Mode: stage`
        },
        {
          type: 'GENERIC',
          created_at: new Date(fifteenMinAgoMs).toISOString(),
          content: `Created the following subagent:\n{\n  "conversationId": "${workerId}",\n  "logAbsoluteUri": "${pathToFileURL(workerTranscript).href}"\n}`
        },
        {
          type: 'PLANNER_RESPONSE',
          created_at: new Date(fifteenMinAgoMs).toISOString(),
          content: 'Dispatched leaf worker; awaiting completion.',
          tool_calls: []
        }
      ],
      fifteenMinAgoMs
    );

    // 3. Parent orchestrator idle for 20 minutes (>10m!) waiting on stageOrchId
    writeJsonlSteps(
      parentBrain,
      [
        {
          type: 'USER_INPUT',
          created_at: new Date(twentyMinAgoMs - 5_000).toISOString(),
          content: '<USER_REQUEST>Run Stage 3 pipeline</USER_REQUEST>'
        },
        {
          type: 'GENERIC',
          created_at: new Date(twentyMinAgoMs).toISOString(),
          content: `Created the following subagent:\n{\n  "conversationId": "${stageOrchId}",\n  "logAbsoluteUri": "${pathToFileURL(stageTranscript).href}"\n}`
        },
        {
          type: 'PLANNER_RESPONSE',
          created_at: new Date(twentyMinAgoMs).toISOString(),
          content: 'Stage 3 is running; I will present 03_script.md for review once complete.',
          tool_calls: []
        }
      ],
      twentyMinAgoMs
    );

    assert.equal(
      isChildSubagentWorking(stageOrchId, {
        nowMs,
        parentBrainDir: parentBrain,
        dispatchedAtMs: twentyMinAgoMs,
        parentMtimeMs: twentyMinAgoMs
      }),
      true
    );

    const summaryWhileRunning = extractSessionSummaryFromBrain(parentId, parentBrain, null, tmpAnnot);
    assert.equal(summaryWhileRunning.isWorking, true, 'parent stays isWorking=true even 20m after parent transcript mtime');
    assert.equal(summaryWhileRunning.isWaitingForUser, false);

    // 4. Once leaf worker finishes and stageOrchId goes idle without active children, isWorking drops to false
    writeJsonlSteps(
      workerBrain,
      [
        {
          type: 'SYSTEM_MESSAGE',
          created_at: new Date(fifteenMinAgoMs).toISOString(),
          content: `[Message] sender=${stageOrchId} content=Assigned Working Directory: C:/wt`
        },
        {
          type: 'PLANNER_RESPONSE',
          created_at: new Date(twentySecAgoMs).toISOString(),
          content: 'Completed work.',
          tool_calls: []
        }
      ],
      twentySecAgoMs
    );
    clearBrainInspectorCache();

    const summaryAfterIdle = extractSessionSummaryFromBrain(parentId, parentBrain, null, tmpAnnot);
    assert.equal(summaryAfterIdle.isWorking, false);
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(brainsRoot, { recursive: true, force: true });
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('extractSessionSummaryFromBrain (R47 / #86) - Happy Path: handles parallel invoke_subagent batches, send_message revivals, run_workflow / background tasks, and swarm without daemon false positives', () => {
  const brainsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r47-modes-'));
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r47-modes-annot-'));
  clearBrainInspectorCache();
  try {
    const nowMs = Date.now();
    const twelveMinAgoMs = nowMs - 12 * 60_000;
    const tenSecAgoMs = nowMs - 10_000;

    // A. Parallel invoke_subagent in one GENERIC block + send_message revival
    const orchA = 'orch-parallel-send';
    const sub1 = 'sub-fast-1';
    const sub2 = 'sub-slow-2';
    const orchABrain = path.join(brainsRoot, orchA);
    const sub1Brain = path.join(brainsRoot, sub1);
    const sub2Brain = path.join(brainsRoot, sub2);

    writeJsonlSteps(
      sub1Brain,
      [
        { type: 'SYSTEM_MESSAGE', created_at: new Date(twelveMinAgoMs).toISOString(), content: `[Message] sender=${orchA} content=work` },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs + 5_000).toISOString(), content: 'Done.', tool_calls: [] }
      ],
      twelveMinAgoMs + 5_000
    );
    writeJsonlSteps(
      sub2Brain,
      [
        { type: 'SYSTEM_MESSAGE', created_at: new Date(twelveMinAgoMs).toISOString(), content: `[Message] sender=${orchA} content=work` },
        { type: 'GENERIC', created_at: new Date(tenSecAgoMs).toISOString(), content: 'Still processing...' }
      ],
      tenSecAgoMs
    );
    writeJsonlSteps(
      orchABrain,
      [
        { type: 'USER_INPUT', created_at: new Date(twelveMinAgoMs - 2_000).toISOString(), content: '<USER_REQUEST>Fan out</USER_REQUEST>' },
        {
          type: 'GENERIC',
          created_at: new Date(twelveMinAgoMs).toISOString(),
          content: [
            `Created the following subagent:\n{\n  "conversationId": "${sub1}"\n}`,
            `Created the following subagent:\n{\n  "conversationId": "${sub2}"\n}`
          ].join('\n')
        },
        { type: 'SYSTEM_MESSAGE', created_at: new Date(twelveMinAgoMs + 6_000).toISOString(), content: `[Message] sender=${sub1} content=sub1 finished` },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs + 7_000).toISOString(), content: 'Waiting on sub2.', tool_calls: [] }
      ],
      twelveMinAgoMs + 7_000
    );

    const parallelRes = extractSessionSummaryFromBrain(orchA, orchABrain, null, tmpAnnot);
    assert.equal(parallelRes.isWorking, true, '2nd subagent in batched GENERIC step keeps parent active >12m');

    // Finish sub2, then revive sub1 via send_message and make sub1 active
    writeJsonlSteps(
      sub1Brain,
      [
        { type: 'SYSTEM_MESSAGE', created_at: new Date(tenSecAgoMs).toISOString(), content: `[Message] sender=${orchA} content=revision` },
        { type: 'GENERIC', created_at: new Date(tenSecAgoMs).toISOString(), content: 'Revising...' }
      ],
      tenSecAgoMs
    );
    writeJsonlSteps(
      orchABrain,
      [
        { type: 'USER_INPUT', created_at: new Date(twelveMinAgoMs - 2_000).toISOString(), content: '<USER_REQUEST>Fan out</USER_REQUEST>' },
        {
          type: 'GENERIC',
          created_at: new Date(twelveMinAgoMs).toISOString(),
          content: [
            `Created the following subagent:\n{\n  "conversationId": "${sub1}"\n}`,
            `Created the following subagent:\n{\n  "conversationId": "${sub2}"\n}`
          ].join('\n')
        },
        { type: 'SYSTEM_MESSAGE', created_at: new Date(twelveMinAgoMs + 6_000).toISOString(), content: `[Message] sender=${sub1} content=sub1 finished` },
        { type: 'SYSTEM_MESSAGE', created_at: new Date(twelveMinAgoMs + 8_000).toISOString(), content: `[Message] sender=${sub2} content=sub2 finished` },
        { type: 'GENERIC', created_at: new Date(twelveMinAgoMs + 9_000).toISOString(), content: `Message sent to "${sub1}".` },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs + 10_000).toISOString(), content: 'Sent revision via send_message.', tool_calls: [] }
      ],
      twelveMinAgoMs + 10_000
    );
    clearBrainInspectorCache();
    assert.equal(extractSessionSummaryFromBrain(orchA, orchABrain, null, tmpAnnot).isWorking, true, 'send_message revival keeps parent active >12m');

    // Killed sidecar stops reporting sub1 as active
    const subMetaDir = path.join(orchABrain, '.system_generated', 'subagents');
    fs.mkdirSync(subMetaDir, { recursive: true });
    fs.writeFileSync(path.join(subMetaDir, `${sub1}.json`), JSON.stringify({ conversationId: sub1, state: 'SUBAGENT_STATE_KILLED' }), 'utf8');
    clearBrainInspectorCache();
    assert.equal(extractSessionSummaryFromBrain(orchA, orchABrain, null, tmpAnnot).isWorking, false, 'SUBAGENT_STATE_KILLED clears working state');

    // B. Background workflow / task vs IsDaemon:true server
    const wfConv = 'orch-workflow';
    const wfBrain = path.join(brainsRoot, wfConv);
    const tasksDir = path.join(wfBrain, '.system_generated', 'tasks');
    fs.mkdirSync(tasksDir, { recursive: true });
    fs.writeFileSync(path.join(tasksDir, 'task-42.log'), 'Running parallel agents...\n', 'utf8');
    writeJsonlSteps(
      wfBrain,
      [
        { type: 'USER_INPUT', created_at: new Date(twelveMinAgoMs).toISOString(), content: '<USER_REQUEST>Run workflow</USER_REQUEST>' },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs).toISOString(), tool_calls: [{ name: 'run_workflow', args: { ScriptPath: 'wf.py' } }] },
        { type: 'GENERIC', created_at: new Date(twelveMinAgoMs).toISOString(), content: `Tool is running as a background task with task id: ${wfConv}/task-42` },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs).toISOString(), content: 'Workflow running in background.', tool_calls: [] }
      ],
      twelveMinAgoMs
    );
    assert.equal(extractSessionSummaryFromBrain(wfConv, wfBrain, null, tmpAnnot).isWorking, true, 'background run_workflow keeps session active >12m');

    // Daemon dev server (IsDaemon: true) must NOT keep idle session working past staleness window
    const daemonConv = 'orch-daemon';
    const daemonBrain = path.join(brainsRoot, daemonConv);
    writeJsonlSteps(
      daemonBrain,
      [
        { type: 'USER_INPUT', created_at: new Date(twelveMinAgoMs).toISOString(), content: '<USER_REQUEST>Start dev server</USER_REQUEST>' },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs).toISOString(), tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm run dev', IsDaemon: true } }] },
        { type: 'GENERIC', created_at: new Date(twelveMinAgoMs).toISOString(), content: `Tool is running as a background task with task id: ${daemonConv}/task-99` },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs).toISOString(), content: 'Dev server started on port 3000.', tool_calls: [] }
      ],
      twelveMinAgoMs
    );
    assert.equal(extractSessionSummaryFromBrain(daemonConv, daemonBrain, null, tmpAnnot).isWorking, false, 'IsDaemon:true server does not pin session active');

    // C. Swarm add + [done] completion
    const swarmConv = 'orch-swarm';
    const swarmBrain = path.join(brainsRoot, swarmConv);
    writeJsonlSteps(
      swarmBrain,
      [
        { type: 'USER_INPUT', created_at: new Date(twelveMinAgoMs).toISOString(), content: '<USER_REQUEST>Run swarm</USER_REQUEST>' },
        {
          type: 'PLANNER_RESPONSE',
          created_at: new Date(twelveMinAgoMs).toISOString(),
          tool_calls: [
            { name: 'swarm', args: { action: 'add', name: 'parser', brief: 'Fix parser' } },
            { name: 'swarm', args: { action: 'add', name: 'monitor', brief: 'Monitor stall' } }
          ]
        },
        { type: 'GENERIC', created_at: new Date(twelveMinAgoMs).toISOString(), content: 'Added swarm workers.' },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs).toISOString(), content: 'Swarm launched.', tool_calls: [] }
      ],
      twelveMinAgoMs
    );
    assert.equal(extractSessionSummaryFromBrain(swarmConv, swarmBrain, null, tmpAnnot).isWorking, true, 'active swarm worker keeps coordinator working >12m');

    writeJsonlSteps(
      swarmBrain,
      [
        { type: 'USER_INPUT', created_at: new Date(twelveMinAgoMs).toISOString(), content: '<USER_REQUEST>Run swarm</USER_REQUEST>' },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs).toISOString(), tool_calls: [{ name: 'swarm', args: { action: 'add', name: 'parser', brief: 'Fix parser' } }] },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs + 1_000).toISOString(), tool_calls: [{ name: 'post_message', args: { text: '[done] All parser tasks complete' } }] },
        { type: 'PLANNER_RESPONSE', created_at: new Date(twelveMinAgoMs + 2_000).toISOString(), content: 'All swarm tasks finished.', tool_calls: [] }
      ],
      twelveMinAgoMs + 2_000
    );
    clearBrainInspectorCache();
    assert.equal(extractSessionSummaryFromBrain(swarmConv, swarmBrain, null, tmpAnnot).isWorking, false, '[done] clears swarm active state');
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(brainsRoot, { recursive: true, force: true });
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('extractSessionSummaryFromBrain (R47 / #86) - Happy Path: clears stale WAITING_FOR_USER progress estimate after newer USER_INPUT', () => {
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r47-stale-wait-'));
  const tmpAnnot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r47-stale-annot-'));
  clearBrainInspectorCache();
  try {
    const nowMs = Date.now();
    const twentyMinAgoMs = nowMs - 20 * 60_000;
    const fifteenMinAgoMs = nowMs - 15 * 60_000;

    writeJsonlSteps(
      tmpBrain,
      [
        {
          type: 'PLANNER_RESPONSE',
          created_at: new Date(twentyMinAgoMs).toISOString(),
          content: '[Solony Progress: 40% | WAITING_FOR_USER — Stage 2 complete; awaiting user approval.]',
          tool_calls: []
        },
        {
          type: 'USER_INPUT',
          created_at: new Date(fifteenMinAgoMs).toISOString(),
          content: '<USER_REQUEST>Approved, proceed to Stage 3</USER_REQUEST>'
        },
        {
          type: 'PLANNER_RESPONSE',
          created_at: new Date(fifteenMinAgoMs + 1_000).toISOString(),
          content: 'Stage 3 started; running background synthesis.',
          tool_calls: []
        }
      ],
      fifteenMinAgoMs + 1_000
    );

    const summary = extractSessionSummaryFromBrain('conv-r47-resumed', tmpBrain, null, tmpAnnot);
    assert.equal(summary.isWorking, false);
    assert.equal(summary.isWaitingForUser, false);
    assert.equal(summary.derivedProgress.percent, 40);
    assert.equal(summary.derivedProgress.status, 'IN_PROGRESS');
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(tmpBrain, { recursive: true, force: true });
    fs.rmSync(tmpAnnot, { recursive: true, force: true });
  }
});

test('isChildSubagentWorking & isTranscriptStepWorking (R47 / #86) - Failure Paths 1 & 2: invalid arguments throw TypeError with CRITICAL prefix', () => {
  assert.throws(() => isChildSubagentWorking(''), {
    name: 'TypeError',
    message: /CRITICAL: subagentId must be a non-empty string\./
  });
  assert.throws(() => isChildSubagentWorking('sub-1', null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => isChildSubagentWorking('sub-1', { nowMs: -5 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.nowMs must be a positive finite number\./
  });
  assert.throws(() => isChildSubagentWorking('sub-1', { parentBrainDir: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.parentBrainDir must be a string or null\./
  });
  assert.throws(() => isTranscriptStepWorking({ type: 'USER_INPUT' }, 1000, 2000, 0), {
    name: 'TypeError',
    message: /CRITICAL: explicitStaleMs must be a positive finite number when provided\./
  });
});
