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
- `{t:"init", app, pages:[...], widgets:[{id,type,page,order,width,height,props,state}]}`
  al conectar y tras cada deploy (cambio de esquema).
- `app` (en `init`): `title`, `theme`, `accent`, navegación y grid, más la marca (#93), campos aditivos:
  `accent` es un preset (`teal`, `blue`, `violet`, `amber`) o un color `#rrggbb` (el runtime lo normaliza);
  `logo`, `logoDark` (URL relativa o http(s); otras se descartan) y `shortName`, solo si se definen; `brand` es un
  hash de la hoja de estilos de marca (`""` si no hay). La hoja `/<path>/brand.css` (mismo origen, `no-cache`) la
  genera el runtime: la rampa del acento calculada para oscuro y claro con contraste AA (el cliente no calcula
  nada) y el CSS personalizado del autor (sin soporte). `index.html` se sirve con `?v=<brand>` en su enlace y el
  cliente lo actualiza cuando un deploy cambia `brand`.
- `{t:"state", id, state}` — nuevo estado completo de un widget.
  Si lo provoca un evento del navegador (`msg` sin `_client`), también se devuelve al que lo envió
  (eco): llega después de cualquier `init` anterior en el mismo socket y lo corrige (#140). Un
  mensaje con `_client.id` va solo a ese navegador.
- `{t:"props", id, props}` — cambio de props (`msg.ui`).
- `{t:"append", id, points}` — datos incrementales (gráficas).
- `{t:"notify", id, key, kind, type, title, text, timeout, position, ok, cancel}` — toast o diálogo
  de un nodo *notification* (sin página; no se guarda ni se repite al conectar).
- `{t:"dismiss", key}` / `{t:"dismiss", id}` — cerrar una notificación (otro navegador respondió
  el diálogo) o todas las de un nodo (`msg.dismiss`).

Cliente → servidor
- `{t:"event", id, event, value}` — interacción del usuario. Respuesta a un diálogo:
  `event: "action"`, `value: {key, action: "ok"|"cancel"}`.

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
