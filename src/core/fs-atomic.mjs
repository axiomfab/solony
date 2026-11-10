import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

let atomicSeq = 0;

/**
 * Safely reads and parses a JSON file, returning `fallback` when the file is
 * missing, empty, contains NUL (`\u0000`) bytes from an un-flushed OS crash,
 * or contains truncated/malformed JSON.
 * @param {string} filePath
 * @param {unknown} [fallback=null]
 * @returns {unknown}
 */
export function readJsonSafe(filePath, fallback = null) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new TypeError('CRITICAL: filePath must be a non-empty string.');
  }
  const cleanPath = filePath.trim();
  if (!existsSync(cleanPath)) {
    return fallback;
  }
  try {
    const raw = readFileSync(cleanPath, 'utf8');
    if (!raw.trim() || raw.includes('\u0000')) {
      return fallback;
    }
    const parsed = JSON.parse(raw);
    return parsed !== null && parsed !== undefined ? parsed : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Writes text content to `filePath` atomically using a sibling temporary file,
 * `fsyncSync` flush to disk, and `renameSync` replacement so an unexpected OS crash
 * or concurrent reader never observes a truncated or NUL-filled file.
 * Includes a Windows EPERM/EACCES fallback if another process holds a transient handle.
 * @param {string} filePath
 * @param {string} content
 * @returns {void}
 */
export function writeFileAtomic(filePath, content) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new TypeError('CRITICAL: filePath must be a non-empty string.');
  }
  if (typeof content !== 'string') {
    throw new TypeError('CRITICAL: content must be a string.');
  }

  const targetPath = filePath.trim();
  const dir = dirname(targetPath);
  mkdirSync(dir, { recursive: true });

  atomicSeq = (atomicSeq + 1) % 1_000_000;
  const tmpName = `.${basename(targetPath)}.${process.pid}.${Date.now()}.${atomicSeq}.tmp`;
  const tmpPath = join(dir, tmpName);

  let fd = -1;
  try {
    fd = openSync(tmpPath, 'w');
    writeSync(fd, content, 0, 'utf8');
    fsyncSync(fd);
    closeSync(fd);
    fd = -1;

    try {
      renameSync(tmpPath, targetPath);
    } catch (renameErr) {
      const code = renameErr && renameErr.code;
      if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
        writeFileSync(targetPath, content, 'utf8');
        try { unlinkSync(tmpPath); } catch { /* ignore cleanup */ }
      } else {
        throw renameErr;
      }
    }
  } finally {
    if (fd !== -1) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
    if (existsSync(tmpPath)) {
      try { unlinkSync(tmpPath); } catch { /* ignore */ }
    }
  }
}

/**
 * Serializes `data` as pretty-printed JSON with a trailing newline and writes it atomically.
 * @param {string} filePath
 * @param {object | Array<unknown>} data
 * @returns {void}
 */
export function writeJsonAtomic(filePath, data) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new TypeError('CRITICAL: filePath must be a non-empty string.');
  }
  if (data === null || typeof data !== 'object') {
    throw new TypeError('CRITICAL: data must be a non-null object or Array.');
  }
  writeFileAtomic(filePath, JSON.stringify(data, null, 2) + '\n');
}
