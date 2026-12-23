<script>
  // Preview values of the synoptic editor (#114 U7, S8): pin a test value on a tag the selected item binds, to try its rules
  // with the plant idle (or a tag bad or not there yet). Local to this editor window: never saved, never part of the
  // applied diagram, gone when the editor closes. The canvas and the binding panel follow the pin (Editor.svelte merges it).
  //   item   the selected item (its bound tags are the rows)
  //   live   what the tags really hold now `{ name: { v, q? } }` (without pins)
  //   pins   `{ name: value }`
  //   onpin  `onpin(name, value)`; `undefined` unpins
  import { t } from '../../lib/i18n.js';
  import Icon from '../../lib/Icon.svelte';
  import { boundTags, parsePin } from './live.js';
  import { showValue } from '../../lib/tags.js';

  let { item, live, pins, onpin } = $props();
  const names = $derived(boundTags([item]));
</script>

{#if names.length}
  <section class="pins" aria-label={t('Preview values')}>
    <h3>
      {t('Preview')}
      <span class="chip" title={t('Pinned values only change this window: Apply never stores them')}>
        <Icon name="pin" size={11} />
        {t('local · never saved')}
      </span>
    </h3>
    {#each names as n (n)}
      {@const pinned = n in pins}
      <div class="row" class:on={pinned}>
        <span class="tn" title={n}>{n}</span>
        <span class="lv" title={t('What the tag holds now')}>
          {live[n] && live[n].v !== undefined ? showValue(live[n].v) : t('no data')}{live[n]?.q
            ? ` · ${t(live[n].q)}`
            : ''}
        </span>
        <input
          aria-label={t('Pin value for {name}', { name: n })}
          placeholder={t('Pin a value')}
          value={pinned ? String(pins[n]) : ''}
          onchange={(e) => onpin(n, parsePin(e.currentTarget.value))}
        />
        {#if pinned}
          <button
            class="x"
            aria-label={t('Unpin {name}', { name: n })}
            title={t('Unpin')}
            onclick={() => onpin(n, undefined)}
          >
            <Icon name="x" size={14} />
          </button>
        {/if}
      </div>
    {/each}
  </section>
{/if}

<style>
  .pins {
    padding: 14px;
    border-bottom: 1px solid var(--line);
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 8px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 18px;
    padding: 0 7px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 10.5px;
    letter-spacing: 0;
    text-transform: none;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px 8px;
    align-items: center;
    padding: 6px 0;
  }
  .tn {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    color: var(--muted);
  }
  .lv {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
  }
  input {
    grid-column: 1;
    width: 100%;
    height: 30px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px dashed var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .row.on input {
    border-style: solid;
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  input:focus {
    outline: none;
    border-color: var(--accent);
  }
  .x {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    color: var(--muted);
  }
  .x:hover {
    background: var(--surface-3);
    color: var(--fg);
  }
  .x:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
</style>
