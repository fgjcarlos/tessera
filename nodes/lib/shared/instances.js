'use strict';
// Generated from ui/src/lib/instances.js by ui/scripts/build-shared.mjs: do not edit.

// Pages with instances (#461): one page for many identical machines. The page has a list of `{ id, name, prefix }`; the
// runtime makes one page of each (nodes/lib/hub.js). Shared with the runtime and the Node-RED dialog (build-shared.mjs).
//
// `id` is what the address (`#/tank/tank-1`), `msg.instance` and the stored state know the instance by: a new name does
// not change it.

const MAX_INSTANCES = 50; // per page: each one adds its widgets to what a browser gets when it connects
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The id a name gives: `Tank nº 1` → `tank-n-1`; '' when nothing of it can be used. */
const instanceId = (name) =>
  String(name ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');

/**
 * The `instances` of a page's config → `{ instances: [{ id, name, prefix }], dropped: [reason] }`. Never throws. A row
 * without an id takes the one of its name; the first of two with the same id stays.
 */
function cleanInstances(raw) {
  const instances = [];
  const dropped = [];
  (Array.isArray(raw) ? raw : []).forEach((r, i) => {
    const row = r && typeof r === 'object' ? r : {};
    const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, 200) : '');
    const given = text(row.id);
    const id = given || instanceId(row.name);
    if (!ID.test(id)) dropped.push(`row ${i + 1} has no valid id`);
    else if (instances.some((o) => o.id === id)) dropped.push(`row ${i + 1} repeats the id ${id}`);
    else if (instances.length >= MAX_INSTANCES) dropped.push(`row ${i + 1} is over the limit of ${MAX_INSTANCES}`);
    else instances.push({ id, name: text(row.name) || id, prefix: text(row.prefix).replace(/\/+$/, '') });
  });
  return { instances, dropped };
}

/** `~/Oxygen` → `RAS1/T101/Oxygen`; `~/` alone is the prefix; anything else stays as it is. */
const fullTag = (v, prefix) => {
  if (typeof v !== 'string') return v;
  const name = v.trim();
  return name.startsWith('~/') ? [prefix, name.slice(2)].filter(Boolean).join('/') : v;
};

/** The other way round: `RAS1/T101/Oxygen` → `~/Oxygen`. A name that is not under the prefix stays as it is. */
const shortTag = (name, prefix) =>
  prefix && (name === prefix || name.startsWith(`${prefix}/`)) ? `~/${name.slice(prefix.length + 1)}` : name;

/** The keys of a widget's config that name tags (a synoptic's are in its diagram). */
const BINDS = ['tag', 'tags', 'stateTag', 'prefix', 'topic', 'diagram'];

/** A config, or props, of a widget with the full names of what it binds with `~/`, for the instance with this prefix. */
function bindTags(o, prefix) {
  const named = (v) => {
    if (Array.isArray(v)) return v.map((x) => fullTag(x, prefix));
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fullTag(x, prefix)]));
    return fullTag(v, prefix);
  };
  // the tags of a synoptic's diagram: `tag` in its bindings and commands and `stateTag` in these, at any depth
  const drawn = (v) => {
    if (Array.isArray(v)) return v.map(drawn);
    if (!v || typeof v !== 'object') return v;
    const isTag = (k, x) => (k === 'tag' || k === 'stateTag') && typeof x === 'string'; // else: a part called so
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, isTag(k, x) ? fullTag(x, prefix) : drawn(x)]));
  };
  const out = { ...o };
  for (const k of BINDS) if (k in out) out[k] = k === 'diagram' ? drawn(out[k]) : named(out[k]);
  return out;
}

module.exports = {
  MAX_INSTANCES,
  instanceId,
  cleanInstances,
  fullTag,
  shortTag,
  BINDS,
  bindTags,
};
