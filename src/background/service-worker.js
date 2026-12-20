import { DEFAULT_SETTINGS, RULESET_IDS, SETTINGS_KEY, siteDomain } from '../shared/constants.js';
import {
  compileNetworkFilter,
  isUsableCosmeticSelector,
  isValidDomain,
  parseCosmeticFilter,
} from '../shared/filter-compiler.js';

const MAX_DYNAMIC_RULES = 5000;
const MAX_CUSTOM_COSMETIC = 3000;

// ---------------------------------------------------------------------------
// Ajustes
// ---------------------------------------------------------------------------

function normalizeSettings(stored) {
  const source = stored && typeof stored === 'object' ? stored : {};
  return {
    ...DEFAULT_SETTINGS,
    ...source,
    lists: { ...DEFAULT_SETTINGS.lists, ...(source.lists || {}) },
    stats: { ...DEFAULT_SETTINGS.stats, ...(source.stats || {}) },
    customCosmetic: {
      generic: Array.isArray(source.customCosmetic?.generic)
        ? source.customCosmetic.generic
        : [],
      domains:
        source.customCosmetic?.domains && typeof source.customCosmetic.domains === 'object'
          ? source.customCosmetic.domains
          : {},
    },
    allowlist: Array.isArray(source.allowlist) ? source.allowlist : [],
    elementRules:
      source.elementRules && typeof source.elementRules === 'object'
        ? source.elementRules
        : {},
    installedAt: source.installedAt || Date.now(),
  };
}

async function getSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return normalizeSettings(stored[SETTINGS_KEY]);
}

async function saveSettings(settings) {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

function sanitizeAllowlist(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const entry = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, '')
      .replace(/[/?#].*$/, '')
      .replace(/^www\./, '')
      .replace(/\.$/, '');
    if (!entry) continue;
    const valid =
      isValidDomain(entry) || /^[0-9.]+$/.test(entry) || /^\[?[0-9a-f:]+\]?$/i.test(entry);
    if (valid && !out.includes(entry)) out.push(entry);
  }
  return out.slice(0, 2000);
}

// ---------------------------------------------------------------------------
// Sincronización de reglas
// ---------------------------------------------------------------------------

async function syncRulesets(settings) {
  const enableRulesetIds = [];
  const disableRulesetIds = [];
  for (const id of RULESET_IDS) {
    const enabled = Boolean(settings.enabled) && settings.lists[id] !== false;
    if (enabled) enableRulesetIds.push(id);
    else disableRulesetIds.push(id);
  }
  try {
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds,
      disableRulesetIds,
    });
  } catch (error) {
    console.warn('ClearWeb: no se pudieron habilitar todos los rulesets a la vez', error);
    // Puede ocurrir si otras extensiones consumen el cupo global de reglas:
    // habilitamos una a una para conservar las que sí quepan.
    try {
      await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds });
    } catch {
      /* ignorar */
    }
    for (const id of enableRulesetIds) {
      try {
        await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: [id] });
      } catch (inner) {
        console.warn(`ClearWeb: ruleset ${id} omitido`, inner);
      }
    }
  }
}

async function syncAllowlist(settings) {
  let removeRuleIds = [];
  try {
    const existing = await chrome.declarativeNetRequest.getSessionRules();
    removeRuleIds = existing.map((rule) => rule.id);
  } catch {
    /* ignorar */
  }

  const addRules = [];
  if (settings.enabled) {
    const seen = new Set();
    let id = 1;
    for (const domain of settings.allowlist) {
      if (seen.has(domain) || id > 5000) continue;
      seen.add(domain);
      addRules.push({
        id,
        priority: 100000,
        action: { type: 'allowAllRequests' },
        condition: {
          requestDomains: [domain],
          resourceTypes: ['main_frame', 'sub_frame'],
        },
      });
      id += 1;
    }
  }

  try {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds, addRules });
  } catch (error) {
    console.warn('ClearWeb: no se pudo actualizar la lista blanca', error);
  }
}

function compileCustomFilters(text) {
  const networkRules = [];
  const generic = [];
  const domains = {};
  let appliedCosmetic = 0;
  let skipped = 0;

  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('!') || line.startsWith('[')) continue;

    const cosmetic = parseCosmeticFilter(line);
    if (cosmetic) {
      if (
        cosmetic.exception ||
        cosmetic.separator !== '##' ||
        !isUsableCosmeticSelector(cosmetic.selector)
      ) {
        skipped += 1;
        continue;
      }
      if (cosmetic.domains.length === 0) {
        if (generic.length >= MAX_CUSTOM_COSMETIC) {
          skipped += 1;
          continue;
        }
        if (!generic.includes(cosmetic.selector)) {
          generic.push(cosmetic.selector);
          appliedCosmetic += 1;
        }
        continue;
      }
      if (cosmetic.domains.some((domain) => !isValidDomain(domain))) {
        skipped += 1;
        continue;
      }
      for (const domain of cosmetic.domains) {
        const key = domain.toLowerCase();
        const list = (domains[key] ||= []);
        if (list.length >= 200 || list.includes(cosmetic.selector)) continue;
        list.push(cosmetic.selector);
        appliedCosmetic += 1;
      }
      continue;
    }

    if (networkRules.length >= MAX_DYNAMIC_RULES) {
      skipped += 1;
      continue;
    }
    const rule = compileNetworkFilter(line, {
      id: networkRules.length + 1,
      priority: 500,
    });
    if (rule) networkRules.push(rule);
    else skipped += 1;
  }

  return { networkRules, generic, domains, appliedCosmetic, skipped };
}

async function syncCustomRules(settings) {
  let removeRuleIds = [];
  try {
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    removeRuleIds = existing.map((rule) => rule.id);
  } catch {
    /* ignorar */
  }

  let addRules = [];
  if (settings.enabled) {
    addRules = compileCustomFilters(settings.customFilters).networkRules;
  }
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  } catch (error) {
    console.warn('ClearWeb: no se pudieron aplicar los filtros personalizados', error);
  }
  return addRules.length;
}

async function applyBadgeMode(settings) {
  // Chrome 127+ garantiza setExtensionActionOptions; los errores se propagan
  // al .catch de enqueueSync en lugar de tragarse en silencio.
  await chrome.declarativeNetRequest.setExtensionActionOptions({
    displayActionCountAsBadgeText: Boolean(settings.enabled),
  });
  await chrome.action.setBadgeBackgroundColor({ color: '#059669' });
  if (settings.enabled) {
    await chrome.action.setBadgeText({ text: '' });
  } else {
    await chrome.action.setBadgeText({ text: 'OFF' });
    await chrome.action.setBadgeBackgroundColor({ color: '#6b7280' });
  }
}

async function syncNetwork(settings) {
  await syncRulesets(settings);
  await syncAllowlist(settings);
  await syncCustomRules(settings);
  await applyBadgeMode(settings);
}

let syncChain = Promise.resolve();
function enqueueSync(settings) {
  syncChain = syncChain
    .catch(() => {})
    .then(() => syncNetwork(settings))
    .catch((error) => console.error('ClearWeb: error de sincronización', error));
  return syncChain;
}

// ---------------------------------------------------------------------------
// Estadísticas y badge
// ---------------------------------------------------------------------------

let pendingStats = { cosmetic: 0, youtube: 0 };
let statsTimer = null;

function queueStat(kind, amount) {
  if (kind !== 'cosmetic' && kind !== 'youtube') return;
  pendingStats[kind] += amount;
  if (statsTimer) return;
  statsTimer = setTimeout(async () => {
    const delta = pendingStats;
    pendingStats = { cosmetic: 0, youtube: 0 };
    statsTimer = null;
    try {
      const settings = await getSettings();
      settings.stats.cosmetic += delta.cosmetic;
      settings.stats.youtube += delta.youtube;
      await saveSettings(settings);
    } catch (error) {
      console.warn('ClearWeb: no se pudieron guardar las estadísticas', error);
    }
  }, 1500);
}

async function incrementBadge(tabId, amount) {
  if (!tabId || tabId < 0 || amount <= 0) return;
  const settings = await getSettings();
  if (!settings.enabled) return;
  // Chrome 127+ garantiza setExtensionActionOptions; un fallo se propaga al
  // .catch del listener de mensajes (el content script ya lo ignora al enviar).
  await chrome.declarativeNetRequest.setExtensionActionOptions({
    tabId,
    increment: amount,
  });
}

// ---------------------------------------------------------------------------
// Manejadores de mensajes
// ---------------------------------------------------------------------------

async function handleUpdateSettings(patch) {
  const current = await getSettings();
  const next = normalizeSettings({
    ...current,
    ...patch,
    lists: { ...current.lists, ...(patch.lists || {}) },
    stats: { ...current.stats, ...(patch.stats || {}) },
    allowlist: patch.allowlist !== undefined ? sanitizeAllowlist(patch.allowlist) : current.allowlist,
    elementRules: patch.elementRules !== undefined ? patch.elementRules : current.elementRules,
    customCosmetic:
      patch.customCosmetic !== undefined ? patch.customCosmetic : current.customCosmetic,
  });
  await saveSettings(next);
  await enqueueSync(next);
  return { settings: next };
}

async function handleSaveCustomFilters(text) {
  const current = await getSettings();
  const compiled = compileCustomFilters(text);
  const next = {
    ...current,
    customFilters: String(text || ''),
    customCosmetic: { generic: compiled.generic, domains: compiled.domains },
  };
  await saveSettings(next);
  await enqueueSync(next);
  return {
    settings: next,
    result: {
      network: compiled.networkRules.length,
      cosmetic: compiled.appliedCosmetic,
      skipped: compiled.skipped,
    },
  };
}

async function handleAddElementRule({ host, selector }) {
  if (typeof selector !== 'string') return { ok: false };
  const clean = selector.trim().slice(0, 400);
  if (!clean) return { ok: false };
  const current = await getSettings();
  const key = siteDomain(host);
  if (!key) return { ok: false };
  const list = Array.isArray(current.elementRules[key]) ? [...current.elementRules[key]] : [];
  if (!list.includes(clean)) {
    if (list.length >= 80) list.shift();
    list.push(clean);
  }
  const next = {
    ...current,
    elementRules: { ...current.elementRules, [key]: list },
  };
  await saveSettings(next);
  return { ok: true, settings: next, site: key };
}

async function handleRemoveElementRule({ host, selector }) {
  const current = await getSettings();
  const key = siteDomain(host);
  const list = Array.isArray(current.elementRules[key]) ? current.elementRules[key] : [];
  const filtered = list.filter((item) => item !== selector);
  const elementRules = { ...current.elementRules };
  if (filtered.length) elementRules[key] = filtered;
  else delete elementRules[key];
  const next = { ...current, elementRules };
  await saveSettings(next);
  return { ok: true, settings: next };
}

async function handleClearElementRules({ host }) {
  const current = await getSettings();
  const key = siteDomain(host);
  const elementRules = { ...current.elementRules };
  delete elementRules[key];
  const next = { ...current, elementRules };
  await saveSettings(next);
  return { ok: true, settings: next };
}

async function handleResetStats() {
  const current = await getSettings();
  const next = { ...current, stats: { cosmetic: 0, youtube: 0 } };
  await saveSettings(next);
  return { settings: next };
}

async function handleMessage(message, sender) {
  switch (message?.type) {
    case 'getSettings':
      return { settings: await getSettings() };

    case 'updateSettings':
      return handleUpdateSettings(message.patch || {});

    case 'saveCustomFilters':
      return handleSaveCustomFilters(message.text);

    case 'addElementRule':
      return handleAddElementRule(message);

    case 'removeElementRule':
      return handleRemoveElementRule(message);

    case 'clearElementRules':
      return handleClearElementRules(message);

    case 'resetStats':
      return handleResetStats();

    case 'incrementBadge': {
      const amount = Math.max(0, Math.min(500, Number(message.amount) || 0));
      const kind = message.kind === 'youtube' ? 'youtube' : 'cosmetic';
      if (sender.tab?.id && amount > 0) {
        await incrementBadge(sender.tab.id, amount);
        queueStat(kind, amount);
      }
      return { ok: true };
    }

    default:
      return { error: 'unknown-message' };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((response) => sendResponse(response))
    .catch((error) => {
      console.error('ClearWeb: error gestionando mensaje', message?.type, error);
      sendResponse({ error: String(error?.message || error) });
    });
  return true;
});

// ---------------------------------------------------------------------------
// Ciclo de vida
// ---------------------------------------------------------------------------

async function initialize() {
  const settings = await getSettings();
  await saveSettings(settings);
  await enqueueSync(settings);
}

chrome.runtime.onInstalled.addListener(() => {
  initialize().catch((error) => console.error('ClearWeb: onInstalled', error));
});

chrome.runtime.onStartup.addListener(() => {
  initialize().catch((error) => console.error('ClearWeb: onStartup', error));
});
