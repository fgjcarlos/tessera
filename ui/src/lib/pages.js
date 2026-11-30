// Duplicate page (#92): pure naming and ordering, shared by the builder and its tests.
// The editor sidebar's duplicate (nodes/tessera.html) follows the same `-copy` scheme.

/** `<path>-copy`, then `<path>-copy-2`, `-copy-3`… until it is not in `taken`. */
export function copyPath(path, taken) {
  const stem = `${path || 'page'}-copy`;
  let p = stem;
  for (let n = 2; taken.includes(p); n++) p = `${stem}-${n}`;
  return p;
}

/** `order` of every page (ids in nav order) with `newId` right after `id` (last when `id` is unknown). */
export function orderAfter(ids, id, newId) {
  const out = ids.slice();
  const i = out.indexOf(id);
  out.splice(i < 0 ? out.length : i + 1, 0, newId);
  return Object.fromEntries(out.map((x, k) => [x, k]));
}
