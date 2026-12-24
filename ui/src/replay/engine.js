// The replay of recorded tags (#306): the clock, the history in blocks and what each tag was worth at a moment. Pure: no
// DOM and no runes (player.svelte.js wraps it), and only GET requests: a replay sends nothing to the runtime or the flow.
import { historyUrl } from '../lib/chart-history.js';

/** Whether a replay plays a widget: the ones that draw recorded tags (a chart fed by wires has none). */
export const replayed = (w) =>
  w.type === 'synoptic' || w.type === 'equipment' || (w.type === 'chart' && !!w.props?.tags?.length);
export const SPEEDS = [1, 4, 16];
/** A block of history: at one sample a second it fits in the 1000 rows a tag gets, so the values are the recorded ones. */
export const BLOCK = 15 * 60e3;
/** What was left out of a block is asked again in halves, down to this span (a tag of over 1000 samples a minute). */
const SHORTEST = 60e3;
const PER_REQUEST = 50; // tags, the endpoint's limit
const KEEP = 8; // blocks in memory
const SCRUB = 200; // ms the thumb must rest before a block is asked for
/** Paused this long, a replay ends: a forgotten screen goes back to live. */
export const IDLE = 10 * 60e3;

// the last row of `rows` (by time) at or before `t`: its index, or -1
function lastAt(rows, t) {
  let [lo, hi] = [0, rows.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid][0] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** A row `[ts, value, quality]` as the widgets take a tag: `{ v, q? }`, with `q` only for bad and stale, like the live state. */
const reading = ([, v, q]) => (q === 'bad' || q === 'stale' ? { v, q } : { v });

/** The tags of a synoptic's diagram: bindings and commands, the parts of its images too. */
export function diagramTags(d) {
  const out = new Set();
  for (const it of d?.items ?? [])
    for (const x of [it, ...Object.values(it.parts ?? {})]) {
      for (const b of Object.values(x.bind ?? {})) if (b.tag) out.add(b.tag);
      if (x.cmd?.tag) out.add(x.cmd.tag);
    }
  return [...out];
}

/**
 * Plays `tags` from `from` to `to` (ms) out of `GET <base>history`. `tick(ms)` is the clock, called with the time that has
 * passed. `t` is the moment shown and `frame` its tags (`{ name: { v, q? } }`, a tag without a value is not there); both
 * change together, once that moment's block is here: while it loads (`loading`) the clock waits at `target`.
 * `onchange` runs after every change, `onidle` after ten minutes paused.
 */
export class Engine {
  t;
  target;
  frame = {};
  playing = false;
  speed = 1;
  loading = false;
  ready = false; // a moment has been shown
  error = false;
  unknown = new Set(); // the tags no history node records

  #blocks = new Map(); // index -> { from, rows: { tag: rows }, start: { tag: row } }
  #last; // index
  #busy = false;
  #asked = null; // { k, ctl }: the request in flight
  #skip = -1; // the block that could not be fetched ahead of time: not tried again until it is needed
  #idle = 0;
  #timer = 0;
  #closed = false;

  constructor({ fetch: get, base, tags, from, to, at = from, playing = true, speed = 1, onchange, onidle }) {
    Object.assign(this, { get, base, tags, from, to, playing, speed, onchange, onidle });
    this.#last = Math.max(0, Math.ceil((to - from) / BLOCK) - 1);
    this.target = this.#clamp(at);
    this.t = this.target;
    this.loading = true;
    this.#pump();
  }

  #clamp(t) {
    return Math.min(this.to, Math.max(this.from, t));
  }
  // the last block takes the end of the range
  #index(t) {
    return Math.min(this.#last, Math.floor((t - this.from) / BLOCK));
  }
  #changed() {
    if (!this.#closed) this.onchange?.();
  }

  play() {
    this.#idle = 0;
    if (this.t >= this.to) this.seek(this.from); // at the end: again from the start
    this.playing = true;
    this.#pump();
    this.#changed();
  }
  pause() {
    this.#idle = 0;
    this.playing = false;
    this.#changed();
  }
  setSpeed(n) {
    this.#idle = 0;
    this.speed = n;
    this.#changed();
  }
  seek(t) {
    this.#idle = 0;
    this.error = false;
    this.target = this.#clamp(t);
    clearTimeout(this.#timer);
    this.#timer = 0;
    const k = this.#index(this.target);
    if (this.#asked && this.#asked.k !== k) this.#asked.ctl.abort();
    if (this.#blocks.has(k)) {
      this.loading = false;
      this.#show(this.target);
      this.#pump();
    } else {
      this.loading = true;
      this.#timer = setTimeout(() => {
        this.#timer = 0;
        this.#pump();
      }, SCRUB);
    }
    this.#changed();
  }
  /** After an error: the same moment again. */
  retry() {
    this.#idle = 0;
    this.error = false;
    this.loading = true;
    this.#changed();
    this.#pump();
  }
  close() {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#asked?.ctl.abort();
    this.#blocks.clear();
  }

  tick(ms) {
    if (this.#closed) return;
    if (!this.playing && !this.loading) {
      this.#idle += ms;
      if (this.#idle >= IDLE) this.onidle?.();
      return;
    }
    if (this.loading) return;
    this.#idle = 0;
    // a tab that was asleep goes on from where it was
    const t = this.#clamp(this.t + Math.min(ms, 2000) * this.speed);
    if (t >= this.to) this.playing = false;
    this.target = t;
    if (this.#blocks.has(this.#index(t))) this.#show(t);
    else this.loading = true;
    this.#pump();
    this.#changed();
  }

  /** The numbers of a tag in the `span` ms before the moment shown, as a trend takes them: `[[t, n]]`. */
  series(tag, span) {
    const k = this.#index(this.t);
    const b = this.#blocks.get(k);
    if (!b) return [];
    const out = [];
    const since = this.t - span;
    const add = (t, [, v, q]) => {
      const n = typeof v === 'boolean' ? +v : v;
      if (q !== 'bad' && typeof n === 'number' && Number.isFinite(n)) out.push([t, n]);
    };
    const part = (block, until, first) => {
      const rows = block.rows[tag] ?? [];
      const at = lastAt(rows, since);
      const held = rows[at] ?? block.start[tag]; // the value it had when the window (or the block) starts
      if (held && first) add(Math.max(since, block.from), held);
      for (let i = at + 1; i < rows.length && rows[i][0] <= until; i++) add(rows[i][0], rows[i]);
    };
    const before = since < b.from && this.#blocks.get(k - 1);
    if (before) part(before, b.from, true);
    part(b, this.t, !before);
    return out;
  }

  // -------------------------------------------------------------- blocks
  #show(t) {
    const b = this.#blocks.get(this.#index(t));
    const next = {};
    let same = true;
    for (const tag of this.tags) {
      const rows = b.rows[tag];
      const row = (rows && rows[lastAt(rows, t)]) ?? b.start[tag];
      const was = this.frame[tag];
      if (row && row[1] !== undefined && row[1] !== null) {
        const r = reading(row);
        next[tag] = was && was.v === r.v && was.q === r.q ? was : r;
      }
      if (next[tag] !== was) same = false;
    }
    this.t = t;
    this.ready = true;
    if (!same) this.frame = next; // the same object while nothing changes: nothing is drawn again
  }

  // One request at a time: the block of `target` first, then, while it plays, the one after it.
  async #pump() {
    if (this.#busy || this.#closed) return;
    this.#busy = true;
    try {
      while (!this.#closed) {
        const k = this.#index(this.target);
        const missing = !this.#blocks.has(k);
        const next = missing ? k : k + 1;
        if (!missing) {
          if (this.loading) {
            this.loading = false;
            this.#show(this.target);
            this.#changed();
          }
          if (!this.playing || next === this.#skip || next > this.#last || this.#blocks.has(next)) return;
        }
        try {
          await this.#load(next);
        } catch (e) {
          if (this.#closed) return;
          if (e?.name === 'AbortError') {
            // the thumb moved on: seek() asks again once it rests
            if (this.#timer) return;
          } else if (this.#index(this.target) === next) {
            this.loading = this.playing = false;
            this.error = true;
            return this.#changed();
          } else this.#skip = next;
        }
      }
    } finally {
      this.#busy = false;
    }
  }

  async #load(k) {
    const from = this.from + k * BLOCK;
    const to = k === this.#last ? this.to : from + BLOCK - 1;
    const prev = this.#blocks.get(k - 1); // it already says what each tag was worth at the end of it
    const ctl = new AbortController();
    this.#asked = { k, ctl };
    const rows = {};
    const start = {};
    try {
      const all = this.tags.filter((x) => !this.unknown.has(x));
      const groups = [];
      for (let i = 0; i < all.length; i += PER_REQUEST) groups.push(all.slice(i, i + PER_REQUEST));
      await Promise.all(
        groups.map((g) => this.#ask(g, from, to, { rows, start: prev ? null : start, signal: ctl.signal })),
      );
    } finally {
      this.#asked = null;
    }
    if (prev)
      for (const x of this.tags)
        if (prev.rows[x]?.length || prev.start[x]) start[x] = prev.rows[x]?.at(-1) ?? prev.start[x];
    if (this.#closed) return;
    if (k === this.#skip) this.#skip = -1;
    this.#blocks.set(k, { from, rows, start });
    const here = this.#index(this.target);
    while (this.#blocks.size > KEEP) {
      const far = [...this.#blocks.keys()].reduce((a, b) => (Math.abs(b - here) > Math.abs(a - here) ? b : a));
      this.#blocks.delete(far);
    }
  }

  // The rows of `tags` in [from, to] into `rows`; into `start` (when asked) the sample before it.
  async #ask(tags, from, to, { rows, start, signal }) {
    let ask = tags;
    while (ask.length) {
      const res = await this.get(historyUrl(this.base, ask, from, to, 1000) + (start ? '&before=1' : ''), { signal });
      const body = await res.json().catch(() => null);
      // a 404 names the tags nothing records: the rest is asked again (each tag leaves `ask` once, so this ends)
      const gone = res.status === 404 ? ask.filter((x) => body?.unknown?.includes?.(x)) : [];
      if (gone.length) {
        gone.forEach((x) => this.unknown.add(x));
        ask = ask.filter((x) => !gone.includes(x));
        continue;
      }
      if (!res.ok || !body?.tags) throw new Error(`history ${res.status}`);
      const left = [...(body.reduced ?? []), ...(body.truncated ?? [])];
      const again = to - from > SHORTEST ? ask.filter((x) => left.includes(x)) : [];
      for (const x of ask) {
        rows[x] = body.tags[x] ?? [];
        if (start && body.before?.[x]) start[x] = body.before[x];
      }
      if (again.length) {
        const mid = from + Math.floor((to - from) / 2);
        const [a, b] = [{}, {}];
        await this.#ask(again, from, mid, { rows: a, signal });
        await this.#ask(again, mid + 1, to, { rows: b, signal });
        for (const x of again) rows[x] = [...(a[x] ?? []), ...(b[x] ?? [])];
      }
      return;
    }
  }
}
