/**
 * ClearWeb — escudo contra ventanas emergentes (popups / popunders).
 *
 * Se inyecta en el mundo MAIN al inicio del documento, en todos los marcos.
 * Los scripts de popunder rotan de dominio constantemente y suelen:
 *   1) insertar una capa transparente a pantalla completa con un z-index
 *      enorme y escuchar el primer clic para abrir una ventana de anuncio;
 *   2) llamar a window.open() durante mousedown/pointerdown (antes del click).
 *
 * Aquí neutralizamos las capas sospechosas antes de que el script de la página
 * reciba el evento y bloqueamos las llamadas a window.open() que ocurren en
 * mitad de una pulsación, sin llegar a afectar a enlaces o botones normales.
 */
(() => {
  const MIN_Z = 100000;
  const EVENTS = [
    'pointerdown',
    'mousedown',
    'pointerup',
    'mouseup',
    'click',
    'auxclick',
    'touchstart',
    'touchend',
  ];

  function isViewportCover(node) {
    const rect = node.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement?.clientWidth || 0;
    const vh = window.innerHeight || document.documentElement?.clientHeight || 0;
    if (!vw || !vh) return false;
    return rect.width >= vw * 0.8 && rect.height >= vh * 0.8;
  }

  /** Capa transparente, vacía y a pantalla completa con z-index desorbitado. */
  function isClickJackLayer(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node === document.documentElement || node === document.body) return false;
    let cs;
    try {
      cs = getComputedStyle(node);
    } catch {
      return false;
    }
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') {
      return false;
    }
    if (cs.position !== 'fixed' && cs.position !== 'absolute') return false;
    const z = Number(cs.zIndex);
    if (!(z >= MIN_Z)) return false;
    if (!isViewportCover(node)) return false;
    const bg = cs.backgroundColor || '';
    const transparent = bg === 'transparent' || /^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(bg);
    if (!transparent) return false;
    // No debe contener contenido visible ni controles reales.
    try {
      if ((node.innerText || '').trim()) return false;
    } catch {
      return false;
    }
    if (node.querySelector('img, video, canvas, iframe, picture, svg, input, select, textarea, button, a[href]')) {
      return false;
    }
    return true;
  }

  /** Busca una capa sospechosa en el objetivo del evento o sus primeros ancestros. */
  function findLayer(target) {
    let node = target;
    for (let depth = 0; depth < 5 && node && node.nodeType === 1; depth += 1) {
      if (isClickJackLayer(node)) return node;
      node = node.parentElement;
    }
    return null;
  }

  let downAt = 0;
  let clickAt = 0;

  function onEvent(event) {
    if (!event.isTrusted) return;
    const type = event.type;
    if (type === 'pointerdown' || type === 'mousedown' || type === 'touchstart') {
      downAt = performance.now();
    } else if (type === 'click' || type === 'auxclick') {
      clickAt = performance.now();
    }
    const layer = findLayer(event.target);
    if (!layer) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    try {
      layer.remove();
    } catch {
      /* ignorar */
    }
  }

  for (const type of EVENTS) {
    window.addEventListener(type, onEvent, { capture: true, passive: false });
  }

  const nativeOpen = window.open;
  if (typeof nativeOpen === 'function') {
    // Proxy para conservar una apariencia nativa (toString, name, length) y
    // no delatar la extensión ante scripts anti-adblock.
    try {
      window.open = new Proxy(nativeOpen, {
        apply(target, thisArg, args) {
          const now = performance.now();
          // Popunder clásico: window.open() dentro de mousedown/pointerdown/
          // touchstart, antes de que el navegador genere el click.
          if (downAt && clickAt < downAt && now - downAt < 1500) return null;
          return Reflect.apply(target, thisArg, args);
        },
      });
    } catch {
      /* si Proxy falla, dejamos window.open intacto */
    }
  }
})();
