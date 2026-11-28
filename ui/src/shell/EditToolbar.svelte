<script>
  import Icon from '../lib/Icon.svelte';
  import { layout, changeCount, undo, revert, apply, pageGeom, changePage } from '../lib/layout.svelte.js';
  import { TEMPLATES, REGIONS } from '../lib/regions.js';

  let { page } = $props();
  const count = $derived(changeCount());
  const pg = $derived(page ? pageGeom(page) : null);
  let picker = $state(false);

  /** Schematic of a template: one rect per region, laid out like the page grid. */
  function thumb(id) {
    const rows = TEMPLATES[id].rows;
    const cols = rows.reduce((a, r) => Math.max(a, r.length), 0);
    const W = 48;
    const H = 32;
    const g = 3;
    const widths = (row) => {
      if (id === 'two-columns') return [0.5, 0.5];
      const units = row.map((r) => (REGIONS[r].kind === 'stack' ? 1 : 2.6));
      const sum = units.reduce((a, b) => a + b, 0);
      return units.map((u) => u / sum);
    };
    const rects = [];
    const rowH = rows.map((r) => (r.every((x) => x === 'band') ? 0.28 : 1));
    const totalH = rowH.reduce((a, b) => a + b, 0);
    let y = 0;
    rows.forEach((row, ri) => {
      const h = (H - g * (rows.length - 1)) * (rowH[ri] / totalH);
      const uniq = row.filter((r, i) => row.indexOf(r) === i);
      const ws = uniq.length === row.length ? widths(row) : [1];
      let x = 0;
      uniq.forEach((r, ci) => {
        const w = (W - g * (uniq.length - 1)) * ws[ci];
        rects.push({ x, y, w, h, main: r === 'main' || r === 'col2' });
        x += w + g;
      });
      y += h + g;
    });
    void cols;
    return rects;
  }

  function choose(id) {
    if (page && pg.layout !== id) changePage(page.id, { layout: id });
    picker = false;
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (picker = false)} />

<div class="toolbar-wrap" role="toolbar" aria-label="Layout editor">
  {#if picker && pg}
    <div class="picker" role="dialog" aria-label="Page layout">
      <div class="grid">
        {#each Object.entries(TEMPLATES) as [id, t] (id)}
          <button class="tpl" class:current={pg.layout === id} onclick={() => choose(id)}>
            <svg viewBox="0 0 48 32" width="64" height="43" aria-hidden="true">
              {#each thumb(id) as r, i (i)}
                <rect x={r.x} y={r.y} width={r.w} height={r.h} rx="2.5" class:main={r.main} />
              {/each}
            </svg>
            <span>{t.label}</span>
          </button>
        {/each}
      </div>
      <div class="toggles">
        <label class="toggle">
          <input
            type="checkbox"
            checked={pg.fit}
            onchange={(e) => changePage(page.id, { fit: e.currentTarget.checked })}
          />
          <span><b>Fit to screen</b> · no scrolling, rows share the height</span>
        </label>
        <label class="toggle">
          <input
            type="checkbox"
            checked={pg.fullWidth}
            onchange={(e) => changePage(page.id, { fullWidth: e.currentTarget.checked })}
          />
          <span><b>Full width</b> · use the whole screen</span>
        </label>
      </div>
    </div>
  {/if}

  {#if layout.notice}
    <div class="notice"><Icon name="check" size={15} /> {layout.notice}</div>
  {:else if !layout.linked}
    <div class="notice warn">
      <Icon name="unlink" size={15} /> Preview only. Open it from the <b>Tessera</b> tab in the Node-RED editor to save changes.
    </div>
  {/if}

  <div class="toolbar">
    <span class="title">
      <span class="dot"></span>
      <span class="page">{page?.title ?? ''}</span>
    </span>

    <button class="tb text" class:open={picker} onclick={() => (picker = !picker)} title="Page layout" disabled={!pg}>
      {#if pg}
        <svg viewBox="0 0 48 32" width="27" height="18" aria-hidden="true" class="mini">
          {#each thumb(pg.layout) as r, i (i)}
            <rect x={r.x} y={r.y} width={r.w} height={r.h} rx="3" class:main={r.main} />
          {/each}
        </svg>
        <span class="hidden md:inline">{TEMPLATES[pg.layout]?.label ?? 'Layout'}</span>
      {/if}
      <Icon name="chevron-up" size={14} class="chev" />
    </button>

    <span class="sep"></span>

    <button class="tb" onclick={undo} disabled={!layout.history.length} title="Undo (Ctrl+Z)">
      <Icon name="undo-2" size={16} />
    </button>
    <button class="tb" onclick={revert} disabled={!count} title="Revert unapplied changes">
      <Icon name="rotate-ccw" size={16} />
    </button>

    <span class="count" class:has={count}>
      {count ? `${count} change${count > 1 ? 's' : ''}` : 'No changes'}
    </span>

    <button class="tb text" onclick={() => apply(false)} disabled={!count || !layout.linked}>Apply</button>
    <button class="tb text primary" onclick={() => apply(true)} disabled={!count || !layout.linked}>
      <Icon name="rocket" size={15} /> Apply & deploy
    </button>
  </div>
</div>

<style>
  .toolbar-wrap {
    position: fixed;
    left: 50%;
    bottom: 20px;
    z-index: 40;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: max-content;
    max-width: calc(100vw - 24px);
  }
  .toolbar,
  .picker {
    border-radius: 14px;
    background: color-mix(in srgb, var(--surface) 92%, transparent);
    border: 1px solid var(--line-strong);
    box-shadow:
      0 20px 50px -12px rgb(0 0 0 / 0.5),
      0 0 0 1px rgb(0 0 0 / 0.05);
    backdrop-filter: blur(16px);
  }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px;
  }
  .picker {
    padding: 12px;
    width: min(560px, calc(100vw - 24px));
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    gap: 6px;
  }
  .tpl {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 10px 6px 8px;
    border-radius: 10px;
    border: 1px solid transparent;
    font-size: 12px;
    color: var(--muted);
    transition:
      background-color 0.15s,
      border-color 0.15s;
  }
  .tpl:hover {
    background: var(--surface-2);
    color: var(--fg);
  }
  .tpl.current {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--fg);
  }
  svg rect {
    fill: var(--surface-3);
    stroke: var(--line-strong);
    stroke-width: 1;
  }
  svg rect.main {
    fill: color-mix(in srgb, var(--accent) 22%, var(--surface-3));
    stroke: color-mix(in srgb, var(--accent) 55%, transparent);
  }
  .tpl.current svg rect.main {
    fill: color-mix(in srgb, var(--accent) 40%, var(--surface-3));
  }
  .toggles {
    display: grid;
    gap: 6px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }
  .toggle {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    border-radius: 8px;
    font-size: 12.5px;
    color: var(--muted);
    cursor: pointer;
  }
  .toggle:hover {
    background: var(--surface-2);
  }
  .toggle b {
    color: var(--fg);
    font-weight: 600;
  }
  .toggle input {
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
  }
  .title {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 6px;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .page {
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sep {
    width: 1px;
    height: 20px;
    margin: 0 4px;
    background: var(--line-strong);
  }
  .tb {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    min-width: 34px;
    padding: 0 8px;
    border-radius: 9px;
    font-size: 13px;
    font-weight: 550;
    color: var(--muted);
    transition:
      background-color 0.15s,
      color 0.15s;
  }
  .tb:hover:not(:disabled),
  .tb.open {
    background: var(--surface-3);
    color: var(--fg);
  }
  .tb:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .tb.text {
    padding: 0 12px;
    color: var(--fg);
  }
  .tb :global(.chev) {
    color: var(--faint);
    transition: transform 0.15s;
  }
  .tb.open :global(.chev) {
    transform: rotate(180deg);
  }
  .tb.primary {
    background: var(--accent);
    color: var(--accent-fg);
  }
  .tb.primary:hover:not(:disabled) {
    background: var(--accent);
    color: var(--accent-fg);
    filter: brightness(1.08);
  }
  .count {
    padding: 0 10px;
    font-size: 12px;
    color: var(--faint);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .count.has {
    color: var(--accent);
    font-weight: 600;
  }
  .notice {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    border-radius: 10px;
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    font-size: 12.5px;
    color: var(--fg);
    box-shadow: 0 10px 30px -10px rgb(0 0 0 / 0.4);
  }
  .notice.warn {
    color: var(--muted);
  }
  @media (max-width: 640px) {
    .count {
      display: none;
    }
  }
</style>
