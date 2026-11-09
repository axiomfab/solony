import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ensureGitExclude, ensureRoadmapWorktree, getGitMetadata, normalizePath } from './git-resolver.mjs';

const GIT_EXEC_OPTS = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
const VALID_EXECUTION_MODES = new Set(['standard', 'plan', 'goal', 'boost']);
const VALID_MODELS = new Set(['default', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-flash-lite']);
const VALID_BRANCH_STRATEGIES = new Set(['isolated_worktree', 'current_branch', 'custom_branch']);

/**
 * Strips redundant prefixes and prompt wrappers from titles.
 * @param {string} rawTitle
 * @param {string|null} [roadmapItemId=null]
 * @returns {string}
 */
function cleanRawTitle(rawTitle, roadmapItemId = null) {
  let clean = rawTitle
    .replace(/^Start an Atomic Project addressing Roadmap Milestone\s*(\[[^\]]+\])?\s*/i, '')
    .replace(/^Start an Atomic Project addressing\s*/i, '')
    .replace(/^Atomic Project:?\s*/i, '')
    .trim();

  if (roadmapItemId) {
    const escapedRm = roadmapItemId.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    clean = clean.replace(new RegExp(`^\\[?${escapedRm}\\]?:?\\s*`, 'i'), '').trim();
  }

  // Remove leading bracketed issue tags if we already have it
  clean = clean.replace(/^\s*\[?\s*\]?\s*/g, '').trim();
  return clean || rawTitle.trim();
}

/**
 * Formats a clean, meaningful, standardized sidebar session title for Antigravity.
 * Pattern: `[<MilestoneId>][<Issue>] <CleanTitle>`
 * @param {{
 *   title: string,
 *   roadmapItemId?: string|null,
 *   issue?: string|null,
 *   clusterTitle?: string|null,
 *   maxLen?: number
 * }} params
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
  if (params.clusterTitle !== undefined && params.clusterTitle !== null && typeof params.clusterTitle !== 'string') {
    throw new TypeError('CRITICAL: params.clusterTitle must be a string or null.');
  }

  const maxLen = typeof params.maxLen === 'number' && params.maxLen > 10 ? params.maxLen : 80;
  const rmId = params.roadmapItemId ? params.roadmapItemId.trim() : null;
  const issue = params.issue ? params.issue.trim().replace(/^#?/, '#') : null;
  const cluster = params.clusterTitle ? params.clusterTitle.trim() : null;

  const baseTitle = cleanRawTitle(params.title, rmId);
  const tagParts = [];

  if (rmId) {
    tagParts.push(`[${rmId}]`);
  }
  if (issue) {
    tagParts.push(`[${issue}]`);
  } else if (!rmId && cluster) {
    tagParts.push(`[${cluster}]`);
  }

  const prefix = tagParts.length > 0 ? `${tagParts.join('')} ` : '';
  const availableLen = maxLen - prefix.length;

  let truncatedTitle = baseTitle;
  if (availableLen > 3 && baseTitle.length > availableLen) {
    truncatedTitle = `${baseTitle.slice(0, availableLen - 1).trim()}…`;
  }

  return `${prefix}${truncatedTitle}`.trim();
}

/**
 * Safely writes or updates the title inside Antigravity's session annotation protobuf text file:
 * `~/.gemini/antigravity/annotations/<conversationId>.pbtxt`.
 * Preserves existing fields (pinned, archived, timestamps).
 *
 * @param {string} conversationId
 * @param {string} formattedTitle
 * @param {string|null} [explicitAnnotationsDir=null]
 * @returns {{ annotationTitle: string, pbtxtPath: string }}
 */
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
    writeFileSync(pbtxtPath, initialContent, 'utf8');
    return { annotationTitle: formattedTitle.trim(), pbtxtPath };
  }

  const existingContent = readFileSync(pbtxtPath, 'utf8');
  let updatedContent = '';
  if (/title:\s*"((?:[^"\\]|\\.)*)"/.test(existingContent)) {
    updatedContent = existingContent.replace(/title:\s*"((?:[^"\\]|\\.)*)"/, `title:"${cleanTitle}"`);
  } else {
    updatedContent = `title:"${cleanTitle}" ${existingContent.trim()}\n`;
  }

  writeFileSync(pbtxtPath, updatedContent, 'utf8');
  return { annotationTitle: formattedTitle.trim(), pbtxtPath };
}

/**
 * Validates configurable launch options and prepares a worker session launch:
 * - Computes meaningful formatted sidebar title
 * - Constructs initial prompt formatted with execution mode (/plan, /goal, /boost) and model preference
 * - Prepares isolated Git worktree or branch according to the chosen strategy
 *
 * @param {string} canonicalRoot
 * @param {{
 *   title: string,
 *   milestoneId?: string|null,
 *   executionMode?: 'standard'|'plan'|'goal'|'boost',
 *   model?: 'default'|'gemini-2.5-pro'|'gemini-2.5-flash'|'gemini-flash-lite',
 *   branchStrategy?: 'isolated_worktree'|'current_branch'|'custom_branch',
 *   customBranch?: string|null,
 *   customInstructions?: string|null
 * }} options
 * @returns {{
 *   formattedTitle: string,
 *   prompt: string,
 *   worktree: { worktreePath: string, branchName: string, isLinkedWorktree: boolean },
 *   launchConfig: { milestoneId: string|null, executionMode: string, model: string, branchStrategy: string, customBranch: string|null }
 * }}
 */
export function prepareWorkerLaunch(canonicalRoot, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  if (!options || typeof options !== 'object') {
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
  if (!VALID_MODELS.has(model)) {
    throw new TypeError(`CRITICAL: model must be one of: ${[...VALID_MODELS].join(', ')}.`);
  }

  const branchStrategy = options.branchStrategy || 'isolated_worktree';
  if (!VALID_BRANCH_STRATEGIES.has(branchStrategy)) {
    throw new TypeError(`CRITICAL: branchStrategy must be one of: ${[...VALID_BRANCH_STRATEGIES].join(', ')}.`);
  }

  const milestoneId = (options.milestoneId && typeof options.milestoneId === 'string' && options.milestoneId.trim())
    ? options.milestoneId.trim()
    : null;

  let customBranch = null;
  if (branchStrategy === 'custom_branch') {
    if (typeof options.customBranch !== 'string' || !options.customBranch.trim()) {
      throw new TypeError('CRITICAL: customBranch is required when branchStrategy is "custom_branch".');
    }
    customBranch = options.customBranch.trim();
  }

  const formattedTitle = formatWorkerSessionTitle({
    title: options.title,
    roadmapItemId: milestoneId
  });

  let worktreeInfo = {
    worktreePath: root,
    branchName: 'main',
    isLinkedWorktree: false
  };

  if (branchStrategy === 'isolated_worktree') {
    const wt = ensureRoadmapWorktree(root, milestoneId || 'worker', options.title);
    worktreeInfo = {
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      isLinkedWorktree: wt.isLinkedWorktree
    };
  } else if (branchStrategy === 'custom_branch' && customBranch) {
    ensureGitExclude(root);
    const slug = customBranch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36);
    const wtPath = normalizePath(join(root, '.solony', 'worktrees', slug));
    if (existsSync(join(wtPath, '.git'))) {
      worktreeInfo = { worktreePath: wtPath, branchName: customBranch, isLinkedWorktree: true };
    } else {
      try {
        mkdirSync(dirname(wtPath), { recursive: true });
        execFileSync('git', ['-C', root, 'worktree', 'add', '-B', customBranch, wtPath], GIT_EXEC_OPTS);
        worktreeInfo = { worktreePath: wtPath, branchName: customBranch, isLinkedWorktree: true };
      } catch {
        worktreeInfo = { worktreePath: root, branchName: customBranch, isLinkedWorktree: false };
      }
    }
  } else {
    const meta = getGitMetadata(root);
    worktreeInfo = { worktreePath: root, branchName: meta.branch, isLinkedWorktree: false };
  }

  // Build launch prompt with slash commands & contextual annotations
  const modePrefix = executionMode === 'plan'
    ? '/plan '
    : (executionMode === 'goal' ? '/goal ' : (executionMode === 'boost' ? '/boost ' : ''));

  const corePrompt = milestoneId
    ? `Start an Atomic Project addressing Roadmap Milestone [${milestoneId}] ${options.title.trim()}.`
    : `Start an Atomic Project addressing ${options.title.trim()}.`;

  const promptSections = [`${modePrefix}${corePrompt}`];

  if (model !== 'default') {
    promptSections.push(`[Execution Model Preference: ${model}]`);
  }

  if (worktreeInfo.isLinkedWorktree) {
    promptSections.push(`[Worktree Isolation: ${worktreeInfo.worktreePath} on branch ${worktreeInfo.branchName}]`);
  }

  if (options.customInstructions && typeof options.customInstructions === 'string' && options.customInstructions.trim()) {
    promptSections.push(`\nAdditional Instructions:\n${options.customInstructions.trim()}`);
  }

  const prompt = promptSections.join('\n');

  return {
    formattedTitle,
    prompt,
    worktree: worktreeInfo,
    launchConfig: {
      milestoneId,
      executionMode,
      model,
      branchStrategy,
      customBranch
    }
  };
}
