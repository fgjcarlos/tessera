# create-tessera-widget

Starts a widget package for [Tessera](https://fgjcarlos.github.io/tessera/), the Node-RED dashboard.

```bash
npm create tessera-widget@latest my-widget
```

It asks for the label, icon and category, and writes a package that works from the first minute: the node, its dialog and help, the browser part, an example flow, a test and a README with the steps to publish it. Then:

```bash
cd node-red-tessera-my-widget
npm install
npm run dev     # a Node-RED only for this widget: http://127.0.0.1:1888
```

Without questions:

```bash
npm create tessera-widget@latest @acme/tank -- --label "Tank" --icon cylinder --category hmi --svelte --yes
```

`--svelte` writes the browser part in Svelte and TypeScript, built with Vite. Without it, it is plain JavaScript with no build.

The guide: [Write a widget package](https://fgjcarlos.github.io/tessera/guides/widget-package/). A published package with this layout: [`@fgjcarlos/node-red-tessera-knob`](https://github.com/fgjcarlos/tessera/tree/main/extensions/knob).
