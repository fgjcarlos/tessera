const cache = new Map();

export function fmt(v, decimals = 1) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v !== 'number') return String(v);
  if (!Number.isFinite(v)) return '—';
  let f = cache.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    cache.set(decimals, f);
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
