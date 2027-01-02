// The trends of a faceplate from the tag history (#481): what is asked, and the answer put together with the live
// samples the browser keeps. Pure; trend-history.svelte.js holds the state.
import { RANGES, loadHistory, mergeHistory } from './chart-history.js';
import { HISTORY_SPAN } from './samples.js';

export const TREND_RANGES = ['5m', ...Object.keys(RANGES)];
export const spanOf = (range) => (RANGES[range] ? RANGES[range] * 1000 : HISTORY_SPAN);

const MAX_TAGS = 50; // of one request (nodes/lib/hub.js)

/** The last `span` ms of `tags`: `{ points, loaded, failed, span }` (see loadHistory). Never throws. */
export async function askTrends({ fetch, base, tags, span, now = Date.now() }) {
  const all = [...new Set(tags)];
  const asks = [];
  for (let i = 0; i < all.length; i += MAX_TAGS)
    asks.push(
      loadHistory({
        fetch,
        base,
        tags: all.slice(i, i + MAX_TAGS),
        from: now - span,
        to: now,
        width: 400, // about the plot of a faceplate
        gaps: true,
        before: true,
      }),
    );
  const answers = await Promise.all(asks);
  return {
    points: answers.flatMap((a) => a.points),
    loaded: new Map(answers.flatMap((a) => [...a.loaded])),
    failed: answers.some((a) => a.failed),
    span,
  };
}

// A tag recorded when it changes has no samples while it is steady: its value is held until the change, or hours of a
// steady value would be drawn as a slope to the next one. Samples closer than this part of the window are a curve.
const NEAR = 1 / 40;
const holdSteady = (samples, span) =>
  samples.flatMap(([t, v], i) => {
    const [was, u] = samples[i - 1] ?? [t, null];
    return u !== null && v !== null && u !== v && t - was > span * NEAR
      ? [
          [t, u],
          [t, v],
        ]
      : [[t, v]];
  });

/**
 * What the trend of `tag` draws at `now`: `{ samples, span, fixed, recorded }`. A tag the answer does not have keeps
 * its `live` samples and five minutes.
 */
export function trendOf(answer, tag, live, now) {
  if (!answer?.loaded.has(tag)) return { samples: live, span: HISTORY_SPAN, fixed: false, recorded: false };
  const { span, loaded } = answer;
  const from = now - span;
  const all = mergeHistory(
    answer.points.filter((p) => p[1] === tag),
    live.map(([t, v]) => [t, tag, v]),
    { from: 0, to: now, loaded, open: true },
  ).map(([t, , v]) => [t, v]);
  let i = all.findIndex(([t]) => t >= from);
  if (i < 0) i = all.length;
  const samples = all.slice(i);
  // the last one before the window says what the tag was worth when it starts
  if (i) samples.unshift([from, all[i - 1][1]]);
  return { samples: holdSteady(samples, span), span, fixed: span > HISTORY_SPAN, recorded: true };
}
