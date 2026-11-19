export function markToStatus(mark) {
  const m = String(mark || '').trim().toLowerCase();
  if (m === 'x' || m === 'v') return 'SHIPPED';
  if (m === '/' || m === '-' || m === '>') return 'IN_PROGRESS';
  return 'PLANNED';
}

export function statusToMark(status) {
  const s = String(status || '').trim().toUpperCase();
  if (s === 'SHIPPED' || s === 'COMPLETED' || s === 'DONE') return 'x';
  if (s === 'IN_PROGRESS' || s === 'ACTIVE') return '/';
  return ' ';
}

export function cleanSubTaskTitle(rawLine) {
  if (typeof rawLine !== 'string') {
    throw new TypeError('CRITICAL: rawLine must be a string.');
  }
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
 * Extracts an inline `[model:<tag>]` recommendation token from a roadmap line while
 * ignoring backtick-quoted inline code spans (e.g. `` `[model:...]` ``).
 *
 * @param {string} rawText
 * @returns {{ cleanText: string, recommendedModel: string|null }}
 */
export function extractInlineModelTag(rawText) {
  if (typeof rawText !== 'string') {
    throw new TypeError('CRITICAL: rawText must be a string.');
  }
  let recommendedModel = null;
  const stripped = rawText.replace(
    /(`[^`]*`)|(\[\s*model:\s*([A-Za-z0-9](?:[A-Za-z0-9._/@-]*[A-Za-z0-9])?)\s*\])/gi,
    (_full, codeSpan, _modelToken, tag) => {
      if (codeSpan !== undefined) {
        return codeSpan;
      }
      recommendedModel = tag.trim().toLowerCase();
      return '';
    }
  );
  const cleanText = stripped
    .split(/(`[^`]*`)/g)
    .map((part) => (part.startsWith('`') && part.endsWith('`') ? part : part.replace(/[ \t]{2,}/g, ' ')))
    .join('')
    .trim();
  return { cleanText, recommendedModel };
}

/**
 * Parses a Roadmap Markdown string with resilient support for:
 * - Bullet variations (`-`, `*`, `+`, `1.`)
 * - Checkbox marks (`[ ]`, `[x]`, `[X]`, `[/]`, `[-]`, `[v]`, `[V]`)
 * - Indentation (spaces, tabs)
 * - Heading-based milestones (`##`, `###`, `Phase N`, `Milestone N`)
 * - Explicit and auto-assigned milestone IDs
 * @param {string} markdown
 * @returns {Array<object>}
 */
export function parseRoadmapMarkdown(markdown) {
  if (typeof markdown !== 'string') {
    throw new TypeError('CRITICAL: markdown must be a string.');
  }

  const clean = markdown.replace(/\0/g, '');
  if (!clean.trim()) {
    return [];
  }

  const lines = clean.split(/\r?\n/);
  const items = [];
  let current = null;
  let mode = null; // 'HEADINGS' | 'CHECKBOXES'
  let autoIdx = 1;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];

    // Heading Section (## through ###### with explicit numbering or keyword)
    const headingMatch = line.match(/^#{2,6}\s+(?:(?:Milestone|Phase|Sprint|Epic)\s+)?(?:\[?(R?\d+[A-Za-z0-9._-]*)\]?[.:)-]\s+|\[(R?\d+[A-Za-z0-9._-]*)\]\s*)(.+)$/i);
    if (headingMatch && !/^\s*[-*+]/.test(line)) {
      const rawNum = (headingMatch[1] || headingMatch[2] || '').trim().toUpperCase();
      const extractedHeadingModel = extractInlineModelTag(headingMatch[3].trim());
      let rawTitle = extractedHeadingModel.cleanText;
      const recommendedModel = extractedHeadingModel.recommendedModel;
      let targetDate = null;
      let timeframe = null;

      const metaMatch = rawTitle.match(/\s*\*?\(([^)]+)\)\*?\s*$/);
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
        rawTitle = rawTitle.slice(0, metaMatch.index).trim();
      }

      const id = rawNum
        ? (rawNum.startsWith('R') ? rawNum : `R${rawNum}`)
        : `R${autoIdx}`;
      autoIdx += 1;
      mode = 'HEADINGS';

      current = {
        id,
        title: rawTitle,
        status: 'PLANNED',
        recommendedModel,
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

    // In HEADINGS mode, check for bullet items under the heading
    if (mode === 'HEADINGS' && current) {
      const itemMatch = line.match(/^\s*[-*+]\s*\[([ xXvV/-])\]\s*(.+)$/);
      if (itemMatch) {
        const mark = itemMatch[1];
        const rawBody = itemMatch[2].trim();
        const explicitIdMatch = rawBody.match(/^(?:\*\*\[([A-Za-z0-9._-]+)\]\*\*|\[([A-Za-z0-9._-]+)\]|([A-Za-z0-9._-]+):)\s*(.+)$/);
        const extractedId = explicitIdMatch ? (explicitIdMatch[1] || explicitIdMatch[2] || explicitIdMatch[3]).trim() : null;

        // If explicit ID is a top-level milestone (e.g. `R3`, `M3` without `.`) distinct from current, start new milestone
        if (extractedId && !extractedId.includes('.') && !extractedId.toLowerCase().startsWith(current.id.toLowerCase())) {
          const extractedTopModel = extractInlineModelTag(explicitIdMatch[4].trim());
          let body = extractedTopModel.cleanText;
          const recommendedModel = extractedTopModel.recommendedModel;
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

          current = {
            id: extractedId,
            title: body.replace(/^\*\*|\*\*$/g, '').trim(),
            status: markToStatus(mark),
            recommendedModel,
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

        const subIdx = current.subTasks.length + 1;
        let subId = extractedId || `${current.id}.${subIdx}`;
        const rawSubBody = explicitIdMatch ? explicitIdMatch[4].trim() : rawBody;
        const { cleanText: cleanBody, recommendedModel } = extractInlineModelTag(rawSubBody);

        const { title, description } = cleanSubTaskTitle(cleanBody);
        const status = markToStatus(mark);
        current.subTasks.push({
          id: subId,
          parentId: current.id,
          title,
          description,
          status,
          done: status === 'SHIPPED',
          recommendedModel,
          lineIndex: lineIdx
        });
        continue;
      }
    }

    // Style B Indented Sub-checkbox: `  - [x] **[R1.1]** Sub-deliverable`
    const subMatch = line.match(/^([ \t]{2,}|\t+)[-*+]\s*\[([ xXvV/-])\]\s*(.+)$/);
    if (subMatch && current && mode !== 'HEADINGS') {
      const mark = subMatch[2];
      let rawBody = subMatch[3].trim();
      const subIdx = current.subTasks.length + 1;
      let subId = `${current.id}.${subIdx}`;

      const explicitIdMatch = rawBody.match(/^(?:\*\*\[([A-Za-z0-9._-]+)\]\*\*|\[([A-Za-z0-9._-]+)\]|([A-Za-z0-9._-]+):)\s*(.+)$/);
      if (explicitIdMatch) {
        subId = (explicitIdMatch[1] || explicitIdMatch[2] || explicitIdMatch[3]).trim();
        rawBody = explicitIdMatch[4].trim();
      }

      const { cleanText: cleanSubBody, recommendedModel } = extractInlineModelTag(rawBody);
      const { title, description } = cleanSubTaskTitle(cleanSubBody);
      const status = markToStatus(mark);
      current.subTasks.push({
        id: subId,
        parentId: current.id,
        title,
        description,
        status,
        done: status === 'SHIPPED',
        recommendedModel,
        lineIndex: lineIdx
      });
      continue;
    }

    // Style B Top-level Checkbox: `- [ ] **[R1]** Title *(2026-12-15 | Q4 2026)*`
    const topMatch = line.match(/^([ \t]{0,1})[-*+]\s*\[([ xXvV/-])\]\s*(.+)$/);
    if (topMatch && mode !== 'HEADINGS') {
      mode = 'CHECKBOXES';
      const mark = topMatch[2];
      const extractedCheckboxModel = extractInlineModelTag(topMatch[3].trim());
      let body = extractedCheckboxModel.cleanText;
      const recommendedModel = extractedCheckboxModel.recommendedModel;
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
        recommendedModel,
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
      if (doneCount === total) {
        item.status = 'SHIPPED';
      } else if (doneCount > 0 || inProgCount > 0) {
        if (item.status === 'PLANNED') {
          item.status = 'IN_PROGRESS';
        }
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
    const parsedTitleModel = extractInlineModelTag(String(item.title || ''));
    const effectiveModel = (typeof item.recommendedModel === 'string' && item.recommendedModel.trim())
      ? item.recommendedModel.trim().toLowerCase()
      : parsedTitleModel.recommendedModel;
    const modelSuffix = effectiveModel ? ` [model:${effectiveModel}]` : '';
    const metaParts = [item.targetDate, item.timeframe].filter(Boolean);
    const metaSuffix = metaParts.length > 0 ? ` *(${metaParts.join(' | ')})*` : '';
    const mainLine = `- [${mark}] **[${item.id}]** ${parsedTitleModel.cleanText}${modelSuffix}${metaSuffix}`;
    const subLines = Array.isArray(item.subTasks)
      ? item.subTasks.map((st) => {
          const stMark = st.done ? 'x' : statusToMark(st.status);
          const idPrefix = st.id ? `**[${st.id}]** ` : '';
          const rawSubText = `${st.title || ''}${st.description ? `: ${st.description}` : ''}`;
          const parsedSubModel = extractInlineModelTag(rawSubText);
          const effectiveSubModel = (typeof st.recommendedModel === 'string' && st.recommendedModel.trim())
            ? st.recommendedModel.trim().toLowerCase()
            : parsedSubModel.recommendedModel;
          const stModelSuffix = effectiveSubModel ? ` [model:${effectiveSubModel}]` : '';
          return `  - [${stMark}] ${idPrefix}${parsedSubModel.cleanText}${stModelSuffix}`;
        })
      : [];
    return [mainLine, ...subLines].join('\n');
  });

  return [...header, ...lines, ''].join('\n');
}
