// #196: the builder toolbar's responsive ladder, as data and pure functions.
//
// The bar groups its actions and collapses along fixed, cumulative rungs R0 (everything) → R10
// (Undo, Redo, Apply & deploy, More). A rung is chosen by the room the bar actually has, measured by
// a hidden sizer row (one element per chunk) — not by the viewport width, because the palette and
// the inspector shift the bar at ≥1024 px. The menu is composed from the same rung, so what leaves
// the bar is always reachable in it.

export const PAD = 6; // .toolbar padding, per side
export const BORDER = 2; // .toolbar border (1px each side)
export const GAP = 4; // .toolbar gap between two chunks

/** 'R7' → 7. */
export const rungIndex = (rung) => Number(String(rung).slice(1));

/**
 * The chunks of the bar, in DOM order, at a rung. Every id is one element of the sizer row
 * (`[data-chunk]`), so measuring them is enough to size a rung the bar is not showing.
 * `state.selection` is the number of selected widgets, `state.pages` the number of pages.
 */
export function barChunks(rung, state = {}) {
  const r = rungIndex(rung);
  const { selection = 0, pages = 0 } = state;
  const chunks = [];
  if (r < 10) chunks.push(r >= 6 ? 'page-narrow' : 'page');
  if (r < 8) chunks.push('pages');
  if (r < 8) chunks.push(r >= 1 ? 'settings-icon' : 'settings');
  // Version history is one icon wide and a spec of its own drives it from the bar, so it demotes with
  // the phone bar (R10) instead of with Pages and Settings.
  if (r < 10) chunks.push(r >= 1 ? 'versions-icon' : 'versions');
  if (r < 4) chunks.push('device');
  else if (r < 7) chunks.push('device-compact');
  if (r < 5) chunks.push('data');
  if (selection && r < 9) {
    chunks.push('sep', 'sel-info', 'sel-dup');
    if (r < 3 && pages > 1) chunks.push('sel-move');
    chunks.push('sel-del');
  }
  if (chunks.length) chunks.push('sep'); // a divider only when something is on its left
  chunks.push('undo', 'redo');
  if (r < 2) chunks.push('count');
  if (r < 10) chunks.push('apply');
  chunks.push('andeploy');
  if (r < 1) chunks.push('view');
  else if (r < 2) chunks.push('view-icon');
  if (r < 2) chunks.push('help');
  chunks.push('more');
  return chunks;
}

/** Width of a bar made of `chunks` from the measured chunk widths; Infinity while one is unmeasured. */
export function barWidth(chunks, measured) {
  let sum = 0;
  for (const id of chunks) {
    const w = measured?.[id];
    if (!(w >= 0)) return Infinity;
    sum += w;
  }
  return PAD * 2 + BORDER + sum + GAP * Math.max(0, chunks.length - 1);
}

/** The shallowest rung whose bar fits `available`; R10 is the floor (the phone bar always fits). */
export function pickProfile(available, measured, state = {}) {
  for (let r = 0; r <= 10; r++) {
    const rung = `R${r}`;
    if (barWidth(barChunks(rung, state), measured) <= available) return rung;
  }
  return 'R10';
}

/**
 * The More menu at a rung: residents (Revert, pages, help, shortcuts) plus what the rung demoted
 * from the bar. Items carry ids the toolbar maps to actions; nothing here touches the layout state,
 * so the composition is unit-tested without a browser.
 *
 * state: { count, summary, canApply, selection, pages, page, device, landscape, devices, sample, canSettings, align }
 *   align: [{ group, index, label, disabled }] — sent by the toolbar only when the align row is collapsed.
 */
export function overflowSections(rung, state = {}) {
  const r = rungIndex(rung);
  const {
    count = 0,
    summary = 'No changes',
    canApply = true,
    selection = 0,
    pages = [],
    page = null,
    device = 'desktop',
    landscape = false,
    devices = [],
    sample = false,
    canSettings = true,
    align = [],
  } = state;
  const sections = [];

  // Changes: Revert lives here at every width (rare and destructive with no confirmation: it must
  // not be one misclick away from Undo); the count joins it while it is off the bar, Apply at R10.
  const changes = [];
  if (r >= 2) changes.push({ type: 'info', id: 'count', text: summary });
  changes.push({ id: 'revert', label: 'Revert unapplied changes', disabled: !count });
  if (r >= 10) changes.push({ id: 'apply', label: 'Apply', disabled: !count || !canApply });
  sections.push({ id: 'changes', label: 'Changes', items: changes });

  // Selection: the group is in the bar up to R8, but Move-to leaves it at R3 — so the section appears
  // from R3 with whatever the bar no longer shows.
  if (selection) {
    const items = [];
    if (r >= 9) {
      items.push({ type: 'info', id: 'selection', text: `${selection} selected` });
      items.push({ id: 'duplicate', label: 'Duplicate', keys: 'Control+D' });
    }
    if (r >= 3) {
      const others = pages.filter((p) => p.id !== page?.id);
      if (others.length) {
        items.push({
          id: 'move',
          label: 'Move to page',
          sub: others.map((p) => ({ id: 'move-page', pageId: p.id, label: p.title })),
        });
      }
    }
    if (r >= 9) items.push({ id: 'delete', label: 'Delete', keys: 'Delete', danger: true });
    if (items.length) sections.push({ id: 'selection', label: 'Selection', items });
  }

  // Pages: the page select demotes at R10; managing pages (the Pages panel) is always here.
  if (r >= 10 && pages.length > 1) {
    sections.push({
      id: 'page',
      label: 'Page',
      items: pages.map((p) => ({
        id: 'goto-page',
        path: p.path,
        label: p.title,
        radio: true,
        checked: p.id === page?.id,
      })),
    });
  }
  sections.push({ id: 'pages', label: 'Pages', items: [{ id: 'open-pages', label: 'Manage pages…' }] });

  // Preview: a resident section. The bar keeps the device picker while it fits (R0–R6) and Live/Sample
  // until R5, but the rung also depends on the selection and the device, so the menu is the stable way
  // to reach the previews: the quick radios, the device list, rotate and Live/Sample are always here.
  const preview = devices
    .filter((d) => d.quick)
    .map((d) => ({ id: 'set-device', device: d.id, label: d.label, radio: true, checked: device === d.id }));
  const listed = devices.filter((d) => !d.quick);
  if (listed.length) {
    preview.push({
      id: 'devices',
      label: 'Devices',
      sub: listed.map((d) => ({ id: 'set-device', device: d.id, label: d.label, checked: device === d.id })),
    });
  }
  preview.push({
    id: 'rotate',
    label: landscape ? 'Rotate to portrait' : 'Rotate to landscape',
    disabled: device === 'desktop',
  });
  preview.push(
    { id: 'set-sample', on: false, label: 'Live', radio: true, checked: !sample },
    { id: 'set-sample', on: true, label: 'Sample', radio: true, checked: sample },
  );
  sections.push({ id: 'preview', label: 'Preview', items: preview });

  // Panels: Settings demotes at R8, Version history at R10 (it is a single icon and stays reachable in
  // the bar longer). Pages has its own section above.
  if (r >= 8) {
    const items = [{ id: 'open-settings', label: 'Dashboard settings…', disabled: !canSettings }];
    if (r >= 10) items.push({ id: 'open-versions', label: 'Version history…' });
    sections.push({ id: 'panels', label: 'Panels', items });
  }

  // Help: the live link and the shortcut list demote at R2.
  if (r >= 2) {
    sections.push({ id: 'dashboard', label: 'Dashboard', items: [{ id: 'view', label: 'View live dashboard' }] });
    sections.push({ id: 'help', label: 'Help', items: [{ id: 'help', label: 'Keyboard shortcuts…' }] });
  }

  // Align and distribute: the row above the bar when it fits, this section when it does not.
  if (align.length) {
    sections.push({
      id: 'align',
      label: 'Align and distribute',
      items: align.map((a) => ({
        id: 'arrange',
        group: a.group,
        index: a.index,
        label: a.label,
        disabled: a.disabled,
      })),
    });
  }
  return sections;
}
