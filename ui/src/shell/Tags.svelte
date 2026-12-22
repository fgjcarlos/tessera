<script>
  // Builder only (#158): the known tags in the palette's "Tags" tab (search, live value, quality, type). Drag one onto
  // the page to make the widget that suits its type already bound to it: the same createWidget / pendingDrag path as a
  // drop from the Widgets tab, so it is one undoable editor change after Apply. The list is asked of the editor
  // (tags-request.js) while the tab shows, once now and then every POLL ms; the dashboard's socket is not used.
  import Icon from '../lib/Icon.svelte';
  import { fetchTags } from '../builder/tags-request.js';
  import { widgetFor, tagProps, showValue } from '../lib/tags.js';
  import { CATALOG } from '../lib/catalog.js';
  import { layout, addWidget, createWidget } from '../lib/layout.svelte.js';

  let { page, visible = true } = $props();
  const POLL = 2000;
  let query = $state('');
  let found = $state({ total: 0, tags: [] });
  let loaded = $state(false);
  let error = $state('');

  $effect(() => {
    if (!visible) return;
    const q = query.trim(); // a new search starts a new poll
    let alive = true;
    let busy = false; // a slow editor is not asked again before it answered
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await fetchTags(q);
        if (alive) {
          found = r;
          error = '';
          loaded = true;
        }
      } catch (err) {
        if (alive) error = err.message;
      } finally {
        busy = false;
      }
    };
    load();
    const timer = setInterval(load, POLL);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  });

  const usable = (t) => !layout.types || layout.types.includes(widgetFor(t.type));

  function start(ev, t) {
    if (ev.button !== 0 || !page || !usable(t)) return;
    ev.preventDefault();
    const id = createWidget(widgetFor(t.type), page.id, tagProps(t.name));
    layout.pendingDrag = { id, x: ev.clientX, y: ev.clientY };
  }
</script>

<label class="search">
  <Icon name="search" size={15} />
  <input
    type="search"
    placeholder="Search tags…"
    bind:value={query}
    onkeydown={(ev) => ev.code === 'Escape' && (query = '')}
    aria-label="Search tags"
  />
</label>

<div class="list">
  {#if error}
    <p class="empty" role="alert">{error}</p>
  {:else}
    {#if !loaded}
      <p class="empty">Loading tags…</p>
    {:else if !found.tags.length}
      <p class="empty">
        {query.trim()
          ? `No tags match “${query.trim()}”.`
          : 'No tags yet. They appear when a tessera-tags node receives values.'}
      </p>
    {/if}
    <ul aria-label="Known tags">
      {#each found.tags as t (t.name)}
        {@const kind = widgetFor(t.type)}
        <li>
          <button
            class="item"
            onpointerdown={(ev) => start(ev, t)}
            onclick={(ev) => ev.detail === 0 && addWidget(widgetFor(t.type), page.id, tagProps(t.name))}
            disabled={!page || !usable(t)}
            aria-label="Add tag {t.name}"
            title={usable(t)
              ? `Drag onto the page to add a ${CATALOG[kind].label} bound to ${t.name}, or press Enter`
              : `${CATALOG[kind].label} is disabled in Node-RED (Manage palette)`}
          >
            <span class="name">
              <span class="tag">{t.name}</span>
              <span class="value">{showValue(t.value)}</span>
            </span>
            <span class="meta">
              <span class="dot {t.quality}" aria-hidden="true"></span>{t.quality}{t.type ? ` · ${t.type}` : ''} → {CATALOG[
                kind
              ].label}
            </span>
          </button>
        </li>
      {/each}
    </ul>
    {#if found.total > found.tags.length}
      <p class="empty">Showing {found.tags.length} of {found.total}: search to narrow them down.</p>
    {/if}
  {/if}
</div>

<p class="foot">
  Drag a tag onto the page: a <b>Status</b> LED for a boolean, a <b>Stat</b> for a number, <b>Text</b> for the rest.
</p>

<style>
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
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    margin: 0 -4px;
    padding: 0 4px;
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
    flex-direction: column;
    gap: 2px;
    width: 100%;
    padding: 8px 10px;
    border-radius: 11px;
    border: 1px solid var(--line);
    background: var(--surface-2);
    text-align: left;
    cursor: grab;
    touch-action: none;
  }
  .item:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: color-mix(in srgb, var(--accent) 6%, var(--surface-2));
  }
  .item:disabled {
    cursor: not-allowed;
    opacity: 0.5;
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
  .tag {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .value {
    flex-shrink: 0;
    max-width: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    font-weight: 500;
    color: var(--accent);
    font-variant-numeric: tabular-nums;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--faint);
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--faint);
  }
  .dot.good {
    background: var(--ok);
  }
  .dot.bad {
    background: var(--alarm);
  }
  .dot.uncertain,
  .dot.stale {
    background: var(--warn);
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
</style>
