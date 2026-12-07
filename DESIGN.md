# Tessera — Dashboard para Node-RED (diseño)

Objetivo: paneles/HMI con calidad visual de producto moderno, fáciles de montar
desde el editor y fáciles de controlar desde los flows. Uso propio.

## Principios

1. **Bonito sin tocar nada.** Tipografía, espaciados, colores y modo oscuro/claro
   cuidados de serie. El usuario no debería necesitar CSS.
2. **Un contrato de mensajes uniforme.** Todos los widgets entienden lo mismo:
   - `msg.payload` → valor/estado del widget
   - `msg.ui = { label, color, disabled, visible, ... }` → cambia props en runtime
   - salida: `{ payload, topic, _client }` cuando el usuario interactúa
3. **Estado en el servidor.** El runtime guarda el último estado de cada widget;
   un cliente nuevo (o que reconecta) ve lo mismo que los demás al instante.
4. **Por cliente o broadcast.** Si un `msg` lleva `_client.id` va solo a ese
   navegador; si no, a todos.
5. **Escape hatch de primera clase** (fase 2): componente propio con el mismo tema
   y el mismo contrato.

## Stack

| Capa | Elección | Por qué |
|---|---|---|
| Frontend | **Svelte 5** + Vite | Bundle pequeño, reactividad simple, componentes fáciles de escribir |
| Estilos | **Tailwind CSS 4** + design tokens en CSS vars | Tema claro/oscuro y marca cambiando variables |
| Tipografía | Inter (variable, empaquetada) | Funciona sin Internet (planta) |
| Gráficas | **uPlot** | ~50 KB, muy rápido en tiempo real |
| Gauges/sparklines | SVG propio | Control total del diseño, sin dependencias |
| Iconos | Lucide (~2.400, ISC) como SVG sueltos en `dist/icons/` | Se cargan bajo demanda: 0 KB en el bundle |
| Transporte | WebSocket (`ws`) sobre el servidor HTTP de Node-RED | Sin socket.io, protocolo propio mínimo |
| Servido | `RED.httpNode` estático en `/<path>` (por defecto `/tessera`) | La SPA se compila y va dentro del paquete npm |

## Arquitectura

```
Node-RED runtime                                   Navegador (SPA Svelte)
┌───────────────────────────────┐                ┌──────────────────────────┐
│ tessera-base  (config)           │  GET /tessera     │ shell: cabecera, páginas │
│   título, tema, ruta          │ ─────────────► │ grid 12 columnas         │
│ tessera-page  (config)           │                │ registro type→componente │
│   título, ruta, orden         │  WS /tessera/ws   │ store reactivo ($state)  │
│ widgets (nodos de flujo)      │ ◄────────────► │ reconexión automática    │
│   button switch slider        │                └──────────────────────────┘
│   stat gauge chart            │
│        │                      │
│   hub (singleton del módulo)  │  registro de páginas/widgets, estado, clientes
└───────────────────────────────┘
```

### Protocolo WS (JSON)

Servidor → cliente
- `{t:"init", app, pages:[...], widgets:[{id,type,page,order,width,height,props,state}], ext, server?:{entry}}`
  al conectar y tras cada deploy (cambio de esquema).
- `app` (en `init`): `title`, `theme`, `accent`, navegación y grid, más la marca (#93), campos aditivos:
  `accent` es un preset (`teal`, `blue`, `violet`, `amber`) o un color `#rrggbb` (el runtime lo normaliza);
  `logo`, `logoDark` (URL relativa o http(s); otras se descartan) y `shortName`, solo si se definen; `brand` es un
  hash de la hoja de estilos de marca (`""` si no hay). La hoja `/<path>/brand.css` (mismo origen, `no-cache`) la
  genera el runtime: la rampa del acento calculada para oscuro y claro con contraste AA (el cliente no calcula
  nada) y el CSS personalizado del autor (sin soporte). `index.html` se sirve con `?v=<brand>` en su enlace y el
  cliente lo actualiza cuando un deploy cambia `brand`.
- `page` (en `init`, #204): solo en un `init` paginado (ver «Conexión»): el id de la página cuyo `state` viaja. Los
  `widgets` de un `init` paginado llevan todos su definición (id, tipo, página, geometría, `props`), pero solo los de
  esa página llevan la clave `state` (sin ella, no con `null`: `null` es un estado real). Sin `page` el `init` es el
  de siempre, con el `state` de todas las páginas.
- `server.entry` (en `init`, #235): la identidad del build que sirve el runtime, el JS de entrada de `dist/index.html`
  (`assets/index-<hash>.js`; el hash cambia con cualquier cambio de JS). Es de nivel superior, no va dentro de `app`
  (que es configuración del dashboard), y solo se envía cuando las rutas del dashboard ya están montadas y existe
  `dist/index.html`. El cliente la compara con su propio módulo de entrada (`import.meta.url`, solo en producción)
  y, si difieren, recarga la página: como mucho una vez cada 10 min por pestaña (marca de tiempo en
  `sessionStorage['tessera-reload']`; sin `sessionStorage` no recarga). Nunca en el constructor (`?edit`). Un
  bundle anterior ignora el campo.
- `hb` (en `init`, #243): el intervalo del latido del hub en ms (5000). Es de nivel superior y solo lo envía un hub con
  latido: el cliente arma su vigilante únicamente si lo recibe (contra un hub anterior nunca vigila, así que no se
  reconecta en bucle). Un bundle anterior ignora el campo.
- `{t:"hb"}` — latido (#243), cada 5 s a **todos** los sockets abiertos, también a uno paginado en una página quieta
  (no es de página). No hace nada en el cliente salvo contar como señal de vida. Son 10 B por socket cada 5 s
  (2 B/s, 0,2 msg/s). Ver «Conexión».
- `{t:"state", id, state}` — nuevo estado completo de un widget.
  Si lo provoca un evento del navegador (`msg` sin `_client`), también se devuelve al que lo envió
  (eco): llega después de cualquier `init` anterior en el mismo socket y lo corrige (#140). Un
  mensaje con `_client.id` va solo a ese navegador. Los `stat` no lo usan para cada valor: envían
  `sample` (abajo); su `state` completo solo llega en `init` y tras cada deploy.
- `{t:"props", id, props}` — cambio de props (`msg.ui`).
- `{t:"append", id, points}` — datos incrementales (gráficas).
- `{t:"sample", id, value, ts, samples}` — una muestra nueva de un `stat`, no el historial completo
  (#203). `value` es el `msg.payload` actual (puede no ser número), `ts` su marca de tiempo y
  `samples` la lista de muestras numéricas añadidas al sparkline desde el último envío (`[]` si el
  valor no es número; N muestras si el feed por tag agrupó N cambios en la ventana de `coalesceMs`).
  El cliente añade `samples` a su anillo de 40 (`STAT_HISTORY`, compartido con el runtime) y
  actualiza `value`/`ts`; el servidor conserva el historial completo en `w.state`, que `init` sigue
  enviando entero. Con `_client.id` llega solo a ese navegador y no se persiste.
- Conexión: el SPA abre el socket con `?v=2`, la versión del protocolo que entiende (`sample`). Un socket
  sin `v=2` es una pestaña abierta antes de la actualización, con un bundle que no conoce `sample`: para no
  congelarle los `stat`, el runtime le sigue enviando su `state` completo en cada valor (como antes) y el
  `state` de cada ventana de `coalesce`. Es temporal (una versión): se elimina cuando no queden clientes v1.
- Latido y conexión caída (#243). Un corte de red sin cierre (Wi-Fi apagado, cable fuera) deja un TCP a medias: el
  navegador no dispara `close`, así que el indicador seguía en *Live* con los valores congelados. Dos vigilantes:
  **cliente**: el navegador no ve los frames ping, así que vigila `{t:"hb"}` (y cualquier otro mensaje); con
  `init.hb` armado, 3 × `hb` (15 s) sin ningún mensaje desconecta el socket (los manejadores se quitan antes de
  cerrar, para que un `close` tardío no abra una segunda cadena de reconexión ni lleguen frames viejos), pasa el
  estado a *Reconnecting* y reconecta con el backoff de siempre; cada mensaje reinicia la cuenta, y también
  `visibilitychange` a visible (una pestaña que despierta tiene 15 s de margen). **Hub**: cada 5 s hace `ws.ping()`
  a cada socket y `terminate()` al que lleva 30 s (`DEAD_MS`) sin pong ni mensaje, así libera tablets muertas y su
  búfer; un socket cuyo `bufferedAmount` baja entre dos latidos (sale tráfico: un cliente lento en pleno `init`, cuyo
  pong espera detrás de los bytes) cuenta como vivo, uno con el búfer parado no. El temporizador es de `hub` (`hub.beat(now)`, con el reloj inyectable), `unref`, y existe solo mientras hay
  algún cliente conectado. 5 s / 15 s / 30 s son constantes, no ajustes; el servidor puede cambiar el intervalo sin
  versión nueva del cliente porque lo envía en `init.hb`. Los cortes de menos de ~15 s no se muestran (a propósito).
  Límite conocido: el navegador no expone el avance de un frame grande, así que un mensaje que tarda más que la ventana en
  llegar parece silencio. La respuesta a un cambio de página (`{t:"page"}`, ~261 KB en un dashboard de 6 páginas) tiene
  el doble de ventana (30 s) hasta que llega; por debajo de ~10 KB/s un cambio de página puede costar una reconexión
  (se recupera sola). No se rediseña: haría falta un protocolo de fragmentos o un ping de cliente.
  Lo cubren `test/heartbeat.test.js`, `test/store-heartbeat.test.js` y `e2e/specs/heartbeat.spec.js`.
- Suscripción por página (#204): el parámetro `page=<ruta>` de la URL del socket (`ws?v=2&page=<ruta>`) es el opt-in
  (no hay `v=3`; `v=2` sigue como está). El hub resuelve la ruta como el cliente (el `path` de una página, y si está
  vacía o no existe, la primera por `order`) y envía desde el primer momento un `init` paginado: nunca uno completo.
  Un socket sin `page` (el constructor `?edit`, bundles abiertos antes de la actualización, herramientas) recibe el
  flujo completo de siempre. Solo `state`, `append` y `sample` son de una página: el socket paginado los recibe solo
  de los widgets de su página; `props`, `notify` y `dismiss` llegan a todos (así las definiciones de las otras
  páginas siguen al día). Un mensaje con `_client.id` va a ese navegador, sea cual sea su página. Un `init` tras un
  deploy se construye por socket (uno por página distinta, compartido entre los navegadores de esa página); si la
  página que muestra un socket ya no existe, pasa a la primera. Un mensaje nuevo que modifique un widget debe ser uno
  de esos tres o ser inofensivo para un widget que no se ve (lo vigila `test/per-page.test.js`).
- `{t:"page", page, states:{<id>:<state>}}` — respuesta a un cambio de página (abajo): el `state` de cada widget de
  esa página. Antes de responder el hub entrega la ráfaga pendiente de `coalesce` a quienes ya tenían la página, así
  que no llega dos veces; y como un socket es un flujo ordenado, todo lo que el hub envíe de esa página después va
  tras la respuesta: no hay hueco ni duplicado. No lleva `props` (están en las definiciones).
- `{t:"notify", id, key, kind, type, title, text, timeout, position, ok, cancel}` — toast o diálogo
  de un nodo *notification* (sin página; no se guarda ni se repite al conectar).
- `{t:"dismiss", key}` / `{t:"dismiss", id}` — cerrar una notificación (otro navegador respondió
  el diálogo) o todas las de un nodo (`msg.dismiss`).

Cliente → servidor
- `{t:"event", id, event, value}` — interacción del usuario. Respuesta a un diálogo:
  `event: "action"`, `value: {key, action: "ok"|"cancel"}`.
- `{t:"page", path}` — el navegador cambió de página (`path` es la ruta, `ui.route`); solo lo atiende un socket que
  se conectó con `page` (un hub anterior, o un socket sin él, lo ignora, igual que un `path` que no sea texto). Un
  `path` desconocido es la primera página. El hub responde con `{t:"page"}`.
- Lote de mensajes (batching): no se hace. Se reconsidera si un navegador en reposo supera ~50 msg/s
  (`npm run ws-size` imprime msg/s) o si la CPU del hub, no los bytes, se nota con muchos navegadores.

### Layout

- Grid de 12 columnas; cada widget tiene `width` (1–12) y `height` (filas).
- Móvil (<768 px): grid de 4 columnas, los widgets estrechos ocupan 2 y el resto 4.
- Fase 2: editor visual de layout en el sidebar del editor de Node-RED.

## Fases

1. **PoC (hecho)**: base, page, 6 widgets (button, switch, slider, stat, gauge, chart),
   tema oscuro/claro, demo con datos simulados. Objetivo: decidir si seguimos.
2. MVP: grupos/tarjetas, tabla, formulario, notificaciones, componente propio,
   `_client`, auth básica, iconos.
3. Editor visual de layout, más widgets, docs.

## Estructura del repo

```
tessera/
  package.json        paquete Node-RED (declara los nodos)
  nodes/              runtime + definiciones del editor (.js/.html)
  ui/                 SPA Svelte (Vite) → compila a dist/ (+ dist/icons)
  docs/               web de documentación (Astro Starlight) con demos en vivo
  dist/               SPA compilada (servida por el runtime)
  test/               tests del runtime (node:test, RED simulado + WebSocket real)
  dev/                userDir de Node-RED de pruebas (puerto 1890) + flow demo
```

## Decisiones de diseño de componentes

- **Botón**: altura natural dentro de la celda (sm 32, md 40, lg 48, xl 56 px), no una baldosa
  que ocupa toda la celda. `variant` (solid/soft/outline/ghost) × `color`
  (accent/neutral/success/warning/danger); todos los estilos derivan de `--c`/`--c-fg`.
- **Iconos**: `icon` en props; en la config del nodo se llama `uiIcon` porque `icon` está
  reservado por Node-RED (icono de la paleta).
- **Un solo paquete**: todos los widgets en un paquete npm. El coste de los que no se usan es
  mínimo (código compartido, núcleo de menos de 50 KB gzip; cada widget es un chunk de 1–4 KB que se descarga solo en las páginas que lo usan; uPlot y el editor visual se cargan bajo demanda). Fase futura: API para widgets de terceros
  en paquetes aparte.

## HMI: sinópticos (#111)

Diseño, sin código. El widget `tessera-synoptic` dibuja un diagrama (símbolos, tuberías, textos, valores y mandos)
sobre un lienzo SVG con zoom y desplazamiento, enlazado a la **tabla de tags** de #158 (`tessera-tags`). Estilo
Tessera por defecto (`classic`: proceso en el acento, maquinaria en el segundo color de serie, rojo y naranja solo para
alarmas); ISA-101 (`isa101`) queda como opción para salas de control: gris en normal, color solo cuando algo pide
atención. Sirve a #112–#116; los usuarios (#84) solo dejan un gancho. **No cambia el protocolo WS ni el contrato de mensajes**; lo que toca código existente está en
_Puntos señalados_, al final.

### 1. Formato de símbolo

Un símbolo son dos ficheros, `<id>.svg` y `<id>.json`. Las fuentes viven en `ui/symbols/core/`; el build los copia a
`dist/symbols/core/` (como los iconos de Lucide) y el visor descarga solo los SVG que el diagrama usa. Nada va al bundle.

- **SVG**: un solo `<svg viewBox>`, trazo `currentColor`, color de estado solo con `var(--sym-state, var(--hmi-normal))`.
  Sin `<style>`, `<script>` ni animaciones SMIL (el saneador de #108 los quita): todo el CSS vive en el widget y se
  engancha a `data-part`.
- **Partes** (`data-part`): `body` (contorno, toma `--sym-state`), `fill` (relleno), `level` (se escala con
  `--sym-level`), `rotor` (gira mientras el elemento está en marcha), `flow` (guiones que avanzan con el caudal), `value`
  (el `<text>` que muestra el valor formateado) y `lamp` (una luz: relleno `currentColor` con el color del token en
  `color` y `fill-opacity` según una propiedad numérica; el visor le añade un resplandor que sigue su propia opacidad),
  `needle` (gira según una propiedad numérica alrededor de un pivote que declara el SVG:
  `style="transform-origin: 40px 50px; rotate: calc(var(--sym-level, 0) * 150deg - 75deg)"`, dibujada apuntando hacia arriba) y
  `slide` (se desplaza según una propiedad numérica a lo largo de un recorrido que declara el SVG:
  `translate: 0 calc(var(--sym-level, 0) * -30px)`; todo lo que se mueve va dentro de él). El visor solo las suaviza
  (transición de `rotate`/`translate` con un ligero rebote, nada con `prefers-reduced-motion`); el SVG sigue sin llevar
  movimiento. **Formas** (`category: shapes`): su raíz lleva `preserveAspectRatio="none"` y se estiran al ancho y alto del
  elemento sin bandas; el visor les pone trazo no escalable (`vector-effect`) a 2 unidades (detalles 1) para que el
  contorno no cambie con la caja. Ningún otro símbolo declara `preserveAspectRatio`.
- **Estado**: el visor pone en la raíz del elemento `--sym-state` (color resuelto), `--sym-level` (0–1) y las clases
  `is-<propiedad booleana>` (`is-running`, `is-open`, `is-fault`…), `is-blink`, `is-bad` (sin dato) e `is-stale`
  (último valor, ver §3).
- **Movimiento** (#113, siempre en el chunk del widget): un solo bucle `requestAnimationFrame` compartido que duerme
  cuando todo está quieto. Cada `rotor` y cada `flow` sigue una velocidad objetivo (0–1) como un volante (arranque suave,
  inercia al parar) e integra su fase; el objetivo es 1 con `running`/`open` (o el caudal de una tubería encendida), o el
  valor numérico enlazado `speed` (equipos) / `flow` (tuberías) por su `span`, y 0 con el dato `stale` o sin dato. El
  nivel llega a `--sym-level` con un resorte (`--lv`, un número registrado con `@property`; la superficie se inclina un
  poco mientras se asienta), las partes funden el color al cambiar de estado y las lámparas brillan. Con
  `prefers-reduced-motion` no hay bucle ni transiciones: las partes se dibujan en su estado final y el parpadeo queda en
  color fijo.
- **Firma de estado** (#113, «B · Rail»; chunk propio, solo `symbol`): el color solo significa alarma y la prioridad y el
  reconocimiento tienen además una señal que no es color. Bajo el símbolo (5 unidades) va un **raíl** de cuatro segmentos:
  alarma = segmentos encendidos según la urgencia (P1 cuatro … P4 uno); sin reconocer = sólidos y en persecución,
  reconocida = contorno y quietos; `bad` = raíl vacío a trazos (y contorno a trazos con relleno rayado en el dibujo);
  `stale` = puntos que se apagan; `manual` = raíl sólido con una `M`; interbloqueado = raíl sólido con topes en los
  extremos. El dibujo solo cambia de color: no hay halo ni insignia. Una sola señal por elemento, por precedencia:
  alarma > interbloqueado > manual > `stale` > `bad` (`signature()` en `ui/src/lib/synoptic.js`). **Sin campos nuevos de
  enlace para la alarma**: la prioridad es la N del color `alarm-N` que las reglas ya resuelven (`pri`, también en
  `data-pri` de la raíz del elemento) y sin reconocer es `blink` (una regla sin `blink` es la alarma reconocida; con
  prioridad el dibujo no parpadea, parpadea el raíl). Una alarma `stale` conserva su prioridad y no persigue (el dato no
  está vivo). **Manual e interbloqueado** son dos enlaces booleanos opcionales de cualquier `symbol`, `manual` y `locked`
  (ponen `is-manual` / `is-locked`); `cleanDiagram` ya los admite como cualquier propiedad de un símbolo y no los
  admite en `pipe`, `value`, `text` ni `command`. El estado de marcha va en el chunk del widget (no necesita raíl): un
  `running`/`open` verdadero tiñe el cuerpo (`fill-opacity` .2) y uno **falso** (`is-off`, solo booleano: sin enlace no es
  «parado») lo deja hueco y atenuado, salvo con prioridad. La firma se pide con `import()` al primer elemento que la
  necesita (alarma, `bad`, `stale`, manual, interbloqueado); un sinóptico con todo normal no la descarga. Con
  `prefers-reduced-motion` el raíl no se mueve y sin reconocer sigue siendo sólido frente a contorno.
- **Manifiesto** (ejemplo):

```json
{
  "id": "tank",
  "label": "Tank with level",
  "category": "equipment",
  "tags": ["vessel", "storage"],
  "size": [80, 120],
  "ports": [
    { "id": "in", "x": 0.5, "y": 0, "dir": "n" },
    { "id": "out", "x": 0.5, "y": 1, "dir": "s" }
  ],
  "props": [
    { "name": "level", "type": "number" },
    { "name": "value", "type": "text" },
    { "name": "fault", "type": "boolean" }
  ]
}
```

`category`: `shapes`, `lines`, `equipment`, `instruments`, `states`, `values` o `commands`. `size` en unidades del lienzo
(rejilla de 10). `ports`: `x`/`y` normalizados 0–1 y `dir` (`n e s w`); solo el editor los usa, el visor dibuja los
puntos guardados de la tubería. `props` son las propiedades enlazables y se aplican por convención: `boolean` → clase
`is-<name>`; `number` → `--sym-<name>` (0–1, ver `span`); `text` → el `data-part="value"`.

- **Temas**: `canvas.theme` = `classic` (por defecto, el aspecto Tessera; también si falta) o `isa101` (opcional, el
  gris de sala de control; un diagrama guardado con `isa101` lo conserva); el visor pone `data-hmi` en la raíz y los
  tokens `--hmi-normal`, `--hmi-alarm-1..4` (nuevos en `tokens.css`, #113) cambian de valor. Mismo SVG, dos aspectos;
  claro y oscuro se comprueban en los dos. Una falla (`fault`) se dibuja igual en los dos: contorno rojo, raíl sólido,
  insignia octogonal ✖ y la palabra _Fault_. Colores solo por token, nunca hex.
- **Índice**: `GET /<path>/symbols/index.json` lo genera el runtime (símbolos del núcleo del build + packs, como
  `catalog.json` con `withExtensions`). Lo usan el editor y el catálogo; con `defineItem` (fuera de v1) llevará también
  los tipos de elemento y el visor lo pedirá solo si el diagrama tiene uno que no es del núcleo.
- Un símbolo pesa ≤ 4 KB y pasa `sanitizeSvg` sin cambios (test en #113). Un `sym` desconocido (pack desinstalado) se
  dibuja como un recuadro con su id, no rompe el diagrama.

### 2. Tags (solo lo que añade el sinóptico)

Se reutiliza la tabla de #158 tal cual: nombre completo `<nodo>/<clave>`, alias, lista de conocidos, `quality`,
_No data after_, banda muerta y agrupación de 100 ms. Un sinóptico sin `tessera-tags` no recibe datos: el
`msg.payload` de un cable no es fuente de datos aquí. Lo nuevo:

- **Varios tags por widget.** Hoy el hub enlaza un widget a `config.tag`. `defineWidget` acepta `tags(config)` (lista de
  nombres); cada uno entra en `tagBindings` y cada cambio llega a `input()` como hoy (`{ payload, topic }`). El
  sinóptico devuelve los tags de su diagrama limpio (los de `bind` y los de `cmd.tag`). No tiene campo `tag`.
- **Calidad por tag.** El velo de #158 oscurece el tile entero, y un tag caído no debe apagar una planta. Con `tags()`
  el hub llama a `quality(w, nombre, 'bad' | 'stale' | null)` en vez de `props.quality`; el sinóptico lo guarda en su
  estado. Son las mismas dos calidades de #158, sin otra semántica.
- **Estado** (va en `init` y en `state`, agrupado como hoy): `{ tags: { "PLC1/P101_Run": { v: true },
"PLC1/Tank1_Level": { v: 62.3, q: "stale" } } }`. Máximo 500 tags distintos por sinóptico.
- Un tag enlazado que aún no existe se ve como sin dato (`—`); uno de la lista de conocidos sin valor, como `is-bad`.
- Sin `meta` en el navegador: al enlazar, el editor copia `meta.unit` de `GET /tessera/tags` en `fmt.unit`.
- Solo lectura: los mandos salen por la salida del nodo (§4), nada se escribe en el dispositivo. Los enlaces guardan
  el nombre completo: renombrar un nodo `tessera-tags` los deja sin dato, igual que a cualquier widget.

### 3. Enlaces (bindings)

Se evalúan **en el navegador** (función pura `ui/src/lib/synoptic.js`, dentro del chunk del widget): el runtime no
calcula nada por cliente y las alarmas con estado (#159) son otra cosa. Cada propiedad enlazable de un elemento
(`bind.<prop>`) es:

| Campo | Qué es |
|---|---|
| `tag` | nombre completo del tag |
| `k`, `off` | escala `x = raw × k + off` (solo números; booleanos y texto pasan tal cual). Por defecto 1 y 0 |
| `span` | `[min, max]` en unidades de `x`: normaliza a 0–1 una propiedad numérica. Por defecto `[0, 1]` |
| `rules` | lista **ordenada**, gana la primera que cumple: `{ op, v, set }` con `op` en `eq ne gt ge lt le`; sin `op` es el "si no" |
| `set` | efectos: `color` (token: `normal ok warn alarm alarm-1..4 muted accent`), `blink`, `hide`, `text` (`{v}` = valor formateado) |
| `fmt` | `{ dec, unit }`: decimales (`fmt()` de `ui/src/lib/format.js`) y unidad |

Orden: (1) sin dato o calidad `bad` → `is-bad`, sin reglas, texto `—`; (2) escala; (3) reglas sobre `x` (los umbrales
se escriben en unidades de ingeniería); (4) la propiedad: booleana → clase, numérica → `(x − min) / (max − min)`
acotado a 0–1, texto → `fmt(x)`. Los efectos de `set` actúan sobre el elemento entero.

**`stale` no es `bad`** (#113): un tag `stale` **conserva su último valor** y pasa por los pasos 2–4 como uno bueno (las
reglas siguen aplicándose: una alarma antigua no desaparece en silencio). El elemento recibe `is-stale`: atenuado y con
las partes `fill` y `level` rayadas, sin parpadeo ni movimiento (un dato viejo no parece vivo). Solo `bad` o la falta de
dato muestran `—`. Si un elemento tiene un tag `bad` (o sin dato) y otro `stale`, gana `bad`. Los mandos no cambian: un
`toggle` sobre un tag `stale` se sigue rechazando (§4).

### 4. Mandos

Un `symbol` o `command` con `cmd` es clicable. El navegador envía por el
`event` de siempre `{ t: "event", id, event: "command", value: { item, value? } }`, y **el runtime no se fía**: busca
el elemento en el diagrama guardado, toma de ahí la acción y el valor, y emite
`{ payload: { item, action, value }, topic: config.topic, _client: { id } }`, el contrato de salida de siempre.

| `action` | `value` | Notas |
|---|---|---|
| `set` | fijo en `cmd.value`; o `ask: "number"` con `min`/`max`: lo teclea el operador y el runtime lo valida | |
| `toggle` | `!x` del `cmd.tag` en la tabla del servidor | sin dato, `bad` o `stale`: se rechaza (no se conmuta a ciegas) |
| `pulse` | `cmd.value` (por defecto `true`), y tras `ms` (500 por defecto, máx. 10 000) `!value` | dos mensajes, timers del runtime (se cancelan al cerrar el nodo) |
| `goto` | `cmd.page` | solo navegador, sin salida |

**Clic en un símbolo (S4, synoptic-style).** `symbol.click` (`auto` | `faceplate` | `command` | `none`; `auto` es el valor por
defecto y no se guarda; cualquier otro valor rechaza el diagrama, y en otros tipos de elemento también) decide qué hace el
clic. `auto`: con `bind`, abre la ficha (`SynopticFaceplate`, chunk propio) con su `cmd` dentro, si lo tiene (un clic nunca
arranca una bomba: la ficha pide confirmación); con `cmd` y sin `bind` (un elemento tipo botón), envía el mando; si no,
nada. `click: 'command'` envía el mando directamente, sin abrir la ficha. La ficha se construye del propio elemento (`ui/src/lib/synoptic-faceplate.js`: estado, una fila por
binding, tendencia del valor principal con lo recibido desde que se abrió la página, y los botones de su `cmd`) y envía el
mismo `event` `command` `{ item, value? }`: ni el protocolo ni el contrato cambian. **Enlace a otra página (S5).** `click: { page: '<id de página>' }` (texto no vacío, ≤ 200) en un símbolo o en un bloque que no
sea tubería (`text`, `value`, `command`, `image`) navega a esa página con el router del dashboard (`#/<path>`, resuelto en
el navegador desde el id, así que renombrar el path no rompe el enlace). Es una elección explícita: gana a `auto`, no envía
nada al flujo y no abre la ficha ni envía el mando. Si la página no está en `init` (borrada o sin desplegar) el elemento no es
clicable (sin rol, foco ni cursor) y el editor avisa; no cae al comportamiento de `auto`. Nombre accesible: «Go to <título>».

`cmd.confirm` (texto ≤ 200) pide confirmación en el navegador antes de enviar: es UX, no seguridad. **Usuarios (#84)**:
`cmd.roles` queda reservado y se ignora; cuando exista #84, `event()` (que ya recibe `clientId`) lo comprueba en el
servidor y `_client.user` sale en el mensaje sin cambiar este formato.

### 5. Almacenamiento

El diagrama es la propiedad `diagram` de la config del nodo, un **objeto JSON** (no una cadena: se ve y se compara en
`flows.json`, y las versiones lo hashean ordenado). Una sola edición deshacible del editor (#114, sube `BRIDGE`).

| Límite | Valor |
|---|---|
| JSON serializado | 256 KB (UTF-8) |
| Elementos | 500 (las tuberías cuentan) |
| Enlaces por elemento / reglas por enlace | 8 / 16 |
| Puntos por tubería | 64 |
| Tags distintos | 500 |
| Lienzo | 10 000 × 10 000 unidades; textos ≤ 200 caracteres; ids `[a-z][a-z0-9_-]{0,31}` únicos |

**Al pasarse**: el builder se niega a aplicar y dice qué límite y cuánto (nada cambia). En el runtime (flow editado a
mano, restaurado o importado) se rechaza el diagrama **entero**, no se recorta: un P&ID a medias parece una planta
normal. El nodo queda en rojo (`diagram too large: 310 KB, limit 256 KB`), el tile muestra el mismo error y el resto
del dashboard sigue.

- **No viaja en `init`** (se envía con todas las páginas en cada conexión y deploy): `props.diagram` es la URL
  `synoptic/<id>.json?v=<hash>` y el runtime sirve el diagrama limpio desde memoria (`<id>` por expresión regular y
  búsqueda en el hub, nunca en disco). El navegador la pide al mostrar el widget y la cachea por hash.
- **Versiones (#109)**: el diagrama está dentro de cada versión (la config del widget se guarda entera), sin cambiar su
  código. Peor caso 256 KB × 50 = 12,8 MB por dashboard, lo normal < 50 KB; los idénticos no se duplican. Restaurar
  devuelve el diagrama. Las referencias (`media/<name>`, `sym`) no se guardan: igual que en #108, una imagen borrada o un
  pack desinstalado se ve como recuadro, no como error.

### Esquema del diagrama (v1)

```json
{
  "v": 1,
  "canvas": { "w": 1200, "h": 700, "grid": 10, "bg": "media/plant.png", "theme": "classic" },
  "items": [
    { "id": "t1", "type": "symbol", "sym": "core/tank", "x": 80, "y": 60, "w": 80, "h": 120, "rot": 0,
      "bind": {
        "level": { "tag": "PLC1/Tank1_Level", "span": [0, 100],
          "rules": [ { "op": "ge", "v": 90, "set": { "color": "alarm-1", "blink": true } },
                     { "op": "ge", "v": 75, "set": { "color": "alarm-3" } } ] },
        "value": { "tag": "PLC1/Tank1_Level", "fmt": { "dec": 1, "unit": "%" } } } },
    { "id": "p1", "type": "symbol", "sym": "core/pump", "x": 220, "y": 190, "w": 60, "h": 60,
      "bind": { "running": { "tag": "PLC1/P101_Run" } },
      "cmd": { "action": "toggle", "tag": "PLC1/P101_Run", "confirm": "Stop pump P-101?" } },
    { "id": "l1", "type": "pipe", "kind": "pipe", "from": ["t1", "out"], "to": ["p1", "in"],
      "pts": [[120, 180], [120, 220], [220, 220]], "bind": { "flow": { "tag": "PLC1/P101_Run" } } },
    { "id": "x1", "type": "text", "x": 80, "y": 40, "text": "Tank 1" },
    { "id": "v1", "type": "value", "x": 80, "y": 200,
      "bind": { "value": { "tag": "PLC1/Tank1_Level", "fmt": { "dec": 0, "unit": "%" } } } },
    { "id": "b1", "type": "command", "x": 220, "y": 270, "label": "Start",
      "cmd": { "action": "pulse", "value": true, "ms": 500 } },
    { "id": "i1", "type": "image", "src": "media/pid.svg", "x": 0, "y": 0, "w": 300, "h": 200 }
  ]
}
```

Tipos de elemento del núcleo: `symbol`, `pipe`, `text`, `value`, `command` e `image` (de la biblioteca de medios; si es
un SVG, #115 le añade `parts: { "<id del SVG>": { …enlaces } }`, el mismo motor). El orden del array es el orden de
dibujo. Una `pipe` guarda siempre sus puntos (`pts`): el visor no calcula rutas, `from`/`to` son solo del editor, que
las recoloca al mover equipos. `kind`: `pipe`, `belt` o `signal`. Propiedades enlazables fijas: `pipe` → `flow`,
`value` → `value`, `text` → `text`; las de un `symbol` salen de su manifiesto.

Campos opcionales del editor (#114, el visor los ignora salvo `flip`): `symbol.flip` (`"h"`, `"v"` o `"hv"`: espejo
horizontal, vertical o ambos; cualquier otro valor rechaza el diagrama, como `rot` o `kind`) y `pipe.pin` (booleano: una
tubería fijada, arrastrada a mano, conserva sus `pts`; sin `pin` el editor puede recalcular la ruta al mover equipos). En
otros tipos de elemento se descartan, como cualquier clave desconocida. Un solo código valida (`ui/src/lib/synoptic-schema.js`):
el runtime usa su copia CommonJS generada (`nodes/lib/shared/synoptic.js`, `ui/scripts/build-shared.mjs`) y el editor del
builder lo importa, con las mismas reglas y límites.

`pipe.bind.flow` (opcional) es un enlace como los demás (§3, `k`, `off`, `span`, `rules`, `fmt`) y se valida igual: un
booleano mueve los puntos de caudal a velocidad 1; un número, normalizado a 0–1 por su `span` (por defecto `[0, 1]`),
fija su velocidad. Una `pipe` sin `flow` no anima. El visor dibuja las tuberías (`kind: "pipe"`) como un tubo hueco, con
los codos redondeados (radio 16): pared (8) y luz (4) en capas propias **bajo** el resto de elementos (todas las paredes,
luego todas las luces, luego los puntos; así las te y los cruces se unen sin una línea de pared dentro de la luz). El
orden del array sigue ordenando los demás elementos. `belt` y `signal` son una línea con guiones que avanza con el mismo
`flow`.

### 6. Extensión (#69)

Dos funciones previstas en `nodes/lib/api.js`, con la misma idea que `defineWidget` y `client`: una carpeta servida y
sin código nuevo en el núcleo. **En v1 solo se implementa `defineSymbolPack`**; `defineItem` queda especificado.

- `defineSymbolPack(id, { dir })`: `dir` tiene pares `<nombre>.svg` + `.json`. Se registran con id de pack
  `^[a-z][a-z0-9-]*$`, distinto de `core`. Al registrar, el runtime valida cada manifiesto y pasa cada SVG por
  `sanitizeSvg`: lo que falla se omite con un aviso en el log, nunca se sirve sin sanear. Se sirven en
  `/<path>/symbols/<pack>/` y el diagrama los cita como `<pack>/<nombre>`.
- `defineItem(type, { client, catalog })` (**no implementado en v1**, ver _Decisiones_): un tipo de elemento nuevo (`type` con la regla `WIDGET_TYPE`, sin prefijo
  `tessera-`). El módulo del navegador exporta `mount(g, ctx) → { update?(valores), destroy?() }` con `g` un `<g>` SVG
  y `ctx = { item, emit(action, value) }`; recibe los valores ya resueltos por el motor de enlaces (§3) y sus mandos
  pasan por la validación de §4.
- Sin hooks de mandos (interbloqueos, firma, auditoría) en v1: tocan el contrato y van en su propia issue.

### 7. Set `hmi`

- `package.json` → `node-red.nodes`: `"tessera-hmi": "nodes/hmi.js"` (más `nodes/hmi.html`), con el nodo
  `tessera-synoptic` registrado en el `.html` con `defaults` inline y literales (Flow Library). Categoría nueva
  `hmi` en `ui/src/lib/catalog.js` (`nodeSet()` ya la lleva a `tessera-hmi`; `test/node-sets.test.js` lo comprueba).
- Defaults: los de geometría de siempre, `label`, `topic` y `diagram: { value: {} }`; **sin `tag`** (los tags salen del
  diagrama). Salida: 1. Entrada: 1, solo `msg.ui`.
- UI: `ui/src/widgets/Synoptic.svelte` (chunk ≤ 8 KB gzip, JS + CSS, medido por `npm run size`), cargado desde
  `index.svelte.js`. Símbolos y editor fuera del bundle. El editor del diagrama es un chunk propio del builder (#114).
- `catalog.json`: el widget (con `messages.input`/`messages.output`) y la lista de símbolos con propiedades y puertos,
  como adición (sin subir `SCHEMA_VERSION`).

### Puntos señalados (tocan código existente)

1. **Hub** (`nodes/lib/hub.js`): `tags(config)` y `quality()` en `defineWidget` (una lista en vez de `config.tag`). Es
   interno, pero `defineWidget` es API pública: se documenta en la guía de paquetes.
2. **Saneador** (`nodes/lib/svg-sanitize.js`): permitir `data-part` (hoy descarta todo `data-*`), valor `[a-z-]+`.
3. **HTTP nuevo, no WS**: `symbols/index.json`, `symbols/<pack>/…` y `synoptic/<id>.json`. `init`, `state`, `props` y
   `event` no cambian; el evento de mando es un `event` más.
4. **#84** toca el contrato (`_client.user`) y filtrará `init`: la ruta `synoptic/<id>.json` y el `state` con tags deben
   pasar por el mismo filtro de roles.
5. **`tokens.css`** crece unos cientos de bytes (`--hmi-*`, núcleo): se mide con `npm run size`.

### Decisiones

Resueltas por el propietario (antes eran preguntas abiertas):

1. **Cambios parciales de tags**: sin cambio de protocolo en v1; el `state` lleva todos los tags. Si la medición
   muestra que pesa demasiado, una issue aparte propone un mensaje aditivo `{ t: "patch" }` y suscripción por página
   (AGENTS.md exige issue para tocar el protocolo).
2. **`defineItem`**: especificado (§6), **no se implementa en v1**. Solo se entrega `defineSymbolPack`; `defineItem` llega
   con el primer paquete que lo pida (ejecuta JS ajeno dentro del lienzo).
3. **Límites**: constantes fijas en v1, sin opción en `settings.js` (a diferencia de `mediaMaxSize` y `versionsMax`):
   subirlos multiplica el disco de las versiones y la descarga del diagrama. Un ajuste solo si alguien los alcanza.
4. **Tema HMI**: por sinóptico (`canvas.theme`).
5. **`pulse`**: el runtime envía los dos flancos. Si Node-RED se detiene entre ellos, el `true` queda puesto.

### Impacto en issues

- **#112**: la tabla de tags (fusión, tag suelto, calidad, caducidad) ya la entrega #158 y sale del alcance. Entra el
  alta de varios tags por widget y calidad por tag (hub), `cleanDiagram` con los límites de §5, la ruta
  `synoptic/<id>.json`, el índice de símbolos, solo `defineSymbolPack` (no `defineItem`) y la validación en servidor del evento `command`.
  Tests: tags → estado, calidad por tag, evento → salida (incluido el rechazo), límites. El plano de fondo es
  `canvas.bg` (`media/<nombre>`).
- **#113**: el formato (§1) queda fijado: vocabulario `data-part`, sin `<style>`/SMIL, ≤ 4 KB, puertos solo en el
  manifiesto, ids `core/<id>`. Incluye permitir `data-part` en el saneador y un test que valide todos los símbolos.
  `text` e `image` son tipos de elemento, no símbolos; cinta y línea de señal son `pipe.kind`.
- **#114**: guarda el objeto `diagram` entero como una edición deshacible (sube `BRIDGE`), aplica los límites fijos y los
  muestra al aplicar; solo ofrece símbolos del núcleo y de packs (no hay tipos de elemento de extensiones). Las tuberías guardan `pts` y `from`/`to`; los ids no se renumeran. El inspector de enlaces sigue
  la tabla de §3 y reutiliza el selector de tags de #158 (copiando `meta.unit`). Al pegar entre sinópticos los tags se
  conservan (son globales) y los ids que chocan se regeneran.
- **#115**: es un elemento `image` con `parts`; usa el mismo motor de enlaces (más `rotate` y `level` como propiedades
  de una parte), sin almacenamiento nuevo. El saneador de #108 es la única barrera; sus enlaces cuentan para el límite.
- **#116**: la demo usa un PLC simulado y `tessera-tags` (como `examples/tessera-tags.json`); las alarmas son reglas de
  color, no #159. Docs: la referencia del formato es §1 más el manifiesto, y la guía de paquetes añade `defineSymbolPack` (`defineItem` no se documenta hasta implementarse).
  `catalog.json` gana el widget y los símbolos como adición.
- **#84**: solo el gancho `cmd.roles`, comprobado en `event()`; #84 define `_client.user`. Debe cubrir también
  `synoptic/<id>.json` y el `state` con tags, que hoy llegan a todos los navegadores.
