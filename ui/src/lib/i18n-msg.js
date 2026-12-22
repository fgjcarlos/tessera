// Validation errors and the server's reasons, in the page's language (#98). They come in English from modules shared
// with the runtime (form.js, table-edit.js) or from the server itself: translated where they are shown.
import { t } from './i18n.js';

/** The ones that carry a value: `{n}` is one word, any other name takes the rest. */
export const PATTERNS = [
  'Min {n}',
  'Max {n}',
  'From {n}',
  'Until {n}',
  'Only {types} files',
  'The file is over {size}',
  'You need the role {role}',
  'The upload folder is full ({n} files at most)',
  'The upload folder is full ({size} at most)',
  'The content of the file is not a valid {ext}',
  'Too many uploads: {n} a minute at most, try again later',
];
const RE = PATTERNS.map(
  (p) =>
    new RegExp(
      `^${p.replace(/[()]/g, '\\$&').replace(/\{(\w+)\}/, (_, k) => `(?<${k}>${k === 'n' ? '\\S' : '.'}+)`)}$`,
    ),
);

/** `s` translated, or as it came: an author's own message is not ours. */
export const msg = (s) => {
  const i = RE.findIndex((re) => re.test(s));
  return i < 0 ? t(s) : t(PATTERNS[i], RE[i].exec(s).groups);
};
