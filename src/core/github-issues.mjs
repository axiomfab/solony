import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeFileAtomic, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath } from './git-resolver.mjs';
import { parseRoadmapMarkdown } from './roadmap-parser.mjs';
import { resolveRoadmapFilePath } from './roadmap-updater.mjs';

const CACHE_TTL_MS = 60_000;
const remoteCache = new Map();
const issuesCache = new Map();
const inflightRefresh = new Map();
const GH_ISSUE_LIST_ARGS = ['issue', 'list', '--state', 'all', '--json', 'number,title,state,labels,url', '--limit', '100'];

export function clearGitHubIssuesCache() {
  remoteCache.clear();
  issuesCache.clear();
  inflightRefresh.clear();
}

/**
 * Reports whether an in-memory GitHub issue list (fresh or stale) exists for a workspace, i.e.
 * whether {@link fetchGitHubIssues} can answer without a cold `gh` call.
 * @param {string} canonicalRoot
 * @returns {boolean}
 */
export function hasCachedGitHubIssues(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  return issuesCache.has(normalizePath(canonicalRoot));
}

/**
 * Builds the sorted issue list from raw `gh issue list` JSON output plus the optional
 * `.solony/issues.json` fallback file.
 * @param {string} root Normalized canonical root.
 * @param {object|null} remoteInfo
 * @param {string} rawOut Raw gh stdout (empty string when gh is unavailable).
 * @returns {Array<object>}
 */
function collectIssues(root, remoteInfo, rawOut) {
  const results = [];
  if (typeof rawOut === 'string' && rawOut.trim()) {
    try {
      const parsed = JSON.parse(rawOut);
      if (Array.isArray(parsed)) {
        for (const item of parsed) results.push(categorizeIssue(item));
      }
    } catch { /* malformed gh output */ }
  }

  const localFile = join(root, '.solony', 'issues.json');
  if (existsSync(localFile)) {
    const localData = readJsonSafe(localFile, null);
    if (Array.isArray(localData)) {
      const seen = new Set(results.map((r) => r.number));
      for (const item of localData) {
        try {
          const cat = categorizeIssue(item);
          if (!seen.has(cat.number)) {
            if (!cat.url && remoteInfo) cat.url = `${remoteInfo.webUrl}/issues/${cat.number}`;
            results.push(cat);
            seen.add(cat.number);
          }
        } catch { /* skip malformed issue entry */ }
      }
    }
  }
  return results.sort((a, b) => a.number - b.number);
}

/**
 * Returns the modification timestamp (ms) of `<root>/.solony/issues.json`, or `0` when absent.
 * @param {string} root
 * @returns {number}
 */
function getLocalIssuesMtimeMs(root) {
  const localFile = join(root, '.solony', 'issues.json');
  if (!existsSync(localFile)) return 0;
  try {
    return statSync(localFile).mtimeMs || 0;
  } catch {
    return 0;
  }
}

/**
 * Overlays `.solony/issues.json` onto an existing cached issue list so cross-process MCP
 * issue mutations (`close`/`reopen`) take effect immediately before `CACHE_TTL_MS` expires.
 * @param {Array<object>} baseList
 * @param {string} root
 * @param {object|null} remoteInfo
 * @returns {Array<object>}
 */
function mergeLocalIssuesSnapshot(baseList, root, remoteInfo) {
  const localFile = join(root, '.solony', 'issues.json');
  if (!existsSync(localFile)) return baseList;
  const localData = readJsonSafe(localFile, null);
  if (!Array.isArray(localData)) return baseList;

  const byNumber = new Map();
  for (const item of baseList) {
    if (item && typeof item.number === 'number') byNumber.set(item.number, item);
  }
  for (const item of localData) {
    try {
      const cat = categorizeIssue(item);
      const existing = byNumber.get(cat.number);
      if (!cat.url) {
        if (existing && existing.url) cat.url = existing.url;
        else if (remoteInfo) cat.url = `${remoteInfo.webUrl}/issues/${cat.number}`;
      }
      if (existing && existing.title && (!cat.title || cat.title === `#${cat.number}`)) {
        cat.title = existing.title;
        if (cat.labels.length === 0 && Array.isArray(existing.labels) && existing.labels.length > 0) {
          cat.labels = existing.labels;
          cat.type = existing.type || cat.type;
        }
      }
      byNumber.set(cat.number, cat);
    } catch { /* skip malformed issue entry */ }
  }
  return Array.from(byNumber.values()).sort((a, b) => a.number - b.number);
}

/**
 * Refreshes the cached GitHub issue list asynchronously (non-blocking `gh` call) so sidecar
 * polls never wait on the network. Concurrent calls for the same root share one in-flight refresh.
 * On `gh` failure the previous cached list is kept (and its timestamp bumped to back off).
 * @param {string} canonicalRoot
 * @param {{ remoteInfo?: object|null, execFileFn?: Function }} [options={}]
 *   `execFileFn` follows the `child_process.execFile(file, args, opts, callback)` signature.
 * @returns {Promise<Array<object>>}
 */
export function refreshGitHubIssuesInBackground(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.execFileFn !== undefined && typeof options.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFileFn must be a function when provided.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  if (inflightRefresh.has(root)) return inflightRefresh.get(root);

  let remoteInfo = options.remoteInfo || null;
  if (!remoteInfo) {
    try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  }
  const runner = options.execFileFn || execFile;
  const refresh = new Promise((resolveRaw) => {
    runner('gh', GH_ISSUE_LIST_ARGS, { cwd: root, encoding: 'utf8', timeout: 3500, windowsHide: true }, (err, stdout) => {
      resolveRaw(err ? null : String(stdout || ''));
    });
  }).then((rawOut) => {
    const previous = issuesCache.get(root);
    const list = (rawOut === null && previous) ? previous.value : collectIssues(root, remoteInfo, rawOut || '');
    issuesCache.set(root, { at: Date.now(), value: list, localMtimeMs: getLocalIssuesMtimeMs(root) });
    return list;
  }).catch(() => {
    const previous = issuesCache.get(root);
    return previous ? previous.value : [];
  }).finally(() => {
    inflightRefresh.delete(root);
  });
  inflightRefresh.set(root, refresh);
  return refresh;
}

export function parseGitHubRemote(remoteUrl) {
  if (typeof remoteUrl !== 'string' || !remoteUrl.trim()) {
    throw new TypeError('CRITICAL: remoteUrl must be a non-empty string.');
  }
  const trimmed = remoteUrl.trim().replace(/\/+$/, '');
  const sshMatch = trimmed.match(/^(?:ssh:\/\/)?git@(github\.com)[:/]([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (sshMatch) {
    const host = sshMatch[1].toLowerCase();
    const owner = sshMatch[2];
    const repo = sshMatch[3].replace(/\.git$/i, '');
    return { host, owner, repo, webUrl: `https://${host}/${owner}/${repo}` };
  }
  const httpsMatch = trimmed.match(/^https?:\/\/(?:[^@/]+@)?(github\.com)\/([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (httpsMatch) {
    const host = httpsMatch[1].toLowerCase();
    const owner = httpsMatch[2];
    const repo = httpsMatch[3].replace(/\.git$/i, '');
    return { host, owner, repo, webUrl: `https://${host}/${owner}/${repo}` };
  }
  throw new Error(`CRITICAL: Invalid or unsupported GitHub remote URL: '${remoteUrl}'.`);
}

export function getRepoRemoteInfo(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  const now = Date.now();
  const cached = remoteCache.get(root);
  if (cached && (now - cached.at < CACHE_TTL_MS)) {
    // Negative results are cached too, so repos without a GitHub remote don't spawn git on every poll.
    if (cached.error) throw cached.error;
    return cached.value;
  }

  const fail = (message) => {
    const error = new Error(message);
    remoteCache.set(root, { at: now, error });
    return error;
  };
  let remoteUrl;
  try {
    remoteUrl = execFileSync('git', ['-C', root, 'config', '--get', 'remote.origin.url'], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch {
    throw fail(`CRITICAL: Failed to retrieve git remote.origin.url at '${root}'.`);
  }
  if (!remoteUrl) {
    throw fail(`CRITICAL: No remote.origin.url configured at '${root}'.`);
  }
  let info;
  try {
    info = parseGitHubRemote(remoteUrl);
  } catch (err) {
    remoteCache.set(root, { at: now, error: err });
    throw err;
  }
  remoteCache.set(root, { at: now, value: info });
  return info;
}

export function extractIssueReferences(text) {
  if (typeof text !== 'string') {
    throw new TypeError('CRITICAL: text must be a string.');
  }
  if (!text.trim()) return [];

  const issues = new Set();
  const patterns = [
    /(?:^|[^\w])#(\d+)\b/g,
    /(?:^|[^\w])(?:GH|issue)[-_](\d+)\b/gi,
    /https?:\/\/github\.com\/[^/]+\/[^/]+\/issues\/(\d+)\b/gi
  ];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(text)) !== null) {
      const num = parseInt(match[1], 10);
      if (!Number.isNaN(num) && num > 0) issues.add(num);
    }
  }
  return Array.from(issues).sort((a, b) => a - b);
}

/**
 * Normalizes single or multiple GitHub issue references into a deduplicated,
 * numerically sorted array of canonical `#N` strings (e.g. `['#33', '#34']`).
 *
 * Accepts `null`/`undefined` (returning `[]`), a positive integer (`33`), a comma-,
 * space-, semicolon-, or bracket-separated string (`'#33, #34'`, `'[#33][#34]'`),
 * or an Array of strings/positive integers. Throws on unsupported types or invalid tokens.
 *
 * @param {string|number|Array<string|number>|null|undefined} input - Raw issue reference(s).
 * @returns {string[]} Deduplicated, ascending `#N` issue identifiers.
 */
export function normalizeSessionIssues(input) {
  if (input === null || input === undefined) {
    return [];
  }

  const numbers = new Set();
  const addNumber = (num) => {
    if (!Number.isInteger(num) || num <= 0) {
      throw new RangeError(`CRITICAL: Issue number must be a positive integer, received ${num}.`);
    }
    numbers.add(num);
  };

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || !Number.isInteger(input) || input <= 0) {
      throw new RangeError(`CRITICAL: Issue number must be a positive integer, received ${input}.`);
    }
    return [`#${input}`];
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      return [];
    }
    const normalizedText = trimmed.replace(/\]\s*\[/g, ' ');
    const tokens = normalizedText.split(/[\s,;]+/).filter(Boolean);
    if (tokens.length === 0) {
      throw new Error(`CRITICAL: Invalid GitHub issue reference '${input}'. Expected '#N' or comma-separated positive integers.`);
    }
    for (const rawToken of tokens) {
      const token = rawToken.replace(/^\[+|\]+$/g, '').trim();
      if (!token) {
        throw new Error(`CRITICAL: Invalid GitHub issue reference '${input}'. Expected '#N' or comma-separated positive integers.`);
      }
      const urlMatch = token.match(/^https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/([1-9]\d*)\/?$/i);
      const refMatch = token.match(/^(?:#|GH-|issue-)?([1-9]\d*)$/i);
      const numStr = urlMatch ? urlMatch[1] : (refMatch ? refMatch[1] : null);
      if (!numStr) {
        throw new Error(`CRITICAL: Invalid GitHub issue reference '${token}'. Expected '#N' or positive integer.`);
      }
      addNumber(Number.parseInt(numStr, 10));
    }
    return Array.from(numbers).sort((a, b) => a - b).map((n) => `#${n}`);
  }

  if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i += 1) {
      const item = input[i];
      if (typeof item !== 'string' && typeof item !== 'number') {
        throw new TypeError(`CRITICAL: Issue list element at index ${i} must be a string or positive integer.`);
      }
      if (typeof item === 'string' && !item.trim()) {
        throw new Error(`CRITICAL: Issue list element at index ${i} must not be empty.`);
      }
      for (const ref of normalizeSessionIssues(item)) {
        addNumber(Number.parseInt(ref.slice(1), 10));
      }
    }
    return Array.from(numbers).sort((a, b) => a - b).map((n) => `#${n}`);
  }

  throw new TypeError('CRITICAL: issues must be a string, positive integer, Array, or null.');
}

export function categorizeIssue(issue) {
  if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
    throw new TypeError('CRITICAL: issue must be a non-array object.');
  }
  let rawNum = issue.number;
  if (typeof rawNum === 'string') {
    const cleanStr = rawNum.trim().replace(/^#/, '');
    rawNum = /^\d+$/.test(cleanStr) ? parseInt(cleanStr, 10) : NaN;
  }
  if (typeof rawNum !== 'number' || !Number.isInteger(rawNum) || rawNum <= 0) {
    throw new TypeError('CRITICAL: issue must have a positive integer number.');
  }

  const title = typeof issue.title === 'string' ? issue.title : '';
  const state = String(issue.state || 'OPEN').toUpperCase() === 'CLOSED' ? 'CLOSED' : 'OPEN';
  const url = typeof issue.url === 'string' && issue.url.trim() ? issue.url.trim() : '';

  const labelNames = (Array.isArray(issue.labels) ? issue.labels : []).map((l) => {
    if (typeof l === 'string') return l.toLowerCase();
    if (l && typeof l.name === 'string') return l.name.toLowerCase();
    return '';
  }).filter(Boolean);

  const titleLower = title.toLowerCase();
  const hasBugLabel = labelNames.some((l) => /bug|defect|regression|error|crash|fix/.test(l));
  const hasFeatLabel = labelNames.some((l) => /enhancement|feature|feat|request/.test(l));
  const hasBugTitle = /\[bug\]|\bfix\b|\bbug\b|\berror\b|\bcrash\b/.test(titleLower);
  const hasFeatTitle = /\[feature\]|\[feat\]|\bfeat\b|\bfeature\b|\benhancement\b/.test(titleLower);

  let type = 'task';
  if (hasBugLabel) type = 'bug';
  else if (hasFeatLabel) type = 'feature';
  else if (hasBugTitle) type = 'bug';
  else if (hasFeatTitle) type = 'feature';

  return { number: rawNum, title, state, type, url, labels: labelNames };
}

export function fetchGitHubIssues(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  if (options.nowMs !== undefined && (typeof options.nowMs !== 'number' || !Number.isFinite(options.nowMs))) {
    throw new TypeError('CRITICAL: options.nowMs must be a finite number when provided.');
  }
  if (options.nonBlocking !== undefined && typeof options.nonBlocking !== 'boolean') {
    throw new TypeError('CRITICAL: options.nonBlocking must be a boolean when provided.');
  }
  const useCache = !options.execFn && !options.forceRefresh;
  const now = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (useCache) {
    const cached = issuesCache.get(root);
    if (cached) {
      const diskMtimeMs = getLocalIssuesMtimeMs(root);
      if (diskMtimeMs > (cached.localMtimeMs || 0)) {
        cached.value = mergeLocalIssuesSnapshot(cached.value, root, options.remoteInfo || null);
        cached.localMtimeMs = diskMtimeMs;
      }
      // Stale-while-revalidate: never block a poll on gh once a list exists.
      if (now - cached.at >= CACHE_TTL_MS) {
        refreshGitHubIssuesInBackground(root, {
          remoteInfo: options.remoteInfo || null,
          ...(options.refreshExecFileFn ? { execFileFn: options.refreshExecFileFn } : {})
        });
      }
      return cached.value;
    }
  }

  const exec = options.execFn || execFileSync;
  let remoteInfo = options.remoteInfo || null;
  if (!remoteInfo) {
    try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  }

  if (useCache && options.nonBlocking === true) {
    // Cold start (R33): serve `.solony/issues.json` now, hydrate from `gh` in the background.
    refreshGitHubIssuesInBackground(root, {
      remoteInfo,
      ...(options.refreshExecFileFn ? { execFileFn: options.refreshExecFileFn } : {})
    });
    return collectIssues(root, remoteInfo, '');
  }

  let rawOut = '';
  try {
    rawOut = exec('gh', GH_ISSUE_LIST_ARGS, {
      cwd: root,
      encoding: 'utf8',
      timeout: 3500,
      stdio: ['ignore', 'pipe', 'ignore']
    }) || '';
  } catch { /* gh cli unavailable */ }

  const sorted = collectIssues(root, remoteInfo, rawOut);
  if (useCache) issuesCache.set(root, { at: now, value: sorted, localMtimeMs: getLocalIssuesMtimeMs(root) });
  return sorted;
}

export function linkIssueToMilestone(canonicalRoot, { milestoneId, issueNumber, action = 'add' }) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof milestoneId !== 'string' || !milestoneId.trim()) {
    throw new TypeError('CRITICAL: milestoneId must be a non-empty string.');
  }
  const cleanId = milestoneId.trim();
  const num = typeof issueNumber === 'string' ? parseInt(issueNumber.replace(/\D/g, ''), 10) : issueNumber;
  if (typeof num !== 'number' || !Number.isInteger(num) || num <= 0) {
    throw new TypeError('CRITICAL: issueNumber must be a positive integer.');
  }

  const root = normalizePath(canonicalRoot);
  const wsFile = join(root, '.solony', 'workspace.json');
  const wsConfig = existsSync(wsFile) ? readJsonSafe(wsFile, null) : null;
  const { path: roadmapMdPath } = resolveRoadmapFilePath(root, wsConfig);
  if (!existsSync(roadmapMdPath)) {
    throw new Error(`CRITICAL: Roadmap file does not exist at '${roadmapMdPath}'.`);
  }

  const raw = readFileSync(roadmapMdPath, 'utf8').replace(/\0/g, '');
  const lines = raw.split(/\r?\n/);
  const parsed = parseRoadmapMarkdown(raw);

  let targetLineIndex = -1;
  for (const parent of parsed) {
    if (parent.id === cleanId) {
      targetLineIndex = parent.lineIndex;
      break;
    }
    const sub = (parent.subTasks || []).find((s) => s.id === cleanId);
    if (sub) {
      targetLineIndex = sub.lineIndex;
      break;
    }
  }

  if (targetLineIndex === -1 || targetLineIndex >= lines.length) {
    throw new Error(`CRITICAL: Milestone with id '${cleanId}' not found in roadmap.`);
  }

  const currentLine = lines[targetLineIndex];
  const tag = `#${num}`;

  if (action === 'remove') {
    const indentMatch = currentLine.match(/^(\s*)/);
    const indent = indentMatch ? indentMatch[1] : '';
    const content = currentLine.slice(indent.length);
    const cleaned = content
      .replace(new RegExp(`\\s*(?:\\[(?:#|GH-|issue-)?${num}\\]|\\((?:#|GH-|issue-)?${num}\\)|(?:#|GH-|issue-)${num}(?!\\d))`, 'gi'), '')
      .replace(/\s{2,}/g, ' ')
      .trimEnd();
    lines[targetLineIndex] = `${indent}${cleaned}`;
  } else if (!extractIssueReferences(currentLine).includes(num)) {
    const metaMatch = currentLine.match(/(\s*\*?\([^)]+\)\*?\s*)$/);
    if (metaMatch) {
      const beforeMeta = currentLine.slice(0, metaMatch.index);
      lines[targetLineIndex] = `${beforeMeta} [${tag}]${metaMatch[1]}`;
    } else {
      lines[targetLineIndex] = `${currentLine} [${tag}]`;
    }
  }

  const updatedRaw = lines.join('\n');
  writeFileAtomic(roadmapMdPath, updatedRaw);
  return parseRoadmapMarkdown(updatedRaw);
}

export function enrichMilestonesWithIssues(roadmapItems, issues, remoteInfo = null) {
  if (!Array.isArray(roadmapItems)) {
    throw new TypeError('CRITICAL: roadmapItems must be an Array.');
  }
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }

  const issueMap = new Map();
  for (const iss of issues) {
    if (iss && typeof iss.number === 'number') issueMap.set(iss.number, iss);
  }
  const baseUrl = remoteInfo?.webUrl ? `${remoteInfo.webUrl}/issues/` : 'https://github.com/issues/';

  const resolveItemIssues = (text, explicitList) => {
    const numbers = new Set(extractIssueReferences(text || ''));
    if (Array.isArray(explicitList)) {
      for (const entry of explicitList) {
        for (const n of extractIssueReferences(String(entry))) numbers.add(n);
        const direct = typeof entry === 'number' ? entry : parseInt(String(entry).trim(), 10);
        if (Number.isInteger(direct) && direct > 0) numbers.add(direct);
      }
    }
    const linked = [];
    for (const num of numbers) {
      linked.push(issueMap.get(num) || {
        number: num,
        title: `#${num}`,
        state: 'OPEN',
        type: 'task',
        url: `${baseUrl}${num}`,
        labels: []
      });
    }
    return linked.sort((a, b) => a.number - b.number);
  };

  const computeStats = (linked) => ({
    total: linked.length,
    open: linked.filter((i) => i.state === 'OPEN').length,
    closed: linked.filter((i) => i.state === 'CLOSED').length,
    bugs: linked.filter((i) => i.type === 'bug').length,
    features: linked.filter((i) => i.type === 'feature').length
  });

  return roadmapItems.map((item) => {
    const collectProjectIssues = (projects) => (projects || []).flatMap((a) => [
      ...(Array.isArray(a.issues) ? a.issues : []),
      ...(a.issue ? [a.issue] : [])
    ]);
    const sessionIssues = collectProjectIssues(item.activeAtomicProjects);
    const itemLinked = resolveItemIssues(item.title, [...(item.issues || []), ...sessionIssues]);
    const enrichedSubTasks = (item.subTasks || []).map((sub) => {
      const subSessionIssues = collectProjectIssues(sub.activeAtomicProjects);
      const subLinked = resolveItemIssues(`${sub.title} ${sub.description || ''}`, [...(sub.issues || []), ...subSessionIssues]);
      return { ...sub, linkedIssues: subLinked, issueStats: computeStats(subLinked) };
    });

    const combinedMap = new Map();
    for (const iss of [...itemLinked, ...enrichedSubTasks.flatMap((st) => st.linkedIssues)]) {
      combinedMap.set(iss.number, iss);
    }
    const combinedLinked = Array.from(combinedMap.values()).sort((a, b) => a.number - b.number);

    return {
      ...item,
      linkedIssues: combinedLinked,
      issueStats: computeStats(combinedLinked),
      subTasks: enrichedSubTasks
    };
  });
}

function isExecTimeout(err) {
  if (!err || typeof err !== 'object' || Array.isArray(err)) return false;
  if (err.code === 'ABORT_ERR' || err.name === 'AbortError') return false;
  if (err.code === 'ETIMEDOUT' || err.code === 'SUBPROCESS_TIMEOUT') return true;
  if (err.killed === true && (err.signal === 'SIGTERM' || err.signal === 'SIGKILL' || err.code === null || err.code === undefined || typeof err.code === 'number')) {
    return true;
  }
  return typeof err.message === 'string' && /\b(?:ETIMEDOUT|timed?\s*out)\b/i.test(err.message);
}

function validateCloseGitHubIssueInput(canonicalRoot, params) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('CRITICAL: params must be a non-null plain object.');
  }
  const rawNum = params.issueNumber;
  const parsedNum = typeof rawNum === 'string'
    ? parseInt(rawNum.trim().replace(/^(?:#|GH-|issue-)/i, ''), 10)
    : rawNum;
  if (typeof parsedNum !== 'number' || !Number.isInteger(parsedNum) || parsedNum <= 0) {
    throw new TypeError('CRITICAL: params.issueNumber must be a positive integer.');
  }
  if (params.comment !== undefined && params.comment !== null && typeof params.comment !== 'string') {
    throw new TypeError('CRITICAL: params.comment must be a string or null when provided.');
  }
  if (params.execFn !== undefined && typeof params.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  if (params.execAsyncFn !== undefined && typeof params.execAsyncFn !== 'function') {
    throw new TypeError('CRITICAL: params.execAsyncFn must be a function when provided.');
  }
  let timeoutMs = 5000;
  if (params.timeoutMs !== undefined) {
    if (typeof params.timeoutMs !== 'number' || !Number.isFinite(params.timeoutMs) || params.timeoutMs <= 0) {
      throw new TypeError('CRITICAL: params.timeoutMs must be a positive finite number when provided.');
    }
    timeoutMs = Math.max(1, Math.floor(params.timeoutMs));
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const cleanComment = typeof params.comment === 'string' ? params.comment.trim() : '';
  const args = ['issue', 'close', String(parsedNum)];
  if (cleanComment) {
    args.push('--comment', cleanComment);
  }

  return { root, parsedNum, cleanComment, args, timeoutMs };
}

function applyIssueStateCacheUpdate(root, parsedNum, nextState) {
  let remoteInfo = null;
  try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  const fallbackUrl = remoteInfo ? `${remoteInfo.webUrl}/issues/${parsedNum}` : '';

  const cached = issuesCache.get(root);
  if (cached && Array.isArray(cached.value)) {
    let found = false;
    const nextList = cached.value.map((iss) => {
      if (iss && iss.number === parsedNum) {
        found = true;
        return { ...iss, state: nextState };
      }
      return iss;
    });
    if (!found) {
      nextList.push(categorizeIssue({ number: parsedNum, title: `#${parsedNum}`, state: nextState, url: fallbackUrl }));
      nextList.sort((a, b) => a.number - b.number);
    }
    cached.value = nextList;
    cached.at = Date.now();
  }

  const localFile = join(root, '.solony', 'issues.json');
  if (existsSync(localFile)) {
    const localData = readJsonSafe(localFile, null);
    if (Array.isArray(localData)) {
      let foundLocal = false;
      const updatedLocal = localData.map((iss) => {
        const num = typeof iss?.number === 'string' ? parseInt(iss.number.replace(/\D/g, ''), 10) : iss?.number;
        if (num === parsedNum) {
          foundLocal = true;
          return { ...iss, state: nextState };
        }
        return iss;
      });
      if (!foundLocal) {
        updatedLocal.push({ number: parsedNum, title: `#${parsedNum}`, state: nextState, ...(fallbackUrl ? { url: fallbackUrl } : {}) });
        updatedLocal.sort((a, b) => {
          const na = typeof a?.number === 'string' ? parseInt(a.number.replace(/\D/g, ''), 10) : Number(a?.number || 0);
          const nb = typeof b?.number === 'string' ? parseInt(b.number.replace(/\D/g, ''), 10) : Number(b?.number || 0);
          return na - nb;
        });
      }
      writeJsonAtomic(localFile, updatedLocal);
    }
  }
  if (cached) {
    cached.localMtimeMs = getLocalIssuesMtimeMs(root);
  }
}

function applyClosedIssueCacheUpdate(root, parsedNum) {
  applyIssueStateCacheUpdate(root, parsedNum, 'CLOSED');
}

export const GITHUB_ISSUE_STATES = Object.freeze(['OPEN', 'CLOSED']);

/**
 * Closes or reopens a GitHub issue via `gh issue close|reopen <number>` without blocking the
 * event loop. Unlike `closeGitHubIssueAsync` (best-effort, used by the archive wrap-up), this
 * fails loud: a `gh` failure rejects and leaves the cached/local issue state untouched.
 * On success, the in-memory `issuesCache` and `.solony/issues.json` (when present) are updated.
 *
 * @param {string} canonicalRoot
 * @param {{ issueNumber: number | string, state: 'OPEN' | 'CLOSED', execFileFn?: Function }} params
 *   `execFileFn` follows the `child_process.execFile(file, args, opts, callback)` signature.
 * @returns {Promise<{ number: number, state: 'OPEN' | 'CLOSED' }>}
 */
export async function setGitHubIssueStateAsync(canonicalRoot, params) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('CRITICAL: params must be a non-null plain object.');
  }
  const rawNum = params.issueNumber;
  const parsedNum = typeof rawNum === 'string'
    ? (/^(?:#|GH-|issue-)?\d+$/i.test(rawNum.trim()) ? parseInt(rawNum.trim().replace(/^(?:#|GH-|issue-)/i, ''), 10) : NaN)
    : rawNum;
  if (typeof parsedNum !== 'number' || !Number.isInteger(parsedNum) || parsedNum <= 0) {
    throw new TypeError('CRITICAL: params.issueNumber must be a positive integer.');
  }
  const nextState = typeof params.state === 'string' ? params.state.trim().toUpperCase() : '';
  if (!GITHUB_ISSUE_STATES.includes(nextState)) {
    throw new TypeError(`CRITICAL: params.state must be one of: ${GITHUB_ISSUE_STATES.join(', ')}.`);
  }
  if (params.execFileFn !== undefined && typeof params.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFileFn must be a function when provided.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const verb = nextState === 'CLOSED' ? 'close' : 'reopen';
  const runner = params.execFileFn || execFile;
  await new Promise((resolve, reject) => {
    runner('gh', ['issue', verb, String(parsedNum)], { cwd: root, encoding: 'utf8', timeout: 10000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const detail = String(stderr || '').trim() || err.message || 'unknown error';
        reject(new Error(`CRITICAL: gh issue ${verb} #${parsedNum} failed: ${detail}`));
        return;
      }
      resolve(stdout);
    });
  });

  applyIssueStateCacheUpdate(root, parsedNum, nextState);
  return { number: parsedNum, state: nextState };
}

/**
 * Closes a linked GitHub issue via `gh issue close <number>` (with optional `--comment`)
 * and updates both the in-memory `issuesCache` and `.solony/issues.json` (when present).
 * @param {string} canonicalRoot
 * @param {{ issueNumber: number | string, comment?: string | null, timeoutMs?: number, execFn?: Function }} params
 * @returns {{ number: number, state: 'CLOSED', comment: string, ghClosed: boolean }}
 */
export function closeGitHubIssue(canonicalRoot, params) {
  const { root, parsedNum, cleanComment, args, timeoutMs } = validateCloseGitHubIssueInput(canonicalRoot, params);

  const exec = params.execFn || execFileSync;
  let ghClosed = false;
  try {
    exec('gh', args, {
      cwd: root,
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    });
    ghClosed = true;
  } catch (err) {
    if (isExecTimeout(err)) {
      const timeoutErr = new Error(`CRITICAL: Timed out after ${timeoutMs}ms while closing GitHub issue #${parsedNum}.`);
      timeoutErr.code = 'SUBPROCESS_TIMEOUT';
      throw timeoutErr;
    }
    ghClosed = false;
  }

  applyClosedIssueCacheUpdate(root, parsedNum);
  return { number: parsedNum, state: 'CLOSED', comment: cleanComment, ghClosed };
}

/**
 * Asynchronously closes a linked GitHub issue via `gh issue close <number>` without blocking
 * the Node event loop, updating both `issuesCache` and `.solony/issues.json`.
 * @param {string} canonicalRoot
 * @param {{ issueNumber: number | string, comment?: string | null, timeoutMs?: number, execAsyncFn?: Function, execFn?: Function }} params
 * @returns {Promise<{ number: number, state: 'CLOSED', comment: string, ghClosed: boolean }>}
 */
export async function closeGitHubIssueAsync(canonicalRoot, params) {
  const { root, parsedNum, cleanComment, args, timeoutMs } = validateCloseGitHubIssueInput(canonicalRoot, params);

  let ghClosed = false;
  try {
    if (params.execAsyncFn) {
      await params.execAsyncFn('gh', args, { cwd: root, timeout: timeoutMs });
    } else if (params.execFn) {
      await params.execFn('gh', args, {
        cwd: root,
        encoding: 'utf8',
        timeout: timeoutMs,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      });
    } else {
      await new Promise((resolve, reject) => {
        execFile(
          'gh',
          args,
          { cwd: root, encoding: 'utf8', timeout: timeoutMs, windowsHide: true },
          (err, stdout) => {
            if (err) reject(err);
            else resolve(stdout);
          }
        );
      });
    }
    ghClosed = true;
  } catch (err) {
    if (isExecTimeout(err)) {
      const timeoutErr = new Error(`CRITICAL: Timed out after ${timeoutMs}ms while closing GitHub issue #${parsedNum}.`);
      timeoutErr.code = 'SUBPROCESS_TIMEOUT';
      throw timeoutErr;
    }
    ghClosed = false;
  }

  applyClosedIssueCacheUpdate(root, parsedNum);
  return { number: parsedNum, state: 'CLOSED', comment: cleanComment, ghClosed };
}
