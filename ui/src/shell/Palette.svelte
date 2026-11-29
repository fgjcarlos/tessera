<script>
  import Icon from '../lib/Icon.svelte';
  import { CATALOG } from '../lib/catalog.js';
  import { layout, createWidget } from '../lib/layout.svelte.js';

  let { page } = $props();
  let open = $state(true);

  // Shift the dashboard so the palette never covers widgets (desktop only).
  $effect(() => {
    const root = document.documentElement;
    root.style.setProperty('--edit-left', open ? '256px' : '0px');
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
  <aside class="palette" aria-label="Components">
    <header>
      <span>Components</span>
      <button class="icon-btn" onclick={() => (open = false)} title="Hide components" aria-label="Hide components">
        <Icon name="panel-left-close" size={16} />
      </button>
    </header>
    <p class="hint">Drag onto the page</p>
    <ul>
      {#each Object.entries(CATALOG) as [type, c] (type)}
        <li>
          <button
            class="item"
            onpointerdown={(e) => start(e, type)}
            disabled={!page}
            aria-label="Add {c.label}"
            title="Drag {c.label} onto the page"
          >
            <span class="ico"><Icon name={c.icon} size={18} /></span>
            <span class="text">
              <span class="name">{c.label} <span class="size">{c.size[0]}×{c.size[1]}</span></span>
              <span class="desc">{c.description}</span>
            </span>
            <span class="grip" aria-hidden="true"><Icon name="grip-vertical" size={14} /></span>
          </button>
        </li>
      {/each}
    </ul>
    <p class="foot">New widgets go to the <b>Tessera UI</b> flow, one group per page. Wire them in Node-RED.</p>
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
    width: 256px;
    padding: 14px 12px;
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
  .hint {
    margin: 2px 4px 12px;
    font-size: 12px;
    color: var(--faint);
  }
  ul {
    display: grid;
    gap: 6px;
    overflow-y: auto;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 8px;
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
    width: 36px;
    height: 36px;
    border-radius: 9px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .text {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--fg);
  }
  .size {
    font-size: 10.5px;
    font-weight: 500;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  .desc {
    overflow: hidden;
    font-size: 11.5px;
    color: var(--muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .grip {
    color: var(--faint);
  }
  .foot {
    margin: auto 4px 0;
    padding-top: 12px;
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
