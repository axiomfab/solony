(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  /**
   * Single-model family base strength hierarchy (Issue #210):
   *   orchestrator > opus / carbon > neon > sonnet > helium > hydrogen > legacy (argon, gpt-oss, flash)
   *
   * Spaced generously so effort tier bonuses (1..5), catalog effort-ceiling metadata (0..2000),
   * and catalog position tie-breakers (1..400) never cross known family boundaries.
   */
  const KNOWN_MODEL_FAMILY_RANKS = Object.freeze({
    opus: 90000,
    carbon: 85000,
    neon: 75000,
    sonnet: 65000,
    helium: 55000,
    hydrogen: 40000,
    argon: 30000,
    'gpt-oss': 20000,
    flash: 10000
  });

  const ORCHESTRATOR_BASE_RANK = 200000;
  /** Default base rank for unseen/future models: above lightweight (helium/hydrogen/legacy), below flagship/mid-high (sonnet/neon/carbon/opus). */
  const UNKNOWN_MODEL_BASE_RANK = 60000;

  const EFFORT_TIER_RANKS = Object.freeze({
    low: 1,
    medium: 2,
    high: 3,
    xhigh: 4,
    max: 5
  });

  const EFFORT_CEILING_BONUSES = Object.freeze({
    low: 0,
    medium: 500,
    high: 1000,
    xhigh: 1500,
    max: 2000
  });

  const TRAILING_EFFORT_RE = /(?:[-_\s]+|\(\s*)(low|medium|high|xhigh|max)\s*\)?$/;
  const KNOWN_FAMILY_ORDER = ['opus', 'carbon', 'neon', 'sonnet', 'helium', 'hydrogen', 'argon', 'gpt-oss', 'flash'];

  /**
   * Normalizes a raw model tag, model ID, or display label and extracts its effort tier.
   * @param {string} raw
   * @returns {{ normalized: string, effort: string, effortBonus: number, hasExplicitEffort: boolean }}
   */
  function normalizeTagAndEffort(raw) {
    let clean = raw.trim().toLowerCase().replace(/^model:\s*/i, '').trim();
    if (!clean || clean === 'default') {
      return { normalized: '', effort: 'medium', effortBonus: 0, hasExplicitEffort: false };
    }

    let effort = 'medium';
    let hasExplicitEffort = false;
    const effortMatch = clean.match(TRAILING_EFFORT_RE);
    if (effortMatch) {
      effort = effortMatch[1];
      hasExplicitEffort = true;
      clean = clean.slice(0, effortMatch.index).trim();
    }

    const normalized = clean
      .replace(/[_()\s]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');

    return {
      normalized,
      effort,
      effortBonus: EFFORT_TIER_RANKS[effort] || EFFORT_TIER_RANKS.medium,
      hasExplicitEffort
    };
  }

  /**
   * Finds the highest-priority known model family token in a normalized model string.
   * @param {string} normalized
   * @returns {string|null}
   */
  function detectKnownFamily(normalized) {
    if (!normalized) return null;
    if (/(?:^|[-./])gpt-oss(?:$|[-./])/.test(normalized)) {
      return 'gpt-oss';
    }
    const tokens = normalized.split(/[-./]+/).filter(Boolean);
    const tokenSet = new Set(tokens);
    for (const family of KNOWN_FAMILY_ORDER) {
      if (family === 'gpt-oss') continue;
      if (tokenSet.has(family)) return family;
    }
    return null;
  }

  /**
   * Extracts a canonical family key for an arbitrary (possibly unseen/future) model identifier
   * so variants like `gemini-5-krypton-low` and `gemini-5-krypton-xhigh` group together.
   * @param {string} normalizedWithoutEffort
   * @returns {string}
   */
  function extractCanonicalFamilyKey(normalizedWithoutEffort) {
    if (!normalizedWithoutEffort) return '';
    let key = normalizedWithoutEffort;
    key = key.replace(/^gemini-pro-orchestrator(?:-|$)/, '');
    key = key.replace(/^orchestrator(?:-|$)/, '');
    key = key.replace(/^gemini-(?:\d+(?:\.\d+)*-)?/, '');
    key = key.replace(/^claude-/, '');
    key = key.replace(/-\d+(?:-\d+)*$/, '');
    key = key.replace(/^-+|-+$/g, '');
    return key || normalizedWithoutEffort;
  }

  /**
   * Inspects the live model catalog (`availableModels`) to derive capability metadata
   * (orchestrator role, highest supported effort tier, and earliest catalog position)
   * for a given normalized model identifier or family.
   *
   * @param {string} normalized
   * @param {Array<{ id?: string, label?: string, badge?: string }>} availableModels
   * @returns {{ matched: boolean, isOrchestrator: boolean, effortCeiling: string|null, firstIndex: number, totalModels: number }}
   */
  function inspectCatalogMetadata(normalized, availableModels) {
    const empty = {
      matched: false,
      isOrchestrator: false,
      effortCeiling: null,
      firstIndex: -1,
      totalModels: Array.isArray(availableModels) ? availableModels.length : 0
    };
    if (!normalized || !Array.isArray(availableModels) || availableModels.length === 0) {
      return empty;
    }

    const targetFamily = extractCanonicalFamilyKey(normalized);
    let matched = false;
    let isOrchestrator = false;
    let highestEffortRank = 0;
    let effortCeiling = null;
    let firstIndex = -1;

    for (let i = 0; i < availableModels.length; i += 1) {
      const entry = availableModels[i];
      if (!entry || typeof entry !== 'object') continue;
      const entryId = typeof entry.id === 'string' ? entry.id.trim() : '';
      const entryLabel = typeof entry.label === 'string' ? entry.label.trim() : '';
      if (!entryId && !entryLabel) continue;

      const parsedId = entryId ? normalizeTagAndEffort(entryId) : { normalized: '', effort: 'medium', hasExplicitEffort: false };
      const parsedLabel = entryLabel ? normalizeTagAndEffort(entryLabel) : { normalized: '', effort: 'medium', hasExplicitEffort: false };

      const idFamily = extractCanonicalFamilyKey(parsedId.normalized);
      const labelFamily = extractCanonicalFamilyKey(parsedLabel.normalized);

      const isDirectMatch = (parsedId.normalized && parsedId.normalized === normalized)
        || (parsedLabel.normalized && parsedLabel.normalized === normalized);
      const isFamilyMatch = Boolean(targetFamily) && (
        (idFamily && idFamily === targetFamily)
        || (labelFamily && labelFamily === targetFamily)
      );

      if (!isDirectMatch && !isFamilyMatch) continue;

      matched = true;
      if (firstIndex === -1) {
        firstIndex = i;
      }
      if (
        /^orchestrator\b/i.test(entryLabel)
        || parsedId.normalized.includes('orchestrator')
        || parsedLabel.normalized.includes('orchestrator')
      ) {
        isOrchestrator = true;
      }

      const detectedEffort = parsedId.hasExplicitEffort
        ? parsedId.effort
        : (parsedLabel.hasExplicitEffort ? parsedLabel.effort : null);
      if (detectedEffort) {
        const effRank = EFFORT_TIER_RANKS[detectedEffort] || 0;
        if (effRank > highestEffortRank) {
          highestEffortRank = effRank;
          effortCeiling = detectedEffort;
        }
      }
    }

    return {
      matched,
      isOrchestrator,
      effortCeiling,
      firstIndex,
      totalModels: availableModels.length
    };
  }

  /**
   * Ranks a single (non-orchestrator) normalized model identifier using the known family
   * strength table first, and falling back to live catalog capability metadata + catalog
   * position tie-breaking for unseen/future models.
   *
   * @param {string} normalized
   * @param {Array<{ id?: string, label?: string, badge?: string }>} [availableModels]
   * @returns {number}
   */
  function computeSingleModelBaseRank(normalized, availableModels) {
    const knownFamily = detectKnownFamily(normalized);
    if (knownFamily) {
      return KNOWN_MODEL_FAMILY_RANKS[knownFamily];
    }

    let rank = UNKNOWN_MODEL_BASE_RANK;
    const meta = inspectCatalogMetadata(normalized, availableModels);
    if (meta.matched) {
      if (meta.effortCeiling && EFFORT_CEILING_BONUSES[meta.effortCeiling] !== undefined) {
        rank += EFFORT_CEILING_BONUSES[meta.effortCeiling];
      }
      if (meta.firstIndex >= 0 && meta.totalModels > 0) {
        const posBonus = Math.max(1, 400 - Math.floor((meta.firstIndex * 399) / Math.max(1, meta.totalModels)));
        rank += posBonus;
      }
    }
    return rank;
  }

  /**
   * Computes a numeric strength/complexity rank for a `model:<tag>` shorthand, full model ID,
   * or display label so bundled/multi-issue launches select the strongest recommended model.
   *
   * Hierarchy:
   *   `orchestrator` > `opus` > `carbon` > `neon` > `sonnet` > `helium` > `hydrogen` > legacy (`argon`, `gpt-oss`, `flash`)
   * Effort tiers break ties within the same family:
   *   `low` < `medium` (default) < `high` < `xhigh` < `max`
   *
   * Unseen/future models default above lightweight models (`helium`/`hydrogen`/legacy) and use
   * live catalog capability metadata (orchestrator role, supported effort ceiling) with catalog
   * position as a secondary tie-breaker.
   *
   * @param {string|null|undefined} modelTag
   * @param {Array<{ id?: string, label?: string, badge?: string }>|null|undefined} [availableModels]
   * @returns {number}
   */
  function rankModelComplexity(modelTag, availableModels) {
    if (modelTag === null || modelTag === undefined) return 0;
    if (typeof modelTag !== 'string') {
      throw new TypeError('CRITICAL: modelTag must be a string, null, or undefined.');
    }
    if (availableModels !== undefined && availableModels !== null && !Array.isArray(availableModels)) {
      throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
    }

    const { normalized, effortBonus } = normalizeTagAndEffort(modelTag);
    if (!normalized) return 0;

    const catalogList = Array.isArray(availableModels) ? availableModels : [];
    const tokens = normalized.split(/[-./]+/).filter(Boolean);
    const hasOrchestratorToken = tokens.includes('orchestrator');
    const catalogMeta = (!hasOrchestratorToken && catalogList.length > 0)
      ? inspectCatalogMetadata(normalized, catalogList)
      : null;
    const isOrchestrator = hasOrchestratorToken || Boolean(catalogMeta && catalogMeta.isOrchestrator);

    if (isOrchestrator) {
      let variant = normalized
        .replace(/^gemini-pro-orchestrator(?:-|$)/, '')
        .replace(/^orchestrator(?:-|$)/, '')
        .replace(/(?:^|-)orchestrator(?:-|$)/, '-')
        .replace(/^-+|-+$/g, '');
      // Bare `orchestrator` / `gemini-pro-orchestrator` corresponds to Orchestrator (Carbon)
      if (!variant) {
        variant = 'carbon';
      }
      const variantBaseRank = computeSingleModelBaseRank(variant, catalogList);
      return ORCHESTRATOR_BASE_RANK + variantBaseRank + effortBonus;
    }

    return computeSingleModelBaseRank(normalized, catalogList) + effortBonus;
  }

  root.SolonyModelRanking = {
    KNOWN_MODEL_FAMILY_RANKS,
    ORCHESTRATOR_BASE_RANK,
    UNKNOWN_MODEL_BASE_RANK,
    EFFORT_TIER_RANKS,
    rankModelComplexity
  };
})();
