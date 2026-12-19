/**
 * Compilador de filtros Adblock/AdGuard/uBO -> reglas declarativeNetRequest.
 *
 * Es código compartido entre el script de build (Node) y el service worker
 * (Chrome), por eso no depende de ninguna API del navegador.
 */

/** ResourceType de Chrome, sin main_frame (no queremos romper navegaciones). */
export const ALL_RESOURCE_TYPES = [
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xmlhttprequest',
  'ping',
  'csp_report',
  'media',
  'websocket',
  'webtransport',
  'webbundle',
  'other',
];

const TYPE_ALIASES = new Map(
  Object.entries({
    script: 'script',
    image: 'image',
    images: 'image',
    stylesheet: 'stylesheet',
    css: 'stylesheet',
    object: 'object',
    'object-subrequest': 'object',
    xmlhttprequest: 'xmlhttprequest',
    xhr: 'xmlhttprequest',
    subdocument: 'sub_frame',
    frame: 'sub_frame',
    font: 'font',
    media: 'media',
    websocket: 'websocket',
    ping: 'ping',
    beacon: 'ping',
    csp_report: 'csp_report',
    webtransport: 'webtransport',
    webbundle: 'webbundle',
    other: 'other',
  }),
);

/**
 * Opciones que implican una acción que DNR no puede reproducir (redirecciones,
 * inyección de CSS/JS, cabeceras, etc.). Si aparece una, descartamos el filtro.
 */
const UNSUPPORTED_OPTIONS = new Set([
  'csp',
  'redirect',
  'redirect-rule',
  'removeparam',
  'queryprune',
  'replace',
  'empty',
  'mp4',
  'inline-script',
  'inline-font',
  'webrtc',
  'elemhide',
  'ehide',
  'generichide',
  'ghide',
  'specifichide',
  'shide',
  'genericblock',
  'badfilter',
  'denyallow',
  'method',
  'to',
  'header',
  'responseheader',
  'permissions',
  'cookie',
  'set-cookie',
  'urltransform',
  'urlskip',
  'uritransform',
  'ipaddress',
  'removeheader',
  'jsonprune',
  'xmlprune',
  'strict1p',
  'strict3p',
  'network',
  'elemhide',
  'object-subrequest',
]);

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

export function isValidDomain(domain) {
  return typeof domain === 'string' && domain.length <= 253 && DOMAIN_RE.test(domain);
}

/**
 * Separa el patrón de las opciones ($...). Devuelve null si no es un filtro
 * de red procesable.
 */
export function splitFilterOptions(line) {
  const dollar = line.lastIndexOf('$');
  if (dollar <= 0) return { pattern: line, options: '' };
  const maybeOptions = line.slice(dollar + 1);
  if (!maybeOptions || !/^[^\s]+$/.test(maybeOptions)) {
    return { pattern: line, options: '' };
  }
  return { pattern: line.slice(0, dollar), options: maybeOptions };
}

/**
 * Convierte una línea de filtro de red en una regla DNR.
 * @param {string} rawLine
 * @param {{ id?: number, priority?: number }} [opts]
 * @returns {object|null}
 */
export function compileNetworkFilter(rawLine, opts = {}) {
  if (typeof rawLine !== 'string') return null;
  let line = rawLine.trim();
  if (!line || line.startsWith('!') || line.startsWith('[') || line.startsWith('#')) {
    return null;
  }
  // Filtros cosméticos / de scriptlets / HTML.
  if (/(?:##|#@#|#\?#|#\$#|#%#|#\^#)/.test(line)) return null;

  let allow = false;
  if (line.startsWith('@@')) {
    allow = true;
    line = line.slice(2).trim();
  }
  if (!line) return null;

  const { pattern: rawPattern, options } = splitFilterOptions(line);
  const pattern = rawPattern.trim();
  if (!pattern) return null;

  // Regex de Adblock: DNR las soporta, pero el presupuesto es de 1000 y el
  // formato no siempre es compatible con RE2. Las ignoramos a propósito.
  if (pattern.length > 2 && pattern.startsWith('/') && pattern.endsWith('/')) {
    return null;
  }
  // Sólo ASCII: Chrome rechaza urlFilter con caracteres no ASCII.
  if (!/^[\x20-\x7e]+$/.test(pattern)) return null;
  if (pattern === '*' || pattern.length > 1500) return null;

  // '|' sólo puede usarse como ancla: '||' al inicio (ancla de dominio),
  // '|' al inicio o al final.
  const pipes = [...pattern].filter((c) => c === '|').length;
  const startsDouble = pattern.startsWith('||');
  const startsSingle = !startsDouble && pattern.startsWith('|');
  const endsSingle = pattern.endsWith('|');
  const validAnchors = (startsDouble ? 2 : startsSingle ? 1 : 0) + (endsSingle ? 1 : 0);
  if (pipes !== validAnchors) return null;

  // '||*' no está permitido por Chrome.
  if (pattern.startsWith('||*')) return null;

  // Patrones demasiado genéricos (sólo comodines/separadores) rompen sitios.
  if (!/[a-z0-9]/i.test(pattern)) return null;

  let resourceTypes = null;
  let hasPositiveTypes = false;
  let excludedResourceTypes = null;
  let domainType = null;
  let important = false;
  let caseSensitive = false;
  let popup = false;
  let docOption = false;
  const initiatorDomains = [];
  const excludedInitiatorDomains = [];

  if (options) {
    for (const rawOpt of options.split(',')) {
      if (!rawOpt) continue;
      let opt = rawOpt.trim();
      if (!opt) continue;
      let negated = false;
      while (opt.startsWith('~')) {
        negated = !negated;
        opt = opt.slice(1);
      }
      const eq = opt.indexOf('=');
      const key = (eq === -1 ? opt : opt.slice(0, eq)).toLowerCase();
      const value = eq === -1 ? '' : opt.slice(eq + 1);

      if (key === 'all') {
        resourceTypes = ALL_RESOURCE_TYPES.slice();
        hasPositiveTypes = true;
        continue;
      }
      const mappedType = TYPE_ALIASES.get(key);
      if (mappedType) {
        if (negated) {
          if (!excludedResourceTypes) excludedResourceTypes = new Set();
          excludedResourceTypes.add(mappedType);
        } else {
          hasPositiveTypes = true;
          if (!resourceTypes) resourceTypes = [];
          if (!resourceTypes.includes(mappedType)) resourceTypes.push(mappedType);
        }
        continue;
      }
      if (key === 'third-party' || key === '3p') {
        domainType = negated ? 'firstParty' : 'thirdParty';
        continue;
      }
      if (key === 'first-party' || key === '1p') {
        domainType = negated ? 'thirdParty' : 'firstParty';
        continue;
      }
      if (key === 'important') {
        important = true;
        continue;
      }
      if (key === 'match-case') {
        caseSensitive = true;
        continue;
      }
      // $popup / $popunder: DNR no distingue ventanas emergentes, pero una
      // ventana nueva es una navegación main_frame. $doc/$document sólo se
      // admite junto a $popup (p. ej. `||ads.example^$popup,doc`).
      if (key === 'popup' || key === 'popunder') {
        if (negated) return null;
        popup = true;
        continue;
      }
      if (key === 'doc' || key === 'document') {
        if (negated) return null;
        docOption = true;
        continue;
      }
      if (key === 'domain' || key === 'from') {
        if (!value) return null;
        for (const entry of value.split('|')) {
          const trimmed = entry.trim().toLowerCase();
          if (!trimmed) continue;
          const isNeg = trimmed.startsWith('~');
          const domain = isNeg ? trimmed.slice(1) : trimmed;
          // Si alguna entrada no es un dominio válido (p. ej. comodines TLD
          // como `dominio.*`), no podemos reproducir el filtro: descartarlo
          // evita convertir una excepción limitada en una excepción global.
          if (!isValidDomain(domain)) return null;
          if (isNeg) {
            if (!excludedInitiatorDomains.includes(domain)) excludedInitiatorDomains.push(domain);
          } else if (!initiatorDomains.includes(domain)) {
            initiatorDomains.push(domain);
          }
        }
        continue;
      }
      if (UNSUPPORTED_OPTIONS.has(key)) return null;
      // Opción desconocida: preferimos no aplicar el filtro antes que
      // interpretarlo mal.
      return null;
    }
  }

  // $document/$doc por sí solo bloquearía páginas normales; sólo tiene
  // sentido aquí como parte de un filtro de ventanas emergentes.
  if (docOption && !popup) return null;

  if (resourceTypes && resourceTypes.length === 0) return null;
  if (popup && !hasPositiveTypes) {
    // `$popup` / `$popunder` sin tipos explícitos: sólo la navegación de la
    // ventana emergente (main_frame). No debe convertirse en una excepción o
    // bloqueo de todos los recursos del dominio.
    resourceTypes = ['main_frame'];
  } else if (!resourceTypes) {
    resourceTypes = ALL_RESOURCE_TYPES.filter(
      (t) => !excludedResourceTypes || !excludedResourceTypes.has(t),
    );
  } else {
    if (excludedResourceTypes) {
      resourceTypes = resourceTypes.filter((t) => !excludedResourceTypes.has(t));
    }
    if (popup && !resourceTypes.includes('main_frame')) resourceTypes.push('main_frame');
  }
  if (resourceTypes.length === 0) return null;

  if (initiatorDomains.length > 100) initiatorDomains.length = 100;
  if (excludedInitiatorDomains.length > 100) excludedInitiatorDomains.length = 100;

  const condition = { urlFilter: pattern };
  // DNR usa por defecto todos los tipos excepto main_frame, así que omitimos
  // la lista cuando coincide: ahorra ~200 bytes por regla.
  if (resourceTypes.length !== ALL_RESOURCE_TYPES.length) {
    condition.resourceTypes = resourceTypes;
  }
  if (domainType) condition.domainType = domainType;
  if (initiatorDomains.length) condition.initiatorDomains = initiatorDomains;
  if (excludedInitiatorDomains.length) {
    condition.excludedInitiatorDomains = excludedInitiatorDomains;
  }
  if (caseSensitive) condition.isUrlFilterCaseSensitive = true;

  const priority = allow ? 1000 : important ? 100 : (opts.priority ?? 10);

  return {
    id: opts.id ?? 1,
    priority,
    action: { type: allow ? 'allow' : 'block' },
    condition,
  };
}

/**
 * Detecta y separa filtros cosméticos. Devuelve null si la línea no es
 * cosmética o si usa sintaxis procedural que no podemos aplicar con CSS.
 */
export function parseCosmeticFilter(rawLine) {
  if (typeof rawLine !== 'string') return null;
  const line = rawLine.trim();
  if (!line || line.startsWith('!') || line.startsWith('[')) return null;

  let separator = null;
  let exception = false;
  if (line.includes('#@#')) {
    separator = '#@#';
    exception = true;
  } else if (line.includes('#?#')) {
    separator = '#?#';
  } else if (line.includes('#$#')) {
    separator = '#$#';
  } else if (line.includes('#%#')) {
    separator = '#%#';
  } else if (line.includes('#^#')) {
    separator = '#^#';
  } else if (line.includes('##')) {
    separator = '##';
  } else {
    return null;
  }

  const idx = line.indexOf(separator);
  if (idx === -1) return null;
  const domainsRaw = line.slice(0, idx).trim();
  const selector = line.slice(idx + separator.length).trim();
  if (!selector) return null;

  const domains = domainsRaw
    ? domainsRaw.split(',').map((d) => d.trim()).filter(Boolean)
    : [];

  return { exception, separator, domains, selector };
}

const UNSUPPORTED_COSMETIC = [
  '+js(',
  ':style(',
  ':remove(',
  ':matches-css',
  ':matches-attr',
  ':matches-path',
  ':matches-media',
  ':xpath(',
  ':upward(',
  ':watch-attr(',
  ':min-text-length(',
  ':others(',
  ':if(',
  ':if-not(',
  ':has-text(',
  ':contains(',
  ':remove-attr(',
  ':remove-class(',
  ':shadow(',
  ':shadow-dom(',
  ':has(',
  ':not(:has(',
  ':nth-ancestor(',
  ':subject',
  ':style',
  ':remove',
  ':matches-',
  ':upward',
  ':watch-attr',
  ':min-text-length',
  ':xpath',
  ':has-text',
  ':contains',
];

/** ¿Es un selector CSS que Chrome puede aplicar de forma segura y barata? */
export function isUsableCosmeticSelector(selector) {
  if (typeof selector !== 'string') return false;
  if (!selector || selector.length > 300) return false;
  if (selector === '*' || selector === 'html' || selector === 'body') return false;
  if (/[{}]/.test(selector)) return false;
  const lower = selector.toLowerCase();
  if (UNSUPPORTED_COSMETIC.some((token) => lower.includes(token))) return false;
  // Evitamos selectores que oculten contenedores raíz completos.
  if (/^(?:html|body)\b/.test(lower)) return false;
  return true;
}
