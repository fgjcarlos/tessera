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

// ------------------------------------------------------------ alarm rules (#262, design: DESIGN.md § Alarmas sobre tags)
// A rule judges one tag: `when` is a comparison with `limit`, or the tag being true / false. Priority 1–4 is the
// alarm list's severity. Pure functions, exported for the tests.
const WHEN = ['true', 'false', '>', '<', '>=', '<='];
const RULES_MAX_HISTORY = 50; // the history a rules node keeps when no alarm list is bound to it (#264)

// a finite number from a number or a non-blank numeric string; blank → `blank`; anything else → NaN
function ruleNumber(v, blank) {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return blank;
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
}

/** Rule rows as the editor saves them → { rules, rejected: [{ row, reason }] }. The first of two equal ids wins. */
function cleanRules(list) {
  const rules = [];
  const rejected = [];
  const ids = new Set();
  (Array.isArray(list) ? list : []).forEach((r, i) => {
    const reject = (reason) => rejected.push({ row: i + 1, reason });
    if (!r || typeof r !== 'object') return reject('not a rule');
    const tag = typeof r.tag === 'string' ? r.tag.trim() : '';
    if (!tag) return reject('no tag');
    const when = typeof r.when === 'string' ? r.when.trim() : '';
    if (!WHEN.includes(when)) return reject(`unknown comparison "${when}"`);
    const compares = when !== 'true' && when !== 'false';
    const limit = compares ? ruleNumber(r.limit, NaN) : null;
    if (Number.isNaN(limit)) return reject('the limit is not a number');
    const deadband = ruleNumber(r.deadband, 0);
    if (!(deadband >= 0)) return reject('the deadband is not a number ≥ 0');
    const onDelay = ruleNumber(r.onDelay, 0);
    if (!(onDelay >= 0)) return reject('the delay is not a number ≥ 0');
    const priority = ruleNumber(r.priority, 2);
    if (![1, 2, 3, 4].includes(priority)) return reject('the priority is not 1, 2, 3 or 4');
    const id = `${tag}:${when}${compares ? limit : ''}`;
    if (ids.has(id)) return reject(`a second rule ${id}`);
    ids.add(id);
    const text =
      typeof r.text === 'string' && r.text.trim() ? r.text.trim() : `${tag} ${when}${compares ? ` ${limit}` : ''}`;
    rules.push({ id, tag, when, limit, deadband, onDelay, priority, severity: SEVERITIES[priority - 1], text });
  });
  return { rules, rejected };
}

/**
 * Is the alarm condition on for this value? true / false, or null when the value can't be judged (not a number for a
 * comparison, not true/1 or false/0 for `true`/`false`). A raised rule stays on until the value is past limit ∓ deadband.
 */
function judge(rule, value, raised) {
  if (rule.when === 'true' || rule.when === 'false') {
    const b = value === true || value === 1 ? true : value === false || value === 0 ? false : null;
    return b === null ? null : b === (rule.when === 'true');
  }
  const v = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(v)) return null;
  const d = raised ? rule.deadband : 0;
  const limit = rule.when[0] === '>' ? rule.limit - d : rule.limit + d;
  if (rule.when === '>') return v > limit;
  if (rule.when === '>=') return v >= limit;
  if (rule.when === '<') return v < limit;
  return v <= limit;
}

module.exports = function (RED) {
  const { hub, defineWidget, num, pick } = tessera(RED);

  // Alarm rules (#262): not a widget. The hub's setTag calls judgeTag for the tags of its rules; the state is the alarm
  // list's { active, history } (applyAlarms), kept with #83 like a widget's. Every raise, clear and ack is sent out.
  function AlarmRulesNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const { rules, rejected } = cleanRules(config.rules);
    if (rejected.length)
      node.warn(
        `tessera-alarm-rules: ${rejected.length} rule${rejected.length > 1 ? 's' : ''} ignored (row ${rejected[0].row}: ${rejected[0].reason})`,
      );
    const byId = new Map(rules.map((r) => [r.id, r]));
    const byTag = new Map();
    for (const r of rules) byTag.set(r.tag, [...(byTag.get(r.tag) || []), r]);
    // #264: the largest maxHistory of the alarm lists bound to this node (their Source), at most 1000
    const boundLists = () =>
      [...hub.widgets.values()].filter((w) => w.def.type === 'alarms' && w.config.source === node.id);
    const cap = () => {
      const lists = boundLists();
      return lists.length
        ? Math.min(1000, Math.max(...lists.map((w) => Number(w.def.props.maxHistory) || 0)))
        : RULES_MAX_HISTORY;
    };

    // #83, as defineWidget: '' inherits the dashboard default, 'yes' / 'no' override it
    const ctx = typeof node.context === 'function' ? node.context() : null;
    const persist =
      !!ctx && (config.persist === 'yes' ? true : config.persist === 'no' ? false : hub.app?.persistDefault !== false);
    let state = { active: [], history: [] };
    if (persist) {
      const saved = ctx.get('state');
      if (saved && Array.isArray(saved.active) && Array.isArray(saved.history)) state = saved;
    }
    // a restored alarm whose rule is gone could never clear: it clears now, silently (still to be acknowledged).
    // A communication alarm (#263) belongs to a tag: it is kept while the tag has rules here.
    const known = (id) => byId.has(id) || (id.endsWith(':comm') && byTag.has(id.slice(0, -':comm'.length)));
    const orphans = state.active.filter((a) => !a.cleared && !known(a.id)).map((a) => ({ id: a.id, active: false }));
    if (orphans.length) state = applyAlarms(state, orphans, { maxHistory: cap() });

    let persistTimer = null;
    const writeState = (done) => {
      clearTimeout(persistTimer);
      persistTimer = null;
      ctx.set('state', state, done);
    };
    const persistSoon = () => {
      if (!persist || persistTimer) return;
      persistTimer = setTimeout(() => writeState(), 5000);
      persistTimer.unref();
    };
    if (orphans.length) persistSoon(); // the silent clear is kept even if nothing else changes
    const showStatus = () => {
      const n = state.active.filter((a) => !a.cleared).length;
      node.status(
        n
          ? { fill: 'red', shape: 'dot', text: `${n} active` }
          : { fill: 'green', shape: 'ring', text: `${rules.length} rules, none active` },
      );
    };
    const entry = { state };
    const notify = () => boundLists().forEach((w) => w.sync()); // each bound list shows the state again
    const apply = (payload) => {
      state = entry.state = applyAlarms(state, payload, { maxHistory: cap() });
      persistSoon();
      showStatus();
      notify();
    };
    const out = (r, what, value, quality, clientId, text = r.text) =>
      node.send({
        payload: {
          tag: r.tag,
          rule: r.id,
          state: what,
          priority: r.priority,
          severity: r.severity,
          text,
          value,
          quality,
          ts: Date.now(),
          user: null, // who acknowledged: #84
        },
        topic: config.topic || r.tag,
        ...(clientId ? { _client: { id: clientId } } : {}),
      });
    const isUp = (id) => state.active.some((a) => a.id === id && !a.cleared);
    const pending = new Map(); // rule id -> onDelay timer
    const raise = (r, tag, text = r.text + (tag.quality === 'uncertain' ? ' (uncertain)' : '')) => {
      apply({ id: r.id, text, severity: r.severity });
      out(r, 'raised', tag.value, tag.quality, null, text);
    };
    const textOf = (id) => (state.active.find((a) => a.id === id) || {}).text;
    const judgeTag = (name, tag) => {
      if (!tag.ts) return; // no value since the start (a restart, or a declared tag): nothing is judged (#263)
      // #263: a bad or stale tag never raises or clears a process alarm; it raises one communication alarm
      const comm = { tag: name, id: `${name}:comm`, priority: 2, severity: SEVERITIES[1] };
      if (tag.quality === 'bad' || tag.stale) {
        for (const r of byTag.get(name)) {
          clearTimeout(pending.get(r.id)); // the condition was not seen for the whole delay
          pending.delete(r.id);
        }
        if (!isUp(comm.id)) raise(comm, tag, `${name}: ${tag.quality === 'bad' ? 'bad quality' : 'no data'}`);
        return;
      }
      if (isUp(comm.id)) {
        const text = textOf(comm.id);
        apply({ id: comm.id, active: false });
        out(comm, 'cleared', tag.value, tag.quality, null, text);
      }
      for (const r of byTag.get(name) || []) {
        const up = isUp(r.id);
        const on = judge(r, tag.value, up);
        if (on === null) continue; // not a value this rule can judge: it keeps its state
        if (on && !up && !r.onDelay) raise(r, tag);
        else if (on && !up && !pending.has(r.id)) {
          const timer = setTimeout(() => {
            pending.delete(r.id);
            const now = hub.tags.get(name); // still on, with the value it has now
            try {
              if (now && now.quality !== 'bad' && !now.stale && judge(r, now.value, false) && !isUp(r.id))
                raise(r, now);
            } catch (err) {
              node.error(err); // outside setTag's try: a failure here must not crash the runtime
            }
          }, r.onDelay * 1000);
          pending.set(r.id, timer);
        } else if (!on) {
          clearTimeout(pending.get(r.id));
          pending.delete(r.id);
          if (up) {
            const text = textOf(r.id);
            apply({ id: r.id, active: false });
            out(r, 'cleared', tag.value, tag.quality, null, text);
          }
        }
      }
    };
    // Acknowledge one alarm id or '*' (the alarm list's Ack / Ack all, #264). Returns how many were acknowledged.
    entry.ack = (which, clientId) => {
      const { state: next, acked } = ackAlarms(state, which, { maxHistory: cap() });
      if (!acked.length) return 0;
      state = entry.state = next;
      persistSoon();
      showStatus();
      notify();
      for (const a of acked) {
        // a removed rule's alarm: its id `<tag>:<when><limit>` still names the tag (a limit has no ':')
        const r = byId.get(a.id) || {
          tag: a.id.slice(0, a.id.lastIndexOf(':')),
          id: a.id,
          priority: SEVERITIES.indexOf(a.severity) + 1,
          severity: a.severity,
          text: a.text,
        };
        out(r, 'acknowledged', null, null, clientId, a.text);
      }
      return acked.length;
    };

    hub.alarmRules.set(node.id, entry);
    for (const name of byTag.keys()) {
      if (!hub.tagWatchers.has(name)) hub.tagWatchers.set(name, new Set());
      hub.tagWatchers.get(name).add(judgeTag);
    }
    showStatus();
    notify(); // lists deployed before this node (or while it was redeployed) pick it up
    // a tag that has a value already (a redeploy) is judged now; after a restart the table is empty: no judgement yet
    for (const name of byTag.keys()) {
      const tag = hub.tags.get(name);
      if (tag && tag.ts) judgeTag(name, tag);
    }

    node.on('close', (removed, done) => {
      for (const timer of pending.values()) clearTimeout(timer);
      for (const name of byTag.keys()) {
        const set = hub.tagWatchers.get(name);
        set.delete(judgeTag);
        if (!set.size) hub.tagWatchers.delete(name);
      }
      if (hub.alarmRules.get(node.id) === entry) hub.alarmRules.delete(node.id);
      if (removed) notify(); // deleted: its lists empty out
      if (persistTimer) return writeState(done); // #83: a write still in its throttle window is not lost
      if (done) done();
    });
  }
  RED.nodes.registerType('tessera-alarm-rules', AlarmRulesNode);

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
    // #264: with a Source the list is a view of a tessera-alarm-rules node: it keeps nothing of its own and ignores the flow
    stateless: (c) => !!c.source,
    setup(w) {
      const source = w.config.source;
      if (!source) return;
      // the rules node calls this whenever its state changes, and at its start; a list resolves it lazily (any deploy order)
      w.sync = () => {
        const e = hub.alarmRules.get(source);
        w.node.status(e ? {} : { fill: 'yellow', shape: 'ring', text: 'source is not an alarm rules node' });
        w.setState(
          e
            ? { active: e.state.active, history: e.state.history.slice(0, w.def.props.maxHistory) }
            : { active: [], history: [] },
        );
      };
      w.sync();
    },
    message(msg, w) {
      // msg.reset works with or without a payload (input() only runs with one)
      if (msg.reset === true && !w.config.source) w.setState({ active: [], history: [] }, msg);
    },
    input(msg, w) {
      if (w.config.source || msg.reset === true || msg.payload === null || msg.payload === undefined) return;
      w.setState(applyAlarms(w.state, msg.payload, { maxHistory: w.def.props.maxHistory }), msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'ack' || !w.def.props.ackable || value === undefined || value === null) return;
      if (w.config.source) {
        // the rules node owns the alarms: it updates every bound list and emits the acknowledge
        const e = hub.alarmRules.get(w.config.source);
        if (e) e.ack(value, clientId);
        return;
      }
      const { state, acked } = ackAlarms(w.state, value, { maxHistory: w.def.props.maxHistory });
      if (!acked.length) return;
      w.setState(state);
      for (const a of acked) w.emit({ ...a }, clientId);
    },
  });
};

// For tests.
module.exports.alarms = { applyAlarms, ackAlarms, SEVERITIES };
module.exports.rules = { cleanRules, judge };
