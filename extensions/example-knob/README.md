# Example Tessera widget package: a knob

A complete [extension package](https://fgjcarlos.github.io/tessera/guides/widget-package/) for Tessera: a Node-RED module that adds its own widget type to the dashboard and to the builder palette.

- `knob.js`: the node's runtime, `defineWidget()` from `@fgjcarlos/node-red-tessera`.
- `knob.html`: the node's editor definition, with `tessera: true`.
- `client/knob.js`: the browser module, `export default function mount(el, ctx)`.

Try it: copy this folder into the `node_modules` folder of your Node-RED user directory (`~/.node-red`), next to `@fgjcarlos/node-red-tessera`, restart Node-RED, and the *knob* node appears in the palette and in the builder under **Extensions**.
