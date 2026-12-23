# node-red-tessera-example-templates

An example of a **template package** for [Tessera](https://github.com/fgjcarlos/tessera): a page (*Pump station*) and a block (*Speed setpoint*) that appear in the visual builder, under **Page templates**. Copy this folder to start your own.

- `templates.js` registers the `templates` folder. It is a Node-RED plugin (`node-red.plugins` in `package.json`).
- `templates/<name>.template.json` is what **Export JSON** gives in the builder.
- `templates/<name>.json` is its manifest: name, description, screenshot and the packages it needs.

*Speed setpoint* uses the widget of [`@fgjcarlos/node-red-tessera-knob`](../knob): without that package, the builder shows the template disabled and says what to install.

The guide: <https://fgjcarlos.github.io/tessera/guides/template-package/>
