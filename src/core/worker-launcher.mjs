import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readJsonSafe, writeFileAtomic } from './fs-atomic.mjs';
import {
  cleanupBrokenWorktreeDir,
  ensureGitExclude,
  ensureRoadmapWorktree,
  ensureRoadmapWorktreeAsync,
  getGitMetadata,
  getGitMetadataAsync,
  normalizePath
} from './git-resolver.mjs';
import { gitMetadataSteps, resolveExecFileFn, runGitStepsAsync } from './git-status-reader.mjs';
import { ISSUE_BUNDLE_SLUG_RE, categorizeIssue, extractInlineBundleTag, extractIssueReferences, normalizeSessionIssues } from './github-issues.mjs';
import { extractInlineModelTag, extractInlineWaveTag, parseRoadmapMarkdown, resolveRoadmapFilePath } from './roadmap-markdown.mjs';
import { normalizeSessionRoadmapIds } from './session-manager.mjs';

export {
  DEFAULT_AGY_MODELS,
  DEFAULT_ACTIVE_MODEL_ID,
  clearModelCatalogCache,
  discoverAvailableModels,
  labelToModelId,
  formatModelDisplayLabel,
  resolveModelIdForTag,
  buildCanonicalModelTags,
  getAvailableModelsCatalog
} from './model-catalog.mjs';

export {
  DEFAULT_AGENTAPI_TIMEOUT_MS,
  clearCachedAgentApiProjectId,
  getCachedAgentApiProjectId,
  extractAgentApiErrorMessage,
  extractPromptExecutionModel,
  executeAgentApiNewConversation,
  executeAgentApiNewConversationAsync,
  executeAgentApiSendMessage,
  executeAgentApiSendMessageAsync,
  executeAgentApiGetConversationMetadataAsync,
  dispatchMergeConflictResolutionAsync,
  buildLaunchRequestSignature,
  createPreparedLaunchRegistry
} from './agentapi-runner.mjs';

const GIT_EXEC_OPTS = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
const VALID_EXECUTION_MODES = new Set(['standard', 'plan', 'goal', 'boost']);
const MODEL_ID_REGEX = /^[a-zA-Z0-9._/@-]+$/;
const VALID_BRANCH_STRATEGIES = new Set(['isolated_worktree', 'current_branch', 'custom_branch']);

function cleanRawTitle(rawTitle, roadmapItemId = null, roadmapItemIds = []) {
  let clean = extractInlineBundleTag(extractInlineWaveTag(extractInlineModelTag(rawTitle).cleanText).cleanText).cleanText
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing Roadmap Milestones?\s*(?:\[[^\]]+\]\s*)+/i, '')
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing Roadmap Milestone\s*(\[[^\]]+\])?\s*/i, '')
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing GitHub Issues?\s*(?:\[[^\]]+\]\s*)+/i, '')
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing\s*/i, '')
    .replace(/^Atomic Project:?\s*/i, '')
    .trim();

  const rmCandidates = [];
  if (Array.isArray(roadmapItemIds)) {
    for (const id of roadmapItemIds) {
      if (typeof id === 'string' && id.trim()) rmCandidates.push(id.trim());
    }
  }
  if (roadmapItemId && typeof roadmapItemId === 'string' && roadmapItemId.trim()) {
    rmCandidates.push(roadmapItemId.trim());
  }
  if (rmCandidates.length > 0) {
    const escapedAlts = rmCandidates.map((id) => id.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('|');
    clean = clean.replace(new RegExp(`^(?:\\[?(?:${escapedAlts})\\]?:?\\s*)+`, 'i'), '').trim();
  }
  // Strip leading numeric issue bracket prefixes (preserving non-issue tags like [webgpu])
  clean = clean.replace(/^(?:\[(?:#|GH-|issue-)?\d+\]\s*)+/i, '').trim();
  clean = clean.replace(/(?:\s*\[(?:#|GH-|issue-)?\d+\])+\s*$/i, '').trim();
  return clean.replace(/^\s*(?:\[\s*\]\s*)+/, '').trim() || rawTitle.trim();
}

/**
 * Resolves all GitHub issue references linked to a roadmap milestone or sub-task
 * in `.solony/ROADMAP.md` as deduplicated ascending `#N` strings.
 *
 * @param {string} canonicalRoot - Canonical repository root directory.
 * @param {string|null|undefined} milestoneId - Roadmap milestone or sub-task ID (e.g. `R10`, `R10.1`).
 * @returns {string[]} Array of canonical `#N` issue identifiers.
 */
export function resolveMilestoneLinkedIssues(canonicalRoot, milestoneId) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (milestoneId === undefined || milestoneId === null) {
    return [];
  }
  if (typeof milestoneId !== 'string') {
    throw new TypeError('CRITICAL: milestoneId must be a string or null when provided.');
  }
  const cleanId = milestoneId.trim();
  if (!cleanId) {
    return [];
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const wsFile = join(root, '.solony', 'workspace.json');
  const wsConfig = existsSync(wsFile) ? readJsonSafe(wsFile, null) : null;
  const { path: roadmapMdPath } = resolveRoadmapFilePath(root, wsConfig);
  if (!existsSync(roadmapMdPath)) {
    return [];
  }

  const raw = readFileSync(roadmapMdPath, 'utf8').replace(/\0/g, '');
  const parsed = parseRoadmapMarkdown(raw);
  for (const item of parsed) {
    if (item.id === cleanId) {
      const refs = extractIssueReferences(item.title || '');
      if (refs.length > 0) return refs.map((n) => `#${n}`);
      const subNums = new Set();
      for (const st of item.subTasks || []) {
        for (const n of extractIssueReferences(`${st.title || ''} ${st.description || ''}`)) {
          subNums.add(n);
        }
      }
      if (subNums.size > 0) {
        return Array.from(subNums).sort((a, b) => a - b).map((n) => `#${n}`);
      }
      return [];
    }
    for (const st of item.subTasks || []) {
      if (st.id === cleanId) {
        const subRefs = extractIssueReferences(`${st.title || ''} ${st.description || ''}`);
        if (subRefs.length > 0) return subRefs.map((n) => `#${n}`);
        const parentRefs = extractIssueReferences(item.title || '');
        return parentRefs.map((n) => `#${n}`);
      }
    }
  }
  return [];
}

/**
 * Resolves the primary (lowest-numbered) GitHub issue linked to a roadmap milestone.
 *
 * @param {string} canonicalRoot - Canonical repository root directory.
 * @param {string|null|undefined} milestoneId - Roadmap milestone or sub-task ID.
 * @returns {string|null} Canonical `#N` issue string or `null`.
 */
export function resolveMilestoneLinkedIssue(canonicalRoot, milestoneId) {
  const issues = resolveMilestoneLinkedIssues(canonicalRoot, milestoneId);
  return issues.length > 0 ? issues[0] : null;
}

/**
 * Formats a standardized AGY sidebar title such as `[R10][#33][#34] Title`.
 *
 * @param {{ title: string, roadmapItemId?: string|null, roadmapItemIds?: string[]|string|null, issue?: string|null, issues?: string[]|string|null, maxLen?: number }} params
 * @returns {string}
 */
export function formatWorkerSessionTitle(params) {
  if (!params || typeof params !== 'object') {
    throw new TypeError('CRITICAL: params must be a non-null object.');
  }
  if (typeof params.title !== 'string' || !params.title.trim()) {
    throw new TypeError('CRITICAL: params.title must be a non-empty string.');
  }
  if (params.roadmapItemId !== undefined && params.roadmapItemId !== null && typeof params.roadmapItemId !== 'string') {
    throw new TypeError('CRITICAL: params.roadmapItemId must be a string or null.');
  }
  if (params.issue !== undefined && params.issue !== null && typeof params.issue !== 'string') {
    throw new TypeError('CRITICAL: params.issue must be a string or null.');
  }

  const maxLen = typeof params.maxLen === 'number' && params.maxLen > 10 ? params.maxLen : 80;
  const rmFromArray = params.roadmapItemIds !== undefined ? normalizeSessionRoadmapIds(params.roadmapItemIds) : [];
  const rmFromScalar = params.roadmapItemId && params.roadmapItemId.trim() ? [params.roadmapItemId.trim()] : [];
  const rmIds = rmFromArray.length > 0
    ? normalizeSessionRoadmapIds([...rmFromArray, ...rmFromScalar])
    : rmFromScalar;
  const rmId = rmIds.length > 0 ? rmIds[0] : null;
  const issuesFromArray = params.issues !== undefined ? normalizeSessionIssues(params.issues) : [];
  const issuesFromScalar = params.issue ? normalizeSessionIssues(params.issue) : [];
  const resolvedIssues = normalizeSessionIssues([...issuesFromArray, ...issuesFromScalar]);

  const baseTitle = cleanRawTitle(params.title, rmId, rmIds);
  const tagParts = [];
  for (const id of rmIds) {
    tagParts.push(`[${id}]`);
  }
  for (const iss of resolvedIssues) {
    tagParts.push(`[${iss}]`);
  }

  const prefix = tagParts.length > 0 ? `${tagParts.join('')} ` : '';
  const availableLen = maxLen - prefix.length;
  const truncatedTitle = (availableLen > 3 && baseTitle.length > availableLen)
    ? `${baseTitle.slice(0, availableLen - 1).trim()}…`
    : baseTitle;

  return `${prefix}${truncatedTitle}`.trim();
}

export function syncAnnotationTitle(conversationId, formattedTitle, explicitAnnotationsDir = null) {
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (typeof formattedTitle !== 'string' || !formattedTitle.trim()) {
    throw new TypeError('CRITICAL: formattedTitle must be a non-empty string.');
  }
  if (explicitAnnotationsDir !== null && typeof explicitAnnotationsDir !== 'string') {
    throw new TypeError('CRITICAL: explicitAnnotationsDir must be a string or null.');
  }

  const convId = conversationId.trim();
  const cleanTitle = formattedTitle.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const resolvedAnnotDir = (explicitAnnotationsDir && explicitAnnotationsDir.trim())
    ? normalizePath(explicitAnnotationsDir)
    : normalizePath(join(homedir(), '.gemini', 'antigravity', 'annotations'));

  mkdirSync(resolvedAnnotDir, { recursive: true });
  const pbtxtPath = join(resolvedAnnotDir, `${convId}.pbtxt`);

  if (!existsSync(pbtxtPath)) {
    const initialContent = `title:"${cleanTitle}" last_user_view_time:{seconds:${Math.floor(Date.now() / 1000)} nanos:0}\n`;
    writeFileAtomic(pbtxtPath, initialContent);
    return { annotationTitle: formattedTitle.trim(), pbtxtPath, changed: true };
  }

  const existingContent = readFileSync(pbtxtPath, 'utf8').replace(/\0/g, '');
  const updatedContent = /title:\s*"((?:[^"\\]|\\.)*)"/.test(existingContent)
    ? existingContent.replace(/title:\s*"((?:[^"\\]|\\.)*)"/, `title:"${cleanTitle}"`)
    : `title:"${cleanTitle}" ${existingContent.trim()}\n`;

  // Skip identical rewrites: they trigger IDE file watchers on every hook call.
  if (updatedContent === existingContent) {
    return { annotationTitle: formattedTitle.trim(), pbtxtPath, changed: false };
  }
  writeFileAtomic(pbtxtPath, updatedContent);
  return { annotationTitle: formattedTitle.trim(), pbtxtPath, changed: true };
}

function validateWorkerLaunchPlan(canonicalRoot, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null object.');
  }
  if (typeof options.title !== 'string' || !options.title.trim()) {
    throw new TypeError('CRITICAL: options.title must be a non-empty string.');
  }

  const executionMode = options.executionMode || 'standard';
  if (!VALID_EXECUTION_MODES.has(executionMode)) {
    throw new TypeError(`CRITICAL: executionMode must be one of: ${[...VALID_EXECUTION_MODES].join(', ')}.`);
  }

  const model = options.model || 'default';
  if (typeof model !== 'string' || !MODEL_ID_REGEX.test(model) || (!model.includes('-') && model !== 'default' && model !== 'pro' && model !== 'flash' && model !== 'flash_lite')) {
    throw new TypeError(`CRITICAL: model must be a valid Antigravity model ID or tier (received "${model}").`);
  }

  const branchStrategy = options.branchStrategy || 'isolated_worktree';
  if (!VALID_BRANCH_STRATEGIES.has(branchStrategy)) {
    throw new TypeError(`CRITICAL: branchStrategy must be one of: ${[...VALID_BRANCH_STRATEGIES].join(', ')}.`);
  }

  const rawIdsInput = options.roadmapItemIds !== undefined ? options.roadmapItemIds : options.milestoneIds;
  const fromArrayMilestones = rawIdsInput !== undefined ? normalizeSessionRoadmapIds(rawIdsInput) : [];
  const rawPrimaryMilestone = (options.milestoneId && typeof options.milestoneId === 'string' && options.milestoneId.trim())
    ? options.milestoneId.trim()
    : ((options.roadmapItemId && typeof options.roadmapItemId === 'string' && options.roadmapItemId.trim())
        ? options.roadmapItemId.trim()
        : null);
  const milestoneIds = fromArrayMilestones.length > 0
    ? normalizeSessionRoadmapIds([...fromArrayMilestones, ...(rawPrimaryMilestone ? [rawPrimaryMilestone] : [])])
    : (rawPrimaryMilestone ? normalizeSessionRoadmapIds([rawPrimaryMilestone]) : []);
  const milestoneId = milestoneIds.length > 0 ? milestoneIds[0] : null;

  if (options.issue !== undefined && options.issue !== null && typeof options.issue !== 'string') {
    throw new TypeError('CRITICAL: options.issue must be a string or null when provided.');
  }
  if (options.issuesExplicit !== undefined && typeof options.issuesExplicit !== 'boolean') {
    throw new TypeError('CRITICAL: options.issuesExplicit must be a boolean when provided.');
  }
  const explicitFromArray = options.issues !== undefined ? normalizeSessionIssues(options.issues) : [];
  const explicitFromScalar = (typeof options.issue === 'string' && options.issue.trim())
    ? normalizeSessionIssues(options.issue)
    : [];
  const explicitIssues = normalizeSessionIssues([...explicitFromArray, ...explicitFromScalar]);
  const milestoneIssues = milestoneIds.length > 0
    ? normalizeSessionIssues(milestoneIds.flatMap((id) => resolveMilestoneLinkedIssues(root, id)))
    : [];
  const titleIssueRefs = extractIssueReferences(options.title).map((n) => `#${n}`);
  const issuesExplicit = options.issuesExplicit === true;
  const resolvedIssues = explicitIssues.length > 0
    ? explicitIssues
    : (issuesExplicit ? [] : (milestoneIssues.length > 0 ? milestoneIssues : titleIssueRefs));
  const resolvedIssue = resolvedIssues.length > 0 ? resolvedIssues[0] : null;

  let explicitBundle = null;
  if (options.bundle !== undefined && options.bundle !== null) {
    if (typeof options.bundle !== 'string') {
      throw new TypeError('CRITICAL: options.bundle must be a string or null when provided.');
    }
    const cleanBundle = options.bundle.trim().toLowerCase().replace(/^bundle:\s*/i, '').trim();
    if (cleanBundle) {
      if (!ISSUE_BUNDLE_SLUG_RE.test(cleanBundle)) {
        throw new TypeError(`CRITICAL: options.bundle '${options.bundle}' has invalid syntax.`);
      }
      explicitBundle = cleanBundle;
    }
  }

  let inferredBundle = null;
  const bundledIssueSummaries = [];
  if (resolvedIssues.length > 1) {
    const issuesFile = join(root, '.solony', 'issues.json');
    const localIssues = existsSync(issuesFile) ? readJsonSafe(issuesFile, null) : null;
    if (Array.isArray(localIssues)) {
      const byNum = new Map();
      const indexIssue = (raw) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
        try {
          const cat = categorizeIssue(raw);
          byNum.set(cat.number, cat);
          for (const sub of cat.subIssues || []) byNum.set(sub.number, sub);
        } catch { /* ignore malformed cached issue */ }
      };
      for (const raw of localIssues) indexIssue(raw);

      const matchedBundles = new Set();
      let allMatchedHaveBundle = true;
      for (const ref of resolvedIssues) {
        const num = Number.parseInt(ref.slice(1), 10);
        const hit = byNum.get(num);
        if (hit && hit.title && hit.title !== `#${num}`) {
          bundledIssueSummaries.push({ ref, title: hit.title.replace(/[\r\n\]]+/g, ' ').trim() });
        }
        if (hit && hit.bundle) {
          matchedBundles.add(hit.bundle);
        } else {
          allMatchedHaveBundle = false;
        }
      }
      if (allMatchedHaveBundle && matchedBundles.size === 1) {
        inferredBundle = [...matchedBundles][0];
      }
    }
  }
  const bundle = explicitBundle || inferredBundle;

  let customBranch = null;
  if (branchStrategy === 'custom_branch') {
    if (typeof options.customBranch !== 'string' || !options.customBranch.trim()) {
      throw new TypeError('CRITICAL: customBranch is required when branchStrategy is "custom_branch".');
    }
    customBranch = options.customBranch.trim();
  }

  const formattedTitle = formatWorkerSessionTitle({
    title: options.title,
    roadmapItemId: milestoneId,
    roadmapItemIds: milestoneIds,
    issue: resolvedIssue,
    issues: resolvedIssues
  });
  const cleanPromptTitle = cleanRawTitle(options.title, milestoneId, milestoneIds);
  const customInstructions = (options.customInstructions && typeof options.customInstructions === 'string' && options.customInstructions.trim())
    ? options.customInstructions.trim()
    : '';

  return {
    root,
    executionMode,
    model,
    branchStrategy,
    milestoneId,
    milestoneIds,
    issuesExplicit,
    resolvedIssue,
    resolvedIssues,
    bundle,
    bundledIssueSummaries,
    customBranch,
    formattedTitle,
    cleanPromptTitle,
    customInstructions
  };
}

function assembleWorkerLaunchResult(plan, worktreeInfo) {
  const modePrefix = plan.executionMode === 'plan'
    ? '/plan '
    : (plan.executionMode === 'goal' ? '/goal ' : (plan.executionMode === 'boost' ? '/boost ' : ''));
  let corePrompt;
  if (plan.milestoneIds.length > 1) {
    corePrompt = `Start an Atomic Project addressing Roadmap Milestones [${plan.milestoneIds.join('] [')}] ${plan.cleanPromptTitle}.`;
  } else if (plan.milestoneId) {
    corePrompt = `Start an Atomic Project addressing Roadmap Milestone [${plan.milestoneId}] ${plan.cleanPromptTitle}.`;
  } else if (plan.resolvedIssues.length > 1) {
    corePrompt = `Start an Atomic Project addressing GitHub Issues [${plan.resolvedIssues.join('] [')}] ${plan.cleanPromptTitle}.`;
  } else if (plan.resolvedIssue) {
    corePrompt = `Start an Atomic Project addressing GitHub Issue [${plan.resolvedIssue}] ${plan.cleanPromptTitle}.`;
  } else {
    corePrompt = `Start an Atomic Project addressing ${plan.cleanPromptTitle}.`;
  }

  const promptSections = [`${modePrefix}${corePrompt}`];
  if (plan.resolvedIssues.length > 1 && Array.isArray(plan.bundledIssueSummaries) && plan.bundledIssueSummaries.length > 0) {
    const bundlePrefix = plan.bundle ? `bundle:${plan.bundle} — ` : '';
    const itemList = plan.bundledIssueSummaries.map((s) => `${s.ref} (${s.title})`).join('; ');
    promptSections.push(`[Bundled Issues Context: ${bundlePrefix}${itemList} — resolve all bundled issues cohesively in this single branch]`);
  }
  if (plan.model !== 'default') promptSections.push(`[Execution Model Preference: ${plan.model}]`);
  if (worktreeInfo.isLinkedWorktree) {
    promptSections.push(`[Worktree Isolation: ${worktreeInfo.worktreePath} on branch ${worktreeInfo.branchName} — commit your changes to ${worktreeInfo.branchName}; leave merging into main to the user via the Solony UI]`);
  }
  promptSections.push('[Solony Progress Reporting: Mandatory — call solony_set_progress when starting work (IN_PROGRESS), at meaningful intermediate milestones (~every 10–20% or each completed sub-step) with a concise 1-sentence reason rather than only at start and end, and upon completion (100, COMPLETED) before concluding.]');
  if (plan.customInstructions) {
    promptSections.push(`\nAdditional Instructions:\n${plan.customInstructions}`);
  }

  return {
    formattedTitle: plan.formattedTitle,
    prompt: promptSections.join('\n'),
    worktree: worktreeInfo,
    launchConfig: {
      milestoneId: plan.milestoneId,
      roadmapItemIds: plan.milestoneIds,
      ...(plan.issuesExplicit ? { issuesExplicit: true } : {}),
      ...(plan.bundle ? { bundle: plan.bundle } : {}),
      issue: plan.resolvedIssue,
      issues: plan.resolvedIssues,
      executionMode: plan.executionMode,
      model: plan.model,
      branchStrategy: plan.branchStrategy,
      customBranch: plan.customBranch
    }
  };
}

function* ensureCustomBranchWorktreeSteps(root, customBranch) {
  ensureGitExclude(root);
  const slug = customBranch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'custom';
  const wtPath = normalizePath(join(root, '.solony', 'worktrees', slug));
  if (existsSync(join(wtPath, '.git'))) {
    const git = yield* gitMetadataSteps(wtPath);
    return { worktreePath: wtPath, branchName: customBranch, isLinkedWorktree: true, git };
  }
  try {
    cleanupBrokenWorktreeDir(wtPath);
    mkdirSync(dirname(wtPath), { recursive: true });
    try {
      yield { args: ['-C', root, 'worktree', 'prune'], timeoutMs: 20_000 };
    } catch {
      // Non-fatal stale worktree prune error
    }
    yield { args: ['-C', root, 'worktree', 'add', '-B', customBranch, wtPath], pipeStderr: true, timeoutMs: 60_000 };
    const git = yield* gitMetadataSteps(wtPath);
    return { worktreePath: wtPath, branchName: customBranch, isLinkedWorktree: true, git };
  } catch {
    cleanupBrokenWorktreeDir(wtPath);
    const git = yield* gitMetadataSteps(root);
    return { worktreePath: root, branchName: customBranch, isLinkedWorktree: false, git };
  }
}

function resolveIsolatedWorktreeKey(plan) {
  if (plan.milestoneId) return plan.milestoneId;
  if (plan.bundle) return `bundle-${plan.bundle}`;
  if (plan.resolvedIssue) return `issue-${plan.resolvedIssue.replace(/^#/, '')}`;
  return 'worker';
}

/**
 * Validates worker launch options, provisions or reuses the target worktree synchronously, and
 * formats the standardized sidebar title and initial worker prompt.
 * @param {string} canonicalRoot
 * @param {object} options
 * @returns {{ formattedTitle: string, prompt: string, worktree: object, launchConfig: object }}
 */
export function prepareWorkerLaunch(canonicalRoot, options) {
  const plan = validateWorkerLaunchPlan(canonicalRoot, options);
  let worktreeInfo;

  if (plan.branchStrategy === 'isolated_worktree') {
    const wt = ensureRoadmapWorktree(plan.root, resolveIsolatedWorktreeKey(plan), plan.cleanPromptTitle);
    worktreeInfo = { worktreePath: wt.worktreePath, branchName: wt.branchName, isLinkedWorktree: wt.isLinkedWorktree, git: wt.git };
  } else if (plan.branchStrategy === 'custom_branch' && plan.customBranch) {
    ensureGitExclude(plan.root);
    const slug = plan.customBranch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'custom';
    const wtPath = normalizePath(join(plan.root, '.solony', 'worktrees', slug));
    if (existsSync(join(wtPath, '.git'))) {
      worktreeInfo = { worktreePath: wtPath, branchName: plan.customBranch, isLinkedWorktree: true, git: getGitMetadata(wtPath) };
    } else {
      try {
        cleanupBrokenWorktreeDir(wtPath);
        mkdirSync(dirname(wtPath), { recursive: true });
        try {
          execFileSync('git', ['-C', plan.root, 'worktree', 'prune'], GIT_EXEC_OPTS);
        } catch {
          // Non-fatal stale worktree prune error
        }
        execFileSync('git', ['-C', plan.root, 'worktree', 'add', '-B', plan.customBranch, wtPath], GIT_EXEC_OPTS);
        worktreeInfo = { worktreePath: wtPath, branchName: plan.customBranch, isLinkedWorktree: true, git: getGitMetadata(wtPath) };
      } catch {
        cleanupBrokenWorktreeDir(wtPath);
        worktreeInfo = { worktreePath: plan.root, branchName: plan.customBranch, isLinkedWorktree: false, git: getGitMetadata(plan.root) };
      }
    }
  } else {
    const meta = getGitMetadata(plan.root);
    worktreeInfo = { worktreePath: plan.root, branchName: meta.branch, isLinkedWorktree: false, git: meta };
  }

  return assembleWorkerLaunchResult(plan, worktreeInfo);
}

/**
 * Non-blocking variant of {@link prepareWorkerLaunch} using async `execFile` git steps so
 * `/api/prepare-launch` never stalls the sidecar event loop.
 * @param {string} canonicalRoot
 * @param {object} options
 * @returns {Promise<{ formattedTitle: string, prompt: string, worktree: object, launchConfig: object }>}
 */
export async function prepareWorkerLaunchAsync(canonicalRoot, options) {
  const plan = validateWorkerLaunchPlan(canonicalRoot, options);
  const runner = resolveExecFileFn(options);
  let worktreeInfo;

  if (plan.branchStrategy === 'isolated_worktree') {
    const wt = await ensureRoadmapWorktreeAsync(plan.root, resolveIsolatedWorktreeKey(plan), plan.cleanPromptTitle, { execFileFn: runner });
    worktreeInfo = { worktreePath: wt.worktreePath, branchName: wt.branchName, isLinkedWorktree: wt.isLinkedWorktree, git: wt.git };
  } else if (plan.branchStrategy === 'custom_branch' && plan.customBranch) {
    worktreeInfo = await runGitStepsAsync(ensureCustomBranchWorktreeSteps(plan.root, plan.customBranch), runner);
  } else {
    const meta = await getGitMetadataAsync(plan.root, { execFileFn: runner });
    worktreeInfo = { worktreePath: plan.root, branchName: meta.branch, isLinkedWorktree: false, git: meta };
  }

  return assembleWorkerLaunchResult(plan, worktreeInfo);
}


export const MERGE_CONFLICT_RESOLVED_MARKER = 'Merge conflict resolved';

/**
 * Builds an actionable prompt instructing a worker session to merge the base branch into its
 * feature branch, resolve all merge conflicts, run the test suite, commit the merge resolution,
 * and emit an explicit, unambiguous completion signal (`solony_set_progress` 100% / `COMPLETED`)
 * so Solony unlocks Git actions and automatically resumes any paused Archive & Wrap-Up pipeline.
 * @param {object} sessionData Session metadata record
 * @param {string} errorMessage Merge error/conflict message
 * @param {{ baseBranch?: string, canonicalRoot?: string }} [options={}]
 * @returns {string}
 */
export function buildConflictResolutionPrompt(sessionData, errorMessage, options = {}) {
  if (!sessionData || typeof sessionData !== 'object' || Array.isArray(sessionData)) {
    throw new TypeError('CRITICAL: sessionData must be a non-null plain object.');
  }
  if (typeof errorMessage !== 'string' || !errorMessage.trim()) {
    throw new TypeError('CRITICAL: errorMessage must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.baseBranch !== undefined && options.baseBranch !== null && typeof options.baseBranch !== 'string') {
    throw new TypeError('CRITICAL: options.baseBranch must be a string or null when provided.');
  }
  if (options.canonicalRoot !== undefined && options.canonicalRoot !== null && typeof options.canonicalRoot !== 'string') {
    throw new TypeError('CRITICAL: options.canonicalRoot must be a string or null when provided.');
  }
  const baseBranch = (typeof options.baseBranch === 'string' && options.baseBranch.trim())
    ? options.baseBranch.trim()
    : 'main';
  const branchName = (typeof sessionData.git?.branch === 'string' && sessionData.git.branch.trim())
    ? sessionData.git.branch.trim()
    : 'feature branch';
  const convId = (typeof sessionData.conversationId === 'string' && sessionData.conversationId.trim())
    ? sessionData.conversationId.trim()
    : '';
  const canonicalRoot = (typeof options.canonicalRoot === 'string' && options.canonicalRoot.trim())
    ? options.canonicalRoot.trim()
    : (typeof sessionData.workspaceRoot === 'string' && sessionData.workspaceRoot.trim() ? sessionData.workspaceRoot.trim() : '');
  const worktreePath = (typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim())
    ? sessionData.worktreePath.trim()
    : canonicalRoot;

  let cleanError = errorMessage.trim();
  if (cleanError.startsWith('{') && cleanError.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleanError);
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        cleanError = parsed.error.trim();
      }
    } catch {
      // Keep original string if not valid JSON
    }
  }

  const locationClause = worktreePath
    ? `in your checkout at '${worktreePath}' on branch '${branchName}'`
    : `on branch '${branchName}'`;
  const completionReason = `${MERGE_CONFLICT_RESOLVED_MARKER} with ${baseBranch}, tests passing, and branch committed.`;
  const mcpArgsClause = (canonicalRoot && convId)
    ? ` (workspacePath="${canonicalRoot}", conversationId="${convId}", percent=100, status="COMPLETED", reason="${completionReason}")`
    : ` with percent=100, status="COMPLETED", and reason="${completionReason}"`;

  return [
    `Merging branch '${branchName}' into '${baseBranch}' failed in the Solony UI with a merge conflict:`,
    cleanError,
    '',
    `Please resolve this merge conflict ${locationClause}:`,
    `1. Run \`git merge ${baseBranch}\` in ${worktreePath ? `'${worktreePath}'` : 'your branch checkout'} to bring the latest '${baseBranch}' commits into '${branchName}'.`,
    `2. Inspect and resolve all merge conflicts so both the upstream '${baseBranch}' changes and your '${branchName}' changes are preserved cleanly.`,
    `3. Run \`npm test\` to verify all unit tests pass after the merge resolution.`,
    `4. Stage and commit the merge resolution on '${branchName}' and confirm \`git status --porcelain\` is completely clean. Do NOT merge into '${baseBranch}' directly — Solony handles merging into '${baseBranch}'.`,
    `5. ONLY after \`npm test\` passes and the merge commit on '${branchName}' is clean, emit this exact completion signal so Solony unlocks Git actions and automatically resumes any paused Archive & Wrap-Up pipeline: call \`solony_set_progress\`${mcpArgsClause} (or output \`[Solony Progress: 100% | COMPLETED — ${completionReason}]\` at the end of your response). If conflicts cannot be resolved cleanly or tests fail, report \`status="BLOCKED"\` or \`status="WAITING_FOR_USER"\` instead so wrap-up does not auto-resume.`
  ].join('\n');
}

/**
 * Builds an actionable prompt instructing a worker session to review, test, and commit
 * uncommitted changes in its own worktree before merging.
 * @param {object} sessionData Session metadata record
 * @param {string} errorMessage Error message explaining the dirty worktree state
 * @param {{ baseBranch?: string }} [options={}]
 * @returns {string}
 */
export function buildDirtyWorktreeCommitPrompt(sessionData, errorMessage, options = {}) {
  if (!sessionData || typeof sessionData !== 'object' || Array.isArray(sessionData)) {
    throw new TypeError('CRITICAL: sessionData must be a non-null plain object.');
  }
  if (typeof errorMessage !== 'string' || !errorMessage.trim()) {
    throw new TypeError('CRITICAL: errorMessage must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  const baseBranch = (typeof options.baseBranch === 'string' && options.baseBranch.trim())
    ? options.baseBranch.trim()
    : 'main';
  const branchName = (typeof sessionData.git?.branch === 'string' && sessionData.git.branch.trim())
    ? sessionData.git.branch.trim()
    : 'feature branch';
  const worktreePath = (typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim())
    ? sessionData.worktreePath.trim()
    : (typeof sessionData.workspaceRoot === 'string' && sessionData.workspaceRoot.trim() ? sessionData.workspaceRoot.trim() : '');

  let cleanError = errorMessage.trim();
  if (cleanError.startsWith('{') && cleanError.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleanError);
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        cleanError = parsed.error.trim();
      }
    } catch {
      // Keep original string if not valid JSON
    }
  }

  const locationClause = worktreePath
    ? `in your checkout at '${worktreePath}' on branch '${branchName}'`
    : `on branch '${branchName}'`;

  return [
    `Merging branch '${branchName}' into '${baseBranch}' could not proceed because your worker worktree has uncommitted changes:`,
    cleanError,
    '',
    `Please commit your worktree changes ${locationClause}:`,
    `1. Inspect uncommitted files with \`git status\` in ${worktreePath ? `'${worktreePath}'` : 'your branch checkout'}.`,
    `2. Run \`npm test\` to verify all tests pass.`,
    `3. Stage and commit your completed changes onto '${branchName}'. Do NOT merge into '${baseBranch}' directly — leave merging to the user via the Solony UI.`
  ].join('\n');
}
