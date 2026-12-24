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
const { registerHistoryStore, AGGS } = require('./history-store');
const { paperAccent } = require('./brand');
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
    /**
     * The recorded samples of `tags` (names) between `from` and `to` (ms), for a node that needs the tag history (#315):
     * `{ tags: { name: [[ts, value, quality]] }, before, unknown, truncated, reduced }`. `points`: rows per tag at most
     * (3 to 1000, the default); `agg`: how more samples are reduced (`minmax`, `avg`, `min`, `max`; default: the history
     * node's). `before`: with `before: true`, `{ name: [ts, value, quality] }`, the last sample older than `from`.
     * `unknown`: the tags no history node records; `reduced` and `truncated`: the ones with more samples than the rows given.
     */
    async readHistory({ tags, from, to, points = t.HISTORY_MAX_POINTS, agg, before = false }) {
      if (!Array.isArray(tags) || tags.some((n) => typeof n !== 'string' || !n))
        throw new TypeError('[tessera] readHistory: tags must be a list of names');
      if (!Number.isFinite(from) || !Number.isFinite(to) || from > to)
        throw new TypeError('[tessera] readHistory: from and to must be times in ms, in order');
      if (agg !== undefined && !AGGS.includes(agg))
        throw new TypeError(`[tessera] readHistory: agg must be one of ${AGGS.join(', ')}`);
      const names = [...new Set(tags)];
      const known = names.filter((n) => t.historyOf(n));
      const max = Math.min(t.HISTORY_MAX_POINTS, Math.max(3, Math.trunc(Number(points)) || t.HISTORY_MAX_POINTS));
      const r = await t.readHistory(known, { from, to, points: max, agg, before });
      return { ...r, before: r.before ?? {}, unknown: names.filter((n) => !known.includes(n)) };
    },
    /**
     * What a node needs to look like the dashboard (#315): `{ title, path, lang, accent, logo }` of a `tessera-base` node
     * by id (the first dashboard without one), or null. `accent`: #rrggbb, legible on white; `lang`: '' = each browser's;
     * `logo`: the URL of the light theme's logo as configured, '' when there is none.
     */
    dashboard(id) {
      const e = id ? t.hub.apps.get(id) : t.hub.first();
      const app = e && (t.hub.served(e.app.path) ?? e).app; // two bases on a path: the settings of the first apply
      if (!app) return null;
      const { title, path, lang, logo = '' } = app;
      return { title, path, lang, accent: paperAccent(app.accent), logo };
    },
    num: t.num,
    toBool: t.toBool,
    pick: t.pick,
  };
};
