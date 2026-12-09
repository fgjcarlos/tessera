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

  let { w } = $props();
  let el;
  let names = $state([]); // series names in first-seen order
  let latest = $state({}); // name -> last value (or value under cursor)
  let hovering = $state(false);

  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const color = (i) => `var(--series-${(i % 6) + 1})`;

  // [[ts, name, y]...] -> uPlot aligned data. A null y is a real gap (uPlot breaks the line there); undefined is the hole where another series has a point (bridged).
  function build(points) {
    const idx = new Map();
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
    void dark;

    let plot = null;
    let keys = [];
    let current = [];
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
          scales: { x: { time: true, range: (_u, min, max) => [Math.max(min, max - windowS), max] } },
          axes: [
            { ...axis(), space: 80, values: (_u, v) => v.map((x) => timeFmt.format(x * 1000)) },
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
      for (let i = current.length - 1; i >= 0 && Object.keys(o).length < keys.length; i--) {
        const [, s, y] = current[i];
        if (!(s in o)) o[s] = y;
      }
      latest = o;
    }

    function draw() {
      raf = 0;
      const b = build(current);
      if (!plot || b.keys.join() !== keys.join()) create(b.keys);
      plot.setData(b.data);
      if (!hovering) refreshLatest();
    }

    readWindow = () => ({ points: current, range: plot ? { min: plot.scales.x.min, max: plot.scales.x.max } : {} });

    const unsub = subscribe(w.id, (pts) => {
      current = pts;
      if (!raf) raf = requestAnimationFrame(draw);
    });

    const ro = new ResizeObserver(() => plot?.setSize({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);

    return () => {
      unsub();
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
          aria-label={exportError === 'load' ? 'Export failed — reload the page' : 'Export failed — try again'}
          title={exportError === 'load'
            ? 'The export helper did not load. Reload the page to try again.'
            : 'The export failed. Click to try again.'}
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
          aria-label="Export as CSV"
          title="Export as CSV"
          data-fs
          onclick={exportCsv}
        >
          <Icon name="download" size={16} />
        </button>
      {/if}
    </div>
  </div>
  <div bind:this={el} class="mt-2 min-h-0 flex-1"></div>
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
  :global(.uplot),
  :global(.uplot *) {
    font-family: inherit;
  }
</style>
