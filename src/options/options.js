import { RULESET_LIST } from '../shared/constants.js';

const $ = (id) => document.getElementById(id);

const state = {
  settings: null,
  stats: null,
  toastTimer: null,
};

const MULTI_PART = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.nz',
  'co.jp', 'co.kr', 'com.br', 'com.ar', 'com.mx', 'com.co', 'com.pe', 'com.cl',
  'com.es', 'com.tr', 'co.za', 'co.in', 'co.il',
]);

function send(message) {
  return chrome.runtime.sendMessage(message);
}

function toast(message, tone = 'ok') {
  const box = $('toast');
  box.textContent = message;
  box.classList.toggle('error', tone === 'error');
  box.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    box.hidden = true;
  }, 2800);
}

function normalizeDomain(value) {
  const entry = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/^www\./, '')
    .replace(/\.$/, '');
  if (!entry) return '';
  const valid =
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(entry) ||
    /^[0-9.]+$/.test(entry) ||
    /^\[?[0-9a-f:]+\]?$/i.test(entry);
  return valid ? entry : '';
}

async function updateSettings(patch) {
  const response = await send({ type: 'updateSettings', patch });
  if (response?.settings) {
    state.settings = response.settings;
    renderAll();
  }
  return response?.settings || null;
}

// ---------------------------------------------------------------------------
// Pestañas
// ---------------------------------------------------------------------------
function activateTab(name) {
  const target = ['general', 'lists', 'filters', 'advanced'].includes(name) ? name : 'general';
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === target);
  });
  document.querySelectorAll('.panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel-${target}`);
  });
  if (location.hash !== `#${target}`) {
    history.replaceState(null, '', `#${target}`);
  }
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------
function renderGeneral() {
  const s = state.settings;
  $('opt-enabled').checked = Boolean(s.enabled);
  $('opt-cosmetic').checked = s.cosmetic !== false;
  $('opt-youtube').checked = s.youtubeEnhanced !== false;
  $('stat-cosmetic').textContent = Number(s.stats?.cosmetic || 0).toLocaleString('es-ES');
  $('stat-youtube').textContent = Number(s.stats?.youtube || 0).toLocaleString('es-ES');

  const container = $('allowlist-list');
  container.textContent = '';
  if (!s.allowlist.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No hay dominios en la lista blanca.';
    container.appendChild(empty);
    return;
  }
  for (const domain of s.allowlist) {
    const pill = document.createElement('span');
    pill.className = 'pill';
    const label = document.createElement('span');
    label.textContent = domain;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.title = `Quitar ${domain}`;
    remove.setAttribute('aria-label', `Quitar ${domain}`);
    remove.textContent = '×';
    remove.addEventListener('click', async () => {
      await updateSettings({
        allowlist: state.settings.allowlist.filter((entry) => entry !== domain),
      });
      toast(`Dominio quitado: ${domain}`);
    });
    pill.append(label, remove);
    container.appendChild(pill);
  }
}

function renderLists() {
  const s = state.settings;
  const container = $('ruleset-list');
  container.textContent = '';

  for (const ruleset of RULESET_LIST) {
    const info = state.stats?.rulesets?.[ruleset.id];
    const count = ruleset.id === 'youtube' ? 8 : info?.rules ?? null;

    const row = document.createElement('div');
    row.className = 'ruleset';

    const text = document.createElement('div');
    text.className = 'ruleset-text';
    const title = document.createElement('div');
    title.className = 'ruleset-title';
    const name = document.createElement('strong');
    name.textContent = ruleset.name;
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = count !== null ? `${count.toLocaleString('es-ES')} reglas` : 'reglas';
    title.append(name, badge);
    const description = document.createElement('p');
    description.textContent = ruleset.description;
    text.append(title, description);

    const label = document.createElement('label');
    label.className = 'switch';
    label.title = `Activar o desactivar ${ruleset.name}`;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = s.lists?.[ruleset.id] !== false;
    input.setAttribute('aria-label', `Lista ${ruleset.name}`);
    input.addEventListener('change', async () => {
      await updateSettings({ lists: { [ruleset.id]: input.checked } });
      toast(
        `${ruleset.name}: ${input.checked ? 'activada' : 'desactivada'}${
          s.enabled ? '' : ' (recuerda activar ClearWeb)'
        }`,
      );
    });
    const slider = document.createElement('span');
    slider.className = 'slider';
    label.append(input, slider);

    row.append(text, label);
    container.appendChild(row);
  }

  // Fuentes y compilación
  const stats = state.stats;
  if (stats) {
    const generated = stats.generatedAt
      ? new Date(stats.generatedAt).toLocaleString('es-ES')
      : 'desconocida';
    $('build-info').textContent =
      `Compilado el ${generated}. ${Number(stats.totalRules || 0).toLocaleString('es-ES')} reglas de red · ` +
      `${Number(stats.cosmetic?.generic || 0).toLocaleString('es-ES')} selectores CSS genéricos · ` +
      `${stats.cosmetic?.sites || 0} sitios con CSS propio.`;

    const sources = $('sources-list');
    sources.textContent = '';
    for (const source of stats.sources || []) {
      const card = document.createElement('div');
      card.className = 'source';
      const title = document.createElement('strong');
      title.textContent = source.id;
      const url = document.createElement('span');
      url.textContent = source.url;
      url.title = source.url;
      const meta = document.createElement('span');
      meta.textContent = `${source.license} · ${source.category}`;
      card.append(title, url, meta);
      sources.appendChild(card);
    }
  }
}

function renderElementRules() {
  const container = $('element-rules');
  container.textContent = '';
  const rules = state.settings.elementRules || {};
  const sites = Object.keys(rules).filter((site) => Array.isArray(rules[site]) && rules[site].length);
  if (!sites.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent =
      'Todavía no has bloqueado ningún elemento. Abre el popup en una web y pulsa «Bloquear elemento».';
    container.appendChild(empty);
    return;
  }

  for (const site of sites.sort()) {
    const card = document.createElement('div');
    card.className = 'site-rule';

    const head = document.createElement('div');
    head.className = 'site-rule-head';
    const title = document.createElement('strong');
    title.textContent = `${site} (${rules[site].length})`;
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'btn small ghost';
    clear.textContent = 'Quitar todas';
    clear.addEventListener('click', async () => {
      const response = await send({ type: 'clearElementRules', host: site });
      if (response?.settings) {
        state.settings = response.settings;
        renderAll();
        toast(`Reglas eliminadas para ${site}`);
      }
    });
    head.append(title, clear);

    const list = document.createElement('div');
    list.className = 'selector-list';
    for (const selector of rules[site]) {
      const item = document.createElement('div');
      item.className = 'selector-item';
      const code = document.createElement('code');
      code.textContent = selector;
      code.title = selector;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Quitar';
      remove.addEventListener('click', async () => {
        const response = await send({
          type: 'removeElementRule',
          host: site,
          selector,
        });
        if (response?.settings) {
          state.settings = response.settings;
          renderAll();
          toast('Regla eliminada');
        }
      });
      item.append(code, remove);
      list.appendChild(item);
    }

    card.append(head, list);
    container.appendChild(card);
  }
}

function renderFilters() {
  if (document.activeElement !== $('custom-filters')) {
    $('custom-filters').value = state.settings.customFilters || '';
  }
  renderElementRules();
}

function renderAll() {
  if (!state.settings) return;
  renderGeneral();
  renderLists();
  renderFilters();
}

// ---------------------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------------------
async function loadStats() {
  try {
    const response = await fetch(chrome.runtime.getURL('src/shared/list-stats.json'));
    if (response.ok) state.stats = await response.json();
  } catch {
    state.stats = null;
  }
}

async function init() {
  // Pestañas
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => activateTab(tab.dataset.tab));
  });
  activateTab((location.hash || '#general').slice(1));

  // Interruptores generales
  $('opt-enabled').addEventListener('change', async (event) => {
    await updateSettings({ enabled: event.target.checked });
    toast(event.target.checked ? 'ClearWeb activado' : 'ClearWeb desactivado');
  });
  $('opt-cosmetic').addEventListener('change', async (event) => {
    await updateSettings({ cosmetic: event.target.checked });
    toast(event.target.checked ? 'Filtrado cosmético activado' : 'Filtrado cosmético desactivado');
  });
  $('opt-youtube').addEventListener('change', async (event) => {
    await updateSettings({ youtubeEnhanced: event.target.checked });
    toast(event.target.checked ? 'Mejoras de YouTube activadas' : 'Mejoras de YouTube desactivadas');
  });

  // Lista blanca
  $('allowlist-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('allowlist-input');
    const domain = normalizeDomain(input.value);
    if (!domain) {
      toast('Introduce un dominio válido, por ejemplo ejemplo.com', 'error');
      return;
    }
    if (state.settings.allowlist.includes(domain)) {
      toast('Ese dominio ya está en la lista blanca', 'error');
      return;
    }
    input.value = '';
    await updateSettings({ allowlist: [...state.settings.allowlist, domain] });
    toast(`Añadido a la lista blanca: ${domain}`);
  });

  // Estadísticas
  $('reset-stats').addEventListener('click', async () => {
    const response = await send({ type: 'resetStats' });
    if (response?.settings) {
      state.settings = response.settings;
      renderAll();
      toast('Estadísticas reiniciadas');
    }
  });

  // Filtros personalizados
  $('save-filters').addEventListener('click', async () => {
    const button = $('save-filters');
    const feedback = $('filters-feedback');
    button.disabled = true;
    feedback.classList.remove('error');
    feedback.textContent = 'Aplicando…';
    try {
      const response = await send({
        type: 'saveCustomFilters',
        text: $('custom-filters').value,
      });
      if (response?.settings) {
        state.settings = response.settings;
        const result = response.result || {};
        feedback.textContent =
          `Aplicado: ${result.network || 0} reglas de red y ${result.cosmetic || 0} cosméticas` +
          (result.skipped ? ` · ${result.skipped} líneas omitidas` : '');
        renderGeneral();
        renderLists();
        renderElementRules();
        toast('Filtros guardados');
      } else {
        throw new Error('sin respuesta');
      }
    } catch (error) {
      feedback.classList.add('error');
      feedback.textContent = 'No se pudieron guardar los filtros.';
    } finally {
      button.disabled = false;
    }
  });

  // Exportar
  $('export-btn').addEventListener('click', () => {
    const s = state.settings;
    const payload = {
      app: 'clearweb',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: {
        enabled: s.enabled,
        lists: s.lists,
        cosmetic: s.cosmetic,
        youtubeEnhanced: s.youtubeEnhanced,
        allowlist: s.allowlist,
        elementRules: s.elementRules,
        customFilters: s.customFilters,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'clearweb-ajustes.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    $('backup-feedback').textContent = 'Ajustes exportados.';
  });

  // Importar
  $('import-btn').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const feedback = $('backup-feedback');
    feedback.classList.remove('error');
    try {
      const parsed = JSON.parse(await file.text());
      const source = parsed?.settings && typeof parsed.settings === 'object' ? parsed.settings : parsed;
      if (!source || typeof source !== 'object') throw new Error('formato');
      if (!Array.isArray(source.allowlist) && typeof source.enabled !== 'boolean' && !source.lists) {
        throw new Error('formato');
      }
      const patch = {};
      if (typeof source.enabled === 'boolean') patch.enabled = source.enabled;
      if (typeof source.cosmetic === 'boolean') patch.cosmetic = source.cosmetic;
      if (typeof source.youtubeEnhanced === 'boolean') patch.youtubeEnhanced = source.youtubeEnhanced;
      if (source.lists && typeof source.lists === 'object') {
        patch.lists = {};
        for (const ruleset of RULESET_LIST) {
          if (typeof source.lists[ruleset.id] === 'boolean') {
            patch.lists[ruleset.id] = source.lists[ruleset.id];
          }
        }
      }
      if (Array.isArray(source.allowlist)) {
        patch.allowlist = source.allowlist.filter((entry) => typeof entry === 'string');
      }
      if (source.elementRules && typeof source.elementRules === 'object') {
        patch.elementRules = {};
        for (const [site, selectors] of Object.entries(source.elementRules)) {
          if (Array.isArray(selectors)) {
            patch.elementRules[site] = selectors.filter((item) => typeof item === 'string').slice(0, 80);
          }
        }
      }
      if (typeof source.customFilters === 'string') patch.customFilters = source.customFilters;

      const updated = await updateSettings(patch);
      if (updated) {
        const response = await send({
          type: 'saveCustomFilters',
          text: updated.customFilters || '',
        });
        if (response?.settings) state.settings = response.settings;
        renderAll();
        feedback.textContent = 'Ajustes importados correctamente.';
        toast('Ajustes importados');
      }
    } catch {
      feedback.classList.add('error');
      feedback.textContent = 'El archivo no tiene un formato de ajustes válido.';
    }
  });

  // Restablecer
  $('reset-all').addEventListener('click', async () => {
    if (!confirm('¿Restablecer todos los ajustes de ClearWeb? Las estadísticas se conservarán.')) {
      return;
    }
    await updateSettings({
      enabled: true,
      lists: { ads: true, trackers: true, annoyances: true, youtube: true, fixes: true },
      cosmetic: true,
      youtubeEnhanced: true,
      allowlist: [],
      elementRules: {},
      customFilters: '',
    });
    const response = await send({ type: 'saveCustomFilters', text: '' });
    if (response?.settings) state.settings = response.settings;
    renderAll();
    toast('Ajustes restablecidos');
  });

  // Versión
  try {
    $('about-version').textContent = `Versión ${chrome.runtime.getManifest().version}`;
  } catch {
    /* ignorar */
  }

  // Carga inicial
  try {
    const [response] = await Promise.all([send({ type: 'getSettings' }), loadStats()]);
    state.settings = response?.settings || null;
  } catch {
    state.settings = null;
  }
  if (!state.settings) {
    toast('No se pudieron cargar los ajustes. Recarga la página.', 'error');
    return;
  }
  renderAll();
}

init();
