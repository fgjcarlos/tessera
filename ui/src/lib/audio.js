// Alarm sounds (#287): the built-in tones come from Web Audio (no files, works offline), a sound file plays through
// <audio>. Only the audio widget imports this, so it stays in that widget's chunk, never in the core.

// One pattern per name: steps are [Hz, ms on, ms off], then `pause` ms before the pattern starts again in a loop.
export const TONES = {
  critical: { wave: 'square', steps: [1, 2, 3, 4].map(() => [1000, 110, 90]), pause: 400 }, // fast beeps
  major: {
    wave: 'triangle',
    steps: [
      [880, 260, 40],
      [660, 260, 40],
    ],
    pause: 600,
  },
  minor: { wave: 'triangle', steps: [[660, 320, 80]], pause: 1200 },
  info: { wave: 'sine', steps: [[880, 140, 60]], pause: 1500 },
  chime: {
    wave: 'sine',
    steps: [
      [523, 180, 20],
      [659, 180, 20],
      [784, 360, 0],
    ],
    pause: 800,
  },
};
export const isTone = (s) => Object.hasOwn(TONES, s);
export const cycleMs = (t) => t.steps.reduce((n, [, on, off]) => n + on + off, t.pause);
export const clampRepeat = (v) => Math.min(20, Math.max(1, Math.trunc(Number(v)) || 1));
export const clampVolume = (v) =>
  Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.min(1, Math.max(0, Number(v))) : 1;

let ctx;
const watchers = new Set();
/** Calls `fn(true | false)` when the context starts or stops being able to play (a backgrounded tab, Safari's interruption). */
export function onState(fn) {
  watchers.add(fn);
  return () => watchers.delete(fn);
}
/** Creates (once) and resumes the AudioContext; resolves true when it can play. Call it from a user gesture. */
export async function unlock() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      ctx.onstatechange = () => watchers.forEach((fn) => fn(ctx.state === 'running'));
    }
    await ctx.resume();
  } catch {
    return false;
  }
  return ctx.state === 'running';
}

// One pass of a tone into `out`, with short ramps so it does not click
function pass(t, out) {
  let at = ctx.currentTime + 0.02;
  for (const [hz, on, off] of t.steps) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const end = at + on / 1000;
    o.type = t.wave;
    o.frequency.value = hz;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.25, at + 0.01);
    g.gain.setValueAtTime(0.25, end - 0.02);
    g.gain.linearRampToValueAtTime(0, end);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(end + 0.01);
    at = end + off / 1000;
  }
}

/** Plays a tone name or a sound file URL `repeat` times (Infinity: a loop). Returns the function that stops it. */
export function play(sound, { repeat = 1, volume = 1 } = {}) {
  let done = false;
  let timer;
  let el;
  let master;
  let n = 0;
  if (isTone(sound)) {
    ctx.resume().catch(() => {}); // it may have been suspended since the unlock; the tone waits for it
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    const next = () => {
      if (done || n++ >= repeat) return;
      pass(TONES[sound], master);
      timer = setTimeout(next, cycleMs(TONES[sound]));
    };
    next();
  } else {
    el = new Audio(sound);
    el.volume = volume;
    el.onended = () => {
      if (done || ++n >= repeat) return;
      el.currentTime = 0;
      el.play().catch(() => {});
    };
    el.play().catch(() => {}); // a missing or undecodable file is silent, like a muted one
  }
  return () => {
    done = true;
    clearTimeout(timer);
    master?.disconnect(); // cuts what is already scheduled
    el?.pause();
  };
}

// "Silence 5 min" (#287 S6): this browser only, per dashboard path, in localStorage. Never sent to the server.
const key = () => `tessera.audio.silence.${location.pathname.replace(/[^/]*$/, '')}`;
/** When the silence of this browser ends (ms since epoch), or 0 when it is not silenced. */
export function silencedUntil() {
  try {
    const t = Number(localStorage.getItem(key()));
    return t > Date.now() ? t : 0;
  } catch {
    return 0;
  }
}
// the other audio tiles of the page learn of a change through this event
export const SILENCE_EVENT = 'tessera-audio-silence';
const changed = () => window.dispatchEvent(new Event(SILENCE_EVENT));
export function silence(ms) {
  const until = Date.now() + ms;
  try {
    localStorage.setItem(key(), String(until));
  } catch {}
  changed();
  return until;
}
export function unsilence() {
  try {
    localStorage.removeItem(key());
  } catch {}
  changed();
  return 0;
}
/** 4:05 for 245 s (a started second counts) */
export const clock = (ms) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
