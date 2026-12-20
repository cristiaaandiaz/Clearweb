# AGENTS.md

Extensión Chrome MV3 (sin framework ni bundler). Código, comentarios, UI y README en español: mantén ese idioma.

## Comandos

- `npm test` — tests de `src/shared/filter-compiler.js` (`node --test tests/`). No hay lint ni typecheck; para scripts de contenido usa `node --check <archivo>`.
- `npm run check` — valida `rules/*.json` y las rutas de `manifest.json`. Ejecútalo tras tocar reglas, manifest o content scripts.
- `npm run build` — regenera rulesets y CSS desde `scripts/.cache` (sin red si ya existe).
- `npm run build:refresh` — vuelve a descargar las listas y regenera.
- No hace falta compilar para cargar la extensión: `manifest.json` en la raíz.

## Archivos generados (no editar a mano)

- `rules/ads.json`, `trackers.json`, `annoyances.json`, `popups.json`, `fixes.json`
- `src/content/generic-css.js`, `src/content/site-css.js`, `src/shared/list-stats.json`

Solo `rules/youtube.json` está escrito a mano (aunque `npm run check` también lo valida). Los límites por ruleset y dominios esenciales viven en `scripts/build-lists.mjs`; los cambios de filtrado van ahí o en `src/shared/filter-compiler.js`, nunca en los JSON generados.

## Content scripts: restricciones clave

Los scripts de `src/content/` son **scripts clásicos**, no módulos (aunque `package.json` tenga `"type": "module"`): no uses `import`/`export` estáticos. Para compartir código usa `await import(chrome.runtime.getURL('shared/constants.js'))` (patrón ya usado en `content.js` y `youtube.js`) o globals como `self.__CLEARWEB_*` (CSS generado).

- Mundo MAIN (`youtube-main.js`, `popup-guard.js`): se registran antes que los aislados; no tienen acceso a `chrome.*`.
- Mundo aislado (`content.js`, `youtube.js`): `youtube.js` también corre en todos los frames de YouTube.
- Todo corre en `document_start`: comprueba hostname/protocolo antes de actuar y evita bloquear el render; los estilos van por `adoptedStyleSheets` o `<style>` para esquivar el CSP de la página.
- `youtube-main.js` (mundo MAIN) hace tres cosas: pide el contexto ad-free (`params: "eAFgAQ"`, con repliegue `8AUB`/ninguno) en las peticiones `player`/`get_watch` y recarga una vez los vídeos abiertos directamente si traen anuncios; borra las claves publicitarias de `JSON.parse`/`Response.json`/`ytInitialPlayerResponse` y quita `muteOnStart` solo en los vídeos con contexto ad-free; y desactiva popups de `yt.config_.openPopupConfig`. Si se borran anuncios ya asignados por el servidor, SABR retiene el inicio del vídeo y muestra el aviso: por eso el parámetro ad-free va en la primera petición. `youtube.js` (aislado) oculta anuncios y el aviso anti-adblock. Ambos deben mantenerse coherentes.
- No uses scriptlets que contaminen `Object.prototype` (`adBlocksFound`, `hasAllowedInstreamAd`); el repo evita ese riesgo a propósito.

## Flujo y datos

- Los ajustes se guardan en `chrome.storage.local` bajo `SETTINGS_KEY` (`src/shared/constants.js`). Los content scripts leen `chrome.storage.local` directamente en vez de pedir datos al service worker.
- El service worker (`src/background/service-worker.js`) sincroniza rulesets, lista blanca (reglas de sesión `allowAllRequests`) y filtros personalizados (reglas dinámicas DNR).
- Prioridades DNR: excepciones `allow` 1000, filtros personalizados 500, bloqueos 10/100, `youtube.json` 50; no las cambies sin revisar `check-rules.mjs`.
- Selectores específicos de sitios y reglas cosméticas: parte generada + parte manual en `youtube.js` (`YT_CSS`); no hay preprocesador en runtime.

## Notas de prueba

- Chrome 127+ (manifest exige `minimum_chrome_version: 127`). Recargar en `chrome://extensions` tras cambiar `manifest.json` o content scripts; YouTube requiere recarga forzada.
- Chrome 137+ eliminó `--load-extension` en builds oficiales; para pruebas automatizadas usa CDP `Extensions.loadUnpacked` con `--enable-unsafe-extension-debugging`.
- `scripts/.cache/` está ignorado por git; sin caché, `npm run build` descarga las listas.
