'use strict';
// Node set `tessera-data`: table, alarm list.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

// ------------------------------------------------------------ alarm list
// Alarms follow the usual HMI life cycle (ISA-18.2): raised → acknowledged
// and/or cleared. An alarm that clears before anyone acknowledges it stays in
// the list (shown as cleared) until it is acknowledged; then it moves to the
// history. Pure functions, exported for the tests.
const SEVERITIES = ['critical', 'major', 'minor', 'info'];
const MAX_ACTIVE = 1000;

function toTime(v) {
  if (v === undefined || v === null || v === '') return null;
  const t = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/**
 * Applies one msg.payload (an alarm object or an array of them) to the state
 * `{ active, history }`. Returns the new state and the alarms acknowledged.
 */
function applyAlarms(state, payload, { maxHistory = 50, now = Date.now() } = {}) {
  const active = state.active.map((a) => ({ ...a }));
  let history = state.history.slice();
  const toHistory = (a) => {
    active.splice(active.indexOf(a), 1);
    history = [a, ...history].slice(0, maxHistory);
  };
  const items = Array.isArray(payload) ? payload : [payload];
  for (const m of items) {
    if (!m || typeof m !== 'object' || m.id === undefined || m.id === null || m.id === '') continue;
    const id = String(m.id);
    const a = active.find((x) => x.id === id);
    if (m.active === false || m.active === 'false') {
      if (!a || a.cleared) continue;
      a.cleared = true;
      a.clearTime = toTime(m.time) || now;
      if (a.ack) toHistory(a);
    } else if (m.ack === true && m.text === undefined && m.severity === undefined) {
      if (!a || a.ack) continue;
      a.ack = true;
      a.ackTime = now;
      if (a.cleared) toHistory(a);
    } else if (a && !a.cleared) {
      // still active: update what it says, keep its time and acknowledgement
      if (m.text !== undefined) a.text = String(m.text);
      if (SEVERITIES.includes(m.severity)) a.severity = m.severity;
    } else {
      // new, or raised again after clearing: a new occurrence; the cleared, unacknowledged one ends in history (#259)
      if (a) toHistory(a);
      active.push({
        id,
        severity: SEVERITIES.includes(m.severity) ? m.severity : 'major',
        text: m.text === undefined || m.text === null ? id : String(m.text),
        time: toTime(m.time) || now,
        ack: false,
        ackTime: null,
        cleared: false,
        clearTime: null,
      });
      if (active.length > MAX_ACTIVE) active.shift();
    }
  }
  return { active, history };
}

/** Acknowledges one alarm (id) or every unacknowledged one ('*'). Returns { state, acked }. */
function ackAlarms(state, which, { maxHistory = 50, now = Date.now() } = {}) {
  const ids = state.active.filter((a) => !a.ack && (which === '*' || a.id === String(which))).map((a) => a.id);
  const next = applyAlarms(
    state,
    ids.map((id) => ({ id, ack: true })),
    { maxHistory, now },
  );
  const acked = state.active.filter((a) => ids.includes(a.id)).map((a) => ({ ...a, ack: true, ackTime: now }));
  return { state: next, acked };
}

module.exports = function (RED) {
  const { hub, defineWidget, num, pick } = tessera(RED);

  // Table: rows carry server-side ids (`ids`, parallel to `rows`) so a row
  // click identifies the row whatever the browser sorted or filtered.
  const TABLE_FORMATS = ['text', 'number', 'date', 'badge'];
  function cleanColumns(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter((c) => c && typeof c === 'object' && c.key !== undefined && c.key !== '')
      .map((c) => ({
        key: String(c.key),
        title: c.title ? String(c.title) : '',
        format: pick(c.format, TABLE_FORMATS, 'text'),
        align: pick(c.align, ['left', 'center', 'right'], c.format === 'number' ? 'right' : 'left'),
        width: num(c.width, null),
        decimals: num(c.decimals, null),
      }));
  }
  const asRows = (p) =>
    (Array.isArray(p) ? p : p && typeof p === 'object' ? [p] : []).filter((r) => r && typeof r === 'object');

  defineWidget('tessera-table', {
    props: (c) => ({
      label: c.label || 'Table',
      icon: c.uiIcon || '',
      columns: cleanColumns(c.columns),
      mode: pick(c.mode, ['replace', 'append'], 'replace'),
      maxRows: Math.max(1, num(c.maxRows, 500)),
      search: c.search !== false,
      emptyText: c.emptyText || '',
      clickable: c.clickable !== false,
      exportable: c.exportable !== false, // #250: the CSV download button, on by default
    }),
    initial: () => ({ rows: [], ids: [], seq: 0 }),
    message(msg, w) {
      if (msg.ui && Array.isArray(msg.ui.columns)) {
        const columns = cleanColumns(msg.ui.columns);
        if (!(msg._client && msg._client.id)) w.def.props.columns = columns; // per-client msgs aren't persisted
        hub.deliver(msg, { t: 'props', id: w.node.id, props: { columns } });
      }
    },
    input(msg, w) {
      const props = w.def.props;
      const max = props.maxRows;
      const mode = (msg.ui && msg.ui.mode) || props.mode;
      const rows = asRows(msg.payload);
      const perClient = !!(msg._client && msg._client.id);
      // ids are unique across all messages, including per-browser ones (not stored)
      let seq = w.state.seq || 0;
      const ids = rows.map(() => ++seq);
      w.state.seq = seq;
      if (mode === 'append' && !(Array.isArray(msg.payload) && msg.payload.length === 0)) {
        if (!perClient) {
          w.state.rows.push(...rows);
          w.state.ids.push(...ids);
          const extra = w.state.rows.length - max;
          if (extra > 0) {
            w.state.rows.splice(0, extra);
            w.state.ids.splice(0, extra);
          }
        }
        hub.deliver(msg, { t: 'append', id: w.node.id, rows: rows.slice(-max), ids: ids.slice(-max), max });
        return;
      }
      // replace (and [] clears in any mode)
      const keep = rows.slice(-max);
      w.setState({ rows: keep, ids: ids.slice(-max), seq }, msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'select' || !w.def.props.clickable) return;
      const i = w.state.ids.indexOf(Number(value));
      if (i < 0) return; // unknown or already trimmed: never emit a row the server doesn't have
      w.emit(w.state.rows[i], clientId);
    },
  });

  defineWidget('tessera-alarms', {
    props: (c) => ({
      label: c.label || 'Alarms',
      icon: c.uiIcon || '',
      maxHistory: Math.min(1000, Math.max(0, num(c.maxHistory, 50))),
      sort: pick(c.sort, ['time', 'severity'], 'severity'),
      blink: c.blink !== false,
      ackable: c.ackable !== false,
      exportable: c.exportable !== false, // #252: the CSV download button, on by default
      emptyText: c.emptyText || '',
    }),
    initial: () => ({ active: [], history: [] }),
    message(msg, w) {
      // msg.reset works with or without a payload (input() only runs with one)
      if (msg.reset === true) w.setState({ active: [], history: [] }, msg);
    },
    input(msg, w) {
      if (msg.reset === true || msg.payload === null || msg.payload === undefined) return;
      w.setState(applyAlarms(w.state, msg.payload, { maxHistory: w.def.props.maxHistory }), msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'ack' || !w.def.props.ackable || value === undefined || value === null) return;
      const { state, acked } = ackAlarms(w.state, value, { maxHistory: w.def.props.maxHistory });
      if (!acked.length) return;
      w.setState(state);
      for (const a of acked) w.emit({ ...a }, clientId);
    },
  });
};

// For tests.
module.exports.alarms = { applyAlarms, ackAlarms, SEVERITIES };
