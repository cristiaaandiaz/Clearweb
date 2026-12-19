#!/usr/bin/env node
/**
 * Genera los rulesets de declarativeNetRequest y el CSS cosmético a partir de
 * listas públicas de filtros (EasyList, EasyPrivacy, uAssets, Fanboy).
 *
 * Uso:
 *   npm run build            (usa la caché local si existe)
 *   npm run build:refresh    (vuelve a descargar las listas)
 *
 * Las listas se guardan en scripts/.cache para poder reconstruir sin red.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_RESOURCE_TYPES,
  compileNetworkFilter,
  isUsableCosmeticSelector,
  isValidDomain,
  parseCosmeticFilter,
  splitFilterOptions,
} from '../src/shared/filter-compiler.js';

/** ¿La línea es un filtro de ventanas emergentes ($popup / $popunder)? */
function isPopupFilter(line) {
  const source = line.startsWith('@@') ? line.slice(2) : line;
  const { options } = splitFilterOptions(source);
  if (!options) return false;
  return options.split(',').some((raw) => {
    const key = raw.trim().replace(/^~+/, '').split('=')[0].toLowerCase();
    return key === 'popup' || key === 'popunder';
  });
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, 'scripts', '.cache');
const RULES_DIR = path.join(ROOT, 'rules');
const CONTENT_DIR = path.join(ROOT, 'src', 'content');
const SHARED_DIR = path.join(ROOT, 'src', 'shared');

const REFRESH = process.argv.includes('--refresh');

const SOURCES = [
  {
    id: 'easylist',
    url: 'https://easylist.to/easylist/easylist.txt',
    category: 'ads',
    license: 'GPLv3 / CC BY-SA 3.0',
  },
  {
    id: 'easyprivacy',
    url: 'https://easylist.to/easylist/easyprivacy.txt',
    category: 'trackers',
    license: 'GPLv3 / CC BY-SA 3.0',
  },
  {
    id: 'ublock-filters',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt',
    category: 'ads',
    license: 'GPLv3',
  },
  {
    id: 'ublock-privacy',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/privacy.txt',
    category: 'trackers',
    license: 'GPLv3',
  },
  {
    id: 'ublock-quickfixes',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/quick-fixes.txt',
    category: 'fixes',
    license: 'GPLv3',
  },
  {
    id: 'ublock-cookies',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/annoyances-cookies.txt',
    category: 'annoyances',
    license: 'GPLv3',
  },
  {
    id: 'ublock-annoyances',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/annoyances-others.txt',
    category: 'annoyances',
    license: 'GPLv3',
  },
  {
    id: 'fanboy-annoyance',
    url: 'https://easylist.to/easylist/fanboy-annoyance.txt',
    category: 'annoyances',
    license: 'GPLv3 / CC BY-SA 3.0',
  },
  {
    id: 'ublock-badware',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/badware.txt',
    category: 'trackers',
    license: 'GPLv3',
  },
];

/** Límites por ruleset (Chrome permite hasta 30.000 por archivo). */
const LIMITS = {
  ads: 20000,
  trackers: 15000,
  annoyances: 4000,
  popups: 3000,
  fixes: 100,
};

/**
 * Dominios de scripts de popunder/popups que no suelen estar en las listas
 * (rotan de dominio con frecuencia) y que hemos visto inyectar ventanas
 * emergentes al pulsar en cualquier parte de la página.
 */
const POPUP_SCRIPT_DOMAINS = [
  'latgw.fun',
  'dingerepilobe.com',
  'wokefloorer.com',
];

const GENERIC_CSS_LIMIT = 1300;
const SITE_SELECTOR_LIMIT = 90;

/**
 * Dominios populares para los que generamos CSS cosmético específico.
 * El content script sólo lo aplica en estos sitios (o sus subdominios).
 */
const SITE_DOMAINS = [
  'youtube.com',
  'youtube-nocookie.com',
  'facebook.com',
  'instagram.com',
  'x.com',
  'twitter.com',
  'reddit.com',
  'twitch.tv',
  'tiktok.com',
  'linkedin.com',
  'pinterest.com',
  'tumblr.com',
  'spotify.com',
  'netflix.com',
  'disneyplus.com',
  'max.com',
  'primevideo.com',
  'hulu.com',
  'crunchyroll.com',
  'amazon.com',
  'amazon.es',
  'amazon.com.mx',
  'ebay.com',
  'ebay.es',
  'mercadolibre.com',
  'mercadolibre.com.ar',
  'mercadolibre.com.mx',
  'mercadolibre.com.co',
  'walmart.com',
  'aliexpress.com',
  'temu.com',
  'elpais.com',
  'elmundo.es',
  'abc.es',
  'lavanguardia.com',
  'eldiario.es',
  '20minutos.es',
  'marca.com',
  'as.com',
  'rtve.es',
  'antena3.com',
  'telecinco.es',
  'infobae.com',
  'clarin.com',
  'lanacion.com.ar',
  'latercera.com',
  'eluniversal.com.mx',
  'cnn.com',
  'bbc.com',
  'bbc.co.uk',
  'nytimes.com',
  'theguardian.com',
  'dailymail.co.uk',
  'forbes.com',
  'medium.com',
  'quora.com',
  'stackoverflow.com',
  'xataka.com',
  'genbeta.com',
  'softonic.com',
  'fandom.com',
  'wikiwand.com',
  'mail.google.com',
  'outlook.live.com',
  'yahoo.com',
  'msn.com',
  'theverge.com',
  'wired.com',
  'espn.com',
  'goal.com',
  'mundodeportivo.com',
  'sport.es',
];

const ENV = {
  env_chromium: true,
  env_firefox: false,
  env_safari: false,
  env_edge: false,
  env_mobile: false,
  chromium: true,
  firefox: false,
  safari: false,
  ext_ublock: true,
  ext_ubol: false,
  ext_abp: false,
  ext_adguard: false,
  adguard: false,
  ublock: true,
  ubo: true,
  cap_html_filtering: false,
  cap_user_stylesheet: true,
  cap_user_filters: true,
};

function evaluateCondition(expression) {
  const tokens =
    expression.match(/[A-Za-z_][A-Za-z0-9_]*|!|&&|\|\||\(|\)/g) || [];
  let i = 0;

  function primary() {
    const token = tokens[i++];
    if (token === undefined) return false;
    if (token === '!') return !primary();
    if (token === '(') {
      const value = orExpression();
      if (tokens[i] === ')') i += 1;
      return value;
    }
    return ENV[token] === true;
  }
  function andExpression() {
    let value = primary();
    while (tokens[i] === '&&') {
      i += 1;
      value = primary() && value;
    }
    return value;
  }
  function orExpression() {
    let value = andExpression();
    while (tokens[i] === '||') {
      i += 1;
      value = andExpression() || value;
    }
    return value;
  }
  return orExpression();
}

async function download(source) {
  const cachePath = path.join(CACHE_DIR, `${source.id}.txt`);
  if (!REFRESH) {
    try {
      return await fs.readFile(cachePath, 'utf8');
    } catch {
      /* sin caché */
    }
  }
  const response = await fetch(source.url, {
    headers: { 'user-agent': 'ClearWeb build/1.0 (+https://example.invalid)' },
  });
  if (!response.ok) throw new Error(`${source.id}: HTTP ${response.status}`);
  const text = await response.text();
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(cachePath, text, 'utf8');
  return text;
}

/** Recorre las líneas aplicando el preprocesador de uBO (!#if / !#else). */
function* activeLines(text) {
  const stack = [];
  let active = true;
  for (const raw of text.split(/\r?\n/)) {
    const directive = raw.match(/^\s*!#(if|else|endif|include)\b\s*(.*)$/i);
    if (directive) {
      const kind = directive[1].toLowerCase();
      const rest = directive[2].trim();
      if (kind === 'if') {
        const condition = evaluateCondition(rest);
        stack.push({ parentActive: active, condition });
        active = active && condition;
      } else if (kind === 'else') {
        const top = stack[stack.length - 1];
        if (top) {
          top.condition = !top.condition;
          active = top.parentActive && top.condition;
        }
      } else if (kind === 'endif') {
        const top = stack.pop();
        active = top ? top.parentActive : true;
      }
      continue;
    }
    if (!active) continue;
    yield raw;
  }
}

const AD_TOKEN =
  /(?:^|[^a-z0-9])(?:ads?|advert|adverts|advertising|advertiser|adsbygoogle|adslot|adunit|adbox|adcontainer|adserver|sponsor|sponsored|sponsorship|promo|promoted|banner|dfp|gpt|doubleclick|taboola|outbrain|revcontent|mgid|zergnet|adchoices)(?:[^a-z0-9]|$)/i;

/**
 * Dominios esenciales que siempre deben estar presentes, aunque las listas
 * cambien o el recorte por límite los deje fuera. Son redes publicitarias y
 * de analítica muy extendidas.
 */
const ESSENTIAL_DOMAINS = {
  ads: [
    'doubleclick.net',
    'googlesyndication.com',
    'googletagservices.com',
    'googleadservices.com',
    'adservice.google.com',
    'pagead2.googlesyndication.com',
    'tpc.googlesyndication.com',
    'adnxs.com',
    'adnxs-simple.com',
    'adsrvr.org',
    'amazon-adsystem.com',
    'criteo.com',
    'criteo.net',
    'taboola.com',
    'outbrain.com',
    'pubmatic.com',
    'rubiconproject.com',
    'openx.net',
    'openx.com',
    'casalemedia.com',
    'adform.net',
    'smartadserver.com',
    'teads.tv',
    'tremorhub.com',
    'spotxchange.com',
    'spotx.tv',
    'springserve.com',
    'innovid.com',
    '2mdn.net',
    'moatads.com',
    'adsafeprotected.com',
    'doubleverify.com',
    'integralads.com',
    'yieldmo.com',
    'sharethrough.com',
    'districtm.io',
    '33across.com',
    'gumgum.com',
    'triplelift.com',
    'indexww.com',
    'sonobi.com',
    'loopme.me',
    'connatix.com',
    'primis.tech',
    'exoclick.com',
    'juicyads.com',
    'trafficjunky.net',
    'popads.net',
    'popcash.net',
    'propellerads.com',
    'mgid.com',
    'revcontent.com',
    'zergnet.com',
    'adsterra.com',
    'hilltopads.com',
    'bidvertiser.com',
    'adcash.com',
    'clickadu.com',
    'onclickads.net',
    'a-ads.com',
    'coinzilla.com',
    'trafficstars.com',
    'ads.tiktok.com',
    'ads.pinterest.com',
    'ads.linkedin.com',
    'px.ads.linkedin.com',
    'business-api.tiktok.com',
    'ads-twitter.com',
    'static.ads-twitter.com',
    'ads.yahoo.com',
    'gemini.yahoo.com',
    'adroll.com',
    'cdn.taboola.com',
    'wgntr.com',
    'yieldlab.net',
    'stickyadstv.com',
    'freewheel.tv',
    'fwmrm.net',
    'spotx.tv',
    'tremorhub.com',
  ],
  trackers: [
    'google-analytics.com',
    'ssl.google-analytics.com',
    'googletagmanager.com',
    'stats.g.doubleclick.net',
    'scorecardresearch.com',
    'quantserve.com',
    'quantcount.com',
    'hotjar.com',
    'fullstory.com',
    'mouseflow.com',
    'clarity.ms',
    'c.clarity.ms',
    'luckyorange.com',
    'crazyegg.com',
    'sessioncam.com',
    'inspectlet.com',
    'smartlook.com',
    'mixpanel.com',
    'segment.com',
    'segment.io',
    'amplitude.com',
    'heap.io',
    'kissmetrics.com',
    'optimizely.com',
    'branch.io',
    'appsflyer.com',
    'adjust.com',
    'kochava.com',
    'pushwoosh.com',
    'pushengage.com',
    'omniture.com',
    '2o7.net',
    'omtrdc.net',
    'demdex.net',
    'everesttech.net',
    'adobedtm.com',
    'tealiumiq.com',
    'bluekai.com',
    'krxd.net',
    'exelator.com',
    'mathtag.com',
    'turn.com',
    'tapad.com',
    'bidswitch.net',
    'rlcdn.com',
    'liveintent.com',
    'intentiq.com',
    'id5-sync.com',
    'crwdcntrl.net',
    'liadm.com',
    'pippio.com',
    'agkn.com',
    'simplifi.com',
    'zeotap.com',
    'analytics.tiktok.com',
    'ads.tiktok.com',
    'connect.facebook.net',
    'an.facebook.com',
    'bat.bing.com',
    'clarity.ms',
    'yandex.ru/metrika',
  ],
};

const PURE_DOMAIN = /^\|\|[a-z0-9][a-z0-9.-]*\^?$/i;

function scoreBlockRule(rule) {
  const { condition } = rule;
  const filter = condition.urlFilter;
  let score = 0;
  if (condition.initiatorDomains?.length) score += 80;
  if (condition.domainType) score += 15;
  if (
    condition.resourceTypes &&
    condition.resourceTypes.length < ALL_RESOURCE_TYPES.length
  ) {
    score += 6;
  }
  if (PURE_DOMAIN.test(filter)) {
    score += 200;
    // Dominios con etiquetas tipo hash (a1b2c3d4e5.com) suelen ser efímeros:
    // mejor priorizar dominios legibles y estables.
    const host = filter.slice(2).replace(/\^$/, '');
    const firstLabel = host.split('.')[0];
    if (/^[0-9a-f]{8,}$/i.test(firstLabel)) score -= 120;
  } else if (filter.startsWith('||')) {
    score += 60;
  }
  score += Math.min(filter.length, 60) / 100;
  return score;
}

function selectRules(rules, limit) {
  const forced = [];
  const allows = [];
  const blocks = [];
  for (const rule of rules) {
    if (rule._essential) forced.push(rule);
    else if (rule.action.type === 'allow') allows.push(rule);
    else blocks.push(rule);
  }
  blocks.sort((a, b) => scoreBlockRule(b) - scoreBlockRule(a));
  const remaining = Math.max(0, limit - forced.length - allows.length);
  return [...forced, ...allows, ...blocks.slice(0, remaining)];
}

function scoreGenericSelector(selector) {
  const lower = selector.toLowerCase();
  let score = 0;
  if (lower.includes('adsbygoogle')) score += 50;
  if (lower.includes('google_ads') || lower.includes('gpt')) score += 40;
  if (lower.includes('taboola') || lower.includes('outbrain')) score += 35;
  if (lower.includes('sponsor')) score += 25;
  if (lower.includes('advert')) score += 20;
  if (lower.includes('doubleclick')) score += 20;
  if (/^[.#][\w-]+$/.test(selector)) score += 10;
  score -= selector.length / 50;
  return score;
}

function escapeCss(selector) {
  return selector.replace(/\*\//g, '*\\/');
}

async function main() {
  await fs.mkdir(RULES_DIR, { recursive: true });
  await fs.mkdir(CONTENT_DIR, { recursive: true });
  await fs.mkdir(SHARED_DIR, { recursive: true });

  const categories = {
    ads: [],
    trackers: [],
    annoyances: [],
    popups: [],
    fixes: [],
  };
  const signatureOf = (rule) => JSON.stringify([rule.action, rule.condition]);
  const ruleBySignature = new Map();
  const seen = new Set();

  function addRule(category, rule) {
    const signature = signatureOf(rule);
    const existing = ruleBySignature.get(signature);
    if (existing) {
      if (rule._essential) existing._essential = true;
      return false;
    }
    ruleBySignature.set(signature, rule);
    categories[category].push(rule);
    return true;
  }
  const genericSelectors = new Set();
  const cosmeticByDomain = new Map();

  for (const source of SOURCES) {
    process.stdout.write(`→ ${source.id}… `);
    const text = await download(source);
    let networkCount = 0;
    let cosmeticCount = 0;

    for (const raw of activeLines(text)) {
      const line = raw.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;

      const cosmetic = parseCosmeticFilter(line);
      if (cosmetic) {
        if (cosmetic.exception || cosmetic.separator !== '##') continue;
        if (!isUsableCosmeticSelector(cosmetic.selector)) continue;
        if (cosmetic.domains.length === 0) {
          genericSelectors.add(cosmetic.selector);
          cosmeticCount += 1;
          continue;
        }
        if (
          cosmetic.domains.some(
            (domain) => domain.startsWith('~') || !isValidDomain(domain),
          )
        ) {
          continue;
        }
        for (const domain of cosmetic.domains) {
          const key = domain.toLowerCase();
          let set = cosmeticByDomain.get(key);
          if (!set) {
            set = new Set();
            cosmeticByDomain.set(key, set);
          }
          set.add(cosmetic.selector);
        }
        cosmeticCount += 1;
        continue;
      }

      const popupFilter = isPopupFilter(line);
      const rule = compileNetworkFilter(line, { id: 1, priority: 10 });
      if (!rule) continue;
      delete rule.id;
      if (addRule(popupFilter ? 'popups' : source.category, rule)) networkCount += 1;
    }
    console.log(`red ${networkCount} · cosmético ${cosmeticCount}`);
  }

  // Dominios esenciales: se añaden siempre, aunque no estén en las listas.
  for (const [category, domains] of Object.entries(ESSENTIAL_DOMAINS)) {
    for (const domain of domains) {
      const urlFilter = domain.includes('/') ? `||${domain}` : `||${domain}^`;
      addRule(category, {
        _essential: true,
        priority: 10,
        action: { type: 'block' },
        condition: { urlFilter },
      });
    }
  }

  // Scripts de popunder: bloqueo directo del script (el guardián de popups del
  // content script cubre además los dominios que roten).
  for (const domain of POPUP_SCRIPT_DOMAINS) {
    addRule('popups', {
      _essential: true,
      priority: 10,
      action: { type: 'block' },
      condition: { urlFilter: `||${domain}^` },
    });
  }

  // ---- Rulesets de red -----------------------------------------------------
  const listStats = { generatedAt: new Date().toISOString(), rulesets: {}, cosmetic: {} };
  let totalRules = 0;

  for (const [category, rules] of Object.entries(categories)) {
    const limit = LIMITS[category];
    const selected = selectRules(rules, limit);
    const output = selected.map(({ _essential, ...rule }, index) => ({
      id: index + 1,
      ...rule,
    }));
    const file = path.join(RULES_DIR, `${category}.json`);
    await fs.writeFile(file, JSON.stringify(output), 'utf8');
    listStats.rulesets[category] = {
      rules: output.length,
      available: rules.length,
      bytes: (await fs.stat(file)).size,
    };
    totalRules += output.length;
    console.log(
      `   ${category}: ${output.length}/${rules.length} reglas (${Math.round(
        (await fs.stat(file)).size / 1024,
      )} KB)`,
    );
  }

  // ---- CSS genérico --------------------------------------------------------
  const curatedGeneric = [
    '#ad',
    '#ads',
    '#advert',
    '#advertisement',
    '#advertising',
    '#ad-container',
    '#ad-wrapper',
    '.ad-banner',
    '.ad-container',
    '.ad-slot',
    '.ad-unit',
    '.ad-wrapper',
    '.adsbygoogle',
    '.advertisement',
    '.advertising',
    '.sponsored',
    '.sponsored-content',
    '.sponsor-box',
    'ins.adsbygoogle',
    'iframe[src*="doubleclick.net"]',
    'iframe[src*="googlesyndication.com"]',
    '[id^="div-gpt-ad"]',
    '[id^="google_ads_"]',
    '[id^="taboola-"]',
    '[class^="taboola-"]',
    '[data-ad-slot]',
    '[data-ad-client]',
    '.taboola',
    '.outbrain',
    '[id^="outbrain_widget"]',
  ];

  const safeGeneric = [...new Set([...curatedGeneric, ...genericSelectors])]
    .filter((selector) => AD_TOKEN.test(selector))
    .sort((a, b) => scoreGenericSelector(b) - scoreGenericSelector(a))
    .slice(0, GENERIC_CSS_LIMIT);

  const genericCss = safeGeneric
    .map((selector) => `${escapeCss(selector)} { display: none !important; }`)
    .join('\n');
  await fs.writeFile(
    path.join(CONTENT_DIR, 'generic-css.js'),
    `/* Generado por scripts/build-lists.mjs — no editar a mano. */\nself.__CLEARWEB_GENERIC_CSS = ${JSON.stringify(genericCss)};\n`,
    'utf8',
  );

  // ---- CSS por sitio -------------------------------------------------------
  const siteCss = {};
  for (const site of SITE_DOMAINS) {
    const selectors = new Set();
    for (const [domain, set] of cosmeticByDomain) {
      if (domain === site || domain.endsWith(`.${site}`)) {
        for (const selector of set) selectors.add(selector);
      }
    }
    if (!selectors.size) continue;
    const ordered = [...selectors]
      .filter(isUsableCosmeticSelector)
      .slice(0, SITE_SELECTOR_LIMIT);
    if (ordered.length) siteCss[site] = ordered;
  }

  const siteCssJs = [
    '/* Generado por scripts/build-lists.mjs — no editar a mano. */',
    `self.__CLEARWEB_SITE_CSS = ${JSON.stringify(siteCss)};`,
    '',
  ].join('\n');
  await fs.writeFile(path.join(CONTENT_DIR, 'site-css.js'), siteCssJs, 'utf8');

  listStats.cosmetic = {
    generic: safeGeneric.length,
    genericAvailable: genericSelectors.size,
    sites: Object.keys(siteCss).length,
    siteSelectors: Object.values(siteCss).reduce((sum, list) => sum + list.length, 0),
  };
  listStats.totalRules = totalRules;
  listStats.sources = SOURCES.map(({ id, url, category, license }) => ({
    id,
    url,
    category,
    license,
  }));

  await fs.writeFile(
    path.join(SHARED_DIR, 'list-stats.json'),
    `${JSON.stringify(listStats, null, 2)}\n`,
    'utf8',
  );

  console.log(
    `\nTotal red: ${totalRules} reglas · CSS genérico: ${safeGeneric.length} selectores · sitios: ${
      Object.keys(siteCss).length
    } (${listStats.cosmetic.siteSelectors} selectores)`,
  );
  console.log('Listo. Carga la carpeta de la extensión en chrome://extensions.');
}

main().catch((error) => {
  console.error('\nError generando las listas:', error);
  process.exitCode = 1;
});
