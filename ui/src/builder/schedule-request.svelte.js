// The schedule dialog's state (#296): open or not, the schedule being edited, the week the grid shows and the drafts.
// The `tessera-schedule` nodes come from the editor's state (`scheduleBase`, layout.svelte.js); an edit is a draft here
// until Apply sends it (applySchedules) as ONE undoable edit in the Node-RED editor. Builder chunk only.
import { untrack } from 'svelte';
import { layout } from '../lib/edit-state.svelte.js';
import { scheduleBase, applySchedules } from '../lib/layout.svelte.js';
import { clean, zoneOk } from '../lib/schedule.js';
import { weekStart } from '../lib/schedule-grid.js';
import { t } from '../lib/i18n.js';

const pad = (n) => String(n).padStart(2, '0');
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const clone = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** open; selected: id of the schedule shown; week: the Monday the grid shows; drafts: id -> edited copy. */
export const schedules = $state({ open: false, selected: '', week: weekStart(localToday()), drafts: {} });

/** What travels to the editor (and what a draft is compared by). */
const pick = (s) => ({
  id: s.id,
  name: String(s.name ?? ''),
  tag: String(s.tag ?? ''),
  tz: String(s.tz ?? '').trim(),
  slots: s.slots ?? [],
  exceptions: s.exceptions ?? [],
});
const baseOf = (id) => scheduleBase.items.find((s) => s.id === id);
const isNew = (id) => id.startsWith('new:');

/** The draft of a schedule, made on first use: every edit goes to it, never to the editor's copy. */
export function draftOf(id) {
  if (!schedules.drafts[id] && baseOf(id)) schedules.drafts[id] = clone(pick(baseOf(id)));
  return schedules.drafts[id];
}

/** Schedules to list: the editor's, then new ones, by name. */
export function scheduleList() {
  const made = Object.keys(schedules.drafts).filter(isNew);
  const all = [...scheduleBase.items.map((s) => s.id), ...made].map((id) => ({
    id,
    name: String(schedules.drafts[id]?.name ?? baseOf(id)?.name ?? ''),
  }));
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

export function select(id) {
  schedules.selected = id;
  draftOf(id);
}

export function createSchedule() {
  const id = `new:${Math.random().toString(36).slice(2, 10)}`;
  const n = scheduleList().length + 1;
  schedules.drafts[id] = { id, name: t('Schedule {n}', { n }), tag: '', tz: '', slots: [], exceptions: [] };
  schedules.selected = id;
  return id;
}

/** True when the draft differs from what the editor has (a new one always does). */
export const isChanged = (id) => {
  const d = schedules.drafts[id];
  return !!d && (isNew(id) || !baseOf(id) || !same(pick(d), pick(baseOf(id))));
};
export const changedIds = () => Object.keys(schedules.drafts).filter(isChanged);

/** Why a schedule can't be applied: the time zone and the runtime's own `clean()` errors (overlaps included). */
export function errorsOf(s) {
  const out = [];
  if (!zoneOk(String(s.tz ?? '').trim())) out.push(`"${s.tz}" is not a time zone: use an IANA name or leave it empty`);
  return [...out, ...clean({ slots: s.slots, exceptions: s.exceptions }).errors];
}
/** Schedules with edits that have errors: Apply waits for them. */
export const blockedIds = () => changedIds().filter((id) => errorsOf(schedules.drafts[id]).length);

/** Forget the edits of a schedule (a new one disappears). */
export function discard(id) {
  delete schedules.drafts[id];
  if (isNew(id)) schedules.selected = schedules.selected === id ? '' : schedules.selected;
  else if (schedules.selected === id) draftOf(id);
}

export function applyDrafts(deploy) {
  if (blockedIds().length) return false;
  return applySchedules(
    changedIds().map((id) => pick(schedules.drafts[id])),
    deploy,
  );
}

export function openSchedules() {
  schedules.open = true;
  if (!schedules.selected || !(baseOf(schedules.selected) || schedules.drafts[schedules.selected]))
    schedules.selected = scheduleBase.items[0]?.id ?? '';
  if (schedules.selected) draftOf(schedules.selected);
}
export function closeSchedules() {
  schedules.open = false;
  // viewed but not edited: let the next opening read the editor's copy again
  for (const id of Object.keys(schedules.drafts)) if (!isChanged(id)) delete schedules.drafts[id];
}

// The editor applied what was sent: drop the drafts it covered (unless edited again meanwhile, then they move to the
// real id), and follow a created schedule to its node id.
if (layout.active && typeof window !== 'undefined') {
  $effect.root(() => {
    $effect(() => {
      const r = scheduleBase.reply;
      if (!r) return;
      untrack(() => {
        for (const sent of r.sent) {
          const d = schedules.drafts[sent.id];
          const real = r.created[sent.id] ?? sent.id;
          if (d) {
            delete schedules.drafts[sent.id];
            if (!same(pick(d), pick(sent))) schedules.drafts[real] = { ...d, id: real }; // edited again meanwhile
          }
          if (schedules.selected === sent.id) schedules.selected = real;
        }
        if (schedules.selected) draftOf(schedules.selected);
      });
    });
  });
}
