import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearJsonlFoldCache, foldJsonlIncremental } from '../src/core/transcript-tailer.mjs';

const COUNTING_REDUCER = {
  createState: () => ({ count: 0, ids: [] }),
  reduce: (s, rec) => {
    if (!rec || typeof rec !== 'object') return;
    s.count += 1;
    s.ids.push(rec.id);
  }
};

test('foldJsonlIncremental - Happy Path: reads only appended bytes, holds partial lines, resets on truncation', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-tail-'));
  const file = path.join(dir, 'transcript.jsonl');
  clearJsonlFoldCache();
  try {
    fs.writeFileSync(file, '{"id":1}\n{"id":2}\n', 'utf8');
    assert.deepEqual(foldJsonlIncremental(file, COUNTING_REDUCER).state.ids, [1, 2]);

    // Append one full line plus a partial (non-JSON) line: partial is held back
    fs.appendFileSync(file, '{"id":3}\n{"id":', 'utf8');
    assert.deepEqual(foldJsonlIncremental(file, COUNTING_REDUCER).state.ids, [1, 2, 3]);

    // Completing the partial line commits it exactly once
    fs.appendFileSync(file, '4}\n', 'utf8');
    assert.deepEqual(foldJsonlIncremental(file, COUNTING_REDUCER).state.ids, [1, 2, 3, 4]);

    // A complete trailing record without newline is applied provisionally, never double-counted
    fs.appendFileSync(file, '{"id":5}', 'utf8');
    assert.deepEqual(foldJsonlIncremental(file, COUNTING_REDUCER).state.ids, [1, 2, 3, 4, 5]);
    fs.appendFileSync(file, '\n', 'utf8');
    assert.deepEqual(foldJsonlIncremental(file, COUNTING_REDUCER).state.ids, [1, 2, 3, 4, 5]);

    // Malformed lines are skipped; multi-byte UTF-8 survives chunk boundaries
    fs.appendFileSync(file, 'not-json\n{"id":"ü€"}\n', 'utf8');
    assert.deepEqual(foldJsonlIncremental(file, COUNTING_REDUCER).state.ids.slice(-1), ['ü€']);

    // Truncation/rewrite resets the fold
    fs.writeFileSync(file, '{"id":9}\n', 'utf8');
    assert.deepEqual(foldJsonlIncremental(file, COUNTING_REDUCER).state.ids, [9]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('foldJsonlIncremental - Failure Path 1: invalid filePath throws TypeError; missing file returns null', () => {
  assert.throws(() => foldJsonlIncremental('', COUNTING_REDUCER), { name: 'TypeError', message: /CRITICAL: filePath must be a non-empty string\./ });
  assert.throws(() => foldJsonlIncremental(42, COUNTING_REDUCER), { name: 'TypeError', message: /CRITICAL: filePath must be a non-empty string\./ });
  assert.equal(foldJsonlIncremental(path.join(os.tmpdir(), 'solony-missing-999.jsonl'), COUNTING_REDUCER), null);
});

test('foldJsonlIncremental - Failure Path 2: reducer without createState/reduce throws TypeError', () => {
  assert.throws(() => foldJsonlIncremental('C:/x.jsonl', null), { name: 'TypeError', message: /CRITICAL: reducer must provide createState\(\) and reduce\(\) functions\./ });
  assert.throws(() => foldJsonlIncremental('C:/x.jsonl', { createState: () => ({}) }), { name: 'TypeError', message: /CRITICAL: reducer must provide/ });
});
