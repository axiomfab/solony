import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readJsonSafe, writeFileAtomic, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath } from './git-resolver.mjs';
import { extractInlineModelTag, extractInlineWaveTag, markToStatus, parseRoadmapMarkdown, serializeRoadmapMarkdown, statusToMark } from './roadmap-parser.mjs';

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
  const parsedTitleWave = extractInlineWaveTag(parsedTitleModel.cleanText);
  const explicitWave = item.wave !== undefined && item.wave !== null ? String(item.wave).trim() : '';
  const effectiveWave = explicitWave || parsedTitleWave.wave;
  const waveSuffix = effectiveWave ? ` [wave:${effectiveWave}]` : '';
  const effectiveModel = (typeof item.recommendedModel === 'string' && item.recommendedModel.trim())
    ? item.recommendedModel.trim().toLowerCase()
    : parsedTitleModel.recommendedModel;
  const modelSuffix = effectiveModel ? ` [model:${effectiveModel}]` : '';
  const metaParts = [item.targetDate, item.timeframe].filter(Boolean);
  const metaSuffix = metaParts.length > 0 ? ` *(${metaParts.join(' | ')})*` : '';
  const newLine = `- [${newMark}] **[${targetId}]** ${parsedTitleWave.cleanText}${waveSuffix}${modelSuffix}${metaSuffix}`;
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

/**
 * Adds or updates a Roadmap milestone item in `.solony/workspace.json` and `.solony/ROADMAP.md`.
 * @param {string} canonicalRoot
 * @param {{ id: string, title: string, status: string, targetDate?: string, timeframe?: string, horizon?: string }} item
 * @returns {object}
 */
export function upsertRoadmapItem(canonicalRoot, item) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!item || typeof item !== 'object') {
    throw new TypeError('CRITICAL: item must be a non-null object.');
  }
  if (typeof item.id !== 'string' || !item.id.trim()) {
    throw new TypeError('CRITICAL: item.id must be a non-empty string.');
  }
  if (typeof item.title !== 'string' || !item.title.trim()) {
    throw new TypeError('CRITICAL: item.title must be a non-empty string.');
  }
  if (typeof item.status !== 'string' || !item.status.trim()) {
    throw new TypeError('CRITICAL: item.status must be a non-empty string.');
  }

  const root = normalizePath(canonicalRoot);
  const workspaceFile = join(root, '.solony', 'workspace.json');
  if (!existsSync(workspaceFile)) {
    throw new Error(`CRITICAL: workspace.json not found at '${workspaceFile}'.`);
  }

  const folderName = basename(root) || 'Workspace';
  const rawWorkspace = readJsonSafe(workspaceFile, null);
  const needsWorkspaceRepair = !rawWorkspace || typeof rawWorkspace !== 'object' || Array.isArray(rawWorkspace);
  const workspace = needsWorkspaceRepair
    ? {
        schemaVersion: '0.2.0',
        workspaceId: folderName.toLowerCase().replace(/[^a-z0-9-_]/g, '-') || 'workspace',
        name: folderName,
        enabled: true,
        description: '',
        roadmap: []
      }
    : rawWorkspace;
  const cleanItem = {
    id: item.id.trim(),
    title: item.title.trim(),
    status: item.status.trim(),
    targetDate: item.targetDate ? String(item.targetDate).trim() : null,
    timeframe: item.timeframe ? String(item.timeframe).trim() : null,
    horizon: item.horizon ? String(item.horizon).trim() : 'NOW',
    ...(item.wave !== undefined && item.wave !== null && String(item.wave).trim() ? { wave: String(item.wave).trim() } : {}),
    ...(item.recommendedModel && String(item.recommendedModel).trim() ? { recommendedModel: String(item.recommendedModel).trim() } : {})
  };

  const { path: roadmapMdPath } = resolveRoadmapFilePath(root, workspace);
  const updatedRoadmap = updateRoadmapMarkdownInPlace(roadmapMdPath, cleanItem, workspace.name || 'Workspace');

  const updatedWorkspace = {
    ...workspace,
    roadmap: updatedRoadmap
  };
  if (needsWorkspaceRepair) {
    writeJsonAtomic(workspaceFile, updatedWorkspace);
  }
  return updatedWorkspace;
}

export const ROADMAP_ITEM_STATUSES = Object.freeze(['PLANNED', 'IN_PROGRESS', 'SHIPPED']);

/**
 * Sets the status of an EXISTING roadmap milestone (`R1`) or sub-task (`R1.2`) to
 * `PLANNED` (`[ ]`), `IN_PROGRESS` (`[/]`), or `SHIPPED` (`[x]`), preserving its title and the
 * surrounding Markdown. Unlike `upsertRoadmapItem`, unknown ids are rejected instead of appended.
 *
 * @param {string} canonicalRoot
 * @param {{ id: string, status: 'PLANNED' | 'IN_PROGRESS' | 'SHIPPED' }} params
 * @returns {object} Updated workspace config (same shape as `upsertRoadmapItem`).
 */
export function setRoadmapItemStatus(canonicalRoot, params) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('CRITICAL: params must be a non-null plain object.');
  }
  if (typeof params.id !== 'string' || !params.id.trim()) {
    throw new TypeError('CRITICAL: params.id must be a non-empty string.');
  }
  const status = typeof params.status === 'string' ? params.status.trim().toUpperCase() : '';
  if (!ROADMAP_ITEM_STATUSES.includes(status)) {
    throw new TypeError(`CRITICAL: params.status must be one of: ${ROADMAP_ITEM_STATUSES.join(', ')}.`);
  }

  const root = normalizePath(canonicalRoot);
  const workspaceFile = join(root, '.solony', 'workspace.json');
  if (!existsSync(workspaceFile)) {
    throw new Error(`CRITICAL: workspace.json not found at '${workspaceFile}'.`);
  }
  const workspace = readJsonSafe(workspaceFile, null);
  if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) {
    throw new Error(`CRITICAL: workspace.json at '${workspaceFile}' is not a valid JSON object.`);
  }
  const { path: roadmapMdPath } = resolveRoadmapFilePath(root, workspace);
  if (!existsSync(roadmapMdPath)) {
    throw new Error(`CRITICAL: roadmap file not found at '${roadmapMdPath}'.`);
  }

  const targetId = params.id.trim();
  const roadmap = parseRoadmapMarkdown(readFileSync(roadmapMdPath, 'utf8').replace(/\0/g, ''));
  let existing = null;
  for (const item of roadmap) {
    if (item && item.id === targetId) { existing = item; break; }
    const sub = (item?.subTasks || []).find((st) => st && st.id === targetId);
    if (sub) { existing = sub; break; }
  }
  if (!existing) {
    throw new Error(`CRITICAL: roadmap item '${targetId}' does not exist in '${roadmapMdPath}'.`);
  }

  return upsertRoadmapItem(root, {
    id: targetId,
    title: typeof existing.title === 'string' && existing.title.trim() ? existing.title.trim() : targetId,
    status
  });
}

/**
 * Returns true if a parsed roadmap milestone or sub-task represents a shipped (`[x]`) item.
 * @param {object|null|undefined} item
 * @returns {boolean}
 */
export function isRoadmapItemShipped(item) {
  if (item === undefined || item === null) return false;
  if (typeof item !== 'object' || Array.isArray(item)) {
    throw new TypeError('CRITICAL: item must be a plain object, null, or undefined.');
  }
  return Boolean(
    item.status === 'SHIPPED'
    || item.done === true
    || Number(item.progress) === 100
    || Number(item.subProgress?.percent) === 100
    || Number(item.progressPercent) === 100
  );
}

/**
 * Reads a roadmap milestone or sub-task by ID from a specific checkout directory (e.g. a linked worktree)
 * without mutating files on disk.
 * @param {string} checkoutDir
 * @param {string} milestoneId
 * @param {Map<string, Array<object>>|null} [cache=null]
 * @returns {object|null}
 */
export function readRoadmapItemInDir(checkoutDir, milestoneId, cache = null) {
  if (typeof checkoutDir !== 'string' || !checkoutDir.trim()) {
    throw new TypeError('CRITICAL: checkoutDir must be a non-empty string.');
  }
  if (typeof milestoneId !== 'string' || !milestoneId.trim()) {
    throw new TypeError('CRITICAL: milestoneId must be a non-empty string.');
  }
  if (cache !== undefined && cache !== null && !(cache instanceof Map)) {
    throw new TypeError('CRITICAL: cache must be a Map, null, or undefined.');
  }

  const cleanDir = normalizePath(checkoutDir);
  const cleanId = milestoneId.trim();
  let items = cache ? cache.get(cleanDir) : undefined;
  if (!items) {
    const wsPath = join(cleanDir, '.solony', 'workspace.json');
    let wsCfg = {};
    if (existsSync(wsPath)) {
      const parsedWs = readJsonSafe(wsPath, null);
      if (parsedWs && typeof parsedWs === 'object' && !Array.isArray(parsedWs)) {
        wsCfg = parsedWs;
      }
    }
    const { path: rmPath } = resolveRoadmapFilePath(cleanDir, wsCfg);
    items = existsSync(rmPath)
      ? parseRoadmapMarkdown(readFileSync(rmPath, 'utf8').replace(/\0/g, ''))
      : [];
    if (cache) {
      cache.set(cleanDir, items);
    }
  }

  for (const rm of items) {
    if (rm && rm.id === cleanId) return rm;
    const sub = (rm?.subTasks || []).find((st) => st && st.id === cleanId);
    if (sub) return sub;
  }
  return null;
}
