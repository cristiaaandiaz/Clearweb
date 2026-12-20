/**
 * Tests unitarios de src/shared/filter-compiler.js.
 * Ejecutar con: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  compileNetworkFilter,
  parseCosmeticFilter,
  isUsableCosmeticSelector,
  isValidDomain,
  splitFilterOptions,
} from '../src/shared/filter-compiler.js';

const BASE_OPTS = { id: 1 };

test('ignora comentarios, cabeceras y líneas vacías', () => {
  assert.equal(compileNetworkFilter('! EasyList', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('[Adblock Plus 2.0]', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('   ', BASE_OPTS), null);
  assert.equal(compileNetworkFilter(null, BASE_OPTS), null);
  assert.equal(compileNetworkFilter(undefined, BASE_OPTS), null);
});

test('ignora filtros cosméticos (no son reglas de red)', () => {
  assert.equal(compileNetworkFilter('example.org###ad-banner', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('@@||example.org^$generichide', BASE_OPTS), null);
});

test('filtro de red simple -> regla block', () => {
  const rule = compileNetworkFilter('/ads/banner.js', BASE_OPTS);
  assert.deepEqual(rule, {
    id: 1,
    priority: 10,
    action: { type: 'block' },
    condition: { urlFilter: '/ads/banner.js' },
  });
});

test('ancla de dominio || produce el patrón esperado', () => {
  const rule = compileNetworkFilter('||doubleclick.net^', BASE_OPTS);
  assert.equal(rule.action.type, 'block');
  assert.equal(rule.condition.urlFilter, '||doubleclick.net^');
});

test('anclas inválidas se descartan', () => {
  assert.equal(compileNetworkFilter('ads||example^', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('|ads|example|', BASE_OPTS), null);
});

test('||* y patrones demasiado genéricos se descartan', () => {
  assert.equal(compileNetworkFilter('||*', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('*', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('^%$', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('***', BASE_OPTS), null);
});

test('caracteres no ASCII se descartan', () => {
  assert.equal(compileNetworkFilter('||ejemplo.com/rutaáé', BASE_OPTS), null);
});

test('regex de Adblock se descartan', () => {
  assert.equal(compileNetworkFilter('/^https?:\\/\\/ads\\.[^/]+/', BASE_OPTS), null);
});

test('excepciones @@ generan action allow con prioridad alta', () => {
  const rule = compileNetworkFilter('@@||example.com^$image', BASE_OPTS);
  assert.equal(rule.action.type, 'allow');
  assert.equal(rule.priority, 1000);
  assert.deepEqual(rule.condition.resourceTypes, ['image']);
});

test('tipo de recurso mapea alias', () => {
  const rule = compileNetworkFilter('/x.css', { ...BASE_OPTS, priority: 5 });
  const script = compileNetworkFilter('/x.js$script', BASE_OPTS);
  const image = compileNetworkFilter('/x.png$image', BASE_OPTS);
  const xhr = compileNetworkFilter('/x^$xhr', BASE_OPTS);
  const font = compileNetworkFilter('/x.woff$font', BASE_OPTS);
  assert.equal(script.condition.resourceTypes.length, 1);
  assert.deepEqual(script.condition.resourceTypes, ['script']);
  assert.deepEqual(image.condition.resourceTypes, ['image']);
  assert.deepEqual(xhr.condition.resourceTypes, ['xmlhttprequest']);
  assert.deepEqual(font.condition.resourceTypes, ['font']);
  assert.ok(rule);
});

test('~third-party genera domainType thirdParty', () => {
  const rule = compileNetworkFilter('/track.js$third-party', BASE_OPTS);
  assert.equal(rule.condition.domainType, 'thirdParty');
});

test('~third-party negativo genera firstParty', () => {
  const rule = compileNetworkFilter('/track.js$~third-party', BASE_OPTS);
  assert.equal(rule.condition.domainType, 'firstParty');
});

test('first-party genera firstParty', () => {
  const rule = compileNetworkFilter('/track.js$first-party', BASE_OPTS);
  assert.equal(rule.condition.domainType, 'firstParty');
});

test('exclusiones ~tipo restan del conjunto por defecto', () => {
  const rule = compileNetworkFilter('||ads.com^$~image', BASE_OPTS);
  const types = rule.condition.resourceTypes;
  assert.ok(Array.isArray(types));
  assert.equal(types.includes('image'), false);
  assert.ok(types.includes('script'));
});

test('$all usa todos los tipos -> se omite resourceTypes', () => {
  const rule = compileNetworkFilter('||ads.com^$all', BASE_OPTS);
  assert.equal(rule.condition.resourceTypes, undefined);
});

test('$important eleva la prioridad a 100', () => {
  const rule = compileNetworkFilter('||ads.com^$important', BASE_OPTS);
  assert.equal(rule.priority, 100);
});

test('$match-case activa isUrlFilterCaseSensitive', () => {
  const rule = compileNetworkFilter('||ADS.com/Track^$match-case', BASE_OPTS);
  assert.equal(rule.condition.isUrlFilterCaseSensitive, true);
});

test('$domain genera initiatorDomains', () => {
  const rule = compileNetworkFilter('/ad.js$domain=example.org|example.com', BASE_OPTS);
  assert.deepEqual(rule.condition.initiatorDomains, ['example.org', 'example.com']);
});

test('$domain negado genera excludedInitiatorDomains', () => {
  const rule = compileNetworkFilter('@@/ad.js$domain=~example.org', BASE_OPTS);
  assert.deepEqual(rule.condition.excludedInitiatorDomains, ['example.org']);
});

test('$domain con comodines inválidos se descarta', () => {
  assert.equal(compileNetworkFilter('/x.js$domain=example.*', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('/x.js$domain=', BASE_OPTS), null);
});

test('opciones no soportadas descartan el filtro', () => {
  assert.equal(compileNetworkFilter('/x.js$redirect=noop', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('/x.js$csp=default-src', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('/x.js$removeparam=ref', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('/x.js$generichide', BASE_OPTS), null);
  assert.equal(compileNetworkFilter('/x.js$elemhide', BASE_OPTS), null);
});

test('opción desconocida descarta el filtro', () => {
  assert.equal(compileNetworkFilter('/x.js$opción-rara', BASE_OPTS), null);
});

test('$popup sin tipos -> sólo main_frame', () => {
  const rule = compileNetworkFilter('||ads.com^$popup', BASE_OPTS);
  assert.deepEqual(rule.condition.resourceTypes, ['main_frame']);
});

test('$popup negado se descarta', () => {
  assert.equal(compileNetworkFilter('||ads.com^$~popup', BASE_OPTS), null);
});

test('$doc sin $popup se descarta', () => {
  assert.equal(compileNetworkFilter('||ads.com^$doc', BASE_OPTS), null);
});

test('$doc junto a $popup se acepta', () => {
  const rule = compileNetworkFilter('||ads.com^$popup,doc', BASE_OPTS);
  assert.ok(rule);
  assert.deepEqual(rule.condition.resourceTypes, ['main_frame']);
});

test('splitFilterOptions separa patrón y opciones', () => {
  assert.deepEqual(splitFilterOptions('||x.com^$image,domain=a.com'), {
    pattern: '||x.com^',
    options: 'image,domain=a.com',
  });
  assert.deepEqual(splitFilterOptions('||x.com^'), { pattern: '||x.com^', options: '' });
  // El $ dentro de un patrón sin opciones válidas no se trata como opciones.
  assert.deepEqual(splitFilterOptions('http://x.com/?$foo bar'), {
    pattern: 'http://x.com/?$foo bar',
    options: '',
  });
});

test('isValidDomain', () => {
  assert.equal(isValidDomain('example.com'), true);
  assert.equal(isValidDomain('sub.example.co.uk'), true);
  assert.equal(isValidDomain('-bad.com'), false);
  assert.equal(isValidDomain('bad-.com'), false);
  assert.equal(isValidDomain('nodot'), false);
  assert.equal(isValidDomain('a'.repeat(254) + '.com'), false);
  assert.equal(isValidDomain(''), false);
});

test('parseCosmeticFilter detecta ## y extrae dominios y selector', () => {
  assert.deepEqual(parseCosmeticFilter('example.org###ad-banner'), {
    exception: false,
    separator: '##',
    domains: ['example.org'],
    selector: '#ad-banner',
  });
  assert.deepEqual(parseCosmeticFilter('##.ad-class'), {
    exception: false,
    separator: '##',
    domains: [],
    selector: '.ad-class',
  });
});

test('parseCosmeticFilter detecta excepciones #@#', () => {
  const parsed = parseCosmeticFilter('example.org#@#.ad-banner');
  assert.equal(parsed.exception, true);
  assert.equal(parsed.selector, '.ad-banner');
});

test('parseCosmeticFilter detecta otros separadores', () => {
  assert.equal(parseCosmeticFilter('example.org#?#.ad').separator, '#?#');
  assert.equal(parseCosmeticFilter('example.org#$#.ad').separator, '#$#');
  assert.equal(parseCosmeticFilter('example.org#%#.ad').separator, '#%#');
  assert.equal(parseCosmeticFilter('example.org#^#.ad').separator, '#^#');
});

test('parseCosmeticFilter devuelve null para líneas no cosméticas', () => {
  assert.equal(parseCosmeticFilter('/ads/banner.js'), null);
  assert.equal(parseCosmeticFilter('! comment'), null);
  assert.equal(parseCosmeticFilter('[Adblock Plus 2.0]'), null);
  assert.equal(parseCosmeticFilter('example.org##'), null); // sin selector
  assert.equal(parseCosmeticFilter(null), null);
});

test('isUsableCosmeticSelector rechaza selectores peligrosos', () => {
  assert.equal(isUsableCosmeticSelector('*'), false);
  assert.equal(isUsableCosmeticSelector('html'), false);
  assert.equal(isUsableCosmeticSelector('body > div'), false);
  assert.equal(isUsableCosmeticSelector('div{}'), false);
  assert.equal(isUsableCosmeticSelector('div:has-text("ads")'), false);
  assert.equal(isUsableCosmeticSelector('div:upward(2)'), false);
  assert.equal(isUsableCosmeticSelector('div +js("x")'), false);
});

test('isUsableCosmeticSelector acepta selectores seguros', () => {
  assert.equal(isUsableCosmeticSelector('.ad-banner'), true);
  assert.equal(isUsableCosmeticSelector('div[class*="sponsor"]'), true);
  assert.equal(isUsableCosmeticSelector('#sidebar > .promo'), true);
});