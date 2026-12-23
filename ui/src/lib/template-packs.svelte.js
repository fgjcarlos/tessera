// The templates of the installed packs (#312, nodes/lib/template-packs.js), read once when the builder opens.
import { iconConfig } from './Icon.svelte';

export const packs = $state({ list: [] });

const base = () => iconConfig.base.replace(/icons\/$/, '');

export async function loadTemplatePacks() {
  try {
    const r = await fetch(`${base()}templates/index.json`);
    if (!r.ok) return; // an older runtime, or the docs
    const { templates } = await r.json();
    packs.list = templates.map((e) => ({ ...e, screenshot: e.screenshot && base() + e.screenshot }));
  } catch {
    // no packs to show: the palette still has the built-in templates
  }
}
