/**
 * JSON Schemas for the Solony MCP tools (MCP `tools/list` payload).
 * Handlers live in `solony-mcp-server.mjs`; validation is enforced again server-side (fail fast).
 */

const TARGET_PROPERTIES = Object.freeze({
  workspacePath: {
    type: 'string',
    description: 'Absolute path to any directory inside the Solony workspace (repo root or a linked .solony/worktrees/<slug> checkout).'
  },
  conversationId: {
    type: 'string',
    description: 'Antigravity conversation id of the session to read or mutate (usually your own conversation id).'
  }
});

const ISSUES_PROPERTY = Object.freeze({
  description: 'GitHub issue reference(s): a positive integer (8), a "#8" string, a comma-separated string ("#8, #9"), or an array of them.',
  anyOf: [
    { type: 'integer', minimum: 1 },
    { type: 'string' },
    { type: 'array', items: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'string' }] }, minItems: 1 }
  ]
});

/** @type {ReadonlyArray<{ name: string, description: string, inputSchema: Record<string, unknown> }>} */
export const TOOLS = Object.freeze([
  {
    name: 'solony_get_session',
    description: 'Read the stored Solony session record (tier, title, roadmapItemId, issues, progress, git state) for a conversation.',
    inputSchema: {
      type: 'object',
      properties: { ...TARGET_PROPERTIES },
      required: ['workspacePath', 'conversationId'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_attach_issue',
    description: 'Attach one or more GitHub issues to a Solony session. Merges with existing issues, keeps issue/issues/issuesExplicit consistent, and syncs the sidebar title ([R..][#..] Title).',
    inputSchema: {
      type: 'object',
      properties: { ...TARGET_PROPERTIES, issues: ISSUES_PROPERTY },
      required: ['workspacePath', 'conversationId', 'issues'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_detach_issue',
    description: 'Detach one or more GitHub issues from a Solony session. Fails if an issue is not attached. Detaching the last issue marks the session as explicitly issue-free.',
    inputSchema: {
      type: 'object',
      properties: { ...TARGET_PROPERTIES, issues: ISSUES_PROPERTY },
      required: ['workspacePath', 'conversationId', 'issues'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_update_session',
    description: 'Update a Solony session title, roadmap milestone link, and/or tier (ATOMIC to promote, SCRATCH_LOCKED to demote). Syncs the sidebar title.',
    inputSchema: {
      type: 'object',
      properties: {
        ...TARGET_PROPERTIES,
        title: { type: 'string', description: 'Plain human title without [R..]/[#..] tags (tags are added automatically).' },
        roadmapItemId: { type: ['string', 'null'], description: 'Roadmap milestone id like "R20" or "R3.1"; null unlinks.' },
        tier: { type: 'string', enum: ['ATOMIC', 'SCRATCH_LOCKED'] }
      },
      required: ['workspacePath', 'conversationId'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_set_progress',
    description: 'Record an authoritative progress checkpoint for a Solony session (shown on the Solony board). Prefer this over the "[Solony Progress: ...]" text tag.',
    inputSchema: {
      type: 'object',
      properties: {
        ...TARGET_PROPERTIES,
        percent: { type: 'integer', minimum: 0, maximum: 100 },
        status: { type: 'string', enum: ['IN_PROGRESS', 'WAITING_FOR_USER', 'BLOCKED', 'COMPLETED'] },
        reason: { type: 'string', description: 'One-sentence justification for the checkpoint.' }
      },
      required: ['workspacePath', 'conversationId', 'percent', 'status', 'reason'],
      additionalProperties: false
    }
  }
]);
