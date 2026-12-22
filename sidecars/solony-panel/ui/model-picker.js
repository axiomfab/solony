(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  const EFFORT_TIER_ORDER = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
  const EFFORT_TIER_LABELS = Object.freeze({
    low: Object.freeze({ label: 'Low', shortLabel: 'Low' }),
    medium: Object.freeze({ label: 'Medium', shortLabel: 'Med' }),
    high: Object.freeze({ label: 'High', shortLabel: 'High' }),
    xhigh: Object.freeze({ label: 'XHigh', shortLabel: 'XHigh' }),
    max: Object.freeze({ label: 'Max', shortLabel: 'Max' })
  });

  const FALLBACK_MODEL_GROUPS = Object.freeze([
    Object.freeze({
      tag: 'neon',
      label: 'Gemini Neon',
      badge: 'New',
      isVariantGroup: false,
      resolvedModelId: 'gemini-4-neon-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'neon-low', modelId: 'gemini-4-neon-low', fullLabel: 'Gemini Neon (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'neon-medium', modelId: 'gemini-4-neon-medium', fullLabel: 'Gemini Neon (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'neon-high', modelId: 'gemini-4-neon-high', fullLabel: 'Gemini Neon (High)' }),
        Object.freeze({ effort: 'xhigh', label: 'XHigh', shortLabel: 'XHigh', tag: 'neon-xhigh', modelId: 'gemini-4-neon-xhigh', fullLabel: 'Gemini Neon (XHigh)' })
      ])
    }),
    Object.freeze({
      tag: 'carbon',
      label: 'Gemini Carbon',
      badge: null,
      isVariantGroup: false,
      resolvedModelId: 'gemini-4-carbon-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'carbon-low', modelId: 'gemini-4-carbon-low', fullLabel: 'Gemini Carbon (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'carbon-medium', modelId: 'gemini-4-carbon-medium', fullLabel: 'Gemini Carbon (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'carbon-high', modelId: 'gemini-4-carbon-high', fullLabel: 'Gemini Carbon (High)' })
      ])
    }),
    Object.freeze({
      tag: 'helium',
      label: 'Gemini Helium',
      badge: 'New',
      isVariantGroup: false,
      resolvedModelId: 'gemini-helium-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'helium-low', modelId: 'gemini-helium-low', fullLabel: 'Gemini Helium (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'helium-medium', modelId: 'gemini-helium-medium', fullLabel: 'Gemini Helium (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'helium-high', modelId: 'gemini-helium-high', fullLabel: 'Gemini Helium (High)' }),
        Object.freeze({ effort: 'xhigh', label: 'XHigh', shortLabel: 'XHigh', tag: 'helium-xhigh', modelId: 'gemini-helium-xhigh', fullLabel: 'Gemini Helium (XHigh)' })
      ])
    }),
    Object.freeze({
      tag: 'hydrogen',
      label: 'Gemini Hydrogen',
      badge: null,
      isVariantGroup: false,
      resolvedModelId: 'gemini-4-hydrogen-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'hydrogen-low', modelId: 'gemini-4-hydrogen-low', fullLabel: 'Gemini Hydrogen (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'hydrogen-medium', modelId: 'gemini-4-hydrogen-medium', fullLabel: 'Gemini Hydrogen (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'hydrogen-high', modelId: 'gemini-4-hydrogen-high', fullLabel: 'Gemini Hydrogen (High)' }),
        Object.freeze({ effort: 'xhigh', label: 'XHigh', shortLabel: 'XHigh', tag: 'hydrogen-xhigh', modelId: 'gemini-4-hydrogen-xhigh', fullLabel: 'Gemini Hydrogen (XHigh)' })
      ])
    }),
    Object.freeze({
      tag: 'orchestrator',
      label: 'Orchestrator',
      badge: 'New',
      isVariantGroup: true,
      resolvedModelId: 'gemini-pro-orchestrator-neon',
      tiers: Object.freeze([
        Object.freeze({ effort: 'neon', label: 'Neon', shortLabel: 'Neon', tag: 'orchestrator-neon', modelId: 'gemini-pro-orchestrator-neon', fullLabel: 'Orchestrator (Neon)' }),
        Object.freeze({ effort: 'carbon', label: 'Carbon', shortLabel: 'Carbon', tag: 'orchestrator', modelId: 'gemini-pro-orchestrator', fullLabel: 'Orchestrator (Carbon)' })
      ])
    }),
    Object.freeze({
      tag: 'opus',
      label: 'Claude Opus 5.5',
      badge: null,
      isVariantGroup: false,
      resolvedModelId: 'claude-opus-5-5-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'opus-low', modelId: 'claude-opus-5-5-low', fullLabel: 'Claude Opus 5.5 (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'opus-medium', modelId: 'claude-opus-5-5-medium', fullLabel: 'Claude Opus 5.5 (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'opus-high', modelId: 'claude-opus-5-5-high', fullLabel: 'Claude Opus 5.5 (High)' })
      ])
    }),
    Object.freeze({
      tag: 'sonnet',
      label: 'Claude Sonnet 5.5',
      badge: null,
      isVariantGroup: false,
      resolvedModelId: 'claude-sonnet-5-5-medium',
      tiers: Object.freeze([
        Object.freeze({ effort: 'low', label: 'Low', shortLabel: 'Low', tag: 'sonnet-low', modelId: 'claude-sonnet-5-5-low', fullLabel: 'Claude Sonnet 5.5 (Low)' }),
        Object.freeze({ effort: 'medium', label: 'Medium', shortLabel: 'Med', tag: 'sonnet-medium', modelId: 'claude-sonnet-5-5-medium', fullLabel: 'Claude Sonnet 5.5 (Medium)' }),
        Object.freeze({ effort: 'high', label: 'High', shortLabel: 'High', tag: 'sonnet-high', modelId: 'claude-sonnet-5-5-high', fullLabel: 'Claude Sonnet 5.5 (High)' })
      ])
    })
  ]);

  const COMBOBOX_CHEVRON_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatVariantLabel(rawVariant) {
    return String(rawVariant || '')
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join(' ');
  }

  function formatFallbackModelLabel(modelId, availableModels = []) {
    if (root.SolonyCards && typeof root.SolonyCards.formatModelDisplayLabel === 'function') {
      try {
        const formatted = root.SolonyCards.formatModelDisplayLabel(modelId, availableModels);
        if (formatted) return formatted;
      } catch {
        // Fall back to local formatter
      }
    }
    if (typeof modelId !== 'string' || !modelId.trim()) return '';
    const clean = modelId.trim();
    const lower = clean.toLowerCase();
    for (const item of availableModels) {
      if (item && typeof item.id === 'string' && item.id.trim().toLowerCase() === lower) {
        if (typeof item.label === 'string' && item.label.trim()) return item.label.trim();
      }
    }
    if (lower === 'gemini-pro-orchestrator') return 'Orchestrator (Carbon)';
    const orchMatch = clean.match(/^gemini-pro-orchestrator-([a-z0-9._-]+)$/i);
    if (orchMatch) return `Orchestrator (${formatVariantLabel(orchMatch[1])})`;
    const tierMap = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
    const claudeMatch = clean.match(/^claude-([a-z]+)-(\d+)-(\d+)-(low|medium|high|xhigh|max)$/i);
    if (claudeMatch) {
      const fam = claudeMatch[1].charAt(0).toUpperCase() + claudeMatch[1].slice(1).toLowerCase();
      return `Claude ${fam} ${claudeMatch[2]}.${claudeMatch[3]} (${tierMap[claudeMatch[4].toLowerCase()] || claudeMatch[4]})`;
    }
    const gemVerMatch = clean.match(/^gemini-([0-9.]+)-([a-z0-9-]+)-(low|medium|high|xhigh|max)$/i);
    if (gemVerMatch) {
      return `Gemini ${gemVerMatch[1]} ${formatVariantLabel(gemVerMatch[2])} (${tierMap[gemVerMatch[3].toLowerCase()] || gemVerMatch[3]})`;
    }
    const gemUnverMatch = clean.match(/^gemini-([a-z][a-z0-9-]*)-(low|medium|high|xhigh|max)$/i);
    if (gemUnverMatch) {
      return `Gemini ${formatVariantLabel(gemUnverMatch[1])} (${tierMap[gemUnverMatch[2].toLowerCase()] || gemUnverMatch[2]})`;
    }
    return clean;
  }

  function resolveCurrentModelId(cleanCurrent, availableModels) {
    if (!cleanCurrent) return null;
    const direct = availableModels.find(
      (m) => m && typeof m.id === 'string' && m.id.trim().toLowerCase() === cleanCurrent
    );
    if (direct) return direct.id.trim();

    if (root.SolonyModals && typeof root.SolonyModals.resolveModelIdForTag === 'function') {
      try {
        return root.SolonyModals.resolveModelIdForTag(
          cleanCurrent,
          availableModels.length > 0 ? availableModels : undefined
        );
      } catch {
        return null;
      }
    }
    return null;
  }

  /**
   * Groups `availableModels` into unified model family rows with ordered thinking/effort
   * tiers (`Low | Med | High | XHigh | Max`) and grouped `Orchestrator` variant pills
   * (`Neon | Carbon`), marking the active family and tier/variant from `currentSelection`
   * (either a `model:<tag>` shorthand or a full Antigravity model ID).
   *
   * @param {Array<{ id: string, label?: string, badge?: string }>} [availableModels=[]]
   * @param {string|null|undefined} [currentSelection=null]
   * @param {{ includeFallback?: boolean }} [opts={}]
   * @returns {Array<{
   *   tag: string,
   *   label: string,
   *   badge: string|null,
   *   isVariantGroup: boolean,
   *   resolvedModelId: string|null,
   *   tiers: Array<{ effort: string, label: string, shortLabel: string, tag: string, modelId: string, fullLabel: string, isSelected: boolean }>,
   *   selectedTier: string|null,
   *   isSelected: boolean,
   *   isLegacy: boolean
   * }>}
   */
  function buildUnifiedModelGroups(availableModels = [], currentSelection = null, opts = {}) {
    if (!Array.isArray(availableModels)) {
      throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
    }
    if (currentSelection !== null && currentSelection !== undefined && typeof currentSelection !== 'string') {
      throw new TypeError('CRITICAL: currentSelection must be a string, null, or undefined.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }

    const cleanCurrent = typeof currentSelection === 'string'
      ? currentSelection.trim().toLowerCase().replace(/^model:\s*/i, '')
      : '';
    const currentResolvedId = resolveCurrentModelId(cleanCurrent, availableModels);

    const rawEntries = [];
    const entryByTag = new Map();
    const stripEffortSuffix = (lbl) => String(lbl || '').replace(/\s*\((Low|Medium|High|XHigh|Max)\)\s*$/i, '').trim();

    for (const m of availableModels) {
      if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id.trim()) continue;
      const id = m.id.trim();
      const lower = id.toLowerCase();
      const rawLabel = typeof m.label === 'string' && m.label.trim()
        ? m.label.trim()
        : formatFallbackModelLabel(id, availableModels);
      const badge = typeof m.badge === 'string' && m.badge.trim() ? m.badge.trim() : null;

      let groupTag = '';
      let displayLabel = '';
      let isVariantGroup = false;
      let tierKey = null;
      let tierLabel = '';
      let tierShortLabel = '';
      let tierTag = '';

      if (lower === 'gemini-pro-orchestrator') {
        groupTag = 'orchestrator';
        displayLabel = 'Orchestrator';
        isVariantGroup = true;
        tierKey = 'carbon';
        tierLabel = 'Carbon';
        tierShortLabel = 'Carbon';
        tierTag = 'orchestrator';
      } else {
        const orchMatch = lower.match(/^gemini-pro-orchestrator-([a-z0-9._-]+)$/);
        const claudeMatch = lower.match(/^claude-([a-z]+)-\d+-\d+-(low|medium|high|xhigh|max)$/);
        const geminiVersionedMatch = lower.match(/^gemini-[0-9.]+-([a-z0-9-]+)-(low|medium|high|xhigh|max)$/);
        const geminiUnversionedMatch = lower.match(/^gemini-([a-z][a-z0-9-]*)-(low|medium|high|xhigh|max)$/);

        if (orchMatch) {
          groupTag = 'orchestrator';
          displayLabel = 'Orchestrator';
          isVariantGroup = true;
          const variantSlug = orchMatch[1];
          const variantName = formatVariantLabel(variantSlug);
          tierKey = variantSlug;
          tierLabel = variantName;
          tierShortLabel = variantName;
          tierTag = `orchestrator-${variantSlug}`;
        } else if (lower.includes('gpt-oss')) {
          groupTag = 'gpt-oss';
          displayLabel = stripEffortSuffix(rawLabel) || 'GPT-OSS 120B';
        } else if (claudeMatch) {
          groupTag = claudeMatch[1];
          tierKey = claudeMatch[2];
          const tierMeta = EFFORT_TIER_LABELS[tierKey] || { label: tierKey, shortLabel: tierKey };
          tierLabel = tierMeta.label;
          tierShortLabel = tierMeta.shortLabel;
          tierTag = `${groupTag}-${tierKey}`;
          displayLabel = stripEffortSuffix(rawLabel) || `Claude ${formatVariantLabel(groupTag)}`;
        } else if (geminiVersionedMatch) {
          groupTag = geminiVersionedMatch[1];
          tierKey = geminiVersionedMatch[2];
          const tierMeta = EFFORT_TIER_LABELS[tierKey] || { label: tierKey, shortLabel: tierKey };
          tierLabel = tierMeta.label;
          tierShortLabel = tierMeta.shortLabel;
          tierTag = `${groupTag}-${tierKey}`;
          displayLabel = stripEffortSuffix(rawLabel) || `Gemini ${formatVariantLabel(groupTag)}`;
        } else if (geminiUnversionedMatch) {
          groupTag = geminiUnversionedMatch[1];
          tierKey = geminiUnversionedMatch[2];
          const tierMeta = EFFORT_TIER_LABELS[tierKey] || { label: tierKey, shortLabel: tierKey };
          tierLabel = tierMeta.label;
          tierShortLabel = tierMeta.shortLabel;
          tierTag = `${groupTag}-${tierKey}`;
          displayLabel = stripEffortSuffix(rawLabel) || `Gemini ${formatVariantLabel(groupTag)}`;
        } else {
          groupTag = lower;
          displayLabel = stripEffortSuffix(rawLabel) || id;
        }
      }

      if (!groupTag) continue;
      let group = entryByTag.get(groupTag);
      if (!group) {
        let resolvedId = id;
        if (!isVariantGroup && root.SolonyModals && typeof root.SolonyModals.resolveModelIdForTag === 'function') {
          try {
            resolvedId = root.SolonyModals.resolveModelIdForTag(groupTag, availableModels) || id;
          } catch {
            resolvedId = id;
          }
        }
        group = {
          tag: groupTag,
          label: displayLabel,
          badge,
          isVariantGroup,
          resolvedModelId: resolvedId,
          tiers: [],
          _seenTiers: new Set()
        };
        entryByTag.set(groupTag, group);
        rawEntries.push(group);
      } else if (!group.badge && badge) {
        group.badge = badge;
      }

      if (tierKey && !group._seenTiers.has(tierKey)) {
        group._seenTiers.add(tierKey);
        group.tiers.push({
          effort: tierKey,
          label: tierLabel,
          shortLabel: tierShortLabel,
          tag: tierTag,
          modelId: id,
          fullLabel: rawLabel || `${group.label} (${tierLabel})`
        });
      }
    }

    for (const entry of rawEntries) {
      delete entry._seenTiers;
      if (!entry.isVariantGroup) {
        entry.tiers.sort((a, b) => {
          const ia = EFFORT_TIER_ORDER.indexOf(a.effort);
          const ib = EFFORT_TIER_ORDER.indexOf(b.effort);
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
        const preferredDefault = entry.tiers.find((t) => t.effort === 'medium') || entry.tiers[0];
        if (preferredDefault && (!entry.resolvedModelId || !entry.tiers.some((t) => t.modelId === entry.resolvedModelId))) {
          entry.resolvedModelId = preferredDefault.modelId;
        }
      } else if (entry.tiers.length > 0 && !entry.resolvedModelId) {
        entry.resolvedModelId = entry.tiers[0].modelId;
      }
    }

    const baseList = rawEntries.length > 0
      ? rawEntries
      : FALLBACK_MODEL_GROUPS.map((item) => ({
          ...item,
          tiers: Array.isArray(item.tiers) ? item.tiers.map((t) => ({ ...t })) : []
        }));

    let matchedAny = false;
    const groups = baseList.map((entry) => {
      let selectedTier = null;
      const tiers = (Array.isArray(entry.tiers) ? entry.tiers : []).map((t) => {
        const tierSelected = Boolean(cleanCurrent) && (
          t.tag.toLowerCase() === cleanCurrent
          || t.modelId.toLowerCase() === cleanCurrent
          || (Boolean(currentResolvedId) && t.modelId.toLowerCase() === currentResolvedId.toLowerCase())
        );
        if (tierSelected) {
          selectedTier = t.effort;
        }
        return { ...t, isSelected: tierSelected };
      });
      const isSelected = Boolean(cleanCurrent) && (
        Boolean(selectedTier)
        || entry.tag.toLowerCase() === cleanCurrent
        || (Boolean(currentResolvedId) && entry.resolvedModelId && entry.resolvedModelId.toLowerCase() === currentResolvedId.toLowerCase())
      );
      if (isSelected) matchedAny = true;
      return { ...entry, tiers, selectedTier, isSelected, isLegacy: false };
    });

    if (cleanCurrent && !matchedAny) {
      const customLabel = formatFallbackModelLabel(currentResolvedId || cleanCurrent, availableModels) || cleanCurrent;
      groups.unshift({
        tag: cleanCurrent,
        label: customLabel,
        badge: 'Legacy',
        isVariantGroup: false,
        resolvedModelId: currentResolvedId || cleanCurrent,
        tiers: [],
        selectedTier: null,
        isSelected: true,
        isLegacy: true
      });
    }

    return groups;
  }

  /**
   * Renders the shared Option A unified grouped model + thinking-level/variant menu HTML
   * used by both the Issues tab inline picker (`surface: 'issue'`) and the Launch Worker
   * Session modal combobox (`surface: 'modal'`).
   *
   * @param {Array<object>} groups
   * @param {{
   *   surface?: 'issue'|'modal',
   *   issueAttrId?: string,
   *   issueKey?: string,
   *   pickerId?: string,
   *   menuId?: string,
   *   isOpen?: boolean,
   *   showClear?: boolean,
   *   isClearSelected?: boolean
   * }} [opts={}]
   * @returns {string}
   */
  function renderUnifiedModelMenuHtml(groups, opts = {}) {
    if (!Array.isArray(groups)) {
      throw new TypeError('CRITICAL: groups must be an Array.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }

    const surface = opts.surface === 'modal' ? 'modal' : 'issue';
    const isModal = surface === 'modal';
    const attrId = typeof opts.issueAttrId === 'string' ? opts.issueAttrId : '';
    const issueKey = typeof opts.issueKey === 'string' && opts.issueKey.trim() ? opts.issueKey.trim() : attrId;
    const pickerId = typeof opts.pickerId === 'string' && opts.pickerId.trim() ? opts.pickerId.trim() : 'lw-model';
    const menuId = typeof opts.menuId === 'string' && opts.menuId.trim() ? opts.menuId.trim() : `${pickerId}-menu`;
    const isOpen = opts.isOpen !== undefined ? Boolean(opts.isOpen) : !isModal;
    const showClear = opts.showClear !== undefined ? Boolean(opts.showClear) : !isModal;
    const isClearSelected = Boolean(opts.isClearSelected);

    const rowsHtml = groups.map((opt) => {
      const badgeHtml = opt.badge
        ? `<span class="sol-model-badge${opt.isLegacy ? ' is-legacy' : ''}">${escapeHtml(opt.badge)}</span>`
        : '';

      if (Array.isArray(opt.tiers) && opt.tiers.length > 0) {
        const tierPills = opt.tiers.map((tier) => {
          const dataAttrs = isModal
            ? `data-modal-model-select="${escapeHtml(pickerId)}" data-model-id="${escapeHtml(tier.modelId)}" data-model-label="${escapeHtml(tier.fullLabel)}"`
            : `data-issue-model-set="${escapeHtml(attrId)}" data-model-tag="${escapeHtml(tier.tag)}"`;
          return `
            <button type="button" class="issue-model-tier-pill${tier.isSelected ? ' is-selected' : ''} sol-model-tier-pill" role="menuitemradio" aria-checked="${tier.isSelected ? 'true' : 'false'}" ${dataAttrs} title="${escapeHtml(tier.fullLabel)}" aria-label="${escapeHtml(tier.fullLabel)}">${escapeHtml(tier.shortLabel)}</button>
          `.trim();
        }).join('');

        const defaultTier = opt.tiers.find((t) => t.modelId === opt.resolvedModelId) || opt.tiers[0];
        const headerDataAttrs = isModal
          ? `data-modal-model-select="${escapeHtml(pickerId)}" data-model-id="${escapeHtml(defaultTier ? defaultTier.modelId : (opt.resolvedModelId || ''))}" data-model-label="${escapeHtml(defaultTier ? defaultTier.fullLabel : opt.label)}"`
          : `data-issue-model-set="${escapeHtml(attrId)}" data-model-tag="${escapeHtml(opt.isVariantGroup && defaultTier ? defaultTier.tag : opt.tag)}"`;
        const headerTitle = defaultTier ? `${defaultTier.fullLabel}` : `${opt.label} (Default)`;

        return `
          <div class="issue-model-family-row${opt.isSelected ? ' is-selected' : ''} sol-model-family-row" role="group" aria-label="${escapeHtml(opt.label)}">
            <button type="button" class="issue-model-family-btn${opt.isSelected ? ' is-selected' : ''} sol-model-family-btn" role="menuitemradio" aria-checked="${opt.isSelected ? 'true' : 'false'}" ${headerDataAttrs} title="${escapeHtml(headerTitle)}">
              <span class="issue-picker-option-label">${escapeHtml(opt.label)}</span>
              ${badgeHtml}
              <span class="issue-picker-check" aria-hidden="true">${opt.isSelected ? '✓' : ''}</span>
            </button>
            <div class="issue-model-tier-group sol-model-tier-group" role="presentation">${tierPills}</div>
          </div>
        `.trim();
      }

      const singleDataAttrs = isModal
        ? `data-modal-model-select="${escapeHtml(pickerId)}" data-model-id="${escapeHtml(opt.resolvedModelId || opt.tag)}" data-model-label="${escapeHtml(opt.label)}"`
        : `data-issue-model-set="${escapeHtml(attrId)}" data-model-tag="${escapeHtml(opt.tag)}"`;

      return `
        <button type="button" class="issue-inline-picker-option sol-model-single-option${opt.isSelected ? ' is-selected' : ''}${opt.isLegacy ? ' is-legacy' : ''}" role="menuitemradio" aria-checked="${opt.isSelected ? 'true' : 'false'}" ${singleDataAttrs}>
          <span class="issue-picker-option-label">${escapeHtml(opt.label)}</span>
          ${badgeHtml}
          <span class="issue-picker-check" aria-hidden="true">${opt.isSelected ? '✓' : ''}</span>
        </button>
      `.trim();
    }).join('\n');

    const clearHtml = showClear
      ? `
          <div class="issue-inline-picker-divider" role="separator"></div>
          <button type="button" class="issue-inline-picker-option is-clear${isClearSelected ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${isClearSelected ? 'true' : 'false'}" data-issue-model-set="${escapeHtml(attrId)}" data-model-tag="">
            <span class="issue-picker-option-label">Default / Clear</span>
            <span class="issue-picker-check" aria-hidden="true">${isClearSelected ? '✓' : ''}</span>
          </button>
        `.trim()
      : '';

    if (isModal) {
      return `
        <div id="${escapeHtml(menuId)}" class="issue-inline-picker-menu issue-model-menu sol-model-menu sol-modal-model-menu${isOpen ? '' : ' hidden'}" data-modal-model-menu="${escapeHtml(pickerId)}" role="menu" aria-label="Select AI Model">
          ${rowsHtml}
        </div>
      `.trim();
    }

    return `
      <div class="issue-inline-picker-menu issue-model-menu sol-model-menu" data-issue-picker-menu="model:${escapeHtml(attrId)}" role="menu" aria-label="Set AI model for ${escapeHtml(issueKey)}">
        ${rowsHtml}
        ${clearHtml}
      </div>
    `.trim();
  }

  /**
   * Renders the Launch Worker modal `AI Model` custom combobox (hidden input `#inp-lw-model`
   * + styled trigger button + shared grouped model popover).
   *
   * @param {{
   *   pickerId?: string,
   *   inputId?: string,
   *   availableModels?: Array<{ id: string, label?: string, badge?: string }>,
   *   selectedModelId?: string,
   *   isPreselected?: boolean
   * }} [opts={}]
   * @returns {string}
   */
  function renderModalModelComboboxHtml(opts = {}) {
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (opts.availableModels !== undefined && !Array.isArray(opts.availableModels)) {
      throw new TypeError('CRITICAL: opts.availableModels must be an Array when provided.');
    }
    if (opts.inputId !== undefined && (typeof opts.inputId !== 'string' || !opts.inputId.trim())) {
      throw new TypeError('CRITICAL: opts.inputId must be a non-empty string when provided.');
    }

    const pickerId = typeof opts.pickerId === 'string' && opts.pickerId.trim() ? opts.pickerId.trim() : 'lw-model';
    const inputId = typeof opts.inputId === 'string' && opts.inputId.trim() ? opts.inputId.trim() : 'inp-lw-model';
    const triggerId = `btn-${pickerId}-trigger`;
    const labelId = `${pickerId}-trigger-label`;
    const menuId = `${pickerId}-menu`;
    const availableModels = Array.isArray(opts.availableModels) ? opts.availableModels : [];
    const selectedModelId = typeof opts.selectedModelId === 'string' && opts.selectedModelId.trim()
      ? opts.selectedModelId.trim()
      : (availableModels[0]?.id || 'gemini-4-neon-medium');
    const isPreselected = Boolean(opts.isPreselected);

    const groups = buildUnifiedModelGroups(availableModels, selectedModelId);
    const displayLabel = formatFallbackModelLabel(selectedModelId, availableModels) || selectedModelId;
    const menuHtml = renderUnifiedModelMenuHtml(groups, {
      surface: 'modal',
      pickerId,
      menuId,
      isOpen: false,
      showClear: false
    });

    return `
      <div class="sol-model-combobox" id="${escapeHtml(pickerId)}-wrap" data-modal-model-picker="${escapeHtml(pickerId)}">
        <input type="hidden" id="${escapeHtml(inputId)}" value="${escapeHtml(selectedModelId)}"${isPreselected ? ' class="is-model-preselected"' : ''} />
        <button type="button" id="${escapeHtml(triggerId)}" class="sol-model-combobox-trigger${isPreselected ? ' is-model-preselected' : ''}" role="combobox" aria-haspopup="menu" aria-expanded="false" aria-controls="${escapeHtml(menuId)}" data-modal-model-toggle="${escapeHtml(pickerId)}" title="${escapeHtml(displayLabel)}">
          <span class="sol-model-combobox-label" id="${escapeHtml(labelId)}">${escapeHtml(displayLabel)}</span>
          <span class="sol-model-combobox-chevron" aria-hidden="true">${COMBOBOX_CHEVRON_SVG}</span>
        </button>
        ${menuHtml}
      </div>
    `.trim();
  }

  /**
   * Mounts interactive click, keyboard, outside-click, and viewport-clamping behavior on a
   * modal model combobox rendered by {@link renderModalModelComboboxHtml}.
   *
   * @param {Document} doc
   * @param {{
   *   pickerId?: string,
   *   inputId?: string,
   *   availableModels?: Array<{ id: string, label?: string, badge?: string }>,
   *   onChange?: (modelId: string) => void
   * }} [opts={}]
   * @returns {{
   *   getValue: () => string,
   *   setValue: (modelId: string, silent?: boolean) => void,
   *   setPreselected: (isPreselected: boolean) => void,
   *   updateModels: (nextModels: Array<{ id: string, label?: string, badge?: string }>) => void,
   *   open: () => void,
   *   close: (restoreFocus?: boolean) => void,
   *   isOpen: () => boolean,
   *   destroy: () => void
   * }}
   */
  function mountModalModelPicker(doc, opts = {}) {
    if (!doc || typeof doc.getElementById !== 'function') {
      throw new TypeError('CRITICAL: doc must be a valid document object with getElementById.');
    }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (opts.onChange !== undefined && typeof opts.onChange !== 'function') {
      throw new TypeError('CRITICAL: opts.onChange must be a function when provided.');
    }

    const pickerId = typeof opts.pickerId === 'string' && opts.pickerId.trim() ? opts.pickerId.trim() : 'lw-model';
    const inputId = typeof opts.inputId === 'string' && opts.inputId.trim() ? opts.inputId.trim() : 'inp-lw-model';
    const triggerId = `btn-${pickerId}-trigger`;
    const labelId = `${pickerId}-trigger-label`;
    const menuId = `${pickerId}-menu`;

    let models = Array.isArray(opts.availableModels) ? opts.availableModels : [];
    let openState = false;
    let destroyed = false;
    let portaled = false;
    let cachedMenuEl = null;

    const getWrap = () => doc.getElementById(`${pickerId}-wrap`);
    const getInput = () => doc.getElementById(inputId);
    const getTrigger = () => doc.getElementById(triggerId);
    const getLabel = () => doc.getElementById(labelId);
    const getMenu = () => {
      const found = doc.getElementById(menuId);
      if (found) {
        cachedMenuEl = found;
        return found;
      }
      return cachedMenuEl;
    };

    const getViewport = () => {
      const vw = (typeof window !== 'undefined' && window.innerWidth > 0)
        ? window.innerWidth
        : (doc.documentElement && doc.documentElement.clientWidth > 0 ? doc.documentElement.clientWidth : 0);
      const vh = (typeof window !== 'undefined' && window.innerHeight > 0)
        ? window.innerHeight
        : (doc.documentElement && doc.documentElement.clientHeight > 0 ? doc.documentElement.clientHeight : 0);
      return { width: vw, height: vh };
    };

    const clearFloatingStyles = (menuEl) => {
      if (!menuEl || !menuEl.style) return;
      menuEl.style.position = '';
      menuEl.style.top = '';
      menuEl.style.bottom = '';
      menuEl.style.left = '';
      menuEl.style.right = '';
      menuEl.style.width = '';
      menuEl.style.maxHeight = '';
      menuEl.style.zIndex = '';
    };

    const portalMenuToBody = (menuEl) => {
      if (!menuEl || portaled) return;
      if (doc.body && typeof doc.body.appendChild === 'function' && menuEl.parentNode !== doc.body) {
        doc.body.appendChild(menuEl);
        portaled = true;
        if (menuEl.classList && typeof menuEl.classList.add === 'function') {
          menuEl.classList.add('is-portaled');
        }
      }
    };

    const restoreMenuFromBody = (menuEl, wrapEl) => {
      if (!menuEl) return;
      if (menuEl.classList && typeof menuEl.classList.remove === 'function') {
        menuEl.classList.remove('is-portaled');
      }
      clearFloatingStyles(menuEl);
      if (portaled) {
        if (wrapEl && typeof wrapEl.appendChild === 'function' && wrapEl.isConnected !== false) {
          wrapEl.appendChild(menuEl);
        } else if (typeof menuEl.remove === 'function') {
          menuEl.remove();
        } else if (menuEl.parentNode && typeof menuEl.parentNode.removeChild === 'function') {
          menuEl.parentNode.removeChild(menuEl);
        }
        portaled = false;
      }
    };

    const getValue = () => {
      const inp = getInput();
      return inp && typeof inp.value === 'string' ? inp.value : '';
    };

    const syncTriggerLabel = (modelId) => {
      const displayLabel = formatFallbackModelLabel(modelId, models) || modelId;
      const labelEl = getLabel();
      if (labelEl) labelEl.textContent = displayLabel;
      const triggerEl = getTrigger();
      if (triggerEl && typeof triggerEl.setAttribute === 'function') {
        triggerEl.setAttribute('title', displayLabel);
      } else if (triggerEl) {
        triggerEl.title = displayLabel;
      }
    };

    const renderMenuContents = () => {
      const menuEl = getMenu();
      if (!menuEl) return;
      const groups = buildUnifiedModelGroups(models, getValue());
      const fullHtml = renderUnifiedModelMenuHtml(groups, {
        surface: 'modal',
        pickerId,
        menuId,
        isOpen: openState,
        showClear: false
      });
      // Extract inner content between the outer menu wrapper tags
      const firstGt = fullHtml.indexOf('>');
      const lastClose = fullHtml.lastIndexOf('</div>');
      if (firstGt !== -1 && lastClose > firstGt) {
        menuEl.innerHTML = fullHtml.slice(firstGt + 1, lastClose);
      }
      bindMenuButtons(menuEl);
    };

    const positionMenu = () => {
      const menuEl = getMenu();
      if (!menuEl || !menuEl.classList) return;
      const triggerEl = getTrigger();
      const viewport = getViewport();
      if (viewport.width <= 0 || viewport.height <= 0) return;

      const pad = 8;
      const gap = 4;

      if (triggerEl && typeof triggerEl.getBoundingClientRect === 'function' && menuEl.style) {
        const triggerRect = triggerEl.getBoundingClientRect();
        const menuWidth = Math.min(
          312,
          Math.max(200, viewport.width - pad * 2),
          Math.max(triggerRect.width || 0, 260)
        );
        const clampedLeft = Math.max(
          pad,
          Math.min(Math.round(triggerRect.left), Math.max(pad, Math.round(viewport.width - menuWidth - pad)))
        );
        const downTop = Math.max(pad, Math.round(triggerRect.bottom + gap));

        menuEl.style.position = 'fixed';
        menuEl.style.zIndex = '110';
        menuEl.style.left = `${clampedLeft}px`;
        menuEl.style.right = 'auto';
        menuEl.style.width = `${Math.round(menuWidth)}px`;
        menuEl.style.top = `${downTop}px`;
        menuEl.style.bottom = 'auto';
        menuEl.style.maxHeight = '320px';

        let opensUp = false;
        if (
          root.SolonyPrimitives
          && typeof root.SolonyPrimitives.clampFloatingElementToViewport === 'function'
          && typeof menuEl.getBoundingClientRect === 'function'
        ) {
          try {
            const clamped = root.SolonyPrimitives.clampFloatingElementToViewport(menuEl, viewport);
            opensUp = Boolean(clamped && clamped.opensUp);
          } catch {
            // Fall back to space comparison below
            const spaceBelow = viewport.height - triggerRect.bottom - gap - pad;
            const spaceAbove = triggerRect.top - gap - pad;
            opensUp = spaceBelow < 240 && spaceAbove > spaceBelow;
          }
        } else {
          const spaceBelow = viewport.height - triggerRect.bottom - gap - pad;
          const spaceAbove = triggerRect.top - gap - pad;
          opensUp = spaceBelow < 240 && spaceAbove > spaceBelow;
          if (opensUp) menuEl.classList.add('opens-up');
          else menuEl.classList.remove('opens-up');
        }

        if (opensUp) {
          const maxAbove = Math.max(120, Math.floor(triggerRect.top - gap - pad));
          menuEl.style.top = 'auto';
          menuEl.style.bottom = `${Math.max(pad, Math.round(viewport.height - triggerRect.top + gap))}px`;
          menuEl.style.maxHeight = `${Math.min(320, maxAbove)}px`;
        } else {
          const maxBelow = Math.max(120, Math.floor(viewport.height - triggerRect.bottom - gap - pad));
          menuEl.style.top = `${downTop}px`;
          menuEl.style.bottom = 'auto';
          menuEl.style.maxHeight = `${Math.min(320, maxBelow)}px`;
        }
        return;
      }

      if (
        root.SolonyPrimitives
        && typeof root.SolonyPrimitives.clampFloatingElementToViewport === 'function'
        && typeof menuEl.getBoundingClientRect === 'function'
      ) {
        try {
          root.SolonyPrimitives.clampFloatingElementToViewport(menuEl, viewport);
        } catch {
          // Ignore clamping errors in headless/mocked environments
        }
      }
    };

    const onViewportResize = () => {
      if (!openState || destroyed) return;
      positionMenu();
    };

    const onScroll = (e) => {
      if (!openState || destroyed) return;
      const menuEl = getMenu();
      const target = e && e.target;
      if (menuEl && target && (target === menuEl || (typeof menuEl.contains === 'function' && menuEl.contains(target)))) {
        return;
      }
      const triggerEl = getTrigger();
      const modalBody = doc.getElementById('modal-body');
      if (
        modalBody
        && triggerEl
        && typeof modalBody.getBoundingClientRect === 'function'
        && typeof triggerEl.getBoundingClientRect === 'function'
      ) {
        const bodyRect = modalBody.getBoundingClientRect();
        const trigRect = triggerEl.getBoundingClientRect();
        if (trigRect.bottom < bodyRect.top || trigRect.top > bodyRect.bottom) {
          close(false);
          return;
        }
      }
      positionMenu();
    };

    const attachFloatingListeners = () => {
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('resize', onViewportResize);
      }
      if (typeof doc.addEventListener === 'function') {
        doc.addEventListener('scroll', onScroll, true);
      }
    };

    const detachFloatingListeners = () => {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('resize', onViewportResize);
      }
      if (typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('scroll', onScroll, true);
      }
    };

    const close = (restoreFocus = false) => {
      if (!openState) return;
      openState = false;
      detachFloatingListeners();
      const menuEl = getMenu();
      const triggerEl = getTrigger();
      const wrapEl = getWrap();
      if (menuEl && menuEl.classList) {
        menuEl.classList.add('hidden');
        menuEl.classList.remove('opens-up', 'opens-left');
      }
      restoreMenuFromBody(menuEl, wrapEl);
      if (wrapEl && wrapEl.classList) {
        wrapEl.classList.remove('is-open');
      }
      if (triggerEl && typeof triggerEl.setAttribute === 'function') {
        triggerEl.setAttribute('aria-expanded', 'false');
      }
      if (restoreFocus && triggerEl && typeof triggerEl.focus === 'function') {
        triggerEl.focus();
      }
    };

    const open = () => {
      if (destroyed) return;
      if (openState) return;
      openState = true;
      renderMenuContents();
      const menuEl = getMenu();
      const triggerEl = getTrigger();
      const wrapEl = getWrap();
      portalMenuToBody(menuEl);
      if (menuEl && menuEl.classList) {
        menuEl.classList.remove('hidden');
      }
      if (wrapEl && wrapEl.classList) {
        wrapEl.classList.add('is-open');
      }
      if (triggerEl && typeof triggerEl.setAttribute === 'function') {
        triggerEl.setAttribute('aria-expanded', 'true');
      }
      positionMenu();
      attachFloatingListeners();
      if (menuEl && typeof menuEl.querySelector === 'function') {
        const selectedItem = menuEl.querySelector('.sol-model-tier-pill.is-selected, [role="menuitemradio"].is-selected, [role="menuitemradio"]');
        if (selectedItem && typeof selectedItem.focus === 'function') {
          selectedItem.focus();
        }
      }
    };

    const setValue = (modelId, silent = true) => {
      const cleanId = typeof modelId === 'string' ? modelId.trim() : '';
      const inp = getInput();
      if (inp) {
        inp.value = cleanId;
      }
      syncTriggerLabel(cleanId);
      if (openState) {
        renderMenuContents();
      }
      if (!silent && typeof opts.onChange === 'function') {
        opts.onChange(cleanId);
      }
    };

    const setPreselected = (isPreselected) => {
      const inp = getInput();
      const triggerEl = getTrigger();
      for (const el of [inp, triggerEl]) {
        if (el && el.classList) {
          if (isPreselected) el.classList.add('is-model-preselected');
          else el.classList.remove('is-model-preselected');
        }
      }
    };

    const bindMenuButtons = (menuEl) => {
      if (!menuEl || typeof menuEl.querySelectorAll !== 'function') return;
      const items = Array.from(menuEl.querySelectorAll('[data-modal-model-select]') || []);
      for (const btn of items) {
        btn.onclick = (e) => {
          if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
          const nextId = typeof btn.getAttribute === 'function' ? (btn.getAttribute('data-model-id') || '') : '';
          if (!nextId) return;
          setValue(nextId, false);
          close(true);
        };
      }
    };

    const onTriggerClick = (e) => {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      if (openState) close(false);
      else open();
    };

    const onTriggerKeyDown = (e) => {
      if (!e) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        open();
      } else if (e.key === 'Escape' && openState) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        close(true);
      }
    };

    const onMenuKeyDown = (e) => {
      if (!e || !openState) return;
      const menuEl = getMenu();
      if (!menuEl || typeof menuEl.querySelectorAll !== 'function') return;
      if (e.key === 'Escape') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        close(true);
        return;
      }
      const items = Array.from(menuEl.querySelectorAll('[role="menuitemradio"]') || []).filter((el) => !el.disabled);
      if (items.length === 0) return;
      const idx = items.indexOf(doc.activeElement);
      let nextIdx = -1;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = idx < 0 ? 0 : (idx + 1) % items.length;
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = idx <= 0 ? items.length - 1 : idx - 1;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = items.length - 1;
      if (nextIdx >= 0 && items[nextIdx] && typeof items[nextIdx].focus === 'function') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        items[nextIdx].focus();
      }
    };

    const onDocClick = (e) => {
      if (!openState || destroyed) return;
      const wrapEl = getWrap();
      const menuEl = getMenu();
      const target = e && e.target;
      if (
        target && (
          (wrapEl && typeof wrapEl.contains === 'function' && wrapEl.contains(target))
          || (menuEl && typeof menuEl.contains === 'function' && menuEl.contains(target))
        )
      ) {
        return;
      }
      close(false);
    };

    const triggerEl = getTrigger();
    if (triggerEl) {
      triggerEl.onclick = onTriggerClick;
      triggerEl.onkeydown = onTriggerKeyDown;
    }
    const menuEl = getMenu();
    if (menuEl) {
      menuEl.onkeydown = onMenuKeyDown;
      bindMenuButtons(menuEl);
    }
    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('click', onDocClick);
    }

    const destroy = () => {
      if (destroyed) return;
      destroyed = true;
      close(false);
      detachFloatingListeners();
      const residualMenuEl = getMenu();
      if (portaled && residualMenuEl) {
        restoreMenuFromBody(residualMenuEl, null);
      }
      cachedMenuEl = null;
      if (typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('click', onDocClick);
      }
    };

    const updateModels = (nextModels) => {
      if (!Array.isArray(nextModels)) {
        throw new TypeError('CRITICAL: nextModels must be an Array.');
      }
      models = nextModels;
      syncTriggerLabel(getValue());
      if (openState) renderMenuContents();
    };

    return {
      getValue,
      setValue,
      setPreselected,
      updateModels,
      open,
      close,
      isOpen: () => openState,
      destroy
    };
  }

  root.SolonyModelPicker = {
    EFFORT_TIER_ORDER,
    EFFORT_TIER_LABELS,
    FALLBACK_MODEL_GROUPS,
    buildUnifiedModelGroups,
    renderUnifiedModelMenuHtml,
    renderModalModelComboboxHtml,
    mountModalModelPicker
  };
})();
