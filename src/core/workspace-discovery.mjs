import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonSafe } from './fs-atomic.mjs';
import { normalizePath, resolveRealPath } from './git-resolver.mjs';

const WORKTREE_PATH_RE = /(?:^|\/)\.solony\/worktrees(?:\/|$)/i;
const ANTIGRAVITY_WORKTREE_PATH_RE = /(?:^|\/)\.gemini\/antigravity\/worktrees(?:\/|$)/i;
const PLAYGROUND_PATH_RE = /(?:^|\/)\.gemini\/antigravity\/playground(?:\/|$)/i;
const LINKED_WORKTREE_GITDIR_RE = /^gitdir:\s*.*[\\/]+worktrees[\\/]/im;
const POSIX_WINDOWS_DRIVE_RE = /^\/([A-Za-z]:[/\\].*)$/;
const WINDOWS_DRIVE_PREFIX_RE = /^[A-Za-z]:\//;

function assertPlainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`CRITICAL: ${label} must be a non-null plain object.`);
  }
}

function toCompareKey(normalizedPath) {
  return WINDOWS_DRIVE_PREFIX_RE.test(normalizedPath)
    ? normalizedPath.toLowerCase()
    : normalizedPath;
}

/**
 * Resolves the OS-specific Antigravity `User/globalStorage/storage.json` path.
 * @param {{ storagePath?: string|null, platform?: string, appData?: string, homeDir?: string, xdgConfigHome?: string }} [options={}]
 * @returns {string|null}
 */
export function resolveAntigravityStoragePath(options = {}) {
  assertPlainObject(options, 'options');

  if (options.storagePath !== undefined) {
    if (options.storagePath === null) return null;
    if (typeof options.storagePath !== 'string' || !options.storagePath.trim()) {
      throw new TypeError('CRITICAL: options.storagePath must be a non-empty string when provided.');
    }
    return normalizePath(options.storagePath);
  }

  if (options.platform !== undefined && (typeof options.platform !== 'string' || !options.platform.trim())) {
    throw new TypeError('CRITICAL: options.platform must be a non-empty string when provided.');
  }

  const platform = options.platform || process.platform;
  const home = (typeof options.homeDir === 'string' && options.homeDir.trim())
    ? options.homeDir.trim()
    : homedir();

  if (platform === 'win32') {
    const appData = (typeof options.appData === 'string' && options.appData.trim())
      ? options.appData.trim()
      : (process.env.APPDATA || join(home, 'AppData', 'Roaming'));
    return normalizePath(join(appData, 'Antigravity', 'User', 'globalStorage', 'storage.json'));
  }

  if (platform === 'darwin') {
    return normalizePath(join(home, 'Library', 'Application Support', 'Antigravity', 'User', 'globalStorage', 'storage.json'));
  }

  const xdgConfig = (typeof options.xdgConfigHome === 'string' && options.xdgConfigHome.trim())
    ? options.xdgConfigHome.trim()
    : (process.env.XDG_CONFIG_HOME || join(home, '.config'));
  return normalizePath(join(xdgConfig, 'Antigravity', 'User', 'globalStorage', 'storage.json'));
}

/**
 * Parses a `file://` workspace or `.code-workspace` URI into a normalized local directory path.
 * Returns `null` for non-`file://` or malformed URIs.
 * @param {string} uri
 * @returns {string|null}
 */
export function parseWorkspaceUriToPath(uri) {
  if (typeof uri !== 'string' || !uri.trim()) {
    throw new TypeError('CRITICAL: uri must be a non-empty string.');
  }

  const trimmed = uri.trim();
  if (!/^file:\/\//i.test(trimmed)) {
    return null;
  }

  let localPath;
  try {
    localPath = fileURLToPath(trimmed);
  } catch {
    return null;
  }

  const posixDriveMatch = POSIX_WINDOWS_DRIVE_RE.exec(localPath);
  if (posixDriveMatch) {
    localPath = posixDriveMatch[1];
  }

  const normalized = normalizePath(localPath);
  if (/\.code-workspace$/i.test(normalized)) {
    return normalizePath(dirname(normalized));
  }
  return normalized;
}

/**
 * Extracts raw workspace URI strings from Antigravity's `storage.json` structure.
 * @param {object} storageData
 * @returns {string[]}
 */
export function extractStorageWorkspaceUris(storageData) {
  assertPlainObject(storageData, 'storageData');

  const uris = [];
  const seen = new Set();
  const pushUri = (candidate) => {
    if (typeof candidate !== 'string') return;
    const trimmed = candidate.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    uris.push(trimmed);
  };

  const assocWorkspaces = storageData.profileAssociations?.workspaces;
  if (assocWorkspaces && typeof assocWorkspaces === 'object' && !Array.isArray(assocWorkspaces)) {
    for (const key of Object.keys(assocWorkspaces)) {
      pushUri(key);
    }
  }

  const windowsState = storageData.windowsState;
  if (windowsState && typeof windowsState === 'object') {
    if (Array.isArray(windowsState.openedWindows)) {
      for (const win of windowsState.openedWindows) {
        if (!win || typeof win !== 'object') continue;
        pushUri(win.folder);
        pushUri(win.workspaceIdentifier?.configURIPath);
      }
    }
    if (windowsState.lastActiveWindow && typeof windowsState.lastActiveWindow === 'object') {
      pushUri(windowsState.lastActiveWindow.folder);
      pushUri(windowsState.lastActiveWindow.workspaceIdentifier?.configURIPath);
    }
  }

  const openedPaths = storageData.openedPathsList;
  if (openedPaths && typeof openedPaths === 'object') {
    if (Array.isArray(openedPaths.entries)) {
      for (const entry of openedPaths.entries) {
        if (!entry || typeof entry !== 'object') continue;
        pushUri(entry.folderUri);
        pushUri(entry.workspace?.configPath);
      }
    }
    if (Array.isArray(openedPaths.workspaces3)) {
      for (const wsUri of openedPaths.workspaces3) {
        pushUri(wsUri);
      }
    }
  }

  const backup = storageData.backupWorkspaces;
  if (backup && typeof backup === 'object') {
    if (Array.isArray(backup.folders)) {
      for (const folder of backup.folders) {
        if (folder && typeof folder === 'object') pushUri(folder.folderUri);
      }
    }
    if (Array.isArray(backup.workspaces)) {
      for (const ws of backup.workspaces) {
        if (ws && typeof ws === 'object') pushUri(ws.configURIPath);
      }
    }
  }

  return uris;
}

/**
 * Returns true if a normalized path is an internal Solony/Antigravity worktree or Antigravity playground directory.
 * @param {string} normalizedPath
 * @returns {boolean}
 */
export function isExcludedDiscoveryPath(normalizedPath) {
  if (typeof normalizedPath !== 'string' || !normalizedPath.trim()) {
    throw new TypeError('CRITICAL: normalizedPath must be a non-empty string.');
  }
  return (
    WORKTREE_PATH_RE.test(normalizedPath) ||
    ANTIGRAVITY_WORKTREE_PATH_RE.test(normalizedPath) ||
    PLAYGROUND_PATH_RE.test(normalizedPath)
  );
}

/**
 * Returns true when `candidatePath/.git` is a regular file pointing to a linked Git worktree
 * (e.g. `.git/worktrees/...` or `.bare/worktrees/...`). Unreadable or malformed `.git` files return false.
 * @param {string} candidatePath
 * @returns {boolean}
 */
export function isLinkedGitWorktree(candidatePath) {
  if (typeof candidatePath !== 'string' || !candidatePath.trim()) {
    throw new TypeError('CRITICAL: candidatePath must be a non-empty string.');
  }
  const dotGitPath = join(candidatePath, '.git');
  try {
    const st = statSync(dotGitPath);
    if (!st.isFile()) return false;
    const content = readFileSync(dotGitPath, 'utf8');
    return LINKED_WORKTREE_GITDIR_RE.test(content);
  } catch {
    return false;
  }
}

/**
 * Discovers initialized Solony workspaces from local `storage.json`, filtering out missing directories,
 * internal/linked Git worktree and playground paths, uninitialized directories, and workspaces already enrolled
 * in the Solony program.
 * @param {string} programRoot
 * @param {{ storagePath?: string|null, platform?: string, appData?: string, homeDir?: string, xdgConfigHome?: string }} [options={}]
 * @returns {{ workspaces: Array<{ path: string, name: string, hasSolonyConfig: boolean }> }}
 */
export function discoverAntigravityWorkspaces(programRoot, options = {}) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  assertPlainObject(options, 'options');

  const root = resolveRealPath(programRoot);
  const storagePath = resolveAntigravityStoragePath(options);
  if (!storagePath || !existsSync(storagePath)) {
    return { workspaces: [] };
  }

  const storageData = readJsonSafe(storagePath, null);
  if (!storageData || typeof storageData !== 'object' || Array.isArray(storageData)) {
    return { workspaces: [] };
  }

  const excludedKeys = new Set([toCompareKey(root)]);
  const programFile = join(root, '.solony', 'program.json');
  if (existsSync(programFile)) {
    const program = readJsonSafe(programFile, null);
    if (program && typeof program === 'object' && Array.isArray(program.workspaces)) {
      for (const entry of program.workspaces) {
        if (entry && typeof entry.path === 'string' && entry.path.trim()) {
          excludedKeys.add(toCompareKey(resolveRealPath(entry.path)));
        }
      }
    }
  }

  const rawUris = extractStorageWorkspaceUris(storageData);
  const seenKeys = new Set();
  const discovered = [];

  for (const uri of rawUris) {
    const localPath = parseWorkspaceUriToPath(uri);
    if (!localPath) continue;

    const canonicalPath = resolveRealPath(localPath);
    const key = toCompareKey(canonicalPath);
    if (seenKeys.has(key) || excludedKeys.has(key)) continue;
    seenKeys.add(key);

    if (isExcludedDiscoveryPath(localPath) || isExcludedDiscoveryPath(canonicalPath)) continue;

    if (!existsSync(canonicalPath)) continue;
    let isDir = false;
    try {
      isDir = statSync(canonicalPath).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) continue;
    if (isLinkedGitWorktree(canonicalPath)) continue;

    const wsConfigFile = join(canonicalPath, '.solony', 'workspace.json');
    const hasSolonyConfig = existsSync(wsConfigFile);
    if (!hasSolonyConfig) continue;

    const wsConfig = readJsonSafe(wsConfigFile, null);
    const name = (wsConfig && typeof wsConfig.name === 'string' && wsConfig.name.trim())
      ? wsConfig.name.trim()
      : (basename(canonicalPath) || canonicalPath);

    discovered.push({
      path: canonicalPath,
      name,
      hasSolonyConfig
    });
  }

  discovered.sort((a, b) => {
    if (a.hasSolonyConfig !== b.hasSolonyConfig) {
      return a.hasSolonyConfig ? -1 : 1;
    }
    const nameCmp = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    if (nameCmp !== 0) return nameCmp;
    return a.path.toLowerCase().localeCompare(b.path.toLowerCase());
  });

  return { workspaces: discovered };
}
