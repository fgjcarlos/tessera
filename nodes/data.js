'use strict';
// Node set `tessera-data`: table, alarm list.
// See nodes/lib/hub.js for the shared hub and widget factory.

const { isDeepStrictEqual } = require('node:util');
const vm = require('node:vm');
const crypto = require('node:crypto');
const path = require('node:path');
const tessera = require('./lib/hub');
const historyStores = require('./lib/history-store');
const schedule = require('./lib/shared/schedule'); // #295
const alarmFigures = require('./lib/alarm-figures'); // #464
const { prefixOf, isUnder, showSource } = require('./lib/alarm-source'); // #461
const access = require('./lib/access'); // #84 roles: who may shelve (#292), who may edit a table (#289)
const { fieldOptions } = require('./lib/shared/form');
const sharedCheckCell = require('./lib/shared/tableEdit').checkCell; // #289: the browser's own rules, run again on every edit
const { cleanActions, actionState } = require('./lib/shared/tableActions'); // #290: row action buttons, the same rules in the browser
const fullMatch = (pattern) => new RegExp(`^(?:${pattern})$`); // like an HTML pattern: the whole value

// #289: the pattern of a column is the author's, the value is the browser's: a crafted value can make a pattern such
// as (a+)+ run for minutes and block the event loop. The server runs it with a time limit; one that does not finish
// counts as not matching. One sandbox per pattern, kept (a column has one): the cache is cleared when it grows.
const PATTERN_MS = 50;
const sandboxes = new Map(); // source -> { context, script }
const script = new vm.Script('re.test(value)');
function boundedMatch(re, value) {
  let box = sandboxes.get(re.source);
  if (!box) {
    if (sandboxes.size >= 200) sandboxes.clear();
    box = vm.createContext({ re, value: '' });
    sandboxes.set(re.source, box);
  }
  box.value = value;
  try {
    return script.runInContext(box, { timeout: PATTERN_MS });
  } catch {
    return false;
  }
}
const checkCell = (col, raw) => sharedCheckCell(col, raw, boundedMatch);

// ------------------------------------------------------------ alarm list
// Alarms follow the usual HMI life cycle (ISA-18.2): raised → acknowledged
// and/or cleared. An alarm that clears before anyone acknowledges it stays in
// the list (shown as cleared) until it is acknowledged; then it moves to the
// history. Pure functions, exported for the tests.
const SEVERITIES = ['critical', 'major', 'minor', 'info'];
const MAX_ACTIVE = 1000;
const SHELVE_CHOICES = [15, 60, 240, 480]; // minutes (#292): the only durations a list offers; a rules node's shelveMax cuts them
const SHELVE_REASON_MAX = 200;
const ESCALATION_LEVELS = 3; // #294: at most 3 levels of escalation per priority
const MAX_TIMER_MS = 2 ** 31 - 1; // a longer setTimeout fires at once: a far expiry waits in steps
// a stored shelve is data from disk: whatever is not a finite time is no time
const finiteOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function toTime(v) {
  if (v === undefined || v === null || v === '') return null;
  const t = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

// #329: the history keeps up to `max` alarms and, apart, up to `max` event entries (shelved, unshelved, escalated):
// a noisy alarm shelved and escalated many times pushes no real alarm out. Newest first, order kept.
function capHistory(history, max) {
  let alarms = 0;
  let events = 0;
  return history.filter((h) => (h?.kind ? ++events : ++alarms) <= max);
}

/**
 * Applies one msg.payload (an alarm object or an array of them) to the state
 * `{ active, history }`. Returns the new state and the alarms acknowledged. `groups` (a rules node, #293): an alarm
 * with a `group` is first-out when no other alarm of the group is in the list (a cleared one waits there for its ack).
 */
function applyAlarms(state, payload, { maxHistory = 50, now = Date.now(), groups = false, ackUser } = {}) {
  const active = state.active.map((a) => ({ ...a }));
  let history = state.history.slice();
  const toHistory = (a) => {
    active.splice(active.indexOf(a), 1);
    history = capHistory([a, ...history], maxHistory);
  };
  const addToHistory = (entry) => (history = capHistory([entry, ...history], maxHistory));
  const items = Array.isArray(payload) ? payload : [payload];
  for (const m of items) {
    if (!m || typeof m !== 'object' || m.id === undefined || m.id === null || m.id === '') continue;
    const id = String(m.id);
    const a = active.find((x) => x.id === id);
    if (m.active === false || m.active === 'false') {
      if (!a || a.cleared) continue;
      a.cleared = true;
      a.clearTime = toTime(m.time) || now;
      if (a.shelved) {
        // #292: an alarm that clears while shelved follows its normal lifecycle; its shelve ends
        addToHistory(shelfEntry(a, 'unshelved', { ...a.shelved, user: null, reason: 'cleared' }, now));
        delete a.shelved;
      }
      if (a.ack) toHistory(a);
    } else if (m.ack === true && m.text === undefined && m.severity === undefined) {
      if (!a || a.ack) continue;
      a.ack = true;
      a.ackTime = now;
      if (ackUser !== undefined) a.ackUser = ackUser; // #302: who, from the browser that acknowledged (null: anonymous)
      if (a.cleared) toHistory(a);
    } else if (a && !a.cleared) {
      // still active: update what it says, keep its time and acknowledgement
      if (m.text !== undefined) a.text = String(m.text);
      if (SEVERITIES.includes(m.severity)) a.severity = m.severity;
    } else {
      // new, or raised again after clearing: a new occurrence; the cleared, unacknowledged one ends in history (#259)
      if (a) toHistory(a);
      const group = groups && typeof m.group === 'string' ? m.group.trim() : '';
      active.push({
        id,
        severity: SEVERITIES.includes(m.severity) ? m.severity : 'major',
        text: m.text === undefined || m.text === null ? id : String(m.text),
        time: toTime(m.time) || now,
        ack: false,
        ackTime: null,
        cleared: false,
        clearTime: null,
        ...(groups && m.cond && { cond: m.cond }), // #322: only a rules node sets it, as the group
        ...(group && { group, ...(!active.some((x) => x.group === group) && { firstOut: true }) }),
      });
      if (active.length > MAX_ACTIVE) active.shift();
    }
  }
  return { active, history };
}

// A shelve/unshelve entry of the history (#292): it names the alarm and who, why and until when.
const shelfEntry = (a, kind, { user, reason, until }, now) => ({
  id: a.id,
  kind,
  severity: a.severity,
  text: a.text,
  ...(a.cond && { cond: a.cond }),
  time: now,
  user: user ?? null,
  reason: reason ?? null,
  until: finiteOrNull(until),
});

/** Shelves one active alarm (#292) until `until`: { state } or null when there is no such alarm, or it is cleared or shelved. */
function shelveAlarm(state, id, { until, reason, user }, { maxHistory = 50, now = Date.now() } = {}) {
  const a = state.active.find((x) => x.id === id);
  if (!a || a.cleared || a.shelved) return null;
  const shelved = { time: now, until, user, reason };
  return {
    state: {
      active: state.active.map((x) => (x === a ? { ...a, shelved } : x)),
      history: capHistory([shelfEntry(a, 'shelved', shelved, now), ...state.history], maxHistory),
    },
  };
}

// the ms a shelve held by `now`: it never counts past its `until` (a shelve that ended while Node-RED was down)
// escalation counters are data from disk (#294): the time held is within the alarm's life, the level is 1-3 or none
const validLevel = (l) => Number.isInteger(l) && l >= 1 && l <= ESCALATION_LEVELS;
const heldClamp = (ms, a, now) =>
  Math.min(Math.max(finiteOrNull(ms) ?? 0, 0), Math.max(0, now - (finiteOrNull(a.time) ?? now)));
const heldMs = ({ time, until }, now) =>
  Math.max(0, Math.min(now, finiteOrNull(until) ?? now) - (finiteOrNull(time) ?? now));

/**
 * Takes the shelve off an alarm (#292): { state } or null when it is not shelved. `reason` is 'manual' or 'expired'.
 * `count` (an alarm that escalates, #294) adds the time it was shelved to `shelvedMs`: that time does not count.
 */
function unshelveAlarm(state, id, { user, reason }, { maxHistory = 50, now = Date.now(), count = false } = {}) {
  const a = state.active.find((x) => x.id === id && x.shelved);
  if (!a) return null;
  const { shelved, ...rest } = a;
  if (count) rest.shelvedMs = heldClamp((finiteOrNull(a.shelvedMs) ?? 0) + heldMs(shelved, now), a, now);
  return {
    state: {
      active: state.active.map((x) => (x === a ? rest : x)),
      history: capHistory(
        [shelfEntry(a, 'unshelved', { ...shelved, user, reason }, now), ...state.history],
        maxHistory,
      ),
    },
  };
}

/** Escalates one alarm (#294) to `level` after `elapsed` minutes: the new state, with the entry in the history. */
function escalateAlarm(state, id, level, elapsed, { maxHistory = 50, now = Date.now() } = {}) {
  const a = state.active.find((x) => x.id === id);
  const cond = a.cond && { cond: a.cond };
  const entry = { id, kind: 'escalated', severity: a.severity, text: a.text, ...cond, time: now, level, elapsed };
  return {
    active: state.active.map((x) => (x === a ? { ...a, level } : x)),
    history: capHistory([entry, ...state.history], maxHistory),
  };
}

/**
 * The escalation levels of one priority as the editor saves them (#294): up to 3 strictly increasing positive numbers of
 * minutes since the alarm was raised, as text ("5, 15, 30") or one number. Blank → no levels; → { minutes } or { error }.
 */
function cleanEscalation(v) {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return { minutes: [] };
  const parts = typeof v === 'number' ? [v] : typeof v === 'string' ? v.split(',').map((x) => x.trim()) : null;
  const minutes = parts?.map((x) => (typeof x === 'number' ? x : x === '' ? NaN : Number(x)));
  if (!minutes?.every((m) => Number.isFinite(m) && m > 0))
    return { error: 'the levels are not positive numbers of minutes' };
  if (minutes.length > ESCALATION_LEVELS) return { error: `more than ${ESCALATION_LEVELS} levels` };
  if (minutes.some((m, i) => i && m <= minutes[i - 1])) return { error: 'the levels are not increasing' };
  return { minutes };
}

/**
 * Acknowledges one alarm (id) or every unacknowledged one ('*', shelved ones apart: they are out of sight), by `user`
 * (a name, null: anonymous; #302), of those `only(id)` takes (a list of one machine, #461). Returns { state, acked }.
 */
function ackAlarms(state, which, { maxHistory = 50, now = Date.now(), user = null, only = () => true } = {}) {
  const ids = state.active
    .filter((a) => !a.ack && (which === '*' ? !a.shelved : a.id === String(which)) && only(a.id))
    .map((a) => a.id);
  const next = applyAlarms(
    state,
    ids.map((id) => ({ id, ack: true })),
    { maxHistory, now, ackUser: user },
  );
  const acked = state.active
    .filter((a) => ids.includes(a.id))
    .map((a) => ({ ...a, ack: true, ackTime: now, ackUser: user }));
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
    const group = typeof r.group === 'string' ? r.group.trim() : ''; // #293: the first-out group, free text
    // #380: "only while" conditions on other tags, all of them (AND); each true for its own delay (s) before it counts
    if (r.while != null && !Array.isArray(r.while)) return reject('the conditions are not a list');
    const conds = [];
    for (const [k, c] of (r.while || []).entries()) {
      const why = (reason) => reject(`condition ${k + 1}: ${reason}`);
      if (!c || typeof c !== 'object') return why('not a condition');
      const ctag = typeof c.tag === 'string' ? c.tag.trim() : '';
      if (!ctag) return why('no tag');
      const cwhen = typeof c.when === 'string' ? c.when.trim() : '';
      if (!WHEN.includes(cwhen)) return why(`unknown comparison "${cwhen}"`);
      const climit = cwhen !== 'true' && cwhen !== 'false' ? ruleNumber(c.limit, NaN) : null;
      if (Number.isNaN(climit)) return why('the limit is not a number');
      const delay = ruleNumber(c.delay, 0);
      if (!(delay >= 0)) return why('the delay is not a number ≥ 0');
      conds.push({ tag: ctag, when: cwhen, limit: climit, delay });
    }
    const id = `${tag}:${when}${compares ? limit : ''}`;
    if (ids.has(id)) return reject(`a second rule ${id}`);
    ids.add(id);
    const text =
      typeof r.text === 'string' && r.text.trim() ? r.text.trim() : `${tag} ${when}${compares ? ` ${limit}` : ''}`;
    rules.push({
      id,
      tag,
      when,
      limit,
      deadband,
      onDelay,
      priority,
      severity: SEVERITIES[priority - 1],
      text,
      ...(group && { group }),
      ...(conds.length && { while: conds }),
      // #322: limit, delay and enabled may be changed at runtime; autoText: the text follows the limit
      ...(r.adjustable === true && { adjustable: true, autoText: !(typeof r.text === 'string' && r.text.trim()) }),
    });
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

// ------------------------------------------------------------ tag history (#266)
const DAY = 864e5;
const HISTORY_FLUSH_MS = 5000; // the buffer is written every 5 s...
const HISTORY_FLUSH_AT = 500; // ...or at 500 samples
const HISTORY_BUFFER_MAX = 10000; // what waits in memory while a store fails: the oldest samples go first

/**
 * History rows as the editor saves them → { rows, rejected: [{ row, reason }] }. A row is { tag, prefix, mode, deadband,
 * interval }; for a `prefix/*` row `tag` is the prefix with its slash and `prefix` is true. The first row of a tag wins.
 */
function cleanRows(list) {
  const rows = [];
  const rejected = [];
  const seen = new Set();
  (Array.isArray(list) ? list : []).forEach((r, i) => {
    const reject = (reason) => rejected.push({ row: i + 1, reason });
    if (!r || typeof r !== 'object') return reject('not a row');
    let tag = typeof r.tag === 'string' ? r.tag.trim() : '';
    if (!tag) return reject('no tag');
    const prefix = tag.endsWith('/*');
    if (prefix) tag = tag.slice(0, -1);
    if (prefix && tag.length < 2) return reject('no prefix before /*');
    if (tag.includes('*')) return reject('a * is only allowed as the last /*');
    const mode = typeof r.mode === 'string' && r.mode.trim() ? r.mode.trim() : 'change';
    if (mode !== 'change' && mode !== 'periodic') return reject(`unknown mode "${mode}"`);
    const deadband = ruleNumber(r.deadband, 0);
    if (!(deadband >= 0)) return reject('the deadband is not a number \u2265 0');
    let interval = ruleNumber(r.interval, 10);
    if (!(interval >= 1)) {
      if (mode === 'periodic') return reject('the interval is not a number \u2265 1 (seconds)');
      interval = 10;
    }
    // #299: its own Keep (days, blank = the node's) and how a long range is reduced
    let keep = null;
    if (!(r.keep == null || (typeof r.keep === 'string' && !r.keep.trim()))) {
      keep = ruleNumber(r.keep, NaN);
      if (!(keep > 0)) return reject('keep is not a number of days > 0');
    }
    const agg = typeof r.agg === 'string' && r.agg.trim() ? r.agg.trim() : 'minmax';
    if (!historyStores.AGGS.includes(agg)) return reject(`unknown aggregation "${agg}"`);
    const key = `${prefix}:${tag}`;
    if (seen.has(key)) return reject(`a second row for ${tag}${prefix ? '*' : ''}`);
    seen.add(key);
    rows.push({ tag, prefix, mode, deadband, interval, keep, agg });
  });
  return { rows, rejected };
}

module.exports = function (RED) {
  const { hub, defineWidget, deleted, num, pick } = tessera(RED);
  // #302: an operator's ack, shelve or unshelve goes to the audit log (a failed write waits there and is only warned)
  const nameOf = (clientId) => hub.clients.get(clientId)?.user?.name ?? null;
  const auditAlarm = (node, action, a, user, extra) =>
    hub
      .audit({ kind: 'alarm', action, node, alarm: a.id, text: a.text, user: user ? { name: user } : null, ...extra })
      .catch(() => {});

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
    // #294: per priority, the ms after the alarm was raised at which each level is due; an invalid list gives none
    const escLevels = {};
    for (const p of [1, 2, 3, 4]) {
      const { minutes, error } = cleanEscalation(config[`escalateP${p}`]);
      if (error) node.warn(`tessera-alarm-rules: escalation of priority ${p} ignored (${error})`);
      else if (minutes.length) escLevels[p] = minutes.map((m) => Math.round(m * 60000));
    }
    // #292: what a bound list may offer. shelveMax is in hours (blank or invalid: 8); the choices are the fixed ones up to it
    const maxHours = ruleNumber(config.shelveMax, 8);
    const shelveRoles = access.pageRoles(config.shelveRoles);
    // roles that name nobody (`', ,'`, `5`) leave no choice: nobody may shelve, so the list offers nothing
    const offer = {
      choices:
        access.restricts(shelveRoles) && !shelveRoles.length
          ? []
          : SHELVE_CHOICES.filter((m) => m <= (maxHours >= 0 ? maxHours : 8) * 60),
      roles: [...shelveRoles],
    };
    const byTag = new Map();
    for (const r of rules) byTag.set(r.tag, [...(byTag.get(r.tag) || []), r]);
    // #264: the largest maxHistory of the alarm lists bound to this node (their Source), at most 1000. Lists of one
    // machine each (#461) share this history: there is room for what all of them ask for
    const bound = (...kinds) =>
      [...hub.widgets.values()].filter((w) => kinds.includes(w.def.type) && w.config.source === node.id);
    const boundLists = () => bound('alarms');
    const cap = () => {
      const lists = boundLists();
      if (!lists.length) return RULES_MAX_HISTORY;
      const most = new Map(); // prefix -> the largest of its lists
      for (const w of lists) {
        const prefix = prefixOf(w.config);
        most.set(prefix, Math.max(most.get(prefix) ?? 0, Number(w.def.props.maxHistory) || 0));
      }
      const whole = most.get('') ?? 0;
      const parts = [...most.values()].reduce((sum, n) => sum + n, -whole);
      return Math.min(1000, Math.max(whole, parts));
    };

    // #83, as defineWidget: '' inherits the dashboard default, 'yes' / 'no' override it
    const ctx = typeof node.context === 'function' ? node.context() : null;
    const persist =
      !!ctx && (config.persist === 'yes' ? true : config.persist === 'no' ? false : hub.app?.persistDefault !== false);
    let state = { active: [], history: [] };
    let dirty = false; // the load changed what was stored: write it again
    if (persist) {
      const saved = ctx.get('state');
      if (saved && Array.isArray(saved.active) && Array.isArray(saved.history)) {
        const now = Date.now();
        // #293: a first-out mark needs a group (trimmed text) and is exactly true; active alarms and the history entries
        const markSane = (a) => {
          if (!a || typeof a !== 'object' || !('group' in a || 'firstOut' in a)) return a;
          const next = { ...a };
          if (typeof next.group === 'string' && next.group.trim()) next.group = next.group.trim();
          else delete next.group;
          if (!next.group || next.firstOut !== true) delete next.firstOut;
          return isDeepStrictEqual(next, a) ? a : next;
        };
        const sane = (a) => {
          if (!a || typeof a !== 'object' || !('level' in a || 'shelvedMs' in a)) return a;
          const next = { ...a };
          if ('level' in next && !validLevel(next.level)) delete next.level;
          if ('shelvedMs' in next) next.shelvedMs = heldClamp(next.shelvedMs, next, now);
          return isDeepStrictEqual(next, a) ? a : next;
        };
        let active = saved.active.map(sane).map(markSane);
        let history = saved.history.map(markSane);
        // a grouped alarm cleared and acknowledged is over: it would hold its group for ever, so it goes to the history
        const over = active.filter((a) => a?.group && a.cleared && a.ack);
        if (over.length) {
          active = active.filter((a) => !over.includes(a));
          history = capHistory([...over.reverse(), ...history], cap());
          dirty = true;
        }
        // one first-out per group: only the first stored one keeps it
        const held = new Set();
        active = active.map((a) => {
          if (!a?.firstOut) return a;
          if (!held.has(a.group)) return held.add(a.group) && a;
          const { firstOut: _, ...rest } = a;
          return rest;
        });
        state = { ...saved, active, history };
      }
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
    if (orphans.length || dirty) persistSoon(); // the silent clear is kept even if nothing else changes
    const showStatus = () => {
      const n = state.active.filter((a) => !a.cleared).length;
      const shelved = state.active.filter((a) => a.shelved).length;
      node.status(
        n
          ? { fill: 'red', shape: 'dot', text: `${n} active${shelved ? `, ${shelved} shelved` : ''}` }
          : { fill: 'green', shape: 'ring', text: `${rules.length} rules, none active` },
      );
    };
    // #332: an active alarm names its rule, not its tag: the tag of a rule id, or of a communication alarm
    const tagOf = (id) => byId.get(id)?.tag ?? (id.endsWith(':comm') ? id.slice(0, -':comm'.length) : undefined);
    // #480: who may acknowledge, in every bound list. Their browsers learn it with an `init`, sent here and at the close
    const ackRoles = access.pageRoles(config.ackRoles);
    if (access.restricts(ackRoles)) hub.scheduleInit();
    const entry = { state, offer, tagOf, ackRoles };
    // #461: the alarms of one machine, for the widgets that take only those. A removed rule's alarm keeps its tag in its id
    entry.has = (id, prefix) => isUnder(tagOf(id) ?? id.slice(0, id.lastIndexOf(':')), prefix);
    entry.covers = (prefix) => !prefix || rules.some((r) => isUnder(r.tag, prefix));
    // each bound list shows the state again; a bound tessera-audio (#287) learns what is unacknowledged
    const notify = () => bound('alarms', 'audio', 'equipment', 'synoptic').forEach((w) => w.sync?.());
    const commit = (next) => {
      state = entry.state = next;
      persistSoon();
      showStatus();
      notify();
      syncEsc(); // an ack, a clear, a shelve or a re-raise changes what is due
    };
    const shelfTimers = new Map(); // alarm id -> the timer of its expiry (#292)
    const escTimers = new Map(); // alarm id -> { t, key }: the timer of its next level (#294)
    const stopShelf = (id) => {
      clearTimeout(shelfTimers.get(id));
      shelfTimers.delete(id);
    };
    const apply = (payload) => {
      const shelved = state.active.filter((a) => a.shelved);
      commit(applyAlarms(state, payload, { maxHistory: cap(), groups: true }));
      for (const a of shelved) {
        if (state.active.some((x) => x.id === a.id && x.shelved)) continue;
        stopShelf(a.id); // it cleared: its shelve ended with it
        out(ruleOf(a), 'unshelved', null, null, null, a.text, {
          ...markOf(a),
          user: null,
          reason: 'cleared',
          until: finiteOrNull(a.shelved.until),
        });
      }
    };
    // Escalation (#294): the time counts while the alarm is active, unacknowledged and not shelved. The count is
    // time - shelvedMs, so it survives a restart with the alarm; level is how far it got. syncEsc arms one timer per
    // alarm for its next level, and re-arms it whenever what is due changes.
    const levelOf = (a) => (validLevel(a.level) ? a.level : 0);
    const levelsFor = (a) => escLevels[ruleOf(a).priority] || [];
    const nextDue = (a) => {
      const time = finiteOrNull(a.time);
      if (a.cleared || a.ack || a.shelved || time === null || levelOf(a) >= levelsFor(a).length) return null;
      return time + heldClamp(a.shelvedMs, a, Date.now()) + levelsFor(a)[levelOf(a)];
    };
    const escalate = (id) => {
      const a = state.active.find((x) => x.id === id);
      const now = Date.now();
      const due = a && nextDue(a);
      if (due == null || !(due <= now)) return; // null: cleared, acknowledged or shelved (null <= now is true in JS)
      const counted = now - a.time - heldClamp(a.shelvedMs, a, now);
      // after a restart (or a late timer) several levels may be past: only the highest reached is escalated
      const level = levelsFor(a).filter((ms) => counted >= ms).length;
      const elapsed = Math.round(counted / 600) / 100; // minutes, 2 decimals
      commit(escalateAlarm(state, id, level, elapsed, { maxHistory: cap(), now }));
      out(ruleOf(a), 'escalated', null, null, null, a.text, { ...markOf(a), level, elapsed });
    };
    const armEsc = (id, key, due) => {
      const t = setTimeout(
        () => {
          escTimers.delete(id);
          try {
            if (due > Date.now()) return armEsc(id, key, due); // woke early (a far level, or the timer is a ms short)
            escalate(id);
          } catch (err) {
            node.error(err); // a timer is outside any input handler: a failure here must not crash the runtime
          }
        },
        Math.min(Math.max(0, due - Date.now()), MAX_TIMER_MS),
      );
      t.unref();
      escTimers.set(id, { t, key });
    };
    function syncEsc() {
      const live = new Set();
      for (const a of state.active) {
        const due = nextDue(a);
        if (due === null) continue;
        live.add(a.id);
        const key = `${a.time}:${levelOf(a)}:${due}`;
        if (escTimers.get(a.id)?.key === key) continue;
        if (escTimers.has(a.id)) clearTimeout(escTimers.get(a.id).t);
        armEsc(a.id, key, due);
      }
      for (const [id, e] of escTimers)
        if (!live.has(id)) {
          clearTimeout(e.t);
          escTimers.delete(id);
        }
    }
    // a removed rule's alarm: its id `<tag>:<when><limit>` still names the tag (a limit has no ':')
    const ruleOf = (a) =>
      byId.get(a.id) || {
        tag: a.id.slice(0, a.id.lastIndexOf(':')),
        id: a.id,
        priority: SEVERITIES.indexOf(a.severity) + 1,
        severity: a.severity,
        text: a.text,
      };
    // #293: what the messages of a grouped alarm add: its group, and firstOut when it is the first-out
    const markOf = (a) => (a?.group ? { group: a.group, ...(a.firstOut === true && { firstOut: true }) } : undefined);
    // #464: the figures nodes of this one: each change, or null when the node starts with the alarms it kept
    const tell = (event) => {
      for (const watcher of hub.alarmWatchers.get(node.id) || []) watcher(event);
    };
    const out = (r, what, value, quality, clientId, text = r.text, extra) => {
      const payload = {
        tag: r.tag,
        rule: r.id,
        state: what,
        priority: r.priority,
        severity: r.severity,
        text,
        value,
        quality,
        ts: Date.now(),
        user: null,
        ...extra, // acknowledged (#302), shelved and unshelved (#292): the user who did it; also reason and until
      };
      tell({ ...payload }); // before the flow can change the message
      node.send({
        payload,
        topic: config.topic || r.tag,
        ...(clientId ? { _client: hub.clientRef(clientId) } : {}),
      });
    };
    const isUp = (id) => state.active.some((a) => a.id === id && !a.cleared);
    const pending = new Map(); // rule id -> onDelay timer
    // #322: what a rule compares with now; the list shows it instead of the id (which keeps the editor's limit when the
    // rule is adjustable), for every rule so the rows read the same
    // #380: with conditions, `<main> · while <cond> and <cond>`, a condition with its delay as `for N s`
    const said = (c) => `${c.tag} ${c.when}${c.limit === null ? '' : ` ${c.limit}`}`;
    const condOf = (r) =>
      r.while
        ? `${said(r)} · while ${r.while.map((c) => said(c) + (c.delay ? ` for ${c.delay} s` : '')).join(' and ')}`
        : r.limit !== null
          ? said(r)
          : undefined;
    const UNCERTAIN = ' (uncertain)';
    const raise = (r, tag, text = r.text + (tag.quality === 'uncertain' ? UNCERTAIN : '')) => {
      apply({ id: r.id, text, severity: r.severity, group: r.group, cond: condOf(r) });
      out(r, 'raised', tag.value, tag.quality, null, text, markOf(state.active.find((a) => a.id === r.id)));
    };
    const textOf = (id) => (state.active.find((a) => a.id === id) || {}).text;
    // #380: the "only while" conditions. `since` keeps when each one was last seen turning true (by tag, comparison and
    // limit, shared by the rules that have it); a bad, stale or missing value leaves it as it was.
    const since = new Map();
    const keyOf = (c) => `${c.tag}\u0000${c.when}${c.limit === null ? '' : c.limit}`;
    const byCond = new Map(); // condition tag -> the rules that have a condition on it
    for (const r of rules)
      for (const c of r.while || [])
        if (!byCond.get(c.tag)?.includes(r)) byCond.set(c.tag, [...(byCond.get(c.tag) || []), r]);
    const judgeable = (t) => t && t.ts && t.quality !== 'bad' && !t.stale;
    const seeCond = (c, t, at) => {
      const on = judgeable(t) ? judge(c, t.value, false) : null;
      if (on === false) since.delete(keyOf(c));
      else if (on && !since.has(keyOf(c))) since.set(keyOf(c), at);
    };
    // 'open' (every condition held for its delay), 'unknown' (one can't be judged, none is off) or the ms until it opens
    // (Infinity: one is off)
    const gateOf = (r, now = Date.now()) => {
      let unknown = false;
      let wait = 0;
      for (const c of r.while || []) {
        const t = hub.tags.get(c.tag);
        const on = judgeable(t) ? judge(c, t.value, false) : null;
        if (on === false) return Infinity;
        if (on === null || !since.has(keyOf(c))) unknown = true;
        else wait = Math.max(wait, since.get(keyOf(c)) + c.delay * 1000 - now);
      }
      return wait > 0 ? wait : unknown ? 'unknown' : 'open';
    };
    const gateTimers = new Map(); // rule id -> the timer that judges it again when its conditions have held long enough
    const stopGate = (id) => {
      clearTimeout(gateTimers.get(id));
      gateTimers.delete(id);
    };
    // judge a rule again with its tag's value now, when it has one that can be judged
    const rejudge = (r) => {
      const t = hub.tags.get(r.tag);
      if (judgeable(t)) judgeRule(r, t);
    };
    const clearRule = (r, tag) => {
      clearTimeout(pending.get(r.id));
      pending.delete(r.id);
      if (isUp(r.id)) {
        const was = state.active.find((a) => a.id === r.id);
        apply({ id: r.id, active: false });
        out(r, 'cleared', tag.value, tag.quality, null, was.text, markOf(was));
      }
    };
    function judgeRule(r, tag) {
      if (r.enabled === false) return; // #322: switched off at runtime
      const up = isUp(r.id);
      const on = judge(r, tag.value, up);
      if (on === null) return; // not a value this rule can judge: it keeps its state
      const gate = on ? gateOf(r) : 'open';
      if (on && gate === 'unknown') return; // #380: a condition that can't be judged holds the state
      stopGate(r.id);
      if (typeof gate === 'number' && gate !== Infinity) {
        const timer = setTimeout(() => {
          gateTimers.delete(r.id);
          try {
            rejudge(r);
          } catch (err) {
            node.error(err); // a timer is outside any input handler: a failure here must not crash the runtime
          }
        }, gate);
        timer.unref?.();
        gateTimers.set(r.id, timer);
      }
      // still counting a condition's delay: nothing new is raised, but an active alarm (kept across a restart) is held
      if (on && up && gate !== 'open' && gate !== Infinity) return;
      if (!on || gate !== 'open') return clearRule(r, tag);
      if (!up && !r.onDelay) raise(r, tag);
      else if (!up && !pending.has(r.id)) {
        const timer = setTimeout(() => {
          pending.delete(r.id);
          const now = hub.tags.get(r.tag); // still on, with the value it has now
          try {
            if (judgeable(now) && judge(r, now.value, false) && gateOf(r) === 'open' && !isUp(r.id)) raise(r, now);
          } catch (err) {
            node.error(err); // outside setTag's try: a failure here must not crash the runtime
          }
        }, r.onDelay * 1000);
        pending.set(r.id, timer);
      }
    }
    // the watcher of every tag this node reads: a rule's own tag, and (#380) the tags of the conditions
    const watch = (name, tag) => {
      for (const r of byCond.get(name) || []) for (const c of r.while) if (c.tag === name) seeCond(c, tag, Date.now());
      if (byTag.has(name)) judgeTag(name, tag);
      for (const r of byCond.get(name) || []) if (r.tag !== name) rejudge(r);
    };
    const judgeTag = (name, tag) => {
      if (!tag.ts) return; // no value since the start (a restart, or a declared tag): nothing is judged (#263)
      // #263: a bad or stale tag never raises or clears a process alarm; it raises one communication alarm
      const comm = { tag: name, id: `${name}:comm`, limit: null, priority: 2, severity: SEVERITIES[1] }; // no condition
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
      for (const r of byTag.get(name) || []) judgeRule(r, tag);
    };
    // Acknowledge one alarm id or '*' (the alarm list's Ack / Ack all, #264), of those under `prefix` (#461). Returns how
    // many were acknowledged.
    entry.ack = (which, clientId, prefix = '') => {
      const user = nameOf(clientId);
      const only = (id) => entry.has(id, prefix);
      const { state: next, acked } = ackAlarms(state, which, { maxHistory: cap(), user, only });
      if (!acked.length) return 0;
      commit(next);
      for (const a of acked) {
        out(ruleOf(a), 'acknowledged', null, null, clientId, a.text, { ...markOf(a), user });
        auditAlarm(node.id, 'acknowledged', a, user);
      }
      return acked.length;
    };

    // Shelving (#292, ISA-18.2) from a bound alarm list. Every request is checked here, whatever the browser showed: the
    // role (shelveRoles, with the connecting user), the reason, the duration and the alarm. A refused one changes nothing.
    const mayShelve = (clientId) => access.canSee(hub.clients.get(clientId)?.user, shelveRoles);
    const unshelve = (id, reason, user, clientId) => {
      const a = state.active.find((x) => x.id === id && x.shelved);
      const next =
        a && unshelveAlarm(state, id, { user, reason }, { maxHistory: cap(), count: levelsFor(a).length > 0 });
      if (!next) return false;
      stopShelf(id);
      commit(next.state);
      const until = finiteOrNull(a.shelved.until);
      out(ruleOf(a), 'unshelved', null, null, clientId, a.text, { ...markOf(a), user, reason, until });
      auditAlarm(node.id, 'unshelved', a, user, { reason, until });
      return true;
    };
    const armShelf = (id, until) => {
      const t = setTimeout(
        () => {
          shelfTimers.delete(id);
          try {
            if (until > Date.now()) return armShelf(id, until); // woke early (a far expiry, or the timer is a ms short)
            unshelve(id, 'expired', null);
          } catch (err) {
            node.error(err); // a timer is outside any input handler: a failure here must not crash the runtime
          }
        },
        Math.min(Math.max(0, until - Date.now()), MAX_TIMER_MS),
      );
      t.unref();
      shelfTimers.set(id, t);
    };
    // #328: a refused request answers with its reason (a string, for the browser that sent it); a done one with true
    const nobodyMay = access.restricts(shelveRoles) && !shelveRoles.length;
    const notAllowed = (clientId) =>
      nobodyMay
        ? 'Nobody may shelve alarms here'
        : !mayShelve(clientId) && `You need the role ${shelveRoles.join(', ')}`;
    entry.shelve = (id, minutes, reason, clientId) => {
      const text = typeof reason === 'string' ? reason.trim().slice(0, SHELVE_REASON_MAX) : '';
      const a = typeof id === 'string' ? state.active.find((x) => x.id === id) : undefined;
      const why =
        notAllowed(clientId) ||
        (!text && 'Write a reason') ||
        (!offer.choices.includes(minutes) && 'That duration is not offered') ||
        (!a && 'The alarm was not found') ||
        (a.cleared && 'The alarm has cleared') ||
        (a.shelved && 'The alarm is already shelved');
      if (why) return why;
      const now = Date.now();
      const user = nameOf(clientId);
      const until = now + minutes * 60000;
      commit(shelveAlarm(state, id, { until, reason: text, user }, { maxHistory: cap(), now }).state);
      armShelf(id, until);
      out(ruleOf(a), 'shelved', null, null, clientId, a.text, { ...markOf(a), user, reason: text, until });
      auditAlarm(node.id, 'shelved', a, user, { reason: text, until });
      return true;
    };
    entry.unshelve = (id, clientId) => {
      const a = typeof id === 'string' ? state.active.find((x) => x.id === id) : undefined;
      return (
        notAllowed(clientId) ||
        (!a && 'The alarm was not found') ||
        (!a.shelved && 'The alarm is not shelved') ||
        unshelve(id, 'manual', nameOf(clientId), clientId)
      );
    };

    // #322: the alarms still up follow the limit their rule has now, in `cond` and in a default text (which is the same);
    // one that cleared keeps the limit it was raised with
    const relabel = () => {
      const active = state.active.map((a) => {
        const r = a.cleared ? null : byId.get(a.id);
        const cond = r && condOf(r);
        // an alarm stored without `cond` (before #322) keeps showing its id unless its rule is adjustable: state loads unchanged
        if (!r || cond === a.cond || (!a.cond && !r.adjustable)) return a;
        const { cond: was, ...rest } = a;
        if (was && a.text === was) rest.text = r.text;
        else if (was && a.text === was + UNCERTAIN) rest.text = r.text + UNCERTAIN;
        return { ...rest, ...(cond && { cond }) };
      });
      if (active.some((a, i) => a !== state.active[i])) commit({ ...state, active });
    };
    // Runtime adjustment (#322): a rule marked adjustable takes { rule, limit?, onDelay?, enabled? } on the input. The
    // values are kept (with the alarms, under 'adjust') until the rule is no longer adjustable or its id changes.
    let adjusts = {};
    const setRule = (r, v) => {
      if ('limit' in v) r.limit = v.limit;
      if ('onDelay' in v) r.onDelay = v.onDelay;
      if ('enabled' in v) r.enabled = v.enabled;
      if (r.autoText) r.text = `${r.tag} ${r.when}${r.limit === null ? '' : ` ${r.limit}`}`;
    };
    if (persist) {
      const saved = ctx.get('adjust');
      for (const [id, v] of Object.entries(saved && typeof saved === 'object' ? saved : {}))
        if (byId.get(id)?.adjustable) setRule(byId.get(id), (adjusts[id] = v));
      if (saved && Object.keys(saved).length !== Object.keys(adjusts).length) ctx.set('adjust', adjusts);
    }
    const adjustProblem = (p) => {
      if (!p || typeof p !== 'object') return 'the payload is not { rule, limit, onDelay, enabled }';
      const r = byId.get(p.rule);
      if (!r) return `no rule ${p.rule}`;
      if (!r.adjustable) return `the rule ${r.id} is not adjustable`;
      if ('limit' in p && (r.limit === null || Number.isNaN(ruleNumber(p.limit, NaN))))
        return r.limit === null ? `the rule ${r.id} has no limit` : 'the limit is not a number';
      if ('onDelay' in p && !(ruleNumber(p.onDelay, NaN) >= 0)) return 'the delay is not a number ≥ 0';
      if ('enabled' in p && typeof p.enabled !== 'boolean') return 'enabled is not true or false';
      return '';
    };
    node.on('input', (msg, _send, done) => {
      const fail = (why) => (done ? done(new Error(`tessera-alarm-rules: ${why}`)) : node.error(why, msg));
      try {
        const p = msg.payload;
        const why = adjustProblem(p);
        if (why) return fail(why);
        const r = byId.get(p.rule);
        const v = {};
        if ('limit' in p) v.limit = ruleNumber(p.limit, NaN);
        if ('onDelay' in p) v.onDelay = ruleNumber(p.onDelay, NaN);
        if ('enabled' in p) v.enabled = p.enabled;
        const changed = Object.keys(v).length > 0;
        if (changed) {
          setRule(r, v);
          adjusts = { ...adjusts, [r.id]: { ...adjusts[r.id], ...v } };
          if (persist) ctx.set('adjust', adjusts);
          clearTimeout(pending.get(r.id)); // a pending on-delay starts again with the new values
          pending.delete(r.id);
        }
        const user = nameOf(msg._client?.id);
        out(r, 'adjusted', null, null, null, r.text, {
          ...(r.group && { group: r.group }),
          user,
          limit: r.limit,
          onDelay: r.onDelay,
          enabled: r.enabled !== false,
        });
        if (changed && r.enabled === false && isUp(r.id)) {
          const was = state.active.find((a) => a.id === r.id);
          apply({ id: r.id, active: false });
          out(r, 'cleared', null, null, null, was.text, markOf(was));
        }
        const now = hub.tags.get(r.tag);
        if (changed && now && now.ts) judgeTag(r.tag, now);
        if (changed) relabel();
        if (done) done();
      } catch (err) {
        fail(err.message);
      }
    });

    hub.alarmRules.set(node.id, entry);
    tell(null);
    const watched = new Set([...byTag.keys(), ...byCond.keys()]);
    for (const name of watched) {
      if (!hub.tagWatchers.has(name)) hub.tagWatchers.set(name, new Set());
      hub.tagWatchers.get(name).add(watch);
    }
    // #380: a condition already true at deploy counts from the tag's last change
    for (const r of rules) for (const c of r.while || []) seeCond(c, hub.tags.get(c.tag), hub.tags.get(c.tag)?.ts);
    // a persisted shelve is armed again from its stored time; one already past unshelves as soon as the node is up
    for (const a of state.active) if (a.shelved && !a.cleared) armShelf(a.id, Number(a.shelved.until) || 0);
    syncEsc(); // a persisted alarm's next level is armed again; levels passed while down escalate as soon as the node is up
    showStatus();
    notify(); // lists deployed before this node (or while it was redeployed) pick it up
    // a tag that has a value already (a redeploy) is judged now; after a restart the table is empty: no judgement yet
    for (const name of byTag.keys()) {
      const tag = hub.tags.get(name);
      if (tag && tag.ts) judgeTag(name, tag);
    }
    relabel(); // a kept alarm whose rule is no longer adjustable (or became so) says the limit it has now

    node.on('close', (removed, done) => {
      for (const timer of pending.values()) clearTimeout(timer);
      for (const timer of gateTimers.values()) clearTimeout(timer);
      for (const timer of shelfTimers.values()) clearTimeout(timer);
      for (const { t } of escTimers.values()) clearTimeout(t);
      for (const name of watched) {
        const set = hub.tagWatchers.get(name);
        set.delete(watch);
        if (!set.size) hub.tagWatchers.delete(name);
      }
      if (hub.alarmRules.get(node.id) === entry) hub.alarmRules.delete(node.id);
      if (access.restricts(ackRoles)) hub.scheduleInit();
      if (removed) notify(); // deleted: its lists empty out
      // #83: a write still in its throttle window is not lost, unless the node was deleted (#230, as defineWidget)
      if (persistTimer && !(removed && deleted(node))) return writeState(done);
      clearTimeout(persistTimer);
      persistTimer = null;
      if (done) done();
    });
  }
  RED.nodes.registerType('tessera-alarm-rules', AlarmRulesNode);

  // Alarm figures (#464): not a widget. It records what happens to the alarms of its Source (lib/alarm-figures.js) and
  // answers each message with the figures of a period, for the widgets there are and for the shift report.
  function AlarmFiguresNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const { source } = config;
    const { userDir } = RED.settings;
    const positive = (v, otherwise) => (num(v, 0) > 0 ? num(v, 0) : otherwise);
    const hours = positive(config.hours, alarmFigures.DEFAULTS.hours);
    const problem = !userDir ? 'settings.userDir is not set' : !source ? 'no source' : '';
    if (problem) {
      node.status({ fill: 'red', shape: 'ring', text: problem });
      node.on('input', (_msg, _send, done) => done(new Error(problem)));
      return;
    }
    const showSourceStatus = () =>
      node.status(
        hub.alarmRules.has(source) ? {} : { fill: 'yellow', shape: 'ring', text: 'source is not an alarm rules node' },
      );
    const recorder = alarmFigures.createRecorder({
      dir: path.join(userDir, 'tessera-alarms', historyStores.tagId(node.id)),
      keep: Math.min(positive(config.keep, alarmFigures.DEFAULTS.keep), 36500),
      onError(err) {
        if (!err) return showSourceStatus();
        node.status({ fill: 'red', shape: 'ring', text: `not recorded: ${err.code || err.message}` });
        node.warn(`tessera-alarm-figures: the alarms are not recorded (${err.message})`);
      },
    });
    const alarms = () => hub.alarmRules.get(source)?.state.active;
    const watcher = (event) => {
      if (event) return recorder.add(event, alarms()?.find((a) => a.id === event.rule)?.time);
      showSourceStatus();
      recorder.sync(alarms());
    };
    if (!hub.alarmWatchers.has(source)) hub.alarmWatchers.set(source, new Set());
    hub.alarmWatchers.get(source).add(watcher);
    if (alarms()) watcher(null);
    // the rules node may be created after this one: a source that is not there is said once the flow has started
    const started = setTimeout(showSourceStatus, 1000);
    started.unref?.();

    node.on('input', async (msg, send, done) => {
      if (msg.payload?.event === 'start') return done(); // tessera-schedule also says when a shift starts
      try {
        const { from, to } = alarmFigures.periodOf(msg.payload, hours);
        const p = msg.payload && typeof msg.payload === 'object' && !Array.isArray(msg.payload) ? msg.payload : {};
        const iso = (t) => new Date(t).toISOString();
        msg.payload = { from: iso(from), to: iso(to), ...p, ...(await recorder.figures(from, to)) };
        send(msg);
        done();
      } catch (err) {
        done(new Error(`tessera-alarm-figures: ${err.message}`));
      }
    });
    node.on('close', (_removed, done) => {
      clearTimeout(started);
      const set = hub.alarmWatchers.get(source);
      set.delete(watcher);
      if (!set.size) hub.alarmWatchers.delete(source);
      recorder.idle().then(() => done());
    });
  }
  RED.nodes.registerType('tessera-alarm-figures', AlarmFiguresNode);

  // Tag history (#266): not a widget. The samples come from the hub's setTag hook (by name, or by prefix for a `prefix/*`
  // row, tags created later included) or, for a periodic row, from a timer that reads the tag table. They wait in a
  // buffer and go to the store in batches: every 5 s, at 500 samples and when the node closes.
  function HistoryNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const { rows, rejected } = cleanRows(config.rows);
    if (rejected.length)
      node.warn(
        `tessera-history: ${rejected.length} row${rejected.length > 1 ? 's' : ''} ignored (row ${rejected[0].row}: ${rejected[0].reason})`,
      );
    const positive = (v, d) => (num(v, d) > 0 ? num(v, d) : d);
    const retentionDays = positive(config.retention, 30);
    const maxMB = positive(config.maxSize, 500);
    const storeName = config.store || 'built-in';
    const red = (text) => node.status({ fill: 'red', shape: 'ring', text });

    const factory = historyStores.getHistoryStore(storeName);
    if (!factory) return red(`store "${storeName}" is not registered`);
    let store;
    try {
      store = factory({ userDir: RED.settings.userDir, retentionDays, maxMB });
      if (!store || typeof store.write !== 'function' || typeof store.query !== 'function')
        throw new Error('the store needs write() and query()');
    } catch (err) {
      return red(`store: ${(err && err.message) || err}`);
    }

    // exact rows by tag, prefix rows longest first: an exact row beats a prefix, the longest prefix wins
    const exact = new Map(rows.filter((r) => !r.prefix).map((r) => [r.tag, r]));
    const prefixes = rows.filter((r) => r.prefix).sort((a, b) => b.tag.length - a.tag.length);
    const rowFor = (name) => exact.get(name) || prefixes.find((r) => name.startsWith(r.tag));
    const qualityOf = (tag) => (tag.stale ? 'stale' : tag.quality);

    // ---- buffer
    let buf = [];
    let timer = null;
    let busy = null; // the write in flight
    let failing = null; // the last write error, until a write works
    let closed = false; // a closed node writes its last batch and nothing else
    const showStatus = () =>
      node.status(
        failing
          ? {
              fill: 'red',
              shape: 'ring',
              text: `store: ${String((failing && failing.message) || failing).slice(0, 60)} (${buf.length} buffered${buf.length >= HISTORY_BUFFER_MAX ? ', dropping the oldest' : ''})`,
            }
          : { fill: 'green', shape: 'dot', text: `${rows.length} row${rows.length === 1 ? '' : 's'}` },
      );
    const arm = () => {
      if (timer || closed) return;
      timer = setTimeout(flush, HISTORY_FLUSH_MS);
      timer.unref();
    };
    function flush() {
      clearTimeout(timer);
      timer = null;
      if (busy) return busy; // the next batch goes when this one is done
      if (!buf.length) return Promise.resolve();
      const batch = buf;
      buf = [];
      busy = Promise.resolve()
        .then(() => store.write(batch))
        .then(
          () => {
            if (failing) {
              failing = null;
              showStatus();
            }
          },
          (err) => {
            // only what the store did not write (it says so with `unwritten`), back in front of what came meanwhile, bounded
            buf = (Array.isArray(err && err.unwritten) ? err.unwritten : batch).concat(buf).slice(-HISTORY_BUFFER_MAX);
            if (!failing) node.warn(`tessera-history: the store failed: ${(err && err.message) || err}`);
            failing = err || new Error('write failed');
            showStatus();
          },
        )
        .then(() => {
          busy = null;
          if (closed) return;
          if (buf.length >= HISTORY_FLUSH_AT && !failing) flush();
          else if (buf.length) arm(); // a retry after a failure goes by the timer, not at every sample
        });
      return busy;
    }
    const push = (tag, value, quality) => {
      buf.push({ tag, ts: Date.now(), value, quality });
      if (buf.length > HISTORY_BUFFER_MAX) buf.splice(0, buf.length - HISTORY_BUFFER_MAX);
      if (buf.length >= HISTORY_FLUSH_AT && !failing) flush();
      else arm();
    };
    const drain = async () => {
      while (busy) await busy;
      await flush(); // a store that fails now loses this last batch
    };

    // ---- change rows: the hub calls this for every change of value or quality of a tag it watches
    const last = new Map(); // tag -> { value, quality } of the last sample recorded
    const onChange = (name, tag) => {
      const row = rowFor(name);
      if (!row || row.mode !== 'change' || !tag.ts) return; // no value since the start: nothing to record
      const quality = qualityOf(tag);
      const prev = last.get(name);
      // deadband: against the last value recorded (not the last seen), so a slow ramp still crosses it
      const moved =
        !prev ||
        prev.quality !== quality ||
        (row.deadband > 0 && Number.isFinite(tag.value) && Number.isFinite(prev.value)
          ? Math.abs(tag.value - prev.value) > row.deadband
          : !isDeepStrictEqual(tag.value, prev.value));
      if (!moved) return;
      last.set(name, { value: tag.value, quality });
      push(name, tag.value, quality);
    };
    // one subscription per tag name or prefix, none under another of this node's prefixes: a change is seen once
    const changes = rows.filter((r) => r.mode === 'change');
    const watchedPrefixes = changes
      .filter((r) => r.prefix && !changes.some((o) => o.prefix && o.tag !== r.tag && r.tag.startsWith(o.tag)))
      .map((r) => r.tag);
    const watchedNames = changes
      .filter((r) => !r.prefix && !watchedPrefixes.some((p) => r.tag.startsWith(p)))
      .map((r) => r.tag);
    const subscribe = (map, key) => {
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(onChange);
    };
    watchedNames.forEach((name) => subscribe(hub.tagWatchers, name));
    watchedPrefixes.forEach((p) => subscribe(hub.prefixWatchers, p));
    // a tag that has a value already (a redeploy) is recorded now, so the line goes on
    for (const [name, tag] of hub.tags) onChange(name, tag);

    // ---- periodic rows
    const timers = rows
      .filter((r) => r.mode === 'periodic')
      .map((row) => {
        const sample = (name, tag) => {
          if (tag && tag.ts && rowFor(name) === row) push(name, tag.value, qualityOf(tag));
        };
        const t = setInterval(() => {
          if (row.prefix) for (const [name, tag] of hub.tags) sample(name, tag);
          else sample(row.tag, hub.tags.get(row.tag));
        }, row.interval * 1000);
        t.unref();
        return t;
      });

    // ---- retention and size cap: the store does them, at the start and every hour
    const entry = {
      has: (tag) => !!rowFor(tag),
      buffered: () => buf.length,
      flush,
      aggOf: (tag) => (rowFor(tag) || {}).agg || 'minmax',
      keepOf: (tag) => (rowFor(tag) ? rowFor(tag).keep || retentionDays : 0), // days, 0 = not recorded here
      longest: Math.max(retentionDays, ...rows.map((r) => r.keep || 0)),
      // the store's own retention; for the built-in one also the size cap. #299: a tag is kept for the longest Keep of
      // the history nodes that record it (another node sharing the store must not cut it shorter), a tag no node records
      // for this node's Keep; `before` is the earliest cutoff of all, so a store that does not know beforeOf keeps them
      prune: () =>
        (entry.lastPrune = Promise.resolve()
          .then(() => {
            if (!store.prune) return;
            const now = Date.now();
            const nodes = [...hub.history.values()];
            const days = (tag) => Math.max(0, ...nodes.map((e) => e.keepOf(tag))) || retentionDays;
            const before = now - Math.max(...nodes.map((e) => e.longest)) * DAY;
            return store.prune(before, (tag) => now - days(tag) * DAY);
          })
          .catch((err) => node.warn(`tessera-history: pruning failed: ${(err && err.message) || err}`))),
      // what a chart asks for (#267): the store's rows plus the samples of this tag still in the buffer (waiting for a
      // write or put back after a failed one). An in-flight write is waited for first; a sample the store also has is
      // not repeated (a write may start while the store reads).
      async query(tag, from, to, points, agg) {
        while (busy) await busy;
        const mine = buf
          .filter((s) => s.tag === tag && s.ts >= from && s.ts <= to)
          .map((s) => [s.ts, s.value, s.quality]);
        const rows = await store.query(tag, from, to, points, agg);
        if (!Array.isArray(rows)) throw new TypeError('the store query must return an array of rows');
        if (!mine.length) return rows;
        const key = (r) => JSON.stringify([r[0], r[1], r[2]]);
        const have = new Set(rows.map(key));
        const merged = rows.concat(mine.filter((r) => !have.has(key(r)))).sort((a, b) => a[0] - b[0]);
        if (rows.truncated) merged.truncated = true;
        if (rows.reduced) historyStores.markReduced(merged);
        return merged;
      },
      // the newest sample of a tag older than `before`, or null (#306): the store's, or one still in the buffer. A store
      // that has no last() (an extension's) answers only from the buffer.
      async last(tag, before) {
        while (busy) await busy;
        const mine = buf.filter((s) => s.tag === tag && s.ts < before).at(-1);
        const row = typeof store.last === 'function' ? await store.last(tag, before) : null;
        const stored = Array.isArray(row) && Number.isFinite(row[0]) && row[0] < before ? row : null;
        return mine && !(stored && stored[0] > mine.ts) ? [mine.ts, mine.value, mine.quality] : stored;
      },
      lastPrune: null,
    };
    hub.history.set(node.id, entry);
    entry.prune();
    timers.push(setInterval(entry.prune, 3600e3));
    timers.at(-1).unref();
    showStatus();

    node.on('close', (removed, done) => {
      closed = true;
      timers.forEach(clearInterval);
      clearTimeout(timer);
      timer = null;
      const unsubscribe = (map, key) => {
        const set = map.get(key);
        set.delete(onChange);
        if (!set.size) map.delete(key);
      };
      watchedNames.forEach((name) => unsubscribe(hub.tagWatchers, name));
      watchedPrefixes.forEach((p) => unsubscribe(hub.prefixWatchers, p));
      if (hub.history.get(node.id) === entry) hub.history.delete(node.id);
      drain().then(() => {
        if (done) done();
      });
    });
  }
  RED.nodes.registerType('tessera-history', HistoryNode);

  // Schedule (#295): shifts and planned stops. Weekly slots plus dated exceptions in the node's time zone; at every
  // change it sends `end` of the slot that ends and `start` of the one that begins, and keeps the active slot name
  // (null = none) in its tag. On start it sends the current slot with its real `from`: a restart is not a boundary.
  function ScheduleNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const tz = typeof config.tz === 'string' ? config.tz.trim() : '';
    const tagName = typeof config.tag === 'string' ? config.tag.trim() : '';
    let entry = null; // in hub.schedules once the config is valid
    const owner = `schedule:${node.id}`; // not a tags node name: their stale sweeps never touch this tag
    let timer = null;
    // The first messages wait for the flow to start: sent from the constructor, they would reach no node, as the nodes
    // wired to this one may not exist yet. The tag is set at once.
    let held = [];
    const release = () => {
      const msgs = held;
      held = null;
      for (const m of msgs) node.send(m);
    };
    const started = RED.events ? (RED.events.once('flows:started', release), null) : setTimeout(release, 0);
    node.on('close', (removed, done) => {
      clearTimeout(timer);
      clearTimeout(started);
      if (RED.events) RED.events.removeListener('flows:started', release);
      if (hub.schedules.get(node.id) === entry) hub.schedules.delete(node.id);
      if (removed && tagName) hub.staleAll(owner);
      if (done) done();
    });
    if (!schedule.zoneOk(tz)) {
      node.status({ fill: 'red', shape: 'ring', text: `unknown time zone ${tz}` });
      node.warn(`[tessera] schedule: unknown time zone "${tz}"`);
      return;
    }
    const sched = schedule.clean(config);
    for (const e of sched.errors) node.warn(`[tessera] schedule: ${e}`);
    let current = null; // the segment being shown
    // #306: the last shifts, for the replay (GET /<path>/shifts). They change only when a slot does.
    let recent = null;
    entry = {
      name: node.name || config.name || tagName,
      recent: () => (recent ||= schedule.recent(sched, Date.now(), tz)),
    };
    hub.schedules.set(node.id, entry);
    const out = (event, s) => ({
      topic: s.slot,
      payload: { event, slot: s.slot, from: schedule.iso(s.from, tz), to: schedule.iso(s.to, tz) },
    });
    const tick = () => {
      timer = null;
      const now = Date.now();
      const next = schedule.segmentAt(sched, now, tz);
      if (!current || next.slot !== current.slot) {
        const msgs = [];
        if (current && current.slot !== null) msgs.push(out('end', { ...current, to: next.from ?? now }));
        if (next.slot !== null) msgs.push(out('start', next));
        current = next;
        recent = null;
        if (tagName) hub.setTag(tagName, next.slot, 'good', 0, owner);
        node.status(
          next.slot === null
            ? { fill: 'grey', shape: 'ring', text: 'no slot' }
            : { fill: 'green', shape: 'dot', text: next.slot },
        );
        for (const m of msgs) held ? held.push(m) : node.send(m);
      } else current = next;
      // a timer fires a little early or late, and the clock may jump: every wake recomputes from Date.now()
      if (next.to !== null) timer = setTimeout(tick, Math.min(Math.max(next.to - now, 0) + 1, MAX_TIMER_MS));
    };
    tick();
  }
  RED.nodes.registerType('tessera-schedule', ScheduleNode);

  // Table: rows carry server-side ids (`ids`, parallel to `rows`) so a row
  // click identifies the row whatever the browser sorted or filtered.
  const TABLE_FORMATS = ['text', 'number', 'date', 'badge'];
  // #289: the column attributes of an editable cell. A column that is not editable gains no key at all, so a table
  // without editing sends the same props bytes as before.
  const EDIT_TYPES = ['text', 'number', 'select', 'date'];
  const limit = (v) => (v === null || v === undefined || v === '' ? null : num(v, null));
  function editAttrs(c) {
    if (!(c.editable === true || c.editable === 'true')) return null;
    const editType = pick(c.editType, EDIT_TYPES, 'text');
    const out = { editable: true, editType };
    if (editType === 'number') {
      if (limit(c.min) !== null) out.min = limit(c.min);
      if (limit(c.max) !== null) out.max = limit(c.max);
    }
    if (editType === 'select') out.options = fieldOptions(c.options);
    if (editType === 'text' && typeof c.pattern === 'string' && c.pattern) {
      try {
        fullMatch(c.pattern);
        out.pattern = c.pattern; // anything that is not a regular expression is dropped, not trusted
      } catch {
        /* no pattern */
      }
    }
    return out;
  }
  // `editable`: false drops the edit attributes (nobody may edit: the browser sees a plain table)
  function cleanColumns(list, editable = true) {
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
        ...(editable && editAttrs(c)),
      }));
  }
  const asRows = (p) =>
    (Array.isArray(p) ? p : p && typeof p === 'object' ? [p] : []).filter((r) => r && typeof r === 'object');

  const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype']);
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  // a column key "motor.temp" reads row.motor.temp, like the browser (ui/src/lib/table.js cell())
  const getCell = (row, key) =>
    hasOwn(row, key) ? row[key] : key.split('.').reduce((v, k) => (v == null ? undefined : v[k]), row);
  function setCell(row, key, value) {
    if (hasOwn(row, key)) return void (row[key] = value);
    const path = key.split('.');
    if (path.some((k) => BAD_KEY.has(k))) return;
    const last = path.pop();
    const holder = path.reduce((o, k) => (o[k] && typeof o[k] === 'object' ? o[k] : (o[k] = {})), row);
    holder[last] = value;
  }
  const nobodyEdits = (c) => {
    const roles = access.pageRoles(c.editRoles);
    return access.restricts(roles) && !roles.length;
  };
  // the answer to the browser that edited (a per-client props message: never stored, nobody else hears it)
  const editAnswer = (w, clientId, result) =>
    hub.deliver({ _client: { id: clientId } }, { t: 'props', id: w.def.id, props: { editResult: result } });
  const rowAnswer = (w, clientId, result) =>
    hub.deliver({ _client: { id: clientId } }, { t: 'props', id: w.def.id, props: { rowResult: result } });
  const pendingKey = (column, row) => `${column}\u0000${row}`;
  const PENDING_MAX = 1000; // edits waiting for the flow, per table
  // shortcut: a browser offline across more rows refreshes than this calls its edit lost (it still holds), raise if seen
  const PENDING_FROM_MAX = 10;
  const PENDING_WARN = PENDING_MAX * 0.8; // the node status turns yellow from here
  // #336: seconds an edit waits for the flow, 0 = never. A node without the field (made before the option) never gives
  // up, as it always did; a field that is not a number >= 0 is 60, the default the editor offers a new node.
  const CONFIRM_DEFAULT = 60;
  const CONFIRM_MAX = 86400;
  function confirmMs(c) {
    const v = c.confirmTimeout;
    if (v === undefined) return 0;
    const n = typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN;
    const secs = Number.isFinite(n) && n >= 0 ? Math.min(n, CONFIRM_MAX) : CONFIRM_DEFAULT;
    return secs > 0 ? Math.max(1, Math.round(secs * 1000)) : 0; // only 0 is never: a tiny positive value is 1 ms
  }
  const confirms = (w) => w.config.confirm === true || w.config.confirm === 'true';
  const EDIT_REASON_MAX = 200;

  // The value goes into the stored rows and to every browser: the flow stays the source of truth (#289).
  function saveEdit(w, id, column, value) {
    const i = w.state.ids.indexOf(id);
    if (i < 0) return false;
    const rows = w.state.rows.slice();
    rows[i] = structuredClone(rows[i]);
    setCell(rows[i], column, value);
    w.setState({ ...w.state, rows });
    return true;
  }

  // What the flow calls row i (#289, #290): the value of the rowKey column or, without one, the index in the stored rows
  function rowRef(w, i) {
    const rowKey = typeof w.config.rowKey === 'string' ? w.config.rowKey.trim() : '';
    if (!rowKey) return { row: i };
    const keys = w.state.rows.map((r) => getCell(r, rowKey));
    const row = keys[i];
    if (row === null || row === undefined || row === '') return { reason: 'The row has no key' };
    if (keys.some((k, j) => j !== i && String(k) === String(row))) return { reason: 'The row key is not unique' };
    return { row };
  }

  // #291: why this browser may not change the table now ([reason, role?]), or null: read-only (the node option, or
  // msg.ui.readOnly, for everybody or for this browser), or not in editRoles. One gate for edit, action, add and delete.
  const isOn = (v) => v === true || v === 'true';
  const globalReadOnly = (w) => w.readOnly ?? isOn(w.config.readOnly);
  const readOnlyFor = (w, clientId) => w.roClients?.get(clientId) ?? globalReadOnly(w);
  function blocked(w, clientId) {
    if (readOnlyFor(w, clientId)) return ['The table is read-only'];
    const roles = access.pageRoles(w.config.editRoles);
    if (!access.canSee(hub.clients.get(clientId)?.user, roles)) return [`You need the role ${roles.join(', ')}`, true];
    return null;
  }
  const unavailable = (state) =>
    state === 'hidden' ? 'This action is not available for this row' : 'This action is disabled for this row';

  // The pending edits (#336). Every way out goes through dropPending: it stops the timer and updates the node status.
  function pendingStatus(w) {
    // the node has one status: on a page with instances (#461) it counts the edits of all of them
    const n = (w.siblings ?? [w]).reduce((sum, o) => sum + (o.pending?.size ?? 0), 0);
    w.node.status(
      n
        ? {
            fill: n >= PENDING_WARN ? 'yellow' : 'blue',
            shape: 'dot',
            text: `${n} edit${n === 1 ? '' : 's'} waiting${n >= PENDING_WARN ? ` (max ${PENDING_MAX})` : ''}`,
          }
        : {},
    );
  }
  function dropPending(w, key) {
    clearTimeout(w.pending.get(key)?.timer);
    w.pending.delete(key);
    pendingStatus(w);
  }
  function holdPending(w, key, p) {
    const pending = (w.pending ||= new Map());
    clearTimeout(pending.get(key)?.timer); // the same browser replacing its own edit: the time starts again
    const ms = confirmMs(w.config);
    if (ms) {
      p.timer = setTimeout(() => {
        if (pending.get(key) !== p) return;
        dropPending(w, key); // the cell goes back to its value (nothing was stored); the editor is told, a browser gone is not
        editAnswer(w, p.clientId, {
          id: p.id,
          column: p.column,
          status: 'rejected',
          reason: 'The flow did not answer',
        });
        try {
          // the flow too, with what it got as 'pending' (the editor's `_client`, even if that browser has left)
          w.emit({ row: p.row, column: p.column, value: p.value }, p.clientId, { edit: 'expired', _client: p.ref });
        } catch (err) {
          w.node.error(err); // a timer is outside any input handler: a failure here must not crash the runtime
        }
      }, ms);
      p.timer.unref();
    }
    pending.set(key, p);
    pendingStatus(w);
  }
  const userOf = (clientId) => hub.clients.get(clientId)?.user?.name;
  // What a browser is told about the edits the server holds: its own, and those of any other connection of the same user
  // (`old`: a socket the server still holds although the browser has left it, or another tab; without a login every
  // browser is the same user). The browser claims only the cells it has pending itself, with a `resume` event; a claim
  // moves the answer, never the value. No other user's edit is named.
  function pendingCells(w, clientId) {
    const cells = [];
    for (const p of w.pending?.values() ?? []) {
      // #371 `from`: the ids the edit had before a rows refresh, for a browser that missed its `pendingMoved`
      const from = p.from && { from: p.from };
      if (p.clientId === clientId) cells.push({ id: p.id, column: p.column, ...from });
      else if (p.user === userOf(clientId)) cells.push({ id: p.id, column: p.column, old: true, ...from });
    }
    return cells;
  }
  // after an `init` (the first of a browser, or the one sent after a deploy): the browser drops the markers not in the list
  const greet = (w, clientId) =>
    confirms(w) &&
    w.def.props.columns.some((c) => c.editable) &&
    hub.deliver(
      { _client: { id: clientId } },
      { t: 'props', id: w.def.id, props: { pendingCells: pendingCells(w, clientId) } },
    );
  // A `resume` event: { cells: [{ id, column, token }] }, the edits a browser still waits for after a greet. An edit
  // on another socket of the same user becomes this browser's only with the token it was made with (#343: the editor
  // alone knows it). The answer (`pendingResumed`, apart from the greet) is its list of waiting edits: on one socket
  // the hub handles events in order, so it includes every edit this browser sent before asking.
  function resumeEdits(w, v, clientId) {
    if (!clientId || !confirms(w)) return;
    const claimed = new Map();
    for (const c of Array.isArray(v?.cells) ? v.cells.slice(0, PENDING_MAX) : [])
      if (c && typeof c.id === 'number' && typeof c.column === 'string' && validToken(c.token))
        claimed.set(pendingKey(c.column, c.id), c.token);
    for (const p of w.pending?.values() ?? [])
      if (
        p.clientId !== clientId &&
        p.user === userOf(clientId) &&
        p.token &&
        sameToken(claimed.get(pendingKey(p.column, p.id)), p.token)
      )
        p.clientId = clientId;
    hub.deliver(
      { _client: { id: clientId } },
      { t: 'props', id: w.def.id, props: { pendingResumed: pendingCells(w, clientId).filter((c) => !c.old) } },
    );
  }
  // #343: the token a browser makes for each edit (random, never sent to anyone else), the key to claim it
  const validToken = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(t);
  const sameToken = (a, b) =>
    typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

  // An `edit` event: { id: server row id, column, value }.
  function editCell(w, v, clientId) {
    const columns = w.def.props.columns;
    if (!clientId || !v || typeof v !== 'object' || !columns.some((c) => c.editable)) return; // no editing here
    const id = typeof v.id === 'number' ? v.id : null;
    const column = String(v.column).slice(0, EDIT_REASON_MAX);
    const refuse = (reason, role) =>
      editAnswer(w, clientId, { id, column, status: 'refused', reason, ...(role && { role: true }) });
    const no = blocked(w, clientId);
    if (no) return refuse(...no);
    const col = columns.find((c) => c.key === column && c.editable);
    if (!col) return refuse('This column cannot be edited');
    const i = w.state.ids.indexOf(id);
    if (i < 0) return refuse('The row is gone');
    const ref = rowRef(w, i);
    if (ref.reason) return refuse(ref.reason);
    const row = ref.row;
    const checked = checkCell(col, v.value);
    if (!checked.ok) return refuse(checked.error);
    const payload = { row, column: col.key, value: checked.value };
    if (confirms(w)) {
      // pending until the flow answers (msg.edit). Another browser's edit of the same cell is waiting: not replaced
      const key = pendingKey(col.key, row);
      const old = w.pending?.get(key);
      if (old && old.clientId !== clientId && hub.clients.has(old.clientId) && w.state.ids.includes(old.id))
        return refuse('A change to this cell is waiting for confirmation');
      if (!old && (w.pending?.size ?? 0) >= PENDING_MAX) return refuse('Too many edits are waiting for the flow');
      holdPending(w, key, {
        id,
        row,
        column: col.key,
        value: checked.value,
        clientId,
        user: userOf(clientId),
        ref: hub.clientRef(clientId),
        ...(validToken(v.token) && { token: v.token }),
      });
      w.emit(payload, clientId, { edit: 'pending' });
      return;
    }
    saveEdit(w, id, col.key, checked.value);
    w.emit(payload, clientId, { edit: 'saved' });
    editAnswer(w, clientId, { id, column: col.key, status: 'saved' });
  }

  // An `action` event (#290): { id: server row id, action: name }. Emits { action, row }; no pending state, no answer
  // unless it is refused (a per-client `actionResult`, like an edit). The same editRoles gate as editing.
  function runAction(w, v, clientId) {
    const actions = w.def.props.actions;
    if (!clientId || !v || typeof v !== 'object' || !Array.isArray(actions)) return; // no actions here
    const id = typeof v.id === 'number' ? v.id : null;
    const name = typeof v.action === 'string' ? v.action.slice(0, EDIT_REASON_MAX) : '';
    const refuse = (reason, role) =>
      hub.deliver(
        { _client: { id: clientId } },
        {
          t: 'props',
          id: w.def.id,
          props: { actionResult: { id, action: name, status: 'refused', reason, ...(role && { role: true }) } },
        },
      );
    const no = blocked(w, clientId);
    if (no) return refuse(...no);
    const i = w.state.ids.indexOf(id);
    if (i < 0) return refuse('The row is gone');
    // with deleteRow on `delete` is the delete button's (a configured action of that name is not drawn): refused here too
    if (!actions.some((a) => a.name === name) || (name === 'delete' && w.def.props.deleteRow === true))
      return refuse('Unknown action');
    const st = actionState(w.state.rows[i], name);
    if (st) return refuse(unavailable(st));
    const ref = rowRef(w, i);
    if (ref.reason) return refuse(ref.reason);
    w.emit({ action: name, row: ref.row }, clientId, { action: name });
  }

  // An `add` event (#291): { values: { <editable column key>: value } }. Emits { op: 'add', row } with every editable
  // column (blank = null), each value checked by the rules of an edit. Nothing is stored: the flow sends the rows.
  // A per-client `rowResult` says why it was refused, with the `column` of a refused value (#340: the browser shows the
  // reason next to that field, under its own title). Ignored when the option is off.
  function runAdd(w, v, clientId) {
    const columns = w.def.props.columns.filter((c) => c.editable);
    if (!clientId || w.def.props.addRow !== true || !columns.length) return;
    const refuse = (reason, role, column) =>
      rowAnswer(w, clientId, {
        op: 'add',
        id: null,
        status: 'refused',
        reason,
        ...(role && { role: true }),
        ...(column && { column }),
      });
    const no = blocked(w, clientId);
    if (no) return refuse(...no);
    const given = v && typeof v === 'object' ? v.values : null;
    if (!given || typeof given !== 'object' || Array.isArray(given)) return refuse('Not a valid row');
    if (Object.keys(given).some((k) => !columns.some((c) => c.key === k)))
      return refuse('This column cannot be edited');
    const row = {};
    let any = false;
    for (const col of columns) {
      const raw = hasOwn(given, col.key) ? given[col.key] : null;
      const blank = raw === null || raw === undefined || (typeof raw === 'string' && !raw.trim());
      const checked = blank ? { ok: true, value: null } : checkCell(col, raw);
      if (!checked.ok) return refuse(checked.error, false, col.key);
      any ||= !blank;
      setCell(row, col.key, checked.value);
    }
    if (!any) return refuse('Nothing to add');
    w.emit({ op: 'add', row }, clientId, { op: 'add' });
  }

  // A `delete` event (#291): { id: server row id }. Emits { op: 'delete', row } (rowRef, like an action); the row
  // stays until the flow sends rows. `_actions.delete` hides or disables it per row, like any action.
  function runDelete(w, v, clientId) {
    if (!clientId || w.def.props.deleteRow !== true) return;
    const id = v && typeof v === 'object' && typeof v.id === 'number' ? v.id : null;
    const refuse = (reason, role) =>
      rowAnswer(w, clientId, { op: 'delete', id, status: 'refused', reason, ...(role && { role: true }) });
    const no = blocked(w, clientId);
    if (no) return refuse(...no);
    const i = w.state.ids.indexOf(id);
    if (i < 0) return refuse('The row is gone');
    const st = actionState(w.state.rows[i], 'delete');
    if (st) return refuse(unavailable(st));
    const ref = rowRef(w, i);
    if (ref.reason) return refuse(ref.reason);
    w.emit({ op: 'delete', row: ref.row }, clientId, { op: 'delete' });
  }

  // msg.ui.readOnly (#291): a boolean, for everybody or (with _client) for that browser only, which is not stored.
  // hub.js has already stored and sent the raw value, so this puts the table's own back and tells the browsers what
  // it is; anything that is not a boolean changes nothing.
  function uiReadOnly(msg, w) {
    const id = msg._client && msg._client.id;
    if (typeof msg.ui.readOnly === 'boolean') {
      if (id) {
        const mine = (w.roClients ||= new Map());
        for (const k of mine.keys()) if (!hub.clients.has(k)) mine.delete(k); // a browser that left
        mine.set(id, msg.ui.readOnly);
      } else {
        w.readOnly = msg.ui.readOnly;
        w.roClients?.clear();
      }
    }
    if (globalReadOnly(w)) w.def.props.readOnly = true;
    else delete w.def.props.readOnly; // no key, like a table that never had it
    hub.deliver(msg, { t: 'props', id: w.def.id, props: { readOnly: readOnlyFor(w, id) } });
  }

  // msg.edit: 'confirm' | 'reject' | { action, row?, column?, reason? }. row and column default to msg.payload.row/.column,
  // so a flow can answer with the message the table sent it. Only an edit this table is waiting for is answered.
  function answerEdit(msg, w) {
    const e = msg.edit;
    const spec = typeof e === 'string' ? { action: e } : e && typeof e === 'object' ? e : {};
    if (spec.action !== 'confirm' && spec.action !== 'reject') return;
    const from = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
    const row = spec.row ?? from.row;
    const column = spec.column ?? from.column;
    const key = pendingKey(column, row);
    const p = w.pending?.get(key);
    if (!p) return;
    dropPending(w, key);
    const tell = (status, reason) =>
      editAnswer(w, p.clientId, { id: p.id, column: p.column, status, ...(reason && { reason }) });
    if (spec.action === 'reject') {
      const why = typeof spec.reason === 'string' ? spec.reason.trim().slice(0, EDIT_REASON_MAX) : '';
      return tell('rejected', why || 'Rejected');
    }
    if (!w.state.ids.includes(p.id)) return tell('rejected', 'The row is gone');
    const col = w.def.props.columns.find((c) => c.key === p.column && c.editable);
    const checked = col && checkCell(col, p.value);
    if (!checked || !checked.ok) return tell('rejected', 'The column changed');
    saveEdit(w, p.id, p.column, checked.value);
    tell('saved');
  }

  // The rows changed (replaced, or the oldest trimmed): a pending edit follows its row when the table has a rowKey and
  // exactly one row has that key now (the ids are new), else it is dropped and the browser that made it is told.
  // An edit by index is dropped: the index may be another row.
  function prunePending(w) {
    if (!w.pending?.size) return;
    const { ids, rows } = w.state;
    const rowKey = typeof w.config.rowKey === 'string' ? w.config.rowKey.trim() : '';
    const keys = rowKey ? rows.map((r) => String(getCell(r, rowKey))) : [];
    const moved = new Map(); // clientId → [{ from, id, column }]
    for (const [key, p] of w.pending) {
      if (ids.includes(p.id)) continue;
      const at = rowKey ? keys.indexOf(String(p.row)) : -1;
      if (at >= 0 && keys.indexOf(String(p.row), at + 1) < 0) {
        if (!moved.has(p.clientId)) moved.set(p.clientId, []);
        moved.get(p.clientId).push({ from: p.id, id: ids[at], column: p.column });
        p.from = [...(p.from ?? []), p.id].slice(-PENDING_FROM_MAX);
        p.id = ids[at];
        continue;
      }
      dropPending(w, key);
      editAnswer(w, p.clientId, { id: p.id, column: p.column, status: 'rejected', reason: 'The row is gone' });
    }
    // #334: the browser that made a kept edit keys its pending marker by the row id: it is told the new one
    for (const [clientId, list] of moved)
      if (clientId)
        hub.deliver({ _client: { id: clientId } }, { t: 'props', id: w.def.id, props: { pendingMoved: list } });
  }
  // msg.edit answers a pending edit (and is no data) only on a table that can be edited
  const isEditAnswer = (e) => {
    const action = typeof e === 'string' ? e : e && typeof e === 'object' ? e.action : undefined;
    return action === 'confirm' || action === 'reject';
  };

  // #290: no `actions` key at all without a valid action, or when nobody may act (same roles as editing): a table
  // without row actions sends the props bytes it always did
  function tableActions(c) {
    const actions = nobodyEdits(c) ? [] : cleanActions(c.actions);
    return actions.length ? { actions } : {};
  }

  // #338: msg.ui as hub.js stores and sends it. columns and actions are cleaned like the config's; an action list equal
  // to the current one is left out (a flow may send it with every data message); readOnly is sent by uiReadOnly alone
  function cleanUi(raw, msg, w) {
    const ui = { ...raw };
    const perClient = !!(msg._client && msg._client.id); // a per-client msg changes that browser only
    if (Array.isArray(raw.columns)) ui.columns = cleanColumns(raw.columns, !nobodyEdits(w.config));
    if (hasOwn(raw, 'actions')) {
      const isList = Array.isArray(raw.actions);
      const current = w.actionList ?? tableActions(w.config).actions ?? [];
      const list = !isList ? current : nobodyEdits(w.config) ? [] : cleanActions(raw.actions);
      if (!perClient && isList) w.actionList = list;
      if (perClient || JSON.stringify(list) !== JSON.stringify(current)) ui.actions = list;
      else delete ui.actions;
    }
    delete ui.readOnly;
    return ui;
  }

  // #291: add, delete and read-only. No key at all while off (or when nobody may edit): a table without them sends
  // the props bytes it always did
  function rowOptions(c) {
    const edits = !nobodyEdits(c);
    const label = typeof c.addLabel === 'string' ? c.addLabel.trim().slice(0, 40) : '';
    return {
      ...(edits && isOn(c.addRow) && { addRow: true, addLabel: label || 'Add' }),
      ...(edits && isOn(c.deleteRow) && { deleteRow: true }),
      ...(isOn(c.readOnly) && { readOnly: true }),
    };
  }

  // #462 update mode: a row of the message changes the row with its key (the `rowKey` column), or is added when no row has
  // it; `_remove: true` takes the row out. All or nothing: it throws before anything is stored. A row that stays keeps
  // its server id, so an edit waiting for the flow and the row picked in a browser stay on it.
  function updatedRows(w, payload, max) {
    const rowKey = typeof w.config.rowKey === 'string' ? w.config.rowKey.trim() : '';
    const fail = (why) => {
      throw new Error(`tessera-table: ${why}; the table was not changed`);
    };
    if (!rowKey) fail('to update rows the node needs a Row key');
    const changes = asRows(payload);
    if (!changes.length || (Array.isArray(payload) && changes.length < payload.length))
      fail('to update rows send a row or a list of rows, as objects');
    const keyOf = (row) => {
      const key = getCell(row, rowKey);
      return key === null || key === undefined || key === '' ? undefined : String(key);
    };
    const rows = [...w.state.rows];
    const ids = [...w.state.ids];
    let seq = w.state.seq || 0;
    const at = new Map(); // key -> index, -1 when several rows have it
    rows.forEach((row, i) => {
      const key = keyOf(row);
      if (key !== undefined) at.set(key, at.has(key) ? -1 : i);
    });
    const removed = new Set();
    for (const { _remove, ...change } of changes) {
      const key = keyOf(change);
      if (key === undefined) fail(`a row has no "${rowKey}"`);
      const i = at.get(key);
      if (i === -1) fail(`several rows have the ${rowKey} "${key.slice(0, 80)}"`);
      if (_remove === true) {
        if (i !== undefined) removed.add(i);
        at.delete(key);
      } else if (i === undefined) {
        at.set(key, rows.push(change) - 1);
        ids.push(++seq);
      } else {
        const row = structuredClone(rows[i]); // the stored one may be the object of an earlier message
        for (const [k, v] of Object.entries(change)) {
          // "motor.temp" changes that value inside `motor`, when the row has it like that
          const nested = !hasOwn(row, k) && k.includes('.') && typeof row[k.split('.')[0]] === 'object';
          if (nested) setCell(row, k, v);
          else if (!BAD_KEY.has(k)) row[k] = v;
        }
        rows[i] = row;
      }
    }
    const kept = (list) => list.filter((_, i) => !removed.has(i)).slice(-max);
    return { rows: kept(rows), ids: kept(ids), seq };
  }

  defineWidget('tessera-table', {
    props: (c) => ({
      label: c.label || 'Table',
      icon: c.uiIcon || '',
      columns: cleanColumns(c.columns, !nobodyEdits(c)),
      mode: pick(c.mode, ['replace', 'append', 'update'], 'replace'),
      maxRows: Math.max(1, num(c.maxRows, 500)),
      search: c.search !== false,
      emptyText: c.emptyText || '',
      clickable: c.clickable !== false,
      exportable: c.exportable !== false, // #250: the CSV download button, on by default
      ...tableActions(c),
      ...rowOptions(c),
    }),
    initial: () => ({ rows: [], ids: [], seq: 0 }),
    setup(w) {
      w.greet = (clientId) => greet(w, clientId); // #336: hub.js calls it after every init a browser gets
      w.node.on('close', () => w.pending?.forEach((p) => clearTimeout(p.timer))); // a deploy: no timer outlives the node
      if (w.def.props.mode === 'update' && !String(w.config.rowKey ?? '').trim())
        w.node.status({ fill: 'yellow', shape: 'ring', text: 'no row key: rows cannot be updated' });
    },
    cleanUi,
    message(msg, w) {
      if (msg.ui && hasOwn(msg.ui, 'actions') && !w.def.props.actions?.length) delete w.def.props.actions; // #290: no key
      if (msg.ui && hasOwn(msg.ui, 'readOnly')) uiReadOnly(msg, w); // #291
      if (msg.edit !== undefined && msg.edit !== null) answerEdit(msg, w); // #289: confirm or reject a pending edit
    },
    input(msg, w) {
      if (isEditAnswer(msg.edit) && w.def.props.columns.some((c) => c.editable)) return; // an answer to an edit, not data
      const props = w.def.props;
      const max = props.maxRows;
      const mode = (msg.ui && msg.ui.mode) || props.mode;
      const perClient = !!(msg._client && msg._client.id);
      if (mode === 'update' && !(Array.isArray(msg.payload) && msg.payload.length === 0)) {
        const next = updatedRows(w, msg.payload, max);
        if (perClient) {
          hub.flush(w); // what waits to be sent to everybody goes before this browser's own rows
          w.state.seq = next.seq;
          return w.setState(next, msg);
        }
        w.state = next;
        hub.coalesce(w); // the whole table travels: a burst of changes goes as one message
        return prunePending(w); // `_remove` or maxRows may have taken a row with an edit waiting
      }
      const rows = asRows(msg.payload);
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
          prunePending(w);
        }
        hub.deliver(msg, { t: 'append', id: w.def.id, rows: rows.slice(-max), ids: ids.slice(-max), max });
        return;
      }
      // replace (and [] clears in any mode)
      const keep = rows.slice(-max);
      w.setState({ rows: keep, ids: ids.slice(-max), seq }, msg);
      if (!perClient) prunePending(w);
    },
    event(ev, value, w, clientId) {
      if (ev === 'edit') return editCell(w, value, clientId);
      if (ev === 'resume') return resumeEdits(w, value, clientId);
      if (ev === 'action') return runAction(w, value, clientId);
      if (ev === 'add') return runAdd(w, value, clientId);
      if (ev === 'delete') return runDelete(w, value, clientId);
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
      prefix: prefixOf(c), // #461: with a Source, only the alarms of the tags under it
    }),
    initial: () => ({ active: [], history: [] }),
    // #264: with a Source the list is a view of a tessera-alarm-rules node: it keeps nothing of its own and ignores the flow
    stateless: (c) => !!c.source,
    // #480: the roles Ack and Ack all need: those of the rules node, then the list's own (first when they are for nobody:
    // no role would help)
    locks(w, lacks) {
      const own = lacks(access.pageRoles(w.config.ackRoles));
      const ack = own?.length === 0 ? own : (lacks(hub.alarmRules.get(w.config.source)?.ackRoles) ?? own);
      return ack && { ack };
    },
    setup(w) {
      const source = w.config.source;
      if (!source) return;
      const prefix = prefixOf(w.config);
      // the rules node calls this whenever its state changes, and at its start; a list resolves it lazily (any deploy order)
      w.sync = () => {
        const e = hub.alarmRules.get(source);
        showSource(w, e, prefix);
        if (!e) return w.setState({ active: [], history: [] });
        const mine = (list) => (prefix ? list.filter((a) => e.has(a.id, prefix)) : list);
        const next = {
          active: mine(e.state.active),
          history: capHistory(mine(e.state.history), w.def.props.maxHistory),
          shelve: e.offer,
          ...(!e.covers(prefix) && { unruled: prefix }), // no rule here: "all clear" would not be true
        };
        // most changes are of another machine: they are not sent to the pages of this one
        if (!prefix || !isDeepStrictEqual(next, w.state)) w.setState(next);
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
      if (ev === 'shelve' || ev === 'unshelve') {
        // #292: only a list bound to a rules node shelves, and a read-only one (ackable off) does not, like Ack;
        // the rules node checks the user and the request
        const e = w.config.source && hub.alarmRules.get(w.config.source);
        const asked = ev === 'shelve' ? value?.id : value;
        const why = !w.def.props.ackable
          ? 'This list is read-only'
          : !e
            ? 'This list cannot shelve alarms'
            : typeof asked === 'string' && !e.has(asked, prefixOf(w.config))
              ? 'The alarm was not found' // of another machine: this list does not show it
              : ev === 'shelve'
                ? e.shelve(asked, value?.minutes, value?.reason, clientId)
                : e.unshelve(asked, clientId);
        // #328: the reason goes to the browser that asked and nobody else (per-client, nothing stored)
        if (typeof why === 'string' && clientId) {
          const refused = { id: typeof asked === 'string' ? asked : null, text: why };
          hub.deliver({ _client: { id: clientId } }, { t: 'props', id: w.def.id, props: { shelveRefused: refused } });
        }
        return;
      }
      if (ev !== 'ack' || !w.def.props.ackable || value === undefined || value === null) return;
      if (w.locks(hub.clients.get(clientId)?.user)) return; // the browser says why
      if (w.config.source) {
        // the rules node owns the alarms: it updates every bound list and emits the acknowledge
        const e = hub.alarmRules.get(w.config.source);
        if (e) e.ack(value, clientId, prefixOf(w.config));
        return;
      }
      const user = nameOf(clientId);
      const { state, acked } = ackAlarms(w.state, value, { maxHistory: w.def.props.maxHistory, user });
      if (!acked.length) return;
      w.setState(state);
      for (const a of acked) {
        w.emit({ ...a }, clientId);
        auditAlarm(w.node.id, 'acknowledged', a, user);
      }
    },
  });
};

// For tests.
module.exports.alarms = { capHistory, applyAlarms, ackAlarms, shelveAlarm, unshelveAlarm, escalateAlarm, SEVERITIES };
module.exports.rules = { cleanRules, judge, cleanEscalation };
module.exports.history = { cleanRows };
module.exports.table = { checkCell };
