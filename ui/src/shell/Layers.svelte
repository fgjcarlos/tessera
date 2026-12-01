<script>
  // Builder only (#107): the page as a tree (page → region → section → widgets, in reading order) in the palette's
  // "Layers" tab. A click selects on the canvas and the canvas selection shows here; each widget has a lock toggle and a
  // "hide in editor" toggle (a view of the builder session only, see `isEditorHidden`).
  import { tick, untrack } from 'svelte';
  import Icon from '../lib/Icon.svelte';
  import { CATALOG } from '../lib/catalog.js';
  import { regionFor } from '../lib/regions.js';
  import {
    layout,
    geom,
    pageGeom,
    pageWidgets,
    select,
    isLocked,
    ownLocked,
    lockable,
    setLocked,
    isEditorHidden,
    toggleHidden,
  } from '../lib/layout.svelte.js';
  import { buildTree, filterTree, flatten, ancestorsOf, navigate } from '../lib/layers.js';

  let { page, visible = true } = $props();
  let query = $state('');
  let closed = $state({}); // node key -> true: its children are not listed
  let active = $state(null); // the row that is in the tab order (roving tabindex)
  let treeEl = $state();
  let search = $state();

  const tpl = $derived(page ? pageGeom(page).layout : 'grid');
  const items = $derived(
    page
      ? pageWidgets(page.id).map((w) => {
          const g = geom(w);
          return {
            id: w.id,
            type: w.type,
            label: w.props.label || w.type,
            region: regionFor(g.region, tpl),
            col: g.col,
            row: g.row,
            w: g.width,
            h: g.height,
            order: g.order,
          };
        })
      : [],
  );
  const tree = $derived(page ? buildTree(page, items, tpl) : null);
  const searching = $derived(query.trim() !== ''); // a search shows every match: nothing is collapsed
  const rows = $derived(tree ? flatten(filterTree(tree, query), (k) => searching || !closed[k]) : []);
  const focusKey = $derived(rows.some((r) => r.node.key === active) ? active : rows[0]?.node.key);

  const setOpen = (key, open) => (closed = { ...closed, [key]: !open });
  const iconOf = (n) =>
    n.kind === 'page'
      ? page.icon || 'layout-grid'
      : n.kind === 'region'
        ? 'square-dashed'
        : n.kind === 'section'
          ? 'frame'
          : CATALOG[n.type]?.icon;

  /** Click or Enter on a row: a widget is selected on the canvas (shift/ctrl adds to the selection), a group opens or closes. */
  function activate(r, additive) {
    active = r.node.key;
    if (r.node.id !== undefined) select(r.node.id, additive);
    else if (r.open !== null) setOpen(r.node.key, !r.open);
  }

  const focusRow = (key) => tick().then(() => treeEl?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus());

  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.target.closest?.('[role="treeitem"]')?.dataset.key;
    const r = rows.find((x) => x.node.key === key);
    if (!r) return;
    if (e.key === 'Enter' || e.key === ' ') {
      if (e.target.closest('button')) return; // the toggle's own key
      e.preventDefault();
      e.stopPropagation(); // not the page's Enter (edit in place)
      return activate(r, e.shiftKey);
    }
    const go = navigate(rows, key, e.key);
    if (!go) return;
    e.preventDefault();
    e.stopPropagation(); // the arrows move the focus here, not the selected widget on the canvas
    if (go.open !== undefined) setOpen(key, go.open);
    active = go.focus;
    focusRow(go.focus);
  }

  // The canvas selection shows here: its row is opened if need be, scrolled into view and the one in the tab order.
  $effect(() => {
    const id = layout.selected.at(-1);
    if (!visible || !id || !tree) return;
    untrack(() => {
      const up = ancestorsOf(tree, id);
      if (!up.length) return; // not on this page
      if (up.some((k) => closed[k])) closed = { ...closed, ...Object.fromEntries(up.map((k) => [k, false])) };
      active = id;
    });
    tick().then(() => treeEl?.querySelector(`[data-key="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }));
  });
</script>

<label class="search">
  <Icon name="search" size={15} />
  <input
    type="search"
    bind:this={search}
    placeholder="Search layers…"
    bind:value={query}
    onkeydown={(e) => {
      if (e.key === 'Escape' && query) (e.stopPropagation(), (query = ''));
      else if (e.key === 'ArrowDown' && focusKey) (e.preventDefault(), focusRow(focusKey));
    }}
    aria-label="Search layers"
  />
</label>

<div class="scroll">
  {#if page && items.length}
    <div class="tree" role="tree" aria-label="Layers of {page.title}" aria-multiselectable="true" bind:this={treeEl}>
      {#each rows as r (r.node.key)}
        {@const n = r.node}
        {@const widget = n.id !== undefined}
        {@const hid = widget && isEditorHidden(n.id)}
        {@const own = widget && ownLocked(n.id)}
        {@const derived = widget && !own && isLocked(n.id)}
        {@const here = n.key === focusKey}
        <div
          class="row {n.kind}"
          class:sel={widget && layout.selected.includes(n.id)}
          class:off={hid}
          role="treeitem"
          aria-label={n.label}
          aria-level={r.level}
          aria-expanded={r.open ?? undefined}
          aria-selected={widget ? layout.selected.includes(n.id) : undefined}
          tabindex={here ? 0 : -1}
          data-key={n.key}
          style:padding-left="{(r.level - 1) * 14 + 4}px"
          onclick={(e) => activate(r, e.shiftKey || e.ctrlKey || e.metaKey)}
          onkeydown={onKey}
          onfocusin={() => (active = n.key)}
        >
          {#if r.open !== null}
            <button
              class="chev"
              tabindex="-1"
              aria-label="{r.open ? 'Collapse' : 'Expand'} {n.label}"
              onclick={(e) => (e.stopPropagation(), setOpen(n.key, !r.open))}
            >
              <Icon name="chevron-right" size={13} class="c {r.open ? 'open' : ''}" />
            </button>
          {:else}
            <span class="chev"></span>
          {/if}
          <span class="ico"><Icon name={iconOf(n)} size={15} /></span>
          <span class="label">{n.label}</span>
          {#if widget}
            <span class="tools">
              <button
                class="tog"
                class:on={hid}
                tabindex={here ? 0 : -1}
                aria-pressed={hid}
                aria-label="Hide {n.label}"
                title={hid ? 'Hidden in the editor: click to show it' : 'Hide in the editor (this session only)'}
                onclick={(e) => (e.stopPropagation(), toggleHidden(n.id))}
              >
                <Icon name={hid ? 'eye-off' : 'eye'} size={14} />
              </button>
              <button
                class="tog"
                class:on={own || derived}
                class:inherited={derived}
                tabindex={here ? 0 : -1}
                aria-pressed={own}
                aria-label="Lock {n.label}"
                disabled={!lockable(n.id)}
                title={!lockable(n.id)
                  ? 'This widget type can’t be locked'
                  : derived
                    ? 'Locked by its section'
                    : own
                      ? 'Locked: click to unlock'
                      : 'Lock position and size'}
                onclick={(e) => (e.stopPropagation(), setLocked([n.id], !own))}
              >
                <Icon name={own || derived ? 'lock' : 'lock-open'} size={14} />
              </button>
            </span>
          {/if}
        </div>
      {/each}
      {#if searching && rows.length === 1}
        <p class="empty">No layers match “{query}”.</p>
      {/if}
    </div>
  {:else}
    <p class="empty">No widgets on this page yet.</p>
  {/if}
</div>

<p class="foot">
  Click to select, <b>Shift</b> adds. Arrows move, <b>Enter</b> selects. Hiding is only for this builder session.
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
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    margin: 0 -4px;
    padding: 0 4px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 30px;
    padding-right: 2px;
    border-radius: 8px;
    font-size: 12.5px;
    color: var(--fg);
    cursor: pointer;
    user-select: none;
  }
  .row:hover {
    background: var(--surface-2);
  }
  .row.sel {
    background: var(--accent-soft);
  }
  .row:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .row.page,
  .row.region {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .row.page {
    color: var(--muted);
  }
  .chev {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 18px;
    height: 22px;
    color: var(--faint);
  }
  .chev :global(.c) {
    transition: transform 0.15s;
  }
  .chev :global(.c.open) {
    transform: rotate(90deg);
  }
  .ico {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 18px;
    color: var(--accent);
  }
  .row.page .ico,
  .row.region .ico {
    color: var(--faint);
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row.off .label,
  .row.off .ico {
    opacity: 0.45;
    text-decoration: line-through;
  }
  .tools {
    display: flex;
    flex-shrink: 0;
    gap: 1px;
  }
  .tog {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 6px;
    color: var(--faint);
    opacity: 0;
  }
  /* the state shows always; the way to change it, on hover and focus */
  .row:hover .tog,
  .row:focus-within .tog,
  .row.sel .tog,
  .tog.on {
    opacity: 1;
  }
  .tog:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .tog.on {
    color: var(--accent);
  }
  .tog.inherited {
    color: var(--muted);
  }
  .row .tog:disabled {
    cursor: not-allowed;
    opacity: 0.3;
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
