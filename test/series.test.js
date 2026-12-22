'use strict';
// The series colours of a chart (#414): any accent, preset or custom, leaves the six of them apart in both themes, and
// the presets of ui/src/tokens.css hold what ui/src/lib/series.js gives.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { SERIES, SPARE, MIN_DISTANCE, colourDistance, seriesColours } = require('../nodes/lib/shared/series');
const { accentRamp } = require('../nodes/lib/brand');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'src', 'tokens.css'), 'utf8');

// --series-1 to 6 that tokens.css gives for an accent: the rules in cascade order
function fromTokens(theme, accent) {
  const at = (selector) => {
    const i = css.indexOf(`\n${selector} {`);
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };
  const out = [];
  const base = theme === 'dark' ? [css.slice(0, css.indexOf("[data-theme='light']"))] : [at("[data-theme='light']")];
  const rules = [...base, at(`[data-accent='${accent}']`)];
  if (theme === 'light') rules.push(at(`[data-theme='light'][data-accent='${accent}']`));
  for (const r of rules) for (const m of r.matchAll(/--series-(\d):\s*(#[0-9a-f]{6})/g)) out[m[1] - 1] = m[2];
  return out;
}
const closest = (colours) => {
  let min = [Infinity];
  for (let i = 0; i < 6; i++)
    for (let j = i + 1; j < 6; j++) {
      const d = colourDistance(colours[i], colours[j]);
      if (d < min[0]) min = [d, i + 1, j + 1];
    }
  return min;
};

test('the presets: tokens.css has the colours of series.js, all of them apart', () => {
  for (const theme of ['dark', 'light'])
    for (const accent of ['teal', 'blue', 'violet', 'amber']) {
      const got = fromTokens(theme, accent);
      assert.equal(got.length, 6, `${theme} ${accent}`);
      assert.deepEqual(got, seriesColours(got[0], theme), `${theme} ${accent}`);
      assert.ok(closest(got)[0] >= MIN_DISTANCE, `${theme} ${accent}: ${closest(got)}`);
    }
  for (const theme of ['dark', 'light'])
    assert.deepEqual(fromTokens(theme, 'teal'), SERIES[theme], 'teal is the default set');
});

test('custom accents: the six series are apart for every hue, saturation and lightness', () => {
  const hsl = (h, s, l) => {
    const f = (n) => {
      const k = (n + h / 30) % 12;
      const v = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return Math.round(255 * v)
        .toString(16)
        .padStart(2, '0');
    };
    return `#${f(0)}${f(8)}${f(4)}`;
  };
  for (let h = 0; h < 360; h += 5)
    for (const s of [0, 0.15, 0.4, 0.7, 1])
      for (const l of [0, 0.2, 0.35, 0.5, 0.65, 0.8, 1]) {
        const ramp = accentRamp(hsl(h, s, l));
        for (const theme of ['dark', 'light']) {
          const got = seriesColours(ramp[theme].accent, theme);
          assert.equal(got[0], ramp[theme].accent, 'the first series is the accent');
          assert.ok(closest(got)[0] >= MIN_DISTANCE, `${theme} ${hsl(h, s, l)} ${got}: ${closest(got)}`);
        }
      }
});

test('a series keeps its colour unless the accent is close to it', () => {
  const got = seriesColours('#a78bfa', 'dark'); // violet: only the indigo of series 2 is close
  assert.deepEqual(got.slice(2), SERIES.dark.slice(2));
  assert.equal(got[1], SPARE.dark[0]);
  assert.equal(seriesColours('#60a5fa', 'dark')[4], SPARE.dark[0], 'the water of the equipment stays bluish');
});
