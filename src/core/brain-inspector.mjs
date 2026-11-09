import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { normalizePath } from './git-resolver.mjs';

const WORKING_STALE_MS = 180_000;
const DEFAULT_9STAGE_CUMULATIVE = { 1: 5, 2: 15, 3: 35, 4: 40, 5: 55, 6: 65, 7: 85, 8: 95, 9: 100 };
const WAITING_PROMPT_REGEX = /\?(\s*$|\s*\n|\s*\[Solony)|\b(for user approval|waiting for user|awaiting your|please review|once approved|let me know|would you like|shall we|should I|please confirm)\b/i;

export function cleanPromptText(rawText, maxLen) {
  if (typeof rawText !== 'string') return '';
  let text = rawText;
  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch) {
    text = reqMatch[1];
  } else {
    text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, '');
  }
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (!singleLine) return '';
  return singleLine.length > maxLen ? `${singleLine.slice(0, maxLen - 1)}…` : singleLine;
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

  const raw = readFileSync(pbtxtPath, 'utf8');
  const titleMatch = raw.match(/title:\s*"((?:[^"\\]|\\.)*)"/);
  const annotationTitle = titleMatch
    ? titleMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim()
    : '';
  const pinned = /\bpinned:\s*true\b/.test(raw);
  const archived = /\barchived:\s*true\b/.test(raw);

  return { annotationTitle, pinned, archived };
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
  if (lastStep.type === 'USER_INPUT' || lastStep.type === 'GENERIC' || lastStep.type === 'SYSTEM_MESSAGE') return true;
  if (lastStep.type === 'PLANNER_RESPONSE') return Array.isArray(lastStep.tool_calls) && lastStep.tool_calls.length > 0;
  return false;
}

/**
 * Determines whether an idle (`!isWorking`) session is explicitly waiting for user input/approval:
 * 1. Pending `ask_question` tool call since the last `USER_INPUT`
 * 2. Artifact with `requestFeedback: true` updated since the last `USER_INPUT` (and not superseded by subagent dispatch)
 * 3. Final `PLANNER_RESPONSE` explicitly asking a question or requesting user review/approval
 */
export function isSessionWaitingForUser(state) {
  if (!state || typeof state !== 'object' || typeof state.isWorking !== 'boolean') {
    throw new TypeError('CRITICAL: state with boolean isWorking is required.');
  }
  const { isWorking, lastStep, pendingAskQuestion = false, latestFeedbackReqMs = 0, lastUserInputMs = 0, lastSubagentSpawnMs = 0, pendingSubagentCount = 0 } = state;
  if (isWorking || pendingSubagentCount > 0 || !lastStep || typeof lastStep !== 'object') return false;
  if (pendingAskQuestion) return true;
  if (latestFeedbackReqMs > 0 && latestFeedbackReqMs >= lastUserInputMs && latestFeedbackReqMs >= lastSubagentSpawnMs) return true;
  if (lastStep.type === 'PLANNER_RESPONSE' && typeof lastStep.content === 'string') {
    return WAITING_PROMPT_REGEX.test(lastStep.content);
  }
  return false;
}

/**
 * Parses an agent progress estimate from a `PLANNER_RESPONSE` text block.
 */
export function parseAgentProgressFromText(text, updatedAtMs = 0) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const clean = text.trim();
  const tagMatch = clean.match(/\[Solony Progress:\s*(\d{1,3})%\s*[^a-zA-Z0-9[\r\n]+\s*([^\r\n]+)\]/i);
  if (tagMatch) {
    return { percent: Math.max(0, Math.min(100, Number(tagMatch[1]))), reason: tagMatch[2].trim(), source: 'AGENT_ESTIMATE', updatedAtMs };
  }
  const leadMatch = clean.match(/^\s*\*{0,2}(\d{1,3})%\*{0,2}\s*(?:—|--|-|:)\s*([^\r\n\]`]+)/i);
  if (leadMatch) {
    return { percent: Math.max(0, Math.min(100, Number(leadMatch[1]))), reason: leadMatch[2].replace(/\*{1,2}/g, '').trim(), source: 'AGENT_ESTIMATE', updatedAtMs };
  }
  const approxMatch = clean.match(/\b(\d{1,3})%\s+complete\b/i);
  if (approxMatch) {
    const firstSentence = clean.split(/\r?\n/)[0].replace(/\*{1,2}/g, '').trim();
    return { percent: Math.max(0, Math.min(100, Number(approxMatch[1]))), reason: firstSentence.slice(0, 140), source: 'AGENT_ESTIMATE', updatedAtMs };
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

  const taskFile = join(dir, 'task.md');
  if (existsSync(taskFile)) {
    const stat = statSync(taskFile);
    const taskContent = readFileSync(taskFile, 'utf8');
    const doneCount = (taskContent.match(/^\s*[-*]\s*\[[xX]\]/gm) || []).length;
    const openCount = (taskContent.match(/^\s*[-*]\s*\[[ /]\]/gm) || []).length;
    const total = doneCount + openCount;
    if (total > 0) {
      return { percent: Math.round((doneCount / total) * 100), reason: `${doneCount}/${total} tasks completed in task.md`, source: 'DERIVED_TASKS', updatedAtMs: stat.mtimeMs };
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
          if (meta && typeof meta.summary === 'string') metaSummary = cleanPromptText(meta.summary, 130);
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
      reason: activeInfo.metaSummary || `Completed through Stage ${activeStage} (${activeInfo.entry})`,
      source: 'DERIVED_STAGES',
      updatedAtMs: activeInfo.mtimeMs
    };
  }

  const walkthroughFile = join(dir, 'walkthrough.md');
  if (existsSync(walkthroughFile)) {
    return { percent: 100, reason: 'Walkthrough completed', source: 'DERIVED_WALKTHROUGH', updatedAtMs: statSync(walkthroughFile).mtimeMs };
  }
  const planFile = join(dir, 'implementation_plan.md');
  if (existsSync(planFile)) {
    return { percent: 25, reason: 'Implementation plan drafted', source: 'DERIVED_PLAN', updatedAtMs: statSync(planFile).mtimeMs };
  }
  return null;
}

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
  let latestPrompt = lastUserInput ? cleanPromptText(lastUserInput, 110) : '';
  let isSubagent = false;
  let parentConversationId = null;
  let artifactCount = 0;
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
    for (const entry of readdirSync(brainDir)) {
      if (!entry.endsWith('.metadata.json')) continue;
      artifactCount += 1;
      try {
        const metaPath = join(brainDir, entry);
        const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
        if (!firstArtifactSummary && meta && typeof meta.summary === 'string' && meta.summary.trim()) {
          firstArtifactSummary = cleanPromptText(meta.summary, 100);
        }
        if (meta && meta.requestFeedback === true) {
          const metaTime = meta.updatedAt ? new Date(meta.updatedAt).getTime() : statSync(metaPath).mtimeMs;
          if (!Number.isNaN(metaTime) && metaTime > latestFeedbackReqMs) latestFeedbackReqMs = metaTime;
        }
      } catch { /* ignore malformed metadata sidecar */ }
    }

    const transcriptFile = join(brainDir, '.system_generated', 'logs', 'transcript.jsonl');
    if (existsSync(transcriptFile)) {
      const fileStat = statSync(transcriptFile);
      const lines = readFileSync(transcriptFile, 'utf8').split(/\r?\n/).filter(Boolean);
      let seenUserInput = false;

      for (const line of lines) {
        try {
          const step = JSON.parse(line);
          lastStep = step;
          const stepTimeMs = step.created_at ? new Date(step.created_at).getTime() : 0;
          const validStepMs = Number.isNaN(stepTimeMs) ? 0 : stepTimeMs;
          if (step.type === 'USER_INPUT' && typeof step.content === 'string') {
            seenUserInput = true;
            if (validStepMs > 0) lastUserInputMs = validStepMs;
            pendingAskQuestion = false;
            pendingSubagents.clear();
            const cleaned = cleanPromptText(step.content, 110);
            if (cleaned) {
              if (!firstPrompt) firstPrompt = cleaned;
              latestPrompt = cleaned;
            }
          } else if (step.type === 'GENERIC' && typeof step.content === 'string') {
            const subMatch = step.content.match(/Created the following subagent:\s*\{\s*"conversationId":\s*"([0-9a-f-]{36})"/i);
            if (subMatch) {
              pendingSubagents.add(subMatch[1]);
              if (validStepMs > lastSubagentSpawnMs) lastSubagentSpawnMs = validStepMs;
            }
          } else if (step.type === 'SYSTEM_MESSAGE' && typeof step.content === 'string') {
            const senderMatch = step.content.match(/\bsender=([0-9a-f-]{36})\b/i);
            if (!seenUserInput && (senderMatch || step.content.includes('Assigned Working Directory:') || step.content.includes('Target Manifest / Stage Guide:'))) {
              isSubagent = true;
              parentConversationId = senderMatch ? senderMatch[1] : null;
            }
            if (senderMatch) pendingSubagents.delete(senderMatch[1]);
            if (step.content.includes('All your subagents and background tasks have been stopped')) {
              pendingSubagents.clear();
            }
          } else if (step.type === 'PLANNER_RESPONSE') {
            if (Array.isArray(step.tool_calls) && step.tool_calls.some((tc) => typeof tc?.name === 'string' && tc.name.includes('ask_question'))) {
              pendingAskQuestion = true;
            }
            if (typeof step.content === 'string') {
              const parsedWeights = parseStageWeightsFromText(step.content);
              if (parsedWeights) customStageWeights = parsedWeights;
              const parsedEst = parseAgentProgressFromText(step.content, validStepMs);
              if (parsedEst) agentEstimate = parsedEst;
            }
          }
        } catch { /* ignore partial jsonl line */ }
      }
      const nowMs = Date.now();
      if (lastStep) {
        isWorking = isTranscriptStepWorking(lastStep, fileStat.mtimeMs, nowMs) ||
          (pendingSubagents.size > 0 && (nowMs - fileStat.mtimeMs) <= 600_000);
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
    isWorking, lastStep, pendingAskQuestion, latestFeedbackReqMs, lastUserInputMs, lastSubagentSpawnMs,
    pendingSubagentCount: pendingSubagents.size
  });
  const summary = annotationTitle || firstPrompt || latestPrompt || firstArtifactSummary || `Session ${convId.slice(0, 8)}`;
  return {
    summary, annotationTitle, lastPrompt: latestPrompt || firstPrompt || summary,
    isSubagent, parentConversationId, pinned, archived, artifactCount,
    derivedProgress: bestProgress, isWorking, isWaitingForUser
  };
}
