import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from '../fs-atomic.mjs';
import { ensureGitExclude, normalizePath } from '../git-resolver.mjs';
import {
  categorizeIssue,
  clearGitHubIssuesCache,
  closeGitHubIssueAsync,
  computeIssuesVersion,
  enrichIssuesWithSessions,
  fetchGitHubIssues,
  fetchMoreGitHubIssuesAsync,
  getGitHubIssuesMeta,
  getGitHubIssuesVersion,
  getRepoRemoteInfo,
  hasCachedGitHubIssues,
  normalizeGitHubMilestone,
  normalizeSessionIssues,
  paginateGitHubIssues,
  refreshGitHubIssuesInBackground,
  searchGitHubIssuesAsync,
  setGitHubIssueStateAsync
} from '../github-issues.mjs';
import { getWorkspaceConfig } from '../initializers.mjs';
import { compareIssueKeys, parseIssueKey } from '../issue-keys.mjs';
import {
  ISSUE_PRIORITY_LABEL_META,
  ISSUE_PRIORITY_LABEL_RE,
  normalizeLabelList,
  requirePlainObject,
  validateIssueBundle,
  validateIssueModelTag,
  validateIssuePriority,
  validateIssueWave
} from '../issue-validation.mjs';

export const GITHUB_TRACKER_CAPABILITIES = Object.freeze({
  milestones: true,
  subIssues: true,
  nativePriority: false,
  branchName: false
});

const ISSUE_MODEL_LABEL_COLOR = '5319e7';
const ISSUE_WAVE_LABEL_COLOR = '0e8a16';
const ISSUE_BUNDLE_LABEL_COLOR = 'fbca04';

function assertValidRoot(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  return normalizePath(canonicalRoot);
}

/**
 * Extracts unique normalized GitHub milestones from a list of issues, sorted deterministically.
 * @param {Array<object>} issues
 * @returns {Array<object>}
 */
export function extractGitHubMilestonesFromIssues(issues) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  const byId = new Map();
  for (const iss of issues) {
    if (!iss || typeof iss !== 'object') continue;
    const rawMs = iss.milestone;
    if (!rawMs || typeof rawMs !== 'object') continue;
    const normalized = normalizeGitHubMilestone(rawMs);
    if (!normalized) continue;
    const mapKey = normalized.id || normalized.name.toLowerCase();
    if (!byId.has(mapKey)) {
      byId.set(mapKey, normalized);
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const aOrder = Number.isFinite(a.sortOrder) ? a.sortOrder : Number.POSITIVE_INFINITY;
    const bOrder = Number.isFinite(b.sortOrder) ? b.sortOrder : Number.POSITIVE_INFINITY;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

function parseSingleGitHubIssueNumber(raw) {
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    throw new TypeError('CRITICAL: issueNumber must be a positive integer or "#N" string.');
  }
  const normalized = normalizeSessionIssues(raw);
  if (normalized.length !== 1) {
    throw new TypeError(`CRITICAL: issueNumber must reference exactly one positive issue number, received '${raw}'.`);
  }
  const parsed = parseIssueKey(normalized[0]);
  if (!parsed || parsed.provider !== 'github') {
    throw new TypeError(`CRITICAL: issueNumber must reference a GitHub issue number, received '${raw}'.`);
  }
  return parsed.number;
}

function readExistingLocalIssues(canonicalRoot) {
  const localFile = join(canonicalRoot, '.solony', 'issues.json');
  if (!existsSync(localFile)) return [];
  const raw = readJsonSafe(localFile, null);
  if (!Array.isArray(raw)) return [];
  const entries = [];
  for (const item of raw) {
    try {
      entries.push(categorizeIssue(item));
    } catch { /* skip malformed entry */ }
  }
  return entries;
}

function persistIssuesSnapshot(canonicalRoot, issues) {
  ensureGitExclude(canonicalRoot);
  writeJsonAtomic(join(canonicalRoot, '.solony', 'issues.json'), issues);
}

function extractGhErrorDetail(err) {
  const rawDetail = (err && typeof err === 'object' && ('stderr' in err || 'stdout' in err || 'message' in err))
    ? (/** @type {{ stderr?: unknown, stdout?: unknown, message?: unknown }} */ (err).stderr
      || /** @type {{ stdout?: unknown }} */ (err).stdout
      || /** @type {{ message?: unknown }} */ (err).message)
    : err;
  return String(rawDetail || 'gh command failed').trim().split(/\r?\n/)[0];
}

function runGhCommand(exec, canonicalRoot, ghArgs, stdinText) {
  const opts = {
    cwd: canonicalRoot,
    encoding: 'utf8',
    timeout: 8000,
    stdio: stdinText !== undefined ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
    ...(stdinText !== undefined ? { input: stdinText } : {})
  };
  return String(exec('gh', ghArgs, opts) || '');
}

function resolveOptionalGitHubRemote(canonicalRoot, overrideRemote) {
  if (overrideRemote && typeof overrideRemote === 'object' && overrideRemote.owner && overrideRemote.repo) {
    return /** @type {{ owner: string, repo: string, webUrl?: string }} */ (overrideRemote);
  }
  try {
    const info = getRepoRemoteInfo(canonicalRoot);
    return (info && info.owner && info.repo) ? info : null;
  } catch {
    return null;
  }
}

function parseRestSingleIssueResponse(rawOut) {
  if (typeof rawOut !== 'string' || !rawOut.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(rawOut);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const labels = Array.isArray(parsed.labels)
    ? parsed.labels.map((l) => (typeof l === 'string' ? l.trim() : (l && typeof l.name === 'string' ? l.name.trim() : ''))).filter(Boolean)
    : undefined;
  const rawState = typeof parsed.state === 'string' ? parsed.state.trim().toUpperCase() : '';
  const state = (rawState === 'CLOSED' || rawState === 'OPEN') ? /** @type {'OPEN'|'CLOSED'} */ (rawState) : undefined;
  return {
    ...(Number.isInteger(parsed.number) && parsed.number > 0 ? { number: parsed.number } : {}),
    ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}),
    ...(state ? { state } : {}),
    ...(labels !== undefined ? { labels } : {}),
    ...(typeof parsed.html_url === 'string' && parsed.html_url.trim()
      ? { url: parsed.html_url.trim() }
      : (typeof parsed.url === 'string' && /^https?:\/\/github\.com\//.test(parsed.url.trim()) ? { url: parsed.url.trim() } : {}))
  };
}

function ensureGitHubLabelExists(canonicalRoot, labelName, color, description, exec) {
  try {
    runGhCommand(exec, canonicalRoot, [
      'label',
      'create',
      labelName,
      '--color',
      color,
      '--description',
      description
    ]);
  } catch (err) {
    const detail = extractGhErrorDetail(err);
    if (/already exists/i.test(detail)) {
      return;
    }
    throw new Error(`CRITICAL: Failed to ensure GitHub label '${labelName}': ${detail}`);
  }
}

function ensureGitHubModelLabel(canonicalRoot, labelName, resolvedModelId, exec) {
  const tag = labelName.replace(/^model:/i, '');
  const description = `Solony execution model recommendation: ${tag} (${resolvedModelId})`;
  ensureGitHubLabelExists(canonicalRoot, labelName, ISSUE_MODEL_LABEL_COLOR, description, exec);
}

function ensureGitHubWaveLabel(canonicalRoot, labelName, waveValue, exec) {
  ensureGitHubLabelExists(canonicalRoot, labelName, ISSUE_WAVE_LABEL_COLOR, `Solony execution wave ${waveValue}`, exec);
}

function ensureGitHubBundleLabel(canonicalRoot, labelName, bundleSlug, exec) {
  ensureGitHubLabelExists(canonicalRoot, labelName, ISSUE_BUNDLE_LABEL_COLOR, `Solony issue bundle: ${bundleSlug}`, exec);
}

function ensureGitHubPriorityLabel(canonicalRoot, priorityLabel, exec) {
  const meta = ISSUE_PRIORITY_LABEL_META[priorityLabel] || ISSUE_PRIORITY_LABEL_META.P2;
  ensureGitHubLabelExists(canonicalRoot, priorityLabel, meta.color, meta.description, exec);
}

function refreshAndMergeIssueSnapshot(canonicalRoot, issueNumber, fallbackPatch, execFn, options = {}) {
  const existingLocal = readExistingLocalIssues(canonicalRoot);
  const fetched = options.skipRemoteRefresh
    ? []
    : fetchGitHubIssues(canonicalRoot, {
        forceRefresh: true,
        ...(execFn ? { execFn } : {})
      });

  const mergedMap = new Map();
  for (const item of existingLocal) mergedMap.set(item.number, item);
  for (const item of fetched) mergedMap.set(item.number, item);

  const existingEntry = mergedMap.get(issueNumber);
  if (existingEntry) {
    const nextRaw = {
      ...existingEntry,
      ...(fallbackPatch.title !== undefined ? { title: fallbackPatch.title } : {}),
      ...(fallbackPatch.state !== undefined ? { state: fallbackPatch.state } : {}),
      ...(fallbackPatch.labels !== undefined
        ? {
            labels: fallbackPatch.labels,
            recommendedModel: undefined,
            wave: undefined,
            executionMode: undefined,
            bundle: undefined,
            priority: undefined
          }
        : {}),
      ...(fallbackPatch.url ? { url: fallbackPatch.url } : {})
    };
    mergedMap.set(issueNumber, categorizeIssue(nextRaw));
  } else {
    let remoteInfo = null;
    try {
      remoteInfo = getRepoRemoteInfo(canonicalRoot);
    } catch { /* optional remote */ }
    const fallbackUrl = fallbackPatch.url || (remoteInfo ? `${remoteInfo.webUrl}/issues/${issueNumber}` : '');
    mergedMap.set(issueNumber, categorizeIssue({
      number: issueNumber,
      title: fallbackPatch.title || `#${issueNumber}`,
      state: fallbackPatch.state || 'OPEN',
      url: fallbackUrl,
      labels: fallbackPatch.labels || []
    }));
  }

  const refreshedList = Array.from(mergedMap.values()).sort((a, b) => a.number - b.number);
  persistIssuesSnapshot(canonicalRoot, refreshedList);
  clearGitHubIssuesCache();
  return /** @type {Record<string, unknown>} */ (mergedMap.get(issueNumber));
}

function readCurrentIssueSnapshot(canonicalRoot, issueNumber, exec, remoteInfo = null) {
  try {
    const readArgs = (remoteInfo && remoteInfo.owner && remoteInfo.repo)
      ? ['api', `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNumber}`]
      : ['issue', 'view', String(issueNumber), '--json', 'number,title,state,labels'];
    const raw = runGhCommand(exec, canonicalRoot, readArgs);
    if (raw.trim()) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const labels = Array.isArray(parsed.labels)
          ? parsed.labels.map((l) => (typeof l === 'string' ? l.trim() : (l && typeof l.name === 'string' ? l.name.trim() : ''))).filter(Boolean)
          : [];
        const normState = typeof parsed.state === 'string' ? parsed.state.trim().toUpperCase() : '';
        return {
          ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}),
          ...(normState === 'CLOSED' || normState === 'OPEN' ? { state: /** @type {'OPEN'|'CLOSED'} */ (normState) } : {}),
          labels
        };
      }
    }
  } catch { /* fallback to local snapshot */ }
  const local = readExistingLocalIssues(canonicalRoot).find((i) => i.number === issueNumber);
  if (local) {
    return {
      ...(typeof local.title === 'string' ? { title: local.title } : {}),
      ...(local.state === 'CLOSED' || local.state === 'OPEN' ? { state: local.state } : {}),
      labels: Array.isArray(local.labels) ? local.labels.map(String) : []
    };
  }
  return { labels: [] };
}

/**
 * Synchronous GitHub issue creation via REST API / `gh issue create`.
 * @param {string} workspacePath
 * @param {object} params
 */
export function createGitHubIssueSync(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  if (typeof input.title !== 'string' || !input.title.trim() || /[\r\n]/.test(input.title)) {
    throw new TypeError('CRITICAL: params.title must be a non-empty single-line string.');
  }
  const title = input.title.trim();
  if (input.body !== undefined && input.body !== null && typeof input.body !== 'string') {
    throw new TypeError('CRITICAL: params.body must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  if (input.availableModels !== undefined && !Array.isArray(input.availableModels)) {
    throw new TypeError('CRITICAL: params.availableModels must be an Array when provided.');
  }

  const { labelName, resolvedModelId } = validateIssueModelTag(input.modelTag, input.availableModels);
  const waveInfo = (input.wave !== undefined && input.wave !== null) ? validateIssueWave(input.wave) : null;
  const bundleInfo = (input.bundle !== undefined && input.bundle !== null) ? validateIssueBundle(input.bundle) : null;
  let priorityInfo = (input.priority !== undefined && input.priority !== null) ? validateIssuePriority(input.priority) : null;

  const extraLabels = [];
  for (const lbl of normalizeLabelList(input.labels, 'params.labels')) {
    if (/^model:/i.test(lbl)) continue;
    if (waveInfo && /^wave:/i.test(lbl)) continue;
    if (bundleInfo && /^bundle:/i.test(lbl)) continue;
    const prioMatch = lbl.match(ISSUE_PRIORITY_LABEL_RE);
    if (prioMatch) {
      if (!priorityInfo) {
        priorityInfo = validateIssuePriority(prioMatch[1]);
      }
      continue;
    }
    extraLabels.push(lbl);
  }
  const allLabels = [
    ...extraLabels,
    labelName,
    ...(waveInfo ? [waveInfo.labelName] : []),
    ...(bundleInfo ? [bundleInfo.labelName] : []),
    ...(priorityInfo ? [priorityInfo.labelName] : [])
  ];
  const body = typeof input.body === 'string' ? input.body : '';

  const { canonicalRoot } = getWorkspaceConfig(workspacePath);
  const exec = /** @type {Function} */ (input.execFn || execFileSync);
  const remoteInfo = resolveOptionalGitHubRemote(canonicalRoot, input.remoteInfo);

  ensureGitHubModelLabel(canonicalRoot, labelName, resolvedModelId, exec);
  if (waveInfo) ensureGitHubWaveLabel(canonicalRoot, waveInfo.labelName, waveInfo.wave, exec);
  if (bundleInfo) ensureGitHubBundleLabel(canonicalRoot, bundleInfo.labelName, bundleInfo.bundle, exec);
  if (priorityInfo) ensureGitHubPriorityLabel(canonicalRoot, priorityInfo.labelName, exec);

  let issueNumber;
  let createdUrl = '';
  let restCreated = null;

  if (remoteInfo) {
    const payload = JSON.stringify({ title, body, labels: allLabels });
    let stdout = '';
    try {
      stdout = runGhCommand(
        exec,
        canonicalRoot,
        ['api', '-X', 'POST', `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues`, '--input', '-'],
        payload
      );
    } catch (err) {
      const detail = extractGhErrorDetail(err);
      throw new Error(`CRITICAL: Failed to create GitHub issue: ${detail}`);
    }
    restCreated = parseRestSingleIssueResponse(stdout);
    if (restCreated && restCreated.number) {
      issueNumber = restCreated.number;
      createdUrl = restCreated.url || '';
    } else {
      const numMatch = stdout.match(/\/issues\/(\d+)\b/) || stdout.match(/^\s*#?(\d+)\s*$/m);
      if (!numMatch) {
        throw new Error(`CRITICAL: Unable to parse created issue number from gh output: '${stdout.trim()}'.`);
      }
      issueNumber = Number.parseInt(numMatch[1], 10);
      const urlMatch = stdout.match(/https?:\/\/\S+\/issues\/\d+/);
      createdUrl = urlMatch ? urlMatch[0] : '';
    }
  } else {
    const ghArgs = ['issue', 'create', '--title', title, '--body', body];
    for (const lbl of allLabels) {
      ghArgs.push('--label', lbl);
    }

    let stdout = '';
    try {
      stdout = runGhCommand(exec, canonicalRoot, ghArgs);
    } catch (err) {
      const detail = extractGhErrorDetail(err);
      throw new Error(`CRITICAL: Failed to create GitHub issue: ${detail}`);
    }

    const numMatch = stdout.match(/\/issues\/(\d+)\b/) || stdout.match(/^\s*#?(\d+)\s*$/m);
    if (!numMatch) {
      throw new Error(`CRITICAL: Unable to parse created issue number from gh output: '${stdout.trim()}'.`);
    }
    issueNumber = Number.parseInt(numMatch[1], 10);
    const urlMatch = stdout.match(/https?:\/\/\S+\/issues\/\d+/);
    createdUrl = urlMatch ? urlMatch[0] : '';
  }

  const createdIssue = refreshAndMergeIssueSnapshot(
    canonicalRoot,
    issueNumber,
    {
      title: (restCreated && restCreated.title) || title,
      state: 'OPEN',
      labels: (restCreated && restCreated.labels) || allLabels,
      ...(createdUrl ? { url: createdUrl } : {})
    },
    /** @type {Function|undefined} */ (input.execFn),
    { skipRemoteRefresh: Boolean(remoteInfo) }
  );

  return {
    canonicalRoot,
    issuesFile: '.solony/issues.json',
    issue: createdIssue,
    modelLabel: labelName,
    resolvedModelId,
    ...(waveInfo ? { waveLabel: waveInfo.labelName } : {}),
    ...(bundleInfo ? { bundleLabel: bundleInfo.labelName } : {}),
    ...(priorityInfo ? { priorityLabel: priorityInfo.labelName } : {})
  };
}

/**
 * Synchronous GitHub issue update via REST API / `gh issue edit`.
 * @param {string} workspacePath
 * @param {object} params
 */
export function updateGitHubIssueSync(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  const issueNumber = parseSingleGitHubIssueNumber(input.issueNumber);

  if (input.title !== undefined && input.title !== null) {
    if (typeof input.title !== 'string' || !input.title.trim() || /[\r\n]/.test(input.title)) {
      throw new TypeError('CRITICAL: params.title must be a non-empty single-line string when provided.');
    }
  }
  if (input.body !== undefined && input.body !== null && typeof input.body !== 'string') {
    throw new TypeError('CRITICAL: params.body must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  if (input.availableModels !== undefined && !Array.isArray(input.availableModels)) {
    throw new TypeError('CRITICAL: params.availableModels must be an Array when provided.');
  }

  const hasTitle = typeof input.title === 'string' && input.title.trim().length > 0;
  const hasBody = typeof input.body === 'string';
  const hasModelField = input.modelTag !== undefined;
  const hasWaveField = input.wave !== undefined;
  const hasBundleField = input.bundle !== undefined;
  const hasPriorityField = input.priority !== undefined;
  const rawExtraAddLabels = normalizeLabelList(input.addLabels, 'params.addLabels');
  const extraRemoveLabels = normalizeLabelList(input.removeLabels, 'params.removeLabels');

  if (rawExtraAddLabels.some((l) => /^model:/i.test(l))) {
    throw new TypeError('CRITICAL: Use params.modelTag instead of params.addLabels to set or change model:* labels.');
  }
  if (rawExtraAddLabels.some((l) => /^wave:/i.test(l))) {
    throw new TypeError('CRITICAL: Use params.wave instead of params.addLabels to set or change wave:* labels.');
  }
  if (rawExtraAddLabels.some((l) => /^bundle:/i.test(l))) {
    throw new TypeError('CRITICAL: Use params.bundle instead of params.addLabels to set or change bundle:* labels.');
  }
  if (hasPriorityField && rawExtraAddLabels.some((l) => ISSUE_PRIORITY_LABEL_RE.test(l))) {
    throw new TypeError('CRITICAL: Use params.priority instead of params.addLabels to set or change P0-P4 priority labels.');
  }

  let inferredPriorityInfo = null;
  const extraAddLabels = [];
  for (const lbl of rawExtraAddLabels) {
    const prioMatch = lbl.match(ISSUE_PRIORITY_LABEL_RE);
    if (prioMatch) {
      inferredPriorityInfo = validateIssuePriority(prioMatch[1]);
      continue;
    }
    extraAddLabels.push(lbl);
  }

  if (!hasTitle && !hasBody && !hasModelField && !hasWaveField && !hasBundleField && !hasPriorityField && !inferredPriorityInfo && extraAddLabels.length === 0 && extraRemoveLabels.length === 0) {
    throw new TypeError('CRITICAL: At least one field (title, body, modelTag, wave, bundle, priority, addLabels, removeLabels) must be provided.');
  }

  const targetModelInfo = (hasModelField && input.modelTag !== null)
    ? validateIssueModelTag(input.modelTag, input.availableModels)
    : null;
  const targetWaveInfo = (hasWaveField && input.wave !== null) ? validateIssueWave(input.wave) : null;
  const targetBundleInfo = (hasBundleField && input.bundle !== null) ? validateIssueBundle(input.bundle) : null;
  const managePriority = hasPriorityField || Boolean(inferredPriorityInfo);
  const targetPriorityInfo = hasPriorityField
    ? (input.priority !== null ? validateIssuePriority(input.priority) : null)
    : inferredPriorityInfo;

  const { canonicalRoot } = getWorkspaceConfig(workspacePath);
  const exec = /** @type {Function} */ (input.execFn || execFileSync);
  const remoteInfo = resolveOptionalGitHubRemote(canonicalRoot, input.remoteInfo);
  const currentSnapshot = readCurrentIssueSnapshot(canonicalRoot, issueNumber, exec, remoteInfo);

  const removedModelLabels = [];
  const removedWaveLabels = [];
  const removedBundleLabels = [];
  const removedPriorityLabels = [];
  const addSet = new Set(extraAddLabels);
  const removeSet = new Set(extraRemoveLabels);

  if (hasModelField) {
    if (targetModelInfo) ensureGitHubModelLabel(canonicalRoot, targetModelInfo.labelName, targetModelInfo.resolvedModelId, exec);
    for (const existingLabel of currentSnapshot.labels) {
      if (/^model:/i.test(existingLabel) && (!targetModelInfo || existingLabel.toLowerCase() !== targetModelInfo.labelName.toLowerCase())) {
        removedModelLabels.push(existingLabel);
        removeSet.add(existingLabel);
      }
    }
    if (targetModelInfo && !currentSnapshot.labels.some((l) => l.toLowerCase() === targetModelInfo.labelName.toLowerCase())) {
      addSet.add(targetModelInfo.labelName);
    }
  }

  if (hasWaveField) {
    if (targetWaveInfo) ensureGitHubWaveLabel(canonicalRoot, targetWaveInfo.labelName, targetWaveInfo.wave, exec);
    for (const existingLabel of currentSnapshot.labels) {
      if (/^wave:/i.test(existingLabel) && (!targetWaveInfo || existingLabel.toLowerCase() !== targetWaveInfo.labelName.toLowerCase())) {
        removedWaveLabels.push(existingLabel);
        removeSet.add(existingLabel);
      }
    }
    if (targetWaveInfo && !currentSnapshot.labels.some((l) => l.toLowerCase() === targetWaveInfo.labelName.toLowerCase())) {
      addSet.add(targetWaveInfo.labelName);
    }
  }

  if (hasBundleField) {
    if (targetBundleInfo) ensureGitHubBundleLabel(canonicalRoot, targetBundleInfo.labelName, targetBundleInfo.bundle, exec);
    for (const existingLabel of currentSnapshot.labels) {
      if (/^bundle:/i.test(existingLabel) && (!targetBundleInfo || existingLabel.toLowerCase() !== targetBundleInfo.labelName.toLowerCase())) {
        removedBundleLabels.push(existingLabel);
        removeSet.add(existingLabel);
      }
    }
    if (targetBundleInfo && !currentSnapshot.labels.some((l) => l.toLowerCase() === targetBundleInfo.labelName.toLowerCase())) {
      addSet.add(targetBundleInfo.labelName);
    }
  }

  if (managePriority) {
    if (targetPriorityInfo) ensureGitHubPriorityLabel(canonicalRoot, targetPriorityInfo.labelName, exec);
    for (const existingLabel of currentSnapshot.labels) {
      if (ISSUE_PRIORITY_LABEL_RE.test(existingLabel) && (!targetPriorityInfo || existingLabel.toLowerCase() !== targetPriorityInfo.labelName.toLowerCase())) {
        removedPriorityLabels.push(existingLabel);
        removeSet.add(existingLabel);
      }
    }
    if (targetPriorityInfo && !currentSnapshot.labels.some((l) => l.toLowerCase() === targetPriorityInfo.labelName.toLowerCase())) {
      addSet.add(targetPriorityInfo.labelName);
    }
  }

  const removeLower = new Set(Array.from(removeSet).map((l) => l.toLowerCase()));
  const nextLabels = currentSnapshot.labels.filter((l) => !removeLower.has(l.toLowerCase()));
  for (const lbl of addSet) {
    if (!nextLabels.some((existing) => existing.toLowerCase() === lbl.toLowerCase())) {
      nextLabels.push(lbl);
    }
  }

  let restUpdated = null;
  if (remoteInfo) {
    const patchBody = {};
    if (hasTitle) patchBody.title = /** @type {string} */ (input.title).trim();
    if (hasBody) patchBody.body = /** @type {string} */ (input.body);
    if (addSet.size > 0 || removeSet.size > 0) patchBody.labels = nextLabels;
    if (Object.keys(patchBody).length > 0) {
      try {
        const raw = runGhCommand(
          exec,
          canonicalRoot,
          ['api', '-X', 'PATCH', `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNumber}`, '--input', '-'],
          JSON.stringify(patchBody)
        );
        restUpdated = parseRestSingleIssueResponse(raw);
      } catch (err) {
        const detail = extractGhErrorDetail(err);
        throw new Error(`CRITICAL: Failed to update GitHub issue #${issueNumber}: ${detail}`);
      }
    }
  } else {
    const ghArgs = ['issue', 'edit', String(issueNumber)];
    if (hasTitle) ghArgs.push('--title', /** @type {string} */ (input.title).trim());
    if (hasBody) ghArgs.push('--body', /** @type {string} */ (input.body));
    for (const lbl of addSet) ghArgs.push('--add-label', lbl);
    for (const lbl of removeSet) ghArgs.push('--remove-label', lbl);

    if (ghArgs.length > 3) {
      try {
        runGhCommand(exec, canonicalRoot, ghArgs);
      } catch (err) {
        const detail = extractGhErrorDetail(err);
        throw new Error(`CRITICAL: Failed to update GitHub issue #${issueNumber}: ${detail}`);
      }
    }
  }

  const updatedIssue = refreshAndMergeIssueSnapshot(
    canonicalRoot,
    issueNumber,
    {
      ...(restUpdated || {}),
      ...(hasTitle ? { title: /** @type {string} */ (input.title).trim() } : {}),
      labels: nextLabels
    },
    /** @type {Function|undefined} */ (input.execFn),
    { skipRemoteRefresh: Boolean(remoteInfo) }
  );

  return {
    canonicalRoot,
    issuesFile: '.solony/issues.json',
    issue: updatedIssue,
    modelLabel: targetModelInfo
      ? targetModelInfo.labelName
      : (typeof updatedIssue.recommendedModel === 'string' && updatedIssue.recommendedModel ? `model:${updatedIssue.recommendedModel}` : null),
    removedModelLabels,
    waveLabel: targetWaveInfo
      ? targetWaveInfo.labelName
      : (typeof updatedIssue.wave === 'string' && updatedIssue.wave ? `wave:${updatedIssue.wave}` : null),
    removedWaveLabels,
    bundleLabel: targetBundleInfo
      ? targetBundleInfo.labelName
      : (typeof updatedIssue.bundle === 'string' && updatedIssue.bundle ? `bundle:${updatedIssue.bundle}` : null),
    removedBundleLabels,
    priorityLabel: targetPriorityInfo
      ? targetPriorityInfo.labelName
      : (typeof updatedIssue.priority === 'string' && updatedIssue.priority ? updatedIssue.priority : null),
    removedPriorityLabels
  };
}

/**
 * Synchronous GitHub issue state transition (`OPEN` / `CLOSED`).
 * @param {string} workspacePath
 * @param {object} params
 * @param {'CLOSED'|'OPEN'} targetState
 */
export function mutateGitHubIssueStateSync(workspacePath, params, targetState) {
  const input = requirePlainObject(params, 'params');
  const issueNumber = parseSingleGitHubIssueNumber(input.issueNumber);

  if (input.comment !== undefined && input.comment !== null && typeof input.comment !== 'string') {
    throw new TypeError('CRITICAL: params.comment must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }

  const { canonicalRoot } = getWorkspaceConfig(workspacePath);
  const subcmd = targetState === 'CLOSED' ? 'close' : 'reopen';
  const cleanComment = typeof input.comment === 'string' ? input.comment.trim() : '';
  const remoteInfo = resolveOptionalGitHubRemote(canonicalRoot, input.remoteInfo);
  const exec = /** @type {Function} */ (input.execFn || execFileSync);

  let restPatch = null;
  if (remoteInfo) {
    try {
      if (cleanComment) {
        runGhCommand(exec, canonicalRoot, [
          'api',
          '-X',
          'POST',
          `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNumber}/comments`,
          '-f',
          `body=${cleanComment}`
        ]);
      }
      const raw = runGhCommand(exec, canonicalRoot, [
        'api',
        '-X',
        'PATCH',
        `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNumber}`,
        '-f',
        `state=${targetState === 'CLOSED' ? 'closed' : 'open'}`
      ]);
      restPatch = parseRestSingleIssueResponse(raw);
    } catch (err) {
      const detail = extractGhErrorDetail(err);
      throw new Error(`CRITICAL: Failed to ${subcmd} GitHub issue #${issueNumber}: ${detail}`);
    }
  } else {
    const ghArgs = ['issue', subcmd, String(issueNumber)];
    if (cleanComment) {
      ghArgs.push('--comment', cleanComment);
    }
    try {
      runGhCommand(exec, canonicalRoot, ghArgs);
    } catch (err) {
      const detail = extractGhErrorDetail(err);
      throw new Error(`CRITICAL: Failed to ${subcmd} GitHub issue #${issueNumber}: ${detail}`);
    }
  }

  const updatedIssue = refreshAndMergeIssueSnapshot(
    canonicalRoot,
    issueNumber,
    {
      ...(restPatch || {}),
      state: targetState
    },
    /** @type {Function|undefined} */ (input.execFn),
    { skipRemoteRefresh: Boolean(remoteInfo) }
  );
  return {
    canonicalRoot,
    issuesFile: '.solony/issues.json',
    issue: updatedIssue,
    comment: cleanComment
  };
}

function buildUnifiedGitHubSnapshot(issues, meta, version, extras = {}) {
  const list = Array.isArray(issues) ? issues : [];
  const open = list.filter((i) => String(i?.state || 'OPEN').toUpperCase() !== 'CLOSED');
  const closed = list.filter((i) => String(i?.state || 'OPEN').toUpperCase() === 'CLOSED');
  const milestones = extractGitHubMilestonesFromIssues(list);
  const resolvedVersion = (typeof version === 'string' && version.trim())
    ? version.trim()
    : computeIssuesVersion(list, meta || null);
  return {
    provider: 'github',
    issues: list,
    milestones,
    meta: meta || null,
    version: resolvedVersion,
    open,
    closed,
    items: list,
    ...extras
  };
}

function enrichUnifiedGitHubPagedResult(paged, atomicProjects, viewId, milestones) {
  const projects = Array.isArray(atomicProjects) ? atomicProjects : [];
  const enrichList = (items) => enrichIssuesWithSessions(Array.isArray(items) ? items : [], projects);

  if (paged.section === 'all') {
    const openItems = enrichList(paged.open.items);
    const closedItems = enrichList(paged.closed.items);
    const allItems = enrichList(paged.issues);
    return {
      ...paged,
      provider: 'github',
      ...(viewId ? { view: viewId } : {}),
      milestones,
      meta: paged.meta || null,
      version: paged.version || computeIssuesVersion(allItems, paged.meta || null),
      open: { ...paged.open, items: openItems },
      closed: { ...paged.closed, items: closedItems },
      issues: allItems,
      items: allItems
    };
  }

  const sectionItems = enrichList(paged.items);
  return {
    ...paged,
    provider: 'github',
    ...(viewId ? { view: viewId } : {}),
    milestones,
    meta: paged.meta || null,
    version: paged.version || computeIssuesVersion(sectionItems, paged.meta || null),
    issues: sectionItems,
    items: sectionItems
  };
}

/**
 * Built-in GitHub `IssueTrackerProvider` implementation.
 */
export const githubTrackerProvider = Object.freeze({
  id: 'github',
  displayName: 'GitHub',
  keyPlaceholder: 'Search #issue, title, or type #123…',
  capabilities: GITHUB_TRACKER_CAPABILITIES,

  /**
   * Parses a GitHub issue key (`#123`, `123`, `GH-123`, `issue-123`, GitHub URL).
   * Returns `null` for keys belonging to other trackers (e.g. `AXI-12`).
   */
  parseKey(raw) {
    if (typeof raw !== 'string' && typeof raw !== 'number') {
      throw new TypeError('CRITICAL: raw issue key must be a string or number.');
    }
    const parsed = parseIssueKey(raw);
    if (!parsed || parsed.provider !== 'github') return null;
    return parsed;
  },

  /**
   * Formats a GitHub issue object or raw reference into canonical `#N` form.
   */
  formatKey(issue) {
    if (typeof issue === 'string' || typeof issue === 'number') {
      const parsed = this.parseKey(issue);
      if (!parsed) {
        throw new TypeError(`CRITICAL: Invalid GitHub issue key '${issue}'.`);
      }
      return parsed.key;
    }
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
      throw new TypeError('CRITICAL: issue must be a non-null plain object, string, or number.');
    }
    for (const candidate of [issue.key, issue.identifier, issue.number]) {
      if (candidate !== undefined && candidate !== null && candidate !== '') {
        const parsed = this.parseKey(candidate);
        if (parsed) return parsed.key;
      }
    }
    throw new TypeError('CRITICAL: GitHub issue object must have a valid key, identifier, or positive integer number.');
  },

  /**
   * Extracts only GitHub issue references (`#123`, `GH-123`, `issue-123`, GitHub URLs) from text.
   */
  extractKeys(text) {
    if (typeof text !== 'string') {
      throw new TypeError('CRITICAL: text must be a string.');
    }
    if (!text.trim()) return [];
    const keys = new Set();
    const patterns = [
      /(?:^|[^\w])#([1-9]\d*)\b/g,
      /(?:^|[^\w])(?:GH|issue)[-_]([1-9]\d*)\b/gi,
      /https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/([1-9]\d*)\b/gi
    ];
    for (const re of patterns) {
      let match;
      while ((match = re.exec(text)) !== null) {
        const num = Number.parseInt(match[1], 10);
        if (Number.isInteger(num) && num > 0) keys.add(`#${num}`);
      }
    }
    return Array.from(keys).sort(compareIssueKeys);
  },

  /**
   * Reads GitHub issues (cached or live) in the strict unified snapshot shape.
   */
  getIssues(canonicalRoot, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const options = opts || {};
    if (options.cacheOnly === true) {
      const localIssues = readExistingLocalIssues(root);
      const meta = getGitHubIssuesMeta(root);
      const version = getGitHubIssuesVersion(root) || computeIssuesVersion(localIssues, meta);
      return buildUnifiedGitHubSnapshot(localIssues, meta, version, { cold: localIssues.length === 0, needsAsyncRefresh: false });
    }
    const nonBlocking = options.nonBlocking === true || options.hydration === 'background';
    const cold = nonBlocking && !hasCachedGitHubIssues(root);
    const rawIssues = fetchGitHubIssues(root, {
      ...(options.remoteInfo !== undefined ? { remoteInfo: options.remoteInfo } : {}),
      ...(options.forceRefresh === true ? { forceRefresh: true } : {}),
      ...(typeof options.execFn === 'function' ? { execFn: options.execFn } : {}),
      nonBlocking
    });
    if (options.forceRefresh === true) {
      persistIssuesSnapshot(root, rawIssues);
    }
    const meta = getGitHubIssuesMeta(root);
    const version = getGitHubIssuesVersion(root) || computeIssuesVersion(rawIssues, meta);
    return buildUnifiedGitHubSnapshot(rawIssues, meta, version, { cold, needsAsyncRefresh: false });
  },

  /**
   * Refreshes GitHub issues asynchronously in the background and returns the unified snapshot shape.
   */
  async refreshInBackground(canonicalRoot, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const rawIssues = await refreshGitHubIssuesInBackground(root, opts || {});
    const meta = getGitHubIssuesMeta(root);
    const version = getGitHubIssuesVersion(root) || computeIssuesVersion(rawIssues, meta);
    return buildUnifiedGitHubSnapshot(rawIssues, meta, version, { cold: false, needsAsyncRefresh: false });
  },

  /**
   * Searches and/or paginates GitHub issues in the strict unified response shape.
   */
  async searchAndPaginate(canonicalRoot, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const options = opts || {};
    const query = typeof options.query === 'string' ? options.query.trim() : '';
    const section = typeof options.section === 'string' && options.section.trim()
      ? options.section.trim().toLowerCase()
      : 'all';
    const atomicProjects = Array.isArray(options.atomicProjects) ? options.atomicProjects : [];
    const viewId = typeof options.viewId === 'string' && options.viewId.trim() ? options.viewId.trim() : null;

    if (query.length > 0) {
      const searched = await searchGitHubIssuesAsync(root, {
        query,
        section,
        ...(options.page !== undefined ? { page: options.page } : {}),
        ...(options.openPage !== undefined ? { openPage: options.openPage } : {}),
        ...(options.closedPage !== undefined ? { closedPage: options.closedPage } : {}),
        ...(options.pageSize !== undefined ? { pageSize: Math.min(options.pageSize, 100) } : {}),
        ...(options.cursor !== undefined ? { cursor: options.cursor } : {}),
        upToPage: Boolean(options.upToPage),
        sort: options.sort === 'wave' ? 'wave' : 'default',
        ...(options.groupBy !== undefined ? { groupBy: options.groupBy } : {}),
        ...(options.orderBy !== undefined ? { orderBy: options.orderBy } : {}),
        forceRefresh: Boolean(options.forceRefresh)
      });
      const sourceIssues = searched.section === 'all' ? searched.issues : searched.items;
      const milestones = extractGitHubMilestonesFromIssues(Array.isArray(sourceIssues) ? sourceIssues : []);
      return enrichUnifiedGitHubPagedResult(searched, atomicProjects, viewId, milestones);
    }

    if (options.forceRefresh === true) {
      await refreshGitHubIssuesInBackground(root);
    }

    let rawIssues = fetchGitHubIssues(root, { nonBlocking: false });
    let meta = getGitHubIssuesMeta(root);
    let version = getGitHubIssuesVersion(root);

    if ((section === 'open' || section === 'closed') && meta) {
      const effectivePageSize = options.pageSize || 50;
      const cursor = typeof options.cursor === 'string' ? options.cursor : undefined;
      const requestedEnd = cursor && /^o:(\d+)$/.test(cursor)
        ? (Number.parseInt(cursor.slice(2), 10) + effectivePageSize)
        : ((options.page || 1) * effectivePageSize);
      const loadedCount = section === 'open' ? meta.loadedOpenCount : meta.loadedClosedCount;
      const isTruncated = section === 'open' ? meta.openTruncated : meta.closedTruncated;
      if (isTruncated && requestedEnd > loadedCount) {
        const more = await fetchMoreGitHubIssuesAsync(root, {
          section,
          ...(options.orderBy !== undefined ? { orderBy: options.orderBy } : {})
        });
        rawIssues = more.issues;
        meta = more.meta;
        version = more.version;
      }
    }

    const paged = paginateGitHubIssues(rawIssues, {
      section,
      ...(options.page !== undefined ? { page: options.page } : {}),
      ...(options.openPage !== undefined ? { openPage: options.openPage } : {}),
      ...(options.closedPage !== undefined ? { closedPage: options.closedPage } : {}),
      ...(options.pageSize !== undefined ? { pageSize: options.pageSize } : {}),
      ...(options.cursor !== undefined ? { cursor: options.cursor } : {}),
      upToPage: Boolean(options.upToPage),
      sort: options.sort === 'wave' ? 'wave' : 'default',
      ...(options.groupBy !== undefined ? { groupBy: options.groupBy } : {}),
      ...(options.orderBy !== undefined ? { orderBy: options.orderBy } : {}),
      meta,
      version
    });
    const milestones = extractGitHubMilestonesFromIssues(rawIssues);
    return enrichUnifiedGitHubPagedResult(paged, atomicProjects, viewId, milestones);
  },

  /**
   * Returns setup/auth readiness and workspace subtitle (`owner/repo` or `.solony/issues.json`).
   */
  getStatus(canonicalRoot, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const options = opts || {};
    // Callers that already resolved the remote (even to `null`) pass it to avoid a second lookup.
    let remoteInfo = Object.prototype.hasOwnProperty.call(options, 'remoteInfo') ? (options.remoteInfo || null) : undefined;
    if (remoteInfo === undefined) {
      try {
        remoteInfo = getRepoRemoteInfo(root);
      } catch {
        remoteInfo = null;
      }
    }
    const webUrl = typeof remoteInfo?.webUrl === 'string' && remoteInfo.webUrl.trim()
      ? remoteInfo.webUrl.trim().replace(/\/+$/, '')
      : null;
    const slug = (remoteInfo?.owner && remoteInfo?.repo)
      ? `${remoteInfo.owner}/${remoteInfo.repo}`
      : (webUrl ? (webUrl.match(/github\.com\/([^/]+\/[^/]+)$/i)?.[1] || webUrl) : null);

    return {
      provider: 'github',
      displayName: 'GitHub',
      configured: true,
      ready: true,
      subtitle: slug || '.solony/issues.json',
      subtitleUrl: webUrl ? `${webUrl}/issues` : null,
      hintTitle: webUrl
        ? `Open ${webUrl}/issues in browser`
        : 'Local GitHub issues snapshot (.solony/issues.json)',
      capabilities: GITHUB_TRACKER_CAPABILITIES,
      details: {
        repoWebUrl: webUrl,
        owner: remoteInfo?.owner || null,
        repo: remoteInfo?.repo || null
      }
    };
  },

  clearCache() {
    clearGitHubIssuesCache();
  },

  createIssue(canonicalRoot, input, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    const params = requirePlainObject(input, 'input');
    const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
    return createGitHubIssueSync(root, { ...options, ...params });
  },

  updateIssue(canonicalRoot, key, patch, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    const patchObj = requirePlainObject(patch, 'patch');
    const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
    return updateGitHubIssueSync(root, { ...options, ...patchObj, issueNumber: key });
  },

  closeIssue(canonicalRoot, key, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const options = opts || {};
    if (options.async === true) {
      // UI state transitions pass `stateReason` (possibly null) → GitHub state API (optional state_reason).
      // Archive wrap-up omits it and passes `comment`/`timeoutMs` → closeGitHubIssueAsync.
      if (options.stateReason !== undefined) {
        return setGitHubIssueStateAsync(root, {
          issueNumber: key,
          state: 'CLOSED',
          stateReason: options.stateReason
        });
      }
      const parsed = this.parseKey(key);
      if (!parsed) {
        throw new TypeError(`CRITICAL: Invalid GitHub issue key '${key}'.`);
      }
      return closeGitHubIssueAsync(root, {
        issueNumber: parsed.number,
        comment: typeof options.comment === 'string' ? options.comment : '',
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        ...(typeof options.execAsyncFn === 'function' ? { execAsyncFn: options.execAsyncFn } : {}),
        ...(typeof options.execFn === 'function' ? { execFn: options.execFn } : {})
      });
    }
    return mutateGitHubIssueStateSync(root, { ...options, issueNumber: key }, 'CLOSED');
  },

  reopenIssue(canonicalRoot, key, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const options = opts || {};
    if (options.async === true) {
      return setGitHubIssueStateAsync(root, {
        issueNumber: key,
        state: 'OPEN'
      });
    }
    return mutateGitHubIssueStateSync(root, { ...options, issueNumber: key }, 'OPEN');
  }
});
