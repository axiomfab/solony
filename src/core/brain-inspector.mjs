import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { normalizePath } from './git-resolver.mjs';

const WORKING_STALE_MS = 180_000;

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
  const annotationsDir = (explicitAnnotationsDir && explicitAnnotationsDir.trim())
    ? normalizePath(explicitAnnotationsDir)
    : normalizePath(join(homedir(), '.gemini', 'antigravity', 'annotations'));

  const pbtxtPath = join(annotationsDir, `${convId}.pbtxt`);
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
  if (nowMs - mtimeMs > WORKING_STALE_MS) {
    return false;
  }
  if (lastStep.status === 'RUNNING' || lastStep.status === 'PENDING' || lastStep.status === 'IN_PROGRESS') {
    return true;
  }
  if (lastStep.type === 'USER_INPUT' || lastStep.type === 'GENERIC' || lastStep.type === 'SYSTEM_MESSAGE') {
    return true;
  }
  if (lastStep.type === 'PLANNER_RESPONSE') {
    return Array.isArray(lastStep.tool_calls) && lastStep.tool_calls.length > 0;
  }
  return false;
}

/**
 * Extracts human-readable session title, latest user prompt, subagent status/parent,
 * artifact count, and real-time `isWorking` execution state.
 */
export function extractSessionSummaryFromBrain(
  conversationId,
  explicitBrainDir,
  lastUserInput,
  explicitAnnotationsDir
) {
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

  if (existsSync(brainDir)) {
    for (const entry of readdirSync(brainDir)) {
      if (entry.endsWith('.metadata.json')) {
        artifactCount += 1;
        if (!firstArtifactSummary) {
          try {
            const meta = JSON.parse(readFileSync(join(brainDir, entry), 'utf8'));
            if (meta && typeof meta.summary === 'string' && meta.summary.trim()) {
              firstArtifactSummary = cleanPromptText(meta.summary, 100);
            }
          } catch {
            // ignore malformed metadata sidecar
          }
        }
      }
    }

    const transcriptFile = join(brainDir, '.system_generated', 'logs', 'transcript.jsonl');
    if (existsSync(transcriptFile)) {
      const fileStat = statSync(transcriptFile);
      const lines = readFileSync(transcriptFile, 'utf8').split(/\r?\n/).filter(Boolean);
      let seenUserInput = false;
      let lastStep = null;

      for (const line of lines) {
        try {
          const step = JSON.parse(line);
          lastStep = step;
          if (step.type === 'USER_INPUT' && typeof step.content === 'string') {
            seenUserInput = true;
            const cleaned = cleanPromptText(step.content, 110);
            if (cleaned) {
              if (!firstPrompt) firstPrompt = cleaned;
              latestPrompt = cleaned;
            }
          } else if (!seenUserInput && step.type === 'SYSTEM_MESSAGE' && typeof step.content === 'string') {
            const senderMatch = step.content.match(/\bsender=([0-9a-f-]{36})\b/i);
            if (senderMatch || step.content.includes('Assigned Working Directory:') || step.content.includes('Target Manifest / Stage Guide:')) {
              isSubagent = true;
              parentConversationId = senderMatch ? senderMatch[1] : null;
            }
          }
        } catch {
          // ignore partial jsonl line
        }
      }

      if (lastStep) {
        isWorking = isTranscriptStepWorking(lastStep, fileStat.mtimeMs, Date.now());
      }
    }
  }

  const summary = annotationTitle || firstPrompt || latestPrompt || firstArtifactSummary || `Session ${convId.slice(0, 8)}`;
  return {
    summary,
    annotationTitle,
    lastPrompt: latestPrompt || firstPrompt || summary,
    isSubagent,
    parentConversationId,
    pinned,
    archived,
    artifactCount,
    isWorking
  };
}
