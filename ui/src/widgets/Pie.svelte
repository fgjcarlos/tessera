<script>
  import { emit, devtools } from '../lib/store.svelte.js';
  import { layout } from '../lib/edit-state.svelte.js';
  import { fmt } from '../lib/format.js';
  import { seriesColor } from '../lib/categorical.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const values = $derived(w.state?.data?.value ?? {});
  // Slices: positive values only, in the order they arrived.
  const items = $derived(
    (w.state?.labels ?? [])
      .map((label, i) => ({ label, value: values[label], color: seriesColor(i) }))
      .filter((s) => typeof s.value === 'number' && s.value > 0),
  );
  const total = $derived(items.reduce((n, s) => n + s.value, 0));
  const pct = (v) => (total ? (v / total) * 100 : 0);
  const show = (v) => `${fmt(v, p.decimals ?? 0)}${p.unit ? ` ${p.unit}` : ''}`;

  let width = $state(0);
  let height = $state(0);
  let hover = $state(null); // label of the highlighted slice

  // Legend beside the pie when the tile is wide, below when it is tall.
  const side = $derived(width > height * 1.35);
  const size = $derived(
    Math.max(
      0,
      // beside: the legend keeps 140 px (32 padding + 24 gap + 140) even on a narrow tile
      Math.min(side ? Math.min(height, width * 0.55, width - 196) : Math.min(width, height * 0.62), 360),
    ),
  );
  // Legend rows are a fixed height so the legend can show a whole number of them (never half a
  // row at rest); what doesn't fit scrolls, a row at a time. 16 = the body's vertical padding
  // (4 + 12) and 10 the gap between the donut and the legend when it is below.
  const ROW = 19;
  const GAP = 6;
  const rows = $derived(
    Math.max(1, Math.floor((Math.max(0, height - 16 - (side ? 0 : size + 10)) + GAP) / (ROW + GAP))),
  );
  const scrolls = $derived(items.length > rows);
  // #138: which edges of a scrolling legend have more rows (drives the fades)
  let legend = $state();
  let more = $state({ top: false, end: false });
  function sync() {
    const { scrollTop: t, clientHeight: c, scrollHeight: h } = legend;
    more = { top: t > 1, end: t + c < h - 1 };
  }
  $effect(() => {
    // re-measure when the rows or the room for them change
    void [slices.length, rows, size];
    if (legend) sync();
  });
  const R = $derived(size / 2 - 4);
  const r = $derived(p.donut === false ? 0 : R * 0.62);

  const slices = $derived.by(() => {
    let a = 0;
    return items.map((s) => {
      const sweep = (s.value / (total || 1)) * Math.PI * 2;
      const out = { ...s, a0: a, a1: a + sweep, mid: a + sweep / 2 };
      a += sweep;
      return out;
    });
  });

  const pt = (ang, rad) => [size / 2 + rad * Math.sin(ang), size / 2 - rad * Math.cos(ang)];
  function arc(s) {
    // a full circle can't be one arc: draw two halves
    if (s.a1 - s.a0 >= Math.PI * 2 - 1e-6) {
      const half = { ...s, a1: s.a0 + Math.PI };
      return arc(half) + arc({ ...s, a0: s.a0 + Math.PI });
    }
    const large = s.a1 - s.a0 > Math.PI ? 1 : 0;
    const [x0, y0] = pt(s.a0, R);
    const [x1, y1] = pt(s.a1, R);
    if (!r) return `M${size / 2},${size / 2}L${x0},${y0}A${R},${R} 0 ${large} 1 ${x1},${y1}Z`;
    const [x2, y2] = pt(s.a1, r);
    const [x3, y3] = pt(s.a0, r);
    return `M${x0},${y0}A${R},${R} 0 ${large} 1 ${x1},${y1}L${x2},${y2}A${r},${r} 0 ${large} 0 ${x3},${y3}Z`;
  }
  const labelAt = (s) => pt(s.mid, r ? (R + r) / 2 : R * 0.64);
  const sliceText = (s) =>
    p.labels === 'value' ? fmt(s.value, p.decimals ?? 0) : `${fmt(pct(s.value), pct(s.value) < 10 ? 1 : 0)}%`;

  const select = (s) => emit(w.id, 'select', { label: s.label, series: 'value' });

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
      const { columns, rows: body } = build.categoricalCsv(w.state, { single: true });
      csv.download(csv.filename(w), columns, body);
      emit(w.id, 'export', { count: body.length });
    } catch (e) {
      console.error('[tessera] CSV export failed', e);
      exportError = 'build';
    } finally {
      busy = false;
    }
  }
</script>

<div class="tile flex h-full flex-col overflow-hidden" class:opacity-50={p.disabled}>
  <header>
    {#if p.icon}<Icon name={p.icon} size={15} class="shrink-0 text-muted" />{/if}
    <span class="title" data-inline="label">{p.label}</span>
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
  </header>
  <div class="body" class:side bind:clientWidth={width} bind:clientHeight={height}>
    {#if !items.length}
      <div class="flex flex-col items-center justify-center gap-2 text-[13px] text-faint">
        <Icon name="chart-pie" size={22} /><span>{t('No data yet')}</span>
      </div>
    {:else if size > 20}
      <div class="pie" style:width="{size}px" style:height="{size}px">
        <svg width={size} height={size} role="group" aria-label={p.label}>
          {#each slices as s (s.label)}
            <path
              d={arc(s)}
              fill={s.color}
              class="slice"
              class:dim={hover && hover !== s.label}
              tabindex="0"
              role="button"
              aria-label="{s.label}: {show(s.value)}, {fmt(pct(s.value), 1)}%"
              onclick={() => select(s)}
              onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), select(s))}
              onpointerenter={() => (hover = s.label)}
              onpointerleave={() => (hover = null)}
              onfocus={() => (hover = s.label)}
              onblur={() => (hover = null)}
            />
          {/each}
          {#if p.labels !== 'none'}
            {#each slices as s (s.label)}
              {#if s.a1 - s.a0 > 0.32 && R > 50}
                {@const [x, y] = labelAt(s)}
                <text class="pct" {x} y={y + 4} text-anchor="middle">{sliceText(s)}</text>
              {/if}
            {/each}
          {/if}
        </svg>
        {#if r > 30}
          {@const h = slices.find((s) => s.label === hover)}
          <div class="center" aria-hidden="true">
            <span class="big" style:font-size="{Math.max(15, Math.min(26, size * 0.11))}px">
              {fmt(h ? h.value : total, p.decimals ?? 0)}
            </span>
            <span class="small">{h ? h.label : t('Total')}{p.unit ? ` · ${p.unit}` : ''}</span>
          </div>
        {/if}
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="legend-wrap" class:more-top={more.top} class:more-end={more.end}>
        <ul
          class="legend"
          aria-label={t('Legend')}
          tabindex={scrolls ? 0 : undefined}
          style:max-height="{rows * (ROW + GAP) - GAP}px"
          bind:this={legend}
          onscroll={sync}
        >
          {#each slices as s (s.label)}
            <li class:dim={hover && hover !== s.label}>
              <span class="dot" style:background={s.color}></span>
              <span class="name" title={s.label}>{s.label}</span>
              <span class="v">{fmt(s.value, p.decimals ?? 0)}</span>
              <span class="pc">{fmt(pct(s.value), 0)}%</span>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
</div>

<style>
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: calc(12px * var(--pad-k)) calc(16px * var(--pad-k)) 4px;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    font-weight: 500;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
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
  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    min-height: 0;
    padding: 4px calc(16px * var(--pad-k)) calc(12px * var(--pad-k));
    overflow: hidden;
  }
  .body.side {
    flex-direction: row;
    gap: 24px;
  }
  .pie {
    position: relative;
    flex-shrink: 0;
  }
  svg {
    display: block;
    overflow: visible;
  }
  .slice {
    stroke: var(--surface);
    stroke-width: 2;
    stroke-linejoin: round;
    cursor: pointer;
    transition: opacity 0.15s;
  }
  .slice.dim {
    opacity: 0.35;
  }
  .slice:focus {
    outline: none;
  }
  .slice:focus-visible {
    stroke: var(--fg);
  }
  .pct {
    fill: var(--bg);
    font-size: 11.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .center {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }
  .big {
    font-weight: 650;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
  }
  .small {
    max-width: 70%;
    overflow: hidden;
    font-size: 11.5px;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .legend-wrap {
    position: relative;
    min-width: 0;
    max-width: 100%;
  }
  /* #138: a fade into the tile at the edge that has more rows; decorative, no cue when all fit */
  .legend-wrap::before,
  .legend-wrap::after {
    position: absolute;
    right: 0;
    left: 0;
    height: 18px;
    pointer-events: none;
    content: '';
    opacity: 0;
  }
  .legend-wrap::before {
    top: 0;
    background: linear-gradient(to bottom, var(--surface), transparent);
  }
  .legend-wrap::after {
    bottom: 0;
    background: linear-gradient(to top, var(--surface), transparent);
  }
  .more-top::before,
  .more-end::after {
    opacity: 1;
  }
  @media (prefers-reduced-motion: no-preference) {
    .legend-wrap::before,
    .legend-wrap::after {
      transition: opacity 0.15s;
    }
  }
  .legend {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    grid-auto-rows: 19px;
    gap: 6px 10px;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    margin: 0;
    padding: 0;
    overflow: auto;
    list-style: none;
    font-size: 12.5px;
    line-height: 19px;
    scroll-snap-type: y mandatory;
  }
  .legend:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .legend :is(.name, .v, .pc) {
    scroll-snap-align: start;
  }
  .legend li {
    display: contents;
  }
  .legend li.dim > * {
    opacity: 0.4;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: var(--r-3);
  }
  .name {
    overflow: hidden;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .v {
    font-weight: 600;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .pc {
    min-width: 34px;
    color: var(--faint);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
</style>
