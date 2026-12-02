<script>
  import Icon from '../lib/Icon.svelte';
  import {
    layout,
    pageWidgets,
    changePage,
    createPage,
    duplicatePage,
    movePage,
    deletePage,
  } from '../lib/layout.svelte.js';

  let { pages, page, onclose } = $props();
  let newTitle = $state('');
  let warn = $state('');

  const go = (p) => (location.hash = `#/${p.path}`);
  const count = (p) => pageWidgets(p.id).length;

  function add(e) {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const p = createPage(title);
    newTitle = '';
    go(p);
  }

  function copy(p) {
    const c = duplicatePage(p.id);
    if (c) go(c);
  }

  function rename(p, value) {
    const title = value.trim();
    if (title && title !== p.title) changePage(p.id, { title });
  }

  function remove(p) {
    if (!deletePage(p.id)) {
      warn = `“${p.title}” still has widgets. Move or delete them first.`;
      setTimeout(() => (warn = ''), 3500);
      return;
    }
    if (p.id === page?.id) {
      const next = pages.find((x) => x.id !== p.id);
      if (next) go(next);
    }
  }
</script>

<div class="panel" role="dialog" aria-label="Pages">
  <header>
    <span>Pages</span>
    <button class="icon-btn" onclick={onclose} aria-label="Close pages">
      <Icon name="x" size={15} />
    </button>
  </header>

  <ul>
    {#each pages as p, i (p.id)}
      {@const n = count(p)}
      <li class:current={p.id === page?.id}>
        <button class="go" onclick={() => go(p)} title="Open {p.title}" aria-label="Open {p.title}">
          <Icon name={p.icon || 'layout-grid'} size={15} />
        </button>
        <input
          class="title"
          value={p.title}
          aria-label="Page title"
          onchange={(e) => rename(p, e.currentTarget.value)}
          onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <span class="meta" title="{n} widget{n === 1 ? '' : 's'}">
          {n}{#if layout.createdPages[p.id] && !layout.createdPages[p.id].applied}<span class="new">new</span>{/if}
        </span>
        <button class="icon-btn" onclick={() => movePage(p.id, -1)} disabled={i === 0} aria-label="Move up">
          <Icon name="arrow-up" size={14} />
        </button>
        <button
          class="icon-btn"
          onclick={() => movePage(p.id, 1)}
          disabled={i === pages.length - 1}
          aria-label="Move down"
        >
          <Icon name="arrow-down" size={14} />
        </button>
        <button class="icon-btn" onclick={() => copy(p)} title="Duplicate page" aria-label="Duplicate {p.title}">
          <Icon name="copy" size={14} />
        </button>
        <button
          class="icon-btn danger"
          onclick={() => remove(p)}
          disabled={pages.length < 2}
          title={n ? 'Only empty pages can be deleted' : 'Delete page'}
          aria-label="Delete {p.title}"
        >
          <Icon name="trash-2" size={14} />
        </button>
      </li>
    {/each}
  </ul>

  {#if warn}<p class="warn">{warn}</p>{/if}

  <form onsubmit={add}>
    <input placeholder="New page title…" bind:value={newTitle} aria-label="New page title" />
    <button class="add" disabled={!newTitle.trim()}><Icon name="plus" size={15} /> Add</button>
  </form>
  <p class="hint">
    Drag a widget onto a page link in the navigation to move it there. Duplicate copies a page with its widgets, without
    wires.
  </p>
</div>

<style>
  .panel {
    width: min(420px, calc(100vw - 24px));
    padding: 12px;
    border-radius: 14px;
    border: 1px solid var(--line-strong);
    background: color-mix(in srgb, var(--surface) 96%, transparent);
    box-shadow: 0 20px 50px -12px rgb(0 0 0 / 0.5);
    backdrop-filter: blur(16px);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 2px 8px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  ul {
    display: grid;
    grid-template-columns: minmax(
      0,
      1fr
    ); /* rows shrink to the panel (the title gives way) instead of growing past it */
    gap: 4px;
    max-height: 300px;
    overflow-y: auto;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    border-radius: 10px;
    border: 1px solid transparent;
  }
  li:hover {
    background: var(--surface-2);
  }
  li.current {
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    background: var(--accent-soft);
  }
  .go {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    color: var(--accent);
  }
  .title {
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 13.5px;
    text-overflow: ellipsis;
  }
  .title:hover {
    border-color: var(--line);
  }
  .title:focus {
    outline: none;
    border-color: var(--accent);
    background: var(--surface);
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 22px;
    padding: 0 4px;
    font-size: 11.5px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  .new {
    padding: 0 5px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 9.5px;
    font-weight: 700;
    text-transform: uppercase;
  }
  .icon-btn {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    color: var(--muted);
  }
  .icon-btn:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .icon-btn.danger:hover:not(:disabled) {
    color: var(--alarm);
  }
  .icon-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
  .warn {
    margin: 8px 4px 0;
    font-size: 12px;
    color: var(--warn);
  }
  form {
    display: flex;
    gap: 6px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }
  form input {
    flex: 1;
    min-width: 0;
    height: 34px;
    padding: 0 10px;
    border-radius: 9px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 13px;
  }
  form input:focus {
    outline: none;
    border-color: var(--accent);
  }
  .add {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 34px;
    padding: 0 12px;
    border-radius: 9px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 13px;
    font-weight: 600;
  }
  .add:disabled {
    opacity: 0.4;
  }
  .hint {
    margin: 8px 4px 0;
    font-size: 11.5px;
    color: var(--faint);
  }
</style>
