// A chart bound to tags (#268, part 3 of #160): the browser side of its history. Pure, and imported only by Chart.svelte,
// so it ships in the chart's chunk, never in the core. The history comes over HTTP (GET <dashboard path>/history, #267),
// not over the socket; live values keep arriving as `append` and the chart keeps them in the store as always.
import { t } from './i18n.js';

/** The preset ranges, in seconds. */
export const RANGES = { '1h': 3600, '8h': 28800, '24h': 86400, '7d': 604800 };

/** `points` for a plot `width` px wide: about one per pixel, at least 3 and at most the endpoint's 1000. */
export const pointsFor = (width) => Math.min(1000, Math.max(3, Math.round(width) || 3));

/** The request, relative to the dashboard path `base` (ends with a slash). */
export const historyUrl = (base, tags, from, to, points) =>
  `${base}history?${tags.map((t) => `tag=${encodeURIComponent(t)}`).join('&')}&from=${from}&to=${to}&points=${points}`;

// A reading: a finite number or a numeric string, like the live path (`reading` of nodes/lib/hub.js), else null.
const reading = (v) =>
  typeof v === 'number'
    ? Number.isFinite(v)
      ? v
      : null
    : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))
      ? Number(v)
      : null;

/**
 * Rows `[ts, value, quality]` of one tag → chart points `[ts, tag, y]`. A bad or stale row is a gap (y = null, one
 * for a run of them) when `gaps` is on, else a plain value; a row without a reading (a state) has no place in a line chart.
 */
export function historyPoints(tag, rows, gaps) {
  const out = [];
  for (const [t, v, q] of rows) {
    if (gaps && (q === 'bad' || q === 'stale')) {
      if (out.at(-1)?.[2] !== null) out.push([t, tag, null]);
    } else {
      const y = reading(v);
      if (y !== null) out.push([t, tag, y]);
    }
  }
  return out;
}

// The history row and the chart point of one sample are stamped a few ms apart by the server: not two samples.
const SAME_SAMPLE_MS = 50;

/**
 * The history and the live points of the store as one chart series list, by time. Nothing is held twice: for a tag the
 * history answered (`loaded`: tag → time of its last row) the history has everything up to that row and live adds only
 * what is after it (not the request time: the browser's clock may be off). The live points of a tag the history did
 * not answer are kept too (a preset: all; a custom range: the ones up to `to`). `open` is a preset, which follows now;
 * a custom range is fixed and ends at `to`, so live points of an answered tag are not added. Points older than `from`
 * drop off. Neither input is changed.
 */
export function mergeHistory(hist, live, { from, to, loaded, open }) {
  const kept = live.filter(([t, s]) => {
    if (t < from) return false;
    const last = loaded.get(s);
    return last === undefined ? open || t <= to : open && t > last + SAME_SAMPLE_MS;
  });
  return hist
    .filter(([t]) => t >= from)
    .concat(kept)
    .sort((a, b) => a[0] - b[0]); // stable: equal times keep their order
}

/**
 * Which x labels a chart gets: only a chart bound to history (`bound`) gets dates, from a day of range up or when the
 * range ends (`endS`) on another day than today (a zoom, a custom range); a flow-fed one never changes.
 */
export const axisKind = (bound, spanS, endS) =>
  bound && (spanS >= 86400 || (endS && new Date(endS * 1000).toDateString() !== new Date().toDateString()))
    ? 'date'
    : 'time';

/**
 * The custom range from the two datetime-local values: `{ range: { from, to } }` in ms, or `{ hint }` when an end is
 * empty or From is not before To (the tile says so instead of ignoring it).
 */
export function customRange(from, to) {
  const [a, b] = [new Date(from).getTime(), new Date(to).getTime()];
  return a < b ? { range: { from: a, to: b } } : { hint: t('Pick a From date before the To date') };
}

/**
 * Ask for the history of `tags` between `from` and `to` (ms). Never throws: `points` of the tags answered, `loaded`
 * (tag → time of its last row), and a `hint` for the tile ('' when all went well). A 404 names the tags no history node records: they stay
 * live only and the rest is asked again; any other failure leaves every tag live only, and sets `failed` unless it
 * was a 404 (no such endpoint, or nothing recorded). `before` also asks for the sample older than `from` of each tag (#481).
 */
export async function loadHistory({ fetch: get = fetch, base, tags, from, to, width, gaps, before }) {
  let ask = tags;
  let status;
  let missing = [];
  // said at the end of an answer: the tags that are live only
  const note = () => (missing.length ? t('No history recorded for {tags}', { tags: missing.join(', ') }) : '');
  const none = (hint) => ({ points: [], loaded: new Map(), hint });
  try {
    // a 404 names the tags that are not recorded: ask again without them, for as long as it names new ones (each tag
    // leaves `ask` once, so this ends); a 404 that names none of `ask` is a failure
    while (ask.length) {
      status = 0;
      const res = await get(historyUrl(base, ask, from, to, pointsFor(width)) + (before ? '&before=1' : ''));
      status = res.status;
      const body = await res.json();
      const unknown =
        res.status === 404 && Array.isArray(body?.unknown) ? body.unknown.filter((x) => ask.includes(x)) : [];
      if (unknown.length) {
        missing = missing.concat(unknown);
        ask = ask.filter((x) => !unknown.includes(x));
        continue;
      }
      if (!res.ok || !body || typeof body.tags !== 'object') throw new Error(`history ${res.status}`);
      const points = [];
      const loaded = new Map();
      for (const t of ask) {
        const rows = body.tags[t];
        if (!Array.isArray(rows)) continue;
        loaded.set(t, rows.at(-1)?.[0] ?? 0);
        const first = before && body.before?.[t];
        points.push(...historyPoints(t, Array.isArray(first) ? [first, ...rows] : rows, gaps));
      }
      return { points, loaded, hint: note() };
    }
    return none(note());
  } catch {
    return { ...none(t('The history could not be loaded')), failed: status !== 404 };
  }
}
