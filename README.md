# ClearWeb

Extensión de Chrome (Manifest V3) **muy ligera** para bloquear anuncios, bloquear rastreadores y quitar los anuncios de YouTube. Usa reglas nativas de Chrome (`declarativeNetRequest`), filtrado cosmético con CSS y un pequeño parche en el reproductor de YouTube. Sin telemetría, sin cuentas y sin conexiones externas en tiempo de ejecución.

> Proyecto independiente, escrito desde cero y basado en ideas y listas de filtros de proyectos open source (EasyList, EasyPrivacy, uBlock Origin / uAssets, Fanboy). No está afiliado a Google, YouTube ni a esos proyectos.

## Características

- **Bloqueo de anuncios** con EasyList y uAssets, compilado a reglas nativas de Chrome.
- **Bloqueo de rastreadores**: analítica, píxeles, fingerprinting y dominios de malware (EasyPrivacy, uAssets Privacy y Badware).
- **Molestias**: avisos de cookies, popups de suscripción y widgets intrusivos (uAssets Annoyances + Fanboy Annoyance), desactivables por separado.
- **Ventanas emergentes (popups y popunders)**: reglas `$popup`/`$popunder` de las listas compiladas a bloqueos de navegación `main_frame`, bloqueo directo de scripts de popunder conocidos y un pequeño escudo en el mundo MAIN que desactiva capas transparentes de «clickjacking» y llamadas a `window.open()` durante una pulsación.
- **YouTube sin anuncios**:
  - Reglas de red específicas para publicidad de YouTube.
  - Parche en el mundo MAIN que elimina `adPlacements`, `playerAds`, `adSlots`, etc. de las respuestas JSON del reproductor antes de que se lean.
  - Pulsado automático de «Saltar anuncio», silencio y salto al final de los anuncios no omitibles.
  - Ocultación de banners, anuncios del feed, del reproductor y del aviso anti‑adblock.
- **Filtrado cosmético**: ~1.300 selectores CSS genéricos + CSS específico para 60 y pico sitios populares, inyectado con hojas de estilo adoptadas (`adoptedStyleSheets`) para no chocar con el CSP de las webs.
- **Selector visual de elementos**: «Bloquear elemento» en el popup, con resaltado y guardado por dominio.
- **Filtros personalizados** compatibles con Adblock/uBlock: reglas de red (hasta 5.000 reglas dinámicas) y reglas cosméticas `dominio##selector` o `##selector`.
- **Lista blanca por dominio** (con subdominios) que desactiva red, cosmético y YouTube en ese sitio.
- **Estadísticas** de elementos ocultos y anuncios de YouTube evitados, y contador de bloqueos por pestaña en el icono.
- **Ajustes** con copia de seguridad (exportar/importar JSON), reinicio de estadísticas y restablecimiento.
- Interfaz completa en español.

## Instalación (modo desarrollador)

1. Descarga o clona esta carpeta.
2. Abre `chrome://extensions` en Chrome (versión 116 o superior).
3. Activa **Modo de desarrollador**.
4. Pulsa **Cargar descomprimida** y selecciona la carpeta que contiene `manifest.json`.
5. Fija el icono de ClearWeb en la barra de herramientas.

No requiere compilación para usarse: las reglas, el CSS y los iconos ya están generados en el repositorio.

## Uso

- **Popup** (clic en el icono): bloqueos en la página actual, estado del sitio, pausar/reanudar en este dominio, «Bloquear elemento», «Recargar» y activar/desactivar listas.
- **Ajustes** (botón «Ajustes» del popup o clic derecho → Opciones):
  - *General*: interruptores de protección, filtrado cosmético y YouTube; lista blanca; estadísticas.
  - *Listas*: activar/desactivar cada ruleset y ver fuentes, fecha de compilación y número de reglas.
  - *Filtros*: filtros personalizados, ayuda de sintaxis y reglas creadas con el selector de elementos.
  - *Avanzado*: exportar/importar ajustes, restablecer y créditos.

Los cambios en las listas o en la lista blanca se aplican al recargar la pestaña; el filtrado cosmético y las reglas de elementos se reaplican al instante.

### Ejemplos de filtros personalizados

```text
! Bloquear un dominio de seguimiento
||tracking.ejemplo.com^

! Excepción para un script necesario
@@||miweb.com/necesario.js$script

! Limitar por tipo y por dominio iniciador
||ads.ejemplo.com^$third-party,domain=noticias.com

! Ocultar elementos con CSS
ejemplo.com##.mi-banner-molesto
##.popup-suscripcion
```

## Arquitectura

```text
manifest.json
rules/                     Rulesets estáticos de declarativeNetRequest (generados)
  ads.json                 Anuncios            (20.000 reglas)
  trackers.json            Rastreadores        (15.000 reglas)
  annoyances.json          Molestias           ( 4.000 reglas)
  popups.json              Emergentes          ( 2.785 reglas)
  fixes.json               Correcciones       (    33 reglas)
  youtube.json             YouTube (escrito a mano, 8 reglas)
scripts/
  build-lists.mjs          Descarga/compila las listas -> rules/, CSS y estadísticas
  check-rules.mjs          Valida los rulesets y el manifest
  .cache/                  Listas originales en caché
src/
  background/service-worker.js   Ajustes, sincronización de reglas, filtros, badge y estadísticas
  shared/
    filter-compiler.js     Compilador Adblock/uBO -> reglas DNR (compartido Node/Chrome)
    constants.js           Ajustes por defecto y utilidades de dominio
    list-stats.json        Estadísticas de compilación (generado)
  content/
    content.js             Filtrado cosmético, contador y selector de elementos
    generic-css.js         CSS genérico (generado)
    site-css.js            CSS por sitio (generado)
    popup-guard.js         Escudo contra popups/popunders (mundo MAIN, todos los marcos)
    youtube.js             Control del reproductor de YouTube (mundo aislado)
    youtube-main.js        Parche JSON del reproductor (mundo MAIN)
  popup/                   popup.html · popup.css · popup.js
  options/                 options.html · options.css · options.js
icons/                     Iconos 16/32/48/128
```

### Cómo funciona

1. **Red**: las listas se compilan en tiempo de build a reglas `declarativeNetRequest` que Chrome evalúa de forma nativa. Las reglas `allow` (excepciones de las listas) tienen prioridad 1000 y los bloqueos 10 o 100. Los filtros personalizados se aplican como reglas dinámicas con prioridad 500. La lista blanca usa reglas de sesión `allowAllRequests` con prioridad 100000.
2. **Emergentes**: además de los filtros `$popup`, `popup-guard.js` se ejecuta en el mundo MAIN al inicio del documento en todos los marcos. Observa en fase de captura los eventos de puntero/ratón: si el objetivo es una capa transparente a pantalla completa con `z-index` enorme (técnica de popunder que secuestra el primer clic), la elimina y detiene el evento; también anula `window.open()` llamado entre la pulsación y el clic. Los destinos de ventanas emergentes que roten de dominio quedan cubiertos por las reglas `main_frame`.
3. **Cosmético**: `content.js` lee los ajustes directamente de `chrome.storage.local` (sin round‑trip al service worker) y combina CSS genérico, CSS del sitio, reglas del selector y filtros propios en una hoja adoptada. Cuenta los elementos ocultos una sola vez y lo comunica al service worker.
4. **YouTube**: `youtube-main.js` se ejecuta en el mundo MAIN al inicio del documento y limpia las claves publicitarias de `JSON.parse`, `Response.json` y `ytInitialPlayerResponse`. `youtube.js` vigila el reproductor, oculta espacios publicitarios, pulsa «Saltar anuncio», silencia y salta anuncios no omitibles, cierra el aviso anti‑adblock y contabiliza los anuncios evitados.
5. **Contador del icono**: se usa `declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true })` para mostrar los bloqueos de red sin usar `webRequest`. Los bloqueos cosméticos y de YouTube suman al badge de la pestaña con `increment`.
6. **Estadísticas**: el service worker acumula los incrementos y los guarda en `chrome.storage.local` bajo la clave `settings`.

## Reconstruir las listas

Requiere Node.js 18 o superior (probado con Node 26).

```bash
npm run build            # usa scripts/.cache si existe
npm run build:refresh    # vuelve a descargar todas las listas
npm run check            # valida rulesets y manifest
```

`build` descarga (si hace falta), aplica el preprocesador `!#if/!#else/!#endif` de uBO, compila las reglas de red, genera `generic-css.js` y `site-css.js`, y escribe `src/shared/list-stats.json`.

### Criterios de compilación

- Sólo se admiten filtros que DNR puede reproducir fielmente: se descartan regex, `$redirect`, `$removeparam`, `$csp`, `$replace`, `$cookie`, `$badfilter`, `$header`, etc.
- Los filtros `$popup`/`$popunder` se compilan a `main_frame` (sólo navegación) en el ruleset `popups`. Si el filtro incluye otros tipos (p. ej. `$popup,subdocument`), se conservan añadiendo `main_frame`; `$doc`/`$document` sólo se aceptan junto a `$popup`. Las excepciones `@@...$popup` también se limitan a `main_frame` para no desactivar el bloqueo del resto de recursos.
- Se omiten `resourceTypes` cuando equivalen al conjunto por defecto (todos menos `main_frame`) para reducir el tamaño.
- Si un filtro `$domain=` contiene entradas no válidas (por ejemplo comodines de TLD como `dominio.*`), se descarta entero para no convertir excepciones limitadas en excepciones globales.
- Presupuesto por ruleset: `ads` 20.000, `trackers` 15.000, `annoyances` 4.000, `popups` 3.000, `fixes` 100. Se priorizan dominios puros, reglas con `domain=`/`third-party`, y se penalizan dominios con etiquetas tipo hash. Las excepciones y una lista de dominios esenciales se incluyen siempre, junto con los dominios de scripts de popunder conocidos (`latgw.fun`, `dingerepilobe.com`, `wokefloorer.com`).
- CSS: 1.300 selectores genéricos filtrados por palabras relacionadas con publicidad; hasta 90 selectores por sitio para la lista de dominios populares.

## Permisos y privacidad

| Permiso | Uso |
| --- | --- |
| `declarativeNetRequest` | Aplicar los rulesets estáticos, las reglas dinámicas de filtros propios y la lista blanca. |
| `storage` | Guardar ajustes, lista blanca, reglas de elementos y estadísticas en el dispositivo. |
| `activeTab` | Leer la URL de la pestaña activa al abrir el popup, recargarla, enviar el selector y consultar los bloqueos de esa pestaña. |
| `host_permissions: <all_urls>` | Los content scripts (cosmético y YouTube) y las reglas de red necesitan acceso a todas las webs. |

- No hay servidores propios, analítica ni peticiones de red en tiempo de ejecución.
- Las listas se descargan únicamente al ejecutar `npm run build:refresh`.
- Todo se guarda localmente; no se sincroniza entre dispositivos.

## Limitaciones conocidas

- **MV3 / DNR**: no se pueden ejecutar filtros que requieran redirecciones, inyección de cabeceras, `removeparam` ni regex arbitrarias. Esas líneas simplemente se omiten.
- El contador del icono y el total por página sólo incluyen bloqueos de red que Chrome atribuye a la pestaña; los bloqueos cosméticos y de YouTube se suman aparte.
- `getMatchedRules` está limitado por Chrome (20 llamadas cada 10 minutos) y sólo devuelve datos con `activeTab` concedido (al abrir el popup). Si falla, el popup muestra sólo los bloqueos cosméticos y de YouTube.
- YouTube cambia su reproductor y su aviso anti‑adblock con frecuencia. Las reglas de red y CSS pueden quedarse desactualizadas hasta reconstruir/actualizar la extensión; si un anuncio se cuela, recarga o vuelve a ejecutar `npm run build:refresh`.
- El bloqueo de anuncios en YouTube puede ir en contra de sus términos de servicio en algunas jurisdicciones; úsalo bajo tu responsabilidad.
- La lista blanca y los filtros personalizados no se aplican a páginas restringidas por Chrome (`chrome://`, Chrome Web Store, etc.).
- Chrome 137+ eliminó `--load-extension` en compilaciones oficiales; para pruebas automatizadas se puede usar el dominio CDP `Extensions.loadUnpacked` con `--enable-unsafe-extension-debugging`. La instalación normal desde `chrome://extensions` no se ve afectada.

## Créditos y licencias

Consulta [CREDITS.md](CREDITS.md). El código de ClearWeb se publica bajo **GPL-3.0-or-later** (ver [LICENSE](LICENSE)). Las listas de filtros conservan sus licencias originales (GPLv3 y CC BY-SA 3.0).
