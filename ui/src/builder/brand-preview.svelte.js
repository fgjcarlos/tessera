// Branding drafts (#93) on the canvas before Apply, from the builder chunk only (the core stays as it is): the
// accent is the runtime's ramp in a style element after the dashboard's own brand stylesheet (same selectors, so
// it wins by order), the logos go into the store the header reads. The title already follows the draft (appGeom).
import { ui } from '../lib/store.svelte.js';
import { layout, appGeom } from '../lib/layout.svelte.js';
import { cleanLogo, previewCss } from '../lib/brand-edit.js';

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
}
