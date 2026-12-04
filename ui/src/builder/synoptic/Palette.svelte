<script module>
  // The Symbols section of the editor's left pane (#114 U3): search, category groups and thumbnails drawn from the real SVGs
  // (fetched when they scroll into view, once each). Builder chunk only. The logic is palette.js.
  import { iconConfig } from '../../lib/Icon.svelte';

  const base = () => iconConfig.base.replace(/icons\/$/, '');
  const thumbs = new Map(); // `<pack>/<name>` → Promise of its SVG text; a failed one is forgotten, to be tried again
  function thumb(id) {
    if (!thumbs.has(id))
      thumbs.set(
        id,
        fetch(`${base()}symbols/${id}.svg`)
          .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
          // the sample value of a symbol is not shown in a thumbnail
          .then((svg) => svg.replace(/(<text[^>]*data-part="value"[^>]*>)[^<]*/g, '$1'))
          .catch(() => (thumbs.delete(id), '')),
      );
    return thumbs.get(id);
  }
  // draws the SVG of `id` in the node when it first becomes visible
  function lazy(node, id) {
    const seen = new IntersectionObserver((hits) => {
      if (!hits.some((h) => h.isIntersecting)) return;
      seen.disconnect();
      thumb(id).then((svg) => (node.innerHTML = svg));
    });
    seen.observe(node);
    return { destroy: () => seen.disconnect() };
  }
  const title = (c) => c[0].toUpperCase() + c.slice(1);
</script>

<script>
  import { onMount } from 'svelte';
  import Icon from '../../lib/Icon.svelte';
  import { LIMITS } from '../../lib/synoptic-schema.js';
  import { MIME, parseIndex, search, groups } from './palette.js';

  // entries  $bindable: the symbols of the index (null until loaded), for the editor to look a dropped one up
  // full     the diagram holds the most items it may: nothing can be added
  // onadd    (entry): click or Enter on a thumbnail
  let { entries = $bindable(null), full = false, onadd } = $props();

  let query = $state('');
  let category = $state(''); // '' = all
  let error = $state('');

  // loaded once per editor open (the palette lives as long as the editor), again only by Retry
  function load() {
    error = '';
    fetch(`${base()}symbols/index.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json) => (entries = parseIndex(json)))
      .catch((e) => (error = `Couldn't load the symbols (${e.message}). Check the connection to Node-RED.`));
  }
  onMount(load);

  const found = $derived(search(entries ?? [], query));
  const cats = $derived(groups(entries ?? []).map((g) => g.category));
  const shown = $derived(groups(category ? found.filter((e) => e.category === category) : found));

  function dragstart(ev, entry) {
    ev.dataTransfer.setData(MIME, entry.id);
    ev.dataTransfer.effectAllowed = 'copy';
  }
  function keydown(ev) {
    if (ev.key === 'Escape' && query) {
      ev.stopPropagation(); // clears the search; the editor does not close
      query = '';
    }
  }
</script>

<div class="pal">
  <label class="search">
    <Icon name="search" size={15} />
    <input
      type="text"
      aria-label="Search symbols"
      placeholder="Search symbols"
      bind:value={query}
      onkeydown={keydown}
    />
  </label>

  {#if error}
    <p class="note" role="alert">{error}</p>
    <button class="chip" onclick={load}>Retry</button>
  {:else if !entries}
    <p class="note" role="status">Loading symbols…</p>
  {:else}
    {#if cats.length > 1}
      <div class="chips" role="group" aria-label="Categories">
        <button class="chip" class:on={!category} aria-pressed={!category} onclick={() => (category = '')}>All</button>
        {#each cats as c (c)}
          <button class="chip" class:on={category === c} aria-pressed={category === c} onclick={() => (category = c)}>
            {title(c)}
          </button>
        {/each}
      </div>
    {/if}
    {#if full}
      <p class="note warn" role="status">
        The diagram has {LIMITS.items} items, the limit. Delete some to add more symbols.
      </p>
    {/if}
    {#each shown as g (g.category)}
      <h4>{title(g.category)} <i>{g.entries.length}</i></h4>
      <div class="cards">
        {#each g.entries as e (e.id)}
          <button
            class="sc"
            draggable={!full}
            disabled={full}
            title="{e.label} · {e.id}"
            ondragstart={(ev) => dragstart(ev, e)}
            onclick={() => onadd?.(e)}
          >
            <span class="th" use:lazy={e.id}></span>
            <span class="lab">{e.label}</span>
            {#if e.pack !== 'core'}<span class="pack">{e.pack}</span>{/if}
          </button>
        {/each}
      </div>
    {:else}
      <p class="note">No symbol matches “{query}”.</p>
    {/each}
  {/if}
</div>

<style>
  .pal {
    padding: 8px 10px 12px;
  }
  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 2px 0 8px;
    padding: 0 10px;
    height: 32px;
    border-radius: 9px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--faint);
  }
  .search:focus-within {
    border-color: var(--accent);
    color: var(--accent);
  }
  .search input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    background: none;
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .search input:focus {
    outline: none;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 6px;
  }
  .chip {
    height: 24px;
    padding: 0 9px;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    font-size: 11.5px;
    font-weight: 550;
    color: var(--muted);
  }
  .chip:hover {
    color: var(--fg);
  }
  .chip.on {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--fg);
  }
  h4 {
    display: flex;
    gap: 6px;
    margin: 10px 4px 4px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--faint);
  }
  h4 i {
    margin-left: auto;
    font-style: normal;
    font-weight: 500;
    letter-spacing: 0;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  .sc {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    min-width: 0;
    padding: 8px 4px 6px;
    border-radius: 10px;
    border: 1px solid transparent;
    font-size: 11.5px;
    color: var(--muted);
    text-align: center;
    cursor: grab;
  }
  .sc:hover:not(:disabled) {
    background: var(--surface-2);
    color: var(--fg);
  }
  .sc:active:not(:disabled) {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .sc:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .sc:focus-visible,
  .chip:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .th {
    display: grid;
    place-items: center;
    width: 64px;
    height: 44px;
    color: var(--fg);
    pointer-events: none; /* the card is what is dragged */
  }
  .th :global(svg) {
    width: 100%;
    height: 100%;
  }
  /* a part-full level so a tank reads as one (as on the canvas) */
  .th :global([data-part='level']) {
    scale: 1 0.6;
    transform-box: fill-box;
    transform-origin: 50% 100%;
  }
  .lab {
    max-width: 100%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .pack {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--surface-3);
    font-size: 10px;
    color: var(--faint);
  }
  .note {
    margin: 0;
    padding: 8px 4px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--faint);
  }
  .note.warn {
    color: var(--fg);
    background: color-mix(in srgb, var(--alarm) 14%, var(--surface));
    border-radius: 8px;
    padding: 8px 10px;
  }
</style>
