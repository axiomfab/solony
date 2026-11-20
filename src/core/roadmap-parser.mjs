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
 * Allowed syntax for inline `[wave:<N>]` identifiers (e.g., `1`, `2`, `10`, `1a`, `2.1`).
 */
export const WAVE_VALUE_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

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
 * Extracts an inline `[wave:<N>]` tag from a roadmap line while ignoring
 * backtick-quoted inline code spans (e.g. `` `[wave:N]` ``).
 *
 * @param {string} rawText
 * @returns {{ cleanText: string, wave: string|null }}
 */
export function extractInlineWaveTag(rawText) {
  if (typeof rawText !== 'string') {
    throw new TypeError('CRITICAL: rawText must be a string.');
  }
  let wave = null;
  const stripped = rawText.replace(
    /(`[^`]*`)|(\[\s*wave:\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*\])/gi,
    (_full, codeSpan, _waveToken, tag) => {
      if (codeSpan !== undefined) {
        return codeSpan;
      }
      wave = tag.trim();
      return '';
    }
  );
  const cleanText = stripped
    .split(/(`[^`]*`)/g)
    .map((part) => (part.startsWith('`') && part.endsWith('`') ? part : part.replace(/[ \t]{2,}/g, ' ')))
    .join('')
    .trim();
  return { cleanText, wave };
}

function extractInlineRoadmapTags(rawText) {
  const modelPass = extractInlineModelTag(rawText);
  const wavePass = extractInlineWaveTag(modelPass.cleanText);
  return {
    cleanText: wavePass.cleanText,
    recommendedModel: modelPass.recommendedModel,
    wave: wavePass.wave
  };
}

function normalizeWaveForCompare(rawWave, paramName) {
  if (rawWave === null || rawWave === undefined) {
    return null;
  }
  if (typeof rawWave === 'number') {
    if (!Number.isFinite(rawWave)) {
      throw new TypeError(`CRITICAL: ${paramName} must be a string, finite number, null, or undefined.`);
    }
    return String(rawWave);
  }
  if (typeof rawWave !== 'string') {
    throw new TypeError(`CRITICAL: ${paramName} must be a string, finite number, null, or undefined.`);
  }
  const trimmed = rawWave.trim();
  return trimmed ? trimmed : null;
}

function tokenizeWaveSegment(seg) {
  const parts = [];
  const re = /(\d+)|([^\d]+)/g;
  let m;
  while ((m = re.exec(seg)) !== null) {
    if (m[1] !== undefined) {
      parts.push({ isNum: true, num: Number.parseInt(m[1], 10) });
    } else {
      parts.push({ isNum: false, str: m[2].toLowerCase() });
    }
  }
  return parts;
}

/**
 * Natural comparator for roadmap `wave` values (`1 < 1a < 1b < 2 < 2.1 < 2.10 < 10`),
 * ordering waved items before un-waved (`null` / `undefined` / `''`) items.
 *
 * @param {string|number|null|undefined} waveA
 * @param {string|number|null|undefined} waveB
 * @returns {number} Negative if `waveA < waveB`, positive if `waveA > waveB`, `0` if equal.
 */
export function compareWaveValues(waveA, waveB) {
  const normA = normalizeWaveForCompare(waveA, 'waveA');
  const normB = normalizeWaveForCompare(waveB, 'waveB');
  if (normA === null && normB === null) return 0;
  if (normA === null) return 1;
  if (normB === null) return -1;

  const segsA = normA.split(/[._-]+/).filter(Boolean).map(tokenizeWaveSegment);
  const segsB = normB.split(/[._-]+/).filter(Boolean).map(tokenizeWaveSegment);
  const maxSegs = Math.max(segsA.length, segsB.length);

  for (let s = 0; s < maxSegs; s += 1) {
    if (s >= segsA.length) return -1;
    if (s >= segsB.length) return 1;
    const chunksA = segsA[s];
    const chunksB = segsB[s];
    const maxChunks = Math.max(chunksA.length, chunksB.length);
    for (let c = 0; c < maxChunks; c += 1) {
      if (c >= chunksA.length) return -1;
      if (c >= chunksB.length) return 1;
      const ca = chunksA[c];
      const cb = chunksB[c];
      if (ca.isNum && cb.isNum) {
        if (ca.num !== cb.num) return ca.num - cb.num;
      } else if (ca.isNum !== cb.isNum) {
        return ca.isNum ? -1 : 1;
      } else if (ca.str !== cb.str) {
        return ca.str < cb.str ? -1 : 1;
      }
    }
  }
  return 0;
}

/**
 * Returns a new shallow-copied array of roadmap items sorted naturally by `wave`
 * (`1 < 1a < 1b < 2 < 2.1 < 10`, with un-waved items ordered cleanly at the end),
 * preserving relative original order on ties.
 *
 * @param {Array<object>} items
 * @returns {Array<object>}
 */
export function sortRoadmapItemsByWave(items) {
  if (!Array.isArray(items)) {
    throw new TypeError('CRITICAL: items must be an Array.');
  }
  for (let i = 0; i < items.length; i += 1) {
    const entry = items[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError(`CRITICAL: items[${i}] must be a non-null plain object.`);
    }
  }
  return [...items].sort((a, b) => compareWaveValues(a.wave, b.wave));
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
      const extractedHeadingTags = extractInlineRoadmapTags(headingMatch[3].trim());
      let rawTitle = extractedHeadingTags.cleanText;
      const recommendedModel = extractedHeadingTags.recommendedModel;
      const wave = extractedHeadingTags.wave;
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
        wave,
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
          const extractedTopTags = extractInlineRoadmapTags(explicitIdMatch[4].trim());
          let body = extractedTopTags.cleanText;
          const recommendedModel = extractedTopTags.recommendedModel;
          const wave = extractedTopTags.wave;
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
            wave,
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
        const { cleanText: cleanBody, recommendedModel, wave } = extractInlineRoadmapTags(rawSubBody);

        const { title, description } = cleanSubTaskTitle(cleanBody);
        const status = markToStatus(mark);
        current.subTasks.push({
          id: subId,
          parentId: current.id,
          title,
          description,
          status,
          done: status === 'SHIPPED',
          wave,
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

      const { cleanText: cleanSubBody, recommendedModel, wave } = extractInlineRoadmapTags(rawBody);
      const { title, description } = cleanSubTaskTitle(cleanSubBody);
      const status = markToStatus(mark);
      current.subTasks.push({
        id: subId,
        parentId: current.id,
        title,
        description,
        status,
        done: status === 'SHIPPED',
        wave,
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
      const extractedCheckboxTags = extractInlineRoadmapTags(topMatch[3].trim());
      let body = extractedCheckboxTags.cleanText;
      const recommendedModel = extractedCheckboxTags.recommendedModel;
      const wave = extractedCheckboxTags.wave;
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
        wave,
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
    const parsedTitleTags = extractInlineRoadmapTags(String(item.title || ''));
    const explicitWave = item.wave !== undefined && item.wave !== null ? String(item.wave).trim() : '';
    const effectiveWave = explicitWave || parsedTitleTags.wave;
    const waveSuffix = effectiveWave ? ` [wave:${effectiveWave}]` : '';
    const effectiveModel = (typeof item.recommendedModel === 'string' && item.recommendedModel.trim())
      ? item.recommendedModel.trim().toLowerCase()
      : parsedTitleTags.recommendedModel;
    const modelSuffix = effectiveModel ? ` [model:${effectiveModel}]` : '';
    const metaParts = [item.targetDate, item.timeframe].filter(Boolean);
    const metaSuffix = metaParts.length > 0 ? ` *(${metaParts.join(' | ')})*` : '';
    const mainLine = `- [${mark}] **[${item.id}]** ${parsedTitleTags.cleanText}${waveSuffix}${modelSuffix}${metaSuffix}`;
    const subLines = Array.isArray(item.subTasks)
      ? item.subTasks.map((st) => {
          const stMark = st.done ? 'x' : statusToMark(st.status);
          const idPrefix = st.id ? `**[${st.id}]** ` : '';
          const rawSubText = `${st.title || ''}${st.description ? `: ${st.description}` : ''}`;
          const parsedSubTags = extractInlineRoadmapTags(rawSubText);
          const explicitSubWave = st.wave !== undefined && st.wave !== null ? String(st.wave).trim() : '';
          const effectiveSubWave = explicitSubWave || parsedSubTags.wave;
          const stWaveSuffix = effectiveSubWave ? ` [wave:${effectiveSubWave}]` : '';
          const effectiveSubModel = (typeof st.recommendedModel === 'string' && st.recommendedModel.trim())
            ? st.recommendedModel.trim().toLowerCase()
            : parsedSubTags.recommendedModel;
          const stModelSuffix = effectiveSubModel ? ` [model:${effectiveSubModel}]` : '';
          return `  - [${stMark}] ${idPrefix}${parsedSubTags.cleanText}${stWaveSuffix}${stModelSuffix}`;
        })
      : [];
    return [mainLine, ...subLines].join('\n');
  });

  return [...header, ...lines, ''].join('\n');
}
