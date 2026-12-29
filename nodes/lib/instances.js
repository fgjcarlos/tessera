'use strict';
// Pages with instances (#461): what the runtime does with the list of a page (ui/src/lib/instances.js cleans it). Each
// instance is a page of its own with its own copy of every widget, so nothing else (protocol, per-page state, roles,
// history) knows about them.

/** The id a page or widget node has in the hub and in the browsers, for one instance. `~` is in no node id. */
const instanceKey = (nodeId, instance) => `${nodeId}~${instance}`;
/** The node behind an id of the hub. */
const nodeOf = (id) => String(id).split('~')[0];

/** `~/Oxygen` → `RAS1/T101/Oxygen`; `~/` alone is the prefix; anything else stays as it is. */
const full = (v, prefix) => {
  if (typeof v !== 'string') return v;
  const name = v.trim();
  return name.startsWith('~/') ? [prefix, name.slice(2)].filter(Boolean).join('/') : v;
};
const mapped = (v, prefix) => {
  if (Array.isArray(v)) return v.map((x) => full(x, prefix));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, full(x, prefix)]));
  return full(v, prefix);
};
// the tags of a synoptic's diagram: `tag` in its bindings and commands, at any depth
const diagram = (v, prefix) => {
  if (Array.isArray(v)) return v.map((x) => diagram(x, prefix));
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'tag' ? full(x, prefix) : diagram(x, prefix)]));
};

/** The config of a widget node for one instance: its id, and the full names of what it binds with `~/`. */
function configFor(config, { id, prefix }) {
  const out = { ...config, id: instanceKey(config.id, id) };
  for (const k of ['tag', 'tags', 'prefix', 'topic']) if (k in config) out[k] = mapped(config[k], prefix);
  if (config.diagram && typeof config.diagram === 'object') out.diagram = diagram(config.diagram, prefix);
  return out;
}

module.exports = { instanceKey, nodeOf, full, configFor };
