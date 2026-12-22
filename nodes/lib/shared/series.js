'use strict';
// Generated from ui/src/lib/series.js by ui/scripts/build-shared.mjs: do not edit.

// The colours of the series of a chart next to the accent (#414). Series 1 is the accent; the other five are fixed
// tokens, and an accent close to one of them would draw two series the same. A fixed colour that is too close gives its
// place to a spare one; the rest stay, so a series keeps its colour whenever it can. Shared by the runtime (custom
// accents, nodes/lib/brand.js) and the builder's preview; ui/src/tokens.css holds the result for the presets.

/** --series-1 to --series-6 with the default accent, as in ui/src/tokens.css. */
const SERIES = {
  dark: ['#2dd4bf', '#818cf8', '#fbbf24', '#f472b6', '#38bdf8', '#a3e635'],
  light: ['#0d9488', '#6366f1', '#d97706', '#db2777', '#0284c7', '#65a30d'],
};
/** What takes a place, the first that fits: teal (free when the accent is not teal), purple, orange. */
const SPARE = {
  dark: ['#2dd4bf', '#d8b4fe', '#f97316'],
  light: ['#0d9488', '#9333ea', '#ea580c'],
};
/** The distance under which two colours are too close: the closest pair of the default set (teal and sky) is at 12.1. */
const MIN_DISTANCE = 12;
// Sky first: it is the water of the equipment symbols, so it is the one that gets teal.
const ORDER = [4, 1, 2, 3, 5];

function oklab(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** How far apart two #rrggbb colours look: the distance in OKLab, × 100. */
function colourDistance(a, b) {
  const [p, q] = [oklab(a), oklab(b)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** The six series colours of a theme for an accent (#rrggbb, already fitted to the theme). */
function seriesColours(accent, theme) {
  const out = [accent, ...SERIES[theme].slice(1)];
  const close = ORDER.filter((i) => colourDistance(out[i], accent) < MIN_DISTANCE);
  const kept = out.filter((_, i) => !close.includes(i));
  for (const i of close) {
    const room = (c) => Math.min(...kept.map((k) => colourDistance(k, c)));
    const options = [...SPARE[theme], out[i]];
    out[i] = options.find((c) => room(c) >= MIN_DISTANCE) ?? options.sort((a, b) => room(b) - room(a))[0];
    kept.push(out[i]);
  }
  return out;
}

/** The --series-N declarations of an accent: the first one and those that changed. */
function seriesCss(accent, theme) {
  return seriesColours(accent, theme)
    .map((c, i) => (i && c === SERIES[theme][i] ? '' : `--series-${i + 1}:${c}`))
    .filter(Boolean)
    .join(';');
}

module.exports = {
  SERIES,
  SPARE,
  MIN_DISTANCE,
  colourDistance,
  seriesColours,
  seriesCss,
};
