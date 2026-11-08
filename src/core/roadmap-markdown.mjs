import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizePath } from './git-resolver.mjs';

function markToStatus(mark) {
  const m = String(mark || '').trim().toLowerCase();
  if (m === 'x') return 'SHIPPED';
  if (m === '/' || m === '-') return 'IN_PROGRESS';
  return 'PLANNED';
}

function statusToMark(status) {
  const s = String(status || '').trim().toUpperCase();
  if (s === 'SHIPPED' || s === 'COMPLETED' || s === 'DONE') return 'x';
  if (s === 'IN_PROGRESS' || s === 'ACTIVE') return '/';
  return ' ';
}

function cleanSubTaskTitle(rawLine) {
  const boldMatch = rawLine.match(/^\*\*([^*]+(?:\*[^*]+\*[^*]*)*)\*\*:\s*(.+)$/);
  if (boldMatch) {
    return {
      title: boldMatch[1].replace(/\*/g, '').trim(),
      description: boldMatch[2].trim()
    };
  }
  return {
    title: rawLine.replace(/\*\*/g, '').trim(),
    description: ''
  };
}

/**
 * Parses a Roadmap Markdown file (either `.solony/ROADMAP.md` or an existing backlog file like `backlog/topics.md`).
 * Supports two hierarchical styles:
 * - Style A (Heading Sections): `## 1. Visionary Troubadours` -> `R1`, with `- [ ] **Topic**: desc` -> `R1.1`, `R1.2`
 * - Style B (Checkbox Tree): `- [/] **[R1]** Title *(Date)*`, with indented `  - [ ] Sub-item` -> `R1.1`, `R1.2`
 * @param {string} markdown
 * @returns {Array<object>}
 */
export function parseRoadmapMarkdown(markdown) {
  if (typeof markdown !== 'string') {
    throw new TypeError('CRITICAL: markdown must be a string.');
  }

  const lines = markdown.split(/\r?\n/);
  const items = [];
  let current = null;
  let mode = null; // 'HEADINGS' | 'CHECKBOXES'
  let autoIdx = 1;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];

    // Check for `## 1. Title` or `## [R1] Title` section heading
    const headingMatch = line.match(/^##\s+(?:\[?(R?\d+)\]?[.:)]?\s+)(.+)$/i);
    if (headingMatch) {
      mode = 'HEADINGS';
      const rawNum = headingMatch[1].toUpperCase();
      const id = rawNum.startsWith('R') ? rawNum : `R${rawNum}`;
      const rawTitle = headingMatch[2].trim();
      current = {
        id,
        title: rawTitle,
        status: 'PLANNED',
        targetDate: null,
        timeframe: null,
        horizon: 'NOW',
        lineIndex: lineIdx,
        subTasks: [],
        subProgress: null
      };
      items.push(current);
      continue;
    }

    // In HEADINGS mode, top-level `- [ ]` lines belong to the current `## N.` heading as `R<N>.<M>`
    if (mode === 'HEADINGS' && current) {
      const itemMatch = line.match(/^\s*[-*]\s*\[([ xX/-])\]\s*(.+)$/);
      if (itemMatch) {
        const mark = itemMatch[1];
        const rawBody = itemMatch[2].trim();
        const subIdx = current.subTasks.length + 1;
        let subId = `${current.id}.${subIdx}`;
        let cleanBody = rawBody;

        const explicitIdMatch = rawBody.match(/^(?:\*\*\[([A-Za-z0-9._-]+)\]\*\*|\[([A-Za-z0-9._-]+)\])\s*(.+)$/);
        if (explicitIdMatch) {
          subId = explicitIdMatch[1] || explicitIdMatch[2];
          cleanBody = explicitIdMatch[3].trim();
        }

        const { title, description } = cleanSubTaskTitle(cleanBody);
        const status = markToStatus(mark);
        current.subTasks.push({
          id: subId,
          parentId: current.id,
          title,
          description,
          status,
          done: status === 'SHIPPED',
          lineIndex: lineIdx
        });
        continue;
      }
    }

    // Style B: Top-level checkbox `- [ ] **[R1]** Title *(2026-12-15 | Q4 2026)*`
    const topMatch = line.match(/^[-*]\s*\[([ xX/-])\]\s*(.+)$/);
    if (topMatch && mode !== 'HEADINGS') {
      mode = 'CHECKBOXES';
      const mark = topMatch[1];
      let body = topMatch[2].trim();
      let targetDate = null;
      let timeframe = null;

      const metaMatch = body.match(/\s*\*?\(([^)]+)\)\*?\s*$/);
      if (metaMatch) {
        const parts = metaMatch[1].split('|').map((p) => p.trim()).filter(Boolean);
        for (const part of parts) {
          if (/^\d{4}-\d{2}(-\d{2})?$/.test(part)) {
            targetDate = part;
          } else if (!timeframe) {
            timeframe = part;
          } else if (!targetDate) {
            targetDate = part;
          }
        }
        body = body.slice(0, metaMatch.index).trim();
      }

      let id = `R${autoIdx}`;
      const idMatch = body.match(/^(?:\*\*\[([A-Za-z0-9._-]+)\]\*\*|\[([A-Za-z0-9._-]+)\]|([A-Za-z0-9._-]+):)\s*(.+)$/);
      if (idMatch) {
        id = (idMatch[1] || idMatch[2] || idMatch[3]).trim();
        body = idMatch[4].trim();
      }
      autoIdx += 1;

      current = {
        id,
        title: body.replace(/^\*\*|\*\*$/g, '').trim(),
        status: markToStatus(mark),
        targetDate,
        timeframe,
        horizon: 'NOW',
        lineIndex: lineIdx,
        subTasks: [],
        subProgress: null
      };
      items.push(current);
      continue;
    }

    // Style B indented sub-checkbox: `  - [x] **[R1.1]** Sub-deliverable`
    const subMatch = line.match(/^\s{2,}[-*]\s*\[([ xX/-])\]\s*(.+)$/);
    if (subMatch && current) {
      const mark = subMatch[1];
      let rawBody = subMatch[2].trim();
      const subIdx = current.subTasks.length + 1;
      let subId = `${current.id}.${subIdx}`;

      const explicitIdMatch = rawBody.match(/^(?:\*\*\[([A-Za-z0-9._-]+)\]\*\*|\[([A-Za-z0-9._-]+)\]|([A-Za-z0-9._-]+):)\s*(.+)$/);
      if (explicitIdMatch) {
        subId = (explicitIdMatch[1] || explicitIdMatch[2] || explicitIdMatch[3]).trim();
        rawBody = explicitIdMatch[4].trim();
      }

      const { title, description } = cleanSubTaskTitle(rawBody);
      const status = markToStatus(mark);
      current.subTasks.push({
        id: subId,
        parentId: current.id,
        title,
        description,
        status,
        done: status === 'SHIPPED',
        lineIndex: lineIdx
      });
    }
  }

  for (const item of items) {
    if (item.subTasks.length > 0) {
      const doneCount = item.subTasks.filter((t) => t.done).length;
      const inProgCount = item.subTasks.filter((t) => t.status === 'IN_PROGRESS').length;
      const total = item.subTasks.length;
      item.subProgress = {
        percent: Math.round((doneCount / total) * 100),
        done: doneCount,
        total
      };
      if (mode === 'HEADINGS') {
        if (doneCount === total) item.status = 'SHIPPED';
        else if (doneCount > 0 || inProgCount > 0) item.status = 'IN_PROGRESS';
      }
    }
  }

  return items;
}

/**
 * Serializes an array of roadmap milestone objects into `.solony/ROADMAP.md` format.
 * @param {Array<object>} items
 * @param {string} workspaceName
 * @returns {string}
 */
export function serializeRoadmapMarkdown(items, workspaceName) {
  if (!Array.isArray(items)) {
    throw new TypeError('CRITICAL: items must be an Array.');
  }
  if (typeof workspaceName !== 'string' || !workspaceName.trim()) {
    throw new TypeError('CRITICAL: workspaceName must be a non-empty string.');
  }

  const header = [
    `# ${workspaceName.trim()} — Workspace Roadmap`,
    ``,
    `> Edit checkboxes directly (\`[ ]\` Planned, \`[/]\` In Progress, \`[x]\` Shipped). Indented \`- [ ]\` sub-items (\`R1.1\`, \`R1.2\`) automatically calculate milestone completion.`,
    ``
  ];

  const lines = items.map((item) => {
    const mark = statusToMark(item.status);
    const metaParts = [item.targetDate, item.timeframe].filter(Boolean);
    const metaSuffix = metaParts.length > 0 ? ` *(${metaParts.join(' | ')})*` : '';
    const mainLine = `- [${mark}] **[${item.id}]** ${item.title}${metaSuffix}`;
    const subLines = Array.isArray(item.subTasks)
      ? item.subTasks.map((st) => {
          const stMark = st.done ? 'x' : statusToMark(st.status);
          const idPrefix = st.id ? `**[${st.id}]** ` : '';
          const descSuffix = st.description ? `: ${st.description}` : '';
          return `  - [${stMark}] ${idPrefix}${st.title}${descSuffix}`;
        })
      : [];
    return [mainLine, ...subLines].join('\n');
  });

  return [...header, ...lines, ''].join('\n');
}

/**
 * Resolves the physical path to the workspace's roadmap Markdown file.
 * Supports `workspaceConfig.roadmapFile` (relative to `canonicalRoot`, e.g., `"backlog/topics.md"`),
 * defaulting to `.solony/ROADMAP.md`.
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
 * Toggles or updates a top-level (`R1`) or sub-item (`R1.1`) checkbox directly in-place
 * inside an existing Markdown file without destroying surrounding prose or formatting.
 */
export function updateRoadmapMarkdownInPlace(filePath, item, workspaceName) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new TypeError('CRITICAL: filePath must be a non-empty string.');
  }
  if (!item || typeof item !== 'object' || typeof item.id !== 'string') {
    throw new TypeError('CRITICAL: item with a valid id string is required.');
  }

  if (!existsSync(filePath)) {
    const content = serializeRoadmapMarkdown([item], workspaceName || 'Workspace');
    writeFileSync(filePath, content, 'utf8');
    return parseRoadmapMarkdown(content);
  }

  const raw = readFileSync(filePath, 'utf8');
  const parsed = parseRoadmapMarkdown(raw);
  const lines = raw.split(/\r?\n/);
  const targetId = item.id.trim();
  const newMark = statusToMark(item.status);

  // Check if targetId matches a subTask (`R1.1`, `R9.9`)
  for (const parent of parsed) {
    const sub = (parent.subTasks || []).find((s) => s.id === targetId);
    if (sub && typeof sub.lineIndex === 'number') {
      lines[sub.lineIndex] = lines[sub.lineIndex].replace(/^(\s*[-*]\s*\[)[ xX/-](\])/, `$1${newMark}$2`);
      const updatedRaw = lines.join('\n');
      writeFileSync(filePath, updatedRaw, 'utf8');
      return parseRoadmapMarkdown(updatedRaw);
    }
  }

  // Check if targetId matches a top-level milestone (`R1`)
  const top = parsed.find((p) => p.id === targetId);
  if (top && typeof top.lineIndex === 'number') {
    if (/^[-*]\s*\[[ xX/-]\]/.test(lines[top.lineIndex])) {
      lines[top.lineIndex] = lines[top.lineIndex].replace(/^([-*]\s*\[)[ xX/-](\])/, `$1${newMark}$2`);
      const updatedRaw = lines.join('\n');
      writeFileSync(filePath, updatedRaw, 'utf8');
      return parseRoadmapMarkdown(updatedRaw);
    }
  }

  // Otherwise append a new milestone
  parsed.push({
    id: targetId,
    title: item.title,
    status: item.status || 'PLANNED',
    targetDate: item.targetDate || null,
    timeframe: item.timeframe || null,
    subTasks: []
  });
  const serialized = serializeRoadmapMarkdown(parsed, workspaceName || 'Workspace');
  writeFileSync(filePath, serialized, 'utf8');
  return parseRoadmapMarkdown(serialized);
}

/**
 * Loads roadmap items from the workspace's configured `roadmapFile` (or `.solony/ROADMAP.md`).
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
    return parseRoadmapMarkdown(readFileSync(roadmapMdPath, 'utf8'));
  }

  const initialItems = Array.isArray(workspaceConfig.roadmap) ? workspaceConfig.roadmap : [];
  const mdContent = serializeRoadmapMarkdown(initialItems, workspaceConfig.name || 'Workspace');
  writeFileSync(roadmapMdPath, mdContent, 'utf8');
  return parseRoadmapMarkdown(mdContent);
}
