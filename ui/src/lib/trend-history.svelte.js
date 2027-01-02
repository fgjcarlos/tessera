// The history of the trends of an open faceplate (#481): asked when it opens, on a change of range and every minute
// after that (the browser's own samples are few). Closing it stops all of it.
import { iconConfig } from './Icon.svelte';
import { askTrends, spanOf, trendOf } from './trend-history.js';

const EVERY = 60_000;

let range = $state('5m'); // of the next faceplate too, until the page is reloaded

/** `tags()`: those of the numeric signals ('' for an unbound one); `off()`: true during a replay. */
export function trendHistory(tags, off) {
  let answer = $state.raw(null);
  let failed = $state(false);
  let recorded = $state(false); // the history has had at least one of them
  const key = $derived(JSON.stringify(tags().filter(Boolean)));
  const stopped = $derived(off());

  $effect(() => {
    let list = JSON.parse(key);
    const chosen = range;
    if (stopped || !list.length) return;
    let asked = 0;
    let timer;
    const load = async () => {
      const mine = ++asked;
      // the dashboard path, which is also where the icons are
      const base = iconConfig.base.replace(/icons\/$/, '');
      const a = await askTrends({ base, tags: list, span: spanOf(chosen) });
      if (mine !== asked) return; // a later one, another range, or closed
      failed = a.failed;
      if (a.loaded.size) {
        recorded = true;
        if (!failed) list = list.filter((tag) => a.loaded.has(tag)); // the others would be a 404 every minute
      }
      if (!recorded && !failed) return clearInterval(timer); // nothing is recorded: not asked again
      if (!failed) answer = { ...a, range: chosen };
      else if (answer?.range !== chosen) answer = null; // the live trend
    };
    load();
    timer = setInterval(load, EVERY);
    return () => {
      asked = -1;
      clearInterval(timer);
    };
  });

  return {
    get range() {
      return range;
    },
    pick: (r) => (range = r),
    /** Whether the ranges are offered. */
    get shown() {
      return !stopped && recorded;
    },
    get failed() {
      return !stopped && failed;
    },
    /** A longer range is chosen and nobody records `tag`. */
    missing: (tag) => !stopped && range !== '5m' && !!tag && !!answer?.loaded.size && !answer.loaded.has(tag),
    of: (tag, live, now) => trendOf(stopped ? null : answer, tag, live, now),
  };
}
