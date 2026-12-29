// The instance of a page (#461) whose values the builder shows. The page is edited once for all of them: this only
// chooses the data on the canvas and what `~/` stands for in the lists of tags. Builder-local session state, like the
// Live / Sample toggle: not in the drafts, Apply or the undo history, and the first instance again after a reload.
import { ui, send } from '../lib/store.svelte.js';
import { layout } from '../lib/edit-state.svelte.js';

const picked = $state({}); // page id -> instance id

/** The instance shown of a page, `{ id, name, prefix }`: the first until another is picked; null on an ordinary page. */
export function instanceOf(page) {
  const all = page?.instances;
  return all?.length ? (all.find((i) => i.id === picked[page.id]) ?? all[0]) : null;
}

/** A page by its id, deployed or made in the builder. */
export const pageOf = (id) => ui.pages.find((p) => p.id === id) ?? layout.createdPages[id];

/** The page on the canvas (the rule App.svelte uses). */
export const pageShown = () =>
  [...ui.pages, ...Object.values(layout.createdPages)].find((p) => p.path === ui.route) ?? ui.pages[0];

const ask = (page, id) => send({ t: 'page', path: `${page.path}/${id}` });

export function pickInstance(page, id) {
  picked[page.id] = id;
  ask(page, id);
}

/** A new connection starts at the first instance: ask again for the ones picked. */
export function askAgain() {
  for (const [id, inst] of Object.entries(picked)) {
    const page = ui.pages.find((p) => p.id === id);
    if (page?.instances?.some((i) => i.id === inst)) ask(page, inst);
  }
}
