# Tessera — Dashboard para Node-RED (diseño)

Objetivo: paneles/HMI con calidad visual de producto moderno, fáciles de montar
desde el editor y fáciles de controlar desde los flows. Uso propio.

## Principios

1. **Bonito sin tocar nada.** Tipografía, espaciados, colores y modo oscuro/claro
   cuidados de serie. El usuario no debería necesitar CSS.
2. **Un contrato de mensajes uniforme.** Todos los widgets entienden lo mismo:
   - `msg.payload` → valor/estado del widget
   - `msg.ui = { label, color, disabled, visible, ... }` → cambia props en runtime
   - salida: `{ payload, topic, _client }` cuando el usuario interactúa (`_client.user` con autenticación, §Usuarios y roles)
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
(varios `tessera-base` = varios dashboards, cada uno en su ruta y su WS: ver «Varios dashboards (#186)»)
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
- Página con instancias (#461): **sin cambios en el protocolo**. El hub expande la página en una por instancia, con id
  `<id del nodo>~<instancia>`, `path` `<path>/<instancia>` y dos claves aditivas, `instance` y `of` (el nodo); cada
  widget tiene una copia por instancia con el mismo sufijo, su `state`, sus tags (`~/x` → `<prefijo>/x`,
  `nodes/lib/instances.js`) y su clave de contexto (`state~<instancia>`). Un `init` sin `page` (el del constructor)
  lleva la página una sola vez, con los ids de sus nodos, `instances` y los valores de una instancia, la primera; sus
  mensajes se traducen igual (`hub.framed`). Para ver otra envía el mensaje `page` de siempre con su dirección
  (`tank/tank-2`) y recibe la respuesta `page` de siempre, con los ids de los nodos y una clave aditiva, `props`
  (`hub.pick`); el servidor recuerda la elección de ese socket. En el runtime, el id de un widget es `w.def.id`, no `w.node.id`.
- `locks` (en `init`, #478): lo que **este** navegador no puede usar, por id de widget:
  `{ "btn1": ["supervisor"], "eq1": { "command": ["supervisor"] }, "syn1": { "pump": ["supervisor"], "img/part": [] } }`.
  Una lista bloquea el widget entero; un objeto, por partes (id de un elemento del sinóptico, `<imagen>/<elemento>`, o
  `command` para Start/Stop de una tarjeta de equipo; una lista de alarmas usa `{ ack: [roles] }` para Ack y Ack all, #480). La lista son los roles que lo desbloquean; `[]`, nadie. Si no le
  falta ninguno no hay clave `locks`. Es solo para dibujar: el servidor comprueba cada `event`.
- `state.order` (#479): con `waitFor` en un control, el runtime guarda en `state.value` el valor **real** y añade la orden:
  `{ "value": 12, "order": { "value": 40, "state": "waiting" } }`; al confirmarse, `{ "value": 40 }`; si vence el tiempo,
  `"state": "unconfirmed"` con el valor real. Sin tipos de mensaje nuevos; `order` no se persiste, y sin `waitFor` no existe.
  La tarjeta de equipo y el sinóptico usan `state.orders`, `{ [ref]: { value, state } }`, con `ref` como en `locks`.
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
- Compresión (#431): el hub ofrece `permessage-deflate` y comprime solo los mensajes de 1 KB o más (`init`, `page`), sin
  conservar el contexto entre mensajes; los valores en vivo viajan tal cual. Se negocia en el handshake, así que el JSON del
  protocolo no cambia y un cliente que no lo ofrece lo recibe sin comprimir. `tessera: { compress: false }` lo apaga.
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
- `{t:"goto", path}` — el flujo pide una página (#454). Solo a pantallas (nunca al constructor), y solo una que su usuario
  puede ver. El navegador contesta como siempre, con `page`, o no cambia si hay algo sin enviar.
- `{t:"dismiss", key}` / `{t:"dismiss", id}` — cerrar una notificación (otro navegador respondió
  el diálogo) o todas las de un nodo (`msg.dismiss`).

Cliente → servidor
- `{t:"event", id, event, value}` — interacción del usuario. Respuesta a un diálogo:
  `event: "action"`, `value: {key, action: "ok"|"cancel"}`.
- `{t:"page", path}` — el navegador cambió de página (`path` es la ruta, `ui.route`); solo lo atiende un socket que
  se conectó con `page` (un hub anterior, o un socket sin él, lo ignora, igual que un `path` que no sea texto). Un
  `path` desconocido es la primera página. El hub responde con `{t:"page"}`.
- `{t:"diag", lag, entry}` — diagnóstico del navegador para el *Panel doctor* (#305). `lag` es el p95 entero (ms) del
  tiempo entre procesar un `state`, `append` o `props` y el siguiente fotograma (`requestAnimationFrame`) en la última
  ventana; `entry` es el módulo de entrada que ejecuta la página (`assets/index-<hash>.js`, el mismo formato que
  `server.entry`). Se envía unos 10 s después de `init` y luego cada 60 s, y nada si en la ventana no se pintó nada (ni
  en una pestaña oculta, ni en desarrollo, donde no hay `entry`). El hub lo valida (`lag` número finito entre 0 y 60000,
  `entry` texto de hasta 200 caracteres; si no, lo ignora), guarda solo el último en el socket (`ws.diag`), no lo
  reenvía a nadie ni lo persiste, y lo olvida al cerrarse el socket. Lo lee `GET /tessera/doctor` (`flows.read`): lag
  lento si p95 > 250 ms, y build antiguo si `entry` difiere del de `dist/index.html`. Un hub anterior ignora el tipo
  desconocido; un bundle anterior no lo envía (y no tiene hallazgo).
- Lote de mensajes (batching): no se hace. Se reconsidera si un navegador en reposo supera ~50 msg/s
  (`npm run ws-size` imprime msg/s) o si la CPU del hub, no los bytes, se nota con muchos navegadores.

### Varios dashboards (#186)

**La ruta es el dashboard**: cada ruta `/<path>/` tiene su WebSocket `/<path>/ws`, su `app`, sus páginas, sus widgets y sus
navegadores. Los `tessera-base` con rutas distintas son dashboards distintos; los que comparten ruta comparten dashboard
(sus páginas se muestran juntas; es lo que hacen los ejemplos, cada uno con su base en `tessera`). El hub sigue siendo uno
por runtime (singleton del módulo); guarda los bases en `hub.apps` (id del base → `{ app, brand }`) y `hub.owned` (ruta →
el primer base registrado en ella, cuya `app` y `brand` usa el dashboard; si se cierra, lo toma el siguiente). No cambia
el protocolo WS ni el contrato de mensajes.

- **Pertenencia**: una página pertenece al dashboard (la ruta) de su `base`; un widget, al de su página
  (`hub.dashOfPage`). Una página sin base, o cuyo base ya no existe, va al primer dashboard (como cuando solo había uno).
  El `base` no viaja en `init`: `hub.pageBases` lo guarda aparte de `pages`.
- **Socket**: el `upgrade` busca `/<path>/ws` entre las rutas con algún base y fija `ws.path` para toda la conexión; el
  navegador sigue a la ruta, no al base (un deploy que sustituye el base conserva a sus navegadores). Una ruta que ningún
  base tiene no se atiende (la toman otros oyentes de `upgrade`, como siempre).
- **Alcance de los mensajes**: `init` (y el que se reprograma tras un deploy, uno por dashboard y página), `state`,
  `props`, `append`, `sample` y los mensajes con `_client.id` de un widget llegan solo a los navegadores de su dashboard
  (`hub.sameDash`). Un `event` de un navegador sobre un widget de otro dashboard se ignora. `notify` y `dismiss`
  (nodos *notification*, sin página) llegan a todos; las tags, el historial, las reglas de alarma, la biblioteca de
  medios, las extensiones y el latido son del runtime, no del dashboard.
- **Por dashboard**: la `app` (título, tema, grid, marca, `persistDefault`: cada widget lee el de su dashboard),
  `brand.css`, el manifest y el `index.html`, todos del primer base de la ruta. Las rutas HTTP de una ruta se montan una
  vez y resuelven el dashboard por petición.
- **Cierre**: una ruta sin ningún base responde 404 (nada sirve datos de un dashboard que ya no existe), sus navegadores no
  reciben nada nuevo y se reprograma el `init` de los demás.
- **Editor / builder**: el diálogo del base y la barra lateral dicen cuándo una ruta es compartida y los ajustes de cuál
  se aplican (informativo, no es un error). La ventana del builder se ancla a un base con su `hello` (`windowApps`, ya
  existía); desde #186 `state` solo trae las páginas y widgets de los bases de su ruta y las páginas nuevas se crean
  siempre en el base al que está anclada, sin caer al primero (`BRIDGE` 35, junto con #84).

### Layout

- Grid de 12 columnas; cada widget tiene `width` (1–12) y `height` (filas).
- Móvil (<768 px): grid de 4 columnas, los widgets estrechos ocupan 2 y el resto 4.
- Fase 2: editor visual de layout en el sidebar del editor de Node-RED.

### Pantallas (#454)

Una **pantalla** es un navegador que muestra un dashboard; el constructor y las vistas previas no lo son. El registro está
en `nodes/lib/screens.js` y lo cuenta el nodo `tessera-screens` (set del núcleo, para todos los dashboards).

- **Conexión.** El navegador añade a la consulta del WebSocket `key` (aleatoria, en la memoria de la página) y `screen` (el
  nombre, de `?screen=` en su dirección; hasta 64 caracteres). Un socket sin `key` no es una pantalla.
- **Misma `key`, misma página**: tras un corte recupera su id de cliente sin avisar al flujo. Si el socket anterior sigue
  abierto en el servidor (medio abierto), se cierra. Solo si coinciden también dashboard, nombre y usuario. `key` nunca
  llega al flujo: el id sí, así que con el id no se puede suplantar a nadie.
- **Salida**: `{ payload: { event: 'connect' | 'page' | 'leave', page, dashboard, open }, topic, _client: { id, screen, user } }`.
  `leave` espera 10 s (el navegador reintenta cada 5 s como mucho). Una pantalla con nombre que vuelve con otra `key` (una
  recarga) adelanta el `leave` pendiente de ese nombre: el flujo oye siempre `leave` y después `connect`.
- **Arranque del nodo**: a los 500 ms envía un `connect` por cada pantalla ya abierta.
- **Entrada**: `{ payload: { page, dashboard? }, screen? }` abre una página en las pantallas con ese nombre; sin `screen`, en
  el navegador de `_client.id`; sin ninguno, en todas. El hub comprueba que la página es de su dashboard y que el usuario
  puede verla, y envía `goto`. Si la pantalla está ausente (o su socket solo parecía vivo) y vuelve antes de 60 s sin haber
  cambiado de página, se lo repite.
- **Mostrar y ocultar una página (#463)**: con `visible: true | false` en el `payload`, para todos los navegadores (con
  `screen` es un error). El hub marca la página (`hidden`) y envía un `init`, sin mensajes nuevos: a un navegador no le llegan
  las páginas ocultas ni sus widgets, salvo la que está mostrando, con `hidden: true`. Solo él sabe si hay algo sin enviar:
  si no lo hay pasa a la primera visible (y pide su estado con `page`); si lo hay se queda, con un aviso. El constructor
  recibe todas. Los roles van antes, y ocultar **no es control de acceso**: los eventos de sus widgets se siguen aceptando.
  Se guarda en el contexto del nodo de página, `hidden: { start, pages: { <instancia o ''>: bool } }`; se olvida cuando un
  despliegue cambia `startHidden`.
- **Lo escrito y no enviado manda**: un widget marca con el atributo `data-unsent` lo que se perdería (formulario, campo,
  fila de tabla, subida). Con una marca en la página, el navegador no cambia: muestra un aviso con el enlace.
- El nombre **no es una identidad**: cualquiera puede escribirlo. Los permisos son los roles.

### Usuarios y roles (#84)

Sin autenticación delante del dashboard nada cambia: `init`, `state` y las salidas son byte a byte los de siempre.

- **Identidad.** Se lee una vez, en el `upgrade` del WebSocket (un `upgrade` no pasa por Express). Primera fuente que
  responde: (1) `settings.tessera.auth(req)` → `{ name, roles }` o `null` (síncrono o `async`); si lanza o devuelve otra
  cosa, la conexión se rechaza con 401, nunca entra como anónima; (2) `req.user` tras ejecutar `settings.httpNodeAuth`
  (función o array: el middleware que Node-RED pone delante del dashboard; `httpNodeMiddleware` no: Node-RED lo aplica
  solo a los nodos http-in); `name` = `username` | `name` | `id`, `roles` = `roles` | `groups`; (3) con
  `settings.tessera.trustProxyHeaders === true`, `X-Forwarded-User` (o `X-Forwarded-Preferred-Username`) y
  `X-Forwarded-Groups` (separados por comas). Sin usuario, el cliente es anónimo. Un tope de 10 s (`hub.authMs`) evita
  que un hook colgado retenga el socket. El hub guarda el usuario en el socket (`ws.user`); el protocolo WS no cambia.
- **Salidas.** `_client` es `{ id }` exacto sin usuario y `{ id, user: { name, roles } }` con él (copia nueva en cada
  mensaje), en todo lo que construye `_client`: `w.emit`, la respuesta de una notificación y el reconocimiento de una
  alarma (`hub.clientRef`). Un `msg` entrante con `_client.user` se ignora: solo se lee `_client.id`. Una pantalla con
  nombre añade `screen` (arriba).
- **Roles.** `roles` en `tessera-page` (texto separado por comas en el editor, lista en un flujo escrito a mano). Una
  página con roles solo es de quien tenga alguno; **sin usuario no se ve** (falla cerrado). Se filtra en el servidor,
  en un solo punto (`hub.seesPage`, `nodes/lib/access.js`): `init` (completo y paginado, que además mueve el socket a la
  primera página visible), la respuesta a `page`, todo mensaje de un widget de una página oculta (`state`, `props`,
  `append`, `sample`, también los dirigidos con `_client.id`), los `event` de widgets ocultos (se descartan, sin salida
  ni cambio de estado) y la ruta `synoptic/<id>.json` (404 como un id desconocido, `Cache-Control: private, no-store`).
  Los roles son por dashboard (§#186): una página es de un solo dashboard (la ruta de su base) y sus roles deciden quién
  la ve ahí; un cliente recibe, ve y maneja solo lo de su dashboard **y** de sus páginas visibles (`sameDash` y
  `seesWidget` en `reaches`/`send`/`deliverStat`, los dos en `event` y en la ruta del sinóptico; la clave del `init`
  por socket es dashboard + páginas ocultas). Un cambio de roles al desplegar vuelve a enviar `init` y saca a los clientes de la página. Páginas sin roles: igual
  para todos.
- **Roles por mando (#478).** `roles` (texto separado por comas, `''` por defecto) en los 9 controles (button, switch,
  slider, segmented, dropdown, input, datetime, color, form) y en `tessera-equipment` (Start/Stop); en el sinóptico,
  `cmd.roles` de cada mando (lista de nombres; `['']` = definido sin nombrar a nadie = nadie). Es configuración del
  nodo, no una prop: `msg.ui` no la cambia. Vacío = cualquiera que vea la página; falla cerrado como las páginas, y los
  roles de página van antes. El servidor lo comprueba en cada `event`: sin rol no hay salida ni cambio de estado, y no
  va al registro de auditoría (el sinóptico y la tarjeta de equipo avisan en el log del nodo). El navegador recibe en
  `init` solo lo que **él** no puede usar, en `locks` (§Protocolo WS), nunca los roles de otros. `goto` es navegación
  (no llega al servidor): sus `roles` no se usan. No es una función de seguridad: los enclavamientos siguen en el PLC.
- **Esperar al equipo (#479).** `waitFor` (segundos, `''` = no espera), `stateTag` y `tolerance` en switch, slider,
  segmented, dropdown e input: configuración del nodo, no props. Confirma `stateTag`, o `tag`, o sin ninguno un
  `msg.payload` igual. El tiempo lo cuenta el servidor; si vence, sale por una **segunda salida** (solo existe con `waitFor`)
  `{ payload: { state: 'unconfirmed', sent, value } }`, nunca por la de las órdenes. Un despliegue descarta la espera.
  En `tessera-equipment` confirma la señal de marcha; en `tessera-synoptic`, `cmd.stateTag` (o el `cmd.tag` de un `toggle`):
  un `set` sin él no espera, ni un `pulse` ni un `goto`. El aviso lleva además `item`, `part` y `action`.
- **Fuera de alcance.** Roles en widgets de plantilla y de extensión, respuestas de notificación y reconocimiento de
  alarmas; la ruta `history`, `media` y `symbols`, abiertas como el dashboard (se protegen con `httpNodeAuth`).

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
**Elemento de un SVG importado (#115).** El navegador nombra `item: "<imagen>/<id del elemento>"` (los ids de elemento no
tienen `/`, así que no choca con ningún `item`); el runtime separa los dos, busca la parte entre las **claves propias** de
`parts` de una `image` y toma el mando de ahí. Una parte que no existe, una que no tiene mando o un `/` en otro tipo de
elemento se rechazan como un elemento desconocido. La salida añade `part`: `{ item, part, action, value }`.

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

`cmd.confirm` (texto ≤ 200) pide confirmación en el navegador antes de enviar: es UX, no seguridad. **Usuarios (#84, #478)**:
#84 filtra por página (ver «Usuarios y roles»: el sinóptico de una página con roles no llega a quien no la ve, ni su
ruta `synoptic/<id>.json` ni sus eventos) y `cmd.roles` limita quién puede enviar cada mando.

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
2. **Saneador** (`nodes/lib/svg-sanitize.js`): permitir `data-part` (descartaba todo `data-*`), valor `[a-z-]+`. Hecho en #113, con tests. Es el vocabulario de *símbolos*: en un SVG importado (#115) el visor lo **quita** al incrustarlo (también `class`), para que un archivo ajeno no recoja el movimiento ni los estilos de los símbolos; sus elementos se enlazan por `id`, no por `data-part`. #115 añade `svgIds()` (los ids del texto ya saneado) y las pruebas de que lo incrustable es inerte.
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
- **#115**: es un elemento `image` con `parts: { "<id del SVG>": { bind, cmd } }`; usa el mismo motor de enlaces
  (`evalItem`/`resolve`), sin almacenamiento nuevo. Una parte enlaza `fill`, `stroke` (el color de la regla), `show`
  (booleano), `text`, `rotate` (grados, el valor escalado) y `level` (0–1 por `span`, recorta desde arriba) y puede
  tener `cmd`; el mismo esquema (`PART_BINDS`, `PART_ID` en `synoptic-schema.js`) valida el editor y el runtime, y cada
  parte cuenta como un elemento para el límite de 500 (sus etiquetas, para el de 500 etiquetas). `parts` solo en `image`
  con `src` `.svg`. **El runtime** (`nodes/hmi.js`) lee el SVG ya saneado del almacén de medios (`media.idsOf`, que lo pasa
  otra vez por el saneador) y descarta, con un aviso en el nodo, las partes cuyo id no está en él (`cleanDiagram(raw,
  { partIds })`; sin la opción, el editor, no filtra); no sigue sus etiquetas. **El visor**: `SynopticSvg.svelte`, un chunk
  propio (`Synoptic.svelte` está en 8 KB), dibuja el texto que sirve `/<path>/media/<nombre>` —nunca el JSON del diagrama ni
  nada del navegador— incrustado (`inlineSvg`: ids con prefijo por imagen y sus referencias `href="#"`/`url(#)`, sin
  `class` ni `data-part`) y aplica `partFx` (el motor) con estilos del propio chunk. **El editor**: *Add image* abre la
  biblioteca de medios y añade un `image` (`newImage`); con un SVG seleccionado, `SvgParts.svelte` lista sus elementos con
  `id` (`svgParts`, árbol), un clic lo resalta en el lienzo y el mismo panel de enlaces (`partItem`/`writePart`: la parte se
  edita como un elemento y se vuelve a escribir) lo enlaza. El saneador de #108 es la única barrera: sus pruebas (`test/svg-sanitize.test.js`)
  cubren script, manejadores, `foreignObject`, `href` externos, `style` hostil (también `image-set()`, `image()`, `cross-fade()`, `element()`, `src()` y las definiciones de propiedades personalizadas, con las que `var()` podría llevar una URL; `var()` solo puede nombrar propiedades de la página) y `xml:base`. La ruta de medios sirve los SVG **pasados por el saneador** (también uno colocado a mano en la carpeta; si lo rechaza, 404), el mismo texto del que `idsOf` cuenta los ids, y `inlineSvg` pone prefijo a toda referencia local sea cual sea su grafía (`URL(#a)`, `url(' #a')`, `href` con espacios delante). Receta para preparar el SVG:
  guía *Import an SVG diagram*.
- **#116**: la demo usa un PLC simulado y `tessera-tags` (como `examples/tessera-tags.json`); las alarmas son reglas de
  color, no #159. Docs: la referencia del formato es §1 más el manifiesto, y la guía de paquetes añade `defineSymbolPack` (`defineItem` no se documenta hasta implementarse).
  `catalog.json` gana el widget y los símbolos como adición.
- **#84**: solo el gancho `cmd.roles`, comprobado en `event()`; #84 define `_client.user`. Debe cubrir también
  `synoptic/<id>.json` y el `state` con tags, que hoy llegan a todos los navegadores.

## Alarmas sobre tags (#159)

Diseño, sin código. Hoy el widget lista de alarmas (#33) muestra alarmas que el flujo arma a mano: no hay forma de decir
una vez "`PLC1/Tank1_Level` por encima de 90 es una alarma alta" y obtener gratis activación, normalización, reconocimiento
e historial. Esta sección se parte en las issues de implementación del final.

### 1. Dónde viven las definiciones: un nodo nuevo `tessera-alarm-rules`

- Es un **nodo nuevo**, `tessera-alarm-rules`, en el set `data`, junto a la lista de alarmas. No es una columna de
  `tessera-tags`:
  - La tabla de tags de #158 sigue siendo una fuente de datos de solo lectura.
  - El nodo de reglas tiene la **salida** que necesitan activar, normalizar y reconocer (punto 4). `tessera-tags` no la
    tiene.
  - Un flujo puede tener varios nodos de reglas, uno por área o línea, cada uno alimentando su propia lista de alarmas.
  - El nombre `tessera-alarms` ya lo usa el widget lista de alarmas.
- **Una fila por regla:**

  | campo      | significado                                                                                     |
  | ---------- | ----------------------------------------------------------------------------------------------- |
  | `tag`      | nombre completo del tag (`PLC1/Tank1_Level`), los mismos nombres a los que se enlazan los widgets |
  | `when`     | `true`, `false`, `>`, `<`, `>=`, `<=`                                                           |
  | `limit`    | número, para las comparaciones                                                                  |
  | `deadband` | el valor tiene que volver más allá de `limit ∓ deadband` para normalizarse (contra el rebote)   |
  | `onDelay`  | segundos que la condición debe mantenerse antes de activarse; 0 = de inmediato                  |
  | `priority` | 1–4                                                                                             |
  | `text`     | texto de la alarma; por defecto `<tag> <when> <limit>`                                          |

  - El id de una regla es `<tag>:<when><limit>`, estable entre despliegues. Un tag puede tener varias reglas, por
    ejemplo `> 80` con prioridad 3 y `> 90` con prioridad 1.
- **La evaluación corre en el servidor**, desde un gancho en el `setTag` del hub. Las reglas se suscriben por nombre de
  tag, igual que los widgets mediante `tagBindings`. No hace falta cablear nada en el flujo entre tags y reglas.
- El editor valida cada regla: una comparación conocida, un límite numérico, banda muerta y retardo ≥ 0, prioridad 1–4.
  Los límites de un mismo tag no se obligan a ir en orden, porque cada regla es independiente.

### 2. Estados: el ciclo de vida que ya tiene la lista de alarmas

Los cuatro estados de inspiración ISA-18.2 ya son los campos `ack` y `cleared` de la lista de alarmas:

| estado                    | `cleared`          | `ack` |
| ------------------------- | ------------------ | ----- |
| normal                    | no está en `active` | —     |
| activa sin reconocer      | false              | false |
| activa reconocida         | false              | true  |
| normalizada sin reconocer | true               | false |

- El motor aplica sus cambios con el mismo `applyAlarms`, así que no hay una segunda máquina de estados.
- **Requisito previo:** #259. Una regla que se normaliza y vuelve a activarse antes de que alguien la reconozca
  perdería, si no, la primera ocurrencia.
- **Prioridad → severidad:** 1 = `critical`, 2 = `major`, 3 = `minor`, 4 = `info`. El contrato de mensajes de la lista de
  alarmas y sus colores no cambian. El editor muestra "1 · Critical" y así sucesivamente, y `alarm-1…4` del HMI ya sigue
  este orden.
- **Calidad:**
  - Un tag `bad` o `stale` nunca normaliza ni activa una alarma de proceso. Sus reglas conservan su estado, y el nodo
    levanta una **alarma de comunicación** por tag, `<tag>:comm`, con prioridad 2 y el texto "`<tag>`: no data" o "bad
    quality". Se normaliza con el siguiente valor que no sea `bad` (`good` o `uncertain`, que se juzga); ese valor se juzga
    normalmente.
  - La calidad `uncertain` se juzga, pero el texto de la alarma lleva "(uncertain)".
- **Reinicio:** los valores de los tags no se persisten (#158). Una regla no emite ningún juicio hasta que su tag recibe un
  valor tras el arranque. El estado de las alarmas sí sobrevive gracias a #83 (punto 5), así que una alarma que estaba
  activa antes del reinicio sigue activa hasta que el primer valor nuevo la normaliza.

### 3. Reconocer desde la lista de alarmas

- La lista de alarmas gana un campo opcional **Source**: ninguno, que es el comportamiento de hoy (el flujo alimenta la
  lista), o un nodo `tessera-alarm-rules`.
- Con una fuente, la lista **muestra el estado del nodo de reglas**: el nodo de reglas es dueño de `{ active, history }`.
  Un _Ack_ o _Ack all_ va al nodo de reglas. Todas las listas enlazadas a ese nodo se actualizan, y el nodo emite el
  reconocimiento por su salida. Los mensajes del flujo a una lista enlazada se ignoran, y el editor explica por qué.
- `ackable` y `maxHistory` se quedan en la lista. `maxHistory` fija cuánto historial muestra cada lista; el nodo de reglas
  conserva el mayor valor que pida cualquier lista enlazada, con tope en 1000.
- **Quién reconoció:** `payload.user` sigue siendo `null`; el usuario que reconoció va en `_client.user` de la misma salida
  (#84, ver «Usuarios y roles»). Rellenar `payload.user` con él queda como seguimiento.

### 4. Salida al flujo

Cada activación, normalización y reconocimiento, incluidas las alarmas de comunicación, envía un mensaje:

```js
{ payload: { tag, rule, state, priority, severity, text, value, quality, ts, user }, topic }
// state: 'raised' | 'cleared' | 'acknowledged'; rule: the rule id; value: the tag value that decided it (null for an ack)
```

- `topic` es el topic del nodo o el nombre del tag.
- El flujo puede registrar, notificar o reenviar estos mensajes, por ejemplo a una base de datos o a un nodo de correo.
- Es la misma regla de "se construye en el servidor, nunca desde el navegador" que sigue el evento `export` del CSV.

### 5. Historial

- El estado del nodo de reglas se persiste con #83 como el de un widget: el valor por defecto del dashboard más una
  anulación por nodo, acotado como en el punto 3.
- El almacenamiento a largo plazo llega después, con la issue del historial de tags (#160). La salida del nodo ya permite
  que un flujo guarde cada evento desde ahora.

### 6. Fuera de alcance de la primera versión

- ~~shelving (aplazar alarmas)~~: hecho en #292, ver «Shelving» abajo
- supresión por grupo
- análisis de avalanchas de alarmas
- escalado
- reglas sobre expresiones de varios tags
- importar y exportar reglas, aparte de copiar el nodo

### Issues de implementación una vez acordado

1. **Nodo `tessera-alarm-rules`:**
   - la tabla de reglas y su validación en el editor;
   - el gancho de `setTag`;
   - comparación, banda muerta y retardo de activación;
   - los mensajes de salida;
   - la persistencia;
   - la página de docs.
2. **Alarmas de comunicación** para calidad `bad` y `stale`, y la regla "ningún juicio antes del primer valor" al
   reiniciar.
3. **Enlace Source de la lista de alarmas:**
   - la lista muestra el estado del nodo de reglas;
   - los reconocimientos se enrutan al nodo de reglas;
   - varias listas pueden enlazarse a un mismo nodo de reglas;
   - un test e2e.
4. **Sección de `DESIGN.md` y ejemplos:** un flujo de ejemplo con tags, reglas y la lista de alarmas.

### Shelving (#292, ISA-18.2)

Aplazar una alarma activa durante un tiempo, con motivo y usuario, desde una lista de alarmas enlazada (`source`) a un nodo de reglas. Sin protocolo nuevo: `shelve` / `unshelve` son `event`s de la lista, como `ack`.

- **Petición**: `shelve` con `{ id, minutes, reason }` y `unshelve` con el id. La lista solo manda esto si tiene `source`; el nodo de reglas valida todo y una petición rechazada no cambia nada (estado, salida, contexto guardado): motivo vacío (se recorta, 200 caracteres), `minutes` fuera de 15 / 60 / 240 / 480 o por encima de `shelveMax` (horas, 8 por defecto, 0 = sin shelving), alarma desconocida, ya despejada o ya aplazada, o un usuario sin rol.
- **Roles**: `shelveRoles` (lista separada por comas, como los roles de una página; vacío = cualquiera que vea la página de la lista). Se comprueba en el servidor con `canSee` (`nodes/lib/access.js`) y el usuario del socket (`hub.clients.get(clientId)?.user`). El navegador no conoce su usuario: la lista solo muestra qué roles hacen falta (`state.shelve = { choices, roles }`).
- **Estado**: la alarma activa gana `shelved: { time, until, user, reason }` (ausente = no aplazada, así que el estado de 0.11 carga sin cambios). Aplazar no reconoce. El temporizador de `until` se rearma al arrancar desde el valor guardado; uno ya vencido desaplaza al arrancar. Una alarma que se despeja aplazada pierde el aplazamiento y sigue su ciclo normal. «Ack all» no reconoce las aplazadas.
- **Salida y registro**: `state: 'shelved' | 'unshelved'` con los campos de siempre más `user` (nombre o `null`), `reason` (`manual`, `expired` o `cleared` al desaplazar) y `until`; el historial de la lista recibe una entrada `{ id, kind, severity, text, time, user, reason, until }` por cada cambio.
- **Efecto**: el widget de audio enlazado y los contadores de la lista ignoran las aplazadas. No hay raíl ni toast de alarmas en el dashboard.

## Historial de tags (#160)

Diseño, sin código. Una vez aprobado, se parte en las issues de implementación del final. El almacenamiento se decidió con
el propietario: **un almacén ligero integrado, detrás de una pequeña interfaz de adaptador**, para que los paquetes de
extensión (#69) puedan añadir bases de datos. Ninguna dependencia nativa entra en el paquete núcleo.

### 1. Qué se registra: un nodo nuevo `tessera-history`

Es un nodo aparte, en el mismo espíritu que `tessera-alarm-rules` (#159): la tabla de tags de #158 sigue siendo una fuente
de datos de solo lectura. Va en el set `data` y tiene una fila por tag registrado:

| campo      | significado                                                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `tag`      | un nombre completo de tag, o un prefijo que termina en `/*` (`PLC1/*`)                                                            |
| `mode`     | `change` (por defecto) o `periodic`                                                                                               |
| `deadband` | para `change`: una muestra nueva solo cuando el valor se mueve más que esto; los valores no numéricos registran cada cambio       |
| `interval` | para `periodic`, en segundos (mínimo 1)                                                                                           |

En el propio nodo:

- **retención** en días (por defecto 30);
- **tope de tamaño** en MB (por defecto 500); al alcanzarlo, se van primero los días más antiguos;
- **store**: `built-in`, o uno registrado por una extensión.

Las muestras salen de un gancho en el `setTag` del hub. Es el mismo gancho que usan las reglas de alarma, así que no hace
falta cablear nada en el flujo. La calidad se registra con cada valor. Un periodo `bad` o `stale` se guarda como una
muestra con esa calidad, de modo que una tendencia muestra el hueco en lugar de dibujar una línea que lo cruza.

### 2. Almacenamiento

**Almacén integrado**: ficheros JSON-lines en el directorio de usuario de Node-RED:

```
<userDir>/tessera-history/<tag-id>/<YYYY-MM-DD>.jsonl   // one [ts, value, quality] per line, UTC days
```

- Hay una carpeta por tag, así que una consulta de un tag durante una semana lee solo los días de ese tag.
- `tag-id` es una codificación del nombre del tag apta para nombres de fichero: minúsculas, dígitos, `_` y `-` tal cual,
  una mayúscula como `^` y su minúscula, y el resto como `%xx` por cada byte UTF-8. Un id de más de 200 bytes se queda en
  un comienzo legible, `~` y el SHA-256 del nombre completo (un nombre de fichero admite 255). Dos nombres nunca
  comparten id.
- Las escrituras se **acumulan en un búfer y se añaden al final** cada 5 s, o cada 500 muestras, y se vuelcan cuando
  Node-RED se detiene.
  - Un fallo brusco pierde como mucho ese búfer. Queda documentado.
- La retención y el tope de tamaño se ejecutan una vez por hora y cuando arranca Node-RED. Borran solo ficheros de días
  completos, así que ningún fichero se reescribe nunca. El tope de tamaño nunca borra un fichero del día UTC actual, y
  la retención solo toca carpetas con nombre de `tag-id` y ficheros con una fecha real.
- Funciona sin conexión, no necesita dependencias y sobrevive a los reinicios.
- Sus límites quedan documentados: no está pensado para miles de tags a ritmos de menos de un segundo, y esas
  instalaciones deben usar un adaptador.

**Interfaz de adaptador**, mediante la API pública de #69:

```js
// dentro del fichero de nodo del paquete de extensión: module.exports = function (RED) { … }, como defineWidget
const { registerHistoryStore } = require('@fgjcarlos/node-red-tessera')(RED); // nodes/lib/api.js, el main del paquete
registerHistoryStore('my-store', (options) => ({
  write(samples) {},               // [{ tag, ts, value, quality }], batched
  query(tag, from, to, points) {}, // → Promise<[ts, value, quality][]>, at most `points` rows (downsampled)
  prune(before) {},                // optional: the store may keep its own retention
}));
```

- El almacén integrado implementa la misma interfaz.
- Un fallo del adaptador se registra en el estado del nodo. Las muestras se conservan en un búfer de memoria acotado, y
  las más antiguas se descartan primero. El almacén integrado escribe cada tag y día por separado: lo que no pudo
  escribir es lo único que espera, así que un tag con problemas no frena a los demás.

### 3. Tendencias: el gráfico se enlaza a tags

- **Props del gráfico:** el gráfico gana un campo **Tags** (uno o más nombres) y un **range** (`1h`, `8h`, `24h`, `7d`, más
  un rango personalizado en el tile mediante un pequeño selector de rango).
- **Carga:**
  - Al cargar o al cambiar el rango, el navegador pide ese rango al servidor.
  - El servidor responde con como máximo ~1000 puntos por tag, reducidos al **mínimo y máximo por intervalo**, para que los
    picos sobrevivan.
  - Los valores en vivo de los tags siguen añadiéndose con el mensaje `append` existente.
- **Transporte:** el historial llega por **HTTP**, `GET /<path>/history?tag=…&from=…&to=…&points=…`, en el mismo
  `httpNode` que el dashboard. No es un mensaje WebSocket nuevo, así que el protocolo WS y sus presupuestos no cambian.
  - El endpoint solo responde por tags que registra un nodo `tessera-history`, de modo que no puede leer ficheros
    arbitrarios.
  - Tiene las reglas de acceso del propio dashboard: ninguna hasta #84 (v0.10), y las mismas que las páginas después.
  - La memoria no crece con el rango: el almacén integrado lee cada fichero línea a línea y reduce mientras lee. Un tag de
    estado devuelve solo sus cambios, con un tope de 10 000 filas; si se cortó, la respuesta lo dice en `truncated`. Los
    tags de una petición se consultan uno tras otro. Un tag que registran dos nodos lo responde el primero.
- **Tags no numéricos** (estados) devuelven sus cambios sin reducir. Esto también permite enlazar más adelante la línea
  de tiempo de estados (#89) a un tag.
- **Exportación CSV (#90/#251):** el gráfico ya exporta su rango x visible, así que un rango de historial cargado se
  exporta sin trabajo extra.

### 4. Fuera de alcance de la primera versión

- agregados (promedio, totales por hora) y consultas tipo SQL;
- historial de valores que no son tags, es decir, mensajes sueltos de un gráfico;
- editar o borrar muestras desde el dashboard;
- replicación o un formato de respaldo distinto de copiar la carpeta.

### Issues de implementación una vez acordado

1. **Nodo `tessera-history` y almacén integrado**:
   - las reglas de registro y el gancho de `setTag`;
   - el almacén JSON-lines con búfer, retención y tope de tamaño;
   - el registro de adaptadores en la API pública;
   - tests unitarios que usan un directorio temporal.
2. **Endpoint de historial**: la consulta HTTP con reducción por mínimo y máximo, comprobaciones de tag, rango y puntos, y
   tests.
3. **Gráfico enlazado a tags**: las props Tags y range, el selector de rango en el tile, carga del historial más `append`
   en vivo, tests e2e, y comprobar que el widget se queda en 8 KB o menos.
4. **Docs y ejemplo**:
   - una sección de `DESIGN.md`;
   - una página de docs, _Tag history_, que cubra los adaptadores y los límites del almacén integrado;
   - un flujo de ejemplo.

## Reproducir un turno (#306)

El diseño y las decisiones están en la issue. No hay mensajes WebSocket nuevos. En el servidor, solo añadidos por HTTP:

- **`GET /<path>/history?…&before=1`** añade `before: { tag: [ts, value, quality] }`, la última muestra anterior a `from`. Un tag
  que se registra al cambiar no tiene filas mientras no cambia: sin esto, una bomba en marcha desde ayer saldría sin datos.
  Es `last(tag, before)` del almacén, opcional en los de extensión. El integrado lee el último día con muestras.
- **`GET /<path>/shifts`**: `{ now, schedules: [{ id, name, shifts: [{ slot, from, to }] }] }`, como mucho 12 tramos de los
  últimos 14 días. Se calcula en una pasada (`recent` en `schedule.js`) y se guarda hasta que cambia el tramo.
- **Bloques de 15 minutos**: una petición de 8 h llega reducida (mínimo y máximo por intervalo) y el valor en un instante no es
  fiable; en bloques de como mucho 1000 muestras por tag llega cada muestra.
