'use strict';
// Command feedback (#479): an order waits until the real value comes back. This is not a safety function.
const { asList, sameValue } = require('./shared/options');
const { toBool } = require('./shared/rules');

const MAX_SECONDS = 3600;

/** The `waitFor` of a node in ms: 0 when empty (off), null when it is not a time (off too, and worth a warning). */
function waitMs(v) {
  const text = String(v ?? '').trim();
  if (!text) return 0;
  const s = Number(text);
  return s > 0 && s <= MAX_SECONDS ? s * 1000 : null;
}

// Off only when it says so: an empty or unknown value is not an answer
const OFF = [false, 0, '0', 'false', 'off'];
const sameBool = (real, sent) => (sent ? toBool(real) : OFF.includes(real));

/** One option, or for a multiple choice the same set in any order. */
function samePick(real, sent) {
  if (!Array.isArray(sent)) return sameValue(real, sent);
  const a = new Set(asList(real).map(String));
  const b = new Set(sent.map(String));
  return a.size === b.size && [...b].every((x) => a.has(x));
}

/** Within `tolerance` when it is a number >= 0; else half a step when `sent` is on a step, counted from `min`; else exact. */
function sameNumber(real, sent, { step, min, tolerance }) {
  const n = typeof real === 'string' && real.trim() ? Number(real) : real;
  if (!Number.isFinite(n)) return false;
  // a PLC keeps its decimals in 32 bits: 0.3 comes back as 0.30000001192
  if (!Number.isInteger(sent) && Math.fround(n) === Math.fround(sent)) return true;
  const set = String(tolerance ?? '').trim() ? Number(tolerance) : NaN;
  const size = Number(step);
  const steps = (sent - (Number(min) || 0)) / size;
  const half = size > 0 && Math.abs(steps - Math.round(steps)) < 1e-6 ? size / 2 : 0;
  const hair = Math.max(1e-9, Math.abs(sent) * 1e-12); // floating point
  return Math.abs(n - sent) <= (set >= 0 ? set : half) + hair;
}

/**
 * One order and its time. `tag` confirms it ('' = none: the caller calls `confirm` with what it has); `same(real, sent)`
 * says when; `shown()` is the value the caller shows, for an order with no tag. `confirmed(sent)` is called when the tag
 * does it, also after the time ended. What is shown is the caller's.
 */
function createWait(hub, { ms, tag, same, shown, confirmed }) {
  let open = false; // stays open after the time ends: a late value still confirms
  let waiting = false; // its time runs
  let replaced = false; // it took the place of one that was waiting, which the equipment may still obey
  let sent;
  let timer;
  const end = () => {
    open = waiting = false;
    clearTimeout(timer);
  };
  const confirm = (real) => {
    if (!open || !same(real, sent)) return false;
    end();
    return true;
  };
  const good = (t) => !!t && !!t.ts && t.value !== undefined && !hub.shown(t);
  const watch = (_name, t) => {
    if (good(t) && confirm(t.value)) confirmed(sent);
  };
  const saysSo = () => {
    if (!tag) return confirm(shown());
    const t = hub.tags.get(tag);
    return good(t) && confirm(t.value);
  };
  if (tag) {
    if (!hub.tagWatchers.has(tag)) hub.tagWatchers.set(tag, new Set());
    hub.tagWatchers.get(tag).add(watch);
  }
  return {
    tag,
    confirm,
    /** A new order: it takes the place of the one waiting. */
    start(value, expired) {
      clearTimeout(timer);
      sent = value;
      replaced = waiting;
      open = waiting = true;
      timer = setTimeout(() => {
        waiting = false;
        if (saysSo()) confirmed(sent);
        else expired();
      }, ms);
      timer.unref();
    },
    /** Is it so already? The watchers only hear changes. After a replaced order it is not known until the time ends: a
     * Stop right after a Start finds the pump stopped, and the Start may still come. */
    already: () => !replaced && saysSo(),
    close() {
      end();
      const set = hub.tagWatchers.get(tag);
      set?.delete(watch);
      if (set && !set.size) hub.tagWatchers.delete(tag);
    },
  };
}

module.exports = { waitMs, sameBool, samePick, sameNumber, createWait };
