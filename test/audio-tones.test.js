'use strict';
// #287: the browser side of tessera-audio that needs no audio device: the tone table, the clamps and the per-browser silence.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/audio.js');

test('S2: five built-in tones, each with its own pattern; critical is a fast beep', async () => {
  const { TONES, isTone, cycleMs } = await load();
  assert.deepEqual(Object.keys(TONES).sort(), ['chime', 'critical', 'info', 'major', 'minor']);
  const shapes = new Set(Object.values(TONES).map((t) => JSON.stringify([t.wave, t.steps, t.pause])));
  assert.equal(shapes.size, 5, 'one distinct pattern per name');
  assert.ok(TONES.critical.steps.length >= 3 && TONES.critical.steps.every(([, on]) => on <= 150), 'fast beeps');
  for (const t of Object.values(TONES)) assert.ok(cycleMs(t) > 0 && cycleMs(t) < 3000);
  assert.equal(isTone('critical'), true);
  for (const s of ['/sounds/sirena.mp3', 'toString', '__proto__', '']) assert.equal(isTone(s), false, s);
});

test('S5: repeat is a whole number of 1 to 20, volume a number of 0 to 1', async () => {
  const { clampRepeat, clampVolume } = await load();
  assert.deepEqual([3, '4', 2.9, 0, -1, 99, 'x', null, undefined].map(clampRepeat), [3, 4, 2, 1, 1, 20, 1, 1, 1]);
  assert.deepEqual([0.4, '0.5', 0, 2, -1, 'x', '', null, undefined].map(clampVolume), [0.4, 0.5, 0, 1, 0, 1, 1, 1, 1]);
});

test('S6: the silence is kept per dashboard path in localStorage, expires, and can be ended; nothing else is touched', async () => {
  const store = new Map();
  const events = [];
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  globalThis.window = { dispatchEvent: (e) => events.push(e.type) };
  globalThis.location = { pathname: '/tessera/' };
  try {
    const { silence, silencedUntil, unsilence, clock } = await load();
    assert.equal(silencedUntil(), 0);
    const until = silence(5 * 60000);
    assert.ok(Math.abs(until - Date.now() - 300000) < 1000);
    assert.equal(silencedUntil(), until);
    assert.deepEqual([...store.keys()], ['tessera.audio.silence./tessera/']);
    globalThis.location = { pathname: '/plant/' }; // another dashboard: not silenced
    assert.equal(silencedUntil(), 0);
    globalThis.location = { pathname: '/tessera/' };
    store.set('tessera.audio.silence./tessera/', String(Date.now() - 1)); // expired
    assert.equal(silencedUntil(), 0);
    silence(60000);
    unsilence();
    assert.equal(silencedUntil(), 0);
    assert.equal(store.size, 0);
    assert.deepEqual(events, ['tessera-audio-silence', 'tessera-audio-silence', 'tessera-audio-silence']);
    assert.deepEqual([300000, 245000, 244001, 1, 0].map(clock), ['5:00', '4:05', '4:05', '0:01', '0:00']);
  } finally {
    delete globalThis.localStorage;
    delete globalThis.window;
    delete globalThis.location;
  }
});

test('S7: the browser may suspend the audio later; watchers hear it and a play resumes the context first', async () => {
  let ctx;
  class FakeCtx {
    constructor() {
      Object.assign(this, { state: 'suspended', currentTime: 0, destination: {}, resumes: 0 });
      ctx = this;
    }
    async resume() {
      this.resumes++;
      this.state = 'running';
      this.onstatechange?.();
    }
    createGain() {
      return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect: (n) => n, disconnect() {} };
    }
    createOscillator() {
      return { frequency: {}, connect: (n) => n, start() {}, stop() {} };
    }
  }
  globalThis.window = { AudioContext: FakeCtx };
  try {
    const { unlock, onState, play } = await load();
    const heard = [];
    const off = onState((ok) => heard.push(ok));
    assert.equal(await unlock(), true);
    assert.deepEqual(heard, [true]);
    ctx.state = 'interrupted'; // backgrounded tab, Safari interruption
    ctx.onstatechange();
    assert.deepEqual(heard, [true, false], 'the tile is told it cannot play');
    const resumes = ctx.resumes;
    play('critical')(); // the next play asks the browser to resume
    assert.equal(ctx.resumes, resumes + 1);
    off();
  } finally {
    delete globalThis.window;
  }
});
