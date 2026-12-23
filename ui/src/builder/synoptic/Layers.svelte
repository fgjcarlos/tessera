<script>
  // The Layers section of the editor's left pane (#114 U4): the items in z-order, top = drawn last. Click / Shift-click
  // select (the same selection as the canvas), drag a row to reorder, F2 or double-click renames the id. The rules are
  // layers.js; the draft changes through the editor (`onmove`, `onrename`), so each is one undo step. Builder chunk only.
  import { t } from '../../lib/i18n.js';
  import Icon from '../../lib/Icon.svelte';
  import { rows } from './layers.js';

  // items     the diagram's items (array order = z-order)
  // selected  $bindable list of the selected ids
  // onmove    (ids, targetId, above): rows dropped above/below another one
  // onrename  (from, to) → '' when renamed, else why it was refused
  let { items, selected = $bindable([]), onmove, onrename } = $props();

  const ICONS = {
    symbol: 'shapes',
    pipe: 'spline',
    text: 'type',
    value: 'gauge',
    command: 'square-mouse-pointer',
    image: 'image',
  };
  const list = $derived(rows(items));

  let dragging = $state(null); // the ids being dragged
  let over = $state(null); // { id, above }: where they would land
  let editing = $state(null); // the id being renamed
  let text = $state('');
  let problem = $state('');

  function pick(ev, id) {
    if (ev.shiftKey || ev.ctrlKey || ev.metaKey)
      selected = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
    else selected = [id];
  }
  function rowKey(ev, r) {
    if (ev.target !== ev.currentTarget) return; // keys typed in the rename field are its own
    const name = ev.key;
    if (name === 'Enter' || name === ' ') (ev.preventDefault(), pick(ev, r.id));
    else if (name === 'F2') (ev.preventDefault(), start(r.id));
    else if (name === 'ArrowDown' || name === 'ArrowUp') {
      ev.preventDefault();
      ev.currentTarget[name === 'ArrowDown' ? 'nextElementSibling' : 'previousElementSibling']?.focus();
    }
  }

  function start(id) {
    editing = id;
    text = id;
    problem = '';
  }
  function commit(id) {
    const to = text.trim();
    if (to === id) return ((editing = null), true);
    problem = onrename(id, to);
    if (!problem) editing = null;
    return !problem;
  }
  function fieldKey(ev, id) {
    ev.stopPropagation(); // Esc cancels the rename, it does not close the editor; Enter does not reach the canvas
    if (ev.key === 'Enter') (ev.preventDefault(), commit(id));
    else if (ev.key === 'Escape') editing = null;
  }
  const focusField = (node) => (node.focus(), node.select());

  function dragstart(ev, id) {
    dragging = selected.includes(id) ? [...selected] : [id];
    ev.dataTransfer.setData('application/x-tessera-layer', id);
    ev.dataTransfer.effectAllowed = 'move';
  }
  function dragover(ev, id) {
    if (!dragging) return;
    ev.preventDefault();
    const b = ev.currentTarget.getBoundingClientRect();
    over = { id, above: ev.clientY < b.top + b.height / 2 };
  }
  function drop(ev, id) {
    if (!dragging) return;
    ev.preventDefault();
    if (over) onmove(dragging, id, over.above);
    dragging = over = null;
  }
</script>

{#if !list.length}
  <p class="note">{t('No items yet. Add a symbol and it is listed here.')}</p>
{:else}
  <div class="layers" role="listbox" aria-multiselectable="true" aria-label={t('Layers')}>
    {#each list as r (r.id)}
      {@const on = selected.includes(r.id)}
      <div
        class="row"
        class:on
        class:up={over?.id === r.id && over.above}
        class:down={over?.id === r.id && !over.above}
        role="option"
        aria-selected={on}
        tabindex="0"
        data-layer={r.id}
        draggable={editing !== r.id}
        title={editing === r.id
          ? undefined
          : t('{name} · double-click or F2 to rename, drag to reorder', { name: r.id })}
        onclick={(ev) => pick(ev, r.id)}
        ondblclick={() => start(r.id)}
        onkeydown={(ev) => rowKey(ev, r)}
        ondragstart={(ev) => dragstart(ev, r.id)}
        ondragover={(ev) => dragover(ev, r.id)}
        ondrop={(ev) => drop(ev, r.id)}
        ondragend={() => (dragging = over = null)}
      >
        <Icon name={ICONS[r.type] ?? 'box'} size={14} />
        {#if editing === r.id}
          <input
            type="text"
            class="rename"
            aria-label={t('Rename {name}', { name: r.id })}
            aria-invalid={!!problem}
            bind:value={text}
            use:focusField
            onkeydown={(ev) => fieldKey(ev, r.id)}
            onclick={(ev) => ev.stopPropagation()}
            onblur={() => editing === r.id && (commit(r.id) || (editing = null))}
          />
        {:else}
          <span class="id">{r.id}</span>
          <span class="lab">{r.label}</span>
        {/if}
      </div>
      {#if editing === r.id && problem}<p class="bad" role="alert">
          {t('Can’t rename: {why}.', { why: problem })}
        </p>{/if}
    {/each}
  </div>
{/if}

<style>
  .layers {
    padding: 4px 8px 10px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 30px;
    padding: 0 8px;
    border-radius: 8px;
    border-top: 2px solid transparent;
    border-bottom: 2px solid transparent;
    color: var(--muted);
    font-size: 12.5px;
    cursor: pointer;
  }
  .row :global(svg) {
    flex: none;
  }
  .row:hover {
    background: var(--surface-2);
    color: var(--fg);
  }
  .row.on {
    background: var(--accent-soft);
    color: var(--fg);
  }
  .row.up {
    border-top-color: var(--accent);
  }
  .row.down {
    border-bottom-color: var(--accent);
  }
  .row:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .id {
    flex: none;
    max-width: 55%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 550;
    color: var(--fg);
  }
  .lab {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
    color: var(--faint);
  }
  .rename {
    flex: 1;
    min-width: 0;
    height: 24px;
    padding: 0 6px;
    border-radius: 6px;
    border: 1px solid var(--accent);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
  }
  .rename:focus {
    outline: none;
  }
  .rename[aria-invalid='true'] {
    border-color: var(--alarm);
  }
  .note,
  .bad {
    margin: 0;
    padding: 8px 14px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--faint);
  }
  .bad {
    padding: 2px 16px 6px;
    color: var(--alarm);
  }
</style>
