'use strict';
// #97: the text, state and accent colours of ui/src/tokens.css are WCAG AA (4.5:1) on every surface, in both themes and
// with every accent preset; state and accent colours also on their own soft tint (badges, pills), and the text on them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { colourDistance } = require('../nodes/lib/shared/series');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'src', 'tokens.css'), 'utf8');
const at = (selector) => {
  const i = css.indexOf(`\n${selector} {`);
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
};
const rgb = (hex) => {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const lum = (c) => {
  const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const over = (c, bg, a) => bg.map((v, i) => v * (1 - a) + c[i] * a);

function tokens(theme, accent) {
  const rules = [css.slice(0, css.indexOf("\n[data-theme='light'] {"))];
  if (theme === 'light') rules.push(at("[data-theme='light']"));
  rules.push(at(`[data-accent='${accent}']`));
  if (theme === 'light') rules.push(at(`[data-theme='light'][data-accent='${accent}']`));
  const out = {};
  for (const r of rules) for (const m of r.matchAll(/--([\w-]+):\s*(#[0-9a-f]{3,6});/g)) out[m[1]] = rgb(m[2]);
  return out;
}

for (const theme of ['dark', 'light'])
  for (const accent of ['teal', 'blue', 'violet', 'amber'])
    test(`contrast: ${theme}, ${accent}`, () => {
      const t = tokens(theme, accent);
      const ok = (a, b, what) => assert.ok(ratio(a, b) >= 4.5, `${what}: ${ratio(a, b).toFixed(2)}`);
      const surfaces = ['bg', 'surface', 'surface-2'];
      for (const s of surfaces) {
        for (const c of ['fg', 'muted', 'faint', 'ok', 'warn', 'alarm', 'accent']) ok(t[c], t[s], `${c} on ${s}`);
        for (const c of ['ok', 'warn', 'alarm', 'accent']) ok(t[c], over(t[c], t[s], 0.14), `${c} on its tint on ${s}`);
      }
      // the soft colours of a widget's card (#386): the share is the one in tokens.css
      for (const s of ['ok', 'warn', 'alarm', 'accent']) {
        const share =
          Number(css.match(new RegExp(`--card-${s}: color-mix\\(in srgb, var\\(--${s}\\) (\\d+)%`))[1]) / 100;
        const card = over(t[s], t.surface, share);
        for (const c of ['fg', 'muted', 'faint', 'ok', 'warn', 'alarm', 'accent'])
          ok(t[c], card, `${c} on a ${s} card`);
      }
      for (const c of ['fg', 'muted']) ok(t[c], t['surface-3'], `${c} on surface-3`);
      for (const c of ['ok', 'warn', 'alarm', 'accent']) ok(t[`${c}-fg`], t[c], `${c}-fg on ${c}`);
    });

test('warning and alarm stay apart: the limits of a gauge are drawn side by side', () => {
  for (const [theme, selector] of [
    ['dark', "[data-theme='dark']"],
    ['light', "[data-theme='light']"],
  ]) {
    const hex = (name) => at(selector).match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`))[1];
    const d = colourDistance(hex('warn'), hex('alarm'));
    assert.ok(d >= 14, `${theme}: ${d.toFixed(1)}`);
  }
});
