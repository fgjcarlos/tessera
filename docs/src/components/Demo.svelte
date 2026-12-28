<script module>
  import '@fontsource-variable/inter';
  import { ui, dispatch, devtools, dropSeries } from '../../../ui/src/lib/store.svelte.js';
  import { theme } from '../../../ui/src/lib/theme.svelte.js';
  import { iconConfig } from '../../../ui/src/lib/Icon.svelte';
  import { CATALOG } from '../../../ui/src/lib/catalog.js';

  iconConfig.base = `${import.meta.env.BASE_URL.replace(/\/?$/, '/')}icons/`;

  // One global emit hook routes events to the demo that owns the widget.
  const handlers = new Map();
  devtools.onEmit = (id, event, value) => handlers.get(id)?.(event, value);

  // Follow Starlight's theme switch (it sets data-theme on <html>).
  if (typeof document !== 'undefined') {
    const syncTheme = () => (theme.pref = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
    syncTheme();
    new MutationObserver(syncTheme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }
</script>

<script>
  import { onDestroy } from 'svelte';
  import Widget from '../../../ui/src/widgets/Widget.svelte';

  /**
   * type:   widget type (button, switch, slider, stat, gauge, chart)
   * props:  widget props, as configured in the editor
   * state:  initial state (named `initial` locally: a `state` binding would shadow the $state rune)
   * height: rows (1 row = 104px)
   * width:  preview width in px
   * sim:    { base, amp, series?: string[], min?, max? } simulated live input,
   *         or { steps: [{ value, ui? }], every? } to cycle through scripted messages (a step may carry the whole `state`),
   *         or { rows: [...], every? } to append table rows like a live log
   *         or { tags: [{ ...tag table }, ...], every? } to cycle through synoptic tag states (`{ name: { v, q? } }`)
   * log:    show the output msg panel (defaults to true for input widgets)
   */
  let {
    type,
    props = {},
    state: initial = null,
    height = 1,
    width = 340,
    sim = null,
    log = undefined,
    bare = false,
  } = $props();

  const id = `demo-${Math.random().toString(36).slice(2, 9)}`;
  ui.widgets[id] = {
    id,
    type,
    page: 'docs',
    order: 0,
    width: 3,
    height,
    props: { ...props },
    state:
      type === 'chart' || type === 'state-timeline'
        ? null
        : type === 'table' && initial?.rows && !initial.ids
          ? { ...initial, ids: initial.rows.map((_, i) => i + 1) } // the runtime gives rows ids
          : initial,
  };
  const w = ui.widgets[id];
  // a state timeline reads its changes like a chart reads its points: the given ones, else the catalog sample (relative to now)
  const changes = type === 'state-timeline' ? (initial?.points ?? CATALOG[type].series()) : [];
  const showLog =
    log ??
    [
      'button',
      'switch',
      'slider',
      'segmented',
      'color',
      'dropdown',
      'input',
      'form',
      'datetime',
      'table',
      'alarms',
      'bar',
      'pie',
      'state-timeline',
    ].includes(type);

  let out = $state(null);
  let flash = $state(false);
  // Alarm list: acknowledge locally, as the runtime would (cleared + acked → history).
  function ackAlarms(which) {
    const st = w.state;
    const now = Date.now();
    const acked = st.active.filter((a) => !a.ack && (which === '*' || a.id === which));
    for (const a of acked) Object.assign(a, { ack: true, ackTime: now });
    const gone = acked.filter((a) => a.cleared);
    w.state = {
      active: st.active.filter((a) => !gone.includes(a)),
      history: [...gone, ...st.history].slice(0, props.maxHistory ?? 50),
    };
    return acked.at(-1);
  }

  handlers.set(id, (event, value) => {
    if (type === 'datetime' && event === 'change') {
      // as the runtime sends it: datetime as ISO (UTC), the rest as picked
      const v = value?.value ?? null;
      value = props.mode === 'datetime' && v ? new Date(value.timestamp).toISOString() : v;
    }
    if (event === 'ack') {
      const a = ackAlarms(value);
      if (!a) return;
      value = { ...a };
    }
    const payload =
      event === 'click'
        ? (props.payload ?? 'clicked')
        : event === 'select' && type === 'state-timeline' // the band, built from the changes as the runtime does
          ? (() => {
              const i = changes.findIndex((c) => c[1] === value.series && c[0] === value.from);
              const next = changes.slice(i + 1).find((c) => c[1] === value.series);
              return { series: value.series, state: changes[i][2], from: value.from, to: next ? next[0] : null };
            })()
          : event === 'select' && (type === 'bar' || type === 'pie') // the bar or slice, with its value
            ? { ...value, value: w.state.data[value.series]?.[value.label] }
            : event === 'select' // table: the row with that id, as the runtime sends it
              ? w.state.rows[w.state.ids.indexOf(value)]
              : value;
    out = { payload, topic: props.topic || undefined, _client: { id: 'c1-demo' } };
    flash = true;
    setTimeout(() => (flash = false), 400);
  });

  // ------------------------------------------------------------- simulation
  let timer;
  if (sim?.rows) {
    // Table log: append the sample rows one by one, stamped with the time.
    let i = 0;
    let n = 1000;
    timer = setInterval(() => {
      const row = { time: Date.now(), ...sim.rows[i++ % sim.rows.length] };
      dispatch({ t: 'append', id, rows: [row], ids: [++n], max: props.maxRows ?? 500 });
    }, sim.every ?? 2000);
  } else if (sim?.tags) {
    // Synoptic: each step is the whole tag table, as the runtime sends it in `state`.
    let i = 0;
    const show = () => dispatch({ t: 'state', id, state: { tags: sim.tags[i++ % sim.tags.length] } });
    show();
    timer = setInterval(show, sim.every ?? 2500);
  } else if (sim?.steps) {
    // Scripted demo: cycle through { value, ui } steps (text and other non-numeric widgets).
    let i = 0;
    const show = () => {
      const s = sim.steps[i++ % sim.steps.length];
      if (s.ui) dispatch({ t: 'props', id, props: s.ui });
      // `state`: the whole state, a copy each time (the audio widget plays a cue once per object). As JSON: the props are
      // reactive proxies, which structuredClone refuses
      dispatch({
        t: 'state',
        id,
        state:
          'state' in s
            ? JSON.parse(JSON.stringify(s.state))
            : 'payload' in s
              ? { payload: s.payload }
              : { value: s.value },
      });
    };
    show();
    timer = setInterval(show, sim.every ?? 2500);
  } else if (sim) {
    const series = sim.series ?? ['value'];
    const vals = series.map((_, i) => sim.base + i * (sim.offset ?? 0));
    const step = (i) => {
      const target = sim.base + i * (sim.offset ?? 0);
      vals[i] += (target - vals[i]) * 0.08 + (Math.random() - 0.5) * sim.amp;
      if (sim.min != null) vals[i] = Math.max(sim.min, vals[i]);
      if (sim.max != null) vals[i] = Math.min(sim.max, vals[i]);
      return +vals[i].toFixed(3);
    };
    if (type === 'chart') {
      const now = Date.now();
      const pts = [];
      for (let k = 120; k > 0; k--) series.forEach((s, i) => pts.push([now - k * 1000, s, step(i)]));
      dispatch({ t: 'state', id, state: { points: pts } });
      timer = setInterval(
        () => dispatch({ t: 'append', id, points: series.map((s, i) => [Date.now(), s, step(i)]) }),
        1000,
      );
    } else {
      const history = Array.from({ length: 40 }, () => step(0));
      dispatch({ t: 'state', id, state: { value: history.at(-1), history } });
      timer = setInterval(() => {
        history.push(step(0));
        history.splice(0, history.length - 40);
        dispatch({ t: 'state', id, state: { value: history.at(-1), history: [...history] } });
      }, 1000);
    }
  } else if (type === 'chart') {
    dispatch({ t: 'state', id, state: { points: [] } });
  } else if (type === 'state-timeline') {
    dispatch({ t: 'state', id, state: { points: changes } });
  }

  onDestroy(() => {
    clearInterval(timer);
    handlers.delete(id);
    delete ui.widgets[id];
    dropSeries(id);
  });

  const json = (v) => JSON.stringify(v);
</script>

<div class="not-content tessera-demo {bare ? '' : 'framed'}">
  <div class="stage">
    <div style:height="{height * 104}px" style:width="min(100%, {width}px)">
      <Widget {w} />
    </div>
  </div>
  {#if showLog}
    <div class="log" class:flash>
      <span class="k">output</span>
      {#if out}
        <code>
          msg.payload = <b>{json(out.payload)}</b>{#if out.topic}, msg.topic = {json(out.topic)}{/if}
        </code>
      {:else}
        <span class="hint">interact with the widget…</span>
      {/if}
    </div>
  {/if}
</div>

<style>
  .tessera-demo {
    font-family: var(--font-sans);
    color: var(--fg);
    margin-block: 1.25rem;
  }
  .framed {
    border: 1px solid var(--sl-color-gray-5, var(--line));
    border-radius: 12px;
    overflow: hidden;
    background: var(--bg);
  }
  .framed .stage {
    display: grid;
    place-items: center;
    padding: 36px 20px;
    background-image: radial-gradient(var(--line-strong) 1px, transparent 1px);
    background-size: 16px 16px;
  }
  .log {
    display: flex;
    gap: 10px;
    align-items: baseline;
    padding: 10px 14px;
    border-top: 1px solid var(--line);
    background: var(--surface);
    font-size: 13px;
    transition: background 0.4s;
  }
  .log.flash {
    background: var(--accent-soft);
  }
  .k {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .hint {
    color: var(--faint);
  }
  code {
    font-size: 12.5px;
    color: var(--muted);
    background: none;
    padding: 0;
  }
  b {
    color: var(--fg);
    font-weight: 600;
  }
</style>
