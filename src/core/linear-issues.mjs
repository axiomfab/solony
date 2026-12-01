import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { ensureGitExclude, normalizePath } from './git-resolver.mjs';
import {
  DEFAULT_ISSUE_GROUP_BY,
  DEFAULT_ISSUE_ORDER_BY,
  DEFAULT_ISSUES_PAGE_SIZE,
  MAX_ISSUES_PAGE_SIZE,
  VALID_ISSUE_GROUP_BY,
  VALID_ISSUE_ORDER_BY,
  compareClosedIssuesDesc,
  enrichIssuesWithSessions,
  normalizeIssueStateReason,
  parseIssueSearchQuery,
  parseIssueWorkerLabels,
  sortIssuesByGroupAndOrder,
  sortIssuesByWave
} from './github-issues.mjs';
import { getWorkspaceConfig } from './initializers.mjs';
import {
  validateIssueBundle,
  validateIssueModelTag,
  validateIssueWave
} from './issue-validation.mjs';
import {
  compareLinearMilestones,
  executeLinearGraphQl,
  getLinearApiKey
} from './linear-client.mjs';

export const LINEAR_ISSUES_CACHE_TTL_MS = 60_000;
export const LINEAR_ISSUES_GRAPHQL_PAGE_SIZE = 50;
export const LINEAR_ISSUES_MAX_PAGES = 20;
export const LINEAR_ISSUE_KEY_RE = /^[A-Z][A-Z0-9]+-[1-9]\d*$/i;

export const LINEAR_PRIORITY_TO_SOLONY = Object.freeze({
  0: null,
  1: 'P0',
  2: 'P1',
  3: 'P2',
  4: 'P3'
});

export const SOLONY_PRIORITY_TO_LINEAR = Object.freeze({
  P0: 1,
  P1: 2,
  P2: 3,
  P3: 4,
  P4: 4
});

const MAX_SUBISSUE_DEPTH = 4;
const ISSUES_CURSOR_RE = /^o:(\d+)$/;
const ISSUE_MODEL_LABEL_COLOR = '#5319e7';
const ISSUE_WAVE_LABEL_COLOR = '#0e8a16';
const ISSUE_BUNDLE_LABEL_COLOR = '#fbca04';
const DEFAULT_LABEL_COLOR = '#64748b';

const LINEAR_ISSUE_FIELDS = `
  id
  identifier
  number
  title
  description
  url
  branchName
  priority
  createdAt
  updatedAt
  completedAt
  canceledAt
  state {
    id
    name
    type
    color
  }
  assignee {
    id
    name
    displayName
    email
  }
  team {
    id
    key
    name
  }
  project {
    id
    name
    slugId
  }
  projectMilestone {
    id
    name
    sortOrder
    targetDate
  }
  parent {
    id
    identifier
  }
  labels(first: 20) {
    nodes {
      id
      name
      color
    }
  }
`;

const LINEAR_RESOLVE_SCOPE_QUERY = `
query SolonyLinearResolveScope($after: String) {
  projects(first: 100, after: $after) {
    nodes {
      id
      name
      slugId
      state
      teams(first: 20) {
        nodes {
          id
          key
          name
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
  teams(first: 100) {
    nodes {
      id
      key
      name
    }
  }
}
`;

/**
 * Complexity-safe paginated GraphQL query for a bound Linear project's issues and milestones.
 * Keeps nested lists bounded (`first <= 50` issues, `labels(first: 20)`, `parent { id identifier }`
 * instead of nested `children`) so total Linear GraphQL complexity stays well below 10,000.
 */
export const LINEAR_PROJECT_ISSUES_FULL_QUERY = `
query SolonyLinearProjectIssuesFull($projectId: String!, $first: Int!, $after: String) {
  project(id: $projectId) {
    id
    name
    slugId
    projectMilestones(first: 50) {
      nodes {
        id
        name
        sortOrder
        targetDate
      }
    }
    issues(first: $first, after: $after) {
      nodes {
        ${LINEAR_ISSUE_FIELDS}
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;

/**
 * Complexity-safe paginated GraphQL query for a bound Linear team's issues when no project is pinned.
 */
export const LINEAR_TEAM_ISSUES_FULL_QUERY = `
query SolonyLinearTeamIssuesFull($teamId: String!, $first: Int!, $after: String) {
  team(id: $teamId) {
    id
    key
    name
    issues(first: $first, after: $after) {
      nodes {
        ${LINEAR_ISSUE_FIELDS}
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;

const LINEAR_TEAM_META_QUERY = `
query SolonyLinearTeamMeta($teamId: String!) {
  team(id: $teamId) {
    id
    key
    name
    states(first: 50) {
      nodes {
        id
        name
        type
        color
        position
      }
    }
    labels(first: 100) {
      nodes {
        id
        name
        color
      }
    }
  }
  issueLabels(first: 100, filter: { team: { null: true } }) {
    nodes {
      id
      name
      color
    }
  }
}
`;

const LINEAR_ISSUE_BY_ID_QUERY = `
query SolonyLinearIssueById($id: String!) {
  issue(id: $id) {
    ${LINEAR_ISSUE_FIELDS}
  }
}
`;

const LINEAR_ISSUE_LABEL_CREATE_MUTATION = `
mutation SolonyLinearIssueLabelCreate($input: IssueLabelCreateInput!) {
  issueLabelCreate(input: $input) {
    success
    issueLabel {
      id
      name
      color
    }
  }
}
`;

const LINEAR_ISSUE_CREATE_MUTATION = `
mutation SolonyLinearIssueCreate($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue {
      ${LINEAR_ISSUE_FIELDS}
    }
  }
}
`;

const LINEAR_ISSUE_UPDATE_MUTATION = `
mutation SolonyLinearIssueUpdate($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) {
    success
    issue {
      ${LINEAR_ISSUE_FIELDS}
    }
  }
}
`;

const LINEAR_COMMENT_CREATE_MUTATION = `
mutation SolonyLinearCommentCreate($input: CommentCreateInput!) {
  commentCreate(input: $input) {
    success
    comment {
      id
      body
    }
  }
}
`;

/** @type {Map<string, { snapshot: object, bindingKey: string, fetchedAtMs: number }>} */
const issuesMemoryCache = new Map();
/** @type {Map<string, Promise<object|null>>} */
const inflightIssuesRefreshes = new Map();

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseIssueNumberFromKey(key) {
  if (typeof key !== 'string') return null;
  const match = key.trim().match(/-([1-9]\d*)$/);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function normalizeMilestoneNode(node) {
  if (!isPlainObject(node)) return null;
  const id = typeof node.id === 'string' && node.id.trim() ? node.id.trim() : null;
  const name = typeof node.name === 'string' && node.name.trim() ? node.name.trim() : null;
  if (!id || !name) return null;
  const sortOrder = typeof node.sortOrder === 'number' && Number.isFinite(node.sortOrder)
    ? node.sortOrder
    : 0;
  const targetDate = typeof node.targetDate === 'string' && node.targetDate.trim()
    ? node.targetDate.trim()
    : null;
  return { id, name, sortOrder, targetDate, source: 'linear' };
}

function normalizeWorkflowStateNode(node) {
  if (!isPlainObject(node)) return null;
  const id = typeof node.id === 'string' && node.id.trim() ? node.id.trim() : null;
  const name = typeof node.name === 'string' && node.name.trim() ? node.name.trim() : null;
  const type = typeof node.type === 'string' && node.type.trim() ? node.type.trim().toLowerCase() : null;
  if (!name && !type) return null;
  const color = typeof node.color === 'string' && node.color.trim() ? node.color.trim() : null;
  const position = typeof node.position === 'number' && Number.isFinite(node.position) ? node.position : 0;
  return {
    id,
    name: name || type || 'Backlog',
    type: type || 'unstarted',
    color,
    position
  };
}

function normalizeLabelNode(node) {
  if (!isPlainObject(node)) return null;
  const id = typeof node.id === 'string' && node.id.trim() ? node.id.trim() : null;
  const name = typeof node.name === 'string' && node.name.trim() ? node.name.trim() : null;
  if (!id || !name) return null;
  const color = typeof node.color === 'string' && node.color.trim() ? node.color.trim() : null;
  return { id, name, color };
}

function buildLinearBindingKey(linearConfig) {
  if (!isPlainObject(linearConfig)) return '';
  const team = typeof linearConfig.team === 'string' ? linearConfig.team.trim().toLowerCase() : '';
  const project = typeof linearConfig.project === 'string' ? linearConfig.project.trim().toLowerCase() : '';
  if (!team && !project) return '';
  return `${team}::${project}`;
}

function matchesLinearTeamNode(teamNode, teamFilter) {
  if (!isPlainObject(teamNode) || !teamFilter) return false;
  const needle = teamFilter.trim().toLowerCase();
  return (
    (typeof teamNode.key === 'string' && teamNode.key.trim().toLowerCase() === needle) ||
    (typeof teamNode.name === 'string' && teamNode.name.trim().toLowerCase() === needle) ||
    (typeof teamNode.id === 'string' && teamNode.id.trim().toLowerCase() === needle)
  );
}

function matchesLinearProjectTeams(projectNode, teamFilter) {
  if (!teamFilter) return true;
  const teams = Array.isArray(projectNode?.teams?.nodes) ? projectNode.teams.nodes : [];
  return teams.some((t) => matchesLinearTeamNode(t, teamFilter));
}

function matchesLinearProjectNode(projectNode, projectFilter) {
  if (!isPlainObject(projectNode) || !projectFilter) return false;
  const needle = projectFilter.trim().toLowerCase();
  const id = typeof projectNode.id === 'string' ? projectNode.id.trim().toLowerCase() : '';
  const slugId = typeof projectNode.slugId === 'string' ? projectNode.slugId.trim().toLowerCase() : '';
  const name = typeof projectNode.name === 'string' ? projectNode.name.trim().toLowerCase() : '';
  return id === needle || slugId === needle || name === needle;
}

/**
 * Maps a native Linear numeric priority (`0`–`4`) to Solony's priority scale:
 * `1` (Urgent) -> `'P0'`, `2` (High) -> `'P1'`, `3` (Medium) -> `'P2'`, `4` (Low) -> `'P3'`, `0` (None) -> `null`.
 *
 * @param {number|null|undefined} linearPriority
 * @returns {'P0'|'P1'|'P2'|'P3'|null}
 */
export function mapLinearPriorityToSolony(linearPriority) {
  if (linearPriority === null || linearPriority === undefined) return null;
  if (typeof linearPriority !== 'number' || !Number.isInteger(linearPriority) || linearPriority < 0 || linearPriority > 4) {
    throw new TypeError('CRITICAL: linearPriority must be an integer between 0 and 4, null, or undefined.');
  }
  return LINEAR_PRIORITY_TO_SOLONY[linearPriority] ?? null;
}

/**
 * Maps a Solony priority (`'P0'`–`'P4'`, numeric `0`–`4`, or `null`/`''`) to Linear's native numeric priority (`0`–`4`).
 *
 * @param {string|number|null|undefined} priority
 * @returns {0|1|2|3|4}
 */
export function mapSolonyPriorityToLinear(priority) {
  if (priority === null || priority === undefined || priority === '') return 0;
  if (typeof priority === 'number') {
    if (!Number.isInteger(priority) || priority < 0 || priority > 4) {
      throw new TypeError('CRITICAL: priority must be a Solony priority (P0-P4), integer 0-4, or null.');
    }
    return /** @type {0|1|2|3|4} */ (priority);
  }
  if (typeof priority !== 'string') {
    throw new TypeError('CRITICAL: priority must be a Solony priority (P0-P4), integer 0-4, or null.');
  }
  const clean = priority.trim().toUpperCase().replace(/^PRIORITY:\s*/i, '');
  if (!clean || clean === 'NONE') return 0;
  if (Object.prototype.hasOwnProperty.call(SOLONY_PRIORITY_TO_LINEAR, clean)) {
    return /** @type {0|1|2|3|4} */ (SOLONY_PRIORITY_TO_LINEAR[clean]);
  }
  throw new TypeError(`CRITICAL: Invalid priority '${priority}'. Expected P0, P1, P2, P3, P4, integer 0-4, or null.`);
}

/**
 * Maps a Linear workflow state object (`{ id, name, type, color }`) or state name string
 * into Solony's normalized `{ state: 'OPEN'|'CLOSED', stateReason: 'COMPLETED'|'NOT_PLANNED'|null, linearState, linearStateType, workflowState }`.
 *
 * @param {object|string} workflowState
 * @returns {{
 *   state: 'OPEN'|'CLOSED',
 *   stateReason: 'COMPLETED'|'NOT_PLANNED'|null,
 *   linearState: string,
 *   linearStateType: string,
 *   workflowState: { id: string|null, name: string, type: string, color: string|null }
 * }}
 */
export function mapLinearStateToSolony(workflowState) {
  if (typeof workflowState === 'string') {
    const name = workflowState.trim();
    if (!name) {
      throw new TypeError('CRITICAL: workflowState string must be non-empty.');
    }
    const lower = name.toLowerCase();
    let type = 'unstarted';
    if (lower === 'done' || lower === 'completed' || lower === 'closed') type = 'completed';
    else if (lower === 'canceled' || lower === 'cancelled' || lower === 'duplicate') type = 'canceled';
    else if (lower === 'in progress' || lower === 'started' || lower === 'in review') type = 'started';
    else if (lower === 'backlog') type = 'backlog';
    else if (lower === 'triage') type = 'triage';
    return mapLinearStateToSolony({ id: null, name, type, color: null });
  }

  if (!isPlainObject(workflowState)) {
    throw new TypeError('CRITICAL: workflowState must be a non-null plain object or non-empty string.');
  }

  const rawName = typeof workflowState.name === 'string' && workflowState.name.trim()
    ? workflowState.name.trim()
    : null;
  const rawType = typeof workflowState.type === 'string' && workflowState.type.trim()
    ? workflowState.type.trim().toLowerCase()
    : null;
  if (!rawName && !rawType) {
    throw new TypeError('CRITICAL: workflowState must include a non-empty name or type.');
  }

  const effectiveType = rawType || (
    /^(done|completed|closed)$/i.test(rawName)
      ? 'completed'
      : (/^(canceled|cancelled|duplicate)$/i.test(rawName) ? 'canceled' : 'unstarted')
  );
  const effectiveName = rawName || effectiveType;
  const id = typeof workflowState.id === 'string' && workflowState.id.trim() ? workflowState.id.trim() : null;
  const color = typeof workflowState.color === 'string' && workflowState.color.trim() ? workflowState.color.trim() : null;

  let state = 'OPEN';
  let stateReason = null;
  if (effectiveType === 'completed') {
    state = 'CLOSED';
    stateReason = 'COMPLETED';
  } else if (effectiveType === 'canceled' || effectiveType === 'cancelled') {
    state = 'CLOSED';
    stateReason = 'NOT_PLANNED';
  }

  return {
    state: /** @type {'OPEN'|'CLOSED'} */ (state),
    stateReason: /** @type {'COMPLETED'|'NOT_PLANNED'|null} */ (stateReason),
    linearState: effectiveName,
    linearStateType: effectiveType,
    workflowState: {
      id,
      name: effectiveName,
      type: effectiveType,
      color
    }
  };
}

function normalizeLinearIssueAtDepth(rawIssue, depth) {
  if (!isPlainObject(rawIssue)) {
    throw new TypeError('CRITICAL: rawIssue must be a non-null plain object.');
  }

  const rawKey = typeof rawIssue.identifier === 'string' && rawIssue.identifier.trim()
    ? rawIssue.identifier.trim().toUpperCase()
    : (typeof rawIssue.key === 'string' && rawIssue.key.trim() ? rawIssue.key.trim().toUpperCase() : null);
  const id = typeof rawIssue.id === 'string' && rawIssue.id.trim() ? rawIssue.id.trim() : null;

  if (!rawKey) {
    throw new TypeError('CRITICAL: rawIssue must include a non-empty identifier or key.');
  }
  if (!id) {
    throw new TypeError('CRITICAL: rawIssue must include a non-empty id.');
  }

  const title = typeof rawIssue.title === 'string' ? rawIssue.title : '';
  const description = typeof rawIssue.description === 'string' ? rawIssue.description : '';
  const url = typeof rawIssue.url === 'string' ? rawIssue.url.trim() : '';
  const branchName = typeof rawIssue.branchName === 'string' && rawIssue.branchName.trim()
    ? rawIssue.branchName.trim()
    : (typeof rawIssue.gitBranchName === 'string' && rawIssue.gitBranchName.trim()
        ? rawIssue.gitBranchName.trim()
        : null);

  const number = (typeof rawIssue.number === 'number' && Number.isInteger(rawIssue.number) && rawIssue.number > 0)
    ? rawIssue.number
    : parseIssueNumberFromKey(rawKey);

  // State normalization (supports both raw Linear GraphQL `state: { id, name, type }` and already-normalized cached issues)
  let stateInfo;
  if (isPlainObject(rawIssue.workflowState)) {
    stateInfo = mapLinearStateToSolony(rawIssue.workflowState);
  } else if (isPlainObject(rawIssue.state)) {
    stateInfo = mapLinearStateToSolony(rawIssue.state);
  } else if (typeof rawIssue.linearState === 'string' && rawIssue.linearState.trim()) {
    stateInfo = mapLinearStateToSolony({
      id: null,
      name: rawIssue.linearState.trim(),
      type: typeof rawIssue.linearStateType === 'string' ? rawIssue.linearStateType : undefined,
      color: null
    });
  } else if (typeof rawIssue.state === 'string' && (rawIssue.state.toUpperCase() === 'OPEN' || rawIssue.state.toUpperCase() === 'CLOSED')) {
    const upper = rawIssue.state.toUpperCase();
    const reason = normalizeIssueStateReason(rawIssue.stateReason);
    stateInfo = {
      state: /** @type {'OPEN'|'CLOSED'} */ (upper),
      stateReason: upper === 'CLOSED' ? (reason === 'NOT_PLANNED' ? 'NOT_PLANNED' : 'COMPLETED') : null,
      linearState: upper === 'CLOSED' ? (reason === 'NOT_PLANNED' ? 'Canceled' : 'Done') : 'Todo',
      linearStateType: upper === 'CLOSED' ? (reason === 'NOT_PLANNED' ? 'canceled' : 'completed') : 'unstarted',
      workflowState: {
        id: null,
        name: upper === 'CLOSED' ? (reason === 'NOT_PLANNED' ? 'Canceled' : 'Done') : 'Todo',
        type: upper === 'CLOSED' ? (reason === 'NOT_PLANNED' ? 'canceled' : 'completed') : 'unstarted',
        color: null
      }
    };
  } else {
    stateInfo = mapLinearStateToSolony({ id: null, name: 'Todo', type: 'unstarted', color: null });
  }

  // Labels normalization
  const rawLabelNodes = Array.isArray(rawIssue.labels?.nodes)
    ? rawIssue.labels.nodes
    : (Array.isArray(rawIssue.labels) ? rawIssue.labels : []);
  const labelNames = rawLabelNodes
    .map((l) => (typeof l === 'string' ? l.trim() : (isPlainObject(l) && typeof l.name === 'string' ? l.name.trim() : '')))
    .filter(Boolean);
  const labelIds = rawLabelNodes
    .map((l) => (isPlainObject(l) && typeof l.id === 'string' && l.id.trim() ? l.id.trim() : null))
    .filter(Boolean);
  const parsedLabels = parseIssueWorkerLabels(labelNames);

  // Priority normalization: native Linear priority (0-4) takes precedence over directive labels
  let linearPriority = 0;
  let priority = null;
  let hasExplicitNativePriority = false;
  if (typeof rawIssue.linearPriority === 'number' && Number.isInteger(rawIssue.linearPriority) && rawIssue.linearPriority >= 0 && rawIssue.linearPriority <= 4) {
    linearPriority = rawIssue.linearPriority;
    priority = mapLinearPriorityToSolony(linearPriority);
    hasExplicitNativePriority = true;
  } else if (typeof rawIssue.priority === 'number') {
    linearPriority = rawIssue.priority;
    priority = mapLinearPriorityToSolony(rawIssue.priority);
    hasExplicitNativePriority = true;
  } else if (typeof rawIssue.priority === 'string' && rawIssue.priority.trim()) {
    linearPriority = mapSolonyPriorityToLinear(rawIssue.priority);
    priority = mapLinearPriorityToSolony(linearPriority);
    hasExplicitNativePriority = true;
  }
  if (!hasExplicitNativePriority && !priority && parsedLabels.priority) {
    priority = parsedLabels.priority;
  }

  // Category classification (matches github-issues.mjs categorizeIssue)
  const lowerLabels = labelNames.map((n) => n.toLowerCase());
  const lowerTitle = title.toLowerCase();
  const hasBugLabel = lowerLabels.some((l) => l === 'bug' || l.includes('bug') || l.includes('defect') || l.includes('fix'));
  const hasFeatLabel = lowerLabels.some((l) => l === 'enhancement' || l === 'feature' || l.includes('feat'));
  const hasBugTitle = /^(\[bug\]|bug:|fix:|hotfix:)/i.test(lowerTitle);
  const hasFeatTitle = /^(\[feat\]|\[feature\]|feat:|feature:)/i.test(lowerTitle);
  let type = 'task';
  if (hasBugLabel) type = 'bug';
  else if (hasFeatLabel) type = 'feature';
  else if (hasBugTitle) type = 'bug';
  else if (hasFeatTitle) type = 'feature';

  // Timestamps
  const createdAt = typeof rawIssue.createdAt === 'string' && rawIssue.createdAt.trim() ? rawIssue.createdAt.trim() : null;
  const updatedAt = typeof rawIssue.updatedAt === 'string' && rawIssue.updatedAt.trim() ? rawIssue.updatedAt.trim() : null;
  const completedAt = typeof rawIssue.completedAt === 'string' && rawIssue.completedAt.trim() ? rawIssue.completedAt.trim() : null;
  const canceledAt = typeof rawIssue.canceledAt === 'string' && rawIssue.canceledAt.trim() ? rawIssue.canceledAt.trim() : null;
  const closedAt = (typeof rawIssue.closedAt === 'string' && rawIssue.closedAt.trim() ? rawIssue.closedAt.trim() : null)
    || completedAt
    || canceledAt
    || null;

  // Milestone
  const milestone = normalizeMilestoneNode(rawIssue.projectMilestone || rawIssue.milestone);

  // Team & Project
  const team = isPlainObject(rawIssue.team) && typeof rawIssue.team.id === 'string'
    ? {
        id: rawIssue.team.id.trim(),
        key: typeof rawIssue.team.key === 'string' ? rawIssue.team.key.trim() : null,
        name: typeof rawIssue.team.name === 'string' ? rawIssue.team.name.trim() : null
      }
    : null;
  const project = isPlainObject(rawIssue.project) && typeof rawIssue.project.id === 'string'
    ? {
        id: rawIssue.project.id.trim(),
        name: typeof rawIssue.project.name === 'string' ? rawIssue.project.name.trim() : null,
        slugId: typeof rawIssue.project.slugId === 'string' ? rawIssue.project.slugId.trim() : null
      }
    : null;

  // Assignees
  const assignees = [];
  if (Array.isArray(rawIssue.assignees)) {
    for (const a of rawIssue.assignees) {
      if (typeof a === 'string' && a.trim()) assignees.push(a.trim());
      else if (isPlainObject(a)) {
        const name = (typeof a.displayName === 'string' && a.displayName.trim())
          || (typeof a.name === 'string' && a.name.trim())
          || (typeof a.email === 'string' && a.email.trim());
        if (name) assignees.push(name);
      }
    }
  } else if (isPlainObject(rawIssue.assignee)) {
    const name = (typeof rawIssue.assignee.displayName === 'string' && rawIssue.assignee.displayName.trim())
      || (typeof rawIssue.assignee.name === 'string' && rawIssue.assignee.name.trim())
      || (typeof rawIssue.assignee.email === 'string' && rawIssue.assignee.email.trim());
    if (name) assignees.push(name);
  }

  // Parent / subIssues
  const parentId = typeof rawIssue.parentId === 'string' && rawIssue.parentId.trim()
    ? rawIssue.parentId.trim()
    : (isPlainObject(rawIssue.parent) && typeof rawIssue.parent.id === 'string' && rawIssue.parent.id.trim()
        ? rawIssue.parent.id.trim()
        : null);
  const parentIssueKey = typeof rawIssue.parentIssueKey === 'string' && rawIssue.parentIssueKey.trim()
    ? rawIssue.parentIssueKey.trim().toUpperCase()
    : (isPlainObject(rawIssue.parent) && typeof rawIssue.parent.identifier === 'string' && rawIssue.parent.identifier.trim()
        ? rawIssue.parent.identifier.trim().toUpperCase()
        : null);

  const rawChildren = Array.isArray(rawIssue.children?.nodes)
    ? rawIssue.children.nodes
    : (Array.isArray(rawIssue.subIssues) ? rawIssue.subIssues : []);
  const subIssues = (depth < MAX_SUBISSUE_DEPTH && rawChildren.length > 0)
    ? rawChildren
        .filter((sub) => isPlainObject(sub) && (sub.identifier || sub.key) && sub.id)
        .map((sub) => {
          const normSub = normalizeLinearIssueAtDepth(sub, depth + 1);
          return {
            ...normSub,
            parentId: normSub.parentId || id,
            parentIssueKey: normSub.parentIssueKey || rawKey
          };
        })
    : [];

  let subIssuesSummary = null;
  if (subIssues.length > 0) {
    const completed = subIssues.filter((s) => s.state === 'CLOSED').length;
    subIssuesSummary = {
      total: subIssues.length,
      completed,
      percent: Math.round((completed / subIssues.length) * 100)
    };
  } else if (isPlainObject(rawIssue.subIssuesSummary) && Number(rawIssue.subIssuesSummary.total) > 0) {
    const total = Number(rawIssue.subIssuesSummary.total);
    const completed = Math.min(total, Math.max(0, Number(rawIssue.subIssuesSummary.completed) || 0));
    subIssuesSummary = {
      total,
      completed,
      percent: Math.round((completed / total) * 100)
    };
  }

  return {
    key: rawKey,
    identifier: rawKey,
    id,
    number,
    title,
    description,
    url,
    branchName,
    state: stateInfo.state,
    stateReason: stateInfo.stateReason,
    linearState: stateInfo.linearState,
    linearStateType: stateInfo.linearStateType,
    workflowState: stateInfo.workflowState,
    type,
    createdAt,
    updatedAt,
    closedAt,
    labels: labelNames,
    ...(labelIds.length > 0 ? { labelIds } : {}),
    displayLabels: parsedLabels.displayLabels,
    recommendedModel: parsedLabels.recommendedModel,
    wave: parsedLabels.wave,
    executionMode: parsedLabels.executionMode,
    bundle: parsedLabels.bundle,
    priority,
    linearPriority,
    parentId,
    parentIssueKey,
    subIssues,
    subIssuesSummary,
    source: 'linear',
    ...(milestone ? { milestone } : {}),
    ...(assignees.length > 0 ? { assignees } : {}),
    ...(team ? { team } : {}),
    ...(project ? { project } : {})
  };
}

/**
 * Normalizes a raw Linear GraphQL issue node (or cached Linear issue) into Solony's shared issue contract.
 *
 * @param {object} rawIssue
 * @returns {object}
 */
export function normalizeLinearIssue(rawIssue) {
  return normalizeLinearIssueAtDepth(rawIssue, 0);
}

/**
 * Assembles native Linear parent/child `subIssues` hierarchy and `subIssuesSummary`
 * from flat normalized issues (linked via `parentId` / `parentIssueKey` or inline `children`),
 * guarding against cycles and excessive nesting depth.
 *
 * @param {Array<object>} issues
 * @returns {Array<object>}
 */
export function assembleLinearIssueHierarchy(issues) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }

  const byId = new Map();
  const idByKey = new Map();
  for (let i = 0; i < issues.length; i += 1) {
    const item = issues[i];
    if (!isPlainObject(item)) {
      throw new TypeError(`CRITICAL: issues[${i}] must be a non-null plain object.`);
    }
    const norm = normalizeLinearIssue(item);
    byId.set(norm.id, norm);
    idByKey.set(norm.key, norm.id);
  }

  const childrenMap = new Map();
  const registerChild = (parentId, parentKey, childObj) => {
    if (!parentId || !childObj || childObj.id === parentId) return;
    if (!childrenMap.has(parentId)) childrenMap.set(parentId, new Map());
    const childMap = childrenMap.get(parentId);
    const normalizedChild = (childObj.parentId === parentId && childObj.parentIssueKey === parentKey)
      ? childObj
      : { ...childObj, parentId, parentIssueKey: parentKey || childObj.parentIssueKey };
    childMap.set(normalizedChild.id, normalizedChild);
    const topEntry = byId.get(normalizedChild.id);
    if (topEntry && (!topEntry.parentId || !topEntry.parentIssueKey)) {
      byId.set(normalizedChild.id, {
        ...topEntry,
        parentId: topEntry.parentId || parentId,
        parentIssueKey: topEntry.parentIssueKey || parentKey
      });
    }
  };

  for (const issue of byId.values()) {
    const resolvedParentId = issue.parentId && byId.has(issue.parentId)
      ? issue.parentId
      : (issue.parentIssueKey && idByKey.has(issue.parentIssueKey) ? idByKey.get(issue.parentIssueKey) : null);
    if (resolvedParentId) {
      const parentObj = byId.get(resolvedParentId);
      registerChild(resolvedParentId, parentObj.key, issue);
    }
    if (Array.isArray(issue.subIssues) && issue.subIssues.length > 0) {
      for (const sub of issue.subIssues) {
        registerChild(issue.id, issue.key, sub);
      }
    }
  }

  const compareKeys = (a, b) => {
    const numA = typeof a.number === 'number' ? a.number : Number.POSITIVE_INFINITY;
    const numB = typeof b.number === 'number' ? b.number : Number.POSITIVE_INFINITY;
    if (numA !== numB) return numA - numB;
    return String(a.key || '').localeCompare(String(b.key || ''));
  };

  const buildSubTree = (parentId, depth, visited) => {
    if (depth >= MAX_SUBISSUE_DEPTH) return [];
    const childMap = childrenMap.get(parentId);
    if (!childMap || childMap.size === 0) return [];
    const nextVisited = new Set(visited);
    nextVisited.add(parentId);

    const children = [];
    const sortedChildren = Array.from(childMap.values()).sort(compareKeys);
    for (const childEntry of sortedChildren) {
      if (nextVisited.has(childEntry.id)) continue;
      const baseChild = byId.get(childEntry.id) || childEntry;
      const nestedSubs = buildSubTree(childEntry.id, depth + 1, nextVisited);
      const subIssuesSummary = nestedSubs.length > 0
        ? {
            total: nestedSubs.length,
            completed: nestedSubs.filter((s) => s.state === 'CLOSED').length,
            percent: Math.round((nestedSubs.filter((s) => s.state === 'CLOSED').length / nestedSubs.length) * 100)
          }
        : baseChild.subIssuesSummary;
      children.push({
        ...baseChild,
        parentId: baseChild.parentId || parentId,
        subIssues: nestedSubs,
        subIssuesSummary
      });
    }
    return children;
  };

  const assembled = [];
  for (const issue of byId.values()) {
    const subIssues = buildSubTree(issue.id, 0, new Set());
    const subIssuesSummary = subIssues.length > 0
      ? {
          total: subIssues.length,
          completed: subIssues.filter((s) => s.state === 'CLOSED').length,
          percent: Math.round((subIssues.filter((s) => s.state === 'CLOSED').length / subIssues.length) * 100)
        }
      : issue.subIssuesSummary;
    assembled.push({
      ...issue,
      subIssues,
      subIssuesSummary
    });
  }

  return assembled.sort(compareKeys);
}

/**
 * Computes a deterministic version token (`v1:<count>:<sha1-12>`) for a list of Linear issues.
 *
 * @param {Array<object>} issues
 * @param {object|null} [meta=null]
 * @returns {string}
 */
export function computeLinearIssuesVersion(issues, meta = null) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  if (meta !== null && meta !== undefined && !isPlainObject(meta)) {
    throw new TypeError('CRITICAL: meta must be a plain object, null, or undefined.');
  }
  const hasher = createHash('sha1');
  if (meta) {
    hasher.update(`m:${meta.openCount ?? ''}:${meta.closedCount ?? ''}:${meta.truncated ? 1 : 0}\n`);
  }
  for (const iss of issues) {
    if (!isPlainObject(iss)) continue;
    const labelStr = Array.isArray(iss.labels)
      ? iss.labels.map((l) => (typeof l === 'string' ? l : (isPlainObject(l) && typeof l.name === 'string' ? l.name : ''))).join(',')
      : '';
    const subLen = Array.isArray(iss.subIssues) ? iss.subIssues.length : 0;
    const msSig = isPlainObject(iss.milestone)
      ? `|ms:${iss.milestone.id ?? ''}:${iss.milestone.name ?? ''}:${iss.milestone.targetDate ?? ''}`
      : '';
    hasher.update(
      `${iss.key ?? iss.identifier ?? ''}|${iss.state ?? ''}|${iss.stateReason ?? ''}|${iss.linearState ?? ''}|${iss.priority ?? ''}|${iss.title ?? ''}|${labelStr}|${iss.parentIssueKey ?? ''}|${subLen}${msSig}\n`
    );
  }
  return `v1:${issues.length}:${hasher.digest('hex').slice(0, 12)}`;
}

/**
 * Reads cached Linear issues snapshot from `<canonicalRoot>/.solony/linear-issues.json`.
 * Returns `null` when missing or malformed.
 *
 * @param {string} canonicalRoot
 * @returns {object|null}
 */
export function readCachedLinearIssues(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot.trim());
  const cacheFile = join(root, '.solony', 'linear-issues.json');
  if (!existsSync(cacheFile)) return null;
  const parsed = readJsonSafe(cacheFile, null);
  if (!isPlainObject(parsed) || !Array.isArray(parsed.issues)) {
    return null;
  }
  const fetchedAtMs = typeof parsed.fetchedAtMs === 'number' && Number.isFinite(parsed.fetchedAtMs)
    ? parsed.fetchedAtMs
    : (typeof parsed.fetchedAt === 'string' && Number.isFinite(Date.parse(parsed.fetchedAt))
        ? Date.parse(parsed.fetchedAt)
        : 0);
  return {
    ...parsed,
    fetchedAtMs
  };
}

/**
 * Atomically writes a Linear issues snapshot to `<canonicalRoot>/.solony/linear-issues.json`
 * and ensures `.git/info/exclude` ignores Solony cache files.
 *
 * @param {string} canonicalRoot
 * @param {object} snapshot
 * @returns {string} Path written.
 */
export function writeCachedLinearIssues(canonicalRoot, snapshot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!isPlainObject(snapshot) || !Array.isArray(snapshot.issues)) {
    throw new TypeError('CRITICAL: snapshot must be a plain object with an issues Array.');
  }
  const root = normalizePath(canonicalRoot.trim());
  try {
    ensureGitExclude(root);
  } catch {
    // Non-git directory in unit tests is acceptable; write cache anyway.
  }
  const cacheFile = join(root, '.solony', 'linear-issues.json');
  writeJsonAtomic(cacheFile, snapshot);
  return normalizePath(cacheFile);
}

/**
 * Checks whether a cached Linear issues snapshot is still within `ttlMs`.
 *
 * @param {object|null} snapshot
 * @param {number} [ttlMs=LINEAR_ISSUES_CACHE_TTL_MS]
 * @param {number} [nowMs=Date.now()]
 * @returns {boolean}
 */
export function isLinearIssuesCacheFresh(snapshot, ttlMs = LINEAR_ISSUES_CACHE_TTL_MS, nowMs = Date.now()) {
  if (typeof ttlMs !== 'number' || !Number.isFinite(ttlMs) || ttlMs < 0) {
    throw new TypeError('CRITICAL: ttlMs must be a non-negative finite number.');
  }
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new TypeError('CRITICAL: nowMs must be a finite number.');
  }
  if (!isPlainObject(snapshot)) return false;
  const ts = typeof snapshot.fetchedAtMs === 'number' && Number.isFinite(snapshot.fetchedAtMs)
    ? snapshot.fetchedAtMs
    : (typeof snapshot.fetchedAt === 'string' ? Date.parse(snapshot.fetchedAt) : NaN);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  return (nowMs - ts) < ttlMs;
}

/**
 * Clears in-memory Linear issues cache for a single workspace or all workspaces.
 *
 * @param {string|null} [canonicalRoot=null]
 */
export function clearLinearIssuesCache(canonicalRoot = null) {
  if (canonicalRoot === null || canonicalRoot === undefined) {
    issuesMemoryCache.clear();
    return;
  }
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string, null, or undefined.');
  }
  issuesMemoryCache.delete(normalizePath(canonicalRoot.trim()));
}

async function resolveLinearScopeAsync(apiKey, linearConfig, options = {}) {
  const projectNeedle = typeof linearConfig.project === 'string' && linearConfig.project.trim()
    ? linearConfig.project.trim()
    : null;
  const teamNeedle = typeof linearConfig.team === 'string' && linearConfig.team.trim()
    ? linearConfig.team.trim()
    : null;

  let matchedProject = null;
  let fallbackProject = null;
  let matchedTeam = null;
  let cursor = null;

  for (let page = 0; page < 10; page += 1) {
    const data = await executeLinearGraphQl(apiKey, LINEAR_RESOLVE_SCOPE_QUERY, { after: cursor }, options);
    const teams = Array.isArray(data?.teams?.nodes) ? data.teams.nodes : [];
    if (!matchedTeam && teamNeedle) {
      matchedTeam = teams.find((t) => matchesLinearTeamNode(t, teamNeedle)) || null;
    }

    if (projectNeedle) {
      const projects = Array.isArray(data?.projects?.nodes) ? data.projects.nodes : [];
      for (const proj of projects) {
        if (!matchesLinearProjectNode(proj, projectNeedle)) continue;
        if (matchesLinearProjectTeams(proj, teamNeedle)) {
          matchedProject = proj;
          break;
        }
        if (!fallbackProject) fallbackProject = proj;
      }
      if (matchedProject) break;
    } else if (matchedTeam) {
      break;
    }

    const pageInfo = data?.projects?.pageInfo;
    if (!projectNeedle || !pageInfo?.hasNextPage || !pageInfo?.endCursor) break;
    cursor = pageInfo.endCursor;
  }

  const targetProject = matchedProject || fallbackProject;
  if (projectNeedle && !targetProject) {
    return null;
  }
  if (!projectNeedle && !matchedTeam) {
    return null;
  }

  let effectiveTeam = matchedTeam;
  if (!effectiveTeam && targetProject) {
    const projTeams = Array.isArray(targetProject.teams?.nodes) ? targetProject.teams.nodes : [];
    effectiveTeam = projTeams[0] || null;
  }

  return {
    scope: targetProject ? 'project' : 'team',
    project: targetProject
      ? {
          id: targetProject.id,
          name: targetProject.name || null,
          slugId: targetProject.slugId || null
        }
      : null,
    team: effectiveTeam
      ? {
          id: effectiveTeam.id,
          key: effectiveTeam.key || null,
          name: effectiveTeam.name || null
        }
      : null
  };
}

async function fetchLinearTeamMetaAsync(apiKey, teamId, options = {}) {
  if (!teamId) {
    return { workflowStates: [], labels: [] };
  }
  const data = await executeLinearGraphQl(apiKey, LINEAR_TEAM_META_QUERY, { teamId }, options);
  const rawStates = Array.isArray(data?.team?.states?.nodes) ? data.team.states.nodes : [];
  const workflowStates = rawStates
    .map(normalizeWorkflowStateNode)
    .filter(Boolean)
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));

  const labelByName = new Map();
  const rawWorkspaceLabels = Array.isArray(data?.issueLabels?.nodes) ? data.issueLabels.nodes : [];
  for (const l of rawWorkspaceLabels) {
    const norm = normalizeLabelNode(l);
    if (norm) labelByName.set(norm.name.toLowerCase(), norm);
  }
  const rawTeamLabels = Array.isArray(data?.team?.labels?.nodes) ? data.team.labels.nodes : [];
  for (const l of rawTeamLabels) {
    const norm = normalizeLabelNode(l);
    if (norm) labelByName.set(norm.name.toLowerCase(), norm);
  }

  return {
    workflowStates,
    labels: Array.from(labelByName.values()).sort((a, b) => a.name.localeCompare(b.name))
  };
}

/**
 * Fetches, paginates, normalizes, and assembles Linear issues, milestones, workflow states,
 * and labels for a workspace's bound Linear project (or team when project is omitted).
 *
 * @param {string} apiKey
 * @param {{ project?: string|null, team?: string|null }} linearConfig
 * @param {{
 *   fetchImpl?: Function,
 *   endpoint?: string,
 *   timeoutMs?: number,
 *   pageSize?: number,
 *   maxPages?: number,
 *   nowMs?: number
 * }} [options={}]
 * @returns {Promise<object|null>}
 */
export async function fetchLinearIssuesAsync(apiKey, linearConfig, options = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new TypeError('CRITICAL: apiKey must be a non-empty string.');
  }
  if (!isPlainObject(linearConfig)) {
    throw new TypeError('CRITICAL: linearConfig must be a non-null plain object.');
  }
  const bindingKey = buildLinearBindingKey(linearConfig);
  if (!bindingKey) {
    throw new TypeError('CRITICAL: linearConfig must specify a non-empty project or team.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }
  const opts = options || {};
  const pageSize = opts.pageSize !== undefined
    ? (() => {
        if (typeof opts.pageSize !== 'number' || !Number.isInteger(opts.pageSize) || opts.pageSize < 1 || opts.pageSize > 100) {
          throw new TypeError('CRITICAL: options.pageSize must be an integer between 1 and 100 when provided.');
        }
        return opts.pageSize;
      })()
    : LINEAR_ISSUES_GRAPHQL_PAGE_SIZE;
  const maxPages = opts.maxPages !== undefined
    ? (() => {
        if (typeof opts.maxPages !== 'number' || !Number.isInteger(opts.maxPages) || opts.maxPages < 1) {
          throw new TypeError('CRITICAL: options.maxPages must be a positive integer when provided.');
        }
        return opts.maxPages;
      })()
    : LINEAR_ISSUES_MAX_PAGES;

  const resolvedScope = await resolveLinearScopeAsync(apiKey.trim(), linearConfig, opts);
  if (!resolvedScope) {
    return null;
  }

  const rawIssues = [];
  const milestonesById = new Map();
  let cursor = null;
  let truncated = false;

  for (let page = 0; page < maxPages; page += 1) {
    const query = resolvedScope.scope === 'project'
      ? LINEAR_PROJECT_ISSUES_FULL_QUERY
      : LINEAR_TEAM_ISSUES_FULL_QUERY;
    const variables = resolvedScope.scope === 'project'
      ? { projectId: resolvedScope.project.id, first: pageSize, after: cursor }
      : { teamId: resolvedScope.team.id, first: pageSize, after: cursor };

    const data = await executeLinearGraphQl(apiKey.trim(), query, variables, opts);

    if (resolvedScope.scope === 'project') {
      const rawMs = Array.isArray(data?.project?.projectMilestones?.nodes)
        ? data.project.projectMilestones.nodes
        : [];
      for (const m of rawMs) {
        const norm = normalizeMilestoneNode(m);
        if (norm) milestonesById.set(norm.id, norm);
      }
    }

    const conn = resolvedScope.scope === 'project' ? data?.project?.issues : data?.team?.issues;
    const nodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
    rawIssues.push(...nodes);

    const pageInfo = conn?.pageInfo;
    if (!pageInfo?.hasNextPage || !pageInfo?.endCursor) {
      truncated = false;
      break;
    }
    if (page === maxPages - 1) {
      truncated = true;
      break;
    }
    cursor = pageInfo.endCursor;
  }

  const normalized = [];
  for (const node of rawIssues) {
    if (!isPlainObject(node) || (!node.identifier && !node.key) || !node.id) continue;
    const norm = normalizeLinearIssue(node);
    if (norm.milestone && !milestonesById.has(norm.milestone.id)) {
      milestonesById.set(norm.milestone.id, norm.milestone);
    }
    normalized.push(norm);
  }

  const assembledIssues = assembleLinearIssueHierarchy(normalized);
  const milestones = Array.from(milestonesById.values()).sort(compareLinearMilestones);

  let effectiveTeam = resolvedScope.team;
  if (!effectiveTeam) {
    const firstWithTeam = assembledIssues.find((i) => isPlainObject(i.team) && i.team.id);
    if (firstWithTeam) effectiveTeam = firstWithTeam.team;
  }

  let teamMeta = { workflowStates: [], labels: [] };
  if (effectiveTeam?.id) {
    try {
      teamMeta = await fetchLinearTeamMetaAsync(apiKey.trim(), effectiveTeam.id, opts);
    } catch {
      // Non-fatal: issues are still usable even if team metadata query fails.
    }
  }

  const openCount = assembledIssues.filter((i) => i.state === 'OPEN').length;
  const closedCount = assembledIssues.filter((i) => i.state === 'CLOSED').length;
  const meta = {
    totalCount: assembledIssues.length,
    openCount,
    closedCount,
    truncated
  };
  const version = computeLinearIssuesVersion(assembledIssues, meta);
  const fetchedAtMs = typeof opts.nowMs === 'number' && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();

  return {
    schemaVersion: 1,
    bindingKey,
    scope: resolvedScope.scope,
    project: resolvedScope.project,
    team: effectiveTeam,
    milestones,
    workflowStates: teamMeta.workflowStates,
    labels: teamMeta.labels,
    issues: assembledIssues,
    meta,
    version,
    fetchedAt: new Date(fetchedAtMs).toISOString(),
    fetchedAtMs
  };
}

function updateSnapshotInMemoryAndDisk(canonicalRoot, snapshot) {
  const root = normalizePath(canonicalRoot.trim());
  const openCount = snapshot.issues.filter((i) => i.state === 'OPEN').length;
  const closedCount = snapshot.issues.filter((i) => i.state === 'CLOSED').length;
  const meta = {
    ...(isPlainObject(snapshot.meta) ? snapshot.meta : {}),
    totalCount: snapshot.issues.length,
    openCount,
    closedCount
  };
  const nowMs = Date.now();
  const next = {
    ...snapshot,
    meta,
    version: computeLinearIssuesVersion(snapshot.issues, meta),
    fetchedAt: new Date(nowMs).toISOString(),
    fetchedAtMs: nowMs
  };
  writeCachedLinearIssues(root, next);
  issuesMemoryCache.set(root, {
    snapshot: next,
    bindingKey: next.bindingKey || '',
    fetchedAtMs: nowMs
  });
  return next;
}

/**
 * Refreshes Linear issues for a workspace in the background, deduplicating concurrent requests
 * and atomically persisting to `.solony/linear-issues.json`.
 * Gracefully falls back to existing cache (or `null`) without throwing on network/config errors.
 *
 * @param {string} canonicalRoot
 * @param {{
 *   linear?: object|null,
 *   apiKey?: string,
 *   credentialsOptions?: object,
 *   fetchImpl?: Function,
 *   endpoint?: string,
 *   timeoutMs?: number,
 *   pageSize?: number,
 *   maxPages?: number,
 *   nowMs?: number
 * }} [options={}]
 * @returns {Promise<object|null>}
 */
export function refreshLinearIssuesInBackground(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }
  const root = normalizePath(canonicalRoot.trim());
  if (inflightIssuesRefreshes.has(root)) {
    return inflightIssuesRefreshes.get(root);
  }

  const task = (async () => {
    try {
      let linearConfig = options?.linear;
      if (linearConfig === undefined) {
        try {
          linearConfig = getWorkspaceConfig(root).workspace?.linear || null;
        } catch {
          linearConfig = null;
        }
      }
      const bindingKey = buildLinearBindingKey(linearConfig);
      if (!bindingKey) {
        issuesMemoryCache.delete(root);
        return null;
      }

      const apiKey = typeof options?.apiKey === 'string' && options.apiKey.trim()
        ? options.apiKey.trim()
        : getLinearApiKey(options?.credentialsOptions || {}).apiKey;
      if (!apiKey) {
        return readCachedLinearIssues(root);
      }

      const snapshot = await fetchLinearIssuesAsync(apiKey, linearConfig, options);
      if (!snapshot) {
        return readCachedLinearIssues(root);
      }

      writeCachedLinearIssues(root, snapshot);
      issuesMemoryCache.set(root, {
        snapshot,
        bindingKey,
        fetchedAtMs: snapshot.fetchedAtMs
      });
      return snapshot;
    } catch (err) {
      console.warn(`[solony:linear] issue sync skipped for '${root}': ${err?.message || err}`);
      return readCachedLinearIssues(root);
    } finally {
      inflightIssuesRefreshes.delete(root);
    }
  })();

  inflightIssuesRefreshes.set(root, task);
  return task;
}

/**
 * Returns the cached Linear issues snapshot immediately (non-blocking SWR),
 * triggering a background refresh when the cache is missing, stale, or bound to a different project/team.
 *
 * @param {string} canonicalRoot
 * @param {{
 *   linear?: object|null,
 *   apiKey?: string,
 *   ttlMs?: number,
 *   nowMs?: number,
 *   credentialsOptions?: object,
 *   fetchImpl?: Function,
 *   endpoint?: string,
 *   timeoutMs?: number
 * }} [options={}]
 * @returns {object|null}
 */
export function getWorkspaceLinearIssues(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }
  const root = normalizePath(canonicalRoot.trim());
  const ttlMs = typeof options?.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs >= 0
    ? options.ttlMs
    : LINEAR_ISSUES_CACHE_TTL_MS;
  const nowMs = typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
    ? options.nowMs
    : Date.now();

  let linearConfig = options?.linear;
  if (linearConfig === undefined) {
    try {
      linearConfig = getWorkspaceConfig(root).workspace?.linear || null;
    } catch {
      linearConfig = null;
    }
  }
  const bindingKey = buildLinearBindingKey(linearConfig);

  let cached = issuesMemoryCache.get(root)?.snapshot || null;
  if (!cached) {
    cached = readCachedLinearIssues(root);
    if (cached) {
      issuesMemoryCache.set(root, {
        snapshot: cached,
        bindingKey: cached.bindingKey || bindingKey,
        fetchedAtMs: cached.fetchedAtMs || 0
      });
    }
  }

  const bindingMatches = !bindingKey || !cached?.bindingKey || cached.bindingKey === bindingKey;
  const effectiveCached = bindingMatches ? cached : null;

  if (bindingKey) {
    const isFresh = Boolean(effectiveCached && isLinearIssuesCacheFresh(effectiveCached, ttlMs, nowMs));
    if (!isFresh) {
      const apiKey = typeof options?.apiKey === 'string' && options.apiKey.trim()
        ? options.apiKey.trim()
        : getLinearApiKey(options?.credentialsOptions || {}).apiKey;
      if (apiKey) {
        refreshLinearIssuesInBackground(root, {
          linear: linearConfig,
          apiKey,
          credentialsOptions: options?.credentialsOptions,
          fetchImpl: options?.fetchImpl,
          endpoint: options?.endpoint,
          timeoutMs: options?.timeoutMs
        }).catch(() => {});
      }
    }
  }

  return effectiveCached;
}

function unquoteSearchValue(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Parses a Linear issue search query extending Solony's structured syntax (`is:open`, `is:closed`,
 * `priority:`, `wave:`, `model:`, `bundle:`, `label:`, `-label:`, `assignee:`, `no:assignee`, `has:wave`)
 * with `milestone:<name|id>` and alphanumeric issue keys (`AXI-12`).
 *
 * @param {string} rawQuery
 * @returns {object}
 */
export function parseLinearSearchQuery(rawQuery) {
  if (typeof rawQuery !== 'string') {
    throw new TypeError('CRITICAL: rawQuery must be a string.');
  }
  const base = parseIssueSearchQuery(rawQuery);
  if (base.isEmpty) {
    return {
      ...base,
      milestones: [],
      noMilestone: false,
      issueKeys: []
    };
  }

  const milestones = [];
  let noMilestone = false;
  const issueKeys = [];
  const remainingTextTerms = [];

  for (const term of base.textTerms) {
    if (/^no:milestone$/i.test(term)) {
      noMilestone = true;
      continue;
    }
    const msMatch = term.match(/^milestone:(.+)$/i);
    if (msMatch) {
      const val = unquoteSearchValue(msMatch[1]);
      if (val) {
        for (const part of val.split(',')) {
          const clean = unquoteSearchValue(part);
          if (clean) milestones.push(clean.toLowerCase());
        }
      }
      continue;
    }
    if (LINEAR_ISSUE_KEY_RE.test(term)) {
      issueKeys.push(term.toUpperCase());
      continue;
    }
    remainingTextTerms.push(term);
  }

  return {
    ...base,
    milestones: Array.from(new Set(milestones)),
    noMilestone,
    issueKeys: Array.from(new Set(issueKeys)),
    textTerms: remainingTextTerms
  };
}

/**
 * Filters an array of Linear issues using `parseLinearSearchQuery` (text, `is:open`/`is:closed`,
 * `priority:`, `wave:`, `milestone:`, `model:`, `bundle:`, `label:`, `-label:`, `assignee:`, `AXI-12`).
 *
 * @param {Array<object>} issues
 * @param {string} rawQuery
 * @param {{ stateOverride?: 'open'|'closed'|'all'|null }} [options={}]
 * @returns {Array<object>}
 */
export function filterLinearIssuesBySearchQuery(issues, rawQuery, options = {}) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  if (typeof rawQuery !== 'string') {
    throw new TypeError('CRITICAL: rawQuery must be a string.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }

  const parsed = parseLinearSearchQuery(rawQuery);
  const effectiveState = options?.stateOverride !== undefined && options?.stateOverride !== null
    ? options.stateOverride
    : parsed.state;

  return issues.filter((rawIss) => {
    if (!isPlainObject(rawIss)) return false;
    const iss = (typeof rawIss.key === 'string' && Array.isArray(rawIss.labels))
      ? rawIss
      : normalizeLinearIssue(rawIss);

    const isClosed = String(iss.state || 'OPEN').toUpperCase() === 'CLOSED';
    if (effectiveState === 'open' && isClosed) return false;
    if (effectiveState === 'closed' && !isClosed) return false;

    if (parsed.priorities !== null) {
      if (!iss.priority || !parsed.priorities.includes(String(iss.priority).toUpperCase())) {
        return false;
      }
    }

    if (parsed.waves.wildcard) {
      if (!iss.wave) return false;
    } else if (parsed.waves.maxWaveInt !== null || parsed.waves.minWaveInt !== null) {
      if (!iss.wave) return false;
      const leadMatch = String(iss.wave).match(/^(\d+)/);
      if (!leadMatch) return false;
      const wNum = Number.parseInt(leadMatch[1], 10);
      if (parsed.waves.maxWaveInt !== null && wNum > parsed.waves.maxWaveInt) return false;
      if (parsed.waves.minWaveInt !== null && wNum < parsed.waves.minWaveInt) return false;
    } else if (parsed.waves.values.length > 0) {
      const lowerWave = iss.wave ? String(iss.wave).toLowerCase() : '';
      if (!lowerWave || !parsed.waves.values.some((v) => v.toLowerCase() === lowerWave)) return false;
    }

    if (parsed.bundles.length > 0) {
      const b = iss.bundle ? String(iss.bundle).toLowerCase() : '';
      if (!b || !parsed.bundles.includes(b)) return false;
    }

    if (parsed.models.length > 0) {
      const m = iss.recommendedModel ? String(iss.recommendedModel).toLowerCase() : '';
      if (!m || !parsed.models.some((cand) => m === cand || m.startsWith(cand))) return false;
    }

    if (parsed.noMilestone) {
      if (iss.milestone && iss.milestone.name) return false;
    }
    if (parsed.milestones.length > 0) {
      const msName = iss.milestone?.name ? String(iss.milestone.name).toLowerCase() : '';
      const msId = iss.milestone?.id ? String(iss.milestone.id).toLowerCase() : '';
      if (!msName && !msId) return false;
      const matchedMs = parsed.milestones.some((cand) => (
        msId === cand || msName === cand || msName.includes(cand)
      ));
      if (!matchedMs) return false;
    }

    const labelSet = new Set((Array.isArray(iss.labels) ? iss.labels : []).map((l) => String(l).toLowerCase()));
    if (parsed.labels.length > 0) {
      if (!parsed.labels.some((l) => labelSet.has(l))) return false;
    }
    if (parsed.excludedLabels.length > 0) {
      if (parsed.excludedLabels.some((l) => labelSet.has(l))) return false;
    }

    if (parsed.unassigned) {
      if (Array.isArray(iss.assignees) && iss.assignees.length > 0) return false;
    }
    if (parsed.assignees.length > 0) {
      const issAssignees = Array.isArray(iss.assignees) ? iss.assignees.map((a) => String(a).toLowerCase()) : [];
      const matchedAssignee = parsed.assignees.some((wanted) => {
        const lw = wanted.toLowerCase();
        return issAssignees.some((a) => a === lw || a.includes(lw));
      });
      if (!matchedAssignee) return false;
    }

    if (parsed.issueKeys.length > 0) {
      const keyUpper = String(iss.key || iss.identifier || '').toUpperCase();
      if (!parsed.issueKeys.includes(keyUpper)) return false;
    }

    if (parsed.issueNumbers.length > 0) {
      const matchedNum = parsed.issueNumbers.some((n) => iss.number === n);
      if (!matchedNum) return false;
    }

    if (parsed.textTerms.length > 0) {
      const hay = `${iss.key || ''} ${iss.title || ''} ${iss.description || ''} ${(iss.labels || []).join(' ')} ${iss.milestone?.name || ''} ${iss.linearState || ''}`.toLowerCase();
      for (const rawTerm of parsed.textTerms) {
        if (/^in:/i.test(rawTerm) || /^sort:/i.test(rawTerm)) continue;
        const cleanTerm = unquoteSearchValue(rawTerm).toLowerCase();
        if (cleanTerm && !hay.includes(cleanTerm)) return false;
      }
    }

    return true;
  });
}

function validateOptionInList(val, allowed, name, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val !== 'string' || !allowed.includes(val.trim().toLowerCase())) {
    throw new TypeError(`CRITICAL: options.${name} must be one of: ${allowed.join(', ')}.`);
  }
  return val.trim().toLowerCase();
}

/**
 * Slices a workspace's Linear issue list into deterministic pages for `open`, `closed`, or `all`
 * sections while supporting `page`, `openPage`, `closedPage`, `pageSize`, `cursor` (`o:<offset>`),
 * `upToPage`, `sort` (`default` | `wave`), `groupBy`, and `orderBy`.
 *
 * @param {Array<object>} issues
 * @param {{
 *   section?: 'open'|'closed'|'completed'|'all',
 *   page?: number,
 *   openPage?: number,
 *   closedPage?: number,
 *   pageSize?: number,
 *   cursor?: string|null,
 *   upToPage?: boolean,
 *   sort?: 'default'|'wave',
 *   groupBy?: string,
 *   orderBy?: string,
 *   meta?: object|null,
 *   version?: string|null
 * }} [options={}]
 * @returns {object}
 */
export function paginateLinearIssues(issues, options = {}) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }

  let section = 'all';
  if (options.section !== undefined && options.section !== null && options.section !== '') {
    if (typeof options.section !== 'string') {
      throw new TypeError("CRITICAL: options.section must be one of: 'open', 'closed', 'completed', 'all'.");
    }
    const normSec = options.section.trim().toLowerCase();
    if (normSec === 'completed') section = 'closed';
    else if (normSec === 'open' || normSec === 'closed' || normSec === 'all') section = normSec;
    else throw new TypeError("CRITICAL: options.section must be one of: 'open', 'closed', 'completed', 'all'.");
  }

  const parsePositiveInt = (val, name, fallback, maxVal = Infinity) => {
    if (val === undefined || val === null || val === '') return fallback;
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > maxVal) {
      throw new TypeError(`CRITICAL: options.${name} must be a positive integer${Number.isFinite(maxVal) ? ` <= ${maxVal}` : ''}.`);
    }
    return val;
  };

  const page = parsePositiveInt(options.page, 'page', 1);
  const openPage = parsePositiveInt(options.openPage, 'openPage', page);
  const closedPage = parsePositiveInt(options.closedPage, 'closedPage', page);
  const pageSize = parsePositiveInt(options.pageSize, 'pageSize', DEFAULT_ISSUES_PAGE_SIZE, MAX_ISSUES_PAGE_SIZE);

  let cursorOffset = null;
  if (options.cursor !== undefined && options.cursor !== null && options.cursor !== '') {
    if (typeof options.cursor !== 'string') {
      throw new TypeError("CRITICAL: options.cursor must be a valid cursor string (e.g. 'o:50').");
    }
    const m = options.cursor.trim().match(ISSUES_CURSOR_RE);
    if (!m) {
      throw new TypeError("CRITICAL: options.cursor must be a valid cursor string (e.g. 'o:50').");
    }
    cursorOffset = Number.parseInt(m[1], 10);
  }

  if (options.upToPage !== undefined && typeof options.upToPage !== 'boolean') {
    throw new TypeError('CRITICAL: options.upToPage must be a boolean when provided.');
  }
  const upToPage = Boolean(options.upToPage);

  let sortMode = 'default';
  if (options.sort !== undefined && options.sort !== null && options.sort !== '') {
    if (options.sort !== 'default' && options.sort !== 'wave') {
      throw new TypeError("CRITICAL: options.sort must be 'default' or 'wave' when provided.");
    }
    sortMode = options.sort;
  }

  const hasExplicitGroupOrOrder =
    (options.groupBy !== undefined && options.groupBy !== null && options.groupBy !== '') ||
    (options.orderBy !== undefined && options.orderBy !== null && options.orderBy !== '');
  const groupBy = hasExplicitGroupOrOrder
    ? validateOptionInList(options.groupBy, VALID_ISSUE_GROUP_BY, 'groupBy', sortMode === 'wave' ? 'wave' : DEFAULT_ISSUE_GROUP_BY)
    : null;
  const orderBy = hasExplicitGroupOrOrder
    ? validateOptionInList(options.orderBy, VALID_ISSUE_ORDER_BY, 'orderBy', DEFAULT_ISSUE_ORDER_BY)
    : null;

  const validIssues = issues.filter((i) => i && typeof i === 'object' && !Array.isArray(i));
  const allKeysSet = new Set();
  for (const iss of validIssues) {
    const k = typeof iss.key === 'string' && iss.key.trim()
      ? iss.key.trim().toUpperCase()
      : (typeof iss.identifier === 'string' && iss.identifier.trim() ? iss.identifier.trim().toUpperCase() : null);
    if (k) allKeysSet.add(k);
  }
  const topLevel = validIssues.filter((i) => {
    const parentKey = typeof i.parentIssueKey === 'string' && i.parentIssueKey.trim()
      ? i.parentIssueKey.trim().toUpperCase()
      : null;
    return !(parentKey && allKeysSet.has(parentKey));
  });

  const openAll = topLevel.filter((i) => i.state === 'OPEN');
  const closedAll = topLevel.filter((i) => i.state === 'CLOSED');

  const orderedOpen = hasExplicitGroupOrOrder
    ? sortIssuesByGroupAndOrder(openAll, { groupBy, orderBy })
    : (sortMode === 'wave' ? sortIssuesByWave(openAll) : openAll);
  const orderedClosed = [...closedAll].sort(compareClosedIssuesDesc);

  const sliceList = (list, targetPage, useCursor) => {
    const start = useCursor && cursorOffset !== null
      ? cursorOffset
      : (upToPage ? 0 : (targetPage - 1) * pageSize);
    const end = useCursor && cursorOffset !== null
      ? start + pageSize
      : targetPage * pageSize;
    const sliced = list.slice(start, end);
    const hasMore = end < list.length;
    return {
      items: sliced,
      page: targetPage,
      pageSize,
      totalCount: list.length,
      hasMore,
      nextCursor: hasMore ? `o:${end}` : null
    };
  };

  const version = typeof options.version === 'string' && options.version
    ? options.version
    : computeLinearIssuesVersion(issues, options.meta || null);

  if (section === 'open') {
    const res = sliceList(orderedOpen, openPage, true);
    return {
      section: 'open',
      version,
      ...res,
      openCount: orderedOpen.length,
      closedCount: orderedClosed.length
    };
  }
  if (section === 'closed') {
    const res = sliceList(orderedClosed, closedPage, true);
    return {
      section: 'closed',
      version,
      ...res,
      openCount: orderedOpen.length,
      closedCount: orderedClosed.length
    };
  }

  const openSlice = sliceList(orderedOpen, openPage, false);
  const closedSlice = sliceList(orderedClosed, closedPage, false);
  return {
    section: 'all',
    version,
    pageSize,
    totalCount: orderedOpen.length + orderedClosed.length,
    openCount: orderedOpen.length,
    closedCount: orderedClosed.length,
    items: [...openSlice.items, ...closedSlice.items],
    open: openSlice,
    closed: closedSlice
  };
}

/**
 * Searches a workspace's Linear issues (using fresh cached snapshot or fetching from Linear GraphQL
 * when missing or `forceRefresh: true`), applying `filterLinearIssuesBySearchQuery` and `paginateLinearIssues`.
 *
 * @param {string} canonicalRoot
 * @param {{
 *   query?: string,
 *   state?: 'open'|'closed'|'all'|null,
 *   section?: 'open'|'closed'|'completed'|'all',
 *   page?: number,
 *   openPage?: number,
 *   closedPage?: number,
 *   pageSize?: number,
 *   cursor?: string|null,
 *   upToPage?: boolean,
 *   sort?: 'default'|'wave',
 *   groupBy?: string,
 *   orderBy?: string,
 *   forceRefresh?: boolean,
 *   linear?: object|null,
 *   apiKey?: string,
 *   credentialsOptions?: object,
 *   fetchImpl?: Function,
 *   endpoint?: string,
 *   timeoutMs?: number
 * }} [options={}]
 * @returns {Promise<object>}
 */
export async function searchLinearIssuesAsync(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  const query = options.query !== undefined ? options.query : '';
  if (typeof query !== 'string') {
    throw new TypeError('CRITICAL: options.query must be a string when provided.');
  }

  const root = normalizePath(canonicalRoot.trim());
  let snapshot = options.forceRefresh ? null : getWorkspaceLinearIssues(root, options);
  if (!snapshot) {
    snapshot = await refreshLinearIssuesInBackground(root, options);
  }
  const allIssues = Array.isArray(snapshot?.issues) ? snapshot.issues : [];
  const filtered = filterLinearIssuesBySearchQuery(allIssues, query, {
    stateOverride: options.state ?? null
  });
  const paginated = paginateLinearIssues(filtered, {
    section: options.section,
    page: options.page,
    openPage: options.openPage,
    closedPage: options.closedPage,
    pageSize: options.pageSize,
    cursor: options.cursor,
    upToPage: options.upToPage,
    sort: options.sort,
    groupBy: options.groupBy,
    orderBy: options.orderBy,
    version: snapshot?.version || null
  });

  return {
    canonicalRoot: root,
    query: query.trim(),
    parsedQuery: parseLinearSearchQuery(query),
    ...paginated
  };
}

/**
 * Enriches a paginated or searched Linear issues payload with active worker session metadata,
 * normalizing `section === 'all'` responses so both `items` and `issues` are populated.
 *
 * @param {object} paginatedResult
 * @param {Array<object>} [atomicProjects=[]]
 * @param {{ viewId?: string|null }} [options={}]
 * @returns {object}
 */
export function enrichPaginatedLinearIssues(paginatedResult, atomicProjects = [], options = {}) {
  if (!isPlainObject(paginatedResult)) {
    throw new TypeError('CRITICAL: paginatedResult must be a non-null plain object.');
  }
  if (!Array.isArray(atomicProjects)) {
    throw new TypeError('CRITICAL: atomicProjects must be an Array.');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }

  const viewId = typeof options.viewId === 'string' && options.viewId.trim()
    ? options.viewId.trim()
    : null;

  if (paginatedResult.section === 'all') {
    const rawAll = Array.isArray(paginatedResult.issues)
      ? paginatedResult.issues
      : paginatedResult.items;
    const enrichedAll = enrichIssuesWithSessions(rawAll, atomicProjects);
    return {
      ...paginatedResult,
      ...(viewId ? { view: viewId } : {}),
      open: {
        ...paginatedResult.open,
        items: enrichIssuesWithSessions(paginatedResult.open?.items, atomicProjects)
      },
      closed: {
        ...paginatedResult.closed,
        items: enrichIssuesWithSessions(paginatedResult.closed?.items, atomicProjects)
      },
      items: enrichedAll,
      issues: enrichedAll
    };
  }

  return {
    ...paginatedResult,
    ...(viewId ? { view: viewId } : {}),
    items: enrichIssuesWithSessions(paginatedResult.items, atomicProjects)
  };
}

function resolveMutationCredentialsAndConfig(canonicalRoot, options = {}) {
  const root = normalizePath(canonicalRoot.trim());
  let linearConfig = options.linear;
  if (linearConfig === undefined) {
    linearConfig = getWorkspaceConfig(root).workspace?.linear || null;
  }
  const bindingKey = buildLinearBindingKey(linearConfig);
  if (!bindingKey) {
    throw new Error('CRITICAL: Workspace does not have a bound Linear team or project configured.');
  }
  const apiKey = typeof options.apiKey === 'string' && options.apiKey.trim()
    ? options.apiKey.trim()
    : getLinearApiKey(options.credentialsOptions || {}).apiKey;
  if (!apiKey) {
    throw new Error('CRITICAL: Linear API key is not configured.');
  }
  return { root, linearConfig, bindingKey, apiKey };
}

function pickLabelColor(labelName) {
  const lower = labelName.toLowerCase();
  if (lower.startsWith('model:')) return ISSUE_MODEL_LABEL_COLOR;
  if (lower.startsWith('wave:')) return ISSUE_WAVE_LABEL_COLOR;
  if (lower.startsWith('bundle:')) return ISSUE_BUNDLE_LABEL_COLOR;
  return DEFAULT_LABEL_COLOR;
}

async function ensureLinearLabelsAsync(apiKey, teamId, desiredNames, existingLabels, options = {}) {
  const byLower = new Map();
  for (const l of Array.isArray(existingLabels) ? existingLabels : []) {
    if (isPlainObject(l) && typeof l.id === 'string' && typeof l.name === 'string') {
      byLower.set(l.name.toLowerCase(), l);
    }
  }

  const resolvedIds = [];
  const createdLabels = [];

  for (const rawName of desiredNames) {
    const clean = typeof rawName === 'string' ? rawName.trim() : '';
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (byLower.has(key)) {
      resolvedIds.push(byLower.get(key).id);
      continue;
    }

    const input = {
      name: clean,
      color: pickLabelColor(clean),
      ...(teamId ? { teamId } : {})
    };
    const data = await executeLinearGraphQl(apiKey, LINEAR_ISSUE_LABEL_CREATE_MUTATION, { input }, options);
    const created = normalizeLabelNode(data?.issueLabelCreate?.issueLabel);
    if (!created) {
      throw new Error(`CRITICAL: Failed to create Linear label '${clean}'.`);
    }
    byLower.set(key, created);
    createdLabels.push(created);
    resolvedIds.push(created.id);
  }

  return {
    labelIds: Array.from(new Set(resolvedIds)),
    allLabels: Array.from(byLower.values()).sort((a, b) => a.name.localeCompare(b.name)),
    createdLabels
  };
}

function resolveWorkflowStateId(workflowStates, target) {
  if (!target) return null;
  const states = Array.isArray(workflowStates) ? workflowStates : [];
  if (typeof target !== 'string' || !target.trim()) {
    throw new TypeError('CRITICAL: workflowState must be a non-empty string when provided.');
  }
  const needle = target.trim().toLowerCase();
  const byId = states.find((s) => s.id && s.id.toLowerCase() === needle);
  if (byId) return byId.id;
  const byName = states.find((s) => s.name && s.name.toLowerCase() === needle);
  if (byName) return byName.id;
  const byType = states.find((s) => s.type && s.type.toLowerCase() === needle);
  if (byType) return byType.id;
  throw new Error(`CRITICAL: Linear workflow state '${target}' not found in team states.`);
}

function resolveMilestoneId(milestones, target) {
  if (target === null || target === '') return null;
  if (typeof target !== 'string' || !target.trim()) {
    throw new TypeError('CRITICAL: milestone must be a non-empty string or null when provided.');
  }
  const needle = target.trim().toLowerCase();
  const list = Array.isArray(milestones) ? milestones : [];
  const match = list.find((m) => (
    (m.id && m.id.toLowerCase() === needle) ||
    (m.name && m.name.toLowerCase() === needle)
  ));
  if (match) return match.id;
  // Allow passing a raw Linear UUID directly even if not in cached milestones
  if (/^[0-9a-f-]{16,}$/i.test(target.trim())) return target.trim();
  throw new Error(`CRITICAL: Linear milestone '${target}' not found in bound project.`);
}

function upsertIssueInSnapshot(canonicalRoot, snapshot, updatedIssue, extraLabels = null) {
  const existingIssues = Array.isArray(snapshot?.issues) ? snapshot.issues : [];
  const nextRaw = existingIssues.filter((i) => i.id !== updatedIssue.id && i.key !== updatedIssue.key);
  nextRaw.push(updatedIssue);
  const assembled = assembleLinearIssueHierarchy(nextRaw);
  const nextSnapshot = {
    schemaVersion: 1,
    bindingKey: snapshot?.bindingKey || '',
    scope: snapshot?.scope || (updatedIssue.project ? 'project' : 'team'),
    project: snapshot?.project || updatedIssue.project || null,
    team: snapshot?.team || updatedIssue.team || null,
    milestones: Array.isArray(snapshot?.milestones) ? snapshot.milestones : [],
    workflowStates: Array.isArray(snapshot?.workflowStates) ? snapshot.workflowStates : [],
    labels: extraLabels || (Array.isArray(snapshot?.labels) ? snapshot.labels : []),
    issues: assembled,
    meta: snapshot?.meta || {}
  };
  return updateSnapshotInMemoryAndDisk(canonicalRoot, nextSnapshot);
}

/**
 * Creates a new Linear issue in the workspace's bound Linear team/project, auto-creating
 * any missing directive or custom labels (`model:*`, `wave:*`, `bundle:*`), and updates
 * `.solony/linear-issues.json` immediately.
 *
 * @param {string} canonicalRoot
 * @param {{
 *   title: string,
 *   description?: string,
 *   priority?: string|number|null,
 *   workflowState?: string,
 *   milestone?: string|null,
 *   milestoneId?: string|null,
 *   parentId?: string|null,
 *   modelTag?: string,
 *   model?: string,
 *   wave?: string|number,
 *   bundle?: string,
 *   labels?: string[]
 * }} params
 * @param {{
 *   linear?: object|null,
 *   apiKey?: string,
 *   availableModels?: Array<object>,
 *   credentialsOptions?: object,
 *   fetchImpl?: Function,
 *   endpoint?: string,
 *   timeoutMs?: number
 * }} [options={}]
 * @returns {Promise<{ canonicalRoot: string, issue: object, createdLabels: Array<object> }>}
 */
export async function createLinearIssue(canonicalRoot, params, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!isPlainObject(params)) {
    throw new TypeError('CRITICAL: params must be a non-null plain object.');
  }
  if (typeof params.title !== 'string' || !params.title.trim()) {
    throw new TypeError('CRITICAL: params.title must be a non-empty string.');
  }
  if (params.description !== undefined && typeof params.description !== 'string') {
    throw new TypeError('CRITICAL: params.description must be a string when provided.');
  }
  if (params.labels !== undefined && !Array.isArray(params.labels)) {
    throw new TypeError('CRITICAL: params.labels must be an Array of strings when provided.');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }

  const { root, linearConfig, bindingKey, apiKey } = resolveMutationCredentialsAndConfig(canonicalRoot, options);

  // Validate directive labels upfront before making network calls
  const desiredLabels = [];
  if (Array.isArray(params.labels)) {
    for (const l of params.labels) {
      if (typeof l !== 'string' || !l.trim()) {
        throw new TypeError('CRITICAL: each entry in params.labels must be a non-empty string.');
      }
      desiredLabels.push(l.trim());
    }
  }
  const rawModel = params.modelTag !== undefined ? params.modelTag : params.model;
  if (rawModel !== undefined && rawModel !== null && rawModel !== '') {
    const validated = validateIssueModelTag(rawModel, options.availableModels);
    desiredLabels.push(validated.labelName);
  }
  if (params.wave !== undefined && params.wave !== null && params.wave !== '') {
    const validated = validateIssueWave(params.wave);
    desiredLabels.push(validated.labelName);
  }
  if (params.bundle !== undefined && params.bundle !== null && params.bundle !== '') {
    const validated = validateIssueBundle(params.bundle);
    desiredLabels.push(validated.labelName);
  }

  const linearPriority = params.priority !== undefined
    ? mapSolonyPriorityToLinear(params.priority)
    : undefined;

  // Resolve cached snapshot or fetch scope & team metadata
  let snapshot = readCachedLinearIssues(root);
  if (!snapshot || snapshot.bindingKey !== bindingKey || !snapshot.team?.id) {
    const scope = await resolveLinearScopeAsync(apiKey, linearConfig, options);
    if (!scope || !scope.team?.id) {
      throw new Error('CRITICAL: Could not resolve Linear team for the bound workspace configuration.');
    }
    const meta = await fetchLinearTeamMetaAsync(apiKey, scope.team.id, options);
    snapshot = {
      schemaVersion: 1,
      bindingKey,
      scope: scope.scope,
      project: scope.project,
      team: scope.team,
      milestones: snapshot?.milestones || [],
      workflowStates: meta.workflowStates,
      labels: meta.labels,
      issues: snapshot?.bindingKey === bindingKey ? (snapshot.issues || []) : []
    };
  }

  let teamMetaLabels = Array.isArray(snapshot.labels) ? snapshot.labels : [];
  let teamWorkflowStates = Array.isArray(snapshot.workflowStates) ? snapshot.workflowStates : [];
  if ((desiredLabels.length > 0 && teamMetaLabels.length === 0) || (params.workflowState && teamWorkflowStates.length === 0)) {
    const meta = await fetchLinearTeamMetaAsync(apiKey, snapshot.team.id, options);
    teamMetaLabels = meta.labels;
    teamWorkflowStates = meta.workflowStates;
    snapshot = { ...snapshot, labels: teamMetaLabels, workflowStates: teamWorkflowStates };
  }

  const { labelIds, allLabels, createdLabels } = desiredLabels.length > 0
    ? await ensureLinearLabelsAsync(apiKey, snapshot.team.id, desiredLabels, teamMetaLabels, options)
    : { labelIds: [], allLabels: teamMetaLabels, createdLabels: [] };

  const input = {
    teamId: snapshot.team.id,
    title: params.title.trim(),
    ...(params.description !== undefined ? { description: params.description } : {}),
    ...(snapshot.project?.id ? { projectId: snapshot.project.id } : {}),
    ...(linearPriority !== undefined ? { priority: linearPriority } : {}),
    ...(labelIds.length > 0 ? { labelIds } : {})
  };

  if (params.workflowState) {
    input.stateId = resolveWorkflowStateId(teamWorkflowStates, params.workflowState);
  }
  const rawMilestone = params.milestoneId !== undefined ? params.milestoneId : params.milestone;
  if (rawMilestone !== undefined && rawMilestone !== null && rawMilestone !== '') {
    input.projectMilestoneId = resolveMilestoneId(snapshot.milestones, rawMilestone);
  }
  if (typeof params.parentId === 'string' && params.parentId.trim()) {
    input.parentId = params.parentId.trim();
  }

  const data = await executeLinearGraphQl(apiKey, LINEAR_ISSUE_CREATE_MUTATION, { input }, options);
  if (!data?.issueCreate?.success || !isPlainObject(data?.issueCreate?.issue)) {
    throw new Error('CRITICAL: Linear issueCreate mutation failed.');
  }

  const issue = normalizeLinearIssue(data.issueCreate.issue);
  upsertIssueInSnapshot(root, snapshot, issue, allLabels);
  return { canonicalRoot: root, issue, createdLabels };
}

async function resolveTargetIssueForMutationAsync(apiKey, snapshot, issueRef, options = {}) {
  const ref = typeof issueRef === 'string' ? issueRef.trim() : '';
  if (!ref) {
    throw new TypeError('CRITICAL: issueKey or issueId must be a non-empty string.');
  }
  const refUpper = ref.toUpperCase();
  const cachedIssues = Array.isArray(snapshot?.issues) ? snapshot.issues : [];
  const fromCache = cachedIssues.find((i) => i.id === ref || String(i.key || '').toUpperCase() === refUpper);
  if (fromCache) return fromCache;

  const data = await executeLinearGraphQl(apiKey, LINEAR_ISSUE_BY_ID_QUERY, { id: ref }, options);
  if (!isPlainObject(data?.issue)) {
    throw new Error(`CRITICAL: Linear issue '${ref}' not found.`);
  }
  return normalizeLinearIssue(data.issue);
}

/**
 * Updates a Linear issue's title, description, native priority, workflow state, milestone,
 * and/or directive/custom labels (`model:*`, `wave:*`, `bundle:*` — swapping outdated directives
 * and auto-creating missing labels in Linear), updating `.solony/linear-issues.json` immediately.
 *
 * @param {string} canonicalRoot
 * @param {{
 *   issueKey?: string,
 *   issueId?: string,
 *   title?: string,
 *   description?: string,
 *   priority?: string|number|null,
 *   workflowState?: string,
 *   state?: string,
 *   milestone?: string|null,
 *   milestoneId?: string|null,
 *   modelTag?: string|null,
 *   model?: string|null,
 *   wave?: string|number|null,
 *   bundle?: string|null,
 *   labels?: string[],
 *   addLabels?: string[],
 *   removeLabels?: string[]
 * }} params
 * @param {{
 *   linear?: object|null,
 *   apiKey?: string,
 *   availableModels?: Array<object>,
 *   credentialsOptions?: object,
 *   fetchImpl?: Function,
 *   endpoint?: string,
 *   timeoutMs?: number
 * }} [options={}]
 * @returns {Promise<{ canonicalRoot: string, issue: object, createdLabels: Array<object> }>}
 */
export async function updateLinearIssue(canonicalRoot, params, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!isPlainObject(params)) {
    throw new TypeError('CRITICAL: params must be a non-null plain object.');
  }
  const issueRef = params.issueId || params.issueKey;
  if (typeof issueRef !== 'string' || !issueRef.trim()) {
    throw new TypeError('CRITICAL: params.issueKey or params.issueId must be a non-empty string.');
  }
  if (params.title !== undefined && (typeof params.title !== 'string' || !params.title.trim())) {
    throw new TypeError('CRITICAL: params.title must be a non-empty string when provided.');
  }
  if (params.description !== undefined && typeof params.description !== 'string') {
    throw new TypeError('CRITICAL: params.description must be a string when provided.');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }

  // Validate directive fields upfront
  const rawModel = params.modelTag !== undefined ? params.modelTag : params.model;
  const validatedModel = (rawModel !== undefined && rawModel !== null && rawModel !== '')
    ? validateIssueModelTag(rawModel, options.availableModels)
    : null;
  const validatedWave = (params.wave !== undefined && params.wave !== null && params.wave !== '')
    ? validateIssueWave(params.wave)
    : null;
  const validatedBundle = (params.bundle !== undefined && params.bundle !== null && params.bundle !== '')
    ? validateIssueBundle(params.bundle)
    : null;
  const linearPriority = params.priority !== undefined
    ? mapSolonyPriorityToLinear(params.priority)
    : undefined;

  const { root, linearConfig, bindingKey, apiKey } = resolveMutationCredentialsAndConfig(canonicalRoot, options);
  let snapshot = readCachedLinearIssues(root);
  const currentIssue = await resolveTargetIssueForMutationAsync(apiKey, snapshot, issueRef, options);

  const teamId = currentIssue.team?.id || snapshot?.team?.id || null;
  let teamWorkflowStates = Array.isArray(snapshot?.workflowStates) ? snapshot.workflowStates : [];
  let teamLabels = Array.isArray(snapshot?.labels) ? snapshot.labels : [];

  const targetWorkflowState = params.workflowState !== undefined ? params.workflowState : params.state;
  const hasLabelMutation = (
    params.labels !== undefined ||
    params.addLabels !== undefined ||
    params.removeLabels !== undefined ||
    rawModel !== undefined ||
    params.wave !== undefined ||
    params.bundle !== undefined
  );

  if (teamId && ((targetWorkflowState && teamWorkflowStates.length === 0) || (hasLabelMutation && teamLabels.length === 0))) {
    const meta = await fetchLinearTeamMetaAsync(apiKey, teamId, options);
    teamWorkflowStates = meta.workflowStates;
    teamLabels = meta.labels;
    if (snapshot) {
      snapshot = { ...snapshot, workflowStates: teamWorkflowStates, labels: teamLabels };
    }
  }

  const input = {};
  if (params.title !== undefined) input.title = params.title.trim();
  if (params.description !== undefined) input.description = params.description;
  if (linearPriority !== undefined) input.priority = linearPriority;
  if (targetWorkflowState !== undefined) {
    input.stateId = resolveWorkflowStateId(teamWorkflowStates, targetWorkflowState);
  }
  const rawMilestone = params.milestoneId !== undefined ? params.milestoneId : params.milestone;
  if (rawMilestone !== undefined) {
    input.projectMilestoneId = resolveMilestoneId(snapshot?.milestones || [], rawMilestone);
  }

  let nextAllLabels = teamLabels;
  let createdLabels = [];
  if (hasLabelMutation) {
    let workingLabels = params.labels !== undefined
      ? (() => {
          if (!Array.isArray(params.labels)) {
            throw new TypeError('CRITICAL: params.labels must be an Array of strings when provided.');
          }
          return params.labels.map((l) => String(l).trim()).filter(Boolean);
        })()
      : [...(Array.isArray(currentIssue.labels) ? currentIssue.labels : [])];

    if (params.removeLabels !== undefined) {
      if (!Array.isArray(params.removeLabels)) {
        throw new TypeError('CRITICAL: params.removeLabels must be an Array of strings when provided.');
      }
      const removeSet = new Set(params.removeLabels.map((l) => String(l).trim().toLowerCase()).filter(Boolean));
      workingLabels = workingLabels.filter((l) => !removeSet.has(l.toLowerCase()));
    }
    if (params.addLabels !== undefined) {
      if (!Array.isArray(params.addLabels)) {
        throw new TypeError('CRITICAL: params.addLabels must be an Array of strings when provided.');
      }
      for (const l of params.addLabels) {
        const clean = String(l).trim();
        if (clean && !workingLabels.some((w) => w.toLowerCase() === clean.toLowerCase())) {
          workingLabels.push(clean);
        }
      }
    }

    if (rawModel !== undefined) {
      workingLabels = workingLabels.filter((l) => !/^model:/i.test(l));
      if (validatedModel) workingLabels.push(validatedModel.labelName);
    }
    if (params.wave !== undefined) {
      workingLabels = workingLabels.filter((l) => !/^wave:/i.test(l));
      if (validatedWave) workingLabels.push(validatedWave.labelName);
    }
    if (params.bundle !== undefined) {
      workingLabels = workingLabels.filter((l) => !/^bundle:/i.test(l));
      if (validatedBundle) workingLabels.push(validatedBundle.labelName);
    }

    const ensured = await ensureLinearLabelsAsync(apiKey, teamId, workingLabels, teamLabels, options);
    input.labelIds = ensured.labelIds;
    nextAllLabels = ensured.allLabels;
    createdLabels = ensured.createdLabels;
  }

  if (Object.keys(input).length === 0) {
    throw new TypeError('CRITICAL: updateLinearIssue requires at least one field to update.');
  }

  const data = await executeLinearGraphQl(
    apiKey,
    LINEAR_ISSUE_UPDATE_MUTATION,
    { id: currentIssue.id, input },
    options
  );
  if (!data?.issueUpdate?.success || !isPlainObject(data?.issueUpdate?.issue)) {
    throw new Error(`CRITICAL: Linear issueUpdate mutation failed for '${currentIssue.key}'.`);
  }

  const updatedIssue = normalizeLinearIssue(data.issueUpdate.issue);
  const baseSnapshot = snapshot && snapshot.bindingKey === bindingKey
    ? snapshot
    : {
        schemaVersion: 1,
        bindingKey,
        scope: updatedIssue.project ? 'project' : 'team',
        project: updatedIssue.project || null,
        team: updatedIssue.team || null,
        milestones: [],
        workflowStates: teamWorkflowStates,
        labels: nextAllLabels,
        issues: []
      };
  void linearConfig;
  upsertIssueInSnapshot(root, baseSnapshot, updatedIssue, nextAllLabels);
  return { canonicalRoot: root, issue: updatedIssue, createdLabels };
}

/**
 * Closes a Linear issue by transitioning it to the team's `completed` workflow state
 * (or `canceled` when `stateReason === 'NOT_PLANNED'`), optionally posting a comment,
 * and immediately updating `.solony/linear-issues.json`.
 *
 * @param {string} canonicalRoot
 * @param {{ issueKey?: string, issueId?: string, stateReason?: 'COMPLETED'|'NOT_PLANNED', comment?: string }} params
 * @param {object} [options={}]
 * @returns {Promise<{ canonicalRoot: string, issue: object }>}
 */
export async function closeLinearIssue(canonicalRoot, params, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!isPlainObject(params)) {
    throw new TypeError('CRITICAL: params must be a non-null plain object.');
  }
  const issueRef = params.issueId || params.issueKey;
  if (typeof issueRef !== 'string' || !issueRef.trim()) {
    throw new TypeError('CRITICAL: params.issueKey or params.issueId must be a non-empty string.');
  }
  if (params.comment !== undefined && typeof params.comment !== 'string') {
    throw new TypeError('CRITICAL: params.comment must be a string when provided.');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }

  const normalizedReason = params.stateReason !== undefined
    ? normalizeIssueStateReason(params.stateReason)
    : 'COMPLETED';
  const targetType = normalizedReason === 'NOT_PLANNED' ? 'canceled' : 'completed';

  const result = await updateLinearIssue(
    canonicalRoot,
    { issueId: params.issueId, issueKey: params.issueKey, workflowState: targetType },
    options
  );

  if (typeof params.comment === 'string' && params.comment.trim()) {
    const { apiKey } = resolveMutationCredentialsAndConfig(canonicalRoot, options);
    await executeLinearGraphQl(
      apiKey,
      LINEAR_COMMENT_CREATE_MUTATION,
      { input: { issueId: result.issue.id, body: params.comment.trim() } },
      options
    );
  }

  return { canonicalRoot: result.canonicalRoot, issue: result.issue };
}

/**
 * Reopens a Linear issue by transitioning it to the team's `unstarted` workflow state
 * (falling back to `backlog` or `started`), optionally posting a comment, and immediately
 * updating `.solony/linear-issues.json`.
 *
 * @param {string} canonicalRoot
 * @param {{ issueKey?: string, issueId?: string, workflowState?: string, comment?: string }} params
 * @param {object} [options={}]
 * @returns {Promise<{ canonicalRoot: string, issue: object }>}
 */
export async function reopenLinearIssue(canonicalRoot, params, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!isPlainObject(params)) {
    throw new TypeError('CRITICAL: params must be a non-null plain object.');
  }
  const issueRef = params.issueId || params.issueKey;
  if (typeof issueRef !== 'string' || !issueRef.trim()) {
    throw new TypeError('CRITICAL: params.issueKey or params.issueId must be a non-empty string.');
  }
  if (params.comment !== undefined && typeof params.comment !== 'string') {
    throw new TypeError('CRITICAL: params.comment must be a string when provided.');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }

  const { root, apiKey } = resolveMutationCredentialsAndConfig(canonicalRoot, options);
  let snapshot = readCachedLinearIssues(root);
  const currentIssue = await resolveTargetIssueForMutationAsync(apiKey, snapshot, issueRef, options);
  const teamId = currentIssue.team?.id || snapshot?.team?.id || null;

  let states = Array.isArray(snapshot?.workflowStates) ? snapshot.workflowStates : [];
  if (teamId && states.length === 0) {
    const meta = await fetchLinearTeamMetaAsync(apiKey, teamId, options);
    states = meta.workflowStates;
    if (snapshot) {
      snapshot = { ...snapshot, workflowStates: states, labels: meta.labels };
      writeCachedLinearIssues(root, snapshot);
    }
  }

  let targetState = params.workflowState;
  if (!targetState) {
    const preferred = states.find((s) => s.type === 'unstarted')
      || states.find((s) => s.type === 'backlog')
      || states.find((s) => s.type === 'started');
    targetState = preferred ? preferred.id : 'unstarted';
  }

  const result = await updateLinearIssue(
    canonicalRoot,
    { issueId: currentIssue.id, workflowState: targetState },
    options
  );

  if (typeof params.comment === 'string' && params.comment.trim()) {
    await executeLinearGraphQl(
      apiKey,
      LINEAR_COMMENT_CREATE_MUTATION,
      { input: { issueId: result.issue.id, body: params.comment.trim() } },
      options
    );
  }

  return { canonicalRoot: result.canonicalRoot, issue: result.issue };
}
