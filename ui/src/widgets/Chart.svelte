<script module>
  let loadedUPlot = null;
  let loading = null;
  function loadUPlot() {
    loading ??= import('uplot').then((m) => (loadedUPlot = m.default));
    return loading;
  }
</script>

<script>
  import 'uplot/dist/uPlot.min.css'; // with the chart's chunk, not the core
  import { subscribe, emit, devtools } from '../lib/store.svelte.js';
  import { layout } from '../lib/edit-state.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import { resolved, theme } from '../lib/theme.svelte.js';
  import { fmt } from '../lib/format.js';
  import { t, locale } from '../lib/i18n.js';
  import { RANGES, axisKind, customRange, mergeHistory, loadHistory } from '../lib/chart-history.js'; // #268: with this chunk, never in the core

  let { w } = $props();
  let el;
  let names = $state([]); // series names in first-seen order
  let latest = $state({}); // name -> last value (or value under cursor)
  let hovering = $state(false);

  const timeFmt = new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dayFmt = new Intl.DateTimeFormat(locale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const color = (i) => `var(--series-${(i % 6) + 1})`;

  // [[ts, name, y]...] -> uPlot aligned data. A null y is a real gap (uPlot breaks the line there); undefined is the hole where another series has a point (bridged).
  // `first`: the series that always exist, in this order (a chart bound to tags: its tags, so the colours do not move when the history arrives).
  function build(points, first = []) {
    const idx = new Map(first.map((s, i) => [s, i]));
    for (const [, s] of points) if (!idx.has(s)) idx.set(s, idx.size);
    const xs = new Array(points.length);
    const ys = [...idx.keys()].map(() => new Array(points.length).fill(undefined));
    points.forEach(([t, s, y], i) => {
      xs[i] = t / 1000;
      ys[idx.get(s)][i] = y;
    });
    return { keys: [...idx.keys()], data: [xs, ...ys] };
  }

  // The points and the x range on screen, read at click time (#251): `current` and the plot live inside the effect
  // below, which keeps this pointing at the live ones. No pan/zoom at this base, so the range is the trailing `window`.
  let readWindow = () => ({ points: [], range: {} });

  // #268: a chart bound to tags with a `range` loads its history over HTTP (on load and on every range change) and
  // keeps the live points the store collects. Those plain variables are read by the effect below (`draw`): a range
  // change only fetches and redraws, the plot is not rebuilt. `view` is null for a flow-fed chart (the trailing `window`).
  let view = null; // { open: a preset follows now, span (s), from, to (ms): a custom range is fixed }
  let hist = null; // { points, loaded: tag -> time of its last row } of the last answer
  let redraw = () => {};
  let seq = 0; // the newest request wins
  let hint = $state(''); // a tag with no history, or a failed request: said in the tile, the chart stays live
  let sel = $state(null); // this browser's pick: null (the configured range), a preset or { from, to } (custom)
  let customOpen = $state(false);
  let cf = $state(''); // the custom range's datetime-local inputs
  let ct = $state('');
  let badRange = $state(''); // the custom range is not valid: said in the tile instead of being ignored
  const bound = $derived(!layout.active && !!RANGES[w.props.range] && !!w.props.tags?.length);
  // The history effect depends on these, which only change when their value does: a props message (quality, a label
  // from msg.ui) must not fetch again and blank the history.
  const tagKey = $derived(JSON.stringify(w.props.tags ?? []));
  const gapsOn = $derived(w.props.gaps === true);
  const active = $derived(sel ?? w.props.range);
  const local = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  // #97: what a screen reader gets for the canvas: the series with their last value
  const summary = $derived(
    `${w.props.label || t('Chart')}: ${names.map((n) => (latest[n] == null ? `${n} ${t('no data')}` : `${n} ${fmt(latest[n], 1)} ${w.props.unit ?? ''}`.trim())).join(', ') || t('no data')}`,
  );
  const presets = Object.keys(RANGES);
  function pickPreset(r) {
    sel = r;
    badRange = '';
    customOpen = false;
  }
  function toggleCustom() {
    customOpen = !customOpen;
    if (customOpen && !cf) [cf, ct] = [local(Date.now() - 3600e3), local(Date.now())];
  }
  function applyCustom() {
    const r = customRange(cf, ct);
    badRange = r.hint ?? '';
    if (r.range) sel = r.range;
  }
  const base = () => (import.meta.env.DEV ? '/tessera/' : location.pathname.replace(/[^/]*$/, '')); // as the socket

  $effect(() => {
    if (!bound) {
      view = hist = null;
      hint = '';
      redraw();
      return;
    }
    const a = active;
    const fixed = typeof a === 'object' ? a : null;
    const now = Date.now();
    const span = fixed ? (fixed.to - fixed.from) / 1000 : RANGES[a];
    view = fixed ? { open: false, span, from: fixed.from, to: fixed.to } : { open: true, span };
    hist = { points: [], loaded: new Map() };
    redraw();
    const mine = ++seq;
    const tags = JSON.parse(tagKey);
    loadHistory({
      base: base(),
      tags,
      from: fixed ? fixed.from : now - span * 1000,
      to: fixed ? fixed.to : now,
      width: el?.clientWidth ?? 640,
      gaps: gapsOn,
    }).then((r) => {
      if (mine !== seq) return;
      hist = r;
      hint = r.hint;
      redraw();
    });
    // a preset follows now even when no value arrives
    const timer = fixed ? 0 : setInterval(() => redraw(), 15000);
    return () => clearInterval(timer);
  });

  // #251 (design note on #90): like the table — the helpers are imported on click, so they are their own chunks
  // and never land in the core or this widget's budget, then the node is told how many rows were written (muted
  // in a preview like every emit). Only a failed import is fixed by a reload (the browser caches a failed module
  // load): any other error is logged and offers a retry (#251 review). `busy` stops a double-click exporting twice.
  let busy = $state(false);
  let exportError = $state(null); // null | 'load' | 'build'

  async function exportCsv() {
    if (busy) return;
    busy = true;
    exportError = null;
    const mods = await Promise.all([import('../lib/csv-export.js'), import('../lib/chart-csv.js')]).catch(() => null);
    if (!mods) {
      exportError = 'load';
      busy = false;
      return;
    }
    try {
      const [csv, build] = mods;
      const { points, range } = readWindow();
      const { columns, rows: body } = build.chartCsv(points, range);
      csv.download(csv.filename(w), columns, body);
      emit(w.id, 'export', { count: body.length });
    } catch (e) {
      console.error('[tessera] CSV export failed', e);
      exportError = 'build';
    } finally {
      busy = false;
    }
  }

  // uPlot is loaded on demand: pages without charts never download it.
  let uPlot = $state.raw(loadedUPlot);
  if (!uPlot) loadUPlot().then((m) => (uPlot = m));

  $effect(() => {
    const dark = resolved() === 'dark'; // re-create on theme change
    void theme.font; // and when the builder previews another font
    if (!uPlot) return;
    const unit = w.props.unit;
    const windowS = w.props.window;
    const first = bound ? [...w.props.tags] : [];
    void dark;

    let plot = null;
    let keys = [];
    let current = [];
    let drawn = []; // what is on the plot: `current`, or the history and the live points together (#268)
    let raf = 0;

    const axis = () => ({
      stroke: css('--muted'),
      grid: { stroke: css('--line'), width: 1 },
      ticks: { show: false },
      font: `11px ${getComputedStyle(el).fontFamily || 'system-ui'}`, // the dashboard font (#165), read when the plot is built
      gap: 6,
    });

    function create(k) {
      plot?.destroy();
      keys = k;
      names = k;
      const series = [
        {},
        ...k.map((name, i) => ({
          label: name,
          stroke: css(`--series-${(i % 6) + 1}`),
          width: 2,
          spanGaps: false,
          points: { show: false },
          fill: k.length === 1 ? css('--accent-soft') : undefined,
        })),
      ];
      plot = new uPlot(
        {
          width: el.clientWidth,
          height: el.clientHeight,
          legend: { show: false },
          cursor: { y: false, points: { size: 7, fill: css('--surface') }, drag: { x: false, y: false } },
          padding: [8, 4, 0, 0],
          scales: {
            x: {
              time: true,
              range: (_u, min, max) => {
                if (!view) return [Math.max(min, max - windowS), max];
                const end = view.open ? Date.now() / 1000 : view.to / 1000;
                return [end - view.span, end];
              },
            },
          },
          axes: [
            {
              ...axis(),
              space: 80,
              values: (u, v) => {
                const f = axisKind(!!view, u.scales.x.max - u.scales.x.min) === 'date' ? dayFmt : timeFmt;
                return v.map((x) => f.format(x * 1000));
              },
            },
            {
              ...axis(),
              size: 46,
              values: (_u, v) => {
                const step = v.length > 1 ? Math.abs(v[1] - v[0]) : 1;
                const d = Math.max(0, Math.min(3, -Math.floor(Math.log10(step || 1))));
                return v.map((x) => fmt(x, d));
              },
            },
          ],
          series,
          hooks: {
            setCursor: [
              (u) => {
                const i = u.cursor.idx;
                hovering = i != null;
                if (i == null) return refreshLatest();
                const o = {};
                keys.forEach((k, j) => {
                  o[k] = u.data[j + 1][i] === null ? null : nearest(u.data[j + 1], i); // a gap under the cursor reads —
                });
                latest = o;
              },
            ],
          },
        },
        [[], ...k.map(() => [])],
        el,
      );
    }

    function nearest(arr, i) {
      for (let d = 0; d < 50; d++) {
        if (arr[i - d] != null) return arr[i - d];
        if (arr[i + d] != null) return arr[i + d];
      }
      return null;
    }

    function refreshLatest() {
      const o = {};
      for (let i = drawn.length - 1; i >= 0 && Object.keys(o).length < keys.length; i--) {
        const [, s, y] = drawn[i];
        if (!(s in o)) o[s] = y;
      }
      latest = o;
    }

    function draw() {
      raf = 0;
      drawn =
        view && hist
          ? mergeHistory(hist.points, current, { ...windowMs(), loaded: hist.loaded, open: view.open })
          : current;
      const b = build(drawn, first);
      if (!plot || b.keys.join() !== keys.join()) create(b.keys);
      plot.setData(b.data);
      if (!hovering) refreshLatest();
    }

    // the window as ms: a preset's moves with the clock, a custom range's is fixed
    const windowMs = () => ({ from: view.open ? Date.now() - view.span * 1000 : view.from, to: view.to });
    redraw = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };

    readWindow = () => ({ points: drawn, range: plot ? { min: plot.scales.x.min, max: plot.scales.x.max } : {} });

    const unsub = subscribe(w.id, (pts) => {
      current = pts;
      redraw();
    });

    const ro = new ResizeObserver(() => plot?.setSize({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);

    return () => {
      unsub();
      redraw = () => {};
      ro.disconnect();
      cancelAnimationFrame(raf);
      plot?.destroy();
    };
  });
</script>

<div class="tile flex h-full flex-col px-(--pad-lg) pt-(--pad) pb-2">
  <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
    <span class="truncate text-[13px] font-medium text-muted" data-inline="label">{w.props.label}</span>
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
      {#if bound}
        <!-- #268: the range of this browser: four presets and a custom one; the choice is not stored nor sent to the flow -->
        <div class="flex items-center" role="group" aria-label={t('Time range')}>
          {#each presets as r (r)}
            <button
              type="button"
              class="rg-btn"
              class:on={active === r}
              aria-pressed={active === r}
              data-fs
              onclick={() => pickPreset(r)}
            >
              <span>{r}</span>
            </button>
          {/each}
          <button
            type="button"
            class="rg-btn"
            class:on={typeof active === 'object'}
            aria-pressed={typeof active === 'object'}
            aria-expanded={customOpen}
            data-fs
            onclick={toggleCustom}
          >
            <span>{t('Custom')}</span>
          </button>
        </div>
        {#if badRange || hint}
          <span class="rg-hint truncate text-xs" role="status" title={badRange || hint}>{badRange || hint}</span>
        {/if}
      {/if}
      {#each names as n, i (n)}
        <span class="flex items-center gap-1.5 text-xs">
          <span class="h-0.5 w-3 rounded-full" style:background={color(i)}></span>
          <span class="text-muted">{n}</span>
          <span class="num font-semibold">{fmt(latest[n], 1)}</span>
          {#if w.props.unit}<span class="text-faint">{w.props.unit}</span>{/if}
        </span>
      {/each}
      {#if exportError}
        <button
          type="button"
          class="csv-export-btn failed"
          aria-label={t(exportError === 'load' ? 'Export failed — reload the page' : 'Export failed — try again')}
          title={t(
            exportError === 'load'
              ? 'The export helper did not load. Reload the page to try again.'
              : 'The export failed. Click to try again.',
          )}
          data-fs
          onclick={exportError === 'load' ? () => location.reload() : exportCsv}
        >
          <Icon name={exportError === 'load' ? 'rotate-cw' : 'triangle-alert'} size={16} />
        </button>
      {:else if w.props.exportable !== false && !layout.active && !devtools.mute}
        <!-- #251: last in the header, 44 × 44 px hit area; data-fs keeps a kiosk click from consuming the fullscreen gesture -->
        <button
          type="button"
          class="csv-export-btn"
          aria-label={t('Export as CSV')}
          title={t('Export as CSV')}
          data-fs
          onclick={exportCsv}
        >
          <Icon name="download" size={16} />
        </button>
      {/if}
    </div>
  </div>
  {#if bound && customOpen}
    <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
      <label class="flex items-center gap-1.5">
        {t('From')} <input type="datetime-local" class="rg-input" bind:value={cf} onchange={applyCustom} />
      </label>
      <label class="flex items-center gap-1.5">
        {t('To')} <input type="datetime-local" class="rg-input" bind:value={ct} onchange={applyCustom} />
      </label>
    </div>
  {/if}
  <div bind:this={el} class="mt-2 min-h-0 flex-1" role="img" aria-label={summary}></div>
</div>

<style>
  /* #251: a 44 × 44 px hit area with a ~30 × 30 visual (WCAG 2.5.8), for gloved fingers on a plant tablet */
  .csv-export-btn {
    position: relative;
    display: grid;
    flex-shrink: 0;
    align-self: center;
    place-items: center;
    width: 44px;
    height: 44px;
    margin: -7px 0;
    color: var(--muted);
  }
  .csv-export-btn::before {
    position: absolute;
    inset: 7px;
    border-radius: var(--r-8);
    content: '';
  }
  .csv-export-btn:hover {
    color: var(--fg);
  }
  .csv-export-btn:hover::before {
    background: var(--surface-3);
  }
  .csv-export-btn.failed {
    color: var(--alarm);
  }
  .csv-export-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -6px;
  }
  /* #268: range buttons, a 44 px hit area around a ~28 px pill like the export button */
  .rg-btn {
    position: relative;
    height: 44px;
    margin: -7px 0;
    padding: 0 9px;
    color: var(--muted);
    font-size: 12px;
  }
  .rg-btn::before {
    position: absolute;
    inset: 7px 1px;
    border-radius: var(--r-8);
    content: '';
  }
  .rg-btn span {
    position: relative;
  }
  .rg-btn:hover {
    color: var(--fg);
  }
  .rg-btn:hover::before {
    background: var(--surface-3);
  }
  .rg-btn.on {
    color: var(--accent);
  }
  .rg-btn.on::before {
    background: var(--accent-soft);
  }
  .rg-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -4px;
  }
  .rg-hint {
    max-width: 16rem;
    color: var(--warn);
  }
  .rg-input {
    padding: 2px 6px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    background: var(--surface-2);
    color: var(--fg);
  }
  :global(.uplot),
  :global(.uplot *) {
    font-family: inherit;
  }
</style>
