import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readJsonSafe, writeFileAtomic } from './fs-atomic.mjs';
import {
  DEFAULT_BASE_BRANCHES,
  cleanupBrokenWorktreeDir,
  ensureGitExclude,
  ensureWorktree,
  ensureWorktreeAsync,
  findBaseBranch,
  getGitMetadata,
  getGitMetadataAsync,
  normalizePath
} from './git-resolver.mjs';
import { findBaseBranchSteps, gitMetadataSteps, resolveExecFileFn, runGitStepsAsync } from './git-status-reader.mjs';
import {
  ISSUE_BUNDLE_SLUG_RE,
  categorizeIssue,
  extractInlineBundleTag,
  extractIssueKeyReferences,
  issueKeyToWorktreeSlugPrefix,
  normalizeSessionIssues,
  parseIssueKey
} from './github-issues.mjs';
import { resolveWorkspaceTracker } from './issue-tracker.mjs';

export {
  DEFAULT_AGY_MODELS,
  LEGACY_AGY_MODELS,
  DEFAULT_ACTIVE_MODEL_ID,
  MODEL_CATALOG_TTL_MS,
  clearModelCatalogCache,
  discoverAvailableModels,
  discoverAvailableModelsAsync,
  fetchLiveLanguageServerModelsAsync,
  parseBinaryModelLabels,
  parseLanguageServerModelConfig,
  labelToModelId,
  formatModelDisplayLabel,
  resolveModelIdForTag,
  buildCanonicalModelTags,
  getAvailableModelsCatalog,
  getAvailableModelsCatalogAsync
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

function cleanRawTitle(rawTitle) {
  let clean = extractInlineBundleTag(rawTitle).cleanText
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing (?:(?:GitHub|Linear)\s+)?Issues?\s*(?:\[[^\]]+\]\s*)+/i, '')
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing\s*/i, '')
    .replace(/^Atomic Project:?\s*/i, '')
    .trim();

  // Strip leading/trailing issue bracket prefixes (GitHub #N / GH-N / issue-N and Linear KEY-N; preserves non-issue tags like [webgpu])
  clean = clean.replace(/^(?:\[(?:(?:#|GH-|issue-)?\d+|[A-Z][A-Z0-9]+-[1-9]\d*)\]\s*)+/i, '').trim();
  clean = clean.replace(/(?:\s*\[(?:(?:#|GH-|issue-)?\d+|[A-Z][A-Z0-9]+-[1-9]\d*)\])+\s*$/i, '').trim();
  return clean.replace(/^\s*(?:\[\s*\]\s*)+/, '').trim() || rawTitle.trim();
}

/**
 * Formats a standardized AGY sidebar title such as `[#33][#34] Title`.
 *
 * @param {{ title: string, issue?: string|null, issues?: string[]|string|null, maxLen?: number }} params
 * @returns {string}
 */
export function formatWorkerSessionTitle(params) {
  if (!params || typeof params !== 'object') {
    throw new TypeError('CRITICAL: params must be a non-null object.');
  }
  if (typeof params.title !== 'string' || !params.title.trim()) {
    throw new TypeError('CRITICAL: params.title must be a non-empty string.');
  }
  if (params.issue !== undefined && params.issue !== null && typeof params.issue !== 'string') {
    throw new TypeError('CRITICAL: params.issue must be a string or null.');
  }

  const maxLen = typeof params.maxLen === 'number' && params.maxLen > 10 ? params.maxLen : 80;
  const issuesFromArray = params.issues !== undefined ? normalizeSessionIssues(params.issues) : [];
  const issuesFromScalar = params.issue ? normalizeSessionIssues(params.issue) : [];
  const resolvedIssues = normalizeSessionIssues([...issuesFromArray, ...issuesFromScalar]);

  const baseTitle = cleanRawTitle(params.title);
  const tagParts = [];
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
  const titleIssueRefs = extractIssueKeyReferences(options.title);
  const issuesExplicit = options.issuesExplicit === true;
  const resolvedIssues = explicitIssues.length > 0
    ? explicitIssues
    : (issuesExplicit ? [] : titleIssueRefs);
  const resolvedIssue = resolvedIssues.length > 0 ? resolvedIssues[0] : null;

  let preferredBranchName = null;
  if (options.branchName !== undefined && options.branchName !== null) {
    if (typeof options.branchName !== 'string') {
      throw new TypeError('CRITICAL: options.branchName must be a string or null when provided.');
    }
    const cleanBranch = options.branchName.trim();
    if (cleanBranch) preferredBranchName = cleanBranch;
  }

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
  if (resolvedIssues.length > 0) {
    let localIssues = null;
    try {
      const tracker = resolveWorkspaceTracker(root);
      const snap = tracker.getIssues(root, { cacheOnly: true });
      localIssues = Array.isArray(snap?.issues) && snap.issues.length > 0 ? snap.issues : null;
    } catch {
      localIssues = null;
    }
    if (Array.isArray(localIssues)) {
      const byKey = new Map();
      const indexIssue = (raw) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
        try {
          const cat = categorizeIssue(raw);
          byKey.set(cat.key, cat);
          for (const sub of cat.subIssues || []) byKey.set(sub.key, sub);
        } catch { /* ignore malformed cached issue */ }
      };
      for (const raw of localIssues) indexIssue(raw);

      if (!preferredBranchName && resolvedIssues.length === 1) {
        const singleHit = byKey.get(resolvedIssues[0]);
        if (singleHit && typeof singleHit.branchName === 'string' && singleHit.branchName.trim()) {
          preferredBranchName = singleHit.branchName.trim();
        }
      }

      if (resolvedIssues.length > 1) {
        const matchedBundles = new Set();
        let allMatchedHaveBundle = true;
        for (const ref of resolvedIssues) {
          const hit = byKey.get(ref);
          if (hit && hit.title && hit.title !== ref) {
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
    issue: resolvedIssue,
    issues: resolvedIssues
  });
  const cleanPromptTitle = cleanRawTitle(options.title);
  const customInstructions = (options.customInstructions && typeof options.customInstructions === 'string' && options.customInstructions.trim())
    ? options.customInstructions.trim()
    : '';

  return {
    root,
    executionMode,
    model,
    branchStrategy,
    issuesExplicit,
    resolvedIssue,
    resolvedIssues,
    preferredBranchName,
    bundle,
    bundledIssueSummaries,
    customBranch,
    formattedTitle,
    cleanPromptTitle,
    customInstructions
  };
}

/**
 * Detects whether a `current_branch` worker is being launched while the canonical repository
 * `HEAD` is checked out on an unmerged feature branch rather than the repository's base branch.
 * @param {object} gitMeta
 * @param {string|null} [baseBranch='main']
 * @returns {{ code: string, currentBranch: string, baseBranch: string, aheadCount: number, uncommittedFiles: number, message: string } | null}
 */
export function buildCurrentBranchLaunchWarning(gitMeta, baseBranch = 'main') {
  if (!gitMeta || typeof gitMeta !== 'object' || Array.isArray(gitMeta)) {
    throw new TypeError('CRITICAL: gitMeta must be a non-null plain object.');
  }
  if (baseBranch !== undefined && baseBranch !== null && typeof baseBranch !== 'string') {
    throw new TypeError('CRITICAL: baseBranch must be a string or null when provided.');
  }
  const currentBranch = typeof gitMeta.branch === 'string' ? gitMeta.branch.trim() : '';
  const resolvedBase = (typeof baseBranch === 'string' && baseBranch.trim()) ? baseBranch.trim() : 'main';
  if (!currentBranch || DEFAULT_BASE_BRANCHES.has(currentBranch) || currentBranch === resolvedBase || gitMeta.isMerged === true) {
    return null;
  }
  return {
    code: 'UNMERGED_FEATURE_BRANCH',
    currentBranch,
    baseBranch: resolvedBase,
    aheadCount: Math.max(0, Math.trunc(Number(gitMeta.aheadCount) || 0)),
    uncommittedFiles: Math.max(0, Math.trunc(Number(gitMeta.uncommittedFiles) || 0)),
    message: `Workspace HEAD is currently on unmerged feature branch '${currentBranch}' instead of '${resolvedBase}'.`
  };
}

function assembleWorkerLaunchResult(plan, worktreeInfo, branchWarning = null) {
  const modePrefix = plan.executionMode === 'plan'
    ? '/plan '
    : (plan.executionMode === 'goal' ? '/goal ' : (plan.executionMode === 'boost' ? '/boost ' : ''));
  const hasNonGitHubIssue = plan.resolvedIssues.some((ref) => {
    const parsed = parseIssueKey(ref);
    return parsed && parsed.provider !== 'github';
  });
  const issueNoun = hasNonGitHubIssue ? 'Issue' : 'GitHub Issue';
  let corePrompt;
  if (plan.resolvedIssues.length > 1) {
    corePrompt = `Start an Atomic Project addressing ${issueNoun}s [${plan.resolvedIssues.join('] [')}] ${plan.cleanPromptTitle}.`;
  } else if (plan.resolvedIssue) {
    corePrompt = `Start an Atomic Project addressing ${issueNoun} [${plan.resolvedIssue}] ${plan.cleanPromptTitle}.`;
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
    promptSections.push(`[Worktree Isolation: ${worktreeInfo.worktreePath} on branch ${worktreeInfo.branchName} — commit your changes to ${worktreeInfo.branchName}; leave merging into ${worktreeInfo.baseBranch || 'main'} to the user via the Solony UI]`);
  } else if (plan.branchStrategy === 'current_branch' && branchWarning) {
    promptSections.push(`[Current Branch Warning: Workspace HEAD is on unmerged feature branch '${branchWarning.currentBranch}' (base branch: '${branchWarning.baseBranch}') — avoid silently chaining independent work onto an unmerged feature branch without user confirmation]`);
  }
  promptSections.push('[Solony Progress Reporting: Mandatory — call solony_set_progress when starting work (IN_PROGRESS), at meaningful intermediate milestones (~every 10–20% or each completed sub-step) with a concise 1-sentence reason rather than only at start and end, and upon completion (100, COMPLETED) before concluding.]');
  if (plan.customInstructions) {
    promptSections.push(`\nAdditional Instructions:\n${plan.customInstructions}`);
  }

  return {
    formattedTitle: plan.formattedTitle,
    prompt: promptSections.join('\n'),
    worktree: worktreeInfo,
    ...(branchWarning ? { branchWarning } : {}),
    launchConfig: {
      ...(plan.issuesExplicit ? { issuesExplicit: true } : {}),
      ...(plan.bundle ? { bundle: plan.bundle } : {}),
      issue: plan.resolvedIssue,
      issues: plan.resolvedIssues,
      executionMode: plan.executionMode,
      model: plan.model,
      branchStrategy: plan.branchStrategy,
      ...(worktreeInfo.baseBranch ? { baseBranch: worktreeInfo.baseBranch } : {}),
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
  if (plan.bundle) return `bundle-${plan.bundle}`;
  if (plan.resolvedIssue) return issueKeyToWorktreeSlugPrefix(plan.resolvedIssue);
  return 'worker';
}

function ensureBranchWorktreeSync(root, branchName) {
  ensureGitExclude(root);
  const slug = branchName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'custom';
  const wtPath = normalizePath(join(root, '.solony', 'worktrees', slug));
  if (existsSync(join(wtPath, '.git'))) {
    return { worktreePath: wtPath, branchName, isLinkedWorktree: true, git: getGitMetadata(wtPath) };
  }
  try {
    cleanupBrokenWorktreeDir(wtPath);
    mkdirSync(dirname(wtPath), { recursive: true });
    try {
      execFileSync('git', ['-C', root, 'worktree', 'prune'], GIT_EXEC_OPTS);
    } catch {
      // Non-fatal stale worktree prune error
    }
    execFileSync('git', ['-C', root, 'worktree', 'add', '-B', branchName, wtPath], GIT_EXEC_OPTS);
    return { worktreePath: wtPath, branchName, isLinkedWorktree: true, git: getGitMetadata(wtPath) };
  } catch {
    cleanupBrokenWorktreeDir(wtPath);
    return { worktreePath: root, branchName, isLinkedWorktree: false, git: getGitMetadata(root) };
  }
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
  const baseBranch = findBaseBranch(plan.root) || null;
  let worktreeInfo;
  let branchWarning = null;

  if (plan.branchStrategy === 'isolated_worktree') {
    if (plan.preferredBranchName && !plan.bundle) {
      worktreeInfo = { ...ensureBranchWorktreeSync(plan.root, plan.preferredBranchName), baseBranch };
    } else {
      const wt = ensureWorktree(plan.root, resolveIsolatedWorktreeKey(plan), plan.cleanPromptTitle);
      worktreeInfo = { worktreePath: wt.worktreePath, branchName: wt.branchName, isLinkedWorktree: wt.isLinkedWorktree, baseBranch, git: wt.git };
    }
  } else if (plan.branchStrategy === 'custom_branch' && plan.customBranch) {
    worktreeInfo = { ...ensureBranchWorktreeSync(plan.root, plan.customBranch), baseBranch };
  } else {
    const meta = getGitMetadata(plan.root);
    worktreeInfo = { worktreePath: plan.root, branchName: meta.branch, isLinkedWorktree: false, baseBranch, git: meta };
    branchWarning = buildCurrentBranchLaunchWarning(meta, baseBranch);
  }

  return assembleWorkerLaunchResult(plan, worktreeInfo, branchWarning);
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
  const baseBranch = (await runGitStepsAsync(findBaseBranchSteps(plan.root), runner)) || null;
  let worktreeInfo;
  let branchWarning = null;

  if (plan.branchStrategy === 'isolated_worktree') {
    if (plan.preferredBranchName && !plan.bundle) {
      worktreeInfo = { ...(await runGitStepsAsync(ensureCustomBranchWorktreeSteps(plan.root, plan.preferredBranchName), runner)), baseBranch };
    } else {
      const wt = await ensureWorktreeAsync(plan.root, resolveIsolatedWorktreeKey(plan), plan.cleanPromptTitle, { execFileFn: runner });
      worktreeInfo = { worktreePath: wt.worktreePath, branchName: wt.branchName, isLinkedWorktree: wt.isLinkedWorktree, baseBranch, git: wt.git };
    }
  } else if (plan.branchStrategy === 'custom_branch' && plan.customBranch) {
    worktreeInfo = { ...(await runGitStepsAsync(ensureCustomBranchWorktreeSteps(plan.root, plan.customBranch), runner)), baseBranch };
  } else {
    const meta = await getGitMetadataAsync(plan.root, { execFileFn: runner });
    worktreeInfo = { worktreePath: plan.root, branchName: meta.branch, isLinkedWorktree: false, baseBranch, git: meta };
    branchWarning = buildCurrentBranchLaunchWarning(meta, baseBranch);
  }

  return assembleWorkerLaunchResult(plan, worktreeInfo, branchWarning);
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
