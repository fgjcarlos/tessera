<script>
  // Align and distribute, in the editor's header (#114 U4). Align needs two items selected, distribute three (pipes do not
  // count: align.js). Each button is one undo step, made by the editor. Builder chunk only.
  import { t } from '../../lib/i18n.js';
  import Icon from '../../lib/Icon.svelte';
  import { movable } from './align.js';

  // items         the diagram's items
  // selected      the selected ids
  // onalign       (mode): left, center, right, top, middle, bottom
  // ondistribute  (axis): h or v
  let { items, selected, onalign, ondistribute } = $props();

  const ALIGN = [
    ['left', 'Align left', 'align-start-vertical'],
    ['center', 'Align centre', 'align-center-vertical'],
    ['right', 'Align right', 'align-end-vertical'],
    ['top', 'Align top', 'align-start-horizontal'],
    ['middle', 'Align middle', 'align-center-horizontal'],
    ['bottom', 'Align bottom', 'align-end-horizontal'],
  ];
  const SPREAD = [
    ['h', 'Distribute horizontally', 'align-horizontal-distribute-center'],
    ['v', 'Distribute vertically', 'align-vertical-distribute-center'],
  ];
  const n = $derived(movable(items, selected).length);
</script>

<div class="arr" role="group" aria-label={t('Arrange')}>
  {#each ALIGN as [mode, label, icon] (mode)}
    <button
      class="tb"
      title={t('{name} (2+ selected)', { name: t(label) })}
      aria-label={t(label)}
      disabled={n < 2}
      onclick={() => onalign(mode)}
    >
      <Icon name={icon} size={16} />
    </button>
  {/each}
  <span class="sep"></span>
  {#each SPREAD as [axis, label, icon] (axis)}
    <button
      class="tb"
      title={t('{name} (3+ selected)', { name: t(label) })}
      aria-label={t(label)}
      disabled={n < 3}
      onclick={() => ondistribute(axis)}
    >
      <Icon name={icon} size={16} />
    </button>
  {/each}
</div>

<style>
  .arr {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .tb {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    color: var(--muted);
  }
  .tb:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .tb:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .tb:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .sep {
    width: 1px;
    height: 22px;
    margin: 0 4px;
    background: var(--line-strong);
  }
</style>
