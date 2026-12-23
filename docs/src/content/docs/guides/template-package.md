---
title: Share page templates
description: Publish pages and blocks of the visual builder as an npm package, with a screenshot and the widgets they need.
---

A [reusable template](/tessera/builder/#reusable-templates) is saved in one dashboard. To use it in other installations, or give it to anyone, put it in a **template package**: a small Node-RED module. Once installed, its pages and blocks are in the palette of the [visual builder](/tessera/builder/), under **Page templates**, in every dashboard of that Node-RED.

The repository has a complete one to copy, [`extensions/example-templates`](https://github.com/fgjcarlos/tessera/tree/main/extensions/example-templates). Template packages need Tessera 0.16 or later.

## The package

```
node-red-tessera-acme-templates/
├── package.json
├── templates.js
└── templates/
    ├── pump-station.template.json   what the builder exports
    ├── pump-station.json            its manifest
    └── pump-station.jpg             its screenshot
```

`package.json` declares a Node-RED **plugin**, so nothing is added to the editor's node palette:

```json
{
  "name": "node-red-tessera-acme-templates",
  "version": "1.0.0",
  "keywords": ["node-red", "tessera", "tessera-templates"],
  "node-red": { "version": ">=4.0.0", "plugins": { "acme-templates": "templates.js" } },
  "peerDependencies": { "@fgjcarlos/node-red-tessera": ">=0.16.0" }
}
```

`templates.js` registers the folder:

```js
const path = require('path');

module.exports = function (RED) {
  const tessera = require('@fgjcarlos/node-red-tessera')(RED);
  tessera.defineTemplatePack('acme', { dir: path.join(__dirname, 'templates') });
};
```

The id (`acme`) is shown next to each template. It uses lowercase letters, digits and dashes, and must be yours alone: a second pack with the same id replaces the first. A [widget package](/tessera/guides/widget-package/) can call `defineTemplatePack` too, to ship pages made with its own widgets.

## Add a template

1. In the builder, save the page or the selection as a template (**Pages → Save page** or **Save selection**).
2. Press **Export JSON** and save the text, as it is, as `templates/<name>.template.json`. The name uses lowercase letters, digits and dashes.
3. Write its manifest, `templates/<name>.json`:

```json
{
  "name": "Pump station",
  "description": "State, level and flow of a pump station, with its commands and alarms",
  "screenshot": "pump-station.jpg",
  "requires": { "acme-dial": "node-red-acme-dial" }
}
```

| Manifest | |
|---|---|
| `name` | **Required.** The name in the palette, and the title of the page it creates. Up to 80 characters. |
| `description` | One line under the name. Up to 200 characters. |
| `screenshot` | A `.webp`, `.png` or `.jpg` in the same folder, 512 KB at most. The palette shows it 16:10 and about 235 px wide, so 960 × 600 is plenty. |
| `requires` | Only for widgets of other packages: the npm package of each widget type. If one is not installed, the template is shown disabled and says what to install. |

Tessera's own widgets are not listed in `requires`: the builder reads them from the template. If their node set is disabled in *Manage palette*, the template is disabled too and names them.

An exported template has no wires, topics, media URLs or code of Template widgets. Everything else you typed in the widgets goes in it, such as labels and options: read the file before you publish it.

## Try it and publish it

Copy the folder into `node_modules` of your Node-RED user directory (`~/.node-red`), next to `@fgjcarlos/node-red-tessera`, restart Node-RED and open the builder. A template that is not valid is skipped, and the Node-RED log says why:

```
[tessera] template acme/pump-station skipped: missing file pump-station.jpg
```

Then publish it with `npm publish`. Others install it with `npm install node-red-tessera-acme-templates` in their Node-RED user directory, and restart Node-RED. Pages made from a template are normal pages: they stay if the package is removed.
