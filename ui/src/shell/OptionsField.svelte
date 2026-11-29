<script>
  // Inspector editor for a Dropdown's options: one row per option
  // (label, value, value type), reorder and remove.
  import Icon from '../lib/Icon.svelte';

  /**
   * value:  option list ({ label, value, type }), or null when the selection differs
   * onedit: live change while typing; onstep: discrete change (own undo step)
   */
  let { value, onedit, onstep, onfocus, onblur } = $props();
  const list = $derived(Array.isArray(value) ? value : []);
  const TYPES = [
    { value: 'str', label: 'abc' },
    { value: 'num', label: '123' },
    { value: 'bool', label: 'bool' },
  ];
  const typeOf = (o) => o.type ?? (typeof o.value === 'number' ? 'num' : typeof o.value === 'boolean' ? 'bool' : 'str');
  const patch = (i, change) => list.map((o, k) => (k === i ? { ...o, type: typeOf(o), ...change } : o));
  let rows = $state();

  async function add() {
    const n = list.length;
    onstep([...list, { label: '', value: `option${n + 1}`, type: 'str' }]);
    await Promise.resolve();
    rows?.querySelectorAll('input.lbl-in')[n]?.focus();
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
  <p class="mixed">The selected widgets have different options. Editing here replaces them all.</p>
{/if}

<div class="opts" bind:this={rows}>
  {#if list.length}
    <div class="cols" aria-hidden="true"><span>Label</span><span>Value</span></div>
  {/if}
  {#each list as o, i (i)}
    <div class="opt">
      <div class="order">
        <button onclick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
          <Icon name="chevron-up" size={11} />
        </button>
        <button onclick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="Move down">
          <Icon name="chevron-down" size={11} />
        </button>
      </div>
      <input
        class="lbl-in"
        type="text"
        value={o.label}
        placeholder={String(o.value ?? '')}
        aria-label="Option label"
        {onfocus}
        {onblur}
        oninput={(e) => onedit(patch(i, { label: e.currentTarget.value }))}
      />
      <input
        class="val-in"
        type="text"
        value={String(o.value ?? '')}
        aria-label="Option value"
        {onfocus}
        {onblur}
        oninput={(e) => onedit(patch(i, { value: e.currentTarget.value }))}
      />
      <select
        value={typeOf(o)}
        aria-label="Value type"
        title="Type of the value sent as msg.payload"
        onchange={(e) => onstep(patch(i, { type: e.currentTarget.value }))}
      >
        {#each TYPES as t (t.value)}<option value={t.value}>{t.label}</option>{/each}
      </select>
      <button class="rm" onclick={() => onstep(list.filter((_, k) => k !== i))} aria-label="Remove option">
        <Icon name="x" size={14} />
      </button>
    </div>
  {/each}
</div>
<button class="add" onclick={add}><Icon name="plus" size={14} /> Add option</button>
<p class="hint">Or send <code>msg.options</code> at runtime.</p>

<style>
  .mixed {
    margin: 0 0 6px;
    font-size: 11.5px;
    color: var(--warn);
  }
  .opts {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
  .cols {
    display: flex;
    gap: 4px;
    padding-left: 22px;
    font-size: 10.5px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .cols span {
    flex: 1;
  }
  .cols span:last-child {
    flex: 1.55;
  }
  .opt {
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
    width: 0;
    flex: 1;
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
  .val-in {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 12px;
  }
  select {
    flex: 0 0 54px;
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
  .add {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 30px;
    margin-top: 6px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px dashed var(--line-strong);
    color: var(--muted);
    font-size: 12.5px;
  }
  .add:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .hint {
    margin: 6px 0 0;
    font-size: 11.5px;
    color: var(--faint);
  }
  .hint code {
    font-size: 11px;
  }
</style>
