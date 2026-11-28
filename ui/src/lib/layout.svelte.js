// Visual layout editor state. Active when the dashboard is opened with
// `?edit` (the Node-RED editor's Tessera sidebar does that). Geometry edits
// live in a local draft; "Apply" sends them to the editor window that opened
// us, where they become normal, undoable node edits.

import { ui } from './store.svelte.js';

const KEYS = ['width', 'height', 'order', 'region'];
const hasWindow = typeof window !== 'undefined';

export const layout = $state({
  active: hasWindow && new URLSearchParams(location.search).has('edit'),
  linked: false, // the Node-RED editor answered our hello
  baseline: {}, // id -> geometry as the editor currently has it
  draft: {}, // id -> geometry being edited
  history: [], // previous drafts, for undo
  dragging: null, // id being moved or resized
  notice: '',
});

/** Geometry a widget should render with (draft in edit mode, deployed otherwise). */
export function geom(w) {
  const d = layout.active ? layout.draft[w.id] : null;
  return {
    width: d?.width ?? w.width,
    height: d?.height ?? w.height,
    order: d?.order ?? w.order,
    region: d?.region ?? w.region ?? 'main',
  };
}

function pick(g) {
  return { width: g.width, height: g.height, order: g.order, region: g.region ?? 'main' };
}

function snapshot() {
  return JSON.parse(JSON.stringify(layout.draft));
}

/** Seed draft/baseline from deployed widgets (and editor values when linked). */
export function syncFromWidgets() {
  for (const w of Object.values(ui.widgets)) {
    if (!layout.baseline[w.id]) layout.baseline[w.id] = pick(w);
    if (!layout.draft[w.id]) layout.draft[w.id] = { ...layout.baseline[w.id] };
  }
}

/** Start a gesture: remember the draft so it can be undone as one step. */
export function begin(id) {
  layout.history.push(snapshot());
  if (layout.history.length > 100) layout.history.shift();
  layout.dragging = id;
}

export function end() {
  layout.dragging = null;
  // drop a no-op history entry
  const last = layout.history.at(-1);
  if (last && JSON.stringify(last) === JSON.stringify(layout.draft)) layout.history.pop();
}

export function set(id, patch) {
  layout.draft[id] = { ...layout.draft[id], ...patch };
}

/** Rewrite `order` for a page so it follows `ids` (all regions, in display order). */
export function reorder(ids) {
  ids.forEach((id, i) => {
    if (layout.draft[id].order !== i) layout.draft[id].order = i;
  });
}

export function undo() {
  const prev = layout.history.pop();
  if (prev) layout.draft = prev;
}

export function revert() {
  layout.history.push(snapshot());
  layout.draft = JSON.parse(JSON.stringify(layout.baseline));
}

/** Widgets whose draft differs from what the editor has. */
export function changes() {
  const out = {};
  for (const [id, d] of Object.entries(layout.draft)) {
    const b = layout.baseline[id];
    if (!b) continue;
    const diff = {};
    for (const k of KEYS) if (d[k] !== b[k]) diff[k] = d[k];
    if (Object.keys(diff).length) out[id] = diff;
  }
  return out;
}

// ------------------------------------------------------------ editor link
const editor = hasWindow ? window.opener : null;

function post(msg) {
  try {
    editor?.postMessage({ source: 'tessera', ...msg }, location.origin);
  } catch {
    layout.linked = false;
  }
}

export function apply(deploy = false) {
  const c = changes();
  if (!Object.keys(c).length || !layout.linked) return;
  post({ type: 'apply', changes: c, deploy });
}

if (layout.active && hasWindow) {
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.source !== 'tessera' || e.origin !== location.origin || e.source !== editor) return;
    if (m.type === 'state') {
      // The editor may hold undeployed layout edits: start from those.
      layout.linked = true;
      for (const [id, g] of Object.entries(m.widgets)) {
        layout.baseline[id] = pick(g);
        layout.draft[id] = pick(g);
      }
      layout.history = [];
    }
    if (m.type === 'applied') {
      layout.baseline = JSON.parse(JSON.stringify(layout.draft));
      layout.notice = m.deployed
        ? 'Applied and deploying…'
        : `Applied to Node-RED (${m.count} widget${m.count === 1 ? '' : 's'}). Deploy to publish.`;
      setTimeout(() => (layout.notice = ''), 4000);
    }
  });
  post({ type: 'hello' });

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    }
  });
}
