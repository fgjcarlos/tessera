---
title: Write a widget package
description: Ship your own widget types as a separate Node-RED module, with a palette entry in the builder.
---

The [Template](/tessera/components/template/) widget covers one-off components written in the flow. When a widget is meant to be reused, shared on npm or is heavy (a 3D view, a map, a big charting library), ship it as an **extension package**: a regular Node-RED module that adds its own widget types to Tessera.

An extension widget behaves like a built-in one:

- It follows the same [message contract](/tessera/concepts/messages/): `msg.payload` sets the value, `msg.ui` changes props, outputs carry `msg._client`. Tessera stores the last value and replays it to new browsers.
- It appears in the [visual builder](/tessera/builder/) palette, under **Extensions** (or the category you choose), with a live preview and inspector fields.
- Dashboards download its code only when a page shows it: it adds nothing to Tessera's size.

## Start a package

```bash
npm create tessera-widget@latest my-widget
```

It asks for a label, an [icon](https://lucide.dev/icons/) and a palette category, and whether to write the browser part in plain JavaScript or in Svelte and TypeScript. The package it writes already works: a number with buttons, with its node, dialog, help, example flow and test. Then:

```bash
cd node-red-tessera-my-widget
npm install
npm run dev
```

`npm run dev` starts a Node-RED only for this widget, apart from yours, at `http://127.0.0.1:1888`, with the example flow deployed. The dashboard is at `/tessera/`. When you save a file it starts again: reload the browser to see the change. `npm test` tests the runtime without Node-RED.

With a scope, `@acme/my-widget`, the package is `@acme/node-red-tessera-my-widget` and the node type `acme-my-widget`. To skip the questions, give the options after `--`: `npm create tessera-widget@latest my-widget -- --label "My widget" --icon gauge --category indicators --svelte --yes`.

The rest of this guide explains each file, with a widget that is published as an example: a knob, [`@fgjcarlos/node-red-tessera-knob`](https://www.npmjs.com/package/@fgjcarlos/node-red-tessera-knob) ([source](https://github.com/fgjcarlos/tessera/tree/main/extensions/knob)). Install it to see a finished package work, or copy from it.

## The package

```
node-red-tessera-knob/
├── package.json
├── knob.js          the node's runtime (Node.js)
├── knob.html        the node's editor definition
└── client/
    └── knob.js      the browser module
```

`package.json` declares the node like any Node-RED module, with Tessera as a peer dependency:

```json
{
  "name": "@fgjcarlos/node-red-tessera-knob",
  "node-red": { "nodes": { "fgjcarlos-knob": "knob.js" } },
  "peerDependencies": { "@fgjcarlos/node-red-tessera": ">=0.15.0" }
}
```

## The runtime

The node file gets Tessera's API from the package and defines the widget with `defineWidget(type, spec)`, the same function the built-in widgets use:

```js
module.exports = function (RED) {
  const tessera = require('@fgjcarlos/node-red-tessera')(RED);

  tessera.defineWidget('fgjcarlos-knob', {
    client: require.resolve('./client/knob.js'),
    catalog: {
      label: 'Knob',
      icon: 'circle-gauge',
      size: [3, 2],
      props: { label: 'Knob', min: 0, max: 100, step: 1, unit: '' },
      sample: { value: 40 },
      fields: [
        { key: 'label', label: 'Label', type: 'text', group: 'Content' },
        { key: 'max', label: 'Max', type: 'number', group: 'Behaviour' },
      ],
    },
    props: (config) => ({ label: config.label || '', min: tessera.num(config.min, 0), max: tessera.num(config.max, 100) }),
    initial: () => null,
    input(msg, w) {
      w.setState({ value: Number(msg.payload) }, msg);
    },
    event(ev, value, w, clientId) {
      if (ev === 'change') w.emit(value, clientId);
    },
  });
};
```

The **type** is the Node-RED node type: it starts with a lowercase letter, then lowercase letters, digits and dashes, unique among all installed nodes. Prefix it with your package's name; `tessera-` is reserved for Tessera's own widgets.

| Spec | |
|---|---|
| `client` | **Required.** Absolute path of the browser module. Its folder is served by the dashboard at `/<path>/ext/<type>/`, so the module can import files next to it with relative URLs. |
| `catalog` | The builder palette entry, below. |
| `props(config)` | Node config → the props the browser gets. Anything in `msg.ui` later overrides them. |
| `initial(config)` | The state before any message, usually `null`. |
| `input(msg, w)` | Handles `msg.payload`: call `w.setState(state, msg)` to store the state and send it to the browsers. `msg._client` messages go to that browser only and aren't stored. |
| `event(ev, value, w, clientId)` | Handles what the browser module emits. `w.emit(payload, clientId)` sends a message from the node's output; `w.setState(state)` stores the state and sends it to every browser, the sender included (its echo corrects an older `init` that arrived after its local change). |

Without `event`, the module's `send(payload)` is sent from the output as is.

On a [page with instances](/tessera/guides/identical-machines/) your node has one `w` per instance. `config` and `w.config` already have the full names of its `~/` tags (in `tag`, `tags`, `prefix` and `topic`), and `w.emit` adds `msg.instance`. Keep what belongs to a widget in `w`, not in the node (`w.node`), and use `w.def.id` when you need its id: `w.node` is the same for every instance.

The CSV export of the built-in widgets (the *Export as CSV* button, its `exportable` prop and its `export` event) is not available to extensions: the runtime handles `export` itself only for Tessera's own `tessera-*` widgets. An extension may use `exportable` as a prop and `export` as an event name of its own; they reach your `event(ev, value, w, clientId)` like any other, untouched.

For a widget that follows **several** [tags](/tessera/guides/tags/) instead of the single `tag` field, add two optional members:

| Member | |
| --- | --- |
| `tags(config)` | Returns the full tag names (`<node name>/<key>`) the widget follows. Each one is bound like `config.tag`: every change reaches `input()` as `{ payload, topic: name }`, and values already in the table are fed when the node starts. Duplicates and blank names are ignored. If it is defined, it wins over `config.tag`. |
| `quality(w, name, quality)` | Called when the quality of one of those tags changes: `quality` is `'bad'`, `'stale'` or `null` (back to normal). Keep it in your state: with `tags()` the runtime never sets the whole-tile `props.quality` veil, so one tag that falls does not dim the rest. Without `quality()`, quality changes are ignored. |

### Palette entry

| `catalog` | Default | |
|---|---|---|
| `label` | `Widget` | Palette name. |
| `icon` | `puzzle` | A [Lucide](https://lucide.dev/icons/) icon name. |
| `category` | `extensions` | A palette section: `indicators`, `charts`, `data`, `controls`, `inputs`, `media`, `hmi`, `advanced` or `extensions`. |
| `description`, `tags` | | Shown and searched in the palette. |
| `size` | `[3, 2]` | Default width × height, in the normal 12-column grid (scaled for [other grids](/tessera/concepts/layout/#grid-size), 4–48 columns). |
| `props` | `{}` | Default props of a widget added in the builder. |
| `sample` | `null` | The state shown in the builder preview, before any message. |
| `fields` | label and icon | Inspector fields: `{ key, label, type, group }` with `type` one of `text`, `number`, `toggle`, `select` or `segmented` (with `options: [{ value, label }]`), `icon`, `code`. `key` is the node config property. |
| `outputs`, `messages` | | For tools that read [`catalog.json`](/tessera/catalog.json): number of outputs and `{ input, output }` descriptions. |
| `style` | `[]` | Builder: the **visual** props that copy / paste style (Ctrl+Alt+C / Ctrl+Alt+V) carries to other widgets, e.g. `['color', 'size']`: keys of `props`, never data, topic or geometry. A widget of another type takes only the keys it has. |
| `inline` | `[]` | Builder: the text props edited in place (double-click, or Enter on the selected widget; the first key is the one Enter edits), e.g. `['label']`. Keys of `props` that hold plain text. The tile's header shows `label` and is the target of the double-click; other keys are edited in a box at the tile's top left. |

## The editor definition

The `.html` file registers the node as usual, plus **`tessera: true`** so the builder can create, move and edit it. Keep the geometry defaults as they are:

```js
RED.nodes.registerType('fgjcarlos-knob', {
  category: 'tessera',
  color: '#2dd4bf',
  tessera: true,
  defaults: {
    name: { value: '' },
    page: { value: '', type: 'tessera-page', required: true },
    order: { value: 0 },
    col: { value: '' },
    row: { value: '' },
    hideOn: { value: [] },
    phoneOrder: { value: '' },
    phoneHeight: { value: '' },
    width: { value: 3 },
    height: { value: 2 },
    region: { value: 'main' },
    label: { value: 'Knob' },
    uiIcon: { value: '' },
    topic: { value: '' },
    tag: { value: '' }, // lets the widget be bound to a tag (see below)
    // …your own properties
  },
  inputs: 1,
  outputs: 1,
  icon: 'font-awesome/fa-dot-circle-o',
});
```

Add `tag` to the defaults to let a flow bind the widget to a [tag](/tessera/guides/tags/): the runtime feeds it through `input()` like a wire, but the editor drops a property that is not in `defaults` when it saves, deploys or imports. If your dialog uses `TesseraEditor.commonRows`, that is all: the **Tag** row (with autocomplete) appears automatically once `tag` is in the defaults. Only a dialog that does **not** use `commonRows` needs the manual route: put `<input type="text" id="node-input-tag">` in the dialog and call `window.TesseraEditor.tagField('node-input-tag')` from `oneditprepare` (only there: the core file may load later). Never both: the id would be duplicated.

Name the widget's icon property `uiIcon` (Node-RED reserves `icon`): the dashboard gets it as the `icon` prop.

## The browser module

A plain ES module whose default export mounts the widget. It runs in the dashboard with no build step and any framework, or none:

```js
export default function mount(el, ctx) {
  el.innerHTML = '<div class="value"></div>';
  const style = document.createElement('style');
  style.textContent = '.value { font-size: 32px; color: var(--accent); }';
  ctx.root.append(style);
  const show = (state) => (el.querySelector('.value').textContent = state?.value ?? '–');
  show(ctx.state);

  return {
    message(state) { show(state); },        // every new state
    props(props) { /* msg.ui or the inspector changed the props */ },
    destroy() { /* timers, listeners… */ },
  };
}
```

| `ctx` | |
|---|---|
| `root` | The widget's **shadow root**: add your `<style>` here. Styles don't leak in or out; the [theme tokens](/tessera/concepts/theming/#design-tokens) (`var(--accent)`, `var(--fg)`, `var(--surface-2)`…) are inherited, so the widget follows the dark and light themes. |
| `props` | The current props. |
| `state` | The current state, or `null`. |
| `emit(event, value)` | Sends an event to the runtime's `event()`. |
| `send(payload)` | `emit('send', payload)`. |

`mount` may be `async`. Errors show in the tile. The tile draws the frame and the `label`/`icon` header; set the `frame` prop to `false` to draw your own card, and `:host { --tile-pad: 0 }` to go edge to edge.

Dashboards often run offline, on plant networks: bundle what the module needs (a library in the `client` folder, imported with a relative URL) instead of loading it from a CDN.

## Symbol packs

A package can also ship **symbols** for the synoptic widget: a folder of `<name>.svg` + `<name>.json` pairs, registered from the node file with `defineSymbolPack(id, { dir })`:

```js
tessera.defineSymbolPack('acme', { dir: path.join(__dirname, 'symbols') });
```

Diagrams cite them as `acme/<name>`, and `GET /tessera/symbols/index.json` lists them next to the core ones (`core/tank`, `core/pump`, `core/valve`). `id` uses lowercase letters, digits and dashes, and `core` is reserved.

The SVG has one `<svg viewBox>`, strokes in `currentColor`, the state colour only through `var(--sym-state, var(--hmi-normal))`, no `<style>`, scripts or animations, and weighs at most 4 KB. Mark the parts the viewer animates with `data-part` (`body`, `fill`, `level`, `rotor`, `flow` or `value`). The manifest:

```json
{
  "id": "gauge",
  "label": "Gauge",
  "category": "instruments",
  "tags": ["pressure"],
  "size": [60, 60],
  "ports": [{ "id": "in", "x": 0.5, "y": 1, "dir": "s" }],
  "props": [{ "name": "value", "type": "text" }]
}
```

`id` is the file name; `category` is `shapes`, `lines`, `equipment`, `instruments`, `states`, `values` or `commands`; `size` is in canvas units; `ports` are positions from 0 to 1 with a direction (`n`, `e`, `s`, `w`); `props` are the bindable properties (`boolean`, `number` or `text`).

Each manifest is validated and each SVG is **sanitised when the pack is registered**: a pair that fails is skipped with a warning in the Node-RED log, and the sanitised copy is what browsers get.

## Page templates

A package can add ready-made pages and blocks to the builder with `defineTemplatePack(id, { dir })`: see [Share page templates](/tessera/guides/template-package/).

## Read the history and the look of a dashboard

A node of your package can also be a plain one, with no widget. Two functions give it what it needs from Tessera (0.17 or later):

```js
const { readHistory, dashboard } = require('@fgjcarlos/node-red-tessera')(RED);

const { tags, before, unknown, reduced } = await readHistory({
  tags: ['PLC1/Tank1_Level'],
  from: Date.now() - 3600e3, // ms
  to: Date.now(),
  points: 500, // rows per tag at most: 3 to 1000 (the default)
  before: true, // also the last sample older than `from`
});
// tags['PLC1/Tank1_Level'] = [[ts, value, quality], …]

const { title, lang, accent, logo } = dashboard(config.base); // the id of a tessera-base node; without it, the first
```

- `unknown` lists the tags no [tag history](/tessera/guides/tag-history/) node records; `reduced` and `truncated`, the ones with more samples than the rows you got. `agg` chooses how they are reduced: `minmax`, `avg`, `min` or `max`.
- `accent` is a `#rrggbb` colour that reads on white. `dashboard()` gives `null` when there is no dashboard.

The [shift report](/tessera/guides/shift-report/) is made this way: [its code](https://github.com/fgjcarlos/tessera/tree/main/extensions/report).

## Try it and publish it

A package made with `npm create tessera-widget` has `npm run dev`. To try any package in your own Node-RED, copy its folder into the `node_modules` folder of your Node-RED user directory (`~/.node-red`), next to `@fgjcarlos/node-red-tessera`, or `npm install` it there once published. Restart Node-RED: the node appears in the editor palette, and in the builder under its category.

To share it:

1. Fill in `author`, `repository` and `license` in `package.json`, and add an example flow in `examples/`: the Flow Library asks for one.
2. Run `npm pack --dry-run` to see what goes in, then `npm publish --access public`.
3. Add it to the [Node-RED Flow Library](https://flows.nodered.org/add/node), signed in. From then on anyone can install it from **Manage palette → Install**. If a later version doesn't show up there, submit it again.
