<script>
  // Inspector editor for a Status widget's state list: one compact row per
  // state (value, label), expanding to color, icon, blink and order.
  import Icon from '../lib/Icon.svelte';
  import IconPicker from './IconPicker.svelte';
  import { moved, patched, without } from './list-edit.js';
  import { t } from '../lib/i18n.js';

  /**
   * value:   state list, or null when the selection has different lists
   * colors:  color names; swatch: color name → CSS color
   * onedit:  live change while typing (one undo step per focus via onfocus/onblur)
   * onstep:  discrete change (add, remove, color, blink…), its own undo step
   */
  let { value, colors, swatch, onedit, onstep, onfocus, onblur } = $props();
  const list = $derived(Array.isArray(value) ? value : []);
  let open = $state(-1);

  const blank = () => ({ value: '', label: '', color: 'neutral', icon: '', blink: false });
  const patch = (i, change) => patched(list, i, change);

  function add() {
    const n = list.length;
    onstep([...list, blank()]);
    open = n; // the new row
  }
  function remove(i) {
    onstep(without(list, i));
    if (open === i) open = -1;
  }
  function move(i, d) {
    const next = moved(list, i, d);
    if (!next) return;
    onstep(next);
    open = i + d;
  }
</script>

{#if value === null}
  <p class="mixed">{t('The selected widgets have different states. Editing here replaces them all.')}</p>
{/if}

<ul class="states">
  {#each list as s, i (i)}
    <li class:open={open === i}>
      <div class="head">
        <span class="dot" style:--c={swatch[s.color] ?? swatch.neutral} class:neutral={s.color === 'neutral'}></span>
        <input
          class="val"
          type="text"
          value={s.value}
          placeholder={t('value')}
          aria-label={t('State value')}
          {onfocus}
          {onblur}
          oninput={(e) => onedit(patch(i, { value: e.currentTarget.value }))}
        />
        <input
          type="text"
          value={s.label}
          placeholder={s.value || t('label')}
          aria-label={t('State label')}
          {onfocus}
          {onblur}
          oninput={(e) => onedit(patch(i, { label: e.currentTarget.value }))}
        />
        <button
          class="ib"
          onclick={() => (open = open === i ? -1 : i)}
          aria-expanded={open === i}
          aria-label={t('More options for {name}', { name: s.label || s.value || t('state') })}
          title={t('Color, icon, blink')}
        >
          <Icon name={open === i ? 'chevron-up' : 'chevron-down'} size={14} />
        </button>
      </div>
      {#if open === i}
        <div class="more">
          <div class="swatches" role="radiogroup" aria-label={t('Color')}>
            {#each colors as c (c)}
              <button
                role="radio"
                aria-checked={s.color === c}
                aria-label={t(c)}
                title={t(c)}
                class="sw"
                class:on={s.color === c}
                style:--c={swatch[c]}
                onclick={() => onstep(patch(i, { color: c }))}
              ></button>
            {/each}
          </div>
          <IconPicker value={s.icon} placeholder={t('no icon')} onchange={(name) => onstep(patch(i, { icon: name }))} />
          <div class="foot">
            <label class="blink">
              <input
                type="checkbox"
                checked={s.blink}
                onchange={(e) => onstep(patch(i, { blink: e.currentTarget.checked }))}
              />
              {t('Blink')}
            </label>
            <span class="spacer"></span>
            <button class="ib" onclick={() => move(i, -1)} disabled={i === 0} aria-label={t('Move up')}>
              <Icon name="arrow-up" size={14} />
            </button>
            <button class="ib" onclick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={t('Move down')}>
              <Icon name="arrow-down" size={14} />
            </button>
            <button class="ib danger" onclick={() => remove(i)} aria-label={t('Remove state')}>
              <Icon name="trash-2" size={14} />
            </button>
          </div>
        </div>
      {/if}
    </li>
  {/each}
</ul>
<button class="add" onclick={add}><Icon name="plus" size={14} /> {t('Add state')}</button>

<style>
  .mixed {
    margin: 0 0 6px;
    font-size: 11.5px;
    color: var(--warn);
  }
  .states {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    border-radius: 9px;
    border: 1px solid var(--line);
    background: var(--surface-2);
  }
  li.open {
    border-color: var(--line-strong);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 4px 4px 9px;
  }
  .dot {
    flex-shrink: 0;
    width: 10px;
    height: 10px;
    border-radius: 999px;
    background: var(--c);
  }
  .dot.neutral {
    background: var(--faint);
  }
  .head input {
    flex: 1;
    width: 0;
    min-width: 0;
    height: 28px;
    padding: 0 7px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .head input.val {
    flex: 0.8;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 12px;
  }
  .head input:focus {
    outline: none;
    border-color: var(--accent);
  }
  .head input::placeholder {
    color: var(--faint);
  }
  .more {
    display: grid;
    gap: 8px;
    padding: 6px 8px 8px;
    border-top: 1px solid var(--line);
  }
  .swatches {
    display: flex;
    gap: 8px;
    padding: 2px;
  }
  .sw {
    width: 20px;
    height: 20px;
    border-radius: 999px;
    background: var(--c);
    box-shadow: 0 0 0 2px var(--surface-2);
  }
  .sw.on {
    box-shadow:
      0 0 0 2px var(--surface-2),
      0 0 0 4px var(--c);
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .blink {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 12.5px;
    cursor: pointer;
  }
  .blink input {
    width: 15px;
    height: 15px;
    accent-color: var(--accent);
  }
  .spacer {
    flex: 1;
  }
  .ib {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 6px;
    color: var(--muted);
  }
  .ib:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .ib.danger:hover {
    color: var(--alarm);
  }
  .ib:disabled {
    opacity: 0.35;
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
</style>
