const MIN_PCT = 30;
const MAX_PCT = 500;

const DEFAULT_SHORTCUT = { ctrl: true, shift: true, alt: false };

const DEFAULT_SETTINGS = {
  stepPct: 5,
  shortcut: DEFAULT_SHORTCUT,
  scope: 'per-origin',      // 'per-origin' | 'per-tab'
  accentColor: '#998e85',   // Warm-stone monochrome default
  excludedHosts: []
};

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

function factorToPct(factor) {
  return round1(factor * 100);
}

function pctToFactor(pct) {
  return Number((pct / 100).toFixed(4));
}

function sanitizeShortcut(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SHORTCUT };
  }
  const next = {
    ctrl: Boolean(raw.ctrl),
    shift: Boolean(raw.shift),
    alt: Boolean(raw.alt)
  };
  if (!next.ctrl && !next.shift && !next.alt) {
    return { ...DEFAULT_SHORTCUT };
  }
  return next;
}

function sanitizeExcludedHosts(list) {
  if (!Array.isArray(list)) return [];
  return Array.from(
    new Set(
      list
        .map((h) => String(h || '').trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
}

function sanitizeHex(value) {
  const s = String(value || '').trim();
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : DEFAULT_SETTINGS.accentColor;
}

function sanitizeSettings(raw = {}) {
  const stepNum = Number(raw.stepPct);
  return {
    stepPct: Number.isFinite(stepNum) ? clamp(round1(stepNum), 0.5, 50) : DEFAULT_SETTINGS.stepPct,
    shortcut: sanitizeShortcut(raw.shortcut),
    scope: raw.scope === 'per-tab' ? 'per-tab' : 'per-origin',
    accentColor: sanitizeHex(raw.accentColor),
    excludedHosts: sanitizeExcludedHosts(raw.excludedHosts)
  };
}

function formatActionTitle(settings) {
  const step = Number.isInteger(settings.stepPct)
    ? `${settings.stepPct}%`
    : `${settings.stepPct.toFixed(1)}%`;
  const keys = [];
  if (settings.shortcut.ctrl) keys.push('Ctrl');
  if (settings.shortcut.shift) keys.push('Shift');
  if (settings.shortcut.alt) keys.push('Alt');
  keys.push('Wheel');
  return `${step} steps · ${keys.join(' + ')}`;
}

async function syncActionTitle(settings) {
  try {
    await chrome.action.setTitle({ title: formatActionTitle(settings) });
  } catch {
    // Ignore if unavailable
  }
}

function extractHost(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isPdfUrl(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (
      (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'file:') &&
      u.pathname.toLowerCase().endsWith('.pdf')
    );
  } catch {
    return false;
  }
}

function isLocalFileUrl(url) {
  if (!url) return false;
  try {
    return new URL(url).protocol === 'file:';
  } catch {
    return false;
  }
}

function isRestrictedZoomUrl(url) {
  // With <all_urls>, missing tab.url means internal browser schemes (chrome://, edge://, etc.)
  if (!url) return true;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'file:') {
      return true;
    }
    if (u.protocol === 'https:') {
      const host = u.hostname.toLowerCase();
      const path = u.pathname.toLowerCase();
      if (host === 'chromewebstore.google.com') return true;
      if (host === 'chrome.google.com' && path.startsWith('/webstore')) return true;
      if (host === 'microsoftedge.microsoft.com' && path.startsWith('/addons')) return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  return sanitizeSettings(stored);
}

async function applyTabZoom(tabId, pct, scope) {
  const factor = pctToFactor(clamp(round1(pct), MIN_PCT, MAX_PCT));
  try {
    await chrome.tabs.setZoomSettings(tabId, {
      mode: 'automatic',
      scope: scope === 'per-tab' ? 'per-tab' : 'per-origin'
    });
  } catch {
    // Restricted or closing tab; let setZoom report if unsupported
  }
  await chrome.tabs.setZoom(tabId, factor);
  const actual = await chrome.tabs.getZoom(tabId);
  return factorToPct(actual);
}

function notifyTopFrame(tabId, payload) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  try {
    const p = chrome.tabs.sendMessage(tabId, payload, { frameId: 0 });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {
    // Restricted tabs don't run content scripts
  }
}

async function reinjectAllTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
    const eligible = tabs.filter((t) => typeof t.id === 'number' && !t.discarded);

    await Promise.allSettled(
      eligible.map((t) =>
        chrome.scripting.executeScript({
          target: { tabId: t.id, allFrames: true },
          files: ['src/content.js']
        })
      )
    );
  } catch {
    // Ignore restricted environments
  }
}

async function ensureSessionInjected() {
  try {
    const flag = await chrome.storage.session.get({ injected: false });
    if (!flag.injected) {
      await chrome.storage.session.set({ injected: true });
      await reinjectAllTabs();
    }
  } catch {
    // Ignore if unavailable
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.sync.get(null);
  const next = sanitizeSettings({ ...DEFAULT_SETTINGS, ...existing });
  await chrome.storage.sync.set(next);
  await syncActionTitle(next);

  try {
    await chrome.storage.session.set({ injected: true });
  } catch {}
  await reinjectAllTabs();
});

(async () => {
  await ensureSessionInjected();
  await syncActionTitle(await getSettings());
})();

chrome.tabs.onZoomChange.addListener((info) => {
  notifyTopFrame(info.tabId, {
    type: 'ZOOM_CHANGED',
    pct: factorToPct(info.newZoomFactor)
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;

  (async () => {
    const tabId = typeof msg.tabId === 'number' ? msg.tabId : sender.tab?.id;

    if (msg.type === 'GET_STATE') {
      const settings = await getSettings();
      let pct = 100;
      let host = '';
      let restricted = false;
      let isPdf = false;
      let isLocalFile = false;
      if (typeof tabId === 'number') {
        try {
          pct = factorToPct(await chrome.tabs.getZoom(tabId));
        } catch {
          pct = 100;
        }
        try {
          const tab = await chrome.tabs.get(tabId);
          const tabUrl = tab.url || tab.pendingUrl || '';
          host = extractHost(tabUrl);
          restricted = isRestrictedZoomUrl(tabUrl);
          isPdf = isPdfUrl(tabUrl);
          isLocalFile = isLocalFileUrl(tabUrl);
        } catch {
          host = '';
          restricted = true;
        }
      }
      sendResponse({ ok: true, pct, host, restricted, isPdf, isLocalFile, settings });
      return;
    }

    if (msg.type === 'SET_ZOOM') {
      if (typeof tabId !== 'number') {
        sendResponse({ ok: false, error: 'No tab ID' });
        return;
      }
      const settings = await getSettings();
      const target = clamp(round1(Number(msg.pct)), MIN_PCT, MAX_PCT);
      try {
        const actualPct = await applyTabZoom(tabId, target, settings.scope);
        sendResponse({ ok: true, pct: actualPct });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Zoom failed' });
      }
      return;
    }

    if (msg.type === 'STEP_ZOOM') {
      if (typeof tabId !== 'number') {
        sendResponse({ ok: false, error: 'No tab ID' });
        return;
      }
      const settings = await getSettings();
      const dir = msg.dir >= 0 ? 1 : -1;
      try {
        const rawPct = factorToPct(await chrome.tabs.getZoom(tabId));
        const basePct = snapPctDisplay(rawPct);
        const target = clamp(round1(basePct + dir * settings.stepPct), MIN_PCT, MAX_PCT);
        const actualPct = await applyTabZoom(tabId, target, settings.scope);
        sendResponse({ ok: true, pct: actualPct });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Step failed' });
      }
      return;
    }

    if (msg.type === 'RESET_ZOOM') {
      if (typeof tabId !== 'number') {
        sendResponse({ ok: false, error: 'No tab ID' });
        return;
      }
      const settings = await getSettings();
      try {
        const actualPct = await applyTabZoom(tabId, 100, settings.scope);
        sendResponse({ ok: true, pct: actualPct });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Reset failed' });
      }
      return;
    }

    if (msg.type === 'IFRAME_WHEEL') {
      if (typeof tabId === 'number') {
        const settings = await getSettings();
        const topHost = extractHost(sender.tab?.url);
        if (topHost && settings.excludedHosts.includes(topHost)) {
          sendResponse({ ok: true, excluded: true });
          return;
        }
        notifyTopFrame(tabId, {
          type: 'FORWARDED_WHEEL',
          deltaX: msg.deltaX,
          deltaY: msg.deltaY,
          deltaMode: msg.deltaMode
        });
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'SAVE_SETTINGS') {
      const next = sanitizeSettings(msg.settings);
      await chrome.storage.sync.set(next);
      await syncActionTitle(next);
      sendResponse({ ok: true, settings: next });
      return;
    }

    sendResponse({ ok: false, error: 'Unknown message' });
  })();

  return true;
});