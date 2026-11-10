import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  bundleSessionsToCluster,
  demoteSessionToScratch,
  elevateSession,
  getProgramPortfolioState,
  getWorkspaceBoardState,
  harvestArtifactMetadata,
  initProgram,
  initWorkspace,
  readJsonSafe,
  unbundleSession,
  updateSessionInline,
  upsertClusterDeliverable,
  upsertRoadmapItem,
  writeFileAtomic,
  writeJsonAtomic,
  writeScratchSession
} from '../src/core/solony-core.mjs';
import { processHookEvent } from '../hooks/solony-hook.mjs';

describe('R3 Crash Resilience & Atomic I/O', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'solony-r3-crash-'));
  });

  afterEach(() => {
    if (tempDir && existsSync(tempDir)) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  describe('readJsonSafe', () => {
    it('happy path: parses valid JSON object and returns fallback on missing/corrupted/NUL files', () => {
      const target = join(tempDir, 'valid.json');
      writeFileSync(target, JSON.stringify({ ok: true, count: 42 }), 'utf8');
      assert.deepEqual(readJsonSafe(target, null), { ok: true, count: 42 });

      // Missing file returns fallback
      assert.equal(readJsonSafe(join(tempDir, 'nonexistent.json'), 'DEFAULT'), 'DEFAULT');

      // NUL-byte corrupted file returns fallback
      const nulFile = join(tempDir, 'nul.json');
      writeFileSync(nulFile, '\u0000\u0000\u0000{"ok":true}', 'utf8');
      assert.equal(readJsonSafe(nulFile, null), null);

      // Truncated JSON returns fallback
      const truncFile = join(tempDir, 'trunc.json');
      writeFileSync(truncFile, '{"ok": tr', 'utf8');
      assert.deepEqual(readJsonSafe(truncFile, { recovered: true }), { recovered: true });
    });

    it('failure path 1: throws TypeError when filePath is not a string', () => {
      assert.throws(() => readJsonSafe(null), /CRITICAL: filePath must be a non-empty string/);
      assert.throws(() => readJsonSafe(123), /CRITICAL: filePath must be a non-empty string/);
    });

    it('failure path 2: throws TypeError when filePath is an empty or whitespace string', () => {
      assert.throws(() => readJsonSafe(''), /CRITICAL: filePath must be a non-empty string/);
      assert.throws(() => readJsonSafe('   '), /CRITICAL: filePath must be a non-empty string/);
    });
  });

  describe('writeFileAtomic', () => {
    it('happy path: writes content atomically, creates parent dirs, and leaves zero .tmp files', () => {
      const nestedFile = join(tempDir, 'nested', 'dir', 'state.txt');
      writeFileAtomic(nestedFile, 'hello atomic world\n');
      assert.equal(readFileSync(nestedFile, 'utf8'), 'hello atomic world\n');

      // Overwrite existing file atomically
      writeFileAtomic(nestedFile, 'updated content\n');
      assert.equal(readFileSync(nestedFile, 'utf8'), 'updated content\n');

      const entries = readdirSync(join(tempDir, 'nested', 'dir'));
      assert.deepEqual(entries, ['state.txt']);
    });

    it('failure path 1: throws TypeError when filePath is invalid', () => {
      assert.throws(() => writeFileAtomic('', 'data'), /CRITICAL: filePath must be a non-empty string/);
      assert.throws(() => writeFileAtomic(undefined, 'data'), /CRITICAL: filePath must be a non-empty string/);
    });

    it('failure path 2: throws TypeError when content is not a string', () => {
      const file = join(tempDir, 'out.txt');
      assert.throws(() => writeFileAtomic(file, null), /CRITICAL: content must be a string/);
      assert.throws(() => writeFileAtomic(file, { a: 1 }), /CRITICAL: content must be a string/);
    });
  });

  describe('writeJsonAtomic', () => {
    it('happy path: serializes and writes JSON atomically with trailing newline and no lingering .tmp files', () => {
      const jsonFile = join(tempDir, '.solony', 'data.json');
      writeJsonAtomic(jsonFile, { id: 'R3', status: 'SHIPPED' });
      const raw = readFileSync(jsonFile, 'utf8');
      assert.ok(raw.endsWith('\n'));
      assert.deepEqual(JSON.parse(raw), { id: 'R3', status: 'SHIPPED' });

      const leftoverTmp = readdirSync(join(tempDir, '.solony')).filter((e) => e.endsWith('.tmp'));
      assert.equal(leftoverTmp.length, 0);
    });

    it('failure path 1: throws TypeError when filePath is empty or non-string', () => {
      assert.throws(() => writeJsonAtomic('  ', { a: 1 }), /CRITICAL: filePath must be a non-empty string/);
      assert.throws(() => writeJsonAtomic(false, { a: 1 }), /CRITICAL: filePath must be a non-empty string/);
    });

    it('failure path 2: throws TypeError when data is null or primitive', () => {
      const jsonFile = join(tempDir, 'bad.json');
      assert.throws(() => writeJsonAtomic(jsonFile, null), /CRITICAL: data must be a non-null object or Array/);
      assert.throws(() => writeJsonAtomic(jsonFile, 'string'), /CRITICAL: data must be a non-null object or Array/);
    });
  });

  describe('End-to-End Crash Recovery Across Core & Hooks', () => {
    it('recovers cleanly when session, cluster, artifact metadata, workspace.json, or program.json are NUL-corrupted or truncated', () => {
      initWorkspace(tempDir, {
        workspaceId: 'resilient-ws',
        name: 'Resilient Workspace',
        description: 'Testing crash recovery'
      });

      const sessionsDir = join(tempDir, '.solony', 'sessions');
      const projectsDir = join(tempDir, '.solony', 'projects');

      // 1. Corrupt an existing session file with NUL bytes, then update/elevate/demote it
      const convId = '11111111-2222-3333-4444-555555555555';
      const sessFile = join(sessionsDir, `${convId}.json`);
      writeFileSync(sessFile, '\u0000\u0000\u0000\u0000', 'utf8');

      const scratch = writeScratchSession(tempDir, {
        conversationId: convId,
        git: { branch: 'main', uncommittedFiles: 0 }
      });
      assert.equal(scratch.conversationId, convId);
      assert.equal(scratch.tier, 'SCRATCH');

      // Corrupt again and test elevateSession recovery
      writeFileSync(sessFile, '{"conversationId": "1111', 'utf8');
      const elevated = elevateSession(tempDir, convId, { title: 'Recovered Atomic', roadmapItemId: 'R3' });
      assert.equal(elevated.tier, 'ATOMIC');
      assert.equal(elevated.title, 'Recovered Atomic');

      // Corrupt again and test updateSessionInline recovery
      writeFileSync(sessFile, '\u0000', 'utf8');
      const inlineUpdated = updateSessionInline(tempDir, convId, { title: 'Inline Recovered' });
      assert.equal(inlineUpdated.title, 'Inline Recovered');

      // Corrupt again and test demoteSessionToScratch recovery
      writeFileSync(sessFile, '{bad json', 'utf8');
      const demoted = demoteSessionToScratch(tempDir, convId);
      assert.equal(demoted.tier, 'SCRATCH_LOCKED');

      // 2. Corrupt cluster file and verify bundle/deliverable/unbundle recovery
      const clusterFile = join(projectsDir, 'c1.json');
      writeFileSync(clusterFile, '\u0000\u0000', 'utf8');
      const bundled = bundleSessionsToCluster(tempDir, {
        clusterId: 'c1',
        title: 'Recovered Cluster',
        sessionIds: [convId]
      });
      assert.equal(bundled.title, 'Recovered Cluster');

      writeFileSync(clusterFile, '{"clusterId":"c1", truncated', 'utf8');
      const withDeliv = upsertClusterDeliverable(tempDir, 'c1', { id: 'd1', title: 'Task 1', done: true });
      assert.equal(withDeliv.progress.percent, 100);

      writeFileSync(clusterFile, '\u0000', 'utf8');
      const unbundled = unbundleSession(tempDir, convId, 'c1');
      assert.equal(unbundled.session.clusterId, null);

      // 3. Orphaned .tmp file in sessions/ and projects/ is ignored by board aggregator
      writeFileSync(join(sessionsDir, '.orphan.123.tmp.json'), '{"conversationId":"ghost"}', 'utf8');
      writeFileSync(join(projectsDir, '.orphan.123.tmp.json'), '{"clusterId":"ghost"}', 'utf8');

      // 4. Corrupt workspace.json and verify getWorkspaceBoardState and upsertRoadmapItem self-heal
      const wsFile = join(tempDir, '.solony', 'workspace.json');
      writeFileSync(wsFile, '\u0000\u0000\u0000', 'utf8');
      const board = getWorkspaceBoardState(tempDir);
      assert.equal(board.mode, 'WORKSPACE');
      assert.equal(board.atomicProjects.some((s) => s.conversationId === 'ghost'), false);

      writeFileSync(wsFile, '{truncated', 'utf8');
      const updatedWs = upsertRoadmapItem(tempDir, { id: 'R3', title: 'Crash resilience', status: 'SHIPPED' });
      assert.ok(Array.isArray(updatedWs.roadmap));

      // 5. Corrupt artifact .metadata.json in brain dir and verify harvestArtifactMetadata skips it
      const brainDir = join(tempDir, 'mock-brain');
      mkdirSync(brainDir, { recursive: true });
      writeFileSync(join(brainDir, 'bad.md.metadata.json'), '\u0000\u0000', 'utf8');
      writeFileSync(join(brainDir, 'good.md.metadata.json'), JSON.stringify({ summary: 'Valid artifact' }), 'utf8');
      const harvested = harvestArtifactMetadata(brainDir);
      assert.equal(harvested.artifacts['bad.md'], undefined);
      assert.equal(harvested.artifacts['good.md'].summary, 'Valid artifact');

      // 6. Corrupt cluster & session files during Hook execution (SessionStart / PreInvocation / Stop)
      writeFileSync(join(projectsDir, 'corrupt-cluster.json'), '\u0000\u0000', 'utf8');
      writeFileSync(sessFile, '\u0000\u0000', 'utf8');
      const startOut = processHookEvent('SessionStart', {
        conversationId: convId,
        workspacePaths: [tempDir]
      });
      assert.ok(Array.isArray(startOut.injectSteps));

      const preOut = processHookEvent('PreInvocation', {
        conversationId: convId,
        workspacePaths: [tempDir]
      });
      assert.equal(typeof preOut, 'object');

      writeFileSync(sessFile, '{corrupt', 'utf8');
      const stopOut = processHookEvent('Stop', {
        conversationId: convId,
        workspacePaths: [tempDir],
        artifactDirectoryPath: brainDir
      });
      assert.deepEqual(stopOut, {});

      // 7. Corrupt program.json and verify getProgramPortfolioState self-heals
      const progDir = mkdtempSync(join(tmpdir(), 'solony-r3-prog-'));
      try {
        initProgram(progDir, { programId: 'p1', name: 'Prog', objective: 'Obj' });
        writeFileSync(join(progDir, '.solony', 'program.json'), '\u0000\u0000', 'utf8');
        const portfolio = getProgramPortfolioState(progDir);
        assert.equal(portfolio.mode, 'PROGRAM');
      } finally {
        rmSync(progDir, { recursive: true, force: true });
      }
    });
  });
});
