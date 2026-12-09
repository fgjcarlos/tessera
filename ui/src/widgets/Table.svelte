<script>
  import { emit, devtools } from '../lib/store.svelte.js';
  import { columnsFor, cell, display, badgeTone, view, tableCsv } from '../lib/table.js';
  import { layout } from '../lib/edit-state.svelte.js';
  import Icon from '../lib/Icon.svelte';

  let { w } = $props();
  const p = $derived(w.props);
  const rows = $derived(w.state?.rows ?? []);
  const ids = $derived(w.state?.ids ?? []);
  const cols = $derived(columnsFor(p.columns, rows));

  let query = $state('');
  let sort = $state(null);
  let dir = $state(1);
  let picked = $state(null);

  const shown = $derived(view(rows, cols, { query, sort, dir }));

  // Virtual scroll: only the rows in view (plus a margin) are in the DOM.
  const ROW = 38;
  const OVERSCAN = 8;
  let scrollTop = $state(0);
  let viewH = $state(400);
  // Clamped to the filtered length: the spacers must shrink with the list.
  const first = $derived(
    Math.max(0, Math.min(Math.floor(scrollTop / ROW) - OVERSCAN, shown.length - Math.ceil(viewH / ROW) - OVERSCAN)),
  );
  const last = $derived(Math.min(shown.length, Math.ceil((scrollTop + viewH) / ROW) + OVERSCAN));
  const slice = $derived(shown.slice(first, last));

  const template = $derived(cols.map((c) => (c.width ? `${c.width}px` : 'minmax(90px, 1fr)')).join(' ') || '1fr');
  const minWidth = $derived(cols.reduce((n, c) => n + (c.width || 90), 0));

  // A new search or sort starts from the top.
  let scroller = $state();
  $effect(() => {
    (void query, sort, dir);
    if (scroller) scroller.scrollTop = 0;
    scrollTop = 0;
  });

  function toggleSort(key) {
    if (sort !== key) {
      sort = key;
      dir = 1;
    } else if (dir === 1) dir = -1;
    else sort = null;
  }

  function select(i) {
    if (!p.clickable) return;
    picked = ids[i];
    emit(w.id, 'select', ids[i]);
  }

  // #250 (design note on #90): the CSV is built and saved in the browser — the helper is imported on click,
  // so it is its own chunk and never lands in the core or this widget's budget — and then the node is told
  // how many rows were written. The event is muted in a preview (devtools.mute) like every other emit.
  //
  // The import is the one step a reload can fix: the chunk is a separate file, so a flaky plant network or a
  // tablet still asking for the old hash after a server upgrade leaves it unfetched. The browser caches a
  // failed module load, so a second click cannot recover — say so, and offer the reload that can (#253
  // review). Any other error (building the rows, saving the file) is not helped by a reload (#251 review):
  // it is logged and the button offers a retry, without promising more. `busy` keeps a double-click from
  // exporting the same table twice.
  let busy = $state(false);
  let exportError = $state(null); // null | 'load' | 'build'

  async function exportCsv() {
    if (busy) return;
    busy = true;
    exportError = null;
    const csv = await import('../lib/csv-export.js').catch(() => null);
    if (!csv) {
      exportError = 'load';
      busy = false;
      return;
    }
    try {
      const { columns, rows: body } = tableCsv(p, rows, { query, sort, dir });
      csv.download(csv.filename(w), columns, body);
      emit(w.id, 'export', { count: body.length });
    } catch (e) {
      console.error('[tessera] CSV export failed', e);
      exportError = 'build';
    } finally {
      busy = false;
    }
  }

  const TONE = { ok: 'var(--ok)', warn: 'var(--warn)', alarm: 'var(--alarm)', neutral: 'var(--muted)' };
</script>

<div class="tile flex h-full flex-col overflow-hidden">
  <header class="flex items-center gap-2 px-(--pad) pt-(--pad-sm) pb-2.5">
    {#if p.icon}<Icon name={p.icon} size={15} class="shrink-0 text-muted" />{/if}
    <span class="truncate text-[13px] font-medium text-muted" data-inline="label">{p.label}</span>
    <span class="count">{shown.length === rows.length ? rows.length : `${shown.length} / ${rows.length}`}</span>
    <span class="flex-1"></span>
    {#if p.search !== false && rows.length}
      <label class="find">
        <Icon name="search" size={14} />
        <input bind:value={query} placeholder="Search…" aria-label="Search rows" />
        {#if query}
          <button onclick={() => (query = '')} aria-label="Clear search"><Icon name="x" size={13} /></button>
        {/if}
      </label>
    {/if}
    {#if exportError}
      <!-- #250: 'load' = the chunk could not be fetched (the browser caches that failure: reload); 'build' = the
           export itself failed (a reload would not help: try again) -->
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
    {:else if p.exportable !== false && !layout.active && !devtools.mute}
      <!-- #250: last in the header, 44 × 44 px hit area for gloved operators; data-fs keeps a kiosk click from
           consuming the fullscreen gesture (App.svelte) -->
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
  </header>

  {#if !rows.length}
    <div class="empty">
      <Icon name="table" size={22} />
      <span>{p.emptyText || 'No rows yet'}</span>
    </div>
  {:else}
    <div
      class="scroll"
      role="table"
      aria-label={p.label}
      aria-rowcount={shown.length + 1}
      bind:this={scroller}
      bind:clientHeight={viewH}
      onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
    >
      <div class="grid-in" style:min-width="{minWidth}px">
        <div class="row head" role="row" style:grid-template-columns={template}>
          {#each cols as c (c.key)}
            <div
              role="columnheader"
              class="th a-{c.align}"
              aria-sort={sort === c.key ? (dir === 1 ? 'ascending' : 'descending') : 'none'}
            >
              <button onclick={() => toggleSort(c.key)} title="Sort by {c.title}">
                <span class="truncate">{c.title}</span>
                <Icon
                  name={sort === c.key ? (dir === 1 ? 'arrow-up' : 'arrow-down') : 'arrow-up-down'}
                  size={12}
                  class="sort-ico {sort === c.key ? 'on' : ''}"
                />
              </button>
            </div>
          {/each}
        </div>
        <div style:height="{first * ROW}px" aria-hidden="true"></div>
        {#each slice as i, k (ids[i])}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <div
            class="row body"
            class:click={p.clickable}
            class:alt={(first + k) % 2 === 1}
            class:picked={picked === ids[i]}
            role="row"
            tabindex={p.clickable ? 0 : undefined}
            style:grid-template-columns={template}
            onclick={() => select(i)}
            onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), select(i))}
          >
            {#each cols as c (c.key)}
              {@const v = cell(rows[i], c.key)}
              {@const text = display(v, c)}
              <div role="cell" class="td a-{c.align}" class:num={c.format === 'number'} title={text}>
                {#if c.format === 'badge' && text}
                  <span class="badge" style:--b={TONE[badgeTone(v)]}>{text}</span>
                {:else}
                  <span class="truncate">{text}</span>
                {/if}
              </div>
            {/each}
          </div>
        {/each}
        <div style:height="{(shown.length - last) * ROW}px" aria-hidden="true"></div>
        {#if !shown.length}
          <div class="none">No rows match “{query}”.</div>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .count {
    flex-shrink: 0;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--surface-3);
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .find {
    display: flex;
    align-items: center;
    gap: 6px;
    width: min(220px, 45%);
    height: 30px;
    padding: 0 6px 0 9px;
    border-radius: var(--r-8);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--faint);
  }
  .find:focus-within {
    border-color: var(--accent);
  }
  .find input {
    flex: 1;
    width: 0;
    min-width: 0;
    border: 0;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .find input:focus {
    outline: none;
  }
  .find button {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: var(--r-5);
    color: var(--muted);
  }
  /* #250: a 44 × 44 px hit area with a ~30 × 30 visual (WCAG 2.5.8), for gloved fingers on a plant tablet */
  .csv-export-btn {
    position: relative;
    display: grid;
    flex-shrink: 0;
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
  /* the chunk failed to load: same hit area, alarm tone, click reloads */
  .csv-export-btn.failed {
    color: var(--alarm);
  }
  .csv-export-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -6px;
  }
  .scroll {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    /* scroll wide tables inside the tile instead of widening the cell (phones, narrow cells) */
    contain: inline-size;
    border-top: 1px solid var(--line);
  }
  .row {
    display: grid;
    align-items: center;
    height: 38px;
    padding: 0 8px;
  }
  .head {
    position: sticky;
    top: 0;
    z-index: 1;
    height: 34px;
    border-bottom: 1px solid var(--line-strong);
    background: var(--surface);
  }
  .th button {
    display: flex;
    align-items: center;
    gap: 5px;
    width: 100%;
    min-width: 0;
    height: 34px;
    padding: 0 8px;
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .th.a-right button {
    flex-direction: row-reverse;
  }
  .th.a-center button {
    justify-content: center;
  }
  .th button:hover {
    color: var(--fg);
  }
  .th :global(.sort-ico) {
    flex-shrink: 0;
    opacity: 0.35;
  }
  .th :global(.sort-ico.on) {
    opacity: 1;
    color: var(--accent);
  }
  .body {
    border-bottom: 1px solid var(--line);
    font-size: 13.5px;
  }
  .body.alt {
    background: color-mix(in srgb, var(--surface-2) 55%, transparent);
  }
  .body.click {
    cursor: pointer;
  }
  .body.click:hover {
    background: var(--surface-3);
  }
  .body:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .body.picked {
    background: var(--accent-soft);
    box-shadow: inset 2px 0 0 var(--accent);
  }
  .td {
    display: flex;
    min-width: 0;
    padding: 0 8px;
    overflow: hidden;
    white-space: nowrap;
  }
  .td.num {
    font-variant-numeric: tabular-nums;
  }
  .a-right {
    justify-content: flex-end;
    text-align: right;
  }
  .a-center {
    justify-content: center;
    text-align: center;
  }
  .badge {
    display: inline-block;
    max-width: 100%;
    overflow: hidden;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--b) 35%, transparent);
    background: color-mix(in srgb, var(--b) 13%, transparent);
    color: var(--b);
    font-size: 12px;
    font-weight: 600;
    text-overflow: ellipsis;
  }
  .empty,
  .none {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: var(--faint);
    font-size: 13px;
  }
  .empty {
    flex: 1;
    border-top: 1px solid var(--line);
  }
  .none {
    padding: 28px 0;
  }
</style>
