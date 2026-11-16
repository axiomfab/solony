#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');

/**
 * Computes SHA-256 hash of a file.
 * @param {string} filePath
 * @returns {string}
 */
export function hashFile(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new TypeError('CRITICAL: filePath must be a non-empty string.');
  }
  const content = readFileSync(filePath);
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Collects all regular files recursively in a directory.
 * @param {string} dir
 * @returns {string[]}
 */
export function walkFiles(dir) {
  if (typeof dir !== 'string' || !dir.trim()) {
    throw new TypeError('CRITICAL: dir must be a non-empty string.');
  }
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

/**
 * Resolves the installed global plugin directory for Solony.
 * @returns {string}
 */
export function resolvePluginInstallDir() {
  const home = homedir();
  const candidates = [
    join(home, '.gemini', 'config', 'plugins', 'solony'),
    join(home, '.config', 'antigravity', 'plugins', 'solony')
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return candidates[0];
}

/**
 * Finds and restarts the running Solony sidecar server process so changes take effect immediately.
 */
export function restartSidecarProcess() {
  try {
    if (process.platform === 'win32') {
      const psScript = `
        $procs = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*server.mjs*' -and $_.Name -match 'node|Antigravity' }
        foreach ($p in $procs) {
          Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
          Write-Host "Killed sidecar PID $($p.ProcessId)"
        }
      `;
      execSync(`powershell -NoProfile -Command "${psScript.replace(/\r?\n/g, ' ')}"`, { stdio: 'ignore' });
    } else {
      execSync("pkill -f 'server.mjs' || true", { stdio: 'ignore' });
    }
  } catch {
    // Non-fatal if no sidecar process is running
  }
}

/**
 * Synchronizes modified repository files to the global installed plugin directory.
 * @param {{ repoRoot?: string, targetDir?: string, forceRestart?: boolean }} [options={}]
 * @returns {{ syncedCount: number, restartTriggered: boolean }}
 */
export function syncPluginFiles(options = {}) {
  if (options !== undefined && options !== null && (typeof options !== 'object' || Array.isArray(options))) {
    throw new TypeError('CRITICAL: options must be a plain object.');
  }
  const root = (options && options.repoRoot !== undefined) ? options.repoRoot : REPO_ROOT;
  const targetDir = (options && options.targetDir !== undefined) ? options.targetDir : resolvePluginInstallDir();

  if (typeof root !== 'string' || !root.trim() || !existsSync(root)) {
    throw new TypeError(`CRITICAL: Invalid repository root: '${root}'.`);
  }
  if (typeof targetDir !== 'string' || !targetDir.trim()) {
    throw new TypeError('CRITICAL: targetDir must be a non-empty string.');
  }

  // Only sync if repo is on main/master branch, unless forced or in test
  try {
    const branch = execFileSync('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (branch !== 'main' && branch !== 'master' && !options.forceBranch) {
      return { syncedCount: 0, restartTriggered: false, skippedBranch: branch };
    }
  } catch {
    // Non-git or test directory: proceed with sync
  }

  mkdirSync(targetDir, { recursive: true });
  const directoriesToSync = ['src', 'hooks', 'sidecars', 'skills', 'tests', 'docs'];
  const rootFilesToSync = ['package.json', 'plugin.json', 'README.md', 'hooks.json', 'mcp_config.json'];

  let syncedCount = 0;
  let serverOrCoreChanged = false;

  for (const dirName of directoriesToSync) {
    const srcDir = join(root, dirName);
    if (!existsSync(srcDir)) continue;
    const allFiles = walkFiles(srcDir);
    for (const srcFilePath of allFiles) {
      const rel = relative(root, srcFilePath);
      const destFilePath = join(targetDir, rel);
      let needsCopy = false;

      if (!existsSync(destFilePath)) {
        needsCopy = true;
      } else {
        const srcHash = hashFile(srcFilePath);
        const destHash = hashFile(destFilePath);
        if (srcHash !== destHash) {
          needsCopy = true;
        }
      }

      if (needsCopy) {
        mkdirSync(dirname(destFilePath), { recursive: true });
        const content = readFileSync(srcFilePath);
        writeFileSync(destFilePath, content);
        syncedCount += 1;
        if (rel.includes('server.mjs') || rel.startsWith('src') || rel.includes('cards.js') || rel.includes('app.js')) {
          serverOrCoreChanged = true;
        }
      }
    }
  }

  for (const fileName of rootFilesToSync) {
    const srcFilePath = join(root, fileName);
    if (!existsSync(srcFilePath)) continue;
    const destFilePath = join(targetDir, fileName);
    let needsCopy = false;

    if (!existsSync(destFilePath)) {
      needsCopy = true;
    } else {
      if (hashFile(srcFilePath) !== hashFile(destFilePath)) {
        needsCopy = true;
      }
    }

    if (needsCopy) {
      mkdirSync(dirname(destFilePath), { recursive: true });
      writeFileSync(destFilePath, readFileSync(srcFilePath));
      syncedCount += 1;
    }
  }

  let restartTriggered = false;
  if ((serverOrCoreChanged || options.forceRestart) && syncedCount > 0 && options.restart !== false) {
    restartSidecarProcess();
    restartTriggered = true;
  }

  return { syncedCount, restartTriggered };
}

// Direct execution from CLI or Git hook
if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  try {
    const res = syncPluginFiles();
    if (res.skippedBranch) {
      // Quietly skip when on non-main feature branches
      process.exit(0);
    }
    if (res.syncedCount > 0) {
      console.log(`[solony-sync] Automatically updated ${res.syncedCount} file(s) in ${resolvePluginInstallDir()}`);
      if (res.restartTriggered) {
        console.log('[solony-sync] Hot-restarted sidecar server process');
      }
    }
  } catch (err) {
    console.error('[solony-sync] Warning: automatic plugin sync failed:', err.message);
  }
}
