// The builder's texts (#98): a chunk per language of their own, which a dashboard that is only viewed never downloads.
// They join the dashboard's (lib/i18n.js), so `t` finds both; the English text is the key and the fallback here too.
import { LOAD, setLang, wanted } from '../lib/i18n.js';
import { translator } from '../lib/i18n-msg.js';

const OWN = { es: () => import('../i18n/builder/es.js'), pt: () => import('../i18n/builder/pt.js') };
for (const [lang, own] of Object.entries(OWN)) {
  const base = LOAD[lang];
  LOAD[lang] = async () => {
    const [a, b] = await Promise.all([base(), own().catch(() => {})]); // offline: the builder in English
    return { default: { ...a.default, ...b?.default } };
  };
}

/** Resolves once the page's language has the builder's texts too. */
export async function ready() {
  while (!(await setLang(wanted))); // another language was asked for meanwhile: that one
}

/** The errors of a schedule: lib/schedule.js says them in English (the runtime logs them). */
export const PATTERNS = [
  'slot {n} has no name',
  'slot {n} has no valid days',
  'slot {n} has an invalid time',
  'slot "{b}" overlaps "{a}"',
  'exception {n} has an invalid date',
  'exception {n} has an invalid time',
  '"{zone}" is not a time zone: use an IANA name or leave it empty',
];
export const msg = translator(PATTERNS);
