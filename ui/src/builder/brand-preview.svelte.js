// Branding drafts (#93) on the canvas before Apply, from the builder chunk only (the core stays as it is): the
// accent is the runtime's ramp in a style element after the dashboard's own brand stylesheet (same selectors, so
// it wins by order), the logos go into the store the header reads. The title already follows the draft (appGeom).
// The style (#165: font, density, corner radius) is one more style element, from previewStyle().
import { ui } from '../lib/store.svelte.js';
import { layout, appGeom } from '../lib/layout.svelte.js';
import { theme } from '../lib/theme.svelte.js';
import { cleanLogo, previewCss, previewStyle } from '../lib/brand-edit.js';

/** Call once while the toolbar initialises. */
export function previewBrand() {
  $effect(() => {
    const css = previewCss(appGeom(ui.app).accent);
    if (!css) return;
    const el = document.createElement('style');
    el.id = 'brand-preview';
    el.textContent = css;
    document.head.append(el);
    return () => el.remove();
  });
  $effect(() => {
    const d = layout.appDraft[ui.app.id] ?? layout.appBaseline[ui.app.id]; // no draft: the node's own
    if (d) for (const k of ['logo', 'logoDark']) if ((ui.app[k] ?? '') !== cleanLogo(d[k])) ui.app[k] = cleanLogo(d[k]);
  });
  $effect(() => {
    const id = ui.app.id;
    const d = layout.appDraft[id] ?? layout.appBaseline[id];
    if (!d) return;
    const css = previewStyle(d, layout.appBaseline[id]);
    const el = document.createElement('style');
    el.id = 'style-preview';
    el.textContent = css;
    if (css) document.head.append(el);
    // charts read the font when they draw: tell them, after the sheet is in
    theme.font = [d.font, d.fontFamily, d.fontUrl].join('|');
    return () => el.remove();
  });
}
