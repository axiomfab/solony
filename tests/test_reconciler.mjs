import test from 'node:test';
import assert from 'node:assert/strict';
import '../sidecars/solony-panel/ui/reconciler.js';

const { reconcileCardGrid, reconcileWorkersBoard } = globalThis.SolonyReconciler;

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
    clusters: [{ clusterId: 'c1', title: 'Cluster 1' }],
    atomicProjects: [{ conversationId: 'a1', title: 'Atomic 1' }],
    scratchSessions: [{ conversationId: 's1', title: 'Scratch 1' }]
  };

  const renderers = {
    renderClusterCard: (c) => `<div data-cluster-card="${c.clusterId}" class="cluster-card">${c.title}</div>`,
    renderSessionCard: (s, isScratch) => `<div data-session-id="${s.conversationId}" class="session-card">${s.title}</div>`
  };

  const result = reconcileWorkersBoard(mockDoc, state, renderers);
  assert.equal(result, true);
  assert.equal(activeGrid.children.length, 2);
  assert.equal(activeGrid.children[0].getAttribute('data-cluster-card'), 'c1');
  assert.equal(activeGrid.children[1].getAttribute('data-session-id'), 'a1');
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
    message: /CRITICAL: renderers must contain renderClusterCard and renderSessionCard functions\./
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
