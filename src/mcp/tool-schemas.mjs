/**
 * JSON Schemas for the Solony MCP tools (MCP `tools/list` payload).
 * Handlers live in `solony-mcp-server.mjs`; validation is enforced again server-side (fail fast).
 */

const WORKSPACE_PROPERTY = Object.freeze({
  workspacePath: {
    type: 'string',
    description: 'Absolute path to any directory inside the Solony workspace (repo root or a linked .solony/worktrees/<slug> checkout).'
  }
});

const TARGET_PROPERTIES = Object.freeze({
  ...WORKSPACE_PROPERTY,
  conversationId: {
    type: 'string',
    description: 'Antigravity conversation id of the session to read or mutate (usually your own conversation id).'
  }
});

const SINGLE_ISSUE_PROPERTY = Object.freeze({
  description: 'Single issue reference: a GitHub positive integer (56) or "#56" string, or a Linear issue key ("AXI-12").',
  anyOf: [
    { type: 'integer', minimum: 1 },
    { type: 'string' }
  ]
});

const ISSUES_PROPERTY = Object.freeze({
  description: 'Issue reference(s): a GitHub positive integer (8) or "#8" string, a Linear issue key ("AXI-12"), a comma-separated string ("#8, #9" or "AXI-12, AXI-13"), or an array of them.',
  anyOf: [
    { type: 'integer', minimum: 1 },
    { type: 'string' },
    { type: 'array', items: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'string' }] }, minItems: 1 }
  ]
});

/** @type {ReadonlyArray<{ name: string, description: string, inputSchema: Record<string, unknown> }>} */
export const TOOLS = Object.freeze([
  {
    name: 'solony_get_workspace_config',
    description: 'Read Solony workspace configuration from .solony/workspace.json (workspaceId, name, description, enabled, issueTracker ("github", "linear", or a registered provider id), optional Linear binding { team, project, githubSync }, and optional custom issueViews).',
    inputSchema: {
      type: 'object',
      properties: { ...WORKSPACE_PROPERTY },
      required: ['workspacePath'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_update_workspace_config',
    description: 'Update Solony workspace metadata (name, description, enabled), issueTracker ("github", "linear", or a registered provider id), optional Linear project binding ({ team, project, githubSync }, or null to unbind), and/or custom Saved Views (issueViews, or null to clear) in .solony/workspace.json.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        name: { type: 'string', description: 'Updated workspace display name.' },
        description: { type: 'string', description: 'Updated workspace description.' },
        enabled: { type: 'boolean', description: 'Whether Solony hooks are enabled for this workspace.' },
        defaultBranchStrategy: {
          type: ['string', 'null'],
          enum: ['isolated_worktree', 'current_branch', null],
          description: 'Default branch & worktree strategy for new worker launches ("isolated_worktree" or "current_branch", or null to reset to "isolated_worktree").'
        },
        issueTracker: {
          type: ['string', 'null'],
          description: 'Active issue tracker backend for this workspace: "github", "linear", or any registered IssueTrackerProvider id (null resets to "github"). Unknown ids are rejected.'
        },
        milestoneSource: {
          type: ['string', 'null'],
          enum: ['auto', 'linear', 'github', null],
          description: 'Milestone source for Issues overview grouping ("auto" = Linear if bound else GitHub, "linear", or "github"; null resets to "auto").'
        },
        linear: {
          type: ['object', 'null'],
          description: 'Optional Linear project binding ({ team?, project?, githubSync? }), or null to remove binding.',
          properties: {
            team: { type: ['string', 'null'], description: 'Linear team key or name (e.g. "ENG").' },
            project: { type: ['string', 'null'], description: 'Linear project name or id (e.g. "Solony").' },
            githubSync: { type: 'boolean', description: 'Whether two-way Linear <-> GitHub issue sync is enabled (default true).' }
          },
          additionalProperties: false
        },
        issueViews: {
          type: ['array', 'null'],
          description: 'Optional custom Saved Views for the Issues tab ([{ id?, name, query }]), or null to clear custom views.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Optional view slug id.' },
              name: { type: 'string', description: 'Display name of the saved view.' },
              query: { type: 'string', description: 'GitHub/Solony search query for the view (e.g. "is:open priority:<=P2 label:bug").' }
            },
            required: ['name', 'query'],
            additionalProperties: false
          }
        }
      },
      required: ['workspacePath'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_get_session',
    description: 'Read the stored Solony session record (tier, title, issues, progress, git state) for a conversation.',
    inputSchema: {
      type: 'object',
      properties: { ...TARGET_PROPERTIES },
      required: ['workspacePath', 'conversationId'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_attach_issue',
    description: 'Attach one or more GitHub issues to a Solony session. Merges with existing issues, keeps issue/issues/issuesExplicit consistent, and syncs the sidebar title ([#..] Title).',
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
    description: 'Update a Solony session title and/or tier (ATOMIC to promote, SCRATCH_LOCKED to demote). Syncs the sidebar title.',
    inputSchema: {
      type: 'object',
      properties: {
        ...TARGET_PROPERTIES,
        title: { type: 'string', description: 'Plain human title without [#..] tags (tags are added automatically).' },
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
  },
  {
    name: 'solony_get_available_models',
    description: 'List available Antigravity execution models, canonical model:<tag> shorthand tags, and the currently active model id (30s cached unless refresh=true).',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: {
          type: 'string',
          description: 'Optional Solony workspace path (accepted for consistency across Solony MCP tools).'
        },
        refresh: {
          type: 'boolean',
          description: 'When true, clears the 30s model catalog cache before scanning.'
        }
      },
      required: [],
      additionalProperties: false
    }
  },
  {
    name: 'solony_list_issues',
    description: 'List GitHub issues and bundle summaries for the workspace from Solony GitHub integration, optionally filtered by state, category, wave, bundle, or priority, and optionally sorted by execution wave.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        state: { type: 'string', enum: ['OPEN', 'CLOSED', 'ALL'], description: 'Filter by issue state (default ALL).' },
        type: { type: 'string', enum: ['bug', 'feature', 'task'], description: 'Filter by categorized issue type.' },
        wave: { type: ['integer', 'string'], description: 'Optional execution wave filter (e.g. 1, 2, "1", or "wave:1").' },
        bundle: { type: 'string', description: 'Optional issue bundle slug filter (e.g. "when-ui" or "bundle:when-ui").' },
        priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3', 'P4'], description: 'Optional priority filter (P0-P4).' },
        sortBy: { type: 'string', enum: ['default', 'wave'], description: 'Optional sort order ("wave" sorts open issues naturally by wave:<N> with un-waved open issues after waved ones).' },
        forceRefresh: { type: 'boolean', description: 'When true, bypasses the in-memory cache, queries gh, and updates .solony/issues.json.' }
      },
      required: ['workspacePath'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_create_issue',
    description: 'Create a new issue in the active workspace tracker (GitHub via gh or Linear via GraphQL) with a required, validated model:<tag> label (plus optional P0-P4, wave:<INTEGER>, and bundle:<slug> labels) and immediately refresh the local cache.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        title: { type: 'string', description: 'Issue title (non-empty single-line string).' },
        body: { type: ['string', 'null'], description: 'Optional markdown issue body.' },
        modelTag: {
          type: 'string',
          description: 'Required execution model tag or exact model id from solony_get_available_models (base tag, effort-qualified "<tag>-<low|medium|high|xhigh|max>", "model:<tag>", or Orchestrator variant) matching task complexity and delegation scope.'
        },
        wave: {
          type: ['integer', 'string', 'null'],
          description: 'Optional execution wave positive integer (e.g. 1, 2, or "wave:1"); attaches and auto-creates a wave:<INTEGER> GitHub label.'
        },
        bundle: {
          type: ['string', 'null'],
          description: 'Optional issue bundle slug (e.g. "when-ui" or "bundle:when-ui") to group related issues for a single worker; attaches and auto-creates a bundle:<slug> GitHub label.'
        },
        priority: {
          type: ['string', 'null'],
          description: 'Optional priority level ("P0", "P1", "P2", "P3", or "P4"; defaults to P2 in triage rules); attaches and auto-creates the priority GitHub label.'
        },
        labels: {
          type: ['string', 'array', 'null'],
          items: { type: 'string' },
          description: 'Optional additional non-directive labels (e.g. ["enhancement"] or "bug, ui").'
        }
      },
      required: ['workspacePath', 'title', 'modelTag'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_update_issue',
    description: 'Update an existing issue in the active workspace tracker (GitHub #N or Linear AXI-N): title, body, labels, modelTag, wave, bundle, and/or priority.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        issueNumber: SINGLE_ISSUE_PROPERTY,
        title: { type: ['string', 'null'], description: 'Updated issue title.' },
        body: { type: ['string', 'null'], description: 'Updated markdown issue body.' },
        modelTag: {
          type: ['string', 'null'],
          description: 'Updated execution model tag or exact model id from solony_get_available_models (base tag, effort-qualified "<tag>-<low|medium|high|xhigh|max>", "model:<tag>", or Orchestrator variant) when scope/complexity changes.'
        },
        wave: {
          type: ['integer', 'string', 'null'],
          description: 'Execution wave positive integer (e.g. 1, 2, or "wave:1") to set/swap wave:<INTEGER>, or null to remove wave:* labels.'
        },
        bundle: {
          type: ['string', 'null'],
          description: 'Issue bundle slug (e.g. "when-ui" or "bundle:when-ui") to set/swap bundle:<slug>, or null to unbundle (remove bundle:* labels).'
        },
        priority: {
          type: ['string', 'null'],
          description: 'Priority level ("P0", "P1", "P2", "P3", or "P4") to set/swap and auto-create the priority label, or null to clear existing P0-P4 priority labels.'
        },
        addLabels: {
          type: ['string', 'array', 'null'],
          items: { type: 'string' },
          description: 'Optional non-directive labels to add.'
        },
        removeLabels: {
          type: ['string', 'array', 'null'],
          items: { type: 'string' },
          description: 'Optional labels to remove.'
        }
      },
      required: ['workspacePath', 'issueNumber'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_close_issue',
    description: 'Close an issue in the active workspace tracker (GitHub #N or Linear AXI-N) with an optional closing comment and immediately refresh the local cache.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        issueNumber: SINGLE_ISSUE_PROPERTY,
        comment: { type: ['string', 'null'], description: 'Optional closing comment.' }
      },
      required: ['workspacePath', 'issueNumber'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_reopen_issue',
    description: 'Reopen a closed issue in the active workspace tracker (GitHub #N or Linear AXI-N) with an optional comment and immediately refresh the local cache.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        issueNumber: SINGLE_ISSUE_PROPERTY,
        comment: { type: ['string', 'null'], description: 'Optional comment.' }
      },
      required: ['workspacePath', 'issueNumber'],
      additionalProperties: false
    }
  }
]);
