import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/cards.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import '../sidecars/solony-panel/ui/reconciler.js';

const { reconcileCardGrid, reconcileWorkersBoard, reconcileProgramPortfolioBoard, reconcileIssuesPanel } = globalThis.SolonyReconciler;

// Lightweight mock element builder for node testing
function createMockElement(tagName = 'div', attributes = {}) {
  const attrs = new Map(Object.entries(attributes));
  const children = [];
  const el = {
    tagName: tagName.toUpperCase(),
    children,
    attributes: [],
    className: attributes.class || '',
    innerHTML: '',
    getAttribute: (name) => attrs.get(name) || null,
    setAttribute: (name, val) => {
      attrs.set(name, String(val));
      el.attributes = Array.from(attrs.entries()).map(([k, v]) => ({ name: k, value: v }));
    },
    appendChild: (child) => {
      children.push(child);
      child.parentElement = el;
      return child;
    },
    removeChild: (child) => {
      const idx = children.indexOf(child);
      if (idx !== -1) children.splice(idx, 1);
      child.parentElement = null;
      return child;
    },
    insertBefore: (newChild, refChild) => {
      const existingIdx = children.indexOf(newChild);
      if (existingIdx !== -1) children.splice(existingIdx, 1);
      if (!refChild) {
        children.push(newChild);
      } else {
        const refIdx = children.indexOf(refChild);
        if (refIdx === -1) children.push(newChild);
        else children.splice(refIdx, 0, newChild);
      }
      newChild.parentElement = el;
      return newChild;
    }
  };
  el.ownerDocument = {
    createElement: (tag) => {
      const created = createMockElement(tag);
      let parsedChild = null;
      Object.defineProperty(created, 'innerHTML', {
        set: (html) => {
          const match = html.match(/<([a-z0-9-]+)([^>]*)>(.*)<\/\1>/is);
          if (match) {
            const parsedTag = match[1];
            const attrStr = match[2];
            const content = match[3];
            const attrObj = {};
            const attrRegex = /([a-z0-9_-]+)="([^"]*)"/gi;
            let m;
            while ((m = attrRegex.exec(attrStr)) !== null) {
              attrObj[m[1]] = m[2];
            }
            parsedChild = createMockElement(parsedTag, attrObj);
            parsedChild.innerHTML = content;
            parsedChild.ownerDocument = el.ownerDocument;
            created.firstElementChild = parsedChild;
          }
        },
        get: () => parsedChild ? `<${parsedChild.tagName.toLowerCase()}>${parsedChild.innerHTML}</${parsedChild.tagName.toLowerCase()}>` : ''
      });
      return created;
    }
  };
  el.attributes = Array.from(attrs.entries()).map(([k, v]) => ({ name: k, value: v }));
  return el;
}

test('reconcileCardGrid - Happy Path: updates card content in-place without removing DOM node, adds new, removes stale', () => {
  const grid = createMockElement('div');
  const card1 = createMockElement('div', { 'data-session-id': 's1', class: 'project-card' });
  card1.innerHTML = 'Initial Content 1';
  card1.ownerDocument = grid.ownerDocument;
  grid.appendChild(card1);

  const card2 = createMockElement('div', { 'data-session-id': 's2', class: 'project-card' });
  card2.innerHTML = 'Initial Content 2';
  card2.ownerDocument = grid.ownerDocument;
  grid.appendChild(card2);

  const items = [
    { id: 's1', title: 'Updated Content 1' },
    { id: 's3', title: 'Brand New Card 3' }
  ];

  reconcileCardGrid(
    grid,
    items,
    (item) => `<div data-session-id="${item.id}" class="project-card">${item.title}</div>`,
    (item) => item.id
  );

  // Card 1 retained its DOM instance
  assert.equal(grid.children.length, 2);
  assert.equal(grid.children[0], card1);
  assert.equal(card1.innerHTML, 'Updated Content 1');

  // Card 2 was removed as stale
  assert.equal(grid.children.some((c) => c === card2), false);

  // Card 3 was inserted
  assert.equal(grid.children[1].getAttribute('data-session-id'), 's3');
  assert.equal(grid.children[1].innerHTML, 'Brand New Card 3');
});

test('reconcileCardGrid - Failure Path 1 & 2: invalid grid element or items throw TypeError', () => {
  assert.throws(() => reconcileCardGrid(null, [], () => '', () => ''), {
    name: 'TypeError',
    message: /CRITICAL: gridElement must be a valid DOM element\./
  });
  assert.throws(() => reconcileCardGrid(createMockElement('div'), 'not_an_array', () => '', () => ''), {
    name: 'TypeError',
    message: /CRITICAL: items must be an Array\./
  });
  assert.throws(() => reconcileCardGrid(createMockElement('div'), [], null, () => ''), {
    name: 'TypeError',
    message: /CRITICAL: renderCardHtmlFn and getIdFn must be functions\./
  });
});

test('reconcileWorkersBoard - Happy Path: reconciles active and scratch grids and updates scratch title count when present', () => {
  const activeGrid = createMockElement('div', { id: 'active-board-grid' });
  const scratchGrid = createMockElement('div', { id: 'scratch-tray-grid' });
  const scratchTitle = { textContent: 'Scratch Tray (3)' };
  const mockDoc = {
    getElementById: (id) => {
      if (id === 'active-board-grid') return activeGrid;
      if (id === 'scratch-tray-grid') return scratchGrid;
      if (id === 'scratch-tray-title') return scratchTitle;
      return null;
    }
  };

  const state = {
    atomicProjects: [
      { conversationId: 'a1', title: 'Atomic 1' },
      { conversationId: 'a2', title: 'Atomic 2' }
    ],
    scratchSessions: [{ conversationId: 's1', title: 'Scratch 1' }]
  };

  const renderers = {
    renderSessionCard: (s) => `<div data-session-id="${s.conversationId}" class="session-card">${s.title}</div>`
  };

  const result = reconcileWorkersBoard(mockDoc, state, renderers);
  assert.equal(result, true);
  assert.equal(activeGrid.children.length, 2);
  assert.equal(activeGrid.children[0].getAttribute('data-session-id'), 'a1');
  assert.equal(activeGrid.children[1].getAttribute('data-session-id'), 'a2');
  assert.equal(scratchGrid.children.length, 1);
  assert.equal(scratchGrid.children[0].getAttribute('data-session-id'), 's1');
  assert.equal(scratchTitle.textContent, 'Scratch Tray (1)');
});

test('reconcileWorkersBoard - Failure Path 1 & 2: invalid doc or missing renderers throw TypeError', () => {
  assert.throws(() => reconcileWorkersBoard(null, {}, {}), {
    name: 'TypeError',
    message: /CRITICAL: doc must be a valid DOM Document\./
  });
  assert.throws(() => reconcileWorkersBoard({ getElementById: () => null }, null, {}), {
    name: 'TypeError',
    message: /CRITICAL: state must be a valid object\./
  });
  assert.throws(() => reconcileWorkersBoard({ getElementById: () => null }, {}, null), {
    name: 'TypeError',
    message: /CRITICAL: renderers must contain a renderSessionCard function\./
  });
});

test('reconcileWorkersBoard (R6 / #28) - Happy Path: reconciles active and scratch cards according to sortMode', () => {
  const activeGrid = createMockElement('div', { id: 'active-board-grid' });
  const scratchGrid = createMockElement('div', { id: 'scratch-tray-grid' });
  const scratchTitle = { textContent: 'Scratch Tray (0)' };
  const mockDoc = {
    getElementById: (id) => {
      if (id === 'active-board-grid') return activeGrid;
      if (id === 'scratch-tray-grid') return scratchGrid;
      if (id === 'scratch-tray-title') return scratchTitle;
      return null;
    }
  };

  const state = {
    atomicProjects: [
      { conversationId: 'a0', title: 'Low Progress Atomic', progress: { percent: 10 } },
      { conversationId: 'a1', title: 'High Progress Atomic', progress: { percent: 95 } }
    ],
    scratchSessions: [
      { conversationId: 's1', title: 'Scratch 20%', progress: { percent: 20 } },
      { conversationId: 's2', title: 'Scratch 70%', progress: { percent: 70 } }
    ]
  };

  const renderers = {
    renderSessionCard: (s) => `<div data-session-id="${s.conversationId}" class="session-card">${s.title}</div>`
  };

  // Reconcile with progress-desc
  const ok = reconcileWorkersBoard(mockDoc, state, renderers, { sortMode: 'progress-desc' });
  assert.equal(ok, true);

  // High progress atomic (95%) must precede low progress atomic (10%)
  assert.equal(activeGrid.children.length, 2);
  assert.equal(activeGrid.children[0].getAttribute('data-session-id'), 'a1');
  assert.equal(activeGrid.children[1].getAttribute('data-session-id'), 'a0');

  // Scratch cards must also sort: s2 (70%) before s1 (20%)
  assert.equal(scratchGrid.children.length, 2);
  assert.equal(scratchGrid.children[0].getAttribute('data-session-id'), 's2');
  assert.equal(scratchGrid.children[1].getAttribute('data-session-id'), 's1');
});

test('reconcileWorkersBoard (R6 / #28) - Failure Path 1 & 2: invalid cardOpts throws TypeError', () => {
  assert.throws(() => reconcileWorkersBoard({ getElementById: () => null }, {}, { renderSessionCard: () => '' }, 'not_an_object'), {
    name: 'TypeError',
    message: /CRITICAL: cardOpts must be an object or undefined./
  });
  assert.throws(() => reconcileWorkersBoard({ getElementById: () => null }, {}, { renderSessionCard: () => '' }, 12345), {
    name: 'TypeError',
    message: /CRITICAL: cardOpts must be an object or undefined./
  });
});

test('shouldPollNow (R8.3) - Happy Path: polls only when visible, not dragging, and no modal open', () => {
  const { shouldPollNow } = globalThis.SolonyReconciler;
  const idle = { isDragging: false, modalOpen: false };
  assert.equal(shouldPollNow({ hidden: false, visibilityState: 'visible' }, idle), true);
  assert.equal(shouldPollNow({ hidden: true, visibilityState: 'hidden' }, idle), false);
  assert.equal(shouldPollNow({ visibilityState: 'hidden' }, idle), false);
  assert.equal(shouldPollNow({ hidden: false }, { isDragging: true, modalOpen: false }), false);
  assert.equal(shouldPollNow({ hidden: false }, { isDragging: false, modalOpen: true }), false);
});

test('shouldPollNow - Failure Path 1: missing doc throws TypeError', () => {
  const { shouldPollNow } = globalThis.SolonyReconciler;
  assert.throws(() => shouldPollNow(null, { isDragging: false, modalOpen: false }), { name: 'TypeError', message: /CRITICAL: doc must be a document-like object\./ });
});

test('shouldPollNow - Failure Path 2: non-boolean flags throw TypeError', () => {
  const { shouldPollNow } = globalThis.SolonyReconciler;
  assert.throws(() => shouldPollNow({ hidden: false }, { isDragging: 'no', modalOpen: false }), { name: 'TypeError', message: /CRITICAL: flags must contain boolean isDragging and modalOpen\./ });
  assert.throws(() => shouldPollNow({ hidden: false }, null), { name: 'TypeError', message: /CRITICAL: flags must contain/ });
});

test('reconcileProgramPortfolioBoard (R1 / #15 & R2 / #17) - Happy Path: reconciles multi-workspace worker grids in-place and respects hideIdleWorkspaces filter', () => {
  const listEl = createMockElement('div', { id: 'program-workspaces-list' });
  const sec1 = createMockElement('section', { 'data-program-ws-section': 'ws-1', 'data-is-idle': 'false' });
  const sec2 = createMockElement('section', { 'data-program-ws-section': 'ws-2', 'data-is-idle': 'false' });
  listEl.appendChild(sec1);
  listEl.appendChild(sec2);

  const grid1 = createMockElement('div', { id: 'program-ws-grid-ws-1' });
  const grid2 = createMockElement('div', { id: 'program-ws-grid-ws-2' });
  const existingCard = createMockElement('div', { 'data-session-id': 'a1', class: 'session-card' });
  existingCard.innerHTML = 'Old Worker Title';
  existingCard.ownerDocument = grid1.ownerDocument;
  grid1.appendChild(existingCard);

  const titleEl = { textContent: '2 Workspaces • 1 Active Worker' };
  const mockDoc = {
    getElementById: (id) => {
      if (id === 'program-workspaces-list') return listEl;
      if (id === 'program-ws-grid-ws-1') return grid1;
      if (id === 'program-ws-grid-ws-2') return grid2;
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
          workspace: { workspaceId: 'ws-1' },
          clusters: [],
          atomicProjects: [{ conversationId: 'a1', title: 'Updated Worker Title' }]
        }
      },
      {
        workspaceId: 'ws-2',
        reachable: true,
        board: {
          workspace: { workspaceId: 'ws-2' },
          atomicProjects: [{ conversationId: 'a2', title: 'Worker 2' }]
        }
      },
      {
        workspaceId: 'ws-idle',
        reachable: true,
        board: {
          workspace: { workspaceId: 'ws-idle' },
          atomicProjects: []
        }
      }
    ]
  };

  const renderers = {
    renderSessionCard: (s) => `<div data-session-id="${s.conversationId}" class="session-card">${s.title}</div>`
  };

  const reconciled = reconcileProgramPortfolioBoard(mockDoc, state, renderers, { hideIdleWorkspaces: true });
  assert.equal(reconciled, true);
  assert.equal(grid1.children[0], existingCard);
  assert.equal(existingCard.innerHTML, 'Updated Worker Title');
  assert.equal(grid2.children.length, 1);
  assert.equal(grid2.children[0].getAttribute('data-session-id'), 'a2');
  assert.equal(titleEl.textContent, '3 Workspaces • 2 Active Workers');
});

test('reconcileProgramPortfolioBoard (R1 / #15 & R2 / #17) - Failure Path 1 & 2: invalid doc, state, or renderers throw TypeError', () => {
  assert.throws(() => reconcileProgramPortfolioBoard(null, {}, {}), {
    name: 'TypeError',
    message: /CRITICAL: doc must be a valid DOM Document\./
  });
  assert.throws(() => reconcileProgramPortfolioBoard({ getElementById: () => null }, null, {}), {
    name: 'TypeError',
    message: /CRITICAL: state must be a valid object\./
  });
  assert.throws(() => reconcileProgramPortfolioBoard({ getElementById: () => null }, {}, null), {
    name: 'TypeError',
    message: /CRITICAL: renderers must contain a renderSessionCard function\./
  });
});

test('reconcileCardGrid (R10 / #36) - Happy Path: updates data-status-tone and removes stale attributes when element supports removeAttribute', () => {
  const grid = createMockElement('div');
  const existing = createMockElement('div', { 'data-session-id': 's1', 'data-status-tone': 'working', 'data-obsolete': 'true', class: 'project-card is-working' });
  const attrsMap = new Map(existing.attributes.map((a) => [a.name, a.value]));
  existing.getAttribute = (n) => attrsMap.get(n) || null;
  existing.setAttribute = (n, v) => {
    attrsMap.set(n, String(v));
    existing.attributes = Array.from(attrsMap.entries()).map(([k, val]) => ({ name: k, value: val }));
  };
  existing.removeAttribute = (n) => {
    attrsMap.delete(n);
    existing.attributes = Array.from(attrsMap.entries()).map(([k, val]) => ({ name: k, value: val }));
  };
  existing.innerHTML = 'Card 1';
  existing.ownerDocument = grid.ownerDocument;
  grid.appendChild(existing);

  reconcileCardGrid(
    grid,
    [{ id: 's1', title: 'Card 1 Waiting' }],
    (item) => `<div data-session-id="${item.id}" data-status-tone="waiting" class="project-card">${item.title}</div>`,
    (item) => item.id
  );

  assert.equal(grid.children[0], existing);
  assert.equal(existing.getAttribute('data-status-tone'), 'waiting');
  assert.equal(existing.getAttribute('data-obsolete'), null);
  assert.equal(existing.className, 'project-card');
});

test('reconcileProgramPortfolioBoard (R10 / #33) - Happy Path: toggles .has-open-popover in-place and bails out when ws overflow menu toggles', () => {
  const listEl = createMockElement('div', { id: 'program-workspaces-list' });
  const secClassList = new Set(['program-ws-section']);
  const sec1 = createMockElement('section', { 'data-program-ws-section': 'ws-1', 'data-is-idle': 'false' });
  sec1.classList = {
    toggle: (cls, force) => {
      if (force) secClassList.add(cls);
      else secClassList.delete(cls);
    },
    contains: (cls) => secClassList.has(cls)
  };
  sec1.querySelector = () => null;
  listEl.appendChild(sec1);

  const grid1 = createMockElement('div', { id: 'program-ws-grid-ws-1' });
  const existingCard = createMockElement('div', { 'data-session-id': 'a1', class: 'session-card' });
  existingCard.ownerDocument = grid1.ownerDocument;
  grid1.appendChild(existingCard);

  const mockDoc = {
    getElementById: (id) => (id === 'program-workspaces-list' ? listEl : (id === 'program-ws-grid-ws-1' ? grid1 : null))
  };
  const renderers = {
    renderSessionCard: (s) => `<div data-session-id="${s.conversationId}">${s.title}</div>`
  };
  const state = {
    mode: 'PROGRAM',
    workspaces: [
      {
        workspaceId: 'ws-1',
        reachable: true,
        board: {
          workspace: { workspaceId: 'ws-1' },
          clusters: [],
          atomicProjects: [{ conversationId: 'a1', title: 'Worker 1' }]
        }
      }
    ]
  };

  assert.equal(reconcileProgramPortfolioBoard(mockDoc, state, renderers, { openGitDropdownId: 'a1' }), true);
  assert.equal(secClassList.has('has-open-popover'), true);

  assert.equal(reconcileProgramPortfolioBoard(mockDoc, state, renderers, {}), true);
  assert.equal(secClassList.has('has-open-popover'), false);

  // When ws overflow menu opens while DOM has it closed, bail out to full render
  assert.equal(reconcileProgramPortfolioBoard(mockDoc, state, renderers, { openOverflowMenuId: 'ws:ws-1' }), false);
});

test('reconcileIssuesPanel (#141) - Happy Path: appends paginated rows and updates Load more in-place without recreating existing DOM nodes', () => {
  function makeNode(tag, attrs = {}, innerHTML = '') {
    const attrMap = new Map(Object.entries(attrs));
    const node = {
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      className: attrs.class || '',
      innerHTML,
      textContent: innerHTML,
      children: [],
      attributes: Array.from(attrMap.entries()).map(([name, value]) => ({ name, value: String(value) })),
      getAttribute(name) {
        return attrMap.has(name) ? String(attrMap.get(name)) : null;
      },
      setAttribute(name, value) {
        attrMap.set(name, String(value));
        if (name === 'id') this.id = String(value);
        if (name === 'class') this.className = String(value);
        this.attributes = Array.from(attrMap.entries()).map(([k, v]) => ({ name: k, value: String(v) }));
      },
      removeAttribute(name) {
        attrMap.delete(name);
        this.attributes = Array.from(attrMap.entries()).map(([k, v]) => ({ name: k, value: String(v) }));
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      insertBefore(newNode, refNode) {
        const curIdx = this.children.indexOf(newNode);
        if (curIdx >= 0) this.children.splice(curIdx, 1);
        const idx = refNode ? this.children.indexOf(refNode) : -1;
        if (idx >= 0) this.children.splice(idx, 0, newNode);
        else this.children.push(newNode);
        return newNode;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        return child;
      },
      replaceChild(nextChild, oldChild) {
        const idx = this.children.indexOf(oldChild);
        if (idx >= 0) this.children[idx] = nextChild;
        return oldChild;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const matchNode = (el) => {
          if (sel === '.section-title') return /\bsection-title\b/.test(el.className);
          if (sel === '#btn-refresh-issues') return el.id === 'btn-refresh-issues';
          if (sel === 'section.issues-section[data-issues-section]') return el.tagName === 'SECTION' && /\bissues-section\b/.test(el.className) && Boolean(el.getAttribute('data-issues-section'));
          if (sel === '.roadmap-section-header') return /\broadmap-section-header\b/.test(el.className);
          if (sel.startsWith('#')) return el.id === sel.slice(1);
          if (sel === '[data-issues-load-more-row]') return Boolean(el.getAttribute('data-issues-load-more-row'));
          return false;
        };
        const walk = (parent) => {
          for (const ch of parent.children) {
            if (matchNode(ch)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      }
    };
    return node;
  }

  function buildPanelTree(issueNums, loadMoreText) {
    const panel = makeNode('div', { id: 'tab-panel-issues', class: 'tab-panel' });
    const title = makeNode('h4', { class: 'section-title' }, `Issues (${issueNums.length})`);
    const refreshBtn = makeNode('button', { id: 'btn-refresh-issues' }, '↻ Refresh');
    panel.appendChild(title);
    panel.appendChild(refreshBtn);

    const openSec = makeNode('section', { class: 'roadmap-section issues-section', 'data-issues-section': 'open' });
    const openHdr = makeNode('button', { class: 'roadmap-section-header', 'aria-expanded': 'true' }, `Open (${issueNums.length})`);
    const openList = makeNode('div', { id: 'issues-list-open', class: 'roadmap-list issues-list' });
    for (const num of issueNums) {
      openList.appendChild(makeNode('div', { 'data-issue-row-number': String(num), class: 'issue-row' }, `Issue #${num}`));
    }
    openSec.appendChild(openHdr);
    openSec.appendChild(openList);
    if (loadMoreText) {
      openSec.appendChild(makeNode('div', { class: 'issues-load-more-row', 'data-issues-load-more-row': 'open' }, loadMoreText));
    }
    panel.appendChild(openSec);
    return { panel, openList, openSec };
  }

  const existing = buildPanelTree([1, 2], 'Load more (showing 2 of 4)');
  const row1Ref = existing.openList.children[0];
  const row2Ref = existing.openList.children[1];

  const nextBuilt = buildPanelTree([1, 2, 3, 4], null);
  const mockDoc = {
    getElementById: (id) => (id === 'tab-panel-issues' ? existing.panel : null),
    createElement: () => ({
      set innerHTML(_html) {
        this.firstElementChild = nextBuilt.panel;
      }
    })
  };

  const ok = reconcileIssuesPanel(mockDoc, '<div id="tab-panel-issues"></div>');
  assert.equal(ok, true);
  assert.equal(existing.openList.children.length, 4);
  assert.equal(existing.openList.children[0], row1Ref, 'existing row #1 DOM node is preserved in-place');
  assert.equal(existing.openList.children[1], row2Ref, 'existing row #2 DOM node is preserved in-place');
  assert.equal(existing.openList.children[2].getAttribute('data-issue-row-number'), '3');
  assert.equal(existing.openList.children[3].getAttribute('data-issue-row-number'), '4');
  assert.equal(existing.openSec.querySelector('[data-issues-load-more-row]'), null, 'Load more row removed once all loaded');
});

test('reconcileIssuesPanel (#141) - Failure Paths 1 & 2: invalid doc or nextPanelHtml throw TypeError', () => {
  assert.throws(() => reconcileIssuesPanel(null, '<div id="tab-panel-issues"></div>'), {
    name: 'TypeError',
    message: /CRITICAL: doc must be a valid DOM Document\./
  });
  assert.throws(() => reconcileIssuesPanel({ getElementById: () => null, createElement: () => ({}) }, ''), {
    name: 'TypeError',
    message: /CRITICAL: nextPanelHtml must be a non-empty string\./
  });
});

test('reconcileIssuesPanel (#140) - preserves focused #inp-issues-search element while updating Saved Views bar and Save View button', () => {
  function makeNode(tag, attrs = {}, innerHTML = '') {
    const attrMap = new Map(Object.entries(attrs));
    return {
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      className: attrs.class || '',
      innerHTML,
      outerHTML: `<${tag}>${innerHTML}</${tag}>`,
      textContent: innerHTML,
      children: [],
      get firstElementChild() { return this.children[0] || null; },
      attributes: Array.from(attrMap.entries()).map(([name, value]) => ({ name, value: String(value) })),
      getAttribute: (name) => (attrMap.has(name) ? String(attrMap.get(name)) : null),
      setAttribute(name, value) {
        attrMap.set(name, String(value));
        if (name === 'id') this.id = String(value);
        if (name === 'class') this.className = String(value);
      },
      removeAttribute(name) { attrMap.delete(name); },
      appendChild(child) { this.children.push(child); return child; },
      insertBefore(n, ref) {
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, n);
        else this.children.push(n);
        return n;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        return child;
      },
      replaceChild(nextChild, oldChild) {
        const idx = this.children.indexOf(oldChild);
        if (idx >= 0) this.children[idx] = nextChild;
        return oldChild;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const match = (el) => {
          if (sel === '[data-issues-views-bar]') return Boolean(el.getAttribute('data-issues-views-bar'));
          if (sel === '[data-issues-search-bar]') return Boolean(el.getAttribute('data-issues-search-bar'));
          if (sel === '.issues-search-input-wrap') return /\bissues-search-input-wrap\b/.test(el.className);
          if (sel === 'section.issues-section[data-issues-section]') return el.tagName === 'SECTION' && Boolean(el.getAttribute('data-issues-section'));
          if (sel === '.roadmap-section-header') return /\broadmap-section-header\b/.test(el.className);
          if (sel.startsWith('#')) return el.id === sel.slice(1);
          return false;
        };
        const walk = (p) => { for (const c of p.children) { if (match(c)) out.push(c); walk(c); } };
        walk(this);
        return out;
      }
    };
  }

  function buildSearchPanel({ viewsHtml, searching, hasSaveBtn }) {
    const panel = makeNode('div', { id: 'tab-panel-issues', class: 'tab-panel' });
    const viewsBar = makeNode('div', { 'data-issues-views-bar': 'true' }, viewsHtml);
    const searchBar = makeNode('div', { class: `issues-search-bar has-query${searching ? ' is-searching' : ''}`, 'data-issues-search-bar': 'true' });
    const wrap = makeNode('div', { class: 'issues-search-input-wrap' });
    const lead = makeNode('span', { class: searching ? 'issues-search-spinner' : 'issues-search-icon' }, searching ? 'spin' : 'mag');
    const inp = makeNode('input', { id: 'inp-issues-search', class: 'issues-search-input' });
    inp.value = 'priority <= P1';
    wrap.appendChild(lead);
    wrap.appendChild(inp);
    searchBar.appendChild(wrap);
    if (hasSaveBtn) {
      searchBar.appendChild(makeNode('button', { id: 'btn-save-issue-view' }, '+ Save view'));
    }
    const openSec = makeNode('section', { class: 'roadmap-section issues-section', 'data-issues-section': 'open' });
    openSec.appendChild(makeNode('button', { class: 'roadmap-section-header' }, 'Open (1)'));
    openSec.appendChild(makeNode('div', { id: 'issues-list-open', class: 'roadmap-list issues-list' }));
    panel.appendChild(viewsBar);
    panel.appendChild(searchBar);
    panel.appendChild(openSec);
    return { panel, viewsBar, searchBar, inp };
  }

  const existing = buildSearchPanel({ viewsHtml: 'old-views', searching: false, hasSaveBtn: false });
  const fresh = buildSearchPanel({ viewsHtml: 'updated-views', searching: true, hasSaveBtn: true });
  const focusedInputRef = existing.inp;
  focusedInputRef.value = 'priority <= P1 in-progress-typing';

  const mockDoc = {
    activeElement: focusedInputRef,
    getElementById: (id) => (id === 'tab-panel-issues' ? existing.panel : null),
    createElement: () => ({ set innerHTML(_h) { this.firstElementChild = fresh.panel; } })
  };

  assert.equal(reconcileIssuesPanel(mockDoc, '<div id="tab-panel-issues"></div>'), true);
  assert.equal(existing.viewsBar.innerHTML, 'updated-views');
  assert.equal(existing.searchBar.querySelector('#inp-issues-search'), focusedInputRef, 'focused input DOM node is preserved');
  assert.equal(focusedInputRef.value, 'priority <= P1 in-progress-typing', 'live user typing is not overwritten');
  assert.ok(existing.searchBar.querySelector('#btn-save-issue-view'), '+ Save view button appended without dropping focus');
});

test('reconcileIssuesPanel (#144) - deduplicates and preserves data-issue-group and data-issue-bundle-group rows inside Wave subsections across repeated polls', () => {
  function makeNode(tag, attrs = {}, innerHTML = '') {
    const attrMap = new Map(Object.entries(attrs));
    const node = {
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      className: attrs.class || '',
      innerHTML,
      textContent: innerHTML,
      children: [],
      attributes: Array.from(attrMap.entries()).map(([name, value]) => ({ name, value: String(value) })),
      getAttribute(name) {
        return attrMap.has(name) ? String(attrMap.get(name)) : null;
      },
      setAttribute(name, value) {
        attrMap.set(name, String(value));
        if (name === 'id') this.id = String(value);
        if (name === 'class') this.className = String(value);
        this.attributes = Array.from(attrMap.entries()).map(([k, v]) => ({ name: k, value: String(v) }));
      },
      removeAttribute(name) {
        attrMap.delete(name);
        this.attributes = Array.from(attrMap.entries()).map(([k, v]) => ({ name: k, value: String(v) }));
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      insertBefore(newNode, refNode) {
        const curIdx = this.children.indexOf(newNode);
        if (curIdx >= 0) this.children.splice(curIdx, 1);
        const idx = refNode ? this.children.indexOf(refNode) : -1;
        if (idx >= 0) this.children.splice(idx, 0, newNode);
        else this.children.push(newNode);
        return newNode;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        return child;
      },
      replaceChild(nextChild, oldChild) {
        const idx = this.children.indexOf(oldChild);
        if (idx >= 0) this.children[idx] = nextChild;
        return oldChild;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const matchNode = (el) => {
          if (sel === '.section-title') return /\bsection-title\b/.test(el.className);
          if (sel === '#btn-refresh-issues') return el.id === 'btn-refresh-issues';
          if (sel === 'section.issues-section[data-issues-section]') return el.tagName === 'SECTION' && /\bissues-section\b/.test(el.className) && Boolean(el.getAttribute('data-issues-section'));
          if (sel === '.roadmap-section-header') return /\broadmap-section-header\b/.test(el.className);
          if (sel === '.issues-list') return /\bissues-list\b/.test(el.className);
          if (sel.startsWith('#')) return el.id === sel.slice(1);
          if (sel === '[data-issues-load-more-row]') return Boolean(el.getAttribute('data-issues-load-more-row'));
          return false;
        };
        const walk = (parent) => {
          for (const ch of parent.children) {
            if (matchNode(ch)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      }
    };
    return node;
  }

  function makeIssueGroupNode(num, label = `Issue #${num}`) {
    const group = makeNode('div', { class: 'roadmap-group issue-group', 'data-issue-group': String(num) });
    group.appendChild(makeNode('div', { class: 'roadmap-row issue-row', 'data-issue-row-number': String(num) }, label));
    group.innerHTML = `<div class="roadmap-row issue-row" data-issue-row-number="${num}">${label}</div>`;
    return group;
  }

  function makeBundleGroupNode(slug, label = `Bundle ${slug}`) {
    const group = makeNode('div', { class: 'roadmap-group issue-group issue-bundle-group', 'data-issue-bundle-group': slug });
    group.appendChild(makeNode('div', { class: 'roadmap-row issue-row issue-bundle-row', 'data-issue-bundle': slug }, label));
    group.innerHTML = `<div class="roadmap-row issue-row issue-bundle-row" data-issue-bundle="${slug}">${label}</div>`;
    return group;
  }

  function buildWavePanel(waveSpecs) {
    const panel = makeNode('div', { id: 'tab-panel-issues', class: 'tab-panel' });
    panel.appendChild(makeNode('h4', { class: 'section-title' }, 'Issues (7)'));
    panel.appendChild(makeNode('button', { id: 'btn-refresh-issues' }, '↻ Refresh'));

    const openSec = makeNode('section', { class: 'roadmap-section issues-section', 'data-issues-section': 'open' });
    openSec.appendChild(makeNode('button', { class: 'roadmap-section-header', 'aria-expanded': 'true' }, 'Open / In Progress (7)'));
    const subsWrap = makeNode('div', { id: 'issues-list-open', class: 'roadmap-subsections issues-subsections' });

    for (const spec of waveSpecs) {
      const sub = makeNode('div', { class: 'roadmap-subsection issues-subsection', 'data-issues-section': spec.key });
      sub.appendChild(makeNode('div', { class: 'roadmap-subsection-header' }, spec.title));
      const list = makeNode('div', { id: `issues-list-${spec.key}`, class: 'roadmap-list issues-list' });
      for (const entry of spec.entries) {
        list.appendChild(entry.bundle ? makeBundleGroupNode(entry.bundle, entry.label) : makeIssueGroupNode(entry.num, entry.label));
      }
      sub.appendChild(list);
      subsWrap.appendChild(sub);
    }

    openSec.appendChild(subsWrap);
    panel.appendChild(openSec);
    return { panel, subsWrap };
  }

  const waveSpec = [
    {
      key: 'wave-1',
      title: 'Wave 1',
      entries: [{ num: 3 }, { num: 4 }, { num: 5 }, { bundle: 'core-ui' }]
    },
    {
      key: 'wave-2',
      title: 'Wave 2',
      entries: [{ num: 6 }, { num: 7 }]
    }
  ];

  const existing = buildWavePanel(waveSpec);
  const wave1List = existing.subsWrap.children[0].querySelector('.issues-list');
  const wave2List = existing.subsWrap.children[1].querySelector('.issues-list');
  const issue3Ref = wave1List.children[0];
  const bundleRef = wave1List.children[3];
  const issue6Ref = wave2List.children[0];

  // Inject pre-existing duplicate and unkeyed stale nodes to verify cleanup as well
  wave1List.appendChild(makeIssueGroupNode(3, 'Duplicate #3'));
  wave1List.appendChild(makeNode('div', { class: 'stale-unkeyed' }, 'Stale'));

  for (let tick = 0; tick < 5; tick += 1) {
    const fresh = buildWavePanel([
      {
        key: 'wave-1',
        title: 'Wave 1',
        entries: [
          { num: 3, label: `Issue #3 tick-${tick}` },
          { num: 4 },
          { num: 5 },
          { bundle: 'core-ui', label: `Bundle core-ui tick-${tick}` }
        ]
      },
      {
        key: 'wave-2',
        title: 'Wave 2',
        entries: [{ num: 6 }, { num: 7 }]
      }
    ]);

    const mockDoc = {
      getElementById: (id) => (id === 'tab-panel-issues' ? existing.panel : null),
      createElement: () => ({ set innerHTML(_h) { this.firstElementChild = fresh.panel; } })
    };

    assert.equal(reconcileIssuesPanel(mockDoc, '<div id="tab-panel-issues"></div>'), true);
  }

  assert.equal(wave1List.children.length, 4, 'Wave 1 should have exactly 4 unique entries after 5 polls');
  assert.equal(wave2List.children.length, 2, 'Wave 2 should have exactly 2 unique entries after 5 polls');
  assert.equal(wave1List.children[0], issue3Ref, 'Issue #3 DOM node preserved in-place');
  assert.equal(wave1List.children[3], bundleRef, 'Bundle group DOM node preserved in-place');
  assert.equal(wave2List.children[0], issue6Ref, 'Issue #6 DOM node preserved in-place');
  assert.match(issue3Ref.innerHTML, /tick-4/);
  assert.match(bundleRef.innerHTML, /tick-4/);
});
