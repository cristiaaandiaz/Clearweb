import {
  RULESET_LIST,
  isHostAllowed,
  siteDomain,
} from '../shared/constants.js';

const $ = (id) => document.getElementById(id);

const el = {
  masterToggle: $('master-toggle'),
  statusText: $('status-text'),
  hero: $('hero'),
  pageCount: $('page-count'),
  heroLabel: $('hero-label'),
  pageBreakdown: $('page-breakdown'),
  siteCard: $('site-card'),
  siteDot: $('site-dot'),
  siteHost: $('site-host'),
  siteStatus: $('site-status'),
  siteToggle: $('site-toggle'),
  pickBtn: $('pick-btn'),
  reloadBtn: $('reload-btn'),
  listChips: $('list-chips'),
  rulesInfo: $('rules-info'),
  optionsBtn: $('options-btn'),
  toast: $('toast'),
};

const state = {
  settings: null,
  tab: null,
  host: '',
  pageSupported: false,
  network: null,
  cosmetic: 0,
  youtube: 0,
  stats: null,
  toastTimer: null,
};

function send(message) {
  return chrome.runtime.sendMessage(message);
}

function showToast(text, tone = 'info') {
  el.toast.textContent = text;
  el.toast.classList.toggle('error', tone === 'error');
  el.toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, 2600);
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

function parseHost(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.hostname.toLowerCase();
  } catch {
    return '';
  }
}

async function loadStats() {
  try {
    const response = await fetch(chrome.runtime.getURL('src/shared/list-stats.json'));
    if (response.ok) state.stats = await response.json();
  } catch {
    state.stats = null;
  }
}

function render() {
  const settings = state.settings;
  if (!settings) return;
  const enabled = Boolean(settings.enabled);
  const host = state.host;
  const allowed = host ? isHostAllowed(host, settings.allowlist) : false;
  const sitePaused = enabled && allowed;
  const active = enabled && !allowed;

  // Interruptor general
  el.masterToggle.checked = enabled;
  el.statusText.textContent = enabled ? 'Protección activa' : 'Protección en pausa';
  el.statusText.className = enabled ? 'on' : 'off';

  // Hero
  el.hero.classList.toggle('paused', !active);
  if (!state.pageSupported) {
    el.pageCount.textContent = '—';
    el.heroLabel.textContent = 'No disponible en esta página';
    el.pageBreakdown.textContent = '';
  } else if (!enabled) {
    el.pageCount.textContent = '—';
    el.heroLabel.textContent = 'ClearWeb está desactivado';
    el.pageBreakdown.textContent = 'Actívalo para volver a bloquear anuncios y rastreadores.';
  } else if (allowed) {
    el.pageCount.textContent = '—';
    el.heroLabel.textContent = 'Sitio en la lista blanca';
    el.pageBreakdown.textContent = 'No se bloquea nada en este dominio.';
  } else {
    const network = state.network ?? 0;
    const total = network + state.cosmetic + state.youtube;
    el.pageCount.textContent = String(total);
    el.pageCount.title = String(total);
    el.heroLabel.textContent = total === 1 ? 'bloqueo en esta página' : 'bloqueos en esta página';
    const parts = [];
    if (state.network !== null) parts.push(`${network} de red`);
    if (state.cosmetic) parts.push(`${state.cosmetic} cosmético${state.cosmetic === 1 ? '' : 's'}`);
    if (state.youtube) parts.push(`${state.youtube} de YouTube`);
    el.pageBreakdown.textContent = parts.length
      ? parts.join(' · ')
      : 'Sin bloqueos registrados todavía';
  }

  // Tarjeta del sitio
  if (!state.pageSupported) {
    el.siteHost.textContent = 'Página no soportada';
    el.siteStatus.textContent = 'Chrome no permite extensiones aquí';
    el.siteDot.className = 'site-dot off';
    el.siteToggle.disabled = true;
    el.siteToggle.textContent = 'No disponible';
  } else {
    el.siteHost.textContent = host;
    el.siteDot.className = `site-dot ${!enabled ? 'off' : allowed ? 'paused' : ''}`;
    el.siteStatus.textContent = !enabled
      ? 'Desactivado globalmente'
      : allowed
        ? 'En pausa para este sitio'
        : 'Protegido';
    el.siteToggle.disabled = !enabled;
    el.siteToggle.textContent = allowed ? 'Reanudar aquí' : 'Pausar aquí';
  }
  el.siteHost.title = host;

  // Botones
  el.pickBtn.disabled = !enabled || !state.pageSupported || allowed;
  el.reloadBtn.disabled = !state.pageSupported;

  // Chips de listas
  el.listChips.querySelectorAll('.chip').forEach((chip) => {
    const id = chip.dataset.id;
    const on = settings.lists[id] !== false;
    chip.classList.toggle('on', on);
    chip.disabled = !enabled;
    chip.setAttribute('aria-pressed', String(on));
  });

  // Reglas activas
  if (state.stats) {
    let rules = 0;
    for (const [id, info] of Object.entries(state.stats.rulesets || {})) {
      if (settings.lists[id] !== false) rules += info.rules || 0;
    }
    if (settings.lists.youtube !== false) rules += 8;
    el.rulesInfo.textContent = `${rules.toLocaleString('es-ES')} reglas activas`;
  } else {
    el.rulesInfo.textContent = 'Listas de filtros incluidas';
  }
}

function buildChips() {
  el.listChips.textContent = '';
  for (const ruleset of RULESET_LIST) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.dataset.id = ruleset.id;
    chip.title = ruleset.description;
    chip.innerHTML = `<span class="chip-dot"></span>${ruleset.name}`;
    chip.addEventListener('click', () => toggleList(ruleset.id));
    el.listChips.appendChild(chip);
  }
}

async function toggleList(id) {
  if (!state.settings || !state.settings.enabled) return;
  const next = state.settings.lists[id] === false;
  try {
    const response = await send({
      type: 'updateSettings',
      patch: { lists: { [id]: next } },
    });
    if (response?.settings) {
      state.settings = response.settings;
      render();
      showToast(`${next ? 'Lista activada' : 'Lista desactivada'} · recarga para aplicar`);
    }
  } catch (error) {
    showToast('No se pudo actualizar la lista', 'error');
  }
}

async function toggleMaster() {
  if (!state.settings) return;
  const next = el.masterToggle.checked;
  try {
    const response = await send({ type: 'updateSettings', patch: { enabled: next } });
    if (response?.settings) {
      state.settings = response.settings;
      render();
      showToast(next ? 'Protección activada' : 'Protección desactivada');
    }
  } catch {
    el.masterToggle.checked = !next;
    showToast('No se pudo cambiar el estado', 'error');
  }
}

async function toggleSite() {
  if (!state.settings || !state.pageSupported) return;
  const host = state.host;
  const site = siteDomain(host) || host;
  const list = [...(state.settings.allowlist || [])];
  const allowed = isHostAllowed(host, list);
  let nextList;
  if (allowed) {
    nextList = list.filter(
      (entry) =>
        entry !== site && entry !== host && host !== entry && !host.endsWith(`.${entry}`),
    );
  } else {
    nextList = [...list, site];
  }
  try {
    const response = await send({
      type: 'updateSettings',
      patch: { allowlist: nextList },
    });
    if (response?.settings) {
      state.settings = response.settings;
      if (state.tab?.id) {
        chrome.tabs
          .sendMessage(state.tab.id, { type: 'clearweb:reapply' })
          .catch(() => {});
      }
      render();
      showToast(
        allowed
          ? 'Sitio reanudado · recarga para aplicar'
          : 'Sitio pausado · recarga para aplicar',
      );
    }
  } catch {
    showToast('No se pudo actualizar la lista blanca', 'error');
  }
}

async function blockElement() {
  if (!state.tab?.id) return;
  try {
    const response = await chrome.tabs.sendMessage(state.tab.id, {
      type: 'clearweb:startPicker',
    });
    if (response?.ok) {
      window.close();
    } else if (response?.reason === 'allowed') {
      showToast('Este sitio está en pausa', 'error');
    } else if (response?.reason === 'disabled') {
      showToast('Activa ClearWeb para usar el selector', 'error');
    } else {
      showToast('Recarga la página e inténtalo de nuevo', 'error');
    }
  } catch {
    showToast('Recarga la página para usar el selector', 'error');
  }
}

async function loadPageStats() {
  if (!state.pageSupported || !state.tab?.id) return;

  // Conteo de red: Chrome lo expone si activeTab está concedido (clic en el icono).
  try {
    const result = await chrome.declarativeNetRequest.getMatchedRules({
      tabId: state.tab.id,
    });
    state.network = (result.rulesMatchedInfo || []).length;
  } catch {
    state.network = null;
  }

  // Conteo cosmético + YouTube desde el content script.
  try {
    const stats = await chrome.tabs.sendMessage(state.tab.id, {
      type: 'clearweb:getStats',
    });
    state.cosmetic = Number(stats?.cosmetic) || 0;
    state.youtube = Number(stats?.youtube) || 0;
  } catch {
    state.cosmetic = 0;
    state.youtube = 0;
  }
}

async function init() {
  buildChips();
  el.masterToggle.addEventListener('change', toggleMaster);
  el.siteToggle.addEventListener('click', toggleSite);
  el.pickBtn.addEventListener('click', blockElement);
  el.reloadBtn.addEventListener('click', () => {
    if (state.tab?.id) {
      chrome.tabs.reload(state.tab.id);
      window.close();
    }
  });
  el.optionsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());

  try {
    const [tab, response] = await Promise.all([
      getActiveTab(),
      send({ type: 'getSettings' }),
      loadStats(),
    ]);
    state.tab = tab;
    state.settings = response?.settings || null;
    state.host = parseHost(tab?.url || '');
    state.pageSupported = Boolean(state.host);
  } catch {
    state.pageSupported = false;
  }

  if (state.pageSupported) {
    el.siteHost.textContent = state.host;
  }
  render();
  if (state.pageSupported) {
    await loadPageStats();
    render();
  }
}

init();
