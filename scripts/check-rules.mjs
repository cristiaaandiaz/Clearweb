#!/usr/bin/env node
/**
 * Validación rápida de los rulesets generados y de las reglas escritas a mano.
 * Comprueba invariantes que Chrome exige para declarativeNetRequest.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_RESOURCE_TYPES } from '../src/shared/filter-compiler.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RULESETS = ['ads', 'trackers', 'annoyances', 'popups', 'youtube', 'fixes'];
const VALID_TYPES = new Set(['main_frame', ...ALL_RESOURCE_TYPES]);
const VALID_ACTIONS = new Set(['block', 'allow', 'allowAllRequests', 'upgradeScheme', 'redirect', 'modifyHeaders']);
const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

let errors = 0;
let total = 0;

function fail(ruleset, id, message) {
  errors += 1;
  if (errors <= 30) console.error(`  ✗ ${ruleset}#${id}: ${message}`);
}

for (const name of RULESETS) {
  const file = path.join(ROOT, 'rules', `${name}.json`);
  const rules = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rules)) {
    fail(name, '-', 'el archivo no es un array');
    continue;
  }
  const ids = new Set();
  for (const rule of rules) {
    if (!Number.isInteger(rule.id) || rule.id < 1) fail(name, rule.id, 'id inválido');
    if (ids.has(rule.id)) fail(name, rule.id, 'id duplicado');
    ids.add(rule.id);
    if (!Number.isInteger(rule.priority) || rule.priority < 1) fail(name, rule.id, 'priority inválida');
    if (!rule.action || !VALID_ACTIONS.has(rule.action.type)) fail(name, rule.id, 'acción inválida');
    const c = rule.condition || {};
    if (!c.urlFilter && !c.regexFilter && !c.requestDomains) fail(name, rule.id, 'condición vacía');
    if (c.urlFilter !== undefined) {
      if (typeof c.urlFilter !== 'string' || !c.urlFilter) fail(name, rule.id, 'urlFilter vacío');
      if (!/^[\x20-\x7e]+$/.test(c.urlFilter)) fail(name, rule.id, 'urlFilter no ASCII');
      if (c.urlFilter.startsWith('||*')) fail(name, rule.id, 'urlFilter ||* no permitido');
    }
    if (c.resourceTypes) {
      if (!Array.isArray(c.resourceTypes) || !c.resourceTypes.length) fail(name, rule.id, 'resourceTypes vacío');
      for (const type of c.resourceTypes || []) {
        if (!VALID_TYPES.has(type)) fail(name, rule.id, `resourceType inválido: ${type}`);
      }
    }
    if (c.condition) fail(name, rule.id, 'campo condition anidado');
    for (const key of ['initiatorDomains', 'excludedInitiatorDomains', 'requestDomains']) {
      for (const domain of c[key] || []) {
        if (!DOMAIN_RE.test(domain)) fail(name, rule.id, `dominio inválido en ${key}: ${domain}`);
      }
    }
    if (c.domainType && !['firstParty', 'thirdParty'].includes(c.domainType)) {
      fail(name, rule.id, 'domainType inválido');
    }
    if (rule.action?.type === 'allowAllRequests') {
      if (!Array.isArray(c.resourceTypes) || !c.resourceTypes.every((t) => t === 'main_frame' || t === 'sub_frame')) {
        fail(name, rule.id, 'allowAllRequests requiere resourceTypes main_frame/sub_frame');
      }
    }
  }
  total += rules.length;
  const size = (fs.statSync(file).size / 1024).toFixed(0);
  console.log(`✓ ${name.padEnd(11)} ${String(rules.length).padStart(6)} reglas  (${size} KB)`);
}

// Comprobaciones de contenido esencial
const allRules = RULESETS.flatMap((name) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', `${name}.json`), 'utf8')),
);
const filters = new Set(allRules.map((rule) => rule.condition.urlFilter));
for (const required of ['||doubleclick.net^', '||googlesyndication.com^', '||google-analytics.com^', '||pubmatic.com^', '||youtube.com/pagead/', '||youtube.com/api/stats/ads', '||latgw.fun^', '||dingerepilobe.com^', '||wokefloorer.com^']) {
  if (!filters.has(required)) fail('esencial', required, 'falta el filtro esencial');
}

// El ruleset de emergentes debe bloquear navegaciones main_frame (popups).
const popupRules = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', 'popups.json'), 'utf8'));
if (!popupRules.some((rule) => rule.action?.type === 'block' && rule.condition?.resourceTypes?.includes('main_frame'))) {
  fail('popups', '-', 'no hay reglas de bloqueo con main_frame');
}

// Content scripts referenciados por el manifest
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
for (const entry of manifest.content_scripts || []) {
  for (const script of [...(entry.js || []), ...(entry.css || [])]) {
    if (!fs.existsSync(path.join(ROOT, script))) fail('manifest', script, 'archivo inexistente');
  }
}
for (const resource of manifest.declarative_net_request?.rule_resources || []) {
  if (!fs.existsSync(path.join(ROOT, resource.path))) fail('manifest', resource.id, 'ruleset inexistente');
}

if (errors) {
  console.error(`\n${errors} error(es) encontrados.`);
  process.exitCode = 1;
} else {
  console.log(`\nTodo correcto: ${total} reglas DNR validadas.`);
}
