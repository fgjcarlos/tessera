// The recorded points of a chart in a replay (#306): the stretch its window covers, up to the moment shown, loaded in
// pieces as long as the window (at least a block). Pure, like engine.js: only GET requests.
import { historyPoints, loadHistory } from '../lib/chart-history.js';
import { BLOCK } from './engine.js';

const REST = 200; // ms the moment must stay in the same pieces before they are asked for: a dragged thumb crosses many
const AGAIN = 5000; // ms before a piece that failed is asked for again
const KEEP = 4;

// the first of `points` (by time) that is at `t` or later (`after`: later than `t`)
function at(points, t, after) {
  let [lo, hi] = [0, points.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] < t || (after && points[mid][0] === t)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class Trend {
  #pieces = new Map(); // index -> points [[ts, tag, y]] by time
  #failed = new Map(); // index -> when
  #busy = false;
  #wanted = [];
  #timer = 0;
  #closed = false;

  /** `span`: the window, in ms; `end`: nothing after it is asked for; `onchange` runs when a piece arrives. */
  constructor({ fetch: get, base, tags, gaps, span, end, onchange }) {
    Object.assign(this, { get, base, tags, gaps, span, end, onchange });
    this.size = Math.max(span, BLOCK);
  }

  /** The points of the window that ends at `t`; `frame` (the engine's) gives each tag's exact value at `t`. */
  points(t, frame) {
    const from = t - this.span;
    const [a, b] = [Math.floor(from / this.size), Math.floor(t / this.size)];
    // the piece after them too: it is here before the clock gets to it
    this.#want([b, a, b + 1].filter((k, i, all) => all.indexOf(k) === i && k * this.size <= this.end));
    const out = [];
    for (let k = a; k <= b; k++) {
      const p = this.#pieces.get(k);
      if (p) out.push(...p.slice(at(p, from), at(p, t, true)));
    }
    for (const tag of this.tags)
      if (frame[tag]) out.push(...historyPoints(tag, [[t, frame[tag].v, frame[tag].q]], this.gaps));
    return out;
  }

  close() {
    this.#closed = true;
    clearTimeout(this.#timer);
  }

  #want(list) {
    if (!this.tags.length || list.join() === this.#wanted.join()) return;
    const first = !this.#wanted.length;
    this.#wanted = list;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#load(), first ? 0 : REST);
  }

  async #load() {
    if (this.#busy) return;
    this.#busy = true;
    for (;;) {
      const now = Date.now();
      const k = this.#wanted.find((x) => !this.#pieces.has(x) && !(now - this.#failed.get(x) < AGAIN));
      if (k === undefined || this.#closed) break;
      const r = await loadHistory({
        fetch: this.get,
        base: this.base,
        tags: this.tags,
        from: k * this.size,
        to: Math.min((k + 1) * this.size - 1, this.end),
        width: 1000, // the most the endpoint gives
        gaps: this.gaps,
      });
      if (this.#closed) return;
      if (r.loaded.size) {
        this.#failed.delete(k);
        this.#pieces.set(
          k,
          r.points.sort((a, b) => a[0] - b[0]),
        );
        for (const x of this.#pieces.keys())
          if (this.#pieces.size > KEEP && !this.#wanted.includes(x)) this.#pieces.delete(x);
        this.onchange();
      } else this.#failed.set(k, now);
    }
    this.#busy = false;
    if (this.#closed || !this.#wanted.some((x) => !this.#pieces.has(x))) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#load(), AGAIN);
  }
}
