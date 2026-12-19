/**
 * ClearWeb — content script (mundo aislado).
 *
 * Responsabilidades:
 *  - Aplicar el filtrado cosmético (CSS genérico + CSS por sitio + reglas del
 *    usuario + reglas creadas con el selector de elementos).
 *  - Contar elementos ocultos para el badge y las estadísticas.
 *  - Selector visual de elementos ("Bloquear elemento").
 *
 * Se ejecuta en document_start y no bloquea el render: los estilos se aplican
 * con hojas adoptadas (adoptedStyleSheets), que no sufren el CSP de la página.
 */
(() => {
  'use strict';

  const host = location.hostname.toLowerCase();
  if (!host || !/^https?:$/.test(location.protocol)) return;

  const DEFAULTS = {
    enabled: true,
    cosmetic: true,
    allowlist: [],
    elementRules: {},
    customCosmetic: { generic: [], domains: {} },
  };

  const state = {
    settings: null,
    sheet: null,
    sheetCss: '',
    styleFallback: null,
    cosmeticCount: 0,
    counted: false,
    picker: null,
    toastTimer: null,
  };

  // -------------------------------------------------------------------------
  // Utilidades de dominio
  // -------------------------------------------------------------------------
  const MULTI_PART = new Set([
    'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.nz',
    'co.jp', 'co.kr', 'com.br', 'com.ar', 'com.mx', 'com.co', 'com.pe', 'com.cl',
    'com.ec', 'com.uy', 'com.ve', 'com.bo', 'com.py', 'com.do', 'com.gt', 'com.sv',
    'com.hn', 'com.ni', 'com.pa', 'com.cr', 'com.es', 'nom.es', 'org.es', 'gob.es',
    'edu.es', 'co.za', 'com.tr', 'com.cn', 'com.tw', 'com.hk', 'com.sg', 'com.my',
    'com.ph', 'com.pk', 'com.eg', 'com.sa', 'com.ae', 'co.il', 'co.in', 'co.id',
    'co.th', 'com.vn', 'com.ua', 'com.pl', 'com.ru', 'co.at', 'or.at',
  ]);

  function hostCandidates(hostname) {
    const parts = hostname.split('.').filter(Boolean);
    const out = [];
    for (let i = 0; i < parts.length - 1; i += 1) out.push(parts.slice(i).join('.'));
    return out;
  }

  function siteDomain(hostname) {
    let value = hostname;
    if (/^[0-9.]+$/.test(value) || value.includes(':')) return value;
    if (value.startsWith('www.')) value = value.slice(4);
    const parts = value.split('.');
    if (parts.length <= 2) return value;
    const lastTwo = parts.slice(-2).join('.');
    if (MULTI_PART.has(lastTwo)) return parts.slice(-3).join('.');
    return lastTwo;
  }

  function isAllowed(settings) {
    const list = settings.allowlist || [];
    if (!list.length) return false;
    const site = siteDomain(host);
    return list.some(
      (entry) => entry === host || entry === site || host.endsWith(`.${entry}`),
    );
  }

  function isCosmeticActive() {
    const s = state.settings;
    return Boolean(s && s.enabled && s.cosmetic !== false && !isAllowed(s));
  }

  // -------------------------------------------------------------------------
  // Ajustes
  // -------------------------------------------------------------------------
  function normalizeSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const custom = s.customCosmetic && typeof s.customCosmetic === 'object' ? s.customCosmetic : {};
    return {
      ...DEFAULTS,
      ...s,
      allowlist: Array.isArray(s.allowlist) ? s.allowlist : [],
      elementRules: s.elementRules && typeof s.elementRules === 'object' ? s.elementRules : {},
      customCosmetic: {
        generic: Array.isArray(custom.generic) ? custom.generic : [],
        domains: custom.domains && typeof custom.domains === 'object' ? custom.domains : {},
      },
    };
  }

  async function readSettings() {
    try {
      const stored = await chrome.storage.local.get('settings');
      return normalizeSettings(stored.settings);
    } catch {
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // Hojas de estilo
  // -------------------------------------------------------------------------
  function supportsAdoptedSheets() {
    try {
      return (
        typeof CSSStyleSheet !== 'undefined' &&
        'replaceSync' in CSSStyleSheet.prototype &&
        'adoptedStyleSheets' in document
      );
    } catch {
      return false;
    }
  }

  function applyCss(css) {
    if (!css) {
      if (state.sheet) {
        try {
          document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
            (sheet) => sheet !== state.sheet,
          );
        } catch {
          /* ignorar */
        }
      }
      if (state.styleFallback) {
        state.styleFallback.remove();
        state.styleFallback = null;
      }
      state.sheetCss = '';
      return;
    }

    if (supportsAdoptedSheets()) {
      try {
        if (!state.sheet) state.sheet = new CSSStyleSheet();
        if (state.sheetCss !== css) {
          state.sheet.replaceSync(css);
          state.sheetCss = css;
        }
        if (!document.adoptedStyleSheets.includes(state.sheet)) {
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, state.sheet];
        }
        if (state.styleFallback) {
          state.styleFallback.remove();
          state.styleFallback = null;
        }
        return;
      } catch {
        /* caemos al método clásico */
      }
    }

    if (!state.styleFallback) {
      state.styleFallback = document.createElement('style');
      state.styleFallback.id = 'clearweb-cosmetic';
      (document.head || document.documentElement || document).appendChild(state.styleFallback);
    }
    if (state.sheetCss !== css) {
      state.styleFallback.textContent = css;
      state.sheetCss = css;
    }
  }

  function getSiteSelectors() {
    const map = globalThis.__CLEARWEB_SITE_CSS || {};
    const out = new Set();
    for (const candidate of hostCandidates(host)) {
      const list = map[candidate];
      if (Array.isArray(list)) for (const selector of list) out.add(selector);
    }
    return [...out];
  }

  function getCustomSelectors() {
    const custom = (state.settings && state.settings.customCosmetic) || {};
    const out = new Set(Array.isArray(custom.generic) ? custom.generic : []);
    const domains = custom.domains || {};
    for (const candidate of hostCandidates(host)) {
      const list = domains[candidate];
      if (Array.isArray(list)) for (const selector of list) out.add(selector);
    }
    return [...out];
  }

  function getElementSelectors() {
    const rules = (state.settings && state.settings.elementRules) || {};
    const out = [];
    for (const candidate of hostCandidates(host)) {
      const list = rules[candidate];
      if (Array.isArray(list)) {
        for (const selector of list) if (!out.includes(selector)) out.push(selector);
      }
    }
    return out;
  }

  function buildCss(selectors) {
    return selectors.map((selector) => `${selector} { display: none !important; }`).join('\n');
  }

  function applyCosmetic() {
    if (!isCosmeticActive()) {
      applyCss('');
      return;
    }
    const generic = globalThis.__CLEARWEB_GENERIC_CSS || '';
    const site = buildCss(getSiteSelectors());
    const user = buildCss([...getElementSelectors(), ...getCustomSelectors()]);
    applyCss([generic, site, user].filter(Boolean).join('\n'));
  }

  // -------------------------------------------------------------------------
  // Estadísticas (badge + totales)
  // -------------------------------------------------------------------------
  function reportIncrement(kind, amount) {
    if (amount <= 0) return;
    try {
      chrome.runtime
        .sendMessage({ type: 'incrementBadge', kind, amount })
        .catch(() => {});
    } catch {
      /* extensión recargada */
    }
  }

  function countHiddenElements() {
    if (state.counted || !isCosmeticActive()) return;
    state.counted = true;
    const selectors = [...getSiteSelectors(), ...getCustomSelectors(), ...getElementSelectors()];
    if (!selectors.length) return;
    let matches = 0;
    try {
      matches = document.querySelectorAll(selectors.join(',\n')).length;
    } catch {
      try {
        matches = document.querySelectorAll([...getSiteSelectors(), ...getElementSelectors()].join(',\n')).length;
      } catch {
        matches = 0;
      }
    }
    const count = Math.min(matches, 200);
    if (count > 0) {
      state.cosmeticCount = count;
      reportIncrement('cosmetic', count);
    }
  }

  function scheduleCount() {
    const run = () => {
      if ('requestIdleCallback' in window) {
        window.requestIdleCallback(() => countHiddenElements(), { timeout: 2500 });
      } else {
        setTimeout(countHiddenElements, 600);
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', run, { once: true });
    } else {
      run();
    }
  }

  // -------------------------------------------------------------------------
  // Selector de elementos
  // -------------------------------------------------------------------------
  function cssPath(element) {
    if (!(element instanceof Element)) return '';
    const isUnique = (selector) => {
      try {
        return document.querySelectorAll(selector).length === 1;
      } catch {
        return false;
      }
    };
    const idSelector = (el) =>
      el.id && el.id.length <= 80 && !/\s/.test(el.id) ? `#${CSS.escape(el.id)}` : '';

    const directId = idSelector(element);
    if (directId && isUnique(directId)) return directId;

    const parts = [];
    let node = element;
    while (node && node.nodeType === 1 && node !== document.documentElement && parts.length < 7) {
      const nodeId = idSelector(node);
      if (nodeId && isUnique(nodeId)) {
        parts.unshift(nodeId);
        break;
      }
      let selector = node.localName;
      const classes = [...node.classList]
        .filter((name) => /^[A-Za-z_][\w-]*$/.test(name))
        .slice(0, 2);
      if (classes.length) {
        selector += classes.map((name) => `.${CSS.escape(name)}`).join('');
      } else {
        const parent = node.parentElement;
        if (parent) {
          const siblings = [...parent.children].filter((child) => child.localName === node.localName);
          if (siblings.length > 1) selector += `:nth-of-type(${siblings.indexOf(node) + 1})`;
        }
      }
      parts.unshift(selector);
      const candidate = parts.join(' > ');
      if (isUnique(candidate)) return candidate;
      node = node.parentElement;
    }
    return parts.join(' > ');
  }

  function showToast(message, tone = 'ok') {
    let toast = document.getElementById('clearweb-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'clearweb-toast';
      document.documentElement.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.cssText = [
      'position:fixed',
      'left:50%',
      'bottom:28px',
      'transform:translateX(-50%) translateY(8px)',
      'z-index:2147483647',
      'padding:10px 18px',
      'border-radius:999px',
      'font:600 13px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
      'color:#fff',
      `background:${tone === 'ok' ? '#059669' : '#dc2626'}`,
      'box-shadow:0 10px 30px rgba(0,0,0,.35)',
      'pointer-events:none',
      'opacity:0',
      'transition:opacity .18s ease, transform .18s ease',
      'max-width:80vw',
      'text-align:center',
    ].join(';');
    requestAnimationFrame(() => {
      toast.style.opacity = '1';
      toast.style.transform = 'translateX(-50%) translateY(0)';
    });
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(-50%) translateY(8px)';
      setTimeout(() => toast.remove(), 220);
    }, 2400);
  }

  function stopPicker(showMessage = false) {
    const picker = state.picker;
    if (!picker) return;
    state.picker = null;
    window.removeEventListener('mousemove', picker.onMove, true);
    window.removeEventListener('click', picker.onClick, true);
    window.removeEventListener('keydown', picker.onKey, true);
    window.removeEventListener('scroll', picker.onScroll, true);
    window.removeEventListener('resize', picker.onScroll, true);
    picker.overlay.remove();
    picker.tip.remove();
    if (showMessage) showToast('Selector cancelado', 'error');
  }

  async function saveElementRule(selector) {
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'addElementRule',
        host,
        selector,
      });
      if (response && response.settings) {
        state.settings = normalizeSettings(response.settings);
        applyCosmetic();
        state.cosmeticCount += 1;
        reportIncrement('cosmetic', 1);
        return true;
      }
    } catch {
      /* ignorar */
    }
    return false;
  }

  function startPicker() {
    if (state.picker) return { ok: true };
    if (!state.settings || !state.settings.enabled) {
      return { ok: false, reason: 'disabled' };
    }
    if (isAllowed(state.settings)) return { ok: false, reason: 'allowed' };

    const overlay = document.createElement('div');
    overlay.id = 'clearweb-picker-overlay';
    overlay.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #10b981;background:rgba(16,185,129,.18);border-radius:3px;display:none;box-sizing:border-box;box-shadow:0 0 0 9999px rgba(15,23,42,.12);';

    const tip = document.createElement('div');
    tip.id = 'clearweb-picker-tip';
    tip.textContent = 'Haz clic en el elemento que quieras ocultar · Esc para cancelar';
    tip.style.cssText =
      'position:fixed;z-index:2147483647;top:14px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fff;font:600 13px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:9px 16px;border-radius:999px;box-shadow:0 12px 30px rgba(0,0,0,.35);pointer-events:none;white-space:nowrap;max-width:92vw;overflow:hidden;text-overflow:ellipsis;';

    (document.body || document.documentElement).appendChild(overlay);
    (document.body || document.documentElement).appendChild(tip);

    const picker = {
      overlay,
      tip,
      target: null,
      onMove: null,
      onClick: null,
      onKey: null,
      onScroll: null,
    };

    const highlight = (target) => {
      if (!target) {
        overlay.style.display = 'none';
        return;
      }
      const rect = target.getBoundingClientRect();
      overlay.style.display = 'block';
      overlay.style.left = `${rect.left}px`;
      overlay.style.top = `${rect.top}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;
    };

    picker.onMove = (event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('#clearweb-picker-overlay, #clearweb-picker-tip, #clearweb-toast')) {
        return;
      }
      picker.target = target;
      highlight(target);
    };
    picker.onScroll = () => highlight(picker.target);
    picker.onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        stopPicker(true);
      }
    };
    picker.onClick = (event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const target =
        picker.target ||
        (event.target instanceof Element ? event.target : null);
      if (!(target instanceof Element)) return;
      const selector = cssPath(target);
      stopPicker();
      if (!selector) {
        showToast('No se pudo identificar el elemento', 'error');
        return;
      }
      saveElementRule(selector).then((ok) => {
        showToast(ok ? 'Elemento oculto en este sitio' : 'No se pudo guardar la regla', ok ? 'ok' : 'error');
      });
    };

    window.addEventListener('mousemove', picker.onMove, true);
    window.addEventListener('click', picker.onClick, true);
    window.addEventListener('keydown', picker.onKey, true);
    window.addEventListener('scroll', picker.onScroll, true);
    window.addEventListener('resize', picker.onScroll, true);
    state.picker = picker;
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Mensajes y cambios de ajustes
  // -------------------------------------------------------------------------
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'clearweb:getStats') {
      sendResponse({
        cosmetic: state.cosmeticCount,
        youtube: Number(globalThis.__CLEARWEB_YT_COUNT) || 0,
        picker: Boolean(state.picker),
        active: isCosmeticActive(),
      });
      return;
    }
    if (message.type === 'clearweb:startPicker') {
      sendResponse(startPicker());
      return;
    }
    if (message.type === 'clearweb:reapply') {
      applyCosmetic();
      sendResponse({ ok: true });
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    const wasActive = isCosmeticActive();
    state.settings = normalizeSettings(changes.settings.newValue);
    applyCosmetic();
    const nowActive = isCosmeticActive();
    if (wasActive && !nowActive) {
      stopPicker();
      state.counted = false;
    } else if (!wasActive && nowActive) {
      state.counted = false;
      scheduleCount();
    }
  });

  // -------------------------------------------------------------------------
  // Arranque
  // -------------------------------------------------------------------------
  async function init() {
    state.settings = await readSettings();
    if (!state.settings) return;
    applyCosmetic();
    scheduleCount();
  }

  init();
})();
