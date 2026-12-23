// The interface's language (#98). The English text is the key and the fallback: a missing translation shows in English.
// Each language is a chunk of its own (ui/src/i18n/<lang>.js): a browser downloads only its own, one in English none.
// Not reactive on purpose: App renders everything again when the language changes ({#key}), so `t` costs nothing.
// The builder adds its own texts to them (builder/i18n.js).
export const LOAD = { es: () => import('../i18n/es.js'), pt: () => import('../i18n/pt.js') };
let dict = {};
export let wanted; // the language asked for; the last call wins: the browser's language may still be loading when the dashboard says its own
let fixed; // the locale of numbers and dates when it is not the browser's

/** `text` in the page's language, with each `{name}` taken from `v`. */
export const t = (text, v) => {
  const s = dict[text] ?? text;
  return v ? s.replace(/\{(\w+)\}/g, (_, k) => v[k]) : s;
};

/** For Intl: `undefined` is the browser's own (es-MX keeps its formats), else the language fixed for the dashboard. */
export const locale = () => fixed;

/** Switches to `lang` (the dashboard's; empty: the browser's) and resolves once its texts are here, with the language (nothing when another call came after). */
export async function setLang(lang) {
  const own = navigator.language.slice(0, 2);
  const l = (wanted = lang || own);
  const m = await LOAD[l]?.().catch(() => {}); // offline: in English
  if (l === wanted) {
    dict = m?.default ?? {};
    fixed = l === own ? undefined : l === 'pt' ? 'pt-BR' : l;
    document.documentElement.lang = m ? l : 'en';
    return l;
  }
}
