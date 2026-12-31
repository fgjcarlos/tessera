'use strict';
// Panel doctor (#305, odd/tasks/panel-doctor.md D4/D5): the runtime checks behind GET /tessera/doctor. Pure over the hub.

const { nodeOf } = require('./instances'); // #461: the editor opens nodes, not their instances

const SLOW_MS = 250; // p95 repaint lag above this is slow (D5)
const LAG_MAX = 60000;
const ENTRY_MAX = 200;

/** The diag a browser sent, or null when it is not a valid one: { lag: finite 0..60000, entry: string <= 200 chars }. */
function validDiag(m) {
  if (!m || typeof m.lag !== 'number' || !Number.isFinite(m.lag) || m.lag < 0 || m.lag > LAG_MAX) return null;
  if (typeof m.entry !== 'string' || m.entry.length > ENTRY_MAX) return null;
  return { lag: m.lag, entry: m.entry };
}

/** The findings of every dashboard, sorted by dashboard, check, then message. `entry`: the build `dist/` serves (undefined: unknown). */
function findings(hub, entry) {
  const out = [];
  const seen = new Set(); // every instance of a page (#461) finds the same about a tag they share: once is enough
  const add = (f) => {
    const found = { dashboard: null, widget: null, page: null, tag: null, browser: null, ...f };
    const key = JSON.stringify(found);
    if (!seen.has(key)) out.push(found);
    seen.add(key);
  };
  for (const [name, widgets] of hub.tagBindings) {
    const tag = hub.tags.get(name);
    if (tag && tag.seen && !tag.stale) continue; // the staleness rule of health.js
    const never = !tag || !tag.seen;
    for (const w of widgets)
      add({
        check: 'tag-stale',
        dashboard: hub.dashOfWidget(w) ?? null,
        widget: nodeOf(w.def.id),
        page: nodeOf(w.def.page),
        tag: name,
        message: never ? `Tag "${name}" has never received a value.` : `Tag "${name}" is stale: it stopped updating.`,
        fix: never
          ? 'Check that the flow or driver that feeds this tag is running and publishes it (a tessera-tags node or its topic).'
          : 'Check that the source of this tag is still sending, or raise the stale time of its tessera-tags node.',
      });
  }
  for (const w of hub.widgets.values()) {
    const chart = w.def.type === 'chart';
    if (!chart && w.def.type !== 'state-timeline') continue;
    const n = w.state && Array.isArray(w.state.points) ? w.state.points.length : 0;
    if (n === 0 || n < (chart ? w.def.props.maxPoints : w.def.props.maxChanges)) continue;
    const at = { dashboard: hub.dashOfWidget(w) ?? null, widget: nodeOf(w.def.id), page: nodeOf(w.def.page) };
    if (chart)
      add({
        check: 'chart-full',
        ...at,
        message: `Chart holds ${n} points, its maxPoints: the oldest are being dropped.`,
        fix: 'Raise Max points in the chart, or send fewer points (one per interval instead of one per change).',
      });
    else
      add({
        check: 'timeline-full',
        ...at,
        message: `State timeline holds ${n} changes, its maxChanges: the oldest are being dropped.`,
        fix: 'Raise Max changes in the state timeline, or shorten its window, or send a state only when it changes.',
      });
  }
  // #478: roles on a command were stored but not checked before 0.20
  for (const w of hub.widgets.values()) {
    const cmds = [...(w.synoptic?.items.values() ?? [])].flatMap((it) => [it, ...Object.values(it.parts ?? {})]);
    const n = cmds.filter((x) => x.cmd?.roles && x.cmd.action !== 'goto').length;
    if (n)
      add({
        check: 'command-roles',
        dashboard: hub.dashOfWidget(w) ?? null,
        widget: nodeOf(w.def.id),
        page: nodeOf(w.def.page),
        message: `Commands with roles in this diagram: ${n}. Only a user with one of the roles of a command can send it.`,
        fix: 'Nothing to do if you set them on purpose. Tessera did not check them before version 0.20: look at the Roles of each command in the synoptic editor.',
      });
  }
  for (const [id, ws] of hub.clients) {
    const d = ws.diag;
    if (!d) continue;
    const at = { dashboard: ws.path ?? null, page: ws.page ? nodeOf(ws.page) : null, browser: id };
    if (d.lag > SLOW_MS)
      add({
        check: 'slow-repaint',
        ...at,
        message: `Browser ${id} repaints slowly: p95 lag ${Math.round(d.lag)} ms.`,
        fix: 'Show fewer widgets or chart points on that page, or use a faster device for this display.',
      });
    if (entry && d.entry !== entry)
      add({
        check: 'old-build',
        ...at,
        message: `Browser ${id} runs ${d.entry}, not the build served now (${entry}).`,
        fix: 'Reload the page in that browser to load the current build.',
      });
  }
  const key = (f) => [f.dashboard ?? '', f.check, f.message, f.widget ?? '', f.browser ?? ''];
  return out.sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  });
}

module.exports = {
  SLOW_MS,
  validDiag,
  findings,
  report: (hub, entry) => ({ findings: findings(hub, entry), browsers: hub.clients.size }),
};
