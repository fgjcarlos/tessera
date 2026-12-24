# __pkg__

__label__: a widget for [Tessera](https://fgjcarlos.github.io/tessera/), the Node-RED dashboard. A number with buttons to change it.

## Install

In your Node-RED user directory (usually `~/.node-red`), with `@fgjcarlos/node-red-tessera` installed:

```bash
npm install __pkg__
```

Restart Node-RED. The node is in the editor's palette, and the widget in the visual builder. There is an example in **Menu → Import → Examples**.

| Input | Output |
|---|---|
| `msg.payload`: the number to show | `msg.payload`: the number after a button is pressed |

## Develop

```bash
npm install
npm run dev     # a Node-RED only for this widget: http://127.0.0.1:1888
npm test
```

`npm run dev` starts Node-RED again when you save a file; reload the browser to see the change. What you deploy there stays in `.node-red/`, which is not published: delete that folder to start over.

- `__name__.js`: the runtime (Node.js), with `defineWidget()`.
- `__name__.html`: the node in the Node-RED editor: its properties, dialog and help.
- The browser part: `src/` if you chose Svelte (`npm run build` writes `client/__name__.js`), or `client/__name__.js` itself.
- `examples/`: the flows shown in *Import → Examples*. The Flow Library asks for at least one.

The guide has every option: [Write a widget package](https://fgjcarlos.github.io/tessera/guides/widget-package/). For a finished package to compare with, see [the knob](https://github.com/fgjcarlos/tessera/tree/main/extensions/knob).

## Publish

1. In `package.json`, set `author`, `repository` and `license` (it says MIT: add a `LICENSE` file too).
2. `npm pack --dry-run` lists what is published. Then `npm publish --access public`.
3. Add it to the [Node-RED Flow Library](https://flows.nodered.org/add/node), signed in. After that it appears in **Manage palette → Install**. Submit it again for each new version if the library doesn't pick it up.
