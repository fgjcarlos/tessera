'use strict';
// Generated from ui/src/lib/status.js by ui/scripts/build-shared.mjs: do not edit.

// Status widget helpers: match an incoming value to a configured state.
// Pure functions (no DOM): shared by the widget, the docs and the tests.

const STATUS_COLORS = ['neutral', 'accent', 'success', 'warning', 'danger'];

const DEFAULT_STATES = [
  { value: 'true', label: 'On', color: 'success', icon: '', blink: false },
  { value: 'false', label: 'Off', color: 'neutral', icon: '', blink: false },
];

// Common spellings of on/off, tried when no state matches the value exactly.
const ALIAS = {
  true: ['on', '1', 'yes'],
  on: ['true', '1', 'yes'],
  1: ['true', 'on', 'yes'],
  yes: ['true', 'on', '1'],
  false: ['off', '0', 'no'],
  off: ['false', '0', 'no'],
  0: ['false', 'off', 'no'],
  no: ['false', 'off', '0'],
};

const norm = (v) =>
  String(v ?? '')
    .trim()
    .toLowerCase();

/**
 * The state for a value: exact match (case-insensitive), then on/off aliases.
 * Returns `{ ...state, unknown?, empty? }`; unmatched values come back as an
 * unknown state labelled with the raw value.
 */
function resolve(value, states = DEFAULT_STATES) {
  if (value === null || value === undefined || value === '') {
    return { value: '', label: 'No data', color: 'neutral', icon: '', blink: false, unknown: true, empty: true };
  }
  const list = Array.isArray(states) ? states : DEFAULT_STATES;
  const key = norm(value);
  const found =
    list.find((s) => norm(s.value) === key) ??
    (ALIAS[key] ?? []).map((a) => list.find((s) => norm(s.value) === a)).find(Boolean);
  if (found) return { ...found, label: found.label || String(found.value) };
  const raw = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return { value: raw, label: raw, color: 'neutral', icon: '', blink: false, unknown: true };
}

/** Sanitize a configured state list (from node config or msg.ui). */
function cleanStates(list) {
  if (!Array.isArray(list)) return DEFAULT_STATES.map((s) => ({ ...s }));
  return list
    .filter((s) => s && typeof s === 'object' && s.value !== undefined && s.value !== null && s.value !== '')
    .map((s) => ({
      value: String(s.value),
      label: s.label ? String(s.label) : '',
      color: STATUS_COLORS.includes(s.color) ? s.color : 'neutral',
      icon: s.icon ? String(s.icon) : '',
      blink: s.blink === true || s.blink === 'true',
    }));
}

module.exports = {
  STATUS_COLORS,
  DEFAULT_STATES,
  norm,
  resolve,
  cleanStates,
};
