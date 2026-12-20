/**
 * ClearWeb — parche de YouTube en el mundo MAIN (contexto de la página).
 *
 * YouTube sirve la información de los anuncios dentro de las respuestas JSON
 * del reproductor (adPlacements, playerAds, adSlots, ...). Este script elimina
 * esas claves antes de que el reproductor las lea, de modo que el vídeo se
 * reproduce sin anuncios y sin necesidad de descargar bloques de vídeo extra.
 *
 * Es la misma técnica que usan uBlock Origin (scriptlet json-prune) y otros
 * bloqueadores open source; aquí está escrita de forma mínima y defensiva.
 *
 * Además desactiva los popups de detección de bloqueadores («¿El vídeo se
 * interrumpe?»), que YouTube usa para retener el arranque del vídeo, y pide
 * desde la primera petición el contexto de reproducción sin anuncios
 * (`params: "eAFgAQ"`). Si se borran los anuncios después de que el servidor
 * los haya asignado, SABR retiene el inicio del vídeo varios segundos y envía
 * ese aviso; pidiéndolo sin anuncios desde el principio no hay retención.
 */
(() => {
  'use strict';

  if (!/(^|\.)youtube(-nocookie)?\.com$/i.test(location.hostname)) return;

  const AD_KEYS = [
    'adPlacements',
    'playerAds',
    'adSlots',
    'adBreakParams',
    'adBreakHeartbeatParams',
    'adBreakServiceRenderer',
    'adParams',
  ];
  const CONTAINER_KEYS = [
    'playerResponse',
    'player',
    'args',
    'response',
    'data',
    'initialData',
    'raw_player_response',
  ];
  const visited = new WeakSet();
  const nativeParse = JSON.parse;
  const nativeStringify = JSON.stringify;

  function prune(node, depth) {
    if (!node || typeof node !== 'object' || depth > 6) return;
    if (visited.has(node)) return;
    visited.add(node);
    for (const key of AD_KEYS) {
      if (key in node) {
        try {
          delete node[key];
        } catch {
          /* objeto congelado */
        }
      }
    }
    for (const key of CONTAINER_KEYS) {
      const child = node[key];
      if (child && typeof child === 'object') prune(child, depth + 1);
    }
  }

  function looksLikePlayerPayload(data) {
    if (!data || typeof data !== 'object') return false;
    for (const key of AD_KEYS) if (key in data) return true;
    for (const key of CONTAINER_KEYS) {
      if (data[key] && typeof data[key] === 'object') return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Reproducción sin anuncios desde la primera petición (SABR)
  // -------------------------------------------------------------------------
  // El contexto ad-free es el mismo que YouTube usa para las previsualizaciones
  // silenciadas, así que el servidor añade `playerConfig.audioConfig.muteOnStart`.
  // Solo se quita ese indicador en las respuestas de los vídeos que pedimos con
  // el contexto ad-free; las previsualizaciones siguen silenciadas.
  const LEVERS = ['eAFgAQ', '8AUB', 'none'];
  const UBO_PARAM_RE = /^(YAHI|oAEB)/;
  const UBO_UA_RE = /; (channel|yahi|adunit|inline|oaeb|eafg|yaf4)\b/;
  const MAX_TRACKED_VIDEOS = 30;
  const leverStateByVideo = new Map();
  const leveredVideos = new Set();

  function rememberLevered(videoId) {
    if (leveredVideos.has(videoId)) leveredVideos.delete(videoId);
    leveredVideos.add(videoId);
    while (leveredVideos.size > MAX_TRACKED_VIDEOS) {
      leveredVideos.delete(leveredVideos.values().next().value);
    }
  }

  function hasPlayerResponseShape(data) {
    if (!data || typeof data !== 'object') return false;
    if (Array.isArray(data)) {
      return data.length < 10 && data.some((item) => item && typeof item === 'object' && item.playerResponse);
    }
    return Boolean(data.playerConfig || data.playerResponse);
  }

  function unmuteResponse(data) {
    if (!leveredVideos.size || !hasPlayerResponseShape(data)) return false;
    let changed = false;
    const list = Array.isArray(data)
      ? data.map((item) => item && item.playerResponse)
      : [data.playerResponse || data];
    for (const response of list) {
      if (!response || typeof response !== 'object') continue;
      const audio = response.playerConfig && response.playerConfig.audioConfig;
      const videoId = response.videoDetails && response.videoDetails.videoId;
      if (
        audio &&
        audio.muteOnStart === true &&
        typeof videoId === 'string' &&
        leveredVideos.has(videoId)
      ) {
        delete audio.muteOnStart;
        changed = true;
      }
    }
    return changed;
  }

  function ytcfgValue(key) {
    try {
      const cfg = globalThis.ytcfg;
      if (!cfg) return undefined;
      if (typeof cfg.get === 'function') return cfg.get(key);
      return cfg.data_ ? cfg.data_[key] : undefined;
    } catch {
      return undefined;
    }
  }

  // true / false, o null si no se puede saber (en ese caso no se toca nada).
  function isPremiumAccount() {
    if (ytcfgValue('LOGGED_IN') === false) return false;
    try {
      const data = globalThis.ytInitialData;
      const logo = data?.topbar?.desktopTopbarRenderer?.logo;
      const raw = logo ? nativeStringify(logo) : '';
      const icon = /"iconType":"([A-Z0-9_]+)"/.exec(raw);
      if (icon && icon[1].includes('PREMIUM')) return true;
      const tip = /"tooltipText":\{"runs":\[\{"text":"([^"]*)"/.exec(raw);
      if (tip && /premium/i.test(tip[1])) return true;
      if (icon && icon[1].startsWith('YOUTUBE')) return false;
    } catch {
      /* datos aún no disponibles */
    }
    try {
      const el = document.querySelector('ytd-topbar-logo-renderer');
      if (el) {
        const text = (el.getAttribute('title') || '') + ' ' + (el.textContent || '');
        if (/premium/i.test(text)) return true;
      }
    } catch {
      /* DOM aún no disponible */
    }
    return null;
  }

  function isPlayerUrl(url) {
    return typeof url === 'string' && /\/youtubei\/v1\/(player|get_watch)\b/.test(url);
  }

  function getLeverState(videoId) {
    let state = leverStateByVideo.get(videoId);
    if (state) {
      leverStateByVideo.delete(videoId);
    } else {
      state = { idx: 0, lever: '', at: 0, requests: 0, lastRequest: 0, timers: [] };
    }
    leverStateByVideo.set(videoId, state);
    while (leverStateByVideo.size > MAX_TRACKED_VIDEOS) {
      const oldest = leverStateByVideo.keys().next().value;
      clearChecks(leverStateByVideo.get(oldest));
      leverStateByVideo.delete(oldest);
    }
    return state;
  }

  function clearChecks(state) {
    for (const timer of state.timers) clearTimeout(timer);
    state.timers = [];
  }

  function currentPlayerVideoId() {
    try {
      const player = document.getElementById('movie_player');
      return player && player.getVideoData ? player.getVideoData().video_id : null;
    } catch {
      return null;
    }
  }

  function isVideoPlaying(videoId) {
    try {
      const player = document.getElementById('movie_player');
      return (
        player.getVideoData().video_id === videoId &&
        player.getPlayerState() === 1 &&
        player.getCurrentTime() > 0.2
      );
    } catch {
      return false;
    }
  }

  function nextLever(videoId) {
    const state = leverStateByVideo.get(videoId);
    if (!state || state.idx >= LEVERS.length - 1) return false;
    state.idx += 1;
    state.lever = '';
    state.requests = 0;
    clearChecks(state);
    return true;
  }

  function advanceLever(videoId) {
    if (!nextLever(videoId)) return;
    try {
      const player = document.getElementById('movie_player');
      if (player && currentPlayerVideoId() === videoId) {
        const time = Math.floor(player.getCurrentTime()) || 0;
        if (time > 0) player.loadVideoById(videoId, time);
        else player.loadVideoById(videoId);
      }
    } catch {
      /* el reproductor aún no está listo */
    }
  }

  function mediaIsArriving() {
    try {
      const player = document.getElementById('movie_player');
      const video = player && player.querySelector('video');
      const buffered = video && video.buffered;
      if (buffered && buffered.length && buffered.end(buffered.length - 1) > 0.05) return true;
      const fraction = player && typeof player.getVideoLoadedFraction === 'function'
        ? +player.getVideoLoadedFraction() || 0
        : 0;
      return fraction > 0;
    } catch {
      return false;
    }
  }

  function noticeIsShowing() {
    try {
      const container = document.querySelector('.ytSnackbarContainerOpened');
      const text = container
        ? String(container.textContent || '').replace(/\s+/g, ' ')
        : '';
      return /se interrumpe|experienc\w*\s+interrupt|interrupt\w*\s*video/i.test(text);
    } catch {
      return false;
    }
  }

  function checkLever(videoId) {
    const state = leverStateByVideo.get(videoId);
    if (!state || state.lever === '' || state.lever === 'none') return;
    if (currentPlayerVideoId() !== videoId) return;
    if (isVideoPlaying(videoId)) {
      clearChecks(state);
      return;
    }
    const player = document.getElementById('movie_player');
    if (!player) return;
    let status = '';
    try {
      status = player.getPlayerResponse?.()?.playabilityStatus?.status || '';
    } catch {
      /* ignorar */
    }
    const skip = new Set([
      'OK',
      'LOGIN_REQUIRED',
      'CONTENT_CHECK_REQUIRED',
      'AGE_CHECK_REQUIRED',
      'AGE_VERIFICATION_REQUIRED',
      'LIVE_STREAM_OFFLINE',
    ]);
    if (status && !skip.has(status)) {
      advanceLever(videoId);
      return;
    }
    if (noticeIsShowing()) {
      advanceLever(videoId);
      return;
    }
    let adShowing = false;
    try {
      adShowing = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
    } catch {
      /* ignorar */
    }
    if (adShowing || mediaIsArriving()) return;
    let time = 0;
    let playerState = null;
    try {
      time = player.getCurrentTime() || 0;
      playerState = player.getPlayerState();
    } catch {
      /* ignorar */
    }
    // Solo se considera fallo si además no llega ningún dato de vídeo y la
    // pestaña está visible (una pestaña en segundo plano no carga hasta mostrarse).
    if (
      document.visibilityState !== 'hidden' &&
      time < 0.5 &&
      playerState !== 1 &&
      Date.now() - state.at >= 6000
    ) {
      advanceLever(videoId);
    }
  }

  function scheduleChecks(videoId, state) {
    clearChecks(state);
    for (const delay of [4000, 6500]) {
      state.timers.push(setTimeout(() => {
        try {
          checkLever(videoId);
        } catch {
          /* nunca romper el reproductor */
        }
      }, delay));
    }
  }

  function editPlayerBody(body) {
    const client = body && body.context && body.context.client;
    if (!client || client.clientName !== 'WEB') return false;
    const playerRequest =
      body.playerRequest && typeof body.playerRequest === 'object' ? body.playerRequest : null;
    const videoId = body.videoId || (playerRequest && playerRequest.videoId);
    if (!videoId) return false;
    if (isPremiumAccount() !== false) return false;
    if (typeof client.userAgent === 'string' && UBO_UA_RE.test(client.userAgent)) return false;

    const contexts = [body.playbackContext, playerRequest && playerRequest.playbackContext].filter(
      (ctx) => ctx && typeof ctx === 'object',
    );
    const holders = [body, playerRequest, ...contexts].filter(Boolean);
    // Peticiones que ya traen los parámetros de uBlock o de las previsualizaciones.
    if (holders.some((holder) => typeof holder.params === 'string' && UBO_PARAM_RE.test(holder.params))) {
      return false;
    }

    const state = getLeverState(videoId);
    const now = Date.now();
    const repeated = now - (state.lastRequest || 0) < 50;
    if (!repeated) state.lastRequest = now;

    // Si el servidor rechaza el parámetro, el reproductor repite la petición en
    // bucle. Se avanza al siguiente modo cuando se repite demasiadas veces.
    if (
      state.idx < LEVERS.length - 1 &&
      state.lever !== '' &&
      state.lever !== 'none' &&
      state.lever === LEVERS[state.idx] &&
      now - state.at < 5000 &&
      !repeated &&
      !isVideoPlaying(videoId) &&
      ++state.requests >= 5
    ) {
      nextLever(videoId);
    }

    const lever = LEVERS[state.idx];
    if (lever === 'none') {
      state.lever = 'none';
      state.requests = 0;
      clearChecks(state);
      return false;
    }

    body.params = lever;
    if (playerRequest) playerRequest.params = lever;
    for (const ctx of contexts) ctx.params = lever;
    try {
      delete client.configInfo.appInstallData;
    } catch {
      /* ignorar */
    }

    rememberLevered(videoId);
    const isNewStart =
      state.lever !== lever || (state.timers.length === 0 && now - state.at > 10000);
    if (isNewStart) {
      state.lever = lever;
      state.at = now;
      state.requests = 0;
      scheduleChecks(videoId, state);
    }
    return true;
  }

  function transformPlayerBody(text) {
    if (
      typeof text !== 'string' ||
      text.length < 40 ||
      text.charCodeAt(0) !== 123 ||
      text.indexOf('"contentPlaybackContext"') === -1
    ) {
      return text;
    }
    let body;
    try {
      body = nativeParse(text);
    } catch {
      return text;
    }
    try {
      if (!editPlayerBody(body)) return text;
      return nativeStringify(body);
    } catch {
      return text;
    }
  }

  // Vídeos abiertos directamente (nueva pestaña, enlace externo o recarga):
  // la primera respuesta del reproductor viene incrustada en la página
  // (`ytInitialPlayerResponse`) y no pasa por ninguna petición que se pueda
  // editar. Si esa respuesta trae anuncios asignados, se recarga el vídeo una
  // vez cuando el reproductor está listo para que la nueva petición use el
  // contexto ad-free.
  let directStart = null;

  function filled(value) {
    return Array.isArray(value) ? value.length > 0 : Boolean(value);
  }

  function seenInitialPlayerResponse(response) {
    if (!response || typeof response !== 'object' || location.pathname !== '/watch') return;
    if (!filled(response.adSlots) && !filled(response.playerAds)) return;
    const videoId = response.videoDetails && response.videoDetails.videoId;
    if (!videoId || !response.playabilityStatus || response.playabilityStatus.status !== 'OK') return;
    const config = response.playerConfig && response.playerConfig.playbackStartConfig;
    directStart = {
      videoId,
      start: (config && +config.startSeconds) || 0,
      seen: Date.now(),
      waited: 0,
    };
    requestAnimationFrame(tryDirectStart);
  }

  function tryDirectStart() {
    const direct = directStart;
    if (!direct) return;
    const stop = () => {
      directStart = null;
    };
    const now = Date.now();
    direct.waited += Math.min(Math.max(now - direct.seen, 0), 1000);
    direct.seen = now;
    const next = () => {
      if (direct.waited > 30000) stop();
      else requestAnimationFrame(tryDirectStart);
    };
    if (location.pathname !== '/watch' || new URLSearchParams(location.search).get('v') !== direct.videoId) {
      stop();
      return;
    }
    if (leverStateByVideo.has(direct.videoId)) {
      stop();
      return;
    }
    const premium = isPremiumAccount();
    if (premium === true) {
      stop();
      return;
    }
    if (premium === null) {
      next();
      return;
    }
    const player = document.getElementById('movie_player');
    if (!player || typeof player.loadVideoById !== 'function' || typeof player.getVideoData !== 'function') {
      next();
      return;
    }
    let videoData = null;
    try {
      videoData = player.getVideoData();
    } catch {
      /* ignorar */
    }
    if (!videoData || videoData.video_id !== direct.videoId) {
      next();
      return;
    }
    let time = 0;
    let playerState = null;
    try {
      time = player.getCurrentTime() || 0;
      playerState = player.getPlayerState();
    } catch {
      /* ignorar */
    }
    if (playerState === 1 || time > direct.start + 0.2) {
      stop();
      return;
    }
    if (mediaIsArriving()) {
      stop();
      return;
    }
    stop();
    try {
      if (direct.start > 0) player.loadVideoById(direct.videoId, direct.start);
      else player.loadVideoById(direct.videoId);
    } catch {
      /* ignorar */
    }
  }

  function installAdFreePlayback() {
    if (window.top !== window) return;
    if (location.hostname !== 'www.youtube.com' || location.pathname.startsWith('/tv')) return;

    const encoderProto = window.TextEncoder && window.TextEncoder.prototype;
    if (encoderProto && encoderProto.encode) {
      encoderProto.encode = new Proxy(encoderProto.encode, {
        apply(target, thisArg, args) {
          if (args.length && typeof args[0] === 'string') {
            const next = transformPlayerBody(args[0]);
            if (next !== args[0]) args = [next, ...Array.prototype.slice.call(args, 1)];
          }
          return Reflect.apply(target, thisArg, args);
        },
      });
    }

    const xhrProto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
    if (xhrProto && xhrProto.send) {
      xhrProto.send = new Proxy(xhrProto.send, {
        apply(target, thisArg, args) {
          if (args.length && typeof args[0] === 'string') {
            const next = transformPlayerBody(args[0]);
            if (next !== args[0]) args = [next];
          }
          return Reflect.apply(target, thisArg, args);
        },
      });
    }

    const fixInit = (init) => {
      if (!init || typeof init !== 'object' || typeof init.body !== 'string') return init;
      const next = transformPlayerBody(init.body);
      return next === init.body ? init : { ...init, body: next };
    };
    if (window.Request) {
      window.Request = new Proxy(window.Request, {
        construct(target, args, newTarget) {
          if (args.length > 1) {
            args = [args[0], fixInit(args[1]), ...Array.prototype.slice.call(args, 2)];
          }
          return Reflect.construct(target, args, newTarget);
        },
      });
    }
    const nativeFetch = window.fetch;
    if (typeof nativeFetch === 'function') {
      window.fetch = new Proxy(nativeFetch, {
        apply(target, thisArg, args) {
          if (args.length > 1) {
            args = [args[0], fixInit(args[1]), ...Array.prototype.slice.call(args, 2)];
          }
          return Reflect.apply(target, thisArg, args);
        },
      });
    }
  }

  installAdFreePlayback();

  // 1) JSON.parse: la mayoría de respuestas de /youtubei/v1/player pasan por aquí.
  JSON.parse = function patchedParse(text, reviver) {
    const result = nativeParse.call(this, text, reviver);
    try {
      if (result && typeof result === 'object') {
        if (leveredVideos.size) unmuteResponse(result);
        if (
          typeof text === 'string' &&
          text.length > 40 &&
          (text.includes('"adPlacements"') ||
            text.includes('"playerAds"') ||
            text.includes('"adSlots"') ||
            text.includes('"adBreakHeartbeatParams"'))
        ) {
          prune(result, 0);
        }
      }
    } catch {
      /* nunca romper JSON.parse */
    }
    return result;
  };

  // 2) response.json(): atrapa respuestas que no pasan por JSON.parse directamente.
  if (typeof Response !== 'undefined' && Response.prototype && Response.prototype.json) {
    const nativeJson = Response.prototype.json;
    Response.prototype.json = function patchedJson() {
      return nativeJson.apply(this, arguments).then((data) => {
        try {
          if (leveredVideos.size) unmuteResponse(data);
          if (looksLikePlayerPayload(data)) prune(data, 0);
        } catch {
          /* ignorar */
        }
        return data;
      });
    };
  }

  // 2b) response.text(): algunas respuestas del reproductor se leen como texto.
  if (typeof Response !== 'undefined' && Response.prototype && Response.prototype.text) {
    const nativeText = Response.prototype.text;
    Response.prototype.text = function patchedText() {
      const response = this;
      return nativeText.apply(this, arguments).then((text) => {
        if (
          typeof text !== 'string' ||
          !leveredVideos.size ||
          !isPlayerUrl(response && response.url) ||
          !/"muteOnStart"\s*:\s*true/.test(text)
        ) {
          return text;
        }
        try {
          const prefix = /^\)\]\}'?\s*/.exec(text);
          const head = prefix ? prefix[0] : '';
          const data = nativeParse(text.slice(head.length));
          return unmuteResponse(data) ? head + nativeStringify(data) : text;
        } catch {
          return text;
        }
      });
    };
  }

  // 3) ytInitialPlayerResponse: viene incrustado en el HTML inicial.
  try {
    const property = 'ytInitialPlayerResponse';
    const descriptor = Object.getOwnPropertyDescriptor(window, property);
    let stored = descriptor && !descriptor.get ? descriptor.value : undefined;
    if (!descriptor || descriptor.configurable) {
      Object.defineProperty(window, property, {
        configurable: true,
        enumerable: true,
        get() {
          return descriptor && descriptor.get ? descriptor.get.call(window) : stored;
        },
        set(value) {
          try {
            seenInitialPlayerResponse(value);
          } catch {
            /* ignorar */
          }
          try {
            prune(value, 0);
          } catch {
            /* ignorar */
          }
          if (descriptor && descriptor.set) descriptor.set.call(window, value);
          stored = value;
        },
      });
    }
  } catch {
    /* si YouTube ya lo definió, no pasa nada */
  }

  // 4) Popups de detección de bloqueadores.
  //    YouTube lanza el aviso «¿El vídeo se interrumpe? Descubre por qué» (y
  //    el muro de "bloqueador no permitido") a través de su sistema de
  //    popups, leyendo `yt.config_.openPopupConfig.supportedPopups`. Si la
  //    clave correspondiente es falsa, el reproductor la omite y no llega a
  //    pintarla. Es la misma técnica que el scriptlet `set` de uBlock Origin.
  const POPUP_KEY_RE = /adblock|interrup/i;
  const POPUP_GUARD_TICKS = 180; // 180 × 250 ms ≈ 45 s por reproducción
  let popupGuardTimer = null;
  let popupGuardTicks = 0;

  function disableAdBlockPopups() {
    try {
      const supported = globalThis.yt?.config_?.openPopupConfig?.supportedPopups;
      if (!supported || typeof supported !== 'object') return;
      for (const key of Object.keys(supported)) {
        if (POPUP_KEY_RE.test(key) && supported[key] !== false) {
          supported[key] = false;
        }
      }
    } catch {
      /* YouTube aún no ha montado la configuración */
    }
  }

  function startPopupGuard() {
    disableAdBlockPopups();
    // Si ya está vigilando no se reinicia: `yt-player-updated` puede llegar
    // muy a menudo y no tiene sentido recrear el intervalo continuamente.
    if (popupGuardTimer) return;
    popupGuardTicks = 0;
    popupGuardTimer = setInterval(() => {
      disableAdBlockPopups();
      if (++popupGuardTicks >= POPUP_GUARD_TICKS) {
        clearInterval(popupGuardTimer);
        popupGuardTimer = null;
      }
    }, 250);
  }

  startPopupGuard();
  for (const eventName of ['yt-navigate-finish', 'yt-player-updated']) {
    window.addEventListener(eventName, startPopupGuard, true);
  }
})();
