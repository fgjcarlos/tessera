<script>
  // Inspector editor for a Form's fields: key, label and type on one row, the
  // type's details (required, options, range, default) on a second; reorder
  // and remove.
  import Icon from '../lib/Icon.svelte';
  import { FIELD_TYPES } from '../lib/form.js';

  let { value, onedit, onstep, onfocus, onblur } = $props();
  const list = $derived(Array.isArray(value) ? value : []);
  const patch = (i, change) => list.map((f, k) => (k === i ? { ...f, ...change } : f));
  const shown = (v) => (v === null || v === undefined ? '' : String(v));
  // Select options: strings or { label, value } → "R1, R2" (edited back as strings).
  const optionsText = (o) =>
    typeof o === 'string'
      ? o
      : Array.isArray(o)
        ? o.map((x) => (x && typeof x === 'object' ? x.value : x)).join(', ')
        : '';
  const splitOptions = (s) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);

  function add() {
    let n = list.length + 1;
    while (list.some((f) => f.key === `field${n}`)) n++;
    onstep([...list, { key: `field${n}`, label: `Field ${n}`, type: 'text' }]);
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
  <p class="mixed">The selected forms have different fields. Editing here replaces them all.</p>
{/if}

{#if list.length}
  <div class="cols" aria-hidden="true"><span>Key</span><span>Label</span><span>Type</span></div>
{/if}
<div class="list">
  {#each list as f, i (i)}
    {@const type = FIELD_TYPES.includes(f.type) ? f.type : 'text'}
    <div class="item">
      <div class="row">
        <div class="order">
          <button onclick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
            <Icon name="chevron-up" size={11} />
          </button>
          <button onclick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="Move down">
            <Icon name="chevron-down" size={11} />
          </button>
        </div>
        <input
          class="key"
          type="text"
          value={f.key ?? ''}
          placeholder="key"
          aria-label="Field key (property in msg.payload)"
          {onfocus}
          {onblur}
          oninput={(e) => onedit(patch(i, { key: e.currentTarget.value }))}
        />
        <input
          type="text"
          value={f.label ?? ''}
          placeholder="label"
          aria-label="Field label"
          {onfocus}
          {onblur}
          oninput={(e) => onedit(patch(i, { label: e.currentTarget.value }))}
        />
        <select
          value={type}
          aria-label="Field type"
          onchange={(e) => onstep(patch(i, { type: e.currentTarget.value, value: undefined }))}
        >
          {#each FIELD_TYPES as t (t)}<option value={t}>{t}</option>{/each}
        </select>
        <button class="rm" onclick={() => onstep(list.filter((_, k) => k !== i))} aria-label="Remove field">
          <Icon name="x" size={14} />
        </button>
      </div>
      <div class="row details">
        {#if type === 'toggle'}
          <label class="check">
            <input
              type="checkbox"
              checked={f.value === true || f.value === 'true'}
              onchange={(e) => onstep(patch(i, { value: e.currentTarget.checked }))}
            />
            on by default
          </label>
        {:else}
          <label class="check">
            <input
              type="checkbox"
              checked={f.required === true || f.required === 'true'}
              onchange={(e) => onstep(patch(i, { required: e.currentTarget.checked }))}
            />
            required
          </label>
          {#if type === 'select'}
            <input
              type="text"
              value={optionsText(f.options)}
              placeholder="options: R1, R2, R3"
              aria-label="Options, separated by commas"
              {onfocus}
              {onblur}
              oninput={(e) => onedit(patch(i, { options: splitOptions(e.currentTarget.value) }))}
            />
          {:else if type === 'number'}
            <label class="mini">
              <span>min</span>
              <input
                type="text"
                inputmode="decimal"
                value={shown(f.min)}
                aria-label="Minimum"
                {onfocus}
                {onblur}
                oninput={(e) => onedit(patch(i, { min: e.currentTarget.value }))}
              />
            </label>
            <label class="mini">
              <span>max</span>
              <input
                type="text"
                inputmode="decimal"
                value={shown(f.max)}
                aria-label="Maximum"
                {onfocus}
                {onblur}
                oninput={(e) => onedit(patch(i, { max: e.currentTarget.value }))}
              />
            </label>
          {/if}
          {#if type !== 'select'}
            <label class="mini">
              <span>default</span>
              <input
                type={type === 'date' ? 'date' : 'text'}
                value={shown(f.value)}
                aria-label="Default value"
                {onfocus}
                {onblur}
                oninput={(e) => onedit(patch(i, { value: e.currentTarget.value }))}
              />
            </label>
          {/if}
        {/if}
      </div>
    </div>
  {/each}
</div>
<button class="chip" onclick={add}><Icon name="plus" size={12} />field</button>

<style>
  .mixed {
    margin: 0 0 6px;
    font-size: 11.5px;
    color: var(--warn);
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
    flex: 0 0 78px;
  }
  .list {
    display: grid;
    gap: 6px;
  }
  .item {
    display: grid;
    gap: 4px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--line);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .details {
    flex-wrap: wrap;
    padding-left: 22px;
  }
  .details > input {
    flex: 1 1 140px;
  }
  .mini {
    display: flex;
    flex: 1 1 64px;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .mini span {
    flex-shrink: 0;
    font-size: 10.5px;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: var(--faint);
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
  input[type='text'],
  input[type='date'],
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
  input[type='date'] {
    color-scheme: inherit;
  }
  .key {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 12px;
  }
  select {
    flex: 0 0 78px;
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
  .check {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 4px;
    font-size: 11.5px;
    color: var(--muted);
    white-space: nowrap;
  }
  .check input {
    accent-color: var(--accent);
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
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 26px;
    margin-top: 8px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1px dashed var(--line-strong);
    color: var(--muted);
    font-size: 12px;
  }
  .chip:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
</style>
