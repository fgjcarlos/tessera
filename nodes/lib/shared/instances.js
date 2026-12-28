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

module.exports = {
  MAX_INSTANCES,
  instanceId,
  cleanInstances,
};
