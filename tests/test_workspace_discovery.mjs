import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  resolveAntigravityStoragePath,
  parseWorkspaceUriToPath,
  extractStorageWorkspaceUris,
  isExcludedDiscoveryPath,
  discoverAntigravityWorkspaces,
  initProgram,
  initWorkspace,
  enrollWorkspaceInProgram
} from '../src/core/solony-core.mjs';

import '../sidecars/solony-panel/ui/modals.js';

const {
  buildEnrollWorkspaceSuggestionsHtml,
  buildEnrollWorkspaceForm,
  promptEnrollWorkspace
} = globalThis.SolonyModals;

test('resolveAntigravityStoragePath - Happy Path: resolves win32, darwin, linux, and custom storagePath', () => {
  const winPath = resolveAntigravityStoragePath({
    platform: 'win32',
    appData: 'C:/Users/marty/AppData/Roaming',
    homeDir: 'C:/Users/marty'
  });
  assert.equal(winPath, 'C:/Users/marty/AppData/Roaming/Antigravity/User/globalStorage/storage.json');

  const macPath = resolveAntigravityStoragePath({
    platform: 'darwin',
    homeDir: '/Users/marty'
  });
  assert.equal(macPath.endsWith('/Users/marty/Library/Application Support/Antigravity/User/globalStorage/storage.json'), true);

  const linuxPath = resolveAntigravityStoragePath({
    platform: 'linux',
    xdgConfigHome: '/home/marty/.xdg-config',
    homeDir: '/home/marty'
  });
  assert.equal(linuxPath.endsWith('/home/marty/.xdg-config/Antigravity/User/globalStorage/storage.json'), true);

  const customPath = resolveAntigravityStoragePath({ storagePath: 'C:/tmp/custom-storage.json' });
  assert.equal(customPath, 'C:/tmp/custom-storage.json');
  assert.equal(resolveAntigravityStoragePath({ storagePath: null }), null);
});

test('resolveAntigravityStoragePath - Failure Path 1 & 2: invalid options, storagePath, or platform throws TypeError', () => {
  assert.throws(() => resolveAntigravityStoragePath(null), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
  assert.throws(() => resolveAntigravityStoragePath({ storagePath: '' }), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
  assert.throws(() => resolveAntigravityStoragePath({ platform: 123 }), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
});

test('parseWorkspaceUriToPath - Happy Path: parses file:// URIs, .code-workspace files, and ignores non-file URIs', () => {
  const encodedWin = parseWorkspaceUriToPath('file:///c%3A/Users/lukas/Projects/ai_radio');
  assert.equal(encodedWin.toLowerCase(), 'c:/users/lukas/projects/ai_radio');

  const wsFile = parseWorkspaceUriToPath('file:///c%3A/Users/lukas/Projects/ai_radio/ai_radio.code-workspace');
  assert.equal(wsFile.toLowerCase(), 'c:/users/lukas/projects/ai_radio');

  assert.equal(parseWorkspaceUriToPath('vscode-remote://ssh-remote+host/home/user/app'), null);
  assert.equal(parseWorkspaceUriToPath('file://[invalid-uri'), null);
});

test('parseWorkspaceUriToPath - Failure Path 1 & 2: empty or non-string uri throws TypeError', () => {
  assert.throws(() => parseWorkspaceUriToPath(''), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
  assert.throws(() => parseWorkspaceUriToPath(null), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
});

test('extractStorageWorkspaceUris & isExcludedDiscoveryPath - Happy Path & Failure Paths', () => {
  const uris = extractStorageWorkspaceUris({
    profileAssociations: {
      workspaces: {
        'file:///tmp/ws-a': '__default__profile__',
        'file:///tmp/ws-b': '__default__profile__'
      }
    },
    windowsState: {
      openedWindows: [{ folder: 'file:///tmp/ws-b' }, { workspaceIdentifier: { configURIPath: 'file:///tmp/ws-c/app.code-workspace' } }],
      lastActiveWindow: { folder: 'file:///tmp/ws-d' }
    },
    openedPathsList: {
      entries: [{ folderUri: 'file:///tmp/ws-e' }, { workspace: { configPath: 'file:///tmp/ws-f/f.code-workspace' } }],
      workspaces3: ['file:///tmp/ws-g']
    },
    backupWorkspaces: {
      folders: [{ folderUri: 'file:///tmp/ws-h' }],
      workspaces: [{ configURIPath: 'file:///tmp/ws-i/i.code-workspace' }]
    }
  });
  assert.equal(uris.length, 9);
  assert.equal(isExcludedDiscoveryPath('C:/repo/.solony/worktrees/issue-123'), true);
  assert.equal(isExcludedDiscoveryPath('C:/Users/lukas/.gemini/antigravity/playground/nomad-newton'), true);
  assert.equal(isExcludedDiscoveryPath('C:/Users/lukas/Projects/ai_radio'), false);

  assert.throws(() => extractStorageWorkspaceUris(null), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
  assert.throws(() => isExcludedDiscoveryPath(''), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
});

test('discoverAntigravityWorkspaces - Happy Path: discovers, enriches, sorts, and filters missing/worktree/playground/enrolled paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-discover-'));
  try {
    const programRoot = path.join(tmpDir, 'program-hq');
    const enrolledWs = path.join(tmpDir, 'already-enrolled');
    const solonyWs = path.join(tmpDir, 'alpha-solony');
    const plainWs = path.join(tmpDir, 'beta-plain');
    const codeWsDir = path.join(tmpDir, 'gamma-codews');
    const worktreeWs = path.join(tmpDir, 'some-repo', '.solony', 'worktrees', 'issue-99');
    const playgroundWs = path.join(tmpDir, '.gemini', 'antigravity', 'playground', 'nomad-newton');
    const missingWs = path.join(tmpDir, 'does-not-exist');
    const regularFile = path.join(tmpDir, 'not-a-dir.txt');
    const storagePath = path.join(tmpDir, 'storage.json');

    fs.mkdirSync(programRoot, { recursive: true });
    fs.mkdirSync(enrolledWs, { recursive: true });
    fs.mkdirSync(solonyWs, { recursive: true });
    fs.mkdirSync(plainWs, { recursive: true });
    fs.mkdirSync(codeWsDir, { recursive: true });
    fs.mkdirSync(worktreeWs, { recursive: true });
    fs.mkdirSync(playgroundWs, { recursive: true });
    fs.writeFileSync(regularFile, 'hello', 'utf8');

    initProgram(programRoot, { programId: 'hq', name: 'Test HQ', objective: '' });
    initWorkspace(enrolledWs, { workspaceId: 'enrolled', name: 'Enrolled WS', description: '' });
    enrollWorkspaceInProgram(programRoot, { path: enrolledWs });
    initWorkspace(solonyWs, { workspaceId: 'alpha', name: 'Alpha Configured Name', description: '' });

    const storageData = {
      profileAssociations: {
        workspaces: {
          [pathToFileURL(programRoot).href]: '__default__profile__',
          [pathToFileURL(enrolledWs).href]: '__default__profile__',
          [pathToFileURL(solonyWs).href]: '__default__profile__',
          [pathToFileURL(plainWs).href]: '__default__profile__',
          [pathToFileURL(path.join(codeWsDir, 'gamma.code-workspace')).href]: '__default__profile__',
          [pathToFileURL(worktreeWs).href]: '__default__profile__',
          [pathToFileURL(playgroundWs).href]: '__default__profile__',
          [pathToFileURL(missingWs).href]: '__default__profile__',
          [pathToFileURL(regularFile).href]: '__default__profile__',
          'vscode-remote://ssh-remote+box/srv/app': '__default__profile__'
        }
      }
    };
    fs.writeFileSync(storagePath, JSON.stringify(storageData), 'utf8');

    const result = discoverAntigravityWorkspaces(programRoot, { storagePath });
    assert.equal(result.workspaces.length, 3);
    assert.equal(result.workspaces[0].name, 'Alpha Configured Name');
    assert.equal(result.workspaces[0].hasSolonyConfig, true);
    assert.equal(result.workspaces[1].name, 'beta-plain');
    assert.equal(result.workspaces[1].hasSolonyConfig, false);
    assert.equal(result.workspaces[2].name, 'gamma-codews');
    assert.equal(result.workspaces[2].hasSolonyConfig, false);

    // Missing or corrupt storage.json returns empty list gracefully
    assert.deepEqual(discoverAntigravityWorkspaces(programRoot, { storagePath: path.join(tmpDir, 'missing.json') }), { workspaces: [] });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('discoverAntigravityWorkspaces - Failure Path 1 & 2: invalid programRoot or options throws TypeError', () => {
  assert.throws(() => discoverAntigravityWorkspaces(''), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
  assert.throws(() => discoverAntigravityWorkspaces('C:/tmp/hq', null), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
});

test('Modal UI buildEnrollWorkspaceSuggestionsHtml & promptEnrollWorkspace - Happy Path & Failure Paths', async () => {
  const sample = [
    { path: 'C:/projects/alpha', name: 'Alpha', hasSolonyConfig: true },
    { path: 'C:/projects/beta', name: 'Beta', hasSolonyConfig: false }
  ];

  const loadingHtml = buildEnrollWorkspaceSuggestionsHtml([], { loading: true });
  assert.equal(loadingHtml.includes('Scanning Antigravity workspaces'), true);

  const emptyHtml = buildEnrollWorkspaceSuggestionsHtml([]);
  assert.equal(emptyHtml.includes('No additional Antigravity workspaces found'), true);

  const filteredHtml = buildEnrollWorkspaceSuggestionsHtml(sample, { filterText: 'alp', selectedPath: 'C:/projects/alpha' });
  assert.equal(filteredHtml.includes('Alpha'), true);
  assert.equal(filteredHtml.includes('Beta'), false);
  assert.equal(filteredHtml.includes('is-selected'), true);
  assert.equal(filteredHtml.includes('Solony'), true);

  const formHtml = buildEnrollWorkspaceForm({ discoveredWorkspaces: sample });
  assert.equal(formHtml.includes('id="enroll-ws-suggestions"'), true);
  assert.equal(formHtml.includes('Discovered Antigravity Workspaces'), true);
  assert.equal(formHtml.includes('Uninitialized'), true);

  // Interactive promptEnrollWorkspace fetches /api/discover-workspaces and binds suggestion clicks
  const elements = {};
  const suggestionButtons = [];
  const createEl = (id, extra = {}) => {
    const el = {
      id,
      value: '',
      innerHTML: '',
      textContent: '',
      style: {},
      classList: { add() {}, remove() {} },
      focus() {},
      ...extra
    };
    elements[id] = el;
    return el;
  };
  createEl('modal-overlay');
  createEl('modal-title');
  createEl('modal-body');
  createEl('modal-confirm');
  createEl('modal-cancel');
  createEl('modal-close');
  createEl('inp-prog-ws-path');
  createEl('enroll-ws-error');
  createEl('enroll-ws-suggestions-count');
  createEl('enroll-ws-suggestions', {
    querySelectorAll() {
      return suggestionButtons;
    }
  });

  const mockDoc = {
    getElementById(id) {
      return elements[id] || null;
    }
  };

  let fetchedDiscover = false;
  const mockApiCall = async (url, method) => {
    if (url === '/api/discover-workspaces' && method === 'GET') {
      fetchedDiscover = true;
      return { workspaces: sample };
    }
    return { mode: 'PROGRAM' };
  };

  // Pre-populate a mock suggestion button that will be wired when renderSuggestions runs
  const btnAlpha = {
    onclick: null,
    getAttribute(attr) {
      return attr === 'data-ws-path' ? 'C:/projects/alpha' : null;
    }
  };
  suggestionButtons.push(btnAlpha);

  promptEnrollWorkspace({
    doc: mockDoc,
    apiCall: mockApiCall,
    onCompleted: () => {}
  });

  await new Promise((r) => setTimeout(r, 15));
  assert.equal(fetchedDiscover, true);
  assert.equal(elements['enroll-ws-suggestions'].innerHTML.includes('Alpha'), true);
  assert.equal(typeof btnAlpha.onclick, 'function');

  btnAlpha.onclick();
  assert.equal(elements['inp-prog-ws-path'].value, 'C:/projects/alpha');

  // Failure paths
  assert.throws(() => buildEnrollWorkspaceSuggestionsHtml(null), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
  assert.throws(() => buildEnrollWorkspaceSuggestionsHtml([], null), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
  assert.throws(() => buildEnrollWorkspaceForm({ discoveredWorkspaces: 'not-array' }), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
});
