# @fgjcarlos/node-red-tessera-knob

A rotary knob to set a value on a [Tessera](https://fgjcarlos.github.io/tessera/) dashboard, for Node-RED. Drag it, or use the arrow keys.

![The knob on a Tessera dashboard, at 64 %](https://raw.githubusercontent.com/fgjcarlos/tessera/main/extensions/knob/knob.png)

## Install

From **Manage palette → Install** in Node-RED, search for `node-red-tessera-knob`. Or in your Node-RED user directory (usually `~/.node-red`), and restart Node-RED:

```bash
npm install @fgjcarlos/node-red-tessera-knob
```

It needs [`@fgjcarlos/node-red-tessera`](https://www.npmjs.com/package/@fgjcarlos/node-red-tessera) 0.15 or later. The *knob* node is in the editor's palette, and the widget in the visual builder, under **Controls**. There is an example in **Menu → Import → Examples**.

| Input | Output |
|---|---|
| `msg.payload`: the number to show | `msg.payload`: the number the operator set |

| Property | Default | |
|---|---|---|
| Label, Icon, Unit | | The header of the tile and the text under the value |
| Range | 0 to 100, step 1 | What the knob can be turned to |
| Tag | | Shows the value of a [tag](https://fgjcarlos.github.io/tessera/guides/tags/) with no wire |

## Make your own

This is the reference package of the guide [Write a widget package](https://fgjcarlos.github.io/tessera/guides/widget-package/). Yours starts with `npm create tessera-widget@latest`, which writes these same files:

- `knob.js`: the runtime, with `defineWidget()`.
- `knob.html`: the node in the Node-RED editor.
- `client/knob.js`: the browser part, plain JavaScript with no build.
- `examples/`, `test/` and `dev.js`: `npm test`, and `npm run dev` for a Node-RED only for this widget.
