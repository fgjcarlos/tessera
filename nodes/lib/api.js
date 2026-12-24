'use strict';
// The public API for extension packages (#69): Node-RED modules that add their
// own widget types to Tessera.
//
//   // my-package/knob.js (a Node-RED node file)
//   module.exports = function (RED) {
//     const tessera = require('@fgjcarlos/node-red-tessera')(RED);
//     tessera.defineWidget('acme-knob', {
//       client: require.resolve('./client/knob.js'), // browser ES module: export default function mount(el, ctx)
//       catalog: { label: 'Knob', icon: 'circle-gauge', size: [3, 2], props: { label: 'Knob' }, sample: { value: 40 } },
//       props: (config) => ({ label: config.label || '' }),
//       initial: () => null,
//       input(msg, w) { w.setState({ value: msg.payload }, msg); },
//       event(ev, value, w, clientId) { if (ev === 'change') w.emit(value, clientId); },
//     });
//   };
//
// The guide: https://fgjcarlos.github.io/tessera/guides/widget-package/

const tessera = require('./hub');
const { registerHistoryStore } = require('./history-store');
const { version } = require('../../package.json');

module.exports = function api(RED) {
  const t = tessera(RED);
  return {
    version,
    /**
     * Defines a widget node type. Same spec as the built-in widgets, plus:
     * client (required): absolute path of the browser module; its folder is served.
     * catalog: the builder palette entry (label, icon, category, size, props, sample, fields…).
     */
    defineWidget(type, spec) {
      if (!spec || !spec.client) throw new Error(`[tessera] ${type}: spec.client (the browser module) is required`);
      return t.defineWidget(type, { props: () => ({}), ...spec });
    },
    /**
     * Registers a folder of symbols for synoptics (#112): `<name>.svg` + `<name>.json` pairs, cited in diagrams as
     * `<id>/<name>`. `id`: lowercase letters, digits and dashes, not `core`. Each manifest is validated and each SVG
     * sanitised at registration; what fails is skipped with a log warning.
     */
    defineSymbolPack(id, spec) {
      return t.defineSymbolPack(id, spec);
    },
    /**
     * Registers a folder of page templates and blocks for the builder (#312): `<name>.json` (manifest) +
     * `<name>.template.json` (what the builder exports) and an optional picture. `id`: lowercase letters, digits and
     * dashes. What is not valid is skipped with a log warning.
     */
    defineTemplatePack(id, spec) {
      return t.defineTemplatePack(id, spec);
    },
    /**
     * Registers a store for the tag history (#266, `tessera-history`'s Store field). `factory(options)` returns
     * `{ write(samples), query(tag, from, to, points), last?(tag, before), prune?(before) }`: the interface is in nodes/lib/history-store.js.
     * `name`: lowercase letters, digits and dashes; `built-in` is the store that ships with the package.
     */
    registerHistoryStore(name, factory) {
      return registerHistoryStore(name, factory);
    },
    num: t.num,
    toBool: t.toBool,
    pick: t.pick,
  };
};
