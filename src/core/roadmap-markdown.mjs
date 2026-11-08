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

/**
 * Parses `.solony/ROADMAP.md` content into structured milestone items, including
 * top-level `- [ ]` / `- [/]` / `- [x]` checkboxes and indented sub-task checkboxes.
 * @param {string} markdown
 * @returns {Array<{ id: string, title: string, status: string, targetDate: string | null, timeframe: string | null, subTasks: Array<{ title: string, done: boolean }>, subProgress: { percent: number, done: number, total: number } | null }>}
 */
export function parseRoadmapMarkdown(markdown) {
  if (typeof markdown !== 'string') {
    throw new TypeError('CRITICAL: markdown must be a string.');
  }

  const lines = markdown.split(/\r?\n/);
  const items = [];
  let current = null;
  let autoIdx = 1;

  for (const line of lines) {
    // Top-level checkbox: `- [ ] **[R1]** Title *(2026-12-15 | Q4 2026)*` or `- [ ] R1: Title`
    const topMatch = line.match(/^[-*]\s*\[([ xX/-])\]\s*(.+)$/);
    if (topMatch) {
      const mark = topMatch[1];
      let body = topMatch[2].trim();
      let targetDate = null;
      let timeframe = null;

      // Extract trailing metadata `*(2026-12-15 | Q4 2026)*` or `(2026-12-15)`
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

      // Extract `[R1]` or `**[R1]**` or `R1:`
      let id = `R${autoIdx}`;
      const idMatch = body.match(/^(?:\*\*\[([A-Za-z0-9_-]+)\]\*\*|\[([A-Za-z0-9_-]+)\]|([A-Za-z0-9_-]+):)\s*(.+)$/);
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
        subTasks: [],
        subProgress: null
      };
      items.push(current);
      continue;
    }

    // Indented sub-checkbox under current milestone: `  - [x] Sub-deliverable`
    const subMatch = line.match(/^\s{2,}[-*]\s*\[([ xX/-])\]\s*(.+)$/);
    if (subMatch && current) {
      const isDone = subMatch[1].toLowerCase() === 'x';
      current.subTasks.push({
        title: subMatch[2].trim(),
        done: isDone
      });
      const doneCount = current.subTasks.filter((t) => t.done).length;
      const total = current.subTasks.length;
      current.subProgress = {
        percent: Math.round((doneCount / total) * 100),
        done: doneCount,
        total
      };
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
    `> Edit checkboxes directly (\`[ ]\` Planned, \`[/]\` In Progress, \`[x]\` Shipped). Indented \`- [ ]\` sub-items automatically calculate milestone completion.`,
    ``
  ];

  const lines = items.map((item) => {
    const mark = statusToMark(item.status);
    const metaParts = [item.targetDate, item.timeframe].filter(Boolean);
    const metaSuffix = metaParts.length > 0 ? ` *(${metaParts.join(' | ')})*` : '';
    const mainLine = `- [${mark}] **[${item.id}]** ${item.title}${metaSuffix}`;
    const subLines = Array.isArray(item.subTasks)
      ? item.subTasks.map((st) => `  - [${st.done ? 'x' : ' '}] ${st.title}`)
      : [];
    return [mainLine, ...subLines].join('\n');
  });

  return [...header, ...lines, ''].join('\n');
}

/**
 * Loads roadmap items from `<canonicalRoot>/.solony/ROADMAP.md`.
 * If `ROADMAP.md` does not exist yet, auto-migrates any items in `workspace.json` to `.solony/ROADMAP.md`.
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
  const solonyDir = join(root, '.solony');
  mkdirSync(solonyDir, { recursive: true });
  const roadmapMdPath = join(solonyDir, 'ROADMAP.md');

  if (existsSync(roadmapMdPath)) {
    return parseRoadmapMarkdown(readFileSync(roadmapMdPath, 'utf8'));
  }

  const initialItems = Array.isArray(workspaceConfig.roadmap) ? workspaceConfig.roadmap : [];
  const mdContent = serializeRoadmapMarkdown(initialItems, workspaceConfig.name || 'Workspace');
  writeFileSync(roadmapMdPath, mdContent, 'utf8');
  return parseRoadmapMarkdown(mdContent);
}
