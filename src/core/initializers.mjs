import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureGitExclude, normalizePath } from './git-resolver.mjs';

/**
 * Initializes a Solony Workspace (.solony/workspace.json, projects/, sessions/).
 * @param {string} canonicalRoot
 * @param {{ workspaceId: string, name: string, description: string, roadmap?: Array<object> }} options
 * @returns {object} The created or updated workspace configuration.
 */
export function initWorkspace(canonicalRoot, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object') {
    throw new TypeError('CRITICAL: options must be a non-null object.');
  }
  if (typeof options.workspaceId !== 'string' || !options.workspaceId.trim()) {
    throw new TypeError('CRITICAL: options.workspaceId must be a non-empty string.');
  }
  if (typeof options.name !== 'string' || !options.name.trim()) {
    throw new TypeError('CRITICAL: options.name must be a non-empty string.');
  }
  if (typeof options.description !== 'string') {
    throw new TypeError('CRITICAL: options.description must be a string.');
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const solonyDir = join(root, '.solony');
  const projectsDir = join(solonyDir, 'projects');
  const sessionsDir = join(solonyDir, 'sessions');

  mkdirSync(projectsDir, { recursive: true });
  mkdirSync(sessionsDir, { recursive: true });

  const workspaceFile = join(solonyDir, 'workspace.json');
  let existingRoadmap = [];
  if (existsSync(workspaceFile)) {
    const prev = JSON.parse(readFileSync(workspaceFile, 'utf8'));
    if (Array.isArray(prev.roadmap)) {
      existingRoadmap = prev.roadmap;
    }
  }

  const workspaceData = {
    schemaVersion: '0.2.0',
    workspaceId: options.workspaceId.trim(),
    name: options.name.trim(),
    enabled: true,
    description: options.description.trim(),
    roadmap: Array.isArray(options.roadmap) ? options.roadmap : existingRoadmap
  };

  writeFileSync(workspaceFile, JSON.stringify(workspaceData, null, 2) + '\n', 'utf8');
  ensureGitExclude(root);

  return workspaceData;
}

/**
 * Initializes a Solony Program HQ (.solony/program.json).
 * @param {string} programRoot
 * @param {{ programId: string, name: string, objective: string, workspaces?: Array<object>, crossWorkspaceDependencies?: Array<object> }} options
 * @returns {object} The created or updated program configuration.
 */
export function initProgram(programRoot, options) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object') {
    throw new TypeError('CRITICAL: options must be a non-null object.');
  }
  if (typeof options.programId !== 'string' || !options.programId.trim()) {
    throw new TypeError('CRITICAL: options.programId must be a non-empty string.');
  }
  if (typeof options.name !== 'string' || !options.name.trim()) {
    throw new TypeError('CRITICAL: options.name must be a non-empty string.');
  }
  if (typeof options.objective !== 'string') {
    throw new TypeError('CRITICAL: options.objective must be a string.');
  }

  const root = normalizePath(programRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: programRoot does not exist: '${root}'.`);
  }

  const solonyDir = join(root, '.solony');
  mkdirSync(solonyDir, { recursive: true });

  const programFile = join(solonyDir, 'program.json');
  const programData = {
    schemaVersion: '0.2.0',
    programId: options.programId.trim(),
    name: options.name.trim(),
    objective: options.objective.trim(),
    workspaces: Array.isArray(options.workspaces) ? options.workspaces : [],
    crossWorkspaceDependencies: Array.isArray(options.crossWorkspaceDependencies)
      ? options.crossWorkspaceDependencies
      : []
  };

  writeFileSync(programFile, JSON.stringify(programData, null, 2) + '\n', 'utf8');
  return programData;
}

/**
 * Computes derived completion percentage from a list of items with a boolean completion property.
 * @param {Array<object>} items
 * @param {string} doneField
 * @returns {{ percent: number, source: 'DERIVED' }}
 */
export function computeProgress(items, doneField) {
  if (!Array.isArray(items)) {
    throw new TypeError('CRITICAL: items must be an Array.');
  }
  if (typeof doneField !== 'string' || !doneField.trim()) {
    throw new TypeError('CRITICAL: doneField must be a non-empty string.');
  }

  if (items.length === 0) {
    return { percent: 0, source: 'DERIVED' };
  }

  const key = doneField.trim();
  const completed = items.filter((item) => Boolean(item && item[key] === true)).length;
  const percent = Math.round((completed / items.length) * 100);

  return {
    percent,
    source: 'DERIVED'
  };
}
