'use strict';
// Pages with instances (#461): what the runtime does with the list of a page (ui/src/lib/instances.js cleans it). Each
// instance is a page of its own with its own copy of every widget, so nothing else (protocol, per-page state, roles,
// history) knows about them.
const { bindTags } = require('./shared/instances');

/** The id a page or widget node has in the hub and in the browsers, for one instance. `~` is in no node id. */
const instanceKey = (nodeId, instance) => `${nodeId}~${instance}`;
/** The node behind an id of the hub. */
const nodeOf = (id) => String(id).split('~')[0];

/** The config of a widget node for one instance: its id, and the full names of what it binds with `~/`. */
const configFor = (config, { id, prefix }) => ({ ...bindTags(config, prefix), id: instanceKey(config.id, id) });

module.exports = { instanceKey, nodeOf, configFor };
