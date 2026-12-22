<script>
  import { emit, devtools } from '../lib/store.svelte.js';
  import { layout } from '../lib/edit-state.svelte.js';
  import { fmt } from '../lib/format.js';
  import { niceTicks, seriesColor } from '../lib/categorical.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const labels = $derived(w.state?.labels ?? []);
  const series = $derived(w.state?.series ?? []);
  const data = $derived(w.state?.data ?? {});
  const horizontal = $derived(p.orientation === 'horizontal');
  const stacked = $derived(!!p.stacked && series.length > 1);
  const val = (s, l) => data[s]?.[l];
  const show = (v) => `${fmt(v, p.decimals ?? 0)}${p.unit ? ` ${p.unit}` : ''}`;

  let width = $state(0);
  let height = $state(0);
  let tip = $state(null);

  // Value domain: always includes 0; stacked bars add up positives and negatives apart.
  const domain = $derived.by(() => {
    let lo = 0;
    let hi = 0;
    for (const l of labels) {
      if (stacked) {
        let pos = 0;
        let neg = 0;
        for (const s of series) {
          const v = val(s, l) ?? 0;
          if (v >= 0) pos += v;
          else neg += v;
        }
        hi = Math.max(hi, pos);
        lo = Math.min(lo, neg);
      } else {
        for (const s of series) {
          const v = val(s, l);
          if (v === undefined) continue;
          hi = Math.max(hi, v);
          lo = Math.min(lo, v);
        }
      }
    }
    if (p.min !== null && p.min !== undefined && p.min !== '') lo = Math.min(lo, Number(p.min));
    if (p.max !== null && p.max !== undefined && p.max !== '') hi = Math.max(hi, Number(p.max));
    if (lo === hi) hi = lo + 1;
    return [lo, hi];
  });

  // Plot box inside the SVG. The category axis gets room for its labels.
  const valueSpan = $derived(horizontal ? width : height);
  const ticks = $derived(niceTicks(domain[0], domain[1], Math.max(2, Math.floor(valueSpan / 70))));
  const lo = $derived(ticks[0]);
  const hi = $derived(ticks.at(-1));
  const longest = $derived(Math.max(0, ...labels.map((l) => l.length)));
  // Room for the value (or stacked total) printed after the longest horizontal bar.
  const valueWidth = $derived(
    Math.max(fmt(domain[1], p.decimals ?? 0).length, fmt(domain[0], p.decimals ?? 0).length) * 7 + 12,
  );
  const tickWidth = $derived(Math.max(...ticks.map((t) => fmt(t, 0).length)) * 7 + 10);
  const pad = $derived(
    horizontal
      ? { l: Math.min(width * 0.35, longest * 7 + 14), r: p.showValues === false ? 14 : valueWidth, t: 8, b: 22 }
      : { l: tickWidth, r: 8, t: p.showValues === false ? 8 : 20, b: 24 },
  );
  const plotW = $derived(Math.max(0, width - pad.l - pad.r));
  const plotH = $derived(Math.max(0, height - pad.t - pad.b));

  // value → position along the value axis (px from the plot's origin side)
  const pos = (v) => ((v - lo) / (hi - lo || 1)) * (horizontal ? plotW : plotH);
  const band = $derived((horizontal ? plotH : plotW) / Math.max(1, labels.length));
  const groupW = $derived(Math.min(band * 0.72, stacked || series.length === 1 ? 72 : 40 * series.length));
  const barW = $derived(stacked ? groupW : groupW / Math.max(1, series.length));

  // Every bar: { key, label, series, value, x, y, w, h, color } in SVG coordinates.
  const bars = $derived.by(() => {
    const out = [];
    labels.forEach((l, li) => {
      const start = li * band + (band - groupW) / 2;
      let up = 0;
      let down = 0;
      series.forEach((s, si) => {
        const v = val(s, l);
        if (v === undefined) return;
        let a; // value where the bar starts
        if (stacked) {
          a = v >= 0 ? up : down;
          if (v >= 0) up += v;
          else down += v;
        } else a = 0;
        const p0 = pos(a);
        const p1 = pos(a + v);
        const along = stacked ? start : start + si * barW;
        const lenStart = Math.min(p0, p1);
        const len = Math.max(Math.abs(p1 - p0), v === 0 ? 0 : 1);
        const thick = Math.max(1, barW - (stacked || series.length === 1 ? 0 : 2));
        out.push({
          key: `${s}\u0000${l}`,
          label: l,
          series: s,
          value: v,
          color: seriesColor(si),
          neg: v < 0,
          x: horizontal ? pad.l + lenStart : pad.l + along,
          y: horizontal ? pad.t + along : pad.t + plotH - lenStart - len,
          w: horizontal ? len : thick,
          h: horizontal ? thick : len,
        });
      });
    });
    return out;
  });

  // Totals above stacked bars.
  const totals = $derived(
    stacked && p.showValues !== false
      ? labels.map((l, li) => {
          const t = series.reduce((n, s) => n + (val(s, l) ?? 0), 0);
          const c = li * band + band / 2;
          const e = pos(Math.max(0, t));
          return {
            label: l,
            t,
            x: horizontal ? pad.l + e + 4 : pad.l + c,
            y: horizontal ? pad.t + c : pad.t + plotH - e - 5,
          };
        })
      : [],
  );
  const zero = $derived(pos(0));

  // Skip category labels that would overlap.
  const every = $derived(
    horizontal ? Math.ceil(16 / Math.max(1, band)) : Math.ceil((longest * 6.5 + 8) / Math.max(1, band)),
  );
  const clip = (s, px) => (s.length * 6.5 > px ? `${s.slice(0, Math.max(1, Math.floor(px / 6.5) - 1))}…` : s);

  function select(b) {
    emit(w.id, 'select', { label: b.label, series: b.series });
  }
  function showTip(b) {
    tip = { ...b, cx: b.x + b.w / 2, cy: b.y };
  }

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
      const { columns, rows: body } = build.categoricalCsv(w.state);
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
    {#if series.length > 1}
      <ul class="legend" aria-label={t('Series')}>
        {#each series as s, i (s)}
          <li><span class="dot" style:background={seriesColor(i)}></span>{s}</li>
        {/each}
      </ul>
    {/if}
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
  <div class="plot" bind:clientWidth={width} bind:clientHeight={height}>
    {#if !labels.length}
      <div class="h-full flex flex-col items-center justify-center gap-2 text-[13px] text-faint">
        <Icon name="chart-column" size={22} /><span>{t('No data yet')}</span>
      </div>
    {:else if width && height}
      <svg {width} {height} role="group" aria-label={p.label}>
        <!-- value axis: grid lines and ticks -->
        {#each ticks as t (t)}
          {@const at = pos(t)}
          {#if horizontal}
            <line class="grid" class:base={t === 0} x1={pad.l + at} x2={pad.l + at} y1={pad.t} y2={pad.t + plotH} />
            <text class="tick" x={pad.l + at} y={height - 6} text-anchor="middle">{fmt(t, 0)}</text>
          {:else}
            <line
              class="grid"
              class:base={t === 0}
              x1={pad.l}
              x2={pad.l + plotW}
              y1={pad.t + plotH - at}
              y2={pad.t + plotH - at}
            />
            <text class="tick" x={pad.l - 8} y={pad.t + plotH - at + 4} text-anchor="end">{fmt(t, 0)}</text>
          {/if}
        {/each}
        <!-- category axis -->
        {#each labels as l, i (l)}
          {#if i % every === 0}
            {#if horizontal}
              <text class="cat" x={pad.l - 8} y={pad.t + i * band + band / 2 + 4} text-anchor="end">
                <title>{l}</title>{clip(l, pad.l - 12)}
              </text>
            {:else}
              <text class="cat" x={pad.l + i * band + band / 2} y={height - 7} text-anchor="middle">
                <title>{l}</title>{clip(l, band * every - 4)}
              </text>
            {/if}
          {/if}
        {/each}
        <!-- bars -->
        {#each bars as b (b.key)}
          <rect
            class="bar"
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            rx={Math.min(3, b.w / 2, b.h / 2)}
            fill={b.color}
            tabindex="0"
            role="button"
            aria-label="{b.label}{series.length > 1 ? `, ${b.series}` : ''}: {show(b.value)}"
            onclick={() => select(b)}
            onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), select(b))}
            onpointerenter={() => showTip(b)}
            onpointerleave={() => (tip = null)}
            onfocus={() => showTip(b)}
            onblur={() => (tip = null)}
          />
          {#if p.showValues !== false && !stacked}
            {#if horizontal && b.h >= 12}
              <text
                class="val"
                x={b.neg ? b.x - 4 : b.x + b.w + 4}
                y={b.y + b.h / 2 + 4}
                text-anchor={b.neg ? 'end' : 'start'}
              >
                {fmt(b.value, p.decimals ?? 0)}
              </text>
            {:else if !horizontal && b.w >= 18}
              <text class="val" x={b.x + b.w / 2} y={b.neg ? b.y + b.h + 13 : b.y - 5} text-anchor="middle">
                {fmt(b.value, p.decimals ?? 0)}
              </text>
            {/if}
          {:else if p.showValues !== false && stacked && (horizontal ? b.w >= 28 : b.h >= 16) && (horizontal ? b.h : b.w) >= 22}
            <text class="val in" x={b.x + b.w / 2} y={b.y + b.h / 2 + 4} text-anchor="middle">
              {fmt(b.value, p.decimals ?? 0)}
            </text>
          {/if}
        {/each}
        {#each totals as t (t.label)}
          <text class="val total" x={t.x} y={horizontal ? t.y + 4 : t.y} text-anchor={horizontal ? 'start' : 'middle'}>
            {fmt(t.t, p.decimals ?? 0)}
          </text>
        {/each}
        {#if zero > 0}
          {#if horizontal}
            <line class="axis" x1={pad.l + zero} x2={pad.l + zero} y1={pad.t} y2={pad.t + plotH} />
          {:else}
            <line class="axis" x1={pad.l} x2={pad.l + plotW} y1={pad.t + plotH - zero} y2={pad.t + plotH - zero} />
          {/if}
        {/if}
      </svg>
      {#if tip}
        <div
          class="tip"
          style:left="{Math.min(Math.max(tip.cx, 60), width - 60)}px"
          style:top="{Math.max(tip.cy, 30)}px"
          role="presentation"
        >
          <span class="dot" style:background={tip.color}></span>
          <span>{tip.label}{series.length > 1 ? ` · ${tip.series}` : ''}</span>
          <b>{show(tip.value)}</b>
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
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
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 12px;
    color: var(--muted);
  }
  .legend li {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .dot {
    display: inline-block;
    flex-shrink: 0;
    width: 9px;
    height: 9px;
    border-radius: var(--r-3);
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
  .plot {
    position: relative;
    flex: 1;
    min-height: 0;
    margin: 0 8px 6px 4px;
  }
  svg {
    position: absolute;
    inset: 0;
    overflow: visible;
  }
  .grid {
    stroke: var(--line);
    stroke-dasharray: 2 3;
  }
  .grid.base {
    stroke-dasharray: none;
  }
  .axis {
    stroke: var(--line-strong);
  }
  text {
    font-family: inherit;
    font-variant-numeric: tabular-nums;
  }
  .tick {
    fill: var(--faint);
    font-size: 11px;
  }
  .cat {
    fill: var(--muted);
    font-size: 11.5px;
  }
  .val {
    fill: var(--muted);
    font-size: 11px;
    font-weight: 600;
    pointer-events: none;
  }
  .val.in {
    fill: var(--bg);
    opacity: 0.85;
  }
  .val.total {
    fill: var(--fg);
  }
  .bar {
    cursor: pointer;
    transition:
      x 0.35s ease-out,
      y 0.35s ease-out,
      width 0.35s ease-out,
      height 0.35s ease-out,
      opacity 0.15s;
  }
  .bar:hover {
    opacity: 0.85;
  }
  .bar:focus {
    outline: none;
  }
  .bar:focus-visible {
    stroke: var(--fg);
    stroke-width: 2;
  }
  .tip {
    position: absolute;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 9px;
    border-radius: var(--r-8);
    border: 1px solid var(--line-strong);
    background: var(--surface);
    box-shadow: var(--shadow);
    font-size: 12px;
    color: var(--muted);
    white-space: nowrap;
    transform: translate(-50%, calc(-100% - 8px));
    pointer-events: none;
  }
  .tip b {
    color: var(--fg);
    font-variant-numeric: tabular-nums;
  }
</style>
