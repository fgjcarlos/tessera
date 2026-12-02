import { ui } from './store.svelte.js';

const KEY = 'tessera.theme';
function load() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
// app: the builder's draft app theme (live preview), else the deployed one; font: the draft font (charts redraw on it)
export const theme = $state({ pref: load(), system: media?.matches === false ? 'light' : 'dark', app: null, font: '' });
media?.addEventListener('change', (e) => (theme.system = e.matches ? 'dark' : 'light'));

/** Effective theme: viewer choice > app default > system. */
export function resolved() {
  const t = theme.pref ?? theme.app ?? ui.app.theme ?? 'dark';
  return t === 'system' ? theme.system : t;
}

export function toggle() {
  theme.pref = resolved() === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem(KEY, theme.pref);
  } catch {}
}
