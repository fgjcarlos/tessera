// Restore a dashboard version (#109, S3): the exact diff between a saved snapshot and the nodes the editor has now.
// Pure (no DOM, no RED): the editor (nodes/tessera.html, inline copy built by ui/scripts/build-shared.mjs) applies
// the plan as one undoable edit; the tests run this same file.

// Never copied back onto an existing node: identity, position (not dashboard content) and wires (restore never
// rewires: nodes outside the dashboard stay as they are).
const KEEP = ['id', 'type', 'x', 'y', 'z', 'g', 'wires'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (v) => JSON.parse(JSON.stringify(v));

/**
 * The diff to go back to `snapshot` (the nodes of one dashboard as stored: base, pages, widgets) from `current`
 * (every node of the editor, config nodes included).
 * - `isWidget(type)`: is it a Tessera widget type; `installed(type)`: does the editor have that node type.
 * - `tabs`: ids of the flow tabs that exist; `fallbackTab`: where a widget whose tab is gone is recreated.
 * Returns { rejected: reason } when the restore must not start (nothing is half applied), else
 * { update: [{ id, set }], recreate: [node], remove: [id], moved }: `set` holds only the keys that differ,
 * `recreate` is in the order base, pages, widgets (unwired, with a tab that exists), `moved` counts the widgets
 * put on `fallbackTab`, `remove` lists the dashboard nodes that are not in the snapshot, widgets first.
 */
export function planRestore({ appId, snapshot, current, isWidget, installed, tabs, fallbackTab }) {
  const refuse = (rejected) => ({ rejected });
  if (!Array.isArray(snapshot) || !snapshot.every((n) => n && typeof n.id === 'string' && typeof n.type === 'string'))
    return refuse('the version is damaged');
  const ids = new Set(snapshot.map((n) => n.id));
  if (ids.size !== snapshot.length) return refuse('the version is damaged');

  const missing = [...new Set(snapshot.map((n) => n.type).filter((t) => !installed(t)))];
  if (missing.length)
    return refuse(`this version uses node types that are not installed (${missing.join(', ')}): nothing was restored`);

  const bases = snapshot.filter((n) => n.type === 'tessera-base');
  if (bases.length !== 1 || bases[0].id !== appId) return refuse('this version is not of this dashboard');
  const pages = snapshot.filter((n) => n.type === 'tessera-page');
  const widgets = snapshot.filter((n) => n.type !== 'tessera-base' && n.type !== 'tessera-page');
  const pageIds = new Set(pages.map((p) => p.id));
  if (pages.some((p) => p.base !== appId) || widgets.some((w) => !isWidget(w.type) || !pageIds.has(w.page)))
    return refuse('the version is damaged');

  const byId = new Map(current.map((n) => [n.id, n]));
  const clash = snapshot.find((n) => byId.has(n.id) && byId.get(n.id).type !== n.type);
  if (clash) return refuse(`node ${clash.id} is now a ${byId.get(clash.id).type}, not a ${clash.type}`);

  const update = [];
  const recreate = [];
  let moved = 0;
  for (const s of [...bases, ...pages, ...widgets]) {
    const now = byId.get(s.id);
    if (now) {
      const set = {};
      for (const k of Object.keys(s)) if (!KEEP.includes(k) && !same(now[k], s[k])) set[k] = clone(s[k]);
      if (Object.keys(set).length) update.push({ id: s.id, set });
      continue;
    }
    const node = clone(s);
    delete node.wires;
    delete node.g; // shortcut: a recreated widget is not put back in its Node-RED group, upgrade if that bites
    if (widgets.includes(s) && !tabs.includes(s.z)) {
      if (!fallbackTab) return refuse('there is no flow tab to put the recreated widgets on: add one and try again');
      node.z = fallbackTab;
      moved++;
    }
    recreate.push(node);
  }

  // The dashboard now: its pages, and the widgets on those pages. Whatever is not in the snapshot was added later.
  const nowPages = current.filter((n) => n.type === 'tessera-page' && n.base === appId);
  const nowPageIds = new Set(nowPages.map((p) => p.id));
  const nowWidgets = current.filter(
    (n) => n.type !== 'tessera-base' && n.type !== 'tessera-page' && isWidget(n.type) && nowPageIds.has(n.page),
  );
  const remove = [...nowWidgets, ...nowPages].map((n) => n.id).filter((id) => !ids.has(id));
  return { update, recreate, remove, moved };
}
