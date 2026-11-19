import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './fs-atomic.mjs';
import { normalizePath } from './git-resolver.mjs';
import { extractInlineModelTag, markToStatus, parseRoadmapMarkdown, serializeRoadmapMarkdown, statusToMark } from './roadmap-parser.mjs';

/**
 * Resolves the physical path to the workspace's roadmap Markdown file.
 * Supports `workspaceConfig.roadmapFile` (relative to `canonicalRoot`, e.g., `"backlog/topics.md"`),
 * defaulting to `.solony/ROADMAP.md`.
 * @param {string} canonicalRoot
 * @param {object} [workspaceConfig]
 * @returns {{ path: string, displayPath: string }}
 */
export function resolveRoadmapFilePath(canonicalRoot, workspaceConfig) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (workspaceConfig && typeof workspaceConfig.roadmapFile === 'string' && workspaceConfig.roadmapFile.trim()) {
    const customRel = workspaceConfig.roadmapFile.trim();
    const customFull = normalizePath(join(root, customRel));
    return { path: customFull, displayPath: customRel };
  }
  return {
    path: normalizePath(join(root, '.solony', 'ROADMAP.md')),
    displayPath: '.solony/ROADMAP.md'
  };
}

/**
 * Updates a milestone or subtask checkbox in-place without destroying surrounding prose,
 * headers, comments, or custom document layout.
 * @param {string} filePath
 * @param {object} item
 * @param {string} [workspaceName]
 * @returns {Array<object>} Parsed roadmap items after update
 */
export function updateRoadmapMarkdownInPlace(filePath, item, workspaceName) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new TypeError('CRITICAL: filePath must be a non-empty string.');
  }
  if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.trim()) {
    throw new TypeError('CRITICAL: item with a valid non-empty id string is required.');
  }

  if (!existsSync(filePath)) {
    const content = serializeRoadmapMarkdown([item], workspaceName || 'Workspace');
    writeFileAtomic(filePath, content);
    return parseRoadmapMarkdown(content);
  }

  const raw = readFileSync(filePath, 'utf8').replace(/\0/g, '');
  const parsed = parseRoadmapMarkdown(raw);
  const lines = raw.split(/\r?\n/);
  const targetId = item.id.trim();
  const newMark = statusToMark(item.status);

  // 1. Check if targetId matches a subTask (`R1.1`, `R9.9`)
  for (const parent of parsed) {
    const sub = (parent.subTasks || []).find((s) => s.id === targetId);
    if (sub && typeof sub.lineIndex === 'number' && sub.lineIndex < lines.length) {
      lines[sub.lineIndex] = lines[sub.lineIndex].replace(
        /^([ \t]*[-*+]\s*\[)[ xXvV/-](\])/,
        `$1${newMark}$2`
      );

      // Re-evaluate parent milestone status (the updated sub-task carries its NEW status so
      // marking it `[/]` rolls the parent up to `[/]` even when no sibling has progress yet)
      const nextSubStatus = markToStatus(newMark);
      const updatedSubTasks = parent.subTasks.map((st) => (
        st.id === targetId ? { ...st, status: nextSubStatus, done: nextSubStatus === 'SHIPPED' } : st
      ));
      const allDone = updatedSubTasks.every((st) => st.done);
      const anyProgress = updatedSubTasks.some((st) => st.done || st.status === 'IN_PROGRESS');

      if (typeof parent.lineIndex === 'number' && parent.lineIndex < lines.length) {
        if (/^[-*+]\s*\[[ xXvV/-]\]/.test(lines[parent.lineIndex])) {
          const parentMark = allDone ? 'x' : (anyProgress ? '/' : ' ');
          lines[parent.lineIndex] = lines[parent.lineIndex].replace(
            /^([-*+]\s*\[)[ xXvV/-](\])/,
            `$1${parentMark}$2`
          );
        }
      }

      const updatedRaw = lines.join('\n');
      writeFileAtomic(filePath, updatedRaw);
      return parseRoadmapMarkdown(updatedRaw);
    }
  }

  // 2. Check if targetId matches a top-level milestone (`R1`)
  const top = parsed.find((p) => p.id === targetId);
  if (top && typeof top.lineIndex === 'number' && top.lineIndex < lines.length) {
    if (/^[-*+]\s*\[[ xXvV/-]\]/.test(lines[top.lineIndex])) {
      lines[top.lineIndex] = lines[top.lineIndex].replace(
        /^([-*+]\s*\[)[ xXvV/-](\])/,
        `$1${newMark}$2`
      );
      const updatedRaw = lines.join('\n');
      writeFileAtomic(filePath, updatedRaw);
      return parseRoadmapMarkdown(updatedRaw);
    }
  }

  // 3. Target not found in file: append non-destructively without wiping custom markdown
  const parsedTitleModel = extractInlineModelTag(String(item.title || targetId));
  const effectiveModel = (typeof item.recommendedModel === 'string' && item.recommendedModel.trim())
    ? item.recommendedModel.trim().toLowerCase()
    : parsedTitleModel.recommendedModel;
  const modelSuffix = effectiveModel ? ` [model:${effectiveModel}]` : '';
  const metaParts = [item.targetDate, item.timeframe].filter(Boolean);
  const metaSuffix = metaParts.length > 0 ? ` *(${metaParts.join(' | ')})*` : '';
  const newLine = `- [${newMark}] **[${targetId}]** ${parsedTitleModel.cleanText}${modelSuffix}${metaSuffix}`;
  const prefix = raw.length > 0 && !raw.endsWith('\n') ? '\n' : '';
  const updatedRaw = `${raw}${prefix}${newLine}\n`;
  writeFileAtomic(filePath, updatedRaw);
  return parseRoadmapMarkdown(updatedRaw);
}

/**
 * Loads roadmap items from the workspace's configured `roadmapFile` (or `.solony/ROADMAP.md`).
 * @param {string} canonicalRoot
 * @param {object} workspaceConfig
 * @returns {Array<object>}
 */
export function loadWorkspaceRoadmap(canonicalRoot, workspaceConfig) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!workspaceConfig || typeof workspaceConfig !== 'object') {
    throw new TypeError('CRITICAL: workspaceConfig must be a non-null object.');
  }

  const root = normalizePath(canonicalRoot);
  mkdirSync(join(root, '.solony'), { recursive: true });
  const { path: roadmapMdPath } = resolveRoadmapFilePath(root, workspaceConfig);

  if (existsSync(roadmapMdPath)) {
    const raw = readFileSync(roadmapMdPath, 'utf8');
    return parseRoadmapMarkdown(raw);
  }

  const initialItems = Array.isArray(workspaceConfig.roadmap) ? workspaceConfig.roadmap : [];
  const mdContent = serializeRoadmapMarkdown(initialItems, workspaceConfig.name || 'Workspace');
  writeFileAtomic(roadmapMdPath, mdContent);
  return parseRoadmapMarkdown(mdContent);
}
