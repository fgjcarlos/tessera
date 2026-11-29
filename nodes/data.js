'use strict';
// Node set `tessera-data`: table.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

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
    }),
    initial: () => ({ rows: [], ids: [], seq: 0 }),
    message(msg, w) {
      if (msg.ui && Array.isArray(msg.ui.columns)) {
        const columns = cleanColumns(msg.ui.columns);
        w.def.props.columns = columns;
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
};
