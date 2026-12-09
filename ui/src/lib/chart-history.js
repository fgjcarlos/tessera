// A chart bound to tags (#268, part 3 of #160): the browser side of its history. Pure, and imported only by Chart.svelte,
// so it ships in the chart's chunk, never in the core. The history comes over HTTP (GET <dashboard path>/history, #267),
// not over the socket; live values keep arriving as `append` and the chart keeps them in the store as always.

/** The preset ranges, in seconds. */
export const RANGES = { '1h': 3600, '8h': 28800, '24h': 86400, '7d': 604800 };

/** `points` for a plot `width` px wide: about one per pixel, at least 3 and at most the endpoint's 1000. */
export const pointsFor = (width) => Math.min(1000, Math.max(3, Math.round(width) || 3));

/** The request, relative to the dashboard path `base` (ends with a slash). */
export const historyUrl = (base, tags, from, to, points) =>
  `${base}history?${tags.map((t) => `tag=${encodeURIComponent(t)}`).join('&')}&from=${from}&to=${to}&points=${points}`;

/**
 * Rows `[ts, value, quality]` of one tag → chart points `[ts, tag, y]`. A bad or stale row is a gap (y = null, one
 * for a run of them) when `gaps` is on, else a plain value; a row without a number (a state) has no place in a line chart.
 */
export function historyPoints(tag, rows, gaps) {
  const out = [];
  for (const [t, v, q] of rows) {
    if (gaps && (q === 'bad' || q === 'stale')) {
      if (out.at(-1)?.[2] !== null) out.push([t, tag, null]);
    } else if (typeof v === 'number' && Number.isFinite(v)) out.push([t, tag, v]);
  }
  return out;
}

// The history row and the chart point of one sample are stamped a few ms apart by the server: not two samples.
const SAME_SAMPLE_MS = 50;

/**
 * The history and the live points of the store as one chart series list, by time. Nothing is held twice: for a tag the
 * history answered (`loaded`: tag → time of its last row) the history has everything up to that row and live adds only
 * what is after it (not the request time: the browser's clock may be off); a tag it did not answer is live only.
 * `open` is a preset, which follows now; a custom range is fixed, so it is the history alone and ends at `to`.
 * Points older than `from` drop off. Neither input is changed.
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
 * Ask for the history of `tags` between `from` and `to` (ms). Never throws: `points` of the tags answered, `loaded`
 * (tag → time of its last row), and a `hint` for the tile ('' when all went well). A 404 names the tags no history node records: they stay
 * live only and the rest is asked again; any other failure leaves every tag live only.
 */
export async function loadHistory({ fetch: get = fetch, base, tags, from, to, width, gaps }) {
  const none = (hint) => ({ points: [], loaded: new Map(), hint });
  let ask = tags;
  let missing = [];
  try {
    for (let tries = 0; tries < 2 && ask.length; tries++) {
      const res = await get(historyUrl(base, ask, from, to, pointsFor(width)));
      const body = await res.json();
      if (res.status === 404 && Array.isArray(body?.unknown) && body.unknown.length) {
        missing = missing.concat(body.unknown);
        ask = ask.filter((t) => !body.unknown.includes(t));
        continue;
      }
      if (!res.ok || !body || typeof body.tags !== 'object') throw new Error(`history ${res.status}`);
      const points = [];
      const loaded = new Map();
      for (const t of ask) {
        const rows = body.tags[t];
        if (!Array.isArray(rows)) continue;
        loaded.set(t, rows.at(-1)?.[0] ?? 0);
        points.push(...historyPoints(t, rows, gaps));
      }
      return { points, loaded, hint: missing.length ? `No history recorded for ${missing.join(', ')}` : '' };
    }
    return none(missing.length ? `No history recorded for ${missing.join(', ')}` : '');
  } catch {
    return none('The history could not be loaded');
  }
}
