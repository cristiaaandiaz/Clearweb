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
 */
(() => {
  'use strict';

  if (!/(^|\.)youtube(-nocookie)?\.com$/i.test(location.hostname)) return;

  const AD_KEYS = [
    'adPlacements',
    'playerAds',
    'adSlots',
    'adBreakHeartbeatParams',
    'adBreakServiceRenderer',
    'adParams',
  ];
  const CONTAINER_KEYS = ['playerResponse', 'player', 'args', 'response', 'data', 'initialData'];
  const visited = new WeakSet();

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

  // 1) JSON.parse: la mayoría de respuestas de /youtubei/v1/player pasan por aquí.
  const nativeParse = JSON.parse;
  JSON.parse = function patchedParse(text, reviver) {
    const result = nativeParse.call(this, text, reviver);
    try {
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
          if (looksLikePlayerPayload(data)) prune(data, 0);
        } catch {
          /* ignorar */
        }
        return data;
      });
    };
  }

  // 3) ytInitialPlayerResponse: viene incrustado en el HTML inicial.
  try {
    let stored;
    Object.defineProperty(window, 'ytInitialPlayerResponse', {
      configurable: true,
      enumerable: true,
      get() {
        return stored;
      },
      set(value) {
        try {
          prune(value, 0);
        } catch {
          /* ignorar */
        }
        stored = value;
      },
    });
  } catch {
    /* si YouTube ya lo definió, no pasa nada */
  }
})();
