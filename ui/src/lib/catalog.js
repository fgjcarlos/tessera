// Widget catalog for the builder: palette entries, default sizes, default
// props, sample data for previews, and the mapping between widget props (what
// the browser renders) and node config (what the Node-RED editor stores).
// Pure data + helpers: shared by the palette, the editor bridge, the
// properties inspector and page templates.

import { DEFAULT_TEMPLATE, DEFAULT_SVELTE } from './template.js';
import { KINDS, SYMBOLS } from './equipment-kinds.js';
import { CARDS, CARD_COLORS } from './rules.js';
import { t } from './i18n.js';

/** Palette sections, in display order. New widget kinds add their own. */
export const CATEGORIES = [
  { id: 'indicators', label: 'Indicators', icon: 'activity' },
  { id: 'charts', label: 'Charts', icon: 'chart-line' },
  { id: 'data', label: 'Data', icon: 'table' },
  { id: 'controls', label: 'Controls', icon: 'sliders-horizontal' },
  { id: 'inputs', label: 'Inputs', icon: 'text-cursor-input' },
  { id: 'media', label: 'Media', icon: 'image' },
  { id: 'hmi', label: 'HMI', icon: 'factory' },
  { id: 'advanced', label: 'Advanced', icon: 'code-xml' },
  { id: 'layout', label: 'Layout', icon: 'frame' }, // page structure (sections), in the core set
  { id: 'feedback', label: 'Feedback', icon: 'bell' },
  { id: 'extensions', label: 'Extensions', icon: 'puzzle' }, // extension packages (#69) without a category of their own
];

// A small synoptic (DESIGN.md "HMI: sinópticos", schema v1): a tank, a pump and a valve with the core symbols. For
// previews and demos: the widget's `diagram` is not a catalog prop (a running dashboard gets the URL of the clean diagram,
// the node config the object), so a template or a copy of the style never carries it.
export const SAMPLE_DIAGRAM = {
  v: 1,
  canvas: { w: 360, h: 250, grid: 10, theme: 'classic' },
  items: [
    {
      id: 'tank',
      type: 'symbol',
      sym: 'core/tank',
      x: 20,
      y: 46,
      w: 80,
      h: 120,
      bind: {
        level: {
          tag: 'PLC1/Tank1_Level',
          span: [0, 100],
          rules: [
            { op: 'ge', v: 90, set: { color: 'alarm-1', blink: true } },
            { op: 'ge', v: 75, set: { color: 'alarm-3' } },
          ],
        },
        value: { tag: 'PLC1/Tank1_Level', fmt: { dec: 0, unit: '%' } },
      },
    },
    {
      id: 'pump',
      type: 'symbol',
      sym: 'core/pump',
      x: 150,
      y: 146,
      w: 80,
      h: 90,
      bind: { running: { tag: 'PLC1/P101_Run' } },
      cmd: { action: 'toggle', tag: 'PLC1/P101_Run', confirm: 'Switch pump P-101?' },
    },
    {
      id: 'valve',
      type: 'symbol',
      sym: 'core/valve',
      x: 270,
      y: 56,
      w: 60,
      h: 70,
      bind: { open: { tag: 'PLC1/V101_Open' } },
      cmd: { action: 'toggle', tag: 'PLC1/V101_Open' },
    },
    {
      id: 'p1',
      type: 'pipe',
      kind: 'pipe',
      pts: [
        [60, 166],
        [60, 196],
        [150, 196],
      ],
      bind: { flow: { tag: 'PLC1/P101_Run' } },
    },
    {
      id: 'p2',
      type: 'pipe',
      kind: 'pipe',
      pts: [
        [216, 151],
        [216, 106],
        [270, 106],
      ],
      bind: { flow: { tag: 'PLC1/V101_Open' } },
    },
    { id: 'title', type: 'text', x: 20, y: 24, text: 'Tank 1' },
  ],
};

// `style`: the visual prop keys of the widget (copy / paste style, #103; exported in catalog.json). Never
// data, topic, page or geometry. Extension widgets declare their own list (none: they have no style).
// `inline`: the text props edited in place in the builder (double-click, or Enter on the selected widget for the
// first; #100; exported in catalog.json): the title (`label`) of every widget with a header, the text of `text`, the
// caption of `button`. Same opt-in for extension widgets (none by default).
const unconfirmed = (payload) =>
  `; with \`waitFor\` set, a second output (there only then) sends { payload: { state: 'unconfirmed', ${payload} }, topic, instance?, _client } when the equipment did not confirm in time`;
const UNCONFIRMED = unconfirmed('sent, value');
const UNCONFIRMED_HMI = unconfirmed('item, part?, action, sent, value');

export const CATALOG = {
  stat: {
    category: 'indicators',
    style: ['decimals', 'warn', 'alarm'],
    inline: ['label'],
    tags: ['value', 'kpi', 'number', 'metric', 'sparkline', 'threshold', 'alarm'],
    label: 'Stat',
    icon: 'hash',
    description: 'A value with unit and sparkline',
    size: [3, 1],
    outputs: 0,
    messages: { input: 'number (or text) → the value; numbers feed the sparkline', output: null },
    props: { label: 'Value', unit: '', decimals: 1 },
    sample: () => {
      const history = walk(40, 42, 1.5);
      return { value: history.at(-1), history };
    },
  },
  text: {
    category: 'indicators',
    style: ['format', 'size', 'align', 'color'],
    inline: ['format', 'label'],
    tags: ['label', 'message', 'state', 'status', 'string', 'note', 'markdown', 'format'],
    label: 'Text',
    icon: 'type',
    description: 'Text or a formatted value',
    size: [3, 1],
    outputs: 0,
    messages: { input: 'any → the text; objects as JSON unless `format` picks a field ({{payload.id}})', output: null },
    props: { label: 'Status', format: '', size: 'md', align: 'left', color: 'neutral', markdown: false },
    sample: () => ({ value: 'RUNNING' }),
  },
  status: {
    category: 'indicators',
    style: ['style'],
    inline: ['label'],
    tags: ['led', 'state', 'on/off', 'indicator', 'lamp', 'badge', 'fault', 'alarm', 'running', 'boolean'],
    label: 'Status',
    icon: 'circle-dot',
    description: 'Device state as an LED, pill or tile',
    size: [3, 1],
    outputs: 0,
    messages: {
      input:
        'string | number | boolean → matched (case-insensitive) to a configured state; on/off, 1/0, yes/no match true/false',
      output: null,
    },
    props: {
      label: 'Status',
      style: 'led',
      states: [
        { value: 'true', label: 'On', color: 'success', icon: '', blink: false },
        { value: 'false', label: 'Off', color: 'neutral', icon: '', blink: false },
      ],
    },
    sample: () => ({ value: true }),
  },
  progress: {
    category: 'indicators',
    style: ['decimals', 'warn', 'alarm', 'orientation', 'showValue'],
    inline: ['label'],
    tags: ['bar', 'level', 'tank', 'fill', 'percent', 'progress', 'meter', 'threshold', 'alarm'],
    label: 'Progress',
    icon: 'chart-bar-big',
    description: 'Progress bar or tank level',
    size: [3, 1],
    outputs: 0,
    messages: { input: 'number (or numeric string) within min..max; non-numbers clear the value', output: null },
    props: { label: 'Level', unit: '%', min: 0, max: 100, decimals: 0, orientation: 'horizontal', showValue: false },
    sample: () => ({ value: 68 }),
  },
  gauge: {
    category: 'indicators',
    style: ['decimals', 'warn', 'alarm'],
    inline: ['label'],
    tags: ['dial', 'meter', 'level', 'percent', 'range', 'threshold', 'alarm'],
    label: 'Gauge',
    icon: 'gauge',
    description: 'Radial gauge with alarm zones',
    size: [3, 3],
    outputs: 0,
    messages: { input: 'number within min..max (null, empty or non-numeric clears the value)', output: null },
    props: { label: 'Gauge', unit: '%', min: 0, max: 100, decimals: 0 },
    sample: () => ({ value: 64 }),
  },
  chart: {
    category: 'charts',
    style: [],
    inline: ['label'],
    tags: ['line', 'trend', 'time series', 'history', 'plot', 'real-time'],
    label: 'Chart',
    icon: 'chart-spline',
    description: 'Real-time line chart',
    size: [6, 3],
    outputs: 1,
    messages: {
      input:
        "number → appended to the series named by msg.topic (msg.timestamp optional); [] clears; anything else (null, '', non-numeric) is never a 0: it is ignored, or with gaps on it appends a gap point (y = null, the line breaks; consecutive gaps collapse). Bound to tags (#268): the config `tags` (full tag names, plus the single `tag`) are one series each, named by the tag and fed from the tag table like a wire would (a bad or stale tag is a gap with gaps on); with `range` (1h, 8h, 24h or 7d; empty = a flow-fed chart, today's behaviour) the browser also loads that range of history over HTTP (GET <path>/history, from a tessera-history node recording the tags; a tag nobody records stays live only) on load and when the viewer picks another range or a custom one in the tile, then keeps appending the live values. The value axis (#449) follows the data; msg.ui.min / msg.ui.max (or the config) keep an end fixed, null = automatic, and msg.ui.limits replaces the limit lines: a list of { value, label, color (neutral, accent, success, warning or danger), axis ('right', or the left one when missing) }, only drawn: an alarm is set in a tessera-alarm-rules node. msg.ui.rightSeries (series names: a list or a text with commas) puts those series on a second axis at the right with its own rightUnit, rightMin and rightMax. The viewer can zoom the time axis in the tile: it stays in that browser and sends nothing",
      output:
        'a CSV export (the download button, while exportable): { widget, what: "chart", count: rows written, ts: server clock }',
    },
    props: {
      label: 'Chart',
      unit: '',
      min: '',
      max: '',
      limits: [],
      rightSeries: '',
      rightUnit: '',
      rightMin: '',
      rightMax: '',
      window: 120,
      maxPoints: 500,
      gaps: true,
      exportable: true,
      range: '',
    },
    sample: () => null,
    series: () => {
      const now = Date.now();
      return walk(120, 50, 2).map((y, i) => [now - (120 - i) * 1000, 'value', y]);
    },
  },
  bar: {
    category: 'charts',
    style: ['decimals', 'orientation', 'stacked', 'showValues'],
    inline: ['label'],
    tags: ['bar', 'column', 'histogram', 'compare', 'grouped', 'stacked', 'categories', 'production', 'shift'],
    label: 'Bar chart',
    icon: 'chart-column',
    description: 'Compare values by category',
    size: [6, 3],
    outputs: 1,
    messages: {
      input:
        '{ label: value } or [{ label, value, series? }] → replaces the series named by msg.topic (or each item.series); null or [] clears',
      output:
        'the clicked bar: { label, series, value }; a CSV export (the download button, while exportable): { widget, what: "bar", count: rows written, ts: server clock }',
    },
    props: {
      label: 'Units per shift',
      unit: '',
      decimals: 0,
      orientation: 'vertical',
      stacked: false,
      showValues: true,
      min: '',
      max: '',
      exportable: true,
    },
    sample: () => ({
      labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      series: ['Line 1', 'Line 2'],
      data: {
        'Line 1': { Mon: 420, Tue: 465, Wed: 398, Thu: 512, Fri: 470 },
        'Line 2': { Mon: 380, Tue: 352, Wed: 410, Thu: 436, Fri: 401 },
      },
    }),
  },
  pie: {
    category: 'charts',
    style: ['decimals', 'donut', 'labels'],
    inline: ['label'],
    tags: ['pie', 'donut', 'share', 'percent', 'breakdown', 'distribution', 'parts', 'downtime'],
    label: 'Pie chart',
    icon: 'chart-pie',
    description: 'Parts of a whole, as a pie or donut',
    size: [4, 3],
    outputs: 1,
    messages: {
      input: '{ label: value } or [{ label, value }] → replaces every slice; null or [] clears',
      output:
        'the clicked slice: { label, series: "value", value }; a CSV export (the download button, while exportable): { widget, what: "pie", count: rows written, ts: server clock }',
    },
    props: { label: 'Downtime by cause', unit: 'min', decimals: 0, donut: true, labels: 'percent', exportable: true },
    sample: () => ({
      labels: ['Changeover', 'Breakdown', 'Cleaning', 'No material'],
      series: ['value'],
      data: { value: { Changeover: 42, Breakdown: 27, Cleaning: 18, 'No material': 9 } },
    }),
  },
  'state-timeline': {
    category: 'charts',
    style: [],
    inline: ['label'],
    tags: [
      'timeline',
      'state',
      'run',
      'stop',
      'fault',
      'idle',
      'shift',
      'machine',
      'downtime',
      'oee',
      'bands',
      'history',
    ],
    label: 'State timeline',
    icon: 'align-left',
    description: 'Run, idle, stop and fault over the shift, one row per machine',
    size: [6, 2],
    outputs: 1,
    messages: {
      input:
        "string | number | boolean → the state the machine named by msg.topic is in from msg.timestamp (ms, default now) on; the same state again is ignored, null, '' and objects are no state; an array of { topic?, payload, timestamp } loads a history and replaces every series it names; [] clears. States are matched (case-insensitive) to the configured list, any other is drawn as unknown",
      output:
        'the clicked band (or Enter on it): { series, state, from, to } built from the stored history, from and to in ms, to null while the state goes on',
    },
    props: {
      label: 'Machine states',
      window: 28800,
      maxChanges: 2000,
      states: [
        { value: 'run', label: 'Run', color: 'success', icon: '', blink: false },
        { value: 'idle', label: 'Idle', color: 'warning', icon: '', blink: false },
        { value: 'stop', label: 'Stop', color: 'neutral', icon: '', blink: false },
        { value: 'fault', label: 'Fault', color: 'danger', icon: '', blink: false },
      ],
    },
    sample: () => null,
    // [timestamp, series, state] changes of two machines over the last 8 h, like the runtime's points
    series: () => {
      const now = Date.now();
      const plan = {
        'Line 1': [
          [8, 'run'],
          [6.2, 'idle'],
          [5.8, 'run'],
          [3, 'fault'],
          [2.6, 'run'],
          [1, 'stop'],
          [0.5, 'run'],
        ],
        'Line 2': [
          [8, 'stop'],
          [7, 'run'],
          [4.5, 'idle'],
          [4, 'run'],
          [1.5, 'fault'],
          [1.2, 'run'],
        ],
      };
      return Object.entries(plan)
        .flatMap(([name, steps]) => steps.map(([h, state]) => [now - h * 3600000, name, state]))
        .sort((a, b) => a[0] - b[0]);
    },
  },
  button: {
    category: 'controls',
    style: ['variant', 'color', 'size', 'fullWidth', 'icon', 'iconRight'],
    inline: ['label'],
    tags: ['action', 'command', 'trigger', 'click', 'confirm', 'icon'],
    label: 'Button',
    icon: 'mouse-pointer-click',
    description: 'Sends a payload when pressed',
    size: [3, 1],
    outputs: 1,
    messages: { input: 'none needed (msg.ui changes props)', output: 'the configured payload (typed) on press' },
    props: { label: 'Button', variant: 'solid', color: 'accent', size: 'md', fullWidth: true },
    sample: () => null,
  },
  switch: {
    category: 'controls',
    style: [],
    inline: ['label'],
    tags: ['toggle', 'on/off', 'boolean', 'checkbox', 'enable'],
    label: 'Switch',
    icon: 'toggle-right',
    description: 'On/off toggle',
    size: [3, 1],
    outputs: 1,
    messages: {
      input: 'boolean-like → sets the state (no output unless passthru)',
      output: 'true | false when toggled (with `confirm` set, only after the operator confirms)' + UNCONFIRMED,
    },
    props: { label: 'Switch', description: '' },
    sample: () => ({ value: true }),
  },
  slider: {
    category: 'controls',
    style: [],
    inline: ['label'],
    tags: ['range', 'setpoint', 'number', 'input', 'level'],
    label: 'Slider',
    icon: 'sliders-horizontal',
    description: 'Pick a number in a range',
    size: [3, 1],
    outputs: 1,
    messages: {
      input: 'number → sets the value (no output unless passthru); null, empty or non-numeric is ignored',
      output:
        "number on release; with sendOn 'drag' also while dragging, up to 5 per second; with `confirm` set, only after the operator confirms" +
        UNCONFIRMED,
    },
    props: { label: 'Slider', min: 0, max: 100, step: 1, unit: '', sendOn: 'release' },
    sample: () => ({ value: 40 }),
  },
  segmented: {
    category: 'controls',
    style: [],
    inline: ['label'],
    tags: ['radio', 'button group', 'auto/manual', 'segmented control', 'toggle group'],
    label: 'Segmented',
    icon: 'columns-3',
    description: 'Pick one of 2–6 options as a button group',
    size: [3, 1],
    outputs: 1,
    messages: {
      input:
        'value → selects that option (no output unless passthru); msg.options replaces the list (strings or {label, value})',
      output: "the clicked option's value, with its type" + UNCONFIRMED,
    },
    props: {
      label: 'Mode',
      orientation: 'horizontal',
      options: [
        { label: 'Auto', value: 'auto', type: 'str' },
        { label: 'Manual', value: 'manual', type: 'str' },
        { label: 'Off', value: 'off', type: 'str' },
      ],
    },
    sample: () => ({ value: 'auto' }),
  },
  color: {
    category: 'controls',
    style: [],
    inline: ['label'],
    tags: ['colour', 'color picker', 'palette', 'rgb', 'hex', 'lighting'],
    label: 'Color',
    icon: 'palette',
    description: 'Pick a colour from swatches or a custom picker',
    size: [3, 1],
    outputs: 1,
    messages: {
      input: "'#rrggbb' or '#rgb' → selects it (no output unless passthru); anything else is ignored",
      output: "'#rrggbb' (lowercase) when picked",
    },
    props: {
      label: 'Color',
      swatches: '#ef4444, #f97316, #facc15, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ffffff',
      custom: true,
    },
    sample: () => ({ value: '#3b82f6' }),
  },
  dropdown: {
    category: 'inputs',
    style: [],
    inline: ['label'],
    tags: ['select', 'list', 'choice', 'options', 'menu', 'mode', 'recipe', 'combobox', 'multiple', 'checklist'],
    label: 'Dropdown',
    icon: 'list-collapse',
    description: 'Pick one value from a list, or several',
    size: [3, 1],
    outputs: 1,
    messages: {
      input:
        'value → selects that option (no output unless passthru); msg.options replaces the list (strings or {label, value}); with `multiple`, an array of values',
      output:
        "the picked option's value, with its type; with `multiple`, an array of them in the order of the list ([] when none), once, when the list closes" +
        UNCONFIRMED,
    },
    props: {
      label: 'Mode',
      placeholder: '',
      multiple: false,
      options: [
        { label: 'Option 1', value: 'option1', type: 'str' },
        { label: 'Option 2', value: 'option2', type: 'str' },
      ],
    },
    sample: () => ({ value: 'option1' }),
  },
  input: {
    category: 'inputs',
    style: [],
    inline: ['label'],
    tags: [
      'text',
      'number',
      'field',
      'setpoint',
      'password',
      'form',
      'entry',
      'type',
      'validation',
      'multiline',
      'textarea',
      'notes',
    ],
    label: 'Input',
    icon: 'text-cursor-input',
    description: 'Type a text or number',
    size: [3, 1],
    outputs: 1,
    messages: {
      input: 'string | number → sets the field (not in password mode; no output unless passthru)',
      output:
        'the validated value: number (or null) in number mode, string otherwise (multiline mode: with its line breaks, \\n)' +
        UNCONFIRMED,
    },
    props: {
      label: 'Setpoint',
      mode: 'number',
      placeholder: '',
      unit: '',
      min: '',
      max: '',
      step: 1,
      required: false,
      pattern: '',
      patternMessage: '',
      sendOn: 'enter',
    },
    sample: () => ({ value: 42 }),
  },
  datetime: {
    category: 'inputs',
    style: [],
    inline: ['label'],
    tags: ['date', 'time', 'calendar', 'datetime', 'range', 'period', 'schedule', 'picker', 'from', 'to'],
    label: 'Date / time',
    icon: 'calendar',
    description: 'Pick a date, a time, both, or a date range',
    size: [3, 1],
    outputs: 1,
    messages: {
      input:
        "'YYYY-MM-DD', 'HH:MM', an ISO date or a timestamp (ms) → sets the value; range: { from, to }; null clears (no output unless passthru)",
      output:
        "date: 'YYYY-MM-DD' + msg.timestamp (local midnight); time: 'HH:MM'; datetime: ISO (UTC) + msg.timestamp; range: { from, to } + msg.timestamp { from, to }; null when cleared",
    },
    props: { label: 'Start date', mode: 'date', min: '', max: '', required: false },
    sample: () => ({ value: new Date().toISOString().slice(0, 10) }),
  },
  'file-input': {
    category: 'inputs',
    style: [],
    inline: ['label'],
    tags: ['upload', 'file', 'attach', 'csv', 'pdf', 'photo', 'recipe', 'import', 'drop'],
    label: 'File upload',
    icon: 'upload',
    description: 'Upload a file to the Node-RED machine, with progress, type and size limits',
    size: [4, 2],
    outputs: 1,
    messages: {
      input:
        'none needed (msg.ui changes the label; the limits and the allowed extensions are the node config, a message cannot change them)',
      output:
        '{ path, size, type, name } on a saved upload: the absolute path of the file in the node folder (config `folder`, under the Node-RED userDir, default tessera-uploads/<node id>; saved with a sanitised unique name, never served back), its size in bytes, its type (a MIME type the server decides from the content) and the original name (untrusted text from the browser, cleaned; use `path`). The bytes never go through the flow. Only the config `extensions` are accepted (default .csv,.txt,.json,.pdf,.png,.jpg; of csv, tsv, txt, log, json, png, jpg, jpeg, gif, webp, pdf, zip, xlsx, docx) and the extension and the content must match; the config `maxSize` (MB, default 10) is enforced while streaming; config `uploadRoles` (empty: anyone who sees the page) limits who may upload; optional config `quotaSize` (MB) and `quotaFiles` limit what the folder may hold and `ratePerMin` the uploads a user (the signed-in user, else the IP) may start in a minute (empty or 0: no limit; a refused upload gets a reason). At most 16 uploads run at once and 16 tokens wait per IP, always. The browser asks for a one-time token with an event and uploads with POST /<path>/upload',
    },
    props: { label: 'Upload a file' },
    sample: () => null,
  },
  image: {
    category: 'media',
    style: ['fit'],
    inline: ['label'],
    tags: ['image', 'picture', 'photo', 'snapshot', 'diagram', 'logo', 'png', 'jpeg', 'svg'],
    label: 'Image',
    icon: 'image',
    description: 'A picture from a URL or from the flow',
    size: [6, 4],
    outputs: 0,
    messages: {
      input:
        'a URL, a data:image URI, a Buffer or a base64 string (PNG, JPEG, GIF, WebP, BMP, SVG; msg.mimetype when unknown; up to 5 MB) → shows it; null clears',
      output: null,
    },
    props: { label: 'Image', fit: 'contain', refresh: 0, alt: '' },
    sample: () => ({
      src:
        'data:image/svg+xml;base64,' +
        btoa(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 240"><rect width="400" height="240" fill="#1f2937"/><path d="M0 200 L90 120 L160 170 L250 80 L400 190 V240 H0Z" fill="#2dd4bf" opacity=".55"/><circle cx="320" cy="60" r="22" fill="#fbbf24"/></svg>',
        ),
    }),
  },
  camera: {
    category: 'media',
    style: ['fit'],
    inline: ['label'],
    tags: ['camera', 'video', 'stream', 'mjpeg', 'hls', 'cctv', 'ip camera', 'live', 'webcam'],
    label: 'Camera',
    icon: 'cctv',
    description: 'A live MJPEG, HLS or video stream',
    size: [6, 4],
    outputs: 0,
    messages: {
      input:
        'a URL (http/https or relative) → switches to that stream; null stops it. msg.ui.live false/true → switches the camera off/on in every browser',
      output: null,
    },
    props: { label: 'Camera', kind: 'auto', fit: 'contain', showPower: true },
    sample: () => ({ src: '' }),
  },
  synoptic: {
    category: 'hmi',
    style: [],
    inline: ['label'],
    tags: [
      'synoptic',
      'hmi',
      'scada',
      'p&id',
      'mimic',
      'diagram',
      'process',
      'plant',
      'tank',
      'pump',
      'valve',
      'pipe',
      'floor plan',
    ],
    label: 'Synoptic',
    icon: 'factory',
    description: 'A live process diagram bound to tags',
    size: [6, 4],
    outputs: 1,
    messages: {
      input:
        'no data on msg.payload: values come only from the tags its diagram binds (tessera-tags; tags with bad or stale quality show as no data on their own symbol). The diagram\'s canvas.theme is "classic" (the Tessera look: process items in the accent, machinery in the second chart colour, a pipe\'s bore filled while it flows; the default when unset) or "isa101" (grey, colour only for what needs attention). msg.ui overrides widget props',
      output:
        "when an operator uses a command: { item, action, value } (an element of an imported SVG image, an `image` item with `parts`, adds part: its element id) with action set (the fixed value, or a number typed by the operator within min/max), toggle (the opposite of the tag value; refused without good data), pulse (value, then the opposite after ms, default 500, max 10000) or goto (no message); _client.id is that browser. A symbol's `click` (auto, faceplate, command or none) says what a click does: auto opens its faceplate (state, a trend of the main value since the page opened, and its command, e.g. Start/Stop) when it has bound tags, and sends its command when it has none; the faceplate sends the same { item, action, value } as the symbol's command. `click: { page: '<page id>' }` on a symbol or any block that is not a pipe (text, value, button, image) is a link instead: the click goes to that page of the dashboard (by id, so a renamed path still works), sends no message and wins over auto; a link to a page that does not exist is not clickable" +
        UNCONFIRMED_HMI +
        '. It applies to set and toggle commands: cmd.stateTag (`~/` as cmd.tag) is the tag that confirms (a toggle without one is confirmed by its cmd.tag; a set without one does not wait) and cmd.tolerance (a number, 0 or more) how far a number may be from what was sent (default: exact); pulse and goto never wait',
    },
    props: { label: 'Synoptic', zoom: false },
    sample: () => ({
      tags: { 'PLC1/Tank1_Level': { v: 68 }, 'PLC1/P101_Run': { v: true }, 'PLC1/V101_Open': { v: false } },
    }),
  },
  // Spike (#118, direction D/E): one widget per piece of equipment; each signal has its own tag (config `tags`), else `<prefix>/<Signal>`.
  // The templates (symbol, signals, scales, limits) are in ./equipment-kinds.js (S2). `signals` (the node's own signal
  // table) and `limits` (per-signal overrides of a template) are edited in the Node-RED dialog and are not catalog props,
  // like the synoptic's diagram; the inspector has the template, the symbol and one tag per signal.
  equipment: {
    category: 'hmi',
    style: [],
    inline: ['label'],
    tags: [
      'equipment',
      'hmi',
      'scada',
      'isa-101',
      'faceplate',
      'module',
      'tank',
      'pump',
      'motor',
      'valve',
      'compressor',
      'heat exchanger',
      'conveyor',
      'agitator',
      'silo',
      'blower',
      'process',
      'industry',
      'aquaculture',
      'feeder',
    ],
    label: 'Equipment',
    icon: 'cylinder',
    description:
      'A tank, pump, motor, valve, compressor, heat exchanger, conveyor, agitator, silo or blower card (or your own signals; a culture tank and a feeder for aquaculture) with a library symbol and a faceplate',
    size: [3, 2],
    outputs: 1,
    messages: {
      input:
        'no data on msg.payload: values come only from tags (tessera-tags). kind is a template: tank (Level, Temp, Pressure), pump and motor (Run, Fault, Speed, Current), valve (Open, Fault, Position), compressor (Run, Fault, Pressure, Temp, Current), heat-exchanger (TempIn, TempOut, Flow), conveyor (Run, Fault, Speed), agitator (Run, Fault, Speed, Current; drawn as a motor), silo (Level, Weight, LowLevel), blower (Run, Fault, Speed, Pressure, Current) or custom (one Value); aquaculture extras: culture-tank (O2, Temp, Level, Feed) and feeder (Run, Fault, Rate, Total); an unknown kind is tank; the config `signals` (up to 16 of { key, label, unit, type: "number" | "bool", min, max, dec, lolo, lo, hi, hihi, band, texts, fault, role: "main" | "command" }) replace the template, and `symbol` is an equipment symbol id of the synoptic library (default: the template\'s). Each signal follows its own tag from the config `tags` ({ "Temp": "PLC1/temp_t101" }, strings, unknown signals ignored); an empty one follows <prefix>/<Signal>; with neither it is not bound. A missing tag shows —; bad or stale quality is shown per signal. msg.ui overrides widget props',
      output:
        'only with a command signal (pump, motor, compressor, conveyor, agitator, blower, feeder, or a bool signal with role command): when an operator confirms Start or Stop in the faceplate: { item: prefix (the command tag when there is no prefix), action: "start" | "stop", value: true | false }, topic = the node topic or the command signal tag (its own, else <prefix>/<Signal>), _client.id = that browser. Tank, silo, valve, heat exchanger and culture tank have no commands' +
        UNCONFIRMED_HMI +
        ': what confirms is the run signal of the card (its command signal)',
    },
    props: { label: 'T101', kind: 'tank', symbol: '', prefix: 'RAS1/T101', theme: 'classic' }, // saved without `theme` is classic; `symbol` empty follows the template
    sample: () => ({
      tags: {
        'RAS1/T101/O2': { v: 9.1 },
        'RAS1/T101/Temp': { v: 13.8 },
        'RAS1/T101/Level': { v: 74 },
        'RAS1/T101/Feed': { v: true },
        'RAS1/T101/Run': { v: true },
        'RAS1/T101/Speed': { v: 62 },
        'RAS1/T101/Current': { v: 21.5 },
        'RAS1/T101/Weight': { v: 12.4 },
        'RAS1/T101/Pressure': { v: 2.4 },
        'RAS1/T101/Rate': { v: 62 },
        'RAS1/T101/Total': { v: 410 },
        'RAS1/T101/Position': { v: 80 },
        'RAS1/T101/Open': { v: true },
        'RAS1/T101/Fault': { v: false },
        'RAS1/T101/LowLevel': { v: false },
        'RAS1/T101/Value': { v: 42 },
      },
    }),
  },
  template: {
    category: 'advanced',
    style: ['frame'],
    inline: ['label'],
    tags: ['template', 'custom', 'html', 'css', 'javascript', 'script', 'code', 'component', 'svg', 'svelte'],
    label: 'Template',
    icon: 'code-xml',
    description: 'Your own component in HTML or Svelte',
    size: [6, 3],
    outputs: 1,
    messages: {
      input: 'any msg.payload (and msg.topic) → stored and passed to the script\'s on("message") handlers',
      output: 'what the script passes to send(payload)',
    },
    props: { label: 'My component', format: 'html', frame: true, template: DEFAULT_TEMPLATE },
    sample: () => ({ payload: 42 }),
  },
  embed: {
    category: 'media',
    style: [],
    inline: ['label'],
    tags: ['embed', 'iframe', 'page', 'website', 'grafana', 'report', 'web', 'url'],
    label: 'Embed',
    icon: 'app-window',
    description: 'Another web page, in a sandbox',
    size: [6, 4],
    outputs: 0,
    messages: { input: 'a URL (http/https or relative) → shows that page; null clears', output: null },
    props: { label: 'Web page', allowScripts: true, allowForms: true, allowPopups: false, allowSameOrigin: false },
    sample: () => ({ src: '' }),
  },
  form: {
    category: 'inputs',
    style: [],
    inline: ['label'],
    tags: [
      'form',
      'fields',
      'submit',
      'recipe',
      'batch',
      'login',
      'settings',
      'validation',
      'date',
      'select',
      'password',
      'multiline',
      'multiple',
    ],
    label: 'Form',
    icon: 'clipboard-list',
    description: 'Several fields sent together',
    size: [6, 4],
    outputs: 1,
    messages: {
      input:
        'object → pre-fills the fields it names ({ key: value }); password fields are never filled; null resets to the defaults; msg.ui.fields replaces the fields',
      output:
        'on Submit: { key: value } for every field (number or null, string, boolean, option value or an array of them in a select with `multiple`, YYYY-MM-DD or null)',
    },
    props: {
      label: 'New batch',
      fields: [
        { key: 'recipe', label: 'Recipe', type: 'select', required: true, options: ['R1', 'R2', 'R3'] },
        { key: 'size', label: 'Batch size', type: 'number', required: true, min: 1, max: 5000, value: 1200 },
        { key: 'operator', label: 'Operator', type: 'text', placeholder: 'Name' },
        { key: 'date', label: 'Start date', type: 'date' },
        { key: 'rinse', label: 'Rinse after', type: 'toggle', value: true },
      ],
      submitLabel: 'Start batch',
      cancelLabel: 'Cancel',
      resetOnSubmit: false,
    },
    sample: () => ({ value: { recipe: 'R2' } }),
  },
  section: {
    category: 'layout',
    style: ['background', 'border'],
    inline: ['label'],
    // A frame on the grid (#106): shares cells with the widgets it frames and is painted under them.
    tags: ['section', 'group', 'frame', 'container', 'box', 'panel', 'card', 'title', 'border', 'strip'],
    label: 'Section',
    icon: 'frame',
    description: 'A titled frame that groups widgets',
    size: [6, 3],
    outputs: 0,
    messages: {
      input: 'msg.ui only: label, icon, background (none, surface, tint), border; msg.payload is ignored',
      output: null,
    },
    props: { label: 'Section', icon: '', background: 'none', border: true },
    sample: () => null,
  },
  notification: {
    category: 'feedback',
    style: [],
    inline: [],
    // Not on the grid: shows on every page. The builder lists it under Feedback.
    placement: 'none',
    tags: ['toast', 'alert', 'popup', 'dialog', 'confirm', 'message', 'notify', 'snackbar'],
    label: 'Notification',
    icon: 'bell',
    description: 'Toasts and confirm dialogs',
    size: [3, 1],
    outputs: 1,
    messages: {
      input:
        'string → toast or dialog text; msg.ui: type, title, timeout, kind, position, okLabel, cancelLabel; msg.dismiss: true closes them',
      output: "dialogs only: 'ok' | 'cancel', keeping the input msg properties",
    },
    props: {
      title: '',
      kind: 'toast',
      level: 'info',
      timeout: 5,
      position: 'top-right',
      okLabel: 'OK',
      cancelLabel: 'Cancel',
    },
    sample: () => null,
  },
  audio: {
    category: 'feedback',
    style: [],
    inline: ['label'],
    tags: ['sound', 'alarm', 'horn', 'siren', 'beep', 'tone', 'audio', 'speaker', 'bell', 'acknowledge'],
    label: 'Audio',
    icon: 'volume-2',
    description: 'Alarm sound: tones or a sound file, with a silence button',
    size: [3, 1],
    outputs: 0,
    messages: {
      input:
        "string → plays a one-off sound: a built-in tone (critical, major, minor, info, chime) or a URL/path served by the flow ('/sounds/sirena.mp3'); false or 'stop' stops it; msg.ui: volume (0-1), muted, repeat (times a one-off sound plays, 1-20). One-off sounds are never stored (a browser that connects later does not hear them). With config `source` set to the id of a tessera-alarm-rules node it also loops the tone of the most severe unacknowledged alarm of priority <= `fromPriority` (1-4) until they are acknowledged or clear (an alarm list fed by the flow cannot drive it); config `prefix` limits it to the alarms whose rule has a tag under it, as in the alarm list",
      output: null,
    },
    props: { label: 'Alarm sound', repeat: 1, volume: 1, muted: false, fromPriority: 2, prefix: '' },
    sample: () => ({ alarm: null }),
  },
  table: {
    category: 'data',
    style: [],
    inline: ['label'],
    tags: ['grid', 'rows', 'list', 'log', 'batches', 'orders', 'alarms', 'records', 'sort', 'search'],
    label: 'Table',
    icon: 'table',
    description: 'Rows with sorting and search',
    size: [12, 4],
    outputs: 1,
    messages: {
      input:
        "array of row objects (replace mode), rows to add (append mode, also a single object) or rows to change by their key (update mode, also a single object: the row with the same config `rowKey` value takes the properties sent and keeps the others, a new key adds a row, `_remove: true` takes the row out; a message with a row without the key is an error and changes nothing); [] clears in any mode; msg.ui.mode / msg.ui.columns / msg.ui.readOnly (a boolean: true refuses every edit, action, add and delete and hides the buttons, for every browser, or for the one named by _client; anything else is ignored) / msg.ui.actions (a list, cleaned like the config's `actions`; anything else is ignored; [] removes the buttons) (a column with `editable: true` can be edited in the browser: `editType` text, number, select or date, `min`/`max` for a number, `pattern` for text, `options` for a select). msg.edit answers an edit that waits for the flow (config `confirm` on): 'confirm' saves it, 'reject' reverts it; as an object { action: 'confirm' | 'reject', row, column, reason } where row and column default to msg.payload.row / msg.payload.column, so a flow can reply with the message the table sent. An edit nobody answers within the config `confirmTimeout` seconds (60 for a new node, 0 = never, which is also what a node saved before the option does) is dropped: the cell goes back to its value, nothing is stored, the browser that edited is told 'The flow did not answer', the flow gets the edit again as msg.edit 'expired' and a later answer is ignored. On a table with an editable column a message with such a msg.edit carries no rows; any other msg.edit ('saved', 'pending'…) is ignored and msg.payload is data as usual",
      output:
        "the clicked row object; an edit of a cell (an editable column): { row, column, value } with msg.edit 'pending' (config `confirm` on: send msg.edit to confirm or reject), 'saved', or 'expired' (the flow did not answer within the config `confirmTimeout`: the same message as the 'pending' one, the edit is dropped and a confirm after it is ignored); `row` is the value of the config `rowKey` column or, without it, the index of the row; edits are limited to the config `editRoles`. A row action button (config `actions`: a list of { name, label, icon (a Lucide name), color (neutral, accent, success, warning or danger), confirm (optional text: an inline Yes / No in the row) }, at most 8): { action: <name>, row } with msg.action = <name> too (the row's data is not sent: look it up by `row`); the same `row` as an edit and the same `editRoles`. A row's data says which buttons it shows: `_actions: { <name>: 'hidden' | 'disabled' }` (the server refuses those, and an unknown action). Add and delete rows (#291, both off by default, both limited to `editRoles`, none while msg.ui.readOnly or the config `readOnly` is on): with the config `addRow` on a button (label from `addLabel`, default 'Add') opens a blank row with the editable columns' editors and the same rules as an edit, and sends { op: 'add', row: { <every editable column key>: typed value, blank = null } } with msg.op = 'add' (the server checks the values again and refuses a row without any value); with `deleteRow` on every row gets a delete button (inline Yes / No) that sends { op: 'delete', row } with msg.op = 'delete', `row` being the `rowKey` value or the index like an action, and `_actions: { delete: 'hidden' | 'disabled' }` in the row's data hides or disables it (refused on the server too). Neither changes the table: it only shows the rows the flow sends next (the flow stays the source of truth); a refused request changes nothing and the browser that sent it is told why. Config `readOnly` starts the table read-only",
    },
    props: {
      label: 'Table',
      columns: [],
      mode: 'replace',
      maxRows: 500,
      search: true,
      clickable: true,
      exportable: true,
      emptyText: '',
    },
    sample: () => {
      const status = ['done', 'running', 'done', 'hold', 'done', 'fault', 'done', 'done'];
      const rows = status.map((s, i) => ({
        batch: `B-${2041 - i}`,
        product: ['Olive oil 1 L', 'Olive oil 5 L', 'Sunflower 1 L'][i % 3],
        units: 1200 - i * 85,
        status: s,
        started: `${String(14 - i).padStart(2, '0')}:${String((i * 17) % 60).padStart(2, '0')}`,
      }));
      return { rows, ids: rows.map((_, i) => i + 1) };
    },
  },
  alarms: {
    category: 'data',
    style: ['blink'],
    inline: ['label'],
    tags: ['alarm', 'alarms', 'events', 'faults', 'acknowledge', 'ack', 'hmi', 'severity', 'critical', 'isa'],
    label: 'Alarm list',
    icon: 'siren',
    description: 'Active alarms to acknowledge, with history',
    size: [12, 4],
    outputs: 1,
    messages: {
      input:
        "{ id, severity: critical|major|minor|info, text, time? } raises or updates an alarm (or an array of them); { id, active: false } clears it; { id, ack: true } acknowledges it; msg.reset = true empties the list. With config `source` set to the id of a tessera-alarm-rules node the list shows that node's alarms and every message from the flow is ignored; the list then shows shelved alarms as such (reason, until, who), offers Shelve / Unshelve and shows the escalation level of an alarm that escalated (`level`, see the rules node's `escalation`) and marks the first-out alarm of a group (`firstOut`, see the rules node's `firstOut`). Config `prefix` (with a `source`): only the alarms whose rule has a tag under it ('RAS1/T101' takes RAS1/T101/Level; '~/' is the machine of a page with instances); the list shows, counts, exports, acknowledges (also Ack all) and shelves only those. Config `ackRoles` (comma-separated, default '' = anyone who sees the page): the roles that can use Ack and Ack all, checked by the server; with a `source` the rules node's `ackRoles` apply too; an acknowledge from the flow is not checked",

      output:
        'each alarm acknowledged in the dashboard: { id, severity, text, time, ack, ackTime, ackUser, cleared, clearTime } (ackUser: the dashboard user, null without a login; with a `source` the rules node sends the acknowledge instead, as state "acknowledged", and the list sends none; likewise a shelve and an unshelve, which a bound list sends to the rules node as the browser events `shelve` { id, minutes, reason } and `unshelve` id, and the node sends as states "shelved" and "unshelved"); on export (the CSV download button): { widget, what: "alarms", count, ts }',
    },
    props: {
      label: 'Alarms',
      maxHistory: 50,
      sort: 'severity',
      blink: true,
      ackable: true,
      exportable: true,
      emptyText: '',
      prefix: '',
    },
    sample: () => {
      const now = Date.now();
      const a = (id, severity, text, min, extra = {}) => ({
        id,
        severity,
        text,
        time: now - min * 60000,
        ack: false,
        ackTime: null,
        cleared: false,
        clearTime: null,
        ...extra,
      });
      return {
        active: [
          a('P-101', 'critical', 'Pump P-101 overload trip', 2),
          a('T-3', 'major', 'Tank T-3 high level (92 %)', 9),
          a('V-12', 'minor', 'Valve V-12 slow to open', 15, { cleared: true, clearTime: now - 12 * 60000 }),
          a('M-4', 'info', 'Mixer M-4 maintenance due', 40, { ack: true, ackTime: now - 30 * 60000 }),
        ],
        history: [
          a('C-2', 'major', 'Compressor C-2 low pressure', 95, {
            ack: true,
            ackTime: now - 90 * 60000,
            cleared: true,
            clearTime: now - 80 * 60000,
          }),
        ],
      };
    },
  },
};

// Config keys that differ from prop names (`icon` is reserved by Node-RED).
const CONFIG_KEY = { icon: 'uiIcon', iconRight: 'uiIconRight' };
const PROP_KEY = Object.fromEntries(Object.entries(CONFIG_KEY).map(([p, c]) => [c, p]));

/**
 * Adds the widget types of extension packages (#69, `ui.ext` from the runtime)
 * to the catalog and the inspector: same shape as the entries above, except
 * that `sample` is the preview state itself. Types that went away are removed.
 */
export function registerExtensions(ext = {}) {
  for (const [type, c] of Object.entries(CATALOG)) if (c.extension && !ext[type]) delete CATALOG[type];
  for (const [type, e] of Object.entries(ext)) {
    if (CATALOG[type] && !CATALOG[type].extension) continue; // never shadow a built-in type
    const c = JSON.parse(JSON.stringify(e.catalog)); // plain data: ui.ext is reactive (proxies can't be cloned)
    const sample = c.sample ?? null;
    CATALOG[type] = {
      ...c,
      extension: true,
      category: CATEGORIES.some((x) => x.id === c.category && !['feedback', 'layout'].includes(x.id))
        ? c.category
        : 'extensions',
      sample: () => structuredClone(sample),
    };
    FIELDS[type] = c.fields ?? [label, icon];
  }
}

/** Widget props → node config fields (for creating/updating nodes). */
export function configFromProps(props) {
  const cfg = {};
  for (const [k, v] of Object.entries(props ?? {})) cfg[CONFIG_KEY[k] ?? k] = v;
  return cfg;
}

/** Node config → widget props for a preview (undeployed nodes), over the defaults. */
export function propsFromConfig(type, cfg) {
  const entry = CATALOG[type];
  const props = { ...(entry?.props ?? {}) };
  for (const [k, v] of Object.entries(cfg ?? {})) {
    const key = PROP_KEY[k] ?? k;
    if (
      key in props ||
      key in PROP_KEY ||
      ['icon', 'iconRight', 'confirm', 'warn', 'alarm', 'card', 'cardColor'].includes(key)
    ) {
      if (v !== '' && v !== undefined && v !== null) props[key] = isNumeric(props[key]) ? Number(v) : v;
    }
  }
  return props;
}

const fold = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
/** Is every word of `query` in one of `texts`? Any case, with or without accents. */
export const found = (query, ...texts) => {
  const hay = fold(texts.join(' '));
  return fold(query)
    .split(/\s+/)
    .every((word) => hay.includes(word));
};

/** Palette search: name, description, tags and category, in English and in the page's language; all words must match. */
export function matches(type, query) {
  const c = CATALOG[type];
  const cat = CATEGORIES.find((x) => x.id === c.category)?.label ?? '';
  const shown = [c.label, c.description, cat];
  return found(query, type, ...shown, ...(c.tags ?? []), ...shown.map((s) => t(s ?? '')));
}

/**
 * Node-RED node set a widget type ships in (package.json `node-red.nodes`):
 * one set per category, so a whole category can be disabled in Manage palette.
 * Feedback (notifications) and layout (sections) are in the core set, `tessera`, which is always on.
 */
export const nodeSet = (type) => {
  const c = CATALOG[type]?.category;
  return !c || c === 'feedback' || c === 'layout' ? 'tessera' : `tessera-${c}`;
};

/**
 * Catalog grouped by category (empty categories omitted), optionally filtered.
 * `enabled`: the widget types the editor can create (null: all).
 */
export function grouped(query = '', enabled = null) {
  return CATEGORIES.map((cat) => ({
    ...cat,
    items: Object.entries(CATALOG)
      .filter(([type, c]) => c.category === cat.id && matches(type, query) && (!enabled || enabled.includes(type)))
      .map(([type, c]) => ({ type, ...c })),
  })).filter((g) => g.items.length);
}

/** A new, not-yet-created widget for the builder draft. `spec` (templates) overrides defaults. */
export function newWidget(type, page, id, spec = {}) {
  const entry = CATALOG[type];
  return {
    id,
    type,
    page,
    width: spec.width ?? entry.size[0],
    height: spec.height ?? entry.size[1],
    order: 9999,
    region: spec.region ?? 'main',
    props: { ...structuredClone(entry.props), ...(spec.props ?? {}) },
    state: sampleFor(type, spec),
  };
}

/** Sample state for previews; templates give a plausible `base` value. */
export function sampleFor(type, spec = {}) {
  const base = spec.base;
  if (type === 'table' && spec.rows) return { rows: spec.rows, ids: spec.rows.map((_, i) => i + 1) };
  if (base === undefined) return CATALOG[type].sample();
  if (type === 'stat') {
    const history = walk(40, base, Math.max(Math.abs(base) * 0.03, 0.05));
    return { value: history.at(-1), history };
  }
  if (type === 'gauge' || type === 'slider' || type === 'progress') return { value: base };
  if (type === 'switch') return { value: !!base };
  if (['text', 'status', 'dropdown', 'segmented', 'color', 'input'].includes(type)) return { value: base };
  return CATALOG[type].sample();
}

/** Sample chart points; templates name their series and give base values. */
export function seriesFor(spec = {}) {
  const names = spec.series ?? ['value'];
  const bases = spec.bases ?? names.map(() => spec.base ?? 50);
  const now = Date.now();
  return names
    .flatMap((name, i) =>
      walk(120, bases[i], Math.max(Math.abs(bases[i]) * 0.02, 0.1)).map((y, k) => [now - (120 - k) * 1000, name, y]),
    )
    .sort((a, b) => a[0] - b[0]); // charts want points by timestamp, series interleaved
}

function isNumeric(v) {
  return typeof v === 'number';
}

function walk(n, base, amp) {
  const out = [];
  let v = base;
  for (let i = 0; i < n; i++) {
    v += (base - v) * 0.1 + (Math.random() - 0.5) * amp;
    out.push(+v.toFixed(2));
  }
  return out;
}

// ------------------------------------------------------------ inspector schema
// One schema per widget drives the builder's properties inspector. `key` is the
// prop name (config name via configFromProps); `config: true` marks node-config
// fields that are not rendered props (topic, payload…). Groups keep the panel
// scannable: Content → Appearance → Behaviour.

const VARIANTS = ['solid', 'soft', 'outline', 'ghost'].map((v) => ({
  value: v,
  label: v[0].toUpperCase() + v.slice(1),
}));
const COLORS = ['accent', 'neutral', 'success', 'warning', 'danger'];
const SIZES = ['sm', 'md', 'lg', 'xl'].map((v) => ({ value: v, label: v.toUpperCase() }));
const ALIGNS = ['left', 'center', 'right'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));

const label = { key: 'label', label: 'Label', type: 'text', group: 'Content' };
const icon = { key: 'icon', label: 'Icon', type: 'icon', group: 'Content' };
const unit = { key: 'unit', label: 'Unit', type: 'text', group: 'Content', placeholder: '°C, bar, %…' };
const decimals = { key: 'decimals', label: 'Decimals', type: 'number', group: 'Appearance', min: 0, max: 6, step: 1 };
const thresholds = [
  { key: 'warn', label: 'Warning at', type: 'number', group: 'Appearance', optional: true, placeholder: 'off' },
  { key: 'alarm', label: 'Alarm at', type: 'number', group: 'Appearance', optional: true, placeholder: 'off' },
];
const range = [
  { key: 'min', label: 'Min', type: 'number', group: 'Appearance' },
  { key: 'max', label: 'Max', type: 'number', group: 'Appearance' },
];
const topic = {
  key: 'topic',
  label: 'Topic',
  type: 'text',
  group: 'Behaviour',
  config: true,
  placeholder: 'msg.topic',
};
const confirm = {
  key: 'confirm',
  label: 'Ask to confirm',
  type: 'text',
  group: 'Behaviour',
  placeholder: 'optional question',
};
const passthru = {
  key: 'passthru',
  label: 'Pass input messages through',
  type: 'toggle',
  group: 'Behaviour',
  config: true,
};

export const FIELDS = {
  // the diagram is drawn in the builder's synoptic editor (#114) or edited as JSON in the Node-RED dialog
  synoptic: [
    { ...label, placeholder: 'optional' },
    topic,
    { key: 'zoom', label: 'Zoom and pan controls', type: 'toggle', group: 'Behaviour' },
  ],
  equipment: [
    label,
    {
      key: 'kind',
      label: 'Template',
      type: 'select',
      group: 'Content',
      options: Object.entries(KINDS).map(([value, k]) => ({ value, label: k.label, group: k.group })), // General first, then Aquaculture
    },
    {
      key: 'symbol',
      label: 'Symbol',
      type: 'select',
      group: 'Content',
      options: [
        { value: '', label: 'Template default' },
        ...Object.entries(SYMBOLS).map(([value, label]) => ({ value, label })),
      ],
    },
    {
      key: 'prefix',
      label: 'Tag prefix',
      type: 'text',
      group: 'Content',
      placeholder: 'RAS1/T101',
    },
    // one tag per signal (of the template or the node's own `signals`), from the known tags; an empty one follows <prefix>/<Signal>. Config only: a binding, not portable.
    { key: 'tags', label: 'Signal tags', type: 'signal-tags', group: 'Content', config: true },
    {
      key: 'theme',
      label: 'Theme',
      type: 'segmented',
      group: 'Appearance',
      options: [
        { value: 'classic', label: 'Tessera' },
        { value: 'isa101', label: 'ISA-101' },
      ],
    },
    topic,
  ],
  stat: [label, icon, unit, decimals, ...thresholds],
  text: [
    { ...label, placeholder: 'optional' },
    icon,
    { key: 'format', label: 'Format', type: 'text', group: 'Content', placeholder: '{{payload}} °C' },
    { key: 'markdown', label: 'Markdown (headings, bold, links, lists)', type: 'toggle', group: 'Content' },
    { key: 'size', label: 'Size', type: 'segmented', group: 'Appearance', options: SIZES },
    { key: 'align', label: 'Align', type: 'segmented', group: 'Appearance', options: ALIGNS },
    { key: 'color', label: 'Color', type: 'swatch', group: 'Appearance', options: COLORS },
  ],
  section: [
    { ...label, placeholder: 'optional' },
    icon,
    {
      key: 'background',
      label: 'Background',
      type: 'segmented',
      group: 'Appearance',
      options: [
        { value: 'none', label: 'None' },
        { value: 'surface', label: 'Surface' },
        { value: 'tint', label: 'Tint' },
      ],
    },
    { key: 'border', label: 'Border', type: 'toggle', group: 'Appearance' },
  ],
  alarms: [
    label,
    icon,
    {
      key: 'prefix',
      label: 'Only the alarms of (tag prefix)',
      type: 'text',
      group: 'Content',
      placeholder: 'every alarm of its source',
    },
    { key: 'emptyText', label: 'Empty text', type: 'text', group: 'Content', placeholder: 'No active alarms' },
    {
      key: 'sort',
      label: 'Sort by',
      type: 'segmented',
      group: 'Appearance',
      options: [
        { value: 'severity', label: 'Severity' },
        { value: 'time', label: 'Time' },
      ],
    },
    { key: 'blink', label: 'Blink unacknowledged critical alarms', type: 'toggle', group: 'Appearance' },
    { key: 'ackable', label: 'Acknowledge from the dashboard', type: 'toggle', group: 'Behaviour' },
    {
      key: 'ackRoles',
      label: 'Ack roles',
      type: 'text',
      group: 'Behaviour',
      config: true,
      placeholder: 'anyone',
    },
    { key: 'exportable', label: 'Allow CSV export', type: 'toggle', group: 'Behaviour' },
    {
      key: 'maxHistory',
      label: 'History length (0: none)',
      type: 'number',
      group: 'Behaviour',
      min: 0,
      max: 1000,
    },
    topic,
  ],
  datetime: [
    label,
    icon,
    {
      key: 'mode',
      label: 'Pick',
      type: 'segmented',
      group: 'Content',
      options: [
        { value: 'date', label: 'Date' },
        { value: 'time', label: 'Time' },
        { value: 'datetime', label: 'Both' },
        { value: 'range', label: 'Range' },
      ],
      // A range needs room for two dates.
      sizes: { date: [3, 1], time: [3, 1], datetime: [3, 1], range: [4, 1] },
    },
    { key: 'min', label: 'Earliest', type: 'text', group: 'Behaviour', placeholder: 'YYYY-MM-DD or HH:MM' },
    { key: 'max', label: 'Latest', type: 'text', group: 'Behaviour', placeholder: 'YYYY-MM-DD or HH:MM' },
    { key: 'required', label: 'Required', type: 'toggle', group: 'Behaviour' },
    topic,
    passthru,
  ],
  image: [
    { ...label, placeholder: 'optional' },
    icon,
    {
      key: 'src',
      label: 'Image',
      type: 'image', // text (an https: URL still works) plus the media library (#108)
      group: 'Content',
      config: true,
      placeholder: 'https://… or pick one from the media library',
    },
    { key: 'alt', label: 'Description (for screen readers)', type: 'text', group: 'Content' },
    {
      key: 'fit',
      label: 'Fit',
      type: 'segmented',
      group: 'Appearance',
      options: [
        { value: 'contain', label: 'Whole image' },
        { value: 'cover', label: 'Fill' },
      ],
    },
    { key: 'refresh', label: 'Reload every (s, 0: never)', type: 'number', group: 'Behaviour', min: 0 },
  ],
  camera: [
    { ...label, placeholder: 'optional' },
    icon,
    {
      key: 'src',
      label: 'Stream URL',
      type: 'text',
      group: 'Content',
      config: true,
      placeholder: 'http://camera/mjpeg',
    },
    {
      key: 'kind',
      label: 'Stream',
      type: 'segmented',
      group: 'Content',
      options: [
        { value: 'auto', label: 'Auto' },
        { value: 'mjpeg', label: 'MJPEG' },
        { value: 'hls', label: 'HLS' },
        { value: 'video', label: 'Video' },
      ],
    },
    {
      key: 'fit',
      label: 'Fit',
      type: 'segmented',
      group: 'Appearance',
      options: [
        { value: 'contain', label: 'Whole frame' },
        { value: 'cover', label: 'Fill' },
      ],
    },
    { key: 'showPower', label: 'On/off button', type: 'toggle', group: 'Behaviour' },
  ],
  template: [
    { ...label, placeholder: 'optional' },
    icon,
    {
      key: 'format',
      label: 'Format',
      type: 'segmented',
      group: 'Content',
      options: [
        { value: 'html', label: 'HTML' },
        { value: 'svelte', label: 'Svelte' },
      ],
      // switching format swaps the starter code, if it wasn't edited
      presets: { html: { template: DEFAULT_TEMPLATE }, svelte: { template: DEFAULT_SVELTE } },
    },
    { key: 'template', label: 'Template', type: 'code', group: 'Content' },
    {
      key: 'frame',
      label: 'Tile frame (off when the template draws its own card)',
      type: 'toggle',
      group: 'Appearance',
    },
    topic,
  ],
  embed: [
    { ...label, placeholder: 'optional' },
    icon,
    { key: 'src', label: 'Page URL', type: 'text', group: 'Content', config: true, placeholder: 'https://…' },
    { key: 'allowScripts', label: 'Allow scripts', type: 'toggle', group: 'Behaviour' },
    { key: 'allowForms', label: 'Allow forms', type: 'toggle', group: 'Behaviour' },
    { key: 'allowPopups', label: 'Allow pop-ups and new tabs', type: 'toggle', group: 'Behaviour' },
    { key: 'allowSameOrigin', label: 'Same origin (cookies, logins)', type: 'toggle', group: 'Behaviour' },
  ],
  form: [
    label,
    icon,
    { key: 'fields', label: 'Fields', type: 'formfields', group: 'Content' },
    { key: 'submitLabel', label: 'Submit button', type: 'text', group: 'Content', placeholder: 'Submit' },
    {
      key: 'cancelLabel',
      label: 'Cancel button',
      type: 'text',
      group: 'Content',
      placeholder: 'empty: no Cancel button',
    },
    { key: 'resetOnSubmit', label: 'Clear the fields after sending', type: 'toggle', group: 'Behaviour' },
    topic,
    passthru,
  ],
  status: [
    label,
    icon,
    {
      key: 'style',
      label: 'Style',
      type: 'segmented',
      group: 'Appearance',
      options: [
        { value: 'led', label: 'LED' },
        { value: 'pill', label: 'Pill' },
        { value: 'tile', label: 'Tile' },
      ],
    },
    { key: 'states', label: 'States', type: 'states', group: 'Behaviour', options: COLORS },
  ],
  progress: [
    label,
    icon,
    unit,
    ...range,
    decimals,
    ...thresholds,
    {
      key: 'orientation',
      label: 'Orientation',
      type: 'segmented',
      group: 'Appearance',
      options: [
        { value: 'horizontal', label: 'Bar' },
        { value: 'vertical', label: 'Tank' },
      ],
      // Picking an option resizes widgets still at another option's default size.
      sizes: { horizontal: [3, 1], vertical: [2, 3] },
    },
    { key: 'showValue', label: 'Value inside the bar', type: 'toggle', group: 'Appearance' },
  ],
  segmented: [
    label,
    icon,
    { key: 'options', label: 'Options', type: 'options', group: 'Content' },
    {
      key: 'orientation',
      label: 'Layout',
      type: 'segmented',
      group: 'Appearance',
      options: [
        { value: 'horizontal', label: 'Row' },
        { value: 'vertical', label: 'Column' },
      ],
      sizes: { horizontal: [3, 1], vertical: [2, 3] },
    },
    topic,
    passthru,
  ],
  color: [
    label,
    icon,
    { key: 'swatches', label: 'Swatches', type: 'text', group: 'Content', placeholder: '#ef4444, #22c55e, #3b82f6' },
    { key: 'custom', label: 'Allow any colour', type: 'toggle', group: 'Behaviour' },
    topic,
    passthru,
  ],
  dropdown: [
    label,
    icon,
    { key: 'placeholder', label: 'Placeholder', type: 'text', group: 'Content', placeholder: 'Select…' },
    { key: 'options', label: 'Options', type: 'options', group: 'Content' },
    { key: 'multiple', label: 'Several at once', type: 'toggle', group: 'Behaviour' },
    topic,
    passthru,
  ],
  // the limits and the folder are config-only: they are the server's rules, never props the browser could read or change
  'file-input': [
    label,
    icon,
    {
      key: 'extensions',
      label: 'Extensions',
      type: 'text',
      group: 'Behaviour',
      config: true,
      placeholder: '.csv,.txt,.json,.pdf,.png,.jpg',
    },
    {
      key: 'maxSize',
      label: 'Max size (MB)',
      type: 'number',
      group: 'Behaviour',
      config: true,
      min: 0.01,
      max: 1024,
      step: 1,
    },
    {
      key: 'folder',
      label: 'Folder',
      type: 'text',
      group: 'Behaviour',
      config: true,
      placeholder: 'tessera-uploads/<node id>',
    },
    {
      key: 'uploadRoles',
      label: 'Upload roles',
      type: 'text',
      group: 'Behaviour',
      config: true,
      placeholder: 'anyone',
    },
    {
      key: 'quotaSize',
      label: 'Folder quota (MB)',
      type: 'number',
      group: 'Behaviour',
      config: true,
      min: 0,
      step: 1,
      placeholder: 'no limit',
    },
    {
      key: 'quotaFiles',
      label: 'Folder quota (files)',
      type: 'number',
      group: 'Behaviour',
      config: true,
      min: 0,
      step: 1,
      placeholder: 'no limit',
    },
    {
      key: 'ratePerMin',
      label: 'Uploads per minute per user',
      type: 'number',
      group: 'Behaviour',
      config: true,
      min: 0,
      step: 1,
      placeholder: 'no limit',
    },
    topic,
  ],
  input: [
    label,
    icon,
    {
      key: 'mode',
      label: 'Mode',
      type: 'segmented',
      group: 'Content',
      options: [
        { value: 'text', label: 'Text' },
        { value: 'number', label: 'Number' },
        { value: 'password', label: 'Password' },
        { value: 'multiline', label: 'Long text' },
      ],
      sizes: { text: [3, 1], number: [3, 1], password: [3, 1], multiline: [3, 2] },
    },
    { key: 'placeholder', label: 'Placeholder', type: 'text', group: 'Content' },
    { ...unit, when: { mode: ['number'] } },
    ...range.map((f) => ({ ...f, optional: true, placeholder: 'none', when: { mode: ['number'] } })),
    { key: 'step', label: 'Step', type: 'number', group: 'Appearance', min: 0, when: { mode: ['number'] } },
    { key: 'required', label: 'Required', type: 'toggle', group: 'Behaviour' },
    {
      key: 'pattern',
      label: 'Pattern (regex)',
      type: 'text',
      group: 'Behaviour',
      placeholder: '[A-Z]{2}-\\d{4}',
      when: { mode: ['text', 'password', 'multiline'] },
    },
    {
      key: 'patternMessage',
      label: 'Pattern error',
      type: 'text',
      group: 'Behaviour',
      placeholder: 'Invalid format',
      when: { mode: ['text', 'password', 'multiline'] },
    },
    {
      key: 'sendOn',
      label: 'Send',
      type: 'segmented',
      group: 'Behaviour',
      options: [
        { value: 'enter', label: 'Enter / leave' },
        { value: 'change', label: 'While typing' },
      ],
    },
    topic,
    passthru,
  ],
  audio: [
    label,
    icon,
    {
      key: 'prefix',
      label: 'Only the alarms of (tag prefix)',
      type: 'text',
      group: 'Content',
      placeholder: 'every alarm of its source',
    },
    { key: 'repeat', label: 'Repeat a one-off sound', type: 'number', group: 'Behaviour', min: 1, max: 20, step: 1 },
    { key: 'volume', label: 'Volume (0 to 1)', type: 'number', group: 'Behaviour', min: 0, max: 1, step: 0.1 },
    { key: 'muted', label: 'Muted', type: 'toggle', group: 'Behaviour' },
    {
      key: 'fromPriority',
      label: 'Alarm source: sound from priority (1 = most severe)',
      type: 'number',
      group: 'Behaviour',
      min: 1,
      max: 4,
      step: 1,
    },
  ],
  notification: [
    {
      key: 'kind',
      label: 'Show as',
      type: 'segmented',
      group: 'Content',
      options: [
        { value: 'toast', label: 'Toast' },
        { value: 'dialog', label: 'Dialog' },
      ],
    },
    {
      key: 'level',
      label: 'Type',
      type: 'segmented',
      group: 'Content',
      options: ['info', 'success', 'warning', 'error'].map((v) => ({
        value: v,
        label: v[0].toUpperCase() + v.slice(1),
      })),
    },
    { key: 'title', label: 'Title', type: 'text', group: 'Content', placeholder: 'optional' },
    {
      key: 'position',
      label: 'Position',
      type: 'select',
      group: 'Appearance',
      when: { kind: ['toast'] },
      options: [
        { value: 'top-right', label: 'Top right' },
        { value: 'top-center', label: 'Top center' },
        { value: 'top-left', label: 'Top left' },
        { value: 'bottom-right', label: 'Bottom right' },
        { value: 'bottom-center', label: 'Bottom center' },
        { value: 'bottom-left', label: 'Bottom left' },
      ],
    },
    {
      key: 'timeout',
      label: 'Close after (s, 0 = never)',
      type: 'number',
      group: 'Behaviour',
      min: 0,
      step: 1,
      when: { kind: ['toast'] },
    },
    { key: 'okLabel', label: 'OK button', type: 'text', group: 'Behaviour', when: { kind: ['dialog'] } },
    {
      key: 'cancelLabel',
      label: 'Cancel button',
      type: 'text',
      group: 'Behaviour',
      placeholder: 'empty = no cancel',
      when: { kind: ['dialog'] },
    },
    { ...topic, when: { kind: ['dialog'] } },
  ],
  table: [
    label,
    icon,
    { key: 'columns', label: 'Columns', type: 'columns', group: 'Content' },
    { key: 'emptyText', label: 'Empty text', type: 'text', group: 'Content', placeholder: 'No rows yet' },
    { key: 'search', label: 'Search box', type: 'toggle', group: 'Appearance' },
    {
      key: 'mode',
      label: 'New data',
      type: 'select',
      group: 'Behaviour',
      options: [
        { value: 'replace', label: 'Replaces rows' },
        { value: 'append', label: 'Adds rows' },
        { value: 'update', label: 'Updates rows by key' }, // #462: needs `rowKey`
      ],
    },
    { key: 'maxRows', label: 'Max rows kept', type: 'number', group: 'Behaviour', min: 1, step: 100 },
    { key: 'clickable', label: 'Send the row when clicked', type: 'toggle', group: 'Behaviour' },
    { key: 'exportable', label: 'Allow CSV export', type: 'toggle', group: 'Behaviour' },
    // the update mode, cell edits and row actions name a row by this column; `actions` (a list) is edited in the Node-RED dialog
    { key: 'rowKey', label: 'Row key', type: 'text', group: 'Behaviour', config: true, placeholder: 'column' },
    { key: 'editRoles', label: 'Edit roles', type: 'text', group: 'Behaviour', config: true, placeholder: 'anyone' },
    // #336: seconds a pending edit (config `confirm`) waits for the flow; 0 = never
    {
      key: 'confirmTimeout',
      label: 'Give up after (s)',
      type: 'number',
      group: 'Behaviour',
      config: true,
      min: 0,
      step: 10,
    },
    // #291: node options only (config); add and delete send { op, row } to the flow, read-only also comes as msg.ui.readOnly
    { key: 'addRow', label: 'Add rows', type: 'toggle', group: 'Behaviour', config: true },
    { key: 'addLabel', label: 'Add button label', type: 'text', group: 'Behaviour', config: true, placeholder: 'Add' },
    { key: 'deleteRow', label: 'Delete rows', type: 'toggle', group: 'Behaviour', config: true },
    { key: 'readOnly', label: 'Read-only', type: 'toggle', group: 'Behaviour', config: true },
    topic,
  ],
  gauge: [label, unit, ...range, decimals, ...thresholds],
  bar: [
    label,
    icon,
    unit,
    decimals,
    {
      key: 'orientation',
      label: 'Bars',
      type: 'segmented',
      group: 'Appearance',
      options: [
        { value: 'vertical', label: 'Vertical' },
        { value: 'horizontal', label: 'Horizontal' },
      ],
    },
    { key: 'stacked', label: 'Stack the series', type: 'toggle', group: 'Appearance' },
    { key: 'showValues', label: 'Show values on the bars', type: 'toggle', group: 'Appearance' },
    ...range.map((f) => ({ ...f, optional: true, placeholder: 'auto' })),
    { key: 'exportable', label: 'Allow CSV export', type: 'toggle', group: 'Behaviour' },
    topic,
  ],
  pie: [
    label,
    icon,
    unit,
    decimals,
    { key: 'donut', label: 'Donut (total in the middle)', type: 'toggle', group: 'Appearance' },
    {
      key: 'labels',
      label: 'Slice labels',
      type: 'segmented',
      group: 'Appearance',
      options: [
        { value: 'percent', label: '%' },
        { value: 'value', label: 'Value' },
        { value: 'none', label: 'None' },
      ],
    },
    { key: 'exportable', label: 'Allow CSV export', type: 'toggle', group: 'Behaviour' },
    topic,
  ],
  chart: [
    label,
    unit,
    ...range.map((f) => ({ ...f, optional: true, placeholder: 'auto' })), // #449
    { key: 'limits', label: 'Limit lines', type: 'limits', group: 'Appearance', options: COLORS },
    {
      key: 'rightSeries',
      label: 'Series on the right axis',
      type: 'text',
      group: 'Appearance',
      placeholder: 'separated by commas',
    },
    { key: 'rightUnit', label: 'Right axis unit', type: 'text', group: 'Appearance' },
    ...range.map((f) => ({
      ...f,
      key: `right${f.label}`,
      label: `Right axis ${f.key}`,
      optional: true,
      placeholder: 'auto',
    })),
    { key: 'window', label: 'Time window (s)', type: 'number', group: 'Appearance', min: 10, step: 10 },
    { key: 'maxPoints', label: 'Max points', type: 'number', group: 'Behaviour', min: 10, step: 100 },
    { key: 'gaps', label: 'Draw a gap for a missing reading', type: 'toggle', group: 'Behaviour' },
    // #268: one series per tag; with a range the tile loads that history (a tessera-history node must record the tags)
    {
      key: 'tags',
      label: 'Tags',
      type: 'tag',
      list: true,
      group: 'Behaviour',
      config: true,
      placeholder: 'e.g. PLC1/Level',
    },
    {
      key: 'range',
      label: 'History range',
      type: 'select',
      group: 'Behaviour',
      options: [
        { value: '', label: 'None (live only)' },
        { value: '1h', label: 'Last hour' },
        { value: '8h', label: 'Last 8 hours' },
        { value: '24h', label: 'Last 24 hours' },
        { value: '7d', label: 'Last 7 days' },
      ],
    },
    { key: 'exportable', label: 'Allow CSV export', type: 'toggle', group: 'Behaviour' },
  ],
  'state-timeline': [
    label,
    { key: 'window', label: 'Time window (s)', type: 'number', group: 'Appearance', min: 60, step: 600 },
    { key: 'maxChanges', label: 'Max changes', type: 'number', group: 'Behaviour', min: 10, step: 100 },
    { key: 'states', label: 'States', type: 'states', group: 'Behaviour', options: COLORS },
    topic,
  ],
  button: [
    { ...label, placeholder: 'empty = icon only' },
    icon,
    { key: 'iconRight', label: 'Icon right', type: 'icon', group: 'Content' },
    { key: 'variant', label: 'Style', type: 'segmented', group: 'Appearance', options: VARIANTS },
    { key: 'color', label: 'Color', type: 'swatch', group: 'Appearance', options: COLORS },
    { key: 'size', label: 'Size', type: 'segmented', group: 'Appearance', options: SIZES },
    { key: 'fullWidth', label: 'Fill the cell width', type: 'toggle', group: 'Appearance' },
    { key: 'payload', label: 'Payload', type: 'payload', group: 'Behaviour', config: true },
    topic,
    confirm,
  ],
  switch: [
    label,
    {
      key: 'description',
      label: 'Description',
      type: 'text',
      group: 'Content',
      placeholder: 'shows On/Off when empty',
    },
    icon,
    topic,
    confirm,
    passthru,
  ],
  slider: [
    label,
    unit,
    ...range,
    { key: 'step', label: 'Step', type: 'number', group: 'Appearance', min: 0 },
    {
      key: 'sendOn',
      label: 'Send',
      type: 'segmented',
      group: 'Behaviour',
      options: [
        { value: 'release', label: 'On release' },
        { value: 'drag', label: 'While dragging' },
      ],
    },
    topic,
    confirm,
    passthru,
  ],
};

// The Tag picker (#158): free text with the known tags to pick from, on every widget that binds. Config only: a
// binding is not a prop, and not part of a saved template.
const tagField = {
  key: 'tag',
  label: 'Tag',
  type: 'tag',
  group: 'Behaviour',
  config: true,
  placeholder: 'e.g. PLC1/P101_Run',
};
// No `tag` for what shows no value (S17): a section (frame), a notification and a button ignore msg.payload, so the
// hub does not bind them either; a synoptic takes its tags from its diagram (several, #112), an equipment widget one per signal (`tags`, else its prefix). Mirrors the `tag` default missing from their registerType in nodes/*.html.
export const NO_TAG = ['section', 'notification', 'audio', 'button', 'synoptic', 'equipment', 'file-input'];
// Added to FIELDS here, after every widget's own list is built, rather than repeated in each of them.
for (const [type, fields] of Object.entries(FIELDS)) if (!NO_TAG.includes(type)) fields.push(tagField);

// Keep the last value across a Node-RED restart (#83): a node config value, not a prop (the dashboard never reads it).
// '' inherits the dashboard default (`persistDefault` of tessera-base), 'yes' keeps, 'no' never keeps. No option for a
// notification or an audio widget: they have no state of their own. Mirrors the `persist` default of every widget's registerType in nodes/*.html.
const NO_PERSIST = ['notification', 'audio', 'file-input'];
const persistField = {
  key: 'persist',
  label: 'Keep last value after restart',
  type: 'select',
  group: 'Behaviour',
  config: true,
  options: [
    { value: '', label: 'Default (dashboard)' },
    { value: 'yes', label: 'Keep' },
    { value: 'no', label: "Don't keep" },
  ],
};
for (const [type, fields] of Object.entries(FIELDS)) if (!NO_PERSIST.includes(type)) fields.push(persistField);

// #478: who may use a control (the equipment card: Start and Stop), checked by the server; config only, never a prop.
// Mirrors the `roles` default of registerType in nodes/*.html.
export const ROLES = 'button switch slider segmented color dropdown input datetime form equipment'.split(' ');
const rolesField = {
  key: 'roles',
  label: 'Roles',
  type: 'text',
  group: 'Behaviour',
  config: true,
  placeholder: 'anyone',
};
for (const type of ROLES) FIELDS[type].push(rolesField);

// #479: wait for the real value after an order; config only, never props. An input in password mode never waits.
// Mirrors the `waitFor`, `stateTag` and `tolerance` defaults of registerType in nodes/*.html.
const waitField = (key, label, type, placeholder, extra) => ({
  key,
  label,
  type,
  group: 'Behaviour',
  config: true,
  placeholder,
  ...extra,
});
for (const type of ['switch', 'slider', 'segmented', 'dropdown', 'input']) {
  const fields = [
    waitField('waitFor', 'Wait for the value', 'number', 'empty: do not wait', { min: 0, max: 3600, optional: true }),
    waitField('stateTag', 'State tag', 'tag', 'the tag of the control'),
    ...(['slider', 'input'].includes(type)
      ? [waitField('tolerance', 'Tolerance', 'number', 'half a step', { min: 0, optional: true })]
      : []),
  ];
  if (type === 'input')
    for (const f of fields) f.when = { mode: f.key === 'tolerance' ? ['number'] : ['text', 'number', 'multiline'] };
  FIELDS[type].push(...fields);
}
// The equipment card waits for its run signal and a synoptic command for its own `cmd.stateTag`: no State tag here.
for (const type of ['equipment', 'synoptic'])
  FIELDS[type].push(
    waitField('waitFor', 'Wait for the value', 'number', 'empty: do not wait', { min: 0, max: 3600, optional: true }),
  );

// The look of the widget's card (#386): props, so `msg.ui` changes them too. '' is the dashboard's look and the normal
// colour. Not for what draws no card. Mirrors the `card` and `cardColor` defaults of registerType in nodes/*.html.
export const NO_CARD = ['section', 'notification', 'button'];
const CARD_LABELS = {
  outlined: 'Outlined',
  flat: 'Flat',
  none: 'None',
  surface: 'Surface',
  'surface-2': 'Surface 2',
  'accent-soft': 'Accent (soft)',
  ok: 'Green (soft)',
  warn: 'Amber (soft)',
  alarm: 'Red (soft)',
};
const cardOptions = (first, values) => [
  { value: '', label: first },
  ...values.map((value) => ({ value, label: CARD_LABELS[value] })),
];
const cardFields = [
  {
    key: 'card',
    label: 'Card',
    type: 'select',
    group: 'Appearance',
    options: cardOptions('Default (dashboard)', CARDS),
  },
  {
    key: 'cardColor',
    label: 'Card color',
    type: 'select',
    group: 'Appearance',
    options: cardOptions('Default', CARD_COLORS),
  },
];
for (const [type, c] of Object.entries(CATALOG))
  if (!NO_CARD.includes(type)) {
    FIELDS[type].push(...cardFields);
    c.style = [...(c.style ?? []), 'card', 'cardColor']; // copy style takes them
  }

export const PAYLOAD_TYPES = [
  { value: 'str', label: 'text' },
  { value: 'num', label: 'number' },
  { value: 'bool', label: 'boolean' },
  { value: 'json', label: 'JSON' },
];

/** Config key for a prop key (`icon` is reserved by Node-RED → `uiIcon`). */
export const configKey = (key) => CONFIG_KEY[key] ?? key;
export const propKey = (cfgKey) => PROP_KEY[cfgKey] ?? cfgKey;

/** Fields every selected widget shares (same type: all; mixed types: the card look, when they all have a card). */
export function sharedFields(types) {
  const unique = [...new Set(types)];
  if (unique.length === 1) return FIELDS[unique[0]] ?? [];
  return unique.length && unique.every((t) => FIELDS[t]?.includes(cardFields[0])) ? cardFields : [];
}

// ------------------------------------------------------------ page templates
// A template is a page layout plus widgets with their region, size, props and
// a plausible sample value. Plain data: add one by appending to the list.

const MACHINE_STATES = [
  { value: 'running', label: 'Running', color: 'success', icon: 'play', blink: false },
  { value: 'stopped', label: 'Stopped', color: 'neutral', icon: 'square', blink: false },
  { value: 'fault', label: 'Fault', color: 'danger', icon: 'triangle-alert', blink: true },
];

export const PAGE_TEMPLATES = [
  {
    id: 'monitoring',
    label: 'Monitoring',
    icon: 'activity',
    description: 'Four KPIs, a gauge and a trend chart',
    layout: 'grid',
    widgets: [
      {
        type: 'stat',
        width: 3,
        props: { label: 'Temperature', icon: 'thermometer', unit: '°C', decimals: 1, warn: 28, alarm: 31 },
        base: 24,
      },
      { type: 'stat', width: 3, props: { label: 'Pressure', icon: 'gauge', unit: 'bar', decimals: 2 }, base: 2.1 },
      { type: 'stat', width: 3, props: { label: 'Flow', icon: 'waves', unit: 'm³/h', decimals: 1 }, base: 38 },
      { type: 'stat', width: 3, props: { label: 'Level', icon: 'cylinder', unit: '%', decimals: 0 }, base: 72 },
      {
        type: 'gauge',
        width: 4,
        height: 3,
        props: { label: 'Temperature', unit: '°C', min: 0, max: 40, decimals: 1, warn: 28, alarm: 31 },
        base: 24,
      },
      {
        type: 'chart',
        width: 8,
        height: 3,
        props: { label: 'Temperature trend', unit: '°C', window: 120 },
        series: ['Temperature', 'Setpoint'],
        bases: [24, 25],
      },
    ],
  },
  {
    id: 'control',
    label: 'Control panel',
    icon: 'sliders-horizontal',
    description: 'Process chart and KPIs, controls in a sidebar',
    layout: 'sidebar-right',
    widgets: [
      {
        type: 'chart',
        width: 12,
        height: 3,
        props: { label: 'Process value', unit: '°C', window: 120 },
        series: ['Value', 'Setpoint'],
        bases: [62, 65],
      },
      {
        type: 'stat',
        width: 6,
        props: { label: 'Process value', icon: 'thermometer', unit: '°C', decimals: 1 },
        base: 62,
      },
      { type: 'stat', width: 6, props: { label: 'Output', icon: 'zap', unit: '%', decimals: 0 }, base: 48 },
      { type: 'switch', region: 'side', props: { label: 'Pump', icon: 'power' }, base: 1 },
      { type: 'switch', region: 'side', props: { label: 'Valve', icon: 'pipette' }, base: 0 },
      {
        type: 'slider',
        region: 'side',
        props: { label: 'Setpoint', min: 20, max: 90, step: 0.5, unit: '°C' },
        base: 65,
      },
      { type: 'slider', region: 'side', props: { label: 'Speed', min: 0, max: 100, step: 1, unit: '%' }, base: 48 },
      { type: 'button', region: 'side', props: { label: 'Start', icon: 'play', size: 'lg' } },
      {
        type: 'button',
        region: 'side',
        props: {
          label: 'Stop',
          icon: 'square',
          variant: 'soft',
          color: 'danger',
          size: 'lg',
          confirm: 'Stop the process?',
        },
      },
    ],
  },
  {
    id: 'trend',
    label: 'Trend',
    icon: 'chart-line',
    description: 'KPI band above a large chart',
    layout: 'band',
    widgets: [
      {
        type: 'stat',
        region: 'band',
        width: 3,
        props: { label: 'Current', icon: 'activity', unit: 'kW', decimals: 1 },
        base: 128,
      },
      {
        type: 'stat',
        region: 'band',
        width: 3,
        props: { label: 'Average', icon: 'sigma', unit: 'kW', decimals: 1 },
        base: 121,
      },
      {
        type: 'stat',
        region: 'band',
        width: 3,
        props: { label: 'Peak', icon: 'trending-up', unit: 'kW', decimals: 1 },
        base: 164,
      },
      {
        type: 'stat',
        region: 'band',
        width: 3,
        props: { label: 'Energy today', icon: 'battery-charging', unit: 'kWh', decimals: 0 },
        base: 2140,
      },
      {
        type: 'chart',
        width: 12,
        height: 4,
        props: { label: 'Power', unit: 'kW', window: 300 },
        series: ['Power'],
        bases: [128],
      },
    ],
  },
  {
    id: 'overview',
    label: 'Overview',
    icon: 'layout-dashboard',
    description: 'KPI band, gauge and chart, controls on the side',
    layout: 'band-sidebar',
    widgets: [
      {
        type: 'stat',
        region: 'band',
        width: 4,
        props: { label: 'Production', icon: 'factory', unit: 'u/h', decimals: 0 },
        base: 860,
      },
      {
        type: 'stat',
        region: 'band',
        width: 4,
        props: { label: 'Efficiency', icon: 'percent', unit: '%', decimals: 1, warn: 90 },
        base: 87,
      },
      {
        type: 'stat',
        region: 'band',
        width: 4,
        props: { label: 'Alarms', icon: 'bell', decimals: 0, warn: 1, alarm: 3 },
        base: 0,
      },
      {
        type: 'gauge',
        width: 4,
        height: 3,
        props: { label: 'Load', unit: '%', min: 0, max: 100, decimals: 0, warn: 80, alarm: 95 },
        base: 64,
      },
      {
        type: 'chart',
        width: 8,
        height: 3,
        props: { label: 'Output', unit: 'u/h', window: 120 },
        series: ['Output'],
        bases: [860],
      },
      { type: 'switch', region: 'side', props: { label: 'Line running', icon: 'power' }, base: 1 },
      {
        type: 'slider',
        region: 'side',
        props: { label: 'Target rate', min: 0, max: 1200, step: 10, unit: 'u/h' },
        base: 900,
      },
      {
        type: 'button',
        region: 'side',
        props: { label: 'Reset counters', icon: 'rotate-ccw', variant: 'outline', color: 'neutral' },
      },
    ],
  },
  {
    id: 'alarms',
    label: 'Alarms',
    icon: 'siren',
    description: 'Device states, alarm count and an alarm list to acknowledge',
    layout: 'band',
    widgets: [
      ...[
        ['Pump 1', 'running'],
        ['Pump 2', 'stopped'],
        ['Compressor', 'fault'],
        ['Conveyor', 'running'],
      ].map(([label, base]) => ({
        type: 'status',
        region: 'band',
        width: 3,
        props: { label, style: 'tile', states: MACHINE_STATES },
        base,
      })),
      {
        type: 'stat',
        width: 4,
        props: { label: 'Active alarms', icon: 'bell-ring', decimals: 0, warn: 1, alarm: 3 },
        base: 2,
      },
      {
        type: 'text',
        width: 8,
        props: { label: 'Last event', icon: 'message-square-warning', color: 'danger' },
        base: 'Compressor: motor overload (14:32)',
      },
      {
        type: 'alarms',
        width: 12,
        height: 4,
        props: { label: 'Alarm list', icon: 'siren' },
      },
    ],
  },
  {
    id: 'report',
    label: 'Shift report',
    icon: 'chart-column',
    description: 'A period picker, totals, units per line and downtime by cause',
    layout: 'band',
    widgets: [
      { type: 'datetime', region: 'band', width: 4, props: { label: 'Period', icon: 'calendar', mode: 'range' } },
      {
        type: 'stat',
        region: 'band',
        width: 4,
        props: { label: 'Units', icon: 'package', unit: 'u', decimals: 0 },
        base: 4412,
      },
      {
        type: 'stat',
        region: 'band',
        width: 4,
        props: { label: 'OEE', icon: 'gauge', unit: '%', decimals: 1 },
        base: 78.4,
      },
      {
        type: 'bar',
        width: 8,
        height: 3,
        props: { label: 'Units per line', icon: 'chart-column', unit: 'u', decimals: 0, showValues: true },
      },
      {
        type: 'pie',
        width: 4,
        height: 3,
        props: {
          label: 'Downtime by cause',
          icon: 'clock-alert',
          unit: 'min',
          decimals: 0,
          donut: true,
          labels: 'percent',
        },
      },
    ],
  },
  {
    id: 'production',
    label: 'Production',
    icon: 'factory',
    description: 'Batch progress, tank levels and batch inputs',
    layout: 'sidebar-right',
    widgets: [
      {
        type: 'text',
        width: 4,
        props: { label: 'Machine', icon: 'cog', size: 'lg', color: 'success' },
        base: 'RUNNING',
      },
      {
        type: 'progress',
        width: 8,
        props: { label: 'Batch progress', icon: 'package', unit: 'u', max: 1200, showValue: true },
        base: 780,
      },
      ...[
        ['Tank A', 64],
        ['Tank B', 88],
        ['Tank C', 31],
      ].map(([label, base]) => ({
        type: 'progress',
        width: 4,
        height: 3,
        props: { label, icon: 'cylinder', orientation: 'vertical', warn: 85, alarm: 95 },
        base,
      })),
      {
        type: 'dropdown',
        region: 'side',
        props: {
          label: 'Recipe',
          icon: 'book-open',
          options: ['Olive oil 1 L', 'Olive oil 5 L', 'Sunflower 1 L'].map((label, i) => ({
            label,
            value: `R${i + 1}`,
            type: 'str',
          })),
        },
        base: 'R1',
      },
      {
        type: 'input',
        region: 'side',
        props: { label: 'Batch size', icon: 'boxes', unit: 'u', min: 1, max: 5000, step: 100, required: true },
        base: 1200,
      },
      {
        type: 'input',
        region: 'side',
        props: { label: 'Operator', icon: 'user', mode: 'text', placeholder: 'Name or ID' },
        base: '',
      },
      { type: 'button', region: 'side', props: { label: 'Start batch', icon: 'play', size: 'lg' } },
      {
        type: 'button',
        region: 'side',
        props: {
          label: 'Abort batch',
          icon: 'square',
          variant: 'soft',
          color: 'danger',
          size: 'lg',
          confirm: 'Abort the current batch?',
        },
      },
    ],
  },
  {
    id: 'process-screen',
    label: 'Process screen',
    icon: 'factory',
    description: 'A synoptic that fills the whole screen, as in a SCADA',
    layout: 'screen',
    widgets: [{ type: 'synoptic', width: 12, height: 6, props: { label: 'Process' } }],
  },
];
