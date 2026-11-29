<script>
  import Icon from '../lib/Icon.svelte';
  import { grouped } from '../lib/catalog.js';
  import { layout, createWidget } from '../lib/layout.svelte.js';

  let { page } = $props();
  let open = $state(true);
  let query = $state('');

  const WIDTH = 280;
  const sections = $derived(grouped(query));
  const total = $derived(sections.reduce((n, s) => n + s.items.length, 0));

  // Collapsed sections are a per-viewer preference.
  const KEY = 'tessera.palette.collapsed';
  let collapsed = $state(load());
  function load() {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '{}');
    } catch {
      return {};
    }
  }
  function toggle(id) {
    collapsed = { ...collapsed, [id]: !collapsed[id] };
    try {
      localStorage.setItem(KEY, JSON.stringify(collapsed));
    } catch {}
  }

  // Shift the dashboard so the palette never covers widgets (desktop only).
  $effect(() => {
    const root = document.documentElement;
    root.style.setProperty('--edit-left', open ? `${WIDTH}px` : '0px');
    return () => root.style.removeProperty('--edit-left');
  });

  function start(e, type) {
    if (e.button !== 0 || !page) return;
    e.preventDefault();
    const id = createWidget(type, page.id);
    layout.pendingDrag = { id, x: e.clientX, y: e.clientY };
  }
</script>

{#if open}
  <aside class="palette" style:width="{WIDTH}px" aria-label="Components">
    <header>
      <span>Components</span>
      <button class="icon-btn" onclick={() => (open = false)} title="Hide components" aria-label="Hide components">
        <Icon name="panel-left-close" size={16} />
      </button>
    </header>

    <label class="search">
      <Icon name="search" size={15} />
      <input
        type="search"
        placeholder="Search components…"
        bind:value={query}
        onkeydown={(e) => e.key === 'Escape' && (query = '')}
        aria-label="Search components"
      />
    </label>

    <div class="sections">
      {#each sections as s (s.id)}
        {@const shut = collapsed[s.id] && !query}
        <section>
          <button class="section-head" onclick={() => toggle(s.id)} aria-expanded={!shut}>
            <Icon name="chevron-right" size={14} class="chev {shut ? '' : 'open'}" />
            <span class="section-label">{s.label}</span>
            <span class="section-count">{s.items.length}</span>
          </button>
          {#if !shut}
            <ul>
              {#each s.items as c (c.type)}
                <li>
                  <button
                    class="item"
                    onpointerdown={(e) => start(e, c.type)}
                    disabled={!page}
                    aria-label="Add {c.label}"
                    title="Drag {c.label} onto the page"
                  >
                    <span class="ico"><Icon name={c.icon} size={18} /></span>
                    <span class="text">
                      <span class="name">{c.label}<span class="size">{c.size[0]}×{c.size[1]}</span></span>
                      <span class="desc">{c.description}</span>
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      {/each}
      {#if !total}
        <p class="empty">No components match “{query}”.</p>
      {/if}
    </div>

    <p class="foot">Drag onto the page. New widgets go to the <b>Tessera UI</b> flow, one group per page.</p>
  </aside>
{:else}
  <button class="reopen" onclick={() => (open = true)} title="Show components" aria-label="Show components">
    <Icon name="plus" size={18} />
  </button>
{/if}

<style>
  .palette {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 35;
    display: none;
    flex-direction: column;
    padding: 14px 12px 12px;
    border-right: 1px solid var(--line-strong);
    background: color-mix(in srgb, var(--surface) 96%, transparent);
    backdrop-filter: blur(16px);
  }
  @media (min-width: 1024px) {
    .palette {
      display: flex;
    }
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 4px;
    font-size: 13px;
    font-weight: 600;
  }
  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 10px 0 8px;
    padding: 0 10px;
    height: 34px;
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
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 13px;
  }
  .search input::placeholder {
    color: var(--faint);
  }
  .sections {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    margin: 0 -4px;
    padding: 0 4px;
  }
  .section-head {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 10px 4px 6px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .section-head:hover {
    color: var(--muted);
  }
  .section-head :global(.chev) {
    transition: transform 0.15s;
  }
  .section-head :global(.chev.open) {
    transform: rotate(90deg);
  }
  .section-label {
    flex: 1;
    text-align: left;
  }
  .section-count {
    min-width: 18px;
    padding: 0 5px;
    border-radius: 6px;
    background: var(--surface-3);
    font-size: 10.5px;
    letter-spacing: 0;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  ul {
    display: grid;
    gap: 6px;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    width: 100%;
    padding: 9px 10px 9px 9px;
    border-radius: 11px;
    border: 1px solid var(--line);
    background: var(--surface-2);
    text-align: left;
    cursor: grab;
    touch-action: none;
    transition:
      border-color 0.15s,
      background-color 0.15s,
      transform 0.1s;
  }
  .item:hover {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: color-mix(in srgb, var(--accent) 6%, var(--surface-2));
  }
  .item:active {
    cursor: grabbing;
    transform: scale(0.98);
  }
  .ico {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 34px;
    height: 34px;
    border-radius: 9px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .text {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    gap: 2px;
  }
  .name {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    color: var(--fg);
  }
  .size {
    flex-shrink: 0;
    font-size: 10.5px;
    font-weight: 500;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  /* descriptions wrap (two lines max) instead of being cut */
  .desc {
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    font-size: 11.5px;
    line-height: 1.4;
    color: var(--muted);
  }
  .empty {
    padding: 16px 4px;
    font-size: 12.5px;
    color: var(--faint);
  }
  .foot {
    margin: 0 4px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
    font-size: 11.5px;
    line-height: 1.5;
    color: var(--faint);
  }
  .foot b {
    color: var(--muted);
  }
  .icon-btn {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    color: var(--muted);
  }
  .icon-btn:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .reopen {
    position: fixed;
    top: 72px;
    left: 12px;
    z-index: 35;
    display: none;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 12px;
    background: var(--accent);
    color: var(--accent-fg);
    box-shadow: 0 10px 30px -8px rgb(0 0 0 / 0.5);
  }
  @media (min-width: 1024px) {
    .reopen {
      display: grid;
    }
  }
</style>
