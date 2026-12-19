/** Constantes compartidas entre service worker, popup y opciones. */

export const SETTINGS_KEY = 'settings';

export const RULESET_LIST = [
  {
    id: 'ads',
    name: 'Anuncios',
    description: 'Banners, redes publicitarias y scripts de anuncios (EasyList + uAssets).',
  },
  {
    id: 'trackers',
    name: 'Rastreadores',
    description:
      'Analítica, píxeles de seguimiento y malware (EasyPrivacy + uAssets Privacy + Badware).',
  },
  {
    id: 'annoyances',
    name: 'Molestias',
    description: 'Avisos de cookies, popups de suscripción y widgets intrusivos.',
  },
  {
    id: 'popups',
    name: 'Emergentes',
    description:
      'Ventanas emergentes y popunders: filtros $popup/$popunder y bloqueo de scripts de popunder.',
  },
  {
    id: 'youtube',
    name: 'YouTube',
    description: 'Anuncios de vídeo, midrolls y banners de YouTube.',
  },
  {
    id: 'fixes',
    name: 'Correcciones',
    description: 'Excepciones y arreglos de compatibilidad (uAssets Quick Fixes).',
  },
];

export const RULESET_IDS = RULESET_LIST.map((ruleset) => ruleset.id);

export const DEFAULT_SETTINGS = {
  enabled: true,
  lists: {
    ads: true,
    trackers: true,
    annoyances: true,
    popups: true,
    youtube: true,
    fixes: true,
  },
  cosmetic: true,
  youtubeEnhanced: true,
  allowlist: [],
  elementRules: {},
  customFilters: '',
  customCosmetic: { generic: [], domains: {} },
  stats: { cosmetic: 0, youtube: 0 },
  installedAt: 0,
};

export const MULTI_PART_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.nz',
  'co.jp',
  'co.kr',
  'com.br',
  'com.ar',
  'com.mx',
  'com.co',
  'com.pe',
  'com.cl',
  'com.ec',
  'com.uy',
  'com.ve',
  'com.bo',
  'com.py',
  'com.do',
  'com.gt',
  'com.sv',
  'com.hn',
  'com.ni',
  'com.pa',
  'com.cr',
  'com.es',
  'nom.es',
  'org.es',
  'gob.es',
  'edu.es',
  'co.za',
  'com.tr',
  'com.cn',
  'com.tw',
  'com.hk',
  'com.sg',
  'com.my',
  'com.ph',
  'com.pk',
  'com.eg',
  'com.sa',
  'com.ae',
  'co.il',
  'co.in',
  'co.id',
  'co.th',
  'com.vn',
  'com.ua',
  'com.pl',
  'com.ru',
  'co.at',
  'or.at',
]);

/**
 * Devuelve el dominio "de sitio" sobre el que se aplican listas blancas y
 * reglas de elementos. Para www.elpais.com -> elpais.com.
 */
export function siteDomain(hostname) {
  let host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return '';
  // IPv4 / IPv6: se usan tal cual.
  if (/^[0-9.]+$/.test(host) || host.includes(':')) return host;
  if (host.startsWith('www.')) host = host.slice(4);
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_SUFFIXES.has(lastTwo)) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

export function isHostAllowed(hostname, allowlist) {
  if (!Array.isArray(allowlist) || allowlist.length === 0) return false;
  const host = String(hostname || '').toLowerCase();
  const site = siteDomain(host);
  return allowlist.some(
    (entry) =>
      entry === host ||
      entry === site ||
      host === entry ||
      host.endsWith(`.${entry}`),
  );
}

/** Todos los sufijos de un host: a.b.c -> [a.b.c, b.c, c] (sin TLD solo). */
export function hostCandidates(hostname) {
  const parts = String(hostname || '').toLowerCase().split('.').filter(Boolean);
  const out = [];
  for (let i = 0; i < parts.length - 1; i += 1) out.push(parts.slice(i).join('.'));
  return out;
}
