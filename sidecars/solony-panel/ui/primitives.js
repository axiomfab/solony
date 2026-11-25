(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  const dialogStateByDoc = new WeakMap();
  const toastTimerByDoc = new WeakMap();

  function assertValidDoc(doc) {
    if (!doc || typeof doc.getElementById !== 'function') {
      throw new TypeError('CRITICAL: A valid document object with getElementById is required.');
    }
  }

  function isElementHiddenOrDisabled(el) {
    if (!el || typeof el !== 'object') return true;
    if (el.disabled === true || el.hidden === true) return true;
    if (typeof el.getAttribute === 'function') {
      if (el.getAttribute('aria-hidden') === 'true' || el.getAttribute('aria-disabled') === 'true') {
        return true;
      }
    }
    if (el.classList && typeof el.classList.contains === 'function' && el.classList.contains('hidden')) {
      return true;
    }
    let parent = el.parentElement || null;
    while (parent) {
      if (parent.hidden === true) return true;
      if (parent.classList && typeof parent.classList.contains === 'function' && parent.classList.contains('hidden')) {
        return true;
      }
      parent = parent.parentElement || null;
    }
    return false;
  }

  /**
   * Returns ordered keyboard-focusable controls inside a dialog or menu container.
   * @param {Element} containerEl
   * @returns {Element[]}
   */
  function getFocusableModalElements(containerEl) {
    if (!containerEl || typeof containerEl.querySelectorAll !== 'function') {
      throw new TypeError('CRITICAL: containerEl must be a valid DOM element with querySelectorAll.');
    }
    const selector = 'input:not([type="hidden"]), select, textarea, button, a[href], [tabindex]:not([tabindex="-1"])';
    const rawList = Array.from(containerEl.querySelectorAll(selector) || []);
    return rawList.filter((el) => !isElementHiddenOrDisabled(el));
  }

  /**
   * Activates `SolonyDialog` semantics (`role="dialog"`, `aria-modal="true"`), focus trapping,
   * `Escape` dismissal, and smart initial focus (preferring text/select inputs over checkboxes).
   *
   * @param {Document} doc
   * @param {{ onEscape?: () => void, isLocked?: () => boolean, triggerEl?: Element | null }} [opts={}]
   * @returns {{ previousActiveElement: Element | null }}
   */
  function openAccessibleDialog(doc, opts = {}) {
    assertValidDoc(doc);
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (opts.onEscape !== undefined && typeof opts.onEscape !== 'function') {
      throw new TypeError('CRITICAL: opts.onEscape must be a function when provided.');
    }
    if (opts.isLocked !== undefined && typeof opts.isLocked !== 'function') {
      throw new TypeError('CRITICAL: opts.isLocked must be a function when provided.');
    }

    const overlayEl = doc.getElementById('modal-overlay');
    if (!overlayEl) {
      throw new Error('CRITICAL: Modal overlay element (#modal-overlay) is missing.');
    }
    const cardEl = typeof doc.querySelector === 'function' ? doc.querySelector('.modal-card') : null;

    if (typeof overlayEl.setAttribute === 'function') {
      overlayEl.setAttribute('role', 'presentation');
    }
    if (cardEl && typeof cardEl.setAttribute === 'function') {
      cardEl.setAttribute('role', 'dialog');
      cardEl.setAttribute('aria-modal', 'true');
      cardEl.setAttribute('aria-labelledby', 'modal-title');
    }

    const prevState = dialogStateByDoc.get(doc);
    if (prevState && typeof prevState.cleanup === 'function') {
      prevState.cleanup();
    }

    const previousActiveElement = opts.triggerEl !== undefined
      ? opts.triggerEl
      : (doc.activeElement || null);

    const onKeyDown = (event) => {
      if (!event || overlayEl.classList?.contains?.('hidden')) return;
      if (event.key === 'Escape') {
        if (typeof opts.isLocked === 'function' && opts.isLocked()) return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
        if (typeof opts.onEscape === 'function') {
          opts.onEscape();
        }
        return;
      }
      if (event.key === 'Tab' && cardEl && typeof cardEl.querySelectorAll === 'function') {
        const focusables = getFocusableModalElements(cardEl);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = doc.activeElement;
        if (event.shiftKey) {
          if (!active || active === first || (typeof cardEl.contains === 'function' && !cardEl.contains(active))) {
            if (typeof event.preventDefault === 'function') event.preventDefault();
            if (typeof last.focus === 'function') last.focus();
          }
        } else if (active === last) {
          if (typeof event.preventDefault === 'function') event.preventDefault();
          if (typeof first.focus === 'function') first.focus();
        }
      }
    };

    if (typeof doc.addEventListener === 'function' && typeof doc.removeEventListener === 'function') {
      doc.addEventListener('keydown', onKeyDown);
    }

    dialogStateByDoc.set(doc, {
      previousActiveElement,
      cleanup: () => {
        if (typeof doc.removeEventListener === 'function') {
          doc.removeEventListener('keydown', onKeyDown);
        }
      }
    });

    if (typeof doc.querySelector === 'function') {
      const preferredInput = doc.querySelector(
        '#modal-body input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), #modal-body select, #modal-body textarea'
      );
      const confirmBtn = doc.getElementById('modal-confirm');
      const focusTarget = (!isElementHiddenOrDisabled(preferredInput) && preferredInput) || (!isElementHiddenOrDisabled(confirmBtn) && confirmBtn) || null;
      if (focusTarget && typeof focusTarget.focus === 'function') {
        focusTarget.focus();
      }
    }

    return { previousActiveElement };
  }

  /**
   * Detaches dialog keyboard traps and restores focus to the triggering element.
   * @param {Document} doc
   * @returns {Element | null}
   */
  function closeAccessibleDialog(doc) {
    assertValidDoc(doc);
    const state = dialogStateByDoc.get(doc);
    if (!state) return null;
    dialogStateByDoc.delete(doc);
    if (typeof state.cleanup === 'function') {
      state.cleanup();
    }
    const prev = state.previousActiveElement;
    if (prev && typeof prev.focus === 'function' && prev.isConnected !== false) {
      try {
        prev.focus();
      } catch {
        // Ignore detached focus errors in headless/mocked environments
      }
    }
    return prev || null;
  }

  /**
   * Clamps a floating popover/menu inside the sidecar viewport (`opens-up` / `opens-left` + `maxHeight`).
   * @param {Element} menuEl
   * @param {{ width: number, height: number }} viewport
   * @returns {{ opensUp: boolean, opensLeft: boolean }}
   */
  function clampFloatingElementToViewport(menuEl, viewport) {
    if (!menuEl || typeof menuEl.getBoundingClientRect !== 'function' || !menuEl.classList) {
      throw new TypeError('CRITICAL: menuEl must provide getBoundingClientRect and classList.');
    }
    if (
      !viewport ||
      typeof viewport !== 'object' ||
      typeof viewport.width !== 'number' ||
      typeof viewport.height !== 'number' ||
      viewport.width <= 0 ||
      viewport.height <= 0
    ) {
      throw new TypeError('CRITICAL: viewport must provide positive numeric width and height.');
    }

    menuEl.classList.remove('opens-up');
    menuEl.classList.remove('opens-left');

    const rect = menuEl.getBoundingClientRect();
    const pad = 8;
    const opensUp = rect.bottom > viewport.height - pad && rect.top > viewport.height - rect.bottom;
    const opensLeft = rect.right > viewport.width - pad && rect.left > pad;

    if (opensUp) menuEl.classList.add('opens-up');
    if (opensLeft) menuEl.classList.add('opens-left');

    if (menuEl.style) {
      const availH = opensUp ? Math.max(120, rect.bottom - pad * 2) : Math.max(120, viewport.height - rect.top - pad);
      menuEl.style.maxHeight = `${Math.min(320, Math.floor(availH))}px`;
    }

    return { opensUp, opensLeft };
  }

  /**
   * Handles `ArrowDown`, `ArrowUp`, `Home`, and `End` roving keyboard focus inside an open menu.
   * @param {Element} menuEl
   * @param {KeyboardEvent} event
   * @returns {Element | null}
   */
  function navigateMenuKeydown(menuEl, event) {
    if (!menuEl || typeof menuEl.querySelectorAll !== 'function') {
      throw new TypeError('CRITICAL: menuEl must be a valid DOM element with querySelectorAll.');
    }
    if (!event || typeof event.key !== 'string') {
      throw new TypeError('CRITICAL: event must be a KeyboardEvent-like object with a string key.');
    }

    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return null;

    const items = Array.from(
      menuEl.querySelectorAll('[role="menuitem"], [role="option"], .overflow-menu-item, .issue-inline-picker-option') || []
    ).filter((el) => !isElementHiddenOrDisabled(el));
    if (items.length === 0) return null;

    if (typeof event.preventDefault === 'function') event.preventDefault();
    const ownerDoc = menuEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const active = ownerDoc ? ownerDoc.activeElement : null;
    const currentIdx = items.indexOf(active);

    let nextIdx = 0;
    if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = items.length - 1;
    } else if (event.key === 'ArrowDown') {
      nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
    } else if (event.key === 'ArrowUp') {
      nextIdx = currentIdx <= 0 ? items.length - 1 : currentIdx - 1;
    }

    const target = items[nextIdx] || null;
    if (target && typeof target.focus === 'function') {
      target.focus();
    }
    return target;
  }

  /**
   * Shows a viewport-clamped `SolonyTooltip` (`role="tooltip"`) anchored to `targetEl`.
   * @param {Document} doc
   * @param {Element} targetEl
   * @param {string} text
   * @param {{ width: number, height: number }} [viewport]
   * @returns {Element}
   */
  function showTooltipForTarget(doc, targetEl, text, viewport) {
    assertValidDoc(doc);
    if (!targetEl || typeof targetEl.getBoundingClientRect !== 'function') {
      throw new TypeError('CRITICAL: targetEl must provide getBoundingClientRect.');
    }
    if (typeof text !== 'string' || !text.trim()) {
      throw new TypeError('CRITICAL: tooltip text must be a non-empty string.');
    }

    let tipEl = doc.getElementById('solony-tooltip');
    if (!tipEl) {
      if (typeof doc.createElement !== 'function' || !doc.body || typeof doc.body.appendChild !== 'function') {
        throw new Error('CRITICAL: document cannot create or append #solony-tooltip.');
      }
      tipEl = doc.createElement('div');
      tipEl.id = 'solony-tooltip';
      tipEl.className = 'sol-tooltip hidden';
      tipEl.setAttribute('role', 'tooltip');
      doc.body.appendChild(tipEl);
    }

    tipEl.textContent = text.trim();
    tipEl.classList.remove('hidden');
    if (typeof targetEl.setAttribute === 'function') {
      targetEl.setAttribute('aria-describedby', 'solony-tooltip');
    }

    const vw = viewport?.width || (typeof window !== 'undefined' && window.innerWidth) || 800;
    const vh = viewport?.height || (typeof window !== 'undefined' && window.innerHeight) || 600;
    const anchorRect = targetEl.getBoundingClientRect();
    const tipRect = typeof tipEl.getBoundingClientRect === 'function'
      ? tipEl.getBoundingClientRect()
      : { width: 200, height: 32 };

    const tipW = tipRect.width || 200;
    const tipH = tipRect.height || 32;
    let left = Math.round(anchorRect.left + anchorRect.width / 2 - tipW / 2);
    left = Math.max(8, Math.min(vw - tipW - 8, left));

    let top = Math.round(anchorRect.bottom + 6);
    if (top + tipH > vh - 8 && anchorRect.top > tipH + 12) {
      top = Math.round(anchorRect.top - tipH - 6);
    }

    if (tipEl.style) {
      tipEl.style.left = `${left}px`;
      tipEl.style.top = `${top}px`;
    }
    return tipEl;
  }

  /**
   * Hides the shared `#solony-tooltip` element if open.
   * @param {Document} doc
   * @returns {boolean}
   */
  function hideTooltip(doc) {
    assertValidDoc(doc);
    const tipEl = doc.getElementById('solony-tooltip');
    if (!tipEl) return false;
    tipEl.classList.add('hidden');
    return true;
  }

  /**
   * Installs delegated hover + `:focus-visible` + `Escape` tooltip listeners on `doc`,
   * upgrading `title="..."` and `data-sol-tooltip="..."` attributes into accessible `SolonyTooltip`s.
   *
   * @param {Document} doc
   * @param {Window} [win]
   * @returns {() => void}
   */
  function mountDelegatedTooltips(doc, win) {
    assertValidDoc(doc);
    if (typeof doc.addEventListener !== 'function' || typeof doc.removeEventListener !== 'function') {
      throw new TypeError('CRITICAL: doc must support addEventListener and removeEventListener.');
    }

    let hoverTimer = null;
    let activeTarget = null;

    const clearTimer = () => {
      if (hoverTimer !== null) {
        clearTimeout(hoverTimer);
        hoverTimer = null;
      }
    };

    const extractTooltipTarget = (startEl) => {
      if (!startEl || typeof startEl.closest !== 'function') return null;
      const el = startEl.closest('[data-sol-tooltip], [title]');
      if (!el) return null;
      const isAriaExpanded = typeof el.getAttribute === 'function' && el.getAttribute('aria-expanded') === 'true';
      const openHost = typeof el.closest === 'function' ? el.closest('.is-open') : null;
      const isInOpenPopover = Boolean(
        openHost && openHost.classList && typeof openHost.classList.contains === 'function' && openHost.classList.contains('is-open')
      );
      if (isAriaExpanded || isInOpenPopover) {
        return null;
      }
      const nativeTitle = typeof el.getAttribute === 'function' ? el.getAttribute('title') : '';
      if (nativeTitle && nativeTitle.trim()) {
        const clean = nativeTitle.trim();
        el.setAttribute('data-sol-tooltip', clean);
        if (!el.getAttribute('aria-label') && el.tagName === 'BUTTON' && !(el.textContent || '').trim()) {
          el.setAttribute('aria-label', clean);
        }
        el.removeAttribute('title');
        return { el, text: clean };
      }
      const existingCustom = typeof el.getAttribute === 'function' ? el.getAttribute('data-sol-tooltip') : '';
      if (existingCustom && existingCustom.trim()) {
        return { el, text: existingCustom.trim() };
      }
      return null;
    };

    const dismiss = () => {
      clearTimer();
      if (activeTarget && typeof activeTarget.removeAttribute === 'function') {
        if (activeTarget.getAttribute('aria-describedby') === 'solony-tooltip') {
          activeTarget.removeAttribute('aria-describedby');
        }
      }
      activeTarget = null;
      hideTooltip(doc);
    };

    const onMouseOver = (e) => {
      const found = extractTooltipTarget(e.target);
      if (!found) {
        if (activeTarget) dismiss();
        return;
      }
      if (found.el === activeTarget) return;
      clearTimer();
      activeTarget = found.el;
      hoverTimer = setTimeout(() => {
        hoverTimer = null;
        if (!activeTarget || activeTarget.isConnected === false) return;
        showTooltipForTarget(doc, activeTarget, found.text);
      }, 180);
    };

    const onMouseOut = (e) => {
      if (!activeTarget) return;
      const rel = e.relatedTarget;
      if (rel && typeof activeTarget.contains === 'function' && activeTarget.contains(rel)) return;
      dismiss();
    };

    const onFocusIn = (e) => {
      const target = e.target;
      if (!target || typeof target.matches !== 'function') return;
      let isKeyboardFocus = true;
      try {
        isKeyboardFocus = target.matches(':focus-visible');
      } catch {
        isKeyboardFocus = true;
      }
      if (!isKeyboardFocus) return;
      const found = extractTooltipTarget(target);
      if (!found) return;
      clearTimer();
      activeTarget = found.el;
      showTooltipForTarget(doc, found.el, found.text);
    };

    const onFocusOut = () => dismiss();
    const onPointerDown = () => dismiss();
    const onKeyDown = (e) => {
      if (e && e.key === 'Escape' && activeTarget) {
        dismiss();
      }
    };

    doc.addEventListener('mouseover', onMouseOver);
    doc.addEventListener('mouseout', onMouseOut);
    doc.addEventListener('focusin', onFocusIn);
    doc.addEventListener('focusout', onFocusOut);
    doc.addEventListener('pointerdown', onPointerDown);
    doc.addEventListener('keydown', onKeyDown);
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('scroll', dismiss, true);
    }

    return () => {
      dismiss();
      doc.removeEventListener('mouseover', onMouseOver);
      doc.removeEventListener('mouseout', onMouseOut);
      doc.removeEventListener('focusin', onFocusIn);
      doc.removeEventListener('focusout', onFocusOut);
      doc.removeEventListener('pointerdown', onPointerDown);
      doc.removeEventListener('keydown', onKeyDown);
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('scroll', dismiss, true);
      }
    };
  }

  /**
   * Displays a non-blocking bottom-right error toast (`role="alert"`) for inline mutation failures (`STA-16`).
   * @param {Document} doc
   * @param {{ message: string, onRetry?: () => void, durationMs?: number }} opts
   * @returns {Element}
   */
  function showErrorToast(doc, opts) {
    assertValidDoc(doc);
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('CRITICAL: opts must be a non-null plain object.');
    }
    if (typeof opts.message !== 'string' || !opts.message.trim()) {
      throw new TypeError('CRITICAL: opts.message must be a non-empty string.');
    }
    if (opts.onRetry !== undefined && typeof opts.onRetry !== 'function') {
      throw new TypeError('CRITICAL: opts.onRetry must be a function when provided.');
    }
    if (opts.durationMs !== undefined && (typeof opts.durationMs !== 'number' || !Number.isFinite(opts.durationMs) || opts.durationMs < 0)) {
      throw new TypeError('CRITICAL: opts.durationMs must be a non-negative finite number when provided.');
    }

    const prevTimer = toastTimerByDoc.get(doc);
    if (prevTimer) {
      clearTimeout(prevTimer);
      toastTimerByDoc.delete(doc);
    }

    let toastEl = doc.getElementById('solony-toast');
    if (!toastEl) {
      if (typeof doc.createElement !== 'function' || !doc.body || typeof doc.body.appendChild !== 'function') {
        throw new Error('CRITICAL: document cannot create or append #solony-toast.');
      }
      toastEl = doc.createElement('div');
      toastEl.id = 'solony-toast';
      toastEl.className = 'sol-toast hidden';
      toastEl.setAttribute('role', 'alert');
      doc.body.appendChild(toastEl);
    }

    const cleanMsg = opts.message.trim().replace(/^CRITICAL:\s*/i, '');
    toastEl.innerHTML = '';

    const msgSpan = doc.createElement('span');
    msgSpan.className = 'sol-toast-message';
    msgSpan.textContent = cleanMsg;
    toastEl.appendChild(msgSpan);

    if (typeof opts.onRetry === 'function') {
      const retryBtn = doc.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn sol-toast-retry-btn';
      retryBtn.textContent = 'Retry';
      retryBtn.onclick = () => {
        dismissToast(doc);
        opts.onRetry();
      };
      toastEl.appendChild(retryBtn);
    }

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sol-toast-close-btn';
    closeBtn.setAttribute('aria-label', 'Dismiss error');
    closeBtn.textContent = '×';
    closeBtn.onclick = () => dismissToast(doc);
    toastEl.appendChild(closeBtn);

    toastEl.classList.remove('hidden');

    const durationMs = opts.durationMs !== undefined ? opts.durationMs : 6000;
    if (durationMs > 0) {
      const timer = setTimeout(() => {
        toastTimerByDoc.delete(doc);
        dismissToast(doc);
      }, durationMs);
      toastTimerByDoc.set(doc, timer);
    }

    return toastEl;
  }

  /**
   * Dismisses the active `#solony-toast` notification if present.
   * @param {Document} doc
   * @returns {boolean}
   */
  function dismissToast(doc) {
    assertValidDoc(doc);
    const prevTimer = toastTimerByDoc.get(doc);
    if (prevTimer) {
      clearTimeout(prevTimer);
      toastTimerByDoc.delete(doc);
    }
    const toastEl = doc.getElementById('solony-toast');
    if (!toastEl) return false;
    toastEl.classList.add('hidden');
    return true;
  }

  root.SolonyPrimitives = {
    getFocusableModalElements,
    openAccessibleDialog,
    closeAccessibleDialog,
    clampFloatingElementToViewport,
    navigateMenuKeydown,
    showTooltipForTarget,
    hideTooltip,
    mountDelegatedTooltips,
    showErrorToast,
    dismissToast
  };
})();
