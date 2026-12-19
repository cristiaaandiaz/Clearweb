# Créditos y licencias

ClearWeb no sería posible sin el trabajo de la comunidad open source de bloqueo de anuncios y privacidad.

## Listas de filtros

Las listas se descargan en tiempo de compilación desde sus fuentes oficiales, se compilan a reglas `declarativeNetRequest` y se incluyen en `rules/` y en el CSS generado.

| Lista | Fuente | Uso en ClearWeb | Licencia |
| --- | --- | --- | --- |
| EasyList | <https://easylist.to/easylist/easylist.txt> | Anuncios y ventanas emergentes (`$popup`) | GPLv3 / CC BY-SA 3.0 |
| EasyPrivacy | <https://easylist.to/easylist/easyprivacy.txt> | Rastreadores | GPLv3 / CC BY-SA 3.0 |
| uBlock Origin — uAssets Filters | <https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt> | Anuncios y ventanas emergentes (`$popup`) | GPLv3 |
| uBlock Origin — uAssets Privacy | <https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/privacy.txt> | Rastreadores | GPLv3 |
| uBlock Origin — uAssets Quick Fixes | <https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/quick-fixes.txt> | Correcciones | GPLv3 |
| uBlock Origin — uAssets Annoyances (cookies) | <https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/annoyances-cookies.txt> | Molestias | GPLv3 |
| uBlock Origin — uAssets Annoyances (otros) | <https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/annoyances-others.txt> | Molestias | GPLv3 |
| Fanboy Annoyance | <https://easylist.to/easylist/fanboy-annoyance.txt> | Molestias | GPLv3 / CC BY-SA 3.0 |
| uBlock Origin — uAssets Badware | <https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/badware.txt> | Rastreadores / malware | GPLv3 |

- **EasyList / EasyPrivacy / Fanboy**: mantenidas por la comunidad EasyList (<https://easylist.to/>). Licencia dual GPLv3 y Creative Commons BY-SA 3.0.
- **uAssets**: filtros mantenidos por el proyecto uBlock Origin (<https://github.com/uBlockOrigin/uAssets>), licencia GPLv3.

Las listas son obras derivadas de sus autores; ClearWeb sólo las transforma al formato de Chrome. Los archivos originales sin transformar quedan en `scripts/.cache/` tras la compilación.

El ruleset `popups` incluye además una pequeña lista mantenida a mano con dominios de scripts de popunder observados en webs reales (`latgw.fun`, `dingerepilobe.com`, `wokefloorer.com`), definida en `scripts/build-lists.mjs`.

## Ideas y técnicas

- **uBlock Origin** (<https://github.com/gorhill/uBlock>): inspiración para el compilador de filtros, el preprocesador `!#if`, la neutralización de popunders/clickjacking en el mundo MAIN y la técnica de «podar JSON» (`json-prune`) en el reproductor de YouTube.
- **AdGuard / Adblock Plus**: sintaxis de filtros y convenciones de opciones.
- **Chrome Extensions — declarativeNetRequest** (<https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest>): reglas estáticas, dinámicas y de sesión, `allowAllRequests`, `getMatchedRules` y contador de acciones en el badge.

## Código

- Código original de ClearWeb: licencia **GPL-3.0-or-later**. Ver [LICENSE](LICENSE).
- Iconos: generados para este proyecto.
- Tipografía de la interfaz: fuentes del sistema (`system-ui`, Segoe UI, Roboto).

## Descargo de responsabilidad

ClearWeb es un proyecto independiente y no está afiliado, asociado ni respaldado por Google, YouTube, EasyList, uBlock Origin ni AdGuard. Las marcas mencionadas pertenecen a sus respectivos propietarios.
