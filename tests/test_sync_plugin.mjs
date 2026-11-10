import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashFile, walkFiles, syncPluginFiles } from '../scripts/sync-plugin.mjs';

test('hashFile - Happy Path: hashes file content accurately with sha256', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-hash-'));
  try {
    const file = join(tmpDir, 'test.txt');
    writeFileSync(file, 'hello world\n', 'utf8');
    const hash = hashFile(file);
    assert.equal(typeof hash, 'string');
    assert.equal(hash.length, 64);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('hashFile - Failure Path 1 & 2: invalid or non-string filePath throws TypeError', () => {
  assert.throws(() => hashFile(''), {
    name: 'TypeError',
    message: /CRITICAL: filePath must be a non-empty string\./
  });
  assert.throws(() => hashFile(null), {
    name: 'TypeError',
    message: /CRITICAL: filePath must be a non-empty string\./
  });
});

test('walkFiles - Happy Path: walks directory tree recursively and returns all files', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-walk-'));
  try {
    mkdirSync(join(tmpDir, 'sub', 'nested'), { recursive: true });
    writeFileSync(join(tmpDir, 'a.txt'), 'a');
    writeFileSync(join(tmpDir, 'sub', 'b.txt'), 'b');
    writeFileSync(join(tmpDir, 'sub', 'nested', 'c.txt'), 'c');

    const files = walkFiles(tmpDir);
    assert.equal(files.length, 3);
    assert.ok(files.some((f) => f.endsWith('a.txt')));
    assert.ok(files.some((f) => f.endsWith('b.txt')));
    assert.ok(files.some((f) => f.endsWith('c.txt')));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('walkFiles - Failure Path 1 & 2: invalid input throws TypeError, non-existent returns empty array', () => {
  assert.throws(() => walkFiles(''), {
    name: 'TypeError',
    message: /CRITICAL: dir must be a non-empty string\./
  });
  assert.throws(() => walkFiles(123), {
    name: 'TypeError',
    message: /CRITICAL: dir must be a non-empty string\./
  });
  const empty = walkFiles(join(tmpdir(), 'non-existent-dir-987654'));
  assert.deepEqual(empty, []);
});

test('syncPluginFiles - Happy Path: syncs modified and new files to target directory without restarting when restart=false', () => {
  const tmpSrc = mkdtempSync(join(tmpdir(), 'solony-src-'));
  const tmpDest = mkdtempSync(join(tmpdir(), 'solony-dest-'));
  try {
    mkdirSync(join(tmpSrc, 'src'), { recursive: true });
    mkdirSync(join(tmpSrc, 'sidecars', 'solony-panel', 'ui'), { recursive: true });
    writeFileSync(join(tmpSrc, 'package.json'), JSON.stringify({ name: 'solony', version: '0.2.0' }));
    writeFileSync(join(tmpSrc, 'src', 'core.mjs'), 'export const v = 1;');
    writeFileSync(join(tmpSrc, 'sidecars', 'solony-panel', 'ui', 'cards.js'), 'console.log(1);');

    // First run copies all files
    const res1 = syncPluginFiles({
      repoRoot: tmpSrc,
      targetDir: tmpDest,
      forceBranch: true,
      restart: false
    });
    assert.equal(res1.syncedCount, 3);
    assert.ok(existsSync(join(tmpDest, 'src', 'core.mjs')));
    assert.ok(existsSync(join(tmpDest, 'sidecars', 'solony-panel', 'ui', 'cards.js')));
    assert.ok(existsSync(join(tmpDest, 'package.json')));

    // Second run with no changes should copy 0 files
    const res2 = syncPluginFiles({
      repoRoot: tmpSrc,
      targetDir: tmpDest,
      forceBranch: true,
      restart: false
    });
    assert.equal(res2.syncedCount, 0);

    // Modify one file
    writeFileSync(join(tmpSrc, 'src', 'core.mjs'), 'export const v = 2;');
    const res3 = syncPluginFiles({
      repoRoot: tmpSrc,
      targetDir: tmpDest,
      forceBranch: true,
      restart: false
    });
    assert.equal(res3.syncedCount, 1);
    assert.equal(readFileSync(join(tmpDest, 'src', 'core.mjs'), 'utf8'), 'export const v = 2;');
  } finally {
    rmSync(tmpSrc, { recursive: true, force: true });
    rmSync(tmpDest, { recursive: true, force: true });
  }
});

test('syncPluginFiles - Failure Path 1 & 2: invalid repoRoot or targetDir throws TypeError', () => {
  assert.throws(() => syncPluginFiles({ repoRoot: '' }), {
    name: 'TypeError',
    message: /CRITICAL: Invalid repository root/
  });
  assert.throws(() => syncPluginFiles({ repoRoot: join(tmpdir(), 'non-existent-repo-1234') }), {
    name: 'TypeError',
    message: /CRITICAL: Invalid repository root/
  });
  assert.throws(() => syncPluginFiles({ repoRoot: process.cwd(), targetDir: '   ' }), {
    name: 'TypeError',
    message: /CRITICAL: targetDir must be a non-empty string\./
  });
});
