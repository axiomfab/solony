import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizePath } from './git-resolver.mjs';
import { parseRoadmapMarkdown } from './roadmap-parser.mjs';
import { resolveRoadmapFilePath } from './roadmap-updater.mjs';

/**
 * Parses GitHub remote repository details from an SSH or HTTPS remote URL.
 * @param {string} remoteUrl
 * @returns {{ owner: string, repo: string, host: string, webUrl: string }}
 */
export function parseGitHubRemote(remoteUrl) {
  if (typeof remoteUrl !== 'string' || !remoteUrl.trim()) {
    throw new TypeError('CRITICAL: remoteUrl must be a non-empty string.');
  }
  const trimmed = remoteUrl.trim();
  const sshMatch = trimmed.match(/^git@(github\.com):([^/]+)\/(.+?)(?:\.git)?$/i);
  if (sshMatch) {
    const host = sshMatch[1].toLowerCase();
    const owner = sshMatch[2];
    const repo = sshMatch[3];
    return { host, owner, repo, webUrl: `https://${host}/${owner}/${repo}` };
  }
  const httpsMatch = trimmed.match(/^https?:\/\/(github\.com)\/([^/]+)\/(.+?)(?:\.git)?$/i);
  if (httpsMatch) {
    const host = httpsMatch[1].toLowerCase();
    const owner = httpsMatch[2];
    const repo = httpsMatch[3];
    return { host, owner, repo, webUrl: `https://${host}/${owner}/${repo}` };
  }
  throw new Error(`CRITICAL: Invalid or unsupported GitHub remote URL: '${remoteUrl}'.`);
}

/**
 * Resolves GitHub repository info for a canonical workspace root from git config.
 * @param {string} canonicalRoot
 * @returns {{ owner: string, repo: string, host: string, webUrl: string }}
 */
export function getRepoRemoteInfo(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  let remoteUrl;
  try {
    remoteUrl = execFileSync('git', ['-C', root, 'config', '--get', 'remote.origin.url'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch {
    throw new Error(`CRITICAL: Failed to retrieve git remote.origin.url at '${root}'.`);
  }
  if (!remoteUrl) {
    throw new Error(`CRITICAL: No remote.origin.url configured at '${root}'.`);
  }
  return parseGitHubRemote(remoteUrl);
}

/**
 * Extracts normalized integer issue numbers referenced in a given text string.
 * @param {string} text
 * @returns {Array<number>}
 */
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
 * Classifies an issue into 'bug', 'feature', or 'task' based on labels and title tokens.
 * @param {object} issue
 * @returns {{ number: number, title: string, state: 'OPEN' | 'CLOSED', type: 'bug' | 'feature' | 'task', url: string, labels: Array<string> }}
 */
export function categorizeIssue(issue) {
  if (!issue || typeof issue !== 'object') {
    throw new TypeError('CRITICAL: issue must be an object.');
  }
  const rawNum = typeof issue.number === 'string' ? parseInt(issue.number, 10) : issue.number;
  if (typeof rawNum !== 'number' || Number.isNaN(rawNum) || rawNum <= 0) {
    throw new TypeError('CRITICAL: issue must have a positive number.');
  }

  const title = typeof issue.title === 'string' ? issue.title : '';
  const rawState = String(issue.state || 'OPEN').toUpperCase();
  const state = rawState === 'CLOSED' ? 'CLOSED' : 'OPEN';
  const url = typeof issue.url === 'string' && issue.url.trim() ? issue.url.trim() : '';

  const labelNames = (Array.isArray(issue.labels) ? issue.labels : []).map((l) => {
    if (typeof l === 'string') return l.toLowerCase();
    if (l && typeof l.name === 'string') return l.name.toLowerCase();
    return '';
  }).filter(Boolean);

  const titleLower = title.toLowerCase();
  const hasBug = labelNames.some((l) => /bug|defect|regression|error|crash|fix/.test(l)) ||
    /\[bug\]|\bfix\b|\bbug\b|\berror\b|\bcrash\b/.test(titleLower);
  const hasFeat = labelNames.some((l) => /enhancement|feature|feat|request/.test(l)) ||
    /\[feature\]|\[feat\]|\bfeat\b|\bfeature\b|\benhancement\b/.test(titleLower);

  const type = hasBug ? 'bug' : (hasFeat ? 'feature' : 'task');
  return { number: rawNum, title, state, type, url, labels: labelNames };
}

/**
 * Fetches GitHub issues for a workspace canonical root via gh CLI or local fallback.
 * @param {string} canonicalRoot
 * @param {object} [options]
 * @returns {Array<object>} Categorized issue objects
 */
export function fetchGitHubIssues(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const exec = options.execFn || execFileSync;
  let remoteInfo = null;
  try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }

  const results = [];
  try {
    const rawOut = exec('gh', ['issue', 'list', '--json', 'number,title,state,labels,url', '--limit', '100'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    if (rawOut && rawOut.trim()) {
      const parsed = JSON.parse(rawOut);
      if (Array.isArray(parsed)) {
        for (const item of parsed) results.push(categorizeIssue(item));
      }
    }
  } catch { /* gh cli unavailable */ }

  const localFile = join(root, '.solony', 'issues.json');
  if (existsSync(localFile)) {
    try {
      const localData = JSON.parse(readFileSync(localFile, 'utf8'));
      if (Array.isArray(localData)) {
        const seen = new Set(results.map((r) => r.number));
        for (const item of localData) {
          const cat = categorizeIssue(item);
          if (!seen.has(cat.number)) {
            if (!cat.url && remoteInfo) cat.url = `${remoteInfo.webUrl}/issues/${cat.number}`;
            results.push(cat);
            seen.add(cat.number);
          }
        }
      }
    } catch { /* ignore corrupted */ }
  }
  return results.sort((a, b) => a.number - b.number);
}

/**
 * Links or unlinks an issue to/from a roadmap milestone or subtask in .solony/ROADMAP.md.
 * @param {string} canonicalRoot
 * @param {{ milestoneId: string, issueNumber: number | string, action?: 'add' | 'remove' }} params
 * @returns {Array<object>} Parsed roadmap items after update
 */
export function linkIssueToMilestone(canonicalRoot, { milestoneId, issueNumber, action = 'add' }) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof milestoneId !== 'string' || !milestoneId.trim()) {
    throw new TypeError('CRITICAL: milestoneId must be a non-empty string.');
  }
  const cleanId = milestoneId.trim();
  const num = typeof issueNumber === 'string' ? parseInt(issueNumber.replace(/\D/g, ''), 10) : issueNumber;
  if (typeof num !== 'number' || Number.isNaN(num) || num <= 0) {
    throw new TypeError('CRITICAL: issueNumber must be a positive integer.');
  }

  const root = normalizePath(canonicalRoot);
  const { path: roadmapMdPath } = resolveRoadmapFilePath(root);
  if (!existsSync(roadmapMdPath)) {
    throw new Error(`CRITICAL: Roadmap file does not exist at '${roadmapMdPath}'.`);
  }

  const raw = readFileSync(roadmapMdPath, 'utf8');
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
      .replace(new RegExp(`\\s*(?:\\[${tag}\\]|\\(${tag}\\)|${tag})`, 'g'), '')
      .replace(/\s{2,}/g, ' ')
      .trimEnd();
    lines[targetLineIndex] = `${indent}${cleaned}`;
  } else if (!currentLine.includes(tag)) {
    lines[targetLineIndex] = `${currentLine} [${tag}]`;
  }

  const updatedRaw = lines.join('\n');
  writeFileSync(roadmapMdPath, updatedRaw, 'utf8');
  return parseRoadmapMarkdown(updatedRaw);
}

/**
 * Enriches roadmap milestone items with linked issues and summary metrics.
 * @param {Array<object>} roadmapItems
 * @param {Array<object>} issues
 * @param {object} [remoteInfo]
 * @returns {Array<object>}
 */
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
      for (const n of explicitList) {
        const parsed = typeof n === 'number' ? n : parseInt(String(n).replace(/\D/g, ''), 10);
        if (!Number.isNaN(parsed) && parsed > 0) numbers.add(parsed);
      }
    }
    const linked = [];
    for (const num of numbers) {
      const known = issueMap.get(num);
      linked.push(known || {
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
    const itemLinked = resolveItemIssues(item.title, item.issues);
    const enrichedSubTasks = (item.subTasks || []).map((sub) => {
      const subLinked = resolveItemIssues(`${sub.title} ${sub.description || ''}`, sub.issues);
      return { ...sub, linkedIssues: subLinked, issueStats: computeStats(subLinked) };
    });

    const allSubLinked = enrichedSubTasks.flatMap((st) => st.linkedIssues);
    const combinedLinkedMap = new Map();
    for (const iss of [...itemLinked, ...allSubLinked]) {
      combinedLinkedMap.set(iss.number, iss);
    }
    const combinedLinked = Array.from(combinedLinkedMap.values()).sort((a, b) => a.number - b.number);

    return {
      ...item,
      linkedIssues: combinedLinked,
      issueStats: computeStats(combinedLinked),
      subTasks: enrichedSubTasks
    };
  });
}
