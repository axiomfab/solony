/**
 * Provider-agnostic issue key parsing, normalization, extraction, and ordering.
 *
 * Supports both GitHub integer issue keys (`#123`, `123`, `GH-123`, `issue-123`,
 * GitHub issue URLs -> canonical `'#123'`) and Linear / alphanumeric issue keys
 * (`AXI-12`, `SOL-42`, Linear issue URLs -> canonical `'AXI-12'`).
 */

export const GITHUB_ISSUE_KEY_RE = /^#([1-9]\d*)$/;
export const LINEAR_ISSUE_KEY_RE = /^([A-Z][A-Z0-9]+)-([1-9]\d*)$/;

const GITHUB_URL_EXACT_RE = /^https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/([1-9]\d*)\/?$/i;
const GITHUB_REF_EXACT_RE = /^(?:#|GH-|issue-)?([1-9]\d*)$/i;
const LINEAR_URL_EXACT_RE = /^https?:\/\/linear\.app\/[^/\s]+\/issue\/([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)(?:\/[^\s]*)?$/i;
const LINEAR_REF_EXACT_RE = /^([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)$/;

const GITHUB_ALIAS_PREFIXES = new Set(['GH', 'ISSUE']);
const NON_ISSUE_KEY_PREFIXES = new Set([
  'GH', 'ISSUE',
  'UTF', 'SHA', 'ISO', 'HTTP', 'HTTPS', 'TLS', 'SSL', 'AES', 'MD',
  'CRC', 'RFC', 'ECMA', 'POSIX', 'ASCII', 'BASE', 'WIN', 'X86', 'ES'
]);

/**
 * Parses a single GitHub (`#123`, `123`, `GH-123`, `issue-123`, GitHub URL) or
 * Linear (`AXI-12`, `axi-12`, Linear URL) issue reference into a structured descriptor.
 * Returns `null` when the string/number is not a recognized valid issue reference.
 *
 * @param {string|number} input
 * @returns {{ provider: 'github'|'linear', key: string, number: number, prefix: string|null }|null}
 */
export function parseIssueKey(input) {
  if (typeof input !== 'string' && typeof input !== 'number') {
    throw new TypeError('CRITICAL: input must be a string or number.');
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || !Number.isInteger(input) || input <= 0) {
      return null;
    }
    return { provider: 'github', key: `#${input}`, number: input, prefix: null };
  }

  const trimmed = input.trim().replace(/^\[+|\]+$/g, '').trim();
  if (!trimmed) return null;

  const ghUrlMatch = trimmed.match(GITHUB_URL_EXACT_RE);
  if (ghUrlMatch) {
    const number = Number.parseInt(ghUrlMatch[1], 10);
    return { provider: 'github', key: `#${number}`, number, prefix: null };
  }

  const ghRefMatch = trimmed.match(GITHUB_REF_EXACT_RE);
  if (ghRefMatch) {
    const number = Number.parseInt(ghRefMatch[1], 10);
    return { provider: 'github', key: `#${number}`, number, prefix: null };
  }

  const linearUrlMatch = trimmed.match(LINEAR_URL_EXACT_RE);
  if (linearUrlMatch) {
    const prefix = linearUrlMatch[1].toUpperCase();
    const number = Number.parseInt(linearUrlMatch[2], 10);
    if (!GITHUB_ALIAS_PREFIXES.has(prefix)) {
      return { provider: 'linear', key: `${prefix}-${number}`, number, prefix };
    }
  }

  const linearRefMatch = trimmed.match(LINEAR_REF_EXACT_RE);
  if (linearRefMatch) {
    const prefix = linearRefMatch[1].toUpperCase();
    const number = Number.parseInt(linearRefMatch[2], 10);
    if (!GITHUB_ALIAS_PREFIXES.has(prefix)) {
      return { provider: 'linear', key: `${prefix}-${number}`, number, prefix };
    }
  }

  return null;
}

/**
 * Normalizes a single GitHub or Linear issue reference into its canonical key
 * (`'#123'` or `'AXI-12'`). Throws on invalid types or malformed references.
 *
 * @param {string|number} input
 * @returns {string}
 */
export function normalizeIssueKey(input) {
  if (typeof input !== 'string' && typeof input !== 'number') {
    throw new TypeError('CRITICAL: issue reference must be a string or positive integer.');
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || !Number.isInteger(input) || input <= 0) {
      throw new RangeError(`CRITICAL: Issue number must be a positive integer, received ${input}.`);
    }
    return `#${input}`;
  }
  const parsed = parseIssueKey(input);
  if (!parsed) {
    throw new Error(`CRITICAL: Invalid GitHub issue reference '${input}'. Expected '#N' or 'KEY-N' (e.g. AXI-12).`);
  }
  return parsed.key;
}

/**
 * Resolves the canonical provider-agnostic key (`'#123'` or `'AXI-12'`) from an issue object
 * (`{ key?, identifier?, number? }`).
 *
 * @param {object} issue
 * @returns {string}
 */
export function getIssueKey(issue) {
  if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
    throw new TypeError('CRITICAL: issue must be a non-null plain object.');
  }
  if (typeof issue.key === 'string' && issue.key.trim()) {
    const parsed = parseIssueKey(issue.key);
    if (parsed) return parsed.key;
  }
  if (typeof issue.identifier === 'string' && issue.identifier.trim()) {
    const parsed = parseIssueKey(issue.identifier);
    if (parsed) return parsed.key;
  }
  if (typeof issue.number === 'number' || (typeof issue.number === 'string' && issue.number.trim())) {
    const parsed = parseIssueKey(issue.number);
    if (parsed) return parsed.key;
  }
  throw new TypeError('CRITICAL: issue must have a valid key, identifier, or positive integer number.');
}

/**
 * Natural deterministic comparator for canonical issue keys (`#12 < #100 < AXI-2 < AXI-10 < SOL-1`).
 *
 * @param {string} keyA
 * @param {string} keyB
 * @returns {number}
 */
export function compareIssueKeys(keyA, keyB) {
  if (typeof keyA !== 'string' || !keyA.trim()) {
    throw new TypeError('CRITICAL: keyA must be a non-empty string.');
  }
  if (typeof keyB !== 'string' || !keyB.trim()) {
    throw new TypeError('CRITICAL: keyB must be a non-empty string.');
  }
  const a = parseIssueKey(keyA);
  const b = parseIssueKey(keyB);
  if (a && b) {
    if (a.provider !== b.provider) {
      return a.provider === 'github' ? -1 : 1;
    }
    if (a.provider === 'linear' && a.prefix !== b.prefix) {
      return a.prefix < b.prefix ? -1 : 1;
    }
    return a.number - b.number;
  }
  if (a && !b) return -1;
  if (!a && b) return 1;
  return keyA.localeCompare(keyB);
}

/**
 * Extracts all GitHub (`#123`, `GH-123`, `issue-123`, GitHub issue URLs) and Linear
 * (`AXI-12`, `[axi-12]`, Linear issue URLs) issue references from free text, returning
 * a deduplicated, naturally sorted array of canonical keys (`['#42', 'AXI-12']`).
 *
 * @param {string} text
 * @returns {string[]}
 */
export function extractIssueKeyReferences(text) {
  if (typeof text !== 'string') {
    throw new TypeError('CRITICAL: text must be a string.');
  }
  if (!text.trim()) return [];

  const keys = new Set();

  const ghPatterns = [
    /(?:^|[^\w])#([1-9]\d*)\b/g,
    /(?:^|[^\w])(?:GH|issue)[-_]([1-9]\d*)\b/gi,
    /https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/([1-9]\d*)\b/gi
  ];
  for (const re of ghPatterns) {
    let match;
    while ((match = re.exec(text)) !== null) {
      const num = Number.parseInt(match[1], 10);
      if (Number.isInteger(num) && num > 0) keys.add(`#${num}`);
    }
  }

  const linearUrlRe = /https?:\/\/linear\.app\/[^/\s]+\/issue\/([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)\b/gi;
  let match;
  while ((match = linearUrlRe.exec(text)) !== null) {
    const prefix = match[1].toUpperCase();
    const num = Number.parseInt(match[2], 10);
    if (!GITHUB_ALIAS_PREFIXES.has(prefix) && Number.isInteger(num) && num > 0) {
      keys.add(`${prefix}-${num}`);
    }
  }

  const bracketedLinearRe = /\[([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)\]/g;
  while ((match = bracketedLinearRe.exec(text)) !== null) {
    const prefix = match[1].toUpperCase();
    const num = Number.parseInt(match[2], 10);
    if (!NON_ISSUE_KEY_PREFIXES.has(prefix) && Number.isInteger(num) && num > 0) {
      keys.add(`${prefix}-${num}`);
    }
  }

  const bareLinearRe = /(?:^|[^\w-])([A-Z][A-Z0-9]+)-([1-9]\d*)(?![\w-])/g;
  while ((match = bareLinearRe.exec(text)) !== null) {
    const prefix = match[1];
    const num = Number.parseInt(match[2], 10);
    if (!NON_ISSUE_KEY_PREFIXES.has(prefix) && Number.isInteger(num) && num > 0) {
      keys.add(`${prefix}-${num}`);
    }
  }

  return Array.from(keys).sort(compareIssueKeys);
}

/**
 * Builds the worktree slug prefix for a canonical issue key:
 * `'#179'` -> `'issue-179'` (backward-compatible), `'AXI-12'` -> `'axi-12'`.
 *
 * @param {string|number} issueRef
 * @returns {string}
 */
export function issueKeyToWorktreeSlugPrefix(issueRef) {
  const canonical = normalizeIssueKey(issueRef);
  const parsed = parseIssueKey(canonical);
  if (parsed && parsed.provider === 'linear') {
    return canonical.toLowerCase();
  }
  return `issue-${canonical.replace(/^#/, '')}`;
}
