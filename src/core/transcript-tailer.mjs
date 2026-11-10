import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';

/**
 * Per-reducer cache: reducer object -> Map<filePath, FoldEntry>.
 * @typedef {{ offset: number, mtimeMs: number, remainder: Buffer, state: object }} FoldEntry
 */
let foldCaches = new WeakMap();

/**
 * Clears all incremental JSONL fold state (used by tests and after bulk rewrites).
 */
export function clearJsonlFoldCache() {
  foldCaches = new WeakMap();
}

/**
 * Parses newline-separated JSON records, skipping blank and malformed lines
 * (partial or corrupted lines must never break board rendering).
 * @param {string} text
 * @param {(record: unknown) => void} onRecord
 */
function forEachJsonLine(text, onRecord) {
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    onRecord(record);
  }
}

/**
 * Incrementally folds an append-only JSONL file (e.g. `transcript.jsonl`) into a state object.
 * Only bytes appended since the previous call are read and parsed. A trailing line without a
 * terminating newline is never committed; if it already parses as JSON it is applied to a
 * provisional copy of the state for this call only. The cache resets when the file shrinks or
 * is rewritten in place (same size, new mtime).
 * @param {string} filePath
 * @param {{ createState: () => object, reduce: (state: object, record: unknown) => void }} reducer
 *   Must be a stable (module-level) object: it keys the cache.
 * @returns {{ state: object, mtimeMs: number, size: number } | null} `null` when the file does not exist.
 */
export function foldJsonlIncremental(filePath, reducer) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new TypeError('CRITICAL: filePath must be a non-empty string.');
  }
  if (!reducer || typeof reducer !== 'object' || typeof reducer.createState !== 'function' || typeof reducer.reduce !== 'function') {
    throw new TypeError('CRITICAL: reducer must provide createState() and reduce() functions.');
  }
  if (!existsSync(filePath)) return null;

  let cache = foldCaches.get(reducer);
  if (!cache) {
    cache = new Map();
    foldCaches.set(reducer, cache);
  }

  const stat = statSync(filePath);
  let entry = cache.get(filePath);
  const rewritten = entry && (stat.size < entry.offset || (stat.size === entry.offset && stat.mtimeMs !== entry.mtimeMs));
  if (!entry || rewritten) {
    entry = { offset: 0, mtimeMs: 0, remainder: Buffer.alloc(0), state: reducer.createState() };
    cache.set(filePath, entry);
  }

  if (stat.size > entry.offset) {
    const length = stat.size - entry.offset;
    const chunk = Buffer.alloc(length);
    const fd = openSync(filePath, 'r');
    let bytesRead = 0;
    try {
      bytesRead = readSync(fd, chunk, 0, length, entry.offset);
    } finally {
      closeSync(fd);
    }
    const combined = Buffer.concat([entry.remainder, chunk.subarray(0, bytesRead)]);
    const lastNewline = combined.lastIndexOf(0x0a);
    if (lastNewline >= 0) {
      forEachJsonLine(combined.subarray(0, lastNewline + 1).toString('utf8'), (rec) => reducer.reduce(entry.state, rec));
      entry.remainder = Buffer.from(combined.subarray(lastNewline + 1));
    } else {
      entry.remainder = combined;
    }
    entry.offset += bytesRead;
  }
  entry.mtimeMs = stat.mtimeMs;

  let state = entry.state;
  const pendingText = entry.remainder.length > 0 ? entry.remainder.toString('utf8').trim() : '';
  if (pendingText) {
    let pendingRecord;
    let parsed = false;
    try {
      pendingRecord = JSON.parse(pendingText);
      parsed = true;
    } catch {
      parsed = false;
    }
    if (parsed) {
      state = structuredClone(entry.state);
      reducer.reduce(state, pendingRecord);
    }
  }
  return { state, mtimeMs: stat.mtimeMs, size: stat.size };
}
