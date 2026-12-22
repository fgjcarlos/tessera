// Alarm list: severities, sorting and time formatting. Pure functions shared
// by the widget, the docs and the tests. The life cycle (raise, clear,
// acknowledge, history) runs on the server: see applyAlarms in nodes/data.js.

import { locale } from './i18n.js';

/** Most severe first. `tone` is a CSS color; `icon` a Lucide name. */
export const SEVERITIES = [
  { id: 'critical', label: 'Critical', tone: 'var(--alarm)', icon: 'octagon-alert' },
  { id: 'major', label: 'Major', tone: 'color-mix(in srgb, var(--alarm) 45%, var(--warn))', icon: 'triangle-alert' },
  { id: 'minor', label: 'Minor', tone: 'var(--warn)', icon: 'circle-alert' },
  { id: 'info', label: 'Info', tone: 'var(--series-5)', icon: 'info' },
];
const RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s.id, i]));
export const severity = (id) => SEVERITIES[RANK[id] ?? 1];

/**
 * Active alarms in display order. `by: 'severity'`: most severe first, then
 * newest. `by: 'time'`: newest first. Unacknowledged alarms come before
 * acknowledged ones in both: they are the ones that need someone.
 */
export function sortAlarms(list, by = 'severity') {
  return [...list].sort(
    (a, b) =>
      Number(!!a.shelved) - Number(!!b.shelved) || // #292: shelved alarms last
      Number(a.ack) - Number(b.ack) ||
      (by === 'severity' ? (RANK[a.severity] ?? 1) - (RANK[b.severity] ?? 1) : 0) ||
      b.time - a.time,
  );
}

/** Count per severity of the alarms that aren't cleared or shelved (#292): { critical: 2, … }. */
export function counts(list) {
  const out = Object.fromEntries(SEVERITIES.map((s) => [s.id, 0]));
  for (const a of list) if (!a.cleared && !a.shelved && a.severity in out) out[a.severity]++;
  return out;
}

const pad = (n) => String(n).padStart(2, '0');

/** 14:03:22 today; "28 Nov 14:03" on other days. */
export function alarmTime(t, now = Date.now()) {
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  const hms = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  if (new Date(now).toDateString() === d.toDateString()) return hms;
  return `${d.getDate()} ${d.toLocaleString(locale(), { month: 'short' })} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 45 s, 12 min, 3 h 5 min, 2 d 4 h. */
export function duration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}
