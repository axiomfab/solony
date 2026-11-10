#!/usr/bin/env node
/**
 * R8.0 — Monitoring pipeline benchmark.
 *
 * Seeds a throwaway Git workspace with N idle sessions (each with a synthetic
 * L-line transcript.jsonl in a temp brain dir) and measures:
 *   1. In-process `processHookEvent('PreInvocation')` on an existing session.
 *   2. Spawned hook process (`node hooks/solony-hook.mjs --event PreInvocation`),
 *      which is how Antigravity actually runs it (fresh process per call).
 *   3. `getWorkspaceBoardState()` (the work behind every 3s `/api/state` poll).
 *
 * Sessions carry no title/roadmapItemId so no `.pbtxt` is ever written to the
 * real `~/.gemini/antigravity/annotations` directory.
 *
 * Usage: node scripts/bench-monitoring.mjs [--sessions 20] [--lines 2000] [--iterations 15]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { initWorkspace } from '../src/core/initializers.mjs';
import { getWorkspaceBoardState } from '../src/core/portfolio-aggregator.mjs';
import { processHookEvent } from '../hooks/solony-hook.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK_SCRIPT = join(HERE, '..', 'hooks', 'solony-hook.mjs');

/**
 * Parses a positive integer CLI flag.
 * @param {string} name
 * @param {number} defaultValue
 * @returns {number}
 */
function readIntFlag(name, defaultValue) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx < 0) return defaultValue;
  const value = Number(process.argv[idx + 1]);
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError(`CRITICAL: --${name} must be a positive integer.`);
  }
  return value;
}

/**
 * Computes median and p95 of a list of millisecond samples.
 * @param {number[]} samples
 * @returns {{ median: number, p95: number, n: number }}
 */
function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { median: Number(pick(0.5).toFixed(2)), p95: Number(pick(0.95).toFixed(2)), n: sorted.length };
}

/**
 * Builds a synthetic, idle transcript.jsonl body with `lineCount` steps.
 * @param {number} lineCount
 * @returns {string}
 */
function buildTranscript(lineCount) {
  const oldIso = new Date(Date.now() - 3_600_000).toISOString();
  const out = [JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: oldIso, content: '<USER_REQUEST>Benchmark task</USER_REQUEST>' })];
  for (let i = 1; i < lineCount - 1; i += 1) {
    out.push(JSON.stringify({
      step_index: i,
      type: i % 2 ? 'PLANNER_RESPONSE' : 'GENERIC',
      created_at: oldIso,
      content: `Step ${i} ${'lorem ipsum '.repeat(20)}`,
      tool_calls: i % 2 ? [{ name: 'read_file', args: { Path: `/tmp/file-${i}.mjs` } }] : undefined
    }));
  }
  out.push(JSON.stringify({ step_index: lineCount - 1, type: 'PLANNER_RESPONSE', created_at: oldIso, content: 'Done.', tool_calls: [] }));
  return out.join('\n') + '\n';
}

/**
 * Times `fn` over `iterations` runs after one warm-up call.
 * @param {number} iterations
 * @param {() => void} fn
 * @returns {{ median: number, p95: number, n: number }}
 */
function timeIt(iterations, fn) {
  fn();
  const samples = [];
  for (let i = 0; i < iterations; i += 1) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  return summarize(samples);
}

function main() {
  const sessionCount = readIntFlag('sessions', 20);
  const lineCount = readIntFlag('lines', 2000);
  const iterations = readIntFlag('iterations', 15);

  const wsDir = mkdtempSync(join(tmpdir(), 'solony-bench-ws-'));
  const brainRoot = mkdtempSync(join(tmpdir(), 'solony-bench-brain-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: wsDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'bench@example.com'], { cwd: wsDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Bench'], { cwd: wsDir, stdio: 'ignore' });
    writeFileSync(join(wsDir, 'README.md'), '# Bench\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: wsDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: wsDir, stdio: 'ignore' });
    initWorkspace(wsDir, { workspaceId: 'bench', name: 'Bench', description: 'R8 benchmark' });

    const sessionsDir = join(wsDir, '.solony', 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    const transcript = buildTranscript(lineCount);
    const ids = [];
    for (let i = 0; i < sessionCount; i += 1) {
      const convId = `bench-${String(i).padStart(4, '0')}-0000-0000-0000-000000000000`;
      ids.push(convId);
      const brainDir = join(brainRoot, convId);
      mkdirSync(join(brainDir, '.system_generated', 'logs'), { recursive: true });
      writeFileSync(join(brainDir, '.system_generated', 'logs', 'transcript.jsonl'), transcript, 'utf8');
      const nowIso = new Date().toISOString();
      writeFileSync(join(sessionsDir, `${convId}.json`), JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: convId,
        workspaceRoot: wsDir.replace(/\\/g, '/'),
        tier: i % 2 ? 'ATOMIC' : 'SCRATCH',
        artifactDirectoryPath: brainDir.replace(/\\/g, '/'),
        isWorking: true,
        lastEvent: 'PreInvocation',
        git: { branch: 'main', uncommittedFiles: 0 },
        createdAt: nowIso,
        updatedAt: nowIso
      }, null, 2) + '\n', 'utf8');
    }

    const hookPayload = {
      conversationId: ids[1],
      workspacePaths: [wsDir],
      artifactDirectoryPath: join(brainRoot, ids[1])
    };

    const hookInProcess = timeIt(iterations, () => processHookEvent('PreInvocation', hookPayload));
    const hookSpawned = timeIt(Math.max(3, Math.floor(iterations / 2)), () => {
      const res = spawnSync(process.execPath, [HOOK_SCRIPT, '--event', 'PreInvocation'], {
        input: JSON.stringify(hookPayload),
        encoding: 'utf8'
      });
      if (res.status !== 0) throw new Error(`CRITICAL: hook process exited with ${res.status}: ${res.stderr}`);
    });
    const boardState = timeIt(iterations, () => getWorkspaceBoardState(wsDir));

    process.stdout.write(JSON.stringify({
      config: { sessionCount, lineCount, iterations },
      preInvocationInProcessMs: hookInProcess,
      preInvocationSpawnedMs: hookSpawned,
      getWorkspaceBoardStateMs: boardState
    }, null, 2) + '\n');
  } finally {
    rmSync(wsDir, { recursive: true, force: true });
    rmSync(brainRoot, { recursive: true, force: true });
  }
}

main();
