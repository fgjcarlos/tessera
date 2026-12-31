// Machine-readable catalog for AI agents and tools (issue #41).
//
//   node ui/scripts/build-catalog.mjs <outDir> [--llms]
//
// Writes <outDir>/catalog.json from the same sources the builder uses
// (ui/src/lib/catalog.js, ui/src/lib/regions.js) plus the node defaults in the
// editor files of every node set (nodes/*.html), so adding a widget updates it
// with no extra work.
// With --llms it also writes <outDir>/llms-full.txt: every docs page as one
// plain-text reference.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCHEMA_VERSION = 1;
const symbols = createRequire(import.meta.url)('../../nodes/lib/symbols.js'); // the runtime's own manifest validation
const DOCS = 'https://fgjcarlos.github.io/tessera';

// What a layout does beyond its regions, for layouts that behave unlike a grid of cells.
const LAYOUT_NOTES = {
  screen:
    'Process screen: one region, main. The first widget of main in reading order (order) fills the whole area below the header and navigation (the viewport height, no page scroll on desktop; its width, height, col and row are ignored): meant for a synoptic. Any further widgets stack below it, one per row at full width with their own height, so the page scrolls to them. Below 1024 px the first widget is full width at a 4:3 box and the page scrolls. Other layouts are not affected',
};

/**
 * Node defaults from the editor file: { 'tessera-stat': { label: { value: '' }, page: { value: '', type, required } } }.
 * The file registers each node with a literal `defaults: { … }` object (a Flow Library requirement), which we evaluate.
 */
export function editorDefaults(html) {
  const out = {};
  const re = /registerType\('(tessera-[\w-]+)',\s*\{/g;
  let m;
  while ((m = re.exec(html))) {
    const at = html.indexOf('defaults: {', m.index);
    if (at < 0) continue;
    let i = at + 'defaults: '.length;
    let depth = 0;
    let end = i;
    for (; end < html.length; end++) {
      if (html[end] === '{' || html[end] === '[') depth++;
      if (html[end] === '}' || html[end] === ']') depth--;
      if (depth === 0) break;
    }
    // `RED` stub: some defaults use validators (functions, dropped from the JSON)
    const RED = { validators: new Proxy({}, { get: () => () => () => true }) };
    out[m[1]] = new Function('RED', `return (${html.slice(i, end + 1)})`)(RED);
  }
  return out;
}

const RESERVED = [
  'name',
  'page',
  'order',
  'width',
  'height',
  'col',
  'row',
  'hideOn',
  'phoneOrder',
  'phoneHeight',
  'region',
  'topic',
  'tag',
];
const configOf = (defs) =>
  Object.fromEntries(
    Object.entries(defs ?? {}).map(([k, d]) => [
      k,
      {
        default: d.value,
        ...(d.type ? { ref: d.type } : {}),
        ...(d.required ? { required: true } : {}),
      },
    ]),
  );

// #479, additive: `outputs` is a node key of the controls that can wait, not a setting.
const OUTPUTS_NOTE =
  'follows waitFor and is never set by hand: 2 while waitFor is set, else 1. The second output ("order not confirmed") exists only with waitFor';
const widgetConfig = (defs) => {
  const config = configOf(defs);
  if (config.waitFor) config.outputs.note = OUTPUTS_NOTE;
  return config;
};

/** The node sets in package.json (`node-red.nodes`): { name: 'nodes/x.js' }. */
export const nodeSets = (pkg) => pkg['node-red'].nodes;

/** Every set's editor file, concatenated (each set's .js has its .html next to it). */
export function editorHtml(pkg) {
  return Object.values(nodeSets(pkg))
    .map((js) => fs.readFileSync(path.join(ROOT, js.replace(/\.js$/, '.html')), 'utf8'))
    .join('\n');
}

const options = (opts) =>
  opts?.map((o) =>
    typeof o === 'object'
      ? { value: o.value, label: o.label, ...(o.group ? { group: o.group } : {}) }
      : { value: o, label: o },
  );

export async function buildCatalog() {
  const lib = (f) => import(pathToFileURL(path.join(ROOT, 'ui', 'src', 'lib', f)).href);
  const { CATALOG, CATEGORIES, FIELDS, PAGE_TEMPLATES, configKey, nodeSet } = await lib('catalog.js');
  const { REGIONS, TEMPLATES, NAV_STYLES, THEMES, ACCENTS } = await lib('regions.js');
  const { LANGS } = await lib('rules.js');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const defaults = editorDefaults(editorHtml(pkg));

  const widgets = Object.entries(CATALOG).map(([type, c]) => {
    const node = `tessera-${type}`;
    const grid = c.placement !== 'none';
    return {
      type,
      node,
      label: c.label,
      category: c.category,
      set: nodeSet(type),
      description: c.description,
      tags: c.tags,
      placement: grid ? 'grid' : 'none',
      ...(grid ? { size: { width: c.size[0], height: c.size[1] } } : {}),
      outputs: c.outputs,
      messages: c.messages,
      props: c.props,
      style: c.style ?? [],
      inline: c.inline ?? [],
      fields: (FIELDS[type] ?? []).map((f) => ({
        prop: f.key,
        config: configKey(f.key),
        label: f.label,
        type: f.type,
        group: f.group,
        ...(f.config ? { configOnly: true } : {}),
        ...(f.list ? { list: true } : {}),
        ...(f.options ? { options: options(f.options) } : {}),
        ...(f.min !== undefined ? { min: f.min } : {}),
        ...(f.max !== undefined ? { max: f.max } : {}),
        ...(f.step !== undefined ? { step: f.step } : {}),
        ...(f.optional ? { optional: true } : {}),
        ...(f.when ? { when: f.when } : {}),
      })),
      config: widgetConfig(defaults[node]),
      docs: `${DOCS}/components/${type}/`,
    };
  });

  return {
    $schema: `${DOCS}/catalog.json`,
    schemaVersion: SCHEMA_VERSION,
    tesseraVersion: pkg.version,
    package: pkg.name,
    docs: DOCS,
    messageContract: {
      input: {
        payload: 'the widget value (see each widget messages.input)',
        ui: "object: overrides any widget prop at runtime, e.g. { label, disabled, color }. Every widget except section, notification and button has card ('' the dashboard's, outlined, flat, none) and cardColor ('' normal, surface, surface-2, accent-soft, ok, warn, alarm)",
        _client: '{ id }: deliver only to that browser; such messages are not stored',
        instance:
          'only on a page with instances (#461): the id of one of them (tank-1), the message reaches that one; without it, all of them; an unknown id is an error',
      },
      output:
        '{ payload, topic, _client: { id } } from input widgets; topic is the node topic. With authentication in front of the dashboard (#84) _client also has user: { name, roles }; without it, exactly { id }. On a page with instances (#461) it also has instance, the id of the one it comes from: send the same message back and the answer goes there',
      state: 'the last value of each widget is stored on the server and replayed to new browsers',
    },
    app: {
      node: 'tessera-base',
      note: 'the dashboard app, served at /<path>/; one per dashboard: apps on different paths are separate dashboards, apps on the same path share one (settings from the first)',
      // userTemplates is the builder's own storage (a JSON library), not config for tools to write
      config: configOf(
        Object.fromEntries(Object.entries(defaults['tessera-base']).filter(([k]) => k !== 'userTemplates')),
      ),
      nav: NAV_STYLES.map((n) => ({ value: n.id, label: n.label })),
      navDeprecated: [
        {
          value: 'kiosk',
          use: "nav 'topbar' with kioskDefault: true (kiosk was a navigation style up to 0.4; it still works and the runtime cleans it so)",
        },
      ],
      kiosk:
        'Kiosk is the app in browser full screen, nothing else: the navigation stays visible. ?kiosk on the dashboard URL turns it on for that screen, ?kiosk=0 turns it off, otherwise kioskDefault (default false) decides. Browsers only allow full screen after a user gesture, so the first click or key press on a kiosk screen asks for it; a full-screen button in the navigation (any dashboard, hidden where the Fullscreen API is missing) enters and leaves it. For an unattended screen start the browser itself in kiosk mode (chromium --kiosk <url>)',
      themes: THEMES,
      languages: LANGS.map((l) => l.id).filter(Boolean),
      language:
        "lang is the language of the interface's own texts and of its numbers and dates: 'en', 'es', 'pt' (Brazilian) or empty (default), each browser's; a browser in another language gets English. The texts of the flow (titles, labels, options) are never translated: write them in the language of the people who read them",
      accents: ACCENTS,
      branding:
        "accent is a preset (accents) or any hex colour, #rrggbb or #rgb (anything else is teal): the runtime derives the dark and light token ramps (--accent, --accent-fg, --accent-soft, --series-1, and any of --series-2 to --series-6 that would look like the accent) and nudges the lightness so text on the accent and the accent on every surface keep WCAG AA (4.5:1), so a very light or dark colour is shown adjusted. logo and logoDark (the dark theme's, optional) are image URLs: a path relative to the dashboard (/logo.svg, served by Node-RED httpStatic) or http(s); data:, javascript: and //host are dropped. Shown in the top bar and the sidebar, alt text = the title. shortName is the short app name (30 characters) for the home screen / PWA manifest. font, density, radius and card (the dashboard's style, #165, #385) are optional and empty = today's look, which adds nothing to the stylesheet: font is '' (System), humanist, geometric, serif, mono (system font stacks, nothing is downloaded) or custom; custom needs fontFamily (1-60 letters, digits, spaces, - or _) and fontUrl (a same-origin path ending in .woff2 served by Node-RED, e.g. /fonts/plant.woff2 with httpStatic; no scheme, //host, query or special characters, never a third-party font service), otherwise it is System; density is '' (normal) or compact (tighter paddings, gaps and control heights); radius is none, small, '' (normal) or large; card is the look of the widget tiles: '' (outlined: surface, 1px border and shadow), flat (surface, no border, no shadow) or none (transparent, no border, no shadow). They go into the same stylesheet as :root tokens (--font-sans, --pad-k, --gap-k, --ctl-k, --radius-k, --tile-bg, --tile-border, --tile-shadow), after the accent and before css; unknown or invalid values are ignored and logged, and only the dashboard changes, not the builder. css is advanced and unsupported: stylesheet text served after the theme at /<path>/brand.css (up to 50000 characters); selectors and tokens may change between versions. The app object of `init` carries accent, logo, logoDark, shortName (only when set) and brand (a hash of the stylesheet, '' when there is none: the browser puts it in the stylesheet URL)",
    },
    page: {
      node: 'tessera-page',
      note: 'config node: base = the tessera-base id; widgets reference it with `page`',
      roles:
        'optional (#84): comma-separated roles (empty, the default: everyone). A page with roles, and its widgets, reach only the users that have one of them; with no user (no authentication in front of the dashboard) nobody sees it. Enforced on the server: not in init, no updates, events from other browsers dropped',
      instances:
        'optional (#461), for many identical machines: [{ id, name, prefix }], at most 50. The dashboard has one page for each, titled name, at #/<path>/<id>, with its own copy (state included) of every widget of this page. id: lowercase letters, digits and dashes, unique in the page; it is also msg.instance, so keep it when the name changes. In tag, tags, prefix and topic of its widgets, and in the tags of a synoptic diagram, a name that starts with ~/ takes the prefix: ~/Level is RAS1/T101/Level. A name without ~/ is the same for all of them. Empty (default): one page, and ~/ means nothing',
      startHidden:
        'optional (#463, default false): the page is out of the navigation and does not open until a message to tessera-screens shows it. Not access control: use roles',
      config: configOf(defaults['tessera-page']),
      layouts: Object.entries(TEMPLATES).map(([id, t]) => ({
        id,
        label: t.label,
        regions: [...new Set(t.rows.flat())],
        rows: t.rows,
        phoneOrder: t.stack,
        ...(LAYOUT_NOTES[id] && { note: LAYOUT_NOTES[id] }),
      })),
      regions: Object.entries(REGIONS).map(([id, r]) => ({ id, label: r.label, kind: r.kind })),
    },
    grid: {
      columns: 12,
      rowHeight: 104,
      perDashboard:
        'tessera-base sets the grid: gridCols (any integer 4–48) and rowHeight (16–240 px), default 12 × 104; out-of-range values are clamped. Widget width/col/height/row are in that grid; catalog sizes are for 12 × 104 (double width and height for 24 × 44, four times for 48 × 20). The gap between cells is 16 px up to 24 columns and 8 px above (12 px on phones); tessera-base gap is optional: empty (Normal, the default), tight (half: 8, 4 and 6 px) or none (0), and it travels as app.gap in init next to gridCols. Presets: Normal 12 × 104, Fine 24 × 44, Extra fine 48 × 20 (exact conversions between them with a Normal gap; with tight or none a conversion rounds)',
      deviceColumns:
        'tessera-base also sets the columns of tablets and phones. tabletCols: 0 (default) = the tablet uses the desktop grid, placed cells kept; 4–16 = its own count, then widgets auto-flow in reading order with their width scaled to it (round, 1 to tabletCols) and a 16 px gap. phoneCols: 2–8, default 4; phones always auto-flow, compact widgets (stat, switch, button up to a quarter of the grid and one 104 px row) take half of them, the rest all',
      note: 'grid widgets: width 1–gridCols columns, height in rows; col (0 to gridCols−1) and row (0-based) place the top-left corner in a grid region (empty: auto-flow by order, as before); widgets must not overlap; order is the reading order (phones, stack regions); region must exist in the page layout',
      devices:
        'optional per-device layout, empty = same as desktop. Phone is a viewport under 768 px, tablet 768–1023 px, desktop from 1024 px. hideOn: array with "phone" and/or "tablet" (other values are dropped); the widget is not shown on those devices. phoneOrder: integer ≥ 0, the position of the widget on phones among its region (a widget without it keeps its reading position; on a tie, widgets with phoneOrder come first). phoneHeight: integer ≥ 1, rows on phones instead of height',
      widgetConfig: Object.fromEntries(
        RESERVED.map((k) => [k, configOf(defaults['tessera-stat'])[k]]).filter(([, v]) => v),
      ),
    },
    tags: {
      node: 'tessera-tags',
      note: 'optional, core set, no output: a shared read-only table of named values (#158). Widgets bind to a tag with the config key `tag` instead of a wire',
      config: configOf(defaults['tessera-tags']),
      messages: {
        input:
          'msg.payload object: every key is a tag, named "<node name>/<key>". msg.topic + a scalar msg.payload: one tag, "<node name>/<topic>". msg.quality (good | bad | uncertain, default good) applies to every tag of the message. Config `deadband` (absolute, 0 = off, default): a number that moved less than that from the stored value, with the same quality, is ignored (it still refreshes last seen); quality changes and non-numbers are never filtered. A widget gets at most one state per 100 ms from tags (the latest value); append (chart points, table rows) is not coalesced',
      },
      aliases:
        'config `aliases`: [{ topic, name }] (default []). An aliased msg.topic or payload key becomes the tag "<node name>/<name>"; other keys keep their own name. Rows need two non-empty strings (others are skipped with a warning); a repeated topic: the last row wins',
      knownTags:
        'config `tagList`: [{ name, source, type, unit, description }] (default [], at most 5000 tags, strings only, name up to 200 characters; `source` is optional, see below). `name` is a key after the node name and after any alias, so "P101_Run" on a node named PLC1 is the tag "PLC1/P101_Run". A listed tag exists from the deploy on with no value and shows "No data" until its first value; source, type, unit and description (the non-empty ones) are its `meta`, returned by GET <admin root>/tessera/tags. Bad or duplicate rows are skipped with a warning. The editor imports CSV (header row with a name column, optional source, type, unit, description) or a JSON array through POST <admin root>/tessera/tags/import ({ text } → { tags, rejected, error }, flows.write)',
      source:
        'optional `source` of a tagList row (CSV column or JSON field; text, trimmed, up to 500 characters, no control characters): a msg.topic or payload key equal to it sets the tag "<node name>/<name>", exactly like an alias, so one file defines name, mapping and metadata for a whole device (MQTT topics, OPC UA node ids, Modbus register keys). When the aliases table maps the same topic, the alias wins. Two rows with one source: the first wins and the other is rejected (reported, with its row number)',
      lifecycle:
        'a tags node that is deleted or disabled (not a redeploy) makes its tags stale ("No data") and keeps them in the table; two nodes with one name share their tags and both show a status warning',
      binding:
        'every grid widget that takes a value (not section, notification or button) has the config key `tag` (default empty, not required): the full tag name, e.g. "PLC1/P101_Run". The widget gets the value through its normal input, as msg.payload with msg.topic = the tag name, so a widget that takes a value on a wire takes it from a tag. The tag may be bound before it exists. Tags with bad quality, or not updated for the node staleTimeout seconds (0 = off, default), show the widget as "No data". The editor lists the known tags at GET <admin root>/tessera/tags?q= (flows.read, at most 100)',
    },
    alarmRules: {
      node: 'tessera-alarm-rules',
      note: "optional, data set, not a widget, no input, one output: raises and clears alarms from the tag table (#262, part 1 of #159). It is judged from the tags through the hub (setTag), with no wire between a tags node and this one; the alarms are the alarm list's own { active, history } state",
      config: configOf(defaults['tessera-alarm-rules']),
      binding:
        "an alarm list (tessera-alarms) shows the alarms of a rules node when its config `source` (default '', none: the flow feeds the list) is the id of that node (#264, part 3 of #159). The list then keeps nothing of its own, shows the node's active alarms and the first `maxHistory` of its history, and ignores every message from the flow (msg.payload, msg.reset); Ack and Ack all go to the rules node, which updates every list bound to it and sends the acknowledge from its output (state acknowledged, with _client; the list sends nothing). Config `ackRoles` of the rules node and of each list (comma-separated, default '' = anyone who sees the list's page; a value that names no role = nobody) name the roles that can use Ack and Ack all: with both set, a user needs one of each. The server checks it: a refused acknowledge changes nothing, and `init.locks` has { [list id]: { ack: [roles] } } for a browser that lacks one. The node keeps the largest maxHistory of its bound lists (50 with none, at most 1000). A source that is not a rules node leaves the list empty with a status warning. Several lists can share one rules node",
      rules:
        'config `rules`: [{ tag, when, limit, deadband, onDelay, priority, text, group }] (default []). tag: the full tag name, e.g. "PLC1/Tank1_Level"; when: true | false | > | < | >= | <=; limit: a number (a numeric string is accepted), blank only for true and false; deadband and onDelay: numbers >= 0, blank = 0; priority: 1-4, blank = 2; text: blank = "<tag> <when> <limit>" ("<tag> <when>" for true and false); group: free text for first-out (see `firstOut`), trimmed, blank or missing = no group. A row that fails is skipped with a warning, and so is a second row with the same id; a tag can have several rules, e.g. > 80 priority 3 and > 90 priority 1',
      id: 'the rule id is "<tag>:<when><limit>" (limit as a number, e.g. "PLC1/Tank1_Level:>90"; "PLC1/P101_Run:true" for true and false), the same across deploys',
      priority: [
        { priority: 1, severity: 'critical' },
        { priority: 2, severity: 'major' },
        { priority: 3, severity: 'minor' },
        { priority: 4, severity: 'info' },
      ],
      judging:
        'true and false match true or 1, and false or 0; a comparison needs a finite number; any other value is not judged and the rule keeps its state. deadband: once raised, the value has to come back past limit - deadband (> and >=) or limit + deadband (< and <=) to clear. onDelay: seconds the condition must hold before it raises, 0 = at once; clearing is not delayed. A tag with quality bad, or stale ("No data"), is not judged (its alarms keep their state and a pending onDelay is cancelled): it raises one communication alarm, id "<tag>:comm", priority 2 (major), text "<tag>: bad quality" or "<tag>: no data", cleared by the next value that is not bad (judged as usual; a tag back from stale is judged even with the same value). uncertain is judged, and its alarm text ends with " (uncertain)". A tag with no value since the start is not judged. A redeploy judges the current value of each tag at once',
      messages: {
        output:
          '{ payload: { tag, rule, state, priority, severity, text, value, quality, ts, user }, topic } on every change: state is raised | cleared | acknowledged | shelved | unshelved | escalated; rule is the rule id; value and quality are those of the tag that decided it (null for an acknowledgement, a shelve and an unshelve); ts is in ms; user is the name of the dashboard user who acknowledged, shelved or unshelved, null without a login, for an expiry or a cleared alarm and in the other states; an escalated one also has level and elapsed (see `escalation`); topic is the node topic, or the tag name when it is empty; an alarm of a group also has group, and firstOut: true when it is the first-out (see `firstOut`)',
      },
      shelving:
        "an alarm list bound to the node (`source`) can shelve one active alarm for a while (#292, ISA-18.2). The list sends the browser event `shelve` with { id, minutes, reason } and `unshelve` with the alarm id (no new WebSocket message type); the rules node checks everything and a refused request changes nothing. minutes is one of 15, 60, 240, 480 and not above the node's config `shelveMax` (hours, default 8, 0 = no shelving; blank or invalid = 8); reason is non-empty text (trimmed, at most 200 characters); the alarm must be active (not cleared) and not shelved yet. Config `shelveRoles` (comma-separated, like a page's roles; default '' = anyone who sees the list's page) names the roles whose users may shelve and unshelve: the check is on the server with the connecting user. A shelved alarm keeps ack as it was (shelving does not acknowledge), has `shelved: { time, until, user, reason }` in the list's active alarms, is ignored by the audio widget and by the list's counts, and 'Ack all' skips it. It ends when it is unshelved from the list, at `until` (also after a restart when the node persists: re-armed from the stored time, and one already past ends at the start) or when the alarm clears. Each change is one output message (state shelved | unshelved) with the usual fields and user (name or null), reason ('manual', 'expired' for the expiry, 'cleared' when the alarm cleared, or the operator's text for a shelve) and until (ms), and an entry { id, kind: shelved | unshelved, severity, text, time, user, reason, until } at the top of the list's history. The list's state also carries `shelve: { choices: [minutes…], roles: […] }` for what to offer; a list with no `source` offers none and ignores both events",
      escalation:
        "an alarm that stays unacknowledged escalates (#294), per priority and in up to 3 levels. Config `escalateP1`, `escalateP2`, `escalateP3`, `escalateP4` (default '' = that priority does not escalate): comma-separated minutes since the alarm was raised, strictly increasing and positive, at most 3, fractions allowed, e.g. \"5, 15, 30\" (a single number also works); a list that is not valid (not numbers, zero or negative, not increasing, more than 3) is ignored with a node warning and that priority does not escalate. The time counts while the alarm is active (not cleared), unacknowledged and not shelved: acknowledging or clearing stops it, shelving pauses it and unshelving resumes from the time already counted (the shelved time is excluded), and a re-raise is a new occurrence that starts at 0. Each level is one output message with state escalated, the usual fields (value and quality null, user null) plus level (1-3) and elapsed (minutes counted, 2 decimals), and an entry { id, kind: escalated, severity, text, time, level, elapsed } at the top of the list's history; the alarm in the list's active alarms has `level` while it escalated (it stays after an acknowledge). The audio widget is unchanged; a list with no `source` has no escalation. With persistence the level and the counted time are kept with the alarm and the timers are armed again at the start (a level longer than a timer can wait, about 24.8 days, waits in steps); levels that passed while Node-RED was down are not sent one by one: only the highest reached is, once, as soon as the node is up",
      firstOut:
        "first-out per group (#293, ISA-18.2): rules whose `group` text is the same (trimmed) form a group. An alarm raised while no other alarm of its group is in the list (every other is cleared and acknowledged, or there is none) is the group's first-out: it has `firstOut: true` and `group` in the list's active alarms; later alarms of the burst have `group` only. The mark ends when every alarm of the group is cleared and acknowledged (a cleared, unacknowledged alarm still holds the burst), the next raise starts a new burst; there is no manual reset and shelving does not change it. Two alarms raised in the same evaluation: the first one evaluated wins (the first rule of the tag in the table). The output message of a grouped alarm also has `group`, and `firstOut: true` for the first-out one, in every message of it (raised, cleared, acknowledged, shelved, unshelved, escalated); the alarm's own history entry keeps both. The list's CSV keeps its columns. With persistence the flag is kept; a rule with no group changes nothing, and a group given to a rule applies to the alarms raised after the redeploy",

      persistence:
        "config `persist` (#83): '' (default) follows the dashboard default, 'yes' keeps and 'no' does not keep the alarms across a Node-RED restart; tag values are not kept, so a rule judges nothing until its tag gets a value after the start",
    },
    alarmFigures: {
      node: 'tessera-alarm-figures',
      note: 'optional, data set, not a widget, one input, one output: the figures of the alarms of a tessera-alarm-rules node in a period (#464). Its messages feed the widgets there are (stat, bar chart, table) and the summary of a shift report',
      config: configOf(defaults['tessera-alarm-figures']),
      source:
        'config `source`: the id of a tessera-alarm-rules node (required). No wire joins them. `hours` (default 24): the period of a message that has none. `keep` (days, default 31): how long the record is kept',
      storage:
        'while the node is deployed, each alarm raised, acknowledged, shelved and unshelved is one line of <userDir>/tessera-alarms/<node id>/<YYYY-MM-DD>.jsonl (UTC days). Alarms raised before the first deploy of the node are not counted as raised',
      messages: {
        input:
          "msg.payload { hours }: the last hours; or { from, to }: ISO 8601 with its offset or ms, as the 'end' message of tessera-schedule (its 'start' is ignored); anything else: the node's `hours`. A period that has not ended goes up to now; one that is not valid is an error",
        output:
          'the fields of the input payload plus { from, to, raised, perHour, frequent, acknowledged, waiting, missed, partial }. frequent: the 10 alarms raised most often, [{ label, value, rule, severity }], ready for tessera-bar and tessera-table. acknowledged: { count, average, longest } of the alarms acknowledged in the period, in minutes (null with none). waiting: { count, longest } of those nobody has acknowledged at its end, cleared and shelved ones included, not in the average. missed: raised again before the last time was acknowledged. The time an alarm is shelved is not waiting. partial: true when the record begins after `from`; perHour is then of the recorded part',
      },
    },
    history: {
      node: 'tessera-history',
      note: 'optional, data set, not a widget, no input, no output: records the value of tags over time (#266, part 1 of #160). It subscribes through the hub (setTag) by tag name, or by prefix for a `prefix/*` row (tags created after the deploy too), so no wire is needed. The samples are read back through the store, over HTTP (see `endpoint`)',
      config: configOf(defaults['tessera-history']),
      rows: 'config `rows`: [{ tag, mode, deadband, interval, keep, agg }] (default []). tag: a full tag name (e.g. "PLC1/Tank1_Level") or a prefix that ends in "/*" (e.g. "PLC1/*"); a tag matched by two rows uses the exact row, then the longest prefix. mode: change (default) | periodic. deadband (change): a number is recorded only when it moves more than this from the last recorded one, blank or 0 = every change, a value that is not a number records every change. interval (periodic): seconds, at least 1, blank = 10. keep (#299): days of history for the tags of the row, blank = the node `retention` (a row may keep more or less). agg (#299): how a long range is reduced for the tags of the row, minmax (default: the min and max of each interval) | avg | min | max (one row per interval). A row that fails (no tag, a * that is not the last /*, unknown mode, deadband below 0, interval below 1 for a periodic row, keep not a number > 0, unknown agg, a second row for the same tag) is skipped with a warning',
      sample:
        '[ts, value, quality]: ts in ms, quality good | uncertain | bad | stale. A bad or stale period is recorded as a sample with that quality, so a trend shows the gap. A tag that has a value when the node starts is recorded at once',
      storage:
        "config `retention` (days, default 30), `maxSize` (MB, default 500) (the days for the tags whose row has no `keep`) and `store` ('built-in' by default, 'sqlite' or the name an extension registered with registerHistoryStore(name, factory), taken from require('@fgjcarlos/node-red-tessera')(RED) inside its Node-RED node file, like defineWidget). The built-in store appends [ts, value, quality] lines to <userDir>/tessera-history/<tag-id>/<YYYY-MM-DD>.jsonl (UTC days; tag-id: lowercase letters, digits, _ and - as they are, a capital as ^ and its lowercase letter, anything else as %xx per UTF-8 byte; an id of more than 200 bytes is a readable start, ~ and the sha256 of the whole name). Samples are written every 5 s, at 500 samples and when the node closes. Retention and the size cap delete whole day files, the oldest first, when the node starts and every hour; the size cap never deletes a file of the current UTC day. Two history nodes that record the same tag write every sample twice. The 'sqlite' store (#297, Node.js 22.13 or later, node:sqlite, no dependency; an older Node shows a red status) keeps every tag in one database, <userDir>/tessera-history.db: table samples(tag TEXT, ts INTEGER ms, value, quality TEXT) where a finite number is a number and any other value (string, boolean, object, null) is JSON text; retention and the size cap work by whole UTC days like the built-in store, the cap never deletes the current UTC day; history already in the built-in store is copied by the package's command `npx tessera-history-migrate` (in the userDir, after switching the node: only what is older than the first sample the new store has; --to <store>, --store-module <file>)",
      endpoint:
        "GET /<path>/history?tag=<name>&tag=<name>&from=<ms>&to=<ms>&points=<n>&agg=<minmax|avg|min|max>&before=1 (#267, part 2 of #160), on the dashboard's own httpNode with its access (none until #84), `Cache-Control: no-store`. `tag` repeats (1 to 50; a name is repeated at most once in the answer); `from` is required and `to` defaults to now, both whole ms since the epoch with from <= to and a span of at most 366 days; `points` is a whole number, default and maximum 1000 per tag, clamped to at least 3. Answer 200: { tags: { <name>: [[ts, value, quality], ...] } }, oldest first, within [from, to]: a numeric tag reduced to at most `points` rows (by `agg`, default the row's `agg`: minmax = the min and max of each interval, so a spike survives; avg = one row per interval at the mean time of its samples with their mean value, uncertain when one of them is; min or max = the sample itself; plus the first bad or stale row so a gap does; the intervals span from..to; an unknown agg is a 400; a store that does not know `agg` answers min and max), a state tag (values that are not numbers) with its changes only (a row equal to the row before it in value and quality is left out), at most 10000 rows per tag, the oldest: when there were more, the answer also has `truncated: [names]` (left out when nothing was cut); `reduced: [names]` (#306) lists the numeric tags with more samples in the range than the rows answered; numeric and state rows of one tag come back together by ts. The built-in store reduces while it streams its files line by line, so memory does not grow with the range. The samples still in the node's buffer are included, also when the store fails (a write in flight is waited for first); a tag recorded by two history nodes is answered by the first node that records it. `before=1` (#306; any other value is a 400) adds `before: { <name>: [ts, value, quality] }`, the last sample older than `from` of each tag that has one (what an on-change tag was worth when the range starts). Only tags a tessera-history node records are answered: any other makes the request a 404 { error, unknown: [names] } and nothing is read. A bad or missing tag, from, to, points or agg is a 400 { error }; a store that fails is a 500 { error } with no detail (the cause is in the Node-RED log). No WebSocket message: the protocol is unchanged",
      adapter:
        'registerHistoryStore(name, factory), from require("@fgjcarlos/node-red-tessera")(RED): factory({ userDir, retentionDays, maxMB }) returns { write(samples) with samples [{ tag, ts, value, quality }] (batched, may return a promise), query(tag, from, to, points) -> Promise of [ts, value, quality][] in [from, to], at most `points` rows (min and max per interval) for a numeric tag and every change for a state, last(tag, before) optional -> Promise of the newest [ts, value, quality] older than `before` or null (#306), prune(before) optional }. A write that fails after storing part of the batch can throw an error with `unwritten` (the samples left): only those are kept. A failing write shows on the node status and the samples wait in a memory buffer of at most 10000, the oldest dropped first',
    },
    schedule: {
      node: 'tessera-schedule',
      note: 'optional, data set, not a widget, no input, one output: shifts, planned stops and holidays (#295). A weekly calendar plus dated or yearly exceptions in the node time zone; it sends the edges of every slot and keeps the active slot in a tag',
      config: configOf(defaults['tessera-schedule']),
      slots:
        "config `slots`: [{ name, days, start, end }] (default []). name: non-empty text, the tag value while active; days: the weekdays it starts on, any of 'mon' 'tue' 'wed' 'thu' 'fri' 'sat' 'sun'; start and end: 'HH:MM' local time, end may be '24:00'; an end at or before the start runs into the next day ('22:00'-'06:00'). Weekly slots must not overlap: a slot that overlaps an earlier one, or that fails, is ignored with a warning. Adjacent spans with the same name are one slot",
      exceptions:
        "config `exceptions`: [{ from, to, start, end, name }] (default []). from and to: 'YYYY-MM-DD' (to empty = from), or both 'MM-DD' for every year (#361: to before from crosses the new year, '02-29' only in leap years), start and end: 'HH:MM' applied to each day (both empty = the whole day). In its span an exception replaces the weekly slots: name = that slot (e.g. 'Planned stop'), empty name = no slot (holiday). The first matching exception wins",
      tz: "config `tz`: an IANA time zone ('Europe/Madrid'), empty = the server zone. Slots follow the local clock across DST changes; a start in the skipped hour starts when the clock jumps, an ambiguous one at its first occurrence. An unknown zone: the node does nothing and shows a red status",
      messages: {
        output:
          "at every change: msg.payload { event: 'start' | 'end', slot, from, to } (from/to: ISO 8601 with the zone offset, e.g. '2026-12-14T06:00:00+01:00', null when no change is found), msg.topic = slot. From A to B: end A, then start B; to no slot: only end. On deploy or restart: start of the current slot with its real from (nothing when no slot is active)",
      },
      tag: "config `tag`: the full tag name (e.g. 'Plant/Shift', empty = none) that holds the active slot name, null when none (quality good). A deleted or disabled node leaves it stale",
    },
    screens: {
      node: 'tessera-screens',
      note: 'optional, core set, not a widget, one input, one output: tells the flow which screens are open, on every dashboard, opens a page on them (#454), and shows or hides a page for everybody (#463). A screen is a browser that shows a dashboard; the builder and the previews are not',
      config: configOf(defaults['tessera-screens']),
      name: 'a screen has a name when its address does: /<path>/?screen=wall-1 (up to 64 characters; several screens can share it). It is not an identity. Every output the screen causes carries it in msg._client.screen',
      messages: {
        input:
          'msg.payload.page: the path of the page to open. Where: with msg.screen, on every screen with that name (empty is an error); else with msg._client.id, on that browser; else on every screen. msg.payload.dashboard (optional): only on the screens of that dashboard path. A page no dashboard has is an error. A screen never opens a page its user may not see, one with typed text not sent stays and shows a notice with a link, and one that is not open does not get it later. With msg.payload.visible (true or false, nothing else) no page is opened: the page is shown or hidden on every browser of every dashboard with that path (or of msg.payload.dashboard); msg.screen is then an error and msg._client is not used. A hidden page is not in the navigation and does not open; a browser that shows it goes to the first page it may see. It is kept in the context of the page node, until its startHidden changes. For a page with instances, page is the path of one (tank/tank-1) or of all (tank). It is not access control: use roles',
        output:
          "{ payload: { event: 'connect' | 'page' | 'leave', page, dashboard, open }, topic, _client: { id, screen, user } }. page: the path of the page shown (the last one in leave; null: it may see none); dashboard: the path of its dashboard; open: how many screens with the same name are open now. A cut of less than 10 s is not reported and the screen keeps its id; a reload is leave and connect; when the node starts, each open screen is a connect",
      },
    },
    categories: CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
    nodeSets: {
      note: 'Node-RED node sets: each can be disabled in Manage palette (except tessera, the core). A flow that uses a type from a disabled set stops every flow of the instance until the set is enabled again. A running dashboard serves /<path>/catalog.json without the disabled ones (listed in `disabled`).',
      sets: Object.keys(nodeSets(pkg)).map((name) => ({
        name,
        core: name === 'tessera',
        types: [
          ...(name === 'tessera' ? ['tessera-base', 'tessera-page', 'tessera-tags', 'tessera-screens'] : []),
          ...Object.keys(CATALOG)
            .filter((t) => nodeSet(t) === name)
            .map((t) => `tessera-${t}`),
          ...(name === 'tessera-data'
            ? ['tessera-alarm-rules', 'tessera-alarm-figures', 'tessera-history', 'tessera-schedule']
            : []),
        ],
      })),
    },
    widgets,
    symbols: {
      note: 'the symbols a tessera-synoptic diagram draws (items of type symbol cite `sym: "<pack>/<name>"`), from ui/symbols/core, validated as the runtime does. `props` are the properties an item can bind (`bind: { <name>: { tag, … } }`, type number, text or boolean), `ports` where a pipe connects (x and y 0–1 of the symbol box, dir n, e, s or w), `size` its box. A running dashboard also lists the symbols of extension packs, with the same fields, at `index`',
      index: '/<path>/symbols/index.json',
      docs: `${DOCS}/components/synoptic/`,
      list: [
        ...symbols.entries(
          'core',
          symbols.loadDir(path.join(ROOT, 'ui', 'symbols', 'core'), 'core', (m) => {
            throw new Error(m);
          }),
        ),
      ],
    },
    pageTemplates: PAGE_TEMPLATES.map((t) => ({
      id: t.id,
      label: t.label,
      description: t.description,
      layout: t.layout,
      widgets: t.widgets.map((w) => ({
        type: w.type,
        node: `tessera-${w.type}`,
        region: w.region ?? 'main',
        width: w.width ?? CATALOG[w.type].size[0],
        height: w.height ?? CATALOG[w.type].size[1],
        props: w.props,
      })),
    })),
    builderConventions: {
      flow: 'new widgets go to a flow (tab) named "Tessera UI"',
      groups:
        'one Node-RED group per page, named after the page title; page-less nodes (notifications) go to a "Feedback" group',
      icons:
        'widget icons are Lucide names (https://lucide.dev/icons); the node config key is uiIcon (icon is reserved by Node-RED)',
    },
  };
}

/** Net open brackets in a line of JS, ignoring those inside string literals. */
function bracketDelta(line) {
  let d = 0;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if ('([{'.includes(ch)) d++;
    else if (')]}'.includes(ch)) d--;
  }
  return d;
}

/** MDX → plain Markdown: drop imports, `export const` data blocks and JSX components (live demos). */
export function stripMdx(src) {
  const out = [];
  let depth = 0; // open brackets of an export block being skipped
  let inCode = false;
  let inCard = false;
  for (const line of src.split('\n')) {
    if (/^```/.test(line)) inCode = !inCode;
    if (!inCode && depth === 0 && /^import\s/.test(line)) continue;
    if (!inCode && (depth > 0 || /^export\s+const\s/.test(line))) {
      depth += bracketDelta(line);
      depth = Math.max(0, depth);
      continue;
    }
    // card bodies are indented JSX children: dedent them (never code blocks)
    if (!inCode && /^\s*<Card\s/.test(line)) inCard = true;
    if (!inCode && /^\s*<\/Card>/.test(line)) inCard = false;
    out.push(inCard && !inCode ? line.trimStart() : line);
  }
  return out
    .join('\n')
    .replace(/^<\/?Feature[^>]*>\s*$/gm, '') // the home page's sections: their text stays
    .replace(/^<img slot="media"[^>]*\/>\s*$/gm, '')
    .replace(/^<[A-Z][\w.]*[\s\S]*?\/>\s*$/gm, '') // live demo components
    .replace(/^\s*<Card title="([^"]+)"[^>]*>\s*$/gm, '### $1') // Starlight cards → headings
    .replace(/^\s*<\/?(Card|CardGrid)>\s*$/gm, '')
    .replace(/^<p style=[^>]*>.*<\/p>\s*$/gm, '') // notes about the live demos

    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** All docs pages as one text file, in sidebar order, without imports and live demos. */
export function buildLlmsFull() {
  const base = path.join(ROOT, 'docs', 'src', 'content', 'docs');
  const pages = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.mdx?$/.test(f.name)) pages.push(p);
    }
  };
  walk(base);
  const parsed = pages.map((p) => {
    const src = fs.readFileSync(p, 'utf8');
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(src);
    const meta = fm?.[1] ?? '';
    const title = /^title:\s*(.+)$/m.exec(meta)?.[1].trim() ?? path.basename(p);
    const description = /^description:\s*(.+)$/m.exec(meta)?.[1].trim() ?? '';
    const order = /(^|\/)index\.mdx?$/.test(p) ? -1 : Number(/order:\s*(\d+)/.exec(meta)?.[1] ?? 99);
    const rel = path.relative(base, p).replace(/\\/g, '/');
    const body = stripMdx(src.slice(fm ? fm[0].length : 0));
    const section = rel.includes('/') ? rel.split('/')[0] : '';
    return { rel, title, description, order, section, body };
  });
  const sectionRank = { '': 0, concepts: 1, components: 2 };
  parsed.sort(
    (a, b) =>
      (sectionRank[a.section] ?? 3) - (sectionRank[b.section] ?? 3) || a.order - b.order || a.rel.localeCompare(b.rel),
  );
  const url = (rel) => `${DOCS}/${rel.replace(/(index)?\.mdx?$/, '')}`;
  return [
    '# Tessera — full reference',
    '',
    `> Every page of ${DOCS} as plain text, for AI agents. The machine-readable widget catalog (node types, config keys, fields, layouts, templates) is at ${DOCS}/catalog.json, and a running dashboard serves the installed version at /<path>/catalog.json.`,
    '',
    ...parsed.flatMap((p) => [
      `\n---\n\n# ${p.title}\n`,
      `Source: ${url(p.rel)}`,
      p.description ? `\n${p.description}\n` : '',
      p.body,
    ]),
    '',
  ].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = path.resolve(process.argv[2] ?? '.');
  fs.mkdirSync(out, { recursive: true });
  const catalog = await buildCatalog();
  fs.writeFileSync(path.join(out, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`);
  let note = `catalog.json (${catalog.widgets.length} widgets)`;
  if (process.argv.includes('--llms')) {
    const txt = buildLlmsFull();
    fs.writeFileSync(path.join(out, 'llms-full.txt'), txt);
    note += `, llms-full.txt (${Math.round(txt.length / 1024)} KB)`;
  }
  console.log(`build-catalog: ${note} → ${path.relative(process.cwd(), out) || '.'}`);
}
