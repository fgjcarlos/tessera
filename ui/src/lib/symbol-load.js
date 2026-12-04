// A symbol of the synoptic library, fetched once per id and shared by every widget on the page (the synoptic viewer and
// the equipment card). Only lazy chunks import it: never the core.
import { iconConfig } from './Icon.svelte';

const symbols = new Map();

// `<pack>/<name>` → { vb, inner, fill, stroke, sw, par } of its SVG, or null when it does not exist (a pack was uninstalled)
export function loadSymbol(sym) {
  if (!symbols.has(sym))
    symbols.set(
      sym,
      fetch(`${iconConfig.base.replace(/icons\/$/, '')}symbols/${sym}.svg`)
        .then((r) => (r.ok ? r.text() : ''))
        .then((svg) => {
          const m = svg.match(/<svg[^>]*viewBox="([^"]+)"[^>]*>([\s\S]*)<\/svg>/);
          // the root's paint (fill, stroke, width) is the symbol's: it moves to the nested svg
          const at = (n) => svg.match(new RegExp(`<svg[^>]*\\s${n}="([^"]*)"`))?.[1];
          return m
            ? {
                vb: m[1],
                inner: m[2],
                fill: at('fill'),
                stroke: at('stroke'),
                sw: at('stroke-width'),
                par: at('preserveAspectRatio'),
              }
            : null;
        })
        .catch(() => null),
    );
  return symbols.get(sym);
}
