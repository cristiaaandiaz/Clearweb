/**
 * ClearWeb — manejo de YouTube (mundo aislado).
 *
 * Complementa al parche del mundo MAIN:
 *  - Oculta espacios publicitarios del muro, del feed y del reproductor.
 *  - Pulsa automáticamente el botón "Saltar anuncio" y acelera el final de los
 *    anuncios no omitibles (silencio + salto al final).
 *  - Cierra el aviso de "bloqueador de anuncios no permitido" si apareciera.
 *  - Cuenta los anuncios evitados para el badge.
 */
(() => {
  'use strict';

  const host = location.hostname.toLowerCase();
  if (!/(^|\.)youtube(-nocookie)?\.com$/i.test(host)) return;

  const YT_CSS = `
#masthead-ad,
#player-ads,
#panels-full-bleed-container > ytd-ads-engagement-panel-content-renderer,
ytd-ad-slot-renderer,
ytd-in-feed-ad-layout-renderer,
ytd-banner-promo-renderer,
ytd-statement-banner-renderer,
ytd-promoted-sparkles-web-renderer,
ytd-promoted-sparkles-text-search-renderer,
ytd-promoted-video-renderer,
ytd-display-ad-renderer,
ytd-companion-slot-renderer,
ytd-action-companion-ad-renderer,
ytd-player-legacy-desktop-watch-ads-renderer,
ytd-merch-shelf-renderer,
ytd-brand-video-shelf-renderer,
ytd-rich-item-renderer:has(ytd-ad-slot-renderer),
ytd-rich-item-renderer:has(ytd-in-feed-ad-layout-renderer),
ytd-rich-section-renderer:has(ytd-statement-banner-renderer),
ytd-rich-section-renderer:has(ytd-banner-promo-renderer),
ytd-reel-video-renderer:has(ytd-ad-slot-renderer),
ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"],
ytd-enforcement-message-view-model,
tp-yt-paper-dialog:has(ytd-enforcement-message-view-model),
ytd-popup-container:has(ytd-enforcement-message-view-model),
.ytp-ad-overlay-container,
.ytp-ad-overlay-slot,
.ytp-ad-image-overlay,
.ytp-ad-text-overlay,
.ytp-ad-survey,
.ytp-ad-player-overlay-layout,
.ytp-ad-module .ytp-ad-player-overlay,
.ytp-ad-progress-list {
  display: none !important;
}
`;

  const SKIP_SELECTORS = [
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button-container button',
    'button.ytp-ad-skip-button',
    '.ytp-ad-survey button[type="submit"]',
  ];

  const DEFAULTS = { enabled: true, youtubeEnhanced: true, allowlist: [] };

  const state = {
    settings: null,
    sheet: null,
    cssApplied: false,
    player: null,
    playerObserver: null,
    adInterval: null,
    adActive: false,
    adStartedAt: 0,
    mutedByUs: false,
    previousMuted: false,
    lastAdEnd: 0,
    scanTimer: null,
    scanAttempts: 0,
  };

  const MULTI_PART = new Set([
    'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.nz',
    'com.br', 'com.ar', 'com.mx', 'com.co', 'com.pe', 'com.cl', 'com.es', 'com.tr',
  ]);

  function siteDomain(value) {
    let h = value;
    if (/^[0-9.]+$/.test(h) || h.includes(':')) return h;
    if (h.startsWith('www.')) h = h.slice(4);
    const parts = h.split('.');
    if (parts.length <= 2) return h;
    return MULTI_PART.has(parts.slice(-2).join('.')) ? parts.slice(-3).join('.') : parts.slice(-2).join('.');
  }

  function isActive() {
    const s = state.settings;
    if (!s || !s.enabled || s.youtubeEnhanced === false) return false;
    const list = Array.isArray(s.allowlist) ? s.allowlist : [];
    if (!list.length) return true;
    const site = siteDomain(host);
    return !list.some((entry) => entry === host || entry === site || host.endsWith(`.${entry}`));
  }

  function normalize(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      ...DEFAULTS,
      ...s,
      allowlist: Array.isArray(s.allowlist) ? s.allowlist : [],
    };
  }

  // -------------------------------------------------------------------------
  // CSS
  // -------------------------------------------------------------------------
  function applyCss() {
    if (!isActive()) {
      if (state.sheet) {
        try {
          document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
            (sheet) => sheet !== state.sheet,
          );
        } catch {
          /* ignorar */
        }
        state.sheet = null;
        state.cssApplied = false;
      }
      const fallback = document.getElementById('clearweb-youtube-css');
      if (fallback) fallback.remove();
      return;
    }
    if (state.cssApplied) return;
    try {
      if (!state.sheet) {
        state.sheet = new CSSStyleSheet();
        state.sheet.replaceSync(YT_CSS);
      }
      if (!document.adoptedStyleSheets.includes(state.sheet)) {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, state.sheet];
      }
      state.cssApplied = true;
    } catch {
      const style = document.createElement('style');
      style.id = 'clearweb-youtube-css';
      style.textContent = YT_CSS;
      (document.head || document.documentElement || document).appendChild(style);
      state.cssApplied = true;
    }
  }

  // -------------------------------------------------------------------------
  // Anuncios en el reproductor
  // -------------------------------------------------------------------------
  function findPlayer() {
    return document.getElementById('movie_player');
  }

  function findVideo(player) {
    return (
      player.querySelector('video.html5-main-video') ||
      player.querySelector('video') ||
      null
    );
  }

  function findSkipButton(player) {
    for (const selector of SKIP_SELECTORS) {
      const button = player.querySelector(selector);
      if (button && !button.disabled) return button;
    }
    return null;
  }

  function isAdShowing(player) {
    return (
      player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')
    );
  }

  function handleAdTick() {
    const player = state.player || findPlayer();
    if (!player || !state.adActive) return;
    if (!isAdShowing(player)) {
      endAd(player);
      return;
    }
    const button = findSkipButton(player);
    if (button) {
      try {
        button.click();
      } catch {
        /* ignorar */
      }
    }
    const video = findVideo(player);
    if (video && Date.now() - state.adStartedAt > 1100) {
      try {
        if (!video.muted) {
          state.previousMuted = false;
          state.mutedByUs = true;
          video.muted = true;
        }
        if (
          Number.isFinite(video.duration) &&
          video.duration > 0.3 &&
          video.currentTime < video.duration - 0.15
        ) {
          video.currentTime = Math.max(0, video.duration - 0.1);
        }
      } catch {
        /* algunos anuncios no permiten seek */
      }
    }
  }

  function startAd(player) {
    state.adActive = true;
    state.adStartedAt = Date.now();
    const video = findVideo(player);
    if (video && !video.muted) {
      state.previousMuted = false;
      state.mutedByUs = true;
      try {
        video.muted = true;
      } catch {
        /* ignorar */
      }
    }
    if (state.adInterval) clearInterval(state.adInterval);
    state.adInterval = setInterval(handleAdTick, 250);
    handleAdTick();
  }

  function endAd(player) {
    state.adActive = false;
    if (state.adInterval) {
      clearInterval(state.adInterval);
      state.adInterval = null;
    }
    if (state.mutedByUs) {
      state.mutedByUs = false;
      const video = findVideo(player);
      if (video) {
        try {
          video.muted = state.previousMuted;
        } catch {
          /* ignorar */
        }
      }
    }
    const now = Date.now();
    if (now - state.lastAdEnd > 1000) {
      state.lastAdEnd = now;
      globalThis.__CLEARWEB_YT_COUNT = (globalThis.__CLEARWEB_YT_COUNT || 0) + 1;
      try {
        chrome.runtime
          .sendMessage({ type: 'incrementBadge', kind: 'youtube', amount: 1 })
          .catch(() => {});
      } catch {
        /* extensión recargada */
      }
    }
    try {
      player.playVideo?.();
    } catch {
      /* ignorar */
    }
  }

  function checkAdState() {
    const player = state.player || findPlayer();
    if (!player) return;
    if (isAdShowing(player)) {
      if (!state.adActive) startAd(player);
    } else if (state.adActive) {
      endAd(player);
    }
  }

  function attachPlayer(player) {
    if (!player || player === state.player) return;
    if (state.playerObserver) state.playerObserver.disconnect();
    state.player = player;
    state.playerObserver = new MutationObserver(checkAdState);
    state.playerObserver.observe(player, { attributes: true, attributeFilter: ['class'] });
    checkAdState();
  }

  function scanPlayer() {
    const player = findPlayer();
    if (player) attachPlayer(player);
  }

  // -------------------------------------------------------------------------
  // Aviso anti-adblock de YouTube
  // -------------------------------------------------------------------------
  function dismissEnforcement() {
    const nodes = document.querySelectorAll(
      'ytd-enforcement-message-view-model, ytd-popup-container ytd-enforcement-message-view-model',
    );
    if (!nodes.length) return;
    for (const node of nodes) {
      const dialog = node.closest('tp-yt-paper-dialog') || node;
      dialog.remove();
    }
    document.querySelectorAll('tp-yt-iron-overlay-backdrop').forEach((element) => element.remove());
    document.documentElement.style.removeProperty('overflow');
    if (document.body) document.body.style.removeProperty('overflow');
    const player = state.player || findPlayer();
    try {
      player?.playVideo?.();
    } catch {
      /* ignorar */
    }
  }

  // -------------------------------------------------------------------------
  // Navegación / SPA
  // -------------------------------------------------------------------------
  function onNavigate() {
    if (!isActive()) return;
    setTimeout(() => {
      if (!isActive()) return;
      scanPlayer();
      dismissEnforcement();
      checkAdState();
    }, 180);
    setTimeout(() => {
      if (isActive()) dismissEnforcement();
    }, 1200);
  }

  function onReady() {
    if (!isActive()) return;
    scanPlayer();
    dismissEnforcement();
  }

  function startScanning() {
    if (state.scanTimer) return;
    state.scanAttempts = 0;
    const tick = () => {
      scanPlayer();
      state.scanAttempts += 1;
      if (state.player || state.scanAttempts > 40) {
        clearInterval(state.scanTimer);
        state.scanTimer = null;
      }
    };
    state.scanTimer = setInterval(tick, 400);
    tick();
  }

  function stopEverything() {
    if (state.scanTimer) {
      clearInterval(state.scanTimer);
      state.scanTimer = null;
    }
    if (state.playerObserver) {
      state.playerObserver.disconnect();
      state.playerObserver = null;
    }
    if (state.adInterval) {
      clearInterval(state.adInterval);
      state.adInterval = null;
    }
    if (state.adActive && state.player) endAd(state.player);
    state.adActive = false;
    state.player = null;
  }

  function refresh() {
    applyCss();
    if (isActive()) {
      startScanning();
    } else {
      stopEverything();
    }
  }

  // -------------------------------------------------------------------------
  // Arranque
  // -------------------------------------------------------------------------
  async function init() {
    try {
      const stored = await chrome.storage.local.get('settings');
      state.settings = normalize(stored.settings);
    } catch {
      return;
    }
    for (const eventName of [
      'yt-page-data-updated',
      'yt-navigate-finish',
      'yt-player-updated',
      'yt-navigate',
    ]) {
      window.addEventListener(eventName, onNavigate, true);
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', onReady, { once: true });
    } else {
      onReady();
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      state.settings = normalize(changes.settings.newValue);
      refresh();
      if (isActive()) onNavigate();
    });
    refresh();
  }

  init();
})();
