// CSV export of the alarm list (#252, design note on #90 §5). Pure: the widget passes the alarms it shows (the
// current tab, in the current sort order) and loads this module on click, next to csv-export.js, so it is
// never part of the core or of the widget's size budget.

export const ALARM_COLUMNS = ['time', 'severity', 'id', 'text', 'ack', 'ackTime', 'cleared', 'clearTime'];

// ISO 8601 UTC, not the widget's relative "14:03:22": a report needs the date and no locale. Empty when unset.
const iso = (t) => {
  const d = typeof t === 'number' ? new Date(t) : null;
  return d && !isNaN(d) ? d.toISOString() : '';
};

/** `columns`/`rows` for `download()` of csv-export.js, one row per alarm in the order given. */
export function alarmsCsv(list) {
  return {
    columns: ALARM_COLUMNS,
    rows: list.map((a) => [
      iso(a.time),
      a.severity,
      a.id,
      a.text,
      String(!!a.ack),
      iso(a.ackTime),
      String(!!a.cleared),
      iso(a.clearTime),
    ]),
  };
}
