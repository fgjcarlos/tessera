import { locale } from './i18n.js';

const cache = new Map();

export function fmt(v, decimals = 1) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v !== 'number') return String(v);
  if (!Number.isFinite(v)) return '—';
  const key = `${locale()}${decimals}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    cache.set(key, f);
  }
  return f.format(v);
}

/** 'ok' | 'warn' | 'alarm' from thresholds (null = disabled). */
export function level(v, warn, alarm) {
  if (typeof v !== 'number') return 'ok';
  if (alarm !== null && alarm !== undefined && v >= alarm) return 'alarm';
  if (warn !== null && warn !== undefined && v >= warn) return 'warn';
  return 'ok';
}

export const levelColor = { ok: 'var(--accent)', warn: 'var(--warn)', alarm: 'var(--alarm)' };
