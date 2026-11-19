import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { normalizePath } from './git-resolver.mjs';
import { foldJsonlIncremental, clearJsonlFoldCache } from './transcript-tailer.mjs';

// Stat-fingerprint caches (path -> { mtimeMs, size, value }) so idle sessions cost no parsing on 3s polls.
const annotationCache = new Map();
const artifactMetaCache = new Map();
const progressCache = new Map();

/**
 * Clears all brain-inspector caches (annotations, artifact metadata, progress, transcript folds).
 */
export function clearBrainInspectorCache() {
  annotationCache.clear();
  artifactMetaCache.clear();
  progressCache.clear();
  clearJsonlFoldCache();
}

const WORKING_STALE_MS = 180_000;
const DEFAULT_9STAGE_CUMULATIVE = { 1: 5, 2: 15, 3: 35, 4: 40, 5: 55, 6: 65, 7: 85, 8: 95, 9: 100 };
const WAITING_PROMPT_REGEX = /\?(\s*$|\s*\n|\s*\[Solony)|\b(for user approval|waiting for user|awaiting your|please review|once approved|let me know|would you like|shall we|should I|please confirm)\b/i;

export const CHECKPOINT_STATUS_VALUES = Object.freeze([
  'IN_PROGRESS',
  'WAITING_FOR_USER',
  'BLOCKED',
  'COMPLETED'
]);

const CHECKPOINT_STATUS_SET = new Set(CHECKPOINT_STATUS_VALUES);

/**
 * Normalizes a checkpoint status token (`IN_PROGRESS`, `WAITING_FOR_USER`, `BLOCKED`, `COMPLETED`),
 * defaulting to `COMPLETED` when `percent === 100` and `IN_PROGRESS` when `percent < 100`.
 * @param {string|null|undefined} rawStatus
 * @param {number} percent
 * @returns {'IN_PROGRESS' | 'WAITING_FOR_USER' | 'BLOCKED' | 'COMPLETED'}
 */
export function normalizeCheckpointStatus(rawStatus, percent) {
  if (typeof percent !== 'number' || Number.isNaN(percent) || percent < 0 || percent > 100) {
    throw new TypeError('CRITICAL: percent must be a valid number between 0 and 100.');
  }
  if (rawStatus !== undefined && rawStatus !== null && typeof rawStatus !== 'string') {
    throw new TypeError('CRITICAL: rawStatus must be a string, null, or undefined.');
  }
  if (typeof rawStatus === 'string' && rawStatus.trim()) {
    const clean = rawStatus.trim().toUpperCase().replace(/[\s-]+/g, '_');
    if (CHECKPOINT_STATUS_SET.has(clean)) {
      return clean;
    }
    if (clean === 'STALLED' || clean === 'ERROR' || clean === 'FAILED') {
      return 'BLOCKED';
    }
    if (clean === 'WAITING' || clean === 'AWAITING_USER') {
      return 'WAITING_FOR_USER';
    }
    if (clean === 'DONE' || clean === 'SHIPPED' || clean === 'FINISHED') {
      return 'COMPLETED';
    }
  }
  return percent === 100 ? 'COMPLETED' : 'IN_PROGRESS';
}

const KNOWN_LAUNCHER_BRACKET_PREFIXES = [
  'execution model preference',
  'worktree isolation',
  'solony',
  'sessionstart',
  'preinvocation'
];

/**
 * Strips internal Solony and launcher scaffolding tags (`[Execution Model Preference: ...]`,
 * `[Worktree Isolation: ...]`, `[Solony ...]`, `[SessionStart ...]`, `[PreInvocation ...]`),
 * orphaned worktree commit/merge clauses, and trailing truncated/unclosed metadata prefixes.
 * @param {string} rawText
 * @returns {string}
 */
export function stripLauncherMetadataTags(rawText) {
  if (typeof rawText !== 'string') {
    throw new TypeError('CRITICAL: rawText must be a string.');
  }
  let clean = rawText.replace(
    /\[(?:Execution Model Preference|Worktree Isolation|Solony|SessionStart|PreInvocation)[^\]]*\]/gi,
    ' '
  );
  clean = clean.replace(
    /—\s*commit your changes to[^;\r\n]*(?:;\s*leave merging into main[^\r\n.\]]*\.?)?/gi,
    ' '
  );

  while (true) {
    const tailMatch = clean.match(/\s*\[([^\[\]]*)$/);
    if (!tailMatch) break;
    const rawInner = tailMatch[1];
    const hasEllipsis = /(?:…|\.{2,})\s*$/.test(rawInner);
    const probe = rawInner.replace(/(?:…|\.{2,})\s*$/, '').trim().toLowerCase();
    const matchesFullPrefix = probe.length > 0 && KNOWN_LAUNCHER_BRACKET_PREFIXES.some((prefix) => probe.startsWith(prefix));
    const matchesPartialPrefix = (
      (hasEllipsis && (probe === '' || KNOWN_LAUNCHER_BRACKET_PREFIXES.some((prefix) => prefix.startsWith(probe)))) ||
      (!hasEllipsis && probe.length >= 4 && KNOWN_LAUNCHER_BRACKET_PREFIXES.some((prefix) => prefix.startsWith(probe)))
    );
    if (!matchesFullPrefix && !matchesPartialPrefix) break;
    clean = clean.slice(0, tailMatch.index);
  }

  return clean.replace(/\s+/g, ' ').trim();
}

/**
 * Extracts clean single-line user/summary text from raw transcript or metadata strings.
 * Strips internal launcher metadata tags before collapsing whitespace or applying `maxLen`.
 * Preserves the complete string when `maxLen` is omitted or `null`; truncates with `…`
 * only when an explicit finite `maxLen > 1` is requested.
 * @param {unknown} rawText
 * @param {number|null} [maxLen=null]
 * @returns {string}
 */
export function cleanPromptText(rawText, maxLen = null) {
  if (
    maxLen !== undefined &&
    maxLen !== null &&
    (typeof maxLen !== 'number' || Number.isNaN(maxLen) || !Number.isFinite(maxLen) || maxLen <= 1)
  ) {
    throw new TypeError('CRITICAL: maxLen must be a finite number greater than 1, null, or undefined.');
  }
  if (typeof rawText !== 'string') return '';
  let text = rawText;
  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch) {
    text = reqMatch[1];
  } else {
    text = text
      .replace(/^[\s\S]*?<USER_REQUEST>/i, '')
      .replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, '');
  }
  const singleLine = stripLauncherMetadataTags(text);
  if (!singleLine) return '';
  if (typeof maxLen === 'number' && singleLine.length > maxLen) {
    return `${singleLine.slice(0, maxLen - 1)}…`;
  }
  return singleLine;
}

/**
 * Reads the official Antigravity conversation title and flags from
 * `~/.gemini/antigravity/annotations/<conversationId>.pbtxt`.
 */
export function readAnnotationMetadata(conversationId, explicitAnnotationsDir) {
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (explicitAnnotationsDir !== undefined && explicitAnnotationsDir !== null && typeof explicitAnnotationsDir !== 'string') {
    throw new TypeError('CRITICAL: explicitAnnotationsDir must be a string or null.');
  }

  const convId = conversationId.trim();
  const resolvedAnnotDir = (explicitAnnotationsDir && explicitAnnotationsDir.trim())
    ? normalizePath(explicitAnnotationsDir)
    : normalizePath(join(homedir(), '.gemini', 'antigravity', 'annotations'));

  const pbtxtPath = join(resolvedAnnotDir, `${convId}.pbtxt`);
  if (!existsSync(pbtxtPath)) {
    return { annotationTitle: '', pinned: false, archived: false };
  }

  const stat = statSync(pbtxtPath);
  const cached = annotationCache.get(pbtxtPath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return { ...cached.value };
  }

  const raw = readFileSync(pbtxtPath, 'utf8');
  const titleMatch = raw.match(/title:\s*"((?:[^"\\]|\\.)*)"/);
  const annotationTitle = titleMatch
    ? titleMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim()
    : '';
  const pinned = /\bpinned:\s*true\b/.test(raw);
  const archived = /\barchived:\s*true\b/.test(raw);

  const value = { annotationTitle, pinned, archived };
  annotationCache.set(pbtxtPath, { mtimeMs: stat.mtimeMs, size: stat.size, value });
  return { ...value };
}

/**
 * Determines whether the last parsed step of a `transcript.jsonl` file indicates
 * an actively executing agent turn (within the staleness window).
 */
export function isTranscriptStepWorking(lastStep, mtimeMs, nowMs) {
  if (!lastStep || typeof lastStep !== 'object') {
    throw new TypeError('CRITICAL: lastStep must be a non-null object.');
  }
  if (typeof mtimeMs !== 'number' || typeof nowMs !== 'number') {
    throw new TypeError('CRITICAL: mtimeMs and nowMs must be numbers.');
  }
  if (nowMs - mtimeMs > WORKING_STALE_MS) return false;
  if (lastStep.status === 'RUNNING' || lastStep.status === 'PENDING' || lastStep.status === 'IN_PROGRESS') return true;
  if (lastStep.type === 'USER_INPUT' || lastStep.type === 'GENERIC' || lastStep.type === 'SYSTEM_MESSAGE' || lastStep.type === 'EPHEMERAL_MESSAGE') return true;
  if (lastStep.type === 'PLANNER_RESPONSE') return Array.isArray(lastStep.tool_calls) && lastStep.tool_calls.length > 0;
  return false;
}

/**
 * Determines whether an idle (`!isWorking`) session is explicitly waiting for user input/approval:
 * 1. Explicit `WAITING_FOR_USER` checkpoint status from the latest progress tag
 * 2. Pending `ask_question` tool call since the last `USER_INPUT`
 * 3. Artifact with `requestFeedback: true` updated since the last `USER_INPUT` (and not superseded by subagent dispatch)
 * 4. Final `PLANNER_RESPONSE` explicitly asking a question or requesting user review/approval
 */
export function isSessionWaitingForUser(state) {
  if (!state || typeof state !== 'object' || typeof state.isWorking !== 'boolean') {
    throw new TypeError('CRITICAL: state with boolean isWorking is required.');
  }
  const { isWorking, lastStep, pendingAskQuestion = false, latestFeedbackReqMs = 0, lastUserInputMs = 0, lastSubagentSpawnMs = 0, pendingSubagentCount = 0, agentStatus = null } = state;
  if (isWorking || pendingSubagentCount > 0) return false;
  if (typeof agentStatus === 'string' && agentStatus.trim().toUpperCase() === 'WAITING_FOR_USER') return true;
  if (!lastStep || typeof lastStep !== 'object') return false;
  if (pendingAskQuestion) return true;
  if (latestFeedbackReqMs > 0 && latestFeedbackReqMs >= lastUserInputMs && latestFeedbackReqMs >= lastSubagentSpawnMs) return true;
  if (lastStep.type === 'PLANNER_RESPONSE' && typeof lastStep.content === 'string') {
    return WAITING_PROMPT_REGEX.test(lastStep.content);
  }
  return false;
}

/**
 * Parses an agent progress estimate and high-level checkpoint status from a `PLANNER_RESPONSE` text block.
 * Supports both `[Solony Progress: <0-100>% | <STATUS> — <justification>]` and legacy `[Solony Progress: <0-100>% — <justification>]`.
 * @param {string} text
 * @param {number} [updatedAtMs=0]
 * @returns {{ percent: number, status: 'IN_PROGRESS'|'WAITING_FOR_USER'|'BLOCKED'|'COMPLETED', reason: string, source: string, updatedAtMs: number } | null}
 */
export function parseAgentProgressFromText(text, updatedAtMs = 0) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const clean = text.trim();
  const tagMatches = [...clean.matchAll(/\[Solony Progress:\s*(\d{1,3})%\s*(?:\|\s*([A-Za-z_ -]+?)\s*)?(?:—|--|-|:)\s*([^\r\n\]]+)\]/gi)];
  if (tagMatches.length > 0) {
    const lastMatch = tagMatches[tagMatches.length - 1];
    const percent = Math.max(0, Math.min(100, Number(lastMatch[1])));
    const status = normalizeCheckpointStatus(lastMatch[2] || null, percent);
    return {
      percent,
      status,
      reason: lastMatch[3].trim(),
      source: 'AGENT_ESTIMATE',
      updatedAtMs
    };
  }
  const leadMatch = clean.match(/^\s*\*{0,2}(\d{1,3})%\*{0,2}\s*(?:\|\s*([A-Za-z_ -]+?)\s*)?(?:—|--|-|:)\s*([^\r\n\]`]+)/i);
  if (leadMatch) {
    const percent = Math.max(0, Math.min(100, Number(leadMatch[1])));
    const status = normalizeCheckpointStatus(leadMatch[2] || null, percent);
    return {
      percent,
      status,
      reason: leadMatch[3].replace(/\*{1,2}/g, '').trim(),
      source: 'AGENT_ESTIMATE',
      updatedAtMs
    };
  }
  const approxMatch = clean.match(/\b(\d{1,3})%\s+complete\b/i);
  if (approxMatch) {
    const percent = Math.max(0, Math.min(100, Number(approxMatch[1])));
    const firstSentence = clean.split(/\r?\n/)[0].replace(/\*{1,2}/g, '').trim();
    return {
      percent,
      status: normalizeCheckpointStatus(null, percent),
      reason: firstSentence,
      source: 'AGENT_ESTIMATE',
      updatedAtMs
    };
  }
  return null;
}

/**
 * Extracts per-stage weights if the agent provided a Markdown breakdown table
 * (e.g. `| **Stage 8** | ... | 10% |`).
 */
export function parseStageWeightsFromText(text) {
  if (typeof text !== 'string' || !text.includes('Stage')) return null;
  const weights = {};
  const rowRegex = /\|\s*\*{0,2}Stage\s+0?(\d+)\*{0,2}\s*\|[^|\r\n]+\|[^|\r\n]+\|\s*(\d{1,3})%\s*\|/gi;
  let match = rowRegex.exec(text);
  while (match) {
    weights[Number(match[1])] = Number(match[2]);
    match = rowRegex.exec(text);
  }
  return Object.keys(weights).length >= 3 ? weights : null;
}

/**
 * Derives actual completion progress (`0..100`) and timestamp (`updatedAtMs`) from a session's brain directory:
 * 1. `task.md` checkboxes (`[x]` vs `[ ]`/`[/]`)
 * 2. Numbered stage artifacts (`01_...` through `09_...`) using effort-weighted stage percentages
 * 3. `walkthrough.md` (100%) or `implementation_plan.md` (25%)
 */
export function deriveSessionProgress(brainDir, customStageWeights = null) {
  if (typeof brainDir !== 'string' || !brainDir.trim()) {
    throw new TypeError('CRITICAL: brainDir must be a non-empty string.');
  }
  const dir = normalizePath(brainDir);
  if (!existsSync(dir)) return null;

  // Fingerprint only the files that influence progress; recompute when any of them changes.
  const relevant = readdirSync(dir)
    .filter((e) => PROGRESS_FILE_REGEX.test(e))
    .sort();
  const fingerprint = relevant.map((e) => {
    const st = statSync(join(dir, e));
    return `${e}:${st.mtimeMs}:${st.size}`;
  }).join('|') + '#' + JSON.stringify(customStageWeights || null);
  const cached = progressCache.get(dir);
  if (cached && cached.fingerprint === fingerprint) {
    return cached.value ? { ...cached.value } : null;
  }
  const value = computeSessionProgress(dir, customStageWeights);
  progressCache.set(dir, { fingerprint, value });
  return value ? { ...value } : null;
}

const PROGRESS_FILE_REGEX = /^(task\.md|walkthrough\.md|implementation_plan\.md|0?[1-9]_[a-zA-Z0-9_-]+\.(md|json)(\.metadata\.json)?)$/i;

function computeSessionProgress(dir, customStageWeights) {
  const taskFile = join(dir, 'task.md');
  if (existsSync(taskFile)) {
    const stat = statSync(taskFile);
    const taskContent = readFileSync(taskFile, 'utf8');
    const doneCount = (taskContent.match(/^\s*[-*]\s*\[[xX]\]/gm) || []).length;
    const openCount = (taskContent.match(/^\s*[-*]\s*\[[ /]\]/gm) || []).length;
    const total = doneCount + openCount;
    if (total > 0) {
      const percent = Math.round((doneCount / total) * 100);
      return {
        percent,
        status: normalizeCheckpointStatus(null, percent),
        reason: `${doneCount}/${total} tasks completed in task.md`,
        source: 'DERIVED_TASKS',
        updatedAtMs: stat.mtimeMs
      };
    }
  }

  const stageMap = new Map();
  for (const entry of readdirSync(dir)) {
    if (entry.endsWith('.metadata.json')) continue;
    const m = entry.match(/^0?([1-9])_[a-zA-Z0-9_-]+\.(md|json)$/i);
    if (!m) continue;
    const stageNum = Number(m[1]);
    const fullPath = join(dir, entry);
    const mtimeMs = statSync(fullPath).mtimeMs;
    const prev = stageMap.get(stageNum);
    if (!prev || mtimeMs > prev.mtimeMs) {
      let metaSummary = '';
      const metaPath = `${fullPath}.metadata.json`;
      if (existsSync(metaPath)) {
        try {
          const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
          if (meta && typeof meta.summary === 'string') metaSummary = cleanPromptText(meta.summary);
        } catch { /* ignore */ }
      }
      stageMap.set(stageNum, { mtimeMs, entry, metaSummary });
    }
  }

  if (stageMap.size > 0) {
    const sortedStages = [...stageMap.keys()].sort((a, b) => a - b);
    let activeStage = sortedStages[0];
    let baseTime = stageMap.get(activeStage).mtimeMs;
    for (const st of sortedStages) {
      const t = stageMap.get(st).mtimeMs;
      if (t >= baseTime - 60_000) {
        activeStage = st;
        baseTime = t;
      }
    }
    let percent = DEFAULT_9STAGE_CUMULATIVE[activeStage] || Math.min(100, Math.round((activeStage / 9) * 100));
    if (customStageWeights) {
      let sum = 0;
      for (let s = 1; s <= activeStage; s += 1) sum += Number(customStageWeights[s] || 0);
      if (sum > 0) percent = Math.min(100, sum);
    }
    const activeInfo = stageMap.get(activeStage);
    return {
      percent,
      status: normalizeCheckpointStatus(null, percent),
      reason: activeInfo.metaSummary || `Completed through Stage ${activeStage} (${activeInfo.entry})`,
      source: 'DERIVED_STAGES',
      updatedAtMs: activeInfo.mtimeMs
    };
  }

  const walkthroughFile = join(dir, 'walkthrough.md');
  if (existsSync(walkthroughFile)) {
    return { percent: 100, status: 'COMPLETED', reason: 'Walkthrough completed', source: 'DERIVED_WALKTHROUGH', updatedAtMs: statSync(walkthroughFile).mtimeMs };
  }
  const planFile = join(dir, 'implementation_plan.md');
  if (existsSync(planFile)) {
    return { percent: 25, status: 'IN_PROGRESS', reason: 'Implementation plan drafted', source: 'DERIVED_PLAN', updatedAtMs: statSync(planFile).mtimeMs };
  }
  return null;
}

/**
 * Reads one `*.metadata.json` artifact sidecar with stat-fingerprint caching.
 * @param {string} metaPath
 * @returns {{ summary: string, feedbackMs: number } | null} `null` for malformed sidecars.
 */
function readArtifactMetaCached(metaPath) {
  const stat = statSync(metaPath);
  const cached = artifactMetaCache.get(metaPath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.value;
  let value = null;
  try {
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    if (meta && typeof meta === 'object') {
      const summary = typeof meta.summary === 'string' && meta.summary.trim() ? cleanPromptText(meta.summary) : '';
      let feedbackMs = 0;
      if (meta.requestFeedback === true) {
        const metaTime = meta.updatedAt ? new Date(meta.updatedAt).getTime() : stat.mtimeMs;
        if (!Number.isNaN(metaTime)) feedbackMs = metaTime;
      }
      value = { summary, feedbackMs };
    }
  } catch {
    value = null; // malformed metadata sidecar
  }
  artifactMetaCache.set(metaPath, { mtimeMs: stat.mtimeMs, size: stat.size, value });
  return value;
}

/**
 * Determines whether a conversation is an ephemeral child subagent by inspecting
 * `.system_generated/messages/` (populated before SessionStart) or transcript steps.
 * @param {string} conversationId
 * @param {string|null} [explicitBrainDir]
 * @returns {{ isSubagent: boolean, parentConversationId: string|null }}
 */
export function detectSubagentFromBrain(conversationId, explicitBrainDir) {
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (explicitBrainDir !== undefined && explicitBrainDir !== null && typeof explicitBrainDir !== 'string') {
    throw new TypeError('CRITICAL: explicitBrainDir must be a string or null.');
  }

  const convId = conversationId.trim();
  let brainDir = (explicitBrainDir && explicitBrainDir.trim())
    ? normalizePath(explicitBrainDir)
    : normalizePath(join(homedir(), '.gemini', 'antigravity', 'brain', convId));

  // If explicitBrainDir points to a nested directory, walk up to the brain root
  if (existsSync(join(brainDir, '..', '.system_generated'))) {
    brainDir = normalizePath(join(brainDir, '..'));
  }

  const messagesDir = join(brainDir, '.system_generated', 'messages');
  if (existsSync(messagesDir)) {
    const searchDirs = [messagesDir, join(messagesDir, 'undelivered')];
    for (const dir of searchDirs) {
      if (!existsSync(dir)) continue;
      for (const entry of readdirSync(dir)) {
        if (!entry.endsWith('.json') || entry === 'read.json') continue;
        const filePath = join(dir, entry);
        try {
          const raw = readFileSync(filePath, 'utf8');
          const msg = JSON.parse(raw);
          if (msg && typeof msg === 'object') {
            const title = typeof msg.renderDetails?.messageTitle === 'string' ? msg.renderDetails.messageTitle : '';
            const toolName = typeof msg.sourceMetadata?.tool?.toolCall?.name === 'string' ? msg.sourceMetadata.tool.toolCall.name : '';
            const sender = typeof msg.sender === 'string' ? msg.sender.trim() : '';
            const recipient = typeof msg.recipient === 'string' ? msg.recipient.trim() : '';
            if (sender && sender === convId) continue;
            if (recipient && recipient !== convId) continue;

            const isParentTitle = /parent\s*agent/i.test(title);
            const isInvokeSubagent = toolName === 'invoke_subagent';

            if (isParentTitle || isInvokeSubagent) {
              const parentConversationId = (sender && !sender.includes('/'))
                ? sender
                : (typeof msg.sourceMetadata?.tool?.conversationId === 'string' ? msg.sourceMetadata.tool.conversationId : null);
              return { isSubagent: true, parentConversationId };
            }
          }
        } catch {
          // ignore corrupted or unreadable message sidecars
        }
      }
    }
  }

  return { isSubagent: false, parentConversationId: null };
}

const PROMPT_MODEL_PREF_RE = /\[Execution Model Preference:\s*([a-zA-Z0-9._/@-]+)\]/i;
const MODEL_SELECTION_SWITCH_RE = /changed setting `Model Selection` from [^\n]+? to ((?:Gemini|Claude|GPT-OSS|Orchestrator)[^)\n]+\))/g;

const TRANSCRIPT_REDUCER = {
  createState: () => ({
    seenUserInput: false,
    firstPrompt: '',
    latestPrompt: '',
    detectedModel: null,
    detectedModelLabel: null,
    detectedModelFromSwitch: false,
    isSubagent: false,
    parentConversationId: null,
    lastUserInputMs: 0,
    lastSubagentSpawnMs: 0,
    pendingAskQuestion: false,
    pendingSubagents: new Set(),
    customStageWeights: null,
    agentEstimate: null,
    lastStep: null
  }),
  reduce: (s, step) => {
    if (!step || typeof step !== 'object') return;
    s.lastStep = step;
    const stepTimeMs = step.created_at ? new Date(step.created_at).getTime() : 0;
    const validStepMs = Number.isNaN(stepTimeMs) ? 0 : stepTimeMs;
    if (typeof step.content === 'string' && step.content.includes('Model Selection')) {
      const switchMatches = [...step.content.matchAll(MODEL_SELECTION_SWITCH_RE)];
      if (switchMatches.length > 0) {
        s.detectedModelLabel = switchMatches[switchMatches.length - 1][1].trim();
        s.detectedModel = null;
        s.detectedModelFromSwitch = true;
      }
    }
    if (step.type === 'USER_INPUT' && typeof step.content === 'string') {
      s.seenUserInput = true;
      if (validStepMs > 0) s.lastUserInputMs = validStepMs;
      s.pendingAskQuestion = false;
      s.pendingSubagents.clear();
      if (!s.detectedModelFromSwitch) {
        const prefMatch = step.content.match(PROMPT_MODEL_PREF_RE);
        if (prefMatch && prefMatch[1] && prefMatch[1].trim().toLowerCase() !== 'default') {
          s.detectedModel = prefMatch[1].trim();
        }
      }
      const cleaned = cleanPromptText(step.content);
      if (cleaned) {
        if (!s.firstPrompt) s.firstPrompt = cleaned;
        s.latestPrompt = cleaned;
      }
    } else if (step.type === 'GENERIC' && typeof step.content === 'string') {
      const subMatch = step.content.match(/Created the following subagent:\s*\{\s*"conversationId":\s*"([0-9a-f-]{36})"/i);
      if (subMatch) {
        s.pendingSubagents.add(subMatch[1]);
        if (validStepMs > s.lastSubagentSpawnMs) s.lastSubagentSpawnMs = validStepMs;
      }
    } else if (step.type === 'SYSTEM_MESSAGE' && typeof step.content === 'string') {
      const senderMatch = step.content.match(/\bsender=([0-9a-f-]{36})\b/i);
      if (!s.seenUserInput && (senderMatch || step.content.includes('Assigned Working Directory:') || step.content.includes('Target Manifest / Stage Guide:'))) {
        s.isSubagent = true;
        s.parentConversationId = senderMatch ? senderMatch[1] : null;
      }
      if (senderMatch) s.pendingSubagents.delete(senderMatch[1]);
      if (step.content.includes('All your subagents and background tasks have been stopped')) {
        s.pendingSubagents.clear();
      }
    } else if (step.type === 'PLANNER_RESPONSE') {
      if (!s.detectedModelFromSwitch) {
        const rawStepModel = typeof step.model === 'string'
          ? step.model.trim()
          : (typeof step.metadata?.model === 'string' ? step.metadata.model.trim() : '');
        if (rawStepModel && rawStepModel.toLowerCase() !== 'default') {
          s.detectedModel = rawStepModel;
        }
      }
      if (Array.isArray(step.tool_calls) && step.tool_calls.some((tc) => typeof tc?.name === 'string' && tc.name.includes('ask_question'))) {
        s.pendingAskQuestion = true;
      }
      if (typeof step.content === 'string') {
        const parsedWeights = parseStageWeightsFromText(step.content);
        if (parsedWeights) s.customStageWeights = parsedWeights;
        const parsedEst = parseAgentProgressFromText(step.content, validStepMs);
        if (parsedEst) s.agentEstimate = parsedEst;
      }
    }
  }
};

/**
 * Extracts human-readable session title, latest user prompt, subagent status/parent,
 * artifact count, effort-weighted progress, real-time `isWorking`, and `isWaitingForUser` state.
 */
export function extractSessionSummaryFromBrain(conversationId, explicitBrainDir, lastUserInput, explicitAnnotationsDir) {
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (explicitBrainDir !== null && typeof explicitBrainDir !== 'string') {
    throw new TypeError('CRITICAL: explicitBrainDir must be a string or null.');
  }
  const convId = conversationId.trim();
  const { annotationTitle, pinned, archived } = readAnnotationMetadata(convId, explicitAnnotationsDir);
  const brainDir = (explicitBrainDir && explicitBrainDir.trim())
    ? normalizePath(explicitBrainDir)
    : normalizePath(join(homedir(), '.gemini', 'antigravity', 'brain', convId));

  let firstPrompt = '';
  let latestPrompt = lastUserInput ? cleanPromptText(lastUserInput) : '';
  let detectedModel = null;
  let detectedModelLabel = null;
  let detectedModelFromSwitch = false;
  if (typeof lastUserInput === 'string') {
    const inputModelMatch = lastUserInput.match(PROMPT_MODEL_PREF_RE);
    if (inputModelMatch && inputModelMatch[1] && inputModelMatch[1].trim().toLowerCase() !== 'default') {
      detectedModel = inputModelMatch[1].trim();
    }
  }
  const initialSubagent = detectSubagentFromBrain(convId, explicitBrainDir);
  let isSubagent = initialSubagent.isSubagent;
  let parentConversationId = initialSubagent.parentConversationId;
  let artifactCount = 0;
  const artifacts = [];
  let firstArtifactSummary = '';
  let isWorking = false;
  let derivedProgress = null;
  let agentEstimate = null;
  let customStageWeights = null;
  let latestFeedbackReqMs = 0;
  let lastUserInputMs = 0;
  let lastSubagentSpawnMs = 0;
  let pendingAskQuestion = false;
  let lastStep = null;
  const pendingSubagents = new Set();

  if (existsSync(brainDir)) {
    for (const entry of readdirSync(brainDir).sort()) {
      if (!entry.endsWith('.metadata.json')) continue;
      artifactCount += 1;
      const artifactName = entry.slice(0, -'.metadata.json'.length).trim();
      if (artifactName) {
        artifacts.push(artifactName);
      }
      const meta = readArtifactMetaCached(join(brainDir, entry));
      if (!meta) continue;
      if (!firstArtifactSummary && meta.summary) firstArtifactSummary = meta.summary;
      if (meta.feedbackMs > latestFeedbackReqMs) latestFeedbackReqMs = meta.feedbackMs;
    }

    // Incremental: only bytes appended since the previous poll are read and parsed.
    const transcriptFile = join(brainDir, '.system_generated', 'logs', 'transcript.jsonl');
    const folded = foldJsonlIncremental(transcriptFile, TRANSCRIPT_REDUCER);
    if (folded) {
      const st = folded.state;
      if (st.firstPrompt) firstPrompt = st.firstPrompt;
      if (st.latestPrompt) latestPrompt = st.latestPrompt;
      if (st.detectedModelFromSwitch) {
        detectedModelFromSwitch = true;
        detectedModelLabel = st.detectedModelLabel || null;
        detectedModel = st.detectedModel || null;
      } else {
        if (st.detectedModel) detectedModel = st.detectedModel;
        if (st.detectedModelLabel) detectedModelLabel = st.detectedModelLabel;
      }
      if (st.seenUserInput) {
        isSubagent = false;
        parentConversationId = null;
      } else {
        isSubagent = Boolean(st.isSubagent || isSubagent);
        parentConversationId = st.parentConversationId || parentConversationId;
      }
      lastUserInputMs = st.lastUserInputMs;
      lastSubagentSpawnMs = st.lastSubagentSpawnMs;
      pendingAskQuestion = st.pendingAskQuestion;
      customStageWeights = st.customStageWeights;
      agentEstimate = st.agentEstimate;
      lastStep = st.lastStep;
      for (const id of st.pendingSubagents) pendingSubagents.add(id);
      const nowMs = Date.now();
      if (lastStep) {
        isWorking = isTranscriptStepWorking(lastStep, folded.mtimeMs, nowMs) ||
          (pendingSubagents.size > 0 && (nowMs - folded.mtimeMs) <= 600_000);
      }
    }
    derivedProgress = deriveSessionProgress(brainDir, customStageWeights);
  }

  let bestProgress = derivedProgress;
  if (agentEstimate && derivedProgress) {
    bestProgress = (derivedProgress.updatedAtMs || 0) > (agentEstimate.updatedAtMs || 0) ? derivedProgress : agentEstimate;
  } else if (agentEstimate) {
    bestProgress = agentEstimate;
  }

  const isWaitingForUser = isSessionWaitingForUser({
    isWorking,
    lastStep,
    pendingAskQuestion,
    latestFeedbackReqMs,
    lastUserInputMs,
    lastSubagentSpawnMs,
    pendingSubagentCount: pendingSubagents.size,
    agentStatus: bestProgress?.status || agentEstimate?.status || null
  });
  if (bestProgress && isWaitingForUser && bestProgress.status === 'IN_PROGRESS') {
    bestProgress = { ...bestProgress, status: 'WAITING_FOR_USER' };
  }
  const summary = annotationTitle || firstPrompt || latestPrompt || firstArtifactSummary || `Session ${convId.slice(0, 8)}`;
  return {
    summary, annotationTitle, firstPrompt, latestPrompt, lastPrompt: latestPrompt || firstPrompt || summary,
    detectedModel, detectedModelLabel, detectedModelFromSwitch,
    isSubagent, parentConversationId, pinned, archived, artifactCount, artifacts,
    derivedProgress: bestProgress, isWorking, isWaitingForUser, lastUserInputMs
  };
}
