// The replay as the dashboard sees it (#306): `ui.replay` while one is on. PageView asks it for what each widget shows and
// draws its Cover over the ones it does not replay. The live state keeps arriving in the store underneath, untouched.
import { ui } from '../lib/store.svelte.js';
import { iconConfig } from '../lib/Icon.svelte';
import { tagFor, viewOf } from '../lib/equipment.js';
import { HISTORY_SPAN } from '../lib/samples.js';
import { Engine, REPLAYED, diagramTags } from './engine.js';
import Cover from './Cover.svelte';

// relative to the dashboard, which is also where the icons are
export const base = () => iconConfig.base.replace(/icons\/$/, '');
const TICK = 200;

/** The tags a widget shows; a synoptic's are in its diagram. */
async function tagsOf(w) {
  if (w.type === 'equipment') return Object.keys(viewOf(w.props).defs).map((sig) => tagFor(w.props, sig));
  const d = w.props.diagram;
  if (!d) return [];
  if (typeof d === 'object') return diagramTags(d);
  const r = await fetch(base() + d);
  if (!r.ok) throw new Error(`diagram ${r.status}`);
  return diagramTags(await r.json());
}

export class Player {
  Cover = Cover;
  range = $state.raw(null); // { from, to, name }
  on = $state(false); // a recorded moment is on screen; until then the page is live
  t = $state(0); // the moment shown
  target = $state(0); // the one asked for, ahead of `t` while its history loads
  playing = $state(false);
  speed = $state(1);
  loading = $state(false);
  error = $state(false);
  missing = $state.raw([]); // tags no history node records
  empty = $state(false); // none of the page's tags is recorded: there is nothing to play
  held = false; // the thumb of the timeline is held: the clock waits
  retry = () => {};
  #frame = $state.raw({});
  #second = $state(0); // `t` in whole seconds: what the trends follow
  #names = $state.raw({}); // widget id -> its tags
  #engine;
  #clock;
  #run = 0;

  constructor(onidle) {
    this.onidle = onidle;
  }

  /** Plays `range` for the widgets of a page; the same range again (a deploy changed them) goes on from where it was. */
  async start(widgets, range) {
    const run = ++this.#run;
    const old = this.range === range ? this.#engine : null;
    if (!old) {
      this.#engine?.close();
      this.#engine = null;
      this.t = this.target = range.from;
    }
    this.range = range;
    this.loading = true;
    this.error = this.empty = false;
    let names;
    try {
      const mine = widgets.filter((w) => REPLAYED.includes(w.type));
      names = Object.fromEntries(
        await Promise.all(mine.map(async (w) => [w.id, [...new Set((await tagsOf(w)).filter(Boolean))]])),
      );
    } catch {
      if (run === this.#run)
        ((this.loading = false), (this.error = true), (this.retry = () => this.start(widgets, range)));
      return;
    }
    if (run !== this.#run) return;
    old?.close();
    const engine = (this.#engine = new Engine({
      fetch: (...a) => fetch(...a),
      base: base(),
      tags: [...new Set(Object.values(names).flat())],
      from: range.from,
      to: range.to,
      ...(old && { at: old.target, playing: old.playing }),
      speed: this.speed,
      onchange: () => engine === this.#engine && this.#sync(names),
      onidle: this.onidle,
    }));
    this.retry = () => engine.retry();
    this.#sync(names);
    clearInterval(this.#clock);
    let last = performance.now();
    this.#clock = setInterval(() => {
      const now = performance.now();
      if (!this.held) this.#engine.tick(now - last);
      last = now;
    }, TICK);
  }

  #sync(names) {
    const e = this.#engine;
    for (const k of ['t', 'target', 'playing', 'speed', 'loading', 'error']) this[k] = e[k];
    if (e.unknown.size !== this.missing.length) this.missing = [...e.unknown];
    if (!e.ready) return;
    this.empty = e.unknown.size === e.tags.length;
    if (this.empty) return this.stop();
    this.#names = names;
    this.#frame = e.frame;
    this.#second = Math.floor(e.t / 1000) * 1000;
    this.on = true;
    ui.replay = this;
  }

  toggle() {
    if (this.playing) this.#engine?.pause();
    else this.#engine?.play();
  }
  seek(t) {
    this.#engine?.seek(t);
  }
  setSpeed(n) {
    this.speed = n;
    this.#engine?.setSpeed(n);
  }
  /** Back to live: the widgets draw the state the store kept up to date. */
  stop() {
    this.#run++;
    clearInterval(this.#clock);
    this.#engine?.close();
    this.#engine = null;
    this.range = null;
    this.loading = this.on = false;
    if (ui.replay === this) ui.replay = null;
  }

  // ------------------------------------------------- what the widgets read
  /** The moment shown, in ms. */
  get now() {
    return this.#second;
  }
  /** `w` with the recorded values: no engine alarms, they are the current ones (#306). */
  view(w) {
    const names = this.#names[w.id];
    if (!REPLAYED.includes(w.type)) return w;
    const tags = {};
    for (const x of names ?? []) if (this.#frame[x]) tags[x] = this.#frame[x];
    // not `...w`: it would read the live state, and draw again with each of its changes
    const { id, type, props, width, height, loading } = w;
    return { id, type, props, width, height, loading, state: { tags }, replay: this };
  }
  /** The samples of the trends of a faceplate or a card: `{ [key]: [[t, n]] }`, `tags` being `{ [key]: tag }`. */
  hist(tags) {
    void this.#second;
    return Object.fromEntries(
      Object.entries(tags).map(([k, tag]) => [k, tag ? (this.#engine?.series(tag, HISTORY_SPAN) ?? []) : []]),
    );
  }
}
