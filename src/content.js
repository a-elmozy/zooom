(() => {
  if (window.__zooomInitialized) return;
  window.__zooomInitialized = true;

  const IS_TOP = window === window.top;
  const CURRENT_HOST = (window.location.hostname || '').toLowerCase();
  const MIN_PCT = 30;
  const MAX_PCT = 500;
  const WHEEL_STEP_PX = 65;
  const WHEEL_RESET_MS = 180;
  const MAX_BURST_STEPS = 3;

  let settings = {
    stepPct: 5,
    shortcut: { ctrl: true, shift: true, alt: false },
    excludedHosts: []
  };

  let topHost = IS_TOP ? CURRENT_HOST : '';
  let nativeZoomPct = 100;
  let pendingPct = null;
  let inFlightTargetPct = null;
  let isCommitInFlight = false;
  let queuedSteps = 0;
  let rafId = 0;
  let stateLoaded = false;

  let wheelAcc = 0;
  let lastWheelAt = 0;

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function round1(v) {
    return Math.round(v * 10) / 10;
  }

  function snapPctDisplay(pct) {
    const r = round1(pct);
    const frac = Math.abs(r - Math.floor(r));
    return Math.abs(frac - 0.5) < 0.05 ? r : Math.round(r);
  }

  function isAlive() {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function sendMsg(payload) {
    return new Promise((resolve) => {
      if (!isAlive()) {
        resolve(null);
        return;
      }
      try {
        chrome.runtime.sendMessage(payload, (res) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(res || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  function isExcluded() {
    const host = topHost || (IS_TOP ? CURRENT_HOST : '');
    if (!host) return false;
    return Array.isArray(settings.excludedHosts) && settings.excludedHosts.includes(host);
  }

  function matchesShortcut(e) {
    if (e.metaKey) return false;
    const sc = settings.shortcut || { ctrl: true, shift: true, alt: false };
    return Boolean(e.ctrlKey) === Boolean(sc.ctrl) &&
           Boolean(e.shiftKey) === Boolean(sc.shift) &&
           Boolean(e.altKey) === Boolean(sc.alt);
  }

  function normalizeWheelPx(deltaX, deltaY, deltaMode) {
    // On Windows Chromium, Shift+Wheel frequently routes vertical ticks to deltaX
    const raw = Math.abs(deltaY) >= Math.abs(deltaX) ? deltaY : deltaX;
    if (raw === 0) return 0;
    if (deltaMode === 1) return raw * 32;
    if (deltaMode === 2) return raw * Math.max(window.innerHeight, 600);
    return raw * Math.max(nativeZoomPct / 100, 0.3);
  }

  function consumeWheelSteps(deltaX, deltaY, deltaMode) {
    const px = normalizeWheelPx(deltaX, deltaY, deltaMode);
    if (px === 0) return 0;

    const now = performance.now();
    if (now - lastWheelAt > WHEEL_RESET_MS || (wheelAcc !== 0 && Math.sign(px) !== Math.sign(wheelAcc))) {
      wheelAcc = 0;
    }
    lastWheelAt = now;

    if (Math.abs(px) >= WHEEL_STEP_PX) {
      wheelAcc = 0;
      return -Math.sign(px);
    }

    wheelAcc += px;
    let steps = 0;
    while (Math.abs(wheelAcc) >= WHEEL_STEP_PX && Math.abs(steps) < MAX_BURST_STEPS) {
      const sign = Math.sign(wheelAcc);
      steps += -sign;
      wheelAcc -= sign * WHEEL_STEP_PX;
    }
    return steps;
  }

  async function syncInitialState() {
    const res = await sendMsg({ type: 'GET_STATE' });
    if (res && res.ok) {
      if (res.settings) settings = { ...settings, ...res.settings };
      if (typeof res.host === 'string' && res.host) topHost = res.host;
      if (typeof res.pct === 'number') nativeZoomPct = res.pct;
      stateLoaded = true;
    }
  }

  const initPromise = syncInitialState();

  function scheduleZoomCommit() {
    if (rafId || isCommitInFlight || pendingPct === null) return;
    rafId = requestAnimationFrame(flushZoomCommit);
  }

  async function flushZoomCommit() {
    rafId = 0;
    if (isCommitInFlight || pendingPct === null) return;

    const pctToSet = pendingPct;
    pendingPct = null;
    inFlightTargetPct = pctToSet;
    isCommitInFlight = true;

    const res = await sendMsg({ type: 'SET_ZOOM', pct: pctToSet });
    isCommitInFlight = false;

    if (res && res.ok && typeof res.pct === 'number') {
      nativeZoomPct = res.pct;
    } else {
      pendingPct = null;
      inFlightTargetPct = null;
      return;
    }

    if (pendingPct !== null) {
      scheduleZoomCommit();
    } else {
      inFlightTargetPct = null;
    }
  }

  async function applySteps(steps) {
    if (steps === 0) return;
    queuedSteps += steps;
    if (!stateLoaded) {
      await initPromise;
    }
    if (queuedSteps === 0) return;

    const deltaSteps = queuedSteps;
    queuedSteps = 0;

    const base =
      pendingPct !== null
        ? pendingPct
        : inFlightTargetPct !== null
          ? inFlightTargetPct
          : snapPctDisplay(nativeZoomPct);

    pendingPct = clamp(round1(base + deltaSteps * settings.stepPct), MIN_PCT, MAX_PCT);
    scheduleZoomCommit();
  }

  function onWheel(e) {
    if (!isAlive()) {
      window.removeEventListener('wheel', onWheel, { capture: true });
      return;
    }
    if (!matchesShortcut(e)) return;
    if (isExcluded()) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    if (!IS_TOP) {
      sendMsg({
        type: 'IFRAME_WHEEL',
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode
      });
      return;
    }

    const steps = consumeWheelSteps(e.deltaX, e.deltaY, e.deltaMode);
    if (steps !== 0) applySteps(steps);
  }

  window.addEventListener('wheel', onWheel, { passive: false, capture: true });

  if (isAlive()) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      for (const [key, change] of Object.entries(changes)) {
        if (key in settings) settings[key] = change.newValue;
      }
    });
  }

  if (IS_TOP) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'ZOOM_CHANGED' && typeof msg.pct === 'number') {
        nativeZoomPct = msg.pct;
        if (!isCommitInFlight && pendingPct === null) {
          inFlightTargetPct = null;
        }
        return;
      }

      if (msg.type === 'FORWARDED_WHEEL' && !isExcluded()) {
        const steps = consumeWheelSteps(msg.deltaX, msg.deltaY, msg.deltaMode);
        if (steps !== 0) applySteps(steps);
      }
    });
  }
})();
