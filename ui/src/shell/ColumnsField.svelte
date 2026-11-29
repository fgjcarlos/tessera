<script>
  // Inspector editor for a Table's columns: key, title, format; reorder and
  // remove. Empty list = automatic columns from the rows.
  import Icon from '../lib/Icon.svelte';

  let { value, rows = [], onedit, onstep, onfocus, onblur } = $props();
  const list = $derived(Array.isArray(value) ? value : []);
  const FORMATS = ['text', 'number', 'date', 'badge'];
  const patch = (i, change) => list.map((c, k) => (k === i ? { ...c, ...change } : c));

  // Suggest the keys of the current rows that aren't columns yet.
  const keys = $derived.by(() => {
    const ks = [];
    for (const r of rows.slice(0, 50)) for (const k of Object.keys(r ?? {})) if (!ks.includes(k)) ks.push(k);
    return ks.filter((k) => !k.startsWith('_') && !list.some((c) => c.key === k));
  });

  function add(key = '') {
    const sample = rows.find((r) => r?.[key] != null)?.[key];
    const format = typeof sample === 'number' ? 'number' : 'text';
    onstep([...list, { key, title: '', format, align: format === 'number' ? 'right' : 'left' }]);
  }
  function move(i, d) {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    onstep(next);
  }
</script>

{#if value === null}
  <p class="mixed">The selected tables have different columns. Editing here replaces them all.</p>
{/if}

{#if !list.length}
  <p class="hint">Automatic: one column per row property. Add columns to choose, rename and format them.</p>
{:else}
  <div class="cols" aria-hidden="true"><span>Key</span><span>Title</span><span>Format</span></div>
{/if}
<div class="list">
  {#each list as c, i (i)}
    <div class="col">
      <div class="order">
        <button onclick={() => move(i, -1)} disabled={i === 0} aria-label="Move left">
          <Icon name="chevron-up" size={11} />
        </button>
        <button onclick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="Move right">
          <Icon name="chevron-down" size={11} />
        </button>
      </div>
      <input
        class="key"
        type="text"
        value={c.key}
        placeholder="key"
        aria-label="Column key"
        {onfocus}
        {onblur}
        oninput={(e) => onedit(patch(i, { key: e.currentTarget.value }))}
      />
      <input
        type="text"
        value={c.title ?? ''}
        placeholder="title"
        aria-label="Column title"
        {onfocus}
        {onblur}
        oninput={(e) => onedit(patch(i, { title: e.currentTarget.value }))}
      />
      <select
        value={c.format ?? 'text'}
        aria-label="Column format"
        onchange={(e) => {
          const format = e.currentTarget.value;
          onstep(patch(i, { format, align: format === 'number' ? 'right' : (c.align ?? 'left') }));
        }}
      >
        {#each FORMATS as f (f)}<option value={f}>{f}</option>{/each}
      </select>
      <button class="rm" onclick={() => onstep(list.filter((_, k) => k !== i))} aria-label="Remove column">
        <Icon name="x" size={14} />
      </button>
    </div>
  {/each}
</div>
<div class="adds">
  {#each keys.slice(0, 8) as k (k)}
    <button class="chip" onclick={() => add(k)} title="Add a column for {k}"><Icon name="plus" size={12} />{k}</button>
  {/each}
  <button class="chip ghost" onclick={() => add()}><Icon name="plus" size={12} />column</button>
</div>

<style>
  .mixed {
    margin: 0 0 6px;
    font-size: 11.5px;
    color: var(--warn);
  }
  .hint {
    margin: 0 0 6px;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--faint);
  }
  .cols {
    display: flex;
    gap: 4px;
    padding: 0 28px 2px 22px;
    font-size: 10.5px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .cols span {
    flex: 1;
  }
  .cols span:last-child {
    flex: 0 0 64px;
  }
  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
  .col {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .order {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    width: 18px;
  }
  .order button {
    display: grid;
    place-items: center;
    height: 14px;
    border-radius: 4px;
    color: var(--faint);
  }
  .order button:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .order button:disabled {
    opacity: 0.3;
  }
  input,
  select {
    flex: 1;
    width: 0;
    min-width: 0;
    height: 30px;
    padding: 0 7px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .key {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 12px;
  }
  select {
    flex: 0 0 64px;
    padding: 0 4px;
    font-size: 11.5px;
  }
  input:focus,
  select:focus {
    outline: none;
    border-color: var(--accent);
  }
  input::placeholder {
    color: var(--faint);
  }
  .rm {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 24px;
    height: 30px;
    border-radius: 6px;
    color: var(--muted);
  }
  .rm:hover {
    color: var(--alarm);
  }
  .adds {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 8px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 26px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--muted);
    font-size: 12px;
  }
  .chip:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .chip.ghost {
    border-style: dashed;
    background: transparent;
  }
</style>
