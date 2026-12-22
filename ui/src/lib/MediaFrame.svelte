<script>
  // Shared frame for the media widgets: an optional title bar, then the media
  // filling the rest of the tile (edge to edge when there is no title). `actions`
  // (optional) are buttons for the end of the title bar, which then shows even
  // without a title.
  import Icon from './Icon.svelte';
  import { t } from './i18n.js';

  let { label = '', icon = '', live = null, actions = undefined, children } = $props();
</script>

<div class="tile frame">
  {#if label || icon || actions}
    <header>
      {#if icon}<Icon name={icon} size={15} class="shrink-0 text-muted" />{/if}
      <span class="title" data-inline="label">{label}</span>
      {#if live !== null}
        <span class="live" class:on={live} title={t(live ? 'Live' : 'Not connected')}>
          <span class="dot"></span>{t(live ? 'Live' : 'Offline')}
        </span>
      {/if}
      {@render actions?.()}
    </header>
  {/if}
  <div class="media" class:bare={!label && !icon && !actions}>
    {@render children()}
  </div>
</div>

<style>
  .frame {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: calc(10px * var(--pad-k)) calc(14px * var(--pad-k)) 8px;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    font-weight: 500;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .live {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--faint);
  }
  .live .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--faint);
  }
  .live.on {
    color: var(--alarm);
  }
  .live.on .dot {
    background: var(--alarm);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--alarm) 25%, transparent);
  }
  .media {
    position: relative;
    flex: 1;
    min-height: 0;
    margin: 0 8px 8px;
    overflow: hidden;
    border-radius: var(--r-9);
    background: var(--surface-2);
  }
  .media.bare {
    margin: 0;
    border-radius: inherit;
  }
</style>
