import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/reconciler.js';

const {
  formatWorkspaceWorkerBadge,
  renderProgramWorkspaceSection,
  renderClusterCard,
  renderSessionCard
} = globalThis.SolonyCards;

const { reconcileProgramPortfolioBoard } = globalThis.SolonyReconciler;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKTREE_ROOT = path.resolve(HERE, '..');

test('formatWorkspaceWorkerBadge (R14 / #38) - Happy Path: formats quiet worker counts without atomic jargon', () => {
  assert.equal(formatWorkspaceWorkerBadge(0, 0), 'Idle');
  assert.equal(formatWorkspaceWorkerBadge(0, 1), '1 worker');
  assert.equal(formatWorkspaceWorkerBadge(1, 0), '1 worker');
  assert.equal(formatWorkspaceWorkerBadge(0, 2), '2 workers');
  assert.equal(formatWorkspaceWorkerBadge(1, 2), '3 workers');
  assert.equal(formatWorkspaceWorkerBadge(2, 3), '5 workers');

  for (const [clusters, atomics] of [[0, 0], [0, 1], [1, 0], [1, 2], [3, 4]]) {
    assert.doesNotMatch(formatWorkspaceWorkerBadge(clusters, atomics), /\batomic\b/i);
  }
});

test('formatWorkspaceWorkerBadge (R14 / #38) - Failure Paths 1 & 2: rejects negative, fractional, NaN, and non-integer inputs', () => {
  assert.throws(() => formatWorkspaceWorkerBadge(-1, 0), {
    name: 'TypeError',
    message: /CRITICAL: clusterCount must be a non-negative integer\./
  });
  assert.throws(() => formatWorkspaceWorkerBadge(1.5, 0), {
    name: 'TypeError',
    message: /CRITICAL: clusterCount must be a non-negative integer\./
  });
  assert.throws(() => formatWorkspaceWorkerBadge('1', 0), {
    name: 'TypeError',
    message: /CRITICAL: clusterCount must be a non-negative integer\./
  });
  assert.throws(() => formatWorkspaceWorkerBadge(0, -2), {
    name: 'TypeError',
    message: /CRITICAL: atomicCount must be a non-negative integer\./
  });
  assert.throws(() => formatWorkspaceWorkerBadge(0, Number.NaN), {
    name: 'TypeError',
    message: /CRITICAL: atomicCount must be a non-negative integer\./
  });
  assert.throws(() => formatWorkspaceWorkerBadge(0, null), {
    name: 'TypeError',
    message: /CRITICAL: atomicCount must be a non-negative integer\./
  });
});

test('renderProgramWorkspaceSection (R14 / #38) - Happy Path: removes milestone chip, renders quiet unboxed worker count, and keeps child card roadmap tooltips', () => {
  const longRoadmap = Array.from({ length: 10 }, (_, idx) => ({
    id: `R${idx + 1}`,
    title: idx === 0 ? 'Singer-Songwriters Long Milestone Title' : `Milestone ${idx + 1}`,
    status: idx === 0 ? 'IN_PROGRESS' : 'PLANNED',
    subTasks: []
  }));

  const activeHtml = renderProgramWorkspaceSection({
    workspaceId: 'ws-music',
    name: 'Music Studio',
    path: 'C:/Users/lukas/Documents/Projects/music-studio',
    priority: 'P0',
    reachable: true,
    board: {
      canonicalRoot: 'C:/Users/lukas/Documents/Projects/music-studio',
      workspace: {
        workspaceId: 'ws-music',
        name: 'Music Studio',
        roadmap: longRoadmap,
        issues: [{ number: 38, title: 'Declutter headers', state: 'OPEN', type: 'bug' }]
      },
      clusters: [
        { clusterId: 'c-1', title: 'Audio Cluster', roadmapItemId: 'R1', progress: { percent: 40 }, sessions: [] }
      ],
      atomicProjects: [
        {
          conversationId: 's-1',
          title: '[R1][#38] Build mixer',
          roadmapItemId: 'R1',
          issue: '#38',
          isWorking: true,
          progress: { percent: 50 },
          git: { branch: 'feat/r1-mixer', uncommittedFiles: 0, aheadCount: 1, isMerged: false }
        }
      ]
    }
  });

  const headerEnd = activeHtml.indexOf('<div id="program-ws-grid-');
  assert.ok(headerEnd > 0, 'Expected workspace grid container');
  const headerSlice = activeHtml.slice(0, headerEnd);

  // Header must omit milestone summary chip and boxed worker count pill
  assert.doesNotMatch(headerSlice, /data-program-ws-milestone/);
  assert.doesNotMatch(headerSlice, /Singer-Songwriters/);
  assert.doesNotMatch(headerSlice, /\(\+8 more\)/);
  assert.doesNotMatch(headerSlice, /\batomic\b/i);
  assert.doesNotMatch(headerSlice, /class="inline-pill[^"]*"[^>]*data-program-ws-counts/);
  assert.match(
    headerSlice,
    /<span class="program-ws-count" data-program-ws-counts="ws-music" title="2 active workers \(1 cluster, 1 session\)">2 workers<\/span>/
  );
  assert.match(headerSlice, /class="program-ws-path" title="C:\/Users\/lukas\/Documents\/Projects\/music-studio"><code>\.\.\.\/Projects\/music-studio<\/code>/);

  // Child cards inside the grid still receive workspace roadmap metadata
  const gridSlice = activeHtml.slice(headerEnd);
  assert.match(gridSlice, /title="Milestone R1: Singer-Songwriters Long Milestone Title"/);

  // Idle workspace renders muted unboxed Idle indicator
  const idleHtml = renderProgramWorkspaceSection({
    workspaceId: 'ws-idle',
    name: 'Idle Workspace',
    path: 'C:/projects/idle',
    priority: 'P1',
    reachable: true,
    board: {
      canonicalRoot: 'C:/projects/idle',
      workspace: {
        workspaceId: 'ws-idle',
        name: 'Idle Workspace',
        roadmap: [{ id: 'R1', title: 'Done', status: 'SHIPPED' }]
      },
      clusters: [],
      atomicProjects: []
    }
  });
  assert.doesNotMatch(idleHtml, /data-program-ws-milestone/);
  assert.doesNotMatch(idleHtml, /class="inline-pill/);
  assert.match(
    idleHtml,
    /<span class="program-ws-count is-idle" data-program-ws-counts="ws-idle" title="No active workers">Idle<\/span>/
  );

  // Unreachable workspace keeps warning pill intact
  const unreachableHtml = renderProgramWorkspaceSection({
    workspaceId: 'ws-missing',
    name: 'Missing Workspace',
    path: 'C:/projects/missing',
    priority: 'P2',
    reachable: false,
    board: null
  });
  assert.match(unreachableHtml, /⚠️ Unreachable/);
  assert.match(unreachableHtml, /data-program-ws-section="ws-missing"/);
});

test('renderProgramWorkspaceSection (R14 / #38) - Failure Paths 1 & 2: rejects invalid wsEntry or viewOpts', () => {
  assert.throws(() => renderProgramWorkspaceSection(null), {
    name: 'TypeError',
    message: /CRITICAL: wsEntry must be a non-null plain object\./
  });
  assert.throws(() => renderProgramWorkspaceSection([]), {
    name: 'TypeError',
    message: /CRITICAL: wsEntry must be a non-null plain object\./
  });
  assert.throws(() => renderProgramWorkspaceSection({ workspaceId: 'ws-1' }, null), {
    name: 'TypeError',
    message: /CRITICAL: viewOpts must be a non-null plain object\./
  });
  assert.throws(() => renderProgramWorkspaceSection({ workspaceId: 'ws-1' }, []), {
    name: 'TypeError',
    message: /CRITICAL: viewOpts must be a non-null plain object\./
  });
});

test('Program Portfolio Header CSS (R14 / #38) - enforces single-line row, unboxed quiet count, and path ellipsis', () => {
  const css = fs.readFileSync(path.join(WORKTREE_ROOT, 'sidecars/solony-panel/ui/styles.css'), 'utf8');

  const titleRowRule = css.match(/\.program-ws-title-row\s*\{[^}]*\}/);
  assert.ok(titleRowRule, '.program-ws-title-row rule must exist');
  assert.match(titleRowRule[0], /flex-wrap:\s*nowrap;/);
  assert.doesNotMatch(titleRowRule[0], /flex-wrap:\s*wrap;/);

  const countRule = css.match(/\.program-ws-count\s*\{[^}]*\}/);
  assert.ok(countRule, '.program-ws-count rule must exist');
  assert.match(countRule[0], /color:\s*var\(--text-muted\);/);
  assert.match(countRule[0], /white-space:\s*nowrap;/);
  assert.doesNotMatch(countRule[0], /border\s*:/);
  assert.doesNotMatch(countRule[0], /background\s*:/);

  const idleCountRule = css.match(/\.program-ws-count\.is-idle\s*\{[^}]*\}/);
  assert.ok(idleCountRule, '.program-ws-count.is-idle rule must exist');
  assert.match(idleCountRule[0], /opacity:\s*0\.72;/);

  const pathRule = css.match(/\.program-ws-path\s*\{[^}]*\}/);
  assert.ok(pathRule, '.program-ws-path rule must exist');
  assert.match(pathRule[0], /min-width:\s*0;/);
  assert.match(pathRule[0], /overflow:\s*hidden;/);
  assert.match(pathRule[0], /text-overflow:\s*ellipsis;/);
  assert.match(pathRule[0], /white-space:\s*nowrap;/);
});

test('reconcileProgramPortfolioBoard (R14 / #38) - syncs [data-program-ws-counts] and .is-working in-place during polling', () => {
  const makeNode = (tagName = 'div', attrsObj = {}) => {
    const attrs = new Map(Object.entries(attrsObj));
    const classSet = new Set(String(attrsObj.class || '').split(/\s+/).filter(Boolean));
    const children = [];
    const el = {
      tagName: tagName.toUpperCase(),
      children,
      attributes: Array.from(attrs.entries()).map(([k, v]) => ({ name: k, value: v })),
      className: attrsObj.class || '',
      innerHTML: '',
      textContent: '',
      classList: {
        contains: (cls) => classSet.has(cls),
        add: (cls) => {
          classSet.add(cls);
          el.className = Array.from(classSet).join(' ');
        },
        remove: (cls) => {
          classSet.delete(cls);
          el.className = Array.from(classSet).join(' ');
        },
        toggle: (cls, force) => {
          if (force === undefined) {
            if (classSet.has(cls)) classSet.delete(cls);
            else classSet.add(cls);
          } else if (force) {
            classSet.add(cls);
          } else {
            classSet.delete(cls);
          }
          el.className = Array.from(classSet).join(' ');
          return classSet.has(cls);
        }
      },
      getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
      setAttribute: (name, val) => {
        attrs.set(name, String(val));
        if (name === 'class') {
          classSet.clear();
          String(val).split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
          el.className = String(val);
        }
        el.attributes = Array.from(attrs.entries()).map(([k, v]) => ({ name: k, value: v }));
      },
      removeAttribute: (name) => {
        attrs.delete(name);
        el.attributes = Array.from(attrs.entries()).map(([k, v]) => ({ name: k, value: v }));
      },
      appendChild: (c) => { children.push(c); return c; },
      removeChild: (c) => { const idx = children.indexOf(c); if (idx !== -1) children.splice(idx, 1); return c; },
      insertBefore: (c, ref) => {
        const i = children.indexOf(c); if (i !== -1) children.splice(i, 1);
        const r = ref ? children.indexOf(ref) : -1;
        if (r === -1) children.push(c); else children.splice(r, 0, c);
        return c;
      }
    };
    el.ownerDocument = {
      createElement: (tag) => {
        const wrapper = makeNode(tag);
        Object.defineProperty(wrapper, 'innerHTML', {
          set: (html) => {
            const trimmed = html.trim();
            const openMatch = trimmed.match(/^<([a-z0-9-]+)([^>]*)>([\s\S]*)<\/\1>$/i);
            if (openMatch) {
              const attrObj = {};
              const attrRe = /([a-z0-9_-]+)="([^"]*)"/gi;
              let m;
              while ((m = attrRe.exec(openMatch[2])) !== null) attrObj[m[1]] = m[2];
              const child = makeNode(openMatch[1], attrObj);
              child.innerHTML = openMatch[3];
              child.ownerDocument = el.ownerDocument;
              wrapper.firstElementChild = child;
            }
          }
        });
        return wrapper;
      }
    };
    return el;
  };

  const countsSpan = makeNode('span', {
    class: 'program-ws-count',
    'data-program-ws-counts': 'ws-1',
    title: '1 active worker'
  });
  countsSpan.textContent = '1 worker';

  const sec1 = makeNode('section', {
    class: 'program-ws-section',
    'data-program-ws-section': 'ws-1',
    'data-is-idle': 'false'
  });
  sec1.querySelector = (sel) => (sel === '[data-program-ws-counts]' ? countsSpan : null);

  const listEl = makeNode('div', { id: 'program-workspaces-list' });
  listEl.appendChild(sec1);

  const grid1 = makeNode('div', { id: 'program-ws-grid-ws-1' });
  const existingCard = makeNode('div', { 'data-session-id': 'a1', class: 'session-card' });
  existingCard.ownerDocument = grid1.ownerDocument;
  grid1.appendChild(existingCard);

  const titleEl = { textContent: '1 Workspace • 1 Active Worker' };
  const doc = {
    getElementById: (id) => {
      if (id === 'program-workspaces-list') return listEl;
      if (id === 'program-ws-grid-ws-1') return grid1;
      if (id === 'program-portfolio-title') return titleEl;
      return null;
    }
  };

  const state = {
    mode: 'PROGRAM',
    workspaces: [
      {
        workspaceId: 'ws-1',
        reachable: true,
        board: {
          workspace: { workspaceId: 'ws-1', roadmap: [] },
          clusters: [],
          atomicProjects: [
            { conversationId: 'a1', title: 'Worker 1', isWorking: true },
            { conversationId: 'a2', title: 'Worker 2', isWorking: false }
          ]
        }
      }
    ]
  };

  const renderers = { renderClusterCard, renderSessionCard };
  const reconciled = reconcileProgramPortfolioBoard(doc, state, renderers);
  assert.equal(reconciled, true);
  assert.equal(countsSpan.textContent, '2 workers');
  assert.equal(countsSpan.getAttribute('title'), '2 active workers');
  assert.equal(sec1.classList.contains('is-working'), true);
  assert.equal(titleEl.textContent, '1 Workspace • 2 Active Workers');
});
