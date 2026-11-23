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
  description: 'Single GitHub issue reference: a positive integer (56) or a "#56" string.',
  anyOf: [
    { type: 'integer', minimum: 1 },
    { type: 'string' }
  ]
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
    name: 'solony_get_workspace_config',
    description: 'Read Solony workspace configuration from .solony/workspace.json (workspaceId, name, description, enabled, and optional Linear binding { team, project, githubSync }).',
    inputSchema: {
      type: 'object',
      properties: { ...WORKSPACE_PROPERTY },
      required: ['workspacePath'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_update_workspace_config',
    description: 'Update Solony workspace metadata (name, description, enabled) and/or optional Linear project binding ({ team, project, githubSync }, or null to unbind) in .solony/workspace.json.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        name: { type: 'string', description: 'Updated workspace display name.' },
        description: { type: 'string', description: 'Updated workspace description.' },
        enabled: { type: 'boolean', description: 'Whether Solony hooks are enabled for this workspace.' },
        linear: {
          type: ['object', 'null'],
          description: 'Optional Linear project binding ({ team?, project?, githubSync? }), or null to remove binding.',
          properties: {
            team: { type: ['string', 'null'], description: 'Linear team key or name (e.g. "ENG").' },
            project: { type: ['string', 'null'], description: 'Linear project name or id (e.g. "Solony").' },
            githubSync: { type: 'boolean', description: 'Whether two-way Linear <-> GitHub issue sync is enabled (default true).' }
          },
          additionalProperties: false
        }
      },
      required: ['workspacePath'],
      additionalProperties: false
    }
  },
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
  },
  {
    name: 'solony_get_roadmap',
    description: 'Read the structured workspace roadmap (R# milestones, R#.# subtasks, statuses, execution waves, recommended models, target dates, and linked #N GitHub issues).',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        status: { type: 'string', enum: ['PLANNED', 'IN_PROGRESS', 'SHIPPED'], description: 'Optional milestone status filter.' },
        wave: { type: ['string', 'number'], description: 'Optional execution wave filter (e.g. 1, "1", "1a", "2.1").' },
        sortBy: { type: 'string', enum: ['default', 'wave'], description: 'Optional sort order ("wave" sorts naturally by [wave:N] with un-waved items last).' }
      },
      required: ['workspacePath'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_set_roadmap_status',
    description: 'Set a roadmap milestone (R#) or subtask (R#.#) status to PLANNED ([ ]), IN_PROGRESS ([/]), or SHIPPED ([x]) with parent-child rollup.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        id: { type: 'string', description: 'Roadmap milestone or subtask id (e.g. "R25" or "R25.1").' },
        status: { type: 'string', enum: ['PLANNED', 'IN_PROGRESS', 'SHIPPED'] },
        cascadeSubTasks: { type: 'boolean', description: 'When true on a top-level milestone, apply the status to all child subtasks too.' }
      },
      required: ['workspacePath', 'id', 'status'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_add_roadmap_item',
    description: 'Add a new milestone (R#) or subtask (R#.#) to .solony/ROADMAP.md without disturbing existing markdown prose.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        title: { type: 'string', description: 'Single-line title for the new milestone or subtask.' },
        id: { type: ['string', 'null'], description: 'Optional explicit id ("R26" or "R25.3"); auto-assigned when omitted.' },
        parentId: { type: ['string', 'null'], description: 'Parent milestone id (e.g. "R25") when adding a subtask with an auto-assigned id.' },
        status: { type: 'string', enum: ['PLANNED', 'IN_PROGRESS', 'SHIPPED'], description: 'Initial status (default PLANNED).' },
        issues: ISSUES_PROPERTY,
        wave: {
          type: ['string', 'number', 'null'],
          description: 'Optional sortable execution wave identifier (e.g. 1, "1", "1a", "2.1"); saved inline as [wave:<N>].'
        },
        recommendedModel: {
          type: ['string', 'null'],
          description: 'Optional recommended execution model tag or id (e.g. "hydrogen", "carbon", "carbon-high", or "gemini-4-carbon-medium"); saved inline as [model:<tag>].'
        },
        targetDate: { type: ['string', 'null'], description: 'Optional target date (YYYY-MM or YYYY-MM-DD) for top-level milestones.' },
        timeframe: { type: ['string', 'null'], description: 'Optional timeframe label (e.g. "Q4 2026") for top-level milestones.' }
      },
      required: ['workspacePath', 'title'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_set_roadmap_wave',
    description: 'Set, update, or clear (null) the inline [wave:<N>] execution wave tag on an existing roadmap milestone (R#) or subtask (R#.#).',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        id: { type: 'string', description: 'Roadmap milestone or subtask id (e.g. "R51" or "R51.1").' },
        wave: {
          type: ['string', 'number', 'null'],
          description: 'Sortable wave identifier (e.g. 1, "2", "1a", "2.1"), or null to clear.'
        }
      },
      required: ['workspacePath', 'id', 'wave'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_set_roadmap_model',
    description: 'Set, update, or clear (null) the inline [model:<tag>] execution model recommendation on an existing roadmap milestone (R#) or subtask (R#.#).',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        id: { type: 'string', description: 'Roadmap milestone or subtask id (e.g. "R40" or "R40.1").' },
        recommendedModel: {
          type: ['string', 'null'],
          description: 'Canonical model tag (e.g. "hydrogen", "carbon", "argon", "flash", "hydrogen-high"), exact model id, or null to clear.'
        }
      },
      required: ['workspacePath', 'id', 'recommendedModel'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_get_available_models',
    description: 'List available Antigravity execution models, canonical [model:<tag>] shorthand tags, and the currently active model id (30s cached unless refresh=true).',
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
    name: 'solony_link_roadmap_issue',
    description: 'Link or unlink GitHub [#N] issue tags on an existing roadmap milestone or subtask.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        id: { type: 'string', description: 'Target milestone or subtask id (e.g. "R25" or "R25.1").' },
        issues: ISSUES_PROPERTY,
        action: { type: 'string', enum: ['add', 'remove'], description: 'Whether to add (default) or remove the issue tag(s).' }
      },
      required: ['workspacePath', 'id', 'issues'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_list_issues',
    description: 'List GitHub issues and bundle summaries for the workspace from Solony GitHub integration, optionally filtered by state, category, wave, or bundle, and optionally sorted by execution wave.',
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
    description: 'Create a new GitHub issue via gh with a required, validated model:<tag> label (plus optional wave:<INTEGER> and bundle:<slug> labels, auto-creating missing labels in GitHub) and immediately refresh .solony/issues.json.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        title: { type: 'string', description: 'Issue title (non-empty single-line string).' },
        body: { type: ['string', 'null'], description: 'Optional markdown issue body.' },
        modelTag: {
          type: 'string',
          description: 'Required execution model tag (e.g. "hydrogen", "neon", "carbon", "model:hydrogen", or exact model id) matching task complexity.'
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
    description: 'Update an existing GitHub issue via gh (title, body, labels, modelTag, wave, and/or bundle). Validates modelTag/wave/bundle, auto-creates missing labels in GitHub, and swaps or clears (null) old model:*, wave:*, and bundle:* labels so at most one of each remains.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        issueNumber: SINGLE_ISSUE_PROPERTY,
        title: { type: ['string', 'null'], description: 'Updated issue title.' },
        body: { type: ['string', 'null'], description: 'Updated markdown issue body.' },
        modelTag: {
          type: ['string', 'null'],
          description: 'Updated execution model tag (e.g. "hydrogen", "neon", "carbon", or exact model id) when scope/complexity changes.'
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
    description: 'Close a GitHub issue via gh (with optional closing comment) and immediately refresh .solony/issues.json so the Solony UI updates.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        issueNumber: SINGLE_ISSUE_PROPERTY,
        comment: { type: ['string', 'null'], description: 'Optional closing comment passed to gh issue close --comment.' }
      },
      required: ['workspacePath', 'issueNumber'],
      additionalProperties: false
    }
  },
  {
    name: 'solony_reopen_issue',
    description: 'Reopen a closed GitHub issue via gh (with optional comment) and immediately refresh .solony/issues.json so the Solony UI updates.',
    inputSchema: {
      type: 'object',
      properties: {
        ...WORKSPACE_PROPERTY,
        issueNumber: SINGLE_ISSUE_PROPERTY,
        comment: { type: ['string', 'null'], description: 'Optional comment passed to gh issue reopen --comment.' }
      },
      required: ['workspacePath', 'issueNumber'],
      additionalProperties: false
    }
  }
]);
