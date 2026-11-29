// Widget catalog for the builder: palette entries, default sizes, default
// props, sample data for previews, and the mapping between widget props (what
// the browser renders) and node config (what the Node-RED editor stores).
// Pure data + helpers: shared by the palette, the editor bridge, the
// properties inspector and page templates.

export const CATALOG = {
  stat: {
    label: 'Stat',
    icon: 'hash',
    description: 'A value with unit and sparkline',
    size: [3, 1],
    outputs: 0,
    props: { label: 'Value', unit: '', decimals: 1 },
    sample: () => {
      const history = walk(40, 42, 1.5);
      return { value: history.at(-1), history };
    },
  },
  gauge: {
    label: 'Gauge',
    icon: 'gauge',
    description: 'Radial gauge with alarm zones',
    size: [3, 3],
    outputs: 0,
    props: { label: 'Gauge', unit: '%', min: 0, max: 100, decimals: 0 },
    sample: () => ({ value: 64 }),
  },
  chart: {
    label: 'Chart',
    icon: 'chart-spline',
    description: 'Real-time line chart',
    size: [6, 3],
    outputs: 0,
    props: { label: 'Chart', unit: '', window: 120, maxPoints: 500 },
    sample: () => null,
    series: () => {
      const now = Date.now();
      return walk(120, 50, 2).map((y, i) => [now - (120 - i) * 1000, 'value', y]);
    },
  },
  button: {
    label: 'Button',
    icon: 'mouse-pointer-click',
    description: 'Sends a payload when pressed',
    size: [3, 1],
    outputs: 1,
    props: { label: 'Button', variant: 'solid', color: 'accent', size: 'md', fullWidth: true },
    sample: () => null,
  },
  switch: {
    label: 'Switch',
    icon: 'toggle-right',
    description: 'On/off toggle',
    size: [3, 1],
    outputs: 1,
    props: { label: 'Switch', description: '' },
    sample: () => ({ value: true }),
  },
  slider: {
    label: 'Slider',
    icon: 'sliders-horizontal',
    description: 'Pick a number in a range',
    size: [3, 1],
    outputs: 1,
    props: { label: 'Slider', min: 0, max: 100, step: 1, unit: '' },
    sample: () => ({ value: 40 }),
  },
};

// Config keys that differ from prop names (`icon` is reserved by Node-RED).
const CONFIG_KEY = { icon: 'uiIcon', iconRight: 'uiIconRight' };
const PROP_KEY = Object.fromEntries(Object.entries(CONFIG_KEY).map(([p, c]) => [c, p]));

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
    if (key in props || key in PROP_KEY || ['icon', 'iconRight', 'confirm', 'warn', 'alarm'].includes(key)) {
      if (v !== '' && v !== undefined && v !== null) props[key] = isNumeric(props[key]) ? Number(v) : v;
    }
  }
  return props;
}

/** A new, not-yet-created widget for the builder draft. */
export function newWidget(type, page, id) {
  const entry = CATALOG[type];
  return {
    id,
    type,
    page,
    width: entry.size[0],
    height: entry.size[1],
    order: 9999,
    region: 'main',
    props: structuredClone(entry.props),
    state: entry.sample(),
  };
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
