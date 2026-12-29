let activeTabId = null;
let currentHost = '';
let isRestrictedPage = false;
let isPdfPage = false;
let isLocalFilePage = false;
let currentSettings = null;
let activeAccentHex = '';
let currentView = 'main';
let pendingPausedFocusIndex = null;

let stepSaveTimer = 0;
let stepDirty = false;
let pickCancelTimer = 0;
let pickerOpen = false;
let pickerOpenedAt = 0;
let pickingTargetSwatch = false;
let suppressNextPickerClick = false;
let suppressResetTimer = 0;
let ignoreNextPickerChange = false;
let ignoreChangeResetTimer = 0;
let isListeningShortcut = false;

let tooltipShowTimer = 0;
let tooltipTarget = null;
let tooltipUsePointer = true;
let lastPointerX = null;

let heroWheelAcc = 0;
let heroLastWheelAt = 0;

const DEFAULT_SHORTCUT = { ctrl: true, shift: true, alt: false };
const DEFAULT_SEED = '#998e85';

const el = {
  viewMain: document.getElementById('view-main'),
  viewSettings: document.getElementById('view-settings'),
  viewPaused: document.getElementById('view-paused'),
  btnOpenSettings: document.getElementById('btn-open-settings'),
  btnBackMain: document.getElementById('btn-back-main'),
  btnOpenPaused: document.getElementById('btn-open-paused'),
  btnBackSettings: document.getElementById('btn-back-settings'),
  btnClearPaused: document.getElementById('btn-clear-paused'),
  heroCard: document.getElementById('hero-card'),
  heroControls: document.getElementById('hero-controls'),
  heroRestricted: document.getElementById('hero-restricted'),
  readout: document.getElementById('zoom-readout'),
  btnDec: document.getElementById('btn-dec'),
  btnReset: document.getElementById('btn-reset'),
  btnInc: document.getElementById('btn-inc'),
  btnStepDec: document.getElementById('btn-step-dec'),
  btnStepInc: document.getElementById('btn-step-inc'),
  inputStep: document.getElementById('input-step'),
  rowPauseSite: document.getElementById('row-pause-site'),
  inputPauseSite: document.getElementById('input-pause-site'),
  siteHost: document.getElementById('site-host'),
  shortcutDisplay: document.getElementById('shortcut-display'),
  shortcutPausedPill: document.getElementById('shortcut-paused-pill'),
  shortcutPdfPill: document.getElementById('shortcut-pdf-pill'),
  btnResetShortcut: document.getElementById('btn-reset-shortcut'),
  shortcutPad: document.getElementById('shortcut-pad'),
  shortcutCaps: document.getElementById('shortcut-caps'),
  shortcutHint: document.getElementById('shortcut-hint'),
  shortcutMsg: document.getElementById('shortcut-msg'),
  scopeBtns: Array.from(document.querySelectorAll('[data-scope]')),
  scopeCaption: document.getElementById('scope-caption'),
  swatchBtns: Array.from(document.querySelectorAll('[data-swatch]')),
  customSwatchWrap: document.getElementById('custom-swatch-wrap'),
  inputAccentColor: document.getElementById('input-accent-color'),
  pausedCount: document.getElementById('paused-count'),
  pausedList: document.getElementById('paused-list'),
  appVersion: document.getElementById('app-version'),
  tooltip: document.getElementById('ui-tooltip')
};

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function parseStepValue(rawStr) {
  const normalized = String(rawStr ?? '').trim().replace(',', '.');
  if (!normalized) return NaN;
  return Number(normalized);
}

function formatNum(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function formatPct(pct) {
  const r = round1(pct);
  const frac = Math.abs(r - Math.floor(r));
  const clean = Math.abs(frac - 0.5) < 0.05 ? r : Math.round(r);
  return `${formatNum(clean)}%`;
}

function shortcutTokens(sc) {
  const s = sc || DEFAULT_SHORTCUT;
  const keys = [];
  if (s.ctrl) keys.push('Ctrl');
  if (s.shift) keys.push('Shift');
  if (s.alt) keys.push('Alt');
  keys.push('Wheel');
  return keys;
}

function formatShortcutText(sc) {
  return shortcutTokens(sc).join(' + ');
}

function isDefaultShortcut(sc) {
  const s = sc || DEFAULT_SHORTCUT;
  return Boolean(s.ctrl) && Boolean(s.shift) && !s.alt;
}

function sendMsg(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (res) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(res || null);
    });
  });
}

function toLinearChannels(hex) {
  const clean = hex.replace('#', '');
  const toLinear = (byte) => {
    const c = byte / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [
    toLinear(parseInt(clean.slice(0, 2), 16)),
    toLinear(parseInt(clean.slice(2, 4), 16)),
    toLinear(parseInt(clean.slice(4, 6), 16))
  ];
}

function hexOklchChroma(hex) {
  const [r, g, b] = toLinearChannels(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const okb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return Math.hypot(a, okb);
}

function contrastInkForHex(hex) {
  const [r, g, b] = toLinearChannels(hex);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.36 ? '#171412' : '#ffffff';
}

function applyAccentColor(hex) {
  const validHex = /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : DEFAULT_SEED;
  const tone = hexOklchChroma(validHex) < 0.030 ? 'mono' : 'color';
  document.documentElement.dataset.tone = tone;
  document.documentElement.style.setProperty('--seed', validHex);
  activeAccentHex = validHex;
}

/* Shared Clamped M3 Inverse Tooltip */
function positionTooltip(target) {
  const tip = el.tooltip;
  const rect = target.getBoundingClientRect();
  const tipW = tip.offsetWidth;
  const tipH = tip.offsetHeight;
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const pad = 8;
  const gap = 6;

  const anchorX =
    tooltipUsePointer && typeof lastPointerX === 'number'
      ? lastPointerX
      : rect.left + rect.width / 2;
  let x = anchorX - tipW / 2;
  x = clamp(x, pad, Math.max(pad, vw - tipW - pad));

  let y = rect.top - tipH - gap;
  if (y < pad) {
    y = rect.bottom + gap;
  }
  if (y + tipH > vh - pad) {
    y = Math.max(pad, rect.top - tipH - gap);
  }

  tip.style.setProperty('--tx', `${Math.round(x)}px`);
  tip.style.setProperty('--ty', `${Math.round(y)}px`);
}

function showTooltip(target) {
  if (!target || !target.isConnected) return;
  const text = target.dataset.tip;
  if (!text) return;
  if (pickerOpen && target === el.customSwatchWrap) return;

  el.tooltip.textContent = text;
  el.tooltip.setAttribute('aria-hidden', 'false');
  positionTooltip(target);
  el.tooltip.classList.add('visible');
}

function hideTooltip() {
  clearTimeout(tooltipShowTimer);
  tooltipTarget = null;
  el.tooltip.classList.remove('visible');
  el.tooltip.setAttribute('aria-hidden', 'true');
}

function scheduleTooltip(target, delayMs = 380, usePointer = true) {
  clearTimeout(tooltipShowTimer);
  tooltipTarget = target;
  tooltipUsePointer = usePointer;
  if (!target || !target.dataset.tip) {
    hideTooltip();
    return;
  }
  tooltipShowTimer = setTimeout(() => {
    if (tooltipTarget === target) showTooltip(target);
  }, delayMs);
}

function renderShortcutCaps(sc, partial = false) {
  el.shortcutCaps.innerHTML = '';

  if (partial) {
    const keys = [];
    if (sc.ctrl) keys.push('Ctrl');
    if (sc.shift) keys.push('Shift');
    if (sc.alt) keys.push('Alt');
    if (keys.length === 0) {
      const prompt = document.createElement('span');
      prompt.className = 'pad-prompt';
      prompt.textContent = 'Hold Ctrl, Shift, or Alt + scroll…';
      el.shortcutCaps.appendChild(prompt);
      return;
    }
    keys.push('Wheel…');
    keys.forEach((k, idx) => {
      if (idx > 0) {
        const plus = document.createElement('span');
        plus.className = 'cap-plus';
        plus.textContent = '+';
        el.shortcutCaps.appendChild(plus);
      }
      const cap = document.createElement('span');
      cap.className = 'cap';
      cap.textContent = k;
      el.shortcutCaps.appendChild(cap);
    });
    return;
  }

  shortcutTokens(sc).forEach((k, idx) => {
    if (idx > 0) {
      const plus = document.createElement('span');
      plus.className = 'cap-plus';
      plus.textContent = '+';
      el.shortcutCaps.appendChild(plus);
    }
    const cap = document.createElement('span');
    cap.className = 'cap';
    cap.textContent = k;
    el.shortcutCaps.appendChild(cap);
  });
}

function stopListeningShortcut() {
  if (!isListeningShortcut) return;
  isListeningShortcut = false;
  el.shortcutPad.classList.remove('listening');
  el.shortcutHint.textContent = 'Click to change';
  el.shortcutMsg.hidden = true;
  if (currentSettings) renderShortcutCaps(currentSettings.shortcut, false);
}

function startListeningShortcut() {
  isListeningShortcut = true;
  el.shortcutPad.classList.add('listening');
  el.shortcutHint.textContent = 'Esc cancels';
  el.shortcutMsg.hidden = true;
  renderShortcutCaps({ ctrl: false, shift: false, alt: false }, true);
  el.shortcutPad.focus();
}

function createEmptyState() {
  const empty = document.createElement('div');
  empty.className = 'paused-empty';

  const badge = document.createElement('div');
  badge.className = 'empty-badge';
  badge.innerHTML = `
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9"></circle>
      <line x1="10" y1="9" x2="10" y2="15"></line>
      <line x1="14" y1="9" x2="14" y2="15"></line>
    </svg>
  `;

  const copy = document.createElement('div');
  copy.className = 'paused-empty-copy';

  const title = document.createElement('div');
  title.className = 'paused-empty-title';
  title.textContent = 'No paused sites';

  const sub = document.createElement('div');
  sub.className = 'paused-empty-sub';
  sub.textContent = 'Sites where you pause the wheel shortcut appear here.';

  copy.append(title, sub);
  empty.append(badge, copy);
  return empty;
}

function renderPausedView() {
  const hosts = currentSettings?.excludedHosts || [];
  el.btnClearPaused.hidden = hosts.length === 0;
  el.pausedList.innerHTML = '';

  if (hosts.length === 0) {
    el.pausedList.appendChild(createEmptyState());
    if (pendingPausedFocusIndex !== null) {
      pendingPausedFocusIndex = null;
      if (currentView === 'paused') {
        el.btnBackSettings.focus({ preventScroll: true });
      }
    }
    return;
  }

  const list = document.createElement('div');
  list.className = 'seg-list';

  hosts.forEach((host, idx) => {
    const row = document.createElement('div');
    row.className = 'seg-item';

    const label = document.createElement('span');
    label.className = 'paused-host';
    label.textContent = host;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'remove-btn';
    btn.dataset.tip = `Resume on ${host}`;
    btn.setAttribute('aria-label', `Remove ${host}`);
    btn.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <line x1="18" y1="6" x2="6" y2="18"></line>
        <line x1="6" y1="6" x2="18" y2="18"></line>
      </svg>
    `;
    btn.addEventListener('click', () => {
      hideTooltip();
      pendingPausedFocusIndex = idx;
      savePatch({ excludedHosts: hosts.filter((h) => h !== host) });
    });

    row.append(label, btn);
    list.appendChild(row);
  });

  el.pausedList.appendChild(list);

  if (pendingPausedFocusIndex !== null) {
    const targetIdx = pendingPausedFocusIndex;
    pendingPausedFocusIndex = null;
    if (currentView === 'paused') {
      const remainingBtns = el.pausedList.querySelectorAll('.remove-btn');
      if (remainingBtns.length > 0) {
        remainingBtns[Math.min(targetIdx, remainingBtns.length - 1)].focus({ preventScroll: true });
      } else {
        el.btnBackSettings.focus({ preventScroll: true });
      }
    }
  }
}

function syncFooterState() {
  const isSitePaused = Boolean(
    !isRestrictedPage &&
    !isPdfPage &&
    currentHost &&
    currentSettings?.excludedHosts.includes(currentHost)
  );
  if (currentSettings) {
    el.shortcutDisplay.textContent = formatShortcutText(currentSettings.shortcut);
  }
  el.shortcutDisplay.classList.toggle('is-dimmed', isSitePaused || isPdfPage || isRestrictedPage);
  el.shortcutPausedPill.hidden = !isSitePaused;
  el.shortcutPdfPill.hidden = !isPdfPage || isRestrictedPage;
}

function applyRestrictionState() {
  el.heroCard.classList.toggle('is-restricted', isRestrictedPage);
  el.heroControls.hidden = isRestrictedPage;
  el.heroRestricted.hidden = !isRestrictedPage;
  if (isRestrictedPage) {
    delete el.readout.dataset.tip;
    if (tooltipTarget === el.readout) hideTooltip();
  } else {
    el.readout.dataset.tip = 'Scroll to zoom · Double-click to reset';
  }
  syncFooterState();
}

function render() {
  if (!currentSettings) return;

  const nextHex = /^#[0-9a-f]{6}$/i.test(currentSettings.accentColor)
    ? currentSettings.accentColor.toLowerCase()
    : DEFAULT_SEED;
  const accentChanged =
    activeAccentHex !== '' &&
    activeAccentHex !== nextHex &&
    !document.body.classList.contains('picking');

  if (accentChanged) {
    document.body.classList.add('theme-swap');
  }

  applyAccentColor(nextHex);
  applyRestrictionState();

  if (document.activeElement !== el.inputStep) {
    el.inputStep.value = formatNum(currentSettings.stepPct);
  }

  const isSitePaused = Boolean(
    !isRestrictedPage &&
    !isPdfPage &&
    currentHost &&
    currentSettings.excludedHosts.includes(currentHost)
  );

  if (!isRestrictedPage && isPdfPage) {
    el.siteHost.textContent = 'Unavailable on PDF files';
    el.rowPauseSite.classList.add('is-disabled');
    el.inputPauseSite.disabled = true;
    el.inputPauseSite.checked = false;
  } else if (!isRestrictedPage && currentHost) {
    el.siteHost.textContent = currentHost;
    el.rowPauseSite.classList.remove('is-disabled');
    el.inputPauseSite.disabled = false;
    el.inputPauseSite.checked = isSitePaused;
  } else if (!isRestrictedPage && isLocalFilePage) {
    el.siteHost.textContent = 'Local files have no domain';
    el.rowPauseSite.classList.add('is-disabled');
    el.inputPauseSite.disabled = true;
    el.inputPauseSite.checked = false;
  } else {
    el.siteHost.textContent = 'Unavailable on this page';
    el.rowPauseSite.classList.add('is-disabled');
    el.inputPauseSite.disabled = true;
    el.inputPauseSite.checked = false;
  }

  syncFooterState();

  if (!isListeningShortcut) {
    renderShortcutCaps(currentSettings.shortcut, false);
  }
  el.btnResetShortcut.hidden = isDefaultShortcut(currentSettings.shortcut);

  for (const btn of el.scopeBtns) {
    const isActive = btn.dataset.scope === currentSettings.scope;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  }
  el.scopeCaption.textContent =
    currentSettings.scope === 'per-tab'
      ? 'This tab only'
      : 'Saved across this domain';

  let matchedPreset = false;
  for (const btn of el.swatchBtns) {
    const match = btn.dataset.swatch === nextHex;
    btn.classList.toggle('active', match);
    if (match) matchedPreset = true;
  }

  const isCustomPickerActive = !matchedPreset;
  el.customSwatchWrap.classList.toggle('active', isCustomPickerActive);
  if (isCustomPickerActive) {
    el.customSwatchWrap.style.setProperty('--custom-sw', nextHex);
    el.customSwatchWrap.style.setProperty('--custom-fg', contrastInkForHex(nextHex));
  } else {
    el.customSwatchWrap.style.removeProperty('--custom-sw');
    el.customSwatchWrap.style.removeProperty('--custom-fg');
  }
  el.inputAccentColor.value = nextHex;

  el.pausedCount.textContent = String(currentSettings.excludedHosts.length);
  renderPausedView();

  if (accentChanged) {
    void document.body.offsetWidth;
    document.body.classList.remove('theme-swap');
  }
}

async function savePatch(patch) {
  const res = await sendMsg({ type: 'SAVE_SETTINGS', settings: { ...currentSettings, ...patch } });
  if (res && res.ok) {
    currentSettings = res.settings;
    render();
  }
}

async function flushStepInput(restoreOnInvalid = false) {
  clearTimeout(stepSaveTimer);
  if (!stepDirty) return;
  const val = parseStepValue(el.inputStep.value);
  if (Number.isFinite(val) && val >= 0.5 && val <= 50) {
    stepDirty = false;
    await savePatch({ stepPct: round1(val) });
  } else if (restoreOnInvalid) {
    stepDirty = false;
    el.inputStep.value = formatNum(currentSettings.stepPct);
  }
}

function nudgeStep(delta) {
  const raw = parseStepValue(el.inputStep.value);
  const base = Number.isFinite(raw) && raw >= 0.5 && raw <= 50 ? raw : currentSettings.stepPct;
  let next;
  if (delta === 1 && base < 1) {
    next = 1;
  } else if (delta === -1 && base <= 1) {
    next = 0.5;
  } else {
    next = clamp(round1(base + delta), 0.5, 50);
  }
  stepDirty = false;
  clearTimeout(stepSaveTimer);
  el.inputStep.value = formatNum(next);
  savePatch({ stepPct: next });
}

function openColorPicker() {
  clearTimeout(ignoreChangeResetTimer);
  ignoreNextPickerChange = false;
  pickingTargetSwatch = false;
  pickerOpen = true;
  pickerOpenedAt = performance.now();
  el.customSwatchWrap.classList.add('is-open');
  hideTooltip();
}

function closeColorPicker({ commit = false } = {}) {
  clearTimeout(pickCancelTimer);
  clearTimeout(suppressResetTimer);
  clearTimeout(ignoreChangeResetTimer);
  suppressNextPickerClick = false;
  ignoreNextPickerChange = false;
  pickingTargetSwatch = false;
  const wasPicking = document.body.classList.contains('picking');
  pickerOpen = false;
  el.customSwatchWrap.classList.remove('is-open');
  document.body.classList.remove('picking');
  if (!commit && wasPicking) {
    render();
  }
}

function showView(name) {
  const prev = currentView;
  currentView = name;
  hideTooltip();
  if (name !== 'settings') {
    stopListeningShortcut();
    if (pickerOpen || document.body.classList.contains('picking')) {
      closeColorPicker({ commit: false });
    }
  }
  el.viewMain.classList.toggle('active', name === 'main');
  el.viewSettings.classList.toggle('active', name === 'settings');
  el.viewPaused.classList.toggle('active', name === 'paused');

  if (name === 'settings') {
    if (prev === 'paused') {
      el.btnOpenPaused.focus({ preventScroll: true });
    } else {
      el.btnBackMain.focus({ preventScroll: true });
    }
  } else if (name === 'paused') {
    el.btnBackSettings.focus({ preventScroll: true });
  } else if (name === 'main' && prev === 'settings') {
    el.btnOpenSettings.focus({ preventScroll: true });
  }
}

async function handleZoomAction(type, extra = {}) {
  if (isRestrictedPage) return;
  await flushStepInput(true);
  const res = await sendMsg({ type, tabId: activeTabId, ...extra });
  if (res && res.ok) {
    el.readout.textContent = formatPct(res.pct);
  } else {
    isRestrictedPage = true;
    applyRestrictionState();
  }
}

async function init() {
  if (el.appVersion) {
    el.appVersion.textContent = `v${chrome.runtime.getManifest().version}`;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;

  const state = await sendMsg({ type: 'GET_STATE', tabId: activeTabId });
  if (state && state.ok) {
    currentSettings = state.settings;
    currentHost = state.host || '';
    isRestrictedPage = Boolean(state.restricted);
    isPdfPage = Boolean(state.isPdf);
    isLocalFilePage = Boolean(state.isLocalFile);
    el.readout.textContent = formatPct(state.pct);
    render();
  }

  void document.body.offsetWidth;
  document.body.classList.remove('preload');

  chrome.tabs.onZoomChange.addListener((info) => {
    if (info.tabId === activeTabId) {
      el.readout.textContent = formatPct(info.newZoomFactor * 100);
    }
  });
}

// Delegated tooltip listeners
document.addEventListener(
  'pointermove',
  (e) => {
    lastPointerX = e.clientX;
  },
  { passive: true }
);

document.addEventListener('mouseover', (e) => {
  lastPointerX = e.clientX;
  const target = e.target.closest('[data-tip]');
  if (!target) return;
  if (target === tooltipTarget) return;
  scheduleTooltip(target, 380, true);
});

document.addEventListener('mouseout', (e) => {
  const leaving = e.target.closest('[data-tip]');
  if (!leaving) return;
  const entering = e.relatedTarget ? e.relatedTarget.closest('[data-tip]') : null;
  if (leaving !== entering) {
    hideTooltip();
  }
});

document.addEventListener('focusin', (e) => {
  const target = e.target.closest('[data-tip]');
  if (target && target.matches(':focus-visible')) {
    scheduleTooltip(target, 380, false);
  }
});

document.addEventListener('focusout', (e) => {
  if (tooltipTarget && e.target.closest('[data-tip]') === tooltipTarget) {
    hideTooltip();
  }
});

document.addEventListener('pointerdown', (e) => {
  hideTooltip();
  if (!pickerOpen) return;

  if (el.customSwatchWrap.contains(e.target)) {
    suppressNextPickerClick = true;
    clearTimeout(suppressResetTimer);
    suppressResetTimer = setTimeout(() => {
      suppressNextPickerClick = false;
    }, 500);
    return;
  }

  pickerOpen = false;
  el.customSwatchWrap.classList.remove('is-open');
  clearTimeout(pickCancelTimer);

  if (e.target.closest('[data-swatch]')) {
    pickingTargetSwatch = true;
    ignoreNextPickerChange = true;
    clearTimeout(ignoreChangeResetTimer);
    ignoreChangeResetTimer = setTimeout(() => {
      ignoreNextPickerChange = false;
    }, 300);
  } else {
    pickingTargetSwatch = false;
    pickCancelTimer = setTimeout(() => {
      closeColorPicker({ commit: false });
    }, 120);
  }
});

document.addEventListener('pointerup', () => {
  if (suppressNextPickerClick) {
    clearTimeout(suppressResetTimer);
    suppressNextPickerClick = setTimeout(() => {
      suppressNextPickerClick = false;
    }, 60);
  }
  if (pickingTargetSwatch) {
    clearTimeout(pickCancelTimer);
    pickCancelTimer = setTimeout(() => {
      pickingTargetSwatch = false;
      closeColorPicker({ commit: false });
    }, 120);
  }
});

document.addEventListener('keydown', (e) => {
  hideTooltip();
  if (e.key === 'Escape') {
    if (isListeningShortcut) {
      e.preventDefault();
      stopListeningShortcut();
      return;
    }
    if (pickerOpen) {
      closeColorPicker({ commit: false });
    }
  }
});

window.addEventListener('wheel', () => hideTooltip(), { passive: true });
window.addEventListener('blur', () => hideTooltip());

// Navigation
el.btnOpenSettings.addEventListener('click', async () => {
  await flushStepInput(true);
  showView('settings');
});
el.btnBackMain.addEventListener('click', () => showView('main'));
el.btnOpenPaused.addEventListener('click', () => showView('paused'));
el.btnBackSettings.addEventListener('click', () => showView('settings'));
el.btnClearPaused.addEventListener('click', () => {
  pendingPausedFocusIndex = 0;
  savePatch({ excludedHosts: [] });
});

// Hero zoom controls + wheel support
el.btnDec.addEventListener('click', () => handleZoomAction('STEP_ZOOM', { dir: -1 }));
el.btnInc.addEventListener('click', () => handleZoomAction('STEP_ZOOM', { dir: 1 }));
el.btnReset.addEventListener('click', () => handleZoomAction('RESET_ZOOM'));
el.readout.addEventListener('dblclick', () => handleZoomAction('RESET_ZOOM'));

el.heroCard.addEventListener(
  'wheel',
  (e) => {
    if (isRestrictedPage || isListeningShortcut) return;
    e.preventDefault();
    const raw = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (raw === 0) return;

    const now = performance.now();
    if (now - heroLastWheelAt > 180 || (heroWheelAcc !== 0 && Math.sign(raw) !== Math.sign(heroWheelAcc))) {
      heroWheelAcc = 0;
    }
    heroLastWheelAt = now;

    if (Math.abs(raw) >= 65) {
      heroWheelAcc = 0;
      handleZoomAction('STEP_ZOOM', { dir: -Math.sign(raw) });
      return;
    }

    heroWheelAcc += raw;
    if (Math.abs(heroWheelAcc) >= 65) {
      const dir = -Math.sign(heroWheelAcc);
      heroWheelAcc = 0;
      handleZoomAction('STEP_ZOOM', { dir });
    }
  },
  { passive: false }
);

// Main step size stepper
el.btnStepDec.addEventListener('click', () => nudgeStep(-1));
el.btnStepInc.addEventListener('click', () => nudgeStep(1));

el.inputStep.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    nudgeStep(e.shiftKey ? 10 : 1);
    return;
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    nudgeStep(e.shiftKey ? -10 : -1);
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    el.inputStep.blur();
  }
});

el.inputStep.addEventListener('input', () => {
  stepDirty = true;
  clearTimeout(stepSaveTimer);
  stepSaveTimer = setTimeout(() => flushStepInput(false), 250);
});

el.inputStep.addEventListener('blur', () => flushStepInput(true));

// Pause shortcut on site
el.inputPauseSite.addEventListener('change', () => {
  if (!currentHost || isPdfPage || isRestrictedPage) return;
  const set = new Set(currentSettings.excludedHosts);
  if (el.inputPauseSite.checked) set.add(currentHost);
  else set.delete(currentHost);
  savePatch({ excludedHosts: Array.from(set) });
});

// Live Shortcut Capture Pad
el.shortcutPad.addEventListener('click', () => {
  if (isListeningShortcut) stopListeningShortcut();
  else startListeningShortcut();
});

el.shortcutPad.addEventListener('keydown', (e) => {
  if (!isListeningShortcut) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      startListeningShortcut();
    }
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    stopListeningShortcut();
    return;
  }
  if (e.metaKey) {
    el.shortcutMsg.textContent = "Cmd/Win key can't be used";
    el.shortcutMsg.hidden = false;
    return;
  }
  el.shortcutMsg.hidden = true;
  renderShortcutCaps({ ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey }, true);
});

el.shortcutPad.addEventListener('keyup', (e) => {
  if (!isListeningShortcut) return;
  renderShortcutCaps({ ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey }, true);
});

el.shortcutPad.addEventListener('blur', () => {
  stopListeningShortcut();
});

window.addEventListener(
  'wheel',
  (e) => {
    if (!isListeningShortcut) return;
    e.preventDefault();
    e.stopPropagation();

    if (e.metaKey) {
      el.shortcutMsg.textContent = "Cmd/Win key can't be used";
      el.shortcutMsg.hidden = false;
      return;
    }

    if (!e.ctrlKey && !e.shiftKey && !e.altKey) {
      el.shortcutMsg.textContent = 'Hold Ctrl, Shift, or Alt while scrolling';
      el.shortcutMsg.hidden = false;
      return;
    }

    const nextShortcut = { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey };
    isListeningShortcut = false;
    el.shortcutPad.classList.remove('listening');
    el.shortcutHint.textContent = 'Click to change';
    el.shortcutMsg.hidden = true;
    savePatch({ shortcut: nextShortcut });
  },
  { passive: false, capture: true }
);

el.btnResetShortcut.addEventListener('click', () => {
  stopListeningShortcut();
  savePatch({ shortcut: { ...DEFAULT_SHORTCUT } });
});

// Scope
for (const btn of el.scopeBtns) {
  btn.addEventListener('click', () => savePatch({ scope: btn.dataset.scope }));
}

// Accent Swatches + Custom Circle Picker
for (const btn of el.swatchBtns) {
  btn.addEventListener('click', () => {
    clearTimeout(pickCancelTimer);
    clearTimeout(suppressResetTimer);
    pickingTargetSwatch = false;
    suppressNextPickerClick = false;
    pickerOpen = false;
    el.customSwatchWrap.classList.remove('is-open');
    document.body.classList.remove('picking');
    savePatch({ accentColor: btn.dataset.swatch });
  });
}

el.inputAccentColor.addEventListener('click', (e) => {
  if (suppressNextPickerClick) {
    e.preventDefault();
    suppressNextPickerClick = false;
    clearTimeout(suppressResetTimer);
    closeColorPicker({ commit: false });
    return;
  }
  openColorPicker();
});

el.inputAccentColor.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    if (pickerOpen) {
      e.preventDefault();
      closeColorPicker({ commit: false });
      return;
    }
    openColorPicker();
  }
});

el.inputAccentColor.addEventListener('input', () => {
  clearTimeout(pickCancelTimer);
  clearTimeout(ignoreChangeResetTimer);
  ignoreNextPickerChange = false;
  pickingTargetSwatch = false;
  pickerOpen = true;
  el.customSwatchWrap.classList.add('is-open');
  document.body.classList.add('picking');
  const hex = el.inputAccentColor.value.toLowerCase();
  applyAccentColor(hex);
  for (const btn of el.swatchBtns) btn.classList.remove('active');
  el.customSwatchWrap.classList.add('active');
  el.customSwatchWrap.style.setProperty('--custom-sw', hex);
  el.customSwatchWrap.style.setProperty('--custom-fg', contrastInkForHex(hex));
});

el.inputAccentColor.addEventListener('change', () => {
  if (ignoreNextPickerChange) {
    ignoreNextPickerChange = false;
    clearTimeout(ignoreChangeResetTimer);
    return;
  }
  const hex = el.inputAccentColor.value.toLowerCase();
  closeColorPicker({ commit: true });
  savePatch({ accentColor: hex });
});

el.inputAccentColor.addEventListener('blur', () => {
  if (pickingTargetSwatch) return;
  if (pickerOpen && performance.now() - pickerOpenedAt < 250) return;
  clearTimeout(pickCancelTimer);
  pickCancelTimer = setTimeout(() => {
    if (pickerOpen || document.body.classList.contains('picking')) {
      closeColorPicker({ commit: false });
    }
  }, 140);
});

window.addEventListener('focus', () => {
  if (!pickerOpen) return;
  if (performance.now() - pickerOpenedAt < 250) return;
  clearTimeout(pickCancelTimer);
  pickCancelTimer = setTimeout(() => {
    if (pickerOpen) {
      closeColorPicker({ commit: false });
    }
  }, 140);
});

init();