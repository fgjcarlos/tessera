<script>
  import { untrack } from 'svelte';
  import { subscribe, emit } from '../lib/store.svelte.js';
  import { resolve } from '../lib/status.js';
  import Icon from '../lib/Icon.svelte';
  import { t, locale } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);

  // [[ts, series, state], ...] by timestamp, kept outside the reactive tree like the chart's points; `rev` says it changed
  let pts = [];
  let rev = $state(0);
  $effect(() =>
    subscribe(w.id, (list) => {
      pts = list;
      untrack(() => rev++); // subscribe() calls back synchronously inside this effect: `rev++` reads, and would make it depend on its own write
    }),
  );

  // the trailing window ends now; a second is finer than a band can show
  let now = $state(Date.now());
  $effect(() => {
    const t = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(t);
  });

  // the status widget's colours; the second one is the text on it
  const palette = {
    neutral: ['var(--muted)', 'var(--bg)'],
    accent: ['var(--accent)', 'var(--accent-fg)'],
    success: ['var(--ok)', 'var(--ok-fg)'],
    warning: ['var(--warn)', 'var(--warn-fg)'],
    danger: ['var(--alarm)', 'var(--alarm-fg)'],
  };

  const win = $derived(Math.max(60, Number(p.window) || 28800) * 1000);
  const clock = $derived(
    new Intl.DateTimeFormat(locale(), {
      hour: '2-digit',
      minute: '2-digit',
      ...(win > 72e6 ? { month: 'short', day: 'numeric' } : {}), // more than a shift: the times carry the date
    }),
  );
  const dur = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    const m = Math.floor((s % 3600) / 60);
    return s >= 3600 ? `${Math.floor(s / 3600)} h ${String(m).padStart(2, '0')} min` : s >= 60 ? `${m} min` : `${s} s`;
  };
  const winLabel = $derived(win % 3600000 ? dur(win) : `${win / 3600000} h`);

  // One row per series. A band runs from a change to the next one of its series (the last one to now);
  // `a`..`b` is the part inside the window.
  const rows = $derived.by(() => {
    void rev;
    const t0 = now - win;
    const by = new Map();
    for (const [at, name, st] of pts) {
      if (!by.has(name)) by.set(name, []);
      by.get(name).push([at, st]);
    }
    return [...by].map(([name, ch]) => ({
      name,
      bands: ch.flatMap(([from, st], i) => {
        const to = ch[i + 1]?.[0] ?? null;
        const end = to ?? now;
        if (end <= t0 || from >= now || end <= from) return [];
        return [{ from, to, a: Math.max(from, t0), b: Math.min(end, now), s: resolve(st, p.states) }];
      }),
    }));
  });

  // total time per state in the window, over every row
  const totals = $derived.by(() => {
    const m = new Map();
    for (const r of rows)
      for (const b of r.bands) {
        const e = m.get(b.s.value) ?? { s: b.s, ms: 0 };
        e.ms += b.b - b.a;
        m.set(b.s.value, e);
      }
    return [...m.values()];
  });

  const colors = (s) => (s.unknown ? null : (palette[s.color] ?? palette.neutral));
  const text = (r, b) =>
    `${r.name}: ${b.s.label}, ${clock.format(b.from)} – ${b.to ? clock.format(b.to) : t('now')}, ${dur((b.to ?? now) - b.from)}`;

  // what the readout shows: the band under the pointer or focus, else the one tapped last
  let hover = $state(null);
  let pinned = $state(null);
  const shown = $derived.by(() => {
    const k = hover ?? pinned;
    if (!k) return '';
    for (const r of rows) for (const b of r.bands) if (r.name === k[0] && b.from === k[1]) return text(r, b);
    return '';
  });

  function select(r, b) {
    pinned = [r.name, b.from];
    emit(w.id, 'select', { series: r.name, from: b.from });
  }

  // one tab stop per row (its latest band); the arrows move along it
  let rove = $state({});
  function keys(e, r, i) {
    const to = i + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0);
    if (to === i || !r.bands[to]) return;
    e.preventDefault();
    rove[r.name] = r.bands[to].from;
    e.currentTarget.parentElement.children[to].focus();
  }
</script>

<div class="tile flex h-full flex-col overflow-hidden">
  <header>
    <span class="title" data-inline="label">{p.label}</span>
  </header>
  {#if !rows.length}
    <div class="flex flex-1 flex-col items-center justify-center gap-2 text-[13px] text-faint">
      <Icon name="align-left" size={22} /><span>{t('No data yet')}</span>
    </div>
  {:else}
    <div class="rows" role="group" aria-label={p.label}>
      {#each rows as r (r.name)}
        {@const cur = r.bands.find((b) => b.from === rove[r.name]) ?? r.bands.at(-1)}
        <div class="row">
          <span class="name" title={r.name}>{r.name}</span>
          <div class="track" role="group" aria-label={r.name}>
            {#each r.bands as b, i (b.from)}
              {@const c = colors(b.s)}
              <button
                type="button"
                class="band"
                class:unknown={!c}
                style:left="{((b.a - (now - win)) / win) * 100}%"
                style:width="{((b.b - b.a) / win) * 100}%"
                style:--c={c?.[0]}
                style:--cf={c?.[1]}
                tabindex={cur?.from === b.from ? 0 : -1}
                aria-label={text(r, b) + (b.s.unknown ? ` (${t('unknown state')})` : '')}
                onclick={() => select(r, b)}
                onkeydown={(e) => keys(e, r, i)}
                onpointerenter={() => (hover = [r.name, b.from])}
                onpointerleave={() => (hover = null)}
                onfocus={() => (hover = [r.name, b.from])}
                onblur={() => (hover = null)}
              >
                <span>{b.s.empty ? t('No data') : b.s.label}</span>
              </button>
            {/each}
          </div>
        </div>
      {/each}
      <div class="axis" aria-hidden="true"><span>−{winLabel}</span><span>{t('now')}</span></div>
    </div>
    <div class="readout" aria-hidden="true">{shown}</div>
    <ul class="legend" aria-label={t('Time per state')}>
      {#each totals as e (e.s.value)}
        {@const c = colors(e.s)}
        <li>
          <span class="dot" class:unknown={!c} style:--c={c?.[0]}></span>{e.s.label}
          <b>{dur(e.ms)}</b>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  header {
    display: flex;
    align-items: center;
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
  .rows {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 6px;
    min-height: 0;
    padding: 4px calc(16px * var(--pad-k)) 0;
    overflow: auto;
  }
  .row {
    display: flex;
    flex: 1 0 28px;
    align-items: stretch;
    gap: 10px;
    max-height: 44px;
  }
  .name {
    flex: 0 0 84px;
    align-self: center;
    overflow: hidden;
    font-size: 12px;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .track {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    border-radius: var(--r-8);
    background: var(--surface-2);
  }
  .band {
    position: absolute;
    top: 0;
    bottom: 0;
    min-width: 2px;
    overflow: hidden;
    padding: 0 6px;
    border-right: 1px solid var(--surface);
    background: var(--c);
    color: var(--cf);
    font-size: 11.5px;
    font-weight: 600;
    line-height: 1;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .band span {
    pointer-events: none;
  }
  .band.unknown {
    background: var(--surface-3);
    box-shadow: inset 0 0 0 1px var(--faint);
    color: var(--muted);
    font-style: italic;
  }
  .band:hover {
    filter: brightness(1.12);
  }
  .band:focus-visible {
    z-index: 1;
    outline: 2px solid var(--fg);
    outline-offset: -2px;
  }
  .axis {
    display: flex;
    justify-content: space-between;
    padding-left: 94px;
    font-size: 11px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  .readout {
    min-height: 18px;
    padding: 2px calc(16px * var(--pad-k));
    overflow: hidden;
    font-size: 12px;
    color: var(--fg);
    white-space: nowrap;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    margin: 0;
    padding: 0 calc(16px * var(--pad-k)) calc(10px * var(--pad-k));
    list-style: none;
    font-size: 12px;
    color: var(--muted);
  }
  .legend li {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .legend b {
    font-weight: 600;
    color: var(--fg);
    font-variant-numeric: tabular-nums;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: var(--r-3);
    background: var(--c);
  }
  .dot.unknown {
    background: var(--surface-3);
    box-shadow: inset 0 0 0 1px var(--faint);
  }
</style>
